// Withholding on a payment (user, 2026-12-24): which section, on what, and the tax worked out by the section's rates,
// the payee and the tax year so far. Shared by Pay Bills, expenses and cheques, the preview on their screens, and Tax.
import type { Prisma, PrismaClient, TaxCode, TaxCodeRate } from '@prisma/client'
import { V, fail } from '../../common/utils/validate'
import { PKT_TZ, dateOnly, fmtDateOnly, todayIn } from '../../common/utils/time'
import { PROVINCES } from './fbr'
import { taxYearRange, withhold, type Payee, type Section, type SectionRate, type YearSoFar } from './tax'

type Db = PrismaClient | Prisma.TransactionClient
const n = (v: unknown) => Number(v ?? 0)
const r2 = (v: number) => Math.round(v * 100) / 100
const orNull = (v: unknown) => (v === null || v === undefined ? null : Number(v))

export const PICKED_BY = ['last', 'rules', 'ai', 'person'] as const
/** One section chosen on a payment. `on`: the part of the payment under it (all of it when null). `amount`: the tax typed by hand. */
export interface Pick { codeId: string; partyId: string | null; on: number | null; amount: number | null; by: string | null }

export function readPicks(raw: unknown): Pick[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) fail('Tax withheld must be a list.')
  if ((raw as unknown[]).length > 2000) fail('Too many withholding lines.')
  return (raw as Record<string, unknown>[]).map(w => ({
    codeId: V.str(w?.codeId, 'Withholding section', { required: true })!,
    partyId: V.str(w?.partyId, 'Vendor') ?? null,
    on: V.num(w?.on, 'Amount under the section', { min: 0.01 }) ?? null,
    amount: V.num(w?.amount, 'Tax withheld', { min: 0 }) ?? null,
    by: V.oneOf(w?.by, 'Picked by', PICKED_BY) ?? null,
  }))
}

export const toSection = (c: TaxCode & { rates: TaxCodeRate[] }): Section => ({
  name: c.name, basis: c.basis, floor: orNull(c.floor), endsOn: fmtDateOnly(c.endsOn),
  rates: c.rates.map(r => ({ from: fmtDateOnly(r.from)!, company: orNull(r.company), companyNon: orNull(r.companyNon), other: orNull(r.other), otherNon: orNull(r.otherNon), slabs: r.slabs as SectionRate['slabs'] })),
})

export type Worked = {
  code: { id: string; name: string; section: string | null; levy: string | null; accountId: string }
  amount: number; base: number; rate: number   // rupees
  tax: number                                  // in the payment's currency, as it leaves the payment
  why: string | null; by: string | null; company: boolean | null; filer: boolean | null
}
export type WorkedOrProblem = { ok: Worked; problem?: undefined } | { codeId: string; problem: string; ask?: 'status'; ok?: undefined }

/** The tax for each section on one payment to one payee. Amounts come in the payment's currency; the rate turns them into rupees. */
export async function workOut(db: Db, a: { partyId: string; date: string; amount: number; salesTax: number; currency: string; rate: number; picks: Pick[]; except?: string }): Promise<WorkedOrProblem[]> {
  const party = await db.accountingParty.findUnique({ where: { id: a.partyId } })
  if (!party) fail('Vendor not found.')
  const codes = await db.taxCode.findMany({ where: { id: { in: a.picks.map(p => p.codeId) } }, include: { rates: true } })
  const pkr = (v: number) => (a.currency === 'PKR' ? r2(v) : r2(v * a.rate))
  const back = (v: number) => (a.currency === 'PKR' ? v : r2(v / a.rate))
  const year = taxYearRange(a.date)
  const until = fmtDateOnly(party!.exemptUntil), from = fmtDateOnly(party!.exemptFrom)
  const exempt = party!.exemptNo && (!from || from <= a.date) && (!until || a.date <= until) ? party!.exemptNo : null
  const company = party!.entityType ? party!.entityType === 'company' : null
  const seen = new Map<string, YearSoFar>()   // two sections of one law on the same payment share its yearly minimum
  const out: WorkedOrProblem[] = []
  for (const p of a.picks) {
    const c = codes.find(x => x.id === p.codeId)
    if (!c || c.kind !== 'wht_deducted') { out.push({ codeId: p.codeId, problem: 'That is not a withholding section.' }); continue }
    if (!c.isActive) { out.push({ codeId: c.id, problem: `${c.name} is switched off.` }); continue }
    if (out.some(o => o.ok?.code.id === c.id)) { out.push({ codeId: c.id, problem: `${c.name} is there twice.` }); continue }
    const income = c.levy !== 'sales'
    const payee: Payee = { name: party!.name, company, filer: income ? party!.onAtl : party!.salesTaxActive, exempt: income ? exempt : null }
    const on = p.on ?? a.amount, amount = pkr(on)
    const key = `${c.levy}|${c.section ?? c.id}`
    if (!seen.has(key)) {
      const so = await db.withholding.aggregate({
        where: {
          partyId: a.partyId, taxCode: c.section ? { section: c.section, levy: c.levy } : { id: c.id }, date: { gte: dateOnly(year.from), lte: dateOnly(year.to) },
          voucher: { status: 'posted' }, reversesId: null, ...(a.except ? { voucherId: { not: a.except } } : {}),
        },
        _sum: { amount: true, base: true, tax: true },
      })
      seen.set(key, { paid: n(so._sum.amount), base: n(so._sum.base), tax: n(so._sum.tax) })
    }
    const so = seen.get(key)!
    let w: { base: number; rate: number; tax: number; why: string | null }
    if (p.amount !== null) {
      const tax = pkr(p.amount)
      w = { base: amount, rate: amount ? Math.round((tax / amount) * 1_000_000) / 10_000 : 0, tax, why: 'Typed by hand' }
    } else {
      const r = withhold({ section: toSection(c), date: a.date, amount, salesTax: pkr(a.salesTax), payee, year: so })
      if (r.problem !== undefined) { out.push({ codeId: c.id, problem: r.problem, ask: r.ask }); continue }
      w = r
    }
    seen.set(key, { paid: r2(so.paid + amount), base: r2(so.base + w.base), tax: r2(so.tax + w.tax) })
    out.push({ ok: { code: c, amount, base: w.base, rate: w.rate, tax: p.amount ?? back(w.tax), why: w.why, by: p.by, company, filer: payee.filer } })
  }
  const split = r2(a.picks.reduce((s, p) => s + (codes.find(c => c.id === p.codeId)?.levy === 'sales' ? 0 : p.on ?? 0), 0))
  if (split > a.amount + 0.005) out.push({ codeId: '', problem: `The amounts under the sections add up to ${split.toFixed(2)}, more than the ${a.amount.toFixed(2)} paid.` })
  return out
}

