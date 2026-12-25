'use client'

// Live Board for the big screen on the floor (user, 2026-12-19): everyone who came in, a bar as long as their sales, the best on top.
// Full Screen hides the rest of the CRM and grows the rows to fill the screen.

import { useCallback, useEffect, useRef, useState } from 'react'
import Toast from '@/components/ui/Toast'
import PillSelect from '@/components/ui/PillSelect'
import { PageShell, PageHeader, HeadPills, FilterBar, FilterButton, FilterCount, SecondaryButton } from '@/components/ui/PageChrome'
import { DateRangeDialog, spanLabel } from '@/components/ui/PeriodSelect'
import { PERIODS, useReportLists } from '@/components/reports/reportLists'
import { useAuth } from '@/contexts/AuthContext'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import { apiGet, errMsg } from '@/lib/api'
import { avatarUrl } from '@/lib/avatar'
import { businessToday, fmtDay, periodDates, type PeriodKey } from '@/lib/format'
import { P } from '@/lib/palette'
import { isFinalApprover } from '@/lib/roles'
import { useVerticals } from '@/lib/verticals'
import { useRouter } from 'next/navigation'
import { BOARD_SALES, salesUrl, useUrlParam, useUrlState } from '@/lib/drill'

interface Row { id: string; name: string; avatar: string | null; approved: number; pending: number }
interface Board { rows: Row[]; approved: number; pending: number }

const F = "'Aptos', sans-serif"
const WAITING = '#F5C65B'                                    // pending, beside the teal of approved
const MEDAL = ['#E3A008', '#94A3B8', '#B87333']              // first three places
const NONE = { verticalType: '', did: '', companyId: '', companyName: '' }
const sales = (r: Row) => r.approved + r.pending

const Key = ({ color, label, value }: { color: string; label: string; value: number }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, whiteSpace: 'nowrap' }}>
    <span style={{ width: 12, height: 12, borderRadius: 3, background: color }} />{label} <b style={{ color: P.navy }}>{value}</b>
  </span>
)

