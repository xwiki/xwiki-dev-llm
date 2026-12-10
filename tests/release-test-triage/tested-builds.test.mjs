// On 2026-12-10 the triage of stable-18.10.x reported "No failing test methods" from three builds
// still running, while the last finished Environment Tests build (#22) had five failures, one of
// them a flicker with no JIRA issue: a running build already carries a JUnit summary, but a partial one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickTestedBuilds } from '../../xwiki/scripts/jenkins.mjs';

const junit = (failCount, totalCount) => [{}, { failCount, totalCount }];

test('a build still running is not triaged, even with test results', () => {
  const builds = [
    { number: 23, result: null, building: true, actions: junit(0, 4242) },
    { number: 22, result: 'UNSTABLE', building: false, actions: junit(5, 9000) },
    { number: 21, result: 'UNSTABLE', building: false, actions: junit(2, 9000) }
  ];
  assert.deepEqual(pickTestedBuilds(builds, 2).map(build => build.number), [22, 21]);
  assert.equal(pickTestedBuilds(builds, 1)[0].failCount, 5);
});

test('builds without test results are skipped, and the count is honoured', () => {
  const builds = [
    { number: 20, result: 'ABORTED', building: false, actions: [{}] },
    { number: 19, result: 'SUCCESS', building: false, actions: junit(0, 10) },
    { number: 18, result: 'SUCCESS', building: false, actions: junit(0, 10) }
  ];
  assert.deepEqual(pickTestedBuilds(builds, 1).map(build => build.number), [19]);
  assert.deepEqual(pickTestedBuilds(undefined, 3), []);
});
