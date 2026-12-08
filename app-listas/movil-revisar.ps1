& {
# Solo revisa; no cambia nada.
$root = 'C:\TicoVibes\recursos\soulseek-movil'
function S($t,$ok,$d){ Write-Host ("{0,-34} {1}  {2}" -f $t, $(if($ok){'OK '}else{'MAL'}), $d) -ForegroundColor $(if($ok){'Green'}else{'Red'}) }
$t = Get-ScheduledTask -TaskName 'TicoVibes Listas' -ErrorAction SilentlyContinue
$i = if ($t) { Get-ScheduledTaskInfo -TaskName 'TicoVibes Listas' } else { $null }
S 'Tarea TicoVibes Listas' ([bool]$t) $(if($t){"estado $($t.State), ultimo resultado 0x{0:X}" -f $i.LastTaskResult}else{'no existe'})
$w = $false; try { $w = (Invoke-WebRequest 'http://localhost:8765/' -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200 } catch {}
S 'Pagina en el server (8765)' $w ''
$l = Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue
S 'Algo escucha en 8765' ([bool]$l) ''
$sl = $false; try { $sl = (Invoke-WebRequest 'http://localhost:5030/' -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200 } catch {}
S 'slskd responde (5030)' $sl ''
$acl = (netsh http show urlacl url=http://+:8765/) -join ' '
S 'Permiso de URL 8765' ($acl -match 'User|Usuario') ''
$fw = Get-NetFirewallRule -DisplayName 'TicoVibes Listas*' -ErrorAction SilentlyContinue
S 'Reglas de firewall' ([bool]$fw) (($fw | % { $_.DisplayName }) -join '; ')
$ts = "$env:ProgramFiles\Tailscale\tailscale.exe"
$ip = if (Test-Path -LiteralPath $ts) { & $ts ip -4 2>$null | select -First 1 } else { $null }
S 'Tailscale en el server' ([bool]$ip) $ip
S 'Archivo de clave slskd' (Test-Path -LiteralPath "$root\slskd-cred.xml") ''
if (Test-Path -LiteralPath "$root\servidor.log") { Write-Host "`nUltimas lineas de servidor.log:" -ForegroundColor Yellow; Get-Content -LiteralPath "$root\servidor.log" -Tail 8 } else { Write-Host "`nNo hay servidor.log (el servidor nunca arranco)." -ForegroundColor Yellow }
if (-not $w) {
  Write-Host "`nProbando arrancar el servidor aqui mismo para ver el error (Ctrl+C para salir si arranca bien)..." -ForegroundColor Yellow
  Stop-ScheduledTask -TaskName 'TicoVibes Listas' -ErrorAction SilentlyContinue
  powershell -NoProfile -ExecutionPolicy Bypass -File "$root\servidor.ps1"
}
}
