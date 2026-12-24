/*
 * WhatsApp link for the WhatsApp Inbox (user, 2026-12-03). Runs as its own process (PM2:
 * metavoice-wa) so the CRM never waits on WhatsApp or Gemini, and a crash here never touches it.
 *
 * It signs in to a SPARE WhatsApp account as a linked device (QR scan from the Inbox settings) and
 * reads only the chats the user linked; messages from every other chat are dropped unread. In a
 * linked chat a picture, PDF or text becomes an inbox item only when its first word (the caption's,
 * for a picture or PDF) is "Meta" (user, 2026-12-03), or when a "Meta" reply quotes it (2026-12-11);
 * "Skip" never does. A voice note counts the same way: its first spoken word "Meta", or a "Meta" reply
 * (2026-12-11); it is heard first and dropped if neither. Everything else is ignored. Gemini (free tier) reads each item, one at a
 * time inside the free limits (Groq's free tier as a backup); when all are used up, items wait.
 *
 * Commands come from the CRM through app_settings (wa.wanted, wa.logout); state goes back the same way.
 */
import 'reflect-metadata'   // the Inbox and Accounting services carry Nest decorators
import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import * as os from 'os'
import { PrismaClient } from '@prisma/client'
import * as QRCode from 'qrcode'
import { firstWord, askAi, applyProposal, RetryLater, MAX_FILE_BYTES, loadWords, intentOf, DEFAULT_WORDS, type Words, type Intent } from './modules/inbox/inbox-core'
import { answer, HELP } from './modules/inbox/inbox-ask'
import { askCrm } from './modules/inbox/inbox-crm'
import { runAction } from './modules/inbox/inbox-actions'
import { InboxService } from './modules/inbox/inbox.service'
import { AccountingService } from './modules/accounting/accounting.service'
import { ArApService } from './modules/accounting/ar-ap.service'
import { PayrollService } from './modules/payroll/payroll.service'
import { applyEncryption } from './common/crypto/prisma-encryption'
import { writeEncryptedFile, readDecryptedFile, assertEncryptionKey } from './common/crypto/crypto'

if (fs.existsSync('.env')) process.loadEnvFile('.env')
// Low CPU priority: when the CRM and this worker both want the processor, the CRM goes first
try { os.setPriority(0, 15) } catch { /* not allowed here: run at normal priority */ }

const UPLOAD_ROOT = path.resolve(process.env.UPLOAD_DIR ?? 'uploads')
const SESSION_DIR = path.resolve(process.env.WA_SESSION_DIR ?? 'wa-session')
const GEMINI_GAP_MS = 6_500   // about 9 readings a minute, inside Gemini's free limits

assertEncryptionKey()
const prisma = applyEncryption(new PrismaClient())   // the same field encryption as the API
// The same code the CRM uses to add a Draft, for rules set to add by themselves
const acc = new AccountingService(prisma as any)
// Payroll only answers which ledgers are linked to it here, so it sends no notifications
const payroll = new PayrollService(prisma as any, acc, { create: async () => null } as any)
const inbox = new InboxService(prisma as any, acc, new ArApService(prisma as any, acc), payroll)
const get = async (key: string) => (await prisma.appSetting.findUnique({ where: { key } }))?.value ?? null
const set = (key: string, value: string) => prisma.appSetting.upsert({ where: { key }, update: { value }, create: { key, value } })

// Baileys is ESM only; this keeps TypeScript from turning the import into require()
const esm = new Function('s', 'return import(s)') as (s: string) => Promise<any>
const quiet: any = {
  level: 'error', child: () => quiet, trace() {}, debug() {}, info() {}, warn() {},
  error(o: any, m?: string) { console.error('[wa]', m ?? '', o?.message ?? o?.err?.message ?? '') },
}

let B: any = null           // the Baileys module
let sock: any = null
let keys: any = null         // the session key store, to ask WhatsApp for the contacts list again
let starting = false
let qrCount = 0
let linked = new Map<string, number>()      // linked chat → linked since (unix seconds)
const named = new Set<string>()             // chats whose name is saved this run
const recent = new Map<string, any>()       // recent messages, to reply quoting them

const ignoredJid = (jid: string) => jid === 'status@broadcast' || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')

async function loadLinked() {
  const rows = await prisma.waChat.findMany({ where: { linked: true }, select: { jid: true, linkedAt: true } })
  linked = new Map(rows.map(r => [r.jid, Math.floor((r.linkedAt?.getTime() ?? 0) / 1000)]))
}

