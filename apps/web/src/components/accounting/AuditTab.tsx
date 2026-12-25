// @ts-nocheck
'use client'

// Audit Trail (user, 2026-12-23; redesigned 2026-12-25): what was done to the books, day by day, in plain words: who, what
// and how much. The rows are written by the database itself (triggers), so nothing escapes them and nothing here can change
// them; the server puts them into words (audit-words.ts). One line is one save; opening it shows everything that save touched.

import { useEffect, useState } from 'react'
import PillSelect from '@/components/ui/PillSelect'
import DataTable from '@/components/ui/DataTable'
import { FilterBar, FilterSearch, FilterSep, FilterCount, Pager, StatCard } from '@/components/ui/PageChrome'
import { DialogShell, DialogHead } from '@/components/ui/DeleteConfirm'
import { P, usePeriod, PeriodPicker, AccHeader, fmt } from './shared'
import { get, errText, Panel, panelBtn, F } from './arShared'
import { voucherEntry, VoucherView } from './GeneralLedgerTab'
import { TransactionsTab } from './TransactionsTab'

const NAVY = P.navyGr, TEAL = P.tealGr
const ACTION = {
  insert: { label: 'Added',   did: 'added',   ink: '#166534', fill: '#DCFCE7', icon: 'M12 5v14M5 12h14' },
  update: { label: 'Changed', did: 'changed', ink: TEAL,      fill: '#E0F2F4', icon: 'M4 20h4L19 9l-4-4L4 16v4M13.5 6.5l4 4' },
  delete: { label: 'Deleted', did: 'deleted', ink: '#B91C1C', fill: '#FEE2E2', icon: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3' },
}
const pk = (at, o) => new Date(at).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', ...o })
const time = (at) => pk(at, { hour: '2-digit', minute: '2-digit' })
const longDay = (at) => pk(at, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
/** The heading a day's changes stand under */
function dayName(at) {
  const day = longDay(at), now = Date.now()
  return day === longDay(now) ? `Today, ${day}` : day === longDay(now - 86400000) ? `Yesterday, ${day}` : day
}

const Mark = ({ action, size = 22 }) => (
  <span style={{ width: size, height: size, borderRadius: '50%', background: ACTION[action].fill, color: ACTION[action].ink, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
    <svg width={size * 0.56} height={size * 0.56} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={ACTION[action].icon} /></svg>
  </span>
)
const Act = ({ action }) => <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: ACTION[action].ink, fontWeight: 700 }}><Mark action={action} />{ACTION[action].label}</span>
const Who = ({ name, size = 22 }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0, maxWidth: '100%' }}>
    <span aria-hidden style={{ width: size, height: size, borderRadius: '50%', background: name === 'System' ? P.border : NAVY, color: name === 'System' ? NAVY : '#fff', fontSize: size * 0.46, fontWeight: 800, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{name.charAt(0).toUpperCase()}</span>
    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</span>
  </span>
)
const Heading = ({ children }) => <h3 style={{ margin: '18px 0 8px', fontSize: 14, fontWeight: 800, color: NAVY, fontFamily: F }}>{children}</h3>
const right = { align: 'right', cellStyle: { fontVariantNumeric: 'tabular-nums' } }

/** One record field by field: before and after for a change, the values alone for something added or deleted */
function Fields({ r }) {
  const value = (key, label, color, old) => ({ key, label, width: 220, render: f => <span title={f[key]} style={{ color, fontWeight: old ? 400 : 700, textDecoration: old ? 'line-through' : 'none' }}>{f[key]}</span> })
  if (!r.fields.length) return <p style={{ margin: 0, fontSize: 12.5, color: NAVY }}>Nothing else on this record changed.</p>
  return (
    <DataTable rows={r.fields} rowKey={f => f.key} minWidth={560}
      columns={[
        { key: 'label', label: 'Field', width: 170, render: f => <span title={f.label}>{f.label}</span> },
        ...(r.action === 'update' ? [value('before', 'Before', '#B91C1C', true), value('after', 'After', TEAL)] : r.action === 'insert' ? [value('after', 'Value', NAVY)] : [value('before', 'Value it had', '#B91C1C')]),
      ]} />
  )
}

/** An entry's lines: its debits and credits, or on a change what each account had before and has now */
function Lines({ lines, changed }) {
  const side = (s) => (!s ? '' : s[0] || !s[1] ? `${fmt(s[0])} Dr` : `${fmt(s[1])} Cr`)
  const sum = (l) => l.after ?? l.before
  const more = lines.some(l => l.more)
  const moved = (l) => side(l.before) !== side(l.after)
  return (
    <DataTable rows={lines} rowKey={(_, i) => String(i)} minWidth={600}
      columns={[
        { key: 'account', label: 'Account', width: 170, render: l => <b style={{ color: NAVY }}>{l.account}</b> },
        { key: 'description', label: 'Description', width: 190, render: l => <span title={l.was === null ? l.description : `Was: ${l.was || 'empty'}`}>{l.was !== null && <span style={{ color: '#B91C1C', textDecoration: 'line-through', marginRight: 6 }}>{l.was}</span>}{l.description}</span> },
        ...(more ? [{ key: 'more', label: 'Details', width: 170, render: l => <span title={l.more}>{l.more}</span> }] : []),
        ...(changed ? [
          { key: 'before', label: 'Before', width: 125, ...right, render: l => <span style={moved(l) ? { color: '#B91C1C', textDecoration: 'line-through' } : undefined}>{side(l.before)}</span> },
          { key: 'after', label: 'After', width: 125, ...right, render: l => <span style={moved(l) ? { color: TEAL, fontWeight: 800 } : undefined}>{l.after ? side(l.after) : 'Removed'}</span> },
        ] : [
          { key: 'debit', label: 'Debit', width: 125, ...right, render: l => fmt(sum(l)[0]) },
          { key: 'credit', label: 'Credit', width: 125, ...right, render: l => fmt(sum(l)[1]) },
        ]),
      ]} />
  )
}

/** Everything one save did: its main record, the lines of each entry, then the other records, each opening on a click */
function SaveBody({ s }) {
  const [shown, setShown] = useState(null)
  const [first] = s.records
  // A save of many alike (87 tax codes, 30 pay slips) has no main one: they are all in the list
  const main = first && (first.entity === 'vouchers' || s.records.filter(r => r.entity === first.entity && r.action === first.action).length === 1) ? first : null
  const others = main ? s.records.slice(1) : s.records
  return (
    <div>
      {main && main.fields.length > 0 && <><Heading>{main.action === 'update' ? 'What changed' : main.action === 'insert' ? 'What was added' : 'What was deleted'}</Heading><Fields r={main} /></>}
      {s.entries.map(e => {
        const its = s.records.find(r => r.entityId === e.id)
        return <div key={e.id}><Heading>{s.entries.length > 1 || !main ? `Accounts in ${e.number || 'the entry'}` : 'Accounts in the entry'}</Heading><Lines lines={e.lines} changed={!its || its.action === 'update'} /></div>
      })}
      {others.length > 0 && <>
        <Heading>{main ? 'Also touched by this save' : 'Records in this save'}</Heading>
        <DataTable rows={others} rowKey={r => r.id} minWidth={700} onRowClick={r => setShown(shown === r.id ? null : r.id)}
          expand={r => (shown === r.id ? <Fields r={r} /> : null)}
          columns={[
            { key: 'action', label: 'Action', width: 105, render: r => <Act action={r.action} /> },
            { key: 'kind', label: 'Record', width: 115 },
            { key: 'name', label: 'Name', width: 140, render: r => <b title={r.name} style={{ color: NAVY }}>{r.name}</b> },
            { key: 'summary', label: 'What Happened', width: 235, render: r => <span title={r.summary}>{r.summary}</span> },
            { key: 'amount', label: 'Amount', width: 105, ...right },
          ]} />
      </>}
    </div>
  )
}

const Said = ({ s, size }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, color: NAVY, minWidth: 0 }}>
    <Mark action={s.action} size={size} /><span><b>{s.user}</b> {ACTION[s.action].did} this on {pk(s.at, { day: '2-digit', month: 'short', year: 'numeric' })} at {time(s.at)}</span>
  </span>
)

