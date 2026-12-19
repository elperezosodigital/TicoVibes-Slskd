// TicoVibes Listas - escuchar lo que ya se bajo y apartar lo que no era (sin paquetes, solo Node).
// - GET  /api/escuchar/buscar?n=<nombre>&size=<bytes>&tipo=archivo|nombre
//        busca el archivo bajado en Soulseek Downloads\complete y en Descargas (aMule, qBittorrent, AirDC++...)
//        y devuelve sus datos: etiquetas, duracion, bits, kHz. No cambia nada.
// - GET  /api/escuchar/audio/<id>     el audio para el reproductor de la pagina (con Range, para adelantar)
// - GET  /api/escuchar/portada/<id>   la portada que viene adentro del archivo, si tiene
// - POST /api/escuchar/noera {ids, motivo, n, size, red, u, cancion}
//        mueve esos archivos a Descargas\_No era esta (nunca borra ni sobrescribe) y los anota en rechazados.json
//        con el motivo (no era la cancion, falso FLAC, mala calidad...), para avisar si vuelven a salir en Buscar.
// - GET  /api/escuchar/rechazados     lo que ya aparto (lo anotado + lo que hay en Descargas\_No era esta). No cambia nada.
// - POST /api/escuchar/rechazados/quitar {n, size}   deja de avisar por ese archivo (no mueve nada).
'use strict';
const fs = require('fs'), fsp = fs.promises, path = require('path'), os = require('os'), crypto = require('crypto');

const E = process.env;
const HOME = E.USERPROFILE || os.homedir();
const DESCARGAS = E.TV_DESCARGAS || path.join(HOME, 'Downloads');
const SOULSEEK = E.TV_SOULSEEK || path.join(HOME, 'Documents', 'Soulseek Downloads');
const NOERA = path.join(DESCARGAS, '_No era esta');
const MUSIC = E.TV_MUSIC || 'C:\\TicoVibes\\recursos\\Music';
const DUPS = E.TV_DUPLICADOS || 'C:\\TicoVibes\\recursos\\_Duplicados';
const ROOT = E.TV_ROOT || 'C:\\TicoVibes\\recursos\\soulseek-movil';
const REGISTROS = path.join(ROOT, 'ordenar');
const RECH = path.join(ROOT, 'rechazados.json');
const MOTIVOS = { cancion: 'No era la canción', falso: 'Falso FLAC', calidad: 'Mala calidad', otro: 'Otro motivo' };
const RAICES = [path.join(SOULSEEK, 'complete'), DESCARGAS];
// Nunca se entra aqui: peliculas, series, lo que todavia baja, y lo que ya se aparto
const FUERA = [path.join(DESCARGAS, 'Movies'), path.join(DESCARGAS, 'Series'), path.join(DESCARGAS, 'qBittorrent', 'incompleto'), path.join(SOULSEEK, 'incomplete'), NOERA];
// Carpetas que nunca se borran aunque queden vacias
const FIJAS = [DESCARGAS, SOULSEEK, path.join(SOULSEEK, 'complete'), path.join(DESCARGAS, 'qBittorrent'), path.join(DESCARGAS, 'aMule'), path.join(DESCARGAS, 'AirDC++')];
const AUD = new Set(['.flac', '.wav', '.mp3', '.m4a', '.aac', '.ogg', '.opus', '.aiff', '.alac']);
const TIPOS = { '.flac': 'audio/flac', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.aiff': 'audio/aiff', '.alac': 'audio/mp4' };
const MAX_ARCHIVOS = 30000, MAX_RES = 60;

let log = () => {}, etiquetas = async () => ({}), origenesAhora = async () => ({ extra: [], fuera: [] });
let quitarSlsk = null; // lo da buscartodas.js (DELETE ?remove=true en slskd)
const RAICES_BASE = [...RAICES], FUERA_BASE = [...FUERA];
// Carpetas de descarga que AirDC++/qBittorrent/aMule tengan fuera de Descargas (las mismas que revisa Ordenar)
async function actualizarRaices() { try { const o = await origenesAhora(); RAICES.length = 0; RAICES.push(...RAICES_BASE, ...o.extra); FUERA.length = 0; FUERA.push(...FUERA_BASE, ...o.fuera.filter(f => !RAICES_BASE.some(r => mismo(r, f)))) } catch {} }
const lc = s => String(s).toLowerCase();
const mismo = (a, b) => lc(path.resolve(a)) === lc(path.resolve(b));
const dentro = (hijo, padre) => { const h = lc(path.resolve(hijo)), p = lc(path.resolve(padre)); return h === p || h.startsWith(p.endsWith(path.sep) ? p : p + path.sep) };
const enDescargas = p => RAICES.some(r => dentro(p, r)) && !FUERA.some(f => dentro(p, f));
// Lo que Ordenar ya paso a la biblioteca (o a _Duplicados) tambien se puede escuchar y apartar
const permitido = p => enDescargas(p) || dentro(p, MUSIC) || dentro(p, DUPS);
const existe = async p => { try { await fsp.lstat(p); return true } catch { return false } };
const sinTilde = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
function corto(p) {
  for (const [r, n] of [[MUSIC, 'Music'], [DUPS, '_Duplicados'], [NOERA, 'Descargas\\_No era esta'], [path.join(SOULSEEK, 'complete'), 'Soulseek'], [DESCARGAS, 'Descargas']])
    if (dentro(p, r)) { const rel = path.relative(r, p); return rel ? n + '\\' + rel.split(path.sep).join('\\') : n }
  return p; }

/* ---------- indice de lo bajado (se rehace cada 20 s como mucho) ---------- */
let indice = null, indiceT = 0, armando = null;
async function recorrer(dir, out, prof) {
  if (out.length >= MAX_ARCHIVOS || prof > 8 || FUERA.some(f => dentro(dir, f))) return;
  let es; try { es = await fsp.readdir(dir, { withFileTypes: true }) } catch { return }
  for (const e of es) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { out.push({ dir: true, p }); await recorrer(p, out, prof + 1) }
    else if (e.isFile() && AUD.has(lc(path.extname(e.name)))) out.push({ dir: false, p }); } }
