type Row = [code: string, name: string, l1: string, l2: string, l3: string, type: string, l4?: string | null, l5?: string | null]

// A call centre's chart. Codes follow the structured 9-digit scheme: L1 L2 L3 L4 L5 + 4-digit sequence,
// with the same digits the Add Account form gives (so new accounts continue each sequence).
const PPE = ['Assets', 'Non-Current Assets', 'Property, Plant & Equipment', 'asset'] as const
const CA  = ['Assets', 'Current Assets'] as const
const CL  = ['Liabilities', 'Current Liabilities'] as const
const ADM = ['Expenses', 'Administrative Expenses'] as const

export const DEFAULT_COA: Row[] = [
  ['111130001', 'IT Equipment',                                     ...PPE, 'Cost', 'Computer & IT Equipment'],
  ['111150001', 'Furniture & Fixtures',                             ...PPE, 'Cost', 'Furniture & Fixtures'],
  ['111170001', 'Electrical Equipment',                             ...PPE, 'Cost', 'Electrical Equipment'],
  ['111230001', 'Accumulated Depreciation on IT Equipment',         ...PPE, 'Accumulated Depreciation', 'Computer & IT Equipment'],
  ['111250001', 'Accumulated Depreciation on Furniture & Fixtures', ...PPE, 'Accumulated Depreciation', 'Furniture & Fixtures'],
  ['111270001', 'Accumulated Depreciation on Electrical Equipment', ...PPE, 'Accumulated Depreciation', 'Electrical Equipment'],
  ['117000001', 'Security Deposits',        'Assets', 'Non-Current Assets', 'Other Non-Current Assets', 'asset'],

  ['121000001', 'Cash',                     ...CA, 'Cash and Cash Equivalents', 'asset'],
  ['122000001', 'Bank',                     ...CA, 'Bank Accounts', 'asset'],
  ['123000001', 'Accounts Receivable',      ...CA, 'Accounts Receivable', 'asset'],
  ['124000001', 'Prepaid Rent',             ...CA, 'Prepaid Expenses', 'asset'],
  ['126000001', 'Advances to Employees',    ...CA, 'Other Current Assets', 'asset'],
  ['126000002', 'Advance Income Tax',       ...CA, 'Other Current Assets', 'asset'],
  ['127000001', 'Undeposited Funds',        ...CA, 'Undeposited Funds', 'asset'],
  ['128000001', 'Short-term Investments',   ...CA, 'Short-term Investments', 'asset'],

  ['351000001', 'Accounts Payable',         ...CL, 'Accounts Payable', 'liability'],
  ['352000001', 'Salaries Payable',         ...CL, 'Accrued Liabilities', 'liability'],
  ['352000002', 'Accrued Expenses',         ...CL, 'Accrued Liabilities', 'liability'],
  ['354000001', 'Withholding Tax Payable',  ...CL, 'Tax Liabilities', 'liability'],
  ['354000002', 'Income Tax Payable',       ...CL, 'Tax Liabilities', 'liability'],

  ['231000001', 'Share Capital',                    'Equity', 'Share Capital', 'Paid-up Capital', 'equity'],
  ['232000001', 'Retained Earnings',                'Equity', 'Share Capital', 'Retained Earnings', 'equity'],
  ['232000002', 'Opening Balances Brought Forward', 'Equity', 'Share Capital', 'Retained Earnings', 'equity'],

  // One revenue account per campaign vertical
  ['461000001', 'Final Expense Revenue',    'Revenue', 'Operating Revenue', 'Services Income', 'revenue'],
  ['461000002', 'Medicare Revenue',         'Revenue', 'Operating Revenue', 'Services Income', 'revenue'],
  ['461000003', 'ACA Revenue',              'Revenue', 'Operating Revenue', 'Services Income', 'revenue'],
  ['461000004', 'Auto Insurance Revenue',   'Revenue', 'Operating Revenue', 'Services Income', 'revenue'],
  ['461000005', 'Other Campaigns Revenue',  'Revenue', 'Operating Revenue', 'Services Income', 'revenue'],
  ['461000006', 'Bank Profit & Interest',   'Revenue', 'Other Income', 'Interest Income', 'revenue'],
  ['462000001', 'Exchange Gain',            'Revenue', 'Other Income', 'Exchange Gain/Loss', 'revenue'],
  ['463000001', 'Miscellaneous Income',     'Revenue', 'Other Income', 'Other Income', 'revenue'],

  // Cost of revenue: what each call costs (calls, leads, the agents on them)
  ['571000001', 'VoIP Expense',                         'Expenses', 'Cost of Revenue', 'Direct Costs', 'expense'],
  ['571000002', 'Data Expense',                         'Expenses', 'Cost of Revenue', 'Direct Costs', 'expense'],
  ['571000003', 'Agent Salaries',                       'Expenses', 'Cost of Revenue', 'Direct Costs', 'expense'],
  ['571000004', 'Agent Incentives & Bonuses',           'Expenses', 'Cost of Revenue', 'Direct Costs', 'expense'],
  ['571000005', 'Dialer & CRM Software',                'Expenses', 'Cost of Revenue', 'Direct Costs', 'expense'],
  ['571000006', 'Depreciation on IT Equipment',         'Expenses', 'Operating Expenses', 'Depreciation', 'expense'],
  ['571000007', 'Depreciation on Furniture & Fixtures', 'Expenses', 'Operating Expenses', 'Depreciation', 'expense'],
  ['571000008', 'Depreciation on Electrical Equipment', 'Expenses', 'Operating Expenses', 'Depreciation', 'expense'],
  ['571000009', 'Income Tax Expense',                   'Expenses', 'Taxation', 'Taxation', 'expense'],

  ['591000001', 'Staff Salaries',                ...ADM, 'Salaries and Wages', 'expense'],
  ['592000001', 'Office Rent',                   ...ADM, 'Rent', 'expense'],
  ['593000001', 'Electricity',                   ...ADM, 'Utilities', 'expense'],
  ['593000002', 'Gas',                           ...ADM, 'Utilities', 'expense'],
  ['593000003', 'Water',                         ...ADM, 'Utilities', 'expense'],
  ['593000004', 'Generator Fuel',                ...ADM, 'Utilities', 'expense'],
  ['594000001', 'Internet & Broadband',          ...ADM, 'Communications', 'expense'],
  ['594000002', 'Mobile & Telephone',            ...ADM, 'Communications', 'expense'],
  ['595000001', 'Meals & Entertainment',         ...ADM, 'Other Administrative Expenses', 'expense'],
  ['595000002', 'Travelling & Conveyance',       ...ADM, 'Other Administrative Expenses', 'expense'],
  ['595000003', 'Staff Pick & Drop',             ...ADM, 'Other Administrative Expenses', 'expense'],
  ['595000004', 'Repairs & Maintenance',         ...ADM, 'Other Administrative Expenses', 'expense'],
  ['595000005', 'Office Supplies & Stationery',  ...ADM, 'Other Administrative Expenses', 'expense'],
  ['595000006', 'Software Subscriptions',        ...ADM, 'Other Administrative Expenses', 'expense'],
  ['595000007', 'Professional Fees',             ...ADM, 'Other Administrative Expenses', 'expense'],
  ['595000008', 'Recruitment & Training',        ...ADM, 'Other Administrative Expenses', 'expense'],

  ['582000001', 'Bank Charges',             'Expenses', 'Finance Costs', 'Bank Charges', 'expense'],
  ['582000002', 'Exchange Loss',            'Expenses', 'Finance Costs', 'Exchange Gain/Loss', 'expense'],
]

/** Sub-accounts by parent code; each gets the code parent-1, parent-2… and the parent becomes a heading. */
export const DEFAULT_SUBS: Record<string, string[]> = {
  '121000001': ['Cash in Hand', 'Petty Cash'],
  '122000001': ['JS Bank', 'Meezan Bank'],
  '111130001': ['Laptops', 'Desktop Computers', 'LCD Monitors', 'Headsets', 'Networking Equipment', 'Printers & Scanners'],
  '111150001': ['Tables & Workstations', 'Chairs', 'Cabinets & Storage', 'Partitions & Fittings'],
  '111170001': ['Air Conditioners', 'Generators', 'UPS & Batteries', 'Appliances'],
}

/** Classifications the chart uses beyond the standard list: [level, name, code digit, names of its parents from the top]. */
export const DEFAULT_EXTRA_CLASSES: [level: number, name: string, digit: number, path: string[]][] = [
  [3, 'Undeposited Funds',      7, ['Current Assets']],
  [3, 'Short-term Investments', 8, ['Current Assets']],
  [5, 'Electrical Equipment',   7, ['Property, Plant & Equipment', 'Cost']],
  [5, 'Electrical Equipment',   7, ['Property, Plant & Equipment', 'Accumulated Depreciation']],
]
