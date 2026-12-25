// @ts-nocheck
'use client'

// Accounting Settings, in a bar on top laid out as Excel's (user, 2026-12-25): the company, the books and their entries,
// tax and FBR, fixed assets, and the records (imports and the audit trail). A switch, box or list in the bar is kept as
// soon as it is set; what needs more than one box opens a small popup with its own Save.

import { useEffect, useState } from 'react'
import DataTable from '@/components/ui/DataTable'
import StyledSelect from '@/components/ui/StyledSelect'
import { PrimaryButton, PlusIcon, FilterBar, FilterPills, FilterSearch, FilterCount } from '@/components/ui/PageChrome'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'
import { RibbonPage, SettingsList, ListPop, Pop, PopField, PopCheck, popInput, popNote, popLink, useSaid, RI } from '@/components/ui/Ribbon'
import { P, fmt, AccHeader } from './shared'
import { get, post, put, errText, F, Chip, loadAccSettings, useAccounts, todayPk, useAccSettings } from './arShared'
import { METHOD_OPTS } from './AssetPanel'
import { uploadFile, fileHref } from '@/lib/storage'
import { loadBrand, logoOf } from '@/lib/brand'
import { useAuth } from '@/contexts/AuthContext'
import { goAccounting, accountingMenu, setAccountingMenu } from '@/lib/accountingNav'
import { METHOD_LABEL as INVOICE_METHOD } from '@/components/invoices/invoiceShared'
import { PROVINCES, SALE_TYPES } from './fbrShared'
import { Codes } from './TaxTab'
import { WhtSections } from './WhtSections'
import { FbrInvoices, FbrRegistration } from './FbrTab'
import { ImportsTab } from './ImportsTab'
import { AuditTab } from './AuditTab'

const NAVY = P.navyGr, TEAL = P.tealGr
const REG = { ppe: 'Fixed assets', intangible: 'Intangibles', investment: 'Investment property' }
const METHOD_LABEL = Object.fromEntries(METHOD_OPTS.map(o => [o.value, o.label]))
const MONTHS = Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: new Date(2024, i, 1).toLocaleString('en-US', { month: 'long' }) }))
const longDate = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }) : '')

/** The things of the bar that are screens of their own, with their own heading, filter bar and table. */
const SCREENS = { codes: Codes, sections: WhtSections, 'fbr-invoices': FbrInvoices, 'fbr-registration': FbrRegistration, classes: Classes, rooms: Rooms, runs: Runs, imports: ImportsTab, audit: AuditTab }
/** Other screens and old links ask for a popup by its key: it opens over its tab */
const POPUPS = ['company', 'menu', 'security', 'lock', 'currencies', 'fbr']

