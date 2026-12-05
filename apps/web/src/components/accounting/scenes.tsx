// @ts-nocheck
'use client'

// Photo banners for the Accounting pages, a different picture on each page.
// Free Unsplash photos (unsplash.com/license), loaded from Unsplash's image CDN at the size the banner needs.
// User rules (2026-12-05): no people in any photo, and nothing about goods: this is a services business.

import { goAccounting } from '@/lib/accountingNav'

const NAVY = '#132E57'

const PHOTOS = {
  desk:      { id: 'photo-1750337684539-0c58aa348a8b', pos: 'center 55%' }, // cream desk: potted plants, coffee cup, laptop with a spreadsheet (home)
  customers: { id: 'photo-1631557777232-a2632ae3c67d', pos: 'center 30%' }, // laptop, coffee and client forms on a wooden desk (customers)
  vendors:   { id: 'photo-1625225233840-695456021cde', pos: 'center 50%' }, // bills, calculator, pen and a plant on a white desk (vendors)
  reports:   { id: 'photo-1781246435700-afec19012b45', pos: 'center 60%' }, // laptop with charts on a desk by a sunny window (reports)
}

// WhatsApp's logo mark (Simple Icons, CC0) on a 24 by 24 grid
export const WA_PATH = 'M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z'
export const WaGlyph = ({ size = 16, color = '#fff' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={color} aria-hidden><path d={WA_PATH} /></svg>
)

// The phone handset alone (the first part of WA_PATH, before the ring)
const WA_PHONE = WA_PATH.split('m-5.421')[0]

// Line doodles for the teal wallpaper, on a 24 grid: [path, x, y, turn, size]
const DOODLES = [
  ['M5 4h14a2 2 0 012 2v8a2 2 0 01-2 2h-6l-4 4v-4H5a2 2 0 01-2-2V6a2 2 0 012-2z', 4, 6, -10, 1],
  ['M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z', 50, 2, 12, 0.8],
  ['M12 20s-7-4.4-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.6-7 10-7 10z', 98, 12, 8, 0.85],
  ['M4 8h3l2-2h6l2 2h3v11H4zM15.5 13a3.5 3.5 0 11-7 0 3.5 3.5 0 017 0z', 22, 50, 6, 1],
  ['M3 6h18v12H3zM3 6l9 7 9-7', 68, 46, -8, 1],
  ['M9 18V6l10-2v12M9 18a2 2 0 11-4 0 2 2 0 014 0zM19 16a2 2 0 11-4 0 2 2 0 014 0z', 112, 58, 10, 0.85],
  ['M7 18h10a4 4 0 000-8 6 6 0 00-11.5 1.5A3.5 3.5 0 007 18z', 2, 96, 0, 1],
  ['M3 11l18-7-7 18-2-8z', 50, 94, -14, 0.9],
  ['M12 3a9 9 0 100 18 9 9 0 000-18zM9 10h.01M15 10h.01M8.5 14.5a4.5 4.5 0 007 0', 96, 100, 6, 0.9],
]

// The WhatsApp banner the user picked (teal doodle wallpaper, the logo, the name), redrawn as a vector so it stays sharp
function WhatsAppArt() {
  return (
    <svg viewBox="0 0 640 216" preserveAspectRatio="xMaxYMid slice" width="100%" height="100%" style={{ display: 'block' }}>
      <defs>
        <radialGradient id="wa-bg" cx="72%" cy="42%" r="80%"><stop offset="0" stopColor="#36C4A7" /><stop offset="1" stopColor="#1FA78D" /></radialGradient>
        <pattern id="wa-doodle" width="140" height="140" patternUnits="userSpaceOnUse">
          <g fill="none" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.2">
            {DOODLES.map(([d, x, y, r, s], i) => <path key={i} d={d} transform={`translate(${x} ${y}) rotate(${r} 12 12) scale(${s})`} />)}
          </g>
          <g fill="#fff" opacity="0.2"><circle cx="44" cy="40" r="1.8" /><circle cx="92" cy="86" r="1.5" /><circle cx="134" cy="34" r="1.6" /><circle cx="36" cy="132" r="1.5" /></g>
        </pattern>
        <filter id="wa-logo-sh" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="4" stdDeviation="5" floodColor="#0B5D4E" floodOpacity="0.3" /></filter>
      </defs>
      <rect width="640" height="216" fill="url(#wa-bg)" />
      <rect width="640" height="216" fill="url(#wa-doodle)" />
      {/* Logo: white bubble with its tail, green disc, white handset */}
      <g transform="translate(429 18) scale(3.4)" filter="url(#wa-logo-sh)">
        <circle cx="12" cy="12" r="11.2" fill="#fff" />
        <path d="M3.4 16.6L1 23.2l6.8-2z" fill="#fff" />
        <circle cx="12" cy="12" r="9.3" fill="#25D366" />
        <path d={WA_PHONE} fill="#fff" />
      </g>
      <text x="470" y="158" textAnchor="middle" fill="#fff" fontSize="40" fontWeight="700" fontFamily="Aptos, sans-serif" letterSpacing="-0.5">WhatsApp</text>
    </svg>
  )
}
const ART = { whatsapp: WhatsAppArt }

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
  const Art = ART[scene]
  return (
    <div style={{ position: 'relative', minHeight: height, ...style }}>
      {/* -16/-24 cancel AccountingPage's pt-4/px-6 so the picture starts right in the page's top-right corner */}
      <div aria-hidden style={{ position: 'absolute', top: -16, right: -24, bottom: 0, width: 'min(58%, 640px)', ...(Art ? {} : { background: `url(${photoUrl(scene)}) ${PHOTOS[scene].pos} / cover no-repeat` }), WebkitMaskImage: MELT, maskImage: MELT, WebkitMaskComposite: 'source-in', maskComposite: 'intersect' }}>
        {Art && <Art />}
      </div>
      {home && <HomeButton style={{ position: 'absolute', top: 0, right: 0, zIndex: 2 }} />}
      <div style={{ position: 'relative', padding: '16px 4px 8px', color: NAVY }}>{children}</div>
    </div>
  )
}
