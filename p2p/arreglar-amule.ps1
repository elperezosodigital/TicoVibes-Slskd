& {
# Arregla la configuracion de aMule que dejo instalar-amule.ps1 (primera version):
# amule.conf usa \ como escape, asi que las rutas tienen que ir con \\ doble; y la pagina web (amuleapi) no arrancaba.
# No borra nada: guarda una copia de amule.conf antes de cambiarlo. La clave no se toca.
$ErrorActionPreference = 'Stop'
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Write-Host "Abra la Terminal como Administrador y vuelva a correrlo." -ForegroundColor Red; return }
$cfg = 'C:\aMule\config'; $conf = "$cfg\amule.conf"; $app = 'C:\aMule\app'
$tmp = 'C:\aMule\Temp'; $inc = "$env:USERPROFILE\Downloads\aMule"
if (-not (Test-Path -LiteralPath $conf)) { Write-Host "No encontre $conf. Corra primero instalar-amule.ps1." -ForegroundColor Red; return }
Write-Host "Se va a detener aMule, corregir 4 lineas de $conf (con copia) y volver a arrancarlo." -ForegroundColor Yellow
if ((Read-Host "Seguir? (S/N)") -notmatch '^[sS]') { Write-Host "No se hizo nada." -ForegroundColor Yellow; return }

# aMule reescribe amule.conf al cerrarse: primero se detiene
Stop-ScheduledTask -TaskName 'aMule' -ErrorAction SilentlyContinue
foreach ($i in 1..15) { if (-not (Get-Process amuled, amuleapi -ErrorAction SilentlyContinue)) { break }; Start-Sleep 1 }
Get-Process amuled, amuleapi -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep 2

Copy-Item -LiteralPath $conf "$conf.antes-$(Get-Date -f yyyyMMdd-HHmmss)"
$lineas = New-Object System.Collections.Generic.List[string]
foreach ($l in [IO.File]::ReadAllLines($conf)) { if ($l -notlike 'Path=*amuleapi*') { $lineas.Add($l) } }
function Poner($sec, $key, $val) {
  $i = $lineas.IndexOf("[$sec]")
  if ($i -lt 0) { $lineas.Add("[$sec]"); $lineas.Add("$key=$val"); return }
  $j = $i + 1
  while ($j -lt $lineas.Count -and -not $lineas[$j].StartsWith('[')) { if ($lineas[$j].StartsWith("$key=")) { $lineas[$j] = "$key=$val"; return }; $j++ }
  $lineas.Insert($i + 1, "$key=$val") }
Poner 'eMule' 'TempDir' ($tmp -replace '\\', '\\')
Poner 'eMule' 'IncomingDir' ($inc -replace '\\', '\\')
Poner 'eMule' 'UPnPEnabled' '1'
Poner 'AmuleApi' 'Enabled' '1'
[IO.File]::WriteAllLines($conf, $lineas, (New-Object Text.UTF8Encoding($false)))
$static = Get-ChildItem -LiteralPath $app -Recurse -Directory -Filter 'amuleapi-static' | select -First 1
if ($static) { [IO.File]::WriteAllLines("$cfg\amuleapi.conf", @('[Server]', "StaticRoot=$($static.FullName -replace '\\', '/')"), (New-Object Text.UTF8Encoding($false))) }
icacls "$cfg" /grant '*S-1-5-18:(OI)(CI)F' /T /C /Q | Out-Null

Start-ScheduledTask -TaskName 'aMule'
Write-Host "Esperando a que aMule arranque (hasta 1 minuto)..." -ForegroundColor Cyan
$ok = $false
foreach ($i in 1..20) { Start-Sleep 3; try { Invoke-RestMethod 'http://127.0.0.1:4713/api/v1/health' -TimeoutSec 3 | Out-Null; $ok = $true; break } catch {} }
if ($ok) {
  Write-Host "`nLISTO - La pagina de aMule ya contesta en el puerto 4713." -ForegroundColor Green
  Write-Host "Corra movil-reiniciar.ps1 para que TicoVibes Listas lo use." -ForegroundColor Yellow
} else {
  Write-Host "`nLa pagina de aMule todavia no contesta. Mande una captura de esto:" -ForegroundColor Red
  Get-Process amuled, amuleapi -ErrorAction SilentlyContinue | Format-Table Name, Id -AutoSize | Out-String | Write-Host
  Select-String -LiteralPath "$cfg\logfile" -Pattern 'amuleapi|AmuleApi|Not starting|EC|Temp|Incoming' -ErrorAction SilentlyContinue | select -Last 15 | % { Write-Host $_.Line }
  if (Test-Path -LiteralPath "$cfg\amuleapi.log") { Get-Content -LiteralPath "$cfg\amuleapi.log" -Tail 15 | Write-Host }
}
}
