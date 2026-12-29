// Whether a merged fix is what made CI red. A session without any tool compares what fails with the fix and with what
// else is new in the build, so that the operator is only asked when it cannot tell.
import { branchBuilds, changesOf, commitsBetween } from "./ci-facts.mjs";
import { askAlone } from "./known-issues.mjs";
import { object, upTo } from "./schema.mjs";
import { oneLine } from "./terminal.mjs";

const CAUSE = object({ by: { type: "string", enum: ["fix", "other", "unsure"] },
  corrected: { type: "boolean" }, why: upTo(500) });

/**
 * What made the red build of `verdict` fail, as `{ by, corrected, why }`: "fix", "other", or "unsure", which is also
 * the answer when it could not be found out, with `failed` then. `commits` are those of the fix on the branch, and
 * `about` says what it does.
 */
export async function causeOf({ repository, branch, commits, about, verdict, limits }, { ask = askAlone,
  facts = { branchBuilds, changesOf, commitsBetween } } = {}) {
  const { build, tests, failing, summary } = verdict;
  // What failed already is not from the fix: no session has anything to add, unless something else broke too.
  if (!summary && failing > 0 && failing === tests.length && tests.every(({ before }) => before)) {
    return { by: "other", why: "All that fails there failed before the merge too." };
  }
  try {
    const { good, revision } = await facts.branchBuilds({ repository, branch, build });
    const [fix, others, later] = await Promise.all([facts.changesOf(repository, commits),
      good ? facts.commitsBetween(repository, good.revision, revision, { files: true }) : undefined,
      facts.commitsBetween(repository, revision, branch)]);
    const { by, corrected, why } = await ask("cause", { fix: { ...about, commits: fix },
      build: { number: build, failing, tests, log: summary }, lastGoodBuild: good?.number,
      newInBuild: others?.filter(({ id }) => !commits.includes(id)) ?? "not known", afterBuild: later }, CAUSE, limits);
    return { by, corrected, why: oneLine(why, 500) };
  } catch (error) {
    return { by: "unsure", failed: true, why: `Claude could not look for the cause: ${oneLine(error.message, 300)}` };
  }
}
