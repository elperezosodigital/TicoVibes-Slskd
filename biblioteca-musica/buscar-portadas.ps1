& {
# Solo descarga imagenes a C:\TicoVibes\recursos\portadas. No toca la musica.
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$out = 'C:\TicoVibes\recursos\portadas'; [IO.Directory]::CreateDirectory($out) | Out-Null
$busq = @(@{n='laocasion-remix'; q='La Ocasion Remix DJ Luian Mambo Kingz'}, @{n='selelve'; q='Se Le Ve Kybba Ryan Castro'})
$log = @()
foreach ($b in $busq) {
  $i = 0
  try { $r = Invoke-RestMethod ("https://itunes.apple.com/search?country=us&entity=song&limit=5&term=" + [uri]::EscapeDataString($b.q))
    foreach ($x in $r.results) { $i++; $u = $x.artworkUrl100 -replace '100x100bb', '1200x1200bb'; $f = "$out\$($b.n)-itunes$i.jpg"; Invoke-WebRequest $u -OutFile $f -UseBasicParsing; $log += "$f | $($x.trackName) | $($x.artistName) | $($x.collectionName) | $($x.releaseDate)" } } catch { $log += "iTunes fallo: $($b.q) - $($_.Exception.Message)" }
  $i = 0
  try { $r = Invoke-RestMethod ("https://api.deezer.com/search?limit=5&q=" + [uri]::EscapeDataString($b.q))
    foreach ($x in $r.data) { $i++; $f = "$out\$($b.n)-deezer$i.jpg"; Invoke-WebRequest $x.album.cover_xl -OutFile $f -UseBasicParsing; $log += "$f | $($x.title) | $($x.artist.name) | $($x.album.title)" } } catch { $log += "Deezer fallo: $($b.q) - $($_.Exception.Message)" }
}
$log | Set-Content "$out\resultados.txt" -Encoding UTF8; $log | % { Write-Host $_ }
Write-Host "LISTO - vuelva al chat" -ForegroundColor Green
}
