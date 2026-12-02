// DRIVE THEMIS'S NETWORK TRIGGERS (atlas-on-network.md §9 M1–M4, P4; step 9).
//
//   1. A small paper book (1–3 years: the far window, a monthly clock) with a core and a tactical holding, a sleeve the
//      network scores, a preference tagged with its code — saved through the batch route, put in position.
//   2. The first read sets the BASELINE (the network's calls as they stand) and says nothing.
//   3. The baseline is moved back, as the tranche drive moves the clock: the market call as it was not, no flags yet.
//      The next read sees what turned — the regime read changed, the flags on the book's window — and Themis rings.
//   4. The review opens with WHAT TURNED; closing it takes the snapshot again, and the same calls ring no more.
//   5. Closed through the app (exit_item), the records removed.
//
//   node scripts/drive-network-triggers.mjs [baseUrl]
//
// Against the Vite dev server and a backend started after this code, while the US market is OPEN (paper fills).
import dns from 'dns'
import 'dotenv/config'
import { chromium } from 'playwright'

const BASE = process.argv[2] ?? 'http://localhost:5173'
const USER = { username: 'ui-smoke', password: 'Sm0ke!Drive#29' }

dns.setServers(['8.8.8.8', '1.1.1.1'])
if (process.env.DB_NAME !== 'axl_dev') throw new Error(`refusing to run against ${process.env.DB_NAME} — axl_dev only`)

const { getDb, closeDb } = await import('../providers/mongodb.provider.js')
const { paperBrokerService } = await import('../api/broker/paperBroker.service.js')
const { portfolioChatService } = await import('../api/portfolio/portfolioChat.service.js')
const { _checkBook } = await import('../monitoring/themis.monitor.service.js')
const { _formatReviewDelta } = await import('../services/agents/portfolio.agent.service.js')

