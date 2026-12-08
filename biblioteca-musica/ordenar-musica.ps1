& {
$rec = 'C:\TicoVibes\recursos'; $mus = "$rec\Music"
$aud = '.flac','.mp3','.m4a','.wav','.aac','.ogg','.opus','.aiff'
$img = '.jpg','.jpeg','.png','.webp'
$log = New-Object System.Collections.ArrayList
function L($m, $c = 'Cyan') { [void]$log.Add($m); Write-Host $m -ForegroundColor $c }
function Norm($s) { (($s.Normalize([Text.NormalizationForm]::FormD) -replace '\p{Mn}', '').ToLower() -replace '&', 'y' -replace '[^a-z0-9]', '') }
function BE($b, $i) { ([int]$b[$i] -shl 24) -bor ([int]$b[$i+1] -shl 16) -bor ([int]$b[$i+2] -shl 8) -bor [int]$b[$i+3] }
function SacarPortada($flac, $carpeta) {
  $fs = [IO.File]::OpenRead($flac)
  try {
    $br = New-Object IO.BinaryReader($fs); $h = $br.ReadBytes(4)
    if ([Text.Encoding]::ASCII.GetString($h, 0, 3) -eq 'ID3') { $x = $br.ReadBytes(6); $sz = ([int]$x[2] -shl 21) -bor ([int]$x[3] -shl 14) -bor ([int]$x[4] -shl 7) -bor [int]$x[5]; [void]$fs.Seek(10 + $sz, 'Begin'); $h = $br.ReadBytes(4) }
    if ([Text.Encoding]::ASCII.GetString($h) -ne 'fLaC') { return $false }
    $last = $false
    while (-not $last) {
      $b = $br.ReadBytes(4); if ($b.Length -lt 4) { break }
      $last = ([int]$b[0] -band 0x80) -ne 0; $type = [int]$b[0] -band 0x7F
      $len = ([int]$b[1] -shl 16) -bor ([int]$b[2] -shl 8) -bor [int]$b[3]
      if ($type -eq 6) {
        $d = $br.ReadBytes($len); $p = 4; $ml = BE $d $p; $p += 4
        $mime = [Text.Encoding]::ASCII.GetString($d, $p, $ml); $p += $ml
        $dl = BE $d $p; $p += 4 + $dl + 16; $n = BE $d $p; $p += 4
        $out = New-Object byte[] $n; [Array]::Copy($d, $p, $out, 0, $n)
        $ext = if ($mime -match 'png') { '.png' } else { '.jpg' }
        [IO.File]::WriteAllBytes((Join-Path $carpeta "folder$ext"), $out); return $true }
      [void]$fs.Seek($len, 'Current') }
  } catch { } finally { $fs.Close() }
  return $false }
function BuscarPortada($artista, $album, $carpeta) {
  try {
    [Net.ServicePointManager]::SecurityProtocol = 'Tls12'
    $q = [uri]::EscapeDataString("$artista $album")
    $res = (Invoke-RestMethod "https://itunes.apple.com/search?entity=album&limit=10&term=$q").results
    $na = Norm ($album -replace '\(.*?\)', '')
    $a = $res | ? { (Norm ($_.collectionName -replace '\(.*?\)', '')) -eq $na } | select -First 1
    if (-not $a) { $a = $res | ? { (Norm $_.collectionName).StartsWith($na) } | select -First 1 }
    if (-not $a) { return $null }
    Invoke-WebRequest ($a.artworkUrl100 -replace '100x100bb', '1200x1200bb') -OutFile (Join-Path $carpeta 'folder.jpg') -UseBasicParsing
    return "$($a.collectionName) - $($a.artistName)"
  } catch { return $null } }

# ---------- 1. PLAN ----------
$plan = Import-Csv -LiteralPath "$rec\plan-musica.csv" -Encoding UTF8
$c = $plan | Group-Object Accion | % { "$($_.Count) $($_.Name)" }
Write-Host "PLAN: $($c -join ' | ')" -ForegroundColor Yellow
$plan | ? Accion -eq 'Carpeta' | % { Write-Host "  Carpeta: $($_.Origen)  ->  $($_.Destino)" }
$plan | ? Accion -eq 'Archivo' | Group-Object { (Split-Path $_.Origen) + '  ->  ' + (Split-Path $_.Destino) } | % { Write-Host "  $($_.Count) canciones: $($_.Name)" }
$plan | ? Accion -eq 'Duplicado' | Group-Object { Split-Path $_.Origen } | % { Write-Host "  $($_.Count) posibles duplicados de '$($_.Name)': se BORRAN solo si son identicos bit a bit; si no, van a recursos\_Duplicados" -ForegroundColor DarkYellow }
if ((Read-Host "Aplicar? (S/N)") -notmatch '^[sS]') { Write-Host "No se movio nada." -ForegroundColor Yellow; return }

# ---------- 2. MOVER ----------
$tocadas = @{}; $script:borrados = 0; $script:distintos = 0
foreach ($p in $plan) {
  $o = Join-Path $mus $p.Origen
  $d = if ($p.Accion -eq 'Duplicado') { Join-Path $rec $p.Destino } else { Join-Path $mus $p.Destino }
  if (-not (Test-Path -LiteralPath $o)) { L "No encontrado: $($p.Origen)" 'Yellow'; continue }
  if ($p.Accion -eq 'Duplicado') {
    $ori = Join-Path $mus $p.Original
    if ((Test-Path -LiteralPath $ori) -and ((Get-Item -LiteralPath $o).Length -eq (Get-Item -LiteralPath $ori).Length) -and
        ((Get-FileHash -LiteralPath $o -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $ori -Algorithm SHA256).Hash)) {
      Remove-Item -LiteralPath $o -Force; $tocadas[(Split-Path $o)] = $true; $script:borrados++
      L "BORRADO (identico bit a bit a $($p.Original)): $($p.Origen)" 'Green'; continue }
    $script:distintos++ }
  if (Test-Path -LiteralPath $d) { L "YA EXISTE, no se movio: $($p.Destino)" 'Yellow'; continue }
  try {
    [IO.Directory]::CreateDirectory((Split-Path $d)) | Out-Null
    if ($p.Accion -eq 'Carpeta') { [IO.Directory]::Move($o, $d); $tocadas[(Split-Path $o)] = $true }
    else { [IO.File]::Move($o, $d); $tocadas[(Split-Path $o)] = $true }
    if ($p.Accion -eq 'Carpeta') { L "OK $($p.Accion): $($p.Origen) -> $($p.Destino)" }
  } catch { L "ERROR: $($p.Origen) - $($_.Exception.Message)" 'Red' } }
L "Canciones movidas a su album: $(@($plan | ? Accion -eq 'Archivo').Count)"
L "Duplicados identicos bit a bit BORRADOS: $script:borrados" 'Green'
L "Duplicados que NO son identicos (otra calidad o version), guardados en recursos\_Duplicados para revisar: $script:distintos" 'Yellow'
# Carpetas que quedaron sin musica: lo que sobra (imagenes, .nfo, .m3u) va a _Duplicados y se borra la carpeta
foreach ($x in ($tocadas.Keys | ? { $_ -ne $mus -and $_.StartsWith($mus) } | sort Length -Descending)) {
  if (-not (Test-Path -LiteralPath $x)) { continue }
  if (@(Get-ChildItem -LiteralPath $x -Recurse -File | ? { $aud -contains $_.Extension.ToLower() }).Count) { continue }
  $resto = Get-ChildItem -LiteralPath $x -Recurse -File
  foreach ($r in $resto) { $dd = Join-Path "$rec\_Duplicados\sobrantes" ($r.FullName.Substring($mus.Length + 1)); [IO.Directory]::CreateDirectory((Split-Path $dd)) | Out-Null; if (-not (Test-Path -LiteralPath $dd)) { [IO.File]::Move($r.FullName, $dd) } }
  Remove-Item -LiteralPath $x -Recurse -Force; L "Carpeta vacia quitada: $($x.Substring($mus.Length + 1))" }
if ((Test-Path -LiteralPath "$mus\Ozuna") -and -not (Get-ChildItem -LiteralPath "$mus\Ozuna" -Force)) { Remove-Item -LiteralPath "$mus\Ozuna" }

# ---------- 3. PORTADAS ----------
$albumes = Get-ChildItem -LiteralPath $mus -Directory | % { Get-ChildItem -LiteralPath $_.FullName -Directory } | ? { $_.Name -ne 'Sencillos' }
foreach ($al in $albumes) {
  if (@(Get-ChildItem -LiteralPath $al.FullName -File | ? { $img -contains $_.Extension.ToLower() }).Count) { continue }
  $ok = $false
  foreach ($f in (Get-ChildItem -LiteralPath $al.FullName -File -Filter *.flac | select -First 3)) { if (SacarPortada $f.FullName $al.FullName) { $ok = $true; break } }
  $nombre = "$($al.Parent.Name)\$($al.Name)"
  if ($ok) { L "Portada (sacada de las canciones): $nombre" 'Green'; continue }
  $r = BuscarPortada $al.Parent.Name ($al.Name -replace '\s*\(\d{4}\)$', '') $al.FullName
  if ($r) { L "Portada (bajada de Apple: $r): $nombre" 'Green' } else { L "SIN PORTADA, revisar: $nombre" 'Red' } }

$out = "$env:USERPROFILE\Desktop\ordenar-musica.txt"; ($log -join "`r`n") | Set-Content $out -Encoding UTF8; notepad $out
Write-Host "LISTO - vuelva al chat" -ForegroundColor Green
}
