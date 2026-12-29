// TicoVibes Listas - boton "Actualizar la pagina" (engranaje). Reemplaza los bloques de PowerShell para actualizar la pagina.
// - GET  /api/actualizar/estado    -> version instalada, la mas nueva de main en GitHub y que cambios trae (solo lectura)
// - POST /api/actualizar/aplicar   {sha}  -> instala ESA version (tiene que ser la mas nueva de main en este momento)
// - POST /api/actualizar/deshacer  -> vuelve a la version que habia antes del ultimo "Actualizar"
// Seguridad:
// - Solo baja del repo fijo elperezosodigital/TicoVibes-Slskd, de un commit exacto, y revisa la huella (git sha1) de cada archivo.
// - Solo cambia archivos de la pagina: *.js de la carpeta y www/*.html|json|png. Nunca .ps1, tareas, firewall ni nada de Administrador.
// - Antes de cambiar nada: revisa que cada .js sea JavaScript valido y PRUEBA la version nueva en otro puerto (127.0.0.1:8779).
//   Si no arranca, no se cambia nada.
// - Guarda copia de lo actual en soulseek-movil\respaldo-<fecha> y deja "Volver a la anterior".
// - Pide la cabecera X-TicoVibes (otra pagina web no puede mandarla sin permiso) y no ejecuta ordenes que vengan de afuera.
'use strict';
const fs = require('fs'), fsp = fs.promises, path = require('path'), crypto = require('crypto'), http = require('http'), https = require('https');
const { spawn, execFile } = require('child_process');
const E = process.env;
const ROOT = E.TV_ROOT || 'C:\\TicoVibes\\recursos\\soulseek-movil';
const DIR = path.join(ROOT, 'actualizar');
const VERSION = path.join(DIR, 'version.json'), ULTIMA = path.join(DIR, 'ultima.json');
const REPO = 'elperezosodigital/TicoVibes-Slskd', RAMA = 'main', CARPETA = 'app-listas';
const API = E.TV_GH_API || 'https://api.github.com', RAW = E.TV_GH_RAW || 'https://raw.githubusercontent.com';
const PUERTO_PRUEBA = +(E.TV_PUERTO_PRUEBA || 8779);
// Lista de archivos: la manda el repo en app-listas/pagina.json (asi un modulo nuevo no necesita otro bloque). Si no esta, esta:
const POR_DEFECTO = ['servidor.js', 'p2p.js', 'ordenar.js', 'escuchar.js', 'portadas.js', 'actualizar.js', 'www/index.html'];
const PERMITIDO = /^(?:[a-z0-9-]+\.js|www\/[a-z0-9-]+\.(?:html|json|png))$/;
const SHA = /^[0-9a-f]{40}$/;
const ORIGENES=new Set([new URL(API).origin,new URL(RAW).origin]);

