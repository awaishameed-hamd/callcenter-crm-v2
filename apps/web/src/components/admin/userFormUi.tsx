'use client'

// The create/edit user popup's look, shared by My Team (create and edit any user) and Profile
// (each person editing their own details): the window, section cards as in Settings' forms, labels and the
// field boxes drawn from the Profile Form (Profile page, admin). Fields only HR may change show locked.

import { useState } from 'react'
import {
  DEPARTMENTS, properCase, normalizePhone, PHONE_RE, CNIC_RE, normalizeExperience, EXPERIENCE_RE, normalizeIban, isValidIban,
  isValidEmailFormat, PROFILE_RULE_MESSAGES as MSG,
} from '@crm/shared'
import DateInput from '@/components/ui/DateInput'
import { MoneyInput } from '@/components/ui/MoneyInput'
import StyledSelect from '@/components/ui/StyledSelect'
import BankFields from '@/components/ui/BankFields'
import { DialogHead, DialogShell, dialogBtn } from '@/components/ui/DeleteConfirm'
import { P } from '@/lib/palette'
import { fmtDay } from '@/lib/format'
import type { FormField } from '@/types'

export const COL_SPAN: Record<string, number> = { full: 6, two_thirds: 4, half: 3, third: 2 }
// Create/edit user modal styles, copied from argroup's UserProfileModal
export const inputCls  = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-800 placeholder-gray-400 outline-none transition focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 disabled:bg-gray-50 disabled:text-gray-500 disabled:cursor-not-allowed'
export const iStyle: React.CSSProperties = {
  width: '100%', padding: '9px 12px', borderRadius: 8, border: '1px solid #D1D5DB', fontSize: 13, outline: 'none',
  color: P.textHeading, fontFamily: '"Aptos", sans-serif', boxSizing: 'border-box',
}
export const readOnlyStyle: React.CSSProperties = { ...iStyle, background: '#F8FAFC', color: P.teal, fontWeight: 700, letterSpacing: '0.06em' }
export const labelStyle: React.CSSProperties = {
  display: 'block', fontSize: 12, fontWeight: 700, color: P.navy, marginBottom: 4,
}
export const roleName = (r: string) => (r === 'SUPPORT' ? 'Support Staff' : r === 'IT' ? 'IT Team' : r.charAt(0) + r.slice(1).toLowerCase())

export function formatCNIC(raw: string) {
  const d = raw.replace(/\D/g, '').slice(0, 13)
  if (d.length <= 5) return d
  if (d.length <= 12) return `${d.slice(0, 5)}-${d.slice(5)}`
  return `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}`
}
export function Field({ label, required, error, children }: { label: string; required?: boolean; error?: string; children: React.ReactNode }) {
  return (
    <div>
      <label style={labelStyle}>{label}{required && <span style={{ color: '#D62828' }}> *</span>}</label>
      {children}
      {error && <p className="mt-1 text-xs text-red-500">{error}</p>}
    </div>
  )
}

/** A white card with a teal heading, as the Profile Form in Settings */
export function SectionCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section style={{ background: '#fff', borderRadius: 10, border: `1px solid ${P.border}` }}>
      <h3 style={{ margin: 0, padding: '7px 16px', borderBottom: `1px solid ${P.border}`, font: 'var(--title-side)', fontSize: 14, textTransform: 'uppercase', color: P.teal }}>{title}</h3>
      <div style={{ padding: '12px 16px 14px' }}>{children}</div>
    </section>
  )
}

export function Modal({ eyebrow, title, sub = '', onClose, children, width = 780 }: { eyebrow: string; title: string; sub?: string; onClose: () => void; children: React.ReactNode; width?: number }) {
  return (
    <DialogShell width={width}>
      <DialogHead color={P.teal} eyebrow={eyebrow} title={title} sub={sub} onClose={onClose} />
      <div style={{ overflowY: 'auto', overscrollBehavior: 'contain', background: '#F8FAFC' }}>{children}</div>
    </DialogShell>
  )
}

