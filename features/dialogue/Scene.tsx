import React from 'react';
import { DailyCompanion } from '../../components/DailyCompanion';
import { useLanguage } from '../../contexts/LanguageContext';
import './Scene.css';

export const scenes = [
  { id: 'transit', zh: '城市出行', en: 'In town', prompt: 'Two people getting around the city. Vary the route, bus stop, directions or short errands.',
    path: 'M5 17V6Q5 3 8 3h8q3 0 3 3v11q0 2-2 2H7q-2 0-2-2Zm0-5h14M8 19v2m8-2v2m-8-6h1m6 0h1M5 7h14' },
  { id: 'school', zh: '校园日常', en: 'At school', prompt: 'Two students discussing classes, homework, clubs or everyday life on campus.',
    path: 'm2 9 10-5 10 5-10 5L2 9Zm4 2v6q6 4 12 0v-6m4-2v7' },
  { id: 'food', zh: '餐厅点单', en: 'Eating out', prompt: 'Ordering food, sharing a meal, asking about the menu or paying at a cafe or restaurant.',
    path: 'M3 8h14v6a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6V8Zm14 1h2a3 3 0 0 1 0 6h-2M7 3v2m4-2v2M2 21h18' },
  { id: 'shopping', zh: '逛街购物', en: 'Shopping', prompt: 'A real shopping conversation about finding, buying, comparing or returning an item.',
    path: 'M4 8h16l1 13H3L4 8Zm4 2V7a4 4 0 0 1 8 0v3' },
  { id: 'home', zh: '居家生活', en: 'At home', prompt: 'A conversation between family members about plans, chores and daily activities at home.',
    path: 'M2 11 12 3l10 8M5 9v12h5v-7h4v7h5V9' },
  { id: 'travel', zh: '旅行住宿', en: 'On a trip', prompt: 'Travelers talking about a trip, sightseeing, packing or checking in at a hotel.',
    path: 'M5 7h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2V9q0-2 2-2ZM9 7V4h6v3m-7 0v13m8-13v13' },
] as const;

type Place = typeof scenes[number];
export function SceneIcon({ place }: { place: Place }) {
  return <svg width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={place.path} /></svg>;
}

