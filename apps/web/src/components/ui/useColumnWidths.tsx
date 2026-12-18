'use client'
import { useEffect, useState } from 'react'

/** The line at a heading's right edge to drag; the th needs position: relative. It works in a locked form too. */
export const ColumnGrip = ({ onMouseDown }: { onMouseDown: (e: React.MouseEvent) => void }) => (
  <span onMouseDown={onMouseDown} style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 6, cursor: 'col-resize', pointerEvents: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1 }}>
    <span style={{ width: 2, height: '55%', background: 'rgba(0,0,0,0.2)', borderRadius: 2 }} />
  </span>
)

/** Drag-to-resize columns for a plain <table>, with the same handle as DataTable. Widths are remembered per
 *  table id. Use: put `cols` first inside the table, `handle(i)` inside each <th> (the th needs position: relative),
 *  and give the table tableLayout 'fixed' with minWidth `total`. */
export function useColumnWidths(id: string, defaults: number[]) {
  const [w, setW] = useState(defaults)
  useEffect(() => {
    try { const s = JSON.parse(localStorage.getItem(`cw:${id}`) ?? 'null'); if (Array.isArray(s) && s.length === defaults.length) setW(s) } catch { /* private mode */ }
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  const start = (i: number, e: React.MouseEvent) => {
    e.preventDefault(); e.stopPropagation()
    const x0 = e.clientX, w0 = w[i]
    let latest = w
    const move = (ev: MouseEvent) => { latest = latest.map((v, j) => (j === i ? Math.max(40, w0 + ev.clientX - x0) : v)); setW(latest) }
    const up = () => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up)
      try { localStorage.setItem(`cw:${id}`, JSON.stringify(latest)) } catch { /* private mode */ }
    }
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up)
  }

  const cols = <colgroup>{w.map((v, i) => <col key={i} style={{ width: v }} />)}</colgroup>
  const handle = (i: number) => <ColumnGrip onMouseDown={e => start(i, e)} />
  return { cols, handle, total: w.reduce((a, b) => a + b, 0) }
}
