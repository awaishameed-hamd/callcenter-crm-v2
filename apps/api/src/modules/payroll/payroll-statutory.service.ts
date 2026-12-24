import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { byStaffOrder, fullName } from '@crm/shared'
import { Prisma, Role } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { AccountingService, SYSTEM_ACCOUNTS, isMoneyAccount } from '../accounting/accounting.service'
import { Actor } from '../../common/utils/staff-policy'
import { V, fail } from '../../common/utils/validate'
import { PKT_TZ, addMonths, dateOnly, fmtDateOnly, todayIn } from '../../common/utils/time'
import { PayrollService, ROLE_LABEL } from './payroll.service'
import { loanBook, paidLines, taxOf, taxSoFar } from './payroll-lines'
import { STATUTORY, STATUTORY_PARTS, gratuityFor, monthTax, periodOf, taxYearMonths, type PayrollSettings, type StatutoryId, type StatutoryPart, type StatutorySettings, type TaxSlab } from './payroll-calc'

type Tx = Prisma.TransactionClient
type SysKey = keyof typeof SYSTEM_ACCOUNTS
/** Where each item posts until another account is picked: what is owed, and for what the company pays on top, the cost. */
const POSTS: Record<StatutoryId, { payable: SysKey; expense?: SysKey }> = {
  payroll_item_income_tax:    { payable: 'salaryTax' },
  payroll_item_eobi:          { payable: 'eobiPayable' },
  payroll_item_pf:            { payable: 'pfPayable' },
  payroll_item_loan:          { payable: 'staffLoans' },
  payroll_item_eobi_employer: { payable: 'eobiPayable', expense: 'eobiCost' },
  payroll_item_pessi:         { payable: 'pessiPayable', expense: 'pessiCost' },
  payroll_item_pf_employer:   { payable: 'pfPayable', expense: 'pfCost' },
  payroll_item_gratuity:      { payable: 'gratuityPayable', expense: 'gratuityCost' },
}
const IDS = Object.keys(STATUTORY) as StatutoryId[]
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`
const r2 = (n: number) => Math.round(n * 100) / 100
const rs = (n: number) => `PKR ${n.toLocaleString('en-US')}`
const canApprove = (a: Actor) => a.role === Role.ADMIN || a.role === Role.DIRECTOR
const STAFF = { id: true, displayName: true, userCode: true, role: true, managerType: true, agentType: true, department: true, basicSalary: true, dateOfJoining: true, isActive: true, cnic: true, email: true } as const

/** Statutory deductions, employee loans and final settlements (Phase 7). Nothing here runs until it is switched on. */
@Injectable()
export class PayrollStatutoryService {
  constructor(private prisma: PrismaService, private acc: AccountingService, private payroll: PayrollService) {}

  private async S(): Promise<StatutorySettings> { return (await this.payroll.settings()).statutory! }

  // ── Settings, Statutory ────────────────────────────────────────────────────

  async setup() {
    const [st, items] = await Promise.all([this.S(), this.prisma.payrollItem.findMany({ where: { id: { in: IDS } } })])
    return {
      ...st,
      accounts: Object.fromEntries(IDS.map(id => { const i = items.find(x => x.id === id); return [id, { name: STATUTORY[id].name, part: STATUTORY[id].part, kind: STATUTORY[id].kind, accountId: i?.accountId ?? null, expenseAccountId: i?.expenseAccountId ?? null, usual: SYSTEM_ACCOUNTS[POSTS[id].payable].name, usualExpense: POSTS[id].expense ? SYSTEM_ACCOUNTS[POSTS[id].expense!].name : null }] })),
    }
  }

  /** Saves the whole tab. It changes months still in draft; a month sent or approved keeps the figures it was sent with. */
  async save(b: Record<string, any>) {
    const people = new Set((await this.prisma.user.findMany({ select: { id: true } })).map(u => u.id))
    const pct = (v: unknown, label: string) => V.num(v, label, { required: true, min: 0, max: 100 })!
    const money = (v: unknown, label: string) => V.num(v, label, { required: true, min: 0, max: 99999999 })!
    const on = (part: string) => V.bool(b[part]?.on) ?? false

    const years: Record<string, TaxSlab[]> = {}
    for (const [y, raw] of Object.entries(b.tax?.years ?? {})) {
      if (!/^20\d\d$/.test(y)) fail('A tax year is a year like 2027.')
      if (!Array.isArray(raw) || !raw.length || raw.length > 20) fail(`Tax year ${y} needs its slabs.`)
      const slabs = (raw as any[]).map((s, i) => ({ over: money(s?.over, `Tax year ${y}, slab ${i + 1}, income over`), rate: pct(s?.rate, `Tax year ${y}, slab ${i + 1}, rate`) }))
      if (slabs[0].over !== 0) fail(`Tax year ${y}: the first slab starts at 0.`)
      if (slabs.some((s, i) => i > 0 && s.over <= slabs[i - 1].over)) fail(`Tax year ${y}: each slab must start above the one before it.`)
      years[y] = slabs
    }
    if (on('tax') && !Object.keys(years).length) fail('Add the slabs of a tax year first.')
    const opening: StatutorySettings['tax']['opening'] = {}
    for (const [y, of] of Object.entries(b.tax?.opening ?? {})) for (const [id, o] of Object.entries((of ?? {}) as Record<string, any>)) {
      if (!/^20\d\d$/.test(y) || !people.has(id)) continue
      const taxable = money(o?.taxable, 'Salary already paid'), tax = money(o?.tax, 'Tax already taken')
      if (tax > taxable) fail('The tax already taken cannot be more than the salary already paid.')
      if (taxable || tax) (opening[y] ??= {})[id] = { taxable, tax }
    }
    const exempt: StatutorySettings['exempt'] = {}
    for (const p of STATUTORY_PARTS) { const ids = Array.isArray(b.exempt?.[p]) ? [...new Set((b.exempt[p] as unknown[]).map(String))].filter(id => people.has(id)) : []; if (ids.length) exempt[p] = ids }

    const st: StatutorySettings = {
      tax: { on: on('tax'), years, opening },
      eobi: { on: on('eobi'), wage: money(b.eobi?.wage, 'Minimum wage for EOBI'), employee: pct(b.eobi?.employee, 'EOBI taken from the employee'), employer: pct(b.eobi?.employer, 'EOBI paid by the company') },
      pessi: { on: on('pessi'), ceiling: money(b.pessi?.ceiling, 'Social security salary limit'), rate: pct(b.pessi?.rate, 'Social security rate') },
      pf: { on: on('pf'), employee: pct(b.pf?.employee, 'Provident fund from the employee'), employer: pct(b.pf?.employer, 'Provident fund from the company') },
      gratuity: { on: on('gratuity'), days: V.num(b.gratuity?.days, 'Days of basic for each year', { required: true, min: 1, max: 90 })!, minYears: V.num(b.gratuity?.minYears, 'Years before gratuity is due', { required: true, min: 0, max: 20 })! },
      loans: { on: on('loans') }, settlement: { on: on('settlement') }, exempt,
    }

    // The accounts are checked, and the usual ones made, before anything is switched on
    const salary = await this.payroll.journalAccounts()
    const rows: { id: StatutoryId; accountId: string; expenseAccountId: string | null }[] = []
    for (const id of IDS.filter(id => st[STATUTORY[id].part].on)) {
      const a = b.accounts?.[id] ?? {}, usual = POSTS[id]
      const accountId = await this.pick(a.accountId, usual.payable, STATUTORY[id].name)
      const expenseAccountId = usual.expense ? await this.pick(a.expenseAccountId, usual.expense, `${STATUTORY[id].name} cost`) : null
      if ([salary.agent, salary.staff, salary.payable].includes(accountId)) fail(`${STATUTORY[id].name} needs an account of its own, not one the salaries post to.`)
      if (expenseAccountId === accountId || expenseAccountId === salary.payable) fail(`${STATUTORY[id].name}: pick an expense account for the cost.`)
      rows.push({ id, accountId, expenseAccountId })
    }
    await this.payroll.patchStatutory(st, async tx => {
      for (const id of IDS) {
        const row = rows.find(r => r.id === id), s = STATUTORY[id]
        if (!row) { await tx.payrollItem.updateMany({ where: { id, isActive: true }, data: { isActive: false } }); continue }
        const data = { accountId: row.accountId, expenseAccountId: row.expenseAccountId, isActive: true }
        await tx.payrollItem.upsert({ where: { id }, update: data, create: { id, name: await this.freeName(tx, s.name), kind: s.kind, method: s.method, isSystem: true, category: 'statutory', sortOrder: 900 + IDS.indexOf(id), ...data } })
      }
    })
    return this.setup()
  }

  /** The books' own column may already have the name, as a typed-in "Income Tax" would. */
  private async freeName(tx: Tx, name: string) {
    return (await tx.payrollItem.count({ where: { name: { equals: name, mode: 'insensitive' } } })) ? `${name} (statutory)` : name
  }

  private async pick(id: unknown, usual: SysKey, label: string) {
    const picked = V.str(id, `${label} account`)
    if (!picked) return (await this.acc.systemAccount(usual)).id
    const a = await this.prisma.account.findUnique({ where: { id: picked } })
    if (!a?.isPosting || !a.isActive) fail(`${label}: pick an active account that takes entries.`)
    const want = SYSTEM_ACCOUNTS[usual].type
    if (a.accountType !== want) fail(`${label}: pick ${want === 'asset' ? 'an asset' : want === 'expense' ? 'an expense' : 'a liability'} account, like ${SYSTEM_ACCOUNTS[usual].name}.`)
    return a.id
  }

  /** What a salary tax certificate (section 149) says: the year's taxable salary and the tax taken from it, month by month. */
  async certificate(userId: string, y: unknown) {
    const year = V.num(y, 'Tax year', { required: true, min: 2020, max: 2099 })!
    const months = taxYearMonths(year)
    const p = await this.prisma.user.findUnique({ where: { id: userId }, select: { displayName: true, firstName: true, midName: true, lastName: true, cnic: true, userCode: true, managerType: true, agentType: true, role: true } })
    if (!p) throw new NotFoundException('Employee not found.')
    const by = new Map<string, { taxable: number; tax: number }>()
    for (const l of await paidLines(this.prisma, { from: months[0], to: months[11], userIds: [userId] })) {
      const t = taxOf(l), m = by.get(l.month) ?? { taxable: 0, tax: 0 }
      by.set(l.month, { taxable: r2(m.taxable + t.taxable), tax: r2(m.tax + t.tax) })
    }
    if (!by.size) fail(`${p.displayName} has no payroll in tax year ${year}.`)
    const co = await this.acc.fa.settings()
    return {
      year, from: `${months[0]}-01`, to: `${months[11]}-30`, name: fullName(p) || p.displayName, cnic: p.cnic ?? null, designation: p.managerType ?? p.agentType ?? ROLE_LABEL[p.role],
      company: { name: co.companyName, ntn: co.ntn, address: co.address },
      rows: months.filter(m => by.has(m)).map(m => ({ month: m, label: monthLabel(m), ...by.get(m)! })),
    }
  }

  // ── People ─────────────────────────────────────────────────────────────────

  private async staff(ids: string[]) {
    const rows = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: STAFF })
    return new Map(rows.map(u => [u.id, u]))
  }
  private async vouchers(ids: (string | null)[]) {
    const rows = await this.prisma.voucher.findMany({ where: { id: { in: ids.filter((x): x is string => !!x) } }, select: { id: true, voucherNumber: true } })
    return new Map(rows.map(v => [v.id, v.voucherNumber]))
  }

  // ── Loans ──────────────────────────────────────────────────────────────────

  async loans(where: Prisma.PayrollLoanWhereInput = {}) {
    const book = await loanBook(this.prisma, where)
    const [people, numbers] = await Promise.all([this.staff(book.map(l => l.userId)), this.vouchers(book.flatMap(l => [l.voucherId, ...l.repayments.map(r => r.voucherId)]))])
    return book.map(l => {
      const u = people.get(l.userId)
      return {
        id: l.id, userId: l.userId, name: u?.displayName ?? 'Unknown', userCode: u?.userCode ?? '', isActive: !!u?.isActive, date: fmtDateOnly(l.date), amount: l.amount, instalment: l.instalment,
        startMonth: l.startMonth, skipMonths: l.skipMonths, note: l.note, voucherId: l.voucherId, voucherNumber: numbers.get(l.voucherId ?? '') ?? null,
        recovered: l.recovered, repaid: l.repaid, balance: l.balance, months: l.months.map(m => ({ ...m, label: monthLabel(m.month) })),
        repayments: l.repayments.map(r => ({ id: r.id, date: fmtDateOnly(r.date), amount: Number(r.amount), note: r.note, settlementId: r.settlementId, voucherId: r.voucherId, voucherNumber: numbers.get(r.voucherId ?? '') ?? null })),
        _u: u,
      }
    }).sort((a, b) => (a._u && b._u ? byStaffOrder(a._u, b._u) : 0) || (a.date! < b.date! ? -1 : 1)).map(({ _u, ...l }) => (void _u, l))
  }

  private async loansOn() { if (!(await this.S()).loans.on) fail('Employee loans are switched off. Turn them on in Settings, Statutory.') }
  private async loanAccount() { return (await this.prisma.payrollItem.findUnique({ where: { id: 'payroll_item_loan' } }))?.accountId ?? (await this.acc.systemAccount('staffLoans')).id }

  private async openMonth(v: unknown, label: string) {
    const m = V.str(v, label, { required: true })!
    if (!MONTH_RE.test(m)) fail(`${label}: pick a valid month.`)
    const run = await this.prisma.payrollRun.findUnique({ where: { month: m }, select: { status: true } })
    if (run && run.status !== 'draft') fail(`${monthLabel(m)} payroll has already been sent. Pick a later month.`)
    return m
  }

  private async bank(v: unknown) {
    const a = await this.prisma.account.findUnique({ where: { id: V.str(v, 'Bank or cash account', { required: true })! } })
    if (!a?.isPosting || !a.isActive || !isMoneyAccount(a)) fail('Pick a bank or cash account.')
    return a.id
  }

  /** Gives a loan: paid from the bank or cash account picked, or already in the books when it was given before. */
  async createLoan(actor: Actor, b: Record<string, any>) {
    await this.loansOn()
    const user = await this.prisma.user.findUnique({ where: { id: V.str(b.userId, 'Employee', { required: true })! }, select: STAFF })
    if (!user?.isActive) fail('Pick an active employee.')
    const date = V.date(b.date, 'Date', { required: true })!
    if (date > todayIn(PKT_TZ)) fail('The date cannot be in the future.')
    const amount = Math.round(V.num(b.amount, 'Loan amount', { required: true, min: 1, max: 99999999 })!)
    const instalment = Math.round(V.num(b.instalment, 'Taken each month', { required: true, min: 1 })!)
    if (instalment > amount) fail('The monthly amount cannot be more than the loan.')
    const startMonth = await this.openMonth(b.startMonth, 'First month taken')
    const data = { userId: user.id, date: dateOnly(date), amount, instalment, startMonth, note: V.str(b.note, 'Note', { max: 300 }) ?? null, createdById: actor.id }
    if (V.bool(b.inBooks)) return this.prisma.payrollLoan.create({ data })
    const paymentAccountId = await this.bank(b.paymentAccountId)
    await this.acc.vouchersStore(actor.id, {
      formType: 'expense', date, currency: 'PKR', paymentAccountId, paymentMethod: V.str(b.paymentMethod, 'Payment method') ?? null, referenceNumber: b.reference,
      memo: `Loan to ${user.displayName}`, lines: [{ accountId: await this.loanAccount(), amount, description: `Loan to ${user.displayName}` }],
    }, { after: async (tx, v) => { await tx.payrollLoan.create({ data: { ...data, voucherId: v.id } }) } })
    return { ok: true }
  }

  private async loan(id: string) {
    const l = (await loanBook(this.prisma, { id }))[0]
    if (!l) throw new NotFoundException('Loan not found.')
    return l
  }

  /** The plan can change at any time for months not sent yet; what was given and taken back cannot. */
  async updateLoan(id: string, b: Record<string, any>) {
    const l = await this.loan(id)
    const instalment = Math.round(V.num(b.instalment, 'Taken each month', { required: true, min: 1 })!)
    if (instalment > l.amount) fail('The monthly amount cannot be more than the loan.')
    const startMonth = b.startMonth && b.startMonth !== l.startMonth ? await this.openMonth(b.startMonth, 'First month taken') : l.startMonth
    if (startMonth !== l.startMonth && l.months.length) fail('Some of this loan has been taken back already, so its first month stays. Skip months instead.')
    const skip = Array.isArray(b.skipMonths) ? [...new Set((b.skipMonths as unknown[]).map(String))].filter(m => MONTH_RE.test(m)).sort() : l.skipMonths
    for (const m of [...skip.filter(m => !l.skipMonths.includes(m)), ...l.skipMonths.filter(m => !skip.includes(m))]) await this.openMonth(m, 'Skipped month')
    await this.prisma.payrollLoan.update({ where: { id }, data: { instalment, startMonth, skipMonths: skip, note: V.str(b.note, 'Note', { max: 300 }) ?? null } })
    return { ok: true }
  }

  /** Money paid back outside payroll, in cash or to the bank. */
  async repay(actor: Actor, id: string, b: Record<string, any>) {
    const l = await this.loan(id)
    const name = (await this.staff([l.userId])).get(l.userId)?.displayName ?? 'employee'
    const date = V.date(b.date, 'Date', { required: true })!
    if (date > todayIn(PKT_TZ)) fail('The date cannot be in the future.')
    const amount = r2(V.num(b.amount, 'Amount', { required: true, min: 1 })!)
    const add = async (tx: Tx, voucherId: string | null) => {
      await tx.$queryRaw`SELECT id FROM payroll_loans WHERE id = ${id} FOR UPDATE`   // two at once cannot pay back more than is left
      const left = (await loanBook(tx, { id }))[0].balance
      if (amount > left) fail(`${rs(left)} is left on this loan.`)
      await tx.payrollLoanRepayment.create({ data: { loanId: id, date: dateOnly(date), amount, note: V.str(b.note, 'Note', { max: 300 }) ?? null, voucherId, createdById: actor.id } })
    }
    if (V.bool(b.inBooks)) await this.prisma.$transaction(tx => add(tx, null))
    else await this.acc.vouchersStore(actor.id, {
      formType: 'sales_receipt', date, currency: 'PKR', paymentAccountId: await this.bank(b.paymentAccountId), memo: `Loan paid back by ${name}`, referenceNumber: b.reference,
      lines: [{ accountId: await this.loanAccount(), amount, description: `Loan paid back by ${name}` }],
    }, { after: (tx, v) => add(tx, v.id) })
    return { ok: true }
  }

  async deleteRepayment(id: string) {
    const r = await this.prisma.payrollLoanRepayment.findUnique({ where: { id } })
    if (!r) throw new NotFoundException('Payment not found.')
    if (r.settlementId) fail('This came from a final settlement. Undo the settlement instead.')
    await this.prisma.$transaction(async tx => {
      await tx.payrollLoanRepayment.delete({ where: { id } })
      if (r.voucherId) await this.acc.vouchersDeleteIn(tx, [r.voucherId])
    })
    return { ok: true }
  }

  /** Only a loan nothing has come back on: with payroll or money against it, it is part of the record. */
  async deleteLoan(id: string) {
    const l = await this.loan(id)
    if (l.months.length || l.repayments.length) fail('Some of this loan has been taken back, so it cannot be deleted.')
    await this.prisma.$transaction(async tx => {
      await tx.payrollLoan.delete({ where: { id } })
      if (l.voucherId) await this.acc.vouchersDeleteIn(tx, [l.voucherId])
    })
    return { ok: true }
  }

  // ── Final settlement ───────────────────────────────────────────────────────

  private monthOf(day: string, startDay: number) {
    const m = day.slice(0, 7)
    return periodOf(m, startDay).to >= day ? m : addMonths(`${m}-01`, 1).slice(0, 7)
  }

  /** Works out what someone leaving is owed, from their records and what was typed. Saves nothing. */
  async work(b: Record<string, any>) {
    const S = await this.payroll.settings()
    if (!S.statutory!.settlement.on) fail('Final settlements are switched off. Turn them on in Settings, Statutory.')
    const user = await this.prisma.user.findUnique({ where: { id: V.str(b.userId, 'Employee', { required: true })! }, select: STAFF })
    if (!user) fail('Pick an employee.')
    const lastDay = V.date(b.lastDay, 'Last day', { required: true })!
    const joined = fmtDateOnly(user.dateOfJoining) ?? null
    if (joined && lastDay < joined) fail(`${user.displayName} joined on ${joined}, after that last day.`)
    const month = this.monthOf(lastDay, S.cycleStartDay)
    const run = await this.prisma.payrollRun.findUnique({ where: { month }, select: { status: true } })
    const salaryIn = !run || run.status === 'draft'   // sent already: that month's payroll pays it
    const basic = Number(user.basicSalary ?? 0)
    const amt = (v: unknown, label: string) => { const n = V.num(v, label, { min: 0, max: 99999999 }); return n == null ? null : Math.round(n) }

    const leaveDays = V.num(b.leaveDays, 'Leave days paid out', { min: 0, max: 365 }) ?? 0
    const leaveRate = amt(b.leaveRate, 'Rate for a day') ?? Math.round(basic / 30)
    const leavePay = Math.round(leaveDays * leaveRate)
    const others = (Array.isArray(b.others) ? b.others as any[] : []).slice(0, 20).map((o, i) => ({
      name: V.str(o?.name, `Line ${i + 1} name`, { required: true, max: 60 })!, kind: V.oneOf(o?.kind, `Line ${i + 1} type`, ['earning', 'deduction'], { required: true })!,
      amount: Math.round(V.num(o?.amount, `Line ${i + 1} amount`, { required: true, min: 1, max: 99999999 })!),
    }))

    // The last salary, up to the last day, taxed together with the leave paid out
    let last: { line: any; columns: any; settings: any } | null = null
    if (salaryIn) {
      last = await this.payroll.lastMonth(month, user.id, lastDay, leavePay)
      if (last && leavePay) last.line.extraTaxable = leavePay   // the tax reports and certificate count it from here
    }
    else if (S.statutory!.tax.on && leavePay && !S.statutory!.exempt.tax?.includes(user.id)) last = await this.taxOnly(user, month, lastDay, leavePay, S)

    const [lines, loans] = await Promise.all([paidLines(this.prisma, { userIds: [user.id] }), loanBook(this.prisma, { userId: user.id })])
    const all = [...lines.map(l => l.line), ...(salaryIn && last ? [last.line] : [])]
    const total = (get: (l: any) => number | undefined) => r2(all.reduce((t, l) => t + (get(l) ?? 0), 0))
    const pfOwn = total(l => l.items.payroll_item_pf), pfCompany = total(l => l.employer?.payroll_item_pf_employer), provided = total(l => l.employer?.payroll_item_gratuity)
    const g = S.statutory!.gratuity.on && !S.statutory!.exempt.gratuity?.includes(user.id) ? gratuityFor(basic, joined, lastDay, S.statutory!.gratuity) : { years: 0, amount: 0 }
    const gratuity = amt(b.gratuity, 'Gratuity') ?? g.amount
    const pf = amt(b.pf, 'Provident fund') ?? Math.round(pfOwn + pfCompany)
    const salaryNet = last?.line.net ?? 0
    const extra = others.filter(o => o.kind === 'earning').reduce((t, o) => t + o.amount, 0), less = others.filter(o => o.kind === 'deduction').reduce((t, o) => t + o.amount, 0)
    const owed = salaryNet + leavePay + gratuity + pf + extra - less
    if (owed < 0) fail(`The deductions are ${rs(-owed)} more than what is owed.`)
    let room = owed
    const recover = loans.filter(l => l.balance > 0).map(l => { const amount = r2(Math.min(l.balance, room)); room = r2(room - amount); return { id: l.id, balance: l.balance, amount } })
    const loanBalance = r2(loans.reduce((t, l) => t + Math.max(l.balance, 0), 0))
    const notes: string[] = []
    const earlier = await this.prisma.payrollRun.findMany({ where: { month: { lt: month }, status: 'draft' }, orderBy: { month: 'asc' }, select: { month: true } })
    if (earlier.length) notes.push(`${earlier.map(e => monthLabel(e.month)).join(', ')} payroll is not sent yet. It pays its own salary while the account is active.`)
    if (!salaryIn) notes.push(`${monthLabel(month)} payroll has been sent, so its salary is paid there and is not in this settlement.`)
    if (loanBalance > r2(owed - room)) notes.push(`${rs(r2(loanBalance - (owed - room)))} of the loan is not covered and stays owed.`)
    if (S.statutory!.gratuity.on && !joined && amt(b.gratuity, 'Gratuity') === null) notes.push('No joining date on the profile, so gratuity cannot be worked out. Type it if it is due.')
    return {
      person: { userId: user.id, name: user.displayName, userCode: user.userCode, department: user.department, role: user.role, designation: user.managerType ?? user.agentType ?? ROLE_LABEL[user.role], joined, basic },
      inputs: { userId: user.id, lastDay, leaveDays, leaveRate, gratuity: amt(b.gratuity, 'Gratuity'), pf: amt(b.pf, 'Provident fund'), others, date: V.date(b.date, 'Entry date') ?? lastDay },
      month, label: monthLabel(month), salaryIn, ...(last ?? { line: null, columns: [], settings: null }),
      leaveDays, leaveRate, leavePay, gratuity, gratuityRule: g, provided, pf, pfOwn, pfCompany, others, recover, loanBalance, loanTaken: r2(owed - room), net: room, notes,
    }
  }

  /** The month's salary was paid already, so only the tax on the leave paid out is left to take. */
  private async taxOnly(user: { id: string; dateOfJoining: Date | null }, month: string, lastDay: string, leavePay: number, S: PayrollSettings) {
    const t = await taxSoFar(this.prisma, month, [{ id: user.id, joined: fmtDateOnly(user.dateOfJoining) ?? null, left: lastDay }], S.statutory!.tax)
    const so = t.so.get(user.id)!
    for (const l of await paidLines(this.prisma, { from: month, to: month, userIds: [user.id] })) { const x = taxOf(l); so.taxable += x.taxable; so.tax += x.tax }
    const tax = monthTax({ slabs: t.slabs, taxable: leavePay, regular: 0, so: { ...so, before: 0, after: 0 } })
    const item = await this.prisma.payrollItem.findUnique({ where: { id: 'payroll_item_income_tax' } })
    return {
      line: { gross: 0, lateDock: 0, items: { payroll_item_income_tax: tax }, extraTaxable: leavePay, deductions: tax, net: -tax, excluded: false, held: false },
      columns: [{ id: 'payroll_item_income_tax', name: item?.name ?? 'Income Tax', kind: 'deduction', accountId: item?.accountId ?? null }],
      settings: { period: periodOf(month, S.cycleStartDay) },
    }
  }

  /** The settlement's journal: the last salary as payroll posts it, then what is paid on leaving; the net is owed on Salaries Payable. */
  private async journal(w: Awaited<ReturnType<PayrollStatutoryService['work']>>) {
    const salary = await this.payroll.journalAccounts()
    const own = (w.person.department ? w.person.department === 'Management' : w.person.role !== Role.AGENT) ? salary.staff : salary.agent
    const items = await this.prisma.payrollItem.findMany({ where: { id: { in: IDS } } })
    const of = async (id: StatutoryId, side: 'payable' | 'expense') => items.find(i => i.id === id)?.[side === 'payable' ? 'accountId' : 'expenseAccountId'] ?? (await this.acc.systemAccount(POSTS[id][side]!)).id
    const lines: { accountId: string; debit: number; credit: number; description: string }[] = []
    const add = (accountId: string, v: number, description: string) => { const a = r2(v); if (a) lines.push({ accountId, debit: a > 0 ? a : 0, credit: a < 0 ? -a : 0, description }) }
    const who = w.person.name
    if (w.line) {
      const line = { ...w.line, department: w.line.department ?? w.person.department, role: w.line.role ?? w.person.role }
      const j = await this.payroll.salaryJournal({ month: w.month, columns: w.columns as any, settings: { ...w.settings, journalLines: undefined, journalAccounts: undefined } as any, lines: [{ data: line as any }] })
      for (const l of j.lines) if (l.accountId !== salary.payable) add(l.accountId, l.debit - l.credit, `${l.description}, ${who}`)
      // An item of its own on Salaries Payable stays; only the pay itself moves to the settlement's one payable line
      const onPayable = j.lines.filter(l => l.accountId === salary.payable).reduce((t, l) => t + l.debit - l.credit, 0) + w.line.net
      add(salary.payable, onPayable, `${w.label}, ${who}`)
    }
    add(own, w.leavePay, `Leave paid out, ${who}`)
    if (w.gratuity || w.provided) {
      // What was set aside each month is used up; the rest is this month's cost (or comes back when less is due)
      add(await of('payroll_item_gratuity', 'payable'), w.provided, `Gratuity set aside, ${who}`)
      add(await of('payroll_item_gratuity', 'expense'), w.gratuity - w.provided, `Gratuity, ${who}`)
    }
    if (w.pf) add(await of('payroll_item_pf', 'payable'), w.pf, `Provident fund, ${who}`)
    for (const o of w.others) add(own, o.kind === 'earning' ? o.amount : -o.amount, `${o.name}, ${who}`)
    if (w.loanTaken) add(await of('payroll_item_loan', 'payable'), -w.loanTaken, `Loan taken back, ${who}`)
    add(salary.payable, -w.net, `Final settlement, ${who}`)
    return lines
  }

  async preview(b: Record<string, any>) {
    const w = await this.work(b), lines = await this.journal(w)
    const accounts = await this.prisma.account.findMany({ where: { id: { in: lines.map(l => l.accountId) } }, select: { id: true, accountCode: true, accountName: true } })
    return { ...w, journal: lines.map(l => { const a = accounts.find(x => x.id === l.accountId); return { ...l, accountCode: a?.accountCode ?? '', accountName: a?.accountName ?? '' } }) }
  }

  async settlements() {
    const rows = await this.prisma.payrollSettlement.findMany({ orderBy: [{ lastDay: 'desc' }, { createdAt: 'desc' }] })
    const [people, numbers] = await Promise.all([this.staff(rows.flatMap(r => [r.userId, r.createdById, ...(r.approvedById ? [r.approvedById] : [])])), this.vouchers(rows.flatMap(r => [r.voucherId, r.paymentVoucherId]))])
    return rows.map(r => ({
      id: r.id, userId: r.userId, email: people.get(r.userId)?.email ?? null, name: people.get(r.userId)?.displayName ?? 'Unknown', userCode: people.get(r.userId)?.userCode ?? '', lastDay: fmtDateOnly(r.lastDay), month: r.month, label: monthLabel(r.month),
      status: r.paymentVoucherId ? 'paid' : r.status, net: Number(r.net), inputs: r.inputs, data: r.data, createdBy: people.get(r.createdById)?.displayName ?? null, approvedBy: people.get(r.approvedById ?? '')?.displayName ?? null, approvedAt: r.approvedAt,
      voucherId: r.voucherId, voucherNumber: numbers.get(r.voucherId ?? '') ?? null, paymentVoucherId: r.paymentVoucherId, paymentNumber: numbers.get(r.paymentVoucherId ?? '') ?? null,
    }))
  }

  private async settlement(id: string) {
    const s = await this.prisma.payrollSettlement.findUnique({ where: { id } })
    if (!s) throw new NotFoundException('Settlement not found.')
    return s
  }

  async saveSettlement(actor: Actor, b: Record<string, any>, id?: string) {
    const cur = id ? await this.settlement(id) : null
    if (cur && cur.status !== 'draft') fail('This settlement is approved. Undo its approval to change it.')
    const w = await this.work(b)
    if (await this.prisma.payrollSettlement.count({ where: { userId: w.person.userId, status: 'draft', ...(id ? { id: { not: id } } : {}) } })) fail(`${w.person.name} already has a settlement waiting. Open that one.`)
    const before = await this.prisma.payrollSettlement.findFirst({ where: { userId: w.person.userId, status: 'approved' }, orderBy: { lastDay: 'desc' } })
    if (before && !(w.person.joined && w.person.joined > fmtDateOnly(before.lastDay)!)) fail(`${w.person.name} has been settled already.`)
    const data = { userId: w.person.userId, lastDay: dateOnly(w.inputs.lastDay), month: w.month, inputs: w.inputs as any, data: w as any, net: w.net }
    const saved = cur ? await this.prisma.payrollSettlement.update({ where: { id: cur.id }, data }) : await this.prisma.payrollSettlement.create({ data: { ...data, createdById: actor.id } })
    return { id: saved.id }
  }

  async deleteSettlement(id: string) {
    const gone = await this.prisma.payrollSettlement.deleteMany({ where: { id, status: 'draft' } })
    if (!gone.count) fail('Only a settlement not approved yet can be deleted.')
    return { ok: true }
  }

  /** A director or admin approves: its journal posts, the loans are taken back, and payroll leaves the person off from then on. */
  async approveSettlement(actor: Actor, id: string) {
    if (!canApprove(actor)) throw new ForbiddenException('Only a director or admin can approve a settlement.')
    const s = await this.settlement(id)
    if (s.status !== 'draft') fail('This settlement is approved already.')
    const w = await this.work(s.inputs as any)
    const old = s.data as any
    if (w.net !== Number(s.net) || w.salaryIn !== old.salaryIn || w.loanTaken !== old.loanTaken) fail('The figures changed since this was prepared. Open it, check them and save it again.')
    const lines = await this.journal(w)
    const take = async (tx: Tx, voucherId: string | null) => {
      const done = await tx.payrollSettlement.updateMany({ where: { id, status: 'draft' }, data: { status: 'approved', approvedById: actor.id, approvedAt: new Date(), voucherId, data: w as any } })
      if (!done.count) fail('This settlement is approved already.')
      for (const l of w.recover.filter(l => l.amount > 0)) await tx.payrollLoanRepayment.create({ data: { loanId: l.id, date: s.lastDay, amount: l.amount, note: 'Final settlement', settlementId: id, createdById: actor.id } })
    }
    if (!lines.length) fail('There is nothing to settle.')
    await this.acc.vouchersStore(actor.id, { formType: 'journal', date: w.inputs.date, currency: 'PKR', memo: `Final settlement of ${w.person.name}`, referenceNumber: `SETTLEMENT-${w.inputs.lastDay}`, lines }, { after: (tx, v) => take(tx, v.id) })
    return { ok: true }
  }

  async undoSettlement(actor: Actor, id: string) {
    if (!canApprove(actor)) throw new ForbiddenException('Only a director or admin can undo a settlement.')
    const s = await this.settlement(id)
    if (s.status !== 'approved') fail('Only an approved settlement can be undone.')
    if (s.paymentVoucherId) fail('It has been paid. Undo the payment first.')
    if ((s.data as any).salaryIn) {
      const run = await this.prisma.payrollRun.findUnique({ where: { month: s.month }, select: { status: true } })
      if (run && run.status !== 'draft') fail(`${monthLabel(s.month)} payroll was sent without this salary. Send that payroll back first.`)
    }
    await this.prisma.$transaction(async tx => {
      const undone = await tx.payrollSettlement.updateMany({ where: { id, status: 'approved', paymentVoucherId: null }, data: { status: 'draft', approvedById: null, approvedAt: null, voucherId: null } })
      if (!undone.count) fail('It changed just now. Open it again.')
      await tx.payrollLoanRepayment.deleteMany({ where: { settlementId: id } })
      if (s.voucherId) await this.acc.vouchersDeleteIn(tx, [s.voucherId])
    })
    return { ok: true }
  }

  async paySettlement(actor: Actor, id: string, b: Record<string, any>) {
    const s = await this.settlement(id)
    if (s.status !== 'approved') fail('Approve the settlement before paying it.')
    if (s.paymentVoucherId) fail('It has been paid already.')
    if (!(Number(s.net) > 0)) fail('There is nothing to pay.')
    const date = V.date(b.date, 'Date', { required: true })!
    if (date > todayIn(PKT_TZ)) fail('The date cannot be in the future.')
    const name = (s.data as any).person.name as string
    const v = await this.acc.vouchersStore(actor.id, {
      formType: 'expense', date, currency: 'PKR', paymentAccountId: await this.bank(b.paymentAccountId), paymentMethod: V.str(b.paymentMethod, 'Payment method') ?? null, referenceNumber: b.reference,
      memo: `Final settlement paid to ${name}`, lines: [{ accountId: (await this.payroll.payableAccount()).id, amount: Number(s.net), description: `Final settlement, ${name}` }],
    }, { after: async (tx, made) => {
      const done = await tx.payrollSettlement.updateMany({ where: { id, status: 'approved', paymentVoucherId: null }, data: { paymentVoucherId: made.id } })
      if (!done.count) fail('It has been paid already.')
    } })
    return { voucherNumber: v.voucherNumber }
  }

  async undoSettlementPayment(id: string) {
    const s = await this.settlement(id)
    if (!s.paymentVoucherId) fail('It has not been paid.')
    await this.prisma.$transaction(async tx => {
      await tx.payrollSettlement.update({ where: { id }, data: { paymentVoucherId: null } })
      await this.acc.vouchersDeleteIn(tx, [s.paymentVoucherId!])
    })
    return { ok: true }
  }
}

export type { StatutoryPart }
