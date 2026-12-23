// @ts-nocheck
'use client'

// The fixed asset box under an entry (user, 2026-12-23), like the payroll staff box: a line on an asset class (a cost
// account under Property, Plant & Equipment, Intangible Assets or Investment Properties) needs its assets before the
// entry saves. A debit adds: a new asset, or a cost added to one already there (IAS 16 subsequent expenditure). A credit
// disposes of one (sold: the gain or loss is worked out) or brings its cost down (a rebate, a grant, IFRIC 1).
// The allocations ride on the line as `assets`; the API turns them into the asset's own ledger lines.

import { useEffect, useState } from 'react'
import DateInput from '@/components/ui/DateInput'
import StyledSelect from '@/components/ui/StyledSelect'
import { P, fmt, MoneyInput } from './shared'
import { get, post, F, inputStyle, labelStyle } from './arShared'

export const REGISTER_L3 = { 'Property, Plant & Equipment': 'ppe', 'Intangible Assets': 'intangible', 'Concession Assets': 'intangible', 'Investment Properties': 'investment' }
/** An asset class: Record Transaction's accounts carry snake keys (level_3), the others camel */
export const isAssetClass = (a) => !!a && !!REGISTER_L3[a.level_3 ?? a.level3] && (a.level_4 ?? a.level4) === 'Cost'

export const METHOD_OPTS = [
  { value: 'slm', label: 'Straight line' }, { value: 'wdv', label: 'Written down value' },
  { value: 'uop', label: 'Units of production' }, { value: 'none', label: 'Not depreciated' },
]

const n = (v) => parseFloat(v) || 0
const r2 = (v) => Math.round(v * 100) / 100

/** The asset lines of an entry: [{ i, line, account, amount, side }] */
export function assetLines(lines, accounts, journal, creditSide) {
  return lines.map((line, i) => {
    const account = accounts.find(a => String(a.id) === String(line.account_id))
    if (!isAssetClass(account)) return null
    const amount = journal ? n(line.debit) || n(line.credit) : n(line.amount)
    const side = journal ? (n(line.debit) > 0 ? 'dr' : 'cr') : creditSide ? 'cr' : 'dr'
    return amount > 0 ? { i, line, account, amount, side } : null
  }).filter(Boolean)
}

/** What stops the entry saving, or null */
export function assetProblem(list) {
  for (const x of list) {
    const al = x.line.account_id === x.line.assets_for ? x.line.assets ?? [] : []
    if (!al.length) return `Line ${x.i + 1} is on ${x.account.account_name ?? x.account.accountName}. Pick the asset under the entry${x.side === 'dr' ? ', or add a new one' : ''}.`
    const sum = r2(al.reduce((s, a) => s + n(a.amount), 0))
    if (Math.abs(sum - r2(x.amount)) > 0.009) return `Line ${x.i + 1}: the assets come to ${fmt(sum)}, the line is ${fmt(x.amount)}. They must match.`
    if (al.some(a => !a.asset_id && !a.asset?.name?.trim())) return `Line ${x.i + 1}: give each new asset a name.`
  }
  return null
}

const blankNew = (cls) => ({ name: '', serial_no: '', available_date: '', method: cls?.method ?? 'slm', life_months: cls?.lifeMonths ? String(cls.lifeMonths) : '', rate: cls?.rate ? String(cls.rate) : '', total_units: '', residual: '', location_id: '', sub_location_id: '', project_id: '' })

