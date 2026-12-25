// @ts-nocheck
'use client'

// Fixed asset registers (user, 2026-12-23): property, plant and equipment (IAS 16), intangible assets (IAS 38, IFRIC 12)
// and investment property (IAS 40). The register shows what the ledger holds on each asset: every figure here is the
// asset's own voucher lines, so the register and the books never differ (the Movement Schedule proves it per account).
// Costs come in through entries (the asset box under a line); depreciation posts by itself each reporting period.

import { useEffect, useState } from 'react'
import DataTable from '@/components/ui/DataTable'
import PillSelect from '@/components/ui/PillSelect'
import StyledSelect from '@/components/ui/StyledSelect'
import DateInput from '@/components/ui/DateInput'
import { FilterBar, FilterSearch, FilterSep, FilterCount, FilterDate, FilterPills, PrimaryButton, SecondaryButton, PlusIcon, CARD_LABEL, CARD_NOTE, CARD_VALUE } from '@/components/ui/PageChrome'
import { DeleteConfirm, DialogShell, DialogHead, dialogBtn } from '@/components/ui/DeleteConfirm'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'
import { uploadFile, fileHref } from '@/lib/storage'
import { yearStart } from '@/lib/accountingNav'
import { P, fmt, today, AccHeader, SectionHeader, ExportBtn, makePDF, makeXLSX, MoneyInput } from './shared'
import { get, post, put, del, errText, F, inputStyle, labelStyle, Chip, useAccSettings } from './arShared'
import { METHOD_OPTS } from './AssetPanel'
import { TagPicker, printTags } from './AssetTags'
import { Icon, ICON } from '@/components/payroll/payrollShared'
import { useCompact } from '@/hooks/useMediaQuery'

const NAVY = P.navyGr, TEAL = P.tealGr
const TITLE = { ppe: 'Fixed Assets', intangible: 'Intangible Assets', investment: 'Investment Property' }
const REG_PILLS = [['ppe', 'Fixed Assets'], ['intangible', 'Intangibles'], ['investment', 'Investment Property']]
const DEP_WORD = { ppe: 'Depreciation', intangible: 'Amortisation', investment: 'Depreciation' }
const STATUS = {
  active: ['In use', ['#166534', '#DCFCE7']], construction: ['Not yet in use', ['#92400E', '#FEF3C7']],
  held: ['Held for sale', ['#9A3412', '#FFEDD5']], disposed: ['Disposed', [NAVY, '#E3E9F3']],
}
const EVENT = {
  addition: 'Addition', reduction: 'Cost reduced', opening: 'Opening balance', depreciation: 'Depreciation', impairment: 'Impairment',
  reversal: 'Impairment reversed', revaluation: 'Revaluation', fair_value: 'Fair value change', disposal: 'Disposal', transfer: 'Transfer', surplus_transfer: 'Surplus to retained earnings',
}
const METHOD_LABEL = Object.fromEntries(METHOD_OPTS.map(o => [o.value, o.label]))
const n = (v) => parseFloat(v) || 0
const box = { ...inputStyle, padding: '6px 9px', fontSize: 12.5 }
const lab = { ...labelStyle, color: TEAL }

/** Offices (the Locations dimension, when it is on and there is more than one), rooms, projects and the settings */
function usePlaces() {
  const settings = useAccSettings()
  const [p, setP] = useState({ subs: [], offices: [], projects: [] })
  const load = () => Promise.all([get('/accounting/fixed-assets/sub-locations'), get('/accounting/dimensions/locations'), get('/accounting/dimensions/projects')])
    .then(([subs, offices, projects]) => setP({ subs: subs ?? [], offices: (offices?.data ?? offices ?? []).filter(o => o.isActive !== false), projects: (projects?.data ?? projects ?? []).filter(x => x.isActive !== false) }))
    .catch(() => {})
  useEffect(() => { load() }, [])
  const multi = settings?.useLocations !== false && p.offices.length > 1
  return { ...p, settings, multi, useProjects: settings?.useProjects !== false && p.projects.length > 0, reload: load }
}

export function FixedAssetsTab({ initial = null }) {
  const [reg, setReg] = useState(['intangible', 'investment'].includes(initial) ? initial : 'ppe')
  const [view, setView] = useState(['opening', 'schedule', 'revalue', 'new'].includes(initial) ? { kind: initial } : initial?.startsWith('open:') ? { kind: 'asset', id: initial.slice(5) } : { kind: 'list' })
  const [classes, setClasses] = useState([])
  const places = usePlaces()
  const loadClasses = () => get('/accounting/fixed-assets/classes').then(setClasses).catch(() => setClasses([]))
  useEffect(() => { loadClasses() }, [])
  const mine = classes.filter(c => c.register === reg)
  const toList = () => setView({ kind: 'list' })
  const ctx = { reg, setReg, classes: mine, allClasses: classes, places, toList, go: (kind) => setView({ kind }), open: (id) => setView({ kind: 'asset', id }) }
  if (view.kind === 'asset') return <AssetScreen key={view.id} id={view.id} ctx={ctx} />
  if (view.kind === 'new') return <NewAsset ctx={ctx} />
  if (view.kind === 'opening') return <OpeningRegister ctx={ctx} />
  if (view.kind === 'revalue') return <Revalue ctx={ctx} />
  if (view.kind === 'schedule') return <Schedule ctx={ctx} />
  return <RegisterList ctx={ctx} setView={setView} />
}

// ══ The register ═════════════════════════════════════════════════════════════

