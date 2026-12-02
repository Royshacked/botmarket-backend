// DRIVE A TRANCHE (atlas-on-network.md 6d, step 7; Roy 2026-12-02: graded, proportional, a code card).
//
//   1. A small paper book saved through the batch route (createBook) with two tranches (halves, day 0 / day 30):
//      each holding saved at its FIRST tranche, the rest kept on the book's record.
//   2. Put in position through the app's own routes (looking → trigger → orders), as the client's Activate does.
//   3. The clock moved back 31 days; Themis's own check rings the tranche card (no model).
//   4. Confirm entries, pressed in the browser: the adds go in, each holding doubles, the tranche is done.
//
//   node scripts/drive-tranche.mjs [baseUrl] [outDir]
//
// Against the Vite dev server (:5173) and a backend started after this code, while the US market is OPEN (paper fills).
// One sign-in, no model turn. Leaves the paper book (positions cannot be deleted live) — named "Tranche drive".
import dns from 'dns'
import 'dotenv/config'
import { chromium } from 'playwright'

const BASE = process.argv[2] ?? 'http://localhost:5173'
const OUT  = process.argv[3] ?? '.'
const USER = { username: 'ui-smoke', password: 'Sm0ke!Drive#29' }
const DAY = 86_400_000

dns.setServers(['8.8.8.8', '1.1.1.1'])
if (process.env.DB_NAME !== 'axl_dev') throw new Error(`refusing to run against ${process.env.DB_NAME} — axl_dev only`)

const { getDb, closeDb } = await import('../providers/mongodb.provider.js')
const { paperBrokerService } = await import('../api/broker/paperBroker.service.js')
const { portfolioChatService } = await import('../api/portfolio/portfolioChat.service.js')
const { _checkBook } = await import('../monitoring/themis.monitor.service.js')

