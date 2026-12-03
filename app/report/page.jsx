import Client from './Client';
import './report.css';

export const metadata = {
  title: '체험학습 서류 작성',
  description: '개인 교외체험학습 신청서와 결과보고서(1차·2차)를 학교 양식(.hwpx) 그대로 채워 줍니다.',
};

export default function Page() {
  return (
    <>
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Nanum+Gothic:wght@400;700&family=Nanum+Gothic+Coding&family=Nanum+Myeongjo:wght@400;700&display=swap" />
      <Client />
    </>
  );
}
