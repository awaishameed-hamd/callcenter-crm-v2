// Receivables and payables (QuickBooks flow) against the LOCAL API (port 4100) and LOCAL test database, never production.
// Run after `bash test/reset-db.sh`, `npx nest build` and starting the API: node test/ar-ap.e2e.mjs
const BASE = process.env.API ?? 'http://localhost:4100/api'
let pass = 0, fail = 0
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + extra}`) }
const J = x => JSON.stringify(x)?.slice(0, 400)
let T
const call = async (method, p, body) => {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...(T ? { Authorization: `Bearer ${T}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const j = await r.json().catch(() => ({}))
  return { status: r.status, data: j.data, message: j.message }
}
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.011
const RUN = Date.now().toString(36).slice(-4).toUpperCase()
const today = new Date().toISOString().slice(0, 10)
const plus = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }

T = (await call('POST', '/auth/login', { identifier: 'ADMIN', password: 'Admin@123' })).data?.accessToken
check('admin logs in', !!T)
const coa = await call('POST', '/accounting/accounts/load-defaults')
check('default chart loads (includes Undeposited Funds)', coa.status < 300 || /already/.test(coa.message ?? ''), J(coa))
const accounts = (await call('GET', '/accounting/accounts?perPage=500')).data
const list = Array.isArray(accounts) ? accounts : accounts?.data ?? []
const acc = name => list.find(a => a.accountName === name)?.id
const INCOME = acc('Call Center Services Income'), BANK = acc('Main Bank Account - PKR'), RENT = acc('Office Rent'), INTEREST = acc('Interest Income'), UF = acc('Undeposited Funds')
check('accounts found', INCOME && BANK && RENT && INTEREST && UF, J(list.map(a => a.accountName)))
const balance = async id => (await call('GET', `/accounting/accounts/${id}/balance`)).data?.balance
const tbBalanced = async () => {
  const tb = (await call('GET', '/accounting/tb')).data
  const rows = tb?.rows ?? tb?.accounts ?? tb ?? []
  const d = rows.reduce?.((s, r) => s + Number(r.totalDebit ?? r.debit ?? 0), 0), c = rows.reduce?.((s, r) => s + Number(r.totalCredit ?? r.credit ?? 0), 0)
  return near(d, c)
}

// ── People ──
const cust = (await call('POST', '/accounting/parties', { name: `Centerfield ${RUN}`, type: 'customer', currency: 'PKR', termsDays: 30 })).data
const usd  = (await call('POST', '/accounting/parties', { name: `US Client ${RUN}`, type: 'customer', currency: 'USD', termsDays: 15 })).data
const vend = (await call('POST', '/accounting/parties', { name: `Landlord ${RUN}`, type: 'supplier', currency: 'PKR', termsDays: 7 })).data
check('customer, USD customer and vendor created', cust?.id && usd?.id && vend?.id && usd.currency === 'USD' && cust.termsDays === 30)

// ── Invoices ──
const invoice = (party, amount, extra = {}) => call('POST', '/accounting/vouchers', { formType: 'invoice', date: today, currency: party.currency, partyId: party.id, lines: [{ accountId: INCOME, amount, description: 'Services' }], ...extra })
const inv1 = (await invoice(cust, 100000)).data, inv2 = (await invoice(cust, 50000)).data
check('invoice: due date from terms, total kept', inv1?.dueDate?.slice(0, 10) === plus(today, 30) && near(inv1.total, 100000), J(inv1))
check('invoice needs a customer', (await call('POST', '/accounting/vouchers', { formType: 'invoice', date: today, currency: 'PKR', lines: [{ accountId: INCOME, amount: 5 }] })).status === 422)
check('invoice in the wrong currency for the customer is refused', (await invoice(usd, 10, { currency: 'PKR' })).status === 422)

let centre = (await call('GET', '/accounting/centre/customers')).data
let row = centre.parties.find(p => p.id === cust.id)
check('customer centre: open 150,000', near(row?.open, 150000) && near(row?.balance, 150000), J(row))
check('money bar: 150,000 not due', near(centre.summary.notDue.amount, 150000) && centre.summary.notDue.count === 2, J(centre.summary))

// ── Receive payment into Undeposited Funds ──
const open = (await call('GET', `/accounting/open-items/customers/${cust.id}`)).data
check('open items: both invoices, oldest due first', open.documents.length === 2, J(open))
check('overpaying an invoice is refused', (await call('POST', '/accounting/receive-payment', { partyId: cust.id, date: today, amount: 200000, applications: [{ targetId: inv1.id, amount: 100001 }] })).status === 422)
check('applying more than received is refused', (await call('POST', '/accounting/receive-payment', { partyId: cust.id, date: today, amount: 10, applications: [{ targetId: inv1.id, amount: 20 }] })).status === 422)
const rp1 = (await call('POST', '/accounting/receive-payment', { partyId: cust.id, date: today, amount: 120000, method: 'Bank transfer', reference: 'TT-1',
  applications: [{ targetId: inv1.id, amount: 100000 }, { targetId: inv2.id, amount: 20000 }] })).data
