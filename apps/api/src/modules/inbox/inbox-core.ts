import { Prisma, PrismaClient } from '@prisma/client'
import { fullName } from '@crm/shared'
import { ACTIONS_HELP, type AiAction } from './inbox-actions'

// WhatsApp Inbox core, shared by the WhatsApp worker (src/wa-worker.ts) and the API: which messages
// count, asking the AI to read a receipt or an instruction, and turning its answer into the entry
// proposed for review. Free only (user, 2026-12-03): Gemini's free tier (the lighter model takes over
// when the main one's free limit is used up), then Groq's free tier as a backup. Never anything paid.

type Db = PrismaClient | Prisma.TransactionClient

// Every free text model the key may use, each with its own free limit (user, 2026-12-11; each tested with
// JSON and a picture): the best first, then the Flash Lites (500 a day each), then Gemma (14,400 a day
// each, slower). Every free model that can do the job stays linked (user): Robotics-ER 2 reads pictures
// and writes the JSON too. Left out because they can't: Gemini 2.5 Flash Lite (closed to new keys),
// Antigravity (Interactions API only), the Transcribe models (no pictures, empty answers to text), and
// the speech, image, music, embedding and live models. The -latest aliases point at models already
// listed, and would spend the same limit twice.
export const GEMINI_MODELS = (process.env.GEMINI_MODELS ?? [
  'gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-3.6-flash', 'gemini-3-flash-preview',
  'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-robotics-er-2-preview',
  'gemma-4-31b-it', 'gemma-4-26b-a4b-it',
].join(',')).split(',').map(s => s.trim()).filter(Boolean)
/** A model whose limit ran out is skipped until this time, so later calls don't ask it again first. */
const resting = new Map<string, number>()
function rest(model: string, body: string) {
  const wait = /PerDay/i.test(body) ? 3_600_000 : (Number(/"retryDelay":\s*"(\d+)/.exec(body)?.[1]) || 60) * 1000
  resting.set(model, Date.now() + wait)
}
// A free model on Groq that reads pictures and text (Llama 4 Scout was withdrawn; Qwen tested 2026-12-11)
export const GROQ_MODEL = process.env.GROQ_MODEL ?? 'qwen/qwen3.8-27b'
// Groq's free speech to text, for voice notes: Turbo first, then the full model (its own limit). The other
// Groq models were left out (2026-12-11): GPT-OSS and Allam take no pictures, Orpheus speaks, Prompt Guard
// and Safeguard only filter.
export const GROQ_WHISPER = (process.env.GROQ_WHISPER ?? 'whisper-large-v3-turbo,whisper-large-v3').split(',').map(s => s.trim()).filter(Boolean)
export const MAX_FILE_BYTES = 15 * 1024 * 1024

/** The first word of a message (lowercased, punctuation and WhatsApp bold/italic marks off) and the rest. */
export function firstWord(text: string | null | undefined) {
  const t = text ?? ''
  const m = /^\s*[*_~]*([^\s,.:;!?*_~]+)[*_~]*[\s,.:;!?]*/.exec(t)
  return m ? { word: m[1].toLowerCase(), rest: t.slice(m[0].length).trim() } : { word: '', rest: t.trim() }
}

/** A payee name made comparable: "M. Ahsan (Pvt) Ltd." and "ahsan" both give "ahsan". */
export function payeeKey(name: string | null | undefined) {
  const words = (name ?? '').toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, ' ').split(' ')
    .filter(w => w.length > 1 && !['mr', 'ms', 'mrs', 'sir', 'sb', 'pvt', 'ltd', 'limited', 'co', 'the'].includes(w))
  return words.join(' ') || null
}

const MONTHS = /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/gi
/** What a caption says the money is for, comparable over time: "Internet bill Nov 2026, 5,000" and "internet bill December" are the same. */
export const purposeKey = (text: string | null | undefined) => payeeKey((text ?? '').replace(MONTHS, ' ').replace(/\d[\d,.]*k?/gi, ' '))

export class RetryLater extends Error {}

/**
 * The first word of a WhatsApp message says what it is (user, 2026-12-15): an entry to record, a question,
 * or a command to the CRM. Set in WhatsApp Settings; these are the defaults.
 */
export type Intent = 'entry' | 'question' | 'action'
export type Words = Record<Intent, string>
export const DEFAULT_WORDS: Words = { entry: 'Meta', question: 'Ask', action: 'Task' }
export const WORD_KEYS: Record<Intent, string> = { entry: 'inbox.word.entry', question: 'inbox.word.question', action: 'inbox.word.action' }
export async function loadWords(db: Db): Promise<Words> {
  const rows = await db.appSetting.findMany({ where: { key: { in: Object.values(WORD_KEYS) } } })
  const get = (i: Intent) => rows.find(r => r.key === WORD_KEYS[i])?.value?.trim() || DEFAULT_WORDS[i]
  return { entry: get('entry'), question: get('question'), action: get('action') }
}
/** Which of the words this is (the first word of a message, any case), or null. */
export const intentOf = (words: Words, word: string | null | undefined): Intent | null =>
  (Object.keys(words) as Intent[]).find(i => words[i].toLowerCase() === String(word ?? '').trim().toLowerCase()) ?? null

export type AiEntry = {
  kind?: 'transaction' | 'question' | 'action' | 'other'
  action?: AiAction | null   // a command to the CRM ("approve today's attendance"), from the linked WhatsApp only
  question?: import('./inbox-ask').Question
  isTransaction?: boolean
  direction?: 'payment' | 'receipt' | 'journal' | 'transfer'
  date?: string | null
  amount?: number | null
  currency?: string
  payee?: string | null
  reference?: string | null
  description?: string | null
  paymentAccountCode?: string | null
  lines?: { accountCode?: string; amount?: number; debit?: number; credit?: number; description?: string }[]
  confidence?: number
  ruleId?: string | null      // the rule the AI found fits (1st priority)
  similarTo?: string | null   // a past entry of the same kind (2nd priority): its accounts and split are copied
  people?: { code?: string; amount?: number }[]   // staff a salary, advance or other payroll entry is for: ticked on payroll when it is posted
  heard?: string          // a voice note: what was said
  saidWord?: string       // a voice note: which of the trigger words it starts with, '' for none
}

type Acc = { id: string; accountCode: string; accountName: string; accountType: string; level3: string }

export const isCashOrBank = (a: { level3: string }) => /cash|bank/i.test(a.level3)
/** The voucher a proposal becomes, by the Accounting module's own rule (cash account → C, bank → B). */
export function voucherTypeOf(direction: string | null | undefined, payAcc: { level3: string } | null | undefined) {
  if (direction === 'journal') return 'JV'
  if (direction === 'transfer') return 'TRF'
  if (!payAcc) return null
  if (!isCashOrBank(payAcc)) return 'JV'   // the other side is a person's or another account: a journal
  const cash = payAcc.level3.toLowerCase().includes('cash')
  return direction === 'receipt' ? (cash ? 'CRV' : 'BRV') : (cash ? 'CPV' : 'BPV')
}

/**
 * A journal with exactly one cash or bank line, alone on its side, is really a payment (cash or bank
 * credited) or a receipt (debited): CPV, BPV, CRV or BRV instead of JV. Returns that shape, or null.
 */
export function journalAsCash<L extends { accountId: string | null; debit: number; credit: number }>(lines: L[], isCB: (accountId: string) => boolean) {
  const cb = lines.filter(l => l.accountId && isCB(l.accountId))
  if (cb.length !== 1 || (cb[0].debit > 0) === (cb[0].credit > 0)) return null
  const c = cb[0], receipt = c.debit > 0
  const rest = lines.filter(l => l !== c)
  if (!rest.length || rest.some(l => (receipt ? !(l.credit > 0) || l.debit > 0 : !(l.debit > 0) || l.credit > 0))) return null
  return { direction: receipt ? 'receipt' as const : 'payment' as const, paymentAccountId: c.accountId!, lines: rest.map(l => ({ ...l, amount: receipt ? l.credit : l.debit })) }
}

const ymdIn = (d: Date, tz: string) => d.toLocaleDateString('en-CA', { timeZone: tz })

function prompt(accounts: Acc[], parties: string[], text: string | null, receivedAt: Date, hints: string[] = [], staff: string[] = [], words: Words = DEFAULT_WORDS, intent: Intent | null = null) {
  const said = intent === 'entry' ? 'a transaction to record (kind transaction)' : intent === 'question' ? 'a question (kind question)' : 'a command to the CRM (kind action)'
  return [
    'You read payment receipts and accounting instructions for MetaVoice, a call center in Pakistan. Books are in PKR.',
    'Reply with JSON only, this shape:',
    '{"kind":"transaction|question|action|other","isTransaction":true,"direction":"payment|receipt|journal|transfer","date":"YYYY-MM-DD","amount":0,"currency":"PKR|USD|GBP|EUR","payee":"","reference":"","description":"","paymentAccountCode":"","lines":[{"accountCode":"","amount":0,"debit":0,"credit":0,"description":""}],"confidence":0.0,"ruleId":null,"similarTo":null,"people":[],"question":null,"action":null,"heard":"","saidWord":""}',
    'Meaning:',
    `- A voice note (audio) is a spoken instruction or question, read exactly like typed text: heard = everything said, word for word, in the language and script spoken (Roman Urdu stays Roman Urdu); saidWord = the word the speaker starts with when it is one of these, written exactly as here: "${words.entry}" (an entry to record), "${words.question}" (a question), "${words.action}" (a command); words that sound like them count ("Meta" may sound like "Metta" or "Mehta"); "" when it starts with none. The instruction, question or command is what was said after that word. With no voice note: heard "", saidWord "".`,
    '- kind: "transaction" for something to record (a receipt, bill, payment or an instruction like "record salary expense"); "question" when the text ASKS anything (about the books, sales, clients, invoices, staff, attendance or anything else in the CRM); "action" when it tells the CRM to DO something that is not recording a transaction (for example "approve today\'s attendance"); "other" otherwise. A picture or PDF is a transaction; a voice note is whatever was said.',
    '- question (only when kind is question, else null): {"type":"...","target":"","targetKind":"account|party","from":"YYYY-MM-DD","to":"YYYY-MM-DD","limit":1,"text":"","amount":0,"metric":"expense|revenue"} where type is "other" for any question that is not exactly one of these:',
    '  balance (balance of an account or party, as of "to"), ledger (an account or party ledger from..to, sent as a PDF), entries (the last "limit" entries of an account or party; "last entry" = 1),',
    '  total (total of an account or party from..to), cash (cash and bank balances), pnl (profit and loss from..to), top (biggest expense, or revenue, accounts from..to, "limit" of them),',
    '  creditors (who we owe), debtors (who owes us), search (entries matching "text" and/or "amount"), trial_balance (as of "to"), pending (entries waiting in the inbox), client_outstanding (unpaid invoices of a call center client; "target" = client name, empty for all).',
    '  A question about a staff member\'s salary, advance, loan, bonus or fine (for example "how much advance has Talha had for November") is type "other": staff are not parties, their payroll is read elsewhere.',
    '  target is the EXACT account name from the accounts list, or the exact party name from the parties list, that the question means (for example "VoIP Expense" means the VoIP account in the list); creditors and vendors are parties. Leave unknown fields null. "January" = from its 1st to its last day, in the latest January not after today; "this month" = from the 1st of this month to today.',
    `- action (only when kind is action, else null): {"type":"","date":"YYYY-MM-DD","staff":[]} where type is one of: ${ACTIONS_HELP}; or "other" when none fits. date: the day meant ("today", "yesterday", "5 Dec"), null for today; staff: codes from the staff list, [] for everyone.`,
    '- isTransaction: false when it is not a payment, receipt or accounting instruction (also false for questions and actions).',
    '- direction: payment = money left the business; receipt = money came in; journal = no cash or bank moved (accruals such as salary payable, adjustments); transfer = money moved between the business\'s own bank and cash accounts in the list (bank to bank, bank to cash, cash deposited in the bank, a JazzCash or Easypaisa top-up from the bank), nothing paid to or received from anyone.',
    '- date: the date written on the receipt or PDF, or stated in the message ("yesterday", "5 Nov" count from the day the message was sent). For a month ("April salary") use that month\'s last day, in the latest such month not after the message date. If no date is written or stated, return null: the day the message was sent is used. Never guess one.',
    '- amount: the total. 100k = 100000, 2 million = 2000000, 1.5 lakh = 150000, 1 crore = 10000000.',
    '- payee: who was paid (payment) or who paid (receipt). reference: transaction or receipt number.',
    '- paymentAccountCode: for transfer, the bank or cash account the money left. For payment or receipt, the account (from the list) the money left (credit) or arrived in (debit). Usually cash or bank: bank transfers, JazzCash, Easypaisa, Payoneer, Wise and cheques are bank; cash slips and "from cash" are cash. When a person paid for the business from their own money (for example "Yasin paid Awais"), it is that person\'s account (payable or current account) from the list.',
    '- lines: transfer: the bank or cash account(s) the money went to, amounts adding up to the total, debit and credit 0. payment or receipt: the other side, amounts adding up to the total, debit and credit 0 (more than one line is a split). journal: balanced debit and credit lines, amount 0.',
    '- lines[].description: written for that line on its own, as a good accountant writes a ledger narration: what it is for, who it is for (the full staff or vendor name from the lists when known) and the month or period when known, for example "Salary for November 2026, Jessica Akhtar" or "Internet bill for December 2026, PTCL". Never a bare word such as "Salary payment" or "Payment". Do not copy description word for word, do not name the account the money came from, and in a split each line names only its own person or item.',
    '- Use only account codes from the list. If unsure, pick the closest and lower confidence (0 to 1).',
    '- people: when the money is paid to or for staff members (salary, salaries payable, advance, loan, bonus, fine), each one it is for from the staff list: {"code":"","amount":0}, amounts adding up to the total (split as the message says, else equally). Names may be short or misspelt ("Zulqer" is Zulqarnain). [] when it is not for staff or the person is not in the list.',
    '- Choosing the accounts for a transaction, in this order (user, 2026-12-15):',
    '  1. Rules: if a rule below fits what you read (its conditions match, even when worded a little differently), set ruleId to its id and use its accounts.',
    '  2. Else past entries: if a past entry below was for the same purpose, set similarTo to its id and use its accounts and its split. The caption or instruction decides the purpose: the same payee paid for something else is NOT alike (food money sent to someone who usually gets a salary is food, not salary). Only when there is no caption is the same payee enough.',
    '  3. Else choose the accounts yourself, as the best accountant would. ruleId and similarTo stay null when not used.',
    ...hints,
    intent ? `The sender marked this message as ${said}.` : '',
    `Today is ${ymdIn(new Date(), 'Asia/Karachi')}. The message was sent ${ymdIn(receivedAt, 'Asia/Karachi')}.`,
    `Caption or instruction: ${JSON.stringify(text ?? '')}`,
    parties.length ? `Known parties: ${parties.slice(0, 300).join('; ')}` : '',
    staff.length ? `Staff (code | name): ${staff.join('; ')}` : '',
    'Accounts (code | name | type | group):',
    ...accounts.map(a => `${a.accountCode} | ${a.accountName} | ${a.accountType} | ${a.level3}`),
  ].filter(Boolean).join('\n')
}

const parseJson = (out: string, who: string, list = false): any => {
  const s = out.replace(/^```(?:json)?\s*|\s*```$/g, '')
  for (const text of [s, s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)]) {   // the second: JSON with words around it
    try {
      const parsed = JSON.parse(text)
      return !Array.isArray(parsed) ? parsed : list ? { items: parsed } : parsed[0] ?? {}
    } catch { /* try the next */ }
  }
  throw new Error(`${who} did not return readable JSON.`)
}

