import { Injectable, NotFoundException } from '@nestjs/common'
import { CustomerStatus, Role, UNVERIFIED_STATUSES, fullName } from '@crm/shared'
import { PrismaService } from '../prisma/prisma.service'
import { V, fail } from '../../common/utils/validate'
import { BUSINESS_TZ, addDays, dayRangeUtc, todayIn } from '../../common/utils/time'
import { clientSnapshot } from './customers.service'

type Actor = { id: string; role: Role }

/** One line of the imported sheet, as the browser read it. */
type InRow = { row: number; phone: string; rate: string | null; date: string | null }

export type RowState =
  | 'ready'            // will be final approved
  | 'no_rate'          // matched, but a variable client needs a rate above 0
  | 'multiple'         // several waiting sales share these digits; the director picks one
  | 'similar'          // no sale has this number, but waiting ones come close; the director accepts one
  | 'not_found'        // no sale of the picked lines has this number
  | 'invalid_phone'    // fewer than the first 6 digits
  | 'already'          // the sale is already final approved
  | 'waiting_manager'  // the sale has not been manager approved yet
  | 'rejected'         // the sale was rejected
  | 'duplicate'        // an earlier row already took this sale

const MAX_ROWS = 5000
const RECENT_DAYS = 60
const CLOSE = 70   // percent of the number that must agree before a sale is offered as a close match
const STATUS_TEXT: Record<string, string> = {
  [CustomerStatus.DISAPPROVED]: 'Rejected by Manager',
  [CustomerStatus.FINAL_DISAPPROVED]: 'Final Rejected',
  [CustomerStatus.AGENT_REJECTED]: 'Rejected by Agent',
}

/** Drops the country code or leading 0 in front of a 10 digit number: "+1 478...", "0092 340...", "0340...". */
const local = (s: string) => s.replace(/^(?:0{0,2}(?:1|92)|0)(?=[\d?]{10}$)/, '')

/** A stored phone as its digits, however it was typed: "+1 (478) 836-1234" → "4788361234". */
export function phoneDigits(p?: string | null): string {
  return local((p ?? '').replace(/\D/g, ''))
}

/**
 * A phone from a client report as a pattern, "?" for each hidden digit: "(478) 836-XXXX" →
 * "478836????". Null unless the first 6 digits are all there; the rest may be digits or masks.
 */
