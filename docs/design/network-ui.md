# The UI on the new network (part 9 of network-architecture.md §13) — decisions so far

Roy, 2026-12-13. The Forecast view and the company page read the new network (`services/network/`) and the house's
setups instead of the old network. To be designed in its own session from this list; the frontend is its own repo, and
every change there is driven in a browser before it is handed back.

## Decided

1. **One list, not Swing / Long term.** There is no near / far any more (one dated timeline per entity, read at any
   date — network-architecture.md §10), so the two lists become ONE. Each row gets an indication of its horizon's length
   — **Roy decides its form**.
2. **Heating up / cooling down stays** (heating-cooling.md).
3. **The heat map stays.**
4. **Covered companies stays for now.**
5. **The card when the house plan behind a user's setup changes** is part of this discussion (the house link `house` on
   each user setup is stored — setup.fromHouse.js; mentor-house-setups.md).

## Still to decide

- How a row shows its horizon's length (item 1).
- How an entity's timeline is shown: readings at chosen months, a line over time, or both.
- The company page: Prometheus's trade, Proteus's setup per horizon and the combined plan, each with "Build with Mentor";
  "trade this anyway" on a HOLD / SELL horizon (flow C); "add this name" for a company the house does not trade (flow B).
- The sizing form (a risk or a position, the account) — the same form with the levels typed in is the user's own plan.
- The change card: the old plan beside the new, and what the user may do (take the new plan, keep theirs, close).
- Odds on setups: risk to reward only (Roy, 2026-12-06) against "odds on every rec" (Roy, 2026-12-08).
- Axl on "should I trade X": answered from the new network, pointing to the plans on the company page or the pick.
