import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { playCompanionSound, playInteractionSound } from '../../utils/companionSound';
import { DailyCompanion } from '../../components/DailyCompanion';
import { useLocalMonsterDay } from '../../hooks/useLocalMonsterDay';
import type { Language } from '../../contexts/LanguageContext';
import { PlanetActivityInbox } from './PlanetActivityInbox';
import { PlanetUnlockNotice } from './PlanetUnlockNotice';
import type { ClaimMarker } from './planetConquest';
import { PlanetGlobe } from './PlanetGlobe';
import { PlanetOwnerLegend } from './PlanetOwnerLegend';
import { PlanetTerritoryRanking } from './PlanetTerritoryRanking';
import { CloudDuelPanel } from './CloudDuelPanel';
import type { SharedPlanet } from './useSharedPlanet';
import { planetCostToOpen } from './planetAllocation';
import { formatPlanetArea, getPlanetOwner, rankPlanetOwners } from './planetOwners';
import { mineHomeDot, planetDots } from './planetDots';
import { EFFORT_RULES } from './planetEffort';
import { acknowledgePlanetGrowth, answer, canAttack, gridLabel, invite, move, resetGame,
  normalizeWord, prompts, selectPlot, tally, unreadPlanetGrowth, type PlanetPlaySession, type Scenario } from './planetGame';
import './planet-detail.css';
import './planet-language.css';

interface PlanetDetailProps {
  isZh: boolean;
  onLanguageChange: (language: Language) => void;
  shared?: SharedPlanet;
  onSwitchMode?: () => void;
  onStudy?: () => void;
  rankingRequest?: number;
  weekdayPortraits?: readonly string[];
  active?: boolean;
  onClose?: () => void;
  planet: PlanetPlaySession;
}
const Icon = ({ name }: { name: string }) => <span className="material-symbols-outlined mp-icon" aria-hidden="true">{name}</span>;
const cloudErrors: Record<string, [string, string]> = {
  territory_changed: ['这颗领点刚刚易主，请刷新星图后重新点选。', 'This dot just changed hands. Refresh the map and pick again.'],
  stake_required: ['获得第一个领点后就能发起挑战。', 'Earn your first dot to stake in a challenge.'],
  player_busy: ['你或对方已有一场进行中的挑战。', 'You or your rival already has an active challenge.'],
  choose_rival_dot: ['请点选另一位玩家的领点。', 'Choose another player’s dot.'],
  invitation_unavailable: ['邀请状态已更新，请刷新星图查看。', 'This invitation has changed. Refresh the map to see its status.'],
};
function cloudMessage(code: string, isZh: boolean) {
  return (cloudErrors[code] ?? ['星图暂时无法同步。', 'The shared world could not sync.'])[isZh ? 0 : 1];
}
const initialView = { center: mineHomeDot, zoom: 1, reset: 0 };

