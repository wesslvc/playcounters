/**
 * The same picture at a size fit to fill a card. Covers are stored at list
 * size (Deezer 250px, Spotify and Apple 300px); the CDNs serve the larger one from a
 * predictable address, so a big spot asks for that instead.
 */
const SPOTIFY = [
  ['ab67616d00001e02', 'ab67616d0000b273'], // album 300 -> 640
  ['ab67616d00004851', 'ab67616d0000b273'], // album 64 -> 640
  ['ab67616100005174', 'ab6761610000e5eb'], // artist 320 -> 640
  ['ab6761610000f178', 'ab6761610000e5eb'], // artist 160 -> 640
];

export function hiRes(url) {
  if (!url) return url;
  const s = String(url);
  if (/dzcdn\.net|deezer\.com/.test(s)) return s.replace(/\/(\d+)x(\d+)-/, '/1000x1000-');
  if (s.includes('mzstatic.com/')) return s.replace(/\/\d+x\d+bb\./, '/1000x1000bb.');
  if (s.includes('i.scdn.co/image/')) {
    for (const [a, b] of SPOTIFY) if (s.includes(a)) return s.replace(a, b);
  }
  return s;
}
