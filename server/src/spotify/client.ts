// Talking to Spotify's Web API.
//
// Spotify rate-limits per app, not per user, so every request goes through one queue: one at a
// time, users' clicks (high priority) before the background polling and imports. A 429 waits for
// Retry-After and tries again.
//
// The endpoints are the ones YourSpotify uses today: since Spotify's 2026 changes for apps in
// development mode, tracks, albums and artists are fetched one by one (the batch endpoints are gone),
// playlists are created with POST /me/playlists, and their songs live under /playlists/{id}/items.

import { spotify } from "../config.ts";
import { sql } from "../db.ts";
import { HttpError } from "../http.ts";
import type { User } from "../users.ts";

const API = "https://api.spotify.com/v1";
const ACCOUNTS = "https://accounts.spotify.com/api/token";

export class SpotifyError extends Error {
  status: number;
  body: string;
  constructor(status: number, body: string) {
    super(`Spotify answered ${status}: ${body.slice(0, 300)}`);
    this.status = status;
    this.body = body;
  }
}

// --- The queue ---

type Priority = "high" | "normal";
interface Job {
  run: () => Promise<Response>;
  resolve: (r: Response) => void;
  reject: (e: unknown) => void;
  attempts: number;
}
const queues: Record<Priority, Job[]> = { high: [], normal: [] };
let busy = false;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function retryAfterMs(res: Response) {
  const v = res.headers.get("retry-after");
  const n = Number(v);
  if (v && Number.isFinite(n)) return Math.min(Math.max(0, n * 1000), 10 * 60_000);
  const at = v ? Date.parse(v) : NaN;
  return Number.isNaN(at) ? 1000 : Math.min(Math.max(0, at - Date.now()), 10 * 60_000);
}

async function pump() {
  if (busy) return;
  busy = true;
  try {
    for (;;) {
      const job = queues.high.shift() ?? queues.normal.shift();
      if (!job) break;
      try {
        const res = await job.run();
        if (res.status === 429 && job.attempts < 5) {
          job.attempts++;
          queues.high.unshift(job);
          await sleep(retryAfterMs(res));
          continue;
        }
        job.resolve(res);
      } catch (e) {
        job.reject(e);
      }
    }
  } finally {
    busy = false;
  }
}

function enqueue(run: () => Promise<Response>, priority: Priority): Promise<Response> {
  return new Promise((resolve, reject) => {
    queues[priority].push({ run, resolve, reject, attempts: 0 });
    void pump();
  });
}

/**
 * Node's fetch throws a bare "fetch failed" when the connection breaks, typically a kept-alive
 * socket the other side closed while we were idle between polls. Requests that are safe to repeat
 * get a second try on a fresh connection; the error message carries the underlying cause.
 */
async function fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const retryable = method === "GET" || method === "PUT" || url === ACCOUNTS;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
    } catch (e) {
      if (!(e instanceof TypeError) || !retryable || attempt >= 2) {
        const cause = e instanceof Error && e.cause instanceof Error ? e.cause : undefined;
        if (cause) {
          const code = (cause as { code?: string }).code;
          throw new Error(`${e instanceof Error ? e.message : e} (${code ? `${code}: ` : ""}${cause.message})`, { cause });
        }
        throw e;
      }
      await sleep(1000);
    }
  }
}

async function call<T>(url: string, init: RequestInit, priority: Priority): Promise<T> {
  const res = await enqueue(() => fetchWithRetry(url, init), priority);
  const text = await res.text();
  if (!res.ok) throw new SpotifyError(res.status, text);
  return (text ? JSON.parse(text) : undefined) as T;
}

// --- OAuth ---

function app() {
  if (!spotify) throw new HttpError(503, "Spotify isn't configured on this server (SPOTIFY_PUBLIC, SPOTIFY_SECRET)");
  return spotify;
}

const basic = () => `Basic ${Buffer.from(`${app().clientId}:${app().clientSecret}`).toString("base64")}`;

export interface Tokens {
  accessToken: string;
  refreshToken?: string;
  /** Epoch ms. */
  expiresIn: number;
  /** The scopes the user granted, space-separated (Spotify sends them with every token). */
  scope?: string;
}

export function authorizeUrl(state: string): string {
  const url = new URL("https://accounts.spotify.com/authorize");
  url.search = new URLSearchParams({
    client_id: app().clientId,
    response_type: "code",
    redirect_uri: app().redirectUri,
    state,
    scope: app().scopes,
  }).toString();
  return url.toString();
}

