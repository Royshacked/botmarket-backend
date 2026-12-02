import { test } from 'node:test'
import assert from 'node:assert/strict'

import { networkSnapshot as rawSnapshot, networkTriggers, absorbNew, coreYearly, coreYearlyDue, ringing, partOf, sectorRow } from '../../services/networkTriggers.service.js'
import { leadCall } from '../../services/situation/networkView.js'
import { keepPreferenceCodes } from '../../api/portfolio/portfolioChat.service.js'
import { preferencesLines } from '../../services/agents/portfolio.agent.service.js'

// The lead rule is networkView's own (one rule for every reader), passed in as the app does.
const networkSnapshot = (o) => rawSnapshot({ lead: leadCall, ...o })
import { _eventSig, _checkBook } from '../../monitoring/themis.monitor.service.js'
import { _formatReviewDelta } from '../../services/agents/portfolio.agent.service.js'

// THEMIS'S NEW TRIGGERS (atlas-on-network.md §9 M1–M4, P4; step 9; Roy 2026-12-02: a code on each preference, unlabelled
// holdings count as tactical, the core's yearly review every January).

const W = (call, p = 0.7) => ({ p_win: call === 'win' ? p : 1 - p, p_lose: call === 'lose' ? p : 1 - p, call })
const basket = (name, far) => ({ name, near: null, far })
const view = ({ own = null, ind = null } = {}) => ({ company: own ? { far: W(own) } : null, industries: ind ? [{ far: W(ind) }] : [], themes: [] })

const holdings = [
    { asset: 'CEG', book: { part: 'tactical', sleeve: 'T_nuclear' } },
    { asset: 'VST', book: { part: 'tactical', sleeve: 'T_nuclear' } },
    { asset: 'XLU', book: { part: 'core', sleeve: '5510' } },
    { asset: 'OLD', book: null },                                         // a book from before the split
]
const snap = ({ nuclear = 'win', utilities = 'win', ceg = null, cegLead = 'win', old = null, spy = 'win', flags = [], prefs = null, sectors = ['S_55'] } = {}) =>
    networkSnapshot({
        window: 'far', as_of: '2026-12-01', holdings, sectors, flags, preferences: prefs,
        views: { CEG: { ...view({ own: ceg }), ...(cegLead && !ceg ? { industries: [{ far: W(cegLead) }] } : {}) }, VST: view({ ind: 'win' }), XLU: view(), OLD: view({ own: old }) },
        baskets: { T_nuclear: basket('nuclear power', W(nuclear)), 5510: basket('Utilities', W(utilities)), T_quantum: basket('quantum computing', W('win')) },
        market: [{ code: 'M_SPY', name: 'S&P 500 (SPY)', far: W(spy) }, { code: 'M_QQQ', name: 'Nasdaq-100 (QQQ)', far: null }],
    })

test('the snapshot: sleeves, names, the market, the flags on a held sector or the market only, the tagged preferences', () => {
    const s = snap({ flags: [
        { kind: 'crisis', code: 'M_IWM', level: 'market', name: 'Russell 2000 (IWM)', window: 'far', p: 0.32 },
        { kind: 'crisis', code: 'S_60', level: 'sector', name: 'Real Estate', window: 'far', p: 0.5 },         // not held
        { kind: 'upside', code: 'S_55', level: 'sector', name: 'Utilities', window: 'near', p: 0.3 },         // other window
        { kind: 'move', code: 'M_SPY', level: 'market', window: 'far' },
    ], prefs: { want: [{ kind: 'theme', what: 'quantum', code: 'T_quantum' }, { kind: 'name', what: 'NVDA', code: null }] } })
    assert.deepEqual(Object.keys(s.sleeves).sort(), ['5510', 'T_nuclear'])
    assert.equal(s.names.CEG.lead, 'win')
    assert.deepEqual(s.market, { M_SPY: { name: 'S&P 500 (SPY)', call: 'win' }, M_QQQ: { name: 'Nasdaq-100 (QQQ)', call: null } })
    assert.deepEqual(s.flags.map(f => f.key), ['crisis|M_IWM'])
    assert.deepEqual(Object.keys(s.prefs), ['want|T_quantum'], 'an untagged preference is not watched')
    assert.equal(sectorRow('55101010'), 'S_55')
})

