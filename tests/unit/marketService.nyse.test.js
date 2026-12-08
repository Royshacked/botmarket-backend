import { test } from 'node:test'
import assert from 'node:assert/strict'

import { nyseHoliday } from '../../services/market.service.js'

// The NYSE's full holidays by rule (2026-12-08, read by Today's list), checked against the exchange's published 2026–27
// calendars and the observance rules.
test('nyseHoliday: the published 2026 and 2027 holidays, observed days included', () => {
    const days = ['2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
        '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24']
    for (const d of days) assert.ok(nyseHoliday(d), d)
    assert.equal(nyseHoliday('2026-11-26'), 'Thanksgiving Day')
    assert.equal(nyseHoliday('2025-04-18'), 'Good Friday')
})

test('nyseHoliday: not a holiday — a trading day, a weekend, the day after Thanksgiving, New Year on a Saturday (not kept)', () => {
    for (const d of ['2026-12-08', '2026-11-27', '2026-07-06', '2026-12-26', '2021-12-31', '2022-12-30', 'nonsense']) assert.equal(nyseHoliday(d), null, d)
    assert.equal(nyseHoliday('2023-01-02'), 'New Year’s Day', 'Jan 1 on a Sunday: the Monday')
})
