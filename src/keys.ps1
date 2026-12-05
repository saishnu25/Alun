$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class KB {
  [DllImport("user32.dll")]
  public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")]
  public static extern uint MapVirtualKey(uint code, uint type);
}
"@
Add-Type -AssemblyName System.Windows.Forms
[Console]::Out.WriteLine('ready')
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  try {
    if ($line.StartsWith('K ')) {
      # "K 17:0,16:0,27:0"  = vk:extendedFlag list, pressed in order, released in reverse
      $codes = $line.Substring(2).Split(',')
      # keys go down one by one (with a short pause so Windows registers modifiers, which Alt+Tab needs),
      # are held briefly, then released in reverse order
      foreach ($c in $codes) {
        $p = $c.Split(':')
        $sc = [byte]([KB]::MapVirtualKey([uint32]$p[0], 0))
        [KB]::keybd_event([byte]$p[0], $sc, [uint32]$p[1], [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 25
      }
      Start-Sleep -Milliseconds 80
      [array]::Reverse($codes)
      foreach ($c in $codes) {
        $p = $c.Split(':')
        $sc = [byte]([KB]::MapVirtualKey([uint32]$p[0], 0))
        [KB]::keybd_event([byte]$p[0], $sc, ([uint32]$p[1] -bor 2), [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 15
      }
      [Console]::Out.WriteLine('ok')
    }
    elseif ($line.StartsWith('T ')) {
      $t = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line.Substring(2)))
      [System.Windows.Forms.SendKeys]::SendWait($t)
      [Console]::Out.WriteLine('ok')
    }
    else { [Console]::Out.WriteLine('err unknown command') }
  }
  catch { [Console]::Out.WriteLine('err ' + $_.Exception.Message.Replace("`r", ' ').Replace("`n", ' ')) }
}
