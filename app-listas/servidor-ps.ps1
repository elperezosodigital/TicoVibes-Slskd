# TicoVibes Listas - servidor de RESPALDO en PowerShell (solo se usa si en el server no hay Node).
# El servidor normal es servidor.js; servidor.ps1 decide cual arrancar.
# Sirve la pagina, lee la biblioteca y las listas, y pasa a slskd SOLO busquedas y descargas que usted pide desde la pagina.
# Atiende una peticion a la vez. Para que muchas busquedas no lo traben:
#  - toda llamada a slskd tiene un tiempo maximo (10 s), incluido el inicio de sesion;
#  - si llegan demasiadas busquedas nuevas juntas, contesta "espere" (429) y la pagina las reintenta en orden;
#  - un error en una peticion nunca apaga el servidor, y si la escucha falla se vuelve a abrir sola.
$ErrorActionPreference = 'Stop'
$root   = 'C:\TicoVibes\recursos\soulseek-movil'
$www    = "$root\www"
$listas = 'C:\TicoVibes\recursos\listas'
$music  = 'C:\TicoVibes\recursos\Music'
$slskd  = 'http://localhost:5030'
$port   = 8765
$espera = 10000            # milisegundos maximos para cada llamada a slskd
$maxBusq = 6; $ventana = 10 # como mucho 6 busquedas nuevas cada 10 segundos
$cred   = Import-Clixml "$root\slskd-cred.xml"
$utf8   = New-Object Text.UTF8Encoding($false)
[IO.Directory]::CreateDirectory($listas) | Out-Null
$script:n = 0; $script:token = $null; $script:lib = $null; $script:libT = [datetime]::MinValue
$script:busq = New-Object 'System.Collections.Generic.Queue[datetime]'

function Log($m) { try { Add-Content -LiteralPath "$root\servidor.log" -Value ("{0:yyyy-MM-dd HH:mm:ss} {1}" -f (Get-Date), $m) -Encoding UTF8 } catch {} }

function Login {
  $b = @{ username = $cred.UserName; password = $cred.GetNetworkCredential().Password } | ConvertTo-Json
  $r = Invoke-RestMethod "$slskd/api/v0/session" -Method Post -Body $b -ContentType 'application/json' -TimeoutSec ([int]($espera / 1000))
  $script:token = $r.token }

function Slskd([string]$method, [string]$pathq, [byte[]]$body) {
  for ($i = 0; $i -lt 2; $i++) {
    $resp = $null
    try {
      if (-not $script:token) { Login }
      $req = [Net.HttpWebRequest]::Create("$slskd$pathq")
      $req.Method = $method; $req.Headers.Add('Authorization', "Bearer $($script:token)"); $req.Accept = 'application/json'
      $req.Timeout = $espera; $req.ReadWriteTimeout = $espera; $req.KeepAlive = $true
      if ($body -and $body.Length) { $req.ContentType = 'application/json; charset=utf-8'; $req.ContentLength = $body.Length; $s = $req.GetRequestStream(); $s.Write($body, 0, $body.Length); $s.Close() }
      $resp = $req.GetResponse()
    } catch [Net.WebException] {
      $resp = $_.Exception.Response
      if ($resp -and [int]$resp.StatusCode -eq 401 -and $i -eq 0) { $script:token = $null; $resp.Close(); continue }
      if (-not $resp) { return @{ code = 502; bytes = $utf8.GetBytes('{"error":"slskd no responde"}') } }
    } catch { $script:token = $null; return @{ code = 502; bytes = $utf8.GetBytes('{"error":"no se pudo entrar a slskd"}') } }
    try {
      $ms = New-Object IO.MemoryStream; $rs = $resp.GetResponseStream(); $buf = New-Object byte[] 65536
      try { while (($k = $rs.Read($buf, 0, $buf.Length)) -gt 0) { if ($ms.Length + $k -gt 32MB) { throw 'Respuesta demasiado grande' }; $ms.Write($buf, 0, $k) } } finally { $rs.Close() }
      return @{ code = [int]$resp.StatusCode; bytes = $ms.ToArray() }
    } catch { return @{ code = 502; bytes = $utf8.GetBytes('{"error":"slskd tardo demasiado"}') } }
    finally { try { $resp.Close() } catch {} } }
  return @{ code = 401; bytes = $utf8.GetBytes('{"error":"slskd rechazo el usuario"}') } }

