& {
# Solo revisa slskd; no cambia nada.
$root = 'C:\TicoVibes\recursos\soulseek-movil'; $s = 'http://localhost:5030'
try { $c = Import-Clixml "$root\slskd-cred.xml" } catch { Write-Host "No pude leer la clave guardada (corra esto con el mismo usuario de Windows que la guardo)." -ForegroundColor Red; return }
try { $tok = (Invoke-RestMethod "$s/api/v0/session" -Method Post -TimeoutSec 10 -ContentType 'application/json' -Body (@{ username = $c.UserName; password = $c.GetNetworkCredential().Password } | ConvertTo-Json)).token }
catch { Write-Host "slskd rechazo el usuario/clave de la pagina web. Si cambio la clave, vuelva a correr instalar-movil.ps1." -ForegroundColor Red; return }
$h = @{ Authorization = "Bearer $tok" }
$srv = Invoke-RestMethod "$s/api/v0/server" -Headers $h -TimeoutSec 10
Write-Host ("Conexion a Soulseek: {0}   Sesion iniciada: {1}   Estado: {2}" -f $srv.isConnected, $srv.isLoggedIn, $srv.state) -ForegroundColor $(if ($srv.isLoggedIn) { 'Green' } else { 'Red' })
if ($srv.isLoggedIn) {
  $id = [guid]::NewGuid().ToString()
  Invoke-RestMethod "$s/api/v0/searches" -Method Post -Headers $h -ContentType 'application/json' -TimeoutSec 10 -Body (@{ id = $id; searchText = 'Bad Bunny Titi Me Pregunto' } | ConvertTo-Json) | Out-Null
  # Espera a que la busqueda termine (hasta 30 s) y lee el conteo que da slskd.
  # (Antes contaba el arreglo con @(...), y PowerShell 5.1 lo entrega como UN solo objeto: por eso decia "1 usuario".)
  $st = $null
  for ($i = 0; $i -lt 15; $i++) { Start-Sleep 2; $st = Invoke-RestMethod "$s/api/v0/searches/$id" -Headers $h -TimeoutSec 10; if ($st.isComplete -or "$($st.state)" -match 'Completed') { break } }
  $cnt = [int]$st.responseCount
  Write-Host "Busqueda de prueba 'Bad Bunny Titi Me Pregunto': $cnt usuarios respondieron" -ForegroundColor $(if ($cnt) { 'Green' } else { 'Yellow' })
}
$log = Get-ChildItem 'C:\slskd\data\logs' -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | select -First 1
if ($log) { Write-Host "`nUltimas lineas del registro de slskd ($($log.Name)):" -ForegroundColor Yellow; Get-Content -LiteralPath $log.FullName -Tail 15 -Encoding UTF8 | % { if ($_ -match '(?i)password|clave') { '(linea con clave oculta)' } else { $_ } } }
}
