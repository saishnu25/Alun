# Security

## How Sinus is protected
- The device needs a PIN. The device only receives button IDs and labels, never the commands behind them. With a Media player widget, a connected device can also pause, skip and seek the media that is playing on the PC, and nothing else.
  After 10 wrong PINs a device is locked out for 5 minutes.
- Commands, hotkeys and settings can only be edited from the Sinus window on the PC (local connection plus a
  random token generated on every launch). The editor pages and the settings API don't answer the network at all.
- Devices connect over HTTPS with a certificate Sinus makes itself, so the PIN and everything else on your Wi-Fi is
  encrypted. Plain `http://` from the network is redirected to HTTPS, and unencrypted WebSocket logins are refused.
  **Do not expose the port to the internet** (no port-forwarding). Use only networks you trust.
- Pages are served with a strict Content-Security-Policy (scripts only from Sinus itself), no framing, and no-sniff.
- The optional sensor helper runs with administrator rights (so it can read hardware sensors) but only answers
  on `127.0.0.1` (this PC), never on the network. Because Windows starts it with administrator rights without
  asking, it is installed in `C:\Program Files\Sinus\Sensors`, where only administrators can change it, and the
  install script is handed to the elevated PowerShell directly instead of through a temporary file.
- Updates come from this repository's GitHub Releases over HTTPS and are checked against the SHA-512 listed in the
  release before installing.

## Known limitations
- The installer and the sensor helper are not code-signed, so Windows SmartScreen may warn on first install.
- Anything already running on your PC as you can change the per-user Sinus install itself; Sinus can't defend
  against malware that is already on the PC.

## Reporting a problem
Please open a private security advisory on the GitHub repository (Security tab -> Report a vulnerability), or open an
issue without sensitive details if that is not available. Please give me a reasonable time to fix it before
publishing details.
