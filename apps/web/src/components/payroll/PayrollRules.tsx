// @ts-nocheck
'use client'

// Payroll Settings, Auto Rules (user, 2026-12-22): bonuses and deductions worked out from each agent's sales,
// added to their column on the sheet. Management gets manual entries only.

import { useEffect, useState } from 'react'
import DataTable from '@/components/ui/DataTable'
import StyledSelect from '@/components/ui/StyledSelect'
import MultiSelect from '@/components/ui/MultiSelect'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { DeleteConfirm } from '@/components/ui/DeleteConfirm'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'
import { Pop, PopField, PopCheck, popInput, popNote } from '@/components/ui/Ribbon'
import { get, post, put, del, errText } from '@/components/accounting/arShared'
import { NAVY, amount, EARN, DEDUCT, Chip, under, num, RowToggle, SetHead } from './payrollShared'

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
const columnsOf = (items) => items.filter(i => (i.kind === 'earning' || i.kind === 'deduction') && !i.builtin)

/** `tick` moves on when a rule is saved in its popup */
export function AutoRules({ items, tick, open, flash, onChanged }) {
  const [rules, setRules] = useState(null), [deleting, setDeleting] = useState(null), menu = useRowMenu()
  const load = () => get('/payroll/rules').then(setRules).catch(e => { setRules([]); flash(errText(e), false) })
  useEffect(() => { load() }, [tick]) // eslint-disable-line
  const cols = columnsOf(items)
  async function toggle(r, isActive) {
    try { await put(`/payroll/rules/${r.id}`, { ...r, isActive }); flash(isActive ? `${r.name} is on.` : `${r.name} is off.`); load(); onChanged() }
    catch (e) { flash(errText(e), false) }
  }
  return (
    <>
      <SetHead title="Auto Rules" />
      <DataTable id="payroll-auto-rules" rows={rules ?? []} loading={!rules} rowKey={r => r.id} minWidth={1120} emptyText="No rules yet. Add one from the bar above."
        onRowClick={r => open('rule', r)} onRowContextMenu={(e, r) => menu.open(e, r)} rowStyle={r => ({ cursor: 'pointer', ...(r.isActive ? {} : { opacity: 0.55 }) })}
        columns={[
          num,
          { key: 'name', label: 'Rule', width: 190, render: r => <b style={{ color: NAVY }}>{r.name}</b> },
          { key: 'for', label: 'For', width: 150, render: r => (r.agentTypes.length ? r.agentTypes.join(', ') : 'All agents') },
          { key: 'period', label: 'Period', width: 110, align: 'center', render: periodText },
          { key: 'when', label: 'When', width: 240, render: condition },
          { key: 'amount', label: 'Amount', width: 160, align: 'right', render: r => <b>{payText(r)}</b> },
          { key: 'column', label: 'Column', width: 170, align: 'center', render: r => { const col = cols.find(c => c.id === r.itemId); return col ? <Chip tone={col.kind === 'earning' ? EARN : DEDUCT}>{col.name}</Chip> : 'Column off' } },
          { key: 'on', label: 'On', width: 80, align: 'center', resizable: false, render: r => <RowToggle checked={r.isActive} onChange={v => toggle(r, v)} /> },
        ]} />
      <p style={under}>For agents only; management is entered by hand. Counted: sales the manager passed that the director has not rejected since, by the day submitted. Against a target, a CPA sale counts at the CPL rate. A period counts once it is over. Months already sent keep what they were sent with.</p>
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[
        { label: 'Edit', onClick: () => open('rule', menu.menu.row) },
        { label: 'Delete', tone: 'danger', onClick: () => setDeleting(menu.menu.row) },
      ]} />}
      {deleting && (
        <DeleteConfirm eyebrow="AUTO RULES" title="Delete Rule" name={deleting.name} confirmLabel="Delete" onClose={() => setDeleting(null)}
          onConfirm={async () => { await del(`/payroll/rules/${deleting.id}`); setDeleting(null); flash('Deleted.'); load(); onChanged() }}>
          Delete the rule <strong style={{ color: NAVY }}>{deleting.name}</strong>? Months already sent keep what it added; draft months lose it.
        </DeleteConfirm>
      )}
    </>
  )
}

