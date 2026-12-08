& {
# Reinicia la pagina TicoVibes Listas y revisa que responda.
$n = 'TicoVibes Listas'; $root = 'C:\TicoVibes\recursos\soulseek-movil'
Stop-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue
for ($i = 0; $i -lt 15 -and (Get-ScheduledTask -TaskName $n).State -eq 'Running'; $i++) { Start-Sleep 1 }
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | ? { $_.CommandLine -like '*soulseek-movil\servidor*.ps1*' } | % { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
# Tambien el Node de esta pagina (no toca el de TicoVibes en el 8090)
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | ? { $_.CommandLine -like '*soulseek-movil\servidor.js*' } | % { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep 2
# A veces Windows ignora el primer arranque si la tarea todavia se estaba cerrando:
# se revisa hasta 3 veces y se vuelve a arrancar si la pagina no contesta.
$ok = $false
for ($k = 1; $k -le 3 -and -not $ok; $k++) {
  if ((Get-ScheduledTask -TaskName $n).State -ne 'Running') { Start-ScheduledTask -TaskName $n }
  for ($s = 0; $s -lt 10 -and -not $ok; $s++) { Start-Sleep 2; try { $ok = (Invoke-WebRequest 'http://localhost:8765/' -UseBasicParsing -TimeoutSec 5).Content -match 'TicoVibes Listas' } catch {} }
  if (-not $ok -and $k -lt 3) { Write-Host "Todavia no contesta, la arranco otra vez ($k)..." -ForegroundColor Yellow }
}
$t = Get-ScheduledTask -TaskName $n; $i = Get-ScheduledTaskInfo -TaskName $n
if ($ok) { Write-Host "LISTO - la pagina responde. Cierre y abra la app en el celular." -ForegroundColor Green }
else { Write-Host ("La pagina no responde. Tarea: {0}, ultimo resultado 0x{1:X}" -f $t.State, $i.LastTaskResult) -ForegroundColor Red; Get-Content -LiteralPath "$root\servidor.log" -Tail 5 -Encoding UTF8 }
}
