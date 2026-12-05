# MusicMatcher

Aplicación web para descubrir hasta 50 canciones a partir de una grabación, una mezcla de referencias o una playlist importada. Cada resultado muestra su afinidad, la referencia más cercana, las señales usadas y la cobertura disponible. Las playlists se guardan en el navegador y se descargan como CSV.

## Arranque local

Requiere Node.js 22.12 o superior.

```bash
npm ci
npm run dev
```

Abre http://localhost:5173. La búsqueda consulta MusicBrainz, Deezer e iTunes, con Last.fm como fuente adicional. Puedes generar desde MusicBrainz y ListenBrainz sin configurar una clave de Last.fm.

Para ejecutar la compilación de producción:

```bash
npm run build
npm start
```

Express sirve el cliente y la API en el mismo origen. El puerto de producción por defecto es 4174.

## Despliegue en Dokploy

1. Crea una **Application** en Dokploy y vincula el repositorio y la rama que vas a publicar. [Fuentes Git](https://docs.dokploy.com/docs/core/providers)
2. En **Build Type** elige **Dockerfile**, indica `Dockerfile` en **Dockerfile Path** y `.` en **Docker Context Path**. Deja **Docker Build Stage** vacío. La imagen compila y sirve la web y la API en el mismo contenedor. [Configuración de compilación](https://docs.dokploy.com/docs/core/applications/build-type)
3. En **Environment** puedes configurar `MUSICBRAINZ_USER_AGENT` con un contacto y añadir las claves opcionales de los proveedores. Introduce las claves como variables de ejecución. El archivo `.env` queda fuera del repositorio y del contexto de Docker.
4. En **Domains**, configura la ruta `/` y el **Container Port** `4174`. Si tienes dominio propio, apunta su registro DNS `A` a la IP pública del VPS y activa **HTTPS** con **Let's Encrypt**. También puedes generar un dominio temporal HTTP para probar. [Dominio propio](https://docs.dokploy.com/docs/core/domains/others) · [Dominio generado](https://docs.dokploy.com/docs/core/domains/generated)
5. Pulsa **Deploy**. Abre el dominio y verifica que `/api/status` devuelva HTTP 200. Prueba una búsqueda y genera una playlist para comprobar también la conexión con los catálogos en línea.

La aplicación guarda la colección en el navegador y funciona con una aplicación de Dokploy sin base de datos ni volúmenes propios.

## Fuentes y configuración

Copia `.env.example` a `.env` para configurar los proveedores. Configura las claves en ese archivo o en el entorno del servidor.

| Variable | Uso |
| --- | --- |
| `LASTFM_API_KEY` | Afinidad de escucha, etiquetas y descubrimiento mediante [track.getSimilar](https://www.last.fm/es/api/show/track.getSimilar). Desde el 1 de diciembre de 2026 la cuenta titular necesita [Last.fm Pro](https://support.last.fm/t/api-update-pro-will-not-be-required-to-use-scrobbling-methods/121188) para usar esos métodos. |
| `GETSONGBPM_API_KEY` | Enriquecimiento opcional de tempo, tonalidad y descriptores acústicos mediante [GetSongBPM](https://getsongbpm.com/api). |
| `MUSICBRAINZ_USER_AGENT` | Identificación del cliente ante [MusicBrainz](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting). En producción, incluye una URL o correo de contacto en el agente. |
| `PORT` | Puerto del servidor compilado. |
| `HOST` | Interfaz del servidor compilado. Por defecto, `0.0.0.0`. |

[AcousticBrainz](https://acousticbrainz.org/data) se consulta por MBID. Si el identificador elegido no tiene análisis, MusicMatcher consulta en MusicBrainz otras ediciones compatibles por título, artista, versión y duración.

## Buscar grabaciones

Puedes escribir el título, el artista o ambos en cualquier orden. Si una consulta junta el título y el artista, el buscador contrasta esos campos por separado y ordena primero las coincidencias exactas de ambos. Puedes recorrer las sugerencias con ↑ y ↓, añadir la selección con Enter y cerrar la lista con Escape. [Búsqueda de Last.fm](https://www.last.fm/api/show/track.search) · [Búsqueda de MusicBrainz](https://musicbrainz.org/doc/MusicBrainz_API/Search)

## Importar una playlist

Selecciona «Playlist» y sube un CSV con columnas de título y artista, un M3U extendido con entradas `#EXTINF` o un TXT. También puedes pegar las canciones, una por línea, en formato `Artista - Canción`. Se identifican hasta 50 referencias y la interfaz indica cuáles quedaron sin resolver. Los CSV descargados por MusicMatcher se pueden importar de nuevo. Para una playlist de un servicio de streaming, usa su exportación de texto o CSV.

## Afinidad

La búsqueda General consulta el género de la canción, del álbum y del artista en ese orden de prioridad. Usa subgéneros específicos para consultar listas de Last.fm y amplía la búsqueda con canciones de artistas relacionados y con el vecindario de escucha. Cada candidata se compara con la referencia antes de entrar en la lista. [Métodos de Last.fm](https://www.last.fm/es/api/show/track.getSimilar) · [Búsqueda por etiquetas](https://www.last.fm/api/show/tag.getTopTracks)

Cada candidata se compara individualmente contra las referencias y se conserva la puntuación más alta. Al compartir un porcentaje visible, las pistas se ordenan por la puntuación sin redondear y la evidencia disponible. Cuando hay más coincidencias que espacios y varias referencias tienen resultados válidos, la selección reparte espacios entre ellas. Los pesos de cada comparación se detallan en la tabla.

| Comparación | Afinidad de escucha | Perfil de estilo | Tempo | Perfil sonoro |
| --- | ---: | ---: | ---: | ---: |
| General por escucha | 68 % | 0 % | 17 % | 15 % |
| General por estilo | 0 % | 90 % | 4 % | 6 % |
| Ritmo | 15 % | 0 % | 85 % | 0 % |
| Sonido | 15 % | 0 % | 0 % | 85 % |

General reconoce subgéneros equivalentes y familias afines. Para perfiles procedentes del artista o de una lista por género exige señales de apoyo y descarta familias principales incompatibles. Compartir únicamente una etiqueta amplia como «jazz» no alcanza el umbral. La comparación por género pesa 94 % y usa hasta 6 % de perfil sonoro cuando ambas grabaciones tienen datos comparables. Las búsquedas conservan una mezcla de artistas cuando existen alternativas válidas.

La comparación por estilo usa la similitud coseno de las etiquetas de cada canción, ponderadas a partir de su frecuencia en Last.fm. Se agrupan las variantes equivalentes y se requieren al menos dos etiquetas relevantes en común. Cuando Last.fm identifica el mismo álbum del artista para ambas pistas, General puede usar esa coincidencia con un peso del 70 % y la relación de escucha con un peso del 30 %. Este cálculo exige una relación de escucha directa capaz de alcanzar el umbral y descarta comparaciones con señales fuertes de incompatibilidad de estilo o sonido. General conserva la puntuación válida más alta y muestra las señales correspondientes. [Etiquetas de canciones de Last.fm](https://www.last.fm/api/show/track.getTopTags)

La cobertura es la suma de pesos de las señales disponibles para ese par. Se exige al menos 66 % de cobertura. Ritmo requiere tempo para ambas grabaciones y Sonido requiere al menos dos descriptores acústicos compartidos. Si el enfoque elegido no arroja resultados, la aplicación muestra coincidencias generales cuando superan el umbral e indica el cambio de enfoque. El motor calcula la media ponderada de las señales disponibles y solo devuelve puntuaciones desde 90 %, redondeadas hacia abajo para mostrar el porcentaje. El tempo considera equivalencias a medio o doble pulso. La tonalidad se muestra como una pista adicional cuando coincide. El umbral es una regla del motor y carece de calibración contra valoraciones de oyentes. El tamaño final depende de cuántas canciones alcancen ese estándar.

Si Last.fm no aporta candidatas, MusicMatcher usa los subgéneros de MusicBrainz y busca por artista relacionado y subgénero en la radio pública de ListenBrainz. El número de reproducciones y la presencia en la radio sirven para descubrir canciones, y el porcentaje requiere un subgénero corroborado o datos de audio comparables. Cuando hay una relación entre artistas y ambos temas tienen tempo y perfil sonoro, General también puede combinar esas señales con pesos del 40 % y 60 %, respectivamente. Si falta evidencia para puntuar, la interfaz puede mostrar artistas relacionados y pistas verificadas del mismo álbum sin porcentaje. [Radio de ListenBrainz](https://listenbrainz.readthedocs.io/en/latest/users/api/core.html#get--1-lb-radio-artist-(seed_artist_mbid)) · [Consulta de álbumes en iTunes](https://developer.apple.com/library/archive/documentation/AudioVideo/Conceptual/iTuneSearchAPI/LookupExamples.html)

## Portadas y preescucha

La lista consulta la portada del álbum a medida que aparecen las canciones en pantalla. El botón de reproducción abre la preescucha de hasta 30 segundos en el reproductor oficial de Deezer cuando el catálogo ofrece esa grabación. Si la búsqueda por canción no encuentra la edición, MusicMatcher comprueba el álbum identificado por Last.fm. El audio se reproduce desde el reproductor del proveedor. [Reproductor oficial de Deezer](https://newsroom-deezer.com/2021/04/deezers-new-embeddable-widget-player-adds-instant-audio-to-any-website/)

## Código y comprobaciones

- `src/` contiene la interfaz en React y TypeScript. Vite integra la API en desarrollo.
- `server/` contiene las rutas Express, la validación de entradas y los adaptadores de los proveedores.
- `shared/` contiene el motor de afinidad, la comparación de etiquetas y la importación.

`npm test` comprueba el umbral, el tempo, la relevancia de las etiquetas, la importación y la integración HTTP con respuestas controladas de los proveedores. `npm run build` comprueba TypeScript y genera los archivos del cliente y del servidor.

## Dirección de arte

La portada panorámica y las 16 miniaturas de [public/art](public/art) se crearon con la herramienta integrada de ImageGen. Las miniaturas se conservan para las listas guardadas antes de retirar la sesión de ejemplo.

<details>
<summary>Prompts originales de ImageGen</summary>

**Portada** — Create a single panoramic editorial photo collage image for a Spanish indie record discovery web app, use case stylized-concept. Retro 1970s independent record store underground music zine, warm cream / ochre yellow / black charcoal only. Right side of the composition: striking detailed photographic cutout of a vinyl record at a slight angle, with pale ivory label and concentric grooves, stacked with a pair of old black over-ear studio headphones, dramatic black photocopy halftone textures and torn paper edge coming from upper mid to bottom mid. Yellow paper rectangle and stamped stars as collage accents on right. Strong analog xerox grit and warm paper grain. Left 42% must be almost totally empty solid pale ivory paper texture #f5efe3, because real black lettering will be placed on top independently. Art bleeds off right edge. No lettering, no words, no numerals, no symbols that look like text, no mockup, no borders. Wide cinematic landscape approximately 2.55:1, frame subjects large, vertically center the vinyl on right half. Authentic textured print, direct warm raking studio lighting. Avoid pastel, gradient, polish, generic digital aesthetic.

**Miniaturas** — A perfectly edge-to-edge 4 by 4 contact sheet of 16 DIFFERENT square indie album cover artworks, like real vintage 1970s and 2000s underground records. Make 4 equal columns and 4 equal rows on EXACT cell boundaries, no gutters, no white gaps, no panel frames. Each individual tile is a unique striking miniature artwork, no typography and no lettering anywhere. Top row left to right: 1 sepia blue dreamlike photo of a woman in silhouette by an arch with ochre line, 2 rich rusty red photographic room with a warm window, 3 dark purple grained landscape with a stormy blurred silhouette, 4 blue grey monochrome grayscale water grain. Second row: 5 restrained brown black double exposure portrait, 6 burnt orange and magenta grain with person leaning from a classic car, 7 electric blue and cream analog image with palm silhouette, 8 high contrast black smoky gold circular blur. Third row: 9 desaturated pale green and cream mountains, 10 golden stamped geometric optical collage, 11 pale pink photo of overhead close-up flowers, 12 deep blue stormy clouds coastal dusk. Fourth row: 13 high contrast black and white city photograph, 14 old mustard-gold macro photography, 15 lilac and purple zine collage, 16 dark forest green with orange sun. Each cell has thoughtful album art composition and authentic varied photography, print grain, no mockup no vinyl objects. 1:1 square image made for slicing into UI thumbnails.

</details>
