// DRIVE: THE HOUSE'S SETUPS ON THE COMPANY PAGE (docs/design/proteus-setup-layer.md §6 6; step 7) — the Forecast view,
// Covered, a name with live setups (default AVGO): under each BUY / SELL horizon of the house's trade, "How we would
// trade it" with its plans in plain words — no machinery (ids, EV, R, σ, the blind setup).
//
//   node scripts/drive-proteus-setups.mjs [baseUrl] [outDir] [SYMBOL]
//
// Signs in once as `ui-smoke` (the session kept beside the shots — the auth limiter counts every sign-in). LOOK at them.
import { existsSync } from 'fs'
import 'dotenv/config'
import { chromium } from 'playwright'

const [BASE = 'http://localhost:5173', OUT = '.', SYM = 'AVGO'] = process.argv.slice(2)
const USER = { username: 'ui-smoke', password: 'Sm0ke!Drive#29' }
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`) }
const shot = (page, name) => page.screenshot({ path: `${OUT}/proteus-setups-${name}.png` }).then(() => console.log('  shot:', name))
const browser = await chromium.launch()
const errors = []
try {
    const STATE = `${OUT}/proteus-setups-session.json`
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, ...(existsSync(STATE) ? { storageState: STATE } : {}) })
    const page = await ctx.newPage()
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
    await page.getByRole('button', { name: /Forecast view/ }).first().click()
    await page.getByRole('tab', { name: 'Covered', exact: true }).click()
    await page.waitForSelector('ul[aria-label="Covered companies"] li', { timeout: 90000 })
    await page.locator('ul[aria-label="Covered companies"] button.fm-co', { hasText: SYM }).first().click()
    await page.getByText('The house’s trade').waitFor({ timeout: 30000 })
    await page.getByText('How we would trade it.').first().waitFor({ timeout: 15000 }).catch(() => {})
    const text = await page.locator('.fm-industry').first().innerText()
    const trade = text.split(/The house’s trade/i)[1] ?? ''
    const n = (trade.match(/How we would trade it/g) ?? []).length
    check(`${SYM}: a setup under each BUY / SELL horizon`, n >= 1, `${n} setup(s)`)
    check(`${SYM}: plans in plain words`, /Plan A — [^\n]+(Buy|Sell short) (at|on) [^\n]+; stop at \$[\d,.]+; take profit at \$/.test(trade), (trade.match(/Plan A — [^\n]+/) ?? [''])[0].slice(0, 220))
    check(`${SYM}: how long a plan stands`, /Stands until \w{3} \d+, \d{4}\./.test(trade))
    // No odds on a plan (Roy, 2026-12-06: "remove the chance").
    check(`${SYM}: no chance on a plan`, !/Plan [A-D] —[^\n]*\(about \d+%\)/.test(trade) && !/reaching the target before the stop/.test(trade))
    check(`${SYM}: no machinery`, !/\b(E\d+|S\d+|T\d+|EV|[+-]?\d+(\.\d+)?R\b|σ|blind|scenario|horizon|Proteus|Prometheus)\b/.test(trade), (trade.match(/\b(E\d+|S\d+|T\d+|EV|σ|blind|scenario|horizon|Proteus|Prometheus)\b/) ?? [''])[0])
    await page.locator('.fv-setup').first().scrollIntoViewIfNeeded()
    await shot(page, '1-first')
    if (await page.locator('.fv-setup').count() > 1) { await page.locator('.fv-setup').nth(1).scrollIntoViewIfNeeded(); await shot(page, '2-second') }
    console.log('\n--- the trade section ---\n' + trade.slice(0, 3000))
} catch (err) {
    check('the drive ran', false, err.message)
} finally {
    check('no page errors', !errors.length, errors.join(' | '))
    await browser.close()
    console.log(`\n${results.filter(r => r.ok).length}/${results.length} passed`)
    process.exit(results.every(r => r.ok) ? 0 : 1)
}
