# TicoVibes Listas - arranque de la pagina para el celular (puerto 8765).
# La tarea "TicoVibes Listas" y el vigilante siguen llamando a este archivo, como antes.
# Este archivo solo: 1) lee la clave guardada de slskd, 2) arranca servidor.js con Node, 3) si Node se cierra, lo vuelve a abrir.
# Si en el server no hay Node, usa el servidor viejo en PowerShell (servidor-ps.ps1).
$ErrorActionPreference = 'Stop'
$root = 'C:\TicoVibes\recursos\soulseek-movil'
function Log($m) { try { Add-Content -LiteralPath "$root\servidor.log" -Value ("{0:yyyy-MM-dd HH:mm:ss} {1}" -f (Get-Date), $m) -Encoding UTF8 } catch {} }

$node = $null
$c = Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1
if ($c) { $node = $c.Source }
if (-not $node) {
  foreach ($x in "$env:ProgramFiles\nodejs\node.exe", "${env:ProgramFiles(x86)}\nodejs\node.exe", "$env:LOCALAPPDATA\Programs\nodejs\node.exe") {
    if ($x -and (Test-Path -LiteralPath $x)) { $node = $x; break } } }
if (-not $node -or -not (Test-Path -LiteralPath "$root\servidor.js")) {
  Log 'No encontre Node o servidor.js; arranco el servidor de respaldo en PowerShell'
  & "$root\servidor-ps.ps1"; exit $LASTEXITCODE }

# Si Windows ya no puede abrir la clave guardada (por ejemplo, despues de que le cambian la clave al usuario),
# la pagina igual arranca: solo Soulseek queda sin entrar, y el registro dice que hay que correr guardar-claves.ps1.
try { $cred = Import-Clixml "$root\slskd-cred.xml"; $env:TV_SLSKD_USER = $cred.UserName; $env:TV_SLSKD_PASS = $cred.GetNetworkCredential().Password }
catch { Log "No pude leer slskd-cred.xml ($($_.Exception.Message)). La pagina arranca sin Soulseek; corra guardar-claves.ps1 para guardar la clave otra vez" }
# Otras redes (opcional): si no estan instaladas, la pagina sigue igual
foreach ($x in @(@{ f = 'airdc-cred.xml'; u = 'TV_AIRDC_USER'; p = 'TV_AIRDC_PASS' }, @{ f = 'amule-cred.xml'; u = ''; p = 'TV_AMULE_PASS' }, @{ f = 'prowlarr-cred.xml'; u = ''; p = 'TV_PROWLARR_KEY' })) {
  $f = Join-Path $root $x.f
  if (Test-Path -LiteralPath $f) {
    try { $c = Import-Clixml $f; if ($x.u) { Set-Item -Path "env:$($x.u)" -Value $c.UserName }; Set-Item -Path "env:$($x.p)" -Value $c.GetNetworkCredential().Password }
    catch { Log "No pude leer $($x.f): $($_.Exception.Message). Corra guardar-claves.ps1" } } }
$env:TV_PADRE = "$PID"
$rapidas = 0
while ($true) {
  $t0 = Get-Date
  & $node "$root\servidor.js"
  $code = $LASTEXITCODE
  if (((Get-Date) - $t0).TotalSeconds -lt 30) { $rapidas++ } else { $rapidas = 0 }
  Log "Node se cerro (codigo $code); se vuelve a abrir"
  Start-Sleep -Seconds ([Math]::Min(3 * [Math]::Max($rapidas, 1), 60))
}