/** Cancel and Save, always in sight at the bottom of a Modal. Without `onSave` the button submits its form. */
export function ModalFoot({ label, busy, onCancel, onSave }: { label: string; busy: boolean; onCancel: () => void; onSave?: () => void }) {
  return (
    <div style={{ position: 'sticky', bottom: 0, zIndex: 1, display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '10px 20px', borderTop: `1px solid ${P.border}`, background: '#fff' }}>
      <button type="button" onClick={onCancel} style={dialogBtn('#fff', P.navy, P.border)}>Cancel</button>
      <button type={onSave ? 'button' : 'submit'} onClick={onSave} disabled={busy} style={{ ...dialogBtn(`linear-gradient(135deg, ${P.teal} 0%, #0E5F6E 100%)`), opacity: busy ? 0.7 : 1, cursor: busy ? 'not-allowed' : 'pointer' }}>{busy ? 'Saving...' : label}</button>
    </div>
  )
}

/** Name fields are corrected to "Awais Ali" case when the person leaves the box. */
const NAME_KEYS = new Set(['first_name', 'mid_name', 'last_name', 'father_name', 'account_title'])

/** The same rules the server applies, shown under the box once the person has left it. */
function ruleError(key: string, v: string): string | undefined {
  if (!v) return undefined
  if (key === 'phone') return PHONE_RE.test(normalizePhone(v)) ? undefined : MSG.phone
  if (key === 'cnic') return CNIC_RE.test(v) ? undefined : MSG.cnic
  if (key === 'experience') return EXPERIENCE_RE.test(normalizeExperience(v)) ? undefined : MSG.experience
  if (key === 'iban_no') return isValidIban(v) ? undefined : MSG.iban
  if (key === 'email') return isValidEmailFormat(v) ? undefined : MSG.email
  return undefined
}

/** Digits and one decimal point, for years of experience */
const decimalOnly = (v: string) => v.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1').slice(0, 5)

/** The one-word Display Name box: spaces and dashes are not accepted, case is corrected on leaving. */
export function DisplayNameInput({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: string }) {
  return (
    <div style={{ gridColumn: 'span 2' }}>
      <label style={labelStyle}>Display Name<span style={{ color: '#D62828' }}> *</span></label>
      <input style={iStyle} value={value} placeholder="One name, e.g. Awais"
        onChange={e => onChange(e.target.value.replace(/[\s-]/g, ''))} onBlur={() => onChange(properCase(value))} />
      {error
        ? <p style={{ margin: '4px 0 0', fontSize: 12, color: '#EF4444' }}>{error}</p>
        : <p style={{ margin: '4px 0 0', fontSize: 11.5, color: P.teal }}>One name only, no spaces</p>}
    </div>
  )
}

