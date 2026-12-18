// Whole-number targets that still add up to the month's. No database. Run after `npx nest build`: node test/performance.check.mjs
import assert from 'assert'
import { createRequire } from 'module'
const { performance } = createRequire(import.meta.url)('../dist/modules/performance/performance-calc.js')

const weekdays = (month, n) => Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`).filter(d => ![0, 6].includes(new Date(d).getUTCDay()))
const plan = target => month => ({ target, rate: 10, dates: weekdays(month, month === '2026-11' ? 30 : 31) })
for (const target of [110, 140, 7]) for (const today of ['2026-12-01', '2026-12-18', '2026-12-31']) {
  const r = performance({ today, share: 0.37, plan: plan(target), sales: new Map() })
  const month = r.periods.find(p => p.key === 'month')
  assert.equal(month.target, target)
  assert.equal(r.weeks.reduce((t, w) => t + w.target, 0), target)
  for (const p of [...r.periods, ...r.weeks]) for (const k of ['target', 'expected']) assert(Number.isInteger(p[k]), `${target} ${today} ${p.key} ${k} ${p[k]}`)
  assert(r.days.every(d => Number.isInteger(d.goal) && Number.isInteger(d.target ?? 0)))
}
const r = performance({ today: '2026-12-18', share: 1, plan: plan(140), sales: new Map() })
console.log('140:', r.periods.map(p => `${p.key} ${p.target}`).join(', '), '| days', [...new Set(r.days.map(d => d.target).filter(Boolean))].join(' or '), '| weeks', r.weeks.map(w => w.target).join(' '))
const s = performance({ today: '2026-12-18', share: 1, plan: plan(110), sales: new Map() })
console.log('110:', s.periods.map(p => `${p.key} ${p.target}`).join(', '), '| days', [...new Set(s.days.map(d => d.target).filter(Boolean))].join(' or '), '| weeks', s.weeks.map(w => w.target).join(' '))
console.log('PASS')