export function AssetPanel({ list, setLine, date, locked }) {
  const [opts, setOpts] = useState({})          // accountId: { class, assets }
  const [places, setPlaces] = useState({ subs: [], offices: [], projects: [], settings: null })
  useEffect(() => {
    Promise.all([get('/accounting/fixed-assets/sub-locations'), get('/accounting/dimensions/locations'), get('/accounting/dimensions/projects'), get('/accounting/settings')])
      .then(([subs, offices, projects, settings]) => setPlaces({ subs: subs ?? [], offices: (offices?.data ?? offices ?? []).filter(o => o.isActive !== false), projects: (projects?.data ?? projects ?? []).filter(p => p.isActive !== false), settings }))
      .catch(() => {})
  }, [])
  const ids = [...new Set(list.map(x => String(x.account.id)))].join(',')
  useEffect(() => {
    ids.split(',').filter(id => id && !opts[id]).forEach(id => get('/accounting/fixed-assets/options', { accountId: id }).then(o => setOpts(p => ({ ...p, [id]: o }))).catch(() => {}))
  }, [ids]) // eslint-disable-line
  if (!list.length) return null
  return (
    <div style={{ marginTop: 14, border: `1.5px solid ${P.tealGr}`, borderRadius: 12, overflow: 'hidden', fontFamily: F, ...(locked ? { pointerEvents: 'none', opacity: 0.85 } : {}) }}>
      <div style={{ background: P.tealGr, color: '#fff', padding: '7px 14px', fontSize: 13, fontWeight: 800, letterSpacing: '0.03em' }}>Fixed assets on this entry</div>
      <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
        {list.map(x => <LineAssets key={x.i} x={x} o={opts[String(x.account.id)]} places={places} date={date} setLine={setLine} />)}
      </div>
    </div>
  )
}

function LineAssets({ x, o, places, date, setLine }) {
  const al = x.line.account_id === x.line.assets_for ? x.line.assets ?? [] : []
  const set = (next) => setLine(x.i, { assets: next, assets_for: x.line.account_id })
  const upd = (k, patch) => set(al.map((a, j) => (j === k ? { ...a, ...patch } : a)))
  const left = r2(x.amount - al.reduce((s, a) => s + n(a.amount), 0))
  const add = () => set([...al, x.side === 'dr'
    ? { action: 'add', amount: left > 0 ? String(left) : '', asset_id: '', asset: blankNew(o?.class) }
    : { action: 'dispose', amount: left > 0 ? String(left) : '', asset_id: '', portion: '100' }])
  // One asset to start with, the whole line on it
  useEffect(() => { if (!al.length && o) add() }, [o, x.line.account_id]) // eslint-disable-line
  const name = x.account.account_name ?? x.account.accountName
  return (
    <div style={{ border: `1px solid ${P.border}`, borderRadius: 10, padding: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, whiteSpace: 'nowrap', overflow: 'hidden' }}>
        <span style={{ fontSize: 12.5, fontWeight: 800, color: P.navyGr, overflow: 'hidden', textOverflow: 'ellipsis' }}>Line {x.i + 1}: {name}</span>
        <span style={{ fontSize: 11.5, color: P.tealGr, fontWeight: 700 }}>{x.side === 'dr' ? 'Added to assets' : 'Taken off assets'}</span>
        <span style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 700, color: Math.abs(left) > 0.009 ? '#DC2626' : '#16A34A' }}>
          {fmt(x.amount - left)} of {fmt(x.amount)}{Math.abs(left) > 0.009 ? `, ${fmt(left)} left` : ''}
        </span>
      </div>
      {al.map((a, k) => (
        <AllocRow key={k} a={a} x={x} o={o} places={places} date={date} onChange={p => upd(k, p)} onRemove={al.length > 1 ? () => set(al.filter((_, j) => j !== k)) : null} />
      ))}
      <button type="button" onClick={add} style={{ marginTop: 6, background: 'none', border: 'none', color: P.tealGr, fontWeight: 800, fontSize: 12, cursor: 'pointer', fontFamily: F }}>+ Another asset on this line</button>
    </div>
  )
}

const box = { ...inputStyle, padding: '5px 8px', fontSize: 12, height: 30 }
const lab = { ...labelStyle, fontSize: 10.5, marginBottom: 2 }
const cellW = (w) => ({ width: w, flexShrink: 0 })

