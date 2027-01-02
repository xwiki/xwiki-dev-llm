// The issues that are in XWiki's OpenProject instead of JIRA: the same functions, with the same results. Which fields
// an issue needs is not decided here.
import { oneLine } from "./text.mjs";

const SITE = "https://op.xwiki.org";
const API = `${SITE}/api/v3/`;
/** The fields that the instance added, by the name it gives them: their ids are its own. */
const ADDED = { documentation: "Documentation", releaseNotes: "Documentation in Release Notes", tests: "Tests" };
/** How a closed issue is called: with how it was closed. */
const CLOSED = "Closed - ";
/** Its relations are read from one issue to the other. */
const RELATIONS = { "relates to": "relates", "depends on": "requires", duplicates: "duplicates" };

const titles = (links) => [links ?? []].flat().map(({ title }) => title).filter(Boolean);
const elements = (collection) => collection?._embedded?.elements ?? [];
const idOf = ({ href }) => Number(href.split("/").at(-1));
const resolutionOf = (status) => status?.startsWith(CLOSED) ? status.slice(CLOSED.length) : undefined;
const same = (one, two) => one.length === two.length && one.every((value) => two.includes(value));
const asParameter = (value) => encodeURIComponent(JSON.stringify(value));

/** Reads or writes at `path`, as the owner of `token` if there is one. Resolves to undefined for what is not there. */
async function call(path, { method = "GET", body, token, request = fetch } = {}) {
  const form = body instanceof FormData;
  let response;
  try {
    response = await request(path.startsWith("/") ? SITE + path : API + path, { method,
      signal: AbortSignal.timeout(60_000), headers: { ...token ? { Authorization: `Bearer ${token}` } : {},
        ...body && !form ? { "Content-Type": "application/json" } : {} },
      body: body && !form ? JSON.stringify(body) : body });
  } catch (error) {
    if (method === "GET") throw error;
    // It may be there all the same: a second try would then make another one.
    throw new Error(`OpenProject did not answer (${error.message}). Look there before you try again.`);
  }
  if (response.status === 404 && method === "GET") return undefined;
  if (!response.ok) {
    const said = await response.json().then(({ message }) => message, () => "");
    throw new Error(`OpenProject answered ${response.status}. ${oneLine(said ?? "")}`.trim());
  }
  return response.json();
}

/** `call` for what must be there. */
async function need(path, options) {
  const found = await call(path, options);
  if (!found) throw new Error(`OpenProject answered 404 for ${path}`);
  return found;
}

/** The keys of the projects of the instance that everyone can read. */
export const readKeys = async (request) =>
  elements(await need("projects?pageSize=200", { request })).map(({ identifier }) => identifier);

/** The key of the project that an address of the instance names. */
export const keyOfProject = async (name, request) =>
  (await call(`projects/${encodeURIComponent(name)}`, { request }))?.identifier;

/** The names of the added fields in an issue, by the ones used here. */
async function addedFields({ _links: { schema } }, options) {
  const fields = Object.entries(await need(schema.href, options));
  return Object.fromEntries(Object.entries(ADDED).map(([field, name]) =>
    [field, fields.find(([, one]) => one?.name === name)?.[0]]));
}

/** What the fields of an issue have, as the values of a correction. */
function valuesOf(issue, added) {
  const { type, priority, observedInVersions, targetVersions, category, labels, assignee, status } = issue._links;
  const of = (field) => added[field] ? [issue[added[field]] ?? []].flat() : [];
  return { type: titles(type), priority: titles(priority), affects: titles(observedInVersions),
    components: titles(category), labels: titles(labels), fix: titles(targetVersions), assignee: titles(assignee),
    documentation: of("documentation").filter(Boolean), releaseNotes: of("releaseNotes").filter(Boolean),
    tests: titles(issue._links[added.tests]), resolution: [resolutionOf(status.title)].filter(Boolean) };
}

/** The name of who reported the issue; undefined when it cannot be read. */
export const readReporter = async (key, request) =>
  (await call(`work_packages/${key}`, { request }))?._links.author?.title;

