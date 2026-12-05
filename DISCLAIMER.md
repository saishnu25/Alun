# Disclaimer

Sinus is a hobby project provided **as is**, with no warranty (see `LICENSE`). Use it at your own risk.

- **Not affiliated.** Sinus is independent and is not affiliated with, endorsed by or sponsored by Microsoft,
  Apple, LibreHardwareMonitor, PawnIO, Elgato (Stream Deck), Spotify, YouTube or any other company whose name or
  logo appears. All trademarks belong to their owners. Logos are used only to show what a button opens.
- **Hardware sensors and PawnIO.** Reading some sensors (such as CPU temperature) needs the separate, optional
  PawnIO kernel driver, which you install yourself (Sinus can start the official installer through winget, only when you press the button) under PawnIO's own terms. Low-level hardware
  access carries inherent risk. Some online games' anti-cheat (for example FACEIT) may refuse to run, or may flag
  your account, while PawnIO or similar drivers are installed. Check your games' rules, and uninstall the driver
  if in doubt. Sinus works without it, with fewer sensors.
- **FPS widget.** It only counts frames from Windows' own graphics events. It does not read or modify any game.
  Still, check your game's rules if you use it in competitive or anti-cheat protected games.
- **Power and system buttons.** Buttons such as Shut down, Restart, Sleep and Hibernate act immediately on your PC
  (after the confirmation you can enable). Unsaved work can be lost.
- **Unsigned installer.** The installer is not code-signed, so Windows SmartScreen may show an "unknown
  publisher" warning. Only install Sinus from this project's official GitHub Releases page.
