// @ts-nocheck
'use client'

// Customers and Vendors centres, QuickBooks style. The overview has a photo banner with the main actions,
// the money bar as cards, every customer (or vendor), what needs attention and the open documents.
// Opening one shows their account: profile, figures, transactions and a statement.

import { useCallback, useEffect, useState } from 'react'
import DataTable from '@/components/ui/DataTable'
import StyledSelect from '@/components/ui/StyledSelect'
import { usePhone } from '@/hooks/useMediaQuery'
import { pencilBtn, pencilIcon } from '@/components/invoices/invoiceShared'
import { P } from '@/lib/palette'
import { FilterBar, FilterSearch, FilterPills, FilterSep, FilterDate, FilterButton, PILL_BOX, pillBtn, CARD_LABEL, CARD_VALUE } from '@/components/ui/PageChrome'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'
import { Hero } from './scenes'
import { AccHeader } from './shared'
import { NAVY, TEAL, F, fmtDate, get, post, del, errText, money, todayPk, whole, termsLabel, TypeChip, TYPE_LABEL, StatusChip, Chip, Panel, Field, useAccounts, PartyModal } from './arShared'
import { DocumentPanel, ReceivePaymentPanel, CreditMemoPanel, ApplyCreditPanel, PayBillsPanel, DepositPanel } from './arPanels'
import { ServicesPanel } from './DimensionsTab'
import { useKept } from '@/lib/drill'
import { PapersPanel, usePaperActions, statementPaper, buildPdf, PRINTABLE } from './papers'

const SIDE = {
  customer: { path: 'customers', title: 'Customers', who: 'customer', doc: 'invoice', docs: 'invoices' },
  vendor:   { path: 'vendors',   title: 'Vendors',   who: 'vendor',   doc: 'bill',    docs: 'bills' },
}

const I = {
  quote: 'M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 00-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25z',
  alert: 'M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z',
  clock: 'M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z',
  tray: 'M2.25 13.5h3.86a2.25 2.25 0 012.012 1.244l.256.512a2.25 2.25 0 002.013 1.244h3.218a2.25 2.25 0 002.013-1.244l.256-.512a2.25 2.25 0 012.013-1.244h3.859m-19.5.338V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18v-4.162c0-.224-.034-.447-.1-.661L19.24 5.338a2.25 2.25 0 00-2.15-1.588H6.911a2.25 2.25 0 00-2.15 1.588L2.35 13.177a2.25 2.25 0 00-.1.661z',
  bank: 'M12 21v-8.25M15.75 21v-8.25M8.25 21v-8.25M3 9l9-6 9 6m-1.5 12V10.332A48.36 48.36 0 0012 9.75c-2.551 0-5.056.2-7.5.582V21M3 21h18M12 6.75h.008v.008H12V6.75z',
  check: 'M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
  doc: 'M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z',
  cash: 'M2.25 18.75a60.07 60.07 0 0115.797 2.101c.727.198 1.453-.342 1.453-1.096V18.75M3.75 4.5v.75A.75.75 0 013 6h-.75m0 0v-.375c0-.621.504-1.125 1.125-1.125H20.25M2.25 6v9m18-10.5v.75c0 .414.336.75.75.75h.75m-1.5-1.5h.375c.621 0 1.125.504 1.125 1.125v9.75c0 .621-.504 1.125-1.125 1.125h-.375m1.5-1.5H21a.75.75 0 00-.75.75v.75m0 0H3.75m0 0h-.375a1.125 1.125 0 01-1.125-1.125V15m1.5 1.5v-.75A.75.75 0 003 15h-.75M15 10.5a3 3 0 11-6 0 3 3 0 016 0zm3 0h.008v.008H18V10.5zm-12 0h.008v.008H6V10.5z',
  userPlus: 'M19 7.5v3m0 0v3m0-3h3m-3 0h-3m-2.25-4.125a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zM4 19.235v-.11a6.375 6.375 0 0112.75 0v.109A12.318 12.318 0 0110.374 21c-2.331 0-4.512-.645-6.374-1.766z',
  back: 'M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18',
  chevron: 'M8.25 4.5l7.5 7.5-7.5 7.5',
  stack: 'M6.429 9.75L2.25 12l4.179 2.25m0-4.5l5.571 3 5.571-3m-11.142 0L2.25 7.5 12 2.25l9.75 5.25-4.179 2.25m0 0L21.75 12l-4.179 2.25m0 0l4.179 2.25L12 21.75 2.25 16.5l4.179-2.25m11.142 0l-5.571 3-5.571-3',
  search: 'm21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z',
}
const Ico = ({ d, size = 18, width = 1.8 }) => (
  <svg width={size} height={size} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={width} style={{ flexShrink: 0 }}><path strokeLinecap="round" strokeLinejoin="round" d={d} /></svg>
)

