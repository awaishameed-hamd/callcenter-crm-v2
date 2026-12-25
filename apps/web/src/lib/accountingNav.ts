'use client'

// Which Accounting section is open. The sidebar lists the sections under Accounting; AccountingPage shows the
// one picked. `intent` is what a shortcut opened (a voucher form, a centre screen or a report); `n` changes on
// every pick so the same shortcut works twice in a row; `from` is where that shortcut was, for its Back.
import { useSyncExternalStore } from 'react'

// Imports and Audit Trail are pages of Settings (user, 2026-12-25)
export const ACCOUNTING_SECTIONS = [
  { key: 'home',            label: 'Home' },
  { key: 'whatsapp',        label: 'WhatsApp Inbox' },
  { key: 'customers',       label: 'Customers' },
  { key: 'vendors',         label: 'Vendors' },
  { key: 'transactions',    label: 'Record Transaction' },
  { key: 'banking',         label: 'Banking' },
  { key: 'tax',             label: 'Sales Tax' },
  { key: 'withholding',     label: 'Withholding Tax' },
  { key: 'recurring',       label: 'Recurring' },
  { key: 'coa',             label: 'Chart of Accounts' },
  { key: 'classifications', label: 'Classifications' },
  { key: 'gl',              label: 'General Ledger' },
  { key: 'tb',              label: 'Trial Balance' },
  { key: 'reports',         label: 'Reports' },
  { key: 'dimensions',      label: 'Dimensions' },
  { key: 'assets',          label: 'Fixed Assets' },
  { key: 'settings',        label: 'Settings' },
]

/** The sections the submenu lists, in the order saved in Accounting Settings, and those taken off it. One added to the CRM later shows at the end. */
type SavedMenu = { menu?: string[]; menuHidden?: string[] }
export function accountingMenu(s: SavedMenu | null) {
  const order = s?.menu ?? [], off = s?.menuHidden ?? []
  // Withholding Tax was a part of Tax, so in an order saved before it was split off it stands right after it
  const at = (key: string) => (order.includes(key) ? order.indexOf(key) : key === 'withholding' && order.includes('tax') ? order.indexOf('tax') + 0.5 : order.length)
  return { shown: ACCOUNTING_SECTIONS.filter(x => !off.includes(x.key)).sort((a, b) => at(a.key) - at(b.key)), hidden: ACCOUNTING_SECTIONS.filter(x => off.includes(x.key)) }
}
let savedMenu: SavedMenu | null = null   // set by the sidebar when it loads and by Accounting Settings on a save
export const setAccountingMenu = (s: SavedMenu) => { savedMenu = s; listeners.forEach(l => l()) }
export const useAccountingMenu = () => accountingMenu(useSyncExternalStore(subscribe, () => savedMenu, () => null)).shown

/** The month the financial year starts in, from Accounting Settings (loadAccSettings): "This year" on every report goes by it */
export const fiscal = { month: 1 }
/** The first day of the financial year a date falls in */
export const yearStart = (d: string) => `${Number(d.slice(0, 4)) - (Number(d.slice(5, 7)) < fiscal.month ? 1 : 0)}-${String(fiscal.month).padStart(2, '0')}-01`

type Spot = { tab: string; intent: string | null }
type Nav = Spot & { n: number; from: Spot | null; depth: number }   // depth: Accounting steps behind this one, for Back
/** Imports and Audit Trail were sections of their own: anything still asking for one gets its page in Settings. */
const spot = (tab: string, intent: string | null): Spot => (tab === 'imports' || tab === 'audit' ? { tab: 'settings', intent: tab } : { tab, intent })
const START: Nav = { tab: 'home', intent: null, n: 0, from: null, depth: 0 }
const KEY = 'accounting.section'   // per browser tab, like the login, so a refresh stays on the same section
let state: Nav | null = null
const listeners = new Set<() => void>()
function subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l) } }

function current(): Nav {
  if (state) return state
  let saved: Partial<Nav> | null = null
  try { saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') } catch { /* nothing saved */ }
  const at = spot(saved?.tab ?? '', saved?.intent ?? null), known = ACCOUNTING_SECTIONS.some(s => s.key === at.tab)
  return (state = known ? { ...at, n: 0, from: saved!.from ?? null, depth: 0 } : START)
}

const onAccounting = () => typeof window !== 'undefined' && /\/accounting\/?$/.test(window.location.pathname)
const remember = (s: Nav) => { try { sessionStorage.setItem(KEY, JSON.stringify({ tab: s.tab, intent: s.intent, from: s.from })) } catch { /* storage off: just not remembered */ } }

// Back (the browser's, or the Back button's router.back) to an earlier Accounting step shows that section again
if (typeof window !== 'undefined') window.addEventListener('popstate', e => {
  const a = e.state?.acc
  if (!a || !onAccounting()) return
  state = { ...spot(a.tab, a.intent ?? null), n: current().n + 1, from: a.from ?? null, depth: a.depth ?? 0 }
  remember(state)
  listeners.forEach(l => l())
})

export function goAccounting(to: string, what: string | null = null) {
  const { tab, intent } = spot(to, what)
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
    subscribe,
    current,
    () => START,   // the server has no sessionStorage; the browser switches to the saved section right after
  )
}
