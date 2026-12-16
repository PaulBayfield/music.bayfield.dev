// Music's results in the search palette (Ctrl+K): the pages, then (from 3 characters, once typing
// pauses) artists, songs and albums from YourSpotify's /search. The shell adds the settings pages.

import { BarChart, Disc, Heart, History, Home, ListMusic, Mic, Music, Sparkles, Timer, Users } from "@paulbayfield/ui";
import { useCallback, type ReactNode } from "react";
import { api, type SearchLookup, type SearchResult, type SearchSource } from "@paulbayfield/ui";
import type { Album, Artist, Track } from "../lib/api";
import type { AppContextValue } from "../lib/app";
import type { Route } from "../lib/router";
import { useSettings } from "../lib/settings";
import type { AnyKey } from "../lib/i18n";
import { Cover } from "./music";

const PAGES: [AnyKey, ReactNode, Route][] = [
  ["dashboard", <Home size={16} />, { name: "dashboard" }],
  ["allStats", <BarChart size={16} />, { name: "all" }],
  ["topTracks", <Music size={16} />, { name: "tracks" }],
  ["topArtists", <Mic size={16} />, { name: "artists" }],
  ["topAlbums", <Disc size={16} />, { name: "albums" }],
  ["history", <History size={16} />, { name: "history" }],
  ["listeningSessions", <Timer size={16} />, { name: "sessions" }],
  ["affinity", <Users size={16} />, { name: "affinity" }],
  ["wrapped", <Sparkles size={16} />, { name: "wrapped" }],
  ["likedSongs", <Heart size={16} />, { name: "liked" }],
  ["playlists", <ListMusic size={16} />, { name: "playlists" }],
];

type Found = { artists: Artist[]; tracks: (Track & { full_album?: Album; full_artists?: Artist[] })[]; albums: (Album & { full_artists?: Artist[] })[] };

export function useSearch({ navigate, guest }: AppContextValue): SearchSource {
  const { t } = useSettings();
  return useCallback(
    (_q, keep) => {
      const out: SearchResult[] = [];
      for (const [label, icon, route] of PAGES) {
        if (guest && route.name === "affinity") continue;
        if (keep(t(label))) out.push({ key: `page:${label}`, section: t("pages"), title: t(label), icon, run: () => navigate(route) });
      }
      return out;
    },
    [t, navigate, guest],
  );
}

export function useCatalogLookup({ navigate }: AppContextValue): SearchLookup {
  const { t } = useSettings();
  return useCallback<SearchLookup>(
    async (raw) => {
      const q = raw.trim().toLowerCase();
      if (q.length < 3) return [];
      const found = await api<Found>(`/search/${encodeURIComponent(q.slice(0, 64))}`);
      const out: SearchResult[] = [];
      for (const a of found.artists.slice(0, 6))
        out.push({ key: `artist:${a.id}`, section: t("artists"), title: a.name, extra: a.genres.slice(0, 2).join(", "), icon: <Cover images={a.images} size={20} round kind="artist" />, run: () => navigate({ name: "artist", id: a.id }) });
      for (const s of found.tracks.slice(0, 8))
        out.push({
          key: `track:${s.id}`,
          section: t("tracks"),
          title: s.name,
          extra: (s.full_artists ?? []).map((a) => a.name).join(", "),
          icon: <Cover images={s.full_album?.images} size={20} />,
          run: () => navigate({ name: "track", id: s.id }),
        });
      for (const a of found.albums.slice(0, 6))
        out.push({
          key: `album:${a.id}`,
          section: t("albums"),
          title: a.name,
          extra: (a.full_artists ?? []).map((x) => x.name).join(", "),
          icon: <Cover images={a.images} size={20} kind="album" />,
          run: () => navigate({ name: "album", id: a.id }),
        });
      return out;
    },
    [t, navigate],
  );
}
