import { SettingsScreen } from '@/features/settings/SettingsScreen';

/** Delete all clips: Settings (S-12) with the "Delete all clips?" question already open (routes.deleteAll). */
export default function DeleteAllRoute() {
  return <SettingsScreen askDeleteAll />;
}
