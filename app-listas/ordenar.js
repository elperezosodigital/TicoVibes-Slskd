// TicoVibes Listas - ORDENAR DESCARGAS (lo mismo que la skill "ordenar-descargas-ticovibes", pero desde la pagina).
// 1) GET  /api/ordenar/plan      -> SOLO MIRA: arma la lista de que va a donde. No mueve nada.
// 2) POST /api/ordenar/aplicar   -> mueve SOLO lo que usted aprobo en la pagina, de ese mismo plan.
// 3) POST /api/ordenar/deshacer  -> devuelve a su lugar lo que movio la ultima vez.
// Reglas (las mismas de la skill y del HANDOFF):
// - Revisa Descargas (menos Movies y Series) y Soulseek Downloads (NUNCA "incomplete"). Las carpetas de
//   qBittorrent, aMule y AirDC++ estan dentro de Descargas; sus incompletas no se tocan.
// - Peliculas: C:\TicoVibes\recursos\Movies\Titulo (Ano).mkv, sueltas (Hernan, 12 dic: antes iban a Descargas\Movies;
//   lo que quedo ahi tambien se pasa a recursos\Movies). Series: Descargas\Series\Serie (Ano)\Season 01\Serie S01E01.mkv.
// - Musica: SOLO FLAC y WAV (lo demas queda en "Para revisar"). Music\Artista\Album (Ano)\NN - Titulo.flac + cover.jpg; sencillos en Music\Artista\Sencillos\Titulo.flac.
//   Si no trae etiquetas suficientes, va a Music\_Nuevos tal como viene, para revisarla despues.
// - Todo queda en C: (D: esta casi lleno). Nunca sobrescribe. Nunca borra archivos: solo carpetas que quedaron VACIAS.
// - Duplicados: solo si son identicos bit a bit (SHA256), y se MUEVEN a _Duplicados (no se borran).
// - Portadas que faltan: se buscan en iTunes (country=us, 1200x1200) y Deezer (cover_xl), usted escoge una en la pagina.
//   Album: se guarda como cover.jpg. Sencillo FLAC: va ADENTRO del archivo; solo se reescribe el bloque de metadatos,
//   el audio se copia tal cual y se verifica con SHA256 que quedo identico antes de reemplazar (con copia del original).
// - Etiquetas (FLAC): se comparan con iTunes/Deezer y se proponen arreglos (tildes, artista del album, titulo, pista, ano...).
//   Igual: solo se reescribe el bloque de etiquetas y el audio se verifica identico. Todo se aprueba en la pagina.
// - Antes de pasar una cancion a la biblioteca se revisa el audio (verificar.js): falso FLAC, falso hi-res, cancion equivocada
//   o dudosa NO pasa; queda en "No pasan a la biblioteca" del plan. Lo claro en Descargas se aparta solo a _No era esta.
// - Varias versiones de la misma pista: se queda la de mejor calidad (sin perdida > bits > kHz > kbps); la otra va a _Duplicados.
'use strict';
const fs = require('fs'), fsp = fs.promises, path = require('path'), os = require('os'), crypto = require('crypto'), http = require('http'), https = require('https');
const { pipeline } = require('stream/promises');
const { execFile } = require('child_process');

const E = process.env;
const HOME = E.USERPROFILE || os.homedir();
const DESCARGAS = E.TV_DESCARGAS || path.join(HOME, 'Downloads');
const SOULSEEK = E.TV_SOULSEEK || path.join(HOME, 'Documents', 'Soulseek Downloads');
const PELIS = E.TV_PELIS || 'C:\\TicoVibes\\recursos\\Movies';
const PELIS_VIEJA = E.TV_PELIS_VIEJA || path.join(DESCARGAS, 'Movies'); // donde iban antes; Ordenar las pasa a PELIS
const SERIES = E.TV_SERIES || path.join(DESCARGAS, 'Series');
const PELIS_D = E.TV_PELIS_D || 'D:\\Movies';
const SERIES_D = E.TV_SERIES_D || 'D:\\Series';
const MUSIC = E.TV_MUSIC || 'C:\\TicoVibes\\recursos\\Music';
const NUEVOS = path.join(MUSIC, '_Nuevos');
const DUPS = E.TV_DUPLICADOS || 'C:\\TicoVibes\\recursos\\_Duplicados';
const ROOT = E.TV_ROOT || 'C:\\TicoVibes\\recursos\\soulseek-movil';
const REGISTROS = path.join(ROOT, 'ordenar');
const QBT = new URL(E.TV_QBT || 'http://127.0.0.1:8095/api/v2');
const RESPALDO = E.TV_RESPALDO || 'C:\\TicoVibes\\recursos\\_Respaldo-portadas';
const ITUNES = E.TV_ITUNES || 'https://itunes.apple.com';
const DEEZER = E.TV_DEEZER || 'https://api.deezer.com';
// Solo se bajan imagenes de estos servidores (los de iTunes y Deezer)
const HOSTS_IMG = [/(^|\.)mzstatic\.com$/i, /(^|\.)dzcdn\.net$/i].concat(E.TV_IMG_HOST ? [new RegExp('^' + E.TV_IMG_HOST.replace(/\./g, '\\.') + '$', 'i')] : []);
const MAX_BUSQ = 40;               // portadas que se buscan en internet por cada revision

const ORIGENES = [DESCARGAS, SOULSEEK];
// Nunca se entra a estas carpetas
const FUERA = [PELIS, SERIES, path.join(SOULSEEK, 'incomplete'), path.join(DESCARGAS, 'qBittorrent', 'incompleto'), MUSIC, DUPS,
  path.join(DESCARGAS, '_No era esta')]; // lo que se aparto con "No era esta" en Descargas
// Nunca se borran (aunque queden vacias)
const FIJAS = [DESCARGAS, SOULSEEK, path.join(SOULSEEK, 'complete'), path.join(SOULSEEK, 'incomplete'), PELIS, PELIS_VIEJA, SERIES,
  path.join(DESCARGAS, 'qBittorrent'), path.join(DESCARGAS, 'qBittorrent', 'incompleto'), path.join(DESCARGAS, 'aMule'), path.join(DESCARGAS, 'AirDC++')];
const DESTINOS = [PELIS, SERIES, MUSIC, DUPS];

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
const PRESUPUESTO_REVISION = 150e3; // en un plan se analizan canciones nuevas hasta 150 s; las demas esperan a la proxima vuelta
const lc = s => String(s).toLowerCase();
const mismo = (a, b) => lc(path.resolve(a)) === lc(path.resolve(b));
const dentro = (hijo, padre) => { const h = lc(path.resolve(hijo)), p = lc(path.resolve(padre)); return h === p || h.startsWith(p.endsWith(path.sep) ? p : p + path.sep) };
const esFija = d => FIJAS.some(f => mismo(f, d));
/* Carpetas de descarga que cada programa tenga configuradas (AirDC++, qBittorrent, aMule).
   Si alguna esta fuera de Descargas, tambien se revisa; sus carpetas "a medias" nunca se tocan. */
