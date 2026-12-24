import { Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import * as QRCode from 'qrcode'
import { PrismaService } from '../prisma/prisma.service'
import { FixedAssetsService } from './fixed-assets.service'
import { V, fail } from '../../common/utils/validate'
import { PKT_TZ, addDays, dateOnly, fmtDateOnly, monthEnd, todayIn } from '../../common/utils/time'
import { paidLines, taxOf } from '../payroll/payroll-lines'
import { buildInvoice, callFbr, FBR_MODES, FbrError, fbrId, PATHS, readAnswer, tokenKey, type FbrMode } from './fbr'

type B = Record<string, any>
const n = (v: unknown) => Number(v ?? 0)
const r2 = (v: number) => Math.round(v * 100) / 100
const MONTH = /^\d{4}-\d{2}$/
/** One call to FBR takes seconds, so the screen sends a long list in parts of this many. */
const AT_ONCE = 10
const INVOICE = { party: true, fbrInvoice: true, lines: { include: { account: { select: { accountName: true } }, taxCode: { select: { rate: true } } }, orderBy: { createdAt: 'asc' } } } satisfies Prisma.VoucherInclude
type Invoice = Prisma.VoucherGetPayload<{ include: typeof INVOICE }>

/**
 * FBR digital invoicing (user, 2026-12-24): checks invoices with FBR, sends them and keeps the numbers it gives, looks
 * up who is registered for sales tax, and lays out the withholding statement for IRIS. FBR gives no way to make a PSID
 * or a CPR from outside, so those stay in Tax Deposits.
 */
@Injectable()
export class FbrService {
  constructor(private prisma: PrismaService, private fa: FixedAssetsService) {}

  // ══ Tokens: typed once, never shown again ═══════════════════════════════════

  async tokens() {
    const have = await this.prisma.appSetting.findMany({ where: { key: { in: FBR_MODES.map(tokenKey) } }, select: { key: true, updatedAt: true } })
    return Object.fromEntries(FBR_MODES.map(m => [m, have.find(x => x.key === tokenKey(m))?.updatedAt ?? null]))
  }

  async saveToken(actor: { role: string }, b: B) {
    if (!['ADMIN', 'DIRECTOR'].includes(actor.role)) fail('Only an admin or director can change the FBR token.')
    const mode = V.oneOf(b.mode, 'FBR system', FBR_MODES, { required: true })!, value = V.str(b.token, 'Token', { max: 2000 }), key = tokenKey(mode)
    if (value && /\s/.test(value)) fail('A token has no spaces. Copy it again from FBR.')
    if (value) await this.prisma.appSetting.upsert({ where: { key }, update: { value }, create: { key, value } })
    else await this.prisma.appSetting.deleteMany({ where: { key } })
    return this.tokens()
  }

  /** What every call needs: FBR switched on, and the token of the system in use. */
  private async ready() {
    const company = await this.fa.settings(), s = company.fbr
    if (!s.on) fail('FBR digital invoicing is off. Switch it on in Settings.')
    const token = (await this.prisma.appSetting.findUnique({ where: { key: tokenKey(s.mode) } }))?.value
    if (!token) fail(`There is no ${s.mode} token yet. An admin or director adds it in Settings, FBR digital invoicing.`)
    return { company, s, token }
  }

  // ══ Invoices ════════════════════════════════════════════════════════════════

  private async services() {
    return new Map((await this.prisma.serviceItem.findMany({ select: { id: true, name: true, hsCode: true, saleType: true, uom: true } })).map(x => [x.id, x]))
  }

  /** Still "sending" after five minutes means the answer was lost (a restart, say): whether FBR has it is not known. */
  private stuck() {
    return this.prisma.fbrInvoice.updateMany({ where: { status: 'sending', updatedAt: { lt: new Date(Date.now() - 5 * 60_000) } }, data: { status: 'unsure', error: 'FBR did not answer.' } })
  }

  async invoices(q: Record<string, string | undefined>) {
    const from = V.date(q.from, 'From'), to = V.date(q.to, 'To')
    await this.stuck()
    const [list, services, company] = await Promise.all([
      this.prisma.voucher.findMany({
        where: { voucherType: 'INV', status: 'posted', date: { ...(from ? { gte: dateOnly(from) } : {}), ...(to ? { lte: dateOnly(to) } : {}) } },
        include: INVOICE, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], take: 5000,
      }),
      this.services(), this.fa.settings(),
    ])
    return list.map(v => {
      const f = v.fbrInvoice, i = buildInvoice(v, services, company, company.fbr)
      return {
        id: v.id, number: v.voucherNumber, date: fmtDateOnly(v.date), party: v.party?.name ?? '', partyId: v.partyId, value: i.value, tax: i.tax, total: r2(i.value + i.tax),
        // A sandbox test counts for nothing once the real system is in use
        status: f && (f.mode === company.fbr.mode || f.mode === 'production') ? f.status : 'none', mode: f?.mode ?? null,
        fbrNumber: f?.fbrNumber ?? null, sentAt: f?.sentAt ?? null, error: f?.error ?? null, missing: i.missing,
      }
    })
  }

  private async pick(b: B) {
    const ids = [...new Set(Array.isArray(b.ids) ? b.ids.map(String) : [])]
    if (!ids.length || ids.length > AT_ONCE) fail(`Choose 1 to ${AT_ONCE} at a time.`)
    return ids
  }

  /** Asks FBR if the invoices are right, without giving them in. Nothing is kept. */
  async check(b: B) {
    const ids = await this.pick(b), { company, s, token } = await this.ready(), services = await this.services()
    const list = await this.prisma.voucher.findMany({ where: { id: { in: ids }, voucherType: 'INV', status: 'posted' }, include: INVOICE })
    const out: { id: string; number: string; ok: boolean; error: string | null }[] = []
    for (const v of list) {
      const i = buildInvoice(v, services, company, s)
      let error: string | null = i.missing.length ? `Missing: ${i.missing.join(', ')}.` : null
      if (!error) try { const a = readAnswer(await callFbr('POST', PATHS.validate(s.mode), token, i.body)); error = a.valid ? null : a.error } catch (e) { if (!(e instanceof FbrError)) throw e; error = e.message }
      out.push({ id: v.id, number: v.voucherNumber, ok: !error, error })
    }
    return out
  }

  /** Gives invoices in, one after the other, and keeps FBR's number. Each one stands on its own. */
  async send(actorId: string, b: B) {
    const ids = await this.pick(b), { company, s, token } = await this.ready(), services = await this.services()
    await this.stuck()
    const out: { id: string; number: string; ok: boolean; fbrNumber: string | null; error: string | null }[] = []
    for (const id of ids) {
      const claim = await this.claim(id, actorId, s.mode)
      if ('error' in claim) { out.push({ id, number: claim.number, ok: false, fbrNumber: null, error: claim.error }); continue }
      const v = claim.invoice, i = buildInvoice(v, services, company, s)
      const done = async (status: 'sent' | 'failed' | 'unsure', x: { fbrNumber?: string; error?: string; response?: any }) => {
        await this.prisma.fbrInvoice.update({ where: { voucherId: id }, data: { status, fbrNumber: x.fbrNumber ?? null, error: x.error ?? null, response: x.response ?? Prisma.DbNull, sentAt: status === 'sent' ? new Date() : null, request: i.missing.length ? null : JSON.stringify(i.body) } })
        out.push({ id, number: v.voucherNumber, ok: status === 'sent', fbrNumber: x.fbrNumber ?? null, error: x.error ?? null })
      }
      if (i.missing.length) { await done('failed', { error: `Missing: ${i.missing.join(', ')}.` }); continue }
      let answer: any
      try { answer = await callFbr('POST', PATHS.send(s.mode), token, i.body) } catch (e) {
        await done(e instanceof FbrError && !e.reached ? 'failed' : 'unsure', { error: e instanceof FbrError ? e.message : 'Something went wrong while sending.' })
        continue
      }
      const a = readAnswer(answer)
      if (a.valid && a.number) await done('sent', { fbrNumber: a.number, response: answer })
      else await done(a.valid || a.number ? 'unsure' : 'failed', { error: a.valid ? 'FBR took it but gave no number.' : a.error, response: answer })
    }
    return out
  }

  /** Marks one invoice as being sent, so two people cannot send it twice, and reads it as it stands from then on. */
  private claim(voucherId: string, actorId: string, mode: FbrMode): Promise<{ invoice: Invoice } | { number: string; error: string }> {
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 FROM "vouchers" WHERE id = ${voucherId} FOR UPDATE`   // waits for an edit under way
      const v = await tx.voucher.findUnique({ where: { id: voucherId }, include: INVOICE })
      if (!v || v.voucherType !== 'INV' || v.status !== 'posted') return { number: v?.voucherNumber ?? '', error: 'Only a posted invoice goes to FBR.' }
      const f = v.fbrInvoice
      if (f?.status === 'sending') return { number: v.voucherNumber, error: 'It is being sent right now.' }
      if (f?.mode === 'production' && f.status === 'sent') return { number: v.voucherNumber, error: `It is at FBR already, as ${f.fbrNumber}.` }
      if (f?.mode === 'production' && f.status === 'unsure') return { number: v.voucherNumber, error: 'FBR did not answer last time. Look for it in IRIS first, then say here if it is there.' }
      const data = { mode, status: 'sending', fbrNumber: null, error: null, sentById: actorId, sentAt: null }
      await tx.fbrInvoice.upsert({ where: { voucherId }, update: data, create: { voucherId, ...data } })
      return { invoice: v }
    }, { timeout: 20_000 })
  }

  /** After no answer, a person looks in IRIS: it is there under this number, or it is not and can go again. */
  async settle(voucherId: string, b: B) {
    await this.stuck()
    const f = await this.prisma.fbrInvoice.findUnique({ where: { voucherId } })
    if (f?.status !== 'unsure') fail('This invoice is not waiting for an answer.')
    const number = V.str(b.fbrNumber, 'FBR invoice number', { max: 40 })?.toUpperCase().replace(/\s+/g, '')
    if (number && !/^(\d{7}|\d{13})DI\d{13}$/.test(number)) fail('An FBR invoice number is your NTN or CNIC, then DI, then 13 digits.')
    if (!number && V.bool(b.notThere) !== true) fail('Enter the number from IRIS, or say it is not there.')
    if (number && await this.prisma.fbrInvoice.findUnique({ where: { fbrNumber: number } })) fail(`${number} is on another invoice.`)
    const { count } = await this.prisma.fbrInvoice.updateMany({ where: { voucherId, status: 'unsure' }, data: number ? { status: 'sent', fbrNumber: number, error: null, sentAt: new Date() } : { status: 'failed', error: 'Not found in IRIS.' } })
    if (!count) fail('Someone just changed this. Refresh the list.')
    return { ok: true }
  }

  /** The number and QR code for the invoice's PDF. FBR asks for QR version 2, 25 by 25, one inch wide. */
  async paper(voucherId: string) {
    const f = await this.prisma.fbrInvoice.findUnique({ where: { voucherId } })
    if (f?.status !== 'sent' || !f.fbrNumber) return null
    return { number: f.fbrNumber, sentAt: f.sentAt, test: f.mode === 'sandbox', qr: await QRCode.toDataURL(f.fbrNumber, { version: 2, errorCorrectionLevel: 'M', margin: 1, scale: 10 }) }
  }

  // ══ Who is registered ═══════════════════════════════════════════════════════

  /** Asks FBR about customers and vendors: registered for sales tax or not, and on the sales tax active list or not. */
  async lookUp(b: B) {
    const ids = await this.pick(b), { token } = await this.ready()
    const list = await this.prisma.accountingParty.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, taxNumber: true, cnic: true } })
    const out: { id: string; name: string; registered: boolean | null; active: boolean | null; error: string | null }[] = []
    for (const p of list) {
      const reg = fbrId(p.taxNumber, p.cnic), row = { id: p.id, name: p.name, registered: null as boolean | null, active: null as boolean | null, error: null as string | null }
      out.push(row)
      if (!reg) { row.error = 'It has no NTN or CNIC.'; continue }
      try {
        const type = String((await callFbr('GET', PATHS.registration(), token, { Registration_No: reg }))?.REGISTRATION_TYPE ?? '').toLowerCase()
        const status = String((await callFbr('GET', PATHS.active(), token, { regno: reg, date: todayIn(PKT_TZ) }))?.status ?? '').toLowerCase()
        row.registered = type === 'registered' ? true : type === 'unregistered' ? false : null
        row.active = status === 'active' ? true : /^in-?active$/.test(status) ? false : null
        if (row.registered === null && row.active === null) { row.error = 'FBR gave no clear answer.'; continue }
        await this.prisma.accountingParty.update({ where: { id: p.id }, data: { ...(row.registered !== null ? { fbrRegistered: row.registered } : {}), ...(row.active !== null ? { salesTaxActive: row.active } : {}) } })
      } catch (e) { if (!(e instanceof FbrError)) throw e; row.error = e.message }
    }
    return out
  }

  // ══ The withholding statement (section 165) ═════════════════════════════════

  /** Every payment under an income tax section and every salary taxed, in the columns FBR's statement file has. */
  async statement(q: Record<string, string | undefined>) {
    const from = V.str(q.from, 'From', { required: true })!, to = V.str(q.to, 'To', { required: true })!
    if (!MONTH.test(from) || !MONTH.test(to) || from > to) fail('Choose the months of the statement.')
    const { fbr } = await this.fa.settings()
    const [held, pay, slips] = await Promise.all([
      this.prisma.withholding.findMany({
        where: { date: { gte: dateOnly(`${from}-01`), lt: dateOnly(addDays(monthEnd(`${to}-01`), 1)) }, voucher: { status: 'posted' }, reversesId: null, taxCode: { levy: 'income', authority: 'FBR' } },
        include: { party: true, taxCode: { select: { name: true, section: true, fbrCode: true } }, deposit: true, voucher: { select: { voucherNumber: true } } }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      }),
      paidLines(this.prisma, { from, to }),
      this.prisma.taxDeposit.findMany({ where: { kind: 'salary', month: { gte: from, lte: to } } }),
    ])
    const people = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(pay.map(l => l.userId))] } }, select: { id: true, displayName: true, cnic: true, address: true } })).map(u => [u.id, u]))
    const slip = new Map(slips.map(d => [d.id, d]))
    const row = (x: { id: string; number: string | null; who: { name: string; ntn: string | null; cnic: string | null; address: string | null }; section: string; nature: string; code: string | null; date: string; amount: number; rate: number; tax: number; why: string; exemptNo: string | null; exemptFrom: string | null; deposit: { cprNo: string | null; depositedOn: Date | null } | null | undefined }) => {
      const nt = String(x.who.ntn ?? '').replace(/\D/g, ''), id = String(x.who.cnic ?? '').replace(/\D/g, '') || (nt.length === 13 ? nt : ''), taxed = x.tax > 0
      const ntn = nt.length === 8 ? `${nt.slice(0, 7)}-${nt[7]}` : '', cnic = id.length === 13 ? `${id.slice(0, 5)}-${id.slice(5, 12)}-${id.slice(12)}` : ''
      const cpr = taxed ? x.deposit?.cprNo ?? '' : '', paidOn = cpr ? fmtDateOnly(x.deposit?.depositedOn ?? null) ?? '' : ''
      return {
        id: x.id, number: x.number, section: x.section, idType: ntn ? 'N' : cnic ? 'C' : '', ntn, cnic, name: x.who.name, address: x.who.address?.replace(/\s+/g, ' ').trim() ?? '', nature: x.nature, code: x.code ?? '',
        date: x.date, amount: Math.round(x.amount), rate: x.rate, tax: Math.round(x.tax), deducted: taxed ? 'Y' : 'N', deposited: cpr && paidOn ? Math.round(x.tax) : 0, depositedOn: paidOn, cpr,
        law: taxed || x.exemptNo ? '' : x.why, exemptNo: taxed ? '' : x.exemptNo ?? '', exemptFrom: taxed ? '' : x.exemptFrom ?? '',
        missing: [!ntn && !cnic && (nt.length === 7 ? 'check digit of the NTN' : 'NTN or CNIC'), !x.who.address?.trim() && 'address', !x.code && 'FBR code', taxed && !cpr && 'CPR', cpr && !paidOn && 'deposit date'].filter(Boolean) as string[],
      }
    }
    return [
      ...held.map(w => row({
        id: w.id, number: w.voucher.voucherNumber, who: { name: w.party.name, ntn: w.party.taxNumber, cnic: w.party.cnic, address: [w.party.address, w.party.city].filter(Boolean).join(', ') }, section: w.taxCode.section ?? '', nature: w.taxCode.name,
        code: w.taxCode.fbrCode, date: fmtDateOnly(w.date)!, amount: n(w.amount), rate: n(w.rate), tax: n(w.tax), why: w.why ?? '', deposit: w.deposit,
        ...(w.party.exemptNo && (!w.party.exemptFrom || w.party.exemptFrom <= w.date) && (!w.party.exemptUntil || w.party.exemptUntil >= w.date) ? { exemptNo: w.party.exemptNo, exemptFrom: fmtDateOnly(w.party.exemptFrom) } : { exemptNo: null, exemptFrom: null }),
      })),
      ...pay.map(l => {
        const t = taxOf(l), p = people.get(l.userId)
        return row({
          id: l.lineId ?? `settlement:${l.settlementId}`, number: null, who: { name: p?.displayName ?? '', ntn: null, cnic: p?.cnic ?? null, address: p?.address ?? null }, section: '149', nature: 'Salary', code: fbr.salaryCode, date: monthEnd(`${l.month}-01`),
          amount: t.taxable, rate: t.taxable ? r2((t.tax / t.taxable) * 100) : 0, tax: t.tax, why: 'Below the taxable limit', exemptNo: null, exemptFrom: null, deposit: l.taxDepositId ? slip.get(l.taxDepositId) : null,
        })
      }).filter(r => r.amount > 0),
    ]
  }
}