async function traerIndice() {
  if (indice && Date.now() - indiceT < 20e3) return indice;
  if (!armando) armando = (async () => { await actualizarRaices(); const out = []; for (const r of RAICES) await recorrer(r, out, 0); indice = out; indiceT = Date.now(); return out })().finally(() => { armando = null });
  return armando; }

/* ---------- datos del audio: duracion, bits, kHz (solo lectura) ---------- */
async function leer(fd, pos, n) { const b = Buffer.alloc(n); const { bytesRead } = await fd.read(b, 0, n, pos); return b.subarray(0, bytesRead) }
async function infoAudio(ruta) {
  const ext = lc(path.extname(ruta)), o = {}; let fd;
  try {
    fd = await fsp.open(ruta, 'r');
    if (ext === '.flac') {
      let ini = 0; const h = await leer(fd, 0, 10);
      if (h.toString('latin1', 0, 3) === 'ID3') ini = 10 + ((h[6] << 21) | (h[7] << 14) | (h[8] << 7) | h[9]);
      const b = await leer(fd, ini, 42);
      if (b.toString('latin1', 0, 4) === 'fLaC' && (b[4] & 0x7f) === 0) {
        const s = b.subarray(8); // STREAMINFO
        const sr = (s[10] << 12) | (s[11] << 4) | (s[12] >> 4), bps = (((s[12] & 1) << 4) | (s[13] >> 4)) + 1, ch = ((s[12] >> 1) & 7) + 1;
        const tot = (s[13] & 0x0f) * 2 ** 32 + s.readUInt32BE(14);
        o.khz = sr / 1000; o.bits = bps; o.canales = ch; if (sr && tot) o.dur = Math.round(tot / sr); } }
    else if (ext === '.wav') {
      const b = await leer(fd, 0, 12);
      if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE') {
        let pos = 12, byteRate = 0;
        for (let i = 0; i < 40; i++) {
          const c = await leer(fd, pos, 8); if (c.length < 8) break;
          const id = c.toString('latin1', 0, 4), n = c.readUInt32LE(4);
          if (id === 'fmt ') { const f = await leer(fd, pos + 8, 16); o.canales = f.readUInt16LE(2); o.khz = f.readUInt32LE(4) / 1000; byteRate = f.readUInt32LE(8); o.bits = f.readUInt16LE(14) }
          else if (id === 'data') { if (byteRate) o.dur = Math.round(n / byteRate); break }
          pos += 8 + n + (n & 1); } } }
    else if (ext === '.mp3') {
      // aproximada: tamano / bitrate del primer cuadro
      let ini = 0; const h = await leer(fd, 0, 10);
      if (h.toString('latin1', 0, 3) === 'ID3') ini = 10 + ((h[6] << 21) | (h[7] << 14) | (h[8] << 7) | h[9]);
      const b = await leer(fd, ini, 4096);
      for (let i = 0; i + 4 <= b.length; i++) if (b[i] === 0xff && (b[i + 1] & 0xe0) === 0xe0) {
        const ver = (b[i + 1] >> 3) & 3, capa = (b[i + 1] >> 1) & 3, bi = b[i + 2] >> 4;
        const T1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], T2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
        if (capa === 1 && bi > 0 && bi < 15) { const kb = ver === 3 ? T1[bi] : T2[bi]; o.kbps = kb; const st = await fd.stat(); o.dur = Math.round((st.size - ini) * 8 / (kb * 1000)); o.aprox = true }
        break; } }
  } catch {} finally { if (fd) await fd.close().catch(() => {}) }
  return o; }

