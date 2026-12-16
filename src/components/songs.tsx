// Lists of songs from your library (an artist's songs by album, liked songs, a playlist): each one
// with a heart when it's liked, how often you played it and when you last did.

import { Heart, Play } from "@paulbayfield/ui";
import { useState, type ReactNode } from "react";
import type { Song } from "../lib/api";
import { useApp } from "../lib/app";
import { useSettings } from "../lib/settings";
import { Cover, mmss } from "./music";

/**
 * `album`: the songs of one album, numbered as on it, no cover.
 * `list`: numbered in order, with the cover, the artists and the album.
 */
export function SongList({ songs, mode = "list", limit = 100, empty }: { songs: Song[]; mode?: "album" | "list"; limit?: number; empty?: ReactNode }) {
  const { t } = useSettings();
  const [shown, setShown] = useState(limit);
  if (!songs.length) return <p className="empty-card">{empty ?? t("noData")}</p>;
  return (
    <div className={`song-list song-list-${mode}`} role="list">
      {songs.slice(0, shown).map((s, i) => (
        <SongRow key={`${s.id}:${s.position ?? i}`} song={s} n={mode === "album" ? s.track_number : i + 1} mode={mode} />
      ))}
      {songs.length > shown && (
        <button className="link-button breakdown-more" onClick={() => setShown((n) => n + 200)}>
          {t("showMoreN", { n: Math.min(200, songs.length - shown), total: songs.length })}
        </button>
      )}
    </div>
  );
}

function SongRow({ song: s, n, mode }: { song: Song; n: number; mode: "album" | "list" }) {
  const { t, f } = useSettings();
  const { navigate, play, guest } = useApp();
  const open = () => navigate({ name: "track", id: s.id });
  const playButton = !guest && (
    <button
      className={mode === "album" ? "song-play" : "media-play"}
      title={t("playOnSpotify")}
      aria-label={t("playOnSpotify")}
      onClick={(e) => {
        e.stopPropagation();
        play(s.id);
      }}
    >
      <Play size={14} />
    </button>
  );
  return (
    <div className={`song-row${s.count ? "" : " unplayed"}`} role="listitem" tabIndex={0} onClick={open} onKeyDown={(e) => e.key === "Enter" && open()}>
      <span className="song-n">
        <span>{n}</span>
        {mode === "album" && playButton}
      </span>
      {mode === "list" && (
        <span className="media-cover">
          <Cover images={s.album.images ?? undefined} size={36} kind="track" />
          {playButton}
        </span>
      )}
      <span className="media-text">
        <span className="media-title" title={s.name}>
          {s.name}
          {s.explicit && <span className="explicit" title={t("explicit")}>E</span>}
        </span>
        <span className="media-subtitle">
          {mode === "album" ? mmss(s.duration_ms) : <SongSubtitle song={s} />}
        </span>
      </span>
      <span className="song-liked">{s.liked && <Heart size={14} filled aria-label={t("liked")} />}</span>
      <span className="song-plays">{s.count ? <b>{f.number(s.count)}</b> : <span className="muted">{t("neverPlayed")}</span>}</span>
      <span className="song-last muted">{s.last ? f.relative(s.last) : ""}</span>
    </div>
  );
}

function SongSubtitle({ song: s }: { song: Song }) {
  const { navigate } = useApp();
  const link = (label: string, go: () => void, key: string) => (
    <button
      key={key}
      className="inline-link"
      onClick={(e) => {
        e.stopPropagation();
        go();
      }}
    >
      {label}
    </button>
  );
  return (
    <>
      {s.artists.map((a, i) => (
        <span key={a.id}>
          {i > 0 && ", "}
          {link(a.name, () => navigate({ name: "artist", id: a.id }), a.id)}
        </span>
      ))}
      {s.album.id && s.album.name && (
        <>
          {" · "}
          {link(s.album.name, () => navigate({ name: "album", id: s.album.id! }), "album")}
        </>
      )}
    </>
  );
}

/** The header above a SongList: the columns' names. */
export function SongListHead({ mode = "list" }: { mode?: "album" | "list" }) {
  const { t } = useSettings();
  return (
    <div className={`song-row song-head song-list-${mode}`} aria-hidden="true">
      <span className="song-n">#</span>
      {mode === "list" && <span />}
      <span>{t("track")}</span>
      <span />
      <span className="song-plays">{t("plays")}</span>
      <span className="song-last">{t("lastListen")}</span>
    </div>
  );
}
