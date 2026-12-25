'use client'

// My Profile, in the Customers / Vendors look: a photo banner with the photo, name and main actions, figure
// cards (salary, department, time with us, leave), Personal Information and Security (change password) beside
// "Needs attention" and the salary account on a teal card, then the Monthly Salary split once HR sets it. "Edit Profile" opens
// the same popup as My Team's Edit User with the Profile Form (the admin edits it from this page); HR-only values
// (joining date, department, salary) stay read-only.

import { useState, useEffect, useMemo, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { STANDARD_FIELD_KEYS, snakeToCamel } from '@crm/shared'
import Toast from '@/components/ui/Toast'
import { PageTitle, CARD_LABEL, CARD_VALUE, BackButton } from '@/components/ui/PageChrome'
import { Modal, SectionCard, DynamicField, LockedValue, DisplayNameInput, iStyle, labelStyle, readOnlyStyle, roleName } from '@/components/admin/userFormUi'
import { Hero } from '@/components/accounting/scenes'
import { useAuth } from '@/contexts/AuthContext'
import { useCompact } from '@/hooks/useMediaQuery'
import { apiGet, apiPut, errMsg, errFields } from '@/lib/api'
import { useAvatar, avatarUrl } from '@/lib/avatar'
import { createPortal } from 'react-dom'
import { cplTarget, fmtDay } from '@/lib/format'
import { hasHrDesk, roleBase, roleLabel } from '@/lib/roles'
import { P } from '@/lib/palette'
import { inputCls, ICONS, Svg, Field } from '@/components/sales/saleUi'
import type { FormField, User } from '@/types'
import { FormManagementTab } from '@/components/crm/FormManagementTab'
import MyPayslips from './MyPayslips'
import { TwoStepRow } from './TwoStep'

const OUTFIT = "'Outfit', 'Aptos', sans-serif"
const FONT   = "'Aptos', sans-serif"
const GOLD   = '#C8902A'

const CORE_KEYS     = new Set(['display_name', ...STANDARD_FIELD_KEYS.user])
// Shown in the Account block, as in My Team's Edit User
const ACCOUNT_KEYS  = new Set(['department', 'email'])
const READONLY_KEYS = new Set(['date_of_joining', 'department', 'basic_salary', 'punctuality_allowance', 'travelling_allowance', 'other_allowance'])
const SALARY_KEYS   = ['basic_salary', 'punctuality_allowance', 'travelling_allowance', 'other_allowance']
const SALARY_COLORS = [P.teal, '#F2AC18', P.navy, P.brick]
const CONTACT_KEYS  = ['email', 'phone', 'date_of_birth']
const IDENTITY_KEYS = ['cnic', 'permanent_address', 'current_address']
const BANK_KEYS     = ['bank', 'account_title', 'bank_account_no', 'iban_no']
const HEADER_KEYS   = ['first_name', 'mid_name', 'last_name', 'father_name', 'date_of_joining', 'department']
// experience: kept in the Edit form, not shown on the page (user, 2026-12-11)
const PLACED        = new Set([...CONTACT_KEYS, ...IDENTITY_KEYS, ...BANK_KEYS, ...SALARY_KEYS, ...HEADER_KEYS, 'experience'])
// Listed under "Needs attention" while empty
const MUST_HAVE     = ['email', 'phone', 'date_of_birth', ...IDENTITY_KEYS, ...BANK_KEYS]
// Only these roles have a My Leaves page
const LEAVE_ROLES   = new Set(['AGENT', 'MANAGER'])

const EXTRA_ICONS: Record<string, string> = {
  email: ICONS.mail, phone: ICONS.phone, date_of_birth: ICONS.calendar,
  cnic: ICONS.id, permanent_address: ICONS.address, current_address: ICONS.address,
}
const PENCIL    = 'm16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L6.832 19.82a4.5 4.5 0 0 1-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 0 1 1.13-1.897L16.863 4.487Z'
const BRIEFCASE = 'M20.25 14.15v4.25c0 1.094-.787 2.036-1.872 2.18-2.087.277-4.216.42-6.378.42s-4.291-.143-6.378-.42c-1.085-.144-1.872-1.086-1.872-2.18v-4.25m16.5 0a2.18 2.18 0 0 0 .75-1.661V8.706c0-1.081-.768-2.015-1.837-2.175a48.114 48.114 0 0 0-3.413-.387m4.5 8.006c-.194.165-.42.295-.673.38A23.978 23.978 0 0 1 12 15.75c-2.648 0-5.195-.429-7.577-1.22a2.016 2.016 0 0 1-.673-.38m0 0A2.18 2.18 0 0 1 3 12.489V8.706c0-1.081.768-2.015 1.837-2.175a48.111 48.111 0 0 1 3.413-.387m7.5 0V5.25A2.25 2.25 0 0 0 13.5 3h-3a2.25 2.25 0 0 0-2.25 2.25v.894m7.5 0a48.667 48.667 0 0 0-7.5 0M12 12.75h.008v.008H12v-.008Z'
const CLOCK     = 'M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z'
const CHECK     = 'M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z'
const ALERT     = 'M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z'
const COPY      = 'M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 0 1-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 0 1 1.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 0 0-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 0 1-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 0 0-3.375-3.375h-1.5a1.125 1.125 0 0 1-1.125-1.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H9.75'

function formatCNIC(raw: string) {
  const d = raw.replace(/\D/g, '').slice(0, 13)
  if (d.length <= 5) return d
  if (d.length <= 12) return `${d.slice(0, 5)}-${d.slice(5)}`
  return `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}`
}
const pkr = (v: number) => `PKR ${v.toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const valueOf = (u: User, key: string) => {
  const v = (u as unknown as Record<string, unknown>)[snakeToCamel(key)]
  return v === null || v === undefined ? '' : String(v).slice(0, key.startsWith('date_') ? 10 : undefined)
}
/** "2 yrs 3 mos" since the joining date. */
function tenure(iso?: string | null) {
  if (!iso) return null
  const start = new Date(iso.slice(0, 10)), now = new Date()
  let months = (now.getFullYear() - start.getFullYear()) * 12 + now.getMonth() - start.getMonth()
  if (now.getDate() < start.getDate()) months--
  if (months < 1) return 'New joiner'
  const y = Math.floor(months / 12), m = months % 12
  return [y && `${y} yr${y > 1 ? 's' : ''}`, m && `${m} mo${m > 1 ? 's' : ''}`].filter(Boolean).join(' ')
}
/** 0..4 for the strength meter. */
function strength(pw: string) {
  if (!pw) return 0
  return [pw.length >= 8, /[A-Z]/.test(pw) && /[a-z]/.test(pw), /\d/.test(pw), /[^A-Za-z0-9]/.test(pw)].filter(Boolean).length
}

// ── Building blocks (the Customers / Vendors cards) ──────────────────────────

const CARD: React.CSSProperties = { background: '#fff', borderRadius: 16, border: '1px solid #E6EAF0', boxShadow: '0 4px 16px rgba(19,46,87,0.06)' }
const btn = (primary: boolean): React.CSSProperties => ({
  display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 11, cursor: 'pointer', fontSize: 12.5, fontWeight: 700, fontFamily: FONT, whiteSpace: 'nowrap',
  ...(primary ? { background: `linear-gradient(135deg, ${P.teal}, #0E5F6E)`, color: '#fff', border: 'none', boxShadow: '0 4px 12px rgba(30,132,150,0.28)' } : { background: '#fff', color: P.navy, border: '1px solid #DCE2EA' }),
})
// White button on the teal card
const heroBtn: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 7, padding: '9px 16px', borderRadius: 12, cursor: 'pointer', fontSize: 12.5, fontWeight: 700, fontFamily: FONT, whiteSpace: 'nowrap',
  background: '#fff', color: P.navy, border: '1px solid #fff', boxShadow: '0 4px 14px rgba(0,0,0,0.18)',
}
const chip = (fg: string, bg: string): React.CSSProperties => ({ padding: '3px 10px', borderRadius: 99, fontSize: 11.5, fontWeight: 700, background: bg, color: fg, whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 5 })

