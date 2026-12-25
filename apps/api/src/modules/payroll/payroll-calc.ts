// Payroll arithmetic, kept free of the database so it can be checked on its own (test/payroll-calc.check.mjs).
// Follows the Excel payroll it replaces: Basic for month = Basic x paid days / working days,
// Gross = that + punctuality + allowances + earning columns, Payable = Gross - deductions, rounded.
import { addDays, addMonths, monthEnd, parseYmd, ymd } from '../../common/utils/time'

export const SLAB_TYPES = ['per_minute', 'per_minute_salary', 'fixed', 'day_fraction'] as const
export type SlabType = (typeof SLAB_TYPES)[number]
/** A late-coming rule for a range of minutes late: from..to inclusive, to null = no upper end. */
export interface LateSlab { from: number; to: number | null; type: SlabType; value: number }

/** Sheet columns that are not fines or bonuses but can still be switched on or off (or removed) in Settings.
 *  Off for an amount means it is not paid or cut; off for a detail means it is not shown. */
export const BUILTIN_COLUMNS = ['travelling', 'other', 'lateDock', 'paid', 'balance', 'bank', 'accountTitle', 'accountNo'] as const
export type BuiltinColumn = (typeof BUILTIN_COLUMNS)[number]
export type ColumnState = 'on' | 'off' | 'removed'
/** Information columns: shown on the sheet, no money involved. The key is stored as the item's method. */
export const INFO_SOURCES: Record<string, string> = {
  sales_submitted: 'Sales submitted',
  sales_pending: 'Sales waiting for manager',
  sales_manager_approved: 'Sales passed by manager',
  sales_final_approved: 'Sales final approved',
  sales_rejected: 'Sales rejected',
  // Pay facts (user, 2026-12-14)
  paid: 'Paid so far',
  balance: 'Balance still to pay',
  per_day: 'Per day salary',
  total_package: 'Total package',
  // Bank, from the profile
  bank: 'Bank',
  account_title: 'Account title',
  account_no: 'Account number',
  iban: 'IBAN',
  // The person, from the profile
  joining_date: 'Date of joining',
  leaving_date: 'Date of leaving',
  cnic: 'CNIC',
  father_name: 'Father name',
  phone: 'Phone',
}
/** Information columns filled when the sheet is shaped (payments, today's bank details), not when it is worked out. */
export const SHAPE_INFO = ['paid', 'balance', 'bank', 'account_title', 'account_no', 'iban']

/** Built-in salary columns. Each can be set up like any salary column (user, 2026-12-14): how it is worked out,
 *  who it applies to and, for a deduction, its own account. 'source' = the profile amount or the late coming rules. */
export const BUILTIN_SALARY = ['travelling', 'other', 'lateDock'] as const
export type BuiltinSalary = (typeof BUILTIN_SALARY)[number]
export const BUILTIN_METHODS: Record<BuiltinSalary, readonly string[]> = {
  travelling: ['source', 'manual', 'fixed', 'percent_basic'],
  other: ['source', 'manual', 'fixed', 'percent_basic'],
  lateDock: ['source', 'manual'],
}
export interface BuiltinRule { method: string; amount: number | null; roles: string[]; departments: string[]; accountId: string | null }

/** Entry types that add to a built-in salary column instead of being a column of their own. */
export const BUILTIN_ENTRY_ITEMS: Record<string, 'travelling' | 'other' | 'lateDock'> = {
  payroll_item_travelling: 'travelling', payroll_item_other: 'other', payroll_item_late: 'lateDock',
}

/** Arrears and Bonus are core: always on the sheet, so Settings does not list them. */
export const CORE_ITEMS = ['payroll_item_arrears', 'payroll_item_bonus']

// ── Statutory items (Phase 7): all switched off until turned on in Payroll Settings, Statutory ──

