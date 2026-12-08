& {
# Permite abrir TicoVibes Listas (puerto 8765) por Tailscale. Solo agrega una regla de firewall limitada a la red de Tailscale.
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Write-Host "Abra la Terminal como Administrador y vuelva a pegarlo." -ForegroundColor Red; return }
$ts = Get-Command tailscale -ErrorAction SilentlyContinue
if (-not $ts) { $p = "$env:ProgramFiles\Tailscale\tailscale.exe"; if (Test-Path -LiteralPath $p) { $ts = $p } }
if (-not $ts) { Write-Host "Tailscale no esta instalado en el server. Instalelo desde tailscale.com/download, entre con su cuenta y vuelva a pegar esto." -ForegroundColor Yellow; return }
$exe = if ($ts -is [string]) { $ts } else { $ts.Source }
$ip = (& $exe ip -4 2>$null | select -First 1)
if (-not $ip) { Write-Host "Tailscale esta instalado pero no conectado. Abralo, entre con su cuenta y vuelva a pegar esto." -ForegroundColor Yellow; return }
Write-Host "Se va a permitir el puerto 8765 solo desde dispositivos de su red Tailscale (100.64.0.0/10)." -ForegroundColor Yellow
if ((Read-Host "Seguir? (S/N)") -notmatch '^[sS]') { Write-Host "No se hizo nada." -ForegroundColor Yellow; return }
$n = 'TicoVibes Listas 8765 (Tailscale)'
Get-NetFirewallRule -DisplayName $n -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName $n -Direction Inbound -Protocol TCP -LocalPort 8765 -RemoteAddress '100.64.0.0/10' -Action Allow -Profile Any | Out-Null
$ok = $false; try { $ok = (Invoke-WebRequest "http://localhost:8765/" -UseBasicParsing -TimeoutSec 8).StatusCode -eq 200 } catch {}
$name = $env:COMPUTERNAME.ToLower()
Write-Host "`nLISTO - En el celular (con Tailscale encendido) abra:" -ForegroundColor Green
Write-Host "   http://$ip`:8765" -ForegroundColor Green
Write-Host "   o, si tiene MagicDNS activado: http://$name`:8765" -ForegroundColor Green
if (-not $ok) { Write-Host "Ojo: la pagina no respondio en este momento. Corra primero instalar-movil.ps1." -ForegroundColor Yellow }
}
