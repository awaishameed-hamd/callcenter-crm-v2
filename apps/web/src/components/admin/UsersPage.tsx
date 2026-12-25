'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { Role, AGENT_TYPES, MANAGER_TYPES, DEPARTMENTS, STANDARD_FIELD_KEYS, snakeToCamel, fullName, SUPPORT_TYPES, IT_TYPES, DIRECTOR_TYPES, targetFor, withTarget, type Targets } from '@crm/shared'
import Toast from '@/components/ui/Toast'
import DateInput from '@/components/ui/DateInput'
import StyledSelect from '@/components/ui/StyledSelect'
import PillSelect from '@/components/ui/PillSelect'
import { avatarUrl } from '@/lib/avatar'
import DataTable, { type Column } from '@/components/ui/DataTable'
import { RowMenu, useRowMenu, type RowAction } from '@/components/ui/RowMenu'
import { PageShell, PageHeader, FilterBar, FilterSep, FilterPills, FilterSearch, FilterCount, PrimaryButton, SecondaryButton, ColumnPicker, PlusIcon, Pager } from '@/components/ui/PageChrome'
import { P } from '@/lib/palette'
import { useAuth } from '@/contexts/AuthContext'
import { apiGet, apiPost, apiPut, apiDelete, errMsg, errFields } from '@/lib/api'
import { businessToday, cplTarget, fmtDay, pktToday } from '@/lib/format'
import type { FormField, Page, User } from '@/types'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import { exportTeamExcel, exportTeamPDF } from './exportTeamExcel'
import { ExportBtn } from '@/components/accounting/shared'
import { ProfilePopup } from '@/components/profile/ProfilePage'
import { UserAccessTab } from '@/components/crm/UserAccessTab'
import { COL_SPAN, inputCls, iStyle, readOnlyStyle, labelStyle, roleName, formatCNIC, Field, SectionCard, Modal, DynamicField, DisplayNameInput } from './userFormUi'
import { useKept } from '@/lib/drill'
import { hasHrDesk, roleBase } from '@/lib/roles'
import { useRouter } from 'next/navigation'
import SelectedPicker from '@/components/interviews/SelectedPicker'

// Support staff (office boys, guards, cooks) are payroll only: no sign in, present by default
const HIERARCHY: Role[] = [Role.ADMIN, Role.DIRECTOR, Role.MANAGER, Role.IT, Role.AGENT, Role.SUPPORT]
const VISIBLE_ROLES: Partial<Record<Role, Role[]>> = {
  [Role.ADMIN]:    [Role.ADMIN, Role.DIRECTOR, Role.MANAGER, Role.IT, Role.AGENT, Role.SUPPORT],
  [Role.DIRECTOR]: [Role.DIRECTOR, Role.MANAGER, Role.IT, Role.AGENT, Role.SUPPORT],
  [Role.MANAGER]:  [Role.MANAGER, Role.IT, Role.AGENT, Role.SUPPORT],
}
const ROLE_BADGE: Record<string, { bg: string; color: string }> = {
  ADMIN: { bg: '#EDE9FE', color: '#6D28D9' }, DIRECTOR: { bg: '#DBEAFE', color: '#1D4ED8' },
  MANAGER: { bg: '#E0E7FF', color: '#4338CA' }, AGENT: { bg: '#CFFAFE', color: '#0E7490' },
  SUPPORT: { bg: '#FEF3C7', color: '#92400E' }, IT: { bg: '#DCFCE7', color: '#166534' },
}
const ALL_COLUMNS = [
  { key: 'userId', label: 'User ID' }, { key: 'name', label: 'Name' }, { key: 'role', label: 'Role' },
  { key: 'roleType', label: 'Role Type' }, { key: 'department', label: 'Department' }, { key: 'contact', label: 'Contact' },
  { key: 'joined', label: 'Joined' }, { key: 'salary', label: 'Basic Salary' }, { key: 'hiredFrom', label: 'Hired From' }, { key: 'status', label: 'Status' },
]
const ALL_COL_KEYS = ALL_COLUMNS.map(c => c.key)
const COL_WIDTH: Record<string, number> = { userId: 85, name: 160, role: 95, roleType: 165, department: 110, contact: 140, joined: 95, salary: 110, hiredFrom: 150, status: 100 }
const LS_COLS = 'mv_users_cols_v4'
const DEFAULT_PASSWORD = '12345678'
const CORE_KEYS = new Set(STANDARD_FIELD_KEYS.user)
const SALARY_KEYS = ['basic_salary', 'punctuality_allowance', 'travelling_allowance', 'other_allowance']

function lsGet<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v !== null ? JSON.parse(v) : fallback } catch { return fallback }
}
function lsSet(key: string, val: unknown) { try { localStorage.setItem(key, JSON.stringify(val)) } catch { /* ignore */ } }

