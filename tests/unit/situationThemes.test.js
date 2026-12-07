// THEMES (services/situation/themes.js; situation-network-layers.md §8.4; Roy, 2026-11-27): a named group of listed
// companies across industries, a unit parallel to an industry — mapped, scored and called like one, decided by stories,
// kept out of the industry series. Proposed, then live only when Roy confirms; at most MAX_LIVE live.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkTheme, themeCode, isThemeCode, themeTargets, withThemes, themeLines, proposeThemeRecord, confirmTheme, dropTheme, listThemes, MAX_LIVE, LIVE_GUARD, _setDeps } from '../../services/situation/themes.js'
import { exposureLine } from '../../services/situation/exposure.js'
import { joinText } from '../../services/situation/join.js'
import { writeTrees, _setIO as setGrowIO } from '../../services/situation/grow.js'
import { callsOf } from '../../services/situation/scorecard.js'

const grid = { code: 'T_grid_equipment', name: 'Grid equipment', status: 'live', description: 'Transformers, switchgear and cables for the grid and data centres.',
    members: [{ symbol: 'ETN', name: 'Eaton' }, { symbol: 'GEV', name: 'GE Vernova' }, { symbol: 'HUBB', name: 'Hubbell' }],
    evidence: [{ date: '2026-11-20', text: 'Transformer lead times of 2–4 years', url: 'https://x' }] }

test('checkTheme: a code from the name, members as tickers (deduped), a live theme needs two; themeCode and isThemeCode', () => {
    assert.equal(themeCode('Grid equipment'), 'T_grid_equipment')
    assert.equal(themeCode('Optics in AI data centres!'), 'T_optics_in_ai_data')
    assert.equal(themeCode('Satellite broadband'), 'T_satellite_broadband')
    assert.equal(themeCode('Optics in data centres'), 'T_optics_in_data_centres')
    assert.deepEqual([isThemeCode('T_grid_equipment'), isThemeCode('20104010'), isThemeCode('T_')], [true, false, false])
    const c = checkTheme({ name: 'Quantum', members: [{ symbol: 'ionq' }, { symbol: 'IONQ' }, { symbol: 'RGTI' }, { symbol: 'not a ticker' }] })
    assert.deepEqual([c.value.code, c.value.status, c.value.members.map(m => m.symbol)], ['T_quantum', 'proposed', ['IONQ', 'RGTI']])
    assert.match(checkTheme({ name: 'Q', status: 'live', members: [{ symbol: 'IONQ' }] }).reason, /at least two/)
    assert.match(checkTheme({ name: '' }).reason, /needs its name/)
})

test('a live theme is a row beside the industries: level theme, its own code, named so; the mapping is told what it is', () => {
    const t = themeTargets([grid, { ...grid, code: 'T_quantum', status: 'proposed' }])
    assert.deepEqual(t.map(x => [x.code, x.level, x.name]), [['T_grid_equipment', 'theme', 'Grid equipment (theme)']])
    const inds = withThemes([{ code: '20104010', name: 'Electrical Components', level: 'sub_industry' }], [grid])
    assert.deepEqual(inds.map(i => i.code), ['20104010', 'T_grid_equipment'])
    assert.deepEqual(withThemes(inds, [grid]).length, 2, 'never twice')
    assert.match(exposureLine(t[0]), /^T_grid_equipment Grid equipment \(theme\): a THEME, .* Members: ETN, GEV, HUBB\./)
})

test('the joined reading lists the live themes with members and evidence', () => {
    const text = joinText({ state: { as_of: '2026-11-27', sections: {} }, themes: [grid] })
    assert.match(text, /THE THEMES TO WATCH/)
    assert.match(text, /- T_grid_equipment Grid equipment: Transformers.* Members: ETN, GEV, HUBB\. Latest: 2026-11-20 Transformer lead times/)
    assert.doesNotMatch(joinText({ state: { as_of: '2026-11-27', sections: {} } }), /THEMES/)
    assert.deepEqual(themeLines([{ ...grid, status: 'dropped' }]), [])
})

