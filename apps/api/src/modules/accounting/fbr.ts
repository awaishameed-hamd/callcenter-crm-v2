import { request as httpRequest } from 'http'
import { request as httpsRequest } from 'https'
import { V, fail } from '../../common/utils/validate'
import { fmtDateOnly } from '../../common/utils/time'

/**
 * FBR digital invoicing (user, 2026-12-24): PRAL's web service, "Technical Documentation for DI API" v1.12, July 2025.
 * This file has no database: the settings, an invoice as FBR wants it, the call, and what its answer means.
 */
export const FBR_MODES = ['sandbox', 'production'] as const
export type FbrMode = (typeof FBR_MODES)[number]
export const PROVINCES = ['PUNJAB', 'SINDH', 'KHYBER PAKHTUNKHWA', 'BALOCHISTAN', 'CAPITAL TERRITORY', 'AZAD JAMMU AND KASHMIR', 'GILGIT BALTISTAN'] as const
export type FbrSettings = {
  on: boolean; mode: FbrMode; province: string | null; scenario: string | null
  hsCode: string | null; saleType: string; uom: string   // for lines whose service has none of its own
  salaryCode: string | null   // section 149 in FBR's withholding statement
}
export const tokenKey = (mode: FbrMode) => `fbr.token.${mode}`

const r2 = (v: number) => Math.round(v * 100) / 100
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null)
const digits = (v: string | null | undefined) => String(v ?? '').replace(/\D/g, '')

export const fbrSettings = (s: any): FbrSettings => ({
  on: s?.on === true, mode: s?.mode === 'production' ? 'production' : 'sandbox', province: str(s?.province), scenario: str(s?.scenario) ?? 'SN019',
  hsCode: str(s?.hsCode), saleType: str(s?.saleType) ?? 'Services', uom: str(s?.uom) ?? 'Numbers, pieces, units', salaryCode: str(s?.salaryCode),
})
export function readHsCode(v: unknown) {
  const code = V.str(v, 'HS code', { max: 20 })
  if (code && !/^\d{4}\.\d{4}$/.test(code)) fail('An HS code looks like 9815.6000: four digits, a point, four digits.')
  return code ?? null
}
export function readFbrSettings(b: any, cur: FbrSettings): FbrSettings {
  if (!b || typeof b !== 'object') return cur
  const has = (k: string) => b[k] !== undefined
  const scenario = has('scenario') ? V.str(b.scenario, 'Sandbox scenario', { max: 5 })?.toUpperCase() ?? null : cur.scenario
  if (scenario && !/^SN0\d\d$/.test(scenario)) fail('A sandbox scenario looks like SN019.')
  return {
    on: V.bool(b.on) ?? cur.on, mode: V.oneOf(b.mode, 'FBR system', FBR_MODES) ?? cur.mode,
    province: has('province') ? V.oneOf(b.province, 'Province', PROVINCES) ?? null : cur.province, scenario,
    hsCode: has('hsCode') ? readHsCode(b.hsCode) : cur.hsCode, saleType: V.str(b.saleType, 'Sale type', { max: 100 }) ?? cur.saleType, uom: V.str(b.uom, 'Unit', { max: 60 }) ?? cur.uom,
    salaryCode: has('salaryCode') ? V.str(b.salaryCode, 'Salary section code', { max: 20 }) ?? null : cur.salaryCode,
  }
}

/** The number FBR knows a person or company by: 7 digits of the NTN (its check digit left out), or a 13 digit CNIC. */
export function fbrId(...numbers: (string | null | undefined)[]) {
  for (const v of numbers) {
    const d = digits(v)
    if (d.length === 13 || d.length === 7) return d
    if (d.length === 8) return d.slice(0, 7)
  }
  return ''
}

