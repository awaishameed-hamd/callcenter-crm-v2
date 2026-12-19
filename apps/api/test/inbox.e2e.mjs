// WhatsApp Inbox checks against the LOCAL API (port 4100) and the LOCAL test database, never production.
// Run after `bash test/reset-db.sh`, `npx nest build` and starting the API: node test/inbox.e2e.mjs
// The WhatsApp side is played by creating items the way the worker does; Gemini's answer is given
// directly to the proposal logic, so no key or phone is needed.
import { createRequire } from 'module'
import * as crypto from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
const require = createRequire(import.meta.url)
process.env.DATABASE_URL ??= 'postgresql://crm:crmtest@localhost:5433/callcenter_v2?schema=public'
const { PrismaClient } = require('@prisma/client')
const bcrypt = require('bcryptjs')
const core = require('../dist/modules/inbox/inbox-core.js')
const ask = require('../dist/modules/inbox/inbox-ask.js')

const db = new PrismaClient()
const BASE = process.env.API ?? 'http://localhost:4100/api'
let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + extra}`) }
const J = x => String(JSON.stringify(x)).slice(0, 300)
const call = async (method, p, token, body) => {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const j = await r.json().catch(() => ({}))
  return { status: r.status, data: j.data, message: j.message }
}
const login = async (id, pw = 'Test@1234') => (await call('POST', '/auth/login', null, { identifier: id, password: pw })).data?.accessToken
const RUN = Date.now().toString(36).slice(-5).toUpperCase()

// ── People ──
for (const [code, role, managerType] of [['DTEST', 'DIRECTOR', null], ['ACCT', 'MANAGER', 'Accountant'], ['AGTEST', 'AGENT', null]]) {
  await db.user.upsert({ where: { userCode: code }, update: {}, create: { userCode: code, password: await bcrypt.hash('Test@1234', 10), displayName: code, role, managerType } })
}
const admin = await login('ADMIN', 'Admin@123'), dir = await login('DTEST'), acct = await login('ACCT'), agent = await login('AGTEST')
check('test users signed in', !!admin && !!dir && !!acct && !!agent)

// ── Which messages count ──
const fw = core.firstWord
check('"Meta" first word', fw('Meta record salary 2 million').word === 'meta' && fw('Meta record salary 2 million').rest === 'record salary 2 million')
check('"meta:" with a colon', fw('meta: paid PTCL').word === 'meta' && fw('meta: paid PTCL').rest === 'paid PTCL')
check('WhatsApp bold *Meta*', fw('*Meta* paid 500').word === 'meta')
check('"Metavoice" is not Meta', fw('Metavoice ka bill').word === 'metavoice')
check('Meta must be the first word', fw('Please Meta record').word === 'please')
check('"Skip" caption', fw('Skip this one').word === 'skip' && fw('skip,').word === 'skip')
check('payee names compare', core.payeeKey('M. Ahsan (Pvt) Ltd.') === 'ahsan' && core.payeeKey('ahsan') === 'ahsan')
check('voucher type by cash or bank', core.voucherTypeOf('payment', { level3: 'Cash and Cash Equivalents' }) === 'CPV' && core.voucherTypeOf('receipt', { level3: 'Bank Accounts' }) === 'BRV' && core.voucherTypeOf('journal', null) === 'JV' && core.voucherTypeOf('payment', { level3: 'Accrued Liabilities' }) === 'JV')

// ── Books ──
await call('POST', '/accounting/accounts/load-defaults', admin)
const acc = Object.fromEntries((await db.account.findMany()).map(a => [a.accountCode, a]))
// The default chart's posting accounts (cash and bank have sub-accounts since the chart was redone)
const BANK = '122000001-1', VOIP = '571000001', NET = '594000001', SUPPLIES = '595000005', SAL = '591000001', SALPAY = '352000001', INCOME = '461000001', CASH = '121000001-1', PHONE = '594000002'
const party = (await call('POST', '/accounting/parties', admin, { name: `Ahsan Media ${RUN}`, type: 'supplier' })).data
const partyId = party?.id ?? party?.party?.id
check('party created', !!partyId, J(party))

// ── Who can open it ──
check('agent cannot open the inbox', (await call('GET', '/inbox', agent)).status === 403)
check('director can', (await call('GET', '/inbox', dir)).status === 200)
check('accountant can', (await call('GET', '/inbox', acct)).status === 200)

// ── Items as the worker creates them ──
const up = path.resolve(process.env.UPLOAD_DIR ?? 'uploads')
fs.mkdirSync(path.join(up, 'accounting-inbox'), { recursive: true })
const mkItem = async (data = {}) => {
  const fileKey = `accounting-inbox/${crypto.randomUUID()}.jpg`
  fs.writeFileSync(path.join(up, fileKey), 'not really a picture')
  return db.inboxItem.create({ data: { messageId: `test/${RUN}/${crypto.randomUUID()}`, chatJid: '1203@g.us', chatName: 'MetaVoice Accounts', senderName: 'Yasin', kind: 'image', fileKey, mimeType: 'image/jpeg', fileSize: 20, fileHash: crypto.randomUUID(), receivedAt: new Date(), ...data } })
}
const pay = (code, amount, extra = {}) => ({ kind: 'transaction', direction: 'payment', date: '2026-11-20', amount, currency: 'PKR', payee: `Ahsan Media ${RUN}`, reference: 'TX1', description: 'Internet bill', paymentAccountCode: BANK, lines: [{ accountCode: code, amount }], confidence: 0.9, ...extra })

const i1 = await mkItem()
const p1 = await core.applyProposal(db, i1.id, pay(NET, 12500))
check('Gemini answer becomes a proposal', p1.status === 'review' && p1.lines[0].accountId === acc[NET].id && p1.paymentAccountId === acc[BANK].id && p1.partyId === partyId && p1.source === 'ai', J(p1))
const row1 = (await call('GET', '/inbox', dir)).data?.data?.find(x => x.id === i1.id)
check('listed for review as a bank payment', row1?.voucherType === 'BPV' && row1?.amount === 12500, J(row1))
const i0 = await mkItem({ receivedAt: new Date('2026-11-25T20:00:00Z') })   // 26 Nov in Pakistan
check('no date on the receipt: the day the message came in', (await core.applyProposal(db, i0.id, pay(NET, 10, { date: null }))).date.toISOString().slice(0, 10) === '2026-11-26')
await call('POST', `/inbox/${i0.id}/exclude`, admin)

// ── Edit, split, Add as a draft ──
await call('PATCH', `/inbox/${i1.id}`, dir, { lines: [{ accountId: acc[VOIP].id, amount: 10000 }, { accountId: acc[NET].id, amount: 2000 }] })
const bad = await call('POST', `/inbox/${i1.id}/add`, dir)
check('a split that does not add up is refused', bad.status === 422 && /add up/.test(bad.message), J(bad))
await call('PATCH', `/inbox/${i1.id}`, dir, { lines: [{ accountId: acc[VOIP].id, amount: 10000 }, { accountId: acc[NET].id, amount: 2500 }] })
const added = await call('POST', `/inbox/${i1.id}/add`, dir)
const v1 = added.data?.voucherId ? await db.voucher.findUnique({ where: { id: added.data.voucherId }, include: { lines: true } }) : null
check('Add makes a draft voucher with a temporary number', added.data?.status === 'draft' && v1?.status === 'draft' && v1?.voucherNumber.startsWith('DRAFT-') && v1?.voucherType === 'BPV' && v1.lines.length === 3, J({ added, v1 }))
check('the receipt is attached', (await db.accountingAttachment.count({ where: { attachableType: 'voucher', attachableId: v1?.id } })) === 1)
const list = (await call('GET', '/accounting/vouchers', admin)).data?.data ?? []
check('drafts stay out of the Transactions list', !list.some(v => v.id === v1?.id))
const voipBal = async () => (await call('GET', '/accounting/accounts?search=VoIP', admin)).data?.find(a => a.accountCode === VOIP)?.balance
check('a draft does not touch the books', (await voipBal()) === 0, String(await voipBal()))
const posted = await call('POST', `/inbox/${i1.id}/post`, dir)
const v1p = await db.voucher.findUnique({ where: { id: v1.id } })
check('Post gives the real number', posted.data?.status === 'posted' && v1p.status === 'posted' && /^BPV-2026-\d{5,}$/.test(v1p.voucherNumber), J({ posted: posted.data?.status, v1p }))
check('and it is in the books', (await voipBal()) === 10000, String(await voipBal()))
check('the voucher shows its receipt', ((await call('GET', `/accounting/vouchers/${v1.id}`, admin)).data?.attachments ?? []).length === 1)

// ── Memory: the same payee next time ──
const i2 = await mkItem()
const p2 = await core.applyProposal(db, i2.id, pay(SUPPLIES, 8000))
// The last entry was split 10000 VoIP + 2500 internet: the same split, scaled to 8000
check('memory beats the AI guess for a known payee, split and all', p2.source === 'memory' && p2.lines.length === 2 && p2.lines[0].accountId === acc[VOIP].id && Number(p2.lines[0].amount) === 6400 && p2.lines[1].accountId === acc[NET].id && Number(p2.lines[1].amount) === 1600, J(p2))
check('split scaling to the paisa', JSON.stringify(core.scaleSplit([10000, 2500], 8000)) === '[6400,1600]' && JSON.stringify(core.scaleSplit([1, 1, 1], 100)) === '[33.34,33.33,33.33]' && JSON.stringify(core.scaleSplit([0, 0], 50)) === '[50,0]')

// ── Send back, exclude, restore, read again ──
await call('POST', `/inbox/${i2.id}/add`, acct)
const draftId = (await db.inboxItem.findUnique({ where: { id: i2.id } })).voucherId
const back = await call('POST', `/inbox/${i2.id}/back`, acct)
check('Send back removes the draft and returns the item', back.data?.status === 'review' && !back.data?.voucherId && !(await db.voucher.findUnique({ where: { id: draftId } })), J(back))
check('exclude', (await call('POST', `/inbox/${i2.id}/exclude`, admin)).data?.status === 'excluded')
check('restore', (await call('POST', `/inbox/${i2.id}/restore`, admin)).data?.status === 'review')
check('read again goes back to the AI queue', (await call('POST', `/inbox/${i2.id}/retry`, admin)).data?.status === 'reading')
await core.applyProposal(db, i2.id, pay(VOIP, 8000))

// ── Duplicates ──
const i3 = await mkItem({ fileHash: (await db.inboxItem.findUnique({ where: { id: i1.id } })).fileHash })
check('the same picture twice is flagged', (await core.applyProposal(db, i3.id, pay(NET, 999))).duplicateOfId === i1.id)
await call('POST', `/inbox/${i3.id}/exclude`, admin)

// ── A "Meta" instruction: salary JV ──
const i4 = await mkItem({ kind: 'text', fileKey: null, mimeType: null, fileHash: null, text: 'record the salary expense of April of 2 million' })
const p4 = await core.applyProposal(db, i4.id, { kind: 'transaction', direction: 'journal', date: '2026-04-30', amount: 2000000, payee: null, description: 'Salary April', lines: [{ accountCode: SAL, debit: 2000000 }, { accountCode: SALPAY, credit: 2000000 }] })
check('an instruction becomes a JV proposal', p4.direction === 'journal' && p4.lines.length === 2 && p4.paymentAccountId === null, J(p4))
await call('POST', `/inbox/${i4.id}/add`, admin)
const jv = await call('POST', `/inbox/${i4.id}/post`, admin)
check('the JV posts with the next JV number', /^JV-\d{4}-\d{5,}$/.test(jv.data?.voucher?.voucherNumber ?? ''), J(jv.data?.voucher))
// 2nd priority for a journal: the AI found the April salary JV alike, so its accounts are used, scaled
const i4b = await mkItem({ kind: 'text', fileKey: null, mimeType: null, fileHash: null, text: 'May salary 1.5 million' })
const p4b = await core.applyProposal(db, i4b.id, { kind: 'transaction', direction: 'journal', date: '2026-05-31', amount: 1500000, similarTo: i4.id, lines: [{ accountCode: SUPPLIES, debit: 1500000 }, { accountCode: CASH, credit: 1500000 }] })
check('a past entry the AI names beats its own guess', p4b.source === 'memory' && p4b.lines.some(l => l.accountId === acc[SAL].id && Number(l.debit) === 1500000) && p4b.lines.some(l => l.accountId === acc[SALPAY].id && Number(l.credit) === 1500000), J(p4b))
await call('POST', `/inbox/${i4b.id}/exclude`, admin)
// ── Both sides: paid from a person's account, editing a draft re-picks the type, delete draft ──
const i8 = await mkItem()
const p8 = await core.applyProposal(db, i8.id, pay(SAL, 50000, { payee: 'Awais', paymentAccountCode: SALPAY }))
check("a person's account can be the Credit side", p8.paymentAccountId === acc[SALPAY].id, J(p8))
check('listed as a JV', (await call('GET', '/inbox', dir)).data?.data?.find(x => x.id === i8.id)?.voucherType === 'JV')
await call('PATCH', `/inbox/${i8.id}`, dir, { paymentAccountId: acc[SAL].id })
check('the same account on both sides is refused', (await call('POST', `/inbox/${i8.id}/add`, dir)).status === 422)
await call('PATCH', `/inbox/${i8.id}`, dir, { paymentAccountId: acc[SALPAY].id })
const a8 = await call('POST', `/inbox/${i8.id}/add`, dir)
const v8 = await db.voucher.findUnique({ where: { id: a8.data?.voucherId ?? '' }, include: { lines: true } })
const sideOf = (v, id) => v?.lines.find(l => l.accountId === id)
check('the draft is a JV: Salary debit, the person credit', v8?.voucherType === 'JV' && Number(sideOf(v8, acc[SAL].id)?.debitPkr) === 50000 && Number(sideOf(v8, acc[SALPAY].id)?.creditPkr) === 50000, J(v8))
// Save changes on a draft: send back, edit, add again
await call('POST', `/inbox/${i8.id}/back`, dir)
await call('PATCH', `/inbox/${i8.id}`, dir, { paymentAccountId: acc[CASH].id })
const a8b = await call('POST', `/inbox/${i8.id}/add`, dir)
check('editing the draft to cash makes it a CPV', a8b.data?.voucherType === 'CPV' && (await db.voucher.findUnique({ where: { id: a8b.data?.voucherId ?? '' } }))?.voucherType === 'CPV', J(a8b.data))
const i9 = await mkItem({ kind: 'text', fileKey: null, mimeType: null, fileHash: null, text: 'salary paid from bank' })
await core.applyProposal(db, i9.id, { kind: 'transaction', direction: 'journal', date: '2026-10-30', amount: 3000, lines: [{ accountCode: SAL, debit: 3000 }, { accountCode: BANK, credit: 3000 }] })
check('a journal with bank alone on one side shows as BPV', (await call('GET', '/inbox', dir)).data?.data?.find(x => x.id === i9.id)?.voucherType === 'BPV')
const a9 = await call('POST', `/inbox/${i9.id}/add`, dir)
check('and goes in as a BPV', a9.data?.voucherType === 'BPV', J(a9))
const del = await call('POST', `/inbox/${i8.id}/delete-draft`, dir)
check('Delete draft removes the voucher, the item goes to Excluded', del.data?.status === 'excluded' && !(await db.voucher.findUnique({ where: { id: a8b.data?.voucherId ?? '' } })), J(del))
const bd = await call('POST', '/inbox/bulk', dir, { action: 'delete', ids: [i9.id] })
check('bulk delete of drafts', bd.data?.done === 1 && (await db.inboxItem.findUnique({ where: { id: i9.id } })).status === 'excluded', J(bd))

// ── USD at the saved rate ──
await db.exchangeRate.upsert({ where: { currency_rateDate: { currency: 'USD', rateDate: new Date('2026-11-01T00:00:00Z') } }, update: { rate: 280 }, create: { currency: 'USD', rate: 280, rateDate: new Date('2026-11-01T00:00:00Z') } })
const i5 = await mkItem()
const p5 = await core.applyProposal(db, i5.id, { kind: 'transaction', direction: 'receipt', date: '2026-11-21', amount: 100, currency: 'USD', payee: 'Ping', paymentAccountCode: BANK, lines: [{ accountCode: INCOME, amount: 100 }] })
check('a USD receipt picks up the saved rate', p5.currency === 'USD' && Number(p5.exchangeRate) === 280, J(p5))
const a5 = await call('POST', `/inbox/${i5.id}/add`, admin)
const v5 = await db.voucher.findUnique({ where: { id: a5.data?.voucherId }, include: { lines: true } })
check('and goes into the books in PKR', v5?.voucherType === 'BRV' && v5.lines.some(l => Number(l.debitPkr) === 28000), J(v5?.lines))

// ── Several at once ──
const bulkPost = await call('POST', '/inbox/bulk', admin, { action: 'post', ids: [i5.id] })
const bulkAdd = await call('POST', '/inbox/bulk', admin, { action: 'add', ids: [i2.id, 'missing-id'] })
check('bulk post and add report each item', bulkPost.data?.done === 1 && bulkAdd.data?.done === 1 && bulkAdd.data?.failed?.length === 1, J({ bulkPost: bulkPost.data, bulkAdd: bulkAdd.data }))
await call('POST', `/inbox/${i2.id}/post`, admin)

// ── Questions (numbers from posted vouchers only) ──
const q = x => ask.answer(db, x)
const nov = { from: '2026-11-01', to: '2026-11-30' }
// bank: received 28,000 (USD 100 at 280), paid 12,500 and 8,000
check('balance of an account', /Rs 7,500/.test((await q({ type: 'balance', target: 'Main Bank Account - PKR', targetKind: 'account', to: '2026-11-30' })).text), (await q({ type: 'balance', target: 'Main Bank Account - PKR', to: '2026-11-30' })).text)
const tot = await q({ type: 'total', target: 'VoIP expense', ...nov })
check('"VoIP expense" finds "VoIP / Dialer Costs"', /VoIP \/ Dialer Costs/.test(tot.text) && /Rs 18,000/.test(tot.text) && /2 entries/.test(tot.text), tot.text)
const last = await q({ type: 'entries', target: 'VoIP / Dialer Costs', limit: 1 })
check('last entry shows date, voucher, amount and vendor', /BPV-2026-\d{5,}/.test(last.text) && /vendor Ahsan Media/.test(last.text), last.text)
const led = await q({ type: 'ledger', target: 'VoIP / Dialer Costs', ...nov })
check('ledger comes as a PDF', led.pdf?.data?.length > 1500 && /closing Rs 18,000/.test(led.text) && led.pdf.data.subarray(0, 4).toString() === '%PDF', led.text)
check('cash and bank', /Total: Rs/.test((await q({ type: 'cash' })).text))
const pnl = await q({ type: 'pnl', ...nov })
// November only: the salary JV is dated 30 April
check('profit and loss with a PDF', /Income: Rs 28,000/.test(pnl.text) && /Expenses: Rs 20,500/.test(pnl.text) && /Net profit: Rs 7,500/.test(pnl.text) && pnl.pdf?.data?.length > 1000, pnl.text)
check('top expenses', /1\. VoIP \/ Dialer Costs: Rs 18,000/.test((await q({ type: 'top', ...nov })).text), (await q({ type: 'top', ...nov })).text)
check('find by amount', /Found 1/.test((await q({ type: 'search', amount: 12500 })).text), (await q({ type: 'search', amount: 12500 })).text)
check('find by words', /Found/.test((await q({ type: 'search', text: 'Internet' })).text))
const tb = await q({ type: 'trial_balance', to: '2026-12-31' })
check('trial balance balances, with a PDF', /balanced ✓/.test(tb.text) && tb.pdf?.data?.length > 1000, tb.text)
check('pending entries', /waiting for review/.test((await q({ type: 'pending' })).text))
check('client outstanding with no invoices', /No client has an unpaid invoice/.test((await q({ type: 'client_outstanding' })).text))
check('an unknown name is said so', /could not find/.test((await q({ type: 'balance', target: 'Zzqx Nothing' })).text))
check('a question with no type lists what it can do', /I can answer/.test((await q({})).text))

// ── Rules ──
const rm = core.ruleMatches
const R = x => ({ direction: null, payeeContains: null, textContains: null, minAmount: null, maxAmount: null, ...x })
check('a rule needs a real condition', !rm(R({ direction: 'payment' }), { direction: 'payment', payee: 'X', text: '', amount: 5 }))
check('payee and amount conditions', rm(R({ payeeContains: 'awais', minAmount: 100 }), { direction: 'payment', payee: 'Awais Khan', text: '', amount: 150 }) && !rm(R({ payeeContains: 'awais', minAmount: 200 }), { direction: 'payment', payee: 'Awais Khan', text: '', amount: 150 }))
check('type condition', !rm(R({ payeeContains: 'awais', direction: 'receipt' }), { direction: 'payment', payee: 'Awais', text: '', amount: 1 }))
check('a rule with nothing to match is refused', (await call('POST', '/inbox/rules', dir, { name: 'x', accountId: acc[SAL].id })).status === 422)
check('add-by-itself needs both accounts', (await call('POST', '/inbox/rules', dir, { name: 'x', payeeContains: 'awais', accountId: acc[SAL].id, autoAdd: true })).status === 422)
let rules = (await call('POST', '/inbox/rules', dir, { name: 'Awais salary', payeeContains: 'Awais', accountId: acc[SAL].id, paymentAccountId: acc[CASH].id })).data
check('rule saved', rules?.length === 1 && rules[0].payeeContains === 'Awais', J(rules))
const i6 = await mkItem()
const p6 = await core.applyProposal(db, i6.id, pay(SUPPLIES, 50000, { payee: 'Awais Khan', paymentAccountCode: BANK }))
check('a rule beats the AI guess', p6.source === 'rule' && p6.ruleId === rules[0].id && p6.lines[0].accountId === acc[SAL].id && p6.paymentAccountId === acc[CASH].id, J(p6))
rules = (await call('POST', '/inbox/rules', dir, { name: 'Ahsan phone', payeeContains: 'Ahsan', accountId: acc[PHONE].id, priority: 50 })).data
const i7 = await mkItem()
const p7 = await core.applyProposal(db, i7.id, pay(SUPPLIES, 700))
check('a rule beats memory too', p7.source === 'rule' && p7.lines[0].accountId === acc[PHONE].id, J(p7))
await call('POST', '/inbox/rules', dir, { name: 'Ahsan internet', payeeContains: 'Ahsan Media', accountId: acc[NET].id, priority: 10 })
check('the lower priority number wins', (await core.applyProposal(db, i7.id, pay(SUPPLIES, 700))).lines[0].accountId === acc[NET].id)
// 1st priority even when the words differ: the AI says the Awais salary rule fits "A. Hameed"
const i7b = await mkItem()
const p7b = await core.applyProposal(db, i7b.id, pay(SUPPLIES, 900, { payee: `A. Hameed ${RUN}`, ruleId: p6.ruleId }))
check('a rule the AI names is used', p7b.source === 'rule' && p7b.ruleId === p6.ruleId && p7b.lines[0].accountId === acc[SAL].id && p7b.paymentAccountId === acc[CASH].id, J(p7b))
const p7c = await core.applyProposal(db, i7b.id, { kind: 'transaction', direction: 'journal', amount: 900, ruleId: p6.ruleId, lines: [{ accountCode: SUPPLIES, debit: 900 }, { accountCode: CASH, credit: 900 }] })
check('rules never set a journal, even when named', p7c.source !== 'rule' && !p7c.ruleId, J(p7c))
await call('POST', `/inbox/${i7b.id}/exclude`, admin)
const hints = (await core.entryHints(db, Object.values(acc))).join('\n')
check('the AI is shown the rules and past entries', hints.includes(p6.ruleId) && hints.includes('payee has "Awais"') && hints.includes(`${i4.id} | journal`) && hints.includes(`${SAL} Dr 2000000; ${SALPAY} Cr 2000000`), hints)
// Add by itself, the way the worker does it: the CRM's own services built without the web server
require('reflect-metadata')
const { InboxService } = require('../dist/modules/inbox/inbox.service.js')
const { AccountingService } = require('../dist/modules/accounting/accounting.service.js')
const workerInbox = new InboxService(db, new AccountingService(db))
await workerInbox.add(i6.id, (await db.inboxRule.findUnique({ where: { id: p6.ruleId } })).createdById)
check('a rule can add a Draft by itself (worker path)', (await db.inboxItem.findUnique({ where: { id: i6.id } })).status === 'draft')
// "Make this a rule?"
for (let k = 0; k < 3; k++) {
  const z = await mkItem()
  await core.applyProposal(db, z.id, pay(NET, 2000 + k, { payee: `Zong ${RUN}` }))
  await call('POST', `/inbox/${z.id}/add`, dir)
}
let sg = (await call('GET', '/inbox/rules/suggestions', dir)).data ?? []
check('three times the same account suggests a rule', sg.some(s => s.payee === `Zong ${RUN}` && s.accountId === acc[NET].id && s.times === 3), J(sg))
sg = (await call('POST', '/inbox/rules/suggestions/dismiss', dir, { payeeKey: payeeKeyOf(`Zong ${RUN}`) })).data ?? []
check('"No thanks" hides it', !sg.some(s => s.payee === `Zong ${RUN}`), J(sg))
const allRules = (await call('GET', '/inbox/rules', admin)).data ?? []
check('rules can be deleted', ((await call('DELETE', `/inbox/rules/${allRules[0].id}`, admin)).data ?? []).length === allRules.length - 1)
function payeeKeyOf(s) { return core.payeeKey(s) }

// ── Settings and the WhatsApp link ──
check('only the Admin opens Settings', (await call('GET', '/inbox/settings', dir)).status === 403 && (await call('PUT', '/inbox/settings', acct, { replies: false })).status === 403)
check('only the Admin connects WhatsApp or links chats', (await call('POST', '/inbox/whatsapp/connect', dir)).status === 403 && (await call('POST', '/inbox/whatsapp/logout', acct)).status === 403)
const st = await call('PUT', '/inbox/settings', admin, { geminiKey: 'AIzaTESTKEY1234', groqKey: '', replies: false })
check('keys are saved and shown masked', st.data?.geminiKey === '••••1234' && st.data?.groqKey === null && st.data?.replies === false, J(st.data))
await call('PUT', '/inbox/settings', admin, { geminiKey: '', replies: true })
const chat = await db.waChat.create({ data: { jid: `9230${RUN}@s.whatsapp.net`, name: 'Yasin' } })
let wa = (await call('PATCH', `/inbox/whatsapp/chats/${chat.id}`, admin, { linked: true })).data
check('link a chat', wa?.chats?.find(c => c.id === chat.id)?.linked === true && !!wa.chats.find(c => c.id === chat.id).linkedAt)
wa = (await call('PATCH', `/inbox/whatsapp/chats/${chat.id}`, admin, { answers: true })).data
check('allow it to ask questions', wa?.chats?.find(c => c.id === chat.id)?.answers === true)
wa = (await call('PATCH', `/inbox/whatsapp/chats/${chat.id}`, admin, { linked: false })).data
check('unlinking switches questions off too', wa?.chats?.find(c => c.id === chat.id)?.answers === false)
const num = '923' + String(RUN).replace(/\D/g, '').slice(-9).padStart(9, '1')
wa = (await call('POST', '/inbox/whatsapp/chats', admin, { phone: `+${num.slice(0, 2)} ${num.slice(2)}` })).data
const byNum = wa?.chats?.filter(c => c.name === `+${num}`) ?? []
const again = ((await call('POST', '/inbox/whatsapp/chats', admin, { phone: `00${num}` })).data?.chats ?? []).filter(c => c.name === `+${num}`)
check('link a chat by its number, once', byNum.length === 1 && byNum[0].linked && !byNum[0].isGroup && again.length === 1 && again[0].id === byNum[0].id, J(byNum))
check('a short number or a non-Admin is refused', (await call('POST', '/inbox/whatsapp/chats', admin, { phone: '12345' })).status === 400 && (await call('POST', '/inbox/whatsapp/chats', dir, { phone: num })).status === 403)
check('refresh the chat list: Admin only, asks the worker', (await call('POST', '/inbox/whatsapp/refresh', dir)).status === 403 && (await call('POST', '/inbox/whatsapp/refresh', admin)).status < 300 && (await db.appSetting.findUnique({ where: { key: 'wa.refresh' } }))?.value === '1')
await db.appSetting.update({ where: { key: 'wa.refresh' }, data: { value: '' } })
check('worker status reported', typeof (await call('GET', '/inbox/whatsapp', admin)).data?.running === 'boolean')
await db.appSetting.upsert({ where: { key: 'wa.qr' }, update: { value: 'data:image/png;base64,TEST' }, create: { key: 'wa.qr', value: 'data:image/png;base64,TEST' } })
const waDir = (await call('GET', '/inbox/whatsapp', dir)).data
check('others see if it runs, never the QR or unlinked chats', typeof waDir?.running === 'boolean' && waDir.qr === null && waDir.phone === null && !waDir.chats.some(c => c.id === chat.id) && (await call('GET', '/inbox/whatsapp', admin)).data?.qr?.startsWith('data:'), J(waDir))
const counts = (await call('GET', '/inbox/counts', admin)).data
check('counts', counts?.posted >= 4 && typeof counts?.review === 'number', J(counts))

await db.$disconnect()
console.log(`TOTAL ${pass}/${pass + fail} passed`)
process.exit(fail ? 1 : 0)
