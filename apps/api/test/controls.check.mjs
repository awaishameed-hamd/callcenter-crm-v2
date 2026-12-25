// Phase 1 controls: books lock date, audit trail, currency list and two-step sign-in, against the LOCAL test database only.
// Run after `npx nest build`, with the API env set:  node test/controls.check.mjs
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
const { totpAt, totpStep } = require('../dist/common/crypto/totp.js')
const { AccountingService } = require('../dist/modules/accounting/accounting.service.js')
const { FixedAssetsService } = require('../dist/modules/accounting/fixed-assets.service.js')
const { PrismaService } = require('../dist/modules/prisma/prisma.service.js')

const app = await NestFactory.create(AppModule, { logger: false })
app.setGlobalPrefix('api'); app.useGlobalFilters(new GlobalExceptionFilter()); app.useGlobalInterceptors(new TransformInterceptor())
await app.listen(0)
const base = `http://localhost:${app.getHttpServer().address().port}/api`
const db = app.get(PrismaService), acc = app.get(AccountingService), fa = app.get(FixedAssetsService)
let ok = 0, bad = 0
const check = (name, cond, extra = '') => { cond ? ok++ : bad++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  ' + extra}`) }
const call = async (method, path, { token, body } = {}) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const j = await r.json().catch(() => ({}))
  return { status: r.status, data: j?.data ?? j, message: j?.message }
}
const refused = p => p.then(() => '', e => String(e?.response?.message ?? e?.message ?? e))
const made = { users: [], vouchers: [], parties: [] }
const before = await db.appSetting.findUnique({ where: { key: 'accounting_settings' } })
const startId = (await db.$queryRaw`SELECT coalesce(max(id), 0) AS m FROM audit_log`)[0].m
try {
  const pw = 'Controls#2026'
  const mk = async (code, role, managerType = null) => {
    const u = await db.user.create({ data: { userCode: code, password: await hashSecret(pw), displayName: `Controls ${code}`, role, managerType, attendanceApplicable: false } })
    made.users.push(u.id); return u
  }
  const accountant = await mk('ZCT1', 'MANAGER', 'Accountant')
  const admin = await mk('ZCT2', 'ADMIN')
  const signIn = async code => (await call('POST', '/auth/login', { body: { identifier: code, password: pw } })).data
  await mk('ZCT3', 'AGENT')
  const tAcc = (await signIn('ZCT1')).accessToken, tAdm = (await signIn('ZCT2')).accessToken, tAgt = (await signIn('ZCT3')).accessToken
  check('Both test users signed in', !!tAcc && !!tAdm)

  const exp = await db.account.findFirst({ where: { isPosting: true, isActive: true, accountType: 'expense', currency: 'PKR' } })
  const liab = await db.account.findFirst({ where: { isPosting: true, isActive: true, accountType: 'liability', currency: 'PKR', NOT: { accountName: { contains: 'Payable' } } } })
  const jv = (date, amount = 500) => ({ formType: 'journal', date, currency: 'PKR', memo: 'Controls check', lines: [{ accountId: exp.id, debit: amount }, { accountId: liab.id, credit: amount }] })

  // ── Audit trail ───────────────────────────────────────────────────────
  const old = '2026-01-15'
  const v = await call('POST', '/accounting/vouchers', { token: tAcc, body: jv(old) })
  made.vouchers.push(v.data?.id)
  check('Journal posted through the API', v.status === 201 && !!v.data?.id, JSON.stringify(v))
  const rows = await db.$queryRaw`SELECT entity, action, user_id FROM audit_log WHERE id > ${startId} AND (entity_id = ${v.data.id} OR group_id = ${v.data.id})`
  check('Audit: the entry and its two lines are recorded', rows.filter(r => r.entity === 'vouchers' && r.action === 'insert').length === 1 && rows.filter(r => r.entity === 'voucher_lines' && r.action === 'insert').length === 2, JSON.stringify(rows))
  check('Audit: every row carries the accountant as the user', rows.length > 0 && rows.every(r => r.user_id === accountant.id))

  const edited = await call('PUT', `/accounting/vouchers/${v.data.id}`, { token: tAcc, body: jv(old, 750) })
  check('Journal edited', edited.status === 200, JSON.stringify(edited))
  const hist = await call('GET', `/accounting/vouchers/${v.data.id}/history`, { token: tAcc })
  const all = (hist.data ?? []).flatMap(g => g.records)
  check('History: two groups (made, then edited), newest first', hist.data?.map(g => `${g.action} ${g.kind}`).join() === 'update Journal,insert Journal' && all.length === 1, JSON.stringify(hist.data?.map(g => [g.action, g.kind, g.name, g.summary])))
  check('History: names the user, not an id', hist.data?.every(g => g.user === 'Controls ZCT1'), hist.data?.map(g => g.user).join())
  const moved = hist.data?.[0]?.entries?.[0]?.lines ?? []
  check('History: each line shows its amount before and after the edit', moved.length === 2 && moved.every(l => l.before && l.after && l.before.join() !== l.after.join()), JSON.stringify(hist.data?.[0]))

  const party = await call('POST', '/accounting/parties', { token: tAcc, body: { name: 'Controls Vendor ZCT', type: 'supplier', phone: '03001234567' } })
  made.parties.push(party.data?.id)
  const prow = await db.$queryRaw`SELECT user_id FROM audit_log WHERE id > ${startId} AND entity = 'accounting_parties' AND entity_id = ${party.data?.id}`
  check('Audit: a write outside a transaction still gets the user', prow.length === 1 && prow[0].user_id === accountant.id, JSON.stringify(prow) + JSON.stringify(party).slice(0, 300))
  const plist = await call('GET', `/accounting/audit?area=parties&userId=${accountant.id}`, { token: tAcc })
  const psave = await call('GET', `/accounting/audit/${plist.data?.data?.[0]?.txid}`, { token: tAcc })
  const pch = psave.data?.records?.[0]?.fields ?? []
  check('Audit list: filters by area and user, and names the record', plist.data?.data?.[0]?.kind === 'Vendor' && plist.data.data[0].name === 'Controls Vendor ZCT' && plist.data.counts.insert >= 1, JSON.stringify(plist))
  check('Audit list: an encrypted phone shows as hidden, never as text', pch.some(c => c.label === 'Phone' && c.after === 'Hidden') && !JSON.stringify([plist, psave]).includes('03001234567'), JSON.stringify(pch))
  const sys = await db.voucher.update({ where: { id: v.data.id }, data: { memo: 'Changed by the system' } })
  const srow = await db.$queryRaw`SELECT user_id FROM audit_log WHERE id > ${startId} AND entity = 'vouchers' AND entity_id = ${sys.id} AND action = 'update' ORDER BY id DESC LIMIT 1`
  check('Audit: a change with no request is recorded as System', srow.length === 1 && srow[0].user_id === null)
  check('Audit: rows cannot be deleted, even by hand', /AUDIT_APPEND_ONLY/.test(await refused(db.$executeRaw`DELETE FROM audit_log WHERE id > ${startId}`)))
  check('Audit: rows cannot be edited, even by hand', /AUDIT_APPEND_ONLY/.test(await refused(db.$executeRaw`UPDATE audit_log SET user_id = NULL WHERE id > ${startId}`)))
  check('Audit: an agent cannot read it, whole or one save', (await call('GET', '/accounting/audit', { token: tAgt })).status === 403 && (await call('GET', `/accounting/audit/${psave.data?.txid}`, { token: tAgt })).status === 403)
  const found = await call('GET', '/accounting/audit?search=controls%20vendor%20zct', { token: tAcc })
  check('Audit list: search finds a vendor by name', found.data?.data?.some(g => g.txid === psave.data?.txid), JSON.stringify(found).slice(0, 300))
  check('Audit: a save that is not there is a 404, and a made-up number too', (await call('GET', '/accounting/audit/999999999999', { token: tAcc })).status === 404 && (await call('GET', '/accounting/audit/abc', { token: tAcc })).status === 404)
  check('Two-step rule: an accountant cannot change it', /Only an admin or director/.test((await call('PUT', '/accounting/settings', { token: tAcc, body: { require2fa: true } })).message ?? ''))

  // ── Books lock ────────────────────────────────────────────────────────
  const lockDate = '2026-01-31'
  check('Lock: an accountant cannot set the lock date', /Only an admin or director/.test((await call('PUT', '/accounting/settings', { token: tAcc, body: { lockDate } })).message ?? ''))
  check('Lock: a future date is refused', /future/.test((await call('PUT', '/accounting/settings', { token: tAdm, body: { lockDate: '2099-01-01' } })).message ?? ''))
  const set = await call('PUT', '/accounting/settings', { token: tAdm, body: { lockDate } })
  check('Lock: the admin locks January', set.status === 200 && set.data?.lockDate === lockDate && set.data?.lockedBy === 'Controls ZCT2', JSON.stringify(set))
  const srow2 = await db.$queryRaw`SELECT user_id, action FROM audit_log WHERE id > ${startId} AND entity = 'app_settings' AND entity_id = 'accounting_settings' ORDER BY id DESC LIMIT 1`
  check('Lock: the change is in the audit trail with the admin', srow2[0]?.user_id === admin.id, JSON.stringify(srow2))

  const e1 = await call('PUT', `/accounting/vouchers/${v.data.id}`, { token: tAcc, body: jv(old, 900) })
  check('Locked: editing a January entry is refused with words', e1.status === 409 && /books are locked up to Saturday, January 31, 2026/.test(e1.message ?? ''), JSON.stringify(e1))
  const e2 = await call('POST', '/accounting/vouchers', { token: tAcc, body: jv('2026-01-20') })
  check('Locked: a new entry dated in January is refused', e2.status === 409, JSON.stringify(e2))
  check('Locked: moving a February entry into January is refused', await (async () => {
    const f = await call('POST', '/accounting/vouchers', { token: tAcc, body: jv('2026-02-10') }); made.vouchers.push(f.data?.id)
    const m = await call('PUT', `/accounting/vouchers/${f.data.id}`, { token: tAcc, body: jv('2026-01-10') })
    return f.status === 201 && m.status === 409
  })())
  check('Locked: deleting is refused (every path, at the database)', /BOOKS_LOCKED/.test(await refused(db.$transaction(tx => acc.vouchersDeleteIn(tx, [v.data.id])))))
  check('Locked: a raw line change is refused by the database', /BOOKS_LOCKED/.test(await refused(db.$executeRaw`UPDATE voucher_lines SET "debitPkr" = 1 WHERE "voucherId" = ${v.data.id} AND "debitPkr" > 0`)))
  check('Locked: a payroll-style direct insert is refused too', /BOOKS_LOCKED/.test(await refused(db.voucher.create({ data: { voucherNumber: 'ZCT-RAW-1', voucherType: 'JV', date: new Date('2026-01-05'), status: 'posted', total: 1 } }))))
  const draft = await db.voucher.create({ data: { voucherNumber: 'ZCT-DRAFT-1', voucherType: 'JV', date: new Date('2026-01-06'), status: 'draft', total: 10, lines: { create: [{ accountId: exp.id, debitPkr: 10 }, { accountId: liab.id, creditPkr: 10 }] } } })
  made.vouchers.push(draft.id)
  check('Locked: a draft may sit in January', !!draft.id)
  check('Locked: but posting it there is refused', /BOOKS_LOCKED/.test(await refused(acc.vouchersPost(draft.id))))
  check('Locked: linking a later payment to a January entry still works', !(await refused(db.voucher.update({ where: { id: v.data.id }, data: { linkedVoucherId: null } }))))
  const rv = await call('POST', `/accounting/vouchers/${v.data.id}/reverse`, { token: tAcc })
  if (rv.data?.id) made.vouchers.push(rv.data.id)
  check('Locked: reversing a January entry posts the reversal today', rv.status === 201 && rv.data?.date?.slice(0, 10) > lockDate, JSON.stringify(rv).slice(0, 200))
  const due = await fa['duePeriods']()
  check('Locked: fixed asset runs skip locked periods', due.every(e => e > lockDate), due.join())

  const unl = await call('PUT', '/accounting/settings', { token: tAdm, body: { lockDate: null } })
  check('Unlock: the admin clears the lock', unl.status === 200 && unl.data?.lockDate === null)
  check('Unlock: the draft posts now', !(await refused(acc.vouchersPost(draft.id))))

  // ── Currencies ────────────────────────────────────────────────────────
  const m1 = await call('PUT', '/accounting/settings', { token: tAcc, body: { menu: ['whatsapp', 'home'], menuHidden: ['tax'] } })
  check('Menu: order and removed sections are saved', m1.data?.menu?.join() === 'whatsapp,home' && m1.data?.menuHidden?.join() === 'tax')
  const m2 = await call('PUT', '/accounting/settings', { token: tAcc, body: { phone: '042 111' } })
  check('Menu: saving another setting keeps it', m2.data?.menu?.join() === 'whatsapp,home' && m2.data?.phone === '042 111')
  for (const menu of ['home', ['home', 'home'], ['<b>'], [1]]) check(`Menu: ${JSON.stringify(menu)} is refused`, /not a valid list/.test((await call('PUT', '/accounting/settings', { token: tAcc, body: { menu } })).message ?? ''))
  const c1 = await call('PUT', '/accounting/settings', { token: tAcc, body: { currencies: ['usd', 'AED', 'PKR', 'GBP', 'EUR'] } })
  check('Currencies: saved in capitals with PKR first', JSON.stringify(c1.data?.currencies) === JSON.stringify(['PKR', 'USD', 'AED', 'GBP', 'EUR']), JSON.stringify(c1))
  check('Currencies: a bad code is refused', /not a currency code/.test((await call('PUT', '/accounting/settings', { token: tAcc, body: { currencies: ['US'] } })).message ?? ''))
  const aed = await call('POST', '/accounting/parties', { token: tAcc, body: { name: 'Controls Dubai ZCT', type: 'customer', currency: 'AED' } })
  made.parties.push(aed.data?.id)
  check('Currencies: a customer in AED can be added', aed.status === 201, JSON.stringify(aed))
  check('Currencies: AED cannot be removed while a customer uses it', /AED is used/.test((await call('PUT', '/accounting/settings', { token: tAcc, body: { currencies: ['USD', 'GBP', 'EUR'] } })).message ?? ''))
  check('Currencies: a currency not on the list is refused', (await call('POST', '/accounting/parties', { token: tAcc, body: { name: 'Controls Yen ZCT', type: 'supplier', currency: 'JPY' } })).status === 422)

  // ── Two-step sign-in ──────────────────────────────────────────────────
  const setup = await call('POST', '/profile/2fa/setup', { token: tAcc })
  check('2FA set-up gives a secret and a QR picture', /^[A-Z2-7]{32}$/.test(setup.data?.secret ?? '') && setup.data?.qr?.startsWith('data:image/png'), JSON.stringify(setup).slice(0, 200))
  const secret = setup.data.secret
  const raw = await db.$queryRaw`SELECT "totpSecret" LIKE 'enc:%' AS enc FROM users WHERE id = ${accountant.id}`
  check('2FA: the secret is encrypted in the database', raw[0]?.enc === true, JSON.stringify(raw))
  check('2FA: a wrong code does not turn it on', (await call('POST', '/profile/2fa/enable', { token: tAcc, body: { code: '000000' } })).status === 422)
  // Each accepted code moves the last used step forward, so the next code comes from the following 30 seconds; the test runs ahead of the clock
  let step = totpStep()
  const en = await call('POST', '/profile/2fa/enable', { token: tAcc, body: { code: totpAt(secret, step) } })
  const codes = en.data?.codes ?? []
  check('2FA: on, with 10 recovery codes', en.status === 201 && codes.length === 10 && codes.every(c => /^[A-Z2-7]{4}-[A-Z2-7]{4}$/.test(c)), JSON.stringify(en))
  const l1 = await call('POST', '/auth/login', { body: { identifier: 'ZCT1', password: pw } })
  check('2FA: the password alone gives no tokens, only a challenge', l1.data?.twoFactor === true && !!l1.data?.challenge && !l1.data?.accessToken, JSON.stringify(l1).slice(0, 200))
  check('2FA: a wrong code is refused', (await call('POST', '/auth/2fa', { body: { challenge: l1.data.challenge, code: '123456' } })).status === 401)
  check('2FA: the code already used to turn it on is refused (no replay)', (await call('POST', '/auth/2fa', { body: { challenge: l1.data.challenge, code: totpAt(secret, step) } })).status === 401)
  const good = await call('POST', '/auth/2fa', { body: { challenge: l1.data.challenge, code: totpAt(secret, step + 1) } })
  check('2FA: the next code signs in', good.status === 201 && !!good.data?.accessToken, JSON.stringify(good).slice(0, 200))
  check('2FA: a made-up challenge is refused', (await call('POST', '/auth/2fa', { body: { challenge: 'x.y.z', code: totpAt(secret, step) } })).status === 401)
  const l2 = await call('POST', '/auth/login', { body: { identifier: 'ZCT1', password: pw } })
  const rc = await call('POST', '/auth/2fa', { body: { challenge: l2.data.challenge, code: codes[0].toLowerCase() } })
  check('2FA: a recovery code signs in', rc.status === 201 && !!rc.data?.accessToken, JSON.stringify(rc).slice(0, 200))
  check('2FA: the same recovery code is refused next time', (await call('POST', '/auth/2fa', { body: { challenge: l2.data.challenge, code: codes[0] } })).status === 401)
  const me = await call('GET', '/auth/me', { token: good.data.accessToken })
  check('2FA: /me says it is on', me.data?.totpEnabled === true, JSON.stringify(me.data).slice(0, 120))
  const scan = await call('POST', '/asset-scan/sign-in', { body: { identifier: 'ZCT1', password: pw } })
  const scan2 = await call('POST', '/asset-scan/sign-in/2fa', { body: { challenge: scan.data?.challenge, code: codes[1] } })
  check('2FA: the asset scan page asks for the code too', scan.data?.twoFactor === true && !!scan2.data?.pass, JSON.stringify(scan2).slice(0, 200))

  await call('PUT', '/accounting/settings', { token: tAdm, body: { require2fa: true } })
  const meAdm = await call('GET', '/auth/me', { token: tAdm })
  check('2FA required: the admin without it is told to set it up', meAdm.data?.twoFactorRequired === true)
  check('2FA required: it cannot be turned off', /required for your role/.test((await call('POST', '/profile/2fa/disable', { token: good.data.accessToken, body: { password: pw } })).message ?? ''))
  await call('PUT', '/accounting/settings', { token: tAdm, body: { require2fa: false } })
  check('2FA: a wrong password does not turn it off', (await call('POST', '/profile/2fa/disable', { token: good.data.accessToken, body: { password: 'nope' } })).status === 422)
  check('2FA: the right password turns it off', (await call('POST', '/profile/2fa/disable', { token: good.data.accessToken, body: { password: pw } })).status === 201)
  check('2FA: off again, the password alone signs in', !!(await signIn('ZCT1'))?.accessToken)
} catch (e) {
  bad++; console.log('FAIL crashed', e)
} finally {
  if (before) await db.appSetting.update({ where: { key: 'accounting_settings' }, data: { value: before.value } })
  else await db.appSetting.deleteMany({ where: { key: 'accounting_settings' } })
  const ids = made.vouchers.filter(Boolean)
  await db.voucher.updateMany({ where: { reversalOfId: { in: ids } }, data: { reversalOfId: null } }).catch(() => {})
  const rev = await db.voucher.findMany({ where: { OR: [{ id: { in: ids } }, { memo: 'Controls check' }] }, select: { id: true } })
  await db.voucherLine.deleteMany({ where: { voucherId: { in: rev.map(r => r.id) } } })
  await db.voucher.deleteMany({ where: { id: { in: rev.map(r => r.id) } } })
  await db.accountingParty.deleteMany({ where: { id: { in: made.parties.filter(Boolean) } } })
  await db.refreshToken.deleteMany({ where: { userId: { in: made.users } } })
  await db.user.deleteMany({ where: { id: { in: made.users } } })
  await app.close()
}
console.log(`\n${ok} passed, ${bad} failed`)
process.exit(bad ? 1 : 0)