export async function exchangeCode(code: string): Promise<Tokens> {
  const data = await call<{ access_token: string; refresh_token: string; expires_in: number; scope?: string }>(
    ACCOUNTS,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: basic() },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: app().redirectUri }),
    },
    "high",
  );
  return { accessToken: data.access_token, refreshToken: data.refresh_token, expiresIn: Date.now() + data.expires_in * 1000, scope: data.scope };
}

async function refresh(refreshToken: string): Promise<Tokens> {
  const data = await call<{ access_token: string; refresh_token?: string; expires_in: number; scope?: string }>(
    ACCOUNTS,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: basic() },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken }),
    },
    "high",
  );
  // Spotify sometimes rotates the refresh token.
  return { accessToken: data.access_token, refreshToken: data.refresh_token, expiresIn: Date.now() + data.expires_in * 1000, scope: data.scope };
}

/** Calls Spotify with a fresh access token (used right after the code exchange, before a user exists). */
export function withToken(accessToken: string) {
  return <T>(path: string, init: RequestInit = {}, priority: Priority = "high") =>
    call<T>(`${API}${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${accessToken}` } }, priority);
}

// --- A user's client ---

const refreshing = new Map<string, Promise<string>>();

/** The user's access token, refreshed if it expires within two minutes. */
async function accessToken(userId: string): Promise<string> {
  const [u] = await sql<Pick<User, "accessToken" | "refreshToken" | "expiresIn">[]>`
    SELECT access_token, refresh_token, expires_in FROM users WHERE id = ${userId}`;
  if (!u?.refreshToken) throw new HttpError(409, "Connect your Spotify account first");
  if (u.accessToken && Date.now() < Number(u.expiresIn) - 120_000) return u.accessToken;
  let pending = refreshing.get(userId);
  if (!pending) {
    pending = (async () => {
      try {
        const t = await refresh(u.refreshToken!);
        await sql`
          UPDATE users SET access_token = ${t.accessToken}, expires_in = ${t.expiresIn},
            refresh_token = coalesce(${t.refreshToken ?? null}, refresh_token),
            granted_scopes = coalesce(${t.scope ?? null}, granted_scopes)
          WHERE id = ${userId}`;
        return t.accessToken;
      } catch (e) {
        // Access revoked at Spotify (or the app's credentials changed): the user has to reconnect.
        if (e instanceof SpotifyError && e.status === 400 && /invalid_grant/.test(e.body)) {
          await sql`
            UPDATE users SET access_token = NULL, refresh_token = NULL,
              poll_error = 'Spotify access was revoked. Connect your account again.'
            WHERE id = ${userId}`;
        }
        throw e;
      } finally {
        refreshing.delete(userId);
      }
    })();
    refreshing.set(userId, pending);
  }
  return pending;
}

export interface SpotifyImage {
  url: string;
  height: number | null;
  width: number | null;
}
export interface SpotifyArtist {
  id: string;
  name: string;
  genres?: string[];
  images?: SpotifyImage[];
  external_urls?: Record<string, string>;
  href?: string;
  uri?: string;
}
export interface SpotifyAlbum {
  id: string;
  name: string;
  album_type?: string;
  artists: SpotifyArtist[];
  images?: SpotifyImage[];
  release_date?: string;
  release_date_precision?: string;
  genres?: string[];
  copyrights?: unknown[];
  external_urls?: Record<string, string>;
  href?: string;
  uri?: string;
}
export interface SpotifyTrack {
  id: string;
  name: string;
  album: SpotifyAlbum;
  artists: SpotifyArtist[];
  disc_number?: number;
  duration_ms: number;
  explicit?: boolean;
  external_urls?: Record<string, string>;
  href?: string;
  is_local?: boolean;
  preview_url?: string | null;
  track_number?: number;
  uri?: string;
}
export interface RecentlyPlayed {
  items: { played_at: string; track: SpotifyTrack; context?: { type?: string; uri?: string } | null }[];
  next: string | null;
}
export interface SpotifyPlaylist {
  id: string;
  name: string;
  description?: string | null;
  owner: { id: string; display_name?: string | null };
  images?: SpotifyImage[] | null;
  snapshot_id?: string;
  collaborative?: boolean;
  public?: boolean | null;
  external_urls?: Record<string, string>;
  /** `items` since Spotify's February 2026 changes, `tracks` before. */
  items?: { total: number };
  tracks?: { total: number };
}
/** A row of GET /playlists/{id}/items (`item` since February 2026, `track` before): a track or an episode. */
export interface PlaylistItem {
  added_at: string | null;
  item?: (SpotifyTrack & { type?: string }) | null;
  track?: (SpotifyTrack & { type?: string }) | null;
}
export interface SavedTrack {
  added_at: string;
  track: SpotifyTrack;
}

