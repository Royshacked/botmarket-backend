// The joined state (services/situation/join.js; docs/design/situation-network-trees.md §3).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { joinText, sectorText, answeredLines } from '../../services/situation/join.js'
import { SECTORS } from '../../services/situation/sectors.js'
import { sanitizeGNewsQuery } from '../../providers/gnews.provider.js'

const it = (text) => ({ text, as_of: '2025-01-06', source: 's', tag: 'fact', value: null })
const state = { as_of: '2025-01-07', sections: { regime: [it('Growth slows')], policy: [it('Tariffs due')], money: [], stories: [], prices: [], calendar: [] } }
const sec = (sector, over = {}) => ({ sector, as_of: '2025-01-07', sections: { backdrop: [it('Growth slows again')], prices: [], news: [], policy: [], calendar: [], ...over } })
const fx = (over) => ({ code: 'G', direction: 'up', bucket: 'small', ...over })
const answered = { question: 'Are tariffs announced?', status: 'resolved', resolved: { option: 'yes', on: '2025-01-02' }, options: [
    { key: 'yes', label: 'Announced', effects: [fx(), fx({ code: 'H', direction: 'down', lasts: 'weeks' })] }, { key: 'no', label: 'No', effects: [fx({ code: 'X' })] }] }

test('joinText: macro, each sector in code order without its backdrop, an unread one said, then the answered questions', () => {
    const t = joinText({ state, sectorStates: [sec('45', { news: [it('Chips short')] }), sec('35')], codes: ['35', '45', '10'], answered: [answered], names: new Map([['G', 'Gold']]) })
    assert.ok(t.indexOf('THE BIG PICTURE') < t.indexOf('SECTOR 10 Energy') && t.indexOf('SECTOR 10 Energy') < t.indexOf('SECTOR 35 Health Care') && t.indexOf('SECTOR 35') < t.indexOf('SECTOR 45'))
    assert.match(t, /SECTOR 10 Energy\n\(not read/)
    assert.match(t, /SECTOR 35 Health Care\n- \(nothing to report\)/)
    assert.match(t, /NEWS:\n- 2025-01-06 \[fact\] Chips short/)
    assert.ok(!t.includes('Growth slows again'))
    assert.match(t, /A1\. Are tariffs announced\? → Announced \(2025-01-02\); still moves Gold up, H down/)
    assert.match(joinText({ state }), /STILL AT WORK[^\n]*\n\(none\)$/)
    assert.match(sectorText('99', null), /^SECTOR 99\n/)
})

test('answeredLines: an effect that ended is not listed, nor the answer that did not happen', () => {
    assert.match(answeredLines([answered], '2025-06-01')[0], /still moves G up$/)
    assert.match(answeredLines([answered], '2027-06-01')[0], /still moves nothing$/)
})

test('every sector has two GNews searches that survive the 200-character query limit', () => {
    for (const s of SECTORS) {
        assert.equal(s.gnews.length, 2, s.name)
        for (const q of s.gnews) { const x = sanitizeGNewsQuery(q); assert.ok(x.length < 200, q); assert.equal((x.match(/"/g) ?? []).length % 2, 0, x) }
    }
})
