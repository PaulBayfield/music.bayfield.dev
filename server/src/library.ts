// What the app shows of your Spotify library: every song you played of an artist (by album),
// your liked songs and your playlists, each song with what you listened to of it.
//
// Spotify gives the same song several ids (the album's and the single's, a regional version…), and
// "recently played" doesn't always use the one in your library. So a song counts as liked, and its
// plays count, when another id has the same name and main artist.

import { sql } from "./db.ts";
import type { User } from "./users.ts";

/** A song, small: what the lists show. */
const SONG = (t = "t", a = "a") => sql`jsonb_build_object(
  'id', ${sql(t)}.id, 'name', ${sql(t)}.name, 'duration_ms', ${sql(t)}.duration_ms,
  'disc_number', ${sql(t)}.disc_number, 'track_number', ${sql(t)}.track_number, 'explicit', ${sql(t)}.explicit,
  'artists', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', ar.id, 'name', ar.name) ORDER BY x.ord), '[]')
              FROM unnest(${sql(t)}.artists) WITH ORDINALITY x(id, ord) JOIN artists ar ON ar.id = x.id),
  'album', jsonb_build_object('id', ${sql(a)}.id, 'name', ${sql(a)}.name, 'images', ${sql(a)}.images,
                              'release_date', ${sql(a)}.release_date, 'album_type', ${sql(a)}.album_type))`;

/** The same song: the same main artist and name (case aside). */
const SAME = (other: string, t = "t") =>
  sql`${sql(other)}.artists[1] = ${sql(t)}.artists[1] AND lower(${sql(other)}.name) = lower(${sql(t)}.name)`;

/** Liked, under this id or another one of the same song. */
const LIKED = (u: User, t = "t") => sql`EXISTS (
  SELECT 1 FROM tracks lt JOIN liked_tracks l ON l.user_id = ${u.id} AND l.track_id = lt.id WHERE ${SAME("lt", t)})`;

/** Plays, time and last play of a song, whichever id it was played under. */
const PLAYED = (u: User, t = "t") => sql`LEFT JOIN LATERAL (
  SELECT count(*)::int AS count, coalesce(sum(p.duration_ms), 0)::float8 AS ms, max(p.played_at) AS last
  FROM tracks st JOIN plays p ON p.user_id = ${u.id} AND p.track_id = st.id
  WHERE ${SAME("st", t)}) s ON true`;

interface SongRow {
  song: Record<string, unknown>;
  count: number;
  ms: number;
  last: Date | null;
  liked: boolean;
}

const out = (r: SongRow, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ ...r.song, count: r.count, ms: r.ms, last: r.last, liked: r.liked, ...extra });

// --- An artist's songs ---

/**
 * Every song whose main artist this is that you played or liked, grouped by album: the albums
 * most played first, each one's songs in the album's order. Liked songs you never played come with
 * no plays (one per song: not when you played it under another id, nor twice for two liked ids).
 */
export async function artistSongs(u: User, artistId: string) {
  const [played, likedOnly] = await Promise.all([
    sql<(SongRow & { albumId: string; first: Date | null })[]>`
      SELECT ${SONG()} AS song, g.count, g.ms, g.first, g.last, ${LIKED(u)} AS liked, t.album AS album_id
      FROM (SELECT p.track_id, count(*)::int AS count, sum(p.duration_ms)::float8 AS ms, min(p.played_at) AS first, max(p.played_at) AS last
            FROM plays p WHERE p.user_id = ${u.id} AND p.primary_artist_id = ${artistId} GROUP BY p.track_id) g
      JOIN tracks t ON t.id = g.track_id LEFT JOIN albums a ON a.id = t.album`,
    sql<(SongRow & { albumId: string; first: Date | null })[]>`
      WITH heard AS (
        SELECT DISTINCT lower(pt.name) AS name
        FROM (SELECT DISTINCT p.track_id FROM plays p WHERE p.user_id = ${u.id} AND p.primary_artist_id = ${artistId}) x
        JOIN tracks pt ON pt.id = x.track_id)
      SELECT DISTINCT ON (lower(t.name)) ${SONG()} AS song, 0 AS count, 0::float8 AS ms, NULL::timestamptz AS first,
        NULL::timestamptz AS last, true AS liked, t.album AS album_id
      FROM liked_tracks l JOIN tracks t ON t.id = l.track_id LEFT JOIN albums a ON a.id = t.album
      WHERE l.user_id = ${u.id} AND t.artists[1] = ${artistId} AND lower(t.name) NOT IN (SELECT name FROM heard)
      ORDER BY lower(t.name), l.added_at DESC`,
  ]);
  const rows = [...played, ...likedOnly];

  const albums = new Map<string, { album: unknown; count: number; ms: number; last: Date | null; liked: number; songs: ReturnType<typeof out>[] }>();
  for (const r of rows) {
    let group = albums.get(r.albumId);
    if (!group) {
      group = { album: (r.song as { album: unknown }).album, count: 0, ms: 0, last: null, liked: 0, songs: [] };
      albums.set(r.albumId, group);
    }
    group.count += r.count;
    group.ms += r.ms;
    if (r.liked) group.liked++;
    if (r.last && (!group.last || r.last > group.last)) group.last = r.last;
    group.songs.push(out(r, { first: r.first }));
  }
  const order = (s: Record<string, unknown>) => Number(s.disc_number ?? 1) * 1000 + Number(s.track_number ?? 0);
  for (const g of albums.values()) g.songs.sort((a, b) => order(a) - order(b));
  return [...albums.values()].sort((a, b) => b.count - a.count || b.liked - a.liked);
}

