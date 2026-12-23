import { useEffect, useState } from 'react'
import { getItems, getTimings, itemIcon, minutes, popularItems } from '../builds.js'

/** A suggested hero's usual mid-game items: when players buy them and how often those players win. */
export default function UsualItems({ hero }) {
  const [top, setTop] = useState(null)
  useEffect(() => {
    let live = true
    Promise.all([getItems(), getTimings(hero)])
      .then(([items, rows]) => live && setTop(popularItems(rows, items).map((t) => ({ ...t, name: items.byKey[t.key].name }))))
      .catch(() => live && setTop([])) // OpenDota down: the card simply goes without
    return () => { live = false }
  }, [hero])
  if (!top) return <span className="usual" aria-hidden="true" />
  if (!top.length) return null
  return (
    <span className="usual">
      <span className="ul">Usual items</span>
      {top.map((t) => (
        <span key={t.key} className="ui" title={`Players who bought ${t.name} in ${minutes(t.window)}: ${t.games.toLocaleString('en')} games`}>
          <img src={itemIcon(t.key)} alt="" width="24" height="18" loading="lazy" />
          {t.name} <span className="ut">{minutes(t.window)}</span>
          {t.few ? <span className="ut">too few games</span> : <span className="ut"><b>{Math.round(100 * t.rate)}%</b> won</span>}
        </span>
      ))}
    </span>
  )
}
