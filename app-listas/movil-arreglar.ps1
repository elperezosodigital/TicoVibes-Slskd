& {
# Reinicia la pagina, deja un vigilante que la reinicia sola si se traba, y revisa slskd.
$root = 'C:\TicoVibes\recursos\soulseek-movil'
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Write-Host "Abra la Terminal como Administrador y vuelva a pegarlo." -ForegroundColor Red; return }
$p = Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | ? { $_.CommandLine -like '*soulseek-movil\servidor.ps1*' }
Write-Host ("Pagina antes: {0}" -f $(if ($p) { "proceso $($p.ProcessId) vivo pero sin responder (trabado)" } else { 'no estaba corriendo' })) -ForegroundColor Yellow
# Vigilante cada 5 minutos, como el usuario actual, oculto
$act = New-ScheduledTaskAction -Execute "$env:WINDIR\System32\conhost.exe" -Argument "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$root\vigilante.ps1`"" -WorkingDirectory $root
$trg = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
$set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -MultipleInstances IgnoreNew
$pri = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive
Register-ScheduledTask -TaskName 'TicoVibes Listas - vigilante' -Action $act -Trigger $trg -Settings $set -Principal $pri -Description 'Reinicia TicoVibes Listas si deja de responder' -Force | Out-Null
Write-Host "Vigilante instalado (revisa cada 5 minutos)." -ForegroundColor Green
# Reiniciar ahora
Stop-ScheduledTask -TaskName 'TicoVibes Listas' -ErrorAction SilentlyContinue
$p | % { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep 3; Start-ScheduledTask -TaskName 'TicoVibes Listas'; Start-Sleep 6
$ok = $false; try { $ok = (Invoke-WebRequest 'http://localhost:8765/' -UseBasicParsing -TimeoutSec 8).Content -match 'TicoVibes Listas' } catch {}
Write-Host ("Pagina ahora: {0}" -f $(if ($ok) { 'responde' } else { 'NO responde' })) -ForegroundColor $(if ($ok) { 'Green' } else { 'Red' })
Write-Host ""
& "$root\slskd-revisar.ps1"
}
