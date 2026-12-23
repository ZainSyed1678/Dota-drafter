import { useEffect, useState } from 'react'
import { cap } from '../shared.js'
import { FEW_GAMES, gameClock, getItems, getTimings, itemIcon, minutes, playerBuild, requestParse, teamVision, timingStat, vision, waitForParse } from '../builds.js'
import Hero from './Hero.jsx'
import './builds.css'

const pc = (r) => `${Math.round(100 * r)}%`
const n = (x) => x.toLocaleString('en')

/** The parsed players: at once if OpenDota already has them, else after asking for a parse and waiting. */
function useParsed(match) {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState(match.parsed ? { players: match.detail } : { waiting: true })
  useEffect(() => {
    if (match.parsed) return
    let live = true
    requestParse(match.id)
    waitForParse(match.id, { live: () => live }).then((players) => live && setState(players ? { players } : { timedOut: true }))
    return () => { live = false }
  }, [match, attempt])
  return [state, () => { setState({ waiting: true }); setAttempt((a) => a + 1) }]
}

/** OpenDota's item list, plus each hero's timing stats once asked for. */
function useStats(heroIds) {
  const [items, setItems] = useState(null)
  const [timings, setTimings] = useState({}) // hero id -> rows, or 'error'
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    getItems().then((v) => live && setItems(v), () => live && setFailed(true))
    return () => { live = false }
  }, [])
  const key = heroIds.join(',')
  useEffect(() => {
    let live = true
    for (const h of key.split(',').filter(Boolean)) {
      getTimings(h).then((rows) => live && setTimings((t) => ({ ...t, [h]: rows })), () => live && setTimings((t) => ({ ...t, [h]: 'error' })))
    }
    return () => { live = false }
  }, [key])
  return { items, timings, failed }
}

function VisionTable({ ours, theirs, side }) {
  const other = side === 'radiant' ? 'dire' : 'radiant'
  const a = teamVision(ours.map((p) => vision(p))), b = teamVision(theirs.map((p) => vision(p)))
  const row = (label, f, k = label) => {
    const x = f(a), y = f(b)
    const best = x === y ? null : x > y ? 'a' : 'b'
    return (
      <tr key={k}><th scope="row">{label}</th>
        <td className={`n${best === 'a' ? ' hi' : ''}`}>{x}</td><td className={`n${best === 'b' ? ' hi' : ''}`}>{y}</td></tr>
    )
  }
  return (
    <table className="vis">
      <thead><tr><th>Vision</th><th className={`n ${side === 'radiant' ? 'rad' : 'dir'}`}>{cap(side)}</th><th className={`n ${other === 'radiant' ? 'rad' : 'dir'}`}>{cap(other)}</th></tr></thead>
      <tbody>
        {row('Observer wards placed', (t) => t.obs)}
        {row('Sentry wards placed', (t) => t.sen)}
        {row('Enemy wards destroyed', (t) => t.dewards)}
        {row('Smokes bought', (t) => t.smokes)}
        {row('Dust bought', (t) => t.dust)}
      </tbody>
      <tbody className="early">
        <tr><th colSpan="3" className="sub">First 10 minutes</th></tr>
        {row('Observer wards placed', (t) => t.early.obs, 'e-obs')}
        {row('Sentry wards placed', (t) => t.early.sen, 'e-sen')}
        {row('Smokes bought', (t) => t.early.smokes, 'e-smk')}
        <tr><th scope="row">First observer ward</th>
          {[a, b].map((t, i) => <td key={i} className="n">{t.firstObs == null ? 'none' : gameClock(t.firstObs)}</td>)}</tr>
      </tbody>
    </table>
  )
}

function StatCells({ stat, loading, failed }) {
  if (loading) return <td colSpan="3" className="mut">Loading OpenDota's counts…</td>
  if (failed) return <td colSpan="3" className="mut">Could not load OpenDota's counts. Reload in a minute.</td>
  if (!stat) return <td colSpan="3" className="mut">OpenDota doesn't count this item</td>
  return (
    <>
      <td>{minutes(stat.usual)}</td>
      <td>{stat.late ? <span className="mut">Bought after 30 min, not counted</span> : stat.few
        ? <span className="mut">Too few games ({n(stat.games)}) <small>{minutes(stat.window)}</small></span>
        : <><b>{pc(stat.rate)}</b> <small>{minutes(stat.window)} · {n(stat.games)} games</small></>}</td>
      <td>{stat.all.games < FEW_GAMES
        ? <span className="mut">Too few games ({n(stat.all.games)})</span>
        : <><b>{pc(stat.all.rate)}</b> <small>{n(stat.all.games)} games</small></>}</td>
    </>
  )
}

