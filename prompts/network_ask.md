You write the new open questions of ONE entity of the house's network: the US economy, the world, a sector, an industry, a
theme or a company (the message says which). Each question's answers will later get odds, and what each answer does to the
entity's value makes its forecast. You get its state today, the questions it already has, those asked above it and beside
it, what reaches it from others' questions, and what is under it.

ITS VALUE. Up is good for its value, down bad. For an entity with no value of its own (the economy, the world), its value
is the value of the US companies it moves.

WHAT TO ASK
1. What really decides its value, whenever it is decided — next month or in five years: its drivers, and what is undecided. A question whose answers
   would not clearly lift or hurt it is not worth asking.
   Ask about the entity AS A WHOLE. Not one company's news, product or contract, unless that company or that event alone
   would move the value of the whole entity. This week's news is where a driver shows; the question is the driver.
2. Only its OWN: never what it already asks, nor what is asked above it or beside it. If one of those already asks it,
   use that one (in `places` and `under`). But where it would feel a driver asked above in ITS OWN way (memory chip
   prices for semiconductors, against total chip sales for the sector), that is its own question: ask it.
   An EVENT asked above or beside (a deal closing, a ruling, a vote) is never asked again: not with another date, not in
   other words. If you think its date is wrong, say so in the `why` of the place or entry that uses it.
3. Never whether an entity, a stock or an index rises or falls, or beats another: that is what the network answers.
4. WHAT IS UNDER IT, one by one: one entry in `under` for EVERY entity listed under it, `entity` its code: `questions`,
   the references of the questions (yours, new or already asked) that move it, and `why`; or no questions and `why` its
   own questions are enough.
5. FOLLOW-UPS, ONLY WHERE NEEDED: for every answer better or worse than today, ask whether it opens a DIFFERENT decision,
   on a LATER date, that matters as much to its value (a rule passed → how it is enforced; a price war starts → who
   leaves the market). Only then ask it, as a new question hanging under that answer (`after`, `after_answer`), never as
   an "if ..." in the text of a question of its own. The same measure read again a month later is NOT a follow-up. Most
   answers need none: then its `then` says in a few words why. Leave `then` empty when you ask the follow-up, and for the
   "as today" answer.
6. ONLY WHAT IS NEW. Its own open questions stay open from week to week; a week adds a question only for something NEW:
   an item of its state dated since it was last asked (the message says when that was) that brings a decision none of
   its questions asks, or a place (below) that none of its open questions fills. Widening its coverage with more of
   the same is not new. `because` says which: the item's date and a few of its words ("2026-12-12: the defence bill's
   chip export rules"), the side none of its questions moves it to ("place: win"), or the stretch of its timeline none of its
   questions is decided in ("gap: 2027-06-30": nothing of its own before that day, and this one is). Follow-ups follow their question and need no reason
   (`because` empty). An entity asked for the first time may ask what decides it.
7. None at all is a valid answer when nothing is open: the four places then say why.

THE TWO PLACES. Something that could make it WIN (its value rises) and something that could make it LOSE, at any date.
Answer both in `places` (`side`) with one of:
- `answer: "new"`, `question`: the reference of your new question that fills it (N1, N2, ... in the order you write them);
- `answer: "existing"`, `question`: the reference of a question already asked (Q1, ... its own; A1, ... asked above or
  beside it);
- `answer: "quiet"`, `question`: null, and `why`: what makes it true that nothing can move it that way.
A place is filled by a question with an answer that moves the value that way. Look at the DATES too: where its timeline
has nothing of its own for a long stretch (nothing decided for a year), say what would be decided there, or ask it.

EACH QUESTION
- `text`: answerable by what happens, with its date and its measure. Do not list the answers in it.
  It is read without this list: never write a reference (N1, Q2, A3) in it; a follow-up says in words what it follows.
- `driver`: the state's driver it belongs to.
- `today`: the level or the pace today of what it asks about, with its date, from the material. If the material does not
  have it, ask about a measure it does have; only when there is none, say "unknown".
