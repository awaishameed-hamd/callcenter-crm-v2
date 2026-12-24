// @ts-nocheck
'use client'

// Dimensions: Locations, Cost Centres and Projects that transactions can be tagged with. Services share the panel but
// sit under Customers: they are what is sold, not a dimension (user, 2026-12-18).

import { useState, useEffect, useCallback } from 'react'
import api from './accApi'
import DataTable from '@/components/ui/DataTable'
import PillSelect from '@/components/ui/PillSelect'
import { FilterBar, FilterSearch, FilterCount, PrimaryButton, PlusIcon, pillBtn } from '@/components/ui/PageChrome'
import { DeleteConfirm } from '@/components/ui/DeleteConfirm'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'
import { P, Btn, Input, Select, Modal, AccHeader } from './shared'
import { useAccSettings } from './arShared'
import { SALE_TYPES } from './fbrShared'
// ══════════════════════════════════════════════════════════════════════════════
// DIMENSIONS TAB: Locations, Cost Centres, Projects
// ══════════════════════════════════════════════════════════════════════════════

const DIM_TABS = [
  { key: 'locations',    label: 'Locations' },
  { key: 'cost_centres', label: 'Cost Centres' },
  { key: 'projects',     label: 'Projects' },
]

// Cost centres and services share one panel: code, name, description (user, 2026-12-17)
const SIMPLE = {
  cost_centres: { path: 'cost-centres', noun: 'cost centre', Noun: 'Cost Centre', name: 'e.g. Marketing', desc: 'What does this cost centre cover?' },
  services:     { path: 'services',     noun: 'service',     Noun: 'Service',     name: 'e.g. Medicare transfers', desc: 'What is this service?' },
}

/** Heading and teal filter bar shared by the panels: the Faster One title, the section pills and Add, then search and count. */
function DimTop({ nav, addLabel, onAdd, search, setSearch, noun, count, children = null }) {
  return (
    <>
      <AccHeader title={nav.title ?? 'Dimensions'} note={nav.desc} onBack={nav.onBack} actions={<>{nav.pills}<PrimaryButton onClick={onAdd}><PlusIcon /> {addLabel}</PrimaryButton></>} />
      <FilterBar>
        <FilterSearch value={search} onChange={setSearch} placeholder={`Search ${noun}s`} width={200} />
        {children}
        <FilterCount>{count} {noun}{count !== 1 ? 's' : ''}</FilterCount>
      </FilterBar>
    </>
  )
}

const STATUS_COLORS = {
  active:    { bg: '#E8F5E9', text: '#2E7D32', label: 'Active' },
  completed: { bg: '#E3F2FD', text: '#1565C0', label: 'Completed' },
  on_hold:   { bg: '#FFF8E1', text: '#F57F17', label: 'On Hold' },
  cancelled: { bg: '#FFEBEE', text: '#C62828', label: 'Cancelled' },
}

// The CRM's gold DataTable with a # column first; Edit, Disable and Delete are on a row's right-click (user, 2026-12-19).
// A disabled one is faint. The red popup shows the API's refusal (already used on a voucher line) itself.
function DimTable({ id, what, cols, rows, loading, onEdit, onToggle, onDelete, emptyMsg }) {
  const menu = useRowMenu()
  const [removing, setRemoving] = useState(null)
  return (
    <>
    <DataTable id={id} rows={rows} loading={loading} rowKey={r => String(r.id)} emptyText={emptyMsg} minWidth={760}
      onRowContextMenu={(e, row) => menu.open(e, row)} rowStyle={row => ({ cursor: 'context-menu', ...(row.is_active ? {} : { opacity: 0.55 }) })}
      columns={[
        { key: 'n', label: '#', width: 50, resizable: false, render: (_, i) => i + 1 },
        ...cols.map(c => ({ key: c.key, label: c.label, width: c.width ?? 140, align: c.right ? 'right' : 'left', cellStyle: c.muted ? { color: P.muted } : undefined, render: c.render })),
      ]} />
    {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[
      { label: 'Edit', onClick: () => onEdit(menu.menu.row) },
      menu.menu.row.is_active ? { label: 'Disable', tone: 'warn', onClick: () => onToggle(menu.menu.row) } : { label: 'Enable', tone: 'ok', onClick: () => onToggle(menu.menu.row) },
      { label: 'Delete', tone: 'danger', onClick: () => setRemoving(menu.menu.row) },
    ]} />}
    {removing && (
      <DeleteConfirm eyebrow={what === 'Service' ? 'SERVICES' : 'DIMENSIONS'} title={`Delete ${what}`} name={removing.name} confirmLabel="Delete" onClose={() => setRemoving(null)} onConfirm={async () => { await onDelete(removing); setRemoving(null) }}>
        Delete <strong style={{ color: P.navyGr }}>{removing.name}</strong>? This cannot be undone. One already used on an entry cannot be deleted; disable it instead.
      </DeleteConfirm>
    )}
    </>
  )
}

