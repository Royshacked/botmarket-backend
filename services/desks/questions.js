// QUESTIONS UP FRONT (docs/design/modes-and-builders.md M5/M6, step 4 — Roy, 2026-11-20): a builder starting a NEW build
// asks everything it needs on ONE card — Claude-CLI style: several questions, options + "Other", submit — instead of in
// prose, one turn at a time. The card is built HERE, by code (a model writing JSON on Luna is not a contract); the
// answers become the builder's opening, with the account the user picked.
//
//   a card:     { id, header, question, options: [{ label, description? }], multiSelect, other, kind?, default? }
//               default — the option the card starts on (a hand-off's name: picked already, the user can change it)
//               kind 'account' — the client fills the options from the workspace's accounts (the workspace is the
//               client's scope; the server never picks it)
//   an answer:  { [id]: { choice?: string | string[], other?: string, accountId?: string, accountLabel?: string } }
//
// Pure, but for nothing: the session writes are the caller's (sessionTurn, modes, answers).

import { sizeWords } from '../userProfile.service.js'
import { isBuildOpen } from './openBuild.js'

/**
 * The builders that ask up front. The analyst asked nothing (M5) until Roy, 2026-11-21: "when choosing analyst mode — open
 * the questions window like in trader and portfolio; the user clicks a name; if the name exists the user decides whether
 * to update; after send we are back in Axl's chat, without remnants of the analyst chat or the user's choices".
 */
export const ASKS = Object.freeze(['mentor', 'portfolio', 'analyst', 'forecast'])

/** A ticker as the analyst's card takes it. */
export const SYMBOL_RE = /^[A-Z][A-Z0-9.-]{0,9}$/
/** The analyst's answer to "update it?" that re-models the coverage. */
export const UPDATE_IT = 'Update it'

/** The name a card's answer gives (typed "Other" wins over a choice), upper-cased. */
export const nameOf = (a) => String(a?.other || a?.choice || '').toUpperCase().trim()

/**
 * Is a question shown? One with `when: { id, in }` only while the answer to `id` names one of `in` (the analyst's "update
 * it?" — only for a name the house covers already). The client shows it by the same rule.
 */
export function isShown(q, answers) {
    if (!q?.when) return true
    return (q.when.in ?? []).includes(nameOf(answers?.[q.when.id]))
}

const SURPRISES = {
    id: 'surprises', header: 'Surprises', question: 'When something comes up mid-build that these answers do not cover?', multiSelect: false, other: false,
    options: [
        { label: 'Decide for me', description: 'Take it all the way and tell me what you chose' },
        { label: 'Ask me', description: 'Stop and ask before any choice these answers do not settle' },
    ],
}
const ACCOUNT = (multi) => ({
    id: 'account', header: 'Account', kind: 'account', multiSelect: multi, other: false, options: [],
    question: multi ? 'Which account or accounts does it go to?' : 'Which account does it go to?',
})

/**
 * The trader's card. `symbol`: the name the build already has (a route's, a hand-off's) — offered first and picked
 * already (Roy, 2026-11-20: Build trade off the Hotlist opens the card with the name filled in). `size`: the
 * user's last size (user_profile) — offered as an option.
 */
