/** Installed as an app (홈 화면에 추가): name, icon and how it opens. */
export default function manifest() {
  return {
    name: 'playcounters',
    short_name: 'playcounters',
    start_url: '/',
    display: 'standalone',
    background_color: '#101113',
    theme_color: '#101113',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
