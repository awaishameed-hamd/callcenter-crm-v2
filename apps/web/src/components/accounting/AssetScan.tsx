// @ts-nocheck
'use client'

// The page a scanned asset tag opens (user, 2026-12-23). Only admins, directors and accountants see the asset; they
// sign in once on the phone and stay signed in from scan to scan (a scan pass in this browser) until they sign out
// here or the session ends. The pass opens these asset pages and nothing else. No print, no links into the CRM.

import { useEffect, useState } from 'react'
import axios from 'axios'
import { API_URL } from '@/lib/api'

const NAVY = '#132E57', TEAL = '#1E8496', BG = '#EEF3F8', LINE = '#DCE4EE'
const BODY = "'Outfit', 'Inter', sans-serif", HEAD = "'Rajdhani', sans-serif"
const KEY = 'asset_scan_pass'
const METHOD = { slm: 'Straight line', wdv: 'Written down value', uop: 'Units of production', none: 'Not depreciated' }
const STATUS = { active: ['In use', '#166534', '#DCFCE7'], construction: ['Not yet in use', '#92400E', '#FEF3C7'], held: ['Held for sale', '#9A3412', '#FFEDD5'], disposed: ['Disposed', NAVY, '#E3E9F3'] }
const money = (v) => Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const msg = (e, f) => { const m = e?.response?.data?.message; return (Array.isArray(m) ? m.join(' ') : m) || f }
const unwrap = (r) => r.data?.data ?? r.data

