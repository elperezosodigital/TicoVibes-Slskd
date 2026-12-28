// TicoVibes Listas - ORDENAR (lo mismo que la guia "Como organizo la musica de TicoVibes", pero solo, desde la pagina).
// Pedido (13 dic): "El server debe hacer esto automaticamente al presionar el boton Ordenar ... no quiero carpetas extras.
//   Lo que sirve va a la biblioteca y lo que no a la papelera." y "No quiero carpetas desordenadas con nombres que no tienen
//   sentido y/o carpetas con nombres similares".
// 1) POST /api/ordenar/ahora     -> UN toque: arranca en el server y responde enseguida (202); revisa todo y lo hace (mueve, arregla etiquetas, pone portadas, manda a la Papelera).
//    GET  /api/ordenar/estado    -> cómo va (enCurso, paso) y el resultado de la última vuelta. Sigue aunque se cierre la página.
//    GET  /api/ordenar/plan      -> solo mira (lo mismo, sin hacer nada). POST /api/ordenar/aplicar sigue existiendo.
// 2) POST /api/ordenar/deshacer  -> devuelve a su lugar lo que movio la ultima vez (lo de la Papelera se recupera desde ahi).
// Reglas:
// - Revisa Descargas, Soulseek Downloads y Deezer (NUNCA "incomplete"). Las carpetas de
//   qBittorrent, aMule y AirDC++ estan dentro de Descargas; sus incompletas no se tocan.
// - Peliculas: D:\Movies\Titulo (Ano).mkv, sueltas. Series: D:\Series\Serie (Ano)\Season 01\Serie S01E01.mkv.
//   Pedido (14 dic): "las peliculas si van a D:, si en D: ya existe esa pelicula la deja en la raiz, para que ticovibes no tenga
//   un duplicado" y "lo mismo con las series". Lo que ya esta en D: va a la raiz de Descargas (con su nombre de siempre).
//   Lo que quedo en recursos\Movies, Descargas\Movies y Descargas\Series tambien pasa a D:. Si no cabe en D:, no se toca.
// - La biblioteca de musica es la de TicoVibes (C:\TicoVibes\data\libraries.json, tipo Musica; ej. T:\Music).
//   Solo FLAC y WAV. Artista\Album (Ano)\NN - Titulo.flac + cover.jpg; sencillos en Artista\Sencillos\Titulo.flac con la portada adentro.
//   Recopilaciones (Various Artists) y canciones sueltas van a Sencillos del artista principal. Un duo con album propio: "A & B\Album (Ano)".
// - No se crean carpetas aparte: nada de _Nuevos, _Duplicados ni _No era esta. Lo que no sirve va a la Papelera de Windows:
//   duplicados (identicos o con peor calidad), MP3/AAC bajados por Soulseek o las redes, falsos FLAC (y a la lista Falsos Flac),
//   la cancion equivocada, y los restos (.nfo, .txt, imagenes sueltas) de las carpetas de descarga que quedaron sin musica.
//   Sin etiquetas: primero el nombre "Artista - Titulo" (iTunes/Deezer); si no, se reconoce el audio con Shazam (hasta 20 por vuelta)
//   y se le escriben titulo, artista y ano. Solo lo que ni asi se sabe que es se queda donde esta (pedido: nunca a la Papelera).
// - En la biblioteca: carpetas del mismo artista con nombre parecido ("Ha Ash" / "Ha-Ash", "Rosalia" / "ROSALIA") se juntan en una,
//   igual los albumes repetidos ("OASIS" / "OASIS (2019)") y "Singles" -> "Sencillos". Una carpeta "A, B, C" va al artista principal.
//   Lo que quedo en "_Nuevos" o en "Various Artists" / "Unknown Artist" se vuelve a ubicar por sus etiquetas.
// - Nunca sobrescribe. Entre discos (C: -> T:) se copia, se verifica con SHA256 y recien ahi se borra el original.
// - Portadas que faltan: iTunes (1200x1200) y Deezer; se escoge sola la que coincide con artista y album/cancion (nunca karaoke ni tributo).
//   Album: cover.jpg. Sencillo FLAC: adentro del archivo. Etiquetas (FLAC): se arreglan con iTunes/Deezer.
//   En los dos casos solo se reescribe el bloque de metadatos y se verifica con SHA256 que el audio quedo identico.
// - Antes de pasar una cancion se revisa el audio (verificar.js). Lo claro (falso FLAC, falso hi-res, no es la cancion) va a la
//   Papelera. Las dudosas (cortan cerca de 20 kHz) pasan a la biblioteca, como dice la guia.
// Pedido (18 dic, 7 casos): "(Flac)" y otras etiquetas de formato se quitan del album; "A, B" y "A & B" (solo Sencillos) van al
//   artista principal aunque no tenga carpeta; recopilaciones sin "Various Artists" (3+ artistas, nombre, pista > 50) a Sencillos;
//   nombre oficial del artista en iTunes aunque haya una sola carpeta; etiquetas y portada de los WAV (bloque "id3 ", SHA256 de "data");
//   basura de DJ pool en los titulos; menos de 30 s -> lista "Para revisar" y Papelera; portadas cortadas a la Papelera y se busca otra;
//   cover.png enorme -> cover.jpg; WAV con el RIFF mal hecho se rehace (fmt y data tal cual), el cortado no se toca
//   (lista "Para revisar"); siempre ID3v2.4 sin las marcas de DJ pool (Serato, TBPM, TKEY, COMM...); 10 de las 40 busquedas para la biblioteca.
'use strict';
const fs = require('fs'), fsp = fs.promises, path = require('path'), os = require('os'), crypto = require('crypto'), http = require('http'), https = require('https');
const { pipeline } = require('stream/promises');
const { execFile } = require('child_process');

const E = process.env;
const HOME = E.USERPROFILE || os.homedir();
const DESCARGAS = E.TV_DESCARGAS || path.join(HOME, 'Downloads');
const SOULSEEK = E.TV_SOULSEEK || path.join(HOME, 'Documents', 'Soulseek Downloads');
const DEEZER_DESCARGAS = E.TV_DEEZER_DESCARGAS || 'C:\\Downloads\\Deezer';
const PELIS = E.TV_PELIS || 'C:\\TicoVibes\\recursos\\Movies';
const PELIS_VIEJA = E.TV_PELIS_VIEJA || path.join(DESCARGAS, 'Movies'); // donde iban antes; Ordenar las pasa a PELIS
const SERIES = E.TV_SERIES || path.join(DESCARGAS, 'Series');
const PELIS_D = E.TV_PELIS_D || 'D:\\Movies';
const SERIES_D = E.TV_SERIES_D || 'D:\\Series';
const MUSIC_VIEJA = 'C:\\TicoVibes\\recursos\\Music';
// La biblioteca de musica: la de TicoVibes (la escoge elegirBiblioteca() en cada vuelta). TV_MUSIC la fija (pruebas).
let MUSIC = E.TV_MUSIC || MUSIC_VIEJA;
let NUEVOS = path.join(MUSIC, '_Nuevos'); // de antes: lo que quedo ahi se vuelve a ubicar
const DUPS = E.TV_DUPLICADOS || 'C:\\TicoVibes\\recursos\\_Duplicados'; // de antes: ya no se usa
const ROOT = E.TV_ROOT || 'C:\\TicoVibes\\recursos\\soulseek-movil';
const REGISTROS = path.join(ROOT, 'ordenar');
const QBT = new URL(E.TV_QBT || 'http://127.0.0.1:8095/api/v2');
// Copia de la cabecera (etiquetas) de cada FLAC que se reescribe, para Deshacer. Dentro de la carpeta del programa, no en recursos.
const RESPALDO = E.TV_RESPALDO || path.join(REGISTROS, 'respaldo');
const RESPALDO_VIEJO = 'C:\\TicoVibes\\recursos\\_Respaldo-portadas';
const ITUNES = E.TV_ITUNES || 'https://itunes.apple.com';
const DEEZER = E.TV_DEEZER || 'https://api.deezer.com';
// Solo se bajan imagenes de estos servidores (los de iTunes y Deezer)
const HOSTS_IMG = [/(^|\.)mzstatic\.com$/i, /(^|\.)dzcdn\.net$/i].concat(E.TV_IMG_HOST ? [new RegExp('^' + E.TV_IMG_HOST.replace(/\./g, '\\.') + '$', 'i')] : []);
const MAX_BUSQ = 40;
const MAX_OFICIAL = 120;            // nombres oficiales de artistas que se preguntan a iTunes por vuelta (lo que contesta queda guardado 30 dias)               // portadas que se buscan en internet por cada revision

const ORIGENES = [DESCARGAS, SOULSEEK, PELIS]; // PELIS: lo que quedo en recursos\Movies pasa a D:
// Nunca se entra a estas carpetas
const FUERA = [path.join(SOULSEEK, 'incomplete'), path.join(DESCARGAS, 'qBittorrent', 'incompleto'), MUSIC, DUPS,
  path.join(DESCARGAS, '_No era esta'), path.join(DEEZER_DESCARGAS, 'zips'), path.join(DEEZER_DESCARGAS, 'youtubedl')]; // de antes: lo que se aparto en Descargas (ahora todo va a la Papelera)
// Nunca se borran (aunque queden vacias)
const FIJAS = [DESCARGAS, SOULSEEK, path.join(SOULSEEK, 'complete'), path.join(SOULSEEK, 'incomplete'), PELIS, PELIS_VIEJA, SERIES,
  path.join(DESCARGAS, 'qBittorrent'), path.join(DESCARGAS, 'qBittorrent', 'incompleto'), path.join(DESCARGAS, 'aMule'), path.join(DESCARGAS, 'AirDC++')];
const DESTINOS = [PELIS_D, SERIES_D, PELIS, SERIES, MUSIC]; // PELIS y SERIES: solo para deshacer lo de antes
const MARGEN_D = 5 * 1073741824; // en D: siempre quedan libres al menos 5 GB
// A la raiz de Descargas solo va el video (y su subtitulo) que ya esta en D:
const aRaiz = it => (it.tipo === 'raiz' || it.tipo === 'subtitulo') && mismo(path.dirname(it.a), DESCARGAS);
// Carpetas de las redes (ahi si se limpian restos y carpetas vacias, y un MP3 se manda a la Papelera)
const REDES = [SOULSEEK, path.join(DESCARGAS, 'qBittorrent'), path.join(DESCARGAS, 'aMule'), path.join(DESCARGAS, 'AirDC++')];

const VID = new Set(['.mkv', '.mp4', '.avi', '.m4v', '.mov', '.ts', '.wmv']);
const SUB = new Set(['.srt', '.ass', '.ssa', '.sub', '.vtt']);
const AUD = new Set(['.flac', '.mp3', '.m4a', '.wav', '.aac', '.ogg', '.opus', '.aiff', '.alac']);
const IMG = new Set(['.jpg', '.jpeg', '.png']);
const A_MEDIAS = new Set(['.!qb', '.part', '.crdownload', '.tmp', '.dctmp', '.partial', '.download', '.aria2', '.met']);
const MIN_VIDEO = 150 * 1048576;   // videos mas chicos: muestras o trailers
const RECIENTE = 2 * 60e3;         // cambiado hace menos de 2 min: todavia se esta bajando
const MAX_ARCHIVOS = 20000;        // tope de archivos que se revisan
const MAX_PLAN = 1500;             // tope de cosas que se mueven de una vez
const VIGENCIA = 30 * 60e3;        // un plan sirve por 30 minutos; despues hay que revisar de nuevo

let log = () => {};
// Revision del audio de verificar.js (falsos FLAC, cancion equivocada): la conecta servidor.js con usarVerificar
let verificarUna = null, verificarAhora = null;
// Reconocer una cancion por el audio (Shazam): la conecta servidor.js con usarReconocer. Hasta 20 por vuelta.
let reconocerArchivo = null; const MAX_RECONOCER = 20;
const PRESUPUESTO_REVISION = 150e3; // en un plan se analizan canciones nuevas hasta 150 s; las demas esperan a la proxima vuelta
const lc = s => String(s).toLowerCase();
const mismo = (a, b) => lc(path.resolve(a)) === lc(path.resolve(b));
const dentro = (hijo, padre) => { const h = lc(path.resolve(hijo)), p = lc(path.resolve(padre)); return h === p || h.startsWith(p.endsWith(path.sep) ? p : p + path.sep) };
const esFija = d => FIJAS.some(f => mismo(f, d));
/* Carpetas de descarga que cada programa tenga configuradas (AirDC++, qBittorrent, aMule).
   Si alguna esta fuera de Descargas, tambien se revisa; sus carpetas "a medias" nunca se tocan. */
let carpetasRedes = async () => ({ listas: [], temp: [] });
/* Pedido (8 dic): en Descargas (con sus carpetas de qBittorrent, aMule y AirDC++) Ordenar mueve y arregla canciones, y sigue
   ordenando peliculas y series (con sus subtitulos). Ahi no toca ningun otro archivo: ni imagenes ni restos, y no borra carpetas. */
const SOLO_MUSICA = [DESCARGAS, PELIS, DEEZER_DESCARGAS];
const EN_DESCARGAS = new Set(['album', 'sencillo', 'nuevo', 'duplicado', 'reemplazo', 'etiquetas', 'portada', 'pelicula', 'serie', 'subtitulo', 'noflac', 'resto', 'raiz', 'corta']);
const enRedes = r => REDES.some(d => dentro(r, d) && !mismo(r, d)) || EXTRA_REDES.some(d => dentro(r, d));
// En Descargas solo se tocan canciones, peliculas y series; dentro de las carpetas de las redes tambien sus restos
const soloMusica = r => SOLO_MUSICA.some(d => dentro(r, d)) && !enRedes(r);
let EXTRA_REDES = [];
const ORIGENES_BASE = [...ORIGENES], FUERA_BASE = [...FUERA], FIJAS_BASE = [...FIJAS];
const PROHIBIDAS = () => [MUSIC, ...TODAS_MUSICA, DUPS, PELIS, PELIS_VIEJA, SERIES, PELIS_D, SERIES_D, RESPALDO, ROOT];
/* ---------- la biblioteca de musica ----------
   La de TicoVibes (libraries.json, tipo Musica): servidor.js pasa la lista. Si hay varias, la que tiene mas carpetas de artistas.
   Las otras tambien quedan fuera de lo que se revisa como descarga. */
let bibliotecasTV = async () => [];
let TODAS_MUSICA = [];
async function cuantosArtistas(d) { try { return (await fsp.readdir(d, { withFileTypes: true })).filter(e => e.isDirectory() && !/^[_.]/.test(e.name)).length } catch { return -1 } }
/* Pedido (14 dic): T:\Music quedo en solo lectura (el disco APFS, Hashido) y asi se queda. Una biblioteca donde no se puede
   escribir no sirve de destino: se salta y la musica nueva va a la otra (o a C:\TicoVibes\recursos\Music). Lo que ya esta
   ahi sigue contando como "Ya esta" (Listas lee todas las bibliotecas) y Ordenar nunca entra a revisarla como descarga. */
async function sePuedeEscribir(d) {
  const p = path.join(d, `.tv-prueba-${process.pid}-${Date.now()}`);
  try { await fsp.writeFile(p, ''); } catch { return false }
  try { await fsp.unlink(p) } catch {}
  return true; }
const sinEscritura = new Set();
async function elegirBiblioteca() {
  let todas = []; try { todas = (await bibliotecasTV()) || [] } catch {}
  todas = [...new Set(todas.map(x => path.resolve(String(x))))];
  TODAS_MUSICA = todas;
  if (!E.TV_MUSIC) {
    let mejor = null, n = -1;
    for (const d of todas) {
      const k = await cuantosArtistas(d); if (k < 0 || k <= n) continue;
      if (!(await sePuedeEscribir(d))) { if (!sinEscritura.has(lc(d))) { sinEscritura.add(lc(d)); log(`Ordenar: ${d} está en solo lectura; la música nueva va a otra biblioteca`) } continue }
      sinEscritura.delete(lc(d)); n = k; mejor = d }
    MUSIC = mejor || MUSIC_VIEJA; }
  NUEVOS = path.join(MUSIC, '_Nuevos');
  DESTINOS[2] = MUSIC; FUERA_BASE[4] = MUSIC;
  return MUSIC; }
async function actualizarOrigenes() {
  let c = { listas: [], temp: [] }; try { c = await carpetasRedes() } catch {}
  const extra = [], temp = [];
  // Deezer: origen de archivos locales terminados, no una red de transferencias.
  const dz = path.resolve(DEEZER_DESCARGAS);
  const deezer = !ORIGENES_BASE.some(o => dentro(dz, o) || dentro(o, dz)) &&
    !PROHIBIDAS().some(o => dentro(dz, o) || dentro(o, dz)) &&
    path.parse(dz).root !== dz && !mismo(dz, HOME) && !mismo(dz, path.dirname(HOME)) && await existe(dz) ? [dz] : [];
  for (const { dir } of c.temp || []) temp.push(path.resolve(dir));
  for (const { dir } of c.listas || []) {
    const d = path.resolve(dir);
    if (path.parse(d).root === d || mismo(d, HOME) || mismo(d, path.dirname(HOME))) continue;          // nunca un disco entero ni la carpeta del usuario
    if (PROHIBIDAS().some(x => dentro(d, x) || dentro(x, d))) continue;                                // ni la biblioteca, ni peliculas/series
    if (temp.some(t => dentro(d, t))) continue;
    if ([...ORIGENES_BASE, ...deezer, ...extra].some(o => dentro(d, o))) continue;                                  // ya se revisa (esta dentro de Descargas)
    if ([...ORIGENES_BASE, ...deezer].some(o => dentro(o, d))) continue;
    if (await existe(d)) extra.push(d); }
  ORIGENES.length = 0; ORIGENES.push(...ORIGENES_BASE, ...deezer, ...extra);
  EXTRA_REDES = extra;
  FUERA.length = 0; FUERA.push(...FUERA_BASE, ...TODAS_MUSICA, MUSIC_VIEJA, ...temp);
  FIJAS.length = 0; FIJAS.push(...FIJAS_BASE, DEEZER_DESCARGAS, path.join(DEEZER_DESCARGAS, 'songs'), path.join(DEEZER_DESCARGAS, 'albums'), path.join(DEEZER_DESCARGAS, 'playlists'), ...extra, ...temp);
  return [...deezer, ...extra]; }
const existe = async p => { try { await fsp.lstat(p); return true } catch { return false } };

/* ---------- nombres ---------- */
// Igual que Limpia de la skill: puntos y guiones bajos a espacios, sin caracteres prohibidos, sin basura al inicio/final
const limpia = s => String(s || '').replace(/[._]/g, ' ').replace(/[:*?"<>|/\\]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\-\[\(]+|[\s\-\[\(]+$/g, '');
// Para comparar nombres: sin [..], sin (Ano), sin tildes ni simbolos
const norm = s => String(s || '').replace(/\[[^\]]*\]/g, '').replace(/\((19|20)\d{2}\)/g, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
// Pedido (18 dic): "(Flac)", "[24 bits]", "(96 kHz)", "(Hi-Res)"... no son parte del nombre del album: se quitan al comparar,
// del nombre de la carpeta que queda y de la etiqueta ALBUM. "(CD-1)" no se quita (dice el disco, no el formato).
const FORMATO = /\s*[(\[]\s*(?:flac|wav|mp3|lossless|hi-?res|cd(?!\s*-?\s*\d)|web|\d+\s*-?\s*bits?|\d+(?:[.,]\d+)?\s*khz)\b[^)\]]*[)\]]/gi;
// Pedido (18 dic, F): "(Disc 3)", "(CD1)", "[Disco 2]", "- CD 2" tampoco son parte del nombre: todos los discos van a UNA carpeta
// "Album (Ano)" con DISCNUMBER y archivos "N-NN - Titulo". discoDe() saca el numero de disco del nombre.
const DISCO = /\s*(?:[(\[]\s*(?:disc|disco|disk|cd)\s*-?\s*(\d{1,2})(?:\s*(?:of|de)\s*\d{1,2})?\s*[)\]]|[-–]?\s*\b(?:disc|disco|disk|cd)\s*-?\s*(\d{1,2})\s*$)/gi;
const discoDe = s => { DISCO.lastIndex = 0; const m = DISCO.exec(String(s || '')); DISCO.lastIndex = 0; return m ? +(m[1] || m[2]) : 0 };
const quitaFormato = s => String(s || '').replace(FORMATO, ' ').replace(DISCO, ' ').replace(/\s+/g, ' ').trim();
const conFormato = s => { FORMATO.lastIndex = 0; DISCO.lastIndex = 0; const r = FORMATO.test(String(s || '')) || DISCO.test(String(s || '')); FORMATO.lastIndex = 0; DISCO.lastIndex = 0; return r };
const RESERVADOS = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
function nombreSeguro(s, max = 120) {
  let x = String(s || '').replace(/[\\/:*?"<>|]/g, ' ').replace(/[\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim();
  if (x.length > max) x = x.slice(0, max).trim();
  x = x.replace(/[. ]+$/, '');
  if (RESERVADOS.test(x)) x += '_';
  return x; }

/* ---------- leer etiquetas (solo lectura, sin paquetes) ---------- */
async function leer(fd, pos, n) { const b = Buffer.alloc(n); const { bytesRead } = await fd.read(b, 0, n, pos); return b.subarray(0, bytesRead) }
function ponerEtiqueta(t, k, v) {
  v = String(v || '').replace(/\0+$/, '').trim(); if (!v) return;
  k = k.toUpperCase();
  const m = { TITLE: 'title', ARTIST: 'artist', ALBUMARTIST: 'albumartist', 'ALBUM ARTIST': 'albumartist', ALBUM_ARTIST: 'albumartist', ALBUM: 'album', TRACKNUMBER: 'track', TRACK: 'track',
    DISCNUMBER: 'disc', DISCTOTAL: 'disctotal', TOTALDISCS: 'disctotal', DATE: 'year', YEAR: 'year', ORIGINALDATE: 'year0', COMPILATION: 'compilation',
    RELEASETYPE: 'releasetype', 'MUSICBRAINZ ALBUM TYPE': 'releasetype', MUSICBRAINZ_ALBUMTYPE: 'releasetype' }[k];
  if (m && !t[m]) t[m] = v; }
async function etiquetasFlac(fd, inicio) {
  const t = {}; let pos = inicio + 4;
  for (let i = 0; i < 64; i++) {
    const h = await leer(fd, pos, 4); if (h.length < 4) break;
    const tipo = h[0] & 0x7f, ultimo = h[0] & 0x80, len = h.readUIntBE(1, 3);
    if (tipo === 4 && len < 4 * 1048576) {
      const b = await leer(fd, pos + 4, len); let o = 0;
      const vl = b.readUInt32LE(o); o += 4 + vl; const n = b.readUInt32LE(o); o += 4;
      for (let j = 0; j < n && o + 4 <= b.length; j++) { const l = b.readUInt32LE(o); o += 4; const s = b.toString('utf8', o, o + l); o += l;
        const q = s.indexOf('='); if (q > 0) ponerEtiqueta(t, s.slice(0, q), s.slice(q + 1)); } }
    else if (tipo === 6 && !t.foto) {
      const b = await leer(fd, pos + 4, Math.min(len, 2048)); let o = 0;
      const ptipo = b.readUInt32BE(o); o += 4; const ml = b.readUInt32BE(o); o += 4; const mime = b.toString('latin1', o, o + ml); o += ml;
      const dl = b.readUInt32BE(o); o += 4 + dl + 16; const datos = b.readUInt32BE(o); o += 4;
      if (ptipo === 3 || ptipo === 0) t.foto = { pos: pos + 4 + o, len: datos, mime }; }
    pos += 4 + len; if (ultimo) break; }
  return t; }
const syncsafe = b => (b[0] << 21) | (b[1] << 14) | (b[2] << 7) | b[3];
function texto(b) {
  const enc = b[0], d = b.subarray(1); let s;
  if (enc === 0) s = d.toString('latin1');
  else if (enc === 3) s = d.toString('utf8');
  else if (enc === 1) { if (d[0] === 0xfe && d[1] === 0xff) s = Buffer.from(d.subarray(2)).swap16().toString('utf16le'); else s = d.subarray(d[0] === 0xff ? 2 : 0).toString('utf16le') }
  else if (enc === 2) s = Buffer.from(d.subarray(0, d.length & ~1)).swap16().toString('utf16le');
  else s = d.toString('latin1');
  return s.split('\0').filter(Boolean).join('; '); }
async function etiquetasId3(fd, base = 0) {
  const t = {}; const h = await leer(fd, base, 10);
  if (h.length < 10 || h.toString('latin1', 0, 3) !== 'ID3') return t;
  const ver = h[3], flags = h[4], tam = syncsafe(h.subarray(6, 10));
  if (tam > 16 * 1048576) return t;
  let b = await leer(fd, base + 10, tam); let o = 0;
  const unsync = !!(flags & 0x80);
  if (unsync && ver < 4) { const out = []; for (let i = 0; i < b.length; i++) { out.push(b[i]); if (b[i] === 0xff && b[i + 1] === 0) i++ } b = Buffer.from(out) }
  if (flags & 0x40) o += ver === 4 ? syncsafe(b.subarray(0, 4)) : 4 + b.readUInt32BE(0);
  const MAPA = { TIT2: 'TITLE', TT2: 'TITLE', TPE1: 'ARTIST', TP1: 'ARTIST', TPE2: 'ALBUMARTIST', TP2: 'ALBUMARTIST', TALB: 'ALBUM', TAL: 'ALBUM',
    TRCK: 'TRACKNUMBER', TRK: 'TRACKNUMBER', TPOS: 'DISCNUMBER', TPA: 'DISCNUMBER', TDRC: 'DATE', TYER: 'DATE', TYE: 'DATE', TDOR: 'ORIGINALDATE', TORY: 'ORIGINALDATE',
    TCMP: 'COMPILATION', TCP: 'COMPILATION' };
  const largo = ver === 2 ? 3 : 4, cab = ver === 2 ? 6 : 10;
  while (o + cab <= b.length) {
    const id = b.toString('latin1', o, o + largo); if (!/^[A-Z0-9]+$/.test(id)) break;
    const n = ver === 2 ? b.readUIntBE(o + 3, 3) : ver === 4 ? syncsafe(b.subarray(o + 4, o + 8)) : b.readUInt32BE(o + 4);
    const fflags = ver === 2 ? 0 : b[o + 9];
    const d = b.subarray(o + cab, o + cab + n);
    if (!(ver === 4 && (fflags & 0x0e))) { // sin comprimir/cifrar/unsync por frame
      if (MAPA[id]) ponerEtiqueta(t, MAPA[id], texto(d));
      else if (id === 'TXXX') { const s = texto(d).split('; '); if (s.length >= 2) ponerEtiqueta(t, s[0], s.slice(1).join('; ')) }
      else if ((id === 'APIC' || id === 'PIC') && !t.foto && !unsync) {
        const enc = d[0]; let p = 1, mime;
        if (id === 'PIC') { mime = d.toString('latin1', 1, 4).toUpperCase() === 'PNG' ? 'image/png' : 'image/jpeg'; p = 4 }
        else { const z = d.indexOf(0, 1); mime = d.toString('latin1', 1, z); p = z + 1 }
        const ptipo = d[p]; p++;
        if (enc === 1 || enc === 2) { while (p + 1 < d.length && !(d[p] === 0 && d[p + 1] === 0)) p += 2; p += 2 } else { while (p < d.length && d[p] !== 0) p++; p++ }
        if ((ptipo === 3 || ptipo === 0) && p < d.length && !(flags & 0x40)) t.foto = { pos: base + 10 + o + cab + p, len: d.length - p, mime: /png/i.test(mime) ? 'image/png' : 'image/jpeg' }; } }
    o += cab + n; }
  return t; }
// WAV: etiquetas en el bloque "id3 " (las que pone Mp3tag/foobar) o en LIST/INFO (las de Windows)
async function etiquetasWav(fd) {
  const h = await leer(fd, 0, 12); if (h.length < 12 || h.toString('latin1', 0, 4) !== 'RIFF' || h.toString('latin1', 8, 12) !== 'WAVE') return {};
  let t = {}; const info = {}; let pos = 12;
  for (let i = 0; i < 64; i++) {
    const c = await leer(fd, pos, 8); if (c.length < 8) break;
    const id = c.toString('latin1', 0, 4), len = c.readUInt32LE(4);
    if (/^id3 $/i.test(id) && len < 16 * 1048576) { const x = await etiquetasId3(fd, pos + 8); if (Object.keys(x).length) t = x }
    else if (id === 'LIST' && len < 1048576) { const b = await leer(fd, pos + 8, len);
      if (b.toString('latin1', 0, 4) === 'INFO') for (let o = 4; o + 8 <= b.length;) { const k = b.toString('latin1', o, o + 4), n = b.readUInt32LE(o + 4);
        info[k] = b.subarray(o + 8, o + 8 + n).toString('utf8').replace(/\0+$/, ''); o += 8 + n + (n & 1) } }
    pos += 8 + len + (len & 1); }
  const M = { INAM: 'TITLE', IART: 'ARTIST', IPRD: 'ALBUM', ICRD: 'DATE', ITRK: 'TRACKNUMBER', IPRT: 'TRACKNUMBER' };
  for (const [k, v] of Object.entries(M)) if (info[k]) ponerEtiqueta(t, v, info[k]);
  return t; }
async function etiquetas(ruta) {
  const ext = lc(path.extname(ruta)); if (ext !== '.flac' && ext !== '.mp3' && ext !== '.wav') return {};
  let fd; try {
    fd = await fsp.open(ruta, 'r');
    if (ext === '.mp3') return await etiquetasId3(fd);
    if (ext === '.wav') return await etiquetasWav(fd);
    let inicio = 0; const h = await leer(fd, 0, 10);
    if (h.toString('latin1', 0, 3) === 'ID3') inicio = 10 + syncsafe(h.subarray(6, 10));
    const m = await leer(fd, inicio, 4); if (m.toString('latin1') !== 'fLaC') return {};
    return await etiquetasFlac(fd, inicio);
  } catch { return {} } finally { if (fd) await fd.close().catch(() => {}) } }
const numero = s => { const m = /^\s*(\d{1,3})/.exec(s || ''); return m ? +m[1] : 0 };
const total = s => { const m = /\/\s*(\d{1,3})/.exec(s || ''); return m ? +m[1] : 0 };
const anioDe = s => { const m = /\b((?:19|20)\d{2})\b/.exec(s || ''); return m ? m[1] : '' };
// Artista principal: ALBUMARTIST, o el primero de ARTIST (sin "feat.", ni ";", ni "/", ni ",")
const principal = s => String(s || '').split(/\s*(?:;|\/|,|\s(?:feat\.?|ft\.?|featuring|con)\s)\s*/i)[0].trim();
const VARIOS = /^(various( artists)?|varios( artistas)?|va)$/i;
/* Pedido (18 dic): recopilaciones que no dicen "Various Artists" (traen al cantante como artista del album). Es recopilacion si:
   a) el mismo album (y ano) esta en 3 o mas carpetas de artistas distintos, b) el nombre es de recopilacion, c) la pista pasa de 50.
   Nombres comunes que muchos artistas usan para su propio album ("Greatest Hits", "En Vivo"...) no cuentan para a). */
const RECOP = /\b(top\s?\d+|hits\s?\d{4}|bravo|now\b.*music|future trance|\d{3,4} songs|merenhits|the hits|compilation|recopilaci)/i;
const GENERICOS = new Set(['greatesthits', 'grandesexitos', 'exitos', 'susexitos', 'thebestof', 'bestof', 'lomejorde', 'live', 'envivo', 'unplugged', 'mtvunplugged', 'remixes',
  'christmas', 'navidad', 'deluxe', 'ep', 'demos', 'singles', 'thesingles', 'hits', 'collection', 'thecollection', 'anthology', 'antologia', 'acoustic', 'acustico', 'essentials', 'gold', 'oro']);
const claveRecop = (album, anio) => { const n = norm(quitaFormato(album)); return n && n.length >= 5 && !GENERICOS.has(n) ? n + '|' + (anio || '') : '' };
// "Adele [2011] - Someone Like You {Live}.wav" -> { artista: 'Adele', titulo: 'Someone Like You', anio: '2011' }
function delNombre(nombre) {
  let b = path.basename(nombre, path.extname(nombre)).replace(/_/g, ' ');
  const anio = anioDe((b.match(/[\[(]((?:19|20)\d{2})[\])]/) || [])[1]);
  b = b.replace(/\{[^}]*\}|\[[^\]]*\]/g, ' ').replace(/\((?:19|20)\d{2}\)/g, ' ').replace(/\((?:official|audio|video|lyric|hq|hd|flac|wav)[^)]*\)/ig, ' ')
    .replace(/^\s*\d{1,3}\s*[-.)]\s*/, '').replace(/\s+/g, ' ').trim();
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(b); if (!m) return null;
  const artista = m[1].trim(), titulo = m[2].replace(/\s+[-–—]\s+.*$/, '').trim();
  if (!artista || !titulo || /^\d+$/.test(artista)) return null;
  return { artista, titulo, anio }; }

