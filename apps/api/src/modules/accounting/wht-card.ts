import type { SectionRate } from './tax'

/**
 * The withholding sections a new set of books starts with: the firm's own card for Tax Year 2027 (user, 2026-12-24),
 * with FBR's card filling the few non-filer rates it leaves out. They are only a start: every rate, section and word
 * is changed on the Withholding Sections screen, and a new rate gets its own Applies From date.
 * Left out: what others collect from us or at a sale (imports, vehicles, property, electricity, telephone).
 *
 * Rates are company, company not on the Active Taxpayers List, others, others not on it. One number: the same for all.
 */
export const CARD_FROM = '2026-07-01'
type Rates = number | [number, number] | [number | null, number | null, number | null, number | null]
export interface CardRow {
  section: string; name: string; levy: 'income' | 'sales'; authority: string; basis: 'amount' | 'sales_tax' | 'rent'
  floor: number | null; hints: string; note: string | null; rate: Omit<SectionRate, 'from'>
}
type Opt = { hints?: string; note?: string; floor?: number; slabs?: SectionRate['slabs']; basis?: CardRow['basis']; authority?: string; levy?: CardRow['levy'] }

const four = (r: Rates): [number | null, number | null, number | null, number | null] => (typeof r === 'number' ? [r, r, r, r] : r.length === 2 ? [r[0], r[1], r[0], r[1]] : r)
const row = (section: string, name: string, rates: Rates, o: Opt = {}): CardRow => {
  const [company, companyNon, other, otherNon] = four(rates)
  return {
    section, name, levy: o.levy ?? 'income', authority: o.authority ?? 'FBR', basis: o.basis ?? 'amount', floor: o.floor ?? null,
    hints: o.hints ?? '', note: o.note ?? null, rate: { company, companyNon, other, otherNon, slabs: o.slabs ?? null },
  }
}
const GOODS = { floor: 75000 }, SERVICES = { floor: 30000 }
/** Part of the sales tax on the bill, or a share of the bill where the supplier charged none. */
const st = (authority: string, name: string, rate: number, o: Opt = {}) => row('Sales tax', name, rate, { levy: 'sales', authority, basis: 'sales_tax', ...o })

