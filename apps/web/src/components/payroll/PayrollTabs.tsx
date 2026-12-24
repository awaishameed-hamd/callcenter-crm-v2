// @ts-nocheck
'use client'

// Payroll screens that record money, opened in place with a Back button: Fines & Bonuses (amounts that
// land in a month's salary) and Payments (pay everyone left or picked people, with the slip). Payments do
// not wait for the director's approval; each person is paid what is left of their net pay.

import { useCallback, useEffect, useMemo, useState } from 'react'
import StyledSelect from '@/components/ui/StyledSelect'
import { MoneyInput } from '@/components/ui/MoneyInput'
import AttachBox, { attachments } from '@/components/accounting/AttachBox'
import { FilterBar, FilterSearch, FilterCount, FilterButton, PILL_BOX, pillBtn } from '@/components/ui/PageChrome'
import { TransactionsTab } from '@/components/accounting/TransactionsTab'
import { DeleteConfirm } from '@/components/ui/DeleteConfirm'
import { fileHref } from '@/lib/storage'
import { Panel, get, post, put, del, errText } from '@/components/accounting/arShared'
import {
  F, NAVY, TEAL, P, monthLabel, amount, whole, shortDate, EARN, DEDUCT, ICON, Icon, monthOptions, yearOptions,
  Card, Btn, Chip, Field, inputCss, MiniTable, td, card,
} from './payrollShared'
import { useKept } from '@/lib/drill'
import { useAuth } from '@/contexts/AuthContext'

// ── Fines & Bonuses ──────────────────────────────────────────────────────────

/** The red delete popup for an entry. One booked with a voucher deletes it from Accounting too, with everyone on it. */
export function EntryDelete({ entry: e, onClose, onDone, base = '/payroll' }) {
  const others = e.sharedWith ?? 0
  return (
    <DeleteConfirm eyebrow="FINES & BONUSES" title={`Delete ${e.item.name}`} name={e.user.displayName} confirmLabel="Delete" onClose={onClose}
      onConfirm={async () => { await del(`${base}/entries/${e.id}`); onDone() }}>
      Delete <strong style={{ color: NAVY }}>{e.user.displayName}</strong>&apos;s {e.item.name} of PKR {amount(e.amount)} for {monthLabel(e.month)}?
      {e.voucher && <> It is deleted from Accounting too: voucher <strong style={{ color: '#B91C1C' }}>{e.voucher.voucherNumber}</strong> goes out of the books{others ? `, with the ${others} other ${others === 1 ? 'entry' : 'entries'} booked on it` : ''}.</>} This cannot be undone.
    </DeleteConfirm>
  )
}

// Three tabs (user, 2026-12-14): Advance (the Advance type only), Bonus (types added to salary), Fines (other types taken off)
const ADVANCE = 'payroll_item_advance'
// By the column's group (user, 2026-12-22): Arrears apart from bonuses, allowances on their own
const ENTRY_TABS = [
  { key: 'advance', label: 'Advance', heading: 'Book an advance', none: 'advances', of: i => i.id === ADVANCE, pick: ADVANCE },
  { key: 'bonus', label: 'Bonus', heading: 'Add a bonus', none: 'bonuses', of: i => i.kind === 'earning' && i.category === 'bonus', pick: 'payroll_item_bonus' },
  { key: 'arrears', label: 'Arrears', heading: 'Add arrears', none: 'arrears', of: i => i.kind === 'earning' && i.category === 'arrears', pick: 'payroll_item_arrears' },
  { key: 'allowance', label: 'Allowances', heading: 'Add to an allowance', none: 'allowance entries', of: i => i.kind === 'earning' && !['bonus', 'arrears'].includes(i.category), pick: '' },
  { key: 'fine', label: 'Fines & Docks', heading: 'Add a fine or dock', none: 'fines or docks', of: i => i.kind === 'deduction' && i.id !== ADVANCE, pick: 'payroll_item_fine' },
]
/** An entry that does not count yet, or was turned down. */
const WAIT = { pending: ['Waiting for approval', ['#B45309', '#FEF3C7']], posting: ['Waiting for Accounting', ['#1D4ED8', '#DBEAFE']], rejected: ['Turned down', ['#B91C1C', '#FEE2E2']] }