export type AiKeys = { gemini?: string | null; groq?: string | null }

/** Asks the free AIs to read a receipt file and/or an instruction, as the proposal for review. */
export async function askAi(keys: AiKeys, file: { data: Buffer; mimeType: string } | null, text: string | null, receivedAt: Date, db: Db, intent: Intent | null = null): Promise<AiEntry> {
  const [accounts, parties, staff] = await Promise.all([
    db.account.findMany({ where: { isPosting: true, isActive: true }, select: { id: true, accountCode: true, accountName: true, accountType: true, level3: true }, orderBy: { accountCode: 'asc' } }),
    db.accountingParty.findMany({ where: { isActive: true }, select: { name: true }, orderBy: { name: 'asc' } }),
    db.user.findMany({ where: { isActive: true, role: { not: 'ADMIN' } }, select: { userCode: true, firstName: true, midName: true, lastName: true, displayName: true } }),
  ])
  // Full name, and the short name staff go by when it differs (the WhatsApp message often uses that one)
  const names = staff.map(u => { const f = fullName(u); return `${u.userCode} | ${f}${u.displayName && !f.toLowerCase().includes(u.displayName.toLowerCase()) ? ` (${u.displayName})` : ''}` })
  return callAi(keys, prompt(accounts, parties.map(p => p.name), text, receivedAt, await entryHints(db, accounts), names, await loadWords(db), intent), file)
}

