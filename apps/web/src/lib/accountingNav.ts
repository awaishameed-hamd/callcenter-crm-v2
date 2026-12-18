'use client'

// Which Accounting section is open. The sidebar lists the sections under Accounting; AccountingPage shows the
// one picked. `intent` is what a shortcut opened (a voucher form, a centre screen or a report); `n` changes on
// every pick so the same shortcut works twice in a row; `from` is where that shortcut was, for its Back.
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

type Spot = { tab: string; intent: string | null }
type Nav = Spot & { n: number; from: Spot | null }
const START: Nav = { tab: 'home', intent: null, n: 0, from: null }
const KEY = 'accounting.section'   // per browser tab, like the login, so a refresh stays on the same section
let state: Nav | null = null
const listeners = new Set<() => void>()

function current(): Nav {
  if (state) return state
  let saved: Partial<Nav> | null = null
  try { saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') } catch { /* nothing saved */ }
  const known = !!saved && ACCOUNTING_SECTIONS.some(s => s.key === saved.tab)
  return (state = known ? { tab: saved!.tab!, intent: saved!.intent ?? null, n: 0, from: saved!.from ?? null } : START)
}

export function goAccounting(tab: string, intent: string | null = null) {
  const prev = current()
  const from = intent ? { tab: prev.tab, intent: prev.intent } : null
  state = { tab, intent, n: prev.n + 1, from }
  try { sessionStorage.setItem(KEY, JSON.stringify({ tab, intent, from })) } catch { /* storage off: just not remembered */ }
  listeners.forEach(l => l())
}

export function useAccountingNav() {
  return useSyncExternalStore(
    l => { listeners.add(l); return () => { listeners.delete(l) } },
    current,
    () => START,   // the server has no sessionStorage; the browser switches to the saved section right after
  )
}