/** The same, for saving: the first problem stops it. */
export async function workOutOrFail(db: Db, a: Parameters<typeof workOut>[1]): Promise<Worked[]> {
  const list = await workOut(db, a)
  const bad = list.find(w => w.problem !== undefined)
  if (bad) fail(bad.problem!)
  const done = list.map(w => w.ok!)
  if (r2(done.reduce((s, w) => s + w.tax, 0)) >= a.amount - 0.005) fail('The tax withheld must be less than the amount paid.')
  return done
}

/** Keeps what was withheld with its reason, and remembers the sections for the vendor's next payment. */
export async function recordWithheld(tx: Prisma.TransactionClient, v: { voucherId: string; partyId: string; date: string; currency: string; rate: number }, worked: Worked[]) {
  if (!worked.length) return
  await tx.withholding.createMany({
    data: worked.map(w => ({
      voucherId: v.voucherId, partyId: v.partyId, taxCodeId: w.code.id, date: dateOnly(v.date), amount: w.amount, base: w.base, rate: w.rate,
      tax: v.currency === 'PKR' ? w.tax : r2(w.tax * v.rate),   // the rupees the ledger holds
      company: w.company, filer: w.filer, why: w.why, pickedBy: w.by,
    })),
  })
  for (const [levy, field] of [['income', 'whtCodeId'], ['sales', 'stwCodeId']] as const) {
    const w = worked.find(x => (x.code.levy === 'sales') === (levy === 'sales'))
    if (w) await tx.accountingParty.updateMany({ where: { id: v.partyId, OR: [{ [field]: null }, { [field]: { not: w.code.id } }] }, data: { [field]: w.code.id } })
  }
}

/** What a tax line in the ledger says: "153(1)(a) Goods". */
export const sectionLabel = (c: { section: string | null; name: string }) => [c.section, c.name].filter(Boolean).join(' ')

/** The section an AI answer means: its number in the list it was given or, as some models answer, the section's own code or name when only one has it. */
export function readSection<T extends { section: string | null; name: string }>(answer: unknown, list: T[]): T | undefined {
  const byNumber = list[Number(answer) - 1]
  if (byNumber) return byNumber
  const said = String(answer ?? '').trim().toLowerCase()
  const same = said ? list.filter(s => [s.section, s.name, sectionLabel(s)].some(x => x?.toLowerCase() === said)) : []
  return same.length === 1 ? same[0] : undefined
}

/** What an entry's payee needs for the rate, and what FBR's statement asks for. Only the keys sent are touched. */
export function readPartyTax(b: Record<string, any>) {
  const has = (k: string) => b[k] !== undefined
  const cnic = V.str(b.cnic, 'CNIC')
  const digits = cnic?.replace(/\D/g, '')
  if (digits && digits.length !== 13) fail('A CNIC has 13 digits.')
  const from = V.date(b.exemptFrom, 'Certificate from'), until = V.date(b.exemptUntil, 'Certificate until')
  if (from && until && from > until) fail('The certificate cannot end before it starts.')
  return {
    ...(has('entityType') ? { entityType: V.oneOf(b.entityType, 'Kind of payee', ['company', 'individual', 'aop']) ?? null } : {}),
    ...(has('onAtl') ? { onAtl: V.bool(b.onAtl) ?? null, atlCheckedAt: V.bool(b.onAtl) === undefined ? null : dateOnly(todayIn(PKT_TZ)) } : {}),
    ...(has('salesTaxActive') ? { salesTaxActive: V.bool(b.salesTaxActive) ?? null } : {}),
    ...(has('salesTaxNo') ? { salesTaxNo: V.str(b.salesTaxNo, 'Sales tax number', { max: 50 }) ?? null } : {}),
    ...(has('cnic') ? { cnic: digits ? `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}` : null } : {}),
    ...(has('city') ? { city: V.str(b.city, 'City', { max: 80 }) ?? null } : {}),
    ...(has('province') ? { province: V.oneOf(b.province, 'Province', PROVINCES) ?? null } : {}),
    ...(has('fbrRegistered') ? { fbrRegistered: V.bool(b.fbrRegistered) ?? null } : {}),
    ...(has('exemptNo') ? { exemptNo: V.str(b.exemptNo, 'Exemption certificate', { max: 80 }) ?? null } : {}),
    ...(has('exemptFrom') ? { exemptFrom: from ? dateOnly(from) : null } : {}),
    ...(has('exemptUntil') ? { exemptUntil: until ? dateOnly(until) : null } : {}),
  }
}