// ── Locations Panel ───────────────────────────────────────────────────────────
function LocationsPanel({ nav }) {
  const [rows, setRows]     = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [modal, setModal]   = useState(false)
  const [editing, setEditing] = useState(null)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg]       = useState(null)

  const blank = { code: '', name: '', address: '', city: '', country: 'Pakistan', notes: '' }
  const [form, setForm] = useState(blank)
  const setF = (k, v) => setForm(p => ({ ...p, [k]: v }))

  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), 3000); return () => clearTimeout(t) }, [msg])

  const fetchRows = useCallback(async () => {
    setLoading(true)
    try { const r = await api.get('/accounting/dimensions/locations', { params: { search } }); setRows(r.data.data) }
    finally { setLoading(false) }
  }, [search])
  useEffect(() => { fetchRows() }, [fetchRows])

  const openAdd  = () => { setEditing(null); setForm(blank); setModal(true) }
  const openEdit = (row) => { setEditing(row); setForm({ code: row.code, name: row.name, address: row.address ?? '', city: row.city ?? '', country: row.country ?? 'Pakistan', notes: row.notes ?? '' }); setModal(true) }

  const save = async (e) => {
    e.preventDefault(); setSaving(true)
    try {
      if (editing) await api.put(`/accounting/dimensions/locations/${editing.id}`, form)
      else         await api.post('/accounting/dimensions/locations', form)
      setModal(false); fetchRows()
      setMsg({ type: 'ok', text: editing ? 'Location updated.' : 'Location added.' })
    } catch (err) { setMsg({ type: 'err', text: err.response?.data?.message ?? 'Save failed.' }) }
    finally { setSaving(false) }
  }

  const toggle = async (row) => {
    try { await api.patch(`/accounting/dimensions/locations/${row.id}/toggle`); fetchRows() }
    catch { setMsg({ type: 'err', text: 'Toggle failed.' }) }
  }

  const del = async (row) => { await api.delete(`/accounting/dimensions/locations/${row.id}`); fetchRows(); setMsg({ type: 'ok', text: 'Deleted.' }) }

  const cols = [
    { key: 'code',    label: 'Code',    nowrap: true, render: r => <span className="font-black" style={{ color: P.tealGr }}>{r.code}</span> },
    { key: 'name', label: 'Name', width: 200, render: r => <span className="font-bold">{r.name}</span> },
    { key: 'city',    label: 'City',    muted: true },
    { key: 'country', label: 'Country', muted: true },
    { key: 'notes', label: 'Notes', width: 220, muted: true, render: r => <span style={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', display: 'block', whiteSpace: 'nowrap' }}>{r.notes || ''}</span> },
    { key: 'is_active', label: 'Status', render: r => (
      <span className="px-2 py-0.5 rounded-full text-xs font-bold" style={{ background: r.is_active ? '#E8F5E9' : '#F5F5F5', color: r.is_active ? '#2E7D32' : P.muted }}>
        {r.is_active ? 'Active' : 'Disabled'}
      </span>
    )},
  ]

  return (
    <div>
      {msg && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-2 rounded-full shadow-lg text-xs font-bold"
          style={{ background: msg.type === 'ok' ? '#E8F5E9' : '#FFEBEE', color: msg.type === 'ok' ? '#2E7D32' : P.red, border: `1px solid ${msg.type === 'ok' ? '#A5D6A7' : '#FFCDD2'}` }}>
          <span>{msg.type === 'ok' ? '✓' : '✕'}</span><span>{msg.text}</span>
          <button onClick={() => setMsg(null)} className="opacity-50 hover:opacity-100 ml-1">×</button>
        </div>
      )}
      <DimTop nav={nav} addLabel="Add Location" onAdd={openAdd} search={search} setSearch={setSearch} noun="location" count={rows.length} />
      <DimTable id="acc-dim-locations" what="Location" cols={cols} rows={rows} loading={loading} onEdit={openEdit} onToggle={toggle} onDelete={del} emptyMsg="No locations yet. Click Add Location to create one." />

      <Modal open={modal} onClose={() => setModal(false)} title={editing ? 'Edit Location' : 'Add Location'}
        width="max-w-lg" headerStyle={{ background: `linear-gradient(135deg, ${P.tealDk} 0%, ${P.tealGr} 100%)` }}>
        <form onSubmit={save} className="space-y-3 p-1">
          <div className={editing ? 'grid grid-cols-2 gap-3' : ''}>
            {editing && <Input label="Location Code" value={form.code} onChange={v => setF('code', v)} required />}
            <Input label="Location Name" value={form.name} onChange={v => setF('name', v)} required placeholder="e.g. Lahore Branch" />
          </div>
          <Input label="Address" value={form.address} onChange={v => setF('address', v)} placeholder="Street address…" />
          <div className="grid grid-cols-2 gap-3">
            <Input label="City" value={form.city} onChange={v => setF('city', v)} placeholder="e.g. Lahore" />
            <Input label="Country" value={form.country} onChange={v => setF('country', v)} placeholder="e.g. Pakistan" />
          </div>
          <Input label="Notes" value={form.notes} onChange={v => setF('notes', v)} placeholder="Optional notes…" />
          <div className="flex justify-end gap-2 pt-1">
            <Btn variant="ghost" type="button" onClick={() => setModal(false)}>Cancel</Btn>
            <Btn type="submit" disabled={saving}>{saving ? 'Saving…' : editing ? 'Update Location' : 'Add Location'}</Btn>
          </div>
        </form>
      </Modal>
    </div>
  )
}

