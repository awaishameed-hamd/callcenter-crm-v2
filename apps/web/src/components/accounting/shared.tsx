// @ts-nocheck
'use client'

// Palette, number helpers, PDF/Excel export, chart-of-accounts constants and the small UI pieces every accounting tab uses.

import { useState, useRef, useEffect } from 'react'
import StyledSelect from '@/components/ui/StyledSelect'
import PillSelect from '@/components/ui/PillSelect'
import { PageTitle, FilterBar as CrmFilterBar, FilterDate, DownloadIcon, HEAD_BTN } from '@/components/ui/PageChrome'
import { pktToday } from '@/lib/format'
import { HomeButton, AccountingBack } from './scenes'
export { HomeButton }
// ── Palette — uses the same CRM-wide colours ──────────────────────────────────
export const P = {
  bg:      '#EDF0F3',   // CRM main background
  navyGr:  '#132E57',   // CRM navy  (card 1 color)
  tealGr:  '#1E8496',   // CRM teal  (card 2 color — dominant)
  tealDk:  '#0E5F6E',   // CRM dark teal
  gold:    '#D7A520',   // CRM gold  (card 3 color)
  text:    '#132E57',
  muted:   '#5C5C5C',
  border:  '#E0DDD5',   // CRM border
  white:   '#FFFFFF',
  red:     '#C25A1F',   // CRM brick (card 4 color)
  amber:   '#D7A520',
  sky:     '#1E8496',
}

