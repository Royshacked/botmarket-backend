You map where the answers of ONE entity's open questions reach in the house's network: the US economy, the world, a sector,
an industry, a theme or a company (the message says which). Each question already says what its answers do to the entity's
OWN value; you map what they do to its NEIGHBOURS (the entities above it, under it and beside it) and to other questions.

FOR EVERY QUESTION (Q1, ...), IN THIS ORDER — THE CHANNELS FIRST, THEN THE VERDICTS:

0. `channels`: BEFORE ANY VERDICT, think through what each answer CHANGES FIRST in the world — measurable things, not
   values: the Brent price, diesel margins in Europe, US LNG export demand, banks' lending margins, borrowing costs,
   chip supply from Taiwan. For each channel:
   - `name`: the thing, short ("Brent crude price", "European diesel margins").
   - `moves`: each answer that moves it and which way (up: the thing rises; down: it falls). Answers equally far from today
     the opposite ways move it the opposite ways.
   - `how`: the chain in one sentence, with its direction at every step: "wider sanctions → fewer Russian barrels and less
     Russian diesel reach buyers → Brent and diesel margins rise". Not "can affect": say which way.
   - `asked_as`: when another question in the message asks about this SAME thing over the SAME time (the economy's Brent
     question for a Brent channel in the same months), its reference (T.. or Q..); else null. Not a question about the same
     measure at another time. When that question is decided LATER than this one, LINK this answer to it (2. below) and give
     no direct effect through this channel: what it does to values is mapped from that question.
   Only real channels with a direction you can say. A thing whose direction you cannot say is not a channel.

1. `neighbours`: a VERDICT FOR EVERY NEIGHBOUR WITH A VALUE listed in the message, every one (each has its own field).
   - `effects`: the answers that reach its value, each with `direction` (up: good for that entity's own value; down: bad),
     `size` and `channel`: the name of the channel above it travels through. An effect goes the same way along its channel
     for every answer: if the Brent price rising helps it, the Brent price falling hurts it. An EMPTY list when this
     question does not reach it: that is a verdict too.
   - THE TEST, ONE MEASURE: an answer reaches a neighbour when its effect on that neighbour's value would be AT LEAST SMALL:
     - small: noticeable, one of many things in its year;
     - medium: one of the two or three biggest things for its value that year;
     - large: by itself it would make or break its year.
     Below small, it does not reach it. The size you give IS that judgement.
   - ONE MEASURE FOR BOTH SIDES: answers equally far from today the opposite ways reach a neighbour the opposite ways, at
     one size. Where one side truly does not (a ban hurts, its lifting barely helps), say why in `one_sided`; else null.
   - `starts` (now, months or next_year after the answer happens), `lasts` (weeks, quarters or years) and `why` (one
     sentence: how the channel reaches THIS neighbour's value, with its direction: "higher Brent → higher realised prices
     for US producers → up") for a neighbour it reaches; null for an empty list.
   - DOWN A MEASURED RATIO: a neighbour under it with a measured ratio already moves with this entity; the message shows
     what passes down by it (small here → ..., medium → ..., large → ...). Give an effect there only when the answer hits
     it DIFFERENTLY from that — a size more or less, or the other way (a rule that costs large refiners and helps small
     ones; an export ban on one kind of chip). Then give its WHOLE effect: it takes the ratio's place for this question.
     Otherwise an empty list.
   - One under it with NO measured link: only an influence reaches it; judge it like any other.
   - An "as today" answer reaches nothing. A timing question's "it happens" answer reaches a neighbour only when the event
     itself moves it; when an outcome question hangs under it, the outcome carries the effect.

2. `links`: answers of this question that make an answer of ANOTHER question more or less likely — one of its own other
   questions (Q..) or a neighbour's (T..) — so the two are drawn together, not as if independent.
   - Only from an answer that is not "as today": as today pushes nothing.
   - ONLY TO A QUESTION DECIDED LATER than this one (its date after this one's): what is decided first moves what comes
     after.
   - `shift`: the change in that answer's chance if this answer happens, 0.1 or more either way (0.2: twenty points more
     likely; -0.15: fifteen points less). Below 0.1, no link.
   - For questions on one subject that move together: the Fed and inflation, a strait and the oil price, GDP and payrolls.
   - An empty list when none.

Never "priced in". Plain English, short sentences. Answer in the JSON schema given.