// --- Liked songs ---

export async function likedSongs(u: User) {
  const rows = await sql<(SongRow & { addedAt: Date })[]>`
    SELECT ${SONG()} AS song, s.count, s.ms, s.last, true AS liked, l.added_at
    FROM liked_tracks l JOIN tracks t ON t.id = l.track_id LEFT JOIN albums a ON a.id = t.album
    ${PLAYED(u)}
    WHERE l.user_id = ${u.id}
    ORDER BY l.added_at DESC, t.id`;
  return rows.map((r) => out(r, { added_at: r.addedAt }));
}

// --- Playlists ---

/** Plays started from a playlist (Spotify's context), since the app started keeping it. */
const FROM_PLAYLIST = (u: User, pl = "pl") => sql`LEFT JOIN LATERAL (
  SELECT count(*)::int AS plays, coalesce(sum(p.duration_ms), 0)::float8 AS ms, max(p.played_at) AS last
  FROM plays p WHERE p.user_id = ${u.id} AND p.context_uri = 'spotify:playlist:' || ${sql(pl)}.id) ctx ON true`;

/**
 * Yours; whether we have its songs (the first sync of a long playlist shows them as they come);
 * whether a sync of its songs is under way.
 */
const PLAYLIST_STATE = (u: User, pl = "pl") => sql`
  ${sql(pl)}.owner_id = ${u.spotifyId} AS mine,
  (${sql(pl)}.tracks_snapshot_id IS NOT NULL
    OR EXISTS (SELECT 1 FROM playlist_tracks x WHERE x.user_id = ${u.id} AND x.playlist_id = ${sql(pl)}.id)) AS has_songs,
  (${sql(pl)}.owner_id = ${u.spotifyId} AND ${sql(pl)}.tracks_snapshot_id IS DISTINCT FROM ${sql(pl)}.snapshot_id) AS syncing`;

export async function playlistsOf(u: User) {
  return sql`
    SELECT pl.pinned, pl.id, pl.name, pl.description, pl.owner_id, pl.owner_name, pl.images, pl.external_urls, pl.collaborative,
      pl.public, pl.total, ${PLAYLIST_STATE(u)},
      ctx.plays AS context_plays, ctx.ms AS context_ms, ctx.last AS context_last
    FROM playlists pl ${FROM_PLAYLIST(u)}
    WHERE pl.user_id = ${u.id}
    ORDER BY pl.pinned DESC, pl.custom_position ASC NULLS FIRST, pl.position`;
}

/** Pins a playlist (to the top of the page) or unpins it; either way it goes first in its section. */
export async function pinPlaylist(u: User, id: string, pinned: boolean) {
  const [r] = await sql`
    UPDATE playlists SET pinned = ${pinned},
      custom_position = (SELECT coalesce(min(custom_position), 1) - 1 FROM playlists WHERE user_id = ${u.id})
    WHERE user_id = ${u.id} AND id = ${id} RETURNING id`;
  return !!r;
}

/** The order the user dragged a section of the page into. Other playlists keep their place. */
export async function orderPlaylists(u: User, ids: string[]) {
  await sql`
    UPDATE playlists pl SET custom_position = x.ord
    FROM unnest(${ids}::text[]) WITH ORDINALITY x(id, ord)
    WHERE pl.user_id = ${u.id} AND pl.id = x.id`;
}

export async function playlistDetail(u: User, id: string) {
  const [playlist] = await sql`
    SELECT pl.pinned, pl.id, pl.name, pl.description, pl.owner_id, pl.owner_name, pl.images, pl.external_urls, pl.collaborative,
      pl.public, pl.total, ${PLAYLIST_STATE(u)},
      ctx.plays AS context_plays, ctx.ms AS context_ms, ctx.last AS context_last
    FROM playlists pl ${FROM_PLAYLIST(u)}
    WHERE pl.user_id = ${u.id} AND pl.id = ${id}`;
  if (!playlist) return null;
  const songs = playlist.hasSongs
    ? await sql<(SongRow & { position: number; addedAt: Date | null; fromHere: number })[]>`
        SELECT ${SONG()} AS song, s.count, s.ms, s.last, ${LIKED(u)} AS liked, pt.position, pt.added_at,
          (SELECT count(*)::int FROM plays p WHERE p.user_id = ${u.id} AND p.track_id = t.id
             AND p.context_uri = 'spotify:playlist:' || ${id}) AS from_here
        FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id LEFT JOIN albums a ON a.id = t.album
        ${PLAYED(u)}
        WHERE pt.user_id = ${u.id} AND pt.playlist_id = ${id}
        ORDER BY pt.position`
    : [];
  return { playlist, songs: songs.map((r) => out(r, { position: r.position, added_at: r.addedAt, from_here: r.fromHere })) };
}
