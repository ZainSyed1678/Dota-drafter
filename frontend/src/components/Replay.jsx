import { useEffect, useRef, useState } from 'react'
import { cap, keyNote, keyPick, pct } from '../shared.js'
import Stage from './Stage.jsx'
import StepChart from './StepChart.jsx'
import './replay.css'

const FIRST = 700, PICK = 900, HOLD = 3000 // ms: before pick 1, between picks, on the key pick
const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Plays a reviewed draft pick by pick, holding on the reviewed side's pick that moved the estimate most.
 * `at` is how many picks are on the board. Starts once it is on screen; with reduced motion it starts finished.
 * `art` is optional bundled art for the key hero.
 */
export default function Replay({ data, side, heroes, art }) {
  const steps = data.steps, n = steps.length, key = keyPick(steps)
  const [at, setAt] = useState(() => (still() ? n : 0))
  const [playing, setPlaying] = useState(false)
  const root = useRef(null)

  useEffect(() => {
    if (still()) return
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return
      setPlaying(true)
      io.disconnect()
    }, { threshold: 0.75 })
    io.observe(root.current)
    return () => io.disconnect()
  }, [])
  useEffect(() => {
    if (!playing) return
    const t = setTimeout(() => (at < n ? setAt(at + 1) : setPlaying(false)), at === 0 ? FIRST : at === key.order + 1 ? HOLD : PICK)
    return () => clearTimeout(t)
  }, [playing, at, n, key.order])

  const done = at === n && !playing
  const cur = done ? key : steps[at - 1] // the finished replay rests on the key pick
  const isKey = cur === key
  const best = key.alternatives?.[0]
  const go = (to) => { setPlaying(false); setAt(Math.max(0, Math.min(n, to))) }
  function toggle() {
    if (done) setAt(0)
    setPlaying(!playing)
  }

  return (
    <div className="replay" ref={root}>
      <div className="rteams">
        {['radiant', 'dire'].map((t) => (
          <div key={t} className={t[0]}>
            <h3 className={t === 'radiant' ? 'rad' : 'dir'}>{cap(t)}{t === side && <span className="mut"> reviewed side</span>}</h3>
            <div className="rslots">
              {steps.filter((s) => s.team === t).map((s) => (
                <div key={s.order} className={`${s.order < at ? 'in' : ''}${cur === s ? ' now' : ''}`}>
                  {s.order < at && <img src={heroes[s.hero]?.portrait} alt={heroes[s.hero]?.name} title={heroes[s.hero]?.name} />}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* Always mounted once the first pick lands, so the key hero's art loads ahead of its moment */}
      {cur ? (
        <Stage cur={cur} side={side} heroes={heroes} art={art} artHero={key.hero} big={isKey} note={isKey && keyNote(data, side)}>
          {best && <li>{cur.rank === 1 ? "Also the model's top choice" : <>Model's top choice: {heroes[best.hero]?.name} <b>{pct(best.win_prob)}</b></>}</li>}
        </Stage>
      ) : (
        <div className="stage"><div /><div className="sinfo">
          <p className="who">Before the first pick</p>
          <p className="name">{pct(data.start_win_prob)}</p>
          <p className="est">{cap(side)}'s win chance</p>
        </div></div>
      )}

      <StepChart steps={steps} start={data.start_win_prob} biggest={key.order} heroes={heroes} shown={at} />

      <div className="rctl">
        <button className="main" onClick={toggle}>{playing ? 'Pause' : done ? 'Replay' : 'Play'}</button>
        <button onClick={() => go(at - 1)} disabled={at === 0}>Back</button>
        <button onClick={() => go(at + 1)} disabled={at === n}>Next</button>
        <span className="mut">{at < n ? `Pick ${at} of ${n}` : `Final estimate for ${cap(side)}: ${pct(data.final_win_prob)}`}</span>
      </div>
    </div>
  )
}
