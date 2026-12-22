'use client'

// HR > Interviews: schedule candidates (emailed the date, time and position), take walk-ins,
// run the interview on the form for the role, reschedule no-shows, and keep the full trail.
// Redesigned (user, 2026-12-23): a Dashboard tab, no cards over the list, one sectioned filter row, right-click Open or
// Duplicate, and the schedule / walk-in form and an opened interview fill the screen instead of a dialog or drawer.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { P } from '@/lib/palette'
import { apiGet, errMsg } from '@/lib/api'
import { fileHref } from '@/lib/storage'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import DataTable, { type Column } from '@/components/ui/DataTable'
import PillSelect from '@/components/ui/PillSelect'
import Toast from '@/components/ui/Toast'
import { PageShell, PageHeader, FilterBar, FilterSep, FilterPills, FilterSearch, FilterDate, FilterCount, FilterButton, PrimaryButton, SecondaryButton, PlusIcon, Pager } from '@/components/ui/PageChrome'
import { Svg, withAlpha } from '@/components/sales/saleUi'
import CandidateModal from './CandidateModal'
import InterviewDrawer from './InterviewDrawer'
import FormsManager from './FormsManager'
import InterviewsDashboard, { type Drill } from './InterviewsDashboard'
import { FONT, IC, RESULT, OPEN_INTERVIEW_EVENT, INTERVIEWS_CHANGED_EVENT, StatusPill, ResultPill, Segmented, fmtDay, fmtTime, relTime, useNow, type InterviewRow, type Meta, type FormFull, type InterviewFull } from './shared'
import { useKept } from '@/lib/drill'

type View = 'today' | 'upcoming' | 'awaiting' | 'completed' | 'no_show' | 'cancelled' | 'walk_in' | 'all'
const VIEWS: [View, string][] = [['today', 'Today'], ['upcoming', 'Upcoming'], ['awaiting', 'Waiting'], ['completed', 'Completed'], ['no_show', 'No-show'], ['cancelled', 'Cancelled'], ['all', 'All']]
const daysSince = (d: string, now: number) => Math.floor((now - new Date(d).getTime()) / 86_400_000)
interface PageData { data: InterviewRow[]; total: number; currentPage: number; lastPage: number; perPage: number }