/** One save, full screen */
function SavePage({ head, onBack }) {
  const [s, setS] = useState(null), [err, setErr] = useState(''), [entry, setEntry] = useState(null)
  useEffect(() => { get(`/accounting/audit/${head.txid}`).then(setS).catch(e => setErr(errText(e, 'Could not open this change.'))) }, [head.txid])
  const live = s?.records.find(r => r.open)
  async function open() { try { setEntry(await voucherEntry(live.entityId)) } catch (e) { setErr(errText(e, 'Could not open the entry.')) } }
  if (entry?.edit) return <TransactionsTab voucher={entry.edit} onClose={() => setEntry(null)} onSaved={() => { setEntry(null); onBack() }} />
  return (
    <Panel title={head.kind} chip={head.name || null} onClose={onBack} right={live && <button type="button" onClick={open} style={panelBtn}>Open Entry</button>}>
      {entry?.view && <VoucherView v={entry.view} onClose={() => setEntry(null)} />}
      <div style={{ padding: '14px 18px 18px', fontFamily: F }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <Said s={head} size={28} />
          {head.amount && <span style={{ fontSize: 20, fontWeight: 800, color: NAVY, fontVariantNumeric: 'tabular-nums' }}>{head.amount}</span>}
        </div>
        {err && <p style={{ color: P.red, fontSize: 12.5 }}>{err}</p>}
        {!s && !err && <p style={{ fontSize: 12.5, color: NAVY }}>Loading…</p>}
        {s && <SaveBody s={s} />}
      </div>
    </Panel>
  )
}

export function AuditTab() {
  const period = usePeriod('last30')
  const [area, setArea] = useState(''), [action, setAction] = useState(''), [userId, setUserId] = useState('')
  const [typed, setTyped] = useState(''), [search, setSearch] = useState('')
  const [filters, setFilters] = useState({ areas: [], users: [] }), [page, setPage] = useState(1)
  const [data, setData] = useState(null), [loading, setLoading] = useState(true), [err, setErr] = useState(''), [open, setOpen] = useState(null)
  useEffect(() => { get('/accounting/audit/filters').then(setFilters).catch(() => {}) }, [])
  useEffect(() => { const t = setTimeout(() => setSearch(typed.trim()), 350); return () => clearTimeout(t) }, [typed])
  useEffect(() => { setPage(1) }, [period.from, period.to, area, action, userId, search])
  useEffect(() => {
    let on = true
    setLoading(true); setErr('')
    get('/accounting/audit', { from: period.from, to: period.to, area, action, userId, search, page })
      .then(d => on && setData(d)).catch(e => { if (on) { setErr(errText(e)); setData(null) } }).finally(() => on && setLoading(false))
    return () => { on = false }
  }, [period.from, period.to, area, action, userId, search, page])

  if (open) return <SavePage head={open} onBack={() => setOpen(null)} />
  const rows = data?.data ?? [], c = data?.counts
  const card = (key, label, value, color) => (
    <StatCard key={label} slim label={label} value={(value ?? 0).toLocaleString('en-US')} color={color} loading={!data && loading} on={action === key} onClick={() => setAction(key)} title={key ? `Show only what was ${ACTION[key].did}` : 'Show everything'} />
  )
  return (
    <div>
      <AccHeader title="Audit Trail" />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginBottom: 10 }}>
        {card('', 'All changes', c && c.insert + c.update + c.delete, NAVY)}
        {card('insert', 'Added', c?.insert, ACTION.insert.ink)}
        {card('update', 'Changed', c?.update, TEAL)}
        {card('delete', 'Deleted', c?.delete, ACTION.delete.ink)}
      </div>
      <FilterBar>
        <FilterSearch value={typed} onChange={setTyped} placeholder="Number, name, memo or amount" width={240} />
        <PillSelect value={area} onChange={setArea} dimValue="" minWidth={150} options={[{ value: '', label: 'Every area' }, ...filters.areas]} />
        <PillSelect value={userId} onChange={setUserId} dimValue="" minWidth={150} searchable
          options={[{ value: '', label: 'Everyone' }, { value: 'system', label: 'System' }, ...filters.users.map(u => ({ value: u.id, label: u.displayName }))]} />
        <FilterSep />
        <PeriodPicker p={period} />
        {data && <FilterCount>{data.total.toLocaleString('en-US')} change{data.total === 1 ? '' : 's'}</FilterCount>}
      </FilterBar>
      {err && <p style={{ color: P.red, fontSize: 12.5 }}>{err}</p>}
      <DataTable id="acc-audit-2" rows={rows} loading={!data && loading} rowKey={g => g.txid} minWidth={960} onRowClick={setOpen} section={g => dayName(g.at)}
        emptyText="No changes match these filters."
        columns={[
          { key: 'at', label: 'Time', width: 62, align: 'center', resizable: false, render: g => time(g.at) },
          { key: 'user', label: 'By', width: 135, render: g => <Who name={g.user} /> },
          { key: 'action', label: 'Action', width: 105, render: g => <Act action={g.action} /> },
          { key: 'kind', label: 'Record', width: 125 },
          { key: 'name', label: 'Name', width: 155, render: g => <b title={g.name} style={{ color: NAVY }}>{g.name}</b> },
          { key: 'summary', label: 'What Happened', width: 300, render: g => <span title={g.summary}>{g.summary}</span> },
          { key: 'amount', label: 'Amount', width: 110, ...right },
        ]} />
      {data && <Pager page={data.currentPage} lastPage={data.lastPage} perPage={data.perPage} total={data.total} shown={rows.length} noun="changes" onPage={setPage} />}
    </div>
  )
}