// ── Cost Centres and Services Panel ───────────────────────────────────────────
function SimplePanel({ nav, kind }) {
  const S = SIMPLE[kind]
  const [rows, setRows]       = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch]   = useState('')
  const [modal, setModal]     = useState(false)
  const [editing, setEditing] = useState(null)
  const [saving, setSaving]   = useState(false)
  const [msg, setMsg]         = useState(null)

  // What FBR's digital invoice asks about a service; empty takes what is in Settings
  const fbr = useAccSettings()?.fbr, atFbr = kind === 'services' && !!fbr?.on
  const blank = { code: '', name: '', description: '', ...(atFbr ? { hs_code: '', sale_type: '', uom: '' } : {}) }
  const [form, setForm] = useState(blank)
  const setF = (k, v) => setForm(p => ({ ...p, [k]: v }))

  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), 3000); return () => clearTimeout(t) }, [msg])

  const fetchRows = useCallback(async () => {
    setLoading(true)
    try { const r = await api.get(`/accounting/dimensions/${S.path}`, { params: { search } }); setRows(r.data.data) }
    finally { setLoading(false) }
  }, [search, S.path])
  useEffect(() => { fetchRows() }, [fetchRows])

  const openAdd  = () => { setEditing(null); setForm(blank); setModal(true) }
  const openEdit = (row) => { setEditing(row); setForm({ code: row.code, name: row.name, description: row.description ?? '', ...(atFbr ? { hs_code: row.hs_code ?? '', sale_type: row.sale_type ?? '', uom: row.uom ?? '' } : {}) }); setModal(true) }

  const save = async (e) => {
    e.preventDefault(); setSaving(true)
    try {
      if (editing) await api.put(`/accounting/dimensions/${S.path}/${editing.id}`, form)
      else         await api.post(`/accounting/dimensions/${S.path}`, form)
      setModal(false); fetchRows()
      setMsg({ type: 'ok', text: `${S.Noun} ${editing ? 'updated' : 'added'}.` })
    } catch (err) { setMsg({ type: 'err', text: err.response?.data?.message ?? 'Save failed.' }) }
    finally { setSaving(false) }
  }

  const toggle = async (row) => {
    try { await api.patch(`/accounting/dimensions/${S.path}/${row.id}/toggle`); fetchRows() }
    catch { setMsg({ type: 'err', text: 'Toggle failed.' }) }
  }

  const del = async (row) => { await api.delete(`/accounting/dimensions/${S.path}/${row.id}`); fetchRows(); setMsg({ type: 'ok', text: 'Deleted.' }) }

  const cols = [
    { key: 'code', label: 'Code', nowrap: true, render: r => <span className="font-black" style={{ color: P.tealGr }}>{r.code}</span> },
    { key: 'name', label: 'Name', width: 200, render: r => <span className="font-bold">{r.name}</span> },
    { key: 'description', label: 'Description', width: 300, muted: true },
    { key: 'is_active', label: 'Status', render: r => (
      <span className="px-2 py-0.5 rounded-full text-xs font-bold" style={{ background: r.is_active ? '#E8F5E9' : '#F5F5F5', color: r.is_active ? '#2E7D32' : P.muted }}>
        {r.is_active ? 'Active' : 'Disabled'}
      </span>
    )},
  ]

  return (
    <div>
      {msg && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-2 rounded-full shadow-lg text-xs font-bold"
          style={{ background: msg.type === 'ok' ? '#E8F5E9' : '#FFEBEE', color: msg.type === 'ok' ? '#2E7D32' : P.red, border: `1px solid ${msg.type === 'ok' ? '#A5D6A7' : '#FFCDD2'}` }}>
          <span>{msg.type === 'ok' ? '✓' : '✕'}</span><span>{msg.text}</span>
          <button onClick={() => setMsg(null)} className="opacity-50 hover:opacity-100 ml-1">×</button>
        </div>
      )}
      <DimTop nav={nav} addLabel={`Add ${S.Noun}`} onAdd={openAdd} search={search} setSearch={setSearch} noun={S.noun} count={rows.length} />
      <DimTable id={`acc-dim-${S.path}`} what={S.Noun} cols={cols} rows={rows} loading={loading} onEdit={openEdit} onToggle={toggle} onDelete={del} emptyMsg={`No ${S.noun}s yet. Click Add ${S.Noun} to create one.`} />

      <Modal open={modal} onClose={() => setModal(false)} title={`${editing ? 'Edit' : 'Add'} ${S.Noun}`}
        width="max-w-md" headerStyle={{ background: `linear-gradient(135deg, ${P.tealDk} 0%, ${P.tealGr} 100%)` }}>
        <form onSubmit={save} className="space-y-3 p-1">
          <div className={editing ? 'grid grid-cols-2 gap-3' : ''}>
            {editing && <Input label="Code" value={form.code} onChange={v => setF('code', v)} required />}
            <Input label="Name" value={form.name} onChange={v => setF('name', v)} required placeholder={S.name} />
          </div>
          <Input label="Description" value={form.description} onChange={v => setF('description', v)} placeholder={S.desc} />
          {atFbr && 'hs_code' in form && <>
            <Select label="FBR sale type" value={form.sale_type} onChange={v => setF('sale_type', v)} options={SALE_TYPES} placeholder={`As in Settings (${fbr.saleType})`} />
            <div className="grid grid-cols-2 gap-3">
              <Input label="FBR HS code" value={form.hs_code} onChange={v => setF('hs_code', v)} placeholder={fbr.hsCode ?? '9815.6000'} />
              <Input label="FBR unit" value={form.uom} onChange={v => setF('uom', v)} placeholder={fbr.uom} />
            </div>
          </>}
          <div className="flex justify-end gap-2 pt-1">
            <Btn variant="ghost" type="button" onClick={() => setModal(false)}>Cancel</Btn>
            <Btn type="submit" disabled={saving}>{saving ? 'Saving…' : `${editing ? 'Update' : 'Add'} ${S.Noun}`}</Btn>
          </div>
        </form>
      </Modal>
    </div>
  )
}