check('payment recorded', !!rp1?.id, J(rp1))
let detail = (await call('GET', `/accounting/centre/customers/${cust.id}`)).data
const st = num => detail.transactions.find(t => t.number === num)
check('invoice 1 Paid, invoice 2 Partially paid (30,000 open)', st(inv1.voucherNumber)?.status === 'Paid' && st(inv2.voucherNumber)?.status === 'Partially paid' && near(st(inv2.voucherNumber).open, 30000), J(detail.transactions.map(t => [t.number, t.status, t.open])))
check('payment is Undeposited', st(rp1.voucherNumber)?.status === 'Undeposited')
check('Undeposited Funds holds 120,000', near(await balance(UF), 120000))
check('statement runs to 30,000', near(detail.statement[0]?.balance, 30000) && near(detail.totals.balance, 30000), J(detail.statement))
let und = (await call('GET', '/accounting/undeposited')).data
check('undeposited list has the payment', und.some(u => u.id === rp1.id && near(u.amountPkr, 120000)), J(und))

// ── Bank deposit: the payment, an invoice picked straight in, and other money ──
const dep = await call('POST', '/accounting/deposits', { bankAccountId: BANK, date: today, paymentIds: [rp1.id], invoices: [{ targetId: inv2.id, amount: 30000 }], lines: [{ accountId: INTEREST, amount: 5000, description: 'Profit on account' }] })
check('deposit recorded', dep.status < 300, J(dep))
check('bank +155,000, Undeposited Funds back to 0', near(await balance(BANK), 155000) && near(await balance(UF), 0))
detail = (await call('GET', `/accounting/centre/customers/${cust.id}`)).data
check('invoice 2 Paid through the deposit (payment created for it)', st(inv2.voucherNumber)?.status === 'Paid' && detail.transactions.filter(t => t.type === 'RP').every(t => t.status === 'Deposited'), J(detail.transactions.map(t => [t.number, t.status])))
check('customer balance 0', near(detail.totals.balance, 0))
check('a deposit with nothing in it is refused', (await call('POST', '/accounting/deposits', { bankAccountId: BANK, date: today })).status === 422)
check('the same payment cannot be deposited twice', (await call('POST', '/accounting/deposits', { bankAccountId: BANK, date: today, paymentIds: [rp1.id] })).status === 422)

// ── Reversals keep the chain consistent ──
check('a deposited payment cannot be reversed before its deposit', (await call('POST', `/accounting/vouchers/${rp1.id}/reverse`)).status === 422)
check('an invoice with payments cannot be reversed', (await call('POST', `/accounting/vouchers/${inv1.id}/reverse`)).status === 422)
check('reversing the deposit', (await call('POST', `/accounting/vouchers/${dep.data.id}/reverse`)).status < 300)
und = (await call('GET', '/accounting/undeposited')).data
check('its payments are back in Undeposited Funds', und.length === 2 && near(await balance(UF), 150000) && near(await balance(BANK), 0), J(und))
check('reversing the payment', (await call('POST', `/accounting/vouchers/${rp1.id}/reverse`)).status < 300)
detail = (await call('GET', `/accounting/centre/customers/${cust.id}`)).data
check('invoice 1 open again (100,000), invoice 2 still settled by the deposit payment', st(inv1.voucherNumber)?.status === 'Open' && near(st(inv1.voucherNumber).open, 100000) && near(st(inv2.voucherNumber).open, 20000), J(detail.transactions.map(t => [t.number, t.status, t.open])))
check('trial balance balances', await tbBalanced())

