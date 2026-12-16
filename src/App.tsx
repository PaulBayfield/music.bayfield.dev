import { useEffect, useMemo, useState } from "react";
import { AppShell, RangeControls, ToastProvider, api, useApi, useAuth, useToast } from "@paulbayfield/ui";
import { publicToken, query as qs, type Me, type ServerInfo, type TopItem } from "./lib/api";
import { AppContext, type AppContextValue, type PlaylistSource } from "./lib/app";
import { palette } from "./lib/colors";
import { DEFAULT_RANGE, rangeInstants } from "./lib/range";
import { useRouter } from "./lib/router";
import { SettingsProvider, useSettings } from "./lib/settings";
import { MusicSidebar } from "./components/Sidebar";
import { SignIn } from "./components/SignIn";
import { Dashboard } from "./components/Dashboard";
import { AllStats } from "./components/AllStats";
import { TopPage } from "./components/TopPage";
import { AlbumPage, ArtistPage, TrackPage } from "./components/EntityPages";
import { AffinityPage, HistoryPage, SessionsPage } from "./components/OtherPages";
import { LikedPage, PlaylistPage, PlaylistsPage } from "./components/LibraryPages";
import { WrappedPage } from "./components/Wrapped";
import { HistoryPanel } from "./components/HistoryPanel";
import { PlaylistDialog } from "./components/PlaylistDialog";
import { TabBar } from "./components/TabBar";
import { NowPlaying } from "./components/NowPlaying";
import { useCatalogLookup, useSearch } from "./components/search";
import { useSettingsPages, useShortcuts } from "./components/settings/pages";

// A new key each time a permission is added, so the banner comes back once.
const RECONNECT_DISMISSED = "music.reconnectDismissed.like";

/** Accounts connected before liked songs and playlists: Spotify needs them to sign in again to allow them. */
function ReconnectBanner({ me }: { me: Me }) {
  const { t } = useSettings();
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(RECONNECT_DISMISSED) === "1");
  if (dismissed || (me.access.library !== false && me.access.playlists !== false && me.access.like !== false)) return null;
  return (
    <div className="banner">
      {t("reconnectBanner")}{" "}
      <a className="link-button" href="/api/oauth/spotify">
        {t("signInWithSpotify")}
      </a>{" "}
      <button
        className="link-button"
        onClick={() => {
          localStorage.setItem(RECONNECT_DISMISSED, "1");
          setDismissed(true);
        }}
      >
        {t("notNow")}
      </button>
    </div>
  );
}

export default function App() {
  return (
    <SettingsProvider>
      <ToastProvider>
        <Root />
      </ToastProvider>
    </SettingsProvider>
  );
}

// Opened through a public link, a 401 means the link is no longer valid: not a session that ended.
const authOptions = publicToken ? { onSignedOut: () => location.reload() } : {};

function Root() {
  const { t } = useSettings();
  const { me, reload, signOut, signinError } = useAuth<Me>(authOptions);
  // Spotify's sign-in comes back with ?spotify=…: nothing to keep.
  useEffect(() => {
    const url = new URL(location.href);
    if (!url.searchParams.has("spotify")) return;
    url.searchParams.delete("spotify");
    history.replaceState(history.state, "", url);
  }, []);
  if (me === undefined) return <div className="splash" />;
  if (me === null) return <SignIn error={publicToken ? t("publicLinkInvalid") : signinError} onSignedIn={reload} />;
  return <Shell me={me} reloadMe={reload} signOut={signOut} />;
}