/* ---------- basura de DJ pool en los titulos (Hernán, 18 dic) ----------
   "138. Gustavo Lima X Chimbala - Balada Boa Vs. Che Che (Ctrv!P Clean) -Rwk 138" -> artista "Gustavo Lima; Chimbala", titulo "Balada Boa Vs. Che Che".
   Se quita: el numero inicial "NNN. ", tonalidad y BPM al final ("9A 89", "Bm 128"), "(... Clean)", "(... Dirty)", "-Rwk 138", "(Intro)",
   "(Quick Hit)", generos entre parentesis ("(Latin, Moombahton)") y el artista repetido al inicio ("Artista - "). */
const POOLS = /^(dream sound media|dj ?pool ?records|djpoolrecords(\.com)?|dj ?city|bpm supreme|club killers|crate connect|late night record pool|zip ?dj|digital dj pool|my ?mp3 ?pool|hyperz|xtendamix|heavy hits|franchise record pool|remix planet|smash vision|direct music service|promo only|ultimix|mixshow tools|dj ?beatbreaker|dj ?pool|record pool|unknown|desconocido)$/i;
const artistaBasura = a => /^\s*\d+\s*$/.test(String(a || '')) || POOLS.test(String(a || '').trim());
// Musica de stock o hecha para videos (no es de un artista que se pueda buscar): se reconoce con Shazam o se queda para revisar
const STOCK = /\b(type beat|lo-?fi|royalty free|no copyright|sound room|gamified|background music|stock music|vintage .*ballad)\b/i;
const GENERO = /^(latin|latin pop|latin house|moombahton|reggaet[oó]n|dembow|house|tech house|deep house|edm|hip[ -]?hop|rap|trap|pop|dance|electro|cumbia|bachata|merengue|salsa|afro|afro ?beats?|afro house|dancehall|r&b|rnb|urbano|urban|club|tropical|bounce|baile funk|funk|brazilian|guaracha|kompa|zouk|amapiano|drill|rock|country|bolero|balada|ballad|soul|jazz|corridos?|regional mexicano|banda|norte[ñn]o)$/i;
function limpiarDJ(titulo, artista) {
  let t = String(titulo || '');
  t = t.replace(/^\s*\d{1,3}\.\s+/, '').replace(/^\s*\d{1,4}\s+-\s+(?=.+\s[-–—]\s)/, '');
  // basura de YouTube: "(Official Video)", "(Video Oficial)", "(Audio Oficial)", "(Lyric Video)", "[2016]"
  t = t.replace(/\s*[(\[]\s*(?:official\s+)?(?:music\s+)?(?:video|audio|lyrics?|lyric\s+video|visuali[sz]er|video\s+oficial|audio\s+oficial|video\s+lyrics?|letra|hd|hq)(?:\s+oficial|\s+official)?\s*[)\]]/gi, ' ')
    .replace(/\s*\[(?:19|20)\d{2}\]/g, ' ');
  t = t.replace(/\s*[(\[][^)\]]*\b(clean|dirty|explicit)\s*[)\]]/gi, ' ')
    .replace(/\s*[(\[]\s*(intro|outro|quick hit|short edit|hook intro|intro edit|acapella intro|acap in|acap out|transition)\s*[)\]]/gi, ' ')
    .replace(/\s*[(\[]\s*\d{2,3}\s*bpm\s*[)\]]/gi, ' ')
    .replace(/\s*[(\[]([^)\]]+)[)\]]/g, (m, x) => x.split(/\s*[,/]\s*/).every(g => GENERO.test(g.trim())) ? ' ' : m);
  for (let i = 0; i < 3; i++) t = t.replace(/\s+-[A-Za-z]{2,5}\s+\d{2,3}\s*$/, '').replace(/\s+(?:\d{1,2}[AB]|[A-G][#b]?m?)\s+\d{2,3}\s*$/, '').replace(/\s+\d{2,3}\s*bpm\s*$/i, '');
  t = t.replace(/\s+/g, ' ').replace(/[\s\-–—]+$/, '').trim();
  const a = String(artista || '').trim();
  // "Artista - Cancion" o "A X Artista - Cancion" con el artista de la cancion adentro: queda solo la cancion
  if (a && !artistaBasura(a)) { const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(t), na = norm(principal(a));
    // "Cosculluela, Nicky Jam - Te Busco" en la carpeta "Cosculluela El Principe": un nombre dentro del otro tambien cuenta (19 dic)
    const igual = p => { const q = norm(p); return q === na || (q.length >= 4 && na.length >= 4 && (q.includes(na) || na.includes(q))) };
    if (m && na && (norm(m[1]) === norm(a) || m[1].split(/\s+(?:x|&|y|and|feat\.?|ft\.?|vs\.?)\s+|\s*[,;]\s*/i).some(igual))) t = m[2].trim() }
  return t; }

/* ---------- hashes ---------- */
function sha256(ruta) { return new Promise((ok, mal) => { const h = crypto.createHash('sha256'); fs.createReadStream(ruta).on('data', c => h.update(c)).on('end', () => ok(h.digest('hex'))).on('error', mal) }) }
async function identicos(a, b) {
  try { const [x, y] = await Promise.all([fsp.stat(a), fsp.stat(b)]); if (x.size !== y.size) return false;
    const [ha, hb] = await Promise.all([sha256(a), sha256(b)]); return ha === hb } catch { return false } }

/* ---------- qBittorrent: que no se toque lo que todavia baja ---------- */
function qbtTorrents() {
  return new Promise(ok => {
    const r = http.get({ host: QBT.hostname, port: QBT.port || 80, path: QBT.pathname.replace(/\/$/, '') + '/torrents/info', timeout: 5000, agent: false }, resp => {
      const ch = []; resp.on('data', c => ch.push(c)); resp.on('end', () => { try { ok(resp.statusCode === 200 ? JSON.parse(Buffer.concat(ch).toString('utf8')) : []) } catch { ok([]) } }); resp.on('error', () => ok([])) });
    r.on('timeout', () => r.destroy()); r.on('error', () => ok([])); }); }

/* ---------- recorrer ---------- */
async function recorrer(dir, out, saltar) {
  if (out.length >= MAX_ARCHIVOS) return;
  if (FUERA.some(f => dentro(dir, f)) || saltar.some(f => dentro(dir, f))) return;
  if (/^dctmp$/i.test(path.basename(dir))) return;
  let ents; try { ents = await fsp.readdir(dir, { withFileTypes: true }) } catch { return }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) { await recorrer(p, out, saltar); continue }
    if (!e.isFile() || saltar.some(f => mismo(f, p))) continue;
    let st; try { st = await fsp.stat(p) } catch { continue }
    out.push({ ruta: p, nombre: e.name, ext: lc(path.extname(e.name)), dir, tam: st.size, mt: st.mtimeMs });
    if (out.length >= MAX_ARCHIVOS) return; } }
async function subcarpetas(d) { try { return (await fsp.readdir(d, { withFileTypes: true })).filter(e => e.isDirectory()).map(e => e.name) } catch { return [] } }
async function archivosDe(d) { try { return (await fsp.readdir(d, { withFileTypes: true })).filter(e => e.isFile()).map(e => e.name) } catch { return [] } }
async function libre(p) { try { const s = await fsp.statfs(p); return Math.round(s.bavail * s.bsize / 1073741824) } catch { return null } }


/* ---------- internet (iTunes y Deezer), desde el server ---------- */
function pedirWeb(url, max, saltos = 2, est = {}) {
  return new Promise(ok => {
    let u; try { u = new URL(url) } catch { return ok(null) }
    const mod = u.protocol === 'https:' ? https : u.protocol === 'http:' ? http : null; if (!mod) return ok(null);
    const r = mod.get(u, { timeout: 10000, headers: { 'User-Agent': 'TicoVibes-Listas', Accept: '*/*' } }, resp => {
      if (resp.statusCode >= 300 && resp.statusCode < 400 && resp.headers.location && saltos > 0) { resp.resume(); return ok(pedirWeb(new URL(resp.headers.location, u).href, max, saltos - 1, est)) }
      est.code = resp.statusCode;
      if (resp.statusCode !== 200) { resp.resume(); return ok(null) }
      const ch = []; let n = 0;
      resp.on('data', c => { n += c.length; if (n > max) { r.destroy(); ok(null) } else ch.push(c) });
      resp.on('end', () => ok({ bytes: Buffer.concat(ch), url: u.href })); resp.on('error', () => ok(null)) });
    r.on('timeout', () => r.destroy()); r.on('error', () => ok(null)); }); }
const jsonCache = new Map();
/* iTunes contesta 403 cuando se le pregunta seguido (probado el 19 dic: 9 de 25 preguntas rapidas fallaron, y aun con 3 s entre una
   y otra fallan algunas). Antes eso se tomaba como "no encontrado". Ahora se le pregunta de a una, con pausa, y si dice 403 o 429
   se espera y se vuelve a preguntar. */
const PAUSA_ITUNES = Number(E.TV_PAUSA_ITUNES || 3000), ESPERA_ITUNES = Number(E.TV_ESPERA_ITUNES || 15000);
let colaItunes = Promise.resolve(), ultimoItunes = 0;
const dormir = ms => new Promise(z => setTimeout(z, ms));
function pedirItunes(url) {
  const turno = colaItunes.then(async () => {
    for (let i = 0; i < 3; i++) {
      const falta = ultimoItunes + PAUSA_ITUNES - Date.now(); if (falta > 0) await dormir(falta);
      ultimoItunes = Date.now(); const est = {};
      const r = await pedirWeb(url, 2 * 1048576, 2, est); if (r) return r;
      if (est.code !== 403 && est.code !== 429) return null;
      await dormir(ESPERA_ITUNES * (i + 1)) }
    return null; });
  colaItunes = turno.catch(() => null); return turno; }
async function jsonWeb(url) {
  const c = jsonCache.get(url); if (c && Date.now() - c.t < 6 * 3600e3) return c.v;
  const r = url.startsWith(ITUNES) ? await pedirItunes(url) : await pedirWeb(url, 2 * 1048576); let v = null; try { v = r ? JSON.parse(r.bytes.toString('utf8')) : null } catch {}
  if (v) { jsonCache.set(url, { t: Date.now(), v }); while (jsonCache.size > 300) jsonCache.delete(jsonCache.keys().next().value) }
  return v; }
const hostImgOk = url => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) && HOSTS_IMG.some(h => h.test(u.hostname)) } catch { return false } };
function tipoImg(b) { if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'; if (b.length > 24 && b.toString('latin1', 1, 4) === 'PNG') return 'image/png'; return null }
function medidas(b) {
  if (tipoImg(b) === 'image/png') return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  let o = 2; while (o + 9 < b.length) { if (b[o] !== 0xff) { o++; continue } const m = b[o + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: b.readUInt16BE(o + 5), w: b.readUInt16BE(o + 7) };
    o += 2 + b.readUInt16BE(o + 2); }
  return { w: 0, h: 0 }; }
const imgCache = new Map();
async function bajarImagen(url) {
  if (!hostImgOk(url)) throw new Error('esa imagen no es de iTunes ni de Deezer');
  if (imgCache.has(url)) return imgCache.get(url);
  const r = await pedirWeb(url, 15 * 1048576);
  if (!r || !hostImgOk(r.url)) throw new Error('no se pudo bajar la portada');
  const mime = tipoImg(r.bytes); if (!mime || r.bytes.length < 10 * 1024) throw new Error('la portada que llegó no es una imagen válida');
  const x = { bytes: r.bytes, mime }; imgCache.set(url, x); while (imgCache.size > 30) imgCache.delete(imgCache.keys().next().value);
  return x; }
const sinFeat = s => String(s || '').replace(/\s*[\(\[](feat\.?|ft\.?|featuring|con|with)\s[^\)\]]*[\)\]]/ig, '').replace(/\s+(feat\.?|ft\.?)\s.*$/i, '');
/* "Escape (2022 Remaster)", "Bangerz (Deluxe Version)", "The Massacre (special edition)": es el mismo album (19 dic: por esto no habia
   portada segura para Journey\Escape (1981) ni 50 Cent\The Massacre). */
const EDICION = /\s*[(\[][^)\]]*\b(remaster(ed)?|deluxe|special|expanded|anniversary|edition|edici[oó]n|version|bonus|explicit|clean)\b[^)\]]*[)\]]/gi;
function puntaje(nA, nB, art, nom) { const a = norm(art), b0 = norm(sinFeat(nom)), b1 = norm(sinFeat(nom).replace(EDICION, '')), sinThe = x => x.replace(/^the(?=.{4})/, '');
  // "The Classic Soundtrack Collection" = "Classic Soundtrack Collection" (19 dic, Henry Mancini)
  const b = b0 && nB && b0 !== nB && (b1 === nB || sinThe(b1) === sinThe(nB)) ? nB : b0; let p = 0;
  if (a && nA && (a === nA || a.includes(nA) || nA.includes(a))) p += 2;
  if (b && nB && b === nB) p += 2; else if (b && nB && (b.startsWith(nB) || nB.startsWith(b))) p += 1.5; else if (b && nB && (b.includes(nB) || nB.includes(b))) p += 1;
  return p; }
// Portadas: hasta 4 opciones {fuente, chica, grande, nombre}, las que mejor coinciden con artista y album (o titulo, si es sencillo)
async function buscarPortadas(artista, album, titulo) {
  // un canal "XVEVO" es el artista X; en un sencillo se busca el titulo sin "(Official Video)", "[2016]", "0878 - Artista - "
  artista = String(artista || '').replace(/\s*vevo$/i, ''); if (titulo) titulo = limpiarDJ(titulo, artista) || titulo;
  // "Sweet Dreams (Are Made of This) (1983 RCA)", "CONFESSIONS II Grindr Edition" (19 dic)
  if (album) album = album.replace(EDICION, '').replace(/\s*\(\s*(?:19|20)\d{2}\b[^)]*\)/g, '').replace(/\s+\S+\s+edition\s*$/i, '').trim() || album;
  const nA = norm(artista), nB = norm(sinFeat(album || titulo)), op = [];
  const q = encodeURIComponent(`${artista} ${sinFeat(album || titulo)}`);
  const it = await jsonWeb(`${ITUNES}/search?country=us&limit=6&entity=${album ? 'album' : 'song'}&term=${q}`);
  for (const x of (it && it.results) || []) if (x.artworkUrl100) op.push({ fuente: 'iTunes', chica: x.artworkUrl100, grande: x.artworkUrl100.replace(/\d+x\d+bb/, '1200x1200bb'),
    nombre: `${x.collectionName || ''}${x.releaseDate ? ' (' + String(x.releaseDate).slice(0, 4) + ')' : ''} · ${x.artistName || ''}`, p: puntaje(nA, nB, x.artistName, album ? x.collectionName : x.trackName) });
  const dz = await jsonWeb(album ? `${DEEZER}/search/album?limit=6&q=${q}` : `${DEEZER}/search?limit=6&q=${q}`);
  for (const x of (dz && dz.data) || []) { const al = album ? x : x.album; if (!al || !al.cover_xl) continue;
    op.push({ fuente: 'Deezer', chica: al.cover_medium || al.cover_xl, grande: al.cover_xl, nombre: `${al.title || ''} · ${(x.artist && x.artist.name) || ''}`, p: puntaje(nA, nB, x.artist && x.artist.name, album ? al.title : x.title) }) }
  const vistas = new Set();
  // Nunca karaoke, tributos, "in the style of" ni covers de otro (salvo que el album se llame asi)
  const MALA = /karaoke|tribute|tributo|in the style of|made famous|originally performed|instrumental version|cover version|lullaby|piano version/i;
  for (const o of op) if (MALA.test(o.nombre) && !MALA.test(album || titulo)) o.p -= 5;
  return op.filter(o => o.p >= 3 && hostImgOk(o.grande) && !vistas.has(o.grande) && vistas.add(o.grande)).sort((a, b) => b.p - a.p).slice(0, 4).map(({ p, ...o }) => Object.assign(o, { segura: p >= 4 })); }
// Datos oficiales de un album: [{disco, pista, titulo, artista}] + artista del album, nombre y ano. Primero iTunes, si no Deezer.
async function datosAlbum(artista, album) {
  const nA = norm(artista), nB = norm(sinFeat(album)), q = encodeURIComponent(`${artista} ${album}`);
  const it = await jsonWeb(`${ITUNES}/search?country=us&limit=8&entity=album&term=${q}`);
  const best = ((it && it.results) || []).map(x => ({ x, p: puntaje(nA, nB, x.artistName, x.collectionName) })).filter(o => o.p >= 4).sort((a, b) => b.p - a.p)[0];
  if (best) {
    const lk = await jsonWeb(`${ITUNES}/lookup?country=us&entity=song&id=${best.x.collectionId}`);
    const ts = ((lk && lk.results) || []).filter(t => t.wrapperType === 'track');
    if (ts.length) return { fuente: 'iTunes', artista: best.x.artistName, album: best.x.collectionName, anio: String(best.x.releaseDate || '').slice(0, 4),
      pistas: ts.map(t => ({ disco: t.discNumber || 1, pista: t.trackNumber, titulo: t.trackName, artista: t.artistName, total: t.trackCount, discos: t.discCount })) }; }
  const dz = await jsonWeb(`${DEEZER}/search/album?limit=8&q=${q}`);
  const bd = ((dz && dz.data) || []).map(x => ({ x, p: puntaje(nA, nB, x.artist && x.artist.name, x.title) })).filter(o => o.p >= 4).sort((a, b) => b.p - a.p)[0];
  if (bd) {
    const al = await jsonWeb(`${DEEZER}/album/${bd.x.id}`);
    const ts = (al && al.tracks && al.tracks.data) || [];
    if (ts.length) return { fuente: 'Deezer', artista: al.artist && al.artist.name, album: al.title, anio: String(al.release_date || '').slice(0, 4),
      pistas: ts.map((t, i) => ({ disco: t.disk_number || 1, pista: t.track_position || i + 1, titulo: t.title, artista: t.artist && t.artist.name, total: ts.length })) }; }
  return null; }
// Datos oficiales de un sencillo: titulo, artista, ano
async function datosSencillo(artista, titulo) {
  const nA = norm(artista), nB = norm(sinFeat(titulo)), q = encodeURIComponent(`${artista} ${sinFeat(titulo)}`);
  const it = await jsonWeb(`${ITUNES}/search?country=us&limit=8&entity=song&term=${q}`);
  const b = ((it && it.results) || []).map(x => ({ x, p: puntaje(nA, nB, x.artistName, x.trackName) })).filter(o => o.p >= 4).sort((a, b) => b.p - a.p)[0];
  if (b) return { fuente: 'iTunes', titulo: b.x.trackName, artista: b.x.artistName, anio: String(b.x.releaseDate || '').slice(0, 4) };
  const dz = await jsonWeb(`${DEEZER}/search?limit=8&q=${q}`);
  const d = ((dz && dz.data) || []).map(x => ({ x, p: puntaje(nA, nB, x.artist && x.artist.name, x.title) })).filter(o => o.p >= 4).sort((a, b) => b.p - a.p)[0];
  if (d) return { fuente: 'Deezer', titulo: d.x.title, artista: d.x.artist && d.x.artist.name, anio: '' };
  return null; }

/* "A & B" / "A x B": ¿es un solo artista (un duo con nombre propio, como "Zion & Lennox") o dos artistas juntos en una cancion?
   Se pregunta a iTunes por ese nombre exacto. Si iTunes no contesta, se dice que si (asi no se separa nada por error). */
const DUO = /^(.+?)\s+(?:&|x)\s+(.+)$/i;
const DUOS_CONOCIDOS = /^(zion|wisin|jesse|simon|hall|angel|alexis|jowell|r\.?k\.?m|baby rasta|chino|plan b|ken-y|magnate|tony dize|hector|nicky jam|lennox)\s+(&|y|and)\s+/i;
async function esUnArtista(n) {
  if (DUOS_CONOCIDOS.test(n) || UNO_SOLO.test(n)) return true;
  const r = await jsonWeb(`${ITUNES}/search?country=us&limit=10&entity=musicArtist&term=${encodeURIComponent(n)}`).catch(() => null);
  if (!r || !Array.isArray(r.results)) return true;
  return r.results.some(x => norm(x.artistName) === norm(n)); }
/* Pedido (18 dic): nombre oficial del artista aunque haya una sola carpeta ("J. Balvin" -> "J Balvin", "Beele" -> "Beéle").
   Se busca en iTunes (country=us). Si iTunes trae uno escrito exactamente como la carpeta, no se cambia. Si no, se acepta:
   - el mismo nombre sin puntos, tildes ni mayusculas (norm igual; "Tito rojas" -> "Tito Rojas"), o
   - (pedido F) el primero de iTunes cuando las palabras de uno estan todas, en orden, dentro del otro, con 2 palabras o mas y hasta
     3 de diferencia: "Banda Sinaloense MS de Sergio Lizárraga" -> "Banda MS de Sergio Lizárraga", "Bob Marley" -> "Bob Marley & The Wailers".
   "conocido" = iTunes conoce a ese artista (sirve para saber si una carpeta es un canal de YouTube y no un artista).
   Se guarda lo que contesto iTunes (30 dias). */
const OFICIALES = path.join(REGISTROS, 'artistas-oficiales.json'); let oficiales = null;
async function cargarOficiales() { if (!oficiales) { try { oficiales = JSON.parse(await fsp.readFile(OFICIALES, 'utf8')) } catch { oficiales = {} } } return oficiales }
async function guardarOficiales() { try { await fsp.mkdir(REGISTROS, { recursive: true }); await fsp.writeFile(OFICIALES + '.tmp', JSON.stringify(oficiales), 'utf8'); await fsp.rename(OFICIALES + '.tmp', OFICIALES) } catch {} }
const palabras = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w && !['and', 'y', 'the'].includes(w));
function contenidas(a, b) { // todas las palabras del mas corto, en orden, dentro del mas largo
  let x = palabras(a), y = palabras(b); if (x.length > y.length) [x, y] = [y, x];
  if (x.length < 2 || y.length - x.length > 3) return false;
  let j = 0; for (const w of y) if (w === x[j]) j++; return j === x.length; }
// { oficial: nombre nuevo o '', conocido } o null si hoy ya no se pregunta (tope por vuelta)
async function artistaInfo(n, cupo) {
  const db = await cargarOficiales(), k = 'v2|' + lc(n), c = db[k];
  if (c && Date.now() - c.t < 30 * 86400e3) return c;
  if (cupo.n <= 0) return null; cupo.n--;
  const r = await jsonWeb(`${ITUNES}/search?country=us&limit=10&entity=musicArtist&term=${encodeURIComponent(n)}`).catch(() => null);
  if (!r || !Array.isArray(r.results)) { cupo.n++; cupo.fallos = (cupo.fallos || 0) + 1; if (cupo.fallos >= 5) cupo.n = 0; return null }
  const nombres = r.results.map(x => String(x.artistName || '').trim()).filter(Boolean);
  const iguales = nombres.filter(x => norm(x) === norm(n));
  let oficial = '';
  if (!nombres.includes(n)) { if (iguales.length) oficial = iguales[0]; else if (nombres[0] && contenidas(n, nombres[0])) oficial = nombres[0] }
  const v = { oficial, conocido: nombres.includes(n) || !!oficial, t: Date.now() };
  db[k] = v; cupo.cambio = true; return v; }

