// The now playing bar: what's playing on the user's Spotify, and its controls.
//
// The page asks every few seconds while it's open; answers are kept two seconds per user so
// several tabs don't multiply calls to Spotify. Controls need Spotify Premium (Spotify's rule):
// the account's plan is asked once an hour.

import { Hono } from "hono";
import { sql } from "./db.ts";
import { bad, body, rateLimit } from "./http.ts";
import { requireUser, type AppEnv } from "./auth.ts";
import { hasScopes, type User } from "./users.ts";
import { SpotifyError, spotifyFor, type PlaybackState } from "./spotify/client.ts";

export const playerRoutes = new Hono<AppEnv>();

const cache = new Map<string, { at: number; value: unknown }>();
const plans = new Map<string, { at: number; premium: boolean }>();

async function premium(u: User): Promise<boolean> {
  const known = plans.get(u.id);
  if (known && Date.now() - known.at < 60 * 60_000) return known.premium;
  const me = await spotifyFor(u.id).me().catch(() => null);
  const value = me ? me.product === "premium" : (known?.premium ?? false);
  plans.set(u.id, { at: Date.now(), premium: value });
  return value;
}

/** Liked, under this id or another one of the same song (as on the other pages). */
async function isLiked(u: User, trackId: string) {
  const [r] = await sql<{ liked: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM tracks t JOIN tracks lt ON lt.artists[1] = t.artists[1] AND lower(lt.name) = lower(t.name)
      JOIN liked_tracks l ON l.user_id = ${u.id} AND l.track_id = lt.id
      WHERE t.id = ${trackId}) AS liked`;
  return r?.liked ?? false;
}

/** The playlist, album or artist it plays from, named when we know it. */
async function contextOf(u: User, ctx: PlaybackState["context"]) {
  if (!ctx?.uri) return null;
  const [, type, id] = ctx.uri.split(":");
  if (!id || !["playlist", "album", "artist"].includes(type)) return null;
  const [row] =
    type === "playlist"
      ? await sql<{ name: string }[]>`SELECT name FROM playlists WHERE user_id = ${u.id} AND id = ${id}`
      : type === "album"
        ? await sql<{ name: string }[]>`SELECT name FROM albums WHERE id = ${id}`
        : await sql<{ name: string }[]>`SELECT name FROM artists WHERE id = ${id}`;
  return { type, id, name: row?.name ?? null, known: type !== "playlist" || !!row };
}

async function state(u: User) {
  const hit = cache.get(u.id);
  if (hit && Date.now() - hit.at < 2000) return hit.value;
  const [p, canControl] = await Promise.all([spotifyFor(u.id).playback(), premium(u)]);
  let value: unknown = { playing: null, canControl, canLike: hasScopes(u, "like") === true };
  const item = p?.item;
  if (p && item) {
    const isTrack = (item.type ?? "track") === "track" && "album" in item;
    const track = isTrack ? (item as Extract<NonNullable<PlaybackState["item"]>, { album: unknown }>) : null;
    const episode = !isTrack ? (item as Extract<NonNullable<PlaybackState["item"]>, { type: "episode" }>) : null;
    // Pages exist here for songs the app has stored (everything you've played or liked).
    const [known] = track ? await sql<{ id: string }[]>`SELECT id FROM tracks WHERE id = ${track.id}` : [];
    value = {
      canControl,
      canLike: hasScopes(u, "like") === true,
      playing: {
        isPlaying: p.is_playing,
        progressMs: p.progress_ms ?? 0,
        // When Spotify measured progressMs, so the page can move the bar on its own.
        at: Date.now(),
        durationMs: item.duration_ms ?? 0,
        shuffle: !!p.shuffle_state,
        repeat: p.repeat_state ?? "off",
        device: p.device ? { id: p.device.id, name: p.device.name, type: p.device.type, volume: p.device.volume_percent, supportsVolume: p.device.supports_volume !== false } : null,
        context: await contextOf(u, p.context),
        item: track
          ? {
              kind: "track",
              id: track.id,
              name: track.name,
              known: !!known,
              artists: (track.artists ?? []).map((a) => ({ id: a.id, name: a.name })),
              album: { id: track.album?.id ?? null, name: track.album?.name ?? null, images: track.album?.images ?? [] },
              liked: await isLiked(u, track.id),
            }
          : {
              kind: "episode",
              id: episode!.id,
              name: episode!.name,
              known: false,
              artists: episode!.show ? [{ id: null, name: episode!.show.name }] : [],
              album: { id: null, name: episode!.show?.name ?? null, images: episode!.images ?? episode!.show?.images ?? [] },
              liked: false,
            },
      },
    };
  }
  cache.set(u.id, { at: Date.now(), value });
  return value;
}

/** Spotify's refusals, in words the bar can show. */
function failure(e: unknown): never {
  if (e instanceof SpotifyError) {
    if (e.status === 403) throw bad("Spotify only lets Premium accounts control playback.");
    if (e.status === 404) throw bad("No active device: start Spotify on one of your devices.");
    if (e.status === 401) throw bad("Sign in with Spotify again.");
    throw bad(`Spotify answered ${e.status}`);
  }
  throw e;
}

playerRoutes.get("/", requireUser, async (c) => {
  try {
    return c.json(await state(c.get("user")));
  } catch (e) {
    // Revoked access, Spotify down: the bar just hides.
    if (e instanceof SpotifyError || (e as { status?: number }).status === 409) return c.json({ playing: null, canControl: false, canLike: false, error: true });
    throw e;
  }
});

playerRoutes.get("/devices", requireUser, async (c) => {
  try {
    return c.json(await spotifyFor(c.get("user").id).devices());
  } catch (e) {
    failure(e);
  }
});

/** Likes or unlikes the song: on Spotify, and in the copy here so every page agrees at once. */
playerRoutes.post("/like", requireUser, async (c) => {
  const u = c.get("user");
  if (hasScopes(u, "like") !== true) throw bad("Sign in with Spotify again to like songs from here.");
  const b = await body(c);
  if (typeof b.trackId !== "string" || !b.trackId) throw bad("Which song?");
  const trackId = b.trackId;
  const liked = b.liked === true;
  // Unliking: every id of this song you liked, not just the one playing.
  const ids = liked
    ? [trackId]
    : (
        await sql<{ id: string }[]>`
          SELECT lt.id FROM tracks t JOIN tracks lt ON lt.artists[1] = t.artists[1] AND lower(lt.name) = lower(t.name)
          JOIN liked_tracks l ON l.user_id = ${u.id} AND l.track_id = lt.id WHERE t.id = ${trackId}`
      ).map((r) => r.id);
  if (!ids.includes(trackId)) ids.push(trackId);
  try {
    await spotifyFor(u.id).setLiked(ids, liked);
  } catch (e) {
    failure(e);
  }
  if (liked) {
    const [known] = await sql`SELECT 1 FROM tracks WHERE id = ${trackId}`;
    // A song we've never stored comes in with the next sync of liked songs.
    if (known) await sql`INSERT INTO liked_tracks (user_id, track_id, added_at) VALUES (${u.id}, ${trackId}, now()) ON CONFLICT DO NOTHING`;
  } else {
    await sql`DELETE FROM liked_tracks WHERE user_id = ${u.id} AND track_id = ANY(${ids})`;
  }
  cache.delete(u.id);
  return c.body(null, 204);
});

const ACTIONS = ["play", "pause", "next", "previous", "seek", "volume", "shuffle", "repeat", "transfer"] as const;

playerRoutes.post("/:action", requireUser, async (c) => {
  const action = c.req.param("action") as (typeof ACTIONS)[number];
  if (!ACTIONS.includes(action)) throw bad("Unknown action");
  rateLimit(c, "player", 60, 60_000);
  const u = c.get("user");
  const b = await body(c);
  const client = spotifyFor(u.id);
  const num = (v: unknown, min: number, max: number) => {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n) || n < min || n > max) throw bad("Invalid value");
    return n;
  };
  try {
    if (action === "play") await client.control("PUT", "/play");
    else if (action === "pause") await client.control("PUT", "/pause");
    else if (action === "next") await client.control("POST", "/next");
    else if (action === "previous") await client.control("POST", "/previous");
    else if (action === "seek") await client.control("PUT", "/seek", { position_ms: num(b.positionMs, 0, 24 * 3600_000) });
    else if (action === "volume") await client.control("PUT", "/volume", { volume_percent: num(b.percent, 0, 100) });
    else if (action === "shuffle") await client.control("PUT", "/shuffle", { state: b.on === true });
    else if (action === "repeat") {
      if (!["off", "track", "context"].includes(b.mode as string)) throw bad("Invalid repeat mode");
      await client.control("PUT", "/repeat", { state: b.mode as string });
    } else if (action === "transfer") {
      if (typeof b.deviceId !== "string" || !b.deviceId) throw bad("Pick a device");
      await client.control("PUT", "", {}, { device_ids: [b.deviceId], play: true });
    }
  } catch (e) {
    failure(e);
  }
  cache.delete(u.id);
  return c.body(null, 204);
});