const fmtPKR = (v?: string | null) => `PKR ${Number(v || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

type Form = Record<string, string>

const addMonth = (month: string, n: number) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n)).toISOString().slice(0, 7) }
const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
/** The targets in words, month by month, so it is plain which one a month is judged on. */
const targetLines = (t: Targets) => Object.keys(t).sort().map((from, i, all) => {
  const to = all[i + 1] && addMonth(all[i + 1], -1)
  return {
    when: !to ? (i ? `${monthName(from)} onward` : 'All months') : i ? (to === from ? monthName(from) : `${monthName(from)} to ${monthName(to)}`) : `Up to ${monthName(to)}`,
    value: t[from],
  }
})

function toForm(u?: User): { form: Form; extra: Form } {
  const form: Form = { userCode: '', password: u ? '' : DEFAULT_PASSWORD, role: '', displayName: '', agentType: '', managerType: '', cplTarget: '', cplTargetFrom: businessToday().slice(0, 7) }
  const extra: Form = {}
  if (!u) return { form, extra }
  form.userCode = u.userCode; form.role = u.role; form.displayName = u.displayName
  form.agentType = u.agentType ?? ''; form.managerType = u.managerType ?? ''; form.cplTarget = String(cplTarget(u) ?? '')
  for (const key of STANDARD_FIELD_KEYS.user) {
    const v = (u as unknown as Record<string, unknown>)[snakeToCamel(key)]
    form[key] = v === null || v === undefined ? '' : String(v).slice(0, key.startsWith('date_') ? 10 : undefined)
  }
  for (const [k, v] of Object.entries(u.extraFields ?? {})) extra[k] = v === null ? '' : String(v)
  return { form, extra }
}

// Shown in the Account block instead of their User Form section
const ACCOUNT_FIELD_KEYS = new Set(['department', 'email'])

function UserForm({ initial, prefill, allowedRoles, onSubmit, onCancel, loading, errors }: {
  initial?: User; prefill?: Form; allowedRoles: Role[]; onSubmit: (payload: Record<string, unknown>) => void; onCancel: () => void; loading: boolean; errors: Record<string, string[]>
}) {
  const isEdit = !!initial
  const init = useMemo(() => toForm(initial), [initial])
  const [form, setForm]   = useState<Form>({ ...init.form, ...prefill, role: init.form.role || prefill?.role || allowedRoles[0] || '' })
  const [extra, setExtra] = useState<Form>(init.extra)
  const [fields, setFields] = useState<FormField[]>([])
  const [codeLoading, setCodeLoading] = useState(false)
  // The role can change on edit too, e.g. an agent promoted to Floor Manager (user, 2026-12-15); never your own
  const { user: me } = useAuth()
  const roleLocked = isEdit && (initial!.id === me?.id || !allowedRoles.includes(initial!.role as Role))
  const roleChanged = isEdit && form.role !== initial!.role
  const fromSupport = roleChanged && initial!.role === Role.SUPPORT   // support staff had no password to keep

  useEffect(() => { apiGet<FormField[]>('/crm/form-fields/public', { formType: 'user' }).then(setFields).catch(() => {}) }, [])

  const fetchNextCode = useCallback(async (role: string) => {
    if (role === Role.ADMIN) return
    setCodeLoading(true)
    try {
      const { code } = await apiGet<{ code: string }>('/users/next-code', { role })
      setForm(p => ({ ...p, userCode: code, ...(isEdit ? {} : { password: DEFAULT_PASSWORD }) }))
    } catch { /* ignore */ } finally { setCodeLoading(false) }
  }, [isEdit])

  useEffect(() => { if (!isEdit && allowedRoles[0]) fetchNextCode(allowedRoles[0]) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const { order, grouped } = useMemo(() => {
    const order: string[] = [], grouped: Record<string, FormField[]> = {}
    fields.forEach(f => {
      if (ACCOUNT_FIELD_KEYS.has(f.fieldKey)) return
      const s = CORE_KEYS.has(f.fieldKey) ? (f.section || 'General') : 'Additional Fields'
      if (!grouped[s]) { grouped[s] = []; order.push(s) }
      grouped[s].push(f)
    })
    const i = order.indexOf('Additional Fields')
    if (i >= 0) order.push(order.splice(i, 1)[0])
    return { order, grouped }
  }, [fields])

  const err = (k: string) => errors[k]?.[0]
  const setAccount = (name: string, value: string) => {
    if (name === 'role') {
      // Back to the role they have: their own ID and type again
      if (isEdit && value === initial!.role) { setForm(p => ({ ...p, role: value, userCode: init.form.userCode, agentType: init.form.agentType, managerType: init.form.managerType })); return }
      fetchNextCode(value)
      setForm(p => ({ ...p, role: value, agentType: '', managerType: '' }))
    } else if (name === 'cplTargetFrom') {
      // The box follows the month, unless a new target is already typed in it
      const of = (month: string) => String(targetFor(initial?.cplTargets, month) ?? '')
      setForm(p => ({ ...p, cplTargetFrom: value, cplTarget: p.cplTarget === of(p.cplTargetFrom) ? of(value) : p.cplTarget }))
    } else setForm(p => ({ ...p, [name]: value }))
  }
  const thisMonth = businessToday().slice(0, 7), firstTarget = !Object.keys(initial?.cplTargets ?? {}).length
  const handleField = (key: string, val: string) => (CORE_KEYS.has(key) ? setForm(p => ({ ...p, [key]: val })) : setExtra(p => ({ ...p, [key]: val })))
  const total = SALARY_KEYS.reduce((s, k) => s + (parseFloat(form[k]) || 0), 0)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const payload: Record<string, unknown> = {
      userCode: form.userCode || null, role: form.role, displayName: form.displayName,
      agentType: [Role.AGENT, Role.SUPPORT, Role.IT, Role.DIRECTOR].includes(form.role as Role) ? form.agentType || null : null,
      managerType: form.role === Role.MANAGER ? form.managerType || null : null,
    }
    if (form.password && form.role !== Role.SUPPORT) payload.password = form.password
    if (form.role === Role.AGENT) { payload.cplTarget = form.cplTarget || null; payload.cplTargetFrom = form.cplTargetFrom }
    for (const key of STANDARD_FIELD_KEYS.user) {
      if (!(key in form)) continue
      const v = form[key] === '' ? null : form[key]
      if (isEdit && key === 'date_of_joining' && v === null) continue
      payload[snakeToCamel(key)] = v
    }
    const extras = Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== ''))
    payload.extraFields = extras
    onSubmit(payload)
  }

  const byKey = Object.fromEntries(fields.map(f => [f.fieldKey, f]))
  const accountField = (key: string) => byKey[key]
    ? <DynamicField plain field={byKey[key]} value={form[key] ?? ''} onChange={handleField} error={err(key)} />
    : <div />
  const displayNameInput = <DisplayNameInput key="display_name" value={form.displayName} onChange={v => setAccount('displayName', v)} error={err('displayName')} />
  // Display Name goes right after Father Name (or Last Name), else at the end of the first section
  const displayAfter = byKey.father_name ? 'father_name' : 'last_name'
  const displaySection = order.find(sec => (grouped[sec] ?? []).some(f => f.fieldKey === displayAfter)) ?? order[0]

  const fieldError = (k: string) => err(k) && <p style={{ margin: '4px 0 0', fontSize: 12, color: '#EF4444' }}>{err(k)}</p>
  const req = <span style={{ color: '#D62828' }}> *</span>

  return (
    <form onSubmit={submit}>
      <div style={{ padding: '20px 28px', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <SectionCard title="Account">
          {/* Same for every role: Role, Type, Department, then User Code, Email, Password */}
          <div className="grid grid-cols-3 gap-4 mb-4">
            <div>
              <label style={labelStyle}>Role{!roleLocked && req}</label>
              {roleLocked ? (
                <div style={{ ...iStyle, background: '#F8FAFC', fontWeight: 600 }}>{roleName(form.role)}</div>
              ) : (
                <StyledSelect value={form.role} onChange={v => setAccount('role', v)} required
                  options={allowedRoles.map(r => ({ value: r, label: roleName(r) }))} />
              )}
              {roleChanged && (
                <div style={{ marginTop: 4, fontSize: 11.5, color: '#92400E' }}>
                  Changes from {roleName(initial!.role)} to {roleName(form.role)} on save{form.userCode && form.userCode !== initial!.userCode ? `, new ID ${form.userCode}` : ''}.
                </div>
              )}
              {fieldError('role')}
            </div>
            <div>
              <label style={labelStyle}>{form.role === Role.AGENT ? 'Agent Type' : form.role === Role.MANAGER ? 'Manager Type' : form.role === Role.SUPPORT ? 'Designation' : 'Type'}</label>
              {form.role === Role.SUPPORT ? (
                <StyledSelect value={form.agentType} onChange={v => setAccount('agentType', v)} placeholder="Select Designation"
                  options={[{ value: '', label: 'Select Designation' }, ...[...SUPPORT_TYPES, ...(form.agentType && !SUPPORT_TYPES.includes(form.agentType) ? [form.agentType] : [])].map(t => ({ value: t, label: t }))]} />
              ) : form.role === Role.AGENT ? (
                <StyledSelect value={form.agentType} onChange={v => setAccount('agentType', v)} placeholder="Select Type"
                  options={[{ value: '', label: 'Select Type' }, ...AGENT_TYPES.map(t => ({ value: t, label: t }))]} />
              ) : form.role === Role.IT || form.role === Role.DIRECTOR ? (
                <StyledSelect value={form.agentType} onChange={v => setAccount('agentType', v)} placeholder="Select Type"
                  options={[{ value: '', label: 'Select Type' }, ...(form.role === Role.IT ? IT_TYPES : DIRECTOR_TYPES).map(t => ({ value: t, label: t }))]} />
              ) : form.role === Role.MANAGER ? (
                <StyledSelect value={form.managerType} onChange={v => setAccount('managerType', v)} placeholder="Select Type"
                  options={[{ value: '', label: 'Select Type' }, ...MANAGER_TYPES.map(t => ({ value: t, label: t }))]} />
              ) : (
                <div style={{ ...iStyle, background: '#F8FAFC', color: P.textMuted }}>Not applicable</div>
              )}
            </div>
            {accountField('department')}
          </div>
          <div className="grid grid-cols-3 gap-4">
            <div>
              <label style={labelStyle}>{isEdit ? 'User Code' : 'User Code (Auto)'}</label>
              <div style={readOnlyStyle}>{codeLoading ? 'Loading...' : form.userCode || ' '}</div>
            </div>
            {form.role === Role.SUPPORT ? (
              // Support staff never sign in: no email or password, attendance is Present unless HR changes a day
              <div style={{ gridColumn: 'span 2', alignSelf: 'end', padding: '9px 12px', borderRadius: 8, background: '#FFFBEB', border: '1px solid #FDE68A', color: '#92400E', fontSize: 12.5, lineHeight: 1.5 }}>
                Support staff do not sign in. They are marked Present on every working day, HR can change any day from the Attendance Report, and they are on the payroll with bonuses and deductions.
              </div>
            ) : <>
              {accountField('email')}
              <div>
                <label style={labelStyle}>Password{(!isEdit || fromSupport) && req}</label>
                <input style={iStyle} type="text" value={form.password} onChange={e => setAccount('password', e.target.value)} required={!isEdit || fromSupport} minLength={8}
                  placeholder={fromSupport ? 'Set a password: support staff had none' : isEdit ? 'Leave blank to keep the current password' : 'Min 8 characters'} />
                {fieldError('password')}
              </div>
            </>}
          </div>
        </SectionCard>

        {form.role === Role.AGENT && (
          <SectionCard title="Performance Target" tone={5}>
            <div className="grid grid-cols-3 gap-4">
              <div>
                <label style={labelStyle} htmlFor="cpl-target">Monthly Target (CPL)</label>
                <input id="cpl-target" type="number" min={1} max={100000} step={1} style={iStyle} value={form.cplTarget} onChange={e => setAccount('cplTarget', e.target.value)} placeholder="For example 60" />
                {fieldError('cplTarget')}
              </div>
              <div>
                <label style={labelStyle}>Applies From</label>
                <StyledSelect value={form.cplTargetFrom} onChange={v => setAccount('cplTargetFrom', v)} disabled={firstTarget}
                  options={firstTarget ? [{ value: form.cplTargetFrom, label: 'All months (first target)' }] : Array.from({ length: 12 }, (_, i) => addMonth(thisMonth, i)).map(m => ({ value: m, label: `${monthName(m)} onward` }))} />
              </div>
              <div style={{ fontSize: 12.5, color: P.slate, lineHeight: 1.7 }}>
                <span style={labelStyle}>Target by Month</span>
                {targetLines(withTarget(initial?.cplTargets, form.cplTargetFrom, Number(form.cplTarget) || null, thisMonth)).slice(-4).map(l => (
                  <div key={l.when}>{l.when}: <b style={{ color: P.navy }}>{l.value ? `${l.value} CPL` : 'No target'}</b></div>
                ))}
                {!form.cplTarget && firstTarget && <div style={{ color: P.textMuted }}>No target yet</div>}
              </div>
              <p style={{ gridColumn: 'span 3', margin: 0, fontSize: 12, color: P.textMuted, lineHeight: 1.5 }}>
                {firstTarget ? 'The first target also counts for all earlier months. ' : 'Closed months keep the target they had. '}Daily, weekly and 15 day targets come from it by the month&apos;s working days.
              </p>
            </div>
          </SectionCard>
        )}

        {order.map((section, i) => {
          const list = grouped[section] ?? []
          const salary = SALARY_KEYS.some(k => list.some(f => f.fieldKey === k))
          return (
            <SectionCard key={section} title={section} tone={i + 1}>
              <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(6, 1fr)' }}>
                {list.flatMap(f => {
                  const el = <DynamicField key={f.fieldKey} field={f} value={(CORE_KEYS.has(f.fieldKey) ? form[f.fieldKey] : extra[f.fieldKey]) ?? ''} onChange={handleField} error={err(f.fieldKey)} />
                  return f.fieldKey === displayAfter ? [el, displayNameInput] : [el]
                })}
                {section === displaySection && !list.some(f => f.fieldKey === displayAfter) && displayNameInput}
              </div>
              {salary && total > 0 && (
                <div className="flex items-center justify-between pt-3 mt-3 border-t border-gray-200">
                  <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Total Package</span>
                  <span className="text-sm font-bold" style={{ color: '#AA7F56' }}>PKR {total.toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
              )}
            </SectionCard>
          )
        })}
      </div>

      <div style={{ padding: '16px 28px', borderTop: `1px solid ${P.border}`, display: 'flex', justifyContent: 'flex-end', gap: 10, background: '#fff', borderRadius: '0 0 18px 18px' }}>
        <button type="button" onClick={onCancel}
          style={{ padding: '9px 20px', borderRadius: 8, border: `1px solid ${P.border}`, background: '#fff', color: P.textMuted, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
          Cancel
        </button>
        <button type="submit" disabled={loading}
          style={{ padding: '9px 24px', borderRadius: 8, border: 0, background: `linear-gradient(135deg, ${P.teal} 0%, #0E5F6E 100%)`, color: '#fff', fontSize: 13, fontWeight: 700, cursor: loading ? 'not-allowed' : 'pointer', opacity: loading ? 0.7 : 1, fontFamily: '"Aptos", sans-serif', letterSpacing: '0.04em' }}>
          {loading ? 'Saving...' : isEdit ? 'Save Changes' : 'Create User'}
        </button>
      </div>
    </form>
  )
}

