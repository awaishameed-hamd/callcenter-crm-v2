'use client'

// Which Accounting section is open. The sidebar lists the sections under Accounting; AccountingPage shows the
// one picked. `intent` is what a shortcut opened (a voucher form, a centre screen or a report); `n` changes on
// every pick so the same shortcut works twice in a row.
import { useSyncExternalStore } from 'react'

export const ACCOUNTING_SECTIONS = [
  { key: 'home',            label: 'Home' },
  { key: 'whatsapp',        label: 'WhatsApp Inbox' },
  { key: 'customers',       label: 'Customers' },
  { key: 'vendors',         label: 'Vendors' },
  { key: 'transactions',    label: 'Record Transaction' },
  { key: 'coa',             label: 'Chart of Accounts' },
  { key: 'classifications', label: 'Classifications' },
  { key: 'gl',              label: 'General Ledger' },
  { key: 'tb',              label: 'Trial Balance' },
  { key: 'reports',         label: 'Reports' },
  { key: 'dimensions',      label: 'Dimensions' },
]

let state: { tab: string; intent: string | null; n: number } = { tab: 'home', intent: null, n: 0 }
const listeners = new Set<() => void>()

export function goAccounting(tab: string, intent: string | null = null) {
  state = { tab, intent, n: state.n + 1 }
  listeners.forEach(l => l())
}

export function useAccountingNav() {
  return useSyncExternalStore(
    l => { listeners.add(l); return () => { listeners.delete(l) } },
    () => state,
    () => state,
  )
}
