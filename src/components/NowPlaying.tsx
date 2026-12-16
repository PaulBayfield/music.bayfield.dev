// The now playing bar: what's playing on your Spotify (phone, desktop app, speaker), with its controls.
//
// Asks the server every 5 s while the tab is visible and moves the progress bar by itself in between.
// Controls act at once on screen, then ask Spotify, then check again. Phones get a mini player above
// the tab bar that opens a full-screen player. Controls need Spotify Premium (Spotify's rule).

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Devices, ExternalLink, Heart, Monitor, Pause, Play, Repeat, Smartphone, Speaker, api, invalidate, useToast } from "@paulbayfield/ui";
import { imageOf, type Image } from "../lib/api";
import { useApp } from "../lib/app";
import { useSettings } from "../lib/settings";

interface Player {
  canControl: boolean;
  canLike: boolean;
  playing: null | {
    isPlaying: boolean;
    progressMs: number;
    durationMs: number;
    shuffle: boolean;
    repeat: "off" | "track" | "context";
    device: { id: string | null; name: string; type: string; volume: number | null; supportsVolume: boolean } | null;
    context: { type: string; id: string; name: string | null; known: boolean } | null;
    item: {
      kind: "track" | "episode";
      id: string;
      name: string;
      known: boolean;
      artists: { id: string | null; name: string }[];
      album: { id: string | null; name: string | null; images: Image[] };
      liked: boolean;
    };
  };
}
type Playing = NonNullable<Player["playing"]>;
interface DeviceRow {
  id: string | null;
  name: string;
  type: string;
  is_active: boolean;
  is_restricted: boolean;
}

const POLL_MS = 5000;

