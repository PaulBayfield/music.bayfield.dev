// Lists of songs from your library (an artist's songs by album, liked songs, a playlist): each one
// with a heart when it's liked, how often you played it and when you last did.

import { ChevronLeft, ChevronRight, Heart, Play } from "@paulbayfield/ui";
import { useRef, useState, type ReactNode } from "react";
import type { Song } from "../lib/api";
import { useApp } from "../lib/app";
import { useSettings } from "../lib/settings";
import { Cover, mmss } from "./music";

/**
 * `album`: the songs of one album, numbered as on it, no cover.
 * `list`: numbered in order, with the cover, the artists and the album.
 * Long lists come in pages of `pageSize`; `resetKey` (the sort, the filter) goes back to the first.
 */
export function SongList({
  songs,
  mode = "list",
  pageSize = 50,
  resetKey,
  empty,
}: {
  songs: Song[];
  mode?: "album" | "list";
  pageSize?: number;
  resetKey?: string;
  empty?: ReactNode;
}) {
  const { t } = useSettings();
  const [page, setPage] = useState(0);
  const [key, setKey] = useState(resetKey);
  const top = useRef<HTMLDivElement>(null);
  // A new sort or filter starts over; the list refreshing during a sync keeps the page.
  if (key !== resetKey) {
    setKey(resetKey);
    setPage(0);
  }
  if (!songs.length) return <p className="empty-card">{empty ?? t("noData")}</p>;
  const pages = Math.ceil(songs.length / pageSize);
  const current = Math.min(page, pages - 1);
  const from = current * pageSize;
  const go = (p: number) => {
    setPage(p);
    // Back to the top of the list when it's scrolled out of view.
    const el = top.current;
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: "start" });
  };
  return (
    <div className={`song-list song-list-${mode}`} role="list" ref={top}>
      {songs.slice(from, from + pageSize).map((s, i) => (
        <SongRow key={`${s.id}:${s.position ?? from + i}`} song={s} n={mode === "album" ? s.track_number : from + i + 1} mode={mode} />
      ))}
      {pages > 1 && <Pager page={current} pages={pages} from={from} to={Math.min(from + pageSize, songs.length)} total={songs.length} go={go} />}
    </div>
  );
}

/** ‹ 1 … 4 5 [6] 7 8 … 116 ›, with "51–100 of 5,800". */
function Pager({ page, pages, from, to, total, go }: { page: number; pages: number; from: number; to: number; total: number; go: (page: number) => void }) {
  const { t, f } = useSettings();
  const numbers: (number | "gap")[] = [];
  for (let p = 0; p < pages; p++) {
    if (p === 0 || p === pages - 1 || Math.abs(p - page) <= 2) numbers.push(p);
    else if (numbers[numbers.length - 1] !== "gap") numbers.push("gap");
  }
  return (
    <nav className="pager" aria-label={t("pagination")}>
      <span className="pager-range">{t("rangeOfTotal", { from: f.number(from + 1), to: f.number(to), total: f.number(total) })}</span>
      <div className="pager-buttons">
        <button className="icon-button" disabled={page === 0} onClick={() => go(page - 1)} aria-label={t("previousPage")} title={t("previousPage")}>
          <ChevronLeft size={16} />
        </button>
        {numbers.map((p, i) =>
          p === "gap" ? (
            <span key={`gap${i}`} className="pager-gap">
              …
            </span>
          ) : (
            <button key={p} className={`pager-page${p === page ? " active" : ""}`} aria-current={p === page ? "page" : undefined} onClick={() => go(p)}>
              {f.number(p + 1)}
            </button>
          ),
        )}
        <button className="icon-button" disabled={page === pages - 1} onClick={() => go(page + 1)} aria-label={t("nextPage")} title={t("nextPage")}>
          <ChevronRight size={16} />
        </button>
      </div>
    </nav>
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
