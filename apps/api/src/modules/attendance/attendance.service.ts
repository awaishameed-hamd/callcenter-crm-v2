import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { AttendanceStatus, DayType, Role } from '@prisma/client'
import { ManagerType, byStaffOrder, fullName } from '@crm/shared'
import { UpdateAttendanceDto } from './dto/update-attendance.dto'
import { Actor, attendanceRoles as policyAttendanceRoles, leaveRoles as policyLeaveRoles, assertCanManage } from '../../common/utils/staff-policy'
import { dayTypeFor, partialHoliday } from '../../common/day-type'
import { PKT_TZ, addDays, dateOnly, fmtDateOnly, todayIn } from '../../common/utils/time'
import { fail } from '../../common/utils/validate'
import { SHIFT_KEY, withShift } from '../../common/shift'

/** Who may add or edit attendance, and how many days back (Daily Attendance › Attendance Time, admin). 0 = cannot. */
export const EDIT_ROLES = ['ADMIN', 'DIRECTOR', 'HR_MANAGER', 'MANAGER'] as const
const DEFAULT_EDIT_DAYS: Record<string, number> = { ADMIN: 30, DIRECTOR: 30, HR_MANAGER: 7, MANAGER: 7 }
/** Which days the Working Days page may change: this many days back and ahead of today (Pakistan date).
 *  Set on Manage Working Days › Editing Window (admin); the default keeps the old rule (yesterday onwards). */
const DEFAULT_WORKING_DAYS_EDIT = { past: 1, future: 365 }
/** Per role since 2026-12-14 (user): who may change working days (null = cannot), and how far back and ahead.
 *  The page is for the HR desk: admin, director and the HR manager. A saved single window applies to all three. */
export const WORKING_DAYS_ROLES = ['ADMIN', 'DIRECTOR', 'HR_MANAGER'] as const
type DaysWindow = { past: number; future: number } | null
export function workingDaysRules(raw: string | undefined): Record<string, DaysWindow> {
  let w: any = {}
  try { w = JSON.parse(raw ?? '{}') ?? {} } catch { /* defaults */ }
  const pick = (n: unknown, d: number) => (Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 365 ? (n as number) : d)
  const one = (x: any): DaysWindow => (x === null ? null : { past: pick(x?.past, DEFAULT_WORKING_DAYS_EDIT.past), future: pick(x?.future, DEFAULT_WORKING_DAYS_EDIT.future) })
  const single = 'past' in w || 'future' in w
  return Object.fromEntries(WORKING_DAYS_ROLES.map(r => [r, single ? one(w) : r in w ? one(w[r]) : { ...DEFAULT_WORKING_DAYS_EDIT }]))
}
/** The dates this person may change on the Working Days page, or null when their role cannot. */
export function workingDaysWindow(raw: string | undefined, role: string, managerType?: string | null): { from: string; to: string } | null {
  const w = workingDaysRules(raw)[role === Role.MANAGER && managerType === ManagerType.HR ? 'HR_MANAGER' : role]
  if (!w) return null
  const today = todayIn(PKT_TZ)
  return { from: addDays(today, -w.past), to: addDays(today, w.future) }
}

export function editDaysOf(raw: string | undefined, role: string, managerType?: string | null): number {
  let map = DEFAULT_EDIT_DAYS
  try { if (raw) map = { ...DEFAULT_EDIT_DAYS, ...JSON.parse(raw) } } catch { /* bad value: defaults */ }
  return map[role === Role.MANAGER && managerType === ManagerType.HR ? 'HR_MANAGER' : role] ?? 0
}

/** A logged-in day the HR desk has not approved yet: shown as Pending and counted nowhere (reports, daily, payroll)
 *  until it is approved (user, 2026-12-13). Auto-marked absents never go through approval, so they stay Absent. */
const cameIn = (status: string) => status === AttendanceStatus.PRESENT || status === AttendanceStatus.LATE
const clock = (t: Date | null) => t && t.toLocaleTimeString('en-GB', { timeZone: PKT_TZ, hour: '2-digit', minute: '2-digit' })
const awaiting = (a?: { status: string; approvalStatus: string } | null) => !!a && a.approvalStatus === 'pending' && cameIn(a.status)

/** A holiday for everyone or for the person's department shows as Holiday only: no present, late, leave or absent,
 *  whatever was marked (user, 2026-12-14). The mark stays saved, so a holiday taken back shows it again. */
function holidayRow<T extends Record<string, any>>(wd: (Parameters<typeof dayTypeFor>[0] & { leaveReason?: string | null }) | undefined, date: Date, department: string | null, row: T): T {
  if (!wd || dayTypeFor(wd, date.getUTCDay(), department) !== DayType.HOLIDAY) return row
  return { ...row, status: 'HOLIDAY', markedStatus: 'HOLIDAY', loginTime: null, isLate: false, lateMinutes: null, approvalStatus: 'approved', notes: wd.leaveReason ?? row.notes }
}

const attendanceRoles = (a: Actor) => policyAttendanceRoles(a) as Role[]
const leaveRoles      = (a: Actor) => policyLeaveRoles(a) as Role[]
// Accountants never appear on attendance screens (same as the Laravel CRM).
const NOT_ACCOUNTANT = { OR: [{ managerType: null }, { managerType: { not: ManagerType.ACCOUNTANT } }] }

/** Attendance before this day was deleted (user, 2026-12-15: payroll starts with November 2026): nothing before it is shown or re-created. */
export const ATTENDANCE_START = '2026-11-01'

