import Hero from './Hero.jsx'
import Backdrop from './Backdrop.jsx'
import Count from './Count.jsx'
import { pct, signed } from '../shared.js'
import { arrive } from '../motion.js'

const FACTORS = [['matchups', 'var(--acc)'], ['synergy', 'var(--f2)'], ['hero', 'var(--f3)'], ['draft', 'var(--f4)']]

export function FactorKey() {
  return (
    <div className="keys" aria-hidden="true">
      <span className="k1">Matchups</span><span className="k2">Synergy</span>
      <span className="k3">Hero strength</span><span className="k4">Whole-draft model</span>
    </div>
  )
}

/** Four-part bar: how a pick's edge splits across the combiner's parts. */
function FactorBar({ factors }) {
  const sign = Object.values(factors).reduce((a, b) => a + b, 0) >= 0 ? 1 : -1
  const parts = FACTORS.map(([k, c]) => [k, c, Math.max(0, sign * (factors[k] || 0))])
  const total = parts.reduce((a, p) => a + p[2], 0)
  if (total <= 0) return <span className="fac" />
  const label = parts.map(([k, , v]) => `${k} ${Math.round((100 * v) / total)}%`).join(', ')
  return (
    <span className="fac" role="img" aria-label={`Where the edge comes from: ${label}`}>
      {parts.map(([k, c, v]) => v > 0 && <i key={k} style={{ flex: v, background: c }} />)}
    </span>
  )
}

/** The counted pairings behind a pick: up to three, strongest first. */
function Form({ breakdown, heroes, games }) {
  const rows = [
    ...breakdown.vs_enemies.map((r) => ({ ...r, rel: 'vs' })),
    ...breakdown.with_allies.map((r) => ({ ...r, rel: 'with' })),
  ].sort((a, b) => Math.abs(b.edge) - Math.abs(a.edge)).slice(0, 3)
  if (!rows.length && !games) return null
  return (
    <span className="form">
      {rows.map((r, i) => (
        <span key={i}>{i > 0 && ' · '}{r.rel} {heroes[r.hero]?.name} <em>{signed(r.edge)}</em></span>
      ))}
      {games > 0 && <span>{rows.length > 0 && ' · '}{games.toLocaleString()} games</span>}
    </span>
  )
}

/**
 * One ranked candidate: win chance, its edge over a reference, factor bar, evidence, summary.
 * `sub` is the small line under the win chance; `children` go after the name; `extra` goes last, full width.
 * `big` shows it large, with the hero's art.
 */
export default function Runner({ rank, hero, winProb, sub, breakdown, heroes, games, confidence, big, extra, children }) {
  return (
    <div className={`run${rank === 1 ? ' first' : ''}${big ? ' big' : ''}`} data-id={hero?.id}>
      {big && <Backdrop hero={hero} team="r" />}
      {big && <img className="art" src={hero?.cutout} alt="" onLoad={arrive} />}
      <span className="no">{rank}</span>
      <Hero hero={hero}>{children}</Hero>
      <span className="wp"><Count value={winProb} format={pct} /><small>{sub}</small></span>
      {breakdown && <FactorBar factors={breakdown.factors} />}
      {breakdown && <Form breakdown={breakdown} heroes={heroes} games={games} />}
      {breakdown && <span className="spot">{breakdown.summary}</span>}
      {confidence && <span className={`conf ${confidence}`}>{confidence[0].toUpperCase() + confidence.slice(1)} confidence</span>}
      {extra}
    </div>
  )
}
