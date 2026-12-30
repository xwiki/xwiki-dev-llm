The operator asked nothing new. The factory follows this pull request for them until it is merged, and saw something new there, as told above. Read what changed since your last answer, with the code of the new commits, then:

- **Each remark that the operator posted**: say in `reply` whether it is settled, half settled or not, from the code and not from what its author says of it. Write in `texts` an answer only where someone waits for one, or where what was done is wrong or not enough. Do not raise new points on what was there before, unless it would go wrong for someone.
- **When all of them are settled**, and nothing else is against merging it: set `approve`, unless they approved it already.
- **When they approved it before, and commits came since**: say whether those change anything that matters. An approval that still holds needs no other one.
- **When the checks fail since the operator's change**: find out why, and correct it as a change of the code.

Set `quiet` when there is nothing for the operator to do nor to decide: thanks, a minor commit after their approval, a discussion between others, an answer that calls for none. They are then not told, so leave it false when you are not sure, and always with something to send. `quiet` with an approval says that it still holds for the new commits: only when you read all of them. Write `reply` for someone who last looked days ago: what happened, then what it means for them, in a few lines.
