// Two live-verification bugs, both about a number the agent stated as fact when it wasn't one.
// Node's built-in harness:  node --test tests/unit/mandateProvenance.test.js
//
// 1. A goal set in an EARLIER session arrived wearing the "already established — do not re-ask"
//    header, so Atlas built on a target the user never confirmed this session.
// 2. Balance was the only capital figure any agent could see, so a new book was sized against money
//    already sitting in open positions.
import test from 'node:test'
import assert from 'node:assert/strict'

import { _buildAccountsSection, _buildMandateSection } from '../../services/agents/portfolio.agent.service.js'
import { buildAccountLines } from '../../services/agentUtils.js'
import { formatTradingContext } from '../../services/tools/tradingContext.tools.js'

// ── the mandate is established WITH ATLAS, or it is not a mandate ─────────────
// Bug 1 above was fixed twice. First by TAGGING a mandate derived from the intake objective and
// rendering it as a proposal to confirm ("you set this goal on 2026-07-26 — still the plan?"). Then,
// on 2026-08-05, by removing the derivation entirely: reception no longer collects a goal as fields,
// so there is no such thing as a carried-over mandate. What crosses the hop is the user's own
// sentence, which Atlas reads as a message and answers in its own Phase 1.

test('a mandate reads as established — the only kind there is now', () => {
    const out = _buildMandateSection({ objective: 'growth', horizon: 'swing', riskTolerance: '20% drawdown' })
    assert.match(out, /already established/)
    assert.match(out, /Do not re-ask for mandate details/)
})

test('nothing renders a goal as a settled mandate behind the user\'s back', () => {
    // The `_fromObjective` provenance tag and its CARRIED-OVER rendering are both gone. A stray one
    // on some old stored mandate must not resurrect that path — it is simply an unknown field.
    const out = _buildMandateSection({ objective: 'growth', _fromObjective: { setAt: Date.parse('2026-07-26') } })
    assert.ok(!out.includes('CARRIED-OVER'))
    assert.ok(!out.includes('2026-07-26'), 'no date from a field nothing writes any more')
})

// ── deployable cash ───────────────────────────────────────────────────────────

test('account lines show what is available to deploy, not just the balance', () => {
    const [line] = buildAccountLines([
        { id: '1', broker: 'ctrader', isLive: true, login: '77', currency: 'USD', balance: 50000, equity: 52000, freeMargin: 12000 },
    ])
    assert.match(line, /balance: /)
    assert.match(line, /available to deploy: /)
    assert.match(line, /12,?000/)
})

test('a broker that reports no available figure shows none — no invented number', () => {
    const [line] = buildAccountLines([
        { id: '1', broker: 'ctrader', isLive: true, balance: 50000, freeMargin: null },
    ])
    assert.ok(!line.includes('available to deploy'))
    assert.match(line, /balance: /)
})

test('zero available is shown, not swallowed as missing', () => {
    // The fully-invested account is exactly the case this bug produced — it must not read as
    // "no data, fall back to balance", which is how the user got a book sized on money in positions.
    const [line] = buildAccountLines([{ id: '1', broker: 'paper', balance: 50000, freeMargin: 0 }])
    assert.match(line, /available to deploy/)
})

test('the sizing instruction points at deployable cash, not balance', () => {
    const section = _buildAccountsSection([{ id: '1', broker: 'paper', balance: 10000, freeMargin: 4000 }])
    assert.match(section, /Size against "available to deploy", NOT balance/)
})

test('get_trading_context carries the buying power its description promises', () => {
    const out = formatTradingContext({
        modes: { paper: true, manual: false, live_brokers: [] }, workspace: 'paper',
        accounts: [{ id: 'p1', broker: 'paper', mode: 'paper', balance: 50000, freeMargin: 12000, currency: 'USD', positions: [] }],
    })
    assert.match(out, /available to deploy 12000/)
})

// ── the number has to EXIST, not just have a renderer ─────────────────────────
// The first pass at this fix taught the agents to size against "available to deploy" and rendered it
// on every surface — while NO adapter put it on the accounts list at all. The renderer had nothing
// to render, the prompt silently fell back to balance, and nothing failed. So assert the SOURCE: the
// list is the only account shape the agents ever see (the richer per-account read carrying freeMargin
// is a call they never make).
import { _normaliseTradingAccount } from '../../api/broker/adapters/ctrader.adapter.js'

test('cTrader carries deployable cash onto the accounts LIST', () => {
    // cTrader reports money in hundredths; freeMargin must go through the SAME conversion as
    // balance, or the two numbers sit side by side in different units and the smaller one wins.
    const a = _normaliseTradingAccount({ id: '1', balance: 5_000_000, freeMargin: 1_200_000 })
    assert.equal(a.balance, 50_000)
    assert.equal(a.freeMargin, 12_000)
})

test('a payload without it yields null, never a fabricated figure', () => {
    const a = _normaliseTradingAccount({ id: '1', balance: 5_000_000 })
    assert.equal(a.freeMargin, null)
    assert.equal(a.balance, 50_000)
})

// ── virtual accounts: cash does NOT drop when a position opens ────────────────
// The correction that mattered. adjustBalance moves cash by the COMMISSION on open and by the
// realized amount on CLOSE — so cashBalance is starting-balance + realized P&L and still counts
// every dollar sitting in an open holding. A paper account with equities showed its full balance
// as spendable, which is what the user hit. Deployable = cash MINUS committed cost basis.
import { deployable } from '../../api/broker/paperExecution.service.js'

test('deployable subtracts what open positions already committed', () => {
    // $50k started, $30k of it now in equities → $20k left to allocate, not $50k.
    assert.equal(deployable({ cashBalance: 50_000, marginUsed: 30_000 }), 20_000)
})