/* ---------- ids: la pagina nunca manda rutas, solo estos ids ---------- */
const IDS = new Map(); // id -> { p, t }
function idDe(p) { for (const [k, v] of IDS) if (v.p === p) { v.t = Date.now(); return k } const k = crypto.randomBytes(9).toString('hex'); IDS.set(k, { p, t: Date.now() }); return k }
setInterval(() => { for (const [k, v] of IDS) if (Date.now() - v.t > 6 * 3600e3) IDS.delete(k) }, 600e3).unref();
const rutaDe = id => { const v = IDS.get(String(id || '')); return v && permitido(v.p) ? v.p : null };

async function datos(p) {
  const st = await fsp.stat(p), [t, a] = await Promise.all([etiquetas(p).catch(() => ({})), infoAudio(p)]);
  return { id: idDe(p), nombre: path.basename(p), carpeta: corto(path.dirname(p)), ordenado: !enDescargas(p), size: st.size, fecha: st.mtime.toISOString(), ext: lc(path.extname(p)).slice(1),
    titulo: t.title || '', artista: t.artist || '', albumartista: t.albumartist || '', album: t.album || '', anio: t.year || '', pista: t.track || '', disco: t.disc || '',
    portada: !!(t.foto && t.foto.len > 0), dur: a.dur || 0, aprox: !!a.aprox, bits: a.bits || 0, khz: a.khz || 0, canales: a.canales || 0, kbps: a.kbps || 0 }; }

/* Si Ordenar ya lo movio (y quiza le cambio el nombre), se sigue la pista en sus registros */
let REGS = null, REGS_T = 0;
async function traerRegistros() {
  if (REGS && Date.now() - REGS_T < 20e3) return REGS;
  let ns = []; try { ns = (await fsp.readdir(REGISTROS)).filter(x => /^registro-\d{8}-\d{6}\.json$/.test(x)).sort().reverse().slice(0, 60) } catch {}
  const regs = []; for (const x of ns) { try { const r = JSON.parse(await fsp.readFile(path.join(REGISTROS, x), 'utf8')); if (!r.deshecho) regs.push(r) } catch {} }
  const sig = new Map(); // a donde fue a parar cada ruta (por si se movio dos veces)
  for (const r of [...regs].reverse()) for (const m of r.movidos || []) if (m && m.de && m.a) sig.set(lc(path.resolve(m.de)), m.a);
  REGS = { regs, sig }; REGS_T = Date.now(); return REGS; }
async function enRegistros(nn, nt, tipo, igualNombre) {
  const { regs, sig } = await traerRegistros();
  const final = a => { for (let i = 0; i < 10 && sig.has(lc(path.resolve(a))); i++) a = sig.get(lc(path.resolve(a))); return a };
  const out = new Set();
  for (const r of regs) for (const m of r.movidos || []) {
    if (!m || !m.de || !m.a || !AUD.has(lc(path.extname(m.de)))) continue;
    const ok = igualNombre(m.de) || (tipo !== 'archivo' && path.dirname(m.de).split(/[\\/]/).some(seg => sinTilde(seg) === nn));
    if (ok) { const a = final(m.a); if (permitido(a) && await existe(a)) out.add(a) } }
  return [...out]; }