/** Keeps a chat's name (never its messages) so the user can choose to link it. */
async function saveChat(jid: string, name: string | null, isGroup: boolean) {
  const n = (name ?? '').trim()
  await prisma.waChat.upsert({
    where: { jid },
    update: n ? { name: n, isGroup } : {},
    create: { jid, name: n || `+${jid.split('@')[0]}`, isGroup },
  })
}

/**
 * Names of groups, and of people whose chat is linked; no one else is stored. A person is kept under their phone number when WhatsApp
 * gives one (messages carry it as remoteJid or remoteJidAlt); one without a name or number is skipped.
 */
async function saveNames(list: any[]) {
  for (const c of list ?? []) {
    const jid: string | undefined = c?.phoneNumber && String(c.id ?? '').endsWith('@lid') ? c.phoneNumber : c?.id
    if (!jid || ignoredJid(jid)) continue
    const isGroup = jid.endsWith('@g.us')
    if (!isGroup && !linked.has(jid)) continue   // the phone's contact list stays on the phone (user, 2026-12-23)
    const name = c.name || c.subject || c.notify || c.verifiedName || null
    if (!name && (isGroup || jid.endsWith('@lid'))) continue
    if (!name && named.has(jid)) continue
    if (name) named.add(jid)
    await saveChat(jid, name, isGroup)
  }
}

/**
 * Refresh without re-linking: every group again, and the phone's whole saved-contacts list. Clearing the
 * stored version of the contacts collection (critical_unblock_low) makes WhatsApp send it from the start;
 * the names arrive as contacts.upsert. Chats with unsaved numbers only come with a new link.
 */
async function refreshChats() {
  if (!sock) return
  const groups = await sock.groupFetchAllParticipating().catch(() => ({}))
  for (const [jid, meta] of Object.entries<any>(groups)) { named.add(jid); await saveChat(jid, meta?.subject ?? null, true) }
  await keys.set({ 'app-state-sync-version': { critical_unblock_low: null } })
  await sock.resyncAppState(['critical_unblock_low'], true)
}

async function start() {
  if (sock || starting) return
  starting = true
  try {
    B ??= await esm('baileys')
    fs.mkdirSync(SESSION_DIR, { recursive: true })
    const { state, saveCreds } = await B.useMultiFileAuthState(SESSION_DIR)
    keys = state.keys
    let version: number[] | undefined
    try { version = (await B.fetchLatestBaileysVersion()).version } catch { /* use the bundled one */ }
    qrCount = 0
    sock = B.makeWASocket({
      auth: state, version, logger: quiet, browser: B.Browsers.ubuntu('Metavoice'),
      // Only the chat list and contact names that WhatsApp sends right after linking (INITIAL_BOOTSTRAP = 0,
      // PUSH_NAME = 4), so every chat can be searched in the settings. Their messages are dropped unread.
      markOnlineOnConnect: false, syncFullHistory: false, shouldSyncHistoryMessage: (n: any) => n?.syncType === 0 || n?.syncType === 4,
    })
    await set('wa.status', 'connecting')
    await set('wa.error', '')
    sock.ev.on('creds.update', saveCreds)
    sock.ev.on('connection.update', (u: any) => onConnection(u).catch(e => console.error('[wa] connection', e?.message)))
    sock.ev.on('messages.upsert', (u: any) => {
      for (const m of u.messages ?? []) onMessage(m).catch(e => console.error('[wa] message', e?.message))
    })
    sock.ev.on('groups.update', (gs: any[]) => {
      for (const g of gs ?? []) if (g.id && g.subject) saveChat(g.id, g.subject, true).catch(() => {})
    })
    // Chat and contact NAMES (never messages) so they can be found by searching in the settings
    sock.ev.on('messaging-history.set', (h: any) => saveNames([...(h.contacts ?? []), ...(h.chats ?? [])]).catch(e => console.error('[wa] names', e?.message)))
    sock.ev.on('contacts.upsert', (cs: any[]) => saveNames(cs).catch(() => {}))
    sock.ev.on('contacts.update', (cs: any[]) => saveNames(cs).catch(() => {}))
    sock.ev.on('chats.upsert', (cs: any[]) => saveNames(cs).catch(() => {}))
  } finally {
    starting = false
  }
}

