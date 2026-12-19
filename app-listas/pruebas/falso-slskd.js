// slskd de mentira para las pruebas de TicoVibes Listas (no toca Soulseek ni el server de verdad).
// Uso: node falso-slskd.js [puerto] [descargas]. Se controla con GET /_ctl?modo=normal|lento|caido|cuelga|basura|500|401&ms=...
// /_ctl?avanza=1: las descargas en curso avanzan solas (como cuando de verdad se está bajando). /_ctl?xss=1: nombres con HTML tramposo.
// /_ctl?termina=N: la descarga número N pasa a terminada.
'use strict';
const http = require('http'), crypto = require('crypto');
const PUERTO = +(process.argv[2] || 5031), DESCARGAS = +(process.argv[3] || 600);
let modo = 'normal', ms = 0, conexiones = 0, pedidos = 0, token = 'tok1', avanza = false, xss = false;
const TRAMPA = '<img src=x onerror="window.__xss=(window.__xss||0)+1"><script>window.__xss=99</script>';
const porRuta = {};
const busquedas = new Map();
const usuarios = [];
const ESTADOS = ['Completed, Succeeded', 'Completed, Succeeded', 'Completed, Succeeded', 'InProgress', 'Queued, Remotely', 'Completed, Errored'];
for (let u = 0, n = 0; n < DESCARGAS; u++) {
  const files = []; for (let i = 0; i < 12 && n < DESCARGAS; i++, n++) files.push({ id: crypto.randomUUID(), username: 'usuario' + u,
    filename: `@@abc\\Music\\Artista ${u}\\Álbum ${u}\\${String(i + 1).padStart(2, '0')} - Canción ${n}.flac`, size: 30e6 + n, state: ESTADOS[n % ESTADOS.length],
    bytesTransferred: n % ESTADOS.length === 3 ? 1e6 : 30e6, percentComplete: n % ESTADOS.length === 3 ? 37.5 : 100, averageSpeed: 250000, placeInQueue: n % 7,
    requestedAt: '2026-12-19T10:00:00', enqueuedAt: '2026-12-19T10:00:01', startedAt: '2026-12-19T10:00:02', endedAt: '2026-12-19T10:03:00', direction: 'Download', extra: 'x'.repeat(120) });
  usuarios.push({ username: 'usuario' + u, directories: [{ directory: `@@abc\\Music\\Artista ${u}\\Álbum ${u}`, fileCount: files.length, files }] }); }
const respuestas = q => Array.from({ length: 40 }, (_, u) => ({ username: 'par' + u + (xss ? TRAMPA : ''), fileCount: 15, hasFreeUploadSlot: u % 2 === 0, uploadSpeed: 1e6, queueLength: u,
  files: Array.from({ length: 15 }, (_, i) => ({ filename: `@@x\\${q}\\${String(i + 1).padStart(2, '0')} - ${q} ${i}${xss ? TRAMPA : ''}.flac`, size: 3e7 + i, bitRate: 1000, bitDepth: 16, sampleRate: 44100, length: 200 + i, extension: 'flac' })) }));
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), p = u.pathname; pedidos++;
  const env = (c, o) => { const b = Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)); res.writeHead(c, { 'Content-Type': 'application/json', 'Content-Length': b.length }); res.end(b) };
  if (p === '/_ctl') { if (u.searchParams.get('modo')) modo = u.searchParams.get('modo'); ms = +(u.searchParams.get('ms') || 0);
    for (const [k, f] of [['avanza', v => { avanza = v === '1' }], ['xss', v => { xss = v === '1' }], ['termina', v => { const f = usuarios.flatMap(x => x.directories[0].files)[+v]; if (f) { f.state = 'Completed, Succeeded'; f.percentComplete = 100 } }]]) if (u.searchParams.has(k)) f(u.searchParams.get(k));
    if (u.searchParams.get('cero')) { conexiones = 0; pedidos = 0; for (const k in porRuta) delete porRuta[k] }
    return env(200, { modo, ms, conexiones, pedidos, porRuta, busquedas: busquedas.size }) }
  const k = req.method + ' ' + p.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id').replace(/downloads\/[^/]+/, 'downloads/:u'); porRuta[k] = (porRuta[k] || 0) + 1;
  if (modo === 'caido') return req.socket.destroy();
  const ch = []; req.on('data', c => ch.push(c)); req.on('end', () => setTimeout(() => {
    if (modo === 'cuelga') return;
    if (modo === 'basura') return env(200, '<html>no soy json');
    if (modo === '500') return env(500, '{"error":"boom"}');
    let cuerpo = null; try { cuerpo = JSON.parse(Buffer.concat(ch).toString('utf8')) } catch {}
    if (p === '/api/v0/session') return env(200, { token });
    if (modo === '401') { modo = 'normal'; token = 'tok' + Date.now(); return env(401, {}) }
    if (req.headers.authorization !== 'Bearer ' + token) return env(401, {});
    if (p === '/api/v0/server') return env(200, { state: 'Connected, LoggedIn', isConnected: true, isLoggedIn: true });
    if (p === '/api/v0/searches' && req.method === 'POST') { busquedas.set(cuerpo.id, { id: cuerpo.id, searchText: cuerpo.searchText, t: Date.now() }); return env(200, { id: cuerpo.id, state: 'InProgress' }) }
    let m; if ((m = p.match(/^\/api\/v0\/searches\/([0-9a-fA-F-]{36})(\/responses)?$/))) { const b = busquedas.get(m[1]); if (!b) return env(404, {});
      const fin = Date.now() - b.t > 1500; return m[2] ? env(200, fin ? respuestas(b.searchText) : []) : env(200, { id: b.id, searchText: b.searchText, state: fin ? 'Completed, TimedOut' : 'InProgress', isComplete: fin, responseCount: fin ? 40 : 0, fileCount: fin ? 600 : 0 }) }
    if (p === '/api/v0/transfers/downloads' && req.method === 'GET') {
      if (avanza) for (const x of usuarios) for (const f of x.directories[0].files) if (f.state === 'InProgress') { f.percentComplete = +((Date.now() / 400 + f.size) % 100).toFixed(2); f.bytesTransferred = Math.round(f.size * f.percentComplete / 100) }
      return env(200, xss ? usuarios.map(x => ({ username: x.username + TRAMPA, directories: x.directories.map(d => ({ directory: d.directory, files: d.files.map(f => Object.assign({}, f, { filename: f.filename.replace(/\.flac$/, TRAMPA + '.flac') })) })) })) : usuarios) }
    if (/^\/api\/v0\/transfers\/downloads\/[^/]+$/.test(p) && req.method === 'POST') return env(201, {});
    if (/^\/api\/v0\/transfers\/downloads\/[^/]+\/[0-9a-fA-F-]{36}$/.test(p) && req.method === 'DELETE') return env(204, '');
    if ((m = p.match(/^\/api\/v0\/users\/([^/]+)\/(browse|directory)$/))) return env(200, { directories: [{ name: 'Music\\A', fileCount: 1, files: [{ filename: 'a.flac', size: 1 }] }] });
    return env(404, {}); }, modo === 'lento' ? (ms || 3000) : 0)); });
srv.on('connection', () => conexiones++);
srv.listen(PUERTO, '127.0.0.1', () => console.log('falso slskd en', PUERTO, 'con', DESCARGAS, 'descargas'));
