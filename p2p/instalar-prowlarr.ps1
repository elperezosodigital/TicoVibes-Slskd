& {
# Instala Prowlarr 3.1.0 (version oficial de prowlarr.com / GitHub Prowlarr) como servicio de Windows, en C:\ProgramData\Prowlarr.
# Prowlarr solo BUSCA torrents en los indexadores que usted agregue; lo que usted escoge en TicoVibes Listas se baja con qBittorrent.
# No se conecta con Lidarr ni con nada automatico: cada descarga la escoge usted.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Write-Host "Abra la Terminal como Administrador y vuelva a correrlo." -ForegroundColor Red; return }

$ver   = '3.1.0.5799'
$url   = "https://github.com/Prowlarr/Prowlarr/releases/download/v$ver/Prowlarr.master.$ver.windows-core-x64-installer.exe"
$sha   = 'EF8D857459B60ADECE9E2A5D67FDA319BD0A499C01E56D159EB6DECB6BF641B0'
$port  = 9696
$datos = 'C:\ProgramData\Prowlarr'
$movil = 'C:\TicoVibes\recursos\soulseek-movil'

$o = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | ? { (Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue).ProcessName -notmatch '^Prowlarr' }
if ($o) { Write-Host "El puerto $port ya lo usa otro programa ($((Get-Process -Id $o[0].OwningProcess).ProcessName)). No se hizo nada; mande una captura." -ForegroundColor Red; return }

Write-Host "Se va a:" -ForegroundColor Yellow
Write-Host "  - descargar Prowlarr $ver oficial y revisar que el archivo sea el original (huella SHA256)"
Write-Host "  - instalarlo en $datos como servicio de Windows (arranca solo al encender, sin ventana)"
Write-Host "  - permitir su pagina web (puerto $port) solo desde la red de la casa y Tailscale"
Write-Host "  - guardar su clave de API, cifrada, para TicoVibes Listas (la lee de Prowlarr; no sale en pantalla)"
if ((Read-Host "Seguir? (S/N)") -notmatch '^[sS]') { Write-Host "No se hizo nada." -ForegroundColor Yellow; return }

# 1) Descargar, revisar e instalar
Write-Host "`nDescargando Prowlarr $ver..." -ForegroundColor Cyan
$setup = "$env:TEMP\Prowlarr-$ver-installer.exe"
Invoke-WebRequest $url -OutFile $setup -UseBasicParsing
if ((Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash -ne $sha) { Remove-Item -LiteralPath $setup; Write-Host "El archivo descargado no es el original (huella distinta). No se instalo nada." -ForegroundColor Red; return }
Write-Host "  Archivo original verificado." -ForegroundColor Green
Write-Host "Instalando..." -ForegroundColor Cyan
Start-Process -FilePath $setup -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/TASKS=windowsService' -Wait
Remove-Item -LiteralPath $setup
$svc = Get-Service -Name 'Prowlarr' -ErrorAction SilentlyContinue
if (-not $svc) { Write-Host "No quedo el servicio 'Prowlarr'. Mande una captura." -ForegroundColor Red; return }
Set-Service -Name 'Prowlarr' -StartupType Automatic
if ($svc.Status -ne 'Running') { Start-Service -Name 'Prowlarr' }

# 2) Firewall
foreach ($n in "Prowlarr web $port", "Prowlarr web $port (Tailscale)") { Get-NetFirewallRule -DisplayName $n -ErrorAction SilentlyContinue | Remove-NetFirewallRule }
New-NetFirewallRule -DisplayName "Prowlarr web $port" -Direction Inbound -Protocol TCP -LocalPort $port -Action Allow -Profile Private | Out-Null
New-NetFirewallRule -DisplayName "Prowlarr web $port (Tailscale)" -Direction Inbound -Protocol TCP -LocalPort $port -RemoteAddress '100.64.0.0/10' -Action Allow -Profile Any | Out-Null

# 3) Esperar a que conteste y leer su clave de API (Prowlarr la crea sola la primera vez)
$ok = $false
foreach ($i in 1..30) { Start-Sleep 2; try { Invoke-WebRequest "http://127.0.0.1:$port/ping" -UseBasicParsing -TimeoutSec 5 | Out-Null; $ok = $true; break } catch {} }
if (-not $ok) { Write-Host "Prowlarr no respondio en el puerto $port. Mande una captura y el final de $datos\logs\prowlarr.txt" -ForegroundColor Red; return }
$key = $null
foreach ($i in 1..10) { if (Test-Path -LiteralPath "$datos\config.xml") { $key = ([xml][IO.File]::ReadAllText("$datos\config.xml")).Config.ApiKey; if ($key) { break } }; Start-Sleep 2 }
if (-not $key) { Write-Host "No encontre la clave de API en $datos\config.xml. Mande una captura." -ForegroundColor Red; return }
try { Invoke-RestMethod "http://127.0.0.1:$port/api/v1/indexer" -Headers @{ 'X-Api-Key' = $key } -TimeoutSec 10 | Out-Null }
catch { Write-Host "Prowlarr no acepto su clave de API ($($_.Exception.Message)). Mande una captura." -ForegroundColor Red; return }
if (Test-Path -LiteralPath $movil) {
  New-Object Management.Automation.PSCredential('apikey', (ConvertTo-SecureString $key -AsPlainText -Force)) | Export-Clixml -LiteralPath "$movil\prowlarr-cred.xml"
  Write-Host "  Clave de API probada y guardada cifrada en $movil\prowlarr-cred.xml" -ForegroundColor Green }
$key = $null

$ip = $null; $ts = "$env:ProgramFiles\Tailscale\tailscale.exe"; if (Test-Path -LiteralPath $ts) { $ip = (& $ts ip -4 2>$null | select -First 1) }
Write-Host "`nLISTO - Prowlarr esta corriendo: http://$(if ($ip) { $ip } else { 'localhost' }):$port" -ForegroundColor Green
Write-Host "Faltan pasos suyos en esa pagina:" -ForegroundColor Yellow
Write-Host "  1. La primera vez pide crear un usuario y clave: escojalos usted."
Write-Host "  2. Indexers > Add Indexer: agregue los indexadores de torrents que usted escoja."
Write-Host "  3. No hace falta conectar Apps ni Download Clients: TicoVibes manda lo que usted escoja a qBittorrent."
Write-Host "Despues corra movil-reiniciar.ps1 para que TicoVibes Listas lo use. Use solo musica que tenga derecho a bajar." -ForegroundColor Yellow
}
