import { useEffect, useRef, useState } from 'react'
import { cap, keyNote, keyPick, navigate, newHeroNote, pct, signed, useHeroes } from '../shared.js'
import { review as postReview } from '../api.js'
import { clock, getMatch, getRecentMatches, parseInput } from '../opendota.js'
import Hero from '../components/Hero.jsx'
import Runner, { FactorKey } from '../components/Runner.jsx'
import StepChart from '../components/StepChart.jsx'
import Replay from '../components/Replay.jsx'
import Stage from '../components/Stage.jsx'
import Count from '../components/Count.jsx'
import Loading from '../components/Loading.jsx'
import Builds from '../components/Builds.jsx'
import { useMarker } from '../motion.js'
import { FEATURED } from '../featured.js'
import './review.css'

function MatchForm({ big, initial = '' }) {
  const [text, setText] = useState(initial)
  const [bad, setBad] = useState(false)
  function submit(e) {
    e.preventDefault()
    const q = parseInput(text)
    if (!q) return setBad(true)
    setBad(false)
    navigate(q.kind === 'match' ? `/?match=${q.id}` : `/?player=${q.id}`)
  }
  return (
    <form className={`mform${big ? ' big' : ''}`} onSubmit={submit} role="search">
      <label className={big ? '' : 'sr'} htmlFor={big ? 'm-big' : 'm-top'}>Match ID or profile link</label>
      <div>
        <input id={big ? 'm-big' : 'm-top'} value={text} onChange={(e) => setText(e.target.value)}
          placeholder="Match ID, match link or profile link" aria-invalid={bad} aria-describedby={bad ? 'm-bad' : undefined}
          autoComplete="off" spellCheck="false" />
        <button type="submit">Review draft</button>
      </div>
      {bad && <p id="m-bad" className="bad">Paste a match ID like 9124920727, or a link to a match or profile on OpenDota, Dotabuff or Stratz.</p>}
    </form>
  )
}

/** Real matches played as replays. Bundled results show at once; the live model's numbers replace them when they tell the same story. */
function Featured() {
  const { byId } = useHeroes()
  const [sel, setSel] = useState(0)
  const [fresh, setFresh] = useState({}) // match id -> review from the live model
  const tabs = useMarker()
  const ex = FEATURED[sel]
  useEffect(() => {
    let live = true
    const sameStory = (d) => keyPick(d.steps).order === keyPick(ex.data.steps).order && d.final_win_prob > 0.5 === ex.data.final_win_prob > 0.5
    postReview(ex.body).then((d) => live && sameStory(d) && setFresh((f) => ({ ...f, [ex.id]: d })), () => { /* API down: keep the bundled result */ })
    return () => { live = false }
  }, [ex])
  const { side } = ex.body
  const winner = ex.radiantWin ? 'radiant' : 'dire'
  const href = `/?match=${ex.id}&side=${side}`
  return (
    <section className="featured" aria-label="Draft replays">
      <div className="ftabs" ref={tabs}>
        {FEATURED.map((f, i) => <button key={f.id} aria-pressed={i === sel} onClick={() => setSel(i)}>{f.label}</button>)}
      </div>
      <Replay key={ex.id} data={fresh[ex.id] || ex.data} side={side} heroes={byId} />
      <p className="fnote">{ex.note} <b className={winner === 'radiant' ? 'rad' : 'dir'}>{cap(winner)} won</b> in {clock(ex.duration)}.{' '}
        <a href={href} onClick={(e) => { e.preventDefault(); navigate(href) }}>Open the full review</a></p>
    </section>
  )
}

function Intro() {
  return (
    <div className="intro">
      <section>
        <h1>See which picks won or lost your draft</h1>
        <p className="lede">Paste a ranked All Pick match. The model estimates your team's win chance after every pick, ranks each of your picks against every hero you could have taken, and shows its top alternatives with the counted games behind them.</p>
        <MatchForm big />
        <p className="toplay">No match at hand? <a href="/play" onClick={(e) => { e.preventDefault(); navigate('/play') }}>Try to beat the model</a>: make the last pick in five real drafts, then call who won.</p>
      </section>
      <Featured />
    </div>
  )
}

