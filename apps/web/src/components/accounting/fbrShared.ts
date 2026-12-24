/** FBR's own words for its digital invoicing (DI API v1.12). */
const opts = (l: string[]) => l.map(v => ({ value: v, label: v }))
export const PROVINCES = [
  ['PUNJAB', 'Punjab'], ['SINDH', 'Sindh'], ['KHYBER PAKHTUNKHWA', 'Khyber Pakhtunkhwa'], ['BALOCHISTAN', 'Balochistan'], ['CAPITAL TERRITORY', 'Islamabad Capital Territory'],
  ['AZAD JAMMU AND KASHMIR', 'Azad Jammu and Kashmir'], ['GILGIT BALTISTAN', 'Gilgit Baltistan'],
].map(([value, label]) => ({ value, label }))
export const SALE_TYPES = opts([
  'Services', 'Services (FED in ST Mode)', 'Telecommunication services', 'Goods at standard rate (default)', 'Goods at Reduced Rate', 'Goods at zero-rate', 'Exempt goods', '3rd Schedule Goods', 'Goods (FED in ST Mode)',
  'Goods as per SRO.297(|)/2023', 'Non-Adjustable Supplies', 'Processing/Conversion of Goods', 'Toll Manufacturing', 'Mobile Phones', 'Petroleum Products', 'Electricity Supply to Retailers', 'Gas to CNG stations', 'CNG Sales',
  'Electric Vehicle', 'Cement /Concrete Block', 'Potassium Chlorate', 'Cotton Ginners', 'Steel melting and re-rolling', 'Ship breaking',
])

/** "153(1)(a) Goods"; a name that already carries its section is left as it is */
export const sectionName = (section: string | null | undefined, name: string) => (!section || name.includes(section) ? name : `${section} ${name}`)
