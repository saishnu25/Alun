# Diagnostic for the Media player: play something, then run
#   powershell -ExecutionPolicy Bypass -File tools\media-test.ps1
# It asks the same reader Sinus uses what is playing and for its cover, and prints the answers (long lines are cut).
$script = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) '..\src\media.ps1'
$out = "P`nA`n" | powershell -NoProfile -ExecutionPolicy Bypass -File $script
foreach ($l in $out) { if ($l.Length -gt 400) { $l.Substring(0, 400) + " ... ($($l.Length) characters)" } else { $l } }
