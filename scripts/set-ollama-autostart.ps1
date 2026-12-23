# Drop an Ollama tray shortcut into the user Startup folder (no admin needed)
$startup = [Environment]::GetFolderPath('Startup')
$app = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama app.exe'
$lnk = Join-Path $startup 'Ollama.lnk'
$ws = New-Object -ComObject WScript.Shell
$sc = $ws.CreateShortcut($lnk)
$sc.TargetPath = $app
$sc.WorkingDirectory = Split-Path $app
$sc.Description = 'Ollama tray autostart (for Today Mirror local AI)'
$sc.Save()
if (Test-Path $lnk) { Write-Output ("created: " + $lnk) } else { Write-Output "FAILED" }
