// The proposal of an issue on forum.xwiki.org, which the operator posts under their name once they agree to its text.
import { readFile, writeFile } from "node:fs/promises";
import { heldTopic } from "./forum-wait.mjs";
import { earlierFiles } from "./made.mjs";
import { askTexts } from "./publish.mjs";
import { oneLine } from "./text.mjs";
import { CREDIT } from "./writing.mjs";

const FORUM = "https://forum.xwiki.org";

/** The headers of the operator's account, from the credentials of the `discourse` server; undefined without any. */
function account(env = process.env) {
  if (env.DISCOURSE_API_KEY && env.DISCOURSE_API_USERNAME) {
    return { "Api-Key": env.DISCOURSE_API_KEY, "Api-Username": env.DISCOURSE_API_USERNAME };
  }
  const { DISCOURSE_USER_API_KEY: key, DISCOURSE_USER_API_CLIENT_ID: client } = env;
  return key && client ? { "User-Api-Key": key, "User-Api-Client-Id": client } : undefined;
}

export const canPost = () => account() !== undefined;

// `![what it shows](<Design A.png>)`: Markdown wants the angle brackets around a name with spaces.
const IMAGE = /!\[([^\]\n]*)\]\((?:<([^>\n]+)>|([^)\s]+))\)/g;
const nameIn = (bracketed, plain) => {
  try {
    return bracketed ?? decodeURIComponent(plain);
  } catch {
    // Such as `50%.png`.
    return plain;
  }
};

/** The names of the files that the pictures of `body` show, without those that are already somewhere else. */
export const picturesIn = (body) => [...new Set([...body.matchAll(IMAGE)]
  .filter(([, , bracketed, plain]) => !/^(https?|upload):/.test(bracketed ?? plain))
  .map(([, , bracketed, plain]) => nameIn(bracketed, plain)))];

