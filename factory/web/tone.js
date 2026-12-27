// What stands out in orange on the page of a fix: only what the operator has something to decide about.

/** How to show what the author of the fix warns about, `look` being why the fix needs a full review, if known. */
export const warningAs = (look) => look?.length === 0
  // The factory offers to merge at once: these are only limits.
  ? { title: "Good to know", tone: "known" } : { title: "Watch out", tone: "careful" };

/** Whether an open finding of the reviewer needs a decision: a nit can stay as it is. */
export const isToDecide = ({ severity }) => severity === "important";
