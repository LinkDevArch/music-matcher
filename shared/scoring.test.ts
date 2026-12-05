import assert from 'node:assert/strict'
import test from 'node:test'
import { parsePlaylist } from './import.js'
import { trackKey } from './music.js'
import type { Track } from './music.js'
import { rankMatches } from './scoring.js'

const seed: Track = { id: 'seed', title: 'Referencia', artist: 'Banda', bpm: 120 }
const candidate: Track = { id: 'candidate', title: 'Coincidencia', artist: 'Otra banda', bpm: 60 }

test('rejects a score below 90 without rounding it up', () => {
  const input = { seeds: [seed], candidates: [{ ...candidate, bpm: undefined }], focus: 'general' as const, limit: 50 }
  const community = (score: number) => new Map([[seed.id, new Map([[trackKey(candidate), score]])]])
  assert.deepEqual(rankMatches({ ...input, community: community(.8999) }), [])
  assert.equal(rankMatches({ ...input, community: community(.9) })[0].score, 90)
})

test('accepts half-time rhythm and requires evidence of the requested signal', () => {
  const community = new Map([[seed.id, new Map([[trackKey(candidate), .95]])]])
  const input = { seeds: [seed], candidates: [candidate], limit: 50, community }
  assert.equal(rankMatches({ ...input, focus: 'rhythm' })[0].score, 99)
  assert.deepEqual(rankMatches({ ...input, focus: 'sound' }), [])
  assert.equal(rankMatches({ ...input, focus: 'rhythm', community: undefined })[0].score, 100)
})

test('sound uses shared acoustic features and can rank a strong audio match over a popular listening match', () => {
  const reference = { ...seed, sound: { loudness: .9, dynamics: .2 } }
  const strong = { ...candidate, sound: { loudness: .885, dynamics: .21 } }
  const different = { ...candidate, id: 'different', title: 'Different', sound: { loudness: .3, dynamics: .8 } }
  const community = new Map([[seed.id, new Map([[trackKey(strong), .68], [trackKey(different), 1]])]])
  const matches = rankMatches({ seeds: [reference], candidates: [different, strong, seed], focus: 'sound', limit: 50, community })
  assert.deepEqual(matches.map(match => match.track.id), [candidate.id])
  assert.ok(matches[0].score >= 90)
  assert.ok(matches[0].reasons.some(reason => reason.startsWith('Perfil sonoro')))
})

test('imports quoted CSV, extended M3U and text without duplicate references', () => {
  assert.deepEqual(parsePlaylist('\uFEFF"Artist Name(s)","Track Name"\r\n"SZA","Garden, Pt. 1"'), [{ title: 'Garden, Pt. 1', artist: 'SZA' }])
  assert.deepEqual(parsePlaylist('#EXTM3U\n#EXTINF:295,Mazzy Star - Fade Into You\nfile.mp3'), [{ title: 'Fade Into You', artist: 'Mazzy Star' }])
  assert.deepEqual(parsePlaylist('Daft Punk - Get Lucky - Edit\nDaft Punk — Get Lucky - Edit'), [{ title: 'Get Lucky - Edit', artist: 'Daft Punk' }])
  assert.equal(parsePlaylist(Array.from({ length: 60 }, (_, index) => `Track ${index}`).join('\n')).length, 50)
})

test('General accepts a verified style profile and rejects a lone genre label or an unlinked candidate', () => {
  const reference = { id: 'reference', title: 'Reference', artist: 'Original artist' }
  const best = { id: 'best', title: 'Best style', artist: 'Other artist' }
  const generic = { id: 'generic', title: 'Generic genre', artist: 'Generic artist' }
  const unlinked = { id: 'unlinked', title: 'Unlinked style', artist: 'Unlinked artist' }
  const referenceTags = [{ name: 'Hip-Hop', strength: 100 }, { name: 'jazz rap', strength: 22 }]
  const matchTags = [{ name: 'rap', strength: 100 }, { name: 'jazz rap', strength: 25 }]
  const styles = new Map([
    [trackKey(reference), referenceTags],
    [trackKey(best), matchTags],
    [trackKey(generic), [{ name: 'hip hop', strength: 100 }, { name: 'Hip-Hop', strength: 95 }, { name: 'rap', strength: 95 }]],
    [trackKey(unlinked), matchTags],
  ])
  const community = new Map([[reference.id, new Map([[trackKey(best), .22], [trackKey(generic), .30]])]])
  const matches = rankMatches({ seeds: [reference], candidates: [generic, unlinked, best], styles, community, focus: 'general', limit: 25 })
  assert.deepEqual(matches.map(match => match.track.id), [best.id])
  assert.ok(matches[0].score >= 90)
  assert.ok(matches[0].reasons.includes('Etiquetas compartidas: hip hop, jazz rap'))
  assert.ok(!matches[0].reasons.some(reason => reason.startsWith('Afinidad de escucha')))
})

