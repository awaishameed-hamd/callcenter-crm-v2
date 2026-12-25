// @ts-nocheck
'use client'

// Shared pieces of the Customers and Vendors centres: API calls, money formats, status chips,
// the accounts lists the forms need, the panel frame and the customer/vendor form.

import { useEffect, useState } from 'react'
import api from '@/lib/api'
import StyledSelect from '@/components/ui/StyledSelect'
import { HEAD_BTN } from '@/components/ui/PageChrome'
import { NAVY, TEAL, F, fmtDate, inputStyle, labelStyle, btn } from '@/components/invoices/invoiceShared'
import { P } from '@/lib/palette'
import { goAccounting, fiscal } from '@/lib/accountingNav'
import { PayeeFields, BuyerFields, payeeForm, payeeBody } from './PayeeFields'

export { NAVY, TEAL, F, fmtDate, inputStyle, labelStyle, btn }

export const panelBtn: any = { ...HEAD_BTN, cursor: 'pointer', color: '#E2E8F0', background: 'rgba(255,255,255,0.15)', border: '1px solid rgba(255,255,255,0.3)', fontFamily: F }

export const get  = (url, params?) => api.get(url, { params }).then(r => r.data?.data ?? r.data)
export const post = (url, body?) => api.post(url, body).then(r => r.data?.data ?? r.data)
export const put  = (url, body?) => api.put(url, body).then(r => r.data?.data ?? r.data)
export const del  = (url) => api.delete(url).then(r => r.data?.data ?? r.data)
/** Saves through the WhatsApp Inbox when the form came from an item there, so the item is linked and its receipt attached. */
export const saveVia = (inbox, kind, url, body) => (inbox ? post(`/inbox/${inbox.id}/record`, { kind, body }) : post(url, body))
export const errText = (e, fallback = 'Something went wrong.') => {
  const m = e?.response?.data?.message
  return Array.isArray(m) ? m.join(' ') : m || fallback
}

export const money = (v, cur = 'PKR') => `${cur} ${Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
// Accounting format everywhere, 1,000.00 (user, 2026-12-18); the name stays for its callers
export const whole = (v) => `PKR ${Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
export const compact = (v) => Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(Number(v || 0))
export const r2 = (v) => Math.round(Number(v || 0) * 100) / 100
export const todayPk = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date())
export const plusDays = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + Number(n || 0)); return x.toISOString().slice(0, 10) }

export const CURRENCIES = ['PKR', 'USD', 'GBP', 'EUR'].map(c => ({ value: c, label: c }))
/** The currencies Accounting Settings allows, as dropdown options; the old four until the settings load */
export function useCurrencies() {
  const s = useAccSettings()
  return s?.currencies ? s.currencies.map(c => ({ value: c, label: c })) : CURRENCIES
}
export const termsLabel = (d) => (Number(d) === 0 ? 'Due on receipt' : `Net ${d}`)
const LISTS = { paymentMethods: ['Bank transfer', 'Cash', 'Cheque', 'Wire', 'Card', 'Online'], paymentTerms: [0, 7, 15, 30, 45, 60] }
/** A list of Accounting Settings as dropdown options: `now` is what the form has, kept on it when taken off the list since. */
export function useBookList(key, now = null) {
  const s = useAccSettings(), list = s?.[key] ?? LISTS[key] ?? []
  const has = now === null || now === '' || now === undefined || list.some(v => String(v) === String(now))
  return (has ? list : [...list, now]).map(v => ({ value: String(v), label: key === 'paymentTerms' ? termsLabel(v) : String(v) }))
}

