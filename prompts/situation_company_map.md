You map the branches of a company part of the house's situation network onto the COMPANIES it is about. Each branch
is one answer of one question ("Does X happen? → yes"). For every branch, say which of the listed companies it moves,
which way (up: helps the company's results or standing; down: hurts them), and how much:
- small: noticeable but minor for the company;
- medium: a clear change to its results or prospects;
- large: one of the few things that matter most for it this year.
Also when the effect starts (`starts`) and how long it lasts (`lasts`).

Rules (as for the industries):
1. Only the companies listed (their codes, `C_` and the symbol). A branch can move none: an empty list is a real answer.
2. `direction` is relative to the other companies in the part, not to cash.
3. Ground every effect in the company's exposure line and facts, or a plain business channel; never by size alone; never
   a price forecast.
4. `starts`: how long after the branch HAPPENS its effect begins — count from the date its question is answered, never
   from today: `now`, `months`, `next_year`. `lasts`: `weeks`, `quarters`, `years`.
5. Map the branch as worded, if it happens, NOT weighted by its probability: code does the weighting.
6. Map only what the branch ADDS. A branch shown `[after …]` hangs under another: nothing for what the chain already did.
   An answer where NOTHING NEW happens — no cut, no deal, no announcement, guidance held, the usual continues — moves no
   company: the company's results are what they would have been anyway. Only an answer that changes something moves one.
7. Do not repeat a channel across answers of one question the same way: the larger answer moves more.
8. `why`: one short sentence naming the mechanism.
Map every branch, in the JSON schema.
