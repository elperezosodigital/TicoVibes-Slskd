& {
# Actualiza TicoVibes Listas (la pagina del celular) desde GitHub, sin tocar AirDC++, qBittorrent ni aMule.
# Baja servidor.js, p2p.js, ordenar.js, estadisticas.js, servidor.ps1 y www/index.html; guarda copia de lo actual en soulseek-movil\respaldo-<fecha>; reinicia la pagina.
# No borra nada. Si algo no baja bien, no cambia nada.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$rama  = if ($env:TV_RAMA) { $env:TV_RAMA } else { 'main' }
$raw   = "https://raw.githubusercontent.com/elperezosodigital/TicoVibes-Slskd/$rama/app-listas"
$movil = 'C:\TicoVibes\recursos\soulseek-movil'
$pagina = 'servidor.js', 'p2p.js', 'flacdownloader.js', 'streamrip.js', 'deezer.js', 'ordenar.js', 'escuchar.js', 'verificar.js', 'portadas.js', 'estadisticas.js', 'identificar.js', 'explorar.js', 'buscartodas.js', 'cine.js', 'fallas.js', 'actualizar.js', 'servidor.ps1', 'movil-reiniciar.ps1', 'vigilante.ps1', 'www/index.html'
if (-not (Test-Path -LiteralPath $movil)) { Write-Host "No encontre $movil. No se hizo nada." -ForegroundColor Red; return }
Write-Host "Se va a actualizar en ${movil}: $($pagina -join ', ')" -ForegroundColor Yellow
Write-Host "Version: $rama. Antes se guarda copia de lo actual en respaldo-<fecha>. Despues se reinicia la pagina." -ForegroundColor Yellow
if ((Read-Host "Seguir? (S/N)") -notmatch '^[sS]') { Write-Host "No se hizo nada." -ForegroundColor Yellow; return }
$tmp = Join-Path $env:TEMP "tv-pagina-$(Get-Date -f yyyyMMddHHmmss)"; [IO.Directory]::CreateDirectory("$tmp\www") | Out-Null
foreach ($f in $pagina) { Invoke-WebRequest "$raw/$f" -OutFile (Join-Path $tmp ($f -replace '/', '\')) -UseBasicParsing }
foreach ($f in $pagina) { if ((Get-Item (Join-Path $tmp ($f -replace '/', '\'))).Length -lt 500) { Write-Host "El archivo $f vino vacio. No se cambio nada." -ForegroundColor Red; return } }
$resp = "$movil\respaldo-$(Get-Date -f yyyyMMdd-HHmmss)"; [IO.Directory]::CreateDirectory("$resp\www") | Out-Null
foreach ($f in $pagina) { $d = Join-Path $movil ($f -replace '/', '\'); if (Test-Path -LiteralPath $d) { Copy-Item -LiteralPath $d (Join-Path $resp ($f -replace '/', '\')) } }
foreach ($f in $pagina) { Copy-Item (Join-Path $tmp ($f -replace '/', '\')) (Join-Path $movil ($f -replace '/', '\')) -Force }
Remove-Item -LiteralPath $tmp -Recurse -Force
Write-Host "Pagina actualizada (copia de la anterior en $resp)." -ForegroundColor Green
if ($rama -match '^[0-9a-f]{40}$') { [IO.Directory]::CreateDirectory("$movil\actualizar") | Out-Null; Set-Content -LiteralPath "$movil\actualizar\version.json" -Value ('{"sha":"' + $rama + '","como":"bloque"}') -Encoding ASCII }
& powershell -NoProfile -ExecutionPolicy Bypass -File "$movil\movil-reiniciar.ps1"
}
