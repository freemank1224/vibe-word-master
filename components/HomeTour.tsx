import { useLayoutEffect, useRef, useState } from 'react';
import { useLanguage, type Language } from '../contexts/LanguageContext';
import { DailyCompanion, type CompanionPose } from './DailyCompanion';
import './HomeTour.css';

const stops = [
  ['add', '自助背词，先加词', '点「添加单词」，输入英文、确认释义并保存。测试就用这些词。', 'Build your own word list', 'Choose Add Words. Save a word and its meaning, then test yourself on it.'],
  ['test', '测试自己的词', '点「快速测试」选范围，或选中一组词单独测试。', 'Test your words', 'Choose Quick Test, or select a word set to test just that set.'],
  ['game', '用单词玩游戏', '怪兽冲浪：花 1 金币，答题收海晶。\n九格连线：用 9 个带图词，限时 90 秒听音选图。', 'Play with your words', 'Monster Surf: pay 1 coin, answer questions and collect crystals.\nAudio Puzzle: match sounds to 9 pictures in 90 seconds.'],
  ['calendar', '查看学习记录', '日历看每天的练习，成就看徽章。点榜名可切换测试榜和游戏榜。', 'Track your progress', 'Check daily practice and badges. Click the leaderboard title to switch between test and game scores.'],
  ['language', '切换页面语言', '点高亮的语言按钮，预览中文或英文界面。离开这一步后会恢复原设置。', 'Switch the page language', 'Click the highlighted language button to preview the site in Chinese or English. Your original site language returns when you leave this step.'],
  ['account', '点邮箱看个人面板', '改头像和昵称，看学习曲线与正确率，调整选词和朗读设置。', 'Click your email for your profile', 'Edit your name and avatar, check your accuracy, or change word and speech settings.'],
] as const;

const sidebar = [
  ['calendar', '日历', 'Calendar'], ['ranking', '测试榜', 'Test scores'], ['ranking', '游戏榜', 'Game scores'], ['achievements', '成就', 'Badges'],
] as const;
const sidebarNotes = [
  ['', ''],
  ['正面按单词测试积分排名，点榜名翻页。', 'The front ranks word-test scores. Click the title to flip.'],
  ['背面排九格连线成绩，可切换单日榜和总榜。', 'The back ranks Audio Puzzle scores: daily or all-time.'],
  ['查看已得徽章和下一枚的解锁进度。', 'See your badges and progress toward the next one.'],
] as const;

const poses = {
  add: 'read', test: 'think', game: 'celebrate', calendar: 'calendar', language: 'read', account: 'reward',
} satisfies Record<typeof stops[number][0], CompanionPose>;
const languageActions = {
  zh: { zh: '预览中文界面', en: 'Preview the site in Chinese' },
  en: { zh: '预览英文界面', en: 'Preview the site in English' },
} as const;

