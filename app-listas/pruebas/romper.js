// Intenta romper TicoVibes Listas de muchas maneras y anota qué aguanta y qué no.
// No toca el server de verdad: arranca un slskd de mentira y una copia del servidor en una carpeta temporal.
// Uso: node romper.js [carpeta con servidor.js]   (por defecto, la de este repo)
'use strict';
const http = require('http'), net = require('net'), fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), crypto = require('crypto');
const CODIGO = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const PS = 5032, PW = 8811, TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-romper-'));
const ROOT = path.join(TMP, 'root'), LISTAS = path.join(TMP, 'listas'), MUSIC = path.join(TMP, 'music'), LOG = path.join(ROOT, 'servidor.log');
for (const d of [path.join(ROOT, 'www'), LISTAS, MUSIC]) fs.mkdirSync(d, { recursive: true });
for (const f of fs.readdirSync(path.join(CODIGO, 'www'))) fs.copyFileSync(path.join(CODIGO, 'www', f), path.join(ROOT, 'www', f));
for (let a = 0; a < 40; a++) { const d = path.join(MUSIC, 'Artista ' + a, 'Álbum'); fs.mkdirSync(d, { recursive: true }); for (let t = 1; t <= 10; t++) fs.writeFileSync(path.join(d, `${String(t).padStart(2, '0')} - Canción ${a}-${t}.flac`), '') }
fs.writeFileSync(path.join(LISTAS, 'Hernan.json'), JSON.stringify(Array.from({ length: 200 }, (_, i) => ({ t: 'Canción ' + i, a: 'Artista ' + (i % 40) }))));
fs.writeFileSync(path.join(TMP, 'lib.json'), JSON.stringify({ list: [{ type: 'music', paths: [MUSIC] }] }));

const espera = ms => new Promise(r => setTimeout(r, ms));
const agente = new http.Agent({ keepAlive: true, maxSockets: 3000 });
function pedir(ruta, { method = 'GET', headers = {}, body, puerto = PW, limite = 15000 } = {}) {
  return new Promise(ok => { const t0 = Date.now();
    const r = http.request({ host: '127.0.0.1', port: puerto, path: ruta, method, agent: agente, headers: Object.assign(body != null ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}, headers), timeout: limite }, res => {
      const ch = []; res.on('data', c => ch.push(c)); res.on('error', () => ok({ code: 0, txt: '', ms: Date.now() - t0, headers: {} }));
      res.on('end', () => ok({ code: res.statusCode, txt: Buffer.concat(ch).toString('utf8'), ms: Date.now() - t0, headers: res.headers })) });
    r.on('timeout', () => r.destroy(new Error('sin respuesta en ' + limite + ' ms')));
    r.on('error', e => ok({ code: 0, txt: '', error: e.message, ms: Date.now() - t0, headers: {} }));
    if (body != null) r.write(body); r.end(); }); }
// Pedido crudo por el socket (para mandar cosas que un navegador no manda)
function crudo(texto, { esperar = 3000, cerrar = true } = {}) {
  return new Promise(ok => { const s = net.connect(PW, '127.0.0.1'); let d = ''; const fin = () => { s.destroy(); ok(d) };
    s.on('data', c => { d += c }); s.on('error', fin); s.on('close', () => ok(d)); s.on('connect', () => { s.write(texto); if (cerrar) setTimeout(fin, esperar) }); }); }
const ctl = q => pedir('/_ctl?' + q, { puerto: PS });
const codigo = t => { const m = /^HTTP\/1\.1 (\d+)/.exec(t); return m ? +m[1] : 0 };
const guid = () => crypto.randomUUID();
const leerLog = () => { try { return fs.readFileSync(LOG, 'utf8') } catch { return '' } };

let slskdProc = null, srvProc = null;
function arrancarSlskd() { slskdProc = cp.spawn(process.execPath, [path.join(__dirname, 'falso-slskd.js'), PS, 240], { stdio: 'ignore' }) }
async function arrancar(extra = {}) {
  srvProc = cp.spawn(process.execPath, [path.join(CODIGO, 'servidor.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { TV_ROOT: ROOT, TV_LISTAS: LISTAS, TV_MUSIC: MUSIC, TV_BIBLIOTECAS: path.join(TMP, 'lib.json'),
    TV_SLSKD: 'http://127.0.0.1:' + PS, TV_PORT: PW, TV_HOST: '127.0.0.1', TV_SLSKD_USER: 'u', TV_SLSKD_PASS: 'p', TV_SIN_REVISAR: '1', TV_PAUSA: '50' }, extra) });
  for (let i = 0; i < 50; i++) { await espera(100); if ((await pedir('/listas', { limite: 500 })).code === 200) return true } return false; }
async function parar() { if (srvProc) { const p = srvProc; srvProc = null; if (p.exitCode == null && p.signalCode == null) await new Promise(ok => { p.on('exit', ok); p.kill('SIGKILL') }) } }
async function vivo() { const r = await pedir('/listas', { limite: 3000 }); return r.code === 200 }

