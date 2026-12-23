import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { bundledHeroes, getHeroes } from './api.js'
import { HeroesContext, navigate } from './shared.js'
import { useMarker } from './motion.js'
import Review from './pages/Review.jsx'
import Drafter from './pages/Drafter.jsx'
import Findings from './pages/Findings.jsx'
import Play from './pages/Play.jsx'

const PAGES = [['/', 'Review', Review], ['/drafter', 'Drafter', Drafter], ['/play', 'Play', Play], ['/findings', 'Findings', Findings]]

const MOVED = { '/research': '/findings' } // old links keep working
const clean = (path) => { const p = path.replace(/\/+$/, '') || '/'; return MOVED[p] || p }
const pageIndex = (path) => Math.max(0, PAGES.findIndex(([p]) => p === clean(path)))

const heroState = (list) => ({ list, byId: Object.fromEntries(list.map((h) => [h.id, h])) })

function Link({ to, children, ...rest }) {
  return (
    <a href={to} {...rest} onClick={(e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
      e.preventDefault()
      navigate(to)
    }}>{children}</a>
  )
}

export default function App() {
  const [loc, setLoc] = useState({ path: window.location.pathname, search: window.location.search })
  const [heroes, setHeroes] = useState(() => heroState(bundledHeroes))
  const [slot, setSlot] = useState(null) // page-specific control in the top bar

  useEffect(() => {
    let at = pageIndex(window.location.pathname)
    const on = (e) => {
      const update = () => {
        setLoc({ path: window.location.pathname, search: window.location.search })
        if (!e.isTrusted) window.scrollTo({ top: 0, behavior: 'instant' }) // our own navigate(), not back or forward
      }
      // a hash jump stays on the page; the browser may also have animated a back swipe itself
      const next = pageIndex(window.location.pathname), from = at
      at = next
      if (!document.startViewTransition || e.hasUAVisualTransition || window.location.hash) return update()
      document.documentElement.dataset.go = next > from ? 'right' : next < from ? 'left' : 'same'
      document.startViewTransition(() => flushSync(update)).ready.catch(() => { /* skipped: the page still updated */ })
    }
    window.addEventListener('popstate', on)
    return () => window.removeEventListener('popstate', on)
  }, [])
  useEffect(() => {
    getHeroes().then((list) => setHeroes(heroState(list)))
  }, [])

  const nav = useMarker()
  const page = PAGES[pageIndex(loc.path)]
  const Page = page[2]
  useEffect(() => { document.title = page[1] === 'Review' ? 'Dota 2 Drafter' : `${page[1] === 'Play' ? 'Beat the model' : page[1]} · Dota 2 Drafter` }, [page])

  return (
    <HeroesContext.Provider value={heroes}>
      <div className="app">
        <header className="top">
          <Link to="/" className="mark">
            <img src="/favicon.svg" alt="" width="32" height="32" />
            Dota 2 Drafter
          </Link>
          <nav className="nav" aria-label="Main" ref={nav}>
            {PAGES.map(([p, label]) => (
              <Link key={p} to={p} aria-current={page[0] === p ? 'page' : undefined}>{label}</Link>
            ))}
          </nav>
          <div className="top-slot">{slot}</div>
        </header>
        <main className="page"><Page setSlot={setSlot} search={loc.search} /></main>
        <footer className="foot">
          <span>Fan project, not affiliated with Valve. Hero images © Valve.</span>
          <span>The draft moves win chance by a few points; the game decides the rest.</span>
        </footer>
      </div>
    </HeroesContext.Provider>
  )
}
