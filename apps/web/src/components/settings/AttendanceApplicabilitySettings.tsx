'use client'

import { useState, useEffect } from 'react'
import api from '@/lib/api'
import { P } from '@/lib/palette'
import PillSelect from '@/components/ui/PillSelect'
import DataTable, { type Column } from '@/components/ui/DataTable'
import { FilterBar, FilterSearch } from '@/components/ui/PageChrome'

const TEAL = '#1E8496'
const typeOf = (u: UserEntry) => u.managerType ?? u.agentType ?? ROLE_LABEL[u.role] ?? u.role

const ROLE_ORDER = ['ADMIN', 'DIRECTOR', 'MANAGER', 'IT', 'AGENT']
const ROLE_LABEL: Record<string, string> = {
  ADMIN: 'Admin', DIRECTOR: 'Director', MANAGER: 'Manager', IT: 'IT Manager', AGENT: 'Agent',
}

interface UserEntry {
  id: string
  displayName: string
  userCode: string
  role: string
  managerType?: string | null
  agentType?: string | null
  fatherName?: string | null
  department?: string | null
  attendanceApplicable: boolean
}

type Grouped = Record<string, UserEntry[]>

export default function AttendanceApplicabilitySettings() {
  const [grouped, setGrouped] = useState<Grouped>({})
  const [loading, setLoading] = useState(true)
  const [busy, setBusy]       = useState<string | null>(null)
  const [toast, setToast]     = useState<{ msg: string; ok: boolean } | null>(null)
  const [search, setSearch]   = useState('')
  const [type, setType]       = useState('all')

  useEffect(() => {
    api.get('/attendance/applicability')
      .then(r => {
        const d = r.data?.data ?? r.data
        setGrouped(d ?? {})
      })
      .catch(() => showToast('Failed to load applicability settings', false))
      .finally(() => setLoading(false))
  }, [])

  function showToast(msg: string, ok: boolean) {
    setToast({ msg, ok })
    setTimeout(() => setToast(null), 3000)
  }

  async function toggleUser(user: UserEntry) {
    const key = `user-${user.id}`
    setBusy(key)
    try {
      await api.patch(`/attendance/applicability/user/${user.id}`, { applicable: !user.attendanceApplicable })
      setGrouped(prev => {
        const next = { ...prev }
        next[user.role] = next[user.role].map(u =>
          u.id === user.id ? { ...u, attendanceApplicable: !u.attendanceApplicable } : u
        )
        return next
      })
      showToast(`${user.displayName} attendance ${!user.attendanceApplicable ? 'enabled' : 'disabled'}`, true)
    } catch {
      showToast('Failed to update', false)
    } finally { setBusy(null) }
  }

  async function toggleRole(role: string, currentAll: boolean) {
    const key = `role-${role}`
    setBusy(key)
    const applicable = !currentAll
    try {
      await api.patch(`/attendance/applicability/role/${role}`, { applicable })
      setGrouped(prev => {
        const next = { ...prev }
        next[role] = (next[role] ?? []).map(u => ({ ...u, attendanceApplicable: applicable }))
        return next
      })
      showToast(`${ROLE_LABEL[role] ?? role} attendance ${applicable ? 'enabled' : 'disabled'} for all`, true)
    } catch {
      showToast('Failed to update', false)
    } finally { setBusy(null) }
  }

  // Lives on the Attendance Approval page (admin's Applicability tab), so it uses that page's loading card
  if (loading) return (
    <div style={{ background: '#fff', borderRadius: 12, padding: '48px 16px', textAlign: 'center', boxShadow: '0 1px 4px rgba(0,0,0,0.08)' }}>
      <div style={{ display: 'inline-block', width: 32, height: 32, border: `4px solid ${P.teal}33`, borderTop: `4px solid ${P.teal}`, borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
      <p style={{ fontSize: 13, color: '#94A3B8', marginTop: 12, fontFamily: '"Aptos", sans-serif' }}>Loading staff…</p>
    </div>
  )

  const types  = [...new Set(ROLE_ORDER.flatMap(r => grouped[r] ?? []).map(typeOf))]
  const needle = search.trim().toLowerCase()
  const shown  = (u: UserEntry) => (type === 'all' || typeOf(u) === type)
    && (!needle || [u.displayName, u.userCode, u.fatherName ?? ''].some(v => v.toLowerCase().includes(needle)))
  const roles  = ROLE_ORDER.filter(r => grouped[r]?.length)
  const rows   = roles.flatMap(r => grouped[r]).filter(shown)

  // Narrow widths and no minWidth: the table fits the page, no sideways scroll
  const columns: Column<UserEntry>[] = [
    { key: 'n', label: '#', width: 44, render: (_, i) => i + 1 },
    { key: 'userCode', label: 'User ID', width: 90, cellStyle: { fontWeight: 600, color: '#475569' } },
    { key: 'displayName', label: 'Name', width: 170, cellStyle: { fontWeight: 600, color: P.navy } },
    { key: 'fatherName', label: 'Father Name', width: 160 },
    { key: 'type', label: 'Type', width: 120, render: u =>
        <span style={{ padding: '2px 9px', borderRadius: 99, background: P.fillTeal, color: TEAL, fontSize: 11, fontWeight: 700 }}>{typeOf(u)}</span> },
    { key: 'department', label: 'Department', width: 120 },
    { key: 'att', label: 'Attendance', width: 110, align: 'center', resizable: false, render: u => (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, verticalAlign: 'middle' }}>
          <Toggle on={u.attendanceApplicable} disabled={busy === `user-${u.id}`} onChange={() => toggleUser(u)} />
          <span style={{ width: 22, textAlign: 'left', fontWeight: 700, color: u.attendanceApplicable ? TEAL : '#64748B' }}>{u.attendanceApplicable ? 'On' : 'Off'}</span>
        </span>
      ) },
  ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>

      {roles.length > 0 && (
        <FilterBar style={{ marginBottom: 0 }}>
          <PillSelect value={type} onChange={setType} minWidth={170}
            options={[{ value: 'all', label: 'All types' }, ...types.map(t => ({ value: t, label: t }))]} />
          <FilterSearch value={search} onChange={setSearch} placeholder="Search name, father name or user ID" width={280} />
        </FilterBar>
      )}

      {/* Toast */}
      {toast && (
        <div style={{
          position: 'fixed', top: 20, right: 24, zIndex: 9999,
          background: toast.ok ? '#D1FAE5' : '#FEE2E2',
          border: `1px solid ${toast.ok ? '#6EE7B7' : '#FECACA'}`,
          color: toast.ok ? '#065F46' : '#B91C1C',
          padding: '8px 16px', borderRadius: 8, fontSize: 12, fontWeight: 600,
          fontFamily: "'Aptos', sans-serif", boxShadow: '0 4px 16px rgba(0,0,0,0.12)',
        }}>{toast.msg}</div>
      )}

      {/* Switch a whole role at once (kept from the old per-role headers) */}
      {roles.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px 22px', flexWrap: 'wrap', padding: '8px 16px', background: '#fff', borderRadius: 12, boxShadow: '0 1px 4px rgba(0,0,0,0.08)', fontFamily: "'Aptos', sans-serif" }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: '#475569' }}>Whole role</span>
          {roles.map(role => {
            const users = grouped[role]
            const on = users.filter(u => u.attendanceApplicable).length
            return (
              <span key={role} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: P.navy }}>{ROLE_LABEL[role] ?? role}</span>
                <Toggle on={on === users.length} partial={on > 0 && on < users.length} disabled={busy === `role-${role}`} onChange={() => toggleRole(role, on === users.length)} />
                <span style={{ fontSize: 11.5, fontWeight: 600, color: '#64748B' }}>{on} of {users.length} on</span>
              </span>
            )
          })}
        </div>
      )}

      <DataTable id="att-app" columns={columns} rows={rows} rowKey={u => u.id}
        emptyText={roles.length ? 'No user matches these filters.' : 'No users found.'} />
    </div>
  )
}

function Toggle({ on, partial = false, disabled, onChange }: {
  on: boolean; partial?: boolean; disabled: boolean; onChange: () => void
}) {
  return (
    <button
      onClick={onChange}
      disabled={disabled}
      style={{
        width: 36, height: 20, borderRadius: 10, border: 'none', cursor: disabled ? 'not-allowed' : 'pointer',
        background: on ? TEAL : partial ? '#FCD34D' : '#CBD5E1',
        position: 'relative', transition: 'background .2s', flexShrink: 0, padding: 0,
        opacity: disabled ? 0.6 : 1,
      }}
    >
      <span style={{
        position: 'absolute', top: 2, left: on ? 18 : 2,
        width: 16, height: 16, borderRadius: '50%', background: '#fff',
        boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
        transition: 'left .2s',
      }} />
    </button>
  )
}
