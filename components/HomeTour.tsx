import { useLayoutEffect, useRef, useState } from 'react';
import { useLanguage, type Language } from '../contexts/LanguageContext';
import type { savedTourBatch } from '../utils/homeWelcome';
import { DailyCompanion, type CompanionPose } from './DailyCompanion';
import { dictationRankRule } from '../utils/dailyPoints';
import './HomeTour.css';

export type TourAction = 'add' | 'test' | 'game' | 'exit';
export type TourPreview = 'planet' | 'ranking' | 'puzzle' | 'profile' | undefined;

type Props = {
  monster: number;
  preview: (face: TourPreview) => void;
  batch: ReturnType<typeof savedTourBatch> | null;
  hasWords: boolean;
  selectedCount: number;
  finish: (action: TourAction) => void;
};

const sections = [
  ['start', '自助背词', 'How to play', 'welcome'],
  ['game', '游戏', 'Games', 'celebrate'],
  ['planet', '星球', 'Planet', 'reward'],
  ['progress', '成长', 'Progress', 'calendar'],
  ['settings', '设置', 'Settings', 'read'],
] as const;
type Section = typeof sections[number][0];

const records = [
  ['calendar', '日历', 'Calendar', '哪天练得最棒？回到首页，把鼠标停在有颜色的日期上，看看那天练了几个词、答对多少。', 'Which day was your best? Back on the dashboard, hover over a colored date to see how many words you tried and got right.'],
  ['ranking', '积分榜', 'Daily points', dictationRankRule(true) + '手动添词单独计分，词库导入不计分。每 5 秒自动翻面，点榜名也能切换。', dictationRankRule(false) + ' Manual additions count separately. Imports give no points. Click the title to flip the card.'],
  ['puzzle', '游戏榜', 'Game scores', '看看字谜高手们的成绩。切换日期，还能对比单日榜和历史总榜。', 'Meet the puzzle champions. Pick a date or check the all-time standings.'],
  ['achievements', '成就', 'Badges', '下一枚徽章还差几步？到成就里看看解锁进度。', 'How close are you to your next badge? Check your progress in Achievements.'],
] as const;

