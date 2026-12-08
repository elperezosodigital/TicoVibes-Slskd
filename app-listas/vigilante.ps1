# Revisa cada pocos minutos que la pagina TicoVibes Listas responda; si no, la reinicia. Solo toca la pagina.
$root = 'C:\TicoVibes\recursos\soulseek-movil'
$ok = $false; try { $ok = (Invoke-WebRequest 'http://localhost:8765/manifest.json' -UseBasicParsing -TimeoutSec 15).StatusCode -eq 200 } catch {}
if ($ok) { return }
Add-Content -LiteralPath "$root\servidor.log" -Value ("{0:yyyy-MM-dd HH:mm:ss} Vigilante: la pagina no respondia, se reinicia" -f (Get-Date)) -Encoding UTF8
Stop-ScheduledTask -TaskName 'TicoVibes Listas' -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | ? { $_.CommandLine -like '*soulseek-movil\servidor.ps1*' } | % { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep 3
Start-ScheduledTask -TaskName 'TicoVibes Listas'