/** One person. Sizes follow the row's own height (cqh), so the same row works at a desk and across the room. */
function Person({ r, place, places, most, onOpen }: { r: Row; place: number; places: number; most: number; onOpen: () => void }) {
  const n = sales(r), medal = n > 0 ? MEDAL[place] : undefined
  return (
    <div role="listitem" onClick={onOpen} className="mv-pick" aria-label={`Number ${place + 1}: ${r.name}, ${n} sales`} title={`${r.name}: ${r.approved} approved, ${r.pending} waiting for the manager. Click to open these sales`}
      // Placed by its rank, so a person glides up or down when the order changes
      style={{ position: 'absolute', left: 0, right: 0, top: `${(place / places) * 100}%`, height: `${100 / places}%`, transition: 'top 0.6s', containerType: 'size' }}>
      <div style={{ height: '100%', boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 'clamp(10px, 25cqh, 20px)', padding: '0 16px', borderBottom: place < places - 1 ? `1px solid ${P.gridLine}` : undefined, background: place === 0 && n > 0 ? '#FEF8E7' : undefined, fontSize: 'clamp(13px, 40cqh, 30px)', color: P.navy }}>
        <span style={{ flexShrink: 0, width: '1.9em', height: '1.9em', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '50%', background: medal, color: medal ? '#fff' : P.textMuted, fontWeight: 800, fontSize: '0.85em' }}>{place + 1}</span>
        <span style={{ flexShrink: 0, width: '1.9em', height: '1.9em', borderRadius: '50%', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', background: P.fillTeal, color: P.teal, fontWeight: 800 }}>
          {r.avatar ? <img src={avatarUrl(r.avatar) ?? undefined} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : r.name.charAt(0).toUpperCase()}
        </span>
        <span style={{ flexShrink: 0, width: '24%', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
        {/* The number sits right after the bar's end; the room for it is kept free at the right */}
        <div style={{ flex: 1, minWidth: 0, height: '56%', display: 'flex', alignItems: 'center', gap: '0.5em', paddingRight: '2.6em' }}>
          {n > 0 && <div style={{ flex: `0 0 ${(n / most) * 100}%`, height: '100%', display: 'flex', gap: 2, borderRadius: 5, overflow: 'hidden', transition: 'flex-basis 0.6s' }}>
            {r.approved > 0 && <div style={{ flex: r.approved, background: P.teal, transition: 'flex 0.6s' }} />}
            {r.pending > 0 && <div style={{ flex: r.pending, background: WAITING, transition: 'flex 0.6s' }} />}
          </div>}
          <span style={{ fontWeight: 900, fontSize: '1.15em', lineHeight: 1, color: n ? P.navy : '#AAB6C4' }}>{n}</span>
        </div>
      </div>
    </div>
  )
}

export default function LiveBoardPage() {
  const { user } = useAuth()
  const canSeeCompany = isFinalApprover(user)
  const { verticals } = useVerticals()
  const { dids, companies, owners } = useReportLists(false, canSeeCompany)
  // In the address, so Back from a person's sales returns to the same board
  const [period, setPeriod]   = useUrlParam<PeriodKey>('period', 'today')
  const [custom, setCustom]   = useUrlState({ dateFrom: businessToday(), dateTo: businessToday() })
  const [filters, setFilters] = useUrlState(NONE)
  const router = useRouter()
  const [d, setD]             = useState<Board | null>(null)
  const [error, setError]     = useState('')
  const [full, setFull]       = useState(false)
  const [asking, setAsking]   = useState(false)   // for the custom dates
  const latest = useRef(0)

  // The dates are worked out on every fetch: a screen left on moves to the new day by itself
  const load = useCallback(async (silent = false) => {
    const mine = ++latest.current
    try { const r = await apiGet<Board>('/reports/board', { ...filters, ...(periodDates(period) ?? custom) }); if (mine === latest.current) setD(r) }
    catch (e) { if (!silent) setError(errMsg(e, 'Could not load the board.')) }
  }, [filters, period, custom])
  useEffect(() => { load() }, [load])
  useAutoRefresh(() => load(true), { sales: true })

  useEffect(() => {
    const on = () => { if (!document.fullscreenElement) setFull(false) }   // Esc leaves both
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])
  // The board fills the window either way; the browser's own full screen as well, where it allows it
  const toggleFull = () => {
    setFull(!full)
    if (full) { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}) } else document.documentElement.requestFullscreen?.().catch(() => {})
  }

  const setF = (k: keyof typeof NONE) => (v: string) => setFilters(f => ({ ...f, [k]: v }))
  const rows = d?.rows ?? [], most = Math.max(1, ...rows.map(sales)), place = new Map(rows.map((r, i) => [r.id, i]))
  const { dateFrom, dateTo } = periodDates(period) ?? custom
  const dates = !dateFrom || !dateTo ? '' : dateFrom === dateTo ? fmtDay(dateFrom) : `${fmtDay(dateFrom)} to ${fmtDay(dateTo)}`

  return (
    <PageShell style={full ? { position: 'fixed', inset: 0, zIndex: 100, minHeight: 0, display: 'flex', flexDirection: 'column', padding: '0 28px 20px' } : undefined}>
      {error && <Toast message={error} type="error" onClose={() => setError('')} />}
      <PageHeader title="Live Board" actions={<>
        <HeadPills value={period} onChange={p => (p === 'custom' ? setAsking(true) : setPeriod(p))}
          options={PERIODS.map(p => [p.key, p.key === 'custom' && period === 'custom' ? `${p.label} (${spanLabel(dateFrom, dateTo)})` : p.label] as const)} />
        <SecondaryButton onClick={toggleFull}>{full ? 'Exit Full Screen' : 'Full Screen'}</SecondaryButton>
      </>} />
      {asking && <DateRangeDialog from={dateFrom} to={dateTo} onApply={(dateFrom, dateTo) => { setPeriod('custom'); setCustom({ dateFrom, dateTo }) }} onClose={() => setAsking(false)} />}
      <FilterBar>
        <PillSelect value={filters.verticalType} onChange={setF('verticalType')} dimValue="" minWidth={130} searchable
          options={[{ value: '', label: 'All Verticals' }, ...verticals.map(v => ({ value: v.name, label: v.name }))]} />
        <PillSelect value={filters.did} onChange={setF('did')} dimValue="" minWidth={110} searchable
          options={[{ value: '', label: 'All DIDs' }, ...dids.map(x => ({ value: x.didCode, label: x.didCode }))]} />
        {canSeeCompany && (<>
          <PillSelect value={filters.companyId} onChange={setF('companyId')} dimValue="" minWidth={140} searchable
            options={[{ value: '', label: 'All Clients' }, ...owners.map(([id, name]) => ({ value: id, label: name }))]} />
          <PillSelect value={filters.companyName} onChange={setF('companyName')} dimValue="" minWidth={150} searchable
            options={[{ value: '', label: 'All Lines' }, ...companies.map(c => ({ value: c, label: c }))]} />
        </>)}
        {Object.values(filters).some(Boolean) && <FilterButton onClick={() => setFilters(NONE)}>Reset</FilterButton>}
        {d && <FilterCount>{rows.length} working</FilterCount>}
      </FilterBar>

      <div style={{ background: '#fff', borderRadius: 12, boxShadow: P.shadow, fontFamily: F, ...(full ? { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } : {}) }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 22, flexWrap: 'wrap', padding: '10px 16px', borderBottom: `1px solid ${P.border}`, fontSize: full ? 17 : 13, color: P.slate }}>
          <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 8, marginRight: 'auto' }}>
            <b style={{ fontSize: full ? 38 : 24, lineHeight: 1, color: P.navy }}>{(d?.approved ?? 0) + (d?.pending ?? 0)}</b> sales
            <span style={{ color: P.textMuted }}>{dates}</span>
          </span>
          <Key color={P.teal} label="Approved" value={d?.approved ?? 0} />
          <Key color={WAITING} label="Waiting for manager" value={d?.pending ?? 0} />
        </div>
        {rows.length === 0
          ? <div style={{ padding: '60px 16px', textAlign: 'center', fontSize: full ? 20 : 13, color: P.textMuted }}>{d ? 'No one has come in yet for these dates and filters.' : 'Loading…'}</div>
          : (
            <div style={{ flex: 1, minHeight: 0, padding: '4px 0' }}>
              {/* Listed by id, so the rows stay in place on the page and only glide; rank is their position */}
              <div role="list" style={{ position: 'relative', height: full ? `min(100%, ${rows.length * 84}px)` : rows.length * 36 }}>
                {[...rows].sort((a, b) => (a.id < b.id ? -1 : 1)).map(r => <Person key={r.id} r={r} place={place.get(r.id)!} places={rows.length} most={most}
                  onOpen={() => router.push(salesUrl(user, { ...filters, period, dateFrom, dateTo, agentId: r.id, status: BOARD_SALES }))} />)}
              </div>
            </div>
          )}
      </div>
    </PageShell>
  )
}
