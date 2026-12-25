// Whole-number targets that still add up to the month's. No database. Run after `npx nest build`: node test/performance.check.mjs
import assert from 'assert'
import { createRequire } from 'module'
const { performance, hourly, ownDays } = createRequire(import.meta.url)('../dist/modules/performance/performance-calc.js')

const weekdays = (month, n) => Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`).filter(d => ![0, 6].includes(new Date(d).getUTCDay()))
const plan = target => month => ({ target, rate: 10, dates: weekdays(month, month === '2026-11' ? 30 : 31) })
for (const target of [110, 140, 7]) for (const today of ['2026-12-01', '2026-12-18', '2026-12-31']) {
  const r = performance({ today, share: 0.37, plan: plan(target), sales: new Map() })
  const month = r.periods.find(p => p.key === 'month')
  assert.equal(month.target, target)
  assert.equal(r.weeks.reduce((t, w) => t + w.target, 0), target)
  for (const p of [...r.periods, ...r.weeks]) for (const k of ['target', 'due', 'pct']) assert(Number.isInteger(p[k]), `${target} ${today} ${p.key} ${k} ${p[k]}`)
  assert(r.days.every(d => Number.isInteger(d.target)))
  // The charts add up the days of the chosen period: they must reach the figure on its card
  for (const p of r.periods) assert.equal(r.days.filter(d => d.at >= p.from && d.at <= p.to).reduce((t, d) => t + d.target, 0), p.target, `${today} ${p.key}`)
}
const r = performance({ today: '2026-12-18', share: 1, plan: plan(140), sales: new Map() })
console.log('140:', r.periods.map(p => `${p.key} ${p.target}`).join(', '), '| days', [...new Set(r.days.map(d => d.target).filter(Boolean))].join(' or '), '| weeks', r.weeks.map(w => w.target).join(' '))
const s = performance({ today: '2026-12-18', share: 1, plan: plan(110), sales: new Map() })
console.log('110:', s.periods.map(p => `${p.key} ${p.target}`).join(', '), '| days', [...new Set(s.days.map(d => d.target).filter(Boolean))].join(' or '), '| weeks', s.weeks.map(w => w.target).join(' '))
// Judged on what is due by now, and not before one full shift is over
const sold = o => new Map(Object.entries(o).map(([d, cpl]) => [d, { submitted: cpl, approved: cpl, pending: 0, rejected: 0, cpl, cpa: 0 }]))
const get = (today, share, o) => Object.fromEntries(performance({ today, share, plan: plan(140), sales: sold(o) }).periods.map(p => [p.key, p]))
const fri = get('2026-12-18', 0.5, { '2026-12-16': 4 }).half
assert.deepEqual([fri.target, fri.due, fri.pct, fri.status, fri.daysBegun, fri.workingDays], [73, 15, 27, 'POOR', 3, 12])
const mon = get('2026-12-14', 0.5, {}).week
assert.deepEqual([mon.target, mon.due, mon.pct, mon.status, mon.daysBegun], [30, 6, 0, 'STARTED', 1])
assert.equal(get('2026-12-14', 0.5, { '2026-12-14': 6 }).week.status, 'EXCELLENT')   // Monday's target already met
assert.deepEqual([get('2026-12-15', 0, { '2026-12-14': 6 }).week.pct, get('2026-12-15', 0, { '2026-12-14': 6 }).week.status], [100, 'GOOD'])
assert.equal(get('2026-12-15', 0, { '2026-12-14': 5 }).week.status, 'MODERATE')
const h = hourly(6, new Map([[0, 2], [-1, 1], [9, 10]]), 3)
assert.deepEqual(h.map(x => x.at), ['6 PM', '7 PM', '8 PM', '9 PM', '10 PM', '11 PM', '12 AM', '1 AM', '2 AM', '3 AM', '4 AM'])
assert.equal(h.reduce((t, x) => t + x.target, 0), 6)
assert.deepEqual(h.filter(x => x.over).map(x => x.at), ['6 PM', '7 PM', '8 PM', '9 PM', '10 PM'])
assert.deepEqual([h[0].achieved, h[1].achieved, h[10].achieved], [1, 2, 10])

// The shift moved to 6 PM to 5 AM: 11 hours, the whole target spread over them, and a sale before it still shown
const { withShift, shiftStart, shiftOn, hourLabel } = createRequire(import.meta.url)('../dist/common/shift.js')
const longer = hourly(22, new Map([[0, 3], [-1, 1]]), 2, { start: 18, hours: 11 })
assert.deepEqual([longer[0].at, longer[1].at, longer.at(-1).at, longer.length, longer.reduce((t, x) => t + x.target, 0)], ['5 PM', '6 PM', '4 AM', 12, 22])
const saved = withShift('{"2026-01-01":"19-4"}', '18-5'), db = (value) => ({ attendanceSetting: { findUnique: async () => value && { value } } })
assert.deepEqual([await shiftOn(db(saved), '2026-12-01'), await shiftOn(db(saved), '2099-01-01'), await shiftOn(db(null), '2026-12-01')], [{ start: 19, hours: 9 }, { start: 18, hours: 11 }, { start: 19, hours: 9 }])
for (const bad of ['8-17', '9-18', '19-10', '19-19', '24-5', 'x', '']) assert.throws(() => withShift(undefined, bad), bad)
for (const ok of ['10-9', '19-4', '0-8', '12-21']) withShift(undefined, ok)
assert.deepEqual([shiftStart('2026-12-19', { start: 18, hours: 11 }).toISOString(), shiftStart('2026-12-31', { start: 1, hours: 8 }).toISOString()], ['2026-12-19T13:00:00.000Z', '2026-12-31T20:00:00.000Z'])
assert.deepEqual([0, 12, 18, 28].map(hourLabel), ['12 AM', '12 PM', '6 PM', '4 AM'])
console.log('PASS')

// Days set by hand (user, 2026-12-25): leave from 7 to 11 December takes its five working days out of the month
{
  const working = d => ![0, 6].includes(new Date(d).getUTCDay())
  const run = (targets, sales = new Map()) => { const r = performance({ today: '2026-12-18', share: 1, plan: plan(140), own: ownDays(targets, working), sales }), month = r.periods.find(p => p.key === 'month'); return { r, month } }
  const share = run({}).r.days.filter(d => d.at >= '2026-12-07' && d.at <= '2026-12-11').reduce((t, d) => t + d.target, 0)
  const off = run({ '2026-12-05/2026-12-11': 0 })
  assert.deepEqual([off.month.target, off.month.workingDays], [140 - share, 18])
  assert.equal(off.r.weeks[1].status, 'OFF')
  assert.equal(off.r.weeks.reduce((t, w) => t + w.target, 0), off.month.target)
  const ten = run({ '2026-12-05/2026-12-11': 10 })
  assert.deepEqual([ten.month.target, ten.month.workingDays, ten.r.weeks[1].target], [140 - share + 10, 23, 10])
  assert.deepEqual([...ownDays({ '2026-11-30/2026-12-03': 2 }, working).values()], [1, 0, 1, 0])   // a small total: a day with 0 of it still counts as worked
  assert(run({ '2026-12-07/2026-12-11': 0 }, new Map([['2026-12-01', { submitted: 60, approved: 60, pending: 0, rejected: 0, cpl: 60, cpa: 0 }]])).month.pct > run({}, new Map([['2026-12-01', { submitted: 60, approved: 60, pending: 0, rejected: 0, cpl: 60, cpa: 0 }]])).month.pct)
}
console.log('days set by hand ok')
