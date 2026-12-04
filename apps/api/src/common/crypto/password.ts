import { hash, verify } from '@node-rs/argon2'
import * as bcrypt from 'bcryptjs'
import * as crypto from 'crypto'

/**
 * Passwords and one-time codes: Argon2id (user, 2026-12-04) with OWASP's settings (46 MiB of memory,
 * 1 pass, 1 lane). Each hash gets its own random 16-byte salt, stored inside the hash string.
 * Hashes from before (bcrypt, "$2...") still verify and are replaced at the next successful login.
 */
const OPTS = { memoryCost: 47_104, timeCost: 1, parallelism: 1 }

export const hashSecret = (plain: string) => hash(plain, OPTS)

export async function verifySecret(plain: string, stored: string | null | undefined): Promise<{ ok: boolean; rehash: boolean }> {
  if (!stored) return { ok: false, rehash: false }
  if (stored.startsWith('$2')) return { ok: await bcrypt.compare(plain, stored), rehash: true }
  try { return { ok: await verify(stored, plain), rehash: false } } catch { return { ok: false, rehash: false } }
}

/** A hash to check against when the account does not exist, so a wrong user ID takes as long as a wrong password. */
let dummy: Promise<string> | null = null
export const burnTime = async (plain: string) => { dummy ??= hashSecret(crypto.randomBytes(16).toString('hex')); await verifySecret(plain, await dummy) }

/** Random tokens (256 bits from the OS generator). */
export const newToken = () => crypto.randomBytes(32).toString('base64url')

/** Refresh tokens and reset tickets are kept as SHA-256 digests: a copied table cannot be used to sign in. */
export const tokenDigest = (t: string) => crypto.createHash('sha256').update(t).digest('hex')
