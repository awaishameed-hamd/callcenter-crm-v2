import { Injectable, NotFoundException, Inject, Optional, forwardRef } from '@nestjs/common'
import { randomUUID } from 'crypto'
import { Prisma, Voucher } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { V, fail, pageArgs, toPage } from '../../common/utils/validate'
import { companySettings, yearStart } from '../../common/company'
import { PKT_TZ, todayIn, dateOnly, fmtDateOnly, parseYmd, addDays } from '../../common/utils/time'
import { DEFAULT_COA, DEFAULT_SUBS, DEFAULT_EXTRA_CLASSES } from './default-coa'
import { FixedAssetsService } from './fixed-assets.service'
import { isWht, taxOn, kindProblem, rateFor } from './tax'
import { payTax, readTaxPaid } from './tax-paid'
import { readPartyTax, readPicks, recordWithheld, sectionLabel, toSection, workOutOrFail, type Worked } from './withholding'

type Tx = Prisma.TransactionClient
/** Vouchers Record Transaction and the invoice and bill forms make, which can be edited in place. */
const EDITABLE = ['CPV', 'BPV', 'CRV', 'BRV', 'JV', 'INV', 'BILL', 'TRF']
type Editable = { id: string; voucherNumber: string; voucherType: string; date: Date }

const ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'revenue', 'expense']
const PARTY_TYPES   = ['customer', 'supplier', 'both']
const FORM_TYPES    = ['expense', 'sales_receipt', 'invoice', 'credit_memo', 'write_off', 'vendor_credit', 'bill', 'bank_deposit', 'cheque', 'journal', 'transfer']
const NEEDS_PAYMENT_ACCOUNT = ['expense', 'sales_receipt', 'bank_deposit', 'cheque', 'transfer']
/** Bank and cash accounts, the two ends of a transfer (Undeposited Funds is not one). */
export const isMoneyAccount = (a: { accountType: string; level3: string | null; level4: string | null }) =>
  a.accountType === 'asset' && a.level3 !== 'Undeposited Funds' && /bank|cash/i.test(`${a.level3 ?? ''} ${a.level4 ?? ''}`)
const NOTES_REQUIRED     = ['Property, Plant & Equipment', 'Intangible Assets', 'Right of Use Assets', 'Investment Properties', 'Lease Liability', 'Concession Assets']
const SUB_NOTES_REQUIRED = ['Property, Plant & Equipment', 'Intangible Assets', 'Investment Properties']
/** What the by-segment reports split income and expenses by (user, 2026-12-17); party = customer or vendor. */
const SEGMENTS = ['costCentre', 'project', 'location', 'service', 'party'] as const
type Segment = (typeof SEGMENTS)[number]
const SEGMENT_COL = { costCentre: 'costCentreId', project: 'projectId', location: 'locationId', service: 'serviceId' } as const

const normalBalance = (type: string) => (type === 'asset' || type === 'expense' ? 'debit' : 'credit')
type Classified = { level1: string; level2: string; level3: string; level4: string | null; level5: string | null; accountType: string; normalBalance: string }
/** A sub-account always carries its parent's classification, so reports group it with the parent. */
const inherit = (p: Classified): Classified => ({ level1: p.level1, level2: p.level2, level3: p.level3, level4: p.level4, level5: p.level5, accountType: p.accountType, normalBalance: p.normalBalance })
// These use customers, vendors or deposits as their sub-ledger, and the books find them by classification
const NO_SUB_ACCOUNTS = ['Accounts Receivable', 'Accounts Payable', 'Undeposited Funds']
const n = (v: Prisma.Decimal | number | null | undefined) => Number(v ?? 0)
const r2 = (v: number) => Math.round(v * 100) / 100
/** A voucher amount in its own currency, in rupees (the ledger's currency). */
export const toPkr = (amount: number, rate: number) => r2(amount * rate)
// A reversed voucher stays in the ledger next to its reversing journal, so the two net to zero.
// (The Laravel CRM dropped reversed originals from totals, which double-counted every reversal.)
export const POSTED: Prisma.VoucherWhereInput = { status: { in: ['posted', 'reversed'] } }

/** Accounts receivable and payable, Undeposited Funds and exchange differences: found by classification. Those with `match`: by name. */
export const SYSTEM_ACCOUNTS = {
  ar:     { code: '123000001', name: 'Accounts Receivable', l1: 'Assets',      l2: 'Current Assets',      l3: 'Accounts Receivable', type: 'asset' },
  ap:     { code: '351000001', name: 'Accounts Payable',    l1: 'Liabilities', l2: 'Current Liabilities', l3: 'Accounts Payable',    type: 'liability' },
  uf:     { code: '127000001', name: 'Undeposited Funds',   l1: 'Assets',      l2: 'Current Assets',      l3: 'Undeposited Funds',   type: 'asset' },
  fxGain: { code: '462000002', name: 'Exchange Gain',       l1: 'Revenue',     l2: 'Other Income',        l3: 'Exchange Gain/Loss',  type: 'revenue' },
  fxLoss: { code: '582000002', name: 'Exchange Loss',       l1: 'Expenses',    l2: 'Finance Costs',       l3: 'Exchange Gain/Loss',  type: 'expense' },
  // What a credit memo is charged to, by its reason (user, 2026-12-19). Returns sit with the income they take away from.
  badDebt:     { code: '595000009', name: 'Bad Debts',                   l1: 'Expenses', l2: 'Administrative Expenses', l3: 'Other Administrative Expenses', type: 'expense', match: 'bad debt' },
  salesReturn: { code: '461000007', name: 'Sales Returns & Allowances', l1: 'Revenue',  l2: 'Operating Revenue',       l3: 'Services Income',               type: 'revenue', match: 'sales return' },
  // What a vendor credit is booked to (user, 2026-12-23): a bill the vendor forgives, or a discount they give
  writtenBack:      { code: '463000002', name: 'Liabilities Written Back', l1: 'Revenue', l2: 'Other Income', l3: 'Other Income', type: 'revenue', match: 'written back' },
  discountReceived: { code: '463000003', name: 'Discount Received',        l1: 'Revenue', l2: 'Other Income', l3: 'Other Income', type: 'revenue', match: 'discount received' },
  // Fixed asset registers (user, 2026-12-23): one gain/loss account for disposals, as asked; gains are other income, never revenue (IAS 16.68)
  disposalGainLoss: { code: '463000004', name: 'Gain/Loss on Disposal of Fixed Assets',       l1: 'Revenue',  l2: 'Other Income',       l3: 'Other Income',             type: 'revenue', match: 'disposal of fixed assets' },
  fvGainLoss:       { code: '463000005', name: 'Fair Value Gain/Loss on Investment Property', l1: 'Revenue',  l2: 'Other Income',       l3: 'Other Income',             type: 'revenue', match: 'fair value gain' },
  impairmentLoss:   { code: '575000001', name: 'Impairment Loss on Assets',                   l1: 'Expenses', l2: 'Operating Expenses', l3: 'Other Operating Expenses', type: 'expense', match: 'impairment loss' },
  revaluationLoss:  { code: '575000002', name: 'Revaluation Loss on Assets',                  l1: 'Expenses', l2: 'Operating Expenses', l3: 'Other Operating Expenses', type: 'expense', match: 'revaluation loss' },
  // Other comprehensive income, kept in equity (IAS 16.39)
  revalSurplus:     { code: '232000003', name: 'Revaluation Surplus',                         l1: 'Equity',   l2: 'Reserves',           l3: 'Revaluation Reserve',      type: 'equity',  match: 'revaluation surplus' },
  retainedEarnings: { code: '232000001', name: 'Retained Earnings',                           l1: 'Equity',   l2: 'Share Capital',      l3: 'Retained Earnings',        type: 'equity',  match: 'retained earnings' },
  openingBf:        { code: '232000002', name: 'Opening Balances Brought Forward',            l1: 'Equity',   l2: 'Share Capital',      l3: 'Retained Earnings',        type: 'equity',  match: 'opening balances' },
  // Tax codes post here by default (Phase 3): output and input sales tax, withholding we deduct, and withholding customers deduct from us
  outputTax:  { code: '354000003', name: 'Sales Tax Payable',       l1: 'Liabilities', l2: 'Current Liabilities', l3: 'Tax Liabilities',      type: 'liability', match: 'sales tax payable' },
  inputTax:   { code: '126000003', name: 'Sales Tax Receivable',    l1: 'Assets',      l2: 'Current Assets',      l3: 'Other Current Assets', type: 'asset',     match: 'sales tax receivable' },
  whtPayable: { code: '354000001', name: 'Withholding Tax Payable', l1: 'Liabilities', l2: 'Current Liabilities', l3: 'Tax Liabilities',      type: 'liability', match: 'withholding tax payable' },
  advanceTax: { code: '126000002', name: 'Advance Income Tax',      l1: 'Assets',      l2: 'Current Assets',      l3: 'Other Current Assets', type: 'asset',     match: 'advance income tax' },
  salesTaxHeld: { code: '126000005', name: 'Sales Tax Withheld by Customers', l1: 'Assets', l2: 'Current Assets',    l3: 'Other Current Assets', type: 'asset',     match: 'sales tax withheld' },
  // Payroll statutory items (Phase 7), made the first time one is switched on: what is owed, and the company's own cost
  salaryTax:       { code: '354000004', name: 'Income Tax on Salaries Payable',        l1: 'Liabilities', l2: 'Current Liabilities',     l3: 'Tax Liabilities',               type: 'liability', match: 'income tax on salaries' },
  eobiPayable:     { code: '352000002', name: 'EOBI Payable',                          l1: 'Liabilities', l2: 'Current Liabilities',     l3: 'Accrued Liabilities',           type: 'liability', match: 'eobi payable' },
  pessiPayable:    { code: '352000003', name: 'Social Security Payable',               l1: 'Liabilities', l2: 'Current Liabilities',     l3: 'Accrued Liabilities',           type: 'liability', match: 'social security payable' },
  pfPayable:       { code: '352000004', name: 'Provident Fund Payable',                l1: 'Liabilities', l2: 'Current Liabilities',     l3: 'Accrued Liabilities',           type: 'liability', match: 'provident fund payable' },
  gratuityPayable: { code: '344000001', name: 'Gratuity Payable',                      l1: 'Liabilities', l2: 'Non-Current Liabilities', l3: 'Other Non-Current Liabilities', type: 'liability', match: 'gratuity payable' },
  staffLoans:      { code: '126000004', name: 'Loans to Employees',                    l1: 'Assets',      l2: 'Current Assets',          l3: 'Other Current Assets',          type: 'asset',     match: 'loans to employees' },
  eobiCost:        { code: '591000002', name: 'EOBI Contribution',                     l1: 'Expenses',    l2: 'Administrative Expenses', l3: 'Salaries and Wages',            type: 'expense',   match: 'eobi contribution' },
  pessiCost:       { code: '591000003', name: 'Social Security Contribution',          l1: 'Expenses',    l2: 'Administrative Expenses', l3: 'Salaries and Wages',            type: 'expense',   match: 'social security contribution' },
  pfCost:          { code: '591000004', name: 'Provident Fund Contribution',           l1: 'Expenses',    l2: 'Administrative Expenses', l3: 'Salaries and Wages',            type: 'expense',   match: 'provident fund contribution' },
  gratuityCost:    { code: '591000005', name: 'Gratuity Expense',                      l1: 'Expenses',    l2: 'Administrative Expenses', l3: 'Salaries and Wages',            type: 'expense',   match: 'gratuity expense' },
} as const

