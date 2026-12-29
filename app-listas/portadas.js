// TicoVibes Listas - portadas de las canciones de las listas (solo para mostrarlas en la pagina).
// - GET /api/portada?a=<artista>&t=<titulo>  ->  {url}  (url de la portada en Deezer o iTunes, o null si no se encontro)
// El server busca primero en Deezer y si no en iTunes (con las mismas funciones que Ordenar descargas).
// Lo encontrado se guarda en portadas-cache.json para no volver a buscarlo. No baja ni cambia archivos de musica.
'use strict';
const fs = require('fs'), fsp = fs.promises, path = require('path');
const E = process.env;
const ROOT = E.TV_ROOT || 'C:\\TicoVibes\\recursos\\soulseek-movil';
const CACHE = path.join(ROOT, 'portadas-cache.json');
const DEEZER = E.TV_DEEZER || 'https://api.deezer.com';
const ITUNES = E.TV_ITUNES || 'https://itunes.apple.com';
const REINTENTO = 7 * 24 * 3600e3;   // lo que no se encontro se vuelve a buscar despues de 7 dias
const MAX_COLA = 300, ESPACIO = 250;  // Deezer deja 50 consultas cada 5 s: aqui va una cada 250 ms

let log = () => {}, web = null;
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
const sinFeat = s => String(s || '').replace(/\s*[\(\[](feat\.?|ft\.?|featuring|con|with)\s[^\)\]]*[\)\]]/ig, '').replace(/\s+(feat\.?|ft\.?)\s.*$/i, '').trim();
const primerArtista = a => String(a || '').split(/,|&| x | y | feat\.? /i)[0].trim();
const clave = (a, t) => norm(primerArtista(a)) + '|' + norm(sinFeat(t));

let cache=Object.create(null),carga=null,sucio=false,guardando=false,cacheN=0;
function urlSegura(u){try{const x=new URL(String(u));return x.protocol==='https:'&&!x.username&&!x.password&&/(^|\.)dzcdn\.net$|(^|\.)mzstatic\.com$/i.test(x.hostname)?x.href:null}catch{return null}}
function cargar(){if(!carga)carga=(async()=>{try{const st=await fsp.stat(CACHE);if(st.size>50*1048576)return;const x=JSON.parse(await fsp.readFile(CACHE,'utf8'));if(x&&typeof x==='object'&&!Array.isArray(x))for(const [k,v] of Object.entries(x).slice(-50000))if(v&&typeof v==='object')cache[k]={u:urlSegura(v.u),f:Number(v.f)||0};cacheN=Object.keys(cache).length}catch{}})();return carga}
setInterval(async () => { if(!sucio||guardando)return;sucio=false;guardando=true;
  try { await fsp.writeFile(CACHE + '.tmp', JSON.stringify(cache), 'utf8'); await fsp.rename(CACHE + '.tmp', CACHE) } catch (e) { sucio=true;log('Portadas: no pude guardar la cache: ' + e.message) }finally{guardando=false} }, 10e3).unref();

function puntaje(art, tit, xArt, xTit) { const a = norm(art), t = norm(sinFeat(tit)), xa = norm(xArt), xt = norm(sinFeat(xTit)); let p = 0;
  if (a && xa && (a === xa || xa.includes(a) || a.includes(xa))) p += 2;
  if (t && xt && t === xt) p += 2; else if (t && xt && (xt.startsWith(t) || t.startsWith(xt))) p += 1.5; else if (t && xt && (xt.includes(t) || t.includes(xt))) p += 1;
  return p; }
async function buscar(a, t) {
  const art = primerArtista(a), tit = sinFeat(t);
  const elegir = (lista, f) => { let b = null; for (const x of lista || []) { const v=f(x);v.url=urlSegura(v.url);if(v.url && v.p >= 3 && (!b || v.p > b.p)) b = v } return b && b.url };
  const dz = await web(`${DEEZER}/search?limit=8&q=${encodeURIComponent(`artist:"${art}" track:"${tit}"`)}`);
  let u = elegir(dz && dz.data, x => ({ url: x.album && (x.album.cover_medium || x.album.cover_big), p: puntaje(art, tit, x.artist && x.artist.name, x.title) }));
  if (u) return u;
  const dz2 = await web(`${DEEZER}/search?limit=8&q=${encodeURIComponent(art + ' ' + tit)}`);
  u = elegir(dz2 && dz2.data, x => ({ url: x.album && (x.album.cover_medium || x.album.cover_big), p: puntaje(art, tit, x.artist && x.artist.name, x.title) }));
  if (u) return u;
  const it = await web(`${ITUNES}/search?country=us&limit=8&entity=song&term=${encodeURIComponent(art + ' ' + tit)}`);
  return elegir(it && it.results, x => ({ url: x.artworkUrl100 && x.artworkUrl100.replace(/\d+x\d+bb/, '300x300bb'), p: puntaje(art, tit, x.artistName, x.trackName) })) || null; }

// Una sola fila de busquedas, una cada 250 ms, para no molestar a Deezer ni a iTunes
const cola = [], esperando = new Map(); let corriendo = false;
async function correr() { if (corriendo) return; corriendo = true;
  try { while (cola.length) { const k = cola.shift(); const { a, t, fs: fns } = esperando.get(k);
      let url = null; try { url = await buscar(a, t) } catch {}
      if(!Object.hasOwn(cache,k))cacheN++;cache[k]={u:url,f:Date.now()};if(cacheN>50000){for(const key of Object.keys(cache).slice(0,5000)){delete cache[key];cacheN--}}sucio=true;esperando.delete(k);for(const f of fns)f(url);
      await new Promise(r => setTimeout(r, ESPACIO)) } }
  finally { corriendo = false } }
function pedir(a, t) { const k = clave(a, t);
  return new Promise(ok => { if(esperando.has(k)){const fns=esperando.get(k).fs;if(fns.length>=100)return ok(undefined);return fns.push(ok)}
    if (cola.length >= MAX_COLA) { const viejo = cola.shift(); const w = esperando.get(viejo); esperando.delete(viejo); for (const f of w.fs) f(undefined) }
    esperando.set(k, { a, t, fs: [ok] }); cola.push(k); correr() }); }

const JT = 'application/json; charset=utf-8';
function enviar(res, code, obj) { if (res.headersSent || res.destroyed) return; const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, { 'Content-Type': JT, 'Cache-Control': 'no-store', 'Content-Length': b.length }); res.end(b); }
async function atender(req, res, u) {
  if (u.pathname !== '/api/portada' || req.method !== 'GET') return enviar(res, 404, { error: 'no existe' });
  const a = String(u.searchParams.get('a') || '').slice(0, 200), t = String(u.searchParams.get('t') || '').slice(0, 200);
  if (!norm(t)) return enviar(res, 400, { error: 'falta el titulo' });
  await cargar(); const k = clave(a, t), c = cache[k];
  if (c && (c.u || Date.now() - c.f < REINTENTO)) return enviar(res, 200, { url: c.u || null });
  const url = await pedir(a, t);
  return enviar(res, 200, url === undefined ? { url: null, luego: true } : { url: url || null }); }

module.exports = function (o) { if (o && o.log) log = o.log; web = o.jsonWeb; return { atender }; };
