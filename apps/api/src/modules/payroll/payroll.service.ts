import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { AGENT_TYPES, ManagerType, UNVERIFIED_STATUSES, fullName, byStaffOrder, targetDays, targetFor } from '@crm/shared'
import { Prisma, Role } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { AccountingService } from '../accounting/accounting.service'
import { NotificationsService } from '../notifications/notifications.service'
import { pushToUser } from '../live/user-events'
import { V, fail } from '../../common/utils/validate'
import { Actor, isAccountant } from '../../common/utils/staff-policy'
import { RATE_KEY, DEFAULT_RATE } from '../performance/performance.service'
import { asOf, ownDays } from '../performance/performance-calc'
import { RULE_MEASURES, RULE_PER, RULE_PERIODS, ruleHits, type RuleHit, type RuleIn } from './payroll-rules'
import { BUSINESS_TZ, PKT_TZ, addDays, addMonths, dateOnly, dayRangeUtc, fmtDateOnly, todayIn } from '../../common/utils/time'
import { dayTypeFor, partialHoliday } from '../../common/day-type'
import { BUILTIN_COLUMNS, BUILTIN_ENTRY_ITEMS, BUILTIN_METHODS, BUILTIN_SALARY, type BuiltinSalary, CORE_ITEMS, DEFAULT_SETTINGS, INFO_SOURCES, SHAPE_INFO, columnOn, SLAB_TYPES, computeLine, periodOf, DEFAULT_STATUTORY, isStatutory, type DayIn, type ItemIn, type Line, type PayrollSettings } from './payroll-calc'
import { counts, loansDue, taxSoFar } from './payroll-lines'

