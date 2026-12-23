import Hero from './Hero.jsx'
import { signed } from '../shared.js'

/** Why the enemy would want this hero: its two best counted pairings, or the model's own summary. */
function Why({ breakdown, heroes }) {
  const rows = [
    ...breakdown.vs_enemies.map((r) => ({ ...r, rel: 'vs your' })),
    ...breakdown.with_allies.map((r) => ({ ...r, rel: 'with their' })),
  ].filter((r) => r.edge > 0).sort((a, b) => b.edge - a.edge).slice(0, 2)
  if (!rows.length) return breakdown.summary
  return rows.map((r, i) => <span key={r.hero}>{i > 0 && ' · '}{r.rel} {heroes[r.hero]?.name} <em>{signed(r.edge)}</em></span>)
}

/** The enemy's five best available picks against your team. `data` is /suggest asked from the enemy's seat. */
export default function BanList({ data, loading, error, full, heroes, onBan }) {
  if (full) return <p className="msg">The enemy team is complete, so there is nothing left to ban.</p>
  const top = (data?.categories?.all || []).filter((s) => s.breakdown).slice(0, 5)
  return (
    <>
      <p className="bannote">Ban these first. Points are win chance gained over the enemy's average available pick.</p>
      {error && <p className="msg err">{error}</p>}
      {!data && loading && <p className="loading">Scoring every hero…</p>}
      <ol className={`banlist${(loading || error) ? ' stale' : ''}`}>
        {top.map((s) => (
          <li key={s.id}>
            <Hero hero={heroes[s.id]} />
            <span className="pairs"><Why breakdown={s.breakdown} heroes={heroes} /></span>
            <span className="gain">{signed(s.breakdown.gain)}</span>
            <button className="ban" disabled={!onBan} onClick={() => onBan(s.id)} aria-label={`Ban ${s.name}`}>Ban</button>
          </li>
        ))}
      </ol>
    </>
  )
}
