import { LoaderCircle, Upload } from 'lucide-react'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { parsePlaylist } from '../../shared/import'
import type { Track, TrackQuery } from '../../shared/music'
import { api } from '../api'
import { Modal } from './MusicUI'

export function ImportDialog({ onImport, onClose }: {
  onImport: (tracks: Track[]) => void
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [found, setFound] = useState<{ tracks: Track[]; unresolved: TrackQuery[] }>()

  async function submit(event: FormEvent) {
    event.preventDefault()
    const queries = parsePlaylist(text)
    if (!queries.length) {
      setError('Añade al menos una canción en el formato Artista - Canción.')
      return
    }

    setError('')
    setBusy(true)
    try {
      const result = await api.resolve(queries)
      if (!result.unresolved.length) onImport(result.tracks)
      else setFound(result)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'La importación se interrumpió. Inténtalo de nuevo.')
    } finally {
      setBusy(false)
    }
  }

  return <Modal title="Importar una playlist" onClose={onClose}>
    <p>Sube un CSV, M3U o TXT, o pega una canción por línea en formato <strong>Artista - Canción</strong>.</p>
    <form className="import-form" onSubmit={submit}>
      <label className="file-button"><Upload size={17} /> Elegir archivo
        <input type="file" accept=".csv,.tsv,.m3u,.m3u8,.txt,text/plain,text/csv" onChange={async event => {
          const file = event.target.files?.[0]
          if (!file) return
          if (file.size > 250_000) {
            setError('El archivo debe pesar menos de 250 KB.')
            return
          }
          try {
            setText(await file.text()); setError(''); setFound(undefined)
          } catch {
            setError('No se pudo leer el archivo.')
          }
        }} />
      </label>
      <textarea aria-label="Canciones de la playlist" rows={5} maxLength={250_000}
        placeholder={'Beach House - Space Song\nMazzy Star - Fade Into You'} value={text}
        onChange={event => { setText(event.target.value); setFound(undefined) }} />
      {error && <p className="error-message" role="alert">{error}</p>}
      {found && <div className="import-summary" role="status">
        <strong>{found.tracks.length} encontradas · {found.unresolved.length} sin identificar</strong>
        <ul>{found.unresolved.map((query, index) => <li key={index}>{query.artist && `${query.artist} · `}{query.title}</li>)}</ul>
      </div>}
      {found?.tracks.length
        ? <button className="primary-button" type="button" onClick={() => onImport(found.tracks)}>Usar las canciones encontradas</button>
        : <button className="primary-button" disabled={busy || !text.trim()} type="submit">
          {busy && <LoaderCircle size={17} className="spinner" />}{busy ? 'Identificando canciones…' : 'Identificar canciones'}
        </button>}
    </form>
  </Modal>
}
