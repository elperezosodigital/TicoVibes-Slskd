& {
# SOLO LECTURA: revisa por que Prowlarr rechaza (400) los indexadores que arma poner-indexadores.ps1.
# No guarda ni cambia nada en Prowlarr: usa /indexer/test, que prueba sin guardar.
# Deja un resumen (sin claves) en C:\TicoVibes\recursos\prowlarr-diag.json
$ErrorActionPreference = 'Stop'
$pw   = 'http://127.0.0.1:9696/api/v1'
$conf = 'C:\ProgramData\Prowlarr\config.xml'
$sale = 'C:\TicoVibes\recursos\prowlarr-diag.json'
$key = ([xml][IO.File]::ReadAllText($conf)).Config.ApiKey
if (-not $key) { Write-Host "No encontre la clave de API en $conf." -ForegroundColor Red; return }

# Llamada HTTP que siempre devuelve codigo y texto de la respuesta (tambien en error 400)
function Llamar($metodo, $ruta, $json) {
  $rq = [Net.HttpWebRequest]::Create("$pw$ruta"); $rq.Method = $metodo; $rq.Headers.Add('X-Api-Key', $key); $rq.Timeout = 120000
  if ($json) { $b = [Text.Encoding]::UTF8.GetBytes($json); $rq.ContentType = 'application/json'; $rq.ContentLength = $b.Length; $s = $rq.GetRequestStream(); $s.Write($b, 0, $b.Length); $s.Close() }
  try { $rs = $rq.GetResponse() } catch [Net.WebException] { $rs = $_.Exception.Response; if (-not $rs) { return @{ code = 0; body = $_.Exception.Message } } }
  $t = (New-Object IO.StreamReader($rs.GetResponseStream())).ReadToEnd(); $c = [int]$rs.StatusCode; $rs.Close()
  @{ code = $c; body = $t }
}
function Limpio($ix) { # quita valores de campos que podrian ser claves
  $o = $ix | ConvertTo-Json -Depth 20 | ConvertFrom-Json
  foreach ($f in @($o.fields)) { if ($f.name -match 'key|pass|cookie|token|user|secret') { $f | Add-Member -NotePropertyName value -NotePropertyValue '(oculto)' -Force } }
  $o
}
function Poner($obj, $nombre, $valor) { $obj | Add-Member -NotePropertyName $nombre -NotePropertyValue $valor -Force }

$ya     = (Llamar GET '/indexer').body | ConvertFrom-Json
$schema = (Llamar GET '/indexer/schema').body | ConvertFrom-Json
$perfil = @((Llamar GET '/appprofile').body | ConvertFrom-Json)[0].id

Write-Host "`nIndexadores que ya tiene (los que funcionan):" -ForegroundColor Cyan
foreach ($i in @($ya)) {
  $vals = (@($i.fields) | ? { $_.PSObject.Properties['value'] -and $_.name -notmatch 'key|pass|cookie|token|user|secret' } | % { "$($_.name)=$($_.value)" }) -join '; '
  Write-Host ("  {0} | impl={1} def={2} perfil={3} prio={4} tags={5} | {6}" -f $i.name, $i.implementation, $i.definitionName, $i.appProfileId, $i.priority, (@($i.tags) -join ','), $vals)
}

$prueba = @()
foreach ($n in 'Internet Archive', 'LimeTorrents') {
  $d = @($schema) | ? { $_.name -eq $n } | select -First 1
  if (-not $d) { continue }
  Poner $d 'enable' $true; Poner $d 'appProfileId' $perfil; Poner $d 'priority' 25
  $d.PSObject.Properties.Remove('id')
  foreach ($f in @($d.fields)) { if ($f.name -eq 'baseUrl' -and -not $f.value -and @($d.indexerUrls).Count) { Poner $f 'value' (@($d.indexerUrls)[0]) } }
  $json = $d | ConvertTo-Json -Depth 20
  $r = Llamar POST '/indexer/test' $json
  $vals = (@($d.fields) | ? { $_.PSObject.Properties['value'] } | % { "$($_.name)=$($_.value)" }) -join '; '
  Write-Host "`nPrueba (sin guardar) de '$n':" -ForegroundColor Cyan
  Write-Host "  Lo que manda el script: impl=$($d.implementation) def=$($d.definitionName) perfil=$($d.appProfileId) | $vals"
  Write-Host "  Respuesta de Prowlarr: $($r.code)" -ForegroundColor $(if ($r.code -lt 300) { 'Green' } else { 'Yellow' })
  $txt = $r.body; if ($txt.Length -gt 700) { $txt = $txt.Substring(0, 700) + '...' }
  Write-Host "  $txt"
  $prueba += [pscustomobject]@{ nombre = $n; enviado = ($json | ConvertFrom-Json); codigo = $r.code; respuesta = $r.body }
}

$out = [pscustomobject]@{ fecha = (Get-Date).ToString('s'); funcionan = @(@($ya) | % { Limpio $_ }); pruebas = $prueba }
[IO.Directory]::CreateDirectory((Split-Path $sale)) | Out-Null
[IO.File]::WriteAllText($sale, ($out | ConvertTo-Json -Depth 25), [Text.Encoding]::UTF8)
$key = $null
Write-Host "`nListo. No se cambio nada. Resumen guardado en $sale" -ForegroundColor Green
Write-Host "Mandeme captura de todo lo de arriba." -ForegroundColor Yellow
}