test('writing the trees: a live theme no story decides is asked for once more; its story names it', async () => {
    const asked = []
    const raw = (question, over = {}) => ({ question, layer: 'macro', tree: 't', options: [{ key: 'a', label: 'A', rough: 50 }, { key: 'b', label: 'B', rough: 50 }], impact: 'high', uncertainty: 'high', why: 'w', industries: [], months: 3, core: 'none', from_answered: null, role: 'decision', of: null, ...over })
    const cores = ['inflation_fed_rates', 'growth_jobs', 'energy', 'tariffs_trade', 'geopolitics'].map(c => raw(`${c}?`, { core: c, tree: c }))
    setGrowIO({ payer: async () => null, record: async () => {}, system: (k) => k, call: async (a) => {
        a.onUsage({ input_tokens: 10, output_tokens: 1 }, 'claude-sonnet-5-5')
        if (a.systemPrompt === 'stories') { asked.push(a.user); return { data: { stories: /Nothing else\.$/.test(a.user) ? [raw('Do grid-equipment makers report record backlogs in Q4 2026 results?', { tree: 'grid', industries: ['T_grid_equipment'] })] : cores } } }
        return { data: { branches: [] } }
    } })
    const r = await writeTrees({ text: 'T', industries: [{ code: 'T_grid_equipment', name: 'Grid equipment (theme)' }], sectors: [], maxDepth: 1, themes: [{ code: 'T_grid_equipment', name: 'Grid equipment' }] })
    assert.equal(r.ok, true, r.reason)
    assert.match(asked[1], /These THEMES have no story of their OWN[^\n]*not the broad drivers[^\n]*\n- T_grid_equipment Grid equipment/)
    assert.ok(r.questions.some(q => q.industries.includes('T_grid_equipment')))
    assert.deepEqual(r.gaps, [])
})

test('the scorecard keeps themes out of the industry baskets: their own series', () => {
    const rows = [{ level: 'sub_industry', code: '20104010', p_win: 0.8, p_lose: 0.1 }, { level: 'theme', code: 'T_grid_equipment', p_win: 0.9, p_lose: 0 }]
    assert.deepEqual(callsOf(rows, '2026-11-27').long, ['sub_industry:20104010'])
})

test('the store: proposed, then live only on confirm (with Roy\'s own members if given), no cap on live themes (2026-12-07), only a runaway guard; dropped stays as a record', async () => {
    const docs = []
    const coll = { findOne: async (q) => docs.find(d => d.code === q.code) ?? null, countDocuments: async (q) => docs.filter(d => d.status === q.status).length,
        updateOne: async (q, u, o) => { let d = docs.find(x => x.code === q.code && (!q.status || x.status !== q.status.$ne)); if (!d && o?.upsert) { d = { code: q.code }; docs.push(d) } if (!d) return { matchedCount: 0 }; Object.assign(d, u.$set); return { matchedCount: 1 } },
        find: (q) => ({ sort: () => ({ toArray: async () => docs.filter(d => !q.status || d.status === q.status) }) }) }
    _setDeps({ db: async () => ({ collection: () => coll }), now: () => new Date('2026-11-27T10:00:00Z') })
    assert.equal((await proposeThemeRecord({ name: 'Quantum', members: [{ symbol: 'IONQ' }, { symbol: 'RGTI' }], named_by: 'finder' })).ok, true)
    assert.deepEqual((await listThemes({ status: 'proposed' })).map(t => [t.code, t.created_on]), [['T_quantum', '2026-11-27']])
    const c = await confirmTheme('T_quantum', { members: [{ symbol: 'IONQ' }, { symbol: 'QBTS' }, { symbol: 'RGTI' }] })
    assert.deepEqual([c.ok, c.theme.status, c.theme.members.map(m => m.symbol), c.theme.confirmed_on], [true, 'live', ['IONQ', 'QBTS', 'RGTI'], '2026-11-27'])
    assert.match((await confirmTheme('T_quantum')).reason, /live already/)
    assert.match((await proposeThemeRecord({ name: 'Quantum', members: [] })).reason, /live already/)
    assert.equal(MAX_LIVE, Infinity)
    for (let i = 0; i < 20; i++) docs.push({ code: `T_x${i}`, status: 'live' })
    await proposeThemeRecord({ name: 'Optics', members: [{ symbol: 'LITE' }, { symbol: 'COHR' }] })
    assert.equal((await confirmTheme('T_optics')).ok, true, '21 live — no cap')
    for (let i = 20; i < LIVE_GUARD; i++) docs.push({ code: `T_x${i}`, status: 'live' })
    await proposeThemeRecord({ name: 'Lasers', members: [{ symbol: 'LITE' }, { symbol: 'COHR' }] })
    assert.match((await confirmTheme('T_lasers')).reason, /a guard on a runaway/)
    assert.equal((await dropTheme('T_quantum')).ok, true)
    assert.equal(docs.find(d => d.code === 'T_quantum').status, 'dropped')
})