/** The rules and recent past entries, as prompt lines: what the AI checks before choosing accounts itself. */
export async function entryHints(db: Db, accounts: { id: string; accountCode: string }[]) {
  const code = new Map(accounts.map(a => [a.id, a.accountCode]))
  const [rules, items] = await Promise.all([
    db.inboxRule.findMany({ where: { isActive: true }, orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }] }),
    db.inboxItem.findMany({
      where: { status: { in: ['posted', 'draft'] }, direction: { not: null } }, orderBy: { updatedAt: 'desc' }, take: 200,
      select: { id: true, direction: true, payee: true, payeeKey: true, text: true, memo: true, amount: true, paymentAccountId: true, lines: { orderBy: { sort: 'asc' }, select: { accountId: true, amount: true, debit: true, credit: true } } },
    }),
  ])
  const out = [rules.length ? 'Rules (id | when | then):' : 'Rules: none yet.']
  for (const r of rules) {
    const when = [r.direction && `type ${r.direction}`, r.payeeContains && `payee has ${JSON.stringify(r.payeeContains)}`, r.textContains && `text has ${JSON.stringify(r.textContains)}`,
      r.minAmount != null && `amount at least ${Number(r.minAmount)}`, r.maxAmount != null && `amount at most ${Number(r.maxAmount)}`].filter(Boolean).join(', ')
    const then = [r.accountId && code.get(r.accountId) && `account ${code.get(r.accountId)}`, r.paymentAccountId && code.get(r.paymentAccountId) && `paid from or into ${code.get(r.paymentAccountId)}`].filter(Boolean).join(', ')
    out.push(`${r.id} | ${when} | ${then || 'party and memo only'}`)
  }
  // The latest 40 different entries (the same payee with the same accounts is listed once)
  const seen = new Set<string>(), past: string[] = []
  for (const i of items) {
    const lines = i.lines.filter(l => l.accountId && code.has(l.accountId))
    const key = `${i.direction}|${i.payeeKey ?? i.memo ?? i.text}|${lines.map(l => l.accountId).join(',')}`
    if (!lines.length || seen.has(key) || past.length >= 40) continue
    seen.add(key)
    const split = lines.map(l => i.direction === 'journal' ? `${code.get(l.accountId!)} ${Number(l.debit) ? `Dr ${Number(l.debit)}` : `Cr ${Number(l.credit)}`}` : `${code.get(l.accountId!)} ${Number(l.amount)}`).join('; ')
    const from = i.paymentAccountId && code.get(i.paymentAccountId) ? ` | paid from or into ${code.get(i.paymentAccountId)}` : ''
    past.push(`${i.id} | ${i.direction} | ${JSON.stringify(i.payee ?? '')} | ${JSON.stringify([i.text, i.memo].filter(Boolean).join(' / ').slice(0, 120))} | ${Number(i.amount ?? 0)} | ${split}${from}`)
  }
  if (past.length) out.push('Past entries (id | type | payee | words | amount | accounts | paid from or into):', ...past)
  return out
}

