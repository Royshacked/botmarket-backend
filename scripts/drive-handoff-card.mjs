/* global document -- page.evaluate bodies run in the browser */
// DRIVE: A HAND-OFF OVER OPEN WORK (Roy, 2026-12-04: "second bug"). Two paths, the way the drive of that day met them:
//   1. a name handed off the Forecast view's Covered tab while the trader's card for ANOTHER name is open → a FRESH card
//      on the new name (was: the old card kept its name, then the trader built the old name in words);
//   2. the user types over that card (the trader builds in words — a draft, no build) and then hands off another name →
//      refused "Finish the open <NAME> setup first — Generate or Discard it", the trader's pane up (was: the trader
//      carried both and told the user a made-up "queued next").
//
//   node scripts/drive-handoff-card.mjs [baseUrl] [outDir] A B [--refuse-only]   (two names on Covered, default PWR LLY)
//   --refuse-only: B's unsaved setup is already on the table — only path 2's hand-off of A over it.
//
// Backend restarted (PROMETHEUS_LAYER=true PROMETHEUS_DAILY_USD=0 for Covered to list his trades). One sign-in, kept.
import dns from 'dns'
import { existsSync } from 'fs'
import 'dotenv/config'
import { chromium } from 'playwright'

dns.setServers(['8.8.8.8', '1.1.1.1'])
const REFUSE_ONLY = process.argv.includes('--refuse-only')
const [BASE = 'http://localhost:5173', OUT = '.', A = 'PWR', B = 'LLY'] = process.argv.slice(2).filter(a => !a.startsWith('--'))
const USER = { username: 'ui-smoke', password: 'Sm0ke!Drive#29' }
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`) }
const browser = await chromium.launch()
const errors = []
let page = null
const shot = (name) => page.screenshot({ path: `${OUT}/handoff-${name}.png` }).then(() => console.log('  shot:', name))
const toasts = []

/** Hand `sym` off the Forecast view's Covered tab: open its page, press Build. */
async function handOff(sym) {
    await page.getByRole('button', { name: /Forecast view/ }).first().click()
    const tab = page.getByRole('tab', { name: 'Covered', exact: true })
    if (await tab.count()) {
        await tab.click()
        await page.waitForSelector('ul[aria-label="Covered companies"] li', { timeout: 90000 })
        await page.locator('ul[aria-label="Covered companies"] button.fm-co', { hasText: sym }).first().click()
    } else {
        // Still on a company page: back to the view first.
        await page.getByRole('button', { name: /‹ Forecast/ }).first().click()
        return handOff(sym)
    }
    const build = page.locator('.fm-industry').first().getByRole('button', { name: /^Build a .* setup$/ })
    await build.waitFor({ timeout: 30000 })
    await build.click()
    await page.waitForTimeout(4000)
}

/** The name the open card offers first ("The name you came with"), or null — no open card. */
const cardName = () => page.evaluate(() => {
    const d = [...document.querySelectorAll('*')].find(e => e.childElementCount === 0 && e.textContent.trim() === 'The name you came with')
    return d ? d.parentElement.textContent.replace('The name you came with', '').trim() : null
})

try {
    const STATE = `${OUT}/handoff-session.json`
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, ...(existsSync(STATE) ? { storageState: STATE } : {}) })
    page = await ctx.newPage()
    page.on('pageerror', e => errors.push(e.message.slice(0, 200)))
    page.on('dialog', d => d.accept())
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
    await page.waitForTimeout(2000)
    // A CLEAN SESSION (the trader reads the session's history — an old run's words would be read as this one's): the
    // trader's draft discarded, any open build dismissed (New session waits on one — M20), then New session.
    const notNow = page.getByRole('button', { name: 'Not now' })
    if (!REFUSE_ONLY) {
        if (await notNow.count()) await notNow.first().click()
        for (const [tab, button] of [['Trader', /^Discard$/i], ['Portfolio', /^Dismiss$/i], ['Analyst', /^Dismiss$/i]]) {
            const t = page.getByText(tab, { exact: true })
            if (await t.count()) await t.first().click().catch(() => {})
            const b = page.getByRole('button', { name: button })
            if (await b.count()) { await b.first().click(); await page.waitForTimeout(3000); console.log(`  ${tab}: cleared`) }
        }
        await page.getByRole('button', { name: 'New session' }).first().click()
        await page.waitForTimeout(4000)
        await page.reload({ waitUntil: 'domcontentloaded' })
        await page.locator('.chat-timeline').waitFor({ timeout: 20000 })
        await page.waitForTimeout(2000)
        check('a new session', !(await page.locator('.chat-timeline').innerText()).includes('I want to work on'))
        await handOff(A)
    }

    if (!REFUSE_ONLY) {
    // 1. A's card, left open; then B handed off.
    check(`${A}: the card asks about ${A}`, (await cardName()) === A, String(await cardName()))
    await shot('1-card-a')
    await handOff(B)
    const second = await cardName()
    check(`${B} handed off over ${A}'s open card: a fresh card on ${B}`, second === B, String(second))
    await shot('2-card-b')

    // 2. The user types over B's card: the trader builds B in words (a draft, no build).
    const box = page.getByPlaceholder(/Tell the trader/)
    await box.fill(`Build ${B} long, $10,000, 1% risk, min R:R 2, decide for me.`)
    await page.keyboard.press('Enter')
    const t0 = Date.now()
    let drafted = false
    // A thesis build runs 20-odd tools: 260s on 2026-12-04.
    while (Date.now() - t0 < 480_000 && !drafted) {
        await page.waitForTimeout(5000)
        drafted = await page.getByRole('button', { name: /^Discard$/i }).count() > 0
    }
    check(`typed over the card: the trader builds ${B} in words, its draft in the pane`, drafted, `${Math.round((Date.now() - t0) / 1000)}s`)
    await shot('3-draft-b')
    // The trader's reply reads B alone: A's hand-off was replaced, it is not his work (asking.setAside `superseded`).
    await page.waitForTimeout(3000)
    const chat = await page.locator('.chat-timeline').innerText()
    const reply = chat.slice(chat.lastIndexOf(`Build ${B} long`))
    check(`the trader's reply on ${B} never mentions ${A}`, reply.length > 40 && !new RegExp(`\\b${A}\\b`).test(reply), reply.slice(-160).replace(/\s+/g, ' '))
    }
    // Then A handed off: refused, the draft named.
    page.on('console', () => {})
    const before = await page.locator('.chat-timeline').innerText()
    await handOff(A).catch(e => console.log('  hand-off stopped:', e.message.split(String.fromCharCode(10))[0]))
    const toast = await page.getByText(new RegExp(`Finish the open ${B} setup first`)).first().textContent({ timeout: 8000 }).catch(() => null)
    check(`${A} handed off over the unsaved ${B} setup: refused, naming it`, Boolean(toast), toast ?? 'no notice')
    const after = await page.locator('.chat-timeline').innerText()
    check('nothing sent to the trader', !after.slice(before.length).includes(`I want to work on a ${A} trade`))
    check('no made-up queue in the chat since', !/queued next|is queued|still first/i.test(after.slice(before.length)))
    await shot('4-refused')
    toasts.push(toast)
    await ctx.close()
} catch (err) {
    console.error('DRIVE ERROR', err.message.split(/\r?\n/)[0])
    if (page) await shot('error').catch(() => {})
    check('the drive ran to the end', false, err.message.split(/\r?\n/)[0])
} finally {
    if (errors.length) check('no page errors', false, errors.join(' | '))
    await browser.close()
    console.log(`\n${results.filter(r => r.ok).length}/${results.length} passed`)
    if (results.some(r => !r.ok)) process.exitCode = 1
}