test('a code another theme owns is refused (codes are cut to 24 characters)', async () => {
    const docs = [{ code: 'T_optics_in_ai_data', name: 'Optics in AI data centres', status: 'proposed' }]
    _setDeps({ db: async () => ({ collection: () => ({ findOne: async (q) => docs.find(d => d.code === q.code) ?? null, updateOne: async () => ({ matchedCount: 1 }) }) }), now: () => new Date('2026-11-27T10:00:00Z') })
    assert.match((await proposeThemeRecord({ name: 'Optics in AI data centers' })).reason, /belongs to "Optics in AI data centres"/)
    assert.equal((await proposeThemeRecord({ name: 'optics in AI data centres' })).ok, true, 'the same theme again is an update')
})

test('a story keeps the themes it was written for, so a weekly sees the theme covered whatever the mapping did', async () => {
    const { checkNode } = await import('../../services/situation/model.js')
    const { nodesAsQuestions } = await import('../../services/situation/grow.js')
    const n = checkNode({ node_id: 'node_1', tree: 'grid', question: 'Do grid makers report record backlogs by 2027-02-28?', set_by: 'llm', impact: 'high', asked_on: '2026-11-27',
        resolve_by: '2027-02-28', themes: ['T_grid_equipment', 'bad code'],
        options: [{ key: 'yes', label: 'Yes', p: 0.6, signpost: 's' }, { key: 'no', label: 'No', p: 0.4, signpost: 's' }] })
    assert.equal(n.ok, true, n.reason)
    assert.deepEqual(n.value.themes, ['T_grid_equipment'])
    assert.deepEqual(nodesAsQuestions([n.value], '2026-11-27')[0].industries, ['T_grid_equipment'])
    assert.equal('themes' in checkNode({ ...n.value, themes: [] }).value, false, 'no field on a node with none')
})

test('the proposer: members checked against the listings, evidence only from the searches inside the window, saved as proposed', async () => {
    const { proposeTheme, readProposal } = await import('../../services/situation/themes.js')
    const saved = []
    const answer = ['DESCRIPTION | Quantum computers move from labs to contracts. Real if paid contracts grow.',
        'EVIDENCE | 2026-11-10 | https://www.example.com/rigetti?x=1 | HPCwire | Rigetti signs a $100M Commerce award.',
        'EVIDENCE | 2026-11-11 | https://made-up.com/a | X | Not from the searches.',
        'EVIDENCE | 2025-01-01 | https://example.com/old | Y | Too old.',
        'MEMBER | IONQ | IonQ | pure play', 'MEMBER | RGTI | Rigetti | pure play', 'MEMBER | QNTM | Quantinuum | private'].join('\n')
    const results = [{ url: 'https://example.com/rigetti' }, { url: 'https://example.com/old' }]
    const p = readProposal(answer, results, '2026-07-30', '2026-11-27')
    assert.deepEqual([p.evidence.length, p.refused.url, p.refused.date, p.members.length], [1, 1, 1, 3])
    _setDeps({ now: () => new Date('2026-11-27T10:00:00Z'), payer: async () => null, system: () => 'S',
        call: async (a) => { assert.match(a.user, /THE THEME: Quantum\.\nTHE WINDOW: 2026-07-30 to 2026-11-27/); a.onUsage({ input_tokens: 1000, output_tokens: 100 }, 'claude-sonnet-5-5'); return { text: answer, results } },
        listing: async (s) => (s === 'QNTM' ? null : { name: `${s} Inc`, activelyTrading: true }),
        db: async () => ({ collection: () => ({ findOne: async () => null, updateOne: async (q, u) => { saved.push(u.$set); return { matchedCount: 1 } } }) }) })
    const r = await proposeTheme({ name: 'Quantum' })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual([r.dropped, saved[0].status, saved[0].members.map(m => m.symbol), saved[0].evidence[0].date], [['QNTM'], 'proposed', ['IONQ', 'RGTI'], '2026-11-10'])
    assert.ok(r.cost_usd > 0)
    _setDeps({ listing: async () => null })
    assert.match((await proposeTheme({ name: 'Quantum' })).reason, /fewer than two listed members/)
})

