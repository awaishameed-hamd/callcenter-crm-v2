'use client'

import { useState } from 'react'
import api, { errMsg } from '@/lib/api'
import { fileHref } from '@/lib/storage'
import { P } from '@/lib/palette'
import StyledSelect from '@/components/ui/StyledSelect'
import { DIRECTIONS, fmtMoney, type InboxItem, type InboxLine, type InboxOptions } from './inboxShared'

// One inbox item, side by side: the receipt (or the "Meta" message) on the left, the proposed entry on
// the right. Everything can be changed; several lines are a split. Add makes it a Draft voucher.

const F = "'Aptos', sans-serif"
const input: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: 8, border: `1px solid ${P.border}`, fontSize: 13, fontFamily: F, color: P.navy, background: '#fff', outline: 'none' }
const label: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: '#64748B', marginBottom: 4, fontFamily: F }
const btn = (bg: string, fg = '#fff', border = 'none'): React.CSSProperties => ({ padding: '8px 14px', borderRadius: 8, border, background: bg, color: fg, fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: F })
const r2 = (n: number) => Math.round(n * 100) / 100
/** Delete, for posted and excluded items only (user, 2026-12-11). */
export const DELETE_ASK = 'Delete this item from the WhatsApp Inbox? It cannot be brought back here. A posted item\'s voucher stays in the books: reverse it in Accounting if it should go too.'