async function onConnection(u: any) {
  if (u.qr) {
    if (++qrCount > 6) {   // about three minutes without a scan: stop asking WhatsApp for codes
      sock?.end(undefined); sock = null
      await set('wa.wanted', 'off'); await set('wa.status', 'off'); await set('wa.qr', '')
      await set('wa.error', 'The QR code was not scanned in time. Press Connect again.')
      return
    }
    await set('wa.qr', await QRCode.toDataURL(u.qr, { margin: 1, width: 300 }))
    await set('wa.status', 'qr')
  }
  if (u.connection === 'open') {
    await set('wa.status', 'connected'); await set('wa.qr', ''); await set('wa.error', '')
    await set('wa.phone', String(sock?.user?.id ?? '').split(':')[0].split('@')[0])
    const groups = await sock.groupFetchAllParticipating().catch(() => ({}))
    for (const [jid, meta] of Object.entries<any>(groups)) { named.add(jid); await saveChat(jid, meta?.subject ?? null, true) }
  }
  if (u.connection === 'close') {
    const code = u.lastDisconnect?.error?.output?.statusCode
    sock = null
    if (code === B.DisconnectReason.loggedOut) {   // unlinked from the phone: forget the session
      fs.rmSync(SESSION_DIR, { recursive: true, force: true })
      await set('wa.wanted', 'off'); await set('wa.status', 'off'); await set('wa.qr', ''); await set('wa.phone', '')
      await set('wa.error', 'WhatsApp was unlinked from the phone. Press Connect to link it again.')
      return
    }
    if ((await get('wa.wanted')) !== 'on') return
    await set('wa.status', 'connecting')
    setTimeout(() => start().catch(e => console.error('[wa] restart', e?.message)), code === B.DisconnectReason.restartRequired ? 500 : 5_000)
  }
}