async function encontrar(n, size, tipo) {
  const nn = sinTilde(n); if (!nn) return [];
  const ix = await traerIndice();
  const base = s => sinTilde(path.basename(s)), tronco = s => base(s).replace(/\.[^.]+$/, '');
  const nt = nn.replace(/\.[^.]+$/, '');
  let hall = [];
  // slskd agrega "_<numeros>" si ya habia un archivo con ese nombre
  const exacto = p => base(p) === nn;
  const igualNombre = p => exacto(p) || (tronco(p).startsWith(nt + '_') && /^_\d{6,}$/.test(tronco(p).slice(nt.length)));
  // primero el nombre exacto (en Descargas y luego en lo que movio Ordenar); despues las copias "_<numeros>" de slskd
  hall = ix.filter(x => !x.dir && exacto(x.p)).map(x => x.p);
  if (!hall.length) hall = await enRegistros(nn, nt, 'archivo', exacto);
  if (!hall.length) hall = ix.filter(x => !x.dir && igualNombre(x.p)).map(x => x.p);
  if (!hall.length && tipo !== 'archivo') {
    const d = ix.find(x => x.dir && base(x.p) === nn);
    if (d) hall = ix.filter(x => !x.dir && dentro(x.p, d.p)).map(x => x.p);
    else hall = ix.filter(x => !x.dir && tronco(x.p) === nt).map(x => x.p); }
  if (!hall.length) hall = await enRegistros(nn, nt, tipo, igualNombre);
  let lista = await Promise.all(hall.slice(0, 400).map(async p => { try { return { p, st: await fsp.stat(p) } } catch { return null } }));
  lista = lista.filter(Boolean);
  if (size > 0 && lista.some(x => x.st.size === size)) lista = lista.filter(x => x.st.size === size);
  if (tipo === 'archivo') lista.sort((a, b) => b.st.mtimeMs - a.st.mtimeMs), lista = lista.slice(0, 1);
  else lista.sort((a, b) => a.p.localeCompare(b.p, 'es', { numeric: true }));
  return lista.slice(0, MAX_RES).map(x => x.p); }
/* Ordenar mando ese archivo a la Papelera (falso FLAC, duplicado, MP3, no era la cancion): ya no esta en Descargas ni en la biblioteca.
   Sin esto la cancion se quedaba para siempre como "a ordenar" en Listas, aunque Ordenar ya no tuviera nada (Hernan, 17 dic). */
async function enPapelera(n, tipo) {
  const nn = sinTilde(n); if (!nn) return false;
  const nt = nn.replace(/\.[^.]+$/, ''), base = s => sinTilde(path.basename(s)), tronco = s => base(s).replace(/\.[^.]+$/, '');
  const igual = p => base(p) === nn || (tronco(p).startsWith(nt + '_') && /^_\d{6,}$/.test(tronco(p).slice(nt.length))) || (tipo !== 'archivo' && tronco(p) === nt);
  const { regs } = await traerRegistros();
  for (const r of regs) for (const m of r.papelera || []) {
    if (!m || !m.de || !AUD.has(lc(path.extname(m.de)))) continue;
    if (igual(m.de) || (tipo !== 'archivo' && path.dirname(m.de).split(/[\\/]/).some(seg => sinTilde(seg) === nn))) return true; }
  return false; }
async function buscar(n, size, tipo) { return Promise.all((await encontrar(n, size, tipo)).map(datos)) }
// Para la lista de Descargas: donde quedo cada descarga terminada (y con que nombre, si Ordenar la renombro)
async function ubicar(items) {
  const out = [];
  for (const it of items.slice(0, 300)) {
    if (!it || typeof it !== 'object') continue;   // un renglon dañado no tumba todo el pedido
    const ps = await encontrar(String(it.n || '').slice(0, 400), +it.size || 0, it.tipo === 'archivo' ? 'archivo' : 'nombre');
    if (!ps.length) { out.push({ k: it.k, lugar: await enPapelera(String(it.n || '').slice(0, 400), it.tipo === 'archivo' ? 'archivo' : 'nombre') ? 'papelera' : 'ninguno' }); continue }
    const p = ps[0], lugar = enDescargas(p) ? 'descargas' : dentro(p, DUPS) ? 'duplicados' : 'biblioteca';
    const dirs = [...new Set(ps.map(x => path.dirname(x)))];
    out.push({ k: it.k, lugar, archivos: ps.length, nombre: ps.map(x => path.basename(x)).join(' · ').slice(0, 300), carpeta: dirs.map(corto).join(' · ').slice(0, 300) }); }
  return out; }

