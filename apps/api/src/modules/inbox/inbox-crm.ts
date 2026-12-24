import { PrismaClient } from '@prisma/client'
import * as fs from 'fs'
import * as path from 'path'
import { callAi, AiKeys, RetryLater } from './inbox-core'
import { decryptDeep } from '../../common/crypto/prisma-encryption'
import { cleanCode } from '../../common/utils/staff-code'

// "Meta <any question>" (user, 2026-12-11): any question about the CRM, not only the fixed list in
// inbox-ask.ts. The free AI (Gemini, Groq as the backup) writes one SELECT over the tables below; it
// runs read-only and is checked against the database's own plan, so only these tables are read and
// never their private columns; then the AI words the answer from the rows. Nothing is made up.

/** The tables a question may read, each with the columns that are never read (personal or secret). */
const TABLES: Record<string, string[]> = {
  users: ['email', 'phone', 'password', 'fatherName', 'dateOfBirth', 'address', 'cnic', 'permanentAddress', 'currentAddress', 'bank', 'accountTitle', 'bankAccountNo', 'ibanNo',
    'basicSalary', 'punctualityAllowance', 'travellingAllowance', 'otherAllowance', 'extraFields', 'resetOtpHash', 'resetOtpExp', 'resetOtpTries', 'failedLogins', 'lockedUntil',
    'searchIdx', 'resetToken', 'resetTokenExp', 'avatar', 'totpSecret', 'recoveryCodes', 'totpLastStep'],
  customers: ['firstName', 'midName', 'lastName', 'dateOfBirth', 'phone', 'address', 'postalCode', 'extraFields', 'searchIdx'],
  candidates: ['fullName', 'fatherName', 'email', 'phone', 'altPhone', 'cnic', 'dateOfBirth', 'address', 'currentSalary', 'expectedSalary', 'cvKey', 'searchIdx'],
  accounting_parties: ['email', 'phone', 'address', 'cnic', 'taxNumber', 'salesTaxNo', 'exemptNo'],
  payments: ['proofUrl'],
  inbox_items: ['fileKey', 'fileHash'],
  ...Object.fromEntries(['attendances', 'attendance_openings', 'working_days', 'leave_applications', 'verticals', 'dids', 'companies', 'clients', 'invoices',
    'payment_allocations', 'invoice_items', 'accounts', 'coa_classes', 'exchange_rates', 'vouchers', 'voucher_applications', 'voucher_lines', 'accounting_budgets',
    'locations', 'cost_centres', 'projects', 'interviews', 'inbox_lines',
    'payroll_items', 'payroll_entries',   // advances, bonuses, fines per employee and payroll month (user, 2026-12-15)
    'payroll_runs', 'payroll_lines', 'payroll_payments', 'payroll_payment_lines'].map(t => [t, []])),   // salary sheets and payments: any CRM question answered (user, 2026-12-17)
}
const MAX_ROWS = 50
// Functions that read files, settings or other tables by name, out of the plan's sight. Matched as
// whole identifiers anywhere (not only right before "("), so quoting them ("query_to_xml"(...)) or
// putting a comment before the bracket (query_to_xml/**/(...)) no longer slips past.
const BLOCKED = /\b(pg_[a-z0-9_]*|lo_[a-z0-9_]*|dblink[a-z0-9_]*|[a-z_]*to_xml[a-z_]*|xmltable|xmlforest|xmlelement|ts_stat|ts_rewrite|set_config|current_setting|copy)\b/i

/** The allowed tables from prisma/schema.prisma, with their comments, minus private and list fields. */
let schemaText = ''
function schema() {
  if (schemaText) return schemaText
  const src = fs.readFileSync(path.resolve('prisma/schema.prisma'), 'utf8')
  const out: string[] = []
  for (const [block, kind] of src.matchAll(/^(model|enum) \w+ \{[\s\S]*?^\}/gm)) {
    if (kind === 'enum') { out.push(block); continue }
    const table = /@@map\("(\w+)"\)/.exec(block)?.[1]
    if (!table || !TABLES[table]) continue
    out.push(block.split('\n').filter(l => {
      const [field, type] = l.trim().split(/\s+/)
      return !TABLES[table].includes(field) && !type?.endsWith('[]') && !l.includes('@@index')
    }).join('\n'))
  }
  return (schemaText = out.join('\n\n'))
}

/** Every node of the query plan must scan only allowed tables, and none of their private columns. */
function checkPlan(node: any) {
  if (!node) throw new Error('The query could not be checked.')
  const own = Object.entries(node).filter(([k]) => k !== 'Plans').flatMap(([, v]) => (Array.isArray(v) ? v : [v])).filter(v => typeof v === 'string').join('\n')
  if (/\w\.\*/.test(own)) throw new Error('Name the columns to read; whole rows cannot be read.')
  const table = node['Relation Name']
  if (table) {
    const hidden = TABLES[table]
    if (!hidden || node.Schema !== 'public') throw new Error(`The table ${table} cannot be read.`)
    const hit = hidden.find(c => new RegExp(`\\.(?:"${c}"|${c}\\b)`).test(own))
    if (hit) throw new Error(`The column ${table}.${hit} is private and cannot be read.`)
  }
  for (const p of node.Plans ?? []) checkPlan(p)
}

