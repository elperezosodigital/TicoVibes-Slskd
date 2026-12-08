# TicoVibes Listas - servidor de la pagina para el celular.
# Sirve la pagina, lee la biblioteca y las listas, y pasa a slskd SOLO busquedas y descargas que usted pide desde la pagina.
$ErrorActionPreference = 'Stop'
$root   = 'C:\TicoVibes\recursos\soulseek-movil'
$www    = "$root\www"
$listas = 'C:\TicoVibes\recursos\listas'
$music  = 'C:\TicoVibes\recursos\Music'
$slskd  = 'http://localhost:5030'
$port   = 8765
$cred   = Import-Clixml "$root\slskd-cred.xml"
$utf8   = New-Object Text.UTF8Encoding($false)
[Net.ServicePointManager]::DefaultConnectionLimit = 20
[IO.Directory]::CreateDirectory($listas) | Out-Null
$script:n = 0; $script:token = $null; $script:lib = $null; $script:libT = [datetime]::MinValue

function Log($m) { try { Add-Content -LiteralPath "$root\servidor.log" -Value ("{0:yyyy-MM-dd HH:mm:ss} {1}" -f (Get-Date), $m) -Encoding UTF8 } catch {} }

function Login {
  $b = @{ username = $cred.UserName; password = $cred.GetNetworkCredential().Password } | ConvertTo-Json
  $r = Invoke-RestMethod "$slskd/api/v0/session" -Method Post -Body $b -ContentType 'application/json'
  $script:token = $r.token }

function Slskd([string]$method, [string]$pathq, [byte[]]$body) {
  for ($i = 0; $i -lt 2; $i++) {
    try {
      if (-not $script:token) { Login }
      $req = [Net.HttpWebRequest]::Create("$slskd$pathq")
      $req.Method = $method; $req.Headers.Add('Authorization', "Bearer $($script:token)"); $req.Accept = 'application/json'; $req.Timeout = 15000; $req.ReadWriteTimeout = 15000; $req.KeepAlive = $false
      if ($body -and $body.Length) { $req.ContentType = 'application/json'; $req.ContentLength = $body.Length; $s = $req.GetRequestStream(); $s.Write($body, 0, $body.Length); $s.Close() }
      $resp = $req.GetResponse()
    } catch [Net.WebException] {
      $resp = $_.Exception.Response
      if ($resp -and [int]$resp.StatusCode -eq 401 -and $i -eq 0) { $script:token = $null; $resp.Close(); continue }
      if (-not $resp) { return @{ code = 502; bytes = $utf8.GetBytes('{"error":"slskd no responde"}') } }
    } catch { return @{ code = 502; bytes = $utf8.GetBytes('{"error":"no se pudo entrar a slskd"}') } }
    $ms = New-Object IO.MemoryStream; $rs = $resp.GetResponseStream(); $rs.CopyTo($ms); $rs.Close(); $code = [int]$resp.StatusCode; $resp.Close()
    return @{ code = $code; bytes = $ms.ToArray() } }
  return @{ code = 401; bytes = $utf8.GetBytes('{"error":"slskd rechazo el usuario"}') } }

