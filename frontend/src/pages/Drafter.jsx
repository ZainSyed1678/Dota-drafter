import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ATTRS, attrIcon, findHeroes, matches, newHeroNote, signed, useHeroes } from '../shared.js'
import { suggest } from '../api.js'
import { FEATURED } from '../featured.js'
import { land, useMarker, useReorder } from '../motion.js'
import Runner, { FactorKey } from '../components/Runner.jsx'
import BanList from '../components/BanList.jsx'
import './drafter.css'

const ROLES = [['all', 'Any role'], ['carry', 'Pos 1'], ['mid', 'Pos 2'], ['offlane', 'Pos 3'], ['soft_support', 'Pos 4'], ['hard_support', 'Pos 5']]
const TARGETS = [['ally', 'Your team'], ['enemy', 'Enemy'], ['bans', 'Ban']]
const LIMIT = { ally: 5, enemy: 5, bans: 14 }

const EMPTY = { ally: [], enemy: [], bans: [] }
/** The page opens on a real draft, just before Radiant's sixth pick, so there is something to read at once. */
const SAMPLE = FEATURED.find((f) => f.id === '9124862817')
const START = {
  ally: SAMPLE.body.picks.slice(0, 5).filter((p) => p.team === 'radiant').map((p) => p.hero),
  enemy: SAMPLE.body.picks.slice(0, 5).filter((p) => p.team === 'dire').map((p) => p.hero),
  bans: SAMPLE.body.bans,
}

/** Image that flies in from the grid cell it was picked from. `originRef` holds the last pick: { id, rect }. */
function Landing({ id, originRef, ...img }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    if (originRef.current?.id !== id) return
    land(ref.current, originRef.current.rect)
    originRef.current = null
  }, [id, originRef])
  return <img ref={ref} alt="" {...img} />
}

function Slot({ hero, team, originRef, onRemove }) {
  if (!hero) return <div className="dslot empty"><i>Open</i></div>
  return (
    <div className={`dslot ${team}`}>
      <Landing id={hero.id} originRef={originRef} src={hero.portrait} />
      <div><b>{hero.name}</b><button onClick={onRemove} aria-label={`Remove ${hero.name}`}>×</button></div>
    </div>
  )
}

/**
 * Suggestions for a draft ({ team, enemy, bans, side }), refreshed after every change; an older answer never replaces a
 * newer one. `off` asks for nothing: that team is full, or the list is not on screen.
 */
function useSuggestions(body, off) {
  const [res, setRes] = useState({})
  const key = JSON.stringify(body)
  useEffect(() => {
    if (off) return
    let t
    let stopped = false
    const load = () => suggest(JSON.parse(key))
      .then((data) => !stopped && setRes({ key, data }))
      .catch((e) => {
        if (stopped) return
        const offline = e instanceof TypeError // fetch itself failed: keep trying until the server answers
        setRes((r) => ({ ...r, key, error: offline ? 'Could not reach the server. It may be waking up; suggestions will appear when it answers.' : e.message }))
        if (offline) t = setTimeout(load, 5000)
      })
    t = setTimeout(load, 180)
    return () => { stopped = true; clearTimeout(t) }
  }, [key, off])
  return { data: res.data, loading: !off && res.key !== key, error: !off && res.key === key ? res.error : null }
}

const OTHER = { radiant: 'dire', dire: 'radiant' }