function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** What's playing, kept fresh; `progress` moves on its own while playing. */
function usePlayer() {
  const [state, setState] = useState<Player | null>(null);
  // When `progressMs` was true, in this browser's clock.
  const [at, setAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const busy = useRef(0);

  const load = useCallback(async () => {
    try {
      const p = await api<Player>("/app/player");
      // A click in flight wins over an answer that may predate it.
      if (busy.current > 0) return;
      setState(p);
      setAt(Date.now());
    } catch {
      setState(null);
    }
  }, []);

  useEffect(() => {
    let timer: number | undefined;
    const tick = () => {
      if (!document.hidden) void load();
      timer = window.setTimeout(tick, POLL_MS);
    };
    tick();
    const onVisible = () => !document.hidden && void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const p = state?.playing;
  const moving = !!p?.isPlaying;
  useEffect(() => {
    if (!moving) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [moving]);

  const progress = p ? Math.min(p.durationMs, p.progressMs + (p.isPlaying ? Math.max(0, now - at) : 0)) : 0;
  // The song ended between two checks: look now rather than sit at the end.
  const ended = !!p && p.isPlaying && p.durationMs > 0 && progress >= p.durationMs;
  useEffect(() => {
    if (ended) void load();
  }, [ended, load]);

  /** Shows the change at once, sends it, then checks what Spotify really did. */
  const act = useCallback(
    async (change: (p: Playing) => Playing, send: () => Promise<unknown>) => {
      busy.current++;
      setState((s) => (s?.playing ? { ...s, playing: change({ ...s.playing, progressMs: s.playing.progressMs + (s.playing.isPlaying ? Date.now() - at : 0) }) } : s));
      setAt(Date.now());
      try {
        await send();
      } finally {
        busy.current--;
        // Spotify takes a moment to report the change.
        window.setTimeout(() => void load(), 600);
        window.setTimeout(() => void load(), 2000);
      }
    },
    [at, load],
  );

  return { state, progress, act, load };
}

/** The cover's colour, darkened, for the full-screen player; null if the image won't say. */
function useCoverColour(url: string | null) {
  const [colour, setColour] = useState<string | null>(null);
  useEffect(() => {
    setColour(null);
    if (!url) return;
    const img = new window.Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = c.height = 8;
        const g = c.getContext("2d", { willReadFrequently: true });
        if (!g) return;
        g.drawImage(img, 0, 0, 8, 8);
        const d = g.getImageData(0, 0, 8, 8).data;
        let r = 0, gr = 0, b = 0;
        for (let i = 0; i < d.length; i += 4) (r += d[i]), (gr += d[i + 1]), (b += d[i + 2]);
        const n = d.length / 4;
        // Dark enough for white text on top.
        const k = Math.min(1, 90 / Math.max(1, Math.max(r, gr, b) / n));
        setColour(`rgb(${Math.round((r / n) * k)}, ${Math.round((gr / n) * k)}, ${Math.round((b / n) * k)})`);
      } catch {
        // The image server doesn't allow reading it: the fixed colour stays.
      }
    };
    img.src = url;
  }, [url]);
  return colour;
}

function DeviceIcon({ type, size = 15 }: { type: string; size?: number }) {
  const t = type.toLowerCase();
  if (t === "smartphone" || t === "tablet") return <Smartphone size={size} />;
  if (t === "speaker" || t === "avr" || t === "stb" || t === "audiodongle" || t === "castaudio") return <Speaker size={size} />;
  if (t === "computer") return <Monitor size={size} />;
  return <Devices size={size} />;
}

// Icons the shared library doesn't have.
const Svg = ({ size, children, fill }: { size: number; children: ReactNode; fill?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? "currentColor" : "none"} stroke={fill ? "none" : "currentColor"} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);
const Prev = ({ size = 18 }: { size?: number }) => (
  <Svg size={size} fill>
    <path d="M6 5h2v14H6zM20 5v14L9 12z" />
  </Svg>
);
const Next = ({ size = 18 }: { size?: number }) => (
  <Svg size={size} fill>
    <path d="M16 5h2v14h-2zM4 5v14l11-7z" />
  </Svg>
);
const Shuffle = ({ size = 17 }: { size?: number }) => (
  <Svg size={size}>
    <path d="M16 3h5v5" />
    <path d="M4 20 21 3" />
    <path d="M21 16v5h-5" />
    <path d="M15 15l6 6" />
    <path d="M4 4l5 5" />
  </Svg>
);
const Volume = ({ size = 17, muted }: { size?: number; muted?: boolean }) => (
  <Svg size={size}>
    <path d="M11 5 6 9H2v6h4l5 4z" />
    {muted ? (
      <path d="m22 9-6 6M16 9l6 6" />
    ) : (
      <>
        <path d="M15.5 8.5a5 5 0 0 1 0 7" />
        <path d="M19 5a10 10 0 0 1 0 14" />
      </>
    )}
  </Svg>
);

function spotifyUrl(item: Playing["item"]) {
  return `https://open.spotify.com/${item.kind}/${item.id}`;
}

/** Everything the bar and the full-screen player share. */
function usePlayerActions() {
  const player = usePlayer();
  const toast = useToast();
  const { t } = useSettings();
  const fail = (e: Error) => toast(e.message, "error");
  const post = (action: string, body?: unknown) => api(`/app/player/${action}`, { method: "POST", body: body ?? {} });
  const run = (change: (p: Playing) => Playing, action: string, body?: unknown) => player.act(change, () => post(action, body)).catch(fail);
  const p = player.state?.playing;
  return {
    ...player,
    togglePlay: () => p && run((x) => ({ ...x, isPlaying: !x.isPlaying }), p.isPlaying ? "pause" : "play"),
    next: () => run((x) => ({ ...x, progressMs: 0 }), "next"),
    // Like Spotify: "previous" restarts the song when it's past 3 s.
    previous: () => run((x) => ({ ...x, progressMs: 0 }), "previous"),
    seek: (ms: number) => run((x) => ({ ...x, progressMs: ms }), "seek", { positionMs: ms }),
    shuffle: () => p && run((x) => ({ ...x, shuffle: !x.shuffle }), "shuffle", { on: !p.shuffle }),
    repeat: () => {
      if (!p) return;
      const mode = p.repeat === "off" ? "context" : p.repeat === "context" ? "track" : "off";
      void run((x) => ({ ...x, repeat: mode }), "repeat", { mode });
    },
    volume: (percent: number) => run((x) => (x.device ? { ...x, device: { ...x.device, volume: percent } } : x), "volume", { percent }),
    transfer: (id: string) => run((x) => x, "transfer", { deviceId: id }),
    like: () => {
      if (!p || p.item.kind !== "track") return;
      if (!player.state?.canLike) {
        toast(t("npLikeReconnect"), "error");
        return;
      }
      const liked = !p.item.liked;
      void player
        .act(
          (x) => ({ ...x, item: { ...x.item, liked } }),
          () => api("/app/player/like", { method: "POST", body: { trackId: p.item.id, liked } }),
        )
        .then(() => {
          // Liked songs, an artist's songs, playlists: show the heart there too.
          invalidate("/app/liked");
          invalidate("/app/artist");
          invalidate("/app/playlist");
          toast(liked ? t("npLiked") : t("npUnliked"));
        }, fail);
    },
  };
}
type Actions = ReturnType<typeof usePlayerActions>;

/** Title, "artist · album" and where it plays from, as links to their pages when there are some. */
function SongText({ p, onNavigate, big }: { p: Playing; onNavigate?: () => void; big?: boolean }) {
  const { t } = useSettings();
  const { navigate } = useApp();
  const go = (fn: () => void) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onNavigate?.();
    fn();
  };
  const item = p.item;
  const track = item.kind === "track" && item.known;
  const first = item.artists[0];
  return (
    <div className="np-text">
      {track ? (
        <a className="np-title" href={`/track/${item.id}`} onClick={go(() => navigate({ name: "track", id: item.id }))}>
          {item.name}
        </a>
      ) : (
        <span className="np-title">{item.name}</span>
      )}
      <span className="np-sub">
        {item.kind === "episode" ? (
          <>{item.album.name ?? t("npPodcast")}</>
        ) : (
          <>
            {first?.id && item.known ? (
              <a href={`/artist/${first.id}`} onClick={go(() => navigate({ name: "artist", id: first.id! }))}>
                {first.name}
              </a>
            ) : (
              first?.name
            )}
            {item.artists.length > 1 && `, ${item.artists.slice(1).map((a) => a.name).join(", ")}`}
            {item.album.name && !big && (
              <>
                {" · "}
                {item.album.id && item.known ? (
                  <a href={`/album/${item.album.id}`} onClick={go(() => navigate({ name: "album", id: item.album.id! }))}>
                    {item.album.name}
                  </a>
                ) : (
                  item.album.name
                )}
              </>
            )}
          </>
        )}
      </span>
      {!big && p.context?.type === "playlist" && p.context.name && (
        <span className="np-context">
          {t("npFrom")}{" "}
          {p.context.known ? (
            <a href={`/playlist/${p.context.id}`} onClick={go(() => navigate({ name: "playlist", id: p.context!.id }))}>
              {p.context.name}
            </a>
          ) : (
            p.context.name
          )}
        </span>
      )}
    </div>
  );
}

function LikeButton({ a, p, size = 18 }: { a: Actions; p: Playing; size?: number }) {
  const { t } = useSettings();
  if (p.item.kind !== "track") return null;
  const liked = p.item.liked;
  return (
    <button
      className={`np-icon np-like${liked ? " on" : ""}`}
      onClick={(e) => {
        e.stopPropagation();
        a.like();
      }}
      aria-label={liked ? t("npUnlike") : t("npLike")}
      aria-pressed={liked}
      title={a.state?.canLike ? undefined : t("npLikeReconnect")}
    >
      <Heart size={size} filled={liked} />
    </button>
  );
}

/** The progress bar: a range input, so it can be dragged, clicked and moved with the arrow keys. */
function Progress({ a, p, readOnly, showRemaining }: { a: Actions; p: Playing; readOnly?: boolean; showRemaining?: boolean }) {
  const { t } = useSettings();
  const [drag, setDrag] = useState<number | null>(null);
  const value = drag ?? a.progress;
  const pct = p.durationMs ? (value / p.durationMs) * 100 : 0;
  return (
    <div className="np-progress">
      <span>{clock(value)}</span>
      {readOnly ? (
        <div className="np-range" style={{ "--pct": `${pct}%` } as CSSProperties}>
          <div className="np-range-track" />
        </div>
      ) : (
        <input
          type="range"
          className="np-range"
          style={{ "--pct": `${pct}%` } as CSSProperties}
          min={0}
          max={p.durationMs || 1}
          step={1000}
          value={value}
          aria-label={t("npSeek")}
          aria-valuetext={`${clock(value)} / ${clock(p.durationMs)}`}
          onChange={(e) => setDrag(Number(e.target.value))}
          onPointerUp={() => {
            if (drag !== null) void a.seek(drag);
            setDrag(null);
          }}
          onKeyUp={(e) => {
            if (drag !== null && /Arrow|Page|Home|End/.test(e.key)) {
              void a.seek(drag);
              setDrag(null);
            }
          }}
        />
      )}
      <span>{showRemaining ? `-${clock(p.durationMs - value)}` : clock(p.durationMs)}</span>
    </div>
  );
}

function VolumeControl({ a, p }: { a: Actions; p: Playing }) {
  const { t } = useSettings();
  const [local, setLocal] = useState<number | null>(null);
  const before = useRef(50);
  const device = p.device;
  if (!device || !device.supportsVolume || device.volume === null) return null;
  const value = local ?? device.volume;
  return (
    <>
      <button
        className="np-icon np-mute"
        aria-label={value === 0 ? t("npUnmute") : t("npMute")}
        onClick={() => {
          if (value > 0) before.current = value;
          void a.volume(value === 0 ? before.current || 50 : 0);
        }}
      >
        <Volume muted={value === 0} />
      </button>
      <input
        type="range"
        className="np-range np-volume"
        style={{ "--pct": `${value}%` } as CSSProperties}
        min={0}
        max={100}
        step={2}
        value={value}
        aria-label={t("npVolume")}
        onChange={(e) => setLocal(Number(e.target.value))}
        onPointerUp={() => {
          if (local !== null) void a.volume(local);
          setLocal(null);
        }}
        onKeyUp={() => {
          if (local !== null) void a.volume(local);
          setLocal(null);
        }}
      />
    </>
  );
}

/** The device chip, and the menu to move playback to another device. */
function DevicePicker({ a, p, dark }: { a: Actions; p: Playing; dark?: boolean }) {
  const { t } = useSettings();
  const [open, setOpen] = useState(false);
  const [devices, setDevices] = useState<DeviceRow[] | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    setDevices(null);
    api<DeviceRow[]>("/app/player/devices").then(setDevices, () => setDevices([]));
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  if (!p.device) return null;
  const label = (
    <>
      <DeviceIcon type={p.device.type} />
      <span>{p.device.name}</span>
    </>
  );
  if (!a.state?.canControl) return <span className={`np-device${dark ? " dark" : ""}`}>{label}</span>;
  return (
    <div className="np-device-box" ref={box}>
      <button className={`np-device${dark ? " dark" : ""}`} onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="menu" aria-label={`${t("npDevice")}: ${p.device.name}`}>
        {label}
      </button>
      {open && (
        <div className="np-menu" role="menu">
          <span className="np-menu-title">{t("npPlayOn")}</span>
          {devices === null && <span className="np-menu-note">…</span>}
          {devices?.length === 0 && <span className="np-menu-note">{t("npNoDevices")}</span>}
          {devices?.map((d) => (
            <button
              key={d.id ?? d.name}
              role="menuitem"
              className={`np-menu-item${d.is_active ? " on" : ""}`}
              disabled={!d.id || d.is_restricted}
              onClick={() => {
                setOpen(false);
                if (d.id && !d.is_active) void a.transfer(d.id);
              }}
            >
              <DeviceIcon type={d.type} size={16} />
              <span className="np-menu-name">{d.name}</span>
              {d.is_active && <span className="np-menu-tag">{p.isPlaying ? t("npPlayingNow") : t("npPaused")}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Cover({ p, size }: { p: Playing; size: number }) {
  const src = imageOf(p.item.album.images, size * 2);
  return (
    <div className={`np-cover${p.isPlaying ? "" : " paused"}`} style={{ width: size, height: size }}>
      {src && <img src={src} alt="" width={size} height={size} />}
    </div>
  );
}

function Transport({ a, p, big }: { a: Actions; p: Playing; big?: boolean }) {
  const { t } = useSettings();
  const s = big ? 30 : 18;
  return (
    <div className="np-transport">
      <button className={`np-icon${p.shuffle ? " on" : ""}`} onClick={a.shuffle} aria-label={t("npShuffle")} aria-pressed={p.shuffle}>
        <Shuffle size={big ? 22 : 17} />
      </button>
      <button className="np-icon" onClick={a.previous} aria-label={t("npPrevious")}>
        <Prev size={s} />
      </button>
      <button className="np-play" onClick={a.togglePlay} aria-label={p.isPlaying ? t("npPause") : t("npPlay")}>
        {p.isPlaying ? <Pause size={s} /> : <Play size={s} />}
      </button>
      <button className="np-icon" onClick={a.next} aria-label={t("npNext")}>
        <Next size={s} />
      </button>
      <button
        className={`np-icon np-repeat${p.repeat !== "off" ? " on" : ""}`}
        onClick={a.repeat}
        aria-label={p.repeat === "track" ? t("npRepeatOne") : t("npRepeat")}
        aria-pressed={p.repeat !== "off"}
      >
        <Repeat size={big ? 22 : 17} />
        {p.repeat === "track" && <span className="np-repeat-one">1</span>}
      </button>
    </div>
  );
}

/** The full-screen player on phones. */
function Expanded({ a, p, close }: { a: Actions; p: Playing; close: () => void }) {
  const { t } = useSettings();
  const { navigate } = useApp();
  const colour = useCoverColour(imageOf(p.item.album.images, 64));
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [close]);
  const ctx = p.context;
  const from = ctx?.type === "playlist" ? t("npFromPlaylist") : ctx?.type === "album" ? t("npFromAlbum") : ctx?.type === "artist" ? t("npFromArtist") : null;
  const first = p.item.artists[0];
  const canControl = a.state?.canControl;
  return createPortal(
    <div className="np-sheet" role="dialog" aria-modal="true" aria-label={t("npPlayer")} style={colour ? ({ "--np-tint": colour } as CSSProperties) : undefined}>
      <div className="np-sheet-top">
        <button ref={closeRef} className="np-icon" onClick={close} aria-label={t("npClose")}>
          <ChevronDown size={24} />
        </button>
        <div className="np-sheet-from">
          {from && ctx?.name && (
            <>
              <span>{from}</span>
              <b>{ctx.name}</b>
            </>
          )}
        </div>
        <a className="np-icon" href={spotifyUrl(p.item)} target="_blank" rel="noreferrer" aria-label={t("openInSpotify")}>
          <ExternalLink size={19} />
        </a>
      </div>
      <div className="np-sheet-art">
        <Cover p={p} size={320} />
      </div>
      <div className="np-sheet-head">
        <SongText p={p} big onNavigate={close} />
        <LikeButton a={a} p={p} size={24} />
      </div>
      <Progress a={a} p={p} readOnly={!canControl} showRemaining />
      {canControl ? <Transport a={a} p={p} big /> : <p className="np-premium">{t("npPremium")}</p>}
      <div className="np-sheet-foot">
        <DevicePicker a={a} p={p} dark />
        {p.item.kind === "track" && p.item.known && (
          <div className="np-sheet-links">
            {first?.id && (
              <button
                className="np-chip"
                onClick={() => {
                  close();
                  navigate({ name: "artist", id: first.id! });
                }}
              >
                {t("npArtist")}
              </button>
            )}
            {p.item.album.id && (
              <button
                className="np-chip"
                onClick={() => {
                  close();
                  navigate({ name: "album", id: p.item.album.id! });
                }}
              >
                {t("npAlbum")}
              </button>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

export function NowPlaying() {
  const { guest, me } = useApp();
  if (guest || !me.spotifyLinked) return null;
  return <Bar />;
}

function Bar() {
  const { t } = useSettings();
  const a = usePlayerActions();
  const [expanded, setExpanded] = useState(false);
  const close = useCallback(() => setExpanded(false), []);
  const p = a.state?.playing;
  // Nothing playing: no bar, the page keeps its height.
  if (!p) return null;
  const canControl = a.state?.canControl;
  const pct = p.durationMs ? (a.progress / p.durationMs) * 100 : 0;
  return (
    <>
      {/* Tablet and desktop */}
      <section className="np-bar" aria-label={t("npPlayer")}>
        <div className="np-left">
          <Cover p={p} size={52} />
          <SongText p={p} />
          <LikeButton a={a} p={p} />
        </div>
        <div className="np-center">
          {canControl && <Transport a={a} p={p} />}
          <Progress a={a} p={p} readOnly={!canControl} />
        </div>
        <div className="np-right">
          {!canControl && <span className="np-note">{p.device && (p.isPlaying ? t("npPlayingOn", { name: p.device.name }) : t("npPausedOn", { name: p.device.name }))}</span>}
          {canControl && <DevicePicker a={a} p={p} />}
          {canControl && <VolumeControl a={a} p={p} />}
          <a className={canControl ? "np-icon" : "np-open"} href={spotifyUrl(p.item)} target="_blank" rel="noreferrer" aria-label={t("openInSpotify")} title={t("openInSpotify")}>
            {canControl ? <ExternalLink size={16} /> : t("openInSpotify")}
          </a>
        </div>
      </section>

      {/* Phones: above the tab bar, opens the full-screen player */}
      <section className="np-mini" aria-label={t("npPlayer")}>
        <button className="np-mini-open" onClick={() => setExpanded(true)} aria-label={`${t("npExpand")}: ${p.item.name}`}>
          <Cover p={p} size={44} />
          <span className="np-text">
            <span className="np-title">{p.item.name}</span>
            <span className="np-sub">
              {p.device && (
                <span className="np-mini-device">
                  <DeviceIcon type={p.device.type} size={12} />
                  {p.device.name}
                </span>
              )}
              {p.item.artists[0] && ` · ${p.item.artists[0].name}`}
            </span>
          </span>
        </button>
        <LikeButton a={a} p={p} size={20} />
        {canControl && (
          <button className="np-icon np-mini-play" onClick={a.togglePlay} aria-label={p.isPlaying ? t("npPause") : t("npPlay")}>
            {p.isPlaying ? <Pause size={22} /> : <Play size={22} />}
          </button>
        )}
        <div className="np-mini-line" style={{ width: `${pct}%` }} />
      </section>
      {expanded && <Expanded a={a} p={p} close={close} />}
    </>
  );
}
