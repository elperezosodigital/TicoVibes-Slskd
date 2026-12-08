& {
# Instala FlareSolverr (version oficial de github.com/FlareSolverr/FlareSolverr) en C:\FlareSolverr.
# Sirve para que Prowlarr pueda buscar en indexadores protegidos por Cloudflare. Escucha solo en esta compu (127.0.0.1:8191).
# Despues lo agrega en Prowlarr como proxy con la etiqueta "flaresolverr" y agrega con esa etiqueta los indexadores que antes no pasaban.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Write-Host "Abra la Terminal como Administrador y vuelva a correrlo." -ForegroundColor Red; return }

$ver   = '3.5.2'
$url   = "https://github.com/FlareSolverr/FlareSolverr/releases/download/v$ver/flaresolverr_windows_x64.zip"
$sha   = '309ABD7C821546325AE6C509B40D969C5E39034BE2314D21B3F5E0517FEDA7A7'
$dir   = 'C:\FlareSolverr'
$port  = 8191
$tarea = 'FlareSolverr'
$pw    = 'http://127.0.0.1:9696'
$conf  = 'C:\ProgramData\Prowlarr\config.xml'

if (-not (Test-Path -LiteralPath $conf)) { Write-Host "No encontre $conf. Prowlarr no parece instalado." -ForegroundColor Red; return }
# Si FlareSolverr ya esta corriendo, no se reinstala: solo se hace la parte de Prowlarr
$yaCorre = $false; try { $r = Invoke-RestMethod "http://127.0.0.1:$port/" -TimeoutSec 5; if ("$($r.msg)" -match 'ready') { $yaCorre = $true } } catch {}
if (-not $yaCorre) {
$o = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | ? { (Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue).ProcessName -notmatch '^flaresolverr' }
if ($o) { Write-Host "El puerto $port ya lo usa otro programa ($((Get-Process -Id $o[0].OwningProcess).ProcessName)). No se hizo nada; mande una captura." -ForegroundColor Red; return }
$libre = [math]::Round((Get-PSDrive C).Free / 1GB, 1)
if ($libre -lt 3) { Write-Host "C: tiene solo $libre GB libres; FlareSolverr necesita unos 2 GB. No se hizo nada." -ForegroundColor Red; return }
}

Write-Host "Se va a:" -ForegroundColor Yellow
if ($yaCorre) { Write-Host "  (FlareSolverr ya esta corriendo en el puerto ${port}: no se reinstala)" -ForegroundColor Green } else {
Write-Host "  - descargar FlareSolverr $ver oficial (unos 380 MB, trae su propio Chrome) y revisar su huella SHA256"
Write-Host "  - ponerlo en $dir (si ya habia uno, se mueve a $dir\anterior-<fecha>, no se borra)"
Write-Host "  - crear la tarea '$tarea' que lo arranca al encender la compu, sin ventana, solo para esta compu (127.0.0.1:$port)"
}
if ((Read-Host "Seguir? (S/N)") -notmatch '^[sS]') { Write-Host "No se hizo nada." -ForegroundColor Yellow; return }

if (-not $yaCorre) {
# 1) Descargar y revisar
Write-Host "`nDescargando FlareSolverr $ver (puede tardar unos minutos)..." -ForegroundColor Cyan
$zip = "$env:TEMP\flaresolverr-$ver.zip"
$pp = $ProgressPreference; $ProgressPreference = 'SilentlyContinue'
Invoke-WebRequest $url -OutFile $zip -UseBasicParsing
$ProgressPreference = $pp
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $sha) { Remove-Item -LiteralPath $zip; Write-Host "El archivo descargado no es el original (huella distinta). No se instalo nada." -ForegroundColor Red; return }
Write-Host "  Archivo original verificado." -ForegroundColor Green

# 2) Parar el anterior (si hay) y poner el nuevo
if (Get-ScheduledTask -TaskName $tarea -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $tarea -ErrorAction SilentlyContinue }
Get-Process -Name flaresolverr -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep 2
[IO.Directory]::CreateDirectory($dir) | Out-Null
if (Test-Path -LiteralPath "$dir\flaresolverr") { $ant = "$dir\anterior-$(Get-Date -f yyyyMMdd-HHmmss)"; Move-Item -LiteralPath "$dir\flaresolverr" $ant; Write-Host "  El anterior quedo en $ant" -ForegroundColor DarkGray }
Write-Host "Descomprimiendo..." -ForegroundColor Cyan
& tar.exe -xf $zip -C $dir
if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath "$dir\flaresolverr\flaresolverr.exe")) { Write-Host "No se pudo descomprimir. Mande una captura." -ForegroundColor Red; return }
Remove-Item -LiteralPath $zip
$cmd = @"
@echo off
set HOST=127.0.0.1
set PORT=$port
set LOG_LEVEL=info
cd /d "$dir\flaresolverr"
flaresolverr.exe >> "$dir\flaresolverr.log" 2>&1
"@
[IO.File]::WriteAllText("$dir\iniciar.cmd", ($cmd -replace "`r?`n", "`r`n"), [Text.Encoding]::ASCII)

# 3) Tarea al encender, sin ventana (S4U = corre aunque nadie haya iniciado sesion, sin guardar clave)
$yo = "$env:USERDOMAIN\$env:USERNAME"
$acc = New-ScheduledTaskAction -Execute "$env:WINDIR\System32\cmd.exe" -Argument "/c `"$dir\iniciar.cmd`"" -WorkingDirectory $dir
$trg = New-ScheduledTaskTrigger -AtStartup
$pri = New-ScheduledTaskPrincipal -UserId $yo -LogonType S4U -RunLevel Limited
$set = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
Register-ScheduledTask -TaskName $tarea -Action $acc -Trigger $trg -Principal $pri -Settings $set -Force | Out-Null
Start-ScheduledTask -TaskName $tarea
Write-Host "Esperando a que FlareSolverr arranque (hasta 2 minutos)..." -ForegroundColor Cyan
$ok = $false
foreach ($i in 1..60) { Start-Sleep 2; try { $r = Invoke-RestMethod "http://127.0.0.1:$port/" -TimeoutSec 5; if ("$($r.msg)" -match 'ready') { $ok = $true; break } } catch {} }
if (-not $ok) {
  Write-Host "FlareSolverr no respondio en el puerto $port. Mande una captura de esto:" -ForegroundColor Red
  Get-ScheduledTask -TaskName $tarea | select TaskName, State | Format-Table | Out-String | Write-Host
  if (Test-Path -LiteralPath "$dir\flaresolverr.log") { Get-Content -LiteralPath "$dir\flaresolverr.log" -Tail 20 | Out-String | Write-Host }
  return
}
Write-Host "  FlareSolverr esta corriendo en http://127.0.0.1:$port" -ForegroundColor Green
}

# 4) Lo de Prowlarr (proxy, etiqueta e indexadores) lo hace poner-indexadores.ps1, que lo prepara solo cuando un sitio esta detras de Cloudflare.
Write-Host "`nLISTO. FlareSolverr arranca solo al encender la compu." -ForegroundColor Green
Write-Host "Ahora corra poner-indexadores.ps1: agrega los indexadores y usa FlareSolverr en los que lo necesiten." -ForegroundColor Yellow
Write-Host "Use solo musica que tenga derecho a bajar." -ForegroundColor Yellow
}