/* Pedido (F): una cancion de la que solo se sabe el titulo (nombre del archivo, o un remix de un canal de YouTube). Se busca el
   titulo exacto en iTunes y Deezer. Con varios artistas posibles se usa el que coincide con las pistas (la carpeta); si no hay
   pista, solo si es uno solo (o el primero, si primero=true). */
async function datosPorTitulo(titulo, pistas, primero) {
  const nT = norm(sinFeat(titulo)); if (nT.length < 4) return null;
  const q = encodeURIComponent(sinFeat(titulo));
  const it = await jsonWeb(`${ITUNES}/search?country=us&limit=25&entity=song&term=${q}`);
  let c = ((it && it.results) || []).filter(x => x.trackName && norm(sinFeat(x.trackName)) === nT)
    .map(x => ({ fuente: 'iTunes', artista: x.artistName, titulo: x.trackName, anio: String(x.releaseDate || '').slice(0, 4), album: x.collectionName || '' }));
  if (!c.length) { const dz = await jsonWeb(`${DEEZER}/search?limit=25&q=${q}`);
    c = ((dz && dz.data) || []).filter(x => x.title && x.artist && norm(sinFeat(x.title)) === nT).map(x => ({ fuente: 'Deezer', artista: x.artist.name, titulo: x.title, anio: '', album: (x.album && x.album.title) || '' })) }
  if (!c.length) return null;
  const h = (pistas || []).map(norm).filter(x => x.length >= 3);
  const conPista = c.find(x => h.some(p => p.includes(norm(principal(x.artista))) || norm(x.artista).includes(p) || norm(x.album).includes(p)));
  if (conPista) return conPista;
  return new Set(c.map(x => norm(x.artista))).size === 1 || primero ? c[0] : null; }
// "Jhayco, Feid & Sech" -> "Jhayco; Feid; Sech" (la guia)
const artistasGuia = a => String(a || '').split(/\s*,\s*|\s+&\s+|\s*;\s*/).map(x => x.trim()).filter(Boolean).join('; ');
const sinParentesis = t => String(t || '').replace(/\s*[(\[][^)\]]*[)\]]/g, '').replace(/\s+-\s+.*$/, '').trim();
const ES_REMIX = /\b(remix|rmx|mix|edit|bootleg|version|versi[oó]n|mashup|flip|rework|cover)\b/i;
// "En La De Ella (Remix House)" en la carpeta "D.D Music": dice remix y no nombra a quien lo hizo
const remixAjeno = (titulo, quien) => /\b(remix|rmx|bootleg|mashup|flip|rework)\b/i.test(titulo || '') && !(' ' + palabras(titulo).join(' ') + ' ').includes(' ' + palabras(quien).join(' ') + ' ');
// Un remix de un canal: el artista es el de la cancion original (lo que dice iTunes) y el titulo lleva "Remix"
async function remixDeCanal(titulo) {
  let o = await datosPorTitulo(titulo, [], true).catch(() => null), original = false;
  if (!o && sinParentesis(titulo) !== titulo) { o = await datosPorTitulo(sinParentesis(titulo), [], true).catch(() => null); original = true }
  if (!o) return null;
  const tit = original ? (ES_REMIX.test(titulo) ? titulo : `${titulo} (Remix)`) : o.titulo;
  return { artista: artistasGuia(o.artista), titulo: tit, portada: original ? sinParentesis(titulo) : o.titulo, anio: o.anio, fuente: o.fuente, enTiendas: !original }; }

// Ano de un album que no lo trae (ni en la carpeta ni en las canciones): iTunes/Deezer. Se guarda (30 dias) aunque no se encuentre.
async function anioAlbum(art, alb, cupo) {
  const db = await cargarOficiales(), k = 'alb|' + lc(art) + '|' + lc(alb), c = db[k];
  if (c && Date.now() - c.t < 30 * 86400e3) return c.anio;
  if (cupo.n <= 0) return ''; cupo.n--;
  const o = await datosAlbum(art, quitaFormato(alb) || alb).catch(() => null);
  const anio = o && /^(19|20)\d{2}$/.test(o.anio || '') ? o.anio : '';
  if (o || anio) { db[k] = { anio, t: Date.now() }; cupo.cambio = true }
  return anio; }

/* Album al que pertenece una cancion (para buscarlo completo desde Listas). Solo consulta iTunes/Deezer. */
const ES_SENCILLO = /\s+-\s+(single|ep)$/i;
async function albumDeCancion(artista, titulo) {
  const nA = norm(artista), nB = norm(sinFeat(titulo)), q = encodeURIComponent(`${artista} ${sinFeat(titulo)}`);
  const it = await jsonWeb(`${ITUNES}/search?country=us&limit=25&entity=song&term=${q}`);
  const cand = ((it && it.results) || []).map(x => ({ x, p: puntaje(nA, nB, x.artistName, x.trackName) })).filter(o => o.p >= 4 && o.x.collectionName);
  // primero un album de verdad (no "- Single"), el de mas canciones
  const alb = cand.filter(o => !ES_SENCILLO.test(o.x.collectionName) && (o.x.trackCount || 0) > 3).sort((a, b) => b.p - a.p || (b.x.trackCount || 0) - (a.x.trackCount || 0))[0];
  if (alb) return { fuente: 'iTunes', album: alb.x.collectionName, artista: alb.x.collectionArtistName || alb.x.artistName, anio: String(alb.x.releaseDate || '').slice(0, 4), pistas: alb.x.trackCount || 0 };
  const dz = await jsonWeb(`${DEEZER}/search?limit=25&q=${q}`);
  const d = ((dz && dz.data) || []).map(x => ({ x, p: puntaje(nA, nB, x.artist && x.artist.name, x.title) })).filter(o => o.p >= 4 && o.x.album && o.x.album.title && norm(o.x.album.title) !== nB).sort((a, b) => b.p - a.p)[0];
  if (d) return { fuente: 'Deezer', album: d.x.album.title, artista: d.x.artist.name, anio: '', pistas: 0 };
  if (cand.length) return { sencillo: true, album: cand[0].x.collectionName.replace(ES_SENCILLO, ''), artista: cand[0].x.artistName };
  return null; }

/* Buscar un album entero desde Buscar: lo que escribio (artista y album) -> hasta 8 albumes de iTunes/Deezer para elegir.
   Solo consulta iTunes/Deezer; no baja nada. Los sencillos ("- Single") quedan al final. */
async function buscarAlbumes(q) {
  const t = encodeURIComponent(q), out = [], vistos = new Set(), nq = norm(q);
  const tapa = u => u ? String(u).replace(/\d+x\d+bb/, '300x300bb') : '';
  const sumar = x => { const k = norm(x.artista) + '|' + norm(String(x.album).replace(ES_SENCILLO, '').replace(/\s*[\(\[][^\)\]]*[\)\]]/g, ''));
    if (!x.album || vistos.has(k)) return; vistos.add(k);
    // que tanto se parece a lo que escribio: artista + album juntos dentro de la busqueda (o al reves)
    const a = norm(x.artista), b = norm(sinFeat(x.album)); x.p = (a && nq.includes(a) ? 2 : 0) + (b && (nq.includes(b) || (a + b).includes(nq) || (b + a).includes(nq)) ? 2 : b && nq.includes(b.slice(0, 6)) ? 1 : 0);
    x.sencillo = ES_SENCILLO.test(x.album) || (x.pistas > 0 && x.pistas <= 3); out.push(x) };
  const it = await jsonWeb(`${ITUNES}/search?country=us&limit=15&entity=album&term=${t}`);
  for (const x of (it && it.results) || []) sumar({ fuente: 'iTunes', album: x.collectionName, artista: x.artistName, anio: String(x.releaseDate || '').slice(0, 4), pistas: x.trackCount || 0, portada: tapa(x.artworkUrl100), explicito: x.collectionExplicitness === 'explicit' });
  if (out.filter(x => !x.sencillo).length < 3) {
    const dz = await jsonWeb(`${DEEZER}/search/album?limit=15&q=${t}`);
    for (const x of (dz && dz.data) || []) sumar({ fuente: 'Deezer', album: x.title, artista: x.artist && x.artist.name, anio: '', pistas: x.nb_tracks || 0, portada: x.cover_medium || '', explicito: !!x.explicit_lyrics }) }
  return out.filter(x => x.p > 0 || out.length <= 8).sort((a, b) => (a.sencillo - b.sencillo) || (b.p - a.p)).slice(0, 8).map(({ p, ...x }) => x); }

/* ---------- cambiar algo ADENTRO de un FLAC sin tocar el audio (como corregir-etiquetas.ps1) ---------- */
async function bloquesFlac(ruta) {
  const fd = await fsp.open(ruta, 'r');
  try {
    const m = await leer(fd, 0, 4); if (m.toString('latin1') !== 'fLaC') throw new Error('no es un FLAC normal (trae algo antes del encabezado)');
    const bloques = []; let pos = 4;
    for (let i = 0; i < 128; i++) {
      const h = await leer(fd, pos, 4); if (h.length < 4) throw new Error('FLAC cortado');
      const tipo = h[0] & 0x7f, len = h.readUIntBE(1, 3);
      bloques.push({ tipo, len, datos: tipo === 1 ? null : await leer(fd, pos + 4, len) });
      pos += 4 + len; if (h[0] & 0x80) return { bloques, audio: pos }; }
    throw new Error('demasiados bloques de metadatos');
  } finally { await fd.close() } }
function sha256Desde(ruta, inicio) { return new Promise((ok, mal) => { const h = crypto.createHash('sha256'); fs.createReadStream(ruta, { start: inicio }).on('data', c => h.update(c)).on('end', () => ok(h.digest('hex'))).on('error', mal) }) }
// cambiar(bloques sin PADDING) -> bloques nuevos. Se escribe una copia, se verifica que el audio quedo identico bit a bit,
// se guarda la CABECERA original (etiquetas e imagenes, sin el audio, que no cambia) en _Respaldo-portadas y recien ahi se reemplaza.
// Para deshacer se junta esa cabecera con el audio actual, verificando antes que el audio sigue siendo el mismo.
async function reescribirFlac(ruta, cambiar) {
  const st0 = await fsp.stat(ruta);
  const { bloques, audio } = await bloquesFlac(ruta);
  if (bloques[0].tipo !== 0) throw new Error('FLAC sin STREAMINFO al inicio');
  const nuevos = cambiar(bloques.filter(b => b.tipo !== 1).map(b => ({ tipo: b.tipo, datos: b.datos }))).concat([{ tipo: 1, datos: Buffer.alloc(4096) }]);
  if (nuevos[0].tipo !== 0 || !nuevos[0].datos.equals(bloques[0].datos)) throw new Error('STREAMINFO cambiado; no se hizo nada');
  const partes = [Buffer.from('fLaC', 'latin1')];
  nuevos.forEach((b, i) => { if (b.datos.length >= 1 << 24) throw new Error('bloque demasiado grande');
    const hh = Buffer.alloc(4); hh[0] = b.tipo | (i === nuevos.length - 1 ? 0x80 : 0); hh.writeUIntBE(b.datos.length, 1, 3); partes.push(hh, b.datos) });
  const tmp = ruta + '.tv-tmp';
  try {
    await fsp.writeFile(tmp, Buffer.concat(partes), { flag: 'wx' });
    await pipeline(fs.createReadStream(ruta, { start: audio }), fs.createWriteStream(tmp, { flags: 'a' }));
    const n = await bloquesFlac(tmp), stT = await fsp.stat(tmp);
    if (!n.bloques[0].datos.equals(bloques[0].datos)) throw new Error('la copia nueva no quedó bien; no se cambió nada');
    if (stT.size - n.audio !== st0.size - audio) throw new Error('el audio de la copia no mide lo mismo; no se cambió nada');
    const [a1, a2] = await Promise.all([sha256Desde(ruta, audio), sha256Desde(tmp, n.audio)]);
    if (a1 !== a2) throw new Error('el audio de la copia no es idéntico; no se cambió nada');
    const st1 = await fsp.stat(ruta); if (st1.size !== st0.size || st1.mtimeMs !== st0.mtimeMs) throw new Error('el archivo cambió mientras se trabajaba');
    const resp = path.join(RESPALDO, fecha(), ...corto(ruta).split('\\')) + '.cabecera';
    await fsp.mkdir(path.dirname(resp), { recursive: true });
    let r = resp, k = 1; while (await existe(r)) r = resp.replace(/\.cabecera$/, `.${k++}.cabecera`);
    const fd = await fsp.open(ruta, 'r'); let cab; try { cab = await leer(fd, 0, audio) } finally { await fd.close() }
    if (cab.length !== audio) throw new Error('no se pudo guardar la copia de las etiquetas');
    await fsp.writeFile(r, cab, { flag: 'wx' });
    await fsp.rename(tmp, ruta);
    return { respaldo: r, sha: a1 };
  } catch (e) { await fsp.unlink(tmp).catch(() => {}); throw e } }
// Devuelve las etiquetas e imagenes de antes (deshacer): cabecera guardada + audio actual, solo si el audio sigue identico
async function restaurarFlac(ruta, respaldo, sha) {
  const cab = await fsp.readFile(respaldo);
  if (cab.toString('latin1', 0, 4) !== 'fLaC') throw new Error('la copia guardada no sirve');
  const { audio } = await bloquesFlac(ruta);
  if (await sha256Desde(ruta, audio) !== sha) throw new Error('el audio cambió desde entonces; no se tocó');
  const tmp = ruta + '.tv-tmp';
  try {
    await fsp.writeFile(tmp, cab, { flag: 'wx' });
    await pipeline(fs.createReadStream(ruta, { start: audio }), fs.createWriteStream(tmp, { flags: 'a' }));
    const n = await bloquesFlac(tmp); if (await sha256Desde(tmp, n.audio) !== sha) throw new Error('la copia no quedó bien; no se tocó');
    await fsp.rename(tmp, ruta);
  } catch (e) { await fsp.unlink(tmp).catch(() => {}); throw e } }
function bloqueImagen(img) {
  const { w, h } = medidas(img.bytes), mime = Buffer.from(img.mime, 'latin1');
  const pic = Buffer.alloc(32 + mime.length + img.bytes.length); let o = 0;
  pic.writeUInt32BE(3, o); o += 4; pic.writeUInt32BE(mime.length, o); o += 4; mime.copy(pic, o); o += mime.length;
  pic.writeUInt32BE(0, o); o += 4; pic.writeUInt32BE(w, o); o += 4; pic.writeUInt32BE(h, o); o += 4; pic.writeUInt32BE(24, o); o += 4; pic.writeUInt32BE(0, o); o += 4;
  pic.writeUInt32BE(img.bytes.length, o); o += 4; img.bytes.copy(pic, o);
  return pic; }
const portadaAdentroFlac = (ruta, img) => reescribirFlac(ruta, bl => { if (bl.some(b => b.tipo === 6)) throw new Error('ya tiene una imagen adentro'); return bl.concat([{ tipo: 6, datos: bloqueImagen(img) }]) });
// cambios: { CLAVE: valorNuevo | null (quitar) }
function etiquetasNuevasFlac(ruta, cambios) {
  return reescribirFlac(ruta, bl => {
    const i = bl.findIndex(b => b.tipo === 4); let vendor = Buffer.from('TicoVibes', 'utf8'), lista = [];
    if (i >= 0) { const b = bl[i].datos; let o = 0; const vl = b.readUInt32LE(o); o += 4; vendor = b.subarray(o, o + vl); o += vl; const n = b.readUInt32LE(o); o += 4;
      for (let j = 0; j < n; j++) { const l = b.readUInt32LE(o); o += 4; lista.push(b.toString('utf8', o, o + l)); o += l } }
    for (const [k, v] of Object.entries(cambios)) {
      const K = k.toUpperCase(), quitar = K === 'ALBUMARTIST' ? ['ALBUMARTIST', 'ALBUM ARTIST', 'ALBUM_ARTIST'] : [K];
      lista = lista.filter(x => !quitar.includes(x.slice(0, x.indexOf('=')).toUpperCase()));
      if (v != null && v !== '') lista.push(`${K}=${v}`); }
    const partes = []; const u32 = n => { const x = Buffer.alloc(4); x.writeUInt32LE(n); return x };
    partes.push(u32(vendor.length), vendor, u32(lista.length)); for (const x of lista) { const bb = Buffer.from(x, 'utf8'); partes.push(u32(bb.length), bb) }
    const nuevo = { tipo: 4, datos: Buffer.concat(partes) };
    if (i >= 0) bl[i] = nuevo; else bl.splice(1, 0, nuevo);
    return bl; }); }
/* ---------- WAV: etiquetas y portada en el bloque "id3 " del RIFF, sin tocar el audio (Hernán, 18 dic) ----------
   Se arma una copia con los mismos bloques (fmt, data, LIST...) y el bloque "id3 " nuevo al final, se corrige el tamano del RIFF,
   se verifica con SHA256 que el bloque "data" quedo identico, se guarda la etiqueta de antes (para Deshacer) y recien ahi se reemplaza. */
async function trozosWav(ruta) {
  const fd = await fsp.open(ruta, 'r');
  try {
    const st = await fd.stat(), h = await leer(fd, 0, 12);
    if (h.length < 12 || h.toString('latin1', 0, 4) !== 'RIFF' || h.toString('latin1', 8, 12) !== 'WAVE') throw new Error('no es un WAV normal (RIFF/WAVE)');
    const trozos = []; let pos = 12;
    while (pos + 8 <= st.size) {
      const c = await leer(fd, pos, 8), id = c.toString('latin1', 0, 4), len = c.readUInt32LE(4);
      if (!/^[\x20-\x7e]{4}$/.test(id)) { if (trozos.some(t => t.id === 'data')) break; throw new Error('WAV con un bloque dañado') }
      if (pos + 8 + len > st.size) { if (id === 'data') throw new Error('WAV cortado (el audio no está completo)'); break }
      trozos.push({ id, pos, len }); pos += 8 + len + (len & 1); }
    const data = trozos.find(t => t.id === 'data'); if (!data) throw new Error('WAV sin audio (sin bloque data)');
    return { trozos, data, size: st.size };
  } finally { await fd.close() } }
/* Pedido (18 dic): un WAV con la cabecera mal hecha (el tamano del RIFF no cuadra con el archivo, o trae basura despues de sus
   bloques) se rehace: "fmt " y "data" tal cual en un RIFF nuevo con los tamanos correctos. Si el audio esta cortado no se puede. */
const wavMalos = new Map();
async function wavMalo(ruta) {
  let st; try { st = await fsp.stat(ruta) } catch { return '' }
  const k = lc(ruta) + '|' + st.size + '|' + st.mtimeMs; if (wavMalos.has(k)) return wavMalos.get(k);
  let m = '';
  try { const w = await trozosWav(ruta), fd = await fsp.open(ruta, 'r'); let h; try { h = await leer(fd, 4, 4) } finally { await fd.close() }
    const riff = h.readUInt32LE(0) + 8, fin = w.trozos.reduce((a, t) => Math.max(a, t.pos + 8 + t.len + (t.len & 1)), 12);
    if (!w.trozos.some(t => t.id === 'fmt ')) m = 'el WAV no trae el bloque "fmt "';
    else if (riff !== st.size && !(riff + 1 === st.size && fin === st.size)) m = `el RIFF del WAV está mal hecho (dice ${riff} bytes y el archivo pesa ${st.size})`;
    else if (fin < st.size - 1) m = 'el WAV trae datos sueltos después de sus bloques'; }
  catch (e) { m = 'roto: ' + e.message }
  wavMalos.set(k, m); while (wavMalos.size > 5000) wavMalos.delete(wavMalos.keys().next().value);
  return m; }
const wavRoto = m => /^roto: /.test(m || '');           // no se puede arreglar (audio cortado, no es RIFF): se anota en "Para revisar"
const shaRango = (ruta, ini, len) => new Promise((ok, mal) => { const h = crypto.createHash('sha256'); if (!len) return ok(h.digest('hex'));
  fs.createReadStream(ruta, { start: ini, end: ini + len - 1 }).on('data', c => h.update(c)).on('end', () => ok(h.digest('hex'))).on('error', mal) });
// Copia bytes [ini, fin) de un archivo a otro abierto (en la posicion o), de a 4 MB. Devuelve la posicion siguiente.
async function copiarRango(ruta, ini, fin, out, o) {
  if (fin <= ini) return o;
  const fd = await fsp.open(ruta, 'r'), b = Buffer.alloc(4 * 1048576);
  try { for (let p = ini; p < fin;) { const { bytesRead } = await fd.read(b, 0, Math.min(b.length, fin - p), p); if (!bytesRead) throw new Error('el archivo se acabó antes de tiempo');
      await out.write(b, 0, bytesRead, o); o += bytesRead; p += bytesRead } } finally { await fd.close() }
  return o; }
/* Reescribe un WAV: los mismos bloques (o solo "fmt " y "data" si la cabecera estaba mal hecha) y el bloque "id3 " nuevo al final.
   cambiar(tag de antes o null) -> tag nuevo (Buffer "ID3...") o null. Antes de reemplazar: SHA256 del contenido de "data" igual, y el
   archivo nuevo se recorre bloque por bloque para confirmar que el tamano del RIFF cuadra con el largo del archivo.
   Respaldo (Deshacer): todo lo que no es el audio ("TVWC" + inicio y largo del audio + bytes de antes + bytes de despues). */
async function reescribirWav(ruta, cambiar, sinRespaldo) {
  const malo = await wavMalo(ruta); if (wavRoto(malo)) throw new Error(malo.replace(/^roto: /, '') + '; no se tocó');
  const st0 = await fsp.stat(ruta), w = await trozosWav(ruta);
  const viejo = w.trozos.find(t => /^id3 $/i.test(t.id));
  let tag0 = null; if (viejo) { const fd = await fsp.open(ruta, 'r'); try { tag0 = await leer(fd, viejo.pos + 8, viejo.len) } finally { await fd.close() } }
  const tag = cambiar(tag0);
  const quedan = malo ? w.trozos.filter(t => t.id === 'fmt ' || t.id === 'data') : w.trozos.filter(t => !/^id3 $/i.test(t.id));
  const tmp = ruta + '.tv-tmp';
  try {
    const out = await fsp.open(tmp, 'wx'); let n = 12;
    try {
      await out.write(Buffer.from('RIFF\0\0\0\0WAVE', 'latin1'), 0, 12, 0);
      for (const t of quedan) { const largo = 8 + t.len + (t.len & 1), fin = Math.min(t.pos + largo, st0.size);
        n = await copiarRango(ruta, t.pos, fin, out, n);
        if (fin - t.pos < largo) { const z = Buffer.alloc(largo - (fin - t.pos)); await out.write(z, 0, z.length, n); n += z.length } }  // byte de relleno
      if (tag && tag.length) { const hh = Buffer.alloc(8); hh.write('id3 ', 0, 'latin1'); hh.writeUInt32LE(tag.length, 4);
        const b = Buffer.concat([hh, tag, Buffer.alloc(tag.length & 1)]); await out.write(b, 0, b.length, n); n += b.length }
      const sz = Buffer.alloc(4); sz.writeUInt32LE(n - 8); await out.write(sz, 0, 4, 4);
    } finally { await out.close() }
    const w2 = await trozosWav(tmp), malo2 = await wavMalo(tmp);
    if (malo2) throw new Error('la copia nueva no quedó bien (' + malo2.replace(/^roto: /, '') + '); no se cambió nada');
    if (w2.data.len !== w.data.len) throw new Error('el audio de la copia no mide lo mismo; no se cambió nada');
    const [a1, a2] = await Promise.all([shaRango(ruta, w.data.pos + 8, w.data.len), shaRango(tmp, w2.data.pos + 8, w2.data.len)]);
    if (a1 !== a2) throw new Error('el audio de la copia no es idéntico; no se cambió nada');
    const st1 = await fsp.stat(ruta); if (st1.size !== st0.size || st1.mtimeMs !== st0.mtimeMs) throw new Error('el archivo cambió mientras se trabajaba');
    let r = null;
    if (!sinRespaldo) { const resp = path.join(RESPALDO, fecha(), ...corto(ruta).split('\\')) + '.cabecera';
      await fsp.mkdir(path.dirname(resp), { recursive: true });
      r = resp; let k = 1; while (await existe(r)) r = resp.replace(/\.cabecera$/, `.${k++}.cabecera`);
      const ini = w.data.pos + 8, finD = ini + w.data.len, fd = await fsp.open(ruta, 'r'); let antes, despues;
      try { antes = await leer(fd, 0, ini); despues = await leer(fd, finD, st0.size - finD) } finally { await fd.close() }
      const h = Buffer.alloc(12); h.write('TVWC', 0, 'latin1'); h.writeUInt32LE(ini, 4); h.writeUInt32LE(w.data.len, 8);
      await fsp.writeFile(r, Buffer.concat([h, antes, despues]), { flag: 'wx' }); }
    await fsp.rename(tmp, ruta);
    return { respaldo: r, sha: a1, rehecho: !!malo };
  } catch (e) { await fsp.unlink(tmp).catch(() => {}); throw e } }
// Deshacer: la cabecera guardada + el audio de ahora (solo si sigue identico)
async function restaurarWav(ruta, respaldo, sha) {
  const b = await fsp.readFile(respaldo);
  if (b.length < 12 || b.toString('latin1', 0, 4) !== 'TVWC') throw new Error('la copia guardada no sirve');
  const ini = b.readUInt32LE(4), len = b.readUInt32LE(8), antes = b.subarray(12, 12 + ini), despues = b.subarray(12 + ini);
  const w = await trozosWav(ruta);
  if (w.data.len !== len || await shaRango(ruta, w.data.pos + 8, w.data.len) !== sha) throw new Error('el audio cambió desde entonces; no se tocó');
  const tmp = ruta + '.tv-tmp';
  try { const out = await fsp.open(tmp, 'wx');
    try { await out.write(antes, 0, antes.length, 0); const n = await copiarRango(ruta, w.data.pos + 8, w.data.pos + 8 + len, out, antes.length); if (despues.length) await out.write(despues, 0, despues.length, n) }
    finally { await out.close() }
    if (await shaRango(tmp, ini, len) !== sha) throw new Error('la copia no quedó bien; no se tocó');
    await fsp.rename(tmp, ruta) } catch (e) { await fsp.unlink(tmp).catch(() => {}); throw e } }
// ID3v2.3/2.4 -> lista de frames {id, body} (texto en el formato de cada version). null si no se puede leer con seguridad.
function framesId3(b) {
  if (!b || b.length < 10 || b.toString('latin1', 0, 3) !== 'ID3') return { ver: 4, frames: [] };
  const ver = b[3], flags = b[4];
  if ((ver !== 3 && ver !== 4) || (flags & 0xc0)) return null;
  const tam = syncsafe(b.subarray(6, 10)), d = b.subarray(10, 10 + tam), frames = []; let o = 0;
  while (o + 10 <= d.length) { const id = d.toString('latin1', o, o + 4); if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const n = ver === 4 ? syncsafe(d.subarray(o + 4, o + 8)) : d.readUInt32BE(o + 4), fl = d.subarray(o + 8, o + 10);
    if (ver === 4 && (fl[1] & 0x0f) || ver === 3 && (fl[1] & 0xe0)) return null;   // comprimido, cifrado, agrupado o unsync por frame
    frames.push({ id, body: Buffer.from(d.subarray(o + 10, o + 10 + n)) }); o += 10 + n; }
  return { ver, frames }; }