function Biblioteca {
  if (((Get-Date) - $script:libT).TotalSeconds -gt 60 -or -not $script:lib) {
    $ext = '.flac', '.mp3', '.m4a', '.wav', '.aac', '.ogg', '.opus', '.aiff'
    $items = foreach ($f in (Get-ChildItem -LiteralPath $music -Recurse -File | ? { $ext -contains $_.Extension.ToLower() })) {
      $rel = $f.FullName.Substring($music.Length + 1)
      [pscustomobject]@{ a = $rel.Split('\')[0]; t = ($f.BaseName -replace '^\d{1,2}(-\d{1,2})? - ', '') } }
    $script:lib = $utf8.GetBytes((ConvertTo-Json @($items) -Compress)); $script:libT = Get-Date }
  return $script:lib }

function Send($ctx, [int]$code, [string]$type, [byte[]]$bytes) {
  $r = $ctx.Response; $r.StatusCode = $code; $r.ContentType = $type; $r.Headers.Add('Cache-Control', 'no-store')
  if ($bytes) { $r.ContentLength64 = $bytes.Length; $r.OutputStream.Write($bytes, 0, $bytes.Length) }
  $r.OutputStream.Close() }
function SendJson($ctx, [int]$code, $obj) { Send $ctx $code 'application/json; charset=utf-8' $utf8.GetBytes((ConvertTo-Json $obj -Compress -Depth 5)) }

function ReadBody($ctx) { $ms = New-Object IO.MemoryStream; $ctx.Request.InputStream.CopyTo($ms); return $ms.ToArray() }

$apiOk = '^/api/v0/(searches(/[0-9a-fA-F-]{36}(/responses)?)?|transfers/downloads(/[^/]+)?)$'
$static = @{ '/' = 'index.html'; '/index.html' = 'index.html'; '/manifest.json' = 'manifest.json'; '/icon.png' = 'icon.png'; '/icon-512.png' = 'icon-512.png' }
$types  = @{ '.html' = 'text/html; charset=utf-8'; '.json' = 'application/json; charset=utf-8'; '.png' = 'image/png' }

$h = New-Object Net.HttpListener
$h.Prefixes.Add("http://+:$port/")
$h.Start(); Log "Servidor iniciado en el puerto $port"
while ($h.IsListening) {
  $ctx = $h.GetContext()
  $script:n++; if ($script:n % 200 -eq 0) { Log "Atendidas $($script:n) peticiones" }
  try {
    $req = $ctx.Request; $path = $req.Url.AbsolutePath; $m = $req.HttpMethod
    if ($m -eq 'DELETE' -and $path -match '^/api/v0/transfers/downloads/[^/]+/[0-9a-fA-F-]{36}$') {
      # Quitar de la lista una descarga fallida para poder pedirla de nuevo (no borra archivos)
      $r = Slskd 'DELETE' ($path + '?remove=true') $null
      Send $ctx $r.code 'application/json; charset=utf-8' $r.bytes
    } elseif ($path -match $apiOk -and ($m -eq 'GET' -or $m -eq 'POST')) {
      # Solo busquedas y descargas pedidas desde la pagina; nada mas de slskd queda expuesto
      if ($path -eq '/api/v0/transfers/downloads' -and $m -ne 'GET') { SendJson $ctx 405 @{ error = 'no permitido' }; continue }
      $body = if ($m -eq 'POST') { ReadBody $ctx } else { $null }
      $r = Slskd $m ($path + $req.Url.Query) $body
      Send $ctx $r.code 'application/json; charset=utf-8' $r.bytes
    } elseif ($path -eq '/lib' -and $m -eq 'GET') {
      Send $ctx 200 'application/json; charset=utf-8' (Biblioteca)
    } elseif ($path -eq '/listas' -and $m -eq 'GET') {
      SendJson $ctx 200 @(Get-ChildItem -LiteralPath $listas -File | ? { $_.Extension -eq '.json' } | Sort-Object Name | % { $_.BaseName })
    } elseif ($path -like '/listas/*') {
      $name = [uri]::UnescapeDataString($path.Substring(8))
      if ($name -notmatch '^[\p{L}\p{N} _-]{1,60}$') { SendJson $ctx 400 @{ error = 'nombre no valido' }; continue }
      $file = Join-Path $listas "$name.json"
      if ($m -eq 'GET') {
        if (Test-Path -LiteralPath $file) { Send $ctx 200 'application/json; charset=utf-8' ([IO.File]::ReadAllBytes($file)) } else { SendJson $ctx 404 @{ error = 'no existe' } }
      } elseif ($m -eq 'POST') {
        $b = ReadBody $ctx
        if ($b.Length -gt 2MB) { SendJson $ctx 413 @{ error = 'muy grande' }; continue }
        $arr = ConvertFrom-Json $utf8.GetString($b)
        $items = @(foreach ($x in $arr) { if ($x.t) { [pscustomobject]@{ t = [string]$x.t; a = [string]$x.a } } })
        [IO.File]::WriteAllText($file, (ConvertTo-Json $items -Compress), $utf8); Log "Lista guardada: $name ($($items.Count))"
        SendJson $ctx 200 @{ ok = $true; canciones = $items.Count }
      } else { SendJson $ctx 405 @{ error = 'no permitido' } }
    } elseif ($m -eq 'GET' -and $static.ContainsKey($path)) {
      $f = Join-Path $www $static[$path]; Send $ctx 200 $types[[IO.Path]::GetExtension($f)] ([IO.File]::ReadAllBytes($f))
    } else { SendJson $ctx 404 @{ error = 'no existe' } }
  } catch {
    Log "Error: $($_.Exception.Message)"
    try { SendJson $ctx 500 @{ error = 'error interno' } } catch {}
  }
}
