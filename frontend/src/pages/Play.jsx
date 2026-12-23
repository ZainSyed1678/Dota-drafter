import { useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { ATTRS, attrIcon, cap, findHeroes, matches, navigate, pct, signed, useHeroes } from '../shared.js'
import { ROUNDS, drafts, judge, tally } from '../game.js'
import { clock } from '../opendota.js'
import Hero from '../components/Hero.jsx'
import Loading from '../components/Loading.jsx'
import '../components/replay.css'
import './drafter.css'
import './play.css'

const MEDALS = { 6: 'Ancient', 7: 'Divine', 8: 'Immortal' }
const SAVED = 'play:game' // which five drafts come next, so a return visit gets new ones
const tone = (team) => (team === 'radiant' ? 'rad' : 'dir')

function savedGame() {
  try { return Number(localStorage.getItem(SAVED)) || 0 } catch { return 0 }
}

/** Both teams' heroes. Before the call the open slot is marked, and picks made after it stay hidden. */
function Board({ p, chosen, open }) {
  const { byId } = useHeroes()
  return (
    <div className="rteams pboard">
      {['radiant', 'dire'].map((t) => (
        <div key={t} className={t[0]}>
          <h3 className={tone(t)}>{cap(t)}{t === p.side && <span className="mut"> your team</span>}</h3>
          <div className="rslots">
            {p.picks.map(([id, team], i) => {
              if (team !== t) return null
              const mine = i === p.at
              const hero = open && i >= p.at ? (mine ? byId[chosen] : null) : byId[id]
              return (
                <div key={i} className={mine ? 'now' : undefined}>
                  {hero ? <img key={hero.id} src={hero.portrait} alt={hero.name} title={hero.name} />
                    : <span className="pq">{mine ? 'Your pick' : 'Picks later'}</span>}
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

/** The hero grid. Clicking a hero selects it; the bar at the bottom locks it in. */
function Picker({ p, chosen, onChoose, onLock }) {
  const { list, byId } = useHeroes()
  const [q, setQ] = useState('')
  const lock = useRef(null)
  const pool = useMemo(() => new Set(p.pool.map((r) => r[0])), [p])
  const off = useMemo(() => new Set(list.filter((h) => !pool.has(h.id)).map((h) => h.id)), [list, pool])
  const query = q.toLowerCase().trim()
  const first = findHeroes(list, off, query)[0]
  function submit(e) {
    e.preventDefault()
    if (!first) return
    flushSync(() => { onChoose(first.id); setQ('') }) // the button must be enabled before it can take focus
    lock.current?.focus() // Enter again locks it in
  }
  return (
    <>
      <form className="pfind" onSubmit={submit}>
        <label className="sr" htmlFor="p-find">Find a hero</label>
        <input id="p-find" value={q} onChange={(e) => setQ(e.target.value.slice(0, 24))} placeholder="Type a hero name, or click one below" autoComplete="off" spellCheck="false" />
      </form>
      <div className="pgrid">
        {ATTRS.map(([k, label, icon]) => (
          <section key={k} className="attr" aria-label={label}>
            <h3><img src={attrIcon(icon)} alt="" width="18" height="18" />{label}</h3>
            <div className="cells">
              {list.filter((h) => h.attribute === k).sort((a, b) => a.name.localeCompare(b.name)).map((h) => {
                const gone = off.has(h.id)
                const cls = ['cell', gone && 'bans', chosen === h.id && 'chosen', query && (gone || !matches(h.name, query)) && 'dim', first?.id === h.id && 'first']
                return (
                  <button key={h.id} className={cls.filter(Boolean).join(' ')} disabled={gone} aria-pressed={chosen === h.id} title={h.name}
                    aria-label={gone ? `${h.name}, not available` : h.name} onClick={() => onChoose(h.id)}>
                    <img src={h.portrait} alt="" loading="lazy" />
                  </button>
                )
              })}
            </div>
          </section>
        ))}
      </div>
      <div className="plock">
        <span>{chosen ? <Hero hero={byId[chosen]} /> : <span className="mut">No hero selected</span>}</span>
        <button ref={lock} className="pmain" disabled={!chosen} onClick={onLock}>Lock in</button>
      </div>
    </>
  )
}

/** One line of the comparison: whose pick, its win chance and rank, and the counted pairings behind it. */
function PickRow({ label, e, of }) {
  const { byId } = useHeroes()
  return (
    <tr>
      <th scope="row">{label}</th>
      <td><Hero hero={byId[e.hero]} />
        <span className="ppairs">{e.pairs.map(([rel, h, edge], i) => <span key={h}>{i > 0 && ' · '}{rel ? 'with' : 'vs'} {byId[h]?.name} <b>{signed(edge)}</b></span>)}</span></td>
      <td className="n"><b>{pct(e.win)}</b><span className="mut">#{e.rank} of {of}</span></td>
    </tr>
  )
}

function Reveal({ p, r, last, onNext }) {
  const same = r.mine.hero === r.real.hero
  const verdict = same ? 'You made the same pick as the player.'
    : `By the model's estimate, your pick was ${Math.abs(r.gain).toFixed(1)} points ${r.gain >= 0 ? 'better' : 'worse'} than the player's.`
  return (
    <>
      <div className="pcalls">
        <p className={r.callRight ? 'ok' : 'no'}><span>You said {cap(r.call)}</span><b>{r.callRight ? 'Right' : 'Wrong'}</b></p>
        <p className={r.modelRight ? 'ok' : 'no'}><span>The model said {cap(r.modelCall)}, {pct(r.modelChance)}</span><b>{r.modelRight ? 'Right' : 'Wrong'}</b></p>
      </div>
      <h3 className="psub">The last pick</h3>
      <p className="ptext">{verdict}</p>
      <table className="ptable">
        <thead><tr><th>Who</th><th>Hero</th><th className="n">{cap(p.side)}'s win chance</th></tr></thead>
        <tbody>
          <PickRow label="You" e={r.mine} of={r.of} />
          {!same && <PickRow label="The player" e={r.real} of={r.of} />}
          {r.mine.rank !== 1 && r.real.rank !== 1 && <PickRow label="The model" e={r.best} of={r.of} />}
        </tbody>
      </table>
      <button className="pmain" onClick={onNext}>{last ? 'See the result' : 'Next draft'}</button>
    </>
  )
}

function Link({ to, children }) {
  return <a href={to} onClick={(e) => { e.preventDefault(); navigate(to) }}>{children}</a>
}

function Final({ set, results, onAgain }) {
  const { byId } = useHeroes()
  const t = tally(results)
  return (
    <div className="pfinal">
      <h1 tabIndex={-1}>{t.you > t.model ? 'You beat the model' : t.you === t.model ? 'You tied with the model' : 'The model beat you'}</h1>
      <div className="pscore">
        <p><b>{t.you}</b>You</p><p><b>{t.model}</b>The model</p>
      </div>
      <p className="ptext">Winners called right, out of {ROUNDS}. Five games is mostly luck: a draft moves the odds by a few points, so even a perfect model would miss often.</p>
      <p className="ptext">Your picks were rated above the player's in <b>{t.better} of {ROUNDS}</b> drafts, <b>{signed(t.gain)} points</b> on average.</p>
      <table className="ptable">
        <thead><tr><th>Match</th><th>Your pick</th><th>Winner</th><th>You</th><th>Model</th></tr></thead>
        <tbody>
          {results.map((r, i) => (
            <tr key={set[i].id}>
              <td><Link to={`/?match=${set[i].id}&side=${set[i].side}`}>{set[i].id}</Link></td>
              <td><Hero hero={byId[r.mine.hero]} /></td>
              <td className={tone(r.winner)}>{cap(r.winner)}</td>
              <td>{r.callRight ? 'Right' : 'Wrong'}</td><td>{r.modelRight ? 'Right' : 'Wrong'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="pmain" onClick={onAgain}>Play five more</button>
    </div>
  )
}

export default function Play() {
  const [data, setData] = useState(null)
  const [error, setError] = useState(false)
  const [game, setGame] = useState(savedGame)
  const [results, setResults] = useState([])
  const [step, setStep] = useState('pick') // pick, call, reveal; then the next draft, or 'final'
  const [chosen, setChosen] = useState(null)
  const root = useRef(null)

  useEffect(() => { import('../puzzles.json').then((m) => setData(m.default), () => setError(true)) }, [])

  // each step starts at the top, with focus on its heading
  const at = `${game}/${results.length}/${step}`
  const seen = useRef(at)
  useEffect(() => {
    if (seen.current === at) return
    seen.current = at
    window.scrollTo({ top: 0, behavior: 'instant' })
    root.current?.querySelector('h1')?.focus({ preventScroll: true })
  }, [at])

  if (error) return <div className="beat"><p className="msg err">Could not load the drafts. Reload the page to try again.</p></div>
  if (!data) return <Loading>Loading the drafts…</Loading>

  const set = drafts(data.puzzles, game)
  if (step === 'final') {
    return (
      <div className="beat" ref={root}>
        <Final set={set} results={results} onAgain={() => { setGame(game + 1); setResults([]); setChosen(null); setStep('pick') }} />
      </div>
    )
  }

  const round = step === 'reveal' ? results.length - 1 : results.length
  const p = set[round], r = results[round]
  const t = tally(results)
  function call(team) {
    const next = [...results, judge(p, chosen, team)]
    setResults(next)
    setStep('reveal')
    if (next.length === set.length) try { localStorage.setItem(SAVED, String(game + 1)) } catch { /* storage blocked: the same five come first next time */ }
  }
  function next() {
    if (results.length === set.length) return setStep('final')
    setChosen(null)
    setStep('pick')
  }

  return (
    <div className="beat" ref={root}>
      <p className="pround"><b>Draft {round + 1} of {set.length}</b>
        <span>{MEDALS[Math.floor(p.rank / 10)] || 'Ranked'} match</span>
        <span>You {t.you}, model {t.model}</span></p>
      {step === 'pick' && <>
        <h1 tabIndex={-1}>Make <span className={tone(p.side)}>{cap(p.side)}</span>'s last pick</h1>
        <p className="ptext">{round === 0 && 'A real ranked match the model never trained on. Pick the hero you would take, then call who won. Beat the model by calling more winners than it does.'}
          {round > 0 && `${p.at} heroes picked, one choice left for your team.`}</p>
      </>}
      {step === 'call' && <>
        <h1 tabIndex={-1}>Who won?</h1>
        <p className="ptext"><PlayerPick p={p} chosen={chosen} /> This is the full draft they played.</p>
      </>}
      {step === 'reveal' && <h1 tabIndex={-1}><span className={tone(r.winner)}>{cap(r.winner)}</span> won in {clock(p.duration)}</h1>}
      <Board p={p} chosen={chosen} open={step === 'pick'} />
      {step === 'pick' && <Picker key={p.id} p={p} chosen={chosen} onChoose={setChosen} onLock={() => setStep('call')} />}
      {step === 'call' && (
        <div className="pteams">
          <button className="r" onClick={() => call('radiant')}>Radiant won</button>
          <button className="d" onClick={() => call('dire')}>Dire won</button>
        </div>
      )}
      {step === 'reveal' && <Reveal p={p} r={r} last={results.length === set.length} onNext={next} />}
    </div>
  )
}

function PlayerPick({ p, chosen }) {
  const { byId } = useHeroes()
  const real = p.picks[p.at][0]
  if (real === chosen) return <>The player picked <b>{byId[real]?.name}</b> too.</>
  return <>You took {byId[chosen]?.name}. The player picked <b>{byId[real]?.name}</b>.</>
}