test('the theme line: equal-weight daily returns from 100; a member missing a day sits it out', async () => {
    const { themeLevels } = await import('../../services/situation/themes.js')
    const l = themeLevels(new Map([
        ['A', [{ date: '2026-11-02', close: 10 }, { date: '2026-11-03', close: 11 }, { date: '2026-11-04', close: 11 }]],
        ['B', [{ date: '2026-11-02', close: 20 }, { date: '2026-11-04', close: 18 }]],
    ]))
    assert.deepEqual(l.dates, ['2026-11-02', '2026-11-03', '2026-11-04'])
    assert.deepEqual(l.levels.map(x => +x.toFixed(4)), [100, 110, 110], 'B has no 11-03, so it sits out 11-03 and 11-04 (no day before)')
    assert.deepEqual(themeLevels(new Map()), { dates: [], levels: [] })
})

test('theme calls: the theme rows alone, each side on its own line, against the INDUSTRIES\' average', async () => {
    const { themeCallsOf, sides } = await import('../../services/situation/scorecard.js')
    const rows = [{ level: 'theme', code: 'T_grid_equipment', p_win: 0.7, p_lose: 0.1, held: { p_win: 0.65, p_lose: 0.1 } },
        { level: 'theme', code: 'T_quantum_computing', p_win: 0.7, p_lose: 0.1, held: { p_win: 0.5, p_lose: 0.1 } },
        { level: 'sub_industry', code: '20104010', p_win: 0.9, p_lose: 0 }]
    const c = themeCallsOf(rows, '2026-11-02')
    assert.deepEqual(c, { as_of: '2026-11-02', long: ['theme:T_grid_equipment'], short: [] }, 'quantum does not hold on the open questions')
    const dates = ['2026-11-02', '2026-11-03', '2026-11-04']
    const index = Array.from({ length: 10 }, (_, i) => ({ _id: `sub_industry:${i}`, dates, levels: [100, 100, 101] }))
    const legs = [{ _id: 'theme:T_grid_equipment', dates, levels: [100, 100, 105] }]
    const [x] = sides([c], index, 2, 0, legs)
    assert.equal(+x.long.toFixed(4), 0.04)
    assert.equal(x.short, null)
})

test('the scorecard reads open and held, so its calls follow the call rule', async () => {
    const fs = await import('node:fs')
    assert.match(fs.readFileSync(new URL('../../services/situation/scorecard.js', import.meta.url), 'utf8'), /p_lose: 1, open: 1, held: 1,/)
})

