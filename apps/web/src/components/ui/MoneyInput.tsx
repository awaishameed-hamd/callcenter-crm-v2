'use client'

import { useState } from 'react'

const fmt = (v: number) => v.toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Every amount box in the CRM (user, 2026-12-18): 1,000.00 when not focused, plain digits while typing. onChange gets the digits.
 *  whole: rupees only, 1,000 (Payroll, user 2026-12-21). */
export function MoneyInput({ value, onChange, whole = false, ...rest }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string | number | null | undefined; onChange: (v: string) => void; whole?: boolean
}) {
  const [typing, setTyping] = useState(false)
  const v = parseFloat(String(value ?? ''))
  return (
    <input type="text" inputMode="decimal" {...rest}
      value={typing || isNaN(v) ? String(value ?? '') : whole ? Math.round(v).toLocaleString('en-PK') : fmt(v)}
      onFocus={() => setTyping(true)}
      onBlur={() => { setTyping(false); const out = isNaN(v) ? '' : whole ? String(Math.round(v)) : v.toFixed(2); if (out !== value) onChange(out) }}
      onChange={e => onChange(e.target.value.replace(/,/g, ''))} />
  )
}
