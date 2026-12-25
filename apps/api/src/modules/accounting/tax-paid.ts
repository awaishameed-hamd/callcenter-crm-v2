// Withheld tax on its way to the government (user, 2026-12-25): what is still owed, the payment slips it goes into, and
// the entry that pays it. Shared by Withholding Tax and by any payment on the tax's ledger, where the person ticks
// what is being paid, as salaries are ticked on theirs.
import type { Prisma, PrismaClient } from '@prisma/client'
import { V, fail } from '../../common/utils/validate'
import { dateOnly, fmtDateOnly } from '../../common/utils/time'
import { paidLines, taxOf } from '../payroll/payroll-lines'

type Db = PrismaClient | Prisma.TransactionClient
/** The ledger salary tax is owed on; asked for only when there is any, since it is made on first use. */
type SalaryLedger = () => Promise<{ id: string }>
const n = (v: unknown) => Number(v ?? 0)
const r2 = (v: number) => Math.round(v * 100) / 100
const uniq = <T>(l: T[]) => [...new Set(l)]
const SLIP = 'slip:', SETTLED = 'settlement:'

export async function staff(db: Db, ids: string[]) {
  const list = await db.user.findMany({ where: { id: { in: uniq(ids) } }, select: { id: true, displayName: true, cnic: true, userCode: true, address: true } })
  return new Map(list.map(u => [u.id, u]))
}

