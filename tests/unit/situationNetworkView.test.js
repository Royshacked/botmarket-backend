// HOW THE HOUSE SEES A NAME, from the situation network (services/situation/networkView.js; forecast-view.md §5, Roy
// 2026-11-28): the company's own call, then its baskets nearest first, then its themes; near and far; never the market.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { viewOf, speaksFor, leadCall, viewLine, networkViews, networkView, readHead, _setDeps, _resetCache, KEEP_MS } from '../../services/situation/networkView.js'

const score = (p_win, p_lose, extra = {}) => ({ p_win, p_lose, open: true, ...extra })
const row = (level, code, name, near, far = null) => ({ level, code, name, ...near, far })

const RUN = {
    run: { as_of: '2026-11-23' },
    industries: [
        row('sub_industry', '45301020', 'Semiconductors', score(0.68, 0.1), score(0.3, 0.3)),
        row('industry', '453010', 'Semiconductors & Equipment', score(0.4, 0.2), score(0.1, 0.65)),
        row('sector', 'S_45', 'Information Technology (sector)', score(0.5, 0.2)),
        row('theme', 'T_quantum', 'Quantum (theme)', score(0.2, 0.1), score(0.7, 0.1)),
        row('market', 'M_SPY', 'S&P 500', score(0.1, 0.8)),
    ],
}
const NVDA = { symbol: 'NVDA', sub_code: '45301020', industry_code: '453010', group_code: '4530', sector_code: '45' }

function head(companies = new Map()) {
    return {
        as_of: '2026-11-23', run_id: 'r1', companies,
        rows: new Map(RUN.industries.filter(r => r.level !== 'market').map(r => [r.code, r])),
        themes: [{ code: 'T_quantum', members: ['NVDA', 'QBTS'] }],
    }
}

test('viewOf: the baskets nearest first (a level the network does not score is skipped), the themes, no market', () => {
    const v = viewOf('nvda', NVDA, head())
    assert.equal(v.symbol, 'NVDA')
    assert.deepEqual(v.industries.map(r => r.code), ['45301020', '453010', 'S_45'])
    assert.deepEqual(v.themes.map(r => r.code), ['T_quantum'])
    assert.deepEqual(v.industries[0].near, { p_win: 0.68, p_lose: 0.1, call: 'win' })
    assert.equal(v.company, null)
    assert.equal(viewOf('NVDA', NVDA, null), null, 'no run → no view')
})

test('viewOf: a code at the wrong level is not taken (a sub-industry code that is also scored as something else)', () => {
    const h = head()
    h.rows.set('4530', row('sector', '4530', 'Odd', score(0.9, 0)))
    assert.deepEqual(viewOf('NVDA', NVDA, h).industries.map(r => r.code), ['45301020', '453010', 'S_45'])
})

test('leadCall: the company first, then the nearest basket, then a theme; each window on its own', () => {
    const plain = viewOf('NVDA', NVDA, head())
    assert.deepEqual(leadCall(plain, 'near'), { on: 'industry', name: 'Semiconductors', call: 'win', p: 0.68 })
    assert.deepEqual(leadCall(plain, 'far'), { on: 'industry', name: 'Semiconductors & Equipment', call: 'lose', p: 0.65 })
    const own = viewOf('NVDA', NVDA, head(new Map([['NVDA', { ...score(0.1, 0.7), far: null, part: 'ind:45301020' }]])))
    assert.deepEqual(leadCall(own, 'near'), { on: 'company', name: 'NVDA', call: 'lose', p: 0.7 })
    assert.equal(own.company.part, 'ind:45301020')
    const qbts = viewOf('QBTS', null, head())
    assert.equal(leadCall(qbts, 'near'), null, 'an unclassified name: only its themes speak, and near is not called')
    assert.deepEqual(leadCall(qbts, 'far'), { on: 'theme', name: 'Quantum', call: 'win', p: 0.7 })
    assert.equal(leadCall(null), null)
})

test('leadCall: a score over 60% that does not hold on the open questions alone is no call (the network\'s rule)', () => {
    const h = head()
    h.rows.set('45301020', row('sub_industry', '45301020', 'Semiconductors', score(0.68, 0.1, { held: { p_win: 0.5, p_lose: 0.1 } })))
    h.rows.set('453010', row('industry', '453010', 'Semis & Eq', score(0.2, 0.2)))
    h.rows.set('45', row('sector', '45', 'IT', score(0.62, 0.1, { open: false })))
    assert.equal(leadCall(viewOf('X', { ...NVDA, symbol: 'X' }, h), 'near'), null)
})

test('viewLine: both windows with the date; plainly no call otherwise; nothing without a view', () => {
    assert.equal(viewLine(viewOf('NVDA', NVDA, head())),
        'The situation network (2026-11-23) — near, 0–6 months: the network calls its industry Semiconductors to win (68%); far, 6–24 months: the network calls its industry Semiconductors & Equipment to lose (65%). A forward test, untested.')
    const h = head(); h.rows.clear(); h.rows.set('45301020', row('sub_industry', '45301020', 'Semiconductors', score(0.4, 0.3)))
    assert.equal(viewLine(viewOf('NVDA', NVDA, h)), 'The situation network (2026-11-23) makes no call on NVDA, its industry or its themes (Semiconductors: wins 40%, loses 30% near).')
    assert.equal(viewLine(null), '')
})