let carpetasRedes = async () => ({ listas: [], temp: [] });
/* Hernan (8 dic): en Descargas (con sus carpetas de qBittorrent, aMule y AirDC++) Ordenar mueve y arregla canciones, y sigue
   ordenando peliculas y series (con sus subtitulos). Ahi no toca ningun otro archivo: ni imagenes ni restos, y no borra carpetas. */
const SOLO_MUSICA = [DESCARGAS];
const EN_DESCARGAS = new Set(['album', 'sencillo', 'nuevo', 'duplicado', 'reemplazo', 'etiquetas', 'portada', 'pelicula', 'serie', 'subtitulo']);
const soloMusica = r => SOLO_MUSICA.some(d => dentro(r, d));
const ORIGENES_BASE = [...ORIGENES], FUERA_BASE = [...FUERA], FIJAS_BASE = [...FIJAS];
const PROHIBIDAS = () => [MUSIC, DUPS, PELIS, PELIS_VIEJA, SERIES, PELIS_D, SERIES_D, RESPALDO, ROOT];
async function actualizarOrigenes() {
  let c = { listas: [], temp: [] }; try { c = await carpetasRedes() } catch {}
  const extra = [], temp = [];
  for (const { dir } of c.temp || []) temp.push(path.resolve(dir));
  for (const { dir } of c.listas || []) {
    const d = path.resolve(dir);
    if (path.parse(d).root === d || mismo(d, HOME) || mismo(d, path.dirname(HOME))) continue;          // nunca un disco entero ni la carpeta del usuario
    if (PROHIBIDAS().some(x => dentro(d, x) || dentro(x, d))) continue;                                // ni la biblioteca, ni peliculas/series
    if (temp.some(t => dentro(d, t))) continue;
    if ([...ORIGENES_BASE, ...extra].some(o => dentro(d, o))) continue;                                  // ya se revisa (esta dentro de Descargas)
    if (ORIGENES_BASE.some(o => dentro(o, d))) continue;
    if (await existe(d)) extra.push(d); }
  ORIGENES.length = 0; ORIGENES.push(...ORIGENES_BASE, ...extra);
  FUERA.length = 0; FUERA.push(...FUERA_BASE, ...temp);
  FIJAS.length = 0; FIJAS.push(...FIJAS_BASE, ...extra, ...temp);
  return extra; }
const existe = async p => { try { await fsp.lstat(p); return true } catch { return false } };