/** Each switch in Settings, Statutory, and the columns it puts on the payroll. employer = a cost on top of pay. */
export const STATUTORY = {
  payroll_item_income_tax:   { part: 'tax',      name: 'Income Tax',                kind: 'deduction', method: 'tax_slab' },
  payroll_item_eobi:         { part: 'eobi',     name: 'EOBI',                      kind: 'deduction', method: 'eobi' },
  payroll_item_pf:           { part: 'pf',       name: 'Provident Fund',            kind: 'deduction', method: 'pf' },
  payroll_item_loan:         { part: 'loans',    name: 'Loan Recovery',             kind: 'deduction', method: 'loan' },
  payroll_item_eobi_employer: { part: 'eobi',    name: 'EOBI by Employer',          kind: 'employer',  method: 'eobi' },
  payroll_item_pessi:        { part: 'pessi',    name: 'Social Security (PESSI)',   kind: 'employer',  method: 'pessi' },
  payroll_item_pf_employer:  { part: 'pf',       name: 'Provident Fund by Employer', kind: 'employer', method: 'pf' },
  payroll_item_gratuity:     { part: 'gratuity', name: 'Gratuity',                  kind: 'employer',  method: 'gratuity' },
} as const
export type StatutoryId = keyof typeof STATUTORY
export type StatutoryPart = 'tax' | 'eobi' | 'pessi' | 'pf' | 'gratuity' | 'loans'
export const STATUTORY_PARTS: StatutoryPart[] = ['tax', 'eobi', 'pessi', 'pf', 'gratuity', 'loans']
export const isStatutory = (id: string): id is StatutoryId => id in STATUTORY

/** The part of a year's income above `over` (up to the next slab) is taxed at `rate` percent. */
export interface TaxSlab { over: number; rate: number }
export interface StatutorySettings {
  tax: {
    on: boolean
    years: Record<string, TaxSlab[]>                                              // by tax year: 2027 = July 2026 to June 2027
    opening: Record<string, Record<string, { taxable: number; tax: number }>>     // year, person: paid before payroll ran here, or by an earlier employer
  }
  eobi: { on: boolean; wage: number; employee: number; employer: number }         // percents of the minimum wage, whatever the salary
  pessi: { on: boolean; ceiling: number; rate: number }                           // only for monthly pay up to the ceiling
  pf: { on: boolean; employee: number; employer: number }                         // percents of basic for the month
  gratuity: { on: boolean; days: number; minYears: number }                       // days of basic for each year of service
  loans: { on: boolean }
  settlement: { on: boolean }
  exempt: Partial<Record<StatutoryPart, string[]>>                                // people an item does not apply to
}
/** Figures as published for July 2026: salaried slabs of the Finance Act 2026 (no surcharge), Punjab minimum wage 40,000. */
export const DEFAULT_STATUTORY: StatutorySettings = {
  tax: { on: false, opening: {}, years: { 2027: [
    { over: 0, rate: 0 }, { over: 600000, rate: 1 }, { over: 1200000, rate: 11 }, { over: 2200000, rate: 20 },
    { over: 3200000, rate: 25 }, { over: 4100000, rate: 29 }, { over: 5600000, rate: 32 }, { over: 7000000, rate: 35 },
  ] } },
  eobi: { on: false, wage: 40000, employee: 1, employer: 5 },
  pessi: { on: false, ceiling: 40000, rate: 6 },
  pf: { on: false, employee: 8.33, employer: 8.33 },
  gratuity: { on: false, days: 30, minYears: 1 },
  loans: { on: false },
  settlement: { on: false },
  exempt: {},
}

