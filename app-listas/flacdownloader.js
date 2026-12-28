// Prepara la pista elegida en Chrome de Windows. La persona escoge el formato
// y confirma la descarga; el servidor nunca pulsa el boton FLAC/MP3.
'use strict';
const path = require('path');
const os = require('os');

const BASE = 'https://flacdownloader.com';

async function consultar(q, fetcher) {
  const url = new URL('/api/qobuz/search', BASE);
  url.searchParams.set('q', q);
  url.searchParams.set('offset', '0');
  const response = await fetcher(url, { signal: AbortSignal.timeout(12000), headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Flac Downloader respondio ${response.status}`);
  const data = await response.json();
  if (data.error || !Array.isArray(data.tracks)) throw new Error('Flac Downloader no devolvio resultados validos');
  return data.tracks;
}

async function buscar(consulta, { fetcher = fetch } = {}) {
  const q = String(consulta || '').replace(/\s+/g, ' ').trim().slice(0, 150);
  if (!q) return [];
  let tracks = await consultar(q, fetcher);
  // Algunas consultas "artista + titulo" no devuelven nada, aunque el titulo si existe.
  const palabras = q.split(' ');
  if (!tracks.length && palabras.length > 2) tracks = await consultar(palabras.slice(-2).join(' '), fetcher);
  return tracks.slice(0, 80).filter(t => t && t.id && t.title && t.artist).map(t => ({
    id: String(t.id), titulo: String(t.title).slice(0, 200), artista: String(t.artist).slice(0, 200),
    album: String(t.album || '').slice(0, 200), duracion: Number(t.durationMs || 0),
    portada: /^https:\/\//.test(t.cover || '') ? t.cover : '',
    bits: Number(t.bitDepth || 0), khz: Number(t.samplingRate || 0), url: String(t.url || '')
  }));
}

function normal(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
// La tarjeta puede incluir controles y duracion. Solo cuentan titulo y artista
// como renglones completos: "NENA" nunca debe elegir "Nena Boba".
function coincide(texto, pista) {
  const lineas = String(texto || '').split(/[\r\n]+/).map(normal).filter(Boolean);
  return lineas.includes(normal(pista.titulo)) && lineas.includes(normal(pista.artista));
}

let contexto, motor;
let turno = Promise.resolve();
async function abrir(resultado, { chromium } = {}) {
  const pista = { titulo: String(resultado.titulo || '').trim(), artista: String(resultado.artista || '').trim() };
  if (!pista.titulo || !pista.artista) throw new Error('La cancion ya no esta disponible');
  if (!chromium) {
    try { chromium = require('playwright-core').chromium }
    catch { throw new Error('Falta playwright-core en soulseek-movil; instale las dependencias antes de usar FLAC Downloader') }
  }
  const preparar = async () => {
    if (!contexto || !contexto.browser()?.isConnected() || motor !== chromium) {
      motor = chromium;
      contexto = await chromium.launchPersistentContext(
        process.env.TV_FLAC_PERFIL || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'TicoVibes', 'Chrome-FLAC'),
        { executablePath: process.env.TV_FLAC_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: false });
    }
    const pagina = await contexto.newPage();
    await pagina.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 45000 });
    if (/verify you are human|verifica que eres humano|checking your browser|just a moment/i.test(await pagina.locator('body').innerText()))
      throw new Error('Complete la verificacion en Chrome del servidor y vuelva a intentar');
    const entrada = pagina.locator('input[type="search"], input[placeholder*="Buscar"], input[placeholder*="Search"], input[type="text"]').first();
    await entrada.fill(`${pista.artista} ${pista.titulo}`);
    await pagina.getByRole('button', { name: /buscar|search/i }).first().click();
    const enlaces = pagina.locator('a').filter({ hasText: /^Descargar$|^Download$/i });
    await enlaces.first().waitFor({ state: 'visible', timeout: 30000 });
    const candidatos = [];
    for (let i = 0, n = Math.min(await enlaces.count(), 80); i < n; i++) {
      const enlace = enlaces.nth(i);
      // El enlace esta dentro de la tarjeta de resultados. Subimos hasta el
      // primer bloque que contiene titulo y artista, sin abarcar otras pistas.
      for (let nivel = 1; nivel <= 5; nivel++) {
        const bloque = enlace.locator('xpath=' + '../'.repeat(nivel).slice(0, -1));
        const texto = await bloque.innerText().catch(() => '');
        if (texto.length > 700) break;
        if (coincide(texto, pista)) { candidatos.push(enlace); break }
      }
    }
    if (!candidatos.length) throw new Error('La pista exacta no aparece en FLAC Downloader');
    if (candidatos.length > 1) {
      // Si hay varias versiones, la busqueda ya esta abierta en Chrome.
      // No elegimos una pista distinta ni informamos una descarga fallida.
      await pagina.bringToFront();
      return { manual: true, preparado: false, titulo: pista.titulo, artista: pista.artista };
    }
    await candidatos[0].click();
    await pagina.waitForURL(/\/download(?:[/?#]|$)/, { timeout: 30000 });
    const cuerpo = await pagina.locator('body').innerText();
    if (!coincide(cuerpo, pista) || !/FLAC/i.test(cuerpo))
      throw new Error('No se pudo verificar la pista en la pantalla de formatos');
    await pagina.bringToFront();
    return { manual: true, preparado: true, titulo: pista.titulo, artista: pista.artista };
  };
  const actual = turno.then(preparar, preparar);
  turno = actual.catch(() => {});
  return actual;
}

module.exports = { buscar, abrir, coincide };
