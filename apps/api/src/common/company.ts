import { OFFICE_ADDRESS } from '@crm/shared'
import type { PrismaService } from '../modules/prisma/prisma.service'
import { fail } from './utils/validate'
import { parseYmd, ymd } from './utils/time'

// What a company sets for itself in Accounting, Settings (user, 2026-12-25): its profile, printed wherever its name or logo
// stands, and the lists and numbers the books used to have fixed. Until it is changed, what stood there before applies.

export const COMPANY_KEY = 'accounting_settings'
/** Entries of their own hang on these, so they stay on the lists */
export const FIXED_REASONS = { creditReasons: ['Bad debt', 'Invoice reversal'], debitReasons: ['Bill reversal'] }

const DEFAULTS = {
  thanksLine: 'Thank you for your business.' as string | null,   // ends invoices, statements and the other papers
  paymentMethods: ['Bank transfer', 'Cash', 'Cheque', 'Wire', 'Card', 'Online'],
  paymentTerms: [0, 7, 15, 30, 45, 60],                          // days
  creditReasons: ['Bad debt', 'Sales return', 'Invoice reversal', 'Discount or allowance', 'Other'],
  debitReasons: ['Bill forgiven', 'Purchase return', 'Bill reversal', 'Discount received', 'Other'],
  matchDays: 7,       // a bank line and an entry this many days apart may be the same money
  yearStart: 1,       // the month the financial year starts in
  invoiceDays: 7,     // client invoices fall due this many days after their date
  // Client invoices: the first eight are kept by code, others as they are typed
  invoiceMethods: ['WIRE', 'ACH', 'PAYONEER', 'WISE', 'PAYPAL', 'CHECK', 'CASH', 'OTHER'],
}
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null)
const between = (v: unknown, min: number, max: number, or: number) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : or)
const list = <T>(v: unknown, or: T[]) => (Array.isArray(v) && v.length ? (v as T[]) : or)

export function readCompany(s: Record<string, any>) {
  return {
    companyName: text(s.companyName) ?? 'Meta Voice',
    address: s.address === undefined ? OFFICE_ADDRESS : text(s.address), phone: text(s.phone), email: text(s.email),
    logoKey: text(s.logoKey),   // none: Metavoice's own, /logo.png
    thanksLine: s.thanksLine === undefined ? DEFAULTS.thanksLine : text(s.thanksLine),
    paymentMethods: list(s.paymentMethods, DEFAULTS.paymentMethods), paymentTerms: list(s.paymentTerms, DEFAULTS.paymentTerms), invoiceMethods: list(s.invoiceMethods, DEFAULTS.invoiceMethods),
    creditReasons: list(s.creditReasons, DEFAULTS.creditReasons), debitReasons: list(s.debitReasons, DEFAULTS.debitReasons),
    matchDays: between(s.matchDays, 0, 60, DEFAULTS.matchDays), yearStart: between(s.yearStart, 1, 12, DEFAULTS.yearStart), invoiceDays: between(s.invoiceDays, 0, 365, DEFAULTS.invoiceDays),
  }
}
export type Company = ReturnType<typeof readCompany>

export async function companySettings(prisma: Pick<PrismaService, 'appSetting'>): Promise<Company> {
  const row = await prisma.appSetting.findUnique({ where: { key: COMPANY_KEY } })
  try { return readCompany(row ? JSON.parse(row.value) : {}) } catch { return readCompany({}) }
}

/** A list as sent from Settings: trimmed, one of each, 1 to 40 of them, those the books need still on it. */
export function readList(v: unknown, label: string, needs: string[] = []) {
  if (!Array.isArray(v)) fail(`${label} must be a list.`)
  const seen = new Set<string>()
  const out = (v as unknown[]).map(x => String(x ?? '').trim()).filter(x => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase()))
  if (!out.length || out.length > 40) fail(`${label}: keep between 1 and 40.`)
  if (out.some(x => x.length > 50)) fail(`${label}: use at most 50 letters each.`)
  const gone = needs.find(x => !out.includes(x))
  if (gone) fail(`${gone} makes an entry of its own, so it stays on the list.`)
  return out
}
export function readDays(v: unknown, label: string) {
  const out = [...new Set(readList(v, label).map(Number))].sort((a, b) => a - b)
  if (out.some(x => !Number.isInteger(x) || x < 0 || x > 365)) fail(`${label}: days run from 0 to 365.`)
  return out
}

/** The first day of the financial year a date falls in */
export function yearStart(date: string, month: number) {
  const { y, m } = parseYmd(date)
  return ymd(m >= month ? y : y - 1, month, 1)
}
