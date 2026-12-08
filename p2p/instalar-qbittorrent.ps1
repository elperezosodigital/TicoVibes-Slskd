& {
# Instala qBittorrent 5.3.1 (version oficial de qbittorrent.org, servida por SourceForge) con su pagina web (Web UI).
# - Descargas en Downloads\qBittorrent (en C:, porque D: esta lleno). Las incompletas en Downloads\qBittorrent\incompleto.
# - Pagina web en el puerto 8095, solo para la red de la casa y Tailscale.
# - TicoVibes Listas le habla desde el mismo server (127.0.0.1), asi que no necesita guardar su clave.
# - No descarga nada solo: cada descarga la escoge usted en la pagina.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Write-Host "Abra la Terminal como Administrador y vuelva a correrlo." -ForegroundColor Red; return }

$ver   = '5.3.1'
$url   = "https://downloads.sourceforge.net/project/qbittorrent/qbittorrent-win32/qbittorrent-$ver/qbittorrent_${ver}_x64_setup.exe"
$sha   = '836D0F415FDF195CB861A3BC88AC603D2BF4480F78A334D512AD0E458E7C8DB5'
$port  = 8095
$down  = "$env:USERPROFILE\Downloads\qBittorrent"
$temp  = "$down\incompleto"
$ini   = "$env:APPDATA\qBittorrent\qBittorrent.ini"
$exe   = "$env:ProgramFiles\qBittorrent\qbittorrent.exe"

$ocupado = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | ? { (Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue).ProcessName -ne 'qbittorrent' }
if ($ocupado) { Write-Host "El puerto $port ya lo usa otro programa ($((Get-Process -Id $ocupado[0].OwningProcess).ProcessName)). No se hizo nada; mande una captura." -ForegroundColor Red; return }

Write-Host "Se va a:" -ForegroundColor Yellow
Write-Host "  - descargar qBittorrent $ver oficial y revisar que el archivo sea el original (huella SHA256)"
Write-Host "  - instalarlo en $env:ProgramFiles\qBittorrent"
Write-Host "  - encender su pagina web en el puerto $port con un usuario y clave que usted escribe aqui"
Write-Host "  - descargas en $down"
Write-Host "  - arrancarlo al iniciar sesion (tarea 'qBittorrent', minimizado)"
Write-Host "  - permitir el puerto $port solo desde la red de la casa y Tailscale"
if ((Read-Host "Seguir? (S/N)") -notmatch '^[sS]') { Write-Host "No se hizo nada." -ForegroundColor Yellow; return }

# 1) Descargar y revisar
Write-Host "`nDescargando qBittorrent $ver..." -ForegroundColor Cyan
$setup = "$env:TEMP\qbittorrent_${ver}_x64_setup.exe"
Invoke-WebRequest $url -OutFile $setup -UseBasicParsing -UserAgent 'Wget'
$h = (Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash
if ($h -ne $sha) { Remove-Item -LiteralPath $setup; Write-Host "El archivo descargado no es el original (huella distinta). No se instalo nada." -ForegroundColor Red; return }
Write-Host "  Archivo original verificado." -ForegroundColor Green

# 2) Instalar (cierra qBittorrent si estaba abierto)
Get-Process qbittorrent -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep 2
Write-Host "Instalando..." -ForegroundColor Cyan
Start-Process -FilePath $setup -ArgumentList '/S' -Wait
Remove-Item -LiteralPath $setup
if (-not (Test-Path -LiteralPath $exe)) { Write-Host "No encontre $exe despues de instalar. Mande una captura." -ForegroundColor Red; return }

# 3) Usuario y clave de la pagina web (los escribe usted; se guarda solo una huella PBKDF2, como hace qBittorrent)
Write-Host "`nUsuario y clave para la PAGINA WEB de qBittorrent (los escribe usted; no salen en el chat)." -ForegroundColor Yellow
$wu = Read-Host "  Usuario"
while ($true) {
  $s1 = Read-Host "  Clave (minimo 6 letras)" -AsSecureString
  $s2 = Read-Host "  Repita la clave" -AsSecureString
  $p1 = (New-Object Management.Automation.PSCredential('x', $s1)).GetNetworkCredential().Password
  $p2 = (New-Object Management.Automation.PSCredential('x', $s2)).GetNetworkCredential().Password
  if ($p1 -ne $p2) { Write-Host "  No coinciden, otra vez." -ForegroundColor Yellow; continue }
  if ($p1.Length -lt 6) { Write-Host "  Muy corta, otra vez." -ForegroundColor Yellow; continue }
  break }
$salt = New-Object byte[] 16; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($salt)
$kdf = [Security.Cryptography.Rfc2898DeriveBytes]::new([Text.Encoding]::UTF8.GetBytes($p1), $salt, 100000, [Security.Cryptography.HashAlgorithmName]::SHA512)
$hash = '"@ByteArray(' + [Convert]::ToBase64String($salt) + ':' + [Convert]::ToBase64String($kdf.GetBytes(64)) + ')"'
$p1 = $null; $p2 = $null

# 4) Configuracion: se cambian solo estas lineas; lo demas del archivo se deja igual
foreach ($d in $down, $temp, (Split-Path $ini)) { [IO.Directory]::CreateDirectory($d) | Out-Null }
$lineas = New-Object System.Collections.Generic.List[string]
if (Test-Path -LiteralPath $ini) { Copy-Item -LiteralPath $ini "$ini.antes-$(Get-Date -f yyyyMMdd-HHmmss)"; foreach ($l in [IO.File]::ReadAllLines($ini)) { $lineas.Add($l) } }
function Poner($sec, $key, $val) {
  $i = $lineas.IndexOf("[$sec]")
  if ($i -lt 0) { if ($lineas.Count -and $lineas[$lineas.Count - 1] -ne '') { $lineas.Add('') }; $lineas.Add("[$sec]"); $lineas.Add("$key=$val"); return }
  $j = $i + 1
  while ($j -lt $lineas.Count -and -not $lineas[$j].StartsWith('[')) { if ($lineas[$j].StartsWith("$key=")) { $lineas[$j] = "$key=$val"; return }; $j++ }
  $lineas.Insert($i + 1, "$key=$val") }
$fw = { param($p) ($p -replace '\\', '/') + '/' }
Poner 'LegalNotice' 'Accepted' 'true'
Poner 'BitTorrent' 'Session\DefaultSavePath' (& $fw $down)
Poner 'BitTorrent' 'Session\TempPathEnabled' 'true'
Poner 'BitTorrent' 'Session\TempPath' (& $fw $temp)
Poner 'Preferences' 'Downloads\SavePath' (& $fw $down)
Poner 'Preferences' 'Downloads\TempPathEnabled' 'true'
Poner 'Preferences' 'Downloads\TempPath' (& $fw $temp)
Poner 'Preferences' 'WebUI\Enabled' 'true'
Poner 'Preferences' 'WebUI\Address' '*'
Poner 'Preferences' 'WebUI\Port' "$port"
Poner 'Preferences' 'WebUI\Username' $wu
Poner 'Preferences' 'WebUI\Password_PBKDF2' $hash
Poner 'Preferences' 'WebUI\LocalHostAuth' 'false'
Poner 'Preferences' 'General\Locale' 'es'
Poner 'Preferences' 'General\StartMinimized' 'true'
Poner 'Preferences' 'General\MinimizeToTray' 'true'
Poner 'Preferences' 'General\CloseToTray' 'true'
[IO.File]::WriteAllLines($ini, $lineas, (New-Object Text.UTF8Encoding($false)))

# 5) Arranque al iniciar sesion
$act = New-ScheduledTaskAction -Execute $exe
$trg = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName 'qBittorrent' -Action $act -Trigger $trg -Settings $set -Description "qBittorrent con pagina web en el puerto $port (TicoVibes)" -Force | Out-Null

# 6) Firewall: pagina web solo casa y Tailscale; el programa puede recibir conexiones de otros (mejor velocidad)
foreach ($n in "qBittorrent web $port", "qBittorrent web $port (Tailscale)", 'qBittorrent programa') { Get-NetFirewallRule -DisplayName $n -ErrorAction SilentlyContinue | Remove-NetFirewallRule }
New-NetFirewallRule -DisplayName "qBittorrent web $port" -Direction Inbound -Protocol TCP -LocalPort $port -Action Allow -Profile Private | Out-Null
New-NetFirewallRule -DisplayName "qBittorrent web $port (Tailscale)" -Direction Inbound -Protocol TCP -LocalPort $port -RemoteAddress '100.64.0.0/10' -Action Allow -Profile Any | Out-Null
New-NetFirewallRule -DisplayName 'qBittorrent programa' -Direction Inbound -Program $exe -Action Allow -Profile Private | Out-Null

# 7) Arrancar y revisar
Start-ScheduledTask -TaskName 'qBittorrent'
$v = $null
foreach ($i in 1..15) { Start-Sleep 2; try { $v = (Invoke-WebRequest "http://127.0.0.1:$port/api/v2/app/version" -UseBasicParsing -TimeoutSec 5).Content; break } catch {} }
if ($v -match '^v?\d') { Write-Host "`nqBittorrent $v esta corriendo con su pagina web." -ForegroundColor Green }
else { Write-Host "`nqBittorrent no respondio en el puerto $port. Mande una captura de esta ventana." -ForegroundColor Red; return }

# 8) Buscador de qBittorrent: necesita Python
$py = Get-Command python.exe -ErrorAction SilentlyContinue | ? { $_.Source -notlike '*WindowsApps*' } | select -First 1
if (-not $py) {
  Write-Host "`nPara que TicoVibes pueda BUSCAR en torrents, qBittorrent necesita Python (python.org)." -ForegroundColor Yellow
  if ((Read-Host "Instalar Python oficial ahora con winget? (S/N)") -match '^[sS]') {
    if (Get-Command winget.exe -ErrorAction SilentlyContinue) {
      winget install -e --id Python.Python.3.13 --scope machine --silent --accept-package-agreements --accept-source-agreements
      Stop-ScheduledTask -TaskName 'qBittorrent' -ErrorAction SilentlyContinue; Get-Process qbittorrent -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 3
      Start-ScheduledTask -TaskName 'qBittorrent'
    } else { Write-Host "  No hay winget. Instale Python desde https://www.python.org/downloads/windows/ (marque 'Add to PATH')." -ForegroundColor Yellow } } }

$ip = $null; $ts = "$env:ProgramFiles\Tailscale\tailscale.exe"; if (Test-Path -LiteralPath $ts) { $ip = (& $ts ip -4 2>$null | select -First 1) }
Write-Host "`nLISTO - Pagina de qBittorrent: http://$(if ($ip) { $ip } else { 'localhost' }):$port" -ForegroundColor Green
Write-Host "Falta un paso suyo: en esa pagina, pestana 'Buscar' > 'Complementos de busqueda', agregue los buscadores que usted escoja." -ForegroundColor Yellow
Write-Host "Use solo musica que tenga derecho a bajar." -ForegroundColor Yellow
}