const pruebas = [];
const prueba = (nombre, f) => pruebas.push({ nombre, f });
const POSTS = ['/api/v0/searches', '/listas/Prueba', '/api/buscartodas/empezar', '/api/buscartodas/bajar', '/api/buscartodas/detener', '/api/buscartodas/limpiar', '/api/buscartodas/reintentar',
  '/api/escuchar/ubicar', '/api/escuchar/noera', '/api/escuchar/rechazados/quitar', '/api/verificar/reemplazar', '/api/verificar/reemplazar/cancelar', '/api/verificar/descartar',
  '/api/p2p/qbt/busquedas', '/api/p2p/descargas/cancelar', '/api/p2p/busquedas/' + guid() + '/descargar', '/api/identificar', '/api/v0/transfers/downloads/alguien'];

prueba('1. Direcciones mal escritas (%, //, http://[ y otras)', async () => {
  const malas = ['GET // HTTP/1.1', 'GET http://[ HTTP/1.1', 'GET /listas/%E0%A4%A HTTP/1.1', 'GET /%00 HTTP/1.1', 'GET /listas/%ZZ HTTP/1.1', 'GET ///////lib HTTP/1.1', 'GET /api/escuchar/buscar?n=%FF&size=abc HTTP/1.1', 'GET http://otro.sitio/lib HTTP/1.1'];
  const cs = []; for (const m of malas) cs.push(codigo(await crudo(m + '\r\nHost: x\r\nConnection: close\r\n\r\n', { esperar: 1500 })));
  return { ok: cs.every(c => c && c < 500), det: 'códigos: ' + cs.join(', ') } });
prueba('2. Salirse de la carpeta (../) para leer otros archivos', async () => {
  const rs = []; for (const r of ['/listas/..%2F..%2Froot%2Fservidor', '/listas/..%5C..%5Cx', '/..%2Fservidor.log', '/www/../servidor.log', '/listas/Hernan%00', '/listas/.', '/listas/%2e%2e', '/icon.png/../../servidor.log'])
    { const x = await crudo(`GET ${r} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`, { esperar: 800 }); rs.push(codigo(x) + (/Servidor iniciado/.test(x) ? '!FUGA' : '')) }
  return { ok: rs.every(c => !/FUGA/.test(c) && parseInt(c) && parseInt(c) < 500), det: 'códigos: ' + rs.join(', ') + ' (ninguno entregó un archivo de fuera; 200 es la página misma)' } });
prueba('3. Cuerpo gigante (40 MB) en cada pedido que guarda algo', async () => {
  const grande = Buffer.alloc(40 * 1024 * 1024, 0x61).toString(); const cs = []; const m0 = process.memoryUsage().rss;
  for (const r of ['/listas/Prueba', '/api/v0/searches', '/api/escuchar/ubicar', '/api/ordenar/aplicar', '/api/buscartodas/empezar', '/api/p2p/qbt/busquedas']) { const x = await pedir(r, { method: 'POST', body: grande, limite: 8000 }); cs.push(x.code || 'corte') }
  return { ok: cs.every(c => c === 413), det: 'respuestas: ' + cs.join(', ') + ' (413 = "demasiado grande", con mensaje; corte = la conexión se cae sin explicación)' } });
prueba('4. JSON roto o vacío en todos los pedidos POST', async () => {
  const malos = []; for (const r of POSTS) for (const b of ['{', '', 'null', '[]', '"x"', '12', '{"items":5,"ids":7,"files":"x","canciones":{}}']) { const x = await pedir(r, { method: 'POST', body: b }); if (x.code >= 500 && x.code !== 502 || !x.code) malos.push(`${r} con ${b || '(vacío)'} → ${x.code || x.error}`) }
  return { ok: !malos.length, det: malos.length ? malos.slice(0, 6).join(' | ') + (malos.length > 6 ? ` (+${malos.length - 6})` : '') : `${POSTS.length * 7} pedidos, ninguno dio error interno` } });
prueba('5. Datos del tipo equivocado (números donde va texto, listas dentro de listas)', async () => {
  const cuerpos = [{ id: 123, searchText: {} }, { id: guid(), searchText: ['a'] }, { lista: { a: 1 }, canciones: [null, 5, 'x', { k: {}, q: [] }] }, { lista: 'X', items: [null, 5, 'x', {}] },
    { u: {}, files: [null, 1, { filename: {} }] }, { items: [null, 1, 'x', { k: {}, n: {}, size: 'x', tipo: 7 }] }, { ids: [null, {}, 5], red: 'slsk', u: {}, xid: [] }, { red: 'qbt', id: {}, n: [] }, { q: { a: 1 }, cat: [] }, { tipo: ['todo'] }];
  const malos = []; for (const r of POSTS) for (const c of cuerpos) { const x = await pedir(r, { method: 'POST', body: JSON.stringify(c) }); if (x.code >= 500 && x.code !== 502 || !x.code) malos.push(`${r} ${JSON.stringify(c).slice(0, 40)} → ${x.code || x.error}`) }
  await espera(1500); const l = leerLog();
  const ines = (l.match(/Error inesperado[^\n]*/g) || []);
  return { ok: !malos.length && !ines.length, det: malos.length || ines.length ? [...malos.slice(0, 4), ...ines.slice(0, 2)].join(' | ') : `${POSTS.length * cuerpos.length} pedidos sin error interno` } });