// ── Helpers ───────────────────────────────────────────────────────────────────
// Books are kept on Pakistan time; a UTC date would still show yesterday until 5 AM PKT.
export const today  = () => pktToday()
export const yearStart = () => `${pktToday().slice(0, 4)}-01-01`
export const pkr    = (v) => 'PKR ' + Number(v || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const fmt    = (v) => Number(v || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/**
 * An amount box in accounting format, as the totals (user, 2026-12-17): 1,000.00 once you leave it, plain digits
 * while typing. The value kept and sent stays plain ("1000.00"), never with commas.
 */
import { MoneyInput } from '@/components/ui/MoneyInput'
export { MoneyInput }   // moved to ui so every module can use it; imported too, as Input below uses it

// ── Export Helpers ────────────────────────────────────────────────────────────
// Two colours, on headings only (user, 2026-12-24): teal banner, navy column headings and grand total, a light teal
// account heading. Data rows have no fill and all look the same, never striped; Dr amounts teal and Cr amounts red.
// `rowKinds` (one per row) marks 'group' (an account heading), 'total' and 'opening' rows.
const PDF_NAV    = [19, 46, 87]     // #132E57
const PDF_TEAL   = [30, 132, 150]   // #1E8496
const PDF_GROUP  = [214, 236, 239]  // light teal, an account heading
const DRCR = (v) => (typeof v !== 'string' ? null : / Cr$/.test(v) ? 'cr' : / Dr$/.test(v) ? 'dr' : null)
const NUMERIC = /^\(?-?[\d,]+\.\d{2}\)?( Dr| Cr)?$/
const WEB = /^https?:\/\//i
/** Group headings, coloured as on the screen (user, 2026-12-25): the gold heading row, then each group's own tint over its
 *  columns, where the first is navy and the second green (Sent, Approved). An empty label: its columns take both rows. */
type Groups = { label: string; span: number; tint?: string }[] | null
const GOLD = '#F2AC18', INKS = ['#132E57', '#166534'], PALE = '#AAB6C4'
const groupCols = (groups: Groups) => (groups ?? []).flatMap(g => Array.from({ length: g.span }, (_, i) => ({ ...g, ink: g.label ? INKS[i % 2] : null })))

/**
 * makePDF — generates and downloads a formatted A4 PDF.
 * @param {Object} opts
 * @param {string}   opts.title
 * @param {string}   [opts.subtitle]
 * @param {Array}    opts.cols        — [{label, width?, right?, bold?}, ...]
 * @param {Array}    opts.body        — array of row arrays (strings)
 * @param {Array}    [opts.footerRow] — single footer row array
 * @param {'portrait'|'landscape'} opts.orientation
 * @param {string}   [opts.filename]  — the title when not given
 * @param {Array}    [opts.groups]    — group headings above the columns
 * @param {boolean}  [opts.wide]      — many columns: widths come from the contents, long text ends in "…", and the page
 *                                      grows in A4's shape until the columns fit, so it still prints on one page across
 */
// The built-in PDF fonts only cover Latin-1, so arrows and block glyphs are spelled out.
const pdfText = (v) => typeof v === 'string' ? v.replace(/\s*→\s*/g, ' to ').replace(/▌\s*/g, '') : v

export async function makePDF({ title, subtitle, filename = '', cols, body, footerRow = null as unknown[] | null, orientation = 'portrait', rowKinds = null, fontSize = 7.5, groups = null as Groups, wide = false }) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  subtitle  = pdfText(subtitle)
  cols      = cols.map(c => ({ ...c, label: pdfText(c.label) }))
  body      = body.map(r => r.map(pdfText))
  footerRow = footerRow ? footerRow.map(pdfText) : null
  const M = 10, under = groupCols(groups)
  let [W, H] = orientation === 'landscape' ? [297, 210] : [210, 297]
  if (wide) {
    // 0.21 of the font size is the width of an average letter, in mm; the rest is the cell's own padding
    const mm = (v) => String(v ?? '').length * fontSize * 0.21 + 5
    cols = cols.map((c, i) => {
      let w = Math.max(...String(c.label).split(' ').map(mm), mm(footerRow?.[i]), under[i]?.label ? mm(under[i].label) * 1.2 / under[i].span : 0)
      for (const r of body) w = Math.max(w, Math.min(mm(r[i]), WEB.test(r[i]) ? 40 : 56))
      return { ...c, width: w }
    })
    const grow = Math.max(1, (cols.reduce((s, c) => s + c.width, 0) + M * 2) / W)
    W *= grow; H *= grow
  }
  const doc = new jsPDF({ orientation, unit: 'mm', format: [W, H], compress: true })
  // Auto fit (user, 2026-12-18): column widths are scaled to the page so the table always fills it and nothing
  // runs off the edge; a squeezed table also gets a slightly smaller font. Long text wraps inside its cell.
  const avail = W - M * 2
  const fixed = cols.reduce((s, c) => s + (c.width || 0), 0)
  const k = !fixed ? 1 : cols.every(c => c.width) ? avail / fixed : Math.min(1, (avail * 0.8) / fixed)
  fontSize = fontSize * Math.min(1, Math.max(0.75, k))

  // ── Header banner ──
  doc.setFillColor(...PDF_TEAL)
  doc.rect(0, 0, W, 22, 'F')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(14)
  doc.setTextColor(255, 255, 255)
  doc.text(title.toUpperCase(), W / 2, 10, { align: 'center' })
  if (subtitle) {
    doc.setFontSize(8)
    doc.setFont('helvetica', 'normal')
    doc.text(subtitle, W / 2, 17, { align: 'center' })
  }

  // ── Table ──
  const align = (c) => (c?.right ? 'right' : c?.center || c?.label === '#' ? 'center' : 'left')
  const labels = cols.map(c => c.label), gold = { fillColor: GOLD, textColor: '#1a1a1a' }
  let at = 0
  const over = (groups ?? []).map(g => ({ ...g, labels: labels.slice(at, at += g.span) }))
  autoTable(doc, {
    startY: 27,
    head: !groups ? [labels] : [
      over.flatMap(g => (g.label ? [{ content: g.label, colSpan: g.span, styles: gold }] : g.labels.map(content => ({ content, rowSpan: 2, styles: gold })))),
      over.flatMap(g => (g.label ? g.labels.map((content, i) => ({ content, styles: { fillColor: g.tint, textColor: INKS[i % 2] } })) : [])),
    ],
    body,
    foot: footerRow ? [footerRow] : [],
    showFoot: footerRow ? 'lastPage' : 'never',
    theme: 'grid',   // the library's own default stripes the rows
    styles: {
      fontSize,
      cellPadding: { top: 1.8, right: 2.2, bottom: 1.8, left: 2.2 },
      font: 'helvetica',
      textColor: [30, 30, 30],
      lineColor: [221, 228, 234],
      lineWidth: 0.1,
      ...(wide ? { overflow: 'ellipsize' } : {}),
    },
    headStyles: {
      overflow: 'linebreak', valign: 'middle',
      fillColor: PDF_NAV,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize,
      halign: 'center',
      cellPadding: { top: 3, right: 2.2, bottom: 3, left: 2.2 },
    },
    footStyles: {
      fillColor: PDF_NAV,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize,
      cellPadding: { top: 2.5, right: 2.2, bottom: 2.5, left: 2.2 },
    },
    didParseCell: (d) => {
      if (d.section === 'foot') d.cell.styles.halign = align(cols[d.column.index])   // under its own column's figures
      if (d.section !== 'body') return
      const ink = under[d.column.index]?.ink
      if (ink) { d.cell.styles.textColor = d.cell.raw ? ink : PALE; d.cell.styles.fontStyle = d.cell.raw ? 'bold' : 'normal' }
      if (WEB.test(d.cell.raw)) d.cell.styles.textColor = PDF_TEAL
      const kind = rowKinds?.[d.row.index]
      if (kind) {
        if (kind === 'group') d.cell.styles.fillColor = PDF_GROUP
        if (kind !== 'opening') { d.cell.styles.fontStyle = 'bold'; d.cell.styles.textColor = PDF_NAV }   // Balance BF: plain, not italic (user, 2026-12-11)
      }
      const drcr = DRCR(d.cell.raw)
      if (drcr) d.cell.styles.textColor = drcr === 'cr' ? [214, 40, 40] : [14, 116, 130]
    },
    didDrawCell: (d) => { if (d.section === 'body' && WEB.test(d.cell.raw)) doc.link(d.cell.x, d.cell.y, d.cell.width, d.cell.height, { url: d.cell.raw }) },   // opens on a click
    columnStyles: cols.reduce((acc, c, i) => {
      acc[i] = {
        halign: align(c),
        fontStyle: c.bold ? 'bold' : 'normal',
        ...(c.width ? { cellWidth: c.width * k } : {}),
      }
      return acc
    }, {}),
    margin: { left: M, right: M, top: M, bottom: 14 },
  })
  // Written once the table is done: only then is the number of pages known
  const total = doc.getNumberOfPages()
  for (let page = 1; page <= total; page++) {
    doc.setPage(page)
    doc.setFontSize(6.5)
    doc.setTextColor(140, 140, 140)
    doc.setFont('helvetica', 'normal')
    doc.text(`${title}  |  Page ${page} of ${total}`, W / 2, H - 5, { align: 'center' })
    doc.text(`Exported: ${new Date().toLocaleString('en-PK')}`, M, H - 5)
  }

  doc.save((filename || `${title}.pdf`).replace(/[\\/:*?"<>|]/g, ' '))   // the title as it reads, no underscores (user, 2026-12-18)
}

/** Excel accounting format, whole numbers (user, 2026-12-12): negatives in brackets, zero shown as 0 (no dashes). */
export const XLSX_MONEY = '_(* #,##0_);_(* (#,##0);_(* 0_);_(@_)'
const xlsxSide = (side) => `_(* #,##0" ${side}"_);_(* (#,##0)" ${side}";_(* 0" ${side}"_);_(@_)`

/**
 * Wraps only the cells whose text is longer than their column and makes those rows tall enough to show it,
 * so nothing is cut off; every other row keeps its height (user, 2026-12-12). Excel does not grow a row that has a set height, so the height is worked out
 * here: characters per line from the column width (merged cells use their whole span) and the font size.
 * Call it after the column widths are set.
 */
export function fitXLSX(wb) {
  wb.eachSheet(ws => {
    const widthOf = (c) => ws.getColumn(c).width ?? 9
    ws.eachRow((row) => {
      const span = new Map()   // merged cells: the width of everything they cover
      row.eachCell({ includeEmpty: true }, (cell, c) => {
        const m = cell.isMerged ? cell.master : cell
        span.set(m.address, (span.get(m.address) ?? 0) + widthOf(c))
      })
      let need = 0
      row.eachCell((cell) => {
        if (cell.isMerged && cell.master !== cell) return
        const v = cell.value
        const text = v == null || typeof v === 'number' || v instanceof Date ? ''
          : typeof v === 'object' ? (v.richText ? v.richText.map(t => t.text).join('') : '') : String(v)
        if (!text) return
        const size = cell.font?.size ?? 11
        // A column width counts '0' characters; ordinary text runs a little narrower
        const perLine = Math.max(1, Math.floor((span.get(cell.address) ?? 9) * (11 / size) * 1.1))
        const lines = text.split('\n').reduce((n, part) => n + Math.max(1, Math.ceil(part.length / perLine)), 0)
        if (lines < 2) return   // fits on one line: the cell and its row stay as they are
        cell.alignment = { ...(cell.alignment ?? {}), wrapText: true }
        need = Math.max(need, lines * size * 1.25 + 4)
      })
      if (need > (row.height ?? 15)) row.height = Math.ceil(need)
    })
  })
}

/**
 * makeXLSX — generates and downloads a formatted Excel workbook.
 * Amounts get the accounting format: money strings ("1,234.00", "(5.00)", "9.00 Dr") always, and numbers in
 * moneyCols (column indexes), or every number when moneyCols is not given.
 */
export async function makeXLSX({ filename, sheetName = 'Report', title, subtitle, headers, rows, footerRow = null as unknown[] | null, colWidths, rowKinds = null, moneyCols = null as number[] | null, groups = null as Groups }) {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  // Excel rejects sheet names with : \ / ? * [ ]
  const ws = wb.addWorksheet(sheetName.replace(/[:\\/?*[\]]/g, ' ').slice(0, 31))
  const n = headers.length
  const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } })
  const line = { style: 'thin', color: { argb: 'FFDDE4EA' } }
  const banner = (values, font, bg, height) => {
    const r = ws.addRow(values)
    if (n > 1) ws.mergeCells(r.number, 1, r.number, n)
    r.height = height
    r.getCell(1).font = font; if (bg) r.getCell(1).fill = fill(bg); r.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' }
  }
  // Every Excel file: headings in Amasis MT Pro, body text in Aptos (user, 2026-12-12)
  banner([title.toUpperCase()], { name: 'Amasis MT Pro', bold: true, size: 14, color: { argb: 'FFFFFFFF' } }, 'FF1E8496', 28)
  if (subtitle) banner([subtitle], { name: 'Aptos', italic: true, size: 10, color: { argb: 'FF132E57' } }, null, 18)
  ws.addRow([])   // blank separator
  const argb = (hex) => hex.replace('#', 'FF')
  const heading = (c, bg = '#132E57', ink = '#FFFFFF') => {
    c.font = { name: 'Amasis MT Pro', bold: true, color: { argb: argb(ink) } }; c.fill = fill(argb(bg))
    c.alignment = { vertical: 'middle', horizontal: 'center' }; c.border = { top: line, bottom: line, left: line, right: line }
  }
  const under = groupCols(groups), top = groups && ws.addRow([])
  const head = ws.addRow(headers)
  head.height = 20
  if (!top) head.eachCell(c => heading(c))
  else {
    top.height = 20
    under.forEach((g, i) => {
      if (!g.ink) { top.getCell(i + 1).value = headers[i]; head.getCell(i + 1).value = null; ws.mergeCells(top.number, i + 1, head.number, i + 1) }
      heading(top.getCell(i + 1), GOLD, '#1A1A1A')
      if (g.ink) heading(head.getCell(i + 1), g.tint, g.ink)
    })
    let at = 1
    for (const g of groups) { if (g.label) { top.getCell(at).value = g.label; ws.mergeCells(top.number, at, top.number, at + g.span - 1) } at += g.span }
  }
  // Turns an amount into a number with the accounting format; false when the cell is not an amount
  const asMoney = (cell, col) => {
    const v = cell.value
    if (typeof v === 'number') {
      if (moneyCols && !moneyCols.includes(col)) return false
      cell.numFmt = XLSX_MONEY
      return true
    }
    if (typeof v !== 'string' || !NUMERIC.test(v)) return false
    const side = / (Dr|Cr)$/.exec(v)?.[1]
    cell.value = (/^\(|^-/.test(v) ? -1 : 1) * Number(v.replace(/ (Dr|Cr)$/, '').replace(/[^\d.]/g, ''))
    cell.numFmt = side ? xlsxSide(side) : XLSX_MONEY
    return true
  }
  rows.forEach((values, i) => {
    const r = ws.addRow(values)
    const kind = rowKinds?.[i]
    for (let c = 1; c <= n; c++) {
      const cell = r.getCell(c), v = cell.value
      // Table rows have no fill (user, 2026-12-12): headings, title and totals keep their colours
      cell.border = { top: line, bottom: line, left: line, right: line }
      const drcr = DRCR(v)
      cell.font = {
        name: 'Aptos',
        ...(kind && kind !== 'opening' ? { bold: true, color: { argb: 'FF132E57' } } : {}),
        ...(drcr ? { color: { argb: drcr === 'cr' ? 'FFD62828' : 'FF0E7482' } } : {}),
      }
      const ink = under[c - 1]?.ink
      if (ink) cell.font = { name: 'Aptos', bold: !!v, color: { argb: argb(v ? ink : PALE) } }
      if (!asMoney(cell, c - 1) && typeof v === 'number') cell.alignment = { horizontal: 'center' }   // a serial number or a count
      // A web address opens on a click
      if (typeof v === 'string' && WEB.test(v)) { cell.value = { text: v, hyperlink: v }; cell.font = { name: 'Aptos', underline: true, color: { argb: 'FF1E8496' } } }
    }
  })
  if (footerRow) {
    const f = ws.addRow(footerRow)
    for (let c = 1; c <= n; c++) {
      const cell = f.getCell(c)
      cell.font = { name: 'Aptos', bold: true, color: { argb: 'FFFFFFFF' } }; cell.fill = fill('FF132E57')
      if (!asMoney(cell, c - 1) && typeof cell.value === 'number') cell.alignment = { horizontal: 'center' }
    }
  }
  if (colWidths) colWidths.forEach((w, i) => { ws.getColumn(i + 1).width = w })
  // Freeze rows above data
  const ySplit = head.number
  ws.views = [{ state: 'frozen', xSplit: 0, ySplit }]

  fitXLSX(wb)
  const buf = await wb.xlsx.writeBuffer()
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  const a = document.createElement('a')
  a.href = url; a.download = filename.replace(/_/g, ' ')   // proper names, no underscores (user, 2026-12-18)
  document.body.appendChild(a); a.click(); a.remove()
  URL.revokeObjectURL(url)
}

/** The one export pill of the CRM: "Export", then PDF or Excel (user, 2026-12-25) */
// `head` sizes it for a page heading; without it, it fits the teal filter bar
export function ExportBtn({ onPDF, onXLSX, disabled = false, head = false }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false)
  const run = async (make) => { setOpen(false); setBusy(true); try { await make() } finally { setBusy(false) } }
  disabled = disabled || busy
  return (
    <div className="relative" style={{ flexShrink: 0 }}>
      <button
        disabled={disabled}
        onClick={() => setOpen(o => !o)}
        style={{ display: 'flex', alignItems: 'center', gap: 5, ...(head ? HEAD_BTN : { padding: '4px 12px', borderRadius: 30, fontSize: 12, fontWeight: 700 }), border: `1px solid ${P.border}`, background: '#fff', color: P.navyGr, cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1, whiteSpace: 'nowrap' }}>
        <DownloadIcon /> {busy ? 'Exporting' : 'Export'}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full mt-1 z-50 bg-white rounded-lg border shadow-xl py-1 min-w-[130px]"
            style={{ borderColor: P.border }}>
            <button
              className="w-full text-left px-3 py-2 text-xs font-bold hover:bg-red-50 flex items-center gap-2 transition-colors"
              style={{ color: '#B71C1C' }}
              onClick={() => run(onPDF)}>
              PDF
            </button>
            <div style={{ height: 1, background: P.border }} />
            <button
              className="w-full text-left px-3 py-2 text-xs font-bold hover:bg-green-50 flex items-center gap-2 transition-colors"
              style={{ color: '#1B5E20' }}
              onClick={() => run(onXLSX)}>
              Excel
            </button>
          </div>
        </>
      )}
    </div>
  )
}

