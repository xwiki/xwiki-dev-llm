import assert from "node:assert/strict";
import { test } from "node:test";
import { REQUIRED_SETTINGS, globalAllows, policyCommands, wrongSettings } from "../../factory/lib/policy.mjs";

test("every rule is limited to the sandbox, and only the Maven sites are allowed", () => {
  const commands = policyCommands("box");
  for (const command of commands) assert.deepEqual(command.slice(-2), ["--sandbox", "box"]);
  assert.deepEqual(commands.filter(([, decision]) => decision === "allow").map((command) => command[3]),
    ["nexus.xwiki.org:443", "repo.maven.apache.org:443", "repo1.maven.org:443"]);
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