export function traderQuestions({ symbol = null, size = null } = {}) {
    const sym = String(symbol ?? '').toUpperCase().trim()
    const last = sizeWords(size)
    return [
        {
            id: 'name', header: 'Name', question: 'Which stock?', multiSelect: false, other: true,
            ...(sym ? { default: sym } : {}),
            options: [
                ...(sym ? [{ label: sym, description: 'The name you came with' }] : []),
                { label: 'Find one for me', description: 'The trader finds two or three names on the house\'s lists; you pick one' },
            ],
        },
        ACCOUNT(false),
        // The trader needs THREE numbers (his opening's one question): a "last time" that carried only one of them sent the
        // build back to the user for the other two (the drive, 2026-11-20) — so each is its own question.
        {
            id: 'size', header: 'Size', question: 'How big is the position?', multiSelect: false, other: true,
            options: size && /^size_/.test(size.unit) ? [{ label: `As last time: ${last}` }] : [],
        },
        {
            id: 'risk', header: 'Risk', question: 'How much do you lose if the stop is hit?', multiSelect: false, other: true,
            options: [
                ...(size && /^risk_/.test(size.unit) ? [{ label: `As last time: ${last}` }] : []),
                { label: '0.5% of the account' }, { label: '1% of the account' }, { label: '2% of the account' },
            ],
        },
        {
            id: 'rr', header: 'Min R:R', question: 'The least reward-to-risk worth taking?', multiSelect: false, other: true,
            options: [{ label: '1.5' }, { label: '2' }, { label: '3' }],
        },
        {
            id: 'scenarios', header: 'Scenarios', question: 'Which scenarios should the trade carry?', multiSelect: false, other: false,
            options: [
                { label: 'Both (recommended)', description: 'The regular entry, and the break scenario if it fails' },
                { label: 'A only', description: 'The regular entry' },
                { label: 'B only', description: 'The break scenario' },
            ],
        },
        {
            id: 'invalidation', header: 'If it breaks', question: 'If the stop breaks the thesis, or the trade runs away before it fills?', multiSelect: false, other: false,
            options: [
                { label: 'Redraw it', description: 'Re-check the whole trade and draw it again' },
                { label: 'Close it', description: 'Stand down — no redraw' },
                { label: 'Ask me', description: 'Tell me, and I decide then' },
            ],
        },
        SURPRISES,
    ]
}

/** The portfolio card's talk-first answer (atlas-on-network.md §4): no build until the user says build. */
export const DISCUSS_FIRST = "Let's discuss it first"
/** Did the card ask to talk first? Typed text is a preference, not the choice. Pure. */
export const isDiscussFirst = (answers) => answers?.preferences?.choice === DISCUSS_FIRST && !String(answers?.preferences?.other ?? '').trim()

/** The opening's tail when the user chose to talk first. */
export const DISCUSS_TAIL = "Let's discuss it first — do NOT build yet. Open with the frame: the regime now and where the house's forecast expects it, what the forecast calls to win and to lose on this book's window, any crisis or upside flag. Then ask what I want in the book or kept out. Write my preferences into the mandate as they firm up and read them back to me. When I say build, emit <build>{}</build>."

/** The portfolio manager's card — the mandate (portfolio prompt §1), the account(s), the policy. */
export function portfolioQuestions() {
    return [
        {
            id: 'objective', header: 'Objective', question: 'What is the portfolio for?', multiSelect: false, other: true,
            options: [{ label: 'Growth' }, { label: 'Income' }, { label: 'Balanced' }, { label: 'Capital preservation' }],
        },
        {
            id: 'horizon', header: 'Horizon', question: 'Over what horizon?', multiSelect: false, other: false,
            // Four horizons, each a split between the long-run core and the network-led part (atlas-on-network.md §10 step 3).
            options: [{ label: 'Under a year', description: "Mostly the house's forecast" }, { label: '1–3 years', description: 'Half core, half the forecast' },
                { label: '3–10 years', description: 'Mostly the long-run core' }, { label: '10 years or more', description: 'The long-run core, the forecast tilts it' }],
        },
        {
            id: 'drawdown', header: 'Drawdown', question: 'The most it may fall from a peak before you would act?', multiSelect: false, other: true,
            options: [{ label: '10%' }, { label: '20%' }, { label: '30%' }],
        },
        { id: 'capital', header: 'Capital', question: 'How much capital goes in?', multiSelect: false, other: true, options: [] },
        // P1 (atlas-on-network.md §4): what the user wants in the book or kept out — a theme, a name, an industry, a rule —
        // or "Let's discuss it first": no build in the background until the user says build (talk first).
        {
            id: 'preferences', header: 'Preferences', question: 'Anything you want in the book, or kept out?', multiSelect: false, other: true,
            options: [{ label: DISCUSS_FIRST, description: "Talk it through with the house's view before anything is built" },
                { label: 'No preferences', description: "Build it from the mandate and the house's view" }],
        },
        ACCOUNT(true),
        SURPRISES,
    ]
}

