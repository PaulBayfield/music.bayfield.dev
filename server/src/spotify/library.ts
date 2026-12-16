// Liked songs and playlists: copies of what's in each user's Spotify library.
//
// Kept apart from the poller: the first pass over a big library can take minutes (every artist we've
// never seen is fetched one by one), and collecting plays must never wait for it.
//
// Liked songs: every round reads the newest page or two, up to the first song we already have;
// once a day, a complete pass also notices the songs you unliked. Both save page by page.
// Playlists: the list is read every round; a playlist's songs are fetched again only when its
// snapshot changed. Spotify gives the songs of your own playlists (and the ones you collaborate on)
// only: the ones you follow keep their name, cover and owner.

import { sql } from "../db.ts";
import { spotify } from "../config.ts";
import { hasScopes, type User } from "../users.ts";
import { SpotifyError, spotifyFor, type SpotifyPlaylist, type SpotifyTrack } from "./client.ts";
import { backfillArtists, storable, storeTracks } from "./catalog.ts";

const LIBRARY_INTERVAL_MS = 15 * 60_000;
const FULL_LIKED_EVERY_MS = 24 * 60 * 60_000;
const ARTISTS_PER_ROUND = 300;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const asJson = (rows: unknown[]) => sql.json(rows as any);

const running = new Set<string>();

type Scoped = Pick<User, "id" | "spotifyId" | "grantedScopes" | "refreshToken" | "likedSyncedAt">;

/** Liked songs and playlists of one user, for what they granted. One at a time per user. */
export async function syncLibrary(userId: string) {
  if (running.has(userId)) return;
  running.add(userId);
  try {
    const [u] = await sql<Scoped[]>`SELECT id, spotify_id, granted_scopes, refresh_token, liked_synced_at FROM users WHERE id = ${userId}`;
    if (!u) return;
    if (hasScopes(u, "library")) await guard(u, "liked songs", () => syncLiked(u));
    if (hasScopes(u, "playlists")) await guard(u, "playlists", () => syncPlaylists(u));
    // Artists saved with just their name by these syncs: their pictures and genres, a few hundred a round.
    if (hasScopes(u, "library") || hasScopes(u, "playlists")) {
      await guard(u, "artists", async () => {
        const n = await backfillArtists(spotifyFor(u.id), ARTISTS_PER_ROUND);
        if (n) console.log(`[library] ${n} artist(s) completed`);
      });
    }
  } finally {
    running.delete(userId);
  }
}

async function guard(u: Scoped, what: string, run: () => Promise<void>) {
  try {
    await run();
  } catch (e) {
    console.warn(`[library] ${u.id} ${what}: ${e instanceof SpotifyError ? `Spotify answered ${e.status}` : e instanceof Error ? e.message : e}`);
  }
}

// --- Liked songs ---

/**
 * Page by page (50 songs a request), each one saved as it comes: a big library fills the page while
 * it syncs, and an interrupted first pass resumes where it was instead of starting over.
 */
async function syncLiked(u: Scoped) {
  const client = spotifyFor(u.id);
  const full = !u.likedSyncedAt || Date.now() - u.likedSyncedAt.getTime() > FULL_LIKED_EVERY_MS;
  // A first pass that was interrupted skips what it already saved, like an incremental one.
  const known = new Set((await sql<{ trackId: string }[]>`SELECT track_id FROM liked_tracks WHERE user_id = ${u.id}`).map((r) => r.trackId));
  const first = !u.likedSyncedAt;

  const seen: string[] = [];
  let added = 0;
  for (let offset = 0; ; offset += 50) {
    const page = await client.savedTracks(offset);
    const items = page.items.filter((i) => storable(i.track));
    seen.push(...items.map((i) => i.track.id));
    const fresh = full && !first ? items : items.filter((i) => !known.has(i.track.id));
    if (fresh.length) {
      await storeTracks(client, fresh.map((i) => i.track), { artists: "later" });
      const rows = fresh.map((i) => ({ track_id: i.track.id, added_at: i.added_at }));
      await sql`
        INSERT INTO liked_tracks (user_id, track_id, added_at)
        SELECT ${u.id}, x.track_id, x.added_at FROM jsonb_to_recordset(${asJson(rows)}::jsonb) AS x(track_id text, added_at timestamptz)
        ON CONFLICT (user_id, track_id) DO UPDATE SET added_at = excluded.added_at`;
      added += fresh.filter((i) => !known.has(i.track.id)).length;
    }
    // Newest first: past the first song we already have, the rest is known (not on a complete pass).
    if (!page.next || (!full && fresh.length < items.length)) break;
  }

  if (full) {
    // A complete pass: whatever it didn't see was unliked.
    await sql.begin(async (tx) => {
      await tx`DELETE FROM liked_tracks WHERE user_id = ${u.id} AND NOT (track_id = ANY(${seen}))`;
      await tx`UPDATE users SET liked_synced_at = now() WHERE id = ${u.id}`;
    });
  }
  if (added) console.log(`[library] ${u.id}: ${added} new liked song(s)`);
}

// --- Playlists ---

