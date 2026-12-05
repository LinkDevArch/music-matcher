import { ArrowDown, ArrowDownToLine, ArrowUpRight, Bookmark, Check, ChevronDown, Disc3, ListMusic, Play, Plus, Radio, Search } from 'lucide-react'
import { Fragment, useState } from 'react'
import { durationLabel, trackKey } from '../../shared/music'
import type { Generation, Match, Track } from '../../shared/music'
import { Cover, listeningUrl } from './MusicUI'
import { TrackPreview } from './TrackPreview'

const FIRST_PAGE = 6
const focusHeadings = { general: 'AFINIDAD GENERAL', rhythm: 'AFINIDAD RÍTMICA', sound: 'AFINIDAD SONORA' }

export function Results({ result, savedKeys, playlistSaved, onSaveAll, onToggle, busy }: {
  result?: Generation
  savedKeys: Set<string>
  playlistSaved: boolean
  onSaveAll: () => void
  onToggle: (match: Match) => void
  busy: boolean
}) {
  const [expanded, setExpanded] = useState<{ id: string; panel: 'why' | 'preview' }>()
  const [visible, setVisible] = useState(FIRST_PAGE)
  const { matches = [], seeds = [], limit = 0, notices = [], albumSuggestions = [], relatedSuggestions = [], appliedFocus } = result ?? {}
  const saveable = matches.length > 0 && !playlistSaved
  const title = seeds.length === 1 ? seeds[0].title : `${seeds.length} referencias`

  return <section id="results" className="results" aria-labelledby="results-title" aria-busy={busy}>
    <div className="results-heading">
      <div>
        {appliedFocus && <div className="kicker results-kicker"><span />{focusHeadings[appliedFocus]}</div>}
        <h2 id="results-title">En sintonía<span>.</span></h2>
        {result && <p>Selección a partir de <strong>{title}</strong></p>}
      </div>
      <button type="button" className="outline-button save-button" disabled={!saveable || busy} onClick={onSaveAll}>
        {matches.length > 0 && !saveable ? <Check size={16} /> : <Bookmark size={16} />}
        {matches.length > 0 && !saveable ? 'Guardada' : 'Guardar playlist'}
      </button>
    </div>
    {notices.length > 0 && <ul className="notices">{notices.map(notice => <li key={notice}>{notice}</li>)}</ul>}
    <div className="record-list">
      <div className="record-list-top">
        <span><ListMusic size={17} /> <strong>{result ? `${matches.length} ${matches.length === 1 ? 'coincidencia' : 'coincidencias'}` : 'Tu selección'}</strong></span>
        <span className="threshold"><span className="threshold-dot" /> AFINIDAD ≥ 90 %</span>
      </div>
      {matches.length > 0 ? <table>
        <thead><tr>
          <th className="index-cell" scope="col">#</th>
          <th scope="col">Canción</th>
          <th className="match-cell" scope="col">Afinidad</th>
          <th className="duration-cell" scope="col">Duración</th>
          <th className="actions-cell" scope="col"><span className="visually-hidden">Acciones</span></th>
        </tr></thead>
        <tbody>
          {matches.slice(0, visible).map((match, index) => {
            const { track, score } = match
            const isExpanded = expanded?.id === track.id
            const showWhy = isExpanded && expanded.panel === 'why'
            const showPreview = isExpanded && expanded.panel === 'preview'
            const saved = savedKeys.has(trackKey(track))
            const detail = `match-detail-${index}`
            return <Fragment key={track.id}>
              <tr className={isExpanded ? 'selected-row' : ''}>
                <td className="index-cell">{String(index + 1).padStart(2, '0')}</td>
                <td>
                  <div className="table-track"><Cover track={track} lookup /><span><strong>{track.title}</strong><small>{track.artist}</small></span></div>
                </td>
                <td className="match-cell">
                  <button className="match-button" type="button" aria-expanded={showWhy} aria-controls={showWhy ? detail : undefined}
                    aria-label={`Ver por qué se recomendó ${track.title}, ${score} % de afinidad`}
                    onClick={() => setExpanded(showWhy ? undefined : { id: track.id, panel: 'why' })}>
                    <span>{score}%</span><ChevronDown size={13} />
                  </button>
                </td>
                <td className="duration-cell">{durationLabel(track.duration)}</td>
                <td className="actions-cell"><div className="track-actions">
                  <button type="button" className={`icon-button play-button ${showPreview ? 'preview-open' : ''}`}
                    aria-label={`Preescuchar ${track.title}`} title="Preescucha de hasta 30 segundos"
                    aria-expanded={showPreview} aria-controls={showPreview ? detail : undefined}
                    onClick={() => setExpanded(showPreview ? undefined : { id: track.id, panel: 'preview' })}>
                    <Play size={15} />
                  </button>
                  <button type="button" className={`icon-button add-button ${saved ? 'is-saved' : ''}`}
                    onClick={() => onToggle(match)} aria-pressed={saved}
                    aria-label={saved ? `Quitar ${track.title} de mi colección` : `Añadir ${track.title} a mi colección`}>
                    {saved ? <Check size={18} /> : <Plus size={18} />}
                  </button>
                </div></td>
              </tr>
              {isExpanded && <tr className="detail-row" id={detail}><td colSpan={5}>
                {showPreview ? <TrackPreview track={track} /> : <div className="match-detail">
                  <div>
                    <strong>Por qué encaja con {match.reference.title}</strong>
                    <ul>{match.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
                    <p>{match.sources.join(' · ')} · Cobertura {match.coverage} %</p>
                  </div>
                  <button type="button" className="text-button"
                    onClick={() => setExpanded({ id: track.id, panel: 'preview' })}>Preescuchar <Play size={14} /></button>
                </div>}
              </td></tr>}
            </Fragment>
          })}
        </tbody>
      </table> : <div className="empty-state">
        {result ? <Radio size={37} strokeWidth={1.6} /> : <Search size={33} strokeWidth={1.6} />}
        <h3>{busy ? 'Consultando las fuentes…' : result ? 'Sin coincidencias al 90 %' : 'Elige una referencia'}</h3>
        {!busy && <p>{result ? (result.compared ? `Comparamos ${result.compared} candidatas.`
          : 'Las fuentes disponibles no aportaron datos suficientes para calcular la afinidad.')
          : 'Busca una canción o importa una playlist para empezar.'}</p>}
      </div>}
      {matches.length > 0 && <div className="record-list-bottom">
        <span>{matches.length} de {limit} temas · {result?.compared} candidatas comparadas</span>
        {visible < matches.length && <button type="button" className="text-button" onClick={() => setVisible(matches.length)}>Ver todos <ArrowDown size={15} /></button>}
      </div>}
    </div>
    {matches.length > 0 && <p className="results-note"><Disc3 size={16} /> Selecciona un porcentaje para saber por qué encaja cada canción.</p>}
    {relatedSuggestions.length > 0 && <section className="album-suggestions" aria-labelledby="related-suggestions-title">
      <h3 id="related-suggestions-title">Artistas relacionados</h3>
      <p>Sugerencias de ListenBrainz sin puntuación de afinidad.</p>
      <ul className="record-list related-suggestions">{relatedSuggestions.map(track => <li key={track.id}>
        <div><strong>{track.title}</strong><small>{track.artist}</small></div>
        <a className="icon-button" href={listeningUrl(track)} target="_blank" rel="noreferrer" aria-label={`Buscar ${track.title} en YouTube Music`}><ArrowUpRight size={17} /></a>
      </li>)}</ul>
    </section>}
    {albumSuggestions.length > 0 && <section className="album-suggestions" aria-labelledby="album-suggestions-title">
      <h3 id="album-suggestions-title">Más del mismo álbum</h3>
      <p>Canciones verificadas en iTunes, sin puntuación de afinidad.</p>
      <div className="record-list">{albumSuggestions.map(({ reference, title: album, tracks }) =>
        <details className="suggested-album" key={reference.id} open={albumSuggestions.length === 1}>
          <summary><Disc3 size={18} /> <strong>{album}</strong> <small>{reference.artist}</small></summary>
          <ul>{tracks.map(track => <li key={track.id}>
            <span>{track.title}</span>
            <a className="icon-button" href={listeningUrl(track)} target="_blank" rel="noreferrer" aria-label={`Buscar ${track.title} en YouTube Music`}><ArrowUpRight size={17} /></a>
          </li>)}</ul>
        </details>)}</div>
    </section>}
  </section>
}

export interface SavedTrack {
  track: Track
  score: number
  catalog?: 'demo' | 'live'
}

export interface SavedPlaylist {
  id: string
  name: string
  tracks: SavedTrack[]
}

function csvCell(value: string | number) {
  const text = String(value)
  const safe = /^[=+\-@\t\r\n]/.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}

function exportList(name: string, tracks: SavedTrack[]) {
  const rows = [['Título', 'Artista', 'Afinidad', 'Catálogo'], ...tracks.map(item => [
    item.track.title, item.track.artist, item.score, item.catalog === 'demo' ? 'Ejemplo anterior' : 'En vivo',
  ])]
  const blob = new Blob(['\uFEFF', rows.map(row => row.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${name.replace(/[^\p{L}\p{N} -]/gu, '').trim() || 'MusicMatcher'}.csv`
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function Collection({ tracks, playlists, onRemove, onDiscover }: {
  tracks: SavedTrack[]
  playlists: SavedPlaylist[]
  onRemove: (match: SavedTrack) => void
  onDiscover: () => void
}) {
  return <section className="collection" aria-labelledby="collection-title">
    <div className="results-heading">
      <div><div className="kicker results-kicker"><span /> TUS HALLAZGOS</div><h2 id="collection-title">Mi colección<span>.</span></h2>
        <p>{playlists.length} {playlists.length === 1 ? 'playlist' : 'playlists'} · {tracks.length} {tracks.length === 1 ? 'canción guardada' : 'canciones guardadas'}</p></div>
      {tracks.length > 0 && <button type="button" className="outline-button" onClick={() => exportList('MusicMatcher - Mi colección', tracks)}><ArrowDownToLine size={17} /> Descargar colección</button>}
    </div>
    {!!playlists.length && <div className="saved-playlists">
      {playlists.map(playlist => <details className="saved-playlist" key={playlist.id}>
        <summary><ListMusic size={20} /><strong>{playlist.name}</strong><span>{playlist.tracks.length} temas</span><ChevronDown size={17} /></summary>
        <div className="saved-playlist-body">
          <ol>{playlist.tracks.map(({ track }) => <li key={track.id}><strong>{track.title}</strong> · {track.artist}</li>)}</ol>
          <button type="button" className="outline-button" onClick={() => exportList(playlist.name, playlist.tracks)}><ArrowDownToLine size={16} /> Descargar playlist</button>
        </div>
      </details>)}
    </div>}
    <div className="record-list">
      {tracks.length ? <ul className="collection-tracks">{tracks.map(item => {
        const { track, score, catalog } = item
        return <li key={trackKey(track)}>
          <Cover track={track} lookup /><span><strong>{track.title}</strong><small>{track.artist}{catalog === 'demo' ? ' · Ejemplo anterior' : ''}</small></span>
          <span className="score-label">{score}%</span>
          <a className="icon-button" href={listeningUrl(track)} target="_blank" rel="noreferrer" aria-label={`Escuchar ${track.title}`}><ArrowUpRight size={18} /></a>
          <button type="button" className="icon-button is-saved" onClick={() => onRemove(item)} aria-label={`Quitar ${track.title}`}><Check size={18} /></button>
        </li>
      })}</ul> : <div className="empty-state"><Bookmark size={37} strokeWidth={1.6} /><h3>Todavía no hay canciones guardadas</h3>
        <p>Añade tus coincidencias favoritas desde Descubrir.</p>
        <button type="button" className="primary-button" onClick={onDiscover}>Descubrir música <ArrowUpRight size={16} /></button>
      </div>}
    </div>
  </section>
}
