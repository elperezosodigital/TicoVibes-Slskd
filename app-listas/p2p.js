// TicoVibes Listas - otras redes ademas de Soulseek: AirDC++ (Direct Connect), qBittorrent (BitTorrent) y aMule (eD2k/Kad).
// La pagina busca aqui con /api/p2p/... y este archivo habla con cada programa en el mismo server (127.0.0.1).
// Igual que con slskd: las busquedas van en COLA (pocas a la vez y con pausa), se recuerdan 6 horas,
// y NO se descarga nada solo: solo sale una descarga cuando usted la escoge en la pagina.
// Solo se puede descargar un resultado que salio en una busqueda (la pagina no puede mandar enlaces propios).
'use strict';
const http = require('http'), crypto = require('crypto'), fs = require('fs'), path = require('path');
// Las conexiones con cada programa se reusan (antes se abria una nueva en cada pedido)
const AGENTE = new http.Agent({ keepAlive: true, keepAliveMsecs: 15000, maxSockets: 16, maxFreeSockets: 4 });

const E = process.env;
const ESPERA = 12000;              // tiempo maximo de cada llamada a un programa
const RECORDAR = 6 * 3600e3;       // misma busqueda en menos de 6 horas: se reusan los resultados
const MAX_COLA = 100;              // busquedas esperando por red
const MAX_BUSQUEDAS=12000; // límite de memoria, no se desalojan búsquedas activas
const MAX_RES = 150;               // resultados que se guardan por busqueda
// Que se busca: musica (Listas y Buscar) o video (pestaña Cine). Solo qBittorrent y Prowlarr buscan video.
const CATS = { musica: { qbt: 'music', prowlarr: '3000' }, peliculas: { qbt: 'movies', prowlarr: '2000' }, series: { qbt: 'tv', prowlarr: '5000' } };
const AUD = ['flac', 'wav', 'aiff', 'aif', 'alac', 'ape', 'mp3', 'm4a', 'aac', 'ogg', 'opus', 'wma'];
const LL = ['flac', 'wav', 'aiff', 'aif', 'alac', 'ape'];

let log = () => {};
const espera = ms => new Promise(r => setTimeout(r, ms));
const json = b => { try { return JSON.parse(Buffer.isBuffer(b) ? b.toString('utf8') : b) } catch { return null } };
const clave = t => String(t || '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
const extDe = n => { const m = /\.([a-z0-9]{2,5})$/i.exec(n || ''); return m ? m[1].toLowerCase() : '' };
const llEnNombre = n => /\b(flac|lossless|alac|wav|24[ -]?bit|hi-?res)\b/i.test(n || '');

/* ---------- llamada HTTP generica ---------- */
function pedir(base, method, p, { body, headers = {}, tipo, espera: limite = ESPERA } = {}, intento = 0) {
  return new Promise(res => {
    const b = body == null ? null : Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const h = Object.assign({ Accept: 'application/json' }, b ? { 'Content-Type': tipo || 'application/json; charset=utf-8', 'Content-Length': b.length } : {}, headers);
    const r = http.request({ host: base.hostname, port: base.port || 80, path: base.pathname.replace(/\/$/, '') + p, method, headers: h, timeout: limite, agent: AGENTE }, resp => {
      const ch=[];let n=0;resp.on('data',c=>{n+=c.length;if(n>16*1048576){resp.destroy(new Error('respuesta demasiado grande'));return}ch.push(c)});
      resp.on('end', () => res({ code: resp.statusCode, bytes: Buffer.concat(ch), headers: resp.headers }));
      resp.on('error', () => res({ code: 502, bytes: Buffer.alloc(0), headers: {} })); });
    const plazo=setTimeout(()=>r.destroy(new Error('timeout')),limite);r.once('close',()=>clearTimeout(plazo));
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', e => {
      // conexion reusada que el programa ya habia cerrado: se pide otra vez por una nueva
      if (method==='GET' && r.reusedSocket && e.code === 'ECONNRESET' && intento === 0) return res(pedir(base, method, p, { body: b, headers, tipo, espera: limite }, 1));
      res({ code: e.message === 'timeout' ? 504 : 503, bytes: Buffer.alloc(0), headers: {} }) });
    if (b) r.write(b); r.end(); }); }
const form = o => Object.entries(o).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
function multipart(campos) {
  const lim = '----tv' + crypto.randomBytes(8).toString('hex');
  const partes = Object.entries(campos).map(([k, v]) => `--${lim}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`);
  return { body: Buffer.from(partes.join('') + `--${lim}--\r\n`), tipo: 'multipart/form-data; boundary=' + lim }; }
class ErrorRed extends Error { constructor(m, code) { super(m); this.code = code } }
// 503 = no se pudo conectar (programa cerrado o arrancando); 504 = se conecto pero tardo mas que el limite
const caido = (nombre, r) => new ErrorRed(r.code === 503 ? `${nombre} no responde (¿esta abierto?)` : r.code === 504 ? `${nombre} tardo demasiado en contestar` : r.code === 401 || r.code === 403 ? `${nombre} rechazo el usuario o la clave` : `${nombre} respondio con error ${r.code}`, r.code);

// Hash (btih) de un magnet, en hexadecimal. Si es un enlace de Prowlarr en este server (redirige al magnet), se pregunta a donde va.
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function btih(magnet) {
  const m = /xt=urn:btih:([0-9a-z]+)/i.exec(magnet || ''); if (!m) return '';
  let v = m[1].toUpperCase(); if (/^[0-9A-F]{40}$/.test(v)) return v.toLowerCase();
  if (!/^[A-Z2-7]{32}$/.test(v)) return '';
  let bits = ''; for (const c of v) bits += B32.indexOf(c).toString(2).padStart(5, '0');
  return bits.match(/.{4}/g).map(b => parseInt(b, 2).toString(16)).join(''); }
async function hashDe(url) {
  if (/^magnet:/i.test(url)) return btih(url);
  let u; try { u = new URL(url) } catch { return '' }
  if (u.protocol !== 'http:' || !/^(127\.0\.0\.1|localhost)$/.test(u.hostname)) return '';
  const r = await pedir(new URL(u.origin), 'GET', u.pathname + u.search, { headers: { Accept: '*/*' } });
  const loc = String((r.headers && r.headers.location) || '');
  return r.code >= 300 && r.code < 400 ? btih(loc) : ''; }

