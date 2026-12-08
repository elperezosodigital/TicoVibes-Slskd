# Abre en el router, por UPnP, los puertos de aMule (4662 TCP, 4672 y 4665 UDP) para que eMule tenga HighID.
# No usa la clave del router: le pide los puertos por UPnP, igual que ya lo hizo AirDC++.
# Con -auto (lo usa la tarea 'aMule puertos') solo renueva los puertos, sin preguntar ni reiniciar aMule.
param([switch]$auto)
$ErrorActionPreference = 'Stop'
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Write-Host "Abra la Terminal como Administrador y vuelva a correrlo." -ForegroundColor Red; return }
$puertos = @(@{ p = 4662; t = 'TCP' }, @{ p = 4672; t = 'UDP' }, @{ p = 4665; t = 'UDP' })
$local   = 50999                       # puerto donde se reciben las respuestas del router
$dest    = 'C:\TicoVibes\recursos\p2p\abrir-puertos-amule.ps1'
$horas   = 24                          # cada mapeo dura esto; la tarea lo renueva antes

$cfg = Get-NetIPConfiguration | ? { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | select -First 1
if (-not $cfg) { Write-Host "No encontre la red de la casa." -ForegroundColor Red; return }
$ip = @($cfg.IPv4Address)[0].IPAddress
$gw = @($cfg.IPv4DefaultGateway)[0].NextHop

if (-not $auto) {
  Write-Host "Se va a:" -ForegroundColor Yellow
  Write-Host "  - pedirle al router ($gw) por UPnP que mande 4662 TCP y 4672/4665 UDP a este server ($ip)"
  Write-Host "  - crear la tarea 'aMule puertos' que lo renueva al encender y cada 6 horas"
  Write-Host "  - permitir en el firewall las respuestas UPnP del router (solo red de la casa, puerto $local)"
  Write-Host "  - reiniciar aMule para que pase a HighID"
  if ((Read-Host "Seguir? (S/N)") -notmatch '^[sS]') { Write-Host "No se hizo nada." -ForegroundColor Yellow; return }
  Get-NetFirewallRule -DisplayName 'aMule UPnP respuestas' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  New-NetFirewallRule -DisplayName 'aMule UPnP respuestas' -Direction Inbound -Protocol UDP -LocalPort $local -RemoteAddress LocalSubnet -Action Allow -Profile Any | Out-Null
}

# Llamada HTTP que devuelve codigo y texto tambien en error
function Http($url, $metodo, $cuerpo, $soap) {
  $rq = [Net.HttpWebRequest]::Create($url); $rq.Method = $metodo; $rq.Timeout = 10000; $rq.ReadWriteTimeout = 10000
  if ($soap) { $rq.Headers.Add('SOAPAction', "`"$soap`"") }
  if ($cuerpo) { $b = [Text.Encoding]::UTF8.GetBytes($cuerpo); $rq.ContentType = 'text/xml; charset="utf-8"'; $rq.ContentLength = $b.Length; $s = $rq.GetRequestStream(); $s.Write($b, 0, $b.Length); $s.Close() }
  try { $rs = $rq.GetResponse() } catch [Net.WebException] { $rs = $_.Exception.Response; if (-not $rs) { return [pscustomobject]@{ code = 0; body = $_.Exception.Message } } }
  $t = (New-Object IO.StreamReader($rs.GetResponseStream())).ReadToEnd(); $c = [int]$rs.StatusCode; $rs.Close()
  [pscustomobject]@{ code = $c; body = $t }
}

# 1) Buscar el router por SSDP (lo mismo que hace AirDC++)
$udp = New-Object Net.Sockets.UdpClient (New-Object Net.IPEndPoint ([Net.IPAddress]::Parse($ip)), $local)
$udp.Client.ReceiveTimeout = 1500
$mc = New-Object Net.IPEndPoint ([Net.IPAddress]::Parse('239.255.255.250')), 1900
foreach ($st in 'urn:schemas-upnp-org:device:InternetGatewayDevice:1', 'urn:schemas-upnp-org:device:InternetGatewayDevice:2', 'urn:schemas-upnp-org:service:WANIPConnection:1', 'urn:schemas-upnp-org:service:WANPPPConnection:1') {
  $m = [Text.Encoding]::ASCII.GetBytes("M-SEARCH * HTTP/1.1`r`nHOST: 239.255.255.250:1900`r`nMAN: `"ssdp:discover`"`r`nMX: 2`r`nST: $st`r`n`r`n")
  [void]$udp.Send($m, $m.Length, $mc); [void]$udp.Send($m, $m.Length, $mc)
}
$lugares = @(); $t0 = Get-Date
while (((Get-Date) - $t0).TotalSeconds -lt 5) {
  try { $ep = New-Object Net.IPEndPoint ([Net.IPAddress]::Any), 0; $r = [Text.Encoding]::ASCII.GetString($udp.Receive([ref]$ep))
        if ($r -match '(?im)^LOCATION:\s*(\S+)') { $lugares += $Matches[1] } } catch {}
}
$udp.Close()
$lugares = @($lugares | select -Unique)
if (-not $lugares.Count) { Write-Host "El router no contesto por UPnP. Mande captura." -ForegroundColor Red; return }

# 2) Encontrar el servicio WANIPConnection / WANPPPConnection
$ctl = $null; $svc = $null
foreach ($l in $lugares) {
  $x = Http $l 'GET' $null $null; if ($x.code -ne 200) { continue }
  $u = [Uri]$l; $base = "$($u.Scheme)://$($u.Authority)"
  if ($x.body -match '<URLBase>\s*([^<]+?)\s*</URLBase>') { $base = $Matches[1].TrimEnd('/') }
  foreach ($bl in [regex]::Matches($x.body, '(?s)<service>(.*?)</service>')) {
    $s = $bl.Groups[1].Value
    if ($s -match '<serviceType>\s*(urn:schemas-upnp-org:service:WAN(IP|PPP)Connection:\d)\s*</serviceType>') {
      $svc = $Matches[1]
      if ($s -match '<controlURL>\s*([^<]+?)\s*</controlURL>') { $c = $Matches[1]; $ctl = if ($c -match '^https?://') { $c } else { $base + '/' + $c.TrimStart('/') } }
      break }
  }
  if ($ctl) { break }
}
if (-not $ctl) { Write-Host "El router contesto pero no ofrece abrir puertos por UPnP. Mande captura." -ForegroundColor Red; return }

function Soap($accion, $args2) {
  $xml = "<?xml version=`"1.0`"?><s:Envelope xmlns:s=`"http://schemas.xmlsoap.org/soap/envelope/`" s:encodingStyle=`"http://schemas.xmlsoap.org/soap/encoding/`"><s:Body><u:$accion xmlns:u=`"$svc`">$args2</u:$accion></s:Body></s:Envelope>"
  Http $ctl 'POST' $xml "$svc#$accion"
}

# 3) IP de afuera (si es privada, hay doble router y no se puede HighID)
$e = Soap 'GetExternalIPAddress' ''
$ext = if ($e.body -match '<NewExternalIPAddress>([^<]*)</NewExternalIPAddress>') { $Matches[1] } else { '' }
if (-not $auto) { Write-Host "`nRouter: $ctl" -ForegroundColor DarkGray; Write-Host "IP de internet: $ext" }
if ($ext -match '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)') { Write-Host "  Ojo: esa IP es privada. Hay otro router delante y eMule seguira en LowID." -ForegroundColor Yellow }

# 4) Abrir los puertos
$ok = 0
foreach ($p in $puertos) {
  $a = "<NewRemoteHost></NewRemoteHost><NewExternalPort>$($p.p)</NewExternalPort><NewProtocol>$($p.t)</NewProtocol><NewInternalPort>$($p.p)</NewInternalPort><NewInternalClient>$ip</NewInternalClient><NewEnabled>1</NewEnabled><NewPortMappingDescription>aMule $($p.p) $($p.t)</NewPortMappingDescription><NewLeaseDuration>$($horas * 3600)</NewLeaseDuration>"
  $r = Soap 'AddPortMapping' $a
  if ($r.code -ne 200) { $r = Soap 'AddPortMapping' ($a -replace '<NewLeaseDuration>\d+</NewLeaseDuration>', '<NewLeaseDuration>0</NewLeaseDuration>') }
  if ($r.code -eq 200) { $ok++; if (-not $auto) { Write-Host "  + $($p.p) $($p.t) abierto hacia $ip" -ForegroundColor Green } }
  else { $err = if ($r.body -match '<errorDescription>([^<]*)</errorDescription>') { $Matches[1] } else { "codigo $($r.code)" }; Write-Host "  x $($p.p) $($p.t): el router no quiso ($err)" -ForegroundColor Yellow }
}
if ($auto) { return }
if (-not $ok) { Write-Host "No se abrio ningun puerto. Mande captura." -ForegroundColor Red; return }

# 5) Tarea que renueva los puertos y reinicio de aMule
[IO.Directory]::CreateDirectory((Split-Path $dest)) | Out-Null
if ($PSCommandPath -and $PSCommandPath -ne $dest) { Copy-Item -LiteralPath $PSCommandPath $dest -Force }
$acc = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$dest`" -auto"
$t1 = New-ScheduledTaskTrigger -AtStartup
$t2 = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Hours 6) -RepetitionDuration (New-TimeSpan -Days 3650)
$pri = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName 'aMule puertos' -Action $acc -Trigger $t1, $t2 -Principal $pri -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries) -Force | Out-Null
Write-Host "  Tarea 'aMule puertos' lista (renueva al encender y cada 6 horas)." -ForegroundColor Green

Stop-ScheduledTask -TaskName 'aMule' -ErrorAction SilentlyContinue; Get-Process amuled, amuleapi -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 3; Start-ScheduledTask -TaskName 'aMule'
Write-Host "`nLISTO. aMule reiniciado: en 2 o 3 minutos deberia pasar a HighID." -ForegroundColor Green
