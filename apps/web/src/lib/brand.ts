'use client'

// The company's name, address and logo as Accounting, Settings, Company Profile has them, for every screen, paper and
// export that shows them (user, 2026-12-25). Metavoice's own until they are changed.

import { useEffect, useState } from 'react'
import { OFFICE_ADDRESS } from '@crm/shared'
import { API_URL, apiGet } from './api'

export type Brand = { name: string; address: string | null; phone: string | null; email: string | null; logoKey: string | null; logo: string }
const START: Brand = { name: 'Meta Voice', address: OFFICE_ADDRESS, phone: null, email: null, logoKey: null, logo: '/logo.png' }

/** The address of a logo; the key's own letters in it make a new logo show at once */
export const logoOf = (key: string | null | undefined) => (key ? `${API_URL}/brand/logo?v=${key.slice(11, 19)}` : '/logo.png')

let asked: Promise<Brand> | null = null
let now: Brand = START
/** Read once per page load; Company Profile reads it afresh after a save. */
export function loadBrand(fresh = false): Promise<Brand> {
  if (fresh || !asked) asked = apiGet<Brand>('/brand').then(b => (now = { ...b, logo: logoOf(b.logoKey) })).catch(() => { asked = null; return START })
  return asked
}
export function useBrand(): Brand {
  const [b, setB] = useState(now)
  useEffect(() => { let on = true; loadBrand().then(x => { if (on) setB(x) }); return () => { on = false } }, [])
  return b
}
