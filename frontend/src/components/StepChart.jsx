/** Win chance after each pick as steps, coloured by the team that picked; biggest swing ringed. */
export default function StepChart({ steps, start, biggest, heroes }) {
  const W = 580, H = 132, L = 34, T = 22, B = 24
  const probs = [start, ...steps.map((s) => s.win_prob_after)]
  let lo = Math.min(...probs), hi = Math.max(...probs)
  const pad = Math.max(0.01, (hi - lo) * 0.15)
  lo -= pad; hi += pad
  const step = (W - L) / (steps.length + 1)
  const x = (i) => L + (i + 1) * step // x of pick i
  const y = (p) => T + ((hi - p) / (hi - lo)) * (H - T - B)
  const grid = []
  for (let g = Math.ceil(lo * 50) / 50; g <= hi; g += 0.02) grid.push(g) // a line every 2 points
  const b = steps[biggest]
  const colour = (s) => (s.team === 'radiant' ? '#a3bd3f' : '#de5640')
  const label = steps.map((s) => `P${s.order + 1} ${heroes[s.hero]?.name ?? ''} ${(100 * s.win_prob_after).toFixed(1)}%`).join(', ')
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Win chance after each pick: start ${(100 * start).toFixed(1)}%, ${label}`}>
      {grid.map((g) => (
        <g key={g}>
          <line x1={L} x2={W} y1={y(g)} y2={y(g)} stroke="#223039" strokeDasharray={Math.abs(g - 0.5) < 1e-6 ? '' : '2 4'} />
          <text x="0" y={y(g) + 4} fill="#95a3b0">{Math.round(g * 100)}%</text>
        </g>
      ))}
      <g fill="none" strokeWidth="2.5">
        <path d={`M${L} ${y(start)}H${x(0)}`} stroke="#95a3b0" />
        {steps.map((s, i) => (
          <path key={i} d={`M${x(i)} ${y(s.win_prob_before)}V${y(s.win_prob_after)}H${i + 1 < steps.length ? x(i + 1) : W}`} stroke={colour(s)} />
        ))}
      </g>
      {b && <>
        <circle cx={x(biggest)} cy={(y(b.win_prob_before) + y(b.win_prob_after)) / 2} r="10" fill="none" stroke="#d4a548" strokeWidth="2" />
        <text x={Math.min(x(biggest) + 14, W - 120)} y="12" fill="#d4a548" fontSize="12" fontWeight="600">
          P{biggest + 1} {heroes[b.hero]?.name} {b.swing >= 0 ? '+' : '−'}{Math.abs(b.swing).toFixed(1)}
        </text>
      </>}
      <g fill="#95a3b0" textAnchor="middle">
        {steps.map((s, i) => i % 2 === 0 && <text key={i} x={x(i)} y={H - 6}>P{i + 1}</text>)}
      </g>
    </svg>
  )
}