/** `page`: a tab, a screen or a popup of the bar, the first tab without one; `n` changes on every pick, so picking a thing again starts it afresh. */
export function SettingsTab({ page, n }) {
  const { user } = useAuth()
  const boss = user?.role === 'ADMIN' || user?.role === 'DIRECTOR'   // only they move the lock date, the two-step rule and FBR
  const [s, setS] = useState(null), [pop, setPop] = useState(null), [said, say] = useSaid()
  useEffect(() => { get('/accounting/settings').then(setS).catch(e => say({ bad: true, text: errText(e) })) }, [])
  useEffect(() => { setPop(POPUPS.includes(page) ? page : null) }, [page, n])

  /** Only what is sent changes */
  async function save(b) {
    const x = await put('/accounting/settings', b)
    setS(x); setAccountingMenu(x); loadAccSettings(true); loadBrand(true); say({ text: 'Saved' })
  }
  const set = (b) => save(b).catch(e => say({ bad: true, text: errText(e) }))
  const open = (key) => () => setPop(key)
  const go = (key) => () => goAccounting('settings', key)
  const only = boss ? '' : ' Only an admin or director can change this.'

  const tabs = !s ? [] : [
    { key: 'company-tab', name: 'Company', groups: [
      { name: 'Profile', items: [{ key: 'company', kind: 'big', label: 'Company Profile', width: 84, picture: <img src={logoOf(s.logoKey)} alt="" style={{ maxWidth: 46, maxHeight: 29, objectFit: 'contain' }} />, onClick: open('company'), shows: s.companyName,
        words: 'logo name address phone email ntn strn', note: 'Name, logo, address, contacts and tax numbers. Printed on invoices, pay slips, statements, emails and asset tags.' }] },
      { name: 'Papers', items: [{ key: 'thanks', kind: 'big', label: 'Closing Line', icon: RI.doc, tone: '#1E5AA8', onClick: open('thanks'), shows: s.thanksLine ?? 'None', note: 'The line at the foot of invoices, statements and other papers, after the company name.' }] },
      { name: 'Sidebar', items: [{ key: 'menu', kind: 'big', label: 'Accounting Menu', icon: RI.list, onClick: open('menu'), shows: `${accountingMenu(s).shown.length} sections`, note: 'Which sections the sidebar lists under Accounting, and in what order.' }] },
      { name: 'Security', items: [{ key: 'security', kind: 'big', label: 'Two-step Sign-in', icon: RI.shield, tone: '#15803D', disabled: !boss, onClick: open('security'), shows: s.require2fa ? 'Required' : 'Optional', note: `A code from an authenticator app after the password, for admins, directors and accountants.${only}` }] },
    ] },
    { key: 'books', name: 'Books and Entries', groups: [
      { name: 'Period', items: [
        { key: 'frequency', kind: 'pick', label: 'Reporting period', at: s.frequency, onSet: v => set({ frequency: v }), options: [['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['yearly', 'Yearly']].map(([value, label]) => ({ value, label })), note: 'Depreciation and amortisation post by themselves at the end of each period.' },
        { key: 'yearStart', kind: 'pick', label: 'Year starts in', at: s.yearStart, onSet: v => set({ yearStart: Number(v) }), options: MONTHS, note: 'The first month of the financial year. “This year” and “this quarter” on every report go by it.' },
      ] },
      { name: 'Closed books', items: [{ key: 'lock', kind: 'big', label: 'Books Lock', icon: RI.lock, tone: '#B45309', disabled: !boss, onClick: open('lock'), shows: s.lockDate ? `Locked up to ${longDate(s.lockDate)}${s.lockedBy ? `, by ${s.lockedBy}` : ''}` : 'Open', note: `Nothing dated on or before the lock date can be added, changed or deleted.${only}` }] },
      { name: 'Columns on entries', items: [['useLocations', 'Locations', 'Offices'], ['useProjects', 'Projects', 'Projects'], ['useCostCentres', 'Cost centres', 'Cost centres']].map(([k, label, about]) => (
        { key: k, kind: 'check', label, on: s[k], onSet: v => set({ [k]: v }), note: `${about} on entries, bills and invoices. Switched off, what is already tagged stays tagged.` })) },
      { name: 'Money', items: [{ key: 'currencies', kind: 'big', label: 'Currencies', icon: RI.coins, tone: '#B7791F', onClick: open('currencies'), shows: s.currencies.join(', '), note: 'What entries, customers and vendors may use. PKR is the books’ own currency.' }] },
      { name: 'Lists', items: [
        { key: 'paymentMethods', label: 'Payment Methods', icon: RI.card, onClick: open('paymentMethods'), shows: s.paymentMethods.join(', '), note: 'On receipts, bill payments and deposits.' },
        { key: 'paymentTerms', label: 'Payment Terms', icon: RI.calendar, tone: '#1E5AA8', onClick: open('paymentTerms'), shows: s.paymentTerms.map(d => (d ? `${d} days` : 'On receipt')).join(', '), note: 'How long a customer or vendor has to pay.' },
        { key: 'creditReasons', label: 'Credit Note Reasons', icon: RI.undo, tone: '#15803D', onClick: open('creditReasons'), shows: s.creditReasons.join(', '), note: 'Why an amount is taken off what a customer owes.' },
        { key: 'debitReasons', label: 'Debit Note Reasons', icon: RI.undo, tone: '#B45309', onClick: open('debitReasons'), shows: s.debitReasons.join(', '), note: 'Why an amount is taken off what we owe a vendor.' },
      ] },
      { name: 'Days', items: [
        { key: 'reminderDays', kind: 'num', label: 'Payment reminder after', at: s.reminderDays, empty: 'Off', min: 1, max: 90, unit: 'days', onSet: v => set({ reminderDays: v }), note: 'One email to the customer, this many days after an invoice falls due. Empty: no automatic reminders.' },
        { key: 'matchDays', kind: 'num', label: 'Match bank lines within', at: s.matchDays, min: 0, max: 60, unit: 'days', onSet: v => set({ matchDays: v }), note: 'A bank line and an entry of the same amount this many days apart are offered as one.' },
      ] },
      { name: 'Client invoices', items: [
        { key: 'invoiceDays', kind: 'num', label: 'Due after', at: s.invoiceDays, min: 0, max: 365, unit: 'days', onSet: v => set({ invoiceDays: v }), words: 'client invoice due', name: 'Client invoice due after', note: 'The due date a new client invoice starts with.' },
        { key: 'invoiceMethods', label: 'Client Payment Methods', icon: RI.card, onClick: open('invoiceMethods'), shows: s.invoiceMethods.map(m => INVOICE_METHOD[m] ?? m).join(', '), note: 'How clients pay their invoices, in Invoicing.' },
      ] },
    ] },
    { key: 'tax', name: 'Tax and FBR', groups: [
      { name: 'Entries', items: [{ key: 'taxEnabled', kind: 'check', label: 'Tax on entries', on: s.taxEnabled, onSet: v => set({ taxEnabled: v }), words: 'sales tax withholding', note: 'Adds the Tax column and Amounts are to entries, and withholding to payments and receipts.' }] },
      { name: 'Rates', items: [
        { key: 'codes', kind: 'big', label: 'Sales Tax Codes', icon: RI.percent, active: page === 'codes', onClick: go('codes'), note: 'Each sales tax with its rate and accounts.' },
        { key: 'sections', kind: 'big', label: 'Withholding Sections', icon: RI.percent, tone: '#6D28D9', width: 78, active: page === 'sections', onClick: go('sections'), note: 'Each income tax section with its rates.' },
      ] },
      { name: 'FBR digital invoicing', items: [
        { key: 'fbr', kind: 'big', label: 'FBR Setup', icon: RI.key, tone: '#B45309', disabled: !boss, onClick: open('fbr'), shows: s.fbr.on ? `On, ${s.fbr.mode === 'production' ? 'live' : 'sandbox'}` : 'Off', words: 'token sandbox province hs code', note: `Sends invoices to FBR and prints its number, QR code and logo on them.${only}` },
        { key: 'fbr-invoices', kind: 'big', label: 'FBR Invoices', icon: RI.doc, active: page === 'fbr-invoices', onClick: go('fbr-invoices'), note: 'What was sent to FBR and what it answered.' },
        { key: 'fbr-registration', kind: 'big', label: 'FBR Registration', icon: RI.shield, tone: '#15803D', width: 78, active: page === 'fbr-registration', onClick: go('fbr-registration'), note: 'What FBR asks for before it gives a live token.' },
      ] },
    ] },
    { key: 'fixed', name: 'Fixed Assets', first: 'classes', groups: [
      { name: 'Register', items: [
        { key: 'classes', kind: 'big', label: 'Asset Classes', icon: RI.cube, active: page === 'classes', onClick: go('classes') },
        { key: 'rooms', kind: 'big', label: 'Asset Locations', icon: RI.pin, tone: '#B45309', active: page === 'rooms', onClick: go('rooms') },
        { key: 'opening', kind: 'big', label: 'Opening Register', icon: RI.book, tone: '#1E5AA8', onClick: () => goAccounting('assets', 'opening'), hint: 'The assets the business already held when the books started' },
      ] },
      { name: 'Depreciation', items: [{ key: 'runs', kind: 'big', label: 'Depreciation Runs', icon: RI.clock, tone: '#6D28D9', width: 84, active: page === 'runs', onClick: go('runs') }] },
      { name: 'Investment property', items: [{ key: 'ipModel', kind: 'pick', label: 'Model', at: s.ipModel, width: 130, onSet: v => set({ ipModel: v }), words: 'investment property ias 40', options: [{ value: 'cost', label: 'Cost model' }, { value: 'fair_value', label: 'Fair value model' }], hint: 'IAS 40.30. Fair value: changes go to profit or loss and nothing is depreciated. Cost: depreciated as fixed assets, fair value noted.' }] },
    ] },
    { key: 'data', name: 'Data and Records', first: 'imports', groups: [
      { name: 'Bring in', items: [{ key: 'imports', kind: 'big', label: 'Imports', icon: RI.upload, active: page === 'imports', onClick: go('imports') }] },
      { name: 'Records', items: [{ key: 'audit', kind: 'big', label: 'Audit Trail', icon: RI.clock, tone: '#B7791F', active: page === 'audit', onClick: go('audit') }] },
    ] },
  ]
  const at = tabs.find(t => t.key === page) ?? tabs.find(t => t.groups.some(g => g.items.some(i => i.key === page))) ?? tabs[0]
  const shown = SCREENS[page] ? page : at?.first, Screen = SCREENS[shown]
  const close = () => setPop(null)
  const list = (key, title, more = {}) => pop === key && <ListPop title={title} list={s[key]} onClose={close} onSave={v => save({ [key]: v })} {...more} />
  return (
    <RibbonPage bare title="Settings" onBack={() => (window.history.length > 1 ? window.history.back() : goAccounting('home'))} find="Find a setting" at={shown ?? at?.key} tabs={tabs} tab={at?.key} onTab={k => goAccounting('settings', tabs.find(t => t.key === k).first ?? k)} right={said}>
      {Screen ? <Screen key={`${shown}${n}`} /> : at && <SettingsList tab={at} id={`acc-settings-${at.key}`} />}
      {s && pop === 'company' && <CompanyPop s={s} onSave={save} onClose={close} />}
      {s && pop === 'menu' && <MenuPop s={s} onSave={save} onClose={close} />}
      {s && pop === 'thanks' && <ThanksPop s={s} onSave={save} onClose={close} />}
      {s && boss && pop === 'security' && <SecurityPop s={s} onSave={save} onClose={close} />}
      {s && boss && pop === 'lock' && <LockPop current={s.lockDate} onSave={save} onClose={close} />}
      {s && boss && pop === 'fbr' && <FbrPop s={s} onSave={save} onClose={close} />}
      {s && <>
        {list('currencies', 'Currencies', { note: 'A currency in use cannot be removed.', fixed: c => c === 'PKR', placeholder: 'Three letter code, for example AED',
          clean: t => { if (!/^[A-Za-z]{3}$/.test(t)) throw new Error('Use the three letter code, for example AED.'); return t.toUpperCase() } })}
        {list('paymentMethods', 'Payment Methods', { note: 'Entries already saved keep the method they have.' })}
        {list('invoiceMethods', 'Client Payment Methods', { note: 'Payments already saved keep the method they have.', named: m => !!INVOICE_METHOD[m], show: m => INVOICE_METHOD[m] ?? m })}
        {list('paymentTerms', 'Payment Terms', { note: '0 is due on receipt.', suffix: 'days', placeholder: 'Days, for example 90', sort: (a, b) => a - b,
          clean: t => { if (!/^\d{1,3}$/.test(t) || Number(t) > 365) throw new Error('Type days from 0 to 365.'); return Number(t) } })}
        {list('creditReasons', 'Credit Note Reasons', { fixed: r => ['Bad debt', 'Invoice reversal'].includes(r) })}
        {list('debitReasons', 'Debit Note Reasons', { fixed: r => r === 'Bill reversal' })}
      </>}
    </RibbonPage>
  )
}

const two = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 10px' }
const plain = { margin: 0, fontSize: 12.5, lineHeight: 1.45, color: NAVY, fontFamily: F }

// ── Company profile: logo, name, address, contacts, tax numbers ───────────────
function CompanyPop({ s, onSave, onClose }) {
  const [v, setV] = useState(() => Object.fromEntries(['companyName', 'address', 'phone', 'email', 'ntn', 'strn', 'logoKey'].map(k => [k, s[k]])))
  const [up, setUp] = useState(false), [err, setErr] = useState('')
  const set = (p) => setV(x => ({ ...x, ...p }))
  async function pick(f) {
    if (!f) return
    if (!/^image\/(png|jpe?g|webp)$/.test(f.type)) { setErr('Use a PNG, JPG or WebP picture.'); return }
    if (f.size > 2 * 1024 * 1024) { setErr('Keep the logo under 2 MB.'); return }
    setUp(true); setErr('')
    try { const u = await uploadFile(f, 'accounting'); set({ logoKey: u.url }) } catch (e) { setErr(errText(e)) } finally { setUp(false) }
  }
  const field = (k, l, max, span = 1) => <PopField label={l} span={span}><input value={v[k] ?? ''} maxLength={max} onChange={e => set({ [k]: e.target.value })} style={popInput} /></PopField>
  return (
    <Pop title="Company Profile" width={500} onClose={onClose} onSave={() => onSave(v)} disabled={up || !v.companyName?.trim()}>
      <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ width: 104, display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label title="Change the logo" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 104, height: 84, borderRadius: 6, border: `1px dashed ${TEAL}`, background: '#F5FAFB', cursor: 'pointer', overflow: 'hidden', padding: 6 }}>
            <img src={v.logoKey ? fileHref(v.logoKey) : '/logo.png'} alt="Company logo" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', opacity: up ? 0.4 : 1 }} />
            <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => { pick(e.target.files?.[0]); e.target.value = '' }} />
          </label>
          <span style={popNote}>{up ? 'Uploading…' : 'Click to change'}</span>
          {v.logoKey && <button type="button" onClick={() => set({ logoKey: null })} style={{ ...popLink('#B91C1C'), fontSize: 11.5, textAlign: 'left' }}>Use Metavoice’s logo</button>}
        </div>
        <div style={{ ...two, flex: 1, minWidth: 260 }}>
          {field('companyName', 'Company name', 120, 2)}
          {field('address', 'Address', 300, 2)}
          {field('phone', 'Phone', 40)}{field('email', 'Email', 120)}
          {field('ntn', 'NTN', 30)}{field('strn', 'STRN', 30)}
        </div>
      </div>
      {err && <p style={{ ...plain, color: '#B91C1C' }}>{err}</p>}
      <p style={popNote}>The logo and name show on invoices, pay slips, statements, asset tags, emails and the sign-in page.</p>
    </Pop>
  )
}

