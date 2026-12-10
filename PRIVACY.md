# Privacy

Alun does not collect, store or send any personal data to its author or to any analytics service. There are no
accounts, no telemetry and no advertising.

What stays on your own network and PC:
- Your layouts and settings are stored in `%APPDATA%\Alun\config` on your PC (on a Mac: `~/Library/Application Support/Alun/config`).
- If you add a Media player widget, the title, artist, album, cover art and position of what is playing on your PC go to the devices you connect, the same way, and are never stored or sent anywhere else.
- The hardware readings (CPU, GPU, RAM, temperatures, FPS and so on) go from your PC to the devices you connect,
  over your local Wi-Fi, protected by the PIN. They are not sent anywhere else.

The only internet connections Alun makes:
- The installed (packaged) app checks **GitHub Releases** for a newer version and downloads it. GitHub receives the
  normal information any web request carries (such as your IP address). This does not happen when you run it from
  source with `Start Alun.bat`.
- On a Mac with Spotify, the Media player widget fetches the current album cover from Spotify's own image server (the address Spotify itself reports for the track), so Spotify sees that request. Apple Music covers are read from the app and not downloaded.
- Buttons you create (for example "open YouTube") open the address you set, in your normal browser.

If you add your own buttons, hotkeys or commands, you are responsible for what they do.