type Num = { toString(): string } | number | null | undefined
export type FbrVoucher = {
  date: Date
  party: { name: string; address: string | null; taxNumber: string | null; cnic: string | null; province: string | null; fbrRegistered: boolean | null } | null
  lines: { debitPkr: Num; creditPkr: Num; taxAmount: Num; exchangeRate: Num; isTax: boolean; description: string | null; serviceId: string | null; account: { accountName: string }; taxCode: { rate: Num } | null }[]
}
export type FbrService = { name: string; hsCode: string | null; saleType: string | null; uom: string | null }
const N = (v: Num) => Number(v ?? 0)

/** An invoice in FBR's words, and what is still missing before it can go. All money is in rupees, as the books hold it. */
export function buildInvoice(v: FbrVoucher, services: Map<string, FbrService>, c: { companyName: string; ntn: string | null; address: string | null }, s: FbrSettings) {
  const missing: string[] = []
  const need = <T>(value: T, what: string) => { if (!value) missing.push(what); return value }
  const p = v.party, buyerId = fbrId(p?.taxNumber, p?.cnic)
  const seller = need(fbrId(c.ntn), 'your NTN (Settings, Company)')
  need(c.address, 'your address (Settings, Company)'); need(s.province, 'your province (Settings, FBR)')
  if (!p) missing.push('a customer')
  else {
    if (p.fbrRegistered === null) missing.push('if the customer is registered for sales tax')
    if (p.fbrRegistered) need(buyerId, "the customer's NTN or CNIC")
    need(p.province, "the customer's province"); need(p.address?.trim(), "the customer's address")
  }

  const own = v.lines.filter(l => !l.isTax && N(l.creditPkr) > 0)
  if (!own.length || v.lines.filter(l => !l.isTax && N(l.debitPkr) > 0).length !== 1) missing.push('whole lines: one of them takes money off')
  const taxes = own.map(l => r2(N(l.taxAmount) * N(l.exchangeRate)))
  // Foreign invoices: each line's tax in rupees is rounded on its own, so a paisa can be over. It goes on the last taxed line.
  const booked = r2(v.lines.filter(l => l.isTax).reduce((x, l) => x + N(l.creditPkr) - N(l.debitPkr), 0)), over = r2(booked - taxes.reduce((a, b) => a + b, 0))
  const last = taxes.map(t => t > 0).lastIndexOf(true)
  if (over && last >= 0 && Math.abs(over) <= 1) taxes[last] = r2(taxes[last] + over)
  else if (over) missing.push('tax that agrees with its lines')

  const items = own.map((l, i) => {
    const sv = l.serviceId ? services.get(l.serviceId) : null, value = r2(N(l.creditPkr)), saleType = sv?.saleType ?? s.saleType
    return {
      hsCode: need(sv?.hsCode ?? s.hsCode, `an HS code for ${sv?.name ?? 'its lines'}`) ?? '',
      productDescription: (l.description || sv?.name || l.account.accountName).slice(0, 500),
      rate: l.taxCode ? `${N(l.taxCode.rate)}%` : /exempt/i.test(saleType) ? 'Exempt' : '0%',
      uoM: sv?.uom ?? s.uom, quantity: 1, totalValues: r2(value + taxes[i]), valueSalesExcludingST: value, fixedNotifiedValueOrRetailPrice: 0,
      salesTaxApplicable: taxes[i], salesTaxWithheldAtSource: 0, extraTax: 0, furtherTax: 0, sroScheduleNo: '', fedPayable: 0, discount: 0, saleType, sroItemSerialNo: '',
    }
  })
  return {
    missing: [...new Set(missing)],
    value: r2(items.reduce((x, i) => x + i.valueSalesExcludingST, 0)), tax: r2(taxes.reduce((a, b) => a + b, 0)),
    body: {
      invoiceType: 'Sale Invoice', invoiceDate: fmtDateOnly(v.date)!, sellerNTNCNIC: seller, sellerBusinessName: c.companyName, sellerProvince: s.province ?? '', sellerAddress: c.address ?? '',
      buyerNTNCNIC: buyerId, buyerBusinessName: p?.name ?? '', buyerProvince: p?.province ?? '', buyerAddress: p?.address?.replace(/\s+/g, ' ').trim() ?? '',
      buyerRegistrationType: p?.fbrRegistered ? 'Registered' : 'Unregistered', invoiceRefNo: '', ...(s.mode === 'sandbox' ? { scenarioId: s.scenario ?? '' } : {}), items,
    },
  }
}