export function HomeTour({ monster, preview, previewLanguage, finish }: {
  monster: number;
  preview: (face?: boolean, panel?: boolean) => void;
  previewLanguage: (next: Language | null) => void;
  finish: (add: boolean) => void;
}) {
  const { language: pageLanguage } = useLanguage();
  const [lang, setLang] = useState<Language | null>(null);
  const [step, setStep] = useState(0);
  const [tab, setTab] = useState(0);
  const [panel, setPanel] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [box, locate] = useState<DOMRect | null>(null);
  const [area, zhTitle, zhBody, enTitle, enBody] = stops[step];
  const target = !lang ? null : area === 'calendar' ? sidebar[tab][0] : area === 'account' && panel ? 'profile' : area;
  const zh = (lang ?? pageLanguage) === 'zh';
  const languageStep = target === 'language';
  const nextLanguage = pageLanguage === 'zh' ? 'en' : 'zh';
  const toggleLanguagePreview = () => previewLanguage(nextLanguage);
  const languageAction = languageActions[nextLanguage][lang ?? 'en'];
  const targetStyle = box && box.width > 0 && box.height > 0
    ? { left: box.left, top: box.top, width: box.width, height: box.height }
    : null;
  useLayoutEffect(() => { const modal = dialog.current!; modal.showModal(); return () => modal.close(); }, []);
  useLayoutEffect(() => { heading.current?.focus({preventScroll:true}); }, [lang, step]);
  useLayoutEffect(() => {
    if (languageStep) return () => previewLanguage(null);
  }, [languageStep, previewLanguage]);
  useLayoutEffect(() => {
    preview(target === 'ranking' ? tab === 2 : undefined, target === 'profile');
    locate(null);
    if (!target) return;
    let element: HTMLElement | null = null;
    const measure = () => locate(element?.getBoundingClientRect() ?? null);
    const size = new ResizeObserver(measure);
    const centerTarget = () => {
      if (target !== 'profile' && target !== 'account' && target !== 'language') element?.scrollIntoView({block:'center', behavior:'instant'});
      measure();
    };
    const attach = () => {
      element = document.querySelector<HTMLElement>(`[data-tour="${target}"]`);
      if (!element) return;
      observer.disconnect();
      size.observe(element); centerTarget();
    };
    const observer = new MutationObserver(attach);
    observer.observe(document.body, {childList:true, subtree:true}); attach();
    window.addEventListener('resize', centerTarget); window.addEventListener('scroll', measure, true);
    return () => { observer.disconnect(); size.disconnect(); window.removeEventListener('resize', centerTarget); window.removeEventListener('scroll', measure, true); };
  }, [target, tab, preview, pageLanguage]);
  const changeStep = (next: number) => { setTab(0); setPanel(false); setStep(next); };
  const total = stops.length + 1;
  return <dialog ref={dialog} className="home-tour" data-stop={lang ? area : 'welcome'} aria-labelledby="tour-heading" lang={zh ? 'zh-CN' : 'en'} onCancel={event => { event.preventDefault(); finish(false); }}>
    {targetStyle ? <div className="tour-ring" style={targetStyle} /> : <div className="tour-shade" />}
    <section className={`tour-card ${!lang ? 'tour-center' : area === 'add' || area === 'test' ? 'tour-right' : 'tour-left'}`}>
      <DailyCompanion className="tour-mascot" pose={lang ? poses[area] : 'welcome'} day={monster} size={96} />
      <h2 ref={heading} tabIndex={-1} id="tour-heading">{!lang ? (zh ? '选择导览语言' : 'Choose your tour language') : zh ? zhTitle : enTitle}</h2>
      <p>{!lang ? (zh ? '此处设置导览的讲解语言。' : 'This setting applies to the tour.') : area === 'calendar' && tab ? sidebarNotes[tab][zh ? 0 : 1] : zh ? zhBody : enBody}</p>
      {lang && area === 'calendar' && <div className="tour-options">{sidebar.map((item, index) => <button key={item[2]} aria-pressed={tab === index} onClick={() => setTab(index)}>{item[zh ? 1 : 2]}</button>)}</div>}
      {languageStep && <div className="tour-options">
        <button type="button" onClick={toggleLanguagePreview}>{languageAction}</button>
      </div>}
      {lang && area === 'account' && <div className="tour-options"><button aria-pressed={panel} onClick={() => setPanel(!panel)}>{panel ? zh ? '收起个人面板' : 'Close profile preview' : zh ? '预览个人面板' : 'Preview profile'}</button></div>}
      <footer className="tour-footer">
        <div className="tour-actions">{!lang ? <><button lang="zh" onClick={() => setLang('zh')}>中文</button><button onClick={() => setLang('en')}>{zh ? '英文' : 'English'}</button></> : <><button onClick={() => step ? changeStep(step - 1) : setLang(null)}>{zh ? '返回' : 'Back'}</button><button onClick={() => step === stops.length - 1 ? finish(true) : changeStep(step + 1)}>{step === stops.length - 1 ? zh ? '去添加单词' : 'Add my words' : zh ? '下一步 →' : 'Next →'}</button></>}</div>
        <div className="tour-status">
          <span className="tour-count">{lang ? step + 2 : 1} / {total}</span>
          <button className="tour-skip" onClick={() => finish(false)}>{zh ? '跳过' : 'Skip'}</button>
        </div>
      </footer>
    </section>
    {languageStep && targetStyle && <button
      type="button"
      className="tour-language-target"
      style={targetStyle}
      aria-label={languageAction}
      onClick={toggleLanguagePreview}
    />}
  </dialog>;
}