function Confirm({ children, onCancel, onConfirm, confirmLabel, confirmCls }: { children: React.ReactNode; onCancel: () => void; onConfirm: () => void; confirmLabel: string; confirmCls: string }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={onCancel} />
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6">
        <div className="mb-5">{children}</div>
        <div className="flex justify-end gap-3">
          <button onClick={onCancel} className="px-4 py-2 rounded-lg border border-gray-300 text-sm font-medium text-gray-600 hover:bg-gray-50 transition-colors">Cancel</button>
          <button onClick={onConfirm} className={`px-4 py-2 rounded-lg text-sm font-semibold text-white transition-colors ${confirmCls}`}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  )
}

export default function UsersPage() {
  const { user: me } = useAuth()
  const router = useRouter()
  const hrDesk = hasHrDesk(me)
  const pos = HIERARCHY.indexOf(me?.role as Role)
  const allowedRoles = pos >= 0 ? HIERARCHY.slice(pos + 1) : []
  const canManage = (u: User) => allowedRoles.includes(u.role)

  const [data, setData]       = useState<Page<User> | null>(null)
  const [page, setPage]       = useKept('page', 1)
  const [roleFilter, setRoleFilter]     = useKept('role', '')
  const [statusFilter, setStatusFilter] = useKept('status', 'active')
  const [search, setSearch]   = useKept('q', '')
  const [loading, setLoading] = useState(true)
  const [showCreate, setShowCreate] = useState(false)
  // A selected candidate being added: their details, and the interview to link the profile to
  const [fromIv, setFromIv] = useState<{ id: string; position: string; prefill: Form } | null>(null)
  const [picking, setPicking] = useState(false)
  const [editUser, setEditUser]     = useState<User | null>(null)
  const [disableUser, setDisableUser] = useState<User | null>(null)
  const [disableDate, setDisableDate] = useState('')
  const [confirm, setConfirm] = useState<{ type: 'lock' | 'activate' | 'delete'; user: User } | null>(null)
  const [busy, setBusy]       = useState(false)
  const [formErrors, setFormErrors] = useState<Record<string, string[]>>({})
  const [toast, setToast]     = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  // Moved here from CRM Management (User Access Level), admin only
  const [showAccess, setShowAccess] = useState(false)
  const [visibleCols, setVisibleCols] = useState<string[]>(ALL_COL_KEYS)

  // Filters always start at Active / all roles, as on argroup. (They used to be restored from the
  // browser after the first load, which fired a second request; whichever answered last won, so the
  // list showed and then vanished.) Only the chosen columns are remembered.
  useEffect(() => {
    setVisibleCols(lsGet(LS_COLS, ALL_COL_KEYS))
    try { localStorage.removeItem('mv_users_role'); localStorage.removeItem('mv_users_status') } catch { /* ignore */ }
  }, [])
  useEffect(() => { lsSet(LS_COLS, visibleCols) }, [visibleCols])

  const addFromInterview = (id: string) => {
    setPicking(false)
    apiGet<{ position: string; candidate: Record<string, any> }>(`/interviews/${id}`).then(({ position, candidate: c }) => {
      const words = String(c.fullName ?? '').trim().split(/\s+/)
      const day = (v?: string | null) => (v ? String(v).slice(0, 10) : '')
      const prefill: Form = {
        displayName: (words[0] ?? '').split('-')[0], first_name: words[0] ?? '', last_name: words.length > 1 ? words[words.length - 1] : '', mid_name: words.slice(1, -1).join(' '),
        father_name: c.fatherName ?? '', email: c.email ?? '', phone: c.phone ?? '', cnic: c.cnic ?? '', date_of_birth: day(c.dateOfBirth),
        date_of_joining: day(c.availableFrom) || businessToday(), current_address: c.address ?? '', permanent_address: c.address ?? '',
        experience: c.experienceYears !== null && c.experienceYears !== undefined ? String(Number(c.experienceYears)) : '',
        ...(allowedRoles.includes(Role.AGENT) ? { role: Role.AGENT } : {}),
      }
      setFromIv({ id, position, prefill }); setShowCreate(true)
    }).catch(e => setToast({ message: errMsg(e, 'Could not read the interview.'), type: 'error' }))
  }
  // Opened with Add to My Team on an interview
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('fromInterview')
    if (!id) return
    window.history.replaceState(null, '', window.location.pathname)
    addFromInterview(id)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const fetchUsers = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      setData(await apiGet<Page<User>>('/users', { page, status: statusFilter, role: roleFilter, search }))
    } catch {
      if (!silent) setToast({ message: 'Failed to load users.', type: 'error' })
    } finally {
      if (!silent) setLoading(false)
    }
  }, [page, statusFilter, roleFilter, search])

  useEffect(() => { fetchUsers() }, [fetchUsers])
  useAutoRefresh(() => fetchUsers(true))

  // Everyone matching the current filters (all pages, not just this one)
  const exportAs = async (pdf: boolean) => {
    try {
      const users = await apiGet<User[]>('/users', { perPage: 'all', status: statusFilter, role: roleFilter, search })
      const filters = { status: statusFilter, role: roleFilter, search }
      await (pdf ? exportTeamPDF(users, filters, ALL_COLUMNS.filter(c => visibleCols.includes(c.key))) : exportTeamExcel(users, filters))
    } catch {
      setToast({ message: 'Export failed.', type: 'error' })
    }
  }

  const save = async (payload: Record<string, unknown>) => {
    setBusy(true); setFormErrors({})
    try {
      if (editUser) await apiPut(`/users/${editUser.id}`, payload)
      else await apiPost('/users', fromIv ? { ...payload, fromInterviewId: fromIv.id } : payload)
      setToast({ message: editUser ? 'User updated successfully.' : fromIv ? 'Added to My Team and linked to the interview.' : 'User created successfully.', type: 'success' })
      setEditUser(null); setShowCreate(false); setFromIv(null)
      fetchUsers()
    } catch (e) {
      setFormErrors(errFields(e))
      setToast({ message: errMsg(e, editUser ? 'Failed to update user.' : 'Failed to create user.'), type: 'error' })
    } finally { setBusy(false) }
  }

  const handleDisable = async () => {
    if (!disableUser || !disableDate) return
    setBusy(true)
    try {
      await apiDelete(`/users/${disableUser.id}`, { inactiveSince: disableDate })
      setToast({ message: `${disableUser.displayName} disabled.`, type: 'success' })
      setDisableUser(null); setDisableDate('')
      fetchUsers()
    } catch (e) {
      setToast({ message: errMsg(e, 'Failed to disable user.'), type: 'error' })
    } finally { setBusy(false) }
  }

  const handleConfirm = async () => {
    if (!confirm) return
    const { type, user: u } = confirm
    setConfirm(null)
    try {
      if (type === 'delete') {
        await apiDelete(`/users/${u.id}/permanent`)
        setToast({ message: `${u.displayName} deleted permanently.`, type: 'success' })
      } else if (type === 'activate') {
        await apiPost(`/users/${u.id}/activate`)
        setToast({ message: `${u.displayName} re-activated.`, type: 'success' })
      } else {
        const { profileLocked } = await apiPost<{ profileLocked: boolean }>(`/users/${u.id}/toggle-lock`)
        setToast({ message: `${u.displayName} ${profileLocked ? 'locked' : 'unlocked'}.`, type: 'success' })
      }
      fetchUsers()
    } catch (e) {
      setToast({ message: errMsg(e, 'Action failed.'), type: 'error' })
    }
  }

  const users = data?.data ?? []
  const col = (k: string) => visibleCols.includes(k)
  const pill = (bg: string, color: string, text: React.ReactNode, round = true) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', padding: '2px 8px', borderRadius: round ? 99 : 4, fontSize: 11, fontWeight: 600, background: bg, color, width: 'fit-content' }}>{text}</span>
  )

  const cell = (key: string, u: User): React.ReactNode => {
    const inactive = !u.isActive
    switch (key) {
      case 'userId': return <span style={{ fontSize: 12, fontWeight: 700, color: P.teal, letterSpacing: '0.04em' }}>{u.userCode}</span>
      case 'name': return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          {/* 24px circle in the 20px line: the photo is easier to see and the row stays as low as before */}
          <div style={{ width: 24, height: 24, margin: '-2px 0', borderRadius: '50%', overflow: 'hidden', background: inactive ? '#9CA3AF' : P.navy, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: 12, fontWeight: 700, flexShrink: 0 }}>
            {u.avatar ? <img src={avatarUrl(u.avatar) ?? undefined} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : (u.displayName || u.userCode)[0].toUpperCase()}
          </div>
          <span style={{ fontWeight: 600, color: P.textHeading }}>{fullName(u)}</span>
        </div>
      )
      case 'role': { const b = ROLE_BADGE[u.role] ?? { bg: '#F3F4F6', color: '#6B7280' }; return pill(b.bg, b.color, roleName(u.role)) }
      case 'roleType': return u.agentType || u.managerType
        ? pill(u.agentType ? '#FEF3C7' : '#EDE9FE', u.agentType ? '#92400E' : '#5B21B6', u.agentType ?? u.managerType, false)
        : <span style={{ fontSize: 12, color: P.textMuted }}>N/A</span>
      case 'department': return <span style={{ fontSize: 12, color: P.slate }}>{u.department ?? 'N/A'}</span>
      case 'contact': return <span style={{ fontSize: 12, color: P.slate }}>{u.email ?? u.phone ?? 'N/A'}</span>
      case 'joined': return <span style={{ fontSize: 12, color: P.slate }}>{fmtDay(u.dateOfJoining?.slice(0, 10) ?? u.createdAt)}</span>
      case 'salary': return <span style={{ fontSize: 12, fontWeight: 600, color: '#000' }}>{fmtPKR(u.basicSalary)}</span>
      case 'hiredFrom': return !u.hiredFrom ? <span style={{ fontSize: 12, color: P.slate }}>Direct</span>
        : hrDesk ? <button type="button" title={`Open the interview for ${u.hiredFrom.position}`} onClick={e => { e.stopPropagation(); router.push(`${roleBase(me)}/hr?id=${u.hiredFrom!.id}&team=1`) }}
            style={{ border: 0, background: 'none', padding: 0, cursor: 'pointer', fontSize: 12, fontWeight: 700, color: P.teal }}>Interview, {fmtDay(u.hiredFrom.completedAt?.slice(0, 10) ?? '')}</button>
        : <span style={{ fontSize: 12, color: P.slate }}>Interview</span>
      case 'status': return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {inactive ? (
            <>
              {pill('#FEE2E2', '#DC2626', 'Inactive')}
              {u.inactiveSince && <span style={{ fontSize: 11, color: P.textMuted }}>since {fmtDay(u.inactiveSince.slice(0, 10))}</span>}
            </>
          ) : pill('#DCFCE7', '#15803D', 'Active')}
          {u.profileLocked && pill('#FEF3C7', '#B45309', 'Locked')}
        </div>
      )
      default: return null
    }
  }

  // Row actions on right-click (user, 2026-12-17): nothing on the row itself
  const menu = useRowMenu<User>()
  const [profileOf, setProfileOf] = useState<string | null>(null)   // a click opens the profile (user, 2026-12-22)
  const actions = (u: User): RowAction[] => {
    if (!canManage(u)) return []
    const inactive = !u.isActive
    return [
      !inactive && { label: 'Edit', onClick: () => { setEditUser(u); setFormErrors({}) } },
      me?.role === Role.ADMIN && !inactive && { label: u.profileLocked ? 'Unlock profile' : 'Lock profile', tone: 'warn', onClick: () => setConfirm({ type: 'lock', user: u }) },
      !inactive && { label: 'Disable user', tone: 'danger', onClick: () => { setDisableUser(u); setDisableDate('') } },
      inactive && { label: 'Re-activate user', tone: 'ok', onClick: () => setConfirm({ type: 'activate', user: u }) },
      u.id !== me?.id && { label: 'Delete permanently', tone: 'danger', onClick: () => setConfirm({ type: 'delete', user: u }) },
    ]
  }

  return (
    <>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}

      {showAccess && (
        <Modal title="User Access Level" width={900} onClose={() => { setShowAccess(false); fetchUsers() }}>
          <div style={{ padding: '20px 28px' }}><UserAccessTab setToast={setToast} /></div>
        </Modal>
      )}
      {picking && <SelectedPicker onPick={addFromInterview} onClose={() => setPicking(false)} />}
      {showCreate && (
        <Modal title={fromIv ? `New Employee: ${[fromIv.prefill.first_name, fromIv.prefill.mid_name, fromIv.prefill.last_name].filter(Boolean).join(' ')}, selected for ${fromIv.position}` : 'Create New User'} onClose={() => { setShowCreate(false); setFromIv(null); setFormErrors({}) }}>
          <UserForm prefill={fromIv?.prefill} allowedRoles={allowedRoles} onSubmit={save} onCancel={() => { setShowCreate(false); setFromIv(null); setFormErrors({}) }} loading={busy} errors={formErrors} />
        </Modal>
      )}
      {editUser && (
        <Modal title={`Edit ${editUser.displayName}`} onClose={() => { setEditUser(null); setFormErrors({}) }}>
          <UserForm initial={editUser} allowedRoles={allowedRoles} onSubmit={save} onCancel={() => { setEditUser(null); setFormErrors({}) }} loading={busy} errors={formErrors} />
        </Modal>
      )}

      {disableUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setDisableUser(null)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6">
            <p className="text-sm font-semibold text-gray-800">Disable &quot;{disableUser.displayName}&quot;</p>
            <p className="text-xs text-gray-500 mt-0.5 mb-5">This user will no longer be able to log in.</p>
            <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1.5">Inactive From <span className="text-red-500">*</span></label>
            <DateInput value={disableDate} onChange={e => setDisableDate(e.target.value)} max={pktToday()} className={inputCls} />
            <p className="mt-1.5 mb-5 text-xs text-gray-400">The date from which the employee is considered inactive (for example their last working day).</p>
            <div className="flex justify-end gap-3">
              <button onClick={() => setDisableUser(null)} className="px-4 py-2 rounded-lg border border-gray-300 text-sm font-medium text-gray-600 hover:bg-gray-50 transition-colors">Cancel</button>
              <button onClick={handleDisable} disabled={busy || !disableDate} className="px-4 py-2 rounded-lg text-sm font-semibold text-white transition-colors disabled:opacity-60 bg-red-600 hover:bg-red-700">{busy ? 'Disabling' : 'Disable User'}</button>
            </div>
          </div>
        </div>
      )}

      {confirm?.type === 'lock' && (
        <Confirm onCancel={() => setConfirm(null)} onConfirm={handleConfirm} confirmLabel="Confirm" confirmCls="bg-blue-600 hover:bg-blue-700">
          <p className="text-sm text-gray-700">{confirm.user.profileLocked ? 'Unlock' : 'Lock'} profile of &quot;{confirm.user.displayName}&quot;?</p>
        </Confirm>
      )}
      {confirm?.type === 'delete' && (
        <Confirm onCancel={() => setConfirm(null)} onConfirm={handleConfirm} confirmLabel="Delete" confirmCls="bg-red-600 hover:bg-red-700">
          <p className="text-sm font-semibold text-gray-800">Permanently delete &quot;{confirm.user.displayName}&quot;?</p>
          <p className="text-xs text-gray-500 mt-1 leading-relaxed">
            This removes the account, its chat messages and leave requests, and cannot be undone.
            It is refused if the user has sales on record; disable them instead so the Sales Report keeps them.
          </p>
        </Confirm>
      )}
      {confirm?.type === 'activate' && (
        <Confirm onCancel={() => setConfirm(null)} onConfirm={handleConfirm} confirmLabel="Re-activate" confirmCls="bg-green-600 hover:bg-green-700">
          <p className="text-sm font-semibold text-gray-800">Re-activate &quot;{confirm.user.displayName}&quot;?</p>
          <p className="text-xs text-gray-500 mt-0.5">They will regain access to the system.</p>
        </Confirm>
      )}

      <PageShell>
        <PageHeader title="My Team" actions={<>
          {me?.role === Role.ADMIN && <SecondaryButton onClick={() => setShowAccess(true)}>User Access</SecondaryButton>}
          <ExportBtn head onPDF={() => exportAs(true)} onXLSX={() => exportAs(false)} />
          {hrDesk && <SecondaryButton onClick={() => setPicking(true)}>Add from Interviews</SecondaryButton>}
          {allowedRoles.length > 0 && <PrimaryButton onClick={() => { setShowCreate(true); setFormErrors({}) }}><PlusIcon /> New User</PrimaryButton>}
        </>} />

        <FilterBar>
          {me?.role !== Role.MANAGER && (
            <>
              <PillSelect value={roleFilter} onChange={v => { setRoleFilter(v); setPage(1) }} dimValue=""
                options={[{ value: '', label: 'All Roles' }, ...(VISIBLE_ROLES[me?.role as Role] ?? []).map(r => ({ value: r, label: roleName(r) }))]} />
              <FilterSep />
            </>
          )}
          <FilterPills value={statusFilter} onChange={v => { setStatusFilter(v); setPage(1) }}
            options={[['active', 'Active'], ['inactive', 'Inactive'], ['all', 'All']] as const} />
          <FilterSep />
          <FilterSearch value={search} onChange={v => { setSearch(v); setPage(1) }} />
          <ColumnPicker columns={ALL_COLUMNS} visible={visibleCols} onChange={setVisibleCols} />
          {data && <FilterCount>{data.total} user{data.total !== 1 ? 's' : ''}</FilterCount>}
        </FilterBar>

        <DataTable<User>
          id="users"
          rows={users}
          loading={loading}
          rowKey={u => u.id}
          emptyText="No team members found."
          rowStyle={u => (u.isActive ? undefined : { opacity: 0.65 })}
          onRowContextMenu={(e, u) => { if (canManage(u)) menu.open(e, u) }}
          onRowClick={u => setProfileOf(u.id)}
          columns={[
            ...ALL_COLUMNS.filter(c => col(c.key)).map((c): Column<User> => ({
              key: c.key, label: c.label, width: COL_WIDTH[c.key] ?? 130,
              render: u => cell(c.key, u),
            })),
          ]}
        />
        {menu.menu && <RowMenu at={menu.menu} actions={actions(menu.menu.row)} onClose={menu.close} />}
        {profileOf && <ProfilePopup userId={profileOf} onClose={() => setProfileOf(null)} />}
        {data && <Pager page={data.currentPage} lastPage={data.lastPage} perPage={data.perPage} total={data.total} shown={users.length} noun="users" onPage={setPage} />}
      </PageShell>
    </>
  )
}