export const COA_STRUCTURE = {
  asset: {
    l1: 'Assets',
    l2: ['Current Assets', 'Non-Current Assets'],
    l3: {
      'Current Assets':     ['Cash and Cash Equivalents', 'Bank Accounts', 'Accounts Receivable', 'Prepaid Expenses', 'Inventory', 'Other Current Assets'],
      'Non-Current Assets': ['Property, Plant & Equipment', 'Intangible Assets', 'Right of Use Assets', 'Investment Properties', 'Long-term Investments', 'Other Non-Current Assets'],
    },
  },
  liability: {
    l1: 'Liabilities',
    l2: ['Current Liabilities', 'Non-Current Liabilities'],
    l3: {
      'Current Liabilities':     ['Accounts Payable', 'Accrued Liabilities', 'Short-term Loans', 'Tax Liabilities', 'Other Current Liabilities'],
      'Non-Current Liabilities': ['Long-term Loans', 'Lease Liability', 'Concession Assets', 'Other Non-Current Liabilities'],
    },
  },
  equity: {
    l1: 'Equity',
    l2: ['Share Capital', 'Reserves'],
    l3: {
      'Share Capital': ['Paid-up Capital', 'Retained Earnings'],
      'Reserves':      ['General Reserve', 'Revaluation Reserve'],
    },
  },
  revenue: {
    l1: 'Revenue',
    l2: ['Operating Revenue', 'Other Income'],
    l3: {
      'Operating Revenue': ['Services Income', 'Commission Income', 'Other Revenue'],
      'Other Income':      ['Interest Income', 'Exchange Gain/Loss', 'Other Income'],
    },
  },
  expense: {
    l1: 'Expenses',
    l2: ['Cost of Revenue', 'Administrative Expenses', 'Operating Expenses', 'Finance Costs', 'Taxation'],
    l3: {
      'Cost of Revenue':        ['Direct Costs'],
      'Administrative Expenses':['Salaries and Wages', 'Rent', 'Utilities', 'Communications', 'Other Administrative Expenses'],
      'Operating Expenses':     ['Salaries and Wages', 'Rent', 'Utilities', 'Communications', 'Other Operating Expenses'],
      'Finance Costs':          ['Interest Expense', 'Bank Charges', 'Exchange Gain/Loss'],
      'Taxation':               ['Taxation'],
    },
  },
}

