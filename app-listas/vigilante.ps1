# Revisa cada pocos minutos que la pagina TicoVibes Listas responda; si no, la reinicia. Solo toca la pagina.
$root = 'C:\TicoVibes\recursos\soulseek-movil'; $n = 'TicoVibes Listas'
# Se revisa el CONTENIDO de la pagina, no solo que algo conteste en el puerto
function Responde { try { return [bool]((Invoke-WebRequest 'http://localhost:8765/' -UseBasicParsing -TimeoutSec 10).Content -match 'TicoVibes Listas') } catch { return $false } }
if (Responde) { return }
Start-Sleep 15
if (Responde) { return }   # segunda oportunidad: a veces solo estaba ocupada
Add-Content -LiteralPath "$root\servidor.log" -Value ("{0:yyyy-MM-dd HH:mm:ss} Vigilante: la pagina no respondia, se reinicia" -f (Get-Date)) -Encoding UTF8
Stop-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue
for ($i = 0; $i -lt 15 -and (Get-ScheduledTask -TaskName $n).State -eq 'Running'; $i++) { Start-Sleep 1 }
# Cierra solo los procesos de ESTA pagina (no el Node de TicoVibes en el 8090)
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | ? { $_.CommandLine -like '*soulseek-movil\servidor*.ps1*' } | % { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | ? { $_.CommandLine -like '*soulseek-movil\servidor.js*' } | % { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep 2
Start-ScheduledTask -TaskName $n
# Si Windows ignoro el arranque (la tarea se estaba cerrando), se intenta otra vez
for ($k = 0; $k -lt 2; $k++) { Start-Sleep 20; if ((Get-ScheduledTask -TaskName $n).State -ne 'Running') { Start-ScheduledTask -TaskName $n } }
