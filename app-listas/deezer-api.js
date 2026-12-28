// deezer-api.js - Wrapper nativo para deezer-downloader (sin dependencias externas)
'use strict';
const httpNative = require('http');

const DEEZER_HOST = '127.0.0.1';
const DEEZER_PORT = 5000;
const TIMEOUT_MS = 3000;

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
    const res = await deezerRequest('POST', '/api/download', { id: itemId, type: type });
    return res.data || {};
  } catch (e) {
    console.error('[Deezer API] Fallo en descarga:', e.message);
    return { error: 'No se pudo iniciar la descarga' };
  }
}

async function getDownloadStatus(downloadId) {
  try {
    const res = await deezerRequest('GET', `/api/status/${downloadId}`);
    if (res.statusCode === 200) {
      return { 
        id: downloadId, 
        status: res.data.status || 'unknown', 
        progress: res.data.progress || 0 
      };
    }
    return { id: downloadId, status: 'unknown' };
  } catch (e) {
    console.error('[Deezer API] Fallo al verificar estado:', e.message);
    return { id: downloadId, status: 'error' };
  }
}

async function isServiceAvailable() {
  try {
    const statusCode = await new Promise((resolve, reject) => {
      const req = httpNative.request({
        hostname: DEEZER_HOST,
        port: DEEZER_PORT,
        path: '/',
        method: 'GET',
        timeout: TIMEOUT_MS
      }, (res) => {
        resolve(res.statusCode);
      });
      
      req.on('error', (e) => {
        console.error('[Deezer API] No se puede conectar al servicio:', e.message);
        reject(e);
      });
      
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Timeout'));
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
  isServiceAvailable
};