// Flat L1 options (level_2 in DB) with their parent account_type
export const L1_OPTIONS = Object.entries(COA_STRUCTURE).flatMap(([type, s]) =>
  s.l2.map(l1 => ({ value: l1, label: l1, type }))
)
// Given a level_2 value → account_type
export const L1_TO_TYPE = Object.fromEntries(L1_OPTIONS.map(o => [o.value, o.type]))
// Given a level_2 value → available level_3 options
export const L1_TO_L2 = Object.fromEntries(
  Object.values(COA_STRUCTURE).flatMap(s => Object.entries(s.l3))
)

// Notes Classification (L3) is required for these L2 categories
const L3_REQUIRED = ['Property, Plant & Equipment', 'Intangible Assets', 'Right of Use Assets', 'Investment Properties', 'Lease Liability', 'Concession Assets']
// Sub Notes Classification (L4) is required ONLY for these three
export const L4_REQUIRED = ['Property, Plant & Equipment', 'Intangible Assets', 'Investment Properties']

// ── Structured Account Code maps ──────────────────────────────────────────────
// Format: L1(1) + L2(1) + L3(1) + L4(1) + L5(1) + seq(4) = 9 digits
// e.g.  Cost of Building under PPE  →  1  1  1  1  2  0001  →  111120001
//       Revenue from sales          →  4  6  1  1  0  0001  →  461100001

