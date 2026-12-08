// DRIVE: HEATING UP · COOLING DOWN (docs/design/heating-cooling.md §5) — the Analysis department's two tabs: rows mixing
// groups and companies, each the base row + what moved + the line, no machinery; a company row opens its page, a group row
// its industry / theme page; "How to read it" names them.
//
//   node scripts/drive-heat.mjs [baseUrl] [outDir]
//
// Signs in once as `ui-smoke` (the session kept beside the shots — the auth limiter counts every sign-in). LOOK at them.
import { existsSync } from 'fs'
import 'dotenv/config'
import { chromium } from 'playwright'

const [BASE = 'http://localhost:5173', OUT = '.'] = process.argv.slice(2)
const USER = { username: 'ui-smoke', password: 'Sm0ke!Drive#29' }
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`) }
const shot = (page, name) => page.screenshot({ path: `${OUT}/heat-${name}.png` }).then(() => console.log('  shot:', name))
const MACHINERY = /\b(EV|σ|R:R|ATR|Proteus|Prometheus|network|h\d)\b/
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

    const openAnalysis = async () => {
        await page.locator('.floor-desk__label', { hasText: 'Analysis department' }).first().click()
        await page.getByRole('tab', { name: 'Heating up' }).waitFor({ timeout: 20000 })
    }
    await openAnalysis()
    const tabs = await page.getByRole('tab').allInnerTexts()
    check('the tabs: Heating up and Cooling down after The view', tabs.join(' · ').includes('The view · Heating up · Cooling down'), tabs.join(' · '))

    for (const [name, n] of [['Heating up', 2], ['Cooling down', 3]]) {
        await page.getByRole('tab', { name }).click()
        const list = page.getByRole('list', { name })
        await list.waitFor({ timeout: 20000 })
        const rows = list.locator('.fv-heat__row')
        const count = await rows.count()
        const text = await list.innerText()
        check(`${name}: rows`, count >= 1, `${count}`)
        check(`${name}: groups and companies mixed`, /\b(INDUSTRY|THEME|SECTOR|Industry|Theme|Sector)\b/.test(text) && /\b(BUY|SELL) to \w{3} \d+/.test(text))
        check(`${name}: what moved on the rows`, /odds \d+% → \d+% since \w{3} \d+/.test(text))
        check(`${name}: each row has its line`, (await list.locator('.fv-heat__line').count()) === count)
        check(`${name}: no machinery`, !MACHINERY.test(text), (text.match(MACHINERY) ?? [''])[0])
        await page.waitForTimeout(800)
        await shot(page, `${n - 1}-${name.split(' ')[0].toLowerCase()}`)
    }

    // A company row opens its page; a group row its industry / theme page.
    await page.getByRole('tab', { name: 'Heating up' }).click()
    const coRow = page.getByRole('list', { name: 'Heating up' }).locator('.fv-heat__row').filter({ hasText: /\b(BUY|SELL) to/ }).first()
    const sym = (await coRow.locator('.fm-co__sym').innerText()).trim()
    await coRow.click()
    const coOpen = await page.getByText('The house’s trade').first().waitFor({ timeout: 30000 }).then(() => true).catch(() => false)
    check(`a company row opens ${sym}'s page`, coOpen)
    await shot(page, '3-company')
    await page.locator('.fv-panel .cal-nav__btn', { hasText: '‹ Analysis' }).first().click()
    await page.getByRole('tab', { name: 'Heating up' }).click()
    const grRow = page.getByRole('list', { name: 'Heating up' }).locator('.fv-heat__row').filter({ hasNotText: /\b(BUY|SELL) to/ }).first()
    const grName = (await grRow.locator('.fm-co__name').innerText()).trim()
    await grRow.click()
    const grOpen = await page.getByText('Companies').first().waitFor({ timeout: 30000 }).then(() => true).catch(() => false)
    const head = await page.locator('.detail-panel__title').first().innerText().catch(() => '')
    check(`a group row opens ${grName}'s page`, grOpen && head.includes(grName.split(' ')[0]), head)
    await shot(page, '4-group')

    // "How to read it" names them.
    await page.locator('.fv-panel .cal-nav__btn', { hasText: '‹ Analysis' }).first().click()
    await page.getByRole('tab', { name: 'The view' }).click()
    const how = await page.locator('.fv-panel').innerText()
    check('"How to read it" names Heating up and Cooling down', /Heating up and Cooling down — whose case/.test(how))

    // Phone width: the rows still read.
    await page.setViewportSize({ width: 400, height: 860 })
    await page.getByRole('tab', { name: 'Heating up' }).click()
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
