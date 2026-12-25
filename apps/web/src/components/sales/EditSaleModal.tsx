'use client'

// Edit and delete a sale from the Sales Report (managers and above). Same fields and look as
// editing on the Approvals page; the approval status itself is not changed here.

import { useEffect, useState } from 'react'
import { CustomerStatus } from '@crm/shared'
import { useCancelReasons } from '@/lib/crmOptions'
import DateInput from '@/components/ui/DateInput'
import StyledSelect from '@/components/ui/StyledSelect'
import { useVerticals } from '@/lib/verticals'
import { apiDelete, apiGet, apiPut, errMsg } from '@/lib/api'
import { P } from '@/lib/palette'
import type { Customer } from '@/types'
import { inputCls, ICONS, Field, SectionCard, INFO_GRID, RecordingLinkInput } from './saleUi'
import { DialogShell as Shell, DialogHead, dialogBtn as btn, DeleteConfirm } from '@/components/ui/DeleteConfirm'

type Form = Record<string, string>
// Statuses that are already a rejection; any other sale saved with a reason becomes Rejected by Manager
const REJECTED: string[] = [CustomerStatus.DISAPPROVED, CustomerStatus.FINAL_DISAPPROVED, CustomerStatus.AGENT_REJECTED]
type DidOption = { id: string; didCode: string; saleType: string | null }

const toForm = (c: Customer): Form => ({
  firstName: c.firstName ?? '', midName: c.midName ?? '', lastName: c.lastName ?? '',
  dateOfBirth: c.dateOfBirth?.slice(0, 10) ?? '', phone: c.phone ?? '',
  address: c.address ?? '', city: c.city ?? '', state: c.state ?? '', postalCode: c.postalCode ?? '',
  verticalType: c.verticalType ?? '', verticalOther: c.verticalOther ?? '', clientId: c.clientId ?? '',
  didComments: c.didComments ?? '', transferredFrom: c.transferredFrom ?? '', reason: c.reason ?? '',
  qaComments: c.qaComments ?? '', recordingLink: c.recordingLink ?? '',
})

const fullName = (c: Customer) => [c.firstName, c.midName, c.lastName].filter(Boolean).join(' ')

const TEAL_BTN = `linear-gradient(135deg, ${P.teal} 0%, #0E5F6E 100%)`

