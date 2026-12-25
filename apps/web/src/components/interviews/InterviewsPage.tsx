'use client'

// Interviews module (sidebar: Interviews, /hr): schedule candidates (emailed the date, time and position),
// take walk-ins, run the interview on the form, reschedule no-shows, keep the full trail, make the selected employees.
// Screens, kept in the address so Back returns to them: Home (HrHome), the list grouped by stage (Today's Desk,
// Scheduled, Decisions, All), the Dashboard and the Interview Form. A form or an opened interview fills the screen.
// A walk-in or a new booking starts from Home only (user, 2026-12-25). More sections go in as more screens here, with their pill and shortcut on HrHome.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { P } from '@/lib/palette'
import { apiGet, errMsg } from '@/lib/api'
import { fileHref } from '@/lib/storage'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import DataTable, { type Column } from '@/components/ui/DataTable'
import PillSelect from '@/components/ui/PillSelect'
import Toast from '@/components/ui/Toast'
import { PageShell, FilterBar, FilterSep, FilterPills, FilterSearch, FilterCount, FilterButton, Pager, HeadPills } from '@/components/ui/PageChrome'
import { Svg } from '@/components/sales/saleUi'
import CandidateModal from './CandidateModal'
import InterviewDrawer from './InterviewDrawer'
import FormsManager from './FormsManager'
import InterviewsDashboard, { type Dash, type Drill } from './InterviewsDashboard'
import HrHome, { type HrScreen } from './HrHome'
import { FONT, IC, OPEN_INTERVIEW_EVENT, INTERVIEWS_CHANGED_EVENT, StatusPill, ResultPill, ScreenHead, addToTeamHref, PeriodFilter, periodRange, STAGES, LANES, lanesOf, laneFor, fmtDay, fmtTime, relTime, useNow, type InterviewRow, type Meta, type FormFull, type InterviewFull, type Lane, type Period, type Stage } from './shared'
import { useKept } from '@/lib/drill'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'
import { PersonLink } from '@/components/profile/ProfilePage'

interface PageData { data: InterviewRow[]; total: number; currentPage: number; lastPage: number; perPage: number }
const daysSince = (d: string, now: number) => Math.floor((now - new Date(d).getTime()) / 86_400_000)
const EMPTY: Partial<Record<Lane, string>> = { today: 'No interviews today.', upcoming: 'Nothing scheduled. Book one with Schedule interview on Home.', waiting: 'Nobody is waiting.', decide: 'Every interview has a result.', to_add: 'Every selected candidate is in My Team.', in_team: 'Nobody was added to My Team from an interview yet.' }

