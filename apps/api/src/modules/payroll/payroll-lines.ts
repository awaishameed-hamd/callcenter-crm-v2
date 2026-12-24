// Reads the salary lines that count (months sent or approved, and approved final settlements) for the statutory
// items: the tax year so far, loan balances, and the payroll reports. Used by Payroll and by Accounting's reports.
import type { Prisma, PrismaClient } from '@prisma/client'
import { addMonths } from '../../common/utils/time'
import { loanDue, slabsFor, taxYearMonths, taxYearOf, taxableOf, type Line, type StatutorySettings, type TaxSlab, type TaxSoFar } from './payroll-calc'

type Db = PrismaClient | Prisma.TransactionClient
export type PaidColumn = { id: string; name: string; kind: string; accountId: string | null; expenseAccountId?: string | null }
export type PaidLine = { month: string; userId: string; line: Line & { department: string | null; role: string; designation: string }; columns: PaidColumn[]; settings: any; settlementId: string | null; lineId: string | null; taxDepositId: string | null }

/** Held pay is next month's arrears: it is on the payroll, though the line is left out of the month's totals. */
export const counts = (l: { excluded: boolean; held: boolean; net: number }) => !l.excluded || (l.held && l.net > 0)

export async function paidLines(db: Db, where: { from?: string; to?: string; userIds?: string[] }): Promise<PaidLine[]> {
  const month = { ...(where.from ? { gte: where.from } : {}), ...(where.to ? { lte: where.to } : {}) }
  const userId = where.userIds ? { in: where.userIds } : undefined
  const [runs, settled] = await Promise.all([
    db.payrollRun.findMany({ where: { month, status: { not: 'draft' } }, select: { month: true, columns: true, settings: true, lines: { where: { userId }, select: { id: true, taxDepositId: true, userId: true, data: true } } }, orderBy: { month: 'asc' } }),
    db.payrollSettlement.findMany({ where: { month, status: 'approved', userId }, select: { id: true, taxDepositId: true, month: true, userId: true, data: true } }),
  ])
  return [
    ...runs.flatMap(r => r.lines.map(l => ({ month: r.month, userId: l.userId, line: l.data as any, columns: r.columns as any, settings: r.settings, settlementId: null, lineId: l.id, taxDepositId: l.taxDepositId }))),
    ...settled.filter(s => (s.data as any).line).map(s => { const d = s.data as any; return { month: s.month, userId: s.userId, line: d.line, columns: d.columns, settings: d.settings, settlementId: s.id, lineId: null, taxDepositId: s.taxDepositId } }),
  ].filter(l => counts(l.line)).sort((a, b) => a.month.localeCompare(b.month))
}

/** The salary a line counts for tax, and the tax it took. Held pay is taxed when it is paid, so only what was taken from it counts here. */
export function taxOf(p: PaidLine) {
  const l = p.line, extra = Number((l as any).extraTaxable ?? 0)
  const taxable = taxableOf(l, p.columns, p.settings?.rules?.lateDock?.accountId) + extra
  return { taxable: l.held ? Math.max(0, taxable - l.net) : taxable, tax: l.items.payroll_item_income_tax ?? 0 }
}

/** Months before this one that payroll has not sent yet, after the last one it did send. A month skipped over never ran. */
async function unsentBefore(db: Db, month: string) {
  const [last, first] = await Promise.all([
    db.payrollRun.findFirst({ where: { month: { lt: month }, status: { not: 'draft' } }, orderBy: { month: 'desc' }, select: { month: true } }),
    db.payrollRun.findFirst({ orderBy: { month: 'asc' }, select: { month: true } }),
  ])
  const out: string[] = []
  const start = last ? addMonths(`${last.month}-01`, 1).slice(0, 7) : first?.month ?? month
  for (let m = start; m < month; m = addMonths(`${m}-01`, 1).slice(0, 7)) out.push(m)
  return out
}

/** Each person's tax year around a month, as the month's tax needs it. */
export async function taxSoFar(db: Db, month: string, people: { id: string; joined: string | null; left: string | null }[], tax: StatutorySettings['tax']) {
  const year = taxYearOf(month), months = taxYearMonths(year)
  const { slabs, own } = slabsFor(tax, year)
  const [lines, unsent, sent] = await Promise.all([
    paidLines(db, { from: months[0], to: months[11], userIds: people.map(p => p.id) }),
    unsentBefore(db, month),
    db.payrollRun.findMany({ where: { month: { in: months }, status: { not: 'draft' } }, select: { month: true } }),
  ])
  const done = new Set(sent.map(s => s.month))
  const after = months.filter(m => m > month && !done.has(m)).length
  const so = new Map<string, TaxSoFar>(people.map(p => {
    const open = tax.opening[year]?.[p.id]
    return [p.id, {
      taxable: open?.taxable ?? 0, tax: open?.tax ?? 0, after: p.left ? 0 : after,
      before: unsent.filter(m => months.includes(m) && (!p.joined || m >= p.joined.slice(0, 7))).length,
    }]
  }))
  for (const l of lines) {
    const s = so.get(l.userId)
    if (!s || l.month === month) continue
    const t = taxOf(l)
    s.taxable += t.taxable; s.tax += t.tax
  }
  return { slabs, own, year, so }
}

export type LoanRow = Awaited<ReturnType<typeof loanBook>>[number]
/** Every loan with what came back: by payroll month, and paid back outside payroll. */
export async function loanBook(db: Db, where: Prisma.PayrollLoanWhereInput = {}) {
  const loans = await db.payrollLoan.findMany({ where, include: { repayments: { orderBy: { date: 'asc' } } }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] })
  if (!loans.length) return []
  const lines = await paidLines(db, { from: loans.reduce((m, l) => (l.startMonth < m ? l.startMonth : m), loans[0].startMonth), userIds: [...new Set(loans.map(l => l.userId))] })
  return loans.map(l => {
    const months = lines.flatMap(p => (p.line.loans ?? []).filter(x => x.id === l.id).map(x => ({ month: p.month, amount: x.amount, settlementId: p.settlementId })))
    const recovered = months.reduce((t, m) => t + m.amount, 0), repaid = l.repayments.reduce((t, r) => t + Number(r.amount), 0)
    const amount = Number(l.amount)
    return { ...l, amount, instalment: Number(l.instalment), months, recovered, repaid, balance: Math.round((amount - recovered - repaid) * 100) / 100 }
  })
}

/** What a month's payroll should take off each person's loans. */
export async function loansDue(db: Db, month: string, userIds: string[]) {
  const [book, unsent] = await Promise.all([loanBook(db, { userId: { in: userIds }, startMonth: { lte: month } }), unsentBefore(db, month)])
  const out = new Map<string, { id: string; due: number }[]>()
  for (const l of book) {
    const here = l.months.filter(m => m.month === month).reduce((t, m) => t + m.amount, 0)
    const due = loanDue({ ...l, returned: l.recovered - here + l.repaid }, month, unsent)
    if (due > 0) out.set(l.userId, [...(out.get(l.userId) ?? []), { id: l.id, due }])
  }
  return out
}

export type { TaxSlab }
