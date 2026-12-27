import assert from "node:assert/strict";
import test from "node:test";
import { missingArtifacts, missingRanges } from "../../factory/lib/offline.mjs";
import { describeRefused, missingImages } from "../../factory/lib/template.mjs";

test("the template downloads what XWiki did not find when it installed the extension", () => {
  const logs = `Could not transfer artifact org.apache.httpcomponents:httpasyncclient:pom:4.1.4 from/to apache.snapshots
    (http://repository.apache.org/snapshots): status code: 403, reason phrase: Forbidden (403)
    Could not transfer artifact org.apache.httpcomponents:httpasyncclient:pom:4.1.4 from/to apache.snapshots
    Could not find artifact org.apache.httpcomponents:httpcore-nio:jar:4.4.10 in maven-local (file:///home/agent)
    Could not validate integrity of download from file:///home/agent/a.pom: Checksum validation failed`;
  assert.deepEqual(missingArtifacts("", logs),
    ["org.apache.httpcomponents:httpasyncclient:4.1.4:pom", "org.apache.httpcomponents:httpcore-nio:4.4.10:jar"]);
  assert.deepEqual(missingArtifacts("", "Could not find artifact a.b:c:jar:tests:1.0 in maven-local"),
    ["a.b:c:1.0:jar:tests"]);
  assert.deepEqual(missingArtifacts(""), []);
});

test("the Docker images that a test did not find are read from its output", () => {
  const line = "Can't get Docker image: RemoteDockerImage(imageName=testcontainers/ryuk:0.9.0, imagePullPolicy=a())";
  assert.deepEqual(missingImages(`${line}\n${line}`), ["testcontainers/ryuk:0.9.0"]);
  assert.deepEqual(missingImages('failed to resolve reference \\"docker.io/selenium/standalone-firefox:latest\\"'),
    ["selenium/standalone-firefox:latest"]);
  assert.deepEqual(missingImages("BUILD SUCCESS"), []);
});

test("a build that fails names the closed sites, for the operator to decide", () => {
  const said = describeRefused([{ kind: "ask", site: "nexus-snapshots.xwiki.org:443" },
    { kind: "ask", site: "registry-1.docker.io:443" }, { kind: "never", site: "a.docker.internal:443" }]);
  assert.match(said, /refused these sites, which may be the cause: nexus-snapshots\.xwiki\.org:443\. /);
  assert.equal(describeRefused([{ kind: "ask", site: "registry-1.docker.io:443" }]), "");
});

test("a library asked with a range of versions, and not found offline, is told with its range", () => {
  const line = "VersionRangeResolutionException: No versions available for io.sf.jclf:jclf-linear3:jar:[1.0.0,) within";
  assert.deepEqual(missingRanges(`${line}\n${line}`), ["io.sf.jclf:jclf-linear3:[1.0.0,)"]);
  assert.deepEqual(missingRanges("No versions available for org.webjars.npm:moment:jar:[2.29.4,3.0.0-0) within"),
    ["org.webjars.npm:moment:[2.29.4,3.0.0-0)"]);
  assert.deepEqual(missingRanges("BUILD SUCCESS"), []);
});