async function onMessage(m: any) {
  const jid: string | undefined = m.key?.remoteJid
  if (!jid || !m.key?.id || ignoredJid(jid)) return
  const isGroup = jid.endsWith('@g.us')

  // Every chat's NAME is kept (not its messages) so it can be chosen in the Inbox settings
  if (isGroup && !named.has(jid)) {
    named.add(jid)
    const meta = await sock?.groupMetadata(jid).catch(() => null)
    await saveChat(jid, meta?.subject ?? null, true)
  } else if (!isGroup && !m.key.fromMe && m.pushName) {
    if (!named.has(jid)) { named.add(jid); await saveChat(jid, m.pushName, false) }
  } else if (!named.has(jid)) {
    named.add(jid); await saveChat(jid, null, isGroup)
  }

  // A person's message may come under their hidden LID (…@lid, often with no phone number on it) while
  // the chat was linked by phone number: the session's LID-to-number map tells which chat it is
  const pn = jid.endsWith('@lid') ? await sock?.signalRepository?.lidMapping?.getPNForLID(jid).catch(() => null) : null
  const chatJid = [jid, m.key.remoteJidAlt, pn].map(j => (j ? B.jidNormalizedUser(j) : null)).find(j => j && linked.has(j))
  if (!chatJid) return                                             // not a linked chat: dropped
  const since = linked.get(chatJid)!
  const ts = Number(m.messageTimestamp ?? 0)
  if (ts && ts < since) return                                     // from before the chat was linked

  const own = B.normalizeMessageContent(m.message)
  if (!own) return
  const mediaOf = (x: any) => x?.imageMessage ?? (x?.documentMessage && /^(application\/pdf|image\/)/.test(x.documentMessage.mimetype ?? '') ? x.documentMessage : null)
  const textOf = (x: any): string => (x?.conversation ?? x?.extendedTextMessage?.text ?? '').trim()
  const voiceOf = (x: any) => x?.audioMessage ?? null   // a voice note (or an audio file): the same rules as text (user, 2026-12-11)

  // Forgot "Meta"? Reply to the picture or PDF with "Meta ..." (the rest is its caption), or to a message
  // with just "Meta": the replied-to one is taken, once (user, 2026-12-11)
  // The first word says what it is: an entry, a question or a command (user, 2026-12-15; set in WhatsApp Settings)
  const said = firstWord(textOf(own))
  const intent = intentOf(words, said.word)
  const ctx = own.extendedTextMessage?.contextInfo
  const quoted = !!intent && ctx?.quotedMessage && ctx.stanzaId ? B.normalizeMessageContent(ctx.quotedMessage) : null
  const fromReply = !!quoted && (!!mediaOf(quoted) || !!voiceOf(quoted) || (!said.rest && !!textOf(quoted)))
  const c = fromReply ? quoted : own
  const src = fromReply ? { key: { remoteJid: jid, id: ctx.stanzaId, participant: ctx.participant }, message: ctx.quotedMessage } : m   // to download its file
  const media = mediaOf(c)
  const messageId = `${chatJid}/${fromReply ? ctx.stanzaId : m.key.id}`
  if (await prisma.inboxItem.findUnique({ where: { messageId }, select: { id: true } })) return

  // Kept under the linked chat, so replies and "may this chat ask questions" use it
  const base = {
    messageId, chatJid, senderName: m.key.fromMe ? 'Me' : (m.pushName ?? null), fromMe: !!m.key.fromMe,
    chatName: (await prisma.waChat.findUnique({ where: { jid: chatJid }, select: { name: true } }))?.name ?? chatJid,
    receivedAt: new Date(ts ? ts * 1000 : Date.now()),
  }

  if (media) {
    const { word, rest } = firstWord(media.caption)
    if (intentOf(words, word) !== 'entry' && !fromReply) return     // only captions starting with the entry word count ("Skip ..." never)
    const caption = fromReply ? said.rest || (intentOf(words, word) ? rest : (media.caption ?? '').trim()) : rest
    if (Number(media.fileLength ?? 0) > MAX_FILE_BYTES) return
    const data: Buffer = await B.downloadMediaMessage(src, 'buffer', {}, { logger: quiet, reuploadRequest: sock.updateMediaMessage })
    if (data.length > MAX_FILE_BYTES) return
    const mime: string = media.mimetype ?? (c.imageMessage ? 'image/jpeg' : 'application/pdf')
    const ext = mime.includes('pdf') ? '.pdf' : mime.includes('png') ? '.png' : mime.includes('webp') ? '.webp' : '.jpg'
    const fileKey = `accounting-inbox/${crypto.randomUUID()}${ext}`
    fs.mkdirSync(path.join(UPLOAD_ROOT, 'accounting-inbox'), { recursive: true })
    writeEncryptedFile(path.join(UPLOAD_ROOT, fileKey), data)   // AES-256-GCM at rest
    await create(m, {
      ...base, kind: mime.includes('pdf') ? 'pdf' : 'image', text: caption || null,
      fileKey, fileName: c.documentMessage?.fileName ?? null, mimeType: mime, fileSize: data.length,
      fileHash: crypto.createHash('sha256').update(data).digest('hex'),
    })
    return
  }

  // A voice note: whether it starts with "Meta" is only known once heard, so it is kept for reading and
  // dropped then if not (readNext). text: null = must say "Meta"; replied to with "Meta" = what the reply
  // added after it, '' if nothing, so it counts without being said.
  const voice = voiceOf(c)
  if (voice) {
    if (Number(voice.fileLength ?? 0) > MAX_FILE_BYTES) return
    const data: Buffer = await B.downloadMediaMessage(src, 'buffer', {}, { logger: quiet, reuploadRequest: sock.updateMediaMessage })
    if (data.length > MAX_FILE_BYTES) return
    const mime = String(voice.mimetype ?? 'audio/ogg').split(';')[0].trim()
    const ext = mime.includes('mpeg') ? '.mp3' : mime.includes('mp4') ? '.m4a' : mime.includes('wav') ? '.wav' : mime.includes('aac') ? '.aac' : '.ogg'
    const fileKey = `accounting-inbox/${crypto.randomUUID()}${ext}`
    fs.mkdirSync(path.join(UPLOAD_ROOT, 'accounting-inbox'), { recursive: true })
    writeEncryptedFile(path.join(UPLOAD_ROOT, fileKey), data)   // AES-256-GCM at rest
    await create(m, {
      ...base, kind: 'voice', text: fromReply ? said.rest : null, ...(fromReply ? { ai: { intent } } : {}),
      fileKey, fileName: `Voice note${ext}`, mimeType: mime, fileSize: data.length,
      fileHash: crypto.createHash('sha256').update(data).digest('hex'),
    })
    return
  }

  if (fromReply) {   // a word alone on a message: that message's text, without its own first word if it was one
    const q = firstWord(textOf(c))
    const text = intentOf(words, q.word) ? q.rest : textOf(c)
    if (text) await create(m, { ...base, kind: 'text', text, ai: { intent } })
    return
  }
  if (intent && said.rest) await create(m, { ...base, kind: 'text', text: said.rest, ai: { intent } })   // other text is ignored and not kept
}

