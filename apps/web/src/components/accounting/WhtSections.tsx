// @ts-nocheck
'use client'

// Settings, Withholding Sections (user, 2026-12-24): the firm's tax card, kept by hand. The same sections serve when a
// customer withholds from us; the few codes kept only for that are listed with them. A changed rate gets its own Applies From
// date, a new section is added, an old one is ended; payments already made keep the tax they were made with.

import { useEffect, useState } from 'react'
import DataTable from '@/components/ui/DataTable'
import StyledSelect from '@/components/ui/StyledSelect'
import { PrimaryButton, PlusIcon, FilterBar, FilterSearch, FilterPills, FilterCount, FilterEnd } from '@/components/ui/PageChrome'
import { DeleteConfirm, DialogShell, DialogHead, dialogBtn } from '@/components/ui/DeleteConfirm'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'
import { P, fmt, AccHeader, MoneyInput, ExportBtn, makePDF, makeXLSX, Th, THEAD_STYLE } from './shared'
import { post, put, del, errText, F, inputStyle, labelStyle, Chip, useAccounts, todayPk } from './arShared'
import { sectionName } from './fbrShared'
import { loadCodes, isWht, CodeDialog } from './TaxTab'

const NAVY = P.navyGr, TEAL = P.tealGr, RED = '#B91C1C'
const lab = { ...labelStyle, color: TEAL }
const box = { ...inputStyle, padding: '6px 9px', fontSize: 12.5 }
const longDate = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }) : '')
const pct = (v) => (v === null || v === undefined ? '' : `${v}%`)
const LEVY = { income: 'Income tax', sales: 'Sales tax' }
const BASIS = { amount: 'The amount paid', sales_tax: 'The sales tax on the bill', rent: 'Rent, by yearly slabs' }
const AUTHORITY = ['FBR', 'PRA', 'SRB', 'KPRA', 'BRA'].map(v => ({ value: v, label: v }))
export const RATE_COLS = [['company', 'Company'], ['companyNon', 'Company, not active'], ['other', 'Others'], ['otherNon', 'Others, not active']]
const ours = (c) => c.kind === 'wht_deducted'   // we withhold under it too; the others are only tax taken from us
const usedFor = (c) => (ours(c) ? 'Both ways' : 'Taken from us')
const rateText = (c, k) => (!ours(c) ? (k === 'company' ? pct(c.rate) : '') : c.now?.slabs && (k === 'other' || k === 'otherNon') ? 'Slabs' : pct(c.now?.[k]))
const status = (c) => (c.ended ? 'Ended' : c.isActive ? 'On' : 'Off')