// ══ The call ═══════════════════════════════════════════════════════════════════

const HOST = () => process.env.FBR_URL || 'https://gw.fbr.gov.pk'   // FBR_URL: a stand-in for the checks
export const PATHS = {
  send:     (m: FbrMode) => `/di_data/v1/di/postinvoicedata${m === 'sandbox' ? '_sb' : ''}`,
  validate: (m: FbrMode) => `/di_data/v1/di/validateinvoicedata${m === 'sandbox' ? '_sb' : ''}`,
  active:   () => '/dist/v1/statl',
  registration: () => '/dist/v1/Get_Reg_Type',
}
/** `reached`: the request may have got through, so what it asked for may have been done. */
export class FbrError extends Error { constructor(message: string, public reached: boolean) { super(message) } }

/** http.request and not fetch: FBR reads a body on GET for the status calls, which fetch refuses to send. */
export function callFbr(method: 'GET' | 'POST', path: string, token: string, body: unknown, timeout = 40_000): Promise<any> {
  const url = new URL(HOST() + path), data = JSON.stringify(body)
  return new Promise((resolve, reject) => {
    let sent = false
    const req = (url.protocol === 'http:' ? httpRequest : httpsRequest)(url, {
      method, timeout, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json', 'Content-Length': Buffer.byteLength(data) },
    }, res => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', d => { if (text.length < 2_000_000) text += d })
      res.on('error', () => reject(new FbrError('The connection to FBR broke while it was answering.', true)))
      res.on('end', () => {
        const code = res.statusCode ?? 0
        if (code === 401 || code === 403) return reject(new FbrError('FBR did not accept the token. Check it in Settings, and that FBR has allowed this server\'s IP address.', false))
        if (code >= 400 && code < 500) return reject(new FbrError(`FBR refused the request (${code}).${text ? ` ${text.slice(0, 300)}` : ''}`, false))
        if (code !== 200) return reject(new FbrError(`FBR's system answered with an error (${code}).`, true))
        try { resolve(JSON.parse(text)) } catch { reject(new FbrError('FBR sent an answer that cannot be read.', true)) }
      })
    })
    req.on('socket', s => { const up = () => { sent = true }; if (s.connecting) s.once(url.protocol === 'http:' ? 'connect' : 'secureConnect', up); else up() })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', () => reject(new FbrError(sent ? 'FBR did not answer.' : 'FBR could not be reached. Try again in a while.', sent)))
    req.end(data)
  })
}

/**
 * What FBR said about an invoice. A bad one can come back with the top code "00" and only its status, or one of its
 * lines, saying invalid, so all of them have to say valid.
 */
export function readAnswer(a: any): { valid: boolean; number: string | null; error: string } {
  const v = a?.validationResponse ?? {}, items: any[] = Array.isArray(v.invoiceStatuses) ? v.invoiceStatuses : []
  const good = (x: any) => String(x?.statusCode) === '00' && String(x?.status).toLowerCase() === 'valid'
  const say = (x: any) => [x?.errorCode, x?.error].filter(Boolean).join(' ').trim()
  const errors = [say(v), ...items.filter(i => !good(i)).map(i => `Line ${i.itemSNo}: ${say(i) || 'not valid'}`)].filter(Boolean)
  return { valid: good(v) && items.every(good), number: str(a?.invoiceNumber), error: errors.join('. ').slice(0, 1500) || 'FBR did not say why.' }
}