/** Whether `body` has a picture written in a way that IMAGE does not read: its file would not be sent. */
export const hasOther = (body) => /!\[[^\n]*\]\(/.test(body.replace(IMAGE, ""));

/** `body` with the address of each uploaded picture in place of its name. */
export const withAddresses = (body, uploaded) =>
  body.replace(IMAGE, (whole, what, bracketed, plain) => {
    const address = /^(https?|upload):/.test(bracketed ?? plain) ? undefined : uploaded[nameIn(bracketed, plain)];
    return address ? `![${what}](${address})` : whole;
  });

/** `body` with the line that credits Claude: it is added before the operator reads the text. */
/** The text of a topic, with the line that says it was written with Claude. */
export const credited = (body) => body.includes(CREDIT) ? body.trim() : `${body.trim()}\n\n${CREDIT}`;

async function ask(path, options, { headers, request }) {
  let response;
  try {
    response = await request(`${FORUM}${path}`, { signal: AbortSignal.timeout(60_000), ...options,
      headers: { Accept: "application/json", ...headers, ...options?.headers } });
  } catch (error) {
    throw new Error(`The forum did not answer (${error.message}).`);
  }
  if (!response.ok) {
    throw Object.assign(new Error(`The forum answered ${response.status}. ${oneLine(await response.text())}`.trim()),
      { refused: response.status < 500 });
  }
  return response.json();
}

/** Sends the `pictures`, by name, to the forum. Resolves to the address of each. */
async function upload(pictures, as) {
  const uploaded = {};
  for (const [name, content] of Object.entries(pictures)) {
    const form = new FormData();
    form.set("type", "composer");
    form.set("synchronous", "true");
    form.set("file", new Blob([content]), name);
    uploaded[name] = (await ask("/uploads.json", { method: "POST", body: form }, as).catch((error) => {
      // Whatever its error, the text itself is not posted.
      throw Object.assign(error, { refused: true });
    })).short_url;
  }
  return uploaded;
}

/**
 * Posts a proposal with its `pictures`, by name, as the operator. Resolves to the address of the topic, or to
 * undefined when a moderator must approve it first. Nothing is posted when the forum does not have its category or one
 * of its tags, as it would create the tag.
 */
export async function postProposal({ title, category, tags, body, pictures },
  { headers = account(), request = fetch } = {}) {
  const as = { headers, request };
  const { categories } = await ask("/site.json", {}, as);
  const id = categories.find(({ name }) => name === category)?.id;
  if (!id) throw new Error(`The forum has no category "${category}".`);
  const known = (await ask("/tags.json", {}, as)).tags.map((tag) => tag.name ?? tag.id);
  const unknown = tags.filter((tag) => !known.includes(tag));
  if (unknown.length > 0) throw new Error(`The forum has no such tag: ${unknown.join(", ")}.`);
  const uploaded = await upload(pictures, as);
  const post = { title, raw: withAddresses(body, uploaded), category: id, tags };
  const posted = await ask("/posts.json", { method: "POST", body: JSON.stringify(post),
    headers: { "Content-Type": "application/json" } }, as).catch((error) => {
    // It may be there all the same: a second try would then post it twice.
    throw error.refused ? error : Object.assign(new Error(error.message), { unsure: true });
  });
  return posted.topic_id && `${FORUM}/t/${posted.topic_slug}/${posted.topic_id}`;
}

/** What the forum may change in a title: its case, its spaces and its punctuation. */
const lettersOf = (title) => title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** The address of the operator's topic `title`, posted at `since`; undefined while a moderator has not approved it. */
export async function findTopic({ title, since }, { headers = account(), request = fetch } = {}) {
  const as = { headers, request };
  const name = headers["Api-Username"] ?? (await ask("/session/current.json", {}, as)).current_user.username;
  const { topic_list: { topics } } = await ask(
    `/topics/created-by/${encodeURIComponent(name)}.json?order=created`, {}, as);
  // An older one can have the same title. The clocks differ a little.
  const from = Date.parse(since) - 600_000;
  const found = topics.find((one) => lettersOf(one.title) === lettersOf(title) && Date.parse(one.created_at) >= from);
  return found && `${FORUM}/t/${found.slug}/${found.id}`;
}

/** What a topic says, its first post and the last ones, as anyone can read it. */
export async function readTopic(id, { most = 60, request = fetch } = {}) {
  const as = { headers: {}, request };
  const { title, slug, tags, closed, post_stream: { posts, stream } } =
    await ask(`/t/${id}.json?include_raw=1`, {}, as).catch((error) => {
      if (!error.refused) throw error;
      throw new Error(`Not everyone can read the topic ${id}: the factory does not work on it.`);
    });
  const wanted = stream.length > most ? [stream[0], ...stream.slice(1 - most)] : stream;
  const missing = wanted.filter((one) => !posts.some((post) => post.id === one));
  for (let i = 0; i < missing.length; i += 20) {
    const query = missing.slice(i, i + 20).map((one) => `post_ids[]=${one}`).join("&");
    posts.push(...(await ask(`/t/${id}/posts.json?include_raw=1&${query}`, {}, as)).post_stream.posts);
  }
  return { url: `${FORUM}/t/${slug}/${id}`, title, tags: (tags ?? []).map((tag) => tag.name ?? tag), closed,
    leftOut: stream.length - wanted.length,
    posts: posts.filter((post) => wanted.includes(post.id)).sort((one, other) => one.post_number - other.post_number)
      .map((post) => ({ number: post.post_number, author: post.username, name: post.name, at: post.created_at,
        answers: post.reply_to_post_number ?? undefined, text: post.raw })) };
}

/**
 * Posts an answer in a topic as the operator, with its `pictures`, by name, and to the post `to` when there is one.
 * Resolves to its address.
 */
export async function postReply({ topic, to, body, pictures = {} }, { headers = account(), request = fetch } = {}) {
  if (!headers) {
    throw Object.assign(new Error("The forum credentials of docs/setup.md are not set where you started the factory."),
      { refused: true });
  }
  const raw = withAddresses(body, await upload(pictures, { headers, request }));
  const posted = await ask("/posts.json", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ topic_id: topic, raw, ...to && { reply_to_post_number: to } }),
  }, { headers, request });
  return `${FORUM}/t/${topic}/${posted.post_number ?? ""}`;
}

/** What a topic that a discussion prepares is: it proposes something to the developers. */
export const NEW_TOPIC = { url: FORUM, category: "Development", tags: ["proposal"] };

