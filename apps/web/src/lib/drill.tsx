'use client'

// Clickable figures (user, 2026-12-22): a number opens the sales behind it in the General Report (My Sales for an agent),
// and a page's filters live in its address, so a link can open a page filtered and Back returns to it as it was left.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Role } from '@crm/shared'
import { roleBase } from './roles'

/** Status groups a figure can stand for; the General Report's status filter offers them too. */
export const STATUS_GROUPS: { value: string; label: string }[] = [
  { value: 'APPROVED,FINAL_APPROVED', label: 'All Approved' },
  { value: 'APPROVED,FINAL_APPROVED,PENDING', label: 'Approved and Waiting' },
  { value: 'PENDING,WITH_VERIFIER', label: 'All Pending' },
  { value: 'DISAPPROVED,FINAL_DISAPPROVED,AGENT_REJECTED,VERIFIER_REJECTED', label: 'All Rejected' },
  { value: 'AGENT_REJECTED,VERIFIER_REJECTED', label: 'Rejected by Agent' },
  { value: 'PENDING,APPROVED,DISAPPROVED,FINAL_APPROVED,FINAL_DISAPPROVED', label: 'All Sent' },   // everything the agent did not reject
]
export const [ALL_APPROVED, BOARD_SALES, ALL_PENDING, ALL_REJECTED, BY_AGENT, ALL_SENT] = STATUS_GROUPS.map(g => g.value)

type Q = Record<string, string | number | null | undefined>

/** The sales page a figure opens, with its filters in the address. */
export function salesUrl(user: { role: string } | null | undefined, q: Q) {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(q)) if (v !== '' && v != null) p.set(k, String(v))
  // Dates given and no period: shown as Custom dates
  if ((q.dateFrom || q.dateTo) && !q.period) p.set('period', 'custom')
  return `${roleBase(user)}/${user?.role === Role.AGENT ? 'my-sales' : 'reports'}?${p}`
}

/** A figure that opens its sales; a zero stays plain. */
export function SalesLink({ href, n, children, style }: { href: string; n?: number; children?: React.ReactNode; style?: React.CSSProperties }) {
  if (n === 0) return <>{children ?? n}</>
  // prefetch off: a dashboard shows dozens of these, and each one asked the server for its page up front
  return <Link href={href} prefetch={false} className="mv-drill" title="Open these sales" style={{ color: 'inherit', ...style }} onClick={e => e.stopPropagation()}>{children ?? n}</Link>
}

// Next copies our replaceState into useSearchParams a moment later: an older copy arriving after a newer
// write is skipped, so quick filter changes are never undone
const settled = (qs: string) => qs === new URLSearchParams(window.location.search).toString()

/** State kept in the page's address: read from it when the page opens, written back on every change. */
// The address being opened comes from useSearchParams: during a link's first render window.location is still the old page
export function useUrlState<T extends Record<string, string>>(defaults: T): [T, React.Dispatch<React.SetStateAction<T>>] {
  const url = useSearchParams()
  const read = () => Object.fromEntries(Object.entries(defaults).map(([k, v]) => [k, url.get(k) ?? v])) as T
  const [state, setState] = useState<T>(read)
  const qs = url.toString()
  useEffect(() => {
    if (!settled(qs)) return
    const n = read(); setState(s => (JSON.stringify(s) === JSON.stringify(n) ? s : n))
  }, [qs]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const p = new URLSearchParams(window.location.search)
    for (const [k, v] of Object.entries(state)) { if (v === defaults[k]) p.delete(k); else p.set(k, v) }
    const qs = p.toString(), next = `${window.location.pathname}${qs ? `?${qs}` : ''}`
    if (next !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(null, '', next)
  }, [state]) // eslint-disable-line react-hooks/exhaustive-deps
  return [state, setState]
}

/** One value kept in the address. */
export function useUrlParam<T extends string>(key: string, def: T): [T, (v: T) => void] {
  const [s, set] = useUrlState<Record<string, string>>({ [key]: def })
  return [s[key] as T, (v: T) => set({ [key]: v })]
}

/** One value of any shape kept in the address (strings as they are, the rest as JSON), so Back returns to it. */
export function useKept<T>(key: string, def: T): [T, React.Dispatch<React.SetStateAction<T>>] {
  const enc = (v: T) => (typeof def === 'string' ? (v as string) : JSON.stringify(v))
  const url = useSearchParams()
  const read = (): T => {
    const raw = url.get(key)
    if (raw == null) return def
    if (typeof def === 'string') return raw as T
    try { return JSON.parse(raw) as T } catch { return def }
  }
  const [v, setV] = useState<T>(read)
  const qs = url.toString()
  useEffect(() => {
    if (!settled(qs)) return
    const n = read(); setV(s => (enc(s) === enc(n) ? s : n))
  }, [qs]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const p = new URLSearchParams(window.location.search)
    if (enc(v) === enc(def)) p.delete(key); else p.set(key, enc(v))
    const qs = p.toString(), next = `${window.location.pathname}${qs ? `?${qs}` : ''}`
    if (next !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(null, '', next)
  }, [v]) // eslint-disable-line react-hooks/exhaustive-deps
  return [v, setV]
}
