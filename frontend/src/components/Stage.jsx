import { useState } from 'react'
import { cap, pct, signed } from '../shared.js'
import { arrive } from '../motion.js'
import Backdrop from './Backdrop.jsx'
import Count from './Count.jsx'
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
 * Every hero is shown the same way, as a cutout. `big` is off for minor picks in a replay. `children` are extra evidence lines.
 */
export default function Stage({ cur, side, heroes, big, note, children }) {
  // the last pick's backdrop stays underneath while the new one wipes over it
  const [layers, setLayers] = useState([{ id: 0, pick: cur }])
  const last = layers.at(-1)
  if (last.pick.order !== cur.order) setLayers([last, { id: last.id + 1, pick: cur }])
  return (
    <div className={`stage ${cur.team[0]}${big ? ' key' : ''}`}>
      {layers.map(({ id, pick }) => <div key={id} className={`wipe ${pick.team[0]}`}><Backdrop hero={heroes[pick.hero]} team={pick.team[0]} /></div>)}
      <div className="sart">
        <img key={cur.order} src={heroes[cur.hero]?.cutout} alt="" onLoad={arrive} />
      </div>
      <div className="sinfo">
        <p className="who"><span className={cur.team === 'radiant' ? 'rad' : 'dir'}>{cap(cur.team)}</span> pick {cur.order + 1}{note && `, ${note}`}</p>
        <p key={cur.order} className="name">{heroes[cur.hero]?.name}</p>
        <div className="nums">
          <p key={`d${cur.order}`} className={`delta ${cur.swing >= 0 ? 'up' : 'down'} ${cur.swing >= 0 ? 'rad' : 'dir'}`}>{signed(cur.swing)}</p>
          <p className="est"><b><Count value={cur.win_prob_after} from={cur.win_prob_before} format={pct} /></b>{cap(side)}'s win chance, from {pct(cur.win_prob_before)}</p>
        </div>
        {big && cur.why && <ul key={`w${cur.order}`} className="why"><Evidence why={cur.why} heroes={heroes} />{children}</ul>}
      </div>
    </div>
  )
}
