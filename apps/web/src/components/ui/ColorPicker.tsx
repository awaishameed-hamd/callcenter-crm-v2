'use client'

// The one colour picker of the CRM, laid out as MS Excel's Fill Color (user, 2026-12-19): Theme Colors, Standard Colors, Recent Colors,
// No Fill, and More Colors with its Standard and Custom tabs. The colours are read off Excel itself.

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { P } from '@/lib/palette'
import { DialogShell } from './DeleteConfirm'
import StyledSelect from './StyledSelect'

const THEME = '#FFFFFF #000000 #467886 #3C9770 #E97132 #96607D #6892A0 #0F9ED5 #C42F1A #865640'.split(' ')
/** Each theme colour's shades, lightest row first. */
const SHADES = [
  '#F2F2F2 #7F7F7F #D6E5EA #D4EDE2 #FAE2D6 #EADEE5 #E0E9EC #CAEDFB #F8D1CC #EADBD4',
  '#D8D8D8 #595959 #AECCD4 #A9DCC6 #F6C6AC #D5BECB #C2D3D9 #95DCF7 #F1A499 #D6B8AA',
  '#BFBFBF #3F3F3F #86B3BF #7ECBAA #F1A984 #C19EB1 #A4BDC5 #60CBF3 #EA7666 #C29580',
  '#A5A5A5 #262626 #345964 #2C7153 #BF4F14 #70485D #4C6E79 #0B769F #932313 #644030',
  '#7F7F7F #0C0C0C #233C43 #1D4B38 #7F340D #4B303E #324951 #074F6A #62170C #432B20',
].map(r => r.split(' '))
const STANDARD = '#C00000 #FF0000 #FFC000 #FFFF00 #92D050 #00B050 #00B0F0 #0070C0 #002060 #7030A0'.split(' ')
/** Recent Colors, as Excel's: the colours of More Colors last used, kept on this computer; what the grids already show is not repeated. */
const GRIDS = new Set([...THEME, ...SHADES.flat(), ...STANDARD])
const RECENT = 'recent-colors'
function recent(): string[] { try { return JSON.parse(localStorage.getItem(RECENT) ?? '[]') } catch { return [] } }
const tenOf = (...c: string[]) => [...new Set([...c.map(x => x.toUpperCase()), ...recent()])].filter(x => /^#[0-9A-F]{6}$/.test(x) && !GRIDS.has(x)).slice(0, 10)

const HONEYCOMB = [
  '#003366 #336699 #3366CC #003399 #000099 #0000CC #000066',
  '#006666 #006699 #0099CC #0066CC #0033CC #0000FF #3333FF #333399',
  '#008080 #009999 #33CCCC #00CCFF #0099FF #0066FF #3366FF #3333CC #666699',
  '#339966 #00CC99 #00FFCC #00FFFF #33CCFF #3399FF #6699FF #6666FF #6600FF #6600CC',
  '#339933 #00CC66 #00FF99 #66FFCC #66FFFF #66CCFF #99CCFF #9999FF #9966FF #9933FF #9900FF',
  '#006600 #00CC00 #00FF00 #66FF99 #99FFCC #CCFFFF #CCECFF #CCCCFF #CC99FF #CC66FF #CC00FF #9900CC',
  '#003300 #008000 #33CC33 #66FF66 #99FF99 #CCFFCC #FFFFFF #FFCCFF #FF99FF #FF66FF #FF00FF #CC00CC #660066',
  '#336600 #009900 #66FF33 #99FF66 #CCFF99 #FFFFCC #FFCCCC #FF99CC #FF66CC #FF33CC #CC0099 #800080',
  '#333300 #669900 #99FF33 #CCFF66 #FFFF99 #FFCC99 #FF9999 #FF6699 #FF3399 #CC3399 #990099',
  '#666633 #99CC00 #CCFF33 #FFFF66 #FFCC66 #FF9966 #FF7C80 #FF0066 #D60093 #993366',
  '#808000 #CCCC00 #FFFF00 #FFCC00 #FF9933 #FF6600 #FF5050 #CC0066 #660033',
  '#996633 #CC9900 #FF9900 #CC6600 #FF3300 #FF0000 #CC0000 #990033',
  '#663300 #996600 #CC3300 #993300 #990000 #800000 #A50021',
]
const GREYS = ['#F8F8F8 #DDDDDD #B2B2B2 #808080 #5F5F5F #333333 #1C1C1C #080808', '#EAEAEA #C0C0C0 #969696 #777777 #4D4D4D #292929 #111111']

// Every cell of the honeycomb with its middle and size, in the picture's own units
const W = 14, R = W / Math.sqrt(3)
const row = (line: string, y: number, middle: number) => line.split(' ').map((c, i, a) => ({ c, x: middle + W * (i - (a.length - 1) / 2), y, r: R }))
const CELLS = [
  ...HONEYCOMB.flatMap((l, i) => row(l, 11 + 1.5 * R * i, 100)),
  ...GREYS.flatMap((l, i) => row(l, 181 + 1.5 * R * i, 100)),
  { c: '#FFFFFF', x: 24, y: 187, r: 17 }, { c: '#000000', x: 176, y: 187, r: 17 },
]
const hexagon = (x: number, y: number, r: number) =>
  [[0, -1], [0.866, -0.5], [0.866, 0.5], [0, 1], [-0.866, 0.5], [-0.866, -0.5]].map(([a, b]) => `${x + a * r},${y + b * r}`).join(' ')

type HSL = { h: number; s: number; l: number }   // each 0 to 1
const clamp = (n: number) => Math.min(1, Math.max(0, n))
const hexOf = (rgb: number[]) => '#' + rgb.map(n => n.toString(16).padStart(2, '0')).join('').toUpperCase()
const rgbOf = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
function toRgb({ h, s, l }: HSL) {
  const f = (n: number) => { const k = (n + h * 12) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))) }
  return [f(0), f(8), f(4)]
}
function toHsl(rgb: number[]): HSL {
  const [r, g, b] = rgb.map(n => n / 255), max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min
  if (!d) return { h: 0, s: 0, l }
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { h: h / 6, s: d / (1 - Math.abs(2 * l - 1)), l }
}

