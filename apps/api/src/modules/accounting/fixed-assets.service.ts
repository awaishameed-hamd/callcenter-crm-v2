import { Injectable, NotFoundException, Inject, forwardRef, Logger } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import { Prisma } from '@prisma/client'
import { randomBytes } from 'crypto'
import * as QRCode from 'qrcode'
import { PrismaService } from '../prisma/prisma.service'
import { V, fail } from '../../common/utils/validate'
import { PKT_TZ, todayIn, dateOnly, fmtDateOnly, parseYmd, ymd, addDays, monthEnd } from '../../common/utils/time'
import { AccountingService } from './accounting.service'
import { fbrSettings, readFbrSettings, type FbrSettings } from './fbr'
import { COMPANY_KEY, FIXED_REASONS, companySettings, readCompany, readDays, readList, yearStart, type Company } from '../../common/company'
import { runEngine, posOf, posAfter, Params, Method, Ev, EngineIn } from './fa-engine'

/**
 * Fixed asset registers (user, 2026-12-23): property, plant and equipment (IAS 16), intangible assets (IAS 38,
 * IFRIC 12 concession rights) and investment property (IAS 40).
 *
 * The register holds no money of its own. Every voucher line on a register account (an asset class's cost account,
 * its accumulated depreciation, the revaluation surplus) carries the asset it belongs to, and the register's figures
 * are those lines. A line on a register account cannot be saved without its asset, and only the register writes
 * accumulated depreciation and the surplus, so the register and the ledger cannot differ.
 */

type Tx = Prisma.TransactionClient
type Db = PrismaService | Tx
type Acc = { id: string; accountName: string; accountCode: string; level3: string; level4: string | null; level5: string | null; parentId: string | null; isPosting: boolean }
export type Register = 'ppe' | 'intangible' | 'investment'
export type Alloc = { assetId?: string; asset?: Record<string, any>; amount: number; action: 'add' | 'reduce' | 'dispose'; portion?: number }
type LineOut = { accountId: string; debitPkr: number; creditPkr: number; foreignDebit?: number | null; foreignCredit?: number | null; description?: string | null; assetId?: string | null; assetEvent?: string | null; [k: string]: any }

const n = (v: Prisma.Decimal | number | null | undefined) => Number(v ?? 0)
const r2 = (v: number) => Math.round(v * 100) / 100
const money = (v: number) => r2(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export const REGISTERS: Record<string, Register> = {
  'Property, Plant & Equipment': 'ppe',
  'Intangible Assets': 'intangible',
  'Concession Assets': 'intangible',   // IFRIC 12: the operator's right to charge users is an intangible asset
  'Investment Properties': 'investment',
}
export const registerOf = (a: { level3: string | null }) => REGISTERS[a.level3 ?? ''] ?? null
/** An asset class: a cost account in one of the registers */
export const isCostAccount = (a: { level3: string | null; level4: string | null }) => !!registerOf(a) && a.level4 === 'Cost'
/**
 * Asset tags (user, 2026-12-23): only things you can stick a label on. Property, plant and equipment, less land,
 * buildings and work not yet finished; intangibles and investment property are never tagged.
 */
export const isTaggable = (a: { level3: string | null; level5?: string | null; accountName?: string | null }) =>
  registerOf(a) === 'ppe' && !/\bland\b|\bbuildings?\b|work.in.progress|\bcwip\b/i.test(`${a.level5 ?? ''} ${a.accountName ?? ''}`)
/** Accumulated depreciation, amortisation or impairment: written only by the register */
export const isRegisterOwned = (a: { level3: string | null; level4: string | null }) => !!registerOf(a) && a.level4 !== 'Cost'

const METHODS = ['slm', 'wdv', 'uop', 'none'] as const
const PREFIX: Record<Register, string> = { ppe: 'FA', intangible: 'IA', investment: 'IP' }
const FREQS = ['monthly', 'quarterly', 'yearly'] as const
/** Accounting settings (user, 2026-12-23, as a company's settings in QuickBooks): the reporting period depreciation posts by, which dimensions entries use, the investment property model */
export type Settings = Company & {
  ntn: string | null; strn: string | null
  frequency: (typeof FREQS)[number]; ipModel: 'cost' | 'fair_value'; useLocations: boolean; useProjects: boolean; useCostCentres: boolean
  currencies: string[]; lockDate: string | null; lockedBy: string | null; lockedAt: string | null; require2fa: boolean
  taxEnabled: boolean; reminderDays: number | null; fbr: FbrSettings
  menu: string[]; menuHidden: string[]
}
export const DEFAULT_CURRENCIES = ['PKR', 'USD', 'GBP', 'EUR']
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null)
const keyList = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 50 && new Set(v).size === v.length && v.every(k => typeof k === 'string' && /^[a-z]{1,30}$/.test(k))
const ACC_SELECT = { id: true, accountName: true, accountCode: true, level3: true, level4: true, level5: true, parentId: true, isPosting: true } as const
// As POSTED in accounting.service (not imported: the two files load each other)
const VOUCHER_LIVE: Prisma.VoucherWhereInput = { status: { in: ['posted', 'reversed'] } }

type Fig = { cost: number; acc: number; surplus: number; pl: number; depBooked: number; transferBooked: number; impairmentNet: number; disposed: boolean; disposedOn: string | null; ca: number }
type State = {
  asset: Prisma.FixedAssetGetPayload<{ include: { changes: true; usage: true } }>
  account: Acc; register: Register; model: 'cost' | 'revaluation' | 'fair_value'
  accDepId: string; expenseId: string; transferSurplus: boolean
  input: EngineIn; fig: Fig
}

@Injectable()
export class FixedAssetsService {
  private log = new Logger('FixedAssets')
  constructor(private prisma: PrismaService, @Inject(forwardRef(() => AccountingService)) private acc: AccountingService) {}

  // ══ Settings, classes and rooms ═══════════════════════════════════════════

  async settings(): Promise<Settings> {
    const raw = await this.prisma.appSetting.findUnique({ where: { key: COMPANY_KEY } })
    const s = raw ? JSON.parse(raw.value) : {}
    return {
      // Company profile (user, 2026-12-23): printed on asset tags, invoices, statements and other papers; and the lists of the books
      ...readCompany(s), ntn: str(s.ntn), strn: str(s.strn),
      // Currencies entries may use; PKR is the books' own currency and always first
      currencies: Array.isArray(s.currencies) && s.currencies.length ? ['PKR', ...s.currencies.filter((c: string) => c !== 'PKR')] : DEFAULT_CURRENCIES,
      // Books lock (user, 2026-12-23): nothing posted on or before it changes; enforced by a database trigger, not only here
      lockDate: str(s.lockDate), lockedBy: str(s.lockedBy), lockedAt: str(s.lockedAt),
      require2fa: s.require2fa === true,
      // Sales tax and withholding on entries (Phase 3): off until switched on, so the forms stay as they were
      taxEnabled: s.taxEnabled === true,
      // Payment reminders (Phase 4): days after the due date an overdue invoice is emailed once; off when empty
      reminderDays: Number.isInteger(s.reminderDays) && s.reminderDays > 0 ? s.reminderDays : null,
      // FBR digital invoicing: off until switched on; its tokens are kept apart and never read out
      fbr: fbrSettings(s.fbr),
      // The sidebar's Accounting submenu (user, 2026-12-25): its sections in order, and those taken off it. The web knows the sections
      menu: keyList(s.menu) ? s.menu : [], menuHidden: keyList(s.menuHidden) ? s.menuHidden : [],
      frequency: FREQS.includes(s.frequency) ? s.frequency : 'monthly', ipModel: s.ipModel === 'fair_value' ? 'fair_value' : 'cost',
      // Dimensions stay on until switched off, as entries showed them before this setting existed
      useLocations: s.useLocations !== false, useProjects: s.useProjects !== false, useCostCentres: s.useCostCentres !== false,
    }
  }

  async saveSettings(b: Record<string, any>, actor?: { id: string; role: string; displayName?: string }) {
    const cur = await this.settings()
    const frequency = V.oneOf(b.frequency, 'Depreciation period', FREQS) ?? cur.frequency
    const ipModel = (V.oneOf(b.ipModel, 'Investment property model', ['cost', 'fair_value'] as const) ?? cur.ipModel) as Settings['ipModel']
    // IAS 40.30-31: one model for all investment property; changing it once property is held is a policy change done outside this screen
    if (ipModel !== cur.ipModel && (await this.prisma.voucherLine.count({ where: { asset: { accountId: { in: await this.costIds('investment') } } } }))) {
      fail('Investment property already has entries. The model cannot change now (IAS 40.31).')
    }
    // The lock date moves only by an admin or director (QuickBooks: only admins set the closing date)
    let lockDate = cur.lockDate, lockedBy = cur.lockedBy, lockedAt = cur.lockedAt
    if (b.lockDate !== undefined && (b.lockDate || null) !== cur.lockDate) {
      if (!actor || !['ADMIN', 'DIRECTOR'].includes(actor.role)) fail('Only an admin or director can change the lock date.')
      const d = b.lockDate ? V.date(b.lockDate, 'Lock date', { required: true })! : null
      lockDate = d
      if (lockDate && lockDate > todayIn(PKT_TZ)) fail('The lock date cannot be in the future.')
      lockedBy = actor.displayName ?? actor.id; lockedAt = new Date().toISOString()
    }
    const require2fa = V.bool(b.require2fa) ?? cur.require2fa
    if (require2fa !== cur.require2fa && (!actor || !['ADMIN', 'DIRECTOR'].includes(actor.role))) fail('Only an admin or director can change the two-step sign-in rule.')
    const fbr = readFbrSettings(b.fbr, cur.fbr)
    if (JSON.stringify(fbr) !== JSON.stringify(cur.fbr) && (!actor || !['ADMIN', 'DIRECTOR'].includes(actor.role))) fail('Only an admin or director can change the FBR settings.')
    let currencies = cur.currencies
    if (b.currencies !== undefined) {
      if (!Array.isArray(b.currencies)) fail('Currencies must be a list.')
      currencies = ['PKR', ...[...new Set((b.currencies as unknown[]).map(c => String(c).trim().toUpperCase()))].filter(c => c !== 'PKR')]
      const bad = currencies.find(c => !/^[A-Z]{3}$/.test(c))
      if (bad) fail(`${bad} is not a currency code. Use the three letter code, for example USD.`)
      if (currencies.length > 30) fail('Keep at most 30 currencies.')
      const notIn = { currency: { notIn: currencies } }
      const used = (await this.prisma.voucher.findFirst({ where: notIn, select: { currency: true } }))
        ?? (await this.prisma.account.findFirst({ where: notIn, select: { currency: true } }))
        ?? (await this.prisma.accountingParty.findFirst({ where: notIn, select: { currency: true } }))
      if (used) fail(`${used.currency} is used on entries, accounts or customers and vendors, so it cannot be removed.`)
    }
    const email = b.email === undefined ? cur.email : V.str(b.email, 'Company email', { max: 120 }) ?? null
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('The company email is not valid.')
    const logoKey = b.logoKey === undefined ? cur.logoKey : (V.str(b.logoKey, 'Logo') ?? null)
    if (logoKey && !/^accounting\/[0-9a-f-]{36}\.(png|jpg|jpeg|webp)$/i.test(logoKey)) fail('The logo must be a PNG, JPG or WebP picture uploaded here.')
    const menu = b.menu ?? cur.menu, menuHidden = b.menuHidden ?? cur.menuHidden
    if (!keyList(menu) || !keyList(menuHidden)) fail('The accounting menu is not a valid list.')
    const text = (k: string, label: string, max: number) => (b[k] === undefined ? (cur as any)[k] : V.str(b[k], label, { max }) ?? null)
    const reasons = (k: 'creditReasons' | 'debitReasons', label: string) => (b[k] === undefined ? cur[k] : readList(b[k], label, FIXED_REASONS[k]))
    const next: Settings = {
      thanksLine: text('thanksLine', 'The closing line', 200),
      paymentMethods: b.paymentMethods === undefined ? cur.paymentMethods : readList(b.paymentMethods, 'Payment methods'),
      invoiceMethods: b.invoiceMethods === undefined ? cur.invoiceMethods : readList(b.invoiceMethods, 'Payment methods'),
      paymentTerms: b.paymentTerms === undefined ? cur.paymentTerms : readDays(b.paymentTerms, 'Payment terms'),
      creditReasons: reasons('creditReasons', 'Credit note reasons'), debitReasons: reasons('debitReasons', 'Debit note reasons'),
      matchDays: V.int(b.matchDays, 'Days to match', { min: 0, max: 60 }) ?? cur.matchDays, yearStart: V.int(b.yearStart, 'First month of the year', { min: 1, max: 12 }) ?? cur.yearStart,
      invoiceDays: V.int(b.invoiceDays, 'Days to pay', { min: 0, max: 365 }) ?? cur.invoiceDays,
      companyName: V.str(b.companyName, 'Company name', { max: 120 }) ?? cur.companyName,
      address: text('address', 'Address', 300), phone: text('phone', 'Phone', 40), email, ntn: text('ntn', 'NTN', 30), strn: text('strn', 'STRN', 30), logoKey,
      currencies, lockDate, lockedBy, lockedAt, require2fa, taxEnabled: V.bool(b.taxEnabled) ?? cur.taxEnabled,
      reminderDays: b.reminderDays === undefined ? cur.reminderDays : V.int(b.reminderDays, 'Reminder days', { min: 1, max: 90 }) ?? null, fbr, menu, menuHidden,
      frequency, ipModel,
      useLocations: V.bool(b.useLocations) ?? cur.useLocations, useProjects: V.bool(b.useProjects) ?? cur.useProjects, useCostCentres: V.bool(b.useCostCentres) ?? cur.useCostCentres,
    }
    const value = JSON.stringify(next)
    await this.prisma.appSetting.upsert({ where: { key: COMPANY_KEY }, update: { value }, create: { key: COMPANY_KEY, value } })
    return next
  }