export const TYPE_LABEL = { INV: 'Invoice', RP: 'Payment', BILL: 'Bill', BP: 'Bill payment', DEP: 'Deposit', JV: 'Journal', BRV: 'Bank receipt', CRV: 'Cash receipt', BPV: 'Bank payment', CPV: 'Cash payment', TRF: 'Transfer', CM: 'Credit note', VC: 'Debit note', WO: 'Write-off' }
const TYPE_TONE = { INV: ['#1E40AF', '#DBEAFE'], BILL: ['#92400E', '#FEF3C7'], RP: ['#166534', '#DCFCE7'], BP: ['#166534', '#DCFCE7'], DEP: ['#0E5F6E', '#E0F2F4'], CM: ['#6D28D9', '#EFE8FD'], VC: ['#6D28D9', '#EFE8FD'], WO: ['#B91C1C', '#FDECEC'] }
export const STATUS_TONE = {
  Open: ['#1E40AF', '#DBEAFE'], Overdue: ['#B91C1C', '#FEE2E2'], 'Partially paid': ['#92400E', '#FEF3C7'],
  Paid: ['#166534', '#DCFCE7'], Voided: ['#0E5F6E', '#E8F4F6'], Undeposited: ['#5B21B6', '#EDE9FE'],
  Deposited: ['#0E5F6E', '#E0F2F4'], Posted: ['#132E57', '#F1F5F9'],
  Credited: ['#6D28D9', '#EFE8FD'], Applied: ['#166534', '#DCFCE7'], 'Partially applied': ['#92400E', '#FEF3C7'], Unapplied: ['#6D28D9', '#EFE8FD'],
}

export function Chip({ children, tone = ['#132E57', '#F1F5F9'], title }) {
  return <span title={title} style={{ display: 'inline-flex', padding: '2px 9px', borderRadius: 9999, fontSize: 10.5, fontWeight: 800, color: tone[0], background: tone[1], whiteSpace: 'nowrap' }}>{children}</span>
}
export const TypeChip   = ({ type }) => <Chip tone={TYPE_TONE[type]}>{TYPE_LABEL[type] ?? type}</Chip>
export const StatusChip = ({ status, days }) => <Chip tone={STATUS_TONE[status]}>{status === 'Overdue' && days ? `Overdue ${days}d` : status}</Chip>

/** Posting accounts sorted into what each form offers. */
export function useAccounts() {
  const [all, setAll] = useState([])
  useEffect(() => { get('/accounting/accounts', { postingOnly: 'true', active: 'true' }).then(d => setAll(Array.isArray(d) ? d : d?.data ?? [])).catch(() => setAll([])) }, [])
  const opt = (a) => ({ value: a.id, code: a.accountCode, label: a.accountName })
  const isUf = (a) => a.level3 === 'Undeposited Funds'
  const isCash = (a) => a.accountType === 'asset' && /bank|cash/i.test(a.level3 ?? '') && !isUf(a)
  const control = (a) => ['Accounts Receivable', 'Accounts Payable', 'Undeposited Funds'].includes(a.level3)
  return {
    all,
    uf: all.find(isUf),
    // Invoice and bill lines offer every active account (user, 2026-12-14), less Receivable, Payable and Undeposited Funds, which the forms post themselves.
    // Shaped for Record Transaction's line grid, which the two forms use (user, 2026-12-17)
    lineAccounts: all.filter(a => !control(a)).map(a => ({ id: a.id, account_code: a.accountCode, account_name: a.accountName })),
    banks:   all.filter(isCash).map(opt),
    bankNames: all.filter(isCash).map(a => ({ value: a.id, label: a.accountName })),   // name alone: Pay Bills, Deposit (user, 2026-12-09)
    others:  all.filter(a => !control(a)).map(opt),
  }
}

/**
 * The company's accounting settings (Accounting Settings): reporting period, which dimensions entries use, the
 * investment property model. Read once per page load; Settings reloads it after a save.
 */
let settingsReq = null
export const loadAccSettings = (fresh = false) => (settingsReq = !fresh && settingsReq ? settingsReq : get('/accounting/settings').then(s => { fiscal.month = s.yearStart ?? 1; return s }).catch(() => { settingsReq = null; return null }))
export function useAccSettings(): any {
  const [s, setS] = useState(null)
  useEffect(() => { let on = true; loadAccSettings().then(v => on && setS(v)); return () => { on = false } }, [])
  return s
}

