// Registro de fallas (Hernán, 20 dic: "agrega un log al sistema que me diga qué falla, en general").
// Todo corre en el server, aunque la página esté cerrada:
// 1) Cada línea que el sistema escribe en servidor.log pasa por aquí; las que dicen que algo falló se guardan en fallas.json,
//    agrupadas (la misma falla repetida suma "veces" en vez de llenar la lista) y con la parte del sistema a la que pertenecen.
// 2) Al arrancar se leen las líneas que escribieron servidor.ps1 y el vigilante mientras Node estaba cerrado (Node se cerró, clave rota...).
// 3) Cada 2 minutos se revisa por sí solo que Soulseek, las otras redes, la biblioteca, el espacio en disco y la app TicoVibes respondan.
//    Si algo deja de responder dos revisiones seguidas, queda como falla "ahora"; cuando vuelve, queda como "se arregló".
// Solo anota y muestra. No arregla, no reinicia ni borra nada.
'use strict';
const fs = require('fs'), fsp = fs.promises, path = require('path'), http = require('http');

const CADA = 2 * 60e3;             // revisión automática
const PRIMERA = 90e3;              // la primera, 90 s después de arrancar (tras reiniciar Windows los programas tardan en abrir)
const SEGUIDAS = 2;                // fallas seguidas antes de anotarla (un tropiezo de un momento no cuenta)
const MAX = 400;                   // fallas guardadas como máximo
const DIAS = 30;                   // lo arreglado o visto se borra a los 30 días
const POCO_ESPACIO = +(process.env.TV_POCO_ESPACIO_GB || 5) * 1e9;

// Parte del sistema, según cómo empieza o qué dice la línea del registro (el orden importa)
const PARTES = [
  [/^Descarga trabada|^Descargas[: ]|^Reintentar álbum/, 'Descargas'],
  [/slskd|Soulseek|^Busqueda no aceptada/i, 'Soulseek'],
  [/airdc/i, 'AirDC++'], [/amule/i, 'aMule'], [/qbittorrent/i, 'qBittorrent'], [/prowlarr/i, 'Prowlarr'],
  [/^Vigilante|^Node se cerro|^SERVIDOR DETENIDO|^Puerto \d+ ocupado|^No encontre Node|^Error inesperado|^Error: |^Windows se reinició/, 'Página Listas y arranque'],
  [/^Ordenar/, 'Ordenar'], [/^Revisar/, 'Revisar descargas'], [/^Actualizar/, 'Actualizar la página'], [/^Cine/, 'Cine'],
  [/^Explorar/, 'Explorar usuario'], [/^Portadas/, 'Portadas'], [/^Identificar/, 'Identificar canción'], [/^Estadisticas/, 'Estadísticas'],
  [/[Bb]iblioteca/, 'Biblioteca'], [/^Bajar varias|^Buscar las que faltan|^Limpiar historial/, 'Buscar'],
  [/^Escuchar|^No era esta|^Rechazados|^Apartar/, 'Escuchar y apartar'], [/^La lista|^Lista /, 'Listas'],
  [/^Disco |espacio/, 'Disco'], [/^TicoVibes/, 'App TicoVibes']];