export default function Scene({ scene, index, total, pose }: {
  scene: string; index: number; total: number; pose: 'wait' | 'celebrate' | 'welcome' | 'reward';
}) {
  const { isZh } = useLanguage();
  const place = scenes.find(p => p.id === scene);
  const number = String(Math.min(index + 1, total)).padStart(2, '0');
  const title = place ? (isZh ? place.zh : place.en) : (isZh ? '情景对话' : 'Scene dialogue');
  return <aside className="dialogue-scene" data-scene={scene}>
    <div className="dialogue-place">
      <span>{isZh ? place?.en ?? 'Scene dialogue' : place ? 'Scene dialogue' : 'Test mode'}</span>
      <strong>{title}</strong>
    </div>
    <svg aria-hidden="true" className="dialogue-landscape" viewBox="0 0 360 560" preserveAspectRatio="xMidYMax slice" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="dialogue-sky" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#111128"/><stop offset=".39" stopColor="var(--twilight)"/>
          <stop offset=".88" stopColor="var(--horizon)"/><stop offset="1" stopColor="#ffb697"/>
        </linearGradient>
        <linearGradient id="dialogue-river" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="var(--water)"/><stop offset="1" stopColor="#111834"/>
        </linearGradient>
        <linearGradient id="dialogue-walk" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#434369"/><stop offset="1" stopColor="#201d39"/>
        </linearGradient>
        <radialGradient id="dialogue-glow">
          <stop stopColor="#b7f7ff" stopOpacity=".38"/><stop offset="1" stopColor="#b7f7ff" stopOpacity="0"/>
        </radialGradient>
        <pattern id="dialogue-windows" width="24" height="28" patternUnits="userSpaceOnUse">
          <path d="M4 2h5v7H4zm12 14h5v7h-5z" fill="#86edff"/><path d="M4 16h5v7H4z" fill="#fbc386"/>
        </pattern>
        <pattern id="dialogue-bars" width="43" height="70" patternUnits="userSpaceOnUse">
          <path d="M10 0v70" stroke="#0f142d" strokeWidth="6"/>
        </pattern>
        <path id="dialogue-star" d="M0 -6Q0 0 5 0Q0 0 0 6Q0 0 -5 0Q0 0 0 -6" fill="#d3fbff" stroke="#d3fbff"/>
      </defs>
      <rect width="360" height="357" fill="url(#dialogue-sky)"/>
      <g fill="#ccf7ff">
        <circle cx="303" cy="41" r="1.5"/><circle cx="61" cy="174" r="1.8"/><circle cx="218" cy="129" r="1.5"/>
        <circle cx="113" cy="142" r="1.3"/><circle cx="294" cy="87" r="1"/><circle cx="326" cy="211" r="1.5"/>
        <circle cx="155" cy="219" r="1.3"/><circle cx="202" cy="174" r="1"/><circle cx="207" cy="35" r="1"/>
        <circle cx="42" cy="131" r="1"/><circle cx="315" cy="128" r="1.5"/><circle cx="236" cy="75" r="1.3"/>
      </g>
      <use href="#dialogue-star" x="263" y="59"/><use href="#dialogue-star" x="174" y="159"/>
      <use href="#dialogue-star" x="101" y="192"/><use href="#dialogue-star" x="39" y="214"/>
      <circle cx="272" cy="162" r="99" fill="url(#dialogue-glow)"/>
      <circle cx="272" cy="162" r="35" fill="#e0f7ff"/>
      <path d="M220 185h64m-39 6h96m-323 64h77m-17 -6h109" stroke="#d4d0ff" strokeWidth="3" opacity=".35" strokeLinecap="round"/>
      <path fill="#262858" opacity=".52" d="M0 282q51 -37 107 -20T233 247Q298 218 360 232V351H0Z"/>
      <path fill="#34366d" d="M0 252h27v78h39v-40h36v21h16v-66h9v-10h27v10h8v52h30v-21h37v-29h16v-32l28 -14v99h57v-38h30v96H0Z"/>
      <path stroke="#b9caff" opacity=".72" fill="none" d="M118 287v-42h9v-10h27v10h8m83 2v-32l28 -14m-133 34v-30"/>
      <circle cx="140" cy="205" r="2" fill="#ff98ba"/>
      <path fill="url(#dialogue-windows)" opacity=".55" d="M0 256h24v70H0zm124 -6h32v57h-32zm127 -30h18v76h-18zm-57 59h30v45h-30z"/>
      <path fill="#1a214b" d="M0 320h26v-22h25v22h35v-19h24v21h29v-14h48v19h27v-20h10v-14h26v27h43v-48h42v62h25v28H0Z"/>
      <path fill="url(#dialogue-windows)" d="M297 279h36v53h-36zM141 312h42v30h-42z"/>
      <path d="M0 346Q10 327 25 338Q42 315 58 336Q78 327 89 344Q101 326 121 343Q143 324 154 344Q184 327 197 346Q216 328 232 342Q245 324 265 335Q287 314 307 338Q334 311 360 335V356H0Z" fill="#101a38"/>
      <path fill="url(#dialogue-river)" d="M0 355h360v146H0Z"/>
      <path d="M-10 376h144m-49 18h60m46 6h105m-12 -33h102m-369 51h114m120 -39h18m-34 37h142" stroke="#75daff" strokeWidth="3" opacity=".44" strokeLinecap="round"/>
      <path d="M2 360h49m36 0h16m14 25h12m-47 16h17m5 -27h7" stroke="#f9c4b8" strokeWidth="2" opacity=".78"/>
      <g transform="translate(42 365)">
        <path d="M0 12h110l-13 14H14z" fill="#17203f"/>
        <path d="M11 -1h77l12 13H11zM21 -14h53v13H21z" fill="#a3a1dc"/>
        <path d="M27 -9h41M18 5h67" stroke="#ffe7b4" strokeWidth="5" strokeDasharray="8 4"/>
        <path d="M16 -15h62M6 12h99" stroke="#cd5c98" strokeWidth="3"/>
      </g>
      <rect y="474" width="360" height="86" fill="url(#dialogue-walk)"/>
      <path d="M0 499h360M0 534h360M110 475l-88 85m139 -85 -20 85m111 -85 84 85" stroke="#161935" strokeWidth="2" opacity=".8"/>
      <rect y="407" width="360" height="68" fill="url(#dialogue-bars)"/>
      <path d="M0 408H360M0 468H360" stroke="#0f142d" strokeWidth="10"/>
      <path d="M0 404H360" stroke="#729bd8" strokeWidth="2"/>
      <ellipse cx="68" cy="504" rx="29" ry="5" fill="#14142f"/>
      <path d="M68 294V502" stroke="#111329" strokeWidth="12"/>
      <path d="M62 294V495" stroke="#6781bc" strokeWidth="2"/>
      <path d="M54 503v-13q0 -5 6 -5h16q6 0 6 5v13" fill="#111329"/>
      <rect x="33" y="214" width="70" height="101" rx="12" fill="#0f1431" stroke="#171934" strokeWidth="4"/>
      <rect x="34" y="215" width="68" height="99" rx="11" fill="none" stroke="currentColor" strokeWidth="2"/>
      <rect x="41" y="222" width="54" height="54" rx="7" fill="currentColor" opacity=".13"/>
      {place ? <g transform="translate(48 229) scale(1.6)"><SceneIcon place={place}/></g>
        : <path d="M51 234h28v19H63l-7 6v-6h-5zM64 259h12l6 5v-5h5v-17M58 241h14m-14 5h9"
          stroke="currentColor" strokeWidth="2.7" fill="none" strokeLinejoin="round" strokeLinecap="round"/>}
      <text x="68" y="302" textAnchor="middle" fill="white">{total ? number : 'AI'}</text>
      <ellipse cx="233" cy="512" rx="103" ry="15" fill="#0f0f20" opacity=".69"/>
    </svg>
    <DailyCompanion className="dialogue-friend" pose={pose} size={228} />
  </aside>;
}
