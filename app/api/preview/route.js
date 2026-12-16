import { NextResponse } from 'next/server';
import { db, currentUserId } from '@/lib/db';
import { previewFor } from '@/lib/apple';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

/**
 * A 30-second preview for a story card.
 *   ?artist=&track=                 that song
 *   ?artist=&artist_key=            the listener's most played song by them
 *   ?artist=&artist_key=&album=     ... on that album
 * Found previews are cached by song.
 */
export async function GET(req) {
  const me = currentUserId();
  if (!me) return NextResponse.json({ error: 'not signed in' }, { status: 401 });
  const q = new URL(req.url).searchParams;
  let artist = q.get('artist') ?? '';
  let track = q.get('track');
  const artistKey = q.get('artist_key');
  if (!track && artistKey) {
    const { data } = await db.rpc('top_track_for', { p_user: me, p_artist_key: artistKey, p_album: q.get('album') || null });
    if (data?.[0]) ({ artist, track } = data[0]);
  }
  if (!artist || !track) return NextResponse.json({ url: null });

  const key = `v2\t${artist}\t${track}`.toLowerCase(); // (Postgres text can't hold \u0000)
  const { data: hit } = await db.from('previews').select('url, artist, track, genres, fetched_at').eq('key', key).maybeSingle();
  // a miss is retried after a week; a find is kept
  if (hit && (hit.url || Date.now() - new Date(hit.fetched_at).getTime() < 7 * 864e5)) {
    return NextResponse.json({ url: hit.url, artist: hit.artist ?? artist, track: hit.track ?? track, genres: hit.genres ?? [] },
      { headers: { 'Cache-Control': 'private, max-age=86400' } });
  }
  let found = null;
  try {
    found = await previewFor(artist, track);
  } catch (e) {
    return NextResponse.json({ url: null, error: e.message });
  }
  const { error: saveError } = await db.from('previews').upsert({ key, url: found?.url ?? null, artist: found?.artist ?? artist, track: found?.track ?? track, genres: found?.genres ?? null, fetched_at: new Date().toISOString() });
  if (saveError) console.error('preview cache', saveError.message);
  return NextResponse.json({ url: found?.url ?? null, artist: found?.artist ?? artist, track: found?.track ?? track, genres: found?.genres ?? [] },
    { headers: { 'Cache-Control': 'private, max-age=86400' } });
}