const ss4 = n => Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);
// Siempre ID3v2.4 (Hernán, 18 dic), texto en UTF-8
function armarId3(frames) {
  const partes = [];
  for (const f of frames) { const h = Buffer.alloc(10); h.write(f.id, 0, 'latin1'); ss4(f.body.length).copy(h, 4); partes.push(h, f.body) }
  partes.push(Buffer.alloc(1024)); // relleno
  const cuerpo = Buffer.concat(partes), h = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]); ss4(cuerpo.length).copy(h, 6);
  return Buffer.concat([h, cuerpo]); }
const cuerpoTexto = s => Buffer.concat([Buffer.from([3]), Buffer.from(String(s), 'utf8')]);
const ID3_DE = { TITLE: 'TIT2', ARTIST: 'TPE1', ALBUMARTIST: 'TPE2', ALBUM: 'TALB', TRACKNUMBER: 'TRCK', DISCNUMBER: 'TPOS', DATE: 'TDRC', COMPILATION: 'TCMP' };
const TXXX_DE = { ALBUMARTIST: ['ALBUMARTIST', 'ALBUM ARTIST', 'ALBUM_ARTIST'], COMPILATION: ['COMPILATION'], DATE: ['DATE', 'YEAR'] };
// Lo que traen los WAV de DJ pool y no sirve (Hernán, 18 dic): GEOB de Serato, TXXX:SERATO_*, TBPM, TKEY, COMM, WXXX de pools y
// TCOP "For Promotional Dj Use Only". Marcos de la v2.3 que no existen en la v2.4 tambien se quitan (TYER pasa a TDRC).
const URL_POOL = /pool|promo|\bdj|djcity|bpmsupreme|clubkillers|crateconnect|zipdj|xtendamix|heavyhits|remixplanet|hyperz|ultimix|serato/i;
const textoDe = b => texto(b);
function basuraDJ(f) {
  if (f.id === 'GEOB' || f.id === 'TBPM' || f.id === 'TKEY' || f.id === 'COMM') return true;
  if (f.id === 'TXXX') return /^serato/i.test(textoDe(f.body).split('; ')[0] || '');
  if (f.id === 'WXXX') return URL_POOL.test(f.body.toString('latin1'));
  if (f.id === 'TCOP') return /promotional|dj use only|promo only/i.test(textoDe(f.body));
  return false; }
// base: etiquetas leidas por etiquetas() (por si la etiqueta vieja no se puede reescribir: se arma una nueva con esos datos)
function cambiarId3(tag0, cambios, foto, base) {
  const x = framesId3(tag0); let fr;
  if (x) { fr = x.frames.filter(f => !basuraDJ(f));
    if (x.ver === 3) { const tyer = fr.find(f => f.id === 'TYER');
      if (tyer && !fr.some(f => f.id === 'TDRC')) fr.push({ id: 'TDRC', body: cuerpoTexto(anioDe(textoDe(tyer.body)) || textoDe(tyer.body)) });
      const tory = fr.find(f => f.id === 'TORY'); if (tory && !fr.some(f => f.id === 'TDOR')) fr.push({ id: 'TDOR', body: cuerpoTexto(textoDe(tory.body)) });
      fr = fr.filter(f => !['TYER', 'TDAT', 'TIME', 'TRDA', 'TSIZ', 'TORY', 'RVAD', 'EQUA', 'IPLS'].includes(f.id)) } }
  else { fr = []; const b = base || {};
    for (const [K, k] of [['TITLE', 'title'], ['ARTIST', 'artist'], ['ALBUMARTIST', 'albumartist'], ['ALBUM', 'album'], ['TRACKNUMBER', 'track'], ['DISCNUMBER', 'disc'], ['DATE', 'year']])
      if (b[k]) fr.push({ id: ID3_DE[K], body: cuerpoTexto(b[k]) }) }
  for (const [k, v] of Object.entries(cambios || {})) {
    const K = k.toUpperCase(), id = ID3_DE[K]; if (!id) throw new Error('etiqueta desconocida: ' + K);
    const tx = TXXX_DE[K] || [K];
    fr = fr.filter(f => f.id !== id && !(f.id === 'TXXX' && tx.includes(String(textoDe(f.body).split('; ')[0] || '').toUpperCase())));
    if (v != null && v !== '') fr.push({ id, body: cuerpoTexto(v) }) }
  if (foto) { if (fr.some(f => f.id === 'APIC')) throw new Error('ya tiene una imagen adentro');
    fr.push({ id: 'APIC', body: Buffer.concat([Buffer.from([0]), Buffer.from(foto.mime + '\0', 'latin1'), Buffer.from([3, 0]), foto.bytes]) }) }
  return armarId3(fr); }
// ¿Trae basura de DJ pool o una etiqueta vieja (v2.3) que conviene pasar a la v2.4? (para arreglarlo aunque no cambie nada mas)
async function id3PorLimpiar(ruta) {
  try { const w = await trozosWav(ruta), c = w.trozos.find(t => /^id3 $/i.test(t.id)); if (!c) return '';
    const fd = await fsp.open(ruta, 'r'); let b; try { b = await leer(fd, c.pos + 8, Math.min(c.len, 16 * 1048576)) } finally { await fd.close() }
    const x = framesId3(b); if (!x) return '';
    const n = x.frames.filter(basuraDJ).length; return n ? `se le quitan ${n} marcas de DJ pool (Serato, BPM, tonalidad, comentarios)` : '' } catch { return '' } }
const etiquetasNuevasWav = async (ruta, cambios) => { const base = await etiquetas(ruta); return reescribirWav(ruta, t => cambiarId3(t, cambios, null, base)) };
const portadaAdentroWav = async (ruta, img) => { const base = await etiquetas(ruta); return reescribirWav(ruta, t => cambiarId3(t, {}, img, base)) };
const esWav = r => lc(path.extname(r)) === '.wav';
const etiquetasNuevas = (ruta, cambios) => esWav(ruta) ? etiquetasNuevasWav(ruta, cambios) : etiquetasNuevasFlac(ruta, cambios);
const portadaAdentro = (ruta, img) => esWav(ruta) ? portadaAdentroWav(ruta, img) : portadaAdentroFlac(ruta, img);
const restaurar = (ruta, respaldo, sha) => esWav(ruta) ? restaurarWav(ruta, respaldo, sha) : restaurarFlac(ruta, respaldo, sha);
// Calidad de un archivo de audio (para quedarse con la mejor de dos versiones)
const SIN_PERDIDA = new Set(['.flac', '.wav', '.aiff', '.alac']);
const ETIQUETABLE = new Set(['.flac', '.wav']); // a estos se les pueden escribir etiquetas y portada sin tocar el audio
async function calidad(ruta) {
  const ext = lc(path.extname(ruta)), q = { ll: SIN_PERDIDA.has(ext) ? 1 : 0, bits: 0, hz: 0, kbps: 0, seg: 0, ext };
  try {
    const st = await fsp.stat(ruta);
    if (ext === '.flac') { const { bloques } = await bloquesFlac(ruta); const si = bloques[0].datos;
      q.hz = (si[10] << 12) | (si[11] << 4) | (si[12] >> 4); q.bits = (((si[12] & 1) << 4) | (si[13] >> 4)) + 1;
      const muestras = (si[13] & 0x0f) * 2 ** 32 + si.readUInt32BE(14); if (q.hz && muestras) q.seg = muestras / q.hz; }
    if (ext === '.wav') { const w = await trozosWav(ruta), fmt = w.trozos.find(t => t.id === 'fmt ');
      if (fmt) { const fd = await fsp.open(ruta, 'r'); let b; try { b = await leer(fd, fmt.pos + 8, 16) } finally { await fd.close() }
        if (b.length >= 16) { q.hz = b.readUInt32LE(4); q.bits = b.readUInt16LE(14); const br = b.readUInt32LE(8); if (br) q.seg = w.data.len / br } } }
    if (q.seg) q.kbps = Math.round(st.size * 8 / q.seg / 1000); else q.kbps = Math.round(st.size / 1e5); // sin duracion: el tamano como pista
  } catch {}
  return q; }
const mejor = (a, b) => (a.ll - b.ll) || (a.bits - b.bits) || (a.hz - b.hz) || (a.kbps - b.kbps);
const txtCalidad = q => q.ll ? `${q.ext.slice(1).toUpperCase()}${q.bits ? ' ' + q.bits + '-bit' : ''}${q.hz ? ' / ' + (q.hz / 1000) + ' kHz' : ''}` : `${q.ext.slice(1).toUpperCase()}${q.seg && q.kbps ? ' ' + q.kbps + ' kbps' : ''}`;
// Palabras que hacen que dos canciones con el mismo nombre NO sean la misma version
const VERSION = /\b(remix|mix|club|extended|edit|version|versi[oó]n|live|en vivo|ac[uú]stic[oa]?|acoustic|instrumental|radio|remaster(ed)?|demo|bonus|mashup|cover|sped up|slowed)\b/i;
const mismaVersion = (t1, t2) => norm(sinFeat(t1).replace(/[\(\[][^\)\]]*[\)\]]/g, '')) === norm(sinFeat(t2).replace(/[\(\[][^\)\]]*[\)\]]/g, '')) &&
  (VERSION.exec(t1) || [''])[0].toLowerCase() === (VERSION.exec(t2) || [''])[0].toLowerCase();

/* ---------- arreglos de etiquetas (se proponen; se aplican solo si usted aprueba) ---------- */
// Sin internet: separador de artistas "; ", artista del album vacio o "Various Artists", tildes como en la carpeta del artista
const UNO_SOLO = /^(tyler, the creator|earth, wind (&|and) fire|crosby, stills,? nash( (&|and) young)?|emerson, lake (&|and) palmer|blood, sweat (&|and) tears|peter, paul (&|and) mary|ac\/dc)$/i;
function arreglosLocales(t, carpetaArt, sencillo) {
  const c = {}, pr = principal(t.artist);
  let artista = t.artist || '';
  if (artista && /\//.test(artista) && !/^AC\/DC$/i.test(artista)) artista = artista.replace(/\s*\/\s*/g, '; ');
  // La guia: varios artistas siempre separados con "; " (no ",", "feat." ni "&"). Nunca si el nombre entero es un artista
  // ("Tyler, The Creator", "Earth, Wind & Fire", la carpeta del artista). "&" solo si ademas hay otro separador.
  if (artista && !UNO_SOLO.test(artista) && norm(artista) !== norm(carpetaArt || '')) {
    const otro = /\s*,\s*|\s+(?:feat\.?|ft\.?|featuring)\s+/i.test(artista);
    let x = artista.replace(/\s*[\(\[](?:feat\.?|ft\.?|featuring)\s+([^\)\]]+)[\)\]]/ig, '; $1').replace(/\s+(?:feat\.?|ft\.?|featuring)\s+/ig, '; ').replace(/\s*,\s*/g, '; ');
    if (otro) x = x.replace(/\s+&\s+/g, '; ');
    artista = x.replace(/(;\s*)+/g, '; ').replace(/^;\s*|;\s*$/g, '').trim(); }
  if (carpetaArt && pr && pr !== carpetaArt && norm(pr) === norm(carpetaArt)) artista = artista.replace(pr, carpetaArt);
  if (artista !== (t.artist || '')) c.ARTIST = [t.artist || '', artista];
  if (!t.albumartist || VARIOS.test(t.albumartist)) { if (sencillo || !/^1$/.test(t.compilation || '')) { const v = carpetaArt || pr; if (v) c.ALBUMARTIST = [t.albumartist || '', v] } }
  else if (carpetaArt && norm(t.albumartist) === norm(carpetaArt) && t.albumartist !== carpetaArt) c.ALBUMARTIST = [t.albumartist, carpetaArt];
  if (sencillo && /^1$/.test(t.compilation || '')) c.COMPILATION = [t.compilation, null];
  if (t.album && conFormato(t.album) && quitaFormato(t.album)) { c.ALBUM = [t.album, quitaFormato(t.album)];
    if (!numero(t.disc) && discoDe(t.album)) c.DISCNUMBER = [t.disc || '', String(discoDe(t.album))] }
  return c; }
// Con los datos oficiales del album: titulo (tildes, feat.), album, artista del album, ano y numero de pista si faltan
function arreglosAlbum(t, o) {
  const c = {}, disco = numero(t.disc) || 1, pista = numero(t.track);
  const p = o.pistas.find(x => x.disco === disco && x.pista === pista && mismaVersion(x.titulo, t.title)) || (!pista && o.pistas.find(x => mismaVersion(x.titulo, t.title)));
  const albOf = String(o.album || '').replace(/\s*-\s*(Single|EP)$/i, '');
  if (t.album && albOf && norm(sinFeat(t.album)) === norm(sinFeat(albOf)) && t.album !== albOf) c.ALBUM = [t.album, albOf];
  if (!anioDe(t.year) && /^(19|20)\d{2}$/.test(o.anio || '')) c.DATE = [t.year || '', o.anio];
  if (o.artista && !VARIOS.test(o.artista)) {
    if (!t.albumartist || VARIOS.test(t.albumartist)) c.ALBUMARTIST = [t.albumartist || '', o.artista];
    else if (norm(t.albumartist) === norm(o.artista) && t.albumartist !== o.artista) c.ALBUMARTIST = [t.albumartist, o.artista]; }
  if (p) {
    if (p.titulo && p.titulo !== t.title) c.TITLE = [t.title, p.titulo];
    if (p.artista && norm(p.artista) === norm(t.artist) && p.artista !== t.artist) c.ARTIST = [t.artist, p.artista];
    if (!pista) c.TRACKNUMBER = [t.track || '', String(p.pista)]; }
  return c; }
function arreglosSencillo(t, s) {
  const c = {};
  if (s.titulo && s.titulo !== t.title && mismaVersion(s.titulo, t.title)) c.TITLE = [t.title, s.titulo];
  if (s.artista && norm(s.artista) === norm(t.artist) && s.artista !== t.artist) c.ARTIST = [t.artist, s.artista];
  if (!anioDe(t.year) && /^(19|20)\d{2}$/.test(s.anio || '')) c.DATE = [t.year || '', s.anio];
  if (s.titulo && t.album && t.album !== s.titulo && norm(sinFeat(t.album)) === norm(sinFeat(t.title))) c.ALBUM = [t.album, sinFeat(s.titulo)];
  return c; }

/* ---------- canciones cortadas y portadas dañadas (Hernán, 18 dic) ---------- */
// Menos de 30 s: cortada (no va a la biblioteca), salvo una intro o un interludio dentro de un album
const CORTA = 30;
const INTRO = /\b(intro|interlude|interludio|outro|skit|prelude|preludio|reprise|sketch)\b/i;
// Duracion leyendo solo el encabezado (para revisar toda la biblioteca sin leer imagenes ni audio)
async function duracionRapida(ruta) {
  const ext = lc(path.extname(ruta));
  try {
    if (ext === '.flac') { const fd = await fsp.open(ruta, 'r'); let b; try { b = await leer(fd, 0, 42) } finally { await fd.close() }
      if (b.length < 42 || b.toString('latin1', 0, 4) !== 'fLaC' || (b[4] & 0x7f) !== 0) return 0;
      const si = b.subarray(8), hz = (si[10] << 12) | (si[11] << 4) | (si[12] >> 4), m = (si[13] & 0x0f) * 2 ** 32 + si.readUInt32BE(14);
      return hz && m ? m / hz : 0 }
    if (ext === '.wav') return (await calidad(ruta)).seg || 0;
  } catch {}
  return 0; }
// Una imagen completa: JPEG que termina en FF D9, PNG con su bloque IEND. Un tamano redondo exacto (10.000.000 bytes) es sospechoso.
async function revisarImagen(ruta) {
  let fd; try {
    fd = await fsp.open(ruta, 'r'); const st = await fd.stat();
    if (st.size < 1024) return { ok: false, motivo: 'la imagen está vacía o casi vacía' };
    const ini = await leer(fd, 0, 32), n = Math.min(st.size, 256 * 1024), fin = await leer(fd, st.size - n, n), tipo = tipoImg(ini);
    const redondo = st.size >= 1e6 && st.size % 1e6 === 0 ? ` (pesa exactamente ${st.size.toLocaleString('es-CR')} bytes: se cortó al copiarla)` : '';
    if (tipo === 'image/jpeg') { let z = fin.length; while (z > 0 && fin[z - 1] === 0) z--; // relleno de ceros despues del final
      return fin.subarray(0, z).lastIndexOf(Buffer.from([0xff, 0xd9])) >= 0 && fin.subarray(Math.max(0, z - 2), z).equals(Buffer.from([0xff, 0xd9])) || fin.lastIndexOf(Buffer.from([0xff, 0xd9])) > fin.length - 4096
        ? { ok: true, tipo, tam: st.size } : { ok: false, motivo: 'la portada JPG está cortada (no termina)' + redondo } }
    if (tipo === 'image/png') return fin.lastIndexOf(Buffer.from('IEND', 'latin1')) >= fin.length - 64 ? { ok: true, tipo, tam: st.size } : { ok: false, motivo: 'la portada PNG está cortada (le falta el final)' + redondo };
    return { ok: false, motivo: 'no es una imagen JPG ni PNG' };
  } catch (e) { return { ok: false, motivo: 'no se pudo leer: ' + e.message } } finally { if (fd) await fd.close().catch(() => {}) } }
// PNG enorme -> cover.jpg de hasta 1200x1200 (calidad 90). En Windows con System.Drawing; fuera de Windows (pruebas) con ffmpeg.
const PNG_GRANDE = 2 * 1048576;
function aJpg(de, a) {
  return new Promise((ok, mal) => {
    const fin = err => err ? mal(new Error('no se pudo convertir a JPG: ' + String(err.message).slice(0, 160))) : ok();
    if (process.platform !== 'win32') return execFile('ffmpeg', ['-v', 'error', '-y', '-i', de, '-vf', "scale='min(1200,iw)':'min(1200,ih)':force_original_aspect_ratio=decrease", '-q:v', '2', '-f', 'mjpeg', a], { timeout: 60e3 }, fin);
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      "Add-Type -AssemblyName System.Drawing; $img=[System.Drawing.Image]::FromFile($env:TV_DE); try { $s=[Math]::Min(1.0,1200.0/[Math]::Max($img.Width,$img.Height)); " +
      "$w=[int][Math]::Round($img.Width*$s); $h=[int][Math]::Round($img.Height*$s); $bmp=New-Object System.Drawing.Bitmap $w,$h; $g=[System.Drawing.Graphics]::FromImage($bmp); " +
      "$g.InterpolationMode=[System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic; $g.DrawImage($img,0,0,$w,$h); " +
      "$enc=[System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }; $p=New-Object System.Drawing.Imaging.EncoderParameters 1; " +
      "$p.Param[0]=New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality),([long]90); $bmp.Save($env:TV_A,$enc,$p); $g.Dispose(); $bmp.Dispose() } finally { $img.Dispose() }"],
      { env: Object.assign({}, process.env, { TV_DE: de, TV_A: a }), windowsHide: true, timeout: 120e3 }, fin) }) }
// La lista "Para revisar" (en las listas de TicoVibes Listas): la cancion cortada se vuelve a buscar desde ahi
let LISTAS_DIR = E.TV_LISTAS || '';
const LISTA_REVISAR = 'Para revisar';
let colaLista = Promise.resolve();
function aListaRevisar(c) { const x = colaLista.then(async () => {
  if (!LISTAS_DIR) throw new Error('no sé dónde están las listas');
  const f = path.join(LISTAS_DIR, LISTA_REVISAR + '.json'); let v = [];
  try { v = JSON.parse(await fsp.readFile(f, 'utf8')); if (!Array.isArray(v)) throw new Error('la lista Para revisar no se puede leer') } catch (e) { if (e.code !== 'ENOENT') throw e }
  if (v.some(x => x && norm(x.a) === norm(c.a) && norm(x.t) === norm(c.t))) return false;
  v.push({ t: c.t, a: c.a });
  await fsp.mkdir(LISTAS_DIR, { recursive: true }); await fsp.writeFile(f + '.tmp', JSON.stringify(v), 'utf8'); await fsp.rename(f + '.tmp', f);
  log(`Lista guardada: ${LISTA_REVISAR} (${v.length})`); return true }); colaLista = x.catch(() => {}); return x }

/* ---------- armar el plan (no mueve nada) ---------- */
const ETIQ = { carpeta: 'Nombre oficial del artista (mayúsculas)', 'para-revisar': 'WAV mal hechos (a la lista Para revisar; no se tocan)', corta: 'Canciones cortadas (a la lista Para revisar y a la Papelera)', 'portada-mala': 'Portadas dañadas o de más (a la Papelera)', 'portada-jpg': 'Portadas PNG enormes (pasan a cover.jpg)', pelicula: 'Películas (a D:\\Movies)', serie: 'Series (a D:\\Series)', raiz: 'Ya están en D: (se dejan en la raíz de Descargas)', subtitulo: 'Subtítulos', album: 'Álbumes', sencillo: 'Sencillos', nuevo: 'Música para revisar',
  fusion: 'Carpetas que se juntan en la biblioteca', noflac: 'No son FLAC ni WAV (a la Papelera)',
  etiquetas: 'Etiquetas', reemplazo: 'Versión con menos calidad (a la Papelera)', portada: 'Portadas', 'portada-web': 'Portadas de internet', 'portada-dentro': 'Portada adentro del sencillo', duplicado: 'Duplicados (a la Papelera)', resto: 'Restos que no son canciones (a la Papelera)' };
/* Pedido (8 dic): duplicados, versiones con menos calidad que la de la biblioteca y restos que no son musica van a la
   Papelera de Windows (se pueden recuperar desde ahi). Se manda de a un archivo y se verifica que ya no este. */
const A_PAPELERA = new Set(['duplicado', 'reemplazo', 'resto', 'noflac', 'corta', 'portada-mala']);
function aPapelera(ruta) {
  if (process.platform !== 'win32') { // pruebas fuera de Windows: TV_PAPELERA hace de Papelera
    if (!E.TV_PAPELERA) return Promise.reject(new Error('la Papelera solo existe en Windows'));
    const d = path.join(E.TV_PAPELERA, crypto.randomBytes(4).toString('hex')); return fsp.mkdir(d, { recursive: true }).then(() => fsp.rename(ruta, path.join(d, path.basename(ruta)))) }
  return new Promise((ok, mal) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
    "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($env:TV_BORRAR, 'OnlyErrorDialogs', 'SendToRecycleBin')"],
    { env: Object.assign({}, process.env, { TV_BORRAR: ruta }), windowsHide: true, timeout: 60e3 },
    async err => { if (await existe(ruta)) mal(new Error('no se pudo mandar a la Papelera' + (err ? ': ' + String(err.message).slice(0, 120) : ''))); else ok() })) }
function corto(p) {
  const raices = [[PELIS_D, 'D:\\Movies'], [SERIES_D, 'D:\\Series'], [PELIS, 'recursos\\Movies'], [PELIS_VIEJA, 'Descargas\\Movies'], [SERIES, 'Descargas\\Series'], [MUSIC, 'Music'], [DUPS, '_Duplicados'],
    [path.join(SOULSEEK, 'complete'), 'Soulseek'], [SOULSEEK, 'Soulseek'], [DEEZER_DESCARGAS, 'Deezer'], [DESCARGAS, 'Descargas']];
  for (const [r, n] of raices) if (dentro(p, r)) { const rel = path.relative(r, p); return rel ? n + '\\' + rel.split(path.sep).join('\\') : n }
  return p; }

