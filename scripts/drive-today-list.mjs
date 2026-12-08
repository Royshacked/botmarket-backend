// DRIVE: TODAY'S LIST (docs/design/today-list.md §5, §8 4) — the chat header's "Today" button pulsing while the day's
// list is unopened; the list's window (one row a company: verdict, price → target, odds, the line, the plan with its
// odds; no machinery); a row opening the company's page; the Menu's "Today" and "Analysis department"; the off switch.
//
//   node scripts/drive-today-list.mjs [baseUrl] [outDir]
//
// Signs in once as `ui-smoke` (the session kept beside the shots — the auth limiter counts every sign-in). LOOK at them.
import { existsSync } from 'fs'
import 'dotenv/config'
import { chromium } from 'playwright'

const [BASE = 'http://localhost:5173', OUT = '.'] = process.argv.slice(2)
const USER = { username: 'ui-smoke', password: 'Sm0ke!Drive#29' }
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`) }
const shot = (page, name) => page.screenshot({ path: `${OUT}/today-${name}.png` }).then(() => console.log('  shot:', name))
const browser = await chromium.launch()
const errors = []
try {
    const STATE = `${OUT}/today-session.json`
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
    await page.evaluate(() => { localStorage.setItem('design', 'floor'); localStorage.removeItem('todayList:seen') })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('.chat-timeline').waitFor({ timeout: 20000 })

    // The header button: there, counting, pulsing.
    const btn = page.locator('.chat-timeline__today')
    await btn.waitFor({ timeout: 20000 })
    check('the chat header has a Today button', await btn.count() === 1, (await btn.innerText()).replace(/\s+/g, ' '))
    check('it pulses while the day\'s list is unopened', /is-new/.test(await btn.getAttribute('class')))
    await shot(page, '1-header')

    // The window: rows.
    await btn.click()
    await page.locator('.today-row').first().waitFor({ timeout: 20000 })
    const rows = await page.locator('.today-row').count()
    const text = await page.locator('.today-panel').innerText()
    check('the list opens with its rows', rows >= 1, `${rows} row(s)`)
    check('a row: verdict and until when', /\b(BUY|SELL) · until \w{3} \d+, \d{4}/.test(text))
    check('a row: price → target and the odds', /\$[\d,.]+ → \$[\d,.]+ \([+-][\d.]+%\)/.test(text) && /\d+% chance it gets there/.test(text))
    check('a row: the plan with its odds', /(Buy|Sell short) [^\n]+ · stop \$[\d,.]+ · target \$/.test(text) && /\d+% it fills · \d+% it reaches the target first/.test(text))
    check('no machinery', !/\b(EV|σ|R:R|ATR|Proteus|Prometheus|network|worth|h\d)\b/.test(text), (text.match(/\b(EV|σ|R:R|ATR|Proteus|Prometheus|network|worth|h\d)\b/) ?? [''])[0])
    await page.waitForTimeout(1200)   // the window's opening motion
    await shot(page, '2-list')
    check('opened: the button stops pulsing', !/is-new/.test(await btn.getAttribute('class') ?? ''))

    // A row opens the company's page in the Analysis department.
    const sym = (await page.locator('.today-row__co b').first().innerText()).trim()
    await page.locator('.today-row__open').first().click()
    const opened = await page.getByText('The house’s trade').first().waitFor({ timeout: 30000 }).then(() => true).catch(() => false)
    const co = await page.locator('body').innerText()
    check(`a row opens ${sym}'s page`, opened && co.includes(sym))
    await page.waitForTimeout(1200)
    await shot(page, '3-company')

    // The Menu: Today first, Analysis department.
    await page.keyboard.press('Escape')
    const labels = await page.locator('.floor-desk__label').allInnerTexts()
    check('the Menu: For today first, "Analysis department"', labels[0] === 'For today' && labels.includes('Analysis department'), labels.join(' · '))
    await shot(page, '4-menu')

    // The off switch (profile → alerts).
    await page.goto(`${BASE}/profile`, { waitUntil: 'domcontentloaded' }).catch(() => {})
    await page.locator('.user-profile__nav').waitFor({ timeout: 20000 })
    await page.getByRole('button', { name: 'Alerts', exact: true }).click()
    await page.getByRole('heading', { name: 'For today' }).waitFor({ timeout: 10000 }).catch(() => {})
    const sec = page.locator('section', { hasText: 'For today' })
    check('the off switch is in the profile\'s alerts', await sec.count() >= 1)
    if (await sec.count()) await sec.first().scrollIntoViewIfNeeded()
    await shot(page, '5-switch')
} catch (err) {
    check('the drive ran', false, err.message)
} finally {
    check('no page errors', !errors.length, errors.join(' | '))
    await browser.close()
    const bad = results.filter(r => !r.ok).length
    console.log(`\n${results.length - bad}/${results.length} passed`)
    process.exit(bad ? 1 : 0)
}
