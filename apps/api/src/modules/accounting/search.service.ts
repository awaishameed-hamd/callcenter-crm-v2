import { Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { fmtDateOnly } from '../../common/utils/time'

const PAPERS = ['QT', 'PO', 'RT']   // quotes, orders and recurring templates never post
const TYPE_WORDS: Record<string, string> = {
  INV: 'invoice', BILL: 'bill', RP: 'payment', BP: 'bill payment', DEP: 'deposit', JV: 'journal', BPV: 'bank payment', CPV: 'cash payment',
  BRV: 'bank receipt', CRV: 'cash receipt', TRF: 'transfer', CM: 'credit note', VC: 'debit note', WO: 'write-off',
}
const PAY_WORDS = ['salary', 'salaries', 'payroll']
const ENTRIES = 50, OTHERS = 5
const money = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const n = (v: Prisma.Decimal | null) => Number(v ?? 0)

/**
 * The search bar on top of Accounting (user, 2026-12-25): every entry, customer, vendor, account, asset, quote, order,
 * Inbox item and statement line that has all the words typed. A salary payment is found by its employees' names too.
 */
@Injectable()
export class SearchService {
  constructor(private prisma: PrismaService) {}

  async search(text?: string) {
    const q = String(text ?? '').trim().slice(0, 100)
    if (q.length < 2) return { rows: [], total: 0 }
    const words = [...new Set(q.toLowerCase().split(/\s+/))].slice(0, 6)
    const has = (w: string) => ({ contains: w.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const })
    const amount = (w: string) => { const s = w.replace(/,/g, ''); return /^\d{1,13}(\.\d{1,2})?$/.test(s) ? new Prisma.Decimal(s) : null }
    const { paidIn, ofWord } = await this.salaries(words)

    const all = words.map((w): Prisma.VoucherWhereInput => {
      const c = has(w), a = amount(w)
      return { OR: [
        { voucherNumber: c }, { referenceNumber: c }, { memo: c }, { party: { name: c } }, { id: { in: ofWord(w) } },
        { lines: { some: { OR: [{ description: c }, { party: { name: c } }] } } },
        // "invoice Awais": a type narrows the other words; typed alone it is only text
        ...(words.length > 1 && w.length > 2 ? [{ voucherType: { in: Object.keys(TYPE_WORDS).filter(t => TYPE_WORDS[t].includes(w)) } }] : []),
        ...(a ? [{ total: a }, { lines: { some: { OR: [{ debitPkr: a }, { creditPkr: a }, { foreignDebit: a }, { foreignCredit: a }] } } }] : []),
      ] }
    })
    const where: Prisma.VoucherWhereInput = { AND: all, status: { not: 'draft' }, voucherType: { notIn: PAPERS } }   // drafts are found as Inbox items
    const newest: Prisma.VoucherOrderByWithRelationInput[] = [{ date: 'desc' }, { createdAt: 'desc' }]
    const [parties, accounts, assets, entries, total, papers, inbox, bank] = await Promise.all([
      this.prisma.accountingParty.findMany({ where: { type: { not: 'employee' }, AND: words.map(w => ({ OR: [{ name: has(w) }, { email: has(w) }, { taxNumber: has(w) }] })) }, select: { id: true, name: true, type: true, currency: true }, orderBy: { name: 'asc' }, take: OTHERS }),
      this.prisma.account.findMany({ where: { isPosting: true, AND: words.map(w => ({ OR: [{ accountName: has(w) }, { accountCode: has(w) }] })) }, select: { id: true, accountCode: true, accountName: true }, orderBy: { accountCode: 'asc' }, take: OTHERS }),
      this.prisma.fixedAsset.findMany({ where: { AND: words.map(w => ({ OR: [{ name: has(w) }, { code: has(w) }, { serialNo: has(w) }] })) }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' }, take: OTHERS }),
      this.prisma.voucher.findMany({
        where, orderBy: newest, take: ENTRIES,
        select: { id: true, voucherNumber: true, voucherType: true, date: true, total: true, currency: true, status: true, memo: true, referenceNumber: true, party: { select: { name: true } }, lines: { select: { description: true, debitPkr: true, foreignDebit: true, party: { select: { name: true } } } } },
      }),
      this.prisma.voucher.count({ where }),
      this.prisma.voucher.findMany({
        where: { voucherType: { in: PAPERS }, AND: words.map(w => ({ OR: [{ voucherNumber: has(w) }, { referenceNumber: has(w) }, { memo: has(w) }, { party: { name: has(w) } }] })) },
        orderBy: newest, take: OTHERS, select: { id: true, voucherNumber: true, voucherType: true, date: true, total: true, currency: true, memo: true, party: { select: { name: true } } },
      }),
      this.prisma.inboxItem.findMany({
        where: { status: { in: ['review', 'draft'] }, AND: words.map(w => ({ OR: [{ payee: has(w) }, { memo: has(w) }, { reference: has(w) }, ...(amount(w) ? [{ amount: amount(w)! }] : [])] })) },
        orderBy: { receivedAt: 'desc' }, take: OTHERS, select: { id: true, payee: true, memo: true, reference: true, date: true, receivedAt: true, amount: true, currency: true },
      }),
      this.prisma.bankTransaction.findMany({
        where: { status: 'review', AND: words.map(w => ({ OR: [{ description: has(w) }, { reference: has(w) }, ...(amount(w) ? [{ amount: { in: [amount(w)!, amount(w)!.neg()] } }] : [])] })) },
        orderBy: { date: 'desc' }, take: OTHERS, select: { id: true, accountId: true, description: true, date: true, amount: true, account: { select: { accountName: true, currency: true } } },
      }),
    ])

    const found = (s?: string | null) => !!s && words.some(w => s.toLowerCase().includes(w))
    const join = (...parts: (string | null | undefined | false)[]) => [...new Set(parts.filter(Boolean))].join(', ')
    const rows = [
      // A party used as both opens as either
      ...parties.flatMap(p => (p.type === 'both' ? ['customer', 'vendor'] : [p.type === 'supplier' ? 'vendor' : 'customer']).map(kind => ({ kind, id: p.id, text: p.name, currency: p.currency }))),
      ...accounts.map(a => ({ kind: 'account', id: a.id, number: a.accountCode, text: a.accountName })),
      ...assets.map(a => ({ kind: 'asset', id: a.id, number: a.code, text: a.name })),
      ...entries.map(v => {
        const line = found(join(v.party?.name, v.memo)) ? null : v.lines.find(l => found(l.description) || found(l.party?.name))
        const staff = paidIn.get(v.id) ?? []
        const who = staff.slice(0, 3).map(s => `${s.name} ${money(s.amount)}`).join(', ') + (staff.length > 3 ? ` and ${staff.length - 3} more` : '')
        return {
          kind: 'entry', id: v.id, type: v.voucherType, number: v.voucherNumber, date: fmtDateOnly(v.date), currency: v.currency, voided: v.status === 'reversed',
          text: join(who, v.party?.name, line?.party?.name, line?.description, v.memo, found(v.referenceNumber) && `Ref ${v.referenceNumber}`),
          amount: n(v.total) || v.lines.reduce((s, l) => s + n(v.currency === 'PKR' ? l.debitPkr : l.foreignDebit), 0),   // a journal keeps no total: its debits
        }
      }),
      ...papers.map(v => ({ kind: v.voucherType, id: v.id, number: v.voucherNumber, text: join(v.party?.name, v.memo), date: fmtDateOnly(v.date), amount: n(v.total), currency: v.currency })),
      ...inbox.map(i => ({ kind: 'inbox', id: i.id, text: join(i.payee, i.memo, i.reference), date: fmtDateOnly(i.date ?? i.receivedAt), amount: i.amount === null ? null : n(i.amount), currency: i.currency, find: (i.payee || i.reference || i.memo || '').slice(0, 80) })),
      ...bank.map(b => ({ kind: 'bank', id: b.id, accountId: b.accountId, text: join(b.description, b.account.accountName), date: fmtDateOnly(b.date), amount: n(b.amount), currency: b.account.currency })),
    ]
    return { rows, total }
  }

  /**
   * Entries that paid the employees whose names match: salaries, advances and other pay entries, loans, final settlements.
   * shortcut: names are encrypted, so every employee's is read and compared here; fine for a few hundred, use searchIdx past a few thousand.
   */
  private async salaries(words: string[]) {
    const staff = await this.prisma.user.findMany({ select: { id: true, displayName: true, userCode: true } })
    const hits = staff.map(u => ({ ...u, words: words.filter(w => (u.displayName ?? '').toLowerCase().includes(w) || u.userCode?.toLowerCase() === w) })).filter(u => u.words.length)
    const best = Math.max(0, ...hits.map(u => u.words.length))   // "Awais Hameed" is the one with both words, not every Hameed
    const people = new Map(hits.filter(u => u.words.length === best).map(u => [u.id, u]))
    const paidIn = new Map<string, { name: string; amount: number; words: string[] }[]>()
    if (people.size) {
      const userId = { in: [...people.keys()] }, voucherId = { not: null }
      const [paid, entries, loans, backs, ends] = await Promise.all([
        this.prisma.payrollPaymentLine.findMany({ where: { userId, payment: { voucherId } }, select: { userId: true, amount: true, payment: { select: { voucherId: true } } } }),
        this.prisma.payrollEntry.findMany({ where: { userId, voucherId }, select: { userId: true, amount: true, voucherId: true } }),
        this.prisma.payrollLoan.findMany({ where: { userId, voucherId }, select: { userId: true, amount: true, voucherId: true } }),
        this.prisma.payrollLoanRepayment.findMany({ where: { voucherId, loan: { userId } }, select: { amount: true, voucherId: true, loan: { select: { userId: true } } } }),
        this.prisma.payrollSettlement.findMany({ where: { userId }, select: { userId: true, net: true, voucherId: true, paymentVoucherId: true } }),
      ])
      const add = (voucher: string | null, id: string, amount: Prisma.Decimal) => {
        const u = people.get(id)
        if (voucher && u) paidIn.set(voucher, [...(paidIn.get(voucher) ?? []), { name: u.displayName ?? u.userCode ?? '', amount: n(amount), words: u.words }])
      }
      paid.forEach(p => add(p.payment.voucherId, p.userId, p.amount))
      entries.forEach(e => add(e.voucherId, e.userId, e.amount))
      loans.forEach(l => add(l.voucherId, l.userId, l.amount))
      backs.forEach(b => add(b.voucherId, b.loan.userId, b.amount))
      ends.forEach(s => { add(s.voucherId, s.userId, s.net); add(s.paymentVoucherId, s.userId, s.net) })
    }
    const ofWord = (w: string) => [...paidIn].filter(([, l]) => PAY_WORDS.includes(w) || l.some(p => p.words.includes(w))).map(([id]) => id)
    return { paidIn, ofWord }
  }
}
