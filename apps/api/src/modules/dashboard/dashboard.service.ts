import { Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { CustomerStatus, Role, UNVERIFIED_STATUSES, byStaffOrder } from '@crm/shared'
import { PrismaService } from '../prisma/prisma.service'
import { saleScope } from '../customers/customers.service'
import { PresenceService } from '../chat/presence.service'
import { hourLabel, shiftOn, shiftStart } from '../../common/shift'
import {
  BUSINESS_TZ, PKT_TZ, todayIn, addDays, diffDays, weekStart, monthStart, monthEnd, addMonths,
  dayRangeUtc, parseYmd, dayShort, monthShort, isYmd,
} from '../../common/utils/time'

type Actor = { id: string; role: Role }
type Range = { gte: Date; lt: Date }

const APPROVED: CustomerStatus[] = [CustomerStatus.APPROVED, CustomerStatus.FINAL_APPROVED]
const REJECTED: CustomerStatus[] = [CustomerStatus.DISAPPROVED, CustomerStatus.FINAL_DISAPPROVED, CustomerStatus.VERIFIER_REJECTED]   // the last one reaches a fronter's own dashboard only

function bucket(status: string): 'approved' | 'rejected' | 'pending' {
  if (APPROVED.includes(status as CustomerStatus)) return 'approved'
  if (REJECTED.includes(status as CustomerStatus)) return 'rejected'
  return 'pending'
}

@Injectable()
export class DashboardService {
  constructor(private prisma: PrismaService, private presence: PresenceService) {}

  /** Period boundaries on the US business day (see BUSINESS_TZ). Defaults to this week, as in Laravel. */
  private periodRange(period: string, from?: string, to?: string): Range {
    const today = todayIn(BUSINESS_TZ)
    if (period === 'daily')   return dayRangeUtc(today, today, BUSINESS_TZ)
    if (period === 'monthly') return dayRangeUtc(monthStart(today), monthEnd(today), BUSINESS_TZ)
    if (period === 'custom' && isYmd(from) && isYmd(to)) return dayRangeUtc(from, to, BUSINESS_TZ)
    const mon = weekStart(today)
    return dayRangeUtc(mon, addDays(mon, 6), BUSINESS_TZ)
  }

  async stats(actor: Actor, period = 'weekly', fromDate?: string, toDate?: string) {
    const range = this.periodRange(period, fromDate, toDate)
    const where: Prisma.CustomerWhereInput = { ...saleScope(actor), createdAt: range }

    const byStatus = await this.prisma.customer.groupBy({ by: ['status'], where, _count: { _all: true } })
    const n = (s: CustomerStatus) => byStatus.find(r => r.status === s)?._count._all ?? 0
    const total    = byStatus.reduce((s, r) => s + r._count._all, 0)
    const approved = n(CustomerStatus.APPROVED) + n(CustomerStatus.FINAL_APPROVED)
    const pending  = n(CustomerStatus.PENDING) + n(CustomerStatus.WITH_VERIFIER)
    const byAgent  = n(CustomerStatus.AGENT_REJECTED) + n(CustomerStatus.VERIFIER_REJECTED)
    const rejected = n(CustomerStatus.DISAPPROVED) + n(CustomerStatus.FINAL_DISAPPROVED) + byAgent

    const [trend, hourlyTrend, leaderboard, saleTypePie, clientPie, monthlyTrend, cancellationPie, verticalPie, customTrend, online] = await Promise.all([
      this.dailyTrend(actor),
      this.hourlyTrend(actor),
      this.leaderboard(range),
      this.saleTypePie(where),
      this.clientPie(where, actor.role),
      this.monthlyTrend(actor),
      this.cancellationPie(where),
      this.verticalPie(where),
      period === 'custom' && isYmd(fromDate) && isYmd(toDate) ? this.customTrend(actor, fromDate, toDate) : null,
      actor.role === Role.AGENT ? null : this.online(actor.role === Role.MANAGER),
    ])
    const day = period === 'custom' && isYmd(fromDate) ? fromDate : todayIn(BUSINESS_TZ), shift = await shiftOn(this.prisma, day)

    // The cards split the total with no overlap: total = approved + pending + rejected. A sale the
    // director approved was approved by the manager first, so "by manager" counts every standing
    // manager approval (the director's included) and is never added to "by director".
    return {
      stats: {
        total, approved, pending, rejected,
        approvedByManager:  approved,
        approvedByDirector: n(CustomerStatus.FINAL_APPROVED),
        pendingAtManager:   n(CustomerStatus.PENDING),
        pendingAtDirector:  n(CustomerStatus.APPROVED),
        rejectedByAgent:    byAgent,
        rejectedByManager:  n(CustomerStatus.DISAPPROVED),
        rejectedByDirector: n(CustomerStatus.FINAL_DISAPPROVED),
      },
      approvalRate: { rate: total > 0 ? Math.round((approved / total) * 100) : 0, approved, pending, rejected, total },
      trend, hourlyTrend, leaderboard, saleTypePie, clientPie, monthlyTrend, cancellationPie, verticalPie, customTrend, online,
      shift: `${hourLabel(shift.start)} to ${hourLabel(shift.start + shift.hours)} PKT`,
    }
  }

  /**
   * Everyone with the CRM open right now, signed in: one person counts once, however many tabs (user, 2026-12-19).
   * The IT team counts with the agents and the admin with the directors; a manager's count leaves the directors out (user, 2026-12-21).
   */
  private async online(forManager: boolean) {
    // Who they are too, so the card opens the list (user, 2026-12-22)
    const roles = [Role.AGENT, Role.IT, Role.MANAGER, ...(forManager ? [] : [Role.DIRECTOR, Role.ADMIN])]
    const people = (await this.prisma.user.findMany({
      where: { id: { in: this.presence.ids() }, role: { in: roles } },
      select: { id: true, userCode: true, displayName: true, role: true, agentType: true, managerType: true },
    })).sort(byStaffOrder)
    const n = (...of: Role[]) => people.filter(p => of.includes(p.role as Role)).length
    const agents = n(Role.AGENT, Role.IT), managers = n(Role.MANAGER)
    return { total: people.length, agents, managers, directors: forManager ? null : n(Role.DIRECTOR, Role.ADMIN), people }
  }

  /** saleScope for the raw queries. */
  private agentFilter(actor: Actor) {
    const sentOn = Prisma.sql`status::text NOT IN (${Prisma.join(UNVERIFIED_STATUSES)})`
    return actor.role === Role.AGENT ? Prisma.sql`AND ("fronterId" = ${actor.id} OR ("agentId" = ${actor.id} AND ${sentOn}))` : Prisma.sql`AND ${sentOn}`
  }

  /** The chosen dates on the chart: one day by hour, up to a month by day, longer by month. */
  private async customTrend(actor: Actor, from: string, to: string) {
    const days = diffDays(from, to)
    if (days === 0) return { by: 'hour', data: await this.hourlyTrend(actor, from) }
    if (days <= 31) return { by: 'day', data: await this.dailyTrend(actor, from, to) }
    return { by: 'month', data: await this.monthlyTrend(actor, from, to) }
  }

  private async dailyTrend(actor: Actor, first = addDays(todayIn(BUSINESS_TZ), -6), last = todayIn(BUSINESS_TZ)) {
    const range = dayRangeUtc(first, last, BUSINESS_TZ)
    const rows = await this.prisma.$queryRaw<{ day: string; status: string; cnt: number }[]>`
      SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${BUSINESS_TZ}, 'YYYY-MM-DD') AS day,
             status::text AS status, COUNT(*)::int AS cnt
      FROM customers
      WHERE "createdAt" >= ${range.gte} AND "createdAt" < ${range.lt} ${this.agentFilter(actor)}
      GROUP BY 1, 2`
    return Array.from({ length: Math.max(0, diffDays(first, last) + 1) }, (_, i) => {
      const day = addDays(first, i)
      const { m, d } = parseYmd(day)
      const t = { day, date: dayShort(day), full: `${monthShort(m)} ${d}`, submissions: 0, approved: 0, rejected: 0, pending: 0 }
      for (const r of rows.filter(r => r.day === day)) { t.submissions += r.cnt; t[bucket(r.status)] += r.cnt }
      return t
    })
  }

  /** The shift of a business day, today's unless given, with the hour after it (its hours: Attendance Settings). */
  private async hourlyTrend(actor: Actor, day = todayIn(BUSINESS_TZ)) {
    const shift = await shiftOn(this.prisma, day), start = shiftStart(day, shift)
    const end   = new Date(start.getTime() + (shift.hours + 1) * 3_600_000)
    const rows = await this.prisma.$queryRaw<{ hr: number; status: string; cnt: number }[]>`
      SELECT EXTRACT(HOUR FROM ("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${PKT_TZ})::int AS hr,
             status::text AS status, COUNT(*)::int AS cnt
      FROM customers
      WHERE "createdAt" >= ${start} AND "createdAt" < ${end} ${this.agentFilter(actor)}
      GROUP BY 1, 2`
    return Array.from({ length: shift.hours + 1 }, (_, i) => {
      const h = (shift.start + i) % 24
      const t = { label: hourLabel(h), submissions: 0, approved: 0, rejected: 0, pending: 0 }
      for (const r of rows.filter(r => r.hr === h)) { t.submissions += r.cnt; t[bucket(r.status)] += r.cnt }
      return t
    })
  }

  /** The last 12 months, or the months of the given dates (the latest 36 at most), counting only the sales inside them. */
  private async monthlyTrend(actor: Actor, from?: string, to?: string) {
    const end = monthStart(to ?? todayIn(BUSINESS_TZ)), oldest = addMonths(end, -35)
    const first = !from ? addMonths(end, -11) : monthStart(from) > oldest ? monthStart(from) : oldest
    const count = (Number(end.slice(0, 4)) - Number(first.slice(0, 4))) * 12 + Number(end.slice(5, 7)) - Number(first.slice(5, 7)) + 1
    const range = dayRangeUtc(from && from > first ? from : first, to ?? monthEnd(end), BUSINESS_TZ)
    const rows = actor.role !== Role.AGENT ? await this.countMonths(first, count, range) : await this.prisma.$queryRaw<{ ym: string; status: string; cnt: number }[]>`
      SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${BUSINESS_TZ}, 'YYYY-MM') AS ym,
             status::text AS status, COUNT(*)::int AS cnt
      FROM customers
      WHERE "createdAt" >= ${range.gte} AND "createdAt" < ${range.lt} ${this.agentFilter(actor)}
      GROUP BY 1, 2`
    return Array.from({ length: count }, (_, i) => {
      const ym = addMonths(first, i).slice(0, 7)
      const mine = rows.filter(r => r.ym === ym)
      return {
        ym,
        month:       monthShort(Number(ym.slice(5, 7))) + (count > 12 ? ` ${ym.slice(2, 4)}` : ''),
        submissions: mine.reduce((s, r) => s + r.cnt, 0),
        approvals:   mine.filter(r => bucket(r.status) === 'approved').reduce((s, r) => s + r.cnt, 0),
      }
    })
  }

  /**
   * Everyone's sales by month and status, for monthlyTrend. Each count reads only its own stretch of the (status, createdAt)
   * index: turning every sale's time into a month took 15 times as long on 300,000 sales.
   */
  private countMonths(first: string, count: number, range: Range) {
    const months = Array.from({ length: count }, (_, i) => {
      const start = addMonths(first, i), m = dayRangeUtc(start, monthEnd(start), BUSINESS_TZ)
      const at = (d: Date) => Prisma.sql`${d}::timestamptz AT TIME ZONE 'UTC'`   // as createdAt is kept, whatever the database's own time zone
      return Prisma.sql`(${start.slice(0, 7)}, ${at(m.gte > range.gte ? m.gte : range.gte)}, ${at(m.lt < range.lt ? m.lt : range.lt)})`
    })
    return this.prisma.$queryRaw<{ ym: string; status: string; cnt: number }[]>`
      SELECT m.ym, s.status::text AS status,
             (SELECT COUNT(*)::int FROM customers c WHERE c.status = s.status AND c."createdAt" >= m.gte AND c."createdAt" < m.lt) AS cnt
      FROM (VALUES ${Prisma.join(months)}) m(ym, gte, lt)
      CROSS JOIN unnest(enum_range(NULL::"CustomerStatus")) s(status)
      WHERE s.status::text NOT IN (${Prisma.join(UNVERIFIED_STATUSES)})`
  }

  private async leaderboard(range: Range) {
    const rows = await this.prisma.customer.groupBy({
      by: ['agentId', 'status'],
      where: { createdAt: range, agent: { role: Role.AGENT }, status: { notIn: UNVERIFIED_STATUSES } },
      _count: { _all: true },
    })
    const agg = new Map<string, { total: number; approvals: number }>()
    for (const r of rows) {
      const a = agg.get(r.agentId) ?? { total: 0, approvals: 0 }
      a.total += r._count._all
      if (bucket(r.status) === 'approved') a.approvals += r._count._all
      agg.set(r.agentId, a)
    }
    const agents = await this.prisma.user.findMany({ where: { id: { in: [...agg.keys()] } }, select: { id: true, displayName: true } })
    return agents
      .map(u => {
        const a = agg.get(u.id)!
        return { id: u.id, name: u.displayName, total: a.total, approvals: a.approvals, approvalRate: a.total ? Math.round((a.approvals / a.total) * 100) : 0 }
      })
      .sort((a, b) => b.approvals - a.approvals)
      .slice(0, 10)
  }

  private async clientsById(ids: (string | null)[]) {
    const clients = await this.prisma.client.findMany({
      where: { id: { in: ids.filter((x): x is string => !!x) } },
      select: { id: true, saleType: true, companyName: true, displayName: true, didCode: true },
    })
    return new Map(clients.map(c => [c.id, c]))
  }

  private toPie(counts: Map<string, number>) {
    return [...counts.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
  }

  private async saleTypePie(where: Prisma.CustomerWhereInput) {
    const rows = await this.prisma.customer.groupBy({ by: ['clientId'], where, _count: { _all: true } })
    const clients = await this.clientsById(rows.map(r => r.clientId))
    const counts = new Map<string, number>()
    for (const r of rows) {
      const name = (r.clientId && clients.get(r.clientId)?.saleType) || 'Unknown'
      counts.set(name, (counts.get(name) ?? 0) + r._count._all)
    }
    return this.toPie(counts)
  }

  /** Approved sales by client; agents and managers see DID codes instead of company names. */
  private async clientPie(where: Prisma.CustomerWhereInput, role: Role) {
    const rows = await this.prisma.customer.groupBy({ by: ['clientId'], where: { ...where, status: { in: APPROVED } }, _count: { _all: true } })
    const clients = await this.clientsById(rows.map(r => r.clientId))
    const showCompany = role === Role.ADMIN || role === Role.DIRECTOR
    const counts = new Map<string, number>(), q = new Map<string, Record<string, string>>()
    for (const r of rows) {
      const c = r.clientId ? clients.get(r.clientId) : undefined
      const name = (showCompany ? c?.companyName || c?.displayName || c?.didCode : c?.didCode) || 'Unknown'
      counts.set(name, (counts.get(name) ?? 0) + r._count._all)
      if (c && name !== 'Unknown') q.set(name, showCompany && c.companyName ? { companyName: c.companyName } : c.didCode ? { did: c.didCode } : { clientId: c.id })
    }
    const sorted = this.toPie(counts).map(s => ({ ...s, q: q.get(s.name) }))
    const top = sorted.slice(0, 6)
    const other = sorted.slice(6).reduce((s, r) => s + r.value, 0)
    return other > 0 ? [...top, { name: 'Other', value: other }] : top
  }

  private async cancellationPie(where: Prisma.CustomerWhereInput) {
    const rows = await this.prisma.customer.groupBy({
      by: ['reason', 'finalNote'],
      where: { ...where, status: { in: REJECTED } },
      _count: { _all: true },
    })
    const counts = new Map<string, number>()
    for (const r of rows) {
      const name = r.reason?.trim() || r.finalNote?.trim()
      if (name) counts.set(name, (counts.get(name) ?? 0) + r._count._all)
    }
    return this.toPie(counts).slice(0, 6)
  }

  private async verticalPie(where: Prisma.CustomerWhereInput) {
    const rows = await this.prisma.customer.groupBy({ by: ['verticalType'], where, _count: { _all: true } })
    const counts = new Map<string, number>()
    for (const r of rows) {
      const name = r.verticalType || 'Other'
      counts.set(name, (counts.get(name) ?? 0) + r._count._all)
    }
    return this.toPie(counts)
  }
}
