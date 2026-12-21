// La descarga ocurre en el navegador de Windows: el sitio exige una sesion
// interactiva y puede pedir verificacion. Abrirlo no significa haber bajado nada.
'use strict';
const { spawn } = require('child_process');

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

async function abrir(resultado, { lanzar = spawn } = {}) {
  const artista = String(resultado.artista || '').trim();
  if (!artista || !resultado.titulo) throw new Error('La cancion ya no esta disponible');
  // La pagina no ofrece un enlace estable a una pista de la busqueda.
  // Buscar por artista y titulo conserva la cancion elegida en el celular.
  const url = new URL(BASE);
  url.searchParams.set('q', `${artista} ${String(resultado.titulo).trim()}`);
  // explorer.exe no siempre admite CreateProcess desde el proceso Node que
  // ejecuta el servidor (spawn EPERM). "start" usa la asociacion de URL de
  // Windows para abrir el navegador predeterminado en la sesion interactiva.
  // cmd.exe interpreta sus propias comillas. El escape automatico de Node
  // produce \" en la linea de comandos y deja "start" esperando sin abrir nada.
  const hijo = lanzar(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `start "" "${url.href}"`],
    { stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
  await new Promise((resolve, reject) => {
    const limite = setTimeout(() => { hijo.kill(); reject(new Error('Windows tardo demasiado en abrir el navegador')) }, 10000);
    hijo.once('error', e => { clearTimeout(limite); reject(e) });
    hijo.once('close', code => { clearTimeout(limite); code === 0 ? resolve() : reject(new Error(`Windows no pudo abrir el navegador (${code})`)) });
  });
  return { manual: true, titulo: resultado.titulo, artista };
}

module.exports = { buscar, abrir };
