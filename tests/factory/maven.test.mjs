import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { maven, wasCutOff } from "../../factory/lib/maven.mjs";
import { run } from "../../factory/lib/sbx.mjs";
import { problemWithBuild } from "../../factory/lib/verify.mjs";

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
    // macOS has no such command. It says when it stops one.
    writeFileSync(join(home, "timeout"), '#!/bin/bash\nshift 3\n"$@"\n[ -e "$HOME/hangs" ] && exit 124 || exit 0\n',
      { mode: 0o755 });
    // What would run in the sandbox runs here.
    const here = (_, [, , , ...command], options) => run("env", [`HOME=${home}`, ...command], options);
    const { code, output, reports: found } = await maven("s", join(home, "code"), ["-pl", "user"], "surefire", here);
    assert.deepEqual([code, output.trim()], [0, "clean install -B -ntp -pl user"]);
    assert.deepEqual(found.map((one) => one.class), ["a.UserTest"]);
    // A test that hangs is a failed build, for its author.
    writeFileSync(join(home, "hangs"), "");
    const cut = await maven("s", join(home, "code"), ["-pl", "user"], "surefire", here);
    assert.match(problemWithBuild(cut, []),
      /did not end within 30 minutes[^]*\[ERROR\] clean install -B -ntp -pl user/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a module that only the profile of the functional tests has is built with it, without these tests", async () => {
  const home = mkdtempSync(join(tmpdir(), "factory-maven-"));
  try {
    mkdirSync(join(home, "code", "tools"), { recursive: true });
    writeFileSync(join(home, "env.sh"), `export PATH="${home}:$PATH"\n`);
    writeFileSync(join(home, "timeout"), '#!/bin/bash\nshift 3\nexec "$@"\n', { mode: 0o755 });
    writeFileSync(join(home, "mvn"), '#!/bin/bash\necho "asked: $*"\n', { mode: 0o755 });
    writeFileSync(join(home, "code", "tools", "pom.xml"), `<project><modules>
      <module>page</module></modules><build><plugins><plugin><id>integration-tests</id></plugin></plugins></build>
      <profiles><profile><id>legacy</id><modules><module>old</module></modules></profile>
      <profile><id>integration-tests</id><modules>
        <module>docker</module></modules></profile></profiles></project>`);
    const here = (program, args) => run(args[3], args.slice(4), { env: { ...process.env, HOME: home } });
    const asked = async (...args) => (await maven("s", join(home, "code"), args, "surefire", here)).output;
    const more = / -Pintegration-tests -DskipITs$/m;
    assert.match(await asked("-Plegacy", "-pl", "tools/page,tools/docker", "-am"), more);
    for (const args of [["-Plegacy", "-pl", "tools/page,tools/old,other"], ["-Plegacy"],
      ["-Plegacy,docker,integration-tests", "-pl", "tools/docker"]]) {
      const output = await asked(...args);
      assert.match(output, /asked: clean install .*-Plegacy/);
      assert.doesNotMatch(output, more);
    }
  } finally {
    rmSync(home, { recursive: true });
  }
});

test("a build that a server cut off runs once more, unlike one that fails by itself", async () => {
  const failed = (why) => `[ERROR] \tCould not transfer artifact a:b:jar:1 from/to x (https://x/): ${why}\n`;
  assert.equal(wasCutOff(failed("status code: 502, reason phrase: Bad Gateway")), true);
  assert.equal(wasCutOff(failed("status code: 403, reason phrase: Forbidden")), false);
  assert.equal(wasCutOff("[ERROR] The test timed out\n"), false);
  const play = async (...outputs) => {
    let builds = 0;
    const { code } = await maven("s", "/code", [], "surefire", async (program, args) => {
      const isBuild = args.some((arg) => arg.includes("mvn clean install"));
      const output = isBuild ? outputs[builds] : "";
      if (!isBuild) return { code: 0, stdout: Buffer.from(output), stderr: "" };
      builds += 1;
      return { code: output ? 1 : 0, stdout: Buffer.from(output), stderr: "" };
    });
    return [builds, code];
  };
  assert.deepEqual(await play(failed("status code: 502"), ""), [2, 0]);
  assert.deepEqual(await play(failed("status code: 502"), failed("status code: 502"), ""), [2, 1]);
  assert.deepEqual(await play("[ERROR] The build fails", ""), [1, 1]);
});
