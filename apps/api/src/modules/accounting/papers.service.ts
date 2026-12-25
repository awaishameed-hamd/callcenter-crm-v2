import { Injectable, Logger, NotFoundException } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { EmailService } from '../email/email.service'
import { AccountingService } from './accounting.service'
import { FixedAssetsService } from './fixed-assets.service'
import { V, fail } from '../../common/utils/validate'
import { PKT_TZ, todayIn, dateOnly, fmtDateOnly, parseYmd, addDays, addMonths, monthEnd, ymd, diffDays } from '../../common/utils/time'
import { taxOn, kindProblem } from './tax'

const n = (v: unknown) => Number(v ?? 0)
const r2 = (v: number) => Math.round(v * 100) / 100
const EPS = 0.005
type B = Record<string, any>

/**
 * Sales and purchase papers (Phase 4). A quote becomes an invoice, a purchase order becomes one or more bills,
 * and a recurring template makes the same entry on a schedule. They are vouchers of their own types (QT, PO, RT)
 * that never post: their lines sit in `payload`, not in voucher_lines, so no ledger query can count them.
 */
const KINDS = {
  quote: { type: 'QT', form: 'invoice', partyTypes: ['customer', 'both'], who: 'customer', made: 'invoice', statuses: ['open', 'accepted', 'declined'] },
  order: { type: 'PO', form: 'bill',    partyTypes: ['supplier', 'both'], who: 'vendor',   made: 'bill',    statuses: ['open', 'closed'] },
} as const
type Kind = keyof typeof KINDS
const kindOf = (type: string): Kind => (type === 'QT' ? 'quote' : type === 'PO' ? 'order' : fail('That is not a quote or purchase order.'))

export const FREQS = ['weekly', 'monthly', 'quarterly', 'yearly'] as const
/** Or every so many days, `days:10` (user, 2026-12-25). */
type Freq = (typeof FREQS)[number] | `days:${number}`
const readFreq = (v: unknown, required = false): Freq | null | undefined => {
  if (typeof v !== 'string' || !v.startsWith('days:')) return V.oneOf(v, 'How often', FREQS, { required })
  if (!/^days:[1-9]\d{0,2}$/.test(v) || Number(v.slice(5)) > 365) fail('Type after how many days it repeats, from 1 to 365.')
  return v as Freq
}
/** The k-th date of a schedule from its first date; a month-end start keeps to month end (31 Jan, 28 Feb, 31 Mar). */
export function occurrence(start: string, freq: Freq, k: number) {
  if (freq === 'weekly') return addDays(start, 7 * k)
  if (freq.startsWith('days:')) return addDays(start, Number(freq.slice(5)) * k)
  const first = addMonths(start, k * (freq === 'monthly' ? 1 : freq === 'quarterly' ? 3 : 12))
  const { y, m } = parseYmd(first)
  return ymd(y, m, Math.min(parseYmd(start).d, parseYmd(monthEnd(first)).d))
}
type Repeat = { frequency: Freq; endDate: string | null; name: string | null }
type Template = { body: B; start: string; made: number; dueDays: number | null; lastError?: string | null }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

@Injectable()
export class PapersService {
  private log = new Logger(PapersService.name)
  constructor(private prisma: PrismaService, private acc: AccountingService, private fa: FixedAssetsService, private email: EmailService) {}

  private today() { return todayIn(PKT_TZ) }

  // ══ Quotes and purchase orders ═══════════════════════════════════════════════