/**
 * The analyst's card: the company, and — only when the house covers it already (`covered`, every symbol in the book) —
 * whether to update it. `symbol`: the name the build came with (a route's), offered and picked already.
 */
export function analystQuestions({ symbol = null, covered = [] } = {}) {
    const sym = String(symbol ?? '').toUpperCase().trim()
    const book = [...new Set((covered ?? []).map(s => String(s).toUpperCase().trim()).filter(Boolean))]
    return [
        {
            id: 'name', header: 'Company', question: 'Which company?', multiSelect: false, other: true,
            ...(sym ? { default: sym } : {}),
            options: sym ? [{ label: sym, description: book.includes(sym) ? 'Covered already' : 'The name you came with' }] : [],
        },
        {
            id: 'update', header: 'Update', question: 'We cover it already — update the coverage?', multiSelect: false, other: false,
            when: { id: 'name', in: book },
            options: [
                { label: UPDATE_IT, description: "Re-model the thesis and the target on today's data" },
                { label: 'Leave it as is', description: 'Nothing runs — the coverage stays as it is' },
            ],
        },
    ]
}

/** The Forecast card's answers (docs/design/forecast-questions.md §1). */
export const BY_HOUSE = 'Let the house choose'
export const SHOW_HOUSE = "Show me the house's"
export const BUILD_MINE = 'Build mine anyway'

/**
 * THE FORECAST CARD (Roy, 2026-11-29): the question in the user's words, by when (optional — the house sets one), and what
 * to do when the house tracks a NEAR one — show it, or build theirs anyway (spending the week's question).
 */
export function forecastQuestions() {
    return [
        { id: 'question', header: 'Question', question: 'What do you want to know? An event — "will the Fed cut by June?" — or a company — "is QUBT good for investment?"', multiSelect: false, other: true, options: [] },
        { id: 'by', header: 'By when', question: 'By when should it be decided?', multiSelect: false, other: true, default: BY_HOUSE,
            options: [{ label: BY_HOUSE, description: 'The house sets the date' }, { label: 'Within 3 months' }, { label: 'Within 6 months' }, { label: 'Within a year' }] },
        { id: 'near', header: 'If close', question: 'If the house already tracks a near question?', multiSelect: false, other: false, default: SHOW_HOUSE,
            options: [{ label: SHOW_HOUSE, description: 'The answer now — nothing built, your weekly question kept' }, { label: BUILD_MINE, description: 'Your exact question goes into the forecast (one a week)' }] },
    ]
}

/** The card for a builder, or null when it asks nothing. */
export function questionsFor(agent, ctx = {}) {
    if (agent === 'mentor') return traderQuestions(ctx)
    if (agent === 'portfolio') return portfolioQuestions(ctx)
    if (agent === 'analyst') return analystQuestions(ctx)
    if (agent === 'forecast') return forecastQuestions()
    return null
}

/**
 * Is a card due? Only for a NEW build: a builder that asks, on a user's turn, a route's opening or the picker, with
 * nothing on its table, not editing a saved item, not working for a chain, and not already asked in this build.
 */