/* ---------- "No era esta": a la Papelera de Windows ----------
   Pedido (13 dic): "no quiero carpetas extras... lo que no sirve a la papelera". Ya no se crea Descargas\_No era esta: el archivo
   va a la Papelera (de ahi se recupera) y queda anotado en rechazados.json para avisar en Buscar. Sin Papelera (pruebas), se aparta como antes. */
let papelera = null;
async function libre(dest) { if (!(await existe(dest))) return dest; const e = path.extname(dest), b = dest.slice(0, -e.length || undefined);
  for (let i = 2; i < 1000; i++) { const x = `${b} (${i})${e}`; if (!(await existe(x))) return x } throw new Error('demasiados con ese nombre') }
async function apartar(ids, info) {
  const r = { movidos: [], errores: [] }; const padres = new Set(), anotar = [], rutas = [];
  Object.defineProperty(r, 'rutas', { value: rutas, enumerable: false }); // rutas completas, solo para el servidor
  for (const id of ids.slice(0, MAX_RES)) {
    const p = rutaDe(id); if (!p) { r.errores.push({ archivo: '?', error: 'ese archivo ya no está en la lista; toque Escuchar de nuevo' }); continue }
    try {
      if (!(await existe(p))) throw new Error('ya no está ahí');
      const tam = (await fsp.stat(p)).size;
      // se conserva la carpeta del album o torrent (si venia en una), para que no se mezclen
      const padre = path.dirname(p), fija = FIJAS.some(f => mismo(f, padre)) || RAICES.some(f => mismo(f, padre));
      if (papelera) {
        await papelera(p);
        IDS.delete(id); padres.add(padre); r.movidos.push({ de: corto(p), a: 'Papelera de Windows' }); anotar.push({ n: path.basename(p), size: tam }); rutas.push({ de: p, a: null });
        log(`No era esta: ${p} -> Papelera`); continue; }
      const dir = fija ? NOERA : path.join(NOERA, path.basename(padre));
      await fsp.mkdir(dir, { recursive: true });
      const dest = await libre(path.join(dir, path.basename(p)));
      try { await fsp.rename(p, dest) }
      catch (e) { if (e.code !== 'EXDEV') throw e; await fsp.copyFile(p, dest, fs.constants.COPYFILE_EXCL); await fsp.unlink(p) }
      IDS.delete(id); padres.add(path.dirname(p)); r.movidos.push({ de: corto(p), a: corto(dest) }); anotar.push({ n: path.basename(p), size: tam }); rutas.push({ de: p, a: dest });
      log(`No era esta: ${p} -> ${dest}`);
    } catch (e) { r.errores.push({ archivo: corto(p), error: e.message }) } }
  await limpiarVacias(padres);
  if (anotar.length) await anotarRechazo(anotar, info || {}).catch(e => log('Rechazados, no se pudo anotar: ' + e.message));
  indice = null; REGS = null; EN_NOERA = null; return r; }

// Solo se quitan carpetas que quedaron completamente vacias (nunca las fijas ni _No era esta)
async function limpiarVacias(padres) {
  for (let d of [...padres].sort((a, b) => b.length - a.length)) {
    while ((permitido(d) || dentro(d, NOERA)) && !FIJAS.some(f => mismo(f, d)) && !RAICES.some(f => mismo(f, d)) && ![MUSIC, path.join(MUSIC, '_Nuevos'), DUPS, NOERA].some(f => mismo(f, d))) {
      try { if ((await fsp.readdir(d)).length) break; await fsp.rmdir(d) } catch { break }
      d = path.dirname(d); } }
  indice = null; EN_NOERA = null; }

/* ---------- Rechazados: para avisar en Buscar si un archivo que ya aparto vuelve a salir ----------
   Se guarda en rechazados.json (nombre, tamano, motivo, red, usuario, cancion). Tambien cuenta lo que ya esta
   en Descargas\_No era esta, aunque se haya apartado antes de que existiera esta lista. Solo avisa: no bloquea nada. */
