// Payroll arithmetic, kept free of the database so it can be checked on its own (test/payroll-calc.check.mjs).
// Follows the Excel payroll it replaces: Basic for month = Basic x paid days / working days,
// Gross = that + punctuality + allowances + earning columns, Payable = Gross - deductions, rounded.
import { addMonths, monthEnd, parseYmd, ymd } from '../../common/utils/time'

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

export interface ItemIn { id: string; kind: 'earning' | 'deduction'; method: string; amount: number; roles: string[]; departments: string[] }
export interface StaffIn {
  id: string; role: string; department: string | null
  basic: number; punctuality: number | null; travelling: number; other: number
  attendance: boolean               // false = no attendance kept: every working day is paid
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
}

export const applies = (it: Pick<ItemIn, 'roles' | 'departments'>, s: Pick<StaffIn, 'role' | 'department'>) =>
  (!it.roles.length || it.roles.includes(s.role)) && (!it.departments.length || (!!s.department && it.departments.includes(s.department)))

export function computeLine(a: {
  staff: StaffIn; workingDates: string[]; days: Map<string, DayIn>; today: string
  extra?: { travelling?: number; other?: number; lateDock?: number }   // Fines & Bonuses entries under the built-in columns
  settings: PayrollSettings; items: ItemIn[]; entries: Record<string, number>
  override?: { extraPaidLeaves?: number; spareHalfDays?: number; excluded?: boolean; held?: boolean }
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
  const own = a.items.filter(it => applies(it, staff))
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
  const deductions = lateDock_ + deductionItems

  return {
    userId: staff.id, workingDays, present, upcoming, leave, paidLeave, absent, coveredAbsent, notEmployed, paidDays, halfDays, sparedHalfDays,
    lateDays, lateMinutes: lateList.reduce((s, l) => s + l.minutes, 0), lateList,
    basic: staff.basic, perDay: r2(perDay), basicForMonth, punctuality, travelling, other,
    items, lateDock: lateDock_, gross: grossAll, deductions, net: grossAll - deductions,
    // Held = paid as arrears next month: left out of this month's totals like an excluded line
    extraPaidLeaves, excluded: !!(a.override?.excluded || a.override?.held), held: !!a.override?.held, salaryMissing: staff.basic <= 0,
  }
}
