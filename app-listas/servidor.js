// TicoVibes Listas - servidor de la pagina para el celular (Node, sin paquetes extra).
// Sirve la pagina, lee la biblioteca y las listas, y pasa a slskd SOLO busquedas, descargas que usted pide desde la pagina
// y (solo para mirar) la lista de archivos de un usuario que usted abre desde un resultado.
// Para aguantar muchas busquedas: atiende muchas peticiones a la vez, pone las busquedas en una COLA
// (pocas a la vez y con pausa entre una y otra, para que Soulseek no las frene) y recuerda resultados por 6 horas.
// No descarga nada solo: las descargas solo salen cuando usted toca "Descargar".
'use strict';
const http = require('http'), fs = require('fs'), fsp = fs.promises, path = require('path');

const E = process.env;
const ROOT = E.TV_ROOT || 'C:\\TicoVibes\\recursos\\soulseek-movil';
const WWW = path.join(ROOT, 'www');
const LISTAS = E.TV_LISTAS || 'C:\\TicoVibes\\recursos\\listas';
const MUSIC = E.TV_MUSIC || 'C:\\TicoVibes\\recursos\\Music';
// Las carpetas de musica son las de las bibliotecas de TicoVibes (pantalla "Bibliotecas", tipo Música), mas Music de siempre.
// Hernán (13 dic): "deberia de leer las carpetas que tiene ticovibes como biblioteca". Solo se leen, nunca se mueve nada ahi.
const BIBLIOTECAS_TV = E.TV_BIBLIOTECAS || 'C:\\TicoVibes\\data\\libraries.json';
const MUSIC_MAS = String(E.TV_MUSIC_MAS || '').split(';').map(s => s.trim()).filter(Boolean);
async function carpetasMusica() {
  let tv = [];
  try { const j = JSON.parse((await fsp.readFile(BIBLIOTECAS_TV, 'utf8')).replace(/^\uFEFF/, ''));
    for (const l of (Array.isArray(j && j.list) ? j.list : [])) if (l && l.type === 'music') for (const p of (Array.isArray(l.paths) ? l.paths : [])) if (typeof p === 'string' && p.trim()) tv.push(p.trim()) }
  catch (e) { const m = `No pude leer las bibliotecas de TicoVibes (${BIBLIOTECAS_TV}): ${e.message}`; if (m !== carpetasMusica.error) log(m); carpetasMusica.error = m; return [MUSIC, ...MUSIC_MAS] }
  carpetasMusica.error = null;
  return [...tv, MUSIC, ...MUSIC_MAS]; }
const SLSKD = new URL(E.TV_SLSKD || 'http://localhost:5030');
const PORT = +(E.TV_PORT || 8765);
const USER = E.TV_SLSKD_USER || '', PASS = E.TV_SLSKD_PASS || '';
delete E.TV_SLSKD_PASS;

const ESPERA = 10000;          // tiempo maximo de cada llamada a slskd
const MAX_ACTIVAS = +(E.TV_ACTIVAS || 3); // busquedas arrancando a la vez
const PAUSA = +(E.TV_PAUSA || 2000);     // milisegundos minimos entre una busqueda y la siguiente (maximo 30 por minuto)
const TURNO = 6000;            // cada busqueda ocupa su turno 6 s (o menos si termina antes); despues sigue sola en slskd
const MAX_COLA = 400;          // busquedas esperando como maximo (la pagina puede mandar 100 o mas de golpe)
const RECORDAR = 6 * 3600e3;   // misma busqueda en menos de 6 horas: se reusan los resultados
const DURA_MAX = 90e3;         // una busqueda se da por terminada a los 90 s aunque slskd no avise

