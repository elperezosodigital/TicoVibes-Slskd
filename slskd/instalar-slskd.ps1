& {
# Instala solo slskd (version oficial de github.com/slskd/slskd) en el server.
# No borra nada. Las descargas van a Documents\Soulseek Downloads (la carpeta que ya revisa el skill).
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$soul = "$env:USERPROFILE\Documents\Soulseek Downloads"
$app  = 'C:\slskd'
$data = 'C:\slskd\data'

Write-Host "Se va a instalar:" -ForegroundColor Yellow
Write-Host "  slskd (ultima version oficial de GitHub) en $app, con pagina web en http://localhost:5030"
Write-Host "     - arranca solo al encender el server, sin ventana (tarea programada 'slskd' como SYSTEM)"
Write-Host "     - descargas en $soul\complete y a medias en $soul\incomplete"
Write-Host "     - abre en el firewall (solo red privada) el puerto 5030 (web) y 50300 (Soulseek)"
if ((Read-Host "Instalar? (S/N)") -notmatch '^[sS]') { Write-Host "No se hizo nada." -ForegroundColor Yellow; return }

# slskd
Write-Host "`nDescargando slskd..." -ForegroundColor Cyan
$rel = Invoke-RestMethod 'https://api.github.com/repos/slskd/slskd/releases/latest' -Headers @{ 'User-Agent' = 'TicoVibes' }
$asset = $rel.assets | ? { $_.name -match 'win-x64\.zip$' } | select -First 1
if (-not $asset) { throw "No encontre la version para Windows en la ultima publicacion de slskd ($($rel.tag_name))." }
Write-Host "  Version $($rel.tag_name) - $($asset.name)"
$zip = "$env:TEMP\$($asset.name)"
Invoke-WebRequest $asset.browser_download_url -OutFile $zip -UseBasicParsing
foreach ($d in $app, $data, "$soul\complete", "$soul\incomplete") { [IO.Directory]::CreateDirectory($d) | Out-Null }
Get-Process slskd -ErrorAction SilentlyContinue | Stop-Process -Force
Expand-Archive -LiteralPath $zip -DestinationPath $app -Force
Remove-Item -LiteralPath $zip
$exe = Get-ChildItem -LiteralPath $app -Recurse -Filter slskd.exe | select -First 1
if (-not $exe) { throw "No encontre slskd.exe dentro del zip." }

# Configuracion (solo si no existe una)
$yml = "$data\slskd.yml"
if (Test-Path -LiteralPath $yml) { Write-Host "  Ya habia configuracion en $yml; no se toco." -ForegroundColor Yellow } else {
  Write-Host "`nUsuario y clave para entrar a la pagina web de slskd (los escribe usted aqui; no salen en el chat)." -ForegroundColor Yellow
  $wu = Read-Host "  Usuario para la pagina web"
  $wp = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR((Read-Host "  Clave para la pagina web" -AsSecureString)))
  $q = { param($s) "'" + ($s -replace "'", "''") + "'" }
  @(
    "remote_configuration: true",
    "directories:",
    "  incomplete: $(& $q "$soul\incomplete")",
    "  downloads: $(& $q "$soul\complete")",
    "web:",
    "  port: 5030",
    "  authentication:",
    "    username: $(& $q $wu)",
    "    password: $(& $q $wp)",
    "soulseek:",
    "  listen_port: 50300"
  ) | Set-Content -LiteralPath $yml -Encoding UTF8
  $wp = $null
}

# Arranque automatico al iniciar sesion
$act = New-ScheduledTaskAction -Execute $exe.FullName -Argument "--app-dir `"$data`"" -WorkingDirectory $exe.DirectoryName
$trg = New-ScheduledTaskTrigger -AtStartup
$pri = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName 'slskd' -Action $act -Trigger $trg -Principal $pri -Settings $set -Description 'Cliente Soulseek slskd (web en puerto 5030). Arranca al encender, sin ventana.' -Force | Out-Null

# Firewall (solo red privada)
foreach ($r in @(@{n='slskd web 5030'; p=5030}, @{n='slskd Soulseek 50300'; p=50300})) {
  if (-not (Get-NetFirewallRule -DisplayName $r.n -ErrorAction SilentlyContinue)) { New-NetFirewallRule -DisplayName $r.n -Direction Inbound -Protocol TCP -LocalPort $r.p -Action Allow -Profile Private | Out-Null } }

Start-ScheduledTask -TaskName 'slskd'
Start-Sleep 8
if (Get-Process slskd -ErrorAction SilentlyContinue) { Write-Host "`nslskd esta corriendo." -ForegroundColor Green } else { Write-Host "`nslskd no arranco; revise $data\logs" -ForegroundColor Red }
Write-Host "LISTO - slskd en http://localhost:5030 (o http://SERVER-TICOVIBE:5030 desde la red de la casa)." -ForegroundColor Green
}
