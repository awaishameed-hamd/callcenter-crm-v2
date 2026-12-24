// @ts-nocheck
'use client'

// Who a payee is for withholding tax: company or not, on the Active Taxpayers List or not, exempt or not.
// Used by the vendor form and by the payee pop-up on a payment.

import StyledSelect from '@/components/ui/StyledSelect'
import { inputStyle, labelStyle } from '@/components/invoices/invoiceShared'
import { PROVINCES } from './fbrShared'

const ENTITY = { company: 'Company', individual: 'Individual', aop: 'AOP or partnership' }
/** "Company, active": what sets a payee's rate. */
export const payeeStatus = (p) => (!p ? '' : !p.entityType && typeof p.onAtl !== 'boolean' ? 'Set payee status' : [
  p.entityType ? ENTITY[p.entityType] : 'Kind not set', p.onAtl === null || p.onAtl === undefined ? 'filer status not set' : p.onAtl ? 'active' : 'not active', p.exemptNo && 'exempt',
].filter(Boolean).join(', '))

const YES_NO = [{ value: '', label: 'Not set' }, { value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]
const yn = (v) => (v === true ? 'yes' : v === false ? 'no' : '')
const back = (v) => (v === 'yes' ? true : v === 'no' ? false : null)
export const payeeForm = (p) => ({
  entityType: p?.entityType ?? '', onAtl: yn(p?.onAtl), salesTaxActive: yn(p?.salesTaxActive), salesTaxNo: p?.salesTaxNo ?? '', cnic: p?.cnic ?? '', city: p?.city ?? '',
  exemptNo: p?.exemptNo ?? '', exemptFrom: String(p?.exemptFrom ?? '').slice(0, 10), exemptUntil: String(p?.exemptUntil ?? '').slice(0, 10),
  province: p?.province ?? '', fbrRegistered: yn(p?.fbrRegistered),
})
/** Only what changed is sent, so the day the filer status was checked stays when nothing was checked. */
export const payeeBody = (f, p) => {
  const was = payeeForm(p)
  return Object.fromEntries(Object.keys(was).filter(k => f[k] !== was[k]).map(k => [k, ['onAtl', 'salesTaxActive', 'fbrRegistered'].includes(k) ? back(f[k]) : f[k] || null]))
}

/** What FBR's digital invoice needs to know about a customer; the name, NTN and address are on the form already. */
export function BuyerFields({ f, set, cnic = true }) {
  return (
    <>
      <div><label style={labelStyle}>Registered for sales tax</label><StyledSelect value={f.fbrRegistered} onChange={v => set({ fbrRegistered: v })} options={YES_NO} /></div>
      <div><label style={labelStyle}>Province</label><StyledSelect value={f.province} onChange={v => set({ province: v })} options={[{ value: '', label: 'Not set' }, ...PROVINCES]} /></div>
      {cnic && <div><label style={labelStyle}>CNIC, if there is no NTN</label><input value={f.cnic} onChange={e => set({ cnic: e.target.value })} placeholder="00000-0000000-0" style={inputStyle} /></div>}
    </>
  )
}

/** `full`: the vendor form, with what FBR's statement asks for too. */
export function PayeeFields({ f, set, full = false }) {
  const input = (k, label, o = {}) => <div><label style={labelStyle}>{label}</label><input value={f[k]} onChange={e => set({ [k]: e.target.value })} style={inputStyle} {...o} /></div>
  return (
    <>
      <div><label style={labelStyle}>Kind of payee</label><StyledSelect value={f.entityType} onChange={v => set({ entityType: v })} options={[{ value: '', label: 'Not set' }, ...Object.entries(ENTITY).map(([value, label]) => ({ value, label }))]} /></div>
      <div><label style={labelStyle}>On the Active Taxpayers List</label><StyledSelect value={f.onAtl} onChange={v => set({ onAtl: v })} options={YES_NO} /></div>
      <div><label style={labelStyle}>Active for sales tax</label><StyledSelect value={f.salesTaxActive} onChange={v => set({ salesTaxActive: v })} options={YES_NO} /></div>
      {full && input('salesTaxNo', 'Sales tax number')}
      {full && input('cnic', 'CNIC', { placeholder: '00000-0000000-0' })}
      {full && input('city', 'City')}
      {input('exemptNo', 'Exemption certificate')}
      {input('exemptFrom', 'Certificate from', { type: 'date' })}
      {input('exemptUntil', 'Certificate until', { type: 'date' })}
    </>
  )
}