/* ---------- AirDC++ (Direct Connect) ---------- */
const airdc = {
  id: 'airdc', nombre: 'DC++', programa: 'AirDC++',
  base: new URL(E.TV_AIRDC || 'http://127.0.0.1:5600/api/v1'),
  activas: 1, pausa: 6000,                 // los hubs echan a quien busca mucho; AirDC++ ademas tiene su propia fila
  auth: E.TV_AIRDC_USER ? 'Basic ' + Buffer.from(`${E.TV_AIRDC_USER}:${E.TV_AIRDC_PASS || ''}`).toString('base64') : '',
  configurado() { return !!this.auth },
  async api(method, p, body) {
    const r = await pedir(this.base, method, p, { body, headers: { Authorization: this.auth } });
    if (r.code >= 300) throw caido(this.programa, r);
    return r.bytes.length ? json(r.bytes) : null; },
  async estado() {
    const hubs = (await this.api('GET', '/hubs')) || [];
    const con = hubs.filter(h => h && h.connect_state && h.connect_state.id === 'connected').length;
    return con ? { ok: true, nota: `${con} hub${con > 1 ? 's' : ''}` } : { ok: false, nota: 'AirDC++ no esta conectado a ningun hub' }; },
  async buscar(b) {
    const inst = await this.api('POST', '/search', { expiration: 90, owner_suffix: 'ticovibes' });
    b.ctx = { inst: inst.id };
    await this.api('POST', `/search/${inst.id}/hub_search`, { query: { pattern: b.q }, priority: 3 });
    const t0 = Date.now(); let quieto = 0, n = -1;
    while (Date.now() - t0 < 60e3) {
      await espera(2500);
      const s = await this.api('GET', `/search/${inst.id}`);
      if (!s) break;
      b.estado = s.queued_count > 0 ? 'cola_red' : 'buscando';
      if (s.result_count !== n) { n = s.result_count; quieto = 0; b.res = this.normalizar(await this.api('GET', `/search/${inst.id}/results/0/200`), inst.id) } else quieto++;
      // terminado: ya se mandaron todas y pasaron 12 s sin resultados nuevos
      if (s.queued_count === 0 && s.searches_sent_ago > 12000 && quieto >= 2) break; }
    b.res = this.normalizar(await this.api('GET', `/search/${inst.id}/results/0/200`), inst.id); },
  normalizar(rs, inst) {
    const out = [];
    for (const r of rs || []) {
      const carpeta = r.type && r.type.id === 'directory', ext = carpeta ? '' : extDe(r.name);
      if (!carpeta && !AUD.includes(ext)) continue;
      out.push({ k: `${inst}:${r.id}`, n: r.name, dir: String(r.path || '').split('/').filter(Boolean).slice(-2, -1)[0] || '', size: r.size || 0, ext,
        ll: LL.includes(ext) || (carpeta && llEnNombre(r.path)), carpeta, fuentes: r.hits || (r.users && r.users.count) || 1,
        libre: !!(r.slots && r.slots.free > 0) }); }
    return out; },
  async descargar(r) {
    const [inst, rid] = r.k.split(':');
    try { const o = await this.api('POST', `/search/${inst}/results/${encodeURIComponent(rid)}/download`, {}); return o || {} }
    catch (e) { if (e.code === 404) throw new ErrorRed('Esa busqueda ya vencio en AirDC++; busque de nuevo', 404); throw e } },
  async descargas() {
    const bs = (await this.api('GET', '/queue/bundles/0/100')) || [];
    return bs.map(x => ({ red: this.id, id: String(x.id), n: x.name, size: x.size || 0, pct: x.size ? Math.round(100 * (x.downloaded_bytes || 0) / x.size) : 0,
      b: x.downloaded_bytes || 0, desde: x.time_added > 0 ? x.time_added * 1000 : 0,
      estado: x.status && (x.status.completed || x.status.downloaded) ? 'listo' : x.status && x.status.failed ? 'fallo' : (x.speed > 0 ? 'bajando' : 'cola'),
      txt: x.status && x.status.str || '', vel: x.speed > 0 ? x.speed : 0,
      fuentes: x.sources && typeof x.sources === 'object' ? { conectadas: x.sources.online | 0, total: x.sources.total | 0 } : null })); },
  // Carpeta donde AirDC++ deja lo terminado (y la de lo que va a medias, que no se toca)
  async carpetas() { const o = await this.api('POST', '/settings/get', { keys: ['download_directory', 'temp_download_directory'] }) || {};
    const v = k => Array.isArray(o) ? (o.find(x => x && x.key === k) || {}).value : (o[k] && typeof o[k] === 'object' ? o[k].value : o[k]);
    return { listas: [v('download_directory')], temp: [v('temp_download_directory')] } },
  // Quita el paquete de la fila de AirDC++ (lo ya terminado se queda en disco)
  async cancelar(id) { if (!/^\d+$/.test(id)) throw new ErrorRed('descarga no valida', 400); await this.api('POST', `/queue/bundles/${id}/remove`, { remove_finished: false }) },
};

