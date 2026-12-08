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
