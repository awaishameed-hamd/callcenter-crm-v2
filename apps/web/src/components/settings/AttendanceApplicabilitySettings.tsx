'use client'

import { useState, useEffect } from 'react'
import api from '@/lib/api'
import { P } from '@/lib/palette'
import PillSelect from '@/components/ui/PillSelect'
import { FilterBar, FilterSearch } from '@/components/ui/PageChrome'
import { TH_ROW } from '@/components/crm/shared'

const TEAL = '#1E8496'
// Name, type, attendance: the toggle sits right after the name instead of at the far right
const COLS = 'minmax(0, 320px) 190px 150px'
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
    && (!needle || u.displayName.toLowerCase().includes(needle) || u.userCode.toLowerCase().includes(needle))
  const roles  = ROLE_ORDER.filter(r => (grouped[r] ?? []).some(shown))
  const anyUsers = ROLE_ORDER.some(r => grouped[r]?.length)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>

      {anyUsers && (
        <FilterBar style={{ marginBottom: 0, alignSelf: 'flex-start' }}>
          <PillSelect value={type} onChange={setType} minWidth={170}
            options={[{ value: 'all', label: 'All types' }, ...types.map(t => ({ value: t, label: t }))]} />
          <FilterSearch value={search} onChange={setSearch} placeholder="Search name or user ID" width={240} />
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
          <div key={role} style={{
            background: '#fff', borderRadius: 10, border: `1px solid #E2E8F0`,
            boxShadow: '0 1px 3px rgba(0,0,0,0.04)', overflow: 'hidden',
          }}>
            {/* Role header: the CRM's gold table heading. Its toggle switches the whole role, filtered or not */}
            <div style={{ ...TH_ROW, display: 'grid', gridTemplateColumns: COLS, alignItems: 'center', padding: '7px 16px', fontFamily: "'Aptos', sans-serif" }}>
              <span>{ROLE_LABEL[role] ?? role} <span style={{ marginLeft: 6, fontWeight: 600, letterSpacing: 0, textTransform: 'none' }}>{users.filter(u => u.attendanceApplicable).length} of {users.length} on</span></span>
              <span>Type</span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Toggle on={allOn} partial={!allOn && anyOn} disabled={busy === roleKey} onChange={() => toggleRole(role, allOn)} />
                <span style={{ letterSpacing: 0, textTransform: 'none' }}>{allOn ? 'All on' : anyOn ? 'Partial' : 'All off'}</span>
              </span>
            </div>

            {/* User list */}
            <div>
              {users.filter(shown).map((user, i, list) => (
                <div key={user.id} style={{
                  display: 'grid', gridTemplateColumns: COLS, alignItems: 'center',
                  padding: '6px 16px', background: i % 2 ? '#FAFBFC' : '#fff',
                  borderBottom: i < list.length - 1 ? '1px solid #EEF2F6' : 'none',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <div style={{
                      width: 28, height: 28, borderRadius: '50%',
                      background: user.attendanceApplicable ? TEAL + '1F' : '#EEF2F6',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: 11, fontWeight: 800, color: user.attendanceApplicable ? TEAL : '#64748B',
                      fontFamily: "'Aptos', sans-serif", flexShrink: 0,
                    }}>
                      {user.displayName.charAt(0).toUpperCase()}
                    </div>
                    <span style={{ minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontFamily: "'Aptos', sans-serif" }}>
                      <span style={{ fontSize: 13, fontWeight: 600, color: P.navy }}>{user.displayName}</span>
                      <span style={{ marginLeft: 6, fontSize: 11, fontWeight: 600, color: '#64748B' }}>{user.userCode}</span>
                    </span>
                  </div>
                  <span>
                    {(user.managerType ?? user.agentType)
                      ? <span style={{ padding: '2px 9px', borderRadius: 99, background: P.fillTeal, color: TEAL, fontSize: 11, fontWeight: 700, fontFamily: "'Aptos', sans-serif" }}>{user.managerType ?? user.agentType}</span>
                      : <span style={{ fontSize: 12, color: '#64748B', fontFamily: "'Aptos', sans-serif" }}>{ROLE_LABEL[user.role] ?? user.role}</span>}
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Toggle on={user.attendanceApplicable} disabled={busy === `user-${user.id}`} onChange={() => toggleUser(user)} />
                    <span style={{ fontSize: 12, fontWeight: 700, color: user.attendanceApplicable ? TEAL : '#64748B', fontFamily: "'Aptos', sans-serif" }}>{user.attendanceApplicable ? 'On' : 'Off'}</span>
                  </span>
                </div>
              ))}
            </div>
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
