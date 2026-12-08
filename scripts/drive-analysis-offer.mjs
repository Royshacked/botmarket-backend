// DRIVE THE SCREEN — Axl's analysis offer (docs/design/axl-analysis-offer.md), as a TRADER (a throwaway user, deleted at
// the end): the mode picker has no Forecast mode; the desk is named "Analysis"; a covered name gets the department's view
// and Axl's own, no offer, no "how"; an uncovered liquid name gets the offer, a "yes" starts it (the pulse line under the
// prompt box), and the summary lands in the chat in plain words.
//
//   node scripts/drive-analysis-offer.mjs [baseUrl] [outDir] [covered] [uncovered]   (default :5173 · . · LLY · COST)
//
// Real Axl turns and one real analysis (Prometheus on the name): paid. One sign-in (the auth limiter).
import dns from 'dns'
import 'dotenv/config'
import { chromium } from 'playwright'
import { getDb, closeDb } from '../providers/mongodb.provider.js'
import { COLLECTION as USERS } from '../api/user/user.model.js'
import { SESSIONS, MESSAGES } from '../services/session.service.js'

const BASE = process.argv[2] ?? 'http://localhost:5173'
const OUT = process.argv[3] ?? '.'
const COVERED = (process.argv[4] ?? 'LLY').toUpperCase()
const UNCOVERED = (process.argv[5] ?? 'COST').toUpperCase()
const USER = { username: `qa-trader-${Date.now().toString(36)}`, fullname: 'QA Trader', password: 'Qa!Trader#2026x' }
dns.setServers(['8.8.8.8', '1.1.1.1'])

// The house's words a trader must never see (plainWords.howWord's list, in short).
const HOW = /\b(question|odds|probabilit|scenario|prometheus|proteus|pythia|signpost|the network|situation network)\b|\b\d{1,3}% (chance|likely)/i

let failed = false
const expect = (ok, what) => { console.log(`${ok ? '  ✓' : '  ✗'} ${what}`); if (!ok) failed = true }
const shot = async (page, name) => { await page.screenshot({ path: `${OUT}/analysis-${name}.png` }); console.log('  shot:', name) }
const settle = async (page, quietMs = 8000, maxMs = 300_000) => {
    const t0 = Date.now(); let quiet = Date.now()
    while (Date.now() - t0 < maxMs && Date.now() - quiet < quietMs) {
        if (await page.locator('.chat-timeline__row--live').count()) quiet = Date.now()
        await page.waitForTimeout(1000)
    }
}

const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', e => errors.push(`PAGEERROR ${e.message.slice(0, 200)}`))
const thread = async () => (await page.locator('.chat-timeline__thread').innerText()).replace(/\s+/g, ' ')
async function ask(q) {
    const box = page.locator('.chat-timeline textarea')
    await box.fill(q)
    await box.press('Enter')
    await page.waitForSelector('.chat-timeline__row--live', { timeout: 30_000 }).catch(() => {})
    await settle(page)
    const t = await thread()
    const at = t.toLowerCase().lastIndexOf(q.toLowerCase())
    return at >= 0 ? t.slice(at + q.length) : t.slice(-1500)
}

try {
    await page.goto(BASE, { waitUntil: 'domcontentloaded' })
    const up = await page.request.post(`${BASE}/api/auth/signup`, { data: USER })
    expect(up.ok(), `a throwaway trader signed up (${USER.username}: ${up.status()})`)
    const inp = await page.request.post(`${BASE}/api/auth/signin`, { data: { username: USER.username, password: USER.password } })
    expect(inp.ok(), `signed in (${inp.status()})`)
    await page.goto(BASE, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(4000)

    // 1. No Forecast mode for a trader.
    await page.locator('.mode-picker__toggle').click()
    await page.waitForTimeout(400)
    const options = await page.locator('.mode-picker__option-label').allInnerTexts()
    expect(!options.some(o => /forecast/i.test(o)), `the picker has no Forecast mode: ${options.join(' · ')}`)
    await page.keyboard.press('Escape')

    // 2. The desk is "Analysis".
    const labels = await page.locator('.floor-desk__label').allInnerTexts()
    expect(labels.includes('Analysis') && !labels.some(l => /forecast/i.test(l)), `the desk is named Analysis: ${labels.join(' · ')}`)
    await shot(page, '01-floor')

    // 3. A covered name: both views, no offer, no "how".
    const cov = await ask(`What do you think about ${COVERED}?`)
    console.log(`  ${COVERED}:`, cov.slice(0, 700))
    expect(!/want (me|us) to|shall (i|we)|should (i|we) (have|ask|start)|start an analysis|analy[sz]e it for you/i.test(cov), 'a covered name gets no offer')
    expect(!HOW.test(cov), `no "how" words (${(cov.match(HOW) ?? [''])[0]})`)
    await shot(page, '02-covered')

    // 4. An uncovered name: the offer; "yes" starts it.
    const off = await ask(`What do you think about ${UNCOVERED}?`)
    console.log(`  ${UNCOVERED}:`, off.slice(0, 700))
    expect(/analysis department|analy[sz]/i.test(off), 'an uncovered name gets the offer')
    expect(!HOW.test(off), `no "how" words (${(off.match(HOW) ?? [''])[0]})`)
    const yes = await ask('Yes please, go ahead.')
    console.log('  yes:', yes.slice(0, 400))
    const pulse = await page.waitForSelector('.chat-timeline__behind', { timeout: 60_000 }).then(() => page.locator('.chat-timeline__behind').innerText()).catch(() => null)
    expect(!!pulse, `the pulse line under the prompt box: "${pulse}"`)
    await shot(page, '03-started')

    // 5. The summary lands (Prometheus on the name: minutes).
    const t0 = Date.now()
    const before = (await thread()).length
    let landed = false
    while (Date.now() - t0 < Number(process.env.WAIT_MIN ?? 15) * 60_000) {
        await page.waitForTimeout(15_000)
        const gone = !(await page.locator('.chat-timeline__behind').count())
        if (gone && (await thread()).length > before + 200) { landed = true; break }
    }
    const t = await thread()
    const summary = t.slice(before)
    console.log(`  summary (${Math.round((Date.now() - t0) / 1000)}s):`, summary.slice(0, 1200))
    expect(landed, 'the summary landed and the pulse cleared')
    expect(!HOW.test(summary), `the summary has no "how" words (${(summary.match(HOW) ?? [''])[0]})`)
    await shot(page, '04-summary')
    expect(errors.length === 0, `no page errors ${errors.join(' | ')}`)
} catch (err) {
    failed = true
    console.log('  ✗ drive threw:', err.message)
    await shot(page, 'zz-error').catch(() => {})
} finally {
    await browser.close()
    const db = await getDb()
    const u = await db.collection(USERS).findOne({ username: USER.username })
    if (u) {
        const id = String(u.id ?? u._id)
        const ses = (await db.collection(SESSIONS).find({ userId: { $in: [id, String(u._id)] } }, { projection: { sessionId: 1 } }).toArray()).map(x => x.sessionId)
        await db.collection(MESSAGES).deleteMany({ sessionId: { $in: ses } })
        const s = await db.collection(SESSIONS).deleteMany({ sessionId: { $in: ses } })
        await db.collection(USERS).deleteOne({ _id: u._id })
        console.log(`  cleaned: the user, ${s.deletedCount} session(s) and their messages`)
    }
    await closeDb()
    console.log(failed ? 'FAILED' : 'PASSED')
    process.exit(failed ? 1 : 0)
}