function ThanksPop({ s, onSave, onClose }) {
  const [v, setV] = useState(s.thanksLine ?? '')
  return (
    <Pop title="Closing Line" onClose={onClose} onSave={() => onSave({ thanksLine: v })}>
      <input value={v} maxLength={200} autoFocus aria-label="Closing line" onChange={e => setV(e.target.value)} style={popInput} />
      <p style={popNote}>Prints as: {[s.companyName, v.trim()].filter(Boolean).join('. ')}</p>
    </Pop>
  )
}

function SecurityPop({ s, onSave, onClose }) {
  const [on, setOn] = useState(s.require2fa)
  return (
    <Pop title="Two-step Sign-in" onClose={onClose} onSave={() => onSave({ require2fa: on })} disabled={on === s.require2fa}>
      <PopCheck on={on} onChange={setOn}>Required for admins, directors and accountants</PopCheck>
      <p style={popNote}>{s.require2fa && !on ? 'Switched off, a stolen password alone can open their accounts, unless they turned it on themselves.' : 'A code from an authenticator app on the phone is needed after the password. Each person turns it on from their profile.'}</p>
    </Pop>
  )
}

// ── Books lock: set, move or clear ────────────────────────────────────────────
function LockPop({ current, onSave, onClose }) {
  const [d, setD] = useState(current ?? ''), [open, setOpen] = useState(false)
  return (
    <Pop title="Books Lock" width={350} onClose={onClose} onSave={() => onSave({ lockDate: open ? null : d })} saveLabel={open ? 'Unlock All' : 'Lock'} disabled={!open && (!d || d === current)}>
      <PopField label="Lock everything dated on or before"><input type="date" value={d} max={todayPk()} disabled={open} onChange={e => setD(e.target.value)} style={{ ...popInput, width: 160, opacity: open ? 0.5 : 1 }} /></PopField>
      {current && <PopCheck on={open} onChange={setOpen}>Unlock all the books</PopCheck>}
      <p style={popNote}>{open ? 'Every entry can be added, changed and deleted again.' : d ? `Entries, payroll and depreciation dated up to ${longDate(d)} cannot be added, changed or deleted until the date is moved back.` : 'Pick the last day of the month you closed.'}</p>
    </Pop>
  )
}

