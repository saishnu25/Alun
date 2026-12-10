// "What's new" tour shown once after an update. Add an entry here for every release worth telling people about (new
// features, renames, anything that asks them to do something). Releases without an entry stay quiet.
// Steps are the same shape as the main tour's: { tab?, target?, side?, title, text }.

export const RELEASES = [
  {
    version: '1.3.3',
    steps: [
      { tab: 'settings', title: 'New names for the appearances', text: 'The backgrounds and accent colours are now named after famous seas, straits and reefs, like the Strait of Dover, Mariana Trench and Great Barrier Reef. The colours are the same, and your choice was kept. Find them in Settings under Appearance.' },
    ],
  },
  {
    version: '1.3.0',
    steps: [
      { title: 'Sinus is now Alun', text: 'Same app, with a new name and logo. Alun means "waves" in Malay. Your layouts and settings were carried over, and your device connects as before. If you saved a shortcut on your phone\'s Home Screen, re-add it to get the new name and icon.' },
      { tab: 'settings', target: '#helper-sec', side: 'top', title: 'Move the sensor helper over', text: 'The sensor helper was renamed too. If you use it, press Update helper here once (one administrator prompt) so it moves to the new name. Until you do, it keeps working as before.' },
    ],
  },
  {
    version: '1.2.0',
    steps: [
      { title: 'New: Media player widget', text: 'Add a Media player to a layout to show what is playing on this PC, with cover art, a position bar you can drag, and play, skip and previous buttons. It works with Spotify, browsers and most players.' },
    ],
  },
];

const parts = (v) => String(v || '').split('.').map((n) => parseInt(n, 10) || 0);
export function cmp(a, b) {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); }
  return 0;
}

const CLOSING = { tab: 'settings', target: '#help-sec', side: 'top', title: 'That is all', text: 'You can turn these updates tours off here under Help, and bring this one back any time with "What\'s new".' };

/**
 * Steps for everything released after `last` (the version the user last saw) up to `current`, newest first, or null when
 * there is nothing to say. An unknown `last` (settings from before this existed) only gets the newest release, so nobody
 * is walked through a long history. `latestOnly` is for the manual "What's new" button.
 */
export function whatsNewSteps(last, current, { latestOnly = false } = {}) {
  let list = RELEASES.filter((r) => cmp(r.version, current) <= 0 && (latestOnly || !last || cmp(r.version, last) > 0));
  list.sort((a, b) => cmp(b.version, a.version));
  if (latestOnly || !last) list = list.slice(0, 1);
  if (!list.length) return null;
  return [...list.flatMap((r) => r.steps), CLOSING];
}
