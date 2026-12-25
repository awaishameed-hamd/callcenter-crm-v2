// The audit trail in plain words (user, 2026-12-25): no stored code or id ever reaches the screen. No database.
// Run after `npx nest build`: node test/audit-words.check.mjs
import assert from 'assert'
import { createRequire } from 'module'
const { fieldsOf, idsIn, titleOf, summaryOf, amountOf, lineChanges } = createRequire(import.meta.url)('../dist/modules/accounting/audit-words.js')

const id = c => `c${c.repeat(24)}`, [ALI, RENT, BANK, TARIQ] = ['a', 'b', 'd', 'e'].map(id)
const names = new Map([[ALI, 'Ali Raza'], [RENT, 'Office Rent'], [BANK, 'JS Bank'], [TARIQ, 'Tariq Traders'], ['payroll_item_fine', 'Fine']])
const row = (entity, action, before, after) => ({ id: 1n, txid: 1n, at: new Date(), user_id: null, entity, entity_id: 'x', group_id: 'x', action, before, after })
const say = r => { const t = titleOf(r, names); return [t.kind, t.name, summaryOf(r, fieldsOf(r, names), t.name), amountOf(r)] }

// The row the user saw as raw code: one person's payroll adjustment
const pay = row('payroll_runs', 'update', { month: '2026-12', overrides: {} , updatedAt: 1 }, { month: '2026-12', overrides: { [ALI]: { held: false, excluded: false, unpaidDays: 2 } }, updatedAt: 2 })
assert.deepEqual(say(pay), ['Payroll', 'December 2026', 'Ali Raza, Unpaid days: 2', ''])
assert.deepEqual(idsIn(pay), [ALI])

const bill = { voucherNumber: 'BILL-2026-00012', voucherType: 'BILL', total: 4500, currency: 'PKR', exchangeRate: 1, dueDate: '2026-12-20', partyId: TARIQ, memo: 'December rent', status: 'posted', isAdjusting: false, payload: null, createdById: ALI }
assert.deepEqual(say(row('vouchers', 'insert', null, bill)), ['Bill', 'BILL-2026-00012', 'Tariq Traders; December rent', '4,500.00'])
const said = say(row('vouchers', 'update', bill, { ...bill, dueDate: '2026-12-31', total: 5000, memo: null }))[2].split('; ').sort()
assert.deepEqual(said, ['Due date: 20 Dec 2026 to 31 Dec 2026', 'Memo removed: December rent', 'Total: 4,500.00 to 5,000.00'])
assert.equal(amountOf(row('vouchers', 'insert', null, { ...bill, currency: 'USD' })), 'USD 4,500.00')

// Settings are kept as text; their switches read as words
assert.deepEqual(say(row('app_settings', 'update', { key: 'accounting_settings', value: '{"lockDate":null,"fbr":{"on":false}}' }, { key: 'accounting_settings', value: '{"lockDate":"2026-11-30","fbr":{"on":true}}' })), ['Settings', 'Accounting', 'Books locked up to: 30 Nov 2026; FBR, Switched on: No to Yes', ''])

// A private field is named, never shown, whether it was stored encrypted or not
const phone = fieldsOf(row('accounting_parties', 'update', { name: 'X', phone: 'enc:k1:abc' }, { name: 'X', phone: '03001234567' }), names)
assert.deepEqual(phone, [{ key: 'phone', label: 'Phone', before: 'Hidden', after: 'Hidden' }])
// An id nobody can name any more
assert.equal(fieldsOf(row('accounts', 'update', { parentId: null }, { parentId: id('z') }), names)[0].after, 'A deleted record')

// An edit writes every line again: the unchanged one pairs with itself, the changed one with its account, a dropped one stays visible
names.set(id('f'), 'Alpha').set(id('g'), 'Beta')
const line = (action, accountId, debitPkr, creditPkr, description = '', projectId = null) => ({ ...row('voucher_lines', action, null, null), [action === 'delete' ? 'before' : 'after']: { accountId, debitPkr, creditPkr, description, projectId } })
assert.deepEqual(lineChanges([line('delete', RENT, 4000, 0, 'Rent', id('g')), line('delete', ALI, 500, 0), line('delete', BANK, 0, 4500), line('insert', RENT, 4500, 0, 'Rent, December', id('f')), line('insert', BANK, 0, 4500)], names), [
  { account: 'Office Rent', description: 'Rent, December', was: 'Rent', more: 'Project: Beta to Alpha', before: [4000, 0], after: [4500, 0] },
  { account: 'JS Bank', description: '', was: null, more: '', before: [0, 4500], after: [0, 4500] },
  { account: 'Ali Raza', description: '', was: null, more: '', before: [500, 0], after: null },
])
console.log('audit words ok')
