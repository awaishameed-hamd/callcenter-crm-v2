// @ts-nocheck
'use client'

// Payroll Settings, Auto Rules (user, 2026-12-22): bonuses and deductions worked out from each agent's sales,
// added to their column on the sheet. Management gets manual entries only.

import { useEffect, useState } from 'react'
import StyledSelect from '@/components/ui/StyledSelect'
import MultiSelect from '@/components/ui/MultiSelect'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { DeleteConfirm } from '@/components/ui/DeleteConfirm'
import { get, post, put, del, errText } from '@/components/accounting/arShared'
import { NAVY, amount, EARN, DEDUCT, ICON, Btn, Chip, Field, inputCss, MiniTable, td, Toggle } from './payrollShared'

const AGENT_TYPES = ['Verifier', 'Fronter', 'Closer', 'Self Closer']
const MEASURES = [
  { value: 'target_pct', label: 'Percent of target reached' },
  { value: 'sales', label: 'Sales counted' },
  { value: 'over_target', label: 'Sales over target' },
  { value: 'short_target', label: 'Sales short of target' },
]
const PERS = [
  { value: 'fixed', label: 'A fixed amount each period' },
  { value: 'per_sale', label: 'An amount for each sale' },
  { value: 'basic_rate', label: 'Basic salary ÷ target, for each sale' },
]
const PERIODS = [
  { value: 'month', label: 'Monthly' }, { value: 'day', label: 'Daily' },
  { value: '5', label: 'Every 5 days' }, { value: '7', label: 'Weekly (7 days)' }, { value: '15', label: 'Every 15 days' }, { value: 'days', label: 'Custom days' },
]
const periodText = (r) => r.period === 'month' ? 'Monthly' : r.period === 'day' ? 'Daily' : r.days === 7 ? 'Weekly' : `Every ${r.days} days`
const n = (v) => Number(v).toLocaleString('en-US')
function condition(r) {
  const unit = r.measure === 'target_pct' ? '%' : ''
  const range = r.min != null && r.max != null ? `${n(r.min)}${unit} to below ${n(r.max)}${unit}` : r.max != null ? `below ${n(r.max)}${unit}` : `${n(r.min ?? (r.measure === 'over_target' || r.measure === 'short_target' ? 1 : 0))}${unit} or more`
  return r.measure === 'target_pct' ? `Target reached ${range}`
    : r.measure === 'sales' ? `${range} sales`
    : r.measure === 'over_target' ? `${range} over target` : `${range} short of target`
}
const payText = (r) => r.per === 'basic_rate' ? 'Basic ÷ target per sale' : r.per === 'per_sale' ? `${amount(r.amount)} per sale` : amount(r.amount)

export function AutoRules({ items, flash, onChanged }) {
  const [rules, setRules] = useState(null)
  const [edit, setEdit] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const load = () => get('/payroll/rules').then(setRules).catch(e => flash(errText(e), false))
  useEffect(() => { load() }, []) // eslint-disable-line
  const columns = items.filter(i => (i.kind === 'earning' || i.kind === 'deduction') && !i.builtin)
  const colOf = (id) => columns.find(c => c.id === id)
  const changed = () => { load(); onChanged() }

  async function toggle(r, isActive) {
    try { await put(`/payroll/rules/${r.id}`, { ...r, isActive }); flash(isActive ? `${r.name} is on.` : `${r.name} is off.`); changed() }
    catch (e) { flash(errText(e), false) }
  }

  if (!rules) return <p style={{ margin: 0, fontSize: 13, color: '#94A3B8' }}>Loading the rules…</p>
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div style={{ flex: 1, fontSize: 12, color: '#64748B' }}>
          For agents only; management is entered by hand. Counted: sales the manager passed that the director has not rejected since, by the day submitted.
          Against a target, a CPA sale counts at the CPL rate. A period counts once it is over. A month already sent keeps what it was sent with.
        </div>
        <Btn kind="teal" icon={ICON.plus} onClick={() => setEdit({})}>Add rule</Btn>
      </div>
      {edit && <RuleForm rule={edit} columns={columns} flash={flash} onCancel={() => setEdit(null)} onSaved={() => { setEdit(null); changed() }} />}
      <MiniTable heads={['#', 'Rule', 'For', 'Period', 'When', 'Amount', 'Column', 'On', '']}>
        {rules.length === 0 && <tr><td colSpan={9} style={td({ textAlign: 'center', color: '#94A3B8', padding: 24 })}>No rules yet.</td></tr>}
        {rules.map((r, i) => {
          const col = colOf(r.itemId)
          return (
            <tr key={r.id} style={{ background: i % 2 ? '#FAFCFC' : '#fff', color: r.isActive ? undefined : '#94A3B8' }}>
              <td style={td({ textAlign: 'center', color: '#94A3B8', width: 44 })}>{i + 1}</td>
              <td style={td({ fontWeight: 800, color: r.isActive ? NAVY : '#94A3B8' })}>{r.name}</td>
              <td style={td()}>{r.agentTypes.length ? r.agentTypes.join(', ') : 'All agents'}</td>
              <td style={td()}>{periodText(r)}</td>
              <td style={td()}>{condition(r)}</td>
              <td style={td({ textAlign: 'right', fontWeight: 700 })}>{payText(r)}</td>
              <td style={td()}>{col ? <Chip tone={col.kind === 'earning' ? EARN : DEDUCT}>{col.name}</Chip> : 'Column off'}</td>
              <td style={td({ textAlign: 'center' })}><Toggle checked={r.isActive} onChange={v => toggle(r, v)} /></td>
              <td style={td({ textAlign: 'right', whiteSpace: 'nowrap' })}>
                <span style={{ display: 'inline-flex', gap: 6 }}>
                  <Btn style={{ padding: '4px 11px' }} onClick={() => setEdit(r)}>Edit</Btn>
                  <Btn kind="red" style={{ padding: '4px 11px' }} onClick={() => setDeleting(r)}>Delete</Btn>
                </span>
              </td>
            </tr>
          )
        })}
      </MiniTable>
      {deleting && (
        <DeleteConfirm eyebrow="AUTO RULES" title={`Delete ${deleting.name}`} name={deleting.name} confirmLabel="Delete" onClose={() => setDeleting(null)}
          onConfirm={async () => { await del(`/payroll/rules/${deleting.id}`); setDeleting(null); flash('Deleted.'); changed() }}>
          Delete the rule <strong style={{ color: NAVY }}>{deleting.name}</strong>? Months already sent keep what it added; draft months lose it.
        </DeleteConfirm>
      )}
    </div>
  )
}