// ── FBR digital invoicing ─────────────────────────────────────────────────────
function FbrPop({ s, onSave, onClose }) {
  const [v, setV] = useState(s.fbr), set = (p) => setV(x => ({ ...x, ...p }))
  const field = (k, l, ph) => <PopField label={l}><input value={v[k] ?? ''} placeholder={ph} onChange={e => set({ [k]: e.target.value })} style={popInput} /></PopField>
  return (
    <Pop title="FBR Setup" width={460} onClose={onClose} onSave={() => onSave({ fbr: v })}>
      <PopCheck on={v.on} onChange={on => set({ on })}>Send invoices to FBR and print its number, QR code and logo on them</PopCheck>
      <div style={two}>
        <PopField label="FBR system"><StyledSelect compact value={v.mode} onChange={mode => set({ mode })} options={[{ value: 'sandbox', label: 'Sandbox, for tests' }, { value: 'production', label: 'Live' }]} /></PopField>
        <PopField label="Your province"><StyledSelect compact value={v.province ?? ''} onChange={province => set({ province: province || null })} options={PROVINCES} placeholder="Choose" /></PopField>
        <PopField label="Usual sale type" span={2}><StyledSelect compact value={v.saleType} onChange={saleType => set({ saleType })} options={SALE_TYPES} /></PopField>
        {field('hsCode', 'Usual HS code', '9815.6000')}{field('uom', 'Usual unit', '')}
        {field('scenario', 'Sandbox scenario', 'SN019')}{field('salaryCode', 'FBR code for salaries', 'From FBR’s template')}
      </div>
      <Tokens />
    </Pop>
  )
}

