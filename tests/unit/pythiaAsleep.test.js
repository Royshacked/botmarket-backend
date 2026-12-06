// PYTHIA ASLEEP (docs/design/forecast-view.md §5, step 5; Roy, 2026-11-28): Atlas's reads of her are off — his limits see
// only each name's industry (the third-of-the-book cap stands).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyIndustryLimits, limitAddByRatio, industriesFor, _setDeps as setLimitDeps } from '../../services/industryLimits.service.js'

const cls = { AAA: { code: '45301020', name: 'Semis', sector: 'IT', assessment: null }, BBB: { code: '45301020', name: 'Semis', sector: 'IT', assessment: null },
    CCC: { code: '40101010', name: 'Banks', sector: 'Fin', assessment: null }, DDD: { code: '55101010', name: 'Utilities', sector: 'Util', assessment: null } }

test('Atlas\'s limits on classification only: the cap still holds', async () => {
    setLimitDeps({ views: async () => cls })
    const by = await industriesFor(['AAA', 'BBB', 'CCC'])
    assert.ok(Object.values(by).every(v => v.assessment === null))
    // A book over three industries (one at 80%+ would be a single-industry book, where the cap is off by design).
    const add = limitAddByRatio({ asset: 'AAA', allocationRatio: 0.3 }, [{ asset: 'BBB', allocationRatio: 0.3 }, { asset: 'CCC', allocationRatio: 0.35 }, { asset: 'DDD', allocationRatio: 0.35 }], { ...by, DDD: cls.DDD })
    assert.equal(add.ok, true)
    assert.ok(add.allocationRatio < 0.3, 'the third-of-the-book cap still cuts it')
})

test('applyIndustryLimits on classification: the cap still applies', () => {
    const r = applyIndustryLimits([{ asset: 'AAA', weight: 0.3 }, { asset: 'BBB', weight: 0.3 }, { asset: 'CCC', weight: 0.2 }, { asset: 'DDD', weight: 0.2 }], cls)
    assert.deepEqual(r.capped, ['45301020'])
})