function RuleForm({ rule, columns, flash, onCancel, onSaved }) {
  const [f, setF] = useState({
    name: rule.name ?? '', itemId: rule.itemId ?? '', agentTypes: rule.agentTypes ?? ['Verifier', 'Fronter'],
    period: rule.period === 'days' ? ([5, 7, 15].includes(rule.days) ? String(rule.days) : 'days') : rule.period ?? 'month', days: rule.days ? String(rule.days) : '',
    measure: rule.measure ?? 'target_pct', min: rule.min != null ? String(rule.min) : '', max: rule.max != null ? String(rule.max) : '',
    per: rule.per ?? 'fixed', amount: rule.amount != null ? String(rule.amount) : '', isActive: rule.isActive ?? false,
  })
  const [saving, setSaving] = useState(false)
  const set = (k) => (v) => setF(x => ({ ...x, [k]: v }))
  const pers = PERS.filter(p => p.value !== 'basic_rate' || f.measure === 'short_target' || f.measure === 'over_target')
  const unit = f.measure === 'target_pct' ? '%' : 'sales'

  async function save() {
    const preset = ['5', '7', '15'].includes(f.period)
    const body = {
      name: f.name.trim(), itemId: f.itemId, agentTypes: f.agentTypes,
      period: preset || f.period === 'days' ? 'days' : f.period, days: preset ? Number(f.period) : f.period === 'days' ? Number(f.days) : null,
      measure: f.measure, min: f.min === '' ? null : Number(f.min), max: f.max === '' ? null : Number(f.max),
      per: pers.some(p => p.value === f.per) ? f.per : 'fixed', amount: f.per === 'basic_rate' ? null : Number(f.amount), isActive: f.isActive,
    }
    setSaving(true)
    try {
      if (rule.id) await put(`/payroll/rules/${rule.id}`, body); else await post('/payroll/rules', body)
      flash(`${body.name} saved.`); onSaved()
    } catch (e) { flash(errText(e), false) } finally { setSaving(false) }
  }

  return (
    <div style={{ background: '#fff', border: '1px solid #E6EAF0', borderRadius: 14, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ fontSize: 14, fontWeight: 800, color: NAVY }}>{rule.id ? `Edit ${rule.name}` : 'New rule'}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
        <Field label="Rule name"><input value={f.name} onChange={e => set('name')(e.target.value)} placeholder="For example: Target hit" style={inputCss} maxLength={80} autoFocus /></Field>
        <Field label="Adds to column"><StyledSelect value={f.itemId} onChange={set('itemId')} placeholder="Pick a column" options={columns.map(c => ({ value: c.id, label: `${c.name}, ${c.kind === 'earning' ? 'bonus' : 'deduction'}` }))} /></Field>
        <Field label="For"><MultiSelect value={f.agentTypes} onChange={set('agentTypes')} allLabel="All agents" options={AGENT_TYPES.map(t => ({ value: t, label: t }))} /></Field>
        <Field label="Period"><StyledSelect value={f.period} onChange={set('period')} options={PERIODS} /></Field>
        {f.period === 'days' && <Field label="Days in each period"><input type="number" min="2" max="31" value={f.days} onChange={e => set('days')(e.target.value)} style={inputCss} /></Field>}
        <Field label="Counted as"><StyledSelect value={f.measure} onChange={set('measure')} options={MEASURES} /></Field>
        <Field label={`From (${unit})`} hint="Reached at this number."><input type="number" min="0" value={f.min} onChange={e => set('min')(e.target.value)} placeholder={f.measure === 'target_pct' ? '100' : '1'} style={inputCss} /></Field>
        <Field label={`Below (${unit}, optional)`} hint="Not reached at this number; for bands like 80% to 100%."><input type="number" min="0" value={f.max} onChange={e => set('max')(e.target.value)} placeholder="No upper end" style={inputCss} /></Field>
        <Field label="Amount is"><StyledSelect value={pers.some(p => p.value === f.per) ? f.per : 'fixed'} onChange={set('per')} options={pers} /></Field>
        {f.per !== 'basic_rate' && <Field label="Amount (PKR)"><MoneyInput whole value={f.amount} onChange={set('amount')} placeholder="0" style={inputCss} /></Field>}
        <Field label="On"><div style={{ height: 36, display: 'flex', alignItems: 'center' }}><Toggle checked={f.isActive} onChange={set('isActive')} /></div></Field>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <Btn onClick={onCancel} disabled={saving}>Cancel</Btn>
        <Btn kind="teal" icon={ICON.check} onClick={save} disabled={saving || !f.name.trim() || !f.itemId || (f.per !== 'basic_rate' && !(Number(f.amount) > 0))}>{saving ? 'Saving…' : 'Save rule'}</Btn>
      </div>
    </div>
  )
}
