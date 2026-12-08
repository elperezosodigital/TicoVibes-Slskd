& {
# Hace que TicoVibes Listas y su vigilante corran SIN ventana.
# En Windows 11 la Terminal ignora "-WindowStyle Hidden" y deja una ventana de PowerShell abierta;
# si alguien la cierra, la pagina se cae (codigo 0xC000013A). Aqui las tareas pasan a abrirse con
# "conhost --headless", que no muestra ninguna ventana. Solo cambia como se abren las dos tareas.
$root = 'C:\TicoVibes\recursos\soulseek-movil'
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Write-Host "Abra la Terminal como Administrador y vuelva a pegarlo." -ForegroundColor Red; return }
if ([Environment]::OSVersion.Version.Build -lt 17763) { Write-Host "Este Windows es muy viejo para abrir sin ventana. No se cambio nada." -ForegroundColor Red; return }
$tareas = @(@{ n = 'TicoVibes Listas'; f = 'servidor.ps1' }, @{ n = 'TicoVibes Listas - vigilante'; f = 'vigilante.ps1' })
foreach ($t in $tareas) {
  if (-not (Get-ScheduledTask -TaskName $t.n -ErrorAction SilentlyContinue)) { Write-Host "No existe la tarea '$($t.n)'. Se salta." -ForegroundColor Yellow; continue }
  $act = New-ScheduledTaskAction -Execute "$env:WINDIR\System32\conhost.exe" -Argument "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$root\$($t.f)`"" -WorkingDirectory $root
  Set-ScheduledTask -TaskName $t.n -Action $act | Out-Null
  Write-Host "OK  '$($t.n)' ahora corre sin ventana" -ForegroundColor Green }
Write-Host "Reiniciando la pagina (unos segundos)... la ventana de PowerShell que estaba abierta se cierra sola." -ForegroundColor Yellow
& powershell -NoProfile -ExecutionPolicy Bypass -File "$root\movil-reiniciar.ps1"
}