/** desk: a manager's Fines & Bonuses, without the sheet: { people, items, base, books, title } from /payroll/desk. */
export function EntriesView({ sheet, month, items, preset, flash, onBack, onChanged, desk = null }) {
  const base = desk?.base ?? '/payroll'
  const { user } = useAuth()
  const approver = user?.role === 'ADMIN' || user?.role === 'DIRECTOR'
  const active = desk ? desk.items : items.filter(i => i.isActive && i.kind !== 'info')
  const tabs = ENTRY_TABS.filter(t => active.some(t.of))
  const [tabKey, setTabKey] = useKept('entryTab', tabs[0]?.key ?? 'bonus')
  const tab = ENTRY_TABS.find(t => t.key === tabKey)
  const types = active.filter(tab.of)
  const firstType = (t) => (active.some(i => i.id === t.pick && t.of(i)) ? t.pick : active.filter(t.of).length === 1 ? active.find(t.of).id : '')
  const [form, setForm] = useState({ itemId: firstType(tab), userId: preset ?? '', amount: '', note: '', month })
  const switchTab = (k) => { const t = ENTRY_TABS.find(x => x.key === k); setTabKey(k); setForm(f => ({ ...f, itemId: firstType(t) })) }
  const [list, setList] = useState(null)
  const [saving, setSaving] = useState(false)
  const [paying, setPaying] = useState(null)   // an entry whose column has its own GL, being paid out in Accounting
  const [ctx, setCtx] = useState(null)           // right-click menu on a row: { x, y, e } (user, 2026-12-14)
  const [deleting, setDeleting] = useState(null)
  const [editingId, setEditingId] = useState(null)   // an entry loaded into the form
  const [editVoucher, setEditVoucher] = useState(null)   // one booked with a voucher is edited there, with its employees
  const set = (k) => (v) => setForm(f => ({ ...f, [k]: v }))
  const load = useCallback(() => get(`${base}/entries`, { month: form.month }).then(setList).catch(() => setList([])), [form.month, base])
  useEffect(() => { setList(null); load() }, [load])

  const people = useMemo(() => (desk ? desk.people : sheet.lines).map(l => ({ value: l.userId, code: l.userCode, label: `${l.name}${l.department ? `, ${l.department}` : ''}` })), [sheet, desk])
  const kind = active.find(i => i.id === form.itemId)?.kind
  const changed = () => { load(); if (form.month === month) onChanged?.() }
  const saved = (r) => flash(r?.status === 'pending' ? 'Sent to General Approval. It counts once a director or admin approves it.'
    : r?.status === 'posting' ? 'Sent to Accounting to book. It counts once booked.' : `Saved to ${monthLabel(form.month)}.`)

  const stopEdit = () => { setEditingId(null); setForm(f => ({ ...f, userId: '', amount: '', note: '' })) }
  async function startEdit(e) {
    if (e.voucher) {
      if (e.voucher.status !== 'posted') return flash(`Its voucher ${e.voucher.voucherNumber} was reversed in Accounting. Delete this entry instead.`, false)
      try { setEditVoucher(await get(`/accounting/vouchers/${e.voucher.id}`)) } catch (er) { flash(errText(er), false) }
      return
    }
    const t = ENTRY_TABS.find(x => x.of(e.item))
    if (t) setTabKey(t.key)
    setEditingId(e.id)
    setForm({ itemId: e.itemId, userId: e.userId, amount: String(Number(e.amount)), note: e.note ?? '', month: e.month })
  }

  async function save() {
    if (!form.itemId || !form.userId || !(Number(form.amount) > 0)) return flash('Pick the type and the employee, and enter an amount.', false)
    const entry = { month: form.month, itemId: form.itemId, userId: form.userId, amount: Number(form.amount), note: form.note.trim() || null }
    if (editingId) {
      setSaving(true)
      try { saved(await put(`${base}/entries/${editingId}`, entry)); stopEdit(); changed() }
      catch (e) { flash(errText(e), false) } finally { setSaving(false) }
      return
    }
    // A column with its own GL (an advance to Advances to Employees) goes to Record Transaction first; the entry is
    // saved only with its voucher there, so Back or Cancel leaves nothing behind (user, 2026-12-14)
    const item = active.find(i => i.id === form.itemId)
    // Without Accounting (a manager) it is sent as is: the accountant books it from General Approval
    const glId = desk ? null : item?.builtin ? sheet.settings?.rules?.[item.builtin]?.accountId : item?.accountId
    if (glId && (!item.needsApproval || approver)) {   // a type needing approval is booked after it, from General Approval
      const who = sheet.lines.find(l => l.userId === form.userId)
      const what = `${item.name}, ${who?.name ?? 'employee'}`
      return setPaying({ entry: { month: entry.month, itemId: entry.itemId, note: entry.note }, itemName: item.name, people: [{ userId: entry.userId, amount: entry.amount }],
        glId, amount: entry.amount, label: what, description: what, memo: [what, entry.note].filter(Boolean).join(', '), count: 1 })
    }
    setSaving(true)
    try {
      saved(await post(`${base}/entries`, entry))
      setForm(f => ({ ...f, userId: '', amount: '', note: '' })); changed()
    } catch (e) { flash(errText(e), false) } finally { setSaving(false) }
  }
  const shown = list?.filter(e => tab.of(e.item)) ?? null

  if (editVoucher) return <TransactionsTab voucher={editVoucher} home={false} onClose={() => setEditVoucher(null)}
    onSaved={() => { setEditVoucher(null); flash('Saved in Accounting and on payroll.'); changed() }} />

  if (paying) return <TransactionsTab onClose={() => setPaying(null)} payroll={{ ...paying, onDone: () => {
    setPaying(null); flash(`Saved to ${monthLabel(paying.entry.month)} and recorded in Accounting.`)
    setForm(f => ({ ...f, userId: '', amount: '', note: '' })); changed()
  } }} />
  return (
    <Panel title={desk?.title ?? 'Fines & Bonuses'} chip={monthLabel(form.month)} onClose={onBack} home={false}>
      <div style={{ ...PILL_BOX, display: 'inline-flex', marginBottom: 16 }}>
        {tabs.map(t => {
          const on = t.key === tabKey
          return (
            <button key={t.key} type="button" onClick={() => switchTab(t.key)}
              style={pillBtn(on)}>
              {t.label}
            </button>
          )
        })}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(300px, 360px) minmax(0, 1fr)', gap: 18, alignItems: 'start' }}>
        <div style={{ ...card, boxShadow: 'none', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h4 style={{ margin: 0, fontSize: 14, fontWeight: 800, color: NAVY }}>{editingId ? 'Edit entry' : tab.heading}</h4>
          {tab.key !== 'advance' && (
            <Field label="Type">
              <StyledSelect value={form.itemId} onChange={set('itemId')} placeholder="Pick a type" options={types.map(i => ({ value: i.id, label: i.name }))} />
            </Field>
          )}
          <Field label="Employee"><StyledSelect value={form.userId} onChange={set('userId')} placeholder="Type a name or ID" options={people} /></Field>
          <Field label="Amount (PKR)">
            <MoneyInput whole value={form.amount} onChange={v => set('amount')(v)} placeholder="0"
              style={{ ...inputCss, fontWeight: 800, fontSize: 15, color: kind === 'deduction' ? '#B91C1C' : kind === 'earning' ? '#15803D' : NAVY }} />
          </Field>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 100px', gap: 10 }}>
            <Field label="Month"><StyledSelect value={form.month.slice(5)} onChange={v => set('month')(`${form.month.slice(0, 4)}-${v}`)} options={monthOptions} /></Field>
            <Field label="Year"><StyledSelect value={form.month.slice(0, 4)} onChange={v => set('month')(`${v}-${form.month.slice(5)}`)} options={yearOptions(form.month)} /></Field>
          </div>
          <Field label="Note (optional)"><input value={form.note} onChange={e => set('note')(e.target.value)} placeholder="For example: QA score below target" style={inputCss} maxLength={200} /></Field>
          <Btn kind="teal" icon={editingId ? ICON.check : ICON.plus} onClick={save} disabled={saving} style={{ justifyContent: 'center', padding: '10px 16px' }}>{saving ? 'Saving…' : editingId ? 'Save changes' : 'Save'}</Btn>
          {editingId && <Btn onClick={stopEdit} style={{ justifyContent: 'center', padding: '8px 16px' }}>Cancel</Btn>}
          {tab.key !== 'advance' && !desk && <div style={{ fontSize: 11, color: '#94A3B8' }}>A new type, like Provident Fund or EOBI, is added under Settings, Columns.</div>}
          <div style={{ fontSize: 11, color: '#94A3B8' }}>{active.find(i => i.id === form.itemId)?.needsApproval
            ? 'This type waits in General Approval; the employee is told once it is approved.' : 'The employee gets a notification when this is saved.'}</div>
        </div>

        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
            <h4 style={{ margin: 0, flex: 1, fontSize: 14, fontWeight: 800, color: NAVY }}>{monthLabel(form.month)} <span style={{ color: '#94A3B8', fontWeight: 600, fontSize: 12 }}>{shown ? `${shown.length} entries` : 'Loading…'}</span></h4>
          </div>
          <MiniTable heads={['#', 'ID', 'Employee', 'Type', 'Note', 'Amount']}>
            {shown?.length === 0 && <tr><td colSpan={6} style={td({ textAlign: 'center', color: '#94A3B8', padding: 28 })}>No {tab.none} for {monthLabel(form.month)} yet.</td></tr>}
            {(shown ?? []).map((e, i) => (
              <tr key={e.id} title="Right-click to edit or delete" onContextMenu={ev => { ev.preventDefault(); setCtx({ x: ev.clientX, y: ev.clientY, e }) }}
                style={{ background: editingId === e.id ? '#E0F2F4' : '#fff', cursor: 'context-menu' }}>
                <td style={td({ textAlign: 'center', color: '#94A3B8', width: 44 })}>{i + 1}</td>
                <td style={td()}>{e.user.userCode}</td>
                <td style={td({ fontWeight: 700, color: NAVY })}>{e.user.displayName}</td>
                <td style={td()}><Chip tone={e.item.kind === 'earning' ? EARN : DEDUCT}>{e.item.name}</Chip>{WAIT[e.status] && <> <Chip tone={WAIT[e.status][1]}>{WAIT[e.status][0]}</Chip></>}</td>
                <td style={td({ color: '#64748B', maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' })} title={[e.note, e.decisionNote && `Reason: ${e.decisionNote}`].filter(Boolean).join('. ')}>
                  {e.status === 'rejected' && e.decisionNote ? <span style={{ color: '#B91C1C' }}>{e.decisionNote}</span> : e.note ?? ''}
                </td>
                <td style={td({ textAlign: 'right', fontWeight: 800, color: WAIT[e.status] ? '#94A3B8' : e.item.kind === 'earning' ? '#15803D' : '#B91C1C', textDecoration: e.status === 'rejected' ? 'line-through' : undefined })}>{amount(e.amount)}</td>
              </tr>
            ))}
          </MiniTable>
        </div>
      </div>
      {ctx && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setCtx(null)} onContextMenu={ev => { ev.preventDefault(); setCtx(null) }} />
          <div className="fixed z-50 bg-white rounded-lg border shadow-xl py-1 w-44" style={{ left: ctx.x, top: ctx.y, borderColor: P.border }}>
            <button className="w-full text-left px-3 py-2 text-xs font-bold hover:bg-gray-50 transition-colors" style={{ color: NAVY }}
              onClick={() => { startEdit(ctx.e); setCtx(null) }}>Edit</button>
            <div style={{ height: 1, background: P.border }} />
            <button className="w-full text-left px-3 py-2 text-xs font-bold hover:bg-red-50 transition-colors" style={{ color: P.red }}
              onClick={() => { setDeleting(ctx.e); setCtx(null) }}>Delete</button>
          </div>
        </>
      )}
      {deleting && <EntryDelete entry={deleting} base={base} onClose={() => setDeleting(null)}
        onDone={() => { if (editingId === deleting.id) stopEdit(); setDeleting(null); flash('Deleted.'); changed() }} />}
    </Panel>
  )
}

// ── Payments ─────────────────────────────────────────────────────────────────

export function PaymentsView({ sheet, month, preset, flash, onBack, onChanged }) {
  const [picked, setPicked] = useState(preset ?? [])
  const [paying, setPaying] = useState(preset?.length ? { ids: preset, full: true } : null)   // ids null = everyone left
  const [slipFor, setSlipFor] = useState(null)
  const [undoFor, setUndoFor] = useState(null)
  // The GL payroll is linked to (user, 2026-12-14): Salaries Payable until another liability account is picked here
  const [gl, setGl] = useState('')
  const [linkTo, setLinkTo] = useState(null)   // the account picked under Linked Account, until saved
  const [liabilities, setLiabilities] = useState([])
  useEffect(() => {
    get('/payroll/payable-account').then(r => setGl(r.id)).catch(e => flash(errText(e), false))
    get('/accounting/accounts', { postingOnly: 1, active: 1 }).then(list => setLiabilities((list ?? []).filter(a => a.accountType === 'liability'))).catch(() => {})
  }, []) // eslint-disable-line
  async function linkGl(id) {
    try { await put('/payroll/payable-account', { accountId: id }); setGl(id); setLinkTo(null); flash(`Payroll is now linked to ${liabilities.find(a => a.id === id)?.accountName ?? 'that account'}.`) }
    catch (e) { flash(errText(e), false) }
  }

  const [q, setQ] = useKept('payQ', '')
  const unpaid = sheet.lines.filter(l => l.balance > 0)
  const shown = q.trim() ? unpaid.filter(l => `${l.name} ${l.userCode} ${l.bank ?? ''} ${l.accountTitle ?? ''} ${l.accountNo ?? l.iban ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())) : unpaid
  const t = sheet.totals
  const pct = t.net > 0 ? Math.min(100, Math.round((t.paid / t.net) * 100)) : 0
  const pickedSum = unpaid.filter(l => picked.includes(l.userId)).reduce((s, l) => s + l.balance, 0)
  const toggle = (id) => setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]))
  const done = () => { setPaying(null); setPicked([]); onChanged() }

  /** What the bank's bulk transfer upload asks for: one line for each person ticked, or everyone left to pay. */
  function bankFile() {
    const list = picked.length ? unpaid.filter(l => picked.includes(l.userId)) : unpaid
    const ready = list.filter(l => l.iban || l.accountNo), left = list.length - ready.length
    if (!ready.length) { flash('None of them has a bank account on the profile.', false); return }
    const cell = (v) => { const s = String(v ?? '').replace(/^[=+\-@\t\r]+/, ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }   // a name can never run as a formula
    const rows = [['Account Title', 'Account Number', 'IBAN', 'Bank', 'Amount', 'Employee ID', 'Name', 'Details'],
      ...ready.map(l => [l.accountTitle || l.name, l.accountNo ?? '', l.iban ?? '', l.bank ?? '', Math.round(l.balance), l.userCode, l.name, `Salary ${sheet.label}`])]
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob(['\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }))
    a.download = `Bank Transfer ${sheet.label}.csv`; a.click(); URL.revokeObjectURL(a.href)
    flash(`${ready.length} ${ready.length === 1 ? 'person' : 'people'} in the file, ${whole(ready.reduce((s, l) => s + l.balance, 0))}.${left ? ` ${left} left out: no bank account on the profile.` : ''} Upload it as it is: Excel drops the zeros an account number starts with.`)
  }

  // Pay opens Record Transaction (bank payment, cash payment or journal entry) with the payroll GL debited
  // Full pays each person's balance; partial ticks them with the amounts left blank to type (user, 2026-12-14)
  if (paying && gl) {
    const lines = paying.ids ? unpaid.filter(l => paying.ids.includes(l.userId)) : unpaid
    const total = lines.reduce((s, l) => s + l.balance, 0)
    return (
      <TransactionsTab onClose={() => setPaying(null)}
        payroll={{
          month, label: sheet.label, glId: gl, amount: paying.full ? total : 0, count: lines.length,
          people: lines.map(l => ({ userId: l.userId, amount: paying.full ? l.balance : '' })),
          memo: `Salary ${sheet.label}, ${lines.length === 1 ? lines[0].name : `${lines.length} employees`}`,
          onDone: () => { flash(paying.full ? `Paid ${lines.length} ${lines.length === 1 ? 'person' : 'people'}, ${whole(total)}.` : 'Part payment saved.'); done() },
        }} />
    )
  }
  const small = { padding: '6px 12px', fontSize: 12 }

  return (
    <Panel title="Payments" chip={sheet.label} onClose={onBack} home={false}
      right={<span style={{ color: '#E2E8F0', fontSize: 12, fontWeight: 700 }}>Paid {whole(t.paid)} of {whole(t.net)}</span>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <FilterBar style={{ marginBottom: 0 }}>
          <FilterSearch value={q} onChange={setQ} placeholder="Name, ID, bank or account" width={260} />
          <FilterButton onClick={() => setLinkTo(linkTo == null ? gl : null)}><Icon d={ICON.bank} size={13} />Linked Account</FilterButton>
          <FilterButton onClick={bankFile} disabled={!unpaid.length}><Icon d={ICON.download} size={13} />Bank File</FilterButton>
          <FilterCount>{shown.length} of {unpaid.length} left to pay</FilterCount>
        </FilterBar>
        {/* The account payroll posts to and pays from (Salaries Payable until changed here) */}
        {linkTo != null && (
          <div style={{ ...card, boxShadow: 'none', padding: 14, display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 340px' }}>
              <div style={{ fontSize: 11.5, fontWeight: 700, color: '#64748B', marginBottom: 6 }}>Linked Account</div>
              <StyledSelect value={linkTo} onChange={setLinkTo} placeholder="Type to search an account"
                options={liabilities.map(a => ({ value: a.id, code: a.accountCode, label: a.accountName }))} />
            </div>
            <Btn onClick={() => setLinkTo(null)}>Cancel</Btn>
            <Btn kind="teal" icon={ICON.check} disabled={!linkTo} onClick={() => linkGl(linkTo)}>Save</Btn>
          </div>
        )}
        <div>
          <div style={{ height: 10, borderRadius: 99, background: '#E2E8F0', overflow: 'hidden' }}>
            <div style={{ width: `${pct}%`, height: '100%', background: `linear-gradient(90deg, ${TEAL}, #16A34A)`, borderRadius: 99 }} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#64748B', fontWeight: 700, marginTop: 6 }}>
            <span>{t.paidCount} paid in full</span><span>{t.toPay} left to pay, {whole(t.left)}</span>
          </div>
        </div>


        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
            <h4 style={{ margin: 0, flex: 1, fontSize: 14, fontWeight: 800, color: NAVY }}>Left to pay</h4>
            {unpaid.length > 0 && <>
              <Btn style={small} disabled={!picked.length} onClick={() => setPaying({ ids: picked, full: true })}>Full: selected{picked.length ? `, ${whole(pickedSum)}` : ''}</Btn>
              <Btn style={small} kind="teal" onClick={() => setPaying({ ids: null, full: true })}>Full: everyone, {whole(t.left)}</Btn>
              <Btn style={small} disabled={!picked.length} onClick={() => setPaying({ ids: picked, full: false })}>Partial: selected</Btn>
              <Btn style={small} onClick={() => setPaying({ ids: null, full: false })}>Partial: everyone</Btn>
            </>}
          </div>
          {unpaid.length === 0 ? (
            <div style={{ ...card, boxShadow: 'none', padding: 22, textAlign: 'center', color: '#15803D', fontWeight: 800 }}>Everyone is paid for {sheet.label}.</div>
          ) : (
            <MiniTable heads={[<input key="a" type="checkbox" checked={shown.length > 0 && shown.every(l => picked.includes(l.userId))}
              onChange={e => setPicked(p => (e.target.checked ? [...new Set([...p, ...shown.map(l => l.userId)])] : p.filter(id => !shown.some(l => l.userId === id))))} />, 'ID', 'Name', 'Bank', 'Account Title', 'Account No', 'Net Payable', 'Paid', 'Balance']}>
              {shown.length === 0 && <tr><td colSpan={9} style={td({ textAlign: 'center', color: '#94A3B8', padding: 24 })}>No one matches the search.</td></tr>}
              {shown.map((l, i) => {
                const on = picked.includes(l.userId)
                return (
                  <tr key={l.userId} onClick={() => toggle(l.userId)} style={{ cursor: 'pointer', background: on ? '#E0F2F4' : '#fff' }}>
                    <td style={td({ textAlign: 'center', width: 40 })}><input type="checkbox" readOnly checked={on} /></td>
                    <td style={td()}>{l.userCode}</td>
                    <td style={td({ fontWeight: 700, color: NAVY })}>{l.name}</td>
                    <td style={td()}>{l.bank ?? ''}</td>
                    <td style={td()}>{l.accountTitle ?? ''}</td>
                    <td style={td()}>{l.accountNo ?? l.iban ?? ''}</td>
                    <td style={td({ textAlign: 'right' })}>{amount(l.net)}</td>
                    <td style={td({ textAlign: 'right' })}>{amount(l.paid)}</td>
                    <td style={td({ textAlign: 'right', fontWeight: 800, color: '#0E5F6E' })}>{amount(l.balance)}</td>
                  </tr>
                )
              })}
            </MiniTable>
          )}
        </div>

        <div>
          <h4 style={{ margin: '0 0 10px', fontSize: 14, fontWeight: 800, color: NAVY }}>Payments made <span style={{ color: '#94A3B8', fontWeight: 600, fontSize: 12 }}>each one is a payment voucher in Accounting</span></h4>
          {sheet.payments.length === 0 && <div style={{ fontSize: 12.5, color: '#94A3B8' }}>No payments yet.</div>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {sheet.payments.map(p => (
              <div key={p.id} style={{ ...card, boxShadow: 'none', padding: '12px 14px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <span style={{ width: 40, height: 40, borderRadius: 12, background: '#E0F2F4', color: TEAL, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon d={ICON.cash} size={20} /></span>
                  <div style={{ flex: 1, minWidth: 220 }}>
                    <div style={{ fontWeight: 800, color: NAVY, fontSize: 13.5 }}>{whole(p.amount)} <span style={{ fontWeight: 600, color: '#64748B', fontSize: 12 }}>to {p.count} {p.count === 1 ? 'person' : 'people'}</span></div>
                    <div style={{ fontSize: 11.5, color: '#64748B' }}>{[shortDate(p.date), p.methodLabel, p.account, p.reference && `Ref ${p.reference}`, p.note].filter(Boolean).join(', ')}</div>
                    {p.files.length > 0 && (
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 5 }}>
                        {p.files.map(f => <a key={f.id} href={fileHref(f.filePath, { name: f.originalName })} target="_blank" rel="noreferrer" style={{ fontSize: 11, fontWeight: 700, color: TEAL, background: '#F0FAFB', border: '1px solid #BFE3E8', borderRadius: 7, padding: '2px 8px', textDecoration: 'none' }}>{f.originalName}</a>)}
                      </div>
                    )}
                  </div>
                  {p.voucher && <Chip tone={['#0E5F6E', '#E0F2F4']}>{p.voucher.voucherNumber}</Chip>}
                  <Btn style={{ padding: '5px 11px' }} onClick={() => setSlipFor(slipFor === p.id ? null : p.id)}>{p.files.length ? 'Add slip' : 'Attach slip'}</Btn>
                  <Btn kind="red" style={{ padding: '5px 11px' }} onClick={() => setUndoFor(undoFor === p.id ? null : p.id)}>Undo</Btn>
                </div>
                {slipFor === p.id && <SlipBox payment={p} onDone={() => { setSlipFor(null); onChanged() }} flash={flash} />}
                {undoFor === p.id && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 10, padding: '10px 12px', borderRadius: 10, background: '#FEF2F2', fontSize: 12.5, color: '#991B1B' }}>
                    <span style={{ flex: 1 }}>Voucher {p.voucher?.voucherNumber ?? ''} is reversed in Accounting and these {p.count} people show as unpaid again.</span>
                    <Btn style={{ padding: '5px 11px' }} onClick={() => setUndoFor(null)}>Keep it</Btn>
                    <Btn kind="red" style={{ padding: '5px 11px' }} onClick={async () => {
                      try { await del(`/payroll/payments/${p.id}`); setUndoFor(null); onChanged(); flash('Payment undone.') } catch (e) { flash(errText(e), false) }
                    }}>Undo payment</Btn>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </Panel>
  )
}

function SlipBox({ payment, onDone, flash }) {
  const [files, setFiles] = useState([])
  const [saving, setSaving] = useState(false)
  return (
    <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <AttachBox files={files} setFiles={setFiles} />
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Btn kind="teal" disabled={saving || !files.length} onClick={async () => {
          setSaving(true)
          try { await post(`/payroll/payments/${payment.id}/attachments`, { attachments: attachments(files) }); flash('Slip attached.'); onDone() }
          catch (e) { flash(errText(e), false) } finally { setSaving(false) }
        }}>{saving ? 'Saving…' : 'Save slip'}</Btn>
      </div>
    </div>
  )
}
