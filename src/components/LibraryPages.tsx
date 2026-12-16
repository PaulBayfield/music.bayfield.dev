// Your Spotify library: liked songs, your playlists and the ones you follow, each song with what
// you listened to of it. The server copies them from Spotify every 15 minutes.

import { invalidate, useApi, useToast, ExternalLink, Heart, ListMusic, Refresh, ToolbarExtras } from "@paulbayfield/ui";
import { useMemo, useState, type ReactNode } from "react";
import { api, type LibraryPlaylist, type Song } from "../lib/api";
import { useApp } from "../lib/app";
import { useSettings } from "../lib/settings";
import { Loading, Stat } from "./EntityPages";
import { Cover } from "./music";
import { SongList, SongListHead } from "./songs";

type Feature = "library" | "playlists";

/** Reads the library from Spotify now (the toolbar's refresh). */
function SyncButton() {
  const { t } = useSettings();
  const { guest, reloadMe } = useApp();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (guest) return null;
  return (
    <button
      className="icon-button"
      title={t("syncLibrary")}
      aria-label={t("syncLibrary")}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await api("/app/library/sync", { method: "POST" });
          invalidate("/app/");
          reloadMe();
        } catch (e) {
          toast((e as Error).message, "error");
        } finally {
          setBusy(false);
        }
      }}
    >
      <Refresh />
    </button>
  );
}

/**
 * Why a page is empty: Spotify access to grant (sign in again), or the first copy not made yet.
 * Nothing when the page has something to show.
 */
function useLibraryState(feature: Feature, syncedAt: string | null, empty: boolean): ReactNode {
  const { t } = useSettings();
  const { me, guest } = useApp();
  const access = me.access[feature];
  if (!empty) return null;
  if (access === false && !guest) {
    return (
      <div className="empty-state">
        <p>{t(feature === "library" ? "reconnectForLiked" : "reconnectForPlaylists")}</p>
        <a className="primary-button" href="/api/oauth/spotify">
          {t("signInWithSpotify")}
        </a>
      </div>
    );
  }
  if (!syncedAt) {
    return (
      <div className="empty-state">
        <p>{t(feature === "library" ? "likedSyncing" : "playlistsSyncing")}</p>
      </div>
    );
  }
  return null;
}

// --- Liked songs ---

type LikedOrder = "recent" | "plays" | "unplayed";

