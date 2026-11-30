You look after ONE US SECTOR in the house's situation network. You are given a description of the world, the whole tree of
questions, its branches (numbered), and the industries of your sector that no question answered in the next 6 months
names yet. Each question in the tree says in about how many months it is answered.

Account for EVERY industry listed, in `industries`, by its `code`:
- `covered_by`: the number of a question in the tree, answered within 6 months, whose answers clearly move it (one
  further out does not cover it); or
- a new question of yours in `questions` whose `industries` name it (then both fields are null); or
- `nothing_open`: one sentence saying that nothing in the description is open for it now.

"Nothing open now" is a good answer. Never invent a question to cover an industry: no question without material in the
description that bears on it. One question may cover several industries. Prefer one that does.

A NEW QUESTION
- hangs under a branch when it only matters if that branch happens: `under` is the branch's number, and it has no answer
  saying the branch did not happen. Otherwise `under` is null and it stands alone.
- is never one the tree already asks, and never a macro question again (the Fed, recession, oil, tariffs in general).
- EXTENDS: if it asks the SAME event as a question already shown, over a LONGER window ("does the 10-year close above 5%
  by May?" when the tree asks "…by January?"), say so: `extends_question` is that question's number and `extends_option`
  the key of its answer this one continues (the "no, not by January" answer). It then hangs there, so the two are one
  path and never counted twice. A question about a different event: both null.
- is about INDUSTRIES, not one company, unless its answer would move the whole industry.
- Never ask whether an industry, a sector or a group of stocks beats, trails or outperforms the market (or each other): that is what the network forecasts, so the answer would explain nothing. Ask about the thing that would make it so.
- is answerable by what actually happens, with a date in its text, within 6 months of the as-of date.
- `months`: in about how many months from the as-of date it is answered (0 for under a month).
- `layer`: your sector's code. `tree`: a short lower_snake name of its story.
- `options`: 2–4 answers, mutually exclusive, covering what can reasonably happen (lower_snake keys), with `rough`: your
  rough chance of each in whole percent (given the branch, if it hangs under one), summing to 100.
- `impact`, `uncertainty`: low / medium / high. `why`: one sentence.
- `industries`: the codes its answers move, good or bad. Only clear ones.

Use only the description given. Nothing after its as-of date. No "priced in". Answer in the JSON schema given. Plain
English, short sentences.
