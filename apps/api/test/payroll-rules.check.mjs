// Checks the automatic bonus and deduction rules (src/modules/payroll/payroll-rules.ts) against the user's own
// examples. No database. Run after `npx nest build`: node test/payroll-rules.check.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { ruleHits, blocks } = require('../dist/modules/payroll/payroll-rules.js')

let pass = 0, fail = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  ok ? pass++ : fail++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`)
}
// November 2026: 21 weekdays
const working = []
for (let d = 1; d <= 30; d++) { const s = `2026-11-${String(d).padStart(2, '0')}`; const w = new Date(`${s}T00:00:00Z`).getUTCDay(); if (w && w !== 6) working.push(s) }
// n sales spread over the working days, CPL only
const spread = (n) => { const m = new Map(); working.forEach((d, i) => { const k = Math.floor(n * (i + 1) / working.length) - Math.floor(n * i / working.length); if (k) m.set(d, { cpl: k, cpa: 0 }) }); return m }
const person = (o = {}) => ({ agentType: 'Verifier', basic: 120000, target: 120, rate: 10, from: '2026-11-01', to: '2026-11-30', today: '2026-12-05', working, joined: null, left: null, sales: spread(99), ...o })
const rule = (o) => ({ id: 'r', name: 'R', itemId: 'i', agentTypes: [], period: 'month', days: null, min: null, max: null, amount: null, per: 'fixed', ...o })
const amt = (rules, p) => ruleHits(rules, person(p)).map(h => h.amount)

// The user's examples
const hit = rule({ measure: 'target_pct', min: 100, amount: 5000 })
const eighty = rule({ measure: 'target_pct', min: 80, max: 100, amount: 3000 })
check('target hit pays 5,000', amt([hit], { sales: spread(120) }), [5000])
check('99 of 120 misses the target', amt([hit], {}), [])
check('80% band: 99 of 120 (82.5%) pays 3,000', amt([eighty], {}), [3000])
check('80% band stops at 100%', amt([eighty], { sales: spread(120) }), [])
check('over target by 40 or more: 1,000 a sale over', amt([rule({ measure: 'over_target', min: 40, amount: 1000, per: 'per_sale' })], { sales: spread(165) }), [45000])
check('over target by 39 pays nothing', amt([rule({ measure: 'over_target', min: 40, amount: 1000, per: 'per_sale' })], { sales: spread(159) }), [])
check('short of target: 120 target, 120,000 basic, 99 counted = 21,000', amt([rule({ measure: 'short_target', per: 'basic_rate' })], {}), [21000])
check('no shortfall at target', amt([rule({ measure: 'short_target', per: 'basic_rate' })], { sales: spread(120) }), [])
const daily = rule({ period: 'day', measure: 'sales', min: 15, amount: 10000, agentTypes: ['Verifier'] })
check('15 sales in a day pays 10,000 each such day', amt([daily], { sales: new Map([['2026-11-02', { cpl: 15, cpa: 0 }], ['2026-11-03', { cpl: 14, cpa: 0 }], ['2026-11-04', { cpl: 10, cpa: 1 }], ['2026-11-05', { cpl: 20, cpa: 0 }]]) }), [20000])
check('daily rule is for verifiers only', amt([daily], { agentType: 'Fronter', sales: new Map([['2026-11-02', { cpl: 15, cpa: 0 }]]) }), [])
check('a CPA sale counts 10 points toward the target', amt([hit], { sales: new Map([['2026-11-02', { cpl: 110, cpa: 1 }]]) }), [5000])
check('no target set: target rules skip', amt([hit, rule({ measure: 'short_target', per: 'basic_rate' })], { target: null }), [])
check('a month still running counts nothing', amt([hit], { sales: spread(130), today: '2026-11-20' }), [])
check('past days count while the month runs', amt([daily], { today: '2026-11-04', sales: new Map([['2026-11-02', { cpl: 15, cpa: 0 }], ['2026-11-05', { cpl: 20, cpa: 0 }]]) }), [10000])
check('joined mid month: the target shrinks with the days employed', amt([rule({ measure: 'short_target', per: 'basic_rate' })], { joined: '2026-11-16', sales: spread(0) }).length, 1)
// Days whose target was set by hand: 5 days of leave out of 21 leave 16/21 of 120 to reach; 10 for those 5 days adds 10
const five = (v) => new Map(working.slice(0, 5).map(d => [d, v]))
const short = rule({ measure: 'short_target', per: 'basic_rate' })
check('leave days take their share off the target', amt([short], { own: five(null), sales: new Map() }), [91000])   // 120 x 16 / 21 = 91.4, 91 short x 1,000
check('chosen days count what was set for them', amt([short], { own: five(2), sales: new Map() }), [101000])
check('nothing expected at all: no target rule', amt([short, hit], { own: new Map(working.map(d => [d, null])), sales: new Map() }), [])
// Blocks
check('15 day blocks', blocks('2026-11-01', '2026-11-30', 'days', 15), [{ from: '2026-11-01', to: '2026-11-15' }, { from: '2026-11-16', to: '2026-11-30' }])
check('7 day blocks: the short last one joins the one before', blocks('2026-11-01', '2026-11-30', 'days', 7).map(b => b.to), ['2026-11-07', '2026-11-14', '2026-11-21', '2026-11-30'])
check('5 day blocks over 31 days', blocks('2026-12-01', '2026-12-31', 'days', 5).length, 6)
check('daily blocks', blocks('2026-11-01', '2026-11-30', 'day', null).length, 30)
// A weekly target: 21 working days, the first block has 5 of them, so 120 x 5 / 21 = 28.6
const weekly = rule({ period: 'days', days: 7, measure: 'target_pct', min: 100, amount: 2000 })
check('weekly target hit in the first week only', amt([weekly], { sales: new Map([['2026-11-02', { cpl: 29, cpa: 0 }]]) }), [2000])
check('note explains the sum', ruleHits([rule({ measure: 'short_target', per: 'basic_rate', name: 'Short' })], person())[0].note, '21 short of target x 1,000')

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