export default function InterviewsPage() {
  const now = useNow()
  const [tab, setTab] = useKept<'dashboard' | 'interviews' | 'forms'>('tab', 'dashboard')
  const [view, setView] = useKept<View>('view', 'upcoming')
  const [result, setResult] = useKept('result', '')
  const [kind, setKind] = useKept('kind', '')
  const [interviewerId, setInterviewerId] = useKept('by', '')
  const [from, setFrom] = useKept('from', '')
  const [to, setTo] = useKept('to', '')
  const [search, setSearch] = useKept('q', '')
  const [searchInput, setSearchInput] = useState(search)
  const [page, setPage] = useKept('page', 1)

  const [data, setData] = useState<PageData | null>(null)
  const [loading, setLoading] = useState(true)
  const [meta, setMeta] = useState<Meta | null>(null)
  const [forms, setForms] = useState<FormFull[]>([])
  const [openId, setOpenId] = useState<string | null>(null)
  const [creating, setCreating] = useState<'schedule' | 'walkin' | null>(null)
  const [copyFrom, setCopyFrom] = useState<InterviewFull | null>(null)
  const [ctx, setCtx] = useState<{ x: number; y: number; row: InterviewRow } | null>(null)
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  const notify = useCallback((message: string, type: 'success' | 'error' = 'success') => setToast({ message, type }), [])
  const closeToast = useCallback(() => setToast(null), [])

  const load = useCallback(async () => {
    setData(await apiGet<PageData>('/interviews', { view, result, kind, interviewerId, from, to, search, page })); setLoading(false)
  }, [view, result, kind, interviewerId, from, to, search, page])
  const loadForms = useCallback(() => Promise.all([apiGet<Meta>('/interviews/meta').then(setMeta), apiGet<FormFull[]>('/interview-forms').then(setForms)]), [])

  useEffect(() => { setLoading(true); load().catch(e => { setLoading(false); notify(errMsg(e, 'Could not load interviews.'), 'error') }) }, [load, notify])
  useEffect(() => { loadForms().catch(() => {}) }, [loadForms])
  useAutoRefresh(load)

  // Opened from the 30 minute reminder (?id=... on arrival, or an event while already here)
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('id')
    if (id) { setOpenId(id); window.history.replaceState(null, '', window.location.pathname) }
    const h = (e: Event) => setOpenId((e as CustomEvent<string>).detail)
    window.addEventListener(OPEN_INTERVIEW_EVENT, h)
    return () => window.removeEventListener(OPEN_INTERVIEW_EVENT, h)
  }, [])

  const choose = (v: View) => { setView(v); setPage(1) }
  // A figure on the Dashboard opens the list behind it
  const drill = (d: Drill) => {
    setView(d.view as View); setResult(d.result ?? ''); setInterviewerId(d.interviewerId ?? ''); setKind('')
    setFrom(d.from ?? ''); setTo(d.to ?? ''); setSearch(d.search ?? ''); setSearchInput(d.search ?? ''); setPage(1); setTab('interviews')
  }
  const reset = () => { setFrom(''); setTo(''); setSearch(''); setSearchInput(''); setResult(''); setKind(''); setInterviewerId(''); setPage(1) }
  const hasFilters = !!(from || to || search || result || kind || interviewerId)
  const duplicate = async (id: string) => {
    try { setCopyFrom(await apiGet<InterviewFull>(`/interviews/${id}`)); setOpenId(null); setCreating('schedule') }
    catch (e) { notify(errMsg(e, 'Could not copy this interview.'), 'error') }
  }

  const columns: Column<InterviewRow>[] = useMemo(() => [
    { key: 'when', label: 'When', width: 150, render: r => r.scheduledAt ? (
      <div>
        <div style={{ fontWeight: 700, color: P.navy }}>{fmtDay(r.scheduledAt)}, {fmtTime(r.scheduledAt)}</div>
        {r.status === 'ARRIVED' && <div style={{ fontSize: 11.5, fontWeight: 700, color: daysSince(r.arrivedAt ?? r.createdAt, now) >= 10 ? '#DC2626' : '#D97706' }}>Waiting {daysSince(r.arrivedAt ?? r.createdAt, now)} days</div>}
        {r.status === 'SCHEDULED' && <div style={{ fontSize: 11.5, fontWeight: 600, color: new Date(r.scheduledAt).getTime() < now ? '#DC2626' : new Date(r.scheduledAt).getTime() - now < 60 * 60_000 ? '#D97706' : P.textMuted }}>{relTime(r.scheduledAt, now)}</div>}
      </div>
    ) : (
      <div>
        <div style={{ fontWeight: 700, color: P.navy }}>{fmtDay(r.createdAt)}, {fmtTime(r.createdAt)}</div>
        <div style={{ fontSize: 11.5, fontWeight: 600, color: '#D97706' }}>{r.status === 'ARRIVED' ? `Walk-in, waiting ${daysSince(r.arrivedAt ?? r.createdAt, now)} days` : 'Walk-in'}</div>
      </div>
    ) },
    { key: 'candidate', label: 'Candidate', width: 210, render: r => (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontWeight: 700, color: P.navy }}>{r.candidate.fullName}</div>
          <div style={{ fontSize: 11.5, color: P.textMuted }}>{r.candidate.phone}{r.candidate.city ? `, ${r.candidate.city}` : ''}</div>
        </div>
        {r.candidate.cvKey && <a href={fileHref(r.candidate.cvKey, { name: r.candidate.cvName ?? 'CV' })} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} title="Open CV"
          style={{ display: 'flex', alignItems: 'center', gap: 3, padding: '2px 7px', borderRadius: 6, background: withAlpha(P.teal, 0.1), color: P.teal, fontSize: 11, fontWeight: 700, textDecoration: 'none' }}><Svg d={IC.doc} size={12} />CV</a>}
      </div>
    ) },
    { key: 'position', label: 'Position', width: 170, render: r => (
      <div>
        <div style={{ fontWeight: 600, color: P.navy }}>{r.position}</div>
        {r.form && r.form.name !== r.position && <div style={{ fontSize: 11.5, color: P.textMuted }}>{r.form.name}</div>}
      </div>
    ) },
    { key: 'mode', label: 'Mode', width: 90, render: r => r.mode },
    { key: 'interviewer', label: 'Interviewer', width: 140, render: r => r.interviewer?.displayName ?? '' },
    { key: 'status', label: 'Status', width: 140, render: r => (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
        <StatusPill s={r.status} />
        {r.rescheduleCount > 0 && <span style={{ fontSize: 11, color: '#B45309', fontWeight: 600 }}>Rescheduled {r.rescheduleCount}x</span>}
      </div>
    ) },
    { key: 'result', label: 'Result', width: 130, render: r => (
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <ResultPill r={r.result} />
        {r.rating ? <span style={{ fontSize: 12, fontWeight: 700, color: '#B7791F' }}>★ {r.rating}</span> : null}
      </div>
    ) },
  ], [now])

  const rows = data?.data ?? []

  const closeForm = () => { setCreating(null); setCopyFrom(null) }
  const changed = () => { load().catch(() => {}); loadForms().catch(() => {}); window.dispatchEvent(new Event(INTERVIEWS_CHANGED_EVENT)) }
  const interviewerOpts = [{ value: '', label: 'Any interviewer' }, ...(meta?.interviewers ?? []).map(u => ({ value: u.id, label: u.displayName }))]

  return (
    <>
      <PageShell>
        {creating ? (
          <CandidateModal mode={creating} meta={meta} copyFrom={copyFrom} onClose={closeForm}
            onSaved={(iv: InterviewFull) => {
              const was = creating
              closeForm(); load().catch(() => {})
              const mailed = iv.events.some(e => e.type === 'EMAIL_SENT'), failed = iv.events.some(e => e.type === 'EMAIL_FAILED')
              notify(was === 'walkin' ? 'Walk-in added, the interview has started' : mailed ? 'Interview scheduled and the invitation emailed' : failed ? 'Interview scheduled, but the email could not be sent' : 'Interview scheduled', failed ? 'error' : 'success')
              if (was === 'walkin') setOpenId(iv.id)
            }} />
        ) : openId ? (
          <InterviewDrawer id={openId} meta={meta} forms={forms} onClose={() => setOpenId(null)} onOpen={setOpenId} notify={notify}
            onDuplicate={iv => { setCopyFrom(iv); setOpenId(null); setCreating('schedule') }} onChanged={changed} />
        ) : <>
          <PageHeader title="Interviews" actions={tab !== 'forms' ? <>
            <SecondaryButton onClick={() => setCreating('walkin')}><Svg d={IC.walk} size={14} /> Walk-in</SecondaryButton>
            <PrimaryButton onClick={() => setCreating('schedule')}><PlusIcon /> Schedule Interview</PrimaryButton>
          </> : undefined}>
            <Segmented value={tab} onChange={setTab} options={[['dashboard', 'Dashboard'], ['interviews', 'Interviews'], ['forms', 'Interview Forms']]} />
          </PageHeader>

          {tab === 'forms' ? (
            <FormsManager forms={forms} reload={loadForms} notify={notify} />
          ) : tab === 'dashboard' ? (
            <InterviewsDashboard onDrill={drill} notify={notify} />
          ) : <>
            <FilterBar>
              <FilterPills value={view} onChange={v => choose(v)} options={VIEWS} />
              <FilterSep />
              <PillSelect value={result} onChange={v => { setResult(v); setPage(1) }} dimValue="" minWidth={120}
                options={[{ value: '', label: 'Any result' }, ...(['SELECTED', 'ON_HOLD', 'REJECTED', 'PENDING'] as const).map(r => ({ value: r, label: RESULT[r].label }))]} />
              <PillSelect value={kind} onChange={v => { setKind(v); setPage(1) }} dimValue="" minWidth={110}
                options={[{ value: '', label: 'Any kind' }, { value: 'SCHEDULED', label: 'Scheduled' }, { value: 'WALK_IN', label: 'Walk-in' }]} />
              <PillSelect value={interviewerId} onChange={v => { setInterviewerId(v); setPage(1) }} dimValue="" minWidth={140} options={interviewerOpts} />
              <FilterSep />
              <FilterDate value={from} onChange={v => { setFrom(v); setPage(1) }} title="From" />
              <FilterDate value={to} onChange={v => { setTo(v); setPage(1) }} title="To" />
              <FilterSep />
              <FilterSearch value={searchInput} onChange={setSearchInput} onEnter={() => { setPage(1); setSearch(searchInput.trim()) }} placeholder="Name, phone, CNIC, position" width={190} />
              {hasFilters && <FilterButton onClick={reset}>Reset</FilterButton>}
              {data && <FilterCount>{data.total} interview{data.total !== 1 ? 's' : ''}</FilterCount>}
            </FilterBar>

            <DataTable<InterviewRow>
              id="interviews"
              rows={rows}
              loading={loading}
              rowKey={r => r.id}
              onRowClick={r => setOpenId(r.id)}
              onRowContextMenu={(e, row) => { e.preventDefault(); setCtx({ x: e.clientX, y: e.clientY, row }) }}
              emptyText={view === 'today' ? 'No interviews today.' : view === 'upcoming' ? 'Nothing scheduled. Click Schedule Interview to book one.' : 'No interviews here.'}
              rowStyle={r => (r.status === 'CANCELLED' ? { opacity: 0.6, cursor: 'pointer' } : { cursor: 'pointer' })}
              columns={columns}
            />
            {data && <Pager page={data.currentPage} lastPage={data.lastPage} perPage={data.perPage} total={data.total} shown={rows.length} noun="interviews" onPage={setPage} />}
          </>}
        </>}
      </PageShell>

      {/* Right-click on a row: open it, or copy its details into a new interview */}
      {ctx && <>
        <div style={{ position: 'fixed', inset: 0, zIndex: 1200 }} onClick={() => setCtx(null)} onContextMenu={e => { e.preventDefault(); setCtx(null) }} />
        <div style={{ position: 'fixed', left: ctx.x, top: ctx.y, zIndex: 1201, background: '#fff', border: `1px solid ${P.border}`, borderRadius: 8, boxShadow: '0 10px 30px rgba(0,0,0,0.15)', padding: 4, minWidth: 170, fontFamily: FONT }}>
          {([['Open', () => setOpenId(ctx.row.id)], ['Duplicate', () => duplicate(ctx.row.id)]] as [string, () => void][]).map(([label, go]) => (
            <button key={label} type="button" onClick={() => { setCtx(null); go() }}
              style={{ display: 'block', width: '100%', textAlign: 'left', padding: '7px 12px', border: 0, background: 'transparent', borderRadius: 6, fontSize: 12.5, fontWeight: 700, color: P.navy, cursor: 'pointer', fontFamily: FONT }}
              onMouseEnter={e => (e.currentTarget.style.background = '#F1F5F9')} onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>{label}</button>
          ))}
        </div>
      </>}
      {toast && <div style={{ position: 'relative', zIndex: 1300 }}><Toast message={toast.message} type={toast.type} onClose={closeToast} /></div>}
    </>
  )
}