/** Splits a total over lines in the same proportions as `parts`, to the paisa; the rounding goes on the biggest line. */
export function scaleSplit(parts: number[], total: number) {
  const sum = parts.reduce((t, v) => t + v, 0)
  if (!sum) return parts.map((_, i) => (i === 0 ? total : 0))
  const out = parts.map(v => r2((v * total) / sum))
  const big = out.indexOf(Math.max(...out))
  out[big] = r2(out[big] + total - out.reduce((t, v) => t + v, 0))
  return out
}

/**
 * One JSON answer from the free AIs, for every use (receipts, questions): Gemini's models in turn (when
 * one's free limit is used up, the next, which has its own), then Groq's free tier as a backup when a
 * Groq key is set (pictures, text and voice notes through Whisper; it cannot read PDFs). All used up:
 * RetryLater, asked again later. `list`: the answer is { items: [...] }, which some models send as the bare list.
 * `wait`: how long one model may take.
 */
export async function callAi(keys: AiKeys, ask: string, file: { data: Buffer; mimeType: string } | null = null, { list = false, wait = 45_000 } = {}): Promise<any> {
  let limited = false, refused = ''

  if (keys.gemini) {
    const parts: object[] = [{ text: ask }]
    if (file) parts.push({ inline_data: { mime_type: file.mimeType, data: file.data.toString('base64') } })
    for (const model of GEMINI_MODELS) {
      if ((resting.get(model) ?? 0) > Date.now()) { limited = true; continue }
      // A model that is slow (45 s) or unreachable: the next one is asked, and the slow one is skipped for 10 minutes,
      // so a question (three asks) is not held up by it each time (user, 2026-12-15)
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': keys.gemini },
        body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json', temperature: 0.1 } }),
        signal: AbortSignal.timeout(wait),
      }).catch(() => null)
      if (!res) { resting.set(model, Date.now() + 10 * 60_000); limited = true; continue }
      if (!res.ok) {
        const body = await res.text().catch(() => '')
        if (res.status === 403) throw new Error(`Gemini refused the key (403): ${body.slice(0, 200)}`)   // no model will take it
        if (res.status === 429) rest(model, body)   // this model's free limit: the next has its own
        // 400 or 404: this model can't take this request (a PDF, or it is gone); the next may
        if (res.status === 400 || res.status === 404) refused ||= `Gemini refused the request (${res.status}): ${body.slice(0, 200)}`
        else limited = true
        continue
      }
      const json: any = await res.json()
      // Gemma sends its reasoning as "thought" parts before the answer: only the answer is read
      return parseJson((json?.candidates?.[0]?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? '').join(''), 'Gemini', list)
    }
  }

  // Groq's free tier (no card): the backup for pictures (up to 4 MB), text and voice notes, never PDFs
  const image = !!file && file.mimeType.startsWith('image/'), audio = !!file && file.mimeType.startsWith('audio/')
  if (keys.groq && (!file || audio || (image && file.data.length <= 4 * 1024 * 1024))) {
    let text: string | null = ask
    if (audio) {   // Groq's free Whisper writes the voice note out; the chat model then reads it like typed text
      text = null
      for (const model of GROQ_WHISPER) {
        const form = new FormData()
        form.append('file', new Blob([new Uint8Array(file.data)], { type: file.mimeType }), `voice.${file.mimeType.split('/')[1].replace('mpeg', 'mp3').replace('mp4', 'm4a')}`)
        form.append('model', model)
        const t = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${keys.groq}` }, body: form, signal: AbortSignal.timeout(90_000) }).catch(() => null)
        if (!t?.ok) continue   // this model's limit: the next has its own
        text = `${ask}\nThe voice note, written out (fill heard and saidWord from it): ${JSON.stringify(String(((await t.json()) as any)?.text ?? ''))}`
        break
      }
    }
    const content: object[] = [{ type: 'text', text: text ?? '' }]
    if (image) content.push({ type: 'image_url', image_url: { url: `data:${file.mimeType};base64,${file.data.toString('base64')}` } })
    const res = text === null ? null : await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${keys.groq}` },
      body: JSON.stringify({ model: GROQ_MODEL, messages: [{ role: 'user', content }], response_format: { type: 'json_object' }, temperature: 0.1 }),
      signal: AbortSignal.timeout(90_000),
    }).catch(() => null)
    if (res?.ok) {
      const json: any = await res.json()
      return parseJson(String(json?.choices?.[0]?.message?.content ?? ''), 'Groq', list)
    }
    limited = true
  }
  if (!limited && refused) throw new Error(refused)
  throw new RetryLater(limited ? 'The free AI limits are used up for now; it will be read when they reset.' : 'No AI key yet.')
}

