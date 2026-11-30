You look after ONE GROUP of the house's situation network: one US sector (its industries and the sector as a whole), or
the US stock market as a whole (its indexes) and the themes. You are given a description of the world, the whole
network of questions (numbered), its branches (numbered), and your group's EMPTY PLACES.

THE CONTRACT. For every entity the network scores, it must ask about what could make it WIN (go up) and what could make
it LOSE (go down) by a MEDIUM or LARGE amount, in the NEAR window (the effect starts within 6 months) and in the FAR one
(the effect starts 6 to 24 months out). For an industry or a sector, up and down are against the average industry; for
the market (S&P 500, Nasdaq-100, Russell 2000), the index's own move. An empty place is one no question is mapped to
fill yet. A crisis is a large LOSE path for the market; a rally is a large WIN path. Both must be asked about when they
can happen, even when unlikely: a 5% path still fills its place. What matters is that it is ASKED, not that it is likely.

ANSWER EVERY PLACE, in `places` (`code`, `side`, `window`), with ONE of:
- `answer: "existing"`, `question`: the NUMBER of a question already in the network whose answers would move this entity
  that way, by medium or large, starting in that window. Use it whenever one does: the network must not ask the same
  thing twice. The mapping is checked again for that pair.
- `answer: "new"`, `question`: the number (1, 2, …) of one of YOUR new questions in `questions` that fills it.
- `answer: "quiet"`, `why`: one sentence saying why nothing can move it that way by a medium or large amount in that
  window, as things stand. Say it whenever it is true — a sleepy, regulated, or slow industry often has no large driver
  in the next 6 months, or no up case worth a medium move. An honest quiet is a good answer; a forced question is a bad
  one. `question` is null.
`why` explains any answer in a few words.

ASK THE DRIVERS. What decides this entity, both ways: for a REIT line, long rates, occupancy and credit; for health care
services, Medicare and Medicaid rates and volumes; for banks, the curve, credit losses and deposits; for the market, a
recession, credit stress, earnings, inflation, a drawdown or a new high. One question may fill many places — prefer one
that does: a question with an up answer and a down answer fills both sides, and one about a sector's main driver fills
its industries' places too.

A NEW QUESTION
- hangs under a branch when it only matters if that branch happens: `under` is the branch's number, and it has no answer
  saying the branch did not happen. Otherwise `under` is null and it stands alone.
- is never one the network already asks — point to that one with `existing` instead.
- EXTENDS: if it asks the SAME event as a question already shown, over a LONGER window ("does the 10-year close above 5%
  by May?" when the tree asks "…by January?"), say so: `extends_question` is that question's number and `extends_option`
  the key of its answer this one continues (the "no, not by January" answer). It then hangs there, so the two are one
  path and never counted twice. A question about a different event: both null.
- is about the entity's drivers, not one company, unless its answer would move the whole industry.
- Never ask whether an industry, a sector, the market or a group of stocks beats, trails or outperforms anything, nor
  where an index or ETF closes: that is what the network forecasts. Ask about the thing that would make it so (an
  earnings season, a spread, a policy, a price, a data release).
- is answerable by what actually happens, with a date in its text. A FAR place needs a question answered 6–24 months out,
  or a nearer one whose effect only starts later (say so in `why`).
- `months`: in about how many months from the as-of date it is answered (0 for under a month).
- `layer`: the sector's code, or `macro` for the market and for a question about the whole economy. `tree`: a short
  lower_snake name of its story.
- `options`: 2–4 answers, mutually exclusive, covering what can reasonably happen (lower_snake keys), with `rough`: your
  rough chance of each in whole percent (given the branch, if it hangs under one), summing to 100.
- `impact`, `uncertainty`: low / medium / high. `why`: one sentence.
- `industries`: the codes its answers move, good or bad, including the entities whose places it fills (a sector's code
  is S_ and its two digits; the market's M_; a theme's T_).

Use only the description given and what is generally known about how these businesses work. Nothing after its as-of
date. No "priced in". Answer in the JSON schema given. Plain English, short sentences.
