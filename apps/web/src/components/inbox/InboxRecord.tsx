// @ts-nocheck
'use client'

import { useEffect, useState } from 'react'
import { TransactionsTab, FORM_OF } from '@/components/accounting/TransactionsTab'
import { PayBillsPanel, DepositPanel } from '@/components/accounting/arPanels'
import { useAccounts, get, post, errText } from '@/components/accounting/arShared'
import { P } from '@/lib/palette'
import ConfirmPermanent from './ConfirmPermanent'

// A WhatsApp item recorded on the Accounting screens themselves (user, 2026-12-09), not a separate form:
// Record Transaction prefilled from the suggestion, or straight to Pay Bills or Deposit when the payee
// has open bills (money out) or open invoices or payments waiting (money in). Each screen can switch to
// the others; saving posts it and links the item. Every status opens here (user, 2026-12-11): an excluded
// item is recorded the same way, and a posted one opens on Record Transaction with its voucher to edit.
// Pay Bills and Deposit entries are not edited in place: they are reopened (voucher out, back to review).

export default function InboxRecord({ item, parties, onClose, onSaved, onReopened }) {
  const accounts = useAccounts()
  const [view, setView] = useState(null)
  const [voucher, setVoucher] = useState(null)
  // The floating Refresh button hides while this is open (globals.css)
  useEffect(() => { document.body.dataset.recording = '1'; return () => { delete document.body.dataset.recording } }, [])
  useEffect(() => {
    if (item.status === 'posted' && item.voucherId) {
      get(`/accounting/vouchers/${item.voucherId}`)
        .then(v => { setVoucher(v); setView(FORM_OF[v.voucherType] ? 'record' : 'reopen') })
        .catch(e => setView({ error: errText(e, 'Could not open the voucher.') }))
      return
    }
    const out = item.direction === 'payment'
    if (!item.partyId || item.direction === 'journal' || item.direction === 'transfer') { setView('record'); return }
    Promise.all((out ? ['/accounting/open-documents/vendors'] : ['/accounting/undeposited', '/accounting/open-documents/customers']).map(u => get(u)))
      .then(lists => setView(lists.flat().some(d => d.party?.id === item.partyId) ? (out ? 'pay' : 'deposit') : 'record'))
      .catch(() => setView('record'))
  }, [item.id])

  if (!view) return <div style={{ padding: 40, textAlign: 'center', color: P.textMuted, fontSize: 13 }}>Opening…</div>
  if (view.error) return <div style={{ padding: 40, textAlign: 'center', color: '#B91C1C', fontSize: 13 }}>{view.error}</div>
  if (view === 'reopen') {
    const screen = voucher.voucherType === 'DEP' ? 'Deposit' : 'Pay Bills'
    return (
      <ConfirmPermanent title={`Edit ${screen} Entry`} label="Yes, Edit" name={`${voucher.voucherNumber}, recorded on ${screen}`} onClose={onClose}
        onConfirm={async () => onReopened(await post(`/inbox/${item.id}/reopen`))}>
        To change it, <span className="font-semibold text-red-600">{voucher.voucherNumber} is permanently deleted</span> from Accounting and the entry opens on {screen} to record again. Are you sure?
      </ConfirmPermanent>
    )
  }
  const common = { inbox: item, onClose, onSaved, onRecord: () => setView('record') }
  if (view === 'pay') {
    const vendor = item.partyId ? { id: item.partyId, name: parties.find(p => p.id === item.partyId)?.name ?? item.payee, currency: item.currency } : null
    return <PayBillsPanel vendor={vendor} accounts={accounts} {...common} />
  }
  if (view === 'deposit') return <DepositPanel accounts={accounts} parties={parties} {...common} />
  return <TransactionsTab inbox={item} voucher={voucher} onClose={onClose} onSaved={onSaved} onPayBill={() => setView('pay')} onDeposit={() => setView('deposit')} />
}