/* ---------- qBittorrent (BitTorrent) ---------- */
const qbt = {
  id: 'qbt', nombre: 'Torrents', programa: 'qBittorrent',
  base: new URL(E.TV_QBT || 'http://127.0.0.1:8095/api/v2'),
  activas: 2, pausa: 2000,                 // qBittorrent permite hasta 5 busquedas a la vez
  user: E.TV_QBT_USER || '', pass: E.TV_QBT_PASS || '', sid: '', cat: 'TicoVibes', catLista: false,
  configurado() { return true },          // desde 127.0.0.1 no pide clave (lo deja asi instalar-qbittorrent.ps1)
  async api(method, p, { body, tipo, crudo } = {}) {
    for (let i = 0; i < 2; i++) {
      const r = await pedir(this.base, method, p, { body, tipo, headers: this.sid ? { Cookie: 'SID=' + this.sid } : {} });
      if (r.code === 403 && i === 0 && this.user) { await this.login(); continue }
      if (r.code >= 300) throw caido(this.programa, r);
      return crudo ? r.bytes.toString('utf8') : (r.bytes.length ? json(r.bytes) : null); } },
  async login() {
    const r = await pedir(this.base, 'POST', '/auth/login', { body: form({ username: this.user, password: this.pass }), tipo: 'application/x-www-form-urlencoded' });
    const m = /SID=([^;]+)/.exec([].concat(r.headers['set-cookie'] || []).join(';')); this.sid = m ? m[1] : ''; },
  async estado() {
    const v = await this.api('GET', '/app/version', { crudo: true });
    let pl = []; try { pl = (await this.api('GET', '/search/plugins')) || [] } catch { return { ok: false, nota: `qBittorrent ${v} sin buscador (falta Python)` } }
    const on = pl.filter(x => x.enabled).length;
    return on ? { ok: true, nota: `${on} buscador${on > 1 ? 'es' : ''}` } : { ok: false, nota: 'qBittorrent no tiene buscadores agregados' }; },
  async buscar(b) {
    const ini = await this.api('POST', '/search/start', { body: form({ pattern: b.q, plugins: 'enabled', category: CATS[b.cat || 'musica'].qbt }), tipo: 'application/x-www-form-urlencoded' });
    const id = ini && ini.id; if (id == null) throw new ErrorRed('qBittorrent no acepto la busqueda');
    b.estado = 'buscando';
    const t0 = Date.now();
    try {
      while (Date.now() - t0 < 60e3) {
        await espera(2500);
        const r = await this.api('GET', `/search/results?${form({ id, limit: 300 })}`);
        if (r) b.res = this.normalizar(r.results);
        if (!r || r.status === 'Stopped') break; }
    } finally {
      try { await this.api('POST', '/search/stop', { body: form({ id }), tipo: 'application/x-www-form-urlencoded' }) } catch {}
      try { await this.api('POST', '/search/delete', { body: form({ id }), tipo: 'application/x-www-form-urlencoded' }) } catch {} } },
  normalizar(rs) {
    const out = [];
    for (const r of rs || []) {
      if (!r || !r.fileUrl || !/^(magnet:|https?:)/i.test(r.fileUrl)) continue;
      out.push({ k: crypto.createHash('sha1').update(r.fileUrl).digest('hex').slice(0, 16), n: r.fileName, dir: String(r.siteUrl || '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/.*$/, ''),
        size: r.fileSize > 0 ? r.fileSize : 0, ext: '', ll: llEnNombre(r.fileName), carpeta: true, fuentes: r.nbSeeders > 0 ? r.nbSeeders : 0, libre: r.nbSeeders > 0,
        pares: r.nbLeechers > 0 ? r.nbLeechers : 0, sitio: r.siteUrl || '', _url: r.fileUrl, _motor: String(r.engineName || '') }); }
    out.sort((a, b) => b.fuentes - a.fuentes);
    return out; },
  // qBittorrent 5.x contesta {success_count, failure_count, pending_count} cuando agrega algo, y 409 cuando no agrega nada
  // (por ejemplo porque ya tenia ese torrent). Antes se leia la palabra "fail" de "failure_count" y se daba por fallo lo que si entro.
  async descargar(r) {
    if (!this.catLista) { try { await this.api('POST', '/torrents/createCategory', { body: form({ category: this.cat }), tipo: 'application/x-www-form-urlencoded' }) } catch {} this.catLista = true }
    const campos = { urls: r._url, category: this.cat };
    // Algunos buscadores (LimeTorrents y otros) dan la pagina web del torrent, no el torrent: ese mismo buscador de qBittorrent la abre y saca el torrent.
    if (r._motor && !/^magnet:/i.test(r._url)) campos.downloader = r._motor;
    const m = multipart(campos);
    let t;
    try { t = await this.api('POST', '/torrents/add', { body: m.body, tipo: m.tipo, crudo: true }) }
    catch (e) { if (e instanceof ErrorRed && e.code === 409) return this.yaLoTiene(r._url); throw e }
    const o = json(t);
    if (o && typeof o === 'object') { if ((o.success_count || 0) + (o.pending_count || 0) > 0) return {}; return this.yaLoTiene(r._url) }
    if (/^\s*fails/i.test(t || '')) return this.yaLoTiene(r._url);   // qBittorrent viejo
    return {}; },
  // Si qBittorrent no lo agrego, se mira si es porque ya lo tiene (mismo hash). Si no, es un fallo de verdad.
  async yaLoTiene(url) {
    const h = await hashDe(url);
    if (h) { const ts = await this.api('GET', `/torrents/info?${form({ hashes: h })}`).catch(() => null); if (Array.isArray(ts) && ts.length) return { ya: true } }
    throw new ErrorRed('qBittorrent no pudo agregar ese torrent', 409); },
  async descargas() {
    const ts = (await this.api('GET', `/torrents/info?${form({ category: this.cat })}`)) || [];
    return ts.map(x => ({ red: this.id, id: x.hash, n: x.name, size: x.size || 0, pct: Math.round(100 * (x.progress || 0)), b: x.completed || 0, desde: x.added_on > 0 ? x.added_on * 1000 : 0,
      estado: x.progress >= 1 ? 'listo' : /error|missingFiles/i.test(x.state) ? 'fallo' : /^(downloading|forcedDL)$/.test(x.state) ? 'bajando' : 'cola', txt: x.state || '',
      // semillas conectadas / semillas que hay en total; pares; velocidad; puesto en la cola de qBittorrent (priority, -1 si no hay cola)
      fuentes: { conectadas: x.num_seeds | 0, total: x.num_complete > 0 ? x.num_complete : 0, pares: x.num_leechs | 0 }, vel: x.dlspeed > 0 ? x.dlspeed : 0,
      eta: x.eta > 0 && x.eta < 8640000 ? x.eta : 0, puesto: x.state === 'queuedDL' && x.priority > 0 ? x.priority : 0 })); },
  async carpetas() { const p = await this.api('GET', '/app/preferences') || {}; let cats = {}; try { cats = await this.api('GET', '/torrents/categories') || {} } catch {}
    return { listas: [p.save_path, ...Object.values(cats).map(c => c && c.savePath)], temp: [p.temp_path_enabled ? p.temp_path : ''] } },
  // Quita el torrent de qBittorrent SIN borrar archivos (lo bajado a medias queda en Downloads\qBittorrent\incompleto)
  async cancelar(id) { if (!/^[0-9a-f]{40,64}$/i.test(id)) throw new ErrorRed('descarga no valida', 400);
    await this.api('POST', '/torrents/delete', { body: form({ hashes: id, deleteFiles: 'false' }), tipo: 'application/x-www-form-urlencoded', crudo: true }) },
};

/* ---------- aMule (eD2k y Kad) ---------- */
const amule = {
  id: 'amule', nombre: 'eMule', programa: 'aMule',
  base: new URL(E.TV_AMULE || 'http://127.0.0.1:4713/api/v1'),
  activas: 1, pausa: 4000,
  pass: E.TV_AMULE_PASS || '', token: '', loginEnCurso: null, todo: null,
  configurado() { return !!this.pass },
  async login() {
    if (!this.loginEnCurso) this.loginEnCurso = (async () => {
      const r = await pedir(this.base, 'POST', '/auth/login?include_token=true', { body: { password: this.pass } });
      const o = r.code < 300 && json(r.bytes); this.token = o && o.token || '';
      if (!this.token) log(`No se pudo entrar a aMule (codigo ${r.code})`);
    })().finally(() => { this.loginEnCurso = null });
    await this.loginEnCurso; },
  async api(method, p, body) {
    for (let i = 0; i < 2; i++) {
      if (!this.token) await this.login();
      const r = await pedir(this.base, method, p, { body, headers: this.token ? { Authorization: 'Bearer ' + this.token } : {} });
      if (r.code === 401 && i === 0) { this.token = ''; continue }
      if (r.code >= 300) { const o = json(r.bytes); const e = caido(this.programa, r); e.err = o && o.error; throw e }
      return r.bytes.length ? json(r.bytes) : null; } },
  async estado() {
    const s = await this.api('GET', '/status');
    if (!s || !s.ec_connected) return { ok: false, nota: 'aMule se esta encendiendo' };
    this.todo = !!s.search_all_supported;
    const ed = s.ed2k && s.ed2k.state === 'connected', kad = s.kad && s.kad.state === 'connected';
    return ed || kad ? { ok: true, nota: [ed && 'eD2k', kad && 'Kad'].filter(Boolean).join(' y ') } : { ok: false, nota: 'aMule no esta conectado (eD2k ni Kad)' }; },
  async buscar(b) {
    if (this.todo == null) { try { await this.estado() } catch {} }
    const ini = await this.api('POST', '/search', { query: b.q, type: this.todo ? 'all' : 'kad', file_type: 'audio' });
    const id = ini && ini.search_id; if (!id) throw new ErrorRed('aMule no acepto la busqueda');
    b.ctx = { id }; b.estado = 'buscando';
    const t0 = Date.now();
    while (Date.now() - t0 < 75e3) {
      await espera(3000);
      const r = await this.api('GET', `/search/${id}/results`);
      if (!r) break;
      b.res = this.normalizar(r.results);
      if (r.progress && r.progress.state !== 'running') break; }
    try { await this.api('POST', `/search/${id}/stop`) } catch {} },
  normalizar(rs) {
    const out = [];
    for (const r of rs || []) {
      const ext = extDe(r.name); if (!AUD.includes(ext) || !/^[0-9a-f]{32}$/i.test(r.hash || '')) continue;
      const m = r.media || {};
      out.push({ k: r.hash.toLowerCase(), n: r.name, dir: [m.artist, m.album].filter(Boolean).join(' · '), size: r.size_bytes || 0, ext, ll: LL.includes(ext),
        carpeta: false, fuentes: (r.sources && r.sources.total) || 0, libre: !!(r.sources && r.sources.complete > 0), br: m.bitrate_kilobits_per_second || 0,
        len: +(m.length_seconds || m.duration_seconds || m.length || m.duration) || 0,
        ya: !!r.already_downloaded }); }
    out.sort((a, b) => b.fuentes - a.fuentes);
    return out; },
  async descargar(r) { await this.api('POST', `/search/results/${r.k}/download`, {}); return {} },
  async descargas() {
    const o = (await this.api('GET', '/downloads?status=all')) || {};
    return (o.downloads || []).map(x => ({ red: this.id, id: String(x.hash || '').toLowerCase(), n: x.name, size: x.size_bytes || 0, pct: x.size_bytes ? Math.min(100, Math.round(100 * (x.completed_bytes || 0) / x.size_bytes)) : Math.round((x.progress && x.progress.percent) || 0),
      b: x.completed_bytes || 0,
      estado: x.status === 'completed' ? 'listo' : /erroneous|insufficient_disk/.test(x.status) ? 'fallo' : x.status === 'downloading' ? 'bajando' : 'cola', txt: x.status || '',
      fuentes: x.sources && typeof x.sources === 'object' ? { conectadas: (x.sources.transferring | 0) || (x.sources.connected | 0), total: x.sources.total | 0 } : null,
      vel: x.speed_bytes_per_second > 0 ? x.speed_bytes_per_second : 0 })); },
  async carpetas() { const p = await this.api('GET', '/preferences') || {}, d = p.directories || {}; let cats = {}; try { cats = await this.api('GET', '/categories') || {} } catch {}
    return { listas: [d.incoming_path, ...(cats.categories || []).map(c => c && c.save_path)], temp: [d.temp_path] } },
  // Cancela una descarga que NO ha terminado (aMule borra sus .part a medias; lo terminado no se toca)
  async cancelar(id) { if (!/^[0-9a-f]{32}$/i.test(id)) throw new ErrorRed('descarga no valida', 400);
    const o = (await this.api('GET', '/downloads?status=all')) || {}; const x = (o.downloads || []).find(d => String(d.hash || '').toLowerCase() === id.toLowerCase());
    if (!x) throw new ErrorRed('esa descarga ya no esta en aMule', 404);
    if (x.status === 'completed') throw new ErrorRed('esa ya termino; no se cancela', 409);
    await this.api('DELETE', `/downloads/${id}`) },
};

/* ---------- Prowlarr (buscador de torrents en los indexadores que usted agregue) ----------
   Prowlarr solo busca. La descarga que usted escoge se manda a qBittorrent (categoria TicoVibes). */
const prowlarr = {
  id: 'prowlarr', nombre: 'Prowlarr', programa: 'Prowlarr',
  base: new URL(E.TV_PROWLARR || 'http://127.0.0.1:9696/api/v1'),
  activas: 1, pausa: 3000,                 // cada busqueda pregunta a todos los indexadores a la vez
  key: E.TV_PROWLARR_KEY || '',
  configurado() { return !!this.key },
  async api(method, p, opciones = {}) {
    const r = await pedir(this.base, method, p, Object.assign({}, opciones, { headers: { 'X-Api-Key': this.key } }));
    if (r.code >= 300) throw caido(this.programa, r);
    return r.bytes.length ? json(r.bytes) : null; },
  async estado() {
    const ix = (await this.api('GET', '/indexer')) || [];
    const on = ix.filter(x => x && x.enable && (x.protocol || 'torrent') === 'torrent').length;
    return on ? { ok: true, nota: `${on} indexador${on > 1 ? 'es' : ''}` } : { ok: false, nota: 'Prowlarr no tiene indexadores de torrents agregados' }; },
  async buscar(b) {
    b.estado = 'buscando';
    // 3000 = Audio, 2000 = Peliculas, 5000 = TV. Prowlarr contesta cuando terminan todos los indexadores (puede tardar).
    // Todos a la vez tardan ~50 s (13 dic 2026, 271 resultados); se espera hasta 4 min. Si no conecta (recien encendido), se reintenta 2 veces.
    const ruta = '/search?' + form({ query: b.q, type: 'search', categories: CATS[b.cat || 'musica'].prowlarr, limit: 200 });
    for (let k = 0; ; k++) {
      try { b.res = this.normalizar(await this.api('GET', ruta, { espera: 240e3 })); return }
      catch (e) { if (!(e instanceof ErrorRed) || e.code !== 503 || k >= 2) throw e; await espera(15e3) } } },
  normalizar(rs) {
    const out = [];
    for (const r of rs || []) {
      if (!r || (r.protocol && r.protocol !== 'torrent')) continue;
      const url = [r.magnetUrl, r.downloadUrl].find(u => u && /^(magnet:|https?:)/i.test(u)); if (!url) continue;
      out.push({ k: crypto.createHash('sha1').update(String(r.guid || url)).digest('hex').slice(0, 16), n: r.title || '', dir: r.indexer || '',
        size: r.size > 0 ? r.size : 0, ext: '', ll: llEnNombre(r.title), carpeta: true, fuentes: r.seeders > 0 ? r.seeders : 0, libre: r.seeders > 0,
        pares: r.leechers > 0 ? r.leechers : 0, archivos: r.files > 0 ? r.files : 0, fecha: r.publishDate || '', sitio: r.infoUrl || '', _url: url }); }
    out.sort((a, b) => b.fuentes - a.fuentes);
    return out; },
  async descargar(r) {
    try { return await qbt.descargar(r) }
    catch (e) { if (e instanceof ErrorRed && e.code >= 500) throw new ErrorRed('Prowlarr solo busca: para bajar hay que tener qBittorrent abierto', e.code); throw e } },
  async descargas() { return [] },        // lo que se pide desde Prowlarr aparece en qBittorrent
};

// Adaptador de la interfaz P2P al servicio local de Deezer. El motor y su configuración no cambian.
const deezerApi = require('./deezer-api');
const tareasDeezer = new Map();
let archivoDeezer = '';
let configDeezer = '';
function cancionesDeezerDir() {
  if (!configDeezer) return '';
  let ini; try { ini = fs.readFileSync(configDeezer, 'utf8') } catch { return '' }
  let seccion = '';
  for (const linea of ini.split(/\r?\n/)) {
    const encabezado = linea.match(/^\s*\[([^\]]+)\]/);
    if (encabezado) { seccion = encabezado[1].toLowerCase(); continue }
    if (seccion !== 'download_dirs') continue;
    const clave = linea.match(/^\s*songs\s*=/i);
    if (clave) return linea.slice(linea.indexOf('=') + 1).trim();
  }
  return '';
}
function guardarTareasDeezer() {
  if (!archivoDeezer) return;
  try { const tmp = archivoDeezer + '.tmp'; fs.writeFileSync(tmp, JSON.stringify([...tareasDeezer.values()]));
    fs.renameSync(tmp, archivoDeezer) }
  catch (e) { log('Deezer: no se pudo guardar el estado de sus descargas (' + e.message + ')') }
}
function resultadosDeezer(raw) {
  const resultados = [], vistos = new Set();
  function recoger(valor, tipo) {
    if (Array.isArray(valor)) { for (const x of valor) recoger(x, tipo); return }
    if (!valor || typeof valor !== 'object') return;
    const id = valor.id ?? valor.itemId ?? valor.track_id ?? valor.album_id ?? valor.playlist_id;
    const t = String(valor.type || valor.itemType || tipo || 'track').toLowerCase();
    const titulo = valor.title || valor.name || valor.title_short;
    if (id != null && titulo && ['track','album','playlist'].includes(t)) {
      const k = t + ':' + String(id);
      if (vistos.has(k)) return;
      vistos.add(k);
      const artista = typeof valor.artist === 'string' ? valor.artist : (valor.artist?.name || valor.artist_name || '');
      const album = typeof valor.album === 'string' ? valor.album : (valor.album?.title || '');
      // FLAC es el formato solicitado por la configuración existente, no una medición del archivo.
      resultados.push({ k, n: artista ? artista + ' - ' + titulo : String(titulo),
        dir: album, ext: 'flac', ll: true, carpeta: t !== 'track', _artista: artista, _titulo: String(titulo),
        len: Number(valor.duration || 0) || 0, fuentes: 1, libre: true,
        _idDeezer: id, _tipoDeezer: t });
      return;
    }
    for (const [campo, tipoCampo] of [['tracks','track'],['albums','album'],['playlists','playlist'],['data',tipo],['results',tipo],['items',tipo]]) {
      if (valor[campo]) recoger(valor[campo], tipoCampo);
    }
  }
  recoger(raw);
  return resultados;
}
const deezer = {
  id: 'deezer', nombre: 'Deezer', programa: 'Deezer Downloader', activas: 1, pausa: 3000,
  configurado() { return E.TV_PRUEBA !== '1' },
  async estado() {
    const ok = await deezerApi.isServiceAvailable();
    return { ok, nota: ok ? 'Servicio local disponible' : 'Servicio local no disponible' };
  },
  async buscar(b) {
    if (!await deezerApi.isServiceAvailable()) throw new ErrorRed('Deezer no responde', 503);
    const datos = await deezerApi.searchDeezer(b.q);
    if (datos?.error) throw new ErrorRed('Deezer no pudo completar la búsqueda', 502);
    b.res = resultadosDeezer(datos);
  },
  async carpetas() { const dir = cancionesDeezerDir(); return { listas: dir ? [dir] : [], temp: [] } },
  async descargar(r) {
    const resultado = await deezerApi.downloadItem(r._idDeezer, r._tipoDeezer);
    if (!resultado || typeof resultado !== 'object' || !Object.keys(resultado).length ||
        resultado.error || resultado.success === false || resultado.ok === false ||
        ['error','failed','fallo'].includes(String(resultado.status || '').toLowerCase())) {
      throw new ErrorRed('El servicio Deezer no confirmó la solicitud', 502);
    }
    const id = String(resultado.task_id || '');
    if (!id) throw new ErrorRed('Deezer no devolvió un identificador de descarga', 502);
    tareasDeezer.set(id, { id, k:r.k, n:r.n, desde:Date.now(), estado:'cola', pct:0 });
    guardarTareasDeezer();
    return { ya: !!resultado.ya };
  },
  async descargas() {
    let cola;
    try { cola = new Map((await deezerApi.getDownloadQueue()).map(x => [x.id, x])) } catch { cola = null }
    let cambio = false;
    if (cola) for (const t of tareasDeezer.values()) {
      const x = cola.get(t.id);
      // La cola del servicio vive en memoria: al reiniciar, una tarea ausente ya no está bajando.
      const estado = !x ? (Date.now() - t.desde > 15000 && ['cola','bajando'].includes(t.estado) ? 'fallo' : t.estado)
        : x.status === 'completed' ? 'listo' : x.status === 'error' ? 'fallo'
        : x.status === 'downloading' ? 'bajando' : 'cola';
      const pct = x ? x.progress : t.pct;
      const motivo = x?.reason || (!x && estado === 'fallo' ? 'La cola de Deezer se reinició' : t.motivo);
      if (t.estado !== estado || t.pct !== pct || t.motivo !== motivo) {
        t.estado = estado; t.pct = pct; t.motivo = motivo; cambio = true;
      }
      if (estado === 'fallo') descargadas.delete('deezer|' + t.k);
    }
    if (cambio) guardarTareasDeezer();
    const recientes = new Map();
    for (const t of tareasDeezer.values()) recientes.set(t.k, t);
    const salida = [...recientes.values()].map(t => ({ id:t.id, red:'deezer', n:t.n, estado:t.estado,
      pct:t.pct, size:0, desde:t.desde, motivo:t.motivo }));
    // Los archivos terminados siguen visibles aunque el servicio haya vaciado su historial.
    const dir = cancionesDeezerDir();
    if (dir) try {
      const nombres = new Set(salida.filter(x => x.estado === 'listo').map(x => x.n.toLowerCase()));
      for (const f of fs.readdirSync(dir, { withFileTypes:true })) {
        if (!f.isFile() || !/\.(flac|wav)$/i.test(f.name)) continue;
        const ruta = path.join(dir, f.name), cab = Buffer.alloc(12);
        let fd; try { fd = fs.openSync(ruta, 'r'); fs.readSync(fd, cab, 0, 12, 0) }
        catch { continue } finally { if (fd !== undefined) fs.closeSync(fd) }
        const valido = /\.flac$/i.test(f.name) ? cab.toString('ascii',0,4) === 'fLaC'
          : cab.toString('ascii',0,4) === 'RIFF' && cab.toString('ascii',8,12) === 'WAVE';
        if (!valido) continue;
        const n = f.name.replace(/\.(flac|wav)$/i, '');
        if (nombres.has(n.toLowerCase())) continue;
        const st = fs.statSync(ruta);
        salida.push({ id:'archivo:'+f.name, red:'deezer', n, estado:'listo', pct:100,
          size:st.size, desde:st.mtimeMs });
      }
    } catch (e) { log('Deezer: no se pudo listar la carpeta de canciones (' + e.message + ')') }
    return salida;
  }
};
const REDES = { airdc, qbt, amule, prowlarr, deezer };

