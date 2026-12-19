'use client'

// Verticals settings (Admin and Director): add, rename, recolour, reorder, turn off or delete the
// verticals used across the CRM. Opened from the Clients page (Verticals).

import { useState, useRef, useEffect } from 'react'
import Toast from '@/components/ui/Toast'
import { apiPost, apiPut, apiDelete, errMsg } from '@/lib/api'
import { useVerticals, type Vertical } from '@/lib/verticals'
import { P } from '@/lib/palette'
import { DeleteConfirm } from '@/components/ui/DeleteConfirm'
import { RowMenu, useRowMenu, ROW_HINT } from '@/components/ui/RowMenu'

const MAX_VERTICALS = 10
const FONT = "'Aptos', sans-serif"
const PALETTE = ['#1E8496', '#1565C0', '#3A6B3A', '#C25A1F', '#7B2D8E', '#B7791F', '#132E57', '#0F766E', '#9D174D', '#D62828', '#5C6D82', '#0E7490']

export function ColorPicker({ value, onPick, colors = PALETTE }: { value: string; onPick: (c: string) => void; colors?: string[] }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [])
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" onClick={() => setOpen(o => !o)} title="Change colour"
        style={{ width: 28, height: 28, borderRadius: 8, border: '2px solid #fff', background: value, cursor: 'pointer', boxShadow: `0 0 0 1px ${P.border}` }} />
      {open && (
        <div style={{ position: 'absolute', top: 34, left: 0, zIndex: 40, background: '#fff', border: `1px solid ${P.border}`, borderRadius: 10, padding: 10, boxShadow: '0 10px 24px rgba(0,0,0,0.12)', display: 'grid', gridTemplateColumns: 'repeat(6, 24px)', gap: 6 }}>
          {colors.map(c => (
            <button key={c} type="button" onClick={() => { onPick(c); setOpen(false) }}
              style={{ width: 24, height: 24, borderRadius: 6, border: c === value ? '2px solid #1a1a1a' : '2px solid #fff', background: c, cursor: 'pointer', boxShadow: `0 0 0 1px ${P.border}` }} />
          ))}
          <label title="Any colour" style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: P.textMuted, cursor: 'pointer', marginTop: 2 }}>
            <input type="color" value={value} onChange={e => onPick(e.target.value)} style={{ width: 24, height: 20, border: 0, padding: 0, background: 'none' }} />
            Custom colour
          </label>
        </div>
      )}
    </div>
  )
}