  private async costIds(reg?: Register) {
    const all = await this.prisma.account.findMany({ where: { level3: { in: Object.keys(REGISTERS) }, level4: 'Cost' }, select: { id: true, level3: true } })
    return all.filter(a => !reg || REGISTERS[a.level3] === reg).map(a => a.id)
  }

  /** Every asset class (cost account) with its register settings; accounts it would use are suggested, not made, until saved */
  async classes() {
    const accs = await this.prisma.account.findMany({ where: { level3: { in: Object.keys(REGISTERS) }, isActive: true }, select: ACC_SELECT, orderBy: { accountCode: 'asc' } })
    const rows = await this.prisma.fixedAssetClass.findMany()
    const counts = await this.prisma.fixedAsset.groupBy({ by: ['accountId'], _count: true })
    const expenses = await this.prisma.account.findMany({ where: { level3: { in: ['Depreciation', 'Amortization'] }, isPosting: true, isActive: true }, select: ACC_SELECT })
    const s = await this.settings()
    return accs.filter(a => a.isPosting && isCostAccount(a)).map(a => {
      const r = rows.find(x => x.accountId === a.id)
      const reg = registerOf(a)!
      const accDep = r?.accDepAccountId ? accs.find(x => x.id === r.accDepAccountId) : this.matchAccDep(a, accs)
      const exp = r?.expenseAccountId ? expenses.find(x => x.id === r.expenseAccountId) : this.matchExpense(a, accs, expenses)
      return {
        accountId: a.id, accountCode: a.accountCode, accountName: a.accountName, family: a.level5 ?? '', register: reg,
        parentName: a.parentId ? accs.find(x => x.id === a.parentId)?.accountName ?? null : null,
        accDepAccountId: accDep?.id ?? null, accDepName: accDep?.accountName ?? null,
        expenseAccountId: exp?.id ?? null, expenseName: exp?.accountName ?? null,
        model: reg === 'investment' ? (s.ipModel === 'fair_value' ? 'fair_value' : 'cost') : (r?.model ?? 'cost'),
        method: r?.method ?? (/land/i.test(`${a.accountName} ${a.level5}`) || /work in progress/i.test(`${a.accountName} ${a.level5}`) ? 'none' : 'slm'),
        lifeMonths: r?.lifeMonths ?? null, rate: r?.rate != null ? n(r.rate) : null, transferSurplus: r?.transferSurplus ?? false,
        saved: !!r, assets: counts.find(c => c.accountId === a.id)?._count ?? 0,
      }
    })
  }

  private baseOf(a: Acc, accs: Acc[]) { return a.parentId ? accs.find(x => x.id === a.parentId) ?? a : a }

  private matchAccDep(a: Acc, accs: Acc[]) {
    const fam = accs.filter(x => x.isPosting && x.level3 === a.level3 && x.level4 !== 'Cost' && /accumulated/i.test(`${x.level4} ${x.accountName}`) && !/impairment/i.test(x.level4 ?? '') && (x.level5 ?? '') === (a.level5 ?? ''))
    const base = this.baseOf(a, accs).accountName.toLowerCase()
    return fam.find(x => x.accountName.toLowerCase().includes(base)) ?? fam[0] ?? null
  }

  private matchExpense(a: Acc, accs: Acc[], expenses: Acc[]) {
    const base = this.baseOf(a, accs).accountName.toLowerCase()
    const l3 = registerOf(a) === 'intangible' ? 'Amortization' : 'Depreciation'
    return expenses.find(x => x.level3 === l3 && x.accountName.toLowerCase().endsWith(base)) ?? null
  }

  async saveClass(accountId: string, b: Record<string, any>) {
    const a = await this.prisma.account.findUnique({ where: { id: accountId }, select: ACC_SELECT })
    if (!a || !isCostAccount(a) || !a.isPosting) fail('Pick a cost account under PPE, Intangible Assets or Investment Properties.')
    const reg = registerOf(a)!
    const accDepAccountId = V.str(b.accDepAccountId, 'Accumulated depreciation account') ?? null
    const expenseAccountId = V.str(b.expenseAccountId, 'Depreciation account') ?? null
    if (accDepAccountId) {
      const x = await this.prisma.account.findUnique({ where: { id: accDepAccountId }, select: ACC_SELECT })
      if (!x || !isRegisterOwned(x) || registerOf(x) !== reg || !x.isPosting) fail('The accumulated depreciation account must be a posting account under the same register, not a cost account.')
    }
    if (expenseAccountId) {
      const x = await this.prisma.account.findUnique({ where: { id: expenseAccountId }, select: { accountType: true, isPosting: true } })
      if (!x || x.accountType !== 'expense' || !x.isPosting) fail('The depreciation account must be a posting expense account.')
    }
    const model = reg === 'investment' ? 'cost' : (V.oneOf(b.model, 'Model', ['cost', 'revaluation'] as const) ?? 'cost')
    const prev = await this.prisma.fixedAssetClass.findUnique({ where: { accountId } })
    if (prev?.model === 'revaluation' && model === 'cost' && (await this.prisma.voucherLine.count({ where: { assetEvent: 'revaluation', asset: { accountId } } }))) {
      fail('This class has been revalued. Going back to the cost model is a change in accounting policy (IAS 8.19), made outside the register.')
    }
    if (prev && prev.accDepAccountId && accDepAccountId !== prev.accDepAccountId && (await this.prisma.voucherLine.count({ where: { accountId: prev.accDepAccountId, asset: { accountId } } }))) {
      fail('Depreciation is already posted to the current accumulated depreciation account. It cannot change now.')
    }
    const method = V.oneOf(b.method, 'Method', METHODS) ?? 'slm'
    const data = {
      accDepAccountId, expenseAccountId, model, method,
      lifeMonths: V.int(b.lifeMonths, 'Useful life', { min: 1, max: 1200 }) ?? null,
      rate: V.num(b.rate, 'Rate', { min: 0.01, max: 100 }) ?? null,
      transferSurplus: V.bool(b.transferSurplus) ?? false,
    }
    await this.prisma.fixedAssetClass.upsert({ where: { accountId }, update: data, create: { accountId, ...data } })
    return this.ensureClass(this.prisma, accountId)
  }

  /** The class's accounts, made now if the chart lacks them (as the books' own accounts are) */
  private async ensureClass(db: Db, accountId: string) {
    const a = await db.account.findUnique({ where: { id: accountId }, select: ACC_SELECT })
    if (!a || !isCostAccount(a)) fail('Not an asset class account.')
    const reg = registerOf(a)!
    const row = await db.fixedAssetClass.findUnique({ where: { accountId } })
    let accDepId = row?.accDepAccountId ?? null, expenseId = row?.expenseAccountId ?? null
    if (!accDepId || !expenseId) {
      const accs = await db.account.findMany({ where: { level3: a.level3 }, select: ACC_SELECT })
      const base = this.baseOf(a, accs.concat(a.parentId ? [] : []))
      const baseAcc = a.parentId ? (await db.account.findUnique({ where: { id: a.parentId }, select: ACC_SELECT })) ?? a : a
      const amort = reg === 'intangible'
      if (!accDepId) {
        const hit = this.matchAccDep(a, accs)
        if (hit) accDepId = hit.id
        else {
          let code = baseAcc.accountCode.split('-')[0]
          code = code.slice(0, 3) + '2' + code.slice(4)
          while (await db.account.findUnique({ where: { accountCode: code }, select: { id: true } })) code = String(Number(code) + 1)
          const made = await db.account.create({ data: {
            accountCode: code, accountName: `Accumulated ${amort ? 'Amortisation' : 'Depreciation'} on ${baseAcc.accountName}`,
            level1: 'Assets', level2: 'Non-Current Assets', level3: a.level3, level4: amort ? 'Accumulated Amortization' : 'Accumulated Depreciation', level5: a.level5,
            accountType: 'asset', normalBalance: 'debit', currency: 'PKR', isPosting: true, isActive: true,
          } })
          accDepId = made.id
        }
      }
      if (!expenseId) {
        const l3 = amort ? 'Amortization' : 'Depreciation'
        const expenses = await db.account.findMany({ where: { level3: l3, isPosting: true, isActive: true }, select: ACC_SELECT })
        const hit = expenses.find(x => x.accountName.toLowerCase().endsWith(baseAcc.accountName.toLowerCase()))
        if (hit) expenseId = hit.id
        else {
          const prefix = amort ? '572' : '571'
          const last = await db.account.findFirst({ where: { accountCode: { startsWith: prefix } }, orderBy: { accountCode: 'desc' }, select: { accountCode: true } })
          let code = last && /^\d{9}$/.test(last.accountCode) ? String(Number(last.accountCode) + 1) : `${prefix}000001`
          while (await db.account.findUnique({ where: { accountCode: code }, select: { id: true } })) code = String(Number(code) + 1)
          const made = await db.account.create({ data: {
            accountCode: code, accountName: `${amort ? 'Amortization' : 'Depreciation'} on ${baseAcc.accountName}`,
            level1: 'Expenses', level2: 'Operating Expenses', level3: l3, accountType: 'expense', normalBalance: 'debit', currency: 'PKR', isPosting: true, isActive: true,
          } })
          expenseId = made.id
        }
      }
      void base
      await db.fixedAssetClass.upsert({ where: { accountId }, update: { accDepAccountId: accDepId, expenseAccountId: expenseId }, create: { accountId, accDepAccountId: accDepId, expenseAccountId: expenseId } })
    }
    const s = await this.settings()
    const model: State['model'] = reg === 'investment' ? (s.ipModel === 'fair_value' ? 'fair_value' : 'cost') : row?.model === 'revaluation' ? 'revaluation' : 'cost'
    return { account: a, register: reg, accDepId: accDepId!, expenseId: expenseId!, model, transferSurplus: !!row?.transferSurplus, cls: row }
  }

  subLocations() {
    return this.prisma.assetSubLocation.findMany({ orderBy: [{ locationId: 'asc' }, { name: 'asc' }] })
  }

