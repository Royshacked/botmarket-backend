import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { getLogo, cleanSymbol, isRealFmpLogo, _setDeps, _reset } from '../../services/logo.service.js'

// COMPANY LOGOS (forecast-view.md §8e): FMP first, Massive only for its gaps and only one lookup a minute, nothing stored
// beyond memory; never throws.

const png = (n, fill = 7) => Buffer.alloc(n, fill)
const res = (status, body = null, type = 'image/png') => ({
    ok: status >= 200 && status < 300, status,
    headers: { get: (h) => (h.toLowerCase() === 'content-type' ? type : null) },
    arrayBuffer: async () => (body ?? Buffer.alloc(0)),
    json: async () => body,
})

let now, calls
function deps({ fmp = {}, massive = {}, key = 'k' } = {}) {
    calls = []
    _setDeps({
        now: () => now,
        massiveKey: () => key,
        fetch: async (url, opts) => {
            calls.push(url)
            if (url.includes('financialmodelingprep')) {
                const s = url.match(/image-stock\/(.+)\.png/)[1]
                return fmp[s] ?? res(404)
            }
            assert.equal(opts?.headers?.Authorization, `Bearer ${key}`, 'Massive is asked with the key in a header, never the URL')
            if (url.includes('/v3/reference/tickers/')) {
                const s = decodeURIComponent(url.split('/').pop())
                const m = massive[s]
                if (m === 429) return res(429)
                return m ? res(200, { results: { branding: { icon_url: `https://icons/${s}.jpg` } } }) : res(404)
            }
            const s = url.match(/icons\/(.+)\.jpg/)[1]
            return res(200, massive[s], 'image/jpeg')
        },
    })
}

beforeEach(() => { _reset(); now = 1_000_000 })

test('cleanSymbol: tickers with dots and dashes; anything else is null', () => {
    assert.equal(cleanSymbol(' brk-a '), 'BRK-A')
    assert.equal(cleanSymbol('BF.B'), 'BF.B')
    for (const bad of ['', null, '../etc', 'A B', 'X'.repeat(13), '%2e']) assert.equal(cleanSymbol(bad), null)
})

test("isRealFmpLogo: FMP's shared flag and 16-pixel images are not logos", () => {
    assert.equal(isRealFmpLogo(png(5000)), true)
    assert.equal(isRealFmpLogo(png(385)), false)
    assert.equal(isRealFmpLogo(null), false)
})

test('getLogo: FMP first, kept; Massive never asked when FMP has it', async () => {
    deps({ fmp: { AAPL: res(200, png(2000)) } })
    const a = await getLogo('aapl')
    assert.equal(a.source, 'fmp')
    assert.equal(a.type, 'image/png')
    await getLogo('AAPL')
    assert.equal(calls.length, 1, 'kept in memory')
})

test("getLogo: FMP's gap or stand-in → Massive's icon (key in a header); a company neither has is remembered as none", async () => {
    deps({ fmp: { CVBF: res(200, png(385)) }, massive: { CVBF: png(4000) } })
    const c = await getLogo('CVBF')
    assert.equal(c.source, 'massive')
    assert.equal(c.type, 'image/jpeg')
    now += 61_000
    deps({})
    assert.equal(await getLogo('NONE'), null)
    const n = calls.length
    now += 61_000
    assert.equal(await getLogo('NONE'), null)
    assert.equal(calls.length, n, 'a known none is not asked again')
})

test('getLogo: Massive at most one lookup a minute; a gap met while it is shut is a miss for now, asked again later', async () => {
    deps({ massive: { AAA: png(3000), BBB: png(3000) } })
    assert.equal((await getLogo('AAA')).source, 'massive')
    assert.equal(await getLogo('BBB'), null, 'the gate is shut')
    now += 61_000
    assert.equal((await getLogo('BBB')).source, 'massive', 'not remembered as none: asked again')
})

test("getLogo: Massive's 429 is not a none; no key skips Massive; a failure never throws", async () => {
    deps({ massive: { RRR: 429 } })
    assert.equal(await getLogo('RRR'), null)
    now += 61_000
    deps({ massive: { RRR: png(3000) } })
    assert.equal((await getLogo('RRR')).source, 'massive')
    deps({ key: '' })
    assert.equal(await getLogo('NOKEY'), null)
    assert.ok(calls.every(u => u.includes('financialmodelingprep')))
    _setDeps({ fetch: async () => { throw new Error('network down') } })
    assert.equal(await getLogo('DOWN'), null)
    assert.equal(await getLogo('../x'), null)
})

test('getLogo: one lookup per symbol at a time', async () => {
    let release
    _setDeps({ now: () => now, massiveKey: () => '', fetch: async () => { calls.push(1); await new Promise(r => { release = r }); return res(200, png(2000)) } })
    calls = []
    const [a, b] = [getLogo('MSFT'), getLogo('MSFT')]
    await new Promise(r => setImmediate(r))
    release()
    assert.equal((await a).source, 'fmp')
    assert.equal(await b, await a)
    assert.equal(calls.length, 1)
})
