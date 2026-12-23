import { useEffect, useRef, useState } from 'react'
import { modelReport } from '../api.js'
import Loading from '../components/Loading.jsx'
import ModelReport from '../components/ModelReport.jsx'
import data from '../findings.json'
import { byPick, labelled, pairsText, popularText, sideText } from '../findings.js'
import { useMarker } from '../motion.js'
import { pct, signed, useHeroes } from '../shared.js'
import './findings.css'

const n = (x) => x.toLocaleString('en-US')
const month = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const whole = (x) => `${Math.round(100 * x)}%`
const FINDINGS = [['draft', 'What a draft decides'], ['pairs', 'Counters and combos'], ['popular', 'Popular heroes'],
  ['side', "Radiant's edge"], ['old', 'Old matches'], ['more', 'More data']]
const REPORT = [['gate', 'The release test'], ['data', 'Data'], ['model', 'Model'], ['calibration', 'Calibration'], ['limits', 'Limitations']]

const edge = (x) => +(100 * x).toFixed(1)

/** How often the model was right, by how sure it was. Bars start at a coin flip. */
function Sure({ bins, total }) {
  return (
    <div className="sure play">
      <div className="hd"><span>Model's certainty</span><span>Share of drafts</span><span>Winner called right</span></div>
      {bins.filter((b) => b.n).map((b, i, all) => (
        <div key={b.lo} className={i === all.length - 1 ? 'last' : undefined}>
          <span>{b.hi === 1 ? `Over ${edge(b.lo)}%` : `${edge(b.lo)} to ${edge(b.hi)}%`}</span>
          <span className="share">{whole(b.n / total)}</span>
          <span className="hit"><i style={{ width: `${(b.right - 0.5) * 340}%`, animationDelay: `${i * 0.08}s` }} /><b>{whole(b.right)}</b></span>
        </div>
      ))}
    </div>
  )
}

// the tracks share one scale, wide enough for every number and interval on them
const ENDS = [...data.counters.top, ...data.duos.top].flatMap((p) => [0, p.old, p.new - p.new_ci, p.new + p.new_ci])
const LOW = Math.min(...ENDS) - 0.5, SPAN = Math.max(...ENDS) + 0.5 - LOW
const at = (v) => `${((v - LOW) / SPAN) * 100}%`

function Pairs({ title, rows, word }) {
  const { byId } = useHeroes()
  return (
    <div>
      <h3>{title}</h3>
      {rows.map((p) => {
        const a = byId[p.a], b = byId[p.b]
        return (
          <div key={`${p.a}-${p.b}`} className="pr">
            <div className="who">
              <img src={a?.portrait} alt="" loading="lazy" /><img src={b?.portrait} alt="" loading="lazy" />
              {a?.name} {word} {b?.name}
              <span><em>{signed(p.old)}, then </em>{signed(p.new)}</span>
            </div>
            <div className="track" aria-hidden="true">
              <i className="zero" style={{ left: at(0) }} />
              <i className="ci" style={{ left: at(p.new - p.new_ci), width: `${((2 * p.new_ci) / SPAN) * 100}%` }} />
              <i className="was" style={{ left: at(p.old) }} /><i className="is" style={{ left: at(p.new) }} />
            </div>
          </div>
        )
      })}
    </div>
  )
}

