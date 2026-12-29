// deezer-api.js - Wrapper nativo para kmille/deezer-downloader
'use strict';
const httpNative = require('http');

const DEEZER_HOST = '127.0.0.1';
const DEEZER_PORT = 5000;
const AGENTE=new httpNative.Agent({keepAlive:true,maxSockets:4,maxFreeSockets:2});
const TIMEOUT_MS = 5000; // Aumentado a 5s para dar tiempo a la respuesta

function deezerRequest(method, path, body) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: DEEZER_HOST,
      port: DEEZER_PORT,
      path: path,
      method: method,
      timeout: TIMEOUT_MS, agent:AGENTE,
      headers: { 'Content-Type': 'application/json' }
    };

    const req = httpNative.request(options, (res) => {
      const chunks=[];let n=0;
      res.on('data',chunk=>{n+=chunk.length;if(n>8*1048576){res.destroy(new Error('respuesta demasiado grande'));return}chunks.push(chunk)});
      res.on('error',reject);res.on('aborted',()=>reject(new Error('respuesta cortada')));
      res.on('end', () => {
        try {
          resolve({ statusCode: res.statusCode, data: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
        } catch {
          resolve({ statusCode: res.statusCode, data: null });
        }
      });
    });

    const plazo=setTimeout(()=>req.destroy(new Error('Timeout al conectar con Deezer')),TIMEOUT_MS);req.once('close',()=>clearTimeout(plazo));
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
    if(typeof query!=='string'||!query.trim()||query.length>200)throw new Error('Consulta no válida');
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
    const musicIdInt=Number(itemId);if(!/^[1-9]\d{0,14}$/.test(String(itemId))||!Number.isSafeInteger(musicIdInt)||!['track','album'].includes(type))throw new Error('Identificador o tipo no válido');
    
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

let salud=null,saludT=0,saludEnCurso=null;
function isServiceAvailable(){
  if(salud!==null&&Date.now()-saludT<10000)return Promise.resolve(salud);
  if(saludEnCurso)return saludEnCurso;
  saludEnCurso=new Promise(resolve=>{
    const req=httpNative.request({hostname:DEEZER_HOST,port:DEEZER_PORT,path:'/',method:'GET',agent:AGENTE,timeout:TIMEOUT_MS},res=>{res.resume();resolve(res.statusCode===200)});
    const plazo=setTimeout(()=>req.destroy(new Error('timeout')),TIMEOUT_MS);
    req.once('close',()=>clearTimeout(plazo));req.on('error',()=>resolve(false));req.on('timeout',()=>req.destroy(new Error('timeout')));req.end()
  }).then(ok=>{salud=ok;saludT=Date.now();return ok}).finally(()=>{saludEnCurso=null});
  return saludEnCurso
}

module.exports = {
  searchDeezer,
  downloadItem,
  getDownloadStatus,
  getDownloadQueue,
  isServiceAvailable
};