const trackOf = (i: { item?: (SpotifyTrack & { type?: string }) | null; track?: (SpotifyTrack & { type?: string }) | null }) => {
  const t = i.item ?? i.track;
  return t && (t.type ?? "track") === "track" && storable(t) ? t : null;
};

async function syncPlaylists(u: Scoped) {
  const client = spotifyFor(u.id);
  const list = await client.playlists("normal");
  const rows = list.map((p: SpotifyPlaylist, position) => ({
    id: p.id,
    name: p.name ?? "",
    description: p.description ?? "",
    owner_id: p.owner?.id ?? "",
    owner_name: p.owner?.display_name ?? p.owner?.id ?? "",
    images: p.images ?? [],
    external_urls: p.external_urls ?? {},
    collaborative: !!p.collaborative,
    public: p.public ?? null,
    total: p.items?.total ?? p.tracks?.total ?? 0,
    position,
    snapshot_id: p.snapshot_id ?? "",
  }));

  await sql.begin(async (tx) => {
    await tx`DELETE FROM playlists WHERE user_id = ${u.id} AND NOT (id = ANY(${rows.map((r) => r.id)}))`;
    if (rows.length) {
      await tx`
        INSERT INTO playlists (user_id, id, name, description, owner_id, owner_name, images, external_urls, collaborative, public, total, position, snapshot_id)
        SELECT ${u.id}, x.id, x.name, x.description, x.owner_id, x.owner_name, x.images, x.external_urls, x.collaborative, x.public, x.total, x.position, x.snapshot_id
        FROM jsonb_to_recordset(${asJson(rows)}::jsonb) AS x(id text, name text, description text, owner_id text, owner_name text, images jsonb,
          external_urls jsonb, collaborative boolean, public boolean, total integer, position integer, snapshot_id text)
        ON CONFLICT (user_id, id) DO UPDATE SET name = excluded.name, description = excluded.description, owner_id = excluded.owner_id,
          owner_name = excluded.owner_name, images = excluded.images, external_urls = excluded.external_urls,
          collaborative = excluded.collaborative, public = excluded.public, total = excluded.total,
          position = excluded.position, snapshot_id = excluded.snapshot_id`;
    }
  });
  await sql`UPDATE users SET playlists_synced_at = now() WHERE id = ${u.id}`;

  // The songs of the playlists Spotify lets us read and that changed since we last did.
  const stale = await sql<{ id: string; snapshotId: string }[]>`
    SELECT id, snapshot_id FROM playlists
    WHERE user_id = ${u.id} AND (owner_id = ${u.spotifyId} OR collaborative)
      AND tracks_snapshot_id IS DISTINCT FROM snapshot_id
    ORDER BY total`;
  for (const p of stale) {
    // Page by page, each saved at its place in the playlist: a long playlist fills in as it syncs.
    const kept: number[] = [];
    let offset = 0;
    try {
      for (;;) {
        const page = await client.playlistItems(p.id, offset);
        const items = (page.items ?? []).filter(Boolean);
        const songs = items.map((i, n) => ({ track: trackOf(i), position: offset + n, addedAt: i.added_at })).filter((x) => x.track !== null);
        if (songs.length) {
          await storeTracks(client, songs.map((x) => x.track!), { artists: "later" });
          const songRows = songs.map((x) => ({ position: x.position, track_id: x.track!.id, added_at: x.addedAt }));
          await sql`
            INSERT INTO playlist_tracks (user_id, playlist_id, position, track_id, added_at)
            SELECT ${u.id}, ${p.id}, x.position, x.track_id, x.added_at
            FROM jsonb_to_recordset(${asJson(songRows)}::jsonb) AS x(position integer, track_id text, added_at timestamptz)
            ON CONFLICT (user_id, playlist_id, position) DO UPDATE SET track_id = excluded.track_id, added_at = excluded.added_at`;
          kept.push(...songRows.map((r) => r.position));
        }
        offset += items.length;
        if (!page.next || !items.length) break;
      }
    } catch (e) {
      // Not ours to read after all (or gone since the list): keep its card, without songs.
      if (e instanceof SpotifyError && (e.status === 403 || e.status === 404)) continue;
      throw e;
    }
    await sql.begin(async (tx) => {
      // Places past the end (songs removed), or now holding an episode or a local file.
      await tx`DELETE FROM playlist_tracks WHERE user_id = ${u.id} AND playlist_id = ${p.id} AND NOT (position = ANY(${kept}))`;
      await tx`UPDATE playlists SET tracks_snapshot_id = ${p.snapshotId} WHERE user_id = ${u.id} AND id = ${p.id}`;
    });
  }
}

// --- Everyone, every 15 minutes ---

export function startLibrarySync() {
  if (!spotify) return;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const users = await sql<{ id: string }[]>`SELECT id FROM users WHERE refresh_token IS NOT NULL AND granted_scopes IS NOT NULL ORDER BY id`;
      for (const u of users) await syncLibrary(u.id).catch(() => {});
    } catch (e) {
      console.error("[library] failed:", e);
    } finally {
      busy = false;
    }
  };
  setTimeout(() => void tick(), 30_000);
  setInterval(() => void tick(), LIBRARY_INTERVAL_MS);
}
