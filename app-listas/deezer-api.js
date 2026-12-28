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

async function getDownloadStatus(taskId) {
  try {
    // RUTA CORREGIDA: /queue (devuelve todas las tareas, buscamos la nuestra)
    const res = await deezerRequest('GET', '/queue');
    if (res.statusCode === 200 && Array.isArray(res.data)) {
      // Buscamos la tarea por su ID (en Python id(task) se convierte en string)
      const task = res.data.find(t => String(t.id) === String(taskId));
      
      if (task) {
        const state = (task.state || '').toLowerCase();
        let status = 'queued';
        
        if (state.includes('mission accomplished') || state.includes('done')) {
          status = 'completed';
        } else if (state.includes('error') || state.includes('exception') || state.includes('failed')) {
          status = 'error';
        } else if (state.includes('working') || state.includes('downloading')) {
          status = 'downloading';
        }

        // El progreso viene como [actual, máximo]
        let progress = 0;
        if (Array.isArray(task.progress) && task.progress[1] > 0) {
          progress = Math.round((task.progress[0] / task.progress[1]) * 100);
        }

        return { 
          id: taskId, 
          status: status, 
          progress: progress,
          result: task.result || null
        };
      }
    }
    return { id: taskId, status: 'not_found' };
  } catch (e) {
    console.error('[Deezer API] Fallo al verificar estado:', e.message);
    return { id: taskId, status: 'error' };
  }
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
  isServiceAvailable
};