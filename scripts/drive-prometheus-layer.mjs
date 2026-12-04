/* global document -- page.evaluate bodies run in the browser */
// DRIVE: PROMETHEUS AS THE COMPANY LAYER (docs/design/prometheus-company-layer.md §9.6; Roy, 2026-12-04: "Go") — the three
// things the switch waits on, with PROMETHEUS_LAYER=true on the dev backend (restarted):
//   1. the Forecast view's company page shows the house's trade and its story, not the old coverage;
//   2. the Book (Covered) reads his trades — the origin says the house's analyst;
//   3. "Build a … setup" hands the name to Mentor, who builds from his trade.
//
//   node scripts/drive-prometheus-layer.mjs [baseUrl] [outDir] [--no-mentor]
//
// Signs in once as `ui-smoke` (the auth limiter counts every sign-in on Roy's IP). LOOK at the screenshots.
import dns from 'dns'
import { existsSync } from 'fs'
import 'dotenv/config'
import { chromium } from 'playwright'

dns.setServers(['8.8.8.8', '1.1.1.1'])
const args = process.argv.slice(2)
const [BASE = 'http://localhost:5173', OUT = '.'] = args.filter(a => !a.startsWith('--'))
const MENTOR = !args.includes('--no-mentor')
const USER = { username: 'ui-smoke', password: 'Sm0ke!Drive#29' }

