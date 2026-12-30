// The discussion of a run that stopped: the operator asks Claude about it, or says what to do, before it goes on.
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { HOW_TO_REPLY } from "../made.mjs";
import { READ_TOOLS } from "../session.mjs";
import { stageSession } from "../stage.mjs";
import { choicesAt, stopOf } from "../stop.mjs";
import { REPLY, asData, stageRules } from "../writing.mjs";
import { answerIn, inSandbox, keepToDiscuss, keptIssue, withFiles } from "./common.mjs";

const STOP_SESSION = { session: "stopSession", file: "stop-session.tar" };
const STOP_ANSWER = { type: "object", properties: { reply: REPLY }, required: ["reply"], additionalProperties: false };

/** The last answer of the stage, which its record does not have as nothing was made of it. */
async function lastAnswer({ folder, path, data }, id) {
  const { attempts } = data.stages[id];
  const rounds = (await readdir(folder)).map((name) => new RegExp(`^${id}-${attempts}-(\\d+)\\.jsonl$`).exec(name))
    .filter(Boolean).toSorted((a, b) => b[1] - a[1]);
  if (rounds.length === 0) return undefined;
  const line = (await readFile(path(rounds[0][0]), "utf8")).split("\n")
    .findLast((one) => one.startsWith('{"type":"result"'));
  try {
    return JSON.parse(line).structured_output;
  } catch {
    // It was cut.
    return undefined;
  }
}

/**
 * Has Claude answer a `message` of the operator about why the run stopped. What a vulnerability is about goes nowhere:
 * the session then has no web.
 */
export async function discussStop({ term, record, config }, message, outside) {
  const { data } = record;
  const stop = stopOf(data);
  if (!stop) return;
  const { id, why, secret } = stop;
  const talk = data.stopTalk ??= { said: [] };
  if (talk.of !== id || talk.why !== why) delete data[STOP_SESSION.session];
  Object.assign(talk, { of: id, why });
  data.stages.discuss ??= { attempts: 0, refusals: [] };
  data.stages.discuss.attempts += 1;
  const name = `factory-${data.key.toLowerCase()}-discuss`;
  await answerIn(talk, { term, record, message, ...STOP_SESSION, work: async (from, said) => {
    const folder = record.path("checkout");
    const url = await outside.checkout(data.repository, folder);
    return inSandbox(name, { record, config, folder, url, small: true, closed: secret }, async () => {
      const change = ["fix.patch", "reproduce.patch"].map((file) => record.path(file)).find((file) => existsSync(file));
      const patch = change ? await readFile(change) : Buffer.alloc(0);
      // It may be of another commit: the discussion does not need it.
      const hasChange = patch.length > 0
        && await outside.sendPatch(name, patch).then(() => true, () => false);
      if (from) await outside.restoreSession(name, await readFile(record.path(STOP_SESSION.file)));
      const [buttons] = choicesAt(stop);
      const prompt = from ? message : [await stageRules("stopped"), HOW_TO_REPLY,
        secret && "You have no web here, as this may be a vulnerability that is not public.",
        asData({ issue: await keptIssue(record), step: id, stoppedBecause: why ?? "The operator stopped it.",
          itsLastAnswer: await lastAnswer(record, id), hasChange, triage: data.stages.triage?.result?.answer,
          plan: data.stages.plan?.result?.answer, saidOfTheFix: data.talk?.said.map(({ by, text }) => ({ by, text })),
          buttons: Object.values(buttons) }).trimEnd(),
        said.length > 0 && `The discussion so far:\n\n${said.map(({ by, text }) => `${by}: ${text}`).join("\n\n")}`,
        `The operator writes:\n\n${message}`].filter(Boolean).join("\n\n");
      return withFiles({ record, name, of: "stop", said }, () => stageSession({
        term, record, config, id: "discuss", label: "Discussion", name, prompt, schema: STOP_ANSWER, closed: secret,
        tools: READ_TOOLS, from, quiet: true, keep: keepToDiscuss({ record, name, ...STOP_SESSION }, outside),
        check: async ({ reply }) => reply.trim() ? {} : { problem: "You did not answer the operator in `reply`." },
      }, outside), outside);
    }, outside);
  }, keep: () => {} });
}
