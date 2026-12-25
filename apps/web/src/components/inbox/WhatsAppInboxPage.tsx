'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { apiGet, apiPost, errMsg } from '@/lib/api'
import { P } from '@/lib/palette'
import Toast from '@/components/ui/Toast'
import DataTable, { type Column } from '@/components/ui/DataTable'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'
import { PageShell, FilterBar, FilterPills, FilterSearch, FilterCount, Pager } from '@/components/ui/PageChrome'
import { Hero, WaGlyph } from '@/components/accounting/scenes'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import { useAuth } from '@/contexts/AuthContext'
import { Role } from '@crm/shared'
import type { Page } from '@/types'
import ConfirmPermanent from './ConfirmPermanent'
import InboxRecord from './InboxRecord'
import InboxSettings from './InboxSettings'
import InboxRules, { type RuleDraft } from './InboxRules'
import { fmtDay, fmtMoney, type InboxItem, type InboxOptions, type InboxSettings as Settings, type RuleSuggestion, type WaState } from './inboxShared'

// WhatsApp Inbox (user, 2026-12-03): what came in from the linked WhatsApp chats, QuickBooks "For
// Review" style. Review it (the AI's guess, memory or a rule), then Post it to the books.
// Admin, Accountant and Director. The WhatsApp link and the AI run in their own process on the server.

type Tab = 'review' | 'posted' | 'excluded'   // no Drafts list (user, 2026-12-05): Post adds and posts in one step; leftover drafts show in For review
type Counts = { review: number; reading: number; draft: number; posted: number; excluded: number }
const F = "'Aptos', sans-serif"
const OPEN_KEY = 'inbox.open'
const chip = (bg: string, fg: string): React.CSSProperties => ({ display: 'inline-flex', alignItems: 'center', padding: '2px 8px', borderRadius: 20, fontSize: 11, fontWeight: 700, background: bg, color: fg, whiteSpace: 'nowrap' })
const smallBtn = (bg: string, fg = '#fff', border = 'none'): React.CSSProperties => ({ padding: '3px 10px', borderRadius: 6, border, background: bg, color: fg, fontSize: 11.5, fontWeight: 700, cursor: 'pointer', fontFamily: F })

// WhatsApp's own greens, for the banner
const WA = { dark: '#075E54', mid: '#128C7E', green: '#25D366' }
const heroPill = (grad: string): React.CSSProperties => ({ display: 'inline-flex', alignItems: 'center', gap: 7, padding: '8px 16px', borderRadius: 30, border: 0, background: grad, color: '#fff', fontSize: 12, fontWeight: 600, letterSpacing: '0.02em', cursor: 'pointer', boxShadow: '0 1px 4px rgba(0,0,0,0.18)', fontFamily: F, whiteSpace: 'nowrap' })

