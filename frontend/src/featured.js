// Real ranked matches for the home page, with the review the model gave them and the key hero's art.
import reviews from './featured.json'
import abaddon from './art/abaddon.webp'
import monkeyKing from './art/monkey_king.webp'
import omniknight from './art/omniknight.webp'

const TEXT = {
  9124863117: { label: 'One big pick', art: abaddon, note: "Radiant's last pick was the model's first choice." },
  9124861287: { label: 'An even draft', art: monkeyKing, note: 'No pick moved the estimate by two points. The game decided this one.' },
  9124862817: { label: 'The model got it wrong', art: omniknight, note: 'The model favoured Radiant at 63%. Drafts shift the odds; they do not settle games.' },
}
export const FEATURED = reviews.map((r) => ({ ...r, ...TEXT[r.id] }))