test('M1: a held sleeve called to lose — tactical: exit the sleeve (a doorbell); core: an underweight, no sale', () => {
    const t = networkTriggers(snap(), snap({ nuclear: 'lose', utilities: 'lose' }), holdings)
    assert.deepEqual(t.map(x => [x.severity, x.label]).sort(), [
        ['high', 'the network now calls nuclear power to lose — recommend exiting the sleeve'],
        ['medium', 'the network now calls Utilities to lose — recommend an underweight in the core, not a sale'],
    ])
    assert.deepEqual(t.map(x => x.detail).sort(), ['CEG, VST', 'XLU'], 'the holdings ride in detail, never in the label')
})

test('M1: a sleeve no longer called to win is a NOTE for the tactical part (no new money), nothing for the core — never the bell', () => {
    const t = networkTriggers(snap(), snap({ nuclear: null, utilities: null }), holdings)
    assert.deepEqual(t.map(x => x.severity), ['note'])
    assert.match(t[0].label, /no longer calls nuclear power to win — no new money into it$/)
    assert.deepEqual(ringing(t), [])
})

test('M1: a held company called to lose — tactical: the exit; core: a note; unlabelled counts as tactical (Roy)', () => {
    const t = networkTriggers(snap(), snap({ ceg: 'lose', old: 'lose' }), holdings)
    assert.deepEqual(t.map(x => [x.severity, x.label]), [
        ['high', 'the network now calls CEG itself to lose — recommend the exit'],
        ['high', 'the network now calls OLD itself to lose — recommend the exit'],
    ])
    assert.equal(partOf({ book: null }), 'tactical')
    const core = [{ asset: 'CEG', book: { part: 'core', sleeve: 'T_nuclear' } }]
    assert.equal(networkTriggers(snap(), snap({ ceg: 'lose' }), core)[0].severity, 'note')
})

test('M1: a tactical name the network no longer calls leaves the list — a note', () => {
    const t = networkTriggers(snap(), snap({ cegLead: null }), holdings)
    assert.deepEqual(t.map(x => [x.severity, x.label]), [['note', 'CEG left the Long term list — the network no longer calls it']])
})

