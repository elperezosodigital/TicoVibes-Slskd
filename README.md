# TicoVibes slskd

Scripts del server TicoVibes (Windows 11, PowerShell 5.1).

| Carpeta | Qué hay |
|---|---|
| `app-listas/` | **TicoVibes Listas**, la página para el celular (puerto 8765). En el server va en `C:\TicoVibes\recursos\soulseek-movil` |
| `slskd/` | Instalación y arranque de slskd (puerto 5030 web, 50300 Soulseek) |
| `p2p/` | Instalación de **AirDC++** (Direct Connect, web 5600), **qBittorrent** (torrents, web 8095) **aMule** (eMule, web 4713) y **Prowlarr** (buscador de torrents, web 9696) para buscar también en esas redes desde TicoVibes Listas |
| `biblioteca-musica/` | Scripts para ordenar, revisar y etiquetar la música |

Reglas:
- Aquí **no** van claves: ni `slskd-cred.xml` ni `slskd.yml` (están en `.gitignore`).
- Las descargas manuales requieren confirmación. La acción explícita **Deezer: bajar toda la lista** inicia un trabajo automático, con coincidencia exacta de artista y título.
- Los `.ps1` se guardan en UTF-8 con BOM y fin de línea CRLF (PowerShell 5.1 los necesita así).

## TicoVibes Listas: cómo está armado el servidor

- La tarea **"TicoVibes Listas"** arranca `servidor.ps1`. Ese archivo lee la clave guardada de slskd y arranca **`servidor.js` con Node**. Si Node se cierra, lo vuelve a abrir.
- Si en el server no hay Node, `servidor.ps1` usa el respaldo en PowerShell, **`servidor-ps.ps1`**.
- Las búsquedas van a una **fila** en el servidor: hasta 400 esperando, 3 arrancando a la vez y como mucho 30 por minuto, para que Soulseek no las frene. Si una canción ya se buscó en las últimas 6 horas, se reusan los resultados.
- `vigilante.ps1` revisa cada 5 minutos que la página conteste con su contenido. Si no contesta dos veces seguidas, la reinicia.

## Otras redes (AirDC++, qBittorrent, aMule)

- `app-listas/p2p.js` agrega las rutas `/api/p2p/...` al servidor. Cada red tiene su propia fila: AirDC++ 1 búsqueda a la vez con 6 s entre una y otra (los hubs echan a quien busca mucho), qBittorrent 2 a la vez, aMule 1 a la vez.
- En la pestaña **Buscar** aparecen botones Todas / Soulseek / DC++ / Torrents / eMule (solo si alguna está instalada). **Todas** (la de siempre) busca en todas las redes listas a la vez y une todo en una sola lista ordenada por calidad; cada resultado dice de qué red es y aparece apenas llega. Las lupas de las listas siguen usando Soulseek.
- Las descargas manuales usan resultados de una búsqueda y dos toques. El botón de lista completa usa la búsqueda de Deezer y omite nombres que no coinciden.
- Claves: qBittorrent no necesita (desde el mismo server no pide clave). AirDC++ y aMule guardan la suya cifrada en `airdc-cred.xml` y `amule-cred.xml` (DPAPI, solo las lee el usuario de Windows que las guardó), y `servidor.ps1` las pasa a Node. Si no existen, la página sigue igual.
- Versiones oficiales, con la huella SHA256 revisada antes de instalar: AirDC++ 4.30 (airdcpp.net), qBittorrent 5.3.1 (qbittorrent.org), aMule 3.2.0 (amule-org.github.io, trae la API nueva `amuleapi`).
- Descargas en C: (`Downloads\AirDC++`, `Downloads\qBittorrent`, `Downloads\aMule`).
- Para llevarlo al server: pegar `p2p/bajar-p2p.ps1` en la Terminal (Administrador) y después correr cada instalador.
- **Prowlarr** (3.1.0, servicio de Windows en `C:\ProgramData\Prowlarr`) solo busca en los indexadores que Hernán agregue; lo que él escoge se manda a qBittorrent (categoría TicoVibes). Su clave de API se guarda cifrada en `prowlarr-cred.xml`. No se conecta a Lidarr ni a nada automático. `p2p/poner-indexadores.ps1` agrega los indexadores públicos (sin cuenta) que pasan la prueba de Prowlarr y los buscadores oficiales de qBittorrent. `p2p/instalar-flaresolverr.ps1` instala FlareSolverr 3.5.2 en `C:\FlareSolverr` (tarea al encender, solo 127.0.0.1:8191) y lo pone en Prowlarr como proxy con la etiqueta `flaresolverr` para los indexadores con Cloudflare.
- Para evitar la caché de GitHub, el bloque que se pega pone `$env:TV_RAMA` con el commit exacto y `bajar-p2p.ps1` baja todo de ese commit.

