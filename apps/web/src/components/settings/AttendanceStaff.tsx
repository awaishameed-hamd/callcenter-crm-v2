'use client'

// Whose attendance is marked, under Settings, Attendance (user, 2026-12-26): a card for each role with a tick for the whole role
// and one for each person in it. A tick is kept as soon as it is set.

import { useEffect, useState } from 'react'
import api, { apiGet, errMsg } from '@/lib/api'
import { P } from '@/lib/palette'
import { FilterBar, FilterCount, FilterPills, FilterSearch } from '@/components/ui/PageChrome'
import { Spinner } from '@/components/crm/shared'

interface Person { id: string; displayName: string; userCode: string; role: string; managerType?: string | null; agentType?: string | null; fatherName?: string | null; department?: string | null; attendanceApplicable: boolean }
const ROLES: [string, string][] = [['ADMIN', 'Admin'], ['DIRECTOR', 'Directors'], ['MANAGER', 'Managers'], ['IT', 'IT Team'], ['AGENT', 'Agents']]
const F = "'Aptos', sans-serif", LINE = '#D3E1E6'
const tick: React.CSSProperties = { width: 14, height: 14, margin: 0, flexShrink: 0, accentColor: P.teal, cursor: 'pointer' }

export default function AttendanceStaff({ say }: { say: (said: { text: string; bad?: boolean }) => void }) {
  const [staff, setStaff] = useState<Person[] | null>(null), [busy, setBusy] = useState(false)
  const [only, setOnly] = useState<'all' | 'on' | 'off'>('all'), [q, setQ] = useState('')
  useEffect(() => { apiGet<Record<string, Person[]>>('/attendance/applicability').then(d => setStaff(Object.values(d).flat())).catch(e => { setStaff([]); say({ bad: true, text: errMsg(e, 'The staff could not be read.') }) }) }, []) // eslint-disable-line
  if (!staff) return <Spinner />

  async function set(url: string, applicable: boolean, mine: (p: Person) => boolean, who: string) {
    setBusy(true)
    try { await api.patch(`/attendance/applicability/${url}`, { applicable }); setStaff(l => l!.map(p => (mine(p) ? { ...p, attendanceApplicable: applicable } : p))); say({ text: `${who}: ${applicable ? 'on' : 'off'}` }) }
    catch (e) { say({ bad: true, text: errMsg(e, 'It could not be saved.') }) } finally { setBusy(false) }
  }
  const needle = q.trim().toLowerCase()
  const shown = staff.filter(p => (only === 'all' || p.attendanceApplicable === (only === 'on')) && [p.displayName, p.userCode, p.fatherName, p.department, p.managerType, p.agentType].some(v => (v ?? '').toLowerCase().includes(needle)))
  return (
    <div style={{ fontFamily: F }}>
      <FilterBar>
        <FilterPills value={only} onChange={setOnly} options={[['all', 'All'], ['on', 'Marked'], ['off', 'Not Marked']]} />
        <FilterSearch value={q} onChange={setQ} placeholder="Name, ID, type or department" width={240} />
        <FilterCount>{staff.filter(p => p.attendanceApplicable).length} of {staff.length} marked</FilterCount>
      </FilterBar>
      {ROLES.map(([role, name]) => {
        const all = staff.filter(p => p.role === role), list = shown.filter(p => p.role === role), on = all.filter(p => p.attendanceApplicable).length
        return list.length > 0 && (
          <section key={role} aria-label={name} style={{ marginBottom: 10, background: '#fff', border: `1px solid ${LINE}`, borderRadius: 8, boxShadow: '0 1px 4px rgba(19,46,87,0.10)', overflow: 'hidden' }}>
            <label title={`Everyone in ${name}`} style={{ display: 'flex', alignItems: 'center', gap: 8, height: 30, padding: '0 12px', borderBottom: `1px solid ${LINE}`, cursor: 'pointer' }}>
              <input type="checkbox" checked={on === all.length} disabled={busy} ref={el => { if (el) el.indeterminate = on > 0 && on < all.length }} onChange={() => set(`role/${role}`, on < all.length, p => p.role === role, name)} style={tick} />
              <span style={{ font: 'var(--title-side)', fontSize: 14, textTransform: 'uppercase', color: P.teal }}>{name}</span>
              <span style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 700, color: P.navy }}>{on} of {all.length}</span>
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(290px, 100%), 1fr))', padding: '4px 4px 5px' }}>
              {list.map(p => (
                <label key={p.id} className="hover:bg-[#F0F8F9]" style={{ display: 'flex', alignItems: 'center', gap: 8, height: 26, padding: '0 8px', borderRadius: 5, fontSize: 12.5, color: P.navy, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                  <input type="checkbox" checked={p.attendanceApplicable} disabled={busy} onChange={e => set(`user/${p.id}`, e.target.checked, x => x.id === p.id, p.displayName)} style={tick} />
                  <span style={{ width: 52, flexShrink: 0, color: P.teal, fontSize: 12 }}>{p.userCode}</span>
                  <span className="truncate" style={{ flex: 1, minWidth: 0, fontWeight: 600 }}>{p.displayName}</span>
                  <span className="truncate" style={{ maxWidth: 90, fontSize: 11, color: P.teal }}>{p.managerType ?? p.agentType ?? p.department ?? ''}</span>
                </label>
              ))}
            </div>
          </section>
        )
      })}
      {!shown.length && <p style={{ margin: '14px 4px', fontSize: 12.5, color: P.navy }}>{staff.length ? 'Nobody matches.' : 'No staff yet.'}</p>}
    </div>
  )
}
