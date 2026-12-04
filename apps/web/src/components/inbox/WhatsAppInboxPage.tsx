'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { apiGet, apiPost, errMsg } from '@/lib/api'
import { fileHref } from '@/lib/storage'
import { P } from '@/lib/palette'
import Toast from '@/components/ui/Toast'
import DataTable, { type Column } from '@/components/ui/DataTable'
import { PageShell, PageHeader, FilterBar, FilterPills, FilterSearch, FilterCount, SecondaryButton, Pager } from '@/components/ui/PageChrome'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import { useAuth } from '@/contexts/AuthContext'
import { Role } from '@crm/shared'
import type { Page } from '@/types'
import InboxReview from './InboxReview'
import InboxSettings from './InboxSettings'
import InboxRules, { type RuleDraft } from './InboxRules'
import { fmtDay, fmtMoney, type InboxItem, type InboxOptions, type InboxSettings as Settings, type RuleSuggestion, type WaState } from './inboxShared'

// WhatsApp Inbox (user, 2026-12-03): what came in from the linked WhatsApp chats, QuickBooks "For
// Review" style. Review it (the AI's guess, memory or a rule), Add it as a Draft voucher, then Post.
// Admin, Accountant and Director. The WhatsApp link and the AI run in their own process on the server.

type Tab = 'review' | 'draft' | 'posted' | 'excluded'
type Counts = { review: number; reading: number; draft: number; posted: number; excluded: number }
const F = "'Aptos', sans-serif"
const chip = (bg: string, fg: string): React.CSSProperties => ({ display: 'inline-flex', alignItems: 'center', padding: '2px 8px', borderRadius: 20, fontSize: 11, fontWeight: 700, background: bg, color: fg, whiteSpace: 'nowrap' })
const smallBtn = (bg: string, fg = '#fff', border = 'none'): React.CSSProperties => ({ padding: '3px 10px', borderRadius: 6, border, background: bg, color: fg, fontSize: 11.5, fontWeight: 700, cursor: 'pointer', fontFamily: F })