  /** The lines a quote or order holds, checked as far as they can be before they become an invoice or bill. */
  private async readLines(b: B, form: string) {
    const raw: B[] = Array.isArray(b.lines) ? b.lines : []
    if (!raw.length) fail('Add at least one line.')
    if (raw.length > 200) fail('Keep it to 200 lines.')
    const id = (v: unknown, label: string) => V.str(v, label, { max: 40 }) ?? null
    const lines = raw.map((l, i) => ({
      accountId:    V.str(l?.accountId, `Line ${i + 1} account`, { required: true, max: 40 })!,
      amount:       r2(V.num(l?.amount, `Line ${i + 1} amount`, { required: true, min: 0.01, max: 1e12 })!),
      description:  V.str(l?.description, `Line ${i + 1} description`, { max: 500 }) ?? null,
      taxCodeId:    id(l?.taxCodeId, `Line ${i + 1} tax`),
      costCentreId: id(l?.costCentreId, `Line ${i + 1} cost centre`), projectId: id(l?.projectId, `Line ${i + 1} project`),
      locationId:   id(l?.locationId, `Line ${i + 1} location`), serviceId: id(l?.serviceId, `Line ${i + 1} service`),
      partyId:      id(l?.partyId, `Line ${i + 1} payee`),
    }))
    const accounts = await this.prisma.account.findMany({ where: { id: { in: [...new Set(lines.map(l => l.accountId))] } } })
    lines.forEach((l, i) => {
      const a = accounts.find(x => x.id === l.accountId)
      if (!a || !a.isPosting || !a.isActive) fail(`Line ${i + 1}: choose an account that takes entries.`)
      if (a.level3 === 'Accounts Receivable' || a.level3 === 'Accounts Payable') fail(`Line ${i + 1}: receivables and payables fill themselves.`)
    })
    const taxed = lines.filter(l => l.taxCodeId)
    const amountsAre = V.oneOf(b.amountsAre, 'Amounts are', ['exclusive', 'inclusive', 'none'] as const) ?? (taxed.length ? 'exclusive' : 'none')
    const codes = taxed.length ? await this.prisma.taxCode.findMany({ where: { id: { in: [...new Set(taxed.map(l => l.taxCodeId!))] } } }) : []
    let total = 0
    for (const l of lines) {
      const c = codes.find(x => x.id === l.taxCodeId)
      if (l.taxCodeId && (!c || !c.isActive)) fail('A tax code on the lines is switched off or gone.')
      if (c) {
        const bad = kindProblem(c, form)
        if (bad) fail(bad)
        if (amountsAre === 'none') fail('Amounts are out of scope of tax, so the lines cannot carry a tax code.')
        const t = taxOn(l.amount, n(c.rate), c.kind, amountsAre)
        total += t.net + t.tax
      } else total += l.amount
    }
    return { lines, amountsAre: taxed.length ? amountsAre : 'none', total: r2(total) }
  }

  private async paper(id: string) {
    const p = await this.prisma.voucher.findUnique({ where: { id }, include: { made: { select: { id: true, voucherNumber: true, date: true, total: true, status: true } } } })
    if (!p || (p.voucherType !== 'QT' && p.voucherType !== 'PO')) throw new NotFoundException('Quote or purchase order not found.')
    return p
  }

  /** What the list and screens show: an expired quote, a part-billed order. */
  private view(p: Prisma.VoucherGetPayload<{ include: { party: { select: { id: true; name: true; currency: true; email: true } }; made: { select: { id: true; voucherNumber: true; date: true; total: true; status: true } } } }>) {
    const kind = kindOf(p.voucherType)
    const made = p.made.filter(m => m.status === 'posted')
    const billed = r2(made.reduce((s, m) => s + n(m.total), 0)), total = n(p.total)
    const due = fmtDateOnly(p.dueDate)
    const status = kind === 'quote'
      ? (p.status === 'converted' ? 'Converted' : p.status === 'accepted' ? 'Accepted' : p.status === 'declined' ? 'Declined' : due && due < this.today() ? 'Expired' : 'Open')
      : (p.status === 'closed' || billed >= total - EPS ? 'Closed' : billed > EPS ? 'Partly billed' : 'Open')
    return {
      id: p.id, kind, number: p.voucherNumber, date: fmtDateOnly(p.date)!, dueDate: due, party: p.party, currency: p.currency,
      total, memo: p.memo, reference: p.referenceNumber, status, stored: p.status, sentAt: p.sentAt, sentTo: p.sentTo,
      billed, remaining: kind === 'order' ? r2(Math.max(0, total - billed)) : null,
      made: made.map(m => ({ id: m.id, number: m.voucherNumber, date: fmtDateOnly(m.date), total: n(m.total) })),
      editable: made.length === 0 && (kind === 'quote' ? p.status !== 'converted' : p.status === 'open'),
    }
  }

