'use client'

import { useEffect, useState } from 'react'
import { apiDelete, apiGet, apiPost, apiPut, errMsg } from '@/lib/api'
import { P } from '@/lib/palette'
import StyledSelect from '@/components/ui/StyledSelect'
import type { InboxOptions, InboxRule } from './inboxShared'

// Rules, like QuickBooks bank rules: when an item matches, the rule chooses its accounts (before memory
// and the AI). "Add by itself" makes it a Draft straight away; drafts still need Post.

const F = "'Aptos', sans-serif"
const input: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: 8, border: `1px solid ${P.border}`, fontSize: 13, fontFamily: F, color: P.navy, outline: 'none' }
const label: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: '#64748B', marginBottom: 4 }
const btn = (bg: string, fg = '#fff', border = 'none'): React.CSSProperties => ({ padding: '7px 14px', borderRadius: 8, border, background: bg, color: fg, fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: F })

export type RuleDraft = Partial<InboxRule>
const EMPTY: RuleDraft = { name: '', priority: 100, isActive: true, direction: null, payeeContains: '', textContains: '', minAmount: null, maxAmount: null, accountId: null, paymentAccountId: null, partyId: null, memo: '', autoAdd: false }

export default function InboxRules({ options, start, onClose, notify }: {
  options: InboxOptions
  /** Open straight on a new rule filled in (from a "Make this a rule?" suggestion) */
  start?: RuleDraft | null
  onClose: () => void
  notify: (m: string, type?: 'success' | 'error') => void
}) {
  const [rules, setRules] = useState<InboxRule[] | null>(null)
  const [edit, setEdit] = useState<RuleDraft | null>(start ? { ...EMPTY, ...start } : null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { apiGet<InboxRule[]>('/inbox/rules').then(setRules).catch(() => notify('Could not load rules.', 'error')) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const acc = new Map(options.accounts.map(a => [a.id, a.accountName]))
  const party = new Map(options.parties.map(p => [p.id, p.name]))
  const set = (k: keyof InboxRule, v: unknown) => setEdit(e => ({ ...e!, [k]: v }))

  async function save() {
    if (!edit) return
    setBusy(true)
    try {
      const body = { ...edit, minAmount: edit.minAmount === null || (edit.minAmount as any) === '' ? null : Number(edit.minAmount), maxAmount: edit.maxAmount === null || (edit.maxAmount as any) === '' ? null : Number(edit.maxAmount) }
      setRules(edit.id ? await apiPut<InboxRule[]>(`/inbox/rules/${edit.id}`, body) : await apiPost<InboxRule[]>('/inbox/rules', body))
      setEdit(null); notify('Rule saved. It applies to new items from now on.')
    } catch (e) { notify(errMsg(e), 'error') } finally { setBusy(false) }
  }
  async function remove(r: InboxRule) {
    if (!confirm(`Delete the rule "${r.name}"?`)) return
    try { setRules(await apiDelete<InboxRule[]>(`/inbox/rules/${r.id}`)); notify('Rule deleted.') } catch (e) { notify(errMsg(e), 'error') }
  }

  const when = (r: InboxRule) => [
    r.direction ? (r.direction === 'payment' ? 'payments' : 'receipts') : null,
    r.payeeContains ? `payee has "${r.payeeContains}"` : null,
    r.textContains ? `description has "${r.textContains}"` : null,
    r.minAmount !== null ? `from ${r.minAmount.toLocaleString()}` : null,
    r.maxAmount !== null ? `up to ${r.maxAmount.toLocaleString()}` : null,
  ].filter(Boolean).join(', ')
  const then = (r: InboxRule) => [
    r.accountId ? acc.get(r.accountId) : null,
    r.paymentAccountId ? `via ${acc.get(r.paymentAccountId)}` : null,
    r.partyId ? `party ${party.get(r.partyId)}` : null,
    r.autoAdd ? 'adds by itself' : null,
  ].filter(Boolean).join(', ')

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, fontFamily: F }}>
      <div onClick={onClose} style={{ position: 'absolute', inset: 0, background: 'rgba(6,19,33,0.45)' }} />
      <div style={{ position: 'relative', width: 'min(900px, 100%)', maxHeight: '92vh', overflow: 'auto', background: '#fff', borderRadius: 16, boxShadow: '0 12px 40px rgba(0,0,0,0.2)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 20px', borderBottom: `1px solid ${P.border}`, position: 'sticky', top: 0, background: '#fff', zIndex: 1 }}>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: P.navy, flex: 1 }}>Rules</h2>
          {!edit && <button onClick={() => setEdit({ ...EMPTY })} style={btn(P.teal)}>+ New rule</button>}
          <button onClick={onClose} style={btn('#fff', '#475569', `1px solid ${P.border}`)}>Close</button>
        </div>

        <div style={{ padding: 20 }}>
          {edit ? (
            <div>
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 12, marginBottom: 14 }}>
                <div><span style={label}>Rule name</span><input value={edit.name ?? ''} onChange={e => set('name', e.target.value)} placeholder="e.g. Awais salary" style={input} /></div>
                <div><span style={label}>Priority (lower first)</span><input type="number" min={1} value={edit.priority ?? 100} onChange={e => set('priority', Number(e.target.value))} style={input} /></div>
              </div>
              <div style={{ border: `1px solid ${P.border}`, borderRadius: 12, padding: 14, marginBottom: 12 }}>
                <div style={{ fontSize: 13, fontWeight: 800, color: P.navy, marginBottom: 10 }}>When (every condition you fill in must match)</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <div><span style={label}>Type</span><StyledSelect value={edit.direction ?? ''} onChange={v => set('direction', v || null)} options={[{ value: '', label: 'Payments and receipts' }, { value: 'payment', label: 'Payments only' }, { value: 'receipt', label: 'Receipts only' }]} /></div>
                  <div><span style={label}>Payee contains</span><input value={edit.payeeContains ?? ''} onChange={e => set('payeeContains', e.target.value)} placeholder="e.g. Awais" style={input} /></div>
                  <div><span style={label}>Description contains</span><input value={edit.textContains ?? ''} onChange={e => set('textContains', e.target.value)} placeholder="e.g. PTCL" style={input} /></div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <div><span style={label}>Amount from</span><input type="number" min={0} value={edit.minAmount ?? ''} onChange={e => set('minAmount', e.target.value === '' ? null : e.target.value)} style={input} /></div>
                    <div><span style={label}>Amount to</span><input type="number" min={0} value={edit.maxAmount ?? ''} onChange={e => set('maxAmount', e.target.value === '' ? null : e.target.value)} style={input} /></div>
                  </div>
                </div>
              </div>
              <div style={{ border: `1px solid ${P.border}`, borderRadius: 12, padding: 14, marginBottom: 12 }}>
                <div style={{ fontSize: 13, fontWeight: 800, color: P.navy, marginBottom: 10 }}>Then</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <div><span style={label}>Account</span><StyledSelect value={edit.accountId ?? ''} onChange={v => set('accountId', v || null)} placeholder="Choose account" options={[{ value: '', label: 'Leave as suggested' }, ...options.accounts.map(a => ({ value: a.id, label: `${a.accountName} (${a.accountCode})` }))]} /></div>
                  <div><span style={label}>Paid from or into</span><StyledSelect value={edit.paymentAccountId ?? ''} onChange={v => set('paymentAccountId', v || null)} placeholder="Leave as suggested" options={[{ value: '', label: 'Leave as suggested' }, ...options.accounts.map(a => ({ value: a.id, label: `${a.accountName} (${a.accountCode})` }))]} /></div>
                  <div><span style={label}>Party</span><StyledSelect value={edit.partyId ?? ''} onChange={v => set('partyId', v || null)} placeholder="Leave as suggested" options={[{ value: '', label: 'Leave as suggested' }, ...options.parties.map(p => ({ value: p.id, label: p.name }))]} /></div>
                  <div><span style={label}>Memo</span><input value={edit.memo ?? ''} onChange={e => set('memo', e.target.value)} placeholder="Optional" style={input} /></div>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontSize: 13, color: '#334155', cursor: 'pointer' }}>
                  <input type="checkbox" checked={!!edit.autoAdd} onChange={e => set('autoAdd', e.target.checked)} style={{ accentColor: P.teal }} />
                  Add it as a Draft by itself (needs the account and the paid from or into account; you still Post it)
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, fontSize: 13, color: '#334155', cursor: 'pointer' }}>
                  <input type="checkbox" checked={edit.isActive !== false} onChange={e => set('isActive', e.target.checked)} style={{ accentColor: P.teal }} />
                  Rule is on
                </label>
              </div>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button onClick={() => setEdit(null)} style={btn('#fff', '#475569', `1px solid ${P.border}`)}>Cancel</button>
                <button disabled={busy} onClick={save} style={btn(P.teal)}>{busy ? 'Saving…' : 'Save rule'}</button>
              </div>
            </div>
          ) : !rules ? <div style={{ color: P.textMuted, fontSize: 13 }}>Loading…</div> : rules.length === 0 ? (
            <div style={{ fontSize: 13, color: '#475569', lineHeight: 1.7 }}>
              No rules yet. A rule decides the account for matching items, for example: payee contains <b>Awais</b>, then <b>Salaries &amp; Wages</b>.
              When you put the same payee under the same account three times, the Inbox offers to make a rule for you.
            </div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr style={{ background: '#F2AC18' }}>{['Rule', 'When', 'Then', 'On', ''].map(x => <th key={x} style={{ padding: '7px 10px', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', textAlign: 'center' }}>{x}</th>)}</tr></thead>
              <tbody>
                {rules.map(r => (
                  <tr key={r.id} style={{ borderTop: `1px solid ${P.border}`, opacity: r.isActive ? 1 : 0.5 }}>
                    <td style={{ padding: '8px 10px', fontSize: 13, fontWeight: 700, color: P.navy }}>{r.name}</td>
                    <td style={{ padding: '8px 10px', fontSize: 12.5, color: '#334155' }}>{when(r)}</td>
                    <td style={{ padding: '8px 10px', fontSize: 12.5, color: '#334155' }}>{then(r)}</td>
                    <td style={{ padding: '8px 10px', fontSize: 12, textAlign: 'center' }}>{r.isActive ? 'Yes' : 'No'}</td>
                    <td style={{ padding: '8px 10px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button onClick={() => setEdit(r)} style={{ ...btn('#fff', P.teal, `1px solid ${P.border}`), padding: '3px 10px', fontSize: 12 }}>Edit</button>{' '}
                      <button onClick={() => remove(r)} style={{ ...btn('#fff', '#DC2626', `1px solid ${P.border}`), padding: '3px 10px', fontSize: 12 }}>Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  )
}