// The dashboard remains inert under showModal(). Position keyboard-accessible
// buttons over actionable spotlights, forwarding the same actions as the card.
function useSpotlights(target: string, pageLanguage: Language) {
  const [boxes, setBoxes] = useState<DOMRect[]>([]);
  useLayoutEffect(() => {
    const targets = target === 'start' ? ['add', 'test'] : [target];
    let elements: HTMLElement[] = [];
    const measure = () => setBoxes(elements.map(element => element.getBoundingClientRect()));
    const position = () => {
      if (target === 'ranking' || target === 'achievements') {
        elements[0]?.scrollIntoView({ block: 'center', behavior: 'instant' });
      } else {
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
      measure();
    };
    const size = new ResizeObserver(measure);
    const attach = () => {
      elements = targets.map(key => document.querySelector<HTMLElement>(`[data-tour="${key}"]`))
        .filter((element): element is HTMLElement => !!element);
      if (elements.length !== targets.length) { setBoxes(previous => previous.length ? [] : previous); return; }
      observer.disconnect();
      elements.forEach(element => size.observe(element));
      // A font swap in the hero can move the buttons without resizing them.
      const hero = document.querySelector('[data-tour="home"]');
      if (hero) size.observe(hero);
      position();
    };
    const observer = new MutationObserver(attach);
    observer.observe(document.body, { childList: true, subtree: true });
    attach();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', measure, true);
    return () => {
      observer.disconnect();
      size.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', measure, true);
    };
  }, [target, pageLanguage]);
  return boxes;
}

export function HomeTour({ monster, preview, batch, hasWords, selectedCount, finish }: Props) {
  const { language: pageLanguage, setPreviewLanguage: previewLanguage } = useLanguage();
  const [lang, setLang] = useState(pageLanguage);
  const zh = lang === 'zh';
  const t = (cn: string, en: string) => zh ? cn : en;
  const [section, setSection] = useState<Section>('start');
  const [record, setRecord] = useState(0);
  const [emptyHint, setEmptyHint] = useState(false);
  const [setting, setSetting] = useState<'account' | 'profile' | 'language'>('account');
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const saved = !!batch?.count;
  const recordKey = records[record][0];
  const face = section === 'planet' ? 'planet'
    : section === 'progress' && (recordKey === 'ranking' || recordKey === 'puzzle') ? recordKey
    : section === 'settings' && setting !== 'account' ? 'profile' : undefined;
  const target = batch ? (saved ? 'test' : 'add')
    : section === 'progress' ? (recordKey === 'puzzle' ? 'ranking' : recordKey)
    : section === 'settings' ? setting : section;
  const pose: CompanionPose = saved ? 'celebrate' : sections.find(item => item[0] === section)?.[3] ?? 'welcome';
  const otherLanguage = pageLanguage === 'zh' ? 'en' : 'zh';
  const previewLabel = otherLanguage === 'zh' ? t('预览中文界面', 'Preview Chinese') : t('预览英文界面', 'Preview English');
  const testLabel = saved ? t('测试刚添加的词', 'Test these words') : selectedCount
    ? t(`测试已选（${selectedCount}）`, `Test selected (${selectedCount})`) : t('快速测试', 'Quick Test');
  const addLabel = t('去添加单词', 'Add my words');

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, [section, lang]);
  useLayoutEffect(() => { preview(face); }, [face, preview]);
  useLayoutEffect(() => {
    // Keep the tour and its real entry form in the same language. The app
    // clears this temporary override on exit, without changing the preference.
    if (target !== 'language') previewLanguage(lang);
  }, [target, previewLanguage, lang]);
  const boxes = useSpotlights(target, pageLanguage);

  const addWords = () => {
    previewLanguage(lang);
    finish('add');
  };
  const needsWords = {
    label: t('为什么要先添加单词？', 'Why add words first?'),
    click: () => {
      setSection('start');
      setEmptyHint(true);
      heading.current?.focus({ preventScroll: true });
    },
  };
  const spotlightAction = (index: number) => {
    switch (target) {
      case 'start':
        if (index === 0) return { label: addLabel, click: addWords };
        return hasWords ? { label: testLabel, click: () => finish('test') } : needsWords;
      case 'test': return { label: testLabel, click: () => finish('test') };
      case 'add': return { label: addLabel, click: addWords };
      case 'game': return hasWords ? { label: t('打开游戏模式', 'Open game modes'), click: () => finish('game') } : needsWords;
      case 'account': return { label: t('预览个人面板', 'Preview profile'), click: () => setSetting('profile') };
      case 'language': return { label: previewLabel, click: () => previewLanguage(otherLanguage) };
      default: return null;
    }
  };

  const title = batch ? (saved ? t('轮到你听写啦！', 'Time for a test!') : t('没有可测试的新词', 'No new words to test'))
    : {
      start: t('先添加，再测试！', 'Add words, then test!'),
      game: t('让单词变成游戏！', 'Play with your words!'),
      planet: t('把脚印留在星球上', 'Claim your territory'),
      progress: t('今天又进步了多少？', 'See how far you’ve come'),
      settings: t('打造你的练习场', 'Make it yours'),
    }[section];

  return (
    <dialog ref={dialog} className="home-tour" data-stop={target} aria-labelledby="tour-heading"
      lang={zh ? 'zh-CN' : 'en'} onCancel={event => { event.preventDefault(); finish('exit'); }}>
      <svg className="tour-shade" aria-hidden="true" width="100%" height="100%">
        <mask id="tour-cutouts">
          <rect width="100%" height="100%" fill="white" />
          {boxes.map((box, i) => <rect key={i} x={box.left} y={box.top} width={box.width} height={box.height} rx="16" fill="black" />)}
        </mask>
        <rect width="100%" height="100%" fill="var(--tour-shade)" mask="url(#tour-cutouts)" />
      </svg>

      <section className={`tour-card ${section === 'start' ? 'tour-right' : 'tour-left'}`}>
        <div className="tour-toolbar">
          <span>{batch ? t('自助背词', 'Your words') : t('首页导览', 'Dashboard tour')}</span>
          <button lang={zh ? 'en' : 'zh-CN'} onClick={() => setLang(zh ? 'en' : 'zh')}>{zh ? 'English' : '中文'}</button>
          <button onClick={() => finish('exit')} className="tour-skip">
            {batch ? t('稍后再说', 'Maybe later') : t('跳过导览', 'Skip tour')} <span aria-hidden="true">×</span>
          </button>
        </div>

        <div className="tour-intro">
          <div>
            <h2 ref={heading} tabIndex={-1} id="tour-heading">{title}</h2>
            {section === 'start' && !batch && <p role="status">{emptyHint
              ? t('词库还是空的。先点「添加单词」，存好就能测！', 'Your library is empty. Choose Add Words to get started!')
              : t('自助背词，考什么由你定。一个词就能开练！', 'You pick the words. One is enough to start!')}</p>}
          </div>
          <DailyCompanion pose={pose} day={monster} size={110} />
        </div>

        {batch ? (
          saved ? <ol className="tour-steps">
            <li>
              <strong>{batch.outcome === 'local' ? t('已保存到本机', 'Saved on this device') : t('已保存到云端', 'Saved to the cloud')}</strong>
              <p><b lang="en">{batch.example}</b>{batch.count === 1
                ? t(' 已选中。', ' is selected.')
                : t(` 等 ${batch.count} 个新词已选中。`, ` and ${batch.count - 1} more selected.`)}
                {batch.outcome === 'local' && t('重连后会自动同步。', ' Cloud sync will retry when you reconnect.')}</p>
            </li>
            <li>
              <strong>{t('只测这一批', 'Test this set')}</strong>
              <p>{t('点「准备测验」，等发音加载好再点「开始测验」。听音拼写，按 Enter 提交。', 'Click Prepare Test. When the audio is ready, click Start Test. Listen, spell the word and press Enter.')}</p>
            </li>
          </ol> : <p>{t('这批词可能已在词库里。换个新词试试，或返回首页选择已有的词。', 'These words may already be in your library. Add a different word or return to your dashboard to choose a set.')}</p>
        ) : section === 'start' ? (
          <ol className="tour-steps">
            <li>
              <strong>{t('添加你想记的词', 'Add a word you want to learn')}</strong>
              {hasWords ? (
                <p>{t('挑一个新词，拼 3 遍，每遍按 Enter。遇到词形选择，可以点「只加当前」。填好中文释义，点「完成并保存」。', 'Type a new word 3 times, pressing Enter each time. If word forms appear, try Just this word. Save a Chinese meaning, then click Finish & Save.')}</p>
              ) : (
                <p>{t('比如输入 ', 'Try ')}<b lang="en">hello</b>{t('，共拼 3 遍，每遍按 Enter。选「感叹词」，填“你好”，保存释义后点「完成并保存」。', '. Spell it 3 times, pressing Enter each time. Choose Interjection, enter 你好 and save the meaning. Then click Finish & Save.')}</p>
              )}
            </li>
            <li>
              <strong>{t('用自己的词做听写', 'Test yourself on those words')}</strong>
              <p>{selectedCount
                ? t('点「测试已选」只练勾选的批次。听发音，拼出英文，按 Enter 提交。', 'Choose Test Selected for the sets you checked. Listen, spell and press Enter.')
                : t('点「快速测试」，拖动「测验范围」选这轮要练的词数。听发音，拼出英文，按 Enter 提交。', 'Open Quick Test and choose how many words to practise this round. Listen, spell and press Enter.')}</p>
            </li>
          </ol>
        ) : section === 'game' ? (
          <div className="tour-notes">
            <div><strong>{t('怪兽冲浪', 'Monster Surf')}</strong><p>{t('花 1 金币出海，用听写掌舵。拼对字母，带萌兽绕过海岛、收集海晶！', 'Set sail for 1 coin. Spell what you hear to steer around islands and collect Sea Crystals.')}</p></div>
            <div><strong>{t('九格连线', 'Puzzle Game')}</strong><p>{t('攒够 9 个带图词，选一格听发音，拼对就揭图。90 秒内能连成几条线？', 'Collect 9 picture words. Pick a tile, listen and spell to reveal its picture. How many lines can you make in 90 seconds?')}</p></div>
          </div>
        ) : section === 'planet' ? (
          <div className="tour-notes">
            <div><strong>{t('加新词、做测试，争取领地', 'Grow your share of the map')}</strong><p>{t('亲手添加新词，每天做测试，攒下学习分。你的分数占比越高，分到的领地就越多。', 'Earn learning points by adding new words and testing daily. A bigger share of the points means a bigger share of the land.')}</p></div>
            <div><strong>{t('去看看谁住在隔壁', 'Meet your neighbors')}</strong><p>{t('点日历上的「星球」展开地图，点亮点查看领主。有了自己的领地，还能向邻居发起挑战！', 'Choose Planet on the calendar and expand the map. Click a claimed dot to meet its owner. Once you have land, you can challenge them!')}</p></div>
          </div>
        ) : section === 'progress' ? (
          <>
            <div className="tour-options">{records.map(([key, cn, en], index) =>
              <button key={key} aria-pressed={record === index} onClick={() => setRecord(index)}>{t(cn, en)}</button>)}</div>
            <p aria-live="polite">{t(records[record][3], records[record][4])}</p>
            {recordKey === 'calendar' && <p className="tour-tip">{t('右上角用户名旁的绿色数字是待复习词数。点击用户名，选择「今日复习」再练一组。', 'The green number next to your username shows how many words are due. Click your username and choose Daily review.')}</p>}
          </>
        ) : (
          <>
            <div className="tour-options">
              <button aria-pressed={setting === 'profile'} onClick={() => setSetting(setting === 'profile' ? 'account' : 'profile')}>
                {setting === 'profile' ? t('收起个人面板', 'Hide profile') : t('预览个人面板', 'Preview profile')}
              </button>
              <button aria-pressed={setting === 'language'} onClick={() => {
                setSetting('language');
                previewLanguage(otherLanguage);
              }}>{previewLabel}</button>
            </div>
            <p aria-live="polite">{setting === 'language'
              ? t('在「个人信息」里切换界面语言。这里仅供预览，离开这一页就会恢复。', 'Switch languages in My profile. This preview resets when you leave this section.')
              : t('点击右上角的用户名，打开右侧个人信息面板。你可以换头像、切换语言、配置 LLM API，也能查看学习摘要的同步状态。', 'Click your username at the top right to open your profile. Change your avatar or language, set up the dialogue LLM API and check sync status.')}</p>
          </>
        )}

        {!batch && <nav className="tour-sections" aria-label={t('探索玩法', 'Explore features')}>
          {sections.map(([key, cn, en]) => <button key={key} aria-current={section === key ? 'step' : undefined}
            onClick={() => { setEmptyHint(false); setSection(key); }}>{t(cn, en)}</button>)}
        </nav>}
        <footer className="tour-footer">
          {section === 'start' && !batch ? <button onClick={() => setSection('game')}>{t('看看更多玩法', 'Explore features')} →</button>
            : <button onClick={() => batch ? finish('exit') : setSection('start')}>← {batch ? t('返回首页', 'Dashboard') : t('回到自助背词', 'How to play')}</button>}
          <button className="tour-primary" onClick={saved ? () => finish('test') : addWords}>{saved ? testLabel : addLabel} →</button>
        </footer>
      </section>

      {boxes.map((box, i) => {
        const action = spotlightAction(i);
        const style = { left: box.left, top: box.top, width: box.width, height: box.height };
        const step = target === 'start' ? i + 1 : saved ? 2 : undefined;
        const badge = step && <span className="tour-marker" aria-hidden="true">
          {step === 1 ? t('1  先添加', '1  Add words') : hasWords ? t('2  再测试', '2  Test yourself') : t('2  保存后测试', '2  Test after saving')}
        </span>;
        return action
          ? <button key={i} type="button" className="tour-ring" data-step={step} style={style} aria-label={action.label} onClick={action.click}>{badge}</button>
          : <div key={i} className="tour-ring" data-step={step} style={style}>{badge}</div>;
      })}
    </dialog>
  );
}