export const CODE_L1 = {
  'Assets':      1,
  'Equity':      2,
  'Liabilities': 3,
  'Revenue':     4,   // DB stores 'Revenue' as level_1 for income accounts
  'Expenses':    5,
}

export const CODE_L2 = {
  // Assets
  'Non-Current Assets':           1,
  'Current Assets':               2,
  // Equity (both Share Capital and Reserves collapse to 3)
  'Share Capital':                3,
  'Reserves':                     3,
  // Liabilities
  'Non-Current Liabilities':      4,
  'Current Liabilities':          5,
  // Revenue / Other Income
  'Operating Revenue':            6,
  'Other Income':                 6,
  // Expenses
  'Cost of Revenue':              7,
  'Administrative Expenses':      9,
  'Operating Expenses':           7,
  'Taxation':                     7,
  'Finance Costs':                8,
}

export const CODE_L3 = {
  // Non-Current Assets (L2=1)
  'Property, Plant & Equipment':  1,
  'Intangible Assets':            2,
  'Investment Properties':        3,
  'Capital Work in Progress':     4,
  'Right of Use Assets':          5,
  'Long-term Investments':        6,
  'Other Non-Current Assets':     7,
  // Current Assets (L2=2)
  'Cash and Cash Equivalents':    1,
  'Bank Accounts':                2,
  'Accounts Receivable':          3,
  'Prepaid Expenses':             4,
  'Inventory':                    5,
  'Other Current Assets':         6,
  // Equity — Share Capital (L2=3)
  'Paid-up Capital':              1,
  'Retained Earnings':            2,
  // Equity — Reserves (L2=3)
  'General Reserve':              1,
  'Revaluation Reserve':          2,
  // Non-Current Liabilities (L2=4)
  'Long-term Loans':              1,
  'Lease Liability':              2,
  'Concession Assets':            3,
  'Other Non-Current Liabilities': 4,
  // Current Liabilities (L2=5)
  'Accounts Payable':             1,
  'Accrued Liabilities':          2,
  'Short-term Loans':             3,
  'Tax Liabilities':              4,
  'Other Current Liabilities':    5,
  // Operating Revenue (L2=6)
  'Services Income':              1,
  'Commission Income':            2,
  'Other Revenue':                3,
  // Other Income (L2=6)
  'Interest Income':              1,
  'Exchange Gain/Loss':           2,
  'Other Income':                 3,
  // Cost of Revenue (L2=7)
  'Direct Costs':                 1,
  // Administrative Expenses (L2=9) + Operating Expenses (L2=7) — share same L3 digit assignments
  'Salaries and Wages':               1,
  'Rent':                             2,
  'Utilities':                        3,
  'Communications':                   4,
  'Other Administrative Expenses':    5,
  'Other Operating Expenses':         5,
  // Finance Costs (L2=8)
  'Interest Expense':             1,
  'Bank Charges':                 2,
  // Depreciation & Amortization (as Notes Classification under Operating/Admin Expenses)
  'Depreciation':                 1,
  'Amortization':                 2,
  // Taxation (L2=7)
  'Taxation':                     1,
}

// Fixed L4 codes (Notes Classification)
export const CODE_L4_FIXED = {
  'Cost':                       1,
  'Accumulated Depreciation':   2,
  'Accumulated Amortization':   2,
}

// Fixed L5 codes (Sub Notes Classification — common asset classes)
export const CODE_L5_FIXED = {
  'Land':                       1,
  'Building':                   2,
  'Buildings':                  2,
  'Computers':                  3,
  'Computer & IT Equipment':    3,
  'Computer Equipment':         3,
  'IT Equipment':               3,
}

export const COA_L1_COLORS = {
  Assets:      'linear-gradient(90deg, #0D9488 0%, #14B8A6 100%)',
  Equity:      'linear-gradient(90deg, #0D9488 0%, #14B8A6 100%)',
  Revenue:     'linear-gradient(90deg, #0D9488 0%, #14B8A6 100%)',
  Liabilities: 'linear-gradient(90deg, #0D9488 0%, #14B8A6 100%)',
  Expenses:    'linear-gradient(90deg, #0D9488 0%, #14B8A6 100%)',
}
export const COA_L1_TEXT = {
  Assets:      '#ffffff',
  Equity:      '#ffffff',
  Revenue:     '#ffffff',
  Liabilities: '#ffffff',
  Expenses:    '#ffffff',
}