const clv = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/_\d{6,}(?=\.[^.]+$)/, '').replace(/[^a-z0-9]/g, '');
let RJ = null;
async function leerRech() {
  if (RJ) return RJ;
  try { const j = JSON.parse(await fsp.readFile(RECH, 'utf8')); RJ = { lista: Array.isArray(j.lista) ? j.lista : [], quitados: Array.isArray(j.quitados) ? j.quitados : [] } }
  catch { RJ = { lista: [], quitados: [] } }
  return RJ; }
async function guardarRech() {
  const tmp = RECH + '.tmp'; await fsp.mkdir(path.dirname(RECH), { recursive: true });
  await fsp.writeFile(tmp, JSON.stringify(RJ, null, 1), 'utf8'); await fsp.rename(tmp, RECH); }
const txt = (v, n) => String(v == null ? '' : v).slice(0, n);
async function anotarRechazo(archivos, info) {
  const j = await leerRech(), fecha = new Date().toISOString();
  const motivo = MOTIVOS[info.motivo] ? info.motivo : 'cancion';
  const base = { motivo, fecha, red: txt(info.red, 40), u: txt(info.u, 200), cancion: txt(info.cancion, 300) };
  if (info.auto) Object.assign(base, { auto: true, detalle: txt(info.detalle, 300) });
  const nuevos = archivos.map(a => Object.assign({ n: a.n, size: a.size }, base));
  // el nombre con que se pidio la descarga (torrent, carpeta de AirDC++/aMule) tambien, si es distinto
  const n0 = txt(info.n, 400), s0 = Math.max(0, +info.size || 0);
  if (n0 && !nuevos.some(a => clv(a.n) === clv(n0))) nuevos.push(Object.assign({ n: n0, size: s0, pedido: true }, base));
  for (const a of nuevos) {
    const k = clv(a.n);
    j.lista = j.lista.filter(x => !(clv(x.n) === k && (+x.size || 0) === (+a.size || 0)));
    j.quitados = j.quitados.filter(x => !(clv(x.n) === k && (+x.size || 0) === (+a.size || 0)));
    j.lista.push(a); }
  if (j.lista.length > 20000) j.lista = j.lista.slice(-20000);
  await guardarRech(); log(`Rechazados: ${nuevos.length} anotado(s), motivo ${motivo}`); }
// lo que hay en Descargas\_No era esta (se mira cada 60 s como mucho)
let EN_NOERA = null, EN_NOERA_T = 0;
async function enNoEra() {
  if (EN_NOERA && Date.now() - EN_NOERA_T < 60e3) return EN_NOERA;
  const out = [];
  async function ir(d, prof) { if (prof > 6 || out.length > 20000) return; let es; try { es = await fsp.readdir(d, { withFileTypes: true }) } catch { return }
    for (const e of es) { const p = path.join(d, e.name);
      if (e.isDirectory()) await ir(p, prof + 1);
      else if (e.isFile() && AUD.has(lc(path.extname(e.name)))) { try { const st = await fsp.stat(p);
        // "cancion (2).flac" es el nombre que le puso Apartar para no sobrescribir: el original es "cancion.flac"
        out.push({ n: e.name.replace(/ \(\d{1,3}\)(\.[^.]+)$/, '$1'), size: st.size, fecha: st.mtime.toISOString(), carpeta: true }) } catch {} } } }
  await ir(NOERA, 0); EN_NOERA = out; EN_NOERA_T = Date.now(); return out; }