/** Press or drag inside a box: where the pointer is, 0 to 1 across and down. */
function dragIn(on: (x: number, y: number) => void) {
  const at = (e: React.PointerEvent) => { const b = e.currentTarget.getBoundingClientRect(); on(clamp((e.clientX - b.left) / b.width), clamp((e.clientY - b.top) / b.height)) }
  return { onPointerDown: (e: React.PointerEvent) => { e.currentTarget.setPointerCapture(e.pointerId); at(e) }, onPointerMove: (e: React.PointerEvent) => { if (e.buttons) at(e) } }
}

const LINE = '#DFE3E8', SEP = '#D5D8DC'
const SWATCH = 'relative hover:z-10 hover:outline hover:outline-2 hover:outline-[#F29436]'
const ITEM = 'flex w-full items-center gap-2.5 px-3 text-left hover:bg-[#EAEAEA]'

export function ColorPicker({ value, onPick, size = 28 }: { value: string; onPick: (c: string) => void; size?: number }) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  const [more, setMore] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!at) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setAt(null) }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [at])
  const open = () => {
    const b = btn.current!.getBoundingClientRect(), H = tenOf(value).length ? 392 : 330
    setAt({ left: Math.min(b.left, window.innerWidth - 290), top: b.bottom + 6 + H < window.innerHeight ? b.bottom + 6 : Math.max(8, b.top - 6 - H) })
  }
  const pick = (c: string) => {
    setAt(null); setMore(false)
    try { localStorage.setItem(RECENT, JSON.stringify(tenOf(c, value))) } catch { /* a private window keeps none */ }
    onPick(c)
  }
  const last = at ? tenOf(value) : []   // the colour in use comes first
  const swatch = (c: string, i: number, style: React.CSSProperties) => (
    <button key={i} type="button" title={c} aria-label={c} onClick={() => pick(c)} className={SWATCH}
      style={{ width: 22, height: 22, padding: 0, background: c, border: `1px solid ${LINE}`, cursor: 'pointer', ...style, ...(c === value.toUpperCase() ? { outline: '2px solid #F29436', zIndex: 1 } : {}) }} />
  )
  const heading: React.CSSProperties = { margin: 0, padding: '7px 12px 8px', borderTop: `1px solid ${SEP}`, fontSize: 13, fontWeight: 700, color: '#262626' }
  const grid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(10, 22px)', columnGap: 5, padding: '0 6px' }

  return (
    <>
      <button ref={btn} type="button" onClick={open} title="Change colour"
        style={{ width: size, height: size, flexShrink: 0, borderRadius: size > 20 ? 8 : 4, border: '2px solid #fff', background: value, cursor: 'pointer', boxShadow: `0 0 0 1px ${P.border}` }} />
      {at && createPortal(
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 3000 }} onClick={() => setAt(null)} onContextMenu={e => { e.preventDefault(); e.stopPropagation(); setAt(null) }} />
          <div style={{ position: 'fixed', left: at.left, top: at.top, zIndex: 3001, width: 279, background: '#fff', border: '1px solid #C6C6C6', boxShadow: '0 8px 22px rgba(0,0,0,0.18)', fontFamily: "'Aptos', sans-serif" }}>
            <p style={{ ...heading, borderTop: 0 }}>Theme Colors</p>
            <div style={grid}>{THEME.map((c, i) => swatch(c, i, {}))}</div>
            <div style={{ ...grid, marginTop: 12 }}>
              {SHADES.flatMap((r, y) => r.map((c, x) => swatch(c, y * 10 + x, { borderTopWidth: y ? 0 : 1, borderBottomWidth: y === 4 ? 1 : 0 })))}
            </div>
            <p style={{ ...heading, marginTop: 12 }}>Standard Colors</p>
            <div style={{ ...grid, paddingBottom: 9 }}>{STANDARD.map((c, i) => swatch(c, i, {}))}</div>
            {last.length > 0 && <>
              <p style={heading}>Recent Colors</p>
              <div style={{ ...grid, paddingBottom: 9 }}>{last.map((c, i) => swatch(c, i, {}))}</div>
            </>}
            <button type="button" className={ITEM} onClick={() => pick('#FFFFFF')} style={{ height: 30, fontSize: 13, color: '#262626', borderTop: `1px solid ${SEP}` }}>
              <span style={{ width: 16, height: 16, background: '#fff', border: '1px solid #C6C6C6' }} /><span><u>N</u>o Fill</span>
            </button>
            <button type="button" className={ITEM} onClick={() => { setAt(null); setMore(true) }} style={{ height: 30, fontSize: 13, color: '#262626', borderTop: `1px solid ${SEP}` }}>
              <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden><path d="M12 2.5C6.5 2.5 2 6.6 2 11.8c0 5 4.2 9.7 9.4 9.7 1.5 0 2.2-1 2.2-2.1 0-1.6-1.4-1.8-1.4-3.2 0-1.1.9-1.9 2.1-1.9h2.5c3 0 5.2-1.9 5.2-4.800C22 5.6 17.5 2.5 12 2.5z" fill="#F3F3F3" stroke="#555" strokeWidth="1.5" /><circle cx="7" cy="12" r="1.8" fill="#C00000" /><circle cx="9" cy="7.3" r="1.8" fill="#FFC000" /><circle cx="14" cy="6.5" r="1.8" fill="#00B050" /><circle cx="18" cy="10" r="1.8" fill="#0070C0" /></svg>
              <span><u>M</u>ore Colors...</span>
            </button>
          </div>
        </>, document.body)}
      {more && createPortal(<MoreColors value={value} onClose={() => setMore(false)} onOk={pick} />, document.body)}
    </>
  )
}

