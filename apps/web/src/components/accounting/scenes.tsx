// @ts-nocheck
'use client'

// Photo banners for the Accounting pages, a different picture on each page.
// Free Unsplash photos (unsplash.com/license), loaded from Unsplash's image CDN at the size the banner needs.
// User rules (2026-12-05): no people in any photo, and nothing about goods: this is a services business.

import { goAccounting } from '@/lib/accountingNav'

const NAVY = '#132E57'

const PHOTOS = {
  desk:      { id: 'photo-1750337684539-0c58aa348a8b', pos: 'center 55%' }, // cream desk: potted plants, coffee cup, laptop with a spreadsheet (home)
  customers: { id: 'photo-1721369967228-759150528943', pos: 'center 65%' }, // health insurance card with a stethoscope: our customers are insurance companies
  vendors:   { id: 'photo-1625225233840-695456021cde', pos: 'center 50%' }, // bills, calculator, pen and a plant on a white desk (vendors)
  reports:   { id: 'photo-1781246435700-afec19012b45', pos: 'center 60%' }, // laptop with charts on a desk by a sunny window (reports)
}

// The photo is solid at the right and top, fading away towards the left and softly at the bottom (user, 2026-12-05).
// Two gradients, kept where both are solid.
const MELT = 'linear-gradient(90deg, transparent 0%, #000 70%), linear-gradient(180deg, #000 84%, transparent 100%)'

export const photoUrl = (scene, w = 1800) => `https://images.unsplash.com/${PHOTOS[scene].id}?auto=format&fit=crop&w=${w}&q=75`

/** White pill that takes you back to the accounting home from any screen. */
export function HomeButton({ style = {} }) {
  return (
    <button type="button" onClick={() => goAccounting('home')} title="Accounting home"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 13px', borderRadius: 30, border: '1px solid #DCE2EA', background: '#fff', color: NAVY, fontSize: 12, fontWeight: 700, fontFamily: "'Aptos', sans-serif", cursor: 'pointer', whiteSpace: 'nowrap', boxShadow: '0 2px 8px rgba(19,46,87,0.10)', ...style }}>
      <svg width={14} height={14} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12l8.954-8.955a1.126 1.126 0 011.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75M8.25 21h8.25" /></svg>
      Home
    </button>
  )
}

/**
 * A banner with its content on the left and the page's photo on the right, no box around it:
 * the photo sits in the page's top-right corner and melts into the page towards the left.
 * Pass `home` to show the Home button in the top-right corner.
 */
export function Hero({ scene, height = 200, home = false, children, style = {} }) {
  return (
    <div style={{ position: 'relative', minHeight: height, ...style }}>
      {/* -16/-24 cancel AccountingPage's pt-4/px-6 so the photo starts right in the page's top-right corner */}
      <div aria-hidden style={{ position: 'absolute', top: -16, right: -24, bottom: 0, width: 'min(58%, 640px)', background: `url(${photoUrl(scene)}) ${PHOTOS[scene].pos} / cover no-repeat`, WebkitMaskImage: MELT, maskImage: MELT, WebkitMaskComposite: 'source-in', maskComposite: 'intersect' }} />
      {home && <HomeButton style={{ position: 'absolute', top: 0, right: 0, zIndex: 2 }} />}
      <div style={{ position: 'relative', padding: '16px 4px 8px', color: NAVY }}>{children}</div>
    </div>
  )
}