/** The tokens are saved on their own and never shown again. */
function Tokens() {
  const [at, setAt] = useState(null), [typed, setTyped] = useState({}), [busy, setBusy] = useState(''), [err, setErr] = useState('')
  useEffect(() => { get('/accounting/fbr/tokens').then(setAt).catch(e => setErr(errText(e))) }, [])
  async function save(mode) {
    setBusy(mode); setErr('')
    try { setAt(await put('/accounting/fbr/tokens', { mode, token: typed[mode] })); setTyped(t => ({ ...t, [mode]: '' })) } catch (e) { setErr(errText(e)) } finally { setBusy('') }
  }
  return (
    <div style={{ ...two, paddingTop: 8, borderTop: '1px solid #D3E1E6' }}>
      {[['sandbox', 'Sandbox token'], ['production', 'Live token']].map(([k, l]) => (
        <PopField key={k} label={`${l}${at ? (at[k] ? `, saved ${longDate(String(at[k]).slice(0, 10))}` : ', not saved yet') : ''}`}>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="password" autoComplete="new-password" value={typed[k] ?? ''} onChange={e => setTyped(t => ({ ...t, [k]: e.target.value }))} placeholder={at?.[k] ? 'New one, to replace it' : 'Paste it here'} aria-label={l} style={popInput} />
            <button type="button" onClick={() => save(k)} disabled={!typed[k]?.trim() || !!busy} style={{ ...popLink(), opacity: typed[k]?.trim() ? 1 : 0.4 }}>{busy === k ? 'Saving…' : 'Save'}</button>
          </div>
        </PopField>
      ))}
      <p style={{ ...popNote, gridColumn: 'span 2' }}>FBR gives the tokens in IRIS once this system and its internet address are registered there.</p>
      {err && <p style={{ ...plain, gridColumn: 'span 2', color: '#B91C1C' }}>{err}</p>}
    </div>
  )
}

