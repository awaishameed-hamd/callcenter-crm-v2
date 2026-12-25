// Checks the payroll arithmetic (src/modules/payroll/payroll-calc.ts) against hand-worked cases,
// including the Excel payroll it replaces. No database. Run after `npx nest build`: node test/payroll-calc.check.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { computeLine, periodOf, lateDock, DEFAULT_SETTINGS } = require('../dist/modules/payroll/payroll-calc.js')

let pass = 0, fail = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  ok ? pass++ : fail++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`)
}
const S = (over = {}) => ({ ...DEFAULT_SETTINGS, ...over, punctuality: { ...DEFAULT_SETTINGS.punctuality, ...over.punctuality }, late: { ...DEFAULT_SETTINGS.late, ...over.late } })
// 22 working days, 1 to 30 Oct 2026 weekdays (as the Excel October sheet)
const working = []
for (let d = 1; d <= 31; d++) { const s = `2026-10-${String(d).padStart(2, '0')}`; const w = new Date(`${s}T00:00:00Z`).getUTCDay(); if (w && w !== 6) working.push(s) }
const staff = (o = {}) => ({ id: 'u1', role: 'AGENT', department: 'Auto', basic: 66000, punctuality: 5000, travelling: 0, other: 0, attendance: true, joined: null, left: null, ...o })
const days = (map) => new Map(working.map(d => [d, { status: 'PRESENT', minutes: 0 }]).concat(Object.entries(map)))
const line = (o = {}) => computeLine({ staff: staff(o.staff), workingDates: working, days: o.days ?? days({}), today: '2026-12-31', settings: S(o.settings), items: o.items ?? [], entries: o.entries ?? {}, override: o.override })

check('22 working days in Oct 2026', working.length, 22)
check('cycle 1st = calendar month', periodOf('2026-12', 1), { from: '2026-12-01', to: '2026-12-31' })
check('cycle 10th = 10 Nov to 9 Dec', periodOf('2026-12', 10), { from: '2026-11-10', to: '2026-12-09' })
check('cycle 25th over a year end', periodOf('2027-01', 25), { from: '2026-12-25', to: '2027-01-24' })

// Excel: full attendance gets basic + 5000 punctuality
let l = line()
check('full month: basic, punctuality, net', [l.basicForMonth, l.punctuality, l.net], [66000, 5000, 71000])
// Excel row 48: 65000 basic, 14 of 22 days -> 41363.64, no punctuality, payable 41364
const absent8 = Object.fromEntries(working.slice(0, 8).map(d => [d, { status: 'ABSENT', minutes: null }]))
l = line({ staff: { basic: 65000 }, days: days(absent8) })
check('14 of 22 days (Excel row 48)', [l.paidDays, l.basicForMonth, l.punctuality, l.net], [14, 41364, 0, 41364])
check('no punctuality in the profile, none paid', line({ staff: { punctuality: null } }).punctuality, 0)
check('one absent loses punctuality', line({ days: days({ [working[0]]: { status: 'ABSENT', minutes: null } }) }).punctuality, 0)
check('profile punctuality wins', line({ staff: { role: 'MANAGER', punctuality: 3000 } }).punctuality, 3000)

// Paid leave quota, plus extra for one person
const leave3 = Object.fromEntries(working.slice(0, 3).map(d => [d, { status: 'LEAVE', minutes: null }]))
l = line({ days: days(leave3), settings: { paidLeavesPerMonth: 2 } })
check('2 paid leaves of 3 taken', [l.paidLeave, l.paidDays, l.basicForMonth], [2, 21, 63000])
l = line({ days: days(leave3), settings: { paidLeavesPerMonth: 2 }, override: { extraPaidLeaves: 1 } })
check('one extra paid leave for this person', [l.paidLeave, l.basicForMonth], [3, 66000])
l = line({ days: days(absent8), settings: { paidLeavesPerMonth: 2, quotaCoversAbsents: true } })
check('quota covers absents when switched on', [l.coveredAbsent, l.paidDays], [2, 16])
check('leave loses punctuality by default', line({ days: days(leave3), settings: { paidLeavesPerMonth: 3 } }).punctuality, 0)
check('paid leave keeps punctuality when set', line({ days: days(leave3), settings: { paidLeavesPerMonth: 3, punctuality: { leaveKeepsIt: true } } }).punctuality, 5000)

// Late rules: perDay = 66000 / 22 = 3000; 10 spare minutes
const late = { spareMinutes: 10, shiftHours: 8, every: 0, everyDays: 1, slabs: [
  { from: 11, to: 30, type: 'per_minute', value: 20 },
  { from: 31, to: 60, type: 'per_minute_salary', value: 1 },
  { from: 61, to: 120, type: 'day_fraction', value: 0.5 },
  { from: 121, to: null, type: 'fixed', value: 2500 },
] }
check('within spare minutes: nothing', lateDock(10, 3000, late), 0)
check('25 min at PKR 20 per minute after 10 spare', lateDock(25, 3000, late), 300)
check('40 min at salary rate (3000/480 x 30)', lateDock(40, 3000, late), 187.5)
check('90 min: half a day', lateDock(90, 3000, late), 1500)
check('150 min: fixed 2500', lateDock(150, 3000, late), 2500)
const lates = { [working[0]]: { status: 'LATE', minutes: 25 }, [working[1]]: { status: 'LATE', minutes: 90 }, [working[2]]: { status: 'PRESENT', minutes: 5 } }
l = line({ days: days(lates), settings: { late } })
check('late days, minutes and dock', [l.lateDays, l.lateMinutes, l.lateDock, l.net], [2, 115, 1800, 71000 - 1800])
l = line({ days: days(lates), settings: { late: { ...late, every: 2, everyDays: 1 } } })
check('every 2 late days cut 1 day', l.lateDock, 1800 + 3000)
check('lates cost punctuality past the limit', line({ days: days(lates), settings: { late, punctuality: { maxLateDays: 1 } } }).punctuality, 0)

// Columns: entered, fixed, percent of basic, percent of gross; and who they apply to
const items = [
  { id: 'bonus', kind: 'earning', method: 'manual', amount: 0, roles: [], departments: [] },
  { id: 'eobi', kind: 'deduction', method: 'fixed', amount: 370, roles: [], departments: [] },
  { id: 'pf', kind: 'deduction', method: 'percent_basic', amount: 5, roles: ['MANAGER'], departments: [] },
  { id: 'tax', kind: 'deduction', method: 'percent_gross', amount: 1, roles: [], departments: ['Auto'] },
]
l = line({ items, entries: { bonus: 4000 } })
check('bonus, EOBI, 1% of gross, PF skipped for agents', l.items, { bonus: 4000, eobi: 370, tax: 750 })
check('gross and net with columns', [l.gross, l.deductions, l.net], [75000, 1120, 73880])
check('no salary: fixed columns skipped, flagged', [line({ staff: { basic: 0 }, items }).items.eobi, line({ staff: { basic: 0 } }).salaryMissing], [0, true])

// Joined mid-month: days before joining are unpaid and cost punctuality
l = line({ staff: { joined: working[11] } })
check('joined on the 12th working day', [l.notEmployed, l.paidDays, l.basicForMonth, l.punctuality], [11, 11, 33000, 0])
// No attendance kept: every working day paid
check('attendance not applicable: full basic', line({ staff: { attendance: false }, days: new Map() }).basicForMonth, 66000)
{
  // Two days set as unpaid: off the basic at 3000 a day, never covered by the paid leaves; the same rules as anyone's unpaid leave
  const off = (o) => line({ staff: { attendance: false }, days: new Map(), override: { unpaidDays: 2 }, ...o }), quota = { paidLeavesPerMonth: 5, quotaCoversAbsents: true }
  l = off({ settings: quota })
  check('no attendance, 2 unpaid days: cut from basic, shown as unpaid leave', [l.present, l.leave - l.paidLeave, l.paidDays, l.basicForMonth, l.punctuality, l.net, l.unpaidDays], [20, 2, 20, 60000, 0, 60000, 2])
  check('unpaid days capped at the month', off({ override: { unpaidDays: 31 } }).net, 0)
  l = line({ override: { unpaidDays: 2 } })
  check('unpaid days do nothing for staff with attendance', [l.basicForMonth, 'unpaidDays' in l], [66000, false])
}
// Built-in columns switched off in Settings are not paid or cut
check('travelling off by default: not paid', line({ staff: { travelling: 3000 } }).gross, 71000)
check('travelling on: paid', line({ staff: { travelling: 3000 }, settings: { columns: { ...DEFAULT_SETTINGS.columns, travelling: 'on' } } }).gross, 74000)
check('late coming off: nothing cut', line({ days: days({ [working[0]]: { status: 'LATE', minutes: 90 } }), settings: { late: { slabs: [{ from: 16, to: null, type: 'fixed', value: 500 }] }, columns: { ...DEFAULT_SETTINGS.columns, lateDock: 'off' } } }).lateDock, 0)

// Free late days: the first 2 late days of the month cost nothing
{
  const late = days({ [working[0]]: { status: 'LATE', minutes: 40 }, [working[1]]: { status: 'LATE', minutes: 40 }, [working[2]]: { status: 'LATE', minutes: 40 } })
  const rules = { slabs: [{ from: 16, to: null, type: 'fixed', value: 500 }] }
  check('no free days: 3 late days cut 1500', line({ days: late, settings: { late: rules } }).lateDock, 1500)
  check('2 free days: only the 3rd is cut', line({ days: late, settings: { late: { ...rules, freeDays: 2 } } }).lateDock, 500)
}

// Fines & Bonuses entries under Late coming or Travelling add to those columns (only while the column is on)
{
  const base = { staff: staff({ travelling: 1000 }), workingDates: working, days: days({}), today: '2026-12-31', items: [], entries: {} }
  const on = S({ columns: { ...DEFAULT_SETTINGS.columns, travelling: 'on' } })
  check('late coming entry adds to the late cut', computeLine({ ...base, settings: S(), extra: { lateDock: 300 } }).lateDock, 300)
  check('travelling entry adds to travelling', computeLine({ ...base, settings: on, extra: { travelling: 500 } }).travelling, 1500)
  check('travelling off: entry not paid either', computeLine({ ...base, settings: S(), extra: { travelling: 500 } }).travelling, 0)
}

// Days still to come are paid
check('upcoming days count as paid', computeLine({ staff: staff(), workingDates: working, days: new Map(), today: '2026-09-30', settings: S(), items: [], entries: {} }).paidDays, 22)

// Built-in salary columns set up like any column (user, 2026-12-14)
{
  const on = { columns: { ...DEFAULT_SETTINGS.columns, travelling: 'on' } }
  const tr = (rules, o = {}) => line({ staff: { travelling: 3000, ...o }, settings: { ...on, rules } }).travelling
  check('travelling from profile by default', tr(undefined), 3000)
  check('travelling fixed 2000', tr({ travelling: { method: 'fixed', amount: 2000, roles: [], departments: [], accountId: null } }), 2000)
  check('travelling 10% of basic', tr({ travelling: { method: 'percent_basic', amount: 10, roles: [], departments: [], accountId: null } }), 6600)
  check('travelling only for managers: agent gets none', tr({ travelling: { method: 'source', amount: null, roles: ['MANAGER'], departments: [], accountId: null } }), 0)
  check('travelling entered each month: profile ignored', tr({ travelling: { method: 'manual', amount: null, roles: [], departments: [], accountId: null } }), 0)
  const lates = Object.fromEntries(working.slice(0, 2).map(d => [d, { status: 'PRESENT', minutes: 40 }]))
  const late = { slabs: [{ from: 16, to: null, type: 'fixed', value: 500 }] }
  check('late coming by the rules', line({ days: days(lates), settings: { late } }).lateDock, 1000)
  check('late coming for one campaign only', line({ days: days(lates), settings: { late, rules: { lateDock: { method: 'source', amount: null, roles: [], departments: ['Other'], accountId: null } } } }).lateDock, 0)
}

// Half days (user, 2026-12-17): half a day of basic cut, never also late, can be spared; punctuality kept unless the rule says
{
  const half = days({ [working[0]]: { status: 'PRESENT', minutes: 240, half: true }, [working[1]]: { status: 'PRESENT', minutes: 0, half: true } })
  const late = { slabs: [{ from: 16, to: null, type: 'fixed', value: 500 }] }
  l = line({ days: half, settings: { late } })
  check('2 half days cut one day, no late charge', [l.halfDays, l.paidDays, l.basicForMonth, l.lateDays, l.lateDock], [2, 21, 63000, 0, 0])
  check('half days keep punctuality by default', l.punctuality, 5000)
  check('half days cost punctuality when the rule says', line({ days: half, settings: { punctuality: { halfDayKeepsIt: false } } }).punctuality, 0)
  l = line({ days: half, override: { spareHalfDays: 1 } })
  check('one half day spared', [l.sparedHalfDays, l.paidDays, l.basicForMonth], [1, 21.5, 64500])
  check('spare capped at the half days taken', line({ days: half, override: { spareHalfDays: 5 } }).basicForMonth, 66000)
  check('spared half days do not cost punctuality', line({ days: half, override: { spareHalfDays: 2 }, settings: { punctuality: { halfDayKeepsIt: false } } }).punctuality, 5000)
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
