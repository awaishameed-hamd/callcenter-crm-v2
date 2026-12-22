// Weekends and holidays from Working Days are never added or edited in someone's attendance (user, 2026-12-23), on the
// LOCAL test database only. Run after `npx nest build`: node test/attendance-offday.check.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
require('reflect-metadata')
process.env.DATABASE_URL ??= 'postgresql://crm:crmtest@localhost:5433/callcenter_v2?schema=public'
if (!process.env.DATABASE_URL.includes('localhost')) throw new Error('Local test database only.')
const { PrismaClient } = require('@prisma/client')
const { AttendanceService } = require('../dist/modules/attendance/attendance.service.js')
const { addDays, todayIn } = require('../dist/common/utils/time.js')

const db = new PrismaClient(), att = new AttendanceService(db)
let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + JSON.stringify(extra)}`) }
const refused = async (p, word) => { try { await p; return false } catch (e) { return String(e.message).includes(word) } }

const admin = await db.user.findFirst({ where: { role: 'ADMIN' } })
const MARK = 'E2EOFF'
const clean = async () => {
  const ids = (await db.user.findMany({ where: { userCode: { startsWith: MARK } }, select: { id: true } })).map(u => u.id)
  await db.attendance.deleteMany({ where: { userId: { in: ids } } })
  await db.user.deleteMany({ where: { id: { in: ids } } })
}
await clean()
const today = todayIn('Asia/Karachi')
const rows = new Map((await db.workingDay.findMany()).map(w => [w.date.toISOString().slice(0, 10), w]))
const dow = d => new Date(`${d}T00:00:00Z`).getUTCDay()
// The newest plain weekend and plain working day in the last week (no Working Days row changing them)
let weekend = null, work = null, spare = null
for (let d = addDays(today, -1), i = 0; i < 7; d = addDays(d, -1), i++) {
  if (rows.has(d)) continue
  if ([0, 6].includes(dow(d))) weekend ??= d; else if (!work) work = d; else spare ??= d
}
// A holiday for everyone on a spare working day, removed again at the end
const holidayRow = spare ? await db.workingDay.create({ data: { date: new Date(spare), dayType: 'HOLIDAY', holidayFor: [], leaveReason: 'E2E holiday' } }) : null
const added = []

try {
  const a = await db.user.create({ data: { userCode: `${MARK}1`, displayName: 'E2E off', password: 'x', role: 'AGENT', isActive: true, attendanceApplicable: true } })
  if (weekend) check('weekend: adding attendance refused', await refused(att.createAttendance(a.id, weekend, { status: 'PRESENT', loginTime: '10:00' }, admin), 'weekend'))
  else console.log('SKIP no plain weekend in the last week')
  if (work) {
    await att.createAttendance(a.id, work, { status: 'PRESENT', loginTime: '10:00' }, admin)
    const row = await db.attendance.findFirst({ where: { userId: a.id, date: new Date(work) } })
    check('working day: added', !!row)
    added.push(work)
  } else console.log('SKIP no plain working day in the last week')
  if (holidayRow) {
    const h = await db.attendance.create({ data: { userId: a.id, date: holidayRow.date, status: 'PRESENT', approvalStatus: 'approved' } })
    check('holiday: editing refused', await refused(att.updateAttendance(h.id, { status: 'ABSENT' }, admin), 'holiday'))
  } else console.log('SKIP no holiday in Working Days')
  if (weekend) {
    const w = await db.attendance.create({ data: { userId: a.id, date: new Date(weekend), status: 'PRESENT', approvalStatus: 'approved' } })
    check('weekend: editing a record refused', await refused(att.updateAttendance(w.id, { loginTime: '11:00' }, admin), 'weekend'))
  }
} catch (e) { fail++; console.log('FAIL crashed', e.message) } finally {
  await clean()
  if (holidayRow) await db.workingDay.delete({ where: { id: holidayRow.id } })
  await db.$disconnect()
}
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
