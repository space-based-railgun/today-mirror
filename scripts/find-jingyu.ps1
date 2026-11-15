# Find the Jingyu Live2D Agent repository
$keywords = @('Live2D', 'Jingyu', 'Jingyu')
$dirs = @('E:\', 'D:\', "$env:USERPROFILE\Documents", "$env:USERPROFILE\Desktop", "$env:USERPROFILE\Downloads", "$env:USERPROFILE\.deepseek", "$env:USERPROFILE\deepseek", "$env:APPDATA")
foreach ($d in $dirs) {
  if (Test-Path $d) {
    Get-ChildItem -Path $d -Recurse -Depth 3 -Directory -ErrorAction SilentlyContinue |
      Where-Object {
        $n = $_.Name
        ($n -like '*Live2D*') -or ($n -like '*Jingyu*') -or ($n -like '*Jingyu*')
      } |
      Select-Object -First 15 |
      ForEach-Object { Write-Output ("[dir] " + $_.FullName) }
  }
}
Write-Output "done"