export function RulePop({ rule, items, onClose, onSaved }) {
  const [f, setF] = useState({
    name: rule.name ?? '', itemId: rule.itemId ?? '', agentTypes: rule.agentTypes ?? ['Verifier', 'Fronter'],
    period: rule.period === 'days' ? ([5, 7, 15].includes(rule.days) ? String(rule.days) : 'days') : rule.period ?? 'month', days: rule.days ? String(rule.days) : '',
    measure: rule.measure ?? 'target_pct', min: rule.min != null ? String(rule.min) : '', max: rule.max != null ? String(rule.max) : '',
    per: rule.per ?? 'fixed', amount: rule.amount != null ? String(rule.amount) : '', isActive: rule.isActive ?? false,
  })
  const set = (k) => (v) => setF(x => ({ ...x, [k]: v })), keep = (k) => (v) => v && set(k)(v)
  const pers = PERS.filter(p => p.value !== 'basic_rate' || f.measure === 'short_target' || f.measure === 'over_target')
  const per = pers.some(p => p.value === f.per) ? f.per : 'fixed'
  const unit = f.measure === 'target_pct' ? '%' : 'sales'
  async function save() {
    const preset = ['5', '7', '15'].includes(f.period)
    const body = {
      name: f.name.trim(), itemId: f.itemId, agentTypes: f.agentTypes,
      period: preset || f.period === 'days' ? 'days' : f.period, days: preset ? Number(f.period) : f.period === 'days' ? Number(f.days) : null,
      measure: f.measure, min: f.min === '' ? null : Number(f.min), max: f.max === '' ? null : Number(f.max),
      per, amount: per === 'basic_rate' ? null : Number(f.amount), isActive: f.isActive,
    }
    rule.id ? await put(`/payroll/rules/${rule.id}`, body) : await post('/payroll/rules', body)
    onSaved()
  }
  const box = (k, ph) => <input inputMode="decimal" value={f[k]} placeholder={ph} onChange={e => set(k)(e.target.value.replace(/[^\d.]/g, ''))} style={{ ...popInput, textAlign: 'right' }} />
  return (
    <Pop title={rule.id ? `Edit ${rule.name}` : 'New Auto Rule'} width={460} onClose={onClose} onSave={save} disabled={!f.name.trim() || !f.itemId || (per !== 'basic_rate' && !(Number(f.amount) > 0))}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 10px' }}>
        <PopField label="Rule name"><input value={f.name} autoFocus maxLength={80} onChange={e => set('name')(e.target.value)} placeholder="For example Target hit" style={popInput} /></PopField>
        <PopField label="Adds to column"><StyledSelect compact value={f.itemId} onChange={keep('itemId')} placeholder="Pick a column" options={columnsOf(items).map(c => ({ value: c.id, label: `${c.name}, ${c.kind === 'earning' ? 'bonus' : 'deduction'}` }))} /></PopField>
        <PopField label="For"><MultiSelect compact value={f.agentTypes} onChange={set('agentTypes')} allLabel="All agents" options={AGENT_TYPES.map(t => ({ value: t, label: t }))} /></PopField>
        <PopField label="Period"><StyledSelect compact value={f.period} onChange={keep('period')} options={PERIODS} /></PopField>
        {f.period === 'days' && <PopField label="Days in each period" span={2}>{box('days', '2 to 31')}</PopField>}
        <PopField label="Counted as" span={2}><StyledSelect compact value={f.measure} onChange={keep('measure')} options={MEASURES} /></PopField>
        <PopField label={`From (${unit})`}>{box('min', f.measure === 'target_pct' ? '100' : '1')}</PopField>
        <PopField label={`To below (${unit})`}>{box('max', 'No upper end')}</PopField>
        <PopField label="Amount is"><StyledSelect compact value={per} onChange={keep('per')} options={pers} /></PopField>
        {per !== 'basic_rate' && <PopField label="Amount (PKR)"><MoneyInput whole value={f.amount} onChange={set('amount')} placeholder="0" style={{ ...popInput, textAlign: 'right' }} /></PopField>}
      </div>
      <PopCheck on={f.isActive} onChange={set('isActive')}>Switched on</PopCheck>
      <p style={popNote}>Reached at the From number, not at the To number: 80 to below 100, then 100 and over.</p>
    </Pop>
  )
}
