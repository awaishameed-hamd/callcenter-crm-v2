'use client'

// One agent's targets, from when to when (user, 2026-12-25): the monthly target by month, past months too, and days with a
// target of their own, as for leave. A row opens it for editing; Performance follows as soon as it is saved.

import { useState } from 'react'
import { addMonth, targetDays, targetFor, targetMonths, type Targets } from '@crm/shared'
import { apiPut, errMsg } from '@/lib/api'
import { P } from '@/lib/palette'
import { businessToday, fmtDay, monthName, targetLines } from '@/lib/format'
import { DateRangeDialog } from '@/components/ui/PeriodSelect'
import { DeleteConfirm } from '@/components/ui/DeleteConfirm'
import { PageShell, PageHeader, PrimaryButton, SecondaryButton } from '@/components/ui/PageChrome'
import { RowMenu, useRowMenu, ROW_HINT } from '@/components/ui/RowMenu'
import { iStyle, labelStyle } from '@/components/admin/userFormUi'
import DataTable from '@/components/ui/DataTable'
import StyledSelect from '@/components/ui/StyledSelect'
import Toast from '@/components/ui/Toast'
import type { AgentRow } from './PerformanceView'

/** `days`: the key of days set by hand; without it, months. Months with no from are since the start, with no to onward. */
interface Row { key: string; days?: string; from: string; to: string; when: string; value: number | null; sort: string }
interface Form { was?: string; days: boolean; from: string; to: string; cpl: string }

const daysText = (from: string, to: string) => (from === to ? fmtDay(from) : `${fmtDay(from)} to ${fmtDay(to)}`)

