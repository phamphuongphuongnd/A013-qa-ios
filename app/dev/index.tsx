import { Link, Redirect, Stack, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, Text } from 'react-native';

import { loadQaSamples } from '@/data/clips';

import { routes } from '@/routes';
import { useTheme } from '@/theme';

const BENCH = __DEV__ || process.env.EXPO_PUBLIC_DEV_BENCH === '1';

/** Every route with sample params — development and QA builds only (QA opens each one). STARTER: one line per route. */
const ENTRIES: [string, Href][] = [
  ['Onboarding', routes.onboarding()],
  ['Record', routes.home()],
  ['My clips', routes.clips()],
  ['Settings', routes.settings()],
  ['Privacy & about', routes.about()],
  ['Delete all data', routes.deleteAll()],
  ['UI kit', '/dev/ui' as Href],
  ['UI kit (dark)', '/dev/ui?theme=dark' as Href],
];

export default function DevRoutesScreen() {
  if (!BENCH) return <Redirect href={routes.home()} />;
  return (
    <>
      <Stack.Screen options={{ title: 'Routes (dev)' }} />
      <RouteList />
    </>
  );
}

function RouteList() {
  const { colors } = useTheme();
  return (
    <ScrollView contentContainerStyle={{ padding: 16 }}>
      {ENTRIES.map(([label, href]) => (
        <Link key={label} href={href} style={{ paddingVertical: 14, fontSize: 16, color: colors.ink }}>
          <Text>{label}</Text>
        </Link>
      ))}
      <QaSamplesButton />
    </ScrollView>
  );
}

/** QA: product.md §8 clips + generated rows up to 120 (scroll test). Adds on top of what is there. */
function QaSamplesButton() {
  const { colors } = useTheme();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        try {
          setMsg(`Added ${loadQaSamples(120)} sample clips`);
        } catch (e) {
          setMsg(`Failed: ${(e as Error).message}`);
        }
      }}
      style={{ paddingVertical: 14 }}
    >
      <Text style={{ fontSize: 16, color: colors.ink }}>{msg ?? 'Load 120 sample clips (QA)'}</Text>
    </Pressable>
  );
}
