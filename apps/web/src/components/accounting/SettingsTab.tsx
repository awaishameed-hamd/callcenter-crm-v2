// @ts-nocheck
'use client'

// Accounting Settings (user, 2026-12-23), in groups under a second sidebar (user, 2026-12-25): the company, the books and
// their entries, tax, FBR, fixed assets, and the records (imports and the audit trail). What is switched or typed here is
// kept while moving between pages, until Save Settings.

import { useEffect, useState } from 'react'
import DataTable from '@/components/ui/DataTable'
import StyledSelect from '@/components/ui/StyledSelect'
import { PrimaryButton, SecondaryButton, PlusIcon, FilterBar, FilterPills, FilterSearch, FilterCount } from '@/components/ui/PageChrome'
import { DialogShell, DialogHead, dialogBtn } from '@/components/ui/DeleteConfirm'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'
import { P, fmt, AccHeader } from './shared'
import { get, post, put, errText, F, inputStyle, labelStyle, Chip, loadAccSettings, useAccounts } from './arShared'
import { METHOD_OPTS } from './AssetPanel'
import { uploadFile, fileHref } from '@/lib/storage'
import { useAuth } from '@/contexts/AuthContext'
import { goAccounting, accountingMenu, setAccountingMenu } from '@/lib/accountingNav'
import { todayPk, useAccSettings } from './arShared'
import { PROVINCES, SALE_TYPES } from './fbrShared'
import { SecondBar } from './SecondBar'
import { Codes } from './TaxTab'
import { WhtSections } from './WhtSections'
import { FbrInvoices, FbrRegistration } from './FbrTab'
import { ImportsTab } from './ImportsTab'
import { AuditTab } from './AuditTab'

const NAVY = P.navyGr, TEAL = P.tealGr
const lab = { ...labelStyle, color: TEAL }
const box = { ...inputStyle, padding: '6px 9px', fontSize: 12.5 }
const REG = { ppe: 'Fixed assets', intangible: 'Intangibles', investment: 'Investment property' }
const METHOD_LABEL = Object.fromEntries(METHOD_OPTS.map(o => [o.value, o.label]))

const GROUPS = [
  { title: 'Company', items: [['company', 'Company Profile'], ['menu', 'Accounting Menu'], ['security', 'Sign-in Security']] },
  { title: 'Books and Entries', items: [['period', 'Period and Lock'], ['dimensions', 'Dimensions'], ['currencies', 'Currencies'], ['reminders', 'Payment Reminders']] },
  { title: 'Tax', items: [['tax', 'Tax on Entries'], ['codes', 'Sales Tax Codes'], ['sections', 'Withholding Sections']] },
  { title: 'FBR', items: [['fbr', 'FBR Setup'], ['fbr-invoices', 'FBR Invoices'], ['fbr-registration', 'FBR Registration']] },
  { title: 'Fixed Assets', items: [['classes', 'Asset Classes'], ['rooms', 'Asset Locations'], ['property', 'Investment Property'], ['runs', 'Depreciation Runs']] },
  { title: 'Data and Records', items: [['imports', 'Imports'], ['audit', 'Audit Trail']] },
].map(g => ({ ...g, items: g.items.map(([key, name]) => ({ key, name })) }))
const PAGES = GROUPS.flatMap(g => g.items)
/** The pages that are screens of their own, with their own heading, filter bar and table. */
const SCREENS = { codes: Codes, sections: WhtSections, 'fbr-invoices': FbrInvoices, 'fbr-registration': FbrRegistration, classes: Classes, rooms: Rooms, runs: Runs, imports: ImportsTab, audit: AuditTab }

/** One setting: what it is on the left, its control on the right; `full`: the control takes the whole width under it. */
const Row = ({ label, note = null, full = false, children }) => (
  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px 28px', padding: '14px 18px' }}>
    <div style={{ flex: full ? '1 1 100%' : '1 1 300px', minWidth: 0 }}>
      <div style={{ fontSize: 13, fontWeight: 800, color: NAVY }}>{label}</div>
      {note && <p style={{ margin: '2px 0 0', fontSize: 12, lineHeight: 1.45, color: NAVY, maxWidth: full ? undefined : 560 }}>{note}</p>}
    </div>
    <div style={full ? { flex: '1 1 100%', minWidth: 0 } : { maxWidth: '100%' }}>{children}</div>
  </div>
)
const text = { margin: 0, fontSize: 13, color: NAVY }

