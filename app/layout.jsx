import './globals.css';
import './seorisae-ui.css';
import './seorisae.css';
import './inner.css';
import Tip from './Tip';

export const metadata = {
  title: 'playcounters',
  description: 'Spotify, Apple Music, YouTube Music에서 들은 기록을 모아 차트와 연말결산으로 보여 줍니다.',
  // Saved to the home screen it opens full screen, under its own name.
  appleWebApp: { capable: true, title: 'playcounters', statusBarStyle: 'default' },
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#101113',
};

/** 첫 그림보다 먼저 화면 색을 정한다. 고른 적이 없으면 어두운 화면이다. */
const THEME_SCRIPT = `var t;try{t=localStorage.getItem('theme')}catch(e){}document.documentElement.dataset.theme=t==='light'?'light':'dark'`;

export default function RootLayout({ children }) {
  return (
    <html lang="ko" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <link rel="preconnect" href="https://cdn.jsdelivr.net" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://cdn.jsdelivr.net/gh/wanteddev/wanted-sans@v1.0.3/packages/wanted-sans/fonts/webfonts/variable/split/WantedSansVariable.min.css"
        />
      </head>
      <body>
        {children}
        <Tip />
        <p className="s-ver page-ver">SEORISAE UI 1.0</p>
      </body>
    </html>
  );
}
