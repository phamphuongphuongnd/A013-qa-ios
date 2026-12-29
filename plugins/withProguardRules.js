/**
 * Release (R8) keep rules — A008 B-100 (STARTER B-01: without them the release crashed at launch).
 *
 * Expo SDK 58 prebuild turns R8 on for release (`android.enableMinifyInReleaseBuilds=true`, full mode by default with
 * AGP 8+). `android/` is generated (CNG), so the rules go in through this plugin, between markers (idempotent).
 *
 * Kept (created by reflection / by name, not reached from code R8 can see):
 * - expo-sqlite's Kotlin side (called from its C++ / JSI layer).
 * (The Room / WorkManager rules of the starter are gone with expo-background-task: Warblebox has no backup and no
 * background work. A library that brings work-runtime back needs them again.)
 * expo-notifications and expo-modules-core ship their own consumer rules.
 *
 * Check: `npx expo prebuild -p android --no-install` then `android/app/proguard-rules.pro`; a release build with R8
 * must open on the phone (cần build release R8 + mở trên máy).
 */
const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

const BEGIN = '# @warblebox-proguard-begin (plugins/withProguardRules.js — do not edit by hand)';
const END = '# @warblebox-proguard-end';

const RULES = [
  '# expo-sqlite: Kotlin classes reached from native code.',
  '-keep class expo.modules.sqlite.** { *; }',
];

const block = () => [BEGIN, ...RULES, END].join('\n');

/** `src` with our block replaced / appended (exactly once). */
function applyRules(src) {
  const start = src.indexOf(BEGIN);
  let base = src;
  if (start !== -1) {
    const end = src.indexOf(END, start);
    base = src.slice(0, start) + (end === -1 ? '' : src.slice(end + END.length));
  }
  base = base.replace(/\s*$/, '');
  return `${base ? `${base}\n\n` : ''}${block()}\n`;
}

function withProguardRules(config) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const file = path.join(cfg.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro');
      const src = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      fs.writeFileSync(file, applyRules(src));
      return cfg;
    },
  ]);
}

module.exports = withProguardRules;
module.exports.RULES = RULES;
module.exports.applyRules = applyRules;