/** Reads the issue without logging in. */
export async function readIssue(key, request) {
  const issue = await call(`work_packages/${key}`, { request });
  if (!issue) return undefined;
  const [added, activities] = await Promise.all([addedFields(issue, { request }),
    need(`work_packages/${key}/activities`, { request })]);
  const said = elements(activities).filter(({ comment }) => comment?.raw?.trim());
  const authors = new Map(await Promise.all([...new Set(said.map(({ _links: { user } }) => user.href))]
    .map(async (href) => [href, (await call(href, { request }).catch(() => undefined))?.name])));
  const links = await Promise.all(elements(issue._embedded.relations).map(async (relation) => {
    const mine = idOf(relation._links.from) === issue.id;
    const other = relation._links[mine ? "to" : "from"];
    const { displayId } = await call(other.href, { request }) ?? {};
    return `${mine ? relation.type : relation.reverseType} ${displayId ?? "an issue"}: ${other.title}`;
  }));
  const now = valuesOf(issue, added);
  const [resolution] = now.resolution;
  return { key, title: issue.subject, description: issue.description?.raw ?? "", type: now.type[0],
    status: resolution ? "Closed" : issue._links.status.title, resolution, assignee: now.assignee[0],
    priority: now.priority[0], affects: now.affects, fixVersions: now.fix, documentation: now.documentation,
    releaseNotes: now.releaseNotes, components: now.components, labels: now.labels,
    // It has no issue that only some can read.
    restricted: false,
    comments: said.map(({ createdAt, comment, _links: { user } }) =>
      ({ author: authors.get(user.href), created: createdAt, body: comment.raw })), links };
}

/** What the fields of a project can hold. */
export async function readProject(key, request) {
  const { id } = await need(`projects/${key}`, { request });
  const read = async (path) => elements(await need(path, { request }));
  const [versions, categories, types, priorities, labels] = await Promise.all([
    read(`projects/${id}/versions?pageSize=500`), read(`projects/${id}/categories`), read(`projects/${id}/types`),
    read("priorities"), read(`workspaces/${id}/labels?pageSize=500`)]);
  const names = (list) => list.map(({ name }) => name);
  // JIRA gives the oldest first, and only the last ones may be kept.
  versions.reverse();
  return { versions: names(versions.filter(({ status }) => status === "closed")),
    unreleased: names(versions.filter(({ status }) => status !== "closed")), components: names(categories),
    types: names(types), priorities: names(priorities), labels: names(labels), relations: Object.keys(RELATIONS) };
}

const OPEN = { status: { operator: "o", values: [] } };
const NOBODY = { assignee: { operator: "!*", values: [] } };

/** The most issues that a search gives. */
const MOST_FOUND = 200;

/** The issues of `projects` that pass `filters`, the last created first. */
async function search(projects, filters, request) {
  const ids = await Promise.all(projects.map(async (key) => String((await need(`projects/${key}`, { request })).id)));
  const all = [{ project: { operator: "=", values: ids } }, ...filters];
  return elements(await need(`work_packages?pageSize=${MOST_FOUND}&sortBy=${
    asParameter([["createdAt", "desc"]])}&filters=${asParameter(all)}`, { request }));
}

/** The keys of the open issues that nobody has, as openIssues() of intake.mjs gives those of JIRA. */
export async function openIssues({ projects, types, since, known = [] }, request) {
  const found = (await search(projects, [OPEN, NOBODY], request))
    .filter(({ displayId, createdAt, _links: { type } }) => types.includes(type.title) && !known.includes(displayId)
      && (!since || Date.parse(createdAt) > Date.parse(since)));
  const weight = ({ _links: { priority } }) => ["Blocker", "Critical", "Normal", "Low"].indexOf(priority.title);
  return (since ? found.reverse() : found.sort((one, other) => weight(one) - weight(other)))
    .map(({ displayId }) => displayId);
}

/** The open issues of a project, as `KEY: title`, the last ones first. */
export const openTitles = async (project, request) =>
  (await search([project], [OPEN], request)).map(({ displayId, subject }) => `${displayId}: ${subject}`);

/** The same for a search in a part of a repository: its projects are small, so it gets the last ones of all. */
export async function titlesAbout(project, _, request) {
  const titles = await openTitles(project, request);
  return { titles, partial: titles.length >= MOST_FOUND };
}

/** The issues of a project that can say the same as another one: those that the owner of `token` can read. */
export async function readLikely(project, _, { token = TOKEN(), request } = {}) {
  const { id } = await need(`projects/${project}`, { token, request });
  const filters = asParameter([{ project: { operator: "=", values: [String(id)] } },
    { status: { operator: "*", values: [] } }]);
  const found = elements(await need(`work_packages?pageSize=1000&filters=${filters}&sortBy=${
    asParameter([["updatedAt", "desc"]])}`, { token, request }));
  return found.map(({ displayId, subject, description, _links: { status } }) => ({ key: displayId, title: subject,
    description: description?.raw ?? "", state: status.title, restricted: false }));
}