// ── Accounting menu: the sections in the sidebar's submenu, in order; one not ticked is left off it ──
function MenuPop({ s, onSave, onClose }) {
  const [rows, setRows] = useState(() => { const { shown, hidden } = accountingMenu(s); return [...shown.map(x => ({ ...x, on: true })), ...hidden.map(x => ({ ...x, on: false }))] })
  const [drag, setDrag] = useState(null)
  const move = (from, to) => { if (from === to || to < 0 || to >= rows.length) return; const l = [...rows]; l.splice(to, 0, ...l.splice(from, 1)); setRows(l) }
  const btn = (off) => ({ border: 'none', background: 'none', padding: '0 3px', fontSize: 10, color: off ? '#C9DDE2' : TEAL, cursor: off ? 'default' : 'pointer' })
  return (
    <Pop title="Accounting Menu" width={330} onClose={onClose} disabled={!rows.some(r => r.on)} onSave={() => onSave({ menu: rows.filter(r => r.on).map(r => r.key), menuHidden: rows.filter(r => !r.on).map(r => r.key) })}>
      <p style={popNote}>For everyone who has Accounting. Drag a line to move it. One not ticked still opens from Accounting Home.</p>
      <div style={{ border: '1px solid #D3E1E6', borderRadius: 5, maxHeight: 400, overflowY: 'auto' }}>
        {rows.map((x, i) => (
          <div key={x.key} draggable onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', x.key); setDrag(x.key) }} onDragEnd={() => setDrag(null)}
            onDragOver={e => { if (drag) e.preventDefault() }} onDrop={e => e.preventDefault()} onDragEnter={() => { if (drag) move(rows.findIndex(y => y.key === drag), i) }}
            style={{ display: 'flex', alignItems: 'center', height: 24, padding: '0 8px', cursor: 'grab', background: drag === x.key ? '#E0F2F4' : '#fff' }}>
            <span style={{ flex: 1 }}><PopCheck on={x.on} onChange={on => setRows(rows.map(y => (y === x ? { ...y, on } : y)))}>{x.label}</PopCheck></span>
            <button type="button" aria-label={`Move ${x.label} up`} disabled={i === 0} onClick={() => move(i, i - 1)} style={btn(i === 0)}>▲</button>
            <button type="button" aria-label={`Move ${x.label} down`} disabled={i === rows.length - 1} onClick={() => move(i, i + 1)} style={btn(i === rows.length - 1)}>▼</button>
          </div>
        ))}
      </div>
    </Pop>
  )
}

const under = { margin: '8px 0 0', fontSize: 12, color: TEAL }   // the line under a table

