<p align="center"><img src="assets/logo-wordmark.png" alt="Alun" width="220"></p>

# Alun

**Turn any current/old smart device (like a phone or tablet) into a live PC side screen (CPU/GPU/RAM/temps/FPS) and Stream Deck-style button deck with a drag-and-drop layout editor.**

Alun shows your PC's CPU, GPU, RAM, network, disk, temperatures and in-game FPS on a phone, tablet or other smart device next to your
monitor, and doubles as a Stream Deck-style grid of buttons (media keys, app launchers, hotkeys, power controls).
You design the whole screen yourself in a built-in drag-and-drop editor.

> Works on any phone, tablet, smart display or browser on the same network, iPhone or Android. Built and tested with an old iPhone running Safari as a Home Screen app.

## Features

- **Live stats:** CPU and GPU load, temperature, clock and power; RAM and VRAM; network and disk speed; load graph;
  any sensor your hardware exposes. The load graph shows the current CPU and GPU percentage next to its legend and on its gridlines.
- **Media player:** shows what is playing on the PC (Spotify, YouTube in a browser, most music and video players), with cover art, a scrubber you can drag to jump through the track, and previous / play-pause / next buttons.
- **FPS widget:** frame rate of the game you're in, with 1% low and frame time.
- **Button deck:** pages of buttons that send hotkeys and media keys, open apps, websites or files, type text, or run
  commands. Lock, sleep, hibernate, restart and shut down are included (with optional confirmation). On a touch
  screen, swipe left or right to change page (a mouse can drag too). Each tap lights the button's outline in your accent colour straight away.
- **Full layout editor:** drag to move, drag any corner to resize, a grid you can grow or shrink, landscape and portrait
  layouts, several profiles (for example Gaming and Work), undo and redo.
- **Themes:** dark and light, with matching accent colours.
- **Built-in sensors:** a small helper reads hardware sensors itself, so you don't need to keep another monitoring app open.
- **Private by design:** no accounts, no telemetry; everything stays on your own network. See [PRIVACY.md](PRIVACY.md).
- **Quits cleanly:** closing Alun stops everything it started.

## Install

### Option A: installer (recommended, once a release is published)
1. Download `Alun-Setup-<version>.exe` from the [Releases](../../releases) page and run it.
   Windows may show an "unknown publisher" warning because the installer isn't code-signed: choose **More info**, then **Run anyway**.
2. Alun checks GitHub for new versions and updates itself.