let deVerificar = () => [];
/* Lo que quedo de antes en Descargas\_No era esta: se anota (para que Buscar siga avisando) y va a la Papelera. Despues se borra la carpeta vacia. */
async function vaciarNoEra() {
  if (!papelera || !(await existe(NOERA))) return 0;
  const j = await leerRech(), vistos = new Set(j.lista.map(x => clv(x.n) + '|' + (+x.size || 0))); let n = 0;
  async function ir(d, prof) { if (prof > 6) return; let es; try { es = await fsp.readdir(d, { withFileTypes: true }) } catch { return }
    for (const e of es) { const p = path.join(d, e.name);
      if (e.isDirectory()) { await ir(p, prof + 1); continue }
      if (!e.isFile()) continue;
      try { const st = await fsp.stat(p), nom = e.name.replace(/ \(\d{1,3}\)(\.[^.]+)$/, '$1');
        if (AUD.has(lc(path.extname(e.name))) && !vistos.has(clv(nom) + '|' + st.size)) await anotarRechazo([{ n: nom, size: st.size }], { motivo: 'cancion', auto: true, detalle: 'Estaba en Descargas\\_No era esta; se mandó a la Papelera' });
        await papelera(p); n++ } catch (e) { log(`No era esta: no se pudo mandar a la Papelera ${p}: ${e.message}`) } } }
  await ir(NOERA, 0);
  // carpetas vacias, de adentro hacia afuera, y al final la misma _No era esta
  async function vacias(d) { let es; try { es = await fsp.readdir(d, { withFileTypes: true }) } catch { return }
    for (const e of es) if (e.isDirectory()) await vacias(path.join(d, e.name));
    try { if (!(await fsp.readdir(d)).length) await fsp.rmdir(d) } catch {} }
  await vacias(NOERA);
  EN_NOERA = null; if (n) log(`No era esta: ${n} archivo(s) de antes a la Papelera`); return n; }
async function rechazados() {
  const j = await leerRech(), q = new Set(j.quitados.map(x => clv(x.n) + '|' + (+x.size || 0)));
  const vistos = new Set(j.lista.map(x => clv(x.n) + '|' + (+x.size || 0)));
  const extra = (await enNoEra()).filter(x => !vistos.has(clv(x.n) + '|' + x.size));
  const vistos2 = new Set([...vistos, ...extra.map(x => clv(x.n) + '|' + x.size)]);
  const auto = (deVerificar() || []).filter(x => !vistos2.has(clv(x.n) + '|' + (+x.size || 0)));
  return [...j.lista, ...extra, ...auto].filter(x => !q.has(clv(x.n) + '|' + (+x.size || 0)))
    .map(x => Object.assign({}, x, { motivoTx: x.motivoTx || (x.detalle ? 'Revisión automática: ' + x.detalle : MOTIVOS[x.motivo] || 'No era esta') })); }
async function quitarRech(n, size) {
  const j = await leerRech(), k = clv(n); size = Math.max(0, +size || 0); if (!k) return { ok: false };
  j.lista = j.lista.filter(x => !(clv(x.n) === k && (+x.size || 0) === size));
  if (!j.quitados.some(x => clv(x.n) === k && (+x.size || 0) === size)) j.quitados.push({ n: txt(n, 400), size, fecha: new Date().toISOString() });
  await guardarRech(); log(`Rechazados: ya no se avisa por ${n} (${size} bytes)`); return { ok: true }; }

/* ---------- rutas ---------- */
function enviarJson(res, code, obj) { if (res.headersSent || res.destroyed) return; const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': b.length }); res.end(b) }
function cuerpo(req) { return new Promise(ok => { const ch = []; let n = 0; req.on('data', c => { n += c.length; if (n > 64 * 1024) { ch.length = 0; req.destroy(); ok(null) } else ch.push(c) });
  req.on('end', () => { try { ok(JSON.parse(Buffer.concat(ch).toString('utf8'))) } catch { ok(null) } }); req.on('error', () => ok(null)) }) }
async function audio(req, res, p) {
  const st = await fsp.stat(p), tipo = TIPOS[lc(path.extname(p))] || 'application/octet-stream';
  let ini = 0, fin = st.size - 1, code = 200; const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    if (m[1]) { ini = +m[1]; if (m[2]) fin = Math.min(+m[2], fin) } else { ini = Math.max(0, st.size - +m[2]) }
    if (ini > fin || ini >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end() }
    code = 206; }
  const h = { 'Content-Type': tipo, 'Accept-Ranges': 'bytes', 'Content-Length': fin - ini + 1, 'Cache-Control': 'no-store' };
  if (code === 206) h['Content-Range'] = `bytes ${ini}-${fin}/${st.size}`;
  res.writeHead(code, h); if (req.method === 'HEAD') return res.end();
  const s = fs.createReadStream(p, { start: ini, end: fin }); s.on('error', () => res.destroy()); res.on('close', () => s.destroy()); s.pipe(res); }
