// @ts-nocheck
'use client'
import { CARD_LABEL, CARD_VALUE } from '@/components/ui/PageChrome'

// Home: the welcome banner with shortcuts into every module, then the business at a glance
// (GET /accounting/dashboard): this month against last, a year of income and expenses, what
// customers owe and what is owed to vendors, the banks and the latest transactions.

import { useEffect, useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { P } from './shared'
import { Hero, WaGlyph, AccountingBack } from './scenes'
import { AccountingSearch } from './SearchBar'
import { TransactionsTab } from './TransactionsTab'
import { VoucherView } from './GeneralLedgerTab'
import { usePhone } from '@/hooks/useMediaQuery'
import { get, whole, money, compact, fmtDate, TypeChip, Chip } from './arShared'

const NAVY = P.navyGr, TEAL = P.tealGr, F = "'Aptos', sans-serif"

// ── Module pills with hover-dropdown sub-items ────────────────────────────────
const HOME_MODULES = [
  {
    key: 'whatsapp',
    label: 'WhatsApp',
    grad: 'linear-gradient(135deg, #075E54 0%, #25D366 100%)',
    icon: <WaGlyph size={15} />,
    tab: 'whatsapp',   // opens the inbox straight away, no dropdown (user, 2026-12-05)
    items: [],
  },
  {
    key: 'accounts',
    label: 'Accounts',
    grad: `linear-gradient(135deg, ${P.navyGr} 0%, ${P.tealDk} 100%)`,
    icon: (
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} style={{ width: 16, height: 16 }}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M2 5h16M2 10h16M2 15h10" />
      </svg>
    ),
    items: [
      { label: 'Chart of Accounts', tab: 'coa' },
      { label: 'Classifications',   tab: 'classifications' },
    ],
  },
  {
    key: 'transactions',
    label: 'Record Transaction',
    grad: `linear-gradient(135deg, ${P.tealDk} 0%, ${P.tealGr} 100%)`,
    icon: (
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} style={{ width: 16, height: 16 }}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v9a2 2 0 002 2h8a2 2 0 002-2v-5M16.5 3.5a2.121 2.121 0 013 3L11 15l-4 1 1-4 8.5-8.5z" />
      </svg>
    ),
    items: [
      { label: 'Bank Payment',   tab: 'transactions', formType: 'bank_payment' },
      { label: 'Cash Payment',   tab: 'transactions', formType: 'cash_payment' },
      { label: 'Transfer',       tab: 'transactions', formType: 'transfer'     },
      { label: 'Bank Receipt',   tab: 'transactions', formType: 'bank_receipt' },
      { label: 'Cash Receipt',   tab: 'transactions', formType: 'cash_receipt' },
      { label: 'Journal Entry',  tab: 'transactions', formType: 'journal'      },
      { label: 'Credit / Debit Note', tab: 'transactions', formType: 'credit' },
      { label: 'Bad Debt Write-off', tab: 'transactions', formType: 'writeoff' },
    ],
  },
  {
    key: 'bills',
    label: 'Sales & Purchases',
    grad: `linear-gradient(135deg, #7B3F00 0%, ${P.gold} 100%)`,
    icon: (
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} style={{ width: 16, height: 16 }}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M4 4h12v12H4zM8 4v12M4 8h12" />
      </svg>
    ),
    items: [
      { label: 'Customers',       tab: 'customers' },
      { label: 'New Invoice',     tab: 'customers', formType: 'doc' },
      { label: 'Receive Payment', tab: 'customers', formType: 'receive' },
      { label: 'Deposit',         tab: 'customers', formType: 'deposit' },
      { label: 'Services',        tab: 'customers', formType: 'services' },
      { label: 'Vendors',         tab: 'vendors' },
      { label: 'Enter Bill',      tab: 'vendors', formType: 'doc' },
      { label: 'Pay Bills',       tab: 'vendors', formType: 'pay' },
    ],
  },
  {
    key: 'gl',
    label: 'TB & GL',
    grad: `linear-gradient(135deg, #1565C0 0%, #1E88E5 100%)`,
    icon: (
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} style={{ width: 16, height: 16 }}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M4 4h12v2H4zm0 5h12v2H4zm0 5h7v2H4z" />
      </svg>
    ),
    items: [
      { label: 'General Ledger', tab: 'gl' },
      { label: 'Trial Balance',  tab: 'tb' },
    ],
  },
  {
    key: 'reports',
    label: 'Reports',
    grad: `linear-gradient(135deg, #6A1B9A 0%, #AB47BC 100%)`,
    icon: (
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} style={{ width: 16, height: 16 }}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 17l4-8 4 4 4-6 2 10H3z" />
      </svg>
    ),
    items: [
      { label: 'Profit & Loss',  tab: 'reports', formType: 'pnl' },
      { label: 'Balance Sheet',  tab: 'reports', formType: 'bs' },
      { label: 'AR Ageing',      tab: 'reports', formType: 'ar' },
      { label: 'AP Ageing',      tab: 'reports', formType: 'ap' },
    ],
  },
  {
    key: 'dimensions',
    label: 'Dimensions',
    grad: `linear-gradient(135deg, #BF360C 0%, ${P.red} 100%)`,
    icon: (
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} style={{ width: 16, height: 16 }}>
        <rect x="3" y="3" width="6" height="6" rx="1" /><rect x="11" y="3" width="6" height="6" rx="1" />
        <rect x="3" y="11" width="6" height="6" rx="1" /><rect x="11" y="11" width="6" height="6" rx="1" />
      </svg>
    ),
    items: [
      { label: 'Cost Centres', tab: 'dimensions' },
      { label: 'Locations',    tab: 'dimensions' },
      { label: 'Projects',     tab: 'dimensions' },
    ],
  },
  {
    key: 'assets',
    label: 'Fixed Assets',
    grad: `linear-gradient(135deg, #1B5E20 0%, #43A047 100%)`,
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} style={{ width: 16, height: 16 }}>
        <path strokeLinecap="round" strokeLinejoin="round" d="m21 7.5-9-5.25L3 7.5m18 0-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9" />
      </svg>
    ),
    items: [
      { label: 'Fixed Assets',        tab: 'assets' },
      { label: 'Intangible Assets',   tab: 'assets', formType: 'intangible' },
      { label: 'Investment Property', tab: 'assets', formType: 'investment' },
      { label: 'Movement Schedule',   tab: 'assets', formType: 'schedule' },
    ],
  },
  {
    key: 'settings',
    label: 'Settings',
    grad: 'linear-gradient(135deg, #283593 0%, #5C6BC0 100%)',
    icon: (
      <svg viewBox="0 0 256 256" fill="currentColor" style={{ width: 16, height: 16 }}>
        <path d="M128,80a48,48,0,1,0,48,48A48.05,48.05,0,0,0,128,80Zm0,80a32,32,0,1,1,32-32A32,32,0,0,1,128,160Zm109.94-52.79a8,8,0,0,0-3.89-5.4l-29.83-17-.12-33.62a8,8,0,0,0-2.83-6.08,111.91,111.91,0,0,0-36.72-20.67,8,8,0,0,0-6.46.59L128,41.85,97.88,25a8,8,0,0,0-6.47-.6A112.1,112.1,0,0,0,54.73,45.15a8,8,0,0,0-2.83,6.07l-.15,33.65-29.83,17a8,8,0,0,0-3.89,5.4,106.47,106.47,0,0,0,0,41.56,8,8,0,0,0,3.89,5.4l29.83,17,.12,33.62a8,8,0,0,0,2.83,6.08,111.91,111.91,0,0,0,36.72,20.67,8,8,0,0,0,6.46-.59L128,214.15,158.12,231a7.91,7.91,0,0,0,3.9,1,8.09,8.09,0,0,0,2.57-.42,112.1,112.1,0,0,0,36.68-20.73,8,8,0,0,0,2.83-6.07l.15-33.65,29.83-17a8,8,0,0,0,3.89-5.4A106.47,106.47,0,0,0,237.94,107.21Zm-15,34.91-28.57,16.25a8,8,0,0,0-3,3c-.58,1-1.19,2.06-1.81,3.06a7.94,7.94,0,0,0-1.22,4.21l-.15,32.25a95.89,95.89,0,0,1-25.37,14.3L134,199.13a8,8,0,0,0-3.91-1h-.19c-1.21,0-2.43,0-3.64,0a8.08,8.08,0,0,0-4.1,1l-28.84,16.1A96,96,0,0,1,67.88,201l-.11-32.2a8,8,0,0,0-1.22-4.22c-.62-1-1.23-2-1.8-3.06a8.09,8.09,0,0,0-3-3.06l-28.6-16.29a90.49,90.49,0,0,1,0-28.26L61.67,97.63a8,8,0,0,0,3-3c.58-1,1.19-2.06,1.81-3.06a7.94,7.94,0,0,0,1.22-4.21l.15-32.25a95.89,95.89,0,0,1,25.37-14.3L122,56.87a8,8,0,0,0,4.1,1c1.21,0,2.43,0,3.64,0a8.08,8.08,0,0,0,4.1-1l28.84-16.1A96,96,0,0,1,188.12,55l.11,32.2a8,8,0,0,0,1.22,4.22c.62,1,1.23,2,1.8,3.06a8.09,8.09,0,0,0,3,3.06l28.6,16.29A90.49,90.49,0,0,1,222.9,142.12Z" />
      </svg>
    ),
    tab: 'settings',
    items: [],
  },
]

