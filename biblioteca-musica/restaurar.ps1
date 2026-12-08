& {
$m = 'C:\TicoVibes\recursos\Music'; $dup = 'C:\TicoVibes\recursos\_Duplicados'
$plan = Import-Csv -LiteralPath 'C:\TicoVibes\recursos\restaurar.csv' -Encoding UTF8
$ok = 0; $err = 0
foreach ($p in $plan) {
  $a = Join-Path $dup $p.Origen; $b = Join-Path $m $p.Destino
  try {
    if (-not (Test-Path -LiteralPath $a)) { throw 'no esta en _Duplicados' }
    if (Test-Path -LiteralPath $b) { throw 'ya existe en Music' }
    [IO.Directory]::CreateDirectory((Split-Path $b)) | Out-Null; [IO.File]::Move($a, $b); $ok++
  } catch { $err++; Write-Host "ERROR $($p.Destino): $($_.Exception.Message)" -ForegroundColor Red } }
Write-Host "LISTO - $ok archivos devueltos a su lugar, $err con error." -ForegroundColor Green
}
