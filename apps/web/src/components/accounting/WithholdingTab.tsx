// @ts-nocheck
'use client'

// Withholding Tax (user, 2026-12-25: a section of its own, apart from Sales Tax): every entry tax was really withheld on,
// by us or from us; what is still to be deposited, the payment slips it goes into, and the statement for IRIS. The
// sections and their rates are in Settings.

import { useState } from 'react'
import DataTable from '@/components/ui/DataTable'
import { FilterBar, FilterButton, FilterCount, FilterEnd, FilterPills, FilterSearch, FilterSep, HeadPills } from '@/components/ui/PageChrome'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'
import { P, fmt, AccHeader, ExportBtn, makePDF, makeXLSX, usePeriod, PeriodPicker } from './shared'
import { get, post, errText, Chip, TYPE_LABEL } from './arShared'
import { sectionName } from './fbrShared'
import { TaxOff, useReport } from './TaxTab'
import { Owed, Slips, useTicks } from './TaxDeposits'
import { Statement } from './FbrTab'

const TEAL = P.tealGr, RED = '#B91C1C'
const r2 = (v) => Math.round(Number(v || 0) * 100) / 100
const sum = (l, k) => r2(l.reduce((s, x) => s + Number(x[k] || 0), 0))
const longDate = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }) : '')
const PICKED_BY = { last: 'As last time', rules: 'By words', ai: 'By AI', person: 'By hand' }

export function WithholdingTab() {
  const [tab, setTab] = useState('wht_deducted'), p = usePeriod('month')
  return (
    <>
      <AccHeader title="Withholding Tax" actions={<HeadPills value={tab} onChange={setTab}
        options={[['wht_deducted', 'We Deducted'], ['wht_suffered', 'Deducted From Us'], ['owed', 'To Deposit'], ['slips', 'Payment Slips'], ['statement', 'Statement']]} />} />
      <TaxOff />
      {tab === 'owed' ? <Owed onDone={() => setTab('slips')} /> : tab === 'slips' ? <Slips /> : tab === 'statement' ? <Statement /> : <Entries key={tab} kind={tab} p={p} />}
    </>
  )
}

