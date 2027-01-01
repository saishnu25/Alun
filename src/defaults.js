'use strict';
const crypto = require('crypto');
const { IS_MAC } = require('./platform');

const makeId = (p = 'w') => p + '_' + crypto.randomBytes(4).toString('hex');
const randomPin = () => Array.from({ length: 6 }, () => crypto.randomInt(10)).join('');

const btn = (label, icon, action, extra = {}) => ({ label, icon, action, ...extra });

/** The page of shortcuts for the computer's own system: Windows keys and tools, or their Mac equivalents. */
function systemPage() {
  if (IS_MAC) {
    return {
      name: 'Mac',
      buttons: [
        btn('Force Quit', 'lucide:activity', { type: 'hotkey', keys: 'cmd+alt+esc' }),
        btn('Mission', 'lucide:layout-grid', { type: 'hotkey', keys: 'ctrl+up' }),
        btn('Screenshot', 'lucide:scissors', { type: 'hotkey', keys: 'cmd+shift+4' }),
        btn('Switch app', 'lucide:app-window', { type: 'hotkey', keys: 'cmd+tab' }),
        btn('Finder', 'lucide:folder', { type: 'launch', target: 'Finder', args: [] }),
        btn('Spotlight', 'lucide:search', { type: 'hotkey', keys: 'cmd+space' }),
        btn('Calculator', 'lucide:calculator', { type: 'launch', target: 'Calculator', args: [] }),
        btn('Settings', 'lucide:settings', { type: 'launch', target: 'System Settings', args: [] }),
      ],
    };
  }
  return {
    name: 'Windows',
    buttons: [
      btn('Task Mgr', 'lucide:activity', { type: 'hotkey', keys: 'ctrl+shift+esc' }),
      btn('Desktop', 'lucide:monitor', { type: 'hotkey', keys: 'win+d' }),
      btn('Snip', 'lucide:scissors', { type: 'hotkey', keys: 'win+shift+s' }),
      btn('Alt+Tab', 'lucide:app-window', { type: 'hotkey', keys: 'alt+tab' }),
      btn('Explorer', 'lucide:folder', { type: 'hotkey', keys: 'win+e' }),
      btn('Game Bar', 'lucide:gamepad-2', { type: 'hotkey', keys: 'win+g' }),
      btn('Calculator', 'lucide:calculator', { type: 'launch', target: 'calc.exe', args: [] }),
      btn('Settings', 'lucide:settings', { type: 'hotkey', keys: 'win+i' }),
    ],
  };
}

function powerPage() {
  if (IS_MAC) {
    return {
      name: 'Power',
      buttons: [
        btn('Lock', 'lucide:lock', { type: 'lock' }),
        btn('Sleep', 'lucide:moon', { type: 'command', cmd: 'pmset sleepnow' }, { confirm: true }),
        btn('Restart', 'lucide:rotate-cw', { type: 'command', cmd: "osascript -e 'tell app \"System Events\" to restart'" }, { confirm: true, color: '#f59e0b' }),
        btn('Shut down', 'lucide:power', { type: 'command', cmd: "osascript -e 'tell app \"System Events\" to shut down'" }, { confirm: true, color: '#e5484d' }),
      ],
    };
  }
  return {
    name: 'Power',
    buttons: [
      btn('Lock', 'lucide:lock', { type: 'lock' }),
      btn('Sleep', 'lucide:moon', { type: 'command', cmd: 'rundll32.exe powrprof.dll,SetSuspendState 0,1,0' }, { confirm: true }),
      btn('Hibernate', 'lucide:moon-star', { type: 'command', cmd: 'shutdown /h' }, { confirm: true }),
      btn('Restart', 'lucide:rotate-cw', { type: 'command', cmd: 'shutdown /r /t 5' }, { confirm: true, color: '#f59e0b' }),
      btn('Shut down', 'lucide:power', { type: 'command', cmd: 'shutdown /s /t 5' }, { confirm: true, color: '#e5484d' }),
    ],
  };
}

