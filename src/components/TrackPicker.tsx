import { LoaderCircle, Plus, Search } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { recordingKey } from '../../shared/music'
import type { Track } from '../../shared/music'
import { api } from '../api'
import { Cover } from './MusicUI'

export function TrackPicker({ seeds, onAdd }: {
  seeds: Track[]
  onAdd: (track: Track) => void
}) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [highlighted, setHighlighted] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  const [remote, setRemote] = useState<{ query: string; tracks: Track[]; error?: string }>({ query: '', tracks: [] })
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const listId = useId()
  const term = query.trim()
  const visible = term.length >= 2 && open

  useEffect(() => {
    if (!visible) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      api.search(term, controller.signal).then(
        result => { if (!controller.signal.aborted) setRemote({ query: term, tracks: result.tracks }) },
        error => {
          if (!controller.signal.aborted) setRemote({ query: term, tracks: [], error: error.message })
        },
      )
    }, 290)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [visible, term, attempt])

  const waiting = visible && remote.query !== term
  const options = remote.query === term ? remote.tracks : []
  const picked = new Set(seeds.map(recordingKey))
  const isPicked = (track: Track) => picked.has(recordingKey(track))
  const enabled = options.filter(track => !isPicked(track))
  const activeIndex = options.findIndex(track => track.id === highlighted && !isPicked(track))
  const error = visible && remote.query === term ? remote.error : undefined

  function pick(track: Track) {
    onAdd(track)
    setQuery('')
    setHighlighted(undefined)
    input.current?.focus()
    setOpen(false)
  }

  function move(direction: 1 | -1) {
    setOpen(true)
    if (!enabled.length) return
    const current = enabled.findIndex(track => track.id === highlighted)
    const next = current < 0 ? (direction === 1 ? 0 : enabled.length - 1) : (current + direction + enabled.length) % enabled.length
    const track = enabled[next]
    setHighlighted(track.id)
    const index = options.indexOf(track)
    list.current?.querySelectorAll('[role="option"]')[index]?.scrollIntoView({ block: 'nearest' })
  }

  return <div className="track-picker" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setOpen(false)
      setHighlighted(undefined)
    }
  }}>
    <label className="search-field">
      {waiting ? <LoaderCircle size={17} className="spinner" /> : <Search size={17} />}
      <input ref={input} aria-label="Buscar canción o artista" autoComplete="off" maxLength={180}
        role="combobox" aria-autocomplete="list" aria-expanded={visible}
        aria-controls={visible ? listId : undefined}
        aria-activedescendant={visible && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        placeholder="Canción, artista o ambos" value={query}
        onChange={event => { setQuery(event.target.value); setHighlighted(undefined); setOpen(true) }}
        onFocus={() => setOpen(true)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Escape') {
            setOpen(false)
            setHighlighted(undefined)
          }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            move(event.key === 'ArrowDown' ? 1 : -1)
          }
          if (event.key === 'Enter' && visible) {
            const choice = options[activeIndex] ?? enabled[0]
            if (choice) {
              event.preventDefault()
              pick(choice)
            }
          }
        }}
      />
    </label>
    {visible && <div className="search-results">
      {waiting && <p role="status">Buscando grabaciones…</p>}
      {error && <p role="status">{error} <button type="button" className="text-button" onClick={() => {
        setRemote({ query: '', tracks: [] })
        setAttempt(current => current + 1)
        input.current?.focus()
      }}>Reintentar</button></p>}
      {!waiting && !error && !options.length && <p role="status">No encontramos esa grabación. Prueba con el título y el artista.</p>}
      <div id={listId} ref={list} role="listbox" aria-label="Resultados de búsqueda" aria-busy={waiting}>
        {options.map((track, index) => {
          const selected = isPicked(track)
          return <button type="button" className="search-result" key={track.id}
            tabIndex={-1} role="option" id={`${listId}-${index}`}
            aria-selected={activeIndex === index} aria-disabled={selected || undefined}
            onMouseDown={event => event.preventDefault()}
            onClick={() => { if (!selected) pick(track) }}>
            <Cover track={track} />
            <span><strong>{track.title}</strong><small>{track.artist}{track.version ? ` · ${track.version}` : ''}</small></span>
            {!selected && <Plus size={16} />}
          </button>
        })}
      </div>
    </div>}
  </div>
}
