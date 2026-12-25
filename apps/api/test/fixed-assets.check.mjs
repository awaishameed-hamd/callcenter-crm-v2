// Fixed asset registers: depreciation maths, voucher link, disposals, impairment, revaluation, corrections, runs and
// the register-equals-ledger proof, against the LOCAL test database only. Run after `npx nest build`:
//   node test/fixed-assets.check.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
require('reflect-metadata')
process.env.DATABASE_URL ??= 'postgresql://crm:crmtest@localhost:5433/callcenter_v2?schema=public'
if (!/@localhost:5433\//.test(process.env.DATABASE_URL)) { console.error('Refusing: not the local test database.'); process.exit(1) }
const { PrismaClient } = require('@prisma/client')
const { AccountingService } = require('../dist/modules/accounting/accounting.service.js')
const { runEngine, posOf, posAfter } = require('../dist/modules/accounting/fa-engine.js')

const db = new PrismaClient()
const acc = new AccountingService(db)
const fa = acc.fa
let pass = 0, failed = 0
const check = (name, ok, extra = '') => { ok ? pass++ : failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + extra}`) }
const near = (a, b, t = 0.011) => Math.abs(Number(a) - Number(b)) <= t
const start = new Date(Date.now() - 1000)
const hadSettings = !!(await db.appSetting.findUnique({ where: { key: 'accounting_settings' } }))

// ── 1. Engine maths (pure) ──────────────────────────────────────────────────
const P = (o) => ({ method: 'slm', lifeMonths: 12, rate: null, totalUnits: null, residual: 0, ...o })
const E = (o) => ({ start: posOf('2026-01-01'), base: P({}), changes: [], events: [{ pos: posOf('2026-01-01'), cost: 1200, acc: 0, kind: 'addition' }], usage: [], heldFrom: null, ...o })
check('SLM: a full month is cost / life', near(runEngine(E({}), posAfter('2026-01-31')).dep, 100))
check('SLM: whole life is the whole cost', near(runEngine(E({}), posAfter('2026-12-31')).dep, 1200))
check('SLM: never past cost', near(runEngine(E({}), posAfter('2027-06-30')).dep, 1200))
check('SLM: part first month by days', near(runEngine(E({ start: posOf('2026-01-16'), events: [{ pos: posOf('2026-01-16'), cost: 1200, acc: 0, kind: 'addition' }] }), posAfter('2026-01-31')).dep, 100 * 16 / 31))
{
  const events = [{ pos: posOf('2026-01-01'), cost: 1200, acc: 0, kind: 'addition' }, { pos: posOf('2026-07-01'), cost: 600, acc: 0, kind: 'addition' }, { pos: posOf('2026-10-01'), cost: -300, acc: 0, kind: 'revaluation' }]
  const dep = list => runEngine(E({ events: list }), posAfter('2026-11-30')).dep
  check('The order the entries are read in changes nothing', near(dep(events), dep([...events].reverse())) && near(dep(events), dep([events[1], events[2], events[0]])), [dep(events), dep([...events].reverse())].join())
}
check('SLM: residual left alone', near(runEngine(E({ base: P({ residual: 240 }) }), posAfter('2026-12-31')).dep, 960))
check('WDV: 12% a year, month 1 then month 2 on what is left', near(runEngine(E({ base: P({ method: 'wdv', rate: 12, lifeMonths: null }), events: [{ pos: posOf('2026-01-01'), cost: 1000, acc: 0, kind: 'addition' }] }), posAfter('2026-02-28')).dep, 10 + 9.9))
check('Units: 10 of 100 units is a tenth, at month end', near(runEngine(E({ base: P({ method: 'uop', totalUnits: 100, lifeMonths: null }), events: [{ pos: posOf('2026-01-01'), cost: 1000, acc: 0, kind: 'addition' }], usage: [{ pos: posOf('2026-01-01') + 1, units: 10 }] }), posAfter('2026-01-31')).dep, 100))
check('Estimate change: life 12 to 24 from July spreads what is left over 18 months', near(runEngine(E({ changes: [{ pos: posOf('2026-07-01'), params: P({ lifeMonths: 24 }) }] }), posAfter('2026-07-31')).dep, 600 + 600 / 18))
check('Held for sale from July: depreciation stops (IFRS 5.25)', near(runEngine(E({ heldFrom: posOf('2026-07-01') }), posAfter('2026-12-31')).dep, 600))
check('Impairment spreads the lower amount over the life left (IAS 36.63)', near(runEngine(E({ events: [{ pos: posOf('2026-01-01'), cost: 1200, acc: 0, kind: 'addition' }, { pos: posOf('2026-07-01'), cost: 0, acc: 300, kind: 'impairment' }] }), posAfter('2026-12-31')).dep, 600 + 300))
check('Under construction: nothing charged', runEngine(E({ start: null }), posAfter('2026-12-31')).dep === 0)

// ── 2. Through the books ────────────────────────────────────────────────────
const byName = (name) => db.account.findFirst({ where: { accountName: name, isPosting: true }, select: { id: true, accountName: true } })
const user = await db.user.findFirst({ select: { id: true } })
const bank = await db.account.findFirst({ where: { isPosting: true, level3: 'Bank Accounts' }, select: { id: true } })
const [laptops, desktops, monitors, network, chairs, depIT, elec] = await Promise.all(['Laptops', 'Desktop Computers', 'LCD Monitors', 'Networking Equipment', 'Chairs', 'Depreciation on IT Equipment', 'Electricity'].map(byName))
if (![bank, laptops, desktops, monitors, network, chairs, depIT, elec].every(Boolean)) { console.error('Local DB lacks the default chart of accounts.'); process.exit(1) }

const pay = (date, accountId, amount, asset) => acc.vouchersStore(user.id, { formType: 'expense', date, currency: 'PKR', paymentAccountId: bank.id, lines: [{ accountId, amount, assets: [{ action: 'add', amount, asset }] }] })
const refused = async (fn) => { try { await fn(); return '' } catch (e) { return e?.response?.message ?? e?.message ?? 'refused' } }
const st = async (id) => (await fa.detail(id)).figures

try {
  // A: laptop 120,000 on 1 Jan 2026, 12 months, depreciation split 60% IT depreciation / 40% another expense
  const vA = await pay('2026-01-01', laptops.id, 120000, { name: 'Test laptop A', availableDate: '2026-01-01', method: 'slm', lifeMonths: 12, expenseSplit: [{ accountId: depIT.id, percent: 60 }, { accountId: elec.id, percent: 40 }] })
  const A = await db.fixedAsset.findFirst({ where: { sourceVoucherId: vA.id } })
  check('A purchase made the asset from the voucher line', !!A && A.code.startsWith('FA-'))
  const aLines = await db.voucherLine.findMany({ where: { voucherId: vA.id, assetId: A?.id } })
  check('A purchase line carries the asset', aLines.length === 1 && Number(aLines[0].debitPkr) === 120000 && aLines[0].assetEvent === 'addition')

  // B: the user's example, opening 10 lakh cost, 2 lakh depreciated, sold for 12 lakh
  const op = await fa.opening(user.id, { date: '2026-01-01', rows: [{ name: 'Test server B', accountId: network.id, availableDate: '2024-01-01', method: 'slm', lifeMonths: 120, cost: 1000000, accumulated: 200000 }] })
  const B = await db.fixedAsset.findFirst({ where: { name: 'Test server B', createdAt: { gte: start } } })
  check('Opening register posted', !!op.voucherNumber && !!B)
  const prev = await fa.preview({ assetId: B.id, date: '2026-01-01', proceeds: 1200000 })
  check('Disposal preview: NBV 8 lakh, gain 4 lakh', near(prev.nbv, 800000) && near(prev.gain, 400000), JSON.stringify(prev))
  const sale = await acc.vouchersStore(user.id, { formType: 'sales_receipt', date: '2026-01-01', currency: 'PKR', paymentAccountId: bank.id, lines: [{ accountId: network.id, amount: 1200000, assets: [{ assetId: B.id, action: 'dispose', amount: 1200000 }] }] })
  const sl = await db.voucherLine.findMany({ where: { voucherId: sale.id }, include: { account: { select: { accountName: true } } } })
  const gl = sl.find(l => /disposal of fixed assets/i.test(l.account.accountName))
  check('Sale: Dr bank 12 lakh, Cr cost 10 lakh, Dr acc dep 2 lakh, Cr gain 4 lakh',
    sl.some(l => Number(l.debitPkr) === 1200000) && sl.some(l => l.assetEvent === 'disposal' && Number(l.creditPkr) === 1000000) && sl.some(l => l.assetEvent === 'disposal' && Number(l.debitPkr) === 200000) && gl && Number(gl.creditPkr) === 400000,
    sl.map(l => `${l.account.accountName} ${l.debitPkr}/${l.creditPkr}`).join('; '))
  check('B shows disposed', (await st(B.id)).status === 'disposed')

  // C: impairment and its capped reversal
  const vC = await pay('2026-01-01', desktops.id, 60000, { name: 'Test desktop C', availableDate: '2026-01-01', method: 'slm', lifeMonths: 60 })
  const C = await db.fixedAsset.findFirst({ where: { sourceVoucherId: vC.id } })
  // D: revaluation class
  await fa.saveClass(chairs.id, { model: 'revaluation', transferSurplus: true, method: 'slm', lifeMonths: 120 })
  const vD = await pay('2026-01-01', chairs.id, 120000, { name: 'Test chair D', availableDate: '2026-01-01', method: 'slm', lifeMonths: 120 })
  const D = await db.fixedAsset.findFirst({ where: { sourceVoucherId: vD.id } })
  // E: bought last year, life keyed as 24 months by mistake (should have been 12)
  const vE = await pay('2025-07-01', monitors.id, 24000, { name: 'Test monitor E', availableDate: '2025-07-01', method: 'slm', lifeMonths: 24 })
  const E2 = await db.fixedAsset.findFirst({ where: { sourceVoucherId: vE.id } })

  // Refusals
  check('Refused: a cost line with no asset', /Pick the asset/i.test(await refused(() => acc.vouchersStore(user.id, { formType: 'expense', date: '2026-02-01', currency: 'PKR', paymentAccountId: bank.id, lines: [{ accountId: laptops.id, amount: 100 }] }))))
  check('Refused: assets not adding up to the line', /come to/i.test(await refused(() => acc.vouchersStore(user.id, { formType: 'expense', date: '2026-02-01', currency: 'PKR', paymentAccountId: bank.id, lines: [{ accountId: laptops.id, amount: 100, assets: [{ action: 'add', amount: 90, asset: { name: 'x', method: 'slm', lifeMonths: 12 } }] }] }))))
  const accDep = await db.account.findFirst({ where: { accountName: { startsWith: 'Accumulated Depreciation on IT' } }, select: { id: true } })
  check('Refused: hand entry on accumulated depreciation', /kept by the fixed asset register/i.test(await refused(() => acc.vouchersStore(user.id, { formType: 'journal', date: '2026-02-01', currency: 'PKR', lines: [{ accountId: accDep.id, debit: 100 }, { accountId: elec.id, credit: 100 }] }))))
  check('Refused: a WhatsApp draft on an asset class', /Record Transaction/i.test(await refused(() => acc.vouchersStore(user.id, { formType: 'expense', date: '2026-02-01', currency: 'PKR', paymentAccountId: bank.id, lines: [{ accountId: laptops.id, amount: 100, assets: [{ action: 'add', amount: 100, asset: { name: 'x', method: 'slm', lifeMonths: 12 } }] }] }, { draft: true }))))

  // Runs: every finished month from July 2025 to November 2026
  const runs = await fa.postDue(user.id)
  check('Runs posted each finished month', runs.posted.length === 17 && runs.posted[0].periodEnd === '2025-07-31' && runs.posted.at(-1).periodEnd === '2026-11-30', JSON.stringify(runs.posted.map(p => p.periodEnd)))
  check('Runs again: nothing more to post', (await fa.postDue(user.id)).posted.length === 0)
  const fA = await st(A.id)
  check('A: 11 months depreciated = 110,000', near(fA.acc, 110000), String(fA.acc))
  const split = await db.voucherLine.groupBy({ by: ['accountId'], where: { assetId: A.id, assetEvent: 'depreciation', account: { accountType: 'expense' } }, _sum: { debitPkr: true } })
  check('A: depreciation split 60 / 40 across the two expense accounts', near(split.find(s => s.accountId === depIT.id)?._sum.debitPkr, 66000) && near(split.find(s => s.accountId === elec.id)?._sum.debitPkr, 44000), JSON.stringify(split))
  check('C: 11 months at 1,000', near((await st(C.id)).acc, 11000))
  check('E: 17 months at 1,000', near((await st(E2.id)).acc, 17000))

  // The register's cards against the Movement: the same year, the same figures
  const all = (await fa.list({ register: 'ppe', status: 'all' })).totals, mv = (await fa.schedule({ register: 'ppe' })).rows
  const sumOf = (part, ...k) => mv.reduce((s, r) => s + k.reduce((x, e) => x + r.moves[e][part], 0), 0)
  check('Cards: added and depreciation this year tie to the Movement', all.added > 0 && all.depreciation > 0 && near(all.added, sumOf('gross', 'opening', 'addition', 'reduction')) && near(all.depreciation, sumOf('acc', 'depreciation')), JSON.stringify(all))

  // C impairment to 30,000 on 1 Dec, then reversal on 15 Dec capped at what depreciation alone would leave
  await fa.impairment(user.id, C.id, { date: '2026-12-01', recoverable: 30000 })
  check('C impaired to 30,000', near((await st(C.id)).ca, 30000))
  const rv = await fa.reversal(user.id, C.id, { date: '2026-12-15', recoverable: 60000 })
  const fC = await st(C.id)
  check('C reversal capped at the no-impairment amount (IAS 36.117): 48,548.39', near(fC.ca, 60000 - (11 + 14 / 31) * 1000, 0.02), `${fC.ca} ${rv.message}`)

  // D: revalued up on 1 Dec to 130,800: depreciation eliminated, 21,800 to the surplus
  const notAll = await refused(() => fa.revalue(user.id, { accountId: laptops.id, date: '2026-12-01', items: [{ assetId: A.id, fairValue: 1 }] }))
  check('Refused: revaluing a cost-model class', /cost model/i.test(notAll))
  await fa.revalue(user.id, { accountId: chairs.id, date: '2026-12-01', items: [{ assetId: D.id, fairValue: 130800 }] })
  let fD = await st(D.id)
  check('D revalued: cost 130,800, no accumulated depreciation, surplus 21,800', near(fD.cost, 130800) && near(fD.acc, 0) && near(fD.surplus, 21800), JSON.stringify(fD))
  // Down on 15 Dec to 100,000: depreciation to date at 1,200 a month, 200 a month of surplus realised, then the fall against the surplus first
  await fa.revalue(user.id, { accountId: chairs.id, date: '2026-12-15', items: [{ assetId: D.id, fairValue: 100000 }] })
  fD = await st(D.id)
  const dep14 = 1200 * 14 / 31, moved = (1200 - 1000) * 14 / 31
  const loss = (130800 - dep14) - 100000 - (21800 - moved)
  check('D down: surplus used up, rest to profit or loss', near(fD.surplus, 0) && near(fD.pl, loss, 0.03) && near(fD.ca, 100000), `${JSON.stringify(fD)} expected loss ${loss}`)
  check('D: realised surplus moved to retained earnings', near(fD.transferBooked, moved, 0.02), String(fD.transferBooked))
  await fa.revalue(user.id, { accountId: chairs.id, date: '2026-12-20', items: [{ assetId: D.id, fairValue: 110000 }] })
  const fD2 = await st(D.id)
  check('D up again: back through profit or loss first (IAS 16.39), rest to surplus', near(fD2.pl, 0) && fD2.surplus > 0 && near(fD2.ca, 110000), JSON.stringify(fD2))

  // E: correction of an error, life should have been 12 months: 6,000 for 2025 to retained earnings, 1,000 for 2026 to expense
  const cor = await fa.changeEstimate(user.id, E2.id, { date: '2026-12-01', kind: 'correction', method: 'slm', lifeMonths: 12, note: 'life keyed wrong' })
  check('E correction: earlier years 6,000, this year 1,000', /6,000\.00/.test(cor.message) && /1,000\.00/.test(cor.message) && near((await st(E2.id)).acc, 24000), cor.message)

  // A: half retired on 10 Dec (a replaced part, IAS 16.70)
  await fa.scrap(user.id, A.id, { date: '2026-12-10', portion: 0.5 })
  const fA2 = await st(A.id)
  check('A half retired: cost 60,000 left, carrying amount halved', near(fA2.cost, 60000) && near(fA2.ca, (120000 - 110000 - 10000 * 9 / 31) / 2, 0.02), JSON.stringify(fA2))

  // Reversing the sale brings B back
  await acc.vouchersReverse(user.id, sale.id)
  const fB = await st(B.id)
  check('Sale reversed: B back at 8 lakh', fB.status === 'active' && near(fB.ca, 800000), JSON.stringify(fB))

  // Deleting the purchase of an asset nothing else holds takes the asset with it
  const vH = await pay('2026-12-01', laptops.id, 5000, { name: 'Test laptop H', availableDate: '2026-12-01', method: 'slm', lifeMonths: 12 })
  const H = await db.fixedAsset.findFirst({ where: { sourceVoucherId: vH.id } })
  await db.$transaction(tx => acc.vouchersDeleteIn(tx, [vH.id]))
  check('Deleted purchase took its asset', !(await db.fixedAsset.findUnique({ where: { id: H.id } })))

  // Investment property at fair value: no depreciation, change to profit or loss
  await fa.saveSettings({ ipModel: 'fair_value' })
  let ip = await db.account.findFirst({ where: { level3: 'Investment Properties', level4: 'Cost', isPosting: true } })
  ip ??= await db.account.create({ data: { accountCode: `11399${Date.now().toString().slice(-4)}`, accountName: 'Test Rental Building', level1: 'Assets', level2: 'Non-Current Assets', level3: 'Investment Properties', level4: 'Cost', level5: 'Buildings', accountType: 'asset', normalBalance: 'debit', currency: 'PKR', isPosting: true, isActive: true } })
  await fa.opening(user.id, { date: '2026-01-01', rows: [{ name: 'Test rental floor', accountId: ip.id, availableDate: '2026-01-01', cost: 5000000 }] })
  const I = await db.fixedAsset.findFirst({ where: { name: 'Test rental floor', createdAt: { gte: start } } })
  await fa.revalue(user.id, { accountId: ip.id, date: '2026-12-01', items: [{ assetId: I.id, fairValue: 5500000 }] })
  const fI = await st(I.id)
  check('Investment property: fair value 55 lakh, no depreciation', near(fI.cost, 5500000) && near(fI.acc, 0) && near(fI.depBooked, 0), JSON.stringify(fI))

  // The proof: register accounts equal the register
  for (const register of ['ppe', 'investment']) {
    const sch = await fa.schedule({ register, from: '2025-01-01', to: '2026-12-31' })
    const bad = sch.recon.filter(r => Math.abs(r.difference) >= 0.01)
    check(`${register}: ledger = register on every account`, sch.recon.length > 0 && bad.length === 0, JSON.stringify(bad))
  }
  const sch = await fa.schedule({ register: 'ppe', from: '2026-01-01', to: '2026-12-31' })
  const it = sch.rows.find(r => r.family === 'Computer & IT Equipment')
  check('Movement schedule closes: opening + moves = closing', !!it && near(it.grossOpen + Object.values(it.moves).reduce((s, m) => s + m.gross, 0), it.grossClose))
} catch (e) {
  failed++; console.log('FAIL crashed', e?.response?.message ?? e?.stack ?? e)
} finally {
  const vs = await db.voucher.findMany({ where: { createdAt: { gte: start } }, select: { id: true } })
  await db.voucher.updateMany({ where: { id: { in: vs.map(v => v.id) } }, data: { reversalOfId: null, linkedVoucherId: null } })
  await db.voucher.deleteMany({ where: { id: { in: vs.map(v => v.id) } } })
  await db.fixedAsset.updateMany({ where: { createdAt: { gte: start } }, data: { parentId: null } })
  await db.fixedAsset.deleteMany({ where: { createdAt: { gte: start } } })
  await db.fixedAssetRun.deleteMany({ where: { createdAt: { gte: start } } })
  await db.fixedAssetClass.deleteMany({ where: { createdAt: { gte: start } } })
  await db.account.deleteMany({ where: { createdAt: { gte: start }, voucherLines: { none: {} } } })
  if (!hadSettings) await db.appSetting.deleteMany({ where: { key: 'accounting_settings' } })
  await db.$disconnect()
  console.log(`\n${pass} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}
