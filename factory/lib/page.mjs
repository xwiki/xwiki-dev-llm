// The operator's screen: a page of this machine that shows the run as it goes and asks the questions. It offers what
// the terminal does, so that the run does not know which one it talks to.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { live } from "./live.mjs";
import { run } from "./sbx.mjs";
import { notify, plain } from "./terminal.mjs";

const WEB = new URL("../web/", import.meta.url);
const ASSETS = { "": ["index.html", "text/html"], "page.js": ["page.js", "text/javascript"],
  "page.css": ["page.css", "text/css"] };
const PATCHES = ["fix.patch", "reproduce.patch"];
const HEADERS = {
  "Cache-Control": "no-store", "Referrer-Policy": "same-origin", "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; "
    + "frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
const MAX_ACTIVITY = 300;
const MAX_ANSWER = 1024 * 1024;

/** The steps of a run and where it is, from its record. `doing` is "running", "waiting" or "ended". */
export function steps({ stages, outcome, review, publish }, doing) {
  const done = {
    triage: Boolean(stages.triage?.result) && outcome?.state === "accepted",
    reproduce: stages.reproduce?.result?.answer?.outcome === "done",
    fix: Boolean(stages.fix?.result),
    review: Boolean(stages.review?.result || review?.approved),
    decision: Boolean(review?.approved),
    publish: Boolean(publish?.url) && publish.sent === publish.fix,
    respond: Boolean(publish?.ended),
  };
  let reached = false;
  return Object.entries(done).map(([id, finished]) => {
    if (reached) return { id, state: "todo" };
    if (finished) return { id, state: "done" };
    reached = true;
    return { id, state: outcome?.state === "refused" ? "refused" : doing };
  });
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_ANSWER) throw new Error("The answer is too long");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

async function openBrowser(url) {
  const program = { darwin: "open", win32: "explorer" }[process.platform] ?? "xdg-open";
  await run(program, [url], { timeout: 10_000 }).catch(() => {});
}

/**
 * Starts the page of the run on `key`. Only this machine can reach it, and only with the secret in its address, which
 * other pages of the browser do not know. `log` prints in the terminal.
 */
export async function openPage(key, { log = console.log, tell = notify, show = openBrowser } = {}) {
  const secret = randomUUID();
  const clients = new Set();
  const activity = [];
  let record;
  let notes = [];
  let question;
  let answered;
  // What the operator can do while the run only waits: `{ id, choices }`.
  let offer;
  let accept;
  let phase = { text: "Starting…", since: Date.now() };
  let ended;

  const send = (client, event, data) => client.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const doing = () => {
    if (ended) return "ended";
    return question ? "waiting" : "running";
  };
  const state = () => {
    const data = record?.data ?? { stages: {}, costUsd: 0, activeMs: 0 };
    const { title, costUsd, activeMs, stages, outcome, review, reviewer, publish, respond } = data;
    return {
      key, title, costUsd, activeMs, steps: steps(data, doing()), notes, question, phase, ended, outcome,
      results: Object.fromEntries(Object.entries(stages).map(([id, { result }]) => [id, result])),
      findings: reviewer?.findings ?? [], proof: reviewer?.proof, comments: review?.comments, url: publish?.url,
      pull: respond?.pull, items: respond?.items ?? respond?.last, offer, now: Date.now(),
    };
  };
  const changed = () => {
    for (const client of clients) send(client, "state", state());
  };
  const add = ({ kind, text, detail, progress }) => {
    const line = { kind, text: plain(text, 1000), detail: detail && plain(detail, 1000), progress, at: Date.now() };
    activity.push(line);
    if (activity.length > MAX_ACTIVITY) activity.shift();
    for (const client of clients) send(client, "activity", line);
  };
  live.on("activity", add);

  const answer = async (request, response) => {
    const { id, choice, text, values } = await readBody(request);
    if (offer?.id === id && Object.hasOwn(offer.choices, choice)) {
      response.writeHead(204, HEADERS).end();
      accept(choice);
      return;
    }
    const fits = question?.choices ? Object.hasOwn(question.choices, choice)
      : typeof text === "string" || (question?.cancel && choice === "cancel");
    // Answered already, perhaps from another tab.
    if (!question || question.id !== id || !fits) {
      response.writeHead(409, HEADERS).end();
      return;
    }
    const { resolve, reject, apply } = answered;
    question = undefined;
    answered = undefined;
    notes = [];
    phase = { text: "Going on…", since: Date.now() };
    response.writeHead(204, HEADERS).end();
    try {
      if (values && apply) await apply(values);
    } catch (error) {
      reject(error);
      return;
    }
    changed();
    resolve(choice === "cancel" ? undefined : choice ?? text.trim());
  };

  const serve = async (request, response) => {
    const { port } = server.address();
    const refuse = (code) => response.writeHead(code, HEADERS).end();
    const [, given, name = ""] = request.url.split("/");
    if (request.headers.host !== `127.0.0.1:${port}` || given !== secret) return refuse(404);
    if (request.method === "POST" && name === "answer") {
      return request.headers.origin === `http://127.0.0.1:${port}` ? answer(request, response) : refuse(403);
    }
    if (request.method !== "GET") return refuse(405);
    if (name === "events") {
      response.writeHead(200, { ...HEADERS, "Content-Type": "text/event-stream" });
      clients.add(response);
      request.on("close", () => clients.delete(response));
      send(response, "start", activity);
      return send(response, "state", state());
    }
    const reply = (type, content) =>
      response.writeHead(200, { ...HEADERS, "Content-Type": `${type}; charset=utf-8` }).end(content);
    if (PATCHES.includes(name) && record) {
      return reply("text/plain", await readFile(record.path(name)).catch(() => ""));
    }
    if (!Object.hasOwn(ASSETS, name)) return refuse(404);
    const [file, type] = ASSETS[name];
    return reply(type, await readFile(new URL(file, WEB)));
  };
  const server = createServer((request, response) => {
    serve(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(400, HEADERS);
      response.end();
    });
  });
  await new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = `http://127.0.0.1:${server.address().port}/${secret}/`;
  log(`The run is in your browser: ${url}`);
  await show(url);

  const note = (kind, text, label) => {
    if (!String(text ?? "").trim()) return;
    notes.push({ kind, text: plain(text, 3000).trim(), label });
    changed();
  };
  const wait = async (title, asked, apply) => {
    question = { id: randomUUID(), title, ...asked };
    const reply = new Promise((resolve, reject) => {
      answered = { resolve, reject, apply };
    });
    changed();
    log(`Waiting for you in the browser: ${title.trim()}`);
    await tell(title.trim());
    return reply;
  };
  return {
    page: true,
    url,
    /** Shows the run of this record, each time it is saved. */
    follow(opened) {
      record = opened;
      const save = record.save.bind(record);
      record.save = async () => {
        await save();
        changed();
      };
      changed();
    },
    say: (text) => note("text", text),
    title: (text) => note("title", text),
    field: (label, text) => note("field", text, label),
    item: (text) => note("item", text),
    block: (text) => note("text", text),
    step(text) {
      const last = text.split("\n").at(-1);
      phase = { text: plain(last), since: Date.now() };
      notes = [];
      log(last);
      add({ kind: "phase", text: last });
      changed();
    },
    line: (prompt, { cancel = false } = {}) => wait(prompt, { cancel }),
    /**
     * `view` is the step whose content goes with the question, `main` the answer that stands out, and `texts` what the
     * operator can edit in `fields`: `apply` gets it as they left it, before the answer.
     */
    ask: (title, choices, { view, main, texts, fields, apply } = {}) =>
      wait(title, { choices, view, main, texts, fields }, apply),
    tell,
    /** Waits `ms`, or until the operator takes one of the `choices`, which it then resolves to. */
    pause(ms, choices) {
      offer = { id: randomUUID(), choices };
      changed();
      return new Promise((resolve) => {
        const timer = setTimeout(() => accept(), ms);
        accept = (choice) => {
          clearTimeout(timer);
          offer = undefined;
          resolve(choice);
        };
      });
    },
    /** Shows how the run ended, then stops the page. */
    async close(message) {
      ended = { text: plain(message) };
      question = undefined;
      changed();
      live.off("activity", add);
      for (const client of clients) client.end();
      const force = setTimeout(() => server.closeAllConnections(), 500);
      await new Promise((resolve) => {
        server.close(resolve);
        server.closeIdleConnections();
      });
      clearTimeout(force);
    },
  };
}
