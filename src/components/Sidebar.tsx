import { addDays, today, useApi, zonedMidnight, BarChart, Disc, Heart, History, Home, ListMusic, Mic, Music, Sparkles, Timer, Users } from "@paulbayfield/ui";
import type { ReactNode } from "react";
import { query as qs, type TopItem } from "../lib/api";
import { useApp } from "../lib/app";
import type { Route } from "../lib/router";
import { useSettings } from "../lib/settings";
import type { AnyKey } from "../lib/i18n";
import { Cover } from "./music";

const PAGES: { route: Route; label: AnyKey; icon: ReactNode }[] = [
  { route: { name: "dashboard" }, label: "dashboard", icon: <Home /> },
  { route: { name: "all" }, label: "allStats", icon: <BarChart /> },
  { route: { name: "tracks" }, label: "topTracks", icon: <Music /> },
  { route: { name: "artists" }, label: "topArtists", icon: <Mic /> },
  { route: { name: "albums" }, label: "topAlbums", icon: <Disc /> },
  { route: { name: "history" }, label: "history", icon: <History /> },
  { route: { name: "sessions" }, label: "listeningSessions", icon: <Timer /> },
  { route: { name: "affinity" }, label: "affinity", icon: <Users /> },
  { route: { name: "wrapped" }, label: "wrapped", icon: <Sparkles /> },
  { route: { name: "liked" }, label: "likedSongs", icon: <Heart /> },
  { route: { name: "playlists" }, label: "playlists", icon: <ListMusic /> },
];

/** Music's rows in the shared sidebar: the pages, then your artists of the last four weeks. */
export function MusicSidebar() {
  const { t, f } = useSettings();
  const { route, navigate, me, guest } = useApp();
  // Your artists of the last four weeks, whatever range the page shows.
  const to = today(me.timezone);
  const start = zonedMidnight(addDays(to, -27), me.timezone).toISOString();
  const end = zonedMidnight(addDays(to, 1), me.timezone).toISOString();
  const recent = useApi<TopItem[]>(`/spotify/top/artists${qs({ start, end, nb: 12 })}`).data ?? [];

  return (
    <>
      <nav className="sidebar-nav">
        {PAGES.filter((p) => !(guest && p.route.name === "affinity")).map((p) => (
          <button key={p.route.name} className={`sidebar-row${route.name === p.route.name || (p.route.name === "playlists" && route.name === "playlist") ? " active" : ""}`} onClick={() => navigate(p.route)}>
            {p.icon}
            <span className="row-label">{t(p.label)}</span>
          </button>
        ))}
      </nav>

      {/* Only the artist list scrolls; the header and pages stay put. */}
      <div className="sidebar-scroll">
        {recent.length > 0 && (
          <div className="sidebar-group">
            <div className="sidebar-group-title">{t("recentArtists")}</div>
            {recent.map((r) => (
              <button
                key={r.artist.id}
                className={`sidebar-row${route.name === "artist" && route.id === r.artist.id ? " active" : ""}`}
                onClick={() => navigate({ name: "artist", id: r.artist.id })}
                title={r.artist.name}
              >
                <Cover images={r.artist.images} size={18} round kind="artist" />
                <span className="row-label">{r.artist.name}</span>
                <span className="row-meta">{f.number(r.count)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
