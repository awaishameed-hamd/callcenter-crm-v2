// The performance mascot (user, 2026-12-18): one look at the penguin says how the chosen period is going.
// Drawn here in the CRM's own colours, so there is no image to load.

import type { Status } from './PerformanceView'

const NAVY = '#132E57', TEAL = '#1E8496', GOLD = '#F2AC18', INK = '#0B1C36', TEAR = '#5BB8F0'

export const MOOD: Record<Status, string> = {
  EXCELLENT: 'Flying high!', GOOD: 'Right on track', MODERATE: 'Needs a push', POOR: 'Falling behind',
  STARTED: 'Shift is on', OFF: 'Day off', NONE: 'No target yet',
}

const stroke = { fill: 'none', stroke: INK, strokeWidth: 3.4, strokeLinecap: 'round' as const }
const star = (x: number, y: number, r: number, fill: string) => (
  <path key={`${x}`} d={`M${x} ${y - r}Q${x} ${y} ${x + r} ${y}Q${x} ${y} ${x} ${y + r}Q${x} ${y} ${x - r} ${y}Q${x} ${y} ${x} ${y - r}Z`} fill={fill} className="mv-twinkle" />
)

export default function Penguin({ status, size = 150 }: { status: Status; size?: number }) {
  const cheer = status === 'EXCELLENT', happy = cheer || status === 'GOOD', sad = status === 'POOR', asleep = status === 'OFF'
  const wing = cheer ? 142 : happy ? 38 : sad ? 6 : 16   // degrees out from the body
  const eye = (x: number) => (
    <g key={x}>
      <circle cx={x} cy={62} r={sad ? 7 : 6.4} fill={INK} />
      <circle cx={x + 2.2} cy={59.6} r={2.2} fill="#fff" />
      {sad && <circle cx={x - 2} cy={65} r={1.5} fill="#fff" />}
    </g>
  )
  return (
    <svg viewBox="0 0 160 170" width={size} height={size * 170 / 160} role="img" aria-label={MOOD[status]} style={{ display: 'block', overflow: 'visible' }}>
      <style>{`
        @keyframes mvHop { 0%, 100% { transform: translateY(0) } 50% { transform: translateY(-7px) } }
        @keyframes mvSway { 0%, 100% { transform: translateY(0) } 50% { transform: translateY(-2px) } }
        @keyframes mvTear { 0% { transform: translateY(0); opacity: 0 } 20% { opacity: 1 } 80% { opacity: 1 } 100% { transform: translateY(34px); opacity: 0 } }
        @keyframes mvTwinkle { 0%, 100% { opacity: 1 } 50% { opacity: .25 } }
        .mv-hop { animation: mvHop 1s ease-in-out infinite } .mv-sway { animation: mvSway 3s ease-in-out infinite }
        .mv-tear { animation: mvTear 1.6s ease-in infinite } .mv-twinkle { animation: mvTwinkle 1.4s ease-in-out infinite }
        @media (prefers-reduced-motion: reduce) { .mv-hop, .mv-sway, .mv-tear, .mv-twinkle { animation: none } }
      `}</style>

      <ellipse cx={80} cy={161} rx={44} ry={5} fill="#132E57" opacity={0.1} />
      {cheer && [star(16, 34, 9, GOLD), star(146, 28, 10, GOLD), star(30, 10, 6, TEAL), star(132, 4, 6, TEAL)]}
      {asleep && <g fill={TEAL} fontFamily="'Outfit', sans-serif" fontWeight={700} className="mv-twinkle"><text x={124} y={36} fontSize={16}>Z</text><text x={138} y={20} fontSize={12}>z</text></g>}
      {status === 'NONE' && <text x={126} y={36} fontSize={30} fontWeight={700} fontFamily="'Outfit', sans-serif" fill={TEAL}>?</text>}

      <g className={cheer ? 'mv-hop' : 'mv-sway'}>
        <ellipse cx={62} cy={155} rx={15} ry={6.5} fill={GOLD} />
        <ellipse cx={98} cy={155} rx={15} ry={6.5} fill={GOLD} />
        {[1, -1].map(side => (
          <g key={side} transform={`${side < 0 ? 'translate(160 0) scale(-1 1) ' : ''}rotate(${wing} 36 88)`}><ellipse cx={36} cy={109} rx={10} ry={27} fill="#0E2344" /></g>
        ))}
        <path d="M80 20C112 20 128 46 130 84C132 128 114 154 80 154C46 154 28 128 30 84C32 46 48 20 80 20Z" fill={NAVY} />
        {/* Face and belly */}
        <path d="M80 50C88 38 114 40 114 64C114 80 102 88 102 90C112 98 116 112 112 126C107 142 95 148 80 148C65 148 53 142 48 126C44 112 48 98 58 90C58 88 46 80 46 64C46 40 72 38 80 50Z" fill="#fff" />
        {/* Scarf */}
        <path d="M34 88C56 100 104 100 126 88L128 99C104 112 56 112 32 99Z" fill={TEAL} />
        <path d="M100 104L114 101L117 128L104 129Z" fill="#17707F" />

        {happy && <><circle cx={54} cy={74} r={6} fill="#F9B4B4" opacity={0.75} /><circle cx={106} cy={74} r={6} fill="#F9B4B4" opacity={0.75} /></>}
        {happy ? <><path d="M58 64Q65 54 72 64" {...stroke} /><path d="M88 64Q95 54 102 64" {...stroke} /></>
          : asleep ? <><path d="M58 61Q65 68 72 61" {...stroke} /><path d="M88 61Q95 68 102 61" {...stroke} /></>
          : <>{eye(65)}{eye(95)}</>}
        {sad && <><path d="M56 53L70 47" {...stroke} /><path d="M104 53L90 47" {...stroke} /></>}
        {status === 'MODERATE' && <><path d="M57 50L71 50" {...stroke} /><path d="M89 47L103 51" {...stroke} /><path d="M118 40C123 48 124 54 118 55C112 54 113 48 118 40Z" fill={TEAR} /></>}

        {/* Beak: wide open when cheering, turned down when crying */}
        {cheer ? <><path d="M68 70Q80 66 92 70Q90 88 80 89Q70 88 68 70Z" fill="#B91C1C" /><path d="M67 71Q80 62 93 71Q80 77 67 71Z" fill={GOLD} /><path d="M73 84Q80 79 87 84Q84 89 80 89Q76 89 73 84Z" fill="#F98080" /></>
          : sad ? <path d="M69 81Q80 64 91 81Q80 76 69 81Z" fill={GOLD} />
          : <path d="M70 71Q80 66 90 71Q84 82 80 82Q76 82 70 71Z" fill={GOLD} />}
        {sad && [57, 103].map((x, i) => <path key={x} className="mv-tear" style={{ animationDelay: `${i * 0.7}s` }} d={`M${x} 68C${x + 5} 76 ${x + 5} 82 ${x} 82C${x - 5} 82 ${x - 5} 76 ${x} 68Z`} fill={TEAR} />)}
      </g>
    </svg>
  )
}
