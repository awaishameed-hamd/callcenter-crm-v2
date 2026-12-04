/**
 * One-time (and safe to run again): encrypts what was stored before encryption at rest.
 *   - personal fields, chat messages, WhatsApp texts (AES-256-GCM) and their search tokens
 *   - the AI keys in app_settings
 *   - refresh tokens and reset tickets (to SHA-256 digests, so open sessions keep working)
 *   - uploaded files
 * Rows are written with plain SQL so their "updated" time does not change. Values already encrypted
 * are skipped, so a second run only does what is left.
 *
 * Usage (from apps/api, after a database backup): node dist/scripts/encrypt-existing.js
 */
import * as fs from 'fs'
import * as path from 'path'
import { Prisma, PrismaClient } from '@prisma/client'
import { assertEncryptionKey, encryptText, decryptText, isEncrypted, isEncryptedFile, writeEncryptedFile } from '../common/crypto/crypto'
import { ENCRYPTED_FIELDS, INDEXED, SECRET_SETTINGS, tokensFor } from '../common/crypto/prisma-encryption'
import { tokenDigest } from '../common/crypto/password'

if (fs.existsSync('.env')) process.loadEnvFile('.env')
assertEncryptionKey()
const db = new PrismaClient()   // no middleware: this script handles the raw values itself
const BATCH = 500

const meta = (model: string) => Prisma.dmmf.datamodel.models.find(m => m.name === model)!
const col = (model: string, field: string) => meta(model).fields.find(f => f.name === field)?.dbName ?? field

async function encryptModel(model: string) {
  const table = meta(model).dbName ?? model
  const fields = ENCRYPTED_FIELDS[model]
  const indexed = !!INDEXED[model]
  const delegate = (db as any)[model.charAt(0).toLowerCase() + model.slice(1)]
  let cursor: string | undefined
  let changed = 0, seen = 0
  for (;;) {
    const rows: any[] = await delegate.findMany({
      take: BATCH, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}), orderBy: { id: 'asc' },
      select: { id: true, ...Object.fromEntries(fields.map(f => [f, true])), ...(indexed ? { searchIdx: true } : {}) },
    })
    if (!rows.length) break
    for (const r of rows) {
      seen++
      const sets: string[] = [], values: unknown[] = []
      for (const f of fields) {
        const v = r[f]
        if (typeof v === 'string' && v !== '' && !isEncrypted(v)) { values.push(encryptText(v)); sets.push(`"${col(model, f)}" = $${values.length}`) }
      }
      if (indexed) {
        const plain = Object.fromEntries(fields.map(f => [f, typeof r[f] === 'string' ? decryptText(r[f]) : r[f]]))
        const tokens = tokensFor(model, plain)
        const same = tokens.length === (r.searchIdx ?? []).length && tokens.every((t: string) => r.searchIdx.includes(t))
        if (!same) { values.push(tokens); sets.push(`"searchIdx" = $${values.length}::text[]`) }
      }
      if (!sets.length) continue
      values.push(r.id)
      await db.$executeRawUnsafe(`UPDATE "${table}" SET ${sets.join(', ')} WHERE "id" = $${values.length}`, ...values)
      changed++
    }
    cursor = rows[rows.length - 1].id
  }
  console.log(`${model}: ${changed} of ${seen} rows encrypted or re-indexed`)
}

async function secrets() {
  let n = 0
  for (const s of await db.appSetting.findMany({ where: { key: { in: SECRET_SETTINGS } } })) {
    if (s.value && !isEncrypted(s.value)) { await db.$executeRaw`UPDATE "app_settings" SET "value" = ${encryptText(s.value)} WHERE "key" = ${s.key}`; n++ }
  }
  console.log(`AI keys: ${n} encrypted`)
}

const isDigest = (t: string) => /^[0-9a-f]{64}$/.test(t)

async function tokens() {
  let n = 0
  for (const t of await db.refreshToken.findMany({ select: { id: true, token: true } })) {
    if (!isDigest(t.token)) { await db.$executeRaw`UPDATE "refresh_tokens" SET "token" = ${tokenDigest(t.token)} WHERE "id" = ${t.id}`; n++ }
  }
  let r = 0
  for (const u of await db.user.findMany({ where: { resetToken: { not: null } }, select: { id: true, resetToken: true } })) {
    if (!isDigest(u.resetToken!)) { await db.$executeRaw`UPDATE "users" SET "resetToken" = ${tokenDigest(u.resetToken!)} WHERE "id" = ${u.id}`; r++ }
  }
  console.log(`Tokens: ${n} refresh tokens and ${r} reset tickets hashed`)
}

function files() {
  const root = path.resolve(process.env.UPLOAD_DIR ?? 'uploads')
  let n = 0, seen = 0
  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile() && !e.name.endsWith('.tmp')) {
        seen++
        const data = fs.readFileSync(p)
        if (!isEncryptedFile(data)) { writeEncryptedFile(p, data); n++ }
      }
    }
  }
  walk(root)
  console.log(`Files: ${n} of ${seen} encrypted (${root})`)
}

async function main() {
  for (const model of Object.keys(ENCRYPTED_FIELDS)) await encryptModel(model)
  await secrets()
  await tokens()
  files()
}

main().then(() => db.$disconnect()).catch(async e => { console.error(e); await db.$disconnect(); process.exit(1) })