test('the theme finder: blocks read apart; one on file, one without evidence skipped, every theme read (no cap since 2026-12-07); the rest PROPOSED by the finder', async () => {
    const { findThemes, readFinder, finderRecord, FINDER_GUARD } = await import('../../services/situation/themes.js')
    const ev = (d, u) => `EVIDENCE | ${d} | ${u} | Src | Something concrete happened.`
    const answer = [
        'Here is what I found.',
        'THEME | Grid equipment', 'DESCRIPTION | Already on file.', ev('2026-11-20', 'https://a.com/1'), 'MEMBER | ETN | Eaton | x', 'MEMBER | GEV | GE Vernova | x',
        'THEME | Space launch', 'DESCRIPTION | Rockets. Real if launches grow.', ev('2026-11-20', 'https://a.com/2'), 'MEMBER | RKLB | Rocket Lab | pure', 'MEMBER | FLY | Firefly | pure',
        'THEME | Talk only', 'DESCRIPTION | Buzz.', ev('2026-11-20', 'https://made-up.com/x'), 'MEMBER | AAA | A | x', 'MEMBER | BBB | B | x',
        'THEME | Private stuff', 'DESCRIPTION | Mostly private.', ev('2026-11-21', 'https://a.com/3'), 'MEMBER | PRIV | P | x', 'MEMBER | RKLB | Rocket Lab | x',
        'THEME | A fifth', 'DESCRIPTION | Over the cap.', ev('2026-11-21', 'https://a.com/4'), 'MEMBER | XX | X | x', 'MEMBER | YY | Y | x',
    ].join('\n')
    const results = ['https://a.com/1', 'https://a.com/2', 'https://a.com/3', 'https://a.com/4'].map(url => ({ url }))
    const blocks = readFinder(answer, results, '2026-07-30', '2026-11-27')
    assert.equal(blocks.length, 5, 'every theme it found (no cap since 2026-12-07)')
    assert.deepEqual(blocks.slice(0, 3).map(b => [b.name, b.evidence.length, b.members.length]), [['Grid equipment', 1, 2], ['Space launch', 1, 2], ['Talk only', 0, 2]])
    const many = [...Array(FINDER_GUARD + 2)].map((_, i) => `THEME | T${i}\nDESCRIPTION | d`).join('\n')
    assert.equal(readFinder(many, [], '2026-07-30', '2026-11-27').length, FINDER_GUARD, 'a runaway answer cut at the guard')
    const saved = [], docs = [{ code: 'T_grid_equipment', name: 'Grid equipment', status: 'live', members: [], named_by: 'roy' }]
    let asked = null
    _setDeps({ now: () => new Date('2026-11-27T10:00:00Z'), payer: async () => null, finderSystem: () => 'F',
        call: async (a) => { asked = a; a.onUsage({ input_tokens: 2000, output_tokens: 300 }, 'claude-sonnet-5-5'); return { text: answer, results } },
        listing: async (s) => (['RKLB', 'FLY'].includes(s) ? { name: s, activelyTrading: true } : null),
        db: async () => ({ collection: () => ({
            find: () => ({ sort: () => ({ toArray: async () => docs }) }),
            findOne: async (q) => docs.find(d => d.code === q.code) ?? null,
            updateOne: async (q, u) => { saved.push(u.$set); return { matchedCount: 1 } } }) }) })
    const r = await findThemes({ asOf: '2026-11-27' })
    assert.match(asked.user, /ALREADY ON THE LIST[^\n]*Grid equipment/)
    assert.deepEqual(r.proposed, ['T_space_launch'])
    assert.deepEqual(r.skipped.map(x => [x.name, x.why.split(' ')[0]]), [['Grid equipment', 'already'], ['Talk only', 'no'], ['Private stuff', 'fewer'], ['A fifth', 'fewer']])
    assert.deepEqual([saved[0].named_by, saved[0].status, saved[0].members.map(m => m.symbol)], ['finder', 'proposed', ['RKLB', 'FLY']])
    assert.ok(r.cost_usd > 0)
    _setDeps({ call: async () => { throw new Error('down') } })
    assert.deepEqual((await findThemes({ asOf: '2026-11-27' })).gaps, ["the theme finder's search failed: down"])
    assert.deepEqual(finderRecord([{ named_by: 'finder', status: 'live', confirmed_on: '2026-11-28' }, { named_by: 'finder', status: 'proposed' }, { named_by: 'finder', status: 'dropped', confirmed_on: null }, { named_by: 'roy', status: 'live' }]),
        { proposed: 3, confirmed: 1, dropped: 1, waiting: 1 })
})

