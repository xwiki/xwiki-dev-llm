// The parts of what a session may answer, as JSON schemas.
export const text = { type: "string" };
export const upTo = (maxLength) => ({ type: "string", maxLength });
/** A list of `items`, of at most `maxItems` when it is given. */
export const list = (items, maxItems) => ({ type: "array", items, ...maxItems && { maxItems } });
export const object = (properties) =>
  ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
/** The sites that a stage could not reach, and why it needs each. */
export const NEEDS_ACCESS = list(object({ site: text, why: text }));

/** What a session writes for the operator to post on the forum; its title is empty when there is none. */
export const PROPOSAL = object({ title: text, category: { type: "string", enum: ["Development", "Cristal", ""] },
  tags: list(text), body: text });