prueba('6. 600 búsquedas de golpe', async () => {
  const rs = await Promise.all(Array.from({ length: 600 }, (_, i) => pedir('/api/v0/searches', { method: 'POST', body: JSON.stringify({ id: guid(), searchText: 'golpe ' + i }) })));
  const c = {}; for (const r of rs) c[r.code] = (c[r.code] || 0) + 1;
  return { ok: !c[0] && !c[500] && (c[200] || 0) >= 400, det: 'respuestas: ' + JSON.stringify(c) + ' (200 = aceptada, 429 = fila llena)' } });
prueba('7. slskd apagado: la página debe contestar rápido, no quedarse pegada', async () => {
  await ctl('modo=caido'); const t0 = Date.now();
  const rs = await Promise.all(['/api/v0/transfers/downloads', '/api/v0/server', '/lib', '/listas/Hernan', '/'].map(r => pedir(r)));
  await ctl('modo=normal');
  return { ok: rs[2].code === 200 && rs[3].code === 200 && rs[4].code === 200 && rs[0].code >= 500 && Date.now() - t0 < 3000, det: `descargas ${rs[0].code}, estado ${rs[1].code}, biblioteca ${rs[2].code}, lista ${rs[3].code}, página ${rs[4].code} en ${Date.now() - t0} ms` } });
prueba('8. slskd colgado (acepta y nunca contesta) con 40 pedidos a la vez', async () => {
  await ctl('modo=cuelga'); const t0 = Date.now();
  const lentos = Array.from({ length: 40 }, () => pedir('/api/v0/transfers/downloads', { limite: 14000 }));
  await espera(300); const a = await pedir('/lib', { limite: 3000 }), b = await pedir('/listas/Hernan', { limite: 3000 });
  const rs = await Promise.all(lentos); await ctl('modo=normal');
  return { ok: a.code === 200 && b.code === 200 && rs.every(r => r.code === 502), det: `mientras slskd no contesta: biblioteca ${a.code} en ${a.ms} ms, lista ${b.code} en ${b.ms} ms; los 40 pedidos terminaron en ${Date.now() - t0} ms con código ${[...new Set(rs.map(r => r.code))].join('/')}` } });
prueba('9. slskd contesta basura (HTML en vez de JSON)', async () => {
  await ctl('modo=basura'); const a = await pedir('/api/v0/transfers/downloads'), b = await pedir('/api/buscartodas/limpiar', { method: 'POST', body: '{"tipo":"todo"}' }), c = await pedir('/api/v0/searches/' + guid());
  await ctl('modo=normal'); let esJson = true; try { JSON.parse(a.txt) } catch { esJson = false }
  return { ok: (a.code >= 500 || esJson) && b.code < 500 || b.code === 502, det: `descargas: código ${a.code}, ${esJson ? 'JSON' : 'NO es JSON (la página falla al leerlo)'}; limpiar: ${b.code}; búsqueda: ${c.code}` } });
prueba('10. A slskd se le vence la sesión a medio uso', async () => {
  await ctl('modo=401'); const a = await pedir('/api/v0/transfers/downloads'); return { ok: a.code === 200, det: `código ${a.code} (debe volver a entrar solo)` } });
prueba('11. 400 conexiones que no terminan de pedir (slowloris)', async () => {
  const ss = Array.from({ length: 400 }, () => { const s = net.connect(PW, '127.0.0.1'); s.on('error', () => {}); s.resume(); s.on('connect', () => s.write('GET /lib HTTP/1.1\r\nHost: x\r\nX-a: ')); return s });
  await espera(1000); const a = await pedir('/lib', { limite: 3000 }); await espera(17000);
  const abiertas = ss.filter(s => !s.destroyed && s.readyState === 'open').length; for (const s of ss) s.destroy();
  return { ok: a.code === 200 && abiertas === 0, det: `con las 400 abiertas la biblioteca respondió ${a.code} en ${a.ms} ms; a los 18 s seguían abiertas ${abiertas}` } });
prueba('12. 3000 pedidos a la vez', async () => {
  const t0 = Date.now(); const rs = await Promise.all(Array.from({ length: 3000 }, (_, i) => pedir(['/lib', '/listas/Hernan', '/', '/api/v0/transfers/downloads', '/api/buscartodas/estado?lista=Hernan'][i % 5], { limite: 30000 })));
  const mal = rs.filter(r => r.code !== 200).length; return { ok: mal === 0, det: `${3000 - mal} de 3000 bien en ${Date.now() - t0} ms` } });
prueba('13. Lista enorme (60 000 canciones) y lista de más de 2 MB', async () => {
  const l = JSON.stringify(Array.from({ length: 60000 }, (_, i) => ({ t: 'C' + i, a: 'A' }))); const a = await pedir('/listas/Enorme', { method: 'POST', body: l });
  const g = await pedir('/listas/Enorme'); const b = await pedir('/listas/Gigante', { method: 'POST', body: JSON.stringify(Array.from({ length: 90000 }, (_, i) => ({ t: 'Canción larga número ' + i, a: 'Artista' }))) });
  return { ok: a.code === 200 && g.code === 200 && b.code === 413, det: `60 000 canciones (${(l.length / 1048576).toFixed(1)} MB): guardar ${a.code}, leer ${g.code} en ${g.ms} ms; la de más de 2 MB: ${b.code || 'conexión cortada'} (debe ser 413 con mensaje claro)` } });