/* ---------- cola de busquedas (una por red) ---------- */
const busquedas = new Map();   // id -> {id, red, q, estado, res, msg, t, pos}
const porTexto = new Map();    // red|texto -> id
for (const r of Object.values(REDES)) { r.cola = []; r.corriendo = 0; r.ultimo = 0 }

function limpiar() {
  const ahora = Date.now();
  for (const [id, b] of busquedas) if (ahora - b.t > RECORDAR && ['lista','error'].includes(b.estado)) { busquedas.delete(id); if (porTexto.get(b.k) === id) porTexto.delete(b.k) } }
setInterval(limpiar, 10 * 60e3).unref();

function nueva(red, q, cat = 'musica') {
  const k = red.id + '|' + (cat === 'musica' ? '' : cat + '|') + clave(q), prev = porTexto.get(k), pb = prev && busquedas.get(prev);
  if (pb && pb.estado !== 'error' && Date.now() - pb.t < RECORDAR) return { code: 200, obj: { id: pb.id, reusada: true } };
  if(busquedas.size>=MAX_BUSQUEDAS){limpiar();if(busquedas.size>=MAX_BUSQUEDAS)return {code:429,obj:{error:'demasiadas búsquedas recientes; espere a que venzan'}}}
  if (red.cola.length >= MAX_COLA) return { code: 429, obj: { error: 'hay demasiadas busquedas esperando en ' + red.nombre } };
  const b = { id: crypto.randomUUID(), red: red.id, q, cat, k, estado: 'cola', res: [], msg: '', t: Date.now() };
  // Las de Cine las pide usted a mano: pasan delante de "Buscar las que faltan" (que puede tener la fila llena)
  busquedas.set(b.id, b); porTexto.set(k, b.id); if (cat === 'musica') red.cola.push(b.id); else red.cola.unshift(b.id); bombear(red);
  return { code: 200, obj: { id: b.id } }; }