// Six small cards fill the row (user, 2026-12-25): a soft tint, a solid icon, the amount, and one line on what it means
const Cards = ({ children }) => <div style={{ display: 'grid', gridTemplateColumns: `repeat(${useCompact() ? 2 : 6}, minmax(0, 1fr))`, gap: 10, marginBottom: 12 }}>{children}</div>
const CARD_ICON = { asset: 'M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9', down: 'M2.25 6L9 12.75l4.286-4.286a11.948 11.948 0 014.306 6.43l.776 2.898m0 0l3.182-5.511m-3.182 5.51l-5.511-3.181', swap: 'M4 8h13m0 0l-4-4m4 4l-4 4M20 16H7m0 0l4-4m-4 4l4 4' }
function Card({ label, value, note = '', icon, tone: [fg, bg], onClick = null }) {
  return (
    <div onClick={onClick ?? undefined} style={{ background: `linear-gradient(120deg, ${bg}, #fff 85%)`, border: `1px solid ${fg}40`, borderRadius: 12, padding: '9px 12px', fontFamily: F, minWidth: 0, whiteSpace: 'nowrap', cursor: onClick ? 'pointer' : 'default' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span title={label} style={{ flex: 1, minWidth: 0, ...CARD_LABEL, fontSize: 10, textTransform: 'none', letterSpacing: 0 }}>{label}</span>
        <span style={{ width: 24, height: 24, borderRadius: 7, background: fg, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon d={icon} size={14} /></span>
      </div>
      <div title={String(value)} style={{ ...CARD_VALUE, fontSize: 17, marginTop: 0, lineHeight: 1.3, overflow: 'hidden', textOverflow: 'ellipsis' }}>{value}</div>
      <div title={note} style={{ ...CARD_NOTE, marginTop: 0, minHeight: 15, overflow: 'hidden', textOverflow: 'ellipsis' }}>{note}</div>
    </div>
  )
}
const share = (part, whole) => (n(whole) ? `${Math.round((n(part) / n(whole)) * 100)}% of cost` : '')
const TONE = { navy: [NAVY, '#E8EEF7'], teal: [TEAL, '#E0F2F4'], red: ['#B91C1C', '#FDECEC'], green: ['#15803D', '#DCF5E5'], gold: ['#B7791F', '#FBF0D6'], purple: ['#7B2D8E', '#F1E4F5'] }

function RegisterList({ ctx, setView }) {
  const { reg, classes, places } = ctx
  const [data, setData] = useState(null)
  const [q, setQ] = useState(''), [cls, setCls] = useState(''), [office, setOffice] = useState(''), [room, setRoom] = useState(''), [status, setStatus] = useState('')
  const [removing, setRemoving] = useState(null), [tagging, setTagging] = useState(false), [tagErr, setTagErr] = useState('')
  const menu = useRowMenu()
  const load = () => get('/accounting/fixed-assets', { register: reg, q: q || undefined, accountId: cls || undefined, locationId: office || undefined, subLocationId: room || undefined, status: status || undefined }).then(setData).catch(() => setData({ rows: [], totals: {} }))
  useEffect(() => { setData(null); load() }, [reg, cls, office, room, status]) // eslint-disable-line
  useEffect(() => { const t = setTimeout(load, 300); return () => clearTimeout(t) }, [q]) // eslint-disable-line
  const rows = data?.rows ?? [], t = data?.totals ?? {}
  const dep = DEP_WORD[reg]
  const toMove = () => setView({ kind: 'schedule' }), kinds = new Set(rows.map(r => r.accountId)).size
  const where = (r) => [places.multi ? r.location : null, r.subLocation].filter(Boolean).join(', ')
  const exportRows = rows.map((r, i) => [i + 1, r.code, r.name, r.className, where(r), r.availableDate ?? '', fmt(r.cost), fmt(r.acc), fmt(r.nbv), STATUS[r.status]?.[0] ?? r.status])
  const heads = ['#', 'Code', 'Asset', 'Class', 'Location', 'Available for use', 'Cost', `Accumulated ${dep.toLowerCase()}`, 'Book value', 'Status']
  return (
    <>
      <AccHeader title={TITLE[reg]} actions={<>
        <SecondaryButton onClick={toMove}>Movement</SecondaryButton>
        {reg === 'ppe' && <SecondaryButton onClick={() => setTagging(true)} disabled={!rows.length}>Print Tags</SecondaryButton>}
        <PrimaryButton onClick={() => setView({ kind: 'new' })}><PlusIcon /> New Asset</PrimaryButton>
      </>} />
      <Cards>
        <Card label="Assets" value={t.count ?? 0} note={`${rows.filter(r => r.status === 'active').length} in use`} icon={CARD_ICON.asset} tone={TONE.navy} onClick={() => { setQ(''); setCls(''); setOffice(''); setRoom(''); setStatus('') }} />
        <Card label="Cost" value={fmt(t.cost)} note={`${kinds} class${kinds === 1 ? '' : 'es'}`} icon={ICON.cash} tone={TONE.gold} onClick={toMove} />
        <Card label="Added this year" value={fmt(t.added)} note="At cost, since 1 January" icon={ICON.plus} tone={TONE.green} onClick={toMove} />
        <Card label={`${dep} this year`} value={fmt(t.depreciation)} note="Since 1 January" icon={CARD_ICON.down} tone={TONE.purple} onClick={toMove} />
        <Card label={`Accumulated ${dep.toLowerCase()}`} value={fmt(t.acc)} note={share(t.acc, t.cost)} icon={ICON.minus} tone={TONE.red} onClick={toMove} />
        <Card label="Book value" value={fmt(t.nbv)} note={share(t.nbv, t.cost)} icon={ICON.wallet} tone={TONE.teal} onClick={toMove} />
      </Cards>
      <FilterBar>
        <FilterPills value={reg} onChange={ctx.setReg} options={REG_PILLS} />
        <FilterSep />
        <FilterSearch value={q} onChange={setQ} placeholder="Search name, code or serial" width={220} />
        <FilterSep />
        <PillSelect value={cls} onChange={setCls} dimValue="" label="Class" options={[{ value: '', label: 'All' }, ...classes.map(c => ({ value: c.accountId, label: c.accountName }))]} />
        {places.multi && <PillSelect value={office} onChange={v => { setOffice(v); setRoom('') }} dimValue="" label="Office" options={[{ value: '', label: 'All' }, ...places.offices.map(o => ({ value: o.id, label: o.name }))]} />}
        <PillSelect value={room} onChange={setRoom} dimValue="" label="Location" options={[{ value: '', label: 'All' }, ...places.subs.filter(s => !office || s.locationId === office).map(s => ({ value: s.id, label: s.name }))]} />
        <PillSelect value={status} onChange={setStatus} dimValue="" label="Status" options={[{ value: '', label: 'Held now' }, ...Object.entries(STATUS).map(([k, [l]]) => ({ value: k, label: l })), { value: 'all', label: 'All' }]} />
        <FilterCount>{rows.length} asset{rows.length === 1 ? '' : 's'}</FilterCount>
        <ExportBtn disabled={!rows.length}
          onPDF={() => makePDF({ title: `${TITLE[reg]} Register`, subtitle: `As at ${today()}`, orientation: 'landscape', cols: heads.map((l, i) => ({ label: l, right: i >= 6 && i <= 8 })), body: exportRows, footerRow: ['', '', 'Total', '', '', '', fmt(t.cost), fmt(t.acc), fmt(t.nbv), ''] })}
          onXLSX={() => makeXLSX({ filename: `${TITLE[reg]} Register.xlsx`, sheetName: TITLE[reg], title: `${TITLE[reg]} Register`, subtitle: `As at ${today()}`, headers: heads, rows: rows.map((r, i) => [i + 1, r.code, r.name, r.className, where(r), r.availableDate ?? '', r.cost, r.acc, r.nbv, STATUS[r.status]?.[0] ?? r.status]), footerRow: ['', '', 'Total', '', '', '', t.cost, t.acc, t.nbv, ''], moneyCols: [6, 7, 8] })} />
      </FilterBar>
      <DataTable id={`far-${reg}`} rows={rows} loading={!data} rowKey={r => r.id} minWidth={1100}
        emptyText={classes.length ? 'No assets yet. Record a purchase on Record Transaction or a bill, or bring existing assets in with Opening Register, on Accounting Settings under Asset classes.' : `The chart of accounts has no cost account under ${reg === 'ppe' ? 'Property, Plant & Equipment' : reg === 'intangible' ? 'Intangible Assets' : 'Investment Properties'} yet.`}
        onRowClick={r => ctx.open(r.id)} onRowContextMenu={(e, r) => menu.open(e, r)} rowStyle={() => ({ cursor: 'pointer' })}
        columns={[
          { key: 'n', label: '#', width: 46, align: 'center', resizable: false, render: (_, i) => i + 1 },
          { key: 'code', label: 'Code', width: 96, render: r => r.code },
          { key: 'name', label: 'Asset', width: 230, render: r => r.name },
          { key: 'className', label: 'Class', width: 170, render: r => r.className },
          { key: 'where', label: 'Location', width: 170, render: r => where(r) },
          { key: 'availableDate', label: 'Available for use', width: 120, align: 'center', render: r => r.availableDate ?? '' },
          { key: 'cost', label: 'Cost', width: 120, align: 'right', render: r => fmt(r.cost) },
          { key: 'acc', label: `Accumulated ${dep.toLowerCase()}`, width: 140, align: 'right', render: r => fmt(r.acc) },
          { key: 'nbv', label: 'Book value', width: 120, align: 'right', render: r => <b style={{ color: NAVY }}>{fmt(r.nbv)}</b> },
          { key: 'status', label: 'Status', width: 120, align: 'center', render: r => <Chip tone={STATUS[r.status]?.[1]}>{STATUS[r.status]?.[0] ?? r.status}</Chip> },
        ]} />
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[
        { label: 'Open', onClick: () => ctx.open(menu.menu.row.id) },
        ...(reg === 'ppe' ? [{ label: 'Print tag', disabled: !menu.menu.row.taggable || menu.menu.row.status === 'disposed', title: 'Land, buildings, unfinished work and disposed assets have no tags', onClick: () => { setTagErr(''); printTags([menu.menu.row.id]).catch(e => setTagErr(errText(e))) } }] : []),
        { label: 'Delete', tone: 'danger', disabled: menu.menu.row.cost !== 0 || menu.menu.row.acc !== 0, title: 'Only an asset with no entries can be deleted', onClick: () => setRemoving(menu.menu.row) },
      ]} />}
      {tagErr && <p style={{ color: '#DC2626', fontSize: 12.5, margin: '8px 0 0' }}>{tagErr}</p>}
      {tagging && <TagPicker rows={rows} where={where} onClose={() => setTagging(false)} />}
      {removing && (
        <DeleteConfirm eyebrow="FIXED ASSETS" title="Delete Asset" name={removing.name} confirmLabel="Delete" onClose={() => setRemoving(null)}
          onConfirm={async () => { await del(`/accounting/fixed-assets/${removing.id}`); setRemoving(null); load() }}>
          Delete <strong style={{ color: NAVY }}>{removing.name}</strong>? It has no entries in the books. This cannot be undone.
        </DeleteConfirm>
      )}
    </>
  )
}

// ══ One asset ════════════════════════════════════════════════════════════════

function Section({ n: no, title, action = null, children }) {
  return (
    <div style={{ background: '#fff', borderRadius: 14, border: `1px solid ${P.border}`, padding: 16, marginBottom: 12, fontFamily: F }}>
      <SectionHeader title={`${no}. ${title}`} action={action} />
      {children}
    </div>
  )
}
const grid = (cols) => ({ display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: 10 })

/** Name, place and dates: the same fields on a new asset and on an asset's screen */
function DetailFields({ v, set, places, classPick = null }) {
  const subs = places.subs.filter(s => s.isActive !== false && (!places.multi || !v.locationId || !s.locationId || s.locationId === v.locationId))
  return (
    <div style={grid(4)}>
      {classPick}
      <div style={{ gridColumn: classPick ? 'span 1' : 'span 2' }}><label style={lab}>Asset name *</label><input value={v.name ?? ''} onChange={e => set({ name: e.target.value })} style={box} /></div>
      <div><label style={lab}>Serial or tag number</label><input value={v.serialNo ?? ''} onChange={e => set({ serialNo: e.target.value })} style={box} /></div>
      {places.multi && (
        <div><label style={lab}>Office</label>
          <StyledSelect compact value={v.locationId ?? ''} onChange={x => set({ locationId: x, subLocationId: '' })} options={[{ value: '', label: 'None' }, ...places.offices.map(o => ({ value: o.id, label: o.name }))]} /></div>
      )}
      <div><label style={lab}>Location</label>
        <StyledSelect compact value={v.subLocationId ?? ''} onChange={x => set({ subLocationId: x })} options={[{ value: '', label: 'None' }, ...subs.map(s => ({ value: s.id, label: s.name }))]} /></div>
      {places.useProjects && (
        <div><label style={lab}>Project</label>
          <StyledSelect compact value={v.projectId ?? ''} onChange={x => set({ projectId: x })} options={[{ value: '', label: 'None' }, ...places.projects.map(p => ({ value: p.id, label: p.name }))]} /></div>
      )}
      <div><label style={lab}>Purchase date</label><DateInput value={v.purchaseDate ?? ''} onChange={e => set({ purchaseDate: e.target.value })} style={box} /></div>
      <div><label style={lab}>Available for use</label><DateInput value={v.availableDate ?? ''} onChange={e => set({ availableDate: e.target.value })} style={box} /></div>
      <div style={{ gridColumn: 'span 2' }}><label style={lab}>Description</label><input value={v.description ?? ''} onChange={e => set({ description: e.target.value })} style={box} /></div>
    </div>
  )
}

function MethodFields({ v, set, disabled = false }) {
  return (
    <div style={grid(5)}>
      <div><label style={lab}>Method</label><StyledSelect compact disabled={disabled} value={v.method ?? 'slm'} onChange={x => set({ method: x })} options={METHOD_OPTS} /></div>
      {(v.method === 'slm' || v.method === 'uop') && <div><label style={lab}>Useful life (months)</label><input disabled={disabled} value={v.lifeMonths ?? ''} onChange={e => set({ lifeMonths: e.target.value.replace(/\D/g, '') })} style={{ ...box, textAlign: 'right' }} /></div>}
      {v.method === 'wdv' && <div><label style={lab}>Rate % a year</label><input disabled={disabled} value={v.rate ?? ''} onChange={e => set({ rate: e.target.value.replace(/[^\d.]/g, '') })} style={{ ...box, textAlign: 'right' }} /></div>}
      {v.method === 'uop' && <div><label style={lab}>Units expected</label><input disabled={disabled} value={v.totalUnits ?? ''} onChange={e => set({ totalUnits: e.target.value.replace(/[^\d.]/g, '') })} style={{ ...box, textAlign: 'right' }} /></div>}
      {v.method !== 'none' && <div><label style={lab}>Residual value</label><MoneyInput disabled={disabled} value={v.residual ?? ''} onChange={x => set({ residual: x })} placeholder="0.00" style={{ ...box, textAlign: 'right' }} /></div>}
    </div>
  )
}

const detailBody = (v) => ({
  name: v.name, serialNo: v.serialNo || null, description: v.description || null, locationId: v.locationId || null, subLocationId: v.subLocationId || null,
  projectId: v.projectId || null, purchaseDate: v.purchaseDate || null, availableDate: v.availableDate || null,
})
const methodBody = (v) => ({ method: v.method, lifeMonths: v.lifeMonths ? Number(v.lifeMonths) : null, rate: v.rate ? Number(v.rate) : null, totalUnits: v.totalUnits ? Number(v.totalUnits) : null, residual: n(v.residual) })

function NewAsset({ ctx }) {
  const [v, setV] = useState({ accountId: ctx.classes[0]?.accountId ?? '', method: ctx.classes[0]?.method ?? 'slm', lifeMonths: ctx.classes[0]?.lifeMonths ?? '' })
  const [err, setErr] = useState(''), [saving, setSaving] = useState(false)
  const set = (p) => setV(x => ({ ...x, ...p }))
  const cls = ctx.classes.find(c => c.accountId === v.accountId)
  const pickClass = (id) => { const c = ctx.classes.find(x => x.accountId === id); set({ accountId: id, method: c?.method ?? 'slm', lifeMonths: c?.lifeMonths ?? '', rate: c?.rate ?? '' }) }
  async function save() {
    setSaving(true); setErr('')
    try { const r = await post('/accounting/fixed-assets', { accountId: v.accountId, ...detailBody(v), ...methodBody(v) }); ctx.open(r.id) }
    catch (e) { setErr(errText(e)) } finally { setSaving(false) }
  }
  return (
    <>
      <AccHeader title={`New ${ctx.reg === 'intangible' ? 'Intangible Asset' : ctx.reg === 'investment' ? 'Investment Property' : 'Asset'}`} note="Its cost goes in through an entry: pick it under the line as Added to an asset." onBack={ctx.toList} />
      <Section n={1} title="Asset details">
        <DetailFields v={v} set={set} places={ctx.places} classPick={
          <div><label style={lab}>Class *</label><StyledSelect compact value={v.accountId} onChange={pickClass} options={ctx.classes.map(c => ({ value: c.accountId, label: c.accountName, code: c.accountCode }))} /></div>
        } />
      </Section>
      {cls?.model !== 'fair_value' && <Section n={2} title={DEP_WORD[ctx.reg]}><MethodFields v={v} set={set} /></Section>}
      {err && <p style={{ color: '#DC2626', fontSize: 12.5 }}>{err}</p>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <SecondaryButton onClick={ctx.toList}>Cancel</SecondaryButton>
        <PrimaryButton onClick={save} disabled={saving || !v.accountId || !v.name?.trim()}>{saving ? 'Saving…' : 'Save Asset'}</PrimaryButton>
      </div>
    </>
  )
}

function AssetScreen({ id, ctx }) {
  const [d, setD] = useState(null), [err, setErr] = useState('')
  const [v, setV] = useState({}), [dirty, setDirty] = useState(false), [saving, setSaving] = useState(false), [saveErr, setSaveErr] = useState('')
  const [action, setAction] = useState(null), [removing, setRemoving] = useState(false), [expAccs, setExpAccs] = useState([])
  const load = () => get(`/accounting/fixed-assets/${id}`).then(x => {
    setD(x); setDirty(false)
    setV({ ...x.asset, lifeMonths: x.asset.lifeMonths ?? '', rate: x.asset.rate ?? '', totalUnits: x.asset.totalUnits ?? '', residual: x.asset.residual || '', split: x.asset.expenseSplit ?? [] })
  }).catch(e => setErr(errText(e)))
  useEffect(() => { load(); get('/accounting/accounts', { postingOnly: 'true', active: 'true' }).then(a => setExpAccs((a?.data ?? a ?? []).filter(x => x.accountType === 'expense'))).catch(() => {}) }, [id]) // eslint-disable-line
  if (err) return <><AccHeader title="Asset" onBack={ctx.toList} /><p style={{ color: '#DC2626' }}>{err}</p></>
  if (!d) return <AccHeader title="Asset" onBack={ctx.toList} />
  const a = d.asset, f = d.figures, dep = DEP_WORD[a.register]
  const set = (p) => { setV(x => ({ ...x, ...p })); setDirty(true) }
  const disposed = f.status === 'disposed'
  async function save() {
    setSaving(true); setSaveErr('')
    const split = (v.split ?? []).filter(s => s.accountId && n(s.percent) > 0)
    try {
      await put(`/accounting/fixed-assets/${id}`, { ...detailBody(v), ...(d.locked ? {} : methodBody(v)), expenseSplit: split.map(s => ({ accountId: s.accountId, percent: n(s.percent) })) })
      await load()
    } catch (e) { setSaveErr(errText(e)) } finally { setSaving(false) }
  }
  const run = async (path, body) => { const r = await post(`/accounting/fixed-assets/${id}/${path}`, body); setAction(null); await load(); return r }
  const fair = a.model === 'fair_value'
  const actions = [
    !fair && ['estimate', 'Change Estimate'],
    !fair && ['impairment', 'Impairment'],
    !fair && f.impairmentNet > 0 && ['reversal', 'Reverse Impairment'],
    a.heldForSaleAt ? ['back-in-use', 'Back in Use'] : ['held-for-sale', 'Held for Sale'],
    ['scrap', 'Retire or Write Off'],
    ['transfer', 'Move to Another Class'],
    (a.method === 'uop' || d.current?.method === 'uop') && ['usage', 'Units Used'],
  ].filter(Boolean)
  const splitSum = (v.split ?? []).reduce((s, x) => s + n(x.percent), 0)
  return (
    <>
      <AccHeader title={a.name} note={`${a.code}  ·  ${a.className}`} onBack={ctx.toList} actions={!disposed && <>
        {a.taggable && <SecondaryButton onClick={() => { setSaveErr(''); printTags([id]).catch(e => setSaveErr(errText(e))) }}>Print Tag</SecondaryButton>}
        {actions.map(([k, l]) => <SecondaryButton key={k} onClick={() => setAction(k)}>{l}</SecondaryButton>)}
        {!d.history.length && <SecondaryButton onClick={() => setRemoving(true)}>Delete</SecondaryButton>}
      </>} />
      <Cards>
        <Card label={fair ? 'Fair value' : 'Cost'} value={fmt(f.cost)} icon={ICON.cash} tone={TONE.gold} />
        <Card label={`Accumulated ${dep.toLowerCase()}`} value={fmt(f.acc)} note={share(f.acc, f.cost)} icon={ICON.minus} tone={TONE.red} />
        <Card label="Book value" value={fmt(f.ca)} note={share(f.ca, f.cost)} icon={ICON.wallet} tone={TONE.teal} />
        {a.model === 'revaluation' && <Card label="Revaluation surplus" value={fmt(f.surplus)} icon={ICON.plus} tone={TONE.green} />}
        <Card label="Status" value={STATUS[f.status]?.[0]} icon={ICON.check} tone={TONE.navy} />
      </Cards>
      <Section n={1} title="Asset details" action={dirty && <PrimaryButton onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save Changes'}</PrimaryButton>}>
        <DetailFields v={v} set={set} places={ctx.places} />
        {saveErr && <p style={{ color: '#DC2626', fontSize: 12.5, margin: '8px 0 0' }}>{saveErr}</p>}
      </Section>
      {!fair && (
        <Section n={2} title={dep}>
          <MethodFields v={d.locked ? { ...d.current, residual: d.current.residual || '' } : v} set={set} disabled={d.locked} />
          {d.locked && <p style={{ fontSize: 11.5, color: TEAL, margin: '6px 0 0' }}>{dep} is already posted, so method, life and residual change through Change Estimate.</p>}
          <div style={{ marginTop: 12 }}>
            <label style={lab}>Charged to {(v.split ?? []).length ? `(${splitSum}% of 100%)` : ''}</label>
            {!(v.split ?? []).length && <p style={{ fontSize: 12.5, color: NAVY, margin: '2px 0 6px' }}>All to the class account. Split it to charge part to admin and part to cost of sales.</p>}
            {(v.split ?? []).map((s, k) => (
              <div key={k} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
                <div style={{ width: 340 }}><StyledSelect compact value={s.accountId} onChange={x => set({ split: v.split.map((y, j) => (j === k ? { ...y, accountId: x } : y)) })} options={expAccs.map(x => ({ value: x.id, label: x.accountName, code: x.accountCode }))} placeholder="Expense account" /></div>
                <input value={s.percent} onChange={e => set({ split: v.split.map((y, j) => (j === k ? { ...y, percent: e.target.value.replace(/[^\d.]/g, '') } : y)) })} style={{ ...box, width: 80, textAlign: 'right' }} />
                <span style={{ fontSize: 12, color: NAVY }}>%</span>
                <button type="button" onClick={() => set({ split: v.split.filter((_, j) => j !== k) })} style={{ background: 'none', border: 'none', color: '#DC2626', fontSize: 18, cursor: 'pointer' }}>×</button>
              </div>
            ))}
            <button type="button" onClick={() => set({ split: [...(v.split ?? []), { accountId: (v.split ?? []).length ? '' : a.expenseAccountId, percent: (v.split ?? []).length ? String(Math.max(0, 100 - splitSum)) : '100' }] })}
              style={{ background: 'none', border: 'none', color: TEAL, fontWeight: 800, fontSize: 12, cursor: 'pointer', padding: 0 }}>+ Split across accounts</button>
          </div>
          {d.projection.some(p => p.charge) && (
            <div style={{ marginTop: 12 }}>
              <label style={lab}>Coming charges</label>
              <div style={{ display: 'flex', gap: 6, overflowX: 'auto', whiteSpace: 'nowrap' }}>
                {d.projection.map(p => <span key={p.periodEnd} style={{ padding: '4px 10px', borderRadius: 8, background: '#E0F2F4', fontSize: 11.5, color: NAVY }}>{p.periodEnd} <b>{fmt(p.charge)}</b></span>)}
              </div>
            </div>
          )}
        </Section>
      )}
      <Files no={fair ? 2 : 3} d={d} reload={load} />
      <Section n={fair ? 4 : 5} title="History">
        <DataTable id="far-history" rows={d.history} rowKey={r => r.id} minWidth={900} emptyText="No entries yet."
          columns={[
            { key: 'n', label: '#', width: 46, align: 'center', resizable: false, render: (_, i) => i + 1 },
            { key: 'date', label: 'Date', width: 100, align: 'center', render: r => r.date },
            { key: 'voucherNumber', label: 'Voucher', width: 120, render: r => r.voucherNumber },
            { key: 'event', label: 'What', width: 170, render: r => EVENT[r.event] ?? r.event },
            { key: 'account', label: 'Account', width: 260, render: r => r.account },
            { key: 'debit', label: 'Debit', width: 120, align: 'right', render: r => fmt(r.debit) },
            { key: 'credit', label: 'Credit', width: 120, align: 'right', render: r => fmt(r.credit) },
          ]} />
        {d.changes.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <label style={lab}>Changes to how it is depreciated</label>
            {d.changes.map(c => (
              <div key={c.id} style={{ fontSize: 12, color: NAVY, padding: '3px 0', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {c.date}: {c.kind === 'correction' ? 'Correction of an error' : 'Change in estimate'}, {METHOD_LABEL[c.method]}{c.lifeMonths ? `, ${c.lifeMonths} months` : ''}{c.rate ? `, ${c.rate}%` : ''}{c.residual ? `, residual ${fmt(c.residual)}` : ''}{c.note ? `. ${c.note}` : ''}
              </div>
            ))}
          </div>
        )}
      </Section>
      {action && <ActionPopup kind={action} d={d} ctx={ctx} onClose={() => setAction(null)} run={run} />}
      {removing && (
        <DeleteConfirm eyebrow="FIXED ASSETS" title="Delete Asset" name={a.name} confirmLabel="Delete" onClose={() => setRemoving(false)}
          onConfirm={async () => { await del(`/accounting/fixed-assets/${id}`); ctx.toList() }}>
          Delete <strong style={{ color: NAVY }}>{a.name}</strong>? It has no entries in the books. This cannot be undone.
        </DeleteConfirm>
      )}
    </>
  )
}

/** Pictures of the asset, and its documents (its own, and the files on its vouchers such as the purchase invoice) */
function Files({ no, d, reload }) {
  const [busy, setBusy] = useState(''), [err, setErr] = useState('')
  const photos = d.files.filter(f => f.kind === 'photo'), docs = d.files.filter(f => f.kind !== 'photo')
  async function pick(kind, list) {
    setBusy(kind); setErr('')
    try {
      const files = []
      for (const file of Array.from(list)) { const u = await uploadFile(file, 'accounting'); files.push({ key: u.url, name: u.fileName, size: u.size, mimeType: u.mimeType }) }
      await post(`/accounting/fixed-assets/${d.asset.id}/files`, { kind, files })
      await reload()
    } catch (e) { setErr(errText(e, 'A file could not be uploaded (25 MB at most).')) } finally { setBusy('') }
  }
  const remove = async (f) => { await del(`/accounting/fixed-assets/${d.asset.id}/files/${f.id}`); reload() }
  const upBtn = (kind, accept, label) => (
    <label style={{ ...dialogBtn(TEAL), display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }}>
      {busy === kind ? 'Uploading…' : label}
      <input type="file" multiple accept={accept} hidden onChange={e => e.target.files?.length && pick(kind, e.target.files)} />
    </label>
  )
  const chip = { display: 'inline-flex', alignItems: 'center', gap: 6, maxWidth: 280, padding: '4px 10px', borderRadius: 20, background: '#fff', border: `1px solid ${P.border}`, fontSize: 12, color: NAVY }
  return (
    <>
      <Section n={no} title="Pictures" action={upBtn('photo', 'image/*', 'Add Pictures')}>
        {!photos.length ? <p style={{ fontSize: 12.5, color: NAVY, margin: 0 }}>No pictures yet.</p> : (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {photos.map(p => (
              <div key={p.id} style={{ position: 'relative' }}>
                <a href={fileHref(p.key, { name: p.name })} target="_blank" rel="noreferrer"><img src={fileHref(p.key)} alt={p.name} style={{ width: 150, height: 110, objectFit: 'cover', borderRadius: 10, border: `1px solid ${P.border}` }} /></a>
                <button type="button" onClick={() => remove(p)} title="Remove" style={{ position: 'absolute', top: 4, right: 4, width: 22, height: 22, borderRadius: 11, border: 'none', background: '#DC2626', color: '#fff', cursor: 'pointer', lineHeight: 1 }}>×</button>
              </div>
            ))}
          </div>
        )}
        {err && <p style={{ color: '#DC2626', fontSize: 12.5 }}>{err}</p>}
      </Section>
      <Section n={no + 1} title="Documents" action={upBtn('document', undefined, 'Add Documents')}>
        {!docs.length ? <p style={{ fontSize: 12.5, color: NAVY, margin: 0 }}>No documents yet. Files attached to its purchase entry show here too.</p> : (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {docs.map(x => (
              <span key={x.id} style={chip} title={x.kind === 'voucher' ? 'Attached to its entry' : x.name}>
                <a href={fileHref(x.key, { name: x.name })} target="_blank" rel="noreferrer" style={{ color: NAVY, textDecoration: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.name}</a>
                {x.kind === 'voucher' ? <span style={{ fontSize: 10.5, color: TEAL, fontWeight: 700 }}>entry</span>
                  : <button type="button" onClick={() => remove(x)} style={{ background: 'none', border: 'none', color: '#DC2626', cursor: 'pointer', fontSize: 14, padding: 0 }}>×</button>}
              </span>
            ))}
          </div>
        )}
      </Section>
    </>
  )
}

// ══ Actions on an asset (solid teal popups) ══════════════════════════════════

function ActionPopup({ kind, d, ctx, onClose, run }) {
  const a = d.asset, cur = d.current
  const [v, setV] = useState({ date: today(), kind: 'estimate', method: cur.method, lifeMonths: cur.lifeMonths ?? '', rate: cur.rate ?? '', totalUnits: cur.totalUnits ?? '', residual: cur.residual || '', portion: '100', month: today().slice(0, 7) })
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const set = (p) => setV(x => ({ ...x, ...p }))
  const dest = ctx.allClasses.find(c => c.accountId === v.toAccountId)
  const needFv = dest && (dest.model === 'fair_value') !== (a.model === 'fair_value')
  const needMethod = dest && dest.model !== 'fair_value' && (a.model === 'fair_value' || !a.availableDate)
  const T = {
    estimate: ['Change Estimate', 'Method, useful life, rate or residual value'],
    impairment: ['Impairment', 'Down to the recoverable amount (IAS 36)'],
    reversal: ['Reverse Impairment', 'Back up to the recoverable amount, never above what depreciation alone would leave'],
    'held-for-sale': ['Held for Sale', `${DEP_WORD[a.register]} stops (IFRS 5)`],
    'back-in-use': ['Back in Use', 'No longer held for sale; the depreciation it missed is charged'],
    scrap: ['Retire or Write Off', 'Taken out of use with nothing received, or a replaced part taken out'],
    transfer: ['Move to Another Class', 'Construction finished, a reclassification, or a change in use'],
    usage: ['Units Used', 'For units of production'],
  }[kind]
  async function go() {
    setBusy(true); setErr('')
    try {
      const body = {
        estimate: { date: v.date, kind: v.kind, ...methodBody(v), note: v.note || null },
        impairment: { date: v.date, recoverable: n(v.recoverable), note: v.note || null },
        reversal: { date: v.date, recoverable: n(v.recoverable), note: v.note || null },
        'held-for-sale': { date: v.date, fairValueLessCosts: v.fvlcs ? n(v.fvlcs) : null },
        'back-in-use': { date: v.date },
        scrap: { date: v.date, portion: Math.min(1, n(v.portion) / 100), note: v.note || null },
        transfer: { date: v.date, toAccountId: v.toAccountId, fairValue: v.fairValue ? n(v.fairValue) : null, availableDate: v.availableDate || null, ...(needMethod ? methodBody(v) : {}) },
        usage: { month: v.month, units: n(v.units) },
      }[kind]
      await run(kind, body)
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const date = kind !== 'usage' && <div><label style={lab}>Date *</label><DateInput value={v.date} max={today()} onChange={e => set({ date: e.target.value })} style={box} /></div>
  const note = ['estimate', 'impairment', 'reversal', 'scrap'].includes(kind) && <div style={{ gridColumn: 'span 2' }}><label style={lab}>{kind === 'estimate' ? 'Reason' : 'Note'}</label><input value={v.note ?? ''} onChange={e => set({ note: e.target.value })} style={box} /></div>
  return (
    <DialogShell width={640}>
      <DialogHead color={TEAL} eyebrow={a.code} title={T[0]} sub={T[1]} onClose={onClose} />
      <div style={{ padding: 18, overflowY: 'auto' }}>
        <div style={grid(2)}>
          {kind === 'estimate' && (
            <div style={{ gridColumn: 'span 2' }}><label style={lab}>This is</label>
              <StyledSelect compact value={v.kind} onChange={x => set({ kind: x })} options={[
                { value: 'estimate', label: 'A change in estimate: from the date on (IAS 8.36)' },
                { value: 'correction', label: 'A correction of an error: as if it had always been so (IAS 8.42)' },
              ]} /></div>
          )}
          {date}
          {(kind === 'impairment' || kind === 'reversal') && <div><label style={lab}>Recoverable amount *</label><MoneyInput value={v.recoverable ?? ''} onChange={x => set({ recoverable: x })} placeholder="0.00" style={{ ...box, textAlign: 'right' }} /></div>}
          {kind === 'held-for-sale' && <div><label style={lab}>Fair value less costs to sell</label><MoneyInput value={v.fvlcs ?? ''} onChange={x => set({ fvlcs: x })} placeholder="If lower than book value" style={{ ...box, textAlign: 'right' }} /></div>}
          {kind === 'scrap' && <div><label style={lab}>Part taken out %</label><input value={v.portion} onChange={e => set({ portion: e.target.value.replace(/[^\d.]/g, '') })} style={{ ...box, textAlign: 'right' }} /></div>}
          {kind === 'usage' && <>
            <div><label style={lab}>Month *</label><input type="month" value={v.month} max={today().slice(0, 7)} onChange={e => set({ month: e.target.value })} style={box} /></div>
            <div><label style={lab}>Units used *</label><input value={v.units ?? ''} onChange={e => set({ units: e.target.value.replace(/[^\d.]/g, '') })} style={{ ...box, textAlign: 'right' }} /></div>
          </>}
          {kind === 'transfer' && <>
            <div><label style={lab}>New class *</label><StyledSelect compact value={v.toAccountId ?? ''} onChange={x => set({ toAccountId: x })} options={ctx.allClasses.filter(c => c.accountId !== a.accountId).map(c => ({ value: c.accountId, label: c.accountName, code: c.accountCode }))} /></div>
            {needFv && <div><label style={lab}>Fair value at the date *</label><MoneyInput value={v.fairValue ?? ''} onChange={x => set({ fairValue: x })} placeholder="0.00" style={{ ...box, textAlign: 'right' }} /></div>}
            {!a.availableDate && <div><label style={lab}>Available for use</label><DateInput value={v.availableDate ?? ''} onChange={e => set({ availableDate: e.target.value })} style={box} /></div>}
          </>}
          {note}
        </div>
        {(kind === 'estimate' || needMethod) && <div style={{ marginTop: 10 }}><MethodFields v={v} set={set} /></div>}
        {err && <p style={{ color: '#DC2626', fontSize: 12.5, margin: '10px 0 0' }}>{err}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button type="button" onClick={onClose} style={dialogBtn('#fff', NAVY, P.border)}>Cancel</button>
          <button type="button" onClick={go} disabled={busy} style={{ ...dialogBtn(TEAL), opacity: busy ? 0.6 : 1 }}>{busy ? 'Posting…' : kind === 'usage' ? 'Save' : 'Post'}</button>
        </div>
      </div>
    </DialogShell>
  )
}

// ══ Opening register ═════════════════════════════════════════════════════════

const blankRow = (c) => ({ accountId: c?.accountId ?? '', name: '', subLocationId: '', locationId: '', availableDate: '', method: c?.method ?? 'slm', lifeMonths: c?.lifeMonths ?? '', rate: c?.rate ?? '', cost: '', accumulated: '', surplus: '' })

function OpeningRegister({ ctx }) {
  const [date, setDate] = useState(today())
  const [rows, setRows] = useState([blankRow(ctx.classes[0])])
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState('')
  const set = (i, p) => setRows(r => r.map((x, j) => (j === i ? { ...x, ...p } : x)))
  const reval = ctx.classes.some(c => c.model === 'revaluation')
  const filled = rows.filter(r => r.name.trim() || n(r.cost))
  const tot = (k) => filled.reduce((s, r) => s + n(r[k]), 0)
  async function go() {
    setBusy(true); setErr('')
    try {
      const r = await post('/accounting/fixed-assets/opening', { date, rows: filled.map(x => ({ accountId: x.accountId, name: x.name, locationId: x.locationId || null, subLocationId: x.subLocationId || null, availableDate: x.availableDate || null, ...methodBody(x), cost: n(x.cost), accumulated: n(x.accumulated), surplus: n(x.surplus) })) })
      setDone(r.message); setRows([blankRow(ctx.classes[0])])
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const th = { padding: '5px 8px', fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#1a1a1a', textAlign: 'center', whiteSpace: 'nowrap' }
  const td = { padding: '3px 4px' }
  const cin = { ...box, padding: '4px 7px', fontSize: 12, height: 28 }
  return (
    <>
      <AccHeader title="Opening Register" note="Assets the business already holds, at cost and depreciation as at the date the books start" />
      <Section n={1} title="Date the books start">
        <div style={{ width: 200 }}><DateInput value={date} onChange={e => setDate(e.target.value)} style={box} /></div>
        <p style={{ fontSize: 12, color: NAVY, margin: '8px 0 0' }}>Each asset goes in at its cost and the depreciation charged until this date, against Opening Balances Brought Forward. From then on the register depreciates what is left over the life that is left.</p>
      </Section>
      <Section n={2} title="Assets">
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 1250, fontFamily: F }}>
            <thead style={{ background: '#F2AC18' }}><tr>
              <th style={th}>#</th><th style={th}>Class</th><th style={th}>Asset name</th>
              {ctx.places.multi && <th style={th}>Office</th>}<th style={th}>Location</th><th style={th}>Available for use</th>
              <th style={th}>Method</th><th style={th}>Life (months) or rate %</th><th style={th}>Cost</th><th style={th}>Accumulated depreciation</th>{reval && <th style={th}>Surplus</th>}<th style={th}></th>
            </tr></thead>
            <tbody>
              {rows.map((r, i) => {
                const c = ctx.classes.find(x => x.accountId === r.accountId)
                return (
                  <tr key={i} style={{ borderBottom: `1px solid ${P.border}` }}>
                    <td style={{ ...td, textAlign: 'center', fontSize: 12, width: 34 }}>{i + 1}</td>
                    <td style={{ ...td, width: 190 }}><StyledSelect compact value={r.accountId} onChange={x => { const k = ctx.classes.find(y => y.accountId === x); set(i, { accountId: x, method: k?.method ?? 'slm', lifeMonths: k?.lifeMonths ?? '', rate: k?.rate ?? '' }) }} options={ctx.classes.map(k => ({ value: k.accountId, label: k.accountName }))} /></td>
                    <td style={td}><input value={r.name} onChange={e => set(i, { name: e.target.value })} style={cin} /></td>
                    {ctx.places.multi && <td style={{ ...td, width: 130 }}><StyledSelect compact value={r.locationId} onChange={x => set(i, { locationId: x, subLocationId: '' })} options={[{ value: '', label: 'None' }, ...ctx.places.offices.map(o => ({ value: o.id, label: o.name }))]} /></td>}
                    <td style={{ ...td, width: 130 }}><StyledSelect compact value={r.subLocationId} onChange={x => set(i, { subLocationId: x })} options={[{ value: '', label: 'None' }, ...ctx.places.subs.filter(s => !r.locationId || !s.locationId || s.locationId === r.locationId).map(s => ({ value: s.id, label: s.name }))]} /></td>
                    <td style={{ ...td, width: 130 }}><DateInput value={r.availableDate} onChange={e => set(i, { availableDate: e.target.value })} style={cin} /></td>
                    <td style={{ ...td, width: 150 }}>{c?.model === 'fair_value' ? <span style={{ fontSize: 11.5, color: TEAL }}>Fair value</span> : <StyledSelect compact value={r.method} onChange={x => set(i, { method: x })} options={METHOD_OPTS} />}</td>
                    <td style={{ ...td, width: 100 }}>{r.method === 'wdv'
                      ? <input value={r.rate} onChange={e => set(i, { rate: e.target.value.replace(/[^\d.]/g, '') })} placeholder="Rate %" style={{ ...cin, textAlign: 'right' }} />
                      : r.method !== 'none' && c?.model !== 'fair_value' && <input value={r.lifeMonths} onChange={e => set(i, { lifeMonths: e.target.value.replace(/\D/g, '') })} placeholder="Months" style={{ ...cin, textAlign: 'right' }} />}</td>
                    <td style={{ ...td, width: 130 }}><MoneyInput value={r.cost} onChange={x => set(i, { cost: x })} placeholder="0.00" style={{ ...cin, textAlign: 'right' }} /></td>
                    <td style={{ ...td, width: 130 }}>{c?.model !== 'fair_value' && <MoneyInput value={r.accumulated} onChange={x => set(i, { accumulated: x })} placeholder="0.00" style={{ ...cin, textAlign: 'right' }} />}</td>
                    {reval && <td style={{ ...td, width: 120 }}>{c?.model === 'revaluation' && <MoneyInput value={r.surplus} onChange={x => set(i, { surplus: x })} placeholder="0.00" style={{ ...cin, textAlign: 'right' }} />}</td>}
                    <td style={{ ...td, width: 26 }}>{rows.length > 1 && <button type="button" onClick={() => setRows(rs => rs.filter((_, j) => j !== i))} style={{ background: 'none', border: 'none', color: '#DC2626', fontSize: 18, cursor: 'pointer' }}>×</button>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 18, marginTop: 8 }}>
          <button type="button" onClick={() => setRows(r => [...r, blankRow(ctx.classes.find(c => c.accountId === r[r.length - 1]?.accountId) ?? ctx.classes[0])])} style={{ background: 'none', border: 'none', color: TEAL, fontWeight: 800, fontSize: 12, cursor: 'pointer' }}>+ Add a row</button>
          <span style={{ marginLeft: 'auto', fontSize: 12.5, color: NAVY }}>Cost <b>{fmt(tot('cost'))}</b>   Depreciation <b>{fmt(tot('accumulated'))}</b>   Book value <b>{fmt(tot('cost') - tot('accumulated'))}</b></span>
        </div>
      </Section>
      {err && <p style={{ color: '#DC2626', fontSize: 12.5 }}>{err}</p>}
      {done && <p style={{ color: '#16A34A', fontSize: 12.5, fontWeight: 700 }}>{done}</p>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <SecondaryButton onClick={ctx.toList}>Back to Register</SecondaryButton>
        <PrimaryButton onClick={go} disabled={busy || !filled.length}>{busy ? 'Posting…' : 'Post Opening Register'}</PrimaryButton>
      </div>
    </>
  )
}

// ══ Revaluation and fair value ═══════════════════════════════════════════════

function Revalue({ ctx }) {
  const fv = ctx.reg === 'investment'
  const usable = ctx.classes.filter(c => fv || c.model === 'revaluation')
  const [cls, setCls] = useState(usable[0]?.accountId ?? '')
  const [date, setDate] = useState(today()), [valuer, setValuer] = useState('')
  const [rows, setRows] = useState([]), [vals, setVals] = useState({})
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState('')
  const load = () => cls && get('/accounting/fixed-assets', { accountId: cls }).then(d => { setRows(d.rows.filter(r => r.status !== 'disposed' && r.cost !== 0)); setVals({}) }).catch(() => setRows([]))
  useEffect(() => { load() }, [cls]) // eslint-disable-line
  const c = usable.find(x => x.accountId === cls)
  async function go() {
    setBusy(true); setErr('')
    try {
      const r = await post('/accounting/fixed-assets/revalue', { accountId: cls, date, valuer: valuer || null, items: rows.filter(x => vals[x.id] !== undefined && vals[x.id] !== '').map(x => ({ assetId: x.id, fairValue: n(vals[x.id]) })) })
      setDone(r.message); load()
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <>
      <AccHeader title={fv ? 'Fair Value' : 'Revaluation'} note={fv ? 'Investment property remeasured to fair value (IAS 40.33)' : 'The whole class at once, at fair value (IAS 16.31-38)'} onBack={() => ctx.go('schedule')} />
      {!usable.length ? <p style={{ color: NAVY, fontSize: 13 }}>No class uses the revaluation model. Switch a class to it in Accounting Settings, Asset Classes.</p> : (
        <>
          <Section n={1} title="Class and date">
            <div style={grid(4)}>
              <div><label style={lab}>Class</label><StyledSelect compact value={cls} onChange={setCls} options={usable.map(x => ({ value: x.accountId, label: x.accountName, code: x.accountCode }))} /></div>
              <div><label style={lab}>Valuation date</label><DateInput value={date} max={today()} onChange={e => setDate(e.target.value)} style={box} /></div>
              <div style={{ gridColumn: 'span 2' }}><label style={lab}>Valuer</label><input value={valuer} onChange={e => setValuer(e.target.value)} style={box} /></div>
            </div>
            {fv && c?.model === 'cost' && <p style={{ fontSize: 12, color: TEAL, margin: '8px 0 0' }}>Investment property is on the cost model: fair values are noted for the notes to the accounts (IAS 40.79e), nothing is posted.</p>}
          </Section>
          <Section n={2} title="Fair values">
            <DataTable id="far-reval" rows={rows} rowKey={r => r.id} minWidth={760} emptyText="No assets in this class."
              columns={[
                { key: 'n', label: '#', width: 46, align: 'center', resizable: false, render: (_, i) => i + 1 },
                { key: 'code', label: 'Code', width: 96, render: r => r.code },
                { key: 'name', label: 'Asset', width: 240, render: r => r.name },
                { key: 'nbv', label: 'Book value today', width: 140, align: 'right', render: r => fmt(r.nbv) },
                { key: 'fv', label: 'Fair value', width: 150, align: 'right', render: r => <MoneyInput value={vals[r.id] ?? ''} onChange={x => setVals(p => ({ ...p, [r.id]: x }))} placeholder="0.00" style={{ ...box, padding: '3px 7px', height: 26, textAlign: 'right' }} /> },
                { key: 'diff', label: 'Change', width: 130, align: 'right', render: r => vals[r.id] ? <span style={{ color: n(vals[r.id]) >= r.nbv ? '#16A34A' : '#DC2626', fontWeight: 700 }}>{fmt(n(vals[r.id]) - r.nbv)}</span> : '' },
              ]} />
          </Section>
          {err && <p style={{ color: '#DC2626', fontSize: 12.5 }}>{err}</p>}
          {done && <p style={{ color: '#16A34A', fontSize: 12.5, fontWeight: 700 }}>{done}</p>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <SecondaryButton onClick={ctx.toList}>Back to Register</SecondaryButton>
            <PrimaryButton onClick={go} disabled={busy || !rows.some(x => vals[x.id])}>{busy ? 'Posting…' : 'Post'}</PrimaryButton>
          </div>
        </>
      )}
    </>
  )
}

// ══ Movement (IAS 16.73(e), IAS 38.118(e), IAS 40.76) ════════════════════════
// Laid out as the note in the accounts: the movements down the side, one column a class and the total. A line nothing
// moved on is left out, and Other catches anything the named lines do not cover, so each block always adds up.

function movementLines(dep, classes) {
  const mv = (part, ...kinds) => (r) => kinds.reduce((s, k) => s + (r.moves[k]?.[part] ?? 0), 0)
  const block = (part, open, close, named) => [
    ['Opening balance', open, 'keep'], ...named,
    ['Other', r => close(r) - open(r) - named.reduce((s, [, get]) => s + get(r), 0)], ['Closing balance', close, 'total'],
  ]
  const all = [
    ['Cost', null, 'group'],
    ...block('gross', r => r.grossOpen, r => r.grossClose, [
      ['Brought in on Opening Register', mv('gross', 'opening')], ['Additions', mv('gross', 'addition', 'reduction'), 'keep'], ['Disposals', mv('gross', 'disposal')],
      ['Revaluation and fair value', mv('gross', 'revaluation', 'fair_value')], ['Transfers', mv('gross', 'transfer')]]),
    [`Accumulated ${dep.toLowerCase()}`, null, 'group'],
    ...block('acc', r => r.accOpen, r => r.accClose, [
      ['Brought in on Opening Register', mv('acc', 'opening')], [`${dep} for the period`, mv('acc', 'depreciation'), 'keep'], ['Impairment', mv('acc', 'impairment', 'reversal')],
      ['Disposals', mv('acc', 'disposal')], ['Revaluation', mv('acc', 'revaluation')], ['Transfers', mv('acc', 'transfer')]]),
    ['Book value', null, 'group'],
    ['At the start', r => r.grossOpen - r.accOpen, 'keep'], ['At the end', r => r.grossClose - r.accClose, 'total'],
  ]
  return all.map(([label, get, kind], i) => {
    const vals = get ? classes.map(get) : []
    return { key: i, label, kind, vals, total: vals.reduce((s, v) => s + v, 0) }
  }).filter(l => l.kind || l.vals.some(v => Math.abs(v) >= 0.01))
}

function Schedule({ ctx }) {
  const [from, setFrom] = useState(yearStart(today())), [to, setTo] = useState(today())
  const [d, setD] = useState(null), [proof, setProof] = useState(false)
  useEffect(() => { setD(null); get('/accounting/fixed-assets/schedule', { register: ctx.reg, from, to }).then(setD).catch(() => setD({ rows: [], recon: [] })) }, [ctx.reg, from, to])
  const dep = DEP_WORD[ctx.reg], classes = d?.rows ?? [], recon = d?.recon ?? []
  const lines = classes.length ? movementLines(dep, classes) : []
  const sum = (f) => classes.reduce((s, r) => s + f(r), 0)
  const moved = (part, ...kinds) => sum(r => kinds.reduce((s, k) => s + (r.moves[k]?.[part] ?? 0), 0))
  const start = sum(r => r.grossOpen - r.accOpen), end = sum(r => r.grossClose - r.accClose), charge = moved('acc', 'depreciation')
  // Brought in on Opening Register comes with its depreciation, so it counts at book value
  const added = moved('gross', 'opening', 'addition', 'reduction') - moved('acc', 'opening'), gone = moved('acc', 'disposal') - moved('gross', 'disposal')
  const heads = ['Movement', ...classes.map(c => c.family), 'Total'], title = `${TITLE[ctx.reg]} Movement`, subtitle = `${from} to ${to}`
  const kinds = lines.map(l => (l.kind === 'keep' ? null : l.kind ?? null))
  const body = (f) => lines.map(l => (l.kind === 'group' ? [l.label, ...heads.slice(1).map(() => '')] : [l.label, ...[...l.vals, l.total].map(f)]))
  const pdf = () => makePDF({ title, subtitle, orientation: classes.length > 3 ? 'landscape' : 'portrait', cols: heads.map((label, i) => ({ label, right: i > 0 })), body: body(fmt), rowKinds: kinds })
  const xlsx = () => makeXLSX({ filename: `${title}.xlsx`, sheetName: 'Movement', title, subtitle, headers: heads, rows: body(v => v), rowKinds: kinds, moneyCols: heads.map((_, i) => i).slice(1) })
  const bad = recon.filter(r => Math.abs(r.difference) >= 0.01), shown = proof || bad.length > 0
  return (
    <>
      <AccHeader title={title} onBack={ctx.toList} actions={<SecondaryButton onClick={() => ctx.go('revalue')}>{ctx.reg === 'investment' ? 'Fair Value' : 'Revalue Assets'}</SecondaryButton>} />
      <Cards>
        <Card label="At the start" value={fmt(start)} note="Book value" icon={ICON.wallet} tone={TONE.navy} />
        <Card label="Added" value={fmt(added)} note={moved('acc', 'opening') ? 'Net of depreciation brought in' : 'At cost'} icon={ICON.plus} tone={TONE.green} />
        <Card label={dep} value={fmt(charge)} note="Charged in the period" icon={CARD_ICON.down} tone={TONE.purple} />
        <Card label="Disposed" value={fmt(gone)} note="At book value" icon={ICON.minus} tone={TONE.red} />
        <Card label="Other changes" value={fmt(Math.round((end - start - added + charge + gone) * 100) / 100)} note="Revaluation, impairment, transfers" icon={CARD_ICON.swap} tone={TONE.gold} />
        <Card label="At the end" value={fmt(end)} note="Book value" icon={ICON.wallet} tone={TONE.teal} />
      </Cards>
      <FilterBar>
        <FilterPills value={ctx.reg} onChange={ctx.setReg} options={REG_PILLS} />
        <FilterSep />
        <FilterDate value={from} onChange={setFrom} title="From" />
        <FilterDate value={to} onChange={setTo} title="To" />
        <FilterCount>{classes.length} class{classes.length === 1 ? '' : 'es'}</FilterCount>
        <ExportBtn disabled={!classes.length} onPDF={pdf} onXLSX={xlsx} />
      </FilterBar>
      <DataTable rows={lines} loading={!d} rowKey={l => l.key} minWidth={260 + (classes.length + 1) * 130} emptyText="Nothing in this register for the period."
        rowStyle={l => (l.kind === 'group' ? { background: '#E0F2F4', fontWeight: 800 } : l.kind === 'total' ? { fontWeight: 800 } : undefined)}
        columns={[
          { key: 'label', label: 'Movement', width: 260, resizable: false, render: l => <span style={{ color: l.kind === 'group' ? TEAL : NAVY, paddingLeft: l.kind === 'group' ? 0 : 12 }}>{l.label}</span> },
          ...classes.map((c, i) => ({ key: `c${i}`, label: c.family, width: 130, align: 'right', resizable: false, render: l => (l.kind === 'group' ? '' : fmt(l.vals[i])) })),
          { key: 'total', label: 'Total', width: 130, align: 'right', resizable: false, render: l => (l.kind === 'group' ? '' : <b style={{ color: NAVY }}>{fmt(l.total)}</b>) },
        ]} />
      {recon.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: shown ? 8 : 0, fontFamily: F }}>
            <Chip tone={bad.length ? ['#B91C1C', '#FEE2E2'] : ['#166534', '#DCFCE7']}>{bad.length ? `${bad.length} account${bad.length === 1 ? '' : 's'} differ from the ledger` : 'Register agrees with the ledger on every account'}</Chip>
            {!bad.length && <button type="button" onClick={() => setProof(!proof)} style={{ background: 'none', border: 'none', padding: 0, color: TEAL, fontWeight: 800, fontSize: 12, cursor: 'pointer' }}>{proof ? 'Hide accounts' : 'Show accounts'}</button>}
          </div>
          {shown && <DataTable id="far-recon" rows={recon} rowKey={r => r.accountId} minWidth={760}
            columns={[
              { key: 'n', label: '#', width: 46, align: 'center', resizable: false, render: (_, i) => i + 1 },
              { key: 'accountCode', label: 'Code', width: 110, render: r => r.accountCode },
              { key: 'accountName', label: 'Account', width: 300, render: r => r.accountName },
              { key: 'ledger', label: 'Ledger', width: 140, align: 'right', render: r => fmt(r.ledger) },
              { key: 'register', label: 'Register', width: 140, align: 'right', render: r => fmt(r.register) },
              { key: 'difference', label: 'Difference', width: 130, align: 'right', render: r => <b style={{ color: Math.abs(r.difference) >= 0.01 ? '#DC2626' : '#16A34A' }}>{fmt(r.difference)}</b> },
            ]} />}
        </div>
      )}
    </>
  )
}