function Popular({ all }) {
  const { byId } = useHeroes()
  const W = 760, H = 400, L = 50, R = 20, T = 12, B = 46
  const wrs = all.map((h) => h[2]), lo = Math.min(...wrs) - 0.01, hi = Math.max(...wrs) + 0.015
  const xmax = 1.08 * Math.max(...all.map((h) => h[1]))
  const x = (v) => L + (v / xmax) * (W - L - R), y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B)
  const ticks = [0.38, 0.42, 0.46, 0.5, 0.54, 0.58, 0.62].filter((v) => v > lo && v < hi)
  const named = labelled(all, (h) => [x(h[1]), y(h[2])])
  const name = (id) => byId[id]?.name ?? ''
  return (
    <svg className="fchart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Each hero's pick rate against its win rate on the current patch.">
      {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={v === 0.5 ? '#46302e' : '#2b1f1e'} /><text x={L - 8} y={y(v) + 5} textAnchor="end">{whole(v)}</text></g>)}
      {[0, 0.1, 0.2, 0.3, 0.4, 0.5].filter((v) => v < xmax).map((v) => <text key={v} x={x(v)} y={H - 24} textAnchor="middle">{whole(v)}</text>)}
      <text x={W - R} y={H - 4} textAnchor="end">Picked in this share of matches</text>
      <text x={L + 6} y={T + 8}>Win rate</text>
      {all.map(([id, rate, wr]) => (
        <circle key={id} className={named.has(id) ? 'hero on' : 'hero'} cx={x(rate)} cy={y(wr)} r={named.has(id) ? 5 : 4}><title>{`${name(id)}: picked in ${pct(rate)}, wins ${pct(wr)}`}</title></circle>
      ))}
      {all.filter(([id]) => named.has(id)).map(([id, rate, wr]) => (
        <text key={id} className="lab" x={x(rate) + (named.get(id) === 'end' ? -10 : 10)} y={y(wr) + 5} textAnchor={named.get(id)}>{name(id)}</text>
      ))}
    </svg>
  )
}

function Sides({ s }) {
  const W = 760, H = 270, L = 50, R = 20, T = 30, B = 14
  const total = s.groups.reduce((a, g) => a + g.n, 0), wrs = s.groups.map((g) => g.wr)
  const lo = Math.min(0.495, ...wrs) - 0.005, hi = Math.max(0.505, ...wrs) + 0.005
  const y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B)
  const steps = s.groups.map((g, i) => {
    const before = s.groups.slice(0, i).reduce((a, q) => a + q.n, 0)
    return { ...g, x0: L + (before / total) * (W - L - R), x1: L + ((before + g.n) / total) * (W - L - R) }
  })
  const cut = steps.find((g) => g.new).x0
  return (
    <svg className="fchart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Radiant's win rate over the matches in time order: ${pct(s.old)} on patch ${data.old_patch}, ${pct(s.new)} on ${data.patch}.`}>
      <rect x={cut} y={T} width={W - R - cut} height={H - T - B} fill="#1c1312" />
      {[0.46, 0.48, 0.5, 0.52, 0.54, 0.56].filter((v) => v > lo && v < hi).map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={v === 0.5 ? '#46302e' : '#2b1f1e'} /><text x={L - 8} y={y(v) + 5} textAnchor="end">{whole(v)}</text></g>)}
      <text className="lab" x={L} y={T - 12}>Patch {data.old_patch}</text><text className="lab" x={W - R} y={T - 12} textAnchor="end">Patch {data.patch}</text>
      <path fill="none" stroke="#a3bd3f" strokeWidth="3" d={steps.map((g, i) => `${i ? 'L' : 'M'}${g.x0.toFixed(1)} ${y(g.wr).toFixed(1)}H${g.x1.toFixed(1)}`).join('')} />
    </svg>
  )
}

/** Four trainings against the model they were meant to replace, as intervals around zero. */
function Weights({ rows }) {
  const W = 760, H = 230, L = 190, R = 20
  const x = (v) => L + ((v + 0.004) / 0.009) * (W - L - R)
  return (
    <svg className="fchart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={rows.map((r) => `Weight ${r.weight}: log loss ${r.diff}, interval ${r.ci[0]} to ${r.ci[1]}`).join('; ')}>
      <line x1={x(0)} x2={x(0)} y1="26" y2={H - 8} stroke="#a59a96" strokeDasharray="4 4" />
      <text x={x(0) - 10} y="14" textAnchor="end">Better than the earlier model</text><text x={x(0) + 10} y="14">Worse</text>
      {rows.map((r, i) => {
        const y = 52 + i * 46, good = r.ci[1] < 0
        return (
          <g key={r.weight}>
            <text className={r.chosen ? 'lab' : undefined} x="0" y={y + 5}>{r.label}</text>
            <line x1={x(r.ci[0])} x2={x(r.ci[1])} y1={y} y2={y} stroke={good ? '#a3bd3f' : '#7d706c'} strokeWidth="3" />
            <circle cx={x(r.diff)} cy={y} r={r.chosen ? 8 : 6} fill={good ? '#a3bd3f' : '#7d706c'} />
          </g>
        )
      })}
    </svg>
  )
}