// ── Projects Panel ────────────────────────────────────────────────────────────
function ProjectsPanel({ nav }) {
  const [rows, setRows]       = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch]   = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [modal, setModal]     = useState(false)
  const [editing, setEditing] = useState(null)
  const [saving, setSaving]   = useState(false)
  const [msg, setMsg]         = useState(null)

  const blank = { code: '', name: '', client_name: '', start_date: '', end_date: '', budget: '', status: 'active', description: '' }
  const [form, setForm] = useState(blank)
  const setF = (k, v) => setForm(p => ({ ...p, [k]: v }))

  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), 3000); return () => clearTimeout(t) }, [msg])

  const fetchRows = useCallback(async () => {
    setLoading(true)
    try { const r = await api.get('/accounting/dimensions/projects', { params: { search, status: statusFilter } }); setRows(r.data.data) }
    finally { setLoading(false) }
  }, [search, statusFilter])
  useEffect(() => { fetchRows() }, [fetchRows])

  const openAdd  = () => { setEditing(null); setForm(blank); setModal(true) }
  const openEdit = (row) => {
    setEditing(row)
    setForm({ code: row.code, name: row.name, client_name: row.client_name ?? '', start_date: row.start_date ?? '', end_date: row.end_date ?? '', budget: row.budget ?? '', status: row.status, description: row.description ?? '' })
    setModal(true)
  }

  const save = async (e) => {
    e.preventDefault(); setSaving(true)
    try {
      const payload = { ...form, budget: form.budget === '' ? null : parseFloat(form.budget) }
      if (editing) await api.put(`/accounting/dimensions/projects/${editing.id}`, payload)
      else         await api.post('/accounting/dimensions/projects', payload)
      setModal(false); fetchRows()
      setMsg({ type: 'ok', text: editing ? 'Project updated.' : 'Project added.' })
    } catch (err) { setMsg({ type: 'err', text: err.response?.data?.message ?? 'Save failed.' }) }
    finally { setSaving(false) }
  }

  const toggle = async (row) => {
    try { await api.patch(`/accounting/dimensions/projects/${row.id}/toggle`); fetchRows() }
    catch { setMsg({ type: 'err', text: 'Toggle failed.' }) }
  }

  const del = async (row) => { await api.delete(`/accounting/dimensions/projects/${row.id}`); fetchRows(); setMsg({ type: 'ok', text: 'Deleted.' }) }

  const cols = [
    { key: 'code', label: 'Code', nowrap: true, render: r => <span className="font-black" style={{ color: P.tealGr }}>{r.code}</span> },
    { key: 'name', label: 'Name', width: 200, render: r => <span className="font-bold">{r.name}</span> },
    { key: 'client_name', label: 'Client', muted: true },
    { key: 'start_date',  label: 'Start',  muted: true, nowrap: true },
    { key: 'end_date',    label: 'End',    muted: true, nowrap: true },
    { key: 'budget', label: 'Budget', right: true, render: r => r.budget ? <span style={{ color: P.navyGr, fontWeight: 700 }}>PKR {Number(r.budget).toLocaleString()}</span> : <span style={{ color: P.muted }}></span> },
    { key: 'status', label: 'Status', render: r => {
      const s = STATUS_COLORS[r.status] ?? STATUS_COLORS.active
      return <span className="px-2 py-0.5 rounded-full text-xs font-bold" style={{ background: s.bg, color: s.text }}>{s.label}</span>
    }},
  ]

  return (
    <div>
      {msg && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-2 rounded-full shadow-lg text-xs font-bold"
          style={{ background: msg.type === 'ok' ? '#E8F5E9' : '#FFEBEE', color: msg.type === 'ok' ? '#2E7D32' : P.red, border: `1px solid ${msg.type === 'ok' ? '#A5D6A7' : '#FFCDD2'}` }}>
          <span>{msg.type === 'ok' ? '✓' : '✕'}</span><span>{msg.text}</span>
          <button onClick={() => setMsg(null)} className="opacity-50 hover:opacity-100 ml-1">×</button>
        </div>
      )}
      <DimTop nav={nav} addLabel="Add Project" onAdd={openAdd} search={search} setSearch={setSearch} noun="project" count={rows.length}>
        <PillSelect value={statusFilter} onChange={setStatusFilter} dimValue="" minWidth={140} searchable={false}
          options={[{ value: '', label: 'All statuses' }, { value: 'active', label: 'Active' }, { value: 'completed', label: 'Completed' }, { value: 'on_hold', label: 'On Hold' }, { value: 'cancelled', label: 'Cancelled' }]} />
      </DimTop>
      <DimTable id="acc-dim-projects" what="Project" cols={cols} rows={rows} loading={loading} onEdit={openEdit} onToggle={toggle} onDelete={del} emptyMsg="No projects yet. Click Add Project to create one." />

      <Modal open={modal} onClose={() => setModal(false)} title={editing ? 'Edit Project' : 'Add Project'}
        width="max-w-xl" headerStyle={{ background: `linear-gradient(135deg, ${P.tealDk} 0%, ${P.tealGr} 100%)` }}>
        <form onSubmit={save} className="space-y-3 p-1">
          <div className={editing ? 'grid grid-cols-2 gap-3' : ''}>
            {editing && <Input label="Project Code" value={form.code} onChange={v => setF('code', v)} required />}
            <Input label="Project Name" value={form.name} onChange={v => setF('name', v)} required placeholder="e.g. Website Redesign" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label="Client Name" value={form.client_name} onChange={v => setF('client_name', v)} placeholder="e.g. ABC Corp" />
            <Select label="Status" value={form.status} onChange={v => setF('status', v)} required
              options={[{ value:'active',label:'Active'},{ value:'completed',label:'Completed'},{ value:'on_hold',label:'On Hold'},{ value:'cancelled',label:'Cancelled'}]} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Input label="Start Date" type="date" value={form.start_date} onChange={v => setF('start_date', v)} />
            <Input label="End Date"   type="date" value={form.end_date}   onChange={v => setF('end_date', v)} />
            <Input label="Budget (PKR)" type="money" value={form.budget} onChange={v => setF('budget', v)} placeholder="0.00" />
          </div>
          <Input label="Description" value={form.description} onChange={v => setF('description', v)} placeholder="Brief description of this project…" />
          <div className="flex justify-end gap-2 pt-1">
            <Btn variant="ghost" type="button" onClick={() => setModal(false)}>Cancel</Btn>
            <Btn type="submit" disabled={saving}>{saving ? 'Saving…' : editing ? 'Update Project' : 'Add Project'}</Btn>
          </div>
        </form>
      </Modal>
    </div>
  )
}

/** Services, opened from Customers. */
export const ServicesPanel = ({ onBack }) => (
  <SimplePanel kind="services" nav={{ title: 'Services', desc: 'What you sell: pick one on invoice and receipt lines, then see sales by service', onBack }} />
)

// ── DimensionsTab wrapper ─────────────────────────────────────────────────────
export function DimensionsTab() {
  const [dim, setDim] = useState('locations')
  // The section pills sit in the heading, as the Sales Dashboard's (user, 2026-12-19)
  const pills = (
    <div style={{ display: 'flex', gap: 2, background: '#fff', border: `1px solid ${P.border}`, borderRadius: 8, padding: 3 }}>
      {DIM_TABS.map(t => (
        <button key={t.key} type="button" onClick={() => setDim(t.key)}
          style={pillBtn(dim === t.key)}>
          {t.label}
        </button>
      ))}
    </div>
  )
  const nav = { pills }

  return (
    <div>
      {dim === 'locations'    && <LocationsPanel nav={nav} />}
      {SIMPLE[dim]            && <SimplePanel key={dim} nav={nav} kind={dim} />}
      {dim === 'projects'     && <ProjectsPanel nav={nav} />}
    </div>
  )
}
