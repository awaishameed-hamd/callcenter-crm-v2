// @ts-nocheck
'use client'

// Accounting Settings (user, 2026-12-23): the company's settings, as QuickBooks keeps them in one place. The reporting
// period (depreciation and amortisation post at the end of each), which dimensions entries use (switched off, they show
// on no entry), the investment property model, each asset class's accounts and defaults, the rooms and areas assets
// sit in, and the depreciation runs.

import { useEffect, useState } from 'react'
import DataTable from '@/components/ui/DataTable'
import StyledSelect from '@/components/ui/StyledSelect'
import { PrimaryButton, SecondaryButton, PlusIcon } from '@/components/ui/PageChrome'
import { DialogShell, DialogHead, dialogBtn } from '@/components/ui/DeleteConfirm'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'
import { P, fmt, AccHeader, SectionHeader } from './shared'
import { get, post, put, errText, F, inputStyle, labelStyle, Chip, loadAccSettings, useAccounts } from './arShared'
import { METHOD_OPTS } from './AssetPanel'

const NAVY = P.navyGr, TEAL = P.tealGr
const lab = { ...labelStyle, color: TEAL }
const box = { ...inputStyle, padding: '6px 9px', fontSize: 12.5 }
const REG = { ppe: 'Fixed assets', intangible: 'Intangibles', investment: 'Investment property' }
const METHOD_LABEL = Object.fromEntries(METHOD_OPTS.map(o => [o.value, o.label]))

function Section({ n, title, note = null, action = null, children }) {
  return (
    <div style={{ background: '#fff', borderRadius: 14, border: `1px solid ${P.border}`, padding: 16, marginBottom: 12, fontFamily: F }}>
      <SectionHeader title={`${n}. ${title}`} action={action} />
      {note && <p style={{ fontSize: 12, color: NAVY, margin: '0 0 10px' }}>{note}</p>}
      {children}
    </div>
  )
}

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