function defaultPages() {
  return [
    {
      name: 'Media',
      buttons: [
        btn('Prev', 'lucide:skip-back', { type: 'media', key: 'prev' }),
        btn('Play/Pause', 'lucide:play', { type: 'media', key: 'play_pause' }, { color: '#1db954' }),
        btn('Next', 'lucide:skip-forward', { type: 'media', key: 'next' }),
        btn('Mute', 'lucide:volume-x', { type: 'media', key: 'mute' }, { color: '#e5484d' }),
        btn('Vol -', 'lucide:volume-1', { type: 'media', key: 'vol_down' }),
        btn('Vol +', 'lucide:volume-2', { type: 'media', key: 'vol_up' }),
        btn('Spotify', 'brand:spotify', { type: 'url', url: 'https://open.spotify.com' }, { color: '#1db954' }),
        btn('YouTube', 'brand:youtube', { type: 'url', url: 'https://www.youtube.com' }, { color: '#e5484d' }),
      ],
    },
    systemPage(),
    {
      name: 'Stream',
      buttons: [
        btn('Scene 1', 'lucide:clapperboard', { type: 'hotkey', keys: 'ctrl+alt+f13' }, { color: '#3b82f6' }),
        btn('Scene 2', 'lucide:camera', { type: 'hotkey', keys: 'ctrl+alt+f14' }, { color: '#3b82f6' }),
        btn('Scene 3', 'lucide:presentation', { type: 'hotkey', keys: 'ctrl+alt+f15' }, { color: '#3b82f6' }),
        btn('Mic Mute', 'lucide:mic-off', { type: 'hotkey', keys: 'ctrl+alt+f16' }, { color: '#e5484d' }),
        btn('Record', 'lucide:circle-dot', { type: 'hotkey', keys: 'ctrl+alt+f17' }, { color: '#e5484d' }),
        btn('Go Live', 'lucide:radio', { type: 'hotkey', keys: 'ctrl+alt+f18' }, { color: '#8b5cf6' }),
        btn('Replay', 'lucide:rewind', { type: 'hotkey', keys: 'ctrl+alt+f19' }),
        btn('Clip', 'lucide:film', { type: 'hotkey', keys: 'ctrl+alt+f20' }),
      ],
    },
    powerPage(),
  ];
}

const W = (type, x, y, w, h, opts = {}) => ({ id: makeId(), type, x, y, w, h, opts });

function defaultLayouts() {
  return {
    landscape: {
      cols: 12, rows: 12,
      widgets: [
        W('cpu', 0, 0, 3, 4), W('gpu', 3, 0, 3, 4), W('graph', 0, 4, 6, 4, { series: ['cpu', 'gpu'] }),
        W('ram', 0, 8, 3, 2), W('vram', 3, 8, 3, 2), W('net', 0, 10, 3, 2), W('disk', 3, 10, 3, 2),
        W('deck', 6, 0, 6, 12, { cols: 4, pages: defaultPages() }),
      ],
    },
    portrait: {
      cols: 6, rows: 24,
      widgets: [
        W('cpu', 0, 0, 3, 4), W('gpu', 3, 0, 3, 4), W('graph', 0, 4, 6, 4, { series: ['cpu', 'gpu'] }),
        W('ram', 0, 8, 3, 2), W('vram', 3, 8, 3, 2), W('net', 0, 10, 3, 2), W('disk', 3, 10, 3, 2),
        W('deck', 0, 12, 6, 12, { cols: 4, pages: defaultPages() }),
      ],
    },
  };
}

function defaultLayout() {
  return {
    version: 1,
    fine: 1,
    activeProfile: 'main',
    theme: { mode: 'dark', bg: '#1c1b1a', card: '#2a2927', text: '#f1efe8', cpu: '#6ea8fe', gpu: '#a8cbff' },
    profiles: [{ id: 'main', name: 'Main', layouts: defaultLayouts() }],
  };
}

function defaultSettings() {
  return {
    port: 8765,
    pin: randomPin(),
    interval: 1000,
    lhmUrl: 'http://localhost:8085/data.json',
    tempUnit: 'C',
    clock: 'auto',        // the top bar's time: 'auto' follows each device, or '12' / '24'
    startWithWindows: false,
    closeToTray: false,
    tourSeen: false,
    showWhatsNew: true,   // after an update, walk through what changed (once)
    lastSeenVersion: '',  // the version the editor last showed its what's-new tour for
    compactTabs: false,
  };
}

module.exports = { makeId, randomPin, defaultLayout, defaultSettings };