/** Tax withheld and in no slip yet, from payees and from salaries. Taken back entries are on neither side. */
export async function owedTax(db: Db, salaryLedger: SalaryLedger) {
  const [held, lines] = await Promise.all([
    db.withholding.findMany({
      where: { depositId: null, tax: { gt: 0 }, voucher: { status: 'posted' }, reversesId: null },
      include: { taxCode: { select: { id: true, name: true, section: true, levy: true, authority: true, accountId: true } }, party: { select: { id: true, name: true, taxNumber: true, cnic: true } }, voucher: { select: { id: true, voucherNumber: true } } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    }),
    paidLines(db, {}),
  ])
  const salary = lines.filter(l => !l.taxDepositId).map(l => ({ l, ...taxOf(l) })).filter(x => x.tax > 0)
  const people = await staff(db, salary.map(x => x.l.userId)), salaryId = salary.length ? (await salaryLedger()).id : ''
  return [
    ...held.map(w => ({
      id: w.id, kind: 'vendor', accountId: w.taxCode.accountId, month: fmtDateOnly(w.date)!.slice(0, 7), date: fmtDateOnly(w.date), codeId: w.taxCode.id, section: w.taxCode.section, code: w.taxCode.name, levy: w.taxCode.levy, authority: w.taxCode.authority,
      payeeId: w.party.id, payee: w.party.name, ntn: w.party.taxNumber ?? w.party.cnic, voucherId: w.voucher.id as string | null, number: w.voucher.voucherNumber as string | null, amount: n(w.amount), tax: n(w.tax), reviewed: !!w.reviewedAt,
    })),
    ...salary.map(({ l, taxable, tax }) => ({
      id: l.lineId ?? `${SETTLED}${l.settlementId}`, kind: 'salary', accountId: salaryId, month: l.month, date: null, codeId: 'salary', section: '149', code: 'Salaries', levy: 'income', authority: 'FBR',
      payeeId: l.userId, payee: people.get(l.userId)?.displayName ?? '', ntn: people.get(l.userId)?.cnic ?? null, voucherId: null, number: null, amount: r2(taxable), tax: r2(tax), reviewed: true,
    })),
  ]
}
export type Owed = Awaited<ReturnType<typeof owedTax>>[number]

/** Puts owed tax into slips: one for each section and month, or one for each payee. `paid`: the entry that pays them already. */
export async function makeSlips(tx: Prisma.TransactionClient, actorId: string, rows: Owed[], each: 'section' | 'payee', paid: { voucherId?: string; depositedOn?: Date } = {}) {
  const groups = new Map<string, Owed[]>()
  for (const r of rows) { const k = [r.kind, r.codeId, r.month, each === 'payee' ? r.payeeId : ''].join('|'); groups.set(k, [...(groups.get(k) ?? []), r]) }
  for (const list of groups.values()) {
    const [f] = list, own = list.map(r => r.id)
    const d = await tx.taxDeposit.create({
      data: {
        kind: f.kind, taxCodeId: f.kind === 'salary' ? null : f.codeId, month: f.month, amount: r2(list.reduce((s, r) => s + r.tax, 0)), createdById: actorId, ...paid,
        title: [!f.section || f.code.includes(f.section) ? f.code : `${f.section} ${f.code}`, each === 'payee' ? f.payee : null].filter(Boolean).join(', ').slice(0, 250),
      },
    })
    // Claimed only while still free, so two people at once cannot put one payment in two slips
    const claimed = f.kind === 'vendor'
      ? (await tx.withholding.updateMany({ where: { id: { in: own }, depositId: null }, data: { depositId: d.id } })).count
      : (await tx.payrollLine.updateMany({ where: { id: { in: own.filter(x => !x.startsWith(SETTLED)) }, taxDepositId: null }, data: { taxDepositId: d.id } })).count
        + (await tx.payrollSettlement.updateMany({ where: { id: { in: own.filter(x => x.startsWith(SETTLED)).map(x => x.slice(SETTLED.length)) }, taxDepositId: null }, data: { taxDepositId: d.id } })).count
    if (claimed !== own.length) fail('Some of this tax was just put in another payment. Refresh the list.')
  }
  return groups.size
}

/** What a payment on a tax ledger can pay: tax in no slip, slips nobody has paid, and what this entry pays already. */
export async function payable(db: Db, salaryLedger: SalaryLedger, voucherId?: string) {
  const [owed, slips] = await Promise.all([
    owedTax(db, salaryLedger),
    db.taxDeposit.findMany({
      where: { OR: [{ voucherId: null }, { voucher: { status: { not: 'posted' } } }, ...(voucherId ? [{ voucherId }] : [])] }, orderBy: [{ month: 'asc' }, { createdAt: 'asc' }],
      include: { taxCode: { select: { accountId: true, section: true } }, withholdings: { select: { party: { select: { name: true } } } }, payrollLines: { select: { userId: true } }, settlements: { select: { userId: true } } },
    }),
  ])
  const people = await staff(db, slips.flatMap(d => [...d.payrollLines, ...d.settlements].map(x => x.userId)))
  const salaryId = slips.some(d => d.kind === 'salary') ? (await salaryLedger()).id : ''
  return [
    ...slips.map(d => {
      const names = uniq([...d.withholdings.map(w => w.party.name), ...[...d.payrollLines, ...d.settlements].map(x => people.get(x.userId)?.displayName ?? '')])
      return { id: `${SLIP}${d.id}`, accountId: d.taxCode?.accountId ?? salaryId, month: d.month, date: null as string | null, section: d.taxCode?.section ?? '149', name: d.title, payee: names.length === 1 ? names[0] : `${names.length} payees`, number: d.psid, tax: n(d.amount), on: !!voucherId && d.voucherId === voucherId }
    }),
    ...owed.map(o => ({ id: o.id, accountId: o.accountId, month: o.month, date: o.date, section: o.section ?? '', name: o.code, payee: o.payee, number: o.number, tax: o.tax, on: false })),
  ]
}
export type Payable = Awaited<ReturnType<typeof payable>>[number]

/** The tax ticked on an entry. What is ticked for a ledger must be what the entry puts on it, to the paisa. */
export async function readTaxPaid(db: Db, salaryLedger: SalaryLedger, raw: unknown, on: Map<string, { name: string; amount: number }>, except?: string): Promise<Payable[]> {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw) || raw.length > 20_000) fail('The tax being paid must be a list.')
  const ids = uniq((raw as unknown[]).map(x => V.str(x, 'Tax being paid', { required: true })!))
  if (!ids.length) return []
  const rows = (await payable(db, salaryLedger, except)).filter(r => ids.includes(r.id))
  if (rows.length !== ids.length) fail('Some of the tax you ticked is paid already or was taken back. Open the entry again.')
  for (const accountId of uniq(rows.map(r => r.accountId))) {
    const ticked = r2(rows.filter(r => r.accountId === accountId).reduce((s, r) => s + r.tax, 0)), line = on.get(accountId)
    if (!line) fail('The tax you ticked is on another ledger than the one this entry pays.')
    if (Math.abs(line!.amount - ticked) > 0.005) fail(`The tax you ticked adds up to ${ticked.toFixed(2)}, but the entry puts ${line!.amount.toFixed(2)} on ${line!.name}. They must match.`)
  }
  return rows
}

/** Marks what was ticked as paid by the entry, in the entry's own transaction. */
export async function payTax(tx: Prisma.TransactionClient, actorId: string, v: { id: string; date: string }, rows: Payable[], salaryLedger: SalaryLedger) {
  if (!rows.length) return
  const paid = { voucherId: v.id, depositedOn: dateOnly(v.date) }
  const slips = rows.filter(r => r.id.startsWith(SLIP)).map(r => r.id.slice(SLIP.length)), loose = new Set(rows.filter(r => !r.id.startsWith(SLIP)).map(r => r.id))
  if (slips.length) {
    const { count } = await tx.taxDeposit.updateMany({ where: { id: { in: slips }, OR: [{ voucherId: null }, { voucher: { status: { not: 'posted' } } }] }, data: paid })
    if (count !== slips.length) fail('A payment slip you ticked was just paid by someone else.')
  }
  if (loose.size) {
    const owed = (await owedTax(tx, salaryLedger)).filter(o => loose.has(o.id))
    if (owed.length !== loose.size) fail('Some of the tax you ticked was just put in another payment. Open the entry again.')
    await makeSlips(tx, actorId, owed, 'section', paid)
  }
}