const card = { background: '#fff', borderRadius: 16, border: '1px solid #E6EAF0', boxShadow: '0 4px 16px rgba(19,46,87,0.06)' }
const small = (bg) => ({ padding: '0 9px', height: 22, borderRadius: 7, border: 'none', background: bg, color: '#fff', cursor: 'pointer', fontSize: 11, fontWeight: 700, fontFamily: F, whiteSpace: 'nowrap' })
// White button on the teal next-step card
const heroBtn = {
  display: 'inline-flex', alignItems: 'center', gap: 7, padding: '9px 16px', borderRadius: 12, cursor: 'pointer', fontSize: 12.5, fontWeight: 700, fontFamily: F, whiteSpace: 'nowrap',
  background: '#fff', color: NAVY, border: '1px solid #fff', boxShadow: '0 4px 14px rgba(0,0,0,0.18)',
}
const lightBtn = (primary) => ({
  display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 11, cursor: 'pointer', fontSize: 12.5, fontWeight: 700, fontFamily: F, whiteSpace: 'nowrap',
  ...(primary ? { background: `linear-gradient(135deg, ${TEAL}, #0E5F6E)`, color: '#fff', border: '1px solid transparent', backgroundOrigin: 'border-box', boxShadow: '0 4px 12px rgba(30,132,150,0.28)' } : { background: '#fff', color: NAVY, border: '1px solid #DCE2EA' }),
})

const AVATAR_TONES = [TEAL, NAVY, '#B7791F', '#7B2D8E', '#1565C0', '#0E7C66']
const initials = (name = '') => name.trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?'
function Avatar({ name, size = 38, ring }) {
  const tone = AVATAR_TONES[[...(name || '')].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR_TONES.length]
  return (
    <span style={{ width: size, height: size, flexShrink: 0, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: `linear-gradient(135deg, ${tone}, ${tone}CC)`, color: '#fff', fontWeight: 800, fontSize: size * 0.36, fontFamily: F, letterSpacing: '0.02em', ...(ring ? { border: '4px solid #fff', boxShadow: '0 6px 18px rgba(19,46,87,0.18)' } : {}) }}>
      {initials(name)}
    </span>
  )
}

function Card({ title, sub, right, children, style = {} }) {
  return (
    <section style={{ ...card, padding: 18, minWidth: 0, ...style }}>
      {(title || right) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 140 }}>
            <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 800, color: NAVY, fontFamily: F }}>{title}</h3>
            {sub && <p style={{ margin: '2px 0 0', fontSize: 11.5, color: '#132E57' }}>{sub}</p>}
          </div>
          {right}
        </div>
      )}
      {children}
    </section>
  )
}