const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`) }
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

const db = await getDb()
const userId = (await db.collection('users').findOne({ username: USER.username }, { projection: { id: 1 } }))?.id
if (!userId) throw new Error('no ui-smoke user — run another drive first')
const paper = await paperBrokerService.getAccount(userId)
if (!paper?.accountId) throw new Error('ui-smoke has no paper account')

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', e => errors.push(`PAGEERROR ${e.message.slice(0, 200)}`))
const api = async (method, path, data) => {
    const res = await page.request.fetch(`${BASE}${path}`, { method, data, failOnStatusCode: false })
    const body = await res.json().catch(() => null)
    return { status: res.status(), body }
}
const workingStops = async (pid, asset) => ((await db.collection('entities').findOne({ portfolioId: pid, asset }, { projection: { exitOrders: 1 } }))?.exitOrders ?? [])
    .filter(o => o.status === 'working' && o.leg === 'stop').map(o => ({ quantity: o.quantity, price: o.price, orderId: o.orderId }))
const holdings = (pid) =>db.collection('entities').find({ portfolioId: pid }, { projection: { _id: 0, id: 1, asset: 1, status: 1, quantity: 1 } }).toArray()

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

    // 1. The book, saved as the client saves one.
    const plan = {
        name: 'Tranche drive', positionSize: null, cashShare: 0,
        ideas: [
            { asset: 'VOO', direction: 'long', type: 'long term', quantity: 4, allocationRatio: 0.5, notes: 'drive', book: { part: 'core', sleeve: 'us_large', story: 'drive' } },
            // Tactical, with a stop far below (R2): the stop rests at the broker at the first tranche's size, and must
            // follow the holding when the second tranche grows it.
            { asset: 'IEF', direction: 'long', type: 'long term', quantity: 4, allocationRatio: 0.5, notes: 'drive', stop_price: 60, book: { part: 'tactical', sleeve: 'T_drive', story: 'drive' } },
        ],
        schedule: { by: 'horizon', tranches: [{ n: 1, day: 0, share: 0.5 }, { n: 2, day: 30, share: 0.5 }] },
    }
    const saved = await api('POST', '/api/trade-ideas/batch', { plan, accounts: [paper.accountId], mainAccountId: paper.accountId })
    portfolioId = saved.body?.portfolioId ?? null
    check('the book is saved', saved.status === 201 && portfolioId, `${saved.status} ${JSON.stringify(saved.body)?.slice(0, 200)}`)
    if (!portfolioId) throw new Error('not saved')
    await db.collection('portfolio_books').updateOne({ portfolioId, userId }, { $set: { mandate: { horizon: '1–3 years', objective: 'balanced' } } })
    let legs = await holdings(portfolioId)
    check('each holding is saved at its FIRST tranche (2 of 4)', legs.length === 2 && legs.every(l => l.quantity === 2), JSON.stringify(legs.map(l => [l.asset, l.quantity])))
    let rec = await db.collection('portfolio_books').findOne({ portfolioId, userId }, { projection: { _id: 0, entrySchedule: 1, nextReviewAt: 1 } })
    check('the rest rides on the book\'s record', rec?.entrySchedule?.tranches?.[1]?.state === 'planned'
        && JSON.stringify(rec.entrySchedule.tranches[1].items) === JSON.stringify([{ asset: 'VOO', quantity: 2 }, { asset: 'IEF', quantity: 2 }]), JSON.stringify(rec?.entrySchedule))
    check('…and the review clock was set when the record was made', rec?.nextReviewAt > Date.now())

    // 2. In position, through the app's own routes.
    for (const l of legs) {
        const a = await api('PATCH', `/api/trade-ideas/${l.id}`, { status: 'looking' })
        const b = await api('POST', `/api/trade-ideas/${l.id}/trigger`)
        const c = await api('POST', `/api/trade-ideas/${l.id}/orders`, { orders: [] })
        console.log(`  ${l.asset}: patch ${a.status}, trigger ${b.status}, orders ${c.status} ${JSON.stringify(c.body)?.slice(0, 160)}`)
    }
    for (let k = 0; k < 30; k++) { legs = await holdings(portfolioId); if (legs.every(l => l.status === 'long')) break; await sleep(2000) }
    check('both holdings are in position', legs.every(l => l.status === 'long'), JSON.stringify(legs.map(l => [l.asset, l.status])))
    if (!legs.every(l => l.status === 'long')) throw new Error('not in position — is the market open?')
    let stops = []
    for (let k = 0; k < 10; k++) { stops = await workingStops(portfolioId, 'IEF'); if (stops.length) break; await sleep(2000) }
    check('R2: the tactical holding\'s stop rests at the broker, at the first tranche\'s size', stops.length === 1 && stops[0].quantity === 2, JSON.stringify(stops))

    // 3. A month on: Themis's own check rings the tranche.
    await db.collection('portfolio_books').updateOne({ portfolioId, userId }, { $set: { 'entrySchedule.startedAt': Date.now() - 31 * DAY, 'themis.next_check_at': 0 } })
    const book = (await portfolioChatService.getPendingThemisChecks(Date.now())).find(b => b.portfolioId === portfolioId)
    check('Themis sees the book in position, with its schedule', book?.entrySchedule?.tranches?.length === 2, JSON.stringify(book?.entrySchedule?.startedAt))
    const rang = await _checkBook(book, Date.now())
    check('the check rings tranche 2', rang?.tranche === 2, JSON.stringify(rang))
    const card = await db.collection('chat_messages').findOne({ type: 'portfolio_tranche', 'payload.portfolioId': portfolioId }, { projection: { _id: 0 } })
    console.log('card:', card?.content)
    check('the card is pending, from Atlas, with Confirm entries', card?.status === 'pending' && card?.senderId === 'portfolio' && card?.actions?.primary?.label === 'Confirm entries', `${card?.status} ${card?.senderId}`)
    rec = await db.collection('portfolio_books').findOne({ portfolioId, userId }, { projection: { _id: 0, entrySchedule: 1, risk: 1 } })
    check('…and the tranche is rung, once', rec?.entrySchedule?.tranches?.[1]?.state === 'rung')
    // Step 8 rides the same check: R1's return index starts at 1, R3's weekly re-check ran on the live weights.
    check('live risk: the return index starts, its peak with it', rec?.risk?.track?.index === 1 && rec?.risk?.track?.peak === 1, JSON.stringify(rec?.risk?.track))
    check('live risk: the weekly re-check ran, its findings kept', rec?.risk?.weeklyAt > Date.now() - 600_000 && Array.isArray(rec?.risk?.weekly), `${rec?.risk?.weeklyAt} ${JSON.stringify(rec?.risk?.weekly?.map(t => t.label))}`)
    check('live risk: R1 steps on each holding\'s price', Object.keys(rec?.risk?.track?.prices ?? {}).length === 2, JSON.stringify(rec?.risk?.track?.prices))
    // The next read is not a weekly one: the findings STAND (or the doorbell's signature would flip each day and re-ring).
    const again = await portfolioChatService.computeReviewSignals(portfolioId, userId)
    const labels = new Set((again?.triggers ?? []).map(t => t.label))
    check('…and the next read still says them', (rec?.risk?.weekly ?? []).every(t => labels.has(t.label)), `${rec?.risk?.weekly?.length} weekly, ${labels.size} labels`)

    // 4. Confirm, pressed in the browser.
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('.chat-timeline').waitFor({ timeout: 20000 })
    await page.waitForTimeout(1500)
    await page.locator('.app-header-axl__chat').click()
    await page.locator('.social-chat__topbar').waitFor({ timeout: 10000 })
    const back = page.getByLabel('Back to conversations')
    if (await back.count()) await back.click()
    // ONE AXL: the portfolio desk's cards land in Axl's thread (a role thread, if not yet merged, reads "Axl · Portfolio manager").
    const conv = page.locator('.social-chat__conv-item', { hasText: /^Axl/ }).first()
    await conv.waitFor({ timeout: 10000 })
    await conv.click()
    const confirm = page.getByRole('button', { name: 'Confirm entries' }).last()
    const shown = await confirm.waitFor({ timeout: 10000 }).then(() => true).catch(() => false)
    await page.screenshot({ path: `${OUT}/tr-01-card.png` })
    check('the card shows in the social chat with Confirm entries and Wait a week', shown && await page.getByRole('button', { name: 'Wait a week' }).last().isVisible().catch(() => false))
    if (!shown) throw new Error('no card')
    await confirm.click()
    for (let k = 0; k < 15; k++) { legs = await holdings(portfolioId); if (legs.every(l => l.quantity === 4)) break; await sleep(2000) }
    await page.screenshot({ path: `${OUT}/tr-02-confirmed.png` })
    check('pressed: each holding doubles to 4', legs.every(l => l.quantity === 4), JSON.stringify(legs.map(l => [l.asset, l.quantity, l.status])))
    // The holdings grow before the Confirm's request ends (the stops are re-placed, then the tranche is recorded): wait on the record.
    for (let k = 0; k < 15; k++) {
        rec = await db.collection('portfolio_books').findOne({ portfolioId, userId }, { projection: { _id: 0, entrySchedule: 1 } })
        if (rec?.entrySchedule?.tranches?.[1]?.state !== 'placing') break
        await sleep(2000)
    }
    await page.waitForTimeout(1500)
    const t2 = rec?.entrySchedule?.tranches?.[1]
    check('…the tranche is done, naming what went in', t2?.state === 'done'
        && [...(t2.placed ?? []), ...(t2.queued ?? [])].sort().join() === 'IEF,VOO', JSON.stringify(t2))
    const after = await db.collection('chat_messages').findOne({ type: 'portfolio_tranche', 'payload.portfolioId': portfolioId }, { projection: { _id: 0, status: 1 } })
    check('…the card resolved', after?.status !== 'pending', after?.status)
    stops = await workingStops(portfolioId, 'IEF')
    check('R2: the stop followed the holding to its new size — one order, 4', stops.length === 1 && stops[0].quantity === 4, JSON.stringify(stops))
    check('…and the chip says so', await page.getByText('Entries placed').last().isVisible().catch(() => false))
    const twice = await api('POST', `/api/portfolio/${portfolioId}/tranche`, { n: 2, action: 'confirm' })
    check('a second Confirm is refused, nothing placed', twice.status === 409, `${twice.status}`)
} catch (err) {
    console.error('DRIVE ERROR', err)
    check('the drive ran to the end', false, err.message)
} finally {
    if (errors.length) check('no page errors', false, errors.join(' | '))
    await browser.close()
    console.log(`\n${results.filter(r => r.ok).length}/${results.length} passed${portfolioId ? ` — book ${portfolioId} left on paper ("Tranche drive")` : ''}`)
    if (results.some(r => !r.ok)) process.exitCode = 1
    await closeDb()
}