export function EditSaleModal({ customer, onClose, onSaved }: { customer: Customer; onClose: () => void; onSaved: (c: Customer) => void }) {
  const { verticals } = useVerticals()
  const [form, setForm] = useState<Form>(() => toForm(customer)), reasons = useCancelReasons()
  const [dids, setDids] = useState<DidOption[]>([])
  const [didsLoading, setDidsLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const isOther = (name?: string) => !!verticals.find(v => v.name === name)?.isOther
  useEffect(() => {
    const campaign = form.verticalType && !isOther(form.verticalType) ? form.verticalType : ''
    if (!campaign) { setDids([]); return }
    setDidsLoading(true)
    apiGet<DidOption[]>('/clients/dropdown', { campaign }).then(setDids).catch(() => setDids([])).finally(() => setDidsLoading(false))
  }, [form.verticalType, verticals]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (name: string, value: string) => setForm(p => (name === 'verticalType' ? { ...p, verticalType: value, clientId: '' } : { ...p, [name]: value }))
  const onChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(e.target.name, e.target.value)
  const inp = (name: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => <input name={name} value={form[name] ?? ''} onChange={onChange} className={inputCls} {...extra} />

  async function save() {
    if (!form.firstName.trim() || !form.lastName.trim()) { setError('First and last name are required.'); return }
    setSaving(true); setError('')
    try {
      const payload = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v === '' ? null : v]))
      const { customer: saved } = await apiPut<{ customer: Customer }>(`/customers/${customer.id}`, payload)
      onSaved(saved)
    } catch (e) { setError(errMsg(e, 'Could not save the changes.')) }
    finally { setSaving(false) }
  }

  // The current DID stays selectable even if it has since been turned off
  const didOptions = [
    ...(customer.client && customer.clientId && !dids.some(d => d.id === customer.clientId) && form.verticalType === customer.verticalType
      ? [{ value: customer.clientId, label: customer.client.didCode ?? 'Current DID' }] : []),
    ...dids.map(d => ({ value: d.id, label: `${d.didCode}${d.saleType ? ` (${d.saleType})` : ''}` })),
  ]

  return (
    <Shell width={980}>
      <DialogHead color={P.teal} eyebrow="SALES REPORT" title="Edit Sale" sub={fullName(customer)} onClose={onClose} />
      <div style={{ padding: '14px 18px', overflowY: 'auto', flex: 1, background: P.bgMain }}>
        {error && <div style={{ marginBottom: 12, padding: '9px 12px', borderRadius: 8, background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C', fontSize: 12.5, fontWeight: 600 }}>{error}</div>}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <SectionCard title="Personal Information" icon={ICONS.person} done={0} total={0} complete={false}>
            <div style={INFO_GRID}>
              <Field label="First Name" required>{inp('firstName', { placeholder: 'First name' })}</Field>
              <Field label="Middle Name">{inp('midName', { placeholder: 'Middle name' })}</Field>
              <Field label="Last Name" required>{inp('lastName', { placeholder: 'Last name' })}</Field>
              <Field label="Date of Birth"><DateInput name="dateOfBirth" value={form.dateOfBirth} onChange={onChange} className={inputCls} /></Field>
              <div style={{ gridColumn: 'span 2' }}><Field label="Phone">{inp('phone', { type: 'tel', placeholder: 'Phone' })}</Field></div>
            </div>
          </SectionCard>
          <SectionCard title="Address" icon={ICONS.address} done={0} total={0} complete={false}>
            <div style={INFO_GRID}>
              <Field label="City">{inp('city', { placeholder: 'City' })}</Field>
              <Field label="State">{inp('state', { placeholder: 'State' })}</Field>
              <Field label="ZIP">{inp('postalCode', { placeholder: 'ZIP' })}</Field>
              <div style={{ gridColumn: '1 / -1' }}><Field label="Street Address">{inp('address', { placeholder: 'Street address' })}</Field></div>
            </div>
          </SectionCard>
          <SectionCard title="Sale Details" icon={ICONS.tag} done={0} total={0} complete={false}>
            <div style={INFO_GRID}>
              <div style={{ gridColumn: 'span 2' }}>
                <Field label="Vertical Type">
                  <StyledSelect value={form.verticalType} onChange={v => set('verticalType', v)} placeholder="Select"
                    options={verticals.filter(v => v.isActive || v.name === customer.verticalType).map(v => ({ value: v.name, label: v.name }))} />
                </Field>
              </div>
              {isOther(form.verticalType) && <Field label="Specify Other">{inp('verticalOther', { placeholder: 'Specify' })}</Field>}
              {form.verticalType && !isOther(form.verticalType) && (
                <Field label="DID">
                  <StyledSelect value={form.clientId} onChange={v => set('clientId', v)} loading={didsLoading} placeholder="Select DID" options={didOptions} />
                </Field>
              )}
            </div>
          </SectionCard>
          <SectionCard title="Additional Information" icon={ICONS.notes} done={0} total={0} complete={false}>
            <div style={INFO_GRID}>
              <Field label="Transferred From">{inp('transferredFrom', { placeholder: 'Transferred from' })}</Field>
              <div style={{ gridColumn: 'span 2' }}>
                <Field label="Reason of Cancellation">
                  <StyledSelect value={form.reason} onChange={v => set('reason', v)} placeholder="Select reason"
                    options={[{ value: '', label: 'No reason' }, ...reasons.map(r => ({ value: r, label: r })), ...(form.reason && !reasons.includes(form.reason) ? [{ value: form.reason, label: form.reason }] : [])]} />
                </Field>
                {form.reason && !REJECTED.includes(customer.status) && (
                  <p style={{ margin: '4px 0 0', fontSize: 11.5, fontWeight: 600, color: '#DC2626' }}>Saving with a reason marks this sale Rejected by Manager.</p>
                )}
              </div>
            </div>
          </SectionCard>
          <div style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <SectionCard title="Comments" icon={ICONS.notes} done={0} total={0} complete={false}>
              <textarea name="didComments" value={form.didComments} onChange={onChange} rows={4} placeholder="Comments" className={`${inputCls} resize-none`} />
            </SectionCard>
            <SectionCard title="QA Comments" icon={ICONS.notes} done={0} total={0} complete={false}>
              <textarea name="qaComments" value={form.qaComments} onChange={onChange} rows={2} placeholder="QA comments" className={`${inputCls} resize-none`} />
              <RecordingLinkInput value={form.recordingLink} onChange={onChange} />
            </SectionCard>
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 18px', borderTop: `1px solid ${P.border}`, background: '#FAFBFC' }}>
        <button type="button" onClick={onClose} style={btn('#fff', P.navy, P.border)}>Cancel</button>
        <button type="button" onClick={save} disabled={saving} style={{ ...btn(TEAL_BTN), opacity: saving ? 0.6 : 1 }}>{saving ? 'Saving' : 'Save Changes'}</button>
      </div>
    </Shell>
  )
}

export function DeleteSaleModal({ customer, onClose, onDeleted }: { customer: Customer; onClose: () => void; onDeleted: () => void }) {
  return (
    <DeleteConfirm eyebrow="SALES REPORT" title="Delete Sale" name={fullName(customer)} confirmLabel="Delete Sale" onClose={onClose}
      onConfirm={async () => { await apiDelete(`/customers/${customer.id}`); onDeleted() }}>
      Delete the sale of <strong style={{ color: P.navy }}>{fullName(customer)}</strong>{customer.phone ? <> ({customer.phone})</> : null}? It is removed from reports and the dashboard, and this cannot be undone.
    </DeleteConfirm>
  )
}