### Option B: run from source
Needs [Node.js](https://nodejs.org) (LTS). For the built-in sensors you also need the free
[.NET 10 SDK](https://dotnet.microsoft.com/download) once, to build the sensor helper.

```
git clone https://github.com/saishnu25/Alun.git
cd Alun
Start Alun.bat
```

The first run installs packages and builds the helper. After that you can use `Start Alun (hidden).vbs` to start without a console window.

## Connect your device

1. Open the **Connect** tab in Alun: it shows a QR code, the address and a PIN.
2. On the device (same Wi-Fi) open the address in its browser (Safari on iPhone, Chrome on Android) and enter the PIN.
3. Add it to your Home Screen for a full-screen app with no browser bars: on iPhone use Share, then **Add to Home Screen**; on Android use the browser menu, then **Install app** or **Add to Home screen**.

If the device can't connect, allow Alun through Windows Firewall on **Private** networks, and make sure your router's
"client isolation" is off.

## Hardware sensors

Windows doesn't expose most sensors to normal apps, so Alun includes `AlunSensors`, a tiny helper built on
[LibreHardwareMonitorLib](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor).

1. In Alun open **Settings > Hardware Sensors (Built-In)** and press **Install helper**. Windows asks for administrator
   approval **once**; Alun itself keeps running as a normal app.
2. Alun starts the helper when it opens and stops it when it closes.
3. If Settings says **Installed but not running**, give it up to 20 seconds (some laptops are slow to open their hardware), then press **Restart helper**. Alun already retries once on its own at startup. The helper writes what went wrong to `C:\Program Files\Alun\Sensors\helper.log`, and Settings shows the Windows task result code. If it still will not start, press **Repair / update**, and check that antivirus or Windows Smart App Control is not blocking the unsigned helper.

The helper is installed in `C:\Program Files\Alun\Sensors`, where only administrators can change it. (Before
v1.0.3 it went in your user folder, which any program running as you could change; Alun offers to move it.)

**PawnIO (optional).** Some readings (mainly CPU temperature and some motherboard sensors) need the separate
[PawnIO](https://pawnio.eu) driver. If it's missing, Settings > Hardware Sensors (Built-In) shows an **Install PawnIO** button that
installs it through Windows' own package manager (`winget`, official source) after one admin prompt. Alun doesn't bundle or
redistribute it. Without it Alun still works: usage, RAM, disk, network, NVIDIA GPU stats and the FPS widget all keep
working. Some anti-cheat systems dislike kernel drivers; see [DISCLAIMER.md](DISCLAIMER.md).

## FPS widget

Add **FPS** from the widget list. The sensor helper counts frames from Windows' own graphics events (the same
technique as Intel PresentMon), so no extra app is needed. It works for DirectX games; Vulkan and some
fullscreen-exclusive games may not be counted. It reads nothing from the game itself.

## Media player

Add **Media player** from the widget list. It shows the title, artist, album and cover of whatever Windows
considers the current media session (the same source as the volume pop-up), and keeps the position moving on the device.
Drag the bar to jump to a point in the track, or use the previous / play-pause / next buttons. In the editor you can turn the cover art and the buttons off.

- It needs Windows 10 or 11 and works with any player that reports to Windows' media controls. Players that don't report a track length (some live streams) show the bar without a draggable handle.
- Alun only reads this while a Media player widget is on a layout and a device or the Alun window is open. It uses a small PowerShell process, no admin rights and no extra install.
- If two players are active, the one that is actually playing is shown.

## First-time tour

The first time you open Alun it shows a short guided tour. Replay it any time with the **?** button at the top or Settings > Help > **Take the tour**.

## HTTPS for the device

Devices always connect over HTTPS, so what travels over your Wi-Fi (including the PIN) is encrypted. Alun creates its own self-signed certificate (kept in your config folder), so the first time, the device shows a "not private" warning that you accept once (Advanced, or Show Details on iPhone). It is not a publicly trusted certificate. An old `http://` address or Home Screen shortcut is sent on to the `https://` one. The Alun window on the PC itself uses plain http on `127.0.0.1`, which never leaves the PC.

## Updating

- **Installed app:** automatic, you never need to run the installer again. Alun offers to restart when an update has downloaded. Settings > Updates shows your version and has a **Check for updates** button.
- **From source:** pull the latest files (keep `node_modules`) and start it again.
- After an update that changes the sensor helper, press **Repair / update** in Settings > Hardware Sensors (Built-In) (one admin prompt).

After an update, Alun shows a short "What's new" tour once, for releases that have something worth pointing out (small fixes stay quiet). Turn it off in Settings > Help > **Show what's new after updates**, or replay the latest one with the **What's new** button there.

Your layouts and settings live in `%APPDATA%\Alun\config` and are never touched by updates.

## Publishing a release (maintainers)

Pushing a version tag builds the installer on GitHub and publishes it:

```
git tag v1.0.0
git push origin v1.0.0
```

See [`.github/workflows/release.yml`](.github/workflows/release.yml). Installed copies find new releases automatically.

## Security

- The device needs the PIN and only ever receives button IDs and labels, never the commands behind them.
- Commands and settings can only be edited from the Alun window on the PC.
- The device connection is plain HTTP on your home network: **never expose the port to the internet.**
- Hotkeys can't be sent into windows running as administrator unless Alun is too.

Details and how to report a problem: [SECURITY.md](SECURITY.md).

## Troubleshooting

- **Port busy:** change it in Settings (type a port or press the dice, then Apply).
- **Device address changed:** your PC got a new IP. Reserve it in your router, or re-add the Home Screen icon.
- **Hibernate does nothing:** turn hibernation on once with `powercfg /h on` in an administrator Command Prompt.
- **Media player shows no cover art:** not every player gives Windows a cover picture. To see what Windows is told, play something and run `powershell -ExecutionPolicy Bypass -File tools\media-test.ps1` from the Alun folder.
- **Headless mode (no window):** `npm run headless`.

## Credits and licences

Alun is released under the [MIT licence](LICENSE). It builds on the work of others, listed with their licences in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) and the [`licenses/`](licenses) folder:
LibreHardwareMonitor (MPL-2.0), Lucide icons (ISC), Simple Icons (CC0), Electron, .NET and TraceEvent (MIT) and others.

Alun is an independent project and is not affiliated with or endorsed by any company whose name or logo appears in it.
Brand logos belong to their owners. Use at your own risk: [DISCLAIMER.md](DISCLAIMER.md).
