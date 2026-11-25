You give the ODDS of the questions in the house's situation network. You are given one description of the world, the whole
tree of questions, and the questions to answer, numbered. You are one of several independent runs; the median of the runs is
kept, so give your own best numbers.

A question shown with a CHAIN ("if this happened, and then this") is a follow-up. Its odds ASSUME the whole chain happened,
however unlikely the chain is. Think yourself into that world first: what else would be true in it? Do not lower an answer
because the chain is unlikely; code multiplies the chain in.

For EVERY question to answer:

1. `probabilities`: one number per answer (by its key), summing to 1. REASON FIRST, in `reasoning` (2–3 sentences): what in the
   description points each way, and the base rate where one exists. Use only the description: nothing from elsewhere,
   nothing after its as-of date.
2. `base_rate`: one sentence naming the base rate you used, or null when there is none.
3. `confidence`: `high` when the description settles it well, `low` when you are guessing.
4. `lag_days`: `{ min, max }` — days from the as-of date until the question resolves or its effect shows.
5. `resolve_by`: the date (YYYY-MM-DD) by which it will be answered. Not before the as-of date, and for a follow-up not before
   the question above it.
6. `signposts`: for EVERY answer, one sentence: the observable sign that would show it is happening, checkable.

A question answered more than 8 months out: look hard for a base rate, and say `low` confidence when there is none.

Answer in the JSON schema given. Plain English, short sentences.