// ── Small building blocks ─────────────────────────────────────────────────────
const ICON = {
  upload:  'M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 4.5 4.5M12 3v13.5',
  repeat:  'M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99',
  transfer: 'M4 8h13m0 0l-4-4m4 4l-4 4M20 16H7m0 0l4-4m-4 4l4 4',
  income:  'M3 17l6-6 4 4 8-8M15 7h6v6',
  expense: 'M6 3h12v18l-3-2-3 2-3-2-3 2V3zm3 5h6m-6 4h6m-6 4h3',
  profit:  'M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9L12 3z',
  bank:    'M3 10h18M5 10v8m4-8v8m6-8v8m4-8v8M3 21h18M12 3l9 5H3l9-5z',
  tax:     'M6 3h12v18l-3-2-3 2-3-2-3 2V3zm3.5 11.5l5-5M9.5 9.5h.01M14.5 14.5h.01',
  invoice: 'M7 3h7l5 5v13H7V3zm7 0v5h5M10 13h6m-6 4h6',
  credit:  'M7 3h7l5 5v13H7V3zm7 0v5h5M10 14.5h6',
  receive: 'M12 4v12m0 0l-5-5m5 5l5-5M4 20h16',
  deposit: 'M3 10h18M5 10v8m14-8v8M3 21h18M12 3l9 5H3l9-5zm0 9v5',
  bill:    'M6 3h12v18l-3-2-3 2-3-2-3 2V3zm3 5h6m-6 4h6',
  pay:     'M12 20V8m0 0l-5 5m5-5l5 5M4 4h16',
  journal: 'M5 4h11a3 3 0 013 3v13H8a3 3 0 01-3-3V4zm0 13a3 3 0 013-3h11',
  cash:    'M3 7h18v10H3V7zm9 7a2 2 0 100-4 2 2 0 000 4zM6 10v.01M18 14v.01',
  people:  'M16 19v-1a4 4 0 00-4-4H7a4 4 0 00-4 4v1m13-15a3 3 0 010 6m5 9v-1a4 4 0 00-3-3.9M9.5 10a3 3 0 100-6 3 3 0 000 6z',
  ledger:  'M4 5h16M4 10h16M4 15h16M4 20h10',
  scale:   'M12 3v18m-7-4h14M5 7l-3 7a3 3 0 006 0L5 7zm14 0l-3 7a3 3 0 006 0l-3-7zM5 7h14',
  list:    'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  asset:   'M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9',
  clock:   'M12 7v5l3 2m6-2a9 9 0 11-18 0 9 9 0 0118 0z',
}
const Icon = ({ d, size = 20, color = 'currentColor' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" style={{ width: size, height: size }}><path d={d} /></svg>
)

function Card({ title, sub, action, children, style = {} }) {
  return (
    <div style={{ background: '#fff', borderRadius: 14, border: `1px solid ${P.border}`, boxShadow: '0 1px 6px rgba(19,46,87,0.05)', padding: 16, fontFamily: F, minWidth: 0, ...style }}>
      {(title || action) && (
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 800, color: NAVY }}>{title}</h3>
            {sub && <div style={{ fontSize: 11, color: '#64748B', marginTop: 1 }}>{sub}</div>}
          </div>
          {action}
        </div>
      )}
      {children}
    </div>
  )
}
const LinkBtn = ({ onClick, children }) => (
  <button onClick={onClick} style={{ background: 'none', border: 'none', cursor: 'pointer', color: TEAL, fontSize: 12, fontWeight: 700, fontFamily: F, whiteSpace: 'nowrap' }}>{children}</button>
)