/** `embedded`: shown as a section of Accounting (Home button, no page wrapper). `initialTab`: the list to open on, or "find:<words>" from the Accounting search bar. */
export default function WhatsAppInboxPage({ embedded = false, initialTab = null }: { embedded?: boolean; initialTab?: string | null }) {
  const [tab, setTab] = useState<Tab>((['review', 'posted', 'excluded'] as string[]).includes(initialTab ?? '') ? initialTab as Tab : 'review')
  const [search, setSearch] = useState(initialTab?.startsWith('find:') ? initialTab.slice(5) : '')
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
  const [open, setOpenItem] = useState<InboxItem | null>(null)
  // The open item survives a refresh (user, 2026-12-09)
  const setOpen = (r: InboxItem | null) => {
    setOpenItem(r)
    try { if (r) sessionStorage.setItem(OPEN_KEY, r.id); else sessionStorage.removeItem(OPEN_KEY) } catch { /* storage blocked: just not kept */ }
  }
  // Waiting items open on the Accounting screens for those who use them; Directors (no Accounting) keep the review form
  // Every entry opens on the Accounting screens (user, 2026-12-11: the old Receipt form is gone)
  const recording = !!open && !!opts
  const [showSettings, setShowSettings] = useState(false)
  // Delete, or Exclude a posted entry: asked in the Delete Sale style popup, as both take its voucher out of the books (user, 2026-12-11)
  // Undo (user, 2026-12-15): a posted entry goes back to For review, its voucher out of the books, to be posted again
  const [ask, setAsk] = useState<{ item: InboxItem; mode: 'delete' | 'exclude' | 'undo' } | null>(null)
  const askFor = (item: InboxItem, mode: 'delete' | 'exclude' | 'undo') => { setOpen(null); setAsk({ item, mode }) }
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
  // Kept for a hard refresh only: leaving the page (or clicking WhatsApp again) forgets it, so WhatsApp opens on the list
  useEffect(() => () => { try { sessionStorage.removeItem(OPEN_KEY) } catch { /* storage blocked */ } }, [])
  useEffect(() => {
    let id: string | null = null
    try { id = sessionStorage.getItem(OPEN_KEY) } catch { /* storage blocked */ }
    const r = id && !open ? data?.data.find(x => x.id === id) : null
    if (r) setOpenItem(r)
  }, [data]) // eslint-disable-line react-hooks/exhaustive-deps

  const accName = useMemo(() => new Map((opts?.accounts ?? []).map(a => [a.id, a.accountName])), [opts])
  const rows = data?.data ?? []

  async function bulk(action: 'post' | 'exclude') {
    if (action === 'post' && !confirm(`Post ${sel.size} item(s) to the books?`)) return
    setBusy(true)
    try {
      const r = await apiPost<{ done: number; failed: { id: string; error: string }[] }>('/inbox/bulk', { action, ids: [...sel] })
      notify(r.failed.length ? `${r.done} done. ${r.failed.length} could not: ${r.failed[0].error}` : `${r.done} done.`, r.failed.length ? 'error' : 'success')
      setSel(new Set()); fetchAll(true)
    } catch (e) { notify(errMsg(e), 'error') } finally { setBusy(false) }
  }
  async function one(id: string, action: 'post' | 'exclude' | 'restore' | 'delete-draft') {
    if (action === 'delete-draft' && !confirm('Delete this draft voucher? The WhatsApp item moves to Excluded, where it can be restored.')) return
    try { await apiPost(`/inbox/${id}/${action}`); notify({ post: 'Posted to the books.', exclude: 'Excluded.', restore: 'Restored.', 'delete-draft': 'Draft deleted. The item is in Excluded.' }[action]); fetchAll(true) }
    catch (e) { notify(errMsg(e), 'error') }
  }

  const toggle = (id: string) => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  const allOn = rows.length > 0 && rows.every(r => sel.has(r.id))

  const columns: Column<InboxItem>[] = [
    { key: 'sel', label: '', width: 36, resizable: false, render: r => <input type="checkbox" checked={sel.has(r.id)} onClick={e => e.stopPropagation()} onChange={() => toggle(r.id)} style={{ accentColor: P.teal, cursor: 'pointer' }} /> },
    { key: 'date', label: 'Date', width: 100, render: r => <span style={{ color: '#475569' }}>{fmtDay(r.date ?? r.receivedAt)}</span> },
    { key: 'from', label: 'From', width: 150, render: r => <div style={{ lineHeight: 1.25 }}><div style={{ fontWeight: 600, color: P.navy }}>{r.senderName ?? ''}</div><div style={{ fontSize: 11, color: P.textMuted }}>{r.chatName}</div></div> },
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
    // Posted: Undo, Exclude and Delete on right-click; For review and Excluded keep a narrow column (user, 2026-12-17)
    ...(tab === 'posted' ? [] : [{ key: 'actions', label: 'Actions', width: 140, align: 'center' as const, resizable: false, render: (r: InboxItem) => (
      <div style={{ display: 'flex', gap: 5, justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
        {r.status === 'review' && <><button onClick={() => one(r.id, 'post')} style={smallBtn(P.teal)}>Post</button><button onClick={() => one(r.id, 'exclude')} style={smallBtn('#fff', '#DC2626', `1px solid ${P.border}`)}>Exclude</button></>}
        {r.status === 'draft' && <><button onClick={() => one(r.id, 'post')} style={smallBtn(P.teal)}>Post</button><button onClick={() => one(r.id, 'delete-draft')} style={smallBtn('#fff', '#DC2626', `1px solid ${P.border}`)}>Delete</button></>}
        {r.status === 'excluded' && <button onClick={() => one(r.id, 'restore')} style={smallBtn('#fff', P.teal, `1px solid ${P.border}`)}>Restore</button>}
        {r.status === 'posted' && <><button onClick={() => askFor(r, 'undo')} style={smallBtn('#fff', P.teal, `1px solid ${P.border}`)}>Undo</button><button onClick={() => askFor(r, 'exclude')} style={smallBtn('#fff', '#475569', `1px solid ${P.border}`)}>Exclude</button></>}
        {(r.status === 'posted' || r.status === 'excluded') && <button onClick={() => askFor(r, 'delete')} style={smallBtn('#fff', '#DC2626', `1px solid ${P.border}`)}>Delete</button>}
      </div>
    ) }]),
  ]
  const menu = useRowMenu<InboxItem>()

  const noKey = settings && !settings.geminiKey && !settings.groqKey
  const banner = !wa ? null
    : !wa.running ? { bg: '#FEE2E2', fg: '#991B1B', text: 'The WhatsApp service is not running on the server. Nothing new can come in until it runs.' }
    : wa.status !== 'connected' ? { bg: '#FEF3C7', fg: '#92400E', text: isAdmin ? 'WhatsApp is not connected. Open Settings to link the spare WhatsApp.' : 'WhatsApp is not connected. Ask the Admin to link it.' }
    : wa.chats.every(c => !c.linked) ? { bg: '#FEF3C7', fg: '#92400E', text: isAdmin ? 'WhatsApp is connected, but no chat is linked yet. Open Settings and link a group or chat.' : 'WhatsApp is connected, but no chat is linked yet. Ask the Admin to link one.' }
    : null
  const linked = wa?.chats.filter(c => c.linked).length ?? 0
  const Wrap = embedded ? 'div' : PageShell

  return (
    <>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
      {ask && (() => {
        const { item: a, mode } = ask
        const gone = <span className="font-semibold text-red-600">permanently deleted</span>
        const v = a.voucher?.voucherNumber
        return (
          <ConfirmPermanent title={mode === 'delete' ? 'Permanently Delete Record' : mode === 'undo' ? 'Undo Posting' : 'Exclude Posted Entry'} label={mode === 'delete' ? 'Yes, Delete Permanently' : mode === 'undo' ? 'Yes, Undo' : 'Yes, Exclude'}
            name={<>{[a.payee, fmtMoney(a.amount, a.currency)].filter(Boolean).join(', ') || 'WhatsApp entry'}{v ? <><br />Voucher {v}</> : null}</>}
            onClose={() => setAsk(null)}
            onConfirm={async () => { await apiPost(`/inbox/${a.id}/${mode === 'undo' ? 'reopen' : mode}`); setAsk(null); notify(mode === 'delete' ? 'Entry deleted.' : mode === 'undo' ? 'Posting undone. The entry is back in For review.' : 'Entry excluded. Its voucher is out of the books.'); fetchAll(true) }}>
            {mode === 'undo'
              ? <>Its voucher will be {gone} from all of Accounting. The entry goes back to For review, where it can be corrected and posted again. Are you sure?</>
              : mode === 'exclude'
              ? <>Its voucher will be {gone} from all of Accounting and cannot be recovered. The entry moves to Excluded, where it can be restored and recorded again. Are you sure?</>
              : v
                ? <>This entry and its voucher will be {gone} from the WhatsApp Inbox and all of Accounting, and cannot be recovered. Are you absolutely sure?</>
                : <>This record will be {gone} and cannot be recovered. Are you absolutely sure?</>}
          </ConfirmPermanent>
        )
      })()}
      {isAdmin && showSettings && <InboxSettings onClose={() => { setShowSettings(false); fetchAll(true) }} notify={notify} />}
      {rulesOpen && opts && <InboxRules options={opts} start={rulesOpen.start} notify={notify} onClose={() => { setRulesOpen(null); fetchAll(true) }} />}

      {/* 16px/24px padding outside Accounting too, so the banner photo reaches the page corner the same way */}
      <Wrap {...(embedded ? {} : { style: { padding: '16px 24px 20px' } })}>
        {recording ? (
          <InboxRecord key={`${open.id}-${open.status}`} item={open} onClose={() => setOpen(null)}
            onReopened={(r: InboxItem) => { setOpen(r); fetchAll(true) }}
            onSaved={() => { notify(open.status === 'posted' ? 'Changes saved.' : 'Posted to the books.'); setOpen(null); fetchAll(true) }} />
        ) : <>
        {/* Banner like Accounting Home, with WhatsApp's greens (user, 2026-12-05) */}
        <Hero scene="whatsapp" height={180} home={embedded} style={{ marginBottom: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 52 }}>
            <span style={{ width: 36, height: 36, borderRadius: '50%', background: `linear-gradient(135deg, ${WA.green}, ${WA.mid})`, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
              <WaGlyph size={20} />
            </span>
            <h1 style={{ margin: 0, fontFamily: "'Faster One', cursive", fontSize: 26, fontWeight: 400, textTransform: 'uppercase', color: P.teal, lineHeight: 1.15 }}>WhatsApp Inbox</h1>
          </div>
          {wa && (
            <p style={{ margin: '6px 0 0', display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: P.textMuted, fontFamily: F }}>
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: wa.status === 'connected' ? WA.green : '#F59E0B', flexShrink: 0 }} />
              {wa.status === 'connected' ? `WhatsApp connected, ${linked} chat${linked === 1 ? '' : 's'} linked` : 'WhatsApp not connected'}
            </p>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 16 }}>
            <button type="button" onClick={() => setRulesOpen({ start: null })} style={heroPill(`linear-gradient(135deg, ${WA.dark} 0%, ${WA.mid} 100%)`)}>
              <svg width={15} height={15} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25H12" /></svg>
              Rules
            </button>
            {isAdmin && (
              <button type="button" onClick={() => setShowSettings(true)} style={heroPill(`linear-gradient(135deg, ${WA.mid} 0%, ${WA.green} 100%)`)}>
                <svg width={15} height={15} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M10.343 3.94c.09-.542.56-.94 1.11-.94h1.093c.55 0 1.02.398 1.11.94l.149.894c.07.424.384.764.78.93.398.164.855.142 1.205-.108l.737-.527a1.125 1.125 0 011.45.12l.773.774c.39.389.44 1.002.12 1.45l-.527.737c-.25.35-.272.806-.107 1.204.165.397.505.71.93.78l.893.15c.543.09.94.559.94 1.109v1.094c0 .55-.397 1.02-.94 1.11l-.894.149c-.424.07-.764.383-.929.78-.165.398-.143.854.107 1.204l.527.738c.32.447.269 1.06-.12 1.45l-.774.773a1.125 1.125 0 01-1.449.12l-.738-.527c-.35-.25-.806-.272-1.203-.107-.398.165-.71.505-.781.929l-.149.894c-.09.542-.56.94-1.11.94h-1.094c-.55 0-1.019-.398-1.11-.94l-.148-.894c-.071-.424-.384-.764-.781-.93-.398-.164-.854-.142-1.204.108l-.738.527c-.447.32-1.06.269-1.45-.12l-.773-.774a1.125 1.125 0 01-.12-1.45l.527-.737c.25-.35.272-.806.108-1.204-.165-.397-.506-.71-.93-.78l-.894-.15c-.542-.09-.94-.56-.94-1.109v-1.094c0-.55.398-1.02.94-1.11l.894-.149c.424-.07.765-.383.93-.78.165-.398.143-.854-.108-1.204l-.526-.738a1.125 1.125 0 01.12-1.45l.773-.773a1.125 1.125 0 011.45-.12l.737.527c.35.25.807.272 1.204.107.397-.165.71-.505.78-.929l.15-.894zM15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                Settings
              </button>
            )}
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, padding: '7px 14px', borderRadius: 30, background: '#fff', border: `1px solid ${WA.green}55`, color: WA.dark, fontSize: 12, fontWeight: 600, fontFamily: F }}>
              <WaGlyph size={14} color={WA.green} />
              Send a photo, a PDF, or a message that starts with &ldquo;{settings?.words?.entry ?? 'Meta'}&rdquo;
            </span>
          </div>
        </Hero>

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
            ['posted', 'Posted'],
            ['excluded', 'Excluded'],
          ] as const} />
          <FilterSearch value={search} onChange={v => { setSearch(v); setPage(1) }} placeholder="Payee, memo, chat" width={220} />
          {data && <FilterCount>{data.total} item{data.total === 1 ? '' : 's'}</FilterCount>}
        </FilterBar>

        {tab === 'review' && rows.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 8px', fontFamily: F }}>
            <button onClick={() => setSel(allOn ? new Set() : new Set(rows.map(r => r.id)))} style={smallBtn('#fff', P.navy, `1px solid ${P.border}`)}>{allOn ? 'Clear selection' : 'Select all on this page'}</button>
            {sel.size > 0 && <>
              <span style={{ fontSize: 12.5, color: '#475569' }}>{sel.size} selected</span>
              <button disabled={busy} onClick={() => bulk('post')} style={smallBtn(P.teal)}>Post selected</button>
              <button disabled={busy} onClick={() => bulk('exclude')} style={smallBtn('#fff', '#DC2626', `1px solid ${P.border}`)}>Exclude selected</button>
            </>}
          </div>
        )}

        <DataTable<InboxItem>
          id="whatsappInbox" rows={rows} loading={loading} rowKey={r => r.id} minWidth={1300}
          onRowClick={r => setOpen(r)}
          onRowContextMenu={tab === 'posted' ? (e, r) => menu.open(e, r) : undefined}
          rowStyle={tab === 'posted' ? () => ({ cursor: 'context-menu' }) : undefined}
          emptyText={tab === 'review' ? `Nothing waiting. Pictures, PDFs and messages starting with "${settings?.words?.entry ?? 'Meta'}" in linked WhatsApp chats show up here.` : 'Nothing here.'}
          columns={columns}
        />
        {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[
          { label: 'Open', onClick: () => setOpen(menu.menu!.row) },
          { label: 'Undo posting', onClick: () => askFor(menu.menu!.row, 'undo') },
          { label: 'Exclude', tone: 'warn', onClick: () => askFor(menu.menu!.row, 'exclude') },
          { label: 'Delete permanently', tone: 'danger', onClick: () => askFor(menu.menu!.row, 'delete') },
        ]} />}
        {data && <Pager page={data.currentPage} lastPage={data.lastPage} perPage={data.perPage} total={data.total} shown={rows.length} noun="items" onPage={setPage} />}
        </>}
      </Wrap>
    </>
  )
}
