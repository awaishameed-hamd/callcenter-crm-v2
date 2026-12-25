import { Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { CustomerStatus, fullName } from '@crm/shared'
import { PrismaService } from '../prisma/prisma.service'
import { V, fail } from '../../common/utils/validate'
import {
  PKT_TZ, BUSINESS_TZ, todayIn, addDays, weekStart, monthStart, monthEnd,
  dayRangeUtc, dateOnly, fmtDateOnly, isYmd, parseYmd,
} from '../../common/utils/time'

type DateRange = { from: string; to: string }
const ISSUED = ['SENT', 'OVERDUE', 'PARTIALLY_PAID', 'PAID']   // Billing & Payments

@Injectable()
export class InvoicingService {
  constructor(private prisma: PrismaService) {}

  /** Inclusive calendar-date range for a period key, evaluated in the given zone. */
  private period(period: string | undefined, from: string | undefined, to: string | undefined, tz: string): DateRange {
    const today = todayIn(tz)
    switch (period) {
      case 'today':  return { from: today, to: today }
      case 'week':   { const mon = weekStart(today); return { from: mon, to: addDays(mon, 6) } }
      case 'month':  return { from: monthStart(today), to: monthEnd(today) }
      case 'custom': if (isYmd(from) && isYmd(to)) return { from, to }
      // falls through: no "all time" range, it loads every sale ever (user, 2026-12-14)
      default:       return { from: monthStart(today), to: monthEnd(today) }
    }
  }

  // ── Revenue report ──────────────────────────────────────────────────────────

  async revenueReport(q: Record<string, string | undefined>) {
    const type = ['customer', 'agent', 'vertical', 'client'].includes(q.type ?? '') ? q.type! : 'client'
    const range = this.period(q.period ?? 'month', q.fromDate, q.toDate, BUSINESS_TZ)
    const createdAt = dayRangeUtc(range.from, range.to, BUSINESS_TZ)

    const where = { status: { in: [CustomerStatus.APPROVED, CustomerStatus.FINAL_APPROVED] }, createdAt } satisfies Prisma.CustomerWhereInput
    const sale = { id: true, agentId: true, clientId: true, verticalType: true, ...(type === 'customer' && { firstName: true, lastName: true, customerCode: true }) }
    type Sale = { id?: string; agentId: string; clientId: string | null; verticalType: string | null; firstName?: string; lastName?: string; customerCode?: string | null }

    // Added up by the database: only the Customer report needs the sales one by one
    const [sales, items, agents, clients] = await Promise.all([
      type === 'customer'
        ? this.prisma.customer.findMany({ where, select: { ...sale, status: true, saleRateAmount: true } }).then(rows => rows.map(c => ({ ...c, n: 1, sum: c.saleRateAmount })))
        : this.prisma.customer.groupBy({ by: ['agentId', 'clientId', 'verticalType', 'status'], where, _count: { _all: true }, _sum: { saleRateAmount: true } })
            .then(rows => rows.map(g => ({ ...g, n: g._count._all, sum: g._sum.saleRateAmount }))),
      type === 'customer'
        ? this.prisma.invoiceItem.findMany({
            where: { invoice: { status: { in: ISSUED }, invoiceDate: { gte: dateOnly(range.from), lte: dateOnly(range.to) } } },
            select: { amount: true, customer: { select: sale } },
          }).then(rows => rows.map(i => ({ ...i.customer, amount: Number(i.amount) })))
        : this.prisma.$queryRaw<(Sale & { amount: number })[]>`
            SELECT c."agentId", c."clientId", c."verticalType", SUM(i.amount)::float8 AS amount
            FROM invoice_items i JOIN invoices v ON v.id = i."invoiceId" JOIN customers c ON c.id = i."customerId"
            WHERE v.status IN (${Prisma.join(ISSUED)}) AND v."invoiceDate" BETWEEN ${range.from}::date AND ${range.to}::date
            GROUP BY 1, 2, 3`,
      this.prisma.user.findMany({ select: { id: true, userCode: true, displayName: true, firstName: true, midName: true, lastName: true } }),
      this.prisma.client.findMany({ select: { id: true, companyName: true, didCode: true, rateOfSaleAmount: true, rateType: true } }),
    ])
    const agentOf = new Map(agents.map(a => [a.id, a])), clientOf = new Map(clients.map(c => [c.id, c]))
    const lineOf = (c: Sale) => (c.clientId ? clientOf.get(c.clientId) : undefined)

    const key = (c: Sale) =>
      type === 'client'   ? `c_${lineOf(c)?.companyName ?? 'none'}` :
      type === 'agent'    ? `a_${c.agentId}` :
      type === 'vertical' ? `v_${c.verticalType ?? 'N/A'}` : `cu_${c.id}`
    const label = (c: Sale) =>
      type === 'client'   ? { label: lineOf(c)?.companyName ?? 'Unknown Line', sublabel: lineOf(c)?.didCode ?? '' } :
      type === 'agent'    ? { label: (agentOf.has(c.agentId) && fullName(agentOf.get(c.agentId)!)) || 'Unknown Agent', sublabel: agentOf.get(c.agentId)?.userCode ?? '' } :
      type === 'vertical' ? { label: c.verticalType ?? 'N/A', sublabel: '' } :
                            { label: `${c.firstName} ${c.lastName}`.trim(), sublabel: c.customerCode ?? '' }

    const map = new Map<string, { label: string; sublabel: string; expected: number; confirmed: number; invoice: number }>()
    const row = (c: Sale) => {
      const k = key(c)
      if (!map.has(k)) map.set(k, { ...label(c), expected: 0, confirmed: 0, invoice: 0 })
      return map.get(k)!
    }
    // Manager-approved sales have no rate snapshot yet, so the client's current fixed rate is the expectation.
    for (const c of sales) {
      if (c.status === CustomerStatus.FINAL_APPROVED) row(c).confirmed += Number(c.sum ?? 0)
      else row(c).expected += c.n * Number(lineOf(c)?.rateType === 'fixed' ? lineOf(c)!.rateOfSaleAmount ?? 0 : 0)
    }
    for (const i of items) row(i).invoice += i.amount

    return { type, period: q.period ?? 'month', rows: [...map.values()].sort((a, b) => b.confirmed - a.confirmed) }
  }
}
