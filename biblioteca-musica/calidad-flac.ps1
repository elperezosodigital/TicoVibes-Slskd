& {
# Solo lee. Saca la calidad de audio de cada FLAC (no cambia ni mueve nada).
$carpetas = 'C:\TicoVibes\recursos\_Duplicados', 'C:\TicoVibes\recursos\Music\Arcángel'
$res = foreach ($c in $carpetas) { Get-ChildItem -LiteralPath $c -Recurse -File | ? { $_.Extension -eq '.flac' } | % {
  $fs = [IO.File]::OpenRead($_.FullName)
  try {
    $h = New-Object byte[] 10; [void]$fs.Read($h, 0, 10); $pos = 0
    if ($h[0] -eq 0x49 -and $h[1] -eq 0x44 -and $h[2] -eq 0x33) { $pos = 10 + (([int]$h[6] -shl 21) -bor ([int]$h[7] -shl 14) -bor ([int]$h[8] -shl 7) -bor [int]$h[9]) }
    $fs.Position = $pos; $b = New-Object byte[] 42; [void]$fs.Read($b, 0, 42)
    if ([Text.Encoding]::ASCII.GetString($b, 0, 4) -ne 'fLaC') { throw 'no es FLAC' }
    $s = 8
    $sr = ([int]$b[$s+10] -shl 12) -bor ([int]$b[$s+11] -shl 4) -bor ([int]$b[$s+12] -shr 4)
    $ch = (([int]$b[$s+12] -shr 1) -band 7) + 1
    $bps = ((([int]$b[$s+12] -band 1) -shl 4) -bor ([int]$b[$s+13] -shr 4)) + 1
    $tot = ([long]([int]$b[$s+13] -band 15) -shl 32) -bor ([long]$b[$s+14] -shl 24) -bor ([long]$b[$s+15] -shl 16) -bor ([long]$b[$s+16] -shl 8) -bor [long]$b[$s+17]
    $md5 = -join ($b[($s+18)..($s+33)] | % { $_.ToString('x2') })
    [pscustomobject]@{ Ruta = $_.FullName; Hz = $sr; Bits = $bps; Canales = $ch; Muestras = $tot; Segundos = [math]::Round($tot / [math]::Max($sr,1), 2); MD5Audio = $md5; Bytes = $_.Length }
  } catch { [pscustomobject]@{ Ruta = $_.FullName; Hz = 0; Bits = 0; Canales = 0; Muestras = 0; Segundos = 0; MD5Audio = 'ERROR'; Bytes = $_.Length } }
  finally { $fs.Close() } } }
$res | Export-Csv -LiteralPath 'C:\TicoVibes\recursos\calidad-flac.csv' -NoTypeInformation -Encoding UTF8
Write-Host "LISTO - $(@($res).Count) archivos revisados. Vuelva al chat." -ForegroundColor Green
}