export default function InboxReview({ item, options, onClose, onChanged }: {
  item: InboxItem
  options: InboxOptions
  onClose: () => void
  onChanged: (msg: string) => void
}) {
  const editable = item.status === 'review' || item.status === 'draft'   // a draft is edited by replacing it (Save changes)
  const [f, setF] = useState({
    // no date read from the receipt: the day the message came in (Pakistan time)
    direction: item.direction ?? 'payment', date: item.date ?? new Date(item.receivedAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }), amount: item.amount === null ? '' : String(item.amount),
    currency: item.currency, exchangeRate: String(item.exchangeRate ?? 1), payee: item.payee ?? '', partyId: item.partyId ?? '',
    paymentAccountId: item.paymentAccountId ?? '', reference: item.reference ?? '', memo: item.memo ?? '',
  })
  const [lines, setLines] = useState<InboxLine[]>(item.lines.length ? item.lines : [{ accountId: null, amount: item.amount ?? 0, debit: 0, credit: 0, description: null }])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (k: keyof typeof f, v: string) => setF(p => ({ ...p, [k]: v }))
  const journal = f.direction === 'journal'
  const receipt = f.direction === 'receipt'

  const accOpts = options.accounts.map(a => ({ value: a.id, label: `${a.accountName} (${a.accountCode})` }))
  const total = r2(lines.reduce((s, l) => s + (Number(l.amount) || 0), 0))
  const dr = r2(lines.reduce((s, l) => s + (Number(l.debit) || 0), 0)), cr = r2(lines.reduce((s, l) => s + (Number(l.credit) || 0), 0))
  const balanced = journal ? dr === cr && dr > 0 : f.amount === '' || total === r2(Number(f.amount))
  const sameAcc = !journal && !!f.paymentAccountId && lines.some(l => l.accountId === f.paymentAccountId)
  const canAdd = balanced && !sameAcc

  // The entry as it goes into the books: both sides, and the voucher type the other side gives
  const accById = new Map(options.accounts.map(a => [a.id, a]))
  const isCB = (id: string | null | undefined) => /cash|bank/i.test(accById.get(id ?? '')?.level3 ?? '')
  // A journal with one cash or bank line alone on its side goes in as CPV, BPV, CRV or BRV (as the API's journalAsCash)
  const jCash = journal ? lines.filter(l => isCB(l.accountId)) : []
  const jOne = jCash.length === 1 && (Number(jCash[0].debit) > 0) !== (Number(jCash[0].credit) > 0) ? jCash[0] : null
  const jRcpt = !!jOne && Number(jOne.debit) > 0
  const jFits = !!jOne && lines.length > 1 && lines.every(l => l === jOne || (jRcpt ? Number(l.credit) > 0 && !(Number(l.debit) > 0) : Number(l.debit) > 0 && !(Number(l.credit) > 0)))
  const other = journal ? (jFits ? accById.get(jOne!.accountId ?? '') : undefined) : accById.get(f.paymentAccountId)
  const otherIsRcpt = journal ? jRcpt : receipt
  const vType = journal && !jFits ? 'JV' : !other ? null : !/cash|bank/i.test(other.level3) ? 'JV' : /cash/i.test(other.level3) ? (otherIsRcpt ? 'CRV' : 'CPV') : (otherIsRcpt ? 'BRV' : 'BPV')
  const entry = journal
    ? lines.map(l => ({ id: l.accountId, dr: Number(l.debit) || 0, cr: Number(l.credit) || 0 }))
    : [
        ...(receipt ? [{ id: f.paymentAccountId || null, dr: total, cr: 0 }] : []),
        ...lines.map(l => ({ id: l.accountId, dr: receipt ? 0 : Number(l.amount) || 0, cr: receipt ? Number(l.amount) || 0 : 0 })),
        ...(receipt ? [] : [{ id: f.paymentAccountId || null, dr: 0, cr: total }]),
      ]

  const body = () => ({
    ...f, amount: f.amount === '' ? null : Number(f.amount), exchangeRate: Number(f.exchangeRate) || 1,
    partyId: f.partyId || null, paymentAccountId: journal ? null : f.paymentAccountId || null,
    lines: lines.map(l => ({ accountId: l.accountId, amount: Number(l.amount) || 0, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, description: l.description })),
  })

  async function run(action: 'save' | 'add' | 'exclude' | 'retry' | 'post' | 'back' | 'restore' | 'delete-draft' | 'redraft' | 'delete') {
    if (action === 'delete-draft' && !confirm('Delete this draft voucher? The WhatsApp item moves to Excluded, where it can be restored.')) return
    if (action === 'delete' && !confirm(DELETE_ASK)) return
    setBusy(true); setError('')
    try {
      if (action === 'redraft') {   // change a draft: the old draft goes, the edited one is added in its place
        await api.post(`/inbox/${item.id}/back`)
        await api.patch(`/inbox/${item.id}`, body())
        await api.post(`/inbox/${item.id}/add`)
      } else {
        // Post from review saves the changes first; the API adds and posts in one step
        if (action === 'save' || action === 'add' || (action === 'post' && item.status === 'review')) await api.patch(`/inbox/${item.id}`, body())
        if (action !== 'save') await api.post(`/inbox/${item.id}/${action}`)
      }
      onChanged({ save: 'Saved.', add: 'Added as a Draft voucher.', exclude: 'Excluded.', retry: 'Sent back to the AI to read again.', post: 'Posted to the books.', back: 'Sent back for review.', restore: 'Restored for review.', 'delete-draft': 'Draft deleted. The item is in Excluded.', redraft: 'Draft updated.', delete: 'Deleted from the WhatsApp Inbox.' }[action])
    } catch (e) {
      setError(errMsg(e, 'Could not save.') + (action === 'redraft' ? ' The item is now in For review with your changes not added.' : ''))
    } finally { setBusy(false) }
  }

  const setLine = (i: number, patch: Partial<InboxLine>) => setLines(ls => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  const file = item.fileKey ? fileHref(item.fileKey) : null

  // The other side: any account (cash, bank, or a person's payable or current account)
  const otherSide = (
    <div style={{ marginBottom: 14 }}>
      <span style={label}>{receipt ? 'Debit: received into' : 'Credit: paid from'}</span>
      <StyledSelect value={f.paymentAccountId} onChange={v => set('paymentAccountId', v)} disabled={!editable} placeholder="Choose account" options={accOpts} />
    </div>
  )

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 60, display: 'flex', justifyContent: 'flex-end' }}>
      <div onClick={onClose} style={{ position: 'absolute', inset: 0, background: 'rgba(6,19,33,0.45)' }} />
      <div style={{ position: 'relative', width: 'min(1180px, 100%)', height: '100%', background: '#fff', display: 'flex', flexDirection: 'column', boxShadow: '-8px 0 30px rgba(0,0,0,0.18)', fontFamily: F }}>
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 18px', background: P.teal, color: '#fff' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 16, fontWeight: 800 }}>{item.kind === 'text' ? 'Meta instruction' : item.kind === 'pdf' ? 'PDF receipt' : 'Receipt'}{item.voucher ? `, ${item.voucher.voucherNumber}` : ''}</div>
            <div style={{ fontSize: 12, opacity: 0.85 }}>From {item.senderName ?? 'someone'} in {item.chatName}, {new Date(item.receivedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>
          </div>
          <button onClick={onClose} style={btn('rgba(255,255,255,0.18)')}>Close</button>
        </div>

        <div style={{ flex: 1, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.15fr)', minHeight: 0 }}>
          {/* The receipt */}
          <div style={{ background: '#F1F5F9', overflow: 'auto', padding: 14, borderRight: `1px solid ${P.border}` }}>
            {item.kind === 'image' && file && <a href={file} target="_blank" rel="noreferrer"><img src={file} alt="Receipt" style={{ width: '100%', borderRadius: 8, background: '#fff' }} /></a>}
            {item.kind === 'pdf' && file && <iframe src={file} title="Receipt PDF" style={{ width: '100%', height: '100%', minHeight: 600, border: 0, borderRadius: 8, background: '#fff' }} />}
            {item.kind === 'text' && <div style={{ background: '#fff', borderRadius: 10, padding: 16, fontSize: 15, color: P.navy, whiteSpace: 'pre-wrap' }}>Meta {item.text}</div>}
            {item.kind !== 'text' && item.text && <div style={{ marginTop: 10, background: '#fff', borderRadius: 8, padding: 10, fontSize: 13, color: '#475569' }}>Caption: {item.text}</div>}
          </div>

          {/* The entry */}
          <div style={{ overflow: 'auto', padding: 18 }}>
            {item.status === 'reading' && <Note color="#1D4ED8" bg="#DBEAFE">The AI is still reading this. It will fill in by itself in a moment.</Note>}
            {item.error && <Note color="#92400E" bg="#FEF3C7">{item.error}</Note>}
            {item.duplicateOfId && <Note color="#991B1B" bg="#FEE2E2">This may be a duplicate of an item already in the inbox. Check before adding.</Note>}
            {item.source === 'memory' && <Note color="#166534" bg="#DCFCE7">Account suggested from memory: the same as the last time for this payee.</Note>}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
              <div><span style={label}>Type</span><StyledSelect value={f.direction} onChange={v => set('direction', v)} options={DIRECTIONS} disabled={!editable} /></div>
              <div><span style={label}>Date</span><input type="date" value={f.date} onChange={e => set('date', e.target.value)} style={input} disabled={!editable} /></div>
              <div><span style={label}>{f.direction === 'receipt' ? 'Received from' : 'Paid to'}</span><input value={f.payee} onChange={e => set('payee', e.target.value)} style={input} disabled={!editable} /></div>
              <div><span style={label}>Party</span>
                <StyledSelect value={f.partyId} onChange={v => set('partyId', v)} disabled={!editable} placeholder="No party"
                  options={[{ value: '', label: 'No party' }, ...options.parties.map(p => ({ value: p.id, label: p.name }))]} /></div>
              {!journal && <div><span style={label}>Amount</span><input type="number" min={0} step="0.01" value={f.amount} onChange={e => set('amount', e.target.value)} style={input} disabled={!editable} /></div>}
              <div><span style={label}>Currency</span>
                <StyledSelect value={f.currency} onChange={v => set('currency', v)} disabled={!editable} options={['PKR', 'USD', 'GBP', 'EUR'].map(c => ({ value: c, label: c }))} /></div>
              {f.currency !== 'PKR' && <div><span style={label}>Rate (PKR per {f.currency})</span><input type="number" min={0} step="0.000001" value={f.exchangeRate} onChange={e => set('exchangeRate', e.target.value)} style={input} disabled={!editable} /></div>}
              <div><span style={label}>Reference</span><input value={f.reference} onChange={e => set('reference', e.target.value)} style={input} disabled={!editable} /></div>
            </div>
            <div style={{ marginBottom: 14 }}><span style={label}>Memo</span><textarea value={f.memo} onChange={e => set('memo', e.target.value)} rows={2} style={{ ...input, resize: 'vertical' }} disabled={!editable} /></div>

            {/* Receipt: the Debit (received into) comes first */}
            {!journal && receipt && otherSide}

            {/* Lines (a split when more than one) */}
            <span style={label}>{journal ? 'Journal lines' : `${receipt ? 'Credit' : 'Debit'}${lines.length > 1 ? ': split across accounts' : ': account'}`}</span>
            <div style={{ border: `1px solid ${P.border}`, borderRadius: 10, overflow: 'hidden', marginBottom: 8 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: '#F2AC18' }}>
                    {['Account', ...(journal ? ['Debit', 'Credit'] : ['Amount']), 'Description', ''].map((h, i) => (
                      <th key={i} style={{ padding: '6px 8px', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'center' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, i) => (
                    <tr key={i} style={{ borderTop: `1px solid ${P.border}` }}>
                      <td style={{ padding: 6, width: '42%' }}><StyledSelect value={l.accountId ?? ''} onChange={v => setLine(i, { accountId: v || null })} options={accOpts} placeholder="Choose account" disabled={!editable} slim /></td>
                      {journal ? (
                        <>
                          <td style={{ padding: 6 }}><input type="number" min={0} value={l.debit || ''} onChange={e => setLine(i, { debit: Number(e.target.value) })} style={{ ...input, padding: '5px 8px', textAlign: 'right' }} disabled={!editable} /></td>
                          <td style={{ padding: 6 }}><input type="number" min={0} value={l.credit || ''} onChange={e => setLine(i, { credit: Number(e.target.value) })} style={{ ...input, padding: '5px 8px', textAlign: 'right' }} disabled={!editable} /></td>
                        </>
                      ) : (
                        <td style={{ padding: 6, width: 130 }}><input type="number" min={0} value={l.amount || ''} onChange={e => setLine(i, { amount: Number(e.target.value) })} style={{ ...input, padding: '5px 8px', textAlign: 'right' }} disabled={!editable} /></td>
                      )}
                      <td style={{ padding: 6 }}><input value={l.description ?? ''} onChange={e => setLine(i, { description: e.target.value })} style={{ ...input, padding: '5px 8px' }} disabled={!editable} /></td>
                      <td style={{ padding: 6, width: 30, textAlign: 'center' }}>
                        {editable && lines.length > 1 && <button onClick={() => setLines(ls => ls.filter((_, j) => j !== i))} title="Remove line" style={{ border: 0, background: 'transparent', color: '#DC2626', cursor: 'pointer', fontSize: 16 }}>×</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
              {editable && <button onClick={() => setLines(ls => [...ls, { accountId: null, amount: 0, debit: 0, credit: 0, description: null }])} style={btn('#fff', P.teal, `1px solid ${P.teal}66`)}>+ Split line</button>}
              <span style={{ flex: 1 }} />
              <span style={{ fontSize: 13, fontWeight: 700, color: balanced ? '#166534' : '#DC2626' }}>
                {journal ? `Debit ${fmtMoney(dr)}, Credit ${fmtMoney(cr)}${balanced ? ' ✓' : ', must be equal'}` : `Lines ${fmtMoney(total, f.currency)}${f.amount !== '' ? ` of ${fmtMoney(Number(f.amount), f.currency)}` : ''}${balanced ? ' ✓' : ', must match'}`}
              </span>
            </div>

            {/* Payment: the Credit (paid from) comes after the Debit lines */}
            {!journal && !receipt && otherSide}
            {sameAcc && <Note color="#991B1B" bg="#FEE2E2">The Debit and Credit accounts must be different.</Note>}

            {/* The entry as it will go into the books */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <span style={{ ...label, marginBottom: 0 }}>Entry</span>
              {vType && <span style={{ fontSize: 11, fontWeight: 800, padding: '2px 8px', borderRadius: 999, background: '#E0F2F4', color: '#0E5F6E' }}>{vType}</span>}
              {vType === 'JV' && !journal && <span style={{ fontSize: 11, color: '#64748B' }}>Not cash or bank, so it goes in as a journal.</span>}
            </div>
            <div style={{ border: `1px solid ${P.border}`, borderRadius: 10, overflow: 'hidden', marginBottom: 16 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ background: P.navy, color: '#fff' }}>
                    {['Account', 'Debit', 'Credit'].map(h => <th key={h} style={{ padding: '6px 10px', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'center' }}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {entry.map((e, i) => (
                    <tr key={i} style={{ borderTop: `1px solid ${P.border}` }}>
                      <td style={{ padding: '6px 10px', paddingLeft: e.cr ? 28 : 10, color: e.id ? P.navy : '#DC2626', fontWeight: 600 }}>{e.id ? accById.get(e.id)?.accountName ?? 'Unknown account' : 'Choose account'}</td>
                      <td style={{ padding: '6px 10px', textAlign: 'right' }}>{e.dr ? fmtMoney(e.dr, f.currency) : ''}</td>
                      <td style={{ padding: '6px 10px', textAlign: 'right' }}>{e.cr ? fmtMoney(e.cr, f.currency) : ''}</td>
                    </tr>
                  ))}
                  <tr style={{ borderTop: `1px solid ${P.border}`, background: '#F8FAFC', fontWeight: 800 }}>
                    <td style={{ padding: '6px 10px' }}>Total</td>
                    <td style={{ padding: '6px 10px', textAlign: 'right' }}>{fmtMoney(r2(entry.reduce((s, e) => s + e.dr, 0)), f.currency)}</td>
                    <td style={{ padding: '6px 10px', textAlign: 'right' }}>{fmtMoney(r2(entry.reduce((s, e) => s + e.cr, 0)), f.currency)}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {error && <Note color="#991B1B" bg="#FEE2E2">{error}</Note>}

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end', borderTop: `1px solid ${P.border}`, paddingTop: 14 }}>
              {item.status === 'review' && <>
                <button disabled={busy} onClick={() => run('retry')} style={btn('#fff', '#475569', `1px solid ${P.border}`)}>Read again</button>
                <button disabled={busy} onClick={() => run('exclude')} style={btn('#fff', '#DC2626', `1px solid ${P.border}`)}>Exclude</button>
                <button disabled={busy} onClick={() => run('save')} style={btn('#fff', P.navy, `1px solid ${P.border}`)}>Save</button>
                <button disabled={busy || !canAdd} onClick={() => run('post')} style={{ ...btn(P.teal), opacity: busy || !canAdd ? 0.55 : 1 }}>{busy ? 'Posting…' : 'Post'}</button>
              </>}
              {item.status === 'reading' && <button disabled={busy} onClick={() => run('exclude')} style={btn('#fff', '#DC2626', `1px solid ${P.border}`)}>Exclude</button>}
              {item.status === 'draft' && <>
                <button disabled={busy} onClick={() => run('delete-draft')} style={btn('#fff', '#DC2626', `1px solid ${P.border}`)}>Delete draft</button>
                <button disabled={busy} onClick={() => run('back')} style={btn('#fff', '#475569', `1px solid ${P.border}`)}>Send back to review</button>
                <button disabled={busy || !canAdd} onClick={() => run('redraft')} style={{ ...btn('#fff', P.navy, `1px solid ${P.border}`), opacity: busy || !canAdd ? 0.55 : 1 }}>Save changes</button>
                <button disabled={busy} onClick={() => run('post')} style={btn(P.teal)}>{busy ? 'Posting…' : 'Post'}</button>
              </>}
              {(item.status === 'posted' || item.status === 'excluded') && <button disabled={busy} onClick={() => run('delete')} style={btn('#fff', '#DC2626', `1px solid ${P.border}`)}>Delete</button>}
              {item.status === 'excluded' && <button disabled={busy} onClick={() => run('restore')} style={btn(P.teal)}>Restore for review</button>}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function Note({ children, color, bg }: { children: React.ReactNode; color: string; bg: string }) {
  return <div style={{ background: bg, color, borderRadius: 8, padding: '8px 12px', fontSize: 13, marginBottom: 10, fontFamily: F }}>{children}</div>
}
