// THE ASSET DESCRIPTOR (services/assets — one-source.md §4, build step 9): what makes an instrument a STOCK in one place;
// the mechanisms read it, and the copies that were spread over the code read it now (no behaviour change).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assetOf, assetClasses, instrumentOfPart, STOCK } from '../../services/assets/index.js'
import { partKey as prometheusPart } from '../../services/prometheus/questions.js'
import { partKey as proteusPart } from '../../services/proteus/network.js'
import { EVENT_KINDS } from '../../services/prometheus/model.js'
import { EPS_KEYS } from '../../services/situation/companyEarnings.js'

test('the stock: its id, key and part as they were (pro:<SYMBOL> — no migration)', () => {
    assert.equal(STOCK.idOf(' avgo '), 'AVGO')
    assert.equal(STOCK.keyOf('avgo'), 'stock:AVGO')
    assert.equal(STOCK.partKey('avgo'), 'pro:AVGO')
    assert.equal(STOCK.idOfPart('pro:avgo'), 'AVGO')
    assert.equal(STOCK.idOfPart('co:AVGO'), null)
    assert.equal(STOCK.idOfPart('pro:commodity:CL'), null, 'another class\'s part is not a stock\'s')
    assert.equal(STOCK.BENCHMARK.symbol, 'SPY')
    assert.deepEqual(STOCK.RUNS, { network: true, prometheus: true, proteus: true, trading: true })
})

test('the registry: the stock is the default; a class not registered is none; a part names its instrument', () => {
    assert.equal(assetOf(), STOCK)
    assert.equal(assetOf('stock'), STOCK)
    assert.equal(assetOf('crypto'), null)
    assert.deepEqual(assetClasses(), ['stock'])
    assert.deepEqual(instrumentOfPart('pro:NVDA'), { cls: 'stock', id: 'NVDA' })
    assert.equal(instrumentOfPart('ind:sub_industry:45301020'), null)
    assert.equal(instrumentOfPart(null), null)
})

test('one source: the copies read the descriptor — the part key, the event kinds, the report\'s answers', () => {
    assert.equal(prometheusPart('acme'), STOCK.partKey('acme'))
    assert.equal(proteusPart('acme'), STOCK.partKey('acme'))
    assert.equal(EVENT_KINDS, STOCK.EVENTS.kinds)
    assert.equal(EPS_KEYS, STOCK.EVENTS.report.answers)
    assert.deepEqual([...EPS_KEYS], ['beats', 'in_line', 'misses'])
})
