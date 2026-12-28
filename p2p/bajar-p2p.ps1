& {
# Baja de GitHub (repo TicoVibes-Slskd) los scripts de AirDC++, qBittorrent y aMule, y la version de TicoVibes Listas que los usa.
# Antes de reemplazar archivos de la pagina guarda una copia en soulseek-movil\respaldo-<fecha>. No borra nada.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
# Si el bloque que se pega trae TV_RAMA (un commit exacto), se usa ese; asi no importa la cache de GitHub.
$rama  = if ($env:TV_RAMA) { $env:TV_RAMA } else { 'main' }
$raw   = "https://raw.githubusercontent.com/elperezosodigital/TicoVibes-Slskd/$rama"
$p2p   = 'C:\TicoVibes\recursos\p2p'
$movil = 'C:\TicoVibes\recursos\soulseek-movil'
$scripts = 'instalar-qbittorrent.ps1', 'instalar-amule.ps1', 'instalar-airdcpp.ps1', 'instalar-prowlarr.ps1', 'arreglar-amule.ps1', 'poner-indexadores.ps1', 'instalar-flaresolverr.ps1'
$pagina  = 'p2p.js', 'flacdownloader.js', 'streamrip.js', 'deezer.js', 'ordenar.js', 'escuchar.js', 'verificar.js', 'portadas.js', 'estadisticas.js', 'identificar.js', 'explorar.js', 'buscartodas.js', 'cine.js', 'fallas.js', 'actualizar.js', 'servidor.js', 'servidor.ps1', 'www/index.html'

Write-Host "Se va a:" -ForegroundColor Yellow
Write-Host "  - bajar a $p2p los scripts: $($scripts -join ', ')"
Write-Host "  - actualizar en ${movil}: $($pagina -join ', ') (con copia de lo actual en respaldo-<fecha>)"
Write-Host "  - reiniciar la pagina TicoVibes Listas"
if ((Read-Host "Seguir? (S/N)") -notmatch '^[sS]') { Write-Host "No se hizo nada." -ForegroundColor Yellow; return }

[IO.Directory]::CreateDirectory($p2p) | Out-Null
$tmp = Join-Path $env:TEMP "tv-p2p-$(Get-Date -f yyyyMMddHHmmss)"; [IO.Directory]::CreateDirectory("$tmp\www") | Out-Null
# 1) Bajar todo primero; si algo falla, no se cambia nada
foreach ($s in $scripts) { Invoke-WebRequest "$raw/p2p/$s" -OutFile "$tmp\$s" -UseBasicParsing }
foreach ($f in $pagina) { Invoke-WebRequest "$raw/app-listas/$f" -OutFile (Join-Path $tmp ($f -replace '/', '\')) -UseBasicParsing }
foreach ($f in $pagina) { if ((Get-Item (Join-Path $tmp ($f -replace '/', '\'))).Length -lt 500) { Write-Host "El archivo $f vino vacio. No se cambio nada." -ForegroundColor Red; return } }
# 2) Scripts de instalacion
foreach ($s in $scripts) { Copy-Item "$tmp\$s" "$p2p\$s" -Force }
# 3) Pagina, con respaldo
if (Test-Path -LiteralPath $movil) {
  $resp = "$movil\respaldo-$(Get-Date -f yyyyMMdd-HHmmss)"; [IO.Directory]::CreateDirectory("$resp\www") | Out-Null
  foreach ($f in $pagina) { $d = Join-Path $movil ($f -replace '/', '\'); if (Test-Path -LiteralPath $d) { Copy-Item -LiteralPath $d (Join-Path $resp ($f -replace '/', '\')) } }
  foreach ($f in $pagina) { Copy-Item (Join-Path $tmp ($f -replace '/', '\')) (Join-Path $movil ($f -replace '/', '\')) -Force }
  Write-Host "Pagina actualizada (copia de la anterior en $resp)." -ForegroundColor Green
  if ($rama -match '^[0-9a-f]{40}$') { [IO.Directory]::CreateDirectory("$movil\actualizar") | Out-Null; Set-Content -LiteralPath "$movil\actualizar\version.json" -Value ('{"sha":"' + $rama + '","como":"bloque"}') -Encoding ASCII }
  if (Test-Path -LiteralPath "$movil\movil-reiniciar.ps1") { & powershell -NoProfile -ExecutionPolicy Bypass -File "$movil\movil-reiniciar.ps1" }
} else { Write-Host "No encontre $movil; solo se bajaron los scripts." -ForegroundColor Yellow }
Remove-Item -LiteralPath $tmp -Recurse -Force

Write-Host "`nLISTO. Ahora corra, uno por uno y en este orden, cada instalador:" -ForegroundColor Green
foreach ($s in $scripts) { Write-Host "  powershell -NoProfile -ExecutionPolicy Bypass -File `"$p2p\$s`"" }
}
