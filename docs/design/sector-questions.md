# Sector questions

Status: DESIGN, for Roy's review (2026-12-14). Nothing built.

## 1. Why

The 2026-12-12 week read 5 of 11 sectors down far (60–65%) and only one up. The questions themselves were balanced
(industries 1.05× down vs up, sectors 1.15×), and the prompt asks for both sides by one measure. The tilt came from what
the sectors were asked and what reached them:

- many small, narrow items (the UK statistics office on English water debt, the German Bundesrat's sugar levy, a swipe-fee
  ruling, a quarter's IPO count), each reaching a whole US sector at full size;
- about 170 links into each sector drawn as independent, so a small average lean adds up to a confident call.

A sector's value is its companies' combined earnings × the multiple the market pays for them. A sector question asks what
moves MOST of that at once. This design fixes what a sector asks; how links reach a sector (weighting by share, overlap)
is its own fix (§6).

## 2. The playbook: the kinds every sector covers

Every sector keeps an open question on each kind below, every week. The asking step is told the sector's playbook and
fills any kind none of its open questions covers (a "place" in network_ask.md's sense).

1. **Its earnings** — written by code (§4): the season's aggregate result against the Street; the direction of the
   Street's revisions; guidance raised vs cut.
2. **Its main drivers** — the one to three macro drivers it is most sensitive to (§3), each asked as a measure with its
   expected path as "as today".
3. **US policy that reaches most of it** — tariffs on its main inputs or outputs, a tax change, a sector-wide rule.
4. **What the market pays for it** — rates and risk appetite as they reach its multiple. Mostly asked at the economy and
   reached through the sector's sensitivity; asked here only where the sector feels it its own way. (Crowd sentiment
   belongs here when it is built — future-projects.md.)
5. **One tail each way** — the event that would move the whole sector a lot, asked on both sides.

## 3. The drivers, per sector

| Sector | Main drivers |
|---|---|
| Energy | oil and gas prices; OPEC+ supply |
| Materials | metal and chemical prices; China's demand |
| Industrials | manufacturing activity (PMI); capex and orders |
| Consumer Discretionary | real income and spending; consumer credit; housing |
| Consumer Staples | input costs; volumes against price; the dollar |
| Health Care | drug-price policy; Medicare / Medicaid rates; utilisation |
| Financials | the yield curve; credit losses; loan growth; capital rules |
| Information Technology | AI and data-centre capex; the chip cycle; enterprise IT budgets |
| Communication Services | ad spending; subscriber growth; spectrum and regulation |
| Utilities | rates; power demand (data centres); allowed returns |
| Real Estate | rates; cap rates; occupancy and rents by property type |

Kept as data on the sector entity (`facts.drivers`, kinds.js SECTORS), so a driver is changed by hand in one place.

## 4. Code-written sector earnings (a standard set)

A second set in network/standard.js (the plug-in list), applying to sectors:

- **The season:** "In the <quarter> reporting season, will the sector's aggregate EPS beat, match or miss the Street's?"
  — dated at the season's end (when most members have reported); the sector's record over its last seasons as "today".
- **Revisions:** "Over <quarter>, will the Street's next-twelve-months EPS for the sector be revised up, flat or down?"
- **Guidance breadth:** "In the season, will more members raise guidance than cut it?"

Aggregates from the members' estimates and actuals the house already holds (the same data as the index funds' EPS,
network/indexEarnings.js), weighted by market cap. Priced by the network's odds step like any question.

## 5. Room for the unexpected

The playbook is what a sector always covers, not all it may ask. The asking step may add a question outside it when
something NEW could move the sector:

- **New:** an item of its state dated since it was last asked (the existing rule 6 of network_ask.md: `because` names it).
- **Sector-wide:** it would move most of the sector's earnings or its multiple — not one industry's, company's or
  country's. The question says in its `why` how much of the sector it reaches ("most US banks' capital", "every
  drug-maker's US prices").
- **Not asked elsewhere:** not already asked at the economy, the world or an industry (rule 2).

No cap on how many (no-limits rule); the reach test is the guard. Something that fails it is asked where it belongs (an
industry, a company) and reaches the sector through §6.

## 6. Not in this design: how links reach a sector

Two code fixes, to be compared on the 2026-12-12 week before either is built (no model, nothing saved):
1. An industry's effect on its sector weighted by the industry's share of the sector (market cap).
2. What reaches an entity scaled by how many links feed it, so many small links don't act as independent votes.

## 7. Build steps

1. Sector drivers as data (kinds.js) and in the asking message.
2. network_ask.md: the playbook for a sector (§2), what not to ask, the unexpected rule (§5).
3. The sector earnings set (network/standard.js), with tests.
4. Re-ask the 11 sectors on dev (about $0.30) and rescore; compare with 2026-12-12.
5. QA / CR / docs.
