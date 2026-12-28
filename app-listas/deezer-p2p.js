// deezer-p2p.js - Integración de Deezer en el sistema P2P de TicoVibes
const express = require('express');
const deezerApi = require('./deezer-api');

function setupDeezerRoutes(app, io) {
    const router = express.Router();
    let searchQueue = [];
    let activeSearches = 0;
    const MAX_DEEZER_SEARCHES = 1;
    
    router.post('/buscar', async (req, res) => {
        try {
            const { query, requestId } = req.body;
            if (!query || query.trim() === '') {
                return res.status(400).json({ error: 'Query requerido' });
            }
            
            console.log(`[Deezer P2P] Nueva búsqueda: "${query}" (ID: ${requestId})`);
            
            const available = await deezerApi.isServiceAvailable();
            if (!available) {
                return res.status(503).json({
                    error: 'Servicio deezer-downloader no disponible',
                    hint: 'Asegúrate de que deezer-downloader esté corriendo en puerto 5000'
                });
            }
            
            searchQueue.push({
                query: query.trim(),
                requestId: requestId,
                timestamp: Date.now(),
                status: 'pending'
            });
            
            processDeezerSearchQueue();
            
            res.json({
                success: true,
                message: 'Búsqueda agregada a la cola',
                queuePosition: searchQueue.length,
                requestId: requestId
            });
        } catch (error) {
            console.error('[Deezer P2P] Error en búsqueda:', error);
            res.status(500).json({ error: 'Error interno al procesar búsqueda', details: error.message });
        }
    });
    
    async function processDeezerSearchQueue() {
        if (searchQueue.length === 0 || activeSearches >= MAX_DEEZER_SEARCHES) return;
        
        const search = searchQueue.shift();
        activeSearches++;
        search.status = 'processing';
        
        try {
            console.log(`[Deezer P2P] Procesando búsqueda: "${search.query}"`);
            const results = await deezerApi.searchDeezer(search.query);
            
            search.status = 'completed';
            search.results = results;
            search.completedAt = Date.now();
            
            console.log(`[Deezer P2P] Búsqueda completada: ${results.length} resultados`);
            
            if (io) {
                io.emit('deezer:search:complete', {
                    requestId: search.requestId,
                    query: search.query,
                    results: results,
                    count: results.length,
                    source: 'Deezer'
                });
            }
        } catch (error) {
            console.error(`[Deezer P2P] Error en búsqueda "${search.query}":`, error);
            search.status = 'failed';
            search.error = error.message;
            
            if (io) {
                io.emit('deezer:search:error', {
                    requestId: search.requestId,
                    query: search.query,
                    error: error.message
                });
            }
        } finally {
            activeSearches--;
            setTimeout(() => { processDeezerSearchQueue(); }, 6000);
        }
    }
    
    router.get('/estado', (req, res) => {
        res.json({
            queueLength: searchQueue.length,
            activeSearches: activeSearches,
            maxConcurrent: MAX_DEEZER_SEARCHES
        });
    });
    
    router.post('/descargar', async (req, res) => {
        try {
            const { itemId, type, requestId } = req.body;
            if (!itemId) {
                return res.status(400).json({ error: 'itemId requerido' });
            }
            
            console.log(`[Deezer P2P] Solicitud de descarga: ${type || 'track'} ${itemId}`);
            
            const available = await deezerApi.isServiceAvailable();
            if (!available) {
                return res.status(503).json({ error: 'Servicio deezer-downloader no disponible' });
            }
            
            const result = await deezerApi.downloadItem(itemId, type || 'track');
            
            console.log(`[Deezer P2P] Descarga iniciada: ${itemId}`);
            
            if (io) {
                io.emit('deezer:download:started', {
                    requestId: requestId,
                    itemId: itemId,
                    type: type || 'track',
                    status: result.status
                });
            }
            
            res.json({ success: true, downloadId: itemId, status: result.status, message: result.message });
        } catch (error) {
            console.error('[Deezer P2P] Error en descarga:', error);
            res.status(500).json({ error: 'Error al iniciar descarga', details: error.message });
        }
    });
    
    router.get('/estado-descarga/:downloadId', async (req, res) => {
        try {
            const { downloadId } = req.params;
            const status = await deezerApi.getDownloadStatus(downloadId);
            res.json(status);
        } catch (error) {
            console.error('[Deezer P2P] Error verificando estado:', error);
            res.status(500).json({ error: 'Error al verificar estado', details: error.message });
        }
    });
    
    router.get('/info/:trackId', async (req, res) => {
        try {
            const { trackId } = req.params;
            const info = await deezerApi.getTrackInfo(trackId);
            if (!info) {
                return res.status(404).json({ error: 'Track no encontrado' });
            }
            res.json(info);
        } catch (error) {
            console.error('[Deezer P2P] Error obteniendo info:', error);
            res.status(500).json({ error: 'Error al obtener información', details: error.message });
        }
    });
    
    router.get('/servicio', async (req, res) => {
        try {
            const available = await deezerApi.isServiceAvailable();
            res.json({ available: available, host: '127.0.0.1', port: 5000, lastCheck: new Date().toISOString() });
        } catch (error) {
            res.json({ available: false, error: error.message });
        }
    });
    
    app.use('/api/p2p/deezer', router);
    console.log('[Deezer P2P] Rutas registradas en /api/p2p/deezer');
    
    return {
        getQueueLength: () => searchQueue.length,
        getActiveSearches: () => activeSearches
    };
}

module.exports = { setupDeezerRoutes };
