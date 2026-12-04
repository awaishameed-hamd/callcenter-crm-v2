// Encryption-at-rest and login checks against the LOCAL API (port 4100) and LOCAL test database, never production.
// Run after `bash test/reset-db.sh`, `npx nest build` and starting the API, with the same MASTER_KEY_FILE and
// UPLOAD_DIR the API uses: node test/security.e2e.mjs
import { createRequire } from 'module'
import { spawnSync } from 'child_process'
import * as crypto from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
const require = createRequire(import.meta.url)
process.env.DATABASE_URL ??= 'postgresql://crm:crmtest@localhost:5433/callcenter_v2?schema=public'
if (!process.env.MASTER_KEY_FILE || !process.env.UPLOAD_DIR) { console.error('Set MASTER_KEY_FILE and UPLOAD_DIR (same as the API).'); process.exit(2) }
const { PrismaClient } = require('@prisma/client')
const bcrypt = require('bcryptjs')
const cry = require('../dist/common/crypto/crypto.js')
const { applyEncryption } = require('../dist/common/crypto/prisma-encryption.js')

const raw = new PrismaClient()                      // sees what is really stored
const db = applyEncryption(new PrismaClient())      // what the app sees
const BASE = process.env.API ?? 'http://localhost:4100/api'
let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + extra}`) }
const J = x => JSON.stringify(x)?.slice(0, 300)
const call = async (method, p, token, body, headers = {}) => {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined })
  const j = await r.json().catch(() => ({}))
  return { status: r.status, data: j.data, message: j.message }
}
const rows = d => (Array.isArray(d) ? d : d?.data ?? d?.items ?? d?.rows ?? [])
const enc = v => typeof v === 'string' && v.startsWith('enc:k1:')
const RUN = Date.now().toString(36).slice(-5).toUpperCase()
const ip = () => `10.${crypto.randomInt(255)}.${crypto.randomInt(255)}.${crypto.randomInt(255)}`
const node = (args, env = {}) => spawnSync(process.execPath, args, { env: { ...process.env, ...env }, encoding: 'utf8', timeout: 60_000 })

// ── Crypto core ──
const c1 = cry.encryptText('Awais'), c2 = cry.encryptText('Awais')
check('AES-256-GCM: same text gives a different ciphertext each time (random nonce)', c1 !== c2 && enc(c1))
check('AES-256-GCM: decrypts back', cry.decryptText(c1) === 'Awais')
const bad = c1.slice(0, -4) + (c1.slice(-4) === 'AAAA' ? 'BBBB' : 'AAAA')
let threw = false; try { cry.decryptText(bad) } catch { threw = true }
check('AES-256-GCM: a changed ciphertext is refused (auth tag)', threw)
check('Plain values pass through decrypt (old rows still read)', cry.decryptText('plain') === 'plain')

// ── Admin: seeded with Argon2id ──
const admin = await call('POST', '/auth/login', null, { identifier: 'ADMIN', password: 'Admin@123' })
const A = admin.data?.accessToken
check('Admin logs in', !!A, J(admin))
const adminRow = await raw.user.findUnique({ where: { userCode: 'ADMIN' } })
check('Seeded password is Argon2id', adminRow.password.startsWith('$argon2id$v=19$m=47104,t=1,p=1$'), adminRow.password.slice(0, 30))

// ── Refresh tokens kept as SHA-256 digests ──
const rt = admin.data?.refreshToken
const stored = await raw.refreshToken.findFirst({ where: { token: crypto.createHash('sha256').update(rt).digest('hex') } })
check('Refresh token stored as its SHA-256 digest only', !!stored && !(await raw.refreshToken.findFirst({ where: { token: rt } })))
const ref = await call('POST', '/auth/refresh', null, { refreshToken: rt })
check('Refresh still works', !!ref.data?.accessToken, J(ref))

// ── User created through the API: personal fields encrypted, search still works ──
const code = `SEC${RUN}`
const made = await call('POST', '/users', A, {
  role: 'AGENT', userCode: code, password: 'Secret@123', firstName: 'Zubair', lastName: `Qasim${RUN}`, displayName: 'Zubair',
  email: `sec${RUN.toLowerCase()}@example.com`, phone: '03001234567', cnic: '35202-1234567-1', address: 'House 5, Street 9', dateOfJoining: '2026-12-01',
})
check('User created', made.status < 300, J(made))
const u = await raw.user.findUnique({ where: { userCode: code } })
check('User names, phone, CNIC, address stored encrypted', ['firstName', 'lastName', 'displayName', 'phone', 'cnic', 'address'].every(f => enc(u?.[f])), J(u && { f: u.firstName, p: u.phone }))
check('User search tokens stored (no plain text in them)', u?.searchIdx?.length >= 4 && !u.searchIdx.some(t => /zubair|0300/i.test(t)), J(u?.searchIdx))
const found = rows((await call('GET', `/users?search=${encodeURIComponent('zuba')}`, A)).data)
check('User search by part of a name works', found.some(x => x.userCode === code && x.firstName === 'Zubair'), J(found.map(x => x.userCode)))
const byPhone = rows((await call('GET', '/users?search=0300123', A)).data)
check('User search by part of a phone works', byPhone.some(x => x.userCode === code))

// ── Customer: encrypted, found by whole name word and by full phone ──
const cust = await db.customer.create({ data: { firstName: 'Margaret', lastName: `Holloway${RUN}`, phone: '(415) 555-0199', address: '12 Pine St', agentId: u.id } })
const cr = await raw.customer.findUnique({ where: { id: cust.id } })
check('Customer name, phone, address stored encrypted', ['firstName', 'lastName', 'phone', 'address'].every(f => enc(cr[f])), J(cr))
check('App sees the customer decrypted', cust.firstName === 'Margaret' && cust.phone === '(415) 555-0199')
const cs = (q, id = cust.id) => call('GET', `/customers?search=${encodeURIComponent(q)}`, A).then(r => rows(r.data).some(x => x.id === id))
check('Customer search by a name word', await cs('margaret'))
check('Customer search by first and last name', await cs(`Margaret Holloway${RUN}`))
check('Customer search by full phone (any format, leading 1 ignored)', await cs('1-415-555-0199'))
check('Customer search does not match a different name', !(await cs('Margarita')))
const rep = await call('GET', `/reports?search=${encodeURIComponent(`holloway${RUN}`)}`, A)
check('Reports search by name word', rows(rep.data).some(x => x.id === cust.id), J(rep).slice(0, 200))
await db.customer.update({ where: { id: cust.id }, data: { lastName: `Brennan${RUN}` } })
check('Search tokens follow a name change', (await cs(`brennan${RUN}`)) && !(await cs(`holloway${RUN}`)) && (await cs('margaret')))

// ── Chat message ──
const conv = await raw.conversation.create({ data: { createdById: u.id } })
const msg = await db.message.create({ data: { conversationId: conv.id, senderId: u.id, content: 'salary slip attached' } })
check('Chat message stored encrypted', enc((await raw.message.findUnique({ where: { id: msg.id } })).content) && msg.content === 'salary slip attached')
const nested = await db.conversation.findUnique({ where: { id: conv.id }, include: { messages: { include: { sender: true } } } })
check('Nested reads come back decrypted', nested.messages[0].content === 'salary slip attached' && nested.messages[0].sender.firstName === 'Zubair')

// ── Legacy bcrypt hash: upgraded on login ──
const legacy = `LEG${RUN}`
await raw.user.create({ data: { userCode: legacy, role: 'AGENT', firstName: 'Old', lastName: 'Hash', displayName: 'Old', password: await bcrypt.hash('Legacy@123', 10) } })
const ll = await call('POST', '/auth/login', null, { identifier: legacy, password: 'Legacy@123' })
check('Old bcrypt password still logs in', !!ll.data?.accessToken, J(ll))
check('…and is replaced by Argon2id', (await raw.user.findUnique({ where: { userCode: legacy } })).password.startsWith('$argon2id$'))

// ── Login limits ──
const lockIp = ip()
let last
for (let i = 0; i < 10; i++) last = await call('POST', '/auth/login', null, { identifier: legacy, password: 'wrong-pass' }, { 'x-real-ip': lockIp })
check('10 wrong passwords: 401 each', last.status === 401, J(last))
const locked = await call('POST', '/auth/login', null, { identifier: legacy, password: 'Legacy@123' }, { 'x-real-ip': ip() })
check('Account then locked for 15 minutes, even with the right password (429)', locked.status === 429 && /15 minutes/.test(locked.message ?? ''), J(locked))
const lr = await raw.user.findUnique({ where: { userCode: legacy } })
check('Lock stored on the account', lr.lockedUntil > new Date(Date.now() + 14 * 60_000))
const ipBad = ip()
for (let i = 0; i < 100; i++) await call('POST', '/auth/login', null, { identifier: `NOBODY${i}`, password: 'x' }, { 'x-real-ip': ipBad })
const ipBlocked = await call('POST', '/auth/login', null, { identifier: 'ADMIN', password: 'Admin@123' }, { 'x-real-ip': ipBad })
check('100 failures from one IP: that IP is blocked (429)', ipBlocked.status === 429, J(ipBlocked))
check('Other IPs still log in', !!(await call('POST', '/auth/login', null, { identifier: 'ADMIN', password: 'Admin@123' }, { 'x-real-ip': ip() })).data?.accessToken)
const t0 = Date.now(); await call('POST', '/auth/login', null, { identifier: 'NOBODY-X', password: 'x' }, { 'x-real-ip': ip() }); const tUnknown = Date.now() - t0
const t1 = Date.now(); await call('POST', '/auth/login', null, { identifier: 'ADMIN', password: 'wrong' }, { 'x-real-ip': ip() }); const tWrong = Date.now() - t1
check('Unknown user takes about as long as a wrong password', tUnknown > tWrong / 3, `${tUnknown}ms vs ${tWrong}ms`)
await raw.user.update({ where: { userCode: 'ADMIN' }, data: { failedLogins: 0 } })

// ── Uploaded files: encrypted on disk, served decrypted ──
const body = crypto.randomBytes(5000)
const fd = new FormData(); fd.append('folder', 'chat'); fd.append('file', new Blob([body], { type: 'application/pdf' }), 'slip.pdf')
const up = await fetch(BASE + '/files/upload', { method: 'POST', headers: { Authorization: `Bearer ${A}` }, body: fd }).then(r => r.json())
const key = up.data?.key
const disk = key && fs.readFileSync(path.join(process.env.UPLOAD_DIR, key))
check('Upload stored encrypted (MVENC1 header, no plain bytes)', !!disk && cry.isEncryptedFile(disk) && !disk.includes(body.subarray(0, 64)), J(up))
const got = Buffer.from(await (await fetch(`${BASE}/files/open?key=${encodeURIComponent(key)}&t=${A}`)).arrayBuffer())
check('File served decrypted', got.equals(body))
const part = await fetch(`${BASE}/files/open?key=${encodeURIComponent(key)}&t=${A}`, { headers: { Range: 'bytes=100-199' } })
check('Range request (audio/video seeking) works', part.status === 206 && Buffer.from(await part.arrayBuffer()).equals(body.subarray(100, 200)), String(part.status))
check('Range past the end gives 416', (await fetch(`${BASE}/files/open?key=${encodeURIComponent(key)}&t=${A}`, { headers: { Range: 'bytes=9000-9100' } })).status === 416)

// ── AI keys ──
await call('PUT', '/inbox/settings', A, { geminiKey: 'test-gemini-key-wxyz' })
const gk = await raw.appSetting.findUnique({ where: { key: 'gemini.key' } })
check('Gemini key stored encrypted', enc(gk?.value), gk?.value?.slice(0, 12))
check('Settings still show the masked key', (await call('GET', '/inbox/settings', A)).data?.geminiKey === '••••wxyz')
await call('PUT', '/inbox/settings', A, { geminiKey: '' })

// ── One-time script for data stored before encryption ──
const oldCust = await raw.customer.create({ data: { firstName: 'Dolores', lastName: `Ventura${RUN}`, phone: '212-555-0144', agentId: u.id } })
const oldTok = crypto.randomBytes(32).toString('base64url')
await raw.refreshToken.create({ data: { token: oldTok, userId: u.id, expiresAt: new Date(Date.now() + 86_400_000) } })
const oldFile = path.join(process.env.UPLOAD_DIR, 'misc', `old-${RUN}.txt`)
fs.mkdirSync(path.dirname(oldFile), { recursive: true }); fs.writeFileSync(oldFile, 'plain old upload')
const run1 = node(['dist/scripts/encrypt-existing.js'])
check('encrypt-existing runs', run1.status === 0, run1.stderr.slice(0, 300))
const oc = await raw.customer.findUnique({ where: { id: oldCust.id } })
check('…encrypts old plain rows', enc(oc.firstName) && enc(oc.phone))
check('…and indexes them for search', await cs(`ventura${RUN}`, oldCust.id) && await cs('2125550144', oldCust.id))
check('…hashes old refresh tokens (session keeps working)', !!(await call('POST', '/auth/refresh', null, { refreshToken: oldTok })).data?.accessToken)
check('…encrypts old files', cry.isEncryptedFile(fs.readFileSync(oldFile)) && cry.readDecryptedFile(oldFile).toString() === 'plain old upload')
const run2 = node(['dist/scripts/encrypt-existing.js'])
const oc2 = await raw.customer.findUnique({ where: { id: oldCust.id } })
check('Second run changes nothing', run2.status === 0 && oc2.firstName === oc.firstName && /Customer: 0 of/.test(run2.stdout) && /Files: 0 of/.test(run2.stdout), run2.stdout)

// ── Backup file tool ──
const tmp = path.join(process.env.UPLOAD_DIR, `bk-${RUN}`)
fs.writeFileSync(tmp, crypto.randomBytes(20000))
const e = node(['dist/scripts/crypt-file.js', 'encrypt', tmp, tmp + '.enc']), d = node(['dist/scripts/crypt-file.js', 'decrypt', tmp + '.enc', tmp + '.out'])
check('Backup encrypt and decrypt round trip', e.status === 0 && d.status === 0 && fs.readFileSync(tmp).equals(fs.readFileSync(tmp + '.out')), e.stderr + d.stderr)
const s = spawnSync(process.execPath, ['dist/scripts/crypt-file.js', 'encrypt', '-', tmp + '.s.enc'], { input: 'piped dump', env: process.env, encoding: 'utf8' })
check('Backup from a pipe (never on disk unencrypted)', s.status === 0 && cry.readDecryptedFile(tmp + '.s.enc').toString() === 'piped dump', s.stderr)
for (const f of [tmp, tmp + '.enc', tmp + '.out', tmp + '.s.enc']) fs.rmSync(f, { force: true })

// ── No key, no start ──
const noKey = node(['dist/main.js'], { MASTER_KEY_FILE: path.join(process.env.UPLOAD_DIR, 'missing.key'), MASTER_KEY: '', PORT: '4199' })
check('API refuses to start without the master key', noKey.status !== 0 && !noKey.error, (noKey.error?.message ?? '') + noKey.stderr.slice(-200))
const shortKey = node(['-e', 'require("./dist/common/crypto/crypto.js").assertEncryptionKey()'], { MASTER_KEY: Buffer.alloc(16).toString('base64') })
check('A key that is not 256 bits is refused', shortKey.status !== 0)

console.log(`\nTOTAL ${pass}/${pass + fail} passed`)
await raw.$disconnect(); await db.$disconnect()
process.exit(fail ? 1 : 0)
