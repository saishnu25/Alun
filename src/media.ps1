$ErrorActionPreference = 'Stop'
# Reads "now playing" from Windows (the same source as the volume flyout) and can seek / skip.
# Talks to Sinus over stdin/stdout, one line in, one line out:
#   P            -> ok <json|null>   what is playing now
#   A            -> ok {mime,data,err}   cover art of what is playing
#   C toggle|next|prev -> ok
#   S <ms>       -> ok   jump to this position
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
  $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
  $null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
  $null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
  $null = [Windows.Storage.Streams.IInputStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
  $null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
  function Await($op, [Type]$type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
    if (-not $task.Wait([int]4000)) { throw 'timed out' }
    $task.Result
  }
  $mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
} catch {
  [Console]::Out.WriteLine('unsupported')
  exit 0
}

# the session Windows calls current, unless another one is the one actually playing
function PickSession {
  $cur = $mgr.GetCurrentSession()
  if ($cur -ne $null -and [string]$cur.GetPlaybackInfo().PlaybackStatus -eq 'Playing') { return $cur }
  foreach ($x in $mgr.GetSessions()) { if ([string]$x.GetPlaybackInfo().PlaybackStatus -eq 'Playing') { return $x } }
  return $cur
}

function Poll {
  $s = PickSession
  if ($s -eq $null) { return 'null' }
  $p = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
  if (-not $p.Title -and -not $p.Artist) { return 'null' }
  $pi = $s.GetPlaybackInfo(); $tl = $s.GetTimelineProperties()
  $status = switch ([string]$pi.PlaybackStatus) { 'Playing' { 'playing' } 'Paused' { 'paused' } default { 'stopped' } }
  $dur = ($tl.EndTime - $tl.StartTime).TotalMilliseconds
  $pos = ($tl.Position - $tl.StartTime).TotalMilliseconds
  $rate = 1.0
  if ($pi.PlaybackRate -ne $null -and [double]$pi.PlaybackRate -gt 0) { $rate = [double]$pi.PlaybackRate }
  if ($status -eq 'playing') {
    # the position was true at LastUpdatedTime: move it on by the time since (ignore a missing or absurd timestamp)
    $since = ([DateTimeOffset]::UtcNow - $tl.LastUpdatedTime).TotalMilliseconds
    if ($tl.LastUpdatedTime.Year -ge 2000 -and $since -gt 0 -and $since -lt 21600000) { $pos += $since * $rate }
  }
  if ($dur -lt 0) { $dur = 0 }
  if ($pos -lt 0) { $pos = 0 }
  if ($dur -gt 0 -and $pos -gt $dur) { $pos = $dur }
  $c = $pi.Controls
  $o = [ordered]@{
    key = "$($s.SourceAppUserModelId)|$($p.Title)|$($p.Artist)|$($p.AlbumTitle)|$([int][math]::Round($dur / 1000))"
    app = [string]$s.SourceAppUserModelId
    title = [string]$p.Title; artist = [string]$p.Artist; album = [string]$p.AlbumTitle
    status = $status
    pos = [math]::Round($pos); dur = [math]::Round($dur); rate = $rate
    seek = [bool]($c.IsPlaybackPositionEnabled -and $dur -gt 0)
    prev = [bool]$c.IsPreviousEnabled; next = [bool]$c.IsNextEnabled
    toggle = [bool]($c.IsPlayPauseToggleEnabled -or $c.IsPlayEnabled -or $c.IsPauseEnabled)
  }
  return ($o | ConvertTo-Json -Compress)
}