function AllocRow({ a, x, o, places, date, onChange, onRemove }) {
  const assets = o?.assets ?? []
  const isNew = x.side === 'dr' && !a.asset_id
  const multi = places.settings?.useLocations !== false && places.offices.length > 1
  const nv = a.asset ?? blankNew(o?.class)
  const setNew = (k, v) => onChange({ asset: { ...nv, [k]: v } })
  const subs = places.subs.filter(s => s.isActive !== false && (!multi || !nv.location_id || !s.locationId || s.locationId === nv.location_id))
  const pick = assets.map(s => ({ value: s.id, label: `${s.name}  (book value ${fmt(s.nbv)})`, code: s.code }))
  // Disposal: what the asset carries on the entry's date and the gain or loss
  const [pv, setPv] = useState(null)
  useEffect(() => {
    if (x.side !== 'cr' || a.action !== 'dispose' || !a.asset_id) { setPv(null); return }
    const t = setTimeout(() => post('/accounting/fixed-assets/preview', { assetId: a.asset_id, date, portion: (n(a.portion) || 100) / 100, proceeds: n(a.amount) }).then(setPv).catch(() => setPv(null)), 300)
    return () => clearTimeout(t)
  }, [a.asset_id, a.action, a.portion, a.amount, date]) // eslint-disable-line
  return (
    <div style={{ background: '#F4FAFB', borderRadius: 8, padding: '8px 10px', marginTop: 6 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'nowrap', overflowX: 'auto' }}>
        <div style={cellW(170)}>
          <label style={lab}>{x.side === 'dr' ? 'This is' : 'What happened'}</label>
          <StyledSelect compact value={x.side === 'dr' ? (isNew ? 'new' : 'existing') : a.action}
            onChange={v => x.side === 'dr'
              ? onChange(v === 'new' ? { asset_id: '', asset: blankNew(o?.class) } : { asset_id: assets[0]?.id ?? '', asset: undefined })
              : onChange({ action: v })}
            options={x.side === 'dr'
              ? [{ value: 'new', label: 'A new asset' }, { value: 'existing', label: 'Added to an asset' }]
              : [{ value: 'dispose', label: 'Sold or disposed' }, { value: 'reduce', label: 'Cost reduced' }]} />
        </div>
        {isNew ? (
          <div style={{ flex: 1, minWidth: 180 }}>
            <label style={lab}>Asset name *</label>
            <input value={nv.name} onChange={e => setNew('name', e.target.value)} placeholder="e.g. Dell Latitude 5440" style={box} />
          </div>
        ) : (
          <div style={{ flex: 1, minWidth: 220 }}>
            <label style={lab}>Asset *</label>
            <StyledSelect compact value={a.asset_id ?? ''} onChange={v => onChange({ asset_id: v })} options={pick} placeholder={assets.length ? 'Pick the asset' : 'No assets in this class yet'} />
          </div>
        )}
        {x.side === 'cr' && a.action === 'dispose' && (
          <div style={cellW(80)}>
            <label style={lab}>Part %</label>
            <input value={a.portion ?? '100'} onChange={e => onChange({ portion: e.target.value.replace(/[^\d.]/g, '') })} style={{ ...box, textAlign: 'right' }} title="100 for the whole asset; less for a part of it" />
          </div>
        )}
        <div style={cellW(130)}>
          <label style={lab}>{x.side === 'cr' && a.action === 'dispose' ? 'Sold for' : 'Amount'}</label>
          <MoneyInput value={a.amount} onChange={v => onChange({ amount: v })} placeholder="0.00" style={{ ...box, textAlign: 'right' }} />
        </div>
        {onRemove && <button type="button" onClick={onRemove} title="Remove" style={{ background: 'none', border: 'none', color: '#DC2626', fontSize: 18, cursor: 'pointer', paddingBottom: 4 }}>×</button>}
      </div>
      {isNew && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginTop: 6, flexWrap: 'nowrap', overflowX: 'auto' }}>
          <div style={cellW(140)}>
            <label style={lab}>Available for use</label>
            <DateInput value={nv.available_date} onChange={e => setNew('available_date', e.target.value)} style={box} />
          </div>
          <div style={cellW(160)}>
            <label style={lab}>Depreciation</label>
            <StyledSelect compact value={nv.method} onChange={v => setNew('method', v)} options={METHOD_OPTS} />
          </div>
          {(nv.method === 'slm' || nv.method === 'uop') && (
            <div style={cellW(90)}><label style={lab}>Life (months)</label><input value={nv.life_months} onChange={e => setNew('life_months', e.target.value.replace(/\D/g, ''))} style={{ ...box, textAlign: 'right' }} /></div>
          )}
          {nv.method === 'wdv' && (
            <div style={cellW(80)}><label style={lab}>Rate % a year</label><input value={nv.rate} onChange={e => setNew('rate', e.target.value.replace(/[^\d.]/g, ''))} style={{ ...box, textAlign: 'right' }} /></div>
          )}
          {nv.method === 'uop' && (
            <div style={cellW(100)}><label style={lab}>Units expected</label><input value={nv.total_units} onChange={e => setNew('total_units', e.target.value.replace(/[^\d.]/g, ''))} style={{ ...box, textAlign: 'right' }} /></div>
          )}
          {nv.method !== 'none' && (
            <div style={cellW(110)}><label style={lab}>Residual value</label><MoneyInput value={nv.residual} onChange={v => setNew('residual', v)} placeholder="0.00" style={{ ...box, textAlign: 'right' }} /></div>
          )}
          {multi && (
            <div style={cellW(150)}>
              <label style={lab}>Office</label>
              <StyledSelect compact value={nv.location_id} onChange={v => onChange({ asset: { ...nv, location_id: v, sub_location_id: '' } })} options={[{ value: '', label: 'None' }, ...places.offices.map(l => ({ value: l.id, label: l.name }))]} />
            </div>
          )}
          <div style={cellW(150)}>
            <label style={lab}>Location</label>
            <StyledSelect compact value={nv.sub_location_id} onChange={v => setNew('sub_location_id', v)} options={[{ value: '', label: 'None' }, ...subs.map(s => ({ value: s.id, label: s.name }))]} />
          </div>
          {places.settings?.useProjects !== false && places.projects.length > 0 && (
            <div style={cellW(150)}>
              <label style={lab}>Project</label>
              <StyledSelect compact value={nv.project_id} onChange={v => setNew('project_id', v)} options={[{ value: '', label: 'None' }, ...places.projects.map(p => ({ value: p.id, label: p.name }))]} />
            </div>
          )}
          <div style={cellW(120)}><label style={lab}>Serial or tag</label><input value={nv.serial_no} onChange={e => setNew('serial_no', e.target.value)} style={box} /></div>
        </div>
      )}
      {pv && (
        <div style={{ display: 'flex', gap: 18, marginTop: 6, fontSize: 11.5, color: P.navyGr, whiteSpace: 'nowrap', overflowX: 'auto' }}>
          <span>Cost <b>{fmt(pv.cost)}</b></span>
          <span>Depreciation to date <b>{fmt(pv.acc)}</b></span>
          <span>Book value <b>{fmt(pv.nbv)}</b></span>
          <span style={{ color: pv.gain >= 0 ? '#16A34A' : '#DC2626' }}>{pv.gain >= 0 ? 'Gain' : 'Loss'} on disposal <b>{fmt(Math.abs(pv.gain))}</b></span>
          {pv.surplus > 0 && <span>Surplus to retained earnings <b>{fmt(pv.surplus)}</b></span>}
        </div>
      )}
    </div>
  )
}

/** The allocations as the API takes them, in camel keys (accApi leaves those alone): portion as a share, numbers as numbers */
export function assetsPayload(line) {
  if (!line.assets || line.assets_for !== line.account_id) return undefined
  return line.assets.map(a => ({
    action: a.action, amount: n(a.amount),
    ...(a.asset_id ? { assetId: a.asset_id } : { asset: {
      name: a.asset.name.trim(), serialNo: a.asset.serial_no || null, availableDate: a.asset.available_date || null, method: a.asset.method,
      lifeMonths: a.asset.life_months ? Number(a.asset.life_months) : null, rate: a.asset.rate ? Number(a.asset.rate) : null,
      totalUnits: a.asset.total_units ? Number(a.asset.total_units) : null, residual: n(a.asset.residual),
      locationId: a.asset.location_id || null, subLocationId: a.asset.sub_location_id || null, projectId: a.asset.project_id || null,
    } }),
    ...(a.action === 'dispose' ? { portion: Math.min(1, (n(a.portion) || 100) / 100) } : {}),
  }))
}
