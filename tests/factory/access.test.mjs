import assert from "node:assert/strict";
import { test } from "node:test";
import { addAccess, allowAccess, classify, covers, groupRefusals, takeRefusals } from "../../factory/lib/access.mjs";

// Real approvals, from `sbx policy approval ls --json`.
const HTTP = {
  detail: "Protocol: HTTP\nMethod: POST\nTarget scope: registry.npmjs.org:443\nPath: /x\n"
    + "no matching allow rule (default deny)",
  id: "network:DEsE",
  sandbox_name: "box",
  title: "POST registry.npmjs.org:443/x",
};
const TCP = {
  detail: "Protocol: TCP\nResource type: domain\nno matching allow rule (default deny)",
  id: "network:ySJM",
  sandbox_name: "box",
  title: "example.com:80",
};
const DNS = {
  detail: "Protocol: TCP\nResource type: domain\nDNS resolution requires approval for op(action=net:connect:tcp, "
    + "resource=net:domain:_http._tcp.gateway.docker.internal:443)",
  id: "network:Zoif",
  sandbox_name: "box",
  title: "_http._tcp.gateway.docker.internal:443",
};

test("this machine, its networks and Claude's sites are never offered", () => {
  for (const site of ["localhost:9999", "host.docker.internal:80", "_http._tcp.gateway.docker.internal:443",
    "192.168.1.1:443", "8.8.8.8:443", "[::1]:443", "[fe80::1]:80", "router:80", "api.anthropic.com:443",
    "mcp-proxy.anthropic.com:443", "claude.ai:443", "LOCALHOST:80", "2130706433:80", "0x7f000001:80"]) {
    assert.equal(classify(site), "never", site);
  }
});

test("a site that only looks like a known one is asked about", () => {
  assert.equal(classify("registry.npmjs.org:443"), "ask");
  assert.equal(classify("notgoogle.com:443"), "ask");
  assert.equal(classify("google.com.example.org:443"), "ask");
  assert.equal(classify("content-autofill.googleapis.com:443"), "noise");
});

test("requests are grouped by site, for this sandbox only", () => {
  const other = { ...HTTP, detail: HTTP.detail.replace("POST", "PUT").replace("/x", "/y") };
  assert.deepEqual(groupRefusals([HTTP, other, TCP, DNS, { ...TCP, sandbox_name: "other" }], "box"), [
    { site: "registry.npmjs.org:443", kind: "ask", methods: ["POST", "PUT"], paths: ["/x", "/y"], requests: 2 },
    { site: "example.com:80", kind: "ask", methods: [], paths: [], requests: 1 },
    { site: "_http._tcp.gateway.docker.internal:443", kind: "never", methods: [], paths: [], requests: 1 },
  ]);
});

test("the ping of a test XWiki is never asked about, and is no part of what else its site is asked for", () => {
  const to = (path) => ({ ...HTTP, title: `POST extensions.xwiki.org:443${path}`,
    detail: `Protocol: HTTP\nMethod: POST\nTarget scope: extensions.xwiki.org:443\nPath: ${path}\n` });
  const site = "extensions.xwiki.org:443";
  assert.deepEqual(groupRefusals([to("/activeinstalls2/installs3/_doc"), to("/xwiki/rest/")], "box"), [
    { site, kind: "noise", methods: ["POST"], paths: ["/activeinstalls2/installs3/_doc"], requests: 1 },
    { site, kind: "ask", methods: ["POST"], paths: ["/xwiki/rest/"], requests: 1 },
  ]);
});

test("taking the refusals dismisses them, and never allows one", async () => {
  const calls = [];
  const runner = async (program, args) => {
    calls.push(args.slice(1).join(" "));
    return { code: 0, stdout: Buffer.from(JSON.stringify([HTTP, { ...TCP, sandbox_name: "other" }])), stderr: "" };
  };
  assert.equal((await takeRefusals("box", runner)).length, 1);
  assert.deepEqual(calls, ["policy approval ls --json", "policy approval respond network:DEsE --option dismiss"]);
});

test("only the site and the methods asked for are opened", async () => {
  const calls = [];
  const runner = async (program, args) => {
    calls.push(args.slice(1).join(" "));
    return { code: 0, stdout: Buffer.from(""), stderr: "" };
  };
  await allowAccess("box", { site: "registry.npmjs.org:443", methods: ["POST"] }, runner);
  await allowAccess("box", { site: "example.com:80", methods: [] }, runner);
  assert.deepEqual(calls, [
    "policy allow network registry.npmjs.org:443 --method POST --path /** --sandbox box",
    "policy allow network example.com:80 --sandbox box",
  ]);
  for (const entry of [
    { site: "localhost:80", methods: [] },
    { site: "api.anthropic.com:443", methods: ["GET"] },
    { site: "example.com", methods: [] },
    { site: "example.com:80", methods: ["--sandbox"] },
  ]) {
    await assert.rejects(allowAccess("box", entry, runner));
  }
  assert.equal(calls.length, 2);
});

test("an answer covers the methods it was given for, not more", () => {
  const put = addAccess([], { site: "a.org:443", methods: ["PUT"] });
  const list = addAccess(put, { site: "a.org:443", methods: ["POST"] });
  assert.deepEqual(list, [{ site: "a.org:443", methods: ["POST", "PUT"] }]);
  assert.equal(covers(list, { site: "a.org:443", methods: ["POST"] }), true);
  assert.equal(covers(list, { site: "a.org:443", methods: ["POST", "DELETE"] }), false);
  assert.equal(covers(list, { site: "a.org:443", methods: [] }), false);
  assert.equal(covers(list, { site: "b.org:443", methods: ["POST"] }), false);
});