# Deja pasar una busqueda nueva solo si en los ultimos $ventana segundos hubo menos de $maxBusq
function PuedeBuscar {
  $lim = (Get-Date).AddSeconds(-$ventana)
  while ($script:busq.Count -gt 0 -and $script:busq.Peek() -lt $lim) { [void]$script:busq.Dequeue() }
  if ($script:busq.Count -ge $maxBusq) { return $false }
  $script:busq.Enqueue((Get-Date)); return $true }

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
  $r.Headers['X-Content-Type-Options'] = 'nosniff'
  $r.Headers['X-Frame-Options'] = 'DENY'
  $r.Headers['Referrer-Policy'] = 'no-referrer'
  $r.Headers['Cross-Origin-Resource-Policy'] = 'same-origin'
  $r.Headers['Content-Security-Policy'] = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
  if ($bytes) { $r.ContentLength64 = $bytes.Length; $r.OutputStream.Write($bytes, 0, $bytes.Length) }
  $r.OutputStream.Close() }
function SendJson($ctx, [int]$code, $obj) { Send $ctx $code 'application/json; charset=utf-8' $utf8.GetBytes((ConvertTo-Json $obj -Compress -Depth 5)) }

# Lee el cuerpo, con tope de tamano para que nadie llene la memoria
function ReadBody($ctx, [long]$max = 2MB) {
  if ($ctx.Request.ContentLength64 -gt $max) { return $null }
  $ms = New-Object IO.MemoryStream; $buf = New-Object byte[] 65536; $in = $ctx.Request.InputStream
  while (($k = $in.Read($buf, 0, $buf.Length)) -gt 0) { $ms.Write($buf, 0, $k); if ($ms.Length -gt $max) { return $null } }
  return $ms.ToArray() }

$apiOk = '^/api/v0/(searches(/[0-9a-fA-F-]{36}(/responses)?)?|transfers/downloads(/[^/]+)?)$'
$static = @{ '/' = 'index.html'; '/index.html' = 'index.html'; '/manifest.json' = 'manifest.json'; '/icon.png' = 'icon.png'; '/icon-512.png' = 'icon-512.png' }
$types  = @{ '.html' = 'text/html; charset=utf-8'; '.json' = 'application/json; charset=utf-8'; '.png' = 'image/png' }