/* ---------- nombres ---------- */
// Igual que Limpia de la skill: puntos y guiones bajos a espacios, sin caracteres prohibidos, sin basura al inicio/final
const limpia = s => String(s || '').replace(/[._]/g, ' ').replace(/[:*?"<>|/\\]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\-\[\(]+|[\s\-\[\(]+$/g, '');
// Para comparar nombres: sin [..], sin (Ano), sin tildes ni simbolos
const norm = s => String(s || '').replace(/\[[^\]]*\]/g, '').replace(/\((19|20)\d{2}\)/g, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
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
    if (/^id3 $/i.test(id) && len < 16 * 1048576) { const x = await etiquetasId3(fd, pos + 8); if (x.title || x.artist) t = x }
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
function pedirWeb(url, max, saltos = 2) {
  return new Promise(ok => {
    let u; try { u = new URL(url) } catch { return ok(null) }
    const mod = u.protocol === 'https:' ? https : u.protocol === 'http:' ? http : null; if (!mod) return ok(null);
    const r = mod.get(u, { timeout: 10000, headers: { 'User-Agent': 'TicoVibes-Listas', Accept: '*/*' } }, resp => {
      if (resp.statusCode >= 300 && resp.statusCode < 400 && resp.headers.location && saltos > 0) { resp.resume(); return ok(pedirWeb(new URL(resp.headers.location, u).href, max, saltos - 1)) }
      if (resp.statusCode !== 200) { resp.resume(); return ok(null) }
      const ch = []; let n = 0;
      resp.on('data', c => { n += c.length; if (n > max) { r.destroy(); ok(null) } else ch.push(c) });
      resp.on('end', () => ok({ bytes: Buffer.concat(ch), url: u.href })); resp.on('error', () => ok(null)) });
    r.on('timeout', () => r.destroy()); r.on('error', () => ok(null)); }); }
const jsonCache = new Map();
async function jsonWeb(url) {
  const c = jsonCache.get(url); if (c && Date.now() - c.t < 6 * 3600e3) return c.v;
  const r = await pedirWeb(url, 2 * 1048576); let v = null; try { v = r ? JSON.parse(r.bytes.toString('utf8')) : null } catch {}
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
function puntaje(nA, nB, art, nom) { const a = norm(art), b = norm(sinFeat(nom)); let p = 0;
  if (a && nA && (a === nA || a.includes(nA) || nA.includes(a))) p += 2;
  if (b && nB && b === nB) p += 2; else if (b && nB && (b.startsWith(nB) || nB.startsWith(b))) p += 1.5; else if (b && nB && (b.includes(nB) || nB.includes(b))) p += 1;
  return p; }
// Portadas: hasta 4 opciones {fuente, chica, grande, nombre}, las que mejor coinciden con artista y album (o titulo, si es sencillo)
async function buscarPortadas(artista, album, titulo) {
  const nA = norm(artista), nB = norm(sinFeat(album || titulo)), op = [];
  const q = encodeURIComponent(`${artista} ${sinFeat(album || titulo)}`);
  const it = await jsonWeb(`${ITUNES}/search?country=us&limit=6&entity=${album ? 'album' : 'song'}&term=${q}`);
  for (const x of (it && it.results) || []) if (x.artworkUrl100) op.push({ fuente: 'iTunes', chica: x.artworkUrl100, grande: x.artworkUrl100.replace(/\d+x\d+bb/, '1200x1200bb'),
    nombre: `${x.collectionName || ''}${x.releaseDate ? ' (' + String(x.releaseDate).slice(0, 4) + ')' : ''} · ${x.artistName || ''}`, p: puntaje(nA, nB, x.artistName, album ? x.collectionName : x.trackName) });
  const dz = await jsonWeb(album ? `${DEEZER}/search/album?limit=6&q=${q}` : `${DEEZER}/search?limit=6&q=${q}`);
  for (const x of (dz && dz.data) || []) { const al = album ? x : x.album; if (!al || !al.cover_xl) continue;
    op.push({ fuente: 'Deezer', chica: al.cover_medium || al.cover_xl, grande: al.cover_xl, nombre: `${al.title || ''} · ${(x.artist && x.artist.name) || ''}`, p: puntaje(nA, nB, x.artist && x.artist.name, album ? al.title : x.title) }) }
  const vistas = new Set();
  return op.filter(o => o.p >= 3 && hostImgOk(o.grande) && !vistas.has(o.grande) && vistas.add(o.grande)).sort((a, b) => b.p - a.p).slice(0, 4).map(({ p, ...o }) => o); }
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
const portadaAdentro = (ruta, img) => reescribirFlac(ruta, bl => { if (bl.some(b => b.tipo === 6)) throw new Error('ya tiene una imagen adentro'); return bl.concat([{ tipo: 6, datos: bloqueImagen(img) }]) });
// cambios: { CLAVE: valorNuevo | null (quitar) }
function etiquetasNuevas(ruta, cambios) {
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
// Calidad de un archivo de audio (para quedarse con la mejor de dos versiones)
const SIN_PERDIDA = new Set(['.flac', '.wav', '.aiff', '.alac']);
async function calidad(ruta) {
  const ext = lc(path.extname(ruta)), q = { ll: SIN_PERDIDA.has(ext) ? 1 : 0, bits: 0, hz: 0, kbps: 0, seg: 0, ext };
  try {
    const st = await fsp.stat(ruta);
    if (ext === '.flac') { const { bloques } = await bloquesFlac(ruta); const si = bloques[0].datos;
      q.hz = (si[10] << 12) | (si[11] << 4) | (si[12] >> 4); q.bits = (((si[12] & 1) << 4) | (si[13] >> 4)) + 1;
      const muestras = (si[13] & 0x0f) * 2 ** 32 + si.readUInt32BE(14); if (q.hz && muestras) q.seg = muestras / q.hz; }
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
function arreglosLocales(t, carpetaArt, sencillo) {
  const c = {}, pr = principal(t.artist);
  let artista = t.artist || '';
  if (artista && /\//.test(artista) && !/^AC\/DC$/i.test(artista)) artista = artista.replace(/\s*\/\s*/g, '; ');
  if (carpetaArt && pr && pr !== carpetaArt && norm(pr) === norm(carpetaArt)) artista = artista.replace(pr, carpetaArt);
  if (artista !== (t.artist || '')) c.ARTIST = [t.artist || '', artista];
  if (!t.albumartist || VARIOS.test(t.albumartist)) { if (sencillo || !/^1$/.test(t.compilation || '')) { const v = carpetaArt || pr; if (v) c.ALBUMARTIST = [t.albumartist || '', v] } }
  else if (carpetaArt && norm(t.albumartist) === norm(carpetaArt) && t.albumartist !== carpetaArt) c.ALBUMARTIST = [t.albumartist, carpetaArt];
  if (sencillo && /^1$/.test(t.compilation || '')) c.COMPILATION = [t.compilation, null];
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

/* ---------- armar el plan (no mueve nada) ---------- */
const ETIQ = { pelicula: 'Películas', serie: 'Series', subtitulo: 'Subtítulos', album: 'Álbumes', sencillo: 'Sencillos', nuevo: 'Música para revisar (a _Nuevos)',
  etiquetas: 'Etiquetas', reemplazo: 'Versión con menos calidad (a _Duplicados)', portada: 'Portadas', 'portada-web': 'Portadas de internet', 'portada-dentro': 'Portada adentro del sencillo', duplicado: 'Duplicados (a la Papelera)', resto: 'Restos que no son canciones (a la Papelera)' };
/* Hernan (8 dic): duplicados, versiones con menos calidad que la de la biblioteca y restos que no son musica van a la
   Papelera de Windows (se pueden recuperar desde ahi). Se manda de a un archivo y se verifica que ya no este. */
const A_PAPELERA = new Set(['duplicado', 'reemplazo', 'resto']);
function aPapelera(ruta) {
  if (process.platform !== 'win32') { // pruebas fuera de Windows: TV_PAPELERA hace de Papelera
    if (!E.TV_PAPELERA) return Promise.reject(new Error('la Papelera solo existe en Windows'));
    const d = path.join(E.TV_PAPELERA, crypto.randomBytes(4).toString('hex')); return fsp.mkdir(d, { recursive: true }).then(() => fsp.rename(ruta, path.join(d, path.basename(ruta)))) }
  return new Promise((ok, mal) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
    "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($env:TV_BORRAR, 'OnlyErrorDialogs', 'SendToRecycleBin')"],
    { env: Object.assign({}, process.env, { TV_BORRAR: ruta }), windowsHide: true, timeout: 60e3 },
    async err => { if (await existe(ruta)) mal(new Error('no se pudo mandar a la Papelera' + (err ? ': ' + String(err.message).slice(0, 120) : ''))); else ok() })) }
function corto(p) {
  const raices = [[PELIS, 'recursos\\Movies'], [PELIS_VIEJA, 'Descargas\\Movies'], [SERIES, 'Descargas\\Series'], [NUEVOS, 'Music\\_Nuevos'], [MUSIC, 'Music'], [DUPS, '_Duplicados'],
    [path.join(SOULSEEK, 'complete'), 'Soulseek'], [SOULSEEK, 'Soulseek'], [DESCARGAS, 'Descargas']];
  for (const [r, n] of raices) if (dentro(p, r)) { const rel = path.relative(r, p); return rel ? n + '\\' + rel.split(path.sep).join('\\') : n }
  return p; }

async function armarPlan() {
  const t0 = Date.now();
  const items = [], revisar = [], usados = new Set();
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
      nota: [nota, notaQbt(f.ruta)].filter(Boolean).join(' · '), lote: lote || corto(a) }, A_PAPELERA.has(tipo) ? { papelera: true } : {}, extra || {}));
    return true; }
  const aDuplicados = r => path.join(DUPS, ...corto(r).split('\\'));
  // Si el destino ya existe: identico -> a _Duplicados; distinto -> no se toca
  async function destinoLibre(tipo, f, a, nota, lote, extra) {
    if (await existe(a)) {
      if (await identicos(f.ruta, a)) agrega('duplicado', f, aDuplicados(f.ruta), 'idéntico bit a bit a ' + corto(a), 'Duplicados idénticos');
      else revisar.push(`Ya existe uno distinto en ${corto(a)} (no se tocó): ${corto(f.ruta)}`);
      return false; }
    return agrega(tipo, f, a, nota, lote, extra); }

  // ---- VIDEO (igual que la skill) ----
  const existentes = []; for (const r of [SERIES, SERIES_D]) for (const n of await subcarpetas(r)) existentes.push({ n: norm(n), nombre: n });
  const pelisD = new Set((await subcarpetas(PELIS_D)).concat(await archivosDe(PELIS_D)).map(x => norm(x.replace(/\.[a-z0-9]{2,4}$/i, ''))));
  const carpetaSerie = (t, a) => { const e = existentes.find(x => x.n === norm(t)); return e ? e.nombre : a ? `${t} (${a})` : t };
  const dirsConVideo = new Set();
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
      if (await existe(path.join(SERIES_D, rel))) { revisar.push(`Ese episodio ya está en D: (no se tocó): ${corto(f.ruta)}`); continue }
      const nueva = !anio && !existentes.some(x => x.n === norm(t));
      const dest = path.join(SERIES, rel), lote = `Series\\${carp}\\Season ${s}`;
      if (await destinoLibre('serie', f, dest, nueva ? 'serie nueva sin año: revisar en TMDB' : existentes.some(x => x.n === norm(t)) ? 'se junta con la serie que ya tiene' : '', lote)) await subs(f, dest, lote);
      continue; }
    const re = /^(.+)\s[\(\[]?((?:19|20)\d{2})[\)\]]?(?=\s|$)/;
    const ym = re.exec(base) || (padre ? re.exec(padre) : null);
    if (!ym) { revisar.push(`Película sin año (no se tocó): ${corto(f.ruta)}`); continue }
    const n = nombreSeguro(`${limpia(ym[1])} (${ym[2]})`);
    if (pelisD.has(norm(n)) && norm(n)) { revisar.push(`Esa película ya está en D:\\Movies (no se tocó): ${corto(f.ruta)}`); continue }
    const dest = path.join(PELIS, n + f.ext);   // suelta, sin carpeta propia
    if (await destinoLibre('pelicula', f, dest, '', 'Películas\\' + n)) await subs(f, dest, 'Películas\\' + n); }

  // ---- MUSICA ----
  const artistas = new Map(); for (const n of await subcarpetas(MUSIC)) if (!/^_/.test(n)) artistas.set(norm(n), n);
  const albumesCache = new Map();
  async function albumesDe(art) { if (!albumesCache.has(art)) { const m = new Map(); for (const n of await subcarpetas(path.join(MUSIC, art))) m.set(norm(n), n); albumesCache.set(art, m) } return albumesCache.get(art) }
  const canciones = [];
  for (const [dir, fs_] of porDir) {
    const aud = fs_.filter(f => AUD.has(f.ext)); if (!aud.length) continue;
    if (dirsConVideo.has(lc(dir))) { revisar.push(`Audio junto a un video (no se tocó): ${corto(dir)}`); continue }
    // Hernan quiere solo FLAC y WAV (sin perdida) en la biblioteca: lo demas (MP3, M4A...) no se mueve y queda en "Para revisar"
    for (const f of aud) { if (f.ext !== '.flac' && f.ext !== '.wav') { revisar.push(`No es FLAC ni WAV (${f.ext.slice(1).toUpperCase()}), no se pasa a la biblioteca: ${corto(f.ruta)}`); continue }
      canciones.push({ f, t: await etiquetas(f.ruta), suelto: esFija(dir) }) } }
  // Lo que una vuelta anterior dejó suelto en Music\_Nuevos por no traer etiquetas (ej. WAV de aMule) se intenta ubicar otra vez
  for (const n of await archivosDe(NUEVOS)) {
    const ext = lc(path.extname(n)); if (ext !== '.flac' && ext !== '.wav') continue;
    const ruta = path.join(NUEVOS, n); let st; try { st = await fsp.lstat(ruta) } catch { continue } if (!st.isFile()) continue;
    const t = await etiquetas(ruta); if (t.title && (t.artist || t.albumartist)) continue;
    canciones.push({ f: { ruta, nombre: n, ext, dir: NUEVOS, tam: st.size, mt: st.mtimeMs }, t, suelto: true, deNuevos: true }) }
  // ---- SIN ETIQUETAS (casi siempre WAV de aMule/qBittorrent): se lee "Artista - Título" del nombre del archivo
  // y se confirma en iTunes/Deezer. Si no se puede confirmar, va a la carpeta del artista solo si esa carpeta ya existe.
  let consultasNombre = 0; const porCarpeta = new Map(); for (const c of canciones) porCarpeta.set(lc(c.f.dir), (porCarpeta.get(lc(c.f.dir)) || 0) + 1);
  for (const c of canciones) {
    if (c.t.title && (c.t.artist || c.t.albumartist)) continue;
    if (!c.suelto && porCarpeta.get(lc(c.f.dir)) > 2) continue; // un album entero sin etiquetas se revisa a mano
    const g = delNombre(c.f.nombre); if (!g) continue;
    let ok = null;
    if (consultasNombre < MAX_BUSQ) { consultasNombre++; ok = await datosSencillo(g.artista, g.titulo).catch(() => null) }
    if (ok) { c.t = Object.assign({}, c.t, { artist: ok.artista, title: ok.titulo, year: c.t.year || ok.anio || g.anio, album: c.t.album || '' });
      c.adivinado = `sin etiquetas: por el nombre del archivo, confirmado en ${ok.fuente}` }
    else if (artistas.has(norm(g.artista))) { c.t = Object.assign({}, c.t, { artist: g.artista, title: g.titulo, year: c.t.year || g.anio });
      c.adivinado = 'sin etiquetas: por el nombre del archivo (no se pudo confirmar en internet)' }
    else c.pareceSer = `${g.artista} – ${g.titulo}`; }
  for (let i = canciones.length - 1; i >= 0; i--) if (canciones[i].deNuevos && !canciones[i].adivinado) canciones.splice(i, 1); // si no se supo de quién es, se queda en _Nuevos
  // ---- REVISION DEL AUDIO (verificar.js) antes de pasar nada a la biblioteca ----
  // Falso FLAC, falso hi-res, cancion equivocada (por la duracion) o dudosa: NO pasa a Music y se muestra en el plan.
  // Lo claro que esta en Descargas lo aparta solo la revision automatica (a Descargas\_No era esta); lo dudoso se queda donde esta.
  const retenidas = [];
  if (verificarUna) {
    const t1 = Date.now(); let claros = 0;
    for (let i = 0; i < canciones.length; i++) {
      const c = canciones[i], tarde = Date.now() - t1 > PRESUPUESTO_REVISION;
      let r = null; try { r = await verificarUna(c.f.ruta, { soloCache: tarde }) } catch (e) { r = { veredicto: 'error', motivo: 'No pude revisar el audio: ' + e.message } }
      let tipo = '';
      if (!r) tipo = tarde ? 'pendiente' : '';                   // null sin estar tarde: el archivo ya no esta; se deja como venia
      else if (r.bien) tipo = '';                                // usted dijo que esta bien
      else if (r.claro) tipo = 'falso';
      else if (r.veredicto === 'probable') tipo = 'dudoso';
      else if (r.veredicto === 'error') tipo = 'error';
      if (!tipo) continue;
      const aparte = tipo === 'falso' && !c.deNuevos && !dentro(c.f.ruta, MUSIC);
      if (aparte) claros++;
      retenidas.push({ clave: r ? r.clave : '', id: r && !aparte ? r.id || '' : '', corte: r ? r.corte || 0 : 0, khz: r ? r.khz || 0 : 0, curva: r ? r.curva || null : null, bits: r ? r.bits || 0 : 0, bitsReales: r ? r.bitsReales || 0 : 0, huecos: r && r.huecos != null ? r.huecos : null,
        falsoAudio: !!r && ['falso', 'hires', 'probable'].includes(r.veredicto), tipo, deC: corto(c.f.ruta), nombre: c.f.nombre, aparte, ruta: c.f.ruta,
        motivo: tipo === 'pendiente' ? 'Todavía no se revisó el audio (eran muchas); se revisa en la próxima vuelta' : r.motivo || '' });
      canciones.splice(i--, 1); }
    // si mientras tanto llego una version buena, el falso ya se fue a la Papelera: no se muestra
    for (let i = retenidas.length - 1; i >= 0; i--) { if (!(await existe(retenidas[i].ruta))) retenidas.splice(i, 1); else delete retenidas[i].ruta }
    if (claros && verificarAhora) setTimeout(() => { try { verificarAhora() } catch {} }, 1000); }
  // ---- ETIQUETAS: comparar con iTunes/Deezer (solo FLAC, que es lo que se puede reescribir sin tocar el audio) ----
  let consultas = 0;
  const gruposEt = new Map();
  for (const c of canciones) if (c.f.ext === '.flac' && c.t.title && (c.t.artist || c.t.albumartist)) {
    const k = lc(c.f.dir) + '|' + norm(c.t.album); if (!gruposEt.has(k)) gruposEt.set(k, []); gruposEt.get(k).push(c) }
  for (const g of gruposEt.values()) {
    const t0 = g[0].t, art = (t0.albumartist && !VARIOS.test(t0.albumartist)) ? t0.albumartist : principal(t0.artist);
    const album = (t0.album || '').trim(), sencillo = !album || (g.length < 3 && norm(sinFeat(album).replace(/\s*[-–(\[]\s*(single|sencillo|ep)\s*[)\]]?\s*$/i, '')) === norm(sinFeat(t0.title)));
    let oficial = null;
    if (consultas < MAX_BUSQ) { consultas++; oficial = await (sencillo ? datosSencillo(art, t0.title) : datosAlbum(art, album)).catch(() => null) }
    for (const c of g) {
      const cam = arreglosLocales(c.t, artistas.get(norm(art)) || '', sencillo);
      if (oficial) Object.assign(cam, sencillo ? arreglosSencillo(c.t, oficial) : arreglosAlbum(c.t, oficial));
      for (const k of Object.keys(cam)) if (cam[k][0] === cam[k][1]) delete cam[k];
      if (Object.keys(cam).length) { c.cambios = cam; c.fuente = oficial ? oficial.fuente : '';
        const M = { TITLE: 'title', ARTIST: 'artist', ALBUMARTIST: 'albumartist', ALBUM: 'album', DATE: 'year', TRACKNUMBER: 'track', DISCNUMBER: 'disc', COMPILATION: 'compilation' };
        c.t = Object.assign({}, c.t); for (const [k, v] of Object.entries(cam)) if (M[k]) c.t[M[k]] = v[1] == null ? '' : v[1]; } } }
  // Cuantas canciones del mismo album hay en cada carpeta (si son 3 o mas, es album aunque una se llame igual que el album)
  const cuenta = new Map(); for (const c of canciones) { const k = lc(c.f.dir) + '|' + norm(c.t.album); cuenta.set(k, (cuenta.get(k) || 0) + 1) }
  // Primero se decide el destino de cada cancion
  const planM = [];
  for (const c of canciones) {
    const { f, t } = c, titulo = nombreSeguro(t.title || ''), album = (t.album || '').trim();
    let art = (t.albumartist || '').trim(); if (VARIOS.test(art)) art = '';
    if (!art) art = principal(t.artist);
    const anio = anioDe(t.year0) || anioDe(t.year);
    const aNuevos = nota => planM.push({ c, tipo: 'nuevo', dest: c.suelto ? path.join(NUEVOS, f.nombre) : path.join(NUEVOS, nombreSeguro(path.basename(f.dir)), f.nombre), nota,
      lote: c.suelto ? 'Music\\_Nuevos' : 'Music\\_Nuevos\\' + nombreSeguro(path.basename(f.dir)) });
    if (!titulo || !art) { aNuevos(c.pareceSer ? `sin etiquetas; parece «${c.pareceSer}» pero no lo encontré en iTunes ni Deezer` : 'sin etiquetas de artista o título'); continue }
    if (VARIOS.test(t.albumartist || '') || /^1$/.test(t.compilation || '')) { aNuevos('recopilación (Various Artists): revisar'); continue }
    let carpArt = artistas.get(norm(art)) || nombreSeguro(art);
    const juntar = artistas.has(norm(art)) && artistas.get(norm(art)) !== art ? `se junta con la carpeta «${carpArt}»` : '';
    const sinSingle = album.replace(/\s*[-–(\[]\s*(single|sencillo)\s*[)\]]?\s*$/i, '');
    const variasDelAlbum = (cuenta.get(lc(f.dir) + '|' + norm(album)) || 0) >= 3;
    const esSencillo = !album || /single/i.test(t.releasetype || '') || (norm(sinSingle) === norm(t.title) && !variasDelAlbum) || /[-(\[]\s*(single|sencillo)\s*[)\]]?\s*$/i.test(album);
    if (esSencillo) { planM.push({ c, tipo: 'sencillo', dest: path.join(MUSIC, carpArt, 'Sencillos', titulo + f.ext), nota: [c.adivinado, juntar].filter(Boolean).join(' · '), lote: `Music\\${carpArt}\\Sencillos` }); continue }
    const pista = numero(t.track);
    if (!pista) { aNuevos('álbum sin número de pista'); continue }
    const albs = await albumesDe(carpArt);
    const carpAlb = albs.get(norm(album)) || nombreSeguro(anio ? `${album} (${anio})` : album);
    planM.push({ c, tipo: 'album', art: carpArt, alb: carpAlb, pista, disco: numero(t.disc) || 1, discos: Math.max(total(t.disc), numero(t.disctotal)), titulo,
      nota: [juntar, albs.has(norm(album)) ? 'el álbum ya existe: se agregan las que faltan' : '', anio ? '' : 'álbum sin año'].filter(Boolean).join(' · '),
      lote: `Music\\${carpArt}\\${carpAlb}` }); }
  // Albumes con varios discos: "1-01 - Titulo"
  const variosDiscos = new Set(); for (const x of planM) if (x.tipo === 'album' && (x.discos > 1 || x.disco > 1)) variosDiscos.add(x.lote);
  for (const x of planM) if (x.tipo === 'album') {
    const nn = String(x.pista).padStart(2, '0'); x.pref = variosDiscos.has(x.lote) ? `${x.disco}-${nn}` : nn;
    x.dest = path.join(MUSIC, x.art, x.alb, `${x.pref} - ${x.titulo}${x.c.f.ext}`); }
  // Ver lo que ya hay en cada carpeta de album (misma posicion de pista = posible duplicado de otra descarga)
  const yaHay = new Map();
  async function enCarpeta(d) { if (!yaHay.has(d)) yaHay.set(d, await archivosDe(d)); return yaHay.get(d) }
  const portadaPara = new Map();  // carpeta de album destino -> {f, ...}
  const apartadas = new Set();      // canciones de la biblioteca que se van a cambiar por una mejor
  const porWeb = [], porDentro = []; // portadas para buscar en internet
  for (const x of planM) {
    const { f, t } = x.c;
    if (x.tipo === 'album' || x.tipo === 'sencillo') {
      const d = path.dirname(x.dest), hay = await enCarpeta(d);
      const pref = x.tipo === 'album' ? x.pref + ' - ' : null;
      const misma = hay.find(n => AUD.has(lc(path.extname(n))) && !apartadas.has(lc(path.join(d, n))) &&
        (pref ? n.startsWith(pref) : mismaVersion(path.basename(n, path.extname(n)), x.titulo)));
      if (misma) {
        const otra = path.join(d, misma);
        if (await identicos(f.ruta, otra)) { agrega('duplicado', f, aDuplicados(f.ruta), 'idéntico bit a bit a ' + corto(otra), 'Duplicados'); continue }
        const tOtra = (await etiquetas(otra)).title || misma.replace(/^\d{1,2}(-\d{1,2})? - /, '').replace(/\.[^.]+$/, '');
        if (!mismaVersion(t.title || x.titulo, tOtra)) { revisar.push(`En ${corto(d)} ya está «${misma}» y parece otra versión (no se tocó): ${corto(f.ruta)}`); continue }
        const [qn, qv] = await Promise.all([calidad(f.ruta), calidad(otra)]);
        if (qn.seg && qv.seg && Math.abs(qn.seg - qv.seg) > 10) { revisar.push(`En ${corto(d)} ya está «${misma}» pero dura distinto (¿otra versión?; no se tocó): ${corto(f.ruta)}`); continue }
        if (mejor(qn, qv) <= 0) { agrega('duplicado', f, aDuplicados(f.ruta), `ya tiene «${misma}» con igual o mejor calidad (${txtCalidad(qv)}; esta es ${txtCalidad(qn)})`, 'Duplicados'); continue }
        // La nueva es mejor: la de la biblioteca se aparta a _Duplicados y la nueva entra en su lugar
        const so = await fsp.stat(otra);
        if (!agrega('reemplazo', { ruta: otra, tam: so.size, mt: so.mtimeMs }, aDuplicados(otra), `se cambia por una mejor: ${txtCalidad(qn)} en vez de ${txtCalidad(qv)}`, x.lote)) continue;
        apartadas.add(lc(otra));
        if (mismo(otra, x.dest)) { if (!agrega(x.tipo, f, x.dest, x.nota, x.lote)) continue }
        else if (!(await destinoLibre(x.tipo, f, x.dest, x.nota, x.lote))) continue; }
      else if (!(await destinoLibre(x.tipo, f, x.dest, x.nota, x.lote))) continue; }
    else if (!(await destinoLibre(x.tipo, f, x.dest, x.nota, x.lote))) continue;
    if (x.c.cambios && Object.keys(x.c.cambios).length && f.ext === '.flac')
      items.push({ i: items.length, tipo: 'etiquetas', grupo: ETIQ.etiquetas, de: null, a: x.dest, deC: 'Etiquetas' + (x.c.fuente ? ' según ' + x.c.fuente : ''), aC: corto(x.dest),
        tam: 0, mt: 0, nota: '', lote: x.lote, cambios: x.c.cambios });
    if (x.tipo === 'sencillo' && !t.foto) {
      if (f.ext === '.flac') porDentro.push({ archivo: x.dest, artista: principal(t.artist) || x.art, titulo: t.title, lote: x.lote });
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
    if (pref && pref.tam > 10 * 1024) { imgUsadas.add(lc(pref.ruta)); await destinoLibre('portada', pref, path.join(d, 'cover' + (pref.ext === '.png' ? '.png' : '.jpg')), pref.nombre === 'cover.jpg' ? '' : `era «${pref.nombre}»`, p.lote); continue }
    if (p.t.foto && p.t.foto.len > 10 * 1024 && p.t.foto.len < 20 * 1048576) {
      const dest = path.join(d, p.t.foto.mime === 'image/png' ? 'cover.png' : 'cover.jpg');
      agrega('portada', p.cancion, dest, 'sacada de la imagen que trae la canción', p.lote, { extraer: p.t.foto, tam: p.cancion.tam, mt: p.cancion.mt }); continue }
    porWeb.push({ carpeta: d, artista: p.t.albumartist && !VARIOS.test(p.t.albumartist) ? p.t.albumartist : principal(p.t.artist), album: p.t.album, lote: p.lote }); }

  // ---- PORTADAS QUE FALTAN EN LA BIBLIOTECA (albumes sin cover.jpg, sencillos FLAC sin imagen adentro) ----
  const yaWeb = new Set(porWeb.map(x => lc(x.carpeta))), yaDentro = new Set(porDentro.map(x => lc(x.archivo)));
  let noFlac = 0;
  for (const art of await subcarpetas(MUSIC)) { if (/^_/.test(art)) continue;
    for (const alb of await subcarpetas(path.join(MUSIC, art))) {
      const d = path.join(MUSIC, art, alb), ns = await archivosDe(d);
      noFlac += ns.filter(n => AUD.has(lc(path.extname(n))) && !['.flac', '.wav'].includes(lc(path.extname(n)))).length;
      // Etiquetas de la biblioteca: arreglos seguros sin internet (ver arreglosLocales)
      for (const n of ns) if (lc(path.extname(n)) === '.flac' && !apartadas.has(lc(path.join(d, n))) && !items.some(x => x.tipo === 'etiquetas' && mismo(x.a, path.join(d, n)))) {
        const t = await etiquetas(path.join(d, n)), cam = arreglosLocales(t, art, /^sencillos$/i.test(alb));
        if (Object.keys(cam).length) items.push({ i: items.length, tipo: 'etiquetas', grupo: ETIQ.etiquetas, de: null, a: path.join(d, n), deC: 'Etiquetas', aC: corto(path.join(d, n)),
          tam: 0, mt: 0, nota: '', lote: `Music\\${art}\\${alb}`, bib: true, cambios: cam }); }
      if (/^sencillos$/i.test(alb)) {
        for (const n of ns) if (lc(path.extname(n)) === '.flac' && !yaDentro.has(lc(path.join(d, n)))) {
          const t = await etiquetas(path.join(d, n)); if (t.foto) continue;
          porDentro.push({ archivo: path.join(d, n), artista: principal(t.artist) || art, titulo: t.title || path.basename(n, '.flac'), lote: `Music\\${art}\\${alb}`, bib: true }) }
        continue; }
      if (!ns.some(n => AUD.has(lc(path.extname(n)))) || ns.some(n => /^(cover|folder|front)\.(jpe?g|png)$/i.test(n)) || yaWeb.has(lc(d))) continue;
      porWeb.push({ carpeta: d, artista: art, album: alb.replace(/\s*\((19|20)\d{2}\)\s*$/, ''), lote: `Music\\${art}\\${alb}`, bib: true }) } }
  if (noFlac) revisar.push(`En la biblioteca hay ${noFlac} canción${noFlac == 1 ? '' : 'es'} que no ${noFlac == 1 ? 'es' : 'son'} FLAC ni WAV (no se tocan; búsquelas en FLAC si las quiere cambiar).`);
  // Buscar en iTunes y Deezer (4 a la vez); lo nuevo primero
  const tareas = porWeb.map(x => ({ x, web: true })).concat(porDentro.map(x => ({ x, web: false }))).sort((a, b) => (a.x.bib ? 1 : 0) - (b.x.bib ? 1 : 0));
  if (tareas.length > MAX_BUSQ) revisar.push(`Faltan ${tareas.length} portadas; ahora se buscaron ${MAX_BUSQ}. Después de ponerlas, revise de nuevo para seguir.`);
  const hechas = tareas.slice(0, MAX_BUSQ);
  for (let k = 0; k < hechas.length; k += 4) await Promise.all(hechas.slice(k, k + 4).map(async ({ x, web }) => {
    x.opciones = await buscarPortadas(x.artista, web ? x.album : '', web ? '' : x.titulo).catch(() => []) }));
  for (const { x, web } of hechas) {
    const a = web ? path.join(x.carpeta, 'cover.jpg') : x.archivo;
    if (!x.opciones.length) { revisar.push(`No encontré portada en iTunes ni Deezer para ${corto(web ? x.carpeta : x.archivo)}`); continue }
    if (web && usados.has(lc(path.resolve(a)))) continue;
    if (web) usados.add(lc(path.resolve(a)));
    items.push({ i: items.length, tipo: web ? 'portada-web' : 'portada-dentro', grupo: ETIQ[web ? 'portada-web' : 'portada-dentro'], de: null, a, deC: 'iTunes / Deezer',
      aC: corto(a) + (web ? '' : ' (adentro; el audio no se toca)'), tam: 0, mt: 0, nota: '', lote: x.lote, bib: !!x.bib, opciones: x.opciones }); }

  // ---- RESTOS: lo que queda en una carpeta de album cuando sus canciones se van (.txt, .nfo, .cue, .log, imagenes...).
  // Nunca audio ni video. Van a _Duplicados (no se borran), en el mismo grupo que el album, y solo se mueven si al final
  // la carpeta ya no tiene ninguna cancion ni video (se revisa otra vez al mover).
  { const yaEnPlan = new Set(items.filter(x => x.de).map(x => lc(x.de))), loteDe = new Map();
    for (const tipos of [['album', 'sencillo', 'nuevo', 'pelicula', 'serie'], ['duplicado']]) // el grupo del album, si hay; si no, el de duplicados
      for (const x of items) if (x.de && tipos.includes(x.tipo)) { const d = path.dirname(x.de); if (!esFija(d) && !loteDe.has(lc(d))) loteDe.set(lc(d), { d, lote: x.lote }) }
    for (const { d, lote } of loteDe.values()) {
      if (soloMusica(d)) continue;                                                                // en Descargas solo se mueven canciones
      if (notaQbt(d)) continue;                                                                   // qBittorrent la sigue compartiendo
      if (recientes.some(f => dentro(f.ruta, d))) continue;                                       // todavia baja algo ahi
      const todos = archivos.filter(f => dentro(f.ruta, d));
      if (todos.some(f => (AUD.has(f.ext) || VID.has(f.ext)) && !yaEnPlan.has(lc(f.ruta)))) continue; // quedaria musica o video: no se toca nada
      for (const f of todos) if (!AUD.has(f.ext) && !VID.has(f.ext) && !yaEnPlan.has(lc(f.ruta)))
        agrega('resto', f, aDuplicados(f.ruta), 'no es canción', lote, { carpeta: d }); } }
  if (items.length > MAX_PLAN) { revisar.unshift(`Hay ${items.length} cosas para mover; por seguridad solo se muestran las primeras ${MAX_PLAN}. Ordene estas y revise de nuevo.`); items.length = MAX_PLAN }
  const lotes = [...new Set(items.map(x => x.lote))].length;
  return { id: crypto.randomBytes(8).toString('hex'), creado: Date.now(), seg: Math.round((Date.now() - t0) / 100) / 10,
    origenes: origenes.map(corto), revisados: archivos.length, libreC: await libre(MUSIC.slice(0, 3)), libreD: await libre(PELIS_D.slice(0, 3)),
    items, revisar, lotes, retenidas }; }

/* ---------- mover lo aprobado ---------- */
let plan = null, armando = null, trabajando = false;
async function quedaMusica(d) { const fs_ = []; await recorrer(d, fs_, []); return fs_.some(f => AUD.has(f.ext) || VID.has(f.ext)) }
async function moverUno(it) {
  if (it.de && soloMusica(it.de) && (!EN_DESCARGAS.has(it.tipo) || (it.tipo === 'portada' && !it.extraer))) throw new Error('en Descargas solo se mueven canciones, películas y series');
  if (it.tipo === 'resto' && (!it.carpeta || !dentro(it.de, it.carpeta) || await quedaMusica(it.carpeta))) throw new Error('en esa carpeta todavía quedan canciones o videos: el resto no se movió');
  if (it.tipo === 'reemplazo') { if (!dentro(it.de, MUSIC) || !dentro(it.a, DUPS)) throw new Error('ruta fuera de lugar') }
  else if (mismo(path.dirname(it.de), NUEVOS) && dentro(it.a, MUSIC) && !dentro(it.a, NUEVOS)) { /* de Music\_Nuevos a la carpeta del artista */ }
  else if (!ORIGENES.some(o => dentro(it.de, o)) || FUERA.some(f => dentro(it.de, f))) throw new Error('el origen está fuera de Descargas/Soulseek');
  if (!DESTINOS.some(d => dentro(it.a, d))) throw new Error('el destino está fuera de las bibliotecas');
  const st = await fsp.lstat(it.de).catch(() => null);
  if (!st || !st.isFile()) throw new Error('ya no está donde estaba');
  if (st.size !== it.tam || Math.abs(st.mtimeMs - it.mt) > 2) throw new Error('cambió desde que se revisó');
  if (it.papelera) { if (!A_PAPELERA.has(it.tipo)) throw new Error('no se manda a la Papelera'); await aPapelera(it.de); return 'papelera'; }
  if (await existe(it.a)) throw new Error('el destino ya existe (no se sobrescribe)');
  await fsp.mkdir(path.dirname(it.a), { recursive: true });
  if (it.extraer) { // portada que viene adentro de la cancion: se copia, la cancion no se toca
    const fd = await fsp.open(it.de, 'r'); let b; try { b = await leer(fd, it.extraer.pos, it.extraer.len) } finally { await fd.close() }
    if (b.length !== it.extraer.len) throw new Error('no se pudo leer la portada');
    await fsp.writeFile(it.a, b, { flag: 'wx' }); return 'creado'; }
  await fsp.rename(it.de, it.a); return 'movido'; }
async function borrarVacias(dirs, limites, quedan) {
  for (const d of [...new Set(dirs)].sort((a, b) => b.length - a.length)) {
    let x = d;
    while (x && limites.some(l => dentro(x, l)) && !limites.some(l => mismo(x, l)) && !esFija(x)) {
      try { await fsp.rmdir(x) } catch (e) { // rmdir solo borra carpetas vacias
        if (e.code === 'ENOTEMPTY' || e.code === 'EEXIST' || e.code === 'EPERM') { const n = await fsp.readdir(x).catch(() => []); if (n.length) quedan.push(`${corto(x)}: ${n.slice(0, 4).join(', ')}${n.length > 4 ? '…' : ''}`) }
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
  const orden = x => x.extraer ? 0 : x.tipo === 'reemplazo' ? 1 : x.tipo === 'etiquetas' ? 3 : x.tipo === 'portada-web' ? 4 : x.tipo === 'portada-dentro' ? 5 : x.tipo === 'resto' ? 6 : 2;
  const lista = plan.items.filter(x => set.has(x.i)).sort((a, b) => orden(a) - orden(b) || a.i - b.i);
  plan = null; // un plan se usa una sola vez
  const esc = escogidas && typeof escogidas === 'object' ? escogidas : {};
  const reg = { fecha: new Date().toISOString(), origenes: [...ORIGENES], movidos: [], creados: [], incrustadas: [], papelera: [], errores: [], quedan: [] };
  const fallaron = new Set(); // si no se pudo mover una cancion, no se le cambia nada adentro
  for (const it of lista) {
    try {
      if (it.tipo === 'etiquetas') {
        if (fallaron.has(lc(it.a))) throw new Error('no se movió, así que no se le cambiaron las etiquetas');
        if (!dentro(it.a, MUSIC) || lc(path.extname(it.a)) !== '.flac' || !(await existe(it.a))) throw new Error('la canción no está en su lugar');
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
          if (lc(path.extname(it.a)) !== '.flac' || !(await existe(it.a))) throw new Error('el sencillo no está en su lugar');
          const r = await portadaAdentro(it.a, img); reg.incrustadas.push({ tipo: 'portada', archivo: it.a, respaldo: r.respaldo, sha: r.sha }) }
        continue; }
      const r = await moverUno(it); if (r === 'papelera') { reg.papelera.push({ tipo: it.tipo, de: it.de }); continue }
      (r === 'creado' ? reg.creados : reg.movidos).push({ tipo: it.tipo, de: it.de, a: it.a }) }
    catch (e) { if (it.de) fallaron.add(lc(it.a)); reg.errores.push({ de: it.de || it.a, a: it.a, error: e.message }) } }

  await borrarVacias([...reg.movidos, ...reg.papelera].map(m => path.dirname(m.de)).filter(d => !dentro(d, MUSIC) && !soloMusica(d)), ORIGENES, reg.quedan);
  await fsp.mkdir(REGISTROS, { recursive: true });
  reg.archivo = `registro-${fecha()}.json`;
  await fsp.writeFile(path.join(REGISTROS, reg.archivo), JSON.stringify(reg, null, 1), 'utf8');
  log(`Ordenar: ${reg.movidos.length} movidos, ${reg.papelera.length} a la Papelera, ${reg.creados.length} portadas creadas, ${reg.incrustadas.length} portadas adentro, ${reg.errores.length} errores (${reg.archivo})`);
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
  // Primero se devuelve el original de los archivos a los que se les cambio algo adentro (la copia que se guardo)
  for (const m of [...(reg.incrustadas || [])].reverse()) {
    try {
      if (!dentro(m.archivo, MUSIC) || !dentro(m.respaldo, RESPALDO)) throw new Error('ruta fuera de lugar');
      if (!(await existe(m.respaldo))) throw new Error('no encontré la copia del original');
      if (!(await existe(m.archivo))) throw new Error('ya no está en ' + corto(m.archivo));
      await restaurarFlac(m.archivo, m.respaldo, m.sha); r.devueltos++;
    } catch (e) { r.errores.push({ de: corto(m.archivo), error: e.message }) } }
  for (const m of [...reg.movidos].reverse()) {
    try {
      if (!([...ORIGENES, ...(reg.origenes || [])].some(o => dentro(m.de, o)) || mismo(path.dirname(m.de), NUEVOS) || (m.tipo === 'reemplazo' && dentro(m.de, MUSIC))) || !DESTINOS.some(d => dentro(m.a, d))) throw new Error('ruta fuera de lugar');
      if (!(await existe(m.a))) throw new Error('ya no está en ' + corto(m.a));
      if (await existe(m.de)) throw new Error('ya hay algo en ' + corto(m.de));
      await fsp.mkdir(path.dirname(m.de), { recursive: true }); await fsp.rename(m.a, m.de); r.devueltos++;
    } catch (e) { r.errores.push({ de: corto(m.a), error: e.message }) } }
  await borrarVacias(reg.movidos.map(m => path.dirname(m.a)), DESTINOS, []); // solo carpetas que quedaron vacias
  reg.deshecho = new Date().toISOString(); reg.deshacer = r;
  await fsp.writeFile(path.join(REGISTROS, reg.archivo), JSON.stringify(reg, null, 1), 'utf8');
  log(`Ordenar: se deshizo ${reg.archivo} (${r.devueltos} devueltos, ${r.errores.length} errores)`);
  return { code: 200, obj: Object.assign(r, { creados: reg.creados.map(c => corto(c.a)) }) }; }

/* ---------- rutas ---------- */
function enviarJson(res, code, obj) { if (res.headersSent || res.destroyed) return; const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': b.length }); res.end(b) }
function cuerpo(req) { return new Promise(ok => { const ch = []; let n = 0; req.on('data', c => { n += c.length; if (n > 256 * 1024) req.destroy(); else ch.push(c) });
  req.on('end', () => { try { ok(JSON.parse(Buffer.concat(ch).toString('utf8'))) } catch { ok(null) } }); req.on('error', () => ok(null)) }) }
async function atender(req, res, u) {
  const p = u.pathname, m = req.method;
  try {
    if (p === '/api/ordenar/plan' && m === 'GET') {
      if (trabajando) return enviarJson(res, 409, { error: 'Se está moviendo algo; espere un momento.' });
      if (!armando) armando = armarPlan().then(x => { plan = x; return x }).finally(() => { armando = null });
      const x = await armando;
      return enviarJson(res, 200, Object.assign({}, x, { items: x.items.map(({ de, a, extraer, ...r }) => r) })); }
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
    if (p === '/api/ordenar/ultimo' && m === 'GET') { const r = await ultimo(); return enviarJson(res, 200, r ? resumen(r) : null) }
    if (p === '/api/ordenar/deshacer' && m === 'POST') {
      const b = await cuerpo(req) || {};
      if (trabajando || armando) return enviarJson(res, 409, { error: 'Ya hay algo en curso; espere un momento.' });
      trabajando = true; try { const r = await deshacer(String(b.archivo || '')); return enviarJson(res, r.code, r.obj) } finally { trabajando = false } }
    return enviarJson(res, 404, { error: 'no existe' });
  } catch (e) { log('Ordenar, error: ' + (e && e.stack || e)); return enviarJson(res, 500, { error: 'error interno: ' + (e && e.message) }) } }

module.exports = function (opciones) { if (opciones && opciones.log) log = opciones.log; if (opciones && opciones.carpetas) carpetasRedes = opciones.carpetas;
  return { atender, etiquetas, jsonWeb, aPapelera, usarVerificar: (f, ahora) => { verificarUna = f; verificarAhora = ahora }, registros: REGISTROS, soulseek: SOULSEEK, origenesAhora: async () => { const extra = await actualizarOrigenes(); return { extra, fuera: [...FUERA] } } }; };