test('themeLeads: the week\'s big events, the triage\'s passes and the themes heating up, a line each; the finder is shown them as leads, never as evidence', async () => {
    const { themeLeads, findThemes } = await import('../../services/situation/themes.js')
    const flags = { big: [{ symbol: 'CRWD', name: 'CrowdStrike', why: 'agreed to be bought' }],
        surprising: [{ symbol: 'IONQ', name: 'IonQ', kind: 'insider_first', day: 'd', why: 'first insider buy in years' }, { symbol: 'X', name: 'X', kind: 'move', day: 'd', why: 'a move' }],
        triage: { verdicts: [{ symbol: 'IONQ', kind: 'insider_first', day: 'd', pass: true }, { symbol: 'X', kind: 'move', day: 'd', pass: false }] },
        heat: [{ name: 'Quantum computing', signals: [{ signal: '1.01', showing: ['IONQ', 'RGTI', 'QBTS'] }] }] }
    assert.deepEqual(themeLeads(flags), ['CRWD CrowdStrike: agreed to be bought', 'IONQ IonQ: first insider buy in years', 'the theme Quantum computing is heating up: 1.01 at IONQ, RGTI, QBTS'])
    assert.deepEqual(themeLeads(null), [])
    let user = null
    _setDeps({ listThemes: undefined, call: async (a) => { user = a.user; return { text: '', results: [] } } })
    await findThemes({ asOf: '2026-11-27', leads: themeLeads(flags) })
    assert.match(user, /LEADS FROM THE HOUSE'S COMPANY SCAN \(3[\s\S]*A lead alone is never evidence[\s\S]*- CRWD CrowdStrike: agreed to be bought/)
})


test('themeChecks: enough listed members and dated evidence, not mostly a live theme, and no cap on how many are live (a runaway guard only)', async () => {
    const { themeChecks, THEME_MIN_MEMBERS } = await import('../../services/situation/themes.js')
    const m = (...xs) => xs.map(symbol => ({ symbol }))
    const ok = { code: 'T_n', members: m('CEG', 'VST', 'CCJ', 'GEV'), evidence: [{ text: 'a' }, { text: 'b' }] }
    const grid = { code: 'T_grid', name: 'Grid equipment', members: m('GEV', 'ETN') }
    assert.deepEqual(themeChecks(ok, [grid]), { ok: true, reasons: [] })
    assert.match(themeChecks({ ...ok, members: m('CEG', 'VST') }, []).reasons.join(), new RegExp(`2 listed companies, ${THEME_MIN_MEMBERS} are needed`))
    assert.match(themeChecks({ ...ok, evidence: [] }, []).reasons.join(), /too little dated evidence/)
    assert.match(themeChecks({ ...ok, members: m('GEV', 'ETN', 'X') }, [grid]).reasons.join(), /in the live theme "Grid equipment"/)
    assert.equal(themeChecks(ok, Array.from({ length: 50 }, (_, i) => ({ code: `T_${i}`, name: `${i}`, members: [] }))).ok, true, '50 live — no cap')
})

/** A fake situation db: themes and the claims (an atomic conditional upsert, a unique _id insert). */
function fakeDb(themes = []) {
    const state = { themes: [...themes], claims: new Map() }
    const dup = () => Object.assign(new Error('E11000 duplicate key'), { code: 11000 })
    const themesColl = {
        find: (q = {}) => { const rows = () => state.themes.filter(d => !q.status || d.status === q.status); return { toArray: async () => rows(), sort: () => ({ toArray: async () => rows() }) } },
        findOne: async (q) => state.themes.find(d => d.code === q.code) ?? null, countDocuments: async (q) => state.themes.filter(d => d.status === q.status).length,
        updateOne: async (q, u) => { const i = state.themes.findIndex(d => d.code === q.code); if (i === -1) state.themes.push({ ...u.$set }); else state.themes[i] = { ...state.themes[i], ...u.$set }; return { matchedCount: 1 } },
    }
    const claimsColl = {
        findOne: async (q) => state.claims.get(q._id) ?? null,
        insertOne: async (d) => { if (state.claims.has(d._id)) throw dup(); state.claims.set(d._id, { ...d }) },
        deleteOne: async (q) => { state.claims.delete(q._id) },
        updateOne: async (q, u) => { const d = state.claims.get(q._id); if (d) { if (q.n && !(d.n < q.n.$lt)) throw dup(); d.n += u.$inc.n } else state.claims.set(q._id, { _id: q._id, n: u.$inc.n }) },
    }
    return { state, db: async () => ({ collection: (name) => (name === 'situation_theme_claims' ? claimsColl : themesColl) }) }
}

test('addUserTheme: a reasonable USER proposal goes live and is scored now, one notice; one that fails the checks stays proposed; on file is not searched again; a dropped one, or one waiting for Roy, is never made live by a question', async () => {
    const { addUserTheme } = await import('../../services/situation/themes.js')
    const answer = ['DESCRIPTION | Nuclear plant owners and fuel suppliers.', 'EVIDENCE | 2026-11-20 | https://example.com/a | A | NRC permit.', 'EVIDENCE | 2026-11-21 | https://example.com/b | B | Fuel deal.',
        'MEMBER | CEG | Constellation | fleet', 'MEMBER | VST | Vistra | fleet', 'MEMBER | CCJ | Cameco | fuel'].join('\n')
    const results = [{ url: 'https://example.com/a' }, { url: 'https://example.com/b' }]
    const cards = [], calls = [], scored = []
    let f = fakeDb()
    const deps = () => ({ now: () => new Date('2026-11-30T10:00:00Z'), payer: async () => null, system: () => 'S', db: f.db,
        call: async (a) => { calls.push(a.user); return { text: answer, results } }, listing: async (s) => ({ name: `${s} Inc`, activelyTrading: true }),
        tellRoy: async (content) => { cards.push(content) }, scoreNow: async (code) => { scored.push(code); return { ok: true, run_id: 'run_t', cost_usd: 1.5 } } })
    _setDeps(deps())
    const r = await addUserTheme({ name: 'Nuclear power', question: 'Is nuclear interesting?' })
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual([r.live, r.theme.status, scored, f.state.themes[0].named_by], [true, 'live', ['T_nuclear_power'], 'user'])
    assert.match(cards[0], /it is now a LIVE theme \(3 companies: CEG, VST, CCJ\), scored into the network now/)
    assert.equal(f.state.claims.has('code:T_nuclear_power'), false)                                     // the group's lock freed
    assert.equal(f.state.claims.get('day:2026-11-30').n, 1)                                              // the day's slot taken
    const again = await addUserTheme({ name: 'nuclear power' })
    assert.deepEqual([again.live, again.already, calls.length, scored.length], [true, 'live', 1, 1])
    // A user proposal that fails the checks: proposed, said why — and Roy hears it ONCE.
    f = fakeDb([{ code: 'T_small_thing', name: 'Small thing', status: 'proposed', named_by: 'user', created_on: '2026-11-29', members: [{ symbol: 'A' }, { symbol: 'B' }], evidence: [] }]); _setDeps(deps())
    const weak = await addUserTheme({ name: 'Small thing' })
    assert.deepEqual([weak.live, weak.already], [false, 'proposed'])
    assert.match(weak.reasons.join(), /2 listed companies/)
    const n = cards.length
    await addUserTheme({ name: 'Small thing' })
    assert.equal(cards.length, n)                                                                         // one notice a theme
    // Waiting for Roy (the finder's): never made live by a question.
    f = fakeDb([{ code: 'T_finder_one', name: 'Finder one', status: 'proposed', named_by: 'finder', members: [{ symbol: 'A' }, { symbol: 'B' }, { symbol: 'C' }], evidence: [{}, {}] }]); _setDeps(deps())
    const waiting = await addUserTheme({ name: 'Finder one' })
    assert.deepEqual([waiting.live, waiting.already, scored.length], [false, 'waiting', 1])
    // Dropped: not by its name, nor under another name with its companies.
    f = fakeDb([{ code: 'T_nuclear_energy', name: 'Nuclear energy', status: 'dropped', members: [{ symbol: 'CEG' }, { symbol: 'VST' }, { symbol: 'CCJ' }], evidence: [] }]); _setDeps(deps())
    assert.equal((await addUserTheme({ name: 'Nuclear energy' })).already, 'dropped')
    const renamed = await addUserTheme({ name: 'Nuclear power' })
    assert.equal(renamed.live, false)
    assert.match(renamed.reasons.join(), /were in the theme "Nuclear energy", which the house dropped/)
    // The day's searches: reserved before the search, a failed one counting; a group being added is locked.
    f = fakeDb(); f.state.claims.set('day:2026-11-30', { _id: 'day:2026-11-30', n: 3 }); _setDeps(deps())
    // No daily cap since 2026-12-07 (Roy: "I don't want to limit things while developing"): the search goes on, counted.
    const uncapped = await addUserTheme({ name: 'Uranium miners' })
    assert.equal(uncapped.reason ?? null, null)
    assert.equal(f.state.claims.get('day:2026-11-30').n, 4)
    f = fakeDb(); f.state.claims.set('code:T_uranium_miners', { _id: 'code:T_uranium_miners' }); _setDeps(deps())
    assert.match((await addUserTheme({ name: 'Uranium miners' })).reason, /another question is adding it right now/)
})

test('addUserTheme for a user\'s ANALYSIS (axl-analysis-offer.md §2 1 + 3): never capped (the day still counted); one waiting for Roy goes live too', async () => {
    const { addUserTheme } = await import('../../services/situation/themes.js')
    const answer = ['DESCRIPTION | Uranium miners.', 'EVIDENCE | 2026-11-20 | https://example.com/a | A | x.', 'EVIDENCE | 2026-11-21 | https://example.com/b | B | y.',
        'MEMBER | CCJ | Cameco | m', 'MEMBER | UEC | Uranium Energy | m', 'MEMBER | NXE | NexGen | m'].join('\n')
    const scored = []
    let f = fakeDb(); f.state.claims.set('day:2026-11-30', { _id: 'day:2026-11-30', n: 3 })
    const deps = () => ({ now: () => new Date('2026-11-30T10:00:00Z'), payer: async () => null, system: () => 'S', db: f.db,
        call: async () => ({ text: answer, results: [{ url: 'https://example.com/a' }, { url: 'https://example.com/b' }] }), listing: async (s) => ({ name: `${s} Inc`, activelyTrading: true }),
        tellRoy: async () => {}, scoreNow: async (code) => { scored.push(code); return { ok: true, cost_usd: 0 } } })
    _setDeps(deps())
    const r = await addUserTheme({ name: 'Uranium miners', capped: false, force: true })
    assert.deepEqual([r.ok, r.live], [true, true])
    assert.equal(f.state.claims.get('day:2026-11-30').n, 4)
    f = fakeDb([{ code: 'T_finder_one', name: 'Finder one', status: 'proposed', named_by: 'finder', created_on: '2026-11-29', members: [{ symbol: 'CCJ' }, { symbol: 'UEC' }, { symbol: 'NXE' }], evidence: [{ url: 'https://example.com/a' }, { url: 'https://example.com/b' }] }]); _setDeps(deps())
    assert.equal((await addUserTheme({ name: 'Finder one' })).already, 'waiting', 'a question still waits for Roy')
    const forced = await addUserTheme({ name: 'Finder one', capped: false, force: true })
    assert.equal(forced.already === 'waiting', false)
})

test('liveFound: the finder\'s themes made live at once when reasonable; one that fails the checks stays proposed, with why; foundLines says both', async () => {
    const { liveFound, foundLines } = await import('../../services/situation/themes.js')
    const ev = [{ url: 'https://e/a' }, { url: 'https://e/b' }]
    const f = fakeDb([
        { code: 'T_good', name: 'Good', status: 'proposed', named_by: 'finder', created_on: '2026-12-01', members: [{ symbol: 'A' }, { symbol: 'B' }, { symbol: 'C' }], evidence: ev },
        { code: 'T_thin', name: 'Thin', status: 'proposed', named_by: 'finder', created_on: '2026-12-01', members: [{ symbol: 'D' }], evidence: ev },
    ])
    _setDeps({ db: f.db, now: () => new Date('2026-12-07T10:00:00Z') })
    const r = await liveFound(['T_good', 'T_thin', 'T_none'])
    assert.deepEqual(r.live, ['T_good'])
    assert.equal(f.state.themes.find(t => t.code === 'T_good').status, 'live')
    assert.deepEqual(r.held.map(h => h.code), ['T_thin', 'T_none'])
    assert.match(r.held[0].reasons.join(), /listed companies/)
    assert.deepEqual(foundLines(r).slice(0, 2), ['new themes LIVE from the finder: T_good — drop any that should not be one', "the finder's T_thin stays proposed: it has 1 listed companies, 3 are needed"])
    assert.deepEqual(await liveFound([]), { live: [], held: [] })
})

test('toNodes: a follow-up written for a theme keeps it (grow.ownsTheme reads it next week — dropped, the theme asked for its story again every weekly)', async () => {
    const { toNodes } = await import('../../services/situation/odds.js')
    const { ownsTheme, nodesAsQuestions } = await import('../../services/situation/grow.js')
    const c = { p: [0.5, 0.5], spread: 0, confidence: 'high', reasoning: 'r', base_rate: null, lag: null, resolve_by: '2027-03-01', signposts: { a: 's', b: 's' } }
    const q = (id, given = null) => ({ id, question: `${id}?`, tree: 't', layer: 'macro', impact: 'high', uncertainty: 'high', why: 'w', industries: id === 'f' ? ['T_nuke', '45301020'] : [], given, answered: null, options: [{ key: 'a', label: 'A', rough: 0.5, ends: null }, { key: 'b', label: 'B', rough: 0.5, ends: null }] })
    const made = toNodes([q('p'), q('f', { q: 'p', option: 'a' })], new Map([['p', c], ['f', c]]), '2026-11-30')
    const f = made.nodes.find(n => n.question === 'f?')
    assert.deepEqual(f.themes, ['T_nuke'])
    assert.equal(ownsTheme(nodesAsQuestions(made.nodes, '2026-11-30').find(x => x.question === 'f?'), 'T_nuke'), true)
})
