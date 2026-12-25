import { ForbiddenException, Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { CustomerStatus, Role, FRONTER, byStaffOrder, fullName } from '@crm/shared'
import { PrismaService } from '../prisma/prisma.service'
import { clientSelect, saleScope } from '../customers/customers.service'
import { V, pageArgs, toPage } from '../../common/utils/validate'
import { BUSINESS_TZ, dateOnly, dayRangeUtc, fmtDateOnly, todayIn } from '../../common/utils/time'
import { searchFilter } from '../../common/crypto/crypto'

type Actor = { id: string; role: Role }

const FINAL_ROLES: Role[] = [Role.ADMIN, Role.DIRECTOR]
const APPROVED: CustomerStatus[] = [CustomerStatus.APPROVED, CustomerStatus.FINAL_APPROVED]   // as Performance counts them
// The Recording Links report: every sale the manager approved, whatever the director decided after (user, 2026-12-19)
const PAST_MANAGER: CustomerStatus[] = [CustomerStatus.APPROVED, CustomerStatus.FINAL_APPROVED, CustomerStatus.FINAL_DISAPPROVED]
const FROZEN: CustomerStatus[] = [CustomerStatus.FINAL_APPROVED, CustomerStatus.DISAPPROVED, CustomerStatus.FINAL_DISAPPROVED]
const EXPORT_PAGE = 5000

@Injectable()
export class ReportsService {
  constructor(private prisma: PrismaService) {}

  private where(actor: Actor, q: Record<string, string | undefined>): Prisma.CustomerWhereInput {
    const where: Prisma.CustomerWhereInput = {}, and: Prisma.CustomerWhereInput[] = [saleScope(actor)]
    const from = V.date(q.dateFrom, 'Date from') ?? undefined
    const to   = V.date(q.dateTo, 'Date to') ?? undefined
    if (from || to) {
      const range = dayRangeUtc(from ?? '2000-01-01', to ?? todayIn(BUSINESS_TZ), BUSINESS_TZ)
      where.createdAt = from && to ? range : from ? { gte: range.gte } : { lt: range.lt }
    }
    // One status, or several joined by commas: a dashboard figure such as "Approved" covers two (user, 2026-12-22)
    const statuses = (q.status ?? '').toUpperCase().split(',').filter(s => s in CustomerStatus) as CustomerStatus[]
    if (statuses.length) where.status = statuses.length === 1 ? statuses[0] : { in: statuses }
    if (q.agentId && actor.role !== Role.AGENT) and.push({ OR: [{ agentId: q.agentId }, { fronterId: q.agentId }] })
    // Fronters: the sales a fronter started. Verifiers: the ones a verifier took themselves (user, 2026-12-19)
    if (q.source === 'fronter') and.push({ fronterId: { not: null } })
    if (q.source === 'verifier') and.push({ fronterId: null })
    if (q.clientId) where.clientId = q.clientId
    // The DID a sale was sent on, as the DID Wise report counts it: a decided sale keeps the DID it had then
    if (q.did) and.push({ OR: [{ status: { in: FROZEN }, saleDidCode: q.did }, { client: { didCode: q.did }, OR: [{ status: { notIn: FROZEN } }, { saleDidCode: null }] }] })
    if (q.saleType) and.push({ client: { saleType: q.saleType } })
    // A cancellation reason, as the dashboard reads it: the agent's reason, else the director's note
    if (q.reason) and.push({ OR: [{ reason: q.reason }, { reason: null, finalNote: q.reason }, { reason: '', finalNote: q.reason }] })
    // Line (its full label) and client (the company its lines belong to): final roles only
    if (FINAL_ROLES.includes(actor.role) && (q.companyName || q.companyId))
      where.client = { ...(q.companyName ? { companyName: q.companyName } : {}), ...(q.companyId ? { companyId: q.companyId } : {}) }
    if (q.verticalType) where.verticalType = q.verticalType
    if (q.links) {
      and.push({ status: { in: PAST_MANAGER } })
      if (q.link === 'yes') where.recordingLink = { not: null }
      if (q.link === 'no') where.recordingLink = null
    }
    // The search box: customer name words or the full phone number
    const search = q.search?.trim().slice(0, 80)
    if (search) {
      // Names and phones are encrypted: whole name words or the full phone number (keyed search tokens)
      and.push({ searchIdx: searchFilter(search) ?? { has: 'none' } })
    }
    where.AND = and
    return where
  }

  private include(role: Role) {
    const person = { select: { id: true, userCode: true, displayName: true, firstName: true, midName: true, lastName: true } }
    return { agent: person, fronter: person, client: clientSelect(role) } satisfies Prisma.CustomerInclude
  }

  private mask<T extends Record<string, unknown>>(row: T, role: Role): T {
    if (FINAL_ROLES.includes(role)) return row
    const { saleCompanyName, saleRateAmount, saleRateType, recordingLink, ...rest } = row
    return (role === Role.AGENT ? rest : { ...rest, recordingLink }) as unknown as T
  }

  async list(actor: Actor, q: Record<string, string | undefined>) {
    const where = this.where(actor, q)
    const { skip, take, page } = pageArgs(q.page, 100)
    const [rows, total] = await Promise.all([
      this.prisma.customer.findMany({ where, include: this.include(actor.role), orderBy: { createdAt: 'desc' }, skip, take }),
      this.prisma.customer.count({ where }),
    ])
    return toPage(rows.map(r => this.mask(r, actor.role)), total, page, take)
  }

  /** Sales per status under the same filters, whatever status is picked: the cards of Sales Approval's List View. */
  async counts(actor: Actor, q: Record<string, string | undefined>) {
    const rows = await this.prisma.customer.groupBy({ by: ['status'], where: this.where(actor, { ...q, status: undefined }), _count: { _all: true } })
    return Object.fromEntries(rows.map(r => [r.status, r._count._all]))
  }

  /** Sales counted by person, line and status, each on the DID it was sent on. One the agent rejected was never sent (user, 2026-12-25). */
  private async counted(actor: Actor, q: Record<string, string | undefined>) {
    const [groups, lines] = await Promise.all([
      this.prisma.customer.groupBy({ by: ['agentId', 'fronterId', 'clientId', 'saleDidCode', 'status'], where: this.where(actor, q), _count: { _all: true } }),
      this.prisma.client.findMany({ select: { id: true, didCode: true, companyName: true, companyId: true, campaign: true, isActive: true, company: { select: { name: true } } } }),
    ])
    const line = new Map(lines.map(l => [l.id, l]))
    const sales = groups.filter(g => g.status !== CustomerStatus.AGENT_REJECTED).map(g => {
      const l = g.clientId ? line.get(g.clientId) : undefined, status = g.status as CustomerStatus, n = g._count._all
      return {
        agentId: g.agentId, fronterId: g.fronterId, did: (FROZEN.includes(status) && g.saleDidCode) || l?.didCode || 'No DID', line: l?.companyName ?? 'No line', client: l?.company.name ?? null, vertical: l?.campaign ?? null,
        sent: n, approved: APPROVED.includes(status) ? n : 0, pending: status === CustomerStatus.PENDING ? n : 0,
      }
    }).filter(s => !q.did || s.did === q.did)
    return { sales, lines }
  }

  /**
   * Live Board: every active agent who came in on the dates (marked present or late, or with a sale), best first. Approved and
   * waiting sales count, rejected ones do not; a fronter's sale is on the fronter's and the verifier's bar, and once in the totals.
   * A vertical shows its own people, and anyone else with a sale in it.
   */
  async board(actor: Actor, q: Record<string, string | undefined>) {
    const from = V.date(q.dateFrom, 'Date from', { required: true })!, to = V.date(q.dateTo, 'Date to', { required: true })!
    const { dateFrom, dateTo, verticalType, did, companyId, companyName } = q
    const sales = (await this.counted(actor, { dateFrom, dateTo, verticalType, did, companyId, companyName })).sales.filter(s => s.approved + s.pending)
    const tally = new Map<string, { approved: number; pending: number }>()
    for (const s of sales) for (const id of s.fronterId ? [s.agentId, s.fronterId] : [s.agentId]) {
      const t = tally.get(id) ?? { approved: 0, pending: 0 }
      t.approved += s.approved; t.pending += s.pending; tally.set(id, t)
    }
    const people = await this.prisma.user.findMany({
      where: {
        role: Role.AGENT, isActive: true,
        OR: [
          { id: { in: [...tally.keys()] } },
          { attendances: { some: { date: { gte: dateOnly(from), lte: dateOnly(to) }, status: { in: ['PRESENT', 'LATE'] } } }, ...(verticalType ? { department: verticalType } : {}) },
        ],
      },
      select: { id: true, displayName: true, firstName: true, midName: true, lastName: true, avatar: true },
    })
    const rows = people.map(p => ({ id: p.id, name: fullName(p), avatar: p.avatar, approved: 0, pending: 0, ...tally.get(p.id) }))
      .sort((a, b) => b.approved + b.pending - a.approved - a.pending || b.approved - a.approved || a.name.localeCompare(b.name))
    const sum = (k: 'approved' | 'pending') => sales.reduce((t, s) => t + s[k], 0)
    return { rows, approved: sum('approved'), pending: sum('pending') }
  }

  /**
   * Agent Wise, DID Wise and Line Wise: the sales sent in the period (not the ones the agent rejected) and how many were approved. A sale counts on the DID
   * it was sent on (its frozen one once decided). Every working agent, DID or line is listed, with zeros when it had none.
   * Line names and clients go to the final roles only: they may ask for Agent Wise by line (cols) instead of by DID.
   */
  async summary(actor: Actor, q: Record<string, string | undefined>) {
    const by = V.oneOf(q.by, 'Report', ['agent', 'did', 'line'] as const, { required: true })!
    const final = FINAL_ROLES.includes(actor.role)
    if (by === 'line' && !final) throw new ForbiddenException('Forbidden.')
    const { sales, lines } = await this.counted(actor, q)
    const inOrder = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true })

    if (by === 'agent') {
      const col = final && q.cols === 'line' ? 'line' : 'did'
      // A fronter's sale is on two rows, the fronter's and the verifier's, and once in the total. The Fronters and
      // Verifiers filters keep to their own people
      const people = (s: (typeof sales)[number]) => (q.source === 'fronter' ? [s.fronterId!] : s.fronterId ? [s.agentId, s.fronterId] : [s.agentId])
      const type = q.source === 'fronter' ? { agentType: FRONTER } : q.source === 'verifier' ? { OR: [{ agentType: null }, { agentType: { not: FRONTER } }] } : {}
      const agents = await this.prisma.user.findMany({
        where: q.agentId ? { id: q.agentId } : { OR: [{ role: Role.AGENT, isActive: true, ...type }, { id: { in: sales.flatMap(people) } }] },
        select: { id: true, userCode: true, role: true, agentType: true, displayName: true, firstName: true, midName: true, lastName: true },
      })
      const blank = (key: string, name: string) => ({ key, name, sent: 0, approved: 0, dids: {} as Record<string, [number, number]> })
      const rows = new Map(agents.sort(byStaffOrder).map(a => [a.id, blank(a.id, fullName(a))])), total = blank('total', 'Total')
      for (const s of sales) for (const r of [total, ...people(s).map(id => rows.get(id))]) {
        if (!r) continue   // one agent asked for: the other person on the sale is not listed
        const d = (r.dids[s[col]] ??= [0, 0])
        d[0] += s.sent; d[1] += s.approved; r.sent += s.sent; r.approved += s.approved
      }
      return { dids: [...new Set(sales.map(s => s[col]))].sort(inOrder), rows: [...rows.values()], total }
    }

    const rows = new Map<string, { key: string; name: string; vertical: string | null; client?: string | null; codes?: string[]; sent: number; approved: number }>()
    const row = (name: string, vertical: string | null, client: string | null, did: string | null) => {
      if (!rows.has(name)) rows.set(name, { key: name, name, vertical, ...(by === 'line' ? { client, codes: [] } : {}), sent: 0, approved: 0 })
      const r = rows.get(name)!
      if (did && did !== 'No DID' && r.codes && !r.codes.includes(did)) r.codes.push(did)   // its DID now, and any other its sales were on
      return r
    }
    for (const l of lines) {
      const fits = l.isActive && (!q.verticalType || l.campaign === q.verticalType) && (!q.did || l.didCode === q.did)
        && (!final || ((!q.companyId || l.companyId === q.companyId) && (!q.companyName || l.companyName === q.companyName)))
      if (fits && (by === 'line' || l.didCode)) row(by === 'line' ? l.companyName : l.didCode!, l.campaign, l.company.name, l.didCode)
    }
    for (const s of sales) { const r = row(s[by], s.vertical, s.client, s.did); r.sent += s.sent; r.approved += s.approved }
    return { dids: [], rows: [...rows.values()].sort((a, b) => inOrder(a.client ?? a.name, b.client ?? b.name) || inOrder(a.name, b.name)) }
  }

  /** Every sale matching the filters (all pages), as rows for the Excel export the browser builds. */
  async exportRows(actor: Actor, q: Record<string, string | undefined>): Promise<{ headers: string[]; rows: unknown[][] }> {
    const showCommercial = FINAL_ROLES.includes(actor.role)
    const [people, clients] = await Promise.all([
      this.prisma.user.findMany({ select: { id: true, displayName: true, firstName: true, midName: true, lastName: true } }),
      this.prisma.client.findMany({ select: { id: true, didCode: true, companyName: true, rateOfSaleAmount: true, rateType: true, saleType: true } }),
    ])
    const nameOf = new Map(people.map(p => [p.id, fullName(p)])), clientOf = new Map(clients.map(c => [c.id, c]))
    const page = (after?: string) => this.prisma.customer.findMany({
      where: this.where(actor, q), orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: EXPORT_PAGE, ...(after && { cursor: { id: after }, skip: 1 }),
      select: {
        id: true, agentId: true, fronterId: true, clientId: true, status: true, createdAt: true, submittedAtPak: true, submittedAtEst: true,
        firstName: true, midName: true, lastName: true, age: true, dateOfBirth: true, phone: true, address: true, city: true, state: true, postalCode: true,
        verticalType: true, verticalOther: true, didComments: true, transferredFrom: true, qaComments: true, reason: true, managerNote: true, finalNote: true,
        saleDidCode: true, saleCompanyName: true, saleRateAmount: true, saleRateType: true, recordingLink: true,
      },
    })

    const header = [
      'Agent', 'First Name', 'Mid Name', 'Last Name',
      'Age', 'CX DOB', 'Phone', 'Address', 'City', 'State', 'ZIP',
      'Vertical', 'Vertical Other', 'Comments', 'Transferred From', 'QA Comments',
      'Reason', 'Rejection Reason', 'DID Code', 'Sale Type',
      ...(showCommercial ? ['Line', 'Rate', 'Rate Type'] : []),
      'Status', 'Pak Time (PKT)', 'USA Time (EST)', 'Date Submitted', ...(actor.role === Role.AGENT ? [] : ['Recording Link']),
    ]
    const lines: unknown[][] = []
    // A few thousand at a time, so a long export does not hold up everyone else's requests
    for (let rows = await page(); rows.length; rows = rows.length < EXPORT_PAGE ? [] : await page(rows[rows.length - 1].id)) for (const c of rows) {
      const client  = c.clientId ? clientOf.get(c.clientId) : undefined
      const frozen  = FROZEN.includes(c.status as CustomerStatus)
      const did     = frozen && c.saleDidCode ? c.saleDidCode : client?.didCode
      const company = frozen && c.saleCompanyName ? c.saleCompanyName : client?.companyName
      const rate    = frozen && c.saleRateType ? c.saleRateAmount : client?.rateOfSaleAmount
      const rateTyp = frozen && c.saleRateType ? c.saleRateType : client?.rateType
      const rejection =
        c.status === CustomerStatus.DISAPPROVED       ? c.managerNote :
        c.status === CustomerStatus.FINAL_DISAPPROVED ? c.finalNote :
        c.status === CustomerStatus.AGENT_REJECTED    ? c.reason : ''
      lines.push([
        nameOf.get(c.agentId), c.firstName, c.midName, c.lastName,
        c.age, fmtDateOnly(c.dateOfBirth), c.phone, c.address, c.city, c.state, c.postalCode,
        c.verticalType, c.verticalOther, c.didComments, c.fronterId ? `${FRONTER} (${nameOf.get(c.fronterId)})` : c.transferredFrom, c.qaComments,
        c.reason, rejection, did, client?.saleType,
        ...(showCommercial ? [company, rate == null ? null : Number(rate), rateTyp] : []),
        c.status, c.submittedAtPak, c.submittedAtEst, todayIn(BUSINESS_TZ, c.createdAt), ...(actor.role === Role.AGENT ? [] : [c.recordingLink]),
      ].map(v => v ?? ''))
    }
    return { headers: header, rows: lines }
  }
}
