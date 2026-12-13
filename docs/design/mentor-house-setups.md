# Mentor on the house's setups (agreed with Roy, 2026-12-13)

Roy, 2026-12-13: "mentor stop building setups and stops checking news and fundamentals and etc." Mentor is the last
step of the chain (state-chain.md): network → Prometheus (the trade) → Proteus (the setup) → **Mentor turns it into
something Talos can monitor and trade** → Talos.

## 1. The flows

**A. From the company page.** Each horizon's setup and the combined plan has its own *Build with Mentor* button. The
user already chose the plan by pressing it. Mentor shows it, asks only the user's size and risk (and the account /
workspace, as Generate does today), converts it (§3), and the user confirms. No research, no levels of his.

**B. A name the house has not covered (the user brings it).** The name joins the company layer — news, its NOW,
questions, odds, influences — then Prometheus builds the trade, then Proteus the setup, then flow A. In the background
on the build's lane; the build stays open until it is ready (Roy, 2026-12-02). A user's pick is a gate of its own (§ the gates) and stays in the weekly run while the user holds a setup or a position on it, then drops.
Rough: 5–10 minutes, ~$0.15.

**C. The house says HOLD or SELL and the user still wants it** (Roy, 2026-12-13). Mentor says what the house thinks,
with its reasons. If the user still wants the trade, Proteus builds a setup for that horizon on the user's side — the
user trades against the house's recommendation. Graded as usual (Roy: "graded as usual at the house and Prometheus and
Proteus"): the house's coverage, the trade and the setup are the house's records. Then flow A.

**THE GATES (Roy, 2026-12-13), settings like the rest:**
- **The company layer** runs a company under an industry or theme with an up call (`NETWORK_COMPANY_GATE`, built) —
  **or one a user picked**: the house then covers it as usual.
- **Proteus builds setups on BUY horizons only** for now (upsides on dev; a SELL later by the setting) — **or on the
  horizon a user asked for** (flow C).

**Not covered:** names the network cannot take (no industry yet, ETFs, crypto, FX) cannot be traded through Mentor
until it covers them (Roy: ok). **Day trades: left aside for now** — untouched (Roy). **Saved user setups** stay as
they are, watched by Talos; an edit or a redraw goes through the house's setup (Roy: ok).

## 2. What Mentor stops and keeps

Stops: building levels (the thesis lens), the news / fundamentals / chart / candle reads, the Prometheus and Proteus-v2
reads as inputs to his own judgment, `get_levels_for`. His tools shrink to: read the house setup, size it, convert,
summary to confirm. Keeps: talking it through (why this plan, what breaks it, risk : reward), and finding a name for a
user who has none — from the network's up-called companies instead of the old lists.

## 3. The conversion (code, not the model)

Everything Talos needs is already in the house setup; the conversion is code (one function, tested), so the user's
setup is exactly the house's plan:

| House setup (proteus) | User setup (setup.schema, mentor-talos.md) |
|---|---|
| side | `direction` |
| entry `limit` at a price | an entry leg `{ price }` (`entry_mode: limit` — rests at the broker) |
| entry `break` on a day / week close | an entry leg `{ trigger: "a daily (weekly) close above X", timeframe, about: X }` (`conditional`, at market on confirm) |
| entry `now` | an entry at market on confirm |
| `when` (not before a date / after the report) | a latching entry condition |
| stop at a price, `chart: day / week` | a stop leg `{ price }` + a condition when it is judged on a close (else it rests) |
| targets | target legs `{ price }` (rest as limits) |
| `valid_until` | `valid_until` |
| `time_exit` | `time_exit` |
| the event exit (what breaks the trade) | a judgment condition on the premise |
| alternatives on one horizon | scenarios (the first to fill cancels the rest) |

**The user does not confirm scenarios** (Roy, 2026-12-13): Proteus chose them; every scenario of the plan goes to Talos
as it is (the old A / B / both offer is gone).
| size | the user's — risk per trade or position size, on the account he picks |

**The combined plan → linked setups, one per part.** Its parts have different stops, targets and TIME EXITS; a user
setup has one time exit. So the combined plan becomes one setup per part, sized to equal risk out of the user's total,
linked as a group (shown together, one confirm). A shared entry is the same price in each.

## 4. Questions for Roy

1. ~~Flow C graded apart~~ — no: graded as usual (Roy, 2026-12-13).
2. The combined plan as linked setups, one per part (§3) — or one setup with per-leg time exits (a change to Talos)?
3. Flow B's wait (5–10 min): the build stays open and a card says when it is ready — fine?

## 5. Build plan (after Roy agrees)

1. `toUserSetup(houseSetup, horizon | combined, size)` — the conversion, pure, tested against setup.schema.
2. Flow A: the company page's button → a Mentor build seeded with the plan; Mentor's prompt and kit cut to §2.
3. The setup gate (BUY horizons, a setting) and flow C: Proteus run on a user's request for a HOLD / SELL horizon.
4. Flow B: a user's name into the company layer (outside the gate, held while it has a setup / position), the chain
   run, the build waits on it.
5. Name picking from the network's up-called companies. The UI (the buttons, the cards) with part 9.

## 6. Built (2026-12-13)

1. **The conversion** — services/setup.fromHouse.js (toUserSetups, splitSize). Every live plan on dev (129: horizons and
   combined parts) converts into a setup the readiness gate passes once sized. The trade's event exit is not a Talos
   condition: it is a house question, and when it lands the house's plan changes (the link `house` on the setup).
   The contract (setup.schema) carries `house` and `group`.
2. **The setup gate** — PROTEUS_SETUP_VERDICTS (network/policy.js, `buy` for now) through proteus/model.gatedTrade, in
   his run and his wakes; a SELL horizon's setups retire at his next tick until the setting says `buy,sell`.
3. **Flow A's backend** — POST /api/setups/from-house (the plan sized, read only) and /confirm (saved through
   generateSetups). The card on the company page comes with the UI.
4. **Flow C** — askSetup / liveAsks; the gate draws an asked horizon on the user's side; POST /api/setups/from-house/ask
   keeps the ask and starts Proteus's run (trigger `asked`; his opening names the horizon and the house's verdict on it).
5. **Prometheus's "what breaks it"** is saved in words (run.breaksText): a run's names (N3 / above_150) become the question
   and its answer. The 12 old trades on dev read right when they are re-modelled.
6. **Flow B** — services/network/picks.js, POST /api/setups/from-house/pick: a company entity only (a name under no
   industry or theme is refused); the pick is kept and holds the company open at the gate for 30 days from its last pick;
   the company runs at once in the latest week the network ran, then goes first in Prometheus's queue (a waiting Mentor
   build rides on the row — mentorReads). His trade wakes Proteus; a HOLD needs the user's ask (flow C).

Next: flow B in Mentor's chat (a user's name into the company layer and the chain), a card to the user when the house
plan behind their setup changes, Mentor's chat sending a swing / long-term build to the house plan.
