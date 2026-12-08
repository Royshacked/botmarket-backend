// DRIVE: THE GROUP PAGE + THE ONE COMPANY TABLE (Roy, 2026-12-08) — a heat-map tile opens its page: "Near term / Long term"
// lines, its story (paragraph + lift / sink), its companies' table (Company · The trade · Upside / downside; sticky header;
// sortable; no prices); Covered and Swing use the same table; a company page opens with the same two lines.
//
//   node scripts/drive-analysis-table.mjs [baseUrl] [outDir]
//
// Uses the session kept beside the shots (heat-session.json from drive-heat.mjs), else signs in once as `ui-smoke`.
import { existsSync } from 'fs'
import 'dotenv/config'
import { chromium } from 'playwright'

const [BASE = 'http://localhost:5173', OUT = '.'] = process.argv.slice(2)
const USER = { username: 'ui-smoke', password: 'Sm0ke!Drive#29' }
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`) }
const shot = (page, name) => page.screenshot({ path: `${OUT}/table-${name}.png` }).then(() => console.log('  shot:', name))
const browser = await chromium.launch()
const errors = []
try {
    const STATE = `${OUT}/heat-session.json`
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
    }
    await ctx.storageState({ path: STATE })
    await page.locator('.chat-timeline').waitFor({ timeout: 20000 })
    await page.locator('.floor-desk__label', { hasText: 'Analysis department' }).first().click()
    await page.getByRole('tab', { name: 'Heat map' }).waitFor({ timeout: 20000 })

    // A theme from the heat map.
    await page.locator('[data-code="T_cyber_security"]').first().click()
    await page.getByText(/^Near term: win \d+%, lose \d+%$/).first().waitFor({ timeout: 30000 })
    const body = await page.locator('.fv-panel').innerText()
    check('the two opening lines', /Near term: win \d+%, lose \d+%\s+Long term: win \d+%, lose \d+%/.test(body))
    check('its written story', /The story\s+Cyber security/i.test(body), (body.match(/The story\s+([^\n]{0,80})/) ?? ['', ''])[1])
    check('what could lift / sink it', /What could lift it/i.test(body) && /What could sink it/i.test(body))
    const table = page.getByRole('table', { name: 'Companies' })
    await table.waitFor({ timeout: 20000 })
    await page.waitForTimeout(1500)   // the book's trade cells
    const heads = await table.getByRole('columnheader').allInnerTexts()
    check('the table\'s headers', heads.map(h => h.trim()).join(' | ').toLowerCase() === 'company | the trade | upside / downside', heads.join(' | '))
    const tt = await table.innerText()
    check('no prices in the table', !/\$/.test(tt))
    check('trade cells: a verdict to a date, or no trade', /((Buy|Sell|Strong buy|Strong sell|Hold) to \w{3} \d+, \d{4}|No trade)/.test(tt))
    await shot(page, '1-theme')

    // Sorting: upside, then reversed.
    const ups = async () => (await table.locator('tbody .co-table__up').allInnerTexts()).map(x => x.trim()).filter(Boolean).map(x => Number(x.replace('−', '-').replace('%', '')))
    await table.getByRole('button', { name: /Upside/ }).click()
    const down = await ups()
    check('Upside sorts high to low', down.length > 1 && down.every((v, i) => i === 0 || down[i - 1] >= v), down.join(' '))
    await table.getByRole('button', { name: /Upside/ }).click()
    const upv = await ups()
    check('again: low to high', upv.every((v, i) => i === 0 || upv[i - 1] <= v), upv.join(' '))

    // The header sticks while the body scrolls.
    const th = table.getByRole('columnheader').first()
    await page.locator('.detail-panel__body').first().evaluate(el => { el.scrollTop = el.scrollHeight })
    await page.waitForTimeout(400)
    const thBox = await th.boundingBox(), bodyBox = await page.locator('.detail-panel__body').first().boundingBox()
    check('the header stays at the top of the scroller', thBox && bodyBox && thBox.y - bodyBox.y >= 0 && thBox.y - bodyBox.y < 16, `${thBox?.y} vs ${bodyBox?.y}`)
    await shot(page, '2-sticky')

    // A company page: the same two lines.
    await table.locator('tbody tr').first().click()
    await page.getByText('The house’s trade').first().waitFor({ timeout: 30000 }).catch(() => {})
    const co = await page.locator('.fv-panel').innerText()
    check('a company page opens with the two lines', /Near term: win \d+%, lose \d+%\s+Long term: (win \d+%, lose \d+%|not scored)/.test(co))
    check('no "its industry" on the lines', !/Near term:[^\n]*industry|Long term:[^\n]*industry/.test(co))
    await shot(page, '3-company')

    // Covered and Swing: the same table.
    await page.locator('.fv-panel .cal-nav__btn', { hasText: '‹' }).first().click()
    await page.locator('.fv-panel .cal-nav__btn', { hasText: '‹ Analysis' }).first().click().catch(() => {})
    for (const [tab, name] of [['Covered', 'Covered companies'], ['Swing', 'Swing']]) {
        await page.getByRole('tab', { name: tab }).click()
        const t = page.getByRole('table', { name })
        const ok = await t.waitFor({ timeout: 30000 }).then(() => true).catch(() => false)
        const h = ok ? (await t.getByRole('columnheader').allInnerTexts()).map(x => x.trim()).join(' | ') : ''
        check(`${tab}: the one table`, h.toLowerCase() === 'company | the trade | upside / downside', h)
        if (ok) check(`${tab}: no prices`, !/\$/.test(await t.innerText()))
        if (ok) check(`${tab}: a buy or sell carries its odds`, /\d+% odds/.test(await t.innerText()))
        await shot(page, `4-${tab.toLowerCase()}`)
    }

    await page.setViewportSize({ width: 400, height: 860 })
    await page.waitForTimeout(800)
    await shot(page, '5-phone')
} catch (err) {
    check('the drive ran', false, err.message)
} finally {
    check('no page errors', !errors.length, errors.join(' | '))
    await browser.close()
    const bad = results.filter(r => !r.ok).length
    console.log(`\n${results.length - bad}/${results.length} passed`)
    process.exit(bad ? 1 : 0)
}