/** Two to four choices as pills: navy when chosen */
function Choice({ value, onChange, options }) {
  return (
    <div style={{ display: 'inline-flex', gap: 2, background: '#fff', border: `1px solid ${P.border}`, borderRadius: 8, padding: 3 }}>
      {options.map(([v, l]) => (
        <button key={String(v)} type="button" onClick={() => onChange(v)}
          style={{ border: 'none', cursor: 'pointer', padding: '5px 14px', borderRadius: 6, fontSize: 12, fontWeight: 700, fontFamily: F, background: value === v ? NAVY : 'transparent', color: value === v ? '#fff' : NAVY }}>{l}</button>
      ))}
    </div>
  )
}

/** `page`: the page asked for, the first without one; `n` changes on every pick, so picking a page again starts it afresh. */
export function SettingsTab({ page, n }) {
  const { user } = useAuth()
  const boss = user?.role === 'ADMIN' || user?.role === 'DIRECTOR'   // only they move the lock date and the two-step rule
  const [s, setS] = useState(null), [saved, setSaved] = useState(null)
  const [msg, setMsg] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [locking, setLocking] = useState(false)
  useEffect(() => { get('/accounting/settings').then(x => { setS(x); setSaved(x) }).catch(e => setErr(errText(e))) }, [])
  const at = PAGES.find(p => p.key === page) ?? PAGES[0], Screen = SCREENS[at.key]
  useEffect(() => setMsg(''), [at.key])
  const set = (p) => { setS(x => ({ ...x, ...p })); setMsg('') }
  const dirty = s && saved && JSON.stringify(s) !== JSON.stringify(saved)
  async function save() {
    setBusy(true); setErr('')
    try { const x = await put('/accounting/settings', s); setS(x); setSaved(x); setMsg('Saved.'); setAccountingMenu(x); loadAccSettings(true) }
    catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const saveBtn = dirty && <PrimaryButton onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save Settings'}</PrimaryButton>
  const problem = err && <p style={{ margin: '0 0 8px', color: '#DC2626', fontSize: 12.5 }}>{err}</p>
  return (
    <SecondBar title="Settings" find="Find a setting" groups={GROUPS} value={at.key} direct={!!page} onPick={k => goAccounting('settings', k)}
      footer={Screen && dirty ? <>{problem}{saveBtn}</> : null}>
      {Screen ? <Screen key={`${at.key}${n}`} /> : (
        <>
          <AccHeader title={at.name} actions={saveBtn} />
          {problem}
          {msg && <p style={{ margin: '0 0 8px', color: '#16A34A', fontSize: 12.5, fontWeight: 700 }}>{msg}</p>}
          {s && (
            <div className="divide-y divide-[#E0DDD5]" style={{ maxWidth: 1000, background: '#fff', borderRadius: 14, border: `1px solid ${P.border}`, boxShadow: '0 1px 6px rgba(19,46,87,0.05)', fontFamily: F }}>
              {at.key === 'company' && <Row full label="Company details" note="Printed on invoices, statements and asset tags."><Company s={s} set={set} /></Row>}
              {at.key === 'menu' && (
                <Row full label="Sections in the sidebar" note="What the sidebar lists under Accounting, for everyone who has Accounting. Drag a row, or use its arrows, to move it. A section taken off the menu still opens from Accounting Home.">
                  <MenuPicker s={s} set={set} />
                </Row>
              )}
              {at.key === 'security' && (
                <Row label="Two-step sign-in for admins, directors and accountants" note="A code from an authenticator app on the phone is needed after the password. Each person turns it on from their profile.">
                  {boss
                    ? <Choice value={s.require2fa} onChange={v => set({ require2fa: v })} options={[[true, 'Required'], [false, 'Optional']]} />
                    : <p style={text}>{s.require2fa ? 'Required.' : 'Optional.'} Only an admin or director can change this.</p>}
                </Row>
              )}
              {at.key === 'period' && <>
                <Row label="Reporting period" note="Depreciation and amortisation post by themselves at the end of each period, dated its last day.">
                  <Choice value={s.frequency} onChange={v => set({ frequency: v })} options={[['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['yearly', 'Yearly']]} />
                </Row>
                <Row label="Books lock" note="Nothing dated on or before the lock date can be added, changed or deleted, by anyone or anything. Lock each month once it is closed.">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                    <p style={text}>
                      {saved.lockDate
                        ? <>Locked up to <b>{longDate(saved.lockDate)}</b>{saved.lockedBy ? <>, by {saved.lockedBy} on {longDate(saved.lockedAt?.slice(0, 10))}</> : null}.</>
                        : 'The books are open.'}
                      {!boss && ' Only an admin or director can move the lock date.'}
                    </p>
                    {boss && <PrimaryButton onClick={() => setLocking(true)}>{saved.lockDate ? 'Change Lock Date' : 'Lock Books'}</PrimaryButton>}
                  </div>
                </Row>
              </>}
              {at.key === 'dimensions' && [['useLocations', 'Locations', 'The offices.'], ['useProjects', 'Projects', ''], ['useCostCentres', 'Cost centres', '']].map(([k, l, about]) => (
                <Row key={k} label={l} note={`${about} Switched off, it shows on no entry, bill or invoice. What is already tagged stays tagged.`.trim()}>
                  <Choice value={s[k]} onChange={v => set({ [k]: v })} options={[[true, 'On'], [false, 'Off']]} />
                </Row>
              ))}
              {at.key === 'currencies' && (
                <Row full label="Currencies in use" note="What entries, customers and vendors may use. PKR is the books' own currency. A currency in use cannot be removed.">
                  <Currencies list={s.currencies ?? ['PKR']} onChange={currencies => set({ currencies })} />
                </Row>
              )}
              {at.key === 'reminders' && (
                <Row label="Days after the due date" note="An email reminder goes once to the customer for each invoice this many days after it falls due, at 10 in the morning. Invoices already late when this is switched on are left to you. Empty: no automatic reminders. A reminder can always be sent by right-clicking an invoice.">
                  <input type="number" min={1} max={90} step={1} value={s.reminderDays ?? ''} placeholder="Off" aria-label="Days after the due date"
                    onChange={e => set({ reminderDays: e.target.value === '' ? null : Math.round(Number(e.target.value)) })} style={{ ...inputStyle, width: 120 }} />
                </Row>
              )}
              {at.key === 'tax' && (
                <Row label="Sales tax and withholding on entries" note="When on, entries get a Tax column and Amounts are (exclusive or inclusive of tax), payments take the tax we withhold, and receipts the tax withheld from us. The rates are under Sales Tax Codes and Withholding Sections.">
                  <Choice value={!!s.taxEnabled} onChange={v => set({ taxEnabled: v })} options={[[true, 'On'], [false, 'Off']]} />
                </Row>
              )}
              {at.key === 'fbr' && s.fbr && <Fbr v={s.fbr} set={p => set({ fbr: { ...s.fbr, ...p } })} boss={boss} />}
              {at.key === 'property' && (
                <Row label="Model for all investment property (IAS 40.30)" note="Fair value: changes go to profit or loss and nothing is depreciated. Cost: depreciated as fixed assets, fair value noted.">
                  <Choice value={s.ipModel} onChange={v => set({ ipModel: v })} options={[['cost', 'Cost model'], ['fair_value', 'Fair value model']]} />
                </Row>
              )}
            </div>
          )}
        </>
      )}
      {locking && <LockPopup current={saved.lockDate} onClose={() => setLocking(false)} onSaved={x => { setLocking(false); setS(v => ({ ...v, lockDate: x.lockDate, lockedBy: x.lockedBy, lockedAt: x.lockedAt })); setSaved(x); loadAccSettings(true) }} />}
    </SecondBar>
  )
}

const longDate = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }) : '')

// ── FBR digital invoicing ─────────────────────────────────────────────────────
function Fbr({ v, set, boss }) {
  const live = v.mode === 'production'
  if (!boss) return <Row label="Digital invoicing" note="Only an admin or director can change this."><p style={text}>{v.on ? `On, ${live ? 'live' : 'sandbox'}.` : 'Off.'}</p></Row>
  return (
    <>
      <Row label="Digital invoicing" note="Sends invoices to FBR and prints its number, QR code and logo on them."><Choice value={v.on} onChange={on => set({ on })} options={[[true, 'On'], [false, 'Off']]} /></Row>
      <Row label="FBR system" note="Start with the sandbox: its numbers are tests only."><Choice value={v.mode} onChange={mode => set({ mode })} options={[['sandbox', 'Sandbox'], ['production', 'Live']]} /></Row>
      <Row full label="Tokens" note="FBR gives them in IRIS once this system and its internet address are registered there."><Tokens /></Row>
      <Row full label="Details on every invoice">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
          <div><label style={lab}>Your province</label><StyledSelect compact value={v.province ?? ''} onChange={province => set({ province: province || null })} options={PROVINCES} placeholder="Choose" /></div>
          <div><label style={lab}>Usual sale type</label><StyledSelect compact value={v.saleType} onChange={saleType => set({ saleType })} options={SALE_TYPES} /></div>
          <div><label style={lab}>Usual HS code</label><input value={v.hsCode ?? ''} onChange={e => set({ hsCode: e.target.value })} placeholder="9815.6000" style={box} /></div>
          <div><label style={lab}>Usual unit</label><input value={v.uom} onChange={e => set({ uom: e.target.value })} style={box} /></div>
          <div><label style={lab}>Sandbox scenario</label><input value={v.scenario ?? ''} onChange={e => set({ scenario: e.target.value })} placeholder="SN019" style={box} /></div>
        </div>
      </Row>
      <Row label="FBR code for salaries" note="Goes on the withholding statement for IRIS. Every other section has its own code under Withholding Sections."><input value={v.salaryCode ?? ''} onChange={e => set({ salaryCode: e.target.value })} placeholder="From FBR's template" aria-label="FBR code for salaries" style={{ ...box, width: 180 }} /></Row>
    </>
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
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 12 }}>
      {[['sandbox', 'Sandbox token'], ['production', 'Live token']].map(([k, l]) => (
        <div key={k}>
          <label style={lab}>{l}{at ? (at[k] ? `, saved ${longDate(String(at[k]).slice(0, 10))}` : ', not saved yet') : ''}</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input type="password" autoComplete="new-password" value={typed[k] ?? ''} onChange={e => setTyped(t => ({ ...t, [k]: e.target.value }))} placeholder={at?.[k] ? 'Type a new one to replace it' : 'Paste it here'} aria-label={l} style={box} />
            <SecondaryButton onClick={() => save(k)} disabled={!typed[k]?.trim() || !!busy}>{busy === k ? 'Saving…' : 'Save Token'}</SecondaryButton>
          </div>
        </div>
      ))}
      {err && <p style={{ margin: 0, color: '#DC2626', fontSize: 12.5 }}>{err}</p>}
    </div>
  )
}

