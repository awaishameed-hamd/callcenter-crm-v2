import * as crypto from 'crypto'
import * as fs from 'fs'

/**
 * Encryption at rest (user, 2026-12-04: NIST standards).
 *
 * - Fields and files: AES-256-GCM (NIST SP 800-38D), a fresh random 96-bit nonce per value, 128-bit tag.
 * - Search: keyed HMAC-SHA-256 "blind index" tokens, so exact name, phone and CNIC search still work.
 * - Keys (NIST SP 800-57): one 256-bit master key kept outside the database and the code (a root-only
 *   file, MASTER_KEY_FILE, default /etc/metavoice/master.key, or MASTER_KEY as base64). The AES key and
 *   the HMAC key are derived from it with HKDF-SHA-256 (NIST SP 800-56C), one key per purpose.
 *   Each value carries its key id (k1), so the key can be rotated later.
 *
 * Without the master key the app refuses to start: nothing may be written in plain text by mistake.
 * If the master key is lost, the encrypted data cannot be recovered by anyone.
 */

const KEY_ID = 'k1'
const PREFIX = `enc:${KEY_ID}:`
/** Encrypted files start with these bytes; older files without them are read as they are. */
export const FILE_MAGIC = Buffer.from('MVENC1\0')
const NONCE = 12
const TAG = 16

let keys: { enc: Buffer; idx: Buffer } | null = null

function loadKeys() {
  if (keys) return keys
  const file = process.env.MASTER_KEY_FILE || '/etc/metavoice/master.key'
  const raw = process.env.MASTER_KEY || (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '')
  const master = Buffer.from(raw.trim(), 'base64')
  if (master.length !== 32) {
    throw new Error(`Encryption master key missing or not 256 bits (set MASTER_KEY_FILE, now ${file}). The app does not start without it.`)
  }
  const derive = (info: string) => Buffer.from(crypto.hkdfSync('sha256', master, Buffer.alloc(0), info, 32))
  keys = { enc: derive('metavoice/aes-256-gcm/v1'), idx: derive('metavoice/hmac-sha256/blind-index/v1') }
  return keys
}

/** Fails fast at startup when the key is missing. */
export function assertEncryptionKey() { loadKeys() }

export const isEncrypted = (v: unknown): v is string => typeof v === 'string' && v.startsWith(PREFIX)

/** Decrypts an "enc:k1:" value, or null when it is not a genuine one (bad base64, wrong tag, poison typed by a user). */
function tryDecrypt(value: string): string | null {
  try {
    const buf = Buffer.from(value.slice(PREFIX.length), 'base64')
    const d = crypto.createDecipheriv('aes-256-gcm', loadKeys().enc, buf.subarray(0, NONCE))
    d.setAuthTag(buf.subarray(buf.length - TAG))
    return Buffer.concat([d.update(buf.subarray(NONCE, buf.length - TAG)), d.final()]).toString('utf8')
  } catch { return null }
}

/** "enc:k1:" + base64(nonce | ciphertext | tag). Empty and null values stay as they are. */
export function encryptText(plain: string): string {
  if (plain === '') return plain
  // Keep a value only when it is really one of ours; text a user typed that merely starts with the
  // prefix (e.g. "enc:k1:AAAA") is encrypted like any other, so it can never poison a decrypt later.
  if (isEncrypted(plain) && tryDecrypt(plain) !== null) return plain
  const nonce = crypto.randomBytes(NONCE)
  const c = crypto.createCipheriv('aes-256-gcm', loadKeys().enc, nonce)
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return PREFIX + Buffer.concat([nonce, body, c.getAuthTag()]).toString('base64')
}

/** Plain values (rows written before encryption) come back unchanged. A value that does not decrypt
 * is returned as it is rather than thrown, so one bad field never breaks a whole list. */
export function decryptText(value: string): string {
  if (!isEncrypted(value)) return value
  return tryDecrypt(value) ?? value
}

export const isEncryptedFile = (buf: Buffer) => buf.length >= FILE_MAGIC.length && buf.subarray(0, FILE_MAGIC.length).equals(FILE_MAGIC)

/** File bytes: MAGIC | nonce | ciphertext | tag. */
export function encryptBuffer(plain: Buffer): Buffer {
  if (isEncryptedFile(plain)) return plain
  const nonce = crypto.randomBytes(NONCE)
  const c = crypto.createCipheriv('aes-256-gcm', loadKeys().enc, nonce)
  const body = Buffer.concat([c.update(plain), c.final()])
  return Buffer.concat([FILE_MAGIC, nonce, body, c.getAuthTag()])
}

export function decryptBuffer(buf: Buffer): Buffer {
  if (!isEncryptedFile(buf)) return buf
  const start = FILE_MAGIC.length
  const d = crypto.createDecipheriv('aes-256-gcm', loadKeys().enc, buf.subarray(start, start + NONCE))
  d.setAuthTag(buf.subarray(buf.length - TAG))
  return Buffer.concat([d.update(buf.subarray(start + NONCE, buf.length - TAG)), d.final()])
}

/** Writes a file encrypted (temp file + rename, so a crash never leaves half a file). */
export function writeEncryptedFile(file: string, data: Buffer) {
  const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`
  fs.writeFileSync(tmp, encryptBuffer(data), { mode: 0o600 })
  fs.renameSync(tmp, file)
}

export const readDecryptedFile = (file: string) => decryptBuffer(fs.readFileSync(file))

// ── Search tokens (blind index) ──────────────────────────────────────────────

const hmac = (s: string) => crypto.createHmac('sha256', loadKeys().idx).update(s).digest('base64url')

/** A phone as its digits, a leading US "1" dropped (the same rule as phoneDigits). */
const phoneKey = (p: string) => { const d = p.replace(/\D/g, ''); return d.length === 11 && d[0] === '1' ? d.slice(1) : d }

/** Words of a name, lower case, letters and digits only. */
export const nameWords = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean)

export const nameToken = (word: string) => `n:${hmac(`n:${word}`)}`
export const phoneToken = (phone: string) => { const d = phoneKey(phone); return d.length >= 7 ? `p:${hmac(`p:${d}`)}` : null }
export const cnicToken = (cnic: string) => { const d = cnic.replace(/\D/g, ''); return d.length >= 5 ? `c:${hmac(`c:${d}`)}` : null }

/** Tokens for a record: every name word, every phone, the CNIC. Stored in searchIdx. */
export function searchTokens(parts: { names?: (string | null | undefined)[]; phones?: (string | null | undefined)[]; cnic?: string | null }) {
  const out = new Set<string>()
  for (const n of parts.names ?? []) for (const w of nameWords(n ?? '')) out.add(nameToken(w))
  for (const p of parts.phones ?? []) { const t = p ? phoneToken(p) : null; if (t) out.add(t) }
  const c = parts.cnic ? cnicToken(parts.cnic) : null
  if (c) out.add(c)
  return [...out]
}

/**
 * What a search box finds through the tokens: a phone (7+ digits), a CNIC (13 digits), or name
 * words (every word must match a whole word of the name). Null when the text gives nothing to look for.
 */
export function searchFilter(text: string): { has: string } | { hasEvery: string[] } | null {
  const t = text.trim()
  const digits = t.replace(/\D/g, '')
  if (digits.length >= 7 && /^[\d\s()+\-.]+$/.test(t)) {
    if (digits.length === 13) return { has: cnicToken(digits)! }
    const p = phoneToken(digits)
    return p ? { has: p } : null
  }
  const words = nameWords(t)
  return words.length ? { hasEvery: words.map(nameToken) } : null
}
