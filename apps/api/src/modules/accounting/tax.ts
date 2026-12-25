import { annualTax, type TaxSlab } from '../payroll/payroll-calc'

/**
 * Sales tax and withholding maths (Phase 3), shared by entries, payments and the tax reports.
 *   sales         output tax on what we sell (GST, provincial sales tax on services): a liability
 *   purchase      input tax on what we buy: an asset, claimed against output tax
 *   wht_deducted  tax we withhold when paying a vendor: a liability until paid to the FBR or a province. These codes are
 *                 the withholding sections; their rate depends on the date and on who is paid (withhold, below)
 *   wht_suffered  income tax a customer withholds from us: an asset (advance tax)
 * A withholding section works both ways (user, 2026-12-25): on a receipt it is tax taken from us, at our own rate.
 */
export const TAX_KINDS = ['sales', 'purchase', 'wht_deducted', 'wht_suffered'] as const
export type TaxKind = (typeof TAX_KINDS)[number]
export const KIND_LABEL: Record<TaxKind, string> = {
  sales: 'sales tax on sales', purchase: 'sales tax on purchases',
  wht_deducted: 'withholding we deduct', wht_suffered: 'withholding deducted from us',
}
const r2 = (v: number) => Math.round(v * 100) / 100
export const isWht = (kind: string) => kind === 'wht_deducted' || kind === 'wht_suffered'

/**
 * One line's tax. Sales tax: exclusive adds it on top, inclusive takes it out of the amount. Withholding is
 * always on the amount and negative: the party gets the amount less the tax.
 */
export function taxOn(amount: number, rate: number, kind: string, amountsAre: string) {
  if (isWht(kind)) return { net: amount, tax: -r2((amount * rate) / 100) }
  if (amountsAre === 'inclusive') {
    const net = r2((amount * 100) / (100 + rate))
    return { net, tax: r2(amount - net) }
  }
  return { net: amount, tax: r2((amount * rate) / 100) }
}

/** The codes each entry form takes. Withholding on invoices and bills is taken when the money moves, on the payment. */
export const KINDS_FOR: Record<string, TaxKind[]> = {
  invoice: ['sales'], credit_memo: ['sales'], sales_receipt: ['sales', 'wht_suffered', 'wht_deducted'], bank_deposit: ['sales', 'wht_suffered', 'wht_deducted'],
  bill: ['purchase'], vendor_credit: ['purchase'], expense: ['purchase'], cheque: ['purchase'],
}
export function kindProblem(c: { name: string; kind: string }, form: string) {
  const ok = KINDS_FOR[form]
  if (!ok) return 'Tax goes on payments, receipts, invoices and bills, not on journals, transfers or write-offs.'
  if (ok.includes(c.kind as TaxKind)) return null
  if (c.kind === 'wht_deducted') return `${c.name} is a withholding section. It goes under Tax Withheld, on the payment as a whole.`
  if (isWht(c.kind)) return `${c.name} is withholding. On an invoice or bill it is taken on Receive Payment or Pay Bills.`
  return `${c.name} is ${KIND_LABEL[c.kind as TaxKind] ?? c.kind}. It does not go on this entry.`
}

/**
 * Which way a code's lines count, so credit notes come off: the taxed amount (base) and the tax, each
 * +1 when credits add (dr - cr times -1) and -1 when debits add.
 */
export const SIGNS: Record<TaxKind, { base: 1 | -1; tax: 1 | -1 }> = {
  sales:        { base: 1,  tax: 1 },    // income and output tax are credits
  purchase:     { base: -1, tax: -1 },   // expense and input tax are debits
  wht_deducted: { base: -1, tax: 1 },    // the expense or payable is a debit; the tax we hold is a credit
  wht_suffered: { base: 1,  tax: -1 },   // the income or receivable is a credit; the advance tax is a debit
}
/** credit - debit, or debit - credit, as the sign says. */
export const signed = (sign: 1 | -1, debit: number, credit: number) => r2(sign * (credit - debit))

// ══ Withholding sections (user, 2026-12-24) ═════════════════════════════════════

/** Percent from a date on, by who is paid. Null: the law gives no rate for that payee. */
export interface SectionRate {
  from: string
  company: number | null; companyNon: number | null; other: number | null; otherNon: number | null
  slabs?: { filer: TaxSlab[]; non: TaxSlab[] } | null   // rent: yearly slabs for individuals and AOPs
}
export interface Section { name: string; basis: string; floor: number | null; endsOn: string | null; rates: SectionRate[] }
/** Who is paid, as they stand today. Null: nobody has said yet, and the tax is never guessed from it. */
export interface Payee { name: string; company: boolean | null; filer: boolean | null; exempt: string | null }
/** The tax year's payments to them under the section so far: what was paid, what the tax was taken on, and the tax. */
export interface YearSoFar { paid: number; base: number; tax: number }
export type Withheld = { base: number; rate: number; tax: number; why: string | null; problem?: undefined } | { problem: string; ask?: 'status' }