export function PlanetDetail({ isZh, onLanguageChange, active = true, onClose, planet: [g, setGame], shared, onSwitchMode, onStudy, weekdayPortraits, rankingRequest = 0 }: PlanetDetailProps) {
  const t = (zh: string, en: string) => isZh ? zh : en;
  const weekday = useLocalMonsterDay();
  const [greeting, setGreeting] = useState({ weekday: -1, count: 0 });
  const greeted = greeting.weekday === weekday;
  const weekdayName = useMemo(
    () => new Intl.DateTimeFormat(isZh ? 'zh-CN' : 'en', { weekday: 'long' }).format(new Date()),
    [weekday, isZh],
  );
  const greetLabel = t(`和${weekdayName}的怪兽打招呼`, `Greet ${weekdayName}'s monster`);
  const viewer = shared?.userId ?? 'mine';
  const directory = shared?.directory;
  const owners = shared ? shared.owners : g.owners;
  const localClaims = useMemo(() => new Map(Object.entries(g.recentClaims ?? {})), [g.recentClaims]);
  const stage = shared ? 'map' : g.stage;
  const home = getPlanetOwner(viewer, directory).home ?? mineHomeDot;
  const [view, setView] = useState(() => ({ ...initialView, center: home }));
  const markers = useMemo(() => {
    if (!shared) return undefined;
    const ids = rankPlanetOwners(owners).map(player => player.id);
    if (directory?.has(viewer)) ids.unshift(viewer);
    return [...new Set(ids)];
  }, [owners, directory, viewer, !!shared]);
  const [response, setResponse] = useState('');
  const panelRef = useRef<HTMLElement>(null);
  const answerRef = useRef<HTMLInputElement>(null);
  const restore = useRef(false);
  const lastRanking = useRef(0);
  const openRanking = useCallback(() => {
    const ranking = panelRef.current?.querySelector<HTMLDetailsElement>('.mp-territory-ranking');
    if (!ranking) return false;
    ranking.open = true;
    ranking.querySelector('summary')?.focus({ preventScroll: true });
    return true;
  }, []);
  useLayoutEffect(() => {
    if (active && rankingRequest > lastRanking.current && openRanking()) lastRanking.current = rankingRequest;
  }, [rankingRequest, active, !!shared?.world, openRanking]);
  const [action, setAction] = useState<'expand' | 'challenge'>('expand');
  const globeArea = useRef<HTMLDivElement>(null);
  const announcedGrowth = useRef(0);
  const [growthRipple, setGrowthRipple] = useState<(ClaimMarker & { sequence: number; count: number })>();
  const settlingPractice = useRef(false);
  useEffect(() => {
    if (!growthRipple) return;
    const timer = window.setTimeout(() => setGrowthRipple(undefined), 4800);
    return () => window.clearTimeout(timer);
  }, [growthRipple]);
  const [growthCount, setGrowthCount] = useState(0);
  const showClaim = useCallback((claim: ClaimMarker & { sequence: number; count: number }) => {
    setGrowthCount(claim.count);
    setGrowthRipple({ ...claim, owner: viewer });
    setView(old => ({ ...old, center: claim.id, reset: old.reset + 1 }));
    playCompanionSound('territory');
  }, [viewer]);
  const focusAnswer = () => answerRef.current?.focus({ preventScroll: true });
  useLayoutEffect(() => {
    if (!active) return;
    if (stage === 'turn') focusAnswer();
    else if (restore.current) {
      const control = panelRef.current?.querySelector<HTMLElement>('button.mp-primary:not(:disabled), .mp-action-tabs [aria-selected=true]');
      control?.focus({ preventScroll: true });
    }
    restore.current = false;
  }, [active, stage, g.round]);

  useLayoutEffect(() => {
    if (!active) return;
    if (!shared && settlingPractice.current && stage === 'result') {
      settlingPractice.current = false;
      if (g.target && g.lastLit?.id === g.target && g.lastLit.kind === 'duel' && tally(g.stats) > tally(g.rivalStats)) {
        showClaim({ ...g.lastLit, count: 1 });
      }
    }
    if (stage !== 'map') return;
    const growth = shared ? shared.acknowledgeMap() : unreadPlanetGrowth(g);
    if (!growth || growth.sequence <= announcedGrowth.current) return;
    announcedGrowth.current = growth.sequence;
    showClaim(growth);
    if (!shared) setGame(old => acknowledgePlanetGrowth(old, growth.sequence));
  }, [active, g, setGame, stage, shared, showClaim]);

  useLayoutEffect(() => {
    if (!active || (stage !== 'map' && stage !== 'result')) {
      setGrowthCount(0);
      setGrowthRipple(undefined);
    }
  }, [active, stage]);

  const centerOn = (id: string, home = false) =>
    setView(old => ({ center: id, zoom: home ? 1 : old.zoom, reset: old.reset + 1 }));
  const changeZoom = (direction: number) => {
    setView(old => ({ ...old, zoom: Math.max(.7, Math.min(2.3, Math.round(old.zoom * 10 + direction * 2) / 10)) }));
    focusAnswer();
  };
  const onGlobeZoom = useCallback((zoom: number) => setView(old => old.zoom === zoom ? old : { ...old, zoom }), []);
  const pick = (id: string) => {
    if (stage === 'turn') { focusAnswer(); return; }
    const owner = owners.get(id);
    if (stage !== 'map' || !owner || owner === viewer) return;
    setAction('challenge');
    setGrowthCount(0);
    if (shared) {
      if (!shared.busy && shared.world) {
        playInteractionSound('select');
        void shared.run({ action: 'challenge', dot: id, expectedOwner: owner });
      }
      return;
    }
    restore.current = canAttack(g, id);
    playInteractionSound('select');
    setGame(old => {
      if (old.stage !== 'map' || old.owners.get(id) !== owner) return old;
      if (!canAttack(old, id)) return { ...old, notice: ['先通过学习获得一个可押的领点，就能发起挑战。', 'Earn a dot through learning before staking it in a challenge.'] };
      return invite(selectPlot(old, id));
    });
  };
  const reset = () => {
    restore.current = stage !== 'map';
    setGame(resetGame);
    setAction('expand');
    setGrowthCount(0);
    centerOn(mineHomeDot, true);
    setResponse('');
  };
  const advance = (action: Parameters<typeof move>[1]) => {
    restore.current = true;
    setGame(old => old.stage === g.stage && old.target === g.target ? move(old, action) : old);
    if (action === 'settle') {
      settlingPractice.current = true;
      if (tally(g.stats) <= tally(g.rivalStats)) {
        centerOn(tally(g.stats) < tally(g.rivalStats) ? g.stake! : g.target!);
        playCompanionSound('sparkle');
      }
    }
  };
  const submitAnswer = (event: React.FormEvent) => {
    event.preventDefault();
    if (!response.trim()) { focusAnswer(); return; }
    playCompanionSound(normalizeWord(response) === prompts[g.round].answer ? 'happy' : 'page');
    restore.current = true;
    setGame(old => old.stage === 'turn' && old.round === g.round && old.target === g.target ? answer(old, response) : old);
    setResponse('');
  };
  const actionButton = (label: string, fn: () => void, secondary = false, ownSound = false) =>
    <button type="button" className={secondary ? 'mp-secondary' : 'mp-primary'} onClick={fn} data-ui-sound={ownSound ? 'off' : undefined}>{label}{!secondary && <Icon name="arrow_forward" />}</button>;
  const head = (kicker: string, title: string) => <div className="mp-section-title"><small>{kicker}</small><h3>{title}</h3></div>;
  const rival = getPlanetOwner(g.opponent);
  const rivalName = t(rival.nameZh, rival.nameEn);
  const myProfile = getPlanetOwner('mine');
  const myName = t(myProfile.nameZh, myProfile.nameEn);
  const locateOwner = (id: string) => {
    const point = [...owners].find(([, player]) => player === id)?.[0] ?? getPlanetOwner(id, directory).home;
    if (!point) return;
    centerOn(point);
    globeArea.current?.querySelector('canvas')?.focus({ preventScroll: true });
  };
  const selectAction = (next: typeof action) => {
    setAction(next);
    setGrowthCount(0);
    if (!shared && g.notice) setGame(old => old.stage === 'map' ? { ...old, notice: undefined } : old);
  };
  const arrowTab = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const next = e.key === 'Home' ? 'expand' : e.key === 'End' ? 'challenge' : action === 'expand' ? 'challenge' : 'expand';
    selectAction(next);
    panelRef.current?.querySelector<HTMLElement>('#mp-tab-' + next)?.focus();
  };
  const totalLearning = shared ? shared.world?.totalLearning ?? 0 : Object.values(g.scores).reduce((sum, score) => sum + score, 0);
  const myScore = shared ? shared.world?.players.find(player => player.id === viewer)?.learningScore ?? 0 : g.scores[viewer] ?? 0;
  const myScoreShare = totalLearning ? (myScore * 100 / totalLearning).toFixed(2) + '%' : '0.00%';
  const liveDuel = shared?.world?.duel;
  const activeDuel = liveDuel && (liveDuel.status === 'invited' || liveDuel.status === 'accepted') ? liveDuel : undefined;
  const delta = tally(g.stats) - tally(g.rivalStats);
  const day = ['invite', 'booked'].includes(stage) ? 0 : stage === 'result' ? 2 : 1;
  const statText = (s: typeof g.stats) => t(`${s.attempted} 题提交 · ${s.correct} 题独立答对 · ${s.starred} 个标星词`, `${s.attempted} submitted · ${s.correct} correct · ${s.starred} starred`);
  const duelPlots = <dl className="mp-stakes">
    <div><dt><i className="mp-dot mp-mine" />{t('我的押点', 'My stake')}</dt><dd>{gridLabel(g.stake)}</dd></div>
    <div><dt><i className="mp-dot" style={{backgroundColor: rival.color}} />{t(`${rivalName}的押点`, `${rivalName}’s stake`)}</dt><dd>{gridLabel(g.target)}</dd></div>
  </dl>;

  return <div className="mp-detail" lang={isZh ? 'zh-CN' : 'en'}>
    <header className="mp-bar">
      <div className="mp-brand"><button type="button" className="mp-weekday-monster" aria-label={greetLabel} title={greetLabel} data-ui-sound="off"
        onClick={() => {
          setGreeting(previous => ({ weekday, count: previous.weekday === weekday ? previous.count + 1 : 1 }));
          playCompanionSound('hello', weekday);
          if (stage === 'turn') focusAnswer();
        }}>
        <DailyCompanion day={weekday} imageSrc={weekdayPortraits?.[weekday]} pose="welcome" size={54} cue={greeting.count} still={!active || !greeted} />
      </button><div>
        <h2 id="monster-planet-detail-title">{t('怪兽星球', 'Monster Planet')}</h2>
        <p aria-live="polite">{greeted ? (greeting.count % 2 ? t('嗨，一起点亮大陆吧！', 'Hi! Let’s light up the land!') : t('一起点亮下一点！', 'Let’s light the next dot!')) : t('点亮地球', 'Light up the world')}</p>
      </div></div>
      <div className="mp-bar-tools">{shared && <PlanetActivityInbox shared={shared} isZh={isZh} active={active} placement="detail" onRanking={openRanking} />}<span className="mp-demo-tag"><i />{shared ? t('共享星图', 'Shared world') : t('本地试玩 · 示例玩家', 'Local demo · sample players')}</span>
        <div className="mp-language" role="group" aria-label={t('界面语言', 'Interface language')}>
          {(['zh', 'en'] as const).map(language => {
            const chinese = language === 'zh';
            const label = chinese ? '中文' : 'English';
            return <button key={language} type="button" lang={chinese ? 'zh-CN' : 'en'}
              aria-label={label} title={label} aria-pressed={chinese === isZh}
              onClick={() => { onLanguageChange(language); if (stage === 'turn') focusAnswer(); }}>
              {chinese ? '中' : 'EN'}
            </button>;
          })}
        </div>
        {!shared && <button type="button" className="mp-tool" onClick={reset} title={t('重置对练', 'Reset practice')}><Icon name="refresh" /><span>{t('重置对练', 'Reset practice')}</span></button>}
        {!shared && onSwitchMode && <button type="button" className="mp-tool" onClick={onSwitchMode}>{t('返回共享星图', 'Shared world')}</button>}
        {onClose && <button type="button" className="mp-icon-button mp-close" autoFocus onClick={onClose} aria-label={t('关闭星球', 'Close planet')}><Icon name="close" /></button>}
      </div>
    </header>
    <div className="mp-body">
      <section className="mp-atlas" data-celebrating={!!growthRipple || undefined} aria-label={t('可旋转的三维像素星球', 'Rotatable 3D pixel planet')}>
        <div className="mp-atlas-top"><h3>{t('大陆星图', 'Continental atlas')}</h3>
          <div className="mp-view-tools">
            <button type="button" className="mp-home" onClick={() => { centerOn(home, true); focusAnswer(); }} title={t('定位我的领地', 'Locate my land')} aria-label={t('定位我的领地', 'Locate my land')}><Icon name="gps_fixed" /></button>
            <button type="button" disabled={view.zoom <= .7} onClick={() => changeZoom(-1)} aria-label={t('缩小星球', 'Zoom out')}>−</button>
            <span>{Math.round(view.zoom * 100)}%</span>
            <button type="button" disabled={view.zoom >= 2.3} onClick={() => changeZoom(1)} aria-label={t('放大星球', 'Zoom in')}>+</button>
          </div></div>
        <div className="mp-globe-area" ref={globeArea} data-ui-sound="off" onPointerUp={event => { if (stage === 'turn' && event.target instanceof HTMLCanvasElement) focusAnswer(); }}>
          <PlanetGlobe recentClaims={shared ? shared.recentClaims : localClaims}
            profileStats={shared?.profileStats} practiceScores={!shared ? g.scores : undefined}
            onProfileDismiss={stage === 'turn' ? focusAnswer : undefined}
            challengeViewer={stage === 'map' && !activeDuel && !shared?.busy && [...owners.values()].includes(viewer) ? viewer : undefined}
            active={active} isZh={isZh} owners={owners} directory={directory} homeMarkers={markers} selected={stage === 'map' ? undefined : g.selected} stake={shared ? activeDuel?.stake : stage === 'map' ? undefined : g.stake}
            target={shared ? activeDuel?.target : stage === 'map' ? undefined : g.target} lastLit={growthRipple} onPick={pick} view={view} onZoomChange={onGlobeZoom} />
        </div>
        {growthRipple && <PlanetUnlockNotice key={growthRipple.sequence} dot={growthRipple.id} count={growthRipple.count} isZh={isZh} />}
        <div className="mp-atlas-bottom">
          <PlanetOwnerLegend owners={owners} directory={directory} isZh={isZh} onSelectOwner={stage === 'map' ? locateOwner : undefined} />
          <div className="mp-atlas-guide"><span><i className="mp-recent-key" />{t('金环 · 24 小时内新领地', 'Gold ring · claimed in the last 24h')}</span><span><i className="mp-dot mp-neutral" />{t('无主大陆', 'Vacant land')}</span><p>{t('拖动旋转 · 滚轮缩放 · 点选领地查看领主', 'Drag to rotate · Scroll to zoom · Click a dot to inspect its lord')}</p></div>
        </div>
      </section>
      <section className="mp-sidebar" ref={panelRef} aria-label={t('领地行动', 'Territory actions')}>
        {(!shared || shared.world) && <PlanetTerritoryRanking viewerId={viewer} key={stage} owners={owners} directory={directory} isZh={isZh} />}
        <div className="mp-console">
        {shared && !shared.world && <div className="mp-map-actions">
          <h3>{shared.error ? t('共享星图暂时无法连接', 'Shared world unavailable') : t('正在同步共享星图…', 'Syncing the shared world…')}</h3>
          {shared.error && <div className="mp-actions">
            <button type="button" className="mp-primary" disabled={shared.busy} onClick={() => void shared.run()}>{t('重新连接', 'Reconnect')}</button>
            <button type="button" className="mp-secondary" onClick={onSwitchMode}>{t('进入本地试玩', 'Open local practice')}</button>
          </div>}
        </div>}
        {shared?.world && liveDuel && onStudy && <CloudDuelPanel key={liveDuel.id} world={shared.world} isZh={isZh}
          busy={shared.busy} onCommand={command => void shared.run(command)} onStudy={onStudy} />}

        {stage !== 'map' && <ol className="mp-timeline" aria-label={t('决斗时间线', 'Duel timeline')}>
          {[t('今日 · 邀请', 'Today · invite'), t('次日 · 任务', 'Day 2 · tasks'), t('第三日 · 结算', 'Day 3 · result')].map((item, i) => <li key={i} aria-current={day === i ? 'step' : undefined} className={day > i ? 'mp-done' : ''}>{item}</li>)}</ol>}
        {stage === 'map' && (!shared || shared.world) && <section className="mp-map-actions" aria-labelledby="mp-actions-title">
          <h3 id="mp-actions-title">{t('扩张你的领地！', 'Expand your territory!')}</h3>
          <div className="mp-exploration">
            <div><span>{t('星球开拓进度', 'World exploration')}</span> {owners.size} / {planetDots.size}
              <strong>{formatPlanetArea(owners.size)}</strong>
            </div>
            <div aria-hidden="true"><i style={{ width: (100 * owners.size / planetDots.size) + '%' }} /></div>
          </div>
          <div className="mp-action-tabs" role="tablist" aria-labelledby="mp-actions-title">
            {(['expand', 'challenge'] as const).map(mode => <button key={mode} type="button" role="tab"
              id={'mp-tab-' + mode} aria-controls={'mp-panel-' + mode} aria-selected={action === mode}
              tabIndex={action === mode ? 0 : -1} onKeyDown={arrowTab} onClick={() => selectAction(mode)}>
              <Icon name={mode === 'expand' ? 'grid_view' : 'military_tech'} />
              {mode === 'expand' ? t('开拓新领地', 'Explore new land') : t('挑战其它玩家', 'Challenge players')}
            </button>)}
          </div>
          <div id="mp-panel-expand" className="mp-action-panel" role="tabpanel" aria-labelledby="mp-tab-expand" hidden={action !== 'expand'}>
            <p>{t('亲手添加新词，坚持每日测试，和大家一起点亮大陆。你的学习分占全服的份额越高，分到的领地越多。星球满图后，依然可以靠学习扩大版图。', 'Add words and test yourself to open land together. Your share of the planet’s learning score determines your share of that land. You can still gain ground when the planet is full.')}</p>
            <details className="mp-rules">
              <summary><Icon name="info" />{t('了解更多', 'Learn more')}</summary>
              <p className="mp-world-share">{t(`我的学习分占全服 ${myScoreShare}。`, `Your share of all learning points is ${myScoreShare}.`)}</p>
              <ul>
                <li>{t('注册并手动保存过新词的账号参与分配。新老玩家使用相同的学习计分规则。', 'Registered players qualify by manually saving a word. The same learning rules apply to new and existing players.')}</li>
                <li>{t(`每天前 ${EFFORT_RULES.dailyNewWordLimit} 个手动添加的新词各 +${EFFORT_RULES.newWord}，同词终身只计一次。`, `Earn +${EFFORT_RULES.newWord} for each of your first ${EFFORT_RULES.dailyNewWordLimit} manually added new words daily. Each word counts once in your lifetime.`)}</li>
                <li>{t(`每天前 ${EFFORT_RULES.dailyReviewLimit} 个不同测试词，提交首答 +${EFFORT_RULES.firstReview}，首答无提示且正确再 +${EFFORT_RULES.independentBonus}。`, `Earn +${EFFORT_RULES.firstReview} for the first attempt at up to ${EFFORT_RULES.dailyReviewLimit} distinct words daily. An unaided correct first answer adds +${EFFORT_RULES.independentBonus}.`)}</li>
                <li>{t(`一天新增 ${EFFORT_RULES.activeDayAdditions} 词或测试 ${EFFORT_RULES.activeDayReviews} 词，记 1 个有效日。累计每 ${EFFORT_RULES.milestoneDays} 个有效日 +${EFFORT_RULES.milestoneBonus}。按北京时间计日。`, `Add ${EFFORT_RULES.activeDayAdditions} words or test ${EFFORT_RULES.activeDayReviews} words in a day. Every ${EFFORT_RULES.milestoneDays} qualifying days earn +${EFFORT_RULES.milestoneBonus}. Days use Beijing time.`)}</li>
                <li>{t(`全服开荒成本从第一个点的 12 分线性升至最后一个点的 24 分，累计 ${planetCostToOpen(planetDots.size).toLocaleString('en-US')} 分时满图。已开拓的点始终按玩家学习分的比例分配，再结算决斗战果。`, `Each new dot costs progressively more, from 12 to 24 global points. All land opens at ${planetCostToOpen(planetDots.size).toLocaleString('en-US')} points. Open land is always divided by learning-score share, then adjusted for duels.`)}</li>
                <li>{t('获胜会从对方转入一个领点。可兑现的历史战果按先后顺序结算，领点数最低为零。家园旗帜只标记位置。', 'A win transfers one dot from your rival. Past results settle in order when the losing player has a dot available. Home flags are landmarks.')}</li>
              </ul>
            </details>
          </div>
          <div id="mp-panel-challenge" className="mp-action-panel" role="tabpanel" aria-labelledby="mp-tab-challenge" hidden={action !== 'challenge'}>
            <p>{t('点选其他玩家的彩色领点，在领主档案内发起挑战。系统会自动为你选取一个领点作押。', 'Click a rival’s colored dot, then challenge them from their profile. One of your dots is automatically selected as your stake.')}</p>
            <p>{t('双方各押一个领点。对方应战后，次日比拼三回合单词任务。总分高者赢得对方押点，平局则各自保留。', 'Each player stakes one dot. Once your rival accepts, play three word rounds the next day. The higher total wins the other dot. On a tie, both players keep their land.')}</p>
          </div>
        </section>}
        {(stage === 'invite' || stage === 'booked') && <>
          {head(t('挑战日', 'Challenge day'), stage === 'invite' ? t(`等待${rivalName}应战`, `Awaiting ${rivalName}`) : t('双方已应战', 'Challenge accepted'))}
          <p className="mp-copy">{stage === 'invite' ? t(`你已押上一点领地。${rivalName}可以接受或婉拒这场邀请。`, `You offered one dot. ${rivalName} can accept or decline.`) : t('双方押点已锁定。明天各完成三回合单词任务，得分较高者赢得对方押点。', 'Both dots are locked. Tomorrow, the higher score across three word rounds wins the opposing stake.')}</p>
          {duelPlots}
          {stage === 'booked' && <label className="mp-select-row">{t('对手模拟成绩', 'Simulated opponent')}<select value={g.scenario} onChange={e => { const scenario = e.target.value as Scenario; setGame(old => ({ ...old, scenario })); }}>
            <option value="normal">{t('常规 · 79 分', 'Normal · 79 pts')}</option><option value="match">{t('与我同分', 'Match my score')}</option><option value="tough">{t('强敌 · 100 分', 'Expert · 100 pts')}</option></select></label>}
          <div className="mp-actions">{stage === 'invite' ? <>{actionButton(t(`模拟${rivalName}接受`, `Simulate ${rivalName} accepting`), () => advance('accept'))}{actionButton(t('模拟婉拒', 'Decline'), () => advance('decline'), true)}</> :
            actionButton(t('模拟进入次日', 'Advance to tomorrow'), () => advance('tomorrow'))}</div>
        </>}
        {stage === 'ready' && <>
          {head(t('任务日', 'Task day'), t('三回合单词决斗', 'Three-round word duel'))}
          <p className="mp-copy">{t('每回合 5 个不同词。试玩已准备好前 4 题的示例作答，第 5 题由你输入。', 'Each round has five different words. The demo provides four sample responses. You answer the fifth.')}</p>
          <div className="mp-rule-box"><strong>{t('当日任务计分', 'Daily task scoring')}</strong><p>{t('每题提交 +2，独立答对再 +4。答对标星词再 +5，最多两个。标星词来自手动新词或到期复习词。', 'Each submission earns +2, with +4 for a correct independent answer. Up to two starred words from new additions or due reviews earn another +5 each.')}</p></div>
          <div className="mp-actions">{actionButton(t('开始第 1 回合', 'Start round 1'), () => advance('start'))}{actionButton(t('模拟双方缺席', 'Skip both players'), () => advance('absent'), true)}</div>
        </>}
        {stage === 'turn' && <>
          {head(t(`任务日 · 第 ${g.round + 1} / 3 回合`, `Task day · Round ${g.round + 1} / 3`), t(`与${rivalName}的单词决斗`, `Word duel with ${rivalName}`))}
          <p className="mp-copy">{t('本回合已有 4 题示例作答，其中 3 题独立答对。', 'Four sample answers are included this round, with three correct.')}</p>
          <div className="mp-question"><small>{t(`第 ${g.round * 5 + 5} / 15 题`, `Word ${g.round * 5 + 5} / 15`)}{prompts[g.round].starred && t(' · 标星词', ' · Starred')}</small><strong>{isZh ? prompts[g.round].zh : prompts[g.round].en}</strong></div>
          <form className="mp-answer-form" onSubmit={submitAnswer} data-ui-sound="off"><label htmlFor="mp-answer">{t('输入对应的英文单词', 'Type the English word')}</label>
            <div className="mp-input-row"><input ref={answerRef} id="mp-answer" value={response} onChange={e => setResponse(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} required placeholder={t('英文拼写', 'English spelling')} /><button type="submit" className="mp-primary" data-ui-sound="off">{t('提交答案', 'Submit')}</button></div>
          </form>
          <p className="mp-note">{t('当前', 'Score')} <b>{tally(g.stats)}</b> · {statText(g.stats)}</p>
        </>}
        {(stage === 'score' || stage === 'result') && <>
          {head(stage === 'score' ? t('任务日 · 三回合结束', 'Task day · complete') : t('结算日', 'Settlement day'), stage === 'score' ? t('当日任务已封账', 'Daily scores locked') :
            delta > 0 ? t(`${myName}赢得押点`, `${myName} wins`) : delta < 0 ? t(`${rivalName}赢得押点`, `${rivalName} wins`) : !g.stats.attempted ? t('双方缺席，领地保留', 'No contest') : t('双方同分，领地保留', 'Draw · land retained'))}
          <div className="mp-results">{[g.stats, g.rivalStats].map((s, i) => <div key={i}><div><span><i className="mp-dot" style={{backgroundColor: i ? rival.color : myProfile.color}} />{i ? rivalName : t(`${myName} · 我`, `${myName} · me`)}</span><small>{statText(s)}</small></div><strong style={{color: i ? rival.color : myProfile.color}}>{tally(s)}</strong></div>)}</div>
          <p className="mp-copy">{stage === 'score' ? t('双方得分已锁定，第三日按成绩结算押地。', 'Both scores are locked. The two staked dots settle on day three.') :
            delta > 0 ? t(`${gridLabel(g.target)} 已成为你的领地。`, `${gridLabel(g.target)} is now yours.`) :
            delta < 0 ? t(`${gridLabel(g.stake)} 已归${rivalName}。`, `${rivalName} claimed ${gridLabel(g.stake)}.`) : t('双方各自保留押点。', 'Both players keep their own dots.')}</p>
          <div className="mp-actions">{stage === 'score' ? actionButton(t('模拟第三日结算', 'Settle on day three'), () => advance('settle'), false, true) :
            <>{actionButton(t('返回星图', 'Return to map'), () => advance('return'))}{actionButton(t('重置对练', 'Reset practice'), reset, true)}</>}</div>
        </>}
        <p className="mp-notice" role="status" aria-live="polite">{(shared ? (shared.error && shared.world ? cloudMessage(shared.error, isZh) : undefined) : g.notice?.[isZh ? 0 : 1]) ?? (growthCount > 0 ? t(`你的领地增加了 ${growthCount} 个新点。`, `Your territory gained ${growthCount} new ${growthCount === 1 ? 'dot' : 'dots'}!`) : '')}</p>
        {shared?.world && shared.error && <button type="button" className="mp-secondary" disabled={shared.busy} onClick={() => void shared.run()}>{t('刷新星图', 'Refresh map')}</button>}
        </div>
      </section>
    </div>
  </div>;
}
