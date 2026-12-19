/** Staff IDs: A00001 for agents, D0001, M0001, S0001, I0001 for the rest. A longer number just runs on (A100000). */
export const staffCode = (prefix: string, n: number | string) => `${prefix}${String(n).padStart(prefix === 'A' ? 5 : 4, '0')}`

/** The ID as stored, however many zeros it was typed with: the old A001, a1 and A00001 are one person. Other usernames only go upper case. */
export function cleanCode(id: string) {
  const s = id.trim().toUpperCase(), m = /^([ADMSI])0*(\d+)$/.exec(s)
  return m ? staffCode(m[1], m[2]) : s
}