/** The tax year a payroll month falls in, named after the year it ends: July 2026 to June 2027 is 2027. */
export const taxYearOf = (month: string) => Number(month.slice(0, 4)) + (Number(month.slice(5)) >= 7 ? 1 : 0)
export const taxYearMonths = (year: number) => Array.from({ length: 12 }, (_, i) => (i < 6 ? `${year - 1}-${String(i + 7).padStart(2, '0')}` : `${year}-${String(i - 5).padStart(2, '0')}`))
/** A year's own slabs, or the latest earlier year's until its own are entered (own = false). */
export function slabsFor(tax: StatutorySettings['tax'], year: number): { slabs: TaxSlab[]; own: boolean } {
  const key = Object.keys(tax.years).map(Number).filter(y => y <= year).sort((a, b) => b - a)[0]
  return { slabs: key ? tax.years[key] : [], own: key === year }
}
export const annualTax = (income: number, slabs: TaxSlab[]) =>
  slabs.reduce((t, s, i) => t + Math.max(0, Math.min(income, slabs[i + 1]?.over ?? Infinity) - s.over) * s.rate / 100, 0)

/** The tax year around one payroll month: what was already paid and taken, and the months still to come. */
export interface TaxSoFar { taxable: number; tax: number; before: number; after: number }
/**
 * A month's income tax (section 149): the year's tax on what was paid so far, this month, and full pay for the months
 * still to come, less the tax already taken, spread over the months left. June therefore settles the year exactly.
 * before = earlier months not sent yet; they are expected to be paid too.
 */
export function monthTax(a: { slabs: TaxSlab[]; taxable: number; regular: number; so: TaxSoFar }) {
  const rest = a.so.before + a.so.after
  const year = a.so.taxable + a.taxable + a.regular * rest
  return Math.max(0, Math.round((annualTax(year, a.slabs) - a.so.tax) / (rest + 1)))
}

/**
 * What counts as salary for tax: gross less what was taken off for good (late coming, fines and docks with no account
 * of their own). Money kept for someone, such as tax, provident fund or a loan, was still earned.
 */
export function taxableOf(l: { gross: number; lateDock: number; items: Record<string, number> }, columns: { id: string; kind: string; accountId?: string | null }[], lateDockAccount?: string | null) {
  const lost = columns.filter(c => c.kind === 'deduction' && !c.accountId).reduce((t, c) => t + (l.items[c.id] ?? 0), 0)
  return Math.max(0, l.gross - (lateDockAccount ? 0 : l.lateDock) - lost)
}

/** Gratuity for years of service: a last part over six months counts as a full year. */
export function gratuityFor(basic: number, joined: string | null, left: string, g: StatutorySettings['gratuity']) {
  if (!joined || joined > left) return { years: 0, amount: 0 }
  const a = parseYmd(joined), b = parseYmd(addDays(left, 1))   // the last day was worked too
  const months = (b.y - a.y) * 12 + (b.m - a.m) - (b.d < a.d ? 1 : 0)
  if (months < g.minYears * 12) return { years: Math.floor(months / 12), amount: 0 }
  const years = Math.floor(months / 12) + (months % 12 > 6 || (months % 12 === 6 && b.d !== a.d) ? 1 : 0)
  return { years, amount: rs(basic * g.days / 30 * years) }
}

/** What each month should take off a loan; the last instalment is what is left. */
export function loanDue(a: { amount: number; instalment: number; startMonth: string; skipMonths: string[]; returned: number }, month: string, unsent: string[]) {
  if (month < a.startMonth || a.skipMonths.includes(month)) return 0
  const planned = unsent.filter(m => m >= a.startMonth && m < month && !a.skipMonths.includes(m)).length * a.instalment
  return Math.max(0, Math.min(a.instalment, a.amount - a.returned - planned))
}

