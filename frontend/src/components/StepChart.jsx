import { useEffect, useRef, useState } from 'react'
import { signed } from '../shared.js'

/**
 * Win chance after each pick as steps, coloured by the team that picked; biggest swing ringed.
 * Drawn at the container's real width, so text keeps its size. `shown` draws only the first picks,
 * as a replay adds them; without it the whole line is drawn once, left to right.
 */
export default function StepChart({ steps, start, biggest, heroes, shown }) {
  const box = useRef(null)
  const sweep = shown === undefined
  if (sweep) shown = steps.length
  const [W, setW] = useState(580)
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))))
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [])
  const H = W < 500 ? 170 : 210, L = 38, T = 24, B = 48
  const probs = [start, ...steps.map((s) => s.win_prob_after)]
  let lo = Math.min(...probs), hi = Math.max(...probs)
  const pad = Math.max(0.01, (hi - lo) * 0.15)
  lo -= pad; hi += pad
  const step = (W - L) / (steps.length + 1)
  const x = (i) => L + (i + 1) * step // x of pick i
  const y = (p) => T + ((hi - p) / (hi - lo)) * (H - T - B)
  const grid = []
  const gap = [0.02, 0.05, 0.1].find((g) => (hi - lo) / g <= 6) || 0.2 // at most about six lines
  for (let i = Math.ceil(lo / gap); i * gap <= hi; i++) grid.push(i * gap)
  const b = biggest < shown ? steps[biggest] : null
  const colour = (s) => (s.team === 'radiant' ? '#a3bd3f' : '#de5640')
  const label = steps.slice(0, shown).map((s) => `P${s.order + 1} ${heroes[s.hero]?.name ?? ''} ${(100 * s.win_prob_after).toFixed(1)}%`).join(', ')
  return (
    <div className={`chart${sweep ? ' sweep' : ''}`} ref={box}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Win chance after each pick: start ${(100 * start).toFixed(1)}%${label && `, ${label}`}`}>
        {grid.map((g) => (
          <g key={g}>
            <line x1={L} x2={W} y1={y(g)} y2={y(g)} stroke="#2b1f1e" strokeDasharray={Math.abs(g - 0.5) < 1e-6 ? '' : '2 4'} />
            <text x="0" y={y(g) + 4} fill="#a59a96">{Math.round(g * 100)}%</text>
          </g>
        ))}
        <g fill="none" strokeWidth="3">
          <path d={`M${L} ${y(start)}H${x(0)}`} stroke="#a59a96" />
          {steps.slice(0, shown).map((s, i) => (
            <path key={i} className="draw" style={{ '--i': i }} pathLength="1" d={`M${x(i)} ${y(s.win_prob_before)}V${y(s.win_prob_after)}H${i + 1 < steps.length ? x(i + 1) : W}`} stroke={colour(s)} />
          ))}
        </g>
        {b && <g className="mark" style={{ '--i': biggest }}>
          <circle pathLength="1" cx={x(biggest)} cy={(y(b.win_prob_before) + y(b.win_prob_after)) / 2} r="10" fill="none" stroke="#ece6e1" strokeWidth="2" />
          <text x={x(biggest) > W / 2 ? x(biggest) + 10 : x(biggest) - 10} textAnchor={x(biggest) > W / 2 ? 'end' : 'start'} y="13" fill="#ece6e1" fontSize="14" fontWeight="600">
            P{biggest + 1} {heroes[b.hero]?.name} {signed(b.swing)}
          </text>
        </g>}
        <g fill="#a59a96" textAnchor="middle">
          {steps.map((s, i) => (
            <g key={i}>
              {i < shown && <image href={heroes[s.hero]?.icon} x={x(i) - 11} y={H - 41} width="22" height="22" />}
              <text x={x(i)} y={H - 4}>P{i + 1}</text>
            </g>
          ))}
        </g>
      </svg>
    </div>
  )
}
