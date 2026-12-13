import { useEffect, useRef, useState } from 'react'
import { modelReport } from '../api.js'
import Loading from '../components/Loading.jsx'
import { useMarker } from '../motion.js'
import './research.css'

const f4 = (x) => x.toFixed(4)
const sgn = (x, d = 4) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(d)}`
const n = (x) => x.toLocaleString('en-US')
const SECTIONS = [['gate', 'The release test'], ['data', 'Data'], ['model', 'Model'], ['calibration', 'Calibration'], ['limits', 'Limitations']]
const PARTS = [['Matchups', 'matchup', 'How each of your heroes does against each enemy, from counted games'],
  ['Synergy', 'synergy', 'How pairs on your team do together compared with apart'],
  ['Whole-draft model', 'model', 'LightGBM trained on partial drafts with heroes hidden at random'],
  ['Hero strength', 'winrate', "Each hero's own winrate on the current patch"],
  ['Side', 'side', 'Radiant or Dire, when known'],
  ['Draft progress', 'progress', 'How many heroes are revealed']]

function LossChart({ byReveal }) {
  const W = 640, H = 260, L = 52, T = 16, B = 36
  const rev = Object.keys(byReveal).sort((a, b) => a - b)
  const cand = rev.map((r) => byReveal[r].candidate.log_loss), base = rev.map((r) => byReveal[r].baseline.log_loss)
  const lo = Math.floor(Math.min(...cand, ...base) * 250) / 250 - 0.002, hi = Math.max(0.6935, Math.max(...cand, ...base) + 0.001)
  const x = (i) => L + (i * (W - L - 20)) / (rev.length - 1)
  const y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B)
  const path = (vals) => vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ')
  const ticks = []
  for (let v = Math.ceil(lo * 250) / 250; v <= hi; v += 0.004) ticks.push(v)
  const m0 = rev.indexOf('5'), m1 = rev.indexOf('8')
  return (
    <svg className="rchart play" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Log loss by heroes revealed, new model versus previous model. The table beside it has the values.">
      {m0 >= 0 && <rect x={x(m0)} y={T} width={x(m1) - x(m0)} height={H - T - B} fill="#1c1312" />}
      {m0 >= 0 && <text x={(x(m0) + x(m1)) / 2} y={T + 14} textAnchor="middle" fill="#cfc5bf">mid-draft</text>}
      {ticks.map((v) => <g key={v}><line x1={L} x2={W - 20} y1={y(v)} y2={y(v)} stroke="#2b1f1e" /><text x={L - 8} y={y(v) + 4} textAnchor="end">{v.toFixed(3)}</text></g>)}
      {rev.map((r, i) => <text key={r} x={x(i)} y={H - 14} textAnchor="middle">{r}</text>)}
      <text x={(W + L) / 2} y={H - 1} textAnchor="middle">Heroes revealed</text>
      <path className="prevline" d={path(base)} fill="none" stroke="#8c7f7a" strokeWidth="2" strokeDasharray="5 4" />
      <path className="newline" pathLength="1" d={path(cand)} fill="none" stroke="#ece6e1" strokeWidth="2.5" />
      {cand.map((v, i) => <circle key={i} className="pt" style={{ '--t': i / (cand.length - 1) }} cx={x(i)} cy={y(v)} r="3" fill="#ece6e1" />)}
    </svg>
  )
}

function Calibration({ bins }) {
  const S = 300, L = 52, lo = 0.35, hi = 0.65
  const cx = (v) => L + ((v - lo) / (hi - lo)) * (S - L - 10)
  const cy = (v) => 10 + ((hi - v) / (hi - lo)) * (S - 50)
  const max = Math.max(...bins.map((b) => b.n))
  return (
    <svg className="cal play" viewBox={`0 0 ${S} ${S}`} role="img" aria-label={`Calibration on mid-draft holdout cuts: ${bins.map((b) => `predicted ${(100 * b.predicted).toFixed(1)}%, observed ${(100 * b.observed).toFixed(1)}%`).join('; ')}`}>
      <rect x={L} y="10" width={S - L - 10} height={S - 50} fill="none" stroke="#2b1f1e" />
      <line x1={cx(lo)} y1={cy(lo)} x2={cx(hi)} y2={cy(hi)} stroke="#4d403d" strokeDasharray="4 4" />
      {/* each point starts on the perfect-calibration line and moves to what was observed */}
      {bins.map((b) => <circle key={b.lo} className="obs" style={{ '--off': `${cy(b.predicted) - cy(b.observed)}px` }} cx={cx(b.predicted)} cy={cy(b.observed)} r={3 + 5 * Math.sqrt(b.n / max)} fill="#c22b1e" />)}
      {[0.4, 0.5, 0.6].map((v) => <g key={v}><text x={cx(v)} y={S - 22} textAnchor="middle">{v * 100}%</text><text x={L - 6} y={cy(v) + 4} textAnchor="end">{v * 100}%</text></g>)}
      <text x={(S + L) / 2} y={S - 4} textAnchor="middle">Predicted win chance</text>
      <text transform={`translate(12 ${(S - 40) / 2}) rotate(-90)`} textAnchor="middle">Observed win rate</text>
    </svg>
  )
}

export default function Research() {
  const [r, setR] = useState(null)
  const [err, setErr] = useState(null)
  const [on, setOn] = useState('gate')
  const toc = useMarker()
  const body = useRef(null)
  useEffect(() => {
    modelReport().then(setR, (e) => setErr(e.message.includes('fetch') ? 'Could not reach the server. It may be waking up; reload in a minute.' : e.message))
  }, [])
  useEffect(() => {
    if (!r) return
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && setOn(e.target.id)), { rootMargin: '-30% 0px -60% 0px' })
    SECTIONS.forEach(([id]) => { const el = document.getElementById(id); if (el) io.observe(el) })
    return () => io.disconnect()
  }, [r])

  // figures wait on their first frame until they are on screen
  useEffect(() => {
    if (!r) return
    const io = new IntersectionObserver((es) => es.forEach((e) => {
      if (!e.isIntersecting) return
      e.target.classList.add('seen')
      io.unobserve(e.target)
    }), { threshold: 0.3 })
    body.current.querySelectorAll('.play').forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [r])

  if (err) return <div className="rpage"><p className="msg err">{err}</p></div>
  if (!r) return <Loading>Loading the model report…</Loading>

  const g = r.gate, mid = g?.mid_draft, fr = r.data_freshness, w = r.learned_weights, val = r.validation_metrics?.combined
  const old = fr.training_matches - fr.training_matches_current_patch
  const seg = [[`Patch ${fr.previous_patch || '7.41'} (weight 0.1)`, old, '#4d403d'], [`Patch ${fr.latest_patch}`, fr.training_matches_current_patch, '#b0a993'], ['Validation', fr.validation_matches, '#c22b1e']]
  const wmax = Math.max(...PARTS.map(([, k]) => Math.abs(w[k] || 0)))

  return (
    <div className="rpage">
      <nav className="toc" ref={toc} aria-label="On this page">
        <p>On this page</p>
        {SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`} aria-current={on === id ? 'true' : undefined}>{label}</a>)}
      </nav>
      <article ref={body}>
        <h1>How the model is built and tested</h1>
        <p className="lede">The model estimates a team's win chance from the heroes picked so far.
          {g && <> A new version ships only if it beats the live one on ranked All Pick matches it has never seen.</>} This is version {r.version}.</p>
        <dl className="heads">
          <div><dt>matches trained on</dt><dd>{n(fr.training_matches)}</dd></div>
          {g && <div><dt>unseen matches in the release test</dt><dd>{n(g.holdout_matches)}</dd></div>}
          {mid && <div><dt>mid-draft log loss against the last model; lower is better (95% interval {sgn(mid.diff_ci95[0])} to {sgn(mid.diff_ci95[1])})</dt><dd>{sgn(mid.log_loss_diff)}</dd></div>}
        </dl>

        <section id="gate">
          <h2>The release test</h2>
          {!g ? <p className="msg">This model version has no release-test report.</p> : <>
            <p>Both models predict every holdout match at every point in the draft. The test looks at mid-draft, five to eight heroes revealed, where a suggestion can still change the outcome. A paired bootstrap over matches gives the interval on the difference.</p>
            <div className="scroll"><table className="gate">
              <thead><tr><th>Mid-draft measure</th><th className="n">New model</th><th className="n">Previous</th><th className="n">Difference</th><th className="n">95% interval</th><th>Rule</th><th>Result</th></tr></thead>
              <tbody>
                <tr><td>Log loss</td><td className="n">{f4(mid.candidate.log_loss)}</td><td className="n mut">{f4(mid.baseline.log_loss)}</td><td className="n">{sgn(mid.log_loss_diff)}</td>
                  <td className="n">{sgn(mid.diff_ci95[0])} to {sgn(mid.diff_ci95[1])}</td><td className="mut">Interval entirely below zero</td>
                  <td className={mid.diff_ci95[1] < 0 ? 'pass' : 'fail'}>{mid.diff_ci95[1] < 0 ? 'Pass' : 'Fail'}</td></tr>
                <tr><td>Calibration error (ECE)</td><td className="n">{mid.candidate.ece.toFixed(3)}</td><td className="n mut">{mid.baseline.ece.toFixed(3)}</td><td className="n">—</td><td className="n">—</td>
                  <td className="mut">At most 0.030</td><td className={mid.candidate.ece <= 0.03 ? 'pass' : 'fail'}>{mid.candidate.ece <= 0.03 ? 'Pass' : 'Fail'}</td></tr>
              </tbody>
            </table></div>
            <div className="two figure">
              <figure>
                <div className="legend"><span>New model</span><span className="prev">Previous model</span></div>
                <LossChart byReveal={g.by_reveal} />
                <figcaption>Log loss by heroes revealed on the holdout. Lower is better; 0.693 is a coin flip. The gap is small because a draft decides only a few points of win chance.</figcaption>
              </figure>
              <div className="scroll"><table>
                <thead><tr><th>Revealed</th><th className="n">New</th><th className="n">Prev.</th><th className="n">Diff.</th><th className="n">ECE</th></tr></thead>
                <tbody>{Object.entries(g.by_reveal).map(([k, v]) => (
                  <tr key={k} className={k >= 5 && k <= 8 ? 'mid' : ''}><td>{k}</td><td className="n">{f4(v.candidate.log_loss)}</td><td className="n mut">{f4(v.baseline.log_loss)}</td>
                    <td className="n">{sgn(v.candidate.log_loss - v.baseline.log_loss)}</td><td className="n">{v.candidate.ece.toFixed(3)}</td></tr>
                ))}</tbody>
              </table></div>
            </div>
          </>}
        </section>

        <section id="data">
          <h2>Data</h2>
          <p>{n(fr.match_count)} public ranked matches collected from OpenDota, each tagged with the patch it was played on. Matches from the previous patch stay in training at one tenth of the weight of current-patch matches. Weights of 0.3 and 1.0 failed the release test.</p>
          <div className="databar play" role="img" aria-label={`Training data: ${seg.map(([l, v]) => `${l} ${n(v)}`).join(', ')}`}>
            {seg.map(([l, v, c]) => <i key={l} style={{ flex: v, background: c }} />)}
          </div>
          <ul className="dkeys">{seg.map(([l, v, c]) => <li key={l}><span style={{ background: c }} />{l}<b>{n(v)}</b></li>)}</ul>
          <div className="facts">
            {g && <div><b>{n(g.holdout_matches)}</b><span>clean holdout matches, ranked All Pick {fr.latest_patch}, collected separately from training</span></div>}
            {val && <div><b>{(100 * val.accuracy).toFixed(1)}%</b><span>validation accuracy on {n(fr.validation_matches)} held-back matches</span></div>}
            {val && <div><b>{val.roc_auc.toFixed(3)}</b><span>validation ROC AUC</span></div>}
          </div>
        </section>

        <section id="model">
          <h2>Model</h2>
          <p>Two parts. A LightGBM model reads partial drafts: during training, heroes are hidden at random so it learns to predict at any point in the draft. A logistic combiner then joins its output with counted matchup, synergy and hero-strength tables. The combiner is linear, so every suggestion's edge splits exactly into these parts; that split is what the Review and Drafter pages show.</p>
          <h3>Learned combiner weights</h3>
          <div className="scroll play"><table>
            <thead><tr><th>Part</th><th className="n">Weight</th><th><span className="sr">Relative size</span></th><th>What it measures</th></tr></thead>
            <tbody>{PARTS.filter(([, k]) => k in w).map(([label, k, d]) => (
              <tr key={k}><td className="name">{label}</td><td className="n">{sgn(w[k], 2)}</td>
                <td><span className="wbar" style={{ width: `${(Math.abs(w[k]) / wmax) * 160}px` }} /></td><td className="mut">{d}</td></tr>
            ))}</tbody>
          </table></div>
        </section>

        <section id="calibration">
          <h2>Calibration</h2>
          <div className="two">
            <div>
              <p>When the model says 55%, the team should win about 55% of the time.{mid && <> Mid-draft calibration error is {mid.candidate.ece.toFixed(3)}, inside the 0.030 limit.</>} Predictions cluster between 40% and 60%: few drafts are lopsided enough to say more.</p>
              {!mid?.reliability && <p className="msg">The calibration points are recorded from the next model release on. This version's report has the error figure only.</p>}
            </div>
            {mid?.reliability && <Calibration bins={mid.reliability} />}
          </div>
        </section>

        <section id="limits">
          <h2>Limitations</h2>
          <ol className="lim">
            <li>The draft moves win chance by a few percentage points. Player skill, lanes and the game itself decide the rest.</li>
            <li>Trained on ranked All Pick. Other modes get a notice; turbo and unranked games are refused.</li>
            <li>All skill brackets are pooled. A pick that works in high brackets may not work in yours.</li>
            <li>Rare hero pairs have few games behind them; suggestions resting on them are marked low confidence.</li>
            <li>Item builds, roles played and timings are not inputs. Only the heroes and, when known, the side.</li>
          </ol>
        </section>
      </article>
    </div>
  )
}