prueba('14. Nombres de lista raros (emojis, 61 letras, CON, puntos, vacío)', async () => {
  const casos = { 'Niños 2026': 200, 'José_María-1': 200, ['a'.repeat(61)]: 400, 'CON': 400, 'nul': 400, 'com1': 400, 'x.y': 400, ' ': 400, '😀': 400, 'a/b': 400, 'LPT1': 400 }; const mal = [];
  for (const [n, esp] of Object.entries(casos)) { const r = await pedir('/listas/' + encodeURIComponent(n), { method: 'POST', body: '[{"t":"x","a":"y"}]' }); if (r.code !== esp) mal.push(`"${n.slice(0, 12)}" → ${r.code} (esperado ${esp})`) }
  return { ok: !mal.length, det: mal.length ? mal.join(' | ') : 'todos como se esperaba (CON, NUL, COM1 y LPT1 son nombres que Windows no deja usar)' } });
prueba('15. Un archivo de lista dañado en el disco', async () => {
  fs.writeFileSync(path.join(LISTAS, 'Rota.json'), '[{"t":"a","a":"b"},{"t":'); fs.writeFileSync(path.join(LISTAS, 'Rara.json'), '{"t":5}'); fs.writeFileSync(path.join(LISTAS, 'ConBOM.json'), '\uFEFF[{"t":"a","a":"b"}]');
  const a = await pedir('/listas/Rota'), b = await pedir('/listas/ConBOM'), c = await pedir('/listas/Rara'); const pj = x => { try { return JSON.parse(x.txt) } catch { return undefined } };
  return { ok: (a.code >= 400 || Array.isArray(pj(a))) && Array.isArray(pj(b)) && (c.code >= 400 || Array.isArray(pj(c))), det: `dañada: ${a.code} ${pj(a) === undefined ? 'texto que la página no puede leer' : 'JSON'}; con BOM (guardada desde PowerShell): ${pj(b) === undefined ? 'la página no la puede leer' : 'bien'}; con forma rara: ${Array.isArray(pj(c)) ? 'lista' : c.code >= 400 ? 'error claro' : 'se manda tal cual'}` } });
prueba('16. Dos teléfonos guardan la misma lista al mismo tiempo (40 veces)', async () => {
  const rs = await Promise.all(Array.from({ length: 40 }, (_, i) => pedir('/listas/Choque', { method: 'POST', body: JSON.stringify(Array.from({ length: 500 }, (_, j) => ({ t: `v${i} c${j}`, a: 'a' }))) })));
  const c = {}; for (const r of rs) c[r.code] = (c[r.code] || 0) + 1; const g = await pedir('/listas/Choque'); let bien = false; try { bien = JSON.parse(g.txt).length === 500 } catch {}
  const tmp = fs.readdirSync(LISTAS).filter(f => /\.tmp/.test(f)).length;
  return { ok: !c[500] && bien && !tmp, det: `respuestas ${JSON.stringify(c)}; la lista quedó ${bien ? 'entera' : 'DAÑADA'}; archivos .tmp sobrantes: ${tmp}` } });
prueba('17. Métodos que la página no usa (HEAD, OPTIONS, PUT, DELETE, PATCH)', async () => {
  const cs = []; for (const [m, r] of [['HEAD', '/'], ['HEAD', '/lib'], ['OPTIONS', '/lib'], ['PUT', '/listas/Hernan'], ['DELETE', '/listas/Hernan'], ['PATCH', '/lib'], ['DELETE', '/'], ['POST', '/lib'], ['POST', '/']]) cs.push(`${m} ${r}=${(await pedir(r, { method: m })).code}`);
  const sigue = (await pedir('/listas/Hernan')).code === 200;
  return { ok: sigue && cs.every(c => !/=5|=0$/.test(c)) && /HEAD \/=200/.test(cs.join(' ')), det: cs.join(', ') + (sigue ? '' : ' — ¡SE BORRÓ LA LISTA!') } });
prueba('18. Otra página web manda órdenes al server desde el navegador (CSRF)', async () => {
  const h = { Origin: 'http://sitio-malo.example', 'Content-Type': 'text/plain' }; const cs = [];
  for (const [r, b] of [['/listas/Hackeada', '[{"t":"x","a":"y"}]'], ['/api/buscartodas/limpiar', '{"tipo":"todo"}'], ['/api/v0/transfers/downloads/alguien', '[{"filename":"x","size":1}]'], ['/api/buscartodas/detener', '{"lista":"Hernan"}']]) cs.push((await pedir(r, { method: 'POST', body: b, headers: h })).code);
  const d = await pedir('/api/v0/transfers/downloads/alguien/' + guid(), { method: 'DELETE', headers: h }); cs.push(d.code);
  const propia = await pedir('/listas/Propia', { method: 'POST', body: '[{"t":"x","a":"y"}]', headers: { Origin: 'http://127.0.0.1:' + PW, Host: '127.0.0.1:' + PW } });
  const sinOrigen = await pedir('/listas/Streaming', { method: 'POST', body: '[{"t":"x","a":"y"}]' });
  return { ok: cs.every(c => c === 403) && propia.code === 200 && sinOrigen.code === 200, det: `desde otro sitio: ${cs.join(', ')} (debe ser 403); desde la propia página: ${propia.code}; desde la app TicoVibes (sin Origin): ${sinOrigen.code}` } });
