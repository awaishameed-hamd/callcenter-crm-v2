// Attendance against payroll on the LOCAL test database, never production (bugs found 2026-12-18): absent and rejected
// days, late flags, and approving a month. Run after `npx nest build`: node test/payroll-attendance.check.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
require('reflect-metadata')
process.env.DATABASE_URL ??= 'postgresql://crm:crmtest@localhost:5433/callcenter_v2?schema=public'
if (!process.env.DATABASE_URL.includes('localhost')) throw new Error('Local test database only.')
const { PrismaClient } = require('@prisma/client')
const { AccountingService } = require('../dist/modules/accounting/accounting.service.js')
const { PayrollService } = require('../dist/modules/payroll/payroll.service.js')
const { AttendanceService } = require('../dist/modules/attendance/attendance.service.js')
const { WorkingDaysService } = require('../dist/modules/working-days/working-days.service.js')
const { addDays, todayIn } = require('../dist/common/utils/time.js')

const db = new PrismaClient()
const payroll = new PayrollService(db, new AccountingService(db), { create: async () => {} }), att = new AttendanceService(db)
let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + JSON.stringify(extra)}`) }

const admin = await db.user.findFirst({ where: { role: 'ADMIN' } })
const MARK = 'E2EATT'
const person = (n, data = {}) => db.user.create({ data: { userCode: `${MARK}${n}`, displayName: `E2E ${n}`, password: 'x', role: 'AGENT', isActive: true, attendanceApplicable: true, basicSalary: 30000, ...data } })
const clean = async () => {
  const ids = (await db.user.findMany({ where: { userCode: { startsWith: MARK } }, select: { id: true } })).map(u => u.id)
  await db.attendance.deleteMany({ where: { userId: { in: ids } } })
  await db.payrollEntry.deleteMany({ where: { userId: { in: ids } } })
  await db.user.deleteMany({ where: { id: { in: ids } } })
}
await clean()

try {
  // My Attendance, the reports and payroll say the same
  const today = todayIn('Asia/Karachi'), month = today.slice(0, 7), [y, m] = month.split('-').map(Number)
  const off = new Set((await db.workingDay.findMany()).map(w => w.date.toISOString().slice(0, 10)))
  const past = []
  for (let d = addDays(today, -1); past.length < 5 && d.startsWith(month); d = addDays(d, -1)) if (!off.has(d) && ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) past.push(d)
  if (past.length < 5) throw new Error('Needs 5 plain working days already passed this month.')
  const a = await person(1)
  const row = (i, data) => db.attendance.create({ data: { userId: a.id, date: new Date(past[i]), isLate: false, approvalStatus: 'approved', ...data } })
  const late = i => ({ loginTime: new Date(`${past[i]}T18:00:00Z`), status: 'LATE', isLate: true, lateMinutes: 30, approvalStatus: 'pending' })
  await row(0, { status: 'ABSENT', approvalStatus: 'pending' })   // the daily job
  const rejected = await row(1, late(1)), toAbsent = await row(2, late(2)), kept = await row(4, late(4))
  await row(3, { status: 'PRESENT', loginTime: new Date(`${past[3]}T18:00:00Z`) })   // on time that day, whatever the login time is now
  await att.approveAttendance(rejected.id, admin, false)
  await att.approveAttendance(kept.id, admin, true)
  await att.updateAttendance(toAbsent.id, { status: 'ABSENT', loginTime: '' }, admin)

  const mine = await att.getMyAttendance(a.id, m, y), day = d => mine.calendar.find(c => c.date === d)
  check('marked absent shows Absent, with nothing to approve', day(past[0]).status === 'absent' && day(past[0]).approval_status === null, day(past[0]))
  check('rejected login shows Absent, Rejected and no login time', day(past[1]).status === 'absent' && day(past[1]).approval_status === 'rejected' && !day(past[1]).is_late && !day(past[1]).login_time, day(past[1]))
  check('late day changed to absent is not late', day(past[2]).status === 'absent' && !day(past[2]).is_late, day(past[2]))
  check('present and late days', day(past[3]).status === 'present' && !!day(past[3]).login_time && day(past[4]).status === 'late', [day(past[3]), day(past[4])])
  if (!off.has(today) && ![0, 6].includes(new Date(`${today}T00:00:00Z`).getUTCDay())) check('today, not marked yet, is not absent', day(today).status === 'upcoming', day(today))
  check('the edit cleared the late flag', (await db.attendance.findUnique({ where: { id: toAbsent.id } })).isLate === false)

  const rep = await att.getReport(m, y, admin, a.id), line = (await payroll.sheet(month)).lines.find(l => l.userId === a.id)
  const n = f => rep.filter(f).length
  check('payroll present = attendance present', line.present === 2 && n(r => ['PRESENT', 'LATE'].includes(r.status)) === 2, { pay: line.present })
  check('payroll late days = attendance late days', line.lateDays === 1 && n(r => r.isLate) === 1 && line.lateList[0].date === past[4], line.lateList)
  check('days add up', line.present + line.upcoming + line.leave + line.absent + line.notEmployed === line.workingDays, line)
  const r = rep.find(x => x.date === past[1])
  check('a rejected login stays on the report, for the Approval page, with no login time', r?.approvalStatus === 'rejected' && r.loginTime === null, r)
  check('its real time fills the edit popup', r.savedLogin === '23:00', r)
  await att.updateAttendance(rejected.id, { status: 'ABSENT', loginTime: '', notes: 'checked' }, admin)
  await att.updateAttendance(rejected.id, { status: 'PRESENT', loginTime: (await att.getReport(m, y, admin, a.id)).find(x => x.date === past[1]).savedLogin }, admin)
  const back = (await att.getReport(m, y, admin, a.id)).find(x => x.date === past[1])
  check('made present again: approved, with the real login time', back.loginTime === '23:00' && back.approvalStatus === 'approved' && ['PRESENT', 'LATE'].includes(back.status), back)
  const wd = await new WorkingDaysService(db, att).getMonth(m, y), login = (await att.getSettings()).login_time
  check('Working Days shows the login time, not when attendance opens', wd.days.find(d => d.date === past[0]).login_time_formatted === login, login)

  // Approving a month: one journal however many clicks, and a held salary's advance is cleared
  const used = new Set((await db.payrollRun.findMany({ select: { month: true } })).map(x => x.month))
  const free = Array.from({ length: 60 }, (_, i) => `${2028 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}`)
  const M = free.find((x, i) => !used.has(x) && !used.has(free[i + 1])), NEXT = free[free.indexOf(M) + 1]
  const b = await person(2, { attendanceApplicable: false })
  const account = await db.account.findFirst({ where: { isPosting: true, isActive: true, accountType: 'asset', NOT: { level3: { in: ['Property, Plant & Equipment', 'Intangible Assets', 'Investment Properties', 'Concession Assets'] } } } })   // not a register-kept account
  const was = await db.payrollItem.findUnique({ where: { id: 'payroll_item_advance' } })
  const advance = await db.payrollItem.update({ where: { id: was.id }, data: { isActive: true, deletedAt: null, accountId: account.id } })   // its own account; restored below
  await db.payrollEntry.create({ data: { month: M, userId: b.id, itemId: advance.id, amount: 5000, createdById: admin.id } })
  await payroll.setOverride(M, b.id, { held: true })
  await payroll.submit(admin, M)
  const before = await db.voucher.count()
  const clicks = await Promise.allSettled([payroll.approve(admin, M), payroll.approve(admin, M)])
  check('two clicks approve once', clicks.filter(c => c.status === 'fulfilled').length === 1 && await db.voucher.count() === before + 1, clicks.map(c => c.reason?.message ?? c.status))
  const run = await db.payrollRun.findUnique({ where: { month: M } })
  const jv = await db.voucher.findUnique({ where: { id: run.voucherId }, include: { lines: true } })
  const sum = k => jv.lines.reduce((t, l) => t + Number(l[k]), 0)
  check('journal balances', Math.abs(sum('debitPkr') - sum('creditPkr')) < 0.01, [sum('debitPkr'), sum('creditPkr')])
  check('a held salary still clears its advance', Math.abs(jv.lines.filter(l => l.accountId === advance.accountId).reduce((t, l) => t + Number(l.creditPkr), 0) - 5000) < 0.01)
  const arrears = await db.payrollEntry.findMany({ where: { month: NEXT, userId: b.id } })
  check("the held pay is next month's arrears", arrears.length === 1 && Number(arrears[0].amount) === 25000, arrears.map(x => Number(x.amount)))
  const sheet = await payroll.undoApproval(admin, M)
  check('undo: draft again, journal and arrears gone', sheet.status === 'draft' && !await db.voucher.findUnique({ where: { id: jv.id } }) && !await db.payrollEntry.count({ where: { month: NEXT, userId: b.id } }))
  await db.payrollRun.deleteMany({ where: { month: { in: [M, NEXT] } } })
  await db.payrollItem.update({ where: { id: was.id }, data: { isActive: was.isActive, deletedAt: was.deletedAt, accountId: was.accountId } })
} finally { await clean() }

console.log(`\n${pass} passed, ${fail} failed`)
await db.$disconnect()
process.exit(fail ? 1 : 0)
