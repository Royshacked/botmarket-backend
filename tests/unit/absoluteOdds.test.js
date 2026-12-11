// ABSOLUTE ODDS (docs/design/absolute-odds.md; Roy, 2026-12-08: "all contracts odds against their entity"): an entity's
// odds = its basket's move (the most specific mapped) + a company's own. The indices are an OUTPUT, never added to a row
// (Roy, 2026-12-09: "S&P is a separate output").
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { absoluteEffects, callSide, scoreIndustries, ENTITY_MARKET } from '../../services/situation/industries.js'
import { chainFor } from '../../services/situation/networkView.js'
import { scoreParts } from '../../services/situation/companyParts.js'
import { chainOf } from '../../services/situation/entities.js'

const e = (code, direction = 'up', bucket = 'medium', extra = {}) => ({ code, direction, bucket, starts: 'now', lasts: 'quarters', ...extra })
const node = (id, options, extra = {}) => ({ node_id: id, question: `${id}?`, status: 'live', kind: 'open', resolve_by: '2027-03-31', options, ...extra })
const ASOF = '2026-12-08'

test('chainOf: a GICS code up to its sector; a sector or theme itself; a company its given chain; the market none', () => {
    assert.deepEqual(chainOf('25201020'), ['25201020', '252010', '2520', 'S_25'])
    assert.deepEqual(chainOf('252010'), ['252010', '2520', 'S_25'])
    assert.deepEqual(chainOf('2520'), ['2520', 'S_25'])
    assert.deepEqual([chainOf('S_25'), chainOf('T_quantum')], [['S_25'], ['T_quantum']])
    assert.deepEqual(chainOf('C_LZB', new Map([['C_LZB', ['25201020', 'S_25']]])), ['25201020', 'S_25'])
    assert.deepEqual(chainOf('C_NEW'), [], 'a company without its chain: market and own only')
    assert.equal(chainOf('M_SPY'), null)
})

test('absoluteEffects: per branch the MOST SPECIFIC basket + a company\'s own, each a copy with its timing; never the market; the sector summary never on top', () => {
    const fx = new Map([['q|a', [e('M_SPY', 'down', 'small', { starts: 'months' }), e('S_25', 'down', 'large'), e('25201020', 'up', 'small', { lasts: 'years' }), e('C_LZB', 'up', 'medium')]],
        ['q|b', [e('S_25', 'down', 'large')]]])
    const out = absoluteEffects(fx, [{ code: '25201020' }, { code: 'C_LZB' }, { code: 'S_25' }], new Map([['C_LZB', ['25201020', '252010', '2520', 'S_25']]]))
    const a = out.get('q|a')
    const of = (code) => a.filter(x => x.code === code).map(x => `${x.layer}:${x.from}:${x.direction}`).sort()
    assert.deepEqual(of('25201020'), ['basket:25201020:up'], 'the S&P\'s move is not added to an industry')
    assert.deepEqual(of('C_LZB'), ['basket:25201020:up', 'own:C_LZB:up'], '...nor to a company')
    assert.deepEqual(of('S_25'), ['basket:S_25:down'])
    assert.ok(!a.some(x => x.layer === 'market'), 'no market layer on any row')
    assert.equal(a.find(x => x.code === 'C_LZB' && x.layer === 'basket').lasts, 'years', 'the basket\'s timing travels')
    assert.ok(a.some(x => x.code === ENTITY_MARKET && !x.layer), 'the market itself rides along — scored as its own row')
    // A branch that mapped only the sector: the sector is the most specific there is.
    assert.deepEqual(out.get('q|b').filter(x => x.code === '25201020').map(x => x.from), ['S_25'])
    // A company's theme counts only when the branch mapped none of its GICS chain.
    const t = absoluteEffects(new Map([['q|a', [e('T_q', 'up')]], ['q|b', [e('T_q', 'up'), e('45202030', 'down')]]]), [{ code: 'C_QUBT' }], new Map([['C_QUBT', ['45202030', 'S_45', 'T_q']]]))
    assert.deepEqual([t.get('q|a').find(x => x.layer === 'basket').from, t.get('q|b').find(x => x.layer === 'basket').from], ['T_q', '45202030'])
})