prueba('19. Cabeceras enormes y pedidos a medias', async () => {
  const a = codigo(await crudo('GET /lib HTTP/1.1\r\nHost: x\r\nX-Grande: ' + 'a'.repeat(100000) + '\r\n\r\n', { esperar: 1500 }));
  const b = await crudo('POST /listas/Media HTTP/1.1\r\nHost: x\r\nContent-Length: 5000\r\n\r\n[{"t":"a"', { esperar: 500 });
  const c = codigo(await crudo('POST /listas/Media2 HTTP/1.1\r\nHost: x\r\nContent-Length: abc\r\n\r\n[]', { esperar: 1000 }));
  const d = codigo(await crudo('GARBAGE\r\n\r\n', { esperar: 1000 }));
  return { ok: a === 431 && !fs.existsSync(path.join(LISTAS, 'Media.json')) && (c === 400 || c === 0) && (d === 400 || d === 0), det: `cabecera de 100 KB: ${a}; pedido cortado a la mitad: no guardó nada; Content-Length falso: ${c}; basura: ${d}` } });
prueba('20. Pedir un trozo imposible de un archivo de audio (Range)', async () => {
  const b = await pedir('/api/escuchar/buscar?tipo=nombre&n=' + encodeURIComponent('Canción 1-1') + '&size=0'); let id = ''; try { id = JSON.parse(b.txt).archivos[0].id } catch {}
  const cs = []; for (const r of ['bytes=999999999-', 'bytes=5-1', 'bytes=abc', 'bytes=-0', 'bytes=0-0,5-9', 'bytes=-99999999999999999999']) cs.push((await pedir('/api/escuchar/audio/' + (id || '0'.repeat(18)), { headers: { Range: r } })).code);
  const falso = await pedir('/api/escuchar/audio/' + 'f'.repeat(18)); const largo = await pedir('/api/escuchar/buscar?n=' + 'a'.repeat(7000));
  return { ok: cs.every(c => c && c < 500) && falso.code === 404 && largo.code < 500 && largo.code, det: `${id ? 'con un archivo real' : 'sin archivo que escuchar aquí'}: ${cs.join(', ')}; id inventado: ${falso.code}; nombre de 7000 letras: ${largo.code}` } });
prueba('21. "Bajar varias" con datos dañados (y que no se repita al reiniciar)', async () => {
  const a = await pedir('/api/buscartodas/bajar', { method: 'POST', body: JSON.stringify({ lista: 'Hernan', items: [null, 5, 'x', { red: 'slsk', u: 'par1', files: [{ filename: 'a.flac', size: 1 }], c: 'ok' }] }) });
  let id = ''; try { id = JSON.parse(a.txt).id } catch {} await espera(2500); const e = id ? await pedir('/api/buscartodas/bajar/' + id) : { txt: '{}' }; let j = {}; try { j = JSON.parse(e.txt) } catch {}
  return { ok: a.code === 400 || j.fin === true, det: a.code === 400 ? 'rechazado con 400' : `lote ${j.fin ? 'terminó' : 'SE QUEDÓ A MEDIAS para siempre (y se repite en cada reinicio)'}: pedidas ${j.hechas} de ${j.total}` } });
prueba('22. "Buscar las que faltan" con 3000 canciones y luego detener', async () => {
  const cs = Array.from({ length: 3500 }, (_, i) => ({ k: 'k' + i, q: 'falta ' + i })); const t0 = Date.now();
  const a = await pedir('/api/buscartodas/empezar', { method: 'POST', body: JSON.stringify({ lista: 'Hernan', canciones: cs }) }); const b = await pedir('/api/buscartodas/estado?lista=Hernan');
  const d = await pedir('/api/buscartodas/detener', { method: 'POST', body: '{"lista":"Hernan"}' }); let j = {}; try { j = JSON.parse(a.txt) } catch {}
  return { ok: a.code === 200 && j.total === 3000 && d.code === 200 && b.code === 200, det: `aceptó ${j.total} (máximo 3000) en ${Date.now() - t0} ms; detener: ${d.code}` } });
prueba('23. Memoria: 20 000 búsquedas distintas preguntadas una y otra vez', async () => {
  const m0 = (await pedir('/api/_memoria')).txt; const antes = srvRss();
  for (let v = 0; v < 20; v++) await Promise.all(Array.from({ length: 1000 }, () => pedir('/api/v0/searches', { method: 'POST', body: JSON.stringify({ id: guid(), searchText: 'misma búsqueda repetida ' + (v % 3) }) })));
  await espera(500); const despues = srvRss();
  return { ok: despues - antes < 40, det: `memoria del servidor: ${antes} MB → ${despues} MB (subió ${despues - antes} MB con 20 000 pedidos de la misma búsqueda)` } });
