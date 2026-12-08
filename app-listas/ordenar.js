// TicoVibes Listas - ORDENAR DESCARGAS (lo mismo que la skill "ordenar-descargas-ticovibes", pero desde la pagina).
// 1) GET  /api/ordenar/plan      -> SOLO MIRA: arma la lista de que va a donde. No mueve nada.
// 2) POST /api/ordenar/aplicar   -> mueve SOLO lo que usted aprobo en la pagina, de ese mismo plan.
// 3) POST /api/ordenar/deshacer  -> devuelve a su lugar lo que movio la ultima vez.
// Reglas (las mismas de la skill y del HANDOFF):
// - Revisa Descargas (menos Movies y Series) y Soulseek Downloads (NUNCA "incomplete"). Las carpetas de
//   qBittorrent, aMule y AirDC++ estan dentro de Descargas; sus incompletas no se tocan.
// - Peliculas: Descargas\Movies\Titulo (Ano).mkv, sueltas. Series: Descargas\Series\Serie (Ano)\Season 01\Serie S01E01.mkv.
// - Musica: Music\Artista\Album (Ano)\NN - Titulo.flac + cover.jpg; sencillos en Music\Artista\Sencillos\Titulo.flac.
//   Si no trae etiquetas suficientes, va a Music\_Nuevos tal como viene, para revisarla despues.
// - Todo queda en C: (D: esta casi lleno). Nunca sobrescribe. Nunca borra archivos: solo carpetas que quedaron VACIAS.
// - Duplicados: solo si son identicos bit a bit (SHA256), y se MUEVEN a _Duplicados (no se borran).
'use strict';
const fs = require('fs'), fsp = fs.promises, path = require('path'), os = require('os'), crypto = require('crypto'), http = require('http');

const E = process.env;
const HOME = E.USERPROFILE || os.homedir();
const DESCARGAS = E.TV_DESCARGAS || path.join(HOME, 'Downloads');
const SOULSEEK = E.TV_SOULSEEK || path.join(HOME, 'Documents', 'Soulseek Downloads');
const PELIS = E.TV_PELIS || path.join(DESCARGAS, 'Movies');
const SERIES = E.TV_SERIES || path.join(DESCARGAS, 'Series');
const PELIS_D = E.TV_PELIS_D || 'D:\\Movies';
const SERIES_D = E.TV_SERIES_D || 'D:\\Series';
const MUSIC = E.TV_MUSIC || 'C:\\TicoVibes\\recursos\\Music';
const NUEVOS = path.join(MUSIC, '_Nuevos');
const DUPS = E.TV_DUPLICADOS || 'C:\\TicoVibes\\recursos\\_Duplicados';
const ROOT = E.TV_ROOT || 'C:\\TicoVibes\\recursos\\soulseek-movil';
const REGISTROS = path.join(ROOT, 'ordenar');
const QBT = new URL(E.TV_QBT || 'http://127.0.0.1:8095/api/v2');

const ORIGENES = [DESCARGAS, SOULSEEK];
// Nunca se entra a estas carpetas
const FUERA = [PELIS, SERIES, path.join(SOULSEEK, 'incomplete'), path.join(DESCARGAS, 'qBittorrent', 'incompleto'), MUSIC, DUPS];
// Nunca se borran (aunque queden vacias)
const FIJAS = [DESCARGAS, SOULSEEK, path.join(SOULSEEK, 'complete'), path.join(SOULSEEK, 'incomplete'), PELIS, SERIES,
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
const lc = s => String(s).toLowerCase();
const mismo = (a, b) => lc(path.resolve(a)) === lc(path.resolve(b));
const dentro = (hijo, padre) => { const h = lc(path.resolve(hijo)), p = lc(path.resolve(padre)); return h === p || h.startsWith(p.endsWith(path.sep) ? p : p + path.sep) };
const esFija = d => FIJAS.some(f => mismo(f, d));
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
  const m = { TITLE: 'title', ARTIST: 'artist', ALBUMARTIST: 'albumartist', 'ALBUM ARTIST': 'albumartist', ALBUM: 'album', TRACKNUMBER: 'track', TRACK: 'track',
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
async function etiquetasId3(fd) {
  const t = {}; const h = await leer(fd, 0, 10);
  if (h.length < 10 || h.toString('latin1', 0, 3) !== 'ID3') return t;
  const ver = h[3], flags = h[4], tam = syncsafe(h.subarray(6, 10));
  if (tam > 16 * 1048576) return t;
  let b = await leer(fd, 10, tam); let o = 0;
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
        if ((ptipo === 3 || ptipo === 0) && p < d.length && !(flags & 0x40)) t.foto = { pos: 10 + o + cab + p, len: d.length - p, mime: /png/i.test(mime) ? 'image/png' : 'image/jpeg' }; } }
    o += cab + n; }
  return t; }
