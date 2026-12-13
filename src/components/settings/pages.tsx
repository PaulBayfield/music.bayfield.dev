// Music's settings: the shared pages from @paulbayfield/ui with Music's rows in them, plus its own
// (Spotify, importing, hidden artists, sharing, data, statistics, users for admins). Opened through a
// public link: only preferences and shortcuts. And its shortcuts, listed with the shared ones.

import {
  AboutPage,
  Ban,
  BarChart,
  Database,
  Info,
  Keyboard,
  Link,
  PreferencesPage,
  ProfilePage,
  SecurityPage,
  ShortcutsPage,
  Shield,
  Sliders,
  Upload,
  UserIcon,
  Users,
  type AppShortcut,
  type SettingsGroup,
} from "@paulbayfield/ui";
import type { AppContextValue } from "../../lib/app";
import { shiftRange } from "../../lib/range";
import { useSettings } from "../../lib/settings";
import { SpotifyLogo } from "../SpotifyLogo";
import { MusicPreferences, NameRow, ProfileRows } from "./AccountPages";
import { UsersPage } from "./AdminPages";
import { BlacklistPage, DataPage, ImportPage, SharingPage, SpotifyPage } from "./MusicPages";
import { StatisticsPage } from "./StatisticsPage";

const RANGE_KEYS: Record<string, string> = { w: "week", m: "month", y: "year", a: "all_time", "7": "last_7_days", "3": "last_30_days", "1": "last_12_months" };

/** The range keys, on the pages that show a range. */
export function useShortcuts({ query, setQuery, me }: AppContextValue, ranged: boolean): AppShortcut[] {
  const { t } = useSettings();
  const range = (id: string) => setQuery({ range: id, from: undefined, to: undefined });
  const shift = (dir: 1 | -1) => {
    const next = shiftRange(query, me, dir);
    if (next) setQuery({ range: undefined, ...next });
  };
  return [
    { keys: ["T"], label: t("scToday"), key: "t", run: () => range("today"), enabled: ranged },
    { keys: ["J", "K"], label: t("scNav"), key: ["j", "n", "arrowright", "k", "p", "arrowleft"], run: (k) => shift(k === "j" || k === "n" || k === "arrowright" ? 1 : -1), enabled: ranged },
    { keys: ["W", "M", "Y", "A"], label: t("scRanges"), key: ["w", "m", "y", "a"], run: (k) => range(RANGE_KEYS[k]), enabled: ranged },
    { keys: ["7", "3", "1"], label: t("scLastDays"), key: ["7", "3", "1"], run: (k) => range(RANGE_KEYS[k]), enabled: ranged },
  ];
}

export function useSettingsPages({ me, guest }: AppContextValue, shortcuts: AppShortcut[]): SettingsGroup[] {
  const { t } = useSettings();
  const preferences = {
    id: "preferences",
    label: t("preferences"),
    icon: <Sliders />,
    render: () => (
      <PreferencesPage appName={t("appName")}>
        <MusicPreferences />
      </PreferencesPage>
    ),
  };
  const shortcutsPage = { id: "shortcuts", label: t("shortcuts"), icon: <Keyboard />, render: () => <ShortcutsPage shortcuts={shortcuts} panel /> };
  if (guest) return [{ label: t("settings"), items: [preferences, shortcutsPage] }];
  return [
    {
      label: t("settings"),
      items: [
        {
          id: "profile",
          label: t("profile"),
          icon: <UserIcon />,
          render: () => (
            <ProfilePage provider="Spotify" username={false} name={<NameRow />}>
              <ProfileRows />
            </ProfilePage>
          ),
        },
        preferences,
        { id: "security", label: t("security"), icon: <Shield />, render: () => <SecurityPage provider="Spotify" /> },
        { id: "spotify", label: t("spotify"), icon: <SpotifyLogo />, render: () => <SpotifyPage /> },
        { id: "import", label: t("importHistory"), icon: <Upload />, render: () => <ImportPage /> },
        { id: "blacklist", label: t("hiddenArtists"), icon: <Ban />, render: () => <BlacklistPage /> },
        { id: "sharing", label: t("sharing"), icon: <Link />, render: () => <SharingPage /> },
        { id: "data", label: t("data"), icon: <Database />, render: () => <DataPage /> },
      ],
    },
    {
      label: t("appName"),
      items: [
        { id: "statistics", label: t("statistics"), icon: <BarChart />, render: () => <StatisticsPage /> },
        shortcutsPage,
        ...(me.admin ? [{ id: "users", label: t("users"), icon: <Users />, render: () => <UsersPage /> }] : []),
        {
          id: "about",
          label: t("about"),
          icon: <Info />,
          render: () => <AboutPage appName={t("appName")} description={t("aboutText")} repo="PaulBayfield/music.bayfield.dev" />,
        },
      ],
    },
  ];
}