test('M4: the network\'s market call moved — the regime read changed; a flag new on the market or a held sector rings', () => {
    const flag = { kind: 'crisis', code: 'S_55', level: 'sector', name: 'Utilities (sector)', window: 'far', p: 0.41 }
    const t = networkTriggers(snap(), snap({ spy: 'lose', flags: [flag] }), holdings)
    assert.deepEqual(t.map(x => x.kind), ['regime', 'flag'])
    assert.match(t[0].label, /the network's call on S&P 500 \(SPY\) moved: win → lose/)
    assert.equal(t[1].severity, 'high')
    assert.equal(t[1].detail, 'chance of a large fall 41%')
    assert.deepEqual(networkTriggers(snap({ flags: [flag] }), snap({ flags: [{ ...flag, p: 0.6 }] }), holdings), [], 'a flag already there does not ring again')
})

test('P4: the network turns against a preference — once per change of call', () => {
    const prefs = { want: [{ kind: 'theme', what: 'quantum computing', code: 'T_quantum' }], avoid: [{ kind: 'industry', what: 'utilities', code: '5510' }] }
    const then = snap({ prefs, utilities: null })
    const now = networkSnapshot({ ...{}, window: 'far', holdings, sectors: [], preferences: prefs,
        views: {}, baskets: { T_quantum: basket('quantum computing', W('lose')), 5510: basket('Utilities', W('win')), T_nuclear: basket('nuclear power', W('win')) }, market: [] })
    const t = networkTriggers(then, now, holdings).filter(x => x.kind === 'preference')
    assert.deepEqual(t.map(x => x.label), [
        'the network now calls quantum computing to lose — against the user\'s wish to hold it: raise it once with a recommendation; never trim it on your own',
        'the network now calls utilities to win — against the user\'s wish to keep it out: raise it once with a recommendation; never trim it on your own',
    ])
    assert.deepEqual(networkTriggers(now, now, holdings), [], 'holding the same call says nothing')
})

test('the ratchet: no baseline (or a new window) says nothing; a key bought since has none; labels stable as the odds move', () => {
    assert.deepEqual(networkTriggers(null, snap({ nuclear: 'lose' }), holdings), [])
    assert.deepEqual(networkTriggers({ ...snap(), window: 'near' }, snap({ nuclear: 'lose' }), holdings), [])
    const then = snap(); delete then.sleeves.T_nuclear
    assert.deepEqual(networkTriggers(then, snap({ nuclear: 'lose' }), holdings), [])
    const a = networkTriggers(snap(), snap({ nuclear: 'lose' }), holdings)
    const b = networkTriggers(snap(), networkSnapshot({ window: 'far', holdings, baskets: { T_nuclear: basket('nuclear power', W('lose', 0.9)), 5510: basket('Utilities', W('win')) }, views: { CEG: view({ ind: 'win' }), VST: view({ ind: 'win' }), XLU: view(), OLD: view() }, market: [{ code: 'M_SPY', name: 'S&P 500 (SPY)', far: W('win') }, { code: 'M_QQQ', name: 'Nasdaq-100 (QQQ)', far: null }], sectors: ['S_55'] }), holdings)
    assert.equal(_eventSig(ringing(a)), _eventSig(ringing(b)))
})

test('M3: the core\'s yearly review is due from January — for a book with a core that went in before the year', () => {
    const jan = Date.UTC(2027, 0, 3), june26 = Date.UTC(2026, 5, 1)
    assert.match(coreYearly({ hasCore: true, startedAt: june26, now: jan }).label, /the core's yearly review is due \(2027\)/)
    assert.equal(coreYearly({ hasCore: false, startedAt: june26, now: jan }), null)
    assert.equal(coreYearly({ hasCore: true, startedAt: Date.UTC(2027, 0, 2), now: jan }), null, 'a book from this year waits for next January')
    assert.equal(coreYearly({ hasCore: true, startedAt: june26, coreReviewedAt: Date.UTC(2027, 0, 2), now: jan }), null, 'done this year')
    assert.ok(coreYearly({ hasCore: true, startedAt: june26, coreReviewedAt: Date.UTC(2026, 6, 1), now: Date.UTC(2027, 3, 1) }), 'still due in April when January passed')
    assert.equal(coreYearlyDue({ startedAt: june26, now: jan }), true)
})

// ── Themis and the review ─────────────────────────────────────────────────────

function themisRig(signals) {
    const notified = [], patches = [], crisisAsked = []
    const deps = {
        computeSignals: async () => signals,
        notify: async (book, o) => { notified.push(o) },
        setLifecycle: async (pid, uid, p) => { patches.push(p) },
        notifyTranche: async () => {}, claimTranche: async () => ({}),
        marketCrisis: async (w, sectors) => { crisisAsked.push(sectors); return [] },
    }
    const book = { portfolioId: 'p1', userId: 'u1', portfolioName: 'B', reviewCadence: 'monthly', nextReviewAt: Date.now() * 2, themis: {}, mandate: { horizon: '1–3 years' },
        entrySchedule: { startedAt: 1, tranches: [{ n: 1, day: 0, state: 'bought' }, { n: 2, day: 0, state: 'planned', items: [] }] } }
    return { deps, book, notified, patches, crisisAsked }
}

test('Themis: a NOTE never rings the bell; a doorbell trigger does, with the notes beside it; held sectors reach the tranche pause', async () => {
    const note = { kind: 'network', severity: 'note', label: 'CEG left the Long term list — the network no longer calls it' }
    const quiet = themisRig({ triggers: [note], sectors: ['S_55'] })
    const r = await _checkBook(quiet.book, Date.now(), quiet.deps)
    assert.equal(r.reason, null)
    assert.equal(quiet.notified.length, 0)
    assert.deepEqual(quiet.crisisAsked, [['S_55']], 'the tranche pause reads the held sectors')
    const bell = { kind: 'network', severity: 'high', label: 'the network now calls CEG itself to lose — recommend the exit' }
    const loud = themisRig({ triggers: [bell, note], sectors: [] })
    assert.equal((await _checkBook(loud.book, Date.now(), loud.deps)).reason, 'event')
    assert.equal(loud.notified[0].triggers.length, 2)
    assert.equal(loud.patches[0]['themis.last_event_sig'], _eventSig([bell]), 'the signature is the bell\'s only — a note coming and going does not re-ring')
})

test('M6: the review opens with what turned — severity and label, the day\'s figure beside it', () => {
    const out = _formatReviewDelta({ turned: [
        { severity: 'high', label: 'CRISIS POSSIBLE on Utilities (sector) — state it', detail: 'chance of a large fall 41%' },
        { severity: 'note', label: 'CEG left the Long term list' },
    ] })
    assert.match(out, /WHAT TURNED SINCE THE LAST REVIEW/)
    assert.match(out, /- \[high\] CRISIS POSSIBLE on Utilities \(sector\) — state it \(chance of a large fall 41%\)/)
    assert.match(out, /- \[note\] CEG left the Long term list/)
})

// ── Milestone C QA (2026-12-02) ───────────────────────────────────────────────

test('a tactical name whose LEAD call turns to lose (its industry, not itself) rings; a core one is a note', () => {
    const lose = networkTriggers(snap(), snap({ cegLead: 'lose' }), holdings)
    assert.deepEqual(lose.map(x => [x.severity, x.label.replace(/'s .* to lose/, "'s … to lose")]), [['medium', "the network now calls CEG's … to lose — recommend the exit"]])
    const core = [{ asset: 'CEG', book: { part: 'core', sleeve: 'X' } }]
    assert.equal(networkTriggers(snap(), snap({ cegLead: 'lose' }), core)[0].severity, 'note')
})

test('a sleeve\'s label does not change with its holdings — a tranche into it does not re-ring', () => {
    const fewer = holdings.filter(h => h.asset !== 'VST')
    const a = networkTriggers(snap(), snap({ nuclear: 'lose' }), holdings)
    const b = networkTriggers(snap(), snap({ nuclear: 'lose' }), fewer)
    assert.equal(_eventSig(ringing(a)), _eventSig(ringing(b)))
})

test('what the book holds now and the baseline does not know joins it — flags and the market are never absorbed', () => {
    const then = snap(); delete then.sleeves.T_nuclear; delete then.names.VST
    const now = snap({ flags: [{ kind: 'crisis', code: 'M_IWM', level: 'market', name: 'IWM', window: 'far', p: 0.3 }] })
    const grown = absorbNew(then, now)
    assert.ok(grown.sleeves.T_nuclear && grown.names.VST)
    assert.deepEqual(grown.flags, then.flags, 'a new flag stays news')
    assert.equal(absorbNew(snap(), snap()), null, 'nothing new: nothing written')
    assert.equal(absorbNew({ ...snap(), window: 'near' }, snap()), null)
})

test('P4: a mandate written again keeps the stored code on a preference it repeats without one; Atlas is shown the code', () => {
    const stored = { want: [{ kind: 'theme', what: 'Nuclear power', code: 'T_nuclear' }], avoid: [{ kind: 'industry', what: 'tobacco', code: '302030' }] }
    const next = keepPreferenceCodes({ want: [{ kind: 'theme', what: 'nuclear power' }, { kind: 'name', what: 'NVDA' }], avoid: [{ kind: 'industry', what: 'tobacco', code: '999' }] }, stored)
    assert.deepEqual(next.want.map(p => p.code ?? null), ['T_nuclear', null])
    assert.equal(next.avoid[0].code, '999', 'a code written now wins')
    assert.deepEqual(preferencesLines({ want: [{ kind: 'theme', what: 'nuclear power', code: 'T_nuclear' }] }), ['  Want in: nuclear power (theme, code T_nuclear)'])
})
