// @ts-nocheck
'use client'

// Photo banners for the Accounting pages, a different picture on each page.
// Free Unsplash photos (unsplash.com/license), loaded from Unsplash's image CDN at the size the banner needs.

const NAVY = '#132E57'

const PHOTOS = {
  desk:      { id: 'photo-1750337684539-0c58aa348a8b', pos: 'center 55%' }, // cream desk: potted plants, coffee cup, laptop with a spreadsheet
  city:      { id: 'photo-1501324682324-0d8d7c4b9706', pos: 'center 40%' }, // sunlit glass tower (customers)
  mountains: { id: 'photo-1580615527048-c8e3915b1bb7', pos: 'center 55%' }, // mountain at dusk over a lake (vendors)
  skyline:   { id: 'photo-1553567559-dc9e78245b21',    pos: 'center 60%' }, // city lights at blue hour (reports)
}

// Desk photo: solid at the right and top, fading away towards the left and softly at the bottom (user, 2026-12-05).
// Two gradients, kept where both are solid.
const MELT = 'linear-gradient(90deg, transparent 0%, #000 70%), linear-gradient(180deg, #000 84%, transparent 100%)'

export const photoUrl = (scene, w = 1800) => `https://images.unsplash.com/${PHOTOS[scene].id}?auto=format&fit=crop&w=${w}&q=75`

/** Frosted glass panel for figures laid over a photo. */
export const glass = {
  background: 'rgba(255,255,255,0.14)', border: '1px solid rgba(255,255,255,0.28)',
  backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)', borderRadius: 12, color: '#fff',
}

/**
 * A rounded photo banner with its content on the left, over a fade that keeps the text readable.
 * The desk photo has no box: it sits on the page at the right, its edges melting away. The others are a faint watermark on a light banner.
 * Only the photo layer is clipped, so dropdowns inside can open past the banner.
 */
export function Hero({ scene, height = 200, radius = 18, children, style = {} }) {
  const light = scene === 'desk'
  const photo = `url(${photoUrl(scene)}) ${PHOTOS[scene].pos} / cover no-repeat`
  return (
    <div style={{ position: 'relative', minHeight: height, borderRadius: radius, boxShadow: light ? 'none' : '0 4px 16px rgba(19,46,87,0.06)', ...style }}>
      {light ? (
        // No box (user, 2026-12-05): the desk sits straight on the page at the right, its edges fading into it
        // -16/-24 cancel AccountingPage's pt-4/px-6 so the plant pot starts right in the page's top-right corner
        <div aria-hidden style={{ position: 'absolute', top: -16, right: -24, bottom: 0, width: 'min(58%, 640px)', background: photo, WebkitMaskImage: MELT, maskImage: MELT, WebkitMaskComposite: 'source-in', maskComposite: 'intersect' }} />
      ) : (
        // The other pages keep their picture as a faint watermark on a light banner (user, 2026-12-04)
        <div aria-hidden style={{ position: 'absolute', inset: 0, borderRadius: radius, overflow: 'hidden', background: 'linear-gradient(120deg, #FFFFFF 0%, #F2F7F9 100%)', border: '1px solid #E6EAF0' }}>
          <div style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: '62%', background: photo, opacity: 0.17, WebkitMaskImage: 'linear-gradient(90deg, transparent 0%, #000 45%)', maskImage: 'linear-gradient(90deg, transparent 0%, #000 45%)' }} />
        </div>
      )}
      <div style={{ position: 'relative', padding: light ? '16px 4px 8px' : '22px 28px', color: NAVY }}>{children}</div>
    </div>
  )
}