function Curve({ rows }) {
  const W = 760, H = 280, L = 58, R = 40, T = 24, B = 46
  const vals = rows.map((r) => r.log_loss), lo = Math.min(...vals) - 0.001, hi = 0.6935
  const x = (v) => L + ((Math.log10(v) - 4) / (Math.log10(rows.at(-1).matches) - 4)) * (W - L - R)
  const y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B)
  const short = (v) => (v >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : `${v / 1e3}k`)
  return (
    <svg className="fchart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={rows.map((r) => `${n(r.matches)} matches: log loss ${r.log_loss}`).join('; ')}>
      <line x1={L} x2={W - R} y1={y(0.6931)} y2={y(0.6931)} stroke="#46302e" strokeDasharray="4 4" /><text x={W - R} y={y(0.6931) - 7} textAnchor="end">Coin flip, 0.693</text>
      <path fill="none" stroke="#ece6e1" strokeWidth="2.5" d={rows.map((r, i) => `${i ? 'L' : 'M'}${x(r.matches).toFixed(1)} ${y(r.log_loss).toFixed(1)}`).join('')} />
      {rows.map((r) => (
        <g key={r.matches}>
          <circle cx={x(r.matches)} cy={y(r.log_loss)} r="5" fill="#ece6e1" />
          <text className="lab" x={x(r.matches)} y={y(r.log_loss) - 12} textAnchor="middle">{r.log_loss.toFixed(4)}</text>
          <text x={x(r.matches)} y={H - 22} textAnchor="middle">{short(r.matches)}</text>
        </g>
      ))}
      <text x={W - R} y={H - 2} textAnchor="end">Training matches, log scale</text>
    </svg>
  )
}

