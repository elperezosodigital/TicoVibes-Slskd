// TicoVibes Listas - pestaña Cine (películas y series).
// - GET /api/cine/titulos?q=<texto>
//     busca la película o la serie en iTunes (tienda de EE. UU. y de México, para que sirva en inglés o en español)
//     y devuelve {res: [{tipo: 'pelicula'|'serie', titulo, es, anio, poster, temporadas, ya, yaTemps}]}.
//     "ya" dice si ya está en Películas o Series: las bibliotecas de TicoVibes (data\libraries.json) y recursos\Movies, Descargas\Movies, Descargas\Series, D:\Movies, D:\Series.
// Solo mira. No baja nada: los torrents se buscan y se piden con /api/p2p (qBittorrent y Prowlarr), igual que en Buscar,
// y cuando terminan, Ordenar los pasa a Películas o Series.
'use strict';
const fsp = require('fs').promises, path = require('path'), os = require('os');
const E = process.env;
const HOME = E.USERPROFILE || os.homedir();
const DESCARGAS = E.TV_DESCARGAS || path.join(HOME, 'Downloads');
const PELIS = [E.TV_PELIS || 'C:\\TicoVibes\\recursos\\Movies', E.TV_PELIS_VIEJA || path.join(DESCARGAS, 'Movies'), E.TV_PELIS_D || 'D:\\Movies'];
const SERIES = [E.TV_SERIES || path.join(DESCARGAS, 'Series'), E.TV_SERIES_D || 'D:\\Series'];
// Ademas, las carpetas de las bibliotecas de TicoVibes (pantalla "Bibliotecas"): tipo Películas y tipo Series (Hernán, 13 dic).
const BIBLIOTECAS_TV = E.TV_BIBLIOTECAS || 'C:\\TicoVibes\\data\\libraries.json';
let bibError = null;
async function carpetasTV() {
  const r = { movies: [], shows: [] };
  try { const j = JSON.parse((await fsp.readFile(BIBLIOTECAS_TV, 'utf8')).replace(/^\uFEFF/, ''));
    for (const l of (Array.isArray(j && j.list) ? j.list : [])) if (l && r[l.type]) for (const p of (Array.isArray(l.paths) ? l.paths : [])) if (typeof p === 'string' && p.trim()) r[l.type].push(p.trim());
    bibError = null }
  catch (e) { const m = `Cine: no pude leer las bibliotecas de TicoVibes (${BIBLIOTECAS_TV}): ${e.message}`; if (m !== bibError) log(m); bibError = m }
  return r; }
const sinRepetir = l => { const v = new Set(); return l.filter(d => { const k = path.resolve(d).toLowerCase(); if (v.has(k)) return false; v.add(k); return true }) };
const ITUNES = E.TV_ITUNES || 'https://itunes.apple.com';
const VID = /\.(mkv|mp4|avi|m4v|mov|ts|wmv)$/i;

let log = () => {}, web = async () => null;
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, 'and').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
const sinAnio = s => String(s || '').replace(/\s*[\(\[]\s*(19|20)\d{2}\s*[\)\]]\s*$/, '').trim();
const anioDe = s => { const m = /[\(\[ ]((?:19|20)\d{2})[\)\] ]?\s*$/.exec(String(s || '')); return m ? +m[1] : 0 };
const poster = (u, w, h) => String(u || '').replace(/\/\d+x\d+(bb)?(-\d+)?\.(jpg|png|webp)$/i, `/${w}x${h}bb.jpg`);

/* ---------- lo que ya hay en Películas y Series (se mira cada minuto como mucho) ---------- */
let bib = null, bibT = 0;
async function nombres(dir) { try { return await fsp.readdir(dir, { withFileTypes: true }) } catch { return [] } }
async function biblioteca() {
  if (bib && Date.now() - bibT < 60e3) return bib;
  const pelis = new Map(), series = new Map();   // norm(titulo) -> [años] ; norm(serie) -> Set(temporadas)
  const tv = await carpetasTV(), dPelis = sinRepetir([...tv.movies, ...PELIS]), dSeries = sinRepetir([...tv.shows, ...SERIES]);
  for (const d of dPelis) for (const e of await nombres(d)) {
    if (!e.isDirectory() && !VID.test(e.name)) continue;
    const n = e.isDirectory() ? e.name : e.name.replace(/\.[^.]+$/, ''), k = norm(sinAnio(n));
    if (!k) continue; if (!pelis.has(k)) pelis.set(k, []); pelis.get(k).push(anioDe(n)); }
  for (const d of dSeries) for (const e of await nombres(d)) {
    if (!e.isDirectory()) continue;
    const k = norm(sinAnio(e.name)); if (!k) continue;
    const ts = series.get(k) || new Set(); series.set(k, ts);
    for (const s of await nombres(path.join(d, e.name))) { const m = s.isDirectory() && /^(?:season|temporada)\s*(\d{1,2})$/i.exec(s.name); if (m) ts.add(+m[1]) } }
  bib = { pelis, series }; bibT = Date.now(); return bib; }

