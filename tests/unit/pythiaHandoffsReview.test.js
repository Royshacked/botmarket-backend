import { test, after } from 'node:test'
import assert from 'node:assert/strict'

import { capFor, limitAddByRatio, INDUSTRY_CAP, SINGLE_INDUSTRY_MIN, _setDeps as setLimitsDeps } from '../../services/industryLimits.service.js'
import { _industryLimitsForAdd, _industryLimitsForScaleIn } from '../../api/portfolio/portfolioRebalance.service.js'
import { industryAssessmentService, _setAssessmentIO } from '../../api/strategy/industryAssessment.service.js'
import { memDb } from '../helpers/memDb.js'

// The second step-7 review (2026-10-11): the limits can no longer be switched off by fields the model writes, scale-ins
// and edit-mode adds are limited too, a failed verdict read raises no false alarm, and an expired verdict gates nothing.

const ind = (code, assessment = null, name = code) => ({ code, name, assessment })
after(() => setLimitsDeps({ views: async () => ({}) }))

test('the single-industry mandate lifts the cap only for a book that is one industry', async () => {
    const by = { A: ind('semis'), B: ind('semis'), C: ind('banks') }
    const single = { concentration: 'single_industry' }
    assert.equal(capFor(single, [{ asset: 'A', weight: 0.5 }, { asset: 'B', weight: 0.4 }, { asset: 'C', weight: 0.1 }], by).cap, Infinity)
    const ordinary = capFor(single, [{ asset: 'A', weight: 0.4 }, { asset: 'C', weight: 0.6 }], by)
    assert.equal(ordinary.cap, INDUSTRY_CAP, 'the model wrote the flag; the book does not bear it out')
    assert.match(ordinary.note, /no industry holds 80% of this book/)
    assert.equal(capFor(null, [], by).cap, INDUSTRY_CAP)
    assert.equal(SINGLE_INDUSTRY_MIN, 0.8)
    const quote = async () => ({ price: 10 })
    const r = await _industryLimitsForAdd({ asset: 'NEW', allocationRatio: 0.5 }, [{ asset: 'OLD', status: 'long', quantity: 300 }], 10_000,
        { quote, industries: async () => ({ NEW: ind('semis'), OLD: ind('semis') }), mandate: single })
    assert.equal(r.quantity, 33, 'a book 30% in semis is no single-industry book: the cap holds')
})

test("construction keeps the user's count for THAT idea; the rest are still limited", async () => {
    const { _sizePlan } = await import('../../services/agents/portfolio.agent.service.js')
    setLimitsDeps({ views: async () => ({ A: ind('semis'), B: ind('banks'), C: ind('oil') }) })
    const p = await _sizePlan({ ideas: [{ asset: 'A', allocationRatio: 0.4, quantity: 10 }, { asset: 'B', allocationRatio: 0.3 }, { asset: 'C', allocationRatio: 0.3 }] })
    assert.equal(p.ideas[0].allocationRatio, 0.4, "the user's own-sized idea stands")
    assert.match(p.limits.notes[0], /Your own share counts are kept \(A\)/)
})

test('a review add drops a model-written share count', async () => {
    const { _dropReviewAddCounts } = await import('../../services/agents/portfolio.agent.service.js')
    const u = _dropReviewAddCounts({ changes: [{ action: 'add_item', item: { asset: 'MSFT', allocationRatio: 0.05, quantity: 500 } }, { action: 'trim_item', itemId: 'i1', quantity: 5 }] })
    assert.equal('quantity' in u.changes[0].item, false, 'the platform sizes a review add, never the model')
    assert.equal(u.changes[1].quantity, 5, 'only an add is touched')
    assert.deepEqual(_dropReviewAddCounts({ changes: [] }), { changes: [] })
    assert.equal(_dropReviewAddCounts(null), null)
})

test('a scale-in: the cap cuts it', async () => {
    const quote = async () => ({ price: 10 })
    const item = { asset: 'NVDA', quantity: 100 }, legs = [{ quantity: 100 }]
    const ctx = (o = {}, sib = [{ asset: 'NVDA', status: 'long', quantity: 100 }]) => ({ bookValue: 10_000, siblings: sib, quote, industries: async () => ({ NVDA: ind('semis', o) }) })
    assert.equal((await _industryLimitsForScaleIn(item, legs, { addFraction: 0.5 }, ctx())).addFraction, 0.5, 'under the cap: as asked')
    // $1,000 held of a $10,000 book: room $2,333 → at most +233% of a $1,000 holding.
    const big = await _industryLimitsForScaleIn(item, legs, { addFraction: 5 }, ctx())
    assert.ok(Math.abs(big.addFraction - 7 / 3) < 1e-3)
    const full = await _industryLimitsForScaleIn(item, legs, { addFraction: 1 }, ctx({}, [{ asset: 'NVDA', status: 'long', quantity: 340 }]))
    assert.equal(full.reason, 'industry_cap')
})

test('an edit-mode add, by weight: the cap trims', () => {
    const by = { NVDA: ind('semis'), AMD: ind('semis'), MSFT: ind('sw') }
    assert.equal(limitAddByRatio({ asset: 'NVDA', allocationRatio: 0.2 }, [{ asset: 'MSFT', allocationRatio: 0.8 }], by).allocationRatio, 0.2)
    // The book with AMD: 0.3 + 0.4 + 0.3 = 1.0; semis may hold a third → AMD gets 0.333 − 0.3.
    const cut = limitAddByRatio({ asset: 'AMD', allocationRatio: 0.3 }, [{ asset: 'NVDA', allocationRatio: 0.3 }, { asset: 'MSFT', allocationRatio: 0.4 }], by)
    assert.ok(Math.abs(cut.allocationRatio - (1 / 3 - 0.3)) < 1e-9)
    assert.equal(limitAddByRatio({ asset: 'AMD', allocationRatio: 0.3 }, [{ asset: 'NVDA', allocationRatio: 0.5 }], by).reason, 'industry_cap')
})

test('expired verdicts are left out of the gate', async () => {
    const m = memDb()
    _setAssessmentIO({ db: async () => m.db })
    await m.db.collection('industry_assessment').insertOne({ id: 'a', subject: { kind: 'industry', code: '9' }, verdict: 'avoid', expires_at: '2020-01-01T00:00:00Z' })
    await m.db.collection('industry_assessment').insertOne({ id: 'b', subject: { kind: 'industry', code: '8' }, verdict: 'avoid', expires_at: '2099-01-01T00:00:00Z' })
    const v = await industryAssessmentService.verdictsForCodes(['9', '8'])
    assert.equal(v.has('9'), false)
    assert.equal(v.get('8').verdict, 'avoid')
})
