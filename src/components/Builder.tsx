import { AudioLines, Disc3, ListMusic, LoaderCircle, Music2, SlidersHorizontal, Sparkles, Upload, X } from 'lucide-react'
import type { Focus, Track } from '../../shared/music'
import { MAX_TRACKS } from '../../shared/music'
import { Cover } from './MusicUI'
import { TrackPicker } from './TrackPicker'

export type InputMode = 'song' | 'mix' | 'playlist'

const modes: { value: InputMode; label: string; icon: typeof Music2 }[] = [
  { value: 'song', label: 'Canción', icon: Music2 },
  { value: 'mix', label: 'Varias', icon: ListMusic },
  { value: 'playlist', label: 'Playlist', icon: Upload },
]

const focuses: { value: Focus; label: string; description: string; icon: typeof Music2 }[] = [
  { value: 'general', label: 'General', description: 'Prioriza género y subgénero. Usa la escucha compartida y el audio como apoyo.', icon: AudioLines },
  { value: 'rhythm', label: 'Ritmo', description: 'Da más peso al tempo y al pulso de las canciones.', icon: SlidersHorizontal },
  { value: 'sound', label: 'Sonido', description: 'Da más peso a la textura y al perfil acústico.', icon: Disc3 },
]

type Props = {
  mode: InputMode
  focus: Focus
  seeds: Track[]
  limit: number
  busy: boolean
  onMode: (mode: InputMode) => void
  onFocus: (focus: Focus) => void
  onLimit: (limit: number) => void
  onAdd: (track: Track) => void
  onRemove: (id: string) => void
  onImport: () => void
  onGenerate: () => void
}

export function Builder(props: Props) {
  const { mode, focus, seeds, limit, busy } = props
  return <section className="builder" id="editor" aria-labelledby="builder-title">
    <div className="builder-heading">
      <div><span className="kicker">EL PUNTO DE PARTIDA</span><h2 id="builder-title">Arma tu mezcla</h2></div>
      <Disc3 size={32} strokeWidth={1.5} aria-hidden="true" />
    </div>

    <div className="builder-body">
      <div className="field-group">
        <span className="field-heading" id="input-label">Elige tu referencia</span>
        <div className="segmented mode-group" role="group" aria-labelledby="input-label">
          {modes.map(({ value, label, icon: Icon }) => <button type="button" key={value}
            aria-pressed={mode === value} onClick={() => props.onMode(value)}>
            <Icon size={15} />{label}
          </button>)}
        </div>
        {mode === 'playlist'
          ? <button type="button" className="import-button" onClick={props.onImport}><Upload size={17} /> Importar lista <span>CSV / M3U / TXT</span></button>
          : <TrackPicker seeds={seeds} onAdd={props.onAdd} />}
        {!!seeds.length && <ul className="seeds" aria-label="Canciones de referencia">
          {seeds.map(track => <li key={track.id} className="seed">
            <Cover track={track} />
            <span className="seed-name"><strong>{track.title}</strong><small>{track.artist}{track.version ? ` · ${track.version}` : ''}</small></span>
            <button type="button" className="icon-button" aria-label={`Quitar ${track.title} de las referencias`} onClick={() => props.onRemove(track.id)}><X size={16} /></button>
          </li>)}
        </ul>}
      </div>

      <div className="field-group">
        <span className="field-heading" id="focus-label">¿Qué quieres priorizar?</span>
        <div className="segmented focus-group" role="group" aria-labelledby="focus-label">
          {focuses.map(({ value, label, icon: Icon }) => <button type="button" key={value}
            aria-pressed={focus === value} onClick={() => props.onFocus(value)}>
            <Icon size={17} />{label}
          </button>)}
        </div>
        <p className="field-hint">{focuses.find(option => option.value === focus)?.description}</p>
      </div>

      <div className="field-group limit-field">
        <div className="field-heading"><label htmlFor="track-limit">Tamaño de la playlist</label><output htmlFor="track-limit">{limit} temas</output></div>
        <input id="track-limit" className="range" type="range" min={1} max={MAX_TRACKS} value={limit}
          style={{ '--range': `${(limit - 1) / (MAX_TRACKS - 1) * 100}%` } as React.CSSProperties}
          onChange={event => props.onLimit(Number(event.target.value))} />
        <div className="range-ends" aria-hidden="true"><span>1</span><span>{MAX_TRACKS}</span></div>
      </div>

      <button type="button" className="primary-button generate-button" disabled={busy || !seeds.length} onClick={props.onGenerate}>
        {busy ? <LoaderCircle size={18} className="spinner" /> : <Sparkles size={18} />}
        {busy ? 'Buscando coincidencias…' : 'Generar playlist'}
      </button>
    </div>
  </section>
}
