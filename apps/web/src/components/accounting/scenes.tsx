// @ts-nocheck
'use client'

// Photo banners for the Accounting pages, a different picture on each page.
// Free Unsplash photos (unsplash.com/license), loaded from Unsplash's image CDN at the size the banner needs.
// User rules (2026-12-05): no people in any photo, and nothing about goods: this is a services business.

import { goAccounting, useAccountingNav } from '@/lib/accountingNav'
import { HEAD_BTN, BackButton, CLEAR_BTN } from '@/components/ui/PageChrome'

const NAVY = '#132E57'

const PHOTOS = {
  desk:      { id: 'photo-1750337684539-0c58aa348a8b', pos: 'center 55%' }, // cream desk: potted plants, coffee cup, laptop with a spreadsheet (home)
  customers: { id: 'photo-1631557777232-a2632ae3c67d', pos: 'center 30%' }, // laptop, coffee and client forms on a wooden desk (customers)
  vendors:   { id: 'photo-1625225233840-695456021cde', pos: 'center 50%' }, // bills, calculator, pen and a plant on a white desk (vendors)
  reports:   { id: 'photo-1781246435700-afec19012b45', pos: 'center 60%' }, // laptop with charts on a desk by a sunny window (reports)
  profile:   { src: '/scenes/profile-desk.jpg', pos: 'right top' },         // white desk: plant, notebook, laptop, pen, cup (My Profile; picked by the user)
  payroll:   { src: '/scenes/payroll-desk.jpg', pos: 'right 60%' },      // oak desk: cheque book, cash, paid salary slip, calculator (Payroll; picked by the user)
  // An interview at a table in a bright office (Interviews; picked by the user). The panel sits on the picture's left, so it fades over a short stretch
  interviews: { src: '/scenes/interviews-room.jpg', pos: 'center 30%', melt: 'linear-gradient(90deg, transparent 0%, #000 22%), linear-gradient(180deg, #000 45%, rgba(0,0,0,0.8) 60%, rgba(0,0,0,0.5) 74%, rgba(0,0,0,0.22) 86%, rgba(0,0,0,0.06) 95%, transparent 100%)' },
}