type RuleLike = { direction: string | null; payeeContains: string | null; textContains: string | null; minAmount: Prisma.Decimal | number | null; maxAmount: Prisma.Decimal | number | null }

/**
 * Does a rule fit an item? Every condition the rule sets must match, and it must set at least one
 * besides the type (a rule on "payment" alone would catch everything).
 */
export function ruleMatches(r: RuleLike, x: { direction: string; payee: string | null; text: string; amount: number }) {
  const has = (v: unknown) => v !== null && v !== undefined && v !== ''
  if (![r.payeeContains, r.textContains, r.minAmount, r.maxAmount].some(has)) return false
  if (r.direction && r.direction !== x.direction) return false
  if (r.payeeContains && !(x.payee ?? '').toLowerCase().includes(r.payeeContains.trim().toLowerCase())) return false
  if (r.textContains && !x.text.toLowerCase().includes(r.textContains.trim().toLowerCase())) return false
  if (has(r.minAmount) && x.amount < Number(r.minAmount)) return false
  if (has(r.maxAmount) && x.amount > Number(r.maxAmount)) return false
  return true
}

const r2 = (n: number) => Math.round(n * 100) / 100
const num = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : typeof v === 'string' && v.trim() && isFinite(Number(v)) ? Number(v) : 0)

/**
 * Turns the AI's reading into the proposal for an inbox item: maps account codes to accounts, then
 * a matching rule chooses the accounts, else memory (what the same words, or with no words this payee,
 * went to last time), else the AI's guess stays. Finds the party, the exchange rate and possible duplicates; moves it to review.
 */