# Mismo limite de red privada del servidor Node. No se confia en cabeceras de un proxy remoto.
function IPPrivada([string]$h) {
  $ip = $null
  if (-not [Net.IPAddress]::TryParse($h, [ref]$ip)) { return $false }
  if ($ip.IsIPv4MappedToIPv6) { $ip = $ip.MapToIPv4() }
  if ([Net.IPAddress]::IsLoopback($ip)) { return $true }
  $b = $ip.GetAddressBytes()
  if ($b.Length -eq 4) {
    return ($b[0] -eq 10 -or ($b[0] -eq 192 -and $b[1] -eq 168) -or ($b[0] -eq 172 -and $b[1] -ge 16 -and $b[1] -le 31) -or ($b[0] -eq 100 -and $b[1] -ge 64 -and $b[1] -le 127) -or ($b[0] -eq 169 -and $b[1] -eq 254))
  }
  return ($ip.IsIPv6LinkLocal -or ($b[0] -band 254) -eq 252)
}
function HostPrivado([string]$h, [bool]$proxy) {
  $h = $h.Trim('[',']').TrimEnd('.').ToLowerInvariant()
  $pc = [Net.Dns]::GetHostName().ToLowerInvariant()
  $alias = @(([string]$env:TV_HOSTS_PERMITIDOS).ToLowerInvariant() -split '[;,]' | ForEach-Object { $_.Trim() })
  return ($h -eq 'localhost' -or $h -eq $pc -or $h -eq "$pc.local" -or ($h -and $alias -contains $h) -or (IPPrivada $h) -or ($proxy -and $h.EndsWith('.ts.net')))
}
function AccesoPrivado($req) {
  $remote = $req.RemoteEndPoint.Address
  if (-not (IPPrivada $remote.ToString())) { return $false }
  $proxy = [Net.IPAddress]::IsLoopback($remote) -or ($remote.IsIPv4MappedToIPv6 -and [Net.IPAddress]::IsLoopback($remote.MapToIPv4()))
  if (-not (HostPrivado $req.Url.Host $proxy)) { return $false }
  $dest = $req.Url
  if ($proxy -and $req.Headers['X-Forwarded-Host']) {
    $scheme = 'http'; if ($req.Headers['X-Forwarded-Proto'] -eq 'https') { $scheme = 'https' }
    try { $fd = [uri]("$scheme" + '://' + $req.Headers['X-Forwarded-Host'])
      if ($fd.UserInfo -or $fd.AbsolutePath -ne '/' -or $fd.Query -or $fd.Fragment -or -not (HostPrivado $fd.Host $true)) { return $false }
      $dest = $fd } catch { return $false }
  }
  if ($req.Headers['Origin']) {
    try { $o = [uri]$req.Headers['Origin']; if ($o.GetLeftPart([UriPartial]::Authority) -ne $dest.GetLeftPart([UriPartial]::Authority)) { return $false } } catch { return $false }
  }
  if ($req.Headers['Sec-Fetch-Site'] -in 'cross-site','same-site' -and ($req.Url.AbsolutePath -match '^/(api/|listas|lib)' -or $req.HttpMethod -notin 'GET','HEAD')) { return $false }
  return $true
}