const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`) }
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

const db = await getDb()
const userId = (await db.collection('users').findOne({ username: USER.username }, { projection: { id: 1 } }))?.id
if (!userId) throw new Error('no ui-smoke user')
const paper = await paperBrokerService.getAccount(userId)
if (!paper?.accountId) throw new Error('ui-smoke has no paper account')

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const api = async (method, path, data) => {
    const res = await page.request.fetch(`${BASE}${path}`, { method, data, failOnStatusCode: false })
    return { status: res.status(), body: await res.json().catch(() => null) }
}
const holdings = (pid) => db.collection('entities').find({ portfolioId: pid }, { projection: { _id: 0, id: 1, asset: 1, status: 1 } }).toArray()
const record = (pid) => db.collection('portfolio_books').findOne({ portfolioId: pid, userId }, { projection: { _id: 0 } })

let portfolioId = null
try {
    await page.goto(BASE, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(1500)
    if (await page.locator('input[type="password"]').count()) {
        const inputs = page.locator('input')
        await inputs.nth(0).fill(USER.username)
        await inputs.nth(1).fill(USER.password)
        await page.keyboard.press('Enter')
    }
    await page.locator('.chat-timeline').waitFor({ timeout: 20000 })

    // 1. The book: a core ETF and a tactical theme ETF on a sleeve the network scores; a preference tagged with its code.
    const plan = {
        name: 'Network drive', positionSize: null, cashShare: 0,
        ideas: [
            { asset: 'VOO', direction: 'long', type: 'long term', quantity: 2, allocationRatio: 0.6, notes: 'drive', book: { part: 'core', sleeve: 'us_large', story: 'drive' } },
            { asset: 'URA', direction: 'long', type: 'long term', quantity: 5, allocationRatio: 0.4, notes: 'drive', book: { part: 'tactical', sleeve: 'T_nuclear_power_companies', story: 'drive' } },
        ],
    }
    const saved = await api('POST', '/api/trade-ideas/batch', { plan, accounts: [paper.accountId], mainAccountId: paper.accountId })
    portfolioId = saved.body?.portfolioId ?? null
    check('the book is saved', saved.status === 201 && portfolioId, `${saved.status}`)
    if (!portfolioId) throw new Error('not saved')
    // The mandate arrives after the save, as on Generate (portfolioCommit.recordConstruction → recordBook).
    await portfolioChatService.recordBook(portfolioId, userId, { horizon: '1–3 years', objective: 'balanced',
        preferences: { want: [{ kind: 'theme', what: 'nuclear power', code: 'T_nuclear_power_companies' }], avoid: [] } })
    let legs = await holdings(portfolioId)
    for (const l of legs) {
        await api('PATCH', `/api/trade-ideas/${l.id}`, { status: 'looking' })
        await api('POST', `/api/trade-ideas/${l.id}/trigger`)
        await api('POST', `/api/trade-ideas/${l.id}/orders`, { orders: [] })
    }
    for (let k = 0; k < 30; k++) { legs = await holdings(portfolioId); if (legs.every(l => l.status === 'long')) break; await sleep(2000) }
    check('both holdings are in position', legs.every(l => l.status === 'long'), JSON.stringify(legs.map(l => [l.asset, l.status])))
    if (!legs.every(l => l.status === 'long')) throw new Error('not in position — is the market open?')

    // 2. The first read: the baseline, and nothing said about the network.
    const first = await portfolioChatService.computeReviewSignals(portfolioId, userId)
    let rec = await record(portfolioId)
    const base = rec?.lastFingerprint?.network
    check('the first read keeps the baseline — the far window, the sleeve, the market, the preference', base?.window === 'far'
        && base.sleeves?.T_nuclear_power_companies && Object.keys(base.market ?? {}).length === 3 && base.prefs?.['want|T_nuclear_power_companies'],
        JSON.stringify({ sleeves: base?.sleeves, market: base?.market, flags: base?.flags?.map(f => f.key), prefs: base?.prefs }))
    check('…and says nothing about the network on it', !first.triggers.some(t => ['network', 'regime', 'flag', 'preference'].includes(t.kind)), JSON.stringify(first.triggers.map(t => t.label)))
    check('the book\'s clock is monthly (1–3 years, M3)', rec?.reviewCadence === 'monthly', rec?.reviewCadence)

    // 3. The baseline moved back: SPY's call as it was not, and no flags yet.
    const was = base.market.M_SPY.call === 'win' ? 'lose' : 'win'
    // …and URA as if it were bought after the snapshot (a later tranche): the next read must take it in.
    await db.collection('portfolio_books').updateOne({ portfolioId, userId }, { $set: { 'lastFingerprint.network.market.M_SPY.call': was, 'lastFingerprint.network.flags': [], 'themis.next_check_at': 0 },
        $unset: { 'lastFingerprint.network.names.URA': '' } })
    const now = await portfolioChatService.computeReviewSignals(portfolioId, userId)
    check('a holding the baseline did not know joins it on the next read', !!(await record(portfolioId))?.lastFingerprint?.network?.names?.URA)
    const regime = now.triggers.find(t => t.kind === 'regime')
    check('the regime read changed — the network\'s call on SPY moved', regime && regime.label.includes(`moved: ${was} →`), regime?.label)
    const flags = now.triggers.filter(t => t.kind === 'flag')
    check('every flag on the far window, on the market or a held sector, is new', flags.length === base.flags.length, `${flags.length} of ${base.flags.length}: ${flags.map(f => f.label.slice(0, 60)).join(' | ')}`)
    const book = (await portfolioChatService.getPendingThemisChecks(Date.now())).find(b => b.portfolioId === portfolioId)
    const rang = await _checkBook(book, Date.now())
    check('Themis rings — one card, the network\'s triggers on it', rang?.reason === 'event' && rang.triggers >= 1 + flags.length, JSON.stringify(rang))
    const card = await db.collection('chat_messages').findOne({ type: 'portfolio_review', 'payload.portfolioId': portfolioId }, { sort: { _id: -1 }, projection: { _id: 0, content: 1, payload: 1 } })
    console.log('card:', card?.content)
    check('…the card names the regime read', /network's call on S&P 500/.test(card?.content ?? '') || (card?.payload?.triggers ?? []).some(t => t.kind === 'regime'))
    const again = await _checkBook({ ...book, themis: { ...(book.themis ?? {}), last_event_sig: (await record(portfolioId))?.themis?.last_event_sig } }, Date.now())
    check('…and the same triggers the next day do not ring again', again?.reason === null, JSON.stringify(again))

    // 4. A DISMISSED review counts as nothing (Roy 2026-12-02): the clock moves, the baseline and the doorbell's memory stay.
    const sigBefore = (await record(portfolioId))?.themis?.last_event_sig
    await portfolioChatService.completeReview(portfolioId, userId, { outcome: 'dismissed' })
    await sleep(4000)
    rec = await record(portfolioId)
    check('a dismissal keeps the baseline and the doorbell\'s memory', rec?.lastFingerprint?.network?.market?.M_SPY?.call === was && rec?.themis?.last_event_sig === sigBefore && sigBefore,
        `${rec?.lastFingerprint?.network?.market?.M_SPY?.call} sig ${rec?.themis?.last_event_sig === sigBefore}`)
    const still = await portfolioChatService.computeReviewSignals(portfolioId, userId)
    check('…so what turned still stands after it', still.triggers.some(t => t.kind === 'regime'))

    // 5. The review opens with what turned; closing it as done takes the snapshot again and clears the doorbell's memory.
    const ctx = await portfolioChatService.loadStreamContext({ userId, portfolioId, isReviewMode: true, bodyMandate: null })
    const text = _formatReviewDelta(ctx.reviewDelta) ?? ''
    check('the review opens with WHAT TURNED', /WHAT TURNED SINCE THE LAST REVIEW/.test(text) && text.includes('network\'s call on S&P 500'), text.split('\n').filter(l => /TURNED|^\s+-/.test(l)).slice(0, 4).join(' / '))
    await portfolioChatService.completeReview(portfolioId, userId)
    check('a done review clears the doorbell\'s memory (a condition that comes back rings again)', (await record(portfolioId))?.themis?.last_event_sig == null)
    let after = null
    for (let k = 0; k < 15; k++) { await sleep(2000); rec = await record(portfolioId); if (rec?.lastFingerprint?.network?.market?.M_SPY?.call !== was) break }
    after = await portfolioChatService.computeReviewSignals(portfolioId, userId)
    check('closing the review took the snapshot again — the same calls say nothing now (the ratchet)', !after.triggers.some(t => ['regime', 'flag'].includes(t.kind)), JSON.stringify(after.triggers.map(t => t.label)))
} catch (err) {
    console.error('DRIVE ERROR', err)
    check('the drive ran to the end', false, err.message)
} finally {
    // 6. Closed through the app, so the backend's own reconciler sees the fills; then the records go.
    if (portfolioId) {
        const live = (await holdings(portfolioId)).filter(l => l.status === 'long')
        if (live.length) {
            const out = await api('POST', `/api/portfolio/${portfolioId}/rebalance`, { update: { changes: live.map(l => ({ action: 'exit_item', itemId: l.id, rationale: 'drive cleanup' })) } })
            console.log('cleanup exit:', out.status)
        }
        // The VENUE's positions, not the holdings' status: the holding is flipped to closed by the reconciler, which runs
        // only on the instance holding the loops' lease — another machine on this database never hears this one's fills.
        const posIds = (await db.collection('entities').find({ portfolioId }, { projection: { brokerOrders: 1 } }).toArray())
            .flatMap(x => (x.brokerOrders ?? []).map(b => b.positionId)).filter(Boolean)
        let open = []
        for (let k = 0; k < 20; k++) {
            open = await db.collection('paperPositions').find({ $or: [{ id: { $in: posIds } }, { positionId: { $in: posIds } }], status: { $ne: 'closed' } }, { projection: { _id: 0, symbol: 1 } }).toArray()
            if (!open.length) break
            await sleep(2000)
        }
        open = open.map(p => ({ asset: p.symbol }))
        if (!open.length) {
            await db.collection('entities').deleteMany({ userId, portfolioId })
            await db.collection('portfolio_books').deleteMany({ userId, portfolioId })
            await db.collection('chat_messages').deleteMany({ 'payload.portfolioId': portfolioId })
            console.log('cleanup: closed and removed')
        } else console.log('cleanup: still open', open.map(l => l.asset))
    }
    await browser.close()
    console.log(`\n${results.filter(r => r.ok).length}/${results.length} passed`)
    if (results.some(r => !r.ok)) process.exitCode = 1
    await closeDb()
}
