'use client'

// User Access Level: change a user's role. Opened from My Team (admin) in My Team's popup, in My Team's table look.

import { useState, useEffect, useCallback } from 'react'
import StyledSelect from '@/components/ui/StyledSelect'
import { apiGet, apiPut, errMsg } from '@/lib/api'
import type { User } from '@/types'
import { fullName } from '@crm/shared'
import DataTable from '@/components/ui/DataTable'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import { P } from '@/lib/palette'
import { TEAL, GRAD, SetToast } from './shared'
// ════════════════════════════════════════════════════════════════════════════
// User Access Level
// ════════════════════════════════════════════════════════════════════════════
const ROLE_OPTS = [
  { value: 'AGENT', label: 'Agent' }, { value: 'MANAGER', label: 'Manager' },
  { value: 'DIRECTOR', label: 'Director' }, { value: 'ADMIN', label: 'Admin' },
]
// My Team's status pills
const STATUS_PILL: Record<string, [string, string, string]> = { active: ['#DCFCE7', '#15803D', 'Active'], inactive: ['#FEE2E2', '#DC2626', 'Inactive'], locked: ['#FEF3C7', '#B45309', 'Locked'] }

export function UserAccessTab({ setToast }: { setToast: SetToast }) {
  const [users, setUsers]     = useState<User[]>([])
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState<Record<string, string>>({})
  const [saving, setSaving]   = useState<Record<string, boolean>>({})

  // silent: background refresh, so a failed poll keeps the list and shows no error
  const loadUsers = useCallback((silent = false) =>
    apiGet<User[]>('/users', { perPage: 'all' })
      // Support staff never sign in, so they have no access level to change
      .then(r => setUsers(Array.isArray(r) ? r.filter(u => u.role !== 'SUPPORT') : []))
      .catch(() => { if (!silent) setToast({ type: 'error', message: 'Failed to load users.' }) })
      .finally(() => setLoading(false)), [setToast])

  useEffect(() => { loadUsers() }, [loadUsers])
  useAutoRefresh(() => loadUsers(true))

  const save = async (user: User) => {
    const role = pending[user.id]
    if (!role) return
    setSaving(s => ({ ...s, [user.id]: true }))
    try {
      const res = await apiPut<{ user: User }>(`/crm/users/${user.id}/role`, { role })
      setToast({ type: 'success', message: `Role updated for ${fullName(user) || user.userCode}.` })
      setPending(p => { const n = { ...p }; delete n[user.id]; return n })
      setUsers(us => us.map(u => u.id === user.id ? { ...u, ...res.user } : u))
    } catch (err) {
      setToast({ type: 'error', message: errMsg(err, 'Failed to update role.') })
    } finally {
      setSaving(s => { const n = { ...s }; delete n[user.id]; return n })
    }
  }

  const statusOf = (u: User) => (!u.isActive ? 'inactive' : u.profileLocked ? 'locked' : 'active')
  const isDirty = (u: User) => pending[u.id] !== undefined && pending[u.id] !== u.role

  return (
    <DataTable<User>
      id="crm-user-access"
      rows={users}
      loading={loading}
      rowKey={u => u.id}
      emptyText="No users found."
      // The role dropdown opens below its cell, so the table must not clip it
      containerStyle={{ overflowX: 'visible' }}
      columns={[
        { key: 'code', label: 'User ID', width: 90, headerStyle: { borderTopLeftRadius: 11 }, render: u => <span style={{ fontSize: 12, fontWeight: 700, color: P.teal, letterSpacing: '0.04em' }}>{u.userCode}</span> },
        { key: 'name', label: 'Name', width: 220, render: u => <span style={{ fontWeight: 600, color: P.textHeading }}>{fullName(u) || 'N/A'}</span> },
        { key: 'role', label: 'Role', width: 150, cellStyle: { overflow: 'visible' }, render: u => (
          <StyledSelect value={pending[u.id] ?? u.role} onChange={v => setPending(p => ({ ...p, [u.id]: v }))} options={ROLE_OPTS} borderColor={isDirty(u) ? TEAL : undefined} compact />
        ) },
        { key: 'dept', label: 'Department', width: 150, render: u => <span style={{ fontSize: 12, color: P.slate }}>{u.department ?? u.managerType ?? 'N/A'}</span> },
        { key: 'status', label: 'Status', width: 110, render: u => {
          const s = statusOf(u)
          const [bg, color, text] = STATUS_PILL[s]
          return <span style={{ display: 'inline-flex', alignItems: 'center', padding: '2px 8px', borderRadius: 99, fontSize: 11, fontWeight: 600, background: bg, color }}>{text}</span>
        } },
        { key: 'action', label: 'Action', width: 100, resizable: false, headerStyle: { borderTopRightRadius: 11 }, render: u => isDirty(u) && (
          <button onClick={() => save(u)} disabled={saving[u.id]}
            style={{ padding: '4px 12px', borderRadius: 8, border: 0, background: GRAD, color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer', opacity: saving[u.id] ? 0.6 : 1, fontFamily: "'Aptos', sans-serif" }}>
            {saving[u.id] ? 'Saving...' : 'Save'}
          </button>
        ) },
      ]}
    />
  )
}
