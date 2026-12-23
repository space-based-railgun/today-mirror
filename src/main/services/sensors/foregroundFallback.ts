export const FOREGROUND_SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class FGWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
  [DllImport("kernel32.dll")] public static extern uint GetTickCount();
}
"@
$cache = @{}
$last = ''
$lastEmit = 0
$info = New-Object FGWin+LASTINPUTINFO
$info.cbSize = [System.Runtime.InteropServices.Marshal]::SizeOf($info)
while ($true) {
  try {
    $h = [FGWin]::GetForegroundWindow()
    if ($h -ne [IntPtr]::Zero) {
      $sb = New-Object System.Text.StringBuilder 1024
      [void][FGWin]::GetWindowText($h, $sb, 1024)
      $title = $sb.ToString()
      $wpid = [uint32]0
      [void][FGWin]::GetWindowThreadProcessId($h, [ref]$wpid)
      $proc = ''
      if ($wpid -gt 0) {
        if (-not $cache.ContainsKey($wpid)) {
          try { $cache[$wpid] = (Get-Process -Id $wpid -ErrorAction Stop).ProcessName } catch { $cache[$wpid] = '' }
        }
        $proc = $cache[$wpid]
      }
      [void][FGWin]::GetLastInputInfo([ref]$info)
      $idleSec = [int](([FGWin]::GetTickCount() - $info.dwTime) / 1000)
      $key = "$wpid|$title"
      $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
      if ($key -ne $last -or ($nowMs - $lastEmit) -ge 30000) {
        $last = $key
        $lastEmit = $nowMs
        $obj = @{ ts = $nowMs; proc = $proc; pid = $wpid; title = $title; idle = $idleSec }
        ($obj | ConvertTo-Json -Compress)
      }
    }
  } catch {}
  Start-Sleep -Milliseconds 2500
}
`
