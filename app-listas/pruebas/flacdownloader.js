'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { buscar, abrir, coincide } = require('../flacdownloader');

test('busqueda codifica la consulta y normaliza resultados limitados', async () => {
  const fetcher = async (url) => {
    assert.equal(url.origin, 'https://flacdownloader.com');
    assert.equal(url.searchParams.get('q'), 'Artista & Tema');
    return { ok: true, json: async () => ({ tracks: [{ id: 42, title: 'Tema', artist: 'Artista', bitDepth: 24, cover: 'https://example.com/cover.jpg' }, {}] }) };
  };
  assert.deepEqual(await buscar(' Artista  &  Tema ', { fetcher }), [{
    id: '42', titulo: 'Tema', artista: 'Artista', album: '', duracion: 0,
    portada: 'https://example.com/cover.jpg', bits: 24, khz: 0, url: ''
  }]);
});

test('si la busqueda completa no devuelve resultados busca por titulo', async () => {
  const consultas = [];
  const fetcher = async url => {
    consultas.push(url.searchParams.get('q'));
    return { ok: true, json: async () => ({ tracks: consultas.length === 1 ? [] : [{ id: 1, title: 'Scheming Weasel', artist: 'Kevin MacLeod' }] }) };
  };
  const res = await buscar('Kevin MacLeod Scheming Weasel', { fetcher });
  assert.deepEqual(consultas, ['Kevin MacLeod Scheming Weasel', 'Scheming Weasel']);
  assert.equal(res[0].titulo, 'Scheming Weasel');
});

test('elige solo titulo y artista completos, no una coincidencia parcial', () => {
  const pista = { titulo: 'NENA', artista: 'Alejo' };
  assert.equal(coincide('NENA\nAlejo\n0:00\nDescargar', pista), true);
  assert.equal(coincide('Nena Boba\nAlejo\nDescargar', pista), false);
  assert.equal(coincide('NENA\nAlejo Gomez\nDescargar', pista), false);
});

test('deja la pista en la pantalla de formatos sin pulsar FLAC', async () => {
  const acciones = [];
  const pista = { artista: 'Alejo', titulo: 'NENA' };
  const enlace = {
    locator: () => ({ innerText: async () => 'NENA\nAlejo\n0:00\nDescargar' }),
    click: async () => acciones.push('abrir pista')
  };
  const pagina = {
    goto: async url => acciones.push('visitar ' + url),
    locator: selector => selector === 'body'
      ? { innerText: async () => 'NENA\nAlejo\nFLAC\nMP3 320K' }
      : selector === 'a'
        ? { filter: () => ({ first: () => ({ waitFor: async () => {} }), count: async () => 1, nth: () => enlace }) }
        : { first: () => ({ fill: async q => acciones.push('buscar ' + q) }) },
    getByRole: () => ({ first: () => ({ click: async () => acciones.push('enviar busqueda') }) }),
    waitForURL: async () => acciones.push('pantalla /download'),
    bringToFront: async () => acciones.push('mostrar Chrome')
  };
  const chromium = { launchPersistentContext: async () => ({
    browser: () => ({ isConnected: () => true }),
    newPage: async () => pagina
  }) };
  assert.deepEqual(await abrir(pista, { chromium }), { manual: true, preparado: true, ...pista });
  assert.deepEqual(acciones, [
    'visitar https://flacdownloader.com', 'buscar Alejo NENA', 'enviar busqueda',
    'abrir pista', 'pantalla /download', 'mostrar Chrome'
  ]);
});


test('varias versiones dejan la busqueda abierta para escoger a mano', async () => {
  const acciones = [];
  const enlace = () => ({
    locator: () => ({ innerText: async () => 'Game of Thrones\\n40 Fingers\\nDescargar' }),
    click: async () => acciones.push('abrir pista')
  });
  const pagina = {
    goto: async () => {},
    locator: selector => selector === 'body'
      ? { innerText: async () => 'Resultados' }
      : selector === 'a'
        ? { filter: () => ({ first: () => ({ waitFor: async () => {} }), count: async () => 2, nth: () => enlace() }) }
        : { first: () => ({ fill: async () => {} }) },
    getByRole: () => ({ first: () => ({ click: async () => {} }) }),
    bringToFront: async () => acciones.push('mostrar Chrome')
  };
  const chromium = { launchPersistentContext: async () => ({
    browser: () => ({ isConnected: () => true }),
    newPage: async () => pagina
  }) };
  assert.deepEqual(await abrir({ artista: '40 Fingers', titulo: 'Game of Thrones' }, { chromium }), {
    manual: true, preparado: false, artista: '40 Fingers', titulo: 'Game of Thrones'
  });
  assert.deepEqual(acciones, ['mostrar Chrome']);
});
