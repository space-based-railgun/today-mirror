# 搜索「鸽语 1.5」：真实桌面/公共桌面/下载/文档/各盘根，深度 2
$desktop = [Environment]::GetFolderPath('Desktop')
Write-Output ("real desktop: " + $desktop)
$dirs = @($desktop, "$env:USERPROFILE\Downloads", "$env:USERPROFILE\Documents", 'C:\Users\Public\Desktop', 'E:\', 'D:\', "$env:USERPROFILE\OneDrive") | Select-Object -Unique
foreach ($d in $dirs) {
  if (Test-Path $d) {
    Get-ChildItem -Path $d -Recurse -Depth 2 -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -like '*鸽语*' } |
      Select-Object -First 10 |
      ForEach-Object { Write-Output ("[hit] " + $_.FullName + " | " + $_.Length) }
  }
}
Write-Output "done"