/** Runs one SELECT read-only, at most MAX_ROWS rows and 8 seconds, after checking its plan. */
export async function readOnly(db: PrismaClient, sql: string): Promise<any[]> {
  const q = sql.trim().replace(/;\s*$/, '')
  if (!/^(select|with)\b/i.test(q) || q.includes(';')) throw new Error('Write one SELECT statement only.')
  if (BLOCKED.test(q)) throw new Error('System functions cannot be used.')
  const wrapped = `SELECT * FROM (\n${q}\n) AS answer LIMIT ${MAX_ROWS}`   // the newline ends any -- comment
  return db.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
    await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '8s'`)
    const plan: any[] = await tx.$queryRawUnsafe(`EXPLAIN (VERBOSE, FORMAT JSON) ${wrapped}`)
    checkPlan(plan[0]?.['QUERY PLAN']?.[0]?.Plan)
    return decryptDeep(await tx.$queryRawUnsafe<any[]>(wrapped))   // staff names are stored encrypted
  }, { timeout: 20_000 })
}

const todayPk = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })

function sqlPrompt(staff: { userCode: string; displayName: string; role: string; isActive: boolean }[], question: string, payroll: boolean) {
  return [
    'You answer questions about MetaVoice, a call center in Pakistan, from its CRM database (PostgreSQL).',
    'Reply with JSON only: {"sql":"..."} to read the data the answer needs, or {"reply":"..."} in English when no data is needed or these tables cannot answer it (say so plainly).',
    payroll ? '- A person\'s salary for a payroll month (net pay, paid, balance left to pay, gross, deductions, days, advances and other items) is worked out live, as on the payroll screen, even for a month not submitted yet: for that reply {"payroll":{"month":"YYYY-MM","codes":["userCode"]}} instead of sql (codes [] = everyone). The month is the payroll month meant; salary paid now is usually for last month.' : '',
    'Rules for sql:',
    '- One PostgreSQL SELECT (WITH is allowed). Only the tables below. A table is named by its @@map name; its columns are the field names exactly, in double quotes ("createdAt", "companyId"). A field whose type is another model is a relation, not a column: join on its ...Id column.',
    '- Timestamps are stored in UTC; the business runs on Pakistan time. Today is (now() AT TIME ZONE \'Asia/Karachi\')::date; a timestamp\'s Pakistan day is ("createdAt" AT TIME ZONE \'UTC\' AT TIME ZONE \'Asia/Karachi\')::date. @db.Date fields are plain dates.',
    '- Names in users are stored encrypted, so a name never goes in WHERE or ORDER BY. When the question names a person, find them in the staff list below yourself (a first name alone, a short or misspelt name counts: "Jessica" is the Jessica in the list) and filter on their "userCode"; if several fit, query them all. Never ask the user for a userCode and never mention encryption (user, 2026-12-17). Select "displayName" to show names. Customer names, phone numbers and addresses cannot be read.',
    '- Apply every period the question names. Questions are often in Roman Urdu: aj or aaj = today, kal = yesterday (tomorrow when it asks about the future), parson = 2 days ago, is hafte = this week, is mahine = this month, pichle mahine = last month, abi tk = so far.',
    `- Select readable columns (names, numbers, dates), not ids. At most ${MAX_ROWS} rows; for "how many" or "total" questions use count() or sum().`,
    'Meaning:',
    '- A sale is a row in customers: "agentId" is the agent who made it, "createdAt" when it was submitted, "clientId" the client line; its status is in CustomerStatus (manager approves first, then the director gives the final approval).',
    '- A client is a row in companies (who pays); its lines are rows in clients (each with a DID and a rate). Billing (invoices, payments) is in USD: an invoice\'s open amount is "totalAmount" - "amountPaid" - "discountTotal"; DRAFT and CANCELLED invoices are not billed.',
    '- Payroll (PKR): payroll_runs is one month ("month" YYYY-MM, status draft, submitted or approved); payroll_lines is a person\'s row of a submitted month ("userId", "net" = net pay, "data" JSON with basic, gross, deductions, days and items); payroll_payments is salary paid out ("date", "amount", "method") and payroll_payment_lines who it paid ("userId", "amount"); left to pay = net less what was paid for that month. payroll_entries are advances, bonuses and fines per person and month, payroll_items names their column (Advance, Bonus...).',
    '- The accounting books are in PKR: vouchers and their voucher_lines ("debitPkr", "creditPkr", "accountId", "partyId"); only vouchers with status \'posted\' or \'reversed\' count. accounts is the chart of accounts, accounting_parties the vendors and customers in the books.',
    `Today is ${todayPk()} (Pakistan).`,
    `Staff, IDs may be written short (A14 and A014 are A00014, M003 is M0003) (userCode: name, role): ${staff.map(s => `${s.userCode}: ${s.displayName} (${s.role}${s.isActive ? '' : ', inactive'})`).join('; ')}`,
    `Question: ${JSON.stringify(question)}`,
    'Tables:',
    schema(),
  ].filter(Boolean).join('\n')
}

function replyPrompt(question: string, sql: string, rows: any[]) {
  let data = JSON.stringify(rows, (_, v) => (typeof v === 'bigint' ? Number(v) : v))
  if (data.length > 12_000) data = `${data.slice(0, 12_000)} ...(cut)`
  return [
    'You answer a question about MetaVoice\'s CRM in a WhatsApp chat. Reply with JSON only: {"reply":"..."}.',
    'Use only the query result below and never invent a number. Always reply in English, even when the question is in Urdu or Roman Urdu. Short and plain, WhatsApp style: *bold* is fine, no tables or markdown headings; a list is one line per item.',
    'Billing (invoices, payments) is in USD ($); the accounting books are in PKR (Rs). Write dates like 5 Dec 2026. Say which period the numbers cover, as the query filters it (all time when it has no date filter). If the result is empty, say that nothing was found; a count of 0 is an answer: say 0.',
    `Question: ${JSON.stringify(question)}`,
    `Query: ${sql}`,
    `Result (${rows.length}${rows.length === MAX_ROWS ? ', the first ' + MAX_ROWS : ''} rows): ${data}`,
  ].join('\n')
}

type Sheet = { label: string; lines: Record<string, any>[] }

/** A payroll month as the payroll screen works it out: one row per person, bank details left out. */
async function payrollRows(sheet: (month: string) => Promise<Sheet>, ask: any) {
  const prev = new Date(); prev.setDate(1); prev.setMonth(prev.getMonth() - 1)
  const month = /^\d{4}-\d{2}$/.test(String(ask?.month)) ? String(ask.month) : prev.toISOString().slice(0, 7)
  const codes = (Array.isArray(ask?.codes) ? ask.codes : []).map((c: unknown) => cleanCode(String(c)))
  const s = await sheet(month)
  const rows = s.lines.filter(l => !codes.length || codes.includes(String(l.userCode).toUpperCase())).slice(0, MAX_ROWS)
    .map(({ userId, bank, accountTitle, accountNo, iban, vouchers, ...l }) => ({ month: s.label, ...l, vouchers: (vouchers ?? []).map((v: any) => v.voucherNumber) }))
  return { rows, what: `Payroll sheet for ${s.label}${codes.length ? ` (${codes.join(', ')})` : ''}` }
}

/** Answers any question from the CRM: the AI writes the query (one more try if it fails), or asks for a payroll month, then words the answer. */
export async function askCrm(keys: AiKeys, db: PrismaClient, question: string, sheet?: (month: string) => Promise<Sheet>): Promise<string> {
  const staff = await db.user.findMany({ select: { userCode: true, displayName: true, role: true, isActive: true }, orderBy: { userCode: 'asc' } })
  const ask = sqlPrompt(staff, question, !!sheet)
  let note = '', sql = '', rows: any[] | null = null
  for (let attempt = 0; attempt < 2 && !rows; attempt++) {
    const out = await callAi(keys, ask + note)
    if (sheet && out?.payroll) {
      try { const p = await payrollRows(sheet, out.payroll); rows = p.rows; sql = p.what; break } catch (e: any) {
        note = `\n\nThat payroll month could not be read: ${String(e?.message ?? e).slice(0, 200)}. Try again.`; continue
      }
    }
    sql = typeof out?.sql === 'string' ? out.sql.trim() : ''
    // A reply that sends the user off to use a userCode: once more, told to look the name up itself
    if (!sql && attempt === 0 && /encrypt|user ?code/i.test(String(out?.reply ?? ''))) {
      note = '\n\nYou replied instead of querying. Look the person up in the staff list yourself and query by their userCode. Reply with {"sql":"..."}.'
      continue
    }
    if (!sql) return String(out?.reply ?? '').trim() || 'I could not answer that from the CRM.'
    try { rows = await readOnly(db, sql) } catch (e: any) {
      if (e instanceof RetryLater) throw e
      note = `\n\nYour last query failed: ${String(e?.meta?.message ?? e?.message ?? e).slice(0, 300)}\nLast query: ${sql}\nWrite a corrected one.`
    }
  }
  if (!rows) return 'I could not find that in the CRM. Try asking it another way.'
  const res = await callAi(keys, replyPrompt(question, sql, rows))
  return String(res?.reply ?? '').trim() || 'I could not answer that from the CRM.'
}
