// Explorar los archivos que comparte un usuario de Soulseek, desde un resultado de Buscar. Bajo /api/explorar
// SOLO MIRA: pide a slskd la lista de carpetas del usuario (GET /api/v0/users/{u}/browse y su /browse/status).
// No descarga nada: para bajar, la pagina usa la misma ruta de siempre (POST /api/v0/transfers/downloads/{u}) y con dos toques.
'use strict';
module.exports = ({ log, slskd, enviarJson }) => {
  const AUDIO = /\.(flac|wav|mp3|m4a|aiff?|alac|ogg|opus|aac|ape|wv|wma)$/i;
  const LL = /^(flac|wav|aif|aiff|alac|ape|wv)$/;
  const RECORDAR = 15 * 60e3;   // la lista de un usuario se recuerda 15 minutos
  const ESPERA = 4 * 60e3;      // un usuario con muchisimos archivos puede tardar; mas de 4 minutos se da por fallido
  const MAX_USUARIOS = 4;       // en memoria a la vez (los mas viejos se olvidan)
  const MAX_A_LA_VEZ = 2;       // exploraciones corriendo a la vez
  const MAX_CARPETAS = 20000;
  const mem = new Map();        // usuario -> { estado: 'buscando'|'listo'|'error', t, prog, error, sep, carpetas: [{ d, fs: [[nombre, tam, ext, br, bd, sr, dur]] }] }
  const json = b => { try { return JSON.parse(b.toString('utf8')) } catch { return null } };
  const corriendo = () => [...mem.values()].filter(x => x.estado === 'buscando').length;
  const valido = u => typeof u === 'string' && u.length >= 1 && u.length <= 100 && !/[\u0000-\u001f\u007f]/.test(u);

  function olvidar() {
    for (const [k, v] of mem) if (v.estado !== 'buscando' && Date.now() - v.t > RECORDAR) mem.delete(k);
    while (mem.size > MAX_USUARIOS) { const k = [...mem.keys()].find(k => mem.get(k).estado !== 'buscando'); if (k === undefined) break; mem.delete(k) } }

  function compactar(o) {
    const dirs = Array.isArray(o && o.directories) ? o.directories : [];
    let sep = '\\';
    for (const d of dirs) { const n = String(d && d.name || ''); if (n.includes('\\')) { sep = '\\'; break } if (n.includes('/')) { sep = '/'; break } }
    const carpetas = [];
    for (const d of dirs) {
      if (carpetas.length >= MAX_CARPETAS) break;
      const fs = [];
      for (const f of Array.isArray(d && d.files) ? d.files : []) {
        const n = String(f && f.filename || ''); if (!AUDIO.test(n)) continue;
        const nombre = n.split(/[\\/]/).pop(), ext = nombre.split('.').pop().toLowerCase();
        fs.push([nombre, +f.size || 0, ext, +f.bitRate || 0, +f.bitDepth || 0, +f.sampleRate || 0, +f.length || 0]); }
      if (fs.length) { fs.sort((a, b) => a[0].localeCompare(b[0], 'es', { numeric: true })); carpetas.push({ d: String(d.name), fs }) } }
    carpetas.sort((a, b) => a.d.localeCompare(b.d, 'es', { numeric: true, sensitivity: 'base' }));
    return { sep, carpetas, bloqueadas: Array.isArray(o && o.lockedDirectories) ? o.lockedDirectories.length : 0, cortado: dirs.length > MAX_CARPETAS }; }

  async function explorar(u) {
    const x = { estado: 'buscando', t: Date.now(), prog: 0 }; mem.set(u, x);
    log(`Explorar: pidiendo la lista de archivos de ${u}`);
    const r = await slskd('GET', `/api/v0/users/${encodeURIComponent(u)}/browse`, null, ESPERA);
    if (mem.get(u) !== x) return;
    if (r.code === 200) {
      const o = json(r.bytes);
      if (!o) { Object.assign(x, { estado: 'error', error: 'La respuesta de slskd no se pudo leer', t: Date.now() }); return }
      Object.assign(x, compactar(o), { estado: 'listo', t: Date.now(), prog: 100 });
      log(`Explorar: ${u} comparte ${x.carpetas.length} carpetas con musica`); return }
    const e = json(r.bytes);
    const txt = r.code === 404 ? 'El usuario no está conectado o no deja ver sus archivos'
      : r.code === 502 && e && /tardo/.test(e.error || '') ? 'El usuario tardó demasiado en mandar su lista'
      : (e && e.error) || `slskd respondió ${r.code}`;
    Object.assign(x, { estado: 'error', error: txt, t: Date.now() });
    log(`Explorar: no se pudo ver ${u} (${r.code})`); }

  function resumen(c, sep) {
    let size = 0, dur = 0, todasDur = true, ll = true, bd = 99, sr = 1e9; const exts = new Set();
    for (const f of c.fs) { size += f[1]; if (f[6] > 0) dur += f[6]; else todasDur = false; exts.add(f[2]); if (!LL.test(f[2])) ll = false; bd = Math.min(bd, f[4] || 0); sr = Math.min(sr, f[5] || 0) }
    const ps = c.d.split(sep);
    return { d: c.d, n: ps.pop(), padre: ps.join(sep), k: c.fs.length, size, dur: todasDur ? dur : 0, ext: exts.size === 1 ? [...exts][0] : [...exts].join('/'), ll, bd: ll ? bd : 0, sr: ll ? sr : 0 }; }

  async function atender(req, res, url) {
    if (req.method !== 'GET') return enviarJson(res, 405, { error: 'no permitido' });
    const u = url.searchParams.get('u');
    if (!valido(u)) return enviarJson(res, 400, { error: 'usuario no valido' });
    olvidar();
    let x = mem.get(u);
    if (url.pathname === '/api/explorar/carpeta') {
      const d = url.searchParams.get('d') || '';
      if (!x || x.estado !== 'listo') return enviarJson(res, 404, { error: 'Vuelva a abrir los archivos del usuario' });
      const c = x.carpetas.find(c => c.d === d);
      if (!c) return enviarJson(res, 404, { error: 'Esa carpeta ya no está' });
      return enviarJson(res, 200, { d: c.d, sep: x.sep, fs: c.fs.map(f => ({ n: f[0], size: f[1], ext: f[2], br: f[3], bd: f[4], sr: f[5], len: f[6], ll: LL.test(f[2]) })) }); }
    if (url.pathname !== '/api/explorar') return enviarJson(res, 404, { error: 'no existe' });
    if (url.searchParams.get('otra') === '1' && x && x.estado !== 'buscando') { mem.delete(u); x = null }
    if (!x) {
      if (corriendo() >= MAX_A_LA_VEZ) return enviarJson(res, 429, { error: 'Ya está viendo los archivos de otros usuarios; espere un momento' }, { 'Retry-After': '5' });
      explorar(u).catch(e => { const y = mem.get(u); if (y && y.estado === 'buscando') Object.assign(y, { estado: 'error', error: 'error interno', t: Date.now() }); log('Explorar: ' + (e && e.message)) });
      x = mem.get(u); }
    if (x.estado === 'buscando') {
      const s = await slskd('GET', `/api/v0/users/${encodeURIComponent(u)}/browse/status`);
      const o = s.code === 200 && json(s.bytes);
      if (o && typeof o.percentComplete === 'number') x.prog = Math.max(0, Math.min(99, Math.round(o.percentComplete)));
      return enviarJson(res, 200, { u, estado: 'buscando', prog: x.prog, seg: Math.round((Date.now() - x.t) / 1000) }); }
    if (x.estado === 'error') return enviarJson(res, 200, { u, estado: 'error', error: x.error });
    return enviarJson(res, 200, { u, estado: 'listo', sep: x.sep, bloqueadas: x.bloqueadas, cortado: x.cortado, carpetas: x.carpetas.map(c => resumen(c, x.sep)) }); }

  return { atender }; };
