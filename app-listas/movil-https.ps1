& {
# Da a TicoVibes Listas una direccion segura (https) por Tailscale, para que el celular deje usar el microfono
# (boton "Identificar" de Buscar). Usa "tailscale serve": solo la ven sus dispositivos de Tailscale, no internet.
# La direccion de siempre (http://...:8765) sigue funcionando igual. No toca el firewall, ni tareas, ni archivos.
$ts = Get-Command tailscale -ErrorAction SilentlyContinue
if (-not $ts) { $p = "$env:ProgramFiles\Tailscale\tailscale.exe"; if (Test-Path -LiteralPath $p) { $ts = $p } }
if (-not $ts) { Write-Host "Tailscale no esta instalado en el server." -ForegroundColor Red; return }
$exe = if ($ts -is [string]) { $ts } else { $ts.Source }
$st = $null; try { $st = (& $exe status --json 2>$null | Out-String) | ConvertFrom-Json } catch {}
if (-not $st -or -not $st.Self) { Write-Host "Tailscale no esta conectado. Abralo, entre con su cuenta y vuelva a pegar esto." -ForegroundColor Yellow; return }
$dns = ([string]$st.Self.DNSName).TrimEnd('.')
if (-not $dns) { Write-Host "Tailscale no tiene nombre para este server (MagicDNS apagado). Activelo en login.tailscale.com/admin/dns y vuelva a pegar esto." -ForegroundColor Yellow; return }
$url = "https://$dns/"
# Si el puerto 443 de Tailscale ya se usa para otra cosa, no se toca
$sv = $null; try { $sv = (& $exe serve status --json 2>$null | Out-String) | ConvertFrom-Json } catch {}
$web = $null; if ($sv -and $sv.Web) { $web = $sv.Web.PSObject.Properties | Where-Object { $_.Name -like '*:443' } | Select-Object -First 1 }
if ($web) {
  $prox = ($web.Value.Handlers.PSObject.Properties | ForEach-Object { $_.Value.Proxy }) -join ', '
  if ($prox -match ':8765') { Write-Host "`nYA ESTABA LISTO. En el celular abra:  $url" -ForegroundColor Green; return }
  Write-Host "La direccion $url ya se usa para otra cosa ($prox). No se cambio nada." -ForegroundColor Red; return }
Write-Host "Se va a activar la direccion segura de la pagina:  $url" -ForegroundColor Yellow
Write-Host "  - solo la ven sus dispositivos de Tailscale; la direccion de siempre sigue igual"
Write-Host "  - si sale un enlace de login.tailscale.com, abralo, toque Enable (activar HTTPS) y vuelva aqui"
if ((Read-Host "Seguir? (S/N)") -notmatch '^[sS]') { Write-Host "No se hizo nada." -ForegroundColor Yellow; return }
& $exe serve --bg --https=443 http://localhost:8765
if ($LASTEXITCODE -ne 0) { Write-Host "Tailscale no pudo activarla (codigo $LASTEXITCODE). Copie lo que salio arriba y mandemelo." -ForegroundColor Red; return }
Write-Host "Esperando el certificado (la primera vez tarda unos segundos)..." -ForegroundColor Yellow
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}
$ok = $false
for ($i = 0; $i -lt 12 -and -not $ok; $i++) { try { $ok = (Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 15).StatusCode -eq 200 } catch { Start-Sleep 5 } }
Write-Host "`nLISTO - En el celular (con Tailscale encendido) abra:" -ForegroundColor Green
Write-Host "   $url" -ForegroundColor Green
Write-Host "Si la tenia en la pantalla de inicio, agreguela de nuevo desde esa direccion. Ahi el microfono funciona." -ForegroundColor Green
if (-not $ok) { Write-Host "Ojo: desde el server todavia no abrio; pruebe en el celular en un minuto." -ForegroundColor Yellow }
}
