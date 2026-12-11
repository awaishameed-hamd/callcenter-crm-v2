'use client'

import { useState, useEffect } from 'react'
import api from '@/lib/api'
import { P } from '@/lib/palette'
import PillSelect from '@/components/ui/PillSelect'
import DataTable, { type Column } from '@/components/ui/DataTable'
import { FilterBar, FilterSearch } from '@/components/ui/PageChrome'

const TEAL = '#1E8496'
const ATT_W = 140   // the Attendance column; the role toggle above sits in a box this wide so they line up
const typeOf = (u: UserEntry) => u.managerType ?? u.agentType ?? ROLE_LABEL[u.role] ?? u.role

const ROLE_ORDER = ['ADMIN', 'DIRECTOR', 'MANAGER', 'AGENT']
const ROLE_LABEL: Record<string, string> = {
  ADMIN: 'Admin', DIRECTOR: 'Director', MANAGER: 'Manager', AGENT: 'Agent',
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

  if (loading) return (
    <div style={{ textAlign: 'center', padding: 60, color: P.textMuted, fontSize: 14 }}>Loading…</div>
  )

  const types  = [...new Set(ROLE_ORDER.flatMap(r => grouped[r] ?? []).map(typeOf))]
  const needle = search.trim().toLowerCase()
  const shown  = (u: UserEntry) => (type === 'all' || typeOf(u) === type)
    && (!needle || [u.displayName, u.userCode, u.fatherName ?? ''].some(v => v.toLowerCase().includes(needle)))
  const roles  = ROLE_ORDER.filter(r => (grouped[r] ?? []).some(shown))
  const anyUsers = ROLE_ORDER.some(r => grouped[r]?.length)

  const columns: Column<UserEntry>[] = [
    { key: 'n', label: '#', width: 50, render: (_, i) => i + 1 },
    { key: 'userCode', label: 'User ID', width: 110, cellStyle: { fontWeight: 600, color: '#475569' } },
    { key: 'displayName', label: 'Name', width: 220, cellStyle: { fontWeight: 600, color: P.navy } },
    { key: 'fatherName', label: 'Father Name', width: 200 },
    { key: 'type', label: 'Type', width: 150, render: u => (u.managerType ?? u.agentType)
        ? <span style={{ padding: '2px 9px', borderRadius: 99, background: P.fillTeal, color: TEAL, fontSize: 11, fontWeight: 700 }}>{u.managerType ?? u.agentType}</span>
        : ROLE_LABEL[u.role] ?? u.role },
    { key: 'department', label: 'Department', width: 160 },
    { key: 'att', label: 'Attendance', width: ATT_W, align: 'center', resizable: false, render: u => (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, verticalAlign: 'middle' }}>
          <Toggle on={u.attendanceApplicable} disabled={busy === `user-${u.id}`} onChange={() => toggleUser(u)} />
          <span style={{ width: 22, textAlign: 'left', fontWeight: 700, color: u.attendanceApplicable ? TEAL : '#64748B' }}>{u.attendanceApplicable ? 'On' : 'Off'}</span>
        </span>
      ) },
  ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>

      {anyUsers && (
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

      {roles.map(role => {
        const users = grouped[role] ?? []
        const allOn = users.every(u => u.attendanceApplicable)
        const anyOn = users.some(u => u.attendanceApplicable)
        const roleKey = `role-${role}`

        return (
          <div key={role} style={{ background: '#fff', borderRadius: 12, border: `1px solid ${P.border}`, overflow: 'hidden' }}>
            {/* Role band (Form Management's section look). Its toggle switches the whole role, filtered or not */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0 8px 16px', background: P.fillNavy, borderBottom: `1px solid ${P.border}`, fontFamily: "'Aptos', sans-serif" }}>
              <span style={{ fontSize: 14, fontWeight: 800, color: P.navy }}>{ROLE_LABEL[role] ?? role}</span>
              <span style={{ padding: '2px 9px', borderRadius: 99, background: '#fff', color: '#475569', fontSize: 11.5, fontWeight: 700 }}>{users.filter(u => u.attendanceApplicable).length} of {users.length} on</span>
              <span style={{ marginLeft: 'auto', width: ATT_W, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                <Toggle on={allOn} partial={!allOn && anyOn} disabled={busy === roleKey} onChange={() => toggleRole(role, allOn)} />
                <span style={{ fontSize: 12, fontWeight: 700, color: '#475569' }}>{allOn ? 'All on' : anyOn ? 'Partial' : 'All off'}</span>
              </span>
            </div>
            <DataTable id={`att-app-${role}`} columns={columns} rows={users.filter(shown)} rowKey={u => u.id} minWidth={900}
              containerStyle={{ border: 'none', borderRadius: 0 }} />
          </div>
        )
      })}

      {roles.length === 0 && (
        <div style={{ textAlign: 'center', padding: 32, color: P.textMuted, fontSize: 13 }}>{anyUsers ? 'No user matches these filters.' : 'No users found.'}</div>
      )}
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