export function needsQuestions(agent, state, origin, input = null) {
    if (!ASKS.includes(agent)) return false
    if (origin !== 'user' && origin !== 'opening' && origin !== 'mode') return false
    // The answers' own turn, or a press on the builder's work, is never a new build.
    if (input?.answered || input?.ops) return false
    const s = state ?? {}
    if (s.asking || s.editing || s.chainId) return false
    // A build already on this builder's table (in the background, ready, waiting for the user) — not a new one. For the
    // three builders a FAILED one too (M20, 2026-12-02): it is open until the user presses Retry or Dismiss.
    if (s.build && (isBuildOpen(s, agent) || s.build.status !== 'failed')) return false
    // Already asked in THIS build: the user talking on with the builder. A new route or the picker, with nothing on the
    // table, starts a new build (a build that ended in "no setup" left `asked` behind).
    // A HAND-OFF (a name handed to the builder — it carries a seed) is a new build whatever came before.
    if (s.asked && origin === 'user' && !input?.seed?.ticker) return false
    if (agent === 'mentor') return !s.draft
    if (agent === 'portfolio') return !s.mandate && !s.portfolioId && !s.reviewMode && !s.adoptDraftId && !s.pendingPlan && !s.reviewUpdate
    if (agent === 'analyst') return !s.draft
    if (agent === 'forecast') return !s.draft
    return false
}

const MAX_OTHER = 400

/**
 * Check the answers against the card. → `{ ok: true, answers }` (cleaned) or `{ ok: false, reason }`. Every question
 * must be answered: a choice among its options, or "Other" text where it allows it; an account question by an id.
 */
export function checkAnswers(questions, raw) {
    if (!Array.isArray(questions) || !raw || typeof raw !== 'object') return { ok: false, reason: 'invalid_answers' }
    const out = {}
    for (const q of questions) {
        // A question not shown for these answers (the analyst's "update it?" for a name not covered) is not asked.
        if (!isShown(q, raw)) continue
        const a = raw[q.id] ?? {}
        if (q.kind === 'account') {
            const ids = (Array.isArray(a.accountIds) ? a.accountIds : a.accountId ? [a.accountId] : []).map(String).filter(Boolean).slice(0, 10)
            if (!ids.length) return { ok: false, reason: `unanswered:${q.id}` }
            if (!q.multiSelect && ids.length > 1) return { ok: false, reason: `one_account:${q.id}` }
            out[q.id] = { accountIds: ids, accountLabel: String(a.accountLabel ?? '').slice(0, 120) || null }
            continue
        }
        const labels = q.options.map(o => o.label)
        const picked = (Array.isArray(a.choice) ? a.choice : a.choice != null ? [a.choice] : []).map(String).filter(c => labels.includes(c))
        const other = q.other ? String(a.other ?? '').trim().slice(0, MAX_OTHER) : ''
        if (!picked.length && !other) return { ok: false, reason: `unanswered:${q.id}` }
        out[q.id] = { choice: q.multiSelect ? picked : (picked[0] ?? null), other: other || null }
    }
    return { ok: true, answers: out }
}

/** One answer in words. */
function words(q, a) {
    if (q.kind === 'account') return a.accountLabel ?? 'the account I picked'
    const chosen = Array.isArray(a.choice) ? a.choice.join(', ') : a.choice
    return [chosen, a.other].filter(Boolean).join(' — ')
}

/**
 * The answers as the builder's opening — what it reads as the user's message. `opening`: what the user said before the
 * card (a route's opening, the first message), kept above the answers.
 */
export function answersText(agent, questions, answers, opening = null) {
    const lines = questions.filter(q => isShown(q, answers)).map(q => `- ${q.question} ${words(q, answers[q.id] ?? {})}`)
    const decide = answers.surprises?.choice === 'Decide for me'
    const tail = agent === 'portfolio' && isDiscussFirst(answers) ? DISCUSS_TAIL
        : agent === 'mentor'
        ? `${decide ? 'Take it all the way: build it and generate it, telling me what you chose.' : 'Build it, and ask me before any choice these answers do not settle.'} If there is no trade to build, say so in one line that starts with "No trade:" and why.`
        : (decide ? 'Build it all the way and tell me what you chose.' : 'Build it, and ask me before any choice these answers do not settle.')
    return [
        opening ? `${opening}\n` : '',
        'My answers to the build questions (asked up front — do not ask them again):',
        ...lines,
        tail,
    ].filter(Boolean).join('\n')
}