// Qué línea cuenta como falla
const FALLA = /no pud|no se pud|no puedo|fall[oó]\b|\berror\b|dañad|no responde|tard[oó] demasiado|DETENIDO|se cerro \(codigo (?!0\))|no respondia|solo lectura|no encontr|ocupado|no aceptada|rechaz[oó] el usuario|trabada|terminó \((?!200\))\d+\)|Windows se reinició/i;
// Líneas que dicen esas palabras pero son trabajo normal (lo que la revisión de descargas aparta, lo que Identificar no reconoce...)
const NORMAL = /^Fallas:|^Rechazados: \d|^Identificar: |^Lista guardada|^Explorar: pidiendo|^Revisar(?: \(Ordenar\))?: (?!.*(error|no se pudo|fall))|^No era esta: (?!no se pudo)/i;
// Las graves (algo está roto) van en rojo y encienden el punto del engranaje; las demás son avisos (una búsqueda o descarga que no salió)
const GRAVE = /error|DETENIDO|se cerro \(codigo|no respondia|no pude leer|no puedo abrir|solo lectura|dañad|no encontr|ocupado|no se pudo iniciar sesion|rechaz[oó] el usuario|terminó \(/i;

module.exports = function (op) {
  const ROOT = op.root, ARCH = path.join(ROOT, 'fallas.json'), LOG = path.join(ROOT, 'servidor.log');
  let log = op.log || (() => {});
  let D = { lista: [], vistoHasta: 0, hasta: 0, revisado: 0 };
  try { const x = JSON.parse(fs.readFileSync(ARCH, 'utf8').replace(/^\uFEFF/, ''));
    if (x && Array.isArray(x.lista)) D = Object.assign(D, x, { lista: x.lista.filter(f => f && typeof f === 'object' && f.k && f.parte) }) }
  catch (e) { if (e.code !== 'ENOENT') log('Fallas: el archivo fallas.json estaba dañado; empiezo de cero (' + e.message + ')') }
  const porK = new Map(D.lista.map(f => [f.k, f]));
  // Lo anotado hasta la vez anterior y la hora de este arranque: lo que esta en servidor.log entre las dos lo escribio otro (servidor.ps1, vigilante)
  const HASTA_ANTES = D.hasta || 0, ARRANQUE = Date.now() - 1000;

  let guardarT = null, guardando = Promise.resolve();
  function guardar() { if (guardarT) return; guardarT = setTimeout(() => { guardarT = null;
    guardando = guardando.then(async () => { const tmp = ARCH + '.tmp';
      try { await fsp.writeFile(tmp, JSON.stringify(D), 'utf8'); await fsp.rename(tmp, ARCH) } catch (e) { /* se intenta en la siguiente */ } }) }, 3000); if (guardarT.unref) guardarT.unref() }
  function podar() {
    const viejo = Date.now() - DIAS * 864e5;
    D.lista = D.lista.filter(f => f.activa || f.ultima > viejo);
    if (D.lista.length > MAX) { D.lista.sort((a, b) => (b.activa - a.activa) || b.ultima - a.ultima); D.lista.length = MAX }
    porK.clear(); for (const f of D.lista) porK.set(f.k, f); }

  const parteDe = m => { for (const [re, p] of PARTES) if (re.test(m)) return p; return 'Otro' };
  // La misma falla con otro nombre de canción u otro número cuenta como la misma: se agrupa por las primeras 6 palabras sin números
  const claveDe = (parte, m) => parte + '|' + m.replace(/\d+/g, '#').replace(/[A-Za-z]:\\\S*|\/\S+\/\S*/g, '…').split(/\s+/).slice(0, 6).join(' ').toLowerCase();

  function sumar(k, parte, nivel, texto, t, extra) {
    let f = porK.get(k);
    if (!f) { f = { k, parte, nivel, texto, primera: t, ultima: t, veces: 0 }; D.lista.push(f); porK.set(k, f); if (D.lista.length > MAX + 50) podar() }
    f.veces++; f.texto = texto; if (t >= f.ultima) f.ultima = t; if (t < f.primera) f.primera = t; if (nivel === 'falla') f.nivel = 'falla';
    if (extra) Object.assign(f, extra);
    guardar(); return f; }

  // Cada línea del registro (lo llama log() de servidor.js). Tiene que ser rápido: casi todas las líneas no son fallas.
  function anotar(m, t) {
    t = t || Date.now(); if (t > D.hasta) D.hasta = t;
    m = String(m || '').replace(/\s+/g, ' ').trim();
    if (!m || !FALLA.test(m) || NORMAL.test(m)) return;
    const parte = parteDe(m), texto = m.length > 600 ? m.slice(0, 600) + '…' : m;
    sumar(claveDe(parte, m), parte, GRAVE.test(m) ? 'falla' : 'aviso', texto, t); }

  // Lo que escribieron servidor.ps1 y el vigilante mientras este proceso no corría (o la primera vez: lo de los últimos 7 días)
  async function leerAtrasado() {
    let fh; try { fh = await fsp.open(LOG, 'r') } catch { return }
    try {
      const { size } = await fh.stat(), n = Math.min(size, 1048576), b = Buffer.alloc(n);
      await fh.read(b, 0, n, size - n);
      const desde = Math.max(HASTA_ANTES, Date.now() - 7 * 864e5);
      for (const l of b.toString('utf8').split(/\r?\n/)) {
        const x = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d) (.*)$/.exec(l.replace(/^\uFEFF/, '')); if (!x) continue;
        const t = new Date(+x[1], x[2] - 1, +x[3], +x[4], +x[5], +x[6]).getTime();
        if (t > desde && t < ARRANQUE) anotar(x[7], t) }
    } catch (e) { log('Fallas: no pude leer servidor.log: ' + e.message) }
    finally { await fh.close().catch(() => {}) } }

  /* ---------- revisión automática cada 2 minutos ---------- */
  const racha = new Map();   // clave -> fallas seguidas
  function resultado(k, parte, ok, texto) {
    const f = porK.get(k);
    if (ok) { racha.delete(k);
      if (f && f.activa) { f.activa = false; f.arreglada = Date.now(); f.ultima = Date.now(); guardar(); log(`Fallas: volvió a funcionar ${parte} (${f.texto})`) }
      return }
    const n = (racha.get(k) || 0) + 1; racha.set(k, n);
    if (n < SEGUIDAS) return;
    // Mientras sigue fallando no se suma otra "vez" en cada revision: una vez = cada vez que se cayo
    if (f && f.activa) { f.ultima = Date.now(); f.texto = texto; guardar(); return }
    const g = sumar(k, parte, 'falla', texto, Date.now(), { activa: true, arreglada: 0 });
    g.desde = Date.now(); log(`Fallas: ${parte}: ${texto}`) }
  function revisarUrl(url) {
    return new Promise(ok => { let u; try { u = new URL(url) } catch { return ok(false) }
      const r = http.get({ host: u.hostname, port: u.port || 80, path: u.pathname || '/', timeout: 10000 }, res => { res.resume(); ok(true) });
      r.on('timeout', () => r.destroy(new Error('timeout'))); r.on('error', () => ok(false)); }); }
  const gb = b => (b / 1e9).toFixed(1).replace('.', ',') + ' GB';
  let revisando = false;
  async function revisar() {
    if (revisando) return; revisando = true;
    try {
      const tareas = [];
      // Soulseek (slskd)
      if (op.soulseek) tareas.push(op.soulseek().then(r => resultado('rev:soulseek', 'Soulseek', r.ok, r.texto), e => resultado('rev:soulseek', 'Soulseek', false, 'No pude revisar slskd: ' + (e && e.message))));
      // AirDC++, qBittorrent, aMule, Prowlarr: solo las que están instaladas (las que no, no son falla)
      if (op.redes) tareas.push(op.redes().then(rs => { for (const r of Array.isArray(rs) ? rs : []) { if (!r || !r.id || r.id === 'flac') continue;
        resultado('rev:red:' + r.id, r.programa || r.nombre || r.id, !r.instalado || !!r.ok, `${r.programa || r.id}: ${r.nota || 'no responde'}`) } }, () => {}));
      // Biblioteca: carpetas de música que no se pueden abrir
      if (op.biblioteca) { const b = op.biblioteca(); resultado('rev:biblioteca', 'Biblioteca', !b, b ? `No puedo abrir ${b}` : '') }
      // Espacio libre en los discos de la página, las descargas y la biblioteca
      if (op.discos && fs.statfs) tareas.push((async () => {
        const vistos = new Map();
        for (const d of await op.discos().catch(() => [])) { if (!d) continue;
          const unidad = /^[A-Za-z]:/.test(d) ? d.slice(0, 2).toUpperCase() : path.parse(path.resolve(d)).root; if (vistos.has(unidad)) continue;
          try { const s = await fsp.statfs(d); vistos.set(unidad, s.bavail * s.bsize) } catch { /* carpeta que no existe: eso lo dice la biblioteca o la red */ } }
        for (const [u, libre] of vistos) resultado('rev:disco:' + u, 'Disco', libre >= POCO_ESPACIO, `Disco ${u}: queda poco espacio (${gb(libre)} libres)`) })());
      // La app TicoVibes (puerto 8090)
      if (op.ticovibes) tareas.push(revisarUrl(op.ticovibes).then(ok => resultado('rev:ticovibes', 'App TicoVibes', ok, `TicoVibes no responde en ${op.ticovibes}`)));
      await Promise.all(tareas);
      D.revisado = Date.now(); guardar();
    } catch (e) { log('Fallas: la revisión automática falló: ' + (e && e.message)) }
    finally { revisando = false } }

  function iniciar(mas) {
    Object.assign(op, mas || {});
    leerAtrasado().then(() => {
      // Windows se reinició hace poco (apagón, actualizaciones): se anota para saber por qué todo arrancó de nuevo
      const up = require('os').uptime(); if (up < 15 * 60) { const t = Date.now() - up * 1000;
        if (!D.lista.some(f => f.parte === 'Página Listas y arranque' && /^Windows se reinició/.test(f.texto) && Math.abs(f.ultima - t) < 30 * 60e3))
          sumar('arranque:windows', 'Página Listas y arranque', 'aviso', `Windows se reinició (a las ${new Date(t).toLocaleTimeString('es-CR', { hour: 'numeric', minute: '2-digit' })})`, t) }
      podar(); guardar(); });
    setTimeout(revisar, PRIMERA).unref(); setInterval(revisar, CADA).unref(); }

  /* ---------- para la página ---------- */
  const graveNueva = f => f.nivel === 'falla' && (f.activa || f.ultima > D.vistoHasta);
  function resumen() { let activas = 0, nuevas = 0;
    for (const f of D.lista) { if (f.activa) activas++; if (graveNueva(f)) nuevas++ }
    return { activas, nuevas, revisado: D.revisado }; }
  function todo() {
    const l = D.lista.slice().sort((a, b) => (b.activa ? 1 : 0) - (a.activa ? 1 : 0) || b.ultima - a.ultima).slice(0, 200)
      .map(f => ({ parte: f.parte, nivel: f.nivel, texto: f.texto, primera: f.primera, ultima: f.ultima, veces: f.veces, activa: !!f.activa, desde: f.desde || 0, arreglada: f.arreglada || 0, nueva: f.ultima > D.vistoHasta }));
    return Object.assign(resumen(), { lista: l, vistoHasta: D.vistoHasta }); }
  const fecha = t => { const d = new Date(t), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}` };
  function texto() {
    const x = todo(), L = [`Registro de fallas de TicoVibes Listas (${fecha(Date.now())})`, `Fallando ahora: ${x.activas}`, ''];
    for (const f of x.lista) L.push(`${f.activa ? '[AHORA] ' : f.arreglada ? '[ARREGLADA] ' : ''}${f.nivel === 'falla' ? 'FALLA' : 'aviso'} · ${f.parte} · ${f.veces} ${f.veces === 1 ? 'vez' : 'veces'} · primera ${fecha(f.primera)} · última ${fecha(f.ultima)}\n  ${f.texto}`);
    if (!x.lista.length) L.push('No hay fallas anotadas.');
    return L.join('\n') + '\n'; }
  async function atender(req, res, u, { enviarJson, enviar }) {
    const p = u.pathname, m = req.method;
    if (p === '/api/fallas' && m === 'GET') return enviarJson(res, 200, todo());
    if (p === '/api/fallas/resumen' && m === 'GET') return enviarJson(res, 200, resumen());
    if (p === '/api/fallas/texto' && m === 'GET') return enviar(res, 200, 'text/plain; charset=utf-8', Buffer.from(texto()));
    if (p === '/api/fallas/vistas' && m === 'POST') {
      if (req.headers['x-ticovibes'] !== '1') return enviarJson(res, 403, { error: 'falta la marca de la página' });
      req.resume(); D.vistoHasta = Date.now(); guardar(); return enviarJson(res, 200, resumen()) }
    if (p === '/api/fallas/revisar' && m === 'POST') {
      if (req.headers['x-ticovibes'] !== '1') return enviarJson(res, 403, { error: 'falta la marca de la página' });
      req.resume(); await revisar(); return enviarJson(res, 200, todo()) }
    return enviarJson(res, 404, { error: 'no existe' }); }

  return { anotar, iniciar, atender, revisar, usarLog: f => { log = f }, _datos: () => D };
};
