& {
# Cambia la tarea de slskd para que arranque al encender el server, como SYSTEM y sin ventana.
# No reinstala ni borra nada: usa el mismo slskd.exe, la misma configuracion y las mismas carpetas.
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Write-Host "Abra la Terminal como Administrador y vuelva a pegarlo." -ForegroundColor Red; return }
$t = Get-ScheduledTask -TaskName 'slskd' -ErrorAction SilentlyContinue
if (-not $t) { Write-Host "slskd no esta instalado todavia. Corra instalar-slskd.ps1: ya lo deja asi." -ForegroundColor Yellow; return }
$a = $t.Actions[0]
if (-not (Test-Path -LiteralPath $a.Execute)) { Write-Host "No encuentro $($a.Execute). No se hizo nada." -ForegroundColor Red; return }
Write-Host "Tarea actual: $($t.Principal.UserId), $(@($t.Triggers | % { $_.CimClass.CimClassName -replace 'MSFT_Task|Trigger','' }) -join ', ')" -ForegroundColor Yellow
Write-Host "Se va a cambiar a: arrancar al encender el server, como SYSTEM, sin ventana."
Write-Host "Programa: $($a.Execute) $($a.Arguments)"
if ((Read-Host "Cambiar? (S/N)") -notmatch '^[sS]') { Write-Host "No se hizo nada." -ForegroundColor Yellow; return }
Stop-ScheduledTask -TaskName 'slskd' -ErrorAction SilentlyContinue
Get-Process slskd -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep 2
$act = New-ScheduledTaskAction -Execute $a.Execute -Argument $a.Arguments -WorkingDirectory $a.WorkingDirectory
$trg = New-ScheduledTaskTrigger -AtStartup
$pri = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName 'slskd' -Action $act -Trigger $trg -Principal $pri -Settings $set -Description 'Cliente Soulseek slskd (web en puerto 5030). Arranca al encender, sin ventana.' -Force | Out-Null
Start-ScheduledTask -TaskName 'slskd'
Start-Sleep 10
$p = Get-Process slskd -ErrorAction SilentlyContinue
$web = $false; try { $web = (Invoke-WebRequest 'http://localhost:5030' -UseBasicParsing -TimeoutSec 10).StatusCode -eq 200 } catch {}
if ($p -and $web) { Write-Host "LISTO - slskd corre como SYSTEM y responde en http://localhost:5030" -ForegroundColor Green }
elseif ($p) { Write-Host "slskd esta corriendo pero la pagina aun no responde; espere un minuto y abra http://localhost:5030" -ForegroundColor Yellow }
else { Write-Host "slskd no arranco. Revise la carpeta de logs junto a la configuracion." -ForegroundColor Red }
}
