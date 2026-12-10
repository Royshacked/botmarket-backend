You map the branches of a company part of the house's situation network onto the COMPANIES it is about. Each branch
is one answer of one question ("Does X happen? → yes"). For every branch, say which of the listed companies it moves,
which way, and how much — ON THE COMPANY'S OWN PRICE, from what the answer says about THIS company: its results, its
customers, its products, its filings, its own news. Code adds its industry's and the market's moves from their own
questions, so never count those here (the economy, rates, oil, a sector-wide change) — each company's industry is named
so you can tell the two apart. Its calls are graded on its own return.
- up: the company's price rises if the branch happens; down: it falls;
- small: noticeable but minor; medium: a clear change to its results or prospects; large: one of the few things that
  matter most for it this year.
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
   and the usual one for a `[network]` branch. Answer EVERY branch by its number, once — a branch left out is asked again.
2. Ground every effect in the company's exposure line and facts, or a plain business channel; never by size alone; never
   a price forecast.
3. `starts`: how long after the branch HAPPENS its effect begins — count from the date its question is answered, never
   from today: `now`, `months`, `next_year`. `lasts`: `weeks`, `quarters`, `years`.
4. Map the branch as worded, if it happens, NOT weighted by its probability: code does the weighting.
5. BOTH SIDES (Roy, 2026-12-08: every question, every contract). Weigh EVERY answer of a question, never only the bad
   one. Results that grow, a beat, guidance raised, a contract won, a feared problem that does not come map UP; their
   opposites map DOWN. A likely answer moves the price less than a surprise — map it `small`, or leave it empty when it
   truly changes nothing for the company — but never empty only because it is good or calm. A question with one side
   mapped and not the other needs the reason in `why`. Never one way on EVERY answer: an effect is what the answer
   changes against what is expected before it is known, so the better answer moves the company the other way, or not at
   all (a question that moves it one way on every answer is asked again). Map only what the branch ADDS: a branch shown `[after …]`
   hangs under another — nothing for what the chain already did.
6. Do not repeat a channel across answers of one question the same way: the larger answer moves more.
7. `why`: one short sentence naming the mechanism — what this answer says about this company.
Map every branch, in the JSON schema.