test('a verified album match requires a strong listening relationship', () => {
  const reference: Track = { id: 'reference', title: 'First track', artist: 'Artist' }
  const strong: Track = { id: 'strong', title: 'Close track', artist: 'Artist' }
  const weak: Track = { id: 'weak', title: 'Distant track', artist: 'Artist' }
  const other: Track = { id: 'other', title: 'Other track', artist: 'Different artist' }
  const album = { title: 'Same title', artist: reference.artist }
  const albums = new Map([
    [trackKey(reference), album], [trackKey(strong), album], [trackKey(weak), album],
    [trackKey(other), { ...album, artist: other.artist }],
  ])
  const community = new Map([[reference.id, new Map([
    [trackKey(strong), .80], [trackKey(weak), .60], [trackKey(other), .80],
  ])]])
  const matches = rankMatches({ seeds: [reference], candidates: [strong, weak, other], albums, community, focus: 'general', limit: 25 })
  assert.deepEqual(matches.map(match => match.track.id), [strong.id])
  assert.equal(matches[0].score, 94)
  assert.ok(matches[0].reasons.includes('Álbum compartido en Last.fm: Same title'))
  assert.ok(matches[0].reasons.includes('Afinidad de escucha en Last.fm: 80 %'))
})

test('genre prioritizes album evidence and filters broad labels, incompatible genres and title aliases', () => {
  const reference = { id: 'seed', title: 'Autumn', artist: 'Reference artist' }
  const jazzFunk = { id: 'same', title: 'Warm Blend', artist: 'Related artist' }
  const family = { id: 'family', title: 'Brazilian Blend', artist: 'Another artist' }
  const generic = { id: 'generic', title: 'Jazz Only', artist: 'Generic artist' }
  const wrong = { id: 'wrong', title: 'Post Punk Song', artist: 'Unrelated artist' }
  const alias = { id: 'alias', title: 'Autumn 1971', artist: reference.artist }
  const tags = (...names: string[]) => names.map((name, i) => ({ name, strength: 100 - i * 25 }))
  const genres = new Map([
    [trackKey(reference), { track: [], album: tags('Jazz','Jazz-Funk'), artist: tags('Post-Punk','Jazz') }],
    [trackKey(jazzFunk), { track: [], artist: tags('Jazz','Funk','Jazz Funk') }],
    [trackKey(family), { track: [], album: tags('Samba Jazz','Jazz') }],
    [trackKey(generic), { track: tags('Jazz') }],
    [trackKey(wrong), { track: tags('Post-Punk') }],
    [trackKey(alias), { track: tags('Jazz Funk') }],
  ])
  const candidates = [jazzFunk, family, generic, wrong, alias]
  const community = new Map([[reference.id, new Map([
    [trackKey(generic), .40], [trackKey(wrong), 1], [trackKey(alias), 1],
  ])]])
  const expanded = new Map([[reference.id, new Set(candidates.map(trackKey))]])
  const artistAffinities = new Map([[reference.id, new Map([['related artist', .55]])]])
  const matches = rankMatches({ seeds: [reference], candidates, limit: 25, focus: 'general', community, expanded, genres, artistAffinities })
  assert.deepEqual(matches.map(match => match.track.id), [jazzFunk.id, family.id])
  assert.ok(matches.every(match => match.score >= 90))
  assert.ok(matches[0].reasons.some(reason => reason.includes('álbum de referencia')))
})

test('a minor tag cannot steer a genre match away from the reference recording', () => {
  const seed = { id: 'seed', title: 'Reference', artist: 'Musician' }
  const close = { id: 'close', title: 'Jazz Funk', artist: 'Second musician' }
  const marginal = { id: 'marginal', title: 'Jazz Pop', artist: 'Third musician' }
  const tag = (name: string, strength: number) => ({ name, strength })
  const genres = new Map([
    [trackKey(seed), { track: [], album: [tag('jazz',100), tag('jazz funk',36), tag('jazz pop',5)] }],
    [trackKey(close), { track: [tag('jazz funk',100)] }],
    [trackKey(marginal), { track: [tag('jazz pop',100)] }],
  ])
  const next = rankMatches({
    seeds: [seed], candidates: [marginal, close], limit: 25, focus: 'general', genres,
    expanded: new Map([[seed.id, new Set([trackKey(close), trackKey(marginal)])]]),
  })
  assert.equal(next[0].track.id, close.id)
  assert.ok(next.length === 1 || next[0].score > next[1].score)
})

test('equal displayed scores prefer corroborating evidence over alphabetical order', () => {
  const reference = { id: 'reference', artist: 'Artist', title: 'Reference' }
  const alphabetical = { id: 'a', artist: 'A', title: 'A track' }
  const supported = { id: 'z', artist: 'Z', title: 'Z track' }
  const shared = [{ name: 'dream pop', strength: 100 }, { name: 'shoegaze', strength: 45 }]
  const styles = new Map([reference, alphabetical, supported].map(track => [trackKey(track), shared]))
  const community = new Map([[reference.id, new Map([[trackKey(alphabetical), .11], [trackKey(supported), .67]])]])
  const matches = rankMatches({ seeds: [reference], candidates: [alphabetical, supported], limit: 10, focus: 'general', styles, community })
  assert.equal(matches[0].score, matches[1].score)
  assert.equal(matches[0].track.id, 'z')
})

test('a limited playlist represents distinct references when both have qualifying tracks', () => {
  const first = { id: 'seed-a', artist: 'A', title: 'First reference' }
  const second = { id: 'seed-b', artist: 'B', title: 'Second reference' }
  const candidates = ['one', 'two', 'three', 'four'].map(title => ({ id: title, artist: title, title }))
  const community = new Map([
    [first.id, new Map(candidates.slice(0, 3).map(track => [trackKey(track), .99]))],
    [second.id, new Map([[trackKey(candidates[3]), .91]])],
  ])
  const matches = rankMatches({ seeds: [first, second], candidates, limit: 2, focus: 'general', community })
  assert.deepEqual(matches.map(match => match.reference.id), [first.id, second.id])
  assert.ok(matches.every(match => match.score >= 90))
})
