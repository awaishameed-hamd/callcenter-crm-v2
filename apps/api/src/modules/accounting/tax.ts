/**
 * Sales tax and withholding maths (Phase 3), shared by entries, payments and the tax reports.
 *   sales         output tax on what we sell (GST, provincial sales tax on services): a liability
 *   purchase      input tax on what we buy: an asset, claimed against output tax
 *   wht_deducted  income tax we withhold when paying a vendor: a liability until paid to the FBR
 *   wht_suffered  income tax a customer withholds from us: an asset (advance tax)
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
  invoice: ['sales'], credit_memo: ['sales'], sales_receipt: ['sales', 'wht_suffered'], bank_deposit: ['sales', 'wht_suffered'],
  bill: ['purchase'], vendor_credit: ['purchase'], expense: ['purchase', 'wht_deducted'], cheque: ['purchase', 'wht_deducted'],
}
export function kindProblem(c: { name: string; kind: string }, form: string) {
  const ok = KINDS_FOR[form]
  if (!ok) return 'Tax goes on payments, receipts, invoices and bills, not on journals, transfers or write-offs.'
  if (ok.includes(c.kind as TaxKind)) return null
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