const SETTINGS_KEY = 'payroll_settings'
const KINDS   = ['earning', 'deduction', 'info'] as const   // info: shown on the sheet only
const METHODS = ['manual', 'fixed', 'percent_basic', 'percent_gross'] as const
const PAY_METHOD_LABEL: Record<string, string> = { online_transfer: 'Online transfer', cheque: 'Cheque', cash: 'Cash', pay_order: 'Pay order', bank_transfer: 'Bank transfer', other: 'Other', journal: 'Journal entry' }
const STAFF_ROLES: Role[] = [Role.ADMIN, Role.DIRECTOR, Role.MANAGER, Role.IT, Role.AGENT, Role.SUPPORT]
const ROLE_ORDER = STAFF_ROLES as string[]
// A sheet line in the shared staff order: an agent's designation is their agent type
const staffKey = (l: { role: string; designation: string; userCode: string; name: string }) => ({ role: l.role, agentType: l.role === 'AGENT' ? l.designation : null, userCode: l.userCode, displayName: l.name })
const ARREARS_ITEM = 'payroll_item_arrears'
export const ROLE_LABEL: Record<string, string> = { ADMIN: 'Admin', DIRECTOR: 'Director', MANAGER: 'Manager', AGENT: 'Agent', SUPPORT: 'Support Staff', IT: 'IT Team' }
// Default chart of accounts: agents are a direct cost, everyone else an admin expense
const ACCOUNTS = { agent: 'Agent Salaries', staff: 'Staff Salaries', payable: 'Salaries Payable' }
/** The salary journal's own lines (user, 2026-12-18): staff = Management on the profile, agent = everyone else. */
const JOURNAL_LABEL = { staff: 'Management salaries', agent: 'Non management salaries', payable: 'Salaries payable' }
const BUILTIN_NAME: Record<string, string> = { lateDock: 'Late coming', travelling: 'Travelling allowance', other: 'Other allowance' }
const BUILTIN_KIND: Record<BuiltinSalary, 'earning' | 'deduction'> = { lateDock: 'deduction', travelling: 'earning', other: 'earning' }
const usualSide = (kind: string) => (kind === 'deduction' ? 'credit' as const : 'debit' as const)
const BANK_CASH = ['Cash in Hand', 'Cash and Cash Equivalents', 'Cash at Bank', 'Bank Accounts']
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`
const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d))
const r2 = (n: number) => Math.round(n * 100) / 100
const canApprove = (a: Actor) => a.role === Role.ADMIN || a.role === Role.DIRECTOR
const hasBooks = (a: Actor) => canApprove(a) || isAccountant(a)
/** The tabs a new earning or deduction column can sit under; Arrears and Advance are the seeded ones. */
const CATEGORIES: Record<string, string[]> = { earning: ['bonus', 'other'], deduction: ['fine', 'dock', 'other'] }
type Scope = { categories: string[]; items?: string[] } | null
/** What someone may enter under Fines & Bonuses (user, 2026-12-22). null = everything: Accounting, directors, admin. */
export function entryScope(a: Actor): Scope {
  if (hasBooks(a)) return null
  if (a.role !== Role.MANAGER) return { categories: [] }
  if (a.managerType === ManagerType.QA) return { categories: ['dock'], items: ['payroll_item_qa_dock'] }   // QA docks only
  if (a.managerType === ManagerType.HR) return { categories: ['bonus', 'dock'] }
  return { categories: ['bonus', 'fine', 'dock'] }   // floor managers: no arrears, no advances
}
const mayEnter = (s: Scope, item: { id: string; category: string }) => !s || (s.categories.includes(item.category) && (!s.items || s.items.includes(item.id)))
const decNum = (d: Prisma.Decimal | null) => (d == null ? null : Number(d))
type Override = { extraPaidLeaves?: number; spareHalfDays?: number; unpaidDays?: number; excluded?: boolean; held?: boolean }
type Column = { id: string; name: string; kind: string; method: string; amount: number; accountId: string | null; expenseAccountId?: string | null; isActive: boolean; category?: string }
type Payment = Awaited<ReturnType<PayrollService["paymentsOf"]>>[number]

@Injectable()
export class PayrollService {
  constructor(private prisma: PrismaService, private acc: AccountingService, private notifications: NotificationsService) {}

  private month(m: unknown) {
    if (typeof m !== 'string' || !MONTH_RE.test(m)) fail('Pick a valid month.')
    return m
  }

  // ── Rules ──────────────────────────────────────────────────────────────────

  async settings(): Promise<PayrollSettings> {
    const row = await this.prisma.appSetting.findUnique({ where: { key: SETTINGS_KEY } })
    let saved: any = {}
    try { saved = row ? JSON.parse(row.value) : {} } catch { /* a broken value falls back to the defaults */ }
    const { defaultAmount, defaultRoles, ...punctuality } = saved.punctuality ?? {}   // older saves had a default amount; it is gone
    void defaultAmount; void defaultRoles
    // The forgiven minutes are the attendance grace period (Daily Attendance › Attendance Time), not a payroll setting
    const grace = await this.prisma.attendanceSetting.findUnique({ where: { key: 'grace_period_minutes' } })
    const spareMinutes = parseInt(grace?.value ?? '15', 10) || 15
    return { ...DEFAULT_SETTINGS, ...saved, punctuality: { ...DEFAULT_SETTINGS.punctuality, ...punctuality }, late: { ...DEFAULT_SETTINGS.late, ...saved.late, spareMinutes }, columns: { ...DEFAULT_SETTINGS.columns, ...saved.columns }, statutory: { ...DEFAULT_STATUTORY, ...saved.statutory } }
  }

  /** What is sent changes, the rest stays as it is. */
  async saveSettings(sent: Record<string, any>) {
    const current = await this.settings()
    const b: Record<string, any> = { ...current, ...sent }, p = { ...current.punctuality, ...sent.punctuality }, l = { ...current.late, ...sent.late }
    const int = (v: unknown, label: string, min: number, max: number) => V.int(v, label, { required: true, min, max })!
    const optInt = (v: unknown, label: string, min: number, max: number) => (v === null || v === '' || v === undefined ? null : int(v, label, min, max))
    const slabs = (Array.isArray(l.slabs) ? l.slabs : []).map((x: any, i: number) => {
      // Rules start after the attendance grace minutes, which are never charged; a rule from before a
      // raised grace is lifted to start just after it, and one that ends inside the grace is dropped
      const from = Math.max(int(x?.from, `Late rule ${i + 1} "from" minutes`, 0, 1440), current.late.spareMinutes + 1)
      const to = optInt(x?.to, `Late rule ${i + 1} "to" minutes`, 0, 1440)
      if (to != null && to <= current.late.spareMinutes) return null
      if (to != null && to < from) fail(`Late rule ${i + 1}: "to" cannot be less than "from".`)
      return { from, to, type: V.oneOf(x?.type, `Late rule ${i + 1} deduction`, SLAB_TYPES, { required: true })!, value: V.num(x?.value, `Late rule ${i + 1} value`, { required: true, min: 0 })! }
    }).filter(Boolean).sort((a: any, b: any) => a.from - b.from)
    slabs.forEach((s: any, i: number) => {
      const next = slabs[i + 1]
      if (next && (s.to == null || s.to >= next.from)) fail('Two late rules cover the same minutes. Give each range its own minutes.')
    })
    // Built-in salary columns set up like any other column
    const list = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map(String).map(x => x.trim()).filter(Boolean))] : [])
    const rules: NonNullable<PayrollSettings['rules']> = {}
    for (const k of BUILTIN_SALARY) {
      const r = (b.rules ?? current.rules ?? {})[k]
      if (!r) continue
      const method = V.oneOf(r.method, 'How it is worked out', BUILTIN_METHODS[k], { required: true })!
      const amount = method === 'fixed' || method === 'percent_basic'
        ? V.num(r.amount, method === 'fixed' ? 'Amount' : 'Percent', { required: true, min: 0, ...(method === 'fixed' ? {} : { max: 100 }) })! : null
      const accountId = V.str(r.accountId, 'Account') ?? null
      if (accountId) {
        const a = await this.prisma.account.findUnique({ where: { id: accountId }, select: { isPosting: true, isActive: true } })
        if (!a?.isPosting || !a.isActive) fail('Pick an active account that takes postings.')
      }
      rules[k] = { method, amount, roles: list(r.roles).filter(x => ROLE_ORDER.includes(x)), departments: list(r.departments), accountId }
    }
    const s: PayrollSettings = {
      cycleStartDay: int(b.cycleStartDay, 'Salary cycle start day', 1, 28),
      paidLeavesPerMonth: V.num(b.paidLeavesPerMonth, 'Paid leaves per month', { required: true, min: 0, max: 31 })!,
      quotaCoversAbsents: !!V.bool(b.quotaCoversAbsents),
      punctuality: {
        maxAbsents: int(p.maxAbsents, 'Missed days allowed', 0, 31),
        maxLateDays: optInt(p.maxLateDays, 'Late days allowed', 0, 31),
        leaveKeepsIt: !!V.bool(p.leaveKeepsIt),
        halfDayKeepsIt: V.bool(p.halfDayKeepsIt) !== false,
      },
      late: {
        spareMinutes: int(l.spareMinutes, 'Spare minutes', 0, 600),
        shiftHours: V.num(l.shiftHours, 'Shift hours', { required: true, min: 1, max: 24 })!,
        slabs,
        every: int(l.every ?? 0, 'Late days count', 0, 31),
        everyDays: V.num(l.everyDays ?? 1, 'Days cut', { required: true, min: 0, max: 31 })!,
        freeDays: int(l.freeDays ?? 0, 'Free late days', 0, 31),
      },
      payableAccountId: current.payableAccountId ?? null,
      agentExpenseAccountId: current.agentExpenseAccountId ?? null,
      staffExpenseAccountId: current.staffExpenseAccountId ?? null,
      journalSides: current.journalSides ?? {},
      notOnPayroll: Array.isArray(b.notOnPayroll) ? [...new Set(b.notOnPayroll.map(String))].slice(0, 5000) as string[] : current.notOnPayroll ?? [],
      columns: Object.fromEntries(BUILTIN_COLUMNS.map(k => [k, V.oneOf(b.columns?.[k] ?? current.columns[k], 'Column', ['on', 'off', 'removed'], { required: true })!])) as PayrollSettings['columns'],
      // A blank name goes back to the built-in one
      labels: Object.fromEntries(BUILTIN_COLUMNS.flatMap(k => {
        const v = V.str((b.labels ?? current.labels ?? {})[k], 'Column name', { max: 60 })?.trim()
        return v ? [[k, v]] : []
      })) as PayrollSettings['labels'],
      rules,
      statutory: current.statutory,   // changed only under Settings, Statutory
      coreManagement: list(b.coreManagement).slice(0, 200), slipNote: V.str(b.slipNote, 'The line under the pay slip', { max: 200 }) ?? '',
    }
    const value = JSON.stringify(s)
    await this.prisma.appSetting.upsert({ where: { key: SETTINGS_KEY }, update: { value }, create: { key: SETTINGS_KEY, value } })
    return s
  }

  // ── Columns ────────────────────────────────────────────────────────────────

  /** The columns; the statutory ones (Phase 7) only when asked for: they are set up apart and never typed in. */
  async items(statutory = false) {
    const [rows, S] = await Promise.all([
      this.prisma.payrollItem.findMany({ where: { deletedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], include: { _count: { select: { entries: true } } } }),
      this.settings(),
    ])
    // Travelling, Other allowance and Late coming entry types follow their column's switch in Settings
    return rows.filter(i => statutory || !isStatutory(i.id)).map(i => (BUILTIN_ENTRY_ITEMS[i.id] ? { ...i, isActive: columnOn(S, BUILTIN_ENTRY_ITEMS[i.id]), builtin: BUILTIN_ENTRY_ITEMS[i.id] } : i))
  }

  private async readItem(b: Record<string, any>, current?: { id: string; kind: string; isSystem: boolean; category: string; needsApproval: boolean; _count?: { entries: number } }) {
    const name = V.str(b.name, 'Column name', { required: true, max: 60 })!
    const kind = V.oneOf(b.kind, 'Earning or deduction', KINDS, { required: true })!
    if (current && current.kind !== kind && (current._count?.entries ?? 0) > 0) fail('This column already has amounts entered, so it cannot switch between earning and deduction.')
    const list = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map(String).map(s => s.trim()).filter(Boolean))] : [])
    // Arrears, Performance Bonus and Advance keep their tab; a new column picks Bonus, Fine, Dock or Other
    const category = current && (CORE_ITEMS.includes(current.id) || current.category === 'advance') ? current.category
      : CATEGORIES[kind]?.includes(String(b.category)) ? String(b.category) : 'other'
    const needsApproval = kind === 'info' ? false : V.bool(b.needsApproval) ?? current?.needsApproval ?? false
    if (kind === 'info') {
      const method = V.oneOf(b.method, 'What it shows', Object.keys(INFO_SOURCES), { required: true })!
      return { name, kind, method, amount: null, roles: list(b.roles).filter(r => ROLE_ORDER.includes(r)), departments: list(b.departments), accountId: null, isActive: V.bool(b.isActive) ?? true, category, needsApproval }
    }
    const method = V.oneOf(b.method, 'How it is worked out', METHODS, { required: true })!
    if (method === 'percent_gross' && kind === 'earning') fail('A percent of gross salary works for deductions only.')
    const amount = method === 'manual' ? null
      : V.num(b.amount, method === 'fixed' ? 'Amount' : 'Percent', { required: true, min: 0, ...(method === 'fixed' ? {} : { max: 100 }) })!
    const roles = list(b.roles).filter(r => ROLE_ORDER.includes(r))
    const accountId = V.str(b.accountId, 'Account') ?? null   // earnings and deductions alike (user, 2026-12-14)
    if (accountId) {
      const a = await this.prisma.account.findUnique({ where: { id: accountId }, select: { isPosting: true, isActive: true } })
      if (!a?.isPosting || !a.isActive) fail('Pick an active account that takes postings.')
    }
    return { name, kind, method, amount, roles, departments: list(b.departments), accountId, isActive: V.bool(b.isActive) ?? true, category, needsApproval }
  }

  private async uniqueName(name: string, exceptId?: string) {
    const clash = await this.prisma.payrollItem.findFirst({ where: { deletedAt: null, name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) } })
    if (clash) fail(`A column called "${clash.name}" already exists.`)
  }

  async createItem(b: Record<string, any>) {
    const data = await this.readItem(b)
    await this.uniqueName(data.name)
    // Adding back a deleted column's name brings that column back, with its past amounts
    const deleted = await this.prisma.payrollItem.findFirst({ where: { deletedAt: { not: null }, name: { equals: data.name, mode: 'insensitive' } } })
    if (deleted) return this.prisma.payrollItem.update({ where: { id: deleted.id }, data: { ...data, deletedAt: null } })
    const last = await this.prisma.payrollItem.aggregate({ _max: { sortOrder: true } })
    return this.prisma.payrollItem.create({ data: { ...data, sortOrder: (last._max.sortOrder ?? 0) + 1 } })
  }

  async updateItem(id: string, b: Record<string, any>) {
    const cur = await this.prisma.payrollItem.findUnique({ where: { id }, include: { _count: { select: { entries: true } } } })
    if (!cur) throw new NotFoundException('Column not found.')
    if (BUILTIN_ENTRY_ITEMS[id]) fail(`${cur.name} follows its column: switch it on or off in Settings, Columns.`)
    if (isStatutory(id)) fail(`${cur.name} is set up in Settings, Statutory.`)
    const data = await this.readItem(b, cur)
    if (CORE_ITEMS.includes(id)) data.isActive = true   // core: always on
    await this.uniqueName(data.name, id)
    return this.prisma.payrollItem.update({ where: { id }, data })
  }

  async deleteItem(id: string) {
    const cur = await this.prisma.payrollItem.findUnique({ where: { id }, include: { _count: { select: { entries: true } } } })
    if (!cur) throw new NotFoundException('Column not found.')
    if (BUILTIN_ENTRY_ITEMS[id]) fail(`${cur.name} follows its column: switch it on or off in Settings, Columns.`)
    if (isStatutory(id)) fail(`${cur.name} is set up in Settings, Statutory. Switch it off there.`)
    if (CORE_ITEMS.includes(id)) fail(`${cur.name} is a core column and stays on the sheet.`)
    if (await this.prisma.payrollRule.count({ where: { itemId: id } })) fail(`An auto rule adds to ${cur.name}. Delete that rule or point it at another column first.`)
    // With amounts entered it is hidden rather than removed, so past payrolls and those amounts stay intact
    if (cur._count.entries) await this.prisma.payrollItem.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } })
    else await this.prisma.payrollItem.delete({ where: { id } })
    return { ok: true }
  }

  // ── Fines, bonuses and other monthly amounts ───────────────────────────────

  private async assertDraft(month: string) {
    const run = await this.prisma.payrollRun.findUnique({ where: { month }, select: { status: true } })
    if (run && run.status !== 'draft') {
      fail(`${monthLabel(month)} payroll is ${run.status === 'submitted' ? 'waiting for the director' : 'approved'}, so it can no longer change.`)
    }
  }

  async entries(actor: Actor, month: string) {
    const scope = entryScope(actor)
    const rows = await this.prisma.payrollEntry.findMany({
      where: { month: this.month(month), ...(scope ? { item: { category: { in: scope.categories }, ...(scope.items ? { id: { in: scope.items } } : {}) } } : {}) },
      orderBy: { createdAt: 'desc' },
      include: { item: { select: { id: true, name: true, kind: true, category: true } }, user: { select: { id: true, displayName: true, userCode: true, department: true, role: true, agentType: true } } },
    })
    // An entry booked with an Accounting voucher (an advance) carries its number: edited or deleted with it
    const vouchers = await this.prisma.voucher.findMany({ where: { id: { in: rows.map(r => r.voucherId).filter((x): x is string => !!x) } }, select: { id: true, voucherNumber: true, status: true } })
    return rows.map(r => ({ ...r, voucher: vouchers.find(v => v.id === r.voucherId) ?? null, sharedWith: r.voucherId ? rows.filter(x => x.voucherId === r.voucherId).length - 1 : 0 }))
      .sort((a, b) => byStaffOrder(a.user, b.user))   // stable: newest first for the same person
  }

  /**
   * An entry counts on payroll at once, or waits (user, 2026-12-22): for a director or admin when its column asks for
   * approval, then for the accountant to book it when its column has a GL and it was entered without Accounting.
   */
  private async entryStatus(actor: Actor, item: { needsApproval?: boolean; accountId: string | null; builtin?: string }, booked: boolean) {
    if (item.needsApproval && !canApprove(actor)) {
      if (booked) fail('This type needs approval first. Save it without a voucher; Accounting books it once approved.')
      return 'pending'
    }
    // A GL-linked entry counts on payroll only once Accounting has booked it, so the two never disagree
    // (even for an accountant: entering it with no voucher leaves it waiting to be booked).
    if (!booked && await this.glOf(item)) return 'posting'
    return 'approved'
  }

  /** Tell each person what was booked against their salary (user, 2026-12-14). Support staff do not sign in. */
  private async tellStaff(rows: { userId: string; amount: number; month: string }[], item: { id: string; name: string; kind: string }, note: string | null) {
    const staff = await this.prisma.user.findMany({ where: { id: { in: rows.map(r => r.userId) } }, select: { id: true, role: true } })
    const title = item.id === 'payroll_item_advance' ? 'Advance booked'
      : item.kind === 'earning' ? `${item.name} added to your salary` : `${item.name} taken off your salary`
    for (const u of staff.filter(s => s.role !== Role.SUPPORT)) {
      const mine = rows.find(p => p.userId === u.id)!, month = mine.month
      const rs = `Rs ${mine.amount.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
      const body = (item.id === 'payroll_item_advance'
        ? `${rs} advance booked for you. It will be taken off your ${monthLabel(month)} salary.`
        : `${rs} for ${monthLabel(month)}.`) + (note ? ` Note: ${note}` : '')
      await this.notifications.create({ userId: u.id, title, body, type: 'SYSTEM', data: { kind: 'payroll_entry', month, itemId: item.id } }).catch(() => {})
      pushToUser(u.id, 'notification', { title, body })
    }
  }

  async addEntry(actor: Actor, b: Record<string, any>) {
    const scope = entryScope(actor)
    // A request waiting to be booked, now booked by the accountant through Record Transaction
    const request = b.request ? await this.prisma.payrollEntry.findUnique({ where: { id: String(b.request) } }) : null
    if (b.request) {
      if (!hasBooks(actor)) throw new ForbiddenException('Only Accounting books these.')
      if (request?.status !== 'posting') fail('This request was already decided.')
      if (!b.voucher && !b.voucherId) fail('Book it with its voucher.')
    }
    const month = request?.month ?? this.month(b.month)
    await this.assertDraft(month)
    // One amount for everyone picked (Fines & Bonuses), or each person's own (from Record Transaction)
    // Each person may carry their own month (user, 2026-12-17): one advance can be for November for one, December for another
    const people: { userId: string; amount: number; month: string }[] = Array.isArray(b.people)
      ? b.people.map((x: any) => ({ userId: String(x?.userId ?? ''), amount: r2(V.num(x?.amount, 'Amount', { required: true, min: 0.01 })!), month: !request && x?.month ? this.month(x.month) : month }))
      : [...new Set((Array.isArray(b.userIds) ? b.userIds : [b.userId]).map(String).filter(Boolean))].map(userId => ({ userId, amount: Math.round(V.num(b.amount, 'Amount', { required: true, min: 1 })!), month }))
    if (!people.length) fail('Pick an employee.')
    for (const m of new Set(people.map(p => p.month))) if (m !== month) await this.assertDraft(m)
    if (new Set(people.map(p => p.userId)).size !== people.length) fail('An employee is picked twice.')
    // Managers enter for their own staff, never for directors, admin or themselves
    const roles = scope ? [Role.MANAGER, Role.IT, Role.AGENT, Role.SUPPORT] : STAFF_ROLES
    if (scope && people.some(p => p.userId === actor.id)) fail('You cannot enter an amount for yourself.')
    const staff = await this.prisma.user.findMany({ where: { id: { in: people.map(p => p.userId) }, role: { in: roles } }, select: { id: true, role: true } })
    if (staff.length !== people.length) fail('One of the employees picked is not on the payroll.')
    const itemId = request?.itemId ?? V.str(b.itemId, 'Type', { required: true })!
    const item = (await this.items()).find(i => i.id === itemId)   // built-in types follow their column's switch
    if (!item?.isActive || item.kind === 'info') fail('Pick a type that is turned on.')
    if (!mayEnter(scope, item!)) throw new ForbiddenException(`You cannot enter ${item!.name}.`)
    if (request && (people.length !== 1 || people[0].userId !== request.userId || Math.abs(people[0].amount - num(request.amount)) > 0.01)) {
      fail(`Book it for the same employee and amount as the request: Rs ${num(request.amount).toLocaleString('en-US')}.`)
    }
    const note = request ? request.note : V.str(b.note, 'Note', { max: 255 }) ?? null
    // A column with its own GL comes with its Accounting voucher (user, 2026-12-14): it must put on the GL what the
    // people add up to, and both are saved or neither
    const entry = b.voucher || b.voucherId ? await this.onGl(await this.itemAccount(item!), b, people.reduce((t, p) => t + p.amount, 0)) : null
    const old = b.replaces ? await this.recordedBy(String(b.replaces)) : null   // an edited voucher: what it booked before goes
    if (b.check) return { ok: true }
    const status = request ? 'approved' : await this.entryStatus(actor, item!, !!entry)
    const voucher = entry?.existing ?? (b.voucher ? await this.acc.vouchersStore(actor.id, b.voucher) : null)
    try {
      await this.prisma.$transaction([...(old?.drop ?? []),
        ...(request ? [this.prisma.payrollEntry.delete({ where: { id: request.id } })] : []),
        this.prisma.payrollEntry.createMany({ data: people.map(p => ({
          month: p.month, userId: p.userId, itemId, amount: p.amount, note, voucherId: voucher?.id ?? null, status,
          createdById: request?.createdById ?? actor.id, ...(request ? { decidedById: actor.id, decidedAt: new Date() } : {}),
        })) })])
    } catch (e) {
      if (voucher && !entry?.existing) await this.acc.vouchersReverse(actor.id, voucher.id, { fromPayroll: true }).catch(() => {})
      throw e
    }
    if (voucher && !entry?.existing) await this.acc.attachFiles([voucher.id], b.voucher.attachments, actor.id)
    // The employee hears once it counts on their salary
    if (status === 'approved') await this.tellStaff(people, item!, note)
    return { added: people.length, status }
  }

  /** Fines & Bonuses, Edit (user, 2026-12-14). One booked with a voucher is edited in Accounting instead, with its employees. */
  async updateEntry(actor: Actor, id: string, b: Record<string, any>) {
    const scope = entryScope(actor)
    const e = await this.prisma.payrollEntry.findUnique({ where: { id }, include: { item: { select: { id: true, category: true } } } })
    if (!e) throw new NotFoundException('Entry not found.')
    if (!mayEnter(scope, e.item)) throw new ForbiddenException('You cannot change this entry.')
    // A manager may touch only entries they added, never one on themselves or one a director set.
    if (scope && (e.userId === actor.id || e.createdById !== actor.id)) throw new ForbiddenException('You can only change entries you added for your own staff.')
    if (e.voucherId) fail('This entry was booked with an Accounting voucher. Edit that voucher instead.')
    const month = this.month(b.month)
    await this.assertDraft(e.month)
    if (month !== e.month) await this.assertDraft(month)
    const userId = V.str(b.userId, 'Employee', { required: true })!
    if (scope && userId === actor.id) fail('You cannot enter an amount for yourself.')
    const roles = scope ? [Role.MANAGER, Role.IT, Role.AGENT, Role.SUPPORT] : STAFF_ROLES
    if (!await this.prisma.user.findFirst({ where: { id: userId, role: { in: roles } }, select: { id: true } })) fail('That employee is not on the payroll.')
    const itemId = V.str(b.itemId, 'Type', { required: true })!
    const item = (await this.items()).find(i => i.id === itemId)
    if (!item?.isActive || item.kind === 'info') fail('Pick a type that is turned on.')
    if (!mayEnter(scope, item!)) throw new ForbiddenException(`You cannot enter ${item!.name}.`)
    const amount = Math.round(V.num(b.amount, 'Amount', { required: true, min: 1 })!)   // whole rupees, like the sheet
    // Changed: it waits again if its column asks for approval (a rejected one goes back for approval too)
    const status = await this.entryStatus(actor, item!, false)
    await this.prisma.payrollEntry.update({ where: { id }, data: {
      month, userId, itemId, amount, note: V.str(b.note, 'Note', { max: 255 }) ?? null, status,
      ...(status !== 'approved' ? { decidedById: null, decidedAt: null, decisionNote: null } : {}),
    } })
    return { ok: true, status }
  }

  /**
   * Delete. One booked with a voucher is deleted from Accounting too, with every entry booked on it (user, 2026-12-14),
   * the way a deleted WhatsApp entry takes its voucher out of the books; the receipt it came from goes back to For review.
   */
  async deleteEntry(actor: Actor, id: string) {
    const e = await this.prisma.payrollEntry.findUnique({ where: { id }, include: { item: { select: { id: true, category: true } } } })
    if (!e) throw new NotFoundException('Entry not found.')
    const scope = entryScope(actor)
    if (!mayEnter(scope, e.item)) throw new ForbiddenException('You cannot delete this entry.')
    // A manager may delete only entries they added, never one on themselves or one a director set.
    if (scope && (e.userId === actor.id || e.createdById !== actor.id)) throw new ForbiddenException('You can only delete entries you added for your own staff.')
    const all = e.voucherId ? await this.prisma.payrollEntry.findMany({ where: { voucherId: e.voucherId } }) : [e]
    for (const m of new Set(all.map(x => x.month))) await this.assertDraft(m)
    if (e.voucherId && await this.prisma.payrollPayment.findFirst({ where: { voucherId: e.voucherId }, select: { id: true } })) {
      fail('That voucher also pays salaries. Undo the payment under Payments first.')
    }
    await this.prisma.$transaction(async tx => {
      if (e.voucherId) {
        await this.acc.vouchersDeleteIn(tx, [e.voucherId])
        await tx.inboxItem.updateMany({ where: { voucherId: e.voucherId }, data: { status: 'review', voucherId: null } })
      }
      await tx.payrollEntry.deleteMany({ where: { id: { in: all.map(x => x.id) } } })
    })
    return { removed: all.length }
  }

  // ── Fines & Bonuses for managers (user, 2026-12-22) ────────────────────────

  /** The types someone may enter and the staff they may enter them for: no salaries, no sheet. */
  async desk(actor: Actor) {
    const scope = entryScope(actor)
    if (scope && !scope.categories.length) throw new ForbiddenException('Fines & Bonuses is not open to you.')
    const S = await this.settings()
    const items = (await this.items()).filter(i => i.isActive && i.kind !== 'info' && mayEnter(scope, i))
    const people = await this.prisma.user.findMany({
      where: { role: { in: scope ? [Role.MANAGER, Role.IT, Role.AGENT, Role.SUPPORT] : STAFF_ROLES }, isActive: true, id: { notIn: [...(S.notOnPayroll ?? []), ...(scope ? [actor.id] : [])] } },
      select: { id: true, displayName: true, userCode: true, department: true, role: true, agentType: true, managerType: true },
    })
    return {
      items: await Promise.all(items.map(async i => ({ id: i.id, name: i.name, kind: i.kind, category: i.category, needsApproval: i.needsApproval, gl: !!(await this.glOf(i)) }))),
      people: people.sort(byStaffOrder).map(u => ({ userId: u.id, userCode: u.userCode, name: u.displayName, department: u.department })),
      books: hasBooks(actor),
    }
  }

  // ── Requests in General Approval (user, 2026-12-22) ────────────────────────

  /** Entries waiting: for approval (directors, admin) and to be booked in Accounting (the accountant, admin). */
  async requests(actor: Actor) {
    const statuses = canApprove(actor) ? ['pending', 'posting'] : hasBooks(actor) ? ['posting'] : null
    if (!statuses) throw new ForbiddenException('General Approval is not open to you.')
    const rows = await this.prisma.payrollEntry.findMany({
      where: { status: { in: statuses } }, orderBy: { createdAt: 'asc' },
      include: { item: { select: { id: true, name: true, kind: true, category: true, accountId: true } }, user: { select: { id: true, displayName: true, userCode: true, department: true } } },
    })
    const by = await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map(r => r.createdById))] } }, select: { id: true, displayName: true } })
    const items = await this.items()
    return Promise.all(rows.map(async r => ({
      id: r.id, month: r.month, status: r.status, amount: num(r.amount), note: r.note, createdAt: r.createdAt,
      item: r.item, user: r.user, createdBy: by.find(u => u.id === r.createdById)?.displayName ?? '',
      gl: await this.glOf(items.find(i => i.id === r.itemId) ?? r.item),
    })))
  }

  async decide(actor: Actor, id: string, approve: boolean, note: unknown) {
    const e = await this.prisma.payrollEntry.findUnique({ where: { id }, include: { item: true, user: { select: { displayName: true } } } })
    if (!e || !['pending', 'posting'].includes(e.status)) fail('This request was already decided.')
    if (e!.status === 'pending' && !canApprove(actor)) throw new ForbiddenException('A director or admin approves this.')
    if (e!.status === 'posting' && !hasBooks(actor)) throw new ForbiddenException('Accounting books this.')
    if (approve && e!.status === 'posting') fail('Book it with Record Transaction: it counts once booked.')
    const why = V.str(note, 'Reason', { max: 255 }) ?? null
    if (!approve && !why) fail('Say why it is turned down.')
    if (approve) await this.assertDraft(e!.month)
    const item = (await this.items()).find(i => i.id === e!.itemId) ?? e!.item
    const next = !approve ? 'rejected' : (await this.glOf(item)) ? 'posting' : 'approved'
    await this.prisma.payrollEntry.update({ where: { id }, data: { status: next, decidedById: actor.id, decidedAt: new Date(), decisionNote: why } })
    const amount = num(e!.amount)
    const title = next === 'rejected' ? `${e!.item.name} turned down` : `${e!.item.name} approved`
    const body = `Rs ${amount.toLocaleString('en-US')} for ${e!.user.displayName}, ${monthLabel(e!.month)}.${next === 'posting' ? ' It counts once Accounting books it.' : ''}${why ? ` Note: ${why}` : ''}`
    await this.notifications.create({ userId: e!.createdById, title, body, type: 'SYSTEM', data: { kind: 'payroll_request', month: e!.month } }).catch(() => {})
    pushToUser(e!.createdById, 'notification', { title, body })
    if (next === 'approved') await this.tellStaff([{ userId: e!.userId, amount, month: e!.month }], e!.item, e!.note)
    return { status: next }
  }

  // ── Auto rules (user, 2026-12-22) ──────────────────────────────────────────

  async rules() {
    const rows = await this.prisma.payrollRule.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] })
    return rows.map(r => ({ ...r, min: decNum(r.min), max: decNum(r.max), amount: decNum(r.amount) }))
  }

  private async readRule(b: Record<string, any>) {
    const name = V.str(b.name, 'Rule name', { required: true, max: 80 })!
    const itemId = V.str(b.itemId, 'Column', { required: true })!
    const item = await this.prisma.payrollItem.findFirst({ where: { id: itemId, deletedAt: null } })
    if (!item || item.kind === 'info' || BUILTIN_ENTRY_ITEMS[itemId]) fail('Pick a bonus or deduction column.')
    const agentTypes = Array.isArray(b.agentTypes) ? [...new Set(b.agentTypes.map(String))].filter(t => AGENT_TYPES.includes(t)) : []
    const period = V.oneOf(b.period, 'Period', RULE_PERIODS, { required: true })!
    const days = period === 'days' ? Math.round(V.num(b.days, 'Days in each period', { required: true, min: 2, max: 31 })!) : null
    const measure = V.oneOf(b.measure, 'Counted as', RULE_MEASURES, { required: true })!
    const per = V.oneOf(b.per, 'Amount', RULE_PER, { required: true })!
    if (per === 'basic_rate' && measure !== 'short_target' && measure !== 'over_target') fail('Basic salary per target sale works with over or short of target.')
    const min = V.num(b.min, 'From', { min: 0 }) ?? null
    const max = V.num(b.max, 'Below', { min: 0 }) ?? null
    if (min != null && max != null && max <= min) fail('"Below" must be more than "From".')
    const amount = per === 'basic_rate' ? null : Math.round(V.num(b.amount, 'Amount', { required: true, min: 1 })!)
    return { name, itemId, agentTypes, period, days, measure, min, max, amount, per, isActive: V.bool(b.isActive) ?? false }
  }

  async createRule(b: Record<string, any>) {
    const data = await this.readRule(b)
    const last = await this.prisma.payrollRule.aggregate({ _max: { sortOrder: true } })
    return this.prisma.payrollRule.create({ data: { ...data, sortOrder: (last._max.sortOrder ?? 0) + 1 } })
  }

  async updateRule(id: string, b: Record<string, any>) {
    if (!await this.prisma.payrollRule.findUnique({ where: { id } })) throw new NotFoundException('Rule not found.')
    return this.prisma.payrollRule.update({ where: { id }, data: await this.readRule(b) })
  }

  async deleteRule(id: string) {
    await this.prisma.payrollRule.delete({ where: { id } }).catch(() => { throw new NotFoundException('Rule not found.') })
    return { ok: true }
  }

  /**
   * What the switched-on rules add for each agent this month, put into their columns as if typed in.
   * A month already sent keeps what it was sent with: this runs on drafts only.
   */
  private async autoAmounts(a: {
    month: string; from: string; to: string; live: Set<string>; entriesOf: Map<string, Record<string, number>>
    users: { id: string; role: string; agentType: string | null; department: string | null; basicSalary: Prisma.Decimal | null; cplTargets: Prisma.JsonValue; dateOfJoining: Date | null; inactiveSince: Date | null; isActive: boolean }[]
    datesFor: (dept: string | null) => string[]
  }) {
    const out = new Map<string, RuleHit[]>()
    const rules: RuleIn[] = (await this.prisma.payrollRule.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }))
      .filter(r => a.live.has(r.itemId) && !BUILTIN_ENTRY_ITEMS[r.itemId])
      .map(r => ({ id: r.id, name: r.name, itemId: r.itemId, agentTypes: r.agentTypes, period: r.period, days: r.days, measure: r.measure, min: decNum(r.min), max: decNum(r.max), amount: decNum(r.amount), per: r.per }))
    const agents = a.users.filter(u => u.role === Role.AGENT)
    if (!rules.length || !agents.length) return out
    const span = dayRangeUtc(a.from, a.to, BUSINESS_TZ)
    // Counted: passed by the manager and not rejected by the director since, for the closer and the fronter alike
    const [rows, rateRow] = await Promise.all([
      this.prisma.$queryRaw<{ id: string; day: string; cpa: boolean | null; cnt: number }[]>`
        SELECT p.id, to_char((c."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${BUSINESS_TZ}, 'YYYY-MM-DD') AS day,
               (cl."saleType" = 'CPA') AS cpa, COUNT(*)::int AS cnt
        FROM customers c LEFT JOIN clients cl ON cl.id = c."clientId" CROSS JOIN LATERAL (VALUES (c."agentId"), (c."fronterId")) AS p(id)
        WHERE c."createdAt" >= ${span.gte} AND c."createdAt" < ${span.lt} AND p.id IN (${Prisma.join(agents.map(u => u.id))})
          AND c.status::text IN ('APPROVED', 'FINAL_APPROVED')
        GROUP BY 1, 2, 3`,
      this.prisma.appSetting.findUnique({ where: { key: RATE_KEY } }),
    ])
    let rates = {}
    try { rates = rateRow ? JSON.parse(rateRow.value) : {} } catch { /* default rate */ }
    const rate = asOf(rates, a.month) ?? DEFAULT_RATE
    const sales = new Map<string, Map<string, { cpl: number; cpa: number }>>()
    for (const r of rows) {
      const days = sales.get(r.id) ?? new Map<string, { cpl: number; cpa: number }>()
      const d = days.get(r.day) ?? { cpl: 0, cpa: 0 }
      d[r.cpa ? 'cpa' : 'cpl'] += r.cnt
      days.set(r.day, d); sales.set(r.id, days)
    }
    // Days whose target was set by hand can reach out of this payroll month: their total is spread over all their working days
    const own = agents.flatMap(u => targetDays(u.cplTargets))
    const wds = own.length ? await this.prisma.workingDay.findMany({ where: { date: { gte: dateOnly(own.reduce((t, x) => (x.from < t ? x.from : t), a.from)), lte: dateOnly(own.reduce((t, x) => (x.to > t ? x.to : t), a.to)) } } }) : []
    const wdMap = new Map(wds.map(w => [fmtDateOnly(w.date)!, w]))
    const today = todayIn(BUSINESS_TZ)
    for (const u of agents) {
      const hits = ruleHits(rules, {
        agentType: u.agentType, basic: num(u.basicSalary), target: targetFor(u.cplTargets, a.month), rate,
        from: a.from, to: a.to, today, working: a.datesFor(u.department),
        own: ownDays(u.cplTargets, d => dayTypeFor(wdMap.get(d), new Date(`${d}T00:00:00Z`).getUTCDay(), u.department) === 'WORKING_DAY'),
        joined: fmtDateOnly(u.dateOfJoining), left: u.isActive ? null : fmtDateOnly(u.inactiveSince), sales: sales.get(u.id) ?? new Map(),
      })
      if (!hits.length) continue
      out.set(u.id, hits)
      const e = a.entriesOf.get(u.id) ?? {}
      for (const h of hits) e[h.itemId] = (e[h.itemId] ?? 0) + h.amount
      a.entriesOf.set(u.id, e)
    }
    return out
  }


  // ── The payroll sheet ──────────────────────────────────────────────────────

  async sheet(m: string) {
    const month = this.month(m)
    const run = await this.prisma.payrollRun.findUnique({ where: { month }, include: { lines: true } })
    const payments = run ? await this.paymentsOf(run.id) : []
    const sheet = await (run && run.status !== 'draft' ? this.frozen(run, payments) : this.live(month, run, payments))
    // ended: the month's last day is behind us (Pakistan time), so its pay slips can be published
    return { ...sheet, publishedAt: run?.publishedAt ?? null, ended: todayIn(PKT_TZ) > sheet.period.to }
  }

  /** Payments made for a month, with who each one paid, its voucher and its slips. */
  private async paymentsOf(runId: string) {
    const payments = await this.prisma.payrollPayment.findMany({ where: { runId }, orderBy: { createdAt: 'asc' }, include: { people: true } })
    const voucherIds = payments.map(p => p.voucherId).filter((x): x is string => !!x)
    const [files, vouchers, accounts] = await Promise.all([
      this.prisma.accountingAttachment.findMany({ where: { attachableType: 'voucher', attachableId: { in: voucherIds } }, select: { id: true, attachableId: true, originalName: true, filePath: true, mimeType: true } }),
      this.prisma.voucher.findMany({ where: { id: { in: voucherIds } }, select: { id: true, voucherNumber: true, status: true } }),
      this.prisma.account.findMany({ where: { id: { in: payments.map(p => p.paymentAccountId) } }, select: { id: true, accountName: true } }),
    ])
    return payments.map(p => ({
      id: p.id, date: fmtDateOnly(p.date), method: p.method, methodLabel: PAY_METHOD_LABEL[p.method] ?? p.method,
      account: accounts.find(a => a.id === p.paymentAccountId)?.accountName ?? '', reference: p.reference, note: p.note,
      amount: num(p.amount), count: p.people.length, people: p.people.map(x => ({ userId: x.userId, amount: num(x.amount) })),
      voucher: vouchers.find(v => v.id === p.voucherId) ?? null, files: files.filter(f => f.attachableId === p.voucherId),
    }))
  }

  /** One person's last month, up to the day they leave, for a final settlement; extraTaxable is what else the settlement pays that is taxed. */
  async lastMonth(month: string, userId: string, left: string, extraTaxable: number) {
    const run = await this.prisma.payrollRun.findUnique({ where: { month } })
    const s = await this.live(this.month(month), run, [], { userId, left, extraTaxable })
    return { line: s.lines[0], columns: s.columns, settings: { ...s.settings, period: s.period, workingDays: s.workingDays } }
  }

  /**
   * Works the month out from today's data: attendance, profiles, columns and entries.
   * only = one person up to their last day (a final settlement), whether or not they are still active.
   */
  private async live(month: string, run: { overrides: Prisma.JsonValue; status: string; returnNote: string | null } | null, payments: Payment[], only?: { userId: string; left: string; extraTaxable: number }) {
    const S = await this.settings()
    const st = S.statutory!
    const { from, to } = periodOf(month, S.cycleStartDay)
    const today = todayIn(PKT_TZ)

    const wds = await this.prisma.workingDay.findMany({ where: { date: { gte: dateOnly(from), lte: dateOnly(to) } } })
    const wdMap = new Map(wds.map(w => [fmtDateOnly(w.date)!, w]))
    // The month's working days; a holiday for some departments only stays a working day here and is
    // taken out per person below, so FE staff off on an FE holiday are not marked absent or cut for it
    const dowOf = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay()
    const workingDates: string[] = []
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const wd = wdMap.get(d)
      if (dayTypeFor(wd, dowOf(d)) === 'WORKING_DAY' || partialHoliday(wd)) workingDates.push(d)
    }
    const datesByDept = new Map<string, string[]>()
    const datesFor = (dept: string | null) => {
      const k = dept ?? ''
      if (!datesByDept.has(k)) datesByDept.set(k, workingDates.filter(d => dayTypeFor(wdMap.get(d), dowOf(d), dept) === 'WORKING_DAY'))
      return datesByDept.get(k)!
    }

    // Settled people are paid by their final settlement: off its month when it carries that salary, and off every later one
    const settled = only ? [] : await this.prisma.payrollSettlement.findMany({ where: { status: 'approved', month: { lte: month } }, select: { userId: true, month: true, data: true, lastDay: true } })
    const rejoined = new Map((settled.length ? await this.prisma.user.findMany({ where: { id: { in: settled.map(s => s.userId) } }, select: { id: true, dateOfJoining: true } }) : []).map(u => [u.id, u.dateOfJoining]))
    const gone = settled.filter(s => (s.month < month || (s.data as any).line) && !((rejoined.get(s.userId) ?? new Date(0)) > s.lastDay)).map(s => s.userId)

    const users = await this.prisma.user.findMany({
      where: only ? { id: only.userId } : {
        role: { in: STAFF_ROLES },
        id: { notIn: [...(S.notOnPayroll ?? []), ...gone] },   // salary not applicable (Settings › Staff), or settled
        isActive: true,   // active staff only (user, 2026-12-14); a month already submitted keeps its own lines
        OR: [{ dateOfJoining: null }, { dateOfJoining: { lte: dateOnly(to) } }],
      },
      select: {
        id: true, displayName: true, userCode: true, role: true, department: true, managerType: true, agentType: true,
        dateOfJoining: true, inactiveSince: true, isActive: true, attendanceApplicable: true, cnic: true, fatherName: true, phone: true,
        basicSalary: true, punctualityAllowance: true, travellingAllowance: true, otherAllowance: true, cplTargets: true,
      },
    })
    const ids = users.map(u => u.id)

    const atts = await this.prisma.attendance.findMany({
      where: { userId: { in: ids }, date: { gte: dateOnly(from), lte: dateOnly(to) } },
      select: { userId: true, date: true, status: true, isLate: true, lateMinutes: true, halfDay: true, approvalStatus: true },
    })
    const days = new Map<string, Map<string, DayIn>>()
    for (const a of atts) {
      if (!days.has(a.userId)) days.set(a.userId, new Map())
      // Only approved attendance counts (user, 2026-12-12): a day still pending or rejected is paid as absent.
      // Late is what attendance recorded for the day, after the grace: worked out again from today's login time,
      // people on time in November counted as late every day
      days.get(a.userId)!.set(fmtDateOnly(a.date)!, a.approvalStatus !== 'approved' ? { status: 'ABSENT', minutes: null }
        : { status: a.status, minutes: a.isLate ? Math.max(a.lateMinutes ?? 0, 1) + S.late.spareMinutes : 0, half: a.halfDay })
    }

    const allItems = await this.items(true)
    const sums = await this.prisma.payrollEntry.groupBy({ by: ['userId', 'itemId'], where: { month, status: 'approved' }, _sum: { amount: true } })
    const entriesOf = new Map<string, Record<string, number>>()
    // A column switched off or deleted in Settings is neither shown nor counted
    const live = new Set(allItems.filter(i => i.isActive).map(i => i.id))
    const extraOf = new Map<string, { travelling?: number; other?: number; lateDock?: number }>()
    for (const s of sums) {
      if (!live.has(s.itemId)) continue
      const builtin = BUILTIN_ENTRY_ITEMS[s.itemId]
      if (builtin) {   // added to the built-in column, not a column of its own
        const e = extraOf.get(s.userId) ?? {}
        e[builtin] = (e[builtin] ?? 0) + num(s._sum.amount)
        extraOf.set(s.userId, e)
        continue
      }
      if (!entriesOf.has(s.userId)) entriesOf.set(s.userId, {})
      entriesOf.get(s.userId)![s.itemId] = num(s._sum.amount)
    }
    const autoOf = await this.autoAmounts({ month, from, to, users, live, entriesOf, datesFor })
    const columns: Column[] = allItems.filter(i => i.isActive && !BUILTIN_ENTRY_ITEMS[i.id])
      .map(i => ({ id: i.id, name: i.name, kind: i.kind, method: i.method, amount: num(i.amount), accountId: i.accountId, isActive: i.isActive, category: i.category, ...(i.expenseAccountId ? { expenseAccountId: i.expenseAccountId } : {}) }))
    const itemsIn: ItemIn[] = allItems.filter(i => i.isActive && i.kind !== 'info' && !BUILTIN_ENTRY_ITEMS[i.id]).map(i => ({ id: i.id, kind: i.kind as ItemIn['kind'], method: i.method, amount: num(i.amount), roles: i.roles, departments: i.departments, accountId: i.accountId }))
    const overrides = (run?.overrides ?? {}) as Record<string, Override>

    // Statutory items, only for the ones switched on
    const leftOn = (u: { isActive: boolean; inactiveSince: Date | null }) => (only ? only.left : u.isActive ? null : fmtDateOnly(u.inactiveSince) ?? null)
    const tax = live.has('payroll_item_income_tax')
      ? await taxSoFar(this.prisma, month, users.map(u => ({ id: u.id, joined: fmtDateOnly(u.dateOfJoining) ?? null, left: leftOn(u) })), st.tax) : null
    const due = live.has('payroll_item_loan') && !only ? await loansDue(this.prisma, month, ids) : null

    // Information columns: counts of each person's sales dated in the payroll month, and profile facts
    const infoCols = allItems.filter(i => i.isActive && i.kind === 'info')
    const sales = new Map<string, Record<string, number>>()
    if (infoCols.some(c => c.method.startsWith('sales_'))) {
      const where = { createdAt: dayRangeUtc(from, to, BUSINESS_TZ), status: { notIn: UNVERIFIED_STATUSES } }
      const [sent, started] = await Promise.all([
        this.prisma.customer.groupBy({ by: ['agentId', 'status'], where: { ...where, agentId: { in: ids } }, _count: { _all: true } }),
        this.prisma.customer.groupBy({ by: ['fronterId', 'status'], where: { ...where, fronterId: { in: ids } }, _count: { _all: true } }),
      ])
      for (const [id, r] of [...sent.map(r => [r.agentId, r] as const), ...started.map(r => [r.fronterId!, r] as const)]) {
        const m = sales.get(id) ?? {}
        m[r.status] = (m[r.status] ?? 0) + r._count._all
        sales.set(id, m)
      }
    }
    const count = (userId: string, statuses: string[] | null) => {
      const m = sales.get(userId) ?? {}
      return Object.entries(m).filter(([st]) => !statuses || statuses.includes(st)).reduce((t, [, n]) => t + n, 0)
    }
    const infoOf = (source: string, u: (typeof users)[number], line: Line): number | string => {
      switch (source) {
        case 'sales_submitted':        return count(u.id, null)
        case 'sales_pending':          return count(u.id, ['PENDING'])
        case 'sales_manager_approved': return count(u.id, ['APPROVED', 'FINAL_APPROVED', 'FINAL_DISAPPROVED'])
        case 'sales_final_approved':   return count(u.id, ['FINAL_APPROVED'])
        case 'sales_rejected':         return count(u.id, ['DISAPPROVED', 'FINAL_DISAPPROVED'])
        case 'joining_date':           return fmtDateOnly(u.dateOfJoining) ?? ''
        case 'leaving_date':           return u.isActive ? '' : fmtDateOnly(u.inactiveSince) ?? ''
        case 'cnic':                   return u.cnic ?? ''
        case 'father_name':            return u.fatherName ?? ''
        case 'phone':                  return u.phone ?? ''
        case 'per_day':                return Math.round(line.perDay)
        case 'total_package':          return Math.round(num(u.basicSalary) + num(u.punctualityAllowance) + num(u.travellingAllowance) + num(u.otherAllowance))
        default:                       return ''   // SHAPE_INFO ones are filled in shape()
      }
    }
    const applies = (c: { roles: string[]; departments: string[] }, u: { role: string; department: string | null }) =>
      (!c.roles.length || c.roles.includes(u.role)) && (!c.departments.length || (!!u.department && c.departments.includes(u.department)))

    const lines = users.map(u => { const line = computeLine({
        staff: {
          id: u.id, role: u.role, department: u.department,
          basic: num(u.basicSalary), punctuality: u.punctualityAllowance == null ? null : num(u.punctualityAllowance),
          travelling: num(u.travellingAllowance), other: num(u.otherAllowance),
          attendance: u.attendanceApplicable,
          joined: fmtDateOnly(u.dateOfJoining), left: leftOn(u),
        },
        workingDates: datesFor(u.department), days: days.get(u.id) ?? new Map(), today, settings: S, items: itemsIn,
        entries: entriesOf.get(u.id) ?? {}, override: only ? { ...overrides[u.id], excluded: false, held: false } : overrides[u.id], extra: extraOf.get(u.id),
        ...(tax || due ? { statutory: { slabs: tax?.slabs ?? [], so: tax?.so.get(u.id) ?? { taxable: 0, tax: 0, before: 0, after: 0 }, loans: due?.get(u.id) ?? [], extraTaxable: only?.extraTaxable } } : {}),
      })
      return {
        ...line,
        department: u.department, role: u.role, designation: u.managerType ?? u.agentType ?? ROLE_LABEL[u.role],
        auto: autoOf.get(u.id) ?? [],   // what the auto rules added, and why
        info: Object.fromEntries(infoCols.filter(c => applies(c, u)).map(c => [c.id, infoOf(c.method, u, line)])),
      }
    })

    return this.shape({
      month, status: run?.status ?? 'draft', returnNote: run?.returnNote ?? null, period: { from, to },
      workingDays: workingDates.length, upcomingDays: workingDates.filter(d => d > today).length,
      settings: S, columns, lines, payments, meta: {},
      taxYearMissing: tax && !tax.own ? tax.year : null,   // its slabs are not entered yet: an earlier year's are used
    })
  }

  /** A submitted or approved month: the numbers as they were frozen, with today's names and bank details. */
  private async frozen(run: Prisma.PayrollRunGetPayload<{ include: { lines: true } }>, payments: Payment[]) {
    const settings = run.settings as any
    const people = await this.people([...run.lines.map(l => l.userId), ...[run.submittedById, run.approvedById].filter((x): x is string => !!x)])
    return this.shape({
      month: run.month, status: run.status, returnNote: run.returnNote, period: settings.period,
      workingDays: settings.workingDays, upcomingDays: settings.upcomingDays ?? 0, settings,
      columns: run.columns as unknown as Column[],
      lines: run.lines.map(l => l.data as any),
      payments,
      meta: {
        submittedAt: run.submittedAt, approvedAt: run.approvedAt,
        submittedBy: people.get(run.submittedById ?? '')?.displayName ?? null, approvedBy: people.get(run.approvedById ?? '')?.displayName ?? null,
      },
      peopleCache: people,
    })
  }

  private async people(ids: string[]) {
    const rows = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, displayName: true, firstName: true, midName: true, lastName: true, userCode: true, email: true, bank: true, accountTitle: true, bankAccountNo: true, ibanNo: true },
    })
    return new Map(rows.map(r => [r.id, r]))
  }

  private async shape(s: {
    month: string; status: string; returnNote: string | null; period: { from: string; to: string }
    workingDays: number; upcomingDays: number; settings: PayrollSettings; columns: Column[]
    lines: (Line & { department: string | null; role: string; designation: string })[]
    payments: Payment[]; meta: Record<string, any>; peopleCache?: Map<string, any>; taxYearMissing?: number | null
  }) {
    const people = s.peopleCache ?? await this.people(s.lines.map(l => l.userId))
    const paidOf = new Map<string, number>()
    for (const p of s.payments) for (const x of p.people) paidOf.set(x.userId, (paidOf.get(x.userId) ?? 0) + x.amount)
    // Each person's voucher trail (user, 2026-12-14): entries booked with a voucher (an advance) and payments, a JV settling
    // the salary against a payable included. Never the salary journal approval posts: that is the expense, not a payment (user, 2026-12-18)
    const booked = await this.prisma.payrollEntry.findMany({ where: { month: s.month, voucherId: { not: null } }, select: { userId: true, voucherId: true } })
    const trail = await this.prisma.voucher.findMany({
      where: { id: { in: [...booked.map(e => e.voucherId), ...s.payments.map(p => p.voucher?.id)].filter((x): x is string => !!x) }, status: 'posted' },
      select: { id: true, voucherNumber: true }, orderBy: [{ date: 'asc' }, { voucherNumber: 'asc' }],
    })
    const vouchersOf = (userId: string) => {
      const ids = new Set([...booked.filter(e => e.userId === userId).map(e => e.voucherId),
        ...s.payments.filter(p => p.people.some(x => x.userId === userId)).map(p => p.voucher?.id)])
      return trail.filter(v => ids.has(v.id))
    }
    const missing = new Set<string>()
    const methodOf = new Map(s.columns.filter(c => c.kind === 'info').map(c => [c.id, c.method]))
    const lines = s.lines.map(l => {
      const p = people.get(l.userId)
      if (!p) missing.add(l.userId)
      const out = {
        ...l, info: (l as any).info as Record<string, number | string> | undefined, paid: r2(paidOf.get(l.userId) ?? 0), balance: l.excluded ? 0 : r2(l.net - (paidOf.get(l.userId) ?? 0)),
        name: (p && fullName(p)) || 'Unknown', userCode: p?.userCode ?? '', email: p?.email ?? null,
        bank: p?.bank ?? null, accountTitle: p?.accountTitle ?? null, accountNo: p?.bankAccountNo ?? null, iban: p?.ibanNo ?? null,
        vouchers: vouchersOf(l.userId),
      }
      // Information columns showing payments or bank details read them now, so a frozen month stays current too
      const fresh: Record<string, number | string> = { paid: out.paid, balance: out.balance, bank: out.bank ?? '', account_title: out.accountTitle ?? '', account_no: out.accountNo ?? '', iban: out.iban ?? '' }
      const info = out.info
      if (info) out.info = Object.fromEntries(Object.entries(info).map(([id, v]) => { const m = methodOf.get(id); return [id, m && SHAPE_INFO.includes(m) ? fresh[m] : v] }))
      return out
    }).sort((a, b) => byStaffOrder(staffKey(a), staffKey(b)))   // directors, managers, support, verifiers, fronters; by ID

    const now = (await this.settings()).statutory!
    const counted = lines.filter(l => !l.excluded)
    const sum = (f: (l: (typeof lines)[number]) => number) => r2(counted.reduce((t, l) => t + f(l), 0))
    const totals = {
      employees: counted.length, basicForMonth: sum(l => l.basicForMonth), punctuality: sum(l => l.punctuality),
      travelling: sum(l => l.travelling), other: sum(l => l.other), lateDock: sum(l => l.lateDock),
      gross: sum(l => l.gross), deductions: sum(l => l.deductions), net: sum(l => l.net),
      items: Object.fromEntries(s.columns.map(c => [c.id, sum(l => l.items[c.id] ?? 0)])),
      paid: r2(s.payments.reduce((t, p) => t + p.amount, 0)), paidCount: counted.filter(l => l.paid > 0 && l.balance <= 0).length,
      toPay: counted.filter(l => l.balance > 0).length, left: sum(l => Math.max(l.balance, 0)),
      employer: sum(l => Object.values(l.employer ?? {}).reduce((t, v) => t + v, 0)),
    }
    return {
      month: s.month, label: monthLabel(s.month), status: s.status, returnNote: s.returnNote, period: s.period,
      workingDays: s.workingDays, upcomingDays: s.upcomingDays, columns: s.columns,
      settings: { coreManagement: DEFAULT_SETTINGS.coreManagement, ...s.settings },   // a month sent before it was a setting
      features: { loans: !!now.loans?.on, settlement: !!now.settlement?.on },   // as set today, whatever month is open
      lines, totals, payments: s.payments, meta: s.meta, taxYearMissing: s.taxYearMissing ?? null,
      salaryMissing: lines.filter(l => l.salaryMissing && !l.excluded).map(l => ({ id: l.userId, name: l.name })),
    }
  }

  async setOverride(m: string, userId: string, b: Record<string, any>) {
    const month = this.month(m)
    await this.assertDraft(month)
    const run = await this.prisma.payrollRun.findUnique({ where: { month } })
    const all = { ...((run?.overrides ?? {}) as Record<string, Override>) }
    const cur = all[userId] ?? {}
    const next: Override = {
      extraPaidLeaves: V.int(b.extraPaidLeaves, 'Extra paid leaves', { min: 0, max: 31 }) ?? cur.extraPaidLeaves ?? 0,
      spareHalfDays: V.int(b.spareHalfDays, 'Spared half days', { min: 0, max: 31 }) ?? cur.spareHalfDays ?? 0,
      unpaidDays: V.int(b.unpaidDays, 'Unpaid days', { min: 0, max: 31 }) ?? cur.unpaidDays ?? 0,
      excluded: V.bool(b.excluded) ?? cur.excluded ?? false,
      held: V.bool(b.held) ?? cur.held ?? false,
    }
    // Left out and paid as arrears next month exclude each other: the one just switched on wins
    if (b.held === true) next.excluded = false
    if (b.excluded === true) next.held = false
    if (!next.extraPaidLeaves && !next.spareHalfDays && !next.unpaidDays && !next.excluded && !next.held) delete all[userId]
    else all[userId] = next
    await this.prisma.payrollRun.upsert({ where: { month }, update: { overrides: all }, create: { month, overrides: all } })
    return next
  }

  /** Every month that has been touched, newest first, for the history list. */
  /** Everyone who could be on the payroll, for Settings › Staff (salary applies or not). */
  /** all: inactive people too, for a final settlement made after someone left */
  async staff(all = false) {
    const rows = await this.prisma.user.findMany({
      where: { role: { in: STAFF_ROLES }, ...(all ? {} : { isActive: true }) },
      select: { isActive: true, id: true, displayName: true, userCode: true, role: true, department: true, managerType: true, agentType: true, basicSalary: true },
    })
    return rows.sort(byStaffOrder).map(u => ({ id: u.id, name: u.displayName, userCode: u.userCode, role: u.role, department: u.department, designation: u.managerType ?? u.agentType ?? ROLE_LABEL[u.role], basic: num(u.basicSalary), isActive: u.isActive }))
  }

  async history() {
    const runs = await this.prisma.payrollRun.findMany({ orderBy: { month: 'desc' }, select: { month: true, status: true, totals: true, submittedAt: true, approvedAt: true, submittedById: true, approvedById: true, voucherId: true, returnNote: true } })
    // Who sent and approved it, and its journal, for General Approval
    const people = await this.people(runs.flatMap(r => [r.submittedById, r.approvedById]).filter((x): x is string => !!x))
    const vouchers = await this.prisma.voucher.findMany({ where: { id: { in: runs.map(r => r.voucherId).filter((x): x is string => !!x) } }, select: { id: true, voucherNumber: true } })
    return runs.map(({ submittedById, approvedById, voucherId, ...r }) => ({
      ...r, label: monthLabel(r.month),
      submittedBy: people.get(submittedById ?? '')?.displayName ?? null, approvedBy: people.get(approvedById ?? '')?.displayName ?? null,
      journal: vouchers.find(v => v.id === voucherId)?.voucherNumber ?? null,
    }))
  }

  // ── Own pay slips (Profile) ────────────────────────────────────────────────

  /** A month shows on a person's profile once it is approved or they were paid for it, whichever comes first (user, 2026-12-17). */
  /** A month's pay slips reach the staff only once it is published, not on approval or payment (user, 2026-12-21). */
  private static PUBLISHED: Prisma.PayrollRunWhereInput = { publishedAt: { not: null } }

  /** One person's line of a month, with only what their slip needs: no one else's figures or payments. */
  private async ownSlip(userId: string, month: string) {
    const s = await this.sheet(month)
    const l = s.lines.find(x => x.userId === userId)
    if (!l || (l.excluded && !(l.paid > 0))) return null
    const { vouchers, employer, email, ...line } = l as typeof l & { vouchers?: unknown }
    void vouchers; void employer; void email
    // The journal and its accounts are the books', never on a slip
    const settings: any = { ...s.settings }
    for (const k of ['notOnPayroll', 'payableAccountId', 'rules', 'agentExpenseAccountId', 'staffExpenseAccountId', 'journalSides', 'journalAccounts', 'journalLines', 'journalDescriptions', 'statutory']) delete settings[k]
    const payments = s.payments.filter(p => p.people.some(x => x.userId === userId))
      .map(p => ({ id: p.id, date: p.date, methodLabel: p.methodLabel, reference: p.reference, people: p.people.filter(x => x.userId === userId) }))
    return { sheet: { month: s.month, label: s.label, status: s.status, period: s.period, settings, columns: s.columns.filter(c => c.kind !== 'employer'), payments }, line }
  }

  async mySlips(userId: string) {
    const runs = await this.prisma.payrollRun.findMany({ where: PayrollService.PUBLISHED, orderBy: { month: 'desc' }, select: { month: true } })
    const out: Record<string, unknown>[] = []
    // shortcut: works each month's sheet out in full; fine for a few years of months, keep a per-person summary if it gets slow
    for (const r of runs) {
      const slip = await this.ownSlip(userId, r.month)
      if (!slip) continue
      const l = slip.line
      out.push({ month: r.month, label: slip.sheet.label, basic: l.basic, present: l.present + l.upcoming, absent: l.absent + l.notEmployed, gross: l.gross, net: l.net, paid: l.paid, balance: l.balance })
    }
    return out
  }

  /** The person's own bonuses, fines, advances and arrears once they count (approved), newest first, for the Profile (user, 2026-12-23). */
  async myEntries(userId: string) {
    const rows = await this.prisma.payrollEntry.findMany({
      where: { userId, status: 'approved', item: { deletedAt: null } }, orderBy: { createdAt: 'desc' }, take: 300,
      select: { id: true, month: true, amount: true, note: true, createdAt: true, decidedAt: true, item: { select: { name: true, kind: true } } },
    })
    return rows.map(r => ({ id: r.id, date: todayIn(PKT_TZ, r.decidedAt ?? r.createdAt), month: r.month, label: monthLabel(r.month), type: r.item.name, earning: r.item.kind === 'earning', amount: num(r.amount), note: r.note }))
  }

  async mySlip(userId: string, m: string) {
    const month = this.month(m)
    const run = await this.prisma.payrollRun.findFirst({ where: { month, ...PayrollService.PUBLISHED }, select: { id: true } })
    const slip = run && await this.ownSlip(userId, month)
    if (!slip) throw new NotFoundException('No pay slip for that month yet.')
    return slip
  }

  /** Publish puts the month's pay slips on everyone's Profile once the month is over, approved or not (user, 2026-12-21). Unpublish hides them again. */
  async publish(m: string, on: boolean) {
    const month = this.month(m)
    if (on && !(await this.sheet(month)).ended) fail(`${monthLabel(month)} has not ended yet. Publish it after its last day.`)
    await this.prisma.payrollRun.upsert({ where: { month }, update: { publishedAt: on ? new Date() : null }, create: { month, publishedAt: on ? new Date() : null } })
    return this.sheet(month)
  }

  // ── Approval ───────────────────────────────────────────────────────────────

  /** The accountant (or a director/admin) freezes the month and sends it to the director. */
  async submit(actor: Actor, m: string) {
    // Admin or accountant submits; the director only approves or sends back (user, 2026-12-17)
    if (actor.role === Role.DIRECTOR) throw new ForbiddenException('The accountant or admin submits payroll; a director approves it.')
    const month = this.month(m)
    const run = await this.prisma.payrollRun.findUnique({ where: { month } })
    if (run && run.status !== 'draft') fail(`${monthLabel(month)} payroll has already been sent.`)
    const sheet = await this.live(month, run, [])   // payments are read live, so none are frozen into the lines
    if (!sheet.lines.some(l => !l.excluded && l.net > 0)) fail('There is nothing to pay this month.')
    const settings = { ...sheet.settings, period: sheet.period, workingDays: sheet.workingDays, upcomingDays: sheet.upcomingDays }
    const keep = (l: (typeof sheet.lines)[number]) => {
      // Names and bank details are left out: they stay encrypted on the user. Paid amounts are read live.
      const { name, userCode, email, bank, accountTitle, accountNo, iban, paid, balance, vouchers, ...numbers } = l
      void name; void userCode; void email; void bank; void accountTitle; void accountNo; void iban; void paid; void balance; void vouchers
      return numbers
    }
    await this.prisma.$transaction(async tx => {
      const saved = await tx.payrollRun.upsert({
        where: { month },
        update: { status: 'submitted', settings: settings as any, columns: sheet.columns as any, totals: sheet.totals as any, submittedById: actor.id, submittedAt: new Date(), returnNote: null },
        create: { month, status: 'submitted', settings: settings as any, columns: sheet.columns as any, totals: sheet.totals as any, submittedById: actor.id, submittedAt: new Date() },
      })
      await tx.payrollLine.deleteMany({ where: { runId: saved.id } })
      await tx.payrollLine.createMany({ data: sheet.lines.map(l => ({ runId: saved.id, userId: l.userId, data: keep(l) as any, net: l.net })) })
    })
    // No notification to the approvers: it waits in Approvals, General Approval, with a badge (user, 2026-12-17)
    return this.sheet(month)
  }

  /** The director sends it back to the accountant with a reason; it becomes a draft again. */
  async sendBack(actor: Actor, m: string, note: unknown) {
    if (!canApprove(actor)) throw new ForbiddenException('Only a director or admin can send payroll back.')
    const month = this.month(m)
    const reason = V.str(note, 'Reason', { required: true, max: 500 })!
    const run = await this.prisma.payrollRun.findUnique({ where: { month } })
    if (run?.status !== 'submitted') fail('Only payroll waiting for approval can be sent back.')
    await this.prisma.$transaction([
      this.prisma.payrollLine.deleteMany({ where: { runId: run.id } }),
      this.prisma.payrollRun.update({ where: { id: run.id }, data: { status: 'draft', returnNote: reason, settings: Prisma.DbNull, columns: Prisma.DbNull, totals: Prisma.DbNull } }),
    ])
    await this.tell([run.submittedById !== actor.id ? run.submittedById : null], 'Payroll sent back', `${monthLabel(month)} payroll was sent back: ${reason}`, month)
    return this.sheet(month)
  }

  /**
   * Undoes a wrong approval, after a red are-you-sure popup (user, 2026-12-17): the salary journal comes out of
   * the books, the held salaries added to next month go, and the month is a draft again to be changed, sent and
   * approved once more.
   */
  async undoApproval(actor: Actor, m: string) {
    if (!canApprove(actor)) throw new ForbiddenException('Only a director or admin can undo an approval.')
    const month = this.month(m)
    const run = await this.prisma.payrollRun.findUnique({ where: { month } })
    if (run?.status !== 'approved') fail('Only approved payroll can be undone.')
    const label = monthLabel(month)
    const arrears = { month: addMonths(`${month}-01`, 1).slice(0, 7), itemId: ARREARS_ITEM, note: `Salary of ${label} (held)` }
    if (await this.prisma.payrollEntry.count({ where: arrears })) await this.assertDraft(arrears.month)
    await this.prisma.$transaction(async tx => {
      await tx.payrollRun.update({ where: { id: run.id }, data: {
        status: 'draft', returnNote: 'Approval undone. Make the changes and send it again.', settings: Prisma.DbNull, columns: Prisma.DbNull, totals: Prisma.DbNull,
        approvedById: null, approvedAt: null, voucherId: null,
      } })
      await tx.payrollLine.deleteMany({ where: { runId: run.id } })
      await tx.payrollEntry.deleteMany({ where: arrears })
      if (run.voucherId) await this.acc.vouchersDeleteIn(tx, [run.voucherId])
    })
    await this.tell([run.submittedById !== actor.id ? run.submittedById : null], 'Payroll approval undone', `${label} payroll is open again for changes.`, month)
    return this.sheet(month)
  }

  /** Found by name, since codes differ between charts (an older chart had 571000003 as Overtime Allowances). */
  private async account(name: string) {
    const a = await this.prisma.account.findFirst({ where: { accountName: { equals: name, mode: 'insensitive' }, isPosting: true, isActive: true }, orderBy: { accountCode: 'asc' }, select: { id: true } })
    if (!a) fail(`Add an active "${name}" account to the chart of accounts first.`)
    return a.id
  }

  /** The director (or admin) approves: the salary journal (salaryJournal, below) posts to Accounting. */
  async approve(actor: Actor, m: string) {
    if (!canApprove(actor)) throw new ForbiddenException('Only a director or admin can approve payroll.')
    const month = this.month(m)
    const run = await this.prisma.payrollRun.findUnique({ where: { month }, include: { lines: true } })
    if (run?.status !== 'submitted') fail('Only payroll waiting for approval can be approved.')
    const settings = run.settings as any
    // Salaries held this month are added to next month as arrears, so next month must still be open
    const next = addMonths(`${month}-01`, 1).slice(0, 7)
    const held = run.lines.map(l => l.data as any).filter(d => d.held && d.net > 0)
    if (held.length) {
      const nextRun = await this.prisma.payrollRun.findUnique({ where: { month: next }, select: { status: true } })
      if (nextRun && nextRun.status !== 'draft') fail(`${monthLabel(next)} payroll has already been sent, so the held salaries cannot be added to it as arrears.`)
    }
    const { lines: drafted, label } = await this.salaryJournal(run)
    const lines = drafted.map(({ accountId, debit, credit, description }) => ({ accountId, debit, credit, description }))
    // Taken first, so two clicks or two directors at once cannot post the journal twice
    const taken = await this.prisma.payrollRun.updateMany({ where: { id: run.id, status: 'submitted' }, data: { status: 'approved', approvedById: actor.id, approvedAt: new Date() } })
    if (!taken.count) fail('Only payroll waiting for approval can be approved.')
    let voucher: Awaited<ReturnType<AccountingService['vouchersStore']>> | undefined
    try {
      voucher = await this.acc.vouchersStore(actor.id, {
        formType: 'journal', date: settings.period.to, currency: 'PKR', memo: `Payroll for ${label}`, referenceNumber: `PAYROLL-${month}`, lines,
      })
      await this.prisma.$transaction([
        this.prisma.payrollEntry.createMany({ data: held.map(d => ({ month: next, userId: d.userId, itemId: ARREARS_ITEM, amount: d.net, note: `Salary of ${label} (held)`, createdById: actor.id })) }),
        this.prisma.payrollRun.update({ where: { id: run.id }, data: { voucherId: voucher.id } }),
      ])
    } catch (e) {   // nothing half done: the journal goes and the month waits for approval again
      const id = voucher?.id
      if (id) await this.prisma.$transaction(tx => this.acc.vouchersDeleteIn(tx, [id])).catch(() => {})
      await this.prisma.payrollRun.update({ where: { id: run.id }, data: { status: 'submitted', approvedById: null, approvedAt: null } })
      throw e
    }
    await this.tell([run.submittedById !== actor.id ? run.submittedById : null], 'Payroll approved',
      `${label} payroll is approved. Salary journal ${voucher.voucherNumber ?? ''} is posted: salaries to Salaries Payable, advances taken off.`, month)
    return this.sheet(month)
  }

  /** The salary journal for the director to check before approving (user, 2026-12-17): the same lines approval posts. */
  async journalPreview(m: string) {
    const month = this.month(m)
    const run = await this.prisma.payrollRun.findUnique({ where: { month }, include: { lines: true } })
    if (run?.status !== 'submitted') fail('Only payroll waiting for approval has a journal to check.')
    const { lines, edited } = await this.salaryJournal(run)
    const accounts = await this.prisma.account.findMany({ where: { id: { in: lines.map(l => l.accountId) } }, select: { id: true, accountCode: true, accountName: true } })
    // Code and name in their own cells (user, 2026-12-18)
    const named = lines.map(l => { const a = accounts.find(x => x.id === l.accountId); return { ...l, accountCode: a?.accountCode ?? '', accountName: a?.accountName ?? '' } })
    return { date: (run.settings as any)?.period?.to ?? null, lines: named, edited }
  }

  /**
   * Saves the journal of a month waiting for approval (user, 2026-12-18): ledgers, amounts, descriptions and
   * extra lines, except the salary expense lines, whose account and amount come from the sheet. It must balance.
   * { reset: true } goes back to the journal worked out from the sheet.
   */
  async setJournal(m: string, b: Record<string, any>) {
    const month = this.month(m)
    const run = await this.prisma.payrollRun.findUnique({ where: { month }, include: { lines: true } })
    if (run?.status !== 'submitted') fail('Only payroll waiting for approval has a journal to change.')
    const settings = { ...(run.settings as any) }
    delete settings.journalLines; delete settings.journalDescriptions
    if (b.reset) delete settings.journalAccounts
    else {
      if (!Array.isArray(b.lines) || b.lines.length > 200) fail('Send the journal lines.')
      const base = (await this.salaryJournal({ ...run, settings })).lines.filter(l => l.locked)
      const lockedKeys = new Set(base.map(l => l.key))
      const descriptions: Record<string, string> = {}
      const lines: { accountId: string; description: string; debit: number; credit: number }[] = []
      for (const [i, raw] of (b.lines as Record<string, any>[]).entries()) {
        const description = V.str(raw.description, `Line ${i + 1} description`, { max: 200 })?.trim() ?? ''
        if (raw.key && lockedKeys.has(raw.key)) { descriptions[raw.key] = description; continue }
        const debit = r2(Number(raw.debit) || 0), credit = r2(Number(raw.credit) || 0)
        if (!debit && !credit) continue   // a blank row
        if (debit < 0 || credit < 0) fail(`Line ${i + 1}: amounts cannot be below zero.`)
        if (debit && credit) fail(`Line ${i + 1}: put the amount on the debit or the credit side, not both.`)
        lines.push({ accountId: V.str(raw.accountId, `Line ${i + 1} account`, { required: true })!, description, debit, credit })
      }
      const ids = [...new Set(lines.map(l => l.accountId))]
      if ((await this.prisma.account.count({ where: { id: { in: ids }, isPosting: true, isActive: true } })) !== ids.length) fail('Pick an active account that takes entries on every line.')
      const total = (side: 'debit' | 'credit') => r2([...base, ...lines].reduce((s, l) => s + l[side], 0))
      if (total('debit') !== total('credit')) fail(`The journal does not balance: debit ${total('debit').toLocaleString('en-US', { minimumFractionDigits: 2 })}, credit ${total('credit').toLocaleString('en-US', { minimumFractionDigits: 2 })}.`)
      settings.journalLines = lines; settings.journalDescriptions = descriptions
      delete settings.journalAccounts   // the saved lines carry their ledgers
    }
    await this.prisma.payrollRun.update({ where: { id: run.id }, data: { settings } })
    return this.journalPreview(month)
  }

  private async tell(userIds: (string | null | undefined)[], title: string, body: string, month: string) {
    for (const id of new Set(userIds.filter((x): x is string => !!x))) {
      await this.notifications.create({ userId: id, title, body, type: 'SYSTEM', data: { kind: 'payroll_run', month } }).catch(() => {})
      pushToUser(id, 'notification', { title, body })
    }
  }

  /**
   * Expense (management or non management salaries, by the profile's department) = net pay + deductions that go to their own account (an advance
   * clears Advances to Employees); Salaries Payable = net pay, which the payments made so far are set against.
   * Late docks, fines and other deductions with no account simply lower the expense.
   */
  async salaryJournal(run: { month: string; columns: Prisma.JsonValue; settings: Prisma.JsonValue; lines: { data: Prisma.JsonValue }[] }) {
    const columns = run.columns as unknown as Column[]
    const settings = run.settings as any
    const month = run.month
    const { agent: agentExp, staff: staffExp, payable } = await this.journalAccounts()
    // Ledgers changed for this month's journal before approval (user, 2026-12-18); the salary expense never changes here
    const swap = (id: string): string => settings.journalAccounts?.[id] ?? id
    // Columns with their own account: a deduction is credited there, an earning debited there instead of
    // the salary expense. Kept signed: credit positive, debit negative.
    const toAccount = new Map<string, number>()
    const post = (id: string | null | undefined, v: number) => { if (id && v) toAccount.set(id, (toAccount.get(id) ?? 0) + v) }
    const ruleAcc = (k: string): string | null => settings.rules?.[k]?.accountId ?? null
    // A deduction is credited and an earning debited, unless its side was changed in Payroll Settings (user, 2026-12-18)
    const signOf = (k: string, kind: string) => ((settings.journalSides?.[k] ?? usualSide(kind)) === 'credit' ? 1 : -1)
    let agent = 0, staff = 0, net = 0
    for (const l of run.lines) {
      const d = l.data as any
      const held = d.held && d.net > 0
      if (!counts(d)) continue
      // Held: the net pay is next month's arrears, but what was taken off it (an advance) is cleared this month
      const pay = held ? 0 : d.net
      let own = 0
      for (const c of columns) {
        const v = Number(d.items?.[c.id] ?? 0)
        if (!c.accountId || !v || c.kind === 'info') continue
        const signed = v * signOf(c.id, c.kind)
        own += signed; post(c.accountId, signed)
      }
      for (const k of BUILTIN_SALARY) {
        const signed = Number(d[k] ?? 0) * signOf(k, BUILTIN_KIND[k])
        if (ruleAcc(k) && signed) { own += signed; post(ruleAcc(k), signed) }
      }
      // What the company pays on top (Phase 7): charged to its own expense account and owed on its payable, never part of the pay
      for (const c of columns.filter(c => c.kind === 'employer')) {
        const v = Number(d.employer?.[c.id] ?? 0)
        post(c.accountId, v); post(c.expenseAccountId, -v)
      }
      const expense = pay + own
      // Management is the profile's department; with none filled in, anyone but an agent (user, 2026-12-18)
      if (d.department ? d.department === 'Management' : d.role !== Role.AGENT) staff += expense; else agent += expense
      net += pay
    }
    // key: the ledger before any change for this month, so a change can be made again or put back
    const lines: { accountId: string; debit: number; credit: number; description: string; key: string; locked: boolean }[] = []
    const add = (key: string, amount: number, description: string, side: 'debit' | 'credit', locked = false) => {
      const a = r2(amount)
      if (!a) return
      const flip = a < 0 ? (side === 'debit' ? 'credit' : 'debit') : side
      lines.push({ accountId: locked ? key : swap(key), debit: flip === 'debit' ? Math.abs(a) : 0, credit: flip === 'credit' ? Math.abs(a) : 0, description, key, locked })
    }
    const label = monthLabel(month)
    add(staffExp, staff, `${JOURNAL_LABEL.staff}, ${label}`, 'debit', true)
    add(agentExp, agent, `${JOURNAL_LABEL.agent}, ${label}`, 'debit', true)
    add(payable, net, `Salaries payable, ${label}`, 'credit')
    const namesOn = (id: string) => [...columns.filter(c => c.accountId === id || c.expenseAccountId === id).map(c => c.name),
      ...Object.keys(BUILTIN_NAME).filter(k => ruleAcc(k) === id).map(k => settings.labels?.[k] ?? BUILTIN_NAME[k])]
    for (const [accountId, v] of toAccount) add(accountId, v, `${namesOn(accountId).join(', ')}, ${label}`, 'credit')
    // The journal as changed before approval (user, 2026-12-18): the salary expense lines stay worked out from the
    // sheet (only their description can change); every other line is the one saved, amounts and rows included.
    const edited = settings.journalLines as { accountId: string; description: string; debit: number; credit: number }[] | undefined
    const desc: Record<string, string> = settings.journalDescriptions ?? {}
    const locked = lines.filter(l => l.locked).map(l => ({ ...l, description: desc[l.key] ?? l.description }))
    const rest = edited ? edited.map((l, i) => ({ ...l, key: `line-${i}`, locked: false })) : lines.filter(l => !l.locked)
    return { lines: [...locked, ...rest], label, edited: !!edited }
  }

  // ── Payments ───────────────────────────────────────────────────────────────

  paymentAccounts() {
    return this.prisma.account.findMany({
      where: { isPosting: true, isActive: true, OR: [{ level3: { in: BANK_CASH } }, { level4: { in: BANK_CASH } }] },
      select: { id: true, accountCode: true, accountName: true, level3: true }, orderBy: { accountCode: 'asc' },
    })
  }

  /** The GL payroll is linked to: approval credits it and payments take salaries off it. "Salaries Payable" until one is picked. */
  async payableAccount() {
    const S = await this.settings()
    const picked = S.payableAccountId
      ? await this.prisma.account.findFirst({ where: { id: S.payableAccountId, isPosting: true, isActive: true }, select: { id: true } })
      : null
    return { id: picked?.id ?? await this.account(ACCOUNTS.payable) }
  }

  setPayableAccount(b: Record<string, any>) {
    return this.setJournalAccount({ key: 'payable', accountId: b.accountId }).then(r => ({ id: r.payable }))
  }

  /** The salary journal's accounts (Payroll Settings, user 2026-12-18): picked ones, else found by name. */
  async journalAccounts() {
    const S = await this.settings()
    const pick = async (id: string | null | undefined, name: string) =>
      (id && (await this.prisma.account.findFirst({ where: { id, isPosting: true, isActive: true }, select: { id: true } }))?.id) || this.account(name)
    const [agent, staff, payable] = await Promise.all([
      pick(S.agentExpenseAccountId, ACCOUNTS.agent), pick(S.staffExpenseAccountId, ACCOUNTS.staff), pick(S.payableAccountId, ACCOUNTS.payable),
    ])
    // Kept by id from then on, so renaming one in the chart of accounts does not break the link
    if (!S.agentExpenseAccountId || !S.staffExpenseAccountId || !S.payableAccountId) {
      await this.patchSettings({ agentExpenseAccountId: S.agentExpenseAccountId ?? agent, staffExpenseAccountId: S.staffExpenseAccountId ?? staff, payableAccountId: S.payableAccountId ?? payable })
    }
    return { agent, staff, payable }
  }

  /** Settings, Statutory: the switches and their columns change together. */
  async patchStatutory(statutory: PayrollSettings['statutory'], columns: (tx: Prisma.TransactionClient) => Promise<void>) {
    const value = JSON.stringify({ ...(await this.settings()), statutory })
    await this.prisma.$transaction(async tx => {
      await columns(tx)
      await tx.appSetting.upsert({ where: { key: SETTINGS_KEY }, update: { value }, create: { key: SETTINGS_KEY, value } })
    })
  }

  private async patchSettings(patch: Partial<PayrollSettings>) {
    const value = JSON.stringify({ ...(await this.settings()), ...patch })
    await this.prisma.appSetting.upsert({ where: { key: SETTINGS_KEY }, update: { value }, create: { key: SETTINGS_KEY, value } })
  }

  /**
   * Every line of the salary journal for Payroll Settings (user, 2026-12-18): the salary lines, then each column
   * that has its own account, so one linked later shows by itself. The salary lines keep their side: salaries are
   * an expense owed to people, and the entry would not balance the other way.
   */
  async journalSetup() {
    const [ids, S, items] = await Promise.all([this.journalAccounts(), this.settings(), this.items()])
    const own = (['staff', 'agent', 'payable'] as const).map(k => ({ key: k as string, label: JOURNAL_LABEL[k], side: k === 'payable' ? 'credit' : 'debit', accountId: ids[k], type: k === 'payable' ? 'liability' : 'expense', fixedSide: true }))
    const row = (key: string, label: string, kind: string, accountId: string) => ({ key, label, side: S.journalSides?.[key] ?? usualSide(kind), accountId, type: null, fixedSide: false })
    return [...own,
      ...items.filter(i => i.isActive && i.accountId && i.kind !== 'info').map(i => row(i.id, i.name, i.kind, i.accountId!)),
      ...BUILTIN_SALARY.filter(k => S.rules?.[k]?.accountId && columnOn(S, k)).map(k => row(k, S.labels?.[k] ?? BUILTIN_NAME[k], BUILTIN_KIND[k], S.rules![k]!.accountId!)),
    ]
  }

  /** Changes a line's account or side. The columns apply to months sent for approval afterwards, as their other settings do. */
  async setJournalLine(b: Record<string, any>) {
    const line = (await this.journalSetup()).find(l => l.key === b.key)
    if (!line) fail('That line is not on the salary journal.')
    if (b.side !== undefined) {
      if (line.fixedSide) fail('The salary expense is always debit and salaries payable credit, or the entry would not balance.')
      const side = V.oneOf(b.side, 'Side', ['debit', 'credit'], { required: true }) as 'debit' | 'credit'
      await this.patchSettings({ journalSides: { ...(await this.settings()).journalSides, [line.key]: side } })
    } else if (line.fixedSide) await this.setJournalAccount(b)
    else {
      const id = V.str(b.accountId, 'GL account', { required: true })!
      const a = await this.prisma.account.findUnique({ where: { id }, select: { isPosting: true, isActive: true } })
      if (!a?.isPosting || !a.isActive) fail('Pick an active account that takes entries.')
      const rules = (await this.settings()).rules ?? {}
      const k = line.key as BuiltinSalary
      if (rules[k]) await this.patchSettings({ rules: { ...rules, [k]: { ...rules[k]!, accountId: id } } })
      else await this.prisma.payrollItem.update({ where: { id: line.key }, data: { accountId: id } })
    }
    return this.journalSetup()
  }

  async setJournalAccount(b: Record<string, any>) {
    const key = V.oneOf(b.key, 'Journal line', ['agent', 'staff', 'payable'], { required: true }) as 'agent' | 'staff' | 'payable'
    const id = V.str(b.accountId, 'GL account', { required: true })!
    const a = await this.prisma.account.findUnique({ where: { id }, select: { isPosting: true, isActive: true, accountType: true } })
    if (!a?.isPosting || !a.isActive) fail('Pick an active account that takes entries.')
    if (key === 'payable' && a.accountType !== 'liability') fail('Pick a liability account, like Salaries Payable.')
    if (key !== 'payable' && a.accountType !== 'expense') fail('Pick an expense account, like Agent Salaries.')
    const field = { agent: 'agentExpenseAccountId', staff: 'staffExpenseAccountId', payable: 'payableAccountId' }[key]
    await this.patchSettings({ [field]: id })
    return this.journalAccounts()
  }

  /**
   * Pays one person or many through a Record Transaction entry (user, 2026-12-14): a bank payment, cash
   * payment or journal entry that takes off the payroll GL exactly what the people picked are paid, with the slips attached.
   */
  async pay(actor: Actor, m: string, b: Record<string, any>) {
    const month = this.month(m)
    const label = monthLabel(month)
    const rs = (n: number) => `PKR ${n.toLocaleString('en-US')}`
    // Payments do not wait for approval. Each person gets what is typed for them, up to what is left of their net pay
    // (their full balance, or part of it: user, 2026-12-14)
    const v = (b.voucher ?? {}) as Record<string, any>
    return this.prisma.$transaction(async tx => {
      // One salary payment for a month at a time: two "Pay" clicks serialize here, so the second reads
      // the first's committed payment and can no longer pay a person more than their net balance.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'payroll-pay:' + month})::bigint)`
      const sheet = await this.sheet(month)
      const lineOf = new Map(sheet.lines.map(l => [l.userId, l]))
      // An edited voucher replaces what it paid before, so that is owed again while checking
      const old = b.replaces ? await this.recordedBy(String(b.replaces)) : null
      const back = (userId: string) => (old?.payment?.run.month === month ? num(old.payment.people.find(p => p.userId === userId)?.amount) : 0)
      const list: any[] = Array.isArray(b.people) ? b.people : []
      if (!list.length) fail('Pick who is being paid.')
      if (new Set(list.map(x => String(x?.userId))).size !== list.length) fail('An employee is picked twice.')
      const people = list.map(x => {
        const l = lineOf.get(String(x?.userId))
        const left = l ? r2(l.balance + back(l.userId)) : 0
        if (!l || left <= 0) fail(`${l?.name ?? 'One of the employees picked'} has nothing left to be paid for ${label}.`)
        const amount = Math.round(V.num(x.amount, `Amount for ${l.name}`, { required: true, min: 1 })!)   // whole rupees, like the sheet
        if (amount > left + 0.01) fail(`${l.name} is owed ${rs(left)} for ${label}, less than ${rs(amount)}.`)
        return { userId: l.userId, name: l.name, amount }
      })
      const amount = r2(people.reduce((t, p) => t + p.amount, 0))

      const gl = (await this.payableAccount()).id
      const { existing, form, vLines } = await this.onGl(gl, b, amount)
      if (existing && existing.id !== b.replaces && await tx.payrollPayment.findFirst({ where: { voucherId: existing.id }, select: { id: true } })) fail('That entry already pays salaries.')
      if (b.check) return { ok: true }   // checked before the Inbox posts its entry

      // An edited voucher's old payment and column entries go, then the new payment is written (was old.drop)
      if (old?.payment) await tx.payrollPayment.delete({ where: { id: old.payment.id } })
      if (old && b.replaces) await tx.payrollEntry.deleteMany({ where: { voucherId: String(b.replaces) } })

      const voucher = existing ?? await this.acc.vouchersStore(actor.id, {
        ...v, memo: String(v.memo ?? '').trim() || `Salary ${label}, ${people.length === 1 ? people[0].name : `${people.length} employees`}`,
      }, { tx })
      if (!existing) await this.acc.attachFiles([voucher.id], v.attachments, actor.id, tx)
      // What the payment list shows: how it was paid, and the bank or cash account (for a journal, the account credited)
      const pm = existing ? existing.paymentMethod : v.paymentMethod
      const method = form === 'journal' ? 'journal' : pm === 'cash' || voucher.voucherType === 'CPV' ? 'cash' : pm === 'online' ? 'online_transfer' : pm === 'other' ? 'other' : 'bank_transfer'
      const creditLine = existing
        ? existing.lines.find(l => Number(l.creditPkr) > 0 && l.accountId !== gl)?.accountId
        : vLines.find(l => Number(l.credit || 0) > 0 && l.accountId !== gl)?.accountId
      const paymentAccountId = form === 'journal' ? creditLine ?? gl : (existing ? existing.paymentAccountId : v.paymentAccountId)
      const run = await tx.payrollRun.upsert({ where: { month }, update: {}, create: { month } })
      const payment = await tx.payrollPayment.create({
        data: {
          runId: run.id, date: voucher.date, method, paymentAccountId, reference: voucher.referenceNumber ?? null, amount, note: null, voucherId: voucher.id, createdById: actor.id,
          people: { create: people.map(p => ({ userId: p.userId, amount: p.amount })) },
        },
      })
      return { id: payment.id, count: people.length, amount, voucherNumber: voucher.voucherNumber }
    }, { timeout: 60000 })
  }

  /**
   * What an entry puts on a payroll-linked account (debit less credit), checked against what the employees picked
   * add up to (user, 2026-12-14). The entry is new (Record Transaction) or already posted (the WhatsApp Inbox posts first).
   */
  private async onGl(gl: string, b: Record<string, any>, total: number) {
    const existing = b.voucherId ? await this.prisma.voucher.findUnique({ where: { id: String(b.voucherId) }, include: { lines: true } }) : null
    if (b.voucherId && existing?.status !== 'posted') fail('That entry is not posted.')
    const v = (b.voucher ?? {}) as Record<string, any>
    const form = existing ? (existing.voucherType === 'JV' ? 'journal' : 'expense') : V.oneOf(v.formType, 'Payment type', ['expense', 'journal'], { required: true })!
    if (!existing && (v.currency ?? 'PKR') !== 'PKR') fail('Payroll is paid in PKR.')
    const vLines: Record<string, any>[] = Array.isArray(v.lines) ? v.lines : []
    const onGl = existing
      ? r2(existing.lines.filter(l => l.accountId === gl).reduce((t, l) => t + Number(l.debitPkr) - Number(l.creditPkr), 0))
      : r2(vLines.filter(l => l?.accountId === gl).reduce((t, l) => t + (form === 'journal' ? Number(l.debit || 0) - Number(l.credit || 0) : Number(l.amount || 0)), 0))
    if (Math.abs(onGl - r2(total)) > 0.01) {
      const name = (await this.prisma.account.findUnique({ where: { id: gl }, select: { accountName: true } }))?.accountName ?? 'the payroll account'
      const rs = (n: number) => `PKR ${n.toLocaleString('en-US')}`
      fail(`The employees add up to ${rs(r2(total))}, but the entry puts ${rs(onGl)} on ${name}. They must match.`)
    }
    return { existing, form, vLines }
  }

  /** What payroll recorded against an Accounting voucher: a salary payment, or column entries (an advance). */
  private async findRecorded(voucherId: string) {
    const [payment, entries] = await Promise.all([
      this.prisma.payrollPayment.findFirst({ where: { voucherId }, include: { people: true, run: { select: { month: true } } } }),
      this.prisma.payrollEntry.findMany({ where: { voucherId } }),
    ])
    return { payment, entries }
  }

  /** The same, with the writes that remove it (entries only while their month is still a draft). */
  private async recordedBy(voucherId: string) {
    const r = await this.findRecorded(voucherId)
    for (const m of new Set(r.entries.map(e => e.month))) await this.assertDraft(m)
    return { ...r, drop: [
      ...(r.payment ? [this.prisma.payrollPayment.delete({ where: { id: r.payment.id } })] : []),
      ...(r.entries.length ? [this.prisma.payrollEntry.deleteMany({ where: { voucherId } })] : []),
    ] }
  }

  /** For editing a voucher in Accounting (user, 2026-12-14): who it paid or booked, for which month. */
  async byVoucher(voucherId: string) {
    const { payment, entries } = await this.findRecorded(voucherId)
    if (payment) return { kind: 'salary', month: payment.run.month, people: payment.people.map(p => ({ userId: p.userId, amount: num(p.amount) })) }
    if (entries.length) return { kind: 'entry', month: entries[0].month, itemId: entries[0].itemId, note: entries[0].note, people: entries.map(e => ({ userId: e.userId, amount: num(e.amount), month: e.month })) }
    return { kind: null }
  }

  /** An edited voucher no longer on a payroll ledger: what it paid or booked is taken off payroll. */
  async unlinkVoucher(voucherId: string) {
    const { drop } = await this.recordedBy(voucherId)
    if (drop.length) await this.prisma.$transaction(drop)
    return { ok: true }
  }

  /** A column's own account: set on the column, or for a built-in one in Settings. */
  private async itemAccount(item: { id: string; name: string; accountId: string | null; builtin?: string }) {
    const id = await this.glOf(item)
    if (!id) fail(`${item.name} has no account of its own.`)
    return id!
  }

  /** The column's own GL, if it has one. */
  private async glOf(item: { accountId: string | null; builtin?: string }) {
    return (item.builtin ? (await this.settings()).rules?.[item.builtin as BuiltinSalary]?.accountId : item.accountId) ?? null
  }

  /** The accounts payroll is linked to, so Record Transaction knows when to ask which employees an entry is for
   *  (user, 2026-12-14): the salary GL, and each column with its own account. */
  async links() {
    const [gl, items, S] = await Promise.all([this.payableAccount(), this.items(), this.settings()])
    const today = todayIn(PKT_TZ), cur = `${today.slice(0, 7)}-01`
    const months = [addMonths(cur, 1), cur, addMonths(cur, -1), addMonths(cur, -2)].map(d => d.slice(0, 7))
    return {
      payableGlId: gl.id,
      salaryMonth: months.find(x => periodOf(x, S.cycleStartDay).to < today),   // the latest cycle that has ended
      entryMonth: months.find(x => periodOf(x, S.cycleStartDay).from <= today && today <= periodOf(x, S.cycleStartDay).to),   // the one running
      items: items.filter(i => i.isActive && i.kind !== 'info')
        .map(i => ({ itemId: i.id, name: i.name, accountId: (i as any).builtin ? S.rules?.[(i as any).builtin as BuiltinSalary]?.accountId ?? null : i.accountId }))
        .filter(i => i.accountId),
    }
  }

  /** The employees on a month's payroll: those still owed salary (mode salary), or everyone (an entry).
   *  except: a salary voucher being edited (user, 2026-12-17): what it paid counts as still owed, so its people stay listed. */
  async payable(m: string, mode?: string, except?: string) {
    const month = this.month(m)
    const [sheet, mine] = await Promise.all([this.sheet(month), except ? this.findRecorded(String(except)).then(r => r.payment) : null])
    const back = new Map(mine?.run.month === month ? mine.people.map(p => [p.userId, num(p.amount)]) : [])
    return {
      month, label: sheet.label,
      people: sheet.lines.map(l => ({ ...l, balance: r2(l.balance + (back.get(l.userId) ?? 0)) }))
        .filter(l => !l.excluded && (mode === 'entry' || l.balance > 0))
        .map(l => ({ userId: l.userId, userCode: l.userCode, name: l.name, department: l.department, balance: l.balance })),
    }
  }

  /** Adds payment slips to a payment made earlier. */
  async attach(actor: Actor, paymentId: string, files: unknown) {
    const p = await this.prisma.payrollPayment.findUnique({ where: { id: paymentId } })
    if (!p?.voucherId) throw new NotFoundException('Payment not found.')
    await this.acc.attachFiles([p.voucherId], files, actor.id)
    return { ok: true }
  }

  /** Undoes a payment: its voucher is reversed in Accounting and the people on it are unpaid again. */
  async undoPayment(actor: Actor, paymentId: string) {
    const p = await this.prisma.payrollPayment.findUnique({ where: { id: paymentId } })
    if (!p) throw new NotFoundException('Payment not found.')
    const v = p.voucherId ? await this.prisma.voucher.findUnique({ where: { id: p.voucherId }, select: { status: true } }) : null
    if (v?.status === 'posted') await this.acc.vouchersReverse(actor.id, p.voucherId!, { fromPayroll: true })
    await this.prisma.payrollPayment.delete({ where: { id: p.id } })   // who it paid goes with it (cascade)
    return { ok: true }
  }
}