test('scoreIndustries absolute: a company inherits its industry\'s long-term effects — no empty long-term read; the market\'s answer moves the market row, not the company; relative stays as before', () => {
    // The company's own question lands near; its industry's and the market's effects start a year out.
    const own = node('own', [{ key: 'y', label: 'Y', p: 0.8, effects: [e('C_X', 'up', 'small')] }, { key: 'n', label: 'N', p: 0.2, effects: [] }], { resolve_by: '2027-01-15' })
    const far = node('far', [{ key: 'y', label: 'Y', p: 0.7, effects: [e('M_SPY', 'up', 'medium', { starts: 'next_year' }), e('25201020', 'up', 'small', { starts: 'next_year' })] }, { key: 'n', label: 'N', p: 0.3, effects: [e('M_SPY', 'down', 'medium', { starts: 'next_year' })] }], { resolve_by: '2027-03-31' })
    const nodes = [own, far]
    const fx = new Map(nodes.flatMap(n => n.options.map(o => [`${n.node_id}|${o.key}`, o.effects])))
    const targets = [{ code: 'C_X', level: 'company', name: 'X' }]
    const chains = new Map([['C_X', ['25201020', '252010', '2520', 'S_25']]])
    const rel = scoreIndustries(nodes, [], fx, targets, { asOf: ASOF, absolute: false }).find(r => r.code === 'C_X')
    const abs = scoreIndustries(nodes, [], fx, targets, { asOf: ASOF, chains }).find(r => r.code === 'C_X')
    assert.equal(rel.far.p_win + rel.far.p_lose, 0, 'relative: nothing of its own lands far')
    // 'y' (70%) lifts its industry: up. 'n' (30%) moves only the market: the company does not fall with it.
    assert.ok(Math.abs(abs.far.p_win - 0.7) < 0.03 && abs.far.p_lose < 0.01, JSON.stringify(abs.far))
    assert.ok(abs.market && abs.far.market, 'each window carries the market\'s chances')
    assert.ok(Math.abs(abs.far.market.p_win - 0.7) < 0.03)
    assert.equal(scoreIndustries(nodes, [], fx, targets, { asOf: ASOF, chains }).some(r => r.code === 'M_SPY'), false, 'the market row only when asked')
})

test('the story split per layer: a branch\'s basket and own effects on one company are two, not averaged into one; the market\'s is neither', () => {
    const q = node('q', [{ key: 'y', label: 'Y', p: 1, effects: [e('M_SPY', 'down', 'large'), e('25201020', 'up', 'large'), e('C_H', 'down', 'small')] }, { key: 'n', label: 'N', p: 0, effects: [] }])
    const fx = new Map(q.options.map(o => [`q|${o.key}`, o.effects]))
    const r = scoreIndustries([q], [], fx, [{ code: 'C_H', level: 'company', name: 'H' }], { asOf: ASOF, chains: new Map([['C_H', ['25201020', 'S_25']]]) })[0]
    // +3 (basket large) − 1 (own small) = +2 in every sample — averaged per story it would be +1; the market's −3 is not in.
    assert.ok(Math.abs(r.expected - 2) < 1e-9, String(r.expected))
})

