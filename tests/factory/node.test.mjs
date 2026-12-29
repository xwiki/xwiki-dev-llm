import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { checkVersion, giveNode, nodeArchive } from "../../factory/lib/node.mjs";

const folder = mkdtempSync(join(tmpdir(), "factory-node-"));
after(() => rmSync(folder, { recursive: true, force: true }));

const FILE = `node-v26.15.0-linux-${process.arch}.tar.gz`;
const site = (bytes, sum = createHash("sha256").update(bytes).digest("hex")) => {
  const asked = [];
  return { asked, read: async (url) => {
    asked.push(url);
    return Buffer.from(url.endsWith(".txt") ? `${"0".repeat(64)}  node-v26.15.0.pkg\n${sum}  ${FILE}\n` : bytes);
  } };
};

test("the version of a build cannot lead to another address or folder", () => {
  assert.equal(checkVersion("v26.15.0"), "v26.15.0");
  for (const wrong of ["26.15.0", "v26", "v1.2.3/../x", "v1.2.3\nv2.0.0", "[ERROR] no"]) {
    assert.throws(() => checkVersion(wrong), /no known version/);
  }
});

test("Node.js is downloaded once, and refused when it is not the one that its site describes", async () => {
  const wrong = site("other", "1".repeat(64));
  await assert.rejects(nodeArchive("v26.15.0", folder, wrong.read), /not the one/);
  const right = site("bytes");
  assert.equal((await nodeArchive("v26.15.0", folder, right.read)).toString(), "bytes");
  assert.deepEqual(right.asked.sort(),
    ["https://nodejs.org/dist/v26.15.0/SHASUMS256.txt", `https://nodejs.org/dist/v26.15.0/${FILE}`]);
  await nodeArchive("v26.15.0", folder, () => assert.fail("downloaded twice"));
  // Two sandboxes that need it at the same time.
  const other = join(folder, "other");
  const both = await Promise.all([1, 2].map(() => nodeArchive("v26.15.0", other, right.read)));
  assert.deepEqual(both.map(String), ["bytes", "bytes"]);
});

/** Runs giveNode() where the sandbox answers `version`. */
async function give(version) {
  const seen = [];
  const runner = async (command, args, options) => {
    seen.push({ args, input: options?.input });
    return { code: 0, stdout: Buffer.from(seen.length === 1 ? `${version}\n` : ""), stderr: "" };
  };
  await giveNode("box", "/project", folder, { runner, archive: async (asked) => Buffer.from(`archive of ${asked}`) });
  return seen;
}

test("a sandbox gets the Node.js that it lacks, and a browser for the tests", async () => {
  const [, browser, put, ...more] = await give("v26.15.0");
  assert.match(browser.input.toString(), /PLAYWRIGHT_BROWSERS_PATH/);
  assert.equal(put.input.toString(), "archive of v26.15.0");
  assert.equal(put.args.at(-1), "26.15.0");
  assert.equal(more.length, 0);
  assert.equal((await give("")).length, 2);
  await assert.rejects(give("https://example.org"), /no known version/);
});
