import { Injectable } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { AttendanceStatus, DayType } from '@prisma/client'
import { dayTypeFor } from '../../common/day-type'
import { SetupWorkingDaysDto } from './dto/setup-working-days.dto'
import { AttendanceService } from '../attendance/attendance.service'

const DAY_NAMES = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']

@Injectable()
export class WorkingDaysService {
  constructor(
    private prisma:     PrismaService,
    private attendance: AttendanceService,
  ) {}

  async getMonth(month: number, year: number) {
    const startDate = new Date(`${year}-${String(month).padStart(2,'0')}-01T00:00:00Z`)
    const endDate   = new Date(year, month, 1)

    const existing = await this.prisma.workingDay.findMany({
      where:   { date: { gte: startDate, lt: endDate } },
      orderBy: { date: 'asc' },
    })

    const wdMap   = new Map(existing.map(d => [d.date.toISOString().split('T')[0], d]))
    const daysInMonth = new Date(year, month, 0).getDate()
    const settings    = await this.attendance.getSettings()

    const days = []
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr   = `${year}-${String(month).padStart(2,'0')}-${String(d).padStart(2,'0')}`
      const dayOfWeek = new Date(dateStr).getUTCDay()
      const ex        = wdMap.get(dateStr)

      const dayType = ex?.dayType
        ?? (dayOfWeek === 0 || dayOfWeek === 6 ? DayType.WEEKEND : DayType.WORKING_DAY)

      days.push({
        date:                 dateStr,
        day_name:             DAY_NAMES[dayOfWeek],
        status:               this.dayTypeToStatus(dayType),
        dayType,
        leave_reason:         ex?.leaveReason ?? null,
        holiday_for:          ex?.holidayFor ?? [],
        login_time_formatted: ex?.reportingTimeOverride ?? settings.login_time,   // never reporting_time: saving the month keeps what is shown
        is_locked:            dateStr < this.yesterday(),
      })
    }

    return {
      days,
      late_margin:    parseInt(settings.grace_period_minutes, 10) || 15,
      reporting_time: settings.reporting_time,
      cutoff_time:    settings.cutoff_time,
    }
  }

  async setupMonth(dto: SetupWorkingDaysDto, win: { from: string; to: string }) {
    // Days outside the editing window (Manage Working Days › Editing Window) stay as they are
    const ops = dto.days.filter(d => d.date >= win.from && d.date <= win.to).map(d => {
      const date = new Date(d.date + 'T00:00:00Z')
      return this.prisma.workingDay.upsert({
        where:  { date },
        update: {
          dayType:               d.dayType,
          leaveReason:           d.leaveReason ?? null,
          holidayFor:            d.dayType === DayType.HOLIDAY ? d.holidayFor ?? [] : [],
          reportingTimeOverride: d.reportingTimeOverride ?? null,
        },
        create: {
          date,
          dayType:               d.dayType,
          leaveReason:           d.leaveReason ?? null,
          holidayFor:            d.dayType === DayType.HOLIDAY ? d.holidayFor ?? [] : [],
          reportingTimeOverride: d.reportingTimeOverride ?? null,
        },
      })
    })

    await this.prisma.$transaction(ops)
    await this.clearAbsentOff(dto.days.filter(d => d.date >= win.from && d.date <= win.to).map(d => d.date))
    return { message: `Working days for month ${dto.month}/${dto.year} saved successfully.` }
  }

  /**
   * A day made a holiday or weekend after it passed still had the absent marks the daily job wrote, and those showed
   * instead of the holiday (user, 2026-12-14). Marks with no login on days that are now off for that person go; a
   * login, leave or anything else stays. No mark is what a working day shows as Absent, so a day turned back is right too.
   */
  async clearAbsentOff(dates: string[]) {
    if (!dates.length) return 0
    const when = dates.map(d => new Date(d + 'T00:00:00Z'))
    const [wds, marks] = await Promise.all([
      this.prisma.workingDay.findMany({ where: { date: { in: when } } }),
      this.prisma.attendance.findMany({ where: { date: { in: when }, status: AttendanceStatus.ABSENT, loginTime: null }, select: { id: true, date: true, user: { select: { department: true } } } }),
    ])
    const ids = marks.filter(m => dayTypeFor(wds.find(w => +w.date === +m.date), m.date.getUTCDay(), m.user.department) !== DayType.WORKING_DAY).map(m => m.id)
    if (ids.length) await this.prisma.attendance.deleteMany({ where: { id: { in: ids } } })
    return ids.length
  }

  async updateLoginTime(date: string, loginTime: string) {
    const d = new Date(date + 'T00:00:00Z')
    return this.prisma.workingDay.upsert({
      where:  { date: d },
      update: { reportingTimeOverride: loginTime },
      create: { date: d, dayType: DayType.WORKING_DAY, reportingTimeOverride: loginTime },
    })
  }

  private dayTypeToStatus(dayType: DayType): string {
    if (dayType === DayType.WEEKEND) return 'weekend'
    if (dayType === DayType.HOLIDAY) return 'leave'
    return 'working_day'
  }

  private yesterday(): string {
    const d = new Date()
    d.setDate(d.getDate() - 1)
    return d.toISOString().split('T')[0]
  }
}
