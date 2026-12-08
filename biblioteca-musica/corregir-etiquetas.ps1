& {
$mus = 'C:\TicoVibes\recursos\Music'
function BE3($b, $i) { ([int]$b[$i] -shl 16) -bor ([int]$b[$i+1] -shl 8) -bor [int]$b[$i+2] }
function LeerBloques($b, $pos) {
  $lista = New-Object System.Collections.ArrayList
  do {
    $h = [int]$b[$pos]; $last = ($h -band 0x80) -ne 0; $t = $h -band 0x7F; $L = BE3 $b ($pos + 1)
    [void]$lista.Add(@{ Type = $t; Start = $pos + 4; Len = $L }); $pos += 4 + $L
    if ($pos -gt $b.Length) { throw 'bloques rotos' }
  } while (-not $last)
  return @{ Bloques = $lista; Audio = $pos } }
function InicioFlac($b) {
  $pos = 0
  if ($b[0] -eq 0x49 -and $b[1] -eq 0x44 -and $b[2] -eq 0x33) { $pos = 10 + (([int]$b[6] -shl 21) -bor ([int]$b[7] -shl 14) -bor ([int]$b[8] -shl 7) -bor [int]$b[9]) }
  if ([Text.Encoding]::ASCII.GetString($b, $pos, 4) -ne 'fLaC') { throw 'no es FLAC' }
  return $pos }
function Set-FlacTags([string]$path, $cambios) {
  $b = [IO.File]::ReadAllBytes($path)
  $pre = InicioFlac $b
  $m = LeerBloques $b ($pre + 4); $bloques = $m.Bloques; $a0 = $m.Audio; $aLen = $b.Length - $a0
  $vb = $bloques | ? { $_.Type -eq 4 } | select -First 1
  $vendor = 'reference libFLAC'; $coms = New-Object System.Collections.ArrayList
  if ($vb) {
    $p = $vb.Start; $vl = [BitConverter]::ToInt32($b, $p); $p += 4; $vendor = [Text.Encoding]::UTF8.GetString($b, $p, $vl); $p += $vl
    $n = [BitConverter]::ToInt32($b, $p); $p += 4
    for ($i = 0; $i -lt $n; $i++) { $l = [BitConverter]::ToInt32($b, $p); $p += 4; [void]$coms.Add([Text.Encoding]::UTF8.GetString($b, $p, $l)); $p += $l } }
  $claves = @($cambios.PSObject.Properties | % { $_.Name.ToUpper() })
  $nuevas = New-Object System.Collections.ArrayList
  foreach ($c in $coms) { $q = $c.IndexOf('='); $k = if ($q -gt 0) { $c.Substring(0, $q).ToUpper() } else { '' }; if ($claves -notcontains $k) { [void]$nuevas.Add($c) } }
  foreach ($pr in $cambios.PSObject.Properties) { if ($null -ne $pr.Value -and "$($pr.Value)" -ne '') { [void]$nuevas.Add("$($pr.Name.ToUpper())=$($pr.Value)") } }
  $ms = New-Object IO.MemoryStream
  $vbytes = [Text.Encoding]::UTF8.GetBytes($vendor)
  $ms.Write([BitConverter]::GetBytes([int]$vbytes.Length), 0, 4); $ms.Write($vbytes, 0, $vbytes.Length)
  $ms.Write([BitConverter]::GetBytes([int]$nuevas.Count), 0, 4)
  foreach ($c in $nuevas) { $cb = [Text.Encoding]::UTF8.GetBytes($c); $ms.Write([BitConverter]::GetBytes([int]$cb.Length), 0, 4); $ms.Write($cb, 0, $cb.Length) }
  $nv = $ms.ToArray()
  $lista = New-Object System.Collections.ArrayList
  foreach ($bl in $bloques) {
    if ($bl.Type -eq 1) { continue }
    if ($bl.Type -eq 4) { [void]$lista.Add(@{ Type = 4; Data = $nv }) }
    else { $d = New-Object byte[] $bl.Len; [Array]::Copy($b, $bl.Start, $d, 0, $bl.Len); [void]$lista.Add(@{ Type = $bl.Type; Data = $d }) } }
  if (-not $vb) { $lista.Insert(1, @{ Type = 4; Data = $nv }) }
  [void]$lista.Add(@{ Type = 1; Data = (New-Object byte[] 4096) })
  $tmp = "$path.tmp"
  $fs = [IO.File]::Create($tmp)
  try {
    if ($pre -gt 0) { $fs.Write($b, 0, $pre) }
    $fs.Write([byte[]](0x66, 0x4C, 0x61, 0x43), 0, 4)
    for ($i = 0; $i -lt $lista.Count; $i++) {
      $t = [int]$lista[$i].Type; if ($i -eq $lista.Count - 1) { $t = $t -bor 0x80 }
      $d = [byte[]]$lista[$i].Data; $L = $d.Length
      $fs.WriteByte([byte]$t); $fs.WriteByte([byte](($L -shr 16) -band 0xFF)); $fs.WriteByte([byte](($L -shr 8) -band 0xFF)); $fs.WriteByte([byte]($L -band 0xFF))
      $fs.Write($d, 0, $L) }
    $na = $fs.Position
    $fs.Write($b, $a0, $aLen)
  } finally { $fs.Close() }
  # Verificacion: el audio del archivo nuevo debe ser identico bit a bit al original
  $nb = [IO.File]::ReadAllBytes($tmp)
  $chk = LeerBloques $nb ((InicioFlac $nb) + 4)
  $sha = [Security.Cryptography.SHA256]::Create()
  $h1 = [BitConverter]::ToString($sha.ComputeHash($b, $a0, $aLen))
  $h2 = [BitConverter]::ToString($sha.ComputeHash($nb, $chk.Audio, $nb.Length - $chk.Audio))
  if ($chk.Audio -ne $na -or ($nb.Length - $chk.Audio) -ne $aLen -or $h1 -ne $h2) { Remove-Item -LiteralPath $tmp -Force; throw 'la verificacion del audio fallo; no se cambio el archivo' }
  [IO.File]::Replace($tmp, $path, "$path.bak"); Remove-Item -LiteralPath "$path.bak" -Force }

$plan = Import-Csv -LiteralPath 'C:\TicoVibes\recursos\plan-etiquetas.csv' -Encoding UTF8
Write-Host "Se corregirian las etiquetas de $($plan.Count) canciones:" -ForegroundColor Yellow
$plan | Group-Object { Split-Path $_.Ruta } | % { $e = $_.Group[0]; Write-Host "  $($_.Count)  $($_.Name)   ej: $($e.Cambios)" }
$plan | ? { $_.NuevaRuta } | % { Write-Host "  mover: $($_.Ruta)  ->  $($_.NuevaRuta)" -ForegroundColor Cyan }
Write-Host "El sonido no se toca: cada archivo se verifica bit a bit antes de reemplazarlo." -ForegroundColor DarkGray
if ((Read-Host "Aplicar? (S/N)") -notmatch '^[sS]') { Write-Host "No se cambio nada." -ForegroundColor Yellow; return }
$ok = 0; $err = 0; $viejas = @{}
foreach ($p in $plan) {
  $ruta = Join-Path $mus $p.Ruta
  try {
    if (-not (Test-Path -LiteralPath $ruta)) { throw 'no encontrado' }
    $c = $p.Cambios | ConvertFrom-Json
    if (@($c.PSObject.Properties).Count) { Set-FlacTags $ruta $c }
    if ($p.NuevaRuta) {
      $d = Join-Path $mus $p.NuevaRuta
      if (Test-Path -LiteralPath $d) { throw "ya existe $($p.NuevaRuta)" }
      [IO.Directory]::CreateDirectory((Split-Path $d)) | Out-Null; [IO.File]::Move($ruta, $d); $viejas[(Split-Path $ruta)] = $true }
    $ok++
  } catch { $err++; Write-Host "ERROR en $($p.Ruta): $($_.Exception.Message)" -ForegroundColor Red } }
foreach ($x in ($viejas.Keys | sort Length -Descending)) {
  while ($x -and $x -ne $mus -and (Test-Path -LiteralPath $x) -and -not (Get-ChildItem -LiteralPath $x -Force)) { Remove-Item -LiteralPath $x -Force; Write-Host "Carpeta vacia quitada: $($x.Substring($mus.Length + 1))" -ForegroundColor DarkGray; $x = Split-Path $x } }
Write-Host "LISTO - $ok canciones corregidas, $err con error. Escanee Musica en TicoVibes." -ForegroundColor Green
}
