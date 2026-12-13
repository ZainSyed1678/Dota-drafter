import { useEffect, useState } from 'react'
import { bundledHeroes, getHeroes } from './api.js'
import { HeroesContext, navigate } from './shared.js'
import Review from './pages/Review.jsx'
import Drafter from './pages/Drafter.jsx'
import Research from './pages/Research.jsx'


const PAGES = [['/', 'Review', Review], ['/drafter', 'Drafter', Drafter], ['/research', 'Research', Research]]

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
    const on = () => setLoc({ path: window.location.pathname, search: window.location.search })
    window.addEventListener('popstate', on)
    return () => window.removeEventListener('popstate', on)
  }, [])
  useEffect(() => {
    getHeroes().then((list) => setHeroes(heroState(list)))
  }, [])

  const clean = loc.path.replace(/\/+$/, '') || '/'
  const page = PAGES.find(([p]) => p === clean) || PAGES[0]
  const Page = page[2]
  useEffect(() => { document.title = page[1] === 'Review' ? 'Dota 2 Drafter' : `${page[1]} · Dota 2 Drafter` }, [page])

  return (
    <HeroesContext.Provider value={heroes}>
      <div className="app">
        <header className="top">
          <Link to="/" className="mark">
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><rect x="1" y="1" width="16" height="16" fill="none" stroke="#d4a548" strokeWidth="2" /><path d="M5 12l3-3 2 2 3-5" fill="none" stroke="#ebe6db" strokeWidth="2" /></svg>
            Dota 2 Drafter
          </Link>
          <nav className="nav" aria-label="Main">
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
