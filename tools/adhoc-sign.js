'use strict';
/* electron-builder hook (build.afterPack). On Apple Silicon a Mac app must carry at least an "ad-hoc" signature (a
   signature with no certificate behind it) or macOS refuses to open it as "damaged". Packaging changes the app, which
   breaks the signature Electron ships with, so sign it again here. This is not Apple's paid developer signing: the app
   is still "from an unidentified developer", which is why the README explains how to open it the first time. */
const { execFileSync } = require('child_process');
const path = require('path');

exports.default = async function adhocSign(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
};