/** What is wrong with a topic to post, `files` being the pictures that it can show, by name; undefined when nothing. */
export function problemWithTopic({ title, tags, body }, files) {
  const lacking = picturesIn(body).filter((name) => !Object.hasOwn(files, name));
  return !title.trim() && "A topic needs a title."
    || !tags.includes("proposal") && "Its tags must have `proposal`."
    || hasOther(body) && "A picture must be written as `![what it shows](<name.png>)`."
    || lacking.length > 0 && `The discussion has no such picture: ${lacking.join(", ")}.` || undefined;
}

const TITLE = { id: "title", label: "Title", file: "proposal-title.txt", rows: 1 };
const TAGS = { id: "tags", label: "Tags, separated by commas", file: "proposal-tags.txt", rows: 1 };
const BODY = { id: "body", label: "Text, in Markdown", file: "proposal.md", rows: 26 };
const tagsIn = (line) => line.split(",").map((tag) => tag.trim()).filter(Boolean);

/**
 * Has the operator read and correct the proposal of the discussion of the Triage, then posts it when they say so. Its
 * address is then the link of the answer of the Triage. Resolves to "later" when they decide later.
 */
export async function offerProposal({ term, record }, outside) {
  const { data } = record;
  const { answer } = data.stages.triage.result;
  const { proposal } = answer;
  if (!outside.canPost()) {
    term.say("The factory cannot post it, as the forum credentials of docs/setup.md are not set where you started it. "
      + "The text is in the discussion.");
    return undefined;
  }
  await writeFile(record.path(TITLE.file), `${oneLine(proposal.title)}\n`);
  await writeFile(record.path(TAGS.file), `${proposal.tags.join(", ")}\n`);
  await writeFile(record.path(BODY.file), `${credited(proposal.body)}\n`);
  const files = await earlierFiles(record, "triage", data.triageTalk?.said ?? []);
  const { choice, texts } = await askTexts({ term, record, title: "post this proposal on the forum?", go: "post it",
    view: "triage", back: "back to the Triage", fields: [TITLE, TAGS, BODY],
    what: `It posts this topic on forum.xwiki.org under your name, in the category ${proposal.category}. Its `
      + "pictures are shown below, and take the place of their names in the text."
      + (data.proposalTried ? " It may be on the forum already, as the last try had no answer: look there first." : ""),
    files: ({ body }) => picturesIn(body),
    check: ({ title, tags, body }) => problemWithTopic({ title, tags: tagsIn(tags), body }, files) });
  const [title, tags, body] = [TITLE, TAGS, BODY].map(({ id }) => texts?.[id]);
  answer.proposal = texts ? { ...proposal, title: oneLine(title), tags: tagsIn(tags), body: body.trim() }
    : { ...proposal, title: oneLine(await readFile(record.path(TITLE.file), "utf8")),
      tags: tagsIn(await readFile(record.path(TAGS.file), "utf8")),
      body: (await readFile(record.path(BODY.file), "utf8")).trim() };
  // The session does not know what the operator changed.
  if (JSON.stringify(answer.proposal) !== JSON.stringify(proposal)) data.proposalEdited = true;
  await record.save();
  if (choice !== "go") return choice === "later" ? choice : undefined;
  term.step("Triage: posting the proposal on the forum…");
  // Kept before: the factory can stop before it gets the answer.
  data.proposalTried = true;
  await record.save();
  try {
    const pictures = Object.fromEntries(picturesIn(body).map((name) => [name, files[name]]));
    data.proposalUrl = await outside.postProposal({ ...answer.proposal, pictures });
  } catch (error) {
    if (!error.unsure) delete data.proposalTried;
    await record.save();
    term.say(error.unsure ? `The proposal may be posted. ${oneLine(error.message)} Look at the forum.`
      : `The proposal is not posted. ${oneLine(error.message)}`);
    return undefined;
  }
  if (data.proposalUrl) answer.agreement.link = data.proposalUrl;
  else data.forum = heldTopic({ title: answer.proposal.title }, outside.now());
  delete data.proposalTried;
  await record.save();
  term.say(data.proposalUrl ? `The proposal is posted: ${data.proposalUrl}`
    : "The forum shows the proposal once a moderator approves it. The factory looks for it, then follows the answers.");
  return undefined;
}
