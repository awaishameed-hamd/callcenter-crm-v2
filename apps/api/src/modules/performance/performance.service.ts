import { Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { Role, UNVERIFIED_STATUSES, addMonth, byStaffOrder, targetDays, targetFor, withMonths, type Targets } from '@crm/shared'
import { PrismaService } from '../prisma/prisma.service'
import { dayTypeFor } from '../../common/day-type'
import { V, fail } from '../../common/utils/validate'
import { BUSINESS_TZ, PKT_TZ, addDays, dateOnly, dayRangeUtc, diffDays, fmtDateOnly, monthEnd, todayIn } from '../../common/utils/time'
import { shiftOn, shiftStart, type Shift } from '../../common/shift'
import { asOf, daysNeeded, hourly, noSales, ownDays, performance, type ByMonth, type Counts } from './performance-calc'

export const RATE_KEY = 'performance.cpaToCpl'
export const DEFAULT_RATE = 10   // one CPA sale counts as 10 CPL until changed on the Performance page

const AGENT = {
  id: true, userCode: true, role: true, displayName: true, firstName: true, midName: true, lastName: true,
  department: true, agentType: true, dateOfJoining: true, inactiveSince: true, isActive: true, cplTargets: true,
} satisfies Prisma.UserSelect
type Agent = Prisma.UserGetPayload<{ select: typeof AGENT }>
type Range = { from: string; to: string } | undefined

@Injectable()
export class PerformanceService {
  constructor(private prisma: PrismaService) {}

  /** Custom: the dates chosen, up to today. None: today, this week, this month and the 15 days. */
  private range(from?: string, to?: string): Range {
    if (!from && !to) return undefined
    const a = V.date(from, 'From date', { required: true })!, b = V.date(to, 'To date', { required: true })!, today = todayIn(BUSINESS_TZ)
    const end = b > today ? today : b
    if (a > end) fail('The from date must be before the to date, and not after today.')
    if (diffDays(a, end) > 366) fail('Choose one year or less.')
    return { from: a, to: end }
  }

  private async rates(): Promise<ByMonth> {
    const row = await this.prisma.appSetting.findUnique({ where: { key: RATE_KEY } })
    return row ? JSON.parse(row.value) : {}
  }

  /** From this month on; earlier months keep the value they were counted with. */
  async setRate(b: Record<string, unknown>) {
    const n = V.num(b.cpaToCpl, 'CPL per CPA', { required: true, min: 1, max: 1000 })!
    const value = JSON.stringify({ ...(await this.rates()), [todayIn(BUSINESS_TZ).slice(0, 7)]: n })
    await this.prisma.appSetting.upsert({ where: { key: RATE_KEY }, update: { value }, create: { key: RATE_KEY, value } })
    return { cpaToCpl: n }
  }

  /**
   * Each agent's figures, worked out from their sales by the day they were submitted, as on the dashboard.
   * A fronter's sale counts once a verifier has sent it on, for the fronter and for that verifier.
   */
  private async work(range: Range, agents: Agent[]) {
    const today = todayIn(BUSINESS_TZ), need = daysNeeded(today, range), sold = dayRangeUtc(need.from, need.to, BUSINESS_TZ)
    // Whole months, as a month's target is spread over all its working days
    const first = `${need.from.slice(0, 7)}-01`, last = monthEnd(need.to)
    // and every day of the days set by hand, which can reach out of these months
    const own = agents.flatMap(a => targetDays(a.cplTargets)), lo = own.reduce((t, x) => (x.from < t ? x.from : t), first), hi = own.reduce((t, x) => (x.to > t ? x.to : t), last)
    const [rates, wds, sales] = await Promise.all([
      this.rates(),
      this.prisma.workingDay.findMany({ where: { date: { gte: dateOnly(lo), lte: dateOnly(hi) } } }),
      agents.length ? this.prisma.$queryRaw<{ agentId: string; day: string; status: string; cpa: boolean | null; cnt: number }[]>`
        SELECT p.id AS "agentId", to_char((c."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${BUSINESS_TZ}, 'YYYY-MM-DD') AS day,
               c.status::text AS status, (cl."saleType" = 'CPA') AS cpa, COUNT(*)::int AS cnt
        FROM customers c LEFT JOIN clients cl ON cl.id = c."clientId" CROSS JOIN LATERAL (VALUES (c."agentId"), (c."fronterId")) AS p(id)
        WHERE c."createdAt" >= ${sold.gte} AND c."createdAt" < ${sold.lt} AND p.id IN (${Prisma.join(agents.map(a => a.id))})
          AND c.status::text NOT IN (${Prisma.join(UNVERIFIED_STATUSES)})
        GROUP BY 1, 2, 3, 4` : [],
    ])

    const byAgent = new Map<string, Map<string, Counts>>()
    for (const r of sales) {
      const days = byAgent.get(r.agentId) ?? new Map<string, Counts>()
      const c = days.get(r.day) ?? noSales()
      c.submitted += r.cnt
      if (r.status === 'APPROVED' || r.status === 'FINAL_APPROVED') { c.approved += r.cnt; c[r.cpa ? 'cpa' : 'cpl'] += r.cnt }
      else c[r.status === 'PENDING' ? 'pending' : 'rejected'] += r.cnt
      days.set(r.day, c); byAgent.set(r.agentId, days)
    }

    const wdMap = new Map(wds.map(w => [fmtDateOnly(w.date)!, w]))
    const isWorking = (d: string, dept: string | null) => dayTypeFor(wdMap.get(d), new Date(`${d}T00:00:00Z`).getUTCDay(), dept) === 'WORKING_DAY'
    const cache = new Map<string, string[]>()
    const datesFor = (month: string, dept: string | null) => {
      const key = `${month} ${dept ?? ''}`
      let list = cache.get(key)
      if (!list) {
        list = []
        for (let d = `${month}-01`; d <= monthEnd(`${month}-01`); d = addDays(d, 1)) if (isWorking(d, dept)) list.push(d)
        cache.set(key, list)
      }
      return list
    }

    const shift = await shiftOn(this.prisma, today)
    const share = Math.min(1, Math.max(0, (Date.now() - shiftStart(today, shift).getTime()) / (shift.hours * 3_600_000)))
    const rateOf = (month: string) => asOf(rates, month) ?? DEFAULT_RATE
    const rows = agents.map(a => ({
      agent: { id: a.id, userCode: a.userCode, name: [a.firstName, a.midName, a.lastName].filter(Boolean).join(' ') || a.displayName, department: a.department, agentType: a.agentType },
      ...performance({
        today, share, range, sales: byAgent.get(a.id) ?? new Map(),
        plan: month => ({ target: targetFor(a.cplTargets, month), rate: rateOf(month), dates: datesFor(month, a.department) }),
        own: ownDays(a.cplTargets, d => isWorking(d, a.department)),
        joined: fmtDateOnly(a.dateOfJoining), left: a.isActive ? null : fmtDateOnly(a.inactiveSince),
      }),
    }))
    return { cpaToCpl: rateOf((range?.to ?? today).slice(0, 7)), rows }
  }

  /** Every agent who was here in the period. */
  async team(from?: string, to?: string) {
    const range = this.range(from, to), today = todayIn(BUSINESS_TZ)
    const agents = await this.prisma.user.findMany({
      where: {
        role: Role.AGENT,
        AND: [
          { OR: [{ isActive: true }, { inactiveSince: { gt: dateOnly(range?.from ?? `${today.slice(0, 7)}-01`) } }] },
          { OR: [{ dateOfJoining: null }, { dateOfJoining: { lte: dateOnly(range?.to ?? monthEnd(today)) } }] },
        ],
      },
      select: AGENT,
    })
    const { rows, cpaToCpl } = await this.work(range, agents.sort(byStaffOrder))
    return { cpaToCpl, rows: rows.map(({ agent, periods }) => ({ agent, periods })) }
  }

  async one(id: string, from?: string, to?: string) {
    const agent = await this.prisma.user.findFirst({ where: { id, role: Role.AGENT }, select: AGENT })
    if (!agent) throw new NotFoundException('Agent not found.')
    const range = this.range(from, to), { rows, cpaToCpl } = await this.work(range, [agent])
    // One day on screen (today, or a custom day): its charts go by the hour
    const day = range ? (range.from === range.to ? range.from : null) : todayIn(BUSINESS_TZ)
    const p = rows[0].periods[0]   // today, or the custom range
    return { cpaToCpl, ...rows[0], targets: agent.cplTargets, hours: day && hourly(p.target, ...(await this.hours(id, day, cpaToCpl))) }
  }

  /**
   * A target for chosen months, past ones too, or for chosen days (user, 2026-12-25): someone back from leave is judged on what
   * was really expected of them. Performance follows at once; an approved payroll month keeps its own figures.
   * `was`: the days being edited, or on their own the days to delete.
   */
  async setTarget(id: string, b: Record<string, unknown>) {
    const agent = await this.prisma.user.findFirst({ where: { id, role: Role.AGENT }, select: { cplTargets: true } })
    if (!agent) throw new NotFoundException('Agent not found.')
    const t = { ...((agent.cplTargets ?? {}) as Targets) }, was = V.str(b.was, 'Days', { max: 21 }), now = todayIn(BUSINESS_TZ).slice(0, 7)
    if (was) {
      if (!was.includes('/') || !(was in t)) fail('Those days are not on the list any more. Open it again.')
      delete t[was]
    }
    let next: Targets = t
    if (b.days) {
      const from = V.date(b.from, 'From date', { required: true })!, to = V.date(b.to, 'To date', { required: true })!, cpl = V.int(b.cpl, 'Target', { required: true, min: 0, max: 100000 })!
      if (from > to) fail('The from date must be before the to date.')
      if (diffDays(from, to) > 366) fail('Choose one year or less.')
      const other = targetDays(t).find(x => x.from <= to && x.to >= from)
      if (other) fail(`${other.from.split('-').reverse().join('/')} to ${other.to.split('-').reverse().join('/')} already has its own target. Edit or delete that one first.`)
      next = { ...t, [`${from}/${to}`]: cpl }
    } else if (!was) {
      const month = (v: unknown, label: string) => { const s = V.str(v, label) ?? null; if (s && !/^20\d\d-(0[1-9]|1[0-2])$/.test(s)) fail(`${label} is not a month.`); return s }
      const from = month(b.from, 'From month'), to = month(b.to, 'To month')
      if (from && to && from > to) fail('The from month must be before the to month.')
      if ([from, to].some(m => m && m > addMonth(now, 24))) fail('Choose a month in the next two years.')
      next = withMonths(t, from, to, V.int(b.cpl, 'Target', { required: true, min: 0, max: 100000 }) || null, now)
    }
    await this.prisma.user.update({ where: { id }, data: { cplTargets: next } })
    return { targets: next }
  }

  /** A day's approved CPL by the hour it was submitted, counted from the shift's start, the hour running now and that day's shift. */
  private async hours(agentId: string, day: string, rate: number): Promise<[Map<number, number>, number, Shift]> {
    const shift = await shiftOn(this.prisma, day), start = shiftStart(day, shift).getTime(), { gte, lt } = dayRangeUtc(day, day, BUSINESS_TZ)
    const rows = await this.prisma.$queryRaw<{ hr: number; cpa: boolean | null; cnt: number }[]>`
      SELECT EXTRACT(HOUR FROM (c."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${PKT_TZ})::int AS hr, (cl."saleType" = 'CPA') AS cpa, COUNT(*)::int AS cnt
      FROM customers c LEFT JOIN clients cl ON cl.id = c."clientId"
      WHERE c."createdAt" >= ${gte} AND c."createdAt" < ${lt} AND (c."agentId" = ${agentId} OR c."fronterId" = ${agentId}) AND c.status::text IN ('APPROVED', 'FINAL_APPROVED')
      GROUP BY 1, 2`
    const before = (start - gte.getTime()) / 3_600_000   // hours of the business day before the shift
    const out = new Map<number, number>()
    for (const r of rows) { const h = (r.hr - shift.start + 24) % 24, at = h >= 24 - before ? h - 24 : h; out.set(at, (out.get(at) ?? 0) + r.cnt * (r.cpa ? rate : 1)) }
    return [out, Math.floor((Date.now() - start) / 3_600_000), shift]
  }
}
