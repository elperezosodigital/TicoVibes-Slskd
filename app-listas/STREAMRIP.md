# Streamrip en TicoVibes Listas

La fuente usa las pantallas existentes Buscar, Listas y Descargas. Está apagada por defecto, también durante la prueba del actualizador. Se limita a pistas propias o cuya descarga esté autorizada expresamente por el titular y por la fuente; no busca en catálogos externos ni acepta enlaces enviados desde el celular.

## Configuración del servidor

El administrador debe tener instalados Streamrip y una configuración legítima de la fuente. En la carpeta de la aplicación (TV_ROOT) crear `streamrip-local.json` con los campos siguientes:

```json
{
  "enabled": true,
  "executable": "C:/Ruta/streamrip/rip.exe",
  "configPath": "C:/Ruta/streamrip/config.toml",
  "catalog": "C:/Ruta/streamrip/catalogo-autorizado.json",
  "output": "D:/Descargas/Streamrip",
  "temp": "D:/Streamrip-temporal"
}
```

Las rutas son ilustrativas: sustituir por las reales. La carpeta temporal y la de salida deben ser independientes, estar en el mismo volumen y la temporal debe quedar fuera de las demás carpetas que ya escanea Ordenar. No guardar esos archivos locales ni credenciales en Git. Restringir su escritura al administrador.

El catálogo es un arreglo JSON (inicialmente `[]`). Cada entrada requiere `tipo: "pista"`, `formato: "flac"`, `artista`, `titulo`, `url` HTTPS exacta de una pista que se pueda descargar legítimamente, `autorizado: true` y `permiso` con evidencia del derecho. Opcionales: `album`, `bits`, `hz`, `segundos`. No incluir listas, álbumes ni material cuya licencia no permita descargar. Sólo se admiten resultados presentes en el catálogo tanto al pedir el trabajo como al iniciarlo.

El servidor trabaja con una sola descarga activa. No convierte archivos con pérdida en FLAC. Si no llega exactamente un archivo FLAC con cabecera válida, marca fallo. El porcentaje real no se conoce; se muestra el estado y se confirma el 100% al publicar el archivo. Ordenar recibe la carpeta final mediante el mecanismo existente. El historial de Streamrip se mantiene en memoria en esta primera versión; tras reiniciar, los archivos finalizados siguen en disco.

## Prueba sin red

`node --test pruebas/streamrip.js` (desde app-listas). Simula el proceso; no descarga música ni prueba credenciales.

## Deezer

En Buscar aparece un catálogo de metadatos de Deezer (título, artista, álbum, duración y enlace oficial a la pista), separado de los resultados de archivos descargables. No consulta audio, previews ni credenciales. No se incorpora a Bajar varias ni a las descargas de Streamrip. Se puede desactivar con `TV_DEEZER_CATALOGO=0`.