let log = () => {}, ocupado = false, saliendo = false;
const ARRANQUE = new Date().toISOString();   // la pagina lo usa para saber que el server ya se reinicio
const JT = 'application/json; charset=utf-8';
function enviarJson(res, code, obj) { if (res.headersSent || res.destroyed) return; const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, { 'Content-Type': JT, 'Cache-Control': 'no-store', 'Content-Length': b.length }); res.end(b); }
const leerJson = async f => { try { return JSON.parse(await fsp.readFile(f, 'utf8')) } catch { return null } };
async function escribirJson(f, v) { await fsp.mkdir(path.dirname(f), { recursive: true }); await fsp.writeFile(f + '.tmp', JSON.stringify(v, null, 1), 'utf8'); await fsp.rename(f + '.tmp', f) }
const fecha = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}` };
const local = f => path.join(ROOT, ...f.split('/'));

/* ---------- GitHub ---------- */
function pedir(url, max, saltos = 0) {
  return new Promise((ok, mal) => { const u=new URL(url);if(!ORIGENES.has(u.origin)||u.username||u.password)return mal(new Error('origen de actualización no permitido'));const mod=u.protocol==='http:'?http:https;
    const req = mod.get(u, { headers: { 'User-Agent': 'TicoVibes-Listas', 'Accept': 'application/vnd.github+json' }, timeout: 20000 }, r => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && saltos < 3) { r.resume(); return ok(pedir(new URL(r.headers.location, u).href, max, saltos + 1)) }
      const ch = []; let n = 0;
      r.on('data', c => { n += c.length; if (n > max) { req.destroy(new Error('respuesta demasiado grande')) } else ch.push(c) });
      r.on('end', () => r.statusCode === 200 ? ok(Buffer.concat(ch)) : mal(new Error(`GitHub contesto ${r.statusCode}` + (r.statusCode === 403 ? ' (muchas consultas; espere unos minutos)' : ''))));
      r.on('error', mal); });
    req.on('timeout', () => req.destroy(new Error('GitHub no contesto a tiempo'))); req.on('error', mal); }); }
const gh = async p => JSON.parse((await pedir(`${API}/repos/${REPO}${p}`, 8 * 1048576)).toString('utf8'));
const huella = b => crypto.createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');
const linea = c => { const m = String(c.commit && c.commit.message || '').split('\n').map(s => s.trim()).filter(Boolean);
  // En los "Merge pull request" lo que dice el cambio es la segunda linea
  return (/^Merge pull request/.test(m[0] || '') && m[1] ? m[1] : m[0] || '').slice(0, 160) };
let nuevaCache=null,nuevaT=0,nuevaEnCurso=null;
function masNueva(fresca=false){
  if(!fresca&&nuevaCache&&Date.now()-nuevaT<30000)return Promise.resolve(nuevaCache);
  if(!nuevaEnCurso||fresca){
    const p=gh(`/commits/${RAMA}`).then(c=>{if(!SHA.test(c?.sha||''))throw Error('commit no válido');nuevaT=Date.now();return nuevaCache={sha:c.sha,fecha:c.commit?.committer?.date,mensaje:linea(c)}}).finally(()=>{if(nuevaEnCurso===p)nuevaEnCurso=null});
    nuevaEnCurso=p;return p
  }return nuevaEnCurso
}

async function estado() {
  const instalada = await leerJson(VERSION), ultima = await leerJson(ULTIMA);
  const nueva = await masNueva();
  let cambios = [];
  if (instalada && SHA.test(instalada.sha || '') && instalada.sha !== nueva.sha) {
    try { const cmp = await gh(`/compare/${instalada.sha}...${nueva.sha}`);
      cambios = (cmp.commits || []).filter(c => (c.parents || []).length > 1 || !(cmp.commits || []).some(m => (m.parents || []).length > 1)).map(linea) } catch (e) { cambios = [] } }
  cambios = [...new Set(cambios.filter(Boolean))].reverse().slice(0, 30);
  return { instalada: instalada && instalada.sha ? instalada : null, nueva, hayNueva: !instalada || instalada.sha !== nueva.sha, cambios,
    deshacer: !!(ultima && ultima.respaldo), ocupado }; }

/* ---------- revisar y probar la version nueva antes de tocar nada ---------- */
const nodeCheck = f => new Promise(ok => execFile(process.execPath, ['--check', f], { timeout: 30000, windowsHide: true }, (e, so, se) => ok(e ? String(se || e.message).split('\n').slice(0, 4).join(' ') : null)));
async function probar(dir) {
  const env = {}; for (const k of ['SystemRoot', 'windir', 'PATH', 'Path', 'TEMP', 'TMP', 'USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'ProgramData']) if (E[k]) env[k] = E[k];
  // Sin claves, sin padre, con carpetas de prueba: la copia de prueba no toca listas, musica ni descargas
  Object.assign(env, { TV_ROOT: dir, TV_PORT: String(PUERTO_PRUEBA), TV_LISTAS: path.join(dir, 'listas'), TV_MUSIC: path.join(dir, 'music'), TV_PRUEBA: '1', TV_HOST: '127.0.0.1' });
  const hijo = spawn(process.execPath, [path.join(dir, 'servidor.js')], { cwd: dir, env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = ''; hijo.stderr.on('data', c => { err = (err + c).slice(-600) });
  let salio = null; hijo.on('exit', c => { salio = c });
  try {
    for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 500));
      if (salio !== null) return `la version nueva se cerro al arrancar: ${(err.match(/^\w*Error\b.*$/m) || [err.trim().split('\n').pop() || 'codigo ' + salio])[0]}`;
      const tx = await new Promise(ok => { const q = http.get({ host: '127.0.0.1', port: PUERTO_PRUEBA, path: '/', timeout: 3000 }, r => { const ch = []; r.on('data', c => ch.push(c)); r.on('end', () => ok(Buffer.concat(ch).toString('utf8'))) });
        q.on('timeout', () => q.destroy()); q.on('error', () => ok('')) });
      if (tx.includes('TicoVibes Listas')) return null; }
    return 'la version nueva no contesto en 20 segundos ' + err;
  } finally { try { hijo.kill() } catch {} } }

async function copiar(origen, destino) { await fsp.mkdir(path.dirname(destino), { recursive: true }); await fsp.copyFile(origen, destino + '.tmp'); await fsp.rename(destino + '.tmp', destino) }
function reiniciar(motivo) { if (saliendo) return; saliendo = true;
  // servidor.ps1 vuelve a abrir Node a los 3 segundos con los archivos nuevos
  log(`Actualizar: ${motivo}; me reinicio para usar los archivos nuevos`); setTimeout(() => process.exit(0), 800) }

async function aplicar(sha) {
  const nueva = await masNueva(true);
  if (sha !== nueva.sha) return { code: 409, obj: { error: 'Salió otra versión mientras tanto. Toque «Buscar» otra vez.' } };
  const arbol = await gh(`/git/trees/${sha}?recursive=1`), mapa = new Map();
  for (const x of arbol.tree || []) if(x.type==='blob'&&x.mode!=='120000'&&typeof x.path==='string'&&SHA.test(x.sha||''))mapa.set(x.path,x.sha);
  const base = `${RAW}/${REPO}/${sha}/${CARPETA}/`;
  let lista = POR_DEFECTO;
  if (mapa.has(`${CARPETA}/pagina.json`)) {
    const b = await pedir(base + 'pagina.json', 65536);
    if (huella(b) !== mapa.get(`${CARPETA}/pagina.json`)) throw new Error('pagina.json no coincide con GitHub');
    lista = (JSON.parse(b.toString('utf8')) || {}).archivos; }
  if (!Array.isArray(lista) || !lista.length || lista.length>128 || new Set(lista).size!==lista.length || lista.some(f=>typeof f!=='string') || !lista.includes('servidor.js') || !lista.includes('www/index.html')) throw new Error('la lista de archivos de la version nueva no es valida');
  const malos = lista.filter(f => !PERMITIDO.test(f)); if (malos.length) throw new Error('la version nueva trae archivos que el boton no cambia: ' + malos.join(', ') + '. Esa vez hay que usar el bloque.');
  const nuevaDir = path.join(DIR, 'nueva'), prueba = path.join(DIR, 'prueba');
  await fsp.rm(nuevaDir, { recursive: true, force: true }); await fsp.rm(prueba, { recursive: true, force: true });
  try {
    // 1) Bajar todo y revisar la huella de cada archivo
    for (const f of lista) { const h = mapa.get(`${CARPETA}/${f}`); if (!h) throw new Error(`${f} no esta en la version nueva`);
      const b = await pedir(base + f, 16 * 1048576); if (huella(b) !== h) throw new Error(`${f} llego distinto a como esta en GitHub`);
      await fsp.mkdir(path.dirname(path.join(nuevaDir, ...f.split('/'))), { recursive: true }); await fsp.writeFile(path.join(nuevaDir, ...f.split('/')), b); }
    // 2) Que cada .js sea JavaScript valido
    for (const f of lista.filter(f => f.endsWith('.js'))) { const e = await nodeCheck(path.join(nuevaDir, f)); if (e) throw new Error(`${f} tiene un error: ${e}`) }
    // 3) Arrancar la version nueva en otro puerto y ver que conteste (con los iconos/manifest actuales si la lista no los trae)
    await fsp.cp(nuevaDir, prueba, { recursive: true });
    for (const f of ['www/manifest.json', 'www/icon.png', 'www/icon-512.png']) if (!lista.includes(f)) await fsp.copyFile(local(f), path.join(prueba, ...f.split('/'))).catch(() => {});
    const fallo = await probar(prueba); if (fallo) throw new Error(fallo);
    // 4) Copia de lo actual y cambio
    const antes = await leerJson(VERSION), respaldo = path.join(ROOT, 'respaldo-' + fecha()), nuevos = [];
    let cambiaJs = false;
    for (const f of lista) { const d = local(f); let viejo = null; try { viejo = await fsp.readFile(d) } catch {}
      if (viejo) await copiar(d, path.join(respaldo, ...f.split('/'))); else nuevos.push(f);
      const nb = await fsp.readFile(path.join(nuevaDir, ...f.split('/')));
      if (f.endsWith('.js') && (!viejo || !viejo.equals(nb))) cambiaJs = true; }
    await escribirJson(ULTIMA, { fecha: new Date().toISOString(), antes: antes && antes.sha || null, respaldo, archivos: lista.filter(f => !nuevos.includes(f)), nuevos });
    for (const f of lista) await copiar(path.join(nuevaDir, ...f.split('/')), local(f));
    await escribirJson(VERSION, { sha, fecha: nueva.fecha, mensaje: nueva.mensaje, instalada: new Date().toISOString(), como: 'boton' });
    log(`Actualizar: instalada la version ${sha.slice(0, 7)} (${lista.length} archivos; copia de la anterior en ${respaldo})`);
    return { code: 200, obj: { ok: true, sha, respaldo, reinicia: cambiaJs }, reinicia: cambiaJs };
  } finally { await fsp.rm(nuevaDir, { recursive: true, force: true }).catch(() => {}); await fsp.rm(prueba, { recursive: true, force: true }).catch(() => {}) } }

async function deshacer() {
  const u = await leerJson(ULTIMA); if (!u || !u.respaldo) return { code: 404, obj: { error: 'No hay una actualización para deshacer.' } };
  const r = path.resolve(u.respaldo); if (path.dirname(r) !== path.resolve(ROOT) || !/^respaldo-[0-9-]+$/.test(path.basename(r))) return { code: 400, obj: { error: 'respaldo no valido' } };
  const archivos = (u.archivos || []).filter(f => PERMITIDO.test(f));
  for (const f of archivos) await fsp.access(path.join(r, ...f.split('/')));
  for (const f of archivos) await copiar(path.join(r, ...f.split('/')), local(f));
  if (u.antes) await escribirJson(VERSION, { sha: u.antes, instalada: new Date().toISOString(), como: 'deshacer' }); else await fsp.rm(VERSION, { force: true });
  await fsp.rename(ULTIMA, path.join(DIR, `deshecha-${fecha()}.json`));
  log(`Actualizar: se volvio a la version anterior (${archivos.length} archivos desde ${r})`);
  return { code: 200, obj: { ok: true, reinicia: true }, reinicia: true }; }

async function atender(req, res, u) {
  const p = u.pathname, m = req.method;
  try {
    // ?local=1: sin preguntar a GitHub (la pagina lo usa mientras espera el reinicio)
    if (p === '/api/actualizar/estado' && m === 'GET' && u.searchParams.get('local') === '1') return enviarJson(res, 200, { arranque: ARRANQUE, instalada: await leerJson(VERSION) });
    if (p === '/api/actualizar/estado' && m === 'GET') return enviarJson(res, 200, Object.assign(await estado(), { arranque: ARRANQUE }));
    if ((p === '/api/actualizar/aplicar' || p === '/api/actualizar/deshacer') && m === 'POST') {
      if (req.headers['x-ticovibes'] !== '1') return enviarJson(res, 403, { error: 'no permitido' });
      if (ocupado || saliendo) return enviarJson(res, 409, { error: 'Ya se está actualizando.' });
      ocupado = true;
      try {
        let r;
        if (p.endsWith('/aplicar')) {
          const ch = []; let n = 0; for await (const c of req) { n += c.length; if (n > 4096) return enviarJson(res, 413, { error: 'muy grande' }); ch.push(c) }
          let o = {}; try { o = JSON.parse(Buffer.concat(ch).toString('utf8')) || {} } catch {}
          if (typeof o.sha!=='string'||!SHA.test(o.sha)) return enviarJson(res, 400, { error: 'version no valida' });
          r = await aplicar(o.sha);
        } else r = await deshacer();
        enviarJson(res, r.code, r.obj);
        if (r.reinicia) reiniciar(p.endsWith('/aplicar') ? 'version nueva instalada' : 'version anterior restaurada');
        return;
      } finally { ocupado = false } }
    return enviarJson(res, 404, { error: 'no existe' });
  } catch (e) { log('Actualizar: ' + e.message); return enviarJson(res, 502, { error: 'No se cambió nada: ' + e.message }) } }

module.exports = function (o) { if (o && o.log) log = o.log; return { atender }; };