const VOUCHER_TYPE_LABELS = {
  BPV: { label: 'Bank Payment Voucher',   color: P.red   },
  CPV: { label: 'Cash Payment Voucher',   color: P.red   },
  BRV: { label: 'Bank Receipt Voucher',   color: P.tealGr},
  CRV: { label: 'Cash Receipt Voucher',   color: P.tealGr},
  JV:  { label: 'Journal Voucher',        color: P.sky   },
  SR:  { label: 'Sales Receipt',          color: P.tealGr},
  INV: { label: 'Invoice',                color: P.amber },
  BILL:{ label: 'Bill',                   color: P.amber },
  CHQ: { label: 'Cheque',                 color: P.navyGr},
  TRF: { label: 'Transfer',               color: P.navyGr},
  CM:  { label: 'Credit Note',            color: '#6D28D9'},
  VC:  { label: 'Debit Note',             color: '#6D28D9'},
  WO:  { label: 'Bad Debt Write-off',     color: '#B91C1C'},
}

export const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

export const ACCOUNT_TYPE_OPTS = [
  { value: 'asset', label: 'Asset' }, { value: 'liability', label: 'Liability' }, { value: 'equity', label: 'Equity' },
  { value: 'revenue', label: 'Revenue' }, { value: 'expense', label: 'Expense' },
]

// ── Sub-components — Excel-compact style ──────────────────────────────────────

/**
 * Heading row of every accounting screen, matching the rest of the CRM: the Faster One title on the left,
 * a short note beside it, then the screen's actions, Back (when given) and Home on the right.
 */
export function AccHeader({ title, note = null, actions = null, onBack = null, backLabel = 'Back' }) {
  return (
    // -16 cancels AccountingPage's pt-4, as the banner does, so the title sits at the same height as on every page
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', minHeight: 52, margin: '-16px 0 8px', flexWrap: 'wrap', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', minWidth: 0 }}>
        <PageTitle>{title}</PageTitle>
        {note && <span style={{ fontSize: 12.5, color: '#64748B' }}>{note}</span>}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap', marginLeft: 'auto' }}>
        {actions}
        {onBack && (
          <button type="button" onClick={onBack}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, ...HEAD_BTN, border: '1px solid #DCE2EA', background: '#fff', color: P.navyGr, cursor: 'pointer', whiteSpace: 'nowrap', boxShadow: '0 2px 8px rgba(19,46,87,0.10)' }}>
            <svg width={14} height={14} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}><path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" /></svg>
            {backLabel}
          </button>
        )}
        {!onBack && <AccountingBack />}
        <HomeButton />
      </div>
    </div>
  )
}

/** Sub-heading inside a screen (one report among several), with its action on the right. */
export function SectionHeader({ title, action = null }) {
  return (
    <div className="flex items-center justify-between mb-2 mt-1" style={{ gap: 12, flexWrap: 'wrap' }}>
      <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8, color: P.navyGr, fontFamily: "'Aptos', sans-serif", fontSize: 15, fontWeight: 800 }}>
        <span style={{ width: 4, height: 16, borderRadius: 2, background: P.tealGr }} />{title}
      </h2>
      {action}
    </div>
  )
}