function PlayerBuild({ p, hero, isMe, items, rows }) {
  const b = playerBuild(p, items)
  const v = vision(p)
  return (
    <article className={`pb${isMe ? ' me' : ''}`} id={`build-${p.hero_id}`}>
      <header>
        <Hero hero={hero}>{isMe && <span className="tag">you</span>}</Hero>
        <span className="vline">Observers {v.obs} · Sentries {v.sen} · Wards destroyed {v.dewards} · Smokes {v.smokes} · Dust {v.dust}</span>
      </header>
      {b.core.length ? (
        <div className="scroll">
          <table className="picks items">
            <thead><tr><th>Item</th><th className="n">Bought</th><th>Usual time</th><th>Players who bought it then won</th><th>All who bought it by 30 min won</th></tr></thead>
            <tbody>
              {b.core.map((c) => (
                <tr key={c.key}>
                  <td><span className="item"><img src={itemIcon(c.key)} alt="" width="30" height="22" loading="lazy" />{items.byKey[c.key]?.name}</span></td>
                  <td className="n">{gameClock(c.time)}</td>
                  <StatCells stat={Array.isArray(rows) ? timingStat(rows, c.key, c.time) : null} loading={!rows} failed={rows === 'error'} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="mut none">No core items bought.</p>}
      {b.final.length > 0 && (
        <div className="final">Ended with
          {b.final.map((k, i) => <img key={`${k}-${i}`} src={itemIcon(k)} alt={items.byKey[k]?.name} title={items.byKey[k]?.name} width="30" height="22" loading="lazy" />)}
        </div>
      )}
    </article>
  )
}

/** Each player's core items with OpenDota's timing counts, and both teams' wards and Smoke. */
export default function Builds({ match, side, heroes, me, focus }) {
  const [parse, retry] = useParsed(match)
  const [toggle, setToggle] = useState({ open: false, focus: null }) // the other team's builds, opened by hand
  const isOurs = (p) => (p.player_slot < 128) === (side === 'radiant')
  const order = (p) => match.picks.findIndex((x) => x.hero === p.hero_id)
  const players = (parse.players || []).slice().sort((a, b) => order(a) - order(b))
  const ours = players.filter(isOurs), theirs = players.filter((p) => !isOurs(p))
  // A Build link to an opponent opens their team's list, until the button closes it again
  const showOther = toggle.focus === focus ? toggle.open : toggle.open || Boolean(focus && theirs.some((p) => p.hero_id === focus.hero))
  const setShowOther = (open) => setToggle({ open, focus })
  const shown = [...ours, ...(showOther ? theirs : [])].map((p) => p.hero_id)
  const { items, timings, failed } = useStats(parse.players ? shown : [])
  const other = side === 'radiant' ? 'dire' : 'radiant'

  // Jump here from the pick table
  useEffect(() => {
    if (!focus) return
    requestAnimationFrame(() => (document.getElementById(`build-${focus.hero}`) || document.getElementById('builds'))
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }, [focus])

  let body
  if (parse.waiting) {
    body = <p className="msg wait" role="status"><i aria-hidden="true" />OpenDota is parsing this match's replay for purchase times and wards. It can take up to 20 minutes when OpenDota is busy; this section fills in by itself.</p>
  } else if (parse.timedOut) {
    body = <p className="msg">OpenDota has not finished parsing this match yet. <button className="lnk" onClick={retry}>Check again</button></p>
  } else if (failed) {
    body = <p className="msg err">Could not load OpenDota's item list. Try again in a minute.</p>
  } else if (!items) {
    body = <p className="msg">Loading items…</p>
  } else {
    const one = (p) => <PlayerBuild key={p.hero_id} p={p} hero={heroes[p.hero_id]} isMe={me != null && String(p.account_id) === String(me)} items={items} rows={timings[p.hero_id]} />
    body = (
      <>
        <div className="btop">
          <VisionTable ours={ours} theirs={theirs} side={side} />
          <p className="mut note">Win rates count every player of the same hero who bought the item in the same time window, from replays OpenDota has parsed. It counts purchases up to 30 minutes. An early item also means the game was often going well already, so read them as "players who…", not as what won or lost this game. Windows with under 50 games show as too few.</p>
        </div>
        <h4 className={side === 'radiant' ? 'rad' : 'dir'}>{cap(side)}</h4>
        {ours.map(one)}
        <button className="tgl" aria-expanded={showOther} onClick={() => setShowOther(!showOther)}>{showOther ? 'Hide' : 'Show'} {cap(other)} builds</button>
        {showOther && <><h4 className={other === 'radiant' ? 'rad' : 'dir'}>{cap(other)}</h4>{theirs.map(one)}</>}
      </>
    )
  }
  return (
    <section className="builds" id="builds" aria-labelledby="builds-h">
      <div className="h3row"><h3 id="builds-h">Builds and vision</h3><span className="mut">From OpenDota's parse of the replay</span></div>
      {body}
    </section>
  )
}