function bombear(red) {
  while (red.corriendo < red.activas && red.cola.length && Date.now() - red.ultimo >= red.pausa) {
    const b = busquedas.get(red.cola.shift()); if (!b) continue;
    red.corriendo++; red.ultimo = Date.now(); b.estado = 'buscando'; b.t = Date.now();
    Promise.resolve().then(()=>red.buscar(b)).then(() => { b.estado = 'lista' }, e => {
      b.estado = b.res.length ? 'lista' : 'error'; b.msg = e instanceof ErrorRed ? e.message : 'Error buscando en ' + red.programa;
      log(`Busqueda en ${red.programa} fallo: ${e && e.message} (${b.q})`); })
      .finally(() => { b.t = Date.now(); b.res = b.res.slice(0, MAX_RES); red.corriendo--; bombear(red) }); } }
setInterval(() => { for (const r of Object.values(REDES)) bombear(r) }, 1000).unref();

function vista(b) {
  const red = REDES[b.red];
  if(b.vista&&['lista','error'].includes(b.estado))return b.vista;
  const x={ id: b.id, red: b.red, q: b.q, estado: b.estado === 'cola_red' ? 'buscando' : b.estado, pos: b.estado === 'cola' ? red.cola.indexOf(b.id) + 1 : 0, msg: b.msg,
    res: b.res.map(({ _url, _motor, _artista, _titulo, _idDeezer, _tipoDeezer, ...r }) => r) };
  if(['lista','error'].includes(b.estado))b.vista=x;return x; }

