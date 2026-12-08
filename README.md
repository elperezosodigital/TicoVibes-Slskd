# TicoVibes slskd

Scripts del server TicoVibes (Windows 11, PowerShell 5.1).

| Carpeta | Qué hay |
|---|---|
| `app-listas/` | **TicoVibes Listas**, la página para el celular (puerto 8765). En el server va en `C:\TicoVibes\recursos\soulseek-movil` |
| `slskd/` | Instalación y arranque de slskd (puerto 5030 web, 50300 Soulseek) |
| `biblioteca-musica/` | Scripts para ordenar, revisar y etiquetar la música |

Reglas:
- Aquí **no** van claves: ni `slskd-cred.xml` ni `slskd.yml` (están en `.gitignore`).
- La app solo busca; cada descarga la escoge una persona a mano. No se agrega nada que descargue listas solas.
- Los `.ps1` se guardan en UTF-8 con BOM y fin de línea CRLF (PowerShell 5.1 los necesita así).

## TicoVibes Listas: cómo está armado el servidor

- La tarea **"TicoVibes Listas"** arranca `servidor.ps1`. Ese archivo lee la clave guardada de slskd y arranca **`servidor.js` con Node**. Si Node se cierra, lo vuelve a abrir.
- Si en el server no hay Node, `servidor.ps1` usa el respaldo en PowerShell, **`servidor-ps.ps1`**.
- Las búsquedas van a una **fila** en el servidor: hasta 400 esperando, 3 arrancando a la vez y como mucho 30 por minuto, para que Soulseek no las frene. Si una canción ya se buscó en las últimas 6 horas, se reusan los resultados.
- `vigilante.ps1` revisa cada 5 minutos que la página conteste con su contenido. Si no contesta dos veces seguidas, la reinicia.
