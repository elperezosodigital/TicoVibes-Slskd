// Mide el servidor de TicoVibes Listas: bytes que viajan al celular y tiempo de cada pedido.
// Uso: node medir.js http://127.0.0.1:8765 [http://127.0.0.1:5031 (falso slskd, para contar sus pedidos)]
'use strict';
const http = require('http'), zlib = require('zlib');
const BASE = new URL(process.argv[2] || 'http://127.0.0.1:8765'), FALSO = process.argv[3] ? new URL(process.argv[3]) : null;
const agente = new http.Agent({ keepAlive: true, maxSockets: 256 });
function pedir(ruta, { method = 'GET', headers = {}, body, base = BASE } = {}) {
  return new Promise(ok => { const t0 = process.hrtime.bigint();
    const r = http.request({ host: base.hostname, port: base.port, path: ruta, method, agent: agente, headers: Object.assign({ 'Accept-Encoding': 'br, gzip' }, headers) }, res => {
      let n = 0; const ch = []; res.on('data', c => { n += c.length; ch.push(c) });
      res.on('end', () => ok({ code: res.statusCode, bytes: n, ms: Number(process.hrtime.bigint() - t0) / 1e6, headers: res.headers, cuerpo: Buffer.concat(ch) })) });
    r.on('error', e => ok({ code: 0, bytes: 0, ms: Number(process.hrtime.bigint() - t0) / 1e6, error: e.message, headers: {} }));
    if (body) r.write(body); r.end(); }); }
const texto = r => { const e = r.headers['content-encoding']; try { return (e === 'br' ? zlib.brotliDecompressSync(r.cuerpo) : e === 'gzip' ? zlib.gunzipSync(r.cuerpo) : r.cuerpo).toString('utf8') } catch { return '' } };
const med = v => { const s = [...v].sort((a, b) => a - b); return { p50: s[s.length >> 1], p99: s[Math.min(s.length - 1, Math.floor(s.length * 0.99))] } };
async function carga(ruta, total, conc, opciones) { const ms = []; let mal = 0, bytes = 0, i = 0; const t0 = Date.now();
  await Promise.all(Array.from({ length: conc }, async () => { while (i++ < total) { const r = await pedir(ruta, opciones); if (r.code !== 200 && r.code !== 304) mal++; ms.push(r.ms); bytes += r.bytes } }));
  const s = (Date.now() - t0) / 1000; return Object.assign({ porSeg: Math.round(total / s), mal, bytes }, med(ms)); }
(async () => {
  const out = {};
  // 1) Peso de cada cosa que la pagina pide (primera vez y repetida, como hace el navegador con ETag)
  for (const ruta of ['/', '/lib', '/listas/Hernan', '/api/v0/transfers/downloads', '/api/p2p/descargas', '/api/p2p/redes', '/api/buscartodas/estado?lista=Hernan']) {
    const a = await pedir(ruta); const et = a.headers.etag; const b = await pedir(ruta, et ? { headers: { 'If-None-Match': et } } : {});
    out[ruta] = { codigo: a.code, bytesPrimera: a.bytes, bytesRepetida: b.bytes, codigoRepetida: b.code, ms: +a.ms.toFixed(1), msRepetida: +b.ms.toFixed(1), items: (() => { try { const j = JSON.parse(texto(a)); return Array.isArray(j) ? j.length : undefined } catch { return undefined } })() } }
  // 2) Una hora con la pagina abierta en Listas: descargas cada 4 s (900), biblioteca cada 30 s (120), buscartodas cada 6 s (600)
  let hora = 0; const et = {};
  for (const [ruta, veces] of [['/api/v0/transfers/downloads', 900], ['/lib', 120], ['/api/buscartodas/estado?lista=Hernan', 600]]) {
    for (let i = 0; i < Math.min(veces, 30); i++) { const r = await pedir(ruta, et[ruta] ? { headers: { 'If-None-Match': et[ruta] } } : {}); if (r.headers.etag) et[ruta] = r.headers.etag; hora += r.bytes * (veces / Math.min(veces, 30)) } }
  out.megasPorHoraEnListas = +(hora / 1048576).toFixed(2);
  // 3) Carga: muchos pedidos a la vez
  if (FALSO) await pedir('/_ctl?cero=1', { base: FALSO });
  out.carga_descargas_2000x50 = await carga('/api/v0/transfers/downloads', 2000, 50);
  if (FALSO) { const c = JSON.parse((await pedir('/_ctl', { base: FALSO })).cuerpo.toString()); out.slskd_en_esa_carga = { pedidos: c.pedidos, conexiones: c.conexiones } }
  out.carga_lib_500x50 = await carga('/lib', 500, 50);
  out.carga_pagina_500x50 = await carga('/', 500, 50);
  out.carga_lista_1000x50 = await carga('/listas/Hernan', 1000, 50);
  out.carga_lib_nuevo_20x5 = await carga('/lib?nuevo=1', 20, 5);
  console.log(JSON.stringify(out, null, 1)); agente.destroy();
})();