function Shell({ me, reloadMe, signOut }: { me: Me; reloadMe: () => void; signOut: () => void }) {
  const { t, settings, update, dark } = useSettings();
  const router = useRouter();
  const toast = useToast();
  const guest = me.guest;
  const [playlist, setPlaylist] = useState<{ source: PlaylistSource; name?: string } | null>(null);
  const server = useApi<ServerInfo>("/app/server").data;

  const r = router.route;
  const range = useMemo(() => rangeInstants(router.query, me), [router.query, me]);

  // Colours follow the range's top artists (the dashboard chart's stacking order).
  const top = useApi<TopItem[]>(`/spotify/top/artists${qs({ start: range.start, end: range.end, nb: 8 })}`).data;
  const colors = useMemo(() => palette((top ?? []).map((x) => x.artist.id), dark), [top, dark]);

  const ranged = r.name === "dashboard" || r.name === "all" || r.name === "tracks" || r.name === "artists" || r.name === "albums" || r.name === "history" || r.name === "sessions" || r.name === "affinity";

  const value: AppContextValue = {
    me,
    reloadMe,
    server,
    guest,
    route: r,
    query: router.query,
    navigate: router.navigate,
    setQuery: router.setQuery,
    range,
    artistColor: (id) => colors.get(id) ?? "var(--text-faint)",
    play: (id) => {
      api<{ uri: string; scope: boolean; device: string | null; playing: string | null }>("/spotify/play", { body: { id } }).then(
        (r) => {
          if (!r.scope) toast(t("playReconnect"), "error");
          else if (r.playing !== r.uri) toast(t("playNotStarted", { name: r.device ?? "Spotify" }), "error");
          else toast(r.device ? t("playingOn", { name: r.device }) : t("playing"));
        },
        (e: Error) => toast(/NO_ACTIVE_DEVICE|404/i.test(e.message) ? t("noActiveDevice") : e.message, "error"),
      );
    },
    savePlaylist: (source, name) => setPlaylist({ source, name }),
  };

  const shortcuts = useShortcuts(value, ranged);
  const settingsPages = useSettingsPages(value, shortcuts);
  const search = useSearch(value);
  const lookup = useCatalogLookup(value);

  return (
    <AppContext.Provider value={value}>
      <AppShell
        user={me}
        signOut={signOut}
        version={server?.version && server.version !== "dev" ? server.version : __APP_VERSION__}
        // Each page names itself (an artist's name…) with ToolbarExtras.
        title={null}
        actions={ranged && <RangeControls query={router.query} setQuery={router.setQuery} user={me} defaultRange={DEFAULT_RANGE} />}
        sidebar={<MusicSidebar />}
        panel={<HistoryPanel />}
        search={search}
        searchLookup={lookup}
        searchPlaceholder={t("searchPlaceholder")}
        settings={settingsPages}
        shortcuts={shortcuts}
        // Shared with the other bayfield.dev apps (prefs.bayfield.dev).
        prefs={{
          values: { timeFormat: settings.timeFormat, durationStyle: settings.durationStyle },
          apply: ({ timeFormat, durationStyle }) => update({ ...(timeFormat && { timeFormat }), ...(durationStyle && { durationStyle }) }),
        }}
        subbar={
          <>
            {!guest && me.pollError && !me.spotifyLinked && (
              <div className="banner">
                {me.pollError}{" "}
                <a className="link-button" href="/api/oauth/spotify">
                  {t("signInWithSpotify")}
                </a>
              </div>
            )}
            {!guest && me.spotifyLinked && <ReconnectBanner me={me} />}
            {guest && <div className="banner">{t("publicViewBanner", { name: me.username })}</div>}
          </>
        }
        footer={
          <>
            <NowPlaying />
            <TabBar />
          </>
        }
        location={r}
      >
        {r.name === "tracks" || r.name === "artists" || r.name === "albums" ? (
          <TopPage kind={r.name} key={r.name} />
        ) : r.name === "artist" ? (
          <ArtistPage id={r.id} key={r.id} />
        ) : r.name === "album" ? (
          <AlbumPage id={r.id} key={r.id} />
        ) : r.name === "track" ? (
          <TrackPage id={r.id} key={r.id} />
        ) : r.name === "wrapped" ? (
          <WrappedPage year={r.year} key={r.year ?? "latest"} />
        ) : r.name === "liked" ? (
          <LikedPage />
        ) : r.name === "playlists" ? (
          <PlaylistsPage />
        ) : r.name === "playlist" ? (
          <PlaylistPage id={r.id} key={r.id} />
        ) : r.name === "all" ? (
          <AllStats />
        ) : r.name === "history" ? (
          <HistoryPage />
        ) : r.name === "sessions" ? (
          <SessionsPage />
        ) : r.name === "affinity" && !guest ? (
          <AffinityPage />
        ) : (
          <Dashboard />
        )}
      </AppShell>
      {playlist && <PlaylistDialog source={playlist.source} name={playlist.name} onClose={() => setPlaylist(null)} />}
    </AppContext.Provider>
  );
}