async function armarPlan() {
  const t0 = Date.now();
  const items = [], revisar = [], usados = new Set();
  await elegirBiblioteca();
  const extra = await actualizarOrigenes();
  const origenes = []; for (const o of ORIGENES) if (await existe(o)) origenes.push(o);
  // qBittorrent: lo que no termino no se toca; lo terminado se puede mover, pero deja de compartirse
  const saltar = [], compartiendo = [];
  for (const t of await qbtTorrents()) { const cp = t.content_path || (t.save_path && t.name ? path.join(t.save_path, t.name) : ''); if (!cp) continue;
    if ((t.progress || 0) < 1) saltar.push(cp); else if (/UP$|^uploading$/i.test(t.state || '')) compartiendo.push(cp) }
  const archivos = []; for (const o of origenes) await recorrer(o, archivos, saltar);
  const recientes = archivos.filter(f => Date.now() - f.mt < RECIENTE || A_MEDIAS.has(f.ext));
  for (const f of recientes) if (VID.has(f.ext) || AUD.has(f.ext)) revisar.push(`Todavía se está bajando (no se tocó): ${corto(f.ruta)}`);
  const listos = archivos.filter(f => !recientes.includes(f));
  const notaQbt = r => compartiendo.some(c => dentro(r, c)) ? 'qBittorrent lo está compartiendo: al moverlo deja de compartirse' : '';

  function agrega(tipo, f, a, nota, lote, extra) {
    const k = lc(path.resolve(a));
    if (usados.has(k)) { revisar.push(`Dos archivos irían al mismo lugar (se dejó este): ${corto(f.ruta)} → ${corto(a)}`); return false }
    usados.add(k);
    items.push(Object.assign({ i: items.length, tipo, grupo: ETIQ[tipo], de: f.ruta, a, deC: corto(f.ruta), aC: A_PAPELERA.has(tipo) ? 'Papelera de Windows' : corto(a), tam: f.tam, mt: f.mt,
      nota: [nota, notaQbt(f.ruta)].filter(Boolean).join(' · '), lote: lote || corto(a) }, A_PAPELERA.has(tipo) ? { papelera: true } : {},
      dentro(f.ruta, MUSIC) ? { bibOrigen: true } : {}, extra || {}));
    return true; }
  // Lo que va a la Papelera no tiene destino: "a" es solo una marca unica (nunca se crea esa carpeta)
  const aDuplicados = r => path.join(DUPS, ...corto(r).split('\\'));
  // Si el destino ya existe: identico -> la nueva a la Papelera; la misma cancion con otra calidad -> se queda la mejor
  // (la otra a la Papelera); si dura distinto (otra version) -> no se toca
  async function destinoLibre(tipo, f, a, nota, lote, extra) {
    if (await existe(a)) {
      if (await identicos(f.ruta, a)) { agrega('duplicado', f, aDuplicados(f.ruta), 'idéntico bit a bit a ' + corto(a), 'Duplicados'); return false }
      if (!AUD.has(lc(path.extname(a))) || !AUD.has(f.ext)) { revisar.push(`Ya existe uno distinto en ${corto(a)} (no se tocó): ${corto(f.ruta)}`); return false }
      const [qn, qv] = await Promise.all([calidad(f.ruta), calidad(a)]);
      if (qn.seg && qv.seg && Math.abs(qn.seg - qv.seg) > 10) { revisar.push(`Ya está ${corto(a)} pero dura distinto (¿otra versión?; no se tocó): ${corto(f.ruta)}`); return false }
      if (mejor(qn, qv) <= 0) { agrega('duplicado', f, aDuplicados(f.ruta), `ya está ${corto(a)} con igual o mejor calidad (${txtCalidad(qv)}; esta es ${txtCalidad(qn)})`, 'Duplicados'); return false }
      const so = await fsp.stat(a);
      if (!agrega('reemplazo', { ruta: a, tam: so.size, mt: so.mtimeMs }, aDuplicados(a), `se cambia por una mejor: ${txtCalidad(qn)} en vez de ${txtCalidad(qv)}`, lote)) return false;
      return agrega(tipo, f, a, nota, lote, Object.assign({ cambia: true }, extra || {})); }
    return agrega(tipo, f, a, nota, lote, extra); }

  // ---- VIDEO (igual que la skill) ----
  const existentes = []; for (const r of [SERIES, SERIES_D]) for (const n of await subcarpetas(r)) existentes.push({ n: norm(n), nombre: n });
  const pelisD = new Set((await subcarpetas(PELIS_D)).concat(await archivosDe(PELIS_D)).map(x => norm(x.replace(/\.[a-z0-9]{2,4}$/i, ''))));
  const carpetaSerie = (t, a) => { const e = existentes.find(x => x.n === norm(t)); return e ? e.nombre : a ? `${t} (${a})` : t };
  const dirsConVideo = new Set();
  // Lo que ya esta en D: no entra otra vez (TicoVibes lo veria dos veces): el video y su subtitulo van a la raiz de Descargas
  async function aLaRaiz(f, porque) {
    if (mismo(f.dir, DESCARGAS)) { revisar.push(`${porque[0].toUpperCase() + porque.slice(1)}; se queda en la raíz de Descargas: ${corto(f.ruta)}`); return }
    const dest = path.join(DESCARGAS, f.nombre);
    if (await existe(dest)) { revisar.push(`${porque[0].toUpperCase() + porque.slice(1)}, y en la raíz de Descargas ya hay uno con ese nombre (no se tocó): ${corto(f.ruta)}`); return }
    if (agrega('raiz', f, dest, porque, 'Raíz de Descargas')) await subs(f, dest, 'Raíz de Descargas'); }
  // Espacio en D: (el disco esta casi lleno): lo que no cabe no se mueve
  let libreEnD = null; try { const sd = await fsp.statfs(PELIS_D.slice(0, 3)); libreEnD = sd.bavail * sd.bsize - MARGEN_D } catch {}
  const mismoDisco = (a, b) => lc(path.parse(path.resolve(a)).root) === lc(path.parse(path.resolve(b)).root);
  function cabeEnD(f, dest) {
    if (mismoDisco(f.ruta, dest)) return true;
    if (libreEnD == null) { revisar.push(`No pude ver el espacio libre de D: (no se tocó): ${corto(f.ruta)}`); return false }
    if (f.tam > libreEnD) { revisar.push(`No cabe en D: (quedan ${Math.max(0, Math.round((libreEnD + MARGEN_D) / 1073741824))} GB; no se tocó): ${corto(f.ruta)}`); return false }
    libreEnD -= f.tam; return true }
  const porDir = new Map(); for (const f of listos) { if (!porDir.has(f.dir)) porDir.set(f.dir, []); porDir.get(f.dir).push(f) }
  async function subs(f, dest, lote) {
    const base = path.basename(f.ruta, path.extname(f.ruta));
    for (const s of porDir.get(f.dir) || []) if (SUB.has(s.ext) && s.nombre.startsWith(base)) {
      const resto = s.nombre.slice(base.length);
      await destinoLibre('subtitulo', s, path.join(path.dirname(dest), path.basename(dest, path.extname(dest)) + resto), '', lote); } }
  for (const f of listos.filter(f => VID.has(f.ext))) {
    if (/sample|trailer/i.test(f.nombre) || f.tam < MIN_VIDEO) { revisar.push(`Ignorado (muestra o video muy pequeño): ${corto(f.ruta)}`); continue }
    dirsConVideo.add(lc(f.dir));
    const base = limpia(path.basename(f.nombre, f.ext));
    const padre = esFija(f.dir) ? '' : limpia(path.basename(f.dir));
    let m = /^(.*?)\s*\bS(\d{1,2})\s?E(\d{1,3})\b/i.exec(base) || /^(.*?)\s*\b(\d{1,2})x(\d{2,3})\b/i.exec(base);
    if (m) {
      let t = m[1];
      if (!t) { const pm = /^(.*?)\s*\b(S\d{1,2}|Season|Temporada)\b/i.exec(padre); t = pm ? pm[1] : padre }
      t = limpia(t); let anio = null;
      const ym = /^(.+?)\s*\(?((?:19|20)\d{2})\)?$/.exec(t); if (ym) { t = limpia(ym[1]); anio = ym[2] }
      if (!t) { revisar.push(`Episodio sin nombre de serie: ${corto(f.ruta)}`); continue }
      const s = String(+m[2]).padStart(2, '0'), e = String(+m[3]).padStart(2, '0');
      const carp = nombreSeguro(carpetaSerie(t, anio));
      const nom = carp.replace(/\s*\[[^\]]*\]/g, '').replace(/\s*\((19|20)\d{2}\)/g, '').trim();
      const rel = path.join(carp, `Season ${s}`, `${nom} S${s}E${e}${f.ext}`);
      if (await existe(path.join(SERIES_D, rel))) { await aLaRaiz(f, 'ese episodio ya está en ' + corto(path.join(SERIES_D, rel))); continue }
      const nueva = !anio && !existentes.some(x => x.n === norm(t));
      const dest = path.join(SERIES_D, rel), lote = `Series\\${carp}\\Season ${s}`;
      if (!cabeEnD(f, dest)) continue;
      if (await destinoLibre('serie', f, dest, nueva ? 'serie nueva sin año: revisar en TMDB' : existentes.some(x => x.n === norm(t)) ? 'se junta con la serie que ya tiene' : '', lote)) await subs(f, dest, lote);
      continue; }
    const re = /^(.+)\s[\(\[]?((?:19|20)\d{2})[\)\]]?(?=\s|$)/;
    const ym = re.exec(base) || (padre ? re.exec(padre) : null);
    if (!ym) { revisar.push(`Película sin año (no se tocó): ${corto(f.ruta)}`); continue }
    const n = nombreSeguro(`${limpia(ym[1])} (${ym[2]})`);
    if (pelisD.has(norm(n)) && norm(n)) { await aLaRaiz(f, 'esa película ya está en D:\\Movies'); continue }
    const dest = path.join(PELIS_D, n + f.ext);   // suelta, sin carpeta propia
    if (!cabeEnD(f, dest)) continue;
    if (await destinoLibre('pelicula', f, dest, '', 'Películas\\' + n)) await subs(f, dest, 'Películas\\' + n); }

  // ---- MUSICA ----
  // Nombre de artista para comparar carpetas: sin tildes, mayusculas, simbolos ni "The" al inicio ("Ha-Ash" = "Ha Ash", "ROSALÍA" = "Rosalía")
  const claveArt = s => norm(String(s || '').replace(/^\s*the\s+/i, ''));
  const SENC = /^(sencillos|singles?|sueltas?|sueltos)$/i;
  const claveAlb = n => SENC.test(String(n).trim()) ? '#sencillos' : norm(quitaFormato(n));
  const JUNK = /^(various( artists)?|varios( artistas)?|va|unknown( artist)?|artista desconocido|desconocido|sin artista|new folder|nueva carpeta|untitled|sin t[ií]tulo|music|m[uú]sica)$/i;
  const VARIOS_ART = /,|;|\s(feat\.?|ft\.?|featuring)\s/i;
  const artistas = new Map();       // claveArt -> nombre de la carpeta que queda
  const albumesCache = new Map();   // carpeta de artista -> Map(claveAlb -> carpeta de album que queda)
  const vaciando = new Set();       // carpetas de la biblioteca que se vacian en esta vuelta (no se les arregla nada adentro)
  async function albumesDe(art) { if (!albumesCache.has(art)) { const m = new Map(); for (const n of await subcarpetas(path.join(MUSIC, art))) if (!m.has(claveAlb(n))) m.set(claveAlb(n), n); albumesCache.set(art, m) } return albumesCache.get(art) }
  async function listarTodo(d, out = [], prof = 0) { if (prof > 4) return out; let es; try { es = await fsp.readdir(d, { withFileTypes: true }) } catch { return out }
    for (const e of es) { const p = path.join(d, e.name); if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) await listarTodo(p, out, prof + 1);
      else if (e.isFile()) { try { const st = await fsp.stat(p); out.push({ ruta: p, nombre: e.name, ext: lc(path.extname(e.name)), dir: d, tam: st.size, mt: st.mtimeMs }) } catch {} } }
    return out }
  const tituloDe = n => path.basename(n, path.extname(n)).replace(/^\d{1,2}(-\d{1,3})?\s*[-.]?\s*/, '').trim();
  // Busca en una carpeta de album la misma pista (mismo numero y titulo, o mismo titulo si no tiene numero)
  function mismaPista(nombres, n) {
    const m = /^(\d{1,2}(?:-\d{1,3})?)\s*[-.]?\s/.exec(n), t = tituloDe(n);
    return nombres.find(x => AUD.has(lc(path.extname(x))) && (lc(x) === lc(n) || (() => { const mx = /^(\d{1,2}(?:-\d{1,3})?)\s*[-.]?\s/.exec(x);
      if (m && mx && +m[1].split('-').pop() !== +mx[1].split('-').pop()) return false;
      if (m && mx && m[1].includes('-') && mx[1].includes('-') && +m[1].split('-')[0] !== +mx[1].split('-')[0]) return false;  // otro disco
      return mismaVersion(tituloDe(x), t) })())) }
  /* Juntar una carpeta de la biblioteca dentro de otra (mismo artista o mismo album con otro nombre). Archivo por archivo:
     - cancion que no esta: se mueve. La misma cancion: identica -> a la Papelera; si dura igual, se queda la de mejor calidad
       (la otra a la Papelera); si dura distinto, no se toca. - imagenes y otros: se mueven si alla no hay uno igual; si no, a la Papelera. */
  // Lo que va a entrar a cada carpeta de la biblioteca en esta vuelta (por lo que se junta): carpeta -> nombre -> donde esta ahora
  const entrando = new Map();
  const casoDe = new Map();   // carpeta de artista -> el mismo nombre con las mayusculas oficiales (se renombra al final)
  const realDe = (d, n) => { const m = entrando.get(lc(d)); return m && m.has(lc(n)) ? m.get(lc(n)) : path.join(d, n) };
  async function fusiona(f, dest, nota, lote, extra, opc) {
    if (!agrega('fusion', f, dest, nota, lote, extra)) return false;
    const d = lc(path.dirname(dest)); if (!entrando.has(d)) entrando.set(d, new Map()); entrando.get(d).set(lc(path.basename(dest)), f.ruta);
    // etiquetas: el nombre del artista como la carpeta que queda (tildes, "; " entre artistas), en la misma vuelta
    if (ETIQUETABLE.has(f.ext)) { const [art, alb] = path.relative(MUSIC, dest).split(path.sep), t = await etiquetas(f.ruta);
      const cam = arreglosLocales(t, casoDe.get(art) || art, SENC.test(alb || ''));
      // "A & B\Sencillos" -> A: el artista del album es A, y en ARTIST los dos separados con "; " (la guia)
      if (opc && opc.principal) { if ((t.albumartist || '') !== art) cam.ALBUMARTIST = [t.albumartist || '', art];
        if (t.artist && norm(t.artist) === norm(opc.de)) { const x = t.artist.split(/\s+(?:&|x)\s+|\s*[,;]\s*/i).map(y => y.trim()).filter(Boolean).join('; '); if (x !== t.artist) cam.ARTIST = [t.artist, x] } }
      if (opc && opc.disco && numero(t.disc) !== opc.disco) cam.DISCNUMBER = [t.disc || '', String(opc.disco)];
      if (opc && opc.anio && !anioDe(t.year)) cam.DATE = [t.year || '', opc.anio];
      if (Object.keys(cam).length) items.push({ i: items.length, tipo: 'etiquetas', grupo: ETIQ.etiquetas, de: null, a: dest, deC: 'Etiquetas', aC: corto(dest), tam: 0, mt: 0, nota: '', lote, cambios: cam }) }
    return true }
  async function juntarCarpeta(de, a, nota, lote, opc) {
    vaciando.add(lc(de));
    const fs_ = await listarTodo(de);
    async function enDestino(d) { const m = entrando.get(lc(d)); return (await archivosDe(d)).concat(m ? [...m.keys()] : []) }
    for (const f of fs_) {
      let rel = path.relative(de, f.ruta);
      // disco N: "03 - Titulo" -> "N-03 - Titulo" (en la misma carpeta del album)
      if (opc && opc.disco && AUD.has(f.ext)) { const m = /^(\d{1,3})\s*[-.]?\s+(.+)$/.exec(f.nombre);
        if (m && !/^\d{1,2}-\d{1,3}\s/.test(f.nombre)) rel = `${opc.disco}-${String(+m[1]).padStart(2, '0')} - ${m[2].replace(/^[-.\s]+/, '')}` }
      const dest = path.join(a, rel), dd = path.dirname(dest), hay = await enDestino(dd);
      if (mismo(dest, f.ruta)) { if (AUD.has(f.ext) && opc && opc.disco && ETIQUETABLE.has(f.ext)) { const t = await etiquetas(f.ruta); if (numero(t.disc) !== opc.disco)
          items.push({ i: items.length, tipo: 'etiquetas', grupo: ETIQ.etiquetas, de: null, a: dest, deC: 'Etiquetas', aC: corto(dest), tam: 0, mt: 0, nota: '', lote, cambios: { DISCNUMBER: [t.disc || '', String(opc.disco)] } }) } continue }
      if (AUD.has(f.ext)) {
        const igual = mismaPista(mismo(dd, path.dirname(f.ruta)) ? hay.filter(x => lc(x) !== lc(f.nombre)) : hay, path.basename(rel));
        if (!igual) { await fusiona(f, dest, nota, lote, null, opc); continue }
        const otra = realDe(dd, igual), pendiente = !mismo(otra, path.join(dd, igual));
        if (await identicos(f.ruta, otra)) { agrega('duplicado', f, aDuplicados(f.ruta), 'idéntico bit a bit a ' + corto(otra), 'Duplicados'); continue }
        const [qn, qv] = await Promise.all([calidad(f.ruta), calidad(otra)]);
        if (qn.seg && qv.seg && Math.abs(qn.seg - qv.seg) > 10) { revisar.push(`${corto(otra)} y ${corto(f.ruta)} se llaman igual pero duran distinto (no se tocaron)`); continue }
        if (mejor(qn, qv) <= 0) { agrega('duplicado', f, aDuplicados(f.ruta), `ya está ${corto(otra)} con igual o mejor calidad (${txtCalidad(qv)}; esta es ${txtCalidad(qn)})`, 'Duplicados'); continue }
        if (pendiente) { revisar.push(`${corto(f.ruta)}: se ordena la próxima vez (otra copia entra ahora a esa carpeta)`); continue }
        const so = await fsp.stat(otra);
        if (!agrega('reemplazo', { ruta: otra, tam: so.size, mt: so.mtimeMs }, aDuplicados(otra), `se cambia por una mejor: ${txtCalidad(qn)} en vez de ${txtCalidad(qv)}`, lote)) continue;
        await fusiona(f, mismo(otra, dest) ? dest : path.join(dd, path.basename(igual, path.extname(igual)) + f.ext), nota, lote, { cambia: true }, opc); continue }
      if (mismo(dd, path.dirname(f.ruta))) continue;  // imagenes y otros de un disco que se queda en su carpeta
      if (VID.has(f.ext)) { revisar.push(`Un video dentro de la música (no se tocó): ${corto(f.ruta)}`); continue }
      const portada = /^(cover|folder|front)\.(jpe?g|png)$/i.test(f.nombre);
      if (hay.some(x => lc(x) === lc(f.nombre)) || (portada && hay.some(x => /^(cover|folder|front)\.(jpe?g|png)$/i.test(x)))) agrega('resto', f, aDuplicados(f.ruta), 'ya hay uno ahí', lote, { carpeta: de });
      else { await fusiona(f, dest, nota, lote); hay.push(f.nombre) } } }

  // ---- 1) LA BIBLIOTECA: carpetas con nombres parecidos se juntan (Hernán, 13 dic) ----
  const nombresArt = (await subcarpetas(MUSIC)).filter(n => !/^[_.]/.test(n));
  const basura = nombresArt.filter(n => JUNK.test(n.trim()));
  async function cuentaAud(d) { let n = 0; for (const x of await archivosDe(d)) if (AUD.has(lc(path.extname(x)))) n++;
    for (const s of await subcarpetas(d)) for (const x of await archivosDe(path.join(d, s))) if (AUD.has(lc(path.extname(x)))) n++; return n }
  const grupos = new Map();
  for (const n of nombresArt) { if (JUNK.test(n.trim())) continue; const k = claveArt(n); if (!k) continue; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(n) }
  // "Jhay Cortez, J. Balvin, Bad Bunny" -> va con "Jhay Cortez". Pedido (18 dic): si "Jhay Cortez" no tiene carpeta, se crea
  // (antes se saltaba). "A & B" y "A x B" van a A solo si la carpeta tiene unicamente Sencillos y no es un duo con nombre propio
  // (un duo con album propio sigue con carpeta conjunta: "J Balvin & Bad Bunny\OASIS (2019)").
  const multiDe = new Set(), nuevoPrincipal = new Map();
  async function soloSencillos(d) { const ss = await subcarpetas(d); return ss.every(x => SENC.test(x.trim())) && (ss.length > 0 || (await archivosDe(d)).some(x => AUD.has(lc(path.extname(x))))) }
  for (const n of nombresArt) { if (JUNK.test(n.trim())) continue;
    let pr = '';
    if (VARIOS_ART.test(n)) { if (!UNO_SOLO.test(n)) pr = principal(n) }
    else if (DUO.test(n) && await soloSencillos(path.join(MUSIC, n)) && !(await esUnArtista(n))) pr = DUO.exec(n)[1].trim();
    const k0 = claveArt(n), k = claveArt(pr); if (!pr || !k || k === k0 || !grupos.has(k0)) continue;
    if (!grupos.has(k)) { grupos.set(k, []); nuevoPrincipal.set(k, nombreSeguro(pr)) }
    grupos.get(k).push(n); multiDe.add(n); const g = grupos.get(k0); g.splice(g.indexOf(n), 1); if (!g.length) grupos.delete(k0) }
  const conAcento = n => /[^\x00-\x7f]/.test(n) ? 1 : 0;
  // Que albumes estan en carpetas de 3 o mas artistas distintos (recopilaciones repartidas)
  const albArtistas = new Map(), sumaAlbArt = (kr, a) => { if (!kr || !a) return; if (!albArtistas.has(kr)) albArtistas.set(kr, new Set()); albArtistas.get(kr).add(a) };
  const anioCarpeta = al => (/\(((?:19|20)\d{2})\)\s*$/.exec(al) || [])[1] || '';
  for (const n of nombresArt) { if (JUNK.test(n.trim())) continue;
    for (const al of await subcarpetas(path.join(MUSIC, n))) if (!SENC.test(al.trim())) sumaAlbArt(claveRecop(al.replace(/\s*\((19|20)\d{2}\)\s*$/, ''), anioCarpeta(al)), claveArt(principal(n))) }
  const recopBib = al => RECOP.test(al) || (albArtistas.get(claveRecop(al.replace(/\s*\((19|20)\d{2}\)\s*$/, ''), anioCarpeta(al))) || new Set()).size >= 3;
  const porDentroBib = [];   // sencillos que salen de una recopilacion de la biblioteca y necesitan la portada adentro
  const cupoOficial = { n: MAX_OFICIAL, cambio: false }, cupoAnio = { n: 20, cambio: false }, cupoCanal = { n: 20 };
  // Primero se decide el nombre que queda en cada grupo (y el oficial de iTunes); despues se juntan los grupos que terminan con el
  // mismo nombre ("Bob Marley" + "Bob Marley & The Wailers", "Banda Sinaloense MS..." + "Banda MS...").
  const entradas = new Map(), infoDe = new Map();
  for (const [k, g] of grupos) {
    if (!g.length) continue;
    let fin = g[0];
    if (g.every(n => multiDe.has(n))) fin = nuevoPrincipal.get(k) || nombreSeguro(principal(g[0]));   // el artista principal no tenia carpeta: se crea
    else if (g.length > 1) {
      const cn = []; for (const n of g) cn.push({ n, c: await cuentaAud(path.join(MUSIC, n)), multi: multiDe.has(n) || VARIOS_ART.test(n) ? 1 : 0 });
      cn.sort((a, b) => (a.multi - b.multi) || (b.c - a.c) || (conAcento(b.n) - conAcento(a.n)) || a.n.localeCompare(b.n));
      fin = cn[0].n; }
    let caso = '';
    if (!VARIOS_ART.test(fin) && !DUO.test(fin)) { const inf = await artistaInfo(fin, cupoOficial).catch(() => null); if (inf) infoDe.set(k, inf);
      const of = inf && inf.oficial;
      // Solo cambian mayusculas ("Tito rojas" -> "Tito Rojas"): la carpeta se renombra al final (en Windows es la misma carpeta)
      if (of && of !== fin && lc(of) === lc(fin)) { if (g.length === 1) caso = nombreSeguro(of) }
      else if (of && of !== fin && (norm(of) === norm(fin) || contenidas(of, fin))) fin = nombreSeguro(of) }
    entradas.set(k, { k, g: [...g], fin, caso }) }
  // "Bob Marley" va con "Bob Marley & The Wailers" (el artista con su banda), y los que terminaron con el mismo nombre oficial
  const BANDA = /^(.+?)\s+(?:&|and|y)\s+(?:the|los|las|la|su|sus)\s+\S.*$/i;
  for (const e of [...entradas.values()]) { const m = BANDA.exec(e.fin); if (!m) continue;
    const o = entradas.get(claveArt(m[1])); if (o && o !== e) { e.g.push(...o.g); entradas.delete(o.k); o.fusionado = e } }
  for (const e of [...entradas.values()]) { const k2 = claveArt(e.fin); if (k2 === e.k) continue;
    const o = entradas.get(k2); if (o && o !== e) { o.g.push(...e.g); entradas.delete(e.k) } }
  for (const e of entradas.values()) { for (const n of e.g) if (claveArt(n) !== e.k) artistas.set(claveArt(n), e.fin); artistas.set(claveArt(e.fin), e.fin) }
  for (const { k, g, fin, caso } of entradas.values()) {
    artistas.set(k, fin);
    if (caso) { const de = path.join(MUSIC, fin); casoDe.set(fin, caso);
      items.push({ i: items.length, tipo: 'carpeta', grupo: ETIQ.carpeta, de, a: path.join(MUSIC, caso), deC: corto(de), aC: corto(path.join(MUSIC, caso)), tam: 0, mt: 0,
        nota: `nombre oficial del artista: «${caso}»`, lote: `Music\\${caso}`, bibOrigen: true }) }
    // Pedido (F): una carpeta que es un canal de YouTube ("D.D Music\Sencillos\En La De Ella (Remix House).flac"), no un artista
    // (iTunes no la conoce y solo tiene Sencillos): cada remix va a Sencillos del artista de la cancion original, con su portada.
    const inf = infoDe.get(k);
    // 19 dic: "D.D Music" si existe en iTunes como artista, asi que tambien cuenta como canal cada remix que no lleva su nombre
    if (inf && !caso && g.length === 1 && await soloSencillos(path.join(MUSIC, fin))) {
      for (const sd of await subcarpetas(path.join(MUSIC, fin))) { const dS = path.join(MUSIC, fin, sd);
        for (const f of await listarTodo(dS)) { if (!AUD.has(f.ext) || cupoCanal.n <= 0) continue;
          const t = await etiquetas(f.ruta), tit = t.title || tituloDe(f.nombre); if (!/[(\[]|\s-\s/.test(tit)) continue;
          if (inf.conocido && !remixAjeno(tit, fin)) continue;
          cupoCanal.n--; const o = await remixDeCanal(tit); if (!o || claveArt(principal(o.artista)) === claveArt(fin)) continue;
          const carp = await carpetaArtista({ artist: o.artista }, false); if (!carp) continue;
          const sen = (await albumesDe(carp)).get('#sencillos') || 'Sencillos', dest = path.join(MUSIC, carp, sen, nombreSeguro(o.titulo) + f.ext), lote = `Music\\${carp}\\${sen}`;
          if (!(await destinoLibre('fusion', f, dest, `«${fin}» es un canal, no el artista: ${o.enTiendas ? '' : 'remix de '}«${o.portada}» de ${o.artista}`, lote))) continue;
          vaciando.add(lc(dS)); const d = lc(path.dirname(dest)); if (!entrando.has(d)) entrando.set(d, new Map()); entrando.get(d).set(lc(path.basename(dest)), f.ruta);
          if (!ETIQUETABLE.has(f.ext)) continue;
          const cam = {}, pon = (K, v0, v1) => { if ((v0 || '') !== (v1 || '')) cam[K] = [v0 || '', v1] };
          pon('TITLE', t.title, o.titulo); pon('ARTIST', t.artist, o.artista); pon('ALBUMARTIST', t.albumartist, carp); pon('ALBUM', t.album, o.titulo);
          if (t.track) pon('TRACKNUMBER', t.track, null); if (!anioDe(t.year) && o.anio) pon('DATE', t.year, o.anio);
          if (Object.keys(cam).length) items.push({ i: items.length, tipo: 'etiquetas', grupo: ETIQ.etiquetas, de: null, a: dest, deC: 'Etiquetas (remix de un canal)', aC: corto(dest), tam: 0, mt: 0, nota: '', lote, cambios: cam });
          if (!t.foto) porDentroBib.push({ archivo: dest, artista: principal(o.artista), titulo: o.portada, lote }) } } }
    // los albumes de todas las carpetas del grupo: los repetidos ("OASIS" y "OASIS (2019)") quedan en una; "Singles" -> "Sencillos"
    const albs = new Map(), sueltas = [];
    for (const n of g) { const dArt = path.join(MUSIC, n);
      for (const al of await subcarpetas(dArt)) { const ka = claveAlb(al); if (!ka) continue; if (!albs.has(ka)) albs.set(ka, []); albs.get(ka).push({ d: path.join(dArt, al), al, art: n }) }
      if (n !== fin) for (const x of await archivosDe(dArt)) sueltas.push({ de: path.join(dArt, x), x, art: n }) }
    const mapa = new Map();
    const senFin = (albs.get('#sencillos') || []).find(x => x.art === fin && /^sencillos$/i.test(x.al)), nomSen = senFin ? senFin.al : 'Sencillos';
    for (const [ka, xs] of albs) {
      let nom, anioWeb = '';
      // Una recopilacion dentro de la carpeta de un artista (Hernán, 18 dic): cada cancion va a Sencillos de su artista principal,
      // con las etiquetas de sencillo (ALBUM = la cancion, sin numero de pista ni COMPILATION). La guia.
      if (ka !== '#sencillos' && xs.some(x => recopBib(x.al))) {
        for (const x of xs) { vaciando.add(lc(x.d));
          for (const f of await listarTodo(x.d)) { if (!AUD.has(f.ext)) continue;
            const t = await etiquetas(f.ruta), tit = nombreSeguro(t.title || tituloDe(f.nombre)); if (!tit) continue;
            const carp = (await carpetaArtista(Object.assign({}, t, { albumartist: '' }), false)) || fin;
            const sen = carp === fin ? nomSen : ((await albumesDe(carp)).get('#sencillos') || 'Sencillos');
            const dest = path.join(MUSIC, carp, sen, tit + f.ext), lote = `Music\\${carp}\\${sen}`;
            if (!(await destinoLibre('fusion', f, dest, `venía en la recopilación «${x.al}»: a Sencillos de «${carp}»`, lote))) continue;
            const d = lc(path.dirname(dest)); if (!entrando.has(d)) entrando.set(d, new Map()); entrando.get(d).set(lc(path.basename(dest)), f.ruta);
            if (!ETIQUETABLE.has(f.ext)) continue;
            const cam = arreglosLocales(t, carp, true), pon = (K, v0, v1) => { if ((v0 || '') !== (v1 || '')) cam[K] = [v0 || '', v1] };
            pon('ALBUMARTIST', t.albumartist, carp); pon('ALBUM', t.album, sinFeat(t.title || tit));
            if (t.track) pon('TRACKNUMBER', t.track, null); if (t.disc) pon('DISCNUMBER', t.disc, null); if (t.compilation) pon('COMPILATION', t.compilation, null);
            if (Object.keys(cam).length) items.push({ i: items.length, tipo: 'etiquetas', grupo: ETIQ.etiquetas, de: null, a: dest, deC: 'Etiquetas de sencillo', aC: corto(dest), tam: 0, mt: 0, nota: '', lote, cambios: cam });
            if (!t.foto) porDentroBib.push({ archivo: dest, artista: principal(t.artist) || carp, titulo: t.title || tit, lote }) } }
        continue; }
      if (ka === '#sencillos') nom = xs.find(x => x.art === fin && /^sencillos$/i.test(x.al)) ? xs.find(x => x.art === fin && /^sencillos$/i.test(x.al)).al : 'Sencillos';
      else { anioWeb = ''; const cn = []; for (const x of xs) cn.push(Object.assign({ c: await cuentaAud(x.d), anio: /\((19|20)\d{2}\)\s*$/.test(x.al) ? 1 : 0, propio: x.art === fin ? 1 : 0, fmt: conFormato(x.al) ? 1 : 0 }, x));
        // primero el nombre sin "(Flac)" y otras etiquetas de formato (Hernán, 18 dic); y se le quitan si todos las traen
        cn.sort((a, b) => (a.fmt - b.fmt) || (b.anio - a.anio) || (b.c - a.c) || (b.propio - a.propio) || (conAcento(b.al) - conAcento(a.al)) || a.al.localeCompare(b.al));
        nom = quitaFormato(cn[0].al) ? nombreSeguro(quitaFormato(cn[0].al)) : cn[0].al;
        // La guia: el ano va en el nombre de la carpeta. Si falta y las canciones lo traen, "Album" -> "Album (Ano)"
        if (!cn[0].anio) { let an = '';
          for (const x of xs) { for (const n of await archivosDe(x.d)) if (ETIQUETABLE.has(lc(path.extname(n)))) { const t = await etiquetas(path.join(x.d, n)); an = anioDe(t.year0) || anioDe(t.year); if (an) break } if (an) break }
          // Pedido (F): si las canciones tampoco lo traen, se busca en iTunes/Deezer ("Tito Rojas\Bomba Salsera" -> "Bomba Salsera (AAAA)")
          if (!an) { an = await anioAlbum(fin, nom, cupoAnio); if (an) anioWeb = an }
          if (an) nom = nombreSeguro(`${nom} (${an})`) } }
      mapa.set(ka, nom);
      const destino = path.join(MUSIC, fin, nom);
      // Varios discos ("(Disc 3)", "(CD1)"): cada carpeta trae su numero de disco; los archivos pasan a "N-NN - Titulo" con DISCNUMBER
      const conDiscos = ka !== '#sencillos' && xs.some(x => discoDe(x.al));
      for (const x of xs) { const disco = conDiscos ? (discoDe(x.al) || 1) : 0;
        if (!mismo(x.d, destino) || disco) await juntarCarpeta(x.d, destino, x.art !== fin ? (multiDe.has(x.art) ? `de «${x.art}»: va al artista principal «${fin}»` : norm(x.art) === norm(fin) ? `nombre oficial del artista: «${fin}»` : `se junta con «${fin}» (mismo artista)`) : disco ? `disco ${disco} de «${nom}»` : `se junta con «${nom}» (mismo álbum)`,
          `Music\\${fin}\\${nom}`, Object.assign({}, multiDe.has(x.art) || (x.art !== fin && norm(x.art) !== norm(fin)) ? { principal: fin, de: x.art } : {}, disco ? { disco } : {}, anioWeb ? { anio: anioWeb } : {})); } }
    albumesCache.set(fin, mapa);
    for (const s of sueltas) { let st; try { st = await fsp.stat(s.de) } catch { continue } if (!st.isFile()) continue;
      const f = { ruta: s.de, nombre: s.x, ext: lc(path.extname(s.x)), dir: path.dirname(s.de), tam: st.size, mt: st.mtimeMs };
      vaciando.add(lc(path.dirname(s.de)));
        if (await destinoLibre('fusion', f, path.join(MUSIC, fin, s.x), `se junta con «${fin}» (mismo artista)`, `Music\\${fin}`)) {
        const d = lc(path.join(MUSIC, fin)); if (!entrando.has(d)) entrando.set(d, new Map()); entrando.get(d).set(lc(s.x), s.de) } } }

  if (cupoOficial.cambio || cupoAnio.cambio) await guardarOficiales();

  const canciones = [];
  // ---- 2) DESCARGAS ----
  const lossy = [];
  for (const [dir, fs_] of porDir) {
    const aud = fs_.filter(f => AUD.has(f.ext)); if (!aud.length) continue;
    if (dirsConVideo.has(lc(dir))) { revisar.push(`Audio junto a un video (no se tocó): ${corto(dir)}`); continue }
    // La biblioteca es solo FLAC y WAV. Un MP3/M4A... de Soulseek o de las redes no sirve: a la Papelera (la canción vuelve a Faltan)
    for (const f of aud) { if (f.ext !== '.flac' && f.ext !== '.wav') { lossy.push(f); continue }
      const t = await etiquetas(f.ruta); canciones.push({ f, t, t0: t, suelto: esFija(dir) }) } }
  for (const f of lossy) {
    if (enRedes(f.ruta)) agrega('noflac', f, f.ruta + '#papelera', `es ${f.ext.slice(1).toUpperCase()}: la biblioteca es solo FLAC y WAV`, 'No son FLAC ni WAV');
    else revisar.push(`No es FLAC ni WAV (${f.ext.slice(1).toUpperCase()}); está fuera de las carpetas de descargas, no se tocó: ${corto(f.ruta)}`) }
  // ---- 3) LO QUE QUEDO MAL UBICADO EN LA BIBLIOTECA: _Nuevos (de antes), "Various Artists", "Unknown Artist"... se ubica por sus etiquetas ----
  for (const d of [NUEVOS, ...basura.map(n => path.join(MUSIC, n))]) {
    for (const f of await listarTodo(d)) { if (f.ext !== '.flac' && f.ext !== '.wav') continue;
      const t = await etiquetas(f.ruta); canciones.push({ f, t, t0: t, suelto: mismo(f.dir, d) || mismo(f.dir, NUEVOS), deBib: true }) } }
  // ---- DJ POOL: titulos con basura y artistas que no son artistas ("129", "Dream Sound Media") (Hernán, 18 dic) ----
  for (const c of canciones) {
    const t = c.t; if (!t.title && !t.artist) continue;
    let titulo = limpiarDJ(t.title, t.artist), artista = t.artist || '', aa = t.albumartist || '', nota = '';
    if (artistaBasura(artista) || artistaBasura(aa)) {
      if (artistaBasura(aa)) aa = '';
      if (!artista || artistaBasura(artista)) { const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(titulo);
        if (m && !/^\d+$/.test(m[1].trim())) { artista = m[1].trim().replace(/\s+(?:x|vs\.?)\s+/gi, '; '); titulo = m[2].trim(); nota = `el artista «${t.artist}» no es un artista: se tomó del título` }
        else { artista = ''; nota = `el artista «${t.artist || t.albumartist}» no es un artista` } } }
    if (STOCK.test(titulo) || STOCK.test(artista)) { c.stock = true; artista = ''; aa = '' }
    if (titulo === (t.title || '') && artista === (t.artist || '') && aa === (t.albumartist || '')) continue;
    c.t = Object.assign({}, t, { title: titulo, artist: artista, albumartist: aa });
    if (titulo !== (t.title || '') && !nota) nota = 'se limpió el título (basura de DJ pool)';
    c.limpiado = nota; if (artista) c.ponerEtiquetas = true; }
  // ---- REMIXES DE CANALES (pedido F): "D.D Music" no es un artista (iTunes no lo conoce); el artista es el de la cancion original ----
  let consultasNombre = 0;
  for (const c of canciones) { const t = c.t; if (!t.title || !t.artist || !/[(\[]|\s-\s/.test(t.title)) continue;
    const inf = await artistaInfo(principal(t.artist), cupoOficial).catch(() => null); if (!inf || (inf.conocido && !remixAjeno(t.title, principal(t.artist)))) continue;
    if (consultasNombre >= MAX_BUSQ) break; consultasNombre++;
    const o = await remixDeCanal(t.title); if (!o || claveArt(principal(o.artista)) === claveArt(principal(t.artist))) continue;
    c.t = Object.assign({}, t, { artist: o.artista, albumartist: '', title: o.titulo, album: '', track: '', year: t.year || o.anio });
    c.portadaTitulo = o.portada; c.ponerEtiquetas = true;
    c.limpiado = `«${t.artist}» es un canal, no el artista: es ${o.enTiendas ? '' : 'un remix de '}«${o.portada}» de ${o.artista} (${o.fuente})` }
  // ---- SIN ETIQUETAS (casi siempre WAV de aMule/qBittorrent): se lee "Artista - Título" del nombre del archivo
  // y se confirma en iTunes/Deezer. Si no se puede confirmar, va a la carpeta del artista solo si esa carpeta ya existe.
  let reconocidos = 0; const porCarpeta = new Map(); for (const c of canciones) porCarpeta.set(lc(c.f.dir), (porCarpeta.get(lc(c.f.dir)) || 0) + 1);
  for (const c of canciones) {
    if (c.t.title && (c.t.artist || c.t.albumartist)) continue;
    const g = delNombre(c.f.nombre);
    let ok = null;
    if (g && consultasNombre < MAX_BUSQ) { consultasNombre++; ok = await datosSencillo(g.artista, g.titulo).catch(() => null) }
    if (ok) { c.t = Object.assign({}, c.t, { artist: ok.artista, title: ok.titulo, year: c.t.year || ok.anio || g.anio, album: c.t.album || '' });
      c.adivinado = `sin etiquetas: por el nombre del archivo, confirmado en ${ok.fuente}`; c.ponerEtiquetas = true; continue }
    // Pedido (13 dic): "hay que buscar la informacion en algun lado". Se reconoce el audio con Shazam (como el boton 🎤 de Buscar)
    // y se confirma el nombre oficial en iTunes/Deezer. Solo se manda la huella del audio, no el audio.
    if (reconocerArchivo && reconocidos < MAX_RECONOCER) {
      reconocidos++;
      let r = null; try { r = await reconocerArchivo(c.f.ruta) } catch (e) { r = { ok: false, error: e.message } }
      if (r && r.ok && r.artista && r.titulo) {
        const of = await datosSencillo(principal(r.artista), r.titulo).catch(() => null);
        c.t = Object.assign({}, c.t, { artist: of ? of.artista : r.artista, title: of ? of.titulo : r.titulo, year: c.t.year || (of && of.anio) || anioDe(r.anio), album: '', track: '', compilation: '' });
        c.adivinado = `sin etiquetas: se reconoció el audio con Shazam («${r.artista} – ${r.titulo}»)${of ? ', confirmado en ' + of.fuente : ''}`; c.ponerEtiquetas = true; continue }
      if (r && r.error) c.errorRecon = r.error;
      if (reconocidos < MAX_RECONOCER) await new Promise(z => setTimeout(z, 1500)) }  // Shazam pide no apurarlo
    else if (reconocerArchivo) c.esperaRecon = true;
    // Pedido (F): sin "Artista - Titulo" en el nombre: se busca solo el titulo ("08 All Exhale (Rude Solo Remix).wav"), con la carpeta como pista
    if (!g && consultasNombre < MAX_BUSQ) {
      const tit = limpiarDJ(path.basename(c.f.nombre, c.f.ext).replace(/_/g, ' ').replace(/\[[^\]]*\]/g, ' ').replace(/^\s*\d{1,3}\s*[-.)]?\s+/, '').replace(/\s+/g, ' ').trim(), '');
      if (tit) { consultasNombre++;
        const o = await datosPorTitulo(tit, [path.basename(c.f.dir), path.basename(path.dirname(c.f.dir))]).catch(() => null);
        if (o) { c.t = Object.assign({}, c.t, { artist: artistasGuia(o.artista), title: o.titulo, year: c.t.year || o.anio, album: '', track: '' });
          c.adivinado = `sin etiquetas: por el nombre del archivo («${tit}»), encontrado en ${o.fuente}`; c.ponerEtiquetas = true; continue } } }
    if (g && artistas.has(claveArt(g.artista))) { c.t = Object.assign({}, c.t, { artist: g.artista, title: g.titulo, year: c.t.year || g.anio });
      c.adivinado = 'sin etiquetas: por el nombre del archivo (no se pudo confirmar en internet)'; c.ponerEtiquetas = true }
    else if (g) c.pareceSer = `${g.artista} – ${g.titulo}`; }
  // ---- REVISION DEL AUDIO (verificar.js) antes de pasar nada a la biblioteca ----
  // Lo claro (falso FLAC, falso hi-res, no es la cancion) NO pasa: la revision automatica lo manda sola a la Papelera
  // (los falsos FLAC tambien a la lista "Falsos Flac"). Las dudosas pasan, como dice la guia. Lo que ya esta en la biblioteca no se revisa aqui.
  const retenidas = [];
  if (verificarUna) {
    const t1 = Date.now(); let claros = 0;
    for (let i = 0; i < canciones.length; i++) {
      const c = canciones[i]; if (c.deBib) continue;
      const tarde = Date.now() - t1 > PRESUPUESTO_REVISION;
      let r = null; try { r = await verificarUna(c.f.ruta, { soloCache: tarde }) } catch (e) { r = { veredicto: 'error', motivo: 'No pude revisar el audio: ' + e.message } }
      let tipo = '';
      if (!r) tipo = tarde ? 'pendiente' : '';                   // null sin estar tarde: el archivo ya no esta; se deja como venia
      else if (r.bien) tipo = '';                                // usted dijo que esta bien
      else if (r.claro) tipo = 'falso';
      else if (r.veredicto === 'error') tipo = 'error';
      if (!tipo) continue;
      const aparte = tipo === 'falso';
      if (aparte) claros++;
      retenidas.push({ clave: r ? r.clave : '', id: '', corte: r ? r.corte || 0 : 0, khz: r ? r.khz || 0 : 0, curva: null, bits: r ? r.bits || 0 : 0, bitsReales: r ? r.bitsReales || 0 : 0, huecos: r && r.huecos != null ? r.huecos : null,
        falsoAudio: !!r && ['falso', 'hires', 'probable'].includes(r.veredicto), tipo, deC: corto(c.f.ruta), nombre: c.f.nombre, aparte, ruta: c.f.ruta,
        motivo: tipo === 'pendiente' ? 'Todavía no se revisó el audio (eran muchas); se revisa la próxima vez que toque Ordenar' : r.motivo || '' });
      canciones.splice(i--, 1); }
    for (let i = retenidas.length - 1; i >= 0; i--) { if (!(await existe(retenidas[i].ruta))) retenidas.splice(i, 1); else delete retenidas[i].ruta }
    if (claros && verificarAhora) setTimeout(() => { try { verificarAhora() } catch {} }, 1000); }
  // ---- ETIQUETAS: comparar con iTunes/Deezer (solo FLAC, que es lo que se puede reescribir sin tocar el audio) ----
  // Recopilaciones sin "Various Artists": el mismo album en 3 o mas artistas (contando la biblioteca y lo que llega), nombre de
  // recopilacion, o pista mayor que 50 (Hernán, 18 dic)
  for (const c of canciones) { const t = c.t; if (!t.album) continue;
    sumaAlbArt(claveRecop(t.album, anioDe(t.year0) || anioDe(t.year)), claveArt(principal(t.albumartist && !VARIOS.test(t.albumartist) ? t.albumartist : t.artist))) }
  const esRecop = t => VARIOS.test(t.albumartist || '') || /^1$/.test(t.compilation || '') || (!!t.album && RECOP.test(t.album)) || numero(t.track) > 50 ||
    (!!t.album && (albArtistas.get(claveRecop(t.album, anioDe(t.year0) || anioDe(t.year))) || new Set()).size >= 3);
  let consultas = 0;
  const gruposEt = new Map();
  for (const c of canciones) if (ETIQUETABLE.has(c.f.ext) && c.t.title && (c.t.artist || c.t.albumartist)) {
    const k = lc(c.f.dir) + '|' + norm(c.t.album); if (!gruposEt.has(k)) gruposEt.set(k, []); gruposEt.get(k).push(c) }
  for (const g of gruposEt.values()) {
    const t0 = g[0].t, art = (t0.albumartist && !VARIOS.test(t0.albumartist)) ? t0.albumartist : principal(t0.artist);
    const album = (quitaFormato(t0.album) || t0.album || '').trim(), sencillo = !album || esRecop(t0) || (g.length < 3 && norm(sinFeat(album).replace(/\s*[-–(\[]\s*(single|sencillo|ep)\s*[)\]]?\s*$/i, '')) === norm(sinFeat(t0.title)));
    let oficial = null;
    if (consultas < MAX_BUSQ) { consultas++; oficial = await (sencillo ? datosSencillo(art, t0.title) : datosAlbum(art, album)).catch(() => null) }
    for (const c of g) {
      const cam = arreglosLocales(c.t, artistas.get(claveArt(art)) || '', sencillo);
      if (oficial) Object.assign(cam, sencillo ? arreglosSencillo(c.t, oficial) : arreglosAlbum(c.t, oficial));
      for (const k of Object.keys(cam)) if (cam[k][0] === cam[k][1]) delete cam[k];
      if (Object.keys(cam).length) { c.cambios = cam; c.fuente = oficial ? oficial.fuente : '';
        const M = { TITLE: 'title', ARTIST: 'artist', ALBUMARTIST: 'albumartist', ALBUM: 'album', DATE: 'year', TRACKNUMBER: 'track', DISCNUMBER: 'disc', COMPILATION: 'compilation' };
        c.t = Object.assign({}, c.t); for (const [k, v] of Object.entries(cam)) if (M[k]) c.t[M[k]] = v[1] == null ? '' : v[1]; } } }
  // Cuantas canciones del mismo album hay en cada carpeta (si son 3 o mas, es album aunque una se llame igual que el album)
  const cuenta = new Map(); for (const c of canciones) { const k = lc(c.f.dir) + '|' + norm(c.t.album); cuenta.set(k, (cuenta.get(k) || 0) + 1) }
  // Primero se decide el destino de cada cancion
  // Carpeta del artista (la guia): el artista principal oficial. Un album de un duo ("J Balvin & Bad Bunny") tiene carpeta conjunta;
  // "A, B, C" o "A feat. B" van a A. Si ya hay una carpeta con nombre parecido, se usa esa.
  async function carpetaArtista(t, esAlbum) {
    let base = (t.albumartist || '').trim(); if (VARIOS.test(base) || /^1$/.test(t.compilation || '') && !esAlbum) base = '';
    let art = esAlbum && base ? (VARIOS_ART.test(base) ? principal(base) : base) : principal(t.artist) || principal(base);
    if (!esAlbum) { const m = /^(.+?)\s+(?:&|x|y|and|\+)\s+.+$/i.exec(art); if (m && artistas.has(claveArt(m[1])) && !artistas.has(claveArt(art))) art = m[1].trim();
      // Pedido (18 dic): un sencillo de "A & B" o "A x B" va a A aunque A no tenga carpeta (salvo un duo con nombre propio)
      else if (DUO.test(art) && !artistas.has(claveArt(art)) && !(await esUnArtista(art))) art = DUO.exec(art)[1].trim() }
    if (!art || JUNK.test(art)) return null;
    const k = claveArt(art); if (!k) return null;
    if (!artistas.has(k)) artistas.set(k, nombreSeguro(art));
    return artistas.get(k); }
  const planM = [];
  for (const c of canciones) {
    const { f, t } = c, titulo = nombreSeguro(t.title || ''), album = (t.album || '').trim();
    const anio = anioDe(t.year0) || anioDe(t.year);
    const queda = nota => revisar.push(`${nota}; se queda donde está: ${corto(f.ruta)}`);
    const recopilacion = esRecop(t);
    const sinSingle = album.replace(/\s*[-–(\[]\s*(single|sencillo)\s*[)\]]?\s*$/i, '');
    const variasDelAlbum = (cuenta.get(lc(f.dir) + '|' + norm(album)) || 0) >= 3;
    // Recopilaciones (Bravo Hits, Now...) y canciones sin numero de pista: van a Sencillos del artista de la cancion (la guia)
    const esSencillo = recopilacion || !album || !numero(t.track) || /single/i.test(t.releasetype || '') || (norm(sinSingle) === norm(t.title) && !variasDelAlbum) || /[-(\[]\s*(single|sencillo)\s*[)\]]?\s*$/i.test(album);
    const carpArt = titulo ? await carpetaArtista(t, !esSencillo) : null;
    if (!titulo || !carpArt) { queda((c.pareceSer ? `Sin etiquetas; parece «${c.pareceSer}» pero no lo encontré en iTunes ni Deezer` : (c.stock ? 'Parece música de stock o para videos (no se sabe de qué artista es)' : 'No se sabe de quién es (sin etiquetas de artista o título)')) +
      (c.esperaRecon ? '; se reconoce el audio la próxima vez que toque Ordenar' : c.errorRecon ? `; no se pudo reconocer el audio (${c.errorRecon})` : reconocerArchivo ? '; Shazam tampoco la reconoció' : '')); continue }
    // WAV con el RIFF mal hecho: no se toca (ni se mueve ni se le escribe nada) y se anota en la lista "Para revisar"
    if (f.ext === '.wav') { let malo = await wavMalo(f.ruta);
      if (malo && !wavRoto(malo)) c.wavNota = malo + ': se rehace la cabecera (fmt y data tal cual)';
      else if (malo) { malo = malo.replace(/^roto: /, ''); queda(malo); items.push({ i: items.length, tipo: 'para-revisar', grupo: ETIQ['para-revisar'], de: null, a: f.ruta + '#revisar', deC: corto(f.ruta), aC: 'Lista Para revisar', tam: 0, mt: 0, nota: malo, lote: 'Para revisar', cancion: { t: sinFeat(t.title), a: principal(t.artist) || carpArt } }); continue } }
    // Cortada (menos de 30 s): no va a la biblioteca; a la lista "Para revisar" (para bajarla otra vez) y el archivo a la Papelera.
    // Una intro o un interludio de un album si pasa.
    { const seg = (await calidad(f.ruta)).seg;
      if (seg && seg < CORTA && !(INTRO.test(t.title || '') && !esSencillo)) {
        agrega('corta', f, f.ruta + '#papelera', `dura ${Math.round(seg)} s: está cortada`, 'Para revisar', { cancion: { t: sinFeat(t.title), a: principal(t.artist) || carpArt } }); continue } }
    // Lo que se supo sin etiquetas (por el nombre o por el audio) se le escribe adentro al FLAC: titulo, artista, ano
    if (c.ponerEtiquetas && ETIQUETABLE.has(f.ext)) { const cam = Object.assign({}, c.cambios || {}), t0 = c.t0 || {};
      for (const [K, k] of [['TITLE', 'title'], ['ARTIST', 'artist'], ['DATE', 'year']]) if (t[k] && t[k] !== (t0[k] || '')) cam[K] = [t0[k] || '', t[k]];
      if (Object.keys(cam).length) c.cambios = cam }
    const nomArt = principal(t.artist) || t.albumartist || '';
    const juntar = carpArt !== nomArt && claveArt(carpArt) === claveArt(nomArt) ? `se junta con la carpeta «${carpArt}»` : '';
    const nota0 = [c.adivinado, c.limpiado, juntar, recopilacion ? 'venía en una recopilación' : '', c.deBib ? 'estaba en ' + corto(f.dir) : ''].filter(Boolean).join(' · ');
    if (esSencillo && ETIQUETABLE.has(f.ext)) {
      // Una cancion de recopilacion (o sin pista) que pasa a Sencillos: etiquetas de sencillo (artista del album = el artista,
      // album = la cancion, sin "recopilacion" ni numero de pista), asi TicoVibes no la junta con la recopilacion
      const cam = Object.assign({}, c.cambios || {}), pon = (K, viejo, nuevo) => { if ((viejo || '') !== (nuevo || '')) cam[K] = [viejo || '', nuevo] };
      if (recopilacion || !t.albumartist || VARIOS.test(t.albumartist) || claveArt(t.albumartist) !== claveArt(carpArt)) pon('ALBUMARTIST', t.albumartist, carpArt);
      // "OMAAR & KAROL G" que fue a la carpeta de OMAAR: en ARTIST los dos separados con "; " (la guia)
      { const m = DUO.exec(t.artist || ''); if (m && claveArt(m[1]) === claveArt(carpArt)) pon('ARTIST', t.artist, t.artist.split(/\s+(?:&|x)\s+/i).map(y => y.trim()).join('; ')) }
      if (/^1$/.test(t.compilation || '')) pon('COMPILATION', t.compilation, null);
      if (recopilacion) { pon('ALBUM', t.album, sinFeat(t.title)); if (t.track) pon('TRACKNUMBER', t.track, null); if (t.disc) pon('DISCNUMBER', t.disc, null) }
      if (Object.keys(cam).length) c.cambios = cam }
    if (esSencillo) { const sen = (await albumesDe(carpArt)).get('#sencillos') || 'Sencillos';
      planM.push({ c, tipo: 'sencillo', art: carpArt, dest: path.join(MUSIC, carpArt, sen, titulo + f.ext), nota: nota0, lote: `Music\\${carpArt}\\${sen}` }); continue }
    const pista = numero(t.track);
    const albs = await albumesDe(carpArt), ka = claveAlb(album);
    const existia = albs.has(ka);
    const albLimpio = quitaFormato(album) || album;
    if (!existia) albs.set(ka, nombreSeguro(anio && !/\((19|20)\d{2}\)\s*$/.test(albLimpio) ? `${albLimpio} (${anio})` : albLimpio));
    // La carpeta del album que ya estaba no tiene el ano y esta cancion si lo trae: "Album" -> "Album (Ano)" (se junta todo ahi)
    else if (anio && !/\((19|20)\d{2}\)\s*$/.test(albs.get(ka)) && !vaciando.has(lc(path.join(MUSIC, carpArt, albs.get(ka))))) {
      const viejo = albs.get(ka), nuevo = nombreSeguro(`${viejo} (${anio})`);
      if (await existe(path.join(MUSIC, carpArt, viejo))) await juntarCarpeta(path.join(MUSIC, carpArt, viejo), path.join(MUSIC, carpArt, nuevo), `el álbum lleva el año: «${nuevo}»`, `Music\\${carpArt}\\${nuevo}`);
      albs.set(ka, nuevo) }
    const carpAlb = albs.get(ka);
    planM.push({ c, tipo: 'album', art: carpArt, alb: carpAlb, pista, disco: numero(t.disc) || discoDe((c.t0 || {}).album) || 1, discos: Math.max(total(t.disc), numero(t.disctotal)), titulo,
      nota: [nota0, existia ? 'el álbum ya existe: se agregan las que faltan' : '', anio ? '' : 'álbum sin año'].filter(Boolean).join(' · '),
      lote: `Music\\${carpArt}\\${carpAlb}` }); }
  // Albumes con varios discos: "1-01 - Titulo"
  const variosDiscos = new Set(); for (const x of planM) if (x.tipo === 'album' && (x.discos > 1 || x.disco > 1)) variosDiscos.add(x.lote);
  for (const x of planM) if (x.tipo === 'album') {
    const nn = String(x.pista).padStart(2, '0'); x.pref = variosDiscos.has(x.lote) ? `${x.disco}-${nn}` : nn;
    x.dest = path.join(MUSIC, x.art, x.alb, `${x.pref} - ${x.titulo}${x.c.f.ext}`); }
  // Ver lo que ya hay en cada carpeta de album (misma posicion de pista = posible duplicado de otra descarga)
  const yaHay = new Map();
  async function enCarpeta(d) { if (!yaHay.has(d)) { const m = entrando.get(lc(d)); yaHay.set(d, (await archivosDe(d)).concat(m ? [...m.keys()] : [])) } return yaHay.get(d) }
  const portadaPara = new Map();  // carpeta de album destino -> {f, ...}
  const apartadas = new Set();      // canciones de la biblioteca que se van a cambiar por una mejor
  const porWeb = [], porDentro = [...porDentroBib]; // portadas para buscar en internet
  for (const x of planM) {
    const { f, t } = x.c;
    if (x.tipo === 'album' || x.tipo === 'sencillo') {
      const d = path.dirname(x.dest), hay = await enCarpeta(d);
      const pref = x.tipo === 'album' ? x.pref + ' - ' : null;
      const misma = hay.find(n => AUD.has(lc(path.extname(n))) && !apartadas.has(lc(path.join(d, n))) &&
        (pref ? n.startsWith(pref) : mismaVersion(path.basename(n, path.extname(n)), x.titulo)));
      // Sencillo que ya esta como pista de un album del mismo artista (la misma cancion, dura lo mismo): se queda la de mejor calidad
      if (!misma && x.tipo === 'sencillo') {
        let otra = null;
        for (const al of await subcarpetas(path.join(MUSIC, x.art))) { const da = path.join(MUSIC, x.art, al); if (mismo(da, d) || vaciando.has(lc(da))) continue;
          const n = (await enCarpeta(da)).find(n => AUD.has(lc(path.extname(n))) && !apartadas.has(lc(path.join(da, n))) && mismaVersion(tituloDe(n), t.title || x.titulo));
          if (n && mismo(realDe(da, n), path.join(da, n))) { otra = path.join(da, n); break } }
        if (otra) { const [qn, qv] = await Promise.all([calidad(f.ruta), calidad(otra)]);
          if (!(qn.seg && qv.seg && Math.abs(qn.seg - qv.seg) > 10)) {
            if (mejor(qn, qv) <= 0) { agrega('duplicado', f, aDuplicados(f.ruta), `ya está en el álbum: ${corto(otra)} (${txtCalidad(qv)}; esta es ${txtCalidad(qn)})`, 'Duplicados'); continue }
            const so = await fsp.stat(otra), lote = 'Music\\' + path.relative(MUSIC, path.dirname(otra)).split(path.sep).join('\\');
            if (!agrega('reemplazo', { ruta: otra, tam: so.size, mt: so.mtimeMs }, aDuplicados(otra), `se cambia por una mejor: ${txtCalidad(qn)} en vez de ${txtCalidad(qv)}`, lote)) continue;
            apartadas.add(lc(otra));
            const dest = path.join(path.dirname(otra), path.basename(otra, path.extname(otra)) + f.ext);
            if (!agrega('album', f, dest, 'ocupa el lugar de la del álbum, que tenía menos calidad', lote, { cambia: true })) continue;
            if (ETIQUETABLE.has(f.ext)) { const to = await etiquetas(otra), cam = {};
              for (const [K, k] of [['ALBUM', 'album'], ['ALBUMARTIST', 'albumartist'], ['TRACKNUMBER', 'track'], ['DISCNUMBER', 'disc'], ['DATE', 'year'], ['TITLE', 'title'], ['ARTIST', 'artist']])
                if (to[k] && to[k] !== t[k]) cam[K] = [t[k] || '', to[k]];
              if (Object.keys(cam).length) items.push({ i: items.length, tipo: 'etiquetas', grupo: ETIQ.etiquetas, de: null, a: dest, deC: 'Etiquetas del álbum', aC: corto(dest), tam: 0, mt: 0, nota: '', lote, cambios: cam }) }
            continue } } }
      if (misma) {
        const otra = realDe(d, misma), pendiente = !mismo(otra, path.join(d, misma));
        if (await identicos(f.ruta, otra)) { agrega('duplicado', f, aDuplicados(f.ruta), 'idéntico bit a bit a ' + corto(otra), 'Duplicados'); continue }
        const tOtra = (await etiquetas(otra)).title || misma.replace(/^\d{1,2}(-\d{1,2})? - /, '').replace(/\.[^.]+$/, '');
        if (!mismaVersion(t.title || x.titulo, tOtra)) { revisar.push(`En ${corto(d)} ya está «${misma}» y parece otra versión (no se tocó): ${corto(f.ruta)}`); continue }
        const [qn, qv] = await Promise.all([calidad(f.ruta), calidad(otra)]);
        if (qn.seg && qv.seg && Math.abs(qn.seg - qv.seg) > 10) { revisar.push(`En ${corto(d)} ya está «${misma}» pero dura distinto (¿otra versión?; no se tocó): ${corto(f.ruta)}`); continue }
        if (mejor(qn, qv) <= 0) { agrega('duplicado', f, aDuplicados(f.ruta), `ya tiene «${misma}» con igual o mejor calidad (${txtCalidad(qv)}; esta es ${txtCalidad(qn)})`, 'Duplicados'); continue }
        // La nueva es mejor: la de la biblioteca va a la Papelera y la nueva entra en su lugar
        if (pendiente) { revisar.push(`${corto(f.ruta)}: es mejor que ${corto(otra)}, que entra ahora a la biblioteca; se cambia la próxima vez`); continue }
        const so = await fsp.stat(otra);
        if (!agrega('reemplazo', { ruta: otra, tam: so.size, mt: so.mtimeMs }, aDuplicados(otra), `se cambia por una mejor: ${txtCalidad(qn)} en vez de ${txtCalidad(qv)}`, x.lote)) continue;
        apartadas.add(lc(otra));
        if (mismo(otra, x.dest)) { if (!agrega(x.tipo, f, x.dest, x.nota, x.lote, { cambia: true })) continue }
        else if (!(await destinoLibre(x.tipo, f, x.dest, x.nota, x.lote, { cambia: true }))) continue; }
      else if (!(await destinoLibre(x.tipo, f, x.dest, x.nota, x.lote))) continue; }
    else if (!(await destinoLibre(x.tipo, f, x.dest, x.nota, x.lote))) continue;
    // WAV: tambien se reescribe si la cabecera estaba mal hecha o trae marcas de DJ pool, aunque no cambie ninguna etiqueta
    const notaWav = f.ext === '.wav' ? [x.c.wavNota, await id3PorLimpiar(f.ruta)].filter(Boolean).join(' · ') : '';
    if ((x.c.cambios && Object.keys(x.c.cambios).length || notaWav) && ETIQUETABLE.has(f.ext))
      items.push({ i: items.length, tipo: 'etiquetas', grupo: ETIQ.etiquetas, de: null, a: x.dest, deC: 'Etiquetas' + (x.c.fuente ? ' según ' + x.c.fuente : ''), aC: corto(x.dest),
        tam: 0, mt: 0, nota: notaWav, lote: x.lote, cambios: x.c.cambios || {} });
    if (x.tipo === 'sencillo' && !t.foto) {
      if (ETIQUETABLE.has(f.ext)) porDentro.push({ archivo: x.dest, artista: principal(t.artist) || x.art, titulo: x.c.portadaTitulo || t.title, lote: x.lote });
      else revisar.push(`Sencillo ${f.ext.slice(1).toUpperCase()} sin portada adentro (por ahora solo se pone en FLAC): ${corto(f.ruta)}`) }
    if (x.tipo === 'album') { const d = path.dirname(x.dest); if (!portadaPara.has(d)) portadaPara.set(d, { origen: f.dir, cancion: f, t, lote: x.lote }) } }
  // Portadas: cover.jpg en cada carpeta de album (en Sencillos no, ahi va adentro de cada archivo)
  const imgUsadas = new Set();
  for (const [d, p] of portadaPara) {
    const hay = await enCarpeta(d);
    if (hay.some(n => /^(cover|folder|front)\.(jpe?g|png)$/i.test(n))) continue;
    // Imagen de la misma carpeta del album (nunca de Descargas o Soulseek sueltos, ni la misma imagen para dos albumes)
    const imgs = esFija(p.origen) || soloMusica(p.origen) ? [] : (porDir.get(p.origen) || []).filter(f => IMG.has(f.ext) && !imgUsadas.has(lc(f.ruta)));
    const pref = imgs.find(f => /^(cover|folder|front)\./i.test(f.nombre)) || imgs.sort((a, b) => b.tam - a.tam)[0];
    if (pref && pref.tam > 10 * 1024 && (await revisarImagen(pref.ruta)).ok) { imgUsadas.add(lc(pref.ruta)); await destinoLibre('portada', pref, path.join(d, 'cover' + (pref.ext === '.png' ? '.png' : '.jpg')), pref.nombre === 'cover.jpg' ? '' : `era «${pref.nombre}»`, p.lote); continue }
    if (p.t.foto && p.t.foto.len > 10 * 1024 && p.t.foto.len < 20 * 1048576) {
      const dest = path.join(d, p.t.foto.mime === 'image/png' ? 'cover.png' : 'cover.jpg');
      agrega('portada', p.cancion, dest, 'sacada de la imagen que trae la canción', p.lote, { extraer: p.t.foto, tam: p.cancion.tam, mt: p.cancion.mt }); continue }
    porWeb.push({ carpeta: d, artista: p.t.albumartist && !VARIOS.test(p.t.albumartist) ? p.t.albumartist : principal(p.t.artist), album: p.t.album, lote: p.lote }); }

  // ---- PORTADAS QUE FALTAN EN LA BIBLIOTECA (albumes sin cover.jpg, sencillos FLAC sin imagen adentro) ----
  const yaWeb = new Set(porWeb.map(x => lc(x.carpeta))), yaDentro = new Set(porDentro.map(x => lc(x.archivo)));
  let noFlac = 0;
  for (const art of await subcarpetas(MUSIC)) { if (/^_/.test(art)) continue;
    for (const alb of await subcarpetas(path.join(MUSIC, art))) {
      const d = path.join(MUSIC, art, alb); if (vaciando.has(lc(d)) || JUNK.test(art.trim())) continue;
      const ns = await archivosDe(d);
      noFlac += ns.filter(n => AUD.has(lc(path.extname(n))) && !['.flac', '.wav'].includes(lc(path.extname(n)))).length;
      // Canciones cortadas que ya estan en la biblioteca (Hernán, 18 dic: "Busy Signal A Tek, Not Normal.wav" dura 3 s)
      for (const n of ns) { const r = path.join(d, n); if (lc(path.extname(n)) !== '.wav' || apartadas.has(lc(r))) continue;
        let malo = await wavMalo(r); if (!wavRoto(malo)) continue; malo = malo.replace(/^roto: /, '');
        const t = await etiquetas(r); apartadas.add(lc(r)); revisar.push(`${malo}; no se tocó: ${corto(r)}`);
        items.push({ i: items.length, tipo: 'para-revisar', grupo: ETIQ['para-revisar'], de: null, a: r + '#revisar', deC: corto(r), aC: 'Lista Para revisar', tam: 0, mt: 0, nota: malo, lote: 'Para revisar', bib: true,
          cancion: { t: sinFeat(t.title || tituloDe(n)), a: principal(t.artist) || art } }) }
      for (const n of ns) { const r = path.join(d, n); if (!ETIQUETABLE.has(lc(path.extname(n))) || apartadas.has(lc(r)) || usados.has(lc(path.resolve(r + '#papelera')))) continue;
        const seg = await duracionRapida(r); if (!seg || seg >= CORTA) continue;
        const t = await etiquetas(r); if (INTRO.test(t.title || n) && !/^sencillos$/i.test(alb)) continue;
        let st; try { st = await fsp.stat(r) } catch { continue }
        const tit = t.title || tituloDe(n), a = principal(t.artist) || art;
        agrega('corta', { ruta: r, tam: st.size, mt: st.mtimeMs }, r + '#papelera', `dura ${Math.round(seg)} s: está cortada`, 'Para revisar', { cancion: { t: sinFeat(tit), a } });
        apartadas.add(lc(r)) }
      // Etiquetas de la biblioteca: arreglos seguros sin internet (ver arreglosLocales)
      for (const n of ns) if (ETIQUETABLE.has(lc(path.extname(n))) && !apartadas.has(lc(path.join(d, n))) && !items.some(x => x.tipo === 'etiquetas' && mismo(x.a, path.join(d, n)))) {
        const t = await etiquetas(path.join(d, n)), cam = arreglosLocales(t, casoDe.get(art) || art, /^sencillos$/i.test(alb));
        let notaWav = '';
        if (esWav(n)) { const r = path.join(d, n), m = await wavMalo(r);
          notaWav = [m ? m + ': se rehace la cabecera (fmt y data tal cual)' : '', await id3PorLimpiar(r)].filter(Boolean).join(' · ');
          // titulo con basura de DJ pool que ya esta en la biblioteca
          const lt = limpiarDJ(t.title, t.artist); if (t.title && lt && lt !== t.title) cam.TITLE = [t.title, lt] }
        if (Object.keys(cam).length || notaWav) items.push({ i: items.length, tipo: 'etiquetas', grupo: ETIQ.etiquetas, de: null, a: path.join(d, n), deC: 'Etiquetas', aC: corto(path.join(d, n)),
          tam: 0, mt: 0, nota: notaWav, lote: `Music\\${art}\\${alb}`, bib: true, cambios: cam }); }
      if (/^sencillos$/i.test(alb)) {
        for (const n of ns) if (ETIQUETABLE.has(lc(path.extname(n))) && !yaDentro.has(lc(path.join(d, n))) && !apartadas.has(lc(path.join(d, n)))) {
          const t = await etiquetas(path.join(d, n)); if (t.foto) continue;
          porDentro.push({ archivo: path.join(d, n), artista: principal(t.artist) || art, titulo: t.title || path.basename(n, path.extname(n)), lote: `Music\\${art}\\${alb}`, bib: true }) }
        continue; }
      if (!ns.some(n => AUD.has(lc(path.extname(n))))) continue;
      // Portadas que ya estan: se revisa que no esten cortadas (Hernán, 18 dic: "cover.png" de 10.000.000 bytes). La dañada va a la
      // Papelera y se busca otra. Se prefiere cover.jpg: si tambien hay cover.png, el PNG sobra; un cover.png enorme pasa a cover.jpg.
      const tapas = ns.filter(n => /^(cover|folder|front)\.(jpe?g|png)$/i.test(n)), buenas = [];
      for (const n of tapas) { const r = path.join(d, n), v = await revisarImagen(r); let st; try { st = await fsp.stat(r) } catch { continue }
        if (v.ok) buenas.push({ n, r, st }); else agrega('portada-mala', { ruta: r, tam: st.size, mt: st.mtimeMs }, r + '#papelera', v.motivo, `Music\\${art}\\${alb}`) }
      const jpg = buenas.find(x => /^cover\.jpe?g$/i.test(x.n)), png = buenas.find(x => /^cover\.png$/i.test(x.n));
      if (jpg && png) agrega('portada-mala', { ruta: png.r, tam: png.st.size, mt: png.st.mtimeMs }, png.r + '#papelera', 'ya está cover.jpg (se prefiere el JPG)', `Music\\${art}\\${alb}`);
      else if (png && png.st.size > PNG_GRANDE && !ns.some(n => /^cover\.jpe?g$/i.test(n)))
        agrega('portada-jpg', { ruta: png.r, tam: png.st.size, mt: png.st.mtimeMs }, path.join(d, 'cover.jpg'), `cover.png pesa ${(png.st.size / 1048576).toFixed(1)} MB: pasa a cover.jpg de 1200x1200`, `Music\\${art}\\${alb}`);
      if (buenas.length || yaWeb.has(lc(d))) continue;
      porWeb.push({ carpeta: d, artista: art, album: alb.replace(/\s*\((19|20)\d{2}\)\s*$/, ''), lote: `Music\\${art}\\${alb}`, bib: true }) } }
  if (noFlac) revisar.push(`En la biblioteca hay ${noFlac} canción${noFlac == 1 ? '' : 'es'} que no ${noFlac == 1 ? 'es' : 'son'} FLAC ni WAV (no se tocan; búsquelas en FLAC si las quiere cambiar).`);
  // Buscar en iTunes y Deezer (4 a la vez); lo nuevo primero
  let tareas = porWeb.map(x => ({ x, web: true })).concat(porDentro.map(x => ({ x, web: false }))).sort((a, b) => (a.x.bib ? 1 : 0) - (b.x.bib ? 1 : 0));
  // Lo de la biblioteca que ya se busco hace poco sin suerte no se busca otra vez (queda en el apartado "Sin portada")
  { const quedan = []; let saltadas = 0; for (const tt of tareas) { if (tt.x.bib && await sinPortReciente(tt.web ? tt.x.carpeta : tt.x.archivo)) saltadas++; else quedan.push(tt) } tareas = quedan; sinPortSaltadas = saltadas }
  sinPortNuevas = 0;
  if (tareas.length > MAX_BUSQ) revisar.push(`Faltan ${tareas.length} portadas; ahora se buscaron ${MAX_BUSQ}. Después de ponerlas, revise de nuevo para seguir.`);
  // Pedido (18 dic): de las 40 busquedas, al menos 10 son para lo que falta en la biblioteca (asi no espera para siempre detras de lo nuevo)
  const RESERVA_BIB = 10, tNuevas = tareas.filter(t => !t.x.bib), tBib = tareas.filter(t => t.x.bib);
  const nNuevas = Math.min(tNuevas.length, MAX_BUSQ - Math.min(RESERVA_BIB, tBib.length));
  const hechas = tNuevas.slice(0, nNuevas).concat(tBib.slice(0, MAX_BUSQ - nNuevas));
  for (let k = 0; k < hechas.length; k += 4) await Promise.all(hechas.slice(k, k + 4).map(async ({ x, web }) => {
    x.opciones = await buscarPortadas(x.artista, web ? x.album : '', web ? '' : x.titulo).catch(() => []);
    // un remix que no esta en tiendas: la portada de la cancion original (pedido F)
    if (!x.opciones.length && !web && sinParentesis(x.titulo) && sinParentesis(x.titulo) !== x.titulo) x.opciones = await buscarPortadas(x.artista, '', sinParentesis(x.titulo)).catch(() => []) }));
  for (const { x, web } of hechas) {
    const a = web ? path.join(x.carpeta, 'cover.jpg') : x.archivo;
    if (!x.opciones.length) { if (x.bib || web || dentro(x.archivo, MUSIC)) await anotarSinPort(web ? x.carpeta : x.archivo, web ? 'album' : 'cancion', x.artista, web ? x.album : x.titulo, []); sinPortNuevas++; continue }
    if (web && usados.has(lc(path.resolve(a)))) continue;
    if (web) usados.add(lc(path.resolve(a)));
    items.push({ i: items.length, tipo: web ? 'portada-web' : 'portada-dentro', grupo: ETIQ[web ? 'portada-web' : 'portada-dentro'], de: null, a, deC: 'iTunes / Deezer',
      aC: corto(a) + (web ? '' : ' (adentro; el audio no se toca)'), tam: 0, mt: 0, nota: '', lote: x.lote, bib: !!x.bib, opciones: x.opciones,
      sinPort: { ruta: web ? x.carpeta : x.archivo, tipo: web ? 'album' : 'cancion', artista: x.artista, nombre: web ? x.album : x.titulo } }); }
  if (sinPortNuevas) await guardarSinPort().catch(() => {});

  // ---- RESTOS: lo que queda en una carpeta cuando sus canciones se van (.txt, .nfo, .cue, .log, imagenes...).
  // Nunca audio ni video. Van a la Papelera, y solo si al final la carpeta ya no tiene ninguna cancion ni video (se revisa otra
  // vez al mover). En Descargas solo dentro de las carpetas de Soulseek y de las redes (lo demas de Descargas no se toca).
  { const yaEnPlan = new Set(items.filter(x => x.de).map(x => lc(x.de))), loteDe = new Map();
    for (const tipos of [['album', 'sencillo', 'fusion', 'pelicula', 'serie'], ['duplicado', 'reemplazo', 'noflac', 'corta']])
      for (const x of items) if (x.de && tipos.includes(x.tipo)) { const d = path.dirname(x.de); if (!esFija(d) && !mismo(d, MUSIC) && !loteDe.has(lc(d))) loteDe.set(lc(d), { d, lote: x.lote }) }
    for (const { d, lote } of loteDe.values()) {
      const enBib = dentro(d, MUSIC);
      if (!enBib && soloMusica(d)) continue;                                                     // en Descargas (fuera de las redes) solo se mueven canciones
      if (enBib && dentro(MUSIC, d)) continue;
      if (items.some(x => x.a && !x.papelera && mismo(path.dirname(x.a), d))) continue;                // la carpeta sigue (se renombran archivos adentro)
      if (notaQbt(d)) continue;                                                                   // qBittorrent la sigue compartiendo
      if (recientes.some(f => dentro(f.ruta, d))) continue;                                       // todavia baja algo ahi
      const todos = enBib ? await listarTodo(d) : archivos.filter(f => dentro(f.ruta, d));
      if (todos.some(f => (AUD.has(f.ext) || VID.has(f.ext)) && !yaEnPlan.has(lc(f.ruta)))) continue; // quedaria musica o video: no se toca nada
      for (const f of todos) if (!AUD.has(f.ext) && !VID.has(f.ext) && !yaEnPlan.has(lc(f.ruta)))
        agrega('resto', f, aDuplicados(f.ruta), 'no es canción', lote, { carpeta: d }); } }
  // Cada version peor que se cambia va junto con la mejor que entra en su lugar: no se manda a la Papelera si la otra no puede entrar
  for (let i = 0; i < items.length; i++) if (items[i].cambia) for (let j = i - 1; j >= 0; j--) if (items[j].tipo === 'reemplazo' && !items[j].par) { Object.defineProperty(items[j], 'par', { value: items[i] }); break }
  if (items.length > MAX_PLAN) { revisar.unshift(`Hay ${items.length} cosas para hacer; por seguridad se hicieron las primeras ${MAX_PLAN}. Toque Ordenar otra vez para seguir.`); items.length = MAX_PLAN;
    const quedan = new Set(items); for (let i = items.length - 1; i >= 0; i--) if (items[i].tipo === 'reemplazo' && !quedan.has(items[i].par)) items.splice(i, 1);
    items.forEach((x, k) => { x.i = k }) }
  const lotes = [...new Set(items.map(x => x.lote))].length;
  return { id: crypto.randomBytes(8).toString('hex'), creado: Date.now(), seg: Math.round((Date.now() - t0) / 100) / 10,
    origenes: origenes.map(corto), biblioteca: MUSIC, revisados: archivos.length, libreC: await libre(MUSIC.slice(0, 3)), discoBib: MUSIC.slice(0, 2), libreD: await libre(PELIS_D.slice(0, 3)),
    items, revisar, lotes, retenidas }; }

/* ---------- mover lo aprobado ---------- */
let plan = null, armando = null, trabajando = false;
async function quedaMusica(d) {
  const fs_ = []; if (dentro(d, MUSIC)) { async function ir(x, p) { if (p > 4) return; let es; try { es = await fsp.readdir(x, { withFileTypes: true }) } catch { return }
    for (const e of es) { if (e.isDirectory()) await ir(path.join(x, e.name), p + 1); else fs_.push({ ext: lc(path.extname(e.name)) }) } } await ir(d, 0) }
  else await recorrer(d, fs_, []);
  return fs_.some(f => AUD.has(f.ext) || VID.has(f.ext)) }
/* Mover un archivo. En el mismo disco es un cambio de nombre. Entre discos (C: -> T:) se copia a un temporal, se verifica que
   la copia sea identica (tamano y SHA256), se le pone el nombre final y recien ahi se borra el original. */
async function moverArchivo(de, a) {
  try { await fsp.rename(de, a); return } catch (e) { if (e.code !== 'EXDEV') throw e }
  const tmp = a + '.tv-tmp';
  await fsp.copyFile(de, tmp, fs.constants.COPYFILE_EXCL);
  try {
    const [s1, s2] = await Promise.all([fsp.stat(de), fsp.stat(tmp)]); if (s1.size !== s2.size) throw new Error('la copia no quedó del mismo tamaño');
    const [h1, h2] = await Promise.all([sha256(de), sha256(tmp)]); if (h1 !== h2) throw new Error('la copia no quedó idéntica');
    if (await existe(a)) throw new Error('el destino ya existe (no se sobrescribe)');
    await fsp.rename(tmp, a);
  } catch (e) { await fsp.unlink(tmp).catch(() => {}); throw e }
  try { await fsp.unlink(de) } catch (e) { throw new Error('se copió a ' + corto(a) + ' pero el original no se pudo borrar: ' + e.message) } }
async function moverUno(it) {
  const enBib = dentro(it.de, MUSIC);
  if (it.de && !enBib && soloMusica(it.de) && (!EN_DESCARGAS.has(it.tipo) || (it.tipo === 'portada' && !it.extraer))) throw new Error('en Descargas solo se mueven canciones, películas y series');
  if (it.tipo === 'resto' && (!it.carpeta || !dentro(it.de, it.carpeta) || await quedaMusica(it.carpeta))) throw new Error('en esa carpeta todavía quedan canciones o videos: el resto no se movió');
  // De donde puede salir: Descargas/Soulseek/redes, o la biblioteca (lo que se junta, la version peor, lo mal ubicado)
  if (enBib) { if (!it.bibOrigen || mismo(it.de, MUSIC)) throw new Error('ruta fuera de lugar') }
  else if (!ORIGENES.some(o => dentro(it.de, o)) || FUERA.some(f => dentro(it.de, f))) throw new Error('el origen está fuera de Descargas/Soulseek');
  const st = await fsp.lstat(it.de).catch(() => null);
  if (!st || !st.isFile()) throw new Error('ya no está donde estaba');
  if (st.size !== it.tam || Math.abs(st.mtimeMs - it.mt) > 2) throw new Error('cambió desde que se revisó');
  if (it.papelera) { if (!A_PAPELERA.has(it.tipo)) throw new Error('no se manda a la Papelera'); await aPapelera(it.de); return 'papelera'; }
  if (!DESTINOS.some(d => dentro(it.a, d)) && !aRaiz(it)) throw new Error('el destino está fuera de las bibliotecas');
  if (await existe(it.a)) throw new Error('el destino ya existe (no se sobrescribe)');
  await fsp.mkdir(path.dirname(it.a), { recursive: true });
  if (it.extraer) { // portada que viene adentro de la cancion: se copia, la cancion no se toca
    const fd = await fsp.open(it.de, 'r'); let b; try { b = await leer(fd, it.extraer.pos, it.extraer.len) } finally { await fd.close() }
    if (b.length !== it.extraer.len) throw new Error('no se pudo leer la portada');
    await fsp.writeFile(it.a, b, { flag: 'wx' }); return 'creado'; }
  await moverArchivo(it.de, it.a); return 'movido'; }
// cover.png enorme -> cover.jpg (copia nueva, verificada) y el PNG a la Papelera
async function pngAJpg(it) {
  if (!dentro(it.de, MUSIC) || !dentro(it.a, MUSIC) || !/^cover\.png$/i.test(path.basename(it.de)) || !/^cover\.jpg$/i.test(path.basename(it.a))) throw new Error('ruta fuera de lugar');
  const st = await fsp.stat(it.de).catch(() => null); if (!st || st.size !== it.tam || Math.abs(st.mtimeMs - it.mt) > 2) throw new Error('cambió desde que se revisó');
  if (await existe(it.a)) throw new Error('ya tiene cover.jpg');
  const tmp = it.a + '.tv-tmp';
  try { await aJpg(it.de, tmp); const v = await revisarImagen(tmp); if (!v.ok || v.tipo !== 'image/jpeg' || v.tam < 10 * 1024) throw new Error('el JPG nuevo no quedó bien');
    if (await existe(it.a)) throw new Error('ya tiene cover.jpg'); await fsp.rename(tmp, it.a) } catch (e) { await fsp.unlink(tmp).catch(() => {}); throw e }
  await aPapelera(it.de); }
// Carpeta de artista que solo cambia mayusculas ("Tito rojas" -> "Tito Rojas"): en Windows hay que pasar por un nombre intermedio
async function renombrarCarpeta(de, a, bib = MUSIC) {
  if (!dentro(de, bib) || !dentro(a, bib) || mismo(de, bib) || !mismo(path.dirname(de), bib) || !mismo(path.dirname(a), bib) || lc(de) !== lc(a)) throw new Error('ruta fuera de lugar');
  const st = await fsp.stat(de).catch(() => null); if (!st || !st.isDirectory()) throw new Error('la carpeta ya no está');
  const tmp = de + '.tv-ren-' + process.pid; if (await existe(tmp)) throw new Error('ya hay algo con ese nombre');
  await fsp.rename(de, tmp); try { await fsp.rename(tmp, a) } catch (e) { await fsp.rename(tmp, de).catch(() => {}); throw e } }
const tituloArchivo = r => path.basename(r, path.extname(r)).replace(/^\d{1,2}(-\d{1,3})?\s*[-.]?\s*/, '').trim();
async function borrarVacias(dirs, limites, quedan) {
  for (const d of [...new Set(dirs)].sort((a, b) => b.length - a.length)) {
    let x = d;
    while (x && limites.some(l => dentro(x, l)) && !limites.some(l => mismo(x, l)) && !esFija(x)) {
      try { await fsp.rmdir(x) } catch (e) { // rmdir solo borra carpetas vacias
        if ((e.code === 'ENOTEMPTY' || e.code === 'EEXIST' || e.code === 'EPERM') && x === d) { const n = await fsp.readdir(x).catch(() => []); if (n.length) quedan.push(`${corto(x)}: ${n.slice(0, 4).join(', ')}${n.length > 4 ? '…' : ''}`) }
        break; }
      x = path.dirname(x); } } }
const fecha = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}` };
async function aplicar(id, elegidos, escogidas) {
  if (!plan || plan.id !== id) return { code: 409, obj: { error: 'Ese plan ya no es el último. Toque "Revisar descargas" de nuevo.' } };
  if (Date.now() - plan.creado > VIGENCIA) return { code: 409, obj: { error: 'El plan tiene más de 30 minutos. Toque "Revisar descargas" de nuevo.' } };
  const set = new Set((Array.isArray(elegidos) ? elegidos : []).map(Number).filter(n => Number.isInteger(n) && n >= 0 && n < plan.items.length));
  if (!set.size) return { code: 400, obj: { error: 'No escogió nada' } };
  if (set.size > MAX_PLAN) return { code: 400, obj: { error: 'Demasiados a la vez' } };
  // Orden: 1) portadas que vienen adentro de una cancion, 2) apartar la version peor de la biblioteca, 3) mover,
  // 4) corregir etiquetas, 5) portadas de internet (cuando ya existen las carpetas y archivos)
  const orden = x => x.extraer ? 0 : x.tipo === 'reemplazo' ? 1 : x.tipo === 'etiquetas' ? 3 : x.tipo === 'portada-web' || x.tipo === 'portada-jpg' ? 4 : x.tipo === 'portada-dentro' ? 5 : x.tipo === 'resto' ? 6 : x.tipo === 'carpeta' ? 7 : 2;
  const lista = plan.items.filter(x => set.has(x.i)).sort((a, b) => orden(a) - orden(b) || a.i - b.i);
  plan = null; // un plan se usa una sola vez
  const esc = escogidas && typeof escogidas === 'object' ? escogidas : {};
  const reg = { fecha: new Date().toISOString(), origenes: [...ORIGENES], biblioteca: MUSIC, movidos: [], creados: [], incrustadas: [], papelera: [], errores: [], quedan: [] };
  const fallaron = new Set(); // si no se pudo mover una cancion, no se le cambia nada adentro
  for (const it of lista) {
    try {
      if (it.tipo === 'etiquetas') {
        if (fallaron.has(lc(it.a))) throw new Error('no se movió, así que no se le cambiaron las etiquetas');
        if (!dentro(it.a, MUSIC) || !ETIQUETABLE.has(lc(path.extname(it.a))) || !(await existe(it.a))) throw new Error('la canción no está en su lugar');
        const r = await etiquetasNuevas(it.a, Object.fromEntries(Object.entries(it.cambios).map(([k, v]) => [k, v[1]])));
        reg.incrustadas.push({ tipo: 'etiquetas', archivo: it.a, respaldo: r.respaldo, sha: r.sha }); continue; }
      if (it.opciones) {
        const k = esc[it.i] == null ? 0 : Number(esc[it.i]); if (k === -1) continue;
        const op = it.opciones[k]; if (!op) throw new Error('portada no válida');
        if (!dentro(it.a, MUSIC)) throw new Error('fuera de la música');
        if (fallaron.has(lc(it.a))) throw new Error('no se movió, así que no se le puso portada');
        const img = await bajarImagen(op.grande);
        if (it.tipo === 'portada-web') {
          const a = img.mime === 'image/png' ? it.a.replace(/\.jpg$/i, '.png') : it.a;
          if (await existe(it.a) || await existe(a)) throw new Error('ya tiene portada');
          if (!(await existe(path.dirname(it.a)))) throw new Error('la carpeta del álbum no existe');
          await fsp.writeFile(a, img.bytes, { flag: 'wx' }); reg.creados.push({ tipo: it.tipo, de: op.grande, a });
        } else {
          if (!ETIQUETABLE.has(lc(path.extname(it.a))) || !(await existe(it.a))) throw new Error('el sencillo no está en su lugar');
          const r = await portadaAdentro(it.a, img); reg.incrustadas.push({ tipo: 'portada', archivo: it.a, respaldo: r.respaldo, sha: r.sha }) }
        continue; }
      if (it.tipo === 'reemplazo') { // la que entra en su lugar tiene que seguir igual; si no, la de la biblioteca no se toca
        const n = it.par; const st = n && n.de ? await fsp.stat(n.de).catch(() => null) : null;
        if (!n || !set.has(n.i) || !st || st.size !== n.tam || Math.abs(st.mtimeMs - n.mt) > 2) { fallaron.add(lc(n ? n.a : it.de)); throw new Error('la versión mejor ya no está; la de la biblioteca se dejó') } }
      if (it.tipo === 'carpeta') { await renombrarCarpeta(it.de, it.a); reg.movidos.push({ tipo: 'carpeta', de: it.de, a: it.a, bib: true }); continue }
      if (it.tipo === 'para-revisar') { if (it.cancion && it.cancion.t && it.cancion.a) await aListaRevisar(it.cancion); continue }
      if (it.tipo === 'portada-jpg') { await pngAJpg(it); reg.creados.push({ tipo: it.tipo, de: it.de, a: it.a }); reg.papelera.push({ tipo: it.tipo, de: it.de }); continue }
      if (it.tipo === 'corta' && it.cancion && it.cancion.t && it.cancion.a) await aListaRevisar(it.cancion); // primero a la lista; si eso falla, el archivo no se toca
      const r = await moverUno(it); if (r === 'papelera') { reg.papelera.push({ tipo: it.tipo, de: it.de }); continue }
      (r === 'creado' ? reg.creados : reg.movidos).push(Object.assign({ tipo: it.tipo, de: it.de, a: it.a }, it.bibOrigen ? { bib: true } : {})) }
    catch (e) { if (it.de) fallaron.add(lc(it.a)); reg.errores.push({ de: it.de || it.a, a: it.a, error: e.message });
      // Un WAV al que no se le pudo escribir (etiquetas o portada): a la lista "Para revisar" (Hernán, 18 dic)
      if ((it.tipo === 'etiquetas' || it.tipo === 'portada-dentro') && esWav(it.a) && await existe(it.a)) {
        const t = await etiquetas(it.a).catch(() => ({})), a = principal(t.artist) || path.basename(path.dirname(path.dirname(it.a))), ti = sinFeat(t.title || tituloArchivo(it.a));
        if (a && ti) await aListaRevisar({ t: ti, a }).catch(() => {}) } } }

  await borrarVacias([...reg.movidos, ...reg.papelera].map(m => path.dirname(m.de)).filter(d => !dentro(d, MUSIC) && !soloMusica(d)), ORIGENES, reg.quedan);
  // Carpetas de series que quedaron vacias en Descargas\Series (las de Movies y Series nunca se borran)
  await borrarVacias(reg.movidos.filter(m => m.tipo === 'serie' || m.tipo === 'subtitulo').map(m => path.dirname(m.de)).filter(d => dentro(d, SERIES)), [SERIES], []);
  // en la biblioteca: las carpetas que se juntaron o vaciaron (nunca la biblioteca misma)
  const enBibl = m => dentro(path.dirname(m.de), MUSIC) && !mismo(path.dirname(m.de), MUSIC);
  await borrarVacias(reg.movidos.filter(m => enBibl(m) && m.tipo === 'fusion').map(m => path.dirname(m.de)), [MUSIC], reg.quedan);
  await borrarVacias([...reg.movidos, ...reg.papelera].filter(m => enBibl(m) && m.tipo !== 'fusion').map(m => path.dirname(m.de)), [MUSIC], []);
  await fsp.mkdir(REGISTROS, { recursive: true });
  reg.archivo = `registro-${fecha()}.json`;
  await fsp.writeFile(path.join(REGISTROS, reg.archivo), JSON.stringify(reg, null, 1), 'utf8');
  log(`Ordenar: ${reg.movidos.length} movidos, ${reg.papelera.length} a la Papelera, ${reg.creados.length} portadas creadas, ${reg.incrustadas.filter(m => m.tipo !== 'etiquetas').length} portadas adentro, ${reg.incrustadas.filter(m => m.tipo === 'etiquetas').length} con etiquetas arregladas, ${reg.errores.length} errores (${reg.archivo})`);
  return { code: 200, obj: resumen(reg) }; }
const resumen = r => ({ etiquetas: (r.incrustadas || []).filter(m => m.tipo === 'etiquetas').length, archivo: r.archivo, fecha: r.fecha, deshecho: !!r.deshecho, movidos: r.movidos.map(m => ({ tipo: m.tipo, de: corto(m.de), a: corto(m.a) })),
  creados: r.creados.map(m => corto(m.a)), incrustadas: (r.incrustadas || []).filter(m => m.tipo !== 'etiquetas').map(m => corto(m.archivo)), errores: r.errores.map(m => ({ de: corto(m.de), error: m.error })), quedan: r.quedan,
  papelera: (r.papelera || []).map(m => ({ tipo: m.tipo, de: corto(m.de) })) });
async function ultimo() {
  const ns = (await fsp.readdir(REGISTROS).catch(() => [])).filter(n => /^registro-\d{8}-\d{6}\.json$/.test(n)).sort();
  if (!ns.length) return null;
  try { return JSON.parse(await fsp.readFile(path.join(REGISTROS, ns[ns.length - 1]), 'utf8')) } catch { return null } }
async function deshacer(archivo) {
  const reg = await ultimo();
  if (!reg || reg.archivo !== archivo) return { code: 409, obj: { error: 'Solo se puede deshacer lo último que se movió.' } };
  if (reg.deshecho) return { code: 409, obj: { error: 'Eso ya se deshizo.' } };
  const r = { devueltos: 0, errores: [], quedan: [] };
  // Las carpetas de artista que solo cambiaron mayusculas vuelven primero (las rutas guardadas usan el nombre de antes)
  for (const m of [...reg.movidos].reverse()) if (m.tipo === 'carpeta') {
    try { await renombrarCarpeta(m.a, m.de, reg.biblioteca || MUSIC); r.devueltos++ } catch (e) { r.errores.push({ de: corto(m.a), error: e.message }) } }
  // Primero se devuelve el original de los archivos a los que se les cambio algo adentro (la copia que se guardo)
  for (const m of [...(reg.incrustadas || [])].reverse()) {
    try {
      if (!dentro(m.archivo, reg.biblioteca || MUSIC) || !(dentro(m.respaldo, RESPALDO) || dentro(m.respaldo, RESPALDO_VIEJO))) throw new Error('ruta fuera de lugar');
      if (!(await existe(m.respaldo))) throw new Error('no encontré la copia del original');
      if (!(await existe(m.archivo))) throw new Error('ya no está en ' + corto(m.archivo));
      await restaurar(m.archivo, m.respaldo, m.sha); r.devueltos++;
    } catch (e) { r.errores.push({ de: corto(m.archivo), error: e.message }) } }
  for (const m of [...reg.movidos].reverse()) {
    try {
      const bib = reg.biblioteca || MUSIC;
      if (m.tipo === 'carpeta') continue;   // ya se devolvio al principio
      if (!([...ORIGENES, ...(reg.origenes || [])].some(o => dentro(m.de, o)) || (m.bib || m.tipo === 'reemplazo' || mismo(path.dirname(m.de), path.join(bib, '_Nuevos'))) && dentro(m.de, bib)) || !([...DESTINOS, bib].some(d => dentro(m.a, d)) || aRaiz(m))) throw new Error('ruta fuera de lugar');
      if (!(await existe(m.a))) throw new Error('ya no está en ' + corto(m.a));
      if (await existe(m.de)) throw new Error('ya hay algo en ' + corto(m.de));
      await fsp.mkdir(path.dirname(m.de), { recursive: true }); await moverArchivo(m.a, m.de); r.devueltos++;
    } catch (e) { r.errores.push({ de: corto(m.a), error: e.message }) } }
  await borrarVacias(reg.movidos.map(m => path.dirname(m.a)), [...DESTINOS, reg.biblioteca || MUSIC], []); // solo carpetas que quedaron vacias
  reg.deshecho = new Date().toISOString(); reg.deshacer = r;
  await fsp.writeFile(path.join(REGISTROS, reg.archivo), JSON.stringify(reg, null, 1), 'utf8');
  log(`Ordenar: se deshizo ${reg.archivo} (${r.devueltos} devueltos, ${r.errores.length} errores)`);
  return { code: 200, obj: Object.assign(r, { creados: reg.creados.map(c => corto(c.a)) }) }; }

/* ---------- Sin portada (Hernán, 19 dic: "¿y qué pasa con las canciones sin portada?") ----------
   Lo que no tuvo portada segura queda anotado en REGISTROS\sin-portada.json y no se vuelve a buscar en 30 dias (antes se buscaba en
   cada vuelta, salia siempre en la lista y gastaba busquedas). En la pagina Ordenar, el apartado "Sin portada" muestra las parecidas
   que se encontraron para elegir una con un toque, o deja subir una foto. Nunca se sobrescribe un cover que ya este; en un sencillo
   la portada va adentro con la misma verificacion del audio (SHA256) que el resto de Ordenar. */
const SINPORT = path.join(REGISTROS, 'sin-portada.json'), DIAS_SINPORT = 30;
let sinPort = null, colaSinPort = Promise.resolve();
async function cargarSinPort() { if (!sinPort) { try { sinPort = JSON.parse(await fsp.readFile(SINPORT, 'utf8')) } catch { sinPort = {} } if (!sinPort || typeof sinPort !== 'object') sinPort = {} } return sinPort }
function guardarSinPort() { const x = colaSinPort.then(async () => { await fsp.mkdir(REGISTROS, { recursive: true });
  await fsp.writeFile(SINPORT + '.tmp', JSON.stringify(sinPort), 'utf8'); await fsp.rename(SINPORT + '.tmp', SINPORT) }); colaSinPort = x.catch(() => {}); return x }
const claveSinPort = ruta => crypto.createHash('sha1').update(lc(path.resolve(ruta))).digest('hex').slice(0, 16);
// ¿Se busco hace poco y no se encontro? Entonces esta vuelta no se busca otra vez.
async function sinPortReciente(ruta) { const db = await cargarSinPort(), e = db[claveSinPort(ruta)]; return !!(e && (e.ignorar || Date.now() - e.t < DIAS_SINPORT * 86400e3)) }
async function anotarSinPort(ruta, tipo, artista, nombre, opciones) {
  const db = await cargarSinPort(), k = claveSinPort(ruta), viejo = db[k] || {};
  db[k] = { ruta, tipo, artista: artista || '', nombre: nombre || '', t: Date.now(), ignorar: !!viejo.ignorar,
    opciones: (opciones || []).filter(o => o && hostImgOk(o.grande)).slice(0, 4).map(o => ({ fuente: o.fuente, chica: o.chica, grande: o.grande, nombre: o.nombre })) } }
async function yaTienePortada(e) {
  if (e.tipo === 'album') { for (const n of await fsp.readdir(e.ruta).catch(() => [])) if (/^(cover|folder|front)\.(jpe?g|png)$/i.test(n)) return true; return false }
  return !!(await etiquetas(e.ruta).catch(() => ({}))).foto }
async function listaSinPort() {
  const db = await cargarSinPort(), out = []; let cambio = false;
  for (const [k, e] of Object.entries(db)) {
    if (!e || !e.ruta || !dentro(e.ruta, MUSIC) || !(await existe(e.ruta)) || await yaTienePortada(e)) { delete db[k]; cambio = true; continue }
    if (e.ignorar) continue;
    out.push({ clave: k, tipo: e.tipo, donde: corto(e.ruta), artista: e.artista, nombre: e.nombre, fecha: e.t, opciones: e.opciones || [] }) }
  if (cambio) await guardarSinPort().catch(() => {});
  return out.sort((a, b) => a.donde.localeCompare(b.donde)); }
// Pone la imagen (bytes ya revisados) en la carpeta del album (cover.jpg, nunca encima de otro) o adentro del sencillo
async function ponerSinPort(e, img) {
  if (!dentro(e.ruta, MUSIC) || !(await existe(e.ruta))) throw new Error('ya no está en la biblioteca');
  if (await yaTienePortada(e)) throw new Error('ya tiene portada');
  let bytes = img.bytes, mime = img.mime;
  if (mime === 'image/png') { // se prefiere JPG (la guia): el PNG se pasa a JPG de hasta 1200x1200
    const tmp = path.join(REGISTROS, `sinport-${Date.now()}.png`), out = tmp.replace(/\.png$/, '.jpg');
    await fsp.mkdir(REGISTROS, { recursive: true }); await fsp.writeFile(tmp, bytes);
    try { await aJpg(tmp, out); const v = await revisarImagen(out); if (!v.ok || v.tipo !== 'image/jpeg') throw new Error('el JPG nuevo no quedó bien');
      bytes = await fsp.readFile(out); mime = 'image/jpeg' } finally { await fsp.unlink(tmp).catch(() => {}); await fsp.unlink(out).catch(() => {}) } }
  if (e.tipo === 'album') { const a = path.join(e.ruta, 'cover.jpg'); await fsp.writeFile(a, bytes, { flag: 'wx' }); log(`Ordenar: portada puesta a mano en ${corto(a)}`); return corto(a) }
  if (!ETIQUETABLE.has(lc(path.extname(e.ruta)))) throw new Error('a ese archivo no se le puede poner portada adentro');
  await portadaAdentro(e.ruta, { bytes, mime }); log(`Ordenar: portada puesta a mano adentro de ${corto(e.ruta)}`); return corto(e.ruta) }
// Una foto subida desde el celular: JPG o PNG completo, entre 10 KB y 12 MB
function revisarBytesImagen(b) {
  const mime = tipoImg(b); if (!mime) throw new Error('la foto tiene que ser JPG o PNG');
  if (b.length < 10 * 1024) throw new Error('la foto es muy pequeña'); if (b.length > 12 * 1048576) throw new Error('la foto pesa más de 12 MB');
  if (mime === 'image/jpeg' && b.subarray(Math.max(0, b.length - 4096)).lastIndexOf(Buffer.from([0xff, 0xd9])) < 0) throw new Error('la foto está cortada');
  if (mime === 'image/png' && b.subarray(Math.max(0, b.length - 64)).lastIndexOf(Buffer.from('IEND', 'latin1')) < 0) throw new Error('la foto está cortada');
  const md = medidas(b); if (md.w && md.h && (md.w < 300 || md.h < 300)) throw new Error(`la foto es muy chica (${md.w}x${md.h}); mínimo 300x300`);
  return { bytes: b, mime }; }
function cuerpoGrande(req, max) { return new Promise(ok => { const ch = []; let n = 0, malo = false;
  req.on('data', c => { n += c.length; if (n > max) { malo = true; req.destroy() } else ch.push(c) });
  req.on('end', () => { if (malo) return ok(null); try { ok(JSON.parse(Buffer.concat(ch).toString('utf8'))) } catch { ok(null) } }); req.on('error', () => ok(null)); req.on('close', () => { if (malo) ok(null) }) }) }

/* ---------- Ordenar en segundo plano (no depende de la página) ---------- */
let tarea = null; // { inicio, paso, fin, code, resultado }
let sinPortNuevas = 0, sinPortSaltadas = 0;
function estadoTarea() { return tarea ? { enCurso: !tarea.fin, inicio: tarea.inicio, paso: tarea.paso, fin: tarea.fin || null, code: tarea.code || null, resultado: tarea.resultado || null } : { enCurso: false } }
function ordenarTodo() {
  trabajando = true; const t = tarea = { inicio: new Date().toISOString(), paso: 'Revisando Descargas, Soulseek y la biblioteca' };
  log('Ordenar: empezó (en el server, no depende de la página)');
  (async () => {
    const x = await armarPlan(); plan = x;
    // portadas: la primera opcion solo si coincide de verdad (artista y album o cancion); si no, no se pone ninguna
    const port = {}; for (const it of x.items) if (it.opciones) port[it.i] = it.opciones[0] && it.opciones[0].segura ? 0 : -1;
    let r = { code: 200, obj: null };
    if (x.items.length) { t.paso = `Ordenando ${x.items.length} ${x.items.length === 1 ? 'cosa' : 'cosas'}`; r = await aplicar(x.id, x.items.map(it => it.i), port); }
    // Sin portada segura: queda anotada con las parecidas, para elegir una o subir una foto en el apartado "Sin portada"
    for (const it of x.items) if (it.opciones && port[it.i] === -1 && it.sinPort) await anotarSinPort(it.sinPort.ruta, it.sinPort.tipo, it.sinPort.artista, it.sinPort.nombre, it.opciones);
    await guardarSinPort().catch(() => {});
    const sp = (await listaSinPort().catch(() => [])).length;
    t.code = r.code; t.resultado = Object.assign({ nada: !x.items.length, biblioteca: x.biblioteca, revisados: x.revisados, retenidas: x.retenidas, revisar: x.revisar, sinPortada: sp, seg: x.seg }, r.obj || {});
  })().catch(e => { log('Ordenar, error: ' + (e && e.stack || e)); t.code = 500; t.resultado = { error: 'error interno: ' + (e && e.message) } })
    .finally(() => { t.fin = new Date().toISOString(); t.paso = 'Terminado'; trabajando = false; log(`Ordenar: terminó (${t.code})`) }); }

/* ---------- rutas ---------- */
function enviarJson(res, code, obj) { if (res.headersSent || res.destroyed) return; const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': b.length }); res.end(b) }
function cuerpo(req) { return new Promise(ok => { const ch = []; let n = 0; req.on('data', c => { n += c.length; if (n > 256 * 1024) { ch.length = 0; req.destroy(); ok(null) } else ch.push(c) });
  req.on('end', () => { try { ok(JSON.parse(Buffer.concat(ch).toString('utf8'))) } catch { ok(null) } }); req.on('error', () => ok(null)) }) }
async function atender(req, res, u) {
  const p = u.pathname, m = req.method;
  try {
    if (p === '/api/ordenar/plan' && m === 'GET') {
      if (trabajando) return enviarJson(res, 409, { error: 'Se está moviendo algo; espere un momento.' });
      if (!armando) armando = armarPlan().then(x => { plan = x; return x }).finally(() => { armando = null });
      const x = await armando;
      return enviarJson(res, 200, Object.assign({}, x, { items: x.items.map(({ de, a, extraer, ...r }) => r) })); }
    // Pedido (13 dic): un solo toque. Revisa todo y lo hace: lo que sirve a la biblioteca, lo que no a la Papelera.
    // Hernán (18 dic): "¿Por qué Ordenar depende de que la ventana esté abierta? Esto lo hace el server."
    // El toque solo arranca el trabajo y responde enseguida; el server sigue solo aunque se cierre la página.
    // La página pregunta /api/ordenar/estado para ver cómo va y el resultado.
    if (p === '/api/ordenar/ahora' && m === 'POST') {
      if (tarea && !tarea.fin) return enviarJson(res, 202, estadoTarea()); // ya va: se sigue mirando la misma vuelta
      if (trabajando || armando) return enviarJson(res, 409, { error: 'Ya hay algo en curso; espere un momento.' });
      ordenarTodo();
      return enviarJson(res, 202, estadoTarea()); }
    if (p === '/api/ordenar/estado' && m === 'GET') return enviarJson(res, 200, estadoTarea());
    if (p === '/api/ordenar/aplicar' && m === 'POST') {
      const b = await cuerpo(req) || {};
      if (trabajando || armando) return enviarJson(res, 409, { error: 'Ya hay algo en curso; espere un momento.' });
      trabajando = true; try {
      const r = await aplicar(String(b.id || ''), b.items, b.portadas); return enviarJson(res, r.code, r.obj) } finally { trabajando = false } }
    if (p === '/api/ordenar/album' && m === 'GET') {
      const a = String(u.searchParams.get('a') || '').slice(0, 200).trim(), t = String(u.searchParams.get('t') || '').slice(0, 200).trim();
      if (!a || !t) return enviarJson(res, 400, { error: 'falta artista o canción' });
      const r = await albumDeCancion(principal(a.split(/\s*(?:,|&|\sx\s|\sy\s)\s*/i)[0]), t).catch(() => null);
      return r ? enviarJson(res, 200, r) : enviarJson(res, 404, { error: 'No encontré de qué álbum es esa canción' }) }
    if (p === '/api/ordenar/albumes' && m === 'GET') {
      const q = String(u.searchParams.get('q') || '').slice(0, 200).trim();
      if (!q) return enviarJson(res, 400, { error: 'escriba el artista y el álbum' });
      return enviarJson(res, 200, await buscarAlbumes(q).catch(() => [])) }
    if (p === '/api/ordenar/sinportada' && m === 'GET') return enviarJson(res, 200, await listaSinPort());
    if (p.startsWith('/api/ordenar/sinportada/') && m === 'POST') {
      const accion = p.slice('/api/ordenar/sinportada/'.length), b = await (accion === 'subir' ? cuerpoGrande(req, 18 * 1048576) : cuerpo(req));
      if (!b) return enviarJson(res, 400, { error: accion === 'subir' ? 'la foto pesa demasiado o no llegó' : 'pedido vacío' });
      const db = await cargarSinPort(), e = db[String(b.clave || '')]; if (!e) return enviarJson(res, 404, { error: 'ya no está en la lista' });
      if (accion === 'quitar') { e.ignorar = true; await guardarSinPort(); return enviarJson(res, 200, { ok: true }) }
      if (accion !== 'poner' && accion !== 'subir') return enviarJson(res, 404, { error: 'no existe' });
      if (trabajando || armando) return enviarJson(res, 409, { error: 'Ordenar está trabajando; espere a que termine.' });
      trabajando = true; try {
        let img;
        if (accion === 'poner') { const op = (e.opciones || []).find(o => o.grande === b.url); if (!op) return enviarJson(res, 400, { error: 'esa portada no es de las que se encontraron' }); img = await bajarImagen(op.grande) }
        else img = revisarBytesImagen(Buffer.from(String(b.datos || '').replace(/^data:[^,]*,/, ''), 'base64'));
        const donde = await ponerSinPort(e, img); delete db[b.clave]; await guardarSinPort().catch(() => {});
        return enviarJson(res, 200, { ok: true, donde }) }
      catch (x) { return enviarJson(res, 400, { error: x.message }) } finally { trabajando = false } }
    if (p === '/api/ordenar/ultimo' && m === 'GET') { const r = await ultimo(); return enviarJson(res, 200, r ? resumen(r) : null) }
    if (p === '/api/ordenar/deshacer' && m === 'POST') {
      const b = await cuerpo(req) || {};
      if (trabajando || armando) return enviarJson(res, 409, { error: 'Ya hay algo en curso; espere un momento.' });
      trabajando = true; try { const r = await deshacer(String(b.archivo || '')); return enviarJson(res, r.code, r.obj) } finally { trabajando = false } }
    return enviarJson(res, 404, { error: 'no existe' });
  } catch (e) { log('Ordenar, error: ' + (e && e.stack || e)); return enviarJson(res, 500, { error: 'error interno: ' + (e && e.message) }) } }

module.exports = function (opciones) { if (opciones && opciones.log) log = opciones.log; if (opciones && opciones.carpetas) carpetasRedes = opciones.carpetas;
  if (opciones && opciones.bibliotecas) bibliotecasTV = opciones.bibliotecas;
  if (opciones && opciones.listas) LISTAS_DIR = opciones.listas;
  return { atender, etiquetas, jsonWeb, aPapelera, usarVerificar: (f, ahora) => { verificarUna = f; verificarAhora = ahora }, usarReconocer: f => { reconocerArchivo = f }, registros: REGISTROS, soulseek: SOULSEEK, origenesAhora: async () => { const extra = await actualizarOrigenes(); return { extra, fuera: [...FUERA] } } }; };