async function atender(req, res, u) {
  const p = u.pathname, m = req.method; let mm;
  try {
    if (p === '/api/escuchar/buscar' && m === 'GET') {
      const n = String(u.searchParams.get('n') || '').slice(0, 400), size = +u.searchParams.get('size') || 0, tipo = u.searchParams.get('tipo') === 'archivo' ? 'archivo' : 'nombre';
      return enviarJson(res, 200, { archivos: await buscar(n, size, tipo) }); }
    if ((mm = p.match(/^\/api\/escuchar\/audio\/([0-9a-f]{18})$/)) && (m === 'GET' || m === 'HEAD')) {
      const r = rutaDe(mm[1]); if (!r || !(await existe(r))) return enviarJson(res, 404, { error: 'ese archivo ya no está' });
      return audio(req, res, r); }
    if ((mm = p.match(/^\/api\/escuchar\/portada\/([0-9a-f]{18})$/)) && m === 'GET') {
      const r = rutaDe(mm[1]); if (!r) return enviarJson(res, 404, { error: 'no existe' });
      const t = await etiquetas(r).catch(() => ({})); if (!t.foto || !(t.foto.len > 0) || t.foto.len > 16 * 1048576) return enviarJson(res, 404, { error: 'sin portada' });
      const fd = await fsp.open(r, 'r'); let b; try { b = await leer(fd, t.foto.pos, t.foto.len) } finally { await fd.close() }
      res.writeHead(200, { 'Content-Type': t.foto.mime || 'image/jpeg', 'Content-Length': b.length, 'Cache-Control': 'no-store' }); return res.end(b); }
    if ((mm = p.match(/^\/api\/escuchar\/archivo\/([0-9a-f]{18})$/)) && m === 'GET') {
      const r = rutaDe(mm[1]); if (!r || !(await existe(r))) return enviarJson(res, 404, { error: 'ese archivo ya no está' });
      return enviarJson(res, 200, { archivos: [await datos(r)] }); }
    if (p === '/api/escuchar/ubicar' && m === 'POST') {
      const b = await cuerpo(req) || {}; return enviarJson(res, 200, await ubicar(Array.isArray(b.items) ? b.items : [])); }
    if (p === '/api/escuchar/noera' && m === 'POST') {
      const b = await cuerpo(req) || {}; const ids = Array.isArray(b.ids) ? b.ids.map(String) : [];
      if (!ids.length) return enviarJson(res, 400, { error: 'no escogió ningún archivo' });
      const r = await apartar(ids, b);
      // Hernán (18 dic): todo lo hace el server aunque se cierre la app. Antes la página quitaba la descarga de Soulseek
      // en un segundo pedido; ahora la quita el server en el mismo toque.
      if (r && r.movidos && r.movidos.length && b.red === 'slsk' && b.u && /^[0-9a-f-]{36}$/i.test(String(b.xid || '')) && quitarSlsk)
        quitarSlsk(String(b.u).slice(0, 100), String(b.xid)).catch(e => log('Apartar: no se pudo quitar la descarga de Soulseek: ' + (e && e.message)));
      return enviarJson(res, 200, r); }
    if (p === '/api/escuchar/rechazados' && m === 'GET') return enviarJson(res, 200, { lista: await rechazados() });
    if (p === '/api/escuchar/rechazados/quitar' && m === 'POST') {
      const b = await cuerpo(req) || {}; if (!b.n) return enviarJson(res, 400, { error: 'falta el nombre' });
      return enviarJson(res, 200, await quitarRech(String(b.n).slice(0, 400), b.size)); }
    return enviarJson(res, 404, { error: 'no existe' });
  } catch (e) { log('Escuchar, error: ' + (e && e.stack || e)); return enviarJson(res, 500, { error: 'error interno: ' + (e && e.message) }) } }

module.exports = function (o) { if (o && o.log) log = o.log; if (o && o.etiquetas) etiquetas = o.etiquetas; if (o && o.origenes) origenesAhora = o.origenes; return { atender, NOERA,
    // para verificar.js (revision automatica)
    raices: async () => { await actualizarRaices(); return [...RAICES] }, idDe, permitido: p => permitido(p), enDescargas: p => enDescargas(p),
    apartarRutas: async (rutas, info) => apartar(rutas.map(idDe), info), quitarRech,
    anotar: anotarRechazo, limpiarVacias: async ds => limpiarVacias(new Set(ds)), usarVerificar: f => { deVerificar = f },
    usarPapelera: f => { papelera = f }, usarQuitarSlsk: f => { quitarSlsk = f }, vaciarNoEra }; };
