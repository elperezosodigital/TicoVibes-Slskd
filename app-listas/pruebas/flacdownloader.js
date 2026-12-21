'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { buscar, abrir } = require('../flacdownloader');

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

test('abre la busqueda en Windows sin afirmar que el archivo ya se bajo', async () => {
  let invocacion;
  const lanzar = (...args) => {
    invocacion = args;
    const hijo = new EventEmitter();
    queueMicrotask(() => hijo.emit('close', 0));
    return hijo;
  };
  assert.deepEqual(await abrir({ artista: 'Kevin MacLeod', titulo: 'Scheming Weasel' }, { lanzar }),
    { manual: true, titulo: 'Scheming Weasel', artista: 'Kevin MacLeod' });
  assert.equal(invocacion[0], process.env.ComSpec || 'cmd.exe');
  assert.deepEqual(invocacion[1].slice(0, 3), ['/d', '/s', '/c']);
  assert.equal(invocacion[2].windowsVerbatimArguments, true);
  assert.equal(new URL(invocacion[1][3].match(/"(https:\/\/[^\"]+)"$/)[1]).searchParams.get('q'), 'Kevin MacLeod Scheming Weasel');
});