export function SettingsTab() {
  const [s, setS] = useState(null), [saved, setSaved] = useState(null)
  const [msg, setMsg] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => { get('/accounting/settings').then(x => { setS(x); setSaved(x) }).catch(e => setErr(errText(e))) }, [])
  const set = (p) => { setS(x => ({ ...x, ...p })); setMsg('') }
  const dirty = s && saved && JSON.stringify(s) !== JSON.stringify(saved)
  async function save() {
    setBusy(true); setErr('')
    try { const x = await put('/accounting/settings', s); setS(x); setSaved(x); setMsg('Saved.'); loadAccSettings(true) }
    catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <>
      <AccHeader title="Accounting Settings" actions={dirty && <PrimaryButton onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save Settings'}</PrimaryButton>} />
      {err && <p style={{ color: '#DC2626', fontSize: 12.5 }}>{err}</p>}
      {msg && <p style={{ color: '#16A34A', fontSize: 12.5, fontWeight: 700 }}>{msg}</p>}
      {s && (
        <>
          <Section n={1} title="Company" note="The name printed on asset tags and shown when a tag is scanned.">
            <div style={{ maxWidth: 360 }}><label style={lab}>Company name</label><input value={s.companyName ?? ''} maxLength={120} onChange={e => set({ companyName: e.target.value })} style={box} /></div>
          </Section>
          <Section n={2} title="Reporting period" note="Depreciation and amortisation post by themselves at the end of each period, dated its last day.">
            <Choice value={s.frequency} onChange={v => set({ frequency: v })} options={[['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['yearly', 'Yearly']]} />
          </Section>
          <Section n={3} title="Dimensions on entries" note="Switched off, a dimension shows on no entry, bill or invoice. What is already tagged stays tagged.">
            <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap' }}>
              {[['useLocations', 'Locations (offices)'], ['useProjects', 'Projects'], ['useCostCentres', 'Cost centres']].map(([k, l]) => (
                <div key={k}><label style={lab}>{l}</label><Choice value={s[k]} onChange={v => set({ [k]: v })} options={[[true, 'On'], [false, 'Off']]} /></div>
              ))}
            </div>
          </Section>
          <Section n={4} title="Investment property" note="One model for all investment property (IAS 40.30). Fair value: changes go to profit or loss and nothing is depreciated. Cost: depreciated as fixed assets, fair value noted.">
            <Choice value={s.ipModel} onChange={v => set({ ipModel: v })} options={[['cost', 'Cost model'], ['fair_value', 'Fair value model']]} />
          </Section>
        </>
      )}
      <Classes />
      <Rooms useLocations={saved?.useLocations !== false} />
      <Runs />
    </>
  )
}

// ── Asset classes ─────────────────────────────────────────────────────────────
function Classes() {
  const [rows, setRows] = useState(null), [edit, setEdit] = useState(null)
  const load = () => get('/accounting/fixed-assets/classes').then(setRows).catch(() => setRows([]))
  useEffect(() => { load() }, [])
  return (
    <Section n={5} title="Asset classes" note="Every cost account under Property, Plant & Equipment, Intangible Assets and Investment Properties is a class. Click one to set its accounts, model and the method new assets start with.">
      <DataTable id="far-classes" rows={rows ?? []} loading={!rows} rowKey={r => r.accountId} minWidth={1150} onRowClick={r => setEdit(r)} rowStyle={() => ({ cursor: 'pointer' })}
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
      {edit && <ClassPopup c={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />}
    </Section>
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
function Rooms({ useLocations }) {
  const [rows, setRows] = useState(null), [offices, setOffices] = useState([]), [edit, setEdit] = useState(null)
  const menu = useRowMenu()
  const load = () => Promise.all([get('/accounting/fixed-assets/sub-locations'), get('/accounting/dimensions/locations')])
    .then(([s, o]) => { setRows(s ?? []); setOffices((o?.data ?? o ?? []).filter(x => x.isActive !== false)) }).catch(() => setRows([]))
  useEffect(() => { load() }, [])
  const multi = useLocations && offices.length > 1
  const office = (id) => offices.find(o => o.id === id)?.name ?? ''
  const list = (rows ?? []).slice().sort((a, b) => (multi ? office(a.locationId).localeCompare(office(b.locationId)) : 0) || a.name.localeCompare(b.name))
  const toggle = async (r) => { await put(`/accounting/fixed-assets/sub-locations/${r.id}`, { name: r.name, locationId: r.locationId, isActive: !r.isActive }); load() }
  return (
    <Section n={6} title="Asset locations" action={<PrimaryButton onClick={() => setEdit({ name: '', locationId: '' })}><PlusIcon /> Add Location</PrimaryButton>}
      note={multi ? 'Rooms and areas inside each office (HR office, Admin office, Hall), kept apart from the offices themselves.' : 'Rooms and areas where assets sit (HR office, Admin office, CEO office, Hall).'}>
      <DataTable id="far-rooms" rows={list} loading={!rows} rowKey={r => r.id} minWidth={560} emptyText="No asset locations yet."
        onRowContextMenu={(e, r) => menu.open(e, r)} rowStyle={r => ({ cursor: 'context-menu', ...(r.isActive ? {} : { opacity: 0.55 }) })}
        columns={[
          { key: 'n', label: '#', width: 46, align: 'center', resizable: false, render: (_, i) => i + 1 },
          ...(multi ? [{ key: 'office', label: 'Office', width: 200, render: r => office(r.locationId) }] : []),
          { key: 'name', label: 'Location', width: 260, render: r => r.name },
          { key: 'status', label: 'Status', width: 100, align: 'center', render: r => <Chip tone={r.isActive ? ['#166534', '#DCFCE7'] : [NAVY, '#E3E9F3']}>{r.isActive ? 'Active' : 'Disabled'}</Chip> },
        ]} />
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[
        { label: 'Edit', onClick: () => setEdit(menu.menu.row) },
        menu.menu.row.isActive ? { label: 'Disable', tone: 'warn', onClick: () => toggle(menu.menu.row) } : { label: 'Enable', tone: 'ok', onClick: () => toggle(menu.menu.row) },
      ]} />}
      {edit && <RoomPopup r={edit} offices={multi ? offices : []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />}
    </Section>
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
    <Section n={7} title="Depreciation runs" action={due.length > 0 && <PrimaryButton onClick={postDue} disabled={busy}>{busy ? 'Posting…' : `Post ${due.length} Due Period${due.length === 1 ? '' : 's'}`}</PrimaryButton>}
      note={due.length ? `Due now: ${due.join(', ')}. They also post by themselves overnight.` : 'Every finished period is posted. The next posts by itself the night after the period ends.'}>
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
    </Section>
  )
}
