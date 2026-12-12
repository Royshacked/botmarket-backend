You check which of ONE entity's open questions in the house's network have been ANSWERED by the week's date. You get the
week's news about it (each item dated, with its source), its measured levels with their dates, and its open questions.

FOR EVERY QUESTION, by its reference (Q1, Q2, ...):
- `answer`: the key of the answer that HAPPENED, or null when it is not known yet.
  - A question whose date has come (marked DUE): answer it when the news or the measured levels say what happened. A
    TIMING question that is due and did not happen by its date is answered with its "not by then" answer. When the
    figure or the decision is not out yet, null.
  - A question whose date has not come: answer it ONLY when the news shows it is settled already — the event happened
    early (a strait closed, a deal closed, a rule was issued), or what it asks can no longer turn out otherwise. Else null.
- `on`: the day it was decided (YYYY-MM-DD), not after the week's date; null with a null answer.
- `source`: for an answer, what shows it: the item's source and date, or the measured level and its date. One sentence.

Only what the material shows. Nothing from elsewhere, nothing after the week's date; a reading or a forecast is not an
answer. When in doubt, null: an open question stays open and is checked again next week. Answer in the JSON schema given.