export default function WhatsAppInboxPage() {
  const [tab, setTab] = useState<Tab>('review')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<Page<InboxItem> | null>(null)
  const [counts, setCounts] = useState<Counts | null>(null)
  const [opts, setOpts] = useState<InboxOptions | null>(null)
  const [wa, setWa] = useState<WaState | null>(null)
  const { user } = useAuth()
  const isAdmin = user?.role === Role.ADMIN
  const [settings, setSettings] = useState<Settings | null>(null)
  const [loading, setLoading] = useState(true)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [open, setOpen] = useState<InboxItem | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [rulesOpen, setRulesOpen] = useState<{ start: RuleDraft | null } | null>(null)
  const [suggest, setSuggest] = useState<RuleSuggestion[]>([])
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  const notify = (message: string, type: 'success' | 'error' = 'success') => setToast({ message, type })

  const fetchAll = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const [list, c, w, s, sg] = await Promise.all([
        apiGet<Page<InboxItem>>('/inbox', { status: tab, search, page }),
        apiGet<Counts>('/inbox/counts'),
        apiGet<WaState>('/inbox/whatsapp'),
        isAdmin ? apiGet<Settings>('/inbox/settings') : Promise.resolve(null),   // Settings are the Admin's only
        apiGet<RuleSuggestion[]>('/inbox/rules/suggestions'),
      ])
      setData(list); setCounts(c); setWa(w); setSettings(s); setSuggest(sg)
    } catch {
      if (!silent) notify('Could not load the inbox.', 'error')
    } finally { if (!silent) setLoading(false) }
  }, [tab, search, page, isAdmin])

  useEffect(() => { fetchAll() }, [fetchAll])
  useEffect(() => { apiGet<InboxOptions>('/inbox/options').then(setOpts).catch(() => {}) }, [])
  useEffect(() => { setSel(new Set()) }, [tab, page, search])
  useAutoRefresh(() => fetchAll(true))

  const accName = useMemo(() => new Map((opts?.accounts ?? []).map(a => [a.id, a.accountName])), [opts])
  const rows = data?.data ?? []

  async function bulk(action: 'add' | 'post' | 'exclude' | 'delete') {
    setBusy(true)
    try {
      const r = await apiPost<{ done: number; failed: { id: string; error: string }[] }>('/inbox/bulk', { action, ids: [...sel] })
      notify(r.failed.length ? `${r.done} done. ${r.failed.length} could not: ${r.failed[0].error}` : `${r.done} done.`, r.failed.length ? 'error' : 'success')
      setSel(new Set()); fetchAll(true)
    } catch (e) { notify(errMsg(e), 'error') } finally { setBusy(false) }
  }
  async function one(id: string, action: 'add' | 'post' | 'exclude' | 'restore' | 'delete-draft') {
    if (action === 'delete-draft' && !confirm('Delete this draft voucher? The WhatsApp item moves to Excluded, where it can be restored.')) return
    try { await apiPost(`/inbox/${id}/${action}`); notify({ add: 'Added as a Draft voucher.', post: 'Posted.', exclude: 'Excluded.', restore: 'Restored.', 'delete-draft': 'Draft deleted. The item is in Excluded.' }[action]); fetchAll(true) }
    catch (e) { notify(errMsg(e), 'error') }
  }

  const toggle = (id: string) => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  const allOn = rows.length > 0 && rows.every(r => sel.has(r.id))

  const columns: Column<InboxItem>[] = [
    { key: 'sel', label: '', width: 36, resizable: false, render: r => <input type="checkbox" checked={sel.has(r.id)} onClick={e => e.stopPropagation()} onChange={() => toggle(r.id)} style={{ accentColor: P.teal, cursor: 'pointer' }} /> },
    { key: 'date', label: 'Date', width: 100, render: r => <span style={{ color: '#475569' }}>{fmtDay(r.date ?? r.receivedAt)}</span> },
    { key: 'file', label: 'Receipt', width: 70, align: 'center', render: r => r.kind === 'image' && r.fileKey
      ? <img src={fileHref(r.fileKey)} alt="" style={{ width: 34, height: 34, objectFit: 'cover', borderRadius: 6, border: `1px solid ${P.border}` }} />
      : <span style={chip(r.kind === 'pdf' ? '#FEE2E2' : '#E0F2F4', r.kind === 'pdf' ? '#991B1B' : '#0E5F6E')}>{r.kind === 'pdf' ? 'PDF' : 'Meta'}</span> },
    { key: 'from', label: 'From', width: 150, render: r => <div style={{ lineHeight: 1.25 }}><div style={{ fontWeight: 600, color: P.navy }}>{r.senderName ?? ''}</div><div style={{ fontSize: 11, color: P.textMuted }}>{r.chatName}</div></div> },
    { key: 'payee', label: 'Payee', width: 150, render: r => <span style={{ fontWeight: 600 }}>{r.payee ?? ''}</span> },
    { key: 'memo', label: 'Description', width: 220, render: r => <span style={{ color: '#334155' }}>{(r.memo ?? r.text ?? '').split('\n')[0]}</span> },
    { key: 'account', label: 'Debit / Credit', width: 220, render: r => {
      if (r.status === 'reading') return <span style={chip('#DBEAFE', '#1D4ED8')}>Reading…</span>
      // Both sides of every entry: the lines on one side, the paid from or into account on the other
      const name = (id: string | null | undefined) => (id ? accName.get(id) : null)
      const linesSide = r.lines.length > 1 ? `Split (${r.lines.length})` : name(r.lines[0]?.accountId)
      const [dr, cr] = r.direction === 'journal'
        ? [name(r.lines.find(l => l.debit > 0)?.accountId), name(r.lines.find(l => l.credit > 0)?.accountId)]
        : r.direction === 'receipt' ? [name(r.paymentAccountId), linesSide] : [linesSide, name(r.paymentAccountId)]
      const side = (tag: string, v: string | null | undefined) => <div><span style={{ color: P.textMuted, fontSize: 11, fontWeight: 700 }}>{tag} </span>{v ? <span style={{ fontWeight: 600 }}>{v}</span> : <span style={{ color: '#DC2626', fontWeight: 600 }}>Choose account</span>}</div>
      return <div style={{ lineHeight: 1.35 }}>{side('Dr', dr)}{side('Cr', cr)}</div>
    } },
    { key: 'amount', label: 'Amount', width: 120, align: 'right', render: r => <b>{fmtMoney(r.amount, r.currency)}</b> },
    { key: 'voucher', label: 'Voucher', width: 120, align: 'center', render: r => r.voucher
      ? <span style={chip(r.voucher.status === 'posted' ? '#DCFCE7' : '#FEF3C7', r.voucher.status === 'posted' ? '#166534' : '#92400E')}>{r.voucher.status === 'posted' ? r.voucher.voucherNumber : `Draft ${r.voucherType ?? ''}`}</span>
      : r.voucherType ? <span style={chip('#F1F5F9', '#334155')}>{r.voucherType}</span> : null },
    { key: 'flags', label: 'Notes', width: 150, render: r => (
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
        {r.source === 'rule' && <span style={chip('#EDE9FE', '#5B21B6')}>Rule</span>}
        {r.source === 'memory' && <span style={chip('#DCFCE7', '#166534')}>Memory</span>}
        {r.source === 'ai' && !!r.confidence && <span style={chip(r.confidence >= 0.7 ? '#E0F2F4' : '#FEF3C7', r.confidence >= 0.7 ? '#0E5F6E' : '#92400E')}>AI {Math.round(r.confidence * 100)}%</span>}
        {r.duplicateOfId && <span style={chip('#FEE2E2', '#991B1B')}>Duplicate?</span>}
        {r.error && r.status !== 'reading' && <span title={r.error} style={chip('#FEF3C7', '#92400E')}>Check</span>}
      </div>
    ) },
    { key: 'actions', label: 'Actions', width: 150, align: 'center', resizable: false, render: r => (
      <div style={{ display: 'flex', gap: 5, justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
        {r.status === 'review' && <><button onClick={() => one(r.id, 'add')} style={smallBtn(P.teal)}>Add</button><button onClick={() => one(r.id, 'exclude')} style={smallBtn('#fff', '#DC2626', `1px solid ${P.border}`)}>Exclude</button></>}
        {r.status === 'draft' && <><button onClick={() => one(r.id, 'post')} style={smallBtn(P.teal)}>Post</button><button onClick={() => one(r.id, 'delete-draft')} style={smallBtn('#fff', '#DC2626', `1px solid ${P.border}`)}>Delete</button></>}
        {r.status === 'excluded' && <button onClick={() => one(r.id, 'restore')} style={smallBtn('#fff', P.teal, `1px solid ${P.border}`)}>Restore</button>}
      </div>
    ) },
  ]

  const noKey = settings && !settings.geminiKey && !settings.groqKey
  const banner = !wa ? null
    : !wa.running ? { bg: '#FEE2E2', fg: '#991B1B', text: 'The WhatsApp service is not running on the server. Nothing new can come in until it runs.' }
    : wa.status !== 'connected' ? { bg: '#FEF3C7', fg: '#92400E', text: isAdmin ? 'WhatsApp is not connected. Open Settings to link the spare WhatsApp.' : 'WhatsApp is not connected. Ask the Admin to link it.' }
    : wa.chats.every(c => !c.linked) ? { bg: '#FEF3C7', fg: '#92400E', text: isAdmin ? 'WhatsApp is connected, but no chat is linked yet. Open Settings and link a group or chat.' : 'WhatsApp is connected, but no chat is linked yet. Ask the Admin to link one.' }
    : null

  return (
    <>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
      {open && opts && <InboxReview item={open} options={opts} onClose={() => setOpen(null)} onChanged={m => { notify(m); setOpen(null); fetchAll(true) }} />}
      {isAdmin && showSettings && <InboxSettings onClose={() => { setShowSettings(false); fetchAll(true) }} notify={notify} />}
      {rulesOpen && opts && <InboxRules options={opts} start={rulesOpen.start} notify={notify} onClose={() => { setRulesOpen(null); fetchAll(true) }} />}

      <PageShell>
        <PageHeader title="WhatsApp Inbox" actions={<>
          {wa && <span style={chip(wa.status === 'connected' ? '#DCFCE7' : '#F1F5F9', wa.status === 'connected' ? '#166534' : '#475569')}>
            {wa.status === 'connected' ? `WhatsApp connected, ${wa.chats.filter(c => c.linked).length} linked` : 'WhatsApp not connected'}
          </span>}
          <SecondaryButton onClick={() => setRulesOpen({ start: null })}>Rules</SecondaryButton>
          {isAdmin && <SecondaryButton onClick={() => setShowSettings(true)}>Settings</SecondaryButton>}
        </>} />

        {banner && <div style={{ background: banner.bg, color: banner.fg, borderRadius: 10, padding: '9px 14px', fontSize: 13, marginBottom: 8, fontFamily: F }}>{banner.text}</div>}
        {noKey && <div style={{ background: '#FEF3C7', color: '#92400E', borderRadius: 10, padding: '9px 14px', fontSize: 13, marginBottom: 8, fontFamily: F }}>No AI key yet: receipts arrive but must be filled in by hand. Add the free Gemini key in Settings.</div>}

        {/* "Make this a rule?": the same payee added to the same account three times */}
        {suggest.map(sg => (
          <div key={sg.payeeKey} style={{ display: 'flex', alignItems: 'center', gap: 10, background: '#EDE9FE', color: '#4C1D95', borderRadius: 10, padding: '8px 14px', fontSize: 13, marginBottom: 8, fontFamily: F }}>
            <span style={{ flex: 1 }}>You put <b>{sg.payee}</b> under <b>{sg.accountName}</b> {sg.times} times. Make it a rule?</span>
            <button onClick={() => setRulesOpen({ start: { name: sg.payee, payeeContains: sg.payee, direction: sg.direction, accountId: sg.accountId } })} style={smallBtn('#5B21B6')}>Make a rule</button>
            <button onClick={() => apiPost<RuleSuggestion[]>('/inbox/rules/suggestions/dismiss', { payeeKey: sg.payeeKey }).then(setSuggest).catch(() => {})} style={smallBtn('transparent', '#5B21B6', '1px solid #C4B5FD')}>No thanks</button>
          </div>
        ))}

        <FilterBar>
          <FilterPills value={tab} onChange={v => { setTab(v); setPage(1) }} options={[
            ['review', `For review${counts ? ` (${counts.review})` : ''}`],
            ['draft', `Drafts${counts ? ` (${counts.draft})` : ''}`],
            ['posted', 'Posted'],
            ['excluded', 'Excluded'],
          ] as const} />
          <FilterSearch value={search} onChange={v => { setSearch(v); setPage(1) }} placeholder="Payee, memo, chat" width={220} />
          {data && <FilterCount>{data.total} item{data.total === 1 ? '' : 's'}</FilterCount>}
        </FilterBar>

        {(tab === 'review' || tab === 'draft') && rows.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 8px', fontFamily: F }}>
            <button onClick={() => setSel(allOn ? new Set() : new Set(rows.map(r => r.id)))} style={smallBtn('#fff', P.navy, `1px solid ${P.border}`)}>{allOn ? 'Clear selection' : 'Select all on this page'}</button>
            {sel.size > 0 && <>
              <span style={{ fontSize: 12.5, color: '#475569' }}>{sel.size} selected</span>
              {tab === 'review' && <button disabled={busy} onClick={() => bulk('add')} style={smallBtn(P.teal)}>Add selected as Drafts</button>}
              {tab === 'review' && <button disabled={busy} onClick={() => bulk('exclude')} style={smallBtn('#fff', '#DC2626', `1px solid ${P.border}`)}>Exclude selected</button>}
              {tab === 'draft' && <button disabled={busy} onClick={() => bulk('post')} style={smallBtn(P.teal)}>Post selected</button>}
              {tab === 'draft' && <button disabled={busy} onClick={() => confirm(`Delete ${sel.size} draft voucher(s)? The WhatsApp items move to Excluded, where they can be restored.`) && bulk('delete')} style={smallBtn('#fff', '#DC2626', `1px solid ${P.border}`)}>Delete selected</button>}
            </>}
          </div>
        )}

        <DataTable<InboxItem>
          id="whatsappInbox" rows={rows} loading={loading} rowKey={r => r.id} minWidth={1300}
          onRowClick={r => setOpen(r)}
          emptyText={tab === 'review' ? 'Nothing waiting. Pictures, PDFs and messages starting with "Meta" in linked WhatsApp chats show up here.' : tab === 'draft' ? 'No drafts. Items you Add wait here until you Post them.' : 'Nothing here.'}
          columns={columns}
        />
        {data && <Pager page={data.currentPage} lastPage={data.lastPage} perPage={data.perPage} total={data.total} shown={rows.length} noun="items" onPage={setPage} />}
      </PageShell>
    </>
  )
}
