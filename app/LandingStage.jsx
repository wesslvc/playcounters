'use client';

import { useState } from 'react';
import Tops from './Tops';
import Dock from './Dock';

const C = ['#f2a07b', '#8fb8f0', '#f0c878', '#86cfa8', '#b7a4f0', '#ec93a6', '#7fcbd2', '#d5cf8a'];
const make = (rows, text) => rows.map(([name, value, sub, c], i) => ({ key: name, name, sub, value, text: text(value), color: C[c ?? i], art: c ?? i, round: sub === '가수' }));

/* 기둥에 적은 값은 모두 지어낸 예시다 */
const VIEWS = [
  { id: 'about', tab: '소개', title: 'playcounters',
    text: 'Spotify, Apple Music, YouTube Music에서 들은 기록을 한곳에 모아 차트와 연말결산으로 보여 줍니다.',
    top: make([['구름의 속도', 258, '민하늘', 0], ['첫차', 248, '새벽정류장', 1], ['Paper Boats', 213, 'Harbor Lane', 2], ['Upwind', 184, 'Kite Season', 3], ['장마', 151, '유월', 4], ['Glasshouse', 126, 'Nora Vale', 5], ['모래성', 97, '파도소년', 6], ['Radiator', 71, 'The Quiet Hours', 7]], (v) => `${v}회`) },
  { id: 'chart', tab: '차트', title: '차트',
    text: '전체 기간부터 하루까지, 원하는 만큼 잘라 순위를 봅니다. 곡과 가수, 횟수와 시간으로 바꿔 세울 수 있습니다.',
    top: make([['새벽정류장', 61, '가수', 1], ['Harbor Lane', 52, '가수', 2], ['민하늘', 47, '가수', 0], ['Kite Season', 33, '가수', 3], ['유월', 28, '가수', 4], ['Nora Vale', 21, '가수', 5], ['파도소년', 14, '가수', 6], ['서윤재', 9, '가수', 7]], (v) => `${v}시간`) },
  { id: 'season', tab: '챔피언십', title: '챔피언십',
    text: '매달 열 곡에 F1처럼 점수를 주고, 열두 달을 더해 그해의 챔피언을 가립니다.',
    top: make([['첫차', 137, '승리 2번', 1], ['구름의 속도', 101, '승리 3번', 0], ['Upwind', 94, '승리 2번', 3], ['Paper Boats', 88, '승리 1번', 2], ['Glasshouse', 63, '승리 1번', 5], ['장마', 52, '포디엄 3번', 4], ['등대', 37, '포디엄 1번', 6], ['Seeds', 18, '포인트 4번', 7]], (v) => `${v}점`) },
  { id: 'replay', tab: '리플레이', title: '리플레이',
    text: '분기와 한 해를 음악이 흐르는 이야기로 넘겨 봅니다. 마음에 드는 장면은 그림으로 내보냅니다.',
    top: make([['7월', 34, '가장 많이 들은 달', 3], ['8월', 31, '여름', 2], ['11월', 28, '가을', 0], ['3월', 25, '봄', 5], ['12월', 22, '겨울', 1], ['5월', 19, '봄', 6], ['1월', 15, '겨울', 4], ['9월', 11, '가을', 7]], (v) => `${v}시간`) },
  { id: 'records', tab: 'Awards', title: 'Awards',
    text: '한 번도 쉬지 않고 들은 날, 하루에 가장 많이 들은 곡처럼 스스로 세운 기록이 남습니다.',
    top: make([['연속 청취', 421, '지금도 이어지는 중', 2], ['1위로 버틴 날', 212, '구름의 속도', 0], ['매일 들은 날', 96, '첫차', 1], ['가장 긴 여름', 78, '장마', 4], ['한 앨범만', 41, 'Glasshouse', 5], ['다시 찾은 곡', 30, 'Radiator', 7]], (v) => `${v}일`) },
];

export default function LandingStage({ hasGoogle, error }) {
  const [id, setId] = useState('about');
  const v = VIEWS.find((x) => x.id === id);
  return (
    <div className="s-app pc-land">
      <figure className="s-stage pc-stage">
        <i className="pc-lamp" aria-hidden="true" />
        <Tops items={v.top} label={`${v.title} 예시`} />
        <figcaption>지어낸 기록으로 그린 예시</figcaption>
      </figure>
      <header className="s-head">
        <a className="s-logo" href="/"><img src="/icon-192.png" alt="" />playcounters</a>
        <nav className="s-nav" aria-label="주 메뉴"><a href="/connect">연동 안내</a><a href="/exif">필름곳간</a></nav>
      </header>
      <main className="s-pane in" key={id}>
        {id === 'about' ? <h1>{v.title}</h1> : <h2>{v.title}</h2>}
        <p>{v.text}</p>
        {error && <p className="err" role="alert">{error}</p>}
        <div className="pc-act">
          {hasGoogle ? (
            <a className="s-btn" href="/api/auth/google/login">
              <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">
                <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.5 5.5 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z" />
                <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.2 0-5.8-2.1-6.8-5H1.2v3.1A12 12 0 0 0 12 24z" />
                <path fill="#FBBC05" d="M5.2 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.2a12 12 0 0 0 0 10.8l4-3.1z" />
                <path fill="#EA4335" d="M12 4.8c1.8 0 3.4.6 4.6 1.8l3.5-3.5C18 1.1 15.2 0 12 0A12 12 0 0 0 1.2 6.6l4 3.1c1-2.9 3.6-4.9 6.8-4.9z" />
              </svg>
              Google로 시작하기
            </a>
          ) : <p>Google 로그인 설정이 필요합니다.</p>}
        </div>
      </main>
      <footer className="s-foot">
        <span className="pc-foot-l"><a href="/import">기록 가져오기</a><a href="https://seorisae.com">서리새</a></span>
        <Dock items={VIEWS.map((x) => [x.id, x.tab])} value={id} onPick={setId} label="둘러보기" />
        <span className="s-ver">SEORISAE UI 1.0</span>
      </footer>
    </div>
  );
}
