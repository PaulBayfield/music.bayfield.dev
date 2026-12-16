// Talking to the Music server: @paulbayfield/ui's api (same origin; Vite proxies /api in development).
// Opened through a public link (?token=…), every request carries the token: read-only, as on YourSpotify.

import { setApiParams } from "@paulbayfield/ui";

export { api, ApiError } from "@paulbayfield/ui";

/** The public link's token, if the app was opened through one. */
export const publicToken: string | null = new URLSearchParams(location.search).get("token");

export function withToken(path: string): string {
  if (!publicToken) return path;
  return `${path}${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(publicToken)}`;
}

// Every request carries it (read-only access to that account's stats).
if (publicToken) setApiParams({ token: publicToken });

export function query(params: Record<string, string | number | undefined | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : "";
}

// --- Types (YourSpotify's shapes, as the server returns them) ---

export interface Image {
  url: string;
  height: number | null;
  width: number | null;
}

export interface Artist {
  id: string;
  name: string;
  genres: string[];
  images: Image[];
  external_urls: Record<string, string>;
  uri: string;
}

export interface Album {
  id: string;
  name: string;
  album_type: string;
  artists: string[];
  images: Image[];
  release_date: string;
  uri: string;
  external_urls: Record<string, string>;
}

export interface Track {
  id: string;
  name: string;
  album: string;
  artists: string[];
  duration_ms: number;
  explicit: boolean;
  uri: string;
  external_urls: Record<string, string>;
}

export type TrackWithAlbum = Omit<Track, "album"> & { album: Album };

/** A play (YourSpotify's "info"). */
export interface Info {
  _id: string;
  id: string;
  albumId: string;
  primaryArtistId: string;
  artistIds: string[];
  durationMs: number;
  played_at: string;
}

export type HistoryItem = Info & { track: Track & { full_album: Album | null; full_artists: Artist[] } };

export interface Me {
  id: string;
  username: string;
  /** The same as username, for the shared shell. */
  name: string;
  admin: boolean;
  spotifyId: string;
  settings: {
    historyLine: boolean;
    preferredStatsPeriod: string;
    nbElements: number;
    metricUsed: "number" | "duration";
    darkMode: string;
    timezone?: string;
    dateFormat: string;
    blacklistedArtists: string[];
  };
  publicToken: string | null;
  firstListenedAt: string | null;
  /** The last time recently played tracks were fetched (epoch ms). */
  lastTimestamp: number;
  email: string | null;
  timezone: string;
  weekStart: 0 | 1;
  spotifyLinked: boolean;
  pollError: string | null;
  /** What Spotify lets the app read: false means sign in again, null not known yet. */
  access: { library: boolean | null; playlists: boolean | null; like: boolean | null };
  likedSyncedAt: string | null;
  playlistsSyncedAt: string | null;
  createdAt: string;
  guest: boolean;
}

export interface ServerInfo {
  spotify: boolean;
  version: string;
  defaultTimezone: string;
  pollIntervalSeconds: number;
}

export interface AuthConfig {
  spotify: boolean;
  dev: boolean;
}

export interface UpdateStatus {
  current: string;
  latest: { version: string; url: string; publishedAt: string | null } | null;
  available: boolean;
  releasesUrl: string;
  checkedAt: string | null;
  disabled?: boolean;
  error?: string;
}

export interface Summary {
  from: string;
  to: string;
  ms: number;
  plays: number;
  tracks: number;
  artists: number;
  albums: number;
  top: { ms: number; plays: number; artist: Artist }[];
  days: { date: string; ms: number; plays: number; artists: Record<string, number> }[];
}

export interface TopItem {
  _id: string;
  duration_ms: number;
  count: number;
  differents: number;
  total_duration_ms: number;
  total_count: number;
  track: Track;
  album: Album;
  artist: Artist;
}

export interface Rank {
  index: number;
  isMax: boolean;
  isMin: boolean;
  results: { id: string; count: number }[];
}

export interface Account {
  id: string;
  username: string;
  admin: boolean;
  firstListenedAt: string | null;
}

export interface GlobalPreferences {
  allowRegistrations: boolean;
  allowAffinity: boolean;
}