/** GET /me/player: what's playing, where (nothing playing: no body). */
export interface PlaybackState {
  is_playing: boolean;
  progress_ms: number | null;
  timestamp?: number;
  shuffle_state?: boolean;
  repeat_state?: "off" | "track" | "context";
  currently_playing_type?: "track" | "episode" | "ad" | "unknown";
  device?: { id: string | null; name: string; type: string; volume_percent: number | null; supports_volume?: boolean; is_restricted?: boolean } | null;
  context?: { type: string; uri: string } | null;
  item?:
    | (SpotifyTrack & { type?: "track" })
    | { type: "episode"; id: string; name: string; duration_ms: number; images?: SpotifyImage[]; show?: { name: string; images?: SpotifyImage[] } }
    | null;
  actions?: { disallows?: Record<string, boolean> };
}
export interface Device {
  id: string | null;
  name: string;
  type: string;
  is_active: boolean;
  is_restricted: boolean;
  volume_percent: number | null;
  supports_volume?: boolean;
}

export function spotifyFor(userId: string) {
  const get = async <T>(path: string, priority: Priority = "normal", init: RequestInit = {}) => {
    const token = await accessToken(userId);
    const url = path.startsWith("http") ? path : `${API}${path}`;
    return call<T>(url, { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` } }, priority);
  };
  const send = <T>(method: string, path: string, body?: unknown) =>
    get<T>(path, "high", { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  /** Not found (deleted, or unavailable in the market) is null, not an error. */
  const maybe = async <T>(path: string, priority: Priority): Promise<T | null> => {
    try {
      return await get<T>(path, priority);
    } catch (e) {
      if (e instanceof SpotifyError && (e.status === 404 || e.status === 400)) return null;
      throw e;
    }
  };

  return {
    me: () => get<{ id: string; display_name: string | null; email?: string; images?: SpotifyImage[]; product?: string; country?: string }>("/me", "high"),
    /** Recently played since `after` (epoch ms), following `next` pages. */
    async recentlyPlayed(after: number) {
      const items: RecentlyPlayed["items"] = [];
      let url: string | null = `/me/player/recently-played?limit=50&after=${Math.max(0, Math.floor(after))}`;
      for (let page = 0; url && page < 20; page++) {
        const data: RecentlyPlayed = await get<RecentlyPlayed>(url);
        items.push(...data.items);
        url = data.next;
      }
      return items;
    },
    track: (id: string, priority: Priority = "normal") => maybe<SpotifyTrack>(`/tracks/${encodeURIComponent(id)}`, priority),
    /** The version of a track playable in the user's country (Spotify relinks old or regional ids). */
    playable: (id: string) =>
      maybe<SpotifyTrack & { is_playable?: boolean; linked_from?: { id: string; uri: string } }>(`/tracks/${encodeURIComponent(id)}?market=from_token`, "high"),
    album: (id: string, priority: Priority = "normal") => maybe<SpotifyAlbum>(`/albums/${encodeURIComponent(id)}`, priority),
    artist: (id: string, priority: Priority = "normal") => maybe<SpotifyArtist>(`/artists/${encodeURIComponent(id)}`, priority),
    /** The best match for a track name and artist name (the old "privacy" exports have no ids). */
    async search(track: string, artist: string): Promise<SpotifyTrack | null> {
      const q = `track:${track.slice(0, 100)} artist:${artist.slice(0, 100)}`;
      const data = await maybe<{ tracks: { items: SpotifyTrack[] } }>(`/search?type=track&limit=10&q=${encodeURIComponent(q)}`, "normal");
      return data?.tracks.items[0] ?? null;
    },
    /**
     * Plays on a named device: without one, Spotify can accept the request and play nothing.
     * Takes the active device, else the first one available. Without the playback-state scope
     * (accounts connected before it was added), plays without naming a device, as before.
     */
    async play(uri: string, albumUri?: string): Promise<{ scope: boolean; device: string | null; playing: string | null }> {
      type Device = { id: string | null; name: string; type: string; is_active: boolean; is_restricted: boolean };
      let device: Device | undefined;
      let scope = true;
      try {
        const { devices } = await get<{ devices: Device[] }>("/me/player/devices", "high");
        const usable = devices.filter((d) => d.id && !d.is_restricted);
        device = usable.find((d) => d.is_active) ?? usable[0];
      } catch (e) {
        if (!(e instanceof SpotifyError && (e.status === 401 || e.status === 403))) throw e;
        scope = false;
      }
      // An idle device can accept a play request and stay empty: wake it up first.
      if (device?.id && !device.is_active) {
        await send<void>("PUT", "/me/player", { device_ids: [device.id], play: false });
        await new Promise((r) => setTimeout(r, 500));
      }
      const query = device?.id ? `?device_id=${encodeURIComponent(device.id)}` : "";
      // The album, starting at the track: some players ignore a bare `uris` list.
      await send<void>("PUT", `/me/player/play${query}`, albumUri ? { context_uri: albumUri, offset: { uri } } : { uris: [uri] });
      // What Spotify says is playing a moment later, to tell "accepted" from "actually playing".
      let playing: string | null = null;
      if (scope) {
        await new Promise((r) => setTimeout(r, 1000));
        const now = await get<{ item?: { uri?: string } | null; is_playing?: boolean } | undefined>("/me/player", "high").catch(() => undefined);
        playing = now?.is_playing ? (now.item?.uri ?? null) : null;
      }
      console.log(`[play] ${uri} on ${device ? `${device.name} (${device.type})` : "no named device"}${scope ? "" : " (no playback-state scope)"}; now playing: ${playing ?? "nothing"}`);
      return { scope, device: device ? device.name : null, playing };
    },
    /** The playlists in the user's library: theirs and the ones they follow, in Spotify's order. */
    async playlists(priority: Priority = "high") {
      const items: SpotifyPlaylist[] = [];
      let url: string | null = "/me/playlists?limit=50";
      for (let page = 0; url && page < 40; page++) {
        const data: { items: SpotifyPlaylist[]; next: string | null } = await get(url, priority);
        items.push(...data.items.filter(Boolean));
        url = data.next;
      }
      return items;
    },
    /**
     * One page of a playlist's songs. Spotify only gives them for the user's own playlists (and the ones
     * they collaborate on): for the others, this is a 403 or nothing.
     */
    playlistItems: (playlistId: string, offset: number, priority: Priority = "normal") =>
      get<{ items?: PlaylistItem[]; next?: string | null; total?: number }>(
        `/playlists/${encodeURIComponent(playlistId)}/items?limit=50&offset=${offset}&additional_types=track`,
        priority,
      ),
    // --- The player (controls need Spotify Premium) ---
    /** What's playing; undefined when nothing is (Spotify answers 204). */
    playback: () => get<PlaybackState | undefined>("/me/player?additional_types=track,episode", "high"),
    devices: () => get<{ devices: Device[] }>("/me/player/devices", "high").then((d) => d.devices ?? []),
    /** One of the controls; `query` goes on the URL (position_ms, volume_percent, state, device_id). */
    control: (method: "PUT" | "POST", path: string, query: Record<string, string | number | boolean> = {}, body?: unknown) => {
      const q = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)])).toString();
      return send<void>(method, `/me/player${path}${q ? `?${q}` : ""}`, body);
    },
    /** Likes or unlikes songs (PUT or DELETE /me/library, 40 at most). */
    setLiked: (trackIds: string[], liked: boolean) =>
      send<void>(liked ? "PUT" : "DELETE", `/me/library?uris=${trackIds.slice(0, 40).map((id) => encodeURIComponent(`spotify:track:${id}`)).join(",")}`),
    /** One page of liked songs, most recently liked first. */
    savedTracks: (offset: number, priority: Priority = "normal") =>
      get<{ items: SavedTrack[]; next: string | null; total: number }>(`/me/tracks?limit=50&offset=${offset}`, priority),
    async addToPlaylist(playlistId: string, trackIds: string[]) {
      for (let i = 0; i < trackIds.length; i += 100) {
        await send("POST", `/playlists/${encodeURIComponent(playlistId)}/items`, { uris: trackIds.slice(i, i + 100).map((id) => `spotify:track:${id}`) });
      }
    },
    async createPlaylist(name: string, trackIds: string[]) {
      const created = await send<{ id: string; external_urls?: { spotify?: string } }>("POST", "/me/playlists", {
        name,
        public: true,
        collaborative: false,
        description: "",
      });
      for (let i = 0; i < trackIds.length; i += 100) {
        await send("POST", `/playlists/${encodeURIComponent(created.id)}/items`, { uris: trackIds.slice(i, i + 100).map((id) => `spotify:track:${id}`) });
      }
      return created;
    },
  };
}

export type SpotifyClient = ReturnType<typeof spotifyFor>;