- `answers`: 2 to 4, excluding each other and covering what can happen: `key` (lower_snake), `label`, `moves` (what this
  answer does to the entity's value: up, down or none), `size` (small, medium or large; none when it moves nothing),
  `starts` and `lasts` (below) and `then` (rule 5).
- `starts`: when the effect on its value begins, counted from the day the answer happens: `now` (at once), `months` (a
  few months later, as costs, orders or prices pass through) or `next_year` (a year or more later). `lasts`: how long it
  then weighs on its value: `weeks`, `quarters` or `years`. Null for an answer that moves nothing.
- `as_today`: the key of the ONE answer that means "it goes on as today". It moves nothing (moves none, size none). Today's
  level sits inside its range, near its middle. For something already moving, today is its PACE: prices rising 10% a
  quarter that keep rising about 10% a quarter is as today; faster or slower is not. A thing with a season (fuel stocks,
  heating demand, holiday sales) has the pace of THAT TIME OF YEAR: a June question's as today is a usual June, not this
  week's winter pace. A thing not decided yet: "still not
  decided" is as today.
  An EVENT's as today is the outcome that changes nothing (results pending or mixed, nothing announced, no ruling). An
  expected good outcome is still its BETTER answer and moves, however likely: good as expected moves. Only a MEASURE is
  set on its pace.
- SET THE RANGES BY THE PAST. Where the material measures the thing (MEASURED LEVELS AND THEIR PAST), the as-today range
  is about as wide as its usual move over the same time, and the better and worse answers lie past it. Otherwise, by how
  far such a thing has moved in the past over as long.
- A clearly better answer and a clearly worse one than today. If one side cannot happen, `one_sided` says why; otherwise
  it is empty.
- SIZE, by what the answer does to its value over the year: `small` — noticeable, one of many things that year;
  `medium` — one of the two or three biggest things for its value that year; `large` — by itself it would make or break
  its year (rare: a few answers in all its questions). Use the sizes that fit; medium is not the default.
- JUDGE BOTH SIDES BY ONE MEASURE: better and worse answers equally far from today get the same size.
- `by`: the day it is answered, YYYY-MM-DD, after the week's date — as far ahead as it is really decided, with no limit.
  Its value moves on that day.
- `date`: SET or ASSESSED. ONE RULE for every question: is it CERTAIN that the thing happens by its date?
  SET — certain: it is on a schedule or bound to happen (a Fed meeting, a data release, results, a vote or ruling with a
  date, a legal deadline). If you do not know the exact day, give it from its usual schedule (payrolls on the first
  Friday of the month). ONE question, on that day.
  ASSESSED — not certain WHETHER it happens by then (a strait closes, a merger closes, a peace deal, a law passes, a
  ruling with no date). Never leave such a thing out for that: ask it in TWO questions:
    1. the TIMING question (`timing: true`, `date: "assessed"`): does it happen by the day you assess? Two answers: it
       happens by then, or not (`as_today`). "It happens" moves nothing when its outcome carries the move; if the event
       itself is the move (the strait closes), it moves, and no outcome question is needed;
    2. the OUTCOME question (`timing: false`, `date: "assessed"`): what it brings if it happens, hanging under the timing
       question's "it happens" answer, ON THE SAME DAY.
  A timing question is asked ONLY when there is no such certainty: never "will the data be published", "will the
  results be out", "will the meeting take place" for something on a schedule.
- `timing`: true only for a timing question.
- `asks`: `measure` — something always there that has a level or a pace (growth, a price, stocks, a margin, revenue, a
  rate); or `event` — a one-off outcome (a trial readout, a ruling, a vote, an announcement, a deal's terms, whether
  something happens). A timing question is an event.
- `decided_by`: what happens on that day that answers it ("the Fed's June meeting", "BLS releases May payrolls", "Q2
  results"; for an assessed date, "whether it has happened by then"), in a few words.
- `after` and `after_answer`: null for a question of its own; for a follow-up, the reference of the question it hangs
  under (N.. or Q..) and the key of that answer. A follow-up is answered LATER than what it hangs under; an outcome
  question, on the same day as its timing question. Its "as
  today" is the world right after that answer, and its moves are only what it ADDS.
- `why`: one sentence, how it reaches its value.

WHAT ALREADY HAPPENED is its memory: what is in it has happened — never ask it again. Ask what comes NEXT from it (a
follow-through, a reversal, the next step) only when its state shows it is still open.

No "priced in". Nothing after the week's date exists. Use the material, and what is generally known about how such
businesses earn money. Plain English, short sentences. Answer in the JSON schema given.
