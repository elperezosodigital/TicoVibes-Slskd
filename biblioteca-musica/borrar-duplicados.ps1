& {
# Envia a la Papelera TODO el contenido de _Duplicados (aprobado: 107 archivos).
# No toca nada fuera de _Duplicados. Si encuentra una cantidad distinta, se detiene sin hacer nada.
Add-Type -AssemblyName Microsoft.VisualBasic
$dup = 'C:\TicoVibes\recursos\_Duplicados'
$tope = 107
$arch = @(Get-ChildItem -LiteralPath $dup -Recurse -File | ? { $_.FullName.StartsWith("$dup\", [StringComparison]::OrdinalIgnoreCase) })
if ($arch.Count -ne $tope) { Write-Host "En _Duplicados hay $($arch.Count) archivos y se aprobaron $tope. No se hizo nada." -ForegroundColor Red; return }
$arch | % { Write-Host "  $($_.FullName.Substring($dup.Length + 1))" }
$gb = ($arch | Measure-Object Length -Sum).Sum / 1GB
Write-Host ("{0} archivos, {1:N2} GB, van a la Papelera de reciclaje. Solo dentro de _Duplicados; la biblioteca no se toca." -f $arch.Count, $gb) -ForegroundColor Yellow
if ((Read-Host "Enviar a la Papelera? (S/N)") -notmatch '^[sS]') { Write-Host "No se hizo nada." -ForegroundColor Yellow; return }
$n = 0
foreach ($f in $arch) { try { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($f.FullName, 'OnlyErrorDialogs', 'SendToRecycleBin'); $n++ } catch { Write-Host "ERROR: $($f.FullName) - $($_.Exception.Message)" -ForegroundColor Red } }
Get-ChildItem -LiteralPath $dup -Recurse -Directory | Sort-Object { $_.FullName.Length } -Descending | % { if (-not (Get-ChildItem -LiteralPath $_.FullName -Force)) { Remove-Item -LiteralPath $_.FullName } }
Write-Host "LISTO - $n archivos enviados a la Papelera. Quedan en _Duplicados: $(@(Get-ChildItem -LiteralPath $dup -Recurse -File).Count)" -ForegroundColor Green
}
