& {
# Vuelve a guardar las claves que usa TicoVibes Listas cuando Windows ya no las puede abrir
# ("Key not valid for use in specified state"). Primero solo revisa; antes de cambiar algo pregunta S/N.
# Las claves las escribe usted aqui (no salen en el chat). Los archivos viejos no se borran: quedan como .viejo-<fecha>.
$root = 'C:\TicoVibes\recursos\soulseek-movil'; $n = 'TicoVibes Listas'
function Abre($f) { $p = Join-Path $root $f; if (-not (Test-Path -LiteralPath $p)) { return 'no esta' }
  try { $c = Import-Clixml $p; [void]$c.GetNetworkCredential().Password; return 'bien' } catch { return 'ROTA' } }
$redes = [ordered]@{ 'slskd-cred.xml' = 'Soulseek (pagina web de slskd)'; 'airdc-cred.xml' = 'AirDC++'; 'amule-cred.xml' = 'aMule'; 'prowlarr-cred.xml' = 'Prowlarr' }
Write-Host "=== 1. Claves guardadas" -ForegroundColor Cyan
$rotas = @()
foreach ($f in $redes.Keys) { $e = Abre $f; "{0,-32} {1}" -f $redes[$f], $e; if ($e -eq 'ROTA') { $rotas += $f } }
"Usuario de esta ventana: $env:USERDOMAIN\$env:USERNAME (tiene que ser el mismo usuario con el que corre la pagina)"

Write-Host "=== 2. Cambios de clave del usuario en los ultimos 15 dias" -ForegroundColor Cyan
try { $ev = Get-WinEvent -FilterHashtable @{ LogName = 'Security'; Id = 4723, 4724; StartTime = (Get-Date).AddDays(-15) } -ErrorAction Stop
  foreach ($x in $ev) { $d = ([xml]$x.ToXml()).Event.EventData.Data; $u = ($d | ? { $_.Name -eq 'TargetUserName' }).'#text'; $q = ($d | ? { $_.Name -eq 'SubjectUserName' }).'#text'
    "{0:dd/MM HH:mm}  {1} la clave de {2} (lo hizo: {3})" -f $x.TimeCreated, $(if ($x.Id -eq 4724) { 'REINICIO' } else { 'cambio' }), $u, $q } }
catch { if ($_.Exception.Message -match 'No events') { 'Windows no registro cambios de clave en esos dias.' } else { "No se pudo leer (abra la Terminal como Administrador para ver esto): $($_.Exception.Message)" } }

if (-not $rotas) { Write-Host "`nNinguna clave esta rota. No se cambio nada." -ForegroundColor Green; return }
Write-Host "`nSe va a:" -ForegroundColor Yellow
foreach ($f in $rotas) { Write-Host "  - guardar otra vez la clave de $($redes[$f]) (la vieja queda como $f.viejo-<fecha>)" }
Write-Host "  - reiniciar la pagina TicoVibes Listas"
if ((Read-Host "Seguir? (S/N)") -notmatch '^[sS]') { Write-Host "No se hizo nada." -ForegroundColor Yellow; return }

$fecha = Get-Date -Format 'yyyyMMdd-HHmm'
function Guarda($f, $u, $s) { Copy-Item -LiteralPath (Join-Path $root $f) (Join-Path $root "$f.viejo-$fecha") -Force
  New-Object Management.Automation.PSCredential($u, $s) | Export-Clixml -LiteralPath (Join-Path $root $f)
  Write-Host "  Guardada: $($redes[$f])" -ForegroundColor Green }
function Plano($s) { (New-Object Management.Automation.PSCredential('x', $s)).GetNetworkCredential().Password }
function Codigo($e) { if ($e.Exception.Response) { [int]$e.Exception.Response.StatusCode } else { 0 } }

foreach ($f in $rotas) {
  Write-Host "`n--- $($redes[$f])" -ForegroundColor Cyan
  if ($f -eq 'prowlarr-cred.xml') {
    try { $k = ([xml][IO.File]::ReadAllText('C:\ProgramData\Prowlarr\config.xml')).Config.ApiKey } catch { $k = $null }
    if (-not $k) { Write-Host "  No pude leer C:\ProgramData\Prowlarr\config.xml. Corra esto en Terminal (Administrador)." -ForegroundColor Red; continue }
    try { Invoke-RestMethod 'http://127.0.0.1:9696/api/v1/indexer' -Headers @{ 'X-Api-Key' = $k } -TimeoutSec 10 | Out-Null } catch { Write-Host "  Prowlarr no acepto la clave ($($_.Exception.Message)). No se guardo." -ForegroundColor Red; continue }
    Guarda $f 'apikey' (ConvertTo-SecureString $k -AsPlainText -Force); $k = $null; continue }
  for ($i = 1; $i -le 3; $i++) {
    if ($f -eq 'amule-cred.xml') { $u = 'admin'; $s = Read-Host "  Clave de aMule (la que puso al instalarlo)" -AsSecureString }
    else { $u = Read-Host "  Usuario de $($redes[$f])"; $s = Read-Host "  Clave de $($redes[$f])" -AsSecureString }
    try {
      if ($f -eq 'slskd-cred.xml') { Invoke-RestMethod 'http://127.0.0.1:5030/api/v0/session' -Method Post -ContentType 'application/json' -Body (@{ username = $u; password = (Plano $s) } | ConvertTo-Json) -TimeoutSec 10 | Out-Null }
      elseif ($f -eq 'airdc-cred.xml') { Invoke-RestMethod 'http://127.0.0.1:5600/api/v1/system/stats' -Headers @{ Authorization = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("$u`:" + (Plano $s))) } -TimeoutSec 10 | Out-Null }
      else { Invoke-RestMethod 'http://127.0.0.1:4713/api/v1/auth/login?include_token=true' -Method Post -ContentType 'application/json' -Body (@{ password = (Plano $s) } | ConvertTo-Json) -TimeoutSec 10 | Out-Null }
      Guarda $f $u $s; break }
    catch { $c = Codigo $_
      if ($c -eq 401 -or $c -eq 403) { Write-Host "  Usuario o clave incorrectos. Pruebe otra vez ($i de 3)." -ForegroundColor Red }
      else { Write-Host "  No pude probarla ($($_.Exception.Message)). No se guardo; mande una captura." -ForegroundColor Red; break } } }
  $s = $null }

Write-Host "`n=== 3. Reinicio de la pagina" -ForegroundColor Cyan
Stop-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue
for ($i = 0; $i -lt 15 -and (Get-ScheduledTask -TaskName $n).State -eq 'Running'; $i++) { Start-Sleep 1 }
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | ? { $_.CommandLine -like '*soulseek-movil\servidor*.ps1*' } | % { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | ? { $_.CommandLine -like '*soulseek-movil\servidor.js*' } | % { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep 2
$ok = $false
for ($k = 1; $k -le 3 -and -not $ok; $k++) {
  if ((Get-ScheduledTask -TaskName $n).State -ne 'Running') { Start-ScheduledTask -TaskName $n }
  for ($t = 0; $t -lt 10 -and -not $ok; $t++) { Start-Sleep 2; try { $ok = (Invoke-WebRequest 'http://localhost:8765/' -UseBasicParsing -TimeoutSec 5).Content -match 'TicoVibes Listas' } catch {} } }
if ($ok) { Write-Host "LISTO - la pagina responde. Cierre y abra la app en el celular." -ForegroundColor Green }
else { Write-Host "La pagina todavia no responde. Mande captura de esto:" -ForegroundColor Red }
Get-Content -LiteralPath "$root\servidor.log" -Tail 6 -Encoding UTF8
}
