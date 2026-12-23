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
  { key: 'banking',         label: 'Banking' },
  { key: 'tax',             label: 'Tax' },
  { key: 'recurring',       label: 'Recurring' },
  { key: 'imports',         label: 'Imports' },
  { key: 'coa',             label: 'Chart of Accounts' },
  { key: 'classifications', label: 'Classifications' },
  { key: 'gl',              label: 'General Ledger' },
  { key: 'tb',              label: 'Trial Balance' },
  { key: 'reports',         label: 'Reports' },
  { key: 'dimensions',      label: 'Dimensions' },
  { key: 'assets',          label: 'Fixed Assets' },
  { key: 'audit',           label: 'Audit Trail' },
  { key: 'settings',        label: 'Settings' },
]

type Spot = { tab: string; intent: string | null }
type Nav = Spot & { n: number; from: Spot | null; depth: number }   // depth: Accounting steps behind this one, for Back
const START: Nav = { tab: 'home', intent: null, n: 0, from: null, depth: 0 }
const KEY = 'accounting.section'   // per browser tab, like the login, so a refresh stays on the same section
let state: Nav | null = null
const listeners = new Set<() => void>()

function current(): Nav {
  if (state) return state
  let saved: Partial<Nav> | null = null
  try { saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') } catch { /* nothing saved */ }
  const known = !!saved && ACCOUNTING_SECTIONS.some(s => s.key === saved.tab)
  return (state = known ? { tab: saved!.tab!, intent: saved!.intent ?? null, n: 0, from: saved!.from ?? null, depth: 0 } : START)
}

const onAccounting = () => typeof window !== 'undefined' && /\/accounting\/?$/.test(window.location.pathname)
const remember = (s: Nav) => { try { sessionStorage.setItem(KEY, JSON.stringify({ tab: s.tab, intent: s.intent, from: s.from })) } catch { /* storage off: just not remembered */ } }

// Back (the browser's, or the Back button's router.back) to an earlier Accounting step shows that section again
if (typeof window !== 'undefined') window.addEventListener('popstate', e => {
  const a = e.state?.acc
  if (!a || !onAccounting()) return
  state = { tab: a.tab, intent: a.intent ?? null, n: current().n + 1, from: a.from ?? null, depth: a.depth ?? 0 }
  remember(state)
  listeners.forEach(l => l())
})

export function goAccounting(tab: string, intent: string | null = null) {
  const prev = current()
  const from = intent ? { tab: prev.tab, intent: prev.intent } : null
  // On the Accounting page each pick is a history step (same address): the step being left is stamped first
  const step = onAccounting() && (prev.tab !== tab || prev.intent !== intent)
  if (step) {
    const h = window.history.state ?? {}
    if (!h.acc) window.history.replaceState({ ...h, acc: { tab: prev.tab, intent: prev.intent, from: prev.from, depth: prev.depth } }, '')
  }
  state = { tab, intent, n: prev.n + 1, from, depth: step ? prev.depth + 1 : onAccounting() ? prev.depth : 0 }
  if (step) window.history.pushState({ acc: { tab, intent, from, depth: state.depth } }, '')
  remember(state)
  listeners.forEach(l => l())
}

export function useAccountingNav() {
  return useSyncExternalStore(
    l => { listeners.add(l); return () => { listeners.delete(l) } },
    current,
    () => START,   // the server has no sessionStorage; the browser switches to the saved section right after
  )
}
