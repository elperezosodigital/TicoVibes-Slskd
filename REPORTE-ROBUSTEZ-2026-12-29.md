# TicoVibes — rendimiento, seguridad y tolerancia a fallos

Fecha: 29 de diciembre de 2026. Base: de98c7613cf722fece0d8cde9fc611ca4d625ff8 (incluye PR #117).

## Resultados
| Medición local y sintética | Antes | Después |
| --- | ---: | ---: |
| Preparar panel Deezer, 3.000 canciones (una muestra) | 689,6 ms | 5,37 ms |
| Consultas de clave de ese panel | 9.006.000 | 3.000 |
| Compresiones para 100 solicitudes idénticas simultáneas | 100 | 1 |
| Tiempo de esa ráfaga (una muestra) | 161,6 ms | 5,3 ms |
| Mismo subconjunto de pruebas HTTP | 13/34 | 34/34 |

El panel fue aproximadamente 128 veces más rápido en esa muestra; el tiempo varía entre ejecuciones. No equivale a una aceleración global del producto. Se mide el código JS con DOM simulado y el servidor con peticiones simuladas, sin latencia de red real. El resultado de la segunda ronda fue 51/51; 21 de los 34 casos comparados no pasaban antes. No son 21 vulnerabilidades independientes.

## Cambios
- Celular: índice de canciones y conjuntos, cachés acotadas, deduplicación de peticiones, carga de biblioteca y redes en paralelo, actualización agrupada, menos trabajo en pestaña oculta y paginación progresiva. Selección global preservada.
- Backend Node: lecturas y compresiones compartidas, ETag, negociación de compresión correcta, límites de memoria y cuerpo, plazos de espera, respuesta de biblioteca anterior mientras se refresca, no repetir mutaciones con resultado ambiguo.
- Colas: escrituras atómicas serializadas y asíncronas, aceptar después de persistir, recuperación de trabajos, límites de activos/historial, protección ante doble inicio. No expirar lotes activos. La búsqueda no autoriza descargas.
- Integraciones: reutilizar conexiones, limitar respuestas, deduplicar descargas/portadas, evitar consultas repetidas y limitar cachés.
- Seguridad: red privada, Host y Origin exactos, rechazo de DNS rebinding, origen cross-site y puertos distintos; encabezados defensivos, validación de objetos/UUID/rutas, límites, verificación de enlaces simbólicos, listas de dominios de portadas y restricciones del actualizador.
- Repositorio: exclusión de archivos locales sensibles y temporales, pruebas reproducibles y automatización.

## Pruebas
```sh
node app-listas/pruebas/robustez.js
node app-listas/pruebas/busquedas-segundo-plano.js
```
51 escenarios reproducibles: orígenes inválidos, Host falso, IP pública, inputs malformados, objetos no válidos, archivos y rutas, compresión, concurrencia, errores externos, cola saturada, duplicados, persistencia, recuperación, cache y panel de 3.000 canciones. La prueba previa del cierre de cliente, reinicio, saturación y reapertura también pasa. Se comprobó sintaxis del respaldo PowerShell y sus funciones de seguridad con IPv6, host público, LAN y Origin ajeno.

## Limitaciones y despliegue
No se accedió a servicios de producción ni se efectuaron descargas reales. El sandbox no permitió abrir sockets; no se ejecutaron las suites de red o navegador real. Falta medir la latencia de extremo a extremo en Windows, Tailscale y el teléfono, y validar el despliegue. Los 51 casos no son una auditoría exhaustiva de todo el repositorio. Las operaciones que solo pertenecen a la interfaz, como mostrar resultados o reproducir en el teléfono, no son trabajos de servidor; los trabajos de búsqueda y descarga aceptados por las colas sí continúan.
 
Antes de instalar: revisar el PR, respaldar la configuración y datos de colas, comprobar el acceso LAN/Tailscale. Para alias de DNS personalizados definir TV_HOSTS_PERMITIDOS con los nombres exactos. El servicio sigue confiando en la red privada, no es para publicar en Internet. Si se utiliza el respaldo PowerShell, actualizar servidor-ps.ps1 también. Mantener la confirmación explícita de descargas. Después de actualizar, probar iniciar un trabajo, cerrar el móvil, comprobar progreso desde otro cliente y reabrir.