function PlayerMatches({ account }) {
  const { byId } = useHeroes()
  const [state, setState] = useState({ loading: true })
  useEffect(() => {
    let live = true
    getRecentMatches(account).then((list) => live && setState({ list }), (e) => live && setState({ error: e.message }))
    return () => { live = false }
  }, [account])
  if (state.loading) return <Loading>Loading recent matches for player {account}…</Loading>
  if (state.error) return <div className="pad"><p className="msg err">{state.error}</p></div>
  return (
    <section className="pad">
      <h1 className="h1">Recent matches, player {account}</h1>
      <p className="mut sub">Pick a match to review it from that player's side. Only ranked matches can be reviewed.</p>
      <table className="picks recent">
        <thead><tr><th>Hero</th><th>Result</th><th>Mode</th><th className="n">Length</th><th className="n">Played</th><th /></tr></thead>
        <tbody>
          {state.list.map((m) => {
            const side = m.radiant ? 'radiant' : 'dire'
            const href = `/?match=${m.id}&side=${side}&me=${account}`
            const ok = m.ranked && m.mode !== 'Turbo'
            return (
              <tr key={m.id}>
                <td><Hero hero={byId[m.hero]} /></td>
                <td className={m.won ? 'rad' : 'dir'}>{m.won ? 'Won' : 'Lost'} as {cap(side)}</td>
                <td>{m.ranked ? m.mode : `${m.mode}, unranked`}</td>
                <td className="n">{clock(m.duration)}</td>
                <td className="n mut">{new Date(m.start * 1000).toLocaleDateString()}</td>
                <td className="n">{ok
                  ? <a href={href} onClick={(e) => { e.preventDefault(); navigate(href) }}>Review</a>
                  : <span className="mut">Not reviewable</span>}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </section>
  )
}

function Alternatives({ step, heroes }) {
  const picked = heroes[step.hero]
  const rows = [
    ...step.alternatives.map((a) => ({ ...a, p: a.win_prob, picked: false })),
    { hero: step.hero, p: step.win_prob_after, picked: true, ...step.why },
  ].sort((a, b) => b.p - a.p)
  const top = rows.slice(0, 3)
  const pickRow = top.find((r) => r.picked) ? null : rows.find((r) => r.picked)
  return (
    <>
      <div className="h3row"><h3>At P{step.order + 1}, the model's top choices</h3><FactorKey /></div>
      {top.map((r, i) => (
        <Runner key={`${step.order}-${r.hero}`} rank={r.picked ? step.rank : i + 1} hero={heroes[r.hero]} winProb={r.p}
          sub={r.picked ? rankText(step) : `${signed(r.gain)} vs ${picked?.name}`} breakdown={r} heroes={heroes}>
          {r.picked && <span className="tag">picked</span>}
        </Runner>
      ))}
      {pickRow && (
        <Runner rank={step.rank} hero={picked} winProb={pickRow.p} sub={rankText(step)} breakdown={pickRow} heroes={heroes}>
          <span className="tag">picked</span>
        </Runner>
      )}
    </>
  )
}

/** "3 of 120", or a plain label when the hero is too new to rank. */
const rankText = (s) => (s.rank ? `${s.rank} of ${s.pool_size}` : 'not ranked')

function Result({ match, side, data, me }) {
  const { byId } = useHeroes()
  const steps = data.steps
  const key = keyPick(steps).order
  const [sel, setSel] = useState(key)
  const [replaying, setReplaying] = useState(false)
  const [buildFocus, setBuildFocus] = useState(null) // { hero }: the pick table's Build links scroll there
  const top = useRef(null)
  const selected = steps[sel]
  const other = side === 'radiant' ? 'dire' : 'radiant'
  const won = match.radiantWin === (side === 'radiant')
  function show(order) {
    setSel(order)
    setReplaying(false)
    top.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }
  const sideLink = (s) => `/?match=${match.id}&side=${s}${me ? `&me=${me}` : ''}`

  return (
    <div className="review">
      <section className="match">
        <div>
          <h1>{cap(side)}'s draft, match {match.id}</h1>
          <p>{match.mode} · <b className={won ? 'rad' : 'dir'}>{cap(side)} {won ? 'won' : 'lost'}</b> in {clock(match.duration)} ·{' '}
            <a href={`https://www.opendota.com/matches/${match.id}`} target="_blank" rel="noreferrer">OpenDota</a></p>
          <div className="seg side">Reviewed side<div>
            {['radiant', 'dire'].map((s) => (
              <button key={s} className={s[0]} aria-pressed={side === s} onClick={() => side !== s && navigate(sideLink(s))}>{cap(s)}</button>
            ))}
          </div>
            <button className="rbtn" onClick={() => setReplaying(!replaying)}>{replaying ? 'Back to the result' : 'Replay draft'}</button>
          </div>
        </div>
        <div className="wc">
          <span className="lab">Estimated win chance, first pick to last</span>
          <span className="from">{pct(data.start_win_prob)}</span>
          <svg width="34" height="14" viewBox="0 0 34 14" aria-label="to"><path d="M0 7h30M24 1l6 6-6 6" fill="none" stroke="#a59a96" strokeWidth="1.5" /></svg>
          <span className={`to ${data.final_win_prob >= data.start_win_prob ? 'rad' : 'dir'}`}><Count value={data.final_win_prob} from={data.start_win_prob} ms={1000} format={(p) => (100 * p).toFixed(1)} /><small>%</small></span>
        </div>
      </section>
      {match.notice && <p className="msg warn pad-x">{match.notice}</p>}
      {newHeroNote(steps.map((s) => s.hero), byId) && <p className="msg warn pad-x">{newHeroNote(steps.map((s) => s.hero), byId)}</p>}

      <div ref={top} className="top-part">
        {replaying ? <Replay data={data} side={side} heroes={byId} /> : <>
          <section className="toprow" aria-label={`Pick ${sel + 1}`}>
            <div className="stagebox">
              <Stage key={sel} cur={selected} side={side} heroes={byId} big note={sel === key && keyNote(data, side)}>
                <li>{selected.rank ? <>Model rank <b>{rankText(selected)}</b></> : 'Too new for the model to rank'}</li>
              </Stage>
            </div>
            <div><Alternatives step={selected} heroes={byId} /></div>
          </section>
          <h3>{cap(side)}'s win chance by pick</h3>
          <StepChart steps={steps} start={data.start_win_prob} biggest={data.biggest_swing} heroes={byId} />
        </>}
      </div>

      <div className="cols">
        <div>
          <h3>Every pick, in draft order</h3>
          <div className="scroll">
            <table className="picks">
              <thead><tr><th>Pick</th><th>Hero</th><th>Team</th><th className="n">Win chance</th><th className="n">Change</th><th className="n">Model rank</th><th><span className="sr">Build</span></th></tr></thead>
              <tbody>
                {steps.map((s) => {
                  const isSel = s.order === sel
                  const w = Math.min(28, Math.round(Math.abs(s.swing) * 10))
                  return (
                    <tr key={s.order} style={{ '--i': s.order }} className={`${isSel ? 'sel' : ''}${s.ours ? ' ours' : ''}`}>
                      <td className="code">{s.ours
                        ? <button onClick={() => show(s.order)} aria-pressed={isSel} aria-label={`Show alternatives at pick ${s.order + 1}`}>P{s.order + 1}</button>
                        : `P${s.order + 1}`}</td>
                      <td><Hero hero={byId[s.hero]}>{s.order === data.biggest_swing && <span className="tag">biggest swing</span>}</Hero></td>
                      <td className={`team ${s.team === 'radiant' ? 'rad' : 'dir'}`}>{cap(s.team)}</td>
                      <td className="n">{pct(s.win_prob_after)}</td>
                      <td className="n"><span className="chg"><span className="bar" aria-hidden="true">
                        <i style={s.swing >= 0 ? { left: '50%', width: w, background: 'var(--rad)', transformOrigin: '0 0' } : { right: '50%', width: w, background: 'var(--dir)', transformOrigin: '100% 0' }} />
                      </span>{signed(s.swing)}</span></td>
                      <td className={`n${s.ours ? '' : ' mut'}`}>{s.ours ? rankText(s) : 'their pick'}</td>
                      <td className="code"><button className="bl" onClick={() => setBuildFocus({ hero: s.hero })} aria-label={`${byId[s.hero]?.name}'s build`}>Build</button></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {match.bans.length > 0 && (
            <div className="bans">Bans
              {match.bans.map((b) => <img key={b} src={byId[b]?.icon} alt={byId[b]?.name} title={byId[b]?.name} width="22" height="22" />)}
              <span>{match.bans.map((b) => byId[b]?.name).join(', ')}</span>
            </div>
          )}
          <p className="mut note">Change is in percentage points of {cap(side)}'s win chance. {cap(other)} picks lower it when they help {cap(other)}. Select one of {cap(side)}'s picks, here or by portrait, to see it at the top with its alternatives.</p>
        </div>
        <div>
          <h3>Teams</h3>
          <section className="halves" aria-label="Teams">
            {['radiant', 'dire'].map((t) => (
              <div key={t} className={`half ${t[0]}`}>
                <h2 className={t === 'radiant' ? 'rad' : 'dir'}>{cap(t)} <span>{t === side ? 'reviewed side' : 'opponent'}</span></h2>
                <div className="slots">
                  {steps.filter((s) => s.team === t).map((s) => (
                    <div key={s.order} className={`slot${s.order === sel ? ' on' : ''}`}>
                      {s.ours
                        ? <button onClick={() => show(s.order)} aria-label={`Show pick ${s.order + 1}, ${byId[s.hero]?.name}`}><img src={byId[s.hero]?.portrait} alt="" /></button>
                        : <img src={byId[s.hero]?.portrait} alt="" />}
                      <div><b>{byId[s.hero]?.name}</b><i>P{s.order + 1}</i></div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </section>
        </div>
      </div>
      <Builds match={match} side={side} heroes={byId} me={me} focus={buildFocus} />
    </div>
  )
}

function MatchReview({ id, side: wantSide, me }) {
  const [state, setState] = useState({ loading: 'Loading the match from OpenDota…' })
  useEffect(() => {
    let live = true
    getMatch(id)
      .then((match) => {
        const side = wantSide === 'dire' ? 'dire' : 'radiant'
        if (live) setState({ loading: 'Scoring every pick…', match, side })
        return postReview({ picks: match.picks, bans: match.bans, side }).then((data) => live && setState({ match, side, data }))
      })
      .catch((e) => live && setState({ error: e.message.includes('fetch') ? 'Could not reach the server. It may be waking up; try again in a minute.' : e.message }))
    return () => { live = false }
  }, [id, wantSide])
  if (state.error) return <div className="pad"><p className="msg err">{state.error}</p></div>
  if (state.loading) return <Loading>{state.loading}</Loading>
  return <Result key={`${id}-${state.side}`} {...state} me={me} />
}

export default function Review({ setSlot, search }) {
  const q = new URLSearchParams(search)
  const match = q.get('match'), player = q.get('player')
  useEffect(() => {
    setSlot(match || player ? <MatchForm key={match || player} initial={match || ''} /> : null)
    return () => setSlot(null)
  }, [setSlot, match, player])
  if (match) return <MatchReview key={`${match}-${q.get('side')}`} id={match} side={q.get('side')} me={q.get('me')} />
  if (player) return <PlayerMatches key={player} account={player} />
  return <Intro />
}
