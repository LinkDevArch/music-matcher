import { ArrowUpRight, LoaderCircle } from 'lucide-react'
import type { Track } from '../../shared/music'
import { useTrackMedia } from '../useTrackMedia'
import { listeningUrl } from './MusicUI'

export function TrackPreview({ track }: { track: Track }) {
  const lookup = useTrackMedia(track)
  const media = lookup?.media
  return <div className="track-preview">
    <strong>Preescucha de hasta 30 segundos</strong>
    {!lookup && <p role="status"><LoaderCircle size={15} className="spinner" /> Buscando la preescucha…</p>}
    {media?.album && <p>Álbum <strong>{media.album}</strong></p>}
    {media?.previewUrl && <iframe
      className="preview-player"
      title={`Preescucha de ${track.title} en Deezer`}
      src={media.previewUrl}
      allow="encrypted-media; clipboard-write"
      referrerPolicy="strict-origin-when-cross-origin"
    />}
    {lookup && !media?.previewUrl && <p role="status">
      {lookup.failed ? 'La preescucha no se pudo consultar.' : 'No hay preescucha para esta versión.'}
    </p>}
    {lookup && <a className="preview-link" href={media?.providerUrl ?? listeningUrl(track)} target="_blank" rel="noreferrer">
      {media?.providerUrl ? 'Abrir en Deezer' : 'Buscar en YouTube Music'} <ArrowUpRight size={14} />
    </a>}
  </div>
}