const DAY_NAMES = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']

const INTERNAL_STAFF_ROLES: Role[] = [Role.ADMIN, Role.DIRECTOR, Role.MANAGER, Role.AGENT, Role.IT]

export const DEFAULT_SETTINGS = {
  reporting_time:       '09:00',
  login_time:           '10:00',
  grace_period_minutes: '15',
  cutoff_time:          '18:00',
  auto_mark_on_login:   'true',
  timezone:             'Asia/Karachi',
  edit_days:            JSON.stringify(DEFAULT_EDIT_DAYS),
  working_days_edit:    JSON.stringify(DEFAULT_WORKING_DAYS_EDIT),
}

let settingsCache: Record<string, string> | null = null
let settingsCacheAt = 0

@Injectable()
export class AttendanceService {
  constructor(private prisma: PrismaService) {}

  async getSettings(): Promise<Record<string, string>> {
    const now = Date.now()
    if (settingsCache && now - settingsCacheAt < 5 * 60 * 1000) return settingsCache

    const rows = await this.prisma.attendanceSetting.findMany()
    const map: Record<string, string> = { ...DEFAULT_SETTINGS }
    for (const r of rows) map[r.key] = r.value
    settingsCache   = map
    settingsCacheAt = now
    return map
  }

  async updateSetting(key: string, value: string, label?: string) {
    // Only known settings, with a valid value: a stray key or "login_time: abc" is refused, not stored.
    if (!(key in DEFAULT_SETTINGS) && key !== SHIFT_KEY) fail('That is not a setting that can be changed.')
    if (key === 'reporting_time' || key === 'login_time' || key === 'cutoff_time') {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(value ?? ''))) fail('Enter a time as HH:MM (24 hour).')
    }
    if (key === 'grace_period_minutes') {
      const n = Number(value)
      if (!Number.isInteger(n) || n < 0 || n > 240) fail('Grace minutes must be a whole number from 0 to 240.')
    }
    if (key === 'auto_mark_on_login') value = value === 'true' || value === true as any ? 'true' : 'false'
    if (key === 'edit_days') {
      let parsed: Record<string, unknown> = {}
      try { parsed = JSON.parse(value) } catch { fail('Edit days must be a list of days per role.') }
      value = JSON.stringify(Object.fromEntries(EDIT_ROLES.map(r => {
        const n = Number(parsed[r] ?? 0)
        if (!Number.isInteger(n) || n < 0 || n > 365) fail('Days must be a whole number from 0 to 365.')
        return [r, n]
      })))
    }
    if (key === 'working_days_edit') {
      let p: any = {}
      try { p = JSON.parse(value) ?? {} } catch { fail('Give each role its days back and days ahead.') }
      value = JSON.stringify(Object.fromEntries(WORKING_DAYS_ROLES.map(r => {
        const x = p[r]
        if (x === null || x === undefined) return [r, null]   // that role cannot change working days
        const past = Number(x.past), future = Number(x.future)
        if (![past, future].every(n => Number.isInteger(n) && n >= 0 && n <= 365)) fail('Days must be a whole number from 0 to 365.')
        return [r, { past, future }]
      })))
    }
    if (key === SHIFT_KEY) value = withShift((await this.prisma.attendanceSetting.findUnique({ where: { key } }))?.value, value)
    settingsCache = null

    const result = await this.prisma.attendanceSetting.upsert({
      where:  { key },
      update: { value, ...(label ? { label } : {}) },
      create: { key, value, label: label ?? key },
    })

    if (key === 'login_time') {
      const todayUtc = new Date()
      todayUtc.setUTCHours(0, 0, 0, 0)
      await this.prisma.workingDay.updateMany({
        where: { date: { gte: todayUtc } },
        data:  { reportingTimeOverride: value },
      })
    }

    return result
  }

  private getDateInTimezone(tz: string): { dateStr: string; timeStr: string } {
    const now   = new Date()
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(now)

    const get = (t: string) => parts.find(p => p.type === t)?.value ?? ''
    return {
      dateStr: `${get('year')}-${get('month')}-${get('day')}`,
      timeStr: `${get('hour')}:${get('minute')}`,
    }
  }

  private minutesDiff(time: string, base: string): number {
    const [th, tm] = time.split(':').map(Number)
    const [bh, bm] = base.split(':').map(Number)
    return (th * 60 + tm) - (bh * 60 + bm)
  }

  async getApplicability() {
    const users = await this.prisma.user.findMany({
      where: { role: { in: INTERNAL_STAFF_ROLES }, isActive: true },
      select: { id: true, displayName: true, userCode: true, role: true, managerType: true, agentType: true, fatherName: true, department: true, attendanceApplicable: true },
    })
    users.sort(byStaffOrder)
    const grouped: Record<string, { id: string; displayName: string; userCode: string; role: string; managerType: string | null; agentType: string | null; fatherName: string | null; department: string | null; attendanceApplicable: boolean }[]> = {}
    for (const u of users) {
      if (!grouped[u.role]) grouped[u.role] = []
      grouped[u.role].push(u)
    }
    return grouped
  }

  async setUserApplicability(userId: string, applicable: boolean) {
    return this.prisma.user.update({
      where: { id: userId },
      data:  { attendanceApplicable: applicable },
      select: { id: true, attendanceApplicable: true },
    })
  }

  async setRoleApplicability(role: Role, applicable: boolean) {
    await this.prisma.user.updateMany({
      where: { role, isActive: true },
      data:  { attendanceApplicable: applicable },
    })
    return { role, attendanceApplicable: applicable }
  }

  /**
   * Support staff do not sign in: they are present on each of their working days (their department's
   * holidays and the days before they joined left out) unless HR marks the day otherwise, which a later
   * run never overwrites (user, 2026-12-14). Covers the last 62 days, so someone added with an earlier
   * joining date is filled in for the payroll month still open.
   */
  async markSupportPresent(): Promise<number> {
    const people = await this.prisma.user.findMany({ where: { role: Role.SUPPORT, isActive: true }, select: { id: true, department: true, dateOfJoining: true } })
    if (!people.length) return 0
    const to = todayIn(PKT_TZ), back = addDays(to, -62), from = back < ATTENDANCE_START ? ATTENDANCE_START : back
    const wds = await this.prisma.workingDay.findMany({ where: { date: { gte: dateOnly(from), lte: dateOnly(to) } } })
    const wdMap = new Map(wds.map(w => [fmtDateOnly(w.date)!, w]))
    const data: { userId: string; workingDayId?: string; date: Date; status: AttendanceStatus; isLate: boolean; approvalStatus: string; notes: string }[] = []
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const wd = wdMap.get(d), dow = new Date(`${d}T00:00:00Z`).getUTCDay()
      for (const u of people) {
        const join = fmtDateOnly(u.dateOfJoining)
        if ((join && d < join) || dayTypeFor(wd, dow, u.department) !== DayType.WORKING_DAY) continue
        data.push({ userId: u.id, workingDayId: wd?.id, date: dateOnly(d), status: AttendanceStatus.PRESENT, isLate: false, approvalStatus: 'approved', notes: 'Support staff: present by default' })
      }
    }
    // One row per person per day (unique userId + date): a day already marked, by HR or a run before, stays
    const { count } = await this.prisma.attendance.createMany({ data, skipDuplicates: true })
    return count
  }

  async usersOnApprovedLeave(userIds: string[], date: Date): Promise<Set<string>> {
    if (userIds.length === 0) return new Set()
    const leaves = await this.prisma.leaveApplication.findMany({
      where: {
        applicantId: { in: userIds },
        status:      'approved',
        fromDate:    { lte: date },
        toDate:      { gte: date },
      },
      select: { applicantId: true },
    })
    return new Set(leaves.map(l => l.applicantId))
  }

  async isOnApprovedLeave(userId: string, date: Date): Promise<boolean> {
    const found = await this.prisma.leaveApplication.findFirst({
      where: {
        applicantId: userId,
        status:      'approved',
        fromDate:    { lte: date },
        toDate:      { gte: date },
      },
      select: { id: true },
    })
    return !!found
  }

  async autoMarkOnLogin(userId: string, userRole: Role) {
    if (!INTERNAL_STAFF_ROLES.includes(userRole)) return null

    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { attendanceApplicable: true, department: true } })
    if (!user?.attendanceApplicable) return null

    const settings = await this.getSettings()
    if (settings.auto_mark_on_login !== 'true') return null

    const tz                    = settings.timezone
    const { dateStr, timeStr }  = this.getDateInTimezone(tz)
    const cutoff                = settings.cutoff_time

    if (this.minutesDiff(timeStr, cutoff) > 0) return null

    const today = new Date(dateStr + 'T00:00:00Z')

    const existing = await this.prisma.attendance.findUnique({
      where: { userId_date: { userId, date: today } },
    })
    if (existing) return null
    if (await this.holidayFor(today, user.department)) return null   // a holiday marks nothing, login or not (user, 2026-12-14)

    if (await this.isOnApprovedLeave(userId, today)) {
      await this.prisma.attendance.create({
        data: {
          userId,
          date:           today,
          loginTime:      null,
          status:         AttendanceStatus.LEAVE,
          isLate:         false,
          lateMinutes:    null,
          approvalStatus: 'approved',
          notes:          'Auto-marked from approved leave',
        },
      }).catch(() => null)
      return null
    }

    const workingDay = await this.prisma.workingDay.findUnique({ where: { date: today } })
    const dayOfWeek  = today.getUTCDay()
    const resolvedType = dayTypeFor(workingDay, dayOfWeek, user.department)
    if (resolvedType !== DayType.WORKING_DAY) {
      const satEnabled = settings.saturday_attendance_enabled === 'true'
      const sunEnabled = settings.sunday_attendance_enabled === 'true'
      if (dayOfWeek === 6 && satEnabled) return { isWeekendSkip: true } as const
      if (dayOfWeek === 0 && sunEnabled) return { isWeekendSkip: true } as const
      return null
    }

    const attendanceFrom    = settings.reporting_time
    const officialLoginTime = workingDay?.reportingTimeOverride ?? settings.login_time ?? '10:00'
    const graceMins         = parseInt(settings.grace_period_minutes, 10) || 15

    if (this.minutesDiff(timeStr, attendanceFrom) < 0) return null

    const diffFromLoginTime = this.minutesDiff(timeStr, officialLoginTime)
    const isLate            = diffFromLoginTime > graceMins
    const lateMinutes       = isLate ? diffFromLoginTime - graceMins : null

    const attendance = await this.prisma.attendance.create({
      data: {
        userId,
        workingDayId: workingDay?.id ?? undefined,
        date:         today,
        loginTime:    new Date(),
        status:       isLate ? AttendanceStatus.LATE : AttendanceStatus.PRESENT,
        isLate,
        lateMinutes,
        approvalStatus: 'pending',
      },
    })

    return {
      date:        dateStr,
      loginTime:   timeStr,
      isLate,
      lateMinutes,
      status:      attendance.status,
    }
  }

  async selfCheckin(userId: string, userRole: Role) {
    if (!INTERNAL_STAFF_ROLES.includes(userRole)) return null

    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { attendanceApplicable: true, department: true } })
    if (!user?.attendanceApplicable) return null

    const settings = await this.getSettings()
    const tz                   = settings.timezone
    const { dateStr, timeStr } = this.getDateInTimezone(tz)
    const cutoff               = settings.cutoff_time

    if (this.minutesDiff(timeStr, cutoff) > 0) return null

    const today      = new Date(dateStr + 'T00:00:00Z')
    const dayOfWeek  = today.getUTCDay()

    if (dayOfWeek === 6 && settings.saturday_attendance_enabled !== 'true') return null
    if (dayOfWeek === 0 && settings.sunday_attendance_enabled   !== 'true') return null
    if (await this.holidayFor(today, user.department)) return null   // a holiday marks nothing (user, 2026-12-14)

    const existing = await this.prisma.attendance.findUnique({
      where: { userId_date: { userId, date: today } },
    })
    if (existing) {
      const lt = existing.loginTime
        ? existing.loginTime.toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' })
        : timeStr
      return {
        date:        dateStr,
        loginTime:   lt,
        isLate:      existing.isLate ?? false,
        lateMinutes: existing.lateMinutes,
        status:      existing.status,
      }
    }

    const workingDay = await this.prisma.workingDay.findUnique({ where: { date: today } })

    let officialLoginTime: string
    let graceMins: number

    if (dayOfWeek === 6) {
      officialLoginTime = workingDay?.reportingTimeOverride ?? settings.saturday_login_time ?? settings.login_time ?? '10:00'
      graceMins = parseInt(settings.saturday_grace_period_minutes ?? settings.grace_period_minutes, 10) || 15
    } else if (dayOfWeek === 0) {
      officialLoginTime = workingDay?.reportingTimeOverride ?? settings.sunday_login_time ?? settings.login_time ?? '10:00'
      graceMins = parseInt(settings.sunday_grace_period_minutes ?? settings.grace_period_minutes, 10) || 15
    } else {
      officialLoginTime = workingDay?.reportingTimeOverride ?? settings.login_time ?? '10:00'
      graceMins = parseInt(settings.grace_period_minutes, 10) || 15
    }

    const diffFromLoginTime = this.minutesDiff(timeStr, officialLoginTime)
    const isLate            = diffFromLoginTime > graceMins
    const lateMinutes       = isLate ? diffFromLoginTime - graceMins : null

    const attendance = await this.prisma.attendance.create({
      data: {
        userId,
        workingDayId: workingDay?.id ?? undefined,
        date:         today,
        loginTime:    new Date(),
        status:       isLate ? AttendanceStatus.LATE : AttendanceStatus.PRESENT,
        isLate,
        lateMinutes,
        approvalStatus: 'pending',
      },
    })

    return {
      date:        dateStr,
      loginTime:   timeStr,
      isLate,
      lateMinutes,
      status:      attendance.status,
    }
  }

  async getMyAttendance(userId: string, month: number, year: number) {
    const startDate = new Date(`${year}-${String(month).padStart(2,'0')}-01T00:00:00Z`)
    const endDate   = new Date(year, month, 1)
    if (`${year}-${String(month).padStart(2,'0')}-31` < ATTENDANCE_START)
      return { calendar: [], summary: { present: 0, absent: 0, late: 0, leave: 0, holiday: 0, weekend: 0, working_days: 0, not_joined: 0, pending: 0 }, joining_date: null }

    const records = await this.prisma.attendance.findMany({
      where: { userId, date: { gte: startDate, lt: endDate } },
      orderBy: { date: 'asc' },
    })

    const workingDays = await this.prisma.workingDay.findMany({
      where: { date: { gte: startDate, lt: endDate } },
      orderBy: { date: 'asc' },
    })

    const wdMap  = new Map(workingDays.map(d => [d.date.toISOString().split('T')[0], d]))
    const attMap = new Map(records.map(r => [r.date.toISOString().split('T')[0], r]))

    const daysInMonth = new Date(year, month, 0).getDate()
    const today       = todayIn(PKT_TZ)

    const joinedUser  = await this.prisma.user.findUnique({ where: { id: userId }, select: { dateOfJoining: true, department: true } })
    const joinDateStr = joinedUser?.dateOfJoining
      ? new Date(joinedUser.dateOfJoining).toISOString().split('T')[0]
      : null

    const calendar = []
    const summary  = { present: 0, absent: 0, late: 0, leave: 0, holiday: 0, weekend: 0, working_days: 0, not_joined: 0, pending: 0 }

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr   = `${year}-${String(month).padStart(2,'0')}-${String(d).padStart(2,'0')}`
      const dayOfWeek = new Date(dateStr).getUTCDay()
      const wd        = wdMap.get(dateStr)
      const att       = attMap.get(dateStr)
      const isUpcoming  = dateStr > today || (dateStr === today && !att)   // today is not absent until it is marked
      const isNotJoined = joinDateStr !== null && dateStr < joinDateStr

      const myType    = dayTypeFor(wd, dayOfWeek, joinedUser?.department)
      const isHoliday = myType === DayType.HOLIDAY
      const isWeekend = myType === DayType.WEEKEND

      let status: string
      if (isNotJoined) {
        status = 'not_joined'
      } else if (isHoliday) {
        status = 'holiday'
      } else if (isWeekend) {
        status = 'weekend'
      } else if (isUpcoming) {
        status = 'upcoming'
      } else if (!att || att.status === AttendanceStatus.ABSENT) {
        status = 'absent'
      } else if (awaiting(att)) {
        status = 'pending'
      } else if (att.status === AttendanceStatus.LATE) {
        status = 'late'
      } else if (att.status === AttendanceStatus.LEAVE) {
        status = 'leave'
      } else {
        status = 'present'
      }

      if (status === 'present')      summary.present++
      else if (status === 'absent')  summary.absent++
      else if (status === 'late')  { summary.late++; summary.present++ }
      else if (status === 'leave')   summary.leave++
      else if (status === 'holiday') summary.holiday++
      else if (status === 'weekend') summary.weekend++
      else if (status === 'not_joined') summary.not_joined++
      else if (status === 'pending') summary.pending++

      if (!isNotJoined) {
        if (myType === DayType.WORKING_DAY) summary.working_days++
      }

      calendar.push({
        date:            dateStr,
        day_name:        DAY_NAMES[dayOfWeek],
        status,
        login_time:      att?.loginTime && !isHoliday && cameIn(att.status)   // none on a rejected, absent or leave day (user, 2026-12-18)
          ? new Date(att.loginTime).toLocaleTimeString('en-PK', { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit', hour12: false })
          : null,
        is_late:         status === 'late' || (status === 'pending' && !!att?.isLate),
        late_minutes:    att?.lateMinutes ?? null,
        // An absent the system marked has nothing to approve; one set by the HR desk or rejected does
        approval_status: !att || isHoliday || (att.approvalStatus === 'pending' && !cameIn(att.status)) ? null : att.approvalStatus,
        manually_edited: att?.editedById != null,
      })
    }

    return { calendar, summary, joining_date: joinDateStr }
  }

  /** True when the day is a holiday for everyone or for this department. */
  private async holidayFor(day: Date, department: string | null) {
    const wd = await this.prisma.workingDay.findUnique({ where: { date: day } })
    return !!wd && dayTypeFor(wd, day.getUTCDay(), department) === DayType.HOLIDAY
  }

  /** Pending logins, leaving out days that are a holiday for that person: a holiday shows as Holiday only. */
  private async pendingOffHolidays(where: any) {
    const rows = await this.prisma.attendance.findMany({ where, select: { date: true, user: { select: { department: true } } } })
    const holidays = await this.prisma.workingDay.findMany({ where: { dayType: DayType.HOLIDAY, date: { in: [...new Set(rows.map(r => +r.date))].map(t => new Date(t)) } } })
    return rows.filter(r => dayTypeFor(holidays.find(h => +h.date === +r.date), r.date.getUTCDay(), r.user.department) !== DayType.HOLIDAY).length
  }

  /** Staff the actor may see on attendance screens: their call-center scope, never themselves. */
  private scopeUsers(actor: Actor) {
    return { attendanceApplicable: true, role: { in: attendanceRoles(actor) }, id: { not: actor.id }, ...NOT_ACCOUNTANT }
  }

  async pendingApprovalCount(actor: Actor) {
    const attRoles = attendanceRoles(actor), lvRoles = leaveRoles(actor)
    if (!attRoles.length && !lvRoles.length) return 0
    const now = new Date()
    const startDate = new Date(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01T00:00:00Z`)
    const endDate   = new Date(now.getFullYear(), now.getMonth() + 1, 1)

    const attWhere: any = {
      user:           this.scopeUsers(actor),
      date:           { gte: startDate, lt: endDate },
      approvalStatus: 'pending',
      status:         { in: [AttendanceStatus.PRESENT, AttendanceStatus.LATE] },
    }

    const [attCount, leaveCount] = await Promise.all([
      attRoles.length ? this.pendingOffHolidays(attWhere) : Promise.resolve(0),
      this.prisma.leaveApplication.count({ where: { status: 'pending', applicant: { role: { in: lvRoles }, id: { not: actor.id } } } }),
    ])
    return attCount + leaveCount
  }

  async getReport(month: number | null, year: number | null, actor: Actor, targetUserId?: string, range?: { from: string; to: string }) {
    const where: any = { user: this.scopeUsers(actor) }
    if (range) where.date = { gte: dateOnly(range.from), lte: dateOnly(range.to) }
    else if (month && year) {
      const startDate = new Date(`${year}-${String(month).padStart(2,'0')}-01T00:00:00Z`)
      const endDate   = new Date(year, month, 1)
      where.date = { gte: startDate, lt: endDate }
    }
    const start = dateOnly(ATTENDANCE_START)
    where.date = { ...where.date, gte: where.date?.gte && where.date.gte > start ? where.date.gte : start }
    if ((where.date.lte && where.date.lte < start) || (where.date.lt && where.date.lt <= start)) return []

    if (targetUserId) where.userId = targetUserId

    const records = await this.prisma.attendance.findMany({
      where,
      include: {
        user: { select: { id: true, displayName: true, firstName: true, midName: true, lastName: true, userCode: true, role: true, managerType: true, agentType: true, isActive: true, dateOfJoining: true, department: true } },
      },
      orderBy: [{ date: 'asc' }],
    })
    const holidays = await this.prisma.workingDay.findMany({ where: { dayType: DayType.HOLIDAY, ...(where.date ? { date: where.date } : {}) } })
    const holidayOn = new Map(holidays.map(h => [h.date.toISOString().split('T')[0], h]))

    const rows: any[] = records.map(r => holidayRow(holidayOn.get(r.date.toISOString().split('T')[0]), r.date, r.user.department, {
      id:          r.id,
      userId:      r.userId,
      userName:    fullName(r.user),   // full name on every attendance screen (user, 2026-12-14)
      userCode:    r.user.userCode,
      userRole:    r.user.role,
      userType:    r.user.managerType ?? r.user.agentType ?? null,
      isActive:    r.user.isActive,
      joinDate:    r.user.dateOfJoining ? r.user.dateOfJoining.toISOString().split('T')[0] : null,
      date:        r.date.toISOString().split('T')[0],
      loginTime:   cameIn(r.status) ? clock(r.loginTime) : null,   // none on a rejected, absent or leave day (user, 2026-12-18)
      savedLogin:  cameIn(r.status) ? null : clock(r.loginTime),   // ...but its real time fills the edit popup when it is made present again
      status:      awaiting(r) ? 'PENDING' : r.status,
      markedStatus: r.status,   // what was marked, for the Approval page
      isLate:      cameIn(r.status) && r.isLate,   // absent or leave is never late, whatever an older edit left on it
      halfDay:     r.halfDay,
      lateMinutes: cameIn(r.status) ? r.lateMinutes : null,
      approvalStatus: r.approvalStatus,
      notes:       r.notes,
    }))

    // Holidays have no attendance row: add one per person for each holiday that is theirs (their department,
    // after joining, before leaving), so the report shows a Holiday count and the calendar marks the day
    // By date, then the shared staff order (directors, managers, support, verifiers, fronters; by ID)
    const inOrder = (list: any[]) => list.sort((a, b) => a.date.localeCompare(b.date)
      || byStaffOrder({ role: a.userRole, agentType: a.userRole === 'AGENT' ? a.userType : null, userCode: a.userCode, displayName: a.userName },
                      { role: b.userRole, agentType: b.userRole === 'AGENT' ? b.userType : null, userCode: b.userCode, displayName: b.userName }))
    if (!holidays.length) return inOrder(rows)
    const withRows = new Set(rows.map(r => r.userId))
    const people = (await this.prisma.user.findMany({
      where:  { ...this.scopeUsers(actor), ...(targetUserId ? { id: targetUserId } : {}) },
      select: { id: true, displayName: true, firstName: true, midName: true, lastName: true, userCode: true, role: true, managerType: true, agentType: true, isActive: true, dateOfJoining: true, inactiveSince: true, department: true },
    })).filter(u => u.isActive || withRows.has(u.id))
    const seen = new Set(rows.map(r => `${r.userId}|${r.date}`))
    for (const h of holidays) {
      const date = h.date.toISOString().split('T')[0]
      for (const u of people) {
        const join = u.dateOfJoining ? u.dateOfJoining.toISOString().split('T')[0] : null
        const left = !u.isActive && u.inactiveSince ? u.inactiveSince.toISOString().split('T')[0] : null
        if ((join && date < join) || (left && date > left) || seen.has(`${u.id}|${date}`)) continue
        if (dayTypeFor(h, h.date.getUTCDay(), u.department) !== DayType.HOLIDAY) continue
        rows.push({
          id: `holiday:${u.id}:${date}`, userId: u.id, userName: fullName(u), userCode: u.userCode, userRole: u.role, userType: u.managerType ?? u.agentType ?? null,
          isActive: u.isActive, joinDate: join, date, loginTime: null, status: 'HOLIDAY', isLate: false, lateMinutes: null, approvalStatus: 'approved', notes: h.leaveReason,
        })
      }
    }
    return inOrder(rows)
  }

  async getDailyAttendance(date: string, actor: Actor) {
    const day       = new Date(date + 'T00:00:00Z')
    const nextDay   = new Date(day.getTime() + 24 * 60 * 60 * 1000)
    const dayOfWeek = day.getUTCDay()

    const users = date < ATTENDANCE_START ? [] : await this.prisma.user.findMany({
      where:   { AND: [this.scopeUsers(actor), { role: { not: Role.SUPPORT } }], isActive: true },   // support staff: Attendance Report only (user, 2026-12-14)
      select:  { id: true, displayName: true, firstName: true, midName: true, lastName: true, userCode: true, role: true, managerType: true, agentType: true, department: true },
    })
    users.sort(byStaffOrder)

    const records = await this.prisma.attendance.findMany({
      where: { date: { gte: day, lt: nextDay } },
    })
    const attMap = new Map(records.map(r => [r.userId, r]))

    const workingDay = await this.prisma.workingDay.findUnique({ where: { date: day } })

    // A holiday for some departments only is a working day for the page; those departments show as Holiday
    const resolvedType = partialHoliday(workingDay) ? DayType.WORKING_DAY : dayTypeFor(workingDay, dayOfWeek)

    return {
      date,
      dayName:     DAY_NAMES[dayOfWeek],
      isWorkingDay: resolvedType === DayType.WORKING_DAY,
      dayType:     resolvedType,
      holidayFor:  workingDay?.holidayFor ?? [],
      users: users.map(u => {
        const att = attMap.get(u.id)
        const mine = dayTypeFor(workingDay, dayOfWeek, u.department)
        return {
          userId:      u.id,
          displayName: fullName(u),
          role:        u.role,
          roleType:    u.managerType ?? u.agentType ?? null,
          status:      mine === DayType.HOLIDAY ? 'HOLIDAY' : awaiting(att) ? 'PENDING' : att?.status ?? (mine === DayType.WORKING_DAY ? 'ABSENT' : 'N/A'),
          markedStatus: mine === DayType.HOLIDAY ? null : att?.status ?? null,   // what was marked, for the Approval page
          loginTime:   mine !== DayType.HOLIDAY && att?.loginTime && cameIn(att.status)
            ? new Date(att.loginTime).toLocaleTimeString('en-PK', { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit', hour12: false })
            : null,
          isLate:      mine !== DayType.HOLIDAY && !!att && cameIn(att.status) && !!att.isLate,
          lateMinutes: mine !== DayType.HOLIDAY && att && cameIn(att.status) ? att.lateMinutes : null,
        }
      }),
    }
  }

  private async assertManages(actor: Actor, targetUserId: string) {
    const target = await this.prisma.user.findUnique({ where: { id: targetUserId }, select: { id: true, role: true } })
    if (!target) throw new NotFoundException('Staff member not found')
    assertCanManage(actor, target, policyAttendanceRoles(actor))
  }

  /** Adding or editing a day is allowed only within the days set for the editor's role. */
  private async assertEditWindow(actor: Actor, date: Date | string) {
    const days = editDaysOf((await this.getSettings()).edit_days, actor.role, actor.managerType)
    if (days <= 0) throw new ForbiddenException('Your role cannot edit attendance.')
    const d = typeof date === 'string' ? date.slice(0, 10) : fmtDateOnly(date)!
    if (d < addDays(todayIn(PKT_TZ), -days)) fail(`You can add or edit attendance up to ${days} days back.`)
  }

  /** Weekends and holidays come from Working Days and payroll reads them: attendance on such a day is not added or
   *  edited (user, 2026-12-23). The day is made a working day there first. */
  private async assertWorkingDay(userId: string, date: Date) {
    const [wd, u] = await Promise.all([
      this.prisma.workingDay.findUnique({ where: { date } }),
      this.prisma.user.findUnique({ where: { id: userId }, select: { department: true } }),
    ])
    const t = dayTypeFor(wd, date.getUTCDay(), u?.department)
    if (t !== DayType.WORKING_DAY) throw new BadRequestException(`This day is a ${t === DayType.HOLIDAY ? 'holiday' : 'weekend'} in Working Days. Make it a working day there first, then change the attendance.`)
  }

  async createAttendance(userId: string, date: string, dto: UpdateAttendanceDto, actor: Actor) {
    await this.assertManages(actor, userId)
    await this.assertEditWindow(actor, date)
    await this.assertWorkingDay(userId, dateOnly(date))
    const existing = await this.prisma.attendance.findFirst({ where: { userId, date: new Date(date) } })
    if (existing) return this.updateAttendance(existing.id, dto, actor)

    // A bare row, then the same edit as any other day, so late minutes and half day are worked out in one place
    // (added days used to keep 0 late minutes). The edit approves it as added (user, 2026-12-16).
    const row = await this.prisma.attendance.create({ data: { userId, date: new Date(date), status: AttendanceStatus.ABSENT, editedById: actor.id } })
    return this.updateAttendance(row.id, { status: AttendanceStatus.PRESENT, ...dto }, actor)
  }

  async updateAttendance(id: string, dto: UpdateAttendanceDto, actor: Actor) {
    const att = await this.prisma.attendance.findUnique({ where: { id } })
    if (!att) throw new NotFoundException('Attendance record not found')

    await this.assertManages(actor, att.userId)
    await this.assertEditWindow(actor, att.date)
    await this.assertWorkingDay(att.userId, att.date)

    const data: any = { editedById: actor.id }
    if (dto.status !== undefined)      data.status      = dto.status
    if (dto.isLate !== undefined)      data.isLate      = dto.isLate
    if (dto.lateMinutes !== undefined) data.lateMinutes = dto.lateMinutes
    if (dto.notes !== undefined)       data.notes       = dto.notes
    // Half day only on a day they came in (user, 2026-12-17): marked absent or leave, it goes
    data.halfDay = cameIn(dto.status ?? att.status) && (dto.halfDay ?? att.halfDay)

    if (dto.loginTime !== undefined) {
      if (dto.loginTime) {
        const [h, m] = dto.loginTime.split(':').map(Number)
        const d      = new Date(att.date)
        d.setUTCHours(h - 5, m, 0, 0)
        data.loginTime = d

        // Late always follows the login time, as payroll charges it: a day picked Present with a late time was still charged late
        if (dto.status === undefined || cameIn(dto.status)) {
          const settings      = await this.getSettings()
          const workingDay    = await this.prisma.workingDay.findUnique({ where: { date: att.date } })
          const dayOfWeek     = att.date.getUTCDay()
          const officialLoginTime = workingDay?.reportingTimeOverride
            ?? (dayOfWeek === 6 ? settings.saturday_login_time : dayOfWeek === 0 ? settings.sunday_login_time : undefined)
            ?? settings.login_time ?? '10:00'
          const graceMins = parseInt(
            (dayOfWeek === 6 ? settings.saturday_grace_period_minutes : dayOfWeek === 0 ? settings.sunday_grace_period_minutes : undefined)
            ?? settings.grace_period_minutes, 10) || 15

          const diffFromLoginTime = this.minutesDiff(dto.loginTime, officialLoginTime)
          const isLate            = diffFromLoginTime > graceMins
          data.status      = isLate ? AttendanceStatus.LATE : AttendanceStatus.PRESENT
          data.isLate      = isLate
          data.lateMinutes = isLate ? diffFromLoginTime - graceMins : null
        }
      } else if (dto.status === undefined) data.status = AttendanceStatus.ABSENT
      else if (cameIn(dto.status)) data.loginTime = null
      // An absent or leave day keeps its real login time, unseen, for when it is made present again (user, 2026-12-18)
    }

    if (data.halfDay) Object.assign(data, { status: AttendanceStatus.PRESENT, isLate: false, lateMinutes: null })   // a half day is not also charged late
    if (!cameIn(data.status ?? att.status)) Object.assign(data, { isLate: false, lateMinutes: null })   // nor is a day changed to absent or leave

    // An edit supersedes everything before it (user, 2026-12-16): the day is approved as edited, by the editor.
    // Payroll pays only approved days, so a rejected or pending day edited to present stayed absent there.
    Object.assign(data, { approvalStatus: 'approved', approvedById: actor.id, approvedAt: new Date() })

    return this.prisma.attendance.update({ where: { id }, data })
  }

  async backfillAbsent(): Promise<{ created: number }> {
    const settings = await this.getSettings()
    const tz       = settings.timezone ?? 'Asia/Karachi'

    const { dateStr: todayStr } = this.getDateInTimezone(tz)
    const yesterday = new Date(todayStr + 'T00:00:00Z')
    yesterday.setUTCDate(yesterday.getUTCDate() - 1)

    const moduleStart = new Date('2026-01-01T00:00:00Z')
    if (yesterday < moduleStart) return { created: 0 }

    const users = await this.prisma.user.findMany({
      where:  { attendanceApplicable: true, role: { in: INTERNAL_STAFF_ROLES } },
      select: { id: true, createdAt: true, dateOfJoining: true, department: true },
    })
    if (users.length === 0) return { created: 0 }

    const userStartMap = new Map(users.map(u => {
      const created = new Date(u.dateOfJoining && u.dateOfJoining > u.createdAt ? u.dateOfJoining : u.createdAt)
      created.setUTCHours(0, 0, 0, 0)
      const start = created > moduleStart ? created : moduleStart
      return [u.id, start]
    }))
    const userIds = users.map(u => u.id)

    const workingDays = await this.prisma.workingDay.findMany({
      where:  { date: { gte: moduleStart, lte: yesterday } },
      select: { date: true, dayType: true, id: true, holidayFor: true },
    })
    const wdMap = new Map(workingDays.map(w => [w.date.toISOString().split('T')[0], w]))

    const existing = await this.prisma.attendance.findMany({
      where:  { date: { gte: moduleStart, lte: yesterday }, userId: { in: userIds } },
      select: { userId: true, date: true },
    })
    const existingSet = new Set(
      existing.map(r => `${r.userId}|${r.date.toISOString().split('T')[0]}`)
    )

    type Row = { userId: string; date: Date; workingDayId: string | undefined }
    const toCreate: Row[] = []
    const cursor = new Date(moduleStart)

    while (cursor <= yesterday) {
      const dateStr   = cursor.toISOString().split('T')[0]
      const dayOfWeek = cursor.getUTCDay()
      const wd        = wdMap.get(dateStr)
      if (dayTypeFor(wd, dayOfWeek) === DayType.WORKING_DAY || partialHoliday(wd)) {
        const dateObj = new Date(cursor)
        for (const user of users) {
          if (dayTypeFor(wd, dayOfWeek, user.department) !== DayType.WORKING_DAY) continue
          const userStart = userStartMap.get(user.id)!
          if (dateObj < userStart) continue
          if (!existingSet.has(`${user.id}|${dateStr}`)) {
            toCreate.push({ userId: user.id, date: dateObj, workingDayId: wd?.id })
          }
        }
      }

      cursor.setUTCDate(cursor.getUTCDate() + 1)
    }

    if (toCreate.length === 0) return { created: 0 }

    const CHUNK = 200
    for (let i = 0; i < toCreate.length; i += CHUNK) {
      await this.prisma.attendance.createMany({
        data: toCreate.slice(i, i + CHUNK).map(r => ({
          userId:         r.userId,
          workingDayId:   r.workingDayId ?? null,
          date:           r.date,
          loginTime:      null,
          status:         AttendanceStatus.ABSENT,
          isLate:         false,
          lateMinutes:    null,
          approvalStatus: 'pending',
        })),
        skipDuplicates: true,
      })
    }

    return { created: toCreate.length }
  }

  async approveAttendance(id: string, actor: Actor, approve: boolean) {
    const att = await this.prisma.attendance.findUnique({ where: { id } })
    if (!att) throw new NotFoundException('Attendance record not found')
    await this.assertManages(actor, att.userId)

    return this.prisma.attendance.update({
      where: { id },
      data: {
        approvalStatus: approve ? 'approved' : 'rejected',
        approvedById:   actor.id,
        approvedAt:     new Date(),
        ...(approve ? {} : { status: AttendanceStatus.ABSENT, isLate: false, lateMinutes: null }),
      },
    })
  }
}
