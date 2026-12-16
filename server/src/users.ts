// The user record and the shapes the app sees.

import { DEFAULT_TIMEZONE, FEATURE_SCOPES } from "./config.ts";
import { sql } from "./db.ts";

export interface User {
  id: string;
  username: string;
  email: string | null;
  isAdmin: boolean;
  spotifyId: string;
  accessToken: string | null;
  refreshToken: string | null;
  expiresIn: string; // bigint
  lastTimestamp: string; // bigint
  pollError: string | null;
  timezone: string | null;
  weekStart: number;
  dateFormat: string;
  metricUsed: "number" | "duration";
  nbElements: number;
  preferredStatsPeriod: string;
  historyLine: boolean;
  darkMode: string;
  blacklistedArtists: string[];
  publicToken: string | null;
  firstListenedAt: Date | null;
  language: "en" | "fr";
  createdAt: Date;
  lastSeenAt: Date | null;
  grantedScopes: string | null;
  likedSyncedAt: Date | null;
  playlistsSyncedAt: Date | null;
}

export async function getUser(id: string): Promise<User | undefined> {
  const [u] = await sql<User[]>`SELECT * FROM users WHERE id = ${id}`;
  return u;
}

/**
 * Whether the user granted what a feature needs: null when we don't know yet (connected before the
 * app kept track; Spotify tells us with the next token, within the hour).
 */
export function hasScopes(u: Pick<User, "grantedScopes" | "refreshToken">, feature: keyof typeof FEATURE_SCOPES): boolean | null {
  if (!u.refreshToken) return false;
  if (u.grantedScopes === null) return null;
  const granted = new Set(u.grantedScopes.split(/\s+/));
  return FEATURE_SCOPES[feature].every((s) => granted.has(s));
}

/** The user's time zone, or the server's default (TIMEZONE) when they haven't picked one. */
export const tzOf = (u: Pick<User, "timezone">) => u.timezone || DEFAULT_TIMEZONE;

/**
 * GET /me's `user`: YourSpotify's shape (so its clients keep working), plus what this app adds.
 * Never the Spotify tokens. A guest (public link) doesn't see the email.
 */
export function meView(u: User, guest = false) {
  return {
    _id: u.id,
    id: u.id,
    username: u.username,
    admin: u.isAdmin,
    spotifyId: u.spotifyId,
    expiresIn: Number(u.expiresIn),
    lastTimestamp: Number(u.lastTimestamp),
    settings: {
      historyLine: u.historyLine,
      preferredStatsPeriod: u.preferredStatsPeriod,
      nbElements: u.nbElements,
      metricUsed: u.metricUsed,
      darkMode: u.darkMode,
      timezone: u.timezone ?? undefined,
      dateFormat: u.dateFormat,
      blacklistedArtists: u.blacklistedArtists,
    },
    lastImport: null,
    publicToken: u.publicToken,
    firstListenedAt: u.firstListenedAt,
    // Added by this app.
    /** The display name, for the shared shell (@paulbayfield/ui). */
    name: u.username,
    email: guest ? null : u.email,
    /** The time zone in effect. */
    timezone: tzOf(u),
    weekStart: u.weekStart,
    /** Spotify still lets us read the history (false once access is revoked: sign in again). */
    spotifyLinked: !!u.refreshToken,
    pollError: guest ? null : u.pollError,
    /** What Spotify lets the app read: true, false (sign in again), or null (not known yet). */
    access: { library: hasScopes(u, "library"), playlists: hasScopes(u, "playlists"), like: hasScopes(u, "like") },
    likedSyncedAt: u.likedSyncedAt,
    playlistsSyncedAt: u.playlistsSyncedAt,
    createdAt: u.createdAt,
    guest,
  };
}

export type MeView = ReturnType<typeof meView>;
