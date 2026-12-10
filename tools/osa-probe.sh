#!/bin/bash
# Temporary: finds out which AppleScript shapes compile against the real Music app.
dir=$(mktemp -d)
try() {
  name="$1"; shift
  printf '%s\n' "$@" > "$dir/$name.applescript"
  if out=$(osacompile -o "$dir/$name.scpt" "$dir/$name.applescript" 2>&1); then echo "PASS  $name"; else echo "FAIL  $name :: $out" | head -2; fi
}
try a1_st_inside 'tell application "Music"' 'set st to 1' 'end tell'
try a2_pst_inside 'tell application "Music"' 'set pst to 1' 'end tell'
try a3_st_outside 'set st to 1'
try a4_state_st 'tell application "Music"' 'set st to (player state as text)' 'end tell'
try a5_state_pst 'tell application "Music"' 'set pst to (player state as text)' 'end tell'
try a6_state_get 'tell application "Music"' 'set pst to player state' 'end tell' 'set pst to pst as text'
try a7_track 'tell application "Music"' 'set trk to current track' 'set nm to (name of trk)' 'end tell'
try a8_t_inside 'tell application "Music"' 'set t to current track' 'end tell'
try a9_out_d 'set d to character id 31' 'set out to ""' 'set out to out & "x" & d & linefeed' 'return out'
try b1_full_music 'set d to character id 31' 'set out to ""' 'try' '  tell application "Music"' '    set pst to (player state as text)' '    if pst is "playing" or pst is "paused" then' '      set trk to current track' '      set out to out & "Music" & d & pst & d & (name of trk) & d & (artist of trk) & d & (album of trk) & d & ((round ((duration of trk) * 1000)) as text) & d & ((round ((player position) * 1000)) as text) & d & ((persistent ID of trk) as text) & linefeed' '    end if' '  end tell' 'end try' 'return out'
try b2_full_music_t 'set d to character id 31' 'set out to ""' 'try' '  tell application "Music"' '    set pst to (player state as text)' '    if pst is "playing" or pst is "paused" then' '      set t to current track' '      set out to out & "Music" & d & pst & d & (name of t) & d & (artist of t) & d & (album of t) & d & ((round ((duration of t) * 1000)) as text) & d & ((round ((player position) * 1000)) as text) & d & ((persistent ID of t) as text) & linefeed' '    end if' '  end tell' 'end try' 'return out'
