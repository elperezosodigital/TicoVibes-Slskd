& {
$raiz = 'C:\TicoVibes\recursos\Music'
$aud = '.flac','.mp3','.m4a','.wav','.aac','.ogg','.opus','.aiff'
function LeerFlac($path) {
  $r = @{ Tags = @{}; Pic = $false; Ok = $false }
  $fs = [IO.File]::OpenRead($path)
  try {
    $br = New-Object IO.BinaryReader($fs); $h = $br.ReadBytes(4)
    if ([Text.Encoding]::ASCII.GetString($h, 0, 3) -eq 'ID3') { $x = $br.ReadBytes(6); $sz = ([int]$x[2] -shl 21) -bor ([int]$x[3] -shl 14) -bor ([int]$x[4] -shl 7) -bor [int]$x[5]; [void]$fs.Seek(10 + $sz, 'Begin'); $h = $br.ReadBytes(4) }
    if ([Text.Encoding]::ASCII.GetString($h) -ne 'fLaC') { return $r }
    $r.Ok = $true; $last = $false
    while (-not $last) {
      $b = $br.ReadBytes(4); if ($b.Length -lt 4) { break }
      $last = ([int]$b[0] -band 0x80) -ne 0; $type = [int]$b[0] -band 0x7F
      $len = ([int]$b[1] -shl 16) -bor ([int]$b[2] -shl 8) -bor [int]$b[3]
      if ($type -eq 4) {
        $d = $br.ReadBytes($len); $p = 4 + [BitConverter]::ToInt32($d, 0); $n = [BitConverter]::ToInt32($d, $p); $p += 4
        for ($i = 0; $i -lt $n; $i++) { $l = [BitConverter]::ToInt32($d, $p); $p += 4; $s = [Text.Encoding]::UTF8.GetString($d, $p, $l); $p += $l
          $q = $s.IndexOf('='); if ($q -lt 1) { continue }; $k = $s.Substring(0, $q).ToUpper(); $v = $s.Substring($q + 1)
          if ($r.Tags.ContainsKey($k)) { $r.Tags[$k] += '; ' + $v } else { $r.Tags[$k] = $v } } }
      else { if ($type -eq 6) { $r.Pic = $true }; [void]$fs.Seek($len, 'Current') } }
  } catch { } finally { $fs.Close() }
  return $r }
$filas = foreach ($f in (Get-ChildItem -LiteralPath $raiz -Recurse -File | ? { $aud -contains $_.Extension.ToLower() })) {
  $t = @{}; $pic = ''; $tipo = $f.Extension.ToLower().TrimStart('.')
  if ($tipo -eq 'flac') { $x = LeerFlac $f.FullName; $t = $x.Tags; $pic = if ($x.Ok) { if ($x.Pic) { 'si' } else { 'no' } } else { '?' } }
  [pscustomobject]@{
    Carpeta = $f.DirectoryName.Substring($raiz.Length).TrimStart('\'); Archivo = $f.Name; Tipo = $tipo
    AlbumArtist = $t['ALBUMARTIST']; AlbumArtist2 = $t['ALBUM ARTIST']; Artist = $t['ARTIST']; Album = $t['ALBUM']; Title = $t['TITLE']
    Fecha = $t['DATE']; Pista = $t['TRACKNUMBER']; TotalPistas = $t['TRACKTOTAL'] + $t['TOTALTRACKS']; Disco = $t['DISCNUMBER']
    Compilacion = $t['COMPILATION']; Genero = $t['GENRE']; PortadaAdentro = $pic; MBAlbumId = $t['MUSICBRAINZ_ALBUMID']; MB = $f.Length / 1MB -as [int] } }
$out = 'C:\TicoVibes\recursos\inventario-musica.csv'
$filas | Export-Csv -LiteralPath $out -NoTypeInformation -Encoding UTF8
Write-Host "LISTO - $(@($filas).Count) canciones revisadas" -ForegroundColor Green
}
