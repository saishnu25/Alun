# Security

## How Sinus is protected
- The phone needs a PIN. The phone only receives button IDs and labels, never the commands behind them.
- Commands, hotkeys and settings can only be edited from the Sinus window on the PC (local connection plus a
  random token generated on every launch).
- The phone connection is plain HTTP on your home network. **Do not expose the port to the internet** (no
  port-forwarding). Use only networks you trust.
- The optional sensor helper runs with administrator rights (so it can read hardware sensors) but only answers
  on `127.0.0.1` (this PC), never on the network.

## Reporting a problem
Please open a private security advisory on the GitHub repository (Security tab -> Report a vulnerability), or open an
issue without sensitive details if that is not available. Please give me a reasonable time to fix it before
publishing details.
