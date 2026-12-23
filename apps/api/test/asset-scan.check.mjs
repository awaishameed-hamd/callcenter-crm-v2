// Asset tag scan page: who can sign in, what the scan pass opens, and sign-out, against the LOCAL test database only.
// Run after `npx nest build`, with the API env set:  node test/asset-scan.check.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
require('reflect-metadata')
process.env.DATABASE_URL ??= 'postgresql://crm:crmtest@localhost:5433/callcenter_v2?schema=public'
if (!/@localhost:5433\//.test(process.env.DATABASE_URL)) { console.error('Refusing: not the local test database.'); process.exit(1) }
const { NestFactory } = require('@nestjs/core')
const { AppModule } = require('../dist/app.module.js')
const { TransformInterceptor } = require('../dist/common/interceptors/transform.interceptor.js')
const { GlobalExceptionFilter } = require('../dist/common/filters/http-exception.filter.js')
const { hashSecret } = require('../dist/common/crypto/password.js')
const { FixedAssetsService } = require('../dist/modules/accounting/fixed-assets.service.js')
const { PrismaService } = require('../dist/modules/prisma/prisma.service.js')

const app = await NestFactory.create(AppModule, { logger: false })
app.setGlobalPrefix('api'); app.useGlobalFilters(new GlobalExceptionFilter()); app.useGlobalInterceptors(new TransformInterceptor())
await app.listen(0)
const base = `http://localhost:${app.getHttpServer().address().port}/api`
const db = app.get(PrismaService), fa = app.get(FixedAssetsService)
let ok = 0, bad = 0
const check = (name, cond, extra = '') => { cond ? ok++ : bad++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  ' + extra}`) }
const call = async (method, path, { token, body } = {}) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const j = await r.json().catch(() => ({}))
  return { status: r.status, data: j?.data ?? j }
}
const made = { users: [], assets: [] }
try {
  const pw = 'ScanTest#2026'
  const mk = async (code, role, managerType = null) => {
    const u = await db.user.create({ data: { userCode: code, password: await hashSecret(pw), displayName: `Scan ${code}`, role, managerType, attendanceApplicable: true } })
    made.users.push(u.id); return u
  }
  const accountant = await mk('ZSC1', 'MANAGER', 'Accountant')
  await mk('ZSC2', 'AGENT')
  const ppe = await db.account.findFirst({ where: { level3: 'Property, Plant & Equipment', level4: 'Cost', isPosting: true }, select: { id: true } })
  const ia = await db.account.findFirst({ where: { level3: 'Intangible Assets', level4: 'Cost', isPosting: true }, select: { id: true } })
  const asset = await db.fixedAsset.create({ data: { code: 'FA-ZSC1', name: 'Scan test chair', accountId: ppe.id, method: 'slm', lifeMonths: 60 } })
  made.assets.push(asset.id)

  const t = await fa.tags({ ids: [asset.id], origin: 'https://metavoice.cloud' })
  const token = t.rows[0]?.url.split('/t/')[1]
  check('Tag: one row, QR as a PNG, link /t/<16-char secret>', t.rows.length === 1 && t.rows[0].qr.startsWith('data:image/png') && /^[A-Za-z0-9_-]{16}$/.test(token ?? ''), JSON.stringify(t.rows[0]?.url))
  check('Tag: printing again keeps the same QR', (await fa.tags({ ids: [asset.id], origin: 'https://metavoice.cloud' })).rows[0].url.endsWith(token))
  if (ia) {
    const intang = await db.fixedAsset.create({ data: { code: 'IA-ZSC1', name: 'Scan test licence', accountId: ia.id, method: 'slm', lifeMonths: 60 } })
    made.assets.push(intang.id)
    check('Tag: an intangible is refused', await fa.tags({ ids: [intang.id], origin: 'https://metavoice.cloud' }).then(() => false, e => /cannot be tagged|None of these/i.test(e.message)))
  }

  check('Scan without signing in: 401', (await call('GET', `/asset-scan/${token}`)).status === 401)
  const agent = await call('POST', '/asset-scan/sign-in', { body: { identifier: 'ZSC2', password: pw } })
  check('Agent sign-in refused: 403', agent.status === 403, agent.status)
  check('Agent sign-in leaves no session behind', (await db.refreshToken.count({ where: { userId: made.users[1] } })) === 0)
  check('Wrong password: 401', (await call('POST', '/asset-scan/sign-in', { body: { identifier: 'ZSC1', password: 'nope' } })).status === 401)

  const signed = await call('POST', '/asset-scan/sign-in', { body: { identifier: 'ZSC1', password: pw } })
  const pass = signed.data?.pass
  check('Accountant sign-in gives a scan pass', signed.status === 201 && !!pass, signed.status)
  check('Scan sign-in marks no attendance', (await db.attendance.count({ where: { userId: accountant.id } })) === 0)
  const view = await call('GET', `/asset-scan/${token}`, { token: pass })
  check('Pass opens the asset: code and figures', view.status === 200 && view.data.code === 'FA-ZSC1' && view.data.nbv === 0, JSON.stringify(view))
  check('Pass opens nothing else: register API 401', (await call('GET', '/accounting/fixed-assets', { token: pass })).status === 401)
  check('Pass opens nothing else: profile 401', (await call('GET', '/auth/me', { token: pass })).status === 401)
  check('Unknown tag: 404', (await call('GET', '/asset-scan/AAAAAAAAAAAAAAAA', { token: pass })).status === 404)

  await db.user.update({ where: { id: accountant.id }, data: { managerType: 'HR' } })
  check('No longer an accountant: 403', (await call('GET', `/asset-scan/${token}`, { token: pass })).status === 403)
  await db.user.update({ where: { id: accountant.id }, data: { managerType: 'Accountant' } })
  await call('POST', '/asset-scan/sign-out', { token: pass })
  check('After sign-out the pass is dead: 401', (await call('GET', `/asset-scan/${token}`, { token: pass })).status === 401)
} catch (e) {
  bad++; console.log('FAIL crashed', e)
} finally {
  await db.fixedAsset.deleteMany({ where: { id: { in: made.assets } } })
  await db.attendance.deleteMany({ where: { userId: { in: made.users } } })
  await db.refreshToken.deleteMany({ where: { userId: { in: made.users } } })
  await db.user.deleteMany({ where: { id: { in: made.users } } })
  await app.close()
}
console.log(`\n${ok} passed, ${bad} failed`)
process.exit(bad ? 1 : 0)
