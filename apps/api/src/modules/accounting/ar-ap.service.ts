import { Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { AccountingService, toPkr } from './accounting.service'
import { V, fail } from '../../common/utils/validate'
import { isWht, taxOn } from './tax'
import { readPicks, recordWithheld, sectionLabel, workOutOrFail, type Worked } from './withholding'
import { PKT_TZ, todayIn, dateOnly, fmtDateOnly, diffDays, parseYmd, addDays, addMonths, monthStart } from '../../common/utils/time'

/**
 * Receivables and payables the QuickBooks Online way, on top of the vouchers (so the ledger, trial
 * balance and reports need nothing extra):
 *   Invoice (INV)          Dr Accounts Receivable   Cr income        (accounting.service, form "invoice")
 *   Receive payment (RP)   Dr Undeposited Funds or a bank   Cr Accounts Receivable, applied to invoices
 *   Credit memo (CM)       Dr bad debts, sales returns or the income itself   Cr Accounts Receivable, applied to
 *                          invoices or kept as the customer's credit (user, 2026-12-19). Its paymentMethod holds the reason.
 *   Bad debt write-off (WO) Dr Bad Debts   Cr Accounts Receivable, wholly on invoices (user, 2026-12-23)
 *   Bank deposit (DEP)     Dr bank   Cr Undeposited Funds (the payments it takes) and any other lines
 *   Bill (BILL)            Dr expense   Cr Accounts Payable              (accounting.service, form "bill")
 *   Bill payment (BP)      Dr Accounts Payable   Cr bank or cash, applied to bills
 *   Vendor credit (VC)     Dr Accounts Payable   Cr written back, discount received or the expense itself, applied to bills
 *                          or kept as credit with the vendor (user, 2026-12-23). Its paymentMethod holds the reason.
 * An invoice's open balance is its total less what posted payments apply to it. Foreign-currency
 * documents settle at their own rate; the gap to the payment's rate is booked as an exchange gain or
 * loss (a journal linked to the payment).
 */

type Tx = Prisma.TransactionClient
export type Side = 'customer' | 'vendor'
type App = { targetId: string; amount: number }
/** Tax withheld on a payment: the code and the amount, in the payment's currency. */
type Wht = { code: { id: string; name: string; section: string | null; accountId: string }; amount: number }
type PaymentLike = { id: string; voucherNumber: string; voucherType: string; partyId: string | null; currency: string; exchangeRate: Prisma.Decimal | number; total: Prisma.Decimal | number; date: Date }

const n = (v: unknown) => Number(v ?? 0)
const r2 = (v: number) => Math.round(v * 100) / 100
const EPS = 0.005

const SIDES = {
  customer: { doc: 'INV',  pay: 'RP', credits: ['RP', 'CM', 'WO'], control: 'ar', partyTypes: ['customer', 'both'], docName: 'invoice', partyName: 'Customer' },
  vendor:   { doc: 'BILL', pay: 'BP', credits: ['BP', 'VC'], control: 'ap', partyTypes: ['supplier', 'both'], docName: 'bill',    partyName: 'Vendor' },
} as const
/** What a payment put into Undeposited Funds, in its own currency: its total less any tax withheld. */
const ufAmount = (v: { currency: string; total: Prisma.Decimal | number; lines: { debitPkr: Prisma.Decimal | number; foreignDebit: Prisma.Decimal | number | null }[] }) =>
  v.currency === 'PKR' ? v.lines.reduce((s, l) => s + Number(l.debitPkr), 0) : v.lines.reduce((s, l) => s + Number(l.foreignDebit ?? 0), 0) || Number(v.total)
const sideOf = (type: string): Side => (type === 'BILL' || type === 'BP' || type === 'VC' ? 'vendor' : 'customer')
/** What can settle a document: a payment, or a credit memo. */
const isCredit = (side: Side, type: string) => (SIDES[side].credits as readonly string[]).includes(type)
const REASONS = { customer: ['Bad debt', 'Sales return', 'Invoice reversal', 'Discount or allowance', 'Other'], vendor: ['Bill forgiven', 'Purchase return', 'Bill reversal', 'Discount received', 'Other'] }

const DOC_INCLUDE = {
  party:          { select: { id: true, name: true, currency: true } },
  paymentAccount: { select: { id: true, accountName: true } },
  deposit:        { select: { id: true, voucherNumber: true, status: true } },
  appliedFrom:    { include: { payment: { select: { id: true, voucherNumber: true, voucherType: true, date: true, status: true } } } },
  applications:   { include: { target:  { select: { id: true, voucherNumber: true, date: true, status: true } } } },
  lines:          { where: { isTax: false, taxAmount: { not: null } }, select: { taxAmount: true } },   // on a payment: the tax withheld, stored negative on its control line
} satisfies Prisma.VoucherInclude
type Doc = Prisma.VoucherGetPayload<{ include: typeof DOC_INCLUDE }>
export type DocRow = ReturnType<typeof shape>

/** One document as the centres show it, with its open balance and QuickBooks status. */
function shape(v: Doc, today: string, ufId: string | null) {
  const total = n(v.total)
  const paidBy = v.appliedFrom.filter(a => a.payment.status === 'posted')
  const applied = r2(paidBy.reduce((s, a) => s + n(a.amount), 0))
  const used = r2(v.applications.reduce((s, a) => s + n(a.amount), 0))
  const isDoc = v.voucherType === 'INV' || v.voucherType === 'BILL'
  const isPay = isCredit(sideOf(v.voucherType), v.voucherType)
  const live = v.status === 'posted'
  const open = isDoc && live ? r2(total - applied) : 0
  const due = fmtDateOnly(v.dueDate)
  const overdue = isDoc && open > EPS && !!due && due < today
  const undeposited = !!ufId && v.paymentAccountId === ufId && !(v.deposit && v.deposit.status === 'posted')
  const status =
    v.status === 'reversed' ? 'Voided' :
    isDoc ? (open <= EPS ? (paidBy.every(a => a.payment.voucherType === 'WO') ? 'Written off' : paidBy.every(a => ['CM', 'VC', 'WO'].includes(a.payment.voucherType)) ? 'Credited' : 'Paid') : overdue ? 'Overdue' : applied > EPS ? 'Partially paid' : 'Open') :
    v.voucherType === 'RP' ? (undeposited ? 'Undeposited' : 'Deposited') :
    v.voucherType === 'WO' ? 'Written off' :
    v.voucherType === 'CM' || v.voucherType === 'VC' ? (total - used <= EPS ? 'Applied' : used > EPS ? 'Partially applied' : 'Unapplied') :
    v.voucherType === 'BP' ? 'Paid' :
    v.voucherType === 'DEP' ? 'Deposited' : 'Posted'
  return {
    id: v.id, number: v.voucherNumber, type: v.voucherType, date: fmtDateOnly(v.date)!, dueDate: due,
    party: v.party, currency: v.currency, exchangeRate: n(v.exchangeRate), total, open, applied, status,
    withheld: v.voucherType === 'RP' || v.voucherType === 'BP' ? r2(Math.abs(v.lines.reduce((s, l) => s + n(l.taxAmount ?? 0), 0))) : 0,
    unapplied: isPay && live ? r2(total - used) : 0,
    daysOverdue: overdue ? diffDays(due!, today) : 0,
    memo: v.memo, reference: v.referenceNumber, method: v.paymentMethod,
    account: v.paymentAccount?.accountName ?? null,
    deposit: v.deposit?.status === 'posted' ? { id: v.deposit.id, number: v.deposit.voucherNumber } : null,
    // An invoice lists the payments on it; a payment lists the invoices it pays
    links: isDoc
      ? paidBy.map(a => ({ applicationId: a.id, id: a.payment.id, number: a.payment.voucherNumber, date: fmtDateOnly(a.payment.date), amount: n(a.amount) }))
      : v.applications.map(a => ({ applicationId: a.id, id: a.target.id, number: a.target.voucherNumber, date: fmtDateOnly(a.target.date), amount: n(a.amount) })),
  }
}

const sum = <T>(list: T[], f: (x: T) => number) => r2(list.reduce((s, x) => s + f(x), 0))
const inPkr = (d: DocRow, amount: number) => toPkr(amount, d.exchangeRate)

@Injectable()
export class ArApService {
  constructor(private prisma: PrismaService, private acc: AccountingService) {}

  private today() { return todayIn(PKT_TZ) }
  private async ufId() { return (await this.acc.findSystemAccount('uf'))?.id ?? null }

  async rows(where: Prisma.VoucherWhereInput, orderBy: Prisma.VoucherOrderByWithRelationInput[] = [{ date: 'asc' }, { createdAt: 'asc' }]) {
    const [docs, uf] = await Promise.all([this.prisma.voucher.findMany({ where, include: DOC_INCLUDE, orderBy }), this.ufId()])
    const today = this.today()
    return docs.map(d => shape(d, today, uf))
  }

  // ══ Customer and vendor centres ═════════════════════════════════════════════

  /** Every customer (or vendor) with what is open, overdue and held as credit, plus the money bar. */
  async centre(side: Side, q: Record<string, string | undefined>) {
    const S = SIDES[side]
    const parties = await this.prisma.accountingParty.findMany({
      where: { type: { in: [...S.partyTypes] }, ...(q.search ? { name: { contains: q.search, mode: 'insensitive' } } : {}), ...(V.bool(q.inactive) ? {} : { isActive: true }) },
      orderBy: { name: 'asc' },
    })
    const docs = parties.length ? await this.rows({ partyId: { in: parties.map(p => p.id) }, voucherType: { in: [S.doc, ...S.credits] }, status: 'posted' }) : []
    const byParty = new Map<string, DocRow[]>()
    for (const d of docs) byParty.set(d.party!.id, [...(byParty.get(d.party!.id) ?? []), d])
    const list = parties.map(p => {
      const mine = byParty.get(p.id) ?? []
      const open = sum(mine, d => d.open), credit = sum(mine, d => d.unapplied)
      const overdue = mine.filter(d => d.status === 'Overdue')
      return { ...p, open, credit, balance: r2(open - credit), overdue: sum(overdue, d => d.open), overdueCount: overdue.length }
    })
    return { parties: list, summary: this.moneyBar(side, docs) }
  }

  /** QuickBooks' money bar, in rupees so currencies add up: unpaid (overdue, not due yet) and paid in the last 30 days. */
  private moneyBar(side: Side, docs: DocRow[]) {
    const S = SIDES[side], since = addDays(this.today(), -30)
    const open = docs.filter(d => d.type === S.doc && d.open > EPS)
    const paid = docs.filter(d => d.type === S.pay && d.date >= since)
    const bucket = (list: DocRow[], f: (d: DocRow) => number) => ({ amount: sum(list, f), count: list.length })
    const overdue = open.filter(d => d.status === 'Overdue'), notDue = open.filter(d => d.status !== 'Overdue')
    return {
      overdue: bucket(overdue, d => inPkr(d, d.open)),
      notDue:  bucket(notDue,  d => inPkr(d, d.open)),
      paid:    bucket(paid,    d => inPkr(d, d.total)),
      ...(side === 'customer' ? {
        // The money itself: the tax a customer withheld never reaches Undeposited Funds or the bank
        undeposited: bucket(paid.filter(d => d.status === 'Undeposited'), d => inPkr(d, d.total - d.withheld)),
        deposited:   bucket(paid.filter(d => d.status === 'Deposited'),   d => inPkr(d, d.total - d.withheld)),
      } : {}),
    }
  }

  /** One customer or vendor: totals, every transaction with its status, and a running statement in its currency. */
  async partyDetail(id: string, side: Side) {
    const party = await this.prisma.accountingParty.findUnique({ where: { id } })
    if (!party) throw new NotFoundException(`${SIDES[side].partyName} not found.`)
    const S = SIDES[side]
    const all = await this.rows({ partyId: id, status: { in: ['posted', 'reversed'] } }, [{ date: 'desc' }, { createdAt: 'desc' }])
    const mine = all.filter(d => d.status !== 'Voided' && (d.type === S.doc || isCredit(side, d.type)))
    const overdue = mine.filter(d => d.status === 'Overdue')
    const open = sum(mine, d => d.open), credit = sum(mine, d => d.unapplied)
    // Statement: what they owe (or we owe them) moving with each invoice and payment, oldest first
    let balance = 0
    const statement = [...mine].reverse().map(d => {
      const charge = d.type === S.doc ? d.total : 0, paid = isCredit(side, d.type) ? d.total : 0
      balance = r2(balance + charge - paid)
      return { id: d.id, date: d.date, type: d.type, number: d.number, memo: d.memo, charge, paid, balance }
    })
    const since = addDays(this.today(), -365)
    return {
      party,
      totals: {
        open, credit, balance: r2(open - credit), overdue: sum(overdue, d => d.open), overdueCount: overdue.length,
        billed: sum(mine.filter(d => d.type === S.doc && d.date >= since), d => d.total),
        paid: sum(mine.filter(d => d.type === S.pay && d.date >= since), d => d.total),
      },
      transactions: all,
      statement: statement.reverse(),
    }
  }

  /** What a payment can settle: open invoices (or bills), oldest due first, and payments and credit memos with credit left. */
  async openItems(partyId: string, side: Side) {
    const S = SIDES[side]
    const docs = await this.rows({ partyId, voucherType: { in: [S.doc, ...S.credits] }, status: 'posted' }, [{ dueDate: 'asc' }, { date: 'asc' }, { createdAt: 'asc' }])
    return { documents: docs.filter(d => d.type === S.doc && d.open > EPS), credits: docs.filter(d => d.unapplied > EPS) }
  }

  /** Every open invoice (deposit screen) or bill (pay bills screen). */
  // shortcut: reads every posted invoice or bill to find the open ones, fine for thousands; keep an open-balance column past that
  async openDocuments(side: Side) {
    return (await this.rows({ voucherType: SIDES[side].doc, status: 'posted' }, [{ dueDate: 'asc' }, { date: 'asc' }])).filter(d => d.open > EPS)
  }

  /** Payments waiting in Undeposited Funds, ready for a bank deposit. */
  async undeposited() {
    const uf = await this.ufId()
    if (!uf) return []
    const vs = await this.prisma.voucher.findMany({
      where: { paymentAccountId: uf, status: 'posted', depositId: null, voucherType: { in: ['RP', 'BRV', 'CRV'] } },
      include: { party: { select: { id: true, name: true } }, lines: { where: { accountId: uf }, select: { debitPkr: true, foreignDebit: true } } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    })
    return vs.map(v => ({
      id: v.id, number: v.voucherNumber, type: v.voucherType, date: fmtDateOnly(v.date), party: v.party,
      method: v.paymentMethod, reference: v.referenceNumber, memo: v.memo, currency: v.currency,
      total: ufAmount(v), amountPkr: sum(v.lines, l => n(l.debitPkr)),
    })).filter(v => v.amountPkr > 0)
  }

  // ══ Payments ════════════════════════════════════════════════════════════════

  private readApps(list: unknown) {
    if (list === undefined || list === null) return [] as App[]
    if (!Array.isArray(list)) fail('Applications must be a list.')
    const out = (list as Record<string, unknown>[])
      .map((a, i) => ({ targetId: V.str(a?.targetId, `Row ${i + 1}`, { required: true })!, amount: V.num(a?.amount, `Row ${i + 1} amount`, { min: 0 }) ?? 0 }))
      .filter(a => a.amount > 0)
    if (new Set(out.map(a => a.targetId)).size !== out.length) fail('A document is listed twice.')
    return out
  }

  private async partyOf(id: unknown, side: Side) {
    const S = SIDES[side]
    const partyId = V.str(id, S.partyName, { required: true })!
    const party = await this.prisma.accountingParty.findUnique({ where: { id: partyId } })
    if (!party || !(S.partyTypes as readonly string[]).includes(party.type)) fail(`${S.partyName} not found.`)
    return party!
  }

  private rateOf(currency: string, raw: unknown) {
    return currency === 'PKR' ? 1 : V.num(raw, 'Exchange rate', { required: true, min: 0.000001 })!
  }

  /** Money moves through an asset account: cash, a bank or Undeposited Funds, never receivables. */
  private async cashAccount(id: string, label: string) {
    const a = await this.prisma.account.findUnique({ where: { id } })
    if (!a || a.accountType !== 'asset' || !a.isPosting || a.level3 === 'Accounts Receivable') fail(`${label} must be a cash, bank or Undeposited Funds account.`)
    return a!
  }

  private async createPayment(tx: Tx, actorId: string, side: Side, p: {
    party: { id: string; name: string; currency: string }; date: string; amount: number; rate: number
    accountId: string; method: string | null; reference: string | null; memo: string | null; apps: App[]; wht?: Wht[]
  }) {
    const S = SIDES[side]
    const control = await this.acc.systemAccount(S.control)
    const pkr = toPkr(p.amount, p.rate)
    // Tax withheld: the documents are settled in full, the money that moves is the amount less the tax, and the tax sits on its own account
    const taxes = (p.wht ?? []).filter(w => w.amount > 0).map(w => ({ ...w, pkr: toPkr(w.amount, p.rate) }))
    const wPkr = sum(taxes, w => w.pkr), cash = r2(p.amount - sum(taxes, w => w.amount))
    const fx = (d: number, c: number) => (p.party.currency === 'PKR' ? {} : { foreignDebit: d || null, foreignCredit: c || null })
    const voucherNumber = await this.acc.nextNumber(tx, S.pay, parseYmd(p.date).y)
    // The control line says how much of the payment was tax. A customer's carries its code for the reports; ours are kept in withholdings
    const onControl = taxes.length ? { taxAmount: -sum(taxes, w => w.amount), ...(side === 'customer' ? { taxCodeId: taxes[0].code.id } : {}) } : {}
    const taxLine = (debit: boolean) => taxes.map(w => ({ accountId: w.code.accountId, debitPkr: debit ? w.pkr : 0, creditPkr: debit ? 0 : w.pkr, ...fx(debit ? w.amount : 0, debit ? 0 : w.amount), taxCodeId: w.code.id, isTax: true, description: `${sectionLabel(w.code)}, ${p.party.name}` }))
    const lines = side === 'customer'
      ? [
          { accountId: p.accountId, debitPkr: r2(pkr - wPkr), creditPkr: 0, ...fx(cash, 0), description: `Payment from ${p.party.name}` },
          ...taxLine(true),
          { accountId: control.id,  debitPkr: 0, creditPkr: pkr, ...fx(0, p.amount), partyId: p.party.id, description: `Payment ${voucherNumber}`, ...onControl },
        ]
      : [
          { accountId: control.id,  debitPkr: pkr, creditPkr: 0, ...fx(p.amount, 0), partyId: p.party.id, description: `Bill payment ${voucherNumber}`, ...onControl },
          { accountId: p.accountId, debitPkr: 0, creditPkr: r2(pkr - wPkr), ...fx(0, cash), description: `Paid to ${p.party.name}` },
          ...taxLine(false),
        ]
    const payment = await tx.voucher.create({
      data: {
        voucherNumber, voucherType: S.pay, date: dateOnly(p.date), partyId: p.party.id, paymentAccountId: p.accountId,
        paymentMethod: p.method, referenceNumber: p.reference, memo: p.memo, currency: p.party.currency, exchangeRate: p.rate,
        total: r2(p.amount), status: 'posted', createdById: actorId,
        lines: { create: lines.map(l => ({ ...l, currency: p.party.currency, exchangeRate: p.rate })) },
      },
    })
    await this.applyIn(tx, actorId, payment, p.apps)
    return payment
  }

  /** Puts a payment against invoices (or bills). Locks them first so two payments cannot overpay one document. */
  private async applyIn(tx: Tx, actorId: string, payment: PaymentLike, apps: App[]) {
    if (!apps.length) return
    const S = SIDES[sideOf(payment.voucherType)]
    const ids = apps.map(a => a.targetId)
    // Lock the payment too, not only its targets: two applies of the same payment at once then serialize,
    // so the second reads what the first already used and can no longer spend past the payment's total.
    await tx.$queryRaw`SELECT id FROM vouchers WHERE id IN (${Prisma.join([payment.id, ...ids])}) FOR UPDATE`
    const targets = await tx.voucher.findMany({ where: { id: { in: ids } }, include: { appliedFrom: { include: { payment: { select: { status: true } } } } } })
    const used = n((await tx.voucherApplication.aggregate({ where: { paymentId: payment.id }, _sum: { amount: true } }))._sum.amount)
    const left = r2(n(payment.total) - used)
    if (sum(apps, a => a.amount) > left + EPS) fail(`Amount applied is more than ${payment.voucherNumber} has left (${left.toFixed(2)}).`)
    const settled: { rate: number; amount: number }[] = []
    for (const a of apps) {
      const t = targets.find(x => x.id === a.targetId)
      if (!t || t.voucherType !== S.doc || t.partyId !== payment.partyId || t.status !== 'posted' || t.currency !== payment.currency) {
        fail(`That ${S.docName} is not open for this ${S.partyName.toLowerCase()}.`)
      }
      const open = r2(n(t!.total) - sum(t!.appliedFrom.filter(x => x.payment.status === 'posted'), x => n(x.amount)))
      if (a.amount > open + EPS) fail(`${t!.voucherNumber} has only ${open.toFixed(2)} open.`)
      await tx.voucherApplication.upsert({
        where: { paymentId_targetId: { paymentId: payment.id, targetId: t!.id } },
        update: { amount: { increment: a.amount } },
        create: { paymentId: payment.id, targetId: t!.id, amount: a.amount },
      })
      settled.push({ rate: n(t!.exchangeRate), amount: a.amount })
    }
    await this.exchangeDifference(tx, actorId, payment, settled, 1)
  }

  /**
   * A foreign-currency payment moves receivables (payables) at its own rate; the documents it settles
   * were booked at theirs. The gap is a realised exchange gain or loss, booked as a journal linked to
   * the payment (reversing the payment reverses it too). sign -1 undoes it when a payment is taken off.
   */
  private async exchangeDifference(tx: Tx, actorId: string, payment: PaymentLike, items: { rate: number; amount: number }[], sign: 1 | -1) {
    if (payment.currency === 'PKR') return
    const payRate = n(payment.exchangeRate)
    const base = r2(items.reduce((s, i) => s + toPkr(i.amount, i.rate) - toPkr(i.amount, payRate), 0))
    if (Math.abs(base) < 0.01) return
    const customer = sideOf(payment.voucherType) === 'customer'
    // Customer: receivable left over (base > 0) is a loss. Vendor: payable left over (base > 0) is a gain.
    // Undoing (sign -1) goes back through the same account, so a gain is reduced rather than a loss booked.
    const loss = customer ? base > 0 : base < 0
    const d = sign * base
    const controlDebit = customer ? d < 0 : d > 0
    const [control, fx] = await Promise.all([this.acc.systemAccount(customer ? 'ar' : 'ap'), this.acc.systemAccount(loss ? 'fxLoss' : 'fxGain')])
    const amt = Math.abs(d), date = fmtDateOnly(payment.date)!
    const memo = `Exchange difference on ${payment.voucherNumber}`
    await tx.voucher.create({
      data: {
        voucherNumber: await this.acc.nextNumber(tx, 'JV', parseYmd(date).y), voucherType: 'JV', date: dateOnly(date),
        memo, partyId: payment.partyId, linkedVoucherId: payment.id, status: 'posted', isAdjusting: true, createdById: actorId,
        lines: {
          create: [
            { accountId: control.id, debitPkr: controlDebit ? amt : 0, creditPkr: controlDebit ? 0 : amt, partyId: payment.partyId, description: memo },
            { accountId: fx.id,      debitPkr: controlDebit ? 0 : amt, creditPkr: controlDebit ? amt : 0, description: loss ? 'Exchange loss' : 'Exchange gain' },
          ],
        },
      },
    })
  }

  /**
   * Tax a customer withheld from what they paid us: the code or any section, and the amount (our rate on what is
   * settled unless typed). It must leave something received.
   */
  private async whtOf(b: Record<string, any>, base: number, date: string): Promise<Wht[]> {
    const id = V.str(b.whtCodeId, 'Tax withheld') ?? null
    if (!id) return []
    const code = await this.prisma.taxCode.findUnique({ where: { id }, include: { rates: true } })
    if (!code || !code.isActive) fail('That withholding code is not available.')
    if (!isWht(code!.kind)) fail(`${code!.name} is not withholding tax.`)
    const held = await this.acc.heldFromUs(code!, date), typed = V.num(b.whtAmount, 'Tax withheld', { min: 0 }) ?? null
    if (typed === null && held.rate === null) fail(`Type the tax withheld: ${code!.name} has no fixed rate for us.`)
    const amount = typed ?? -taxOn(base, held.rate!, 'wht_suffered', 'exclusive').tax
    if (amount >= base - EPS) fail('The tax withheld must be less than the amount paid.')
    return [{ code: { ...code!, accountId: held.accountId }, amount: r2(amount) }]
  }

  /** Receive Payment: from a customer into Undeposited Funds (default) or straight into a bank, applied to invoices. */
  async receivePayment(actorId: string, b: Record<string, any>) {
    const party = await this.partyOf(b.partyId, 'customer')
    const date = V.date(b.date, 'Date', { required: true })!
    const amount = V.num(b.amount, 'Amount received', { required: true, min: 0.01 })!
    const rate = this.rateOf(party.currency, b.exchangeRate)
    const accountId = V.str(b.depositToId, 'Deposit to') ?? (await this.acc.systemAccount('uf')).id
    await this.cashAccount(accountId, 'Deposit to')
    const apps = this.readApps(b.applications)
    if (sum(apps, a => a.amount) > amount + EPS) fail('Amount applied is more than the payment received.')
    const wht = await this.whtOf(b, amount, date)
    const payment = await this.prisma.$transaction(tx => this.createPayment(tx, actorId, 'customer', {
      party, date, amount, rate, accountId, wht,
      method: V.str(b.method, 'Payment method', { max: 50 }) ?? null,
      reference: V.str(b.reference, 'Reference', { max: 100 }) ?? null,
      memo: V.str(b.memo, 'Memo') ?? null, apps,
    }))
    return { id: payment.id, voucherNumber: payment.voucherNumber }
  }

  /** The sales tax inside what is paid on each bill: the bill's own, in proportion to the part paid. */
  async salesTaxIn(apps: App[]) {
    const bills = await this.prisma.voucher.findMany({
      where: { id: { in: apps.map(a => a.targetId) } },
      select: { id: true, total: true, currency: true, lines: { where: { isTax: true, taxCode: { kind: 'purchase' } }, select: { debitPkr: true, creditPkr: true, foreignDebit: true, foreignCredit: true } } },
    })
    return new Map(apps.map(a => {
      const b = bills.find(x => x.id === a.targetId)
      const tax = b ? sum(b.lines, l => (b.currency === 'PKR' ? n(l.debitPkr) - n(l.creditPkr) : n(l.foreignDebit) - n(l.foreignCredit))) : 0
      return [a.targetId, b && n(b.total) ? r2((tax * a.amount) / n(b.total)) : 0]
    }))
  }

  /** Pay Bills: one bill payment per vendor from a bank or cash account. */
  async payBills(actorId: string, b: Record<string, any>) {
    const accountId = V.str(b.paymentAccountId, 'Payment account', { required: true })!
    const account = await this.cashAccount(accountId, 'Payment account')
    if (account.level3 === 'Undeposited Funds') fail('Pay bills from a bank or cash account.')
    const date = V.date(b.date, 'Date', { required: true })!
    const apps = this.readApps(b.applications)
    if (!apps.length) fail('Choose at least one bill to pay.')
    const bills = await this.prisma.voucher.findMany({ where: { id: { in: apps.map(a => a.targetId) }, voucherType: 'BILL' }, include: { party: true } })
    if (bills.length !== apps.length || bills.some(x => !x.party)) fail('One or more bills were not found.')
    const currencies = new Set(bills.map(x => x.currency))
    if (currencies.size > 1) fail('Pay bills of one currency at a time.')
    const rate = this.rateOf(bills[0].currency, b.exchangeRate)
    const byVendor = new Map<string, App[]>()
    for (const a of apps) { const v = bills.find(x => x.id === a.targetId)!.partyId!; byVendor.set(v, [...(byVendor.get(v) ?? []), a]) }
    const common = {
      date, rate, accountId,
      method: V.str(b.method, 'Payment method', { max: 50 }) ?? null,
      reference: V.str(b.reference, 'Reference', { max: 100 }) ?? null,
      memo: V.str(b.memo, 'Memo') ?? null,
    }
    // Tax withheld (user, 2026-12-24): the sections chosen for each vendor, worked out here whatever the screen showed
    const picks = readPicks(b.withholding), held = new Map<string, Worked[]>()
    if (picks.some(p => !p.partyId || !byVendor.has(p.partyId))) fail('Tax is withheld for a vendor who is not being paid here.')
    const salesTax = picks.length ? await this.salesTaxIn(apps) : new Map<string, number>()
    for (const [partyId, list] of byVendor) {
      const own = picks.filter(p => p.partyId === partyId)
      if (own.length) held.set(partyId, await workOutOrFail(this.prisma, { partyId, date, amount: sum(list, a => a.amount), salesTax: sum(list, a => salesTax.get(a.targetId) ?? 0), currency: bills[0].currency, rate, picks: own }))
    }
    return this.prisma.$transaction(async tx => {
      const made: { id: string; voucherNumber: string }[] = []
      for (const [vendorId, list] of byVendor) {
        const party = bills.find(x => x.partyId === vendorId)!.party!
        const tax = held.get(vendorId) ?? []
        const p = await this.createPayment(tx, actorId, 'vendor', { ...common, party, amount: sum(list, a => a.amount), apps: list, wht: tax.map(w => ({ code: w.code, amount: w.tax })) })
        await recordWithheld(tx, { voucherId: p.id, partyId: vendorId, date, currency: party.currency, rate }, tax)
        made.push({ id: p.id, voucherNumber: p.voucherNumber })
      }
      return made
    })
  }

  /** The accounts a credit memo is charged to by its reason, made on first use if the chart lacks them. */
  async creditMemoAccounts() {
    const keys = ['badDebt', 'salesReturn', 'writtenBack', 'discountReceived'] as const
    const out: Record<string, Awaited<ReturnType<AccountingService['systemAccount']>>> = {}
    for (const k of keys) out[k] = await this.acc.systemAccount(k)   // one at a time: two made at once could take the same code
    return out
  }

  /**
   * Credit Memo (user, 2026-12-19, as QuickBooks): its own voucher (CM) for a bad debt, a sales return, an
   * invoice reversed or a discount, so the books say which it was. What is not applied stays as the customer's credit.
   */
  async creditMemo(actorId: string, b: Record<string, any>) {
    const side: Side = b.side === 'vendor' ? 'vendor' : 'customer'   // vendor: a vendor credit (VC) on bills
    await this.partyOf(b.partyId, side)
    const paymentMethod = V.oneOf(b.reason, 'Reason', REASONS[side], { required: true })!
    const apps = this.readApps(b.applications)
    const writeOff = side === 'customer' && paymentMethod === 'Bad debt'
    if (writeOff) {
      const total = r2(sum((Array.isArray(b.lines) ? b.lines : []) as Record<string, unknown>[], l => Number(l.amount) || 0))
      if (Math.abs(sum(apps, a => a.amount) - total) > EPS) fail('A write-off goes wholly on the invoices it writes off. Put the whole amount on them.')
    }
    const v = await this.acc.vouchersStore(actorId, { ...b, formType: side === 'vendor' ? 'vendor_credit' : writeOff ? 'write_off' : 'credit_memo', paymentMethod }, { after: (tx, cm) => this.applyIn(tx, actorId, cm, apps) })
    return { id: v.id, voucherNumber: v.voucherNumber }
  }

  /** Apply a payment's or credit memo's leftover credit to more invoices (or bills). */
  async applyPayment(actorId: string, paymentId: string, b: Record<string, any>) {
    const p = await this.prisma.voucher.findUnique({ where: { id: paymentId } })
    if (!p || !isCredit(sideOf(p.voucherType), p.voucherType) || p.status !== 'posted') fail('Payment not found.')
    const apps = this.readApps(b.applications)
    if (!apps.length) fail('Choose at least one document and an amount.')
    await this.prisma.$transaction(tx => this.applyIn(tx, actorId, p!, apps))
    return { ok: true }
  }

  /** Take a payment off an invoice (or bill): the money stays as the payment's unapplied credit. */
  async unapply(actorId: string, id: string) {
    const a = await this.prisma.voucherApplication.findUnique({ where: { id }, include: { payment: true, target: true } })
    if (!a) throw new NotFoundException('Not found.')
    if (a.payment.status !== 'posted') fail('That payment is reversed.')
    await this.prisma.$transaction(async tx => {
      await tx.voucherApplication.delete({ where: { id } })
      await this.exchangeDifference(tx, actorId, a.payment, [{ rate: n(a.target.exchangeRate), amount: n(a.amount) }], -1)
    })
    return { ok: true }
  }

  // ══ Bank deposit ════════════════════════════════════════════════════════════

  /**
   * Bank Deposit: payments waiting in Undeposited Funds go to the bank together, plus any other money
   * (lines). Invoices can be picked straight in, skipping Receive Payment: as QuickBooks does when a
   * bank line is matched to an invoice, a payment is recorded for them first and deposited with the rest.
   */
  async deposit(actorId: string, b: Record<string, any>) {
    const bank = await this.cashAccount(V.str(b.bankAccountId, 'Deposit to', { required: true })!, 'Deposit to')
    const uf = await this.acc.systemAccount('uf')
    if (bank.id === uf.id) fail('Choose the bank or cash account the money went into.')
    const date = V.date(b.date, 'Date', { required: true })!
    const memo = V.str(b.memo, 'Memo') ?? null
    const reference = V.str(b.reference, 'Reference', { max: 100 }) ?? null
    const method = V.str(b.method, 'Payment method', { max: 50 }) ?? null
    const paymentIds = Array.isArray(b.paymentIds) ? [...new Set((b.paymentIds as unknown[]).map(String))] : []
    const invoices = this.readApps(b.invoices)
    const extra = (Array.isArray(b.lines) ? (b.lines as Record<string, unknown>[]) : [])
      .map((l, i) => ({
        accountId: V.str(l.accountId, `Line ${i + 1} account`) ?? null,
        amount: V.num(l.amount, `Line ${i + 1} amount`, { min: 0 }) ?? 0,
        description: V.str(l.description, `Line ${i + 1} description`) ?? null,
        partyId: V.str(l.partyId, `Line ${i + 1} received from`) ?? null,
      }))
      .filter(l => l.accountId || l.amount)
    if (extra.some(l => !l.accountId || l.amount <= 0)) fail('Every added line needs an account and an amount.')
    if (extra.length) await this.acc.fa.refuseRegisterAccounts(extra.map(l => l.accountId!))
    if (extra.length && (await this.prisma.account.count({ where: { id: { in: extra.map(l => l.accountId!) } } })) !== new Set(extra.map(l => l.accountId)).size) fail('One or more accounts are invalid.')
    if (!paymentIds.length && !invoices.length && !extra.length) fail('Select payments or invoices, or add a line.')
    const invDocs = invoices.length ? await this.prisma.voucher.findMany({ where: { id: { in: invoices.map(i => i.targetId) }, voucherType: 'INV', status: 'posted' }, include: { party: true } }) : []
    if (invDocs.length !== invoices.length || invDocs.some(x => !x.party)) fail('One or more invoices are not open.')

    return this.prisma.$transaction(async tx => {
      const ids = [...paymentIds]
      const byCustomer = new Map<string, App[]>()
      for (const a of invoices) { const c = invDocs.find(x => x.id === a.targetId)!.partyId!; byCustomer.set(c, [...(byCustomer.get(c) ?? []), a]) }
      for (const [customerId, list] of byCustomer) {
        const party = invDocs.find(x => x.partyId === customerId)!.party!
        const p = await this.createPayment(tx, actorId, 'customer', {
          party, date, amount: sum(list, a => a.amount), rate: this.rateOf(party.currency, b.exchangeRate),
          accountId: uf.id, method, reference, memo: 'Received with bank deposit', apps: list,
        })
        ids.push(p.id)
      }
      if (ids.length) await tx.$queryRaw`SELECT id FROM vouchers WHERE id IN (${Prisma.join(ids)}) FOR UPDATE`
      const pays = ids.length ? await tx.voucher.findMany({
        where: { id: { in: ids } },
        include: { party: { select: { name: true } }, lines: { where: { accountId: uf.id }, select: { debitPkr: true, foreignDebit: true } } },
      }) : []
      if (pays.length !== ids.length) fail('One or more payments were not found.')
      const stale = pays.find(p => p.status !== 'posted' || p.paymentAccountId !== uf.id || p.depositId)
      if (stale) fail(`${stale.voucherNumber} is not waiting in Undeposited Funds.`)
      const currencies = new Set(pays.map(p => p.currency))
      if (currencies.size > 1) fail('Deposit payments of one currency at a time.')
      const currency = pays[0]?.currency ?? V.oneOf(b.currency, 'Currency', await this.acc.currencies()) ?? 'PKR'
      const rate = currency === 'PKR' ? 1 : extra.length ? this.rateOf(currency, b.exchangeRate) : (V.num(b.exchangeRate, 'Exchange rate', { min: 0 }) || n(pays[0]?.exchangeRate) || 1)
      const fx = (c: number) => (currency === 'PKR' ? {} : { foreignCredit: c || null })
      const credits = [
        ...pays.map(p => ({ accountId: uf.id, debitPkr: 0, creditPkr: sum(p.lines, l => n(l.debitPkr)), ...fx(ufAmount(p)), partyId: p.partyId, description: `${p.voucherNumber}${p.party ? ` from ${p.party.name}` : ''}` })),
        ...extra.map(l => ({ accountId: l.accountId!, debitPkr: 0, creditPkr: toPkr(l.amount, rate), ...fx(l.amount), partyId: l.partyId, description: l.description })),
      ]
      const totalPkr = sum(credits, l => l.creditPkr)
      const total = r2(sum(pays, p => ufAmount(p)) + sum(extra, l => l.amount))
      const dep = await tx.voucher.create({
        data: {
          voucherNumber: await this.acc.nextNumber(tx, 'DEP', parseYmd(date).y), voucherType: 'DEP', date: dateOnly(date),
          paymentAccountId: bank.id, paymentMethod: method, referenceNumber: reference, memo, currency, exchangeRate: rate,
          total, status: 'posted', createdById: actorId,
          lines: {
            create: [
              { accountId: bank.id, debitPkr: totalPkr, creditPkr: 0, ...(currency === 'PKR' ? {} : { foreignDebit: total }), description: `Deposit to ${bank.accountName}` },
              ...credits,
            ].map(l => ({ ...l, currency, exchangeRate: rate })),
          },
        },
      })
      if (ids.length) await tx.voucher.updateMany({ where: { id: { in: ids } }, data: { depositId: dep.id } })
      return { id: dep.id, voucherNumber: dep.voucherNumber }
    })
  }

  // ══ Dashboard and ageing ════════════════════════════════════════════════════

  async dashboard() {
    const today = this.today(), since = addDays(today, -30)
    const docs = await this.rows({ status: 'posted', OR: [{ voucherType: { in: ['INV', 'BILL'] } }, { voucherType: { in: ['RP', 'BP'] }, date: { gte: dateOnly(since) } }] })
    const accounts = await this.prisma.account.findMany({
      where: { isActive: true, isPosting: true, accountType: 'asset', OR: [{ level3: { contains: 'Bank', mode: 'insensitive' } }, { level3: { contains: 'Cash', mode: 'insensitive' } }, { level3: 'Undeposited Funds' }] },
      orderBy: { accountCode: 'asc' },
    })
    // Last month to the same day, so a part month is compared with a part month
    const lastFrom = addMonths(today, -1), lastTo = [addDays(monthStart(today), -1), addDays(lastFrom, parseYmd(today).d - 1)].sort()[0]
    const trendFrom = addMonths(today, -11)
    const [totals, pnl, last, recent, trend] = await Promise.all([
      this.acc.lineTotals({ accountId: { in: accounts.map(a => a.id) } }),
      this.acc.pnlData(monthStart(today), today),
      this.acc.pnlData(lastFrom, lastTo),
      this.prisma.voucher.findMany({ where: { status: { in: ['posted', 'reversed'] } }, include: { party: { select: { name: true } }, lines: { select: { debitPkr: true, foreignDebit: true } } }, orderBy: { createdAt: 'desc' }, take: 8 }),
      this.prisma.$queryRaw<{ month: string; income: number; expenses: number }[]>`
        SELECT to_char(v.date, 'YYYY-MM') AS month,
               COALESCE(SUM(CASE WHEN a."accountType" = 'revenue' THEN l."creditPkr" - l."debitPkr" END), 0)::float8 AS income,
               COALESCE(SUM(CASE WHEN a."accountType" = 'expense' THEN l."debitPkr" - l."creditPkr" END), 0)::float8 AS expenses
        FROM voucher_lines l JOIN vouchers v ON v.id = l."voucherId" JOIN accounts a ON a.id = l."accountId"
        WHERE v.status IN ('posted', 'reversed') AND v.date >= ${dateOnly(trendFrom)} AND v.date <= ${dateOnly(today)}
          AND a."accountType" IN ('revenue', 'expense')
        GROUP BY 1`,
    ])
    const byMonth = new Map(trend.map(t => [t.month, t]))
    const openInvoices = docs.filter(d => d.type === 'INV' && d.open > EPS)
    const age = (lo: number, hi: number) => sum(openInvoices.filter(d => d.daysOverdue >= lo && d.daysOverdue <= hi && (lo > 0 || d.status !== 'Overdue')), d => inPkr(d, d.open))
    const year = `${parseYmd(today).y}-01-01`, top = new Map<string, { name: string; amount: number }>()
    for (const d of docs) if (d.type === 'INV' && d.date >= year && d.party) {
      const t = top.get(d.party.id) ?? { name: d.party.name, amount: 0 }
      t.amount = r2(t.amount + inPkr(d, d.total)); top.set(d.party.id, t)
    }
    return {
      lastMonth: { from: lastFrom, to: lastTo, income: last.totalRevenue, expenses: last.totalExpense, net: last.netProfit },
      trend: Array.from({ length: 12 }, (_, i) => {
        const month = addMonths(trendFrom, i).slice(0, 7), t = byMonth.get(month)
        return { month, income: r2(t?.income ?? 0), expenses: r2(t?.expenses ?? 0) }
      }),
      receivablesAgeing: [
        { bucket: 'Not due', amount: age(0, 0) }, { bucket: '1 to 30 days', amount: age(1, 30) },
        { bucket: '31 to 60 days', amount: age(31, 60) }, { bucket: '61 to 90 days', amount: age(61, 90) },
        { bucket: 'Over 90 days', amount: age(91, Infinity) },
      ],
      topCustomers: [...top.values()].sort((a, b) => b.amount - a.amount).slice(0, 5),
      invoices: this.moneyBar('customer', docs),
      bills: this.moneyBar('vendor', docs),
      banks: accounts.map(a => {
        const t = totals.get(a.id) ?? { d: 0, c: 0 }
        return { id: a.id, code: a.accountCode, name: a.accountName, currency: a.currency, balance: r2(t.d - t.c), undeposited: a.level3 === 'Undeposited Funds' }
      }),
      pnl: { from: pnl.from, to: pnl.to, income: pnl.totalRevenue, expenses: pnl.totalExpense, net: pnl.netProfit },
      topExpenses: pnl.expenses.map(e => ({ name: e.accountName, amount: r2(e.totalDebit - e.totalCredit) })).filter(e => e.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, 5),
      recent: recent.map(v => ({ id: v.id, number: v.voucherNumber, type: v.voucherType, date: fmtDateOnly(v.date), party: v.party?.name ?? null, currency: v.currency, status: v.status, memo: v.memo,
        total: n(v.total) || v.lines.reduce((s, l) => s + n(v.currency === 'PKR' ? l.debitPkr : l.foreignDebit), 0) })),   // a journal keeps no total: its debits
    }
  }

  /** AR or AP ageing as of a date, by days past the due date (QuickBooks ages by due date). Amounts in rupees. */
  async ageing(side: Side, q: Record<string, string | undefined>) {
    const asOf = V.date(q.asOf, 'As of') ?? this.today()
    const docs = await this.prisma.voucher.findMany({
      where: { voucherType: SIDES[side].doc, status: 'posted', date: { lte: dateOnly(asOf) } },
      include: { party: { select: { name: true } }, appliedFrom: { include: { payment: { select: { status: true, date: true } } } } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    })
    const rows = docs.map(d => {
      const paid = sum(d.appliedFrom.filter(a => a.payment.status === 'posted' && fmtDateOnly(a.payment.date)! <= asOf), a => n(a.amount))
      const open = r2(n(d.total) - paid), rate = n(d.exchangeRate)
      const days = diffDays(fmtDateOnly(d.dueDate ?? d.date)!, asOf)
      return {
        voucherNumber: d.voucherNumber, party: d.party?.name ?? null, date: fmtDateOnly(d.date), dueDate: fmtDateOnly(d.dueDate),
        currency: d.currency, openInCurrency: open, total: toPkr(n(d.total), rate), outstanding: toPkr(open, rate), daysOverdue: Math.max(0, days),
        bucket: days <= 0 ? 'current' : days <= 30 ? '1-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '91+',
      }
    }).filter(r => r.openInCurrency > EPS)
    return { asOf, rows }
  }
}