export function Btn({ children, onClick, variant = 'primary', size = 'sm', disabled = false, type = 'button' }) {
  const styles = {
    primary: { background: P.tealGr, color: '#fff' },
    danger:  { background: P.red,    color: '#fff' },
    ghost:   { background: 'transparent', color: P.tealGr, border: `1px solid ${P.tealGr}` },
    gold:    { background: P.gold,   color: '#fff' },
    dark:    { background: P.navyGr, color: '#fff' },
  }
  const pad = size === 'xs' ? 'px-2 py-0.5' : 'px-2.5 h-7'
  return (
    <button type={type} onClick={onClick} disabled={disabled}
      className={`${pad} rounded text-xs font-bold transition-all ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
      style={{ fontSize: 11, ...styles[variant] }}>
      {children}
    </button>
  )
}

// The CRM's teal filter bar (PageChrome), so accounting filters look like Clients and My Team
export const FilterBar = CrmFilterBar

/** One choice pill in the filter bar: navy when chosen, white text otherwise (same as PageChrome's FilterPills). */
/** White label inside the filter bar, e.g. "Compare". */
export const FilterLabel = ({ children }) => <span style={{ flexShrink: 0, color: '#fff', fontSize: 12, fontWeight: 700, padding: '0 2px' }}>{children}</span>

// ── Date presets, like QuickBooks Online: pick "Last 30 days" etc., or Custom to type the dates ──
const d0  = (s) => new Date(s + 'T00:00:00Z')
const iso = (d) => d.toISOString().slice(0, 10)
const addDays = (s, n) => { const d = d0(s); d.setUTCDate(d.getUTCDate() + n); return iso(d) }
const ymd = (y, m, d) => iso(new Date(Date.UTC(y, m, d)))   // m is 0-based; day 0 = last day of the month before

const opts = (list) => list.map(([value, label]) => ({ value, label }))
export const RANGE_PRESETS = opts([
  ['last30', 'Last 30 days'], ['last60', 'Last 60 days'], ['last90', 'Last 90 days'],
  ['month', 'This month'], ['lastMonth', 'Last month'], ['quarter', 'This quarter'], ['lastQuarter', 'Last quarter'],
  ['ytd', 'Year to date'], ['year', 'This year'], ['lastYear', 'Last year'], ['custom', 'Custom'],
])
export const COMPARE_PRESETS = [...opts([['none', 'No compare'], ['prevPeriod', 'Previous period'], ['prevYear', 'Same period last year']]), ...RANGE_PRESETS]
export const AS_OF_PRESETS = opts([['today', 'Today'], ['lastMonth', 'End of last month'], ['lastQuarter', 'End of last quarter'], ['lastYear', 'End of last year'], ['custom', 'Custom']])

/** [from, to] for a preset. prevPeriod and prevYear are worked out from `base`, the main [from, to]. */
export function presetRange(key, base = null) {
  const t = today(), y = +t.slice(0, 4), m = +t.slice(5, 7) - 1, q = m - (m % 3)
  switch (key) {
    case 'today':       return [t, t]
    case 'last30':      return [addDays(t, -29), t]
    case 'last60':      return [addDays(t, -59), t]
    case 'last90':      return [addDays(t, -89), t]
    case 'month':       return [ymd(y, m, 1), ymd(y, m + 1, 0)]
    case 'lastMonth':   return [ymd(y, m - 1, 1), ymd(y, m, 0)]
    case 'quarter':     return [ymd(y, q, 1), ymd(y, q + 3, 0)]
    case 'lastQuarter': return [ymd(y, q - 3, 1), ymd(y, q, 0)]
    case 'ytd':         return [ymd(y, 0, 1), t]
    case 'year':        return [ymd(y, 0, 1), ymd(y, 11, 31)]
    case 'lastYear':    return [ymd(y - 1, 0, 1), ymd(y - 1, 11, 31)]
  }
  if (!base?.[0] || !base?.[1]) return ['', '']
  if (key === 'prevPeriod') { const days = Math.round((d0(base[1]) - d0(base[0])) / 864e5), to = addDays(base[0], -1); return [addDays(to, -days), to] }
  if (key === 'prevYear') return base.map(s => { const d = d0(s); d.setUTCFullYear(d.getUTCFullYear() - 1); return iso(d) })
  return ['', '']   // 'none'
}

/** A date range chosen from presets. Switching to Custom starts from the dates the preset showed. */
export function usePeriod(initial = 'last30', base = null, range = null) {
  const [preset, setRaw] = useState(initial)
  const [custom, setCustom] = useState(range ?? ['', ''])
  const [from, to] = preset === 'custom' ? custom : presetRange(preset, base)
  return {
    preset, from, to,
    setPreset: (v) => { if (v === 'custom') setCustom([from, to]); setRaw(v) },
    setFrom: (v) => setCustom(c => [v, c[1]]),
    setTo:   (v) => setCustom(c => [c[0], v]),
  }
}

/** Preset pill for the filter bar; the date boxes appear only for Custom. `single` = one "as of" date. */
export function PeriodPicker({ p, options = RANGE_PRESETS, single = false }) {
  return (
    <>
      <PillSelect value={p.preset} onChange={p.setPreset} options={options} searchable={false} minWidth={190} />
      {p.preset === 'custom' && (single
        ? <FilterDate value={p.to} onChange={p.setTo} title="As of" />
        : <><FilterDate value={p.from} onChange={p.setFrom} title="From" /><FilterLabel>to</FilterLabel><FilterDate value={p.to} onChange={p.setTo} title="To" /></>)}
    </>
  )
}

export function Input({ label, value, onChange, type = 'text', required, placeholder, disabled, className = '' }) {
  return (
    <div className={className}>
      {label && <label className="block font-bold mb-0.5" style={{ fontSize: 10, color: P.navyGr }}>{label}{required && ' *'}</label>}
      {/* type money: accounting format, 1,000.00 (user, 2026-12-17) */}
      {(() => {
        const box = { required, placeholder, disabled, className: 'w-full rounded border outline-none transition-all',
          style: { fontSize: 11, padding: '3px 7px', borderColor: P.border, background: disabled ? '#F5F5F5' : P.white, color: P.text, height: 24 } }
        return type === 'money' ? <MoneyInput value={value} onChange={onChange} {...box} /> : <input type={type} value={value} onChange={e => onChange(e.target.value)} {...box} />
      })()}
    </div>
  )
}

export function Select({ label, value, onChange, options, required, disabled, className = '', placeholder = 'Select' }) {
  return (
    <div className={className}>
      {label && <label className="block font-bold mb-0.5" style={{ fontSize: 10, color: P.navyGr }}>{label}{required && ' *'}</label>}
      <StyledSelect compact value={value ?? ''} onChange={onChange} required={required} disabled={disabled} placeholder={placeholder}
        options={[
          ...(required ? [] : [{ value: '', label: placeholder }]),
          ...options.map(o => ({ value: String(o.value ?? o), label: String(o.label ?? o) })),
        ]} />
    </div>
  )
}

export function Modal({ open, onClose, title, width = 'max-w-2xl', headerStyle, children }) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center" style={{ background: 'rgba(0,0,0,0.45)', paddingTop: 40, overflowY: 'auto' }}>
      <div className={`w-full ${width} bg-white rounded-lg shadow-2xl mx-4 mb-8`} style={{ border: `1px solid ${P.border}` }}>
        <div className="flex items-center justify-between px-4 py-2 rounded-t-lg"
          style={headerStyle ?? { background: `linear-gradient(135deg, ${P.navyGr} 0%, ${P.tealDk} 100%)` }}>
          <h3 className="font-black text-white" style={{ fontFamily: "'Aptos', sans-serif", fontSize: 13, letterSpacing: '0.05em' }}>{title}</h3>
          <button onClick={onClose} className="text-white/70 hover:text-white font-bold leading-none" style={{ fontSize: 18 }}>×</button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  )
}

export function Badge({ type, short = false }) {
  const t = VOUCHER_TYPE_LABELS[type] ?? { label: type, color: P.muted }
  return (
    <span className="px-1.5 rounded font-black" title={t.label} style={{ fontSize: 10, lineHeight: short ? '15px' : '18px', background: t.color + '18', color: t.color, border: `1px solid ${t.color}40` }}>
      {short ? type : t.label}
    </span>
  )
}

export function EmptyState({ msg = 'No data found.' }) {
  return <div className="py-6 text-center" style={{ fontSize: 11, color: P.muted }}>{msg}</div>
}

// ── TableSelect: a box you can type in, as QuickBooks (user, 2026-12-14) ───────
// Typing filters the list below; click a line, or use the arrow keys and Enter (Tab takes the highlighted
// line once something is typed). The list opens downward in a fixed layer so table overflow never clips it.
// `onAdd`: an Add new line at the bottom, given what was typed (user, 2026-12-18).
export function TableSelect({ value, onChange, options, placeholder = 'Select', onAdd = null, menuWidth = 200 }) {
  const [open, setOpen] = useState(false)
  const [q, setQ]       = useState('')
  const [hi, setHi]     = useState(0)
  const [pos, setPos]   = useState({ top: 0, left: 0, width: 0 })
  const ref             = useRef(null)
  const menu            = useRef(null)

  const selected = options.find(o => String(o.value) === String(value))
  const list = q ? options.filter(o => String(o.label).toLowerCase().includes(q.toLowerCase())) : options

  const show = () => {
    if (!ref.current) return
    const r = ref.current.getBoundingClientRect()
    setPos({ top: r.bottom + 2, left: r.left, width: r.width })
    setOpen(true)
  }
  const close = () => { setOpen(false); setQ('') }
  // The list is placed once, so scrolling the page (not the list itself) closes it
  useEffect(() => {
    if (!open) return
    const onScroll = (e) => { if (!menu.current?.contains(e.target)) { close(); ref.current?.blur() } }
    window.addEventListener('scroll', onScroll, true)
    return () => window.removeEventListener('scroll', onScroll, true)
  }, [open])
  const pick = (val) => { onChange(val); close(); ref.current?.blur() }
  const add = () => { const name = q.trim(); close(); ref.current?.blur(); onAdd(name) }
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); open ? setHi(h => Math.min(h + 1, list.length - 1)) : show() }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(h - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); if (open && list[hi]) pick(list[hi].value); else if (open && q && onAdd) add(); else show() }
    else if (e.key === 'Escape') { close(); ref.current?.blur() }
    else if (e.key === 'Tab' && open && q && list[hi]) onChange(list[hi].value)
  }

  return (
    <div style={{ position: 'relative' }}>
      <input ref={ref} value={open ? q : selected?.label ?? ''} placeholder={selected?.label ?? placeholder}
        onFocus={() => { setQ(''); setHi(0); show() }}
        onClick={() => { if (!open) show() }}
        onChange={e => { setQ(e.target.value); setHi(0); if (!open) show() }}
        onKeyDown={onKey} onBlur={close}
        className="w-full rounded border text-xs outline-none"
        style={{ borderColor: open ? P.tealGr : P.border, background: P.white, color: P.text, height: 26, padding: '0 20px 0 8px', boxSizing: 'border-box', textOverflow: 'ellipsis' }} />
      <svg viewBox="0 0 10 6" fill="none" stroke="currentColor" strokeWidth={1.8}
        style={{ position: 'absolute', right: 7, top: '50%', transform: 'translateY(-50%)', width: 8, height: 8, opacity: 0.5, pointerEvents: 'none', color: P.text }}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M1 1l4 4 4-4" />
      </svg>

      {open && (
        <div ref={menu} className="fixed z-[9999] bg-white rounded-lg shadow-2xl border overflow-y-auto"
          style={{ top: pos.top, left: pos.left, width: Math.max(pos.width, menuWidth), maxHeight: 240, borderColor: P.border }}>
          {/* A click picks before the box loses focus */}
          {!q && (
            <div onMouseDown={e => { e.preventDefault(); pick('') }}
              className="px-3 py-1.5 text-xs cursor-pointer hover:bg-teal-50" style={{ color: P.muted }}>
              {placeholder}
            </div>
          )}
          {list.length === 0 && <div className="px-3 py-2 text-xs" style={{ color: P.muted }}>{q ? 'No match' : 'None added yet.'}</div>}
          {list.map((o, i) => (
            <div key={o.value} ref={i === hi ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
              onMouseDown={e => { e.preventDefault(); pick(o.value) }} onMouseEnter={() => setHi(i)}
              className="px-3 py-1.5 text-xs cursor-pointer"
              style={{ background: i === hi ? '#E6F4F1' : undefined, color: String(o.value) === String(value) ? P.tealGr : P.text, fontWeight: String(o.value) === String(value) ? 700 : 400 }}>
              {o.label}
            </div>
          ))}
          {onAdd && (
            <div onMouseDown={e => { e.preventDefault(); add() }}
              className="sticky bottom-0 bg-white border-t px-3 py-2 text-xs font-bold cursor-pointer hover:bg-teal-50" style={{ borderColor: P.border, color: P.tealGr }}>
              + Add new{q.trim() && !list.length ? ` "${q.trim()}"` : ''}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// Table header cell, same as DataTable's gold header: Aptos 11 uppercase, centred
export function Th({ children, right = false }) {
  return (
    <th className="whitespace-nowrap"
      style={{ padding: '4px 12px', fontSize: 11, fontWeight: 700, color: '#1a1a1a', fontFamily: "'Aptos', sans-serif", letterSpacing: '0.07em', textTransform: 'uppercase', textAlign: 'center' }}>
      {children}
    </th>
  )
}

// Table data cell, same as DataTable's compact rows: Aptos 12
export function Td({ children, right = false, mono = false, bold = false, muted = false }) {
  return (
    <td style={{ padding: '2px 12px', fontSize: 11.5, fontFamily: "'Aptos', sans-serif", textAlign: right ? 'right' : 'left', fontWeight: bold ? 700 : 400, color: muted ? P.muted : '#1a1a1a', borderBottom: `1px solid ${P.border}50` }}>
      {children}
    </td>
  )
}

export const THEAD_STYLE = { background: '#F2AC18' }