export default function InterviewsPage() {
  const now = useNow()
  const router = useRouter()
  const { user: me } = useAuth()
  const fromTeam = useRef(false)   // opened from a person in My Team: Back returns there
  const [screen, setScreen] = useKept<HrScreen>('screen', 'home')
  const [lane, setLane] = useKept<Lane>('lane', 'today')
  const [kind, setKind] = useKept('kind', '')
  const [interviewerId, setInterviewerId] = useKept('by', '')
  const [period, setPeriod] = useKept<Period>('period', 'all')
  const [cf, setCf] = useKept('from', '')
  const [ct, setCt] = useKept('to', '')
  const [from, to] = period === 'custom' ? [cf, ct] : periodRange(period, true)
  const [search, setSearch] = useKept('q', '')
  const [searchInput, setSearchInput] = useState(search)
  const [page, setPage] = useKept('page', 1)

  const [data, setData] = useState<PageData | null>(null)
  const [loading, setLoading] = useState(true)
  const [home, setHome] = useState<{ dash: Dash | null; today: InterviewRow[] | null; waiting: InterviewRow[] | null }>({ dash: null, today: null, waiting: null })
  const [meta, setMeta] = useState<Meta | null>(null)
  const [forms, setForms] = useState<FormFull[]>([])
  const [openId, setOpenId] = useState<string | null>(null)
  const [creating, setCreating] = useState<'schedule' | 'walkin' | null>(null)
  const [copyFrom, setCopyFrom] = useState<InterviewFull | null>(null)
  const [ctx, setCtx] = useState<{ x: number; y: number; row: InterviewRow } | null>(null)
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  const notify = useCallback((message: string, type: 'success' | 'error' = 'success') => setToast({ message, type }), [])
  const closeToast = useCallback(() => setToast(null), [])

  const L = LANES[lane] ?? LANES.today
  const load = useCallback(async () => {
    if (screen === 'home') {
      const [dash, t, w] = await Promise.all([
        apiGet<Dash>('/interviews/dashboard'),
        apiGet<PageData>('/interviews', { view: 'today' }),
        apiGet<PageData>('/interviews', { view: 'awaiting' }),
      ])
      setHome({ dash, today: t.data, waiting: [...w.data].sort((a, b) => new Date(a.arrivedAt ?? a.createdAt).getTime() - new Date(b.arrivedAt ?? b.createdAt).getTime()) })
    } else if (screen === 'list') {
      setData(await apiGet<PageData>('/interviews', { view: L.view, result: L.result, kind, interviewerId, from, to, search, page }))
    }
    setLoading(false)
  }, [screen, L.view, L.result, kind, interviewerId, from, to, search, page])
  const loadForms = useCallback(() => Promise.all([apiGet<Meta>('/interviews/meta').then(setMeta), apiGet<FormFull[]>('/interview-forms').then(setForms)]), [])

  useEffect(() => { setLoading(true); load().catch(e => { setLoading(false); notify(errMsg(e, 'Could not load interviews.'), 'error') }) }, [load, notify])
  useEffect(() => { loadForms().catch(() => {}) }, [loadForms])
  useAutoRefresh(load)

  // Opened from the 30 minute reminder (?id=... on arrival, or an event while already here)
  useEffect(() => {
    const q = new URLSearchParams(window.location.search), id = q.get('id')
    fromTeam.current = !!q.get('team')
    if (id) { setOpenId(id); window.history.replaceState(null, '', window.location.pathname) }
    const h = (e: Event) => setOpenId((e as CustomEvent<string>).detail)
    window.addEventListener(OPEN_INTERVIEW_EVENT, h)
    return () => window.removeEventListener(OPEN_INTERVIEW_EVENT, h)
  }, [])

  const toLane = (l: Lane) => { setLane(l); setPage(1); setScreen('list') }
  const go = (g: { lane?: Lane; screen?: HrScreen; create?: 'schedule' | 'walkin' }) => {
    if (g.create) setCreating(g.create)
    else if (g.lane) toLane(g.lane)
    else if (g.screen) setScreen(g.screen)
  }
  // A figure on the Dashboard opens the list behind it
  const drill = (d: Drill) => {
    setInterviewerId(d.interviewerId ?? ''); setKind('')
    setPeriod('custom'); setCf(d.from ?? ''); setCt(d.to ?? ''); setSearch(d.search ?? ''); setSearchInput(d.search ?? '')
    toLane(laneFor(d.view, d.result ?? ''))
  }
  const reset = () => { setPeriod('all'); setCf(''); setCt(''); setSearch(''); setSearchInput(''); setKind(''); setInterviewerId(''); setPage(1) }
  const hasFilters = !!(period !== 'all' || search || kind || interviewerId)
  const duplicate = async (id: string) => {
    try { setCopyFrom(await apiGet<InterviewFull>(`/interviews/${id}`)); setCreating('schedule') }
    catch (e) { notify(errMsg(e, 'Could not copy this interview.'), 'error') }
  }

  const columns: Column<InterviewRow>[] = useMemo(() => [
    { key: 'n', label: '#', width: 42, resizable: false, render: (_, i) => ((data?.currentPage ?? 1) - 1) * (data?.perPage ?? 25) + i + 1 },
    { key: 'when', label: 'Date and Time', width: 160, render: r => `${fmtDay(r.scheduledAt ?? r.createdAt)}, ${fmtTime(r.scheduledAt ?? r.createdAt)}` },
    { key: 'candidate', label: 'Candidate', width: 165, render: r => <b title={r.candidate.fullName}>{r.candidate.fullName}</b> },
    { key: 'phone', label: 'Phone', width: 105, render: r => r.candidate.phone },
    { key: 'city', label: 'City', width: 90, render: r => r.candidate.city ?? '' },
    { key: 'position', label: 'Position', width: 140 },
    { key: 'kind', label: 'Kind', width: 85, render: r => (r.kind === 'WALK_IN' ? 'Walk-in' : 'Scheduled') },
    { key: 'mode', label: 'Mode', width: 85 },
    { key: 'interviewer', label: 'Interviewer', width: 125, render: r => r.interviewer?.displayName ?? '' },
    { key: 'status', label: 'Status', width: 100, align: 'center', render: r => <StatusPill s={r.status} /> },
    { key: 'timing', label: 'Timing', width: 120, render: r => {
      const wait = daysSince(r.arrivedAt ?? r.createdAt, now), at = r.scheduledAt ? new Date(r.scheduledAt).getTime() : 0
      if (r.status === 'ARRIVED') return <b style={{ color: wait >= 10 ? '#DC2626' : '#B45309' }}>Waiting {wait} day{wait === 1 ? '' : 's'}</b>
      if (r.status === 'SCHEDULED' && r.scheduledAt) return <b style={{ color: at < now ? '#DC2626' : at - now < 60 * 60_000 ? '#B45309' : P.teal }}>{relTime(r.scheduledAt, now)}</b>
      return r.rescheduleCount > 0 ? `Rescheduled ${r.rescheduleCount}x` : ''
    } },
    { key: 'result', label: 'Result', width: 120, align: 'center', render: r => <><ResultPill r={r.result} />{r.rating ? <b style={{ color: '#B7791F' }}> ★ {r.rating}</b> : null}</> },
    { key: 'employee', label: 'Employee ID', width: 130, align: 'center', render: r => (r.employee ? <PersonLink id={r.employee.id}><b style={{ color: P.teal }}>{r.employee.userCode}</b></PersonLink>
      : r.result === 'SELECTED' && r.status === 'COMPLETED' && <button type="button" onClick={e => { e.stopPropagation(); router.push(addToTeamHref(me, r.id)) }}
        style={{ padding: '2px 9px', borderRadius: 6, border: 0, background: '#15803D', color: '#fff', fontSize: 11, fontWeight: 700, fontFamily: FONT, cursor: 'pointer' }}>Add to My Team</button>) },
    { key: 'cv', label: 'CV', width: 54, align: 'center', resizable: false, render: r => r.candidate.cvKey && <a href={fileHref(r.candidate.cvKey, { name: r.candidate.cvName ?? 'CV' })} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} title="Open CV" aria-label="Open CV"
      style={{ display: 'inline-flex', verticalAlign: 'middle', color: P.teal }}><Svg d={IC.doc} size={15} /></a> },
  ], [now, data?.currentPage, data?.perPage, me, router])

  const rows = data?.data ?? []
  const closeForm = () => { setCreating(null); setCopyFrom(null) }
  const changed = () => { load().catch(() => {}); loadForms().catch(() => {}); window.dispatchEvent(new Event(INTERVIEWS_CHANGED_EVENT)) }
  const interviewerOpts = [{ value: '', label: 'All Interviewers' }, ...(meta?.interviewers ?? []).map(u => ({ value: u.id, label: u.displayName }))]
  const stage = L.stage as Stage

  let body: React.ReactNode
  if (creating) body = (
    <PageShell>
      <CandidateModal mode={creating} meta={meta} copyFrom={copyFrom} onClose={closeForm}
        onSaved={(iv: InterviewFull) => {
          const was = creating
          closeForm(); load().catch(() => {})
          const mailed = iv.events.some(e => e.type === 'EMAIL_SENT'), failed = iv.events.some(e => e.type === 'EMAIL_FAILED')
          notify(was === 'walkin' ? 'Walk-in added, the interview has started' : mailed ? 'Interview scheduled and the invitation emailed' : failed ? 'Interview scheduled, but the email could not be sent' : 'Interview scheduled', failed ? 'error' : 'success')
          if (was === 'walkin') setOpenId(iv.id)
        }} />
    </PageShell>
  )
  else if (openId) body = (
    <PageShell>
      <InterviewDrawer id={openId} meta={meta} forms={forms} onClose={() => (fromTeam.current ? router.back() : setOpenId(null))} onOpen={setOpenId} notify={notify} onChanged={changed} />
    </PageShell>
  )
  else if (screen === 'home') body = <HrHome dash={home.dash} today={home.today} waiting={home.waiting} go={go} onOpen={setOpenId} />
  else if (screen === 'dashboard') body = (
    <PageShell>
      <ScreenHead title="Interviews Dashboard" onBack={() => setScreen('home')} />
      <InterviewsDashboard onDrill={drill} notify={notify} />
    </PageShell>
  )
  else if (screen === 'forms') body = (
    <PageShell>
      <FormsManager forms={forms} reload={loadForms} notify={notify} onBack={() => setScreen('home')} />
    </PageShell>
  )
  else body = (
    <PageShell>
      <ScreenHead title={STAGES.find(x => x[0] === stage)?.[1] ?? 'Interviews'} onBack={() => setScreen('home')}
        pills={<HeadPills value={stage} onChange={(v: Stage) => toLane(lanesOf(v)[0])} options={STAGES} />} />
      <FilterBar>
        <FilterSearch value={searchInput} onChange={setSearchInput} onEnter={() => { setPage(1); setSearch(searchInput.trim()) }} placeholder="Name, phone, CNIC, position" width={210} />
        <FilterSep />
        {stage !== 'all' && <>
          {stage === 'decisions'   // too many for one row of pills
            ? <PillSelect value={lane} onChange={v => toLane(v as Lane)} dimValue="" minWidth={150} searchable={false} options={lanesOf(stage).map(l => ({ value: l, label: LANES[l].label }))} />
            : <FilterPills value={lane} onChange={toLane} options={lanesOf(stage).map(l => [l, LANES[l].label] as [Lane, string])} />}
          <FilterSep />
        </>}
        <PeriodFilter periods={['all', 'today', 'week', 'month', 'last', 'custom']} dim="all" value={period} from={from} to={to}
          onPick={p => { if (p === 'custom') { setCf(from); setCt(to) } setPeriod(p); setPage(1) }} onFrom={v => { setCf(v); setPage(1) }} onTo={v => { setCt(v); setPage(1) }} />
        <PillSelect value={kind} onChange={v => { setKind(v); setPage(1) }} dimValue="" minWidth={110}
          options={[{ value: '', label: 'All Kinds' }, { value: 'SCHEDULED', label: 'Scheduled' }, { value: 'WALK_IN', label: 'Walk-in' }]} />
        <PillSelect value={interviewerId} onChange={v => { setInterviewerId(v); setPage(1) }} dimValue="" minWidth={150} options={interviewerOpts} />
        {hasFilters && <FilterButton onClick={reset}>Reset</FilterButton>}
        {data && <FilterCount>{data.total} interview{data.total !== 1 ? 's' : ''}</FilterCount>}
      </FilterBar>
      <DataTable<InterviewRow>
        id="interviews-list"
        rows={rows}
        loading={loading}
        rowKey={r => r.id}
        onRowClick={r => setOpenId(r.id)}
        onRowContextMenu={(e, row) => { e.preventDefault(); setCtx({ x: e.clientX, y: e.clientY, row }) }}
        emptyText={EMPTY[lane] ?? 'No interviews here.'}
        rowStyle={r => (r.status === 'CANCELLED' ? { opacity: 0.6, cursor: 'pointer' } : { cursor: 'pointer' })}
        columns={columns}
      />
      {data && <Pager page={data.currentPage} lastPage={data.lastPage} perPage={data.perPage} total={data.total} shown={rows.length} noun="interviews" onPage={setPage} />}
    </PageShell>
  )

  return (
    <>
      {body}
      {/* Right-click on a row: open it, or copy its details into a new interview */}
      {ctx && <>
        <div style={{ position: 'fixed', inset: 0, zIndex: 1200 }} onClick={() => setCtx(null)} onContextMenu={e => { e.preventDefault(); setCtx(null) }} />
        <div style={{ position: 'fixed', left: ctx.x, top: ctx.y, zIndex: 1201, background: '#fff', border: `1px solid ${P.border}`, borderRadius: 8, boxShadow: '0 10px 30px rgba(0,0,0,0.15)', padding: 4, minWidth: 170, fontFamily: FONT }}>
          {([['Open', () => setOpenId(ctx.row.id)], ['Duplicate', () => duplicate(ctx.row.id)]] as [string, () => void][]).map(([label, act]) => (
            <button key={label} type="button" onClick={() => { setCtx(null); act() }}
              style={{ display: 'block', width: '100%', textAlign: 'left', padding: '7px 12px', border: 0, background: 'transparent', borderRadius: 6, fontSize: 12.5, fontWeight: 700, color: P.navy, cursor: 'pointer', fontFamily: FONT }}
              onMouseEnter={e => (e.currentTarget.style.background = P.fillTeal)} onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>{label}</button>
          ))}
        </div>
      </>}
      {toast && <div style={{ position: 'relative', zIndex: 1300 }}><Toast message={toast.message} type={toast.type} onClose={closeToast} /></div>}
    </>
  )
}