export interface PayrollSettings {
  cycleStartDay: number            // 1 = calendar month; 10 = 10th of last month to 9th of this one
  paidLeavesPerMonth: number       // approved leave days paid for everyone each month
  quotaCoversAbsents: boolean      // unused paid leaves also cover unapproved absents
  punctuality: {
    maxAbsents: number             // missed days allowed before it is lost
    maxLateDays: number | null     // late days allowed before it is lost; null = lates never cost it
    leaveKeepsIt: boolean          // paid leave days do not count as missed days
    halfDayKeepsIt: boolean        // half days do not count as missed days (else each counts as half a day)
  }
  late: {
    spareMinutes: number           // minutes late that are always forgiven
    shiftHours: number             // for the per-minute-of-salary rate
    slabs: LateSlab[]
    every: number                  // every N late days ...
    everyDays: number              // ... cut this many days of basic (0 = off)
    freeDays?: number              // the first late days each month cost nothing (0 = off)
  }
  columns: Record<BuiltinColumn, ColumnState>
  labels: Partial<Record<BuiltinColumn, string>>   // built-in columns renamed in Settings (user, 2026-12-14)
  rules?: Partial<Record<BuiltinSalary, BuiltinRule>>   // none = from the source, for everyone
  notOnPayroll: string[]          // people whose salary does not apply (e.g. owners): left off the sheet
  payableAccountId?: string | null // the GL payroll is linked to (Payments page, user 2026-12-14); none = "Salaries Payable"
  agentExpenseAccountId?: string | null // salary journal expense accounts, picked in Settings (user, 2026-12-18); none = by name
  staffExpenseAccountId?: string | null   // agent = Non management salaries, staff = Management salaries (the profile's department)
  journalSides?: Record<string, 'debit' | 'credit'>   // a column's side on the salary journal when not the usual one, by item id or built-in key
  statutory?: StatutorySettings   // Phase 7; none = all off
  coreManagement?: string[]       // employee codes whose pay the net payable is also shown without (user, 2026-12-25: picked in Settings)
  slipNote?: string               // the line under a pay slip
}

export const DEFAULT_SETTINGS: PayrollSettings = {
  cycleStartDay: 1,
  paidLeavesPerMonth: 0,
  quotaCoversAbsents: false,
  punctuality: { maxAbsents: 0, maxLateDays: null, leaveKeepsIt: false, halfDayKeepsIt: true },   // a half day keeps punctuality (user, 2026-12-17)
  late: { spareMinutes: 15, shiftHours: 8, slabs: [], every: 0, everyDays: 1, freeDays: 0 },
  // Travelling and other allowance start switched off (user, 2026-12-12)
  notOnPayroll: [],
  columns: { travelling: 'off', other: 'off', lateDock: 'on', paid: 'on', balance: 'on', bank: 'on', accountTitle: 'on', accountNo: 'on' },
  labels: {},
  coreManagement: ['M0001', 'M0003', 'M0004', 'M0007'],
  slipNote: 'This is a system generated payslip.',
}

/** Whether a built-in column counts, for settings saved before the column existed too. */
export const columnOn = (S: PayrollSettings, k: BuiltinColumn) => (S.columns?.[k] ?? DEFAULT_SETTINGS.columns[k]) === 'on'

const r2 = (n: number) => Math.round(n * 100) / 100
// Every amount on the sheet is whole rupees, so gross minus deductions always equals net (user, 2026-12-14)
const rs = (n: number) => Math.round(n)

/** The dates a payroll month covers. It is named after the month it ends in. */
export function periodOf(month: string, startDay: number): { from: string; to: string } {
  const first = `${month}-01`
  if (startDay <= 1) return { from: first, to: monthEnd(first) }
  const prev = parseYmd(addMonths(first, -1)), cur = parseYmd(first)
  return { from: ymd(prev.y, prev.m, startDay), to: ymd(cur.y, cur.m, startDay - 1) }
}

/** Deduction for one late day, by the first slab that covers the minutes. */
export function lateDock(minutes: number, perDay: number, late: PayrollSettings['late']): number {
  if (minutes <= late.spareMinutes) return 0
  const slab = late.slabs.find(s => minutes >= s.from && (s.to == null || minutes <= s.to))
  if (!slab) return 0
  const counted = minutes - late.spareMinutes   // the spare minutes are never charged
  switch (slab.type) {
    case 'per_minute':        return r2(counted * slab.value)
    case 'per_minute_salary': return r2(counted * (perDay / (Math.max(late.shiftHours, 1) * 60)) * (slab.value || 1))
    case 'fixed':             return r2(slab.value)
    case 'day_fraction':      return r2(perDay * slab.value)
  }
}

