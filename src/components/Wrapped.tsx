// A year in music: a landing page (pick a year, see the summary) and a full-screen story of slides
// that play by themselves. Tap the right side for the next slide, the left side for the previous
// one, hold to pause; ← → Space and Esc on a keyboard. Motion is CSS; with "reduce motion", it stays still.

import { useApi, X, Play, ToolbarExtras } from "@paulbayfield/ui";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { imageOf, type Image, type Wrapped } from "../lib/api";
import { useApp } from "../lib/app";
import { useSettings } from "../lib/settings";
import { Loading } from "./EntityPages";

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A number that counts up to `to` once its slide shows. */
function useCountUp(to: number, { duration = 1600, delay = 250 } = {}) {
  const [value, setValue] = useState(() => (reducedMotion() ? to : 0));
  useEffect(() => {
    if (reducedMotion()) return setValue(to);
    let frame = 0;
    const startAt = performance.now() + delay;
    const tick = (now: number) => {
      const p = Math.min(1, Math.max(0, (now - startAt) / duration));
      setValue(to * (1 - Math.pow(1 - p, 3)));
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [to, duration, delay]);
  return value;
}

function Count({ to, format, ...o }: { to: number; format: (n: number) => string; duration?: number; delay?: number }) {
  return <>{format(Math.round(useCountUp(to, o)))}</>;
}

/** Staggered entrance: the n-th element of a slide comes in after the ones before. */
const at = (i: number) => ({ "--i": i }) as CSSProperties;

const minutes = (ms: number) => Math.round(ms / 60_000);

/** Night owl, early bird…: from the hour you listen the most. */
function listenerKind(hour: number) {
  if (hour >= 5 && hour < 11) return "wrappedEarlyBird";
  if (hour >= 11 && hour < 17) return "wrappedDaytime";
  if (hour >= 17 && hour < 22) return "wrappedEvening";
  return "wrappedNightOwl";
}

// --- The page ---

export function WrappedPage({ year: asked }: { year?: number }) {
  const { t } = useSettings();
  const { navigate } = useApp();
  const years = useApi<number[]>("/app/wrapped/years").data;
  const year = asked ?? years?.[0];
  const req = useApi<Wrapped>(year ? `/app/wrapped/${year}` : null);
  const [playing, setPlaying] = useState(false);
  const w = req.data;

  if (years && !years.length) {
    return (
      <>
        <ToolbarExtras title={t("wrapped")} />
        <div className="page">
          <div className="empty-state">
            <p>{t("wrappedNothing")}</p>
          </div>
        </div>
      </>
    );
  }
  if (!w || w.year !== year) return <Loading error={req.error} />;

  return (
    <>
      <ToolbarExtras title={t("wrappedTitle", { year: w.year })} />
      <div className="page">
        <section className="wrapped-hero" onClick={() => setPlaying(true)}>
          <Backdrop palette={0} />
          <div className="wrapped-hero-text">
            <span className="wrapped-kicker">{t("wrapped")}</span>
            <h1 className="wrapped-hero-year">{w.year}</h1>
            <p>{t("wrappedHeroLine")}</p>
            <button className="wrapped-play" onClick={() => setPlaying(true)} autoFocus>
              <Play size={18} />
              {t("wrappedStart")}
            </button>
          </div>
        </section>
        {years && years.length > 1 && (
          <div className="segmented wrapped-years" role="group" aria-label={t("wrappedPickYear")}>
            {years.map((y) => (
              <button key={y} className={y === w.year ? "active" : ""} onClick={() => navigate({ name: "wrapped", year: y })}>
                {y}
              </button>
            ))}
          </div>
        )}
        <Summary w={w} />
      </div>
      {playing && <Story w={w} onClose={() => setPlaying(false)} />}
    </>
  );
}

/** The year on one card: on the page, and as the story's last slide. */
function Summary({ w, inStory }: { w: Wrapped; inStory?: boolean }) {
  const { t, f } = useSettings();
  const { navigate } = useApp();
  const go = (fn: () => void) => (inStory ? undefined : fn);
  return (
    <section className={`wrapped-summary${inStory ? " in-story" : ""}`}>
      <div className="wrapped-summary-cover w-rise" style={at(0)}>
        <Art images={w.topArtists[0]?.artist.images} size={inStory ? 200 : 160} round />
      </div>
      <div className="wrapped-summary-cols">
        <div className="w-rise" style={at(1)}>
          <h3>{t("topArtists")}</h3>
          <ol>
            {w.topArtists.map((a) => (
              <li key={a.artist.id} onClick={go(() => navigate({ name: "artist", id: a.artist.id }))}>
                {a.artist.name}
              </li>
            ))}
          </ol>
        </div>
        <div className="w-rise" style={at(2)}>
          <h3>{t("topTracks")}</h3>
          <ol>
            {w.topTracks.map((s) => (
              <li key={s.id} onClick={go(() => navigate({ name: "track", id: s.id }))}>
                {s.name}
              </li>
            ))}
          </ol>
        </div>
      </div>
      <div className="wrapped-summary-stats">
        <div className="w-rise" style={at(3)}>
          <h3>{t("wrappedMinutes")}</h3>
          <b>{f.number(minutes(w.totals.ms))}</b>
        </div>
        {w.genres[0] && (
          <div className="w-rise" style={at(4)}>
            <h3>{t("wrappedTopGenre")}</h3>
            <b className="wrapped-genre-name">{w.genres[0].genre}</b>
          </div>
        )}
        <div className="w-rise" style={at(5)}>
          <h3>{t("differentTracks")}</h3>
          <b>{f.number(w.totals.tracks)}</b>
        </div>
      </div>
      <span className="wrapped-summary-year">{w.year}</span>
    </section>
  );
}

function Art({ images, size, round }: { images: Image[] | null | undefined; size: number; round?: boolean }) {
  const url = imageOf(images ?? undefined, size * 2);
  const style = { width: size, height: size } as CSSProperties;
  if (!url) return <span className={`wrapped-art empty${round ? " round" : ""}`} style={style} aria-hidden="true" />;
  return <img className={`wrapped-art${round ? " round" : ""}`} style={style} src={url} alt="" />;
}

/** Moving blobs of colour behind a slide; each palette has its three colours (in CSS). */
function Backdrop({ palette }: { palette: number }) {
  return (
    <div className={`wrapped-backdrop palette-${palette % 6}`} aria-hidden="true">
      <span className="blob b1" />
      <span className="blob b2" />
      <span className="blob b3" />
      <span className="grain" />
    </div>
  );
}

// --- The story ---

interface Slide {
  key: string;
  /** Seconds on screen before the next one. */
  seconds: number;
  label: string;
  render: () => ReactNode;
}

function Story({ w, onClose }: { w: Wrapped; onClose: () => void }) {
  const { t } = useSettings();
  const slides = useSlides(w, onClose);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const held = useRef<{ at: number; x: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const last = index === slides.length - 1;

  const go = useCallback((step: number) => setIndex((i) => Math.min(slides.length - 1, Math.max(0, i + step))), [slides.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight" || e.key === " ") {
        e.preventDefault();
        go(1);
      } else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "p" || e.key === "P") setPaused((p) => !p);
    };
    window.addEventListener("keydown", onKey);
    // The page behind doesn't scroll while the story is open.
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    root.current?.focus();
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [go, onClose]);

  const slide = slides[index];
  return createPortal(
    <div
      className={`wrapped-story${paused ? " paused" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={t("wrappedTitle", { year: w.year })}
      tabIndex={-1}
      ref={root}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest("button, a")) return;
        held.current = { at: performance.now(), x: e.clientX };
        setPaused(true);
      }}
      onPointerUp={(e) => {
        const h = held.current;
        held.current = null;
        setPaused(false);
        // A tap moves on (left third: back); a long press was a pause.
        if (h && performance.now() - h.at < 250) go(e.clientX < window.innerWidth / 3 ? -1 : 1);
      }}
      onPointerCancel={() => {
        held.current = null;
        setPaused(false);
      }}
    >
      <Backdrop palette={index} />
      <div className="wrapped-progress" aria-hidden="true">
        {slides.map((s, i) => (
          <span key={s.key} className={i < index ? "done" : i === index ? "current" : ""}>
            {i === index && !last && <i key={index} style={{ animationDuration: `${s.seconds}s` }} onAnimationEnd={() => go(1)} />}
            {i === index && last && <i className="full" />}
          </span>
        ))}
      </div>
      <button className="wrapped-close" onClick={onClose} aria-label={t("close")} title={t("close")}>
        <X size={20} />
      </button>
      {/* A new key restarts every animation of the slide. */}
      <div className={`wrapped-slide slide-${slide.key}`} key={slide.key} aria-live="polite" aria-label={slide.label}>
        {slide.render()}
      </div>
      {last && <Confetti />}
      <div className="wrapped-story-actions">
        {last && (
          <button className="wrapped-pill" onClick={() => setIndex(0)}>
            {t("wrappedAgain")}
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}

function useSlides(w: Wrapped, close: () => void): Slide[] {
  const { t, f } = useSettings();
  const { guest, savePlaylist, me } = useApp();
  return useMemo(() => {
    const out: Slide[] = [];
    const top = w.topArtists[0];
    const song = w.topTracks[0];
    const album = w.topAlbums[0];
    const peakHour = w.byHour.indexOf(Math.max(...w.byHour));
    const peakMonth = w.byMonth.indexOf(Math.max(...w.byMonth));
    const month = (m: number) => f.monthYearLong(`${w.year}-${String(m + 1).padStart(2, "0")}-01`).replace(/\s*\d{4}$/, "");
    const change = w.totals.previousMs > 0 ? w.totals.ms / w.totals.previousMs - 1 : null;
    const yearDays = (Date.UTC(w.year + 1, 0, 1) - Date.UTC(w.year, 0, 1)) / 86_400_000;

    out.push({
      key: "intro",
      seconds: 4.5,
      label: t("wrappedTitle", { year: w.year }),
      render: () => (
        <div className="w-center">
          <div className="w-marquee" aria-hidden="true">
            {Array.from({ length: 6 }, (_, i) => (
              <span key={i}>{w.year}</span>
            ))}
          </div>
          <p className="w-kicker w-rise" style={at(0)}>
            {t("wrappedHello", { name: me.username })}
          </p>
          <h1 className="w-giant w-pop" style={at(1)}>
            {w.year}
          </h1>
          <p className="w-lead w-rise" style={at(3)}>
            {t("wrappedIntro")}
          </p>
        </div>
      ),
    });

    out.push({
      key: "minutes",
      seconds: 7,
      label: t("wrappedMinutes"),
      render: () => (
        <div className="w-center">
          <p className="w-kicker w-rise" style={at(0)}>
            {t("wrappedYouListened")}
          </p>
          <div className="w-number w-pop shine" style={at(1)}>
            <Count to={minutes(w.totals.ms)} format={f.number} duration={2200} />
          </div>
          <p className="w-lead w-rise" style={at(2)}>
            {t("wrappedMinutesOfMusic")}
          </p>
          <div className="w-facts">
            <span className="w-rise" style={at(4)}>
              {t("wrappedThatsDays", { n: f.number(Math.round((w.totals.ms / 86_400_000) * 10) / 10) })}
            </span>
            <span className="w-rise" style={at(5)}>
              {t("wrappedDaysWithMusic", { n: f.number(w.totals.days), total: f.number(yearDays) })}
            </span>
            {change !== null && (
              <span className="w-rise" style={at(6)}>
                {t(change >= 0 ? "wrappedMoreThan" : "wrappedLessThan", { share: f.percent(Math.abs(change)), year: w.year - 1 })}
              </span>
            )}
          </div>
        </div>
      ),
    });

    if (w.genres.length) {
      const max = w.genres[0].ms;
      out.push({
        key: "genres",
        seconds: 7,
        label: t("wrappedTopGenre"),
        render: () => (
          <div className="w-center">
            <p className="w-kicker w-rise" style={at(0)}>
              {t("wrappedYourSound")}
            </p>
            <h2 className="w-title w-pop" style={at(1)}>
              {w.genres[0].genre}
            </h2>
            <div className="w-genres">
              {w.genres.map((g, i) => (
                <div key={g.genre} className="w-genre w-rise" style={at(i + 3)}>
                  <span>{g.genre}</span>
                  <i style={{ "--w": `${(g.ms / max) * 100}%`, ...at(i + 4) } as CSSProperties} />
                </div>
              ))}
            </div>
          </div>
        ),
      });
    }

    if (top) {
      out.push({
        key: "artist",
        seconds: 7.5,
        label: t("wrappedTopArtist"),
        render: () => (
          <div className="w-center">
            <p className="w-kicker w-rise" style={at(0)}>
              {t("wrappedTopArtistKicker")}
            </p>
            <div className="w-portrait w-reveal" style={at(1)}>
              <span className="w-ring" />
              <Art images={top.artist.images} size={220} round />
            </div>
            <h2 className="w-title w-rise" style={at(4)}>
              {top.artist.name}
            </h2>
            <div className="w-facts">
              <span className="w-rise" style={at(5)}>
                {t("wrappedMinutesN", { n: f.number(minutes(top.ms)) })}
              </span>
              <span className="w-rise" style={at(6)}>
                {t("wrappedSongsOfThem", { n: f.number(top.tracks) })}
              </span>
              <span className="w-rise" style={at(7)}>
                {t("wrappedShareOfYear", { share: f.percent(top.ms / w.totals.ms) })}
              </span>
            </div>
          </div>
        ),
      });
      out.push({
        key: "artists",
        seconds: 8,
        label: t("topArtists"),
        render: () => (
          <div className="w-list-slide">
            <h2 className="w-title w-rise" style={at(0)}>
              {t("wrappedTopFiveArtists")}
            </h2>
            <ol className="w-list">
              {w.topArtists.map((a, i) => (
                <li key={a.artist.id} className="w-slide-in" style={at(i + 1)}>
                  <span className="w-rank">{i + 1}</span>
                  <Art images={a.artist.images} size={56} round />
                  <span className="w-list-text">
                    <b>{a.artist.name}</b>
                    <span>{t("wrappedMinutesN", { n: f.number(minutes(a.ms)) })}</span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        ),
      });
    }

    if (song) {
      out.push({
        key: "song",
        seconds: 7.5,
        label: t("wrappedTopSong"),
        render: () => (
          <div className="w-center">
            <p className="w-kicker w-rise" style={at(0)}>
              {t("wrappedTopSongKicker")}
            </p>
            <div className="w-vinyl-wrap w-pop" style={at(1)}>
              <div className="w-vinyl">
                <Art images={song.images} size={96} round />
              </div>
              <div className="w-sleeve">
                <Art images={song.images} size={190} />
              </div>
            </div>
            <h2 className="w-title w-rise" style={at(3)}>
              {song.name}
            </h2>
            <p className="w-lead w-rise" style={at(4)}>
              {song.artists.join(", ")}
            </p>
            <div className="w-facts">
              <span className="w-rise" style={at(5)}>
                {t("wrappedPlayedN", { n: f.number(song.plays) })}
              </span>
              {song.bestDayPlays > 1 && (
                <span className="w-rise" style={at(6)}>
                  {t("wrappedOnRepeat", { n: f.number(song.bestDayPlays), date: f.mediumDate(song.bestDay) })}
                </span>
              )}
            </div>
          </div>
        ),
      });
      out.push({
        key: "songs",
        seconds: 8,
        label: t("topTracks"),
        render: () => (
          <div className="w-list-slide">
            <h2 className="w-title w-rise" style={at(0)}>
              {t("wrappedTopFiveSongs")}
            </h2>
            <ol className="w-list">
              {w.topTracks.map((s, i) => (
                <li key={s.id} className="w-slide-in" style={at(i + 1)}>
                  <span className="w-rank">{i + 1}</span>
                  <Art images={s.images} size={56} />
                  <span className="w-list-text">
                    <b>{s.name}</b>
                    <span>
                      {s.artists.join(", ")} · {t("playsN", { n: f.number(s.plays) })}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        ),
      });
    }

    if (album) {
      out.push({
        key: "album",
        seconds: 6.5,
        label: t("wrappedTopAlbum"),
        render: () => (
          <div className="w-center">
            <p className="w-kicker w-rise" style={at(0)}>
              {t("wrappedTopAlbumKicker")}
            </p>
            <div className="w-tilt w-pop" style={at(1)}>
              <Art images={album.images} size={240} />
            </div>
            <h2 className="w-title w-rise" style={at(3)}>
              {album.name}
            </h2>
            <p className="w-lead w-rise" style={at(4)}>
              {[album.artists.join(", "), album.releaseDate?.slice(0, 4)].filter(Boolean).join(" · ")}
            </p>
            <div className="w-facts">
              <span className="w-rise" style={at(5)}>
                {t("wrappedMinutesN", { n: f.number(minutes(album.ms)) })}
              </span>
            </div>
          </div>
        ),
      });
    }

    {
      const max = Math.max(...w.byMonth, 1);
      out.push({
        key: "rhythm",
        seconds: 8,
        label: t("wrappedRhythm"),
        render: () => (
          <div className="w-center">
            <p className="w-kicker w-rise" style={at(0)}>
              {t("wrappedYouAre")}
            </p>
            <h2 className="w-title w-pop" style={at(1)}>
              {t(listenerKind(peakHour))}
            </h2>
            <p className="w-lead w-rise" style={at(2)}>
              {t("wrappedPeakHour", { hour: f.hour(peakHour) })}
            </p>
            <div className="w-months" role="img" aria-label={t("wrappedPeakMonth", { month: month(peakMonth) })}>
              {w.byMonth.map((ms, i) => (
                <span key={i} className={i === peakMonth ? "peak" : ""}>
                  <i style={{ "--h": `${Math.max(3, (ms / max) * 100)}%`, ...at(i + 3) } as CSSProperties} />
                  <small>{month(i).slice(0, 1).toUpperCase()}</small>
                </span>
              ))}
            </div>
            <p className="w-lead w-rise" style={at(16)}>
              {t("wrappedPeakMonth", { month: month(peakMonth) })}
            </p>
          </div>
        ),
      });
    }

    if (w.discoveries.count > 0) {
      out.push({
        key: "discoveries",
        seconds: 7.5,
        label: t("wrappedDiscoveries"),
        render: () => (
          <div className="w-center">
            <p className="w-kicker w-rise" style={at(0)}>
              {t("wrappedDiscoveredKicker")}
            </p>
            <div className="w-number w-pop shine" style={at(1)}>
              <Count to={w.discoveries.count} format={f.number} />
            </div>
            <p className="w-lead w-rise" style={at(2)}>
              {t("wrappedNewArtists")}
            </p>
            {w.discoveries.top.length > 0 && (
              <div className="w-bubbles">
                {w.discoveries.top.map((d, i) => (
                  <div key={d.artist.id} className="w-bubble w-pop" style={at(i + 4)}>
                    <Art images={d.artist.images} size={88} round />
                    <span>{d.artist.name}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ),
      });
    }

    out.push({
      key: "streak",
      seconds: 7,
      label: t("wrappedStreak"),
      render: () => (
        <div className="w-center">
          <p className="w-kicker w-rise" style={at(0)}>
            {t("wrappedStreakKicker")}
          </p>
          <div className="w-number w-pop shine" style={at(1)}>
            <Count to={w.streak.days} format={f.number} duration={1200} />
          </div>
          <p className="w-lead w-rise" style={at(2)}>
            {t("wrappedDaysInARow", { from: f.mediumDate(w.streak.from), to: f.mediumDate(w.streak.to) })}
          </p>
          <div className="w-facts">
            <span className="w-rise" style={at(4)}>
              {t("wrappedBestDay", { date: f.longDate(w.bestDay.day), time: f.duration(w.bestDay.ms / 1000) })}
            </span>
          </div>
        </div>
      ),
    });

    out.push({
      key: "outro",
      seconds: 0,
      label: t("wrappedThatsAWrap"),
      render: () => (
        <div className="w-center w-outro">
          <h2 className="w-title w-rise" style={at(0)}>
            {t("wrappedThatsAWrap")}
          </h2>
          <Summary w={w} inStory />
          {!guest && w.topTracks.length > 0 && (
            <button
              className="wrapped-pill solid w-rise"
              style={at(7)}
              onClick={() => {
                // The playlist dialog opens on the page, under the story.
                close();
                savePlaylist(
                  {
                    type: "top",
                    interval: { start: `${w.year}-01-01T00:00:00.000Z`, end: `${w.year + 1}-01-01T00:00:00.000Z` },
                    nb: 50,
                  },
                  t("wrappedPlaylistName", { year: w.year }),
                );
              }}
            >
              {t("wrappedSavePlaylist")}
            </button>
          )}
        </div>
      ),
    });
    return out;
  }, [w, t, f, guest, savePlaylist, me.username, close]);
}

const CONFETTI_COLORS = ["#ff5fa2", "#ffd23f", "#3bceac", "#7b5cff", "#ff8c42", "#4cc9f0"];

/** Paper falling at the end. Positions are random once per mount. */
function Confetti() {
  const pieces = useMemo(
    () =>
      Array.from({ length: 48 }, (_, i) => ({
        "--x": `${Math.random() * 100}vw`,
        "--d": `${Math.random() * 1.2}s`,
        "--t": `${2.6 + Math.random() * 2}s`,
        "--r": `${Math.random() * 720 - 360}deg`,
        "--c": CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        "--s": `${6 + Math.random() * 8}px`,
      })),
    [],
  );
  return (
    <div className="wrapped-confetti" aria-hidden="true">
      {pieces.map((s, i) => (
        <span key={i} style={s as CSSProperties} />
      ))}
    </div>
  );
}