/* ---------- estado de las redes (se guarda 20 s) ---------- */
let estadoCache = null, estadoT = 0, estadoEnCurso = null;
async function estadoRedes() {
  if (estadoCache && Date.now() - estadoT < 20e3) return estadoCache;
  if (!estadoEnCurso) estadoEnCurso = (async () => {
    estadoCache = await Promise.all(Object.values(REDES).map(async r => {
      const base = { id: r.id, nombre: r.nombre, programa: r.programa };
      if (!r.configurado()) return Object.assign(base, { ok: false, instalado: false, nota: `Falta instalar ${r.programa} o guardar su clave` });
      try { return Object.assign(base, { instalado: true }, await r.estado()) }
      catch (e) { return Object.assign(base, { ok: false, instalado: r.id !== 'qbt' || e.code !== 503, nota: e instanceof ErrorRed ? e.message : 'Error' }) } }));
    estadoT = Date.now();
  })().finally(() => { estadoEnCurso = null });
  await estadoEnCurso; return estadoCache; }

/* ---------- rutas /api/p2p ---------- */
const JT = 'application/json; charset=utf-8';
function enviar(res, code, obj, extra) {
  if (res.headersSent || res.destroyed) return;
  const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, Object.assign({ 'Content-Type': JT, 'Cache-Control': 'no-store', 'Content-Length': b.length }, extra || {})); res.end(b); }