export interface ItemIn { id: string; kind: 'earning' | 'deduction' | 'employer'; method: string; amount: number; roles: string[]; departments: string[]; accountId?: string | null }
export interface StaffIn {
  id: string; role: string; department: string | null
  basic: number; punctuality: number | null; travelling: number; other: number
  attendance: boolean               // false = no attendance kept: every working day is paid, but the unpaid days set for the month
  joined: string | null; left: string | null
}
/** One day's attendance; minutes = minutes after the official login time. */
export interface DayIn { status: string; minutes: number | null; half?: boolean }

export interface Line {
  userId: string
  workingDays: number; present: number; upcoming: number; leave: number; paidLeave: number
  absent: number; coveredAbsent: number; notEmployed: number; paidDays: number
  halfDays: number; sparedHalfDays: number   // half days, and those forgiven for this month (not cut)
  lateDays: number; lateMinutes: number; lateList: { date: string; minutes: number; dock: number }[]
  basic: number; perDay: number; basicForMonth: number
  punctuality: number; travelling: number; other: number
  items: Record<string, number>
  lateDock: number; gross: number; deductions: number; net: number
  extraPaidLeaves: number; excluded: boolean; held: boolean; salaryMissing: boolean
  unpaidDays?: number                        // only for staff with no attendance: the days set as unpaid
  employer?: Record<string, number>          // paid on top by the company, by item: EOBI, PESSI, provident fund, gratuity
  loans?: { id: string; amount: number }[]   // what this month took off each loan
}

export const applies = (it: Pick<ItemIn, 'roles' | 'departments'>, s: Pick<StaffIn, 'role' | 'department'>) =>
  (!it.roles.length || it.roles.includes(s.role)) && (!it.departments.length || (!!s.department && it.departments.includes(s.department)))