export const WHT_CARD: CardRow[] = [
  // ── What most payments are ──────────────────────────────────────────────────
  row('153(1)(a)', 'Goods', [5, 10, 5.5, 11], { ...GOODS, hints: 'goods, supplies, stationery, laptop, computer, printer, headset, furniture, equipment, hardware, chair, table, spare parts, tyre, uniform, grocery, kitchen items, air conditioner, UPS, battery, cable' }),
  row('153(1)(b)', 'Specified services', [7, 14], { ...SERVICES, hints: 'transport, freight, courier, delivery charges, manpower, recruitment, hotel, accommodation, security guard, security services, tracking, digital advertising, billboard, facebook ads, google ads, engineering, warehouse, rent a car, car rental, building maintenance, inspection, testing, certification, training, telecom, internet, travel agent, tour, cleaning, janitorial, share registrar', note: 'Transport, freight, courier, manpower, hotels, security, software development, tracking, advertising other than print or electronic media, engineering, warehousing, car rental, building maintenance, inspection, testing, training, telecom, travel.' }),
  row('153(1)(b)', 'IT and IT enabled services', [4, 8], { ...SERVICES, hints: 'software, website, web development, app development, hosting, domain, server, cloud, IT support, IT services, data processing, call centre services, software licence' }),
  row('153(1)(b)', 'Independent professional services', [15, 30], { ...SERVICES, hints: 'audit fee, audit, legal, lawyer, advocate, law firm, chartered accountant, accountancy, tax consultant, consultant, consultancy, doctor, clinic, architect, valuation', note: 'Doctors, lawyers, architects, accountants, software engineers and others working independently.' }),
  row('153(1)(b)', 'Other services', [14, 28], { ...SERVICES, hints: 'service charges, services, catering, event, photography, repair, repairing, servicing' }),
  row('153(1)(c)', 'Contracts', [7.5, 15, 8, 16], { hints: 'contractor, construction, civil work, renovation, fabrication, installation, interior work, woodwork, paint work, electrical work, contract' }),
  row('155', 'Rent of property', [15, 30, null, null], {
    basis: 'rent', hints: 'rent, office rent, lease, building rent, house rent, premises, landlord',
    slabs: { filer: [{ over: 0, rate: 0 }, { over: 300000, rate: 5 }, { over: 600000, rate: 10 }, { over: 2000000, rate: 25 }], non: [{ over: 0, rate: 0 }, { over: 300000, rate: 10 }, { over: 600000, rate: 20 }, { over: 2000000, rate: 50 }] },
    note: 'A company pays a flat rate. For others the tax is on the whole tax year of rent, less what was already withheld.',
  }),
  // ── Goods with their own rate ───────────────────────────────────────────────
  row('153(1)(a)', 'Goods, toll manufacturing', [9, 18, 11, 22], { ...GOODS, hints: 'toll manufacturing' }),
  row('153(1)(a)', 'Goods, rice, cotton seed and edible oil', [1.5, 3], { ...GOODS, hints: 'rice, cotton seed, edible oil, cooking oil' }),
  row('153(1)(a)', 'Goods, distributors of pharmaceutical products', [1, 2], { ...GOODS, hints: 'pharma distributor, pharmaceutical, medicines' }),
  row('153(1)(a)', 'Goods, distributors of cigarettes', [2.5, null, 2.5, null], { ...GOODS, hints: 'cigarette, tobacco', note: 'The card gives no rate for a distributor who is not on the Active Taxpayers List.' }),
  row('153(1)(a)', 'Goods, gold and silver', [1, 2], { ...GOODS, hints: 'gold, silver, bullion' }),
  row('153(1)(a)', 'Goods, dealers of FMCG, fertilizer, electronics, sugar, cement and steel', [0.25, 0.5], { ...GOODS, hints: 'FMCG, fertilizer, sugar, cement, steel', note: 'Distributors, dealers, wholesalers and retailers on both the income tax and the sales tax active lists. Not mobile phones.' }),
  // ── Services with their own rate ────────────────────────────────────────────
  row('153(1)(b)', 'Advertising in print and electronic media', [1.5, 3], { ...SERVICES, hints: 'newspaper, television, TV channel, TV advertisement, radio, print media, electronic media, magazine' }),
  row('153(1)(b)', 'Terminal and port services', [12, 24], { ...SERVICES, hints: 'terminal, port charges, wharfage' }),
  row('153(1)(b)', 'NLC services', [3, 6], { ...SERVICES, hints: 'NLC, National Logistics' }),
  row('153(1)(b)', 'Oil tanker contractors', [2, 4], { ...SERVICES, hints: 'oil tanker' }),
  row('153(1)(c)', 'Contracts, sportspersons', [15, 30], { hints: 'sportsperson, player fee' }),
  row('153(2)', 'Services to exporters', [1.25, 2.5], { hints: 'stitching, dyeing, printing of fabric, embroidery, washing, sizing, weaving', note: "FBR's own card says 1 and 2." }),
  row('153(2A)', 'E-commerce, paid digitally', [1, 2], { hints: 'online marketplace, daraz' }),
  row('153(2A)', 'E-commerce, cash on delivery by courier', [2, 4], { hints: 'cash on delivery, COD' }),
  row('154', 'Payment to an indirect exporter', 1.25, { hints: 'indirect exporter, inland back to back' }),
  row('154B', 'Social media income', [5, 10], { hints: 'influencer, youtuber, content creator, social media promotion' }),
  row('233', 'Commission, advertising agents', [10, 20], { hints: 'advertising agent, ad agency commission' }),
  row('233', 'Commission, life insurance agents under 500,000 a year', [8, 16], { hints: 'insurance agent' }),
  row('233', 'Commission and brokerage', [12, 24], { hints: 'commission, brokerage, broker, agent commission, referral fee' }),
  row('156A', 'Petroleum pump commission', [12, 24], { hints: 'petroleum commission, filling station commission' }),
  row('149(3)', 'Directorship and meeting fees', 20, { hints: 'director fee, directors fee, meeting fee, board meeting' }),
  // ── Prizes and winnings ─────────────────────────────────────────────────────
  row('156', 'Prize bonds and crossword puzzles', [15, 30], { hints: 'prize bond, crossword' }),
  row('156', 'Raffle, lottery, quiz and sales promotion prizes', [20, 40], { hints: 'raffle, lottery, quiz prize, lucky draw' }),
  // ── Dividends, profit on debt and shares ────────────────────────────────────
  row('150', 'Dividend', [15, 30], { hints: 'dividend' }),
  row('150', 'Dividend, independent power producers', [7.5, 15], { hints: 'power producer dividend, IPP' }),
  row('150', 'Dividend, mutual fund with income from debt securities', [29, 58, 25, 50], { hints: 'debt fund dividend, money market fund' }),
  row('150', 'Dividend, mutual fund with income from shares', [15, 30], { hints: 'equity fund dividend' }),
  row('150', 'Dividend, REIT from a special purpose vehicle', 0),
  row('150', 'Dividend, others from a special purpose vehicle', [35, 70]),
  row('150', 'Dividend, from a company with no tax payable', [25, 50]),
  row('151', 'Profit on debt, banks and financial institutions', [20, 40], { hints: 'bank profit, deposit profit' }),
  row('151', 'Profit on debt, Government securities', [20, 40], { hints: 'treasury bill, PIB, T-bill' }),
  row('151', 'Profit on debt, other', [15, 30], { hints: 'interest, markup, profit on loan, loan profit' }),
  row('151(1A)', 'Sukuk, return up to 1 million', [25, 50, 10, 20], { hints: 'sukuk' }),
  row('151(1A)', 'Sukuk, return above 1 million', [25, 50, 12.5, 25]),
  row('151A', 'Gain on debt securities', [20, 40]),
  row('151B', 'Life insurance paid out within 1 year', [15, 30]),
  row('151B', 'Life insurance paid out in 1 to 4 years', [10, 20]),
  row('37', 'Shares of a private company', 10, { hints: 'purchase of shares, share transfer', note: 'On the fair market value.' }),
  // ── Non-residents ───────────────────────────────────────────────────────────
  row('152(1)', 'Non-resident, royalty, technical fee or offshore digital service', 15, { hints: 'royalty, technical services fee, offshore digital' }),
  row('152(1)', 'Non-resident, other fee', 10),
  row('152(1A)', 'Non-resident, construction or advertisement contract', 7),
  row('152(1AA)', 'Non-resident, insurance premium', 5, { hints: 'reinsurance, foreign insurance premium' }),
  row('152(1AAA)', 'Non-resident, media advertisement', 10),
  row('152(1BA)', 'Non-resident, foreign produced commercial', 20),
  row('152(1D)', 'Non-resident, SCRA', 10),
  row('152(1DA)', 'Non-resident, foreign currency value account', 10),
  row('152(2)', 'Non-resident, any other payment', 20, { hints: 'non resident' }),
  row('152(2A)', 'Branch of a non-resident, goods', [5, 10, 5.5, 11]),
  row('152(2A)', 'Branch of a non-resident, specified services', [8, 16]),
  row('152(2A)', 'Branch of a non-resident, IT services', [4, 8]),
  row('152(2A)', 'Branch of a non-resident, other services', [15, 30]),
  row('152(2A)', 'Branch of a non-resident, contracts', [8, 16]),
  row('152(2A)', 'Branch of a non-resident, sportspersons', [15, 30]),
  // ── Sales tax withheld: a share of the sales tax on the bill ────────────────
  st('FBR', 'Federal, active supplier', 20, { note: 'Not for goods an active taxpayer supplies to another registered person, except the items named in the Eleventh Schedule; nor electricity, gas, petroleum, telecom, Third Schedule goods, or importers who paid value addition tax.' }),
  st('FBR', 'Federal, active wholesaler, dealer or distributor', 10),
  st('FBR', 'Federal, supplier not active, Government buyer', 100),
  st('FBR', 'Federal, supplier not active', 5, { basis: 'amount', note: 'On the gross value of the supply.' }),
  st('FBR', 'Federal, advertisement services', 100, { hints: 'advertisement, advertising' }),
  st('FBR', 'Federal, cane molasses from a supplier not active', 100, { hints: 'molasses' }),
  st('FBR', 'Federal, scrap, coal, waste paper, plastic waste, gypsum and crush', 80, { hints: 'scrap, battery scrap, lead, coal, waste paper, plastic waste, gypsum, limestone, crush stone, silica' }),
  st('FBR', 'Federal, online marketplace', 2, { basis: 'amount', note: 'On the gross value.' }),
  st('PRA', 'Punjab, active company', 20),
  st('PRA', 'Punjab, not active, unregistered or advertisement', 100),
  st('PRA', 'Punjab, not active, payer is a telecom, bank or insurance company', 80),
  st('SRB', 'Sindh, active company', 20),
  st('SRB', 'Sindh, Government payer', 80),
  st('SRB', 'Sindh, unregistered, advertisement, renting, auctioneer or intercity transport', 100),
  st('KPRA', 'Khyber Pakhtunkhwa, general', 50),
  st('KPRA', 'Khyber Pakhtunkhwa, unregistered, not active, advertisement or reduced rate', 100),
  st('BRA', 'Balochistan, general', 20),
  st('BRA', 'Balochistan, unregistered, not active, advertisement or renting', 100),
]