// ─── the reads ───
function fakeDb({ parts = [], companies = [] } = {}) {
    const find = (docs) => () => ({ toArray: async () => docs })
    return {
        db: async () => ({ collection: () => ({ find: find(parts) }) }),
        engineDb: async () => ({ collection: () => ({ find: (q) => {
            assert.equal(q.duplicate_of, null, 'duplicates skipped')
            return { toArray: async () => companies.filter(c => q.symbol.$in.includes(c.symbol)) }
        } }) }),
    }
}
let reads, clock
beforeEach(() => {
    _resetCache(); reads = 0; clock = 1_000
    _setDeps({
        now: () => clock,
        latest: async () => ({ run_id: 'r1' }),
        read: async () => { reads++; return RUN },
        themes: async () => [{ code: 'T_quantum', members: [{ symbol: 'NVDA' }, { symbol: 'qbts' }] }, { code: 'T_not_scored', members: [{ symbol: 'NVDA' }] }],
        ...fakeDb({ parts: [
            { key: 'theme:T_quantum', scores: { rows: [{ symbol: 'NVDA', ...score(0.4, 0.3) }] } },
            { key: 'ind:45301020', scores: { rows: [{ symbol: 'NVDA', ...score(0.2, 0.75) }] } },
            { key: 'ind:other', scores: { rows: [{ symbol: 'NVDA', ...score(0.1, 0.1) }] } },
        ], companies: [NVDA] }),
    })
})

test('networkViews: the run read once and kept; the part\'s call and the GICS codes joined; every asked symbol answered', async () => {
    const v = await networkViews(['nvda', 'QBTS', 'NVDA', ''])
    assert.deepEqual(Object.keys(v), ['NVDA', 'QBTS'])
    assert.equal(v.NVDA.company.near.call, 'lose')
    assert.equal(v.NVDA.company.part, 'ind:45301020', 'of two parts, the one that calls it')
    assert.equal(v.NVDA.industries[0].name, 'Semiconductors')
    assert.deepEqual(v.QBTS.themes.map(t => t.code), ['T_quantum'])
    assert.deepEqual(v.NVDA.themes.map(t => t.code), ['T_quantum'], 'a live theme the run did not score is not a view')
    await networkView('NVDA'); clock += KEEP_MS + 1; await networkView('NVDA')
    assert.equal(reads, 1, 'the same run_id is not read again')
    assert.deepEqual(await networkViews([]), {})
})

test('networkViews: no run, or a failed read → {} (never throws)', async () => {
    _resetCache(); _setDeps({ latest: async () => null })
    assert.deepEqual(await networkViews(['NVDA']), {})
    assert.equal(await readHead(), null)
    _resetCache(); _setDeps({ latest: async () => { throw new Error('down') } })
    assert.deepEqual(await networkViews(['NVDA']), {})
})

test('forecastOf: the odds a row shows — the lead call\'s (company, else a basket, else a theme), else the company\'s scores, else its basket\'s; null without a view', async () => {
    const { forecastOf } = await import('../../services/situation/networkView.js')
    const w = (p_win, p_lose, call = null) => ({ p_win, p_lose, call })
    const view = { symbol: 'GEV', company: { near: w(0.75, 0.17, 'win'), far: w(0.4, 0.2) }, industries: [{ name: 'Heavy Electrical Equipment', near: w(0.5, 0.1), far: w(0.62, 0.1, 'win') }], themes: [] }
    assert.deepEqual(forecastOf(view, 'near'), { window: 'near', on: 'company', name: 'GEV', call: 'win', p_win: 0.75, p_lose: 0.17 })
    assert.deepEqual(forecastOf(view, 'far'), { window: 'far', on: 'industry', name: 'Heavy Electrical Equipment', call: 'win', p_win: 0.62, p_lose: 0.1 })
    const quiet = { symbol: 'X', company: null, industries: [{ name: 'Banks', near: w(0.3, 0.2), far: null }], themes: [] }
    assert.deepEqual(forecastOf(quiet, 'near'), { window: 'near', on: 'industry', name: 'Banks', call: null, p_win: 0.3, p_lose: 0.2 })
    assert.equal(forecastOf(quiet, 'far'), null)
    assert.equal(forecastOf(null), null)
})

test('a name whose only call is its SECTOR\'s: the sector speaks, and is called a sector', () => {
    const h = head()
    for (const code of ['45301020', '453010']) h.rows.delete(code)
    h.rows.set('S_45', row('sector', 'S_45', 'Information Technology (sector)', score(0.7, 0.1)))
    const v = viewOf('NVDA', NVDA, h)
    assert.deepEqual(leadCall(v, 'near'), { on: 'sector', name: 'Information Technology', call: 'win', p: 0.7 })
    assert.equal(speaksFor(v, 'near').code, 'S_45')
    assert.match(viewLine(v), /the network calls its sector Information Technology to win \(70%\)/)
})