  private include = { party: { select: { id: true, name: true, currency: true, email: true } }, made: { select: { id: true, voucherNumber: true, date: true, total: true, status: true } } } as const

  async list(kind: Kind, q: B) {
    const rows = await this.prisma.voucher.findMany({
      where: { voucherType: KINDS[kind].type, ...(q.partyId ? { partyId: String(q.partyId) } : {}) },
      include: this.include, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], take: 2000,
    })
    return rows.map(r => this.view(r))
  }

  async show(id: string) {
    const p = await this.prisma.voucher.findUnique({ where: { id }, include: { ...this.include, party: true } })
    if (!p || (p.voucherType !== 'QT' && p.voucherType !== 'PO')) throw new NotFoundException('Quote or purchase order not found.')
    const body = (p.payload ?? {}) as B
    const lines: B[] = body.lines ?? []
    const [accounts, codes] = await Promise.all([
      this.prisma.account.findMany({ where: { id: { in: lines.map(l => l.accountId) } }, select: { id: true, accountCode: true, accountName: true } }),
      this.prisma.taxCode.findMany({ where: { id: { in: lines.map(l => l.taxCodeId).filter(Boolean) } }, select: { id: true, name: true, rate: true, kind: true } }),
    ])
    return {
      ...this.view(p as any), party: p.party, amountsAre: body.amountsAre ?? 'none',
      lines: lines.map(l => {
        const c = codes.find(x => x.id === l.taxCodeId)
        return { ...l, account: accounts.find(a => a.id === l.accountId) ?? null, taxCode: c ? { ...c, rate: n(c.rate) } : null }
      }),
    }
  }

  async save(actorId: string, kind: Kind, id: string | null, b: B) {
    const K = KINDS[kind]
    if (id) {
      const cur = await this.paper(id)
      if (cur.voucherType !== K.type) fail('That is not the same kind of paper.')
      if (!this.view({ ...cur, party: null } as any).editable) fail(`${cur.voucherNumber} already has ${K.made === 'invoice' ? 'an invoice' : 'bills'} made from it, so it cannot change.`)
    }
    const partyId = V.str(b.partyId, K.who === 'customer' ? 'Customer' : 'Vendor', { required: true, max: 40 })!
    const party = await this.prisma.accountingParty.findUnique({ where: { id: partyId } })
    if (!party || !(K.partyTypes as readonly string[]).includes(party.type)) fail(`Choose a ${K.who}.`)
    const date = V.date(b.date, 'Date', { required: true })!
    const dueDate = V.date(b.dueDate, kind === 'quote' ? 'Expiry date' : 'Delivery date') ?? null
    if (dueDate && dueDate < date) fail(kind === 'quote' ? 'The quote cannot expire before its date.' : 'Delivery cannot be before the order date.')
    const { lines, amountsAre, total } = await this.readLines(b, K.form)
    const data = {
      partyId, date: dateOnly(date), dueDate: dueDate ? dateOnly(dueDate) : null, currency: party!.currency, total,
      memo: V.str(b.memo, 'Memo', { max: 2000 }) ?? null, referenceNumber: V.str(b.referenceNumber, 'Reference', { max: 100 }) ?? null,
      payload: { lines, amountsAre } as Prisma.InputJsonValue,
    }
    return this.prisma.$transaction(async tx => id
      ? tx.voucher.update({ where: { id }, data })
      : tx.voucher.create({ data: { ...data, voucherType: K.type, voucherNumber: await this.acc.nextNumber(tx as any, K.type, parseYmd(date).y), status: 'open', createdById: actorId } }))
  }

  async setStatus(id: string, b: B) {
    const p = await this.paper(id), K = KINDS[kindOf(p.voucherType)]
    const status = V.oneOf(b.status, 'Status', K.statuses as readonly string[], { required: true })!
    if (p.status === 'converted') fail(`${p.voucherNumber} is already an invoice.`)
    return this.prisma.$transaction(tx => tx.voucher.update({ where: { id }, data: { status } }))
  }

  async remove(id: string) {
    const p = await this.paper(id)
    if (p.made.length) fail(`${p.voucherNumber} has ${p.voucherType === 'QT' ? 'an invoice' : 'bills'} made from it, so it stays. ${p.voucherType === 'PO' ? 'Close it instead.' : ''}`.trim())
    await this.prisma.$transaction(tx => tx.voucher.delete({ where: { id } }))
    return { deleted: true }
  }

  /** The invoice (or bill) as the form saved it, posted through the usual path and tied to the paper it came from. */
  async convert(actorId: string, id: string, b: B) {
    const p = await this.paper(id), kind = kindOf(p.voucherType), K = KINDS[kind]
    if (kind === 'quote' && p.status === 'converted') fail(`${p.voucherNumber} is already an invoice.`)
    if (kind === 'quote' && p.status === 'declined') fail(`${p.voucherNumber} was declined. Mark it open first.`)
    if (kind === 'order' && p.status === 'closed') fail(`${p.voucherNumber} is closed.`)
    if (kind === 'order' && p.made.filter(m => m.status === 'posted').reduce((s, m) => s + n(m.total), 0) >= n(p.total) - EPS) fail(`${p.voucherNumber} is fully billed.`)
    if (b.partyId !== p.partyId) fail(`The ${K.made} must be for the same ${K.who} as ${p.voucherNumber}.`)
    return this.acc.vouchersStore(actorId, { ...b, formType: K.form }, {
      after: async (tx: any, v: any) => {
        await tx.voucher.update({ where: { id: v.id }, data: { sourceId: p.id } })
        // Two people converting the same quote at once: only the first wins
        if (kind === 'quote' && !(await tx.voucher.updateMany({ where: { id: p.id, status: { in: ['open', 'accepted'] } }, data: { status: 'converted' } })).count) fail(`${p.voucherNumber} is already an invoice.`)
      },
    })
  }

  // ══ Recurring templates ══════════════════════════════════════════════════════

  /** The "Repeat" part of a form, checked before the entry is saved. */
  readRepeat(r: unknown): Repeat | null {
    if (!r || typeof r !== 'object') return null
    const o = r as B
    const frequency = readFreq(o.frequency, true)!
    return { frequency, endDate: V.date(o.endDate, 'End date') ?? null, name: V.str(o.name, 'Template name', { max: 120 }) ?? null }
  }

  /** Saved with the entry, in its transaction: the template repeats the entry as it was sent, from its own date. */
  async templateIn(tx: any, actorId: string, body: B, v: { id: string; date: Date; dueDate: Date | null; partyId: string | null; currency: string; total: unknown; memo: string | null }, r: Repeat) {
    const start = fmtDateOnly(v.date)!
    if (r.endDate && r.endDate <= start) fail('The repeat must end after the first date.')
    const { date: _d, dueDate: _due, attachments: _a, recurring: _r, ...rest } = body
    // Assets are bought once: a repeat never adds them again
    const lines = Array.isArray(rest.lines) ? rest.lines.map(({ assets: _x, assetsFor: _y, ...l }: B) => l) : rest.lines
    const tpl: Template = { body: { ...rest, lines }, start, made: 1, dueDays: v.dueDate ? diffDays(start, fmtDateOnly(v.dueDate)!) : null, lastError: null }
    const next = occurrence(start, r.frequency, 1)
    const rt = await tx.voucher.create({
      data: {
        voucherType: 'RT', voucherNumber: await this.acc.nextNumber(tx, 'RT', parseYmd(start).y), date: v.date, partyId: v.partyId, currency: v.currency,
        total: n(v.total), memo: r.name ?? v.memo, isRecurring: true, recurringFrequency: r.frequency, recurringEndDate: r.endDate ? dateOnly(r.endDate) : null,
        recurringNext: dateOnly(next), status: r.endDate && next > r.endDate ? 'ended' : 'active', payload: tpl as unknown as Prisma.InputJsonValue, createdById: actorId,
      },
    })
    await tx.voucher.update({ where: { id: v.id }, data: { sourceId: rt.id } })
  }

  async templates() {
    const rows = await this.prisma.voucher.findMany({
      where: { voucherType: 'RT' }, orderBy: [{ recurringNext: 'asc' }],
      include: { party: { select: { id: true, name: true } }, createdBy: { select: { displayName: true } }, made: { where: { status: 'posted' }, select: { id: true, date: true } } },
    })
    return rows.map(t => {
      const p = t.payload as unknown as Template
      const last = t.made.map(m => fmtDateOnly(m.date)!).sort().at(-1) ?? null
      return {
        id: t.id, number: t.voucherNumber, name: t.memo, formType: p.body?.formType, party: t.party, currency: t.currency, total: n(t.total),
        frequency: t.recurringFrequency, next: fmtDateOnly(t.recurringNext), endDate: fmtDateOnly(t.recurringEndDate), status: t.status,
        made: t.made.length, last, lastError: p.lastError ?? null, createdBy: t.createdBy?.displayName ?? null,
      }
    })
  }

  private async template(id: string) {
    const t = await this.prisma.voucher.findUnique({ where: { id } })
    if (!t || t.voucherType !== 'RT') throw new NotFoundException('Recurring template not found.')
    return t
  }

  /** A new schedule starts again from its next date (the made count restarts with it). */
  async templateSave(id: string, b: B) {
    const t = await this.template(id), p = t.payload as unknown as Template
    const frequency = readFreq(b.frequency) ?? (t.recurringFrequency as Freq)
    const next = V.date(b.next, 'Next date') ?? fmtDateOnly(t.recurringNext)!
    const endDate = b.endDate === undefined ? fmtDateOnly(t.recurringEndDate) : V.date(b.endDate, 'End date') ?? null
    if (endDate && endDate < next) fail('The repeat must end on or after the next date.')
    const name = b.name === undefined ? t.memo : V.str(b.name, 'Template name', { max: 120 }) ?? null
    const status = t.status === 'paused' ? 'paused' : 'active'
    return this.prisma.$transaction(tx => tx.voucher.update({
      where: { id },
      data: { memo: name, recurringFrequency: frequency, recurringNext: dateOnly(next), recurringEndDate: endDate ? dateOnly(endDate) : null, status, payload: { ...p, start: next, made: 0 } as unknown as Prisma.InputJsonValue },
    }))
  }

  async templateStatus(id: string, b: B) {
    const t = await this.template(id)
    const status = V.oneOf(b.status, 'Status', ['active', 'paused'] as const, { required: true })!
    if (t.status === 'ended') fail('This template has reached its end date. Set a new end date first.')
    return this.prisma.$transaction(tx => tx.voucher.update({ where: { id }, data: { status } }))
  }

  async templateDelete(id: string) {
    await this.template(id)
    await this.prisma.$transaction(tx => tx.voucher.delete({ where: { id } }))   // the entries it made stay; their link clears
    return { deleted: true }
  }

  /**
   * Makes the template's next entry. The template is moved on first (only if nobody else moved it), so two runs
   * can never make the same date twice; if the entry fails, the template goes back to that date with the reason.
   */
  async runOne(id: string, manual = false) {
    const t = await this.template(id)
    if (t.status !== 'active') { if (manual) fail(t.status === 'paused' ? 'This template is paused.' : 'This template has ended.'); return null }
    const p = t.payload as unknown as Template, freq = t.recurringFrequency as Freq
    const date = fmtDateOnly(t.recurringNext)!, end = fmtDateOnly(t.recurringEndDate)
    const after = occurrence(p.start, freq, p.made + 1)
    const claimed = await this.prisma.voucher.updateMany({
      where: { id, recurringNext: t.recurringNext, status: 'active' },
      data: { recurringNext: dateOnly(after), status: end && after > end ? 'ended' : 'active', payload: { ...p, made: p.made + 1, lastError: null } as unknown as Prisma.InputJsonValue },
    })
    if (!claimed.count) return null
    try {
      const body = { ...p.body, date, ...(p.dueDays !== null && p.dueDays !== undefined ? { dueDate: addDays(date, p.dueDays) } : {}) }
      return await this.acc.vouchersStore(t.createdById as string, body, { after: async (tx: any, v: any) => { await tx.voucher.update({ where: { id: v.id }, data: { sourceId: id } }) } })
    } catch (e: any) {
      const raw = String(e?.response?.message ?? e?.message ?? e), lock = raw.match(/BOOKS_LOCKED:(\d{4}-\d{2}-\d{2})/)
      const reason = lock ? `The books are locked up to ${lock[1]}.` : (raw.split('\n').map(s => s.trim()).filter(Boolean).at(-1) ?? raw).slice(0, 300)
      await this.prisma.voucher.updateMany({ where: { id, recurringNext: dateOnly(after) }, data: { recurringNext: t.recurringNext, status: 'active', payload: { ...p, lastError: reason } as unknown as Prisma.InputJsonValue } })
      if (manual) throw e
      this.log.warn(`${t.voucherNumber} could not make ${date}: ${reason}`)
      return null
    }
  }

  /** Every template due by today, catching up at most 53 missed dates each night (a year of weeks). */
  async runDue(today = this.today()) {
    const due = await this.prisma.voucher.findMany({ where: { voucherType: 'RT', status: 'active', recurringNext: { lte: dateOnly(today) } }, select: { id: true } })
    let made = 0
    for (const { id } of due) {
      for (let i = 0; i < 53; i++) {
        const t = await this.prisma.voucher.findUnique({ where: { id }, select: { status: true, recurringNext: true } })
        if (!t || t.status !== 'active' || !t.recurringNext || fmtDateOnly(t.recurringNext)! > today) break
        if (!(await this.runOne(id))) break
        made++
      }
    }
    return { made }
  }

  @Cron('0 40 1 * * *', { timeZone: PKT_TZ })
  async nightly() {
    try { const r = await this.runDue(); if (r.made) this.log.log(`Recurring: made ${r.made} entries`) } catch (e: any) { this.log.error(`Recurring run failed: ${e?.message ?? e}`) }
  }

  @Cron('0 0 10 * * *', { timeZone: PKT_TZ })
  async morning() {
    try { const r = await this.autoRemind(); if (r.sent) this.log.log(`Reminders: sent ${r.sent}`) } catch (e: any) { this.log.error(`Reminders failed: ${e?.message ?? e}`) }
  }

  // ══ Email and reminders ══════════════════════════════════════════════════════

  private recipients(v: unknown) {
    const list = (Array.isArray(v) ? v : String(v ?? '').split(/[,;\s]+/)).map(x => String(x).trim().toLowerCase()).filter(Boolean)
    if (!list.length) fail('Enter who it goes to.')
    if (list.length > 5) fail('Send it to at most 5 addresses.')
    const bad = list.find(x => !EMAIL.test(x))
    if (bad) fail(`${bad} is not an email address.`)
    return [...new Set(list)]
  }

  private async company() {
    const s = await this.fa.settings()
    return { name: s.companyName || 'Meta Voice', email: s.email, reminderDays: s.reminderDays }
  }

  /** An invoice, credit note, receipt, quote, order or statement, built as a PDF on the screen and sent from here. */
  async send(actorId: string, b: B) {
    if (!this.email.enabled) fail('Email is not set up on this server.')
    const to = this.recipients(b.to)
    const subject = V.str(b.subject, 'Subject', { required: true, max: 200 })!
    const message = V.str(b.message, 'Message', { required: true, max: 5000 })!
    const pdf = V.str(b.pdf, 'PDF', { max: 1_000_000 }) ?? null
    if (pdf && !/^[A-Za-z0-9+/]+=*$/.test(pdf)) fail('The PDF did not come through. Try again.')
    const filename = (V.str(b.filename, 'File name', { max: 120 }) ?? 'document.pdf').replace(/[^\w .()-]/g, '').replace(/(\.pdf)?$/i, '.pdf')
    const voucherId = V.str(b.voucherId, 'Entry', { max: 40 }) ?? null
    if (voucherId) {
      const v = await this.prisma.voucher.findUnique({ where: { id: voucherId }, select: { voucherType: true } })
      if (!v || v.voucherType === 'RT') throw new NotFoundException('Entry not found.')
    }
    const me = b.copyMe === false ? null : await this.prisma.user.findUnique({ where: { id: actorId }, select: { email: true } })
    const co = await this.company()
    try {
      await this.email.sendDocument({ to, cc: me?.email && !to.includes(me.email.toLowerCase()) ? [me.email] : [], replyTo: co.email, subject, message, company: co.name, attachment: pdf ? { filename, content: pdf } : null })
    } catch { fail('The email could not be sent. Check the address and try again.') }
    if (voucherId) await this.prisma.$transaction(tx => tx.voucher.update({ where: { id: voucherId }, data: { sentAt: new Date(), sentTo: to.join(', ') } }))
    return { sentTo: to }
  }

  private async openInvoice(id: string) {
    const v = await this.prisma.voucher.findUnique({ where: { id }, include: { party: true, appliedFrom: { include: { payment: { select: { status: true } } } } } })
    if (!v || v.voucherType !== 'INV' || v.status !== 'posted') throw new NotFoundException('Invoice not found.')
    const open = r2(n(v.total) - v.appliedFrom.filter(a => a.payment.status === 'posted').reduce((s, a) => s + n(a.amount), 0))
    return { v, open }
  }

  private reminderText(co: string, v: { voucherNumber: string; currency: string; dueDate: Date | null; total: unknown }, party: string, open: number) {
    const money = (x: number) => `${v.currency} ${x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    const due = fmtDateOnly(v.dueDate)
    const late = due ? diffDays(due, this.today()) : 0
    return {
      subject: `Payment reminder: invoice ${v.voucherNumber}`,
      message: [`Dear ${party},`, `This is a friendly reminder that invoice ${v.voucherNumber} for ${money(n(v.total))}${due ? ` was due on ${due}${late > 0 ? `, ${late} day${late === 1 ? '' : 's'} ago` : ''}` : ''}. ${money(open)} is still open.`,
        'If you have already paid, thank you, and please ignore this message. Otherwise we would be grateful for payment at your earliest convenience.', `Regards,\n${co}`].join('\n\n'),
    }
  }

  /** A reminder for one overdue invoice, to the customer's email (or the address given). */
  async remind(actorId: string, id: string, b: B) {
    if (!this.email.enabled) fail('Email is not set up on this server.')
    const { v, open } = await this.openInvoice(id)
    if (open <= EPS) fail(`${v.voucherNumber} is paid.`)
    const to = this.recipients(b.to ?? v.party?.email ?? fail(`Add an email address to ${v.party?.name ?? 'the customer'} first.`))
    const co = await this.company()
    const t = this.reminderText(co.name, v, v.party?.name ?? 'Customer', open)
    try { await this.email.sendDocument({ to, replyTo: co.email, company: co.name, ...t }) } catch { fail('The reminder could not be sent. Check the address and try again.') }
    await this.prisma.$transaction(tx => tx.voucher.update({ where: { id }, data: { remindedAt: new Date() } }))
    return { sentTo: to }
  }

  /** Settings > reminders: each overdue invoice gets one email the set number of days after it falls due. */
  async autoRemind(today = this.today()) {
    const co = await this.company()
    if (!co.reminderDays || !this.email.enabled) return { sent: 0 }
    const list = await this.prisma.voucher.findMany({
      // Only invoices that reached the day in the last week: switching reminders on never mails a backlog of old ones
      where: { voucherType: 'INV', status: 'posted', remindedAt: null, dueDate: { gte: dateOnly(addDays(today, -co.reminderDays - 7)), lte: dateOnly(addDays(today, -co.reminderDays)) }, party: { email: { not: null } } },
      include: { party: true, appliedFrom: { include: { payment: { select: { status: true } } } } }, take: 100, orderBy: { dueDate: 'asc' },
    })
    let sent = 0
    for (const v of list) {
      const open = r2(n(v.total) - v.appliedFrom.filter(a => a.payment.status === 'posted').reduce((s, a) => s + n(a.amount), 0))
      if (open <= EPS || !v.party?.email || !EMAIL.test(v.party.email)) continue
      // Marked first, so a crash mid-send never emails the same customer twice
      if (!(await this.prisma.voucher.updateMany({ where: { id: v.id, remindedAt: null }, data: { remindedAt: new Date() } })).count) continue
      try { await this.email.sendDocument({ to: [v.party.email], replyTo: co.email, company: co.name, ...this.reminderText(co.name, v, v.party.name, open) }); sent++ }
      catch { this.log.warn(`Reminder for ${v.voucherNumber} not sent`) }
    }
    return { sent }
  }
}