// WhatsApp's logo mark (Simple Icons, CC0) on a 24 by 24 grid
export const WA_PATH = 'M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z'
export const WaGlyph = ({ size = 16, color = '#fff' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={color} aria-hidden><path d={WA_PATH} /></svg>
)

// The phone handset alone (the first part of WA_PATH, before the ring)
const WA_PHONE = WA_PATH.split('m-5.421')[0]

// The WhatsApp chat wallpaper doodles from the picture the user picked, as line drawings on a 24 grid
const WA_SHAPES = [
  'M3 8h4l2-3h6l2 3h4v11H3zM15.5 13a3.5 3.5 0 11-7 0 3.5 3.5 0 017 0z',                                   // camera
  'M9 3c3 0 4 3 4 7s-1 11-4 11-4-6-4-11 1-7 4-7zM9 7l-2.5 4M9 7l2.5 4',                                    // flip-flop
  'M6 3v9h12V3M5 12h14M7 12v9M17 12v9M6 7h12',                                                            // chair
  'M12 3a9 9 0 100 18 9 9 0 000-18zM9 10h.01M15 10h.01M8.5 14.5a4.5 4.5 0 007 0M5 8c3 0 6-2 7-5 1 3 4 5 7 5', // face
  'M3 6h18v12H3zM3 6l9 7 9-7',                                                                            // envelope
  'M4 4h14l-7 8zM11 12v7M7 20h8M15.5 4a3 3 0 106 0',                                                       // glass with lemon
  'M4 5c5-2 11-2 16 0L12 21zM9 9h.01M14 11h.01M12 15h.01',                                                 // pizza
  'M12 5a7 7 0 100 14 7 7 0 000-14zM5 10a2 2 0 100 4M19 10a2 2 0 110 4M9.5 11h.01M14.5 11h.01M10 15h4',    // monkey
  'M8 3h8v3l-1 2v11a2 2 0 01-2 2h-2a2 2 0 01-2-2V8L8 6zM10 12h4',                                          // paint tube
  'M7 18h10a4 4 0 000-8 6 6 0 00-11.5 1.5A3.5 3.5 0 007 18z',                                              // cloud
  'M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z',                              // star
  'M9 18V5l10-2v13M9 18a2 2 0 11-4 0 2 2 0 014 0zM19 16a2 2 0 11-4 0 2 2 0 014 0z',                        // music
  'M13 2L4 14h7l-1 8 9-12h-7z',                                                                           // lightning
  'M4 5h16v10H9l-5 4zM8 9h8M8 12h5',                                                                      // chat bubble
  'M14 4a5 5 0 11-4.6 7L3 17.5V21h3.5v-2h2v-2h2l1.5-1.5A5 5 0 0114 4zM16 8h.01',                          // key
  'M12 3a9 9 0 100 18 9 9 0 000-18zM15.5 8.5l-2 5-5 2 2-5z',                                              // compass
  'M12 20s-7-4.4-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.6-7 10-7 10z',                                      // heart
  'M8 10a4 4 0 118 0zM8 10l4 11 4-11',                                                                    // ice cream
  'M18 3l3 3-9 9-3-3zM9 12c-3 0-4 2-4 4s-1 3-2 3c2 2 8 2 8-4',                                            // brush
  'M12 3v5M12 16v5M3 12h5M16 12h5',                                                                       // sparkle
]
// Each shape in its own 50px cell of a 250 by 200 tile, nudged and turned so the wallpaper looks hand drawn
const WA_NUDGE = [[6,4,-12],[16,10,8],[4,14,-6],[12,2,14],[8,12,-10],[2,6,10],[14,14,-4],[10,4,12],[0,10,-14],[12,8,6],[6,2,-8],[16,12,12],[2,8,-2],[10,14,8],[14,4,-12],[4,12,4],[12,6,-6],[8,10,14],[0,4,-10],[14,10,6]]
const WA_RINGS = [[47,22,2.2],[97,45,1.6],[147,24,2.6],[197,47,1.8],[247,20,2],[22,72,1.5],[72,97,2.4],[122,72,1.8],[172,97,2.2],[222,74,1.5],[45,122,2.6],[95,147,1.6],[145,122,2],[195,147,2.4],[245,124,1.7],[20,172,2.2],[70,197,1.6],[120,174,2.4],[170,197,1.8],[220,172,2]]

// The WhatsApp banner the user picked (teal doodle wallpaper, the logo, the name), redrawn as a vector so it stays sharp
function WhatsAppArt() {
  return (
    <svg viewBox="0 0 640 196" preserveAspectRatio="xMaxYMid slice" width="100%" height="100%" shapeRendering="geometricPrecision" style={{ display: 'block' }}>
      <defs>
        <radialGradient id="wa-bg" cx="72%" cy="40%" r="85%"><stop offset="0" stopColor="#33C2A6" /><stop offset="1" stopColor="#24AF94" /></radialGradient>
        <pattern id="wa-doodle" width="300" height="240" patternUnits="userSpaceOnUse">
          <g transform="scale(1.2)" fill="none" stroke="#fff" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" opacity="0.2">
            {WA_SHAPES.map((d, i) => <path key={i} d={d} transform={`translate(${(i % 5) * 50 + WA_NUDGE[i][0]} ${Math.floor(i / 5) * 50 + WA_NUDGE[i][1]}) rotate(${WA_NUDGE[i][2]} 12 12) scale(1.15)`} />)}
            {WA_RINGS.map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} />)}
          </g>
        </pattern>
        <linearGradient id="wa-green" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#5BD56A" /><stop offset="1" stopColor="#25B843" /></linearGradient>
        <filter id="wa-logo-sh" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="3" stdDeviation="4" floodColor="#0B5D4E" floodOpacity="0.28" /></filter>
      </defs>
      <rect width="640" height="196" fill="url(#wa-bg)" />
      <rect width="640" height="196" fill="url(#wa-doodle)" />
      {/* Logo: white bubble with its tail, green disc, white handset */}
      {/* Logo + name sit as one block, centred in the solid (unfaded) part of the banner */}
      <g transform="translate(432.4 18.4) scale(3.135)" filter="url(#wa-logo-sh)">
        <circle cx="12" cy="12" r="11.4" fill="#fff" />
        <path d="M3.2 16.4L.9 23.3l7-2.1z" fill="#fff" />
        <circle cx="12" cy="12" r="9.2" fill="url(#wa-green)" />
        <path d={WA_PHONE} fill="#fff" />
      </g>
      <text x="470" y="130"textAnchor="middle" fill="#fff" fontSize="38" fontWeight="700" fontFamily="Aptos, sans-serif" letterSpacing="-0.5">WhatsApp</text>
    </svg>
  )
}
const ART = { whatsapp: WhatsAppArt }

