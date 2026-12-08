& {
# Instala aMule 3.2.0 (version oficial de amule-org.github.io, red eD2k y Kad, la de eMule) sin ventana.
# - amuled corre al encender el server, como SYSTEM, sin ventana (igual que slskd).
# - amuleapi da la pagina web y la API nueva en el puerto 4713 (la usa TicoVibes Listas).
# - Descargas en Downloads\aMule (en C:). Las incompletas en C:\aMule\Temp.
# - No descarga nada solo: cada descarga la escoge usted.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Write-Host "Abra la Terminal como Administrador y vuelva a correrlo." -ForegroundColor Red; return }

$ver  = '3.2.0'
$url  = "https://github.com/amule-org/amule/releases/download/$ver/aMule-$ver-Windows-x64.zip"
$sha  = '6826FB9C3A63394C5BA111647AB397025CC8E44034772263AAB18BAE50F4AB32'
$base = 'C:\aMule'
$app  = "$base\app"
$cfg  = "$base\config"
$tmp  = "$base\Temp"
$inc  = "$env:USERPROFILE\Downloads\aMule"
$web  = 4713; $ec = 4712; $tcp = 4662; $udp = 4672
$movil = 'C:\TicoVibes\recursos\soulseek-movil'

foreach ($p in $web, $ec, $tcp) {
  $o = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | ? { (Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue).ProcessName -notmatch '^amule' }
  if ($o) { Write-Host "El puerto $p ya lo usa otro programa ($((Get-Process -Id $o[0].OwningProcess).ProcessName)). No se hizo nada; mande una captura." -ForegroundColor Red; return } }

Write-Host "Se va a:" -ForegroundColor Yellow
Write-Host "  - descargar aMule $ver oficial y revisar que el archivo sea el original (huella SHA256)"
Write-Host "  - ponerlo en $app (configuracion en $cfg)"
Write-Host "  - descargas en $inc; las incompletas en $tmp"
Write-Host "  - crear la tarea 'aMule' que lo arranca al encender, sin ventana"
Write-Host "  - pagina web en el puerto $web con una clave que usted escribe aqui (solo casa y Tailscale)"
Write-Host "  - abrir en el firewall los puertos de eMule ($tcp TCP, $udp y $($tcp+3) UDP) para mejor velocidad"
if ((Read-Host "Seguir? (S/N)") -notmatch '^[sS]') { Write-Host "No se hizo nada." -ForegroundColor Yellow; return }

# 1) Descargar y revisar
Write-Host "`nDescargando aMule $ver..." -ForegroundColor Cyan
$zip = "$env:TEMP\aMule-$ver-Windows-x64.zip"
Invoke-WebRequest $url -OutFile $zip -UseBasicParsing
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $sha) { Remove-Item -LiteralPath $zip; Write-Host "El archivo descargado no es el original (huella distinta). No se instalo nada." -ForegroundColor Red; return }
Write-Host "  Archivo original verificado." -ForegroundColor Green

# 2) Poner los archivos (si ya estaba, se cierra primero; la configuracion no se toca)
Stop-ScheduledTask -TaskName 'aMule' -ErrorAction SilentlyContinue
Get-Process amuled, amuleapi -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep 2
$x = "$env:TEMP\amule-$ver"
if (Test-Path -LiteralPath $x) { Remove-Item -LiteralPath $x -Recurse -Force }
Expand-Archive -LiteralPath $zip -DestinationPath $x -Force
Remove-Item -LiteralPath $zip
$raiz = Get-ChildItem -LiteralPath $x -Directory | select -First 1
foreach ($d in $base, $cfg, $tmp, $inc) { [IO.Directory]::CreateDirectory($d) | Out-Null }
if (Test-Path -LiteralPath $app) { Rename-Item -LiteralPath $app "app-antes-$(Get-Date -f yyyyMMdd-HHmmss)" }
Move-Item -LiteralPath $raiz.FullName $app
Remove-Item -LiteralPath $x -Recurse -Force
$amuled = "$app\bin\amuled.exe"; $amuleapi = "$app\bin\amuleapi.exe"
foreach ($f in $amuled, $amuleapi) { if (-not (Test-Path -LiteralPath $f)) { Write-Host "Falta $f en el zip. Mande una captura." -ForegroundColor Red; return } }
$static = Get-ChildItem -LiteralPath $app -Recurse -Directory -Filter 'amuleapi-static' | select -First 1