export function phonePattern(raw: string): string | null {
  const s = local(String(raw ?? '').replace(/[xX*#•]/g, '?').replace(/[^\d?]/g, ''))
  if (s.length < 6 || s.length > 12 || !/^\d{6}/.test(s)) return null
  return s
}

export function phoneMatches(pattern: string, digits: string): boolean {
  if (digits.length < pattern.length) return false
  for (let i = 0; i < pattern.length; i++) if (pattern[i] !== '?' && pattern[i] !== digits[i]) return false
  return true
}

/**
 * How much of a phone number is confirmed, in percent. Each digit that is hidden, wrong, missing, extra
 * or swapped with its neighbour takes its share off: one wrong digit of ten is 90, "478836????" is 60.
 */
export function phoneMatch(pattern: string, digits: string): number {
  const shown = pattern.replace(/\?/g, '').length
  if (phoneMatches(pattern, digits)) return Math.round((100 * shown) / digits.length)
  // Edit distance, a swap of two neighbours counted once
  const d = Array.from({ length: pattern.length + 1 }, (_, i) => Array.from({ length: digits.length + 1 }, (_, j) => (i && j ? 0 : i + j)))
  for (let i = 1; i <= pattern.length; i++) for (let j = 1; j <= digits.length; j++) {
    const same = pattern[i - 1] === '?' || pattern[i - 1] === digits[j - 1]
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (same ? 0 : 1))
    if (i > 1 && j > 1 && pattern[i - 1] === digits[j - 2] && pattern[i - 2] === digits[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
  }
  const all = Math.max(pattern.length, digits.length)
  return Math.max(0, Math.round((100 * (all - (pattern.length - shown) - d[pattern.length][digits.length])) / all))
}

/** "$25.50", "25.5", 25.5 → 25.5; "", "-" → null; anything else → NaN. */
export function parseRate(raw: unknown): number | null {
  const s = String(raw ?? '').replace(/[$,\s]/g, '')
  if (s === '' || s === '-') return null
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 ? n : NaN
}

/** "2026-11-09 18:41", "11/9/2026" (US order) → "2026-11-09"; null when not a date. */
export function parseCallDate(raw: unknown): string | null {
  const s = String(raw ?? '').trim()
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/.exec(s)
  if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`
  return null
}

@Injectable()
export class FinalBatchService {
  constructor(private prisma: PrismaService) {}

  /** The picked lines by id: one report can cover several lines, of one client or more (user, 2026-12-25). */
  private async lines(picked: unknown) {
    const ids = [...new Set((Array.isArray(picked) ? picked : [picked]).map(v => V.str(v, 'Line', { required: true })!))]
    if (!ids.length) fail('Pick at least one line.')
    const lines = await this.prisma.client.findMany({
      where: { id: { in: ids } },
      select: { id: true, companyName: true, didCode: true, rateType: true, rateOfSaleAmount: true },
    })
    if (lines.length !== ids.length) throw new NotFoundException('Line not found.')
    return new Map(lines.map(l => [l.id, l]))
  }

  private async client(id: unknown) { return [...(await this.lines(id)).values()][0] }

  /**
   * Matches each row of the imported sheet to the sales of the picked lines and says what approving
   * would do. Nothing is saved here; the director reviews the sheet first.
   */
  async preview(_actor: Actor, b: Record<string, any>) {
    const lines = await this.lines(b.clientIds)
    const rows = this.readRows(b.rows)

    const sales = await this.prisma.customer.findMany({
      where:  { clientId: { in: [...lines.keys()] }, status: { notIn: UNVERIFIED_STATUSES } },
      select: {
        id: true, clientId: true, firstName: true, midName: true, lastName: true, phone: true, status: true, createdAt: true,
        agent: { select: { displayName: true, firstName: true, midName: true, lastName: true } },
      },
      orderBy: { createdAt: 'asc' },
    })
    type Sale = (typeof sales)[number] & { digits: string; day: string }
    const byPrefix = new Map<string, Sale[]>()
    const byPart = new Map<string, Sale[]>()   // by area code and by last 4 digits, for the close matches
    const add = (m: Map<string, Sale[]>, key: string, s: Sale) => { const l = m.get(key); if (l) l.push(s); else m.set(key, [s]) }
    const lite = (s: Sale, pattern: string) => ({
      id: s.id, clientId: s.clientId, name: fullName(s), phone: s.phone, status: s.status, saleDate: s.day, agent: fullName(s.agent),
      match: phoneMatch(pattern, s.digits),
    })

    const claimed = new Map<string, number>()   // sale id → the row that took it
    const out: any[] = new Array(rows.length)
    const later: { i: number; open: Sale[]; others: number }[] = []
    const missed: number[] = []
    // A masked number can only be trusted when no other recent sale shares its digits: a row whose
    // sale was approved earlier must not slide onto a different waiting sale. Sales older than this
    // (and not still waiting) no longer count, or every busy area code would need a pick.
    const recentCut = new Date(Date.now() - RECENT_DAYS * 86_400_000)
    for (const row of sales) {
      const digits = phoneDigits(row.phone)
      if (digits.length < 6) continue
      const s = { ...row, digits, day: todayIn(BUSINESS_TZ, row.createdAt) }
      add(byPrefix, digits.slice(0, 6), s)
      if (s.status === CustomerStatus.APPROVED || s.createdAt >= recentCut) { add(byPart, `a${digits.slice(0, 3)}`, s); add(byPart, `z${digits.slice(-4)}`, s) }
    }

    const settle = (i: number, sale: Sale) => {
      const r = rows[i]
      claimed.set(sale.id, r.row)
      const client = lines.get(sale.clientId!)!, variable = client.rateType === 'variable'
      const rate = variable ? parseRate(r.rate) : client.rateOfSaleAmount === null ? null : Number(client.rateOfSaleAmount)
      const rateOk = !variable || (rate !== null && !Number.isNaN(rate) && rate > 0)
      out[i] = {
        ...out[i], customer: lite(sale, out[i].pattern), rate: rateOk ? rate : null,
        state: rateOk ? 'ready' : 'no_rate',
        message: rateOk ? 'Ready to approve' : rate === null ? 'Rate is missing' : Number.isNaN(rate) ? 'Rate is not a number' : 'Rate is 0',
      }
    }

    // The row's sale is not waiting for final approval: say where it stands
    const closed = (i: number, s: Sale) => {
      const done = s.status === CustomerStatus.FINAL_APPROVED, waiting = s.status === CustomerStatus.PENDING
      out[i] = {
        ...out[i], customer: lite(s, out[i].pattern),
        state:   done ? 'already' : waiting ? 'waiting_manager' : 'rejected',
        message: done ? 'Already final approved' : waiting ? 'Not manager approved yet' : `${STATUS_TEXT[s.status] ?? 'Rejected'} in our record`,
      }
    }

    // First pass: rows with one possible sale (or one left after the call date) take it, in sheet order
    rows.forEach((r, i) => {
      const pattern = phonePattern(r.phone)
      const date = parseCallDate(r.date)
      out[i] = { row: r.row, pattern, date }
      if (!pattern) { out[i] = { ...out[i], state: 'invalid_phone', message: 'Needs at least the first 6 digits' }; return }
      const found = (byPrefix.get(pattern.slice(0, 6)) ?? []).filter(s => phoneMatches(pattern, s.digits))
      if (!found.length) { out[i] = { ...out[i], state: 'not_found', message: 'Not in our record' }; missed.push(i); return }
      const open = found.filter(s => s.status === CustomerStatus.APPROVED)
      if (!open.length) {
        closed(i, found.find(s => s.status === CustomerStatus.FINAL_APPROVED) ?? found.find(s => s.status === CustomerStatus.PENDING) ?? found[0])
        return
      }
      if (!open.some(s => !claimed.has(s.id))) { out[i] = { ...out[i], customer: lite(open[0], pattern), state: 'duplicate', message: `Same sale as row ${claimed.get(open[0].id)}` }; return }

      // The sales this row could mean; the call date narrows them when it can
      let pool = found.filter(s => !claimed.has(s.id) && (s.status === CustomerStatus.APPROVED || s.createdAt >= recentCut))
      if (date) {
        const near = pool.filter(s => s.day >= addDays(date, -1) && s.day <= addDays(date, 1))
        if (near.length) pool = near
      }
      if (pool.length === 1 && pool[0].status !== CustomerStatus.APPROVED) { closed(i, pool[0]); return }
      if (pool.length === 1) { settle(i, pool[0]); return }
      const waitingPool = pool.filter(s => s.status === CustomerStatus.APPROVED)
      later.push({ i, open: waitingPool.length ? waitingPool : open, others: pool.length - waitingPool.length })
    })

    // Second pass: rows that matched several sales, without the ones other rows took
    for (const { i, open, others } of later) {
      const free = open.filter(s => !claimed.has(s.id))
      if (free.length === 1 && !others) settle(i, free[0])
      else if (!free.length) out[i] = { ...out[i], customer: lite(open[0], out[i].pattern), state: 'duplicate', message: `Same sale as row ${claimed.get(open[0].id)}` }
      else {
        const what = `${free.length} waiting sale${free.length === 1 ? '' : 's'}${others ? ` and ${others} other recent sale${others === 1 ? '' : 's'}` : ''}`
        out[i] = { ...out[i], state: 'multiple', options: free.map(s => lite(s, out[i].pattern)), message: `${what} start with these digits; pick the right one` }
      }
    }

    // Third pass: numbers nobody has, against the free sales that differ by a digit or so. Only offered,
    // never taken: the director accepts. A sale already dealt with counts from 90 percent up.
    // shortcut: a number wrong in both its area code and its last 4 digits is not looked for, scan every sale if that is ever needed
    for (const i of missed) {
      const { pattern, date } = out[i] as { pattern: string; date: string | null }
      const onDay = (s: Sale) => Number(!!date && s.day >= addDays(date, -1) && s.day <= addDays(date, 1))
      const near = [...new Set([...(byPart.get(`a${pattern.slice(0, 3)}`) ?? []), ...(byPart.get(`z${pattern.slice(-4)}`) ?? [])])]
        .filter(s => !claimed.has(s.id))
        .map(s => ({ s, match: phoneMatch(pattern, s.digits) }))
        .filter(x => x.match >= (x.s.status === CustomerStatus.APPROVED ? CLOSE : 90))
        .sort((x, y) => y.match - x.match || onDay(y.s) - onDay(x.s))
      if (!near.length) continue
      if (near[0].s.status !== CustomerStatus.APPROVED) { closed(i, near[0].s); continue }
      out[i] = {
        ...out[i], state: 'similar', message: 'No sale has this exact number; check the close one',
        options: near.filter(x => x.s.status === CustomerStatus.APPROVED).slice(0, 8).map(x => lite(x.s, pattern)),
      }
    }

    return {
      clients: [...lines.values()].map(l => ({ id: l.id, companyName: l.companyName, didCode: l.didCode, rateType: l.rateType, rate: l.rateOfSaleAmount === null ? null : Number(l.rateOfSaleAmount) })),
      rows: out,
    }
  }

  /** Final approves the sales the director confirmed, each under its own line's terms (its rate, on variable lines). */
  async approve(actor: Actor, b: Record<string, any>) {
    const lines = await this.lines(b.clientIds)
    if (!Array.isArray(b.items) || !b.items.length) fail('Pick at least one sale to approve.')
    if (b.items.length > MAX_ROWS) fail(`At most ${MAX_ROWS} sales at a time.`)
    const items = new Map<string, unknown>()
    for (const it of b.items as any[]) {
      const id = V.str(it?.customerId, 'Sale', { required: true })!
      if (items.has(id)) fail('The same sale is listed twice.')
      items.set(id, it?.rate)
    }

    const now = new Date()
    const sales = await this.prisma.customer.findMany({ where: { id: { in: [...items.keys()] }, clientId: { in: [...lines.keys()] } }, select: { id: true, clientId: true } })
    const results = await this.prisma.$transaction(sales.map(s => {
      const line = lines.get(s.clientId!)!
      return this.prisma.customer.updateMany({
        where: { id: s.id, clientId: line.id, status: CustomerStatus.APPROVED },
        data: {
          status: CustomerStatus.FINAL_APPROVED, directorId: actor.id, finalApprovedAt: now, ...clientSnapshot(line),
          ...(line.rateType === 'variable' ? { saleRateAmount: V.num(items.get(s.id), 'Rate', { required: true, min: 0.01 }) } : {}),
        },
      })
    }))
    const approvedIds = sales.filter((_, i) => results[i].count === 1).map(s => s.id)
    const skipped = items.size - approvedIds.length
    return {
      approved: approvedIds.length, skipped, approvedIds,
      message: `${approvedIds.length} sale${approvedIds.length === 1 ? '' : 's'} final approved${skipped ? `; ${skipped} skipped because someone else already acted on them` : ''}.`,
    }
  }

  /** The client's sales waiting on final approval, by sale date (US business day), for Batch Reject. */
  async pending(_actor: Actor, q: Record<string, string | undefined>) {
    const client = await this.client(q.clientId)
    const from = V.date(q.dateFrom, 'From date', { required: true })!
    const to   = V.date(q.dateTo, 'To date', { required: true })!
    if (from > to) fail('From date must be on or before To date.')
    const rows = await this.prisma.customer.findMany({
      where:   { clientId: client.id, status: CustomerStatus.APPROVED, createdAt: dayRangeUtc(from, to, BUSINESS_TZ) },
      select:  {
        id: true, firstName: true, midName: true, lastName: true, phone: true, verticalType: true, createdAt: true, submittedAtEst: true,
        agent: { select: { displayName: true, firstName: true, midName: true, lastName: true } },
      },
      orderBy: { createdAt: 'asc' },
      take:    MAX_ROWS,
    })
    return rows.map(r => ({
      id: r.id, name: fullName(r), phone: r.phone, verticalType: r.verticalType, agent: fullName(r.agent),
      saleDate: todayIn(BUSINESS_TZ, r.createdAt), saleTimeEst: r.submittedAtEst,
    }))
  }

  /** Final rejects the picked sales ("Rejected by Client", as a single final reject does). */
  async reject(actor: Actor, b: Record<string, any>) {
    const client = await this.client(b.clientId)
    if (!Array.isArray(b.ids) || !b.ids.length) fail('Pick at least one sale to reject.')
    if (b.ids.length > MAX_ROWS) fail(`At most ${MAX_ROWS} sales at a time.`)
    const ids = [...new Set((b.ids as unknown[]).map(v => V.str(v, 'Sale', { required: true })!))]
    const res = await this.prisma.customer.updateMany({
      where: { id: { in: ids }, clientId: client.id, status: CustomerStatus.APPROVED },
      data: {
        status: CustomerStatus.FINAL_DISAPPROVED, directorId: actor.id,
        reason: 'Rejected by Client', finalNote: 'Rejected by Client', finalDisapprovedAt: new Date(),
        ...clientSnapshot(client),
      },
    })
    const skipped = ids.length - res.count
    return {
      rejected: res.count, skipped,
      message: `${res.count} sale${res.count === 1 ? '' : 's'} final rejected${skipped ? `; ${skipped} skipped because someone else already acted on them` : ''}.`,
    }
  }

  private readRows(v: unknown): InRow[] {
    if (!Array.isArray(v) || !v.length) fail('The sheet has no rows to check.')
    if (v.length > MAX_ROWS) fail(`The sheet has more than ${MAX_ROWS} rows. Split it into smaller files.`)
    return (v as any[]).map((r, i) => ({
      row:   Number.isInteger(r?.row) ? r.row : i + 2,
      phone: String(r?.phone ?? '').slice(0, 40),
      rate:  r?.rate === null || r?.rate === undefined ? null : String(r.rate).slice(0, 30),
      date:  r?.date === null || r?.date === undefined ? null : String(r.date).slice(0, 40),
    }))
  }
}
