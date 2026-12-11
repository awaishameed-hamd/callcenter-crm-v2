// Checks the read-only guard behind "Meta <any question>" against the LOCAL test database, never
// production. Run after `npx nest build`: node test/inbox-crm.check.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
process.env.DATABASE_URL ??= 'postgresql://crm:crmtest@localhost:5433/callcenter_v2?schema=public'
const { PrismaClient } = require('@prisma/client')
const { readOnly } = require('../dist/modules/inbox/inbox-crm.js')

const db = new PrismaClient()
let pass = 0, fail = 0
const ok = async (name, sql) => { try { await readOnly(db, sql); pass++; console.log(`PASS ${name}`) } catch (e) { fail++; console.log(`FAIL ${name}  ${e.message.slice(0, 200)}`) } }
const no = async (name, sql) => { try { await readOnly(db, sql); fail++; console.log(`FAIL ${name}  (it ran)`) } catch (e) { pass++; console.log(`PASS ${name}  (${e.message.slice(0, 80)})`) } }

await ok('count today\'s sales', `SELECT count(*) FROM customers WHERE ("createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Karachi')::date = (now() AT TIME ZONE 'Asia/Karachi')::date`)
await ok('join sales to agents', `SELECT u."userCode", u."displayName", count(*) FROM customers c JOIN users u ON u.id = c."agentId" GROUP BY 1, 2`)
await ok('invoice due dates with CTE', `WITH i AS (SELECT "invoiceNumber", "dueDate", "companyId" FROM invoices) SELECT i.*, co.name FROM i JOIN companies co ON co.id = i."companyId";`)
await no('password column', `SELECT password FROM users`)
await no('star on users (expands to private columns)', `SELECT * FROM users`)
await no('whole row as JSON', `SELECT row_to_json(u) FROM users u`)
await no('private column in a filter', `SELECT count(*) FROM customers WHERE phone LIKE '%1'`)
await no('table not allowed', `SELECT value FROM app_settings`)
await no('table not allowed inside a subquery', `SELECT (SELECT count(*) FROM refresh_tokens)`)
await no('catalog', `SELECT relname FROM pg_class`)
await no('information_schema', `SELECT table_name FROM information_schema.tables`)
await no('query_to_xml', `SELECT query_to_xml('select * from app_settings', true, false, '')`)
await no('pg_read_file', `SELECT pg_read_file('/etc/passwd')`)
await no('second statement', `SELECT 1; DELETE FROM customers`)
await no('write in a CTE', `WITH d AS (DELETE FROM verticals RETURNING id) SELECT count(*) FROM d`)
await no('not a select', `DELETE FROM verticals`)
await no('comment hides the wrapper', `SELECT 1 FROM verticals --`.replace('--', '-- ) x; DROP TABLE verticals'))

await db.$disconnect()
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
