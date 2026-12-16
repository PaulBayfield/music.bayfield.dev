// Your Spotify library: liked songs, your playlists and the ones you follow, each song with what
// you listened to of it. The server copies them from Spotify every 15 minutes.

import { invalidate, useApi, useToast, ExternalLink, Grip, Heart, ListMusic, PinIcon, Refresh, ToolbarExtras } from "@paulbayfield/ui";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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

/** While Spotify's copy is still coming in: reloads the page's data (and /me) every 15 seconds. */
function useWhileSyncing(active: boolean, path: string) {
  const { reloadMe } = useApp();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      invalidate(path);
      reloadMe();
    }, 15_000);
    return () => clearInterval(timer);
  }, [active, path, reloadMe]);
}

function SyncingNote({ children }: { children: ReactNode }) {
  return (
    <div className="sync-note" role="status">
      <span className="sync-dot" aria-hidden="true" />
      {children}
    </div>
  );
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
  // The first copy of a big library: the list fills in as it comes.
  const importing = !me.likedSyncedAt && me.access.library !== false;
  useWhileSyncing(importing, "/app/liked");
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
        {importing && songs.length > 0 && <SyncingNote>{t("likedImporting", { n: f.number(songs.length) })}</SyncingNote>}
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
              <SongList songs={shown} resetKey={`${order}|${filter}`} empty={t(order === "unplayed" && !filter ? "everyLikedPlayed" : "noMatch")} />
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
  const { me, guest } = useApp();
  const toast = useToast();
  const req = useApi<LibraryPlaylist[]>("/app/playlists");
  // Pins and drags show at once; the server's answer replaces this when it comes back.
  const [local, setLocal] = useState<LibraryPlaylist[] | null>(null);
  useEffect(() => setLocal(null), [req.data]);
  const list = local ?? req.data;
  const state = useLibraryState("playlists", me.playlistsSyncedAt, !!list && list.length === 0);
  if (!list) return <Loading error={req.error} />;

  const sections: { key: string; title: string; hint?: string; items: LibraryPlaylist[] }[] = [
    { key: "pinned", title: t("pinned"), items: list.filter((p) => p.pinned) },
    { key: "yours", title: t("createdByYou"), items: list.filter((p) => !p.pinned && (p.mine || p.collaborative)) },
    { key: "followed", title: t("followed"), hint: t("followedHint"), items: list.filter((p) => !p.pinned && !p.mine && !p.collaborative) },
  ];

  const save = async (next: LibraryPlaylist[], call: () => Promise<unknown>) => {
    setLocal(next);
    try {
      await call();
    } catch (e) {
      toast((e as Error).message, "error");
      setLocal(null);
    }
    invalidate("/app/playlists");
  };

  /** A section's new order: the page is the sections one after the other. */
  const reorder = (key: string, ids: string[]) => {
    const byId = new Map(list.map((p) => [p.id, p]));
    const next = sections.flatMap((s) => (s.key === key ? ids.map((id) => byId.get(id)!) : s.items));
    void save(next, () => api("/app/playlists/order", { method: "PUT", body: { ids } }));
  };

  const togglePin = (p: LibraryPlaylist) => {
    const moved = { ...p, pinned: !p.pinned };
    // First of the section it lands in, as the server puts it.
    const rest = list.filter((x) => x.id !== p.id);
    const at = moved.pinned ? 0 : rest.findIndex((x) => !x.pinned);
    const next = [...rest.slice(0, at < 0 ? rest.length : at), moved, ...rest.slice(at < 0 ? rest.length : at)];
    void save(next, () => api(`/app/playlist/${encodeURIComponent(p.id)}/pin`, { body: { pinned: moved.pinned } }));
  };

  return (
    <>
      <ToolbarExtras title={t("playlists")}>
        <SyncButton />
      </ToolbarExtras>
      <div className="page">
        {state ?? (
          <>
            {sections.map((s) => (
              <PlaylistGrid
                key={s.key}
                title={s.title}
                hint={s.hint}
                items={s.items}
                editable={!guest}
                onReorder={(ids) => reorder(s.key, ids)}
                onTogglePin={togglePin}
              />
            ))}
            {list.length === 0 && (
              <div className="empty-state">
                <p>{t("noPlaylists")}</p>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}

/** Where the dragged playlist would land: the order while dragging. */
const arrayMove = <T,>(a: T[], from: number, to: number) => {
  const next = [...a];
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
};

/**
 * A section of playlists. Drag one by its handle to reorder the section (pointer events, so it works
 * with a finger too; the arrow keys on the handle do the same); the pin puts it at the top of the page.
 */
function PlaylistGrid({
  title,
  items,
  hint,
  editable,
  onReorder,
  onTogglePin,
}: {
  title: string;
  items: LibraryPlaylist[];
  hint?: string;
  editable: boolean;
  onReorder: (ids: string[]) => void;
  onTogglePin: (p: LibraryPlaylist) => void;
}) {
  const { t, f } = useSettings();
  const { navigate } = useApp();
  const grid = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: string; order: string[] } | null>(null);
  if (!items.length) return null;
  const byId = new Map(items.map((p) => [p.id, p]));
  const shown = drag ? drag.order.map((id) => byId.get(id)).filter((p): p is LibraryPlaylist => !!p) : items;
  const ids = items.map((p) => p.id);

  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const over = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-playlist]");
    // Only within this section.
    if (!over || !grid.current?.contains(over)) return;
    const target = over.dataset.playlist!;
    if (target === drag.id) return;
    setDrag({ id: drag.id, order: arrayMove(drag.order, drag.order.indexOf(drag.id), drag.order.indexOf(target)) });
  };
  const onEnd = () => {
    if (drag && drag.order.join() !== ids.join()) onReorder(drag.order);
    setDrag(null);
  };
  const onKey = (e: React.KeyboardEvent, p: LibraryPlaylist) => {
    const step = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    const from = ids.indexOf(p.id);
    const to = from + step;
    if (to < 0 || to >= ids.length) return;
    onReorder(arrayMove(ids, from, to));
    // Keep the focus on the handle it moved with.
    requestAnimationFrame(() => grid.current?.querySelector<HTMLElement>(`[data-playlist="${CSS.escape(p.id)}"] .playlist-grip`)?.focus());
  };

  return (
    <section className="card">
      <div className="card-head">
        <span className="card-title">{title}</span>
        {hint && <span className="card-hint">{hint}</span>}
      </div>
      <div className={`playlist-grid${drag ? " sorting" : ""}`} ref={grid}>
        {shown.map((p) => (
          <div
            key={p.id}
            data-playlist={p.id}
            className={`playlist-tile${drag?.id === p.id ? " dragging" : ""}`}
            role="link"
            tabIndex={0}
            onClick={() => !drag && navigate({ name: "playlist", id: p.id })}
            onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && navigate({ name: "playlist", id: p.id })}
          >
            <span className="playlist-art">
              <PlaylistCover images={p.images} size={160} />
              {editable && (
                <>
                  <button
                    className="playlist-grip"
                    title={t("dragToReorder")}
                    aria-label={t("moveNamed", { name: p.name })}
                    onClick={(e) => e.stopPropagation()}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      e.preventDefault();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      setDrag({ id: p.id, order: ids });
                    }}
                    onPointerMove={onMove}
                    onPointerUp={onEnd}
                    onPointerCancel={() => setDrag(null)}
                    onKeyDown={(e) => onKey(e, p)}
                  >
                    <Grip size={16} />
                  </button>
                  <button
                    className={`playlist-pin${p.pinned ? " active" : ""}`}
                    title={t(p.pinned ? "unpin" : "pin")}
                    aria-label={t(p.pinned ? "unpin" : "pin")}
                    aria-pressed={p.pinned}
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePin(p);
                    }}
                  >
                    <PinIcon size={15} />
                  </button>
                </>
              )}
            </span>
            <span className="playlist-name" title={p.name}>
              {p.pinned && (
                <span className="pinned-mark" aria-hidden="true">
                  <PinIcon size={12} />
                </span>
              )}
              {p.name}
            </span>
            <span className="playlist-meta">
              {[t("tracksN", { n: f.number(p.total) }), !p.mine && t("byOwner", { name: p.ownerName })].filter(Boolean).join(" · ")}
            </span>
            {p.contextPlays > 0 && <span className="playlist-meta">{t("playsFromHereN", { n: f.number(p.contextPlays) })}</span>}
          </div>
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
  const { guest } = useApp();
  const toast = useToast();
  const req = useApi<{ playlist: LibraryPlaylist; songs: Song[] }>(`/app/playlist/${encodeURIComponent(id)}`);
  const [order, setOrder] = useState<PlaylistOrder>("playlist");
  const data = req.data;
  useWhileSyncing(!!data?.playlist.syncing, `/app/playlist/${encodeURIComponent(id)}`);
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
              {!guest && (
                <button
                  className={`text-button${p.pinned ? " active" : ""}`}
                  aria-pressed={p.pinned}
                  onClick={async () => {
                    try {
                      await api(`/app/playlist/${encodeURIComponent(p.id)}/pin`, { body: { pinned: !p.pinned } });
                      invalidate("/app/playlist");
                      toast(t(p.pinned ? "unpinned" : "pinnedToTop"));
                    } catch (e) {
                      toast((e as Error).message, "error");
                    }
                  }}
                >
                  <PinIcon size={14} />
                  {t(p.pinned ? "unpin" : "pin")}
                </button>
              )}
              {url && (
                <a className="text-button" href={url} target="_blank" rel="noreferrer">
                  <ExternalLink size={14} />
                  {t("openInSpotify")}
                </a>
              )}
            </div>
          </div>
        </section>
        {p.syncing && p.hasSongs && <SyncingNote>{t("playlistImporting", { n: f.number(songs.length), total: f.number(p.total) })}</SyncingNote>}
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
            <SongList songs={shown} resetKey={order} empty={t(order === "unplayed" ? "everySongPlayed" : "emptyPlaylist")} />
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