export function computeLine(a: {
  staff: StaffIn; workingDates: string[]; days: Map<string, DayIn>; today: string
  extra?: { travelling?: number; other?: number; lateDock?: number }   // Fines & Bonuses entries under the built-in columns
  settings: PayrollSettings; items: ItemIn[]; entries: Record<string, number>
  override?: { extraPaidLeaves?: number; spareHalfDays?: number; unpaidDays?: number; held?: boolean }
  /** Statutory items: the slabs and the tax year so far, loan instalments due, and other taxable money paid with this month (a final settlement) */
  statutory?: { slabs: TaxSlab[]; so: TaxSoFar; loans: { id: string; due: number }[]; extraTaxable?: number }
}): Line {
  const { staff, settings: S } = a
  let present = 0, upcoming = 0, leave = 0, absent = 0, notEmployed = 0, halfDays = 0
  const lateList: Line['lateList'] = []
  const workingDays = a.workingDates.length
  const perDay = workingDays ? staff.basic / workingDays : 0

  for (const d of a.workingDates) {
    if ((staff.joined && d < staff.joined) || (staff.left && d > staff.left)) { notEmployed++; continue }
    if (!staff.attendance) { present++; continue }
    const day = a.days.get(d)
    if (d > a.today || (d === a.today && !day)) { upcoming++; continue }   // not happened yet, or today not marked yet: paid as if present
    if (!day || day.status === 'ABSENT') { absent++; continue }
    if (day.status === 'LEAVE') { leave++; continue }
    present++
    if (day.half) { halfDays++; continue }   // half a day is cut instead: never charged late as well
    const m = day.minutes ?? 0
    if (m > S.late.spareMinutes) lateList.push({ date: d, minutes: m, dock: rs(lateDock(m, perDay, S.late)) })
  }

  const extraPaidLeaves = Math.max(0, a.override?.extraPaidLeaves ?? 0)
  const quota = S.paidLeavesPerMonth + extraPaidLeaves
  const paidLeave = Math.min(leave, quota)
  const coveredAbsent = S.quotaCoversAbsents ? Math.min(absent, quota - paidLeave) : 0
  // No attendance to say which days were off: the number set for this month counts as unpaid leave, never covered by the
  // paid leaves (user, 2026-12-25)
  const unpaidDays = staff.attendance ? 0 : Math.min(present, Math.max(0, a.override?.unpaidDays ?? 0))
  present -= unpaidDays; leave += unpaidDays
  const sparedHalfDays = Math.min(halfDays, Math.max(0, a.override?.spareHalfDays ?? 0))
  const cutHalfDays = halfDays - sparedHalfDays
  const paidDays = present + upcoming + paidLeave + coveredAbsent - cutHalfDays / 2
  const basicForMonth = rs(perDay * paidDays)

  const lateDays = lateList.length
  // Free late days: the month's first few late days are not charged by either late rule
  const free = Math.min(Math.max(0, S.late.freeDays ?? 0), lateDays)
  for (let i = 0; i < free; i++) lateList[i].dock = 0
  const misses = notEmployed + absent + leave - (S.punctuality.leaveKeepsIt ? paidLeave + coveredAbsent : 0)
    + (S.punctuality.halfDayKeepsIt === false ? cutHalfDays / 2 : 0)
  const P = S.punctuality
  const punctualityRate = staff.punctuality ?? 0   // only staff whose profile has a punctuality amount (user, 2026-12-11)
  const keepsPunctuality = misses <= P.maxAbsents && (P.maxLateDays == null || lateDays <= P.maxLateDays)
  const punctuality = staff.basic > 0 && keepsPunctuality ? rs(punctualityRate) : 0

  const items: Record<string, number> = {}
  const st = S.statutory, exempt = (id: string) => isStatutory(id) && !!st?.exempt[STATUTORY[id].part]?.includes(staff.id)
  const all = a.items.filter(it => applies(it, staff) && !exempt(it.id))
  const own = all.filter(it => !isStatutory(it.id))   // the statutory ones are worked out last, from the finished pay
  const valueOf = (it: ItemIn, gross: number) => {
    const auto = staff.basic <= 0 ? 0
      : it.method === 'fixed' ? it.amount
      : it.method === 'percent_basic' ? staff.basic * it.amount / 100
      : it.method === 'percent_gross' ? gross * it.amount / 100 : 0
    return rs(auto + (a.entries[it.id] ?? 0))
  }
  // Earnings first, so a percent-of-gross deduction sees the full gross
  for (const it of own.filter(i => i.kind === 'earning')) items[it.id] = valueOf(it, 0)
  const earnings = Object.values(items).reduce((s, v) => s + v, 0)
  // A built-in salary column before Fines & Bonuses entries: its source, or what its rule says
  const builtin = (k: BuiltinSalary, source: number) => {
    const r = S.rules?.[k]
    if (!r || r.method === 'source') return r && !applies(r, staff) ? 0 : source
    if (!applies(r, staff) || staff.basic <= 0) return 0
    return r.method === 'fixed' ? r.amount ?? 0 : r.method === 'percent_basic' ? staff.basic * (r.amount ?? 0) / 100 : 0
  }
  const travelling = columnOn(S, 'travelling') ? rs(builtin('travelling', staff.travelling) + (a.extra?.travelling ?? 0)) : 0
  const other = columnOn(S, 'other') ? rs(builtin('other', staff.other) + (a.extra?.other ?? 0)) : 0
  const gross = basicForMonth + punctuality + travelling + other + earnings
  for (const it of own.filter(i => i.kind === 'deduction')) items[it.id] = valueOf(it, gross)
  // Entries for a column that no longer applies to this person still count, so nothing typed is lost
  for (const [id, v] of Object.entries(a.entries)) if (!(id in items)) items[id] = rs(v)

  const kindOf = (id: string) => a.items.find(i => i.id === id)?.kind ?? 'deduction'
  const countDock = S.late.every > 0 ? Math.floor((lateDays - free) / S.late.every) * S.late.everyDays * perDay : 0
  const lateDock_ = columnOn(S, 'lateDock') ? rs(builtin('lateDock', lateList.reduce((s, l) => s + l.dock, 0) + rs(countDock))) + rs(a.extra?.lateDock ?? 0) : 0
  const deductionItems = Object.entries(items).filter(([id]) => kindOf(id) === 'deduction').reduce((s, [, v]) => s + v, 0)
  const extraEarnings = Object.entries(items).filter(([id]) => kindOf(id) === 'earning' && !own.some(o => o.id === id)).reduce((s, [, v]) => s + v, 0)
  const grossAll = gross + extraEarnings
  let deductions = lateDock_ + deductionItems
  const take = (id: string, v: number) => { items[id] = v; deductions += v }

  const employer: Record<string, number> = {}
  let loans: { id: string; amount: number }[] = []
  if (st) {
    const has = (id: StatutoryId) => all.some(i => i.id === id)
    const working = staff.basic > 0 && paidDays > 0
    const regular = staff.basic + punctualityRate + (columnOn(S, 'travelling') ? builtin('travelling', staff.travelling) : 0) + (columnOn(S, 'other') ? builtin('other', staff.other) : 0)
    if (has('payroll_item_income_tax') && a.statutory) {
      const taxable = taxableOf({ gross: grossAll, lateDock: lateDock_, items }, a.items, S.rules?.lateDock?.accountId) + (a.statutory.extraTaxable ?? 0)
      take('payroll_item_income_tax', monthTax({ slabs: a.statutory.slabs, taxable, regular, so: a.statutory.so }))
    }
    if (has('payroll_item_eobi')) take('payroll_item_eobi', working ? rs(st.eobi.wage * st.eobi.employee / 100) : 0)
    if (has('payroll_item_eobi_employer')) employer.payroll_item_eobi_employer = working ? rs(st.eobi.wage * st.eobi.employer / 100) : 0
    if (has('payroll_item_pessi')) employer.payroll_item_pessi = working && regular <= st.pessi.ceiling ? rs((basicForMonth + punctuality + travelling + other) * st.pessi.rate / 100) : 0
    if (has('payroll_item_pf')) take('payroll_item_pf', rs(basicForMonth * st.pf.employee / 100))
    if (has('payroll_item_pf_employer')) employer.payroll_item_pf_employer = rs(basicForMonth * st.pf.employer / 100)
    // A twelfth of a year's gratuity for a full month, less for days before joining or after leaving
    if (has('payroll_item_gratuity')) employer.payroll_item_gratuity = workingDays ? rs(staff.basic * st.gratuity.days / 30 / 12 * (workingDays - notEmployed) / workingDays) : 0
    if (has('payroll_item_loan') && a.statutory) {
      // Never below zero: what the pay cannot cover stays on the loan for the next month
      let room = Math.max(0, grossAll - deductions)
      loans = a.statutory.loans.map(l => { const amount = Math.min(rs(l.due), room); room -= amount; return { id: l.id, amount } }).filter(l => l.amount > 0)
      take('payroll_item_loan', loans.reduce((t, l) => t + l.amount, 0))
    }
  }

  return {
    userId: staff.id, workingDays, present, upcoming, leave, paidLeave, absent, coveredAbsent, notEmployed, paidDays, halfDays, sparedHalfDays,
    lateDays, lateMinutes: lateList.reduce((s, l) => s + l.minutes, 0), lateList,
    basic: staff.basic, perDay: r2(perDay), basicForMonth, punctuality, travelling, other,
    items, lateDock: lateDock_, gross: grossAll, deductions, net: grossAll - deductions,
    // Held = paid as arrears next month: excluded from this month's totals. Someone not to be paid is disabled in My Team (user, 2026-12-26)
    extraPaidLeaves, excluded: !!a.override?.held, held: !!a.override?.held, salaryMissing: staff.basic <= 0,
    ...(staff.attendance ? {} : { unpaidDays }),
    ...(Object.keys(employer).length ? { employer } : {}), ...(loans.length ? { loans } : {}),
  }
}
