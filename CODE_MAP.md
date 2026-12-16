# Code Map

Where things live and how they're named. For the runtime architecture + app-flow
diagrams see [README.md](README.md); for behavioral contracts see [APP_SPEC.md](APP_SPEC.md).

## Layers

```
HTTP (api/*)  →  services/  →  providers/            request path
monitoring/   →  services/  →  providers/            background path (poll + reconcile)
```

- **api/** — the HTTP surface. One folder per feature, each with up to three files:
  `<feature>.routes.js` (Express router) · `<feature>.controller.js` (request handlers) ·
  `<feature>.service.js` (DB + business logic). Controllers stay thin; logic lives in services.
- **services/** — business logic, the LLM agents, and cross-cutting utilities. No Express here.
- **providers/** — thin clients for external systems (LLMs, market data, brokers, Mongo).
  This is the only layer that talks to the outside world.
- **monitoring/** — background workers started in `server.js` (poll loop, reconciler, paper engines).
  The arrow to services/ runs both ways for PURE modules: services import the evaluators' indicator
  math, the condition parser and monitorJournal's writer. What must not happen
  is a service reaching into the monitor tier for a FETCH or a CLIENT — those live in services/
  (lastPrice.service, anthropic.provider) since 2026-09-16.

## Directory map

```
server.js                 app wiring, route mounts, background-service boot
api/
  trade-ideas/            idea CRUD + order placement /api/trade-ideas/*
    tradeIdeas.service.js     save/get/update/delete, broker forking; getTicker-resolved
                              brokerSymbol + fork-time basisOffset per child; venue gate
                              (no broker + no paper → reject, reason:'no_venue').
                              enrichPositions = what THIS tier knows about a broker's positions:
                              the authored assetClass (null → the client's symbol heuristic).
                              §1 flagged it homeless inside broker.controller; §4 placed it here,
                              beside the map it reads
    ideaExecution.service.js  placeOrdersForIdea / placeRestingEntryForIdea / triggerEntryNow ("Buy now").
                              A setup is re-priced at confirm (priceMovedRefusal → 409 price_moved
                              with setup.schema.entryDrift) unless the press carries acceptPrice
    exitOrders.service.js     in-position exit (re)arming — through buildExitOrder, so the basis offset is
                              applied once, by the one helper, on this path as on placement
  mentor/                 (gone, unified-chat 8e — Mentor answers in the session; its setups are api/setups. What a
                          Mentor turn hands the client is the desk's `done` + framePayload, services/desks/)
  setups/                 the `setup` kind — Mentor's artifact, Talos's charge  /api/setups/*
                              POST /from-house (+ /confirm): the company page's "Build with Mentor" — the house's plan
                              (a horizon or the combined one) as the user's setups, sized to their risk, the levels rebuilt
                              on the server at both calls (services/setup.fromHouse.js; mentor-house-setups.md flow A)
                              POST /from-house/ask: a HOLD / SELL horizon the user trades against the house (flow C —
                              the ask kept, Proteus's run started); POST /from-house/pick: a name the house does not
                              trade yet (flow B — services/network/picks.js)
    setups.service.js         Generate (the readiness gate + the server-stamped binding: mode /
                              broker / accounts / venue / event_risk) and owner-scoped CRUD over
                              kind:'setup' in `entities`, answering in the shared crud's shape. An
                              in-position edit touches CONTEXT only and clears monitor_state.dormant
                              (a condition may have been added to a live leg); a pre-position edit
                              clears last_assessment so the next read is a first_look. A live
                              position is delete-locked. Routes (the panel's generate / generate-all went in phase 9 —
                              Mentor commits through its session actions): blueprint · validate ·
                              list/get · :id/journal (Talos's rows, newest first, paged by `before`)
                              · :id/action (talos.handoff) · :id/disarm (cancel a resting limit) ·
                              :id/share (setupShare.service) · patch · delete
    setupShare.service.js     SHARE a setup with another user (2026-09-21): the owned read →
                              `toBlueprint` (the plan, never the size) + the sender's note + the
                              price at send → a `setup_shared` card AS THE SENDER into a social-chat
                              DM via chat's `postUserCard`. Keyed `source_setup_id`, not `setupId`,
                              so the sender's later writes cannot resolve the recipient's card. Its
                              own module because chat.service → the Axl agent → its tools → the
                              setups list: importing the pipe from setups.service closed a cycle
    setupCommit.service.js    what a Generate / an Arm DOES beyond the write (unified-chat 8a): commitSetup
                              closes an in-place update's cards, armSetup patches to looking and closes its
                              cards. The generate route and Mentor's session actions both call it.
                              generateSetups (in setups.service) holds the one MAX_NAMES cap
    setupReasons.js           the setup refusal table (status + message by reason) — routes and Mentor's actions
  portfolio/              Portfolio Agent + review    /api/portfolio/*
                          A book is NOT a document — it exists as the items carrying its
                          portfolioId — so its CRUD reads are shaped by hand rather than by
                          makeEntityController: GET / = the user's books (listPortfolios),
                          GET /:portfolioId/items = the book's holdings, its get-by-id.
                          Both added 2026-08-14 so the client READS a book by id like every
                          other kind instead of filtering it out of its own ideas list
    portfolioCommit.service.js  what saving a book DOES (unified-chat 8a), one path for the routes and Atlas's
                              session actions: createBook (the batch — POST /trade-ideas/batch),
                              recordConstruction (mandate + construction thesis — Atlas's Generate), replacePlan
                              (a re-plan in place: save first, then retire the old legs; refused while a leg is
                              live — moved off MainPage), rebindAccounts, closeReview, acceptRebalance
                              ({ closeReview }: only a review's Accept advances the clock)
    portfolioReasons.js       REBALANCE_REASONS + BOOK_REASONS — the routes' and Atlas's refusal tables
  ~~analyst/~~              DELETED 2026-12-05 (prometheus-company-layer.md §11 step 6c): the old coverage's routes
                          (/api/analyst/*), coverage.service, coverageCommit, coverageReasons. The house's coverage is
                          the house analyst's trades (services/prometheus/*, `situation_trades`)
  strategy/               Pythia — the house INDUSTRY VIEWS  /api/strategy/*. Rebuilt 2026-10-05
                          (docs/desks/pythia-industries.md; the tilt desk was deleted). READS are open to
                          every signed-in user (GET /industries, /industries/:code); AUTHORING is admin-only
                          per route (POST /stream, POST /industries/:code). Every handler rides makeHandle
    industryView.service.js   `industry_view` = one house doc per GICS sub-industry (no userId): the three
                              answers (demand / economics / cycle, each {grade, rationale, code_grade,
                              override_reason?}), summary, reopen_if, status pending|answered, monitor.*.
                              checkDraft refuses a grade outside the vocabulary, a missing rationale, or a
                              departure from the measured code grade without override_reason. Cadence:
                              nextReviewAt = 12 months, 3 for a cyclical industry. seedMissing creates the
                              pending views; viewsForSymbols is THE join (symbol → its industry's answer)
                              behind Atlas's trigger, its fingerprint and the read tool. Writes ride
                              houseArtifact.repo
    industryPublish.service.js  publishIndustry — the check against the measured numbers and the write (no card
                              since 2026-10-24: Pythia posts none); the route and Pythia's session action. viewReasons.js: its table
    geopoliticsData.service.js  Geopolitical risk as the engine measured it (step 4, pythia-geopolitics.md):
                              latestReading (geopolitical_risk, latest COMPLETE run — the GPR index, world and
                              countries, and the exposure map's risks with the sub-industries they hurt/help),
                              geoFacts (what an industry assessment freezes as `geopolitics`), readAllGeo (the
                              scan), formatGeo / geopoliticsText (get_geopolitics' text: attention not impact,
                              each risk's news words, the map FAILED T3)
    industryData.service.js   Reads what aether-engine measured, from the ENGINE's database
                              (services/engineDb.js): industry_metrics (readSubIndustry → the node that
                              answers it + its parents; listSubIndustries) and gics_companies
                              (readCompanies, readCompaniesBySymbol). Pure formatters for the desk.
                              Data, not judgment. Since step 8 (pythia-money-flows.md) also the rest of the
                              money, at the sub-industry's own node: industry_insiders, industry_funds,
                              industry_government (readFlowNodes, readAllFlows — latest COMPLETE run each;
                              flowFacts = what an assessment freezes; formatFlows = get_industry_money's text,
                              each with its reading: the insider cluster has NO TESTED EDGE)
    industryAssessment.service.js  `industry_assessment` = Pythia's verdict per industry (docs/design/
                              pythia-assessment.md): swing / long_term / watch (a dated decider within 6 weeks) / avoid / no_case,
                              horizon, thesis, evidence per input, cause, second_order, risks, change_view_if,
                              confidence. checkAssessment refuses a story without those guardrails; factsFor
                              attaches the MOVES and the hype base rate from the engine row — never from the
                              agent. publishAssessment rides houseArtifact.repo and logs the call.
                              listForBook / listForBooks (one read, several books) / houseIndustriesFor (BOOKS = swing, long_term): the house's industries
                              for a book — own verdict, or an approved theme's order 1-2 links; expired never;
                              sector in either spelling (argus-on-pythia.md §3.1). listAssessmentRows / assessmentRow:
                              the board's LIGHT list (what a closed row shows; assessment-light-list.md) — GET
                              /assessments?view=rows; an opened row reads /assessments/:code or /assessments/theme/:id.
                              NAMES (pythia-names.md): checkNames (shape) + resolveNames (the universe; first order
                              inside the subject, second elsewhere) → `names` / `names_dropped` on the assessment
                              TWO VERDICTS (pythia-two-verdicts.md, 2026-10-31): `verdict` is the NEAR TERM (NEAR_TERM:
                              swing / watch / avoid / no_case); `long_term` is its own call {call yes|no, thesis, why,
                              override_reason, hype (code's), reviewed_at, expires_at (+LONG_TERM_REVIEW_DAYS 30),
                              previous} — checkLongTerm (a yes outside the measured structure needs her argument, else
                              a no); longTermOf reads an old long-term verdict as a yes; longTermYes = a yes within
                              LONG_TERM_STALE_DAYS (60). houseIndustriesFor's long_term book reads the long-term call
    pythiaCalls.service.js    `pythia_calls` = the FORWARD LOG: each verdict freezes its basket's and SPY /
                              QQQ / RSP's prices; gradeDue scores it at 3 and 12 months (gradeCall, summarise).
                              Logged on a new verdict or a reaffirmation after 28 days (shouldLog) — the near term and a
                              long-term yes as TWO calls (`_lt` id suffix, verdict `long_term`), each against its own last; an
                              industry keyed by its GICS code, a theme by its id and graded on the basket given
    theme.service.js          `theme` = Pythia's THEMES (step 3): proposed / approved / retired; a value chain
                              of measured sub-industries by order (1 direct, 2 suppliers, 3 suppliers'
                              suppliers) each with why, search terms, a named basket. checkThemeProposal
                              refuses an unmeasured link, a missing order/why or no direct link; a proposal
                              never overwrites an APPROVED theme (proposeTheme); setStatus is the admin's
    themeData.service.js      A theme's facts — each link's price row and money (readThemeFacts), its
                              graded basket (themeBasket), formatTheme for the desk. Shared by get_theme and
                              the headless theme assessment so the two cannot disagree
    changeScan.service.js     Pythia's weekly CHANGE SCAN (step 6, pythia-assessment.md §12 item 6). Pure, no model:
                              `changes` compares today's moves and money with the facts FROZEN on the standing
                              assessment (hype on/off, a sharp month, the 12-month excess shifting, the stretch
                              crossing its edges, capex or buybacks turning); flowChanges (step 8) — an insider
                              cluster STARTING (its end buys no run), contract money shifting 25%+ on $1B+
                              either year (outside a gap from the frozen change), and funds'
                              crowding behind CROWDED_SCANNED (off: 66 of 163 at the top of a 7-quarter range),
                              only against FROZEN flows (none on a theme or a pre-step-8 assessment);
                              longTermDue — the long-term call never made or past its monthly review (`long_term_due`);
                              geoChanges (step 4) — a mapped risk touching the industry turning elevated (only
                              risks the frozen reading measured, frozen below GEO_REARM_Z 1.5);
                              scanIndustry / scanTheme add never-assessed and expired; pickForWeek orders by
                              weight then size and caps
    screenerData.service.js   Reads the engine's weekly PRICE RUN (industry_timing, market_regime,
                              industry_timing_runs — ENGINE db): latestRun (complete runs only), readRun,
                              readTimingRow(s). The weekly screen that bucketed it was retired 2026-10-11
  broker/                 broker connections/orders/positions  /api/broker/*
    adapters/
      broker.interface.js     BrokerAdapter base class — THE contract every broker fulfils
                              (incl. getCandles + capabilities().ohlcv, resolveSymbol "getTicker")
                              capabilities().selfExecuted = the ACCOUNT HOLDER executes (manual): post
                              the card and record the intent, never call a trading method. NOT the same
                              question as trading:false — IBKR is that too, but it is unwired rather
                              than hand-traded. Asked through venue.resolve.isSelfExecuted, never by name
      ctrader.adapter.js      + ctrader.execution.js (ProtoOA→BrokerExecution translator).
                              getCandles now serves trendbars (ohlcv:true); resolveSymbol via symbol list
      virtual.adapter.js      the shared READS of both virtual venues (account · trading accounts · positions
                              · findOpenPosition · resolveSymbol = identity), scoped by brokerType. Reads never create.
      paper.adapter.js        extends VirtualAdapter — the TRADING half (fills via paperExecution; ohlcv:false → app feed)
      manual.adapter.js       extends VirtualAdapter — every trading op THROWS (selfExecuted); no execution feed
      ibkr.adapter.js         data-only, in progress — see APP_SPEC / do not extend casually
      normalize.js
    broker.factory.js         getBrokerAdapter(type); SUPPORTED_BROKERS registry
    broker.service.js         broker-agnostic entry point used everywhere (getCandles/resolveSymbol)
    brokerPrice.service.js    basis conversion: computeBasisOffset (cashIndex−future daily closes,
                              index futures only) + applyOffset + real/cash ticker maps
    paperBroker.service.js / paperExecution.service.js
  paper/                  paper mode toggle/settings/reset/trades/equity  /api/paper/*
  workspace/              WHICH BOOK the user is standing in  /api/workspace (GET · PUT) →
                          { workspace, stored }. Its own surface, not a field on /api/paper/state:
                          a workspace is not a paper concept, and `manual` — the whole reason the
                          record exists — is the one with no paper account behind it. `manual` is
                          broker-less so it has NO connection flag to derive itself from; the choice
                          lived only in the client's localStorage and every server-side read saw a
                          manual user as a live one. workspace.model.js holds resolveWorkspace —
                          the precedence rule (paper flag WINS, else stored manual, else live),
                          mirrored verbatim in the frontend's useWorkspaceMode
  pendingAction/          the QUEUED list  /api/pending-actions (GET · POST /:id/execute ·
                          POST /:id/cancel). What is waiting on the user, from BOTH stores —
                          off-hours-queued intents AND entities the market-open sweep unparked.
                          Execute REPLAYS through the origin's own function, never a copy
  chat/                   social DM + bot notifications (chatWs.js = WebSocket, userId → SET of
                          sockets: every tab is a reader of the same inbox, and one socket per user
                          meant a second tab displaced the first WITHOUT closing it — that browser
                          never reconnected and its unread badge silently froze); postCard → postBotCard is
                          the ONE notification transport (sendBotMessage is a back-compat alias with
                          no caller outside this file). ONE AXL (one-axl.md D8, 2026-11-13): every card
                          lands in the user's ONE thread with Axl, the SENDER kept as the role's bot
                          (the client writes "Axl · Trader"); getMessages drops ADMIN_BOT_IDS senders
                          for a non-admin, the gate the separate threads used to be.
                          scripts/merge-bot-threads.mjs moves the old role threads in (dry run default); postUserCard is its HUMAN-sender twin — a
                          card one user sends another (the shared setup), human recipient only,
                          nothing superseded — over the same writer and delivery as a text DM,
                          BOT_IDS (one notify bot per agent — it also keeps an ARCHIVED desk's id,
                          so the cards already in a user's thread still render with the brand that
                          sent them) + botForKind (kind → sender) and RETIRED_BOT_IDS (`idea`, `kairos`, `scanner`,
                          `analyst` — Prometheus's old feed, 2026-12-06: feed gone, thread hidden, orphan cards fall back to Axl).
                          listCardRecipientsSince(type, since, { payloadDate }) = the shared dedupe read for any
                          fan-out notifier ("who already got today's?"), conversation→user join; payloadDate narrows
                          to cards of that day (Today's list: an ET day, not the UTC one).
                          ADMIN_BOT_IDS (`strategy`) + visibleConversationsFor(convs, role):
                          the admin desks' feeds are hidden from a non-admin on list AND on
                          read-by-id (getMessages takes the reader's role from the HTTP path only).
                          resolveCardsFor(subject, { outcome, note }) = THE WORK LANDED: closes every
                          pending card about an entity, stamps `resolveNote` (what was done, in the
                          caller's words — coverage's is revisionSummary) and pushes
                          `message_resolved` to the human side of each conversation so an open panel
                          flips the chip live. Callers: entityController's patch, setups' generate,
                          and analyst.controller's coverage update/retire/delete (its own PUT route)
  authentication/       signup · signin · signout · me  /api/auth/*. signin mints the session JWT
                          ({ _id, username, fullname, role }, 7d, httpOnly cookie); signup IS
                          userService.createUser (one path — it validates, refuses a taken name and
                          seeds Axl's welcome; a second copy here had drifted and welcomed nobody)
  user/                   /api/users — TWO AUDIENCES on one router: the account CRUD (list · get ·
                          create · patch · delete) is requireAdmin; a trader reaches only their OWN
                          /:id/usage and /:id/preferences (assertOwnOrAdmin, reading `role`).
                          user.model: buildUserDoc, invalidUserFields (the server twin of the sign-up
                          form's rule: username 3–32 no whitespace, fullname ≤ 80, password ≥ 8 with
                          ≥ 2 digits), listAllUserIds / listAdminUserIds (the two fan-out reads),
                          stripUser. Users are keyed by `id` (a UUID string), not Mongo's `_id`
  push/                   /api/push — WEB PUSH, the device side: config (is it on, the public VAPID
                          key), subscriptions (GET · POST · DELETE, the signed-in user's own devices).
                          The subscription is what the browser's push service minted; it is stored on
                          the user doc (`pushSubscriptions[]`, keyed by endpoint — a re-subscribe
                          replaces, never twins). Off without VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY
  experience/             experience.model — how to TALK to a user (beginner may be inferred,
                          experienced only declared); its own collection, never the user doc
  sessions/               the unified chat's sessions (/api/sessions: active · new · list · :id/messages);
                          scope 'main' | 'strategy' (the admin desk 403 for a trader; 'aether' went 2026-11-18). Read-only
                          + "new" until the turn endpoint lands (unified-chat plan phase 5)
  threads/                Pythia's own chat (/api/threads: draft · link · discard) —
                          the desks' list / get / pin / unfinished / pipeline routes went in phase 9.
                          AGENTS (the draft-save whitelist) is strategy only; a session desk's
                          draft would be legacy data written fresh (threadAgents.test pins it)
  turns/                  POST /api/turns/:turnId/stop — stopping a turn is spoken, walking away is
                          silent (turnRegistry); owner-scoped. stopTurnsByPrefix: a dismissed build's own
                          turns (`build_<id>_…`, act.js — M20)
  market/ calendar/       chart candles + quotes + market status; the week's earnings / Fed / IPO
                          calendars (calendar.service owns the shaping; the controller stays thin).
                          Since 2026-10-14 also the Floor's MONTH calendar: /counts?from&to (per-day
                          counts + `fedHigh`, the day's high-impact Fed names; no profile lookups;
                          ≤62 days, else 400) and /day/:date (one day in full, earnings biggest-first,
                          names from the profile cache + ≤24 live lookups). Finnhub caps earnings at
                          1,500 rows and drops the EARLIEST dates; readEarningsRange (the ONE earnings
                          read — the week list too) asks 7-day chunks, keeps a capped answer's whole
                          days and re-asks only the cut ones, and never caches a window with a failed
                          part. docs/design/floor-calendar.md
  hotlist/                the HOTLIST's reads (docs/design/daily-names.md §8): GET /api/hotlist?day (the
                          latest board in full + the day's checkpoints as one-liners), /boards/:id,
                          /outcomes (the log summarised, + `backtest`, the week replay's summary), GET /reads
                          (the catalyst reads), POST /reads (a user's "Catalyst read" on a This week row,
                          HOTLIST_MANUAL_READS a day), GET /book (the Swing / Long term lists + the chain's
                          `picks`), GET /profile/:symbol?horizon
                          (an opened row's "how it trades" — hotlistBehaviour.profileRow: ROW_SCALE → the Proteus v2
                          profile's scale → stockProfile.format rowLines, built when missing; 2026-11-21). Shared — research binds to
                          no account, so no workspace scope. Shaping lives in services/hotlist.service,
                          catalystRead.service, houseBook.service
  transcribe/             raw audio → Whisper (OpenAI SDK, the only OpenAI use). Mounted BEFORE
                          express.json so the raw-body parser sees the bytes; authed — it is a paid API.
                          The language is TOLD (`en`, or a client's 2-letter `?language=`), never
                          detected — transcribe.util.js (2026-10-01)
  health/                 /api/health (liveness — no IO, 200 while draining) and /api/health/ready
                          (readiness — 503 the moment shutdown begins; db ping cached 5s ok / 1s fail).
                          Unauthenticated, mounted BEFORE the rate limiters, written with .end() so
                          Express never 304s a probe. Reports leader + loop count (roster only in dev)
  _shared/                cross-controller helpers:
      sse.util.js             startSseStream() — SSE headers + heartbeat + abort wiring
      deskStream.util.js      makeDeskStream({ log, parse, run, done }) — the streaming desk turn Pythia's
                              POST /stream rides (the other desks answer in the session since unified-chat
                              8e — their /stream routes are gone): shared parse + 400s, the common agent bag
                              (messages/model/user/audience/signal/SSE callbacks), the routing gate
                              appended to every `done`. A desk supplies only its extras, its agent
                              call and its done shape (unified-chat phase 2, 2026-10-16)
      parse.util.js           parseDeskTurn (the one desk-turn body: messages required, no userPrompt)
                              / parseChatMessages / parseIdeaAccounts / parseClientTime / parseCommitArgs (the
                              one shape a session press carries: account objects + mainAccountId) / parseStringList
      handle.util.js          makeHandle(log) — wrap an async handler so a throw is logged WITH its
                              route and forwarded; errorHandler — THE global error handler (mounted
                              last in server.js): a minted `httpError` answers with its status +
                              sentence, anything else is a 500 (generic body in production). Every
                              controller rides the pair; none hand-rolls `catch → res.status(500)`
      reason.util.js          THE reason→HTTP map (in_position=409, forbidden=403 …) + sendReason();
                              route-owned reasons are passed in as `overrides`, never re-mapped locally
      entityController.util.js  makeEntityController() — list/get/patch/delete for any owner-scoped
                              kind (the HTTP twin of services/entity/entityCrud); `envelope` carries
                              the legacy `{idea}/{ideas}` body shape, everything else answers bare
services/
  desks/                  THE DESKS as definitions, free of HTTP (unified-chat plan phase 4):
      registry.js             every agent once — desk key, brand, entity kind, editable, routable, scope,
                              admin, maxMessages; routing.util / session.util / each agent's MAX_MESSAGES
                              derive from it. entryOf(desk): where a route lands (composite `trade` →
                              Argus preset to pick one name for Mentor). routedFrom: the only senders a desk takes
                              (Argus: Mentor alone, since 2026-11-09 —
                              routing.util mayRoute gates the capture + rule). `subagent` (2026-11-20): a role Axl
                              ASKS — SUBAGENTS / isSubagent; it never holds the floor (Echo `event_analyst` was the one;
                              deleted 2026-11-30, the mechanism kept; the analyst is `askable`).
                              Proteus is no desk since 2026-11-21 (proteus-v2.md P1: `proteus` / `technicals` /
                              `technical_analyst` deleted — his profile is stockProfile.service, read by code)
      modes.js                THE CHAT'S MODE (modes-and-builders.md step 3): MODES, modeOf(floor) — a builder on the floor
                              is its mode, anyone else General; setMode moves the floor in Axl's lane (POST /mode)
      questions.js · asking.js  QUESTIONS UP FRONT (step 4): the trader's and the portfolio manager's cards built by code,
                              needsQuestions (a NEW build only), checkAnswers, answersText · post / setAside / answer
                              (POST /answers) — incl. a build's mid card and the pick card. A hand-off onto an open card
                              is a new ask (sessionTurn): setAside({ superseded }) marks the turn that opened the old card
                              (markOpener, `ref.superseded`) and context.js leaves it out of the builder's history. The portfolio card's
                              Preferences "Let's discuss it first" = TALK FIRST (atlas-on-network.md step 4): state
                              talkFirst, Atlas talks on the floor, his <build/> starts the build (sessionTurn → builds.begin)
      builds.js               THE BUILD IN THE BACKGROUND (steps 5–9): on the builder's state — start / startNext (one at a
                              time, queued) / begin (no card: a review, coverage) / carry (a stalled turn, ≤3) / ready /
                              settle (after each turn: ready on generatable, a question → a mid card, a statement → carry)
                              / rework (Change, Retry, Recheck — POST /build) / resume (a card answered, a pick);
                              buildRef, buildLines (Axl's context), midQuestion. A portfolio build with sleeves still out
                              (sleeveSource.sleevesOut) is not ready; under the card's "Decide for me" (build.decide) a
                              question is answered by the build itself (DECIDE_ANSWER) within the carries. Every turn it
                              runs carries input.buildId; settle / ready / carry act only on that build (M20)
      openBuild.js            AN OPEN BUILD STAYS OPEN (M20, 2026-12-02): GUARDED (mentor, portfolio, analyst), isBuildOpen
                              (any status), openBuilds, buildOpenMessage — the ONE helper behind `build_open` (sessionTurn:
                              a route opening / seed; startTurn: a seeded hand-off; seal.openForEdit; act.editState's
                              replacing edit; session.service startNew guardBuilds = the user's New session) and act's
                              discard of a build with nothing on the table. Client twin: SidePane/buildStatus.js openBuildOf.
                              draftInTheWay / draftOpenMessage (M20 (d), 2026-12-04): the trader's unsaved setup built in
                              words (no build) refuses a hand-off / route opening / seeded start of ANOTHER name, naming it
                              (client twin buildStatus.draftInTheWay / draftOpenNotice)
      candidates.js           "FIND ONE FOR ME" (step 8): the stock picker headless → <argus_candidates> → a pick card
      subagent.js             AXL'S SUBAGENTS (modes-and-builders.md §3, 2026-11-20): makeAskSpecialist → the
                              `ask_specialist` handler for one Axl turn — the role's question appended hidden to its
                              segment (`ref: {opening, via:'axl'}`), its desk run headless inside Axl's turn, streaming
                              as itself (turnEmitter emit's 3rd arg), its reply kept as its row (`ref.via: 'axl'`); a
                              hand-back or an offer to route comes back to Axl as words (routeNote). companies required
      <agent>.desk.js         parse(body, turn, user) → { state, input } · run · done · nextState (the fold
                              the client did on every `done`) · stateFromEntity(entity, opts) (rebuild to edit) ·
                              prepareInput · onRouted (a route landing) · hasWork · stateFields (what `done`
                              drops from the live frame) · actions / applyEdit / reasons (the session's commits
                              and hand edits, 8a). ONE definition, two callers: makeDeskStream (HTTP) and sessionTurn
      index.js · common.js    DESK_DEFS by agent · hasWork · framePayload (the slimmer done frame) · deskCommon
      act.js                  THE PIPE for a desk's commits and hand edits (unified-chat 8a): POST /sessions/:id/act
                              and PATCH /sessions/:id/state — the session read, the speaker rule, the REVISION
                              check (agentRev; stale → stale_state), the lock, the seal, the state write. The
                              meaning is the desk's (actions/); an edit answering dropMarkers (Mentor's fresh
                              plan, 8b) clears editing / chainId instead of keeping them. `discard` is the pipe's
                              own (8e): unsaved work only (refused over an edit or a table with no work), the desk's
                              settings kept (`cleanTable`), its chain ended, its turns set aside (putAside).
                              `actHeld` (2026-11-12): the same press from a caller that ALREADY HOLDS the session lock
                              (the chain runner's go after a turn) — no revision to name. A commit carrying
                              `result.armed` ends the session "saved and armed … watching"
      actions/                <agent>.actions.js — each desk's commits from its agentState (never the client's
                              copy) through the shared commit service, and its hand edits (Mentor's draft, Atlas's adopt mode — staged under the lock); the contract (verbs generate / update /
                              later + the desk's own, results { <kind>: doc }) is in mentor.actions.js. Mentor's
                              `generateArmed` (2026-11-12): generate, then arm — an arm refused leaves it saved
      markers.js              keepMarkers (editing / chainId survive a fold, an edit, Atlas's onRouted). (scannerMode.js,
                              Argus's mode, was deleted with him on 2026-11-28.)
      context.js              buildConversation — what ONE agent reads: sealed context when editing, its
                              summary, its own segment (a hand-off to it reads as the user; a hand-off a new ask replaced,
                              `ref.superseded`, is left out; a subagent's answer in its
                              turn — session.util isAnswerFor — labelled as the role's). The turn after a reply
                              that carries `tools` opens with toolNote — the app's note naming the calls that reply
                              was written from (2026-11-13: the history holds text, never the calls, so a desk
                              disowned a measured profile as "made up")
      sessionTurn.js          a desk turn against the session: append → context → run → reply → nextState →
                              floor (entryOf on a route) → background summary fold. No HTTP until phase 5.
                              Every desk's onToolStart is recorded here too: the reply row keeps `tools`
                              ("get_levels_for KO"), logged as "<agent> turn tools".
                              A reply with NO words still gets its row: a `<show>` → showLine, a chart the turn drew
                              (every desk's onChart, recorded here) → chartLine "Here's the NVDA daily chart." with the
                              chart on the row (2026-11-12 — a chart-only reply was never saved, so the next ask
                              "and SPY" got NVDA again)
      summarize.js            the rolling per-agent summary past the trimHistory high-water mark (Haiku 4.5,
                              booked to the user; failure changes nothing)
      turnLock.js · startTurn.js · turns.js   one turn at a time per LANE (laneKey: Axl's `#axl`, every desk the session's own —
                              step 5a) · accept a turn (202) and run it; runQueued settles a build after each turn
                              (a turn addressed to a subagent, or "@stock picker" off his floor, goes to Axl with
                              `input.via` — 2026-11-20)
                              queued, stoppable, streamed · the turns + chain wired as one pair. sessionDepth
                              (2026-11-12): turns queued or running — a carry never runs behind the user's newer turn
      entityLookup.js         the entity an edit reopens, owner-checked through its own service
      seal.js                 sealFromSession (Generate: turns move onto the entity, one sealed line) ·
                              putAside (dropped work's turns: the seal point and summary move past them, 8e) ·
                              openForEdit (a DIFFERENT item sets the agent's turns aside) · sealAfterGenerate
  chain/                  THE CHAIN the server runs (unified-chat plan phase 5): artifact.js (candidate_list,
                          coverage_set, prometheus_read) · contracts.js (receiverOf + each receiver's opening brief —
                          a landed read: for the trade / against it, ask once / none could be made) · rules.js (the
                          declared tables: what a reply emits, what makes a turn the user's call) · runner.js (after
                          every turn: decision → stop, emit → hand-off + the receiver's turn queued; busy rule, step
                          cap, pause, boot sweep, sleeveSettled; after a MENTOR turn askRead (mentorReads — the read
                          the build needs, said once with readWaitLine) and readSettled (the read handed to Mentor,
                          same name + horizon only, never over another desk's running chain); showWaiting — while it
                          waits, the session's `waiting` line (session.service setWaiting, slot "SYM|kind"), kept
                          current by readWaiting (mentorReads onReadWaiting) and cleared when it settles; askRead
                          skips a deciding read already judged (state.decide_seen, 2026-11-14); the `research` choice
                          on an Argus list went to archive/ 2026-11-09, so the `next` queue walk is dormant). Wired
                          with the turns in desks/turns.js (onSleeveSettled, onReadSettled, bindAct). 2026-11-12
                          (argus-rework.md §2.2–2.3): `deskGo` — a desk's <go> (GO table: Mentor generateArmed, Atlas
                          generate; the marked accounts or `go_pending`; Atlas needs the plan's capital) through
                          act.actHeld; `carryOn` — a turn cut short by the tool budget queued again (MAX_CARRY 3, reset
                          on a user turn); a FRESH deciding read handed to Mentor at once (askRead → _readSettled); a
                          chain Mentor started on his own reads ends with no pause / decision cards
  agents/                 the LLM desks (analyst · axl · mentor · portfolio · strategy;
                          proteus.agent.service deleted 2026-11-21, proteus-v2.md §6; scanner (Argus) 2026-11-28; echo
                          (the event analyst) 2026-11-30, docs/design/echo-pipeline.md). A further one is archived and lives under archive/, imported by
                          nothing — see archive/README.md, and `npm run check:archive`, which
                          is what keeps "imported by nothing" from meaning "loads no more".
                          Five of the six append LANGUAGE_RULE + VENUE_RULE + BREVITY_RULE to their
                          base prompt; `strategy` takes LANGUAGE + BREVITY only and marketBrief
                          LANGUAGE only — a broadcast has no user whose venue could be read. Moved out of the flat services/ root 2026-08-07 — they are a
                          distinct KIND of module (a desk, not a service), and they were the
                          largest single group making an 80-file directory hard to read. Their
                          prompts live in `prompts/` (`join(__dirname, '../../prompts/x.md')`)
  tools/                  the 25 agent-facing tool modules (*.tools.js) — the handlers + LLM-ready
                          formatters an agent is wired with. Schemas stay in agentTools.registry
                          marketData.tools._fetchCandleRows = the ONE candle read behind get_candles,
                          get_indicators and the SMC tools. Appends candleFetch's forming bar
                          (_withFormingBar, converting the one bar back to provider SECONDS) so an
                          agent's NUMBERS cover the same session its chart IMAGE already showed.
                          Deliberately NOT in candles.provider: that router also feeds the monitors,
                          and a `structured` leaf resolves on a CLOSED candle — a forming bar there
                          would fire close-confirmed breaks the close never confirms
  portfolio.agent.service.js  (scanner.agent.service.js — Argus — deleted 2026-11-28)
                          Atlas tools: screen_candidates + get_macro_snapshot + enriched get_fundamentals
                          (FMP Starter); review-state block renders benchmark-relative perf + regime delta
                          (_formatReviewDelta) from the fingerprint. _buildPortfolioStateSection is the
                          ONE rendering of the book, in every mode — the holding's `[itemId]` before each
                          ticker, its authored size + condition trees (authoredLine), and in REVIEW the
                          frozen thesis. There WAS a second one: an EDIT MODE block built from the ideas
                          list the CLIENT sent, spelling the same holding's id `ideaId:` — so one prompt
                          described the book twice while telling the model one of them was the only id
                          source, and an empty client list left Atlas inventing ids that came back
                          not_found on every accepted change. Deleted §4; a desk reads its subject from
                          the database
                          Argus (scanner) — THE PICKER since 2026-11-11 (argus-rework.md): Mentor sends a user
                          with no name; Argus reads the house's list for the horizon (get_horizon_list — the day
                          board, This week, the Swing / Long term Buys) and picks ONE, emitted as <argus_pick>.
                          One short prompt (the list-building spine and the hand-off module are gone). THE PICK
                          GATE is code: a pick not shown this turn gets a second look at every house list today
                          (houseListNames — the history keeps no tool results), else it is dropped with a line
                          under the reply. No market screen (screen_candidates etc. archived); the chart tools
                          stay for close calls (get_chart/get_orderblocks/get_false_breaks, onChart:null)
  portfolioState.service.js listPortfolioItems = THE query for a book's rows and the one place
                            ownership is enforced on them; every caller comes through it (the
                            rebalance's sibling + conviction reads included), with its own projection
                            and an optional injected db. computePortfolioState = actual weights,
                            drift, unrealized P&L, thesis age, earnings — 5-min TTL snapshot so review
                            follow-ups reuse one prompt-cacheable block. STATE_PROJECTION is exported
                            and TESTED against the fields the mapper reads: it omitted
                            conviction_history, so convictionPrev was null on every holding and the
                            conviction review trigger could never fire. listPortfolios = the cheap
                            book enumeration (also the watchlist's)
  portfolioMode.util.js     mode/broker/account derivation for a book — _deriveMode, _accountLabel,
                            _virtualAccountNames, formatWorkspaceLine. Lived under api/portfolio (it
                            was carved out to break a portfolioChat↔portfolioState cycle); moved to
                            services/ in §4, where two of its three consumers already were
  earningsWindow.util.js    the two PURE halves of the earnings join shared by computePortfolioState
                            and upcomingEvents: the window (today +30d, YYYY-MM-DD) and
                            earningsBySymbol (first row per name = its next report). The FETCH is
                            deliberately NOT shared — portfolioState swallows a failure, upcomingEvents
                            must name it in `unavailable`
  portfolioReview.util.js   PURE review-lifecycle helpers (no I/O): benchmarkTicker (mandate text→ETF proxy),
                            buildFingerprint (the "then" snapshot), computeReviewDelta (benchmark return +
                            regime then→now), computeReviewTriggers (the non-LLM pre-check signals)
  valuation.engine.js       PURE computeValuation (Analyst T1 relative: justified multiple × forward metric
                            → PT + bear/base/bull + GAP vs Street consensus); percentile/median. Shared by
                            the old Analyst agent + coverage monitor (both gone 2026-12-05) — one source of truth for "our number".
                            computeEventDelta (2026-09-20): ONE event priced alone — forward revenue × exposed
                            share × shock × drop-through × (quarters/4) → Δ EPS % = Δ price % at a constant
                            multiple, band from the shock range, remaining after the move; a loss-maker gets
                            dollars and no percentage. THE ANCHOR (2026-12-03): a provided multiple → its own history
                            when stable (quartiles ≤ HIST_UNSTABLE_RATIO apart) → its PEERS' quartiles (≥ MIN_PEERS) →
                            the unstable history → no_multiple.
  valuation.tools.js        get_consensus + compute_valuation + compute_event_delta agent tools over
                            valuation.engine + FMP consensus feeds; pure LLM-ready formatters (edge classified
                            above/below/thin vs Street; the delta read ends on the JSON line the model copies). (P2)
                            Since 2026-12-03: consensus shows three years ahead + the NEXT 12 MONTHS (fmp ntmOf), which
                            compute_valuation runs on; an EV method's shares / net debt filled from the latest quarter
                            (fmp getFinancialSnapshot); the peers' forward multiples (fmp getPeerMultiples) listed and fed.
  thesisStructure.tools.js  get_price_structure + get_entry_level — Mentor's THESIS lens (docs/design/stock-playbook.md):
                            the chart facts a stop and target are judged from (day or week; a short read mirrored),
                            and the entry level from the user's risk limit / minimum R:R. Over swingStructure.service.
                            get_entry_level takes the ticker and says when price last traded past the stop
                            (entryLevelReply); the structure carries break_candidate (scenario B). thesisTurnFacts —
                            the close, ATR, both stops (with the deep date) and B, read before a thesis spans/entries
                            turn for mentor.agent's RISK READ and BREAK SCENARIO sections (2026-11-03).
                            Also the target candidate: at the highs (within 1 ATR) a measured move, which
                            mentor.agent's _snapMeasuredTarget writes on the worksheet (2026-11-05).
                            THE HOUR CHART (2026-11-14, a day trade — intraday · day; stock-playbook.md Test 4–4f):
                            timeframe `hour` (chartOf) → hourRows: 45 days of regular-session hourly bars from 09:30,
                            CLOSED only (a bar ends an hour on or at market.service equityCloseMin; a later bar
                            closes it), dated "YYYY-MM-DD HH:MM" ET; no break candidate, no deep stop, no heavy days.
                            mentor.agent _lensTimeframe reads it for a day-trade draft; the risk read counts hours.
  runup.tools.js            (DELETED 2026-11-29 with the Hotlist — Roy: "all we need from there now is coverages, and event driven"; git history has it)
  agentUtils.js           shared tool handlers, makePromptLoader, makeToolHandler,
                          formatMoney/buildAccountLines, stripEmitTags, runtime glue.
                          cleanReply (every desk's reply, stripped from the shared ALL_EMIT_TAGS,
                          <ticker> unwrapped; dropDebris also drops a made-up capitals LABEL tag leading a line
                          or as a <X>…</X> pair — Proteus's "<MEASURED>", 2026-11-12; and a model's channel leaking
                          mid-line, 2026-11-18: garbled non-Latin words + "(final)" between two copies of the answer
                          (DEBRIS_INLINE), and "answer (its reasoning) answer" (DEBRIS_ECHO) — one copy stays); normalizeMessages (the one history helper, depth per
                          desk via MAX_MESSAGES); openingTurn(text) — how a headless run opens a desk.
                          ONE VOICE (one-axl.md, 2026-11-13): VOICE_RULE rides every chat agent's cached spine right
                          after LANGUAGE_RULE — you are Axl in a role, speak as "I", never an internal name
                          (INTERNAL_NAMES). tests/unit/oneVoice.test.js fails when a name reaches a prompt file, a
                          route rule, a tool definition or a house background prompt. The registry's `role`
                          ("trader", "analyst"…) is what the route rule lists; `brand` is internal only.
                          resolveAgentStream: the model for a turn. SINCE 2026-09-21 EVERY turn — any
                          user, the admin included, and a turn with no user (market brief, coverage
                          re-model) — runs the HOUSE chat model (houseModels.service, one
                          admin-written doc in `house_settings`, the admin's one selector), the
                          client's `model` unread. Then the spend ceiling → CHEAP_MODEL, but only when that is
                          cheaper than what would have run (costlierThanCheap — Luna is under Haiku).
                          DEFAULT_MODEL (Sonnet 5 since 2026-09-20) is what an unset house resolves to.
                          formatMoney is UNGROUPED on purpose: `$94,500` read the other way round is
                          `94.500`, and the desks came back with 94.5 — money an agent READS carries
                          no thousands separator (toFixed never groups; toLocaleString does)
  tradingContext.service.js  ONE venue read for every desk: getTradingContext (the WORKSPACE the user is
                          standing in, connected brokers, each account's balance + free cash +
                          capabilities + selected + open positions) and checkBrokerSymbol (is this
                          tradable HERE, and what does the broker call it — 3-state: true / false /
                          null=unreachable, never merged).
                          EVERY venue goes through brokerService.getTradingAccounts, live and virtual
                          alike. Reading paper/manual accounts straight from the store (which this
                          once did) returns raw documents with NO freeMargin — virtual cash is never
                          debited when a position opens, so only the adapter derives what is actually
                          deployable, and every desk silently sized against balance instead.
                          withBrokerAvailability rides on get_quote so a live-book desk is TOLD
                          tradability rather than asked to remember to check (TTL-cached per user+ticker)
  userProfile.service.js  ABOUT THE USER (one-axl.md step 3, 2026-11-13) — `user_profile`, one record per user every
                          chat role reads: `notes` (lasting facts the user STATED, kept by any role through the
                          `remember_about_user` tool — tools/userProfile.tools.js, handler wired in runAgentStream like
                          consult; dedup, cap 12, forget) and `size` (the risk / position size a Mentor build SETTLED —
                          shares are per name, not kept). workingOnLines reads what is open at the OTHER roles off the
                          session's agent states (never stored). aboutSection → sessionTurn's audience `{ level, about }`
                          → buildAudienceSection, so every desk gets it with no desk edit. Cached 5 min, busted on write.
  workspace.service.js    getStoredWorkspace / setStoredWorkspace (the user's own choice, 60s TTL —
                          shorter than experience's 5min: a level changes twice in a life, a
                          workspace several times an hour) + getActiveWorkspace, which joins it with
                          the paper flag for callers that do NOT already hold the connections.
                          getTradingContext deliberately does not use that join — it reads the
                          connections anyway, so going through it would fetch them twice. Both
                          funnel through venue.resolve.activeWorkspace, which is the part that must
                          not drift; only the fetching differs
  tradingContext.tools.js  get_trading_context + check_broker_symbol handlers (userId-bound, built
                          per request) + the shared tool descriptions. Wired into all 7 agents.
                          ALSO buildVenueSection — the same read PUSHED into every turn, because a
                          tool is an invitation and desks kept opening with "are we in paper or
                          live?". Four facts only (workspace · broker · accounts · available to
                          deploy); positions and P&L stay in the tool, since they move every tick.
                          _WORKSPACE_LINE and _accountHead are SHARED by the block and the tool
                          answer, so the two can never quote a different book or a different number.
                          Rides attachTurnContext (the turn, never the system prompt — free cash
                          moves on every fill). Excluded: Pythia + the market brief, which are
                          broadcasts with no user to report on
  marketHours.tools.js   the AGENT-facing half of market.service: ONE formatMarketStatus renderer
                          serving BOTH surfaces — get_market_hours (the explicit ask) and
                          withMarketStatus, which rides on every get_quote so a desk is TOLD the
                          market is shut rather than asked to remember to check (same discipline as
                          withBrokerAvailability). Unbound — hours belong to the instrument, not
                          the user, so the handler is static in every agent
  entryTimeGate.util.js  PURE entryTimeGate(entity) — is entry clock-gated, wholly or partly?
                          Lifted out of minos.monitor once marketOpen.monitor needed the same read.
                          Drives the market-closed exemption + the `off_hours` card note
  bounded.util.js         keepBounded(coll, key, value?) — in-memory per-session keys (the runner's carry counts and
                          handed reads, Mentor's experts' lines said) kept bounded, oldest out (2026-11-12)
  llmStream.util.js       createTagSuppressor({ onToken, captures }) + ALL_EMIT_TAGS — the ONE list
                          of tags suppressed from every agent's token stream. A new emit tag goes
                          here first, or it leaks raw into the chat AND is never captured. endsAsking(reply)
                          (2026-11-12): a turn cut short by the budget is carried on only when it did NOT end on a
                          question to the user.
                          Also the two cross-provider tool-loop constants: TOOL_BUDGET_LANDING (the
                          last round's note) and MAX_PARALLEL_TOOLS = 4 — how much of ONE round
                          actually runs at once. A round was Promise.all over every call the model
                          asked for, invisible at two or three and a 429 storm at twenty (Argus's
                          radar cut, told to batch, lost 14 of 20 candle reads). The model decides
                          how wide a round is; the transport decides how much of it lands at once.
                          + makeVisionBudget / VISION_BUDGET_SPENT: the per-TURN cap on get_chart /
                          get_orderblocks / get_false_breaks, the only three tools that bill per use
                          (a chart render AND a Claude vision call each). Nothing counted them —
                          web_search has max_uses, the render pool caps concurrency, MAX_PARALLEL_TOOLS
                          caps what is in flight, none cap the COUNT — so "top 2-3, never the pool" was
                          a prompt line with nothing behind it. Built once per turn by each provider's
                          loop and carried on the tool ctx (per turn is a span only the loop knows);
                          the monitor path gets its own per-wake one in makeAssessToolRunner. Refuses
                          as a toolError, never a string: a plain refusal would read as a finding AND
                          read as a read of the name that never happened. Ceiling: config.visionMaxUsesPerTurn,
                          default 8
  routing.util.js         desk-to-desk ROUTING — the shared mechanism (2026-09-18). The grammar Axl
                          always spoke (`<route>desk SYMBOL</route>` + `<open>…</open>`, or
                          `<edit>kind id</edit>`), its parsers, the controller-tier validation
                          (routeFields: desk vs role, symbol, opening gated on a desk), the capture
                          an agent wires (makeRouteCapture) and the rule a desk's spine carries
                          (buildRouteRule — every routable desk but its own; never an admin desk).
                          Every desk speaks it; the client lands all of them on one doorway
                          (MainPage.handleRoute → handleAxlPick). Nothing structured crosses — the
                          OPENING is where what the sender found travels, as prose. WHEN to route is
                          each desk's judgment; the rule only gates it on the user's ask.
                          BACK TO RECEPTION (2026-11-13): `<route>reception</route>` + the user's question
                          — a main-chat desk asked something not its own hands it to Axl (registry
                          composite → axl; mayRoute/backToReception: never Axl, never Pythia;
                          RECEPTION_RULE closes those desks' route rule). The runner runs Axl as origin
                          'reception', whose route it follows ONCE (as an 'opening', which stops): two
                          automatic turns at most, no loop. cleanOpening unwraps <ticker> tags.
                          THIRD VERB (2026-09-25): `<show>setup id</show>` — open that item's own
                          DETAIL page. No desk (a detail view belongs to none), nothing changed, and
                          the capture drops it beside a route or an edit: one destination per turn.
                          SHOW_KINDS is `setup` ALONE, because no read an agent makes names anything
                          else openable — an idea id reaches no prompt, and a book/thesis/scan opens
                          at its desk. Taught in Axl's prompt only; the client resolves the handle
                          (entityResolve) and opens it through the ONE opener
  suggestions.service.js  follow-up CHIPS — the shared pipe for "what might I ask next". Owns the
                          `<suggest>` tag, the capture, the cleaning and the cap of 3; one line
                          (makeSuggestionCapture) wires any desk in and the client renders one
                          thing. Costs no extra latency: they ride out inside the reply already
                          streaming, not a second model call. WHAT to suggest is NOT here — that is
                          judgment and lives in each desk's prompt (a shared generator would be the
                          cross-desk unifier the house rule forbids). Axl only, so far, and never on
                          a routing turn (see APP_SPEC §2)
  conditionTree.service.js  resolve/collect/normalize condition trees
  orderPlan.service.js  protectionPlan.service.js
  price.service.js        THE candle cache for the monitors + agent tools: an in-process envelope per
                          ticker × timeframe (bounded), fetched incrementally (the tail, or one backfill)
                          through candles.provider. Freshness alone decides a refetch, and a FAILED or
                          EMPTY fetch is stamped too — a down or uncovered symbol is asked once per hour,
                          not once per read. Was a JSON file per series under data/ (unsafe, machine-local)
  news.service.js         THE ONE NEWS PIPE: FMP for a ticker (Finnhub its fallback, 2026-10-11) and for a
                          basket of tickers, Finnhub for the front page, GNews for words (one story
                          carried by two providers is kept once: newsArticle.service storyKey);
                          one in-process shelf per (category, subject), 1h (15m for headlines), fetched
                          incrementally and merged; a provider failure serves the warm shelf STALE and
                          does not re-stamp it. The shelf was a file under data/news until 2026-09-16
  timeframe.service.js  brokerSymbol.service.js
  market.service.js       THE market-hours engine (equityCloseMin, 2026-11-14: 13:00 on the rule-based early
                          closes, else 16:00) + nyseHoliday(day) (2026-12-08, the NYSE's full holidays by rule; read
                          only by Today's list — the session gates still ignore holidays): one class-aware gate (isAssetOpen), one status
                          read (getMarketStatus → open/nextOpenMs/session/phase), sessionPhase +
                          sessionStartMs, and nextCandleCloseMs(symbol, assetClass, rung, nowMs) —
                          the ONE place "when does the next `rung` candle close for this instrument"
                          is computed (session-aligned intraday, session close for `day`, first close
                          of the next session when shut), which is Talos's whole schedule. Where an
                          intraday bar STARTS is barStartMs (2026-10-21) — 09:30 ET for an equity,
                          ET midnight futures/forex, UTC midnight crypto — taken by the schedule, the
                          FMP dedupe and aggregateCandles (barBucketOf), so a 4hr bar is the same
                          09:30–13:30 bar in all three. Four
                          calendars — crypto 24/7 · forex 24/5 · CME index futures near-24/5 · US
                          equity RTH. sessionFor is the ONE classifier (explicit asset_class first,
                          symbol heuristic second). NO holidays or half-days, and no non-US exchange
  lifecycle.service.js    startLoop(name, loop) / stopLoops() / loopNames() / markDraining() —
                          the registry that makes shutdown writable: every background loop is
                          started through it and stopped in reverse, one bad stop() never strands
                          the rest. loopLeader.js is the one boolean (leader / follower) health reports
  instanceLock.service.js createInstanceLock — the background-loops LEASE (system_locks): a single
                          conditional upsert only one process can win; a duplicate-key error is the
                          "someone else holds it" signal, not a fault. onLost stands the loops down
                          so two reconcilers never coexist. See docs/architecture/single-instance.md
  httpError.util.js       (below, with the utilities)
  config.js               THE configuration surface — every env var named once, with its type,
                          default and purpose. Was 43 vars read as inline `Number(process.env.X)
                          || d` at ~70 sites. It OWNS dotenv (so no module depends on having been
                          imported after something that happened to load .env — that ordering was
                          real and it bit monitor.claude), every value is a live GETTER (tests
                          override process.env; freezing would break them), and it does NOT load
                          .env under `node --test` — the unit suite runs offline and several tests
                          depend on the database being unreachable. server.js fails fast on a
                          MISSING required value AND on a MALFORMED one (set but unparseable —
                          previously a silent fallback), and warns on .env keys nothing reads
  priceAnalytics.service.js  risk (annualised vol + ATR), correlations, price action, cycles — the
                            desks' get_risk_metrics / get_price_action / get_correlations /
                            get_cycle_analysis and Atlas's raw vols+matrix read. Arithmetic over a
                            candle series from WHICHEVER source candles.provider picks; lived in the
                            Yahoo provider until 2026-09-16 with a private FMP→Yahoo fetch that bypassed
                            the router. The pure math is priceStats.util + cycleAnalysis.service
  format.util.js  http.util.js  ttlCache.util.js  priceStats.util.js  cycleAnalysis.service.js
  mongoCache.util.js      makeMongoBackedCache({ collection, ttlMs }) → { read, write }: an in-process TTL
                          map over a Mongo collection, best-effort on both sides. FMP fundamentals and
                          Finnhub profiles ride it (each had written the pair by hand)
  httpError.util.js         httpError(status, message, extra?) — THE way to throw an error the client
                            may see (sets `expose`; errorHandler trusts nothing else). Replaced 28
                            `const err = new Error(msg); err.status = 404; throw err` blocks
  number.util.js            rounding, once: roundTo/round2/round4/round8 (NaN through), roundOrNull
                            (display: not-reported → null), roundOrZero (quantities). Replaced twelve
                            private `_round2`-style copies; import from here, never redeclare
  restingOrders.service.js  cancelRestingEntryOrders(entity, userId) — pull an entity's WORKING entry
                            orders off the broker (an `orderId` with no `positionId`). The pipe for
                            every path that stops an entity claiming its order: delete, disarm,
                            expiry. WHEN there is one to pull stays the caller's judgment
  logger.service.js       debug/info/warn/error → console + logs/backend.log (async appends;
                          switchToSyncLogging() at shutdown so the tail is not lost to process.exit).
                          Writes NO file under the test runner (_setLogSinkForTests to redirect).
                          Timestamps are toLocaleString('he')
  timeout.util.js         withTimeout(promise, ms, label) — THE one timeout guard (monitors, coverage
                          refresh, the health ping); lives here so both layers reach it
  concurrency.util.js     mapLimit(items, fn, { concurrency }) — THE one worker pool for bounding ONE
                          batch: results in INPUT order, a shared cursor so a slow item parks nobody,
                          rejections raised (no swallow mode — that judgment is the caller's). Used by
                          companyProfile.util (Finnhub fan-out); aetherBatchRead was its other user until it was archived 2026-11-09.
                          createPacer({ perMinute }) (2026-10-21) bounds STARTS per minute rather than
                          calls at once — what a provider rate limit counts. First user: dailyScreener
                          NOT klineRender's semaphore, which caps a process-wide resource across
                          unrelated callers — same shape, different mechanism
  tokenUsage.service.js     recordUsage(userId, model, usage, agent, { monitor }) books every LLM
                            call into the month document; `monitor: true` (Talos assessments) also
                            accumulates `monitorCost`, and chatSpend(doc) = totalCost − monitorCost is
                            what overCeiling compares — a user's own monitors must never degrade
                            their chat model, and are never blocked by it (they bypass the seam).
                            calcCost prices the 1-hour cache write (2×) off `usage.cache_creation`
                            and web searches per search (WEB_SEARCH_USD, `searches` counter) off
                            `usage.server_tool_use`; the provider's onUsage(usage, model) names the
                            model it billed, so a tool's own model call (the structure-vision read)
                            lands at its rate
  ohlcv.service.js          getCandles(symbol,timeframe,count) → the compact {t,o,h,l,c,v} the
                            EVALUATORS read. A relabel over priceService, not a fetcher. Was
                            providers/ohlcv.provider until 2026-08-07 — it reaches nothing
                            external, so it sat in the one layer defined by doing exactly that.
                            NB distinct from candleFetch.service below: this one is the monitor/
                            paper-fill shape, that one is the FMP-first ROUTER behind the chart
  candleFetch.service.js    fetchMarketCandles(symbol,{timeSpan,multiplier,from,to}) + toMsCandles — shared
                            FMP-first (USE_FMP_CANDLES — an opt-in flag, ON since 2026-09-27; until then it was
                            off and EVERY candle read in the app went to Massive's free tier, which blocks
                            same-day intraday and rate-limits) → Massive/Yahoo fallback (futures/index/broker
                            symbols only) → sec-to-ms pipeline. It is a local .env flag, so Render needs it set
                            separately. Massive defaults missing from/to to avoid a crash. One code path for the
                            /api/market/candles endpoint AND the chart renderer (same data the monitor sees).
                            (Named distinctly from monitorUtils.fetchCandles, the monitor's broker-candle router.)
                            + buildFormingBar: TODAY's bar, which the EOD feed publishes LATE (measured
                            2026-08-17: absent 90min into the session, present ~3.5h in) — so early in a
                            session day/week/month series still ended on the PREVIOUS day and the
                            chart painted the live price onto that CLOSED candle. Built from the quote
                            (open/dayHigh/dayLow/volume), stamped at today's ET midnight. Gated on the
                            quote's own TRADE TIME falling in a later period than the last bar, so a
                            weekend (quote still reads Friday) and a feed that already carries today both
                            fabricate nothing. day/week/month at multiplier 1 only — intraday feeds carry
                            their own forming bar, an aggregate's groups would be shifted by an extra one.
  chartImgCache.service.js  cachedChart(symbol,timeframe,studies) → { png, source } — 60s shared chart-PNG
                            cache; cachedChartImage() is the png-only view (monitor evaluators, price-
                            structure tools). FALLBACK-FIRST: own KLineCharts render first (OWN_CHART_RENDER,
                            default on), chart-img (TradingView) on any error/timeout. `source`
                            (CHART_SOURCE.OWN | CHART_IMG) lets get_chart label the image honestly to the LLM.
  chartRender/
    klineRender.provider.js   renderChartImage(symbol,timeframe,studies) → base64 PNG via headless
                              Chromium (Playwright). Warm single browser + serialised render chain +
                              closeRenderer() shutdown hook. Registers custom VWAP/ATR in-page (not
                              klinecharts built-ins); paneId 'candle_pane' for overlays.
    studyTranslate.js         studiesToIndicators/translateStudy — _buildStudies TradingView study
                              objects → klinecharts indicator descriptors (overlay vs own-pane split).
    tools/webSearchCompat.tools.js  web_search FOR A NON-ANTHROPIC MODEL OFF OPENROUTER (2026-09-29; on
                              OpenRouter since 2026-10-11 the model gets OpenRouter's own `openrouter:web_search`
                              server tool instead — real web search, native on Luna; OPENROUTER_WEB_SEARCH=gnews
                              restores this). On Anthropic
                              it is a SERVER tool the vendor runs; the compat translation used to
                              drop it and send OpenRouter's `web` plugin instead — which augments
                              the prompt silently and cannot be CALLED, so every desk prompt named
                              a tool the model could not see (seen live on Luna: "web search tool
                              isn't available"). Now substituted in toOpenAITools as a real
                              function tool, backed by GNews, with the handler injected by the
                              compat loop because no desk toolset has ever carried one. News, not
                              the whole web — which is what the desks ask this tool for — and the
                              description says so.
    positionSize.util.js      THE FIVE SIZING UNITS, resolved to one quantity (2026-09-28). PURE.
                              SIZE_UNITS risk_cash · risk_pct · size_cash · size_pct · shares;
                              riskPerUnit(entry, stop, multiplier) is the contract-aware distance.
                              REFUSES rather than guesses: a percentage with no visible balance, a
                              risk budget against a stop equal to the entry, a budget smaller than
                              one unit (which floor() would hand back as a silent zero).
    mentorSummary.util.js     WHAT IT PAYS AND WHAT IT COSTS. summarizeTrade (rr + gain/loss in cash
                              and % of account), summarizeBatch (the multi-name risk line),
                              applySizing (resolves the user's unit PER SCENARIO — two ways in have
                              different stops, so the same risk budget is a different size), and
                              expectedGain, which prices the whole position to the NEAREST target
                              when the ladder does not cover it rather than inventing a split.
                              sizePlan lays the size onto every leg (ONE implementation for the
                              size_position tool and the post-turn re-derivation); cashFit says
                              whether the position fits the deployable cash (a remark, never a cap).
    mentorMode.service.js     MENTOR'S MODE — ONE WAY since 2026-11-12 (argus-rework.md §2.3): resolveMode gives
                              `thesis` (source ledger / seed / one) — except a SAVED setup on its own older lens opened
                              for an edit (`editing`), which keeps it (`user`, the whole kit; no restore loop). The Haiku
                              setup read is DELETED; `switch_lens` is no longer read. History: two modes 2026-11-01
                              (docs/design/mentor-modes.md). kitFor drops THESIS_DROPPED (the
                              pattern + indicator tools) and moves the tools-cache breakpoint.
    mentorBuild.util.js       THE BUILD LEDGER — Mentor's flow as server state (2026-09-28,
                              docs/design/mentor-flow-intent.md). PURE: no clock, no I/O, nothing
                              mutated. STAGES opening(direction·horizon·lens) → spans → entries →
                              sizing → summary, the middle two waivable. claim/settle/unsettle +
                              stageOf/firstUnsettled; unsettle CASCADES to every stage below.
                              normalizeBuild is the door (it comes back through the client on the
                              draft, so it is untrusted); sanitizeBuildOps reads the <build> tag by
                              type and drops rather than coerces; applyBuildOps runs one turn as
                              unsettle → delegate/waiver → derived claims → explicit claims → picks →
                              size → settleInOrder; settledConflicts is "the ledger owns the flow,
                              the draft owns the content".
                              A CLAIM IS NOT A SETTLEMENT: only the user's answer settles — and each
                              stage says what its answer IS (STAGES `settles`, 2026-10-01): confirm
                              (a yes; a handed-back gate settles on Mentor's pick, delegationPicks),
                              answer (sizing: the user's number, HELD until its turn — heldAnswers),
                              shown (summary: settles when the figures exist). resolveEntryTrades
                              re-keys entries the model filed under a scenario id (s1 → t1).
                              reopenForRedraw (2026-11-03): a setup Talos says ran away or broke
                              reopens at entries, the user's size held again — mentor.desk
                              redrawOf / mentorStateFromEntity call it on the reopen.
    NB: setup.ladder.js owns the RUNG VOCABULARY (TF_RUNGS, isFetchableRung, rungMinutes) and the
        DEFAULT pace — ladderFor(horizon, marketCap, premise) → the rungs a setup is read on when
        nobody named any, as a contiguous band that always widens to reach the premise. Coarser as
        the cap falls (a 15min candle on a $2T name is structure; on a $200M name it is two prints
        and a spread) and as the horizon lengthens. rungsBetween is also what a spoken range means —
        "15min to 1hr" is three rungs, not two. The dependency runs ONE way: setup.schema consumes
        rung facts and re-exports them, the ladder never imports back.
    NB: setup.taxonomy.js owns the AUTHORING TAXONOMY (2026-09-26, docs/design/mentor-challenge.md):
        ENTRY_ARCHETYPES (8 ways in) · STOP_ANCHORS / TARGET_ANCHORS (what a price is measured FROM,
        and they do NOT mix — `measured_move` on a stop is dropped) · SIBLINGS + siblingOf (which way
        in continues which, for the runaway redraw; three have none). normalizeTaxon is the ONE
        matcher all three fields go through, so the tolerance cannot differ between them. Vocabulary
        only, no behaviour but siblingOf. The prose mirror is in Mentor's prompt and
        mentorChallenge.test.js holds the two in step IN BOTH DIRECTIONS — a word the prompt teaches
        that the code lacks is filed every turn and lands nowhere.
    NB: flipTest.service.js — the BLINDED direction red-team. flip_test takes only what identifies
        the question (ticker, rung, horizon, direction); the SERVER assembles the evidence from the
        desk's own readers (smcReadText on the named rung AND always the daily, + the indicator and
        quote handlers), so the desk cannot feed its own audit. Runs through deepThink with its own
        `system` (the sidecar gained that param here — shared pipe, caller's judgment), ONE per turn,
        booked `flip:mentor`. Verdict stands | two_sided | reversed, parsed off a `VERDICT:` line and
        null when unreadable. `challenges[]` on the setup is written by chatStream from that parse and
        NEVER by the model — provenance authored by the party it vouches for is worth less than none.
    NB: computeRR in services/setup.schema.js (PESSIMISTIC r:r — worst entry, furthest stop,
        NEAREST target) is mirrored by the FE cmps/TradeIdeas/orderRisk.util.js, which is what the
        OrderConfirmDialog shows at approval. Keep the convention in sync.
    NB: the FRONTEND popup chart mirrors this — botmarket-frontend cmps/TradeIdeas/chartOverlay.js
    (textToIndicators = FE port of _buildStudies+studyTranslate) + cmps/PriceChart/PriceChart.jsx
    (VWAP/ATR registerIndicator templates + tradeLevel overlay). Keep the ported logic in sync.
  marketBrief.service.js    THE market brief — one broadcast of what the world is doing, shared by
                            EVERY user (no userId anywhere; that is load-bearing, not an optimization).
                            Data assembled in code — tape board (indices/rates/commodities/FX via the
                            Yahoo-fallback quote path, so ^GSPC / EURUSD=X / GC=F all price), macro
                            snapshot, and a 7d calendar filtered to Fed rows + MAJOR_EARNINGS only —
                            then ONE model turn with web_search for the narrative. Cached 45min
                            (MARKET_BRIEF_TTL_MS) + single-flight: the morning fan-out costs one run,
                            not one per user. Two consumers: Axl's tool and Axl's brief turn (axl.desk briefTurn)
  marketBrief.tools.js      get_market_brief — UNBOUND (no userId, so the brief cannot be made
                            personal). Axl RELAYS the brief; it does not write market commentary.
                            Axl also carries web_search (2026-11-06) for global markets and geopolitics
                            the brief and get_news do not cover; same rules: not joined to the book, no advice
  analysis.tools.js         start_analysis — Axl's, bound to the user AND the session (where the first read lands; not offered
                            without one): the user's yes to the offer → analysis.service.startAnalysis (2026-12-07).
  news.tools.js             get_news — UNBOUND; `companies` (a ticker), `headlines` (the front page) or `topic`
                            (free text; anything unrecognised falls back to it). Every fetch through
                            news.service (one news pipe); formatNewsDigest — ≤12 dated, sourced headlines,
                            newest first, mojibake repaired, peer tags on a ticker read, an explicit "nothing
                            found" instead of an empty string. Axl, Mentor, Argus (scanner desk) and Pythia
                            each carry it with their own description. capPerSymbol — ≤3 per ticker in a basket
  industryViews.tools.js    get_industry_views (Axl + Atlas, replaced get_sector_view 2026-10-05) — UNBOUND;
                            the caller passes `symbols` (the industry each is in + the house's three
                            answers, through industryView.viewsForSymbols) or a GICS `sector`. Reads say
                            DESCRIPTIONS, not forecasts; a pending industry has no house answer
  houseIndustries.tools.js  get_house_industries (ATLAS; Argus's until 2026-11-11 — his words archived in
                            archive/services/tools/houseIndustries.argus.js) — `book` → the house's industries for it
                            (first 20 in full), `industry` → its largest companies: the candidate sleeves of a book
  echo.tools.js             (DELETED 2026-11-30 with Echo — Roy: "we don't need echo and event driven"; git history has it)
  stockProfile.tools.js     get_levels_for (MENTOR, 2026-11-21, proteus-v2.md §3 / P3) — UNBOUND: { ticker, ratio,
                            horizon, side } → stockProfile.levelsFor → levelsBrief. The user's reward : risk on THIS
                            stock: the stop at its noise, the target ratio × the stop, prices from the last close, the
                            pair's record (target first, time, never resolved). Says what a ratio costs, never refuses
                            one. Replaced get_behaviour_profile / check_elliott_count (behaviourProfile.tools,
                            elliott.tools — deleted with the old engine 2026-11-21)
  horizonList.tools.js      get_horizon_list (ARGUS, 2026-11-11, argus-rework.md §3.1) — UNBOUND, read-only: the house's
                            list for a horizon, the only names he may pick from. intraday / day → today's latest DAY
                            BOARD (hotlist.day, todayBoards; before the first, when the next runs); short term swing →
                            This week (formatHotlist — Axl's text, one formatter); swing / long term → houseBook's
                            Buys on the list (Prometheus's target + the timing read). onNames(names) feeds the pick
                            gate; houseListNames = every list's names today (the gate's second look)
  watchlist.service.js      listWatchedItems — "what am I watching?" across EVERY list the Floor
                            shows, in ONE read (setups · books · coverage · the off-hours
                            QUEUE · and, for an admin, the research
                            queue — ADMIN_KINDS, dropped before the read for a trader so the list is
                            absent, not refused). SCOPED to the workspace the user is standing in:
                            WORKSPACE_SCOPED_KINDS (setup · portfolio · queued) bind to an account and
                            belong to one book — a queued row carries the mode of the entity it is
                            about, resolved at read; research binds to none. COMPOSES the owning
                            services rather than querying Mongo, and settles them independently: one
                            read failing is REPORTED in `unavailable`, never reported as zero.
                            Returns structured rows only — see entity/toWatchRow.js for the projectors
  userData.tools.js         the ADAPTER over it (+ performance / upcomingEvents): rows → the compact
                            text a model reads. Every watch line leads with `[kind:id]`, and that id
                            is load-bearing: it is the handle Axl quotes back in `<edit>` to reopen
                            that exact item. Formatting is judgment, the read is a pipe, and the pipe
                            is shared — a future card or route renders the same fields
  eventRisk.service.js      buildEventRisk({asset,assetClass}) — scheduled catalysts FROZEN onto an
                            entity at build: earnings (Finnhub, equities) + Fed/macro (FRED),
                            low-impact dropped, 10d horizon. Never throws. A monitor reads it to hold
                            off entering into an unresolved binary
  tradeCapture.service.js   append-only `trades` history (captureOpen / captureOpenBare / captureClose)
  sleeveSource.service.js   the autonomous Atlas → screen → house analyst → Atlas hop (since 2026-12-05,
                            prometheus-company-layer.md §11 step 3). One <screen_request> = one sleeve: FMP screen under the
                            school's pond (SCHOOL_SCREEN) → drop the names he has a live trade on (liveSymbols) → each name into
                            HIS queue (layer.queueName, the sleeve as context; his runs are the house's spend) → settleSleeves (from
                            his tick's settle, beside the trader's reads) reads queueState: done after the ask → covered, failed →
                            failed, no row → unresolved → an Atlas card `sleeve_sourced`. Pending sleeves are in-process memory.
                            HOUSE FIRST (houseFirst): Pythia's long-term industries in the sector lead, up to SLEEVE_HOUSE_MAX (6)
                            of SLEEVE_HITS (argus-on-pythia.md §3.5). sleevesOut(sessionId): a session's sleeves being sourced or
                            pending — a build waits on them.
  lastPrice.service.js      fetchLastPrice(symbol): THE last-price read — quote first, a 1-minute-candle
                            fallback second, null only when both fail; a non-positive price is NO price.
                            The input to every zone gate, baseline stamp and coherence check. Lived in
                            monitoring/monitorUtils until 2026-09-16, which had two services reaching up
                            into the monitor tier for it
  exitOrders.util.js        buildExitOrder (applies +basisOffset → broker price space) / exitOrderRecord /
                            closeSide / orderSymbol — the closing-order shape three api services and two
                            monitors share. Was monitoring/, importing api/broker to serve api/
  mentorPicks.service.js    MENTOR PICKS THE NAME (forecast-view.md §6 1, 2026-11-28 — Argus dropped): the build card's
                            "Find one for me" (desks/candidates.js) → the horizon's house list read in code
                            (horizonList), the network's line under each name, one call on the house chat model, only
                            listed names kept (gatePicks), ≤ 3. In chat Mentor reads get_horizon_list himself.
  mentorReads.service.js    MENTOR'S READS — since 2026-12-05 (prometheus-company-layer.md §11) his live TRADE only: readFor
                            → ready (the build's horizon via prometheus/asCoverage) · waiting (his queue, with names ahead) · failed ·
                            missing · unknown; requestRead puts a missing name in HIS queue (layer.queueName, the session + horizon on the
                            row); settlePending (serialized, from his tick's settle) hands a landed read to the runner's readSettled;
                            readPending = the Generate gate; resumePending at boot (waitingSessions). The research queue is not used.
  houseArtifact.repo.js     The write pipe under the two HOUSE ARTIFACTS (coverage, industry_view) — a standing
                            view with no owner, kept as a publication log. revise(id, $set, revision)
                            prepends the revision and sets the patched fields atomically; a $set carrying
                            `revisions` is refused. recordMonitorState = the monitor's quiet bookkeeping,
                            no revision. The schema, the gates and what counts as a revision stay in each
                            service; injectable getDb so the update's shape is testable
  industryReview.service.js A headless Pythia review of ONE sub-industry (the desk with userId null):
                            publishes the <industry_view> it gets, or records a pass / a refused answer
                            on the trail. Never throws — the caller is a monitor tick
  industryAssessmentRun.service.js  "Assess now" (admin) and the weekly run's: one headless Pythia assessment
                            (or theme, or a proposal run), run AS an admin so the spend is booked; returns
                            cost_usd (ledger after − before, desk + sidecar). One run per subject (409).
                            A weekly run passes the scan's reasons as `trigger` — to the turn and the doc
  houseScan.candidates.js   The candidate list (code): an industry's companies above a liquidity floor with returns vs
                            the industry, beta to its basket, $ volume, ROIC/growth (long term), Street EPS growth,
                            insiders, next report; named first, then the book's order, cut to 40.
  houseScan.argus.js        (DELETED 2026-11-28 with Argus — docs/design/forecast-view.md §7; git history has it)
  houseLabel.service.js     (DELETED 2026-11-28 with Argus — docs/design/forecast-view.md §7; git history has it)
  bookPicks.service.js      WHICH COMPANIES A BOOK MAY HOLD (atlas-on-network.md §6b; Roy 2026-12-08): pickRole → fund |
                            pick (the house rates it BUY now — nowVerdict, the nearest open horizon) | diversifier (a
                            mega cap, MEGA_CAP $200B+, not rated SELL) | other (no profile); else refused. checkPicks in
                            _sizePlan: a NEW name refused is a blocking check; a held name is never refused. A
                            review's add_item: _checkReviewAdds → update.checks.blocking, Accept refuses
                            (picks_refused). Unreadable (trades, or fmp getProfileFacts throws) = refused unchecked.
  industryLimits.service.js The house's industry CAP on a book (step 7), one mechanism for construction (_sizePlan)
                            and every add: no sub-industry above a third (water-filled, the rest cash). The hype
                            brake and the AVOID OK (Pythia's verdicts) were deleted 2026-12-02 (atlas-on-network.md
                            step 10). capFor: a
                            single_industry mandate lifts the cap only for a book 80%+ in one sub-industry.
                            limitAddByRatio = an edit-mode add; a review's add_item / add_to_item go through
                            portfolioRebalance._industryLimitsForAdd / _industryLimitsForScaleIn
  networkTriggers.service.js THEMIS'S NETWORK TRIGGERS (atlas-on-network.md §9 M1–M4, P4; step 9), pure: networkSnapshot
                            (the calls on a book's window — sleeves, names, market, flags on the market / a held sector,
                            tagged preferences — kept on lastFingerprint.network), networkTriggers (then vs now, by part;
                            unlabelled = tactical; severity 'note' = said at the review, never rings — `ringing`),
                            absorbNew (holdings the baseline does not know join it), coreYearly (every January),
                            sectorRow. A dismissed review moves the clock only (completeReview outcome). Read in portfolioChat.networkRead (networkView
                            .basketsAndMarket + networkViews + readNetworkFlags) from computeReviewSignals + captureFingerprint
  liveRisk.service.js       LIVE RISK of a book (atlas-on-network.md §8, step 8; Roy 2026-12-02). R1 stepTrack (a return
                            index stepped on each holding's OWN price move, weighted by value — a tranche, a sale or a stop
                            is never a gain or a loss; an unread holding sits out; prices + high-water mark on `risk.track`) +
                            fallTriggers (⅔ of the mandate's limit → say it; the limit → de-risk, tactical first; stable
                            labels for the ratchet). R2 stopFor: a TACTICAL holding's stop = the house's quarterly-scale
                            stop (levelsFor 'long term'), √2 on a far window, fixed at entry — _sizePlan sets stop_price,
                            the core none. R3 weekly (`risk.weeklyAt`, own 30s budget): runChecks on liveRows, industryOver,
                            the theme cap (allocationChecks.themeOver), coreBand 5/25 (skipped on a book with unmarked holdings) →
                            weeklyTriggers, kept on `risk.weekly` and said on every read until the next run. Wired in
                            portfolioChat.computeReviewSignals (_liveRisk); "down 8pt since the last look" removed
  entrySchedule.service.js  ENTRY IN TRANCHES (atlas-on-network.md §7 6d, step 7; Roy 2026-12-02), pure: TRANCHE_PLANS by
                            horizon (at once / halves 30d / thirds 30-60d / thirds 45-90d), Atlas's own schedule when well
                            formed (ownTranches), planSchedule (every holding its share; the first tranche takes the rest),
                            bookSchedule (kept on the book's record as `entrySchedule`, tranche `state` planned → rung →
                            done | waiting), dueTranche, trancheChanges (→ add_to_item on the live holdings). _sizePlan
                            puts plan.schedule + its line; createBook saves each holding at its first tranche;
                            portfolioCommit.tranche (POST /portfolio/:id/tranche {n, action: confirm|wait}) places a due
                            one through applyRebalance, claimed atomically (portfolioChat.moveTranche); the record keeps
                            placed / queued / failed / skipped. Themis rings only planned|waiting, claimed the same way
                            (never from its stale read). An add re-places a holding's broker exits at its new size
                            (portfolioRebalance._rearmExitsAfterAdd); applyRebalance returns its results named
  allocationChecks.service.js A BOOK'S ALLOCATION CHECKS by code (atlas-on-network.md §10 step 6), run in _sizePlan on every
                            <portfolio_plan> → plan.checks. HARD (the go step refuses — runner GO `checks` — and carries the
                            build back): every holding's part (core / tactical), the parts vs bookSplit within 5pt, no
                            holding under 2% of the book, the 2020 / 2022 falls REPLAYED on each holding's own prices (our
                            weekly beta vs SPY when it did not trade then, else the market) vs the mandate's drawdown. Cash
                            (the plan's cashShare + what the industry cap left) sits OUTSIDE the split and does not fall.
                            The hard limits are held at every save too (portfolio.actions generate / update: limits_broken). STATED under the plan: one story behind ≥2 tactical sleeves past a third of
                            the tactical part, a crisis flag. Stamps idea.book {part, sleeve, story, call_at_entry} — kept
                            on the idea doc (tradeIdeas bookOfIdea), the review's ratchet input. Never throws.
  bookSplit.service.js      THE BOOK'S SPLIT (step 3): core vs the network-led tactical part from the mandate's horizon
                            (under_1y / 1_3y / 3_10y / 10y_plus), scaled by the network's record (networkRecord, kept 6h,
                            warmed at listen: untested 1.0, failing 0.5); the window near / far. splitFor(mandate).
  longRunReturns.service.js THE HOUSE'S LONG-RUN EXPECTED RETURNS (step 2), Atlas's get_long_run_returns: cash / Treasuries /
                            TIPS / IG / HY from FRED yields (less expected losses); US large caps by building blocks — the
                            house's cash yield (aether market_yields 'house_yields') + real growth + the 10-year breakeven
                            + half the way back to Shiller's median CAPE (aether market_valuation 'shiller'); kept 6h (10 min
                            when something was not read). CORE_ETFS: the ETF per asset class — exempt (with a sleeve's sector / theme ETF)
                            from the coverage rule.
  dailyScreener.service.js  the overnight STATS pass (daily-names.md §6) — kept when the Hotlist was deleted (2026-11-29):
                            the house's lists price from daily_screener_stats and the timing read charts from it.
                            once per trading day (dueSessionDay: after 18:00 ET, or before the next open
                            to catch up), the liquid universe (fmp screenUniverseRaw, one read), SPY and
                            each name's daily bars PACED at DAILY_SCREENER_RPM, the next earnings date →
                            one small doc per symbol in `daily_screener_stats` (no bars: the M0 cap) and a
                            run in `daily_screener_runs` (breadth, SPY, counts). A 429 ENDS the run as
                            partial — never retried through the quota live pricing shares. Opt-in
                            DAILY_SCREENER. The arithmetic is dailyScreener.stats.js (pure): the §2.1
                            gates, RS vs SPY matched by session, the overhead levels, NR7 / inside day,
                            the trough cycle
  hotlist.week.js           (DELETED 2026-11-29 with the Hotlist — Roy: "all we need from there now is coverages, and event driven"; git history has it)
  hotlist.boards.js         (DELETED 2026-11-29 with the Hotlist — Roy: "all we need from there now is coverages, and event driven"; git history has it)
  hotlist.day.js            (DELETED 2026-11-29 with the Hotlist — Roy: "all we need from there now is coverages, and event driven"; git history has it)
  (the day CHECKPOINT pass with grades and the day replay stay ARCHIVED — see archive/README.md)
  hotlist.columns.js        (DELETED 2026-11-29 with the Hotlist — Roy: "all we need from there now is coverages, and event driven"; git history has it)
  (the checkpoint's news labeller was ARCHIVED 2026-10-25 with it — archive/README.md)
  hotlist.outcomes.js       (DELETED 2026-11-29 with the Hotlist — Roy: "all we need from there now is coverages, and event driven"; git history has it)
  hotlist.argus.js          (DELETED 2026-11-28 with Argus — docs/design/forecast-view.md §7; git history has it)
  hotlistResearch.service.js (DELETED 2026-11-29 with the Hotlist — Roy: "all we need from there now is coverages, and event driven"; git history has it)
                            2026-10-25) EVERY name — `context.rule`, no Argus (on an older 09:20 board, Argus's
                            picks) → research queue (source `hotlist`) → Prometheus's catalyst reads, inside a
                            DAILY cap (HOTLIST_RESEARCH_MAX_NAMES / _MAX_USD), on the screener's monitor tick;
                            the budget pipe is houseResearch.researchQueued / resumeQueued (shared). A day's rows
                            are keyed by `context.day`; earlier days' waiting rows expire; the board is stamped
                            `research_queued_at` on hand-off (the tick catches up an unstamped one). requestRead —
                            a USER's "Catalyst read" on a This week row (POST /api/hotlist/reads), outside the
                            house $, HOTLIST_MANUAL_READS a day
  catalystRead.service.js   (DELETED 2026-11-29 with the Hotlist — Roy: "all we need from there now is coverages, and event driven"; git history has it)
  ratingBands.js            THE HOUSE'S RATING BANDS (2026-10-28): a rating is the band of the target's implied return
                            against SPY's over its horizon (8% a year). Since 2026-11-21 the margin is 0.25σ of the
                            stock's own σ over the horizon (strong at 0.5σ; stockProfile.horizonSigma, the flat 8% a year
                            without one) and LOW conviction caps a strong rating. (Its old callers — coverage.service's save,
                            the monitor's daily re-rate, coverage.assess — were deleted 2026-12-05, §11.)
  analysis.service.js       OUR ANALYSIS DEPARTMENT (axl-analysis-offer.md, 2026-12-07): the user's yes to Axl's offer.
                            startAnalysis checks at once (a ticker the house can read, liquid; one at a time a session),
                            raises the pulse (session.setWaiting `analysis`, drawn under the prompt box; no build, no mode),
                            runs in the background — a company → prometheus/layer.askCompany; a theme → themes.addUserTheme
                            (uncapped, forced live) — and posts ONE summary as Axl's message, written by the network's model
                            in plain words and checked by code (plainWords.howWord: never how; twice slipped → code's own).
  plainWords.js             THE HOUSE'S WORK IN A USER'S WORDS (2026-12-07), pure: howWord (the machinery a user must never
                            read), stripHandles (N12 / pq_x), likelihood (a chance in words), departmentWords (forecast /
                            network / scenario → the department's), plainTrade. Shared by companyView (the user's view) and
                            analysis.service.
  llmStructured.js          ONE STRUCTURED CALL, ANY MODEL (2026-12-07, the network on Luna on dev): callStructured routes by
                            the model (a registry candidate on OpenRouter → openaiCompat.callOpenAICompatStructured; a Claude
                            model, listed or not → anthropic.callAnthropicStructured); callWebSearch routes the
                            same way (Anthropic's search, or openaiCompat.callOpenAICompatWebSearch: OpenRouter's, on Exa). Every situation module's `call`
  assets/stock.js           THE STOCK, the first ASSET DESCRIPTOR (one-source.md §4, step 9), pure, no imports: CLASS, idOf,
                            keyOf (`stock:AVGO`), partKey (`pro:AVGO`) / idOfPart, EVENTS (the report's answers, the event
                            kinds), PLACE (GICS basket), BENCHMARK (SPY), RUNS (network, prometheus, proteus, trading).
                            prometheus/questions, prometheus/model EVENT_KINDS, companyEarnings
                            EPS_KEYS, prometheus/grading's benchmark and events.js's parts read it
  assets/index.js           THE ASSET REGISTRY: assetOf(cls = 'stock'), assetClasses, instrumentOfPart(part) → { cls, id };
                            a new class is a descriptor registered here (future-projects.md §6)
  prometheus/asCoverage.js  HIS TRADE WHERE COVERAGE WAS READ (§9.6, §11), pure: the Book (houseBook, bookSeed), bookTiming,
                            Mentor's reads and the readers of "covered" read his live trades through it — bookOfHorizon (ends within
                            SWING_MONTHS 6.5 → swing, else long term), horizonOn (a book's first non-HOLD), coverageOfHorizon /
                            tradeCoverages / coverageOfTrade (coverage-shaped docs, the MAIN horizon = the first non-HOLD); atlasCoverage
                            (Atlas's get_coverage row: conviction.score = the odds of his UP scenarios, gap vs input.street, no schools).
  prometheus/positions.js   POSITIONS ON HIS TRADES (§11 step 4): captureResearchBasis (a fill's research_basis = his main
                            horizon { source 'prometheus', tradeId, coveragePt, band, ends_on, at }; an uncovered name queued to him),
                            reviewRows/reviewRow (portfolioChat → computeReviewTriggers: sell · edge_gone (a BUY at the stamp, HOLD now) ·
                            ended; a steady HOLD quiet; the stamped horizon read by its day), isCompanyToCover (stock-shaped, not a fund — a fill and the seed).
  prometheus/split.js       HIS TRADES THROUGH A SPLIT (§11 step 5): splitTrade (a new trade state, trigger 'split', model
                            code, every per-share number ÷ the ratio, split_through once), restateHisTrades (from splitSweep: restate, mark his
                            earlier states `splits`, queue a re-model; a forward metric moves only on a P/E), splitFactor (the grades' PT ÷ the
                            splits since). houseBook.restateMarksForSplit restates the Book's set-day closes (each process's db).
  prometheus/diff.js        THE STATE DIFF (§7.1; step 7), pure: diffState (the state now vs a trade's `input` → light (odds on
                            his paths) / material (a path or a calendar event that could move a target ¼σ, or his
                            scenarios name it) / minor; a path's weight = BUCKET_PCT[effect] × odds), restsOn, diffText
  prometheus/handles.js     HIS NAMES FOR THE NETWORK'S QUESTIONS (2026-12-04, "fix but not plaster"), pure: makeHandles
                            → of(id) N1, N2 … / id(handle) / speak(text). One map a run: the state, a neighbour's state,
                            find_question and write_question's `under` name questions by it; run.translateDraft maps
                            back; a refusal is said in it. He never copies a node id (PWR, ASTS garbled one)
  prometheus/grading.js     HIS GRADES (§8; step 8): gradeHorizon (at its end vs SPY in the verdict's way, PT at the end /
                            touched), questionRows (his graded rows of the one question table, on `p` and `p_raw` → grades.nodeScores),
                            horizonSummary, entryDay, GIVE_UP_DAYS; gradePass (daily from layer's
                            tick: rows `prometheus|…` of the one call table grades.CALLS, code repricings not graded, then
                            refitCalibration — fitted from his rows of situation_forecasts);
                            gradesCard → GET /api/situation/prometheus/grades (admin)
  prometheus/layer.js       THE COMPANY LAYER (§9.6; step 6; on wherever SITUATION_NETWORK + SITUATION_COMPANY run, not a reader;
                            his tick's settle settles Mentor's reads then Atlas's sleeves): queueFeed (once a day from his tick:
                            the NEW network's companies that pass ITS GATE — network/policy.js, the .env NETWORK_COMPANY_GATE —
                            the strongest parent call first (planNames), into `situation_prometheus_queue`; one queued row a
                            name, unique index), drainQueue (a few runs a tick, each row CLAIMED, strongest first, a day's $ ceiling,
                            MAX_TRIES, tried_at for the failure hold), askCompany (the Forecast mode: under the same ceiling,
                            its spend on a queue row, the name's queued row done by it; a name MODELLED in 7 days answers),
                            queueName (Mentor's read of a name with no trade, its build session on the row — Axl's company
                            view OFFERS the forecast instead, §10), queueState / waitingSessions, prometheusTick (the runs +
                            the day's revisePass + gradePass; on a READER it only settles the trader's waiting reads) — on
                            the network monitor's own loop. PROMETHEUS_DAILY_USD the day's ceiling; "0" (writesOff): NOTHING
                            of his written — no run, no light update, no grade, no queue row (Roy, 2026-12-04).
                            scripts/rename-prometheus-collections.mjs moved the old `prometheus_*` names
  prometheus/revision.js    WHEN HE LOOKS AGAIN (§7.2; step 7): triggersFor (in order: question_resolved — the new network's
                            answers, company.networkNodes — company_event, analyst_action, call_flipped (up/down, old win/lose
                            read as the same sides), paths, calendar, target, adverse move, horizon end, max age), changesText,
                            lightRevision (odds_moved, model `code`), revisePass (one full re-model a name a day, MAX_FULL /
                            MAX_USD). The old register's wakes (his EPS, story and follow-ups) went with the old network
  prometheus/run.js         ONE RUN (§2–§6; step 5): runTrade(symbol, { trigger, context, changes }) on Luna — state (its nodes
                            the book), his tools, the hand-in completed dry → his questions committed once into the new network
                            → completed on the network's ids → saved (stale ends it); one run a name at a time; every event
                            he names needs its question (eventRefusal). Prompt: prompts/prometheus_trade.md
  prometheus/view.js        HIS TRADE AS USERS SEE IT: tradeView (forecast.companyStory's `trade`), tradeText (Axl's
                            get_company_view, the Forecast mode) — no question ids
                            chances(scenarios) → { rise, fall } (the page's opening lines; pricing's odds rule); tradeOdds
  prometheus/model.js       THE TRADE's record (prometheus-company-layer.md §4, §6; 2026-12-04), pure. One-source step 4:
                            checkEvents — the company's known events in his hand-in (`events`: what, kind EVENT_KINDS, on |
                            by, question; none only with `searched`), kept on the trade; run.eventRefusal refuses an event
                            whose question is not live or his; tools.get_events lists the last 90 days' 8-Ks by item.
                            checkDraft (his
                            draft — 1–4 dated horizons, each 2–8 scenarios with answers + odds summing to 1, a path up
                            and down, or quiet), checkTrade (stored: priced scenarios, PT inside its σ band, verdict =
                            the band's side, has_trade, trigger + prev, the input snapshot the state diff reads)
  prometheus/worlds.js      PRICED ON THE WORLDS (prometheus-world-pricing.md, 2026-12-14), pure: he writes what each ANSWER does
                            to the value (checkEffects: eps % / multiple points, adds or sets; both sides), code draws the
                            network's worlds (planFor → network/score.js drawPlanOf + drawWorld, the same draw as the score: only
                            the questions his effects reach, their parents, their links' sources; his pending ones on their own
                            odds), applies the effects of answers decided by each horizon's end (applyEffects), prices every
                            world, and sums them as up to five paths (summary: large down … large up in ±SIGMA_MARGIN×σ margins,
                            each with its share, mean price and commonest answers). pricing.worldsFor / repriceWorlds call it.
  prometheus/pricing.js     THE PRICE TARGET (§5; step 3): priceScenario (his multiple / forward metric, TODAY'S for what
                            he leaves out — the Street's NTM, the multiple paid today; a bare flat one = today's price;
                            valuation.engine's arithmetic), completeTrade (his draft → a stored trade: answers' odds read,
                            PT = Σ odds × price, σ band, verdict by ratingBand on the horizon's own `months`),
                            movedOdds + lightUpdate (§7: scenario odds × joint now / then, flat takes the rest, stickyBand),
                            valuationBase (the I/O: NTM forward metrics + the equity bridge)
                            GUARDS (2026-12-08): evLeverage / LEVER_MAX — no EV method on a name whose debt dwarfs its equity (ABR);
                            againstDirection — a path up above today, down below; THE HOUSE RULE (houseSide, in horizonNumbers; absolute-odds.md
                            §6) — a BUY needs his paths up ≥ 60%, above down, and his expected return (PT / price − 1) above the S&P's
                            expected move in the window (marketWindow `exp` = (p_win − p_lose) × TYPICAL_MOVE √(2/π) × SPY's σ over it;
                            near to 6 months, else far; `market` = state.network.market, `sigma` SPY's — Roy 2026-12-09, price not odds);
                            a SELL the mirror; no S&P read or no SPY σ → HOLD;
                            the σ band only says strong; ruleRevision(trade, now, { market, price }) = the rule on a stored trade, both ways
                            (trigger `rule_changed`, a code version; scripts/apply-odds-rule.mjs [--apply] for the live ones)
  prometheus/questions.js   HIS QUESTIONS (§3, §6) — on the NEW network since 2026-12-13: checkQuestion (the network's shape:
                            dated, sourced, measure or event, 2–4 answers with his odds, moves / size / starts / lasts, an
                            as-today answer; never a price), questionBook (the run's pending `pq<n>` + the network's nodes,
                            oddsOf; absorb after a commit, pq numbers never reused), recordOf, commitQuestions (question records
                            on his company's entity in the network's latest week, by_writer prometheus, his odds as the first
                            odds record; the network prices them again each week). No EPS question, follow-up rule or calibration
  prometheus/tools.js       HIS TOOLS (§2; step 4): RUN_TOOL_SPECS (kept, his compute_valuation, read_filing, get_company_
                            news, get_events, read_company_state, find_question (over the new network's open questions,
                            company.openNodes), write_question, submit_trade) and makeRunHandlers(ctx); pure helpers
                            itemHeadings / passages / readText / foundText / valuationText
  prometheus/state.js       THE COMPANY'S STATE, his input (§1; step 2), code only — on the NEW network since 2026-12-13
                            (network/company.js): companyState(symbol) — the network's call by 6 and 24 months (callAt, its
                            timeline or its parent's), the answers from ABOVE (pathsAbove: its industry's and themes' own
                            answers and the influences reaching it), its own questions (ownPaths), `nodes` (every question named,
                            the run's book reads them), calendar, Street, the weekly look's facts, his past (his live trade), price,
                            σ (profileFor), the illiquid mark, `gaps`, `questions` (questionsOf: every cited question once with
                            every answer) and `input`; the S&P still from the old head (marketOf) until the indices are decided
  prometheus/store.js       `situation_trades` (the network's database rule): saveTrade (one live per name, a revision
                            claims its prev atomically or is stale), liveTrade, tradeHistory, liveTrades, liveSymbols (the covered names).
  proteus/                  THE SETUP LAYER (docs/design/proteus-setup-layer.md; built 2026-12-06): Prometheus's trade → per BUY /
                            SELL horizon THE SETUP (entry, stop, targets, when, his odds). Code builds every level; he picks.
  proteus/facts.js          PRICE BEHAVIOUR FACTS (§1, step 2), pure: per scale (short / swing / long / year) and side sideMove (the
                            move against the side from its start, `used` = ÷ the scale's noise, exceeded, noise_from_start, the
                            rebound + given back, began_before_window), volumePhases (fall / rebound / since vs the 50 sessions
                            before), atrNow, behaviourFacts, factsText
  proteus/levels.js         THE CANDIDATE LEVELS (§2, step 3), pure: candidateLevels — day + week chart (thesisStructure.
                            structureOfRows, the right way up), stops checked vs each scale's noise from the start (from the
                            rebound's high, flagged, when exceeded — §6 9), targets (chart, break, his PT, the scale's natural),
                            entries (now · a 1/1.5/2/3 limit ladder · the break), base / break scenarios with R:R; levelsText (ids)
                            · 2026-12-08: px (four decimals under $1), stopRoom (the profile's stop × σ) and awaySigma (σ over a
                            span) — the distances levelsText shows and model's checks read (proteus-setup-layer.md §8)
  proteus/model.js          2026-12-08 (§8): his reason or a refusal — stop_why (wider than the scale gives), fill_why
                            (FILL_SURE on an entry FAR_SIGMA+ away), target_why (past the trade's PT); one plan, one scenario.
                            One-source step 4: bindEvent (a reaction names its event — `event: EV…` / report: true; code sets
                            the day: a dated one's first close, one with no day `upon` its question's answer), eventDay /
                            eventDue (within his horizons — the register uses the same), every event due needs his reaction
                            (checkQuestions), its link the rule's (`required`); MAX_QUESTIONS 7. grading.uponDay grades an
                            open one on its answer's day or voids it (situation/answers.dropStored).
                            CODE'S CHECK (step 4), pure: checkSetups / checkHorizon — every BUY / SELL horizon once, ids only,
                            sides, dates inside the horizon, questions (first / reaction / calm; a report reaction's day set by
                            code: report: true → firstCloseAfter the report's hour), EV from his odds ≥ MIN_EV (+0.2R), a short's reason.
                            Since state-chain.md §11.3 his questions are the hand-in's, ONCE a name (checkQuestions; per horizon
                            refused), each hanging off the house's (checkOf: `of` H1/option → his answer, raises / lowers, small /
                            medium / large; a report reaction off the report's EPS question; flat reaction odds — spread ≤
                            FLAT_SPREAD — against a house answer ≥ HOUSE_CONFIDENT refused without `house_why`)
  proteus/network.js        HIS QUESTIONS AND THE HOUSE'S, ONE WAY (proteus-setup-layer.md §9; 2026-12-13): his questions are the
                            setup's — on its doc, never the network's. housePicture (the new network's nodes on the company, from
                            companyState: the report's question — the company's own nearest the report's day, REPORT_WINDOW_DAYS,
                            two calendars — EV1, the trade's `events` EV…, the rest the trade rests on H…) + houseText; oddsNow (his
                            odds moved by each `of` through the network's link rule, OF_SHIFT small / medium / large, from `p0` =
                            the house's chance when he drew it); sameKey + questionKey (`proteus|SYM|…`, one key across his docs)
  proteus/run.js            ONE RUN (step 4): runSetups(symbol, { trigger }) on Luna, one tool (submit_setups), no reading tools —
                            the trade, the calendar + the next report (Finnhub, its hour), facts, candidates in the opening;
                            blindSetups (the grader's yardstick, stored on the doc, never shown to him); his last setup and
                            each plan's fate in the opening (lastSetupText); HELD horizons (a filled plan open, the trade's
                            same key + side + end) carried with their filled plans, no run when all are held; `closes` —
                            an open fill on a horizon the trade changed (stamped `closed_at` on its doc by the store).
                            The house's questions in the opening (network.houseText, from the company state's nodes); his
                            questions saved on the doc with their `key` (network.questionKey) and each tie's `p0`; the doc's
                            `rests_on` = the house's questions his hang off; his last setup shows his questions then
  proteus/store.js          `situation_setups` (the network's database rule): saveSetups (one live a name, supersedes), liveSetups,
                            allLiveSetups, retireSetups; a user's ASK (flow C — a HOLD / SELL horizon the user trades
                            against the house): askSetup, liveAsks (`situation_setup_asks`, lapsing with the horizon)
  setup.fromHouse.js        THE HOUSE'S SETUP → THE USER'S (mentor-house-setups.md §3), pure but houseSetupsFor: toUserSetups
                            (a horizon or the combined plan → setup.schema payloads: limit → a resting leg, break → a close trigger,
                            `when` → a condition, the tracker's kill / ran → the validity range, alternatives → scenarios, the
                            combined plan → one setup a part linked by `group`; `house` the provenance), splitSize (equal risk),
                            houseSetupsFor (the live doc on the live trade, sized) — /api/setups/from-house
  proteus/track.js          THE PAPER TRACKER (steps 5–6), pure: trackScenario (waiting · armed · filled — a limit at it or the gap
                            open, a break on its close, now at once · died (stop / ran) · expired · closed (stop / target at the
                            real price, time) · r), trackHorizon (alternatives cancel at the first fill — cancelAlternatives),
                            weekClosed, rowsOf, closedOnly (today's bar dropped before 16:15 ET). Shared by the wakes and the grades
  proteus/layer.js          HIS WAKES (step 5): proteusTick (its own loop in situationNetwork.monitor, the company layer's gate):
                            tradeWakes every tick (setups on another trade / none; retire a trade with no BUY / SELL), barWake once a
                            day after WAKE_HOUR_UTC AND on the first tick after a restart (they live in memory; grades only
                            after the close) (due — once per doc and scenario, from the log / died / expired; nothing
                            while a fill is open; bars from the oldest horizon's close), then gradePass; one run a day per
                            name and trade, RUNS_PER_TICK, PROTEUS_DAILY_USD ("0" off), MAX_FAILS since the last good run →
                            held, the log `situation_proteus_runs`; a trade whose BUY / SELL horizons all ended retires.
                            QUESTION WAKES (§9, after the bar wakes, on plans not yet filled; the new network's nodes read once a
                            tick): questionWake — `resolved` (his question answered by code on the bars, or a house question his
                            hangs off answered) · `odds_moved` (movedEv on network.oddsNow — under MIN_EV → a wake; never after a
                            tied house question resolved, that was its own wake) · eventWake `event_unasked` (a trade event inside
                            his horizons with no reaction of his); once a doc and key (`resolved:<key>`, `ev:<h>:<s>`, `event:<q>`)
  proteus/grading.js        HIS GRADES (§6 7, step 6): resolveQuestion on the bars, baseRate (the same question replayed on the
                            stock's past — the blind base rate), gradeHorizon (his R — alternatives: first fill, together:
                            mean — vs the blind setup; a superseded doc's unfilled cancelled, trackCut; a row `proteus|…` of the
                            one call table, edge = added), gradeQuestion (`rows` of the one question table, `base` beside;
                            questionKey), summary (sides, scales, kinds apart; questions on the one scorer); gradesCard → GET
                            /api/situation/proteus/grades (admin).
                            The doc's questions graded horizon-less on the first doc that asked them (keyed by `key`), resolved by
                            code on the bars; a follow-up under his question resolved from the doc; an `upon` on the new network's
                            answer day. No calibration since 2026-12-13

  proteus/combine.js        THE COMBINED SETUP (proteus-setup-layer.md §10; Roy, 2026-12-13), pure: combineSetups — two or more
                            horizons set up on one side → one plan (key `combined`, relation `together`): a part a horizon (its best
                            scenario by EV), each its own stop, target and time exit; entries of one kind within MERGE_OF_RISK of the
                            smaller risk (or one candidate level) shared — the one that fills first, risk : reward worked out again;
                            opposite sides → `conflict`. Saved on the doc by run.js, tracked (a part's own time_exit) and graded by
                            grading.gradePass as one more horizon (R = the parts' mean: equal risk); shown by view.setupsView
  proteus/view.js           HIS SETUPS AS USERS SEE THEM: setupsView (only on the live trade; no ids / questions / EV) —
                            forecast.companyStory's `setups`, the company page's "How we would trade it" (FE HouseSetup)
  today/                    TODAY'S LIST (docs/design/today-list.md, 2026-12-08): the companies worth a user's attention
                            today, judged at the end of the chain. gather.js — every covered name with a live setup in one
                            block, top down (callNow, blockOf, blockText, marketText; gatherToday reads trades, setups, the
                            house view, daily bars). run.js — one Luna call (prompts/today.md), submit_today; model.js
                            checkPicks (only gathered names, once each, a real horizon, a plain line: no prices / % /
                            machinery); store.js `situation_today_lists` (the prefix: prod reads dev's) one doc a day; view.js todayView (readers: no how);
                            layer.js todayTick — once a trading day from 10:00 UTC once proteusPending() is 0 (by 13:00
                            anyway), on the setup layer's gate; weekends and market holidays skipped. deliver.js deliverTick — its OWN loop on
                            EVERY instance (a user lives in his instance's DB): the day's list once a user, an Axl card
                            `today_list` in the social chat + its push (postCard), skipping `preferences.todayList` false
                            (user.model listUserIdsWithout). GET /api/forecast/today (+ `seen` for this user) · POST /today/seen
                            (user.model todaySeenOf / markTodaySeen: `users.today_seen`, the last list date opened — on
                            the account, so every device stops pulsing). The tick runs the HEAT first (heat/, retried up
                            to MAX_FAILS_DAY, never the list's gate) and gatherToday reads it per block (heatOn).
  heat/                     HEATING UP · COOLING DOWN (docs/design/heating-cooling.md, 2026-12-08): whose CASE is getting
                            stronger or weaker, judged per contract over its odds history. gather.js — the GROUPS (sectors,
                            industries, themes) from the last READS (8) network runs' rows, and the COMPANIES from their
                            trade versions (tradeHistory) with their setup's best plan riding; model.js checkGroups /
                            checkCompanies (only gathered contracts, once each; the direction must agree with the measured
                            move — againstMove; For today's line rules; the numbers then → now filled by code); run.js
                            runHeat — two Luna calls (prompts/heat.md) on the shared judge, the groups only on a new
                            network run (else carried); store.js `situation_heat` one doc a day; view.js heatView (one
                            mixed list per direction) / heatText (Axl's get_forecast view "heat"). GET /api/forecast/heat
  houseJudge.js             THE HOUSE'S HEADLESS JUDGE (2026-12-08): runJudge — one call, one submit tool, code checks each
                            hand-in, a refusal names the fix, a guard on refused hand-ins. Shared by For today and the heat.
  corporateActions.service.js STOCK SPLITS (2026-11-22): splitsSince(symbol, day) — one FMP splits-calendar read (60 days,
                            cached 6h) for every name; splitRatio / perShare arithmetic. Read by the hourly split sweep
                            (tradeSplit for positions, prometheus/split.js for his trades; the coverage monitor's applySplit
                            went 2026-12-05).
                            perShare keeps 4 places under $1; splitEffect words it ("prices × 20, shares ÷ 20")
  tradeSplit.service.js     OPEN TRADES THROUGH A SPLIT (2026-11-22; Roy: restate + flag, live re-reads the broker).
                            restateTrade(doc, ratio) → { set, flags }: every per-share level ÷ and share size × on an
                            idea / holding / setup (condition trees — the app's own "price touches N" rewritten, free
                            text FLAGGED, never guessed —, exits, nativeExit, brokerOrders, pendingOrder, invalidation,
                            research_basis.coveragePt, scenarios + flat legs, Talos guards, position_state, Mentor's
                            draft); restatePaperPosition / restatePaperOrder / restateLedgerRow; memoWithSplit (Talos is
                            told). restateOpenTrades(split, io) runs it once per row (`split_through`). Driven hourly by
                            monitoring/splitSweep.service.js (loop 'splitSweep'; only names something is open on — the house analyst's trades on every split, prometheus/split.js);
                            a LIVE trade then goes through execution.reconciler reconcileSplit (broker size onto the
                            link; each working exit kept / amended / re-placed; a resting entry amended); the user's card
                            is tradeNotify buildSplitRestated. price.service dropCandleCache(ticker) on every split. A
                            pre-position setup redraw stamps `split_through` (setups.service _update)
  houseBook.service.js      the Hotlist's SWING / LONG TERM lists (horizon-chains.md): live coverage by its target's
                            horizon (3m/6m · 12m+), each name's origin (the weekly chain's research_queue row, or
                            the desk), the move since its target was set vs SPY, progress to target, and each
                            book's record; set-day prices + outside-universe closes read in the background into
                            `house_book_marks`. `picks: {swing, long_term}` — the chain's `pythia` research_queue
                            rows of the last PICK_DAYS (56), newest per symbol, each `pickState` covered / passed /
                            already_covered / waiting; `picks: null` = the read failed (the list says so). The
                            list is the chain's COVERED names whatever the rating, plus chain picks already
                            covered at the desk. GET /api/hotlist/book. bookSeed — a Mentor hand-off off the lists
                            (scanSeed `book` ref) resolved from the coverage: horizon + the thesis in numbers.
                            PROMETHEUS_LAYER (§9.6): the rows are his live trades (prometheus/asCoverage), origin
                            `prometheus`, a BUY on the list, no chain picks; bookSeed reads his horizon on the column
  bookTiming.service.js     THE TRADER'S TIMING READ on Swing / Long term (Argus's 2026-11-02 → 2026-11-28;
                            forecast-view.md §6 2): each Buy on a list, weekly. CODE gates on the network (company,
                            else its industry, on the book's window): lose → `against`, no call → `wait_odds`; called
                            to win → MENTOR reads thesis + network line + Proteus (rowLines) + chart → `now` / `wait`
                            (a wait_price under the close). Current read in `book_timing_reads`, every read in
                            `book_timing_history`, graded (gradeReads: now/against vs SPY at GRADE_DAYS, wait = price
                            touched, wait_odds at the call or leaving) → timingRecord (houseBook record.timing). Rides
                            the daily-screener monitor (2×15 names a run); BOOK_TIMING=false stops it. houseBook
                            attaches `timing` (timingOf) to the rows
  hotlist.argus.js          (DELETED 2026-11-28 with Argus — docs/design/forecast-view.md §7; git history has it)
  hotlistBacktest.service.js (DELETED 2026-11-29 with the Hotlist — Roy: "all we need from there now is coverages, and event driven"; git history has it)
                            stats before D, D's open, the live cell and window — per grade, path and the pool, one
                            summary doc in `hotlist_backtest`; run by scripts/replay-hotlist-week.mjs. A run-up
                            trade (a report inside the window) is scored up to the close BEFORE the report, as
                            the live outcome log does. The catalyst path is replayed by proxy (`earningsBeat`:
                            an EPS beat of 5%+ reported the session before, from the calendar's actuals). The
                            summary rides GET /api/hotlist/outcomes as `backtest`
  stockProfile.engine.js    PROTEUS v2 — HOW A STOCK MOVES, IN ITS OWN σ (docs/design/proteus-v2.md, 2026-11-21; replaced
                            [VERSION 3, 2026-12-06 (proteus-setup-layer.md §7 step 1): the YEARLY scale `year` (a year's σ, stop /
                            target 0.60 / 0.46) and each scale's SHORT side's own constants (short_stop / short_target; lab
                            scripts/lab-proteus-v3-scales.mjs); scripts/rebuild-stock-profiles.mjs rebuilds the covered names]
                            behaviourProfile.engine / moveSteps.engine, deleted). PURE, bars in → profile out. SCALES
                            day (15-minute bars, a session's σ, resolves by the close) · and since VERSION 2 (2026-11-21) on the
                            DAILY bars, σ over the horizon H, trades capped at 3 × H: short (short term swing, a week)
                            · swing (a month) · long (a quarter). Their stop / target are CONSTANTS × σ (SCALES .stop
                            .target: 2.08/0.69 · 1.73/0.81 · 0.94/0.70 — labs lab-proteus-fit/-horizon/-target/-rolling:
                            the same on every name, nothing per-name carried); the day keeps measured levels. scaleProfile — the eight measures of §2 on
                            one scale (σ, swing scale, noise, natural levels per side, implied reward : risk + record,
                            trend or revert, stretch from the line, regime now), with the record of every RATIOS pair;
                            levelsAt (the stop at the noise, target = ratio × stop, the nearest kept record); swingLegs
                            (zigzag on a σ turn) · counterLegs (only counter-moves inside a move that CONTINUED) ·
                            sessionMoves (the day scale's one reading a session) · weeklyOf · scaleOf (horizon → scale)
                            · isDayTrade (DAY_TRADE_HORIZONS intraday · day — the one test mentor.desk/agent use).
                            MIN_N 10, MIN_LEGS 8; under them "too few to say", never borrowed from another scale
  sizes.js                  SIZES, ONE MECHANISM (network-architecture §9b, 2026-12-15): SIZE_SIGMA (0.65 / 0.7 / 1.1 σ, measured from the memory), horizonSigma,
                            sigmaOfProfile, sizeMoves (kinds' sizedByMove: companies + indices in %; the rest words), ladderOf
                            (every size up / down, a line, `big` at BIG_AT 0.35). Prometheus and network/view read it.
                            blendedMonthSigma (§9c step 2): the recent σ blended into the two-year one by horizon (NORMAL_HALF_LIFE 2 months)
  normalMove.service.js     THE TWO-YEAR MEASURES (§9c steps 2 + 4), kept 7 days in `normal_moves`: normalMove (σ a month, daily
                            returns capped at median ± 5 robust deviations) · marketPart (moves.js's M_SPY ratio, read hourly) · normalReturn
                            (the ratio × the market's climb, policy().market.annual = NETWORK_MARKET_RETURN 0.07, the S&P's long-run
                            PRICE return) — the market part of a user's return, never the market's news. Never throws
  stockProfile.service.js   profileFor(symbol, { scales, fresh }) — the profile FETCHED and KEPT in `stock_profiles`
                            ({ symbol, version, scales: {day, short, swing, long}, built: {…} }, makeMongoBackedCache):
                            VALID 7 days (short, swing, long), 1 day (day); a VERSION bump rebuilds. Bars (fetchScaleBars): 5-minute
                            ~3 months paged by week → fifteenFromFive, daily ~10 years FMP only (fmpDaily, retried — a
                            short fallback would mis-measure the long scale) for short / swing / long. Only the missing scales built,
                            merged onto what is stored NOW; one build per symbol+scales at a time. Code only, no model,
                            seconds. storedProfile (no build) · levelsFor(symbol, ratio, { horizon, side }) (§3, Mentor's
                            get_levels_for). Keeps the profile, never the bars (the Atlas quota)
  stockProfile.format.js    PROTEUS v2 IN WORDS — the ONE text form for every reader: profileBrief (Axl's company view,
                            Mentor's context; the scale traded first) · scaleLines · levelsBrief (get_levels_for) ·
                            rowLines (the Hotlist row page's bottom lines → { headline, bottom, lines, as_of }) · bottomLine
                            (Leans up / down · Mixed · No clear lean, by fixed rules) · riskLine (a normal pullback in %). Every record line
                            carries its count; always a description, never a rule that beats holding. PURE
  swingStructure.service.js WHO IS IN CONTROL of a chart, from its swings (2026-10-30) — the shared mechanism of the
                            THESIS lens: STRUCTURE (the rule's settings, one home), atr, swings (zigzag k × ATR, known
                            only once confirmed), mirror, toWeekly, controlReplay (who is in control + each break's
                            context — the lab's controlSignals and Mentor's facts both run it), rangeTarget, lowestLow,
                            structureFacts (control, last break's context, the fall, candidate stop/target, the deep
                            stop and the last date price traded under it, heavy
                            days, break_candidate — sellers in control over a swing low printed after the fall's
                            low, the swing high a close over arms B), lastTradedUnder (the last bar under a level),
                            entryLevel (the lower of the risk-limit and R:R ceilings). PURE.
  thesisLab.service.js      the THESIS lens's tests 1 / 1b / 1c (docs/design/stock-playbook.md): the approach as fixed
                            rules — reversalSignals, controlSignals, baselineSignals, plan, play, playIntraday,
                            summarize (month bootstrap) — scripts/lab-thesis.mjs, lab-thesis-hourly.mjs. PURE.
  screenerLab.service.js    THE SCREENER LAB (docs/design/screener-lab.md): candidate screener rules tested one by
                            one on one yardstick — net of a cost by dollar volume, against SPY over the same
                            sessions, each session once, a block range for multi-day holds, two halves. HYPOTHESES
                            (signal / hold / exit / extras), runHypothesis (null = the baseline), report;
                            winnersStudy (a week's biggest movers vs every name on traitsAt; `side: 'down'` the
                            mirror) — scripts/lab-winners.mjs
  screenerLab.data.js       the lab's data: a universe (UNIVERSES: screener · smallcap) read ONCE into data/lab/
                            (gitignored) — daily bars, sectors, SPY, the calendar; extras on request (the earnings
                            history, insider purchases, month-end closes); resumable, waits out the per-minute 429.
                            scripts/lab.mjs
  argusReplay.service.js    (DELETED 2026-11-28 with Argus — docs/design/forecast-view.md §7; git history has it)
  moverDiff.service.js      UP MOVERS AGAINST DOWN MOVERS (screener-lab.md §10): every name-week 5%+ either way vs
                            SPY on 27 facts at Monday's open (featuresAt); per-fact quintiles cut before the held-out
                            year (binByFeature) and a logistic regression fitted before, scored after (fitAndScore).
                            scripts/lab-movers.mjs
  hotlist.service.js        (DELETED 2026-11-29 with the Hotlist — Roy: "all we need from there now is coverages, and event driven"; git history has it)
  oneShot.service.js        ONE model call, no tools, to whichever provider a registry id lives on
                            (modelRoute → callAnthropicOnce / callOpenAICompatOnce). The hotlist's news
                            labels and Argus's read use it; monitor.claude still carries its own copy
  pythiaWeekly.service.js   Pythia's WEEK (step 6): on a new complete price run, changeScan → assess every
                            flagged subject, biggest change first, until PYTHIA_WEEKLY_MAX_USD ($3) →
                            `pythia_weekly` (one doc per run date: flagged, results, waiting, held_back, cost,
                            regime). weekStatus: quiet 30 min = interrupted → resumed; refused two weeks
                            running → held back one (refusedTwice). THE ENGINE CAN STALL (pythia-two-verdicts.md §3):
                            checkEngine — the latest run FINISHED more than ENGINE_STALE_DAYS (8) ago → one
                            `pythia_engine_stale` card per stale run to every admin, claimed by a row in
                            `pythia_engine_cards`; runWeekly({ dueOnly }) re-opens a DONE week (else `week_open`) for
                            DUE_KEYS only (long-term reviews, expired, a watch's date) — the monitor's, once a day
                            while stale. Results carry `long_term` / `long_term_new` (houseScan bookSends: a NEW yes
                            sends to the long-term book)
  echo*.service.js, echoUniverse.js  ECHO, BUILT TO THE SIMULATOR DESIGN (echo-pipeline.md, 2026-11-19) — intake, chain,
                            score, returns, check, watch, validate, levels, map jobs, pipeline, reads, echo.service
                            (DELETED 2026-11-30 with Echo — Roy: "we don't need echo and event driven"; git history has it). Kept: the intake's Federal Register / FMP news / defense readers →
                            situation/intake.js.
  ── THE NETWORK, REBUILT (docs/design/network-architecture.md, Roy's six principles, 2026-12-11; parts 1–6 built on an
     11-entity SAMPLE, not on a schedule, the live forecast still reads situation/). One mechanism per job, every kind the same ──
  network/kinds.js          THE KINDS (§2): the ONE list — economy, world, index, sector, industry, theme, company — each with its
                            layer, its parents, its sources, whether it has a NOW and a call (`calls`). A new kind = one entry
  network/entities.js       the Entity records from the kinds: who is above, what is under (neighboursOf), roundsOf (top-down)
  network/records.js        THE SIX RECORDS (§3): entity, state, question, odds, influence, event — each an id and a check
  network/store.js          ONE writer and reader (`network_*` collections): a write is checked; a change writes its EVENT
  network/models.js         THE MODEL TABLE (§8): step → model, effort, runs (callOf / runsFor / modelFor / neededOf). Dev's
                            SITUATION_TEST_MODEL gives one run; NETWORK_FULL_RUNS=1 keeps the design's runs (odds 3, influence 3)
  network/call.js           ONE model call for every step: stepCall(step, …) → data + cost, booked to the house ledger
  network/refs.js           how an answer names a list: refOf ("Q1. By…" is Q1), answerOf (key or label)
  network/windows.js        the timeline's months (monthOf: a day's month from the week, no end); NEAR / FAR kept only
                            for the old situation/horizon.js
  network/universe.js       the companies that count in a group's move (cap, volume, common shares); companyLook reads it
  network/moves.js          §7a: ratio + fit of each entity with its parents and the indices, from daily closes (members' prices
                            for industries and themes). situation/moves.js and regression users take the formula from here
  network/regression.js     weekKey / weekly / ols (moved from situation/)
  network/news.js           step 1: an entity's news by web search; code keeps only returned URLs dated inside the week
  network/series.js         §5: measured series with today, 12-month average and their past (five shares since 1985)
  network/read.js           STEP 1, READ: news + series for each entity, its parents' series too; fetched once each
  network/answered.js       STEP 2, DID IT HAPPEN?: due / settled-early questions checked twice (prompts/network_answer.md);
                            an answered one settles, follow-ups under its other answers are dropped
  network/state.js          STEP 3, THE NOW (prompts/network_state.md): what is happening, what decides it, undecided; levels and
                            parent moves added by code
  network/ask.js            STEP 4, ASK (prompts/network_ask.md): its questions over 24 months — set or ASSESSED dates (a timing
                            question + its outcome when no date is set), follow-ups only where needed, moving answers with
                            starts / lasts; the two places (win / lose) filled or with a reason; any date after the week
                            a company's next results (nextResults, FMP) answered on its day; offCentre + askWeek `recentre`:
                            a MEASURE (asks: measure | event) priced over half off its middle is dropped, its entity asked again once
  network/odds.js           STEP 5, ODDS (prompts/network_odds.md): base rate first; median of runs. AN UPDATE (§9a, 2026-12-15):
                            toPrice — priced only with a reason (new, news after its anchor, its date within TIME_DAYS 30,
                            rechecked, redo), the rest CARRIED with no call; settle — a move needs `changed` and DEAD_BAND
                            (0.04), else the anchor stands; each record: anchor_week, seen (its neighbours' near / far)
  network/memory.js         ARCHIVED 2026-12-16 (state-chain.md §13): no step reads it, the week keeps it up no more; kept for
                            the learning project. Was THE MEMORY READ (§9d): memoryLines (state / ask / odds context: still acting, the large ones, the
                            record) · earningsRecord (the base rate) · upkeepMemory (weekly: answers and reports join, recent
                            events measured again, a read entity with none built once). CONTEXT ONLY since 2026-12-16: the
                            memory moves no score (the score's solved answers: score.solvedParts, windows.stillAhead)
  network/factSheet.js      A COMPANY'S NUMBERS (§9e): its last 8 quarters, its next report and the Street's path by fiscal
                            year, by code (FMP), kept a day · sheetLines (ask + odds prompts) · pathGrowthAt / trendLine
                            (standard.js's growth questions)
  network/history.js        ARCHIVED 2026-12-16 with memory.js (`network_history` kept). Was THE MEMORY (§9c step 3; full run 2026-12-15): earningsEvents (code, FMP, 5 years / 20 reports,
                            the Street as it stood) · pastEvents (the model: half-year searches — a quarter for the economy
                            and the world — plus the current year again and any empty quarter; then one call, prompts/
                            network_history*.md: written as on their day, `expected` then, a group only what reaches most of
                            it) · eventStudy (the move beyond the market at +1, +2, +5, +21, +63, +126 trading days × the
                            entity's ratio with the S&P from moves.js; a group on its moves.js member line) · buildHistory →
                            `network_history`, each entity's memory replaced (apart from the live network; read by
                            memory.js, §9d). scripts/network-history.mjs (--all --companies …) runs it
  network/ripple.js         THE RIPPLE (§9a): one mechanism for every change — score, re-price who saw a neighbour move by
                            RECHECK (0.05) since its odds were set, remap what moved, again until settled (MAX_ROUNDS 5, a
                            guard). Runs in runWeek before the final score; the week logs its cost by step (roundCosts)
  network/outlook.js        §4: built by code on read — open questions with odds + influences reaching it; never stored
  network/influence.js      STEP 6, INFLUENCES (prompts/network_influence.md): a verdict for every question × neighbour with a
                            value (a schema built per entity), at least small, one measure for both sides, down a ratio only
                            where it differs; links only to later questions (≥0.1). Three maps, each verdict their middle
                            (agreeInfluences). toMap: only new questions or those whose odds moved 10 points; the rest keep theirs
                            mapInBatches: MAP_BATCH (8) questions a call, the rest link targets
  network/score.js          STEPS 7–8: 5,000 seeded worlds, links shift odds, moves down by ratio, one event once per entity;
                            each answer on its day: a TIMELINE of months, win / lose by each month and its CALL (60% and
                            40 points ahead, by size), saved on the State; readingAt reads it at any date (Prometheus). And
                            NEAR / FAR (Roy 2026-12-13): each entity's clock starts at its first effect (firstEffects); an
                            effect counts only while it acts (actsOf: starts / lasts → months, policy().timing; actsIn);
                            near = its first NETWORK_NEAR_MONTHS (swing), far = after (long term) — `scored.near|far`
                            `{ from, to, win, lose, call }` or null (not clear); these are frozen, gated, controlled, graded
  network/grade.js          PART 8: grades what came due through house/grades.js (writer `forecast`): odds rows, call rows
                            against the entity's own price line (SPY beside); FORWARD_FROM / frozen / refuseRedo re-exported
  network/company.js        A COMPANY AS THE LAYERS BELOW READ IT (Prometheus now, Proteus next): companyView(symbol) — its
                            entity, parents, latest State, own open questions, every answer reaching it from above (its
                            parents' moving answers and the influences to it), every question named as nodes (the shape the
                            layers below read: chance through what it hangs under), its timeline (or its parent's);
                            openNodes / networkNodes (all open / open + answered, as nodes); companyCode, chanceOf, asNode
  network/control.js        the control: a plain model asked the chance each called entity is higher on each called day
  network/view.js           THE FORECAST VIEW ON THE NEW NETWORK (network-ui.md; part 9): networkView (the heat map's rows,
                            each with its near / far, coloured by ?window=near|far), entityPage (its NOW, its near / far and
                            their path week by week — pathOf, the two charts —, what is decided when — set or assessed, its
                            movers, its companies), houseList (SWING / LONG TERM: live trades on the gated verdicts, each with
                            its `term` and its horizon's diagonal `fill` — only on
                            companies read in the latest week, readSymbols; For Today's trades too, Roy 2026-12-13 option A).
                            GET /api/forecast/network · /network/:code · /list (beside the old reads until the frontend moves)
  network/companyPage.js    THE COMPANY PAGE ON THE NEW NETWORK (Roy 2026-12-13): companyPage — its near / far and their path
                            week by week (the two charts), its story from its own questions (storyPaths: lift / sink), the
                            house's trade and setups, how it moves; a company the gate kept closed shows its first read parent's.
                            GET /api/forecast/companies/:symbol
  network/picks.js          A USER'S PICK (flow B): pickCompany (a company entity only — kept in `network_picks`, run now
                            in the latest week, queued for Prometheus with the waiting build), livePicks (PICK_DAYS = 30
                            from the last pick: held open at the company gate in week.js)
  network/schedule.js       THE WEEKLY JOB: networkTick — Friday after the US close (22:30 UTC), the week named by its Friday, run
                            once whole (runWeek), logged in `network_runs`, a failure tried again up to MAX_TRIES. Its loop:
                            monitoring/network.monitor.service.js (every 10 minutes; NETWORK_WEEKLY opt-in; never on a reader)
  network/userQuestion.js   THE FORECAST MODE ON THE NEW NETWORK: checkUserQuestion (does the house track it — one small call over
                            the open questions; also ask_forecast's), buildUserQuestion (a new one framed on ONE entity, held
                            to ask.checkQuestion, priced and mapped alone, previewed with score.previewScores — nothing saved),
                            saveUserQuestion (Confirm: question, odds, influences), runNewTheme (a user's theme recorded alone
                            — entities.refreshEntities `only` — and run in the latest week)
  network/story.js          THE NEW NETWORK IN WORDS FOR AXL: summaryText / entityText (get_forecast summary, industry, company),
                            companyOutlook (get_company_view's forecast), searchQuestions (ask_forecast: the open questions
                            whose words match the user's, with their odds)
  network/policy.js         THE SETTINGS from .env (Roy turns them as the budget grows): the call (at, lead, or / and) and the
                            company gate (which sides, which windows — near / far; gatedCall); the windows and effect timing
                            (NETWORK_NEAR_MONTHS, NETWORK_FAR_END_MONTHS, NETWORK_STARTS_* / NETWORK_LASTS_*); companyOpen; the setup gate (PROTEUS_SETUP_VERDICTS:
                            buy for now) read by proteus/model.gatedTrade, with the users' asks
  network/finder.js         THE FINDER (Roy, 2026-12-14): at the start of a whole run, AREAS each search one kind of thing and put it
                            straight in the network — `themes` (theme finder → live at once when reasonable), `possibilities` (big
                            events that might happen, searched in FOCUSES passes → `possibility` records naming the entities they
                            move; the most-moved entity of the highest layer asks each, ask.js possibilitiesOf). Add an area: one
                            entry in AREAS. prompts/network_find_possibilities.md; `network-week.mjs --find [--areas ...]`.
  network/kinds.js (index)  THE INDICES (2026-12-14): S&P 500, Nasdaq-100, Russell 2000, Dow — parents their sectors, the parent route
                            their fund's sector weights (fundWeights, FUND_SECTORS; entities.readIndexWeights); a NOW and their own
                            questions (concentration, index events); read with the industries; send nothing. Prometheus's S&P bar
                            reads M_SPY (prometheus/state.spyHead).
  media/photos.js           PHOTOS — THE ONE PLACE A SUBJECT'S PICTURE COMES FROM (2026-12-14, plug-in): any key; the model's
                            search phrase → Pixabay's top hits → the model's choice by tags (or none) → downloaded, kept in
                            `situation_photos` with its credit; a hand-picked public/heatmap file wins; no two share a photo.
                            Weekly for every entity whose kind has `photo: true` (network/kinds.js); served at /api/photos/:key
                            (admin POST replaces one by a phrase). The map's rows carry `photo`.
  network/houseRead.js      THE FORECAST VIEW'S "The view" AND "Covered" ON THE NEW NETWORK (2026-12-14, the old network off):
                            houseRead() — the economy's and world's stories, the week's calls near / far, every warning (also
                            Themis's tranche pause); houseBook() — every live trade's horizons on a read name, by term, any verdict.
  network/indexEarnings.js  AN INDEX FUND'S FORWARD EPS (2026-12-14): members approximated from FMP's screener by each index's rule
                            (kinds.INDICES `members`), their next-twelve-months earnings from the engine's estimate snapshots → the
                            fund's forward EPS and P/E (indexForward); Prometheus prices SPY/QQQ/IWM/DIA on it (pricing.valuationBase).
  network/stories.js        THE WEEKLY STORIES (Roy, 2026-12-14): once a whole run is scored, one short call per entity read that week
                            (prompts/network_story.md) writes its paragraph from its NOW, near / far, warnings and the questions moving
                            it most, its own and those above it (the economy, the world): saved as the State's `story`, shown on its
                            page and read by Axl. The ECONOMY and the WORLD (no value of their own) get theirs from their questions with
                            odds and what they push on each sector (macroPrompt, prompts/network_story_macro.md), shown on top of the
                            map (networkView `house`). `network-week.mjs --story [--codes ...]`.
  network/warnings.js       THE WARNINGS (Roy, 2026-12-14): code only — a window's chance of a LARGE fall (crisis) or rise (upside) at
                            NETWORK_WARN_AT (0.5), or up NETWORK_WARN_RISE (0.15) since the last week a whole run closed, from
                            NETWORK_WARN_RISE_FROM (0.35); with the questions carrying it. On the entity and company pages and Axl's text.
  network/week.js           runWeek: steps 1–6 round by round from the top (centring after the odds), then 7–8; a gated round (companies) runs after scoring, only under parents with a gated call. scripts/network-week.mjs (--codes,
                            --score, --show); scripts/network-ask.mjs, network-odds.mjs (--odds / --influences) for one step
  ── THE SITUATION NETWORK (docs/design/situation-network.md + -plan.md, 2026-11-23; industries only) ──
  ── its SECTOR LAYER (docs/design/situation-network-layers.md, 2026-11-23): a macro layer and one per GICS sector under
     it, ONE network (links cross layers), graded per layer. Built as TREES only: the layered build was deleted 2026-12-11 ──
  situation/entities.js     THE REGISTRY OF KINDS (network-architecture.md §7, 2026-12-11): KINDS — macro, market, sector, the GICS
                            levels, theme, company: the layer, what its codes look like, its word, its chain, its company field, its evidence
                            line. Nothing else reads a code's first letters: kindOf / kindOfCode, isBasket, isOutput, wordOf, plainName,
                            chainOf, gicsOf, companyCode / symbolOf, entityOfLayer. A new kind is an entry here + its rows in targets.js
  situation/targets.js      allTargets(industries, { themes, sens }): what a run is mapped onto and scored for, one builder
                            (baskets, live themes, sectors, indices); storedTargets (a run's rows, when the evidence could not be read)
  situation/moves.js        HOW MUCH ONE ENTITY MOVES WHEN ANOTHER MOVES (network-architecture.md §4a, 2026-12-11; code only): a company
                            with its industry, its themes and the S&P; an industry or a theme with its sector; a sector with the S&P.
                            moveRatio (daily closes → ratio, fit, days), measureMoves (every pair → `situation_moves`, one document
                            an entity; daily, companyWatch). Plug in a kind: `movesWith` in entities.KINDS + its line in MEASURED.
                            `readEntities()`: every entity with its price line; `movesOf(entities, only)`. Read by groupWeek.
                            scripts/measure-moves.mjs: dry run, rows of names, --apply
  situation/groupState.js   AN INDUSTRY'S OR A THEME'S OWN STATE (network-architecture.md §3, step 3, 2026-12-11): priceFacts (its
                            move split into its sector's share by the ratio, and its own) + its news (webNews.searchGroup) + the
                            sector's state → one call (prompts/situation_group_state.md) → `{ now, decides, undecided, with_sector }`,
                            dated and sourced, no odds. A new theme needs nothing here (entities.isGroup)
  situation/ownQuestions.js askOwn: a group's own questions from its state (prompts/situation_ask_own.md). Code holds the rules
                            (checkOwn: `as_today` is one of the answers and pushes nothing; readPlaces: win / lose × near / far, each
                            filled or with its reason); a broken answer is asked again once
  situation/value.js        ONE MEANING OF A WIN (network-architecture.md step 4, beside the live network): oddsOwn, ownNodes, frameLive,
                            influenceAll (own value, prompts/situation_influences.md), scoreValue (frames; each row's call and its size, SIZES,
                            callOf), splitOf. scripts/value-trial.mjs: the calls by size, on a saved copy of the last run
  situation/frame.js        where each question stands: today's level, the answer that means as today, its topic
                            (prompts/situation_frame.md, step `where_it_stands`). Only value.js reads it
  situation/groupStore.js   `situation_group_states`, `situation_own_questions`, and THE EVENT LOG `situation_log`
  situation/groupWeek.js    runGroupWeek: every industry and theme of the last run, state then questions; goes on where it stopped;
                            MAX_USD guards a runaway. BESIDE the live network, which does not read it; NOT on a schedule (the
                            switch is step 7). scripts/group-states.mjs: who is due, a paid dry run of codes, --apply
  situation/records.js      THE FOUR RECORDS (network-architecture.md §2, step 1): toRecords (a run → entities, states,
                            questions, influences) / fromRecords (back, the same scores). NOTHING RUNS ON THEM YET — the next steps do
  situation/access.js       canSeeSituation — the ONE gate (route, Axl tool, board): the SITUATION_USERS allow-list, not
                            the admin role (Roy + Marce). SITUATION_NETWORK opt-in.
  situation/model.js        the records, pure: checkState (six dated, sourced, fact/reading sections), checkNode (2–4
                            options summing to 1; open/settled DERIVED at 0.8; dormant branches need a signpost; resolved
                            needs evidence; the review baseline for the drift rule), checkLink (branch → option, log-odds
                            shift ≤ 3), checkDropped (counts add up), checkIndustry, checkForecast, checkOutside, checkRun.
                            A node's `layer` ('macro' or a sector code), kept on dropped items and forecasts; an industry's
                            `macro` chances; checkSectorState (backdrop / prices / news / policy / calendar); run kind `sectors`.
  situation/sectors.js      the 11 sectors (code, name, two GNews topics, two Federal Register terms — the network's own),
                            sectorOf(code) by the GICS prefix, layerOf / layerName,
                            topNames (each sector's largest names by market cap, gics_companies).
  situation/horizon.js      when an effect is active (starts / lasts → days; effectWindow, effectEnded, agreeTimes) —
                            situation-network-horizons.md §3.
  situation/sectorState.js  buildSectorState: the macro BACKDROP and the sector's PRICES by code + its news → ONE Opus call
                            (prompts/situation_sector_state.md, effort medium): its news, policy, calendar, 1–6 questions.
  situation/layers.js       buildSectorStates (every sector's state under the macro one; a failed sector is a gap), rankOf
                            (impact × uncertainty × reach: what a model is shown first, never a cut), anchorLinks (a new link counts
                            from now), withDescendants, withMacroScores (the macro questions alone, beside the full scores)
  situation/store.js        `situation_*` collections (runs, states, nodes, links, dropped, industries, forecasts, outside):
                            saveRun writes a run whole then marks it complete; latestRun / readRun read complete runs only.
                            `situation_sector_states`: one per run and sector, saved and read with the run.
  situation/state.data.js   the state's four DATA sections by code (buildDataSections → sections + numbers + gaps): regime
                            (FRED fetchSeries: level, 3-month direction, yoy / q-o-q annualised / monthly change), prices
                            (S&P from the engine window, indices/gold/BTC from FMP, breadth, every industry_index basket vs
                            the S&P: 1/3/12m, 50/200-day, Q9 stretch), money (capex leaders, 13F flows, insider clusters),
                            calendar (FOMC + high-impact releases, the index movers' earnings). A failed leg is a named gap.
  situation/intake.js       THE INTAKE READERS (moved from Echo's intake, 2026-11-30): policy(now, { days, terms }) —
                            the Federal Register's rules and presidential documents; news(now, { days, pages }) — FMP
                            general news, paged back to the window; defense(now) + awardsIn — DoD awards $500M+. _setDeps.
  situation/news.js         the dated feed (fetchNews → articles + gaps): the intake readers (intake.js: Federal Register policy
                            with a `days` window, FMP general news over pages, capped FMP_PER_DAY; Defense awards) + GNews
                            on GNEWS_TOPICS; deduped, nothing after asOf, newest first; articleLines numbers them for citing.
                            fetchSectorNews(sector): its GNews topics (not for the watcher), its Federal Register terms
                            (intake.policy takes `terms`), FMP stock news on its largest names (≤ 4 a name).
  situation/state.js        buildState(asOf): data + news → ONE structured Opus 5.5 call (prompts/situation_state.md) for
                            the reading sections (regime readings, policy, money, stories, calendar); read only,
                            the questions are treeBuild's; shapeAnswer (sources from cited articles, an uncited FACT dropped,
                            dates clamped); checkState; cost_usd measured (first live build $0.37).
  situation/network.js      the odds and links calls' shapes: oddsSchema (option = the asked keys), combineRuns (the median
                            of the runs per option → Map(question → odds, signposts, date, confidence)), optionKey, uncertainty,
                            linksSchema / linksPrompt / linksFor (strength → log-odds shift; a link by majority)
  situation/propagate.js    the update engine, pure: reach / marginal (givens = trees),
                            resolve, anchorFor, propagate (a link shifts log-odds by how far its source MOVED since the
                            target's anchor; until < 1 point or 10 rounds), split (partial resolutions).
  situation/exposure.js     each industry_index basket's evidence (buildExposures): weekly beta to the S&P (FMP ^GSPC), and
                            on the residual the 10-year / Brent / dollar slopes with t; reactions vs all industries to the
                            DAILY_EVENTS (declared in the plan) and the monthly `industry_reactions` (aether
                            seed_industry_reactions.py, 2007–2025, survivors only); exposureLine for the prompt. The last
                            read is KEPT in `situation_exposures` (_id latest; readExposures) — a book's sensitivities.
  situation/industries.js   mapBranches (MAP_RUNS=2 Opus calls, prompts/situation_industries.md: branch → ≤ 8 industries,
                            up/down + bucket, grounded in exposureLine; agreeEffects keeps what BOTH name, the smaller
                            bucket; each run through askInBatches — batches of models.mapBatch() (100 under the dev
                            test model, else whole; SITUATION_MAP_BATCH = a number | off) and a branch left OUT asked
                            again once, one still missing logged; mapPart shares it; ONE SET — a branch that moves part
                            of a set registered in sets.js is asked again in that pass (`check`: targetSets / setGaps /
                            setNote), still part after it or after the agreement: its effects on the set cut, `set_cut`
                            logged; mapPart checks the same), scoreReady (THE step every mapped network passes before
                            it is scored or saved — build, update, contract.asScored, the remap script: fillDegrees,
                            then whole sets on stored nodes; replaced marketOnlyWide's 4-industry market rule
                            2026-12-09), callSide
                            (the call: 60%+ one way AND a 40-point lead over the other side (CALL_GAP, 2026-12-09), open, on the open questions alone — no market comparison since
                            2026-12-09), absoluteEffects (a row's move = its basket's most specific effect + a
                            company's own; the indices are scored beside the rows, never added to them since
                            2026-12-09), scoreIndustries (5000 seeded samples of the network —
                            givens gate children, links make a sample a coherent path → p_win, p_lose, bucket, agreement,
                            the branches behind it), wouldBeEntries (30/50/70% crossings; the record only, no trades).
  situation/build.js        what every writer of a run shares: effectsFromNodes, withEffects, mapByLayer (one mapping per layer
                            group), carryAnswered. The build itself is treeBuild.buildTrees
  situation/outcomes.js     THE MISSING-OUTCOMES REVIEW (docs/design/situation-network-outcomes.md, 2026-11-24): a separate
                            Opus call on every weekly / rebuild over every live question (options + what each ASSUMES, its
                            effects) → add_option (≤ 4: re-set, mapped, LINKED via linksFor's newOptions) or reword (the old
                            question dropped as `reworded`, the new one `split_from` it); ≤ 8 changes, misfits skipped + said.
                            Also THE RESOLUTION CHECK (checkResolutions, prompts/situation_resolution_check.md): its own
                            small call whenever an update resolves something (fits / unforeseen; update.withChecks wires it).
                            Its own call because the update schema sits at the API's grammar limit.
  situation/update.js       runUpdate (weekly | event | rebuild with `fresh` state + candidate questions): ONE Opus call
                            (prompts/situation_update.md) → a LOGGED decision per news item (moves_option / new_option /
                            new_question / resolves / outside / none), signposts fired, due questions → applyAnswer (live
                            nodes only; empty signposts / evidence said), new branches mapped (names kept), new questions
                            LINKED (network.linksFor), re-anchor + propagate, re-score,
                            early warnings (woken branches, beside the scores), reviewItems (moved > 10 / drift since review
                            / new / woken / resolved; silence = accept resets the baseline); a weekly REFRESHES the code's
                            data sections (refreshSections); the head must not have moved before the save; forecasts graded
                            AFTER the save. Live: $0.16–0.18. With the layers: the macro call plus ONE call per sector (its
                            questions, its news; `layers` limits an event update), answers applied in turn,
                            stats.layers. A WEEKLY update REWRITES the descriptions (state.rewriteState: the
                            macro one from the week's news + the live macro questions' reasoning; then
                            sectorState.rewriteSectorState per sector under the new backdrop); a failed rewrite keeps the
                            readings with fresh numbers and is a named gap.
  situation/watch.js        runNow / manualStatus (POST / GET /api/situation/run, admin: a build or a weekly now; one run at a
                            time, the tick waits for it); the schedule (tick): first build → monthly rebuild (28 d) → weekly (7 d from the last SCHEDULED
                            run) → else the daily watch (22:00 UTC): Federal Register + FMP news → one Sonnet triage → an EVENT
                            update at most once a day, inside SITUATION_WEEKLY_USD (default $10; failed attempts and the
                            control counted). A failed scheduled job is recorded and waits a day (RETRY_AFTER_MS). Every
                            update runs under the store's BUSY flag; an override waits for it. After each run, Roy's card.
                            A head with no sector state → a `sectors` run first. The watch also reads each sector's terms
                            and largest names; the triage names the LAYERS the news touches (eventLayers).
  house/themes.js       THEMES (layers §8.4): T_ rows beside the industries, proposed by web search, live on Roy's
                            confirm (no cap since 2026-12-07; LIVE_GUARD a runaway), an equal-weight member line, their own scorecard series; the finder every weekly and rebuild, its themes live at once
                            when reasonable (liveFound — building.md §4, 2026-12-07; foundLines for the run's note).
                            From a user's question (2026-11-30): addUserTheme — proposed (≤3 a day), live with no confirm
                            when themeChecks pass, scored at once (themeNow.js), a notice card to Roy.
  situation/themeNow.js     A THEME MADE LIVE, SCORED NOW: the questions mapped onto it, its own story (growWeekly
                            themesOnly), its coverage places, links, every target scored → a new run (kind event).
  house/companyLook.js  THE CHEAP LOOK (layers §8.5, step 1): every common share in the engine's liquid universe, weekly,
                            code only — price vs its basket (z), EPS surprise (dated), guidance from the release, 5 years of
                            8-K items, insiders (FMP feed) → situation_company_look; in pieces (lookPiece), FMP paced 450 ms.
                            dollarVolume(px, asOf): how much it trades from its OWN bars (2026-12-08: a new listing past its basket line read
                            illiquid — ANT) — `illiquid` is from it, never from the basket comparison.
                            Item 3.01 READ (2026-12-03; listingRead → transfer / notice / delisted / unclear, with the
                            exchanges) once per filing of the last 2 years; itemLabel says it truthfully in factLine.
  situation/companyFlags.js THE FLAGS (step 3): from below (top 5% of the basket's own history +1 company, 3+ showing), big
                            events (4.01 / 1.01 read; takeover vs merger; moves from 4σ), surprises → situation_company_flags.
  situation/companyTriage.js THE TRIAGE (step 4): ≤20 surprises, headlines + filing words + one web search for unexplained
                            moves, one Sonnet call, every verdict kept on the week's flags.
  situation/companyParts.js THE COMPANY PARTS (layers §8.6, step 5): openers (read only to close a part whose opening
                            ended — no part of the network's own opens since 2026-12-05, §11), buildPart (a user's Forecast
                            question's part): a ~15 shortlist, one Sonnet reading (≤8 picked, the questions), odds, the C_ mapping
                            (mapPart: relative to each company's industry, the part's main branches included unless a
                            company question hangs under them → part.network), links, scores; the weekly (reviewPart: update.js's call on the part's
                            questions + its companies' FMP news — moves, answers, due only) and closing (closeVerdict) →
                            situation_company_parts, situation_company_nodes. runParts = the week (EPS answered by code,
                            review, closing, main questions linked
                            to the company questions (linkNewMain: ≤40 a week, asked once — situation_company_mainlinks),
                            the company side's spread (companyNet.spreadSide), scores). listParts = the
                            board's Companies tab (GET /api/situation/companies, allow-listed).
                            scoreDaily (2026-12-08, Roy: "score all of them every day" — code only): every open part on today's network
                            read → `scores` + a COMPANY_SCORES row a company a day; the week's score is `scores_week` (runParts writes it,
                            scores_prev = last week's from it). The stored company questions move along their links only weekly (spreadSide).
  situation/companyContract.js THE COMPANY CONTRACT (layers §8.10): every picked company's win / lose × near / far,
                            fillCompanyContract — one Sonnet call (prompts/situation_company_contract.md) on the empty
                            places, odds, mapPart; quiet held 28 days, mapped-smaller held; `contract: true` beside the limit.
                            Called by buildPart.
  situation/companyNet.js   ONE NETWORK ACROSS THE COMPANY LAYER (layers §8.9): joinSides / spreadSide (one side moved, the
                            other fixed) / scoreWithCompanies — used by update.js, review.js, themeNow.js, userQuestion.js
                            (main side) and runParts (company side). The read is companyNetDb.js (readCompanyNet; a light
                            module the test setup stubs).
  situation/companyEarnings.js THE EARNINGS QUESTION (layers §8.8): every open part keeps a live one — EPS vs the FMP
                            consensus written (neededEps) and answered (resolveEps) by CODE, beside the part's limit;
                            `story` ones (segment, margin, guidance) are the model's, answered by the review. One report,
                            one question (epsTaken, open parts only); no actual 45 days after its date → dropped.
                            [2026-12-07: neededEps runs only when a part is READ (readPart), and no part is read since
                            12-05 — the covered names' EPS question is written in Prometheus's run (epsQuestion, his odds:
                            prometheus/run.js), state-chain.md §11.5 step 2; resolveEps still answers it (runParts)]
  situation/events.js       THE EVENT REGISTER (state-chain.md §11.2, step 1): eventRegister (pure) — every covered name's
                            next report (FMP dates + consensus, Finnhub hours) with its EPS and story questions, splits
                            (certain), the market's events (Fed + FRED, fred.provider) matched to network questions by
                            MARKET_WORDS and date; each event without its question a GAP with its owner (prometheus — the EPS
                            unpriced, no story · network · source/none — no consensus, a report today). storyQuestions (shared
                            with his hand-in), prometheusWakes (his gaps → revision's event_unasked). readEvents (a failed
                            source named, never "no events") → GET /api/situation/events (admin). One-source step 4: each
                            trade's own events (`events` — a gone question his gap) and PROTEUS's reverse check (an event
                            within his BUY / SELL horizons without his reaction: owner proteus) → proteusWakes → his layer's
                            daily `event_unasked` wake
  situation/companyWatch.js the company layer's own tick (SITUATION_COMPANY=true): Monday 06:00 UTC look → flags → triage
                            → parts (all inside SITUATION_BUILD_WEEKLY_USD; counted in spentThisWeek 'builds') → a
                            daily gap piece.
                            A new week starts clean (WEEK_SLOT unset; thisWeeks drops a done mark older than the week, 2026-12-08), and
                            THE DAILY SCORE first, once a day ('score': companyParts.scoreDaily; its rows marked daily — building.js reads the weekly ones).
  situation/review.js       cardLines / postReviewCard (to Roy only, botId axl, type situation_review; the first build
                            lists every open node) and overrideNode (Roy's numbers → a new run: re-anchored, spread,
                            re-scored, both numbers logged as forecasts).
  (monitoring/situationNetwork.monitor.service.js — every 10 minutes, eager; SITUATION_NETWORK opt-in. Its loops: the
  network, the company layer, the group stories. Prometheus's, Proteus's, For Today's and its delivery moved on 2026-12-13 to
  monitoring/houseLayers.monitor.service.js — on with HOUSE_LAYERS (network/policy.layersOn; unset, the two old switches).)
  situation/scorecard.js    the forward test (buildScorecard): nodeScores (Brier vs equal odds, calibration buckets; groups
                            accepted / overridden / Roy's), spreads (long ≥ 60% − short ≥ 60% vs the equal-weight basket; the ~3 MB basket
                            lines read only once a call is 88+ days old, cached 6 h —
                            average at 63 / 126 bars; FAR calls bars 126→252 / 504, beside the verdict; byDistance), the declared verdict (5 checks; the calls' OWN price since 2026-12-11). control.js: the plain question
                            weekly, no network (`situation_control`), scored the same way. Per layer: Brier for macro and
                            for the sectors; the industry spread also for the macro layer alone (`macro_only`).
                            `companies` beside the verdict: companySeries (the company calls' weekly edge over their own
                            basket, win / lose apart) and triageHits (single-company parts with a question moved 15+
                            points or answered, triage passes vs big events).
  situation/market.js       THE MARKET (layers §8.7 1): M_SPY / M_QQQ / M_IWM as targets beside industries and themes
                            (withMarket; out of the industry test), graded against cash over the router's daily bars
                            (marketIndex) — scorecard `market`; and `cash` beside every relative grade. THE SECTOR
                            ROWS (coverage §5, 2026-11-30): S_10…S_60 as their SPDR ETFs (withSectors, sectorIndex) —
                            mapped directly, scored, graded as a theme (scorecard `sectors`), a tile on the heat map.
  situation/sets.js         SET_OF (code → set): the ONE place a group of targets that are slices of one pool is declared
                            (the three indexes; add oil benchmarks, Treasury maturities, share classes here) — both
                            mappings move all of a set or none (industries.targetSets; absolute-odds.md §6).
  situation/coverage.js     THE COVERAGE CONTRACT (situation-network-coverage.md, 2026-11-30), pure: every target's four
                            places (win / lose × near / far, medium or large) — placesOf, emptyPlaces, onlyPaths (the
                            limits keep them second), coverageSummary (run stats + Roy's card), placeGroups.
  situation/contract.js     THE CONTRACT STEP: fillContract after the mapping (build and weekly) — the empty places asked
                            by group (grow.writeContract, prompts/situation_contract.md), odds, nodes, mapping, one more
                            round; quiet places kept with their reason.
  situation/scenario.js     THE SCENARIO READ (§8.7 2): a branch fixed as happened, everything scored again (targets and
                            the parts' companies), the chain in plain words (one Sonnet call), kept per run and branch —
                            POST /api/situation/scenario; the board's "What if it happens?".
  situation/flags.js        THE NETWORK'S OWN FLAGS (§8.7): weekly after a scheduled run — move (≥15 pts, called or not),
                            jump, woken, heat, below, crisis / upside (a market or sector row's chance of a LARGE move,
                            its `tail`, ≥ 25% or +10 pts; coverage §6) — a line each (one Sonnet call) → situation_network_flags;
                            GET /api/situation/flags. companyFlags.themeHeat = a theme heating up (§8.7 3).
                            moveBase(part): a company's move measured from the week's weekly score (scores_week) while the daily score moves on.
  house/calibration.js  A WRITER'S OWN ODDS CALIBRATED — ONE STEP (one-source.md §2.2, step 6; moved from prometheus/):
                            Platt scaling on the writer's resolved questions' raw odds (`p_raw`, situation_forecasts by
                            `writer`), recent weighing more, shrunk by n/(n+60), applied from 40 resolved questions; WRITERS
                            prometheus + proteus, one document each in `situation_calibration` (`_id` the writer; the one
                            before kept, `off: true` stops it; a reader loads the source's). calibrate(p, params),
                            calibrateAnswers (summed back to 1), paramsOf / loadCalibration(writer) — a run's start —
                            refitCalibration(writer) — the writer's grading pass. Migration: scripts/migrate-one-calibration.mjs
  situation/building.js     WHAT IS BUILDING (building.md, 2026-12-07): one judged read across every contract, both ways.
                            A REGISTRY of readers (registerReader; registerDefaults: network targets, companies'
                            weekly scores, the house's trades, its setups) → one series shape (normalize) → a model's
                            judgement a kind (prompts/situation_building.md) → code's check (checkFinding: direction
                            and every cited reading) → `building` flags in flags.weeklyFlags. A new contract = one reader.
  situation/questionStore.js THE QUESTIONS' DOORS (one-source.md §2.9, step 8 move 1): readCompany(filter) over the one query
                            (companyQuery — in companyNetDb.js, the light module, re-exported), readCompanyNode, readNode
                            (company side, then the head), readHead / headNodes, insertCompany, replaceCompany, updateCompany
                            (guarded); HEAVY, OPTION_FIELDS. Every company-side reader and writer comes through it; the main
                            network's pipeline and run views read and save RUNS through store.js
  situation/followups.js    FOLLOW-UPS, ONE RULE (one-source.md §2.6, step 5): FOLLOW_UP_MIN_P, MAX_DEPTH (grow.js
                            re-exports them), depthOf, openBranches (a live answer at 20%+ under the depth limit with
                            no live follow-up and no `ends`) — read by Prometheus's book + hand-in, Proteus's check and the
                            event register (owners' gaps → follow_up_gap wakes). A parent leaving: propagate.dropOrphans on
                            every layer (companyParts.dropFallen too: a follow-up under a gone question is dropped)
  situation/links.js        THE ONE LINK WRITER (one-source.md §2.3, step 3): checkLinks (model.checkLink, once a branch pair, one
                            way — `up: true` the one exception, a Proteus link back up to the house's question; stamped `by`),
                            addLinks (a part's links checked against both ends and the part as it stands, $push), pullLinks
                            (by writer and node). network.linksFor's answer goes through checkLinks; Prometheus's commit,
                            runParts' new main links and Proteus's writeNetwork write through addLinks
  situation/answers.js      THE ONE ANSWER PATH (one-source.md §2.7, step 2): answerNode (propagate.resolve on one node — the
                            answer's one shape), answerStored (a company-side node answered over the node as read — still live,
                            unchanged — then graded by grades.gradeNodes, a base rate beside; Proteus's grading). The main
                            network's answers are saved with their run; runParts writes its batch the same guarded way.
                            THE ONE WRITE PATH is odds.toNodes → model.checkNode (`ids` a re-set node keeps, `extra` a layer's
                            own fields, LAYER_FIELDS the checked ones a layer may set). odds.mapOntoThemes: THE FOCUSED THEME
                            PASS (each theme mapped alone over the live / resolved questions, replacing its effects) — after a
                            bulk re-map (remap-both-sides, rescore-network --map-themes; absolute-odds.md §3b).
                            industries.answerCheck: what every mapping asks again — ONE SET and ONE WAY (oneWay)
  house/grades.js       ONE GRADING SYSTEM (one-source.md §2.8, step 1): QUESTIONS — every layer's answered question as rows
                            of situation_forecasts (questionRows; nodeRows for the company side: writer company / prometheus /
                            proteus, first odds as published, p_raw and a base rate beside), gradeNodes (runParts, once a row),
                            THE ONE SCORER nodeScores (Brier vs equal odds, calibration, vs a base rate), questionCard (per writer,
                            per layer); CALLS — every writer's graded call as one row shape in situation_call_grades (callRow:
                            side, benchmark, edge, right; unit return or R), callSummary (per writer); gradesCard → GET
                            /api/situation/grades (admin). Migration: scripts/migrate-one-grades.mjs
  situation/companyGrades.js the company calls FROZEN weekly (callRecords → callRowsOf: two open rows of grades.CALLS, m3 / m6)
                            and graded at 63 / 126 bars on the company tick — since 2026-12-08 on its OWN return (`measure: 'own'`;
                            the basket's return and the excess beside it), older calls against their basket — stored
                            (gradeCalls: the engine keeps ~280 bars a company; a call whose bars rolled off is `lost`).
  situation/networkView.js  HOW THE HOUSE SEES A NAME (forecast-view.md §5) — the ONE read replacing Pythia's for every
                            reader: networkViews(symbols) → the company's own call (open part), its GICS baskets nearest
                            first, its live themes, near + far; leadCall / viewLine. Latest run kept per run_id; never throws ({} / null).
  situation/forecast.js     THE FORECAST VIEW (forecast-view.md §2) — the network's results for EVERY user, read-only:
                            forecastView (note, flags, market, industries by sector — colour = win − lose over the open
                            questions, themes, the lists + timing record), industryStory(code),
                            companyStory(symbol); writeNote (Opus; STORYLINES + companies in focus, shapeNote; the
                            company layer's branches ahead) → situation_forecast_notes (after each scheduled run,
                            watch.js; admin POST). Routes api/forecast (requireAuth only); prompt situation_forecast.md.
                            bookRead({window}) = THE FORECAST FOR A BOOK (atlas-on-network.md step 1): one window, the
                            market + sectors, the calls to win / lose with their drivers, stories shared by 2+ calls,
                            the kept sensitivities — Atlas's get_forecast view 'book' (tools/forecast.tools formatBook).
                            companyStory's `story` (forecast-view.md §2b): companyStory.js's paths + the part's stored text.
                            THE ODDS DAY BY DAY (2026-12-08): oddsSeries (one point a day, win / lose), oddsPath (companyStory `odds_path`,
                            the company's scores — COMPANY_SCORES + the parts' — or its group's), groupOddsPath (industryStory `odds_path`).
  situation/companyStory.js A COMPANY'S STORY (forecast-view.md §2b): companyPaths (pure — what could lift / sink it, each
                            answer's chance, size, timing, date, why, watch; the open questions) and writeStories (one
                            Sonnet call a part, prompts/situation_company_story.md → part.stories; runParts weekly and
                            userQuestion's company build). groupPaths — the same lines for a GROUP (industry, theme,
                            sector as a whole) from the main network; one mechanism (pathLines) for both.
  situation/groupStory.js   A GROUP'S STORY (Roy, 2026-12-08: "the same as with companies"): groupStoryTick — after each
                            weekly / build run, one call a sector (themes one; prompts/situation_group_story.md), stored
                            by code in `situation_group_stories`; its own loop on the network's gate, a fails guard.
                            forecast.industryStory returns `story` { text, written_on, up, down, questions }.
  house/sourceDb.js         WHERE THE HOUSE'S DATA LIVES (forecast-view.md §8b; moved out of situation/ 2026-12-13): situationDb()
                            for every module of the house's work; SITUATION_SOURCE_DB set (prod: axl_dev) → situation_* AND
                            network_* (isHouse) on that database READ-ONLY, the rest here; situationWriteDb() the named writes
                            to the source (a user's confirmed question, a pick); readsElsewhere() keeps the loops off.
  house/dates.js            realDate, KEY, etToday — the small shared rules (the old network's modules re-export them).
  house/                    the house's shared pieces out of the old network's folder (2026-12-13): sourceDb, dates, grades,
                            calibration, companyLook (its lookTick on monitoring/houseLayers), themes.
  tools/longRunReturns.tools.js  get_long_run_returns (Atlas): longRunReturns.service formatted, each block shown, what is
                            left out said.
  api/photos/               GET /:key a subject's stored photo (a day's browser cache; 404 → a plain tile); POST /:key (admin)
                            `{ name, about?, query? }` replaces it.
  api/situation/            the board's API: GET /access → { ok } for every signed-in user; the rest behind the allow-list
                            gate (404 off it): GET / (latest run whole + runs), /runs/:id,
                            /nodes/:id/history, /scorecard; POST /nodes/:id/override (admin) → review.overrideNode.
  engineDb.js               THE rule for which database aether-engine writes (AETHER_DB, else Node's own) —
                            shared by every desk that reads what it wrote
  manualNotify.service.js   broker-less entry/exit FillCards → social chat (embedded price/qty confirm)
  tradeNotify.service.js    notify+route cards → social chat: entry_confirm (paper/live idea entry)
                            + queue_ready (the market-open nudge, from Axl) + setup_invalidation /
                            setup_manage (Talos, from Mentor). Pure builders + thin postCard
                            wrappers; card is the alert, existing UI is the destination. A few
                            builders here have callers only under archive/ and emit nothing.
                            entry_confirm carries a `note` (passed_earlier | off_hours | null) for scheduled entries
                            A card WITHOUT `actions` is a statement, not a request (ran_away /
                            invalidated_fyi) — no buttons, no pending lifecycle
  push.service.js           WEB PUSH — the SECOND delivery of every chat message, to the user's
                            devices (web-push, VAPID). chat.service's one `_deliver` step does socket
                            + push for a bot card AND a human DM; nothing else calls it. The
                            notification is the message: the desk's brand as title, the card's line
                            as body, the card's subject as `tag` (a fresher one REPLACES the stale
                            one on the device — the cards' supersede rule, on the OS). The server
                            sends to every device, ALWAYS: presence is a device fact — the worker
                            (FE src/sw.js) stays quiet when the app is focused there. Never throws;
                            a 404/410 drops the subscription, anything else keeps it. Off without a
                            key pair — every card still lands in chat
  positionManage.service.js THE HANDS of in-position management, shared by every desk: resolve the
                            broker links, fan the accepted action across ALL accounts (amend stop/TP,
                            partial/full close), write position_state once and the `manage` journal
                            row with it (manageApplied → repo.update's journal seam). Kind-BLIND — the caller
                            passes `entity` (owns position_state) + `holder` (owns brokerOrders); for a
                            setup they are the same doc, and the split exists for kinds where they
                            are not. brokerEntryPrice (2026-10-21): what the broker actually filled,
                            size-weighted over the accounts, in the plan's price space — Talos stamps
                            the fill from it, not from the plan's leg
                            Execution contract: move_stop{new_stop} take_partial{size_pct}
                            exit_now{}. MANAGE_VERBS is a GATE as of 2026-09-29 — applyManage asks
                            it before anything else, on every venue. It never did, so the set was
                            documentation and each desk's own copy was the only check; an
                            unrecognised verb reaching executeManage fell past every branch onto the
                            unconditional full close. let_run went the same day (Talos dropped it
                            2026-09-17 — moving a target is an edit of the plan, not a monitor act;
                            neither database held a row). Each desk translates its own dialect in
  houseChange.service.js    THE CARD WHEN THE HOUSE'S PLAN BEHIND A USER'S SETUP CHANGES (network-ui.md 9, 14): onHouseSetups
                            (Proteus's save / retire → each open setup with `house` on the old doc: a redraw or retired card,
                            the change kept on the setup), answerChange (confirm: re-sized redraw / targets + Talos's move_stop /
                            close / exit_now; dismiss: kept). POST /api/setups/:id/house
  talos.handoff.service.js  Mentor's half: POST /api/setups/:id/action → accept (move_stop|take_partial|
                            exit_now) or dismiss. Translates Talos's {stop,why}/{leg,quantity,size_pct}
                            into the contract above — the partial's size is the WATCHED TARGET's own,
                            resolved by the monitor, never a fraction the model chose. `add_leg` →
                            `confirm_order` (it is a parked ORDER, not a manage action — accepting
                            here would place the size twice)
  journal.service.js        the monitor journal's ONE owner — appendJournal / listJournal over the
                            `journal` collection (index {entityId, at:-1}; newest first, cursor on
                            `at`; no cap, no TTL). Left the entity document 2026-09-17: at one row per
                            candle `monitor_state.timeline[]` could neither ride the envelope every
                            list fetch carries nor keep its cap of 50. Writers: dueLoop.makePersist
                            (the monitor's row) and entityRepo.finalizeClose (the close line);
                            reader: GET /api/setups/:id/journal. monitoring/monitorJournal.js builds
                            the row, this file stores it
  pendingAction/            the OFF-HOURS QUEUE (docs/architecture/off-hours-queue.md). RULE: nothing
                            executes off-hours, paper included — a decision confirmed while the venue
                            is shut is queued, not fired and not lost.
                            executionGate.js  THE market-hours gate. deferIfClosed() → proceed, or
                                              queued + do not touch the broker. Replaced five call
                                              sites that each decided hours policy and disagreed
                            pendingAction.repo.js  `pending_actions`: the record (an intent with no
                                              entity of its own). enqueue is idempotent per
                                              (user, entity, verb); transitionFilter is the guard
                            originRegistry.js  execute + cancel per origin (portfolio_item, setup,
                                              idea). Keyed, not a switch; the gate REFUSES
                                              to queue an unregistered origin. `_byDecider` splits
                                              a review's exit from a MONITOR's — both spell `exit`,
                                              but a monitor's can be a slice, and running that
                                              through _exitItem would liquidate the position
                            pendingWork.service.js  listWaiting = the one read unioning queued actions
                                              + entities awaiting_confirm into one row shape
  thread.service.js  thread.util.js   unified subject-bound conversation threads
                          (`threads` collection). A conversation gets a threadId at the
                          start (subject-independent), is saved as a `draft` once it crosses
                          the agent's substantive floor (thread.util.isSubstantive over the
                          agent's emitted phase — NOT content), TTL-expired + LRU-capped, and
                          is `linked` to its artifact (idea/portfolio/scan) on generate.
                          Since phase 9 (2026-10-20) only Pythia's panel writes here (Aether's went 2026-11-18)
                          (saveDraft · linkToArtifact · discardThread); every other desk's old
                          threads were moved onto their entities (scripts/migrate-unified-chat.mjs).
                          Deleted when those two panels move onto the session (plan D1).
  session.service.js  session.util.js   the unified chat's session store: `sessions` (header — scope,
                          status, floor, agentState, summaries, links, seq) + `session_messages` (one row
                          per timeline message, per-session seq; an assistant row may carry `tools`, the
                          session.util.toolTrace of the calls behind it). setWaiting (2026-11-14): the header's
                          `waiting` map — one entry per read the build waits on ($set / $unset of a sanitised
                          slot, `since` kept), broadcast whole as session_state and replayed (sessionChannel);
                          the frontend's readWaiting draws one status row each. ONE active per user per scope; "new"
                          archives it; no TTL, no cap. session.util.segmentOf = one agent's context line
                          (its own turns + hand-offs addressed to it). Factory over getDb (memDb-tested)
  sessionEvents.js  sessionChannel.js   the unified chat's live channel ON THE EXISTING WebSocket (chatWs): the
                          store pushes session_message / session_removed / session_state on every change; a running
                          turn streams session_delta + session_turn (turnEmitter keeps its text so far); session_sync
                          { sessionId, afterSeq } is answered with a replay to the asking socket (chatWs.onClientEvent)
  agentContext.service.js  sealed agent context: `agent_contexts`, one row per {userId, kind, entityId,
                          agent} — an agent's conversation kept with the entity it produced (setup, scan,
                          coverage, portfolio, industry_view). Per user even on a house entity; a second
                          seal appends; newest 200 messages kept
providers/
  anthropic.provider.js         THE ONE Anthropic call path: streamAnthropicWithTools — the request → tool
                                → request loop, adaptive thinking + effort per model (_thinkingConfig, with
                                THINKS_BY_DEFAULT for Opus 5.5 / Opus 5 / Sonnet 5), the cache-breakpoint walk, and
                                _noteStop, which logs a max_tokens or refusal stop with the model and the
                                stop_details category. The model is the caller's (llmModels resolves it);
                                there is no second default here. The non-streaming twins were deleted
                                2026-09-16 with no caller. (OpenAI SDK is used directly, transcribe only)
                                callAnthropicStructured (2026-11-19, Echo's map — deleted 2026-11-30; the situation network's since): one STREAMED beta request whose
                                answer is JSON in a schema (output_config.format), server-side fallback on — returns
                                { data, model SERVED, stopReason }; data null on a refusal, cut-off or bad JSON.
                                The LANDING ROUND (2026-09-20, both loops): the last of maxContinuations
                                runs with tool_choice none and TOOL_BUDGET_LANDING (llmStream.util) on
                                the final tool results, so a turn still reading at the cap lands as text
                                instead of throwing the whole turn away. `client` is the test seam.
                                `onBudgetSpent` (2026-11-12, both loops): called when the landing round runs — the desk
                                marks the turn `cutShort` and the chain runner carries it on (argus-rework.md §2.2)
  openaiCompat.provider.js      THE ONE OpenAI-format read loop (2026-09-20) — how a non-Anthropic Talos
                                CANDIDATE is read (assess.shared TALOS_MODELS, provider 'openai-compat').
                                Same prompts, same tool kit and runner (makeAssessToolRunner), same
                                parse; translated here and only here: tool schemas, tool_calls →
                                tool_use, tool results (an image cannot ride in a `tool` message — it
                                follows in one `user` message), usage. ENDPOINTS = which account:
                                'openrouter' (one key, most vendors — every candidate since 2026-09-20)
                                · 'mistral' (their own API; no web plugin there, so no model rides it now).
                                The read (Talos) gets web_search as the GNews function stand-in;
                                no cache markers, vendor-default thinking.
                                Asserts response.model — a substituted model is an io failure, never
                                a wrong candidate scored as the right one. Ships as the adapter if a
                                candidate wins; until then admin-only via the profile's Monitors card.
                                ALSO the desks' streaming twin, streamOpenAICompatWithTools — same
                                signature as streamAnthropicWithTools (tag suppressor, _runTool,
                                onToken/onToolStart/onReasoning/onUsage), tool-call deltas folded by
                                index, web_search → OpenRouter's `openrouter:web_search` server tool on the
                                first SEARCH_ROUNDS (3) rounds of a turn (2026-10-11; the GNews stand-in elsewhere),
                                and OpenRouter's charged `usage.cost` is what the ledger books. Bound per MODELS entry
                                (llmModels _candidate: Luna, Qwen3.7-Plus, Mistral Medium 3.5, and since 2026-09-21
                                Qwen3.7 Flash, DeepSeek V4.1 Flash, Gemini 3.8 Flash —
                                adminOnly) with its endpoint + wire slug
  yahoofinance / massive / finnhub / fmp / fred / sec / gnews / binance / usaspending
                            EVERY JSON call rides services/http.util.getJson — timeout per attempt, the
                            request meter, typed err.status + err.body, a jittered retry on 429/5xx.
                            chartImg (a POST for a PNG) is the one exception. Nothing imports axios
  yahoofinance.provider.js      The QUOTE fallback (FMP-first via getFmpQuoteYf), the candle fallback for what FMP
                                does not carry, and the three reads only Yahoo serves (short interest, options
                                context, the chart feed). getQuotes is a LOOP, not a batch endpoint — none exists
                                on this tier — bounded at QUOTE_FANOUT (8) since 2026-09-27: it was
                                Promise.allSettled over every symbol given, so a 116-name board meant 116+
                                simultaneous requests (two per symbol when FMP missed) against a key the paper
                                loops already hold at 45-85/min. That sweep starved the calendar call beside it
                                and answered "quote unavailable" for half a board, which a model reads as
                                untradeable. A FAILED read and an UNCOVERED symbol are now different lines, and
                                the failure says it is not a fact about the symbol. Measured after: 116/116
                                priced in 5.3s, no failures. `deps` is the test seam
  fmp.provider.js               Starter plan: getFundamentals (valuation+analyst+ETF look-through; + the latest quarters and
                                balance sheet, getFinancialSnapshot, since 2026-12-03), getPeerMultiples (stock-peers, each
                                peer's forward multiple), ntmOf (next 12 months from the annual estimates), getEarnings(Calendar),
                                screenCandidates (company-screener; a GICS sector is translated first — normalizeScreenFilters), getMacroSnapshot + getMacroRaw (treasury/econ/sector);
                                getSectorSnapshot / getMarketMovers / getAnalystActions (Argus discovery feeds);
                                getAnalystEstimates / getPriceTargetConsensus / getGradesConsensus + getGradesHistorical /
                                getHistoricalMultiples (Analyst consensus + valuation feeds, P2);
                                getSectorRaw. readCalendarWindow is THE calendar read both earnings-calendar
                                functions go through: FMP caps a response at 4000 rows AND TRIMS FROM THE END, so a
                                3-month ask used to come back holding only Nov 5 onward with nothing saying the
                                nearest six weeks were missing. One request whenever one is enough (the shared 30-day
                                window is 1750 rows); a window that comes back AT the cap is halved into DISJOINT
                                spans and re-asked, recursively, each half cached under its own key. Measured after:
                                9055 rows from 2026-09-28. The LLM string's own 40-row cap now says "the 40 soonest
                                of N" — the same silent-hole bug one layer up.
                                fmp.price.provider.js = live quote + candles (paper feed); week/month
                                aggregated from daily EOD via groupOhlcByPeriod (FMP has no native week/month endpoint).
                                candles.provider (the router) holds its FALLBACK to the bar asked for: Yahoo has no
                                2hr/4hr and answers 1h, so those fold into session bars there (barBucketOf, 2026-10-21)
  chartImg.provider.js          chart-img (TradingView) PNG — now the FALLBACK behind the own-chart
                                renderer (services/chartRender); still primary when OWN_CHART_RENDER=false
  ctrader.provider.js  ctrader.session.provider.js (getTrendbars + trendbarToOHLCV)  ctrader.ws.provider.js
  ibkr.gateway.provider.js  TWS-socket client to a local IB Gateway (the Client Portal REST provider was deleted 2026-09-15)
  mongodb.provider.js       getDb() — ONE MongoClient per process: concurrent first callers share the
                            in-flight connect (the boot fires ten un-awaited index ensures; until
                            2026-09-16 that was ten clients, nine orphaned). closeDb(), getDbName(),
                            stripId/stripIds; _setClientFactory is the test seam
monitoring/
  preflightEntry.js         the arm-time "is the entry level ALREADY held?" check. Two evaluations
                            of the same tree — a STATE read and an EDGE read — because the monitor
                            fires on a rising edge, so a breakout that happened before the arm can
                            never fire and the entity sits at `looking` forever. Lifted out of
                            minos.monitor.service when Minos was DELETED (2026-08-18); its other
                            export, resetIdea, only cleared Minos's own Map and went with it.
                            Best-effort: every failure path returns not-satisfied so the arm still
                            proceeds. NB the `idea` KIND is untouched — it is the execution tier.
  (One monitor moved to archive/monitoring/ on 2026-08-18 with the desk it served — see
   archive/README.md. Its two shared helpers, _allText and _formatEventRisk, stayed behind in
   assess.shared.js because Talos imports them.)
  talos.monitor.service.js  Talos — the Mentor-setup loop (own tick, kind:'setup'). TWO BRAINS, ONE LOOP:
                            pre-entry readiness, past-entry management (_managePosition). A scenario's
                            break/runaway close is setup.schema breakRung (2026-11-14): its range's rung, capped at
                            1hr for a day trade (BREAK_RUNG_MAX — the stop is drawn on the hour chart); an unnamed
                            thesis day trade paces on THESIS_PACE_DAY (1hr / 15min), and assess.shared
                            lensLine(mode, horizon) tells the model strength on the 15m / 1h. THE LOOP ONLY:
                            wake handlers, scheduling, writes and the injectable IO. THE RULE (rebuilt
                            2026-09-17, docs/design/talos-per-candle.md): a model call only on a
                            condition the user wrote in words. It wakes on each candle close of the
                            rung the model chose, and ahead of it when a price guard fires; reason =
                            expiry_review | guard | first_look | candle. A WAKE IS NOT A READ since
                            2026-09-23 (docs/design/talos-two-tier.md): talos.tiers routes it to the
                            EXPENSIVE read, a CHEAP one, or nothing — 78% of wakes needed no expensive
                            read on the 95 recorded. Every expensive read stores what paces the next
                            (monitor_state.expensive_due, from `next_expensive_in`) and what the cheap
                            passes check meanwhile (monitor_state.watch; null = sleep), both rewritten
                            whole like guards. The ENTRY GATE is the verdict alone — `_applyVerdict`
                            acts on `enter` with no zone under it and takes the leg from `firingLeg`. Cheap and free come first: the SCENARIO gate (which PREMISE price
                            reached — a fired guard resolves to its own zone, _hitFromGuard, because
                            the spot check a minute later may have missed the crossing) and the
                            validity gate (close, not touch — it can only KILL). In position it reads
                            only if a leg is WATCHED (setup.schema.watchedLegs); a position of plain
                            levels is stamped monitor_state.dormant and excluded at the QUERY. The
                            verdict is held to allowedVerdicts(watched); a take_partial is sized from
                            the leg, an add_leg needs a watched pending leg actually printing. No
                            cadence: next_check_at = nextCandleCloseMs(rung) + READ_LAG_MS (30s). No
                            reads off-hours (the fill stamp and the expiry review are the exemptions).
                            Talos NEVER executes — every verdict is a card the user confirms
  guardSweep.service.js     Talos's tier 0 — the FREE wake. Every config.guardSweepIntervalMs it prices
                            every open-market setup once (quoteMapForSymbols, one call for the whole
                            set) and tests each armed guard {price, direction, means} against the
                            RANGE since the last sweep (guardFires) — a level touched and left between
                            two looks still fires. Writes nothing but `woke_on` + next_check_at = now;
                            the loop's wake reads what fired. Skips shut markets. The time term and
                            its backstop went 2026-09-17 — the candle close is the timer
  monitorJournal.js         the journal ROW: journalEntry(reason, opts) is the one builder for every
                            line — a read (first_look | candle | guard | expiry_review | limit_order |
                            limit_disarmed) and the code-written events (entry | invalidation | exit |
                            pre_active | manage). Carries rung, price, verdict, note, the conditions checked,
                            the tools pulled, the guard that fired and the guards armed now. Non-read
                            wakes write nothing. Storage is services/journal.service.js
  monitorSchedule.util.js   the persisted cadence entry.monitor and exit.monitor SHARE — poll/timeout/
                            min/idle constants, the ISO next-check stamp (floored at a minute) and the
                            sleep-until-open arithmetic. Two loops that must agree on when a document
                            is due; they used to carry a copy each. Talos is NOT a caller (it has no
                            cadence — its next wake is a candle close)
  talos.tiers.js            WHICH TIER a wake runs on (2026-09-23) — pure, no IO, no clock. tierFor →
                            'expensive' | 'cheap' | 'sleep'. Never triaged, whatever read_mode says: a
                            first look, an expiry review (a DECISION, not a "did something happen" —
                            the 95-read replay's one missed action was a let_expire slept through) and
                            a fired guard (the read's own alarm). Else the countdown the last expensive
                            read set: elapsed → expensive; inside it → cheap when a `watch` was
                            declared, nothing when it was null. clampExpensiveGap floors at 1 (the safe
                            direction for a field the model may not fill) and caps at 24 — the only
                            backstop for a setup whose completion has no price to guard
                            OFF SWITCH (2026-10-21): config.talosCheapTier (TALOS_CHEAP_TIER, opt-in) —
                            off, EVERY candle wake is the full read (sleeps too — the countdown and watch
                            route nothing, and the prompt drops them: talos.assess oneTierPrompt). The
                            replay that turned it off: scripts/eval/talos-replay/cheap-tier-replay.mjs
  talos.cheap.js            the CHEAP read (2026-09-23): one model call, NO tools, no vision, its own
                            model knob (TALOS_CHEAP_MODEL, default Haiku 4.5) and its own ledger key
                            (`talosCheap`). Answers is-it-fired + should-the-expensive-read-run, three
                            valued per condition — fired | not_fired | unknown, and `unknown` is the
                            point: a numbers-only pass cannot tell whether a push below a level FAILED.
                            normalizeCheapReply is where the safety lives — fired, unknown, an off-menu
                            state, a condition the model skipped, junk, a dead provider and an
                            unparseable reply ALL escalate; the model may ask for a read but can never
                            decline one. No verdict vocabulary, no guards, no order ever placed off it
                            OFF by default since 2026-10-21 (talos.tiers). cheapWatch reads the rung the
                            expensive read declared from monitor_state.watch (it read a top-level field
                            nothing writes until that date)
  talos.gates.js            its PURE tier, split out 2026-09-15: the zone/scenario gates (thesisGate — a thesis
                            level is at it from there on, the nearest of several, 2026-11-02), guard
                            resolution (_hitFromGuard), the in-position arithmetic (rMultiple /
                            computeMetrics — R, MAE, MFE for the read and the UI), the validity + breach
                            machinery, and the condition/cost ledger (normalizeConditionResults,
                            latchPatch, costPatch). No IO, no clock beyond an explicit nowMs.
                            positionGate / reviewDue went 2026-09-17 — nothing decides WHETHER to read
                            any more, only whether a leg is watched
                            ripeStepDown (2026-10-21): a  the read calls RIPE (only the trigger left)
                            moves the next look to the finest pace rung, the next close, and an entry
                            guard at the firing leg — the code decides the pacing, the model only says ripe
  talos.assess.js           the setup read (readiness + in-position). Conditions are PROSE with a
                            weight/mode, graded one entry per declared id — the model goes and checks
                            them with the shared assessTools kit rather than being pre-fetched at.
                            EVERY READ OPENS CHEAP: candles on its rung + reference quotes + memo +
                            what it armed, NO IMAGE (openingContext); the chart, indicators, structure
                            reads, correlations and the web are TOOLS it calls when the numbers cannot
                            answer, and _runRead returns the calls it made (_tools) for the journal
                            row. One prompt core (_CORE) with a pre-entry and an in-position tail; the
                            in-position menu line is generated from allowedVerdicts so the prompt
                            never offers a verdict the monitor would refuse. TIMEFRAME IS THE MODEL'S
                            CHOICE: it returns `next_timeframe` (held to setup.schema `paceRungs`,
                            stored on monitor_state.timeframe) and the next read OPENS there —
                            openingRung, falling back to the PREMISE `timeframe`. There is no
                            next_check_min and no clock: the close is the timer. Since 2026-09-23 the
                            derived `ladder` is gone — READING is unfenced (any rung, any time) and
                            what a setup constrains is the rung it is PACED on (authored `pace_rungs`,
                            never empty). The opening block now carries INDICATORS computed from the
                            bars already fetched (assess.shared indicatorsText, through the same
                            _formatIndicator get_indicators uses, so the two can never disagree) —
                            0 of 71 recorded reads had declined to pull a tool. Model default Sonnet, thinking off
                            (assessRouting) — the saving was the image, not the model. A stored
                            `talosReasoning: high` is capped to `low` (ASSESS_MAX_EFFORT, capEffort
                            in assess.shared); the system block carries the 1-HOUR cache marker
                            (assessSystem / ASSESS_PREFIX_CACHE — tools+system are identical for
                            every setup and the candle pacing outlives the 5-minute default); the
                            tool runner's ctx.onUsage books a tool's own model call (the vision reads).
                            _runRead is a wrapper over _readLoop that fills a `trace` and, under
                            TALOS_RECORD_READS, hands it to the recorder after the answer is in.
                            WHICH MODEL: assessRouting (assess.shared) — since 2026-09-21 EVERY setup,
                            the admin's included, reads on the HOUSE Talos model (houseModels.service
                            `talosModel`) resolved against TALOS_MODELS, the monitors' OWN registry
                            (not llmModels' chat MODELS), else Sonnet 4.6. There is no per-user model
                            key; the user document is still read once, for the effort cap. Sonnet 5,
                            GPT-5.6 Luna, Mistral Medium 3.5, Qwen3.7-Plus, Qwen3.7 Flash, DeepSeek V4.1
                            Flash, Gemini 3.8 Flash are the CANDIDATES the admin's one Models card offers. _readLoop branches once on `provider`: anthropic
                            → the loop here; openai-compat → providers/openaiCompat.provider.js. The
                            result carries `_model` beside `_tools`, and the journal row + the
                            last_assessment record say which model made the read
  talos.recorder.js         the replay eval's input (docs/design/talos-replay-harness.md), 2026-09-20.
                            Opt-in (TALOS_RECORD_READS): one JSON bundle per read — the exact
                            system/user text, the finalized tool list, the whole trajectory (tool
                            calls + results, PNGs included, cache markers stripped), routing, per-round
                            usage, the verdict, every scenario (the label is target-before-stop
                            arithmetic redone from here) — plus a DATA PACK fetched AFTER the read:
                            raw candle rows for every symbol in scope × every PACKED rung (packRungs
                            — the premise, the rung read on, any paced rung; deliberately not every
                            rung in scope, which a pack cannot afford), the quotes. BUNDLE v2
                            (2026-11-18, the M0's 512 MB): no chart PNGs in the pack — a replay draws
                            them from `pack.bars` with klineRender's renderCandlesImage — and the system
                            prompt + tool list stored ONCE per version in `talos_prompts` (the bundle
                            carries prompt.systemRef / toolsRef; on disk `<dir>/prompts/<ref>.json`).
                            ~170 KB → ~45 KB a read. Fire-and-forget, every
                            fetch guarded (a bad cell is a null + an `errors` line), never throws back
                            into the read. userId is HASHED. Two sinks (TALOS_RECORD_SINK): `disk`
                            → TALOS_RECORD_DIR/<day>/<readId>.json (gitignored — bundles are live
                            plans); `mongo` → the `talos_reads` collection, for the deployed instance
                            whose disk does not survive a deploy. scripts/eval/talos-replay/
                            pull-reads.mjs brings the Mongo ones down into the disk layout
                            (--db=test from the laptop, prompt pieces too) and stamps them `pulled`;
                            slim-reads.mjs turns PULLED v1 records with a copy on disk into v2 in Mongo
                            (dry run unless --apply) — 2026-11-18: 388 reads, 98 → 46.8 MB
  dueLoop.js                the wake-up chore every monitor is built on: find what is due, CLAIM it
                            against a lease, check it under a timeout. THE LEASE IS THE SUBTLE PART —
                            withTimeout ABANDONS a slow check but cannot cancel it, so without one the
                            next tick re-selects an entity whose check is still in flight and fires it
                            twice. Shared by Talos, exits, coverage and the industry views. `statePath` is what lets
                            the research loops ride it (they schedule under `monitor.*`, entities under
                            `monitor_state.*`) and `kind` is OPTIONAL because their collections hold one
                            thing and carry no such field — passing one selects nothing, forever,
                            silently. `afterTick` is for a budget spent ACROSS the due set
  entry.monitor.js          the ENTRY loop — what an armed entity's `looking` status has always
                            claimed ("a monitor is watching for entry") and, between Minos's deletion
                            and this, nobody did. Evaluates on a RISING EDGE against `entryFloorAt`
                            (requireHeld), so a level already true at arm time does not fire — which
                            is what preflightEntry warns about instead. On trigger: `hit`, an order
                            plan, a confirm card — or `awaiting_market` off-hours, silently, because
                            the market-open sweep owns that card. Manual never gets a plan. A PURE
                            SCHEDULED entry (every leaf a time leaf) is exempt from the market gate:
                            the clock fires it, not the tape. `clearsEntrySchedule` is exported here
                            and called by tradeIdeas.updateIdea — arming must clear the persisted
                            cadence or the loop sleeps through the arm
  exit.monitor.js           the SOFTWARE exit tier's loop — the caller positionMonitor.checkPosition
                            lost when Minos was deleted (2026-08-18), and did not have again until
                            this. Kind-BLIND like marketOpen, because the work is written by more than
                            one kind (idea, portfolio_item, either of them manual) and a loop tied to
                            one desk dies when that desk is archived. Excludes `setup`: its zone exits
                            rest at the broker, checkPosition cannot read a zone, and Talos already
                            claims the same schedule field — two claimants would push each other's
                            wake-up forward until the loser stopped running. hasMonitoredWork
                            pre-gates BEFORE any IO, because this loop sees every open position in the
                            app and almost all of them are protected entirely by resting orders
  positionMonitor.js        what exit.monitor drives, and the one place a monitor can send a closing
                            order: evaluate the residual stop/tp legs and any additional entries for an
                            open position, then close at the broker — or QUEUE for the open, or alert a
                            manual holder to close it themselves. NOTHING EXECUTES OFF-HOURS, paper
                            included. executeDeferredClose replays a queued close through the very same
                            closer, so an overnight stop and an in-hours stop place identical orders
  themis.monitor.service.js (was portfolio.monitor) due-review NOTIFY-only; runs the non-LLM
                            pre-check computeReviewSignals → enriches the bubble + payload with triggers[]. TRANCHES
                            (atlas-on-network.md 6d, M5): the first check in position starts the book's entrySchedule
                            clock; a due tranche (entrySchedule.dueTranche) rings ONCE as its own `portfolio_tranche`
                            card (Confirm / Wait a week), paused and said when the market has a crisis flag on the
                            book's window or on a HELD sector (readNetworkFlags, no model). Only non-note triggers
                            ring and make the signature (networkTriggers.ringing)
  marketBrief.notify.js     the daily market-brief OFFER: one card per user per weekday (12:00 UTC,
                            MARKET_BRIEF_OFFER_HOUR_UTC; MARKET_BRIEF_OFFER=off disables). Posts the
                            OFFER, never the brief — the confirm builds it, so the fan-out costs no
                            tokens. Dedupe reads the posted cards themselves (listCardRecipientsSince),
                            so a mid-fan-out restart resumes instead of double-posting. The confirm
                            takes the user to AXL and streams it there; the brief never lands in the
                            social chat (a page of prose in a one-line surface, with nobody to ask)
  industryView.monitor.service.js  Pythia's loops. SYNC every 6h (Mongo only): seed a pending view for
                            every measured sub-industry; bring a view forward on a NEW engine trigger
                            (revenue down two quarters / returns below hurdle / margins at a range edge)
                            unless reviewed in the last 30 days. REVIEW hourly via dueLoop: due views get
                            industryReview, at most 3 a tick, ONLY with INDUSTRY_REVIEWS=true (off, the
                            claim is handed back and nothing is spent)
  pythiaCalls.monitor.service.js  The grader — every 6h from boot, scores Pythia's logged calls at 3 and 12
                            months (pythiaCalls.gradeDue). Quotes only, no model; ungated
  echoReads.monitor.service.js, echoPipeline.monitor.service.js  (DELETED 2026-11-30 with Echo — Roy: "we don't need echo and event driven"; git history has it)
  dailyScreener.monitor.service.js  Every 5 min: the overnight STATS pass when a trading day's is due and not done
                            (runNightly), then the trader's timing read on the lists (bookTiming). The Hotlist's
                            boards it once carried were DELETED 2026-11-29. Opt-in DAILY_SCREENER
  pythiaWeekly.monitor.service.js  Every 3h: runs (or resumes) Pythia's week when the engine's latest complete
                            price run has none. Opt-in PYTHIA_WEEKLY (replaced INDUSTRY_SCREEN, 2026-10-11)
  paperFill.service.js  paperEquity.service.js
  monitor.claude.js         the monitor tier's three one-shot LLM reads — claudeJSON (a condition parse),
                            claudeText (a YES/NO verdict), claudeVision (a look at a chart) — as thin
                            readings of anthropic.provider.callAnthropicOnce, model ids from llmModels.
                            Was a SECOND Anthropic client with hardcoded ids and no usage hook
  monitor.orchestrator.js   evaluateTree: the recursive condition-tree evaluator (AND short-circuits on
                            the first failure, OR on the first success, children cheapest-first: time →
                            touch/structured/volume → indicator → news → chart) + isTimeBlocked (skip the
                            fetch when only the clock stands in the way) + the legacy flat-array shim
  monitorUtils.js           candleMs, parseYesNo, round, remainingForAccount, timeframe resolvers;
                            brokerCandleCtx + fetchCandles/buildVolumeCtx broker-candle routing
                            (primary instrument → broker candles shifted −basisOffset into authored space;
                            cross-assets/paper/no-broker → app feed)
  parsers/                  condition.parser.js, indicators.parser.js
middleware/
  auth.middleware.js        requireAuth (the session cookie → req.user, 401) · requireAdmin (role, 403)
  rateLimit.middleware.js   THREE limiters, in-memory (single-instance): apiLimiter (per IP, the
                            runaway backstop), authLimiter (per IP, credential stuffing), agentLimiter
                            (per SESSION — hashed cookie — the COST ceiling on every /stream).
                            agentLimiterCoverage.test walks the mounted streams
  securityHeaders.middleware.js  the hardening headers, written out rather than helmet (no CSP —
                            deliberately; see the file). HSTS in production only
  logger.middleware.js      `log` — one line per request: METHOD originalUrl
tests/
  unit/                     node:test unit tests — run by `npm test`
  test.*.js                 MANUAL harnesses (hit live broker/DB) — NOT run by npm test
scripts/                    ops one-offs — none run by `npm test`. Kinds: migrations
                            (migrate-*, one-shot idempotent collection/field moves — migrate-journal
                            moved monitor_state.timeline[] into the journal collection, mapping the
                            legacy reasons and dropping quiet-wake lines; run once after deploy;
                            delete-kairos removed the `call` kind's data, the kairos bot's chat and
                            renamed hermesReasoning → talosReasoning, 2026-11-10; delete-aether-events exported then dropped the
                            Aether event board's collections and the admin desk's chats, 2026-11-18), repairs
                            (repair-*, drop-ghost-*, dry-run-by-default data fixes), diagnostics
                            (check-*, verify-*, fmp-candle-parity — read-only), admin (set-admin-role,
                            create-admin-user — the latter rides userService.createUser), and dev
                            (free-port, clone-db-for-dev). tests/unit/scriptsImport.test.js loads
                            every one STATICALLY (they run on import) and fails if an import or a
                            named export it reaches has been moved — the only guard they have.
  drive-mentor-ui.mjs       DRIVES THE ACTUAL SCREEN (2026-09-29) — headless Chromium via
                            Playwright: makes the throwaway `ui-smoke` user, signs in, opens
                            Mentor, sends an opening turn, presses the confirm, screenshots the
                            gate. The FE tests mock the service layer, so nothing else exercises
                            server → controller → panel as ONE path — and every gate defect so far
                            has lived exactly there, with green tests behind it. Rebuild the
                            bundle into public/ first, and LOOK at the screenshots. A resumed
                            thread starts past the opening stage; that is state, not a defect.
  drive-argus-handoff.mjs   Argus's only remaining job, real models, NOTHING stubbed (2026-11-10): Mentor on the floor,
                            a user with no name → Mentor routes `scan` → Argus picks (on his opening turn, or after
                            ONE answer — he often asks the angle first) → `argus_pick` → the chain hands it back
                            and Mentor's chain turn names it. axl_dev only; a few cents.
  drive-assessment-ui.mjs   Drives Pythia's board (Forecasts → Assessed with the week, Themes) as a throwaway
                            trader and admin against the LIVE routes; never presses Assess now / Run the week /
                            Propose / Approve. Names every failed API read. OPEN_ROW=<industry> opens that
                            row instead of the first (how step 8's and step 4's rows were driven)
  drive-floor-lists.mjs     Drives the Floor's Lists column and Calendar (2026-10-14): the desk strip, dimmed
                            empty desks, the pinned heading in a short window, the month grid over the chat
                            (counts, the important Fed days named), a busy day's page, back, Esc. Reuses its
                            sign-in session from the out dir (sign-in is rate-limited); needs the backend
                            RUNNING the calendar routes. `node scripts/drive-floor-lists.mjs [baseUrl] [outDir]`
  (drive-hotlist*.mjs and replay-hotlist-week.mjs DELETED 2026-11-29 with the Hotlist)
  drive-thesis-followups.mjs Drives the THESIS lens (2026-11-02/03, thesis-lens-followups.md): GNRC as a bare name — the
                            deep stop offered with its date, B offered when it is taken, the risk read before the
                            limits, two scenarios with validity; NXST straight through — the away edge at the live
                            recent high. Real Mentor turns (~9). `node scripts/drive-thesis-followups.mjs [baseUrl] [outDir]`
  drive-redraw-card.mjs     Drives "revise" END TO END (2026-11-03): Talos's real wake (price stubbed) past a thesis
                            setup's away edge → the ran_away card in Mentor's chat (pending, push built) → the button
                            in the browser → the re-draw turn (entries reopened, the chart read) → a regenerate closes
                            the card. axl_dev only. `node scripts/drive-redraw-card.mjs [baseUrl] [outDir]`
  drive-saved-line.mjs      The "saved — back with Axl" line shows only on the visit it was saved in (2026-11-02).
  drive-all.mjs             `npm run drive:all` — THE WHOLE APP in a browser (2026-11-17), as `ui-smoke`, with the
                            pieces in scripts/drive-all/ (steps, agentSteps, audit, report, lib — lib's pure helpers
                            are tested in tests/unit/driveAll.test.js). Default: every screen at desktop, laptop and
                            phone, READ-ONLY (a write off the allowlist is aborted and reported) plus a design audit
                            (tokens, fonts, palette, WCAG contrast, tiny/clipped text, names, tap targets, overlaps,
                            sideways scroll). `--with-agents` / `--agents-only`: every desk for real on PAPER — the
                            trader step by step and saved with Generate (never armed: "all the way" arms), the
                            portfolio manager's book generated (never activated), each checked then DELETED and the
                            baseline verified; covered names only; ~$0.07–0.16 a run. Writes an HTML report and a JSON of the
                            results to the OS temp dir (a file in the repo restarts nodemon — and so does editing any backend
                            file DURING a run, which cuts the live turn). `--only "Name,Name"`, `--headed`, `--base`.
  scan-week.mjs             Pythia's change scan, DRY: what this week would assess and why — no model, no
                            writes. `node scripts/scan-week.mjs [cap]`
  assess-industry.mjs       One Pythia "Assess now" from the command line, as an admin; prints the cost
  propose-themes.mjs        Pythia's "Propose themes" from the command line, as an admin; prints the cost
                            and each proposal's chain (they land as PROPOSED — approving is the admin's)
  check-archive-loads.mjs   `npm run check:archive` — imports every file under archive/ and fails
                            on the first that cannot resolve. The archive reaches ~40 symbols in the
                            LIVE tree and nothing lints or tests it, so a sweep that deletes an
                            export no live caller uses breaks it silently. Run it after any such
                            sweep. A script, not a test, so archive/ stays out of `npm test`.
  check-docs-drift.mjs      `npm run check:docs` — pulls every checkable claim out of the docs
                            (backtick paths, module names, routes, emit tags, symbols, constants,
                            markdown links + anchors) and reports the ones that resolve to nothing,
                            or only to archive/. TWO TABLES: the LIVING docs are the contract and
                            have to resolve; docs/design/ holds plans and build records, which name
                            what is not built yet or what a build shipped under, so they carry their
                            own total and print findings only with `--records` (or when you name one).
                            A name that is GONE is struck through — ~~`zoneGate`~~ — and skipped,
                            because a paragraph explaining a deletion is the doc working; see
                            docs/README.md for the two conventions. Per-doc counts, worst first;
                            `--json` for a fix pass; a folder or file argument to narrow, including
                            one in a sibling repo. Mechanical only — it says which sentences to distrust, not whether
                            the prose is still true. Its verdict rules are pinned by
                            tests/unit/docsDrift.test.js (the cases a code review found it passing).
prompts/                    every prompt loaded at RUNTIME (the desks — echo_system_prompt.md 2026-11-19, deleted 2026-11-30;
                            Proteus's prompt deleted 2026-11-21 — + Argus's
                            profile/handoff + market brief + concepts). Hot-reloaded, lazily —
                            so a bad path is an ENOENT on a live turn, not an import error.
                            tests/unit/promptPaths.test.js guards both directions (a path that
                            resolves to nothing, AND a prompt nothing loads)
docs/                       docs/README.md is THE index. architecture/ (how it is built) ·
                            desks/ (each agent + its monitor) · design/ (proposed, not built) ·
                            trust-gaps-todo + live-verify-checklist (open work)
```

## Naming conventions

- **Feature modules:** `<feature>.routes.js` / `.controller.js` / `.service.js`. Routers apply
  `requireAuth` + `log` middleware. (Exception: `transcribe`… see APP_SPEC.)
- **Providers:** `<name>.provider.js`; export bare named functions. A few also export a
  `<name>Service` namespace object.
- **Broker adapters:** `<broker>.adapter.js`, a class extending `BrokerAdapter`; register in
  `broker.factory.js`.
- **Evaluators:** `<type>.evaluator.js`, export `evaluate<Type>` / `evaluate`.
- **Private helpers:** an underscore prefix, then camelCase. **Log tags:** `const LOG = '[feature]'`, used as `logger.x(LOG, …)`.
- **User id:** `req.user._id` (and `user._id`) is the custom string id equal to `idea.userId` —
  NOT the Mongo `_id`. Strip Mongo `_id` from responses via `stripId` (providers/mongodb.provider.js).
- **Consumers branch on capabilities/flags, never on broker name.** The predicates live in
  `services/venue.resolve.service.js` and none of them throws (an unregistered or absent broker
  answers false, because the callers are monitors iterating live documents):
  `isSelfExecuted(broker)` — does the USER execute here? the one question behind every "post a card
  instead of placing an order" branch, and the eleven sites that used to spell it `broker ===
  'manual'`. `isBindableVenue(broker)` — will anything here ever fill the trade (`trading` OR
  `selfExecuted`)? the setup Generate gate, which used to keep its own broker list.
  Two exceptions, both deliberate: the paper/live `mode` tag in tradeCapture, and the literals in
  `resolveMode` / `knownVenue` / `workspace.model` — those DEFINE the workspace vocabulary rather
  than dispatch on it, and routing them through a capability would make the vocabulary depend on
  the table it is supposed to be independent of. They carry a comment saying so.
- **Error handling:** ONE pipe. Every handler is wrapped in `makeHandle(LOG)` (`api/_shared/handle.util.js`),
  which logs a throw with its label + route and forwards it; `errorHandler` (same file, mounted last in
  `server.js`) is the only place a thrown error becomes `{ error }`. **What an error may tell the client
  (§9, 2026-09-16):** an error minted with `httpError(status, message)` (`services/httpError.util.js`,
  sets `expose`) answers with its status and sentence — a 404 "User not found", a 409 "Username already
  exists". Anything else is a 500 whose body is `'Internal server error'` in production and the message in
  development. A PROVIDER's status (`http.util.getJson` stamps `err.status`) is not ours and is never
  answered as such. No controller hand-rolls `catch → res.status(500)`; the one inner try/catch left
  (pendingAction's execute) unwinds a claimed row and RETHROWS. OAuth redirect handlers keep their own
  try/catch because they answer a browser navigation.
  - **Preferred:** `export const x = handle('x', async (req, res) => { … throw httpError(400, 'why') … })`
    — the service throws `httpError(404/409, …)` for what the user did, and a bare `Error` for what broke.
  - **Result-shaped (`{ok, reason}`) services:** never hand-roll the ladder — `sendReason()` from
    `api/_shared/reason.util.js` owns it. A reason that more than one kind can raise (`in_position`,
    `already_placed`, `not_found`…) lives in that file's SHARED table so two routes cannot answer the
    same refusal differently; reasons a single route owns (`missing_*`, manual-mode fills) are passed
    as `overrides`. A guard test fails the build if a controller branches on a shared reason itself.
  - **Plain CRUD on an owner-scoped kind:** don't write the handler at all — `makeEntityController()`
    gives you list/get/patch/delete. Every kind rides it (setup · idea/portfolio_item ·
    coverage · scan); only the kind's own moves (Generate, act, place orders, initiate, retire) stay
    hand-written. Portfolio has no entity CRUD at all — a portfolio is the SET of ideas sharing a
    `portfolioId`, not a document — so its controller is stream + reviews + rebalance only.
  - **Services answer in the crud's shape.** `{ ok:true, doc }` / `{ ok:false, reason }`, never re-keyed
    under the kind's own name (`{ok, setup}`, `{ok, coverage}`), so a caller never has to remember
    which function renamed the document.

## Where to add things

| Task | Touch |
|------|-------|
| New HTTP endpoint | `<feature>.routes.js` + handler in controller + logic in service |
| New desk stream (an agent turn) | `makeDeskStream()` from `api/_shared/deskStream.util.js` |
| New SSE stream (not an agent turn) | `streamAgentResponse()` / `startSseStream()` from `api/_shared/sse.util.js` |
| New agent tool | schema + handler; put shared ones in `agentUtils` (`COMMON_TOOL_HANDLERS`, `makeToolHandler`) |
| New broker | `providers/<b>.provider.js` + `adapters/<b>.adapter.js` (extend `BrokerAdapter`) + one line in `broker.factory.js`; add aliases in `brokerSymbol.service.js` only if it renames instruments. `capabilities()` is an exhaustive literal, not a spread of the base — state EVERY flag, including `selfExecuted`, or it reads `undefined`. A broker-less venue (the user places the orders) sets `selfExecuted:true` and needs no other change: the eleven card-instead-of-order branches already ask the capability. `tests/unit/selfExecutedVenue.test.js` pins the inventory and fails when a second one arrives |
| New aliased index future (broker basis) | add to `brokerSymbol.service.ALIASES` + `brokerPrice.service` REAL_TICKER/CASH_INDEX maps; offset auto-measured at fork, candle-shifted in monitor |
| New evaluator / leaf type | `evaluators/<type>.evaluator.js` + wire into `monitor.orchestrator._evalOne` + `condition.parser` |
| New pure utility | add a `tests/unit/<name>.test.js` (that's the "write tests after a feature" rule in practice) |
| New background loop | `startLoop('name', svc)` in `server.js` — and the service MUST export both `start` and `stop`. `startLoop` refuses one without a `stop()` with a log line and returns false, so a missing `stop` means the loop silently never runs (this happened to `execution.reconciler`). `tests/unit/loopContract.test.js` is the guard |
| New env var | one getter in `services/config.js`, reading through `_raw` / `_str` / `_num` / `_bool` — the known-key set is derived from the readers (`knownKeys()`), and `config.test` fails on a getter that reads `process.env` directly |
| New Axl tool | APPEND to `TOOLS` in `axl.agent.service.js` (never insert — the snapshot compares by index and the prompt cache keys off the array prefix) + append the built entry to the `axl` array in `tests/fixtures/agentTools.snapshot.json` in the same commit |
| New field Mentor's surface reads | put it on Mentor's working state in the session (`services/desks/mentor.desk.js` — `nextState`, or `done` for what a turn hands the client) — the side pane reads `agentState.mentor`, never a reply. Then drive it: `node scripts/drive-mentor-surface.mjs` |
| New Mentor tool | its own `toolsFor({...})` block in `MENTOR_TOOLS` (`mentor.agent.service.js`) AFTER the spread `TRADING_TOOLS` kit and BEFORE `consult` (contractually last) + its handler in `chatStream`'s `toolHandlers` with an injectable seam + rebuild the `mentor` row of the snapshot in live order + decide whether the RISK-BASED kit keeps it (`THESIS_DROPPED`, `mentorMode.service.js`); `promptToolDrift.test` then checks the prompt only names tools the kit has |
| New agent tool that is a FACT about the venue/instrument | ride it on `get_quote` (`makeQuoteHandler`) as well as giving it a tool — a desk cannot then be unaware of it |
| New notification card | build it through `postCard` (notifyCard.js), give it `actions` only if it's actionable, add a bubble + a `msg.type` branch in the FE `ChatWindow.jsx`; a recurring fan-out dedupes via `listCardRecipientsSince`. It reaches the user's devices as a push on its own — nothing to add |
| New admin-only desk (or route) | `requireAdmin` on the router (router-wide when the whole desk is admin's), `adminOnly: true` on its `DESKS` entry + any Floor/Radar surface (frontend `agentMeta.jsx`, `FloorLists.jsx`), its bot id in `ADMIN_BOT_IDS` on BOTH sides if it has a feed, its notifier narrowed to `listAdminUserIds` + `visibility: 'admin'`, the desk in Axl's `ADMIN_DESKS` + a line in `buildRoleSection`, and a row in `docs/desks/roles-and-sourcing.md`. `adminGate.test.js` pins the router |
| Desk-to-desk hand-off on a new agent | four lines, all in routing.util: `+ buildRouteRule('<key>')` after its spine (before the closing LANGUAGE/VENUE/BREVITY rules), `...route.captures` in `buildTagCaptures`, `...route.result()` in the return, `...routeFields(result, req.user.role)` in the controller's done payload. Client: `useRouteOffer()` + `<RouteOffer>` in the panel, `onRoute={handleRoute}` from MainPage. Add a row to `tests/unit/routing.test.js` |
| New emit tag (any agent) | add the name to `ALL_EMIT_TAGS` (llmStream.util.js) BEFORE anything else — unlisted tags leak into the chat and are never captured — then `buildTagCaptures({ tag })` in the agent + `stripEmitTags` on the return value |
| Follow-up chips on another desk | `makeSuggestionCapture()` (suggestions.service.js) → wire `suggest:` into that agent's `buildTagCaptures` + add `'suggest'` to its `stripEmitTags` list + return `suggestions`. The plumbing is done; write the desk's OWN "what is worth asking next" section in its prompt |
| New off-hours-queueable action | ask `executionGate.deferIfClosed` before the order, and register the origin's `execute` + `cancel` in `originRegistry.ORIGINS` — the gate REFUSES to queue an unregistered origin. Cancel must reach back into the deciding desk |
| New Axl `<edit>` kind | one row in `EDIT_KIND_DESKS` (axl.agent.service.js) + `EDIT_KINDS` (axl.controller.js) + a `case` in the FE `openForEdit` (MainPage.jsx) pointing at that kind's EXISTING pencil handler + the tag in the prompt. The prompt-vs-gate test fails if the prompt teaches a kind the gate drops |
| New kind that can be REOPENED (card / pencil / Axl hand-off) | give it `GET /:id` (`makeEntityController.get` over `crud.getOwnedStripped`) + a getter on its FE service + one line in `GETTERS` (frontend `services/entityResolve.js`). Every doorway then READS it by id through the full pipe. NEVER resolve an entity out of a client list and never fall back to a stale row: a card can arrive before its list has loaded, and the empty list is indistinguishable from a failed read — that is how a portfolio review came to be authored against no holdings, invent its item ids, and fail on Accept with `not_found` |

## Deployment shape

ONE process, and ENFORCED since 2026-08-18. `server.js` starts thirteen background loops through
`startLoop` (`services/lifecycle.service.js`), behind a Mongo lease
(`services/instanceLock.service.js`): the process that wins it starts them, a second process starts
none and says so while still serving HTTP, and losing the lease mid-flight stands them back down.
It buys SAFETY, NOT SCALE — a handful of module-level `Map`s are load-bearing rather than caches,
the exit-order lock in `execution.reconciler` and the WebSocket registry in `chatWs` most of all,
and the latter is per-process request-path state, so a user on the follower still misses the cards
the leader emits. Before changing an instance count read
[docs/architecture/single-instance.md](docs/architecture/single-instance.md), which lists what is
already claimed through Mongo, what is not, and the order to fix it in. A green lease is not
permission.

**Shutdown is ordered and bounded.** SIGTERM/SIGINT (and any uncaught exception) run one path:
mark draining so readiness answers 503 → `stopLoops()` → `server.close()` + `closeIdleConnections()`
→ force the SSE sockets that never close on their own → `closeRenderer()` → `closeDb()`. A `SHUTDOWN_GRACE_MS`
backstop force-exits if any step hangs. `createPollLoop.stop()` awaits the tick already in flight,
so nothing is cut mid-write.

**Probes.** `GET /api/health` is liveness (200 even while draining — a 503 there gets the container
restarted mid-shutdown); `GET /api/health/ready` is readiness (503 while draining or if Mongo is
unreachable). Both unauthenticated and mounted ahead of the rate limiters.

## Testing

- `npm test` → `node --test "tests/unit/*.test.js"` (Node's built-in runner, zero deps). About a
  minute, and OFFLINE: config.js does not load .env under the runner, and since 2026-09-16 no
  provider loads it either. A test that needs a value sets it itself. (It took ten minutes and made
  live LLM and provider calls until four providers' own dotenv.config() calls were removed — §7.)
- Only files under `tests/unit/` matching `*.test.js` run. The `tests/*.js` manual harnesses are
  hand-run probes that connect to live broker/Mongo — they are deliberately excluded.
- Favor unit tests on **pure** functions (utils, parsers, builders). Modules that hit Mongo/providers
  aren't unit-tested here; verify those via the import-smoke pattern or a running stack.
- Some tests are repo-wide CHECKS, not unit tests — they exist because a one-off sweep was found
  to be a memory, not a guard: `jsdocAttachment` (a JSDoc block stranded above the wrong function),
  `agentToolComments` (a tool comment naming a tool the desk does not declare), and
  `npm run check:archive` (the archive still loads after an export is deleted). Add to this list
  rather than re-running the grep.
