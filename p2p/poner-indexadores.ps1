& {
# Pone en Prowlarr indexadores PUBLICOS (sin cuenta) que sirven para musica, y suma a qBittorrent sus buscadores oficiales.
# No baja nada: solo deja listas las fuentes de busqueda. Cada descarga la sigue escogiendo usted en TicoVibes Listas.
# Si un indexador no pasa la prueba de Prowlarr (por ejemplo porque necesita FlareSolverr para Cloudflare), se salta y se dice.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Write-Host "Abra la Terminal como Administrador y vuelva a correrlo." -ForegroundColor Red; return }

$pw   = 'http://127.0.0.1:9696'
$qb   = 'http://127.0.0.1:8095'
$conf = 'C:\ProgramData\Prowlarr\config.xml'
# Nombre como sale en Prowlarr (se busca sin importar mayusculas). Si no existe en esta version, se avisa y se sigue.
$quiero = 'Internet Archive', 'The Pirate Bay', 'Knaben', 'BitSearch', 'LimeTorrents', 'Torrent Downloads', 'TorrentsCSV', 'TorrentProject2', '1337x', 'TorrentGalaxyClone', 'Uindex', 'kickasstorrents.to', 'MagnetDL'
$qbBase = 'https://raw.githubusercontent.com/qbittorrent/search-plugins/master/nova3/engines'
$qbPlug = 'piratebay', 'limetorrents', 'solidtorrents', 'torlock', 'torrentproject', 'torrentscsv'

if (-not (Test-Path -LiteralPath $conf)) { Write-Host "No encontre $conf. Prowlarr no parece instalado." -ForegroundColor Red; return }
$key = ([xml][IO.File]::ReadAllText($conf)).Config.ApiKey
if (-not $key) { Write-Host "No encontre la clave de API en $conf. Mande una captura." -ForegroundColor Red; return }
$h = @{ 'X-Api-Key' = $key }

Write-Host "Se va a:" -ForegroundColor Yellow
Write-Host "  - agregar a Prowlarr, si existen y pasan su prueba, estos indexadores publicos:"
Write-Host "      $($quiero -join ', ')"
Write-Host "  - agregar a qBittorrent sus buscadores oficiales: $($qbPlug -join ', ')"
Write-Host "  - hacer una busqueda de prueba ('Beethoven', categoria Audio) en cada indexador nuevo"
Write-Host "  No se borra nada y no se baja ninguna cancion."
if ((Read-Host "Seguir? (S/N)") -notmatch '^[sS]') { Write-Host "No se hizo nada." -ForegroundColor Yellow; return }

# 1) Prowlarr
try { $schema = @(Invoke-RestMethod "$pw/api/v1/indexer/schema" -Headers $h -TimeoutSec 60) } catch { Write-Host "Prowlarr no contesto en $pw ($($_.Exception.Message))." -ForegroundColor Red; return }
$ya      = @(Invoke-RestMethod "$pw/api/v1/indexer" -Headers $h -TimeoutSec 30)
$perfil  = @(Invoke-RestMethod "$pw/api/v1/appprofile" -Headers $h -TimeoutSec 30)[0].id
if (-not $perfil) { $perfil = 1 }
function Poner($obj, $nombre, $valor) { $obj | Add-Member -NotePropertyName $nombre -NotePropertyValue $valor -Force }
# Prowlarr no manda en el JSON las propiedades vacias (null): por eso se ponen con Add-Member y no con '='
$nuevos = @(); $saltados = @()
Write-Host "`nIndexadores de Prowlarr:" -ForegroundColor Cyan
foreach ($n in $quiero) {
  $d = $schema | ? { $_.name -eq $n } | select -First 1
  if (-not $d) { Write-Host "  - $n : no existe en esta version de Prowlarr" -ForegroundColor DarkGray; continue }
  $esta = $ya | ? { $_.name -eq $d.name -or ($d.definitionName -and $_.definitionName -eq $d.definitionName) } | select -First 1
  if ($esta) { Write-Host "  = $n : ya estaba" -ForegroundColor Green; $nuevos += $esta; continue }
  if ($d.privacy -and $d.privacy -ne 'public') { Write-Host "  - $n : pide cuenta, se salta" -ForegroundColor DarkGray; continue }
  Poner $d 'enable' $true; Poner $d 'appProfileId' $perfil; Poner $d 'priority' 25
  $d.PSObject.Properties.Remove('id')
  foreach ($f in @($d.fields)) { if ($f.name -eq 'baseUrl' -and -not $f.value -and @($d.indexerUrls).Count) { Poner $f 'value' (@($d.indexerUrls)[0]) } }
  $cuerpo = [Text.Encoding]::UTF8.GetBytes(($d | ConvertTo-Json -Depth 20))
  try {
    $r = Invoke-RestMethod "$pw/api/v1/indexer" -Method Post -Headers $h -ContentType 'application/json' -Body $cuerpo -TimeoutSec 120
    Write-Host "  + $n : agregado y probado" -ForegroundColor Green; $nuevos += $r
  } catch {
    $m = "$($_.ErrorDetails.Message)"; if (-not $m) { $m = $_.Exception.Message }
    $txt = $m; try { $t = (@($m | ConvertFrom-Json) | % { $_.errorMessage }) -join ' '; if ($t) { $txt = $t } } catch {}
    if ($txt -match 'Cloudflare|FlareSolverr|CloudFlare') { $txt = 'necesita FlareSolverr (Cloudflare)' }
    if ($txt.Length -gt 140) { $txt = $txt.Substring(0, 140) + '...' }
    Write-Host "  x $n : no paso la prueba, se salta ($txt)" -ForegroundColor Yellow; $saltados += $n
  }
}

# 2) Busqueda de prueba
if ($nuevos.Count) {
  Write-Host "`nBusqueda de prueba 'Beethoven' (Audio):" -ForegroundColor Cyan
  foreach ($i in $nuevos) {
    try { $res = @(Invoke-RestMethod "$pw/api/v1/search?query=Beethoven&type=search&categories=3000&limit=100&indexerIds=$($i.id)" -Headers $h -TimeoutSec 100)
          $c = @($res | ? { $_.protocol -eq 'torrent' }).Count
          Write-Host ("  {0,-22} {1} resultados" -f $i.name, $c) -ForegroundColor $(if ($c) { 'Green' } else { 'Yellow' }) }
    catch { Write-Host ("  {0,-22} fallo ({1})" -f $i.name, $_.Exception.Message) -ForegroundColor Yellow }
  }
}

# 3) qBittorrent
Write-Host "`nBuscadores de qBittorrent:" -ForegroundColor Cyan
try {
  $tiene = @(Invoke-RestMethod "$qb/api/v2/search/plugins" -TimeoutSec 15) | % { $_.name }
  $falta = @($qbPlug | ? { $tiene -notcontains $_ })
  if ($falta.Count) {
    Invoke-RestMethod "$qb/api/v2/search/installPlugin" -Method Post -Body @{ sources = (($falta | % { "$qbBase/$_.py" }) -join '|') } -TimeoutSec 60 | Out-Null
    Start-Sleep 15
  }
  $pl = @(Invoke-RestMethod "$qb/api/v2/search/plugins" -TimeoutSec 15)
  foreach ($p in $qbPlug) { $x = $pl | ? { $_.name -eq $p }
    if ($x) { if (-not $x.enabled) { Invoke-RestMethod "$qb/api/v2/search/enablePlugin" -Method Post -Body @{ names = $p; enable = 'true' } -TimeoutSec 15 | Out-Null }
              Write-Host "  + $p" -ForegroundColor Green }
    else { Write-Host "  x $p : no quedo instalado (revise que Python este instalado y que qBittorrent este abierto)" -ForegroundColor Yellow } }
} catch { Write-Host "  qBittorrent no contesto en $qb ($($_.Exception.Message)). Abra qBittorrent y vuelva a correr esto." -ForegroundColor Yellow }

$key = $null; $h = $null
Write-Host "`nLISTO. Ya puede buscar en TicoVibes Listas con Prowlarr y Torrents." -ForegroundColor Green
if ($saltados.Count) { Write-Host "Se saltaron: $($saltados -join ', '). Mande una captura si quiere alguno." -ForegroundColor Yellow }
Write-Host "Use solo musica que tenga derecho a bajar." -ForegroundColor Yellow
}
