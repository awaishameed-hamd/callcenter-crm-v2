// Heading colour of the sale boxes (New Sale, Approvals, the Sales Report popups), one for the whole company, picked in
// Sale Form (user, 2026-12-19). It lives in two CSS variables on the page, so a new pick repaints every open box at once.

export const SALE_HEAD_DEFAULT = '#CDC3F8'

/** Navy or white text, whichever reads better on the colour; `pale` is how light it must be before navy is used. */
export const inkOn = (hex: string, pale = 0.24) => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > pale ? '#132E57' : '#FFFFFF'
}

export function paintSaleHead(hex?: string | null) {
  const color = hex || SALE_HEAD_DEFAULT
  document.documentElement.style.setProperty('--sale-head', color)
  document.documentElement.style.setProperty('--sale-head-ink', inkOn(color))
}