# 3) Configuracion (solo las lineas necesarias; aMule completa el resto la primera vez)
$conf = "$cfg\amule.conf"
$lineas = New-Object System.Collections.Generic.List[string]
if (Test-Path -LiteralPath $conf) { Copy-Item -LiteralPath $conf "$conf.antes-$(Get-Date -f yyyyMMdd-HHmmss)"; foreach ($l in [IO.File]::ReadAllLines($conf)) { $lineas.Add($l) } }
function Poner($sec, $key, $val) {
  $i = $lineas.IndexOf("[$sec]")
  if ($i -lt 0) { if ($lineas.Count -and $lineas[$lineas.Count - 1] -ne '') { $lineas.Add('') }; $lineas.Add("[$sec]"); $lineas.Add("$key=$val"); return }
  $j = $i + 1
  while ($j -lt $lineas.Count -and -not $lineas[$j].StartsWith('[')) { if ($lineas[$j].StartsWith("$key=")) { $lineas[$j] = "$key=$val"; return }; $j++ }
  $lineas.Insert($i + 1, "$key=$val") }
# La clave interna entre amuled y amuleapi la inventa este script al azar; usted no la necesita para nada.
$rnd = New-Object byte[] 24; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($rnd)
$md5 = [BitConverter]::ToString([Security.Cryptography.MD5]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes([Convert]::ToBase64String($rnd)))).Replace('-', '').ToLower()
Poner 'eMule' 'Nick' 'TicoVibes'
Poner 'eMule' 'Port' "$tcp"
Poner 'eMule' 'UDPPort' "$udp"
# amule.conf usa \ como escape: las rutas van con \\ doble
$esc = { param($r) $r -replace '\\', '\\' }
Poner 'eMule' 'TempDir' (& $esc $tmp)
Poner 'eMule' 'IncomingDir' (& $esc $inc)
Poner 'eMule' 'UPnPEnabled' '1'
Poner 'eMule' 'ConnectToKad' '1'
Poner 'eMule' 'ConnectToED2K' '1'
Poner 'eMule' 'Autoconnect' '1'
Poner 'eMule' 'Reconnect' '1'
Poner 'ExternalConnect' 'AcceptExternalConnections' '1'
Poner 'ExternalConnect' 'ECAddress' '127.0.0.1'
Poner 'ExternalConnect' 'ECPort' "$ec"
Poner 'ExternalConnect' 'ECPassword' $md5
Poner 'ExternalConnect' 'UPnPECEnabled' '0'
Poner 'WebServer' 'Enabled' '0'
Poner 'AmuleApi' 'Enabled' '1'
Poner 'AmuleApi' 'BindAddress' '0.0.0.0'
Poner 'AmuleApi' 'HttpPort' "$web"
$k = $lineas.IndexOf(($lineas | ? { $_ -like 'Path=*amuleapi*' } | select -First 1)); if ($k -ge 0) { $lineas.RemoveAt($k) }
[IO.File]::WriteAllLines($conf, $lineas, (New-Object Text.UTF8Encoding($false)))
if ($static -and -not (Test-Path -LiteralPath "$cfg\amuleapi.conf")) {
  [IO.File]::WriteAllLines("$cfg\amuleapi.conf", @('[Server]', "StaticRoot=$($static.FullName -replace '\\', '/')"), (New-Object Text.UTF8Encoding($false))) }

# 4) Clave de la pagina web (la escribe usted). Se guarda en aMule solo como huella, y cifrada para TicoVibes Listas.
Write-Host "`nClave para la PAGINA WEB de aMule (la escribe usted; no sale en el chat)." -ForegroundColor Yellow
while ($true) {
  $s1 = Read-Host "  Clave (minimo 8 letras)" -AsSecureString
  $s2 = Read-Host "  Repita la clave" -AsSecureString
  $p1 = (New-Object Management.Automation.PSCredential('x', $s1)).GetNetworkCredential().Password
  $p2 = (New-Object Management.Automation.PSCredential('x', $s2)).GetNetworkCredential().Password
  if ($p1 -ne $p2) { Write-Host "  No coinciden, otra vez." -ForegroundColor Yellow; continue }
  if ($p1.Length -lt 8) { Write-Host "  Muy corta, otra vez." -ForegroundColor Yellow; continue }
  break }
& $amuleapi "--config-dir=$cfg" "--set-admin-pass=$p1" | Out-Null
if ($LASTEXITCODE -ne 0) { Write-Host "amuleapi no acepto la clave (codigo $LASTEXITCODE). Mande una captura." -ForegroundColor Red; return }
$p1 = $null; $p2 = $null
# amuleapi deja sus archivos solo para su usuario; amuled corre como SYSTEM y tambien tiene que poder leerlos
icacls "$cfg" /grant '*S-1-5-18:(OI)(CI)F' /T /C /Q | Out-Null
if (Test-Path -LiteralPath $movil) { New-Object Management.Automation.PSCredential('admin', $s1) | Export-Clixml -LiteralPath "$movil\amule-cred.xml"; Write-Host "  Guardada cifrada para TicoVibes Listas ($movil\amule-cred.xml)." }

