import { useState } from 'react'
import { cap, pct, signed } from '../shared.js'
import './replay.css'

/** The two strongest counted pairings behind a pick, with their game counts. */
function Evidence({ why, heroes }) {
  const rows = [...why.vs_enemies.map((r) => ['vs', r]), ...why.with_allies.map((r) => ['with', r])]
    .sort((a, b) => Math.abs(b[1].edge) - Math.abs(a[1].edge)).slice(0, 2)
  return rows.map(([rel, r]) => (
    <li key={rel + r.hero}>{rel} {heroes[r.hero]?.name} <b>{signed(r.edge)}</b> <span className="mut">{r.games.toLocaleString()} games</span></li>
  ))
}

/**
 * One pick, large: hero, how far it moved the estimate, and the counted games behind it.
 * `art` is a bundled full-body render; without it the hero's cutout is used. `big` is off for minor picks in a replay.
 * The small portrait stands in until the art has loaded. `children` are extra evidence lines.
 */
export default function Stage({ cur, side, heroes, art, artHero = cur?.hero, big, note, children }) {
  const [loaded, setLoaded] = useState(null) // src that has finished loading
  const src = art || heroes[artHero]?.cutout
  const ready = big && loaded === src
  return (
    <div className={`stage ${cur.team[0]}${big ? ' key' : ''}${ready ? ' ready' : ''}`}>
      <div className="sart">
        <img key={src} className={art ? 'render' : 'render cut'} src={src} alt="" onLoad={() => setLoaded(src)} />
        {!ready && <img key={cur.order} className="port" src={heroes[cur.hero]?.portrait} alt="" />}
      </div>
      <div className="sinfo">
        <p className="who"><span className={cur.team === 'radiant' ? 'rad' : 'dir'}>{cap(cur.team)}</span> pick {cur.order + 1}{note && `, ${note}`}</p>
        <p className="name">{heroes[cur.hero]?.name}</p>
        <div className="nums">
          <p key={cur.order} className={`delta ${cur.swing >= 0 ? 'rad' : 'dir'}`}>{signed(cur.swing)}</p>
          <p className="est"><b>{pct(cur.win_prob_after)}</b>{cap(side)}'s win chance, from {pct(cur.win_prob_before)}</p>
        </div>
        {big && cur.why && <ul className="why"><Evidence why={cur.why} heroes={heroes} />{children}</ul>}
      </div>
    </div>
  )
}