// ── Company profile: name, address, contacts, tax numbers, logo ───────────────
function Company({ s, set }) {
  const [up, setUp] = useState(''), [upErr, setUpErr] = useState('')
  async function pick(f) {
    if (!f) return
    if (!/^image\/(png|jpe?g|webp)$/.test(f.type)) { setUpErr('Use a PNG, JPG or WebP picture.'); return }
    if (f.size > 2 * 1024 * 1024) { setUpErr('Keep the logo under 2 MB.'); return }
    setUp('Uploading…'); setUpErr('')
    try { const u = await uploadFile(f, 'accounting'); set({ logoKey: u.url }) } catch (e) { setUpErr(errText(e)) } finally { setUp('') }
  }
  const field = (k, l, max, span = 1, ph = '') => (
    <div style={{ gridColumn: `span ${span}` }}><label style={lab}>{l}</label>
      <input value={s[k] ?? ''} maxLength={max} placeholder={ph} onChange={e => set({ [k]: e.target.value })} style={box} /></div>
  )
  return (
    <div style={{ display: 'flex', gap: 18, alignItems: 'flex-start', flexWrap: 'wrap' }}>
      <div style={{ width: 150, flexShrink: 0 }}>
        <label style={lab}>Logo</label>
        <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 150, height: 96, borderRadius: 10, border: `1px dashed ${TEAL}`, background: '#F5FAFB', cursor: 'pointer', overflow: 'hidden' }}>
          {s.logoKey
            ? <img src={fileHref(s.logoKey)} alt="Company logo" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
            : <span style={{ fontSize: 12, fontWeight: 700, color: TEAL }}>{up || 'Upload logo'}</span>}
          <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => pick(e.target.files?.[0])} />
        </label>
        {s.logoKey && <button type="button" onClick={() => set({ logoKey: null })} style={{ marginTop: 4, border: 'none', background: 'none', color: '#B91C1C', fontSize: 11.5, fontWeight: 700, cursor: 'pointer', padding: 0, fontFamily: F }}>Remove logo</button>}
        {upErr && <p style={{ color: '#DC2626', fontSize: 11.5, margin: '4px 0 0' }}>{upErr}</p>}
      </div>
      <div style={{ flex: 1, minWidth: 320, display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
        {field('companyName', 'Company name', 120, 2)}
        {field('email', 'Email', 120, 1, 'accounts@company.com')}
        {field('address', 'Address', 300, 2)}
        {field('phone', 'Phone', 40)}
        {field('ntn', 'NTN', 30)}
        {field('strn', 'STRN', 30)}
      </div>
    </div>
  )
}

