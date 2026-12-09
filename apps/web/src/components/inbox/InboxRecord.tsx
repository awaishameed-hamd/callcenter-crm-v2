// @ts-nocheck
'use client'

import { useEffect, useState } from 'react'
import { TransactionsTab } from '@/components/accounting/TransactionsTab'
import { PayBillsPanel, DepositPanel } from '@/components/accounting/arPanels'
import { useAccounts, get } from '@/components/accounting/arShared'
import { P } from '@/lib/palette'

// A WhatsApp item recorded on the Accounting screens themselves (user, 2026-12-09), not a separate form:
// Record Transaction prefilled from the suggestion, or straight to Pay Bills or Deposit when the payee
// has open bills (money out) or open invoices or payments waiting (money in). Each screen can switch to
// the others; saving posts it and links the item.

export default function InboxRecord({ item, parties, onClose, onSaved }) {
  const accounts = useAccounts()
  const [view, setView] = useState(null)
  // The floating Refresh button hides while this is open (globals.css)
  useEffect(() => { document.body.dataset.recording = '1'; return () => { delete document.body.dataset.recording } }, [])
  useEffect(() => {
    const out = item.direction === 'payment'
    if (!item.partyId || item.direction === 'journal') { setView('record'); return }
    Promise.all((out ? ['/accounting/open-documents/vendors'] : ['/accounting/undeposited', '/accounting/open-documents/customers']).map(u => get(u)))
      .then(lists => setView(lists.flat().some(d => d.party?.id === item.partyId) ? (out ? 'pay' : 'deposit') : 'record'))
      .catch(() => setView('record'))
  }, [item.id])

  if (!view) return <div style={{ padding: 40, textAlign: 'center', color: P.textMuted, fontSize: 13 }}>Opening…</div>
  const common = { inbox: item, onClose, onSaved, onRecord: () => setView('record') }
  if (view === 'pay') {
    const vendor = item.partyId ? { id: item.partyId, name: parties.find(p => p.id === item.partyId)?.name ?? item.payee, currency: item.currency } : null
    return <PayBillsPanel vendor={vendor} accounts={accounts} {...common} />
  }
  if (view === 'deposit') return <DepositPanel accounts={accounts} parties={parties} {...common} />
  return <TransactionsTab inbox={item} onClose={onClose} onSaved={onSaved} onPayBill={() => setView('pay')} onDeposit={() => setView('deposit')} />
}
