/* global document -- page.evaluate bodies run in the browser */
// DRIVE: PROMETHEUS AS THE COMPANY LAYER (docs/design/prometheus-company-layer.md §9.6; Roy, 2026-12-04: "Go") — the three
// things the switch waits on, with PROMETHEUS_LAYER=true on the dev backend (restarted):
//   1. the Forecast view's company page shows the house's trade and its story, not the old coverage;
//   2. the Book (Covered) reads his trades — the origin says the house's analyst;
//   3. "Build a … setup" hands the name to Mentor, who builds from his trade — the card answered in full, the build
//      awaited in the background (a clean session first: the test user's drafts and builds put away, New session).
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
    // A CLEAN SESSION for the trader's build (the trader reads the session's history, and an open build or draft holds
    // him — M20): drafts discarded, open builds dismissed, then New session. The test user's own, nothing else.
    if (MENTOR) {
        for (const [tab, button] of [['Trader', /^Discard$/i], ['Trader', /^Dismiss$/i], ['Portfolio', /^Dismiss$/i], ['Analyst', /^Dismiss$/i]]) {
            const t = page.getByText(tab, { exact: true })
            if (await t.count()) await t.first().click().catch(() => {})
            // By the button's own TEXT: a toast's × is aria-labelled "Dismiss" too.
            const b = page.locator('button:visible').filter({ hasText: button })
            if (await b.count()) { await b.first().click({ timeout: 5000 }).catch(() => {}); await page.waitForTimeout(3000); console.log(`  ${tab}: cleared`) }
        }
        await page.getByRole('button', { name: 'New session' }).first().click()
        await page.waitForTimeout(4000)
        await page.reload({ waitUntil: 'domcontentloaded' })
        await page.locator('.chat-timeline').waitFor({ timeout: 20000 })
        await page.waitForTimeout(2000)
    }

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
    // A BUY of his is on its list (Swing or Long term) — the list the timing read and the trader's hand-off start from.
    if (/buy/i.test(pick.cov)) {
        const list = /Long term/.test(pick.cov) ? 'Long term' : 'Swing'
        await page.getByRole('tab', { name: list, exact: true }).click()
        await page.waitForTimeout(3000)
        const listed = await page.locator('body').innerText()
        check(`${pick.symbol}: his BUY is on the ${list} list`, new RegExp(`\\b${pick.symbol}\\b`).test(listed.split(list).slice(1).join(list)))
        await shot(page, '1b-list')
        await page.getByRole('tab', { name: 'Covered', exact: true }).click()
        await page.waitForSelector('ul[aria-label="Covered companies"] li', { timeout: 90000 }).catch(() => {})
    } else console.log('  NO BUY of his in Covered: the list and a BUY build are not driven')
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
                // EVERY question answered (2026-12-04: four answered left Build it shut, and the "reply" read was the
                // card). An option TOGGLES and the card pre-selects some (the name, the account, the size): a question is
                // pressed only when none of its options is on — the preferred label, else its first option. In the page.
                const PREFER = ['The name you came with', 'Paper', 'As last time', '1% of the account', '2', 'Both (recommended)', 'Redraw it', 'Decide for me']
                const pressed = await page.evaluate((prefer) => {
                    const out = []
                    for (const g of document.querySelectorAll('.question-card__options')) {
                        const opts = [...g.querySelectorAll('.question-card__option')]
                        if (!opts.length || opts.some(o => o.getAttribute('aria-checked') === 'true')) continue
                        const text = (o) => o.innerText.trim()
                        const pick = opts.find(o => prefer.some(p => text(o).split('\n').some(line => line.trim() === p))) ?? opts[0]
                        pick.click()
                        out.push(text(pick).split('\n')[0])
                    }
                    return out
                }, PREFER)
                console.log(`  answered: ${pressed.join(' · ') || '(all pre-set)'}`)
                await page.waitForTimeout(500)
                await shot(page, '4-card-answered')
                const buildIt = page.getByRole('button', { name: /^Build it$/ }).first()
                if (await buildIt.isDisabled()) {
                    console.log(`  Build it is still shut — the card:\n${(await page.locator('body').innerText()).split('A few questions before I build it.')[1]?.split('Not now')[0]?.slice(0, 1500)}`)
                }
                await buildIt.click({ timeout: 5000 })
                // The build runs in the BACKGROUND (M7): its words are in the trader's pane, not the chat. Ready, passed
                // or failed — up to 8 minutes (a thesis build runs 20-odd tools).
                const t0 = Date.now()
                const done = /is ready\. Review it here|did not finish — Retry or Dismiss|was not built|passed on/
                let body = ''
                while (Date.now() - t0 < 480_000) {
                    await page.waitForTimeout(10000)
                    body = await page.locator('body').innerText()
                    if (done.test(body)) break
                }
                console.log(`  the build (${Math.round((Date.now() - t0) / 1000)}s): ${(body.match(done) ?? ['still at work'])[0]}`)
                return { built: /is ready\. Review it here/.test(body), body }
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
        const out = await handOff(build)
        // The hand-off says the verdict the header shows (2026-12-04: SPCX's header said BUY, its hand-off "rated hold").
        const said = (await page.locator('.chat-timeline').innerText()).match(new RegExp(`I want to work on a ${pick.symbol} trade[^\\n]*rated (strong buy|buy|hold|sell|strong sell)`))
        const head = (meta.match(/(strong buy|buy|hold|strong sell|sell)\s*until/i) ?? [])[1]
        check(`${pick.symbol}: the hand-off says the header's verdict`, Boolean(said && head && said[1].toLowerCase() === head.toLowerCase()), `header ${head ?? '?'}, hand-off ${said?.[1] ?? '?'}`)
        if (typeof out === 'string') {
            check(`${pick.symbol}: Mentor answered the hand-off on ${pick.symbol}`, out.length > 150 && out.includes(pick.symbol) && !BLOCKED.test(out))
            check('no internal names in what Mentor said', !/\b(Prometheus|Pythia|Argus)\b/.test(out))
        } else {
            // The card was answered: the build ran in the background, on the name handed off.
            check(`${pick.symbol}: the trader built a setup from the hand-off`, out.built, out.built ? '' : (out.body.match(/[^\n]*(did not finish|was not built|passed on)[^\n]*/) ?? ['no result in 8 minutes'])[0])
            const t = page.getByText('Trader', { exact: true })
            if (await t.count()) await t.first().click().catch(() => {})
            await page.waitForTimeout(1500)
            const pane = await page.locator('body').innerText()
            check(`${pick.symbol}: the setup is on ${pick.symbol}`, new RegExp(`\\b${pick.symbol}\\b`).test(pane))
            check('no internal names on the screen', !/\b(Prometheus|Pythia|Argus)\b/.test(pane))
        }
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