async function create(m: any, data: Parameters<typeof prisma.inboxItem.create>[0]['data']) {
  try {
    await prisma.inboxItem.create({ data })
  } catch (e: any) {
    if (e?.code !== 'P2002') throw e   // already taken (WhatsApp sent it twice)
  }
  recent.set(String(data.messageId), m)
  if (recent.size > 300) recent.delete(recent.keys().next().value!)
}

/** A short reply in the chat, quoting the message, when an item was read (not for unlinked chats). */
async function reply(item: { messageId: string; chatJid: string }, text: string, always = false) {
  if (!sock || (!always && (await get('inbox.replies')) === 'off')) return   // answers to questions go out even with replies off
  const quoted = recent.get(item.messageId)
  await sock.sendMessage(item.chatJid, { text }, quoted ? { quoted } : undefined).catch(() => {})
}

let lastRead = 0
let words: Words = DEFAULT_WORDS   // the first words, from WhatsApp Settings (read with the linked chats)
async function readNext() {
  const item = await prisma.inboxItem.findFirst({ where: { status: 'reading', nextTryAt: { lte: new Date() } }, orderBy: [{ kind: 'desc' }, { receivedAt: 'asc' }] })   // voice and text (instructions, questions) first
  if (!item) return
  const keys = { gemini: await get('gemini.key'), groq: await get('groq.key') }
  if (!keys.gemini && !keys.groq) {
    await prisma.inboxItem.update({ where: { id: item.id }, data: { status: 'review', error: 'No AI key yet: fill this in by hand, or add the free Gemini key in Settings and press Read again.' } })
    return
  }
  if (Date.now() - lastRead < GEMINI_GAP_MS) return
  lastRead = Date.now()
  try {
    const file = item.fileKey ? { data: readDecryptedFile(path.join(UPLOAD_ROOT, item.fileKey)), mimeType: item.mimeType ?? 'image/jpeg' } : null
    let intent: Intent | null = (item.ai as any)?.intent ?? null   // the word it started with, kept when it came in
    const ai = await askAi(keys, file, item.text, item.receivedAt, prisma, intent)
    if (item.kind === 'voice') {
      const spokenWord = intentOf(words, ai.saidWord)
      if (item.text === null && !spokenWord) {   // none of the words said: ignored and not kept, as text without one is
        await prisma.inboxItem.delete({ where: { id: item.id } })
        fs.rmSync(path.join(UPLOAD_ROOT, item.fileKey!), { force: true })
        return
      }
      intent ||= spokenWord
      const h = firstWord(ai.heard)   // what was said after the word is the instruction, question or command
      item.text = [item.text, spokenWord ? h.rest : (ai.heard ?? '').trim()].filter(Boolean).join('\n') || null
      await prisma.inboxItem.update({ where: { id: item.id }, data: { text: item.text } })
    }
    const spoken = item.kind === 'text' || item.kind === 'voice'
    intent ||= 'entry'   // pictures and PDFs, and items from before the words
    if (spoken && intent === 'action') {   // a command: only from the linked WhatsApp itself, never an entry to review
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })
      const text = !item.fromMe ? 'Only messages sent from the linked WhatsApp itself can give commands.' : await runAction(prisma, ai.action ?? {}, today)
      await prisma.inboxItem.update({ where: { id: item.id }, data: { status: 'answered', ai: ai as object, error: null } })
      await reply(item, text, true)
      return
    }
    const chat = spoken ? await prisma.waChat.findUnique({ where: { jid: item.chatJid }, select: { answers: true } }) : null
    if (spoken && intent === 'question') {   // a question is only answered, never an entry
      // A question, only in chats allowed to ask: the fixed reports (PDFs) first, else any question from the CRM
      let res: { text: string; pdf?: { data: Buffer; fileName: string } } = { text: 'Questions are not switched on for this chat.' }
      if (chat?.answers) {
        const fixed = ai.question?.type && ai.question.type !== 'other' ? await answer(prisma, ai.question) : null
        res = fixed && fixed.text !== HELP && !fixed.text.startsWith('I could not find') ? fixed : { text: await askCrm(keys, prisma as any, item.text ?? '', m => payroll.sheet(m)) }
      }
      await prisma.inboxItem.update({ where: { id: item.id }, data: { status: 'answered', ai: ai as object, error: null } })
      await reply(item, res.text, true)
      if (res.pdf && sock) await sock.sendMessage(item.chatJid, { document: res.pdf.data, mimetype: 'application/pdf', fileName: res.pdf.fileName }).catch(() => {})
      return
    }
    if (spoken && (ai.isTransaction === false || (ai.kind && ai.kind !== 'transaction'))) {
      await prisma.inboxItem.update({ where: { id: item.id }, data: { status: 'excluded', ai: ai as object, error: 'Not a transaction.' } })
      await reply(item, `I did not understand that as an entry. "${words.entry}" records entries, for example: ${words.entry} record salary expense of April 2 million from cash.
For a question start with "${words.question}" (${words.question} balance of Ahsan), for a command with "${words.action}" (${words.action} approve today's attendance).`)
      return
    }
    let done = await applyProposal(prisma, item.id, ai)
    let auto = ''
    const rule = done.ruleId ? await prisma.inboxRule.findUnique({ where: { id: done.ruleId } }) : null
    if (rule?.autoAdd && rule.createdById) {   // the rule says add it: a Draft (still needs Post) in its creator's name, unless something is missing
      try { await inbox.add(done.id, rule.createdById); auto = ' Added as a Draft by a rule.' }
      catch (e: any) { await prisma.inboxItem.update({ where: { id: done.id }, data: { error: `The rule "${rule.name}" could not add it: ${e?.response?.message ?? e?.message ?? 'error'}` } }) }
      done = await prisma.inboxItem.findUniqueOrThrow({ where: { id: done.id }, include: { lines: true } })
    }
    const acc = done.lines[0]?.accountId ? await prisma.account.findUnique({ where: { id: done.lines[0].accountId }, select: { accountName: true } }) : null
    const amount = done.amount ? `${done.currency === 'PKR' ? 'Rs' : done.currency} ${Number(done.amount).toLocaleString('en-US')}` : 'amount not read'
    await reply(done, `✓ Received${done.payee ? `: ${done.payee}` : ''}, ${amount}${acc ? `, ${acc.accountName}` : ''}${done.source === 'memory' ? ' (same as last time)' : ''}.${auto || ' Waiting for review in Metavoice.'}`)
  } catch (e: any) {
    const attempts = item.attempts + 1
    if (e instanceof RetryLater) {   // free limit used up or Gemini busy: read it again later, nothing is lost
      await prisma.inboxItem.update({ where: { id: item.id }, data: { attempts, error: e.message, nextTryAt: new Date(Date.now() + 5 * 60_000) } })
    } else if (attempts >= 3) {
      await prisma.inboxItem.update({ where: { id: item.id }, data: { attempts, status: 'review', error: `Could not read it (${e?.message ?? 'error'}). Fill it in by hand.` } })
      await reply(item, 'Could not read this one. It is in Metavoice to fill in by hand.')
    } else {
      await prisma.inboxItem.update({ where: { id: item.id }, data: { attempts, error: e?.message ?? 'error', nextTryAt: new Date(Date.now() + 60_000) } })
    }
  }
}

