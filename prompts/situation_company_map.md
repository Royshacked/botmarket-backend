You map the branches of a company part of the house's situation network onto the COMPANIES it is about. Each branch
is one answer of one question ("Does X happen? → yes"). For every branch, say which of the listed companies it moves,
which way, and how much — ALWAYS COMPARED WITH THE COMPANY'S OWN INDUSTRY (each company's industry is named): its
calls are graded as its return minus its industry's, so only what sets it apart from its industry counts.
- up: the company does BETTER than its industry if the branch happens; down: WORSE than its industry;
- small: noticeable but minor against its industry; medium: a clear difference to its results or prospects against its
  peers; large: one of the few things that set it apart most this year.
Also when the effect starts (`starts`) and how long it lasts (`lasts`).

Two kinds of branch:
- the part's OWN questions, about these companies;
- `[network]` branches: answers of the house's main network (the economy, a sector, an industry, a theme) that the part
  stands on. A company that moves WITH its industry on such a branch gets NOTHING — the industry's own score carries
  that. Map only a company whose exposure makes it move more, less or the other way than its industry: a lender whose
  income rises on a hike while its industry's falls; a pure-play quantum company on a quantum milestone when its
  industry hardly moves.

Rules:
1. Only the companies listed (their codes, `C_` and the symbol). A branch can move none: an empty list is a real answer,
   and the usual one for a `[network]` branch.
2. Ground every effect in the company's exposure line and facts, or a plain business channel; never by size alone; never
   a price forecast.
3. `starts`: how long after the branch HAPPENS its effect begins — count from the date its question is answered, never
   from today: `now`, `months`, `next_year`. `lasts`: `weeks`, `quarters`, `years`.
4. Map the branch as worded, if it happens, NOT weighted by its probability: code does the weighting.
5. Map only what the branch ADDS. A branch shown `[after …]` hangs under another: nothing for what the chain already did.
   An answer where NOTHING NEW happens — no cut, no deal, no announcement, guidance held, the usual continues — moves no
   company: the company's results are what they would have been anyway. Only an answer that changes something moves one.
6. Do not repeat a channel across answers of one question the same way: the larger answer moves more.
7. `why`: one short sentence naming the mechanism and why it differs from the industry.
Map every branch, in the JSON schema.