/** What a closing issue has and can have, as readClosing() of issue-fields.mjs says it. */
export async function readClosing(key, others = [], request) {
  const [issue, { versions, unreleased, components }, ...found] = await Promise.all([
    need(`work_packages/${key}`, { request }), readProject(key.split("-")[0], request),
    ...others.map((one) => call(`work_packages/${one}`, { request }))]);
  return { now: valuesOf(issue, await addedFields(issue, { request })), versions: [...versions, ...unreleased],
    released: versions, components, others: Object.fromEntries(found.filter(Boolean).map((one) =>
      [one.displayId, { type: one._links.type.title, title: one.subject }])) };
}

/** Whether an issue was opened again after `since`. */
export async function wasReopened(key, since, request) {
  return elements(await need(`work_packages/${key}/activities`, { request }))
    .some(({ createdAt, details = [] }) => Date.parse(createdAt) > Date.parse(since)
      && details.some(({ raw }) => /^Status changed from Closed\b.* to (?!Closed\b)/.test(raw ?? "")));
}

const TOKEN = () => process.env.OPENPROJECT_API_TOKEN;

/** The name of the owner of `token`. */
export const whoAmI = async ({ token = TOKEN(), request } = {}) => (await need("users/me", { token, request })).name;

/** Where each of `names` is, among those that the `list` at `path` has. */
async function linksTo(names, path, options) {
  const list = names.length > 0 ? elements(await need(path, options)) : [];
  return names.map((name) => {
    const found = list.find((one) => one.name === name);
    if (!found) throw new Error(`OpenProject has no "${oneLine(name)}" there`);
    return { href: found._links.self.href };
  });
}

/** What OpenProject would say of `body` at `path`: it saves nothing. Fails when it would refuse it. */
async function tryOut(path, body, options) {
  const { _embedded: { validationErrors = {}, schema }, _links } =
    await call(`${path}/form`, { ...options, method: "POST", body });
  const wrong = Object.values(validationErrors).map(({ message }) => message);
  if (wrong.length > 0) throw new Error(`OpenProject refuses it: ${oneLine(wrong.join(" "), 500)}`);
  if (!_links.commit) throw new Error("Your account may not do it in OpenProject");
  return schema;
}

/** Creates an issue in a project as the owner of `token`. Resolves to its key. */
export async function createIssue(project, { type, title, description, affects, components, confidential },
  { token = TOKEN(), request } = {}) {
  if (confidential) throw new Error("OpenProject has no confidential issues: everyone could read it.");
  const options = { token, request };
  const { id } = await need(`projects/${project}`, options);
  const [[kind], versions, [category]] = await Promise.all([linksTo([type], `projects/${id}/types`, options),
    linksTo(affects, `projects/${id}/versions?pageSize=500`, options),
    // An issue has only one.
    linksTo(components.slice(0, 1), `projects/${id}/categories`, options)]);
  const body = { subject: oneLine(title), description: { format: "markdown", raw: description },
    _links: { project: { href: `/api/v3/projects/${id}` }, type: kind,
      ...versions.length > 0 ? { observedInVersions: versions } : {}, ...category ? { category } : {} } };
  await tryOut("work_packages", body, options);
  const { displayId } = await call("work_packages?notify=false", { ...options, method: "POST", body });
  return displayId;
}

/** Attaches the PNG picture `content` to an issue, as the owner of `token`. */
export async function attachToIssue(key, name, content, { token = TOKEN(), request } = {}) {
  const body = new FormData();
  body.append("metadata", new Blob([JSON.stringify({ fileName: name })], { type: "application/json" }));
  body.append("file", new Blob([content], { type: "image/png" }), name);
  await call(`work_packages/${key}/attachments?notify=false`, { method: "POST", body, token, request });
}

/** Adds the version `name`, open, to a project as the owner of `token`, unless it is there. */
export async function createVersion(project, name, { token = TOKEN(), request } = {}) {
  const { id } = await need(`projects/${project}`, { token, request });
  const versions = elements(await need(`projects/${id}/versions?pageSize=500`, { token, request }));
  if (versions.some((version) => version.name === name)) return;
  await call("versions", { method: "POST", token, request, body: { name, status: "open",
    sharing: versions[0]?.sharing ?? "none", _links: { definingProject: { href: `/api/v3/projects/${id}` } } } });
}

/**
 * Makes `changes` to the issue as the owner of `token`, then reads them back, as correctIssue() of issue-fields.mjs
 * does in JIRA: what is there already is left alone, and nothing is written when a field is no longer what the operator
 * saw. Nobody gets a mail.
 */
