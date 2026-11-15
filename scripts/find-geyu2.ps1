# Search installed apps / start menu / user profile for the keyword (built from char codes to stay ASCII-safe)
$kw = [string]::Concat([char]0x9E3D, [char]0x8BED)
$roots = @('HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall','HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall')
foreach ($r in $roots) {
  Get-ChildItem -Path $r -ErrorAction SilentlyContinue | ForEach-Object {
    $p = Get-ItemProperty -Path $_.PSPath -ErrorAction SilentlyContinue
    if ($p.DisplayName -like ('*' + $kw + '*')) { Write-Output ("[installed] " + $p.DisplayName + " | " + $p.InstallLocation) }
  }
}
foreach ($s in @("$env:APPDATA\Microsoft\Windows\Start Menu","$env:ProgramData\Microsoft\Windows\Start Menu")) {
  Get-ChildItem -Path $s -Recurse -ErrorAction SilentlyContinue | Where-Object { $_.Name -like ('*' + $kw + '*') } | Select-Object -First 5 | ForEach-Object { Write-Output ("[startmenu] " + $_.FullName) }
}
Get-ChildItem -Path "$env:USERPROFILE" -ErrorAction SilentlyContinue | Where-Object { $_.Name -like ('*' + $kw + '*') } | ForEach-Object { Write-Output ("[profile] " + $_.FullName) }
Write-Output "done"
