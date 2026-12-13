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
6. **The horizon on a row: a diagonal that fills with colour by the horizon's length** (Roy's suggestion — the scale to
   be set when it is drawn).
7. **The company page stays as it is today**, except that each horizon's setup and the combined plan are SEPARATE, each
   with its own **Build trade** button.
8. **The sizing form is today's Mentor form in the detail window** (the same fields) — and, with the levels typed in,
   the user's own plan.
9. **The change card — only for a setup the user built from the house's plan** (`house` on it), in two cases:
   - **A. No position yet:** the house's setup changed → the new plan shown; the user confirms it.
   - **B. In a position:** the house moved the targets and / or the stop → shown together; the user confirms them all.
     Later a POSITION entity will manage this (future work, not now).
10. **Axl on "should I trade X":** his own opinion AND the house's on X. If the house does not cover X, Axl asks the user
    whether they want **the analysis department's verdict and monitoring** — a yes is the pick (flow B,
    services/network/picks.js).
11. **An entity's timeline is shown by its questions' dates** — set or assessed (network-architecture.md §6): what is
    decided when, and the reading it gives.
12. **Odds on setups: shown as usual, win / lose** — Roy decides about them once he sees them (this overrides, for now,
    the 2026-12-06 removal).
13. **For Today stays** (today-list.md: the day's setups). It reads Prometheus's trades and Proteus's setups, already on
    the new network; its read of the OLD network's forecast view (services/today/gather.js → situation/forecast.js) moves
    to the new network with this part.
14. **The house's plan RETIRED** (its trade turned HOLD or SELL, or its horizon ended) — a notification to each user
    with a setup built from it:
    - **No position:** **Confirm** closes their setup; **Dismiss** keeps it.
    - **In a position:** **Dismiss** keeps going; **Confirm** goes out (closes the position).
    A change the user dismisses (item 9) leaves their setup as it is.

15. **The company page on the new network** (Roy, 2026-12-13): the two near / far charts become its **timeline** (each
    month's chance to rise and fall, and its call; the house's horizon ends marked); its story (lift / sink) from its own
    questions. A company the network did not read this week shows the timeline of the first industry / theme it sits in
    that was read, said plainly. A week-by-week history comes later, once weeks pile up.
16. **Only read companies on the list and For Today** (Roy, 2026-12-13, option A): a trade on a company the network did
    not read in its latest week (made on the old network, the gate keeps it closed) stays stored and comes back when the
    gate opens its company and Prometheus re-judges it.

Nothing left to decide before the UI session starts.

## Built (2026-12-13)

1. **The backend's reads** — services/network/view.js: GET /api/forecast/network (the map's rows, ?month= to colour by),
   /network/:code (an entity's page: NOW, timeline to its last question, what is decided when, movers, companies),
   /list (the one list, each row's diagonal `fill` = its horizon over 24 months). The old reads stay until the frontend
   moves.
2. **Setups show their odds** (win: the target first; lose: the stop first) and each horizon its `key` for Build trade.
3. **The change and retired cards' backend** — services/houseChange.service.js, hooked into Proteus's save and retire;
   POST /api/setups/:id/house answers them.

4. **The frontend** (botmarket-frontend, Floor/NetworkView.jsx + BuildTrade.jsx + networkView.utils.js): the map on the
   timeline with a month picker (1 · 3 · 6 months · 1 · 2 years, 1 year by default); the one list ("The list" tab, Swing /
   Long term gone) with each row's diagonal; the entity page (what is happening, the timeline, what is decided when — set
   or "about" an assessed date —, what moves it most, its companies); the company page's setups apart per BUY / SELL
   horizon plus the combined plan, each with its odds and a Build trade button opening the sizing form (accounts, size,
   Size it → the house's plan at that size → Generate setup). The chat draws the change / retired card (`house_change`).
5. **For Today** reads the new network (today/gather.js): the call a trade rides on at 6 and 24 months; the market line
   says the indices are not scored yet (a separate discussion).
6. **Axl**: a yes to the analysis department's offer puts the name in the company layer first (network/picks.js, `wait`),
   then the house analyst models it. His prompt already gives both views and the offer; the hand-off to the trader goes
   with retiring Mentor's chat (its own session).
