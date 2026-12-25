import { Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { createHash, randomUUID } from 'crypto'
import { PrismaService } from '../prisma/prisma.service'
import { AccountingService, POSTED, isMoneyAccount } from './accounting.service'
import { ArApService } from './ar-ap.service'
import { V, fail } from '../../common/utils/validate'
import { companySettings } from '../../common/company'
import { PKT_TZ, todayIn, dateOnly, fmtDateOnly, fmtLongDate, addDays } from '../../common/utils/time'

/**
 * Banking the QuickBooks Online way (user, 2026-12-24).
 *   Reconcile: a statement's ending date and balance; lines on the bank account are ticked until the
 *     difference is 0.00, then they become reconciled (database trigger: no edit or delete until undone).
 *     One in progress per account; the beginning balance is the last finished statement's ending balance.
 *   For review: statement lines imported from a file (later a live bank link, BankConnection.provider);
 *     each is added as a new entry, matched to an entry already in the books (or an open invoice or bill,
 *     which records the payment), or excluded. Bank rules suggest, add or exclude new lines by themselves.
 * Amounts are in the bank account's own currency; money in is positive.
 */

type Tx = Prisma.TransactionClient
type Acc = { id: string; accountCode: string; accountName: string; currency: string; accountType: string; level3: string; level4: string | null; isPosting: boolean }
type Amounts = { debitPkr: Prisma.Decimal; creditPkr: Prisma.Decimal; foreignDebit: Prisma.Decimal | null; foreignCredit: Prisma.Decimal | null }
type Row = Prisma.BankTransactionGetPayload<{}>

const n = (v: unknown) => Number(v ?? 0)
const r2 = (v: number) => Math.round(v * 100) / 100
const EPS = 0.005
const sum = <T>(list: T[], f: (x: T) => number) => r2(list.reduce((s, x) => s + f(x), 0))
const DIRECTIONS = ['in', 'out'], ACTIONS = ['suggest', 'add', 'exclude'], STATUSES = ['review', 'added', 'matched', 'excluded']

/** A ledger line in its bank account's currency, money in positive */
const lineAmount = (l: Amounts, currency: string) =>
  r2(currency === 'PKR' ? n(l.debitPkr) - n(l.creditPkr) : n(l.foreignDebit) - n(l.foreignCredit))
const days = (a: Date, b: Date) => Math.abs(a.getTime() - b.getTime()) / 86_400_000

@Injectable()
export class BankingService {
  constructor(private prisma: PrismaService, private acc: AccountingService, private arAp: ArApService) {}

  private async bank(accountId: unknown): Promise<Acc> {
    const a = await this.prisma.account.findUnique({ where: { id: String(accountId ?? '') } })
    if (!a || !a.isPosting || !isMoneyAccount(a)) throw new NotFoundException('Bank or cash account not found.')
    return a
  }

  /** Each bank and cash account: book balance, lines waiting for review and where reconciliation stands */
  async accounts() {
    const list = (await this.prisma.account.findMany({ where: { accountType: 'asset', isActive: true, isPosting: true }, orderBy: { accountCode: 'asc' } })).filter(isMoneyAccount)
    const ids = list.map(a => a.id)
    const [sums, review, recs] = await Promise.all([
      this.prisma.voucherLine.groupBy({ by: ['accountId'], where: { accountId: { in: ids }, voucher: POSTED }, _sum: { debitPkr: true, creditPkr: true, foreignDebit: true, foreignCredit: true } }),
      this.prisma.bankTransaction.groupBy({ by: ['accountId'], where: { accountId: { in: ids }, status: 'review' }, _count: true }),
      this.prisma.bankReconciliation.findMany({ where: { accountId: { in: ids } }, orderBy: { statementDate: 'desc' } }),
    ])
    return list.map(a => {
      const s = sums.find(x => x.accountId === a.id)?._sum
      const last = recs.find(r => r.accountId === a.id && r.status === 'finished')
      const open = recs.find(r => r.accountId === a.id && r.status === 'in_progress')
      return {
        id: a.id, code: a.accountCode, name: a.accountName, currency: a.currency, kind: /cash/i.test(a.level3) ? 'cash' : 'bank',
        balance: s ? lineAmount(s as Amounts, a.currency) : 0,
        review: review.find(x => x.accountId === a.id)?._count ?? 0,
        lastReconciled: last ? { date: fmtDateOnly(last.statementDate), balance: n(last.endingBalance) } : null,
        inProgress: open ? { date: fmtDateOnly(open.statementDate) } : null,
      }
    })
  }

  // ══ Reconcile ═══════════════════════════════════════════════════════════════

  private lastFinished(accountId: string, db: Tx | PrismaService = this.prisma) {
    return db.bankReconciliation.findFirst({ where: { accountId, status: 'finished' }, orderBy: { statementDate: 'desc' } })
  }

  /** Lines not yet reconciled, dated on or before the statement date */
  private async openLines(a: Acc, upTo: Date) {
    const ls = await this.prisma.voucherLine.findMany({
      where: { accountId: a.id, cleared: { not: 'reconciled' }, voucher: { ...POSTED, date: { lte: upTo } } },
      include: { party: { select: { name: true } }, voucher: { select: { id: true, voucherNumber: true, voucherType: true, date: true, memo: true, referenceNumber: true, party: { select: { name: true } } } } },
      orderBy: [{ voucher: { date: 'asc' } }, { createdAt: 'asc' }],
    })
    return ls.map(l => ({
      id: l.id, voucherId: l.voucher.id, number: l.voucher.voucherNumber, type: l.voucher.voucherType, date: fmtDateOnly(l.voucher.date),
      payee: l.party?.name ?? l.voucher.party?.name ?? null, memo: l.voucher.memo ?? l.description, reference: l.voucher.referenceNumber,
      amount: lineAmount(l, a.currency), cleared: l.cleared === 'cleared',
    }))
  }

  /** Where the account stands: the reconciliation in progress (with its lines), else the next one's beginning balance */
  async reconcile(accountId: string) {
    const a = await this.bank(accountId)
    const [open, last] = await Promise.all([this.prisma.bankReconciliation.findFirst({ where: { accountId: a.id, status: 'in_progress' } }), this.lastFinished(a.id)])
    const account = { id: a.id, code: a.accountCode, name: a.accountName, currency: a.currency }
    const lastOut = last ? { id: last.id, date: fmtDateOnly(last.statementDate), balance: n(last.endingBalance) } : null
    if (!open) return { account, last: lastOut, beginningBalance: last ? n(last.endingBalance) : 0, open: null, lines: [] }
    const lines = await this.openLines(a, open.statementDate)
    const extra = await this.prisma.voucher.findMany({ where: { id: { in: [open.chargeVoucherId, open.interestVoucherId].filter(Boolean) as string[] } }, select: { id: true, voucherNumber: true } })
    return {
      account, last: lastOut, beginningBalance: n(open.beginningBalance), lines,
      open: { id: open.id, statementDate: fmtDateOnly(open.statementDate), endingBalance: n(open.endingBalance), entries: extra.map(v => v.voucherNumber) },
    }
  }

  private readStatement(b: Record<string, any>, after: Date | null) {
    const statementDate = V.date(b.statementDate, 'Statement ending date', { required: true })!
    const endingBalance = V.num(b.endingBalance, 'Ending balance', { required: true })!
    if (statementDate > todayIn(PKT_TZ)) fail('The statement ending date cannot be in the future.')
    if (after && statementDate <= fmtDateOnly(after)!) fail(`The last reconciliation of this account ended on ${fmtLongDate(fmtDateOnly(after)!)}. Pick a later statement date.`)
    return { statementDate: dateOnly(statementDate), endingBalance: r2(endingBalance) }
  }

  /** Starts reconciling a statement; a bank charge and interest earned on it are entered with it, already ticked */
  async reconcileStart(actorId: string, accountId: string, b: Record<string, any>) {
    const a = await this.bank(accountId)
    const last = await this.lastFinished(a.id)
    const st = this.readStatement(b, last?.statementDate ?? null)
    const extra = (x: any, what: string) => {
      const amount = V.num(x?.amount, `${what} amount`, { min: 0 }) ?? 0
      return amount > 0 ? { amount: r2(amount), accountId: V.str(x?.accountId, `${what} account`, { required: true })! } : null
    }
    const charge = extra(b.charge, 'Bank charge'), interest = extra(b.interest, 'Interest')
    const exchangeRate = a.currency === 'PKR' ? 1 : V.num(b.exchangeRate, 'Exchange rate', { required: !!(charge || interest), min: 0.000001 }) ?? 1
    if (await this.prisma.bankReconciliation.count({ where: { accountId: a.id, status: 'in_progress' } })) fail('A reconciliation of this account is already in progress. Finish or cancel it first.')
    const rec = await this.prisma.bankReconciliation.create({
      data: { accountId: a.id, ...st, beginningBalance: last ? last.endingBalance : 0, createdById: actorId },
    })
    try {
      const enter = (form: string, x: { amount: number; accountId: string }, memo: string) => this.acc.vouchersStore(actorId, {
        formType: form, date: fmtDateOnly(st.statementDate), currency: a.currency, exchangeRate, paymentAccountId: a.id, memo,
        lines: [{ accountId: x.accountId, amount: x.amount, description: memo }],
      }, { after: (tx, v) => this.tick(tx, v.id, a.id) })
      const c = charge && await enter('expense', charge, 'Bank charge on the statement')
      const i = interest && await enter('bank_deposit', interest, 'Interest earned on the statement')
      if (c || i) await this.prisma.bankReconciliation.update({ where: { id: rec.id }, data: { chargeVoucherId: c ? c.id : null, interestVoucherId: i ? i.id : null } })
    } catch (e) {
      await this.prisma.bankReconciliation.delete({ where: { id: rec.id } })
      throw e
    }
    return this.reconcile(a.id)
  }

  /** The bank line of an entry made from the bank side starts ticked, as in QuickBooks */
  private tick(tx: Tx, voucherId: string, accountId: string) {
    return tx.voucherLine.updateMany({ where: { voucherId, accountId, cleared: 'uncleared' }, data: { cleared: 'cleared' } }).then(() => undefined)
  }

  async reconcileEdit(accountId: string, b: Record<string, any>) {
    const a = await this.bank(accountId)
    const open = await this.prisma.bankReconciliation.findFirst({ where: { accountId: a.id, status: 'in_progress' } })
    if (!open) fail('No reconciliation of this account is in progress.')
    const last = await this.lastFinished(a.id)
    await this.prisma.bankReconciliation.update({ where: { id: open.id }, data: this.readStatement(b, last?.statementDate ?? null) })
    return this.reconcile(a.id)
  }

  /** Ticks or unticks lines; what is already reconciled stays as it is */
  async reconcileTick(accountId: string, b: Record<string, any>) {
    const a = await this.bank(accountId)
    const ids = Array.isArray(b.lineIds) ? (b.lineIds as unknown[]).map(String).slice(0, 5000) : fail('Lines must be a list.')
    const r = await this.prisma.voucherLine.updateMany({
      where: { id: { in: ids }, accountId: a.id, cleared: { not: 'reconciled' } },
      data: { cleared: V.bool(b.cleared) ? 'cleared' : 'uncleared' },
    })
    return { count: r.count }
  }

  /** Finishes at a difference of 0.00 only: the ticked lines up to the statement date become reconciled */
  async reconcileFinish(actorId: string, accountId: string) {
    const a = await this.bank(accountId)
    return this.prisma.$transaction(async tx => {
      const open = await tx.bankReconciliation.findFirst({ where: { accountId: a.id, status: 'in_progress' } })
      if (!open) fail('No reconciliation of this account is in progress.')
      // the update locks the row: a second click waits, then finds it finished
      const claimed = await tx.bankReconciliation.updateMany({ where: { id: open.id, status: 'in_progress' }, data: { status: 'finished', finishedAt: new Date(), finishedById: actorId } })
      if (!claimed.count) fail('This reconciliation was just finished.')
      const ls = await tx.voucherLine.findMany({ where: { accountId: a.id, cleared: 'cleared', voucher: { ...POSTED, date: { lte: open.statementDate } } }, select: { id: true, debitPkr: true, creditPkr: true, foreignDebit: true, foreignCredit: true } })
      const difference = r2(n(open.endingBalance) - n(open.beginningBalance) - sum(ls, l => lineAmount(l, a.currency)))
      if (Math.abs(difference) >= EPS) fail(`The difference is ${difference.toLocaleString('en-PK', { minimumFractionDigits: 2 })}. Tick or untick lines until it is 0.00.`)
      await tx.voucherLine.updateMany({ where: { id: { in: ls.map(l => l.id) } }, data: { cleared: 'reconciled', reconciliationId: open.id } })
      return { id: open.id, lines: ls.length }
    })
  }

  /** Drops the reconciliation in progress with the bank charge and interest entered for it; ticks stay */
  async reconcileCancel(accountId: string) {
    const a = await this.bank(accountId)
    const open = await this.prisma.bankReconciliation.findFirst({ where: { accountId: a.id, status: 'in_progress' } })
    if (!open) fail('No reconciliation of this account is in progress.')
    await this.prisma.$transaction(async tx => {
      const made = [open.chargeVoucherId, open.interestVoucherId].filter(Boolean) as string[]
      if (made.length) await this.acc.vouchersDeleteIn(tx, made)
      await tx.bankReconciliation.delete({ where: { id: open.id } })
    })
    return { ok: true }
  }

  /** Reopens the account's last finished reconciliation (admin or director): its lines go back to ticked */
  async reconcileUndo(id: string) {
    const rec = await this.prisma.bankReconciliation.findUnique({ where: { id } })
    if (!rec || rec.status !== 'finished') throw new NotFoundException('Finished reconciliation not found.')
    const last = await this.lastFinished(rec.accountId)
    if (last?.id !== rec.id) fail(`Only the latest reconciliation can be undone. Undo the one of ${fmtLongDate(fmtDateOnly(last!.statementDate)!)} first.`)
    if (await this.prisma.bankReconciliation.count({ where: { accountId: rec.accountId, status: 'in_progress' } })) fail('A reconciliation of this account is in progress. Finish or cancel it first.')
    await this.prisma.$transaction([
      this.prisma.voucherLine.updateMany({ where: { reconciliationId: rec.id }, data: { cleared: 'cleared', reconciliationId: null } }),
      this.prisma.bankReconciliation.update({ where: { id: rec.id }, data: { status: 'in_progress', finishedAt: null, finishedById: null } }),
    ])
    return { ok: true }
  }

  async history(accountId: string) {
    const a = await this.bank(accountId)
    const list = await this.prisma.bankReconciliation.findMany({ where: { accountId: a.id, status: 'finished' }, orderBy: { statementDate: 'desc' } })
    const people = await this.prisma.user.findMany({ where: { id: { in: list.map(r => r.finishedById).filter(Boolean) as string[] } }, select: { id: true, displayName: true } })
    return list.map((r, i) => ({
      id: r.id, statementDate: fmtDateOnly(r.statementDate), beginningBalance: n(r.beginningBalance), endingBalance: n(r.endingBalance),
      finishedAt: r.finishedAt, finishedBy: people.find(p => p.id === r.finishedById)?.displayName ?? null, latest: i === 0,
    }))
  }

  /** The reconciliation report: summary, what was reconciled, and what was still not cleared on the statement date */
  async report(id: string) {
    const rec = await this.prisma.bankReconciliation.findUnique({ where: { id } })
    if (!rec) throw new NotFoundException('Reconciliation not found.')
    const a = await this.bank(rec.accountId)
    const shape = (l: any) => ({
      date: fmtDateOnly(l.voucher.date), number: l.voucher.voucherNumber, type: l.voucher.voucherType,
      payee: l.party?.name ?? l.voucher.party?.name ?? null, memo: l.voucher.memo ?? l.description, amount: lineAmount(l, a.currency),
    })
    const include = { party: { select: { name: true } }, voucher: { select: { voucherNumber: true, voucherType: true, date: true, memo: true, party: { select: { name: true } } } } }
    const [done, pending] = await Promise.all([
      this.prisma.voucherLine.findMany({ where: { reconciliationId: rec.id }, include, orderBy: { voucher: { date: 'asc' } } }),
      this.prisma.voucherLine.findMany({ where: { accountId: a.id, reconciliationId: null, cleared: { not: 'reconciled' }, voucher: { ...POSTED, date: { lte: rec.statementDate } } }, include, orderBy: { voucher: { date: 'asc' } } }),
    ])
    const reconciled = done.map(shape), uncleared = pending.map(shape)
    const finisher = rec.finishedById ? await this.prisma.user.findUnique({ where: { id: rec.finishedById }, select: { displayName: true } }) : null
    return {
      account: { code: a.accountCode, name: a.accountName, currency: a.currency },
      statementDate: fmtDateOnly(rec.statementDate), status: rec.status, finishedAt: rec.finishedAt, finishedBy: finisher?.displayName ?? null,
      beginningBalance: n(rec.beginningBalance), endingBalance: n(rec.endingBalance),
      payments: sum(reconciled.filter(l => l.amount < 0), l => l.amount), deposits: sum(reconciled.filter(l => l.amount > 0), l => l.amount),
      reconciled, uncleared, unclearedTotal: sum(uncleared, l => l.amount),
    }
  }

  // ══ Statement lines (For review) ════════════════════════════════════════════

  /** Saves statement lines read from a file (the browser reads CSV, Excel and OFX); a line already in the feed is left out */
  async import(actorId: string, accountId: string, b: Record<string, any>) {
    const a = await this.bank(accountId)
    if (!Array.isArray(b.rows) || !b.rows.length) fail('The file has no statement lines.')
    if (b.rows.length > 5000) fail('Import at most 5,000 lines at a time.')
    const seen = new Map<string, number>()
    const batchId = randomUUID()
    const rows = (b.rows as Record<string, any>[]).map((r, i) => {
      const date = V.date(r.date, `Line ${i + 1} date`, { required: true })!
      const description = (V.str(r.description, `Line ${i + 1} description`, { max: 500 }) ?? '').replace(/\s+/g, ' ').trim()
      const amount = r2(V.num(r.amount, `Line ${i + 1} amount`, { required: true })!)
      if (!description) fail(`Line ${i + 1} has no description.`)
      if (Math.abs(amount) < EPS) fail(`Line ${i + 1} has no amount.`)
      const reference = V.str(r.reference, `Line ${i + 1} reference`, { max: 100 })?.trim() || null
      // the same line twice in one file is two lines (two equal charges on one day); the same file again adds nothing
      const key = [date, amount.toFixed(2), description.toLowerCase(), (reference ?? '').replace(/^0+/, '')].join('|')
      const k = (seen.get(key) ?? 0) + 1
      seen.set(key, k)
      return { accountId: a.id, date: dateOnly(date), description, amount, reference, externalId: createHash('sha256').update(`${key}|${k}`).digest('hex'), batchId, createdById: actorId }
    })
    const made = await this.prisma.bankTransaction.createMany({ data: rows, skipDuplicates: true })
    await this.prisma.bankConnection.upsert({
      where: { accountId: a.id },
      update: { lastSyncAt: new Date(), ...(b.mapping ? { settings: b.mapping } : {}) },
      create: { accountId: a.id, provider: 'file', lastSyncAt: new Date(), settings: b.mapping ?? undefined },
    })
    const fresh = await this.prisma.bankTransaction.findMany({ where: { batchId } })
    const ruled = await this.applyRules(actorId, fresh)
    return { imported: made.count, skipped: rows.length - made.count, ...ruled }
  }

  async mapping(accountId: string) {
    const a = await this.bank(accountId)
    return (await this.prisma.bankConnection.findUnique({ where: { accountId: a.id } }))?.settings ?? null
  }

  /** Lines by status; lines for review carry what they could be matched to and the rule that fits */
  async feed(accountId: string, status: unknown) {
    const a = await this.bank(accountId)
    const st = V.oneOf(status, 'Status', STATUSES) ?? 'review'
    // Added holds the matched lines too, as in QuickBooks
    const rows = await this.prisma.bankTransaction.findMany({ where: { accountId: a.id, status: st === 'added' ? { in: ['added', 'matched'] } : st }, orderBy: [{ date: 'desc' }, { createdAt: 'asc' }], take: 1000 })
    const counts = await this.prisma.bankTransaction.groupBy({ by: ['status'], where: { accountId: a.id }, _count: true })
    const made = await this.prisma.voucher.findMany({
      where: { id: { in: rows.map(r => r.voucherId).filter(Boolean) as string[] } }, select: { id: true, voucherNumber: true, voucherType: true },
    })
    const matchedLines = await this.prisma.voucherLine.findMany({
      where: { id: { in: rows.map(r => r.matchLineId).filter(Boolean) as string[] } }, select: { id: true, voucher: { select: { id: true, voucherNumber: true } } },
    })
    const hints = st === 'review' ? await this.suggest(a, rows) : new Map()
    return {
      counts: Object.fromEntries(STATUSES.map(s => [s, counts.find(c => c.status === s)?._count ?? 0])),
      rows: rows.map(r => {
        const v = made.find(x => x.id === r.voucherId) ?? matchedLines.find(l => l.id === r.matchLineId)?.voucher
        return {
          id: r.id, date: fmtDateOnly(r.date), description: r.description, amount: n(r.amount), reference: r.reference, status: r.status,
          entry: v ? { id: v.id, number: v.voucherNumber } : null, ...(hints.get(r.id) ?? {}),
        }
      }),
    }
  }

  /** Entries already in the books with the same amount within the days set in Settings, open invoices or bills of that amount, and the rule */
  private async suggest(a: Acc, rows: Row[]) {
    const out = new Map<string, { matches: any[]; documents: any[]; rule: any }>()
    if (!rows.length) return out
    const t = rows.map(r => r.date.getTime()), { matchDays } = await companySettings(this.prisma)
    const [taken, lines, rules] = await Promise.all([
      this.prisma.bankTransaction.findMany({ where: { accountId: a.id, status: { in: ['matched', 'added'] } }, select: { matchLineId: true, voucherId: true } }),
      this.prisma.voucherLine.findMany({
        where: { accountId: a.id, cleared: { not: 'reconciled' }, voucher: { ...POSTED, date: { gte: dateOnly(addDays(fmtDateOnly(new Date(Math.min(...t)))!, -matchDays)), lte: dateOnly(addDays(fmtDateOnly(new Date(Math.max(...t)))!, matchDays)) } } },
        include: { party: { select: { name: true } }, voucher: { select: { id: true, voucherNumber: true, voucherType: true, date: true, memo: true, party: { select: { name: true } } } } },
      }),
      this.prisma.bankRule.findMany({ where: { id: { in: rows.map(r => r.ruleId).filter(Boolean) as string[] } } }),
    ])
    const usedLines = new Set(taken.map(x => x.matchLineId)), usedVouchers = new Set(taken.map(x => x.voucherId))
    const free = lines.filter(l => !usedLines.has(l.id) && !usedVouchers.has(l.voucherId))
    const needDocs = rows.some(r => n(r.amount) > 0), needBills = rows.some(r => n(r.amount) < 0)
    const [invoices, bills] = await Promise.all([needDocs ? this.arAp.openDocuments('customer') : [], needBills ? this.arAp.openDocuments('vendor') : []])
    const names = await this.names(rules)
    for (const r of rows) {
      const amt = n(r.amount)
      const matches = free
        .filter(l => Math.abs(lineAmount(l, a.currency) - amt) < EPS && days(l.voucher.date, r.date) <= matchDays)
        .sort((x, y) => days(x.voucher.date, r.date) - days(y.voucher.date, r.date))
        .slice(0, 5)
        .map(l => ({ lineId: l.id, voucherId: l.voucher.id, number: l.voucher.voucherNumber, date: fmtDateOnly(l.voucher.date), payee: l.party?.name ?? l.voucher.party?.name ?? null, memo: l.voucher.memo ?? l.description }))
      const documents = (amt > 0 ? invoices : bills)
        .filter(d => d.currency === a.currency && Math.abs(d.open - Math.abs(amt)) < EPS)
        .slice(0, 5)
        .map(d => ({ id: d.id, number: d.number, type: d.type, date: d.date, party: d.party?.name ?? null, open: d.open }))
      const rule = rules.find(x => x.id === r.ruleId)
      out.set(r.id, { matches, documents, rule: rule ? { id: rule.id, name: rule.name, categoryId: rule.categoryId, category: names.get(rule.categoryId!) ?? null, partyId: rule.partyId, party: names.get(rule.partyId!) ?? null, memo: rule.memo } : null })
    }
    return out
  }

  private async names(rules: { categoryId: string | null; partyId: string | null }[]) {
    const [accs, parties] = await Promise.all([
      this.prisma.account.findMany({ where: { id: { in: rules.map(r => r.categoryId).filter(Boolean) as string[] } }, select: { id: true, accountName: true } }),
      this.prisma.accountingParty.findMany({ where: { id: { in: rules.map(r => r.partyId).filter(Boolean) as string[] } }, select: { id: true, name: true } }),
    ])
    return new Map<string, string>([...accs.map(x => [x.id, x.accountName] as [string, string]), ...parties.map(x => [x.id, x.name] as [string, string])])
  }

  private async row(id: string, status = 'review') {
    const r = await this.prisma.bankTransaction.findUnique({ where: { id } })
    if (!r) throw new NotFoundException('Statement line not found.')
    if (r.status !== status) fail(status === 'review' ? 'This line was already reviewed.' : 'This line has changed. Refresh the list.')
    return r
  }

  /** Marks the line reviewed inside the entry's own transaction; a second click finds it taken */
  private async claim(tx: Tx, id: string, data: Prisma.BankTransactionUncheckedUpdateManyInput) {
    const r = await tx.bankTransaction.updateMany({ where: { id, status: 'review' }, data })
    if (!r.count) fail('This line was already reviewed.')
  }

  /**
   * Adds the line as a new entry: money out as an expense, money in as a deposit, or a transfer with
   * another bank or cash account. The lines must add up to the statement amount.
   */
  async add(actorId: string, id: string, b: Record<string, any>) {
    const r = await this.row(id)
    return this.addRow(actorId, r, b)
  }

  private async addRow(actorId: string, r: Row, b: Record<string, any>) {
    const a = await this.bank(r.accountId)
    const amt = n(r.amount), size = r2(Math.abs(amt)), out = amt < 0
    const kind = V.oneOf(b.kind, 'Kind', ['entry', 'transfer']) ?? 'entry'
    const exchangeRate = a.currency === 'PKR' ? 1 : V.num(b.exchangeRate, 'Exchange rate', { required: true, min: 0.000001 })!
    const memo = V.str(b.memo, 'Memo', { max: 1000 }) ?? r.description
    const common = { date: fmtDateOnly(r.date), currency: a.currency, exchangeRate, memo, referenceNumber: r.reference ?? undefined }
    let body: Record<string, any>
    if (kind === 'transfer') {
      const other = V.str(b.otherAccountId, 'Transfer account', { required: true })!
      body = out
        ? { ...common, formType: 'transfer', paymentAccountId: a.id, lines: [{ accountId: other, amount: size }] }
        : { ...common, formType: 'transfer', paymentAccountId: other, lines: [{ accountId: a.id, amount: size }] }
    } else {
      if (!Array.isArray(b.lines) || !b.lines.length) fail('Choose the account for this line.')
      const lines = (b.lines as Record<string, any>[]).map((l, i) => ({
        accountId: V.str(l.accountId, `Line ${i + 1} account`, { required: true })!,
        amount: r2(V.num(l.amount, `Line ${i + 1} amount`, { required: true, min: 0.01 })!),
        description: V.str(l.description, `Line ${i + 1} description`, { max: 500 }) ?? r.description,
      }))
      if (Math.abs(sum(lines, l => l.amount) - size) >= EPS) fail(`The lines add up to ${sum(lines, l => l.amount).toFixed(2)}, not the statement's ${size.toFixed(2)}.`)
      body = { ...common, formType: out ? 'expense' : 'bank_deposit', paymentAccountId: a.id, partyId: V.str(b.partyId, 'Payee') ?? undefined, lines }
    }
    const v = await this.acc.vouchersStore(actorId, body, {
      after: async (tx, saved) => {
        await this.tick(tx, saved.id, a.id)
        await this.claim(tx, r.id, { status: 'added', voucherId: saved.id })
      },
    })
    return { id: v.id, number: v.voucherNumber }
  }

  /**
   * Matches the line to what the books already hold: an entry on this account (its line is ticked), or an
   * open invoice (money in: records the payment received) or bill (money out: records the bill payment).
   */
  async match(actorId: string, id: string, b: Record<string, any>) {
    const r = await this.row(id)
    const a = await this.bank(r.accountId)
    const amt = n(r.amount), size = r2(Math.abs(amt))
    const lineId = V.str(b.lineId, 'Entry')
    if (lineId) {
      const l = await this.prisma.voucherLine.findFirst({ where: { id: lineId, accountId: a.id, voucher: POSTED } })
      if (!l) fail('That entry is not on this account.')
      if (l.cleared === 'reconciled') fail('That entry is already reconciled.')
      if (Math.abs(lineAmount(l, a.currency) - amt) >= EPS) fail('That entry is for a different amount.')
      if (await this.prisma.bankTransaction.count({ where: { OR: [{ matchLineId: l.id }, { voucherId: l.voucherId }], status: { in: ['matched', 'added'] } } })) fail('That entry is already matched to another statement line.')
      await this.prisma.$transaction(async tx => {
        await this.claim(tx, r.id, { status: 'matched', matchLineId: l.id })
        await tx.voucherLine.updateMany({ where: { id: l.id, cleared: 'uncleared' }, data: { cleared: 'cleared' } })
      })
      return { ok: true }
    }
    const docId = V.str(b.documentId, 'Invoice or bill', { required: true })!
    const doc = await this.prisma.voucher.findUnique({ where: { id: docId }, select: { id: true, voucherType: true, partyId: true, currency: true, status: true } })
    if (!doc || doc.status !== 'posted' || doc.voucherType !== (amt > 0 ? 'INV' : 'BILL')) fail(amt > 0 ? 'Choose an open invoice for money in.' : 'Choose an open bill for money out.')
    if (doc.currency !== a.currency) fail(`That ${amt > 0 ? 'invoice' : 'bill'} is in ${doc.currency}, the account in ${a.currency}.`)
    const exchangeRate = a.currency === 'PKR' ? undefined : V.num(b.exchangeRate, 'Exchange rate', { required: true, min: 0.000001 })
    const common = { date: fmtDateOnly(r.date), applications: [{ targetId: doc.id, amount: size }], reference: r.reference ?? undefined, memo: r.description, exchangeRate }
    // shortcut: the payment and the line's status are two transactions; a failure between them leaves the line for review with the payment made
    const paid = amt > 0
      ? await this.arAp.receivePayment(actorId, { ...common, partyId: doc.partyId, amount: size, depositToId: a.id })
      : (await this.arAp.payBills(actorId, { ...common, paymentAccountId: a.id }))[0]
    await this.prisma.$transaction(async tx => {
      await this.tick(tx, paid.id, a.id)
      await this.claim(tx, r.id, { status: 'added', voucherId: paid.id })
    })
    return { id: paid.id, number: paid.voucherNumber }
  }

  async exclude(ids: unknown) {
    const list = Array.isArray(ids) ? ids.map(String) : fail('Lines must be a list.')
    const r = await this.prisma.bankTransaction.updateMany({ where: { id: { in: list }, status: 'review' }, data: { status: 'excluded' } })
    return { count: r.count }
  }

  /** Back to review: an excluded line comes back, a match is undone, an entry added from the line is deleted */
  async undo(id: string) {
    const r = await this.prisma.bankTransaction.findUnique({ where: { id } })
    if (!r) throw new NotFoundException('Statement line not found.')
    if (r.status === 'review') return { ok: true }
    await this.prisma.$transaction(async tx => {
      if (r.status === 'added' && r.voucherId) await this.acc.vouchersDeleteIn(tx, [r.voucherId])   // refused by the books lock or a finished reconciliation
      if (r.status === 'matched' && r.matchLineId) await tx.voucherLine.updateMany({ where: { id: r.matchLineId, cleared: 'cleared' }, data: { cleared: 'uncleared' } })
      await tx.bankTransaction.update({ where: { id: r.id }, data: { status: 'review', voucherId: null, matchLineId: null } })
    })
    return { ok: true }
  }

  /** Accepts what is suggested for many lines at once: the single best match, else the rule's account */
  async accept(actorId: string, ids: unknown) {
    const list = Array.isArray(ids) ? ids.map(String).slice(0, 500) : fail('Lines must be a list.')
    const rows = await this.prisma.bankTransaction.findMany({ where: { id: { in: list }, status: 'review' } })
    let done = 0
    const skipped: string[] = []
    for (const accountId of [...new Set(rows.map(r => r.accountId))]) {
      const mine = rows.filter(r => r.accountId === accountId)
      const hints = await this.suggest(await this.bank(accountId), mine)
      for (const r of mine) {
        const h = hints.get(r.id)!
        try {
          if (h.matches.length === 1) await this.match(actorId, r.id, { lineId: h.matches[0].lineId })
          else if (h.rule?.categoryId) await this.addRow(actorId, r, { lines: [{ accountId: h.rule.categoryId, amount: Math.abs(n(r.amount)) }], partyId: h.rule.partyId, memo: h.rule.memo ?? undefined })
          else { skipped.push(r.description); continue }
          done++
        } catch { skipped.push(r.description) }
      }
    }
    return { done, skipped }
  }

  // ══ Bank rules ══════════════════════════════════════════════════════════════

  async rules() {
    const list = await this.prisma.bankRule.findMany({ orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }] })
    const names = await this.names(list)
    const accs = await this.prisma.account.findMany({ where: { id: { in: list.map(r => r.accountId).filter(Boolean) as string[] } }, select: { id: true, accountName: true } })
    return list.map(r => ({
      ...r, minAmount: r.minAmount === null ? null : n(r.minAmount), maxAmount: r.maxAmount === null ? null : n(r.maxAmount),
      category: names.get(r.categoryId!) ?? null, party: names.get(r.partyId!) ?? null, account: accs.find(x => x.id === r.accountId)?.accountName ?? null,
    }))
  }

  async ruleSave(actorId: string, id: string | null, b: Record<string, any>) {
    const data = {
      name: V.str(b.name, 'Rule name', { required: true, max: 100 })!,
      priority: Math.round(V.num(b.priority, 'Priority', { min: 1, max: 9999 }) ?? 100),
      isActive: V.bool(b.isActive) ?? true,
      accountId: V.str(b.accountId, 'Bank account') ?? null,
      direction: V.oneOf(b.direction, 'Money in or out', DIRECTIONS, { required: true })!,
      textContains: V.str(b.textContains, 'Text', { max: 200 })?.trim() || null,
      minAmount: V.num(b.minAmount, 'Smallest amount', { min: 0 }) ?? null,
      maxAmount: V.num(b.maxAmount, 'Largest amount', { min: 0 }) ?? null,
      action: V.oneOf(b.action, 'Action', ACTIONS, { required: true })!,
      categoryId: V.str(b.categoryId, 'Account') ?? null,
      partyId: V.str(b.partyId, 'Payee') ?? null,
      memo: V.str(b.memo, 'Memo', { max: 500 }) ?? null,
    }
    if (data.accountId) await this.bank(data.accountId)
    if (!data.textContains && data.minAmount === null && data.maxAmount === null) fail('Give the rule some text or an amount to look for.')
    if (data.minAmount !== null && data.maxAmount !== null && data.minAmount > data.maxAmount) fail('The smallest amount is more than the largest.')
    if (data.action !== 'exclude' && !data.categoryId) fail('Choose the account the rule puts lines in.')
    const saved = id
      ? await this.prisma.bankRule.update({ where: { id }, data })
      : await this.prisma.bankRule.create({ data: { ...data, createdById: actorId } })
    await this.reapply(actorId)
    return saved
  }

  async ruleDelete(actorId: string, id: string) {
    await this.prisma.$transaction([
      this.prisma.bankTransaction.updateMany({ where: { ruleId: id, status: 'review' }, data: { ruleId: null } }),
      this.prisma.bankRule.delete({ where: { id } }),
    ])
    await this.reapply(actorId)
    return { ok: true }
  }

  /** A saved rule acts on what is already waiting for review too, as in QuickBooks */
  private async reapply(actorId: string) {
    const waiting = await this.prisma.bankTransaction.findMany({ where: { status: 'review' }, orderBy: { date: 'asc' }, take: 2000 })
    await this.prisma.bankTransaction.updateMany({ where: { id: { in: waiting.map(r => r.id) }, ruleId: { not: null } }, data: { ruleId: null } })
    await this.applyRules(actorId, waiting)
  }

  /** The first active rule (lowest priority) whose conditions all fit each line suggests, adds or excludes it */
  private async applyRules(actorId: string, rows: Row[]) {
    const rules = await this.prisma.bankRule.findMany({ where: { isActive: true }, orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }] })
    let added = 0, excluded = 0
    if (!rules.length) return { added, excluded }
    for (const r of rows) {
      const amt = n(r.amount), size = Math.abs(amt), text = r.description.toLowerCase()
      const rule = rules.find(x =>
        (!x.accountId || x.accountId === r.accountId) && x.direction === (amt > 0 ? 'in' : 'out') &&
        (!x.textContains || text.includes(x.textContains.toLowerCase())) &&
        (x.minAmount === null || size >= n(x.minAmount) - EPS) && (x.maxAmount === null || size <= n(x.maxAmount) + EPS))
      if (!rule) continue
      if (rule.action === 'exclude') { await this.prisma.bankTransaction.update({ where: { id: r.id }, data: { status: 'excluded', ruleId: rule.id } }); excluded++; continue }
      await this.prisma.bankTransaction.update({ where: { id: r.id }, data: { ruleId: rule.id } })
      if (rule.action === 'add') {
        try { await this.addRow(actorId, { ...r, ruleId: rule.id }, { lines: [{ accountId: rule.categoryId, amount: size }], partyId: rule.partyId, memo: rule.memo ?? undefined }); added++ }
        catch { /* stays for review with the rule as its suggestion (a locked month, a foreign account needing a rate) */ }
      }
    }
    return { added, excluded }
  }
}
