// TicoVibes Listas - servidor de la pagina para el celular (Node, sin paquetes extra).
// Sirve la pagina, lee la biblioteca y las listas, y pasa a slskd SOLO busquedas, descargas que usted pide desde la pagina
// y (solo para mirar) la lista de archivos de un usuario que usted abre desde un resultado.
// Para aguantar muchas busquedas: atiende muchas peticiones a la vez, pone las busquedas en una COLA
// (pocas a la vez y con pausa entre una y otra, para que Soulseek no las frene) y recuerda resultados por 6 horas.
// No descarga nada solo: las descargas solo salen cuando usted toca "Descargar".
'use strict';
const http = require('http'), fs = require('fs'), fsp = fs.promises, path = require('path'), zlib = require('zlib'), crypto = require('crypto'), os = require('os'), net = require('net');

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
// Registro de fallas (fallas.js): cada linea del registro pasa tambien por ahi, y lo que dice que algo fallo queda en fallas.json
let fallas = null;
function log(m) { if (fallas) try { fallas.anotar(m) } catch {} const d = new Date(), p = n => String(n).padStart(2, '0');
  const s = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${m}\n`;
  fs.appendFile(LOG, s, () => {}); if (++logLineas % 2000 === 0) logRotar(); }
// El registro no crece sin fin: al pasar de 5 MB se guarda como servidor.log.1 (se pisa el anterior) y se empieza uno nuevo
let logLineas = 0;
function logRotar() { fs.stat(LOG, (e, st) => { if (!e && st.size > 5 * 1048576) fs.rename(LOG, LOG + '.1', () => {}) }) }
logRotar();
fallas = require('./fallas')({ root: ROOT, log });
// Otras redes (AirDC++, qBittorrent, aMule): todo vive en p2p.js, bajo /api/p2p/
const p2p = require('./p2p')({ log, root: ROOT });
// Integracion con Deezer downloader (usa http nativo)
const deezerApi = require('./deezer-api');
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
let token = null, loginEnCurso = null, loginFalloHasta=0;
// Las conexiones con slskd se reusan (antes se abria una nueva en cada pedido: con la pagina abierta eran miles por hora).
const AGENTE = new http.Agent({ keepAlive: true, keepAliveMsecs: 15000, maxSockets: 24, maxFreeSockets: 8 });
function pedir(method, p, body, headers = {}, espera = ESPERA, intento = 0) {
  return new Promise(res => {
    const r = http.request({ host: SLSKD.hostname, port: SLSKD.port || 80, path: p, method,
      headers: Object.assign({ Accept: 'application/json' }, body ? { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length } : {}, headers),
      timeout: espera, agent: AGENTE }, resp => {
      const ch = []; let n=0; resp.on('data', c => {n+=c.length;if(n>32*1048576){resp.destroy(new Error('respuesta demasiado grande'));return}ch.push(c)});
      resp.on('end', () => res({ code: resp.statusCode, bytes: Buffer.concat(ch) }));
      resp.on('error', () => res({ code: 502, bytes: Buffer.from('{"error":"slskd corto la respuesta"}') })); });
    const plazo=setTimeout(()=>r.destroy(new Error('timeout')),espera);r.once('close',()=>clearTimeout(plazo));
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', e => {
      // Una conexion reusada que slskd ya habia cerrado: se pide otra vez por una nueva (el pedido no llego a slskd)
      if (method === 'GET' && r.reusedSocket && e.code === 'ECONNRESET' && intento === 0) return res(pedir(method, p, body, headers, espera, 1));
      res({ code: 502, bytes: Buffer.from(e.message === 'timeout' ? '{"error":"slskd tardo demasiado"}' : '{"error":"slskd no responde"}') }) });
    if (body) r.write(body); r.end(); }); }
async function login() {
  if(Date.now()<loginFalloHasta)return;
  if (!loginEnCurso) loginEnCurso = (async () => {
    const r = await pedir('POST', '/api/v0/session', Buffer.from(JSON.stringify({ username: USER, password: PASS })));
    try { token = r.code < 300 ? JSON.parse(r.bytes.toString('utf8')).token : null } catch { token = null }
    if (!token) {loginFalloHasta=Date.now()+3000;log(`No se pudo iniciar sesion en slskd (codigo ${r.code})`)}
  })().finally(() => { loginEnCurso = null });
  await loginEnCurso; }
async function slskd(method, p, body, espera) {
  for (let i = 0; i < 2; i++) {
    if (!token) await login();
    if (!token) return { code: 502, bytes: Buffer.from('{"error":"no se pudo entrar a slskd"}') };
    const r = await pedir(method, p, body, { Authorization: 'Bearer ' + token }, espera);
    if (r.code === 401 && i === 0) { token = null; continue }
    if (method !== 'GET' && p.startsWith('/api/v0/transfers/')) descargasMem = null;   // cambio algo: la lista de descargas se pide fresca
    return r; }
  return { code: 401, bytes: Buffer.from('{"error":"slskd rechazo el usuario"}') }; }
const json = b => { try { return JSON.parse(b.toString('utf8')) } catch { return null } };
const espera = ms => new Promise(r => setTimeout(r, ms));
// Si slskd contesta algo que no es JSON (una pagina de error, por ejemplo), a la pagina le llega un error claro y no texto que no puede leer
const noJson = r => r.code < 300 && r.bytes.length && r.bytes[0] !== 0x7b && r.bytes[0] !== 0x5b && r.bytes[0] !== 0x22 ? { code: 502, bytes: Buffer.from('{"error":"slskd contesto algo que no se entiende"}') } : r;

/* Lista de descargas de Soulseek para la pagina. La pagina la pide cada 4 s y slskd manda TODO el historial con muchos datos que la
   pagina no usa (19 dic: 345 KB con 600 descargas). Aqui se deja solo lo que la pagina lee, se guarda 1 s (si hay varios celulares o
   pestañas, slskd recibe un solo pedido) y lleva una marca (ETag): si nada cambio, al celular le llegan 0 bytes.
   Y si lo unico que cambio fue el avance de las que estan bajando (lo normal mientras se baja), a la pagina que ya tiene la lista
   se le mandan solo esos renglones ("cambios") en vez de toda la lista otra vez. */
let descargasMem = null, descargasEnCurso = null;
const descargasFotos = new Map();   // marca -> { forma, vals: Map(id -> [estado, %, puesto, velocidad]) } de las ultimas listas mandadas
function descargasCambios(desde) {
  const a = descargasFotos.get(desde), b = descargasMem && descargasFotos.get(descargasMem.etag);
  if (!a || !b || a === b || !a.forma || a.forma !== b.forma) return null;
  const c = {}; for (const [id, v] of b.vals) { const w = a.vals.get(id); if (!w || w[0] !== v[0] || w[1] !== v[1] || w[2] !== v[2] || w[3] !== v[3]) c[id] = v }
  return Buffer.from(JSON.stringify({ cambios: c })); }
async function descargasPagina() {
  if (descargasMem && Date.now() - descargasMem.t < 1000) return descargasMem;
  if (!descargasEnCurso) descargasEnCurso = (async () => {
    const r = await slskd('GET', '/api/v0/transfers/downloads'); const us = r.code === 200 ? json(r.bytes) : null;
    if (r.code !== 200) return { code: r.code, bytes: r.bytes, t: 0 };
    if (!Array.isArray(us)) return { code: 502, bytes: Buffer.from('{"error":"slskd contesto algo que no se entiende"}'), t: 0 };
    const out = [], vals = new Map(), forma = crypto.createHash('sha1'); let conId = true;
    for (const u of us) { if (!u || typeof u !== 'object') continue; const ds = [];
      for (const d of Array.isArray(u.directories) ? u.directories : []) { const fs2 = [];
        for (const f of Array.isArray(d && d.files) ? d.files : []) if (f && typeof f === 'object') { const x = { id: f.id, filename: String(f.filename || ''), state: String(f.state || ''), percentComplete: +f.percentComplete || 0,
          size: +f.size || 0, placeInQueue: f.placeInQueue || 0, averageSpeed: +f.averageSpeed || 0 }; fs2.push(x);
          if (typeof x.id !== 'string' || !x.id || vals.has(x.id)) conId = false; else vals.set(x.id, [x.state, x.percentComplete, x.placeInQueue, x.averageSpeed]);
          forma.update(`${u.username}\u0000${x.id}\u0000${x.filename}\u0000${x.size}\u0001`) }
        ds.push({ files: fs2 }) }
      out.push({ username: String(u.username || ''), directories: ds }) }
    const bytes = Buffer.from(JSON.stringify(out)), etag = marca(bytes);
    if (!descargasFotos.has(etag)) { descargasFotos.set(etag, { forma: conId ? forma.digest('base64') : '', vals }); tope(descargasFotos, 8) }
    return (descargasMem = { code: 200, bytes, etag, t: Date.now() });
  })().finally(() => { descargasEnCurso = null });
  return descargasEnCurso; }

// Para la revision automatica de fallas: Soulseek esta bien si slskd contesta, esta conectado a Soulseek y con la sesion iniciada
async function estadoSoulseek() {
  if (!USER) return { ok: false, texto: 'Soulseek sin clave guardada: la página arrancó sin poder leer slskd-cred.xml (corra guardar-claves.ps1)' };
  const r = await slskd('GET', '/api/v0/server');
  if (r.code !== 200) { const o = json(r.bytes); return { ok: false, texto: o && o.error || `slskd contestó ${r.code}` } }
  const o = json(r.bytes) || {}, st = String(o.state || '');
  const con = o.isConnected != null ? !!o.isConnected : /Connected/.test(st) && !/Disconnected/.test(st), ses = o.isLoggedIn != null ? !!o.isLoggedIn : /LoggedIn/.test(st);
  return con && ses ? { ok: true } : { ok: false, texto: con ? 'slskd está abierto pero sin sesión en Soulseek' : 'slskd está abierto pero desconectado de Soulseek' }; }

/* ---------- cola de busquedas ---------- */
const enCola = new Map();      // id -> {id, texto, estado, t}  (todavia no esta en slskd)
const cola = [];               // ids en orden
const idsPedidos=new Map();
const alias = new Map();       // id que pidio la pagina -> id real (misma busqueda reciente)
const porTexto = new Map();    // texto normalizado -> {id, t}
const terminadas = new Set();  // ids reales ya terminados en slskd
const cache = new Map();       // id real -> bytes de las respuestas (solo terminadas)
let activas = 0, ultimo = 0;
const clave = t => String(t || '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
const esGuid = s => typeof s==='string' && /^[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$/.test(s);

function nuevaBusqueda(id, texto, prio) {
  const k=clave(texto),ahora=Date.now(),pedido=idsPedidos.get(id);
  if(pedido&&ahora-pedido.t<RECORDAR){if(pedido.k!==k)return {code:409,obj:{error:'el id ya identifica otra búsqueda'}};return {code:200,obj:{id,searchText:texto,state:enCola.has(id)?'Queued':'InProgress',reusada:true}}}
  let prev = porTexto.get(k); if (prev && ahora - prev.t > RECORDAR) { porTexto.delete(k); prev = null }
  if (prev && prev.id !== id && (enCola.has(prev.id) || prev.estado !== 'error')) {
    alias.set(id,prev.id);tope(alias,20000);idsPedidos.set(id,{k,t:ahora});tope(idsPedidos,20000);
    if (prio) { const i = cola.indexOf(prev.id); if (i > 0) { cola.splice(i, 1); cola.unshift(prev.id) } }
    return { code: 200, obj: { id, searchText: texto, state: enCola.has(prev.id) ? 'Queued' : 'InProgress', reusada: true } }; }
  if (cola.length >= MAX_COLA) return { code: 429, obj: { error: 'hay demasiadas busquedas esperando' } };
  enCola.set(id,{id,texto,estado:'Queued',t:ahora});idsPedidos.set(id,{k,t:ahora});tope(idsPedidos,20000);
  porTexto.set(k, { id, t: ahora });
  if (prio) cola.unshift(id); else cola.push(id);
  bombear();
  return { code: 200, obj: { id, searchText: texto, state: 'Queued', responseCount: 0, enCola: cola.length } }; }

function bombear() {
  while (activas < MAX_ACTIVAS && cola.length && Date.now() - ultimo >= PAUSA) {
    const id = cola.shift(), b = enCola.get(id); if (!b) continue;
    activas++; ultimo = Date.now(); correr(b).finally(() => { activas--; bombear() }); } }
setInterval(bombear, 500);
// Limpieza cada 10 min (antes se recorria toda la memoria de busquedas en CADA busqueda nueva, y alias y terminadas crecian sin tope)
setInterval(() => { const ahora = Date.now();
  for(const [id,p] of idsPedidos)if(ahora-p.t>RECORDAR)idsPedidos.delete(id);
  for (const [k, v] of porTexto) if (ahora - v.t > RECORDAR) porTexto.delete(k);
  const vivos = new Set([...porTexto.values()].map(v => v.id));
  for (const [a, real] of alias) if (!vivos.has(real)) alias.delete(a);
  for (const id of terminadas) if (!vivos.has(id)) terminadas.delete(id); }, 10 * 60e3).unref();
const tope = (m, n) => { while (m.size > n) m.delete(m.keys().next().value) };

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
    if (o && (o.isComplete || /Completed/.test(o.state || ''))) { terminadas.add(id); tope(terminadas, 5000); return } } }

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
  return noJson(r); }

// Ver los archivos que comparte un usuario de Soulseek (solo mirar; bajar sigue siendo con dos toques): explorar.js, bajo /api/explorar
// "Buscar las que faltan" corre aqui, en el servidor, aunque el celular este apagado. Solo busca: buscartodas.js, bajo /api/buscartodas/
const buscartodas = require('./buscartodas')({ log, root: ROOT, nuevaSlsk: (id, q) => nuevaBusqueda(id, q, false), p2pNueva: (red, q) => p2p.nueva(red, q), p2pEstado: p2p.estadoBusqueda,
  p2pRedes: todas => p2p.redesListas(todas), enviarJson: (...a) => enviarJson(...a), leerCuerpo: (...a) => leerCuerpo(...a),
  slskBajar: async (usuario, files) => { if (!usuario || !files.length) return { code: 400 };
    const lista = files.map(f => ({ filename: String(f && f.filename || ''), size: +(f && f.size) || 0 })).filter(f => f.filename);
    const r = await slskd('POST', '/api/v0/transfers/downloads/' + encodeURIComponent(usuario), Buffer.from(JSON.stringify(lista)));
    if (r.code < 300) log(`Descarga pedida en Soulseek: ${lista[0].filename.split(/[\\/]/).pop()}${lista.length > 1 ? ` (+${lista.length - 1})` : ''}`); return r; },
  p2pBajar: (sid, k) => p2p.descargarPorId(sid, k), deezerBajarExacta: (a, t, seguir) => p2p.descargarDeezerExacta(a, t, seguir), slskd, p2pDescargas: () => p2p.descargasTodas(), p2pCancelar: (red, id) => p2p.cancelar(red, id) });
escuchar.usarQuitarSlsk(buscartodas.quitarSlsk); // apartar (No era esta) quita la descarga de Soulseek en el server
const explorar = require('./explorar')({ log, slskd, enviarJson: (...a) => enviarJson(...a) });

/* ---------- biblioteca y listas ---------- */
const EXT = new Set(['.flac', '.mp3', '.m4a', '.wav', '.aac', '.ogg', '.opus', '.aiff']);
let lib = null, libT = 0, libEnCurso = null, libRaices = null, libArchivos = 0, libFallas = '';
// Se leen hasta 12 carpetas a la vez (antes de una en una: en un disco lento cada carpeta esperaba a la anterior).
// El resultado sale en el mismo orden de siempre.
const LEYENDO = +(E.TV_LEER_A_LA_VEZ || 12); let leyendo = 0; const filaLeer = [];
async function leerDir(dir) {
  if (leyendo >= LEYENDO) await new Promise(r => filaLeer.push(r)); else leyendo++;
  try { return await fsp.readdir(dir, { withFileTypes: true }) } catch { return null }
  finally { const sig = filaLeer.shift(); if (sig) sig(); else leyendo-- } }
async function recorrer(dir, out) {
  const ents = await leerDir(dir); if (!ents) return;
  const partes = await Promise.all(ents.map(async e => { const p = path.join(dir, e.name);
    if (e.isDirectory()) { const sub = []; await recorrer(p, sub); return sub }
    return e.isFile() && EXT.has(path.extname(e.name).toLowerCase()) ? [p] : [] }));
  for (const x of partes) for (const f of x) out.push(f); }
/* Etiquetas de cada cancion de la biblioteca (Hernán, 18 dic: "ordené algunas canciones y les cambié el nombre, y ahora aparecen en las listas
   de nuevo para descargar"). Antes Listas solo miraba el nombre del archivo; ahora tambien el titulo y el artista de las etiquetas, que no
   cambian al renombrar. Se leen en segundo plano (la pagina no espera) y se guardan en etiquetas-biblioteca.json: solo se vuelve a leer
   un archivo nuevo, renombrado o que cambio de tamaño o fecha. Solo lee, nunca escribe en la biblioteca. */
const ETQ_ARCH = path.join(ROOT, 'etiquetas-biblioteca.json');
let etq = null, etqLeyendo = false, etqVuelta = 0;
function etqCargar() { if (etq) return; etq = new Map();
  try { for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(ETQ_ARCH, 'utf8')))) if (v && typeof v === 'object') etq.set(k, v) } catch {} }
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
let libEtag = '';
async function biblioteca(nuevo) {
  if (lib && Date.now() - libT < (nuevo ? 0 : 60e3)) return lib;
  // Ya hay una leida y toca leer de nuevo: se espera la lectura nueva hasta 1,5 s; si el disco tarda mas, se contesta con la que hay y la
  // nueva queda lista para el siguiente pedido (antes, cada minuto, un pedido esperaba toda la lectura del disco, tardara lo que tardara).
  // Con "Comparar con la biblioteca" (nuevo=1) siempre se espera la lectura nueva.
  if (lib && !nuevo) { const l = leerBiblioteca(); l.catch(e => log('No pude leer la biblioteca: ' + e.message)); return lib }
  await leerBiblioteca(); return lib; }
function leerBiblioteca() {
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
    // Cada (artista, titulo) va una sola vez: antes "01 - Titulo" salia dos veces y /lib pesaba el doble
    const todos = [], vistosIt = new Set(), items = { push(x) { const k = x.a + '\u0000' + x.t; if (!vistosIt.has(k)) { vistosIt.add(k); itemsL.push(x) } } }, itemsL = [];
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
    const nuevo = Buffer.from(JSON.stringify(itemsL));
    if (!lib || !nuevo.equals(lib)) { lib = nuevo; libEtag = marca(nuevo) }
    libT = Date.now(); libArchivos = todos.length;
    etqLeer(todos);
  })().finally(() => { libEnCurso = null });
  return libEnCurso; }
const NOMBRE = /^[\p{L}\p{N} _-]{1,60}$/u;
// Nombres que Windows no deja usar para archivos (CON.json, NUL.json...) y nombres que empiezan o terminan con espacio
const RESERVADO = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
const nombreOk = n => NOMBRE.test(n) && n === n.trim() && !RESERVADO.test(n);

/* Listas: se leen del disco una vez y se recuerdan mientras el archivo no cambie (tamaño y fecha). Lo que sale siempre es una lista
   valida de {t, a}: un archivo dañado, con BOM (guardado desde PowerShell) o con otra forma ya no llega tal cual a la pagina. */
const listasMem = new Map(), listaLecturas=new Map();   // archivo -> { firma, bytes, etag }
function leerLista(file){if(listaLecturas.has(file))return listaLecturas.get(file);const x=leerListaReal(file).finally(()=>listaLecturas.delete(file));listaLecturas.set(file,x);return x}
async function leerListaReal(file) {
  let st; try { st = await fsp.lstat(file);if(!st.isFile()||st.size>2*1024*1024)return null } catch { listasMem.delete(file); return null }
  const firma = `${st.size}|${st.mtimeMs}`, m = listasMem.get(file); if (m && m.firma === firma) return m;
  let v; try { v = JSON.parse((await fsp.readFile(file, 'utf8')).replace(/^\uFEFF/, '')) } catch { return { mala: true } }
  const bytes = Buffer.from(JSON.stringify(limpiarLista(v))), x = { firma, bytes, etag: marca(bytes) };
  listasMem.set(file, x); tope(listasMem, 200); return x; }
const limpiarLista = v => (Array.isArray(v) ? v : [v]).filter(x => x && typeof x === 'object' && typeof x.t==='string' && x.t!=='' && (x.a==null||typeof x.a==='string')).map(x => ({ t:x.t.slice(0,500), a:(x.a||'').slice(0,500) }));
// Guardar: de una en una por archivo y con un archivo temporal propio (antes dos guardados a la vez chocaban en el mismo .tmp y uno daba error 500)
const guardando = new Map(); let nTmp = 0;
function guardarLista(file, items) {
  const antes = guardando.get(file) || Promise.resolve();
  const yo = antes.catch(() => {}).then(async () => { const tmp = `${file}.${process.pid}-${++nTmp}.tmp`;
    await fsp.mkdir(LISTAS, { recursive: true });
    try { await fsp.writeFile(tmp, JSON.stringify(items), 'utf8'); await fsp.rename(tmp, file) } catch (e) { fsp.unlink(tmp).catch(() => {}); throw e } });
  guardando.set(file, yo); yo.catch(() => {}).finally(() => { if (guardando.get(file) === yo) guardando.delete(file) }); return yo; }

/* ---------- servidor web ---------- */
const TIPOS = { '.html': 'text/html; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png' };
const ESTATICOS = { '/': 'index.html', '/index.html': 'index.html', '/manifest.json': 'manifest.json', '/icon.png': 'icon.png', '/icon-512.png': 'icon-512.png' };
const JT = 'application/json; charset=utf-8';
/* ---------- respuestas livianas ----------
   Todo lo que sale en JSON o HTML (de este archivo y de los demas modulos) pasa por aqui:
   - lleva una marca del contenido (ETag). Si el celular ya tiene eso mismo, se le contesta 304 y viajan 0 bytes;
   - si es de mas de 1 KB viaja comprimido (brotli o gzip), y lo comprimido se recuerda para no comprimir lo mismo otra vez;
   - HEAD se atiende como GET sin cuerpo. */
const marca = b => '"' + crypto.createHash('sha1').update(b).digest('base64').slice(0, 22) + '"';
const comprimidas = new Map(), compEnCurso=new Map(); let comprimidasBytes = 0;
function recordarComp(k, z) { if(comprimidas.has(k))comprimidasBytes-=comprimidas.get(k).length;comprimidas.set(k, z); comprimidasBytes += z.length;
  while (comprimidasBytes > 24 * 1048576 || comprimidas.size > 300) { const [k0, z0] = comprimidas.entries().next().value; comprimidas.delete(k0); comprimidasBytes -= z0.length } }
const LIVIANO = /json|html|javascript|^text\//;
function aligerar(req, res) {
  const metodo = req.method;
  if (metodo === 'HEAD' && !req.url.startsWith('/api/escuchar/audio/')) req.method = 'GET';
  const wh = res.writeHead.bind(res), end = res.end.bind(res), write = res.write.bind(res); let pend = null;
  const soltar = () => { if (pend) { const x = pend; pend = null; wh(x.code, x.hs) } };
  res.writeHead = (code, hs, ...mas) => {
    if (hs && typeof hs === 'object' && !Array.isArray(hs) && !mas.length && LIVIANO.test(String(hs['Content-Type'] || '')) && !hs['Content-Encoding'] && !hs['Content-Range']) {
      pend = { code, hs: Object.assign({ 'X-Content-Type-Options': 'nosniff' }, hs) }; return res }
    return wh(code, hs, ...mas) };
  res.write = (...a) => { soltar(); return write(...a) };
  res.end = (b, ...mas) => {
    if (!pend || typeof b === 'function') { soltar(); return end(b, ...mas) }
    const { code, hs } = pend; pend = null;
    const buf = Buffer.isBuffer(b) ? b : Buffer.from(b == null ? '' : String(b));
    hs['Content-Length'] = buf.length;
    // X-Sin-Marca (uso interno): respuesta que no se debe guardar en el navegador ni marcar (los "cambios" de descargas)
    const sinMarca = hs['X-Sin-Marca']; delete hs['X-Sin-Marca'];
    if (code !== 200 || (metodo !== 'GET' && metodo !== 'HEAD') || (buf.length < 200 && !hs.ETag)) { wh(code, hs); return end(buf) }
    let etag = '';
    if (!sinMarca) { etag = hs.ETag || marca(buf); hs.ETag = etag; hs['Cache-Control'] = 'no-cache'; hs.Vary = 'Accept-Encoding';
      if (req.headers['if-none-match'] === etag) { delete hs['Content-Length']; delete hs['Content-Type']; wh(304, hs); return end() } }
    const ae=String(req.headers['accept-encoding']||'').toLowerCase().split(',').map(s=>s.trim().split(';'));
    const admite=enc=>ae.some(([k,...ps])=>k.trim()===enc&&!ps.some(p=>/^\s*q\s*=\s*0(?:\.0*)?\s*$/.test(p)));
    const enc=buf.length<1024?'':admite('br')?'br':admite('gzip')?'gzip':'';
    if (!enc) { wh(200, hs); return end(buf) }
    const mandar = z => { if (res.destroyed) return; hs['Content-Encoding'] = enc; hs['Content-Length'] = z.length; wh(200, hs); end(z) };
    const k = etag + enc, ya = etag && comprimidas.get(k);
    if (ya) { comprimidas.delete(k); comprimidas.set(k, ya); return mandar(ya) }
    const entregar=(e,z)=>{if(res.destroyed)return;if(e||!z){wh(200,hs);end(buf)}else mandar(z)};
    if(etag&&compEnCurso.has(k)){compEnCurso.get(k).then(z=>entregar(null,z),e=>entregar(e));return res}
    // Una compresión por contenido, aun si llegan cientos de móviles a la vez.
    const prom=new Promise((ok,mal)=>{const cb=(e,z)=>e?mal(e):ok(z);
      if(enc==='br')zlib.brotliCompress(buf,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:4,[zlib.constants.BROTLI_PARAM_SIZE_HINT]:buf.length}},cb);
      else zlib.gzip(buf,{level:4},cb)});
    if(etag)compEnCurso.set(k,prom);
    prom.then(z=>{if(etag)recordarComp(k,z);entregar(null,z)},e=>entregar(e)).finally(()=>{if(etag)compEnCurso.delete(k)});
    return res; }; }
// Archivos de la pagina: se recuerdan mientras no cambien en el disco (se mira tamaño y fecha en cada pedido: cambiar index.html sigue sin pedir reinicio)
const estaticos = new Map(), estaticosEnCurso=new Map();
function estatico(f){if(estaticosEnCurso.has(f))return estaticosEnCurso.get(f);const p=estaticoReal(f).finally(()=>estaticosEnCurso.delete(f));estaticosEnCurso.set(f,p);return p}
async function estaticoReal(f) {
  const st = await fsp.stat(f), firma = `${st.size}|${st.mtimeMs}`, m = estaticos.get(f); if (m && m.firma === firma) return m;
  const bytes = await fsp.readFile(f), x = { firma, bytes, etag: marca(bytes) }; estaticos.set(f, x); return x; }
/* Acceso privado: evita DNS rebinding y CSRF. Los programas nativos siguen sin necesitar Origin.
   X-Forwarded-* solo se acepta de un proxy local (Tailscale Serve). Para un alias propio use TV_HOSTS_PERMITIDOS. */
const NOMBRE_PC=os.hostname().toLowerCase().replace(/\.$/,'');
const ALIAS_HOST=new Set(String(E.TV_HOSTS_PERMITIDOS||'').toLowerCase().split(/[;,]/).map(x=>x.trim()).filter(Boolean));
function autoridad(v,proto='http:'){
  if(typeof v!=='string'||!v||/[\s@/\\?#,]/.test(v))return null;
  try{const x=new URL(proto+'//'+v);return {host:x.host.toLowerCase(),nombre:x.hostname.toLowerCase().replace(/^\[|\]$/g,'').replace(/\.$/,'')}}catch{return null}
}
function ipPrivada(h){
  if(!h)return false;
  if(h.startsWith('::ffff:'))h=h.slice(7);
  if(net.isIP(h)===4){const [a,b]=h.split('.').map(Number);return a===127||a===10||a===192&&b===168||a===172&&b>=16&&b<=31||a===100&&b>=64&&b<=127||a===169&&b===254}
  return net.isIP(h)===6&&(h==='::1'||/^f[cd][0-9a-f]{2}:|^fe[89ab][0-9a-f]:/i.test(h))
}
function loopback(h){return h==='::1'||/^127\./.test(h||'')||/^::ffff:127\./i.test(h||'')}
function hostPermitido(h,proxy){return !!h&&(h==='localhost'||h===NOMBRE_PC||h===NOMBRE_PC+'.local'||ALIAS_HOST.has(h)||ipPrivada(h)||proxy&&h.endsWith('.ts.net'))}
function acceso(req){
  const headers=req.headers,proxy=loopback(req.socket?.remoteAddress),directo=autoridad(headers.host);
  if(!ipPrivada(req.socket?.remoteAddress)||!directo||!hostPermitido(directo.nombre,proxy))return false;
  const proto=proxy&&headers['x-forwarded-proto']==='https'?'https:':'http:';
  const reenviado=proxy?autoridad(headers['x-forwarded-host'],proto):null;
  if(proxy&&headers['x-forwarded-host']&&(!reenviado||!hostPermitido(reenviado.nombre,true)))return false;
  const principal=reenviado||autoridad(headers.host,proto);
  const origen=headers.origin;
  const esApi=req.url.startsWith('/api/')||req.url.startsWith('/listas')||req.url.startsWith('/lib');
  if(origen){try{const o=new URL(origen);if(o.origin!==origen||o.protocol!==proto||o.host.toLowerCase()!==principal.host)return false}catch{return false}}
  if(['cross-site','same-site'].includes(headers['sec-fetch-site'])&&(esApi||req.method!=='GET'&&req.method!=='HEAD'))return false;
  return true
}
function cabecerasSeguras(res){
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  res.setHeader('Permissions-Policy','camera=(), geolocation=(), microphone=(self)');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
}
function enviar(res, code, tipo, bytes, extra) {
  if (res.headersSent || res.destroyed) return;
  res.writeHead(code, Object.assign({ 'Content-Type': tipo, 'Cache-Control': 'no-store', 'Content-Length': bytes ? bytes.length : 0 }, extra || {}));
  res.end(bytes); }
const enviarJson = (res, code, obj, extra) => enviar(res, code, JT, Buffer.from(JSON.stringify(obj)), extra);
function leerCuerpo(req, max) {
  return new Promise((ok, mal) => { const ch = []; let n = 0;
    // Si se pasa del tamaño: se deja de leer y se contesta 413 con un mensaje claro (antes se cortaba la conexion sin decir nada)
    req.on('data', c => { n += c.length; if (n > max) { ch.length = 0; req.pause(); mal(Object.assign(new Error('muy grande'), { code413: true })) } else ch.push(c) });
    req.on('end', () => ok(Buffer.concat(ch))); req.on('error', mal);req.on('aborted',()=>mal(Object.assign(new Error('cliente desconectado'),{abortado:true}))); }); }

async function atender(req, res) {
  let u; try { u = new URL(req.url.replace(/^\/{2,}/, '/'), 'http://x') } catch { return enviarJson(res, 400, { error: 'direccion no valida' }) }
  if (u.host !== 'x') return enviarJson(res, 400, { error: 'direccion no valida' });
  const p = u.pathname, m = req.method;
  if (!acceso(req)) return enviarJson(res,403,{error:'origen o dirección no permitidos'});
  let mm;
  if (p === '/api/fallas' || p.startsWith('/api/fallas/')) return fallas.atender(req, res, u, { enviarJson, enviar });
  
  // Rutas para Deezer (DEBE IR ANTES DEL P2P GENÉRICO)
  if (p.startsWith('/api/p2p/deezer/') && p !== '/api/p2p/deezer/busquedas') {
    const subPath = p.replace('/api/p2p/deezer/', '');
    
    if (subPath === 'buscar' && m === 'POST') {
      const body=json(await leerCuerpo(req,64*1024))||{};if(typeof body.query!=='string'||!body.query.trim()||body.query.length>200)return enviarJson(res,400,{error:'consulta no válida'});
      try {
        const results = await deezerApi.searchDeezer(body.query);
        return enviarJson(res, 200, { results, source: 'Deezer' });
      } catch (e) {
        return enviarJson(res, 502, { error:'El servicio Deezer no respondió correctamente' });
      }
    }
    
    if (subPath === 'descargar' && m === 'POST') {
      const body=json(await leerCuerpo(req,64*1024))||{};if(!/^[1-9]\d{0,14}$/.test(String(body.itemId))||!['track','album'].includes(body.type))return enviarJson(res,400,{error:'identificador o tipo no válido'});
      try {
        const result = await deezerApi.downloadItem(body.itemId, body.type);
        return enviarJson(res, 200, result);
      } catch (e) {
        return enviarJson(res, 502, { error:'El servicio Deezer no respondió correctamente' });
      }
    }

    if (subPath === 'servicio' && m === 'GET') {
      const available = await deezerApi.isServiceAvailable();
      return enviarJson(res, 200, { available, host: '127.0.0.1', port: 5000 });
    }
    
    return enviarJson(res, 404, { error: 'ruta deezer no encontrada' });
  }

  // ESTA LÍNEA DEBE QUEDAR DESPUÉS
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
    if (!esGuid(o.id) || typeof o.searchText!=='string' || !o.searchText.trim()) return enviarJson(res, 400, { error: 'busqueda no valida' });
    const r = nuevaBusqueda(o.id, String(o.searchText).trim().slice(0, 200), !!o.prio);
    return enviarJson(res, r.code, r.obj, r.code === 429 ? { 'Retry-After': '5' } : null); }
  if ((mm = p.match(/^\/api\/v0\/searches\/([0-9a-fA-F-]{36})(\/responses)?$/)) && m === 'GET') {
    const r = noJson(await estadoBusqueda(mm[1], !!mm[2])); return enviar(res, r.code, JT, r.bytes); }
  if (p === '/api/v0/server' && m === 'GET') { const r = noJson(await slskd('GET', '/api/v0/server')); return enviar(res, r.code, JT, r.bytes) }
  if (p === '/api/v0/transfers/downloads' && m === 'GET') { const r = await descargasPagina(), tiene = req.headers['if-none-match'];
    const c = r.etag && tiene && tiene !== r.etag && req.headers['x-cambios'] === '1' ? descargasCambios(tiene) : null;
    return c ? enviar(res, 200, JT, c, { 'X-Marca': r.etag, 'X-Sin-Marca': '1' }) : enviar(res, r.code, JT, r.bytes, r.etag ? { ETag: r.etag } : null) }
  if (/^\/api\/v0\/transfers\/downloads\/[^/]+$/.test(p) && m === 'POST') {
    const b=await leerCuerpo(req,256*1024),datos=json(b);if(!Array.isArray(datos)||!datos.length||datos.length>200||datos.some(x=>!x||typeof x.filename!=='string'||!x.filename||!Number.isSafeInteger(x.size)||x.size<0))return enviarJson(res,400,{error:'archivos no válidos'});const r=await slskd('POST',p,Buffer.from(JSON.stringify(datos.map(({filename,size})=>({filename,size}))))); return enviar(res, r.code, JT, r.bytes) }
  if (/^\/api\/v0\/transfers\/downloads\/[^/]+\/[0-9a-fA-F-]{36}$/.test(p) && m === 'DELETE') {
    const r = await slskd('DELETE', p + '?remove=true'); return enviar(res, r.code, JT, r.bytes) }
  if (p === '/lib' && m === 'GET') { const b = await biblioteca(u.searchParams.get('nuevo') === '1'); return enviar(res, 200, JT, b, { ETag: libEtag }) }
  if (p === '/listas' && m === 'GET') {
    let ns = []; try { ns = (await fsp.readdir(LISTAS, { withFileTypes: true })).filter(e => e.isFile() && path.extname(e.name).toLowerCase() === '.json').map(e => path.basename(e.name, path.extname(e.name))) } catch {}
    ns.sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' })); return enviarJson(res, 200, ns) }
  if (p.startsWith('/listas/')) {
    let name; try { name = decodeURIComponent(p.slice(8)) } catch { name = '' }
    if (!nombreOk(name)) return enviarJson(res, 400, { error: 'nombre no valido' });
    const file = path.join(LISTAS, name + '.json');
    if (m === 'GET') { const x = await leerLista(file); if (!x) return enviarJson(res, 404, { error: 'no existe' });
      if (x.mala) { log(`La lista ${name} esta dañada en el disco (${file})`); return enviarJson(res, 500, { error: `La lista ${name} está dañada en el server` }) }
      return enviar(res, 200, JT, x.bytes, { ETag: x.etag }) }
    if (m === 'POST') {
      const v = json(await leerCuerpo(req, 2 * 1024 * 1024)); if (v == null || typeof v !== 'object') return enviarJson(res, 400, { error: 'lista no valida' });
      const items = limpiarLista(v);
      await guardarLista(file, items);
      log(`Lista guardada: ${name} (${items.length})`); return enviarJson(res, 200, { ok: true, canciones: items.length }) }
    return enviarJson(res, 405, { error: 'no permitido' }); }
  if (m === 'GET' && Object.hasOwn(ESTATICOS,p)) { const f = path.join(WWW, ESTATICOS[p]), x = await estatico(f);
    if (req.headers['if-none-match'] === x.etag) { res.writeHead(304, { ETag: x.etag, 'Cache-Control': 'no-cache' }); return res.end() }
    return enviar(res, 200, TIPOS[path.extname(f)], x.bytes, { ETag: x.etag, 'Cache-Control': 'no-cache' }) }
  return enviarJson(res, 404, { error: 'no existe' }); }

let n = 0;
// Demasiado grande: lo que falta por llegar se tira sin guardarlo y, cuando termina de llegar, se contesta 413 con el motivo.
// Asi el celular alcanza a leer el mensaje (antes la conexion se cortaba sin explicacion). Mas de 64 MB o de 20 s: se corta.
function muyGrande(req,res){
  req.removeAllListeners('data');req.removeAllListeners('end');
  req.on('error',()=>{});req.pause();
  res.once('finish',()=>req.destroy());enviarJson(res,413,{error:'Eso es demasiado grande para guardarlo'},{Connection:'close'});
}
// connectionsCheckingInterval: las conexiones que no terminan de pedir se cierran a los 10 s (se revisa cada 5 s; antes cada 30 s y quedaban colgadas)
const srv = http.createServer({ connectionsCheckingInterval: 5000 }, (req, res) => {
  if (++n % 5000 === 0) log(`Atendidas ${n} peticiones (busquedas: ${activas} corriendo, ${cola.length} en cola)`);
  cabecerasSeguras(res);aligerar(req, res);
  // Lo mas grande que se acepta son 2 MB (una lista); algo mayor se rechaza antes de leerlo
  if (+req.headers['content-length'] > (req.url.split('?')[0]==='/api/ordenar/sinportada/subir'?18:3)*1048576) return muyGrande(req, res);
  atender(req, res).catch(e => {
    if(e&&e.abortado)return;
    if (e && e.code413) return muyGrande(req, res);
    log('Error: ' + (e && e.message)); try { enviarJson(res, 500, { error: 'error interno' }) } catch {} }); });
// keepAliveTimeout 65 s: la pagina pide algo cada 4 a 30 s y asi reusa la misma conexion (antes 5 s: se abria otra casi en cada pedido)
srv.requestTimeout=30e3;srv.headersTimeout=10e3;srv.keepAliveTimeout=30e3;srv.maxRequestsPerSocket=1000;
let intentos = 0;
srv.on('error', e => {
  if (e.code === 'EADDRINUSE' && ++intentos <= 20) { log(`Puerto ${PORT} ocupado, reintento (${intentos})`); setTimeout(() => srv.listen(PORT, HOST), 1500); return }
  log('SERVIDOR DETENIDO: ' + e.message); process.exit(1); });
// La copia de prueba del boton Actualizar (TV_PRUEBA=1) escucha solo en 127.0.0.1: asi Windows no pregunta por el firewall.
const HOST = E.TV_HOST || (E.TV_PRUEBA === '1' ? '127.0.0.1' : undefined);
srv.listen(PORT, HOST, () => { log(`Servidor iniciado en el puerto ${PORT} (Node ${process.version})`);
  // Revision automatica cada 2 min de que todo responda (fallas.js). La copia de prueba del boton Actualizar no revisa nada.
  if (E.TV_PRUEBA !== '1') fallas.iniciar({ soulseek: estadoSoulseek, redes: () => p2p.estadoRedes(), biblioteca: () => libFallas,
    discos: async () => { const c = await p2p.carpetas().catch(() => ({ listas: [] })); return [ROOT, ordenar.soulseek, ...c.listas.map(x => x.dir)] },
    ticovibes: E.TV_TICOVIBES_URL === undefined ? 'http://127.0.0.1:8090/' : E.TV_TICOVIBES_URL });
  // Se lee la biblioteca de una vez (T:\Music es grande): asi la pagina no espera al abrir
  const t0 = Date.now(); biblioteca().then(() => log(`Biblioteca leida: ${libArchivos} canciones en ${Math.round((Date.now() - t0) / 1000)} s`)).catch(e => log('No pude leer la biblioteca: ' + e.message)) });

// Un error inesperado se anota y el servidor sigue; servidor.ps1 lo vuelve a abrir si de verdad se cae.
process.on('uncaughtException', e => log('Error inesperado: ' + (e && e.stack || e)));
process.on('unhandledRejection', e => log('Error inesperado: ' + (e && e.stack || e)));
// Si se cierra servidor.ps1 (reinicio, vigilante, Stop-ScheduledTask), este proceso tambien se cierra y suelta el puerto.
const PADRE = +(E.TV_PADRE || 0);
if (PADRE) setInterval(() => { try { process.kill(PADRE, 0) } catch (e) { if (e.code !== 'EPERM') { log('servidor.ps1 se cerro; me cierro tambien'); process.exit(0) } } }, 1000);