export default function VerticalsManager({ onChanged }: { onChanged?: () => void }) {
  const { verticals, reload } = useVerticals(true)
  const [names, setNames]   = useState<Record<string, string>>({})
  const [newName, setNewName]   = useState('')
  const [newColor, setNewColor] = useState(PALETTE[4])
  const [busy, setBusy]     = useState(false)
  const [toast, setToast]   = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  const [deleting, setDeleting] = useState<Vertical | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const menu = useRowMenu<Vertical>()

  useEffect(() => { setNames(Object.fromEntries(verticals.map(v => [v.id, v.name]))) }, [verticals])

  /** Runs a change, reports it, reloads the list; resolves to whether it worked. */
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true)
    try {
      await fn()
      setToast({ message: ok, type: 'success' })
      reload()
      onChanged?.()
      return true
    } catch (e) {
      setToast({ message: errMsg(e, 'Could not save the change.'), type: 'error' })
      setNames(Object.fromEntries(verticals.map(v => [v.id, v.name])))
      return false
    } finally { setBusy(false) }
  }

  const rename = (v: Vertical) => {
    const name = (names[v.id] ?? '').trim()
    if (!name || name === v.name) { setNames(p => ({ ...p, [v.id]: v.name })); return }
    run(() => apiPut(`/verticals/${v.id}`, { name }), `Renamed to ${name}. Sales, clients, DIDs, staff, holidays and payroll moved with it.`)
  }
  const move = (index: number, dir: -1 | 1) => {
    const list = verticals.filter(v => !v.isOther)
    const target = index + dir
    if (target < 0 || target >= list.length) return
    const ids = list.map(v => v.id)
    ;[ids[index], ids[target]] = [ids[target], ids[index]]
    run(() => apiPut('/verticals/order', { ids }), 'Order saved.')
  }
  const add = (e: React.FormEvent) => {
    e.preventDefault()
    const name = newName.trim()
    if (!name) return
    run(() => apiPost('/verticals', { name, color: newColor }), `${name} added. It now appears on New Sale, Clients, DIDs and reports.`)
      .then(ok => { if (ok) setNewName('') })
  }

  const ordered = [...verticals.filter(v => !v.isOther), ...verticals.filter(v => v.isOther)]
  const full = verticals.length >= MAX_VERTICALS

  return (
    <div style={{ fontFamily: FONT }}>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
      {deleting && (() => {
        const v = deleting
        const also = [v.usage?.dids && `${v.usage.dids} DIDs`, v.usage?.clients && `${v.usage.clients} lines`].filter(Boolean)
        return (
          <DeleteConfirm eyebrow="VERTICALS" title="Delete Vertical" name={v.name} confirmLabel="Delete Vertical" onClose={() => setDeleting(null)}
            onConfirm={async () => { await apiDelete(`/verticals/${v.id}`); setDeleting(null); setToast({ message: `${v.name} deleted.`, type: 'success' }); reload(); onChanged?.() }}>
            Delete the <strong style={{ color: P.navy }}>{v.name}</strong> vertical?{also.length ? ` Its ${also.join(' and ')} are deleted with it.` : ''} This cannot be undone.
          </DeleteConfirm>
        )
      })()}

      <p style={{ margin: '0 0 12px', fontSize: 12.5, color: P.slate, lineHeight: 1.6 }}>
        Verticals are the lines of business a sale belongs to. This list feeds the New Sale pills, client and DID campaigns,
        the Sales Report filter and the dashboard. Up to {MAX_VERTICALS} verticals, &quot;Other&quot; included.
        A vertical with sales cannot be deleted; turn it off to hide it from new sales. Deleting one with no sales also deletes its DIDs and clients.
      </p>

      {/* A real table that fits the popup (the six-column grid ran wider than it); actions on right-click (user, 2026-12-17) */}
      <div style={{ background: '#fff', border: `1px solid ${P.border}`, borderRadius: 12 }}>
        <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0 }}>
          <thead>
            <tr>
              {['#', 'Colour', 'Name', 'Status', 'Used by'].map((h, i, a) => (
                <th key={h} style={{ padding: '9px 12px', background: P.gold, fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: '#1a1a1a', textAlign: 'center',
                  borderTopLeftRadius: i === 0 ? 11 : 0, borderTopRightRadius: i === a.length - 1 ? 11 : 0, width: [44, 70, undefined, 90, 190][i] }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ordered.map((v, i) => {
              const td: React.CSSProperties = { padding: '8px 12px', borderTop: `1px solid ${P.border}60`, textAlign: 'center', background: i % 2 ? '#FAFCFC' : '#fff' }
              return (
                <tr key={v.id} title={v.isOther ? undefined : ROW_HINT} onContextMenu={e => menu.open(e, v)} style={{ opacity: v.isActive ? 1 : 0.6, cursor: v.isOther ? 'default' : 'context-menu' }}>
                  <td style={{ ...td, fontSize: 12, color: P.textMuted, fontWeight: 700 }}>{v.isOther ? 'Last' : i + 1}</td>
                  <td style={td}><div style={{ display: 'flex', justifyContent: 'center' }}><ColorPicker value={v.color} onPick={c => run(() => apiPut(`/verticals/${v.id}`, { color: c }), 'Colour saved.')} /></div></td>
                  <td style={{ ...td, textAlign: 'left' }}>
                    {renaming === v.id ? (
                      <input autoFocus value={names[v.id] ?? v.name} maxLength={40} onChange={e => setNames(p => ({ ...p, [v.id]: e.target.value }))}
                        onBlur={() => { setRenaming(null); rename(v) }}
                        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setNames(p => ({ ...p, [v.id]: v.name })); setRenaming(null) } }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-semibold outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20"
                        style={{ color: P.navy }} />
                    ) : (
                      <span style={{ fontSize: 13, fontWeight: 700, color: P.navy }}>{v.name}{v.isOther && <span style={{ fontWeight: 400, color: P.textMuted, fontSize: 11.5 }}> (free text, no DIDs)</span>}</span>
                    )}
                  </td>
                  <td style={td}>
                    <span style={{ padding: '3px 10px', borderRadius: 99, fontSize: 11.5, fontWeight: 700, background: v.isActive ? '#DCFCE7' : '#F3F4F6', color: v.isActive ? '#15803D' : '#6B7280' }}>{v.isActive ? 'Active' : 'Off'}</span>
                  </td>
                  <td style={{ ...td, fontSize: 11.5, color: P.slate }}>{v.usage ? `${v.usage.sales} sales, ${v.usage.clients} clients, ${v.usage.dids} DIDs` : ''}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {menu.menu && (() => {
          const v = menu.menu.row, i = ordered.indexOf(v), used = v.usage?.sales ?? 0   // only sales stop a delete; its DIDs and clients go with it
          return <RowMenu at={menu.menu} onClose={menu.close} actions={v.isOther ? [] : [
            { label: 'Rename', onClick: () => setRenaming(v.id) },
            { label: 'Move up', disabled: i === 0 || busy, onClick: () => move(i, -1) },
            { label: 'Move down', disabled: i === ordered.length - 2 || busy, onClick: () => move(i, 1) },
            { label: v.isActive ? 'Deactivate' : 'Activate', tone: v.isActive ? 'warn' : 'ok', disabled: busy,
              onClick: () => run(() => apiPut(`/verticals/${v.id}`, { isActive: !v.isActive }), v.isActive ? `${v.name} deactivated. It is hidden from new sales, clients and DIDs.` : `${v.name} activated.`) },
            { label: 'Delete', tone: 'danger', disabled: used > 0 || busy, title: used > 0 ? 'Has sales: deactivate it instead' : undefined, onClick: () => setDeleting(v) },
          ]} />
        })()}

        <form onSubmit={add} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderTop: `1px dashed ${P.border}` }}>
          <ColorPicker value={newColor} onPick={setNewColor} />
          <input value={newName} onChange={e => setNewName(e.target.value)} maxLength={40} disabled={full || busy}
            placeholder={full ? `Limit of ${MAX_VERTICALS} reached` : 'New vertical, e.g. ACA'}
            className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm outline-none transition focus:bg-white focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 disabled:opacity-60" />
          <button type="submit" disabled={full || busy || !newName.trim()}
            style={{ padding: '7px 16px', borderRadius: 9, border: 0, background: `linear-gradient(135deg, ${P.teal} 0%, #0E5F6E 100%)`, color: '#fff', fontSize: 13, fontWeight: 700, cursor: full || !newName.trim() ? 'not-allowed' : 'pointer', opacity: full || !newName.trim() ? 0.55 : 1, fontFamily: FONT }}>
            Add Vertical
          </button>
          <span style={{ fontSize: 12, fontWeight: 700, color: full ? P.brick : P.textMuted, whiteSpace: 'nowrap' }}>{verticals.length} of {MAX_VERTICALS}</span>
        </form>
      </div>
    </div>
  )
}
