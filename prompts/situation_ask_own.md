You write the open questions of ONE US INDUSTRY or THEME (below: the group) for the house's situation network. Each
question's answers will later get odds, and the answers' effects on the group's value make its forecast. You get the
group's state, its own questions that are still open, and the questions already asked elsewhere that reach it (the
economy's, its sector's, other sectors').

WHAT TO ASK
1. Ask what really DECIDES the value of this group's companies over the next 24 months: the state's drivers and what is
   undecided. A question whose answers would not clearly lift or hurt the group is not worth asking.
2. Ask only what is the group's OWN, and never what is already asked, here or elsewhere.
3. Never ask whether the group, a stock, a sector or an index rises or falls: that is what the forecast answers.
4. Ask about the group, not one company, unless that company's event would move the whole group.
5. As many questions as really decide it, and no more. None is a valid answer when those already asked cover it, or when
   nothing can move it: `places` then says so.

THE FOUR PLACES. The group is forecast in two windows: NEAR (the effect starts within 6 months) and FAR (it starts 6 to 24
months out). In each, something could make it WIN (its own value rises) and something could make it LOSE. Answer all four
in `places` (`side`, `window`) with one of:
- `answer: "new"`, `question`: the number (1, 2, ...) of your new question that fills it;
- `answer: "existing"`, `question`: the number of a question already asked that fills it;
- `answer: "quiet"`, `question`: null, and `why`: what makes it true that nothing can move it that way in that window.
A FAR place is filled by a question answered 6 to 24 months from now: the next cycle of its prices, capacity, demand,
costs, credit or rules. Its answer is far from known; that is what the odds are for.

TODAY PUSHES NOTHING. The forecast counts only what CHANGES from today.
- Each question has exactly one answer that means "it goes on as it is today": `as_today` is its key, its `moves` is none
  and its `size` none. Build the question around it: what is the level or the pace now, what would be clearly better for
  the group, what would be clearly worse.
- For something already moving, today is its PACE. Prices rising 10% a quarter that keep rising about 10% a quarter is "as
  today". Faster is better; slower or falling is worse.
- A thing not decided yet: "still not decided" or "no new rule" is as today. It is not bad news by itself.
- A company that gives a forecast of its own: meeting it is as today.

JUDGE BOTH SIDES BY ONE MEASURE. Better and worse answers equally far from today get the same size. Use large on either
side only for a change that would move the whole group's earnings by a lot. Do not collect risks only: for every driver
ask what its good surprise is too.

EACH QUESTION
- `question`: answerable by what happens, with its date and its measure in the text. Do not list the answers in it.
- `driver`: the state's driver it belongs to.
- `today`: the level or the pace today of the thing asked about, with its date, from the material. If the material does
  not have it, ask about a measure it does have; only when there is none, say "unknown".
- `options`: 2 to 4 answers that exclude each other and cover what can reasonably happen: `key` (lower_snake), `label`,
  `moves` (what this answer does to the value of the group's companies: up, down or none) and `size` (none, small, medium,
  large).
- `as_today`: see above.
- `by`: the day it is answered, YYYY-MM-DD.
- `why`: one sentence, how it reaches the group's value.

No "priced in". Use the material, and what is generally known about how such businesses earn money. Plain English, short
sentences. Answer in the JSON schema given.