prueba('24. Carpeta de música que desaparece a medio leer, enlaces en círculo y nombres raros', async () => {
  const d = path.join(MUSIC, 'Raro'); fs.mkdirSync(path.join(d, 'a'.repeat(200)), { recursive: true }); fs.writeFileSync(path.join(d, '😀 – ñandú “comillas”.flac'), ''); fs.writeFileSync(path.join(d, '.flac'), ''); fs.writeFileSync(path.join(d, 'sin-extension'), '');
  try { fs.symlinkSync(MUSIC, path.join(d, 'circulo')) } catch {}
  let p = path.join(d, 'hondo'); for (let i = 0; i < 60; i++) p = path.join(p, 'n' + i); fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, 'Al fondo - Canción.flac'), '');
  const pr = pedir('/lib?nuevo=1'); fs.rmSync(path.join(MUSIC, 'Artista 39'), { recursive: true, force: true }); const a = await pr; const b = await pedir('/lib?nuevo=1'); let n = 0; try { n = JSON.parse(b.txt).length } catch {}
  return { ok: a.code === 200 && b.code === 200 && n > 0 && /Al fondo/.test(b.txt), det: `biblioteca ${a.code}/${b.code}, ${n} renglones, leyó la carpeta de 60 niveles: ${/Al fondo/.test(b.txt) ? 'sí' : 'no'}` } });
prueba('25. libraries.json de TicoVibes dañado o con rutas que no existen', async () => {
  const f = path.join(TMP, 'lib.json'), bueno = fs.readFileSync(f); const cs = [];
  for (const malo of ['{', '', '{"list":"x"}', '{"list":[{"type":"music","paths":["Z:\\\\no\\\\existe", 5, null, ""]}]}', '[]', 'null']) { fs.writeFileSync(f, malo); cs.push((await pedir('/lib?nuevo=1')).code) }
  fs.writeFileSync(f, bueno); const z = await pedir('/lib?nuevo=1'); return { ok: cs.every(c => c === 200) && z.code === 200, det: `códigos ${cs.join(', ')}; al arreglarlo vuelve: ${z.code}` } });
prueba('26. Texto con trampa en los nombres (HTML y comillas) guardado en una lista', async () => {
  const mala = [{ t: '<img src=x onerror=alert(1)>', a: '"><script>alert(2)</script>' }, { t: "'; DROP TABLE x; --", a: '${7*7}' }, { t: '\u0000\u202e', a: 'x'.repeat(5000) }];
  const a = await pedir('/listas/Trampa', { method: 'POST', body: JSON.stringify(mala) }); const g = await pedir('/listas/Trampa'); let igual = false; try { igual = JSON.parse(g.txt)[0].t === mala[0].t } catch {}
  return { ok: a.code === 200 && igual && /json/.test(g.headers['content-type'] || '') && /nosniff/.test(g.headers['x-content-type-options'] || ''), det: `se guarda tal cual (${igual ? 'sí' : 'no'}), tipo ${g.headers['content-type']}, nosniff: ${g.headers['x-content-type-options'] || 'FALTA (un navegador viejo podría tomarlo como página)'}` } });
prueba('27. Pedir descargas con rutas tramposas hacia slskd', async () => {
  await ctl('cero=1'); const cs = [];
  for (const r of ['/api/v0/transfers/downloads/..%2F..%2Fsession', '/api/v0/transfers/downloads/%2e%2e/%2e%2e/application', '/api/v0/transfers/downloads/a%3Fremove=true', '/api/v0/application', '/api/v0/options', '/api/v0/session', '/api/v0/transfers/uploads'])
    cs.push((await pedir(r, { method: r.includes('downloads/') ? 'POST' : 'GET', body: r.includes('downloads/') ? '[]' : undefined })).code);
  const c = JSON.parse((await ctl('')).txt); const fuera = Object.keys(c.porRuta).filter(k => !/session$|downloads\/:u$/.test(k));
  return { ok: !fuera.length && cs.slice(3).every(x => x === 404), det: `códigos ${cs.join(', ')}; a slskd solo llegaron: ${Object.keys(c.porRuta).join(', ') || 'nada'}` } });
prueba('28. Actualizar y Ordenar sin los dos toques ni la marca de la página', async () => {
  const a = await pedir('/api/actualizar/aplicar', { method: 'POST', body: '{}' }), b = await pedir('/api/actualizar/deshacer', { method: 'POST', body: '{}' }), c = await pedir('/api/verificar/varias', { method: 'POST', body: '{"claves":["x"],"accion":"rechazar"}' }), d = await pedir('/api/verificar/devolver', { method: 'POST', body: '{"i":0}' });
  return { ok: [a, b, c, d].every(x => x.code === 403), det: `actualizar ${a.code}, deshacer ${b.code}, rechazar varias ${c.code}, devolver ${d.code} (todas deben ser 403)` } });
