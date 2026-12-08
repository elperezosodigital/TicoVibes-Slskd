& {
# Pone en Prowlarr indexadores PUBLICOS (sin cuenta) que sirven para musica, y suma a qBittorrent sus buscadores oficiales.
# Si un sitio esta detras de Cloudflare, lo vuelve a probar con FlareSolverr (etiqueta "flaresolverr").
# No baja nada: cada descarga la sigue escogiendo usted en TicoVibes Listas.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Write-Host "Abra la Terminal como Administrador y vuelva a correrlo." -ForegroundColor Red; return }

$pw   = 'http://127.0.0.1:9696/api/v1'
$qb   = 'http://127.0.0.1:8095'
$fs   = 'http://127.0.0.1:8191'
$conf = 'C:\ProgramData\Prowlarr\config.xml'
# Nombre como sale en Prowlarr. Si no existe en esta version, se avisa y se sigue.
$quiero = 'Internet Archive', 'The Pirate Bay', 'Knaben', 'BitSearch', 'LimeTorrents', 'Torrent Downloads', 'TorrentsCSV', 'TorrentProject2', '1337x', 'TorrentGalaxyClone', 'Uindex', 'kickasstorrents.to', 'MagnetDL'
$qbBase = 'https://raw.githubusercontent.com/qbittorrent/search-plugins/master/nova3/engines'
$qbPlug = 'piratebay', 'limetorrents', 'solidtorrents', 'torlock', 'torrentproject', 'torrentscsv'

if (-not (Test-Path -LiteralPath $conf)) { Write-Host "No encontre $conf. Prowlarr no parece instalado." -ForegroundColor Red; return }
$key = ([xml][IO.File]::ReadAllText($conf)).Config.ApiKey
if (-not $key) { Write-Host "No encontre la clave de API en $conf. Mande una captura." -ForegroundColor Red; return }

# Llamada HTTP a Prowlarr: siempre devuelve el codigo y el texto de la respuesta (tambien en un error 400).
function Llamar($metodo, $ruta, $obj) {
  $rq = [Net.HttpWebRequest]::Create("$pw$ruta"); $rq.Method = $metodo; $rq.Headers.Add('X-Api-Key', $key); $rq.Timeout = 150000; $rq.ReadWriteTimeout = 150000
  if ($null -ne $obj) { $b = [Text.Encoding]::UTF8.GetBytes(($obj | ConvertTo-Json -Depth 20)); $rq.ContentType = 'application/json'; $rq.ContentLength = $b.Length; $s = $rq.GetRequestStream(); $s.Write($b, 0, $b.Length); $s.Close() }
  try { $rs = $rq.GetResponse() } catch [Net.WebException] { $rs = $_.Exception.Response; if (-not $rs) { return [pscustomobject]@{ code = 0; body = $_.Exception.Message; datos = $null } } }
  $t = (New-Object IO.StreamReader($rs.GetResponseStream())).ReadToEnd(); $c = [int]$rs.StatusCode; $rs.Close()
  $d = $null; if ($t) { try { $d = $t | ConvertFrom-Json } catch {} }
  [pscustomobject]@{ code = $c; body = $t; datos = $d }
}
# Lo que Prowlarr explica cuando rechaza algo
function Motivo($r) { $m = (@($r.datos) | ? { $_ -and $_.PSObject.Properties['errorMessage'] } | % { $_.errorMessage }) -join ' '; if (-not $m) { $m = "$($r.code) $($r.body)" }; if ($m.Length -gt 160) { $m = $m.Substring(0, 160) + '...' }; $m }
# Prowlarr no manda en el JSON las propiedades vacias: se ponen con Add-Member, nunca con '='
function Poner($obj, $nombre, $valor) { $obj | Add-Member -NotePropertyName $nombre -NotePropertyValue $valor -Force }

Write-Host "Se va a:" -ForegroundColor Yellow
Write-Host "  - agregar a Prowlarr, si existen y pasan su prueba, estos indexadores publicos (los que ya tenga no se tocan):"
Write-Host "      $($quiero -join ', ')"
Write-Host "  - si alguno esta bloqueado por Cloudflare, volverlo a probar con FlareSolverr (etiqueta 'flaresolverr')"
Write-Host "  - agregar a qBittorrent sus buscadores oficiales que falten: $($qbPlug -join ', ')"
Write-Host "  - hacer una busqueda de prueba ('Beethoven', Audio) en cada indexador nuevo"
Write-Host "  No se borra nada y no se baja ninguna cancion."
if ((Read-Host "Seguir? (S/N)") -notmatch '^[sS]') { Write-Host "No se hizo nada." -ForegroundColor Yellow; return }

# 1) Datos de Prowlarr. OJO: se guarda en variable y luego @(), nunca @(llamada): en PowerShell 5.1 eso mete toda la lista como un solo elemento.
$r = Llamar GET '/indexer/schema' $null; if ($r.code -ne 200) { Write-Host "Prowlarr no contesto ($($r.code)). Revise que este corriendo." -ForegroundColor Red; return }
$schema = $r.datos; $schema = @($schema)
$ya = (Llamar GET '/indexer' $null).datos; $ya = @($ya)
$perfiles = (Llamar GET '/appprofile' $null).datos; $perfiles = @($perfiles)
$perfil = if ($perfiles.Count) { [int]$perfiles[0].id } else { 1 }

# Etiqueta y proxy de FlareSolverr: se preparan solo si hacen falta
$script:tid = $null
function Preparar-FlareSolverr {
  if ($script:tid) { return $true }
  try { $x = Invoke-RestMethod "$fs/" -TimeoutSec 5; if ("$($x.msg)" -notmatch 'ready') { throw 'no' } } catch { Write-Host "    (FlareSolverr no esta corriendo en $fs; no se puede reintentar)" -ForegroundColor DarkGray; return $false }
  $tags = (Llamar GET '/tag' $null).datos; $tags = @($tags)
  $t = $tags | ? { $_.label -eq 'flaresolverr' } | select -First 1
  if (-not $t) { $t = (Llamar POST '/tag' ([pscustomobject]@{ label = 'flaresolverr' })).datos }
  $id = [int]$t.id
  $pxs = (Llamar GET '/indexerproxy' $null).datos; $pxs = @($pxs)
  $px = $pxs | ? { $_.implementation -eq 'FlareSolverr' } | select -First 1
  if ($px) {
    if (@($px.tags) -notcontains $id) { Poner $px 'tags' (@(@($px.tags) + $id) | ? { $null -ne $_ }); $rr = Llamar PUT "/indexerproxy/$($px.id)" $px; if ($rr.code -ge 300) { Write-Host "    x Prowlarr no acepto la etiqueta en su proxy FlareSolverr: $(Motivo $rr)" -ForegroundColor Yellow; return $false } }
    Write-Host "    Proxy FlareSolverr listo (el que ya tenia, con etiqueta 'flaresolverr')" -ForegroundColor Green
  } else {
    $sc = (Llamar GET '/indexerproxy/schema' $null).datos; $sc = @($sc)
    $px = $sc | ? { $_.implementation -eq 'FlareSolverr' } | select -First 1
    if (-not $px) { Write-Host "    Esta version de Prowlarr no trae el proxy FlareSolverr." -ForegroundColor Yellow; return $false }
    $px.PSObject.Properties.Remove('id'); Poner $px 'name' 'FlareSolverr'; Poner $px 'tags' @($id)
    foreach ($f in @($px.fields)) { if ($f.name -eq 'host') { Poner $f 'value' 'http://localhost:8191/' } }
    $rr = Llamar POST '/indexerproxy' $px
    if ($rr.code -ge 300) { Write-Host "    x Prowlarr no acepto el proxy FlareSolverr: $(Motivo $rr)" -ForegroundColor Yellow; return $false }
    Write-Host "    Proxy FlareSolverr agregado (etiqueta 'flaresolverr')" -ForegroundColor Green
  }
  $script:tid = $id; return $true
}

# 2) Indexadores
$nuevos = @(); $saltados = @()
Write-Host "`nIndexadores de Prowlarr:" -ForegroundColor Cyan
foreach ($n in $quiero) {
  $d = $schema | ? { $_.name -eq $n } | select -First 1
  if (-not $d) { Write-Host "  - $n : no existe en esta version de Prowlarr" -ForegroundColor DarkGray; continue }
  $esta = $ya | ? { ($d.definitionName -and $_.definitionName -eq $d.definitionName) -or $_.name -eq $d.name } | select -First 1
  if ($esta) { Write-Host "  = $n : ya estaba" -ForegroundColor Green; continue }
  $d.PSObject.Properties.Remove('id')
  Poner $d 'enable' $true; Poner $d 'appProfileId' $perfil; Poner $d 'priority' 25; Poner $d 'tags' @()
  foreach ($f in @($d.fields)) { if ($f.name -eq 'baseUrl' -and -not $f.value -and @($d.indexerUrls).Count) { Poner $f 'value' (@($d.indexerUrls)[0]) } }
  $r = Llamar POST '/indexer' $d
  if ($r.code -ge 300 -and (Motivo $r) -match 'cloudflare|flaresolverr') {
    Write-Host "  ~ $n : bloqueado por Cloudflare, se reintenta con FlareSolverr..." -ForegroundColor DarkYellow
    if (Preparar-FlareSolverr) { Poner $d 'tags' @($script:tid); $r = Llamar POST '/indexer' $d }
  }
  if ($r.code -lt 300) { Write-Host "  + $n : agregado y probado$(if (@($d.tags).Count) { ' (con FlareSolverr)' })" -ForegroundColor Green; $nuevos += $r.datos }
  else { Write-Host "  x $n : no se agrego ($(Motivo $r))" -ForegroundColor Yellow; $saltados += $n }
}

# 3) Busqueda de prueba
if ($nuevos.Count) {
  Write-Host "`nBusqueda de prueba 'Beethoven' (Audio):" -ForegroundColor Cyan
  foreach ($i in $nuevos) {
    $r = Llamar GET "/search?query=Beethoven&type=search&categories=3000&limit=100&indexerIds=$($i.id)" $null
    if ($r.code -eq 200) { $res = $r.datos; $c = @(@($res) | ? { $_ -and $_.protocol -eq 'torrent' }).Count; Write-Host ("  {0,-22} {1} resultados" -f $i.name, $c) -ForegroundColor $(if ($c) { 'Green' } else { 'Yellow' }) }
    else { Write-Host ("  {0,-22} fallo ({1})" -f $i.name, (Motivo $r)) -ForegroundColor Yellow }
  }
}

# 4) qBittorrent
Write-Host "`nBuscadores de qBittorrent:" -ForegroundColor Cyan
try {
  $pl = Invoke-RestMethod "$qb/api/v2/search/plugins" -TimeoutSec 15; $pl = @($pl)
  $falta = @($qbPlug | ? { @($pl | % { $_.name }) -notcontains $_ })
  if ($falta.Count) { Invoke-RestMethod "$qb/api/v2/search/installPlugin" -Method Post -Body @{ sources = (($falta | % { "$qbBase/$_.py" }) -join '|') } -TimeoutSec 60 | Out-Null; Start-Sleep 15; $pl = Invoke-RestMethod "$qb/api/v2/search/plugins" -TimeoutSec 15; $pl = @($pl) }
  foreach ($p in $qbPlug) { $x = $pl | ? { $_.name -eq $p } | select -First 1
    if ($x) { if (-not $x.enabled) { Invoke-RestMethod "$qb/api/v2/search/enablePlugin" -Method Post -Body @{ names = $p; enable = 'true' } -TimeoutSec 15 | Out-Null }; Write-Host "  + $p" -ForegroundColor Green }
    else { Write-Host "  x $p : no quedo instalado (revise que Python este instalado y que qBittorrent este abierto)" -ForegroundColor Yellow } }
} catch { Write-Host "  qBittorrent no contesto en $qb ($($_.Exception.Message)). Abra qBittorrent y vuelva a correr esto." -ForegroundColor Yellow }

$key = $null
Write-Host "`nLISTO. Ya puede buscar en TicoVibes Listas con Prowlarr y Torrents." -ForegroundColor Green
if ($saltados.Count) { Write-Host "No se agregaron: $($saltados -join ', ') (arriba dice por que)." -ForegroundColor Yellow }
Write-Host "Use solo musica que tenga derecho a bajar." -ForegroundColor Yellow
}
