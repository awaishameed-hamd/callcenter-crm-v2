import { Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { AccountingService, isMoneyAccount, POSTED } from './accounting.service'
import { ArApService } from './ar-ap.service'
import { V, fail } from '../../common/utils/validate'
import { companySettings, yearStart } from '../../common/company'
import { PKT_TZ, todayIn, dateOnly, fmtDateOnly, parseYmd, addDays, ymd, diffDays } from '../../common/utils/time'
import { byStaffOrder, fullName } from '@crm/shared'
import { loanBook, paidLines, taxOf, type PaidLine } from '../payroll/payroll-lines'

type Q = Record<string, string | undefined>
/** from and to: the dates a figure in this column covers, for its drill-down, when they differ from the report's */
type Col = { key: string; label: string; kind?: 'money' | 'text' | 'date' | 'num' | 'pct'; from?: string; to?: string }
/** _kind marks heading and total rows; _account and _voucher are what a click on the row opens */
type Row = Record<string, unknown> & { _kind?: 'head' | 'total' | 'grand'; _account?: string; _voucher?: string; _person?: string }
/** _person: whose salary tax certificate a right-click on the row makes */
export type PackReport = { title: string; sub: string; columns: Col[]; rows: Row[]; note?: string }
type Acc = { id: string; accountCode: string; accountName: string; accountType: string; normalBalance: string; level1: string; level2: string; level3: string; level4: string | null; currency: string; isPosting: boolean; isActive: boolean }

const n = (v: unknown) => Number(v ?? 0)
const r2 = (v: number) => Math.round(v * 100) / 100
const EPS = 0.005
const money = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' })
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const TYPE: Record<string, string> = { INV: 'Invoice', BILL: 'Bill', RP: 'Payment received', BP: 'Bill payment', CM: 'Credit note', VC: 'Vendor credit', WO: 'Write-off', JV: 'Journal', BPV: 'Bank payment', CPV: 'Cash payment', BRV: 'Bank receipt', CRV: 'Cash receipt', TRF: 'Transfer', DEP: 'Deposit', SR: 'Sales receipt' }
const typeName = (t: string) => TYPE[t] ?? t
const ACC_DEP = (a: Acc) => /accumulated (depreciation|amorti[sz]ation)|accumulated impairment/i.test(`${a.level4 ?? ''} ${a.accountName}`)
// Long-term sums set aside from profit, not borrowed: their change is part of operating, no money came in (IAS 7.20)
const SET_ASIDE = (a: Acc) => a.level2 === 'Non-Current Liabilities' && /gratuity|provision|pension|end of service|deferred tax/i.test(a.accountName)
/** Income outside the main business (discounts received, exchange gains): below gross profit, never in it */
const isOther = (a: Acc) => a.accountType === 'revenue' && a.level2 === 'Other Income'
const isCash = (a: Acc) => isMoneyAccount(a) || a.level3 === 'Undeposited Funds'

export const PACK_KEYS = ['pnl-months', 'bs-compare', 'equity', 'cash-flow', 'ratios', 'budget', 'project-budget', 'customer-balances', 'vendor-balances', 'open-invoices', 'unpaid-bills',
  'invoice-list', 'bill-list', 'sales-by-customer', 'purchases-by-vendor', 'collections', 'payments-made', 'uncleared', 'deposits', 'cheques',
  'day-book', 'txn-list', 'account-list', 'tb-compare', 'voided',
  'payroll-summary', 'payroll-tax', 'payroll-eobi', 'payroll-pessi', 'staff-loans'] as const
type Key = (typeof PACK_KEYS)[number]

/**
 * The reports pack (Phase 6): every report is one table of columns and rows, so the screen renders, exports and
 * drills into all of them the same way. Amounts are in rupees unless a Currency column says otherwise.
 */
@Injectable()
export class ReportsPackService {
  constructor(private prisma: PrismaService, private acc: AccountingService, private arap: ArApService) {}

  async run(key: string, q: Q): Promise<PackReport> {
    const k = V.oneOf(key, 'Report', PACK_KEYS, { required: true })! as Key
    // No From: the start of the financial year
    return this.reports[k]({ ...q, from: q.from || yearStart(V.date(q.to, 'To') ?? this.today(), (await companySettings(this.prisma)).yearStart) })
  }

  // ══ Shared pieces ═══════════════════════════════════════════════════════════

  private today() { return todayIn(PKT_TZ) }
  private range(q: Q) {
    const to = V.date(q.to, 'To') ?? this.today()
    const from = V.date(q.from, 'From', { required: true })!
    if (from > to) fail('From must be on or before To.')
    return { from, to }
  }
  private asOf(q: Q) { return V.date(q.asOf, 'As of') ?? this.today() }
  private cmpOf(q: Q, asOf: string) { const { y, m, d } = parseYmd(asOf); return V.date(q.cmpAsOf, 'Compare with') ?? ymd(y - 1, m, Math.min(d, new Date(Date.UTC(y - 1, m, 0)).getUTCDate())) }
  private accounts(): Promise<Acc[]> { return this.prisma.account.findMany({ orderBy: { accountCode: 'asc' } }) as Promise<Acc[]> }
  /** Debit-positive movement per account: up to a date, or within a range */
  private async moves(range: { from?: string; to: string }) {
    return this.acc.lineTotals({ voucher: { date: { ...(range.from ? { gte: dateOnly(range.from) } : {}), lte: dateOnly(range.to) } } })
  }
  private bal(a: Acc, t?: { d: number; c: number }) { return t ? r2(a.normalBalance === 'debit' ? t.d - t.c : t.c - t.d) : 0 }
  private net(t?: { d: number; c: number }) { return t ? r2(t.d - t.c) : 0 }

  private reports: Record<Key, (q: Q) => Promise<PackReport>> = {
    'pnl-months': q => this.pnlMonths(q),
    'bs-compare': q => this.bsCompare(q),
    equity: q => this.equity(q),
    'cash-flow': q => this.cashFlow(q),
    ratios: q => this.ratios(q),
    budget: q => this.budget(q),
    'project-budget': q => this.projectBudget(q),
    'customer-balances': () => this.balances('customer'),
    'vendor-balances': () => this.balances('vendor'),
    'open-invoices': () => this.openDocs('customer'),
    'unpaid-bills': () => this.openDocs('vendor'),
    'invoice-list': q => this.docList('customer', q),
    'bill-list': q => this.docList('vendor', q),
    'sales-by-customer': q => this.byParty('customer', q),
    'purchases-by-vendor': q => this.byParty('vendor', q),
    collections: q => this.payments('customer', q),
    'payments-made': q => this.payments('vendor', q),
    uncleared: q => this.uncleared(q),
    deposits: q => this.register('in', q),
    cheques: q => this.register('out', q),
    'day-book': q => this.dayBook(q),
    'txn-list': q => this.txnList(q),
    'account-list': q => this.accountList(q),
    'tb-compare': q => this.tbCompare(q),
    voided: q => this.voided(q),
    'payroll-summary': q => this.payrollSummary(q),
    'payroll-tax': q => this.payrollTax(q),
    'payroll-eobi': q => this.payrollEobi(q),
    'payroll-pessi': q => this.payrollPessi(q),
    'staff-loans': () => this.staffLoans(),
  }

  // ══ Payroll (Phase 7) ═══════════════════════════════════════════════════════
  // From the months sent or approved and the approved final settlements, never a draft month still changing

  private async payroll(q: Q) {
    const { from, to } = this.range(q), a = from.slice(0, 7), b = to.slice(0, 7)
    const name = (m: string) => `${MON[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`
    return { lines: await paidLines(this.prisma, { from: a, to: b }), name, sub: `${a === b ? name(a) : `${name(a)} to ${name(b)}`}, payroll sent or approved` }
  }

  private async payrollSummary(q: Q): Promise<PackReport> {
    const { lines, name, sub } = await this.payroll(q)
    const sum = (list: PaidLine[], label: string) => {
      const paid = list.filter(l => !l.line.excluded), t = (f: (l: PaidLine['line']) => number) => r2(paid.reduce((s, l) => s + n(f(l.line)), 0))
      const top = r2(list.reduce((s, l) => s + Object.values(l.line.employer ?? {}).reduce((x, v) => x + v, 0), 0)), gross = t(l => l.gross)
      return { month: label, staff: new Set(paid.map(l => l.userId)).size, basic: t(l => l.basicForMonth), gross, deductions: t(l => l.deductions), net: t(l => l.net), top, cost: r2(gross + top) }
    }
    const months = [...new Set(lines.map(l => l.month))]
    return {
      title: 'Payroll summary', sub,
      columns: [{ key: 'month', label: 'Month' }, { key: 'staff', label: 'Staff', kind: 'num' }, { key: 'basic', label: 'Basic for month', kind: 'money' }, { key: 'gross', label: 'Gross salary', kind: 'money' }, { key: 'deductions', label: 'Deductions', kind: 'money' },
        { key: 'net', label: 'Net pay', kind: 'money' }, { key: 'top', label: 'Company pays on top', kind: 'money' }, { key: 'cost', label: 'Gross and on top', kind: 'money' }],
      rows: months.length ? [...months.map(m => sum(lines.filter(l => l.month === m), name(m))), { ...sum(lines, 'Total'), _kind: 'grand' }] : [],
    }
  }

  /** One row for each person with a column in their lines, in the usual staff order, and a total. */
  private async perPerson(q: Q, title: string, item: string, cols: Col[], work: (list: PaidLine[]) => Record<string, number>, note?: string, certificate = false): Promise<PackReport> {
    const { lines, sub } = await this.payroll(q)
    const mine = lines.filter(l => l.line.items?.[item] !== undefined || l.line.employer?.[item] !== undefined)
    const people = await this.prisma.user.findMany({ where: { id: { in: [...new Set(mine.map(l => l.userId))] } }, select: { id: true, displayName: true, firstName: true, midName: true, lastName: true, userCode: true, cnic: true, role: true, managerType: true, agentType: true } })
    const rows: Row[] = people.sort(byStaffOrder).map(p => {
      const list = mine.filter(l => l.userId === p.id)
      return { name: fullName(p) || p.displayName, code: p.userCode, cnic: p.cnic ?? '', months: new Set(list.map(l => l.month)).size, ...work(list), ...(certificate ? { _person: p.id } : {}) }
    }).filter(r => cols.some(c => n((r as Row)[c.key]) !== 0))
    return {
      title, sub, note,
      columns: [{ key: 'name', label: 'Name' }, { key: 'code', label: 'ID' }, { key: 'cnic', label: 'CNIC' }, { key: 'months', label: 'Months', kind: 'num' }, ...cols],
      rows: rows.length ? [...rows, { name: 'Total', ...Object.fromEntries(cols.map(c => [c.key, r2(rows.reduce((s, r) => s + n(r[c.key]), 0))])), _kind: 'grand' }] : [],
    }
  }
  private payrollTax(q: Q) {
    return this.perPerson(q, 'Income tax deducted from salaries', 'payroll_item_income_tax', [{ key: 'taxable', label: 'Taxable salary', kind: 'money' }, { key: 'tax', label: 'Income tax', kind: 'money' }],
      list => { const t = list.map(taxOf); return { taxable: r2(t.reduce((s, x) => s + x.taxable, 0)), tax: r2(t.reduce((s, x) => s + x.tax, 0)) } }, undefined, true)
  }
  private payrollEobi(q: Q) {
    const of = (list: PaidLine[], get: (l: PaidLine['line']) => number | undefined) => r2(list.reduce((s, l) => s + n(get(l.line)), 0))
    return this.perPerson(q, 'EOBI contributions', 'payroll_item_eobi', [{ key: 'own', label: 'From employee', kind: 'money' }, { key: 'company', label: 'From company', kind: 'money' }, { key: 'total', label: 'Total', kind: 'money' }],
      list => { const own = of(list, l => l.items.payroll_item_eobi), company = of(list, l => l.employer?.payroll_item_eobi_employer); return { own, company, total: r2(own + company) } })
  }
  private payrollPessi(q: Q) {
    return this.perPerson(q, 'Social security contributions', 'payroll_item_pessi', [{ key: 'wages', label: 'Wages', kind: 'money' }, { key: 'paid', label: 'Contribution', kind: 'money' }],
      list => { const on = list.filter(l => n(l.line.employer?.payroll_item_pessi) > 0); return { wages: r2(on.reduce((s, l) => s + n(l.line.basicForMonth) + n(l.line.punctuality) + n(l.line.travelling) + n(l.line.other), 0)), paid: r2(on.reduce((s, l) => s + n(l.line.employer!.payroll_item_pessi), 0)) } },
      'Only people whose monthly pay is within the limit set in Payroll Settings, Statutory.')
  }

  private async staffLoans(): Promise<PackReport> {
    const book = await loanBook(this.prisma)
    const people = new Map((await this.prisma.user.findMany({ where: { id: { in: book.map(l => l.userId) } }, select: { id: true, displayName: true, firstName: true, midName: true, lastName: true, userCode: true, role: true, managerType: true, agentType: true } })).map(p => [p.id, p]))
    const rows: Row[] = book.map(l => ({ l, p: people.get(l.userId) })).sort((a, b) => (a.p && b.p ? byStaffOrder(a.p, b.p) : 0))
      .map(({ l, p }) => ({ name: p ? fullName(p) || p.displayName : 'Former employee', code: p?.userCode ?? '', date: fmtDateOnly(l.date), amount: l.amount, monthly: l.instalment, recovered: l.recovered, repaid: l.repaid, balance: l.balance, _voucher: l.voucherId ?? undefined }))
    const keys = ['amount', 'recovered', 'repaid', 'balance']
    return {
      title: 'Employee loans', sub: `As of ${day(this.today())}`,
      columns: [{ key: 'name', label: 'Name' }, { key: 'code', label: 'ID' }, { key: 'date', label: 'Given on', kind: 'date' }, { key: 'amount', label: 'Loan', kind: 'money' }, { key: 'monthly', label: 'Each month', kind: 'money' },
        { key: 'recovered', label: 'Taken from pay', kind: 'money' }, { key: 'repaid', label: 'Paid back', kind: 'money' }, { key: 'balance', label: 'Left', kind: 'money' }],
      rows: rows.length ? [...rows, { name: 'Total', ...Object.fromEntries(keys.map(k => [k, r2(rows.reduce((s, r) => s + n(r[k]), 0))])), _kind: 'grand' }] : [],
    }
  }

  // ══ Business overview ═══════════════════════════════════════════════════════

  /** Profit and loss with a column per month or quarter, a total and each line as a % of income */
  private async pnlMonths(q: Q): Promise<PackReport> {
    const { from, to } = this.range(q)
    const by = q.by === 'quarter' ? 'quarter' : 'month'
    const cols: { key: string; label: string; from: string; to: string }[] = []
    let { y, m } = parseYmd(from)
    while (ymd(y, m, 1) <= to) {
      const span = by === 'quarter' ? 3 - ((m - 1) % 3) : 1
      const endM = m + span - 1
      const s = cols.length ? ymd(y, m, 1) : from
      const e = ymd(y, endM, new Date(Date.UTC(y, endM, 0)).getUTCDate())
      cols.push({ key: `p${cols.length}`, label: by === 'quarter' ? `Q${Math.ceil(m / 3)} ${y}` : `${MON[m - 1]} ${y}`, from: s, to: e < to ? e : to })
      m = endM + 1; if (m > 12) { m -= 12; y++ }
      if (cols.length > 36) fail('Pick at most 36 months or quarters.')
    }
    const [accounts, ...per] = await Promise.all([this.accounts(), ...cols.map(c => this.moves(c))])
    const pl = accounts.filter(a => a.accountType === 'revenue' || a.accountType === 'expense')
    const val = (a: Acc, i: number) => this.bal(a, per[i].get(a.id))
    const line = (a: Acc): Row => {
      const vals = cols.map((_, i) => val(a, i))
      return { account: a.accountName, ...Object.fromEntries(cols.map((c, i) => [c.key, vals[i]])), total: r2(vals.reduce((s, v) => s + v, 0)), _account: a.id }
    }
    const used = pl.filter(a => cols.some((_, i) => Math.abs(val(a, i)) > EPS))
    const add = (rows: Row[], label: string, kind: Row['_kind'], sign = 1): Row => {
      const out: Row = { account: label, _kind: kind }
      for (const k of [...cols.map(c => c.key), 'total']) out[k] = r2(rows.filter(r => !r._kind).reduce((s, r) => s + n(r[k]), 0) * sign)
      return out
    }
    const rev = used.filter(a => a.accountType === 'revenue' && !isOther(a)).map(line), other = used.filter(isOther).map(line)
    const cost = used.filter(a => a.accountType === 'expense' && a.level2 === 'Cost of Revenue').map(line)
    const rest = used.filter(a => a.accountType === 'expense' && a.level2 !== 'Cost of Revenue')
    const totRev = add(rev, 'Total revenue', 'total'), totOther = add(other, 'Total other income', 'total'), totCost = add(cost, 'Total cost of revenue', 'total')
    const gross: Row = { account: 'Gross profit', _kind: 'total' }, netRow: Row = { account: 'Net profit', _kind: 'grand' }
    const groups = [...new Set(rest.map(a => a.level2))]
    const restRows = groups.map(g => rest.filter(a => a.level2 === g).map(line))
    for (const k of [...cols.map(c => c.key), 'total']) {
      gross[k] = r2(n(totRev[k]) - n(totCost[k]))
      netRow[k] = r2(n(gross[k]) + n(totOther[k]) - restRows.flat().reduce((s, r) => s + n(r[k]), 0))
    }
    const rows: Row[] = [
      { account: 'Revenue', _kind: 'head' }, ...rev, totRev,
      ...(cost.length ? [{ account: 'Cost of revenue', _kind: 'head' } as Row, ...cost, totCost] : []), gross,
      ...groups.flatMap((g, i) => [{ account: g, _kind: 'head' } as Row, ...restRows[i], add(restRows[i], `Total ${g.toLowerCase()}`, 'total')]),
      ...(other.length ? [{ account: 'Other income', _kind: 'head' } as Row, ...other, totOther] : []),
      netRow,
    ]
    const income = n(totRev.total)
    for (const r of rows) if (r._kind !== 'head') r.pct = income ? r2(n(r.total) / income * 100) : null
    return {
      title: 'Profit and loss by ' + by, sub: `${day(from)} to ${day(to)}`,
      columns: [{ key: 'account', label: 'Account' }, ...cols.map(c => ({ key: c.key, label: c.label, kind: 'money' as const, from: c.from, to: c.to })), { key: 'total', label: 'Total', kind: 'money' }, { key: 'pct', label: '% of income', kind: 'pct' }],
      rows,
    }
  }

  /** Balance sheet on two dates with the change; profit not yet closed shows under equity on each */
  private async bsCompare(q: Q): Promise<PackReport> {
    const asOf = this.asOf(q), cmp = this.cmpOf(q, asOf)
    const [accounts, now, then] = await Promise.all([this.accounts(), this.moves({ to: asOf }), this.moves({ to: cmp })])
    const earnings = (t: Map<string, { d: number; c: number }>) => r2(accounts.filter(a => a.accountType === 'revenue' || a.accountType === 'expense').reduce((s, a) => s - this.net(t.get(a.id)), 0))
    const rows: Row[] = []
    const totals: Record<string, { a: number; b: number }> = {}
    for (const L1 of ['Assets', 'Liabilities', 'Equity']) {
      rows.push({ account: L1, _kind: 'head' })
      let ta = 0, tb = 0
      const mine = accounts.filter(a => a.level1 === L1 && (now.has(a.id) || then.has(a.id)))
      for (const g of [...new Set(mine.map(a => a.level2))]) {
        let ga = 0, gb = 0
        for (const a of mine.filter(x => x.level2 === g)) {
          const x = this.bal(a, now.get(a.id)), y = this.bal(a, then.get(a.id))
          if (Math.abs(x) < EPS && Math.abs(y) < EPS) continue
          rows.push({ account: a.accountName, current: x, compare: y, change: r2(x - y), _account: a.id })
          ga += x; gb += y
        }
        rows.push({ account: `Total ${g.toLowerCase()}`, current: r2(ga), compare: r2(gb), change: r2(ga - gb), _kind: 'total' })
        ta += ga; tb += gb
      }
      if (L1 === 'Equity') {
        const x = earnings(now), y = earnings(then)
        rows.push({ account: 'Earnings not yet closed', current: x, compare: y, change: r2(x - y) })
        ta += x; tb += y
      }
      totals[L1] = { a: r2(ta), b: r2(tb) }
      rows.push({ account: `Total ${L1.toLowerCase()}`, current: r2(ta), compare: r2(tb), change: r2(ta - tb), _kind: 'grand' })
    }
    const le = { a: r2(totals.Liabilities.a + totals.Equity.a), b: r2(totals.Liabilities.b + totals.Equity.b) }
    rows.push({ account: 'Total liabilities and equity', current: le.a, compare: le.b, change: r2(le.a - le.b), _kind: 'grand' })
    return {
      title: 'Balance sheet comparison', sub: `${day(asOf)} against ${day(cmp)}`,
      columns: [{ key: 'account', label: 'Account' }, { key: 'current', label: day(asOf), kind: 'money', to: asOf }, { key: 'compare', label: day(cmp), kind: 'money', to: cmp }, { key: 'change', label: 'Change', kind: 'money' }],
      rows,
    }
  }

  /** Statement of changes in equity: each equity account from the start to the end of the period, with the profit for the period */
  private async equity(q: Q): Promise<PackReport> {
    const { from, to } = this.range(q)
    const [accounts, open, during] = await Promise.all([this.accounts(), this.moves({ to: addDays(from, -1) }), this.moves({ from, to })])
    const rows: Row[] = []
    const tot = { opening: 0, added: 0, taken: 0, closing: 0 }
    const push = (r: Row) => { rows.push(r); for (const k of Object.keys(tot) as (keyof typeof tot)[]) tot[k] = r2(tot[k] + n(r[k])) }
    for (const a of accounts.filter(x => x.level1 === 'Equity' && (open.has(x.id) || during.has(x.id)))) {
      const o = this.bal(a, open.get(a.id)), t = during.get(a.id) ?? { d: 0, c: 0 }
      push({ account: a.accountName, opening: o, added: r2(t.c), taken: r2(t.d), closing: r2(o + t.c - t.d), _account: a.id })
    }
    const pl = accounts.filter(a => a.accountType === 'revenue' || a.accountType === 'expense')
    const before = r2(pl.reduce((s, a) => s - this.net(open.get(a.id)), 0)), profit = r2(pl.reduce((s, a) => s - this.net(during.get(a.id)), 0))
    push({ account: 'Earnings not yet closed', opening: before, added: profit > 0 ? profit : 0, taken: profit < 0 ? -profit : 0, closing: r2(before + profit) })
    rows.push({ account: 'Total equity', ...tot, _kind: 'grand' })
    return {
      title: 'Statement of changes in equity', sub: `${day(from)} to ${day(to)}`,
      columns: [{ key: 'account', label: 'Account' }, { key: 'opening', label: `At ${day(addDays(from, -1))}`, kind: 'money' }, { key: 'added', label: 'Added and profit', kind: 'money' }, { key: 'taken', label: 'Drawn and loss', kind: 'money' }, { key: 'closing', label: `At ${day(to)}`, kind: 'money' }],
      rows,
    }
  }

  /** Budget against actual by account. Budgets are kept per month, so the dates are widened to whole months */
  private async budget(q: Q): Promise<PackReport> {
    const r = this.range(q), a = parseYmd(r.from), b = parseYmd(r.to)
    const from = ymd(a.y, a.m, 1), to = ymd(b.y, b.m, new Date(Date.UTC(b.y, b.m, 0)).getUTCDate())
    const [accounts, moves, budgets] = await Promise.all([this.accounts(), this.moves({ from, to }), this.prisma.accountingBudget.findMany({ where: { fiscalYear: { gte: a.y, lte: b.y } } })])
    const plan = new Map<string, number>()
    for (const x of budgets) { const m = ymd(x.fiscalYear, x.month, 1); if (m >= from && m <= to) plan.set(x.accountId, (plan.get(x.accountId) ?? 0) + n(x.amount)) }
    const line = (label: string, budget: number, actual: number, good: 1 | -1, extra: Partial<Row> = {}): Row =>
      ({ account: label, budget: r2(budget), actual: r2(actual), variance: r2((actual - budget) * good), used: budget ? r2(actual / budget * 100) : null, ...extra })
    const section = (type: string, title: string, good: 1 | -1) => {
      const list = accounts.filter(x => x.accountType === type && (plan.get(x.id) || Math.abs(this.bal(x, moves.get(x.id))) > EPS))
      const sum = (f: (x: Acc) => number) => list.reduce((s, x) => s + f(x), 0)
      const p = sum(x => plan.get(x.id) ?? 0), act = sum(x => this.bal(x, moves.get(x.id)))
      return { p, act, rows: [{ account: title, _kind: 'head' } as Row, ...list.map(x => line(x.accountName, plan.get(x.id) ?? 0, this.bal(x, moves.get(x.id)), good, { _account: x.id })), line(`Total ${title.toLowerCase()}`, p, act, good, { _kind: 'total' })] }
    }
    const rev = section('revenue', 'Revenue', 1), exp = section('expense', 'Expenses', -1)
    return {
      title: 'Budget against actual', sub: `${day(from)} to ${day(to)}, whole months`,
      columns: [{ key: 'account', label: 'Account' }, { key: 'budget', label: 'Budget', kind: 'money' }, { key: 'actual', label: 'Actual', kind: 'money', from, to }, { key: 'variance', label: 'Better or (worse)', kind: 'money' }, { key: 'used', label: '% of budget', kind: 'pct' }],
      rows: [...rev.rows, ...exp.rows, line('Net profit', rev.p - exp.p, rev.act - exp.act, 1, { _kind: 'grand' })],
      ...(plan.size ? {} : { note: 'No budget is set for these months. Budgets come in through Imports.' }),
    }
  }

  /** Each project's budget against the expenses tagged to it so far */
  private async projectBudget(q: Q): Promise<PackReport> {
    const asOf = this.asOf(q)
    const [projects, spent] = await Promise.all([
      this.prisma.project.findMany({ orderBy: { name: 'asc' } }),
      this.prisma.voucherLine.groupBy({ by: ['projectId'], where: { projectId: { not: null }, account: { accountType: 'expense' }, voucher: { ...POSTED, date: { lte: dateOnly(asOf) } } }, _sum: { debitPkr: true, creditPkr: true } }),
    ])
    const by = new Map(spent.map(s => [s.projectId, r2(n(s._sum.debitPkr) - n(s._sum.creditPkr))]))
    const row = (project: string, budget: number, used: number, extra: Partial<Row> = {}): Row => ({ project, budget: r2(budget), spent: r2(used), left: r2(budget - used), used: budget ? r2(used / budget * 100) : null, ...extra })
    const rows = projects.filter(p => n(p.budget) || by.get(p.id)).map(p => row(p.name, n(p.budget), by.get(p.id) ?? 0, { status: p.status[0].toUpperCase() + p.status.slice(1).replace('_', ' ') }))
    const sum = (k: string) => rows.reduce((s, r) => s + n(r[k]), 0)
    if (rows.length) rows.push(row('Total', sum('budget'), sum('spent'), { _kind: 'grand' }))
    return {
      title: 'Project budgets', sub: `Expenses tagged to each project, up to ${day(asOf)}`,
      columns: [{ key: 'project', label: 'Project' }, { key: 'status', label: 'Status' }, { key: 'budget', label: 'Budget', kind: 'money' }, { key: 'spent', label: 'Spent', kind: 'money' }, { key: 'left', label: 'Left', kind: 'money' }, { key: 'used', label: '% used', kind: 'pct' }],
      rows,
    }
  }

  /**
   * Cash flow, indirect method (IAS 7): net profit, then depreciation added back, sums set aside (gratuity) and working capital, then
   * investing (non-current assets) and financing (non-current liabilities and equity). Every account that is not
   * cash lands in one section, so the sections always add up to the change in cash.
   * shortcut: a revaluation shows as an investing outflow and a financing inflow that cancel; split it out if revaluations get common
   */
  private async cashFlow(q: Q): Promise<PackReport> {
    const { from, to } = this.range(q)
    const [accounts, during, open, close] = await Promise.all([this.accounts(), this.moves({ from, to }), this.moves({ to: addDays(from, -1) }), this.moves({ to })])
    const pl = accounts.filter(a => a.accountType === 'revenue' || a.accountType === 'expense')
    const profit = r2(pl.reduce((s, a) => s - this.net(during.get(a.id)), 0))
    const effect = (a: Acc) => r2(-this.net(during.get(a.id)))   // more asset is cash out, more liability or equity is cash in
    const bs = accounts.filter(a => !pl.includes(a) && !isCash(a) && Math.abs(effect(a)) > EPS)
    const label = (a: Acc, x: number) => (a.level1 === 'Assets' ? (x < 0 ? `Increase in ${a.accountName}` : `Decrease in ${a.accountName}`) : (x > 0 ? `Increase in ${a.accountName}` : `Decrease in ${a.accountName}`))
    const dep = bs.filter(ACC_DEP)
    const working = bs.filter(a => !ACC_DEP(a) && (a.level2 === 'Current Assets' || a.level2 === 'Current Liabilities' || SET_ASIDE(a)))
    const investing = bs.filter(a => !ACC_DEP(a) && a.level1 === 'Assets' && a.level2 !== 'Current Assets')
    const financing = bs.filter(a => !dep.includes(a) && !working.includes(a) && !investing.includes(a))
    const rowsOf = (list: Acc[], name: (a: Acc, x: number) => string) => list.map(a => ({ item: name(a, effect(a)), amount: effect(a), _account: a.id } as Row))
    const total = (rs: Row[]) => r2(rs.reduce((s, r) => s + n(r.amount), 0))
    const op = [{ item: 'Net profit', amount: profit } as Row, ...rowsOf(dep, a => `Depreciation and amortisation, ${a.accountName}`), ...rowsOf(working, label)]
    const inv = rowsOf(investing, (a, x) => (x < 0 ? `Bought: ${a.accountName}` : `Sold or reduced: ${a.accountName}`))
    const fin = rowsOf(financing, label)
    const cashAt = (t: Map<string, { d: number; c: number }>) => r2(accounts.filter(isCash).reduce((s, a) => s + this.net(t.get(a.id)), 0))
    const start = cashAt(open), end = cashAt(close), change = r2(total(op) + total(inv) + total(fin))
    return {
      title: 'Statement of cash flows', sub: `${day(from)} to ${day(to)}, indirect method`,
      columns: [{ key: 'item', label: 'Item' }, { key: 'amount', label: 'Amount', kind: 'money' }],
      rows: [
        { item: 'Operating activities', _kind: 'head' }, ...op, { item: 'Net cash from operating activities', amount: total(op), _kind: 'total' },
        { item: 'Investing activities', _kind: 'head' }, ...inv, { item: 'Net cash from investing activities', amount: total(inv), _kind: 'total' },
        { item: 'Financing activities', _kind: 'head' }, ...fin, { item: 'Net cash from financing activities', amount: total(fin), _kind: 'total' },
        { item: 'Net change in cash', amount: change, _kind: 'grand' },
        { item: `Cash at ${day(addDays(from, -1))}`, amount: start },
        { item: `Cash at ${day(to)}`, amount: end, _kind: 'grand' },
      ],
      note: Math.abs(start + change - end) > 0.01 ? `The sections come to ${money(change)} but cash moved by ${money(r2(end - start))}.` : undefined,
    }
  }

  /** Key ratios: profit for the period, position on its last day */
  private async ratios(q: Q): Promise<PackReport> {
    const { from, to } = this.range(q)
    const [accounts, during, close] = await Promise.all([this.accounts(), this.moves({ from, to }), this.moves({ to })])
    const sumOf = (f: (a: Acc) => boolean, t: Map<string, { d: number; c: number }>) => r2(accounts.filter(f).reduce((s, a) => s + this.bal(a, t.get(a.id)), 0))
    const revenue = sumOf(a => a.accountType === 'revenue' && !isOther(a), during), cost = sumOf(a => a.accountType === 'expense' && a.level2 === 'Cost of Revenue', during)
    const expenses = sumOf(a => a.accountType === 'expense', during), profit = r2(revenue + sumOf(isOther, during) - expenses)
    const ca = sumOf(a => a.level2 === 'Current Assets', close), cl = sumOf(a => a.level2 === 'Current Liabilities', close)
    const slow = sumOf(a => a.level2 === 'Current Assets' && /prepaid|inventor|stock/i.test(`${a.level3} ${a.accountName}`), close)
    const ar = sumOf(a => a.level3 === 'Accounts Receivable', close), ap = sumOf(a => a.level3 === 'Accounts Payable', close)
    const liab = sumOf(a => a.level1 === 'Liabilities', close)
    const equity = r2(sumOf(a => a.level1 === 'Equity', close) + accounts.filter(a => a.accountType === 'revenue' || a.accountType === 'expense').reduce((s, a) => s - this.net(close.get(a.id)), 0))
    const days = diffDays(from, to) + 1
    const div = (a: number, b: number) => (Math.abs(b) > EPS ? a / b : null)
    const pct = (v: number | null) => (v === null ? 'Not available' : `${(v * 100).toFixed(1)}%`)
    const x = (v: number | null) => (v === null ? 'Not available' : v.toFixed(2))
    const d = (v: number | null) => (v === null ? 'Not available' : `${Math.round(v)} days`)
    const rows: Row[] = [
      { ratio: 'Gross margin', value: pct(div(revenue - cost, revenue)), basis: `Revenue ${money(revenue)} less cost of revenue ${money(cost)}, over revenue` },
      { ratio: 'Net margin', value: pct(div(profit, revenue)), basis: `Net profit ${money(profit)} over revenue` },
      { ratio: 'Current ratio', value: x(div(ca, cl)), basis: `Current assets ${money(ca)} over current liabilities ${money(cl)}` },
      { ratio: 'Quick ratio', value: x(div(ca - slow, cl)), basis: `Current assets less prepaid and stock (${money(slow)}), over current liabilities` },
      { ratio: 'Debtor days', value: d(div(ar * days, revenue)), basis: `Receivables ${money(ar)} against ${days} days of revenue` },
      { ratio: 'Creditor days', value: d(div(ap * days, expenses)), basis: `Payables ${money(ap)} against ${days} days of expenses` },
      { ratio: 'Debt to equity', value: x(div(liab, equity)), basis: `Liabilities ${money(liab)} over equity ${money(equity)}` },
    ]
    return { title: 'Ratios', sub: `${day(from)} to ${day(to)}`, columns: [{ key: 'ratio', label: 'Ratio' }, { key: 'value', label: 'Value' }, { key: 'basis', label: 'Worked out from' }], rows }
  }

  // ══ Customers and vendors ═══════════════════════════════════════════════════

  private async balances(side: 'customer' | 'vendor'): Promise<PackReport> {
    const { parties } = await this.arap.centre(side, {})
    const list = parties.filter(p => Math.abs(p.open) > EPS || Math.abs(p.credit) > EPS)
    const who = side === 'customer' ? 'Customer' : 'Vendor'
    return {
      title: `${who} balance summary`, sub: `At ${day(this.today())}, in each party's currency`,
      columns: [{ key: 'name', label: who }, { key: 'currency', label: 'Currency' }, { key: 'open', label: side === 'customer' ? 'Open invoices' : 'Open bills', kind: 'money' }, { key: 'overdue', label: 'Overdue', kind: 'money' }, { key: 'credit', label: 'Credit held', kind: 'money' }, { key: 'balance', label: 'Balance', kind: 'money' }],
      rows: list.map(p => ({ name: p.name, currency: p.currency, open: p.open, overdue: p.overdue, credit: p.credit, balance: p.balance })),
    }
  }

  private docCols(side: 'customer' | 'vendor', withStatus = true): Col[] {
    return [{ key: 'date', label: 'Date', kind: 'date' }, { key: 'number', label: 'Number' }, { key: 'party', label: side === 'customer' ? 'Customer' : 'Vendor' }, { key: 'dueDate', label: 'Due', kind: 'date' },
      { key: 'currency', label: 'Currency' }, { key: 'total', label: 'Total', kind: 'money' }, { key: 'open', label: 'Open', kind: 'money' }, ...(withStatus ? [{ key: 'status', label: 'Status' }] : [{ key: 'daysOverdue', label: 'Days overdue', kind: 'num' as const }])]
  }
  private docRow(d: any): Row { return { date: d.date, number: d.number, party: d.party?.name ?? '', dueDate: d.dueDate, currency: d.currency, total: d.total, open: d.open, status: d.status, daysOverdue: d.daysOverdue, _voucher: d.id } }

  private async openDocs(side: 'customer' | 'vendor'): Promise<PackReport> {
    const docs = await this.arap.openDocuments(side)
    return { title: side === 'customer' ? 'Open invoices' : 'Unpaid bills', sub: `At ${day(this.today())}`, columns: this.docCols(side, false), rows: docs.map(d => this.docRow(d)) }
  }

  private async docList(side: 'customer' | 'vendor', q: Q): Promise<PackReport> {
    const { from, to } = this.range(q)
    const docs = await this.arap.rows({ voucherType: side === 'customer' ? 'INV' : 'BILL', status: { in: ['posted', 'reversed'] }, date: { gte: dateOnly(from), lte: dateOnly(to) } })
    return { title: side === 'customer' ? 'Invoice list' : 'Bill list', sub: `${day(from)} to ${day(to)}`, columns: this.docCols(side), rows: docs.map(d => this.docRow(d)) }
  }

  /** Invoices less credit notes per customer (bills less vendor credits per vendor), in rupees */
  private async byParty(side: 'customer' | 'vendor', q: Q): Promise<PackReport> {
    const { from, to } = this.range(q)
    const [doc, credit] = side === 'customer' ? ['INV', 'CM'] : ['BILL', 'VC']
    const vs = await this.prisma.voucher.findMany({
      where: { voucherType: { in: [doc, credit] }, status: 'posted', date: { gte: dateOnly(from), lte: dateOnly(to) } },
      select: { voucherType: true, party: { select: { id: true, name: true } }, lines: { select: { isTax: true, debitPkr: true, creditPkr: true, account: { select: { level3: true } } } } },
    })
    const by = new Map<string, { name: string; count: number; net: number; tax: number; total: number }>()
    for (const v of vs) {
      const sign = v.voucherType === doc ? 1 : -1
      // The control line (receivables or payables) is the gross; tax lines are the tax
      const ctl = v.lines.filter(l => l.account.level3 === (side === 'customer' ? 'Accounts Receivable' : 'Accounts Payable'))
      const gross = r2(ctl.reduce((s, l) => s + Math.abs(n(l.debitPkr) - n(l.creditPkr)), 0))
      const tax = r2(Math.abs(v.lines.filter(l => l.isTax).reduce((s, l) => s + n(l.creditPkr) - n(l.debitPkr), 0)))
      const key = v.party?.id ?? '', cur = by.get(key) ?? { name: v.party?.name ?? 'No party', count: 0, net: 0, tax: 0, total: 0 }
      if (sign > 0) cur.count++
      cur.total = r2(cur.total + sign * gross); cur.tax = r2(cur.tax + sign * tax); cur.net = r2(cur.total - cur.tax)
      by.set(key, cur)
    }
    const rows: Row[] = [...by.values()].sort((a, b) => b.total - a.total).map(x => ({ name: x.name, count: x.count, net: x.net, tax: x.tax, total: x.total }))
    rows.push({ name: 'Total', count: rows.reduce((s, r) => s + n(r.count), 0), net: r2(rows.reduce((s, r) => s + n(r.net), 0)), tax: r2(rows.reduce((s, r) => s + n(r.tax), 0)), total: r2(rows.reduce((s, r) => s + n(r.total), 0)), _kind: 'grand' })
    return {
      title: side === 'customer' ? 'Sales by customer' : 'Purchases by vendor', sub: `${day(from)} to ${day(to)}, ${side === 'customer' ? 'invoices less credit notes' : 'bills less vendor credits'}`,
      columns: [{ key: 'name', label: side === 'customer' ? 'Customer' : 'Vendor' }, { key: 'count', label: side === 'customer' ? 'Invoices' : 'Bills', kind: 'num' }, { key: 'net', label: 'Before tax', kind: 'money' }, { key: 'tax', label: 'Tax', kind: 'money' }, { key: 'total', label: 'Total', kind: 'money' }],
      rows,
    }
  }

  private async payments(side: 'customer' | 'vendor', q: Q): Promise<PackReport> {
    const { from, to } = this.range(q)
    const docs = await this.arap.rows({ voucherType: side === 'customer' ? 'RP' : 'BP', status: 'posted', date: { gte: dateOnly(from), lte: dateOnly(to) } })
    return {
      title: side === 'customer' ? 'Collections' : 'Payments made', sub: `${day(from)} to ${day(to)}`,
      columns: [{ key: 'date', label: 'Date', kind: 'date' }, { key: 'number', label: 'Number' }, { key: 'party', label: side === 'customer' ? 'Customer' : 'Vendor' }, { key: 'method', label: 'Method' }, { key: 'account', label: side === 'customer' ? 'Into' : 'From' },
        { key: 'applied', label: 'Applied to' }, { key: 'currency', label: 'Currency' }, { key: 'withheld', label: 'Tax withheld', kind: 'money' }, { key: 'total', label: 'Amount', kind: 'money' }],
      rows: docs.map(d => ({ date: d.date, number: d.number, party: d.party?.name ?? '', method: d.method ?? '', account: d.account ?? '', applied: d.links.map(l => l.number).join(', '), currency: d.currency, withheld: d.withheld, total: d.total, _voucher: d.id })),
    }
  }

  // ══ Banking ═════════════════════════════════════════════════════════════════

  private async moneyLines(where: Prisma.VoucherLineWhereInput) {
    const money = (await this.accounts()).filter(a => isMoneyAccount(a) && a.isPosting)
    return this.prisma.voucherLine.findMany({
      where: { ...where, accountId: { in: money.map(a => a.id) }, voucher: { ...POSTED, ...(where.voucher as Prisma.VoucherWhereInput ?? {}) } },
      include: { account: { select: { accountName: true, level3: true } }, voucher: { select: { id: true, voucherNumber: true, voucherType: true, date: true, memo: true, referenceNumber: true, party: { select: { name: true } } } } },
      orderBy: [{ voucher: { date: 'asc' } }, { voucher: { voucherNumber: 'asc' } }],
      take: 5000,
    })
  }

  private async uncleared(q: Q): Promise<PackReport> {
    const asOf = this.asOf(q)
    const lines = await this.moneyLines({ cleared: 'uncleared', voucher: { date: { lte: dateOnly(asOf) } } })
    const rows: Row[] = lines.map(l => ({ date: fmtDateOnly(l.voucher.date), number: l.voucher.voucherNumber, type: typeName(l.voucher.voucherType), account: l.account.accountName, payee: l.voucher.party?.name ?? l.description ?? l.voucher.memo ?? '', out: r2(n(l.creditPkr)), in: r2(n(l.debitPkr)), _voucher: l.voucher.id }))
    rows.push({ date: null, number: 'Total', out: r2(rows.reduce((s, r) => s + n(r.out), 0)), in: r2(rows.reduce((s, r) => s + n(r.in), 0)), _kind: 'grand' })
    return {
      title: 'Uncleared transactions', sub: `Bank and cash lines not yet cleared or reconciled, at ${day(asOf)}`,
      columns: [{ key: 'date', label: 'Date', kind: 'date' }, { key: 'number', label: 'Number' }, { key: 'type', label: 'Type' }, { key: 'account', label: 'Account' }, { key: 'payee', label: 'Payee or memo' }, { key: 'out', label: 'Money out', kind: 'money' }, { key: 'in', label: 'Money in', kind: 'money' }],
      rows, note: lines.length === 5000 ? 'Showing the first 5,000 lines.' : undefined,
    }
  }

  /** Deposit detail is money into bank and cash; the cheque register is money out of bank accounts */
  private async register(dir: 'in' | 'out', q: Q): Promise<PackReport> {
    const { from, to } = this.range(q)
    const lines = (await this.moneyLines({ [dir === 'in' ? 'debitPkr' : 'creditPkr']: { gt: 0 }, voucher: { date: { gte: dateOnly(from), lte: dateOnly(to) } } }))
      .filter(l => dir === 'in' || /bank/i.test(l.account.level3))
    const amt = (l: (typeof lines)[number]) => r2(n(dir === 'in' ? l.debitPkr : l.creditPkr))
    const rows: Row[] = lines.map(l => ({ date: fmtDateOnly(l.voucher.date), number: l.voucher.voucherNumber, type: typeName(l.voucher.voucherType), reference: l.voucher.referenceNumber ?? '', party: l.voucher.party?.name ?? '', account: l.account.accountName, memo: l.description ?? l.voucher.memo ?? '', cleared: l.cleared === 'reconciled' ? 'Reconciled' : l.cleared === 'cleared' ? 'Cleared' : 'Not cleared', amount: amt(l), _voucher: l.voucher.id }))
    rows.push({ date: null, number: 'Total', amount: r2(rows.reduce((s, r) => s + n(r.amount), 0)), _kind: 'grand' })
    return {
      title: dir === 'in' ? 'Deposit detail' : 'Cheque register', sub: `${day(from)} to ${day(to)}`,
      columns: [{ key: 'date', label: 'Date', kind: 'date' }, { key: 'number', label: 'Number' }, { key: 'type', label: 'Type' }, { key: 'reference', label: dir === 'in' ? 'Reference' : 'Cheque or reference' }, { key: 'party', label: dir === 'in' ? 'From' : 'Payee' },
        { key: 'account', label: 'Account' }, { key: 'memo', label: 'Memo' }, { key: 'cleared', label: 'Cleared' }, { key: 'amount', label: 'Amount', kind: 'money' }],
      rows, note: lines.length === 5000 ? 'Showing the first 5,000 lines.' : undefined,
    }
  }

  // ══ Accountant ══════════════════════════════════════════════════════════════

  /** The journal (day book): every line of every entry, in date order */
  private async dayBook(q: Q): Promise<PackReport> {
    const { from, to } = this.range(q)
    const lines = await this.prisma.voucherLine.findMany({
      where: { voucher: { ...POSTED, date: { gte: dateOnly(from), lte: dateOnly(to) } } },
      include: { account: { select: { accountCode: true, accountName: true } }, voucher: { select: { id: true, voucherNumber: true, voucherType: true, date: true, memo: true } } },
      orderBy: [{ voucher: { date: 'asc' } }, { voucher: { voucherNumber: 'asc' } }, { debitPkr: 'desc' }], take: 5000,
    })
    const rows: Row[] = lines.map(l => ({ date: fmtDateOnly(l.voucher.date), number: l.voucher.voucherNumber, type: typeName(l.voucher.voucherType), code: l.account.accountCode, account: l.account.accountName, description: l.description ?? l.voucher.memo ?? '', debit: r2(n(l.debitPkr)), credit: r2(n(l.creditPkr)), _voucher: l.voucher.id }))
    rows.push({ date: null, number: 'Total', debit: r2(rows.reduce((s, r) => s + n(r.debit), 0)), credit: r2(rows.reduce((s, r) => s + n(r.credit), 0)), _kind: 'grand' })
    return {
      title: 'Journal', sub: `${day(from)} to ${day(to)}`,
      columns: [{ key: 'date', label: 'Date', kind: 'date' }, { key: 'number', label: 'Number' }, { key: 'type', label: 'Type' }, { key: 'code', label: 'Code' }, { key: 'account', label: 'Account' }, { key: 'description', label: 'Description' }, { key: 'debit', label: 'Debit', kind: 'money' }, { key: 'credit', label: 'Credit', kind: 'money' }],
      rows, note: lines.length === 5000 ? 'Showing the first 5,000 lines. Pick a shorter period for the rest.' : undefined,
    }
  }

  private async txnList(q: Q): Promise<PackReport> {
    const { from, to } = this.range(q)
    const vs = await this.prisma.voucher.findMany({
      where: { ...POSTED, date: { gte: dateOnly(from), lte: dateOnly(to) } },
      select: { id: true, voucherNumber: true, voucherType: true, date: true, memo: true, total: true, currency: true, status: true, party: { select: { name: true } }, lines: { select: { debitPkr: true } } },
      orderBy: [{ date: 'asc' }, { voucherNumber: 'asc' }], take: 5000,
    })
    return {
      title: 'Transaction list by date', sub: `${day(from)} to ${day(to)}`,
      columns: [{ key: 'date', label: 'Date', kind: 'date' }, { key: 'number', label: 'Number' }, { key: 'type', label: 'Type' }, { key: 'party', label: 'Customer or vendor' }, { key: 'memo', label: 'Memo' }, { key: 'status', label: 'Status' }, { key: 'amount', label: 'Amount', kind: 'money' }],
      rows: vs.map(v => ({ date: fmtDateOnly(v.date), number: v.voucherNumber, type: typeName(v.voucherType), party: v.party?.name ?? '', memo: v.memo ?? '', status: v.status === 'reversed' ? 'Reversed' : 'Posted', amount: r2(v.lines.reduce((s, l) => s + n(l.debitPkr), 0)), _voucher: v.id })),
      note: vs.length === 5000 ? 'Showing the first 5,000 entries.' : undefined,
    }
  }

  private async accountList(q: Q): Promise<PackReport> {
    const asOf = this.asOf(q)
    const [accounts, t] = await Promise.all([this.accounts(), this.moves({ to: asOf })])
    return {
      title: 'Account list', sub: `Balances at ${day(asOf)}`,
      columns: [{ key: 'code', label: 'Code' }, { key: 'name', label: 'Account' }, { key: 'type', label: 'Type' }, { key: 'level2', label: 'Main classification' }, { key: 'level3', label: 'Sub classification' }, { key: 'currency', label: 'Currency' }, { key: 'kind', label: 'Kind' }, { key: 'balance', label: 'Balance', kind: 'money' }],
      rows: accounts.map(a => ({ code: a.accountCode, name: a.accountName, type: a.accountType[0].toUpperCase() + a.accountType.slice(1), level2: a.level2, level3: a.level3, currency: a.currency, kind: !a.isActive ? 'Switched off' : a.isPosting ? 'Posting' : 'Heading', balance: this.bal(a, t.get(a.id)), _account: a.isPosting ? a.id : undefined })),
    }
  }

  private async tbCompare(q: Q): Promise<PackReport> {
    const asOf = this.asOf(q), cmp = this.cmpOf(q, asOf)
    const [accounts, now, then] = await Promise.all([this.accounts(), this.moves({ to: asOf }), this.moves({ to: cmp })])
    const side = (v: number) => ({ dr: v > 0 ? r2(v) : 0, cr: v < 0 ? r2(-v) : 0 })
    const rows: Row[] = []
    for (const a of accounts) {
      const x = this.net(now.get(a.id)), y = this.net(then.get(a.id))
      if (Math.abs(x) < EPS && Math.abs(y) < EPS) continue
      const s = side(x), p = side(y)
      rows.push({ code: a.accountCode, account: a.accountName, debit: s.dr, credit: s.cr, cmpDebit: p.dr, cmpCredit: p.cr, change: r2(x - y), _account: a.id })
    }
    const tot = (k: string) => r2(rows.reduce((s, r) => s + n(r[k]), 0))
    rows.push({ code: '', account: 'Total', debit: tot('debit'), credit: tot('credit'), cmpDebit: tot('cmpDebit'), cmpCredit: tot('cmpCredit'), change: tot('change'), _kind: 'grand' })
    return {
      title: 'Trial balance comparison', sub: `${day(asOf)} against ${day(cmp)}; change is debit less credit`,
      columns: [{ key: 'code', label: 'Code' }, { key: 'account', label: 'Account' }, { key: 'debit', label: `Debit ${day(asOf)}`, kind: 'money' }, { key: 'credit', label: `Credit ${day(asOf)}`, kind: 'money' }, { key: 'cmpDebit', label: `Debit ${day(cmp)}`, kind: 'money', to: cmp }, { key: 'cmpCredit', label: `Credit ${day(cmp)}`, kind: 'money', to: cmp }, { key: 'change', label: 'Change', kind: 'money' }],
      rows,
    }
  }

  /** Reversed entries dated in the period, and entries deleted in it (from the audit trail) */
  private async voided(q: Q): Promise<PackReport> {
    const { from, to } = this.range(q)
    const [reversed, deleted] = await Promise.all([
      this.prisma.voucher.findMany({
        where: { status: 'reversed', date: { gte: dateOnly(from), lte: dateOnly(to) } },
        select: { id: true, voucherNumber: true, voucherType: true, date: true, memo: true, total: true, party: { select: { name: true } }, updatedAt: true },
        orderBy: { date: 'asc' },
      }),
      this.prisma.$queryRaw<{ at: Date; user_id: string | null; before: any }[]>`
        SELECT at, user_id, before FROM audit_log
        WHERE entity = 'vouchers' AND action = 'delete' AND at >= ${dateOnly(from)} AND at < ${dateOnly(addDays(to, 1))}
          AND before->>'status' IN ('posted', 'reversed') ORDER BY at`,
    ])
    const users = new Map((await this.prisma.user.findMany({ where: { id: { in: deleted.map(d => d.user_id!).filter(Boolean) } }, select: { id: true, displayName: true } })).map(u => [u.id, u.displayName]))
    const rows: Row[] = [
      ...reversed.map(v => ({ what: 'Reversed', date: fmtDateOnly(v.date), number: v.voucherNumber, type: typeName(v.voucherType), party: v.party?.name ?? '', memo: v.memo ?? '', by: '', amount: n(v.total), _voucher: v.id })),
      ...deleted.map(d => ({ what: 'Deleted', date: String(d.before?.date ?? '').slice(0, 10), number: d.before?.voucherNumber ?? '', type: typeName(d.before?.voucherType ?? ''), party: '', memo: d.before?.memo ?? '', by: `${d.user_id ? users.get(d.user_id) ?? 'Unknown' : 'System'}, ${day(d.at.toISOString().slice(0, 10))}`, amount: n(d.before?.total) })),
    ]
    return {
      title: 'Reversed and deleted transactions', sub: `${day(from)} to ${day(to)}`,
      columns: [{ key: 'what', label: 'What happened' }, { key: 'date', label: 'Entry date', kind: 'date' }, { key: 'number', label: 'Number' }, { key: 'type', label: 'Type' }, { key: 'party', label: 'Customer or vendor' }, { key: 'memo', label: 'Memo' }, { key: 'by', label: 'Deleted by' }, { key: 'amount', label: 'Amount', kind: 'money' }],
      rows,
    }
  }
}
