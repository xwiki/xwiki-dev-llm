// What the operator tells Claude to do in a discussion: they check it at once, without looking for its button.
/** Whether the operator told the session to do what it prepared: they are then asked to check it at once. */
export const DO_NOW = { type: "boolean", description: "True only when the operator's last message tells you to do what "
  + "you prepared, such as \"create it\", \"post it\" or \"close it\", and nothing is left to settle first. The page "
  + "then opens the text for them to check, by itself: say so in `reply` instead of naming a button." };

/**
 * What the operator told Claude to do with what the discussion prepared, as a choice of the page: "i" creates the
 * issue, "p" posts the message, and each shows its text first; "r" opens the issue again. It is asked
 * once: they can still say no.
 */
export function toldToDo(talk) {
  if (!talk?.doNow) return undefined;
  const choice = (talk.issues?.length > 0 && "i") || (talk.posts?.length > 0 && "p") || (talk.reopen && "r")
    || undefined;
  // The next one follows only when this one is done.
  talk.doNow = choice && { left: leftIn(talk) };
  return choice;
}

const leftIn = ({ issues = [], posts = [], reopen }) => issues.length + posts.length + Number(Boolean(reopen));
/** Stops there when the operator did not agree to the last one. */
export function goOnDoing(talk) {
  if (talk.doNow && !(leftIn(talk) < talk.doNow.left)) delete talk.doNow;
}
