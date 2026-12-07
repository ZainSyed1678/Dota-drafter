/** Hero name with its minimap icon, as in the in-game scoreboard. */
export default function Hero({ hero, children }) {
  if (!hero) return null
  return (
    <span className="hero">
      <img src={hero.icon} alt="" width="24" height="24" loading="lazy" />
      {hero.name}
      {children}
    </span>
  )
}