# 5) Arranque al encender, como SYSTEM, sin ventana
$act = New-ScheduledTaskAction -Execute $amuled -Argument "--config-dir=`"$cfg`"" -WorkingDirectory "$app\bin"
$trg = New-ScheduledTaskTrigger -AtStartup
$pri = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName 'aMule' -Action $act -Trigger $trg -Principal $pri -Settings $set -Description "aMule (eD2k/Kad) sin ventana; pagina web y API en el puerto $web (TicoVibes)" -Force | Out-Null

# 6) Firewall
foreach ($n in "aMule web $web", "aMule web $web (Tailscale)", 'aMule TCP', 'aMule UDP') { Get-NetFirewallRule -DisplayName $n -ErrorAction SilentlyContinue | Remove-NetFirewallRule }
New-NetFirewallRule -DisplayName "aMule web $web" -Direction Inbound -Protocol TCP -LocalPort $web -Action Allow -Profile Private | Out-Null
New-NetFirewallRule -DisplayName "aMule web $web (Tailscale)" -Direction Inbound -Protocol TCP -LocalPort $web -RemoteAddress '100.64.0.0/10' -Action Allow -Profile Any | Out-Null
New-NetFirewallRule -DisplayName 'aMule TCP' -Direction Inbound -Protocol TCP -LocalPort $tcp -Program $amuled -Action Allow -Profile Private | Out-Null
New-NetFirewallRule -DisplayName 'aMule UDP' -Direction Inbound -Protocol UDP -LocalPort $udp, ($tcp + 3) -Program $amuled -Action Allow -Profile Private | Out-Null

# 7) Arrancar y revisar
Start-ScheduledTask -TaskName 'aMule'
$ok = $null
foreach ($i in 1..20) { Start-Sleep 2; try { $ok = Invoke-RestMethod "http://127.0.0.1:$web/api/v1/health" -TimeoutSec 5; break } catch {} }
if (-not $ok) { Write-Host "`naMule no respondio en el puerto $web. Mande una captura y el final de $cfg\logfile" -ForegroundColor Red; return }
Write-Host "`naMule esta corriendo." -ForegroundColor Green

# 8) Primera conexion a Kad (lista de nodos de la direccion que aMule trae por defecto)
try {
  $tok = (Invoke-RestMethod "http://127.0.0.1:$web/api/v1/auth/login?include_token=true" -Method Post -TimeoutSec 15 -ContentType 'application/json' -Body (@{ password = (New-Object Management.Automation.PSCredential('x', $s1)).GetNetworkCredential().Password } | ConvertTo-Json)).token
  $h = @{ Authorization = "Bearer $tok" }
  Invoke-RestMethod "http://127.0.0.1:$web/api/v1/kad/update" -TimeoutSec 15 -Method Post -Headers $h -ContentType 'application/json' -Body '{"url":"https://upd.emule-security.org/nodes.dat"}' | Out-Null
  Invoke-RestMethod "http://127.0.0.1:$web/api/v1/networks/connect" -TimeoutSec 15 -Method Post -Headers $h -ContentType 'application/json' -Body '{"network":"both"}' | Out-Null
  Write-Host "  Conectando a Kad (tarda unos minutos la primera vez)." -ForegroundColor Green
} catch { Write-Host "  No pude pedir la conexion a Kad ($($_.Exception.Message)). Se puede hacer desde la pagina de aMule." -ForegroundColor Yellow }
$s1 = $null; $s2 = $null

$ip = $null; $ts = "$env:ProgramFiles\Tailscale\tailscale.exe"; if (Test-Path -LiteralPath $ts) { $ip = (& $ts ip -4 2>$null | select -First 1) }
Write-Host "`nLISTO - Pagina de aMule: http://$(if ($ip) { $ip } else { 'localhost' }):$web" -ForegroundColor Green
Write-Host "Opcional: en esa pagina, Servidores > actualizar desde una direccion, para buscar tambien en servidores eD2k (sin eso busca solo en Kad)." -ForegroundColor Yellow
Write-Host "Para que TicoVibes Listas lo use, corra movil-reiniciar.ps1." -ForegroundColor Yellow
Write-Host "Use solo musica que tenga derecho a bajar." -ForegroundColor Yellow
}