/* ---------- iTunes ---------- */
const url = (pais, q, entidad, n) => `${ITUNES}/search?country=${pais}&media=${entidad === 'movie' ? 'movie' : 'tvShow'}&entity=${entidad}&limit=${n}&term=${encodeURIComponent(q)}`;
async function titulos(q) {
  const [pu, pm, su, sm] = await Promise.all([web(url('us', q, 'movie', 15)), web(url('mx', q, 'movie', 15)), web(url('us', q, 'tvSeason', 50)), web(url('mx', q, 'tvSeason', 50))]);
  const L = x => (x && Array.isArray(x.results) ? x.results : []);
  /* Películas: el título en inglés (así se llaman casi todos los torrents) y, si es otro, el de México */
  const pelis = new Map();
  for (const x of L(pu)) if (x.trackId && x.trackName) pelis.set(x.trackId, { tipo: 'pelicula', id: 'p' + x.trackId, titulo: x.trackName, es: '', anio: +String(x.releaseDate || '').slice(0, 4) || 0,
    poster: poster(x.artworkUrl100, 200, 300), genero: x.primaryGenreName || '', dur: Math.round((x.trackTimeMillis || 0) / 60000) });
  const soloMx = [];
  for (const x of L(pm)) { if (!x.trackId || !x.trackName) continue; const p = pelis.get(x.trackId);
    if (p) { if (norm(x.trackName) !== norm(p.titulo)) p.es = x.trackName } else soloMx.push(x) }
  if (soloMx.length) {   // películas que solo salieron buscando en español: su nombre en inglés, si la tienda de EE. UU. la tiene
    const lk = await web(`${ITUNES}/lookup?country=us&id=${soloMx.slice(0, 15).map(x => x.trackId).join(',')}`), en = new Map(L(lk).map(x => [x.trackId, x.trackName]));
    for (const x of soloMx) { const t = en.get(x.trackId) || x.trackName;
      pelis.set(x.trackId, { tipo: 'pelicula', id: 'p' + x.trackId, titulo: t, es: norm(t) !== norm(x.trackName) ? x.trackName : '', anio: +String(x.releaseDate || '').slice(0, 4) || 0,
        poster: poster(x.artworkUrl100, 200, 300), genero: x.primaryGenreName || '', dur: Math.round((x.trackTimeMillis || 0) / 60000) }) } }
  /* Series: iTunes da cada temporada aparte ("Serie, Season 3"); se juntan por serie */
  const series = new Map();
  const temp = n => { const m = /,?\s*(?:season|temporada|temp\.?)\s*(\d{1,2})\b/i.exec(n || ''); return m ? +m[1] : 0 };
  const nombreSerie = x => String(x.artistName || x.collectionName || '').replace(/,?\s*(?:season|temporada)\s*\d+.*$/i, '').trim();
  for (const [lista, mx] of [[L(su), false], [L(sm), true]]) for (const x of lista) {
    const nom = nombreSerie(x); if (!nom || !x.artistId) continue;
    let s = series.get(x.artistId);
    if (!s) { if (mx && [...series.values()].some(o => norm(o.titulo) === norm(nom))) continue;
      s = { tipo: 'serie', id: 's' + x.artistId, titulo: nom, es: '', anio: 0, poster: poster(x.artworkUrl100, 300, 300), genero: x.primaryGenreName || '', temporadas: new Set() }; series.set(x.artistId, s) }
    else if (mx && norm(nom) !== norm(s.titulo) && !s.es) s.es = nom;
    const a = +String(x.releaseDate || '').slice(0, 4) || 0; if (a && (!s.anio || a < s.anio)) s.anio = a;
    const t = temp(x.collectionName); if (t) s.temporadas.add(t); }
  /* Orden: lo que más se parece a lo que escribió primero */
  const nq = norm(q), parecido = o => { const a = norm(o.titulo), b = norm(o.es); return a === nq || b === nq ? 3 : a.startsWith(nq) || b.startsWith(nq) ? 2 : a.includes(nq) || b.includes(nq) ? 1 : 0 };
  const todo = [...pelis.values(), ...series.values()].map(o => Object.assign(o, { _p: parecido(o) }));
  todo.sort((a, b) => b._p - a._p || (b.anio || 0) - (a.anio || 0));
  const { pelis: yaP, series: yaS } = await biblioteca();
  return todo.slice(0, 24).map(({ _p, ...o }) => {
    if (o.tipo === 'pelicula') { const as = yaP.get(norm(o.titulo)) || yaP.get(norm(o.es)); o.ya = !!as && as.some(a => !a || !o.anio || Math.abs(a - o.anio) <= 1) }
    else { const ts = yaS.get(norm(o.titulo)) || yaS.get(norm(o.es)); o.ya = !!ts; o.yaTemps = ts ? [...ts].sort((a, b) => a - b) : [];
      o.temporadas = [...o.temporadas].sort((a, b) => a - b) }
    return o; }); }

const JT = 'application/json; charset=utf-8';
function enviar(res, code, obj) {
  if (res.headersSent || res.destroyed) return;
  const b = Buffer.from(JSON.stringify(obj)); res.writeHead(code, { 'Content-Type': JT, 'Cache-Control': 'no-store', 'Content-Length': b.length }); res.end(b); }
async function atender(req, res, u) {
  if (u.pathname === '/api/cine/titulos' && req.method === 'GET') {
    const q = String(u.searchParams.get('q') || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!q) return enviar(res, 400, { error: 'escriba el nombre de la película o la serie' });
    try { return enviar(res, 200, { res: await titulos(q) }) }
    catch (e) { log('Cine: no pude buscar ' + q + ': ' + (e && e.message)); return enviar(res, 502, { error: 'no pude buscar en iTunes; pruebe otra vez' }) } }
  return enviar(res, 404, { error: 'no existe' }); }

module.exports = function (o) { if (o && o.log) log = o.log; if (o && o.jsonWeb) web = o.jsonWeb; return { atender, biblioteca } };