@Injectable()
export class AccountingService {
  readonly fa: FixedAssetsService
  // The WhatsApp worker and the checks build this by hand: they get a register of their own (no nightly run there)
  constructor(private prisma: PrismaService, @Optional() @Inject(forwardRef(() => FixedAssetsService)) fa?: FixedAssetsService) {
    this.fa = fa ?? new FixedAssetsService(prisma, this)
  }
  /** Currencies entries may use (Accounting Settings); PKR first */
  async currencies() { return (await this.fa.settings()).currencies }


  // ══ Chart of accounts ═══════════════════════════════════════════════════════

  async lineTotals(where: Prisma.VoucherLineWhereInput = {}) {
    const rows = await this.prisma.voucherLine.groupBy({
      by: ['accountId'],
      where: { ...where, voucher: { ...POSTED, ...(where.voucher as Prisma.VoucherWhereInput ?? {}) } },
      _sum: { debitPkr: true, creditPkr: true },
    })
    return new Map(rows.map(r => [r.accountId, { d: n(r._sum.debitPkr), c: n(r._sum.creditPkr) }]))
  }

  async coaIndex(q: Record<string, string | undefined>) {
    const where: Prisma.AccountWhereInput = {}
    if (q.search) {
      const s = { contains: q.search, mode: 'insensitive' as const }
      where.OR = [{ accountCode: s }, { accountName: s }]
    }
    if (q.type) where.accountType = q.type
    if (V.bool(q.postingOnly)) where.isPosting = true
    if (q.active !== undefined) where.isActive = V.bool(q.active) ?? false
    const [accounts, totals] = await Promise.all([
      this.prisma.account.findMany({ where, orderBy: { accountCode: 'asc' } }),
      this.lineTotals(),
    ])
    return accounts.map(a => {
      const t = totals.get(a.id) ?? { d: 0, c: 0 }
      return { ...a, balance: r2(a.normalBalance === 'debit' ? t.d - t.c : t.c - t.d) }
    })
  }

  private readAccount(b: Record<string, any>, currencies: string[]) {
    const accountType = V.oneOf(b.accountType, 'Account type', ACCOUNT_TYPES, { required: true })!
    const data = {
      accountCode: V.str(b.accountCode, 'Account code', { required: true, max: 20 })!,
      accountName: V.str(b.accountName, 'Account name', { required: true, max: 255 })!,
      level1:      V.str(b.level1, 'Level 1', { required: true })!,
      level2:      V.str(b.level2, 'Main classification', { required: true })!,
      level3:      V.str(b.level3, 'Sub classification', { required: true })!,
      level4:      V.str(b.level4, 'Notes classification') ?? null,
      level5:      V.str(b.level5, 'Sub notes classification') ?? null,
      accountType,
      normalBalance: normalBalance(accountType),
      currency:    V.oneOf(b.currency, 'Currency', currencies, { required: true })!,
      isPosting:   V.bool(b.isPosting) ?? true,
      description: V.str(b.description, 'Description') ?? null,
    }
    if (NOTES_REQUIRED.includes(data.level3) && !data.level4) fail('Notes Classification is required for this Sub Classification.')
    if (SUB_NOTES_REQUIRED.includes(data.level3) && !data.level5) fail('Sub Notes Classification is required for PPE, Intangible Assets, and Investment Properties.')
    return data
  }

  private async assertCodeFree(code: string, ignoreId?: string, db: Tx | PrismaService = this.prisma) {
    const hit = await db.account.findUnique({ where: { accountCode: code }, select: { id: true } })
    if (hit && hit.id !== ignoreId) fail('The account code has already been taken.')
  }

  /** `tx`: inside an import, so accounts made earlier in the same file count */
  async coaStore(b: Record<string, any>, tx?: Tx) {
    const parentId = V.str(b.parentId, 'Parent account') ?? null
    if (parentId) return this.subAccountStore(parentId, b, tx)
    const data = this.readAccount(b, await this.currencies())
    await this.assertCodeFree(data.accountCode, undefined, tx)
    return (tx ?? this.prisma).account.create({ data: { ...data, isActive: true } })
  }

  /** A sub-account gets the code parent-1, parent-2… and the parent becomes a heading that only totals its sub-accounts. */
  private async subAccountStore(parentId: string, b: Record<string, any>, tx?: Tx) {
    const db = tx ?? this.prisma
    const p = await db.account.findUnique({ where: { id: parentId } })
    if (!p) fail('The selected parent account is invalid.')
    if (p.parentId) fail('A sub-account cannot have sub-accounts of its own.')
    if (NO_SUB_ACCOUNTS.includes(p.level3)) fail(`${p.level3} cannot have sub-accounts.`)
    await this.fa.assertNoSubAccounts(p)
    const kids = await db.account.findMany({ where: { parentId }, select: { accountCode: true } })
    const next = Math.max(0, ...kids.map(k => Number(k.accountCode.split('-').pop()) || 0)) + 1
    const accountCode = `${p.accountCode}-${next}`
    await this.assertCodeFree(accountCode, undefined, db)
    const make = async (t: Tx) => [await t.account.create({
        data: {
          accountCode, ...inherit(p), parentId, isPosting: true, isActive: true,
          accountName: V.str(b.accountName, 'Account name', { required: true, max: 255 })!,
          currency:    V.oneOf(b.currency, 'Currency', await this.currencies()) ?? p.currency,
          description: V.str(b.description, 'Description') ?? null,
        },
      }), await t.account.update({ where: { id: parentId }, data: { isPosting: false } })]
    const [acc] = await (tx ? make(tx) : this.prisma.$transaction(make))
    return acc
  }

  async coaUpdate(id: string, b: Record<string, any>) {
    const acc = await this.account(id)
    const isActive = V.bool(b.isActive) ?? true
    if (acc.isActive && !isActive) { await this.assertNotPayrollLinked(acc); await this.fa.assertNotLinked(acc) }
    if (acc.parentId) {
      // A sub-account keeps its code and its parent's classification: only its name, currency and notes change
      const p = await this.account(acc.parentId)
      return this.prisma.account.update({
        where: { id },
        data: {
          ...inherit(p), isActive,
          accountName: V.str(b.accountName, 'Account name', { required: true, max: 255 })!,
          currency:    V.oneOf(b.currency, 'Currency', await this.currencies(), { required: true })!,
          description: V.str(b.description, 'Description') ?? null,
        },
      })
    }
    const data = this.readAccount(b, await this.currencies())
    await this.assertCodeFree(data.accountCode, id)
    const kids = await this.prisma.account.findMany({ where: { parentId: id }, select: { id: true, accountCode: true } })
    if (!kids.length) return this.prisma.account.update({ where: { id }, data: { ...data, isActive } })
    // A heading stays non-posting, and its sub-accounts follow its classification and code
    const [saved] = await this.prisma.$transaction([
      this.prisma.account.update({ where: { id }, data: { ...data, isPosting: false, isActive } }),
      ...kids.map(k => this.prisma.account.update({ where: { id: k.id }, data: { ...inherit(data), accountCode: `${data.accountCode}-${k.accountCode.split('-').pop()}` } })),
    ])
    return saved
  }

  /**
   * Deletes an account for good only when nothing uses it (user, 2026-12-18): no entries, no sub-accounts,
   * no budget, WhatsApp entry or rule, salary payment, and no link to Payroll. Anything else: deactivate it.
   */
  async coaDestroy(id: string) {
    const acc = await this.account(id)
    const [kids, lines, paidFrom, budgets, waEntries, waRules, salaryPays] = await Promise.all([
      this.prisma.account.count({ where: { parentId: id } }),
      this.prisma.voucherLine.count({ where: { accountId: id } }),
      this.prisma.voucher.count({ where: { paymentAccountId: id } }),
      this.prisma.accountingBudget.count({ where: { accountId: id } }),
      Promise.all([this.prisma.inboxItem.count({ where: { paymentAccountId: id } }), this.prisma.inboxLine.count({ where: { accountId: id } })]).then(([a, b]) => a + b),
      this.prisma.inboxRule.count({ where: { OR: [{ accountId: id }, { paymentAccountId: id }] } }),
      this.prisma.payrollPayment.count({ where: { paymentAccountId: id } }),
    ])
    const held = [
      kids && 'sub-accounts', lines + paidFrom && 'entries in the books', budgets && 'a budget',
      waEntries && 'WhatsApp entries', waRules && 'a WhatsApp rule', salaryPays && 'salary payments',
    ].filter(Boolean)
    if (held.length) fail(`"${acc.accountName}" has ${held.join(', ')}. Deactivate it instead.`)
    await this.assertNotPayrollLinked(acc)
    await this.fa.assertNotLinked(acc)
    await this.prisma.account.delete({ where: { id } })
    return { deleted: acc.accountName }
  }

  /**
   * An account Payroll posts to stays active even with no entries (user, 2026-12-18), or approving payroll
   * would fail: the salary journal accounts, an item's account, a rule's account, a waiting month's changed ledger.
   * Read straight from Payroll's tables, since Payroll depends on this service and not the other way round.
   */
  private async assertNotPayrollLinked(acc: { id: string; accountName: string }) {
    const raw = await this.prisma.appSetting.findUnique({ where: { key: 'payroll_settings' } })
    const S = raw ? JSON.parse(raw.value) : {}
    const named = (n: string) => acc.accountName.trim().toLowerCase() === n.toLowerCase()
    const slots: [string | null | undefined, string, string][] = [
      [S.agentExpenseAccountId, 'Agent Salaries', 'non management salaries in the salary journal'],
      [S.staffExpenseAccountId, 'Staff Salaries', 'management salaries in the salary journal'],
      [S.payableAccountId, 'Salaries Payable', 'salaries payable, where salaries are paid from'],
    ]
    const reasons = slots.filter(([id, name]) => (id ? id === acc.id : named(name))).map(([, , why]) => why)
    const items = await this.prisma.payrollItem.findMany({ where: { OR: [{ accountId: acc.id }, { expenseAccountId: acc.id }] }, select: { name: true } })
    if (items.length) reasons.push(`the ${items.map(i => i.name).join(', ')} column`)
    if (Object.values(S.rules ?? {}).some((r: any) => r?.accountId === acc.id)) reasons.push('a payroll rule')
    const waiting = await this.prisma.payrollRun.findMany({ where: { status: 'submitted' }, select: { settings: true } })
    const onWaiting = (s: any) => Object.values(s?.journalAccounts ?? {}).includes(acc.id) || (s?.journalLines ?? []).some((l: any) => l.accountId === acc.id)
    if (waiting.some(r => onWaiting(r.settings))) reasons.push('a payroll month waiting for approval')
    if (reasons.length) fail(`"${acc.accountName}" is linked to Payroll (${reasons.join('; ')}). Pick another account there first, then deactivate or delete it.`)
  }

  private async account(id: string) {
    const a = await this.prisma.account.findUnique({ where: { id } })
    if (!a) throw new NotFoundException('Account not found.')
    return a
  }

