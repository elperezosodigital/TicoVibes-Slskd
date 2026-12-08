& {
# Deja corriendo la pagina "TicoVibes Listas" para el celular (puerto 8765). Necesita slskd ya instalado.
$ErrorActionPreference = 'Stop'
$root = 'C:\TicoVibes\recursos\soulseek-movil'
$port = 8765
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Write-Host "Abra la Terminal como Administrador y vuelva a pegarlo." -ForegroundColor Red; return }
if (-not (Get-ScheduledTask -TaskName 'slskd' -ErrorAction SilentlyContinue)) { Write-Host "Primero instale slskd (instalar-soulseek.ps1). No se hizo nada." -ForegroundColor Red; return }
foreach ($f in "$root\servidor.ps1", "$root\www\index.html") { if (-not (Test-Path -LiteralPath $f)) { Write-Host "Falta $f. No se hizo nada." -ForegroundColor Red; return } }

Write-Host "Se va a:" -ForegroundColor Yellow
Write-Host "  - guardar el usuario y clave de la pagina web de slskd, cifrados para su usuario de Windows ($root\slskd-cred.xml)"
Write-Host "  - permitir el puerto $port (solo red privada de la casa)"
Write-Host "  - crear la tarea 'TicoVibes Listas' que arranca la pagina al iniciar sesion"
if ((Read-Host "Seguir? (S/N)") -notmatch '^[sS]') { Write-Host "No se hizo nada." -ForegroundColor Yellow; return }

Write-Host "`nEscriba el usuario y la clave que puso para la PAGINA WEB de slskd (no la de Soulseek). No salen en el chat." -ForegroundColor Yellow
$u = Read-Host "  Usuario de la pagina web de slskd"
$p = Read-Host "  Clave de la pagina web de slskd" -AsSecureString
New-Object Management.Automation.PSCredential($u, $p) | Export-Clixml -LiteralPath "$root\slskd-cred.xml"

$who = "$env:USERDOMAIN\$env:USERNAME"
netsh http delete urlacl url=http://+:$port/ 2>$null | Out-Null
netsh http add urlacl url=http://+:$port/ user="$who" | Out-Null
if (-not (Get-NetFirewallRule -DisplayName "TicoVibes Listas $port" -ErrorAction SilentlyContinue)) { New-NetFirewallRule -DisplayName "TicoVibes Listas $port" -Direction Inbound -Protocol TCP -LocalPort $port -Action Allow -Profile Private | Out-Null }

$act = New-ScheduledTaskAction -Execute "$env:WINDIR\System32\conhost.exe" -Argument "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$root\servidor.ps1`"" -WorkingDirectory $root
$trg = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName 'TicoVibes Listas' -Action $act -Trigger $trg -Settings $set -Description 'Pagina para el celular: listas, busqueda en slskd y descargas' -Force | Out-Null
Stop-ScheduledTask -TaskName 'TicoVibes Listas' -ErrorAction SilentlyContinue
Start-ScheduledTask -TaskName 'TicoVibes Listas'
Start-Sleep 5

$ok = $false; try { $ok = (Invoke-WebRequest "http://localhost:$port/" -UseBasicParsing -TimeoutSec 10).StatusCode -eq 200 } catch {}
$ip = (Get-NetIPAddress -AddressFamily IPv4 | ? { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254*' -and $_.PrefixOrigin -ne 'WellKnown' } | select -First 1).IPAddress
if ($ok) { Write-Host "`nLISTO - En el celular (WiFi de la casa) abra: http://$ip`:$port" -ForegroundColor Green } else { Write-Host "`nLa pagina no respondio. Revise $root\servidor.log" -ForegroundColor Red }
}