// ── Asset classes ─────────────────────────────────────────────────────────────
function Classes() {
  const [rows, setRows] = useState(null), [edit, setEdit] = useState(null), [reg, setReg] = useState('all'), [q, setQ] = useState('')
  const load = () => get('/accounting/fixed-assets/classes').then(setRows).catch(() => setRows([]))
  useEffect(() => { load() }, [])
  const list = (rows ?? []).filter(r => (reg === 'all' || r.register === reg) && `${r.accountCode} ${r.accountName}`.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <>
      <AccHeader title="Asset Classes" />
      <FilterBar>
        <FilterPills value={reg} onChange={setReg} options={[['all', 'All'], ...Object.entries(REG)]} />
        <FilterSearch value={q} onChange={setQ} placeholder="Class or code" />
        <FilterCount>{list.length} {list.length === 1 ? 'class' : 'classes'}</FilterCount>
      </FilterBar>
      <DataTable id="far-classes" rows={list} loading={!rows} rowKey={r => r.accountId} minWidth={1150} onRowClick={r => setEdit(r)} rowStyle={() => ({ cursor: 'pointer' })}
        emptyText="No asset classes in the chart of accounts yet."
        columns={[
          { key: 'n', label: '#', width: 46, align: 'center', resizable: false, render: (_, i) => i + 1 },
          { key: 'accountCode', label: 'Code', width: 110, render: r => r.accountCode },
          { key: 'accountName', label: 'Class', width: 200, render: r => r.accountName },
          { key: 'register', label: 'Register', width: 130, render: r => REG[r.register] },
          { key: 'accDepName', label: 'Accumulated depreciation', width: 230, render: r => r.accDepName ?? <span style={{ color: TEAL }}>Made when first used</span> },
          { key: 'expenseName', label: 'Charged to', width: 220, render: r => r.expenseName ?? <span style={{ color: TEAL }}>Made when first used</span> },
          { key: 'model', label: 'Model', width: 110, align: 'center', render: r => ({ cost: 'Cost', revaluation: 'Revaluation', fair_value: 'Fair value' })[r.model] },
          { key: 'method', label: 'Method', width: 150, render: r => METHOD_LABEL[r.method] },
          { key: 'life', label: 'Life or rate', width: 110, align: 'center', render: r => (r.method === 'wdv' ? (r.rate ? `${r.rate}%` : '') : r.lifeMonths ? `${r.lifeMonths} months` : '') },
          { key: 'assets', label: 'Assets', width: 80, align: 'center', render: r => r.assets },
        ]} />
      <p style={under}>Every cost account under Property, Plant & Equipment, Intangible Assets and Investment Properties is a class. Click one to set its accounts, model and the method new assets start with. Opening Register brings in the assets the business already held when the books started.</p>
      {edit && <ClassPopup c={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />}
    </>
  )
}

function ClassPopup({ c, onClose, onSaved }) {
  const { all } = useAccounts()
  const [v, setV] = useState({ accDepAccountId: c.accDepAccountId ?? '', expenseAccountId: c.expenseAccountId ?? '', model: c.model, method: c.method, lifeMonths: c.lifeMonths ?? '', rate: c.rate ?? '', transferSurplus: c.transferSurplus })
  const set = (p) => setV(x => ({ ...x, ...p }))
  const accDeps = all.filter(a => a.level3 && a.level3 !== 'Cost' && a.level4 !== 'Cost' && ['Property, Plant & Equipment', 'Intangible Assets', 'Concession Assets', 'Investment Properties'].includes(a.level3) && /accumulated/i.test(`${a.level4} ${a.accountName}`))
  const expenses = all.filter(a => a.accountType === 'expense')
  const word = c.register === 'intangible' ? 'mortisation' : ''
  async function save() {
    await put(`/accounting/fixed-assets/classes/${c.accountId}`, { ...v, accDepAccountId: v.accDepAccountId || null, expenseAccountId: v.expenseAccountId || null, lifeMonths: v.lifeMonths ? Number(v.lifeMonths) : null, rate: v.rate ? Number(v.rate) : null })
    onSaved()
  }
  return (
    <Pop title={`${c.accountName}, ${REG[c.register]}`} width={440} onClose={onClose} onSave={save}>
      <PopField label={`Accumulated ${word ? `a${word}` : 'depreciation'} account`}><StyledSelect compact value={v.accDepAccountId} onChange={x => set({ accDepAccountId: x })} placeholder="Made when first used" options={accDeps.map(a => ({ value: a.id, label: a.accountName, code: a.accountCode }))} /></PopField>
      <PopField label={`${word ? `A${word}` : 'Depreciation'} charged to`}><StyledSelect compact value={v.expenseAccountId} onChange={x => set({ expenseAccountId: x })} placeholder="Made when first used" options={expenses.map(a => ({ value: a.id, label: a.accountName, code: a.accountCode }))} /></PopField>
      <div style={two}>
        {c.register !== 'investment' && <PopField label="Model (IAS 16.29)"><StyledSelect compact value={v.model} onChange={x => set({ model: x })} options={[{ value: 'cost', label: 'Cost' }, { value: 'revaluation', label: 'Revaluation' }]} /></PopField>}
        <PopField label="New assets start with"><StyledSelect compact value={v.method} onChange={x => set({ method: x })} options={METHOD_OPTS} /></PopField>
        {v.method === 'wdv'
          ? <PopField label="Rate % a year"><input value={v.rate} onChange={e => set({ rate: e.target.value.replace(/[^\d.]/g, '') })} style={{ ...popInput, textAlign: 'right' }} /></PopField>
          : v.method !== 'none' && <PopField label="Useful life (months)"><input value={v.lifeMonths} onChange={e => set({ lifeMonths: e.target.value.replace(/\D/g, '') })} style={{ ...popInput, textAlign: 'right' }} /></PopField>}
      </div>
      {v.model === 'revaluation' && <PopCheck on={v.transferSurplus} onChange={transferSurplus => set({ transferSurplus })}>Move the surplus to retained earnings as the asset is used (IAS 16.41)</PopCheck>}
    </Pop>
  )
}

// ── Asset locations: rooms and areas, under an office when there are several ──
function Rooms() {
  const useLocations = useAccSettings()?.useLocations !== false
  const [rows, setRows] = useState(null), [offices, setOffices] = useState([]), [edit, setEdit] = useState(null), [q, setQ] = useState('')
  const menu = useRowMenu()
  const load = () => Promise.all([get('/accounting/fixed-assets/sub-locations'), get('/accounting/dimensions/locations')])
    .then(([s, o]) => { setRows(s ?? []); setOffices((o?.data ?? o ?? []).filter(x => x.isActive !== false)) }).catch(() => setRows([]))
  useEffect(() => { load() }, [])
  const multi = useLocations && offices.length > 1
  const office = (id) => offices.find(o => o.id === id)?.name ?? ''
  const list = (rows ?? []).filter(r => `${r.name} ${multi ? office(r.locationId) : ''}`.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => (multi ? office(a.locationId).localeCompare(office(b.locationId)) : 0) || a.name.localeCompare(b.name))
  const toggle = async (r) => { await put(`/accounting/fixed-assets/sub-locations/${r.id}`, { name: r.name, locationId: r.locationId, isActive: !r.isActive }); load() }
  return (
    <>
      <AccHeader title="Asset Locations" actions={<PrimaryButton onClick={() => setEdit({ name: '', locationId: '' })}><PlusIcon /> Add Location</PrimaryButton>} />
      <FilterBar>
        <FilterSearch value={q} onChange={setQ} placeholder={multi ? 'Location or office' : 'Location'} width={240} />
        <FilterCount>{list.length} {list.length === 1 ? 'location' : 'locations'}</FilterCount>
      </FilterBar>
      <DataTable id="far-rooms" rows={list} loading={!rows} rowKey={r => r.id} minWidth={560} emptyText="No asset locations yet."
        onRowContextMenu={(e, r) => menu.open(e, r)} rowStyle={r => ({ cursor: 'context-menu', ...(r.isActive ? {} : { opacity: 0.55 }) })}
        columns={[
          { key: 'n', label: '#', width: 46, align: 'center', resizable: false, render: (_, i) => i + 1 },
          ...(multi ? [{ key: 'office', label: 'Office', width: 200, render: r => office(r.locationId) }] : []),
          { key: 'name', label: 'Location', width: 260, render: r => r.name },
          { key: 'status', label: 'Status', width: 100, align: 'center', render: r => <Chip tone={r.isActive ? ['#166534', '#DCFCE7'] : [NAVY, '#E3E9F3']}>{r.isActive ? 'Active' : 'Disabled'}</Chip> },
        ]} />
      <p style={under}>{multi ? 'Rooms and areas inside each office (HR office, Admin office, Hall), kept apart from the offices themselves.' : 'Rooms and areas where assets sit (HR office, Admin office, CEO office, Hall).'}</p>
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[
        { label: 'Edit', onClick: () => setEdit(menu.menu.row) },
        menu.menu.row.isActive ? { label: 'Disable', tone: 'warn', onClick: () => toggle(menu.menu.row) } : { label: 'Enable', tone: 'ok', onClick: () => toggle(menu.menu.row) },
      ]} />}
      {edit && <RoomPopup r={edit} offices={multi ? offices : []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />}
    </>
  )
}