  /** An account the books keep for themselves (QuickBooks style), created on first use if the chart lacks it. */
  findSystemAccount(key: keyof typeof SYSTEM_ACCOUNTS) {
    const s = SYSTEM_ACCOUNTS[key]
    return this.prisma.account.findFirst({ where: { ...('match' in s ? { accountName: { contains: s.match, mode: 'insensitive' as const } } : { level3: s.l3 }), accountType: s.type, isPosting: true, isActive: true }, orderBy: { accountCode: 'asc' } })
  }

  async systemAccount(key: keyof typeof SYSTEM_ACCOUNTS) {
    const s = SYSTEM_ACCOUNTS[key]
    const found = await this.findSystemAccount(key)
    if (found) return found
    let code: string = s.code
    while (await this.prisma.account.findUnique({ where: { accountCode: code }, select: { id: true } })) code = String(Number(code) + 1)
    return this.prisma.account.create({
      data: { accountCode: code, accountName: s.name, level1: s.l1, level2: s.l2, level3: s.l3, accountType: s.type, normalBalance: normalBalance(s.type), currency: 'PKR', isPosting: true, isActive: true },
    })
  }

  async coaBalance(id: string) {
    const a = await this.account(id)
    const t = (await this.lineTotals({ accountId: id })).get(id) ?? { d: 0, c: 0 }
    return {
      accountId: a.id, accountName: a.accountName, currency: a.currency,
      balance: r2(a.normalBalance === 'debit' ? t.d - t.c : t.c - t.d),
      totalDebit: r2(t.d), totalCredit: r2(t.c),
    }
  }

  async loadDefaults() {
    if (await this.prisma.account.count()) fail('Chart of Accounts already has entries.')
    await this.prisma.$transaction(async tx => {
      // Classifications the chart uses that the standard list lacks; skipped when their parent is missing
      const cls = await tx.coaClass.findMany()
      for (const [level, name, codeDigit, path] of DEFAULT_EXTRA_CLASSES) {
        let parent: (typeof cls)[number] | undefined
        for (const [i, p] of path.entries()) parent = cls.find(c => c.level === level - path.length + i && c.name === p && (i === 0 || c.parentId === parent?.id))
        if (parent && !cls.some(c => c.level === level && c.name === name && c.parentId === parent!.id)) {
          await tx.coaClass.create({ data: { level, name, codeDigit, parentId: parent.id, isActive: true } })
        }
      }
      await tx.account.createMany({
        data: DEFAULT_COA.map(([accountCode, accountName, level1, level2, level3, accountType, level4, level5]) => ({
          accountCode, accountName, level1, level2, level3, level4: level4 ?? null, level5: level5 ?? null,
          accountType, normalBalance: normalBalance(accountType), currency: 'PKR', isPosting: !DEFAULT_SUBS[accountCode], isActive: true,
        })),
      })
      for (const [code, names] of Object.entries(DEFAULT_SUBS)) {
        const p = (await tx.account.findUnique({ where: { accountCode: code } }))!
        await tx.account.createMany({
          data: names.map((accountName, i) => ({ accountCode: `${code}-${i + 1}`, accountName, ...inherit(p), parentId: p.id, currency: 'PKR', isPosting: true, isActive: true })),
        })
      }
    })
    return { message: `${DEFAULT_COA.length} accounts and ${Object.values(DEFAULT_SUBS).flat().length} sub-accounts loaded.` }
  }

  // ══ CoA classifications ═════════════════════════════════════════════════════