export interface Session {
  /** Whether this session may sign that one out (a new one can't sign out older ones). */
  revocable: boolean;
  id: string;
  method: string;
  userAgent: string;
  ip: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

export interface ImportState {
  _id: string;
  type: "privacy" | "full-privacy";
  current: number;
  total: number;
  status: "progress" | "success" | "failure" | "failure-removed";
  createdAt: string;
  updatedAt: string;
}

export interface AdminUser {
  id: string;
  username: string;
  email: string | null;
  isAdmin: boolean;
  spotifyId: string;
  collecting: boolean;
  pollError: string | null;
  createdAt: string;
  lastSeenAt: string | null;
  plays: number;
  lastPlayAt: string | null;
}

export interface Playlist {
  id: string;
  name: string;
  images?: Image[];
}

/** A song in your library's lists (an artist's songs, liked songs, a playlist), with what you played of it. */
export interface Song {
  id: string;
  name: string;
  duration_ms: number;
  disc_number: number;
  track_number: number;
  explicit: boolean;
  artists: { id: string; name: string }[];
  album: { id: string | null; name: string | null; images: Image[] | null; release_date: string | null; album_type: string | null };
  count: number;
  ms: number;
  last: string | null;
  liked: boolean;
  /** An artist's songs: the first play. */
  first?: string;
  /** Liked songs and playlists: when it was added. */
  added_at?: string | null;
  /** A playlist: its place, and the plays started from this playlist. */
  position?: number;
  from_here?: number;
}

/** An artist's songs on one album. */
export interface AlbumSongs {
  album: Song["album"];
  count: number;
  /** Songs of it you liked (played or not). */
  liked: number;
  ms: number;
  last: string | null;
  songs: Song[];
}

/** A playlist in your Spotify library. */
export interface LibraryPlaylist {
  id: string;
  /** Pinned to the top of the playlists page (in this app: Spotify's API can't pin). */
  pinned: boolean;
  name: string;
  description: string;
  ownerId: string;
  ownerName: string;
  images: Image[];
  externalUrls: Record<string, string>;
  collaborative: boolean;
  public: boolean | null;
  total: number;
  /** You made it. */
  mine: boolean;
  /** Spotify gave its songs (your own and collaborative playlists only), or some of them so far. */
  hasSongs: boolean;
  /** Its songs are being read from Spotify (a long playlist's first sync takes a while). */
  syncing: boolean;
  /** Plays started from it, since the app started keeping where plays come from. */
  contextPlays: number;
  contextMs: number;
  contextLast: string | null;
}

/** A year in music (/app/wrapped/:year). Times in ms, local days as "YYYY-MM-DD". */
export interface Wrapped {
  year: number;
  totals: { plays: number; ms: number; tracks: number; artists: number; albums: number; days: number; previousMs: number };
  topArtists: { artist: { id: string; name: string; images: Image[]; genres: string[] }; plays: number; ms: number; tracks: number; first: string }[];
  topTracks: { id: string; name: string; images: Image[] | null; album: string | null; artists: string[]; plays: number; ms: number; bestDay: string; bestDayPlays: number }[];
  topAlbums: { id: string; name: string; images: Image[]; releaseDate: string; artists: string[]; plays: number; ms: number }[];
  genres: { genre: string; ms: number }[];
  byMonth: number[];
  byHour: number[];
  /** Monday first. */
  byWeekday: number[];
  bestDay: { day: string; ms: number };
  streak: { days: number; from: string; to: string };
  discoveries: { count: number; top: { artist: { id: string; name: string; images: Image[]; genres: string[] }; ms: number; first: string }[] };
}

/** Rows of /spotify/top/sessions. */
export interface ListeningSession {
  sessionLength: number;
  distanceToLast: { distance: { subtract: number; info: Info }[] };
  full_tracks: Record<string, Track>;
}

export type CollaborativeRow = Record<string, number> & { _id: string; average_percents: number; minima: number; track?: Track; album?: Album; artist: Artist };

/** The smallest image at least `min` pixels wide (Spotify lists them largest first). */
export function imageOf(images: Image[] | undefined, min = 64): string | null {
  if (!images?.length) return null;
  const sorted = [...images].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  return (sorted.find((i) => (i.width ?? 0) >= min) ?? sorted[sorted.length - 1]).url;
}
