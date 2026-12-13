import './backdrop.css'

/** The banner behind a hero's cutout: a gradient in the hero's own colour, with a stripe in the team's. `team` is 'r' or 'd'. */
export default function Backdrop({ hero, team }) {
  const [h, c] = hero?.color || []
  return <span className={`bd ${team}`} style={h === undefined ? undefined : { '--h': h, '--c': c }} aria-hidden="true" />
}