  classIndex() {
    return this.prisma.coaClass.findMany({ orderBy: [{ level: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] })
  }

  async classStore(b: Record<string, any>) {
    const level = V.int(b.level, 'Level', { required: true, min: 2, max: 5 })!
    const parentId = V.str(b.parentId, 'Parent') ?? null
    if (parentId && !(await this.prisma.coaClass.findUnique({ where: { id: parentId }, select: { id: true } }))) fail('The selected parent is invalid.')
    return this.prisma.coaClass.create({
      data: {
        level, parentId,
        name:        V.str(b.name, 'Name', { required: true, max: 255 })!,
        accountType: V.oneOf(b.accountType, 'Account type', ACCOUNT_TYPES) ?? null,
        codeDigit:   V.int(b.codeDigit, 'Code digit', { min: 1, max: 9 }) ?? null,
        isActive:    true,
      },
    })
  }

  private async coaClass(id: string) {
    const c = await this.prisma.coaClass.findUnique({ where: { id } })
    if (!c) throw new NotFoundException('Classification not found.')
    return c
  }

  async classUpdate(id: string, b: Record<string, any>) {
    await this.coaClass(id)
    return this.prisma.coaClass.update({
      where: { id },
      data: {
        name:        V.str(b.name, 'Name', { required: true, max: 255 })!,
        accountType: V.oneOf(b.accountType, 'Account type', ACCOUNT_TYPES) ?? null,
        codeDigit:   V.int(b.codeDigit, 'Code digit', { min: 1, max: 9 }) ?? null,
      },
    })
  }

  async classToggle(id: string) {
    const c = await this.coaClass(id)
    return this.prisma.coaClass.update({ where: { id }, data: { isActive: !c.isActive } })
  }

  private async descendants(id: string): Promise<string[]> {
    const children = await this.prisma.coaClass.findMany({ where: { parentId: id }, select: { id: true } })
    const nested = await Promise.all(children.map(c => this.descendants(c.id)))
    return children.flatMap((c, i) => [c.id, ...nested[i]])
  }

  async classDelete(id: string) {
    await this.coaClass(id)
    const all = await this.prisma.coaClass.findMany({ where: { id: { in: [id, ...(await this.descendants(id))] } } })
    for (const cls of all) {
      const col = `level${cls.level}` as 'level2' | 'level3' | 'level4' | 'level5'
      const count = await this.prisma.account.count({ where: { [col]: cls.name } })
      if (count > 0) fail(`Cannot delete "${cls.name}": ${count} account(s) in the ledger are using this classification. Reclassify those accounts first.`)
    }
    await this.prisma.coaClass.delete({ where: { id } })
    return { message: 'Deleted successfully.' }
  }

  // ══ Parties ═════════════════════════════════════════════════════════════════

  partiesIndex(q: Record<string, string | undefined>) {
    const where: Prisma.AccountingPartyWhereInput = {}
    if (q.search) where.name = { contains: q.search, mode: 'insensitive' }
    if (q.type) where.type = q.type
    if (q.active !== undefined) where.isActive = V.bool(q.active) ?? false
    return this.prisma.accountingParty.findMany({ where, orderBy: { name: 'asc' } })
  }

  readParty(b: Record<string, any>, currencies: string[]) {
    return {
      name:      V.str(b.name, 'Name', { required: true, max: 255 })!,
      type:      V.oneOf(b.type, 'Type', PARTY_TYPES, { required: true })!,
      email:     V.email(b.email, 'Email') ?? null,
      phone:     V.str(b.phone, 'Phone', { max: 50 }) ?? null,
      address:   V.str(b.address, 'Address') ?? null,
      taxNumber: V.str(b.taxNumber, 'Tax number', { max: 50 }) ?? null,
      currency:  V.oneOf(b.currency, 'Currency', currencies) ?? 'PKR',
      termsDays: V.num(b.termsDays, 'Terms', { min: 0, max: 365 }) ?? 0,
      ...readPartyTax(b),
    }
  }

  async partiesStore(b: Record<string, any>) {
    const data = this.readParty(b, await this.currencies())
    return this.prisma.accountingParty.create({ data })
  }

  /** Who a payment can go to besides vendors and customers: the staff, each with their payee once they have one. */
  async staffPayees() {
    const list = await this.prisma.user.findMany({ where: { isActive: true, role: { not: 'ADMIN' } }, select: { id: true, displayName: true, payee: { select: { id: true } } }, orderBy: { displayName: 'asc' } })
    return list.map(u => ({ userId: u.id, name: u.displayName, partyId: u.payee?.id ?? null }))
  }

  /** An employee's payee, made the first time they are chosen, so tax withheld is kept against their name and CNIC. */
  async staffPayee(b: Record<string, any>) {
    const user = await this.prisma.user.findUnique({ where: { id: V.str(b.userId, 'Employee', { required: true })! }, select: { id: true, displayName: true, cnic: true, address: true, phone: true } })
    if (!user) fail('Employee not found.')
    const data = { name: user!.displayName, cnic: user!.cnic, address: user!.address, phone: user!.phone }
    return this.prisma.accountingParty.upsert({ where: { userId: user!.id }, update: data, create: { ...data, userId: user!.id, type: 'employee', entityType: 'individual' } })
  }

  async partiesUpdate(id: string, b: Record<string, any>) {
    const current = await this.prisma.accountingParty.findUnique({ where: { id }, select: { currency: true, _count: { select: { vouchers: true } } } })
    if (!current) throw new NotFoundException('Party not found.')
    const data = this.readParty(b, await this.currencies())
    // Its invoices, bills and payments are in that currency, so it stays once there are any
    if (data.currency !== current.currency && current._count.vouchers) fail(`The currency cannot change: there are transactions in ${current.currency}.`)
    return this.prisma.accountingParty.update({ where: { id }, data: { ...data, isActive: V.bool(b.isActive) ?? true } })
  }

  // ══ Exchange rates ══════════════════════════════════════════════════════════

  ratesIndex() {
    return this.prisma.exchangeRate.findMany({ orderBy: [{ rateDate: 'desc' }, { currency: 'asc' }] })
  }

  async ratesStore(b: Record<string, any>) {
    const currency = V.str(b.currency, 'Currency', { required: true, max: 10 })!.toUpperCase()
    const rate     = V.num(b.rate, 'Rate', { required: true, min: 0.000001 })!
    const rateDate = dateOnly(V.date(b.rateDate, 'Rate date', { required: true })!)
    await this.prisma.exchangeRate.upsert({
      where:  { currency_rateDate: { currency, rateDate } },
      update: { rate },
      create: { currency, rate, rateDate },
    })
    return { message: 'Rate saved.' }
  }

  async rateForDate(currency = 'USD', date?: string) {
    const d = V.date(date, 'Date') ?? todayIn(PKT_TZ)
    const row = await this.prisma.exchangeRate.findFirst({
      where: { currency, rateDate: { lte: dateOnly(d) } },
      orderBy: { rateDate: 'desc' },
    })
    return { rate: row ? Number(row.rate) : 1 }
  }

  // ══ Vouchers ════════════════════════════════════════════════════════════════

  async vouchersIndex(q: Record<string, string | undefined>) {
    const where: Prisma.VoucherWhereInput = {}
    where.voucherType = q.type ? q.type : { notIn: ['QT', 'PO', 'RT'] }   // quotes, orders and recurring templates are papers, not entries
    where.status = q.status ? q.status : { not: 'draft' }   // drafts (WhatsApp Inbox) are listed only when asked for
    if (q.partyId) where.partyId = q.partyId
    const from = V.date(q.from, 'From'), to = V.date(q.to, 'To')
    if (from || to) where.date = { ...(from ? { gte: dateOnly(from) } : {}), ...(to ? { lte: dateOnly(to) } : {}) }
    const perPage = Math.min(10_000, Math.max(1, parseInt(q.perPage ?? '50', 10) || 50))
    const { skip, take, page } = pageArgs(q.page, perPage)
    const [data, total] = await Promise.all([
      this.prisma.voucher.findMany({
        where,
        include: {
          party: true, paymentAccount: true,
          createdBy: { select: { id: true, displayName: true } },
          _count: { select: { lines: true } },
        },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        skip, take,
      }),
      this.prisma.voucher.count({ where }),
    ])
    return toPage(data, total, page, perPage)
  }

  async vouchersShow(id: string) {
    const v = await this.prisma.voucher.findUnique({
      where: { id },
      include: {
        lines: { include: { account: true, party: true, taxCode: { select: { name: true } } }, orderBy: { createdAt: 'asc' } },
        party: true, paymentAccount: true, linkedVoucher: true,
        createdBy: { select: { id: true, displayName: true } },
        applications: { select: { amount: true, target: { select: { voucherNumber: true } } } },   // what a payment or credit memo settles
        withholdings: { include: { taxCode: { select: { id: true, name: true, section: true, levy: true } }, deposit: { select: { id: true, psid: true, cprNo: true } } }, orderBy: { createdAt: 'asc' } },
      },
    })
    if (!v) throw new NotFoundException('Voucher not found.')
    // Receipts attached by the WhatsApp Inbox (key: accounting-inbox/..., opened through /files/open)
    const attachments = await this.prisma.accountingAttachment.findMany({
      where: { attachableType: 'voucher', attachableId: id },
      select: { id: true, filePath: true, originalName: true, mimeType: true },
    })
    return { ...v, attachments }
  }

  async nextNumber(tx: Tx, type: string, year: number) {
    const seq = await tx.voucherSequence.upsert({
      where:  { voucherType_fiscalYear: { voucherType: type, fiscalYear: year } },
      update: { lastNumber: { increment: 1 } },
      create: { voucherType: type, fiscalYear: year, lastNumber: 1 },
    })
    return `${type}-${year}-${String(seq.lastNumber).padStart(5, '0')}`   // past 99999 it just gets longer
  }

  private detectType(account: { level3: string }, isReceipt: boolean) {
    const isCash = account.level3.toLowerCase().includes('cash')
    return isReceipt ? (isCash ? 'CRV' : 'BRV') : (isCash ? 'CPV' : 'BPV')
  }

  /**
   * Saves a voucher, posted. With `draft` (the WhatsApp Inbox) it is kept as a draft under a temporary
   * DRAFT- number: drafts never reach the ledger or reports (they read posted vouchers only) and get
   * their real number when posted (vouchersPost), so the numbering has no gaps. `after` runs in the same
   * transaction: a credit memo goes onto its invoices there.
   */
  /** Tax somebody takes from what they pay us, under a code of our own or any withholding section: our rate that day (null: it must be typed) and the ledger it waits on. */
  async heldFromUs(c: Prisma.TaxCodeGetPayload<{ include: { rates: true } }>, date: string) {
    if (c.kind === 'wht_suffered') return { rate: Number(c.rate) as number | null, accountId: c.accountId }
    const s = toSection(c)
    if (s.endsOn && date > s.endsOn) fail(`${s.name} ended on ${s.endsOn.split('-').reverse().join('/')}. Choose the section that replaced it.`)
    return { rate: s.basis === 'sales_tax' ? null : rateFor(s.rates, date)?.company ?? null, accountId: (await this.systemAccount(c.levy === 'sales' ? 'salesTaxHeld' : 'advanceTax')).id }
  }

  async vouchersStore(actorId: string, b: Record<string, any>, opts: { draft?: boolean; replace?: Editable; after?: (tx: Tx, v: Voucher) => Promise<void>; tx?: Tx; opening?: boolean } = {}) {
    const status = opts.draft ? 'draft' : 'posted'
    // An import runs many entries inside its own transaction, so they land all together or not at all
    const inTx = <T>(fn: (tx: Tx) => Promise<T>) => (opts.tx ? fn(opts.tx) : this.prisma.$transaction(fn, { timeout: 60000 }))
    const keep = opts.replace
    const numberFor = (tx: Tx, type: string, year: number) =>
      keep && keep.voucherType === type && parseYmd(fmtDateOnly(keep.date)!).y === year ? Promise.resolve(keep.voucherNumber)
      : opts.draft ? Promise.resolve(`DRAFT-${randomUUID().slice(0, 8).toUpperCase()}`) : this.nextNumber(tx, type, year)
    // An edited voucher keeps its id, so its receipts, links and WhatsApp entry stay with it; what the new form leaves out is cleared
    const write = async (tx: Tx, data: Prisma.VoucherUncheckedCreateInput & { lines: any }) => {
      if (keep) await tx.withholding.deleteMany({ where: { voucherId: keep.id } })   // written again below; the database refuses when the tax is in a deposit
      if (keep) await tx.taxDeposit.updateMany({ where: { voucherId: keep.id }, data: { voucherId: null, depositedOn: null } })   // paid again below by what is ticked now
      return keep
      ? tx.voucher.update({
          where: { id: keep.id },
          data: { partyId: null, total: 0, dueDate: null, paymentAccountId: null, paymentMethod: null, isAdjusting: false, amountsAre: 'none', ...data, createdById: undefined, lines: { deleteMany: {}, ...data.lines } },
          include: { lines: { include: { account: true } } },
        })
      : tx.voucher.create({ data, include: { lines: { include: { account: true } } } })
    }
    const form     = V.oneOf(b.formType, 'Form type', FORM_TYPES, { required: true })!
    const date     = V.date(b.date, 'Date', { required: true })!
    const currency = V.oneOf(b.currency, 'Currency', await this.currencies(), { required: true })!
    const exchangeRate = V.num(b.exchangeRate, 'Exchange rate', { min: 0 }) ?? 1
    const memo     = V.str(b.memo, 'Memo') ?? null
    const partyId  = V.str(b.partyId, 'Party') ?? null
    const paymentAccountId = V.str(b.paymentAccountId, 'Payment account', { required: NEEDS_PAYMENT_ACCOUNT.includes(form) }) ?? null
    const paymentMethod    = V.str(b.paymentMethod, 'Payment method') ?? null
    const referenceNumber  = V.str(b.referenceNumber, 'Reference number', { max: 100 }) ?? null
    const journal = form === 'journal'
    // The books are in PKR, so any foreign currency is worth more than one rupee: a rate of 1 means the
    // box was left at its default, which would book e.g. USD 1,000 as PKR 1,000.
    // shortcut: assumes no supported currency trades at or below 1 PKR; revisit if one ever does.
    if (currency !== 'PKR' && !(exchangeRate > 1)) fail(`Enter the ${currency} to PKR exchange rate.`)
    const rate = currency === 'PKR' ? 1 : exchangeRate

    // Invoices, credit memos and bills belong to a customer or vendor, in that party's currency; invoices and bills fall due by its terms
    const creditMemo = form === 'credit_memo' || form === 'write_off', vendorCredit = form === 'vendor_credit'
    const docForm = form === 'invoice' || form === 'bill' || creditMemo || vendorCredit
    const docParty = docForm && partyId ? await this.prisma.accountingParty.findUnique({ where: { id: partyId } }) : null
    if (docForm && !docParty) fail(form === 'bill' || vendorCredit ? 'Vendor is required.' : 'Customer is required.')
    if (docParty && docParty.currency !== currency) fail(`${docParty.name} deals in ${docParty.currency}. Use ${docParty.currency} for this ${form.replace('_', ' ')}.`)
    const dueDate = docParty && !creditMemo && !vendorCredit ? (V.date(b.dueDate, 'Due date') ?? addDays(date, docParty.termsDays)) : null
    if (dueDate && dueDate < date) fail('Due date cannot be before the date.')

    if (!Array.isArray(b.lines) || b.lines.length === 0) fail('At least one line is required.')
    const lines = (b.lines as Record<string, any>[])
      .map((l, i) => ({
        accountId:    V.str(l.accountId, `Line ${i + 1} account`) ?? null,
        amount:       journal ? 0 : V.num(l.amount, `Line ${i + 1} amount`, { required: true, min: 0.01 })!,
        debit:        journal ? V.num(l.debit, `Line ${i + 1} debit`, { min: 0 }) ?? 0 : 0,
        credit:       journal ? V.num(l.credit, `Line ${i + 1} credit`, { min: 0 }) ?? 0 : 0,
        description:  V.str(l.description, `Line ${i + 1} description`) ?? null,
        partyId:      V.str(l.partyId, `Line ${i + 1} party`) ?? null,
        isBillable:   V.bool(l.isBillable) ?? false,
        project:      V.str(l.project, `Line ${i + 1} project`, { max: 100 }) ?? null,
        costCentreId: V.str(l.costCentreId, `Line ${i + 1} cost centre`) ?? null,
        projectId:    V.str(l.projectId, `Line ${i + 1} project`) ?? null,
        locationId:   V.str(l.locationId, `Line ${i + 1} location`) ?? null,
        serviceId:    V.str(l.serviceId, `Line ${i + 1} service`) ?? null,
        taxCodeId:    V.str(l.taxCodeId, `Line ${i + 1} tax`) ?? null,
        assets:       l.assets as unknown,   // fixed asset register: the assets under a line on an asset class (checked by fa.checkVoucher)
      }))
      .filter(l => l.accountId || l.amount || l.debit || l.credit)
    if (!lines.length) fail('At least one line is required.')
    if (lines.some(l => !l.accountId)) fail('Every line needs an account.')

    const accountIds = [...new Set([...lines.map(l => l.accountId!), ...(paymentAccountId ? [paymentAccountId] : [])])]
    const found = await this.prisma.account.findMany({ where: { id: { in: accountIds } }, select: { id: true, accountName: true, isPosting: true, currency: true, accountType: true, level3: true, level4: true } })
    if (found.length !== accountIds.length) fail('One or more selected accounts are invalid.')
    const heading = found.find(a => !a.isPosting)
    if (heading) fail(`${heading.accountName} is a heading with sub-accounts. Pick one of its sub-accounts.`)
    // A foreign bank or cash account is counted in its own currency, so a PKR entry on it would show the wrong figure in
    // Banking. A PKR account is counted in rupees, so a USD entry at its rate is right there.
    const wrongCur = found.find(a => isMoneyAccount(a) && a.currency !== 'PKR' && a.currency !== currency)
    if (wrongCur) fail(`${wrongCur.accountName} is a ${wrongCur.currency} account. Use ${wrongCur.currency} for an entry on it.`)
    const partyIds = [...new Set([partyId, ...lines.map(l => l.partyId)].filter((x): x is string => !!x))]
    if (partyIds.length && (await this.prisma.accountingParty.count({ where: { id: { in: partyIds } } })) !== partyIds.length) {
      fail('One or more selected parties are invalid.')
    }

    // Tax (Phase 3): each taxed line becomes its net amount plus a tax line on the code's account, on the same side.
    // Withholding is negative, so it lands on the other side and the bank or party moves the net
    const taxed = lines.filter(l => l.taxCodeId)
    const amountsAre = V.oneOf(b.amountsAre, 'Amounts are', ['exclusive', 'inclusive', 'none'] as const) ?? (taxed.length ? 'exclusive' : 'none')
    const codes = taxed.length ? await this.prisma.taxCode.findMany({ where: { id: { in: [...new Set(taxed.map(l => l.taxCodeId!))] } }, include: { rates: true } }) : []
    const fromUs = new Map<string, { rate: number; accountId: string }>()
    for (const l of taxed) {
      const c = codes.find(x => x.id === l.taxCodeId)
      if (!c) fail('One or more tax codes are invalid.')
      if (!c!.isActive && !keep) fail(`${c!.name} is switched off.`)
      const why = kindProblem(c!, form)
      if (why) fail(why)
      if (amountsAre === 'none' && !c!.kind.startsWith('wht')) fail('Amounts are out of scope of tax, so the lines cannot carry a sales tax code.')
      if (!isWht(c!.kind)) continue
      if (!l.partyId && !partyId) fail(`Choose who withheld the ${c!.name} tax: the customer, vendor or employee on that line.`)
      if (fromUs.has(c!.id)) continue
      const h = await this.heldFromUs(c!, date)
      if (h.rate === null) fail(`${c!.name} has no fixed rate for us. Record it with Receive Payment, where the tax is typed.`)
      fromUs.set(c!.id, { rate: h.rate!, accountId: h.accountId })
    }
    // A journal that takes tax from somebody says from whom. An opening balance is many payees at once, and salary tax has its people in Payroll
    if (journal && !opts.opening) {
      const open = lines.filter(l => l.credit > 0 && !l.partyId)
      const code = open.length ? await this.prisma.taxCode.findFirst({ where: { kind: 'wht_deducted', accountId: { in: open.map(l => l.accountId!), not: (await this.findSystemAccount('salaryTax'))?.id } }, select: { account: { select: { accountName: true } } } }) : null
      if (code) fail(`Choose who the tax was withheld from on the ${code.account.accountName} line: an employee, a vendor or a customer.`)
    }
    type Row = (typeof lines)[number] & { taxAmount?: number | null; isTax?: boolean }
    const rows: Row[] = journal ? lines : lines.flatMap(l => {
      const c = codes.find(x => x.id === l.taxCodeId)
      if (!c) return [{ ...l, taxCodeId: null }]
      const held = fromUs.get(c.id), t = taxOn(l.amount, held?.rate ?? Number(c.rate), c.kind, amountsAre)
      const taxRow: Row = { ...l, accountId: held?.accountId ?? c.accountId, amount: t.tax, description: l.description ? `${c.name}, ${l.description}` : c.name, isBillable: false, project: null, costCentreId: null, projectId: null, locationId: null, serviceId: null, assets: undefined, taxAmount: null, isTax: true }
      return t.tax ? [{ ...l, amount: t.net, taxAmount: t.tax }, taxRow] : [{ ...l, amount: t.net, taxAmount: 0 }]
    })

    // Tax withheld from the person paid (user, 2026-12-24): on the payment as a whole, one line for each section
    const picks = readPicks(b.withholding)
    let withheld: Worked[] = []
    // The payee is on the lines of a direct payment, on the entry of a bill payment
    const payees = [...new Set(lines.map(l => l.partyId).filter((x): x is string => !!x))], payee = payees[0] ?? partyId
    if (picks.length) {
      if (form !== 'expense' && form !== 'cheque') fail('Tax is withheld when money is paid: on an expense, a cheque or Pay Bills.')
      if (!payee) fail('Choose the payee on a line. Tax withheld is kept against their name.')
      if (payees.length > 1) fail('A payment with tax withheld goes to one payee. Enter the others as their own payments.')
      const paid = r2(rows.reduce((s, l) => s + l.amount, 0)), salesTax = r2(rows.filter(l => l.isTax).reduce((s, l) => s + l.amount, 0))
      withheld = await workOutOrFail(this.prisma, { partyId: payee!, date, amount: paid, salesTax, currency, rate, picks, except: keep?.id })
      for (const w of withheld.filter(x => x.tax > 0)) {
        rows.push({
          accountId: w.code.accountId, amount: -w.tax, debit: 0, credit: 0, description: sectionLabel(w.code), partyId: null, isBillable: false, project: null,
          costCentreId: null, projectId: null, locationId: null, serviceId: null, taxCodeId: w.code.id, assets: undefined, isTax: true,
        })
      }
    }

    // Withheld tax this entry pays to the government (user, 2026-12-25): what was ticked must be what goes on the tax's ledger
    const salaryLedger = () => this.systemAccount('salaryTax')
    if (b.taxPaid?.length && !(journal || form === 'expense' || form === 'cheque')) fail('Withheld tax is paid on a payment or a journal.')
    if (b.taxPaid?.length && currency !== 'PKR') fail('Withheld tax is paid in rupees.')
    const onLedger = new Map<string, { name: string; amount: number }>()
    for (const l of lines) onLedger.set(l.accountId!, { name: found.find(a => a.id === l.accountId)!.accountName, amount: r2((onLedger.get(l.accountId!)?.amount ?? 0) + (journal ? l.debit - l.credit : l.amount)) })
    const taxPaid = opts.draft ? [] : await readTaxPaid(this.prisma, salaryLedger, b.taxPaid, onLedger, keep?.id)

    // Lines on asset classes need their assets; the register's own accounts are not entered by hand
    const creditSide = form === 'sales_receipt' || form === 'bank_deposit' || form === 'invoice' || form === 'vendor_credit'
    await this.fa.checkVoucher(journal ? lines : rows.filter(r => !r.isTax), l => (journal ? (l.debit > 0 ? 'dr' : 'cr') : creditSide ? 'cr' : 'dr'), { draft: !!opts.draft, currency })

    const year = parseYmd(date).y
    const common = { currency, exchangeRate: rate }
    // Lines keep the amount in the voucher's currency too when it is not rupees
    const foreign = (d: number, c: number) => (currency === 'PKR' ? {} : { foreignDebit: d || null, foreignCredit: c || null })
    const lineDims = (l: Row) => ({
      description: l.description, partyId: l.partyId, isBillable: l.isBillable,
      project: l.project, costCentreId: l.costCentreId, projectId: l.projectId, locationId: l.locationId, serviceId: l.serviceId,
      taxCodeId: l.taxCodeId, taxAmount: l.taxAmount ?? null, isTax: l.isTax ?? false,
      ...(l.assets ? { _fa: l.assets } : {}),
    })

    if (journal) {
      const totalDebit  = lines.reduce((s, l) => s + l.debit, 0)
      const totalCredit = lines.reduce((s, l) => s + l.credit, 0)
      if (Math.abs(totalDebit - totalCredit) > 0.01) fail('Total Debits must equal Total Credits.')
      if (totalDebit === 0) fail('At least one debit and one credit line required.')
      const pkrLines = lines.map(l => ({ ...l, d: toPkr(l.debit, rate), c: toPkr(l.credit, rate) }))
      // Converting each line can leave the rupee sides a few paisa apart: the last credit line takes it
      const gap = r2(pkrLines.reduce((s, l) => s + l.d - l.c, 0))
      const lastCredit = [...pkrLines].reverse().find(l => l.c > 0)
      if (gap && lastCredit) lastCredit.c = r2(lastCredit.c + gap)

      return inTx(async tx => {
        const voucherNumber = await numberFor(tx, 'JV', year)
        const ex = await this.fa.expand(tx, pkrLines.map(l => ({ accountId: l.accountId!, debitPkr: l.d, creditPkr: l.c, ...foreign(l.debit, l.credit), ...lineDims(l) })), { date, actorId, currency, except: keep?.id })
        const saved = await write(tx, {
          voucherNumber, voucherType: 'JV',
          date: dateOnly(date), memo, ...common, referenceNumber,
          isAdjusting: V.bool(b.isAdjusting) ?? false, status, createdById: actorId,
          lines: { create: ex.lines.map(l => ({ ...(l as any), ...common })) },
        })
        await payTax(tx, actorId, { id: saved.id, date }, taxPaid, salaryLedger)
        await this.fa.afterWrite(tx, saved.id, ex.created)
        await opts.after?.(tx, saved)
        return saved
      })
    }

    const paymentAccount = paymentAccountId ? await this.account(paymentAccountId) : null
    // Transfer (user, 2026-12-14, as QuickBooks): from one bank or cash account to others; the lines are where it goes
    if (form === 'transfer') {
      if (!isMoneyAccount(paymentAccount!)) fail('Transfer from a bank or cash account.')
      const to = await this.prisma.account.findMany({ where: { id: { in: lines.map(l => l.accountId!) } }, select: { id: true, accountType: true, level3: true, level4: true } })
      if (to.some(a => !isMoneyAccount(a))) fail('Transfer to bank or cash accounts only.')
      if (lines.some(l => l.accountId === paymentAccount!.id)) fail('An account cannot transfer to itself.')
    }
    const total = rows.reduce((s, l) => s + l.amount, 0)
    if (total <= 0) fail('The tax withheld leaves nothing to pay.')
    const isReceipt = form === 'sales_receipt' || form === 'bank_deposit'

    const arAccountId = form === 'invoice' || creditMemo ? (await this.systemAccount('ar')).id : null
    const apAccountId = form === 'bill' || vendorCredit ? (await this.systemAccount('ap')).id : null

    const cashBackAmount = V.num(b.cashBackAmount, 'Cash back amount', { min: 0 }) ?? 0
    const cashBackAccountId = V.str(b.cashBackAccountId, 'Cash back account') ?? null
    if (cashBackAmount > 0 && cashBackAccountId && !(await this.prisma.account.findUnique({ where: { id: cashBackAccountId }, select: { id: true } }))) {
      fail('The selected cash back account is invalid.')
    }
    if (cashBackAmount >= total && isReceipt && cashBackAmount > 0) fail('Cash back cannot be equal to or greater than the total.')

    return inTx(async tx => {
      const voucherType =
        form === 'invoice' ? 'INV' :
        form === 'bill'    ? 'BILL' :
        form === 'write_off' ? 'WO' :
        creditMemo         ? 'CM' :
        vendorCredit       ? 'VC' :
        form === 'cheque'  ? 'CHQ' :
        form === 'transfer' ? 'TRF' : this.detectType(paymentAccount!, isReceipt)
      const voucherNumber = await numberFor(tx, voucherType, year)

      type LineIn = Omit<Prisma.VoucherLineCreateManyVoucherInput, 'currency' | 'exchangeRate'>
      const out: LineIn[] = []
      const pk = (a: number) => toPkr(a, rate)
      // A negative line (withholding) goes on the other side
      const dr = (a: number) => (a >= 0 ? { debitPkr: pk(a), creditPkr: 0, ...foreign(a, 0) } : { debitPkr: 0, creditPkr: -pk(a), ...foreign(0, -a) })
      const cr = (a: number) => (a >= 0 ? { debitPkr: 0, creditPkr: pk(a), ...foreign(0, a) } : { debitPkr: -pk(a), creditPkr: 0, ...foreign(-a, 0) })
      // The control line (bank, AR, AP) is the sum of the converted lines, so the voucher always balances
      const totalPkr = r2(rows.reduce((s, l) => s + pk(l.amount), 0))
      const back = cashBackAmount > 0 && cashBackAccountId ? cashBackAmount : 0
      if (isReceipt) {
        out.push({ accountId: paymentAccount!.id, debitPkr: r2(totalPkr - pk(back)), creditPkr: 0, ...foreign(total - back, 0), description: `Deposit to ${paymentAccount!.accountName}` })
        if (back) out.push({ accountId: cashBackAccountId!, debitPkr: pk(back), creditPkr: 0, ...foreign(back, 0), description: 'Cash back' })
        for (const l of rows) out.push({ accountId: l.accountId!, ...cr(l.amount), ...lineDims(l) })
      } else if (form === 'invoice') {
        out.push({ accountId: arAccountId!, debitPkr: totalPkr, creditPkr: 0, ...foreign(total, 0), description: `Invoice ${voucherNumber}`, partyId })
        for (const l of rows) out.push({ accountId: l.accountId!, ...cr(l.amount), ...lineDims(l), partyId: l.partyId })
      } else if (creditMemo) {
        // An invoice the other way round: the lines (bad debts, returns, the income itself) are debited and the customer owes less
        for (const l of rows) out.push({ accountId: l.accountId!, ...dr(l.amount), ...lineDims(l), description: l.description ?? `${paymentMethod ?? 'Credit memo'}, ${docParty!.name}` })
        out.push({ accountId: arAccountId!, debitPkr: 0, creditPkr: totalPkr, ...foreign(0, total), description: `${paymentMethod ?? 'Credit memo'}, ${voucherNumber}`, partyId })
      } else if (vendorCredit) {
        // A bill the other way round: the vendor is owed less, and the lines (written back, discount, the expense) are credited
        out.push({ accountId: apAccountId!, debitPkr: totalPkr, creditPkr: 0, ...foreign(total, 0), description: `${paymentMethod ?? 'Vendor credit'}, ${voucherNumber}`, partyId })
        for (const l of rows) out.push({ accountId: l.accountId!, ...cr(l.amount), ...lineDims(l), description: l.description ?? `${paymentMethod ?? 'Vendor credit'}, ${docParty!.name}` })
      } else if (form === 'bill') {
        for (const l of rows) out.push({ accountId: l.accountId!, ...dr(l.amount), ...lineDims(l) })
        out.push({ accountId: apAccountId!, debitPkr: 0, creditPkr: totalPkr, ...foreign(0, total), description: `Bill ${voucherNumber}`, partyId })
      } else {
        for (const l of rows) out.push({ accountId: l.accountId!, ...dr(l.amount), ...lineDims(l) })
        out.push({ accountId: paymentAccount!.id, debitPkr: 0, creditPkr: totalPkr, ...foreign(0, total), description: `${form === 'transfer' ? 'Transfer' : 'Payment'} from ${paymentAccount!.accountName}` })
      }

      const ex = await this.fa.expand(tx, out as any, { date, actorId, currency, except: keep?.id })
      const saved = await write(tx, {
        voucherNumber, voucherType, date: dateOnly(date), partyId,
        total: r2(total), dueDate: dueDate ? dateOnly(dueDate) : null, amountsAre: taxed.length ? amountsAre : 'none',
        paymentAccountId: paymentAccount?.id ?? null, paymentMethod, referenceNumber,
        ...common, memo, status, createdById: actorId,
        lines: { createMany: { data: ex.lines.map(l => ({ ...(l as any), ...common })) } },
      })
      await payTax(tx, actorId, { id: saved.id, date }, taxPaid, salaryLedger)
      if (payee) await recordWithheld(tx, { voucherId: saved.id, partyId: payee, date, currency, rate }, withheld)
      await this.fa.afterWrite(tx, saved.id, ex.created)
      await opts.after?.(tx, saved)
      return saved
    })
  }

  /**
   * Edits a posted voucher in place (user, 2026-12-11: a posted WhatsApp entry opens on Record Transaction
   * to be changed). It keeps its number while the type and year stay. Refused while something depends on
   * it, as reversing is; vouchers made by Pay Bills, Receive Payment or Deposit are not edited here.
   */
  async vouchersUpdate(actorId: string, id: string, b: Record<string, any>) {
    const v = await this.prisma.voucher.findUnique({ where: { id }, select: { id: true, voucherNumber: true, voucherType: true, date: true, status: true, reversalOfId: true, linkedVoucherId: true, deposit: { select: { voucherNumber: true, status: true } } } })
    if (!v) throw new NotFoundException('Voucher not found.')
    if (v.status !== 'posted' || v.reversalOfId || v.linkedVoucherId || !EDITABLE.includes(v.voucherType)) fail(`${v.voucherNumber} cannot be edited.`)
    if (await this.prisma.voucherApplication.count({ where: { targetId: id, payment: { status: 'posted' } } })) fail(`Payments are applied to ${v.voucherNumber}. Remove them from it first.`)
    if (v.deposit?.status === 'posted') fail(`${v.voucherNumber} is in deposit ${v.deposit.voucherNumber}. Reverse the deposit first.`)
    await this.fa.assertEditable(id, v.voucherNumber)
    await this.assertNotLoanOrSettlement(id, v.voucherNumber)
    // The entry screen sends what is ticked now; anything else would leave the slips paid by an entry that no longer pays them
    if (b.taxPaid === undefined && (await this.prisma.taxDeposit.count({ where: { voucherId: id } }))) fail(`${v.voucherNumber} pays withheld tax. Change it on Record Transaction, where the tax it pays is ticked.`)
    return this.vouchersStore(actorId, b, { replace: v })
  }

  /** The entries of an employee loan or a final settlement change only in Payroll, so the two always agree. */
  private async assertNotLoanOrSettlement(id: string, number: string) {
    const [loans, repaid, settled] = await Promise.all([
      this.prisma.payrollLoan.count({ where: { voucherId: id } }), this.prisma.payrollLoanRepayment.count({ where: { voucherId: id } }),
      this.prisma.payrollSettlement.count({ where: { OR: [{ voucherId: id }, { paymentVoucherId: id }] } }),
    ])
    if (loans + repaid) fail(`${number} belongs to an employee loan. Change it in Payroll, Loans.`)
    if (settled) fail(`${number} belongs to a final settlement. Undo it in Payroll, Final Settlement.`)
  }

  /** Files attached on an entry screen (user, 2026-12-11), already uploaded to accounting/ through /files/upload. */
  /** Checks the attachment list and shapes the rows. Call before posting so a bad file is refused up front, never after the entry is already saved. */
  validateAttachments(files: unknown) {
    if (!Array.isArray(files) || !files.length) return []
    if (files.length > 20) fail('Attach at most 20 files.')
    return files.map((f: any, i) => {
      const key = V.str(f?.key, `Attachment ${i + 1}`, { required: true })!
      if (!/^accounting\/[0-9a-f-]{36}(\.[a-z0-9]{1,8})?$/.test(key)) fail(`Attachment ${i + 1} is not a file uploaded here.`)
      return {
        filename: key.slice('accounting/'.length), originalName: V.str(f.name, `Attachment ${i + 1} name`, { max: 255 }) ?? key.slice('accounting/'.length),
        filePath: key, fileSize: Math.max(0, Math.round(Number(f.size) || 0)), mimeType: V.str(f.mimeType, `Attachment ${i + 1} type`, { max: 100 }) ?? null,
      }
    })
  }

  async attachFiles(voucherIds: string[], files: unknown, userId: string, tx?: Tx) {
    const rows = this.validateAttachments(files)
    if (!rows.length || !voucherIds.length) return
    await (tx ?? this.prisma).accountingAttachment.createMany({ data: voucherIds.flatMap(attachableId => rows.map(r => ({ ...r, attachableType: 'voucher', attachableId, uploadedById: userId }))) })
  }

  /**
   * Removes a file attached on an entry screen, as a wrong one can be (user, 2026-12-15). Only those
   * (accounting/...): the WhatsApp receipt stays. The record goes; the file itself stays on disk.
   */
  async detachFile(voucherId: string, fileId: string) {
    const { count } = await this.prisma.accountingAttachment.deleteMany({ where: { id: fileId, attachableType: 'voucher', attachableId: voucherId, filePath: { startsWith: 'accounting/' } } })
    if (!count) throw new NotFoundException('Attachment not found.')
    return { message: 'Attachment removed.' }
  }

  /** Posts a draft: it gets its real number and from now on counts in the ledger and reports. */
  async vouchersPost(id: string) {
    const v = await this.prisma.voucher.findUnique({ where: { id } })
    if (!v) throw new NotFoundException('Voucher not found.')
    if (v.status !== 'draft') fail('Only a draft can be posted.')
    return this.prisma.$transaction(async tx => {
      const voucherNumber = await this.nextNumber(tx, v.voucherType, parseYmd(fmtDateOnly(v.date)!).y)
      return tx.voucher.update({ where: { id }, data: { status: 'posted', voucherNumber } })
    })
  }

  async vouchersReverse(actorId: string, id: string, opts: { fromPayroll?: boolean } = {}) {
    const v = await this.prisma.voucher.findUnique({ where: { id }, include: { lines: true } })
    if (!v) throw new NotFoundException('Voucher not found.')
    if (v.status !== 'posted') fail('Only posted vouchers can be reversed.')
    await this.assertNotLoanOrSettlement(id, v.voucherNumber)
    // A salary payment or payroll entry is undone in Payroll, which clears both sides; reversing it here
    // alone would leave Payroll still showing it paid.
    if (!opts.fromPayroll) {
      if (await this.prisma.payrollPayment.count({ where: { voucherId: id } })) fail(`${v.voucherNumber} pays salaries. Undo it in Payroll, Payments.`)
      if (await this.prisma.payrollEntry.count({ where: { voucherId: id } })) fail(`${v.voucherNumber} is a payroll entry. Change it in Payroll.`)
    }
    // QuickBooks keeps documents and their payments consistent: undo the later step first
    if ((v.voucherType === 'INV' || v.voucherType === 'BILL') && (await this.prisma.voucherApplication.count({ where: { targetId: id, payment: { status: 'posted' } } }))) {
      fail(`Payments are applied to ${v.voucherNumber}. Reverse those payments (or remove them from it) first.`)
    }
    if (v.depositId) {
      const dep = await this.prisma.voucher.findUnique({ where: { id: v.depositId }, select: { voucherNumber: true, status: true } })
      if (dep?.status === 'posted') fail(`${v.voucherNumber} is in deposit ${dep.voucherNumber}. Reverse the deposit first.`)
    }
    return this.prisma.$transaction(async tx => {
      // Lock the row and re-check: two "Reverse" clicks at once serialize here, so the second sees
      // 'reversed' and stops instead of booking a second reversal.
      const [row] = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM vouchers WHERE id = ${id} FOR UPDATE`
      if (!row || row.status !== 'posted') fail('Only posted vouchers can be reversed.')
      // A reversed deposit puts its payments back in Undeposited Funds
      if (v.voucherType === 'DEP') await tx.voucher.updateMany({ where: { depositId: v.id }, data: { depositId: null } })
      // Exchange differences booked for a payment go with it
      for (const fx of await tx.voucher.findMany({ where: { linkedVoucherId: v.id, voucherType: 'JV', status: 'posted' }, include: { lines: true } })) {
        await this.reverseIn(tx, actorId, fx)
      }
      return this.reverseIn(tx, actorId, v)
    })
  }

  /**
   * Deletes vouchers for good (user, 2026-12-11: a WhatsApp entry deleted takes its voucher out of the
   * books): their lines, applications (what they paid is open again), receipts, exchange-difference
   * journals and reversals go too; a deleted deposit's payments go back to Undeposited Funds. Refused
   * while a document outside them still depends on one, as reversing is.
   */
  async vouchersDeleteIn(tx: Tx, ids: string[]) {
    const vs = await tx.voucher.findMany({ where: { id: { in: ids } }, select: { id: true, voucherNumber: true, voucherType: true, deposit: { select: { id: true, voucherNumber: true, status: true } } } })
    for (const v of vs) {
      if (['INV', 'BILL'].includes(v.voucherType) && (await tx.voucherApplication.count({ where: { targetId: v.id, paymentId: { notIn: ids }, payment: { status: 'posted' } } }))) {
        fail(`Payments are applied to ${v.voucherNumber}. Reverse those payments (or remove them from it) first.`)
      }
      if (v.deposit?.status === 'posted' && !ids.includes(v.deposit.id)) fail(`${v.voucherNumber} is in deposit ${v.deposit.voucherNumber}. Reverse the deposit first.`)
    }
    const tied = await tx.voucher.findMany({ where: { OR: [{ linkedVoucherId: { in: ids }, voucherType: 'JV' }, { reversalOfId: { in: ids } }] }, select: { id: true } })
    const all = [...new Set([...ids, ...tied.map(t => t.id)])]
    await tx.voucher.updateMany({ where: { depositId: { in: all } }, data: { depositId: null } })
    // FBR: tests and refusals go with the invoice; one FBR holds keeps its record, and the database refuses the delete
    await tx.fbrInvoice.deleteMany({ where: { voucherId: { in: all }, OR: [{ mode: 'sandbox' }, { status: 'failed' }] } })
    await tx.accountingAttachment.deleteMany({ where: { attachableType: 'voucher', attachableId: { in: all } } })
    await tx.voucher.deleteMany({ where: { id: { in: all } } })   // lines and applications go with them (cascade)
    await this.fa.dropOrphans(tx, all)   // assets those vouchers brought in and nothing else holds
    return vs.map(v => v.voucherNumber)
  }

  private async reverseIn(tx: Tx, actorId: string, v: Prisma.VoucherGetPayload<{ include: { lines: true } }>) {
    const today = todayIn(PKT_TZ)
    {
      const reversal = await tx.voucher.create({
        data: {
          voucherNumber: await this.nextNumber(tx, 'JV', parseYmd(today).y), voucherType: 'JV',
          date: dateOnly(today), memo: `Reversal of ${v.voucherNumber}`,
          currency: v.currency, exchangeRate: v.exchangeRate, status: 'posted',
          reversalOfId: v.id, isAdjusting: true, createdById: actorId,
          lines: {
            create: v.lines.map(l => ({
              accountId: l.accountId, debitPkr: l.creditPkr, creditPkr: l.debitPkr,
              foreignDebit: l.foreignCredit, foreignCredit: l.foreignDebit,
              description: `Reversal: ${l.description ?? ''}`.trim(), partyId: l.partyId,
              currency: l.currency, exchangeRate: l.exchangeRate,
              costCentreId: l.costCentreId, projectId: l.projectId, locationId: l.locationId, serviceId: l.serviceId,
              assetId: l.assetId, assetEvent: l.assetEvent,   // the register follows the ledger: a reversed entry is reversed on its asset too
              taxCodeId: l.taxCodeId, taxAmount: l.taxAmount, isTax: l.isTax,   // so the tax reports net the reversal against the entry
            })),
          },
        },
        include: { lines: true },
      })
      // The tax withheld on it is taken back too, on the reversal's date as in the ledger
      const held = await tx.withholding.findMany({ where: { voucherId: v.id }, include: { deposit: { select: { title: true } } } })
      const paid = held.find(h => h.deposit)
      if (paid) fail(`The tax withheld on ${v.voucherNumber} is in a payment slip (${paid.deposit!.title}). Take that slip apart in Withholding Tax, Payment Slips first.`)
      if (held.length) {
        await tx.withholding.createMany({
          data: held.map(h => ({
            voucherId: reversal.id, partyId: h.partyId, taxCodeId: h.taxCodeId, date: dateOnly(today), amount: h.amount.negated(), base: h.base.negated(), rate: h.rate, tax: h.tax.negated(),
            company: h.company, filer: h.filer, why: `Reversal of ${v.voucherNumber}`, reversesId: h.id, reviewedById: actorId, reviewedAt: new Date(),
          })),
        })
      }
      await tx.voucher.update({ where: { id: v.id }, data: { status: 'reversed' } })
      return reversal
    }
  }

  // ══ General ledger ══════════════════════════════════════════════════════════

  async generalLedger(q: Record<string, string | undefined>) {
    const accountId = q.accountId || undefined
    const from = V.date(q.from, 'From') ?? undefined
    const to   = V.date(q.to, 'To') ?? undefined
    const perPage = Math.min(10_000, Math.max(1, parseInt(q.perPage ?? '100', 10) || 100))
    const { skip, take, page } = pageArgs(q.page, perPage)

    // A heading's ledger is its own lines plus its sub-accounts' lines
    const ids = accountId ? [accountId, ...(await this.prisma.account.findMany({ where: { parentId: accountId }, select: { id: true } })).map(a => a.id)] : []

    let opening = 0
    if (accountId && from) {
      const acc = await this.prisma.account.findUnique({ where: { id: accountId } })
      const t = [...(await this.lineTotals({ accountId: { in: ids }, voucher: { date: { lt: dateOnly(from) } } })).values()]
        .reduce((s, x) => ({ d: s.d + x.d, c: s.c + x.c }), { d: 0, c: 0 })
      opening = acc?.normalBalance === 'debit' ? t.d - t.c : t.c - t.d
    }

    const where: Prisma.VoucherLineWhereInput = {
      ...(accountId ? { accountId: { in: ids } } : {}),
      voucher: {
        ...POSTED,
        ...(q.voucherType ? { voucherType: q.voucherType } : {}),
        ...(from || to ? { date: { ...(from ? { gte: dateOnly(from) } : {}), ...(to ? { lte: dateOnly(to) } : {}) } } : {}),
      },
    }
    const orderBy: Prisma.VoucherLineOrderByWithRelationInput[] = [
      { voucher: { date: 'asc' } }, { voucher: { createdAt: 'asc' } }, { createdAt: 'asc' }, { id: 'asc' },
    ]
    const [rows, total, prior] = await Promise.all([
      this.prisma.voucherLine.findMany({
        where, orderBy, skip, take,
        include: {
          voucher: { include: { paymentAccount: { select: { accountName: true } } } },
          account: true, party: { select: { name: true } },
        },
      }),
      this.prisma.voucherLine.count({ where }),
      skip > 0
        ? this.prisma.voucherLine.findMany({ where, orderBy, take: skip, select: { debitPkr: true, creditPkr: true, account: { select: { normalBalance: true } } } })
        : Promise.resolve([]),
    ])

    let running = opening
    const step = (nb: string, d: number, c: number) => (nb === 'debit' ? d - c : c - d)
    for (const p of prior) running += step(p.account.normalBalance, n(p.debitPkr), n(p.creditPkr))

    const data = rows.map(l => {
      running += step(l.account.normalBalance, n(l.debitPkr), n(l.creditPkr))
      return {
        id: l.id, date: fmtDateOnly(l.voucher.date), voucherType: l.voucher.voucherType, voucherNumber: l.voucher.voucherNumber,
        referenceNumber: l.voucher.referenceNumber, voucherMemo: l.voucher.memo,
        accountCode: l.account.accountCode, accountName: l.account.accountName, normalBalance: l.account.normalBalance,
        partyName: l.party?.name ?? null, debitPkr: n(l.debitPkr), creditPkr: n(l.creditPkr),
        description: l.description, isBillable: l.isBillable, project: l.project,
        paymentAccount: l.voucher.paymentAccount?.accountName ?? null, runningBalance: r2(running),
      }
    })
    return { openingBalance: r2(opening), data, meta: { currentPage: page, lastPage: Math.max(1, Math.ceil(total / perPage)), total } }
  }

  /**
   * The General Ledger screen (user, 2026-12-11), QuickBooks' layout: account by account, each with its
   * balance brought forward, its lines (every field the entry screens fill) with a running balance, and
   * its totals. Balances are debit minus credit (Dr positive, Cr negative), whatever the account's side.
   */
  async generalLedgerByAccount(q: Record<string, string | undefined>) {
    const accountId = q.accountId || undefined
    const from = V.date(q.from, 'From') ?? undefined
    const to   = V.date(q.to, 'To') ?? undefined
    const ids = accountId ? [accountId, ...(await this.prisma.account.findMany({ where: { parentId: accountId }, select: { id: true } })).map(a => a.id)] : null
    // A by-segment report's cell opens the ledger of that segment alone (user, 2026-12-17)
    const onAccounts = { ...(ids ? { accountId: { in: ids } } : {}), AND: [this.segmentWhere(q.segBy, q.segKey)] }
    // shortcut: the whole period loads at once (search and totals run on it), page by account if a period passes this
    const MAX = 20_000
    const [lines, before] = await Promise.all([
      this.prisma.voucherLine.findMany({
        where: {
          ...onAccounts,
          voucher: { ...POSTED, ...(q.voucherType ? { voucherType: q.voucherType } : {}), ...(from || to ? { date: { ...(from ? { gte: dateOnly(from) } : {}), ...(to ? { lte: dateOnly(to) } : {}) } } : {}) },
        },
        orderBy: [{ voucher: { date: 'asc' } }, { voucher: { createdAt: 'asc' } }, { createdAt: 'asc' }, { id: 'asc' }],
        take: MAX + 1,
        include: {
          voucher: { select: { id: true, date: true, voucherType: true, voucherNumber: true, referenceNumber: true, memo: true, paymentMethod: true } },
          party: { select: { name: true } },
        },
      }),
      from ? this.lineTotals({ ...onAccounts, voucher: { date: { lt: dateOnly(from) } } }) : Promise.resolve(new Map<string, { d: number; c: number }>()),
    ])
    if (lines.length > MAX) fail('Too many lines for one page. Pick an account or a shorter period.')

    const dimIds = (k: 'costCentreId' | 'projectId' | 'locationId' | 'serviceId') => [...new Set(lines.map(l => l[k]).filter((x): x is string => !!x))]
    const named = (rows: { id: string; name: string }[]) => new Map(rows.map(r => [r.id, r.name]))
    const accIds = [...new Set([...lines.map(l => l.accountId), ...(ids && !lines.length ? [accountId!] : [])])]
    const [accounts, centres, projects, locations, services] = await Promise.all([
      this.prisma.account.findMany({ where: { id: { in: accIds } }, select: { id: true, accountCode: true, accountName: true } }),
      this.prisma.costCentre.findMany({ where: { id: { in: dimIds('costCentreId') } }, select: { id: true, name: true } }).then(named),
      this.prisma.project.findMany({ where: { id: { in: dimIds('projectId') } }, select: { id: true, name: true } }).then(named),
      this.prisma.location.findMany({ where: { id: { in: dimIds('locationId') } }, select: { id: true, name: true } }).then(named),
      this.prisma.serviceItem.findMany({ where: { id: { in: dimIds('serviceId') } }, select: { id: true, name: true } }).then(named),
    ])

    const groups = accounts.sort((a, b) => a.accountCode.localeCompare(b.accountCode)).map(a => {
      const o = before.get(a.id)
      const opening = r2((o?.d ?? 0) - (o?.c ?? 0))
      let balance = opening, debit = 0, credit = 0
      const rows = lines.filter(l => l.accountId === a.id).map(l => {
        const d = n(l.debitPkr), c = n(l.creditPkr)
        balance = r2(balance + d - c); debit += d; credit += c
        return {
          id: l.id, voucherId: l.voucher.id, date: fmtDateOnly(l.voucher.date), voucherType: l.voucher.voucherType, voucherNumber: l.voucher.voucherNumber,
          reference: l.voucher.referenceNumber, memo: l.voucher.memo, method: l.voucher.paymentMethod, party: l.party?.name ?? null, description: l.description,
          costCentre: l.costCentreId ? centres.get(l.costCentreId) ?? null : null, project: (l.projectId && projects.get(l.projectId)) || l.project || null,
          location: l.locationId ? locations.get(l.locationId) ?? null : null, service: l.serviceId ? services.get(l.serviceId) ?? null : null, billable: l.isBillable,
          currency: l.currency, foreign: l.currency !== 'PKR' ? n(l.foreignDebit) || n(l.foreignCredit) : null,
          debit: d, credit: c, balance,
        }
      })
      return { accountId: a.id, accountCode: a.accountCode, accountName: a.accountName, opening, rows, debit: r2(debit), credit: r2(credit), closing: balance }
    })
    return { groups, lines: lines.length }
  }

  /** Lines of one segment value; key '' = lines with none set. A line with no payee counts for its voucher's party. */
  private segmentWhere(by?: string, key?: string): Prisma.VoucherLineWhereInput {
    if (!by) return {}
    const seg = V.oneOf(by, 'Segment', SEGMENTS, { required: true })! as Segment
    const id = key || null
    if (seg === 'party') return id ? { OR: [{ partyId: id }, { partyId: null, voucher: { partyId: id } }] } : { partyId: null, voucher: { partyId: null } }
    return { [SEGMENT_COL[seg]]: id }
  }

  // ══ Trial balance ═══════════════════════════════════════════════════════════

  async trialBalance(q: Record<string, string | undefined>) {
    const asOf = V.date(q.asOf, 'As of') ?? todayIn(PKT_TZ)
    const pivot = V.date(q.from, 'From') ?? asOf
    const hideZero = V.bool(q.hideZero) ?? false

    const [ob, act, accounts] = await Promise.all([
      this.lineTotals({ voucher: { date: { lt: dateOnly(pivot), lte: dateOnly(asOf) } } }),
      this.lineTotals({ voucher: { date: { gte: dateOnly(pivot), lte: dateOnly(asOf) } } }),
      this.prisma.account.findMany({ orderBy: { accountCode: 'asc' } }),
    ])

    const rows = []
    for (const a of accounts) {
      const o = ob.get(a.id), t = act.get(a.id)
      if (!o && !t && (hideZero || !a.isPosting)) continue   // a heading shows only if something was posted to it before it got sub-accounts
      const obD = o?.d ?? 0, obC = o?.c ?? 0, actD = t?.d ?? 0, actC = t?.c ?? 0
      const sumD = obD + actD, sumC = obC + actC
      if (hideZero && Math.abs(sumD - sumC) < 0.01 && sumD === 0) continue
      // Closing is the net balance on one side only (user, 2026-12-17): Dr = max(0, debits less credits), Cr the other way
      const net = r2(sumD - sumC), clD = Math.max(0, net), clC = Math.max(0, -net)
      rows.push({
        accountId: a.id, accountCode: a.accountCode, accountName: a.accountName,
        level1: a.level1, level2: a.level2, level3: a.level3, level4: a.level4, normalBalance: a.normalBalance,
        obDebit: r2(obD), obCredit: r2(obC), actDebit: r2(actD), actCredit: r2(actC), clDebit: r2(clD), clCredit: r2(clC),
      })
    }
    const totalClDebit  = rows.reduce((s, r) => s + r.clDebit, 0)
    const totalClCredit = rows.reduce((s, r) => s + r.clCredit, 0)
    return { rows, balanced: Math.abs(totalClDebit - totalClCredit) < 0.01, totalClDebit: r2(totalClDebit), totalClCredit: r2(totalClCredit) }
  }

  // ══ Reports ═════════════════════════════════════════════════════════════════

  private async yearStart() { return yearStart(todayIn(PKT_TZ), (await companySettings(this.prisma)).yearStart) }

  async pnlData(from: string, to: string) {
    const totals = await this.lineTotals({ voucher: { date: { gte: dateOnly(from), lte: dateOnly(to) } }, account: { accountType: { in: ['revenue', 'expense'] } } })
    const accounts = await this.prisma.account.findMany({ where: { id: { in: [...totals.keys()] } } })
    const rows = accounts
      .map(a => ({
        id: a.id, accountName: a.accountName, level1: a.level1, level2: a.level2, level3: a.level3, normalBalance: a.normalBalance,
        totalDebit: r2(totals.get(a.id)!.d), totalCredit: r2(totals.get(a.id)!.c),
      }))
      .sort((a, b) => a.level2.localeCompare(b.level2) || a.accountName.localeCompare(b.accountName))
    const net = (items: typeof rows) => items.reduce((s, r) => s + (r.normalBalance === 'credit' ? r.totalCredit - r.totalDebit : r.totalDebit - r.totalCredit), 0)
    const revenue  = rows.filter(r => r.level1 === 'Revenue')
    const expenses = rows.filter(r => r.level1 === 'Expenses')
    const totalRevenue = net(revenue), totalExpense = net(expenses)
    return { from, to, revenue, expenses, totalRevenue: r2(totalRevenue), totalExpense: r2(totalExpense), netProfit: r2(totalRevenue - totalExpense) }
  }

  async profitAndLoss(q: Record<string, string | undefined>) {
    const from = V.date(q.from, 'From') ?? await this.yearStart()
    const to   = V.date(q.to, 'To') ?? todayIn(PKT_TZ)
    const cmpFrom = V.date(q.cmpFrom, 'Compare from'), cmpTo = V.date(q.cmpTo, 'Compare to')
    return { current: await this.pnlData(from, to), compare: cmpFrom && cmpTo ? await this.pnlData(cmpFrom, cmpTo) : null }
  }

  /**
   * Profit and loss by segment (user, 2026-12-17), as QuickBooks' P&L by Class or Location: every income and
   * expense account split by cost centre, project, location, service, or customer and vendor (a line with no
   * payee counts for its voucher's party, so an invoice's income goes to its customer). Key '' = none set.
   */
  async segmentReport(q: Record<string, string | undefined>) {
    const by = V.oneOf(q.by, 'Segment', SEGMENTS, { required: true })! as Segment
    const from = V.date(q.from, 'From') ?? await this.yearStart()
    const to   = V.date(q.to, 'To') ?? todayIn(PKT_TZ)
    const key = by === 'party' ? Prisma.sql`COALESCE(l."partyId", v."partyId")` : Prisma.raw(`l."${SEGMENT_COL[by]}"`)
    const cells = await this.prisma.$queryRaw<{ key: string | null; accountId: string; d: number; c: number }[]>`
      SELECT ${key} AS key, l."accountId" AS "accountId", SUM(l."debitPkr")::float8 AS d, SUM(l."creditPkr")::float8 AS c
      FROM voucher_lines l JOIN vouchers v ON v.id = l."voucherId" JOIN accounts a ON a.id = l."accountId"
      WHERE v.status IN ('posted', 'reversed') AND v.date >= ${from}::date AND v.date <= ${to}::date
        AND a."accountType" IN ('revenue', 'expense')
      GROUP BY 1, 2`
    const keys = [...new Set(cells.map(c => c.key).filter((x): x is string => !!x))]
    const source: any = by === 'party' ? this.prisma.accountingParty : by === 'costCentre' ? this.prisma.costCentre
      : by === 'project' ? this.prisma.project : by === 'location' ? this.prisma.location : this.prisma.serviceItem
    const [names, accounts] = await Promise.all([
      source.findMany({ where: { id: { in: keys } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
      this.prisma.account.findMany({ where: { id: { in: [...new Set(cells.map(c => c.accountId))] } }, select: { id: true, accountCode: true, accountName: true, accountType: true, level2: true }, orderBy: { accountCode: 'asc' } }),
    ])
    const nameOf = new Map(names.map(x => [x.id, x.name]))
    const segments = keys.map(k => ({ key: k, name: nameOf.get(k) ?? 'Unknown' })).sort((a, b) => a.name.localeCompare(b.name))
    if (cells.some(c => !c.key)) segments.push({ key: '', name: 'Not set' })
    // values: one amount per segment, in the segments' order (ids as object keys would not survive key renaming)
    const rows = accounts.map(a => {
      const sums = new Map<string, number>()
      for (const c of cells) if (c.accountId === a.id) sums.set(c.key ?? '', (sums.get(c.key ?? '') ?? 0) + (a.accountType === 'revenue' ? c.c - c.d : c.d - c.c))
      const values = segments.map(s => r2(sums.get(s.key) ?? 0))
      return { accountId: a.id, accountCode: a.accountCode, accountName: a.accountName, type: a.accountType, level2: a.level2, values, total: r2(values.reduce((s, x) => s + x, 0)) }
    })
    return { by, from, to, segments, rows }
  }

  async balanceSheet(q: Record<string, string | undefined>) {
    const asOf = V.date(q.asOf, 'As of') ?? todayIn(PKT_TZ)
    const totals = await this.lineTotals({ voucher: { date: { lte: dateOnly(asOf) } } })
    const accounts = await this.prisma.account.findMany({ where: { id: { in: [...totals.keys()] } }, orderBy: { accountCode: 'asc' } })
    const rows = accounts.map(a => {
      const t = totals.get(a.id)!
      return {
        id: a.id, accountCode: a.accountCode, accountName: a.accountName, level1: a.level1, level2: a.level2, level3: a.level3, level4: a.level4,
        normalBalance: a.normalBalance, accountType: a.accountType, totalDebit: r2(t.d), totalCredit: r2(t.c),
        balance: r2(a.normalBalance === 'debit' ? t.d - t.c : t.c - t.d),
      }
    })
    const assets      = rows.filter(r => r.level1 === 'Assets')
    const liabilities = rows.filter(r => r.level1 === 'Liabilities')
    const equity      = rows.filter(r => r.level1 === 'Equity')
    // Revenue and expenses are never closed to retained earnings, so their net is carried into equity here.
    const earnings = rows.filter(r => r.accountType === 'revenue' || r.accountType === 'expense')
      .reduce((s, r) => s + (r.accountType === 'revenue' ? r.balance : -r.balance), 0)
    if (Math.abs(earnings) >= 0.01) {
      equity.push({
        id: 'unclosed-earnings', accountCode: '', accountName: 'Current Earnings (not yet closed)',
        level1: 'Equity', level2: 'Share Capital', level3: 'Retained Earnings', level4: null,
        normalBalance: 'credit', accountType: 'equity', totalDebit: 0, totalCredit: 0, balance: r2(earnings),
      })
    }
    const sum = (x: typeof rows) => r2(x.reduce((s, r) => s + r.balance, 0))
    const totalAssets = sum(assets), totalLiabilities = sum(liabilities), totalEquity = sum(equity)
    return {
      asOf, assets, liabilities, equity, totalAssets, totalLiabilities, totalEquity,
      balanced: Math.abs(totalAssets - (totalLiabilities + totalEquity)) < 0.01,
    }
  }

}
