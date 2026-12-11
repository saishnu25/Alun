# Third-party notices

Alun includes or uses the following open-source components. Thank you to their authors.

## LibreHardwareMonitor / LibreHardwareMonitorLib (MPL-2.0)

Alun's hardware-sensor helper (`AlunSensors.exe`, source in `helper/AlunSensors/`) is built on the
**LibreHardwareMonitorLib** NuGet package (version 0.9.6), unmodified.

- Project: https://github.com/LibreHardwareMonitor/LibreHardwareMonitor
- Package: https://www.nuget.org/packages/LibreHardwareMonitorLib
- Licence: Mozilla Public License 2.0, full text in `licenses/LibreHardwareMonitor-MPL-2.0.txt`
- Copyright: the LibreHardwareMonitor contributors (derived from Open Hardware Monitor by Michael Möller).

The library is used as-is, **without modification**. The MPL-2.0 applies to the library's own files; Alun's
own code (everything else in this folder) is separate. The complete corresponding source of the library
is available at the project URL above. If you receive `AlunSensors.exe`, you may obtain the library
source from there, and rebuild the helper yourself with `helper/build-helper.bat`.

Libraries LibreHardwareMonitorLib itself depends on (pulled in by NuGet when the helper is built):

| Package | Licence (as declared on NuGet) |
|---|---|
| DiskInfoToolkit 1.1.2 | MPL-2.0 |
| RAMSPDToolkit-NDD 1.4.2 | MPL-2.0 |
| HidSharp 2.6.4 | see the licence file inside the package (James Bellinger) |
| Mono.Posix.NETStandard 1.0.0 | MIT (Microsoft / Mono) |
| System.IO.Ports, System.Management, System.Threading.AccessControl | MIT (Microsoft .NET) |
| Microsoft.Diagnostics.Tracing.TraceEvent 3.1.30 (used by Alun for the FPS widget) | MIT (Microsoft), `licenses/TraceEvent-MIT.txt` |

The published `AlunSensors.exe` is a self-contained .NET 10 application and so also contains the
.NET runtime (MIT, © .NET Foundation and contributors, https://github.com/dotnet/runtime).

## PawnIO (not bundled, installed on request)

Reading some CPU sensors (for example temperatures) needs a kernel driver. Current LibreHardwareMonitor uses
**PawnIO** for this (https://pawnio.eu, by namazso). Alun does **not** include or redistribute PawnIO. If you
press **Install PawnIO** in Settings, Alun asks Windows' own package manager (`winget install namazso.PawnIO`) to fetch
and install it from its official source, after you approve the administrator prompt. PawnIO has its own licence and
terms. Some anti-cheat systems object to kernel drivers; see DISCLAIMER.md.

## Icons

- **Lucide** (ISC licence): https://lucide.dev (`licenses/Lucide-ISC.txt`, `ui/icons/LICENSES.txt`)
- **Simple Icons** (CC0 1.0): https://simpleicons.org (`licenses/SimpleIcons-CC0.txt`)
  Brand icons remain trademarks of their respective owners.

## JavaScript / Electron dependencies (MIT unless noted)

- Electron (MIT): https://www.electronjs.org
- ws (MIT): https://github.com/websockets/ws
- qrcode (MIT): https://github.com/soldair/node-qrcode
- systeminformation (MIT): https://github.com/sebhildebrandt/systeminformation
- electron-updater (MIT): https://github.com/electron-userland/electron-builder
- electron-builder (build tool only, not shipped) (MIT)

The installer also contains Electron's Chromium and Node.js components; their licence notices are installed next to
the app (`LICENSE.electron.txt`, `LICENSES.chromium.html`).

Each package's own licence text is included in `node_modules/<package>/LICENSE`.

---
LibreHardwareMonitor® and other names are the property of their respective owners; Alun is an independent
project and is not affiliated with or endorsed by them.

## Logo
The Alun logo was supplied by the project owner for use in this project.

---
Alun itself is released under the MIT licence (see `LICENSE`).

## jsQR (Apache-2.0)

The device page reads the QR code from the phone's camera with **jsQR** (https://github.com/cozmo/jsQR, version 1.4.0),
used unmodified as `ui/device/vendor/jsQR.js` (only on browsers without a built-in QR reader). Licence: Apache License 2.0,
full text in `licenses/jsQR-Apache-2.0.txt`. Copyright Cosmo Wolfe.
