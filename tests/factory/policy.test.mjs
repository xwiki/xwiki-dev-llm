import assert from "node:assert/strict";
import { test } from "node:test";
import {
  REQUIRED_SETTINGS, globalAllows, hidePullRequest, policyCommands, wrongSettings,
} from "../../factory/lib/policy.mjs";

test("every rule is limited to the sandbox, and only the Maven sites are allowed for any request", () => {
  const commands = policyCommands("box");
  for (const command of commands) assert.deepEqual(command.slice(-2), ["--sandbox", "box"]);
  const allowed = commands.filter(([, decision]) => decision === "allow");
  assert.deepEqual(allowed.filter((command) => !command.includes("--method")).map((command) => command[3]),
    ["nexus.xwiki.org:443", "nexus-snapshots.xwiki.org:443", "repo.maven.apache.org:443", "repo1.maven.org:443"]);
  const limited = allowed.filter((command) => command.includes("--method"));
  assert.deepEqual(limited.map((command) => command[3]), ["registry.npmjs.org:443", "**:443", "github.com:443"]);
  // Reading a repository with git is a POST request, and the only one.
  const git = limited.pop();
  assert.deepEqual(git.slice(4, 8), ["--method", "POST", "--path", "/*/*/git-upload-pack"]);
  for (const command of limited) assert.equal(command[command.indexOf("--method") + 1], "GET,HEAD");
});

test("a sandbox without the web only reaches the Maven sites, and reads the npm packages", () => {
  const allowed = policyCommands("box", { web: false }).filter(([, decision]) => decision === "allow");
  assert.deepEqual(allowed.map((command) => command[3]),
    ["nexus.xwiki.org:443", "nexus-snapshots.xwiki.org:443", "repo.maven.apache.org:443", "repo1.maven.org:443",
      "registry.npmjs.org:443"]);
  assert.deepEqual(allowed.at(-1).slice(4, 8), ["--method", "GET,HEAD", "--path", "/**"]);
});

test("this machine and its networks are denied, since any site can be read", () => {
  const denied = policyCommands("box").filter(([, decision]) => decision === "deny").map((command) => command[3]);
  for (const network of ["127.0.0.0/8", "::1/128", "192.168.0.0/16", "10.0.0.0/8", "172.16.0.0/12", "169.254.0.0/16"]) {
    assert.ok(denied.includes(network), network);
  }
});

test("an XWiki made for a test is not counted among the installed ones, whatever the operator opens", () => {
  const denied = policyCommands("box").map((command) => command.join(" "));
  for (const path of ["/activeinstalls/**", "/activeinstalls2/**"]) {
    assert.ok(denied.includes(
      `policy deny network extensions.xwiki.org:443 --method ANY --path ${path} --sandbox box`), path);
  }
});

test("Claude's API keeps only the message calls", () => {
  const denied = policyCommands("box").map((command) => command.join(" "));
  assert.ok(denied.some((rule) => rule.includes("--method GET,HEAD,PUT,PATCH,DELETE,OPTIONS --path /**")));
  assert.ok(denied.some((rule) => rule.includes("--method POST --path /v1/sessions/**")));
  assert.ok(!denied.some((rule) => / --path \/v1\/messages( |\/\*\*)/.test(rule)));
});

test("a setting that is wrong or missing is reported", () => {
  const right = Object.keys(REQUIRED_SETTINGS).map((key) => ({ key, value: false }));
  assert.deepEqual(wrongSettings(right), []);
  assert.deepEqual(wrongSettings([{ ...right[0], value: true }, ...right.slice(1)]),
    [{ key: "ssh.agentForwardingEnabled", value: "true", wanted: "false" }]);
  assert.equal(wrongSettings(right.slice(1)).length, 1);
});

test("only the network rules open to every sandbox are reported", () => {
  const rule = (scope, decision, type, resources) => ({ scope, decision, resource_type: type, resources });
  assert.deepEqual(globalAllows({ rules: [
    rule("global", "allow", "filesystem:read", ["**"]),
    rule("global", "deny", "network", ["**"]),
    rule("sandbox:box", "allow", "network", ["nexus.xwiki.org:443"]),
    rule("global", "allow", "network", ["github.com:443"]),
  ] }), ["github.com:443"]);
});

test("a pull request is hidden with its comments, and no other one", () => {
  const rules = hidePullRequest("box", "https://github.com/x/y.z/pull/14");
  const closed = rules.map((rule) => `${rule[3]} ${rule[rule.indexOf("--path") + 1]}`);
  for (const path of ["github.com:443 /x/y.z/pull/14", "github.com:443 /x/y.z/pull/14/**",
    "api.github.com:443 /repos/x/y.z/issues/14/**", "api.github.com:443 /repos/x/y.z/pulls/comments/**"]) {
    assert.ok(closed.includes(path), path);
  }
  assert.ok(rules.every((rule) => rule[1] === "deny" && rule.at(-1) === "box"));
  assert.ok(!closed.some((path) => path.includes("/14*") || path.endsWith("/pull/**")));
  assert.throws(() => hidePullRequest("box", "https://github.com/x/y/pull/1/../2"), /Not a pull request/);
});