export function DynamicField({ field, value, onChange, error, plain, locked }: { field: FormField; value: string; onChange: (k: string, v: string) => void; error?: string; plain?: boolean; locked?: boolean }) {
  const [touched, setTouched] = useState(false)
  if (locked) return (
    <div style={plain ? undefined : { gridColumn: `span ${COL_SPAN[field.colSpan] ?? 2}` }}>
      <Field label={field.label}><LockedValue value={lockedText(field, value)} /></Field>
    </div>
  )
  const key = field.fieldKey
  const shownError = error ?? (touched ? ruleError(key, value) : undefined)
  const err = shownError ? 'border-red-400' : ''
  const handle = (e: React.ChangeEvent<any>) => onChange(key, e.target.value)
  const blur = () => setTouched(true)
  const hint = (t: string) => <p style={{ margin: '4px 0 0', fontSize: 11.5, color: P.teal }}>{t}</p>
  // Bank: chosen from HR's list (its Bank Code is only in the server's banking export)
  if (field.fieldKey === 'bank') return (
    <div style={plain ? undefined : { gridColumn: `span ${COL_SPAN[field.colSpan] ?? 2}`, minWidth: 0 }}>
      <BankFields value={value} onChange={v => onChange('bank', v)} label={field.label} required={field.isRequired} error={error}
        Field={p => <Field label={p.label} required={p.required} error={p.error}>{p.children}</Field>} />
    </div>
  )
  let input: React.ReactNode
  if (field.fieldKey === 'cnic') {
    input = (
      <>
        <input type="text" inputMode="numeric" value={value} onChange={e => onChange(key, formatCNIC(e.target.value))} onBlur={blur} placeholder={field.placeholder ?? '00000-0000000-0'} maxLength={15} className={`${inputCls} ${err}`} />
        {!shownError && hint('Format: XXXXX-XXXXXXX-X')}
      </>
    )
  } else if (key === 'phone') {
    input = (
      <>
        <input type="tel" inputMode="numeric" maxLength={11} value={value} placeholder="03001234567" className={`${inputCls} ${err}`}
          onChange={e => onChange(key, e.target.value.replace(/\D/g, '').slice(0, 11))} onBlur={() => { blur(); if (value) onChange(key, normalizePhone(value)) }} />
        {!shownError && hint('11 digits, numbers only')}
      </>
    )
  } else if (key === 'experience') {
    input = (
      <div className="relative">
        <input type="text" inputMode="decimal" value={value} placeholder="e.g. 1.5" className={`${inputCls} pr-14 ${err}`}
          onChange={e => onChange(key, decimalOnly(e.target.value))} onBlur={() => { blur(); if (value) onChange(key, normalizeExperience(value)) }} />
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 text-xs font-semibold select-none">years</span>
      </div>
    )
  } else if (key === 'iban_no') {
    input = (
      <>
        <input type="text" maxLength={24} value={value} placeholder="PK36SCBL0000001123456702" className={`${inputCls} ${err}`} style={{ letterSpacing: '0.04em' }}
          onChange={e => onChange(key, normalizeIban(e.target.value).slice(0, 24))} onBlur={blur} />
        {!shownError && hint('24 characters starting with PK')}
      </>
    )
  } else if (field.fieldType === 'select') {
    const opts = field.options ?? (field.fieldKey === 'department' ? DEPARTMENTS : [])
    input = (
      <StyledSelect value={value} onChange={v => onChange(field.fieldKey, v)} placeholder={`Select ${field.label}`}
        borderColor={error ? '#f87171' : undefined} options={opts.map(o => ({ value: o, label: o }))} />
    )
  } else if (field.fieldType === 'date') {
    input = <DateInput value={value} onChange={handle} className={`${inputCls} ${err}`} />
  } else if (field.fieldType === 'textarea') {
    input = <textarea value={value} onChange={handle} rows={field.textareaRows || 2} placeholder={field.placeholder ?? ''} className={`${inputCls} resize-none ${err}`} />
  } else if (field.fieldType === 'amount_pkr' || field.fieldType === 'amount_usd') {
    input = (
      <div className="relative">
        {/* No Rs sign on rupee amounts (user, 2026-12-18) */}
        {field.fieldType === 'amount_usd' && <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm font-semibold select-none">$</span>}
        <MoneyInput whole={field.fieldType === 'amount_pkr'} value={value} onChange={v => onChange(key, v)} placeholder={field.fieldType === 'amount_pkr' ? '0' : field.placeholder ?? '0.00'} className={`${inputCls} ${field.fieldType === 'amount_usd' ? 'pl-7' : ''} ${err}`} />
      </div>
    )
  } else if (field.fieldType === 'number') {
    input = <input type="number" value={value} onChange={handle} placeholder={field.placeholder ?? ''} className={`${inputCls} ${err}`} />
  } else {
    const isEmail = key === 'email'
    input = <input type={isEmail ? 'email' : 'text'} value={value} onChange={handle} placeholder={field.placeholder ?? ''} className={`${inputCls} ${err}`}
      onBlur={() => { blur(); if (NAME_KEYS.has(key) && value) onChange(key, properCase(value)); if (isEmail && value) onChange(key, value.trim().toLowerCase()) }} />
  }
  return (
    <div style={plain ? undefined : { gridColumn: `span ${COL_SPAN[field.colSpan] ?? 2}` }}>
      <Field label={field.label} required={field.isRequired} error={shownError}>{input}</Field>
    </div>
  )
}

/** Salaries are whole rupees everywhere: PKR 45,000, never .00 (user, 2026-12-25). */
export const pkr = (v?: string | number | null) => `PKR ${Math.round(Number(v || 0)).toLocaleString('en-PK')}`

/** How a locked value reads: dates in words, salary in rupees. */
function lockedText(field: FormField, value: string) {
  if (!value) return ''
  if (field.fieldType === 'date') return fmtDay(value.slice(0, 10))
  if (field.fieldType === 'amount_pkr') return Number(value) ? pkr(value) : ''
  return value
}

/** A value the person can see but not change (set by HR), with a small lock. */
export function LockedValue({ value, title = 'Managed by HR' }: { value: string; title?: string }) {
  return (
    <div title={title} style={{ ...iStyle, background: '#F1F5F9', color: value ? '#475569' : '#94A3B8', display: 'flex', alignItems: 'center', gap: 8, minHeight: 40, cursor: 'not-allowed' }}>
      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{value || 'Not set'}</span>
      <svg width={13} height={13} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="#94A3B8" style={{ flexShrink: 0 }}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z" />
      </svg>
    </div>
  )
}