/** White card; the heading has a teal icon tile and a fine rule under it. */
function Card({ title, sub, icon, right, children, style }: { title: string; sub?: string; icon: string; right?: React.ReactNode; children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <section style={{ ...CARD, padding: 18, minWidth: 0, ...style }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14, paddingBottom: 12, borderBottom: '1px solid #EEF2F6', flexWrap: 'wrap' }}>
        <span style={{ width: 36, height: 36, borderRadius: 11, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', background: `linear-gradient(135deg, ${P.teal}, #0E5F6E)`, boxShadow: '0 5px 12px rgba(30,132,150,0.30)' }}>
          <Svg d={icon} size={18} />
        </span>
        <div style={{ flex: 1, minWidth: 140 }}>
          <h3 style={{ margin: 0, fontFamily: OUTFIT, fontSize: 16.5, fontWeight: 700, color: P.navy, letterSpacing: '-0.01em', lineHeight: 1.2 }}>{title}</h3>
          {sub && <p style={{ margin: '3px 0 0', fontSize: 11.5, color: '#64748B' }}>{sub}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  )
}

/** A figure on a white card: solid icon tile, an accent bar and a soft circle in the card's colour. Clicking opens the screen it names. */
function Kpi({ icon, label, value, note, tone, onClick }: { icon: string; label: string; value: React.ReactNode; note?: React.ReactNode; tone: [string, string]; onClick?: () => void }) {
  const [fg, bg] = tone
  return (
    <button type="button" onClick={onClick} disabled={!onClick}
      style={{ ...CARD, position: 'relative', overflow: 'hidden', textAlign: 'left', padding: '16px 18px 16px 20px', cursor: onClick ? 'pointer' : 'default', fontFamily: FONT, display: 'flex', gap: 14, alignItems: 'center', minWidth: 0 }}>
      <span aria-hidden style={{ position: 'absolute', right: -28, top: -28, width: 100, height: 100, borderRadius: '50%', background: bg, opacity: 0.8 }} />
      <span aria-hidden style={{ position: 'absolute', right: 26, bottom: -34, width: 60, height: 60, borderRadius: '50%', background: bg, opacity: 0.5 }} />
      <span aria-hidden style={{ position: 'absolute', left: 0, top: 16, bottom: 16, width: 4, borderRadius: '0 4px 4px 0', background: fg }} />
      <span style={{ position: 'relative', width: 46, height: 46, borderRadius: 14, background: `linear-gradient(135deg, ${fg}, ${fg}C0)`, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, boxShadow: `0 6px 14px ${fg}45` }}><Svg d={icon} size={22} /></span>
      <span style={{ position: 'relative', minWidth: 0 }}>
        <span style={{ display: 'block', ...CARD_LABEL }}>{label}</span>
        <span style={{ display: 'block', ...CARD_VALUE, color: P.navy, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{value}</span>
        {note && <span style={{ display: 'inline-block', marginTop: 4, padding: '2px 9px', borderRadius: 99, background: bg, color: fg, fontSize: 11, fontWeight: 700, maxWidth: '100%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{note}</span>}
      </span>
    </button>
  )
}

const Empty = ({ text = 'Not added yet' }: { text?: string }) => <span style={{ color: '#A3ADBB', fontStyle: 'italic', fontWeight: 400 }}>{text}</span>

/** Icon, small label, value: one detail on the Personal Information card. Fixed height: a long value is cut with "..." (full text on hover). */
function Tile({ icon, label, span, title, children }: { icon: string; label: string; span?: number; title?: string; children: React.ReactNode }) {
  const line: React.CSSProperties = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
  return (
    <div title={title} style={{ gridColumn: span ? `span ${span}` : undefined, height: 62, display: 'flex', alignItems: 'center', gap: 11, padding: '0 12px', borderRadius: 12, background: '#F7F9FC', border: '1px solid #EDF1F6', minWidth: 0 }}>
      <span style={{ width: 32, height: 32, borderRadius: 10, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#E0F2F4', color: P.teal }}>
        <Svg d={icon} size={15} />
      </span>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ ...line, fontSize: 10.5, fontWeight: 700, color: '#8A97AB', letterSpacing: '0.06em', textTransform: 'uppercase' }}>{label}</div>
        <div style={{ ...line, marginTop: 2, fontSize: 13.5, fontWeight: 600, color: P.navy, lineHeight: 1.4 }}>{children}</div>
      </div>
    </div>
  )
}

type Leave = { status: string; days: number; fromDate: string }

// ── Page ─────────────────────────────────────────────────────────────────────

/**
 * Anyone's profile from their name (user, 2026-12-22): the My Profile layout, read only, in a popup. The name opens it;
 * pages pass the person's id. Only people the viewer's My Team lists open (the API checks the same).
 */
export function ProfilePopup({ userId, onClose }: { userId: string; onClose: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])
  return createPortal(
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 9500, background: 'rgba(6,19,33,0.55)', backdropFilter: 'blur(2px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div onClick={e => e.stopPropagation()} style={{ position: 'relative', width: 'min(1180px, 100%)', height: 'min(880px, 100%)', borderRadius: 16, overflow: 'hidden', background: P.bgMain, boxShadow: '0 30px 60px -20px rgba(19,46,87,0.45)' }}>
        <ProfilePage userId={userId} />
        <button type="button" onClick={onClose} aria-label="Close" title="Close"
          style={{ position: 'absolute', top: 12, right: 12, zIndex: 5, width: 32, height: 32, borderRadius: '50%', border: '1px solid #DCE2EA', background: '#fff', color: P.navy, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 2px 8px rgba(19,46,87,0.15)' }}>
          <svg width={14} height={14} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.4}><path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
    </div>,
    document.body,
  )
}

/** A person's name that opens their profile popup; plain text when there is no id. */
export function PersonLink({ id, children }: { id?: string | null; children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  if (!id) return <>{children}</>
  return (
    <>
      <button type="button" className="mv-drill" title="Open profile" onClick={e => { e.stopPropagation(); setOpen(true) }}
        style={{ background: 'none', border: 0, padding: 0, margin: 0, font: 'inherit', color: 'inherit', cursor: 'pointer', textAlign: 'inherit', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', verticalAlign: 'bottom' }}>
        {children}
      </button>
      {open && <ProfilePopup userId={id} onClose={() => setOpen(false)} />}
    </>
  )
}

export default function ProfilePage({ userId }: { userId?: string } = {}) {
  const other = !!userId   // someone else's, read only
  const { user: me, updateUser } = useAuth()
  const router = useRouter()
  const compact = useCompact()
  const { avatar, save: saveAvatar, remove: removeAvatar } = useAvatar()
  const fileRef = useRef<HTMLInputElement>(null)
  const pwRef = useRef<HTMLInputElement>(null)

  const [profile, setProfile] = useState<User | null>(null)
  const [editing, setEditing] = useState(false)
  const [form, setForm]       = useState<Record<string, string>>({})
  const [extra, setExtra]     = useState<Record<string, string>>({})
  const [fields, setFields]   = useState<FormField[]>([])
  const [leaves, setLeaves]   = useState<Leave[] | null>(null)
  const [pw, setPw]           = useState({ currentPassword: '', newPassword: '', newPasswordConfirmation: '' })
  const [errors, setErrors]   = useState<Record<string, string[]>>({})
  const [pwError, setPwError] = useState('')
  const [loading, setLoading] = useState(false)
  const [pwLoading, setPwLoading] = useState(false)
  const [toast, setToast]     = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  // The staff profile form's fields; moved here from CRM Management (Profile Form), admin only
  const [showForm, setShowForm] = useState(false)
  const [loadErr, setLoadErr]   = useState('')

  const load = (u: User) => {
    setProfile(u)
    setForm(Object.fromEntries([...CORE_KEYS].map(k => [k, valueOf(u, k)])))
    setExtra(Object.fromEntries(Object.entries(u.extraFields ?? {}).map(([k, v]) => [k, v === null ? '' : String(v)])))
  }
  useEffect(() => { apiGet<User>(other ? `/users/${userId}` : '/auth/me').then(load).catch(e => setLoadErr(errMsg(e, 'Could not open this profile.'))) }, [userId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Fields saved before the profile rules existed (e.g. an email that cannot receive mail)
  const [issues, setIssues] = useState<{ field: string; message: string }[]>([])
  const loadIssues = () => apiGet<{ field: string; message: string }[]>('/profile/issues').then(setIssues).catch(() => {})
  useEffect(() => { if (!other) loadIssues() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const fixIssues = () => { setErrors(Object.fromEntries(issues.map(i => [snakeToCamel(i.field), [i.message]]))); setEditing(true) }
  useEffect(() => { apiGet<FormField[]>('/crm/form-fields/public', { formType: 'user' }).then(setFields).catch(() => {}) }, [])
  useEffect(() => { if (!other) apiGet<Leave[]>('/leaves/my').then(setLeaves).catch(() => setLeaves([])) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const byKey    = useMemo(() => Object.fromEntries(fields.map(f => [f.fieldKey, f])), [fields])
  const sections = useMemo(() => {
    const order: string[] = [], grouped: Record<string, FormField[]> = {}
    fields.forEach(f => {
      const s = f.section || 'General'
      if (!grouped[s]) { grouped[s] = []; order.push(s) }
      grouped[s].push(f)
    })
    return order.map(name => ({ name, list: grouped[name] }))
  }, [fields])

  const onField = (key: string, val: string) => {
    if (CORE_KEYS.has(key)) setForm(p => ({ ...p, [key]: val }))
    else setExtra(p => ({ ...p, [key]: val }))
  }
  const fieldValue = (key: string) => (CORE_KEYS.has(key) ? form[key] : extra[key]) ?? ''

  const save = async () => {
    setLoading(true); setErrors({})
    try {
      const payload: Record<string, unknown> = {}
      for (const k of CORE_KEYS) if (!READONLY_KEYS.has(k)) payload[snakeToCamel(k)] = form[k] === '' ? null : form[k]
      payload.extraFields = Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== ''))
      const u = await apiPut<User>('/profile', payload)
      load(u)
      loadIssues()
      updateUser({ displayName: u.displayName })
      setEditing(false)
      setToast({ message: 'Profile updated successfully.', type: 'success' })
    } catch (e) {
      setErrors(errFields(e))
      setToast({ message: errMsg(e, 'Update failed.'), type: 'error' })
    } finally { setLoading(false) }
  }

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setPwLoading(true); setPwError('')
    try {
      await apiPut('/profile/password', pw)
      setPw({ currentPassword: '', newPassword: '', newPasswordConfirmation: '' })
      setToast({ message: 'Password changed successfully.', type: 'success' })
    } catch (err) {
      const m = errMsg(err, 'Password change failed.')
      setPwError(m)
      setToast({ message: m, type: 'error' })
    } finally { setPwLoading(false) }
  }

  const pickPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    saveAvatar(file)
      .then(() => setToast({ message: 'Profile photo updated.', type: 'success' }))
      .catch(err => setToast({ message: err?.message || 'Could not use that image.', type: 'error' }))
  }

  if (!profile && loadErr) return <div style={{ padding: 40, textAlign: 'center', color: P.textMuted, fontSize: 14 }}>{loadErr}</div>
  if (!profile) {
    return (
      <div style={{ padding: '16px 24px', display: 'grid', gap: 14 }}>
        <div className="animate-pulse" style={{ height: 210, borderRadius: 16, background: '#fff' }} />
        <div style={{ display: 'grid', gridTemplateColumns: compact ? '1fr' : 'repeat(4, 1fr)', gap: 14 }}>
          {[1, 2, 3, 4].map(i => <div key={i} className="animate-pulse" style={{ height: 72, borderRadius: 16, background: '#fff' }} />)}
        </div>
        <div className="animate-pulse" style={{ height: 320, borderRadius: 16, background: '#fff' }} />
      </div>
    )
  }

  const locked   = profile.profileLocked
  const roleType = profile.agentType ?? profile.managerType ?? null
  const shows    = (k: string) => !!byKey[k]
  const val      = (k: string) => (CORE_KEYS.has(k) ? valueOf(profile, k) : (extra[k] ?? ''))
  const labelOf  = (k: string, fallback: string) => byKey[k]?.label ?? fallback
  const err      = (k: string) => errors[snakeToCamel(k)]?.[0]
  const openEdit = () => { setErrors({}); setEditing(true) }
  const goPassword = () => { pwRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); pwRef.current?.focus({ preventScroll: true }) }

  const salary      = SALARY_KEYS.filter(shows).map((k, i) => ({ key: k, label: labelOf(k, k), value: parseFloat(valueOf(profile, k)) || 0, color: SALARY_COLORS[i % SALARY_COLORS.length] }))
  const salaryTotal = salary.reduce((s, x) => s + x.value, 0)
  const moreFields  = fields.filter(f => !PLACED.has(f.fieldKey))
  const pwScore     = strength(pw.newPassword)
  const joined      = profile.dateOfJoining ? fmtDay(profile.dateOfJoining.slice(0, 10)) : null

  // Leave taken this year (approved), and how many applications still wait
  const year    = new Date().getFullYear()
  const taken   = (leaves ?? []).filter(l => l.status === 'approved' && l.fromDate?.startsWith(String(year))).reduce((s, l) => s + l.days, 0)
  const waiting = (leaves ?? []).filter(l => l.status === 'pending').length
  const hasLeavePage = !other && LEAVE_ROLES.has(String(profile.role))
  const photo = other ? avatarUrl(profile.avatar) : avatar

  // What is still missing, with the server's own complaints first
  const attention = [
    ...issues.map(i => ({ key: `i-${i.field}-${i.message}`, text: i.message, red: true })),
    ...MUST_HAVE.filter(k => shows(k) && !val(k) && !issues.some(i => i.field === k)).map(k => ({ key: k, text: `${labelOf(k, k)} not added`, red: false })),
  ]

  // ── Banner: the photo on the right, name and main actions on the left ─────
  const banner = (
    <Hero scene="profile" height={compact ? 160 : 170}>
      {/* The banner starts its content at the page top: the title sits in the 52px header row like every other page's */}
      <div style={{ display: 'flex', alignItems: 'center', minHeight: 52, margin: '0 0 8px' }}><PageTitle>{other ? 'Profile' : 'My Profile'}</PageTitle><span style={{ marginLeft: 'auto', position: 'relative', zIndex: 2 }}><BackButton clear /></span></div>

      {/* Photo beside name, chips and buttons (one block), so the bigger photo does not push the cards down */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, maxWidth: 680 }}>
        <input ref={fileRef} type="file" accept="image/*" onChange={pickPhoto} style={{ display: 'none' }} />
        <div style={{ position: 'relative', flexShrink: 0 }}>
          <button type="button" onClick={() => !other && fileRef.current?.click()} title={other ? undefined : 'Change profile photo'}
            style={{ width: 88, height: 88, borderRadius: '50%', padding: 0, cursor: 'pointer', border: '3px solid #fff', background: `linear-gradient(135deg, ${P.teal}, ${P.navy})`, boxShadow: '0 6px 18px rgba(19,46,87,0.18)', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {photo
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={photo} alt="Profile" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
              : <span style={{ fontFamily: OUTFIT, fontSize: 38, fontWeight: 700, color: '#fff' }}>{profile.displayName?.charAt(0)?.toUpperCase() ?? '?'}</span>}
          </button>
          {!other && <button type="button" onClick={() => fileRef.current?.click()} title="Change profile photo"
            style={{ position: 'absolute', right: 0, bottom: 0, width: 28, height: 28, borderRadius: '50%', border: '2px solid #fff', background: P.teal, color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 3px 8px rgba(0,0,0,0.2)' }}>
            <Svg d={ICONS.camera} size={13} />
          </button>}
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 19, fontWeight: 800, color: P.navy, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{profile.displayName}</div>
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 5 }}>
            <span style={chip('#0E6A79', '#E0F2F4')}>{roleLabel(profile)}</span>
            {roleType && roleType !== roleLabel(profile) && <span style={chip('#8A5A00', '#FBF0D6')}>{roleType}</span>}
            <span style={chip(profile.isActive ? '#15803D' : '#B91C1C', profile.isActive ? '#DCF5E5' : '#FDECEC')}>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'currentColor' }} />{profile.isActive ? 'Active' : 'Inactive'}
            </span>
            <span style={chip(P.navy, '#E3E9F3')}>ID {profile.userCode}</span>
          </div>
          {!other && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
            {locked
              ? <span style={{ ...btn(false), cursor: 'default', color: '#64748B' }}><Svg d={ICONS.lock} size={15} />Profile locked by admin</span>
              : <button type="button" style={btn(true)} onClick={openEdit}><Svg d={PENCIL} size={15} />Edit profile</button>}
            <button type="button" style={btn(false)} onClick={goPassword}><Svg d={ICONS.lock} size={15} />Change password</button>
            {profile.role === 'ADMIN' && <button type="button" style={btn(false)} onClick={() => setShowForm(true)}><Svg d={PENCIL} size={15} />Profile Form</button>}
            {avatar && <button type="button" style={btn(false)} onClick={() => removeAvatar().catch(() => setToast({ message: 'Could not remove the photo.', type: 'error' }))}><Svg d={ICONS.camera} size={15} />Remove photo</button>}
          </div>}
        </div>
      </div>
    </Hero>
  )

  // ── Figure cards ──────────────────────────────────────────────────────────
  const kpis = (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 14, marginTop: 14, position: 'relative' }}>
      {salary.length > 0 && <Kpi icon={ICONS.cash} label="Monthly salary" value={salaryTotal ? pkr(salaryTotal) : 'Not set'} note={salaryTotal ? 'Basic plus allowances' : 'HR adds it'} tone={[P.teal, '#E0F2F4']}
        onClick={other ? undefined : () => document.getElementById('my-payslips')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />}
      <Kpi icon={BRIEFCASE} label={labelOf('department', 'Department')} value={val('department') || 'Not set'} note={roleType ?? roleLabel(profile)} tone={[P.navy, '#E3E9F3']} />
      {profile.role === 'AGENT' && <Kpi icon={CHECK} label="Monthly target" value={cplTarget(profile) ? `${cplTarget(profile)} CPL` : 'Not set'} note={other ? 'Set by HR' : 'Open Performance'} tone={['#15803D', '#DCF5E5']} onClick={other ? undefined : () => router.push('/agent/performance')} />}
      <Kpi icon={CLOCK} label="With us" value={tenure(profile.dateOfJoining) ?? 'Not set'} note={joined ? `Joined ${joined}` : undefined} tone={['#B7791F', '#FBF0D6']} />
      {/* Not clickable on the Interviews screens: the popup is open over that very interview */}
      {profile.hiredFrom && <Kpi icon={ICONS.calendar} label="Hired from" value="Interview" note={`${profile.hiredFrom.position}, ${fmtDay(profile.hiredFrom.completedAt?.slice(0, 10) ?? '')}`} tone={['#7B2D8E', '#F1E4F5']}
        onClick={hasHrDesk(me) && !window.location.pathname.endsWith('/hr') ? () => router.push(`${roleBase(me)}/hr?id=${profile.hiredFrom!.id}&team=1`) : undefined} />}
      {hasLeavePage && (
        <Kpi icon={ICONS.calendar} label={`Leave taken in ${year}`} value={leaves === null ? '...' : `${taken} day${taken === 1 ? '' : 's'}`}
          note={waiting ? `${waiting} waiting for approval` : 'Open My Leaves'} tone={['#7B2D8E', '#F1E4F5']}
          onClick={() => router.push(`/${String(profile.role).toLowerCase()}/leaves`)} />
      )}
    </div>
  )

  // ── Personal information ──────────────────────────────────────────────────
  const fullName = [val('first_name'), val('mid_name'), val('last_name')].filter(Boolean).join(' ') || profile.displayName
  // Three columns, the third wider (email, CNIC): short values one cell, addresses and long text the full row
  const COLS = compact ? 1 : 3
  const details = [
    { key: 'full_name', icon: ICONS.person, label: 'Full name', value: fullName, span: 1 },
    ...(shows('father_name') ? [{ key: 'father_name', icon: ICONS.person, label: labelOf('father_name', 'Father Name'), value: val('father_name'), span: 1 }] : []),
    ...CONTACT_KEYS.filter(shows).map(k => ({ key: k, icon: EXTRA_ICONS[k], label: labelOf(k, k), value: k === 'date_of_birth' && val(k) ? fmtDay(val(k).slice(0, 10)) : val(k), span: 1 })),
    ...IDENTITY_KEYS.filter(shows).map(k => ({ key: k, icon: EXTRA_ICONS[k], label: labelOf(k, k), value: k === 'cnic' && val(k) ? formatCNIC(val(k)) : val(k), span: k === 'cnic' ? 1 : 3 })),
    ...moreFields.map(f => ({ key: f.fieldKey, icon: ICONS.tag, label: f.label, value: f.fieldType === 'date' && val(f.fieldKey) ? fmtDay(val(f.fieldKey).slice(0, 10)) : val(f.fieldKey), span: f.fieldType === 'textarea' ? 3 : 1 })),
  ].sort((a, b) => a.span - b.span).map(d => ({ ...d, span: Math.min(d.span, COLS) }))
  // A tile that leaves a row unfinished (next tile does not fit, or is another size) stretches over the rest of it, so the grid never has a hole
  let used = 0
  details.forEach((d, i) => {
    if (used && (used + d.span > COLS || d.span !== details[i - 1].span)) { details[i - 1].span += COLS - used; used = 0 }
    used = (used + d.span) % COLS
  })
  if (used) details[details.length - 1].span += COLS - used
  const personalCard = (
    <Card title="Personal information" sub={other ? 'Contact, identity and address details' : 'Your contact, identity and address details'} icon={ICONS.person}
      right={!locked && !other && <button type="button" style={btn(false)} onClick={openEdit}><Svg d={PENCIL} size={14} />Edit</button>}>
      <div style={{ display: 'grid', gridTemplateColumns: compact ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.45fr)', gap: 10 }}>
        {details.map(d => <Tile key={d.key} icon={d.icon} label={d.label} span={d.span > 1 ? d.span : undefined} title={d.value || undefined}>{d.value || <Empty />}</Tile>)}
      </div>
    </Card>
  )

  // ── Needs attention ───────────────────────────────────────────────────────
  const attentionCard = (
    // Fills the right column under the teal card; a longer list scrolls inside the card
    <Card title="Needs attention" icon={ALERT} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }} sub={attention.length ? `${attention.length} detail${attention.length === 1 ? '' : 's'} to update` : 'Your profile is complete'}
      right={attention.length > 0 && !locked && !other && <button type="button" style={{ ...btn(true), padding: '6px 12px', fontSize: 12 }} onClick={fixIssues}>Update now</button>}>
      {attention.length === 0 ? (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, color: '#15803D' }}>
          <span style={{ width: 48, height: 48, borderRadius: 14, background: '#DCF5E5', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Svg d={CHECK} size={26} /></span>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Every detail is filled in.</span>
        </div>
      ) : (
        <>
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
            {attention.map(a => (
              <div key={a.key} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', borderTop: '1px solid #F1F4F8' }}>
                <span style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, background: a.red ? '#E57373' : '#F2AC18' }} />
                <span style={{ fontSize: 12.5, fontWeight: 600, color: a.red ? '#B91C1C' : P.navy }}>{a.text}</span>
              </div>
            ))}
          </div>
          {locked && !other && <p style={{ margin: '8px 0 0', fontSize: 11.5, color: '#64748B' }}>Your profile is locked. Ask an admin to update these.</p>}
        </>
      )}
    </Card>
  )

  // ── Salary account, on the teal card ──────────────────────────────────────
  const iban = val('iban_no').replace(/\s/g, '')
  const copyIban = () => navigator.clipboard.writeText(iban)
    .then(() => setToast({ message: 'IBAN copied.', type: 'success' }))
    .catch(() => setToast({ message: 'Could not copy the IBAN.', type: 'error' }))
  const bankLine = (label: string, value: string) => (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
      <span style={{ width: 84, flexShrink: 0, fontSize: 10.5, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', opacity: 0.75 }}>{label}</span>
      <span style={{ fontFamily: OUTFIT, fontSize: 13.5, fontWeight: 600, letterSpacing: '0.05em', wordBreak: 'break-all' }}>{value || 'Not added'}</span>
    </div>
  )
  const bankCard = BANK_KEYS.some(shows) && (
    <section style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', borderRadius: 16, padding: 18, color: '#fff', background: `linear-gradient(135deg, ${P.teal} 0%, #0E5F6E 60%, ${P.navy} 100%)`, boxShadow: '0 8px 22px rgba(30,132,150,0.28)', position: 'relative', overflow: 'hidden' }}>
      <span aria-hidden style={{ position: 'absolute', right: -30, top: -30, width: 130, height: 130, borderRadius: '50%', background: 'rgba(255,255,255,0.08)' }} />
      <span aria-hidden style={{ position: 'absolute', right: 40, bottom: -50, width: 100, height: 100, borderRadius: '50%', background: 'rgba(255,255,255,0.06)' }} />
      <p style={{ margin: 0, fontSize: 11.5, fontWeight: 700, opacity: 0.8 }}>Salary account</p>
      <p style={{ margin: '4px 0 2px', fontSize: 22, fontWeight: 900, position: 'relative' }}>{val('bank') || 'Bank not added'}</p>
      {shows('account_title') && <p style={{ margin: 0, fontSize: 12.5, opacity: 0.85 }}>{val('account_title') || 'Account title not added'}</p>}
      <div style={{ display: 'grid', gap: 6, margin: '12px 0 14px', position: 'relative', alignSelf: 'stretch' }}>
        {shows('bank_account_no') && bankLine(labelOf('bank_account_no', 'Account No'), val('bank_account_no'))}
        {shows('iban_no') && bankLine('IBAN', iban.replace(/(.{4})/g, '$1 ').trim())}
      </div>
      {iban
        ? <button type="button" style={heroBtn} onClick={copyIban}><Svg d={COPY} size={15} />Copy IBAN</button>
        : !locked && !other && <button type="button" style={heroBtn} onClick={openEdit}><Svg d={PENCIL} size={15} />Add bank details</button>}
    </section>
  )

  // ── Monthly salary ────────────────────────────────────────────────────────
  // Hidden while HR has not set it: the Monthly salary figure card already says "Not set"
  const salaryCard = salaryTotal > 0 && (
    <Card title="Monthly salary" sub="Set by HR" icon={ICONS.cash} style={{ marginTop: 16 }}>
      {(
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '14px 28px' }}>
          <div style={{ flexShrink: 0 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: '#8A97AB', letterSpacing: '0.04em', textTransform: 'uppercase' }}>Total per month</div>
            <div style={{ marginTop: 4, fontFamily: OUTFIT, fontSize: 30, fontWeight: 700, color: P.navy, letterSpacing: '-0.02em', lineHeight: 1 }}>
              <span style={{ fontSize: 15, fontWeight: 600, color: GOLD, marginRight: 6 }}>PKR</span>{salaryTotal.toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
          </div>
          <div style={{ flex: '1 1 320px', minWidth: 0 }}>
            <div className="mv-grow" style={{ display: 'flex', height: 10, borderRadius: 99, overflow: 'hidden', marginBottom: 12, background: '#EEF2F6' }}>
              {salary.filter(s => s.value > 0).map(s => <div key={s.key} title={`${s.label}: ${pkr(s.value)}`} style={{ width: `${(s.value / salaryTotal) * 100}%`, background: s.color }} />)}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: `repeat(${compact ? 2 : salary.length}, minmax(0, 1fr))`, gap: '10px 14px' }}>
              {salary.map(s => (
                <div key={s.key} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0 }}>
                  <span style={{ width: 9, height: 9, borderRadius: 3, background: s.color, marginTop: 4, flexShrink: 0 }} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 11.5, color: '#8A97AB', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.label}</div>
                    <div style={{ fontSize: 13.5, fontWeight: 600, color: s.value ? P.navy : '#A3ADBB' }}>{s.value ? pkr(s.value) : 'None'}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </Card>
  )

  // ── Security ──────────────────────────────────────────────────────────────
  const securityCard = (
    <Card title="Security" sub="Change your password" icon={ICONS.lock}
      right={
        <button type="submit" form="mv-password" disabled={pwLoading} style={{ ...btn(true), padding: '6px 12px', fontSize: 12, opacity: pwLoading ? 0.65 : 1 }}>
          <Svg d={ICONS.lock} size={13} /> {pwLoading ? 'Updating...' : 'Update password'}
        </button>
      }>
      <form id="mv-password" onSubmit={changePassword} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
          <Field label="Current">
            <input ref={pwRef} type="password" value={pw.currentPassword} onChange={e => setPw(p => ({ ...p, currentPassword: e.target.value }))} placeholder="Current" required className={inputCls} />
          </Field>
          <Field label="New">
            <input type="password" value={pw.newPassword} onChange={e => setPw(p => ({ ...p, newPassword: e.target.value }))} placeholder="Min 8 chars" minLength={8} required className={inputCls} />
          </Field>
          <Field label="Confirm">
            <input type="password" value={pw.newPasswordConfirmation} onChange={e => setPw(p => ({ ...p, newPasswordConfirmation: e.target.value }))} placeholder="Repeat it" required className={inputCls} />
          </Field>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ display: 'flex', gap: 4, flex: 1 }}>
            {[1, 2, 3, 4].map(i => <span key={i} style={{ flex: 1, height: 5, borderRadius: 99, background: pwScore >= i ? ['#EF4444', '#F59E0B', '#22C55E', P.teal][pwScore - 1] : '#E5EAF0', transition: 'background .2s' }} />)}
          </div>
          <span style={{ fontSize: 11.5, fontWeight: 600, color: '#8A97AB', width: 60, textAlign: 'right', whiteSpace: 'nowrap' }}>{pwScore ? ['', 'Weak', 'Fair', 'Good', 'Strong'][pwScore] : 'Strength'}</span>
        </div>
        {pwError && <p style={{ margin: 0, fontSize: 12, color: '#EF4444' }}>{pwError}</p>}
      </form>
      {!other && <TwoStepRow />}
    </Card>
  )

  // ── Edit (the same popup as My Team's Edit User; what only HR may change is locked) ──
  const closeEdit = () => { setEditing(false); if (profile) load(profile); setErrors({}) }
  const editSalaryTotal = SALARY_KEYS.reduce((t, k) => t + (parseFloat(form[k]) || 0), 0)
  const displayAfter = byKey.father_name ? 'father_name' : 'last_name'
  const displayNameInput = <DisplayNameInput key="display_name" value={form.display_name ?? ''} onChange={v => onField('display_name', v)} error={err('display_name')} />
  const editSections = sections.map(s => ({ ...s, list: s.list.filter(f => !ACCOUNT_KEYS.has(f.fieldKey)) })).filter(s => s.list.length)
  const editModal = editing && profile && (
    <Modal title="Edit Profile" onClose={closeEdit}>
      <div style={{ padding: '20px 28px', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <SectionCard title="Account">
          <div className="grid grid-cols-3 gap-4 mb-4">
            <div><label style={labelStyle}>Role</label><LockedValue value={roleName(profile.role)} /></div>
            <div>
              <label style={labelStyle}>{profile.agentType ? 'Agent Type' : profile.managerType ? 'Manager Type' : 'Type'}</label>
              <LockedValue value={profile.agentType ?? profile.managerType ?? 'Not applicable'} />
            </div>
            <div><label style={labelStyle}>{byKey.department?.label ?? 'Department'}</label><LockedValue value={form.department ?? ''} /></div>
          </div>
          <div className="grid grid-cols-3 gap-4">
            <div><label style={labelStyle}>User Code</label><div style={readOnlyStyle}>{profile.userCode}</div></div>
            {byKey.email
              ? <DynamicField plain field={byKey.email} value={fieldValue('email')} onChange={onField} error={err('email')} />
              : <div />}
            <div>
              <label style={labelStyle}>Password</label>
              <div style={{ ...iStyle, background: '#F8FAFC', color: P.textMuted }}>Change it under Security</div>
            </div>
          </div>
        </SectionCard>

        {editSections.map((s, i) => {
          const isSalary = SALARY_KEYS.some(k => s.list.some(f => f.fieldKey === k))
          return (
            <SectionCard key={s.name} title={s.name} tone={i + 1}>
              <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(6, 1fr)' }}>
                {s.list.flatMap(f => {
                  const el = <DynamicField key={f.fieldKey} field={f} value={fieldValue(f.fieldKey)} onChange={onField} error={err(f.fieldKey)} locked={READONLY_KEYS.has(f.fieldKey)} />
                  return f.fieldKey === displayAfter ? [el, displayNameInput] : [el]
                })}
                {s.list === editSections[0]?.list && !s.list.some(f => f.fieldKey === displayAfter) && displayNameInput}
              </div>
              {isSalary && editSalaryTotal > 0 && (
                <div className="flex items-center justify-between pt-3 mt-3 border-t border-gray-200">
                  <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Total Package</span>
                  <span className="text-sm font-bold" style={{ color: '#AA7F56' }}>PKR {editSalaryTotal.toLocaleString('en-PK')}</span>
                </div>
              )}
            </SectionCard>
          )
        })}
        <p style={{ margin: 0, fontSize: 12, color: P.textMuted }}>Fields with a lock (role, department, joining date and salary) are managed by HR.</p>
      </div>

      <div style={{ padding: '16px 28px', borderTop: `1px solid ${P.border}`, display: 'flex', justifyContent: 'flex-end', gap: 10, background: '#fff', borderRadius: '0 0 18px 18px' }}>
        <button type="button" onClick={closeEdit}
          style={{ padding: '9px 20px', borderRadius: 8, border: `1px solid ${P.border}`, background: '#fff', color: P.textMuted, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
          Cancel
        </button>
        <button type="button" onClick={save} disabled={loading}
          style={{ padding: '9px 24px', borderRadius: 8, border: 0, background: `linear-gradient(135deg, ${P.teal} 0%, #0E5F6E 100%)`, color: '#fff', fontSize: 13, fontWeight: 700, cursor: loading ? 'not-allowed' : 'pointer', opacity: loading ? 0.7 : 1, fontFamily: '"Aptos", sans-serif', letterSpacing: '0.04em' }}>
          {loading ? 'Saving...' : 'Save Changes'}
        </button>
      </div>
    </Modal>
  )

  return (
    <>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
      {editModal}
      {showForm && (
        <Modal title="Profile Form" width={1000} onClose={() => setShowForm(false)}>
          <div style={{ padding: '20px 28px' }}>
            <FormManagementTab formType="user" formLabel="Profile Form" setToast={setToast} saveButton={({ onClick, saving }) => (
              <button type="button" onClick={onClick} disabled={saving} style={{ ...btn(true), opacity: saving ? 0.65 : 1, cursor: saving ? 'not-allowed' : 'pointer' }}>
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            )} />
          </div>
        </Modal>
      )}
      <style>{`
        @keyframes mvGrow { from { transform: scaleX(0) } to { transform: scaleX(1) } }
        .mv-grow { transform-origin: left; animation: mvGrow .9s cubic-bezier(.2,.8,.2,1) both }
        @media (prefers-reduced-motion: reduce) { .mv-grow { animation: none } }
      `}</style>
      {/* 16px / 24px padding: the banner photo cancels it to sit in the page's top-right corner */}
      <div style={{ height: other ? '100%' : compact ? 'auto' : '100vh', overflowY: 'auto', padding: '16px 24px 20px', fontFamily: FONT, background: P.bgMain }}>
        {banner}
        {kpis}
        {/* The left column sets the height. contain: size keeps the right column out of that sum, so it
            stretches to the same height and Needs attention fills (or scrolls in) what the teal card leaves */}
        <div style={{ display: 'grid', gridTemplateColumns: compact ? '1fr' : 'minmax(0, 1.55fr) minmax(0, 1fr)', gap: 16, marginTop: 18, alignItems: 'stretch' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
            {personalCard}
            {!other && securityCard}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0, contain: compact ? undefined : 'size' }}>
            {bankCard}
            {attentionCard}
          </div>
        </div>
        {salaryCard}
        {!other && <div id="my-payslips"><MyPayslips Card={Card} /></div>}
      </div>
    </>
  )
}
