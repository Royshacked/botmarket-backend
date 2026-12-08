# Today: the companies worth a user's attention today (2026-12-08, proposal)

Roy, 2026-12-08 — UI principles 4 and the answers after them:
- "User will have a notification and accessible list of companies every day."
- "Companies interesting for today — that trade verdict and setup are interesting for today. The whole context of the
  network goes at the end to those."
- "Interesting for today — from judgement of company context (Macro → setup)." Not code rules.
- Who judges: "A" — a new HEADLESS step at the end of the chain, like Proteus (no desk, no chat).

Status: BUILT 2026-12-08 (§8) — "For today"; grading (§7, step 6) not built.

## 1. Where it sits

```
network (macro · sector · industry · theme)  →  Prometheus (the trade)  →  Proteus (the setup)  →  TODAY (this)  →  user
```

The last house step. Every layer above writes its state with its reasons and odds (state-chain.md §2); Today reads all
of it for every covered company at once and judges ONE thing: which companies are worth a user's attention today, and
why — in one bottom line each. It is the only step that compares companies side by side; every other works one at a time.

It changes nothing above it: no trade, no setup, no odds of the house's. It picks and says why.

## 2. When

Once a day, after the chain has settled:
- Prometheus's revision pass runs from 07:00 UTC (prometheus/layer.js REVISE_HOUR_UTC); Proteus redraws a setup when its
  trade is revised (the trade wake) and after the close on the bars (22:00 UTC).
- Today runs from **10:00 UTC** (12:00 Israel, 4½ hours before the US open), once no Prometheus or Proteus run is in flight
  — so it reads the morning's revised trades and their redrawn setups.
- Once a day (a run log like Proteus's); a failed run retries on the next tick, guarded like the others (no caps — a
  runaway guard that logs).

## 3. What code gathers (the data; no judgment)

For every covered company (a live trade with at least one BUY or SELL horizon), one compact block:

- **Its context, top down:** the network's call it rides on (the trade's `network_call`: the market / sector / industry /
  theme, its call and odds) and whether that call moved since yesterday.
- **The trade, per BUY / SELL horizon:** verdict, end date, price target and today's price (the gain to it), THE ODDS
  (the summed chance of its scenarios in the verdict's direction — the number users see), conviction, what decides it,
  what breaks it; whether it is new or revised since yesterday, and its odds then.
- **The setup, per horizon:** each plan's way in (now / a dip limit / a break), how far today's price is from the entry
  (percent and in the stock's σ), its odds (fill, target first) and worth; its state (waiting · armed · filled · open ·
  ended) and whether it changed since yesterday.
- **Its days ahead:** the events in the next 10 sessions (the report, a decision, a vote…) and the house questions that
  resolve in them.

Code fetches nothing new: it all lives in situation_trades, situation_setups, the network and the setup tracker.

## 4. What the model judges

One call on Luna (the house's research model), every block in front of it:

- **Which companies are worth attention TODAY** — the setup is near or at its entry, a plan just armed, the trade or its
  odds just changed, an event in the next days can decide it, the call it rides on just moved — judged on the case, not
  by a rule. No fixed count; an empty day is an answer ("nothing for today" with a reason).
- **Ranked**, most worth attention first.
- **For each: one bottom line** for users — what is happening and why it matters now. Plain words, no jargon, no
  internal names, NO PRICES (the row writes the trade's and setup's numbers beside it, from the data), never how the house
  works (UI principle 1).
- **Which horizon** of the trade the pick is about (a company can be picked for its swing trade and not its long one).

Code checks the hand-in (Proteus's pattern): only covered companies, a real horizon with a live setup, a bottom line
that is plain and has no price; a refusal says what to fix.

## 5. What the user gets

- **The Today list** on the Floor, reachable any time (yesterday's stays until today's is out). Each row (agreed
  2026-12-08): logo · ticker · name · verdict and horizon · price → target (+%) · the odds · the bottom line · the setup
  (way in, stop, target) with its odds (fill, target first). A row opens the company page (story, why, what kills it,
  the trade, the setup, Trade it with Mentor).
- **One morning notification** per user when the list is out: "3 companies for today: COHR, ORC, SPGI" — a card through
  the one transport (notifyCard.postCard → chat card, and push / email when away). An empty day sends nothing.

## 6. Stored

`situation_today_lists` — one doc a day: the date, the picks (symbol, horizon, rank, the bottom line, a snapshot of the numbers
shown), the empty-day reason if any, the model, the cost. The list a user saw on a day is the list graded (§7).

## 7. Graded (its own claim — state-chain.md §7)

Today's claim is "these are worth attention now". Proposal: a pick is graded on what happened to it in the next 5
sessions — its setup filled or armed, its trade revised, its event resolved — against the covered names NOT picked.
A list that picks names where nothing happens more often than the rest is wrong. (Open, §8 5.)

## 8. Decided (Roy, 2026-12-08)

1. **Its name** — **"For today"** (Roy, 2026-12-08); the code keeps the key `today`.
2. **The hour** — 10:00 UTC.
3. **A pick needs a live setup** — yes.
4. **Every user gets it**, with an off switch in settings. Delivered three ways:
   - a message in the SOCIAL chat (the house's, like a DM);
   - an entry in the NOTIFICATIONS list;
   - the Today list's button in the CHAT BOX HEADER, PULSING while the day's list is unseen.

   BUILT 2026-12-08: the message is Axl's card `today_list` and the "notification" is its push (the old notifications
   feed was retired) — one postCard. The delivery is its own loop on EVERY instance (prod's users are in prod's DB;
   the list itself is made on dev and read through). No list on weekends or market holidays (market.service nyseHoliday). "Seen" (the header button's
   pulse) is kept on the account (`users.today_seen`, POST /api/forecast/today/seen), so opening it on one device stops
   it on every device. The off switch is Settings → Alerts →
   "Today's list" (`preferences.todayList`). The list is first in the Menu ("Today"); a row opens the company's page in
   the Analysis department (the menu item renamed from "Analysis", 2026-12-08).
5. **Grading** as §7.

## 9. Build steps (after Roy reviews this)

1. The gatherer (code): the per-company blocks from the stores; tests on fixtures.
2. The judge: the prompt, the submit tool, the checks, the run; tests with a fake model.
3. The daily loop (the lease's loops) + the run log + `situation_today_lists`.
4. The API (`/api/forecast/today`) + the Floor's Today list + the rows.
5. The delivery: the social-chat message, the notifications entry, the pulsing list button in the chat box header; the
   off switch.
6. Grading.
7. A live run on dev, driven in the browser; QA / CR / docs.