export default function AssetScan({ token }) {
  const [state, setState] = useState('loading')   // loading | signin | denied | missing | ready | error
  const [a, setA] = useState(null), [photos, setPhotos] = useState([]), [shown, setShown] = useState(0)
  const [id, setId] = useState(''), [pw, setPw] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const [challenge, setChallenge] = useState(''), [code, setCode] = useState('')   // two-step sign-in on: the code after the password

  async function load() {
    const pass = localStorage.getItem(KEY)
    if (!pass) return setState('signin')
    const auth = { headers: { Authorization: `Bearer ${pass}` } }
    try {
      const d = unwrap(await axios.get(`${API_URL}/asset-scan/${encodeURIComponent(token)}`, auth))
      setA(d); setState('ready')
      const urls = await Promise.all(d.photos.map(p => axios.get(`${API_URL}/asset-scan/${encodeURIComponent(token)}/photos/${p.id}`, { ...auth, responseType: 'blob' })
        .then(r => URL.createObjectURL(r.data)).catch(() => null)))
      setPhotos(urls.filter(Boolean))
    } catch (e) {
      const s = e?.response?.status
      if (s === 401) { localStorage.removeItem(KEY); setState('signin') }
      else if (s === 403) setState('denied')
      else if (s === 404) setState('missing')
      else setState('error')
    }
  }
  useEffect(() => { load() }, [token]) // eslint-disable-line
  useEffect(() => () => photos.forEach(u => URL.revokeObjectURL(u)), [photos])

  async function signIn(e) {
    e.preventDefault(); setBusy(true); setErr('')
    try {
      const r = challenge
        ? unwrap(await axios.post(`${API_URL}/asset-scan/sign-in/2fa`, { challenge, code }))
        : unwrap(await axios.post(`${API_URL}/asset-scan/sign-in`, { identifier: id, password: pw }))
      if (r.twoFactor) { setChallenge(r.challenge); setCode(''); return }
      localStorage.setItem(KEY, r.pass); setPw(''); setChallenge(''); setCode(''); setState('loading'); await load()
    } catch (e2) {
      const m = msg(e2, 'Could not sign in.')
      if (/expired/i.test(m)) { setChallenge(''); setPw('') }
      setErr(m)
    } finally { setBusy(false) }
  }
  async function signOut() {
    const pass = localStorage.getItem(KEY)
    localStorage.removeItem(KEY); setA(null); setPhotos([]); setState('signin')
    if (pass) axios.post(`${API_URL}/asset-scan/sign-out`, {}, { headers: { Authorization: `Bearer ${pass}` } }).catch(() => {})
  }

  return (
    <div style={{ minHeight: '100vh', background: BG, fontFamily: BODY, color: NAVY }}>
      <div style={{ background: NAVY, color: '#fff', padding: '14px 18px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontFamily: HEAD, fontWeight: 700, fontSize: 18, letterSpacing: '0.08em', textTransform: 'uppercase', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a?.companyName ?? 'Asset'}</span>
        {(state === 'ready' || state === 'denied' || state === 'missing') && <button type="button" onClick={signOut} style={{ background: 'transparent', border: '1px solid rgba(255,255,255,0.5)', color: '#fff', borderRadius: 8, padding: '5px 12px', fontFamily: HEAD, fontWeight: 700, fontSize: 13, letterSpacing: '0.06em', cursor: 'pointer' }}>SIGN OUT</button>}
      </div>
      <div style={{ maxWidth: 520, margin: '0 auto', padding: 16 }}>
        {state === 'loading' && <Note>Loading…</Note>}
        {state === 'missing' && <Note>This tag does not match any asset.</Note>}
        {state === 'error' && <Note>Could not load the asset. Check the connection and scan again.</Note>}
        {state === 'denied' && <Note>Your account has no access to the asset register. Sign out and sign in with an accounts, director or admin account.</Note>}
        {state === 'signin' && (
          <form onSubmit={signIn} style={card}>
            <p style={{ margin: 0, fontFamily: HEAD, fontWeight: 700, fontSize: 20, letterSpacing: '0.04em' }}>Sign in to view this asset</p>
            <p style={{ margin: '4px 0 14px', fontSize: 13, color: TEAL }}>For accounts, directors and admins. You stay signed in on this phone for the next scans.</p>
            {challenge ? <>
              <label style={lab}>Code from your authenticator app, or a recovery code</label>
              <input value={code} onChange={e => setCode(e.target.value.toUpperCase())} autoComplete="one-time-code" autoFocus maxLength={9} style={{ ...box, fontSize: 20, letterSpacing: '0.25em', textAlign: 'center' }} />
            </> : <>
              <label style={lab}>User ID or email</label>
              <input value={id} onChange={e => setId(e.target.value)} autoComplete="username" autoCapitalize="none" style={box} />
              <label style={{ ...lab, marginTop: 10 }}>Password</label>
              <input type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="current-password" style={box} />
            </>}
            {err && <p style={{ color: '#DC2626', fontSize: 13, margin: '10px 0 0' }}>{err}</p>}
            <button type="submit" disabled={busy || (challenge ? code.length < 6 : !id || !pw)} style={{ marginTop: 14, width: '100%', padding: '11px 0', border: 0, borderRadius: 10, background: TEAL, color: '#fff', fontFamily: HEAD, fontWeight: 700, fontSize: 16, letterSpacing: '0.08em', cursor: 'pointer', opacity: busy || (challenge ? code.length < 6 : !id || !pw) ? 0.6 : 1 }}>{busy ? 'SIGNING IN…' : challenge ? 'VERIFY' : 'SIGN IN'}</button>
          </form>
        )}
        {state === 'ready' && a && <>
          <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
            {photos.length > 0 && <>
              <img src={photos[Math.min(shown, photos.length - 1)]} alt={a.name} style={{ width: '100%', maxHeight: 320, objectFit: 'cover', display: 'block' }} />
              {photos.length > 1 && <div style={{ display: 'flex', gap: 6, padding: '8px 12px 0', overflowX: 'auto' }}>
                {photos.map((u, i) => <img key={u} src={u} alt="" onClick={() => setShown(i)} style={{ width: 56, height: 44, objectFit: 'cover', borderRadius: 6, cursor: 'pointer', border: `2px solid ${i === shown ? TEAL : 'transparent'}` }} />)}
              </div>}
            </>}
            <div style={{ padding: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ fontFamily: HEAD, fontWeight: 700, fontSize: 22, letterSpacing: '0.05em' }}>{a.code}</span>
                {STATUS[a.status] && <span style={{ fontSize: 12, fontWeight: 700, padding: '3px 10px', borderRadius: 999, color: STATUS[a.status][1], background: STATUS[a.status][2] }}>{STATUS[a.status][0]}</span>}
              </div>
              <p style={{ margin: '2px 0 0', fontSize: 18, fontWeight: 700 }}>{a.name}</p>
              <p style={{ margin: '2px 0 0', fontSize: 13, color: TEAL }}>{a.className}</p>
            </div>
          </div>
          <div style={card}>
            <Row k="Location" v={a.location} />
            {a.office && <Row k="Office" v={a.office} />}
            <Row k="Serial number" v={a.serialNo} />
            <Row k="Purchased" v={a.purchaseDate} />
            <Row k="Available for use" v={a.availableDate} />
            <Row k="Method" v={[METHOD[a.method], a.lifeMonths ? `${a.lifeMonths} months` : a.rate ? `${a.rate}% a year` : null].filter(Boolean).join(', ')} last />
          </div>
          <div style={{ ...card, display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, textAlign: 'center' }}>
            <Fig k="Cost" v={money(a.cost)} />
            <Fig k="Depreciation" v={money(a.acc)} tone="#B91C1C" />
            <Fig k="Book value" v={money(a.nbv)} tone={TEAL} />
          </div>
          {a.description && <div style={card}><p style={{ ...lab, marginBottom: 4 }}>Description</p><p style={{ margin: 0, fontSize: 14, whiteSpace: 'pre-wrap' }}>{a.description}</p></div>}
        </>}
      </div>
    </div>
  )
}

const card = { background: '#fff', borderRadius: 14, border: `1px solid ${LINE}`, padding: 16, marginBottom: 12, boxShadow: '0 6px 18px -12px rgba(19,46,87,0.35)' }
const lab = { display: 'block', fontFamily: HEAD, fontWeight: 700, fontSize: 12, letterSpacing: '0.08em', textTransform: 'uppercase', color: TEAL, marginBottom: 4 }
const box = { width: '100%', padding: '10px 12px', border: `1px solid ${LINE}`, borderRadius: 10, fontSize: 15, color: NAVY, fontFamily: BODY, outline: 'none', boxSizing: 'border-box' }
function Note({ children }) { return <div style={{ ...card, fontSize: 14 }}>{children}</div> }
function Row({ k, v, last = false }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '8px 0', borderBottom: last ? 0 : `1px solid ${LINE}`, fontSize: 14 }}>
      <span style={{ color: TEAL, fontWeight: 600, whiteSpace: 'nowrap' }}>{k}</span>
      <span style={{ fontWeight: 600, textAlign: 'right', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{v || ''}</span>
    </div>
  )
}
function Fig({ k, v, tone = NAVY }) {
  return <div><p style={{ ...lab, marginBottom: 2, fontSize: 11 }}>{k}</p><p style={{ margin: 0, fontWeight: 700, fontSize: 14, color: tone }}>{v}</p></div>
}