# cover art as { mime, data (base64), err }. Reading the bytes is tried two ways, shrinking to a small jpeg is a bonus
# that is skipped if it fails, and every failure is reported in err so it can be seen instead of swallowed.
$script:artErr = ''
function ReadBytes($st) {
  try {
    # the stream comes back as a bare COM object that PowerShell can't match to the overloads, so call through reflection
    $asRead = [System.IO.WindowsRuntimeStreamExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsStreamForRead' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IInputStream' } | Select-Object -First 1
    $net = $asRead.Invoke($null, @($st))
    $ms = New-Object System.IO.MemoryStream
    $net.CopyTo($ms)
    if ($ms.Length -gt 0) { return ,$ms.ToArray() }
    $script:artErr += 'stream was empty; '
  } catch { $script:artErr += 'stream: ' + $_.Exception.Message + '; ' }
  try {
    $in = $st.GetType().GetMethod('GetInputStreamAt').Invoke($st, @([uint64]0))
    $reader = [Windows.Storage.Streams.DataReader]::new($in)
    $n = Await ($reader.LoadAsync([uint32]$st.Size)) ([uint32])
    $bytes = New-Object byte[] $n
    $reader.ReadBytes($bytes)
    if ($bytes.Length -gt 0) { return ,$bytes }
  } catch { $script:artErr += 'reader: ' + $_.Exception.Message + '; ' }
  return $null
}
function Shrink($bytes) {
  Add-Type -AssemblyName System.Drawing
  $ms = New-Object System.IO.MemoryStream(,$bytes)
  $img = [System.Drawing.Image]::FromStream($ms)
  $k = [math]::Min(1.0, 200.0 / [math]::Max($img.Width, $img.Height))
  $w = [math]::Max(1, [int]($img.Width * $k)); $h = [math]::Max(1, [int]($img.Height * $k))
  $bmp = New-Object System.Drawing.Bitmap($w, $h)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.DrawImage($img, 0, 0, $w, $h)
  $g.Dispose(); $img.Dispose()
  $out = New-Object System.IO.MemoryStream
  $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Jpeg)
  $bmp.Dispose()
  return ,$out.ToArray()
}
function Art {
  $script:artErr = ''
  $s = PickSession
  if ($s -eq $null) { return '{"err":"nothing is playing"}' }
  $p = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
  if ($p.Thumbnail -eq $null) { return '{"err":"this player gives Windows no cover picture"}' }
  $st = Await ($p.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
  $mime = [string]$st.ContentType
  $bytes = ReadBytes $st
  if ($bytes -eq $null) { return (@{ err = $script:artErr } | ConvertTo-Json -Compress) }
  try { $bytes = Shrink $bytes; $mime = 'image/jpeg' } catch { $script:artErr += 'resize: ' + $_.Exception.Message + '; ' }
  if ($bytes.Length -gt 3145728) { return '{"err":"cover picture is too large"}' }
  return (@{ mime = $mime; data = [Convert]::ToBase64String($bytes); err = $script:artErr } | ConvertTo-Json -Compress)
}

[Console]::Out.WriteLine('ready')
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  try {
    if ($line -eq 'P') { [Console]::Out.WriteLine('ok ' + (Poll)) }
    elseif ($line -eq 'A') { [Console]::Out.WriteLine('ok ' + (Art)) }
    elseif ($line.StartsWith('C ')) {
      $s = PickSession
      if ($s -eq $null) { throw 'nothing is playing' }
      $cmd = $line.Substring(2).Trim()
      if ($cmd -eq 'toggle') { $null = Await ($s.TryTogglePlayPauseAsync()) ([bool]) }
      elseif ($cmd -eq 'next') { $null = Await ($s.TrySkipNextAsync()) ([bool]) }
      elseif ($cmd -eq 'prev') { $null = Await ($s.TrySkipPreviousAsync()) ([bool]) }
      else { throw 'unknown command' }
      [Console]::Out.WriteLine('ok null')
    }
    elseif ($line.StartsWith('S ')) {
      $s = PickSession
      if ($s -eq $null) { throw 'nothing is playing' }
      $ms = [double]$line.Substring(2)
      $tl = $s.GetTimelineProperties()
      $ticks = [long](($tl.StartTime.TotalMilliseconds + $ms) * 10000)
      $null = Await ($s.TryChangePlaybackPositionAsync($ticks)) ([bool])
      [Console]::Out.WriteLine('ok null')
    }
    else { [Console]::Out.WriteLine('err unknown command') }
  }
  catch { [Console]::Out.WriteLine('err ' + $_.Exception.Message.Replace("`r", ' ').Replace("`n", ' ')) }
}
