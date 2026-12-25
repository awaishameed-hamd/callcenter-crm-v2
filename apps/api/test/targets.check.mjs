// Which target a month is judged on. No database. Run after building packages/shared: node test/targets.check.mjs
import assert from 'assert'
import { createRequire } from 'module'
const { targetDays, targetFor, targetMonths, withMonths, withTarget } = createRequire(import.meta.url)('@crm/shared')

const dec = withTarget(null, '2026-12', 50, '2026-12')
assert.equal(targetFor(dec, '2026-10'), 50)                                            // the first target covers earlier months
const jan = withTarget(dec, '2027-01', 90, '2027-01')
assert.deepEqual(['2026-10', '2026-12', '2027-01', '2027-06'].map(m => targetFor(jan, m)), [50, 50, 90, 90])   // a closed month keeps its own
assert.deepEqual(withTarget(withTarget(dec, '2027-01', 90, '2026-12'), '2026-12', 60, '2026-12'), { '2026-12': 60, '2027-01': 90 })   // a later change already set stays
assert.equal(targetFor(withTarget(withTarget(null, '2027-01', 90, '2026-12'), '2027-01', 100, '2027-01'), '2026-12'), 90)   // a first target chosen for a later month
assert.deepEqual(withTarget(dec, '2027-01', 50, '2026-12'), dec)
assert.deepEqual(withTarget(dec, '2026-12', null, '2026-12'), {})
assert.equal(targetFor(withTarget(jan, '2027-02', null, '2027-02'), '2027-03'), null)
assert.equal(targetFor(null, '2026-12'), null)

// Chosen months, past ones too (user, 2026-12-25): only those change
const months = (t, ...m) => m.map(x => targetFor(t, x))
assert.deepEqual(withMonths(jan, '2026-11', '2026-11', 20, '2027-01'), { '2026-10': 50, '2026-11': 20, '2026-12': 50, '2027-01': 90 })
assert.deepEqual(months(withMonths(jan, '2026-11', '2026-11', 20, '2027-01'), '2026-09', '2026-11', '2026-12', '2027-03'), [50, 20, 50, 90])
assert.deepEqual(months(withMonths(jan, '2026-12', null, 70, '2027-01'), '2026-11', '2026-12', '2027-01', '2027-06'), [50, 70, 70, 70])   // onward
assert.deepEqual(months(withMonths(jan, null, '2026-11', 30, '2027-01'), '2026-01', '2026-11', '2026-12', '2027-01'), [30, 30, 50, 90])   // from the start
assert.deepEqual(withMonths(jan, null, null, 60, '2027-01'), { '2027-01': 60 })
assert.deepEqual(months(withMonths(null, '2026-11', '2026-11', 40, '2026-12'), '2026-10', '2026-11', '2026-12'), [null, 40, null])
assert.deepEqual(withMonths(withMonths(jan, '2026-11', '2026-11', 20, '2027-01'), '2026-11', '2026-11', 50, '2027-01'), { '2026-10': 50, '2027-01': 90 })   // put back
// Days set by hand live in the same list and no month change touches them
const leave = { ...jan, '2026-12-05/2026-12-12': 0 }
assert.deepEqual(months(leave, '2026-10', '2026-12', '2027-01'), [50, 50, 90])
assert.deepEqual(targetMonths(leave), ['2026-12', '2027-01'])
assert.deepEqual(targetDays(leave), [{ key: '2026-12-05/2026-12-12', from: '2026-12-05', to: '2026-12-12', cpl: 0 }])
for (const t of [withTarget(leave, '2027-02', 95, '2027-01'), withMonths(leave, '2026-12', '2026-12', null, '2027-01'), withMonths(leave, null, null, null, '2027-01')]) assert.equal(targetDays(t).length, 1)
assert.deepEqual(withTarget({ '2026-12-05/2026-12-12': 0 }, '2027-01', 60, '2026-12'), { '2026-12': 60, '2026-12-05/2026-12-12': 0 })   // still the first target
console.log('targets ok')