export default function AgentTargets({ agent, targets, onSaved, onBack }: { agent: AgentRow['agent']; targets: Targets | null; onSaved: () => Promise<unknown>; onBack: () => void }) {
  const now = businessToday().slice(0, 7), blank: Form = { days: false, from: now, to: now, cpl: '' }
  const [f, setF] = useState<Form>(blank)
  const [picking, setPicking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState<Row | null>(null)
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  const menu = useRowMenu<Row>()

  const rows: Row[] = [
    ...targetLines(targets).map(l => ({ key: `m${l.from}`, from: l.from ?? '', to: l.to ?? '', when: l.when, value: l.value, sort: l.from ?? '' })),
    ...targetDays(targets).map(d => ({ key: d.key, days: d.key, from: d.from, to: d.to, when: daysText(d.from, d.to), value: d.cpl, sort: d.from })),
  ].sort((a, b) => a.sort.localeCompare(b.sort))

  // A year back and a year ahead, and any month already on the list
  const months = [...new Set([...Array.from({ length: 24 }, (_, i) => addMonth(now, i - 12)), ...targetMonths(targets), f.days ? '' : f.from, f.days ? '' : f.to].filter(Boolean))].sort()
  const options = months.map(m => ({ value: m, label: monthName(m) }))
  const edit = (r: Row) => { setF({ was: r.days, days: !!r.days, from: r.from, to: r.to, cpl: String(r.value ?? 0) }); window.scrollTo({ top: 0 }) }
  const had = f.days ? null : targetFor(targets, f.from || f.to || now)

  async function put(body: Record<string, unknown>, message: string) {
    await apiPut(`/performance/${agent.id}/target`, body)
    await onSaved()
    setF(blank)
    setToast({ message, type: 'success' })
  }
  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (f.days && !f.from) { setPicking(true); return }
    setSaving(true)
    try { await put({ was: f.was, days: f.days, from: f.from || null, to: f.to || null, cpl: f.cpl }, 'Target saved.') }
    catch (err) { setToast({ message: errMsg(err, 'Could not save the target.'), type: 'error' }) } finally { setSaving(false) }
  }

  const pill = (days: boolean, label: string) => (
    <button type="button" aria-pressed={f.days === days} onClick={() => f.days !== days && setF({ ...blank, days, ...(days ? { from: '', to: '' } : {}), cpl: f.cpl })}
      style={{ background: f.days === days ? P.navy : 'transparent', color: f.days === days ? '#fff' : P.slate, border: 0, padding: '7px 14px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit' }}>{label}</button>
  )

  return (
    <PageShell>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
      <PageHeader title="Targets" onBack={onBack}>
        <span style={{ fontSize: 14, color: P.slate }}><b style={{ color: P.navy }}>{agent.name}</b>{agent.department ? `, ${agent.department}` : ''}</span>
      </PageHeader>

      <form onSubmit={save} style={{ background: '#fff', border: `1px solid ${P.border}`, borderRadius: 8, padding: '14px 16px', marginBottom: 10 }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <span style={labelStyle}>Target For</span>
            <div style={{ display: 'flex', gap: 2, border: `1px solid ${P.border}`, borderRadius: 8, padding: 3 }}>{pill(false, 'Months')}{pill(true, 'Chosen Days')}</div>
          </div>
          {f.days ? (
            <div style={{ width: 292 }}>
              <span style={labelStyle}>Days</span>
              <button type="button" onClick={() => setPicking(true)} style={{ ...iStyle, background: '#fff', textAlign: 'left', cursor: 'pointer' }}>{f.from ? daysText(f.from, f.to) : 'Choose the days'}</button>
            </div>
          ) : <>
            <div style={{ width: 140 }}>
              <span style={labelStyle}>From</span>
              <StyledSelect value={f.from} onChange={v => setF({ ...f, from: v, to: f.to && v > f.to ? v : f.to })} options={[{ value: '', label: 'The start' }, ...options]} />
            </div>
            <div style={{ width: 140 }}>
              <span style={labelStyle}>To</span>
              <StyledSelect value={f.to} onChange={v => setF({ ...f, to: v })} options={[...options.filter(o => o.value >= f.from), { value: '', label: 'Onward' }]} />
            </div>
          </>}
          <div style={{ width: 125 }}>
            <label style={labelStyle} htmlFor="target-cpl">{f.days ? 'CPL for These Days' : 'CPL a Month'}</label>
            <input id="target-cpl" type="number" min={0} max={100000} step={1} required value={f.cpl} onChange={e => setF({ ...f, cpl: e.target.value })} placeholder={had ? `Now ${had}` : ''} style={iStyle} />
          </div>
          <PrimaryButton type="submit" disabled={saving}>{saving ? 'Saving' : f.was ? 'Save Changes' : 'Save'}</PrimaryButton>
          {f.was && <SecondaryButton onClick={() => setF(blank)}>Cancel</SecondaryButton>}
        </div>
        <p style={{ margin: '10px 0 0', fontSize: 12, color: P.textMuted, lineHeight: 1.6 }}>
          {f.days
            ? 'The total for these days together. Enter 0 for leave: nothing is expected on them, and the other days of the month keep their own share.'
            : 'The target of each month chosen; the other months keep theirs. 0 means no target.'} Performance follows at once. A payroll already sent for approval or approved keeps its figures.
        </p>
      </form>

      <DataTable<Row> id="agent-targets" rows={rows} rowKey={r => r.key} minWidth={560} emptyText="No target yet." onRowClick={edit} onRowContextMenu={(e, r) => menu.open(e, r)}
        columns={[
          { key: 'n', label: '#', width: 44, resizable: false, render: (_, i) => i + 1 },
          { key: 'when', label: 'Period', width: 280, render: r => <b style={{ color: P.navy }} title={ROW_HINT}>{r.when}</b> },
          { key: 'kind', label: 'Target For', width: 130, align: 'center', render: r => (r.days ? 'Chosen days' : 'Each month') },
          { key: 'value', label: 'Target CPL', width: 130, align: 'center', render: r => (r.value ? r.value.toLocaleString('en-US') : r.days ? 'Nothing expected' : 'No target') },
        ]} />

      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[
        { label: 'Edit', onClick: () => edit(menu.menu!.row) },
        ...(menu.menu.row.days ? [{ label: 'Delete', tone: 'danger' as const, onClick: () => setDeleting(menu.menu!.row) }] : []),
      ]} />}
      {picking && <DateRangeDialog from={f.from} to={f.to} onApply={(from, to) => { setF({ ...f, from, to }); setPicking(false) }} onClose={() => setPicking(false)} />}
      {deleting && (
        <DeleteConfirm eyebrow="DELETE TARGET" title="Delete" name={deleting.when} confirmLabel="Delete" onClose={() => setDeleting(null)}
          onConfirm={async () => { await put({ was: deleting.days }, 'Deleted. These days are back on the monthly target.'); setDeleting(null) }}>
          These days go back to their share of the monthly target.
        </DeleteConfirm>
      )}
    </PageShell>
  )
}