async function control() {
  await set('wa.heartbeat', new Date().toISOString())
  if ((await get('wa.logout')) === '1') {
    await set('wa.logout', '')
    if (sock) { await sock.logout().catch(() => {}); sock?.end(undefined); sock = null }
    fs.rmSync(SESSION_DIR, { recursive: true, force: true })
    await set('wa.wanted', 'off'); await set('wa.status', 'off'); await set('wa.qr', ''); await set('wa.phone', '')
    return
  }
  if ((await get('wa.refresh')) === '1') {
    await set('wa.refresh', '')
    refreshChats().catch(e => console.error('[wa] refresh', e?.message))
  }
  const wanted = (await get('wa.wanted')) === 'on'
  if (wanted && !sock) await start()
  if (!wanted && sock) { sock.end(undefined); sock = null; await set('wa.status', 'off') }
  await loadLinked()
  words = await loadWords(prisma)
}

// Two loops that never overlap themselves: the link (every 3 s) and the reading queue (every 2 s)
function loop(fn: () => Promise<void>, ms: number) {
  let busy = false
  setInterval(async () => {
    if (busy) return
    busy = true
    try { await fn() } catch (e: any) { console.error('[wa]', e?.message ?? e) } finally { busy = false }
  }, ms)
}
loop(control, 3_000)
loop(readNext, 2_000)
console.log(`[wa] WhatsApp Inbox worker running (session ${SESSION_DIR})`)

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => { sock?.end(undefined); await prisma.$disconnect(); process.exit(0) })
}
