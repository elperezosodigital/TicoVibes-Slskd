& {
# Instala AirDC++ 4.30 para Windows (version oficial de airdcpp.net, red Direct Connect) y lo deja listo para TicoVibes Listas.
# AirDC++ para Windows trae adentro el mismo servidor web que "AirDC++ Web Client"; solo hay que encenderlo.
# - Descargas en Downloads\AirDC++ (en C:).
# - Pagina web en el puerto 5600, solo casa y Tailscale.
# - No descarga nada solo: cada descarga la escoge usted.
# Se puede correr dos veces: la primera instala; la segunda (despues de los pasos en AirDC++) solo revisa y guarda la clave.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Write-Host "Abra la Terminal como Administrador y vuelva a correrlo." -ForegroundColor Red; return }

$ver   = '4.30'
$url   = "https://github.com/airdcpp/airdcpp-windows/releases/download/$ver/AirDC_Installer_$ver.exe"
$sha   = '4D2F2B03E06328A84BD910B0E82515294E6EB9D59A84975A7953266019C18B65'
$port  = 5600
$down  = "$env:USERPROFILE\Downloads\AirDC++"
$movil = 'C:\TicoVibes\recursos\soulseek-movil'
function Buscar-Exe { foreach ($d in "$env:ProgramFiles\AirDC++", "${env:ProgramFiles(x86)}\AirDC++") { if ($d -and (Test-Path -LiteralPath $d)) { $e = Get-ChildItem -LiteralPath $d -Filter 'AirDC*.exe' | ? { $_.Name -notmatch 'uninst' } | select -First 1; if ($e) { return $e.FullName } } } }

$exe = Buscar-Exe
if (-not $exe) {
  $o = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  if ($o) { Write-Host "El puerto $port ya lo usa otro programa ($((Get-Process -Id $o[0].OwningProcess).ProcessName)). No se hizo nada; mande una captura." -ForegroundColor Red; return }
  Write-Host "Se va a:" -ForegroundColor Yellow
  Write-Host "  - descargar AirDC++ $ver oficial y revisar que el archivo sea el original (huella SHA256)"
  Write-Host "  - instalarlo en $env:ProgramFiles\AirDC++"
  Write-Host "  - crear la carpeta de descargas $down"
  Write-Host "  - arrancarlo al iniciar sesion (tarea 'AirDC++')"
  Write-Host "  - permitir el puerto $port (pagina web) solo desde la red de la casa y Tailscale"
  if ((Read-Host "Seguir? (S/N)") -notmatch '^[sS]') { Write-Host "No se hizo nada." -ForegroundColor Yellow; return }

  Write-Host "`nDescargando AirDC++ $ver..." -ForegroundColor Cyan
  $setup = "$env:TEMP\AirDC_Installer_$ver.exe"
  Invoke-WebRequest $url -OutFile $setup -UseBasicParsing
  if ((Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash -ne $sha) { Remove-Item -LiteralPath $setup; Write-Host "El archivo descargado no es el original (huella distinta). No se instalo nada." -ForegroundColor Red; return }
  Write-Host "  Archivo original verificado." -ForegroundColor Green
  Write-Host "Instalando..." -ForegroundColor Cyan
  Start-Process -FilePath $setup -ArgumentList '/S' -Wait
  Remove-Item -LiteralPath $setup
  $exe = Buscar-Exe
  if (-not $exe) { Write-Host "No encontre AirDC++ despues de instalar. Mande una captura." -ForegroundColor Red; return }
  [IO.Directory]::CreateDirectory($down) | Out-Null

  $act = New-ScheduledTaskAction -Execute $exe -WorkingDirectory (Split-Path $exe)
  $trg = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
  $set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)
  Register-ScheduledTask -TaskName 'AirDC++' -Action $act -Trigger $trg -Settings $set -Description "AirDC++ (Direct Connect) con pagina web en el puerto $port (TicoVibes)" -Force | Out-Null
  foreach ($n in "AirDC++ web $port", "AirDC++ web $port (Tailscale)", 'AirDC++ programa') { Get-NetFirewallRule -DisplayName $n -ErrorAction SilentlyContinue | Remove-NetFirewallRule }
  New-NetFirewallRule -DisplayName "AirDC++ web $port" -Direction Inbound -Protocol TCP -LocalPort $port -Action Allow -Profile Private | Out-Null
  New-NetFirewallRule -DisplayName "AirDC++ web $port (Tailscale)" -Direction Inbound -Protocol TCP -LocalPort $port -RemoteAddress '100.64.0.0/10' -Action Allow -Profile Any | Out-Null
  New-NetFirewallRule -DisplayName 'AirDC++ programa' -Direction Inbound -Program $exe -Action Allow -Profile Private | Out-Null
  Start-ScheduledTask -TaskName 'AirDC++'
  Write-Host "`nAirDC++ quedo instalado y se esta abriendo en la pantalla del server." -ForegroundColor Green
}

# Revisar si la pagina web ya esta encendida
$vivo = $false; try { Invoke-WebRequest "http://127.0.0.1:$port/" -UseBasicParsing -TimeoutSec 5 | Out-Null; $vivo = $true } catch { if ($_.Exception.Response) { $vivo = $true } }
if (-not $vivo) {
  Write-Host "`nFaltan unos pasos suyos en la ventana de AirDC++ (en la pantalla del server):" -ForegroundColor Yellow
  Write-Host "  1. Si sale el asistente de inicio: escoja un apodo, conexion 'Pasiva' si no sabe, y como carpeta de descargas:"
  Write-Host "       $down"
  Write-Host "  2. Menu Archivo > Configuracion > Servidor web:"
  Write-Host "       - Puerto HTTP: $port   (deje HTTPS como esta)"
  Write-Host "       - Agregue un usuario (Agregar) con el nombre y clave que usted quiera, con permiso de administrador"
  Write-Host "       - Aceptar"
  Write-Host "  3. Conectese a uno o varios hubs de musica (Archivo > Hubs publicos). Muchos hubs piden compartir algo:"
  Write-Host "       puede compartir C:\TicoVibes\recursos\Music en Configuracion > Compartir."
  Write-Host "  Despues vuelva a correr este mismo script para guardar la clave para TicoVibes Listas." -ForegroundColor Yellow
  return }

# Guardar usuario y clave para TicoVibes Listas (cifrados para su usuario de Windows) y probarlos
Write-Host "`nLa pagina web de AirDC++ esta encendida en el puerto $port." -ForegroundColor Green
Write-Host "Escriba el usuario y la clave que puso en AirDC++ > Servidor web (no salen en el chat)." -ForegroundColor Yellow
$u = Read-Host "  Usuario"
$p = Read-Host "  Clave" -AsSecureString
$plano = (New-Object Management.Automation.PSCredential('x', $p)).GetNetworkCredential().Password
$auth = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("$u`:$plano")); $plano = $null
try { $s = Invoke-RestMethod "http://127.0.0.1:$port/api/v1/system/stats" -Headers @{ Authorization = $auth } -TimeoutSec 8 }
catch { $code = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
  if ($code -eq 401) { Write-Host "AirDC++ dijo que el usuario o la clave no son correctos. No se guardo nada; corralo otra vez." -ForegroundColor Red; return }
  Write-Host "No pude probar la clave ($($_.Exception.Message)). Mande una captura." -ForegroundColor Red; return }
$auth = $null
if (-not (Test-Path -LiteralPath $movil)) { Write-Host "No existe $movil (TicoVibes Listas). La clave funciona pero no se guardo." -ForegroundColor Yellow; return }
New-Object Management.Automation.PSCredential($u, $p) | Export-Clixml -LiteralPath "$movil\airdc-cred.xml"
$hubs = 0; try { $hubs = @(Invoke-RestMethod "http://127.0.0.1:$port/api/v1/hubs" -Headers @{ Authorization = ('Basic ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("$u`:" + (New-Object Management.Automation.PSCredential('x', $p)).GetNetworkCredential().Password))) } -TimeoutSec 8).Count } catch {}
Write-Host "`nLISTO - Clave probada y guardada cifrada en $movil\airdc-cred.xml" -ForegroundColor Green
if ($hubs -gt 0) { Write-Host "AirDC++ esta conectado a $hubs hub(s)." -ForegroundColor Green } else { Write-Host "Ojo: AirDC++ no esta conectado a ningun hub; sin hubs no encuentra nada." -ForegroundColor Yellow }
Write-Host "Para que TicoVibes Listas lo use, corra movil-reiniciar.ps1. Use solo musica que tenga derecho a bajar." -ForegroundColor Yellow
}