export function WhtSections() {
  const [rows, setRows] = useState(null), [edit, setEdit] = useState(null), [removing, setRemoving] = useState(null)
  const [q, setQ] = useState(''), [show, setShow] = useState('on')
  const menu = useRowMenu()
  const load = () => loadCodes(true).then(l => { const s = l.filter(c => isWht(c.kind)).sort((a, b) => Number(ours(b)) - Number(ours(a))); setRows(s); return s })
  useEffect(() => { load() }, [])
  const list = (rows ?? []).filter(c => (show === 'all' || (show === 'on') === (status(c) === 'On')) && `${c.section ?? ''} ${c.name} ${c.hints ?? ''} ${c.authority ?? ''} ${usedFor(c)}`.toLowerCase().includes(q.trim().toLowerCase()))
  const heads = ['Section', 'Name', 'Tax', 'Paid to', ...RATE_COLS.map(c => c[1]), 'Yearly minimum', 'Applies from', 'Used', 'Status']
  const body = () => list.map(c => [c.section ?? '', c.name, LEVY[c.levy] ?? '', c.authority ?? '', ...RATE_COLS.map(([k]) => rateText(c, k)), fmt(c.floor), longDate(c.now?.from), usedFor(c), status(c)])
  const title = 'Withholding Sections'
  return (
    <>
      <AccHeader title={title} actions={<PrimaryButton onClick={() => setEdit({})}><PlusIcon /> New Section</PrimaryButton>} />
      <FilterBar>
        <FilterPills value={show} onChange={setShow} options={[['on', 'In use'], ['off', 'Ended or off'], ['all', 'All']]} />
        <FilterSearch value={q} onChange={setQ} placeholder="Section, name or word" width={240} />
        <FilterEnd>
        <FilterCount>{list.length} {list.length === 1 ? 'section' : 'sections'}</FilterCount>
        <ExportBtn disabled={!list.length}
          onPDF={() => makePDF({ title, subtitle: longDate(todayPk()), cols: heads.map((l, i) => ({ label: l, right: i >= 4 && i <= 8 })), body: body(), orientation: 'landscape' })}
          onXLSX={() => makeXLSX({ filename: `Withholding Sections ${todayPk()}.xlsx`, sheetName: 'Sections', title, subtitle: longDate(todayPk()), headers: heads, rows: body(), moneyCols: [8] })} />
        </FilterEnd>
      </FilterBar>
      <DataTable id="wht-sections" rows={list} loading={!rows} rowKey={r => r.id} minWidth={1120} emptyText="No sections here."
        onRowClick={r => setEdit(r)} onRowContextMenu={(e, r) => menu.open(e, r)} rowStyle={() => ({ cursor: 'pointer' })}
        columns={[
          { key: 'n', label: '#', width: 50, align: 'center', resizable: false, render: (_, i) => i + 1 },
          { key: 'section', label: 'Section', width: 90, align: 'center', render: r => r.section ?? '' },
          { key: 'name', label: 'Name', width: 205, render: r => <span title={r.note ?? r.name}>{r.name}</span> },
          { key: 'levy', label: 'Tax', width: 88, align: 'center', render: r => LEVY[r.levy] ?? '' },
          { key: 'authority', label: 'Paid to', width: 75, align: 'center', render: r => r.authority ?? '' },
          ...[['company', 'Company', 88], ['companyNon', 'Co. not active', 122], ['other', 'Others', 76], ['otherNon', 'Oth. not active', 126]].map(([k, label, width]) => ({ key: k, label, width, align: 'center', render: r => rateText(r, k) })),
          { key: 'floor', label: 'Yearly min', width: 100, align: 'right', render: r => fmt(r.floor) },
          { key: 'from', label: 'Applies from', width: 112, align: 'center', render: r => longDate(r.now?.from) },
          { key: 'usedFor', label: 'Used', width: 108, align: 'center', render: usedFor },
          { key: 'status', label: 'Status', width: 75, align: 'center', render: r => <Chip tone={status(r) === 'On' ? [TEAL, '#E0F2F4'] : [NAVY, '#E8EEF6']}>{status(r)}</Chip> },
        ]} />
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[
        { label: 'Open', onClick: () => setEdit(menu.menu.row) },
        !menu.menu.row.used && { label: 'Delete', tone: 'danger', onClick: () => setRemoving(menu.menu.row) },
      ]} />}
      <p style={{ margin: '8px 0 0', fontSize: 12, color: TEAL }}>Rates are for payees on FBR&apos;s active list, then for those not on it. Used both ways: when we withhold, and when a customer withholds from us, at our own rate as a company.</p>
      {edit && (edit.id && !ours(edit) ? <CodeDialog code={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} /> : <SectionDialog code={edit} onClose={() => setEdit(null)} reload={load} />)}
      {removing && (
        <DeleteConfirm eyebrow="WITHHOLDING SECTION" title="Delete this section?" name={sectionName(removing.section, removing.name)} confirmLabel="Delete"
          onClose={() => setRemoving(null)} onConfirm={async () => { await del(`/accounting/tax/codes/${removing.id}`); setRemoving(null); load() }}>
          No payment uses it, so nothing in the books changes. Its rates go with it.
        </DeleteConfirm>
      )}
    </>
  )
}