// ── Foreign currency: exchange gain on settlement ──
const uInv = (await invoice(usd, 1000, { currency: 'USD', exchangeRate: 280 })).data
check('USD invoice booked at 280 (AR 280,000)', near(uInv?.lines?.find(l => Number(l.debitPkr) > 0)?.debitPkr, 280000), J(uInv?.lines))
const gainBefore = await balance(acc('Exchange Gain'))
const uPay = (await call('POST', '/accounting/receive-payment', { partyId: usd.id, date: today, amount: 1000, exchangeRate: 285, applications: [{ targetId: uInv.id, amount: 1000 }] })).data
check('USD payment at 285: exchange gain 5,000', near((await balance(acc('Exchange Gain'))) - gainBefore, 5000))
detail = (await call('GET', `/accounting/centre/customers/${usd.id}`)).data
check('USD customer settled, statement in dollars', near(detail.totals.balance, 0) && near(detail.statement.at(-1)?.charge, 1000), J(detail.statement))
check('USD payment without a rate is refused', (await call('POST', '/accounting/receive-payment', { partyId: usd.id, date: today, amount: 10 })).status === 422)
// Credit first, invoice later: apply then take off
const adv = (await call('POST', '/accounting/receive-payment', { partyId: usd.id, date: today, amount: 500, exchangeRate: 290 })).data
const uInv2 = (await invoice(usd, 500, { currency: 'USD', exchangeRate: 280 })).data
check('unapplied payment shows as credit', near((await call('GET', `/accounting/centre/customers/${usd.id}`)).data.totals.credit, 500))
const g1 = await balance(acc('Exchange Gain'))
check('applying the credit later', (await call('POST', `/accounting/payments/${adv.id}/apply`, { applications: [{ targetId: uInv2.id, amount: 500 }] })).status < 300)
check('…books the 5,000 gain then', near((await balance(acc('Exchange Gain'))) - g1, 5000))
detail = (await call('GET', `/accounting/centre/customers/${usd.id}`)).data
const appId = detail.transactions.find(t => t.id === uInv2.id)?.links?.[0]?.applicationId
check('taking it off the invoice', (await call('DELETE', `/accounting/applications/${appId}`)).status < 300)
check('…undoes the gain and reopens the invoice', near(await balance(acc('Exchange Gain')), g1) && near((await call('GET', `/accounting/centre/customers/${usd.id}`)).data.totals.open, 500))
check('currency of a customer with transactions cannot change', (await call('PUT', `/accounting/parties/${usd.id}`, { name: usd.name, type: 'customer', currency: 'PKR' })).status === 422)
check('trial balance still balances', await tbBalanced())

// ── Bills and Pay Bills ──
const bill = (await call('POST', '/accounting/vouchers', { formType: 'bill', date: today, currency: 'PKR', partyId: vend.id, lines: [{ accountId: RENT, amount: 40000, description: 'December rent' }] })).data
check('bill: due in 7 days', bill?.dueDate?.slice(0, 10) === plus(today, 7), J(bill))
check('paying bills from Undeposited Funds is refused', (await call('POST', '/accounting/pay-bills', { paymentAccountId: UF, date: today, applications: [{ targetId: bill.id, amount: 1 }] })).status === 422)
const paid = await call('POST', '/accounting/pay-bills', { paymentAccountId: BANK, date: today, method: 'Cheque', reference: 'CHQ-77', applications: [{ targetId: bill.id, amount: 25000 }] })
check('pay bills', paid.status < 300 && paid.data?.length === 1, J(paid))
const vc = (await call('GET', '/accounting/centre/vendors')).data
check('vendor centre: 15,000 still owed', near(vc.parties.find(p => p.id === vend.id)?.balance, 15000), J(vc.parties))
const ap = (await call('GET', '/accounting/reports/ap-ageing')).data
check('AP ageing: 15,000 current', ap.rows.some(r => r.voucherNumber === bill.voucherNumber && near(r.outstanding, 15000) && r.bucket === 'current'), J(ap))
const ar = (await call('GET', '/accounting/reports/ar-ageing')).data
check('AR ageing lists open invoices in rupees', ar.rows.some(r => r.voucherNumber === inv1.voucherNumber && near(r.outstanding, 100000)), J(ar))
const dash = (await call('GET', '/accounting/dashboard')).data
check('dashboard: invoices, bills, banks, P&L', dash?.invoices?.notDue && dash?.bills && dash.banks.some(b => b.id === BANK) && typeof dash.pnl.net === 'number', J(dash))
const month = dash?.trend?.at(-1)
check('dashboard: 12-month trend ends this month with its income', dash?.trend?.length === 12 && month.income === dash.pnl.income && month.expenses === dash.pnl.expenses, J(dash?.trend))
const aged = (dash?.receivablesAgeing ?? []).reduce((s, b) => s + b.amount, 0)
const openAr = dash?.invoices ? dash.invoices.overdue.amount + dash.invoices.notDue.amount : -1
check('dashboard: receivables ageing adds up to the open invoices', Math.abs(aged - openAr) < 0.01, J({ aged, openAr }))
check('dashboard: top customers and last month', dash?.topCustomers?.length > 0 && typeof dash.lastMonth?.net === 'number', J(dash?.topCustomers))
check('trial balance balances at the end', await tbBalanced())

console.log(`\nTOTAL ${pass}/${pass + fail} passed`)
process.exit(fail ? 1 : 0)
