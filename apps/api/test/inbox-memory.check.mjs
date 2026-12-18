// What a WhatsApp entry learns from past ones, and the codes dimensions get. LOCAL test database only; everything is
// rolled back. Run after `npx nest build`: node test/inbox-memory.check.mjs
import { createRequire } from 'module'
import * as crypto from 'crypto'
const require = createRequire(import.meta.url)
process.env.DATABASE_URL ??= 'postgresql://crm:crmtest@localhost:5433/callcenter_v2?schema=public'
if (!process.env.DATABASE_URL.includes('localhost')) throw new Error('Local test database only.')
const { PrismaClient } = require('@prisma/client')
const core = require('../dist/modules/inbox/inbox-core.js')
const { DimensionsService } = require('../dist/modules/accounting/dimensions.service.js')

let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + JSON.stringify(extra)}`) }

const pk = core.purposeKey
check('the same purpose in another month', pk('Internet bill Nov 2026, 5,000') === pk('internet bill December'))
check('another purpose is different', pk('food') !== pk('salary'))
check('"marketing" is not March', pk('marketing') === 'marketing')
check('a month alone, or nothing, says no purpose', pk('November 2026') === null && pk(null) === null)

const db = new PrismaClient(), UNDO = new Error('undo')
await db.$transaction(async tx => {
  const [BANK, SALPAY, FOOD, SNACKS] = await Promise.all(['122000001-1', '352000001', '595000001', '595000005'].map(accountCode => tx.account.findFirstOrThrow({ where: { accountCode } })))
  const run = crypto.randomUUID().slice(0, 8), hammad = `Hammad ${run}`
  // A read receipt; `code`: the account the AI chose. posted: as the accountant left it
  const read = async (payee, text, code, { amount = 20000, posted = null, ...ai } = {}) => {
    const item = await tx.inboxItem.create({ data: { messageId: crypto.randomUUID(), chatJid: 'x@g.us', chatName: 'Test', senderName: 'Test', kind: 'image', receivedAt: new Date(), text } })
    const p = await core.applyProposal(tx, item.id, { direction: 'payment', amount, payee, paymentAccountCode: BANK.accountCode, lines: [{ accountCode: code, amount }], confidence: 1, ...ai })
    if (posted) await tx.inboxItem.update({ where: { id: item.id }, data: { status: 'posted', lines: { deleteMany: {}, create: [{ accountId: posted.id, amount, sort: 0 }] } } })
    return p
  }
  const is = (p, a, source) => p.lines.length === 1 && p.lines[0].accountId === a.id && p.source === source

  const food = `zfood ${run}`
  const first = await read(hammad, `Salary ${run} Adnan`, SALPAY.accountCode, { posted: SALPAY })
  check('nothing known yet: the AI chooses', is(first, SALPAY, 'ai'), first)
  const f1 = await read(hammad, food, FOOD.accountCode)
  check('"food" to someone last paid a salary stays food', is(f1, FOOD, 'ai'), f1)
  await read(hammad, food, FOOD.accountCode, { posted: SNACKS })   // the accountant moved it to another account
  const f2 = await read(hammad, `${food} December 2026`, FOOD.accountCode)
  check('next time the corrected account is used', is(f2, SNACKS, 'memory'), f2)
  const f3 = await read(`Someone ${run}`, food, FOOD.accountCode)
  check('for another payee with the same words too', is(f3, SNACKS, 'memory'), f3)
  const s2 = await read(hammad, `Salary ${run} Bilal`, FOOD.accountCode, { similarTo: first.id })
  check('a past entry the AI finds alike is used when the words are new', is(s2, SALPAY, 'memory'), s2)
  const n = await read(hammad, null, FOOD.accountCode)
  check('no caption: what this payee went to last time', is(n, SNACKS, 'memory'), n)

  const dims = new DimensionsService(tx), name = `Auto ${run}`
  for (const [kind, prefix] of [['location', 'LOC'], ['costCentre', 'CC'], ['project', 'PRJ'], ['service', 'SRV']]) {
    const extra = kind === 'project' ? { status: 'active' } : {}
    const a = await dims.create(kind, { name, ...extra }), b = await dims.create(kind, { name, ...extra, code: '' })
    const no = r => Number(new RegExp(`^${prefix}-(\\d{3,})$`).exec(r.code)?.[1])
    check(`${kind} codes follow on`, no(a) >= 1 && no(b) === no(a) + 1, [a.code, b.code])
  }
  throw UNDO
}, { timeout: 60000 }).catch(e => { if (e !== UNDO) throw e })
await db.$disconnect()
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