/** "History" in an entry's teal header: every save that touched it, newest first */
export function HistoryButton({ voucherId }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} style={panelBtn}>History</button>
      {open && <HistoryPopup voucherId={voucherId} onClose={() => setOpen(false)} />}
    </>
  )
}

function HistoryPopup({ voucherId, onClose }) {
  const [saves, setSaves] = useState(null), [err, setErr] = useState('')
  useEffect(() => { get(`/accounting/vouchers/${voucherId}/history`).then(setSaves).catch(e => setErr(errText(e))) }, [voucherId])
  const number = saves?.flatMap(s => s.records).find(r => r.entityId === voucherId)?.name ?? ''
  return (
    <DialogShell width={860}>
      <DialogHead color={TEAL} eyebrow="HISTORY" title={number || 'Entry history'} sub="Every save that touched this entry, newest first" onClose={onClose} />
      <div style={{ padding: 18, maxHeight: 'calc(100vh - 180px)', overflow: 'auto', fontFamily: F }}>
        {err && <p style={{ color: P.red, fontSize: 12.5 }}>{err}</p>}
        {!saves && !err && <p style={{ fontSize: 12.5, color: NAVY }}>Loading…</p>}
        {saves?.length === 0 && <p style={{ fontSize: 12.5, color: NAVY }}>No changes recorded yet. The trail starts from the day it was switched on.</p>}
        {saves?.map((s, i) => <div key={s.txid} style={i ? { marginTop: 22, paddingTop: 16, borderTop: `1px solid ${P.border}` } : undefined}><Said s={s} /><SaveBody s={s} /></div>)}
      </div>
    </DialogShell>
  )
}
