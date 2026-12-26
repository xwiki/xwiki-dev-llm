import assert from "node:assert/strict";
import test from "node:test";
import { missingArtifacts } from "../../factory/lib/template.mjs";

test("the template downloads what XWiki did not find when it installed the extension", () => {
  const logs = `Could not transfer artifact org.apache.httpcomponents:httpasyncclient:pom:4.1.4 from/to apache.snapshots
    (http://repository.apache.org/snapshots): status code: 403, reason phrase: Forbidden (403)
    Could not transfer artifact org.apache.httpcomponents:httpasyncclient:pom:4.1.4 from/to apache.snapshots
    Could not find artifact org.apache.httpcomponents:httpcore-nio:jar:4.4.10 in maven-local (file:///home/agent)
    Could not validate integrity of download from file:///home/agent/a.pom: Checksum validation failed`;
  assert.deepEqual(missingArtifacts(logs),
    ["org.apache.httpcomponents:httpasyncclient:4.1.4:pom", "org.apache.httpcomponents:httpcore-nio:4.4.10:jar"]);
  assert.deepEqual(missingArtifacts("Could not find artifact a.b:c:jar:tests:1.0 in maven-local"),
    ["a.b:c:1.0:jar:tests"]);
  assert.deepEqual(missingArtifacts(""), []);
});
