// Liked songs and playlists: copies of what's in each user's Spotify library.
//
// Kept apart from the poller: the first pass over a big library can take minutes (every artist we've
// never seen is fetched one by one), and collecting plays must never wait for it.
//
// Liked songs: every round reads the newest page or two, up to the first song we already have;
// once a day, a complete pass also notices the songs you unliked.
// Playlists: the list is read every round; a playlist's songs are fetched again only when its
// snapshot changed. Spotify gives the songs of your own playlists (and the ones you collaborate on)
// only: the ones you follow keep their name, cover and owner.

import { sql } from "../db.ts";
import { spotify } from "../config.ts";
import { hasScopes, type User } from "../users.ts";
import { SpotifyError, spotifyFor, type SavedTrack, type SpotifyPlaylist, type SpotifyTrack } from "./client.ts";
import { storable, storeTracks } from "./catalog.ts";

const LIBRARY_INTERVAL_MS = 15 * 60_000;
const FULL_LIKED_EVERY_MS = 24 * 60 * 60_000;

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

async function syncLiked(u: Scoped) {
  const client = spotifyFor(u.id);
  const full = !u.likedSyncedAt || Date.now() - u.likedSyncedAt.getTime() > FULL_LIKED_EVERY_MS;
  const known = new Set(
    full ? [] : (await sql<{ trackId: string }[]>`SELECT track_id FROM liked_tracks WHERE user_id = ${u.id}`).map((r) => r.trackId),
  );

  const seen: SavedTrack[] = [];
  for (let offset = 0; ; offset += 50) {
    const page = await client.savedTracks(offset);
    const items = page.items.filter((i) => storable(i.track));
    // Newest first: past the first song we already have, the rest is known.
    const fresh = full ? items : items.filter((i) => !known.has(i.track.id));
    seen.push(...fresh);
    if (!page.next || (!full && fresh.length < items.length)) break;
  }

  await storeTracks(client, seen.map((i) => i.track));
  const rows = seen.map((i) => ({ track_id: i.track.id, added_at: i.added_at }));
  await sql.begin(async (tx) => {
    if (rows.length) {
      await tx`
        INSERT INTO liked_tracks (user_id, track_id, added_at)
        SELECT ${u.id}, x.track_id, x.added_at FROM jsonb_to_recordset(${asJson(rows)}::jsonb) AS x(track_id text, added_at timestamptz)
        ON CONFLICT (user_id, track_id) DO UPDATE SET added_at = excluded.added_at`;
    }
    if (full) {
      // A complete pass: whatever it didn't see was unliked.
      await tx`DELETE FROM liked_tracks WHERE user_id = ${u.id} AND NOT (track_id = ANY(${rows.map((r) => r.track_id)}))`;
      await tx`UPDATE users SET liked_synced_at = now() WHERE id = ${u.id}`;
    }
  });
  if (seen.length && !full) console.log(`[library] ${u.id}: ${seen.length} new liked song(s)`);
}

// --- Playlists ---

const trackOf = (i: { item?: SpotifyTrack & { type?: string } | null; track?: SpotifyTrack & { type?: string } | null }) => {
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

  // The songs of the playlists Spotify lets us read and that changed since we last did.
  const stale = await sql<{ id: string; snapshotId: string }[]>`
    SELECT id, snapshot_id FROM playlists
    WHERE user_id = ${u.id} AND (owner_id = ${u.spotifyId} OR collaborative)
      AND tracks_snapshot_id IS DISTINCT FROM snapshot_id`;
  for (const p of stale) {
    let items;
    try {
      items = await client.playlistItems(p.id);
    } catch (e) {
      // Not ours to read after all (or gone since the list): keep its card, without songs.
      if (e instanceof SpotifyError && (e.status === 403 || e.status === 404)) continue;
      throw e;
    }
    const tracks = items.map((i) => ({ track: trackOf(i), addedAt: i.added_at })).filter((x): x is { track: SpotifyTrack; addedAt: string | null } => !!x.track);
    await storeTracks(client, tracks.map((x) => x.track));
    const songRows = tracks.map((x, position) => ({ position, track_id: x.track.id, added_at: x.addedAt }));
    await sql.begin(async (tx) => {
      await tx`DELETE FROM playlist_tracks WHERE user_id = ${u.id} AND playlist_id = ${p.id}`;
      if (songRows.length) {
        await tx`
          INSERT INTO playlist_tracks (user_id, playlist_id, position, track_id, added_at)
          SELECT ${u.id}, ${p.id}, x.position, x.track_id, x.added_at
          FROM jsonb_to_recordset(${asJson(songRows)}::jsonb) AS x(position integer, track_id text, added_at timestamptz)`;
      }
      await tx`UPDATE playlists SET tracks_snapshot_id = ${p.snapshotId} WHERE user_id = ${u.id} AND id = ${p.id}`;
    });
  }
  await sql`UPDATE users SET playlists_synced_at = now() WHERE id = ${u.id}`;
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