async function etiquetas(ruta) {
  const ext = lc(path.extname(ruta)); if (ext !== '.flac' && ext !== '.mp3') return {};
  let fd; try {
    fd = await fsp.open(ruta, 'r');
    if (ext === '.mp3') return await etiquetasId3(fd);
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

/* ---------- armar el plan (no mueve nada) ---------- */
const ETIQ = { pelicula: 'Películas', serie: 'Series', subtitulo: 'Subtítulos', album: 'Álbumes', sencillo: 'Sencillos', nuevo: 'Música para revisar (a _Nuevos)',
  portada: 'Portadas', duplicado: 'Duplicados idénticos (a _Duplicados)' };
function corto(p) {
  const raices = [[PELIS, 'Descargas\\Movies'], [SERIES, 'Descargas\\Series'], [NUEVOS, 'Music\\_Nuevos'], [MUSIC, 'Music'], [DUPS, '_Duplicados'],
    [path.join(SOULSEEK, 'complete'), 'Soulseek'], [SOULSEEK, 'Soulseek'], [DESCARGAS, 'Descargas']];
  for (const [r, n] of raices) if (dentro(p, r)) { const rel = path.relative(r, p); return rel ? n + '\\' + rel.split(path.sep).join('\\') : n }
  return p; }

async function armarPlan() {
  const t0 = Date.now();
  const items = [], revisar = [], usados = new Set();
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
    items.push(Object.assign({ i: items.length, tipo, grupo: ETIQ[tipo], de: f.ruta, a, deC: corto(f.ruta), aC: corto(a), tam: f.tam, mt: f.mt,
      nota: [nota, notaQbt(f.ruta)].filter(Boolean).join(' · '), lote: lote || corto(a) }, extra || {}));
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
    for (const f of aud) canciones.push({ f, t: await etiquetas(f.ruta), suelto: esFija(dir) }); }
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
    if (!titulo || !art) { aNuevos(f.ext === '.flac' || f.ext === '.mp3' ? 'sin etiquetas de artista o título' : `etiquetas de ${f.ext.slice(1).toUpperCase()} no se leen aquí`); continue }
    if (VARIOS.test(t.albumartist || '') || /^1$/.test(t.compilation || '')) { aNuevos('recopilación (Various Artists): revisar'); continue }
    let carpArt = artistas.get(norm(art)) || nombreSeguro(art);
    const juntar = artistas.has(norm(art)) && artistas.get(norm(art)) !== art ? `se junta con la carpeta «${carpArt}»` : '';
    const sinSingle = album.replace(/\s*[-–(\[]\s*(single|sencillo)\s*[)\]]?\s*$/i, '');
    const variasDelAlbum = (cuenta.get(lc(f.dir) + '|' + norm(album)) || 0) >= 3;
    const esSencillo = !album || /single/i.test(t.releasetype || '') || (norm(sinSingle) === norm(t.title) && !variasDelAlbum) || /[-(\[]\s*(single|sencillo)\s*[)\]]?\s*$/i.test(album);
    if (esSencillo) { planM.push({ c, tipo: 'sencillo', dest: path.join(MUSIC, carpArt, 'Sencillos', titulo + f.ext), nota: juntar, lote: `Music\\${carpArt}\\Sencillos` }); continue }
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
  for (const x of planM) {
    const { f, t } = x.c;
    if (x.tipo === 'album' || x.tipo === 'sencillo') {
      const d = path.dirname(x.dest), hay = await enCarpeta(d);
      const pref = x.tipo === 'album' ? x.pref + ' - ' : null;
      const misma = hay.find(n => AUD.has(lc(path.extname(n))) && !mismo(path.join(d, n), x.dest) &&
        (pref ? n.startsWith(pref) : norm(path.basename(n, path.extname(n))) === norm(x.titulo)));
      if (misma) {
        if (await identicos(f.ruta, path.join(d, misma))) agrega('duplicado', f, aDuplicados(f.ruta), 'idéntico bit a bit a ' + corto(path.join(d, misma)), 'Duplicados idénticos');
        else revisar.push(`En ${corto(d)} ya está «${misma}» (otra versión o formato; no se tocó): ${corto(f.ruta)}`);
        continue; } }
    if (!(await destinoLibre(x.tipo, f, x.dest, x.nota, x.lote))) continue;
    if (x.tipo === 'album') { const d = path.dirname(x.dest); if (!portadaPara.has(d)) portadaPara.set(d, { origen: f.dir, cancion: f, t, lote: x.lote }) } }
  // Portadas: cover.jpg en cada carpeta de album (en Sencillos no, ahi va adentro de cada archivo)
  const imgUsadas = new Set();
  for (const [d, p] of portadaPara) {
    const hay = await enCarpeta(d);
    if (hay.some(n => /^(cover|folder|front)\.(jpe?g|png)$/i.test(n))) continue;
    // Imagen de la misma carpeta del album (nunca de Descargas o Soulseek sueltos, ni la misma imagen para dos albumes)
    const imgs = esFija(p.origen) ? [] : (porDir.get(p.origen) || []).filter(f => IMG.has(f.ext) && !imgUsadas.has(lc(f.ruta)));
    const pref = imgs.find(f => /^(cover|folder|front)\./i.test(f.nombre)) || imgs.sort((a, b) => b.tam - a.tam)[0];
    if (pref && pref.tam > 10 * 1024) { imgUsadas.add(lc(pref.ruta)); await destinoLibre('portada', pref, path.join(d, 'cover' + (pref.ext === '.png' ? '.png' : '.jpg')), pref.nombre === 'cover.jpg' ? '' : `era «${pref.nombre}»`, p.lote); continue }
    if (p.t.foto && p.t.foto.len > 10 * 1024 && p.t.foto.len < 20 * 1048576) {
      const dest = path.join(d, p.t.foto.mime === 'image/png' ? 'cover.png' : 'cover.jpg');
      agrega('portada', p.cancion, dest, 'sacada de la imagen que trae la canción', p.lote, { extraer: p.t.foto, tam: p.cancion.tam, mt: p.cancion.mt }); continue }
    revisar.push(`Álbum sin portada: ${corto(d)} (se puede buscar con buscar-portadas.ps1)`); }

  if (items.length > MAX_PLAN) { revisar.unshift(`Hay ${items.length} cosas para mover; por seguridad solo se muestran las primeras ${MAX_PLAN}. Ordene estas y revise de nuevo.`); items.length = MAX_PLAN }
  const lotes = [...new Set(items.map(x => x.lote))].length;
  return { id: crypto.randomBytes(8).toString('hex'), creado: Date.now(), seg: Math.round((Date.now() - t0) / 100) / 10,
    origenes: origenes.map(corto), revisados: archivos.length, libreC: await libre(MUSIC.slice(0, 3)), libreD: await libre(PELIS_D.slice(0, 3)),
    items, revisar, lotes }; }

/* ---------- mover lo aprobado ---------- */
let plan = null, armando = null, trabajando = false;
async function moverUno(it) {
  if (!ORIGENES.some(o => dentro(it.de, o)) || FUERA.some(f => dentro(it.de, f))) throw new Error('el origen está fuera de Descargas/Soulseek');
  if (!DESTINOS.some(d => dentro(it.a, d))) throw new Error('el destino está fuera de las bibliotecas');
  const st = await fsp.lstat(it.de).catch(() => null);
  if (!st || !st.isFile()) throw new Error('ya no está donde estaba');
  if (st.size !== it.tam || Math.abs(st.mtimeMs - it.mt) > 2) throw new Error('cambió desde que se revisó');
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
async function aplicar(id, elegidos) {
  if (!plan || plan.id !== id) return { code: 409, obj: { error: 'Ese plan ya no es el último. Toque "Revisar descargas" de nuevo.' } };
  if (Date.now() - plan.creado > VIGENCIA) return { code: 409, obj: { error: 'El plan tiene más de 30 minutos. Toque "Revisar descargas" de nuevo.' } };
  const set = new Set((Array.isArray(elegidos) ? elegidos : []).map(Number).filter(n => Number.isInteger(n) && n >= 0 && n < plan.items.length));
  if (!set.size) return { code: 400, obj: { error: 'No escogió nada' } };
  if (set.size > MAX_PLAN) return { code: 400, obj: { error: 'Demasiados a la vez' } };
  const lista = plan.items.filter(x => set.has(x.i)).sort((a, b) => (b.extraer ? 1 : 0) - (a.extraer ? 1 : 0)); // portadas de adentro primero
  plan = null; // un plan se usa una sola vez
  const reg = { fecha: new Date().toISOString(), movidos: [], creados: [], errores: [], quedan: [] };
  for (const it of lista) {
    try { const r = await moverUno(it); (r === 'creado' ? reg.creados : reg.movidos).push({ tipo: it.tipo, de: it.de, a: it.a }) }
    catch (e) { reg.errores.push({ de: it.de, a: it.a, error: e.message }) } }
  await borrarVacias(reg.movidos.map(m => path.dirname(m.de)), ORIGENES, reg.quedan);
  await fsp.mkdir(REGISTROS, { recursive: true });
  reg.archivo = `registro-${fecha()}.json`;
  await fsp.writeFile(path.join(REGISTROS, reg.archivo), JSON.stringify(reg, null, 1), 'utf8');
  log(`Ordenar: ${reg.movidos.length} movidos, ${reg.creados.length} portadas creadas, ${reg.errores.length} errores (${reg.archivo})`);
  return { code: 200, obj: resumen(reg) }; }
const resumen = r => ({ archivo: r.archivo, fecha: r.fecha, deshecho: !!r.deshecho, movidos: r.movidos.map(m => ({ tipo: m.tipo, de: corto(m.de), a: corto(m.a) })),
  creados: r.creados.map(m => corto(m.a)), errores: r.errores.map(m => ({ de: corto(m.de), error: m.error })), quedan: r.quedan });
async function ultimo() {
  const ns = (await fsp.readdir(REGISTROS).catch(() => [])).filter(n => /^registro-\d{8}-\d{6}\.json$/.test(n)).sort();
  if (!ns.length) return null;
  try { return JSON.parse(await fsp.readFile(path.join(REGISTROS, ns[ns.length - 1]), 'utf8')) } catch { return null } }
async function deshacer(archivo) {
  const reg = await ultimo();
  if (!reg || reg.archivo !== archivo) return { code: 409, obj: { error: 'Solo se puede deshacer lo último que se movió.' } };
  if (reg.deshecho) return { code: 409, obj: { error: 'Eso ya se deshizo.' } };
  const r = { devueltos: 0, errores: [], quedan: [] };
  for (const m of [...reg.movidos].reverse()) {
    try {
      if (!ORIGENES.some(o => dentro(m.de, o)) || !DESTINOS.some(d => dentro(m.a, d))) throw new Error('ruta fuera de lugar');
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
      trabajando = true; try { const r = await aplicar(String(b.id || ''), b.items); return enviarJson(res, r.code, r.obj) } finally { trabajando = false } }
    if (p === '/api/ordenar/ultimo' && m === 'GET') { const r = await ultimo(); return enviarJson(res, 200, r ? resumen(r) : null) }
    if (p === '/api/ordenar/deshacer' && m === 'POST') {
      const b = await cuerpo(req) || {};
      if (trabajando || armando) return enviarJson(res, 409, { error: 'Ya hay algo en curso; espere un momento.' });
      trabajando = true; try { const r = await deshacer(String(b.archivo || '')); return enviarJson(res, r.code, r.obj) } finally { trabajando = false } }
    return enviarJson(res, 404, { error: 'no existe' });
  } catch (e) { log('Ordenar, error: ' + (e && e.stack || e)); return enviarJson(res, 500, { error: 'error interno: ' + (e && e.message) }) } }

module.exports = function (opciones) { if (opciones && opciones.log) log = opciones.log; return { atender }; };
