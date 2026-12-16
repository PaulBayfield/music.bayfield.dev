// A year in music: the numbers behind the retrospective (the /wrapped page). One local year, in the
// user's time zone, without hidden artists (like the other stats). Ranked by listening time.

import { sql } from "./db.ts";
import { tzOf, type User } from "./users.ts";

/** The years with plays, newest first. */
export async function wrappedYears(u: User): Promise<number[]> {
  const rows = await sql<{ year: number }[]>`
    SELECT DISTINCT extract(year FROM played_at AT TIME ZONE ${tzOf(u)})::int AS year
    FROM plays WHERE user_id = ${u.id} AND NOT blacklisted ORDER BY year DESC`;
  return rows.map((r) => r.year);
}

const artistJson = sql`jsonb_build_object('id', ar.id, 'name', ar.name, 'images', ar.images, 'genres', ar.genres)`;

export async function wrapped(u: User, year: number) {
  const tz = tzOf(u);
  const start = sql`(${`${year}-01-01`}::date::timestamp AT TIME ZONE ${tz})`;
  const end = sql`(${`${year + 1}-01-01`}::date::timestamp AT TIME ZONE ${tz})`;
  const prevStart = sql`(${`${year - 1}-01-01`}::date::timestamp AT TIME ZONE ${tz})`;
  const local = sql`(p.played_at AT TIME ZONE ${tz})`;
  const inYear = sql`p.user_id = ${u.id} AND NOT p.blacklisted AND p.played_at >= ${start} AND p.played_at < ${end}`;

  const [[totals], [previous], topArtists, topTracks, topAlbums, genres, months, hours, weekdays, days, [discoveries], newArtists] = await Promise.all([
    sql<{ plays: number; ms: number; tracks: number; artists: number; albums: number; days: number }[]>`
      SELECT count(*)::int AS plays, coalesce(sum(p.duration_ms), 0)::float8 AS ms, count(DISTINCT p.track_id)::int AS tracks,
        count(DISTINCT p.primary_artist_id)::int AS artists, count(DISTINCT p.album_id)::int AS albums,
        count(DISTINCT ${local}::date)::int AS days
      FROM plays p WHERE ${inYear}`,
    sql<{ ms: number }[]>`
      SELECT coalesce(sum(p.duration_ms), 0)::float8 AS ms FROM plays p
      WHERE p.user_id = ${u.id} AND NOT p.blacklisted AND p.played_at >= ${prevStart} AND p.played_at < ${start}`,
    sql`
      SELECT ${artistJson} AS artist, g.plays, g.ms, g.tracks, g.first
      FROM (SELECT p.primary_artist_id AS id, count(*)::int AS plays, sum(p.duration_ms)::float8 AS ms,
              count(DISTINCT p.track_id)::int AS tracks, min(p.played_at) AS first
            FROM plays p WHERE ${inYear} GROUP BY 1 ORDER BY ms DESC LIMIT 5) g
      JOIN artists ar ON ar.id = g.id ORDER BY g.ms DESC`,
    sql`
      SELECT t.id, t.name, a.images, a.name AS album, g.plays, g.ms, g.best_day, g.best_day_plays,
        (SELECT coalesce(jsonb_agg(ar.name ORDER BY x.ord), '[]') FROM unnest(t.artists) WITH ORDINALITY x(id, ord) JOIN artists ar ON ar.id = x.id) AS artists
      FROM (SELECT p.track_id AS id, count(*)::int AS plays, sum(p.duration_ms)::float8 AS ms,
              to_char(mode() WITHIN GROUP (ORDER BY ${local}::date), 'YYYY-MM-DD') AS best_day,
              max(day_plays) AS best_day_plays
            FROM (SELECT p.*, count(*) OVER (PARTITION BY p.track_id, ${local}::date) AS day_plays FROM plays p WHERE ${inYear}) p
            GROUP BY 1 ORDER BY ms DESC LIMIT 5) g
      JOIN tracks t ON t.id = g.id LEFT JOIN albums a ON a.id = t.album ORDER BY g.ms DESC`,
    sql`
      SELECT a.id, a.name, a.images, a.release_date, g.plays, g.ms,
        (SELECT coalesce(jsonb_agg(ar.name ORDER BY x.ord), '[]') FROM unnest(a.artists) WITH ORDINALITY x(id, ord) JOIN artists ar ON ar.id = x.id) AS artists
      FROM (SELECT p.album_id AS id, count(*)::int AS plays, sum(p.duration_ms)::float8 AS ms
            FROM plays p WHERE ${inYear} GROUP BY 1 ORDER BY ms DESC LIMIT 3) g
      JOIN albums a ON a.id = g.id ORDER BY g.ms DESC`,
    sql<{ genre: string; ms: number }[]>`
      SELECT gn AS genre, sum(g.ms)::float8 AS ms
      FROM (SELECT p.primary_artist_id AS id, sum(p.duration_ms) AS ms FROM plays p WHERE ${inYear} GROUP BY 1) g
      JOIN artists ar ON ar.id = g.id CROSS JOIN unnest(ar.genres) gn
      GROUP BY 1 ORDER BY ms DESC LIMIT 5`,
    sql<{ month: number; ms: number }[]>`
      SELECT extract(month FROM ${local})::int AS month, sum(p.duration_ms)::float8 AS ms FROM plays p WHERE ${inYear} GROUP BY 1`,
    sql<{ hour: number; ms: number }[]>`
      SELECT extract(hour FROM ${local})::int AS hour, sum(p.duration_ms)::float8 AS ms FROM plays p WHERE ${inYear} GROUP BY 1`,
    sql<{ dow: number; ms: number }[]>`
      SELECT extract(isodow FROM ${local})::int AS dow, sum(p.duration_ms)::float8 AS ms FROM plays p WHERE ${inYear} GROUP BY 1`,
    sql<{ day: string; ms: number }[]>`
      SELECT to_char(${local}::date, 'YYYY-MM-DD') AS day, sum(p.duration_ms)::float8 AS ms FROM plays p WHERE ${inYear} GROUP BY 1 ORDER BY 1`,
    // Artists heard for the first time ever this year.
    sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM (
        SELECT p.primary_artist_id FROM plays p WHERE p.user_id = ${u.id} AND NOT p.blacklisted
        GROUP BY 1 HAVING min(p.played_at) >= ${start} AND min(p.played_at) < ${end}) x`,
    sql`
      SELECT ${artistJson} AS artist, g.ms, g.first
      FROM (SELECT p.primary_artist_id AS id, sum(p.duration_ms) FILTER (WHERE p.played_at >= ${start} AND p.played_at < ${end})::float8 AS ms,
              min(p.played_at) AS first
            FROM plays p WHERE p.user_id = ${u.id} AND NOT p.blacklisted AND p.played_at < ${end}
            GROUP BY 1 HAVING min(p.played_at) >= ${start}
            ORDER BY ms DESC NULLS LAST LIMIT 3) g
      JOIN artists ar ON ar.id = g.id ORDER BY g.ms DESC`,
  ]);
  if (!totals.plays) return null;

  // Busiest day, and the longest run of days in a row with music.
  let best = days[0];
  let streak = { days: 0, from: "", to: "" };
  let run = { days: 0, from: "" };
  let prev: string | null = null;
  for (const d of days) {
    if (d.ms > best.ms) best = d;
    const next = prev ? new Date(Date.parse(`${prev}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : null;
    run = next === d.day ? { days: run.days + 1, from: run.from } : { days: 1, from: d.day };
    if (run.days > streak.days) streak = { days: run.days, from: run.from, to: d.day };
    prev = d.day;
  }

  const byMonth = Array.from({ length: 12 }, (_, i) => months.find((m) => m.month === i + 1)?.ms ?? 0);
  const byHour = Array.from({ length: 24 }, (_, h) => hours.find((x) => x.hour === h)?.ms ?? 0);
  const byWeekday = Array.from({ length: 7 }, (_, i) => weekdays.find((x) => x.dow === i + 1)?.ms ?? 0);

  return {
    year,
    totals: { ...totals, previousMs: previous.ms },
    topArtists,
    topTracks,
    topAlbums,
    genres,
    byMonth,
    byHour,
    byWeekday,
    bestDay: best,
    streak,
    discoveries: { count: discoveries.count, top: newArtists },
  };
}