function Kpi({ label, value, current, previous, goodUp = true, icon, tone, note, onClick }) {
  const change = previous ? ((current - previous) / Math.abs(previous)) * 100 : null
  const up = change !== null && change >= 0
  const good = change === null ? null : up === goodUp
  return (
    <div onClick={onClick} title={onClick ? 'Open the report' : undefined} style={{ background: '#fff', borderRadius: 14, border: `1px solid ${P.border}`, boxShadow: '0 1px 6px rgba(19,46,87,0.05)', padding: '14px 16px', display: 'flex', gap: 14, alignItems: 'center', fontFamily: F, cursor: onClick ? 'pointer' : 'default' }}>
      <div style={{ width: 46, height: 46, borderRadius: 13, background: tone[1], color: tone[0], display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon d={icon} size={22} /></div>
      <div style={{ minWidth: 0 }}>
        <div style={CARD_LABEL}>{label}</div>
        <div style={{ ...CARD_VALUE, color: NAVY, whiteSpace: 'nowrap' }}>{value}</div>
        <div style={{ fontSize: 11, marginTop: 4, fontWeight: 700, color: good === null ? '#94A3B8' : good ? '#16A34A' : '#DC2626' }}>
          {change === null ? note ?? 'Nothing to compare with last month' : `${up ? '▲' : '▼'} ${Math.abs(change).toFixed(1)}% vs same days last month`}
        </div>
      </div>
    </div>
  )
}

/** Income and expenses for the last 12 months, with a hover read-out per month. */
function TrendChart({ data }) {
  const [hover, setHover] = useState(null)
  const W = 640, H = 230, L = 52, R = 10, T = 14, B = 26
  const values = data.flatMap(d => [d.income, d.expenses])
  const rawMax = Math.max(1, ...values), min = Math.min(0, ...values)
  const step = Math.pow(10, Math.floor(Math.log10(rawMax))) / 2
  const max = Math.ceil(rawMax / step) * step
  const band = (W - L - R) / data.length
  const x = (i) => L + band * (i + 0.5)
  const y = (v) => T + (1 - (v - min) / (max - min)) * (H - T - B)
  const path = (k) => data.map((d, i) => `${i ? 'L' : 'M'}${x(i)},${y(d[k])}`).join(' ')
  const ticks = [0, 1, 2, 3, 4].map(i => min + ((max - min) * i) / 4)
  const month = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' })
  const h = hover !== null ? data[hover] : null
  return (
    <div style={{ position: 'relative' }}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }} onMouseLeave={() => setHover(null)} role="img" aria-label="Income and expenses by month">
        <defs>
          <linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={TEAL} stopOpacity="0.22" /><stop offset="1" stopColor={TEAL} stopOpacity="0" /></linearGradient>
        </defs>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="#EEF1F4" />
            <text x={L - 8} y={y(t) + 3.5} textAnchor="end" fontSize="10" fill="#94A3B8">{compact(t)}</text>
          </g>
        ))}
        <path d={`${path('income')} L${x(data.length - 1)},${y(Math.max(0, min))} L${x(0)},${y(Math.max(0, min))} Z`} fill="url(#trend-fill)" />
        <path d={path('expenses')} fill="none" stroke={P.gold} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        <path d={path('income')} fill="none" stroke={TEAL} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {data.map((d, i) => <text key={d.month} x={x(i)} y={H - 8} textAnchor="middle" fontSize="10" fill={hover === i ? NAVY : '#94A3B8'} fontWeight={hover === i ? 700 : 400}>{month(d.month)}</text>)}
        {h && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="#CBD5E1" strokeDasharray="3 3" />
            <circle cx={x(hover)} cy={y(h.income)} r="4.5" fill={TEAL} stroke="#fff" strokeWidth="2" />
            <circle cx={x(hover)} cy={y(h.expenses)} r="4.5" fill={P.gold} stroke="#fff" strokeWidth="2" />
          </g>
        )}
        {data.map((d, i) => <rect key={i} x={L + band * i} y={T} width={band} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(i)} />)}
      </svg>
      {h && (
        <div style={{ position: 'absolute', top: 6, left: `${(x(hover) / W) * 100}%`, transform: `translateX(${hover > 7 ? '-105%' : '5%'})`, background: '#fff', border: `1px solid ${P.border}`, borderRadius: 10, boxShadow: '0 6px 18px rgba(19,46,87,0.12)', padding: '8px 11px', fontSize: 11.5, pointerEvents: 'none', whiteSpace: 'nowrap', fontFamily: F }}>
          <div style={{ fontWeight: 800, color: NAVY, marginBottom: 3 }}>{new Date(`${h.month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</div>
          <div style={{ color: '#475569' }}><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 4, background: TEAL, marginRight: 6 }} />Income {whole(h.income)}</div>
          <div style={{ color: '#475569' }}><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 4, background: P.gold, marginRight: 6 }} />Expenses {whole(h.expenses)}</div>
          <div style={{ color: h.income - h.expenses >= 0 ? '#16A34A' : '#DC2626', fontWeight: 700, marginTop: 2 }}>Net {whole(h.income - h.expenses)}</div>
        </div>
      )}
    </div>
  )
}

/** QuickBooks' money bar: one strip split in two, with both figures under it. */
function MoneyBar({ title, total, parts }) {
  const sum = parts.reduce((s, p) => s + p.amount, 0)
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <span style={{ fontSize: 11.5, color: '#64748B', fontWeight: 600 }}>{title}</span>
        <span style={{ fontSize: 17, fontWeight: 900, color: NAVY }}>{whole(total)}</span>
      </div>
      <div style={{ display: 'flex', gap: 2, height: 10, borderRadius: 5, overflow: 'hidden', background: '#EEF1F4', margin: '7px 0 6px' }}>
        {sum > 0 && parts.map(p => p.amount > 0 && <div key={p.label} title={`${p.label}: ${whole(p.amount)}`} style={{ width: `${(p.amount / sum) * 100}%`, background: p.color }} />)}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        {parts.map((p, i) => (
          <div key={p.label} style={{ textAlign: i ? 'right' : 'left' }}>
            <div style={{ fontSize: 12.5, fontWeight: 800, color: NAVY }}>{whole(p.amount)}</div>
            <div style={{ fontSize: 10.5, color: '#64748B' }}><span style={{ display: 'inline-block', width: 7, height: 7, borderRadius: 2, background: p.color, marginRight: 4 }} />{p.count} {p.label}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

function Bars({ rows, color, empty }) {
  const max = Math.max(1, ...rows.map(r => r.amount))
  if (!rows.length) return <div style={{ fontSize: 12, color: '#94A3B8', padding: '14px 0' }}>{empty}</div>
  return rows.map(r => (
    <div key={r.name} style={{ marginBottom: 7 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 2 }}>
        <span style={{ color: NAVY, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
        <span style={{ color: NAVY, fontWeight: 800, flexShrink: 0, marginLeft: 8 }}>{whole(r.amount)}</span>
      </div>
      <div style={{ height: 6, borderRadius: 3, background: '#EEF1F4' }}><div style={{ width: `${(r.amount / max) * 100}%`, height: '100%', borderRadius: 3, background: color }} /></div>
    </div>
  ))
}

// Rows on the Home cards are one short line; long text is cut and shows whole on hover (user, 2026-12-19)
const oneLine = { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
const AGE_COLORS = [TEAL, '#D7A520', '#E0892B', '#C25A1F', '#8E1B1B']

// ── Home ──────────────────────────────────────────────────────────────────────
export function HomeTab({ onNavigate }) {
  const { user } = useAuth()
  const [openModule, setOpenModule] = useState(null)
  const [d, setD] = useState(null)
  const load = () => get('/accounting/dashboard').then(setD).catch(() => setD(false))
  useEffect(() => { load() }, [])
  const [entry, setEntry] = useState(null), phone = usePhone()   // an entry picked in the search bar, { edit } or { view }

  const firstName = user?.firstName || user?.displayName?.split(' ')[0] || user?.userCode || 'there'
  const cash = d ? d.banks.filter(b => !b.undeposited).reduce((s, b) => s + b.balance, 0) : 0
  const undeposited = d ? d.banks.filter(b => b.undeposited).reduce((s, b) => s + b.balance, 0) : 0
  const ageTotal = d ? d.receivablesAgeing.reduce((s, b) => s + b.amount, 0) : 0
  const go = (tab, intent) => onNavigate(tab, intent)

  // Every common job one click away, grouped by colour: customers, vendors, vouchers, ledgers and reports
  const SHORTCUTS = [
    ['New invoice', ICON.invoice, 'customers', 'doc', 0], ['Receive payment', ICON.receive, 'customers', 'receive', 0],
    ['Deposit', ICON.deposit, 'customers', 'deposit', 0], ['Customers', ICON.people, 'customers', null, 0],
    ['Enter bill', ICON.bill, 'vendors', 'doc', 1], ['Pay bills', ICON.pay, 'vendors', 'pay', 1], ['Vendors', ICON.people, 'vendors', null, 1],
    // Bank before cash, Transfer after Cash payment, Credit memo just before the General ledger (user, 2026-12-19)
    ['Bank payment', ICON.pay, 'transactions', 'bank_payment', 2], ['Cash payment', ICON.cash, 'transactions', 'cash_payment', 2],
    ['Transfer', ICON.transfer, 'transactions', 'transfer', 2],
    ['Bank receipt', ICON.receive, 'transactions', 'bank_receipt', 2], ['Cash receipt', ICON.cash, 'transactions', 'cash_receipt', 2],
    ['Banking', ICON.bank, 'banking', null, 2], ['Journal entry', ICON.journal, 'transactions', 'journal', 2], ['Credit note', ICON.credit, 'transactions', 'credit', 2], ['Write-off', ICON.credit, 'transactions', 'writeoff', 2],
    ['General ledger', ICON.ledger, 'gl', null, 3], ['Trial balance', ICON.scale, 'tb', null, 3], ['Chart of accounts', ICON.list, 'coa', null, 3],
    ['Fixed assets', ICON.asset, 'assets', null, 3], ['Tax', ICON.tax, 'tax', null, 3], ['Recurring', ICON.repeat, 'recurring', null, 3], ['Imports', ICON.upload, 'imports', null, 3], ['Audit trail', ICON.clock, 'audit', null, 3],
    ['Profit and loss', ICON.income, 'reports', 'pnl', 4], ['Balance sheet', ICON.scale, 'reports', 'bs', 4],
    ['AR ageing', ICON.clock, 'reports', 'ar', 4], ['AP ageing', ICON.clock, 'reports', 'ap', 4],
  ]
  const TONES = [[TEAL, '#E0F2F4'], ['#B7791F', '#FBF0D6'], [NAVY, '#E3E9F3'], ['#1565C0', '#E3EEFB'], ['#7B2D8E', '#F1E4F5']]

  // A friendly line for the time of day (morning 5 to 12, afternoon to 17, evening to 21, then night); the pair alternates by date
  const now = new Date(), hr = now.getHours()
  const slot = hr >= 5 && hr < 12 ? 0 : hr >= 12 && hr < 17 ? 1 : hr >= 17 && hr < 21 ? 2 : 3
  const greeting = [
    ["Good morning! Grab a cup of coffee and let's get the books in order.", 'Good morning! Fresh day, fresh ledger. Coffee first, then the numbers.'],
    ['Good afternoon! Keep it rolling, every entry now makes month end easier.', "Good afternoon! Time for a quick cup of chai, then let's clear what's pending."],
    ["Good evening! Let's wrap up today's entries and close the day balanced.", 'Good evening! Almost done. One last look and the books are set for tomorrow.'],
    ['Working late? Here is everything at a glance, so you can call it a night soon.', 'Still up? The books can wait till morning, but here is where they stand.'],
  ][slot][now.getDate() % 2]

  if (entry?.edit) return <TransactionsTab voucher={entry.edit} onClose={() => setEntry(null)} onSaved={() => { setEntry(null); load() }} />
  return (
    <div className="pb-4" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {entry?.view && <VoucherView v={entry.view} onClose={() => setEntry(null)} />}

      {/* ── Welcome on the desk scene, with the module pills ── */}
      <Hero scene="desk" height={240}>
        {/* The search bar sits in the middle of the title's row (user, 2026-12-25); on a phone under it */}
        <div style={{ position: 'relative', display: 'grid', gridTemplateColumns: phone ? '1fr auto' : '1fr minmax(0, 560px) 1fr', columnGap: 16, alignItems: 'center' }}>
          <h1 style={{ margin: 0, minHeight: 52, display: 'flex', alignItems: 'center', fontFamily: "'Faster One', cursive", fontSize: 26, fontWeight: 400, textTransform: 'uppercase', color: TEAL, lineHeight: 1.15, whiteSpace: phone ? undefined : 'nowrap' }}>
            Welcome, {firstName}!
          </h1>
          {!phone && <AccountingSearch onEntry={setEntry} />}
          <div style={{ justifySelf: 'end' }}><AccountingBack clear /></div>
          {phone && <AccountingSearch onEntry={setEntry} />}
        </div>
        <p style={{ margin: '2px 0 0', fontSize: 12, color: P.muted }}>
          {now.toLocaleDateString('en-PK', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
        </p>
        <p style={{ margin: '6px 0 16px', fontSize: 13.5, fontWeight: 600, color: NAVY }}>{greeting}</p>

        <div className="flex flex-wrap gap-2.5" style={{ maxWidth: 690 }}>
          {HOME_MODULES.map(m => (
            <div key={m.key} className="relative" style={{ paddingBottom: 8 }}
              onMouseEnter={() => setOpenModule(m.key)} onMouseLeave={() => setOpenModule(null)}>
              <button className="flex items-center gap-2 px-4 py-2 rounded-full font-semibold text-xs transition-all"
                onClick={m.tab ? () => onNavigate(m.tab) : undefined}
                style={{ background: m.grad, color: '#fff', boxShadow: '0 1px 4px rgba(0,0,0,0.18)', letterSpacing: '0.02em' }}>
                {m.icon}
                {m.label}
                {m.items.length > 0 && (
                  <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={2} style={{ width: 10, height: 10, opacity: 0.7 }}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M2 4l4 4 4-4" />
                  </svg>
                )}
              </button>
              {openModule === m.key && m.items.length > 0 && (
                <div className="absolute top-full left-1/2 z-50 bg-white rounded-xl shadow-2xl border overflow-hidden"
                  style={{ borderColor: P.border, minWidth: 170, transform: 'translateX(-50%)' }}>
                  {m.items.map((item, idx) => (
                    <button key={item.label}
                      onClick={() => { onNavigate(item.tab, item.formType); setOpenModule(null) }}
                      className="w-full text-left px-4 py-2.5 text-xs font-semibold transition-colors hover:bg-teal-50"
                      style={{ color: P.text, borderTop: idx > 0 ? `1px solid ${P.border}` : 'none' }}>
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </Hero>

      {/* ── Shortcuts, straight on the page ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: '14px 8px', padding: '4px 0 6px' }}>
        {SHORTCUTS.map(([label, icon, tab, intent, tone]) => (
          <button key={label} onClick={() => go(tab, intent)}
            style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: 2, fontFamily: F }}
            onMouseEnter={e => { e.currentTarget.firstChild.style.transform = 'translateY(-3px)'; e.currentTarget.firstChild.style.boxShadow = '0 8px 18px rgba(19,46,87,0.16)' }}
            onMouseLeave={e => { e.currentTarget.firstChild.style.transform = 'none'; e.currentTarget.firstChild.style.boxShadow = '0 2px 8px rgba(19,46,87,0.08)' }}>
            <span style={{ width: 50, height: 50, borderRadius: 16, background: '#fff', color: TONES[tone][0], display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'transform .15s, box-shadow .15s', boxShadow: '0 2px 8px rgba(19,46,87,0.08)', border: `1px solid ${TONES[tone][1]}` }}>
              <span style={{ width: 36, height: 36, borderRadius: 11, background: TONES[tone][1], display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon d={icon} /></span>
            </span>
            <span style={{ fontSize: 11, fontWeight: 700, color: NAVY, textAlign: 'center', lineHeight: 1.2 }}>{label}</span>
          </button>
        ))}
      </div>

      {d === false && <Card><div style={{ fontSize: 13, color: '#B91C1C' }}>The figures could not be loaded. Refresh to try again.</div></Card>}
      {d === null && <Card><div style={{ fontSize: 13, color: '#94A3B8' }}>Loading the figures…</div></Card>}

      {d && (
        <>
          {/* ── This month ── */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 14 }}>
            <Kpi onClick={() => go('reports', 'pnl')} label="Income this month" value={whole(d.pnl.income)} current={d.pnl.income} previous={d.lastMonth.income} icon={ICON.income} tone={[TEAL, '#E0F2F4']} />
            <Kpi onClick={() => go('reports', 'pnl')} label="Expenses this month" value={whole(d.pnl.expenses)} current={d.pnl.expenses} previous={d.lastMonth.expenses} goodUp={false} icon={ICON.expense} tone={['#B7791F', '#FBF0D6']} />
            <Kpi onClick={() => go('reports', 'pnl')} label="Net profit this month" value={whole(d.pnl.net)} current={d.pnl.net} previous={d.lastMonth.net} icon={ICON.profit} tone={['#7B2D8E', '#F1E4F5']} />
            <Kpi onClick={() => go('reports', 'bs')} label="Cash and bank" value={whole(cash)} icon={ICON.bank} tone={[NAVY, '#E8EEF7']}
              note={undeposited > 0 ? `Plus ${whole(undeposited)} not yet deposited` : `${d.banks.filter(b => !b.undeposited).length} accounts`} />
          </div>

          {/* ── Year trend and quick actions ── */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
            <Card title="Income and expenses" sub="Last 12 months, in rupees" style={{ flex: '2 1 520px' }}
              action={<div style={{ display: 'flex', gap: 12, fontSize: 11.5, color: '#475569' }}>
                <span><span style={{ display: 'inline-block', width: 14, height: 3, borderRadius: 2, background: TEAL, marginRight: 5, verticalAlign: 'middle' }} />Income</span>
                <span><span style={{ display: 'inline-block', width: 14, height: 3, borderRadius: 2, background: P.gold, marginRight: 5, verticalAlign: 'middle' }} />Expenses</span>
              </div>}>
              <TrendChart data={d.trend} />
            </Card>
            <Card title="Receivables ageing" sub="Open invoices by days past due" style={{ flex: '1 1 300px' }} action={<LinkBtn onClick={() => go('reports', 'ar')}>Full report</LinkBtn>}>
              <div style={{ display: 'flex', gap: 2, height: 14, borderRadius: 7, overflow: 'hidden', background: '#EEF1F4', marginBottom: 12 }}>
                {ageTotal > 0 && d.receivablesAgeing.map((b, i) => b.amount > 0 && <div key={b.bucket} title={`${b.bucket}: ${whole(b.amount)}`} style={{ width: `${(b.amount / ageTotal) * 100}%`, background: AGE_COLORS[i] }} />)}
              </div>
              {d.receivablesAgeing.map((b, i) => (
                <div key={b.bucket} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, padding: '3px 0' }}>
                  <span style={{ width: 9, height: 9, borderRadius: 3, background: AGE_COLORS[i], flexShrink: 0 }} />
                  <span style={{ flex: 1, color: '#475569' }}>{b.bucket}</span>
                  <span style={{ color: '#94A3B8', width: 42, textAlign: 'right' }}>{ageTotal ? `${Math.round((b.amount / ageTotal) * 100)}%` : ''}</span>
                  <span style={{ fontWeight: 800, color: NAVY, width: 120, textAlign: 'right' }}>{whole(b.amount)}</span>
                </div>
              ))}
            </Card>
          </div>

          {/* ── Receivables and payables ── */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14 }}>
            <Card title="Invoices" sub="What customers owe, and what came in" action={<LinkBtn onClick={() => go('customers')}>Open customers</LinkBtn>}>
              <MoneyBar title="Unpaid" total={d.invoices.overdue.amount + d.invoices.notDue.amount}
                parts={[{ label: 'overdue', ...d.invoices.overdue, color: '#E5484D' }, { label: 'not due yet', ...d.invoices.notDue, color: '#CBD5E1' }]} />
              <MoneyBar title="Paid, last 30 days" total={d.invoices.paid.amount}
                parts={[{ label: 'not deposited', ...d.invoices.undeposited, color: '#A78BFA' }, { label: 'deposited', ...d.invoices.deposited, color: TEAL }]} />
            </Card>
            <Card title="Bills" sub="What we owe vendors, and what went out" action={<LinkBtn onClick={() => go('vendors')}>Open vendors</LinkBtn>}>
              <MoneyBar title="Unpaid" total={d.bills.overdue.amount + d.bills.notDue.amount}
                parts={[{ label: 'overdue', ...d.bills.overdue, color: '#E5484D' }, { label: 'not due yet', ...d.bills.notDue, color: '#CBD5E1' }]} />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', borderTop: `1px solid ${P.border}`, paddingTop: 10 }}>
                <span style={{ fontSize: 11.5, color: '#64748B', fontWeight: 600 }}>Paid, last 30 days</span>
                <span style={{ fontSize: 17, fontWeight: 900, color: '#16A34A' }}>{whole(d.bills.paid.amount)}</span>
              </div>
              <div style={{ fontSize: 10.5, color: '#94A3B8', textAlign: 'right' }}>{d.bills.paid.count} payments</div>
            </Card>
            <Card title="Bank and cash accounts" sub="Balances in the books" action={<LinkBtn onClick={() => go('customers', 'deposit')}>Make a deposit</LinkBtn>}>
              {!d.banks.length && <div style={{ fontSize: 12, color: '#94A3B8' }}>No bank or cash accounts yet. Add them in the chart of accounts.</div>}
              {d.banks.map(b => (
                <div key={b.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 0', borderBottom: `1px solid ${P.border}60` }}>
                  <span style={{ width: 22, height: 22, borderRadius: 7, background: b.undeposited ? '#EDE9FE' : '#E8EEF7', color: b.undeposited ? '#5B21B6' : NAVY, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon d={b.undeposited ? ICON.receive : ICON.bank} size={13} /></span>
                  <div title={b.name} style={{ ...oneLine, fontSize: 12.5, fontWeight: 700, color: NAVY }}>
                    {b.name}{b.undeposited && <span style={{ fontSize: 10.5, fontWeight: 400, color: '#94A3B8' }}> waiting for a deposit</span>}
                  </div>
                  <span style={{ fontSize: 12.5, whiteSpace: 'nowrap', fontWeight: 800, color: b.balance < 0 ? '#DC2626' : NAVY }}>{whole(b.balance)}</span>
                </div>
              ))}
            </Card>
          </div>

          {/* ── Customers, expenses, latest entries ── */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14 }}>
            <Card title="Top customers" sub="Invoiced this year">
              <Bars rows={d.topCustomers} color={TEAL} empty="No invoices this year yet." />
            </Card>
            <Card title="Where the money went" sub="Biggest expenses this month" action={<LinkBtn onClick={() => go('reports', 'pnl')}>Profit and loss</LinkBtn>}>
              <Bars rows={d.topExpenses} color={P.gold} empty="No expenses this month yet." />
            </Card>
            <Card title="Recent activity" sub="The latest entries in the books" action={<LinkBtn onClick={() => go('gl')}>General ledger</LinkBtn>}>
              {!d.recent.length && <div style={{ fontSize: 12, color: '#94A3B8' }}>Nothing recorded yet. Start with an invoice or a bill.</div>}
              <div>
                {d.recent.map(v => (
                  <div key={v.id} title={[v.number, v.party, fmtDate(v.date), v.memo].filter(Boolean).join(', ')} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 0', borderBottom: `1px solid ${P.border}60`, opacity: v.status === 'reversed' ? 0.55 : 1 }}>
                    <span style={{ width: 88, flexShrink: 0, display: 'flex' }}><TypeChip type={v.type} /></span>
                    <div style={{ ...oneLine, fontSize: 12, fontWeight: 700, color: NAVY }}>
                      {v.number}<span style={{ fontSize: 11, fontWeight: 400, color: '#64748B' }}>{v.party ? `  ${v.party},` : ' '} {fmtDate(v.date).replace(/ \d{4}$/, '')}{v.memo ? `, ${v.memo}` : ''}</span>
                    </div>
                    {v.status === 'reversed' && <Chip>Voided</Chip>}
                    <span style={{ fontSize: 12.5, fontWeight: 800, color: NAVY, whiteSpace: 'nowrap' }}>{money(v.total || 0, v.currency)}</span>
                  </div>
                ))}
              </div>
            </Card>
          </div>

        </>
      )}
    </div>
  )
}
