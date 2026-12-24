// What the check scripts expect to find in an otherwise empty LOCAL test database: the default chart of accounts, one of
// each kind of staff, and a client line with a DID. Run once after the migrations and the seed: node test/fixture.mjs
import { createRequire } from 'module'
import { randomBytes } from 'crypto'
const require = createRequire(import.meta.url)
require('reflect-metadata')
if (!/@localhost:5433\//.test(process.env.DATABASE_URL ?? '')) throw new Error('Local test database only.')
const { PrismaClient } = require('@prisma/client')
const { applyEncryption } = require('../dist/common/crypto/prisma-encryption.js')
const { hashSecret } = require('../dist/common/crypto/password.js')
const { AccountingService } = require('../dist/modules/accounting/accounting.service.js')
const db = applyEncryption(new PrismaClient())
const acc = new AccountingService(db)
if (!await db.account.count()) await acc.loadDefaults()
await acc.systemAccount('discountReceived')   // made on first use otherwise
// The checks put these settings back as they found them, so there must be something to find
await db.appSetting.upsert({ where: { key: 'accounting_settings' }, update: {}, create: { key: 'accounting_settings', value: '{}' } })
const password = await hashSecret(randomBytes(18).toString('base64url'))   // no one signs in as these
const STAFF = [
  ['D00001', 'DIRECTOR'], ['M00001', 'MANAGER', { managerType: 'QA Manager' }], ['M00002', 'MANAGER', { managerType: 'Floor Manager' }], ['M00003', 'MANAGER', { managerType: 'Accountant' }],
  ['I00001', 'IT'], ['S00001', 'SUPPORT'], ['A00001', 'AGENT', { agentType: 'Closer' }], ['A00002', 'AGENT', { agentType: 'Verifier' }], ['A00003', 'AGENT', { agentType: 'Verifier' }],
  ['A00004', 'AGENT', { agentType: 'Fronter' }], ['A00005', 'AGENT', { agentType: 'Self Closer' }], ['A00006', 'AGENT', { agentType: 'Closer', isActive: false }],
]
for (const [userCode, role, more = {}] of STAFF) await db.user.upsert({ where: { userCode }, update: {}, create: { userCode, role, password, displayName: `Test ${userCode}`, firstName: 'Test', lastName: userCode, ...more } })
if (!await db.client.count()) for (const [campaign, didCode] of [['Medicare', 'MD1'], ['Final Expense', 'FD1']]) {
  await db.company.create({ data: { name: `Test ${campaign} Company`, lines: { create: { lineName: 'Line 1', companyName: `Test ${campaign} Company`, campaign, didCode, saleType: 'CPA', rateOfSaleAmount: 40, cycleOfDay: 7 } } } })
}
console.log('fixture: ready')
await db.$disconnect()
