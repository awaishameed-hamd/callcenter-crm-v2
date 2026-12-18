// Which target a month is judged on. No database. Run after building packages/shared: node test/targets.check.mjs
import assert from 'assert'
import { createRequire } from 'module'
const { targetFor, withTarget } = createRequire(import.meta.url)('@crm/shared')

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
console.log('targets ok')
