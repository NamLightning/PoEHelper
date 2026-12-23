// Small local copies of GGG artwork from PoE Wiki. Original URLs are recorded in
// public/portraits/sources.json; no tree data or remote lookup is needed at runtime.
const poe1Classes = [
  'Marauder', 'Ranger', 'Witch', 'Duelist', 'Templar', 'Shadow', 'Scion',
  'Juggernaut', 'Berserker', 'Chieftain', 'Warden', 'Deadeye', 'Pathfinder',
  'Occultist', 'Elementalist', 'Necromancer', 'Slayer', 'Gladiator', 'Champion',
  'Inquisitor', 'Hierophant', 'Guardian', 'Assassin', 'Trickster', 'Saboteur', 'Ascendant',
]

export const CLASS_PORTRAITS = Object.freeze({
  poe1: Object.freeze({
    ...Object.fromEntries(poe1Classes.map(name => [name.toLowerCase(), `/portraits/${name.toLowerCase()}.png`])),
    // The wiki redirects the retired Raider avatar to its replacement, Warden.
    raider: '/portraits/warden.png',
  }),
  poe2: Object.freeze({}),
})

export function getClassPortrait(className, game = 'poe1') {
  if (typeof className !== 'string' || typeof game !== 'string') return ''
  const normalizedGame = game.trim().toLowerCase()
  if (!Object.hasOwn(CLASS_PORTRAITS, normalizedGame)) return ''
  const portraits = CLASS_PORTRAITS[normalizedGame]
  const name = className.trim().toLowerCase()
  return portraits && Object.hasOwn(portraits, name) ? portraits[name] : ''
}
