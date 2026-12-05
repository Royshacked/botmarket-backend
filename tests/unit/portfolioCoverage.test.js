import { test } from 'node:test'
import assert from 'node:assert/strict'

import { _formatCoverage, _cleanScreenRequest, makeCoverageHandler } from '../../services/agents/portfolio.agent.service.js'

// Atlas P4d — get_coverage read (Analyst→Atlas pull): render coverage for construction (pure).

test('formats each covered name with rating, our PT, the gap vs Street, status, thesis', () => {
    const out = _formatCoverage([
        { symbol: 'NVDA', rating: 'buy', price_target: { value: 200 }, gap: { our_pt: 200, consensus_pt: 180, pct: 11.1 }, status: 'active', thesis: 'AI data-center compounder' },
        { symbol: 'MSFT', rating: 'hold', price_target: { value: 420 }, gap: { our_pt: 420, consensus_pt: 428, pct: -1.9 }, status: 'active', thesis: 'fairly valued' },
    ])
    assert.match(out, /NVDA \[buy\] our PT 200 \(\+11\.1% vs Street 180\) · active — AI data-center compounder/)
    assert.match(out, /MSFT \[hold\] our PT 420 \(-1\.9% vs Street 428\)/)
})

test('empty coverage → a clear "nothing researched" read', () => {
    assert.match(_formatCoverage([]), /No house coverage yet/)
    assert.match(_formatCoverage(null), /No house coverage yet/)
    // and the empty pool is an instruction to source the sleeve, not to stop
    assert.match(_formatCoverage([]), /Emit a <screen_request> for this sleeve/)
})

test('missing fields degrade gracefully (no PT / no gap / no thesis / unrated)', () => {
    const out = _formatCoverage([{ symbol: 'ABC' }])
    assert.match(out, /- ABC \[unrated\] · active/)   // no PT block, no thesis, default status
    assert.doesNotMatch(out, /our PT/)
})

// ── grouped by sleeve — a sleeve is a GICS sub-industry (atlas-industry-sleeves.md, 2026-10-19) ──────
const SUBS = {
    NVDA: { sub_code: '45301020', sub_industry: 'Semiconductors', sector: 'Information Technology' },
    AVGO: { sub_code: '45301020', sub_industry: 'Semiconductors', sector: 'Information Technology' },
    XOM:  { sub_code: '10102010', sub_industry: 'Integrated Oil & Gas', sector: 'Energy' },
}
test('names are grouped under their GICS sub-industry, one heading each', () => {
    const out = _formatCoverage([
        { symbol: 'NVDA', rating: 'buy',  sector: 'Technology' },
        { symbol: 'XOM',  rating: 'buy',  sector: 'Energy' },
        { symbol: 'AVGO', rating: 'hold', sector: 'Technology' },
    ], { subs: SUBS })
    const semis = out.indexOf('Semiconductors (45301020) [Information Technology]:')
    const oil   = out.indexOf('Integrated Oil & Gas (10102010) [Energy]:')
    assert.ok(semis > -1 && oil > -1, 'both industry headings present')
    assert.ok(semis < out.indexOf('NVDA') && out.indexOf('NVDA') < oil, 'NVDA sits under Semiconductors')
    assert.ok(oil < out.indexOf('XOM'))
    assert.equal(out.match(/^Semiconductors \(45301020\)/gm).length, 1, 'AVGO joins the same heading')
    assert.ok(out.indexOf('AVGO') < oil)
})