export function GuidedWordEntry({ repetitions, progress, hasWords, ready, unfinished, retry, onSave }: {
  repetitions: number;
  progress: number | null;
  hasWords: boolean;
  ready: boolean;
  unfinished: boolean;
  retry: boolean;
  onSave: () => void;
}) {
  const { isZh } = useLanguage();
  const t = (zh: string, en: string) => isZh ? zh : en;
  let prompt = hasWords
    ? t(`输入一个新词，每遍按 Enter，共拼 ${repetitions} 遍。`, `Type a new word ${repetitions} times. Press Enter each time.`)
    : t(`输入想记的英文（如 hello），每遍按 Enter，共拼 ${repetitions} 遍。`, `Type a word like hello ${repetitions} times. Press Enter each time.`);
  if (progress !== null) {
    const remaining = repetitions - progress;
    prompt = t(`再拼 ${remaining} 遍，每遍按 Enter。接着选词性、填中文释义。`,
      `Spell it ${remaining} more ${remaining === 1 ? 'time' : 'times'}. Press Enter each time, then add a Chinese meaning.`);
  } else if (ready) {
    prompt = unfinished
      ? t('先完成当前单词，或清空输入框再保存。', 'Finish this word or clear the input to save.')
      : t('可以继续加词，或保存这一批去测试。', 'Add another word or save to test this set.');
  }
  return (
    <div className="tour-coach" id="tour-coach">
      <strong>{t('① 先添加', '1 · Add words')}</strong>
      <span role="status">{prompt}</span>
      {ready && <button type="button" disabled={unfinished} onClick={onSave}>
        {retry ? t('重新保存', 'Retry save') : t('完成并保存', 'Finish & save')} →
      </button>}
    </div>
  );
}