export async function applyProposal(db: Db, itemId: string, ai: AiEntry) {
  const item = await db.inboxItem.findUniqueOrThrow({ where: { id: itemId } })
  const accounts = await db.account.findMany({ where: { isPosting: true, isActive: true }, select: { id: true, accountCode: true, level3: true } })
  const byCode = new Map(accounts.map(a => [a.accountCode, a]))
  let direction = ai.direction === 'receipt' || ai.direction === 'journal' || ai.direction === 'transfer' ? ai.direction : 'payment'
  const amount = r2(Math.abs(num(ai.amount)))
  const set = await db.appSetting.findUnique({ where: { key: 'accounting_settings' } })
  const currencies: string[] = (set && JSON.parse(set.value).currencies) || ['PKR', 'USD', 'GBP', 'EUR']   // Accounting Settings
  const currency = currencies.includes(String(ai.currency)) ? String(ai.currency) : 'PKR'
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(ai.date ?? '')) ? String(ai.date) : ymdIn(item.receivedAt, 'Asia/Karachi')
  const payee = (ai.payee ?? '').toString().trim().slice(0, 200) || null
  const key = payeeKey(payee)

  let lines = (ai.lines ?? []).map((l, i) => ({
    accountId: byCode.get(String(l.accountCode ?? ''))?.id ?? null,
    amount: direction === 'journal' ? 0 : r2(Math.abs(num(l.amount))),
    debit: direction === 'journal' ? r2(Math.abs(num(l.debit))) : 0,
    credit: direction === 'journal' ? r2(Math.abs(num(l.credit))) : 0,
    description: (l.description ?? '').toString().slice(0, 300) || null,
    sort: i,
  }))
  if (direction !== 'journal' && !lines.length && amount) lines = [{ accountId: null, amount, debit: 0, credit: 0, description: null, sort: 0 }]
  // The other side: any account (cash, bank, or a person's account when someone paid for the business), never a line's own account
  let payAcc = ai.paymentAccountCode ? byCode.get(String(ai.paymentAccountCode)) ?? null : null
  if (payAcc && lines.some(l => l.accountId === payAcc!.id)) payAcc = null
  // A payment from bank or cash whose every line is bank or cash too is a transfer (user, 2026-12-17)
  const lineAcc = (id: string | null) => accounts.find(a => a.id === id)
  if (direction === 'payment' && payAcc && isCashOrBank(payAcc) && lines.length && lines.every(l => lineAcc(l.accountId) && isCashOrBank(lineAcc(l.accountId)!))) direction = 'transfer'
  let source = 'ai'

  // The party: one whose name matches the payee
  let partyId: string | null = null
  if (key && direction !== 'transfer') {   // a transfer has no payee
    const parties = (await db.accountingParty.findMany({ where: { isActive: true }, select: { id: true, name: true } })).map(p => ({ id: p.id, k: payeeKey(p.name) }))
    partyId = parties.find(p => p.k === key)?.id ?? parties.find(p => p.k && (p.k.includes(key) || key.includes(p.k)))?.id ?? null
  }

  // A rule: the first active one (by priority) that fits wins over memory and the AI
  const rules = direction === 'journal' || direction === 'transfer' ? [] : await db.inboxRule.findMany({ where: { isActive: true }, orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }] })
  const named = typeof ai.ruleId === 'string' ? rules.find(r => r.id === ai.ruleId && (!r.direction || r.direction === direction)) : undefined
  const rule = rules.find(r => ruleMatches(r, { direction, payee, text: `${item.text ?? ''} ${ai.description ?? ''}`, amount })) ?? named ?? null
  if (rule) {
    if (rule.accountId) lines = [{ accountId: rule.accountId, amount, debit: 0, credit: 0, description: lines[0]?.description ?? null, sort: 0 }]
    if (rule.paymentAccountId) payAcc = accounts.find(a => a.id === rule.paymentAccountId) ?? payAcc
    if (rule.partyId) partyId = rule.partyId
    source = 'rule'
  }

  // Memory (2nd, after rules, before the AI's own choice): what the message says the money is for decides (user,
  // 2026-12-19: "food" sent to someone usually paid salaries went to Salaries Payable). So with words: the last entry
  // with the same words, this payee's first, else the past entry the AI found alike. Without words: the entry this
  // payee went to last time, else the one the AI found alike. Its accounts and split are copied, scaled to this amount; the cash or bank
  // account read from the receipt stays, the past one fills it only when none was read.
  if (!rule) {
    const past = { status: { in: ['draft', 'posted'] }, direction, id: { not: itemId } }
    const withLines = { lines: { orderBy: { sort: 'asc' as const } } }
    const last = key ? await db.inboxItem.findFirst({ where: { ...past, payeeKey: key }, orderBy: { updatedAt: 'desc' }, include: withLines }) : null
    const alike = typeof ai.similarTo === 'string' ? await db.inboxItem.findFirst({ where: { ...past, id: { equals: ai.similarTo, not: itemId } }, include: withLines }) : null
    const words = purposeKey(item.text)
    // The text is encrypted, so it is compared here, not in the query
    const same = words ? (await db.inboxItem.findMany({ where: { ...past, text: { not: null } }, orderBy: { updatedAt: 'desc' }, take: 300, include: withLines })).filter(i => purposeKey(i.text) === words) : []
    const from = words ? same.find(i => i.payeeKey === key) ?? same[0] ?? alike : last ?? alike
    const copy = from?.lines.filter(l => l.accountId) ?? []
    // The accounts come from the past entry, the words from this message: a past line's text names its own people and month (user, 2026-12-17)
    if (copy.length) {
      if (direction === 'journal') {
        const total = r2(lines.reduce((t, l) => t + l.debit, 0)) || amount
        const dr = scaleSplit(copy.map(l => Number(l.debit)), total), cr = scaleSplit(copy.map(l => Number(l.credit)), total)
        lines = copy.map((l, i) => ({ accountId: l.accountId, amount: 0, debit: dr[i], credit: cr[i], description: lines[i]?.description ?? null, sort: i }))
      } else {
        const split = scaleSplit(copy.map(l => Number(l.amount)), amount)
        lines = copy.map((l, i) => ({ accountId: l.accountId, amount: split[i], debit: 0, credit: 0, description: lines[i]?.description ?? null, sort: i }))
      }
      source = 'memory'
    }
    const usual = last ?? from   // the payee's usual bank and party, whatever the money was for
    if (!payAcc && usual?.paymentAccountId) payAcc = accounts.find(a => a.id === usual.paymentAccountId) ?? null
    if (!partyId && usual?.partyId) partyId = usual.partyId
  }

  const rate = currency === 'PKR' ? 1 : Number((await db.exchangeRate.findFirst({ where: { currency, rateDate: { lte: new Date(`${date}T00:00:00Z`) } }, orderBy: { rateDate: 'desc' } }))?.rate ?? 1)

  // Possible duplicate: the same file, or the same payee, amount and date, already in the inbox
  const dup = await db.inboxItem.findFirst({
    where: {
      id: { not: itemId }, status: { notIn: ['excluded', 'deleted'] },
      OR: [
        ...(item.fileHash ? [{ fileHash: item.fileHash }] : []),
        ...(key && amount ? [{ payeeKey: key, amount, date: new Date(`${date}T00:00:00Z`) }] : []),
      ],
    },
    select: { id: true },
  })

  await db.inboxLine.deleteMany({ where: { itemId } })
  return db.inboxItem.update({
    where: { id: itemId },
    data: {
      status: 'review', error: ai.isTransaction === false ? 'Gemini thinks this is not a transaction. Exclude it, or fill it in.' : null,
      ai: ai as Prisma.InputJsonValue, source, ruleId: rule?.id ?? null, confidence: Math.max(0, Math.min(1, num(ai.confidence))),
      direction, date: new Date(`${date}T00:00:00Z`), amount: amount || null, currency, exchangeRate: rate,
      payee, payeeKey: key, partyId, paymentAccountId: direction === 'journal' ? null : payAcc?.id ?? null,
      reference: (ai.reference ?? '').toString().slice(0, 100) || null,
      memo: rule?.memo || (ai.description ?? '').toString().slice(0, 500) || item.text || null,
      duplicateOfId: dup?.id ?? null,
      lines: { create: lines },
    },
    include: { lines: true },
  })
}