function RoomPopup({ r, offices, onClose, onSaved }) {
  const [v, setV] = useState({ name: r.name ?? '', locationId: r.locationId ?? '' })
  async function save() {
    const body = { name: v.name, locationId: offices.length ? v.locationId || null : r.locationId ?? null, isActive: r.isActive ?? true }
    r.id ? await put(`/accounting/fixed-assets/sub-locations/${r.id}`, body) : await post('/accounting/fixed-assets/sub-locations', body)
    onSaved()
  }
  return (
    <Pop title={r.id ? 'Edit Location' : 'Add Location'} width={320} onClose={onClose} onSave={save} disabled={!v.name.trim() || (offices.length > 0 && !v.locationId)}>
      {offices.length > 0 && <PopField label="Office"><StyledSelect compact value={v.locationId} onChange={x => setV(p => ({ ...p, locationId: x }))} options={offices.map(o => ({ value: o.id, label: o.name }))} /></PopField>}
      <PopField label="Location"><input value={v.name} autoFocus onChange={e => setV(p => ({ ...p, name: e.target.value }))} placeholder="For example HR office" style={popInput} /></PopField>
    </Pop>
  )
}

// ── Depreciation runs ─────────────────────────────────────────────────────────
function Runs() {
  const [d, setD] = useState(null), [busy, setBusy] = useState(false), [msg, setMsg] = useState(''), [err, setErr] = useState('')
  const load = () => get('/accounting/fixed-assets/runs').then(setD).catch(() => setD({ rows: [], due: [] }))
  useEffect(() => { load() }, [])
  async function postDue() {
    setBusy(true); setErr(''); setMsg('')
    try { const r = await post('/accounting/fixed-assets/runs'); setMsg(r.posted.length ? `Posted ${r.posted.length} period${r.posted.length === 1 ? '' : 's'}.` : 'Nothing was due.'); load() }
    catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const due = d?.due ?? []
  return (
    <>
      <AccHeader title="Depreciation Runs" actions={due.length > 0 && <PrimaryButton onClick={postDue} disabled={busy}>{busy ? 'Posting…' : `Post ${due.length} Due Period${due.length === 1 ? '' : 's'}`}</PrimaryButton>} />
      <FilterBar>
        <span style={{ padding: '4px 8px', fontSize: 12, fontWeight: 600, color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{due.length ? `Due now: ${due.join(', ')}. They also post by themselves overnight.` : 'Every finished period is posted. The next posts by itself the night after the period ends.'}</span>
        <FilterCount>{d?.rows?.length ?? 0} {d?.rows?.length === 1 ? 'run' : 'runs'}</FilterCount>
      </FilterBar>
      {err && <p style={{ color: '#DC2626', fontSize: 12.5 }}>{err}</p>}
      {msg && <p style={{ color: '#16A34A', fontSize: 12.5, fontWeight: 700 }}>{msg}</p>}
      <DataTable id="far-runs" rows={d?.rows ?? []} loading={!d} rowKey={r => r.periodEnd} minWidth={620} emptyText="No runs yet."
        columns={[
          { key: 'n', label: '#', width: 46, align: 'center', resizable: false, render: (_, i) => i + 1 },
          { key: 'periodEnd', label: 'Period end', width: 120, align: 'center', render: r => r.periodEnd },
          { key: 'voucherNumber', label: 'Voucher', width: 140, render: r => r.voucherNumber ?? 'Nothing due' },
          { key: 'amount', label: 'Charged', width: 140, align: 'right', render: r => fmt(r.amount) },
          { key: 'postedAt', label: 'Posted on', width: 170, align: 'center', render: r => new Date(r.postedAt).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) },
        ]} />
    </>
  )
}