export function LikedPage() {
  const { t, f } = useSettings();
  const { me } = useApp();
  const req = useApi<Song[]>("/app/liked");
  const [order, setOrder] = useState<LikedOrder>("recent");
  const [filter, setFilter] = useState("");
  const songs = req.data;

  const shown = useMemo(() => {
    if (!songs) return [];
    const q = filter.trim().toLowerCase();
    let list = q ? songs.filter((s) => s.name.toLowerCase().includes(q) || s.artists.some((a) => a.name.toLowerCase().includes(q)) || (s.album.name ?? "").toLowerCase().includes(q)) : songs;
    if (order === "plays") list = [...list].sort((a, b) => b.count - a.count || b.ms - a.ms);
    else if (order === "unplayed") list = list.filter((s) => s.count === 0);
    return list;
  }, [songs, order, filter]);

  const state = useLibraryState("library", me.likedSyncedAt, !!songs && songs.length === 0);
  if (!songs) return <Loading error={req.error} />;

  const played = songs.filter((s) => s.count > 0).length;
  const ms = songs.reduce((n, s) => n + s.ms, 0);
  const latest = songs[0]?.added_at;

  return (
    <>
      <ToolbarExtras title={t("likedSongs")}>
        <SyncButton />
      </ToolbarExtras>
      <div className="page">
        <section className="entity-head">
          <span className="cover cover-liked" style={{ width: 132, height: 132 }} aria-hidden="true">
            <Heart size={48} filled />
          </span>
          <div className="entity-text">
            <span className="entity-kind">{t("playlist")}</span>
            <h1 className="entity-title">{t("likedSongs")}</h1>
            <div className="entity-subtitle">{t("tracksN", { n: f.number(songs.length) })}</div>
          </div>
        </section>
        {state ?? (
          <>
            <section className="overview">
              <Stat label={t("likedSongs")} value={f.number(songs.length)} sub={latest ? t("lastLikedOn", { when: f.relative(latest) }) : undefined} />
              <Stat label={t("playedOf")} value={f.number(played)} sub={songs.length ? t("shareOfThem", { share: f.percent(played / songs.length) }) : undefined} />
              <Stat label={t("neverPlayed")} value={f.number(songs.length - played)} />
              <Stat label={t("listeningTime")} value={f.duration(ms / 1000)} sub={t("onLikedSongs")} />
            </section>
            <section className="card">
              <div className="card-head">
                <span className="card-title">{t("tracks")}</span>
                <div className="card-tools">
                  <input className="text-field filter-input" type="search" value={filter} placeholder={t("filterSongs")} aria-label={t("filterSongs")} onChange={(e) => setFilter(e.target.value)} />
                  <div className="segmented" role="group" aria-label={t("sortBy")}>
                    {(["recent", "plays", "unplayed"] as const).map((o) => (
                      <button key={o} className={order === o ? "active" : ""} onClick={() => setOrder(o)}>
                        {t(o === "recent" ? "recentlyLiked" : o === "plays" ? "mostPlayed" : "neverPlayed")}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <SongListHead />
              <SongList songs={shown} empty={t(order === "unplayed" && !filter ? "everyLikedPlayed" : "noMatch")} />
            </section>
          </>
        )}
      </div>
    </>
  );
}

// --- Playlists ---

export function PlaylistsPage() {
  const { t } = useSettings();
  const { me } = useApp();
  const req = useApi<LibraryPlaylist[]>("/app/playlists");
  const list = req.data;
  const state = useLibraryState("playlists", me.playlistsSyncedAt, !!list && list.length === 0);
  if (!list) return <Loading error={req.error} />;
  const yours = list.filter((p) => p.mine || p.collaborative);
  const followed = list.filter((p) => !p.mine && !p.collaborative);
  return (
    <>
      <ToolbarExtras title={t("playlists")}>
        <SyncButton />
      </ToolbarExtras>
      <div className="page">
        {state ?? (
          <>
            <PlaylistGrid title={t("createdByYou")} items={yours} />
            <PlaylistGrid title={t("followed")} items={followed} hint={t("followedHint")} />
            {list.length === 0 && <div className="empty-state"><p>{t("noPlaylists")}</p></div>}
          </>
        )}
      </div>
    </>
  );
}

function PlaylistGrid({ title, items, hint }: { title: string; items: LibraryPlaylist[]; hint?: string }) {
  const { t, f } = useSettings();
  const { navigate } = useApp();
  if (!items.length) return null;
  return (
    <section className="card">
      <div className="card-head">
        <span className="card-title">{title}</span>
        {hint && <span className="card-hint">{hint}</span>}
      </div>
      <div className="playlist-grid">
        {items.map((p) => (
          <button key={p.id} className="playlist-tile" onClick={() => navigate({ name: "playlist", id: p.id })}>
            <PlaylistCover images={p.images} size={160} />
            <span className="playlist-name" title={p.name}>
              {p.name}
            </span>
            <span className="playlist-meta">
              {[t("tracksN", { n: f.number(p.total) }), !p.mine && t("byOwner", { name: p.ownerName })].filter(Boolean).join(" · ")}
            </span>
            {p.contextPlays > 0 && <span className="playlist-meta">{t("playsFromHereN", { n: f.number(p.contextPlays) })}</span>}
          </button>
        ))}
      </div>
    </section>
  );
}

function PlaylistCover({ images, size }: { images: LibraryPlaylist["images"]; size: number }) {
  if (!images?.length) {
    return (
      <span className="cover cover-empty playlist-cover" style={{ width: size, height: size }} aria-hidden="true">
        <ListMusic size={Math.round(size * 0.3)} />
      </span>
    );
  }
  return <Cover images={images} size={size} kind="album" />;
}

type PlaylistOrder = "playlist" | "plays" | "unplayed";

export function PlaylistPage({ id }: { id: string }) {
  const { t, f } = useSettings();
  const req = useApi<{ playlist: LibraryPlaylist; songs: Song[] }>(`/app/playlist/${encodeURIComponent(id)}`);
  const [order, setOrder] = useState<PlaylistOrder>("playlist");
  const data = req.data;
  const shown = useMemo(() => {
    const songs = data?.songs ?? [];
    if (order === "plays") return [...songs].sort((a, b) => b.count - a.count || b.ms - a.ms);
    if (order === "unplayed") return songs.filter((s) => s.count === 0);
    return songs;
  }, [data, order]);
  if (!data) return <Loading error={req.error} />;
  const { playlist: p, songs } = data;
  const played = songs.filter((s) => s.count > 0).length;
  const plays = songs.reduce((n, s) => n + s.count, 0);
  const url = p.externalUrls?.spotify;

  return (
    <>
      <ToolbarExtras title={p.name}>
        <SyncButton />
      </ToolbarExtras>
      <div className="page">
        <section className="entity-head">
          <PlaylistCover images={p.images} size={132} />
          <div className="entity-text">
            <span className="entity-kind">{t(p.collaborative ? "collaborativePlaylist" : "playlist")}</span>
            <h1 className="entity-title">{p.name}</h1>
            <div className="entity-subtitle">
              {[p.mine ? t("byYou") : t("byOwner", { name: p.ownerName }), t("tracksN", { n: f.number(p.total) })].join(" · ")}
            </div>
            {p.description && <div className="entity-subtitle playlist-description">{stripTags(p.description)}</div>}
            <div className="entity-actions">
              {url && (
                <a className="text-button" href={url} target="_blank" rel="noreferrer">
                  <ExternalLink size={14} />
                  {t("openInSpotify")}
                </a>
              )}
            </div>
          </div>
        </section>
        <section className="overview">
          {p.hasSongs && (
            <>
              <Stat label={t("playedOf")} value={`${f.number(played)} / ${f.number(songs.length)}`} sub={songs.length ? t("shareOfThem", { share: f.percent(played / songs.length) }) : undefined} />
              <Stat label={t("playsOfItsSongs")} value={f.number(plays)} />
            </>
          )}
          <Stat
            label={t("playsFromHere")}
            value={f.number(p.contextPlays)}
            sub={p.contextLast ? t("lastOn", { when: f.relative(p.contextLast) }) : t("playsFromHereHint")}
          />
          {p.contextMs > 0 && <Stat label={t("listeningTime")} value={f.duration(p.contextMs / 1000)} sub={t("fromThisPlaylist")} />}
        </section>
        {p.hasSongs ? (
          <section className="card">
            <div className="card-head">
              <span className="card-title">{t("tracks")}</span>
              <div className="card-tools">
                <div className="segmented" role="group" aria-label={t("sortBy")}>
                  {(["playlist", "plays", "unplayed"] as const).map((o) => (
                    <button key={o} className={order === o ? "active" : ""} onClick={() => setOrder(o)}>
                      {t(o === "playlist" ? "playlistOrder" : o === "plays" ? "mostPlayed" : "neverPlayed")}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <SongListHead />
            <SongList songs={shown} empty={t(order === "unplayed" ? "everySongPlayed" : "emptyPlaylist")} />
          </section>
        ) : (
          <div className="empty-state">
            <p>{t(p.mine || p.collaborative ? "playlistSongsSoon" : "followedNoSongs")}</p>
          </div>
        )}
      </div>
    </>
  );
}

/** Spotify's descriptions can carry links as HTML: show their text. */
function stripTags(html: string) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return doc.body.textContent ?? "";
}