test('fully invested reads as zero, not as the whole balance', () => {
    assert.equal(deployable({ cashBalance: 50_000, marginUsed: 50_000 }), 0)
})

test('equity is NOT the answer — it counts the holdings as spendable', () => {
    // The old no-leverage fallback returned equity (cash + unrealized). With $30k invested and a
    // $2k gain that reported $52k deployable on an account with $20k of actual room.
    const eq = { cashBalance: 50_000, marginUsed: 30_000, unrealized: 2_000, equity: 52_000, buyingPower: null }
    assert.equal(deployable(eq), 20_000)
    assert.notEqual(deployable(eq), eq.equity)
})

test('with leverage on, buying power replaces cash as the base', () => {
    assert.equal(deployable({ cashBalance: 50_000, marginUsed: 30_000, buyingPower: 100_000 }), 70_000)
})

test('never negative — an over-committed account reports nothing to deploy', () => {
    assert.equal(deployable({ cashBalance: 10_000, marginUsed: 25_000 }), 0)
})

// ── the empty-coverage message is an INSTRUCTION ──────────────────────────────
// It used to end "or screen directly", and that is what Atlas did: it read fundamentals, picked
// names and allocated, skipping both the screening desk and the research desk. A tool result lands
// late in the context, right where the model decides what to do next, so it outranks a rule written
// hundreds of lines earlier in the system prompt. It must not offer a route the prompt forbids.
import { _formatCoverage } from '../../services/agents/portfolio.agent.service.js'

test('empty coverage tells the portfolio manager to hand off — emit screen_request (sleeve, or the named ticker); the book goes on meanwhile; never screen itself', () => {
    const out = _formatCoverage([])
    assert.ok(!/screen directly/i.test(out), 'this phrase is what caused the portfolio manager to self-source')
    assert.match(out, /No house coverage yet/)
    assert.match(out, /<screen_request>/)
    assert.doesNotMatch(out, /<coverage_request>/, 'the one-name research queue is gone (2026-10-31)')
    assert.match(out, /<screen_request> with "symbols": \[the ticker\]/, 'a named uncovered name goes to the analyst automatically (P2)')
    assert.match(out, /finish the rest of the book meanwhile/)
})

test('coverage that exists is offered as the thing to build from', () => {
    const out = _formatCoverage([{ symbol: 'AVGO', rating: 'buy', status: 'active', price_target: { value: 400 } }])
    assert.match(out, /AVGO/)
    assert.ok(!/END THE TURN/.test(out), 'the hand-off instruction belongs only to the empty case')
})

// ── the benchmark the prompt proposes must be one the code can price ──────────
// The same mandate was producing a different benchmark every run: benchmark is not in the
// minimum-to-proceed, so it never reached <portfolio_mandate>, so it was re-decided from scratch on
// every turn — and nothing constrained the choice. The prompt now names defaults per objective; if
// any of them can't resolve to a tradeable proxy, the review has nothing to compute against and the
// over/underweights of Phase 3 measure against a number that doesn't exist.
import { benchmarkTicker } from '../../services/portfolioReview.util.js'
import { readFileSync } from 'fs'
import { fileURLToPath as _fu } from 'url'
import { dirname as _dn, join } from 'path'
const ROOT_MD = join(_dn(_fu(import.meta.url)), '../../prompts/')

test('every benchmark the prompt names resolves to a proxy the app can price', () => {
    for (const [name, expected] of [
        ['S&P 500', 'SPY'], ['60/40', 'AOR'], ['Russell 2000', 'IWM'],
        ['Nasdaq 100', 'QQQ'], ['MSCI World', 'ACWI'],
    ]) {
        assert.equal(benchmarkTicker(name), expected, `${name} must resolve`)
    }
    // "absolute return" is deliberately un-priceable — it means measure against zero, not an index.
    assert.equal(benchmarkTicker('absolute return'), null)
})

test('the prompt does not offer a benchmark the code cannot resolve', () => {
    const prompt = readFileSync(join(ROOT_MD, 'portfolio_system_prompt.md'), 'utf8')
    const line = prompt.split('\n').find(l => l.includes('Default by objective'))
    assert.ok(line !== undefined || prompt.includes('growth → S&P 500'), 'the default table is still there')
    for (const name of ['S&P 500', '60/40', 'Russell 2000', 'Nasdaq 100', 'MSCI World']) {
        if (prompt.includes(name)) assert.ok(benchmarkTicker(name), `prompt offers ${name} but it resolves to null`)
    }
})

test('a screen request may NAME its symbols (P2, 5f); the analyst\'s conviction rides each coverage line (6b)', async () => {
    const { _cleanScreenRequest, _parseScreenRequests } = await import('../../services/agents/portfolio.agent.service.js')
    assert.deepEqual(_cleanScreenRequest({ symbols: ['oklo', 'smr'], note: 'nuclear' }).symbols, ['OKLO', 'SMR'])
    assert.equal(_cleanScreenRequest({ symbols: ['1bad'] }), null, 'nothing valid named, nothing to constrain')
    assert.equal(_cleanScreenRequest({ industry_code: '45301020' }).symbols, undefined)
    assert.equal(_parseScreenRequests('<screen_request>{"symbols":["XYZ"]}</screen_request>').length, 1)
    const out = _formatCoverage([{ symbol: 'AA', rating: 'buy', status: 'active', price_target: { value: 59.85 }, conviction: { level: 'low', score: 0.35 } }])
    assert.match(out, /AA \[buy\] our PT 59\.85 · conviction 0\.35 \(low\) · active/)
    assert.doesNotMatch(_formatCoverage([{ symbol: 'BB', rating: 'buy', status: 'active' }]), /conviction/)
})