function leer(req, max) {
  return new Promise((ok, mal) => { const ch = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > max) { ch.length = 0; req.pause(); mal(Object.assign(new Error('muy grande'), { code413: true })) } else ch.push(c) });
    req.on('end', () => ok(Buffer.concat(ch))); req.on('error', mal);req.on('aborted',()=>mal(Object.assign(new Error('cliente desconectado'),{abortado:true}))); }); }

const descargadas = new Set(), descargando=new Map();  // red|clave ya pedidas (para no pedir dos veces la misma por un doble toque)
// Pedir la descarga de un resultado (la usa el boton de la pagina y "Bajar varias" del servidor). Solo lo que el usuario escogio.
function descargarRes(b,r){
  const dk=b.red+'|'+r.k;if(descargando.has(dk))return descargando.get(dk);
  const p=descargarResReal(b,r).finally(()=>descargando.delete(dk));descargando.set(dk,p);return p
}
async function descargarResReal(b, r) {
  const red = REDES[b.red], dk = red.id + '|' + r.k;
  if (descargadas.has(dk)) return { code: 200, obj: { ok: true, repetida: true } };
  try { const o2 = (await red.descargar(r)) || {}; descargasCache=null;if (!o2.manual) { descargadas.add(dk); if (descargadas.size > 5000) descargadas.delete(descargadas.values().next().value) } log(`${o2.manual ? 'Abierto en navegador' : o2.ya ? 'Ya estaba en' : 'Descarga pedida en'} ${red.programa}: ${r.n}`); return { code: 200, obj: { ok: true, ya: !!o2.ya, manual: !!o2.manual, preparado: !!o2.preparado } } }
  catch (e) { log(`Descarga en ${red.programa} fallo: ${e && e.message} (${r.n})`); return { code: 502, obj: { error: e instanceof ErrorRed ? e.message : 'no se pudo pedir la descarga' } } } }
const textoExacto = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
async function descargarDeezerExacta(artista, titulo, seguir = () => true) {
  const q = `${artista} ${titulo}`.replace(/\s+/g, ' ').trim().slice(0, 150);
  const limite = Date.now() + 10 * 60e3;
  let nuevaBusqueda;
  while (seguir() && Date.now() < limite) {
    nuevaBusqueda = nueva(deezer, q);
    if (nuevaBusqueda.code !== 429) break;
    await new Promise(r => setTimeout(r, 5000));
  }
  if (!seguir()) return { code:409, obj:{ error:'Proceso detenido' } };
  if (!nuevaBusqueda || nuevaBusqueda.code !== 200) return nuevaBusqueda || { code:429, obj:{ error:'Deezer tiene demasiadas búsquedas en espera' } };
  const id = nuevaBusqueda.obj.id;
  let b;
  while (seguir() && Date.now() < limite) {
    b = busquedas.get(id);
    if (!b) return { code: 404, obj: { error: 'La búsqueda de Deezer expiró' } };
    if (b.estado === 'lista' || b.estado === 'error') break;
    await new Promise(r => setTimeout(r, 2000));
  }
  if (!seguir()) return { code: 409, obj: { error: 'Proceso detenido' } };
  if (!b || b.estado !== 'lista') return { code: 502, obj: { error: b?.msg || 'Deezer no completó la búsqueda' } };
  const a = textoExacto(artista.split(/,|&| y | x /i)[0]), t = textoExacto(titulo);
  const r = b.res.find(x => x.k.startsWith('track:') && x.ext === 'flac' &&
    textoExacto(x._artista) === a && textoExacto(x._titulo) === t);
  if (!r) return { code: 404, obj: { error: 'El artista o título no coincide exactamente en Deezer' } };
  if (!seguir()) return { code: 409, obj: { error: 'Proceso detenido' } };
  const x = await descargarRes(b, r);
  return Object.assign({}, x, { nombre: r.n });
}
async function descargarPorId(sid, k) {
  const b = busquedas.get(String(sid || '')); if (!b) return { code: 404, obj: { error: 'esa busqueda ya no existe; busque de nuevo' } };
  const r = b.res.find(x => x.k === String(k || '')); if (!r) return { code: 404, obj: { error: 'ese resultado ya no esta' } };
  return descargarRes(b, r); }
