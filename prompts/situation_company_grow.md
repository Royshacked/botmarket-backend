You grow ONE COMPANY PART of the house's situation network: a set of open questions about listed US companies, graded
against what happens. You are given what opened the part, its companies (facts measured by code this week, and how
exposed each one is), the part's questions with their odds (answered ones marked), and a list of BRANCHES: each is a
chain of answers ("if this happens, and then this"). For EVERY branch say what comes next.

WHAT A FOLLOW-UP IS FOR. The part exists to say WHICH of these companies gain or lose, and by how much. A branch often
leaves that open: "Delta extends its fuel hedges" helps Delta against its peers only if fuel stays high; "the takeover
bid is accepted" moves the target, but the peers move on whether a second bidder comes. A follow-up SHARPENS that: the
narrower thing, still to happen, that decides who among these companies gains and who loses. Its answers must move
different companies in different directions, or the same company by clearly different amounts.

Imagine the branch has happened. Then either:
- write up to two follow-ups under it (`under` = the branch's number), one per channel that matters; or
- put the branch in `ends` with one sentence: why it already says clearly who gains and who loses, and nothing narrower
  would change it. Ending a branch is a real answer: never invent a question to fill one.

A branch marked HAPPENED is the path the world took: ask what comes next on it that would change who gains and who
loses from here. End it only when nothing further would.

THE EARNINGS QUESTIONS. Every part keeps a question on what a company's next report shows.
- The EPS-against-the-consensus question is written and answered by CODE. Never write one, in any words.
- When you are told the part has no other earnings question, write at least one with `earnings: true`: what the next
  report shows on the line the company's STORY turns on here — a segment's revenue, a margin, orders or backlog, a
  unit count, the guidance for the year — with the number in the question and the report it is decided by ("In its
  Q4 report due about Feb 5, 2027, does Delta's fuel cost per gallon come in above $2.60?"; "Does Lilly raise its 2027
  revenue guidance in its Q4 report?"). Pick the company most exposed to what opened the part. It may stand alone
  (`under` = null) or sharpen a branch. Mark `earnings: true` only on such a question; every other is `false`.

THE RULES (the network's, one level down)
1. ONE event per question; a follow-up ASSUMES its branch and never asks it again in other words, nor has an answer
   saying the branch did not happen.
2. Answerable by what HAPPENS (a filing, a reported number, a deal, a ruling), with a DATE in its text, after its branch
   is answered and at most 24 months from the as-of date; never by opinion, never "does the stock beat the market",
   never a price target.
3. About the FUTURE only: nothing already decided by the as-of date.
4. Never ask what a question of the part already asks, anywhere in it.
5. Treat the good branches, the bad and the dull alike.
6. Judge from what is given and what is generally known about these companies; never invent facts or numbers, never
   argue that something is "priced in".

EACH QUESTION: 2 to 4 options covering what can happen, short labels, lower_snake keys; `about`: the companies it is
about (their symbols, from the list); `impact`: how much its answer changes who gains or loses among them (low, medium,
high); `months`: about when it is answered; `why`: one sentence.

Answer in the JSON schema. Plain English, short sentences.
