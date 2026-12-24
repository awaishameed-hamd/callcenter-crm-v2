import { Prisma, PrismaClient } from '@prisma/client'
import { encryptText, decryptText, isEncrypted, searchTokens } from './crypto'

/**
 * Field encryption for every Prisma query (the API, the WhatsApp worker and scripts all use it):
 * listed fields are encrypted on write and every "enc:" value is decrypted on read, nested includes
 * and raw queries too. Records that keep a search index (searchIdx) get their tokens rebuilt whenever
 * a name, phone or CNIC is written.
 *
 * The database cannot search, sort or total these fields: searches go through searchIdx
 * (crypto.searchFilter) and sorting by name happens after reading.
 */

export const ENCRYPTED_FIELDS: Record<string, readonly string[]> = {
  User: ['displayName', 'firstName', 'midName', 'lastName', 'fatherName', 'phone', 'cnic', 'address', 'permanentAddress', 'currentAddress', 'bank', 'accountTitle', 'bankAccountNo', 'ibanNo', 'totpSecret'],
  Customer: ['firstName', 'midName', 'lastName', 'phone', 'address', 'recordingLink'],
  Candidate: ['fullName', 'fatherName', 'phone', 'altPhone', 'cnic', 'address'],
  AccountingParty: ['phone', 'address', 'cnic'],
  Message: ['content'],
  InboxItem: ['text'],
  FbrInvoice: ['request'],
}

/** Which fields feed each model's searchIdx. */
export const INDEXED: Record<string, { names: string[]; phones: string[]; cnic?: string }> = {
  User: { names: ['displayName', 'firstName', 'midName', 'lastName'], phones: ['phone'], cnic: 'cnic' },
  Customer: { names: ['firstName', 'midName', 'lastName'], phones: ['phone'] },
  Candidate: { names: ['fullName'], phones: ['phone', 'altPhone'], cnic: 'cnic' },
}

/** app_settings rows whose value is a secret. */
export const SECRET_SETTINGS = ['gemini.key', 'groq.key', 'fbr.token.sandbox', 'fbr.token.production']

const indexFields = (model: string) => { const i = INDEXED[model]; return i ? [...i.names, ...i.phones, ...(i.cnic ? [i.cnic] : [])] : [] }

/** The tokens for a (plain) record. */
export function tokensFor(model: string, row: Record<string, any>) {
  const i = INDEXED[model]
  return searchTokens({ names: i.names.map(f => row[f]), phones: i.phones.map(f => row[f]), cnic: i.cnic ? row[i.cnic] : null })
}

/** A value as written: plain string, or Prisma's { set: x }. */
const plainOf = (v: any) => (v && typeof v === 'object' && 'set' in v ? v.set : v)

function encryptData(model: string, data: Record<string, any>) {
  const out = { ...data }
  for (const f of ENCRYPTED_FIELDS[model] ?? []) {
    const v = plainOf(out[f])
    if (typeof v === 'string') out[f] = encryptText(v)
  }
  return out
}

const touchesIndex = (model: string, data: Record<string, any>) => indexFields(model).some(f => data[f] !== undefined)

/** Decrypts every "enc:" string in a result, however deep. */
export function decryptDeep<T>(v: T): T {
  if (isEncrypted(v)) return decryptText(v) as T
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = decryptDeep(v[i]); return v }
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    for (const k of Object.keys(v)) (v as any)[k] = decryptDeep((v as any)[k])
  }
  return v
}

export function applyEncryption(client: PrismaClient) {
  const delegate = (model: string) => (client as any)[model.charAt(0).toLowerCase() + model.slice(1)]

  /** Data for one row, with searchIdx rebuilt from the new values over the current ones. */
  async function prepare(model: string, data: Record<string, any>, where?: Record<string, any>) {
    if (INDEXED[model] && touchesIndex(model, data)) {
      const current = where ? await delegate(model).findUnique({ where, select: Object.fromEntries(indexFields(model).map(f => [f, true])) }) : null
      const merged = { ...(current ?? {}), ...Object.fromEntries(indexFields(model).filter(f => data[f] !== undefined).map(f => [f, plainOf(data[f])])) }
      data = { ...data, searchIdx: tokensFor(model, merged) }
    }
    return encryptData(model, data)
  }

  client.$use(async (params: Prisma.MiddlewareParams, next) => {
    const { model, action, args } = params
    if (model && args) {
      if (ENCRYPTED_FIELDS[model]) {
        if (action === 'create') args.data = await prepare(model, args.data)
        else if (action === 'update') args.data = await prepare(model, args.data, args.where)
        else if (action === 'upsert') {
          args.create = await prepare(model, args.create)
          args.update = await prepare(model, args.update, args.where)
        } else if (action === 'createMany' || action === 'createManyAndReturn') {
          args.data = await Promise.all((Array.isArray(args.data) ? args.data : [args.data]).map((d: any) => prepare(model, d)))
        } else if (action === 'updateMany') {
          // Many rows at once cannot keep each one's search tokens right
          if (INDEXED[model] && touchesIndex(model, args.data)) throw new Error(`${model}: names, phones and CNIC must be changed one record at a time (update, not updateMany).`)
          args.data = encryptData(model, args.data)
        }
      } else if (model === 'AppSetting') {
        const key = args.where?.key ?? args.data?.key ?? args.create?.key
        if (SECRET_SETTINGS.includes(key)) {
          const enc = (d: any) => (d && typeof plainOf(d.value) === 'string' ? { ...d, value: encryptText(plainOf(d.value)) } : d)
          if (args.data) args.data = enc(args.data)
          if (args.create) args.create = enc(args.create)
          if (args.update) args.update = enc(args.update)
        }
      }
    }
    return decryptDeep(await next(params))
  })
  return client
}

/** Names are encrypted, so the database cannot sort by them: sort after reading. */
export const byDisplayName = (a: { displayName: string }, b: { displayName: string }) => a.displayName.localeCompare(b.displayName)