const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`) }
const shot = (page, name) => page.screenshot({ path: `${OUT}/prometheus-layer-${name}.png` }).then(() => console.log('  shot:', name))
const browser = await chromium.launch()
const errors = []
let page = null

try {
    // One sign-in kept across runs (the auth limiter counts every sign-in): the session is saved beside the shots.
    const STATE = `${OUT}/prometheus-layer-session.json`
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, ...(existsSync(STATE) ? { storageState: STATE } : {}) })
    page = await ctx.newPage()
    page.on('pageerror', e => errors.push(e.message.slice(0, 200)))
    await page.goto(BASE, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(3000)
    if (await page.locator('input[type="password"]').count()) {
        const inputs = page.locator('input')
        await inputs.nth(0).fill(USER.username)
        await inputs.nth(1).fill(USER.password)
        await page.keyboard.press('Enter')
        await page.waitForTimeout(3500)
        await ctx.storageState({ path: STATE })
    }
    await page.evaluate(() => localStorage.setItem('design', 'floor'))
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('.chat-timeline').waitFor({ timeout: 20000 })
    // A builder card left open by an earlier drive holds the name it was opened with: put it away first.
    await page.waitForTimeout(1500)
    const notNow = page.getByRole('button', { name: 'Not now' })
    if (await notNow.count()) { await notNow.first().click(); await page.waitForTimeout(1000); console.log('  an open builder card put away') }
    // Discard asks through window.confirm: yes.
    page.on('dialog', d => d.accept())

    // The Book: Covered reads his trades.
    await page.getByRole('button', { name: /Forecast view/ }).first().click()
    await page.getByRole('tab', { name: 'Covered', exact: true }).click()
    await page.waitForSelector('ul[aria-label="Covered companies"] li', { timeout: 90000 }).catch(() => {})
    const rows = await page.evaluate(() => [...document.querySelectorAll('ul[aria-label="Covered companies"] button.fm-co')]
        .map(b => ({ symbol: b.querySelector('.fm-co__sym')?.textContent.trim(), cov: b.querySelector('.fm-co__cov')?.textContent.trim(), title: b.title })))
    const his = rows.filter(r => /The house’s analyst/.test(r.title))
    check('Covered lists his trades', his.length > 0 && his.length === rows.length, `${his.length} of ${rows.length}: ${rows.map(r => `${r.symbol} (${r.cov})`).join(', ')}`)
    await shot(page, '1-covered')

    // The company page: his trade and story.
    const pick = his.find(r => /buy/i.test(r.cov)) ?? his[0]
    if (!pick) throw new Error('no trade of his in Covered')
    await page.locator('ul[aria-label="Covered companies"] button.fm-co', { hasText: pick.symbol }).first().click()
    await page.getByText('The house’s trade').waitFor({ timeout: 30000 })
    const panel = page.locator('.fm-industry').first()
    const text = await panel.innerText()
    const meta = await page.locator('.detail-panel__meta').first().innerText().catch(() => '')
    check(`${pick.symbol}: the header carries his verdict and its date`, /(buy|hold|sell)\s*until \w{3} \d+, \d{4}/i.test(meta), meta.replace(/\s+/g, ' '))
    check(`${pick.symbol}: the page shows the house's trade`, /Until \w{3} \d+, \d{4} — we would/.test(text), (text.match(/Until [^\n]+/) ?? [''])[0].slice(0, 160))
    check(`${pick.symbol}: the ways it could go, with their chance`, /— (very likely|likely|a real chance|possible|unlikely) \(about \d+%\)/.test(text))
    check(`${pick.symbol}: what would prove it wrong`, /What would prove it wrong: /.test(text))
    check(`${pick.symbol}: his story, written by the house's analyst`, /by the house’s analyst\./.test(text))
    check(`${pick.symbol}: no old analyst thesis beside it`, !/\nThe analyst\n/.test(text) && !/The analyst has no thesis/.test(text))
    check(`${pick.symbol}: no machinery words`, !/\b(Prometheus|scenario|horizon|the network’s bands)\b/i.test((text.split('The house’s trade')[1] ?? '')), '')
    await shot(page, '2-company')
    await page.getByText('The house’s trade').scrollIntoViewIfNeeded()
    await shot(page, '3-company-trade')

    // Mentor builds from his trade.
    const build = panel.getByRole('button', { name: /^Build a .* setup$/ })
    check(`${pick.symbol}: the page offers Build`, await build.count() > 0)
    if (MENTOR && await build.count()) {
        /** Hand the name to the trader from its page, answer the builder's card if it asks, and read the reply. */
        const handOff = async (button) => {
            await button.first().click()
            let before = ''
            const card = await page.getByText('A few questions before I build it.').waitFor({ timeout: 20000 }).then(() => true, () => false)
            if (card) {
                await shot(page, '4-card')
                // The card's choices are options, not plain buttons: by their words.
                await page.getByText('The name you came with').first().click()
                // The rest only while the card stays (the size and risk may already be known: the name alone sends it).
                const soft = (loc) => loc.first().click({ timeout: 3000 }).catch(() => {})
                await soft(page.getByText(/^Paper$/))
                await soft(page.getByText(/^As last time/))
                await soft(page.getByText(/^1% of the account$/))
                await page.waitForTimeout(500)
                await shot(page, '4-card-answered')
                await soft(page.getByText(/^Build it$/))
            } else console.log('  no question card: the hand-off went straight to the trader')
            // The trader's reply: the timeline after the hand-off's own line, until it has stood still for 15 s.
            const t0 = Date.now()
            let reply = '', last = '', still = 0
            while (Date.now() - t0 < 240_000) {
                await page.waitForTimeout(5000)
                const now = await page.locator('.chat-timeline').innerText()
                const at = now.lastIndexOf(`I want to work on a ${pick.symbol} trade`)
                reply = at >= 0 ? now.slice(at).split('\n').slice(1).join('\n') : now.slice(before.length)
                still = reply === last ? still + 1 : 0
                last = reply
                if (reply.length > 150 && still >= 3) break
            }
            console.log(`  Mentor (${Math.round((Date.now() - t0) / 1000)}s):\n${reply.slice(0, 2500)}\n`)
            return reply
        }
        const BLOCKED = /(still|remains) (first|the active build)|before moving on to|is queued|queued next/i
        let reply = await handOff(build)
        // A build left open by an earlier drive holds the trader (Roy, 2026-12-02: no new build meanwhile): discard it in
        // the pane, come back to the page and hand the name off again.
        const discard = page.getByRole('button', { name: /^Discard$/i })
        if (BLOCKED.test(reply) && await discard.count()) {
            await discard.first().click()
            await page.getByText(/Discarded/).first().waitFor({ timeout: 30000 }).catch(() => {})
            console.log('  an open build discarded; handing off again')
            await page.waitForTimeout(3000)
            await page.getByRole('button', { name: /Forecast view/ }).first().click()
            const again = page.locator('.fm-industry').first().getByRole('button', { name: /^Build a .* setup$/ })
            await again.waitFor({ timeout: 20000 }).catch(async () => {
                await page.getByRole('tab', { name: 'Covered', exact: true }).click()
                await page.locator('ul[aria-label="Covered companies"] button.fm-co', { hasText: pick.symbol }).first().click()
                await again.waitFor({ timeout: 30000 })
            })
            reply = await handOff(again)
        }
        check(`${pick.symbol}: Mentor answered the hand-off on ${pick.symbol}`, reply.length > 150 && reply.includes(pick.symbol) && !BLOCKED.test(reply))
        check('no internal names in what Mentor said', !/\b(Prometheus|Pythia|Argus)\b/.test(reply))
        await shot(page, '5-mentor')
    }
    await ctx.close()
} catch (err) {
    console.error('DRIVE ERROR', err.message.split(/\r?\n/)[0])
    if (page) await shot(page, 'error').catch(() => {})
    check('the drive ran to the end', false, err.message)
} finally {
    if (errors.length) check('no page errors', false, errors.join(' | '))
    await browser.close()
    console.log(`\n${results.filter(r => r.ok).length}/${results.length} passed`)
    if (results.some(r => !r.ok)) process.exitCode = 1
}
