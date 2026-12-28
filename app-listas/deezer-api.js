// deezer-api.js - Wrapper nativo para kmille/deezer-downloader
'use strict';
const httpNative = require('http');

const DEEZER_HOST = '127.0.0.1';
const DEEZER_PORT = 5000;
const TIMEOUT_MS = 5000; // Aumentado a 5s para dar tiempo a la respuesta

function deezerRequest(method, path, body) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: DEEZER_HOST,
      port: DEEZER_PORT,
      path: path,
      method: method,
      timeout: TIMEOUT_MS,
      headers: { 'Content-Type': 'application/json' }
    };

    const req = httpNative.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({ statusCode: res.statusCode, data: JSON.parse(data) });
        } catch {
          resolve({ statusCode: res.statusCode, data: null });
        }
      });
    });

    req.on('error', (e) => {
      console.error(`[Deezer API] Error en ${method} ${path}:`, e.message);
      reject(e);
    });
    
    req.on('timeout', () => { 
      req.destroy(); 
      reject(new Error('Timeout al conectar con Deezer')); 
    });

    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

async function searchDeezer(query) {
  try {
    const grupos = await Promise.all(['track', 'album'].map(async type => {
      const res = await deezerRequest('POST', '/search', { type, query });
      if (res.statusCode !== 200 || !Array.isArray(res.data)) {
        throw new Error('Respuesta de búsqueda de Deezer no válida (HTTP ' + res.statusCode + ')');
      }
      return res.data.map(item => ({ ...item, type, title: item.title || item.album }));
    }));
    return grupos.flat();
  } catch (e) {
    console.error('[Deezer API] Fallo en búsqueda:', e.message);
    throw e;
  }
}

async function downloadItem(itemId, type) {
  try {
    // Convertimos itemId a número entero para que Python no lo rechace
    const musicIdInt = parseInt(itemId, 10);
    
    const res = await deezerRequest('POST', '/download', { 
      type: type, 
      music_id: musicIdInt, // Ahora es un número real, no un string
      add_to_playlist: false, 
      create_zip: false 
    });
    
    if (res.statusCode === 200 && res.data && res.data.task_id) {
      return { success: true, task_id: String(res.data.task_id), message: 'Descarga encolada' };
    }
    throw new Error('Respuesta no válida del servidor de descarga (HTTP ' + res.statusCode + ')');
  } catch (e) {
    console.error('[Deezer API] Fallo en descarga:', e.message);
    return { error: 'No se pudo iniciar la descarga: ' + e.message };
  }
}

async function getDownloadQueue() {
  const res = await deezerRequest('GET', '/queue');
  if (res.statusCode !== 200 || !Array.isArray(res.data)) throw new Error('No se pudo leer la cola de Deezer');
  return res.data.map(task => {
    const state = String(task.state || '').toLowerCase();
    const status = /mission accomplished|done/.test(state) ? 'completed'
      : /error|exception|failed/.test(state) ? 'error'
      : /working|downloading/.test(state) ? 'downloading' : 'queued';
    const progress = Array.isArray(task.progress) && task.progress[1] > 0
      ? Math.round(task.progress[0] / task.progress[1] * 100) : 0;
    return { id:String(task.id), status, progress, result:task.result || null,
      reason:String(task.exception || '').replace(/&#39;/g, "'").slice(0,180) };
  });
}

async function getDownloadStatus(taskId) {
  try { return (await getDownloadQueue()).find(t => t.id === String(taskId)) || { id:String(taskId), status:'not_found' } }
  catch (e) { return { id:String(taskId), status:'error' } }
}

async function isServiceAvailable() {
  try {
    const statusCode = await new Promise((resolve) => {
      const req = httpNative.request({
        hostname: DEEZER_HOST,
        port: DEEZER_PORT,
        path: '/',
        method: 'GET',
        timeout: TIMEOUT_MS
      }, (res) => {
        resolve(res.statusCode);
      });
      
      req.on('error', () => resolve(500));
      req.on('timeout', () => {
        req.destroy();
        resolve(500);
      });
      
      req.end();
    });
    
    return statusCode === 200;
  } catch (e) {
    return false;
  }
}

module.exports = {
  searchDeezer,
  downloadItem,
  getDownloadStatus,
  getDownloadQueue,
  isServiceAvailable
};