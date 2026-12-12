// TicoVibes Listas - "Buscar las que faltan" corre en el SERVER (Hernán, 12 dic 2026):
// sigue buscando aunque el celular esté apagado o en otra app. SOLO BUSCA: nunca descarga nada.
// La página manda la lista de canciones que faltan (ella sabe cuáles ya están en la biblioteca);
// aquí se mandan en tandas de 5 cada 11 segundos a la fila de Soulseek del servidor y a las filas de las otras redes.
// Se guarda en soulseek-movil\buscartodas.json: si el servidor se reinicia, sigue donde iba.
// Solo se detiene cuando termina o cuando Hernán toca otra vez el mismo botón.
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const TANDA = 5, CADA = 11000;
const GUARDAR_HORAS = 6;            // las búsquedas viven 6 h en el servidor; después se olvidan
const MAX_CANCIONES = 3000;

module.exports = function ({ log, root, nuevaSlsk, p2pNueva, p2pRedes, enviarJson, leerCuerpo }) {
  const ARCHIVO = path.join(root, 'buscartodas.json');
  let T = {};   // lista -> { cola:[{k,q}], hechas:{k:{s, p:{red:id}, t}}, total, activa, t }
  try { T = JSON.parse(fs.readFileSync(ARCHIVO, 'utf8')) || {} } catch { T = {} }
  let guardarPend = null;
  const guardar = () => { if (guardarPend) return; guardarPend = setTimeout(() => { guardarPend = null;
    const tmp = ARCHIVO + '.tmp'; fs.writeFile(tmp, JSON.stringify(T), e => { if (!e) fs.rename(tmp, ARCHIVO, () => {}) }) }, 1000) };

  function limpiar() {
    const viejo = Date.now() - GUARDAR_HORAS * 3600e3; let cambio = false;
    for (const l of Object.keys(T)) { const j = T[l];
      for (const k of Object.keys(j.hechas || {})) if (j.hechas[k].t < viejo) { delete j.hechas[k]; cambio = true }
      if (!j.activa && !Object.keys(j.hechas || {}).length) { delete T[l]; cambio = true } }
    if (cambio) guardar(); }

  // Una tanda: 5 canciones (entre todas las listas activas, por turno) cada 11 s
  let turno = 0;
  function tanda() {
    const activas = Object.keys(T).filter(l => T[l].activa && T[l].cola.length);
    if (!activas.length) return;
    for (let n = 0; n < TANDA && activas.some(l => T[l].cola.length); ) {
      const l = activas[turno++ % activas.length], j = T[l]; if (!j.cola.length) continue;
      const c = j.cola.shift(), id = crypto.randomUUID();
      const r = nuevaSlsk(id, c.q); const h = { s: r && r.code === 200 ? id : null, p: {}, t: Date.now() };
      for (const red of p2pRedes()) { const x = p2pNueva(red, c.q); if (x && x.code === 200 && x.obj && x.obj.id) h.p[red] = x.obj.id }
      j.hechas[c.k] = h; n++;
      if (!j.cola.length) { j.activa = false; log(`Buscar las que faltan: terminó la lista ${l} (${j.total} canciones)`) } }
    guardar(); }
  setInterval(tanda, CADA).unref();
  setInterval(limpiar, 10 * 60e3).unref();
  limpiar();

  const vista = l => { const j = T[l]; if (!j) return { activa: false, total: 0, hechas: 0, cola: 0, canciones: {} };
    return { activa: !!j.activa, total: j.total, hechas: j.total - j.cola.length, cola: j.cola.length, canciones: j.hechas }; };

  async function atender(req, res, u) {
    const p = u.pathname, m = req.method;
    if (p === '/api/buscartodas/estado' && m === 'GET') return enviarJson(res, 200, vista(String(u.searchParams.get('lista') || '')));
    if (m !== 'POST') return enviarJson(res, 405, { error: 'no permitido' });
    let b; try { b = JSON.parse((await leerCuerpo(req, 1024 * 1024)).toString('utf8')) || {} } catch { b = {} }
    const l = String(b.lista || '').slice(0, 60); if (!l) return enviarJson(res, 400, { error: 'falta la lista' });
    if (p === '/api/buscartodas/empezar') {
      const ya = T[l] && T[l].hechas || {}, vistas = new Set();
      const cola = (Array.isArray(b.canciones) ? b.canciones : []).slice(0, MAX_CANCIONES)
        .map(x => ({ k: String(x && x.k || '').slice(0, 300), q: String(x && x.q || '').replace(/\s+/g, ' ').trim().slice(0, 150) }))
        .filter(x => x.k && x.q && !ya[x.k] && !vistas.has(x.k) && vistas.add(x.k));
      if (!cola.length) return enviarJson(res, 200, vista(l));
      T[l] = { cola, hechas: ya, total: cola.length, activa: true, t: Date.now() };
      log(`Buscar las que faltan: empieza la lista ${l} (${cola.length} canciones, 5 cada 11 s)`);
      guardar(); tanda(); return enviarJson(res, 200, vista(l)); }
    if (p === '/api/buscartodas/detener') {
      if (T[l] && T[l].activa) { T[l].activa = false; T[l].cola = []; log(`Buscar las que faltan: detenida la lista ${l}`); guardar() }
      return enviarJson(res, 200, vista(l)); }
    return enviarJson(res, 404, { error: 'no existe' }); }

  return { atender };
};
