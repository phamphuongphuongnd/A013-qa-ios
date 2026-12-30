/**
 * S-13 "Open-source licenses" (product.md S-13: "Signalsmith Stretch — MIT, …"). The sound engine's C++ libraries are
 * compiled into the app (modules/warble-dsp, copied from spike/dsp/third_party); the rest are the app's runtime packages.
 * Guard: __tests__/licenses.test.ts fails when package.json gains a runtime dependency that is not covered here.
 */

export interface License {
  name: string;
  /** SPDX id. */
  license: string;
  /** Copyright line of an MIT / BSD notice, shown with the full text. */
  copyright?: string;
  /** package.json dependencies this entry covers. */
  packages?: readonly string[];
}

export const ENGINE_LICENSES: readonly License[] = [
  { name: 'Signalsmith Stretch', license: 'MIT', copyright: 'Copyright (c) 2022 Geraint Luff / Signalsmith Audio Ltd.' },
  { name: 'Signalsmith Linear', license: 'MIT', copyright: 'Copyright (c) 2025 Signalsmith Audio' },
];

export const APP_LICENSES: readonly License[] = [
  { name: 'React Native', license: 'MIT', copyright: 'Copyright (c) Meta Platforms, Inc. and affiliates.', packages: ['react-native'] },
  { name: 'React', license: 'MIT', copyright: 'Copyright (c) Meta Platforms, Inc. and affiliates.', packages: ['react', 'react-dom'] },
  {
    name: 'Expo',
    license: 'MIT',
    copyright: 'Copyright (c) 2015-present 650 Industries, Inc. (aka Expo)',
    packages: [
      'expo', 'expo-application', 'expo-constants', 'expo-crypto', 'expo-dev-client', 'expo-document-picker', 'expo-file-system', 'expo-font',
      'expo-haptics', 'expo-image', 'expo-image-manipulator', 'expo-image-picker', 'expo-keep-awake', 'expo-linking',
      'expo-localization', 'expo-navigation-bar', 'expo-print', 'expo-router', 'expo-sharing', 'expo-splash-screen',
      'expo-sqlite', 'expo-status-bar', 'expo-system-ui',
    ],
  },
  { name: 'FlashList', license: 'MIT', copyright: 'Copyright 2022-present, Shopify Inc.', packages: ['@shopify/flash-list'] },
  { name: 'React Native Gesture Handler', license: 'MIT', copyright: 'Copyright (c) 2016 Software Mansion <swmansion.com>', packages: ['react-native-gesture-handler'] },
  { name: 'React Native Reanimated', license: 'MIT', copyright: 'Copyright (c) 2016 Software Mansion <swmansion.com>', packages: ['react-native-reanimated', 'react-native-worklets'] },
  { name: 'React Native Screens', license: 'MIT', copyright: 'Copyright (c) 2018 Software Mansion <swmansion.com>', packages: ['react-native-screens'] },
  { name: 'React Native Safe Area Context', license: 'MIT', copyright: 'Copyright (c) 2019 Th3rd Wave', packages: ['react-native-safe-area-context'] },
  { name: 'React Native SVG', license: 'MIT', copyright: 'Copyright (c) 2015-2016 Horcrux', packages: ['react-native-svg'] },
  { name: 'React Native DateTimePicker', license: 'MIT', copyright: 'Copyright (c) 2019 React Native Community', packages: ['@react-native-community/datetimepicker'] },
  { name: 'Drizzle ORM', license: 'Apache-2.0', packages: ['drizzle-orm'] },
  { name: 'i18next', license: 'MIT', copyright: 'Copyright (c) 2011-present i18next', packages: ['i18next', 'react-i18next'] },
  { name: 'Gabarito, Figtree (fonts)', license: 'OFL-1.1', packages: ['@expo-google-fonts/gabarito', '@expo-google-fonts/figtree'] },
  // B-500: the interface icons are Lucide's paths, generated into src/ui/wb/lucide.gen.ts (no package).
  { name: 'Lucide (icons)', license: 'ISC', copyright: 'Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022.' },
];

/** Packages covered by APP_LICENSES. */
export const COVERED_PACKAGES: ReadonlySet<string> = new Set(APP_LICENSES.flatMap((l) => l.packages ?? []));

export const MIT_TEXT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

/** Short notices of the other licenses (ISC in full; full texts of the rest: apache.org/licenses/LICENSE-2.0, openfontlicense.org). */
export const OTHER_TEXT: Record<string, string> = {
  'Apache-2.0': 'Licensed under the Apache License, Version 2.0. You may obtain a copy of the License at https://www.apache.org/licenses/LICENSE-2.0. Distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND.',
  ISC: 'Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.\n\nTHE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.',
  'OFL-1.1': 'These fonts are licensed under the SIL Open Font License, Version 1.1 (https://openfontlicense.org). Their code packages are MIT licensed.',
};
