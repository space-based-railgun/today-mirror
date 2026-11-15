# Deep search for the desktop pet "鸽语 1.5"
$kw = [string]::Concat([char]0x9E3D, [char]0x8BED)  # geyu
# 1. Store apps
Get-AppxPackage -ErrorAction SilentlyContinue | Where-Object { $_.Name -like ('*' + $kw + '*') -or $_.Name -like '*geyu*' -or $_.Name -like '*pigeon*' } | ForEach-Object { Write-Output ("[appx] " + $_.Name + " | " + $_.InstallLocation) }
# 2. Desktop shortcuts -> resolve targets (find where the pet actually lives)
$desktop = [Environment]::GetFolderPath('Desktop')
$ws = New-Object -ComObject WScript.Shell
Get-ChildItem -Path $desktop -Filter '*.lnk' -ErrorAction SilentlyContinue | ForEach-Object {
  $t = $ws.CreateShortcut($_.FullName).TargetPath
  if ($t -and ($t -like ('*' + $kw + '*') -or $_.BaseName -like ('*' + $kw + '*'))) {
    Write-Output ("[lnk] " + $_.FullName + " -> " + $t)
  }
}
# 3. Deep file search in user profile (excluding heavy caches) and E:
$dirs = @("$env:USERPROFILE", "$env:APPDATA", "$env:LOCALAPPDATA\Programs", 'E:\')
foreach ($d in $dirs) {
  if (Test-Path $d) {
    Get-ChildItem -Path $d -Recurse -Depth 5 -Force -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -like ('*' + $kw + '*') } |
      Select-Object -First 15 |
      ForEach-Object { Write-Output ("[file] " + $_.FullName + " | " + $_.Length) }
  }
}
Write-Output "done"