const EMPTY_SLABS = { filer: [{ over: 0, rate: 0 }], non: [{ over: 0, rate: 0 }] }
const rateForm = (r, from) => ({ from, ...Object.fromEntries(RATE_COLS.map(([k]) => [k, r?.[k] === null || r?.[k] === undefined ? '' : String(r[k])])), slabs: structuredClone(r?.slabs ?? EMPTY_SLABS) })

function SectionDialog({ code: first, onClose, reload }) {
  const { all } = useAccounts()
  const [code, setCode] = useState(first), isNew = !code.id, used = code.used > 0
  const [v, setV] = useState({
    name: first.name ?? '', section: first.section ?? '', levy: first.levy ?? 'income', authority: first.authority ?? 'FBR', basis: first.basis ?? 'amount', accountId: first.accountId ?? '',
    floor: first.floor ? String(first.floor) : '', endsOn: first.endsOn ?? '', isActive: first.isActive ?? true, hints: first.hints ?? '', note: first.note ?? '', fbrCode: first.fbrCode ?? '',
  })
  const [rate, setRate] = useState(first.id ? null : rateForm(null, todayPk()))   // open while a rate is typed
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [dropping, setDropping] = useState(null)
  const set = (p) => setV(x => ({ ...x, ...p }))
  const accounts = (all ?? []).filter(a => a.accountType === 'liability').map(a => ({ value: a.id, label: a.accountName }))
  useEffect(() => {   // where every other section posts
    if (!v.accountId && all?.length) { const a = all.find(x => /withholding tax payable/i.test(x.accountName)); if (a) set({ accountId: a.id }) }
  }, [all])   // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = async (id) => { const l = await reload(); setCode(l.find(c => c.id === id) ?? { ...code, id }) }

  async function save() {
    setBusy(true); setErr('')
    try {
      const body = { ...v, kind: 'wht_deducted', floor: v.floor === '' ? null : Number(v.floor), endsOn: v.endsOn || null }
      const c = code.id ? await put(`/accounting/tax/codes/${code.id}`, body) : await post('/accounting/tax/codes', body)
      if (!code.id) setCode({ ...c, rates: [], used: 0 })   // so trying again after a refused rate does not add it twice
      if (rate) {
        const num = (x) => (x === '' ? null : Number(x))
        await post(`/accounting/tax/codes/${c.id}/rates`, { from: rate.from, ...Object.fromEntries(RATE_COLS.map(([k]) => [k, v.basis === 'rent' && k.startsWith('other') ? null : num(rate[k])])),
          slabs: v.basis === 'rent' ? Object.fromEntries(['filer', 'non'].map(k => [k, rate.slabs[k].map(s => ({ over: Number(s.over) || 0, rate: Number(s.rate) || 0 }))])) : undefined })
      }
      await reload(); onClose()
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const head = (n, t, right = null) => <div style={{ gridColumn: 'span 4', display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}><p style={{ margin: 0, fontSize: 13, fontWeight: 800, color: NAVY }}><span style={{ color: TEAL }}>{n}.</span> {t}</p>{right}</div>
  const cols = v.basis === 'rent' ? RATE_COLS.slice(0, 2) : RATE_COLS
  const td = { padding: '3px 8px', height: 33, fontSize: 12, fontFamily: F, color: NAVY, textAlign: 'center', borderBottom: `1px solid ${P.border}`, whiteSpace: 'nowrap' }
  const slabText = (l) => (l ?? []).map(s => `${s.rate}% above ${fmt(s.over)}`).join(', ')
  return (
    <DialogShell width={880}>
      <DialogHead color={TEAL} eyebrow="WITHHOLDING SECTION" title={isNew ? 'New Section' : [code.section, code.name].filter(Boolean).join(' ')} sub="" onClose={onClose} />
      <div style={{ padding: 18, display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, overflowY: 'auto' }}>
        {head(1, 'Section')}
        <div><label style={lab}>Section number</label><input value={v.section} onChange={e => set({ section: e.target.value })} placeholder="For example 153(1)(b)" style={box} /></div>
        <div style={{ gridColumn: 'span 3' }}><label style={lab}>Name</label><input value={v.name} onChange={e => set({ name: e.target.value })} placeholder="What is paid for" style={box} /></div>
        <div><label style={lab}>Tax</label><StyledSelect value={v.levy} onChange={x => set({ levy: x, basis: x === 'sales' ? 'sales_tax' : v.basis === 'sales_tax' ? 'amount' : v.basis })} disabled={used} options={Object.entries(LEVY).map(([value, label]) => ({ value, label }))} /></div>
        <div><label style={lab}>Paid to</label><StyledSelect value={v.authority} onChange={x => set({ authority: x })} options={AUTHORITY} /></div>
        <div><label style={lab}>Worked out on</label><StyledSelect value={v.basis} onChange={x => set({ basis: x })} disabled={used} options={Object.entries(BASIS).map(([value, label]) => ({ value, label }))} /></div>
        <div><label style={lab}>Account</label><StyledSelect value={v.accountId} onChange={x => set({ accountId: x })} disabled={used} options={accounts} /></div>

        {head(2, 'When it applies')}
        <div><label style={lab}>Yearly minimum (PKR)</label><MoneyInput value={v.floor} onChange={x => set({ floor: x })} placeholder="0.00" style={{ ...box, textAlign: 'right' }} /></div>
        <div><label style={lab}>Last day</label><input type="date" value={v.endsOn} onChange={e => set({ endsOn: e.target.value })} style={box} /></div>
        <div><label style={lab}>FBR code</label><input value={v.fbrCode} onChange={e => set({ fbrCode: e.target.value })} placeholder="From FBR's template" style={box} /></div>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5, color: NAVY, cursor: 'pointer', alignSelf: 'end', height: 33 }}>
          <input type="checkbox" checked={v.isActive} onChange={e => set({ isActive: e.target.checked })} style={{ width: 15, height: 15, accentColor: TEAL }} />Section is on
        </label>

        {head(3, 'Rates', !rate && <button type="button" onClick={() => setRate(rateForm(code.rates?.[0], todayPk()))} style={dialogBtn('#fff', TEAL, TEAL)}>Change Rate</button>)}
        {rate && (
          <div style={{ gridColumn: 'span 4', display: 'grid', gridTemplateColumns: `150px repeat(${cols.length}, 1fr)`, gap: 10 }}>
            <div><label style={lab}>Applies from</label><input type="date" value={rate.from} onChange={e => setRate({ ...rate, from: e.target.value })} style={box} /></div>
            {cols.map(([k, l]) => <div key={k}><label style={lab}>{l} (%)</label><input value={rate[k]} inputMode="decimal" onChange={e => setRate({ ...rate, [k]: e.target.value.replace(/[^\d.]/g, '') })} style={{ ...box, textAlign: 'right' }} /></div>)}
          </div>
        )}
        {rate && v.basis === 'rent' && [['filer', 'Others, active'], ['non', 'Others, not active']].map(([k, l]) => (
          <div key={k} style={{ gridColumn: 'span 2' }}>
            <label style={lab}>{l}: rent of the year above, and its rate (%)</label>
            {rate.slabs[k].map((s, i) => {
              const put = (p) => setRate({ ...rate, slabs: { ...rate.slabs, [k]: rate.slabs[k].map((x, j) => (j === i ? { ...x, ...p } : x)) } })
              return (
                <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 90px 24px', gap: 6, marginBottom: 4 }}>
                  <MoneyInput value={String(s.over)} onChange={over => put({ over })} disabled={!i} aria-label="Above" style={{ ...box, textAlign: 'right' }} />
                  <input value={s.rate} inputMode="decimal" onChange={e => put({ rate: e.target.value.replace(/[^\d.]/g, '') })} aria-label="Rate" style={{ ...box, textAlign: 'right' }} />
                  {i > 0 && <button type="button" aria-label="Remove slab" onClick={() => setRate({ ...rate, slabs: { ...rate.slabs, [k]: rate.slabs[k].filter((_, j) => j !== i) } })} style={{ border: 0, background: 'none', color: RED, fontSize: 17, fontWeight: 700, cursor: 'pointer' }}>×</button>}
                </div>
              )
            })}
            <button type="button" onClick={() => setRate({ ...rate, slabs: { ...rate.slabs, [k]: [...rate.slabs[k], { over: '', rate: '' }] } })} style={{ border: 0, background: 'none', color: TEAL, fontWeight: 700, fontSize: 12, fontFamily: F, cursor: 'pointer', padding: 0 }}>Add slab</button>
          </div>
        ))}
        {code.rates?.length > 0 && (
          <div style={{ gridColumn: 'span 4', overflow: 'clip', border: `1px solid ${P.border}`, borderRadius: 10 }}>
            <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0 }}>
              <thead style={THEAD_STYLE}><tr><Th>Applies from</Th>{cols.map(([k, l]) => <Th key={k}>{l}</Th>)}{v.basis === 'rent' && <Th>Others</Th>}<Th>{''}</Th></tr></thead>
              <tbody>{code.rates.map(r => (
                <tr key={r.id}><td style={td}>{longDate(r.from)}</td>{cols.map(([k]) => <td key={k} style={td}>{pct(r[k])}</td>)}
                  {v.basis === 'rent' && <td style={{ ...td, maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' }} title={`Active: ${slabText(r.slabs?.filer)}. Not active: ${slabText(r.slabs?.non)}`}>{slabText(r.slabs?.filer)}</td>}
                  <td style={{ ...td, width: 40 }}><button type="button" aria-label="Delete rate" title="Delete this rate" onClick={() => setDropping(r)} style={{ border: 0, background: 'none', color: RED, fontSize: 16, fontWeight: 700, cursor: 'pointer', lineHeight: 1 }}>×</button></td></tr>
              ))}</tbody>
            </table>
          </div>
        )}

        {head(4, 'How it is recognised')}
        <div style={{ gridColumn: 'span 4' }}><label style={lab}>Words on a bill that mean this section, with commas</label><textarea rows={2} value={v.hints} onChange={e => set({ hints: e.target.value })} style={{ ...box, resize: 'vertical' }} /></div>
        <div style={{ gridColumn: 'span 4' }}><label style={lab}>Note for the AI and the person reviewing</label><input value={v.note} onChange={e => set({ note: e.target.value })} style={box} /></div>
        {used && <p style={{ gridColumn: 'span 4', margin: 0, fontSize: 12, color: TEAL }}>On {code.used} {code.used === 1 ? 'payment' : 'payments'}, so its tax, basis and account stay. A new rate starts from its own date and changes nothing before it.</p>}
        {err && <p style={{ gridColumn: 'span 4', color: RED, fontSize: 12.5, margin: 0 }}>{err}</p>}
        <div style={{ gridColumn: 'span 4', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} style={dialogBtn('#fff', NAVY, P.border)}>Cancel</button>
          <button type="button" onClick={save} disabled={busy || !v.name.trim() || !v.accountId || (rate && !rate.from)} style={dialogBtn(TEAL)}>{busy ? 'Saving…' : 'Save Section'}</button>
        </div>
      </div>
      {dropping && (
        <DeleteConfirm eyebrow="WITHHOLDING RATE" title="Delete this rate?" name={`From ${longDate(dropping.from)}`} confirmLabel="Delete"
          onClose={() => setDropping(null)} onConfirm={async () => { await del(`/accounting/tax/codes/${code.id}/rates/${dropping.id}`); setDropping(null); await refresh(code.id) }}>
          The rate before it applies again. A rate that payments were worked out with cannot be deleted.
        </DeleteConfirm>
      )}
    </DialogShell>
  )
}
