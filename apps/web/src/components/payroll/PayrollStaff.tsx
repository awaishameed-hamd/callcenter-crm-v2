// @ts-nocheck
'use client'

// One person's month, opened in place from a row of the sheet, as a pay slip (Slip is exported so staff
// profiles can show their own slips later). Beside it: the this-month-only changes (extra paid leaves, leave out),
// fines and bonuses, the payment and the late days.

import { useCallback, useEffect, useRef, useState } from 'react'
import { useBrand } from '@/lib/brand'
import { Panel, get, put, errText } from '@/components/accounting/arShared'
import { usePaperActions } from '@/components/accounting/papers'
import { EntryDelete } from './PayrollTabs'
import { RowMenu, useRowMenu, ROW_HINT } from '@/components/ui/RowMenu'
import { HEAD_BTN } from '@/components/ui/PageChrome'
import { F, NAVY, TEAL, P, shortDate, amount, whole, EARN, DEDUCT, ICON, Icon, Btn, Chip, MiniTable, td, card, Toggle, colName } from './payrollShared'

const RAJ = "'Rajdhani', sans-serif"

/** Rupees in words, Pakistani style (lakh, crore): 174500 = "One Lakh Seventy Four Thousand Five Hundred". */
export function inWords(n) {
  n = Math.round(Math.abs(Number(n) || 0))
  if (!n) return 'Zero'
  const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
  const two = (x) => (x < 20 ? a[x] : `${b[Math.floor(x / 10)]}${x % 10 ? ` ${a[x % 10]}` : ''}`)
  const three = (x) => [x >= 100 ? `${a[Math.floor(x / 100)]} Hundred` : '', two(x % 100)].filter(Boolean).join(' ')
  const parts = [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand']]
  const out = []
  for (const [v, w] of parts) if (n >= v) { out.push(`${v === 10000000 ? inWords(Math.floor(n / v)) : two(Math.floor(n / v))} ${w}`); n %= v }
  if (n) out.push(three(n))
  return out.join(' ')
}

/**
 * Print / PDF (user, 2026-12-15): prints only the slip, in a hidden frame with the page's own styles and fonts,
 * so the browser's print window can print it or "Save as PDF" (the file is named after the person and month).
 */
export function printSlip(node, title) {
  if (!node) return
  const f = document.createElement('iframe')
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  document.body.appendChild(f)
  const d = f.contentDocument
  const esc = (t) => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  const css = [...document.querySelectorAll('link[rel="stylesheet"], style')].map(n => n.outerHTML).join('')
  d.open()
  d.write(`<!doctype html><html><head><base href="${location.origin}/"><title>${esc(title)}</title>${css}<style>@page{size:A4;margin:8mm}html,body{margin:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}body>div{box-shadow:none!important;max-width:none!important;border-radius:0!important}</style></head><body>${node.innerHTML}</body></html>`)
  d.close()
  const images = [...d.images].map(i => (i.complete ? null : new Promise(r => { i.onload = i.onerror = r })))
  Promise.all([d.fonts?.ready, ...images]).then(() => {
    f.contentWindow.focus()
    f.contentWindow.print()
    setTimeout(() => f.remove(), 1000)
  })
}

/**
 * The slip on the screen as an A4 PDF for the email (user, 2026-12-25: the emailed slip must be the real one). The browser
 * draws the slip itself, with its fonts and logo put inside, so it is the same slip and not a second layout to keep in step.
 * shortcut: the page is a picture, so its text cannot be copied; print on the server if that is ever needed.
 */
async function slipPdf(node) {
  const W = 794, SHARP = 2.5
  const data = async (url) => {
    const r = await fetch(url)
    if (!r.ok) throw new Error('The pay slip could not be drawn. Try again.')
    const b = await r.blob()
    return new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = no; f.readAsDataURL(b) })
  }
  const page = document.createElement('div'), slip = node.firstElementChild.cloneNode(true), was = getComputedStyle(node)
  Object.assign(slip.style, { boxShadow: 'none', borderRadius: '0', maxWidth: 'none' })
  page.style.cssText = `width:${W}px;background:#fff;font-family:${was.fontFamily};line-height:${was.lineHeight};color:${was.color}`
  // Only the fonts the slip uses, in their Latin files
  let css = ''
  for (const el of document.querySelectorAll('link[rel="stylesheet"], style')) {
    const at = el.href || location.href
    css += (el.href ? await fetch(at).then(r => r.text()).catch(() => '') : el.textContent).replace(/@font-face\s*{[^}]*}/g, f => {
      const family = /font-family:\s*['"]?([^;'"}]+)/.exec(f)?.[1].trim(), range = /unicode-range:([^;}]+)/i.exec(f)?.[1]
      return `${page.style.fontFamily}${slip.innerHTML}`.includes(family) && (!range || /U\+0+-0*FF\b/i.test(range)) ? f.replace(/url\((['"]?)(.+?)\1\)/g, (_, q, u) => `url("${new URL(u, at).href}")`) : ''
    })
  }
  for (const u of new Set([...css.matchAll(/@font-face\s*{[^}]*}/g)].flatMap(m => [...m[0].matchAll(/url\("(.+?)"\)/g)].map(x => x[1])))) css = css.replaceAll(u, await data(u).catch(() => ''))   // a font site that is down never stops the email
  for (const img of slip.querySelectorAll('img')) img.src = await data(img.src)
  const style = document.createElement('style')
  style.textContent = css
  page.append(style, slip)
  // Laid out once out of sight for its height at the width of the paper
  const away = document.createElement('div')
  away.style.cssText = 'position:fixed;left:-9999px;top:0'
  away.append(page); document.body.append(away)
  const H = Math.ceil(page.getBoundingClientRect().height), xml = new XMLSerializer().serializeToString(page)
  away.remove()
  const img = new Image()
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><foreignObject width="100%" height="100%">${xml}</foreignObject></svg>`)}`
  await img.decode()
  const canvas = document.createElement('canvas'), pen = canvas.getContext('2d')
  canvas.width = W * SHARP; canvas.height = H * SHARP
  pen.fillStyle = '#fff'; pen.fillRect(0, 0, canvas.width, canvas.height)
  pen.drawImage(img, 0, 0, canvas.width, canvas.height)
  const { jsPDF } = await import('jspdf'), doc = new jsPDF({ unit: 'mm', format: 'a4' }), w = Math.min(210, 297 * W / H)   // always one page
  doc.addImage(canvas.toDataURL('image/jpeg', 0.9), 'JPEG', (210 - w) / 2, 0, w, w * H / W)
  return doc.output('datauristring').split(',')[1]
}

export function StaffView({ sheet, month, line: l, flash, onBack, onChanged, onAddEntry, onPay }) {
  const [entries, setEntries] = useState([])
  const [saving, setSaving] = useState(false)
  const loadEntries = useCallback(() => get('/payroll/entries', { month }).then(all => setEntries(all.filter(e => e.userId === l?.userId))).catch(() => {}), [month, l?.userId])
  useEffect(() => { loadEntries() }, [loadEntries])
  const [deleting, setDeleting] = useState(null)   // the red popup, as every delete (user, 2026-12-14)
  const menu = useRowMenu()   // Delete on right-click, no cross on the row (user, 2026-12-17)
  const slipRef = useRef(null)
  const paper = usePaperActions(() => flash('Pay slip emailed.'))
  if (!l) return <Panel title="Not found" onClose={onBack} home={false}><p style={{ margin: 0, fontSize: 13 }}>This person is not on {sheet.label}.</p></Panel>

  const draft = sheet.status === 'draft'
  async function override(body) {
    setSaving(true)
    try { await put(`/payroll/runs/${month}/staff/${l.userId}`, body); await onChanged() } catch (e) { flash(errText(e), false) } finally { setSaving(false) }
  }

  return (
    <Panel title="Pay Slip" chip={`${l.name}, ${sheet.label}`} onClose={onBack} home={false}
      right={<div style={{ display: 'flex', gap: 8 }}>
        <Btn icon={ICON.send} style={HEAD_BTN} onClick={() => paper.emailPaper({
          title: 'Pay Slip', number: '', what: `your pay slip for ${sheet.label}`, filename: `Payslip ${l.name} ${sheet.label}`, party: { name: l.name, email: l.email }, pdf: () => slipPdf(slipRef.current),
        })}>Email</Btn>
        <Btn icon={ICON.download} style={HEAD_BTN} onClick={() => printSlip(slipRef.current, `Payslip ${l.name} ${sheet.label}`)}>Print / PDF</Btn>
      </div>}>
      {paper.popups}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-start' }}>
        <div ref={slipRef} style={{ flex: '999 1 660px', minWidth: 0, background: '#E9EDF2', borderRadius: 14, padding: 18, display: 'flex', justifyContent: 'center' }}>
          <Slip sheet={sheet} l={l} />
        </div>

        <div style={{ flex: '1 1 280px', display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
          <div style={{ ...card, boxShadow: 'none', padding: 16 }}>
            <Title>Payment</Title>
            <Row k="Paid" v={whole(l.paid)} />
            <Row k={l.balance < 0 ? 'Overpaid' : 'Balance'} v={whole(Math.abs(l.balance))} color={l.balance > 0 ? '#B45309' : l.balance < 0 ? '#B91C1C' : '#15803D'} strong />
            {l.balance > 0 && <Btn kind="teal" icon={ICON.cash} style={{ width: '100%', justifyContent: 'center', marginTop: 10 }} onClick={() => onPay(l.userId)}>Pay {whole(l.balance)}</Btn>}
          </div>

          {l.employer && (
            <div style={{ ...card, boxShadow: 'none', padding: 16 }}>
              <Title>Company pays on top</Title>
              {sheet.columns.filter(c => c.kind === 'employer' && l.employer[c.id] !== undefined).map(c => <Row key={c.id} k={c.name} v={whole(l.employer[c.id])} />)}
              <Row k="Total" v={whole(Object.values(l.employer).reduce((t, v) => t + v, 0))} strong />
            </div>
          )}

          {draft && (
            <div style={{ ...card, boxShadow: 'none', padding: 16 }}>
              <Title>This month only</Title>
              {/* No attendance kept: the days not paid are set here, and paid leaves have nothing to cover (user, 2026-12-25) */}
              {l.unpaidDays !== undefined ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 14 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: NAVY }}>Unpaid days<div style={{ fontSize: 11, color: '#94A3B8', fontWeight: 500 }}>Attendance is not kept; each day cuts {whole(l.perDay)}</div></div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Btn style={{ padding: '4px 12px' }} disabled={saving || !l.unpaidDays} onClick={() => override({ unpaidDays: l.unpaidDays - 1 })}>−</Btn>
                    <span style={{ minWidth: 28, textAlign: 'center', fontSize: 17, fontWeight: 900, color: NAVY }}>{l.unpaidDays}</span>
                    <Btn style={{ padding: '4px 12px' }} disabled={saving || !l.present} onClick={() => override({ unpaidDays: l.unpaidDays + 1 })}>+</Btn>
                  </div>
                </div>
              ) : <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 14 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: NAVY }}>Extra paid leaves<div style={{ fontSize: 11, color: '#94A3B8', fontWeight: 500 }}>On top of {sheet.settings.paidLeavesPerMonth} for everyone</div></div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Btn style={{ padding: '4px 12px' }} disabled={saving || !l.extraPaidLeaves} onClick={() => override({ extraPaidLeaves: l.extraPaidLeaves - 1 })}>−</Btn>
                  <span style={{ minWidth: 28, textAlign: 'center', fontSize: 17, fontWeight: 900, color: NAVY }}>{l.extraPaidLeaves}</span>
                  <Btn style={{ padding: '4px 12px' }} disabled={saving} onClick={() => override({ extraPaidLeaves: l.extraPaidLeaves + 1 })}>+</Btn>
                </div>
              </div>}
              {l.halfDays > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 14 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: NAVY }}>Spare half days<div style={{ fontSize: 11, color: '#94A3B8', fontWeight: 500 }}>{l.halfDays} this month; a spared one is not cut</div></div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Btn style={{ padding: '4px 12px' }} disabled={saving || !l.sparedHalfDays} onClick={() => override({ spareHalfDays: l.sparedHalfDays - 1 })}>−</Btn>
                    <span style={{ minWidth: 28, textAlign: 'center', fontSize: 17, fontWeight: 900, color: NAVY }}>{l.sparedHalfDays}</span>
                    <Btn style={{ padding: '4px 12px' }} disabled={saving || l.sparedHalfDays >= l.halfDays} onClick={() => override({ spareHalfDays: l.sparedHalfDays + 1 })}>+</Btn>
                  </div>
                </div>
              )}
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12.5, fontWeight: 700, color: NAVY, cursor: 'pointer' }}>
                <Toggle checked={l.excluded && !l.held} disabled={saving} onChange={v => override({ excluded: v })} />Leave out of this month's payroll
              </label>
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 12.5, fontWeight: 700, color: NAVY, cursor: 'pointer', marginTop: 14, paddingTop: 14, borderTop: '1px solid #EEF1F5' }}>
                <Toggle checked={!!l.held} disabled={saving} onChange={v => override({ held: v })} />
                <span>Pay as arrears next month<div style={{ fontSize: 11, color: '#94A3B8', fontWeight: 500 }}>Not paid this month; added to next month as Arrears when this month is approved</div></span>
              </label>
            </div>
          )}

          <div style={{ ...card, boxShadow: 'none', padding: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <Title style={{ margin: 0 }}>Fines and bonuses</Title>
              {draft && <Btn icon={ICON.plus} style={{ padding: '5px 11px' }} onClick={() => onAddEntry(l.userId)}>Add</Btn>}
            </div>
            {entries.length === 0 && !l.auto?.length && <div style={{ fontSize: 12.5, color: '#94A3B8' }}>None this month.</div>}
            {entries.map(e => (
              <div key={e.id} onContextMenu={draft ? ev => menu.open(ev, e) : undefined} title={draft ? ROW_HINT : undefined}
                style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 0', fontSize: 12.5, borderTop: `1px solid ${P.border}80`, cursor: draft ? 'context-menu' : 'default' }}>
                <Chip tone={e.item.kind === 'earning' ? EARN : DEDUCT}>{e.item.name}</Chip>
                <span style={{ flex: 1, color: '#64748B', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={e.note ?? ''}>
                  {e.status !== 'approved' && <strong style={{ color: e.status === 'rejected' ? '#B91C1C' : '#B45309' }}>{e.status === 'pending' ? 'Waiting for approval' : e.status === 'posting' ? 'Waiting for Accounting' : 'Turned down'}{e.note ? ', ' : ''}</strong>}
                  {e.note ?? ''}
                </span>
                <span style={{ fontWeight: 800, color: e.status === 'approved' ? NAVY : '#94A3B8' }}>{amount(e.amount)}</span>
              </div>
            ))}
            {/* Added by the auto rules from their sales (user, 2026-12-22): not typed, so not edited here */}
            {(l.auto ?? []).map(h => {
              const col = sheet.columns.find(c => c.id === h.itemId)
              return (
                <div key={h.ruleId} title="Worked out by an auto rule" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 0', fontSize: 12.5, borderTop: `1px solid ${P.border}80` }}>
                  <Chip tone={col?.kind === 'deduction' ? DEDUCT : EARN}>{col?.name ?? 'Auto'}</Chip>
                  <span style={{ flex: 1, color: '#64748B', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><strong style={{ color: NAVY }}>Auto, {h.name}:</strong> {h.note}</span>
                  <span style={{ fontWeight: 800, color: NAVY }}>{amount(h.amount)}</span>
                </div>
              )
            })}
          </div>

          {l.lateList.length > 0 && (
            <div style={{ ...card, boxShadow: 'none', padding: 16 }}>
              <Title>Late days <span style={{ fontWeight: 600, color: '#94A3B8', fontSize: 11 }}>({sheet.settings.late.spareMinutes} min forgiven)</span></Title>
              <MiniTable heads={['Date', 'Minutes', 'Cut']}>
                {l.lateList.map(d => (
                  <tr key={d.date}>
                    <td style={td({ color: NAVY, fontWeight: 600 })}>{shortDate(d.date)}</td>
                    <td style={td({ textAlign: 'center', color: '#B45309', fontWeight: 700 })}>{d.minutes}</td>
                    <td style={td({ textAlign: 'right', color: '#B91C1C', fontWeight: 700 })}>{amount(d.dock)}</td>
                  </tr>
                ))}
              </MiniTable>
            </div>
          )}
        </div>
      </div>
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[{ label: 'Delete', tone: 'danger', onClick: () => setDeleting(menu.menu.row) }]} />}
      {deleting && <EntryDelete entry={deleting} onClose={() => setDeleting(null)} onDone={() => { setDeleting(null); loadEntries(); onChanged(); flash('Deleted.') }} />}
    </Panel>
  )
}

const Title = ({ children, style = {} }) => <h4 style={{ margin: '0 0 8px', fontSize: 13.5, fontWeight: 800, color: NAVY, fontFamily: F, ...style }}>{children}</h4>
const Row = ({ k, v, color = NAVY, strong = false }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', fontSize: 13 }}>
    <span style={{ color: '#64748B', fontWeight: strong ? 700 : 500 }}>{k}</span><span style={{ color, fontWeight: strong ? 900 : 700 }}>{v}</span>
  </div>
)

// ── The slip ─────────────────────────────────────────────────────────────────

const OUTFIT = "'Outfit', 'Aptos', sans-serif"
const INK = '#111827', SOFT = '#6B7280', LINE = '#E5E7EB'
const BOX = { background: '#fff', borderRadius: 16, border: '1px solid #E6EAF0', boxShadow: '0 4px 16px rgba(19,46,87,0.06)', position: 'relative', overflow: 'hidden' }
const SLIP_ICON = {
  calendar: 'M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5',
  sun: 'M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z',
  cross: 'M9.75 9.75l4.5 4.5m0-4.5l-4.5 4.5M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
  half: 'M12 3a9 9 0 100 18V3zM21 12a9 9 0 01-9 9V3a9 9 0 019 9z',
}

/** Same look as the figure cards on the Profile page: icon tile, accent bar, soft circles. */
function Box({ icon, label, value, note = null, tone }) {
  const [fg, bg] = tone
  return (
    <div style={{ ...BOX, padding: '13px 14px 13px 18px', display: 'flex', gap: 12, alignItems: 'center', minWidth: 0 }}>
      <span aria-hidden style={{ position: 'absolute', right: -26, top: -26, width: 84, height: 84, borderRadius: '50%', background: bg, opacity: 0.8 }} />
      <span aria-hidden style={{ position: 'absolute', right: 22, bottom: -30, width: 50, height: 50, borderRadius: '50%', background: bg, opacity: 0.5 }} />
      <span aria-hidden style={{ position: 'absolute', left: 0, top: 14, bottom: 14, width: 4, borderRadius: '0 4px 4px 0', background: fg }} />
      <span style={{ position: 'relative', width: 40, height: 40, borderRadius: 12, background: `linear-gradient(135deg, ${fg}, ${fg}C0)`, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, boxShadow: `0 6px 14px ${fg}45` }}><Icon d={icon} size={19} /></span>
      <span style={{ position: 'relative', minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 10, fontWeight: 700, color: '#8A97AB', letterSpacing: '0.08em', textTransform: 'uppercase' }}>{label}</span>
        <span style={{ display: 'block', marginTop: 1, fontFamily: OUTFIT, fontSize: 20, fontWeight: 700, color: NAVY, lineHeight: 1.2 }}>{value}</span>
        {note && <span style={{ display: 'inline-block', marginTop: 3, padding: '1px 8px', borderRadius: 99, background: bg, color: fg, fontSize: 10, fontWeight: 700, whiteSpace: 'nowrap' }}>{note}</span>}
      </span>
    </div>
  )
}

export function Slip({ sheet, l }) {
  const brand = useBrand()
  const earn = sheet.columns.filter(c => c.kind === 'earning'), ded = sheet.columns.filter(c => c.kind === 'deduction')
  const on = (k) => (sheet.settings?.columns?.[k] ?? 'on') === 'on'   // built-in columns switched off in Settings are left out
  const nm = (k, fallback) => colName(sheet.settings, k, fallback)
  const earnings = [
    ['Basic salary', l.basic],
    ['Basic for the month', l.basicForMonth],
    ['Punctuality', l.punctuality],
    ...(on('travelling') ? [[nm('travelling', 'Travelling allowance'), l.travelling]] : []), ...(on('other') ? [[nm('other', 'Other allowance'), l.other]] : []),
    ...earn.map(c => [c.name, l.items[c.id] ?? 0]),
  ]
  const deductions = [...(on('lateDock') && l.lateDock > 0 ? [[nm('lateDock', 'Late coming'), l.lateDock, l.lateMinutes ? `${l.lateMinutes} min late` : null]] : []), ...ded.map(c => [c.name, l.items[c.id] ?? 0])]
  const rows = Math.max(earnings.length, deductions.length)
  const mine = (sheet.payments ?? []).flatMap(p => {
    const me = p.people.find(x => x.userId === l.userId)
    return me ? [{ ...p, mine: Number(me.amount) }] : []
  })
  const paidFull = l.paid > 0 && l.balance <= 0
  const absent = l.absent + l.notEmployed

  const label = { fontSize: 11, color: SOFT, fontWeight: 500 }
  const KV = ({ k, v }) => (
    <div style={{ display: 'grid', gridTemplateColumns: '108px 12px 1fr', padding: '3.5px 0', alignItems: 'baseline' }}>
      <span style={label}>{k}</span><span style={label}>:</span>
      <span style={{ fontSize: 12.5, color: INK, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{v || ''}</span>
    </div>
  )
  const Heading = ({ children }) => <div style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: '0.1em', color: SOFT, marginBottom: 6 }}>{children}</div>
  const head = { padding: '9px 14px', fontSize: 10.5, fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#374151', background: '#F3F4F6', textAlign: 'center' }
  const cell = { padding: '8px 14px', fontSize: 12.5, color: INK, borderTop: `1px solid ${LINE}`, verticalAlign: 'top' }
  const money = { ...cell, textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }
  const Item = ({ r }) => r ? <>{r[0]}{r[2] && <div style={{ fontSize: 10.5, color: SOFT, marginTop: 1 }}>{r[2]}</div>}</> : null

  return (
    <div style={{ width: '100%', maxWidth: 794, background: '#fff', boxShadow: '0 10px 30px rgba(19,46,87,0.14)', borderRadius: 6, position: 'relative', overflow: 'hidden', fontFamily: F, color: INK }}>
      <div style={{ padding: '26px 34px 22px' }}>

        {/* Company and month */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, paddingBottom: 16, borderBottom: `1px solid ${LINE}` }}>
          <img src={brand.logo} alt="" style={{ height: 50, maxWidth: 150, objectFit: 'contain', display: 'block' }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            {/* Named in full, not var(--amasis): slipPdf takes along only the fonts it finds named here */}
            <div style={{ fontFamily: "'Amasis MT Pro', 'Bitter', serif", fontSize: 24, fontWeight: 700, color: NAVY, letterSpacing: '0.01em', lineHeight: 1, whiteSpace: 'nowrap' }}>{brand.name.toUpperCase()}</div>
            <div style={{ fontSize: 11, color: SOFT, marginTop: 4 }}>{brand.address}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 11, color: SOFT }}>Payslip for the month</div>
            <div style={{ fontSize: 19, fontWeight: 800, color: INK, marginTop: 2 }}>{sheet.label}</div>
            <div style={{ fontSize: 10.5, color: SOFT, marginTop: 2 }}>{shortDate(sheet.period.from)} to {shortDate(sheet.period.to)}</div>
          </div>
        </div>

        {/* Employee and bank */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '6px 28px', padding: '16px 0' }}>
          <div>
            <Heading>EMPLOYEE</Heading>
            <KV k="Name" v={l.name} />
            <KV k="Employee ID" v={l.userCode} />
            <KV k="Department" v={l.department} />
            <KV k="Designation" v={l.designation} />
          </div>
          <div>
            <Heading>BANK</Heading>
            {/* Information columns switched off in Settings are left off the slip too */}
            {on('bank') && <KV k={nm('bank', 'Bank')} v={l.bank} />}
            {on('accountTitle') && <KV k={nm('accountTitle', 'Account title')} v={l.accountTitle} />}
            {on('accountNo') && <KV k={nm('accountNo', 'Account number')} v={l.accountNo ?? l.iban} />}
            <KV k="Paid days" v={`${l.paidDays} of ${l.workingDays}`} />
          </div>
        </div>

        {/* Attendance */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12, marginBottom: 18 }}>
          <Box icon={SLIP_ICON.calendar} label="Working days" value={l.workingDays} tone={[NAVY, '#E3E9F3']} />
          <Box icon={ICON.check} label="Present" value={l.present + l.upcoming} tone={['#15803D', '#DCFCE7']} />
          <Box icon={SLIP_ICON.sun} label="Paid leave" value={l.paidLeave} tone={[TEAL, '#E0F2F4']} />
          <Box icon={ICON.minus} label="Unpaid leave" value={l.leave - l.paidLeave} tone={['#B7791F', '#FBF0D6']} />
          <Box icon={SLIP_ICON.cross} label="Absent" value={absent} tone={['#B91C1C', '#FEE2E2']} />
          {l.halfDays > 0 && <Box icon={SLIP_ICON.half} label="Half days" value={l.halfDays} note={l.sparedHalfDays ? `${l.sparedHalfDays} spared` : null} tone={['#0F766E', '#CCFBF1']} />}
          <Box icon={ICON.clock} label="Late days" value={l.lateDays} note={l.lateMinutes ? `${l.lateMinutes} minutes` : null} tone={['#C2410C', '#FFEDD5']} />
        </div>

        {/* Earnings and deductions */}
        <div style={{ border: `1px solid ${LINE}`, borderRadius: 12, overflow: 'hidden' }}>
          <table className="mv-doc" style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
            <colgroup><col /><col style={{ width: 118 }} /><col /><col style={{ width: 118 }} /></colgroup>
            <thead><tr>
              <th style={head}>Earnings</th><th style={head}>Amount</th>
              <th style={{ ...head, borderLeft: `1px solid ${LINE}` }}>Deductions</th><th style={head}>Amount</th>
            </tr></thead>
            <tbody>
              {Array.from({ length: rows }, (_, i) => (
                <tr key={i}>
                  <td style={cell}><Item r={earnings[i]} /></td>
                  <td style={money}>{earnings[i] ? amount(earnings[i][1]) : ''}</td>
                  <td style={{ ...cell, borderLeft: `1px solid ${LINE}` }}><Item r={deductions[i]} /></td>
                  <td style={money}>{deductions[i] ? amount(deductions[i][1]) : ''}</td>
                </tr>
              ))}
              <tr style={{ background: '#F9FAFB' }}>
                <td style={{ ...cell, fontWeight: 800 }}>Gross earnings</td>
                <td style={{ ...money, fontWeight: 900 }}>{amount(l.gross)}</td>
                <td style={{ ...cell, fontWeight: 800, borderLeft: `1px solid ${LINE}` }}>Total deductions</td>
                <td style={{ ...money, fontWeight: 900 }}>{amount(l.deductions)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Net payable, shown once */}
        <div style={{ ...BOX, marginTop: 18, padding: '18px 22px 18px 26px', display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <span aria-hidden style={{ position: 'absolute', right: -40, top: -50, width: 170, height: 170, borderRadius: '50%', background: '#E0F2F4', opacity: 0.9 }} />
          <span aria-hidden style={{ position: 'absolute', right: 150, bottom: -46, width: 90, height: 90, borderRadius: '50%', background: '#E0F2F4', opacity: 0.55 }} />
          <span aria-hidden style={{ position: 'absolute', left: 0, top: 16, bottom: 16, width: 5, borderRadius: '0 5px 5px 0', background: TEAL }} />
          {/* Paid stamp on the net payable, 10% larger than before (user, 2026-12-17) */}
          {paidFull && <div aria-hidden style={{ position: 'absolute', right: 215, top: '50%', transform: 'translateY(-50%) rotate(-12deg)', border: '2.75px solid #15803D', color: '#15803D', borderRadius: 9, padding: '2px 15px', fontFamily: RAJ, fontSize: 28.6, fontWeight: 700, letterSpacing: '0.2em', opacity: 0.45, pointerEvents: 'none' }}>PAID</div>}
          <span style={{ position: 'relative', width: 54, height: 54, borderRadius: 16, background: `linear-gradient(135deg, ${TEAL}, #0E5F6E)`, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, boxShadow: '0 8px 18px rgba(30,132,150,0.35)' }}><Icon d={ICON.cash} size={26} /></span>
          <div style={{ position: 'relative', flex: 1, minWidth: 220 }}>
            <div style={{ fontSize: 10.5, fontWeight: 700, color: '#8A97AB', letterSpacing: '0.1em' }}>NET PAYABLE</div>
            <div style={{ fontFamily: OUTFIT, fontSize: 30, fontWeight: 700, color: NAVY, lineHeight: 1.15, fontVariantNumeric: 'tabular-nums' }}>PKR {amount(l.net)}</div>
            <span style={{ display: 'inline-block', marginTop: 4, padding: '2px 10px', borderRadius: 99, background: '#E0F2F4', color: '#0E5F6E', fontSize: 11, fontWeight: 700 }}>Rupees {inWords(l.net)} only</span>
          </div>
          <div style={{ position: 'relative', fontSize: 12, minWidth: 170 }}>
            {[['Gross earnings', l.gross], ['Total deductions', l.deductions]].map(([k, v]) => (
              <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 14, padding: '2px 0' }}><span style={{ color: SOFT }}>{k}</span><b style={{ color: INK }}>{amount(v)}</b></div>
            ))}
          </div>
        </div>

        {/* Payment */}
        <div style={{ marginTop: 16, paddingTop: 12, borderTop: `1px solid ${LINE}` }}>
          <Heading>PAYMENT</Heading>
          {mine.length === 0 && <div style={{ fontSize: 12, color: SOFT }}>Not paid yet.</div>}
          {mine.map(p => (
            <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 12, padding: '2px 0' }}>
              <span>{shortDate(p.date)}, {p.methodLabel}{p.reference ? `, ref ${p.reference}` : ''}</span>{/* no paying account on the slip (user, 2026-12-17) */}
              <b style={{ whiteSpace: 'nowrap' }}>PKR {amount(p.mine)}</b>
            </div>
          ))}
          {l.paid > 0 && l.balance !== 0 && <div style={{ fontSize: 12, fontWeight: 700, color: l.balance > 0 ? '#B45309' : '#B91C1C', marginTop: 3 }}>{l.balance > 0 ? `Balance still to pay: PKR ${amount(l.balance)}` : `Paid PKR ${amount(-l.balance)} more than due`}</div>}
        </div>

        <div style={{ marginTop: 18, textAlign: 'center', fontSize: 10.5, color: '#9CA3AF' }}>{sheet.settings?.slipNote ?? 'This is a system generated payslip.'}</div>
      </div>

    </div>
  )
}