prueba('29. Otras redes apagadas (qBittorrent, AirDC++, aMule, Prowlarr)', async () => {
  const t0 = Date.now(); const a = await pedir('/api/p2p/redes'), b = await pedir('/api/p2p/descargas'), c = await pedir('/api/p2p/qbt/busquedas', { method: 'POST', body: '{"q":"prueba"}' }); let id = ''; try { id = JSON.parse(c.txt).id } catch {}
  await espera(1500); const e = id ? await pedir('/api/p2p/busquedas/' + id) : { code: 0, txt: '' };
  return { ok: a.code === 200 && b.code === 200 && e.code === 200 && Date.now() - t0 < 5000, det: `redes ${a.code}, descargas ${b.code}, búsqueda ${e.code} ${(/"estado":"(\w+)"/.exec(e.txt) || [])[1] || ''} en ${Date.now() - t0} ms` } });
prueba('30. Portadas, Cine, Explorar e Identificar con datos raros', async () => {
  const cs = []; for (const r of ['/api/portada', '/api/portada?a=' + 'a'.repeat(3000) + '&t=b', '/api/portada?a=%00&t=%00', '/api/cine/titulos', '/api/cine/titulos?q=' + 'x'.repeat(3000), '/api/explorar', '/api/explorar?u=' + encodeURIComponent('../../x'), '/api/explorar/carpeta?u=a&d=' + 'b'.repeat(5000), '/api/identificar/https', '/api/estadisticas', '/api/ordenar/album?a=&t=', '/api/ordenar/albumes?q=', '/api/verificar/curva?clave=__proto__', '/api/verificar/estado', '/api/ordenar/estado', '/api/ordenar/ultimo', '/api/actualizar/estado?local=1', '/api/buscartodas/trabadas', '/api/buscartodas/estado?lista=__proto__', '/api/buscartodas/estado?lista=constructor'])
    { const x = await pedir(r, { limite: 20000 }); cs.push(x.code) }
  const ident = await pedir('/api/identificar', { method: 'POST', body: crypto.randomBytes(50000).toString('latin1'), headers: { 'Content-Type': 'application/octet-stream' } });
  return { ok: cs.every(c => c && c < 500) && ident.code && ident.code < 500 || ident.code === 502, det: `códigos ${cs.join(', ')}; identificar con ruido: ${ident.code}` } });
prueba('31. Lista llamada __proto__ o constructor en Buscar las que faltan', async () => {
  const cs = []; for (const l of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) { cs.push((await pedir('/api/buscartodas/empezar', { method: 'POST', body: JSON.stringify({ lista: l, canciones: [{ k: 'a', q: 'b' }, { k: '__proto__', q: 'c' }] }) })).code); cs.push((await pedir('/api/buscartodas/detener', { method: 'POST', body: JSON.stringify({ lista: l }) })).code) }
  await espera(300); const v = await vivo(); const ines = (leerLog().match(/Error inesperado[^\n]*/g) || []).length;
  return { ok: v && cs.every(c => c < 500), det: `códigos ${cs.join(', ')}; errores inesperados en el registro hasta aquí: ${ines}` } });

// --- Las que necesitan reiniciar el servidor con archivos dañados ---
prueba('32. Archivos de estado dañados al arrancar (buscartodas.json, lotes, trabadas, etiquetas)', async () => {
  await parar();
  fs.writeFileSync(path.join(ROOT, 'buscartodas.json'), JSON.stringify({ Hernan: { activa: true }, X: 5, Y: null, Z: { activa: true, cola: 'x', hechas: [] }, W: { activa: true, cola: [null, { k: 'a', q: 'buena' }], hechas: null, total: 2 } }));
  fs.writeFileSync(path.join(ROOT, 'buscartodas-lotes.json'), JSON.stringify([null, 5, { id: 'x' }, { id: guid(), items: 'x', pos: 0, total: 1 }, { id: guid(), items: [null], pos: 0, total: 1, fallas: null, hechas: 0, t: Date.now() }]));
  fs.writeFileSync(path.join(ROOT, 'trabadas.json'), '{"visto":5,"fallo":"x","canceladas":[1,2]}');
  fs.writeFileSync(path.join(ROOT, 'etiquetas-biblioteca.json'), '{"a":null,"b":5,');
  fs.writeFileSync(path.join(ROOT, 'portadas-cache.json'), '[1,2');
  const n0 = (leerLog().match(/Error inesperado/g) || []).length; const arr = await arrancar(); await espera(12500);
  const e = await pedir('/api/buscartodas/estado?lista=Hernan'), l = await pedir('/lib'), w = await pedir('/api/buscartodas/estado?lista=W'); const n1 = (leerLog().match(/Error inesperado/g) || []).length; let jw = {}; try { jw = JSON.parse(w.txt) } catch {}
  // se quitan los archivos dañados para que las pruebas que siguen empiecen limpias
  for (const f of ['buscartodas.json', 'buscartodas-lotes.json', 'trabadas.json', 'etiquetas-biblioteca.json', 'portadas-cache.json']) fs.rmSync(path.join(ROOT, f), { force: true });
  if (!arr) { await parar(); await arrancar() }
  return { ok: arr && e.code === 200 && l.code === 200 && n1 === n0 && jw.hechas >= 1, det: `arrancó: ${arr ? 'sí' : 'NO'}; estado ${e.code}; biblioteca ${l.code}; errores inesperados nuevos en 12 s: ${n1 - n0}; la lista con una canción buena y una dañada ${jw.hechas >= 1 ? 'siguió buscando' : 'NO siguió'}` } });