/** The entries tax was withheld on, or the same added up for each payee and section. */
function Entries({ kind, p }) {
  const { from, to } = p, ours = kind === 'wht_deducted', who = ours ? 'Payee' : 'Withheld by', period = `${longDate(from)} to ${longDate(to)}`
  const [turn, setTurn] = useState(0), [rows, err] = useReport('/accounting/tax/detail', { from, to, kind, turn })
  const [view, setView] = useState('entries'), [show, setShow] = useState('all'), [q, setQ] = useState(''), [busy, setBusy] = useState(false), [problem, setProblem] = useState('')
  const menu = useRowMenu()
  const list = (rows ?? []).map(r => ({ ...r, base: r.taxedOn ?? r.base, section: sectionName(r.section, r.code) }))
    .filter(r => (show === 'all' || (show === 'review' ? !r.reviewed : !r.deposit?.cprNo)) && `${r.party ?? ''} ${r.ntn ?? ''} ${r.section} ${r.number}`.toLowerCase().includes(q.trim().toLowerCase()))
  const ticks = useTicks(ours && view === 'entries' ? list : []), open = ticks.picked.filter(r => !r.reviewed)
  async function review(ids, reviewed) {
    setBusy(true); setProblem('')
    try { await post('/accounting/tax/review', { ids, reviewed }); ticks.clear(); setTurn(x => x + 1) } catch (e) { setProblem(errText(e)) } finally { setBusy(false) }
  }
  async function certificate(r) {
    setProblem('')
    try {
      const c = await get(`/accounting/tax/certificate/${r.voucherId}`)
      const deducted = c.rows[0]?.kind === 'wht_deducted'
      const agent = deducted ? c.company : c.party, payee = deducted ? c.party : c.company
      const line = (x) => (x ? [x.name, x.ntn && `NTN ${x.ntn}`, x.address].filter(Boolean).join(', ') : '')
      await makePDF({
        title: 'Certificate of Deduction of Tax',
        subtitle: `Withholding agent: ${line(agent)}   Paid to: ${line(payee)}   Payment ${c.number} of ${longDate(c.date)}${c.status === 'reversed' ? ', reversed' : ''}`,
        cols: [{ label: 'Section' }, { label: 'Tax code' }, { label: 'Rate' }, { label: `Taxed amount (${c.currency})`, right: true }, { label: `Tax withheld (${c.currency})`, right: true }, { label: 'CPR number' }, { label: 'Deposited on' }],
        body: c.rows.map(x => [x.section ?? '', x.code, `${x.rate}%`, fmt(x.base), fmt(x.tax), x.cprNo ?? '', longDate(x.depositedOn)]),
        footerRow: ['Total', '', '', fmt(sum(c.rows, 'base')), fmt(sum(c.rows, 'tax')), '', ''],
      })
    } catch (e) { setProblem(errText(e)) }
  }
  const groups = Object.values(list.reduce((m, r) => {
    const g = m[`${r.party ?? ''}|${r.section}`] ??= { key: `${r.party ?? ''}|${r.section}`, party: r.party, ntn: r.ntn, section: r.section, base: 0, tax: 0, count: 0 }
    g.base = r2(g.base + r.base); g.tax = r2(g.tax + r.tax); g.count++
    return m
  }, {})).sort((a, b) => (a.party ?? '').localeCompare(b.party ?? '') || a.section.localeCompare(b.section))

  // `text`: what the export writes where the cell itself is not plain text
  const n = { key: 'n', label: '#', width: 42, align: 'center', resizable: false, render: (_, i) => i + 1 }
  const cols = view === 'payee' ? [
    { key: 'party', label: who, width: 230, render: g => g.party ?? '' },
    { key: 'ntn', label: 'NTN or CNIC', width: 140, align: 'center', render: g => g.ntn ?? '' },
    { key: 'section', label: 'Section', width: 260, render: g => g.section },
    { key: 'count', label: 'Entries', width: 80, align: 'center', render: g => String(g.count) },
    { key: 'base', label: 'Taxed amount', width: 130, align: 'right', render: g => fmt(g.base) },
    { key: 'tax', label: 'Tax withheld', width: 130, align: 'right', render: g => fmt(g.tax) },
  ] : [
    { key: 'date', label: 'Date', width: 98, align: 'center', render: r => longDate(r.date) },
    { key: 'number', label: 'Entry', width: 124, align: 'center', render: r => r.number },
    ...(ours ? [] : [{ key: 'type', label: 'Type', width: 130, render: r => TYPE_LABEL[r.type] ?? r.type }]),
    { key: 'party', label: who, width: ours ? 140 : 200, render: r => r.party ?? '' },
    { key: 'ntn', label: 'NTN or CNIC', width: 122, align: 'center', render: r => r.ntn ?? '' },
    { key: 'section', label: 'Section', width: ours ? 150 : 230, render: r => <span title={r.section}>{r.section}</span>, text: r => r.section },
    { key: 'base', label: 'Taxed amount', width: 112, align: 'right', render: r => fmt(r.base) },
    { key: 'rate', label: 'Rate', width: 58, align: 'center', render: r => `${r.rate}%` },
    { key: 'tax', label: 'Tax', width: 92, align: 'right', render: r => fmt(r.tax) },
    ...(ours ? [
      { key: 'why', label: 'Reason', width: 104, render: r => <span title={r.why ?? ''}>{[PICKED_BY[r.pickedBy], r.why].filter(Boolean).join(', ')}</span>, text: r => r.why ?? '' },
      { key: 'cpr', label: 'CPR number', width: 126, align: 'center', render: r => r.deposit?.cprNo ?? '' },
      { key: 'reviewed', label: 'Review', width: 90, align: 'center', render: r => <Chip tone={r.reviewed ? [TEAL, '#E0F2F4'] : [RED, '#FEE2E2']}>{r.reviewed ? 'Reviewed' : 'To review'}</Chip>, text: r => (r.reviewed ? 'Reviewed' : 'To review') },
    ] : []),
  ]
  const data = view === 'payee' ? groups : list
  const more = ours && view === 'entries' ? [['Paid to', r => r.authority ?? ''], ['PSID', r => r.deposit?.psid ?? ''], ['Deposited on', r => longDate(r.deposit?.depositedOn)]] : []   // on the export only
  const heads = [...cols.map(c => c.label), ...more.map(m => m[0])], money = cols.flatMap((c, i) => (c.key === 'base' || c.key === 'tax' ? [i] : []))
  const body = () => data.map(r => [...cols.map(c => (c.text ?? c.render)(r)), ...more.map(m => m[1](r))])
  const foot = () => heads.map((_, i) => (!i ? 'Total' : money.includes(i) ? fmt(sum(data, cols[i].key)) : ''))
  const title = `${ours ? 'Withholding Tax Deducted' : 'Withholding Tax Deducted From Us'}${view === 'payee' ? ' by Payee' : ''}`
  return (
    <>
      <FilterBar>
        <PeriodPicker p={p} />
        <FilterSep />
        <FilterPills value={view} onChange={setView} options={[['entries', 'Entries'], ['payee', ours ? 'By payee' : 'By customer']]} />
        {ours && <><FilterSep /><FilterPills value={show} onChange={setShow} options={[['all', 'All'], ['review', 'To review'], ['cpr', 'No CPR']]} /></>}
        <FilterSearch value={q} onChange={setQ} placeholder={`${ours ? 'Payee' : 'Name'}, NTN or section`} width={220} />
        <FilterEnd>
          <FilterCount>{ticks.picked.length ? 'Selected' : 'Tax'} {fmt(sum(ticks.picked.length ? ticks.picked : list, 'tax'))}</FilterCount>
          <ExportBtn disabled={!data.length}
            onPDF={() => makePDF({ title, subtitle: period, cols: heads.map((l, i) => ({ label: l, right: money.includes(i) })), body: body(), footerRow: foot(), orientation: view === 'payee' ? 'portrait' : 'landscape' })}
            onXLSX={() => makeXLSX({ filename: `${title} ${from} to ${to}.xlsx`, sheetName: 'Withholding', title, subtitle: period, headers: heads, rows: body(), footerRow: foot(), moneyCols: money })} />
          {ours && view === 'entries' && <FilterButton solid disabled={busy || !open.length} onClick={() => review(open.map(r => r.id), true)}>{busy ? 'Saving…' : 'Mark Reviewed'}</FilterButton>}
        </FilterEnd>
      </FilterBar>
      {(err || problem) && <p style={{ color: RED, fontSize: 12.5, margin: '0 0 8px' }}>{err || problem}</p>}
      <DataTable id={view === 'payee' ? 'wht-payees' : ours ? 'wht-ours' : 'wht-from-us'} rows={data} loading={!rows && !err} rowKey={r => r.key ?? r.id} minWidth={view === 'payee' ? 900 : ours ? 1240 : 1150}
        emptyText={ours ? 'No tax was withheld in this period.' : 'No one withheld tax from us in this period.'}
        columns={[...(ours && view === 'entries' ? [ticks.column] : []), n, ...cols]}
        onRowContextMenu={view === 'entries' ? (e, r) => menu.open(e, r) : undefined} />
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[
        { label: 'Withholding certificate', onClick: () => certificate(menu.menu.row) },
        ours && { label: menu.menu.row.reviewed ? 'Mark as to review' : 'Mark reviewed', onClick: () => review([menu.menu.row.id], !menu.menu.row.reviewed) },
      ]} />}
    </>
  )
}