export async function correctIssue(key, changes, { token = TOKEN(), request } = {}) {
  const options = { token, request };
  const words = (body) => body.split(/\s+/).join(" ").trim();
  const read = async () => {
    const [issue, activities] = await Promise.all([need(`work_packages/${key}`, options),
      need(`work_packages/${key}/activities`, options)]);
    const linked = elements(issue._embedded.relations).flatMap(({ _links: { from, to } }) => [idOf(from), idOf(to)]);
    const added = await addedFields(issue, options);
    const now = valuesOf(issue, added);
    return { issue, added, now, linked,
      comments: elements(activities).map(({ comment }) => words(comment?.raw ?? "")) };
  };
  const others = new Map(await Promise.all(changes.filter(({ field }) => field === "link").map(async (change) =>
    [change.key, (await need(`work_packages/${change.key}`, options)).id])));
  // Undefined when the field has neither its old value nor its new one.
  const isDone = ({ now, linked, comments }, { field, key: other, from, to }) => {
    // OpenProject takes one link between two issues: another one would be refused, whatever it says.
    if (field === "link") return linked.includes(others.get(other));
    if (field === "comment") return comments.includes(words(to[0]));
    if (field === "reopen") return now.resolution.length === 0;
    if (same(now[field], to)) return true;
    return same(now[field], from) ? false : undefined;
  };
  const before = await read();
  const stale = changes.find((change) => isDone(before, change) === undefined);
  if (stale) throw new Error(`Someone changed this field since the factory read it. ${stale.text}`);
  const todo = changes.filter((change) => !isDone(before, change));
  const project = `projects/${idOf(before.issue._links.project)}`;
  const versions = `${project}/versions?pageSize=500`;
  const one = async (to, path) => (await linksTo(to, path, options))[0] ?? { href: null };
  const fields = {};
  const links = {};
  const set = {
    type: async (to) => { links.type = await one(to, `${project}/types`); },
    priority: async (to) => { links.priority = await one(to, "priorities"); },
    components: async (to) => {
      if (to.length > 1) throw new Error("An issue of OpenProject has only one category");
      links.category = await one(to, `${project}/categories`);
    },
    affects: async (to) => { links.observedInVersions = await linksTo(to, versions, options); },
    fix: async (to) => { links.targetVersions = await linksTo(to, versions, options); },
    labels: async (to) => {
      links.labels = await linksTo(to, `workspaces/${idOf(before.issue._links.project)}/labels?pageSize=500`, options);
    },
    assignee: async ([name]) => {
      const me = name && await need("users/me", options);
      if (name && me.name !== name) throw new Error(`The factory only assigns an issue to you, not to ${name}`);
      links.assignee = { href: name ? `/api/v3/users/${me.id}` : null };
    },
    documentation: ([value = null]) => { fields[before.added.documentation] = value; },
    releaseNotes: ([value = null]) => { fields[before.added.releaseNotes] = value; },
    tests: async (to) => {
      // Only a form gives the values of such a field.
      const { [before.added.tests]: field } =
        await tryOut(`work_packages/${key}`, { lockVersion: before.issue.lockVersion }, options);
      const allowed = field._embedded.allowedValues;
      links[before.added.tests] = to.map((value) =>
        ({ href: allowed.find((option) => option.value === value)._links.self.href }));
    },
  };
  for (const { field, to } of todo) await set[field]?.(to);
  const patch = async (lockVersion, changed) => {
    const body = { lockVersion, ...changed };
    await tryOut(`work_packages/${key}`, body, options);
    return call(`work_packages/${key}?notify=false`, { ...options, method: "PATCH", body });
  };
  let { lockVersion } = before.issue;
  if (Object.keys(links).length > 0 || Object.keys(fields).length > 0) {
    ({ lockVersion } = await patch(lockVersion, { ...fields, _links: links }));
  }
  for (const { relation, key: other } of todo.filter(({ field }) => field === "link")) {
    await call(`work_packages/${key}/relations?notify=false`, { ...options, method: "POST", body: {
      type: RELATIONS[relation], _links: { from: { href: `/api/v3/work_packages/${before.issue.id}` },
        to: { href: `/api/v3/work_packages/${others.get(other)}` } } } });
  }
  for (const { to, notify = false } of todo.filter(({ field }) => field === "comment")) {
    await call(`work_packages/${key}/activities?notify=${notify}`, { ...options, method: "POST",
      body: { comment: { raw: to[0] } } });
  }
  // Closed last, once its fields are right.
  const closing = todo.find(({ field }) => field === "resolution");
  if (closing || todo.some(({ field }) => field === "reopen")) {
    const [status] = await linksTo([closing ? `${CLOSED}${closing.to[0]}` : "In Progress"], "statuses", options);
    // A comment changes it too.
    ({ lockVersion } = await need(`work_packages/${key}`, options));
    await patch(lockVersion, { _links: { status } });
  }
  const after = await read();
  const missing = changes.find((change) => !isDone(after, change));
  if (missing) throw new Error(`OpenProject took the change but does not show it. ${missing.text}`);
}