prueba('33. Arrancar dos veces (puerto ocupado) y matar el servidor a media escritura', async () => {
  const otro = cp.spawn(process.execPath, [path.join(CODIGO, 'servidor.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { TV_ROOT: ROOT, TV_LISTAS: LISTAS, TV_MUSIC: MUSIC, TV_PORT: PW, TV_HOST: '127.0.0.1', TV_SLSKD: 'http://127.0.0.1:' + PS, TV_SIN_REVISAR: '1' }) });
  await espera(2500); const v1 = await vivo(); otro.kill('SIGKILL');
  const ps = Array.from({ length: 30 }, (_, i) => pedir('/listas/Corte', { method: 'POST', body: JSON.stringify(Array.from({ length: 20000 }, (_, j) => ({ t: 'c' + j + i, a: 'a' }))) })); await espera(15); await parar(); await Promise.all(ps);
  let estado = 'no existe (bien: no quedó a medias)'; try { JSON.parse(fs.readFileSync(path.join(LISTAS, 'Corte.json'), 'utf8')); estado = 'entera' } catch (e) { if (e.code !== 'ENOENT') estado = 'DAÑADA' }
  const arr = await arrancar(); return { ok: v1 && arr && estado !== 'DAÑADA', det: `con dos servidores a la vez el primero siguió: ${v1 ? 'sí' : 'no'}; lista tras el corte: ${estado}; volvió a arrancar: ${arr ? 'sí' : 'no'}` } });
prueba('34. Carpeta del servidor sin permiso de escritura (disco lleno o protegido)', async () => {
  { await parar(); const arr = await arrancar({ TV_LISTAS: path.join(TMP, 'lib.json', 'adentro-de-un-archivo') });
    const a = await pedir('/listas/Nueva', { method: 'POST', body: '[{"t":"a","a":"b"}]' }), b = await pedir('/listas'), c = await pedir('/lib'); await parar(); const arr2 = await arrancar();
    return { ok: arr && a.code >= 500 && b.code === 200 && c.code === 200 && arr2, det: `guardar donde no se puede: ${a.code} (debe ser un error claro, sin caerse); listas ${b.code}; biblioteca ${c.code}` } } });
prueba('35. La página guardada en el celular y la que manda el server (peso y caché)', async () => {
  const a = await pedir('/', { headers: { 'Accept-Encoding': 'br, gzip' } }); const et = a.headers.etag; const b = et ? await pedir('/', { headers: { 'If-None-Match': et, 'Accept-Encoding': 'br, gzip' } }) : { code: 200, txt: a.txt };
  const enc = a.headers['content-encoding'] || 'sin comprimir';
  return { ok: !!et && b.code === 304 && enc !== 'sin comprimir', det: `la página viaja ${enc} (${a.headers['content-length']} bytes); al volver a abrirla: ${b.code === 304 ? '304, 0 bytes' : 'se baja entera otra vez'}` } });

function srvRss() { try { return Math.round(+/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${srvProc.pid}/status`, 'utf8'))[1] / 1024) } catch { return 0 } }

(async () => {
  arrancarSlskd(); await espera(400);
  if (!(await arrancar())) { console.log('El servidor no arrancó'); process.exit(1) }
  const out = []; const solo = process.env.SOLO ? new Set(process.env.SOLO.split(',')) : null;
  for (const p of pruebas) {
    if (solo && !solo.has(p.nombre.split('.')[0])) continue;
    let r; const t0 = Date.now(); try { r = await p.f() } catch (e) { r = { ok: false, det: 'la prueba falló: ' + (e && e.stack || e) } }
    await ctl('modo=normal');
    if (/arrancó: NO/.test(r.det)) r.det += ' — EL SERVIDOR NO ARRANCA';
    else if (!srvProc || srvProc.exitCode != null) { r.ok = false; r.det += ' — EL SERVIDOR SE CAYÓ'; await arrancar() }
    else if (!(await vivo())) { r.ok = false; r.det += ' — EL SERVIDOR DEJÓ DE RESPONDER'; await parar(); await arrancar() }
    out.push({ nombre: p.nombre, ok: !!r.ok, det: r.det, s: +((Date.now() - t0) / 1000).toFixed(1) });
    console.log(`${r.ok ? 'AGUANTA ' : 'SE ROMPE'}  ${p.nombre}\n          ${r.det}`); }
  const ines = [...new Set((leerLog().match(/Error inesperado: [^\n]*/g) || []).map(x => x.slice(0, 140)))];
  console.log(`\n${out.filter(x => x.ok).length} de ${out.length} aguantan. Errores inesperados distintos en el registro: ${ines.length}`); for (const x of ines.slice(0, 12)) console.log('   ' + x);
  if (process.env.SALIDA) fs.writeFileSync(process.env.SALIDA, JSON.stringify({ pruebas: out, inesperados: ines }, null, 1));
  await parar(); slskdProc.kill('SIGKILL'); agente.destroy(); try { fs.rmSync(TMP, { recursive: true, force: true }) } catch {}
  process.exit(0);
})();