// ── Accounting menu: the sections in the sidebar's submenu, in order, and those taken off it ──
const menuRow = { display: 'flex', alignItems: 'center', gap: 8, height: 33, padding: '0 10px', borderBottom: `1px solid ${P.border}`, fontSize: 12.5, fontWeight: 700, color: NAVY }
const menuBtn = (color, off = false) => ({ border: 'none', background: 'none', padding: '2px 4px', fontSize: 11.5, fontWeight: 700, fontFamily: F, color, cursor: off ? 'default' : 'pointer', opacity: off ? 0.3 : 1 })
function MenuPicker({ s, set }) {
  const { shown, hidden } = accountingMenu(s), [drag, setDrag] = useState(null)
  const keep = (on, off = hidden) => set({ menu: on.map(x => x.key), menuHidden: off.map(x => x.key) })
  const move = (from, to) => { if (from === to || from < 0 || to < 0 || to >= shown.length) return; const l = [...shown]; l.splice(to, 0, ...l.splice(from, 1)); keep(l) }
  const list = { border: `1px solid ${P.border}`, borderRadius: 10, overflow: 'hidden' }
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 18, maxWidth: 760, alignItems: 'start' }}>
      <div>
        <label style={lab}>In the menu ({shown.length})</label>
        <div style={list}>
          {shown.map((x, i) => (
            <div key={x.key} draggable onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', x.key); setDrag(x.key) }} onDragEnd={() => setDrag(null)}
              onDragOver={e => { if (drag) e.preventDefault() }} onDrop={e => e.preventDefault()} onDragEnter={() => { if (drag) move(shown.findIndex(y => y.key === drag), i) }}
              style={{ ...menuRow, cursor: 'grab', background: drag === x.key ? '#E0F2F4' : '#fff' }}>
              <span style={{ width: 20, textAlign: 'center', color: TEAL }}>{i + 1}</span>
              <span style={{ flex: 1 }}>{x.label}</span>
              <button type="button" aria-label={`Move ${x.label} up`} disabled={i === 0} onClick={() => move(i, i - 1)} style={menuBtn(NAVY, i === 0)}>▲</button>
              <button type="button" aria-label={`Move ${x.label} down`} disabled={i === shown.length - 1} onClick={() => move(i, i + 1)} style={menuBtn(NAVY, i === shown.length - 1)}>▼</button>
              <button type="button" aria-label={`Remove ${x.label}`} onClick={() => keep(shown.filter(y => y !== x), [...hidden, x])} style={menuBtn('#B91C1C')}>Remove</button>
            </div>
          ))}
        </div>
      </div>
      <div>
        <label style={lab}>Not in the menu ({hidden.length})</label>
        {!hidden.length && <p style={{ margin: 0, fontSize: 12.5, color: NAVY }}>Every section is in the menu.</p>}
        {hidden.length > 0 && (
          <div style={list}>
            {hidden.map(x => (
              <div key={x.key} style={menuRow}>
                <span style={{ flex: 1 }}>{x.label}</span>
                <button type="button" aria-label={`Add ${x.label}`} onClick={() => keep([...shown, x], hidden.filter(y => y !== x))} style={menuBtn(TEAL)}>Add</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

// ── Currencies: PKR first and fixed; others added by code, removed with × ─────
function Currencies({ list, onChange }) {
  const [code, setCode] = useState(''), [err, setErr] = useState('')
  const add = () => {
    const c = code.trim().toUpperCase()
    if (!/^[A-Z]{3}$/.test(c)) { setErr('Use the three letter code, for example AED.'); return }
    if (list.includes(c)) { setErr(`${c} is already on the list.`); return }
    onChange([...list, c]); setCode(''); setErr('')
  }
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
      {list.map(c => (
        <span key={c} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 28, padding: '0 10px', borderRadius: 20, background: c === 'PKR' ? NAVY : '#E3E9F3', color: c === 'PKR' ? '#fff' : NAVY, fontSize: 12, fontWeight: 800, fontFamily: F }}>
          {c}
          {c !== 'PKR' && <button type="button" aria-label={`Remove ${c}`} onClick={() => onChange(list.filter(x => x !== c))} style={{ border: 'none', background: 'none', color: NAVY, cursor: 'pointer', fontSize: 14, lineHeight: 1, padding: 0 }}>×</button>}
        </span>
      ))}
      <input value={code} maxLength={3} placeholder="Code" onChange={e => { setCode(e.target.value.replace(/[^a-zA-Z]/g, '')); setErr('') }} onKeyDown={e => e.key === 'Enter' && add()}
        style={{ ...box, width: 70, textTransform: 'uppercase', textAlign: 'center' }} />
      <SecondaryButton onClick={add}>Add</SecondaryButton>
      {err && <span style={{ color: '#DC2626', fontSize: 12 }}>{err}</span>}
    </div>
  )
}

// ── Books lock: set, move or clear, in a popup that says what it does ──────────
function LockPopup({ current, onClose, onSaved }) {
  const [d, setD] = useState(current ?? ''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  async function save(lockDate) {
    setBusy(true); setErr('')
    try { onSaved(await put('/accounting/settings', { lockDate })) } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <DialogShell width={480}>
      <DialogHead color={TEAL} eyebrow="BOOKS LOCK" title={current ? 'Change Lock Date' : 'Lock Books'} sub="" onClose={onClose} />
      <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div><label style={lab}>Lock everything dated on or before</label>
          <input type="date" value={d} max={todayPk()} onChange={e => setD(e.target.value)} style={{ ...box, width: 180 }} /></div>
        <p style={{ margin: 0, fontSize: 12.5, color: NAVY }}>
          {d ? <>Entries, payroll and depreciation dated up to {longDate(d)} cannot be added, changed or deleted until the date is moved back.</> : 'Pick the last day of the month you closed.'}
        </p>
        {err && <p style={{ color: '#DC2626', fontSize: 12.5, margin: 0 }}>{err}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          {current && <button type="button" onClick={() => save(null)} disabled={busy} style={{ ...dialogBtn('#fff', '#B91C1C', '#FCA5A5'), marginRight: 'auto' }}>Unlock All</button>}
          <button type="button" onClick={onClose} style={dialogBtn('#fff', NAVY, P.border)}>Cancel</button>
          <button type="button" onClick={() => save(d)} disabled={busy || !d || d === current} style={{ ...dialogBtn(TEAL), opacity: busy || !d ? 0.6 : 1 }}>{busy ? 'Saving…' : 'Lock'}</button>
        </div>
      </div>
    </DialogShell>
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
      <AccHeader title="Asset Classes" actions={<SecondaryButton onClick={() => goAccounting('assets', 'opening')}>Opening Register</SecondaryButton>} />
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
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const set = (p) => setV(x => ({ ...x, ...p }))
  const accDeps = all.filter(a => a.level3 && a.level3 !== 'Cost' && a.level4 !== 'Cost' && ['Property, Plant & Equipment', 'Intangible Assets', 'Concession Assets', 'Investment Properties'].includes(a.level3) && /accumulated/i.test(`${a.level4} ${a.accountName}`))
  const expenses = all.filter(a => a.accountType === 'expense')
  async function save() {
    setBusy(true); setErr('')
    try {
      await put(`/accounting/fixed-assets/classes/${c.accountId}`, { ...v, accDepAccountId: v.accDepAccountId || null, expenseAccountId: v.expenseAccountId || null, lifeMonths: v.lifeMonths ? Number(v.lifeMonths) : null, rate: v.rate ? Number(v.rate) : null })
      onSaved()
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <DialogShell width={620}>
      <DialogHead color={TEAL} eyebrow="ASSET CLASS" title={c.accountName} sub={REG[c.register]} onClose={onClose} />
      <div style={{ padding: 18, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <div style={{ gridColumn: 'span 2' }}><label style={lab}>Accumulated {c.register === 'intangible' ? 'amortisation' : 'depreciation'} account</label>
          <StyledSelect compact value={v.accDepAccountId} onChange={x => set({ accDepAccountId: x })} placeholder="Made when first used" options={accDeps.map(a => ({ value: a.id, label: a.accountName, code: a.accountCode }))} /></div>
        <div style={{ gridColumn: 'span 2' }}><label style={lab}>{c.register === 'intangible' ? 'Amortisation' : 'Depreciation'} charged to</label>
          <StyledSelect compact value={v.expenseAccountId} onChange={x => set({ expenseAccountId: x })} placeholder="Made when first used" options={expenses.map(a => ({ value: a.id, label: a.accountName, code: a.accountCode }))} /></div>
        {c.register !== 'investment' && (
          <div style={{ gridColumn: 'span 2' }}><label style={lab}>Model (IAS 16.29)</label>
            <Choice value={v.model} onChange={x => set({ model: x })} options={[['cost', 'Cost'], ['revaluation', 'Revaluation']]} /></div>
        )}
        <div><label style={lab}>New assets start with</label><StyledSelect compact value={v.method} onChange={x => set({ method: x })} options={METHOD_OPTS} /></div>
        {v.method === 'wdv'
          ? <div><label style={lab}>Rate % a year</label><input value={v.rate} onChange={e => set({ rate: e.target.value.replace(/[^\d.]/g, '') })} style={{ ...box, textAlign: 'right' }} /></div>
          : v.method !== 'none' && <div><label style={lab}>Useful life (months)</label><input value={v.lifeMonths} onChange={e => set({ lifeMonths: e.target.value.replace(/\D/g, '') })} style={{ ...box, textAlign: 'right' }} /></div>}
        {v.model === 'revaluation' && (
          <label style={{ gridColumn: 'span 2', display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5, color: NAVY, cursor: 'pointer' }}>
            <input type="checkbox" checked={v.transferSurplus} onChange={e => set({ transferSurplus: e.target.checked })} style={{ accentColor: TEAL }} />
            Move the surplus to retained earnings as the asset is used (IAS 16.41)
          </label>
        )}
        {err && <p style={{ gridColumn: 'span 2', color: '#DC2626', fontSize: 12.5, margin: 0 }}>{err}</p>}
        <div style={{ gridColumn: 'span 2', display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
          <button type="button" onClick={onClose} style={dialogBtn('#fff', NAVY, P.border)}>Cancel</button>
          <button type="button" onClick={save} disabled={busy} style={{ ...dialogBtn(TEAL), opacity: busy ? 0.6 : 1 }}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </DialogShell>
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
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  async function save() {
    setBusy(true); setErr('')
    const body = { name: v.name, locationId: offices.length ? v.locationId || null : r.locationId ?? null, isActive: r.isActive ?? true }
    try { r.id ? await put(`/accounting/fixed-assets/sub-locations/${r.id}`, body) : await post('/accounting/fixed-assets/sub-locations', body); onSaved() }
    catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <DialogShell width={480}>
      <DialogHead color={TEAL} eyebrow="ASSET LOCATIONS" title={r.id ? 'Edit Location' : 'Add Location'} sub="" onClose={onClose} />
      <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
        {offices.length > 0 && <div><label style={lab}>Office</label><StyledSelect compact value={v.locationId} onChange={x => setV(p => ({ ...p, locationId: x }))} options={offices.map(o => ({ value: o.id, label: o.name }))} /></div>}
        <div><label style={lab}>Location *</label><input value={v.name} onChange={e => setV(p => ({ ...p, name: e.target.value }))} placeholder="e.g. HR office" style={box} /></div>
        {err && <p style={{ color: '#DC2626', fontSize: 12.5, margin: 0 }}>{err}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} style={dialogBtn('#fff', NAVY, P.border)}>Cancel</button>
          <button type="button" onClick={save} disabled={busy || !v.name.trim() || (offices.length > 0 && !v.locationId)} style={{ ...dialogBtn(TEAL), opacity: busy ? 0.6 : 1 }}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </DialogShell>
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