test('the call on absolute odds (Roy, 2026-12-09): the plain 60% rule, no comparison with the market — the S&P test is Prometheus\'s', () => {
    const m = { p_win: 0.7, p_lose: 0.25 }
    // Likely up: a call, whatever the market's odds (Roy: "I don't care if the S&P is 79% and semiconductors 78%").
    assert.equal(callSide({ p_win: 0.75, p_lose: 0.2, market: m }), 'win')
    assert.equal(callSide({ p_win: 0.8, p_lose: 0.2, market: { p_win: 0.9, p_lose: 0.05 } }), 'win')
    assert.equal(callSide({ p_win: 0.1, p_lose: 0.8, market: m }), 'lose')
    // The floor: a name the network knows little about, a coin flip.
    assert.equal(callSide({ p_win: 0, p_lose: 0.16, market: { p_win: 0, p_lose: 0 } }), null)
    assert.equal(callSide({ p_win: 0.48, p_lose: 0.5, market: m }), null)
    // The tighter rule on the open questions alone, and a closed row.
    assert.equal(callSide({ p_win: 0.9, p_lose: 0.05, held: { p_win: 0.3, p_lose: 0 }, market: m }), null)
    assert.equal(callSide({ p_win: 0.9, p_lose: 0.05, open: false, market: m }), null)
})

test('the call needs BOTH: 60% odds and a 40-point lead over the other side (Roy, 2026-12-09)', () => {
    // 60%+ but the lead is short: no call.
    assert.equal(callSide({ p_win: 0.62, p_lose: 0.38 }), null)
    assert.equal(callSide({ p_win: 0.69, p_lose: 0.31 }), null)
    // At the bar, both ways.
    assert.equal(callSide({ p_win: 0.7, p_lose: 0.3 }), 'win')
    assert.equal(callSide({ p_win: 0.3, p_lose: 0.7 }), 'lose')
    // A flat share: the lead is met, the 60% is not (55 / 5 / 40 flat) — and 62 / 25 / 13 flat misses the lead.
    assert.equal(callSide({ p_win: 0.55, p_lose: 0.05 }), null)
    assert.equal(callSide({ p_win: 0.62, p_lose: 0.25 }), null)
    assert.equal(callSide({ p_win: 0.62, p_lose: 0.2 }), 'win')
    // Both must hold on the open questions alone too.
    assert.equal(callSide({ p_win: 0.8, p_lose: 0.2, held: { p_win: 0.65, p_lose: 0.35 } }), null)
    assert.equal(callSide({ p_win: 0.8, p_lose: 0.2, held: { p_win: 0.72, p_lose: 0.28 } }), 'win')
})

test('chainFor: the GICS codes most specific first, the sector as S_, then the themes it is a member of', () => {
    const gics = { sub_code: '45202030', industry_code: '452020', group_code: '4520', sector_code: '45' }
    const themes = [{ code: 'T_q', members: ['QUBT', 'IONQ'] }, { code: 'T_x', members: [{ symbol: 'qubt' }] }, { code: 'T_no', members: ['NVDA'] }]
    assert.deepEqual(chainFor('qubt', gics, themes), ['45202030', '452020', '4520', 'S_45', 'T_q', 'T_x'])
    assert.deepEqual(chainFor('GOOG', null, themes), [], 'no GICS row, no theme: market and own only')
})

test('scoreParts: a company\'s row is its own move — the head\'s basket effects added through its chain, the market\'s not', () => {
    const head = { run: { as_of: ASOF }, nodes: [node('fed', [{ key: 'cut', label: 'Cut', p: 1, effects: [e('M_SPY', 'up', 'small'), e('25201020', 'up', 'small')] }, { key: 'hold', label: 'Hold', p: 0, effects: [] }]),
        // A market-only answer, certain and large: it moves the S&P row, never the company.
        node('crash', [{ key: 'y', label: 'Y', p: 1, effects: [e('M_SPY', 'down', 'large'), e('M_QQQ', 'down', 'large'), e('M_IWM', 'down', 'large')] }, { key: 'n', label: 'N', p: 0, effects: [] }])], links: [] }
    const parts = [{ key: 'ind:x', picked: [{ symbol: 'LZB' }] }]
    const chains = new Map([['C_LZB', ['25201020', '252010', '2520', 'S_25']]])
    const [row] = scoreParts(head, parts, [], [], new Map(), chains).get('ind:x')
    assert.equal(row.symbol, 'LZB')
    assert.equal(row.p_win, 1)
    assert.ok(row.market, 'the row carries the market\'s chances')
})