const LOG = path.join(ROOT, 'servidor.log');
function log(m) { const d = new Date(), p = n => String(n).padStart(2, '0');
  const s = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${m}\n`;
  fs.appendFile(LOG, s, () => {}); }
// Otras redes (AirDC++, qBittorrent, aMule): todo vive en p2p.js, bajo /api/p2p/
const p2p = require('./p2p')({ log });
// Ordenar descargas (como la skill ordenar-descargas-ticovibes): todo vive en ordenar.js, bajo /api/ordenar/
// La biblioteca de musica de Ordenar: la de TicoVibes (libraries.json), la misma que lee Listas
const ordenar = require('./ordenar')({ log, carpetas: p2p.carpetas, bibliotecas: () => carpetasMusica(), listas: LISTAS });
// Escuchar lo bajado y apartar lo que no era: escuchar.js, bajo /api/escuchar/
// Portadas de las canciones de las listas (Deezer / iTunes): portadas.js, bajo /api/portada
const portadas = require('./portadas')({ log, jsonWeb: ordenar.jsonWeb });
const escuchar = require('./escuchar')({ log, etiquetas: ordenar.etiquetas, origenes: ordenar.origenesAhora });
// Estadisticas (cuanto de cada lista ya tiene, que red trae mas canciones): estadisticas.js, en /api/estadisticas. Solo mira.
const estadisticas = require('./estadisticas')({ log, biblioteca: () => biblioteca(), listasDir: LISTAS, registros: ordenar.registros, soulseek: ordenar.soulseek, carpetas: p2p.carpetas });
// Identificar la cancion que suena con el microfono del celular (huella + Shazam): identificar.js, bajo /api/identificar
const identificar = require('./identificar')({ log });
// Pestaña Cine (películas y series): cine.js, bajo /api/cine/. Solo busca títulos en iTunes y mira lo que ya hay; los torrents van por /api/p2p
const cine = require('./cine')({ log, jsonWeb: ordenar.jsonWeb });
// Boton "Actualizar la pagina" del engranaje: actualizar.js, bajo /api/actualizar/
const actualizar = require('./actualizar')({ log });
// Revision automatica de lo bajado (falsos FLAC, canciones equivocadas): verificar.js, bajo /api/verificar/
const verificar = require('./verificar')({ log, etiquetas: ordenar.etiquetas, jsonWeb: ordenar.jsonWeb, raices: escuchar.raices, idDe: escuchar.idDe,
  permitido: escuchar.permitido, enDescargas: escuchar.enDescargas, apartarRutas: escuchar.apartarRutas, quitarRech: escuchar.quitarRech, papelera: ordenar.aPapelera,
  anotar: escuchar.anotar, limpiarVacias: escuchar.limpiarVacias, vaciarNoEra: escuchar.vaciarNoEra, listas: LISTAS });
escuchar.usarVerificar(verificar.paraBuscar);
// Lo que se rechaza va a la Papelera de Windows (Hernán, 13 dic: nada de Descargas\_No era esta)
escuchar.usarPapelera(ordenar.aPapelera);
// Ordenar revisa cada cancion con verificar.js antes de pasarla a la biblioteca (lo falso o dudoso no pasa)
ordenar.usarVerificar(verificar.revisarUna, () => verificar.revisar('descargas'));
// Ordenar reconoce por el audio (Shazam) lo que no trae etiquetas ni un nombre que se encuentre (Hernán, 13 dic)
ordenar.usarReconocer(async p => identificar.reconocer(verificar.pcmParaReconocer(p)));

/* ---------- hablar con slskd ---------- */
let token = null, loginEnCurso = null;
function pedir(method, p, body, headers = {}, espera = ESPERA) {
  return new Promise(res => {
    const r = http.request({ host: SLSKD.hostname, port: SLSKD.port || 80, path: p, method,
      headers: Object.assign({ Accept: 'application/json' }, body ? { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length } : {}, headers),
      timeout: espera, agent: false }, resp => {
      const ch = []; resp.on('data', c => ch.push(c));
      resp.on('end', () => res({ code: resp.statusCode, bytes: Buffer.concat(ch) }));
      resp.on('error', () => res({ code: 502, bytes: Buffer.from('{"error":"slskd corto la respuesta"}') })); });
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', e => res({ code: 502, bytes: Buffer.from(e.message === 'timeout' ? '{"error":"slskd tardo demasiado"}' : '{"error":"slskd no responde"}') }));
    if (body) r.write(body); r.end(); }); }
async function login() {
  if (!loginEnCurso) loginEnCurso = (async () => {
    const r = await pedir('POST', '/api/v0/session', Buffer.from(JSON.stringify({ username: USER, password: PASS })));
    try { token = r.code < 300 ? JSON.parse(r.bytes.toString('utf8')).token : null } catch { token = null }
    if (!token) log(`No se pudo iniciar sesion en slskd (codigo ${r.code})`);
  })().finally(() => { loginEnCurso = null });
  await loginEnCurso; }
async function slskd(method, p, body, espera) {
  for (let i = 0; i < 2; i++) {
    if (!token) await login();
    if (!token) return { code: 502, bytes: Buffer.from('{"error":"no se pudo entrar a slskd"}') };
    const r = await pedir(method, p, body, { Authorization: 'Bearer ' + token }, espera);
    if (r.code === 401 && i === 0) { token = null; continue }
    return r; }
  return { code: 401, bytes: Buffer.from('{"error":"slskd rechazo el usuario"}') }; }
const json = b => { try { return JSON.parse(b.toString('utf8')) } catch { return null } };
const espera = ms => new Promise(r => setTimeout(r, ms));

/* ---------- cola de busquedas ---------- */
const enCola = new Map();      // id -> {id, texto, estado, t}  (todavia no esta en slskd)
const cola = [];               // ids en orden
const alias = new Map();       // id que pidio la pagina -> id real (misma busqueda reciente)
const porTexto = new Map();    // texto normalizado -> {id, t}
const terminadas = new Set();  // ids reales ya terminados en slskd
const cache = new Map();       // id real -> bytes de las respuestas (solo terminadas)
let activas = 0, ultimo = 0;
const clave = t => String(t || '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
const esGuid = s => /^[0-9a-fA-F-]{36}$/.test(s || '');

function nuevaBusqueda(id, texto, prio) {
  const k = clave(texto), ahora = Date.now();
  for (const [kk, v] of porTexto) if (ahora - v.t > RECORDAR) porTexto.delete(kk);
  const prev = porTexto.get(k);
  if (prev && prev.id !== id && (enCola.has(prev.id) || prev.estado !== 'error')) {
    alias.set(id, prev.id);
    if (prio) { const i = cola.indexOf(prev.id); if (i > 0) { cola.splice(i, 1); cola.unshift(prev.id) } }
    return { code: 200, obj: { id, searchText: texto, state: enCola.has(prev.id) ? 'Queued' : 'InProgress', reusada: true } }; }
  if (cola.length >= MAX_COLA) return { code: 429, obj: { error: 'hay demasiadas busquedas esperando' } };
  enCola.set(id, { id, texto, estado: 'Queued', t: ahora });
  porTexto.set(k, { id, t: ahora });
  if (prio) cola.unshift(id); else cola.push(id);
  bombear();
  return { code: 200, obj: { id, searchText: texto, state: 'Queued', responseCount: 0, enCola: cola.length } }; }

function bombear() {
  while (activas < MAX_ACTIVAS && cola.length && Date.now() - ultimo >= PAUSA) {
    const id = cola.shift(), b = enCola.get(id); if (!b) continue;
    activas++; ultimo = Date.now(); correr(b).finally(() => { activas--; bombear() }); } }
setInterval(bombear, 500);

async function correr(b) {
  b.estado = 'Starting';
  const r = await slskd('POST', '/api/v0/searches', Buffer.from(JSON.stringify({ id: b.id, searchText: b.texto })));
  if (r.code >= 300) {
    log(`Busqueda no aceptada por slskd (${r.code}): ${b.texto}`);
    b.estado = 'Completed, Errored'; const k = clave(b.texto); const v = porTexto.get(k); if (v && v.id === b.id) v.estado = 'error';
    setTimeout(() => enCola.delete(b.id), 10 * 60e3); return; }
  enCola.delete(b.id);
  // El turno se suelta a los 6 s (o antes si termina) para que la fila avance; la busqueda sigue juntando respuestas en slskd.
  const vigilar = seguirEnSlskd(b.id);
  await Promise.race([vigilar, espera(TURNO)]); }

async function seguirEnSlskd(id) {
  const t0 = Date.now();
  while (Date.now() - t0 < DURA_MAX) {
    await espera(2000);
    const s = await slskd('GET', `/api/v0/searches/${id}`);
    if (s.code === 404) return;
    const o = s.code < 300 && json(s.bytes);
    if (o && (o.isComplete || /Completed/.test(o.state || ''))) { terminadas.add(id); return } } }

function guardarCache(id, bytes) {
  cache.delete(id); cache.set(id, bytes);
  while (cache.size > 25) cache.delete(cache.keys().next().value); }

async function estadoBusqueda(id, respuestas) {
  const real = alias.get(id) || id, b = enCola.get(real);
  if (b) { // todavia esperando turno (o slskd no la acepto)
    const pos = cola.indexOf(real) + 1;
    if (respuestas) return { code: 200, bytes: Buffer.from('[]') };
    return { code: 200, bytes: Buffer.from(JSON.stringify({ id, searchText: b.texto, state: b.estado, isComplete: /Completed/.test(b.estado), responseCount: 0, fileCount: 0, posicion: pos })) }; }
  if (respuestas && cache.has(real)) { const x = cache.get(real); guardarCache(real, x); return { code: 200, bytes: x } }
  const r = await slskd('GET', `/api/v0/searches/${real}${respuestas ? '/responses' : ''}`);
  if (r.code === 404 && real !== id) { alias.delete(id); for (const [k, v] of porTexto) if (v.id === real) porTexto.delete(k) }
  if (respuestas && r.code === 200 && terminadas.has(real)) guardarCache(real, r.bytes);
  if (!respuestas && r.code === 200 && real !== id) { const o = json(r.bytes); if (o) { o.id = id; return { code: 200, bytes: Buffer.from(JSON.stringify(o)) } } }
  return r; }

// Ver los archivos que comparte un usuario de Soulseek (solo mirar; bajar sigue siendo con dos toques): explorar.js, bajo /api/explorar
// "Buscar las que faltan" corre aqui, en el servidor, aunque el celular este apagado. Solo busca: buscartodas.js, bajo /api/buscartodas/
const buscartodas = require('./buscartodas')({ log, root: ROOT, nuevaSlsk: (id, q) => nuevaBusqueda(id, q, false), p2pNueva: (red, q) => p2p.nueva(red, q),
  p2pRedes: () => p2p.redesListas(), enviarJson: (...a) => enviarJson(...a), leerCuerpo: (...a) => leerCuerpo(...a),
  slskBajar: async (usuario, files) => { if (!usuario || !files.length) return { code: 400 };
    const lista = files.map(f => ({ filename: String(f && f.filename || ''), size: +(f && f.size) || 0 })).filter(f => f.filename);
    const r = await slskd('POST', '/api/v0/transfers/downloads/' + encodeURIComponent(usuario), Buffer.from(JSON.stringify(lista)));
    if (r.code < 300) log(`Descarga pedida en Soulseek: ${lista[0].filename.split(/[\\/]/).pop()}${lista.length > 1 ? ` (+${lista.length - 1})` : ''}`); return r; },
  p2pBajar: (sid, k) => p2p.descargarPorId(sid, k), slskd, p2pDescargas: () => p2p.descargasTodas(), p2pCancelar: (red, id) => p2p.cancelar(red, id) });
escuchar.usarQuitarSlsk(buscartodas.quitarSlsk); // apartar (No era esta) quita la descarga de Soulseek en el server
const explorar = require('./explorar')({ log, slskd, enviarJson: (...a) => enviarJson(...a) });

/* ---------- biblioteca y listas ---------- */
const EXT = new Set(['.flac', '.mp3', '.m4a', '.wav', '.aac', '.ogg', '.opus', '.aiff']);
let lib = null, libT = 0, libEnCurso = null, libRaices = null, libArchivos = 0, libFallas = '';
async function recorrer(dir, out) {
  let ents; try { ents = await fsp.readdir(dir, { withFileTypes: true }) } catch { return }
  for (const e of ents) { const p = path.join(dir, e.name);
    if (e.isDirectory()) await recorrer(p, out); else if (e.isFile() && EXT.has(path.extname(e.name).toLowerCase())) out.push(p) } }
/* Etiquetas de cada cancion de la biblioteca (Hernán, 18 dic: "ordené algunas canciones y les cambié el nombre, y ahora aparecen en las listas
   de nuevo para descargar"). Antes Listas solo miraba el nombre del archivo; ahora tambien el titulo y el artista de las etiquetas, que no
   cambian al renombrar. Se leen en segundo plano (la pagina no espera) y se guardan en etiquetas-biblioteca.json: solo se vuelve a leer
   un archivo nuevo, renombrado o que cambio de tamaño o fecha. Solo lee, nunca escribe en la biblioteca. */
const ETQ_ARCH = path.join(ROOT, 'etiquetas-biblioteca.json');
let etq = null, etqLeyendo = false, etqVuelta = 0;
function etqCargar() { if (etq) return; etq = new Map();
  try { for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(ETQ_ARCH, 'utf8')))) etq.set(k, v) } catch {} }
async function etqLeer(archivos) {
  if (etqLeyendo) return; etqLeyendo = true; let cambios = 0;
  try {
    const todo = Date.now() - etqVuelta > 10 * 60e3, vivos = new Set(archivos);
    for (const f of archivos) {
      const v = etq.get(f); if (v && !todo) continue;
      let st; try { st = await fsp.stat(f) } catch { continue }
      const firma = `${st.size}|${Math.round(st.mtimeMs)}`; if (v && v.f === firma) continue;
      let e = {}; try { e = await ordenar.etiquetas(f) } catch {}
      etq.set(f, { f: firma, t: e.title || '', a: e.artist || '', aa: e.albumartist || '' }); cambios++;
      if (cambios % 200 === 0) await new Promise(r => setImmediate(r)); }
    for (const k of etq.keys()) if (!vivos.has(k)) { etq.delete(k); cambios++ }
    if (todo) etqVuelta = Date.now();
    if (cambios) { const o = {}; for (const [k, v] of etq) o[k] = v;
      await fsp.writeFile(ETQ_ARCH + '.tmp', JSON.stringify(o)); await fsp.rename(ETQ_ARCH + '.tmp', ETQ_ARCH);
      log(`Biblioteca: etiquetas al día (${cambios} archivos leídos o quitados)`); libT = 0; }
  } catch (e) { log(`Biblioteca: no pude leer etiquetas: ${e.message}`) }
  finally { etqLeyendo = false } }
// "01 - Título", "01. Título", "1-01 Título", "01 Título" -> "Título" (si queda algo)
const sinPista = b => { const x = b.replace(/^\d{1,3}(?:-\d{1,3})?\s*(?:[-.)_]\s*|\s+)/, ''); return x && x !== b ? x : '' };
async function biblioteca(nuevo) {
  if (lib && Date.now() - libT < (nuevo ? 0 : 60e3)) return lib;
  if (!libEnCurso) libEnCurso = (async () => {
    etqCargar();
    // Se leen todas las carpetas que existan, una sola vez cada una (aunque una sea enlace de otra).
    const raices = [], vistas = new Set();
    // 18 dic: T:\Music (disco APFS con Hashido) existia pero Listas solo leia C:. Si realpath falla con ese disco, se usa la ruta tal cual;
    // si ni se puede abrir, queda anotado en el registro el porque (antes se saltaba sin avisar).
    const fallas = [];
    for (const r of await carpetasMusica()) { let real;
      try { real = (await fsp.realpath(r)).toLowerCase() }
      catch (e1) { try { if (!(await fsp.stat(r)).isDirectory()) throw new Error('no es una carpeta'); real = path.resolve(r).toLowerCase() } catch (e2) { fallas.push(`${r} (${e2.code || e2.message})`); continue } }
      if (vistas.has(real)) continue; vistas.add(real); raices.push(r) }
    const f2 = fallas.join(' | '); if (f2 !== libFallas) { libFallas = f2; if (f2) log(`Biblioteca: no puedo abrir ${f2}`) }
    const items = [], todos = [];
    for (const raiz of raices) { const fsl = []; await recorrer(raiz, fsl);
    for (const f of fsl) { todos.push(f); const rel = path.relative(raiz, f); const base = path.basename(f, path.extname(f)), carp = rel.split(/[\\/]/)[0];
      items.push({ a: carp, t: base.replace(/^\d{1,2}(-\d{1,2})? - /, '') });
      const sp = sinPista(base); if (sp) items.push({ a: carp, t: sp });
      // Archivo llamado "Artista - Título" (en _Nuevos o renombrado a mano): tambien cuenta para ese artista
      const m = /^(?:\d{1,3}\s*[-.]\s*)?(.+?)\s+[-–]\s+(.+)$/.exec(base.replace(/\{[^}]*\}|\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim());
      if (m && !/^\d+$/.test(m[1])) items.push({ a: m[1], t: m[2] });
      // Titulo y artista de las etiquetas (no cambian al renombrar el archivo)
      const e = etq.get(f);
      if (e && e.t) { items.push({ a: carp, t: e.t }); for (const a of new Set([e.a, e.aa].filter(Boolean))) items.push({ a, t: e.t }) } } }
    const antes = libRaices; libRaices = raices.join(' | '); if (libRaices !== antes) log(`Biblioteca: leo ${libRaices || '(ninguna carpeta)'}`);
    lib = Buffer.from(JSON.stringify(items)); libT = Date.now(); libArchivos = todos.length;
    etqLeer(todos);
  })().finally(() => { libEnCurso = null });
  await libEnCurso; return lib; }
const NOMBRE = /^[\p{L}\p{N} _-]{1,60}$/u;

/* ---------- servidor web ---------- */
const TIPOS = { '.html': 'text/html; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png' };
const ESTATICOS = { '/': 'index.html', '/index.html': 'index.html', '/manifest.json': 'manifest.json', '/icon.png': 'icon.png', '/icon-512.png': 'icon-512.png' };
const JT = 'application/json; charset=utf-8';
function enviar(res, code, tipo, bytes, extra) {
  if (res.headersSent || res.destroyed) return;
  res.writeHead(code, Object.assign({ 'Content-Type': tipo, 'Cache-Control': 'no-store', 'Content-Length': bytes ? bytes.length : 0 }, extra || {}));
  res.end(bytes); }
const enviarJson = (res, code, obj, extra) => enviar(res, code, JT, Buffer.from(JSON.stringify(obj)), extra);
function leerCuerpo(req, max) {
  return new Promise((ok, mal) => { const ch = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > max) { mal(Object.assign(new Error('muy grande'), { code413: true })); req.destroy() } else ch.push(c) });
    req.on('end', () => ok(Buffer.concat(ch))); req.on('error', mal); }); }

async function atender(req, res) {
  const u = new URL(req.url, 'http://x'), p = u.pathname, m = req.method;
  let mm;
  if (p.startsWith('/api/p2p/')) return p2p.atender(req, res, u);
  if (p.startsWith('/api/ordenar/')) return ordenar.atender(req, res, u);
  if (p.startsWith('/api/cine/')) return cine.atender(req, res, u);
  if (p.startsWith('/api/buscartodas/')) return buscartodas.atender(req, res, u);
  if (p === '/api/portada') return portadas.atender(req, res, u);
  if (p.startsWith('/api/escuchar/')) return escuchar.atender(req, res, u);
  if (p === '/api/estadisticas') return estadisticas.atender(req, res, enviarJson);
  if (p.startsWith('/api/actualizar/')) return actualizar.atender(req, res, u);
  if (p.startsWith('/api/verificar/')) return verificar.atender(req, res, u);
  if (p === '/api/explorar' || p === '/api/explorar/carpeta') return explorar.atender(req, res, u);
  if (p === '/api/identificar' || p.startsWith('/api/identificar/')) return identificar.atender(req, res, u, { enviarJson, leerCuerpo });
  if (p === '/api/v0/searches') {
    if (m !== 'POST') return enviarJson(res, 405, { error: 'no permitido' });
    const o = json(await leerCuerpo(req, 64 * 1024)) || {};
    if (!esGuid(o.id) || !String(o.searchText || '').trim()) return enviarJson(res, 400, { error: 'busqueda no valida' });
    const r = nuevaBusqueda(o.id, String(o.searchText).trim().slice(0, 200), !!o.prio);
    return enviarJson(res, r.code, r.obj, r.code === 429 ? { 'Retry-After': '5' } : null); }
  if ((mm = p.match(/^\/api\/v0\/searches\/([0-9a-fA-F-]{36})(\/responses)?$/)) && m === 'GET') {
    const r = await estadoBusqueda(mm[1], !!mm[2]); return enviar(res, r.code, JT, r.bytes); }
  // Estado de slskd (conectado a Soulseek, sesion iniciada): solo lectura, para el panel del engranaje
  if (p === '/api/v0/server' && m === 'GET') { const r = await slskd('GET', '/api/v0/server'); return enviar(res, r.code, JT, r.bytes) }
  if (p === '/api/v0/transfers/downloads' && m === 'GET') { const r = await slskd('GET', p + u.search); return enviar(res, r.code, JT, r.bytes) }
  if (/^\/api\/v0\/transfers\/downloads\/[^/]+$/.test(p) && m === 'POST') {
    const b = await leerCuerpo(req, 256 * 1024); const r = await slskd('POST', p, b); return enviar(res, r.code, JT, r.bytes) }
  if (/^\/api\/v0\/transfers\/downloads\/[^/]+\/[0-9a-fA-F-]{36}$/.test(p) && m === 'DELETE') {
    // Quitar de la lista una descarga fallida para poder pedirla de nuevo (no borra archivos)
    const r = await slskd('DELETE', p + '?remove=true'); return enviar(res, r.code, JT, r.bytes) }
  if (p === '/lib' && m === 'GET') return enviar(res, 200, JT, await biblioteca(u.searchParams.get('nuevo') === '1'));
  if (p === '/listas' && m === 'GET') {
    let ns = []; try { ns = (await fsp.readdir(LISTAS, { withFileTypes: true })).filter(e => e.isFile() && path.extname(e.name).toLowerCase() === '.json').map(e => path.basename(e.name, path.extname(e.name))) } catch {}
    ns.sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' })); return enviarJson(res, 200, ns) }
  if (p.startsWith('/listas/')) {
    let name; try { name = decodeURIComponent(p.slice(8)) } catch { name = '' }
    if (!NOMBRE.test(name)) return enviarJson(res, 400, { error: 'nombre no valido' });
    const file = path.join(LISTAS, name + '.json');
    if (m === 'GET') { try { return enviar(res, 200, JT, await fsp.readFile(file)) } catch { return enviarJson(res, 404, { error: 'no existe' }) } }
    if (m === 'POST') {
      const v = json(await leerCuerpo(req, 2 * 1024 * 1024)); if (v == null) return enviarJson(res, 400, { error: 'lista no valida' });
      const items = (Array.isArray(v) ? v : [v]).filter(x => x && x.t).map(x => ({ t: String(x.t), a: x.a == null ? '' : String(x.a) }));
      await fsp.mkdir(LISTAS, { recursive: true });
      await fsp.writeFile(file + '.tmp', JSON.stringify(items), 'utf8'); await fsp.rename(file + '.tmp', file);
      log(`Lista guardada: ${name} (${items.length})`); return enviarJson(res, 200, { ok: true, canciones: items.length }) }
    return enviarJson(res, 405, { error: 'no permitido' }); }
  if (m === 'GET' && ESTATICOS[p]) { const f = path.join(WWW, ESTATICOS[p]); return enviar(res, 200, TIPOS[path.extname(f)], await fsp.readFile(f)) }
  return enviarJson(res, 404, { error: 'no existe' }); }

let n = 0;
const srv = http.createServer((req, res) => {
  if (++n % 500 === 0) log(`Atendidas ${n} peticiones (busquedas: ${activas} corriendo, ${cola.length} en cola)`);
  atender(req, res).catch(e => {
    if (e && e.code413) return enviarJson(res, 413, { error: 'muy grande' });
    log('Error: ' + (e && e.message)); try { enviarJson(res, 500, { error: 'error interno' }) } catch {} }); });
srv.requestTimeout = 30e3; srv.headersTimeout = 15e3; srv.keepAliveTimeout = 5e3;
let intentos = 0;
srv.on('error', e => {
  if (e.code === 'EADDRINUSE' && ++intentos <= 20) { log(`Puerto ${PORT} ocupado, reintento (${intentos})`); setTimeout(() => srv.listen(PORT, HOST), 1500); return }
  log('SERVIDOR DETENIDO: ' + e.message); process.exit(1); });
// La copia de prueba del boton Actualizar (TV_PRUEBA=1) escucha solo en 127.0.0.1: asi Windows no pregunta por el firewall.
const HOST = E.TV_HOST || (E.TV_PRUEBA === '1' ? '127.0.0.1' : undefined);
srv.listen(PORT, HOST, () => { log(`Servidor iniciado en el puerto ${PORT} (Node ${process.version})`);
  // Se lee la biblioteca de una vez (T:\Music es grande): asi la pagina no espera al abrir
  const t0 = Date.now(); biblioteca().then(() => log(`Biblioteca leida: ${libArchivos} canciones en ${Math.round((Date.now() - t0) / 1000)} s`)).catch(e => log('No pude leer la biblioteca: ' + e.message)) });

// Un error inesperado se anota y el servidor sigue; servidor.ps1 lo vuelve a abrir si de verdad se cae.
process.on('uncaughtException', e => log('Error inesperado: ' + (e && e.stack || e)));
process.on('unhandledRejection', e => log('Error inesperado: ' + (e && e.stack || e)));
// Si se cierra servidor.ps1 (reinicio, vigilante, Stop-ScheduledTask), este proceso tambien se cierra y suelta el puerto.
const PADRE = +(E.TV_PADRE || 0);
if (PADRE) setInterval(() => { try { process.kill(PADRE, 0) } catch (e) { if (e.code !== 'EPERM') { log('servidor.ps1 se cerro; me cierro tambien'); process.exit(0) } } }, 1000);
