import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { maven } from "../../factory/lib/maven.mjs";
import { run } from "../../factory/lib/sbx.mjs";

test("a build has the results of its own tests, not those that an earlier one left in other modules", async () => {
  const home = mkdtempSync(join(tmpdir(), "factory-maven-test-"));
  try {
    const reports = (module) => join(home, "code", module, "target", "surefire-reports");
    const report = (name) => `<testsuite><testcase name="works" classname="${name}" time="0"/></testsuite>`;
    for (const module of ["changed", "user"]) mkdirSync(reports(module), { recursive: true });
    writeFileSync(join(reports("changed"), "TEST-a.ChangedTest.xml"), report("a.ChangedTest"));
    // In the place of Maven.
    writeFileSync(join(home, "mvn"), `#!/bin/bash\necho '${report("a.UserTest")}' `
      + `> '${join(reports("user"), "TEST-a.UserTest.xml")}'\necho "$@"\n`, { mode: 0o755 });
    writeFileSync(join(home, "env.sh"), 'export PATH="$HOME:$PATH"\n');
    // What would run in the sandbox runs here.
    const here = (_, [, , , ...command], options) => run("env", [`HOME=${home}`, ...command], options);
    const { code, output, reports: found } = await maven("s", join(home, "code"), ["-pl", "user"], "surefire", here);
    assert.deepEqual([code, output.trim()], [0, "clean install -B -ntp -pl user"]);
    assert.deepEqual(found.map((one) => one.class), ["a.UserTest"]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