test('a name the GICS table does not know sits under its sector, marked, after the industries; no sector at all is last', () => {
    const out = _formatCoverage([
        { symbol: 'ABC' },
        { symbol: 'ZZZ', sector: 'Energy' },
        { symbol: 'XOM', sector: 'Energy' },
    ], { subs: SUBS })
    assert.match(out, /Energy — industry not in the house's GICS table/)
    assert.match(out, /Unclassified \(no industry or sector recorded/)
    assert.ok(out.indexOf('Integrated Oil & Gas') < out.indexOf('Energy — industry not'), 'industries first')
    assert.ok(out.indexOf('Energy — industry not') < out.indexOf('Unclassified'), 'the unclassified bucket comes last')
})

test('an empty industry read names the sleeve to source, by its code', () => {
    const out = _formatCoverage([], { industry: { code: '45301020', name: 'Semiconductors' } })
    assert.match(out, /No house coverage yet in Semiconductors \(45301020\)/)
    assert.match(out, /"industry_code": "45301020"/)
})

test('a sleeve with nothing researched is not fillable from another sector', () => {
    // The heading rule is what stops Atlas placing a tech name into the energy sleeve because the
    // list happened to be flat. It has to be stated, not implied by the layout.
    const out = _formatCoverage([{ symbol: 'NVDA', sector: 'Technology' }])
    assert.match(out, /no heading here has nothing researched behind it yet/)
})

test('a long thesis is truncated', () => {
    const long = 'x'.repeat(300)
    const out = _formatCoverage([{ symbol: 'ABC', rating: 'buy', thesis: long }])
    assert.ok(out.includes('…'))
    // Measure the NAME's line, not the whole read — the header is fixed prose and grows with the
    // instructions; only the per-name thesis is what truncation is protecting the context from.
    const row = out.split('\n').find(l => l.startsWith('- ABC'))
    assert.ok(row.length < 200, `thesis row not truncated: ${row.length} chars`)
})

// ── the gap Atlas could not see ─────────────────────────────────────────────
test('a PARTIAL read still says what to do about a sleeve with no heading — an absence is not on the page', () => {
    // The reported behaviour: Atlas built entirely from existing coverage and never screened. The empty case ends in
    // a hard instruction; the partial one has to as well, or two covered industries read as "you have what you need".
    // (It listed the uncovered SECTORS until 2026-10-19; a sleeve is an industry now, and 163 of them are no list.)
    const out = _formatCoverage([{ symbol: 'NVDA', rating: 'buy', status: 'active' }], { subs: SUBS })
    assert.match(out, /no heading here has nothing researched behind it yet: emit a <screen_request> for it \(its industry_code \+ lens\)/)
    // An uncovered ticker the user asked for goes to the house analyst as a named sleeve (§11, 2026-12-05: a name a user
    // asks about enters the network by his run) — never the old <coverage_request>.
    assert.doesNotMatch(out, /<coverage_request>/)
    assert.match(out, /asked for: <screen_request> with "symbols": \[the ticker\] — the analyst works it up/)
    // The failure worth naming outright: bending the architecture to fit what happens to be researched.
    assert.match(out, /shrink the sleeve to fit what happens to be covered/)
    assert.match(out, /neighbouring industry's names/)
})

// ── get_coverage by industry ─────────────────────────────────────────────────
test('get_coverage with `industry`: only that sub-industry\'s names, not narrowed by sector; unknown industry said', async () => {
    const handler = makeCoverageHandler({
        coverage: async () => [{ symbol: 'NVDA', rating: 'buy' }, { symbol: 'XOM', rating: 'buy' }, { symbol: 'AVGO', rating: 'hold' }],
        subsOf:   async () => SUBS,
        readSub:  async (k) => (k === 'Semiconductors' || k === '45301020' ? { sub: { code: '45301020', name: 'Semiconductors' } } : null),
    })
    const out = await handler({ industry: 'Semiconductors', sector: 'Energy', school: 'quality-value' })
    assert.match(out, /NVDA/)
    assert.match(out, /AVGO/)
    assert.doesNotMatch(out, /XOM/)
    assert.match(await handler({ industry: 'Basket Weaving' }), /No GICS sub-industry "Basket Weaving"/)
    // Without an industry, by sector — the GICS table's, read in the screener's words too ("Technology" is GICS's
    // "Information Technology"); the school filters nothing: the manager judges it (Roy, 2026-12-05).
    const tech = await handler({ sector: 'Technology', school: 'income' })
    assert.match(tech, /NVDA/)
    assert.doesNotMatch(tech, /XOM/)
    assert.doesNotMatch(await handler({ sector: 'Energy' }), /NVDA/)
})

test("atlasCoverage: his main horizon as the row — conviction = the odds of his UP scenarios, the gap vs the Street's consensus", async () => {
    const { atlasCoverage } = await import('../../services/prometheus/asCoverage.js')
    const H = (ends_on, band, pt, scenarios) => ({ ends_on, band, verdict: band, conviction: 'medium', pt, breaks: 'b', scenarios })
    const t = { id: 'trd_p', symbol: 'PWR', made_at: '2026-12-01T00:00:00.000Z', story: 'Grid build-out.', input: { street: { consensus: 791.75 } },
        horizons: [H('2027-03-01', 'hold', 700, []), H('2027-12-01', 'buy', 758.5, [{ direction: 'up', p: 0.5 }, { direction: 'down', p: 0.25 }, { direction: 'flat', p: 0.25 }])] }
    const r = atlasCoverage(t)
    assert.deepEqual([r.id, r.rating, r.price_target.value, r.conviction, r.gap], ['trd_p', 'buy', 758.5, { level: 'medium', score: 0.5 }, { pct: -4.2, consensus_pt: 791.75 }])
    assert.equal(r.schools, undefined, 'no schools: the manager judges the school')
    assert.equal(atlasCoverage({ ...t, input: {} }).gap, undefined, 'no consensus read: no gap')
    assert.equal(atlasCoverage({ ...t, horizons: [] }), null)
    assert.match(_formatCoverage([r]), /PWR \[buy\] our PT 758\.5 \(-4\.2% vs Street 791\.75\) · conviction 0\.5 \(medium\)/)
})

test('a GICS table that cannot be read still answers — by sector', async () => {
    const handler = makeCoverageHandler({ coverage: async () => [{ symbol: 'XOM', sector: 'Energy' }], subsOf: async () => { throw new Error('down') }, readSub: async () => null })
    assert.match(await handler({}), /Energy — industry not in the house's GICS table/)
})

// ── <screen_request> carries the sleeve's GICS code ──────────────────────────
test('a screen request with an 8-digit industry_code is enough on its own; anything else there is no code', () => {
    assert.equal(_cleanScreenRequest({ industry_code: '45301020', lens: 'quality-value' }).industry_code, '45301020')
    assert.equal(_cleanScreenRequest({ industry_code: 'Semiconductors', sector: 'Technology' }).industry_code, null)
    assert.equal(_cleanScreenRequest({ industry_code: 'nope' }), null)
})

// ── schools display ───────────────────────────────────────────────────────────
test('schools are shown on the per-name line when tagged', () => {
    const out = _formatCoverage([
        { symbol: 'NVDA', rating: 'buy', schools: ['quality-value', 'growth-durability'], status: 'active' },
        { symbol: 'XOM',  rating: 'buy', schools: [], status: 'active' },
        { symbol: 'JNJ',  rating: 'hold', status: 'active' },   // no schools field
    ])
    assert.match(out, /NVDA.*schools: quality-value, growth-durability/)
    assert.doesNotMatch(out, /XOM.*schools/)        // empty array → no schools label
    assert.doesNotMatch(out, /JNJ.*schools/)        // undefined → no schools label
})

test('every sector covered → no gap line at all', async () => {
    const { SECTORS } = await import('../../services/entity/vocabulary.js')
    const out = _formatCoverage(SECTORS.map((s, i) => ({ symbol: `T${i}`, sector: s, rating: 'buy', status: 'active' })))
    assert.doesNotMatch(out, /NO COVERAGE AT ALL IN/)
})

test('with NOTHING covered the hard stop still wins — it must not soften into a gap list', () => {
    const out = _formatCoverage([])
    assert.match(out, /No house coverage yet/)
    assert.doesNotMatch(out, /NO COVERAGE AT ALL IN/)
})

test('a sector query never silently drops a covered name the GICS table cannot place — it is named (CR 2026-12-05)', async () => {
    const handler = makeCoverageHandler({
        coverage: async () => [{ symbol: 'XOM', sector: null }, { symbol: 'NEWCO', sector: null }],
        subsOf: async () => ({ XOM: { sector: 'Energy', sub_code: '10102010', sub: 'Integrated Oil & Gas' } }),
        readSub: async () => null,
    })
    const out = await handler({ sector: 'Energy' })
    assert.match(out, /XOM/)
    assert.match(out, /Also covered, not in the GICS table so not placed in any sector: NEWCO/)
    assert.doesNotMatch(await handler({}), /Also covered/, 'no filter: nothing to explain')
})

test('<coverage_refresh> queues the held name to the house analyst with the question; a refusal or a throw is an answer, never a throw', async () => {
    const { queueCoverageRefresh } = await import('../../services/desks/portfolio.desk.js')
    const seen = []
    const r = await queueCoverageRefresh({ ticker: 'NVDA', question: 'Is the datacenter thesis intact?' }, async (s, c) => { seen.push([s, c]); return { ok: true, queued: true } })
    assert.deepEqual(r, { ok: true, queued: true })
    assert.deepEqual(seen, [['NVDA', 'A portfolio manager reviewing a holding asks for a fresh look. Is the datacenter thesis intact?']])
    assert.equal((await queueCoverageRefresh({ ticker: 'NVDA' }, async () => ({ ok: false, reason: 'off' }))).reason, 'off')
    assert.equal((await queueCoverageRefresh({ ticker: 'NVDA' }, async () => { throw new Error('db down') })).reason, 'db down')
})