/** The rate in force on a day: the latest one that applies from that day or before. */
export const rateFor = (rates: SectionRate[], date: string) => rates.filter(r => r.from <= date).sort((a, b) => b.from.localeCompare(a.from))[0]
const money = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 2 })

/**
 * The tax to withhold on one payment under one section, in whole rupees as FBR's payment slips take it.
 *   amount     on what is paid, sales tax included. Below the section's yearly minimum nothing is taken; the payment
 *              that crosses it also covers the ones before it that were not taxed (S.R.O. 586(I)/91)
 *   sales_tax  a share of the sales tax inside the payment
 *   rent       for individuals and AOPs, the year's tax on the rent so far with this payment, less what was taken
 */
export function withhold(a: { section: Section; date: string; amount: number; salesTax: number; payee: Payee; year: YearSoFar }): Withheld {
  const { section: s, payee: p, year } = a
  if (s.endsOn && a.date > s.endsOn) return { problem: `${s.name} ended on ${s.endsOn.split('-').reverse().join('/')}. Choose the section that replaced it.` }
  if (p.exempt) return { base: a.amount, rate: 0, tax: 0, why: `Exemption certificate ${p.exempt}` }
  const r = rateFor(s.rates, a.date)
  if (!r) return { problem: `${s.name} has no rate for this date. Add one in Settings, Withholding Sections.` }
  const unknown = { problem: `Say whether ${p.name} is a company and on the Active Taxpayers List.`, ask: 'status' as const }

  if (r.slabs && p.company !== true) {
    if (p.company === null || p.filer === null) return unknown
    const total = year.paid + a.amount, owed = annualTax(total, p.filer ? r.slabs.filer : r.slabs.non)
    const tax = Math.max(0, Math.round(owed - year.tax))
    return {
      base: a.amount, rate: r2((tax / a.amount) * 100), tax,
      why: `${money(total)} this tax year gives ${money(Math.round(owed))}${year.tax ? `, ${money(year.tax)} already taken` : ''}`,
    }
  }
  // Only what changes the rate has to be known: 7 and 14 for everybody needs the filer status, not the kind of payee
  const fits = [[true, true, r.company], [true, false, r.companyNon], [false, true, r.other], [false, false, r.otherNon]] as const
  const rates = [...new Set(fits.filter(([c, f]) => (p.company === null || p.company === c) && (p.filer === null || p.filer === f)).map(x => x[2]))]
  if (rates.length > 1) return unknown
  const rate = rates[0]
  if (rate === null) return { problem: `${s.name} has no rate for ${p.name}. Type the tax, or add the rate in Settings, Withholding Sections.` }

  if (s.basis === 'sales_tax') return { base: a.salesTax, rate, tax: Math.round((a.salesTax * rate) / 100), why: a.salesTax ? null : 'No sales tax on this payment' }
  const total = r2(year.paid + a.amount)
  if (s.floor && total < s.floor) return { base: 0, rate: 0, tax: 0, why: `Below ${money(s.floor)} for the tax year (${money(total)} so far)` }
  const earlier = s.floor ? Math.max(0, r2(year.paid - year.base)) : 0
  const base = r2(a.amount + earlier)
  return { base, rate, tax: Math.round((base * rate) / 100), why: earlier ? `Includes ${money(earlier)} paid earlier this tax year without tax` : null }
}
/** July to June: the tax year a day falls in, as its first and last day. */
export function taxYearRange(date: string) {
  const y = Number(date.slice(0, 4)) - (date.slice(5, 7) < '07' ? 1 : 0)
  return { from: `${y}-07-01`, to: `${y + 1}-06-30` }
}

/** The section whose words fit best: the longest matching phrase, then the most matches. */
export function byWords<T extends { hints: string | null }>(sections: T[], text: string): { section: T; word: string } | null {
  let best: { section: T; word: string; hits: number } | null = null
  for (const s of sections) {
    const found = (s.hints ?? '').split(',').map(w => w.trim()).filter(w => w && new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?([^a-z0-9]|$)`, 'i').test(text))
    if (!found.length) continue
    const word = found.sort((x, y) => y.length - x.length)[0]
    if (!best || word.length > best.word.length || (word.length === best.word.length && found.length > best.hits)) best = { section: s, word, hits: found.length }
  }
  return best && { section: best.section, word: best.word }
}
