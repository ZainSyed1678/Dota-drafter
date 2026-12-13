// Backend calls. In dev Vite proxies /api to localhost:8000; in Docker nginx does.
import fallbackHeroes from './heroes_fallback.json'
import colors from './hero_colors.json' // hero id -> [hue, chroma] in oklch, read off each cutout and corrected by eye

const API = import.meta.env.VITE_API_URL || '/api'
const CDN = 'https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react'

async function call(path, body) {
  const res = await fetch(`${API}${path}`, body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : undefined)
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`
    try {
      const j = await res.json()
      detail = j.details?.join('; ') || (typeof j.detail === 'string' ? j.detail : j.detail?.[0]?.msg) || j.message || detail
    } catch { /* not JSON */ }
    throw new Error(detail)
  }
  return res.json()
}

function withImages(h) {
  const s = h.short_name || h.img
  return {
    id: h.id, name: h.name, roles: h.roles || [], attribute: h.attribute, suggestable: h.suggestable !== false,
    portrait: `${CDN}/heroes/${s}.png`, icon: `${CDN}/heroes/icons/${s}.png`,
    cutout: `${CDN}/heroes/crops/${s}.png`, // transparent half-body art, about 140 kB
    color: colors[h.id], // undefined for a hero added since; the banner then uses the team's colour
  }
}

/** Hero list shipped with the app: names and portraits show at once while the API wakes up. */
export const bundledHeroes = fallbackHeroes.map(withImages)

export async function getHeroes() {
  try {
    const list = await call('/heroes')
    if (Array.isArray(list) && list.length && list[0].short_name) return list.map(withImages)
  } catch { /* API asleep or down: the bundled list keeps the grid usable */ }
  return bundledHeroes
}

export const suggest = (draft) => call('/suggest', draft)
export const review = (body) => call('/review', body)
export const modelReport = () => call('/model/report')