## Escuchar y "No era esta" (pestaña Descargas)

- En cada descarga terminada (Soulseek y otras redes) hay **▶ Escuchar**: el servidor (`app-listas/escuchar.js`, `/api/escuchar/`) busca el archivo ya bajado en Soulseek Downloads\complete y Descargas, y la página lo toca y muestra etiquetas, portada, duración, bits y kHz, junto a la canción que se buscaba.
- **No era esta**: muestra la lista de archivos y pide confirmar; los mueve a `Descargas\_No era esta` (nunca borra ni sobrescribe), quita la descarga de la lista y la canción vuelve a Faltan. Ordenar no entra a esa carpeta.
- La página nunca manda rutas: solo ids que el servidor dio, y solo dentro de las carpetas de descargas.

## Estadísticas (engranaje)

- `app-listas/estadisticas.js` agrega `GET /api/estadisticas`. **Solo mira**: no cambia, mueve ni descarga nada.
- **Cuánto de cada lista ya tiene**: compara cada lista con la biblioteca usando la misma regla que la página para "Ya está".
- **Qué red trae más canciones**: lee los registros de Ordenar (`soulseek-movil\ordenar\registro-*.json`; lo deshecho no cuenta) y cuenta la música que entró a la biblioteca según la carpeta de donde salió: Soulseek Downloads → Soulseek; las carpetas de AirDC++, qBittorrent y aMule → DC++, Torrents y eMule.
- Sale en el engranaje de la página, y TicoVibes (el servidor de streaming) lo muestra en *Análisis y estadísticas de música*.

## Identificar la canción que suena (micrófono)

- En **Buscar**, el botón 🎤 graba con el micrófono del celular hasta 13 s y a los 5, 9 y 13 s pregunta qué canción es. Si la reconoce, la muestra arriba ("Está sonando") y la busca de una vez en todas las redes.
- `app-listas/identificar.js` (`POST /api/identificar`): recibe el audio (16 kHz, mono, 16 bits), saca la huella con el mismo método de SongRec y le manda **solo la huella** a Shazam. No guarda el audio ni descarga nada. Se probó que la huella sale igual a la de SongRec (solo cambian unos pocos valores en ±1 por redondeo).
- El celular solo deja usar el micrófono en una dirección **https**. `app-listas/movil-https.ps1` (una vez, en la Terminal del server) activa `tailscale serve`: la página queda también en `https://<server>.<red>.ts.net/`, visible solo en Tailscale. Si se abre la página por http y se toca 🎤, ofrece abrir la dirección segura (`GET /api/identificar/https`).

## Ordenar descargas (pestaña "Ordenar")

Hace lo mismo que la skill `ordenar-descargas-ticovibes`, pero desde el celular. Todo vive en `app-listas/ordenar.js` (rutas `/api/ordenar/...`).

