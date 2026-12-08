// TicoVibes Listas - ESTADISTICAS (solo mira, no cambia nada): GET /api/estadisticas
// - Cuanto de cada lista ya esta en la biblioteca (con la misma regla que la pagina usa para "Ya está").
// - Que red trae mas canciones: cuenta las canciones que entraron a la biblioteca con "Ordenar",
//   segun la carpeta de donde salieron (Soulseek, DC++, torrents, eMule). Lee los registros de ordenar\registro-*.json;
//   lo que se deshizo no cuenta.
// TicoVibes (el servidor de streaming) muestra esto mismo en su pantalla "Análisis y estadísticas de música".
'use strict';
const fsp = require('fs').promises, path = require('path');

const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const baseT = t => norm(String(t || '').replace(/\s*[([](feat\.?|ft\.?|with)[^)\]]*[)\]]/ig, ''));
const arts = a => String(a || '').split(/,|&| y | x /i).map(norm).filter(Boolean);
const lc = s => String(s).toLowerCase();
const dentro = (hijo, padre) => { const h = lc(path.resolve(hijo)), p = lc(path.resolve(padre)); return h === p || h.startsWith(p.endsWith(path.sep) ? p : p + path.sep) };
const AUD = new Set(['.flac', '.wav', '.mp3', '.m4a', '.aac', '.ogg', '.opus', '.aiff', '.aif', '.alac', '.ape', '.wma']);
const MUSICA = new Set(['album', 'sencillo', 'nuevo']);
// Nombre de cada programa -> red que se muestra
const RED_DE = { 'AirDC++': 'DC++', qBittorrent: 'Torrents', aMule: 'eMule' };
const POR_CARPETA = [[/[\\/]AirDC\+\+([\\/]|$)/i, 'DC++'], [/[\\/]qBittorrent([\\/]|$)/i, 'Torrents'], [/[\\/]aMule([\\/]|$)/i, 'eMule']];

// Lista -> cuantas ya tiene. lib: [{a, t}] (lo mismo que da /lib).
function cobertura(lista, lib) {
  const LIB = new Map();
  for (const x of lib) { const k = baseT(x.t); if (!LIB.has(k)) LIB.set(k, []); LIB.get(k).push(norm(x.a)) }
  let tiene = 0;
  for (const s of lista) {
    const fs = LIB.get(baseT(s.t)), as = arts(s.a);
    if (fs && fs.some(f => as.some(a => f.includes(a) || a.includes(f)))) tiene++;
    else if (fs && !as.length) tiene++; // la lista no dice artista: basta el titulo
  }
  return { total: lista.length, tiene, falta: lista.length - tiene };
}

// De que red salio un archivo, segun su carpeta de origen.
function redDe(de, { soulseek, carpetas }) {
  if (soulseek && dentro(de, soulseek)) return 'Soulseek';
  for (const c of carpetas || []) if (c && c.dir && dentro(de, c.dir)) return RED_DE[c.red] || c.red;
  for (const [re, red] of POR_CARPETA) if (re.test(path.dirname(de))) return red;
  return 'Descargas (otras)';
}

module.exports = function ({ log = () => {}, biblioteca, listasDir, registros, soulseek, carpetas = async () => ({ listas: [] }) }) {
  let cache = null, cacheT = 0;
  async function calcular() {
    // Listas
    const lib = JSON.parse((await biblioteca()).toString('utf8'));
    const listas = [];
    let ns = []; try { ns = (await fsp.readdir(listasDir)).filter(n => lc(path.extname(n)) === '.json') } catch {}
    for (const n of ns) {
      let v = []; try { v = JSON.parse(await fsp.readFile(path.join(listasDir, n), 'utf8')) } catch { continue }
      if (!Array.isArray(v)) continue;
      listas.push({ nombre: path.basename(n, path.extname(n)), ...cobertura(v.filter(x => x && x.t), lib) });
    }
    listas.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }));
    // Redes
    let dirs = []; try { dirs = ((await carpetas()) || {}).listas || [] } catch {}
    const redes = new Map(), hace30 = Date.now() - 30 * 86400e3;
    let rs = []; try { rs = (await fsp.readdir(registros)).filter(n => /^registro-\d{8}-\d{6}\.json$/.test(n)) } catch {}
    for (const n of rs) {
      let reg; try { reg = JSON.parse(await fsp.readFile(path.join(registros, n), 'utf8')) } catch { continue }
      if (!reg || reg.deshecho) continue;
      const reciente = Date.parse(reg.fecha) >= hace30;
      for (const m of reg.movidos || []) {
        if (!MUSICA.has(m.tipo) || !m.de || !m.a || !AUD.has(lc(path.extname(m.a)))) continue;
        const red = redDe(m.de, { soulseek, carpetas: dirs });
        if (!redes.has(red)) redes.set(red, { red, canciones: 0, bytes: 0, ultimos30: 0 });
        const r = redes.get(red); r.canciones++; if (reciente) r.ultimos30++;
        try { r.bytes += (await fsp.stat(m.a)).size } catch { /* ya no esta ahi (se movio o se aparto) */ }
      }
    }
    return { listas, redes: [...redes.values()].sort((a, b) => b.canciones - a.canciones), calculado: new Date().toISOString() };
  }
  async function atender(req, res, enviarJson) {
    if (req.method !== 'GET') return enviarJson(res, 405, { error: 'no permitido' });
    try {
      if (!cache || Date.now() - cacheT > 60e3) { cache = await calcular(); cacheT = Date.now() }
      return enviarJson(res, 200, cache);
    } catch (e) { log('Estadisticas, error: ' + (e && e.message)); return enviarJson(res, 500, { error: 'no se pudieron calcular' }) }
  }
  return { atender, calcular };
};
module.exports.cobertura = cobertura;
module.exports.redDe = redDe;