/** A money figure on a white card with a tinted icon. Clicking it filters, or opens the screen it names. */
function Kpi({ icon, label, value, note, tone, active, onClick }) {
  const [fg, bg] = tone
  return (
    <button onClick={onClick} disabled={!onClick}
      style={{ ...card, textAlign: 'left', padding: '14px 16px', cursor: onClick ? 'pointer' : 'default', fontFamily: F, display: 'flex', gap: 12, alignItems: 'center', minWidth: 0,
        outline: active ? `2px solid ${fg}` : 'none', transition: 'transform .15s, box-shadow .15s' }}
      onMouseEnter={e => { if (onClick) { e.currentTarget.style.transform = 'translateY(-2px)'; e.currentTarget.style.boxShadow = '0 10px 24px rgba(19,46,87,0.12)' } }}
      onMouseLeave={e => { e.currentTarget.style.transform = 'none'; e.currentTarget.style.boxShadow = card.boxShadow }}>
      <span style={{ width: 42, height: 42, borderRadius: 12, background: bg, color: fg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Ico d={icon} size={21} /></span>
      <span style={{ minWidth: 0 }}>
        <span style={{ display: 'block', ...CARD_LABEL }}>{label}</span>
        <span style={{ display: 'block', ...CARD_VALUE, color: NAVY, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{value}</span>
        {note && <span style={{ display: 'block', fontSize: 11, marginTop: 4, color: fg, fontWeight: 600 }}>{note}</span>}
      </span>
    </button>
  )
}

/** `initialPanel`: a screen a shortcut opens, or from the search bar "open:<party id>" and "paper:<quote or order id>". */
export function PartyCentre({ side, initialPanel, changed = 0, onLeave }) {
  const S = SIDE[side], isVendor = side === 'vendor'
  const phone = usePhone()
  const accounts = useAccounts()
  const [data, setData] = useState({ parties: [], summary: null })
  const [search, setSearch] = useKept(side + 'Q', '')
  const [selectedId, setSelectedId] = useKept(side + 'Id', null)
  const [detail, setDetail] = useState(null)
  const [openDocs, setOpenDocs] = useState(null)
  const [filter, setFilter] = useKept(side + 'Open', 'all')
  const [tab, setTab] = useKept(side + 'Tab', 'transactions')
  const [, searched, foundId] = initialPanel?.match(/^(open|paper):(.+)$/) ?? []
  const [panel, setPanel] = useState(searched === 'open' ? null : searched ? { kind: 'papers', form: { kind: isVendor ? 'order' : 'quote', id: foundId }, shortcut: true }
    : initialPanel ? { kind: initialPanel, shortcut: true } : null)   // shortcut: opened from another page, Back goes there
  const [modal, setModal] = useState(null)

  const loadList = useCallback(() => get(`/accounting/centre/${S.path}`).then(setData).catch(() => {}), [S.path])
  const loadRight = useCallback(() => {
    if (selectedId) get(`/accounting/centre/${S.path}/${selectedId}`).then(setDetail).catch(() => setDetail(null))
    else get(`/accounting/open-documents/${S.path}`).then(setOpenDocs).catch(() => setOpenDocs([]))
  }, [S.path, selectedId])
  useEffect(() => { loadList() }, [loadList, changed])
  useEffect(() => { setDetail(null); loadRight() }, [loadRight, changed])
  const refresh = () => { setPanel(null); loadList(); loadRight() }

  const party = detail?.party
  const select = (id) => { setSelectedId(id); setTab('transactions'); setPanel(null); window.scrollTo?.({ top: 0 }) }
  useEffect(() => { if (searched === 'open') select(foundId) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  async function voidDoc(row) {
    if (!window.confirm(`Void ${row.number}? A reversing entry is posted and it stops counting. This cannot be undone.`)) return
    try { await post(`/accounting/vouchers/${row.id}/reverse`); refresh() } catch (e) { alert(errText(e, 'Could not void it.')) }
  }
  async function unapply(link, row) {
    if (!window.confirm(`Take ${link.number} off ${row.number}? It stays as unused credit.`)) return
    try { await del(`/accounting/applications/${link.applicationId}`); refresh() } catch (e) { alert(errText(e, 'Could not remove it.')) }
  }

  const settle = (who) => setPanel(isVendor ? { kind: 'pay', vendor: who } : { kind: 'receive', party: who })

  // ── A form or screen opened from here takes the whole page ──
  if (panel) {
    const close = () => (panel.shortcut ? onLeave() : setPanel(null))
    let body
    if (panel.kind === 'doc') body = <DocumentPanel side={side} parties={data.parties} partyId={selectedId} accounts={accounts} onClose={close} onSaved={refresh} />
    else if (panel.kind === 'credit') body = <CreditMemoPanel side={side} parties={data.parties} partyId={selectedId} accounts={accounts} onClose={close} onSaved={refresh} />
    else if (panel.kind === 'receive' && panel.party) body = <ReceivePaymentPanel party={panel.party} accounts={accounts} onClose={close} onSaved={refresh} />
    else if (panel.kind === 'receive') body = (
      <Panel title="Receive Payment" onClose={close}>
        <Field label="Who paid?" required style={{ maxWidth: 420 }}>
          <StyledSelect value="" onChange={id => setPanel({ ...panel, party: data.parties.find(p => p.id === id) })} placeholder="Choose a customer"
            options={data.parties.map(p => ({ value: p.id, label: `${p.name}  (${p.currency})${p.open > 0 ? `, ${money(p.open, p.currency)} open` : ''}` }))} />
        </Field>
      </Panel>
    )
    else if (panel.kind === 'pay') body = <PayBillsPanel vendor={panel.vendor} accounts={accounts} onClose={close} onSaved={refresh} />
    else if (panel.kind === 'deposit') body = <DepositPanel accounts={accounts} parties={data.parties} onClose={close} onSaved={refresh} />
    else if (panel.kind === 'services') body = <ServicesPanel onBack={close} />
    else if (panel.kind === 'apply') body = <ApplyCreditPanel side={side} payment={panel.payment} onClose={close} onSaved={refresh} />
    else if (panel.kind === 'papers' && panel.form) {
      // A quote or order, or the invoice or bill made from one; Back returns to the list
      const f = panel.form, back = () => setPanel({ ...panel, form: null })
      body = <DocumentPanel key={f.id ?? f.convert?.id ?? 'new'} side={side} parties={data.parties} partyId={panel.partyId ?? null} accounts={accounts}
        paper={f.convert ? null : { kind: f.kind, id: f.id }} from={f.convert ?? null} onClose={back}
        onSaved={() => { back(); if (f.convert) { loadList(); loadRight() } }} />
    }
    else if (panel.kind === 'papers') body = <PapersPanel kind={isVendor ? 'order' : 'quote'} partyId={panel.partyId ?? null} onForm={f => setPanel({ ...panel, form: f })} onClose={close} />
    return <div style={{ fontFamily: F }}>{body}{modalEl()}</div>
  }

  function modalEl() {
    return modal && <PartyModal side={side} party={modal.party} onClose={() => setModal(null)}
      onSaved={(p) => { setModal(null); loadList(); if (modal.party) loadRight(); else if (p?.id) select(p.id) }} />
  }

  return (
    <div style={{ fontFamily: F }}>
      {selectedId
        ? <Account S={S} isVendor={isVendor} phone={phone} detail={detail} party={party} tab={tab} setTab={setTab}
            onBack={() => select(null)} onEdit={() => setModal({ party })} onNewDoc={() => setPanel({ kind: 'doc' })} onCredit={() => setPanel({ kind: 'credit' })}
            onSettle={() => settle({ id: party.id, name: party.name, currency: party.currency })}
            onApply={(payment) => setPanel({ kind: 'apply', payment })} onVoid={voidDoc} onUnapply={unapply}
            onPapers={() => setPanel({ kind: 'papers', partyId: party.id })} />
        : <Overview S={S} isVendor={isVendor} phone={phone} parties={data.parties} summary={data.summary} docs={openDocs}
            filter={filter} setFilter={setFilter} search={search} setSearch={setSearch}
            onPanel={setPanel} onNewParty={() => setModal({})} onSettle={(d) => settle(d.party)} onOpenParty={select} />}
      {modalEl()}
    </div>
  )
}

// ══ Overview ══════════════════════════════════════════════════════════════════

function Overview({ S, isVendor, phone, parties, summary, docs, filter, setFilter, search, setSearch, onPanel, onNewParty, onSettle, onOpenParty }) {
  const v = (k) => summary?.[k] ?? { amount: 0, count: 0 }
  const allOpen = { amount: v('overdue').amount + v('notDue').amount, count: v('overdue').count + v('notDue').count }
  const kpis = isVendor ? [
    { key: 'all', icon: I.stack, label: 'Open bills', v: allOpen, tone: [NAVY, '#E3E9F3'], unit: 'bills' },
    { key: 'overdue', icon: I.alert, label: 'Overdue', v: v('overdue'), tone: ['#C0392B', '#FDECEC'], unit: 'bills' },
    { key: 'notDue', icon: I.clock, label: 'Not due yet', v: v('notDue'), tone: ['#B7791F', '#FBF0D6'], unit: 'bills' },
    { key: 'paid', icon: I.check, label: 'Paid, last 30 days', v: v('paid'), tone: ['#15803D', '#DCF5E5'], unit: 'payments' },
  ] : [
    { key: 'overdue', icon: I.alert, label: 'Overdue', v: v('overdue'), tone: ['#C0392B', '#FDECEC'], unit: 'invoices' },
    { key: 'notDue', icon: I.clock, label: 'Not due yet', v: v('notDue'), tone: ['#B7791F', '#FBF0D6'], unit: 'invoices' },
    { key: 'undeposited', icon: I.tray, label: 'Not deposited', v: v('undeposited'), tone: ['#6D28D9', '#EFE8FD'], unit: 'payments' },
    { key: 'deposited', icon: I.bank, label: 'Deposited, last 30 days', v: v('deposited'), tone: [TEAL, '#E0F2F4'], unit: 'payments' },
  ]
  const kpiClick = (k) => k === 'undeposited' ? () => onPanel({ kind: 'deposit' })
    : ['all', 'overdue', 'notDue'].includes(k) ? () => { setFilter(filter === k ? 'all' : k); document.getElementById(`open-${S.path}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }
    : undefined

  const shown = parties.filter(p => !search || p.name.toLowerCase().includes(search.toLowerCase()))
  const overdue = (docs ?? []).filter(d => d.status === 'Overdue').sort((a, b) => (b.daysOverdue ?? 0) - (a.daysOverdue ?? 0))
  const list = (docs ?? []).filter(d => filter === 'all' || (filter === 'overdue' ? d.status === 'Overdue' : d.status !== 'Overdue'))
  const open = parties.reduce((a, p) => a + (p.open > 0 ? 1 : 0), 0)

  return (
    <div>
      {/* ── Banner: the page's photo on the right, title and main actions on the left ── */}
      <Hero scene={S.path} height={phone ? 160 : 172} home>
        <h1 style={{ margin: '0 0 8px', minHeight: 52, display: 'flex', alignItems: 'center', fontFamily: "'Faster One', cursive", fontSize: 26, fontWeight: 400, textTransform: 'uppercase', color: TEAL, lineHeight: 1.15 }}>{S.title}</h1>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', maxWidth: 660 }}>
          {isVendor ? <>
            <button style={lightBtn(true)} onClick={() => onPanel({ kind: 'doc' })}><Ico d={I.doc} size={16} />Enter bill</button>
            <button style={lightBtn(false)} onClick={() => onPanel({ kind: 'pay', vendor: null })}><Ico d={I.cash} size={16} />Pay bills</button>
            <button style={lightBtn(false)} onClick={() => onPanel({ kind: 'papers' })}><Ico d={I.quote} size={16} />Purchase orders</button>
          </> : <>
            <button style={lightBtn(true)} onClick={() => onPanel({ kind: 'doc' })}><Ico d={I.doc} size={16} />New invoice</button>
            <button style={lightBtn(false)} onClick={() => onPanel({ kind: 'receive' })}><Ico d={I.cash} size={16} />Receive payment</button>
            <button style={lightBtn(false)} onClick={() => onPanel({ kind: 'deposit' })}><Ico d={I.bank} size={16} />Deposit</button>
            <button style={lightBtn(false)} onClick={() => onPanel({ kind: 'papers' })}><Ico d={I.quote} size={16} />Quotes</button>
            <button style={lightBtn(false)} onClick={() => onPanel({ kind: 'services' })}><Ico d={I.stack} size={16} />Services</button>
          </>}
          <button style={lightBtn(false)} onClick={onNewParty}><Ico d={I.userPlus} size={16} />New {S.who}</button>
        </div>
      </Hero>

      {/* ── The money bar as cards ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 14, marginTop: 14, position: 'relative' }}>
        {kpis.map(k => (
          <Kpi key={k.key} icon={k.icon} label={k.label} value={whole(k.v.amount)} tone={k.tone}
            note={`${k.v.count} ${k.v.count === 1 ? k.unit.slice(0, -1) : k.unit}`} active={filter === k.key && k.key !== 'all'} onClick={kpiClick(k.key)} />
        ))}
      </div>

      {/* ── Everyone on the books, and what needs a look ── */}
      <div style={{ display: 'grid', gridTemplateColumns: phone ? '1fr' : 'minmax(0, 1.55fr) minmax(0, 1fr)', gap: 16, marginTop: 18, alignItems: 'start' }}>
        <Card title={`All ${S.path}`} sub={`${parties.length} on the books, ${open} with something open`}
          right={
            <FilterBar style={{ marginBottom: 0 }}>
              <FilterSearch value={search} onChange={setSearch} placeholder={`Find a ${S.who}`} width={phone ? 200 : 230} />
            </FilterBar>
          }>
          {parties.length === 0 ? (
            <div style={{ padding: '28px 12px', textAlign: 'center' }}>
              <p style={{ margin: '0 0 12px', fontSize: 13, color: '#132E57' }}>No {S.path} yet.</p>
              <button style={lightBtn(true)} onClick={onNewParty}><Ico d={I.userPlus} size={15} />Add your first {S.who}</button>
            </div>
          ) : shown.length === 0 ? (
            <p style={{ margin: 0, padding: 20, textAlign: 'center', fontSize: 12.5, color: '#132E57' }}>No {S.who} matches “{search}”.</p>
          ) : (
            <div style={{ maxHeight: 392, overflowY: 'auto', margin: '0 -8px' }}>
              {shown.map(p => (
                <button key={p.id} onClick={() => onOpenParty(p.id)}
                  style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', textAlign: 'left', padding: '9px 8px', border: 'none', borderRadius: 12, background: 'transparent', cursor: 'pointer', fontFamily: F }}
                  onMouseEnter={e => (e.currentTarget.style.background = '#F3F7FA')} onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>
                  <Avatar name={p.name} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: 13.5, fontWeight: 700, color: NAVY, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</span>
                    <span style={{ display: 'block', fontSize: 11.5, color: '#0E5F6E', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.email || p.phone || `${p.currency}, ${termsLabel(p.termsDays)}`}</span>
                  </span>
                  {p.overdueCount > 0 && <span style={{ fontSize: 10.5, fontWeight: 800, padding: '2px 8px', borderRadius: 20, color: '#B91C1C', background: '#FDECEC', whiteSpace: 'nowrap' }}>{p.overdueCount} overdue</span>}
                  <span style={{ textAlign: 'right', minWidth: 104 }}>
                    <span style={{ display: 'block', fontSize: 13, fontWeight: 800, whiteSpace: 'nowrap', color: p.balance > 0 ? NAVY : p.balance < 0 ? '#5B21B6' : '#16A34A' }}>
                      {p.balance < 0 ? `${money(-p.balance, p.currency)} cr` : p.balance > 0 ? money(p.balance, p.currency) : 'Settled'}
                    </span>
                    <span style={{ display: 'block', fontSize: 10.5, color: '#0E5F6E' }}>{p.balance > 0 ? 'open balance' : p.balance < 0 ? 'credit' : 'nothing open'}</span>
                  </span>
                  <span style={{ color: '#1E8496' }}><Ico d={I.chevron} size={15} width={2.2} /></span>
                </button>
              ))}
            </div>
          )}
        </Card>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <Card title="Needs attention" sub={overdue.length ? `${overdue.length} overdue, oldest first` : `Every ${S.doc} is on time`}>
            {docs === null ? <p style={{ margin: 0, fontSize: 12, color: '#0E5F6E' }}>Loading…</p>
              : overdue.length === 0 ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 2px', color: '#15803D' }}>
                  <span style={{ width: 36, height: 36, borderRadius: 12, background: '#DCF5E5', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Ico d={I.check} size={20} /></span>
                  <span style={{ fontSize: 12.5, fontWeight: 600 }}>Nothing overdue. Nice work.</span>
                </div>
              ) : overdue.slice(0, 5).map(d => (
                <div key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderTop: '1px solid #F1F4F8' }}>
                  <span style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, background: '#E57373' }} />
                  <button type="button" style={{ flex: 1, minWidth: 0, cursor: 'pointer', background: 'none', border: 'none', padding: 0, textAlign: 'left', font: 'inherit' }} onClick={() => onOpenParty(d.party.id)}>
                    <span style={{ display: 'block', fontSize: 12.5, fontWeight: 700, color: NAVY, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{d.party?.name}</span>
                    <span style={{ display: 'block', fontSize: 11, color: '#0E5F6E' }}>{d.number}, {d.daysOverdue} days late</span>
                  </button>
                  <span style={{ fontSize: 12.5, fontWeight: 800, color: '#B91C1C', whiteSpace: 'nowrap' }}>{money(d.open, d.currency)}</span>
                  <button style={small('#16a34a')} onClick={() => onSettle(d)}>{isVendor ? 'Pay' : 'Receive'}</button>
                </div>
              ))}
          </Card>

          {/* The next step in the flow, on a teal card */}
          <section style={{ borderRadius: 16, padding: 18, color: '#fff', background: `linear-gradient(135deg, ${TEAL} 0%, #0E5F6E 60%, ${NAVY} 100%)`, boxShadow: '0 8px 22px rgba(30,132,150,0.28)', position: 'relative', overflow: 'hidden' }}>
            <span aria-hidden style={{ position: 'absolute', right: -30, top: -30, width: 130, height: 130, borderRadius: '50%', background: 'rgba(255,255,255,0.08)' }} />
            <span aria-hidden style={{ position: 'absolute', right: 40, bottom: -50, width: 100, height: 100, borderRadius: '50%', background: 'rgba(255,255,255,0.06)' }} />
            {isVendor ? <>
              <p style={{ margin: 0, ...CARD_LABEL, color: 'inherit', opacity: 0.85 }}>Ready to pay</p>
              <p style={{ margin: '0 0 4px', ...CARD_VALUE }}>{whole(allOpen.amount)}</p>
              <p style={{ margin: '0 0 14px', fontSize: 12, opacity: 0.85 }}>{allOpen.count} open bills, {v('overdue').count} of them overdue</p>
              <button style={heroBtn} onClick={() => onPanel({ kind: 'pay', vendor: null })}><Ico d={I.cash} size={16} />Pay bills</button>
            </> : <>
              <p style={{ margin: 0, ...CARD_LABEL, color: 'inherit', opacity: 0.85 }}>Waiting to be banked</p>
              <p style={{ margin: '0 0 4px', ...CARD_VALUE }}>{whole(v('undeposited').amount)}</p>
              <p style={{ margin: '0 0 14px', fontSize: 12, opacity: 0.85 }}>{v('undeposited').count} payments in Undeposited Funds</p>
              <button style={heroBtn} onClick={() => onPanel({ kind: 'deposit' })}><Ico d={I.bank} size={16} />Make a deposit</button>
            </>}
          </section>
        </div>
      </div>

      {/* ── Every open document ── */}
      <div id={`open-${S.path}`} style={{ scrollMarginTop: 12 }}>
        <Card style={{ marginTop: 18 }} title={`Open ${S.docs}`} sub="Click a row to open the account. Totals on the cards are in rupees."
          right={
            <FilterBar style={{ marginBottom: 0 }}>
              <FilterPills value={filter} onChange={setFilter} options={[['all', 'All open'], ['overdue', 'Overdue'], ['notDue', 'Not due yet']]} />
            </FilterBar>
          }>
          <DataTable id={`acc-${S.path}-open2`} minWidth={780} rows={list} rowKey={r => r.id} loading={docs === null}
            onRowClick={r => onOpenParty(r.party.id)}
            emptyText={filter === 'all' ? `No open ${S.docs}. Everything is paid.` : 'Nothing here.'}
            columns={[
              { key: 'party', label: isVendor ? 'Vendor' : 'Customer', width: 170, render: r => r.party?.name },
              { key: 'number', label: 'No.', width: 120, cellStyle: { color: TEAL, fontWeight: 700 } },
              { key: 'date', label: 'Date', width: 96, cellStyle: { color: '#132E57' }, render: r => fmtDate(r.date) },
              { key: 'dueDate', label: 'Due date', width: 96, render: r => <span style={{ color: r.status === 'Overdue' ? '#B91C1C' : '#132E57' }}>{fmtDate(r.dueDate)}</span> },
              { key: 'status', label: 'Status', width: 120, align: 'center', render: r => <StatusChip status={r.status} days={r.daysOverdue} /> },
              { key: 'total', label: 'Total', width: 124, align: 'right', render: r => money(r.total, r.currency) },
              { key: 'open', label: 'Open balance', width: 124, align: 'right', render: r => <span style={{ color: '#D62828' }}>{money(r.open, r.currency)}</span> },
              { key: 'act', label: '', width: 84, resizable: false, render: r => (
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button style={small('#16a34a')} onClick={e => { e.stopPropagation(); onSettle(r) }}>{isVendor ? 'Pay' : 'Receive'}</button>
                </div>
              ) },
            ]} />
        </Card>
      </div>
    </div>
  )
}

// ══ One customer's or vendor's account ═════════════════════════════════════════

const monthsBack = (d, k) => { const [y, m] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1 - k, 1)).toISOString().slice(0, 10) }

function Account({ S, isVendor, phone, detail, party, tab, setTab, onBack, onEdit, onNewDoc, onCredit, onSettle, onApply, onVoid, onUnapply, onPapers }) {
  const header = <AccHeader title={S.title} onBack={onBack} backLabel={`All ${S.path}`} />
  // Right-click on a transaction: its PDF, email, reminder (Phase 4); the statement as PDF or email
  const menu = useRowMenu(), pa = usePaperActions()
  const today = todayPk()
  const [stFrom, setStFrom] = useState(() => monthsBack(today, 2)), [stTo, setStTo] = useState(today), [stMode, setStMode] = useState('forward')
  if (!detail) return (
    <div>
      {header}
      <div style={{ ...card, padding: 40, textAlign: 'center', color: '#0E5F6E', fontSize: 13 }}>Loading…</div>
    </div>
  )
  const t = detail.totals, cur = party.currency
  const contact = [party.email, party.phone, party.address].filter(Boolean)
  const statementDo = (how) => {
    if (stMode === 'forward' && (!stFrom || !stTo || stFrom > stTo)) { pa.setErr('Choose a From date on or before the To date.'); return }
    const paper = statementPaper({ party, isVendor, statement: detail.statement, transactions: detail.transactions, from: stFrom, to: stTo, mode: stMode, today })
    if (how === 'save') buildPdf(paper).catch(e => pa.setErr(e?.message || 'The PDF could not be made.'))
    else pa.emailPaper(paper)
  }

  return (
    <div>
      {/* ── Heading and profile ── */}
      {header}
      <div style={{ ...card, padding: phone ? 16 : '18px 24px', display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <Avatar name={party.name} size={phone ? 56 : 64} />
        <div style={{ flex: 1, minWidth: 200 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h2 style={{ margin: 0, fontFamily: F, fontSize: 22, fontWeight: 800, color: NAVY }}>{party.name}</h2>
            <button onClick={onEdit} title={`Edit ${S.who}`} style={pencilBtn}>{pencilIcon}</button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 5 }}>
            <Chip tone={['#0E5F6E', '#E0F2F4']}>{cur}</Chip>
            <Chip tone={['#92400E', '#FEF3C7']}>{termsLabel(party.termsDays)}</Chip>
            {contact.map(c => <span key={c} style={{ fontSize: 12, color: '#132E57' }}>{c}</span>)}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button style={lightBtn(false)} onClick={onNewDoc}><Ico d={I.doc} size={15} />{isVendor ? 'Enter bill' : 'New invoice'}</button>
          <button style={lightBtn(false)} onClick={onCredit}><Ico d={I.tray} size={15} />{isVendor ? 'Debit note' : 'Credit note'}</button>
          <button style={lightBtn(false)} onClick={onPapers}><Ico d={I.quote} size={15} />{isVendor ? 'Orders' : 'Quotes'}</button>
          <button style={lightBtn(true)} onClick={onSettle}><Ico d={I.cash} size={15} />{isVendor ? 'Pay bills' : 'Receive payment'}</button>
        </div>
      </div>

      {/* ── Their figures ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 14, marginTop: 16 }}>
        <Kpi icon={I.stack} label="Open balance" value={money(t.open, cur)} tone={[NAVY, '#E3E9F3']} onClick={() => setTab('transactions')} />
        <Kpi icon={I.alert} label="Overdue" value={money(t.overdue, cur)} tone={t.overdue > 0 ? ['#C0392B', '#FDECEC'] : ['#0E5F6E', '#E8F4F6']} onClick={() => setTab('transactions')} />
        {t.credit > 0 && <Kpi icon={I.tray} label="Unused credit" value={money(t.credit, cur)} tone={['#6D28D9', '#EFE8FD']} onClick={() => setTab('transactions')} />}
        <Kpi icon={I.doc} label={isVendor ? 'Billed, 12 months' : 'Invoiced, 12 months'} value={money(t.billed, cur)} tone={['#B7791F', '#FBF0D6']} onClick={() => setTab('statement')} />
        <Kpi icon={I.check} label="Paid, 12 months" value={money(t.paid, cur)} tone={['#15803D', '#DCF5E5']} onClick={() => setTab('statement')} />
      </div>

      {/* ── Transactions and statement ── */}
      <Card style={{ marginTop: 16 }}
        title={
          <span style={{ ...PILL_BOX, display: 'inline-flex' }}>
            {[['transactions', `Transactions (${detail.transactions.length})`], ['statement', 'Statement']].map(([k, l]) => (
              <button key={k} onClick={() => setTab(k)} style={pillBtn(tab === k)}>{l}</button>
            ))}
          </span>
        }>
        {tab === 'transactions' ? (
          <DataTable id={`acc-${S.path}-txns2`} minWidth={900} rows={detail.transactions} rowKey={r => r.id}
            rowStyle={r => (r.status === 'Voided' ? { opacity: 0.5 } : undefined)} onRowContextMenu={(e, r) => menu.open(e, r)}
            emptyText={`No transactions yet. Start with a new ${S.doc}.`}
            columns={[
              { key: 'date', label: 'Date', width: 96, cellStyle: { color: '#132E57' }, render: r => fmtDate(r.date) },
              { key: 'number', label: 'Transaction', width: 170, render: r => (
                <div title={[r.reference, r.memo, r.method].filter(Boolean).join(', ') || undefined} style={{ overflow: 'hidden' }}>
                  <span style={{ color: TEAL, fontWeight: 700 }}>{r.number}</span>
                  <div style={{ fontSize: 10.5, fontWeight: 400, color: '#0E5F6E', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{[TYPE_LABEL[r.type] ?? r.type, r.type === 'CM' && r.method, r.reference, r.memo].filter(Boolean).join(', ')}</div>
                </div>
              ) },
              { key: 'dueDate', label: 'Due date', width: 96, render: r => <span style={{ color: r.status === 'Overdue' ? '#B91C1C' : '#132E57' }}>{r.dueDate ? fmtDate(r.dueDate) : ''}</span> },
              { key: 'total', label: 'Total', width: 120, align: 'right', render: r => money(r.total, r.currency) },
              { key: 'open', label: 'Open', width: 120, align: 'right', render: r => (r.open > 0 ? <span style={{ color: '#D62828' }}>{money(r.open, r.currency)}</span> : r.unapplied > 0 ? <span style={{ color: '#5B21B6' }} title="Credit not yet applied">{money(r.unapplied, r.currency)} cr</span> : money(0, r.currency)) },
              { key: 'status', label: 'Status', width: 120, align: 'center', render: r => <span title={r.deposit ? `In ${r.deposit.number}` : undefined}><StatusChip status={r.status} days={r.daysOverdue} /></span> },
              { key: 'links', label: 'Linked', width: 120, cellStyle: { overflow: 'visible', fontWeight: 400 }, render: r => (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {r.links.map(l => (
                    <span key={l.applicationId} title={`${money(l.amount, r.currency)} on ${fmtDate(l.date)}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 10.5, fontWeight: 700, padding: '1px 6px', borderRadius: 6, background: '#E0F2F4', color: '#0E5F6E' }}>
                      {l.number}
                      {r.status !== 'Voided' && <button onClick={() => onUnapply(l, r)} title="Remove this link" aria-label="Remove this link" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#0E5F6E', padding: 0, fontSize: 12, lineHeight: 1 }}>×</button>}
                    </span>
                  ))}
                  {r.deposit && <span style={{ fontSize: 10.5, fontWeight: 700, padding: '1px 6px', borderRadius: 6, background: '#EDE9FE', color: '#5B21B6' }}>{r.deposit.number}</span>}
                </div>
              ) },
              { key: 'actions', label: '', width: 110, resizable: false, cellStyle: { overflow: 'visible' }, render: r => r.status === 'Voided' ? null : (
                <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                  {r.open > 0 && <button style={small('#16a34a')} onClick={onSettle}>{isVendor ? 'Pay' : 'Receive'}</button>}
                  {r.unapplied > 0 && <button style={small('#7B2D8E')} onClick={() => onApply(r)}>Apply</button>}
                  {['INV', 'BILL', 'RP', 'BP', 'DEP', 'CM', 'VC', 'WO'].includes(r.type) && <button style={small('#0E5F6E')} onClick={() => onVoid(r)} title="Void with a reversing entry">Void</button>}
                </div>
              ) },
            ]} />
        ) : (<>
          <FilterBar style={{ marginBottom: 10 }}>
            <FilterPills value={stMode} onChange={setStMode} options={[['forward', 'Balance forward'], ['open', 'Open items']]} />
            {stMode === 'forward' && <><FilterSep /><FilterDate value={stFrom} onChange={setStFrom} title="From" /><FilterDate value={stTo} onChange={setStTo} title="To" /></>}
            <FilterSep />
            <FilterButton onClick={() => statementDo('save')}>Download PDF</FilterButton>
            <FilterButton onClick={() => statementDo('email')}>Email</FilterButton>
          </FilterBar>
          <DataTable id={`acc-${S.path}-statement2`} minWidth={800} rows={detail.statement} rowKey={r => r.id}
            emptyText="Nothing to show yet."
            columns={[
              { key: 'date', label: 'Date', width: 96, cellStyle: { color: '#132E57' }, render: r => fmtDate(r.date) },
              { key: 'type', label: 'Type', width: 110, render: r => <TypeChip type={r.type} /> },
              { key: 'number', label: 'No.', width: 124, cellStyle: { color: TEAL, fontWeight: 700 } },
              { key: 'memo', label: 'Memo', width: 170, cellStyle: { fontWeight: 400 } },
              { key: 'charge', label: isVendor ? 'Billed' : 'Charge', width: 124, align: 'right', render: r => money(r.charge || 0, cur) },
              { key: 'paid', label: isVendor ? 'Paid' : 'Paid or credited', width: 124, align: 'right', cellStyle: { color: '#16a34a' }, render: r => money(r.paid || 0, cur) },
              { key: 'balance', label: 'Balance', width: 136, align: 'right', render: r => <span style={{ color: r.balance > 0 ? '#D62828' : r.balance < 0 ? '#5B21B6' : '#16a34a' }}>{money(r.balance, cur)}</span> },
            ]} />
        </>)}
      </Card>
      {menu.menu && (() => {
        const m = menu.menu.row, live = m.status !== 'Voided', printable = PRINTABLE.includes(m.type)
        return <RowMenu at={menu.menu} onClose={menu.close} actions={[
          printable && { label: 'Download PDF', onClick: () => pa.download(m) },
          printable && live && { label: 'Email', onClick: () => pa.email(m) },
          !isVendor && live && m.type === 'INV' && m.open > 0 && { label: 'Send reminder', onClick: () => pa.remind(m, party) },
          live && m.open > 0 && { label: isVendor ? 'Pay bills' : 'Receive payment', onClick: onSettle },
          live && m.unapplied > 0 && { label: 'Apply credit', onClick: () => onApply(m) },
          live && ['INV', 'BILL', 'RP', 'BP', 'DEP', 'CM', 'VC', 'WO'].includes(m.type) && { label: 'Void', tone: 'danger', onClick: () => onVoid(m) },
        ]} />
      })()}
      {pa.popups}
    </div>
  )
}