/** The rate saved for a currency on a date; blank when none is saved (the API answers 1). */
export async function savedRate(currency, date) {
  if (currency === 'PKR') return '1'
  try { const r = await get('/accounting/exchange-rates/for-date', { currency, date }); return r?.rate && r.rate !== 1 ? String(r.rate) : '' } catch { return '' }
}

/** Inline panel frame, like Billing's Receive Payment. Back shows when onClose is given; Home unless home={false} (pop-ups). */
export function Panel({ title, chip = null, right = null, onClose = null, home = true, children }) {
  return (
    <div style={{ background: '#fff', borderRadius: 12, border: `1px solid ${P.border}`, overflow: 'hidden', boxShadow: '0 2px 12px rgba(0,0,0,0.06)', fontFamily: F }}>
      <div style={{ background: P.teal, color: '#fff', padding: '10px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <h2 style={{ fontFamily: F, fontSize: 22, fontWeight: 800, color: '#F1F5F9', letterSpacing: '0.04em', margin: 0 }}>{title}</h2>
          {chip && <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 9999, background: 'rgba(255,255,255,0.18)', color: '#E2E8F0', fontWeight: 700 }}>{chip}</span>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
          {right}
          <div style={{ display: 'flex', gap: 8 }}>
            {onClose && <button onClick={onClose} style={panelBtn}>Back</button>}
            {home && (
              <button onClick={() => goAccounting('home')} title="Accounting home" style={{ ...panelBtn, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <svg width={13} height={13} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}><path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12l8.954-8.955a1.126 1.126 0 011.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75M8.25 21h8.25" /></svg>
                Home
              </button>
            )}
          </div>
        </div>
      </div>
      <div style={{ padding: 20 }}>{children}</div>
    </div>
  )
}

export function Field({ label, required, children, style }) {
  return <div style={style}><label style={labelStyle}>{label}{required && <span style={{ color: '#ef4444' }}> *</span>}</label>{children}</div>
}

export const cell: any = { padding: '8px 10px', fontSize: 12.5, fontFamily: F, borderBottom: `1px solid ${P.border}50` }
export const headCell: any = { ...cell, fontWeight: 900, fontSize: 9.5, letterSpacing: '0.06em', color: '#132E57', textTransform: 'uppercase', textAlign: 'center', background: '#F8FAFC' }
export const numIn: any = { ...inputStyle, padding: '5px 7px', textAlign: 'right', fontSize: 12, fontWeight: 700 }

/** The sums under a form, in line with the Amount boxes of its table: 11px in, or as far as a line grid says (LineItemsTable). */
export function Totals({ rows }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14, paddingRight: 'var(--amount-edge, 11px)' }}>
      <div style={{ width: 320 }}>
        {rows.filter(Boolean).map(([label, value, color, strong], i) => (
          <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 8px 5px 0', fontSize: 13, borderTop: strong ? `1px solid ${P.border}` : 'none' }}>
            <span style={{ color: strong ? NAVY : '#132E57', fontWeight: strong ? 700 : 400 }}>{label}</span>
            <span style={{ fontWeight: 700, color: color ?? NAVY }}>{value}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function Actions({ onClose, onSave, saving, disabled, label, color = TEAL, error }) {
  return (
    <>
      {error && <p style={{ fontSize: 12, color: '#ef4444', margin: '12px 0 0' }}>{error}</p>}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 18 }}>
        <button onClick={onClose} disabled={saving} style={{ ...btn('#fff', '#132E57'), border: `1px solid ${P.border}` }}>Cancel</button>
        <button onClick={onSave} disabled={saving || disabled} style={{ ...btn(color), opacity: saving || disabled ? 0.6 : 1 }}>{saving ? 'Saving…' : label}</button>
      </div>
    </>
  )
}

/** Add or edit a customer or vendor. Currency is fixed once it has transactions (the API says so). */
export function PartyModal({ side, party, name = '', onClose, onSaved }) {
  const isVendor = side === 'vendor'
  const currencies = useCurrencies()
  const [f, setF] = useState({
    name: party?.name ?? name, type: party?.type ?? (isVendor ? 'supplier' : 'customer'), email: party?.email ?? '', phone: party?.phone ?? '',
    currency: party?.currency ?? 'PKR', termsDays: String(party?.termsDays ?? 0), taxNumber: party?.taxNumber ?? '', address: party?.address ?? '',
  })
  // Withholding tax on what this vendor is paid (user, 2026-12-24)
  const terms = useBookList('paymentTerms', f.termsDays)
  const settings = useAccSettings(), taxed = !!settings?.taxEnabled && (isVendor || f.type === 'both'), atFbr = !!settings?.fbr?.on && (!isVendor || f.type === 'both')
  const [tax, setTax] = useState(() => payeeForm(party))
  const [saving, setSaving] = useState(false), [error, setError] = useState('')
  const set = (k) => (v) => setF(p => ({ ...p, [k]: v }))
  async function save() {
    if (!f.name.trim()) { setError('Name is required.'); return }
    setSaving(true); setError('')
    const body = { ...f, ...(taxed || atFbr ? payeeBody(tax, party) : {}), termsDays: Number(f.termsDays), email: f.email || undefined, isActive: party?.isActive ?? true }
    try { onSaved(party ? await put(`/accounting/parties/${party.id}`, body) : await post('/accounting/parties', body)) }
    catch (e) { setError(errText(e, 'Could not save.')) } finally { setSaving(false) }
  }
  const who = isVendor ? 'Vendor' : 'Customer'
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: 50, overflowY: 'auto' }}>
      <div style={{ width: '100%', maxWidth: taxed || atFbr ? 680 : 560, margin: '0 16px 32px' }}>
        <Panel title={party ? `Edit ${who}` : `New ${who}`} onClose={onClose} home={false}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            <Field label={`${who} name`} required style={{ gridColumn: 'span 2' }}><input value={f.name} onChange={e => set('name')(e.target.value)} style={inputStyle} autoFocus /></Field>
            <Field label="Email"><input type="email" value={f.email} onChange={e => set('email')(e.target.value)} style={inputStyle} /></Field>
            <Field label="Phone"><input value={f.phone} onChange={e => set('phone')(e.target.value)} style={inputStyle} /></Field>
            <Field label="Currency"><StyledSelect value={f.currency} onChange={set('currency')} options={currencies} /></Field>
            <Field label="Terms"><StyledSelect value={f.termsDays} onChange={set('termsDays')} options={terms} /></Field>
            <Field label="Tax / NTN number"><input value={f.taxNumber} onChange={e => set('taxNumber')(e.target.value)} style={inputStyle} /></Field>
            <Field label="Also a">
              <StyledSelect value={f.type} onChange={set('type')} options={[{ value: isVendor ? 'supplier' : 'customer', label: `${who} only` }, { value: 'both', label: 'Customer and vendor' }]} />
            </Field>
            <Field label="Address" style={{ gridColumn: 'span 2' }}><textarea rows={2} value={f.address} onChange={e => set('address')(e.target.value)} style={{ ...inputStyle, resize: 'none' }} /></Field>
          </div>
          {taxed && <>
            <p style={{ margin: '16px 0 10px', fontSize: 12, fontWeight: 900, color: NAVY, letterSpacing: '0.04em' }}>WITHHOLDING TAX</p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}><PayeeFields f={tax} set={x => setTax(o => ({ ...o, ...x }))} full /></div>
          </>}
          {atFbr && <>
            <p style={{ margin: '16px 0 10px', fontSize: 12, fontWeight: 900, color: NAVY, letterSpacing: '0.04em' }}>FBR DIGITAL INVOICING</p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}><BuyerFields f={tax} set={x => setTax(o => ({ ...o, ...x }))} cnic={!taxed} /></div>
          </>}
          <Actions onClose={onClose} onSave={save} saving={saving} label={party ? 'Save changes' : `Add ${who.toLowerCase()}`} error={error} />
        </Panel>
      </div>
    </div>
  )
}