# Atiende una peticion. Ojo: aqui se usa "return", nunca "continue" (en PowerShell "continue" dentro de una funcion salta el ciclo de afuera).
function Atender($ctx) {
  $req = $ctx.Request; $path = $req.Url.AbsolutePath; $m = $req.HttpMethod
  if (-not (AccesoPrivado $req)) { SendJson $ctx 403 @{ error = 'origen o direccion no permitidos' }; return }
  if ($m -eq 'DELETE' -and $path -match '^/api/v0/transfers/downloads/[^/]+/[0-9a-fA-F-]{36}$') {
    # Quitar de la lista una descarga fallida para poder pedirla de nuevo (no borra archivos)
    $r = Slskd 'DELETE' ($path + '?remove=true') $null
    Send $ctx $r.code 'application/json; charset=utf-8' $r.bytes
  } elseif ($path -match $apiOk -and ($m -eq 'GET' -or $m -eq 'POST')) {
    # Solo busquedas y descargas pedidas desde la pagina; nada mas de slskd queda expuesto
    if ($path -eq '/api/v0/transfers/downloads' -and $m -ne 'GET') { SendJson $ctx 405 @{ error = 'no permitido' }; return }
    if ($path -eq '/api/v0/searches' -and $m -eq 'GET') { SendJson $ctx 405 @{ error = 'no permitido' }; return }
    if ($path -eq '/api/v0/searches' -and $m -eq 'POST' -and -not (PuedeBuscar)) {
      $ctx.Response.Headers.Add('Retry-After', '3'); SendJson $ctx 429 @{ error = 'muchas busquedas juntas, espere' }; return }
    $body = $null
    if ($m -eq 'POST') { $body = ReadBody $ctx 256KB; if ($null -eq $body) { SendJson $ctx 413 @{ error = 'muy grande' }; return } }
    $r = Slskd $m ($path + $req.Url.Query) $body
    Send $ctx $r.code 'application/json; charset=utf-8' $r.bytes
  } elseif ($path -eq '/lib' -and $m -eq 'GET') {
    Send $ctx 200 'application/json; charset=utf-8' (Biblioteca)
  } elseif ($path -eq '/listas' -and $m -eq 'GET') {
    SendJson $ctx 200 @(Get-ChildItem -LiteralPath $listas -File | ? { $_.Extension -eq '.json' } | Sort-Object Name | % { $_.BaseName })
  } elseif ($path -like '/listas/*') {
    $name = [uri]::UnescapeDataString($path.Substring(8))
    if ($name -notmatch '^[\p{L}\p{N} _-]{1,60}$' -or $name -ne $name.Trim() -or $name -match '^(con|prn|aux|nul|com\d|lpt\d)$') { SendJson $ctx 400 @{ error = 'nombre no valido' }; return }
    $file = Join-Path $listas "$name.json"
    if ($m -eq 'GET') {
      if (Test-Path -LiteralPath $file) { Send $ctx 200 'application/json; charset=utf-8' ([IO.File]::ReadAllBytes($file)) } else { SendJson $ctx 404 @{ error = 'no existe' } }
    } elseif ($m -eq 'POST') {
      $b = ReadBody $ctx 2MB
      if ($null -eq $b) { SendJson $ctx 413 @{ error = 'muy grande' }; return }
      $arr = ConvertFrom-Json $utf8.GetString($b)
      $items = @(foreach ($x in $arr) { if ($x.t) { [pscustomobject]@{ t = [string]$x.t; a = [string]$x.a } } })
      [IO.File]::WriteAllText($file, (ConvertTo-Json $items -Compress), $utf8); Log "Lista guardada: $name ($($items.Count))"
      SendJson $ctx 200 @{ ok = $true; canciones = $items.Count }
    } else { SendJson $ctx 405 @{ error = 'no permitido' } }
  } elseif ($m -eq 'GET' -and $static.ContainsKey($path)) {
    $f = Join-Path $www $static[$path]; Send $ctx 200 $types[[IO.Path]::GetExtension($f)] ([IO.File]::ReadAllBytes($f))
  } else { SendJson $ctx 404 @{ error = 'no existe' } }
}

function Escuchar { $l = New-Object Net.HttpListener; $l.Prefixes.Add("http://+:$port/"); $l.Start(); return $l }

try {
  $h = Escuchar; Log "Servidor iniciado en el puerto $port"
  $fallas = 0
  while ($true) {
    $ctx = $null
    try { $ctx = $h.GetContext(); $fallas = 0 }
    catch {
      # Si la escucha se rompe, se cierra y se abre otra vez en lugar de apagar el servidor
      $fallas++; Log "Error esperando peticiones ($fallas): $($_.Exception.Message)"
      if ($fallas -ge 30) { throw }
      try { $h.Close() } catch {}
      Start-Sleep -Milliseconds (500 * [Math]::Min($fallas, 10))
      try { $h = Escuchar; Log 'Escucha abierta de nuevo' } catch { Log "No se pudo abrir la escucha: $($_.Exception.Message)" }
      continue }
    $script:n++; if ($script:n % 200 -eq 0) { Log "Atendidas $($script:n) peticiones" }
    try { Atender $ctx }
    catch {
      Log "Error: $($_.Exception.Message)"
      try { SendJson $ctx 500 @{ error = 'error interno' } } catch {}
    }
    finally { try { $ctx.Response.Close() } catch { try { $ctx.Response.Abort() } catch {} } }
  }
} catch {
  # Deja escrito por que se apago, para la proxima revision
  Log "SERVIDOR DETENIDO: $($_.Exception.GetType().Name): $($_.Exception.Message)"
  exit 1
}
