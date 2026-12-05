import { ArrowUpRight, AudioLines, Bookmark, CircleHelp, Compass, Disc3 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { MAX_TRACKS, trackKey, uniqueTracks } from '../shared/music'
import type { Focus, Generation, Track } from '../shared/music'
import { api } from './api'
import { Builder } from './components/Builder'
import type { InputMode } from './components/Builder'
import { ImportDialog } from './components/ImportDialog'
import { Brand, Modal } from './components/MusicUI'
import { Collection, Results } from './components/Results'
import type { SavedPlaylist, SavedTrack } from './components/Results'

const DEFAULT_LIMIT = 25
const STORAGE_KEY = 'musicmatcher.collection.v1'
type Library = { tracks: SavedTrack[]; playlists: SavedPlaylist[] }

function readLibrary(): Library {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (Array.isArray(value?.tracks) && Array.isArray(value?.playlists)) return value
  } catch {
    // A fresh collection is available if the browser storage cannot be read.
  }
  return { tracks: [], playlists: [] }
}

export default function App() {
  const [page, setPage] = useState<'discover' | 'collection'>('discover')
  const [mode, setMode] = useState<InputMode>('song')
  const [focus, setFocus] = useState<Focus>('general')
  const [seeds, setSeeds] = useState<Track[]>([])
  const [limit, setLimit] = useState(DEFAULT_LIMIT)
  const [result, setResult] = useState<Generation>()
  const [run, setRun] = useState(0)
  const [library, setLibrary] = useState(readLibrary)
  const [modal, setModal] = useState<'help' | 'import'>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(library))
    } catch {
      setMessage('El navegador no pudo conservar la colección al cerrar esta página.')
    }
  }, [library])

  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => setMessage(''), 4200)
    return () => window.clearTimeout(timer)
  }, [message])

  function changePage(next: typeof page) {
    setPage(next)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }

  function changeMode(next: InputMode) {
    setMode(next)
    if (next === 'song') setSeeds(current => current.slice(0, 1))
  }

  function addSeed(track: Track) {
    setSeeds(current => mode === 'song' ? [track] : uniqueTracks([...current, track]).slice(0, MAX_TRACKS))
    setError('')
  }

  async function generate() {
    if (!seeds.length || busy) return
    setBusy(true)
    setError('')
    try {
      const generated = await api.generate(seeds, focus, limit)
      setResult(generated)
      setRun(current => current + 1)
      if (window.matchMedia('(max-width: 820px)').matches) {
        const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
        document.getElementById('results')?.scrollIntoView({ behavior, block: 'start' })
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No pudimos generar la selección.')
    } finally {
      setBusy(false)
    }
  }

  function toggleTrack(item: SavedTrack) {
    const key = trackKey(item.track)
    const removing = library.tracks.some(saved => trackKey(saved.track) === key)
    setLibrary(current => ({
      ...current,
      tracks: removing ? current.tracks.filter(saved => trackKey(saved.track) !== key)
        : [...current.tracks, item],
    }))
    setMessage(removing ? 'Canción retirada de tu colección.' : 'Canción añadida a tu colección.')
  }

  function savePlaylist() {
    if (!result?.matches.length) return
    const tracks = result.matches.map(({ track, score }) => ({ track, score }))
    const playlist = {
      id: globalThis.crypto?.randomUUID?.() ?? String(Date.now()),
      name: result.seeds.length === 1 ? `En sintonía con ${result.seeds[0].title}` : 'En sintonía · Mezcla de referencias',
      tracks,
    }
    setLibrary(current => {
      const existing = new Set(current.tracks.map(item => trackKey(item.track)))
      return {
        tracks: [...current.tracks, ...tracks.filter(item => !existing.has(trackKey(item.track)))],
        playlists: [playlist, ...current.playlists],
      }
    })
    setMessage('Playlist guardada en tu colección.')
  }

  const savedKeys = new Set(library.tracks.map(item => trackKey(item.track)))
  const playlistKey = result?.matches.map(({ track }) => trackKey(track)).join('\n')
  const playlistSaved = library.playlists.some(playlist => playlist.tracks.map(({ track }) => trackKey(track)).join('\n') === playlistKey)

  return <>
    <header className="site-header">
      <div className="frame header-inner">
        <a className="home-link" href="#inicio" aria-label="MusicMatcher, inicio" onClick={event => { event.preventDefault(); changePage('discover') }}><Brand /></a>
        <nav aria-label="Menú principal">
          <button type="button" className={page === 'discover' ? 'active' : ''} aria-current={page === 'discover' ? 'page' : undefined} onClick={() => changePage('discover')}>
            <Compass size={17} /><span>Descubrir</span>
          </button>
          <button type="button" className={page === 'collection' ? 'active' : ''} aria-current={page === 'collection' ? 'page' : undefined} onClick={() => changePage('collection')}>
            <Bookmark size={17} /><span>Mi colección</span>
            {library.tracks.length > 0 && <span className="nav-count">{library.tracks.length}</span>}
          </button>
          <button type="button" className="help-button" aria-label="Cómo funciona" title="Cómo funciona" onClick={() => setModal('help')}><CircleHelp size={21} /></button>
        </nav>
      </div>
    </header>

    <main id="inicio" className="frame">
      {page === 'discover' ? <>
        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-art" aria-hidden="true"></div>
          <div className="hero-text">
            <span className="kicker hero-kicker"><AudioLines size={17} /> PLAYLISTS POR AFINIDAD</span>
            <h1 id="hero-title">Encuentra tu <br />frecuencia<span>.</span></h1>
            <p>Empieza con una canción que te gusta y encuentra más música en la misma sintonía.</p>
          </div>
          <div className="hero-sticker"><strong>90<span>%+</span></strong><span>AFINIDAD</span></div>
        </section>

        <div className="workbench">
          <div>
            <Builder mode={mode} focus={focus} seeds={seeds} limit={limit} busy={busy}
              onMode={changeMode} onFocus={setFocus} onLimit={setLimit}
              onAdd={addSeed} onRemove={id => setSeeds(current => current.filter(track => track.id !== id))}
              onImport={() => setModal('import')} onGenerate={generate} />
            {error && <p className="builder-status error-message" role="alert">{error}</p>}
          </div>
          <Results key={run} result={result} busy={busy} savedKeys={savedKeys} playlistSaved={playlistSaved} onSaveAll={savePlaylist}
            onToggle={match => toggleTrack({ track: match.track, score: match.score })} />
        </div>
      </> : <Collection tracks={library.tracks} playlists={library.playlists} onRemove={toggleTrack} onDiscover={() => changePage('discover')} />}
    </main>

    <footer className="site-footer"><div className="frame footer-inner">
      <div><Disc3 size={19} /> <strong>MusicMatcher</strong></div>
      <div className="source-links"><span>Fuentes</span>
        <a href="https://musicbrainz.org/" target="_blank" rel="noreferrer">MusicBrainz</a>
        <a href="https://listenbrainz.org/" target="_blank" rel="noreferrer">ListenBrainz</a>
        <a href="https://www.last.fm/" target="_blank" rel="noreferrer">Last.fm</a>
        <a href="https://acousticbrainz.org/" target="_blank" rel="noreferrer">AcousticBrainz</a>
        <a href="https://getsongbpm.com/" target="_blank" rel="noreferrer">GetSongBPM <ArrowUpRight size={12} /></a>
      </div>
    </div></footer>

    {!!message && <div className="toast" role="status"><Bookmark size={17} />{message}</div>}
    {modal === 'import' && <ImportDialog onClose={() => setModal(undefined)} onImport={tracks => {
      setSeeds(uniqueTracks(tracks).slice(0, MAX_TRACKS))
      setModal(undefined)
      setError('')
      setMessage(`${tracks.length} canciones importadas como referencia.`)
    }} />}
    {modal === 'help' && <Modal title="Cómo se calcula la afinidad" onClose={() => setModal(undefined)}>
      <p>MusicMatcher compara cada candidata con tus referencias y conserva su mejor coincidencia. Puedes priorizar la afinidad general, el ritmo o el sonido.</p>
      <dl className="method-list">
        <div><dt>Qué significa 90 %</dt><dd>Es el umbral de la puntuación calculada con las señales disponibles. Si hay menos coincidencias que las que pediste, recibirás una selección más corta.</dd></div>
        <div><dt>Qué datos se usan</dt><dd>Last.fm y ListenBrainz aportan relaciones de escucha. MusicBrainz aporta géneros y, junto con iTunes, identifica grabaciones. AcousticBrainz y GetSongBPM aportan el tempo, el sonido y la tonalidad cuando hay datos.</dd></div>
        <div><dt>Coincidencias generales</dt><dd>Si Ritmo o Sonido no alcanza el umbral, puedes recibir coincidencias por afinidad general. La lista indica el enfoque que se aplicó.</dd></div>
      </dl>
      <button type="button" className="primary-button" onClick={() => setModal(undefined)}>Entendido</button>
    </Modal>}
  </>
}
