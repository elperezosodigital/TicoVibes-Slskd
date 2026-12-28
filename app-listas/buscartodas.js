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

module.exports = function ({ log, root, nuevaSlsk, p2pNueva, p2pRedes, enviarJson, leerCuerpo, slskBajar, p2pBajar, deezerBajarExacta, slskd, p2pDescargas, p2pCancelar }) {
  const ARCHIVO = path.join(root, 'buscartodas.json');
  // lista -> { cola:[{k,q}], hechas:{k:{s, p:{red:id}, t}}, total, activa, t }
  // T y "hechas" no heredan nada (una lista llamada "__proto__" o "constructor" no puede dañar nada).
  // Al leer el archivo se revisa cada dato: con un archivo dañado (19 dic: un renglón en null) el servidor NO ARRANCABA,
  // y servidor.ps1 lo volvía a abrir cada 3 s sin parar. Ahora lo dañado se descarta y lo bueno sigue.
  const esObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
  const sano = j => { if (!esObj(j)) return null;
    const cola = (Array.isArray(j.cola) ? j.cola : []).filter(c => esObj(c) && typeof c.k === 'string' && typeof c.q === 'string' && c.k && c.q);
    const hechas = Object.create(null); if (esObj(j.hechas)) for (const k of Object.keys(j.hechas)) { const h = j.hechas[k]; if (esObj(h)) hechas[k] = { s: typeof h.s === 'string' ? h.s : null, p: esObj(h.p) ? h.p : {}, t: +h.t || 0 } }
    return { cola, hechas, total: Math.max(+j.total || 0, cola.length), activa: !!j.activa && cola.length > 0, t: +j.t || 0 } };
  let T = Object.create(null);
  try { const x = JSON.parse(fs.readFileSync(ARCHIVO, 'utf8')); if (esObj(x)) for (const l of Object.keys(x)) { const j = sano(x[l]); if (j) T[l] = j; else log(`Buscar las que faltan: descarto la lista ${l} del archivo guardado (estaba dañada)`) } }
  catch (e) { if (e.code !== 'ENOENT') log('Buscar las que faltan: el archivo guardado estaba dañado; empiezo de cero (' + e.message + ')') }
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

  const vista = l => { const j = T[l]; if (!esObj(j)) return { activa: false, total: 0, hechas: 0, cola: 0, canciones: {} };
    return { activa: !!j.activa, total: j.total, hechas: j.total - j.cola.length, cola: j.cola.length, canciones: j.hechas }; };

  // "Bajar varias" (y cualquier trabajo que Hernán pidió): se guarda en soulseek-movil\buscartodas-lotes.json con lo que falta,
  // así sigue aunque se cierre la app y, si el servidor se reinicia, retoma donde iba.
  const LOTES = path.join(root, 'buscartodas-lotes.json');
  const lotes = new Map();
  try { for (const x of JSON.parse(fs.readFileSync(LOTES, 'utf8')) || []) if (esObj(x) && typeof x.id === 'string') {
    if (!Array.isArray(x.fallas)) x.fallas = []; if (!Array.isArray(x.items)) { x.items = []; x.fin = true }
    x.pos = Math.max(0, +x.pos || 0); x.hechas = +x.hechas || 0; x.total = +x.total || x.items.length; x.t = +x.t || Date.now(); lotes.set(x.id, x) } } catch {}
  let guardarLotesPend = null;
  const guardarLotes = () => { if (guardarLotesPend) return; guardarLotesPend = setTimeout(() => { guardarLotesPend = null;
    for (const [k, v] of lotes) if (Date.now() - v.t > 3 * 24 * 3600e3) lotes.delete(k);
    const tmp = LOTES + '.tmp'; fs.writeFile(tmp, JSON.stringify([...lotes.values()]), e => { if (!e) fs.rename(tmp, LOTES, () => {}) }) }, 1000) };
  const vistaLote = x => ({ id: x.id, total: x.total, hechas: x.hechas, fallas: x.fallas, fin: x.fin, t: x.t });
  async function correrLote(lote) {
    while (lote.pos < lote.items.length) { const it = esObj(lote.items[lote.pos]) ? lote.items[lote.pos] : {}; let x;   // un renglón dañado cuenta como "no se pudo" y el lote sigue
      try { x = it.red === 'slsk' ? await slskBajar(String(it.u || ''), Array.isArray(it.files) ? it.files.slice(0, 200) : []) : await p2pBajar(String(it.sid || ''), String(it.k || '')) }
      catch (e) { x = { code: 502 } }
      if (x && x.code < 300) lote.hechas++; else lote.fallas.push(String(it.c || '').slice(0, 300));
      lote.pos++; guardarLotes();
      await new Promise(r => setTimeout(r, 300)) }
    lote.fin = true; lote.items = []; guardarLotes();
    log(`Bajar varias: pedidas ${lote.hechas} de ${lote.total}${lote.fallas.length ? `, ${lote.fallas.length} no se pudieron` : ''}`) }
  for (const x of lotes.values()) if (!x.fin && Array.isArray(x.items)) {
    log(`Bajar varias: sigo con el lote que iba (${x.pos} de ${x.total})`); correrLote(x).catch(e => log('Bajar varias: ' + (e && e.message))) }

  // Descarga automática de una lista desde Deezer: un trabajo por lista, persistido antes de responder.
  // Solo se pide una pista cuando artista y título coinciden; los demás quedan en fallas.
  const DEEZER_LISTAS = path.join(root, 'deezer-listas.json');
  const trabajos = new Map();
  try { for (const j of JSON.parse(fs.readFileSync(DEEZER_LISTAS, 'utf8')) || []) {
    if (!esObj(j) || typeof j.lista !== 'string' || !Array.isArray(j.items)) continue;
    j.pos = Math.min(j.items.length, Math.max(0, +j.pos || 0));
    j.pedidas = Array.isArray(j.pedidas) ? j.pedidas : [];
    j.fallas = Array.isArray(j.fallas) ? j.fallas : [];
    j.activo = !!j.activo && j.pos < j.items.length; j.fin = !j.activo;
    trabajos.set(j.lista, j);
  } } catch (e) { if (e.code !== 'ENOENT') log('Deezer listas: no pude leer el trabajo guardado (' + e.message + ')') }
  function guardarDeezer() {
    const tmp = DEEZER_LISTAS + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify([...trabajos.values()]));
    fs.renameSync(tmp, DEEZER_LISTAS);
  }
  const vistaDeezer = j => j ? ({ id:j.id, lista:j.lista, total:j.items.length, pos:j.pos, pedidas:j.pedidas,
    fallas:j.fallas, activo:j.activo, fin:j.fin, actual:j.activo && j.items[j.pos] ? j.items[j.pos].t : '' })
    : ({ total:0, pos:0, pedidas:[], fallas:[], activo:false, fin:false });
  let deezerCorriendo = false;
  async function correrDeezer() {
    if (deezerCorriendo) return;
    deezerCorriendo = true;
    try { for (;;) {
      const j = [...trabajos.values()].find(x => x.activo && x.pos < x.items.length);
      if (!j) break;
      const it = j.items[j.pos]; let r;
      try { r = await deezerBajarExacta(it.a, it.t, () => j.activo); }
      catch (e) { r = { code:502, obj:{ error:e.message } }; }
      if (!j.activo) continue;
      if (r && r.code < 300) j.pedidas.push({ k:it.k, n:String(r.nombre || (it.a + ' - ' + it.t)).slice(0, 300) });
      else j.fallas.push({ k:it.k, t:it.t, motivo:String(r?.obj?.error || 'No se pudo pedir').slice(0, 180) });
      j.pos++;
      if (j.pos >= j.items.length) { j.activo = false; j.fin = true;
        log(`Deezer lista ${j.lista}: pedidas ${j.pedidas.length} de ${j.items.length}; omitidas ${j.fallas.length}`) }
      guardarDeezer();
      await new Promise(ok => setTimeout(ok, 300));
    } } finally { deezerCorriendo = false }
  }
  setTimeout(() => correrDeezer().catch(e => log('Deezer listas: ' + e.message)), 1000).unref();

  // Trabajos de Descargas que antes hacía la página paso a paso (y se cortaban al cerrar la app): ahora los hace el servidor.
  const FALLO = /Errored|Rejected|Failed|TimedOut|Cancelled|Aborted/;
  const GUID = /^[0-9a-fA-F-]{36}$/;
  const quitar = (u, id) => slskd('DELETE', `/api/v0/transfers/downloads/${encodeURIComponent(u)}/${id}?remove=true`);
  async function limpiarHistorial(tipo) {
    const r = await slskd('GET', '/api/v0/transfers/downloads'); if (r.code !== 200) return { code: r.code, n: 0 };
    let us; try { us = JSON.parse(r.bytes.toString('utf8')) || [] } catch { us = [] }
    const sirve = st => tipo === 'fallidas' ? FALLO.test(st) : tipo === 'terminadas' ? /Succeeded/.test(st) : FALLO.test(st) || /Succeeded/.test(st);
    const v = [];
    for (const u of us) for (const d of u.directories || []) for (const f of d.files || []) if (f.id && GUID.test(f.id) && sirve(String(f.state || ''))) v.push([u.username, f.id]);
    (async () => { let ok = 0;
      for (let i = 0; i < v.length; i += 6) { const rs = await Promise.all(v.slice(i, i + 6).map(([u, id]) => quitar(u, id).catch(() => ({ code: 502 })))); ok += rs.filter(x => x.code < 300).length }
      log(`Limpiar historial (${tipo}): se quitaron ${ok} de ${v.length}`) })();
    return { code: 200, n: v.length }; }
  // Protocolo automático de Descargas (Hernán, 16 dic): que nada se quede en el limbo llenando la pantalla.
  // 1) Trabada: una descarga que no avanza en 2 horas (no bajó más bytes ni cambió de estado) se cancela sola.
  //    - Soulseek: queda "Completed, Cancelled" (fallida) con la etiqueta "Falló: 2 h sin avanzar".
  //    - qBittorrent, AirDC++ y aMule: se quita del programa (sin borrar lo ya bajado) y la canción vuelve a Faltan.
  //    No cuenta como trabado lo que espera turno en este mismo server: "Queued, Locally" de slskd, ni un torrent en la
  //    fila de qBittorrent que sí tiene semillas. Un torrent en fila sin ninguna semilla sí cuenta (no va a bajar nunca).
  // 2) Fallida: lo que falló (incluye "Aborted" de Soulseek y "Falló" de las otras redes) se quita de la lista a los 30 min.
  //    La canción ya está otra vez en Faltan, donde se busca de nuevo (o la busca sola "Buscar las que faltan").
  // Solo quita renglones y cancela: nunca borra archivos terminados. Se guarda en soulseek-movil\trabadas.json,
  // así un reinicio del servidor no vuelve a contar desde cero; si el server o slskd estuvieron apagados, ese rato no cuenta.
  const TRABADA = Math.max(0.25, +(process.env.TV_TRABADA_HORAS || 2)) * 3600e3;
  const QUITAR_FALLIDA = Math.max(5, +(process.env.TV_FALLIDA_MIN || 30)) * 60e3;
  const TRABADAS = path.join(root, 'trabadas.json');
  let visto = {};   // clave -> { b: bytes, e: estado, t: última vez que avanzó (ms) }   (Soulseek: id; otras redes: p:red:id)
  let fallo = {};   // clave -> desde cuándo se ve fallida
  let canceladas = {};   // id de Soulseek -> cuándo se canceló por trabada (para mostrar el motivo en la página)
  let ultimaRevision = 0;
  try { const x = JSON.parse(fs.readFileSync(TRABADAS, 'utf8')) || {}; const o = v => esObj(v) ? v : {};
    visto = o(x.visto); for (const k of Object.keys(visto)) if (!esObj(visto[k])) delete visto[k];
    fallo = o(x.fallo); for (const k of Object.keys(fallo)) if (typeof fallo[k] !== 'number') delete fallo[k];
    canceladas = o(x.canceladas); ultimaRevision = +x.ultima || 0 } catch {}
  const guardarTrabadas = () => { const tmp = TRABADAS + '.tmp'; fs.writeFile(tmp, JSON.stringify({ visto, fallo, canceladas, ultima: ultimaRevision }), e => { if (!e) fs.rename(tmp, TRABADAS, () => {}) }) };
  // slskd manda las fechas en UTC; si no traen zona se toman como UTC
  const msDe = s => { if (!s) return 0; const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s + 'Z'); return isFinite(t) ? t : 0 };
  const horas = ms => Math.round(ms / 360e3) / 10;
  let revisandoTrabadas = false;
  async function revisarTrabadas() {
    if (revisandoTrabadas) return; revisandoTrabadas = true;
    try {
      const r = await slskd('GET', '/api/v0/transfers/downloads');
      let us = null; if (r.code === 200) { try { us = JSON.parse(r.bytes.toString('utf8')) || [] } catch { us = null } }
      const pd = p2pDescargas ? await p2pDescargas().catch(() => null) : [];
      if (!us && !pd) return;
      const ahora = Date.now(), vivos = {}, fallas = {}, cancelar = [], quitarF = [];
      // Más de 15 min sin revisar: el reloj de cada descarga se corre ese rato
      const hueco = ultimaRevision && ahora - ultimaRevision > 15 * 60e3 ? ahora - ultimaRevision : 0;
      if (hueco) { for (const v of Object.values(visto)) v.t += hueco; for (const k of Object.keys(fallo)) fallo[k] += hueco; log(`Descargas: ${Math.round(hueco / 60e3)} min sin revisar; ese rato no cuenta`) }
      ultimaRevision = ahora;
      // Una descarga: avanza o no; desde cuándo está quieta
      const seguir = (k, b, st, desde, espera) => {
        const v = visto[k];
        const t = espera ? ahora : !v ? (b || hueco || !desde ? ahora : Math.min(ahora, desde)) : (v.b !== b || v.e !== st) ? ahora : v.t;
        vivos[k] = { b, e: st, t }; return ahora - t; };
      const marcarFallo = k => { fallas[k] = fallo[k] || ahora; return ahora - fallas[k]; };
      if (us) for (const u of us) for (const d of u.directories || []) for (const f of d.files || []) {
        if (!f.id || !GUID.test(f.id)) continue;
        const st = String(f.state || ''), b = +f.bytesTransferred || 0, n = String(f.filename || '').split(/[\\/]/).pop();
        if (FALLO.test(st)) { if (marcarFallo(f.id) >= QUITAR_FALLIDA) quitarF.push({ red: 'slsk', u: u.username, id: f.id, n }); continue }
        if (/Completed/.test(st)) continue;   // terminó bien
        const q = seguir(f.id, b, st, msDe(f.enqueuedAt) || msDe(f.requestedAt), /Locally/.test(st));
        if (q >= TRABADA) cancelar.push({ red: 'slsk', u: u.username, id: f.id, n, h: horas(q) }) }
      else for (const k of Object.keys(visto)) if (!k.startsWith('p:')) { vivos[k] = visto[k]; if (fallo[k]) fallas[k] = fallo[k] }
      if (pd) for (const x of pd) {
        if (!x || !x.red || !x.id) continue;
        const k = `p:${x.red}:${x.id}`, n = String(x.n || x.id);
        if (x.estado === 'listo') continue;
        if (x.estado === 'fallo') { if (marcarFallo(k) >= QUITAR_FALLIDA) quitarF.push({ red: x.red, id: x.id, n }); continue }
        // En la fila de qBittorrent con semillas: espera su turno (no está trabado)
        const espera = x.red === 'qbt' && /^queued/i.test(x.txt || '') && x.fuentes && x.fuentes.total > 0;
        const q = seguir(k, +x.b || 0, String(x.txt || x.estado || ''), +x.desde || 0, espera);
        if (q >= TRABADA) cancelar.push({ red: x.red, id: x.id, n, h: horas(q) }) }
      else for (const k of Object.keys(visto)) if (k.startsWith('p:')) { vivos[k] = visto[k]; if (fallo[k]) fallas[k] = fallo[k] }
      visto = vivos; fallo = fallas;
      for (const c of cancelar) {
        let ok = false, code = '';
        if (c.red === 'slsk') {
          // DELETE sin remove=true: slskd la cancela y la deja en la lista como cancelada (fallida)
          const x = await slskd('DELETE', `/api/v0/transfers/downloads/${encodeURIComponent(c.u)}/${c.id}`).catch(() => ({ code: 502 }));
          ok = x.code < 300 || x.code === 404; code = x.code;
          if (ok) { canceladas[c.id] = ahora; fallo[c.id] = ahora; log(`Descarga trabada ${c.h} h sin avanzar: cancelada y pasa a fallidas (${c.n}, de ${c.u})`) } }
        else { try { await p2pCancelar(c.red, c.id); ok = true } catch (e) { code = e && e.message }
          if (ok) log(`Descarga trabada ${c.h} h sin avanzar en ${c.red}: quitada; la canción vuelve a Faltan (${c.n})`) }
        if (ok) delete visto[c.red === 'slsk' ? c.id : `p:${c.red}:${c.id}`]; else log(`Descarga trabada: no se pudo cancelar (${code}) ${c.n}`) }
      let nq = 0;
      for (const c of quitarF) {
        let ok = false;
        if (c.red === 'slsk') { const x = await quitar(c.u, c.id).catch(() => ({ code: 502 })); ok = x.code < 300 || x.code === 404 }
        else { try { await p2pCancelar(c.red, c.id); ok = true } catch {} }
        if (ok) { nq++; delete fallo[c.red === 'slsk' ? c.id : `p:${c.red}:${c.id}`] } }
      if (nq) log(`Descargas: se quitaron ${nq} fallidas de la lista (vuelven a Faltan)`);
      for (const id of Object.keys(canceladas)) if (ahora - canceladas[id] > 3 * 24 * 3600e3) delete canceladas[id];
      guardarTrabadas();
    } finally { revisandoTrabadas = false } }
  setInterval(() => revisarTrabadas().catch(e => log('Descargas trabadas: ' + (e && e.message))), 5 * 60e3).unref();
  setTimeout(() => revisarTrabadas().catch(e => log('Descargas trabadas: ' + (e && e.message))), 60e3).unref();

  async function reintentar(u, files) {
    for (const f of files) if (GUID.test(f.id)) { try { await quitar(u, f.id) } catch {} }
    const r = await slskBajar(u, files.map(f => ({ filename: f.filename, size: f.size })));
    log(`Reintentar álbum de ${u}: ${r.code < 300 ? 'pedidas otra vez ' + files.length : 'no se pudo (' + r.code + ')'}`); return r; }

  async function atender(req, res, u) {
    const p = u.pathname, m = req.method;
    let mm; if ((mm = p.match(/^\/api\/buscartodas\/bajar\/([0-9a-f-]{36})$/)) && m === 'GET') { const x = lotes.get(mm[1]); return x ? enviarJson(res, 200, vistaLote(x)) : enviarJson(res, 404, { error: 'no existe' }) }
    if (p === '/api/buscartodas/deezer' && m === 'GET') return enviarJson(res, 200, vistaDeezer(trabajos.get(String(u.searchParams.get('lista') || ''))));
    if (p === '/api/buscartodas/trabadas' && m === 'GET') return enviarJson(res, 200, { horas: TRABADA / 3600e3, minFallida: QUITAR_FALLIDA / 60e3, canceladas: Object.keys(canceladas) });
    if (p === '/api/buscartodas/estado' && m === 'GET') return enviarJson(res, 200, vista(String(u.searchParams.get('lista') || '')));
    if (m !== 'POST') return enviarJson(res, 405, { error: 'no permitido' });
    let b; try { b = JSON.parse((await leerCuerpo(req, 1024 * 1024)).toString('utf8')) || {} } catch { b = {} }
    if (p === '/api/buscartodas/limpiar') {
      const tipo = ['fallidas', 'terminadas', 'todo'].includes(b.tipo) ? b.tipo : '';
      if (!tipo) return enviarJson(res, 400, { error: 'tipo no valido' });
      const r = await limpiarHistorial(tipo); return r.code === 200 ? enviarJson(res, 200, { n: r.n }) : enviarJson(res, 502, { error: 'slskd no respondió' }); }
    if (p === '/api/buscartodas/reintentar') {
      const u = String(b.u || '').slice(0, 100);
      const files = (Array.isArray(b.files) ? b.files : []).slice(0, 300).map(f => ({ id: String(f && f.id || ''), filename: String(f && f.filename || ''), size: +(f && f.size) || 0 })).filter(f => f.filename);
      if (!u || !files.length) return enviarJson(res, 400, { error: 'no hay canciones' });
      reintentar(u, files).catch(e => log('Reintentar álbum: ' + (e && e.message)));
      return enviarJson(res, 200, { n: files.length }); }
    const l = String(b.lista || '').slice(0, 60); if (!l) return enviarJson(res, 400, { error: 'falta la lista' });
    if (p === '/api/buscartodas/deezer/detener') {
      const j = trabajos.get(l);
      if (j && j.activo) { j.activo = false; j.fin = true; guardarDeezer(); log('Deezer lista ' + l + ': detenida') }
      return enviarJson(res, 200, vistaDeezer(j)); }
    if (p === '/api/buscartodas/deezer') {
      const raw = Array.isArray(b.canciones) ? b.canciones : [];
      if (!raw.length || raw.length > MAX_CANCIONES) return enviarJson(res, 400, { error:'lista vacía o demasiado grande' });
      const vistas = new Set(), items = raw.map(x => ({
        k:String(x?.k || '').slice(0, 300), a:String(x?.a || '').trim().slice(0, 150), t:String(x?.t || '').trim().slice(0, 150)
      })).filter(x => x.k && x.a && x.t && !vistas.has(x.k) && vistas.add(x.k));
      if (!items.length) return enviarJson(res, 400, { error:'no hay canciones válidas' });
      const previo = trabajos.get(l);
      if (previo?.activo) return enviarJson(res, 200, vistaDeezer(previo));
      const j = { id:crypto.randomUUID(), lista:l, items, pos:0, pedidas:[], fallas:[], activo:true, fin:false, t:Date.now() };
      trabajos.set(l, j);
      try { guardarDeezer() } catch (e) { trabajos.delete(l); return enviarJson(res, 500, { error:'No se pudo guardar el trabajo' }) }
      log(`Deezer lista ${l}: empieza con ${items.length} canciones`);
      correrDeezer().catch(e => log('Deezer listas: ' + e.message));
      return enviarJson(res, 200, vistaDeezer(j)); }
    if (p === '/api/buscartodas/empezar') {
      const ya = T[l] && T[l].hechas || Object.create(null), vistas = new Set();
      const cola = (Array.isArray(b.canciones) ? b.canciones : []).slice(0, MAX_CANCIONES)
        .map(x => ({ k: String(x && x.k || '').slice(0, 300), q: String(x && x.q || '').replace(/\s+/g, ' ').trim().slice(0, 150) }))
        .filter(x => x.k && x.q && !ya[x.k] && !vistas.has(x.k) && vistas.add(x.k));
      if (!cola.length) return enviarJson(res, 200, vista(l));
      T[l] = { cola, hechas: ya, total: cola.length, activa: true, t: Date.now() };
      log(`Buscar las que faltan: empieza la lista ${l} (${cola.length} canciones, 5 cada 11 s)`);
      guardar(); tanda(); return enviarJson(res, 200, vista(l)); }
    // "Bajar varias": la pagina manda de una vez las que el usuario marco y confirmo con dos toques; el servidor las pide
    // una por una aunque el celular se apague o cierre la pagina. Solo pide lo que vino en esta lista.
    if (p === '/api/buscartodas/bajar') {
      const items = (Array.isArray(b.items) ? b.items : []).filter(esObj).slice(0, MAX_CANCIONES);
      if (!items.length) return enviarJson(res, 400, { error: 'no hay canciones' });
      const id = crypto.randomUUID(), lote = { id, lista: l, total: items.length, hechas: 0, fallas: [], fin: false, t: Date.now(), pos: 0, items };
      lotes.set(id, lote); guardarLotes();
      log(`Bajar varias: ${items.length} canciones marcadas (lista ${l})`);
      correrLote(lote).catch(e => log('Bajar varias: ' + (e && e.message)));
      return enviarJson(res, 200, vistaLote(lote)); }
    if (p === '/api/buscartodas/detener') {
      if (T[l] && T[l].activa) { T[l].activa = false; T[l].cola = []; log(`Buscar las que faltan: detenida la lista ${l}`); guardar() }
      return enviarJson(res, 200, vista(l)); }
    return enviarJson(res, 404, { error: 'no existe' }); }

  return { atender, quitarSlsk: quitar };
};