export default function Findings() {
  const [r, setR] = useState(null)
  const [err, setErr] = useState(null)
  const [on, setOn] = useState(FINDINGS[0][0])
  const toc = useMarker()
  const body = useRef(null)
  const { byId } = useHeroes()
  useEffect(() => {
    modelReport().then(setR, (e) => setErr(e.message.includes('fetch') ? 'Could not reach the server. It may be waking up; reload in a minute.' : e.message))
  }, [])
  // both run again when the live report arrives and adds its sections
  useEffect(() => {
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && setOn(e.target.id)), { rootMargin: '-30% 0px -60% 0px' })
    body.current.querySelectorAll('section[id]').forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [r])
  useEffect(() => { // figures wait on their first frame until they are on screen
    const io = new IntersectionObserver((es) => es.forEach((e) => {
      if (!e.isIntersecting) return
      e.target.classList.add('seen')
      io.unobserve(e.target)
    }), { threshold: 0.3 })
    body.current.querySelectorAll('.play:not(.seen)').forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [r])

  const { accuracy: acc, counters, duos, heroes, sides, experiments: ex } = data
  const last = acc.bins.at(-1), sure = last.n / acc.matches
  const top = byPick(heroes.all)[0], best = heroes.all.reduce((a, h) => (h[2] > a[2] ? h : a))
  const pairs = pairsText(counters, duos), popular = popularText(heroes.corr), side = sideText(sides, data.patch)
  const updated = new Date(`${data.updated}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  const name = (h) => byId[h[0]]?.name
  const links = (list) => list.map(([id, label]) => <a key={id} href={`#${id}`} aria-current={on === id ? 'true' : undefined}>{label}</a>)

  return (
    <div className="rpage">
      <nav className="toc" ref={toc} aria-label="On this page">
        <p>Findings</p>
        {links(FINDINGS)}
        {r && <><p>How it was tested</p>{links(REPORT)}</>}
      </nav>
      <article ref={body}>
        <h1>What {(data.matches / 1e6).toFixed(1)} million drafts show</h1>
        <p className="lede">What came out of building this model: how much a draft decides, which hero pairs matter, and what made the predictions better. Matches are collected all the time, and these numbers are recalculated every week. Last updated {updated}.</p>

        <section id="draft" className="fnd">
          <h2>The draft alone calls {whole(acc.right)} of games</h2>
          <p>With all ten heroes known, the model names the winner in {whole(acc.right)} of {n(acc.matches)} ranked matches played after it was trained. A coin flip gets 50%.{last.n > 0 && <> It is more than 60% sure of only {whole(sure)} of drafts, and right about {whole(last.right)} of those.</>}</p>
          <figure><Sure bins={acc.bins} total={acc.matches} /></figure>
        </section>

        <section id="pairs" className="fnd">
          <h2>{pairs.title}</h2>
          <p>Each number is how many points a pair wins above what the two heroes' own win rates predict. Between enemies that edge typically varies by {counters.spread.toFixed(1)} points, between teammates by {duos.spread.toFixed(1)}. {pairs.kept}</p>
          <figure>
            <div className="dots"><span className="o">Patch {data.old_patch}</span><span>Patch {data.patch}, with its 95% interval</span></div>
            <div className="pairs2">
              <Pairs title="Largest counters" rows={counters.top} word="against" />
              <Pairs title="Strongest combos" rows={duos.top} word="with" />
            </div>
            <figcaption>The pairs were chosen on patch {data.old_patch}, from those with at least 1,000 games there, then measured again on patch {data.patch}. Where the interval crosses the zero line, the edge may be gone.</figcaption>
          </figure>
        </section>

        <section id="popular" className="fnd">
          <h2>{popular.title}</h2>
          <p>{name(top)} is in {whole(top[1])} of matches and wins {pct(top[2])}. {name(best)} has the best win rate, {pct(best[2])}, and is in {whole(best[1])}. Across all {heroes.all.length} heroes, {popular.link} (correlation {heroes.corr.toFixed(2)}).</p>
          <figure><Popular all={heroes.all} /><figcaption>{n(heroes.matches)} matches on patch {data.patch}. Each dot is a hero.</figcaption></figure>
        </section>

        <section id="side" className="fnd">
          <h2>{side}</h2>
          <p>Radiant won {pct(sides.old)} of matches on patch {data.old_patch} and {pct(sides.new)} on {data.patch}. Right at the patch it went from {pct(sides.last_before)} in the last 40,000 matches before to {pct(sides.first_after)} in the first 40,000 after.</p>
          <figure><Sides s={sides} /><figcaption>Matches in the order they were played, in groups of about 80,000.</figcaption></figure>
        </section>

        <section id="old" className="fnd">
          <h2>Old matches should count for little</h2>
          <p>When patch 7.42 arrived, most of the matches were still from 7.41. Counting those the same as new ones gave the worst of four results. Ignoring them did better, and counting each as a tenth of a match scored best, so that is how the model is trained.</p>
          <figure><Weights rows={ex.old_patch_weight.rows} /><figcaption>Change in mid-draft log loss against the model it replaced, with 95% intervals; further left is better. Ignoring old matches and counting a tenth are too close to separate. All four were compared on the same {n(ex.old_patch_weight.matches)} matches, which flatters the winner slightly. Tested once, in {month(ex.old_patch_weight.date)}.</figcaption></figure>
        </section>

        <section id="more" className="fnd">
          <h2>More matches helped, up to a point</h2>
          <p>The same model was trained on growing shares of the data. Each step up to a million matches was a clear gain. The last step, to {(ex.learning_curve.rows.at(-1).matches / 1e6).toFixed(1)} million, was too small to tell from chance.</p>
          <figure><Curve rows={ex.learning_curve.rows} /><figcaption>Mid-draft log loss on {n(ex.learning_curve.matches)} unseen matches; lower is better. Tested once, in {month(ex.learning_curve.date)}.</figcaption></figure>
          <p className="aside">A more complex model did not help. Adding a neural network that learns hero embeddings changed log loss by {String(ex.neural_net.diff).replace('-', '−')}, an amount chance alone could produce, so it was left out.</p>
        </section>

        <div className="part">
          <h2>How it was tested</h2>
          <p>The model estimates a team's win chance from the heroes picked so far. A new version ships only if it beats the live one on ranked All Pick matches it has never seen.{r && <> These numbers come from the version running now, {r.version}.</>}</p>
        </div>
        {r ? <ModelReport r={r} /> : err ? <p className="msg err">{err}</p> : <Loading>Loading the live model report…</Loading>}
      </article>
    </div>
  )
}