1. **Revisar descargas** solo mira y arma el plan: qué archivo va a dónde. No mueve nada.
2. La página lo muestra por grupos (película, temporada, álbum, sencillos…). Hernán quita la marca de lo que no quiera y toca **Mover** dos veces.
3. El servidor vuelve a revisar cada archivo antes de moverlo (que siga ahí, del mismo tamaño y fecha, y que el destino no exista). Nunca sobrescribe.
4. **Deshacer** devuelve todo lo de la última vez a donde estaba. Cada vez queda un registro en `soulseek-movil\ordenar\registro-<fecha>.json`.

Qué revisa: `Downloads` (menos `qBittorrent\incompleto`; lo que quedó en `Downloads\Movies`, `Downloads\Series` y `recursos\Movies` también pasa a D:) y `Documents\Soulseek Downloads` (nunca `incomplete`). No toca lo que cambió en los últimos 2 minutos, archivos a medias (`.!qB`, `.part`, `.dctmp`…) ni torrents que qBittorrent todavía está bajando.

Dónde pone cada cosa (todo en C:, porque D: está casi lleno). **Solo FLAC y WAV entran a la biblioteca** (los WAV van a `_Nuevos` porque no se les leen etiquetas): MP3, M4A y demás no se mueven y salen en "Para revisar". En Buscar, el filtro es "Solo FLAC y WAV" (en torrents y carpetas, los que lo dicen en el nombre) y los resultados van del de mejor calidad al peor.
| Tipo | Destino |
|---|---|
| Película | `D:\Movies\Título (Año).mkv`, suelta. Si esa película ya está en `D:\Movies`, el archivo va a la raíz de `Downloads` (para que TicoVibes no la tenga dos veces). Si no cabe en D: (deja 5 GB libres), no se toca |
| Serie | `D:\Series\Serie (Año)\Season 01\Serie S01E01.mkv`. Usa el mismo nombre de carpeta si la serie ya existe. Si ese episodio ya está en `D:\Series`, va a la raíz de `Downloads` |
| Subtítulos | Junto a su video, con el idioma (`.es.srt`) |
| Álbum (FLAC/MP3 con etiquetas) | `Music\Artista\Álbum (Año)\NN - Título.flac` (`1-01 - …` si tiene varios discos) + `cover.jpg` (de la carpeta o sacada de la canción) |
| Sencillo | `Music\Artista\Sencillos\Título.flac` (sin `cover.jpg`: la portada va adentro) |
| Música FLAC sin etiquetas, recopilaciones | `Music\_Nuevos\<carpeta>\` tal como viene, para revisarla después |
| Duplicado idéntico bit a bit (SHA256) | `_Duplicados\...` (se mueve, no se borra) |

- El artista se junta con la carpeta que ya existe aunque esté escrito distinto (`Arcangel` → `Arcángel`).
- Si en ese álbum ya hay una pista con el mismo número, o en `Sencillos` una canción con el mismo título, y no es idéntica, **no se toca** y aparece en "Para revisar" (puede ser otra versión: club, remix).
- Solo borra carpetas que quedaron **vacías**, nunca `Downloads`, `Soulseek Downloads`, `complete`, `incomplete` ni las carpetas de qBittorrent, aMule o AirDC++.
- Tope: 1500 archivos por vez. Un plan vale 30 minutos y se usa una sola vez.
- **Varias versiones de la misma pista** (misma posición en el álbum, o mismo título en `Sencillos`, y sin palabras como remix/club/extended/edit que la hagan otra versión): se queda la de mejor calidad (sin pérdida, luego bits, kHz y kbps). La otra se mueve a `_Duplicados`. Si duran más de 10 s distinto, no se toca.
- **Portadas que faltan** (álbumes nuevos o de la biblioteca sin `cover.jpg`, y sencillos FLAC sin imagen adentro): el servidor las busca en iTunes (`country=us`, 1200x1200) y Deezer (`cover_xl`) y la página muestra hasta 4 para escoger (o "Ninguna"). Solo baja imágenes de `mzstatic.com` y `dzcdn.net`. Hasta 40 búsquedas por revisión.
- **Etiquetas (solo FLAC)**: se comparan con iTunes/Deezer y se proponen arreglos seguros: tildes y mayúsculas del título, artista y álbum cuando son el mismo nombre, artista del álbum vacío o "Various Artists", año o número de pista que faltan, separador de artistas `; `, y el mismo nombre que la carpeta del artista (`Arcangel` → `Arcángel`). Nunca cambia una canción por otra distinta.
- Portada adentro y etiquetas: solo se reescriben los bloques de metadatos; el audio se copia tal cual y se verifica con SHA256 que quedó idéntico antes de reemplazar. La cabecera original (sin el audio) se guarda en `C:\TicoVibes\recursos\_Respaldo-portadas\<fecha>\` para poder deshacer; ocupa pocos KB.
- Las etiquetas de MP3/M4A no se cambian (se avisa en "Para revisar").

Para llevarlo al server: `app-listas/actualizar-pagina.ps1` (pega en Terminal Administrador; usa `$env:TV_RAMA` con el commit exacto).

## Buscar y bajar más rápido (pestaña Listas)

La página vive en `www/index.html`; los trabajos que deben sobrevivir al cierre de la app corren en `buscartodas.js`. Las descargas manuales requieren confirmación. En Bajar varias hay **Marcar todas** y se confirma con el segundo toque.

- **🔎 Buscar las N que faltan** (en la tarjeta de arriba): corre **en el server** (`app-listas/buscartodas.js`, `/api/buscartodas/empezar|estado|detener`), así sigue aunque el celular esté apagado o en otra pestaña. La página le manda las que faltan (ella sabe cuáles ya están) y el server las manda en tandas de 5 cada 11 segundos a la fila de Soulseek y a las de las otras redes (si la fila de una red está llena, la búsqueda queda pendiente y el servidor vuelve a intentar). Solo busca, nunca descarga. Se guarda en `soulseek-movil\buscartodas.json`: si el server se reinicia, sigue. Solo se detiene al terminar o con el mismo botón (**Detener**). La página va leyendo lo que el server encontró (4 lecturas a la vez, en cualquier pestaña) y las lupas se ponen verdes solas. Las búsquedas se olvidan a las 6 horas, como las demás.
- **Repasar N**: una canción a la vez con la mejor que encontró. **Bajar la mejor** (dos toques), **Ver otras** (cada una con su ↓ de dos toques) o **Saltar**.
- **Bajar varias**: cada canción con su mejor resultado; se marcan una por una y **Bajar N marcadas** pide la confirmación. Al confirmar, la página manda todas juntas al server (`POST /api/buscartodas/bajar`) y el server las pide una por una: sigue aunque se cierre la app, y el panel se cierra al momento (Hernán, 12 dic). Si alguna no se pudo pedir, vuelve a Falta. Al abrir el modo Deezer, todas las búsquedas de faltantes se envían juntas a `/api/buscartodas/deezer-busquedas`: el servidor las guarda en `deezer-busquedas.json` y las completa aunque cierre la app o cambie de pantalla; al reabrir se recuperan los resultados vigentes, sin repetirlos. Si se reinicia el servidor durante el trabajo, reconstruye las búsquedas con sus nuevas ids. Este trabajo solo busca; sigue siendo necesario marcar y confirmar para bajar. Arriba se escoge **Deezer / 24 bits / 16 bits** (se recuerda en `tv-va-bits`): 24 bits = lo dice el archivo o el nombre; 16 bits = lo dice el archivo o el nombre, o FLAC/WAV de 44,1–48 kHz sin decir bits. Si una canción no tiene de esa clase sale apagada con la mejor que hay, y no se puede marcar (no se cambia sola por otra).
- **⬇ Deezer: bajar toda la lista**: procesa todas las canciones en el servidor, incluso si se cierra la app; solo pide pistas FLAC cuyo artista y título coinciden con los de la lista (ignorando solo tildes, mayúsculas y espacios repetidos). Muestra progreso y omitidas, permite detenerlo y guarda el trabajo para reanudar tras un reinicio. Las tareas aceptadas se siguen en **Descargas** mediante la cola de Deezer; Ordenar y Escuchar incluyen su carpeta local.
- **↻ Probar la siguiente mejor** (Descargas): si una descarga falla (u otra red dice que no tiene fuentes), pide la siguiente de la misma búsqueda. El primer toque dice cuál va a pedir.
- Lo que ya se intentó para cada canción se guarda en el celular (`tv-probadas`, 14 días) para no volver a ofrecerlo. Lo que la revisión automática apartó tampoco se ofrece.

## Rapidez y pruebas de aguante (19 dic 2026)

- El servidor contesta **solo lo que cambió**: cada respuesta lleva una marca (ETag) y, si el celular ya tiene eso mismo, le llegan 0 bytes (304). Lo demás viaja comprimido (brotli o gzip). De la lista de descargas de Soulseek se manda solo lo que la página lee, se pide a slskd una vez por segundo aunque haya varios celulares, y mientras algo se baja se mandan solo los renglones que avanzaron. Las conexiones con slskd y con las otras redes se reusan.
- La página pinta **solo los renglones que cambiaron** y no pide nada con la pantalla apagada (lo pedido sigue su curso en el server igual).
- Lo que cambia algo (guardar listas, pedir o quitar descargas) solo se acepta desde la propia página, desde un programa (la app TicoVibes) o desde una dirección de la casa o de Tailscale.
- `app-listas/pruebas/` (no se instala en el server; todo corre con un slskd de mentira en una carpeta temporal):
  - `node busquedas-segundo-plano.js` — comprueba que la búsqueda múltiple Deezer y la espera por redes saturadas siguen sin el cliente, recuperan el trabajo y nunca piden descargas automáticamente.
  - `node romper.js [carpeta]` — 35 maneras de romper el servidor (pedidos mal hechos, slskd caído o colgado, archivos dañados, 3000 pedidos a la vez…).
  - `node romper-pagina.js <página> <falso slskd>` — 7 maneras de romper la página en un navegador de verdad.
  - `node medir.js <página> [falso slskd]` y `node medir-pagina.js <página>` — peso y tiempo de cada cosa, y datos y procesador que gasta la página abierta.
  - `node igual-que-antes.js <anterior> <nueva> <falso slskd>` — comprueba que la página nueva muestra exactamente lo mismo que la anterior.

### Revisión de rendimiento y seguridad (29 dic 2026)

- Las listas grandes se indexan una vez y muestran inicialmente 150 filas, con **Mostrar más**. **Marcar todas** sigue incluyendo todas las canciones elegibles, incluso las que no se han pintado.
- La lista aparece sin esperar a la biblioteca ni a las redes externas. El servidor comparte consultas, lecturas y compresiones concurrentes, limita las respuestas externas y persiste los trabajos aceptados antes de responder. Las tareas ya aceptadas continúan sin el móvil.
- El acceso HTTP requiere LAN, loopback o Tailscale; se verifica el Host y el Origin exacto (incluido el puerto). Solo se confía en cabeceras de proxy desde loopback. Si se usa un alias DNS propio (incluido MagicDNS directo), agregar el nombre exacto, sin esquema ni puerto, a `TV_HOSTS_PERMITIDOS` (separar varios con comas). No exponer el servicio por Internet: sigue siendo un servicio para una red privada de confianza, no autenticación individual.
- El respaldo PowerShell recibe protecciones de red equivalentes; instalar su archivo actualizado si se usa (el actualizador web está pensado para Node).
- Pruebas locales sin servicios reales: desde la raíz del repo, `node app-listas/pruebas/robustez.js` y `node app-listas/pruebas/busquedas-segundo-plano.js`. Ver [reporte de la revisión](REPORTE-ROBUSTEZ-2026-12-29.md).
