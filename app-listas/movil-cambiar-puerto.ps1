& {
# El puerto 8090 ya lo usa otro programa del server, por eso la pagina no arrancaba. La pasamos al 8765.
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Write-Host "Abra la Terminal como Administrador y vuelva a pegarlo." -ForegroundColor Red; return }
$root = 'C:\TicoVibes\recursos\soulseek-movil'; $new = 8765
$c = Get-NetTCPConnection -LocalPort 8090 -State Listen -ErrorAction SilentlyContinue | select -First 1
if ($c) { $pn = (Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue).ProcessName; Write-Host "El puerto 8090 lo esta usando: $pn (proceso $($c.OwningProcess)). Ese programa no se toca." -ForegroundColor Yellow }
if (Get-NetTCPConnection -LocalPort $new -State Listen -ErrorAction SilentlyContinue) { Write-Host "El puerto $new tambien esta ocupado. No se hizo nada; avise en el chat." -ForegroundColor Red; return }
if ([IO.File]::ReadAllText("$root\servidor.ps1") -notmatch ('\$port\s*=\s*' + $new)) { Write-Host "servidor.ps1 no esta actualizado al puerto $new. No se hizo nada." -ForegroundColor Red; return }
Write-Host "Se va a: quitar los permisos del 8090 que puso TicoVibes Listas, dar los mismos permisos al $new y reiniciar la pagina." -ForegroundColor Yellow
if ((Read-Host "Seguir? (S/N)") -notmatch '^[sS]') { Write-Host "No se hizo nada." -ForegroundColor Yellow; return }
Stop-ScheduledTask -TaskName 'TicoVibes Listas' -ErrorAction SilentlyContinue
netsh http delete urlacl url=http://+:8090/ 2>$null | Out-Null
Get-NetFirewallRule -DisplayName 'TicoVibes Listas 8090*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
netsh http add urlacl url=http://+:$new/ user="$env:USERDOMAIN\$env:USERNAME" | Out-Null
New-NetFirewallRule -DisplayName "TicoVibes Listas $new" -Direction Inbound -Protocol TCP -LocalPort $new -Action Allow -Profile Private | Out-Null
New-NetFirewallRule -DisplayName "TicoVibes Listas $new (Tailscale)" -Direction Inbound -Protocol TCP -LocalPort $new -RemoteAddress '100.64.0.0/10' -Action Allow -Profile Any | Out-Null
Start-ScheduledTask -TaskName 'TicoVibes Listas'
Start-Sleep 6
$ok = $false; try { $ok = (Invoke-WebRequest "http://localhost:$new/" -UseBasicParsing -TimeoutSec 8).Content -match 'TicoVibes Listas' } catch {}
$ts = "$env:ProgramFiles\Tailscale\tailscale.exe"; $ip = if (Test-Path -LiteralPath $ts) { & $ts ip -4 2>$null | select -First 1 }
if ($ok) { Write-Host "`nLISTO - En el celular con Tailscale abra: http://$ip`:$new" -ForegroundColor Green }
else { Write-Host "`nLa pagina no respondio. Ultimas lineas del registro:" -ForegroundColor Red; if (Test-Path "$root\servidor.log") { Get-Content "$root\servidor.log" -Tail 5 } else { Write-Host "(no hay servidor.log)" } }
}
