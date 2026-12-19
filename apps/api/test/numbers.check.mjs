// IDs and voucher numbers: the shapes, the old short IDs still signing in, and counting on past the zeros.
// node test/numbers.check.mjs   (a test database: everything is undone)
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { PrismaClient } = require('@prisma/client')
const { cleanCode, staffCode } = require('../dist/common/utils/staff-code')
const { AccountingService } = require('../dist/modules/accounting/accounting.service')
const { UsersService } = require('../dist/modules/users/users.service')
if (!process.env.DATABASE_URL?.includes('localhost')) throw new Error('test database only')

let bad = 0
const is = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`) }

is('old and short IDs are the same person', ['A001', 'a1', ' A00001 ', 'M003', 'd0001', 'i001', 'ADMIN', 'A12X', 'A100000'].map(cleanCode), ['A00001', 'A00001', 'A00001', 'M0003', 'D0001', 'I0001', 'ADMIN', 'A12X', 'A100000'])
is('IDs run on past the zeros', [staffCode('M', 9999), staffCode('M', 10000), staffCode('A', 100000)], ['M9999', 'M10000', 'A100000'])

const db = new PrismaClient(), UNDO = new Error('undo')
await db.$transaction(async tx => {
  const acc = Object.create(AccountingService.prototype), next = (t, y) => acc.nextNumber(tx, t, y)
  is('each type starts at 1 every year', [await next('JV', 2091), await next('JV', 2091), await next('JV', 2092), await next('BPV', 2091)], ['JV-2091-00001', 'JV-2091-00002', 'JV-2092-00001', 'BPV-2091-00001'])
  await tx.voucherSequence.updateMany({ where: { voucherType: 'JV', fiscalYear: 2091 }, data: { lastNumber: 99999 } })
  is('and runs on past 99999', await next('JV', 2091), 'JV-2091-100000')

  const users = new UsersService(tx), make = (userCode, role) => tx.user.create({ data: { userCode, role, displayName: 'x', password: 'x' } })
  await make('M9999', 'MANAGER'); is('the manager after M9999', (await users.nextCode('MANAGER')).code, 'M10000')
  await make('M10000', 'MANAGER'); is('and the one after that', (await users.nextCode('MANAGER')).code, 'M10001')
  await make('A99999', 'SUPPORT'); is('an ID held under another role is not given again', (await users.nextCode('AGENT')).code, 'A100000')
  throw UNDO
}, { timeout: 30000 }).catch(e => { if (e !== UNDO) throw e })
await db.$disconnect()
console.log(bad ? `${bad} failed` : 'all passed'); process.exit(bad ? 1 : 0)