  async saveSubLocation(id: string | null, b: Record<string, any>) {
    const name = V.str(b.name, 'Name', { required: true, max: 100 })!
    const locationId = V.str(b.locationId, 'Office') ?? null
    if (locationId && !(await this.prisma.location.findUnique({ where: { id: locationId }, select: { id: true } }))) fail('The selected office is invalid.')
    const isActive = V.bool(b.isActive) ?? true
    const clash = await this.prisma.assetSubLocation.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, locationId, ...(id ? { id: { not: id } } : {}) } })
    if (clash) fail(`${name} is already there.`)
    return id ? this.prisma.assetSubLocation.update({ where: { id }, data: { name, locationId, isActive } }) : this.prisma.assetSubLocation.create({ data: { name, locationId, isActive } })
  }

  // ══ Reading the register ══════════════════════════════════════════════════

  private async sysIds() {
    const [surplus, impairment, revalLoss] = await Promise.all([this.acc.findSystemAccount('revalSurplus'), this.acc.findSystemAccount('impairmentLoss'), this.acc.findSystemAccount('revaluationLoss')])
    return { surplus: surplus?.id ?? null, impairment: impairment?.id ?? null, revalLoss: revalLoss?.id ?? null }
  }

  private splitOf(v: Prisma.JsonValue | null): { accountId: string; percent: number }[] | null {
    return Array.isArray(v) && v.length ? (v as any[]).map(x => ({ accountId: String(x.accountId), percent: Number(x.percent) })) : null
  }

  private paramsOf(x: { method: string; lifeMonths: number | null; rate: Prisma.Decimal | null; totalUnits: Prisma.Decimal | null; residual: Prisma.Decimal }): Params {
    return { method: x.method as Method, lifeMonths: x.lifeMonths, rate: x.rate != null ? n(x.rate) : null, totalUnits: x.totalUnits != null ? n(x.totalUnits) : null, residual: n(x.residual) }
  }

  /** Everything the rules need about some assets, from their ledger lines (leaving out one voucher being re-saved) */
  private async states(db: Db, ids: string[], exceptVoucher?: string): Promise<Map<string, State>> {
    const out = new Map<string, State>()
    if (!ids.length) return out
    const [assets, lines, sys] = await Promise.all([
      db.fixedAsset.findMany({ where: { id: { in: ids } }, include: { changes: { orderBy: { createdAt: 'asc' } }, usage: true } }),
      db.voucherLine.findMany({
        where: { assetId: { in: ids }, voucher: VOUCHER_LIVE, ...(exceptVoucher ? { voucherId: { not: exceptVoucher } } : {}) },
        select: { assetId: true, accountId: true, debitPkr: true, creditPkr: true, assetEvent: true, account: { select: { level3: true, level4: true } }, voucher: { select: { date: true } } },
      }),
      this.sysIds(),
    ])
    for (const asset of assets) {
      const cls = await this.ensureClass(db, asset.accountId)
      const mine = lines.filter(l => l.assetId === asset.id)
      const fig: Fig = { cost: 0, acc: 0, surplus: 0, pl: 0, depBooked: 0, transferBooked: 0, impairmentNet: 0, disposed: false, disposedOn: null, ca: 0 }
      const events: Ev[] = []
      for (const l of mine) {
        const d = n(l.debitPkr), c = n(l.creditPkr), date = fmtDateOnly(l.voucher.date)!
        if (isCostAccount(l.account)) {
          fig.cost += d - c
          if (l.assetEvent !== 'depreciation') events.push({ pos: posOf(date), cost: d - c, acc: 0, kind: l.assetEvent ?? 'addition' })
        } else if (isRegisterOwned(l.account)) {
          fig.acc += c - d
          if (l.assetEvent === 'depreciation') fig.depBooked += c - d
          else events.push({ pos: posOf(date), cost: 0, acc: c - d, kind: l.assetEvent ?? 'addition' })
          if (l.assetEvent === 'impairment') fig.impairmentNet += c - d
          if (l.assetEvent === 'reversal') fig.impairmentNet += c - d
        } else if (l.accountId === sys.surplus) {
          fig.surplus += c - d
          if (l.assetEvent === 'surplus_transfer') fig.transferBooked += d - c
        } else if (l.accountId === sys.impairment || l.accountId === sys.revalLoss) {
          fig.pl += d - c
        }
        if (l.assetEvent === 'disposal' && isCostAccount(l.account) && c > d && (!fig.disposedOn || date > fig.disposedOn)) fig.disposedOn = date
      }
      for (const k of ['cost', 'acc', 'surplus', 'pl', 'depBooked', 'transferBooked', 'impairmentNet'] as const) fig[k] = r2(fig[k])
      fig.ca = r2(fig.cost - fig.acc)
      fig.disposed = !!fig.disposedOn && Math.abs(fig.cost) < 0.005
      if (!fig.disposed) fig.disposedOn = null

      // Changes: the latest correction (retrospective) becomes the base; estimates after it apply from their dates
      let base = this.paramsOf(asset)
      let later = asset.changes
      const lastFix = asset.changes.map(c => c.kind).lastIndexOf('correction')
      if (lastFix >= 0) { base = this.paramsOf(asset.changes[lastFix]); later = asset.changes.slice(lastFix + 1) }
      const fv = cls.model === 'fair_value'
      const input: EngineIn = {
        start: asset.availableDate ? posOf(fmtDateOnly(asset.availableDate)!) : null,
        base: fv ? { ...base, method: 'none' } : base,
        changes: fv ? [] : later.filter(c => c.kind === 'estimate').map(c => ({ pos: posOf(fmtDateOnly(c.date)!), params: this.paramsOf(c) })),
        events,
        usage: asset.usage.map(u => ({ pos: posOf(fmtDateOnly(u.month)!) + 1, units: n(u.units) })),
        heldFrom: asset.heldForSaleAt ? posOf(fmtDateOnly(asset.heldForSaleAt)!) : null,
      }
      out.set(asset.id, { asset, account: cls.account, register: cls.register, model: cls.model, accDepId: cls.accDepId, expenseId: cls.expenseId, transferSurplus: cls.transferSurplus, input, fig })
    }
    return out
  }

  private async state(db: Db, id: string) {
    const s = (await this.states(db, [id])).get(id)
    if (!s) throw new NotFoundException('Asset not found.')
    return s
  }

  /** Balances of many assets at once, straight from the ledger */
  private async balances(where: Prisma.VoucherLineWhereInput = {}) {
    const groups = await this.prisma.voucherLine.groupBy({ by: ['assetId', 'accountId', 'assetEvent'], where: { assetId: { not: null }, voucher: VOUCHER_LIVE, ...where }, _sum: { debitPkr: true, creditPkr: true } })
    const accs = new Map((await this.prisma.account.findMany({ where: { id: { in: [...new Set(groups.map(g => g.accountId))] } }, select: { id: true, level3: true, level4: true } })).map(a => [a.id, a]))
    const out = new Map<string, { cost: number; acc: number; disposal: boolean }>()
    for (const g of groups) {
      const a = accs.get(g.accountId)!, b = out.get(g.assetId!) ?? { cost: 0, acc: 0, disposal: false }
      const d = n(g._sum.debitPkr), c = n(g._sum.creditPkr)
      if (isCostAccount(a)) { b.cost += d - c; if (g.assetEvent === 'disposal') b.disposal = true }
      else if (isRegisterOwned(a)) b.acc += c - d
      out.set(g.assetId!, b)
    }
    return out
  }

  private statusOf(a: { availableDate: Date | null; heldForSaleAt: Date | null }, b?: { cost: number; disposal: boolean }) {
    if (b?.disposal && Math.abs(b.cost) < 0.005) return 'disposed'
    if (a.heldForSaleAt) return 'held'
    if (!a.availableDate) return 'construction'
    return 'active'
  }

  async list(q: Record<string, string | undefined>) {
    const reg = (['ppe', 'intangible', 'investment'] as const).find(r => r === q.register)
    const accounts = await this.prisma.account.findMany({ where: { level3: { in: Object.keys(REGISTERS) } }, select: ACC_SELECT })
    const accMap = new Map(accounts.map(a => [a.id, a]))
    const where: Prisma.FixedAssetWhereInput = {
      ...(reg ? { accountId: { in: accounts.filter(a => registerOf(a) === reg).map(a => a.id) } } : {}),
      ...(q.accountId ? { accountId: q.accountId } : {}),
      ...(q.locationId ? { locationId: q.locationId } : {}),
      ...(q.subLocationId ? { subLocationId: q.subLocationId } : {}),
      ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { code: { contains: q.q, mode: 'insensitive' } }, { serialNo: { contains: q.q, mode: 'insensitive' } }] } : {}),
    }
    const today = todayIn(PKT_TZ)
    const [assets, bal, locations, year] = await Promise.all([
      this.prisma.fixedAsset.findMany({ where, include: { subLocation: { select: { name: true } } }, orderBy: { code: 'asc' } }),
      this.balances(),
      this.prisma.location.findMany({ select: { id: true, name: true } }),
      this.prisma.voucherLine.groupBy({ by: ['assetId', 'accountId', 'assetEvent'], where: { assetId: { not: null }, accountId: { in: [...accMap.keys()] }, voucher: { ...VOUCHER_LIVE, date: { gte: dateOnly(yearStart(today, (await companySettings(this.prisma)).yearStart)), lte: dateOnly(today) } } }, _sum: { debitPkr: true, creditPkr: true } }),
    ])
    const rows = assets.map(a => {
      const b = bal.get(a.id), acc = accMap.get(a.accountId)
      const cost = r2(b?.cost ?? 0), ad = r2(b?.acc ?? 0)
      return {
        id: a.id, code: a.code, name: a.name, serialNo: a.serialNo, accountId: a.accountId, className: acc?.accountName ?? '', family: acc?.level5 ?? '',
        register: acc ? registerOf(acc) : null, location: locations.find(l => l.id === a.locationId)?.name ?? null, subLocation: a.subLocation?.name ?? null,
        purchaseDate: fmtDateOnly(a.purchaseDate), availableDate: fmtDateOnly(a.availableDate), method: a.method,
        cost, acc: ad, nbv: r2(cost - ad), status: this.statusOf(a, b), parentId: a.parentId, taggable: !!acc && isTaggable(acc),
      }
    }).filter(r => !q.status || q.status === 'all' ? q.status === 'all' || r.status !== 'disposed' : r.status === q.status)
    const sum = (k: 'cost' | 'acc' | 'nbv') => r2(rows.reduce((s, r) => s + r[k], 0))
    // Since 1 January, for the assets listed; the same events as Added and Depreciation on the Movement
    const shown = new Set(rows.map(r => r.id))
    let added = 0, depreciation = 0
    for (const g of year) {
      if (!shown.has(g.assetId!)) continue
      const d = n(g._sum.debitPkr) - n(g._sum.creditPkr), ev = g.assetEvent ?? 'addition'
      if (isCostAccount(accMap.get(g.accountId)!)) { if (['opening', 'addition', 'reduction'].includes(ev)) added += d }
      else if (ev === 'depreciation') depreciation -= d
    }
    return { rows, totals: { count: rows.length, cost: sum('cost'), acc: sum('acc'), nbv: sum('nbv'), added: r2(added), depreciation: r2(depreciation) } }
  }

  /** Assets of one class for the voucher panel, with what is left of each */
  async options(accountId: string) {
    const cls = await this.classes()
    const c = cls.find(x => x.accountId === accountId)
    if (!c) fail('Not an asset class account.')
    const assets = await this.prisma.fixedAsset.findMany({ where: { accountId }, orderBy: { code: 'asc' } })
    const bal = await this.balances({ assetId: { in: assets.map(a => a.id) } })
    return {
      class: c,
      assets: assets.map(a => {
        const b = bal.get(a.id)
        return { id: a.id, code: a.code, name: a.name, cost: r2(b?.cost ?? 0), acc: r2(b?.acc ?? 0), nbv: r2((b?.cost ?? 0) - (b?.acc ?? 0)), status: this.statusOf(a, b) }
      }).filter(a => a.status !== 'disposed'),
    }
  }

  async detail(id: string) {
    const s = await this.state(this.prisma, id)
    const a = s.asset
    const lines = await this.prisma.voucherLine.findMany({
      where: { assetId: id, voucher: VOUCHER_LIVE },
      select: { id: true, debitPkr: true, creditPkr: true, assetEvent: true, description: true, account: { select: { accountName: true, level3: true, level4: true } }, voucher: { select: { id: true, voucherNumber: true, voucherType: true, date: true, status: true } } },
      orderBy: [{ voucher: { date: 'asc' } }, { createdAt: 'asc' }],
    })
    const voucherIds = [...new Set(lines.map(l => l.voucher.id))]
    const files = await this.prisma.accountingAttachment.findMany({
      where: { OR: [{ attachableType: { in: ['asset_photo', 'asset_doc'] }, attachableId: id }, { attachableType: 'voucher', attachableId: { in: voucherIds } }] },
      orderBy: { createdAt: 'asc' },
    })
    const today = todayIn(PKT_TZ)
    const now = runEngine(s.input, posAfter(today))
    const costModel = s.model === 'revaluation' ? runEngine({ ...s.input, skip: ['revaluation'] }, posAfter(today)) : null
    // The next periods, as the runs would post them
    const { frequency, yearStart: first } = await this.settings()
    const ends = this.periodEnds(addDays(today, 1), ymd(parseYmd(today).y + 2, 12, 31), frequency, first).slice(0, 12)
    let prev = runEngine(s.input, posAfter(today)).dep
    const projection = ends.map(e => { const d = runEngine(s.input, posAfter(e)).dep; const row = { periodEnd: e, charge: r2(d - prev) }; prev = d; return row })
    const [loc, sub, parts, parent] = await Promise.all([
      a.locationId ? this.prisma.location.findUnique({ where: { id: a.locationId }, select: { id: true, name: true } }) : null,
      a.subLocationId ? this.prisma.assetSubLocation.findUnique({ where: { id: a.subLocationId } }) : null,
      this.prisma.fixedAsset.findMany({ where: { parentId: id }, select: { id: true, code: true, name: true } }),
      a.parentId ? this.prisma.fixedAsset.findUnique({ where: { id: a.parentId }, select: { id: true, code: true, name: true } }) : null,
    ])
    const current = a.changes.length ? this.paramsOf(a.changes[a.changes.length - 1]) : this.paramsOf(a)
    return {
      asset: {
        id: a.id, code: a.code, name: a.name, description: a.description, serialNo: a.serialNo, accountId: a.accountId, className: s.account.accountName, family: s.account.level5,
        register: s.register, model: s.model, locationId: a.locationId, location: loc?.name ?? null, subLocationId: a.subLocationId, subLocation: sub?.name ?? null,
        purchaseDate: fmtDateOnly(a.purchaseDate), availableDate: fmtDateOnly(a.availableDate), heldForSaleAt: fmtDateOnly(a.heldForSaleAt),
        method: a.method, lifeMonths: a.lifeMonths, rate: a.rate != null ? n(a.rate) : null, totalUnits: a.totalUnits != null ? n(a.totalUnits) : null, residual: n(a.residual),
        fairValue: a.fairValue != null ? n(a.fairValue) : null, fairValueDate: fmtDateOnly(a.fairValueDate), parentId: a.parentId, parent, parts,
        projectId: a.projectId, project: a.projectId ? (await this.prisma.project.findUnique({ where: { id: a.projectId }, select: { name: true } }))?.name ?? null : null,
        expenseSplit: this.splitOf(a.expenseSplit), expenseAccountId: s.expenseId,
        sourceVoucherId: a.sourceVoucherId, transferSurplus: s.transferSurplus, taggable: isTaggable(s.account),
      },
      current,
      locked: s.fig.depBooked !== 0 || a.changes.length > 0,
      figures: {
        ...s.fig, status: this.statusOf(a, { cost: s.fig.cost, disposal: s.fig.disposed }),
        dueNow: r2(now.dep - s.fig.depBooked), lifeEnded: now.lifeEnded,
        costModelCa: costModel ? r2(costModel.ca + (now.dep - costModel.dep) - (now.dep - costModel.dep)) : null,
      },
      history: lines.map(l => ({
        id: l.id, date: fmtDateOnly(l.voucher.date), voucherId: l.voucher.id, voucherNumber: l.voucher.voucherNumber, voucherType: l.voucher.voucherType, status: l.voucher.status,
        event: l.assetEvent, account: l.account.accountName, part: isCostAccount(l.account) ? 'cost' : isRegisterOwned(l.account) ? 'acc' : 'other',
        debit: n(l.debitPkr), credit: n(l.creditPkr), description: l.description,
      })),
      changes: a.changes.map(c => ({ id: c.id, kind: c.kind, date: fmtDateOnly(c.date), ...this.paramsOf(c), note: c.note, voucherId: c.voucherId, createdAt: c.createdAt })),
      usage: a.usage.map(u => ({ month: fmtDateOnly(u.month)!.slice(0, 7), units: n(u.units) })).sort((x, y) => (x.month < y.month ? 1 : -1)),
      projection,
      files: files.map(f => ({ id: f.id, kind: f.attachableType === 'asset_photo' ? 'photo' : f.attachableType === 'asset_doc' ? 'document' : 'voucher', voucherId: f.attachableType === 'voucher' ? f.attachableId : null, name: f.originalName, key: f.filePath, mimeType: f.mimeType, size: f.fileSize })),
    }
  }

  // ══ The asset's own details ═══════════════════════════════════════════════

  private async nextCode(db: Db, reg: Register) {
    const p = PREFIX[reg]
    const last = await db.fixedAsset.findFirst({ where: { code: { startsWith: `${p}-` } }, orderBy: { code: 'desc' }, select: { code: true } })
    let next = (Number(last?.code.split('-')[1]) || 0) + 1
    while (await db.fixedAsset.findUnique({ where: { code: `${p}-${String(next).padStart(5, '0')}` }, select: { id: true } })) next++
    return `${p}-${String(next).padStart(5, '0')}`
  }

  private readParams(b: Record<string, any>, fallback?: { method?: string; lifeMonths?: number | null; rate?: Prisma.Decimal | number | null }): Params {
    const method = (V.oneOf(b.method, 'Method', METHODS) ?? (fallback?.method as Method) ?? 'slm') as Method
    const lifeMonths = V.int(b.lifeMonths, 'Useful life (months)', { min: 1, max: 1200 }) ?? (b.lifeMonths === undefined ? fallback?.lifeMonths ?? null : null)
    const rate = V.num(b.rate, 'Rate', { min: 0.01, max: 100 }) ?? (b.rate === undefined && fallback?.rate != null ? n(fallback.rate) : null)
    const totalUnits = V.num(b.totalUnits, 'Units expected', { min: 0.01 }) ?? null
    const residual = V.num(b.residual, 'Residual value', { min: 0 }) ?? 0
    if (method === 'slm' && !lifeMonths) fail('Straight line needs the useful life.')
    if (method === 'wdv' && !rate) fail('Written down value needs the yearly rate.')
    if (method === 'uop' && !totalUnits) fail('Units of production needs the units expected.')
    return { method, lifeMonths: method === 'slm' || method === 'uop' || method === 'wdv' ? lifeMonths : null, rate: method === 'wdv' ? rate : null, totalUnits: method === 'uop' ? totalUnits : null, residual }
  }

  private async readDetails(db: Db, b: Record<string, any>, accountId: string, partial = false) {
    const g = <T>(k: string, f: () => T) => (partial && b[k] === undefined ? undefined : f())
    const locationId = g('locationId', () => V.str(b.locationId, 'Office') ?? null)
    const subLocationId = g('subLocationId', () => V.str(b.subLocationId, 'Location') ?? null)
    if (subLocationId) {
      const sub = await db.assetSubLocation.findUnique({ where: { id: subLocationId } })
      if (!sub) fail('The selected location is invalid.')
      if (sub.locationId && locationId !== undefined && sub.locationId !== locationId) fail(`That location is in another office.`)
    }
    const parentId = g('parentId', () => V.str(b.parentId, 'Part of') ?? null)
    if (parentId && !(await db.fixedAsset.findUnique({ where: { id: parentId }, select: { id: true } }))) fail('The asset this is a part of is invalid.')
    const projectId = g('projectId', () => V.str(b.projectId, 'Project') ?? null)
    if (projectId && !(await db.project.findUnique({ where: { id: projectId }, select: { id: true } }))) fail('The selected project is invalid.')
    const expenseSplit = g('expenseSplit', () => (Array.isArray(b.expenseSplit) && b.expenseSplit.length ? b.expenseSplit : null))
    if (expenseSplit) {
      const rows = (expenseSplit as any[]).map((x, i) => ({ accountId: V.str(x?.accountId, `Charge to, row ${i + 1}`, { required: true })!, percent: V.num(x?.percent, `Percent, row ${i + 1}`, { required: true, min: 0.01, max: 100 })! }))
      if (Math.abs(rows.reduce((t, x) => t + x.percent, 0) - 100) > 0.001) fail('The depreciation split must come to 100%.')
      if (new Set(rows.map(x => x.accountId)).size !== rows.length) fail('An account appears twice in the depreciation split.')
      const found = await db.account.findMany({ where: { id: { in: rows.map(x => x.accountId) }, accountType: 'expense', isPosting: true }, select: { id: true } })
      if (found.length !== rows.length) fail('Depreciation can be charged only to posting expense accounts.')
      ;(b as any).__split = rows
    }
    const purchaseDate = g('purchaseDate', () => V.date(b.purchaseDate, 'Purchase date') ?? null)
    const availableDate = g('availableDate', () => V.date(b.availableDate, 'Available for use') ?? null)
    if (purchaseDate && availableDate && availableDate < purchaseDate) fail('Available for use cannot be before the purchase date.')
    void accountId
    return {
      ...(g('name', () => 1) !== undefined ? { name: V.str(b.name, 'Asset name', { required: true, max: 200 })! } : {}),
      ...(g('description', () => 1) !== undefined ? { description: V.str(b.description, 'Description') ?? null } : {}),
      ...(g('serialNo', () => 1) !== undefined ? { serialNo: V.str(b.serialNo, 'Serial or tag number', { max: 100 }) ?? null } : {}),
      ...(locationId !== undefined ? { locationId } : {}), ...(subLocationId !== undefined ? { subLocationId } : {}), ...(parentId !== undefined ? { parentId } : {}),
      ...(projectId !== undefined ? { projectId } : {}),
      ...(expenseSplit !== undefined ? { expenseSplit: expenseSplit ? ((b as any).__split as Prisma.InputJsonValue) : Prisma.DbNull } : {}),
      ...(purchaseDate !== undefined ? { purchaseDate: purchaseDate ? dateOnly(purchaseDate) : null } : {}),
      ...(availableDate !== undefined ? { availableDate: availableDate ? dateOnly(availableDate) : null } : {}),
    }
  }

  /** A new asset: details and depreciation settings, from a voucher line, the opening screen or the register */
  private async makeAsset(db: Db, actorId: string | null, accountId: string, b: Record<string, any>, sourceVoucherId: string | null = null) {
    const cls = await this.ensureClass(db, accountId)
    const row = cls.cls
    const fvModel = cls.model === 'fair_value'
    const p = fvModel ? { method: 'none' as Method, lifeMonths: null, rate: null, totalUnits: null, residual: 0 } : this.readParams(b, row ?? undefined)
    const details = await this.readDetails(db, b, accountId)
    return db.fixedAsset.create({ data: {
      code: await this.nextCode(db, cls.register), accountId, ...details, name: details.name!,
      method: p.method, lifeMonths: p.lifeMonths, rate: p.rate, totalUnits: p.totalUnits, residual: p.residual,
      sourceVoucherId, createdById: actorId,
    } })
  }

  async create(actorId: string, b: Record<string, any>) {
    const accountId = V.str(b.accountId, 'Asset class', { required: true })!
    const a = await this.makeAsset(this.prisma, actorId, accountId, b)
    return { id: a.id, code: a.code }
  }

  async update(id: string, b: Record<string, any>) {
    const s = await this.state(this.prisma, id)
    const data: Prisma.FixedAssetUncheckedUpdateInput = await this.readDetails(this.prisma, b, s.asset.accountId, true)
    if (data.parentId === id) fail('An asset cannot be a part of itself.')
    // Method and life are the asset's own until depreciation is posted; after that they change through Change Estimate (IAS 8)
    if (['method', 'lifeMonths', 'rate', 'totalUnits', 'residual'].some(k => b[k] !== undefined)) {
      if (s.fig.depBooked !== 0 || s.asset.changes.length) fail('Depreciation is already posted. Use Change Estimate for method, life, rate or residual.')
      if (s.model !== 'fair_value') Object.assign(data, this.readParams(b, s.asset))
    }
    if (b.availableDate !== undefined && s.fig.depBooked !== 0) fail('Depreciation is already posted from the current available-for-use date.')
    await this.prisma.fixedAsset.update({ where: { id }, data })
    return { message: 'Saved.' }
  }

  async remove(id: string) {
    const a = await this.prisma.fixedAsset.findUnique({ where: { id }, select: { code: true } })
    if (!a) throw new NotFoundException('Asset not found.')
    if (await this.prisma.voucherLine.count({ where: { assetId: id } })) fail(`${a.code} has entries in the books, so it stays. Dispose of it instead.`)
    await this.prisma.fixedAsset.updateMany({ where: { parentId: id }, data: { parentId: null } })
    await this.prisma.accountingAttachment.deleteMany({ where: { attachableType: { in: ['asset_photo', 'asset_doc'] }, attachableId: id } })
    await this.prisma.fixedAsset.delete({ where: { id } })
    return { message: `${a.code} deleted.` }
  }

  async attach(id: string, b: Record<string, any>, userId: string) {
    if (!(await this.prisma.fixedAsset.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('Asset not found.')
    const kind = V.oneOf(b.kind, 'Kind', ['photo', 'document'] as const, { required: true })!
    const files = Array.isArray(b.files) ? b.files : []
    if (!files.length) fail('Pick a file.')
    if (files.length > 20) fail('Attach at most 20 files.')
    if (kind === 'photo' && files.some((f: any) => !/^image\//.test(String(f?.mimeType ?? '')))) fail('Pictures must be images.')
    await this.prisma.accountingAttachment.createMany({ data: files.map((f: any, i: number) => {
      const key = V.str(f?.key, `File ${i + 1}`, { required: true })!
      if (!/^accounting\/[0-9a-f-]{36}(\.[a-z0-9]{1,8})?$/.test(key)) fail(`File ${i + 1} is not a file uploaded here.`)
      return { attachableType: kind === 'photo' ? 'asset_photo' : 'asset_doc', attachableId: id, filename: key.slice(11), originalName: V.str(f.name, 'File name', { max: 255 }) ?? key.slice(11), filePath: key, fileSize: Math.max(0, Math.round(Number(f.size) || 0)), mimeType: V.str(f.mimeType, 'File type', { max: 100 }) ?? null, uploadedById: userId }
    }) })
    return { message: 'Attached.' }
  }

  async detach(id: string, fileId: string) {
    const { count } = await this.prisma.accountingAttachment.deleteMany({ where: { id: fileId, attachableId: id, attachableType: { in: ['asset_photo', 'asset_doc'] } } })
    if (!count) throw new NotFoundException('File not found.')
    return { message: 'Removed.' }
  }

  // ══ Posting ═══════════════════════════════════════════════════════════════

  private async jv(tx: Tx, actorId: string | null, date: string, memo: string, lines: LineOut[]) {
    const live = lines.filter(l => r2(l.debitPkr) > 0 || r2(l.creditPkr) > 0).map(l => ({ ...l, debitPkr: r2(l.debitPkr), creditPkr: r2(l.creditPkr) }))
    if (!live.length) return null
    const gap = r2(live.reduce((s, l) => s + l.debitPkr - l.creditPkr, 0))
    if (Math.abs(gap) > 0.009) throw new Error(`Register entry does not balance by ${gap}`)
    const dims = new Map((await tx.fixedAsset.findMany({ where: { id: { in: [...new Set(live.map(l => l.assetId!).filter(Boolean))] } }, select: { id: true, locationId: true, projectId: true } })).map(a => [a.id, a]))
    return tx.voucher.create({ data: {
      voucherNumber: await this.acc.nextNumber(tx, 'JV', parseYmd(date).y), voucherType: 'JV', date: dateOnly(date), memo,
      currency: 'PKR', exchangeRate: 1, status: 'posted', isAdjusting: true, createdById: actorId,
      lines: { create: live.map(l => ({
        accountId: l.accountId, debitPkr: l.debitPkr, creditPkr: l.creditPkr, description: l.description ?? null, assetId: l.assetId ?? null, assetEvent: l.assetEvent ?? null, currency: 'PKR', exchangeRate: 1,
        locationId: (l.assetId && dims.get(l.assetId)?.locationId) || null, projectId: (l.assetId && dims.get(l.assetId)?.projectId) || null,
      })) },
    } })
  }

  private dr(accountId: string, amt: number, assetId: string, event: string, description: string): LineOut {
    return amt >= 0 ? { accountId, debitPkr: amt, creditPkr: 0, assetId, assetEvent: event, description } : { accountId, debitPkr: 0, creditPkr: -amt, assetId, assetEvent: event, description }
  }
  private cr(accountId: string, amt: number, assetId: string, event: string, description: string): LineOut { return this.dr(accountId, -amt, assetId, event, description) }

  /**
   * Depreciation (and the surplus realised by it) due up to `upTo` and not yet posted, for these assets, as one
   * journal dated `date`. Negative when more was posted than is due (a purchase edited down, a back-dated event).
   */
  private async catchUp(tx: Tx, actorId: string | null, ids: string[], date: string, upTo: number, memo: string, exceptVoucher?: string) {
    const states = await this.states(tx, ids, exceptVoucher)
    const lines: LineOut[] = []
    let retained: string | null = null, surplusAcc: string | null = null
    for (const s of states.values()) {
      if (s.model === 'fair_value') continue
      const run = runEngine(s.input, upTo)
      const diff = r2(r2(run.dep) - s.fig.depBooked)
      const label = `${s.register === 'intangible' ? 'Amortisation' : 'Depreciation'}, ${s.asset.code} ${s.asset.name}`
      if (Math.abs(diff) >= 0.01) {
        const split = this.splitOf(s.asset.expenseSplit) ?? [{ accountId: s.expenseId, percent: 100 }]
        let used = 0
        split.forEach((x, k) => { const part = k === split.length - 1 ? r2(diff - used) : r2(diff * x.percent / 100); used = r2(used + part); lines.push(this.dr(x.accountId, part, s.asset.id, 'depreciation', label)) })
        lines.push(this.cr(s.accDepId, diff, s.asset.id, 'depreciation', label))
      }
      // IAS 16.41: the surplus realised by using a revalued asset, depreciation on the revalued amount less depreciation on cost
      if (s.model === 'revaluation' && s.transferSurplus && s.fig.surplus > 0) {
        const shadow = runEngine({ ...s.input, skip: ['revaluation'] }, upTo)
        const move = Math.min(s.fig.surplus, Math.max(0, r2(r2(run.dep - shadow.dep) - s.fig.transferBooked)))
        if (move >= 0.01) {
          surplusAcc ??= (await this.acc.systemAccount('revalSurplus')).id
          retained ??= (await this.acc.systemAccount('retainedEarnings')).id
          lines.push(this.dr(surplusAcc, move, s.asset.id, 'surplus_transfer', `Surplus realised, ${s.asset.code}`), this.cr(retained, move, s.asset.id, 'surplus_transfer', `Surplus realised, ${s.asset.code}`))
        }
      }
    }
    return this.jv(tx, actorId, date, memo, lines)
  }

  /** Charge depreciation up to the start of `date` before something happens to the asset on that date */
  private async upToDate(tx: Tx, actorId: string | null, ids: string[], date: string, exceptVoucher?: string) {
    return this.catchUp(tx, actorId, ids, date, posOf(date), `Depreciation to ${date}`, exceptVoucher)
  }

  private assertLive(s: State, date: string) {
    if (s.fig.disposed) fail(`${s.asset.code} has been disposed of.`)
    if (s.asset.availableDate && date < fmtDateOnly(s.asset.availableDate)! && s.fig.depBooked > 0) fail('The date is before the asset was available for use.')
  }

  /** Disposal lines for part or all of an asset: off come its cost, its accumulated depreciation and its surplus (IAS 16.67-72, IAS 40.66-69) */
  private async disposalLines(tx: Tx, s: State, portion: number, proceeds: number, label: string) {
    const lines: LineOut[] = []
    const id = s.asset.id
    const accLines = await tx.voucherLine.groupBy({ by: ['accountId'], where: { assetId: id, voucher: VOUCHER_LIVE }, _sum: { debitPkr: true, creditPkr: true } })
    const accs = await tx.account.findMany({ where: { id: { in: accLines.map(a => a.accountId) } }, select: { id: true, level3: true, level4: true } })
    let cost = 0, ad = 0
    for (const g of accLines) {
      const a = accs.find(x => x.id === g.accountId)!
      const bal = n(g._sum.debitPkr) - n(g._sum.creditPkr)
      if (isCostAccount(a) && Math.abs(bal) >= 0.005) { const part = r2(bal * portion); cost += part; lines.push(this.cr(a.id, part, id, 'disposal', label)) }
      if (isRegisterOwned(a) && Math.abs(bal) >= 0.005) { const part = r2(-bal * portion); ad += part; lines.push(this.dr(a.id, part, id, 'disposal', label)) }
    }
    const gain = r2(proceeds - (cost - ad))
    const gl = (await this.acc.systemAccount('disposalGainLoss')).id
    if (Math.abs(gain) >= 0.01) lines.push(this.cr(gl, gain, id, 'disposal', `${gain >= 0 ? 'Gain' : 'Loss'} on disposal, ${s.asset.code}`))
    const surplus = r2(s.fig.surplus * portion)
    if (surplus >= 0.01) {
      // IAS 16.41: the surplus goes to retained earnings when the asset goes, never through profit or loss
      const sp = (await this.acc.systemAccount('revalSurplus')).id, re = (await this.acc.systemAccount('retainedEarnings')).id
      lines.push(this.dr(sp, surplus, id, 'surplus_transfer', `Surplus realised on disposal, ${s.asset.code}`), this.cr(re, surplus, id, 'surplus_transfer', `Surplus realised on disposal, ${s.asset.code}`))
    }
    return { lines, cost: r2(cost), acc: r2(ad), nbv: r2(cost - ad), gain }
  }

  // ══ Voucher lines on register accounts ════════════════════════════════════

  /**
   * Checks a voucher's lines before it is saved: a line on an asset class needs its assets, summing to the line;
   * accumulated depreciation and the surplus are the register's alone. `side` is how each line hits its account.
   */
  async checkVoucher(lines: { accountId: string | null; amount: number; debit: number; credit: number; assets?: unknown }[], side: (l: any) => 'dr' | 'cr', o: { draft: boolean; currency: string }) {
    const ids = [...new Set(lines.map(l => l.accountId!).filter(Boolean))]
    const accs = await this.prisma.account.findMany({ where: { id: { in: ids } }, select: ACC_SELECT })
    const surplus = (await this.acc.findSystemAccount('revalSurplus'))?.id
    for (const [i, l] of lines.entries()) {
      const a = accs.find(x => x.id === l.accountId)
      if (!a) continue
      if (isRegisterOwned(a) || a.id === surplus) fail(`${a.accountName} is kept by the fixed asset register. Depreciation, impairment and revaluation are posted from Fixed Assets.`)
      if (!isCostAccount(a)) { delete (l as any).assets; continue }
      if (o.draft) fail(`${a.accountName} is a fixed asset account. Record this on Record Transaction so the asset is picked.`)
      const list = Array.isArray(l.assets) ? (l.assets as Record<string, any>[]) : []
      if (!list.length) fail(`Line ${i + 1}: ${a.accountName} is a fixed asset account. Pick the asset (or add a new one) under the line.`)
      const sd = side(l)
      const amount = l.amount || l.debit || l.credit
      const allocs: Alloc[] = list.map((x, j) => {
        const label = `Line ${i + 1}, asset ${j + 1}`
        const action = V.oneOf(x.action, `${label} action`, ['add', 'reduce', 'dispose'] as const) ?? (sd === 'dr' ? 'add' : 'dispose')
        if (sd === 'dr' && action !== 'add') fail(`${label}: a debit to ${a.accountName} adds to an asset.`)
        if (sd === 'cr' && action === 'add') fail(`${label}: a credit to ${a.accountName} disposes of an asset or reduces its cost.`)
        if (o.currency !== 'PKR' && action !== 'add') fail('Disposals and cost reductions are entered in PKR.')
        const assetId = V.str(x.assetId, `${label}`) ?? undefined
        if (!assetId && !(action === 'add' && x.asset && typeof x.asset === 'object')) fail(`${label}: pick the asset${action === 'add' ? ' or add a new one' : ''}.`)
        const portion = action === 'dispose' ? (V.num(x.portion, `${label} portion`, { min: 0.0001, max: 1 }) ?? 1) : undefined
        return { assetId, asset: assetId ? undefined : (x.asset as Record<string, any>), amount: V.num(x.amount, `${label} amount`, { required: true, min: 0 })!, action, portion }
      })
      const sum = r2(allocs.reduce((s2, x) => s2 + x.amount, 0))
      if (Math.abs(sum - r2(amount)) > 0.01) fail(`Line ${i + 1}: the assets under it come to ${money(sum)}, the line is ${money(amount)}.`)
      const known = allocs.filter(x => x.assetId).map(x => x.assetId!)
      if (known.length) {
        const found = await this.prisma.fixedAsset.findMany({ where: { id: { in: known } }, select: { id: true, code: true, accountId: true } })
        for (const x of known) {
          const f = found.find(y => y.id === x)
          if (!f) fail(`Line ${i + 1}: an asset picked is no longer there.`)
          if (f.accountId !== a.id) fail(`Line ${i + 1}: ${f.code} is not in ${a.accountName}.`)
        }
        if (new Set(allocs.filter(x => x.action === 'dispose').map(x => x.assetId)).size !== allocs.filter(x => x.action === 'dispose').length) fail(`Line ${i + 1}: the same asset is disposed of twice.`)
      }
      ;(l as any).assets = allocs
    }
  }

  /**
   * Turns voucher lines on asset classes into their asset lines, inside the voucher's transaction: an addition per
   * asset (new ones made here), a cost reduction, or a disposal (depreciation charged to the date first, then cost,
   * accumulated depreciation and the gain or loss).
   */
  async expand(tx: Tx, lines: LineOut[], o: { date: string; actorId: string; currency: string; except?: string }) {
    const created: string[] = []
    const touched = new Set<string>()
    for (const l of lines) for (const x of (l._fa as Alloc[] | undefined) ?? []) if (x.assetId && x.action !== 'add') touched.add(x.assetId)
    if (touched.size) await this.upToDate(tx, o.actorId, [...touched], o.date, o.except)
    const states = await this.states(tx, [...touched], o.except)
    const out: LineOut[] = []
    for (const l of lines) {
      const { _fa, ...line } = l
      const allocs = _fa as Alloc[] | undefined
      if (!allocs) { out.push(line); continue }
      const debit = line.debitPkr > 0
      const pkr = debit ? line.debitPkr : line.creditPkr
      const fx = debit ? line.foreignDebit : line.foreignCredit
      const total = allocs.reduce((s, x) => s + x.amount, 0)
      let usedPkr = 0, usedFx = 0
      for (const [j, x] of allocs.entries()) {
        const last = j === allocs.length - 1
        const part = last ? r2(pkr - usedPkr) : total ? r2(pkr * x.amount / total) : 0
        const partFx = fx ? (last ? r2(fx - usedFx) : r2(fx * x.amount / total)) : null
        usedPkr = r2(usedPkr + part); usedFx = r2(usedFx + (partFx ?? 0))
        let assetId = x.assetId
        if (!assetId) {
          const made = await this.makeAsset(tx, o.actorId, line.accountId, { purchaseDate: o.date, ...x.asset }, o.except ?? null)
          created.push(made.id); assetId = made.id
        }
        const s = states.get(assetId)
        const fxCols = o.currency === 'PKR' ? {} : debit ? { foreignDebit: partFx, foreignCredit: null } : { foreignDebit: null, foreignCredit: partFx }
        if (x.action === 'add') {
          out.push({ ...line, debitPkr: debit ? part : 0, creditPkr: debit ? 0 : part, ...fxCols, assetId, assetEvent: 'addition' })
        } else if (x.action === 'reduce') {
          if (!s) fail('Asset not found.')
          if (s.fig.disposed) fail(`${s.asset.code} has been disposed of.`)
          // IFRIC 1.5(b) and IAS 20: the cost comes down by no more than what is carried
          if (part > s.fig.ca + 0.005) fail(`${s.asset.code} carries ${money(s.fig.ca)}. A reduction cannot be more than that; the rest goes to profit or loss.`)
          out.push({ ...line, debitPkr: 0, creditPkr: part, assetId, assetEvent: 'reduction' })
        } else {
          if (!s) fail('Asset not found.')
          this.assertLive(s, o.date)
          const d = await this.disposalLines(tx, s, x.portion ?? 1, part, line.description ?? `Disposal of ${s.asset.code} ${s.asset.name}`)
          out.push(...d.lines.map(z => ({ ...line, ...z, foreignDebit: null, foreignCredit: null })))
        }
      }
    }
    return { lines: out, created }
  }

  /** After a voucher is written: its new assets point at it, and assets it made that it no longer holds go */
  async afterWrite(tx: Tx, voucherId: string, created: string[]) {
    if (created.length) await tx.fixedAsset.updateMany({ where: { id: { in: created } }, data: { sourceVoucherId: voucherId } })
    await this.dropOrphans(tx, [voucherId])
  }

  async dropOrphans(tx: Tx, voucherIds: string[]) {
    const made = await tx.fixedAsset.findMany({ where: { sourceVoucherId: { in: voucherIds }, lines: { none: {} } }, select: { id: true } })
    if (!made.length) return
    const ids = made.map(m => m.id)
    await tx.fixedAsset.updateMany({ where: { parentId: { in: ids } }, data: { parentId: null } })
    await tx.accountingAttachment.deleteMany({ where: { attachableType: { in: ['asset_photo', 'asset_doc'] }, attachableId: { in: ids } } })
    await tx.fixedAsset.deleteMany({ where: { id: { in: ids } } })
  }

  /** A voucher the register made, or one with a disposal, is reversed rather than edited */
  async assertEditable(voucherId: string, number: string) {
    const made = await this.prisma.voucherLine.findFirst({ where: { voucherId, assetEvent: { notIn: ['addition', 'reduction'] }, NOT: { assetEvent: null } }, select: { id: true } })
    if (made) fail(`${number} has fixed asset entries (a disposal, depreciation or revaluation). Reverse it instead of editing.`)
  }

  /** Accounts the register depends on stay active */
  async assertNotLinked(acc: { id: string; accountName: string; level3: string; level4: string | null }) {
    if (!registerOf(acc)) return
    if ((await this.prisma.fixedAsset.count({ where: { accountId: acc.id } })) || (await this.prisma.fixedAssetClass.count({ where: { OR: [{ accDepAccountId: acc.id }, { expenseAccountId: acc.id }] } }))) {
      fail(`"${acc.accountName}" is used by the fixed asset register. Move its assets first.`)
    }
  }

  async assertNoSubAccounts(parent: { id: string; accountName: string; level3: string; level4: string | null }) {
    if (isCostAccount(parent) && (await this.prisma.fixedAsset.count({ where: { accountId: parent.id } }))) fail(`${parent.accountName} holds assets in the register, so it cannot become a heading.`)
  }

  /** Bank deposits and other screens without the asset panel may not touch register accounts */
  async refuseRegisterAccounts(accountIds: string[]) {
    const accs = await this.prisma.account.findMany({ where: { id: { in: accountIds } }, select: ACC_SELECT })
    const hit = accs.find(a => registerOf(a))
    if (hit) fail(`${hit.accountName} is a fixed asset account. Record this on Record Transaction so the asset is picked.`)
  }

  // ══ Asset tags ════════════════════════════════════════════════════════════

  /**
   * Tags to print (user, 2026-12-23): per asset its code, where it sits and a QR code of its page. The page link
   * carries a random secret, not the code, so nobody can walk through the register by changing a number. A tag
   * reprinted after a move keeps the same QR; its page always shows where the register says the asset is now.
   */
  async tags(b: Record<string, any>) {
    const origin = V.str(b.origin, 'Site address', { required: true, max: 200 })!.replace(/\/+$/, '')
    if (!/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin)) fail('The site address is not valid.')
    const ids = Array.isArray(b.ids) ? b.ids.map((x: unknown) => String(x)).slice(0, 1000) : []
    if (!ids.length) fail('Pick the assets to tag.')
    const assets = await this.prisma.fixedAsset.findMany({ where: { id: { in: ids } }, include: { subLocation: { select: { name: true } } }, orderBy: { code: 'asc' } })
    const accs = new Map((await this.prisma.account.findMany({ where: { id: { in: [...new Set(assets.map(a => a.accountId))] } }, select: ACC_SELECT })).map(a => [a.id, a]))
    const bal = await this.balances({ assetId: { in: assets.map(a => a.id) } })
    const offices = new Map((await this.prisma.location.findMany({ select: { id: true, name: true } })).map(l => [l.id, l.name]))
    const s = await this.settings()
    const multi = s.useLocations && (await this.prisma.location.count({ where: { isActive: true } })) > 1
    const rows = []
    for (const a of assets) {
      const acc = accs.get(a.accountId)
      if (!acc || !isTaggable(acc) || this.statusOf(a, bal.get(a.id)) === 'disposed') continue
      let token = a.tagToken
      if (!token) {
        token = randomBytes(12).toString('base64url')
        await this.prisma.fixedAsset.update({ where: { id: a.id }, data: { tagToken: token } })
      }
      const url = `${origin}/t/${token}`
      rows.push({
        id: a.id, code: a.code, name: a.name, className: acc.accountName,
        office: multi && a.locationId ? offices.get(a.locationId) ?? null : null, location: a.subLocation?.name ?? null,
        url, qr: await QRCode.toDataURL(url, { margin: 0, width: 360, errorCorrectionLevel: 'M' }),   // black on white: every phone scanner reads it
      })
    }
    if (!rows.length) fail('None of these can be tagged: land, buildings, unfinished work, intangibles, investment property and disposed assets have no tags.')
    return { companyName: s.companyName, rows }
  }

  /** What a scanned tag shows to someone signed in with access to the register: what and where the asset is, its pictures and figures */
  async scanView(token: string) {
    if (!/^[A-Za-z0-9_-]{16}$/.test(token ?? '')) throw new NotFoundException('Asset not found.')
    const a = await this.prisma.fixedAsset.findUnique({ where: { tagToken: token }, include: { subLocation: { select: { name: true } } } })
    if (!a) throw new NotFoundException('Asset not found.')
    const [acc, office, bal, photos, s] = await Promise.all([
      this.prisma.account.findUnique({ where: { id: a.accountId }, select: { accountName: true, level5: true } }),
      a.locationId ? this.prisma.location.findUnique({ where: { id: a.locationId }, select: { name: true } }) : null,
      this.balances({ assetId: a.id }),
      this.prisma.accountingAttachment.findMany({ where: { attachableType: 'asset_photo', attachableId: a.id }, orderBy: { createdAt: 'asc' }, select: { id: true, originalName: true } }),
      this.settings(),
    ])
    const b = bal.get(a.id), cost = r2(b?.cost ?? 0), ad = r2(b?.acc ?? 0)
    return {
      cost, acc: ad, nbv: r2(cost - ad), method: a.method, lifeMonths: a.lifeMonths, rate: a.rate != null ? n(a.rate) : null,
      companyName: s.companyName, code: a.code, name: a.name, className: acc?.accountName ?? null, family: acc?.level5 ?? null,
      office: s.useLocations ? office?.name ?? null : null, location: a.subLocation?.name ?? null, serialNo: a.serialNo, description: a.description,
      purchaseDate: fmtDateOnly(a.purchaseDate), availableDate: fmtDateOnly(a.availableDate), status: this.statusOf(a, bal.get(a.id)),
      photos: photos.map(p => ({ id: p.id, name: p.originalName })),
    }
  }

  /** A picture on that page: only the asset's own pictures, found through its tag */
  async scanPhoto(token: string, fileId: string) {
    if (!/^[A-Za-z0-9_-]{16}$/.test(token ?? '')) throw new NotFoundException('Not found.')
    const a = await this.prisma.fixedAsset.findUnique({ where: { tagToken: token }, select: { id: true } })
    const f = a && (await this.prisma.accountingAttachment.findFirst({ where: { id: fileId, attachableType: 'asset_photo', attachableId: a.id }, select: { filePath: true, mimeType: true } }))
    if (!f) throw new NotFoundException('Not found.')
    return f
  }

  // ══ Register actions (IAS 16, IAS 36, IAS 38, IAS 40, IAS 8, IFRS 5) ══════

  private date(b: Record<string, any>) {
    const d = V.date(b.date, 'Date', { required: true })!
    if (d > todayIn(PKT_TZ)) fail('The date cannot be in the future.')
    return d
  }

  /** Disposal preview for the voucher panel: what the asset carries on the date and the gain or loss */
  async preview(b: Record<string, any>) {
    const id = V.str(b.assetId, 'Asset', { required: true })!
    const date = V.date(b.date, 'Date') ?? todayIn(PKT_TZ)
    const portion = V.num(b.portion, 'Portion', { min: 0.0001, max: 1 }) ?? 1
    const proceeds = V.num(b.proceeds, 'Proceeds', { min: 0 }) ?? 0
    const s = await this.state(this.prisma, id)
    const run = runEngine(s.input, posOf(date))
    const acc = r2(s.fig.acc + (s.model === 'fair_value' ? 0 : r2(run.dep) - s.fig.depBooked))
    const cost = r2(s.fig.cost * portion), ad = r2(acc * portion)
    return { cost, acc: ad, nbv: r2(cost - ad), gain: r2(proceeds - (cost - ad)), depToDate: r2((r2(run.dep) - s.fig.depBooked) * portion), surplus: r2(s.fig.surplus * portion) }
  }

  /** IAS 36.59-61: carrying amount down to the recoverable amount; a revalued asset uses its surplus first */
  async impairment(actorId: string, id: string, b: Record<string, any>) {
    const date = this.date(b)
    const recoverable = V.num(b.recoverable, 'Recoverable amount', { required: true, min: 0 })!
    return this.prisma.$transaction(async tx => {
      let s = await this.state(tx, id)
      this.assertLive(s, date)
      if (s.model === 'fair_value') fail('Investment property at fair value is not tested for impairment (IAS 36.2). Remeasure its fair value instead.')
      await this.upToDate(tx, actorId, [id], date)
      s = await this.state(tx, id)
      const loss = r2(s.fig.ca - recoverable)
      if (loss < 0.01) fail(`${s.asset.code} carries ${money(s.fig.ca)}, not more than the recoverable amount. No impairment.`)
      const fromSurplus = s.model === 'revaluation' ? Math.min(loss, Math.max(0, s.fig.surplus)) : 0
      const label = `Impairment, ${s.asset.code} ${s.asset.name}`
      const lines = [this.cr(s.accDepId, loss, id, 'impairment', label)]
      if (fromSurplus >= 0.01) lines.push(this.dr((await this.acc.systemAccount('revalSurplus')).id, fromSurplus, id, 'impairment', `${label} (surplus)`))
      if (loss - fromSurplus >= 0.01) lines.push(this.dr((await this.acc.systemAccount('impairmentLoss')).id, r2(loss - fromSurplus), id, 'impairment', label))
      const v = await this.jv(tx, actorId, date, V.str(b.note, 'Note') ?? label, lines)
      return { message: `Impairment of ${money(loss)} posted.`, voucherNumber: v?.voucherNumber }
    })
  }

  /** IAS 36.114-121: back up to the recoverable amount, never above what depreciation alone would have left */
  async reversal(actorId: string, id: string, b: Record<string, any>) {
    const date = this.date(b)
    const recoverable = V.num(b.recoverable, 'Recoverable amount', { required: true, min: 0 })!
    return this.prisma.$transaction(async tx => {
      let s = await this.state(tx, id)
      this.assertLive(s, date)
      if (s.model === 'fair_value') fail('Investment property at fair value has no impairment to reverse.')
      await this.upToDate(tx, actorId, [id], date)
      s = await this.state(tx, id)
      const up = r2(recoverable - s.fig.ca)
      if (up < 0.01) fail(`${s.asset.code} already carries ${money(s.fig.ca)}. Nothing to reverse.`)
      const label = `Impairment reversed, ${s.asset.code} ${s.asset.name}`
      const lines: LineOut[] = []
      let inc = up
      if (s.model === 'cost') {
        const noImp = runEngine({ ...s.input, skip: ['impairment', 'reversal'] }, posOf(date))
        const cap = r2(noImp.ca - s.fig.ca)
        inc = Math.min(up, cap, s.fig.impairmentNet)
        if (inc < 0.01) fail('There is no impairment left to reverse, or the asset is already at what depreciation alone would have left (IAS 36.117).')
        lines.push(this.dr(s.accDepId, inc, id, 'reversal', label), this.cr((await this.acc.systemAccount('impairmentLoss')).id, inc, id, 'reversal', label))
      } else {
        // IAS 36.119-120: on a revalued asset, back through profit or loss as far as losses went there, the rest to the surplus
        const toPl = Math.min(inc, Math.max(0, s.fig.pl))
        lines.push(this.dr(s.accDepId, inc, id, 'reversal', label))
        if (toPl >= 0.01) lines.push(this.cr((await this.acc.systemAccount('impairmentLoss')).id, toPl, id, 'reversal', label))
        if (inc - toPl >= 0.01) lines.push(this.cr((await this.acc.systemAccount('revalSurplus')).id, r2(inc - toPl), id, 'reversal', `${label} (surplus)`))
      }
      const v = await this.jv(tx, actorId, date, V.str(b.note, 'Note') ?? label, lines)
      return { message: `Reversal of ${money(inc)} posted.`, voucherNumber: v?.voucherNumber }
    })
  }

  /**
   * Revaluation of a whole class (IAS 16.31-40, IAS 38.75-87): accumulated depreciation is eliminated against cost
   * (IAS 16.35b), then the carrying amount goes to fair value; increases to the surplus unless they reverse an earlier
   * decrease in profit or loss, decreases against the asset's surplus first. Investment property at fair value
   * (IAS 40.33-35): the change goes to profit or loss. Investment property at cost: the fair value is noted (IAS 40.79e).
   */
  async revalue(actorId: string, b: Record<string, any>) {
    const date = this.date(b)
    const accountId = V.str(b.accountId, 'Asset class', { required: true })!
    const items = (Array.isArray(b.items) ? b.items : []).map((x: any, i: number) => ({ assetId: V.str(x?.assetId, `Row ${i + 1} asset`, { required: true })!, fairValue: V.num(x?.fairValue, `Row ${i + 1} fair value`, { required: true, min: 0 })! }))
    if (!items.length) fail('Enter the fair values.')
    const cls = await this.ensureClass(this.prisma, accountId)
    const inClass = await this.prisma.fixedAsset.findMany({ where: { accountId }, select: { id: true, code: true } })
    const bal = await this.balances({ assetId: { in: inClass.map(a => a.id) } })
    const live = inClass.filter(a => !(bal.get(a.id)?.disposal && Math.abs(bal.get(a.id)!.cost) < 0.005) && (bal.get(a.id)?.cost ?? 0) !== 0)
    if (cls.model === 'cost' && cls.register !== 'investment') fail(`${cls.account.accountName} uses the cost model. Switch the class to the revaluation model in Fixed Asset settings first.`)
    if (cls.register === 'investment' && cls.model === 'cost') {
      for (const x of items) await this.prisma.fixedAsset.update({ where: { id: x.assetId }, data: { fairValue: x.fairValue, fairValueDate: dateOnly(date) } })
      return { message: 'Fair values noted for disclosure (IAS 40.79e). Nothing posted under the cost model.' }
    }
    // IAS 16.36-38: the whole class at once, so no asset is picked selectively
    const missing = live.filter(a => !items.some((x: any) => x.assetId === a.id))
    if (missing.length && cls.register !== 'investment') fail(`Revalue the whole class: ${missing.map(m => m.code).slice(0, 5).join(', ')}${missing.length > 5 ? '…' : ''} missing (IAS 16.36).`)
    return this.prisma.$transaction(async tx => {
      await this.upToDate(tx, actorId, items.map((x: any) => x.assetId), date)
      const states = await this.states(tx, items.map((x: any) => x.assetId))
      const lines: LineOut[] = []
      const sys = cls.register === 'investment'
        ? { fv: (await this.acc.systemAccount('fvGainLoss')).id }
        : { surplus: (await this.acc.systemAccount('revalSurplus')).id, loss: (await this.acc.systemAccount('revaluationLoss')).id }
      let up = 0, down = 0
      for (const x of items) {
        const s = states.get(x.assetId)
        if (!s || s.asset.accountId !== accountId) fail('Every asset must be in the class being revalued.')
        this.assertLive(s, date)
        if (s.asset.heldForSaleAt) fail(`${s.asset.code} is held for sale (IFRS 5); it is measured there, not revalued.`)
        const id = s.asset.id, label = `${cls.register === 'investment' ? 'Fair value' : 'Revaluation'}, ${s.asset.code} ${s.asset.name}`
        const diff = r2(x.fairValue - s.fig.ca)
        if (cls.register === 'investment') {
          if (Math.abs(diff) >= 0.01) lines.push(this.dr(s.asset.accountId, diff, id, 'fair_value', label), this.cr((sys as any).fv, diff, id, 'fair_value', label))
          if (diff > 0) up += diff; else down -= diff
          continue
        }
        if (Math.abs(s.fig.acc) >= 0.01) {
          const accs = await tx.voucherLine.groupBy({ by: ['accountId'], where: { assetId: id, voucher: VOUCHER_LIVE, account: { level4: { not: 'Cost' }, level3: { in: Object.keys(REGISTERS) } } }, _sum: { debitPkr: true, creditPkr: true } })
          for (const g of accs) { const bl = r2(n(g._sum.creditPkr) - n(g._sum.debitPkr)); if (Math.abs(bl) >= 0.01) lines.push(this.dr(g.accountId, bl, id, 'revaluation', `${label}, depreciation eliminated`)) }
          lines.push(this.cr(s.asset.accountId, s.fig.acc, id, 'revaluation', `${label}, depreciation eliminated`))
        }
        if (diff > 0) {
          const toPl = Math.min(diff, Math.max(0, s.fig.pl))
          lines.push(this.dr(s.asset.accountId, diff, id, 'revaluation', label))
          if (toPl >= 0.01) lines.push(this.cr((sys as any).loss, toPl, id, 'revaluation', `${label}, earlier decrease reversed`))
          if (diff - toPl >= 0.01) lines.push(this.cr((sys as any).surplus, r2(diff - toPl), id, 'revaluation', label))
          up += diff
        } else if (diff < 0) {
          const d = -diff, fromSurplus = Math.min(d, Math.max(0, s.fig.surplus))
          lines.push(this.cr(s.asset.accountId, d, id, 'revaluation', label))
          if (fromSurplus >= 0.01) lines.push(this.dr((sys as any).surplus, fromSurplus, id, 'revaluation', `${label}, against surplus`))
          if (d - fromSurplus >= 0.01) lines.push(this.dr((sys as any).loss, r2(d - fromSurplus), id, 'revaluation', label))
          down += d
        }
      }
      const v = await this.jv(tx, actorId, date, V.str(b.note, 'Note') ?? `${cls.register === 'investment' ? 'Fair value' : 'Revaluation'} of ${cls.account.accountName}${b.valuer ? `, valuer ${String(b.valuer).slice(0, 80)}` : ''}`, lines)
      return { message: `Posted: up ${money(up)}, down ${money(down)}.`, voucherNumber: v?.voucherNumber ?? null }
    }, { timeout: 60000 })
  }

  /**
   * Change of method, life, rate, units or residual. estimate: from the date on (IAS 8.36-38, IAS 16.51/61);
   * correction of an error: as if it had always been so (IAS 8.42), the part for earlier years to retained earnings.
   */
  async changeEstimate(actorId: string, id: string, b: Record<string, any>) {
    const date = this.date(b)
    const kind = V.oneOf(b.kind, 'Kind', ['estimate', 'correction'] as const, { required: true })!
    const p = this.readParams(b)
    const note = V.str(b.note, 'Reason', { max: 1000 }) ?? null
    return this.prisma.$transaction(async tx => {
      let s = await this.state(tx, id)
      this.assertLive(s, date)
      if (s.model === 'fair_value') fail('Investment property at fair value is not depreciated.')
      if (kind === 'estimate') {
        await this.upToDate(tx, actorId, [id], date)
        await tx.fixedAssetChange.create({ data: { assetId: id, kind, date: dateOnly(date), ...p, note, createdById: actorId } })
        return { message: 'Change in estimate saved. It applies from the date on.' }
      }
      const change = await tx.fixedAssetChange.create({ data: { assetId: id, kind, date: dateOnly(date), ...p, note, createdById: actorId } })
      s = await this.state(tx, id)
      const yearFrom = yearStart(date, (await companySettings(tx as any)).yearStart)
      const due = r2(runEngine(s.input, posOf(date)).dep)
      const dueBefore = r2(runEngine(s.input, posOf(yearFrom)).dep)
      const bookedBefore = r2(n((await tx.voucherLine.aggregate({ where: { assetId: id, assetEvent: 'depreciation', voucher: { ...VOUCHER_LIVE, date: { lt: dateOnly(yearFrom) } }, account: { level4: { not: 'Cost' } } }, _sum: { creditPkr: true } }))._sum.creditPkr)
        - n((await tx.voucherLine.aggregate({ where: { assetId: id, assetEvent: 'depreciation', voucher: { ...VOUCHER_LIVE, date: { lt: dateOnly(yearFrom) } }, account: { level4: { not: 'Cost' } } }, _sum: { debitPkr: true } }))._sum.debitPkr))
      const prior = r2(dueBefore - bookedBefore)
      const current = r2(due - s.fig.depBooked - prior)
      const label = `Correction of depreciation, ${s.asset.code} ${s.asset.name}`
      const lines: LineOut[] = []
      if (Math.abs(prior) >= 0.01) lines.push(this.dr((await this.acc.systemAccount('retainedEarnings')).id, prior, id, 'depreciation', `${label}, earlier years`), this.cr(s.accDepId, prior, id, 'depreciation', `${label}, earlier years`))
      if (Math.abs(current) >= 0.01) lines.push(this.dr(s.expenseId, current, id, 'depreciation', `${label}, this year`), this.cr(s.accDepId, current, id, 'depreciation', `${label}, this year`))
      const v = await this.jv(tx, actorId, date, note ? `${label}: ${note}` : label, lines)
      if (v) await tx.fixedAssetChange.update({ where: { id: change.id }, data: { voucherId: v.id } })
      return { message: v ? `Correction posted: earlier years ${money(prior)}, this year ${money(current)}.` : 'Correction saved. Nothing to adjust.', voucherNumber: v?.voucherNumber ?? null }
    })
  }

  /** IFRS 5.15-25: held for sale stops depreciation; written down to fair value less costs to sell if lower */
  async heldForSale(actorId: string, id: string, b: Record<string, any>) {
    const date = this.date(b)
    const fvlcs = V.num(b.fairValueLessCosts, 'Fair value less costs to sell', { min: 0 }) ?? null
    return this.prisma.$transaction(async tx => {
      let s = await this.state(tx, id)
      this.assertLive(s, date)
      if (s.asset.heldForSaleAt) fail(`${s.asset.code} is already held for sale.`)
      await this.upToDate(tx, actorId, [id], date)
      await tx.fixedAsset.update({ where: { id }, data: { heldForSaleAt: dateOnly(date) } })
      s = await this.state(tx, id)
      let msg = `${s.asset.code} is held for sale. Depreciation stops.`
      if (fvlcs != null && s.fig.ca - fvlcs >= 0.01) {
        const loss = r2(s.fig.ca - fvlcs), label = `Write-down to fair value less costs to sell, ${s.asset.code}`
        const lines = [this.dr((await this.acc.systemAccount('impairmentLoss')).id, loss, id, 'impairment', label), this.cr(s.model === 'fair_value' ? s.asset.accountId : s.accDepId, loss, id, 'impairment', label)]
        await this.jv(tx, actorId, date, label, lines)
        msg += ` Written down by ${money(loss)}.`
      }
      return { message: msg }
    })
  }

  /** IFRS 5.26-28: no longer held for sale, the depreciation it missed is charged now */
  async cancelHeldForSale(actorId: string, id: string, b: Record<string, any>) {
    const date = this.date(b)
    return this.prisma.$transaction(async tx => {
      const s = await this.state(tx, id)
      if (!s.asset.heldForSaleAt) fail(`${s.asset.code} is not held for sale.`)
      if (date < fmtDateOnly(s.asset.heldForSaleAt)!) fail('The date is before it became held for sale.')
      await tx.fixedAsset.update({ where: { id }, data: { heldForSaleAt: null } })
      const v = await this.upToDate(tx, actorId, [id], date)
      return { message: `Back in use. ${v ? `Depreciation it missed posted in ${v.voucherNumber}.` : ''}`.trim() }
    })
  }

  /** IAS 16.67(b), 70: retired with nothing received, or a replaced part taken out (portion of the cost) */
  async scrap(actorId: string, id: string, b: Record<string, any>) {
    const date = this.date(b)
    const portion = V.num(b.portion, 'Portion', { min: 0.0001, max: 1 }) ?? 1
    const proceeds = V.num(b.proceeds, 'Scrap value received', { min: 0 }) ?? 0
    if (proceeds > 0) fail('Something received for it is a sale: record it on a receipt voucher, crediting the asset class.')
    return this.prisma.$transaction(async tx => {
      let s = await this.state(tx, id)
      this.assertLive(s, date)
      await this.upToDate(tx, actorId, [id], date)
      s = await this.state(tx, id)
      const label = `${portion < 1 ? 'Part derecognised' : 'Retired'}, ${s.asset.code} ${s.asset.name}`
      const d = await this.disposalLines(tx, s, portion, 0, label)
      const v = await this.jv(tx, actorId, date, V.str(b.note, 'Note') ?? label, d.lines)
      return { message: `${label}. Loss ${money(-d.gain)}.`, voucherNumber: v?.voucherNumber }
    })
  }

  /**
   * Moves an asset to another class: construction finished, a reclassification, or a change of use between owner
   * occupied and investment property (IAS 40.57-65). At cost both ways the amounts move as they are (IAS 40.59);
   * into investment property at fair value the difference is a revaluation (IAS 40.61-62); out of it, fair value
   * becomes the deemed cost (IAS 40.60).
   */
  async transfer(actorId: string, id: string, b: Record<string, any>) {
    const date = this.date(b)
    const to = V.str(b.toAccountId, 'New class', { required: true })!
    const fairValue = V.num(b.fairValue, 'Fair value at the date', { min: 0 }) ?? null
    const availableDate = V.date(b.availableDate, 'Available for use') ?? null
    return this.prisma.$transaction(async tx => {
      let s = await this.state(tx, id)
      this.assertLive(s, date)
      if (to === s.asset.accountId) fail('It is already in that class.')
      const dest = await this.ensureClass(tx, to)
      await this.upToDate(tx, actorId, [id], date)
      s = await this.state(tx, id)
      const label = `Moved to ${dest.account.accountName}, ${s.asset.code} ${s.asset.name}`
      const lines: LineOut[] = []
      let cost = s.fig.cost, acc = s.fig.acc
      // Into investment property at fair value: first revalued as IAS 16 would (IAS 40.61-62)
      if (dest.model === 'fair_value' && s.model !== 'fair_value') {
        if (fairValue == null) fail('Enter the fair value at the date of the change in use.')
        const accs = await tx.voucherLine.groupBy({ by: ['accountId'], where: { assetId: id, voucher: VOUCHER_LIVE, account: { level4: { not: 'Cost' }, level3: { in: Object.keys(REGISTERS) } } }, _sum: { debitPkr: true, creditPkr: true } })
        for (const g of accs) { const bl = r2(n(g._sum.creditPkr) - n(g._sum.debitPkr)); if (Math.abs(bl) >= 0.01) lines.push(this.dr(g.accountId, bl, id, 'revaluation', label)) }
        if (Math.abs(acc) >= 0.01) lines.push(this.cr(s.asset.accountId, acc, id, 'revaluation', label))
        const diff = r2(fairValue - s.fig.ca)
        if (diff > 0) {
          const toPl = Math.min(diff, Math.max(0, s.fig.pl, s.fig.impairmentNet))
          lines.push(this.dr(s.asset.accountId, diff, id, 'revaluation', label))
          if (toPl >= 0.01) lines.push(this.cr((await this.acc.systemAccount('impairmentLoss')).id, toPl, id, 'revaluation', label))
          if (diff - toPl >= 0.01) lines.push(this.cr((await this.acc.systemAccount('revalSurplus')).id, r2(diff - toPl), id, 'revaluation', label))
        } else if (diff < 0) {
          const d = -diff, fromSurplus = Math.min(d, Math.max(0, s.fig.surplus))
          lines.push(this.cr(s.asset.accountId, d, id, 'revaluation', label))
          if (fromSurplus >= 0.01) lines.push(this.dr((await this.acc.systemAccount('revalSurplus')).id, fromSurplus, id, 'revaluation', label))
          if (d - fromSurplus >= 0.01) lines.push(this.dr((await this.acc.systemAccount('revaluationLoss')).id, r2(d - fromSurplus), id, 'revaluation', label))
        }
        cost = fairValue; acc = 0
      }
      // Out of investment property at fair value: brought to fair value through profit or loss, which becomes the cost (IAS 40.60)
      if (s.model === 'fair_value' && dest.model !== 'fair_value') {
        if (fairValue == null) fail('Enter the fair value at the date of the change in use.')
        const diff = r2(fairValue - s.fig.ca)
        if (Math.abs(diff) >= 0.01) lines.push(this.dr(s.asset.accountId, diff, id, 'fair_value', label), this.cr((await this.acc.systemAccount('fvGainLoss')).id, diff, id, 'fair_value', label))
        cost = fairValue; acc = 0
        if (!b.method) fail('Set how the asset is depreciated from now on.')
      }
      // The move itself: cost and accumulated depreciation to the new class's accounts
      if (Math.abs(cost) >= 0.01) lines.push(this.cr(s.asset.accountId, cost, id, 'transfer', label), this.dr(to, cost, id, 'transfer', label))
      if (Math.abs(acc) >= 0.01) {
        const accs = await tx.voucherLine.groupBy({ by: ['accountId'], where: { assetId: id, voucher: VOUCHER_LIVE, account: { level4: { not: 'Cost' }, level3: { in: Object.keys(REGISTERS) } } }, _sum: { debitPkr: true, creditPkr: true } })
        for (const g of accs) { const bl = r2(n(g._sum.creditPkr) - n(g._sum.debitPkr)); if (Math.abs(bl) >= 0.01 && g.accountId !== dest.accDepId) lines.push(this.dr(g.accountId, bl, id, 'transfer', label), this.cr(dest.accDepId, bl, id, 'transfer', label)) }
      }
      const v = await this.jv(tx, actorId, date, label, lines)
      await tx.fixedAsset.update({ where: { id }, data: { accountId: to, ...(availableDate ? { availableDate: dateOnly(availableDate) } : !s.asset.availableDate && dest.model !== 'fair_value' && b.method ? { availableDate: dateOnly(date) } : {}) } })
      if (b.method && dest.model !== 'fair_value') {
        const p = this.readParams(b)
        await tx.fixedAssetChange.create({ data: { assetId: id, kind: 'estimate', date: dateOnly(date), ...p, note: label, createdById: actorId } })
      }
      return { message: `${label}.`, voucherNumber: v?.voucherNumber ?? null }
    })
  }

  async usage(id: string, b: Record<string, any>) {
    const month = V.str(b.month, 'Month', { required: true })!
    if (!/^\d{4}-\d{2}$/.test(month)) fail('Month is not valid.')
    const units = V.num(b.units, 'Units used', { required: true, min: 0 })!
    if (`${month}-01` > todayIn(PKT_TZ)) fail('That month has not started.')
    const s = await this.state(this.prisma, id)
    if (s.asset.method !== 'uop' && !s.asset.changes.some(c => c.method === 'uop')) fail(`${s.asset.code} is not depreciated by units.`)
    const run = await this.prisma.fixedAssetRun.findFirst({ where: { periodEnd: { gte: dateOnly(monthEnd(`${month}-01`)) } }, select: { id: true } })
    await this.prisma.fixedAssetUsage.upsert({ where: { assetId_month: { assetId: id, month: dateOnly(`${month}-01`) } }, update: { units }, create: { assetId: id, month: dateOnly(`${month}-01`), units } })
    return { message: run ? 'Saved. That period is already posted, so the difference goes in the next run.' : 'Saved.' }
  }

  /**
   * Opening register (user, 2026-12-23): assets a business already holds, brought in at the date the books start
   * with cost and accumulated depreciation as at that date, against Opening Balances Brought Forward (and the
   * revaluation surplus for revalued classes). From then on the register depreciates what is left over what is left.
   */
  async opening(actorId: string, b: Record<string, any>, outer?: Tx) {
    const date = V.date(b.date, 'Opening date', { required: true })!
    const rows = Array.isArray(b.rows) ? (b.rows as Record<string, any>[]) : []
    if (!rows.length) fail('Add at least one asset.')
    if (rows.length > 500) fail('Bring in at most 500 assets at a time.')
    const run = <T>(fn: (tx: Tx) => Promise<T>) => (outer ? fn(outer) : this.prisma.$transaction(fn, { timeout: 120000 }))
    return run(async tx => {
      const lines: LineOut[] = []
      const opening = (await this.acc.systemAccount('openingBf')).id
      const made: string[] = []
      for (const [i, r] of rows.entries()) {
        const L = `Row ${i + 1}`
        const accountId = V.str(r.accountId, `${L} class`, { required: true })!
        const cost = V.num(r.cost, `${L} cost`, { required: true, min: 0.01 })!
        const accumulated = V.num(r.accumulated, `${L} accumulated depreciation`, { min: 0 }) ?? 0
        const surplus = V.num(r.surplus, `${L} revaluation surplus`, { min: 0 }) ?? 0
        if (accumulated > cost) fail(`${L}: accumulated depreciation is more than the cost.`)
        const avail = V.date(r.availableDate, `${L} available for use`) ?? null
        if (avail && avail > date) fail(`${L}: available for use is after the opening date. Bring it in when it is bought.`)
        const cls = await this.ensureClass(tx, accountId)
        if (surplus > 0 && cls.model !== 'revaluation') fail(`${L}: a revaluation surplus needs the class on the revaluation model.`)
        if (cls.model === 'fair_value' && accumulated > 0) fail(`${L}: investment property at fair value carries no depreciation; enter its fair value as the cost.`)
        const a = await this.makeAsset(tx, actorId, accountId, r)
        made.push(a.id)
        if (a.method === 'slm' && a.availableDate && a.lifeMonths) {
          const left = posOf(fmtDateOnly(a.availableDate)!) + a.lifeMonths - posOf(date)
          if (left <= 0 && cost - accumulated - n(a.residual) > 0.01) fail(`${L}: its useful life ended before the opening date but ${money(cost - accumulated)} is still carried. Extend the life or correct the accumulated depreciation.`)
        }
        const label = `Opening balance, ${a.code} ${a.name}`
        lines.push(this.dr(accountId, cost, a.id, 'opening', label))
        if (accumulated > 0) lines.push(this.cr(cls.accDepId, accumulated, a.id, 'opening', label))
        if (surplus > 0) lines.push(this.cr((await this.acc.systemAccount('revalSurplus')).id, surplus, a.id, 'opening', label))
        lines.push(this.cr(opening, r2(cost - accumulated - surplus), a.id, 'opening', label))
      }
      const v = await this.jv(tx, actorId, date, V.str(b.memo, 'Memo') ?? `Opening fixed asset register, ${rows.length} asset${rows.length === 1 ? '' : 's'}`, lines)
      if (v) await tx.fixedAsset.updateMany({ where: { id: { in: made } }, data: { sourceVoucherId: v.id } })
      return { message: `${rows.length} asset${rows.length === 1 ? '' : 's'} brought in${v ? ` (${v.voucherNumber})` : ''}.`, voucherNumber: v?.voucherNumber ?? null }
    })
  }

  // ══ Period runs ═══════════════════════════════════════════════════════════

  /** `first`: the month the financial year starts in; quarters and years end by it */
  periodEnds(from: string, to: string, freq: Settings['frequency'], first = 1) {
    const out: string[] = []
    let { y, m } = parseYmd(from)
    for (;;) {
      const e = monthEnd(ymd(y, m, 1))
      if (e > to) break
      if (freq === 'monthly' || (freq === 'quarterly' && (m - first + 13) % 3 === 0) || (freq === 'yearly' && m === (first + 10) % 12 + 1)) if (e >= from) out.push(e)
      if (++m > 12) { m = 1; y++ }
    }
    return out
  }

  async runs() {
    const [rows, s] = await Promise.all([this.prisma.fixedAssetRun.findMany({ orderBy: { periodEnd: 'desc' }, take: 60 }), this.settings()])
    const vouchers = await this.prisma.voucher.findMany({ where: { id: { in: rows.map(r => r.voucherId!).filter(Boolean) } }, select: { id: true, voucherNumber: true, status: true, lines: { select: { debitPkr: true, assetEvent: true } } } })
    const due = await this.duePeriods()
    return {
      frequency: s.frequency, due,
      rows: rows.map(r => {
        const v = vouchers.find(x => x.id === r.voucherId)
        return { periodEnd: fmtDateOnly(r.periodEnd), voucherId: r.voucherId, voucherNumber: v?.voucherNumber ?? null, status: v?.status ?? null, amount: v ? r2(v.lines.filter(l => l.assetEvent === 'depreciation').reduce((t, l) => t + n(l.debitPkr), 0)) : 0, postedAt: r.createdAt }
      }),
    }
  }

  private async duePeriods() {
    const first = await this.prisma.voucherLine.findFirst({ where: { assetId: { not: null }, voucher: VOUCHER_LIVE }, orderBy: { voucher: { date: 'asc' } }, select: { voucher: { select: { date: true } } } })
    if (!first) return []
    const last = await this.prisma.fixedAssetRun.findFirst({ orderBy: { periodEnd: 'desc' } })
    const from = last ? addDays(fmtDateOnly(last.periodEnd)!, 1) : fmtDateOnly(first.voucher.date)!
    const s = await this.settings()
    // A locked period is never posted into; its depreciation is caught up in the first open period (the engine posts what is due less what is booked)
    return this.periodEnds(from, addDays(todayIn(PKT_TZ), -1), s.frequency, s.yearStart).filter(e => !s.lockDate || e > s.lockDate)
  }

  /** Posts every finished period not yet posted, oldest first: each period's depreciation as one journal on its last day */
  async postDue(actorId: string | null) {
    const posted: { periodEnd: string; voucherNumber: string | null }[] = []
    for (const e of await this.duePeriods()) {
      try {
        const r = await this.prisma.$transaction(async tx => {
          const run = await tx.fixedAssetRun.create({ data: { periodEnd: dateOnly(e) } })
          const ids = (await tx.voucherLine.findMany({ where: { assetId: { not: null }, voucher: { ...VOUCHER_LIVE, date: { lte: dateOnly(e) } } }, distinct: ['assetId'], select: { assetId: true } })).map(x => x.assetId!)
          const v = await this.catchUp(tx, actorId, ids, e, posAfter(e), `Depreciation and amortisation to ${e}`)
          if (v) await tx.fixedAssetRun.update({ where: { id: run.id }, data: { voucherId: v.id } })
          return v
        }, { timeout: 120000 })
        posted.push({ periodEnd: e, voucherNumber: r?.voucherNumber ?? null })
      } catch (err: any) {
        if (err?.code === 'P2002') continue   // another run posted it
        throw err
      }
    }
    return { posted }
  }

  @Cron('0 20 1 * * *')
  async nightly() {
    try { const r = await this.postDue(null); if (r.posted.length) this.log.log(`Posted depreciation for ${r.posted.map(p => p.periodEnd).join(', ')}`) }
    catch (e: any) { this.log.error(`Depreciation run failed: ${e?.message ?? e}`) }
  }

  // ══ Movement schedule (IAS 16.73, IAS 38.118, IAS 40.76/79) ═══════════════

  async schedule(q: Record<string, string | undefined>) {
    const today = todayIn(PKT_TZ)
    const from = V.date(q.from, 'From') ?? yearStart(today, (await companySettings(this.prisma)).yearStart)
    const to = V.date(q.to, 'To') ?? today
    const reg = (['ppe', 'intangible', 'investment'] as const).find(r => r === q.register) ?? 'ppe'
    const accs = await this.prisma.account.findMany({ where: { level3: { in: Object.entries(REGISTERS).filter(([, r]) => r === reg).map(([k]) => k) } }, select: ACC_SELECT })
    const ids = accs.map(a => a.id)
    const tagged = await this.prisma.voucherLine.groupBy({ by: ['accountId', 'assetEvent'], where: { accountId: { in: ids }, assetId: { not: null }, voucher: { ...VOUCHER_LIVE, date: { lte: dateOnly(to) } } }, _sum: { debitPkr: true, creditPkr: true } })
    const before = await this.prisma.voucherLine.groupBy({ by: ['accountId'], where: { accountId: { in: ids }, assetId: { not: null }, voucher: { ...VOUCHER_LIVE, date: { lt: dateOnly(from) } } }, _sum: { debitPkr: true, creditPkr: true } })
    const inRange = await this.prisma.voucherLine.groupBy({ by: ['accountId', 'assetEvent'], where: { accountId: { in: ids }, assetId: { not: null }, voucher: { ...VOUCHER_LIVE, date: { gte: dateOnly(from), lte: dateOnly(to) } } }, _sum: { debitPkr: true, creditPkr: true } })
    const gl = await this.prisma.voucherLine.groupBy({ by: ['accountId'], where: { accountId: { in: ids }, voucher: { ...VOUCHER_LIVE, date: { lte: dateOnly(to) } } }, _sum: { debitPkr: true, creditPkr: true } })
    void tagged
    const cols = ['opening', 'addition', 'reduction', 'disposal', 'revaluation', 'fair_value', 'transfer', 'depreciation', 'impairment', 'reversal'] as const
    type Row = { family: string; grossOpen: number; grossClose: number; accOpen: number; accClose: number; moves: Record<string, { gross: number; acc: number }> }
    const rows = new Map<string, Row>()
    const row = (f: string) => rows.get(f) ?? (rows.set(f, { family: f, grossOpen: 0, grossClose: 0, accOpen: 0, accClose: 0, moves: Object.fromEntries(cols.map(c => [c, { gross: 0, acc: 0 }])) }), rows.get(f)!)
    const fam = (id: string) => { const a = accs.find(x => x.id === id)!; return { a, f: a.level5 || a.level4 || a.accountName } }
    for (const g of before) {
      const { a, f } = fam(g.accountId), r = row(f), d = n(g._sum.debitPkr) - n(g._sum.creditPkr)
      if (isCostAccount(a)) r.grossOpen += d; else r.accOpen -= d
    }
    for (const g of inRange) {
      const { a, f } = fam(g.accountId), r = row(f), d = n(g._sum.debitPkr) - n(g._sum.creditPkr)
      const k = (cols as readonly string[]).includes(g.assetEvent ?? '') ? g.assetEvent! : 'addition'
      if (isCostAccount(a)) r.moves[k].gross += d; else r.moves[k].acc -= d
    }
    for (const r of rows.values()) {
      r.grossClose = r2(r.grossOpen + Object.values(r.moves).reduce((s, m) => s + m.gross, 0))
      r.accClose = r2(r.accOpen + Object.values(r.moves).reduce((s, m) => s + m.acc, 0))
      r.grossOpen = r2(r.grossOpen); r.accOpen = r2(r.accOpen)
      for (const m of Object.values(r.moves)) { m.gross = r2(m.gross); m.acc = r2(m.acc) }
    }
    // The proof: each register account's ledger balance against the register (tagged lines). Any line without an asset shows here
    const recon = accs.filter(a => a.isPosting).map(a => {
      const all = gl.find(g => g.accountId === a.id), mine = tagged.filter(g => g.accountId === a.id)
      const sign = isCostAccount(a) ? 1 : -1
      const ledger = r2(sign * (n(all?._sum.debitPkr) - n(all?._sum.creditPkr)))
      const register = r2(sign * mine.reduce((s, g) => s + n(g._sum.debitPkr) - n(g._sum.creditPkr), 0))
      return { accountId: a.id, accountCode: a.accountCode, accountName: a.accountName, ledger, register, difference: r2(ledger - register) }
    }).filter(r => r.ledger || r.register)
    return { from, to, register: reg, rows: [...rows.values()].sort((x, y) => x.family.localeCompare(y.family)), recon }
  }
}