// Todas las descargas de las otras redes. Una red que no responde se salta (sus descargas no se tocan).
let descargasCache=null,descargasEnCurso=null,descargasT=0;
function descargasTodas(){
  if(descargasCache&&Date.now()-descargasT<1500)return Promise.resolve(descargasCache);
  if(!descargasEnCurso)descargasEnCurso=Promise.all(Object.values(REDES).filter(r=>r.configurado()&&r.descargas).map(r=>Promise.resolve().then(()=>r.descargas()).catch(()=>[])))
    .then(xs=>{descargasT=Date.now();return descargasCache=[].concat(...xs)}).finally(()=>{descargasEnCurso=null});
  return descargasEnCurso;
}
// Para el protocolo de Descargas (buscartodas.js): quita una descarga de su programa (sin borrar lo terminado)
async function cancelar(id, did) { const red = REDES[id]; if (!red || !red.cancelar || !red.configurado()) throw new Error('esa red no deja cancelar'); await red.cancelar(String(did || ''));descargasCache=null }
async function atender(req, res, u) {
  const p = u.pathname, m = req.method; let mm;
  if (p === '/api/p2p/redes' && m === 'GET') return enviar(res, 200, await estadoRedes());
  if (p === '/api/p2p/descargas' && m === 'GET') {
    return enviar(res, 200, await descargasTodas()); }
  if (p === '/api/p2p/descargas/cancelar' && m === 'POST') {
    const o = json(await leer(req, 4096)) || {}; const red=typeof o.red==='string'&&Object.hasOwn(REDES,o.red)?REDES[o.red]:null;
    if (!red || !red.cancelar || !red.configurado()||typeof o.id!=='string'||!o.id||o.id.length>300) return enviar(res, 400, { error: 'esa red no deja cancelar' });
    try { await red.cancelar(o.id);descargasCache=null; log(`Descarga cancelada en ${red.programa}: ${String(o.n || o.id).slice(0, 200)}`); return enviar(res, 200, { ok: true }) }
    catch (e) { log(`Cancelar en ${red.programa} fallo: ${e && e.message}`); return enviar(res, e instanceof ErrorRed ? (e.code || 400) : 502, { error: e instanceof ErrorRed ? e.message : 'no se pudo cancelar' }) } }
  if ((mm = p.match(/^\/api\/p2p\/(airdc|qbt|amule|prowlarr|deezer)\/busquedas$/)) && m === 'POST') {
    const red = REDES[mm[1]]; if (!red.configurado()) return enviar(res, 409, { error: `Falta instalar ${red.programa} o guardar su clave` });
    const o = json(await leer(req, 16 * 1024)) || {}; const q = (typeof o.q==='string'?o.q:'').replace(/\s+/g, ' ').trim().slice(0, 150);
    if (!q) return enviar(res, 400, { error: 'busqueda vacia' });
    const cat = String(o.cat || 'musica'); if (!Object.hasOwn(CATS,cat) || (cat !== 'musica' && !CATS[cat][red.id])) return enviar(res, 400, { error: `${red.nombre} no busca eso` });
    const r = nueva(red, q, cat); return enviar(res, r.code, r.obj, r.code === 429 ? { 'Retry-After': '10' } : null); }
  if ((mm = p.match(/^\/api\/p2p\/busquedas\/([0-9a-f-]{36})$/)) && m === 'GET') {
    const b = busquedas.get(mm[1]); return b ? enviar(res, 200, vista(b)) : enviar(res, 404, { error: 'esa busqueda ya no existe' }); }
  if ((mm = p.match(/^\/api\/p2p\/busquedas\/([0-9a-f-]{36})\/descargar$/)) && m === 'POST') {
    const b = busquedas.get(mm[1]); if (!b) return enviar(res, 404, { error: 'esa busqueda ya no existe; busque de nuevo' });
    const o = json(await leer(req, 4096)) || {}; const r = b.res.find(x => x.k === String(o.k || ''));
    if (!r) return enviar(res, 404, { error: 'ese resultado ya no esta' });
    const x = await descargarRes(b, r); return enviar(res, x.code, x.obj); }
  return enviar(res, 404, { error: 'no existe' }); }

/* Carpetas reales de descarga de cada programa (las que usted haya puesto en su configuracion), para Ordenar y Escuchar.
   Solo lee la configuracion; se recuerda 5 minutos. */
let carpetasCache = null, carpetasT = 0;
async function carpetas() {
  if (carpetasCache && Date.now() - carpetasT < 300e3) return carpetasCache;
  const r = { listas: [], temp: [] };
  for (const red of Object.values(REDES)) {
    if (!red.carpetas || !red.configurado()) continue;
    try { const c = await red.carpetas(); for (const k of ['listas', 'temp']) for (const x of c[k] || []) if (typeof x === 'string' && /^[a-z]:[\\/]|^\//i.test(x.trim())) r[k].push({ red: red.programa, dir: x.trim() }) }
    catch (e) { /* si el programa esta apagado, se usan las carpetas de siempre */ } }
  carpetasCache = r; carpetasT = Date.now(); return r; }

module.exports = function (opciones) {
  if (opciones && opciones.log) log = opciones.log;
  if (opciones && opciones.root) {
    archivoDeezer = path.join(opciones.root, 'deezer-tareas.json');
    configDeezer = process.env.TV_DEEZER_CONFIG || path.resolve(opciones.root, '..', 'deezer', 'config.ini');
    try { for (const t of JSON.parse(fs.readFileSync(archivoDeezer, 'utf8')) || []) {
      if (!t || !t.id || !t.k || !t.n) continue;
      tareasDeezer.set(String(t.id), t); if (t.estado !== 'fallo') descargadas.add('deezer|' + t.k);
    } } catch (e) { if (e.code !== 'ENOENT') log('Deezer: no se pudo leer las tareas guardadas (' + e.message + ')') }
  }
  return { atender, REDES, carpetas, estadoRedes, descargarPorId, descargarDeezerExacta, descargasTodas, cancelar,
  estadoBusqueda: id => { const b = busquedas.get(id); return b ? { estado:b.estado, msg:b.msg } : null },
  // Para "Buscar las que faltan" en el servidor (buscartodas.js): solo BUSCA, con la misma fila de cada red
  redesListas: (todas = false) => Object.values(REDES).filter(r => r.configurado() && (todas || r.cola.length < MAX_COLA - 10)).map(r => r.id),
  nueva: (id, q) => { const red = Object.hasOwn(REDES,id)?REDES[id]:null; return red && red.configurado() ? nueva(red, q) : null } }; };
// Las claves ya se leyeron: se borran del ambiente para que no las vea ningun otro proceso.
delete E.TV_AIRDC_PASS; delete E.TV_AMULE_PASS; delete E.TV_QBT_PASS; delete E.TV_PROWLARR_KEY;