// The photo is solid at the right and top, fading away towards the left and softly at the bottom (user, 2026-12-05).
// Two gradients, kept where both are solid.
// Photos melt into the page at the bottom over a long, eased fade: the short one left a visible line where the
// picture ended on Payroll, Vendors and Customers (user, 2026-12-12)
const MELT = 'linear-gradient(90deg, transparent 0%, #000 70%), linear-gradient(180deg, #000 45%, rgba(0,0,0,0.8) 60%, rgba(0,0,0,0.5) 74%, rgba(0,0,0,0.22) 86%, rgba(0,0,0,0.06) 95%, transparent 100%)'
// The solid teal WhatsApp banner showed a line at the bottom with the short fade, so it fades out slowly instead (user, 2026-12-05)
const MELT_SOFT = 'linear-gradient(90deg, transparent 0%, #000 70%), linear-gradient(180deg, #000 62%, rgba(0,0,0,0.7) 76%, rgba(0,0,0,0.35) 88%, rgba(0,0,0,0.1) 95%, transparent 100%)'

export const photoUrl = (scene, w = 1800) => PHOTOS[scene].src ?? `https://images.unsplash.com/${PHOTOS[scene].id}?auto=format&fit=crop&w=${w}&q=75`

/** White pill that takes you back to the accounting home from any screen; `clear` on a picture. */
export function HomeButton({ style = {}, clear = false }) {
  return (
    <button type="button" onClick={() => goAccounting('home')} title="Accounting home"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, ...HEAD_BTN, border: '1px solid #DCE2EA', background: '#fff', color: NAVY, fontFamily: "'Aptos', sans-serif", cursor: 'pointer', whiteSpace: 'nowrap', boxShadow: '0 2px 8px rgba(19,46,87,0.10)', ...(clear ? CLEAR_BTN : {}), ...style }}>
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
      {/* -16/-24 cancel AccountingPage's pt-4/px-6 so the picture starts right in the page's top-right corner; under the search bar AccountingPage sets how much further up that is */}
      <div aria-hidden style={{ position: 'absolute', top: 'var(--hero-top, -16px)', right: -24, bottom: 0, width: 'min(58%, 640px)', ...(Art ? {} : { background: `url(${photoUrl(scene)}) ${PHOTOS[scene].pos} / cover no-repeat` }), WebkitMaskImage: Art ? MELT_SOFT : PHOTOS[scene].melt ?? MELT, maskImage: Art ? MELT_SOFT : PHOTOS[scene].melt ?? MELT, WebkitMaskComposite: 'source-in', maskComposite: 'intersect' }}>
        {Art && <Art />}
      </div>
      {/* In the title's 52px row (-16 is the page's top padding), level with the title like Home on the other Accounting screens */}

      {/* -16 cancels the page's top padding, as the picture does: the title's 52px row starts at the page top like every page's */}
      <div style={{ position: 'relative', marginTop: -16, padding: '0 4px 8px', color: NAVY }}>
        {/* Back and Home in the title's own 52px row, so they line up with it on every screen (on Customers they sat above it, cut off) */}
        {home && <div style={{ position: 'absolute', top: 0, right: 0, height: 52, display: 'flex', alignItems: 'center', gap: 8, zIndex: 2 }}><AccountingBack clear /><HomeButton clear /></div>}
        {children}
      </div>
    </div>
  )
}

/** Back on an Accounting screen: the Accounting step before, or the page before Accounting. */
export function AccountingBack({ clear = false }) {
  const { depth } = useAccountingNav()
  return <BackButton clear={clear} force={depth > 0} />
}