/** Excel's Colors window. Nothing is picked until OK. */
function MoreColors({ value, onOk, onClose }: { value: string; onOk: (c: string) => void; onClose: () => void }) {
  const [tab, setTab] = useState<'Standard' | 'Custom'>('Standard')
  const [hsl, setHsl] = useState(() => toHsl(rgbOf(value)))
  const [model, setModel] = useState('RGB')
  const [typed, setTyped] = useState<string | null>(null)   // the Hex box while it is being typed in
  const rgb = toRgb(hsl), hex = hexOf(rgb)
  // Greys have no hue of their own: keep the one that was there
  const setRgb = (to: number[]) => setHsl(p => { const n = toHsl(to); return n.s ? n : { ...n, h: p.h } })

  const spectrum = dragIn((x, y) => setHsl(p => ({ h: x, s: 1 - y, l: p.l > 0.02 && p.l < 0.98 ? p.l : 0.5 })))   // on white or black every spot would look the same
  const bar = dragIn((_, y) => setHsl(p => ({ ...p, l: 1 - y })))
  const fields: [string, number, (n: number) => void][] = model === 'RGB'
    ? ['Red', 'Green', 'Blue'].map((k, i) => [k, rgb[i], n => setRgb(rgb.map((v, j) => (j === i ? n : v)))])
    : ([['Hue', 'h'], ['Sat', 's'], ['Lum', 'l']] as const).map(([k, f]) => [k, Math.round(hsl[f] * 255), n => setHsl(p => ({ ...p, [f]: n / 255 }))])

  const label: React.CSSProperties = { fontSize: 13, color: '#262626' }
  const box: React.CSSProperties = { width: 84, height: 26, border: '1px solid #ABADB3', padding: '0 6px', fontSize: 13, background: '#fff', outline: 'none', fontFamily: 'inherit' }
  const button: React.CSSProperties = { width: 104, height: 28, background: '#E1E1E1', border: '1px solid #ADADAD', fontSize: 13, cursor: 'pointer', fontFamily: 'inherit', color: '#262626' }

  return (
    <DialogShell width={424}>
      <div role="dialog" aria-label="Colors" onKeyDown={e => { if (e.key === 'Escape') onClose() }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 14px' }}>
          <span style={{ fontSize: 14, color: '#262626' }}>Colors</span>
          <button type="button" onClick={onClose} aria-label="Close" style={{ background: 'none', border: 0, cursor: 'pointer', fontSize: 20, lineHeight: 1, color: '#262626' }}>×</button>
        </div>
        <div style={{ display: 'flex', gap: 14, padding: '10px 14px 14px', background: '#F0F0F0' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex' }}>
              {(['Standard', 'Custom'] as const).map(t => (
                <button key={t} type="button" onClick={() => setTab(t)}
                  style={{ height: 27, padding: '0 18px', marginBottom: -1, position: 'relative', zIndex: tab === t ? 1 : 0, border: '1px solid #D9D9D9', borderBottomColor: tab === t ? '#fff' : '#D9D9D9', background: tab === t ? '#fff' : '#F0F0F0', fontSize: 13, cursor: 'pointer', fontFamily: 'inherit', color: '#262626' }}>{t}</button>
              ))}
            </div>
            <div style={{ background: '#fff', border: '1px solid #D9D9D9', height: 356, padding: '12px 14px' }}>
              <p style={{ ...label, margin: '0 0 8px' }}><u>C</u>olors:</p>
              {tab === 'Standard' ? (
                <svg viewBox="4 0 192 208" width="100%" role="group" aria-label="Standard colors">
                  {CELLS.map((k, i) => <polygon key={i} points={hexagon(k.x, k.y, k.r)} fill={k.c} stroke={k.c === '#FFFFFF' ? '#BFBFBF' : k.c} strokeWidth={0.4} role="button" aria-label={k.c} onClick={() => setHsl(toHsl(rgbOf(k.c)))} style={{ cursor: 'pointer' }}><title>{k.c}</title></polygon>)}
                  {CELLS.filter(k => k.c === hex).map((k, i) => (
                    <g key={i} pointerEvents="none" fill="none"><polygon points={hexagon(k.x, k.y, k.r + 1.4)} stroke="#000" strokeWidth={1.4} /><polygon points={hexagon(k.x, k.y, k.r)} stroke="#fff" strokeWidth={1.4} /><polygon points={hexagon(k.x, k.y, k.r - 1.4)} stroke="#000" strokeWidth={0.8} /></g>
                  ))}
                </svg>
              ) : (
                <>
                  <div style={{ display: 'flex', gap: 14 }}>
                    <div {...spectrum} style={{ position: 'relative', width: 190, height: 140, cursor: 'crosshair', touchAction: 'none', overflow: 'hidden',
                      background: 'linear-gradient(to bottom, rgba(128,128,128,0), rgb(128,128,128)), linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)' }}>
                      <svg width="18" height="18" viewBox="0 0 18 18" pointerEvents="none" style={{ position: 'absolute', left: hsl.h * 190 - 9, top: (1 - hsl.s) * 140 - 9 }}><path d="M9 0v6M9 12v6M0 9h6M12 9h6" stroke="#fff" strokeWidth="2.5" /></svg>
                    </div>
                    <div {...bar} style={{ position: 'relative', width: 13, height: 140, cursor: 'pointer', touchAction: 'none', background: `linear-gradient(to bottom, #fff, ${hexOf(toRgb({ ...hsl, l: 0.5 }))}, #000)` }}>
                      <span style={{ position: 'absolute', left: 16, top: (1 - hsl.l) * 140 - 5, borderTop: '5px solid transparent', borderBottom: '5px solid transparent', borderRight: '7px solid #000', pointerEvents: 'none' }} />
                    </div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '92px 1fr', alignItems: 'center', rowGap: 5, marginTop: 10 }}>
                    <span style={label}>Color mo<u>d</u>el:</span>
                    <StyledSelect value={model} onChange={setModel} options={[{ value: 'RGB', label: 'RGB' }, { value: 'HSL', label: 'HSL' }]} compact />
                    {fields.map(([k, n, set]) => [
                      <label key={k} htmlFor={`color-${k}`} style={label}><u>{k[0]}</u>{k.slice(1)}:</label>,
                      <input key={`${k}-box`} id={`color-${k}`} type="number" min={0} max={255} value={String(n)} className="[&::-webkit-inner-spin-button]:opacity-100"
                        onChange={e => set(Math.min(255, Math.max(0, Math.round(Number(e.target.value) || 0))))} style={box} />,
                    ])}
                    <label htmlFor="color-hex" style={label}><u>H</u>ex:</label>
                    <input id="color-hex" value={typed ?? hex} maxLength={7} spellCheck={false} onBlur={() => setTyped(null)} style={box}
                      onChange={e => { const t = e.target.value.trim(); setTyped(t); if (/^#?[0-9a-f]{6}$/i.test(t)) setRgb(rgbOf(`#${t.replace('#', '')}`)) }} />
                  </div>
                </>
              )}
            </div>
          </div>
          <div style={{ width: 104, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <button type="button" autoFocus onClick={() => onOk(hex)} style={{ ...button, border: '2px solid #0078D7' }}>OK</button>
            <button type="button" onClick={onClose} style={button}>Cancel</button>
            <div style={{ marginTop: 'auto', textAlign: 'center', ...label }}>
              New
              <div style={{ width: 66, margin: '6px auto', border: '1px solid #404040' }}><div style={{ height: 33, background: hex }} /><div style={{ height: 33, background: value }} /></div>
              Current
            </div>
          </div>
        </div>
      </div>
    </DialogShell>
  )
}