export default function Drafter({ setSlot }) {
  const { list, byId } = useHeroes()
  const [draft, setDraft] = useState(START)
  const [side, setSide] = useState('radiant')
  const [target, setTarget] = useState('ally')
  const [role, setRole] = useState('all')
  const [easy, setEasy] = useState(false)
  const [q, setQ] = useState('')
  const [banning, setBanning] = useState(false) // the panel shows what to ban instead of what to pick

  const used = useMemo(() => new Set([...draft.ally, ...draft.enemy, ...draft.bans]), [draft])
  const query = q.toLowerCase().trim()
  const hits = useMemo(() => findHeroes(list, used, query), [list, used, query])
  const first = hits[0]

  const originRef = useRef(null)
  function add(id, where) {
    const cell = document.querySelector(`.cell[data-id="${id}"]`)
    if (cell) originRef.current = { id, rect: cell.getBoundingClientRect() }
    setDraft((d) => {
      if ([...d.ally, ...d.enemy, ...d.bans].includes(id) || d[where].length >= LIMIT[where]) return d
      return { ...d, [where]: [...d[where], id] }
    })
  }
  const remove = (id, where) => setDraft((d) => ({ ...d, [where]: d[where].filter((x) => x !== id) }))

  // side toggle in the top bar
  useEffect(() => {
    setSlot(
      <div className="seg">Your side<div>
        <button className="r" aria-pressed={side === 'radiant'} onClick={() => setSide('radiant')}>Radiant</button>
        <button className="d" aria-pressed={side === 'dire'} onClick={() => setSide('dire')}>Dire</button>
        <button aria-pressed={side === null} onClick={() => setSide(null)}>Unknown</button>
      </div></div>,
    )
    return () => setSlot(null)
  }, [setSlot, side])

  // typing anywhere filters the grid; Enter adds the first match.
  // The handler keeps its own copy of the text so fast typing never reads a stale render.
  const live = useRef({})
  useEffect(() => { live.current = { list, used, target } })
  const typed = useRef('')
  const type = (t) => { typed.current = t; setQ(t) }
  useEffect(() => {
    function onKey(e) {
      if (e.target.closest?.('input, textarea, select, [contenteditable="true"]') || e.ctrlKey || e.metaKey) return
      const t = typed.current
      if (e.key === 'Escape') return type('')
      if (e.key === 'Backspace') { e.preventDefault(); return type(t.slice(0, -1)) }
      if (e.key === 'Enter') {
        const { list: l, used: u, target: tg } = live.current
        const f = findHeroes(l, u, t.toLowerCase().trim())[0]
        if (!f) return // nothing typed: let a focused button handle Enter
        e.preventDefault()
        add(f.id, e.altKey ? 'bans' : e.shiftKey ? 'enemy' : tg)
        return type('')
      }
      if (e.altKey || e.key.length !== 1 || !/[a-z' -]/i.test(e.key) || (e.key === ' ' && !t)) return
      e.preventDefault()
      type((t + e.key).slice(0, 24))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const full = draft.ally.length >= 5
  const { data, loading, error } = useSuggestions({ team: draft.ally, enemy: draft.enemy, bans: draft.bans, side }, full || banning)
  // what to ban is the same question asked for the enemy: their best picks against your team
  const enemyFull = draft.enemy.length >= 5
  const bans = useSuggestions({ team: draft.enemy, enemy: draft.ally, bans: draft.bans, side: OTHER[side] ?? null }, enemyFull || !banning)

  const busy = banning ? bans.loading : loading
  const cands = full ? [] : (data?.categories?.[role] || []).filter((s) => !easy || s.difficulty === 'Easy').slice(0, 5)
  const tabs = useMarker()
  const rows = useReorder(cands.map((s) => s.id).join())
  const sugRank = banning ? {} : Object.fromEntries(cands.map((s, i) => [s.id, i + 1]))
  const where = (id) => draft.ally.includes(id) ? 'ally' : draft.enemy.includes(id) ? 'enemy' : draft.bans.includes(id) ? 'bans' : null
  const status = !query ? 'Start typing a hero name. No need to click anywhere first.'
    : hits.length ? `${hits.length} ${hits.length === 1 ? 'hero' : 'heroes'}, first is ${first.name}` : 'No available hero matches'

  return (
    <div className="drafter">
      <section className="strip" aria-label="Draft">
        <div className="grp">
          <h2 className="rad">Your team <span>{draft.ally.length} of 5</span></h2>
          <div className="dslots">{[0, 1, 2, 3, 4].map((i) => <Slot key={i} team="ally" originRef={originRef} hero={byId[draft.ally[i]]} onRemove={() => remove(draft.ally[i], 'ally')} />)}</div>
        </div>
        <div className="grp">
          <h2 className="dir">Enemy <span>{draft.enemy.length} of 5</span></h2>
          <div className="dslots">{[0, 1, 2, 3, 4].map((i) => <Slot key={i} team="enemy" originRef={originRef} hero={byId[draft.enemy[i]]} onRemove={() => remove(draft.enemy[i], 'enemy')} />)}</div>
        </div>
        <div className="grp bansgrp">
          <h2>Bans <span>{draft.bans.length}</span></h2>
          <div className="dbans">
            {draft.bans.map((b) => (
              <button key={b} onClick={() => remove(b, 'bans')} aria-label={`Remove ban ${byId[b]?.name}`} title={`${byId[b]?.name}: click to remove`}>
                <Landing id={b} originRef={originRef} src={byId[b]?.icon} width="32" height="32" />
              </button>
            ))}
            {draft.bans.length === 0 && <span className="mut none">None yet</span>}
          </div>
        </div>
        {(draft.ally.length + draft.enemy.length + draft.bans.length > 0) &&
          <button className="clear" onClick={() => { setDraft(EMPTY); setSide(null); type('') }}>Clear draft</button>}
      </section>
      {draft === START && <p className="sample">This is a real draft, match {SAMPLE.id}, with Radiant about to make pick 6. Change anything, or clear it and enter your own.</p>}

      <div className="work">
        <div>
          <div className="find">
            <div className="typed" aria-live="polite"><b className="q">{q}</b><span>{status}</span></div>
            <input className="touchfind" value={q} placeholder="Hero name" aria-label="Find a hero" autoComplete="off"
              onChange={(e) => type(e.target.value.slice(0, 24))}
              onKeyDown={(e) => { if (e.key === 'Enter' && first) { add(first.id, target); type('') } }} />
            <nav className="jump" aria-label="Jump to attribute">
              {ATTRS.map(([k, label, icon]) => <a key={k} href={`#${k}`} title={label}><img src={attrIcon(icon)} alt={label} width="20" height="20" /></a>)}
            </nav>
          </div>
          <div className="hintrow">
            <p className="hint"><kbd>Enter</kbd> adds the first match · <kbd>Shift</kbd>+<kbd>Enter</kbd> enemy · <kbd>Alt</kbd>+<kbd>Enter</kbd> ban · <kbd>Esc</kbd> clears</p>
            <div className="seg target">Clicks add to<div>
              {TARGETS.map(([k, label]) => <button key={k} aria-pressed={target === k} onClick={() => setTarget(k)}>{label}</button>)}
            </div></div>
          </div>
          {ATTRS.map(([k, label, icon]) => {
            const hs = list.filter((h) => h.attribute === k).sort((a, b) => a.name.localeCompare(b.name))
            return (
              <section key={k} id={k} className="attr" aria-label={label}>
                <h3><img src={attrIcon(icon)} alt="" width="18" height="18" />{label}<span>{hs.length}</span></h3>
                <div className="cells">
                  {hs.map((h) => {
                    const w = where(h.id)
                    const dim = (query && (w || !matches(h.name, query)))
                    const cls = ['cell', w, dim && 'dim', first?.id === h.id && 'first', !w && sugRank[h.id] && 'sug'].filter(Boolean).join(' ')
                    return (
                      <button key={h.id} data-id={h.id} className={cls} disabled={!!w} title={h.name}
                        aria-label={w ? `${h.name}, ${w === 'bans' ? 'banned' : w === 'ally' ? 'on your team' : 'on the enemy team'}` : `Add ${h.name}`}
                        onClick={(e) => add(h.id, e.altKey ? 'bans' : e.shiftKey ? 'enemy' : target)}>
                        <img src={h.portrait} alt="" loading="lazy" />
                        {w === 'ally' && <em className="t a">Ally</em>}
                        {w === 'enemy' && <em className="t e">Enemy</em>}
                        {w === 'bans' && <em className="t b">Ban</em>}
                        {!w && sugRank[h.id] && <em className="t s">{sugRank[h.id]}</em>}
                      </button>
                    )
                  })}
                </div>
              </section>
            )
          })}
          {!list.length && <p className="loading">Loading heroes…</p>}
        </div>

        <aside className="sugg" aria-label="Suggestions">
          <div className="seg view">Show<div>
            <button aria-pressed={!banning} onClick={() => setBanning(false)}>Best picks</button>
            <button aria-pressed={banning} onClick={() => setBanning(true)}>What to ban</button>
          </div></div>
          <h2>{banning ? "The enemy's best picks against you" : 'Best picks for your team'} <span className={`live${busy ? ' busy' : ''}`}>{busy ? 'Updating…' : 'Updated after every change'}</span></h2>
          {banning && <BanList {...bans} full={enemyFull} heroes={byId}
            onBan={draft.bans.length < LIMIT.bans ? (id) => add(id, 'bans') : null} />}
          {/* hidden, not removed: the tab marker and row animations hold on to these elements */}
          <div hidden={banning}>
          <div className="tabs" ref={tabs} role="tablist" aria-label="Position">
            {ROLES.map(([k, label]) => <button key={k} role="tab" aria-selected={role === k} onClick={() => setRole(k)}>{label}</button>)}
          </div>
          <div className="opts">
            <label><input type="checkbox" checked={easy} onChange={(e) => setEasy(e.target.checked)} /> Beginner-friendly heroes only</label>
            <span>Compared with the average available pick</span>
          </div>
          {full && <p className="msg">Your team is complete. Remove a hero to see suggestions again.</p>}
          {newHeroNote([...draft.ally, ...draft.enemy], byId) && <p className="msg">{newHeroNote([...draft.ally, ...draft.enemy], byId)}</p>}
          {error && <p className="msg err">{error}</p>}
          {data && !full && !cands.length && <p className="msg">No beginner-friendly heroes in the top ten for this position. Turn the filter off to see them all.</p>}
          <div ref={rows} className={`rows${(loading || error) && data ? ' stale' : ''}`}>
            {cands.map((s, i) => (
              <Runner key={s.id} big={i === 0} rank={i + 1} hero={byId[s.id]} winProb={s.win_probability ?? 0.5 + s.score}
                sub={s.breakdown ? `${signed(s.breakdown.gain)} vs average pick` : ''} breakdown={s.breakdown} heroes={byId}
                games={s.sample_size} confidence={s.confidence} />
            ))}
          </div>
          {cands.length > 0 && <div className="keyrow"><FactorKey /></div>}
          {!data && loading && !error && <p className="loading">Scoring every hero…</p>}
          </div>
        </aside>
      </div>
    </div>
  )
}
