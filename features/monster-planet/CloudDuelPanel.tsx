import { useEffect, useRef } from 'react';
import type { CloudPlanetSnapshot, PlanetCommand } from './planetCloudTypes';
import './cloud-duel-panel.css';

interface CloudDuelPanelProps {
  world: CloudPlanetSnapshot;
  busy: boolean;
  isZh: boolean;
  onCommand: (command: PlanetCommand) => void;
  onStudy: () => void;
}

export function CloudDuelPanel({ world, busy, isZh, onCommand, onStudy }: CloudDuelPanelProps) {
  const duel = world.duel;
  const heading = useRef<HTMLHeadingElement>(null);
  const lastAction = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const button = lastAction.current;
    if (busy || !button) return;
    lastAction.current = null;
    if (document.activeElement === document.body) {
      (button.isConnected ? button : heading.current)?.focus({ preventScroll: true });
    }
  }, [busy, duel?.id, duel?.status]);

  if (!duel || (duel.attacker !== world.viewerId && duel.defender !== world.viewerId)) return null;
  const t = (zh: string, en: string) => isZh ? zh : en;
  const attacking = duel.attacker === world.viewerId;
  const peerId = attacking ? duel.defender : duel.attacker;
  const rival = world.players.find(player => player.id === peerId)?.name ?? '#' + peerId.slice(0, 8);
  const myStake = attacking ? duel.stake : duel.target;
  const rivalStake = attacking ? duel.target : duel.stake;
  const taskToday = duel.status === 'accepted' && world.day === duel.taskDay;
  const showScores = duel.status === 'settled' || (duel.status === 'accepted' && world.day >= duel.taskDay);
  let title: string, copy: string;
  switch (duel.status) {
    case 'invited':
      title = attacking ? t(`等待${rival}应战`, `Waiting for ${rival}`) : t(`${rival}向你发起挑战`, `${rival} challenges you`);
      copy = attacking ? t('邀请已送达。对方可以在北京时间今天结束前应战。', 'Your rival has until midnight Beijing time to accept.')
        : t('双方各押一个领点。今天应战，明天用普通单词测试的成绩决胜。', 'Stake one dot each. Accept today, then compete in regular word tests tomorrow.');
      break;
    case 'accepted':
      if (world.day < duel.taskDay) {
        title = t(`已约战${rival}`, `Duel with ${rival} confirmed`);
        copy = t('双方已应战。任务日开始后，普通单词测试会自动计入对决。', 'Both players have accepted. Regular word tests will count on the task date.');
      } else if (taskToday) {
        title = t(`与${rival}的任务日`, `Task day against ${rival}`);
        copy = t('在普通测试中作答，并在北京时间今天结束前同步。前 15 个不同词按每 5 词一回合计分。', 'Take regular word tests and sync before midnight Beijing time. Your first 15 distinct words count in three rounds of five.');
      } else {
        title = t('任务日已结束', 'Task day complete');
        copy = t('双方已交卷，等待押点结算。', 'The task day has closed. The stakes are awaiting settlement.');
      }
      break;
    case 'settled':
      if (!duel.winner) {
        title = t('平局，各自保地', 'Draw · both keep their land');
        copy = t(`你和${rival}的总分相同，双方各自保留押点。`, `You and ${rival} finished level. Both players keep their staked dots.`);
      } else if (duel.winner === world.viewerId) {
        title = t('你赢得了对方的押点', 'You won the opposing dot');
        copy = t(`${rivalStake} 在这场决斗中归你所有。`, `You claimed ${rivalStake} from ${rival} in this duel.`);
      } else {
        title = t(`${rival}赢得了押点`, `${rival} won the stake`);
        copy = t(`你的押点 ${myStake} 在这场决斗中转给了${rival}。`, `Your staked dot ${myStake} went to ${rival} in this duel.`);
      }
      break;
    case 'declined':
      title = t('邀请已婉拒', 'Invitation declined');
      copy = attacking ? t(`${rival}婉拒了这场对决，双方保留押点。`, `${rival} declined. Both players kept their dots.`)
        : t(`你婉拒了${rival}的挑战，双方保留押点。`, `You declined the challenge from ${rival}. Both players kept their dots.`);
      break;
    case 'expired':
      title = t('邀请已过期', 'Invitation expired');
      copy = t('应战期限已过，本次邀请已关闭。', 'The invitation closed at the acceptance deadline.');
      break;
    case 'void':
      title = t('押点已换手', 'Stake changed hands');
      copy = t('领地配额更新后，原押点已换手。这场对决已取消。', 'A staked dot changed hands when land shares were updated. This duel was canceled.');
      break;
  }
  return <section className="mp-cloud-duel" aria-label={t('领地对决', 'Territory duel')} aria-busy={busy}>
    <div className="mp-section-title">
      <small>{t('领地对决', 'Territory duel')}</small>
      <h3 ref={heading} tabIndex={-1}>{title}</h3>
    </div>
    <p className="mp-copy">{copy}</p>
    {(duel.status === 'accepted' || duel.status === 'invited') && <>
      <p className="mp-duel-date">{t('任务日（北京时间）', 'Task date (Beijing time)')} <time dateTime={duel.taskDay}>{duel.taskDay}</time></p>
      <dl className="mp-stakes">
        <div><dt>{t('我的押点', 'My stake')}</dt><dd>{myStake}</dd></div>
        <div><dt>{t(`${rival}的押点`, `${rival}’s stake`)}</dt><dd>{rivalStake}</dd></div>
      </dl>
    </>}
    {showScores && <dl className="mp-cloud-scores" aria-label={t('决斗比分', 'Duel scores')}>
      <div><dt>{t('我的得分', 'My score')}</dt><dd>{attacking ? duel.attackerScore : duel.defenderScore}</dd></div>
      <div><dt>{rival}</dt><dd>{attacking ? duel.defenderScore : duel.attackerScore}</dd></div>
    </dl>}
    {duel.status === 'invited' && !attacking && <div className="mp-actions">
      {(['accept', 'decline'] as const).map(action => <button key={action} className={action === 'accept' ? 'mp-primary' : 'mp-secondary'}
        type="button" disabled={busy} onClick={event => {
          lastAction.current = event.currentTarget;
          onCommand({ action, duelId: duel.id });
        }}>{action === 'accept' ? t('接受挑战', 'Accept challenge') : t('婉拒', 'Decline')}</button>)}
    </div>}
    {taskToday && <details className="mp-duel-rules">
      <summary>{t('对决如何计分', 'How the duel is scored')}</summary>
      <p className="mp-copy">{t('每个不同词的首次作答得 2 分，独立答对再得 4 分。第 5 和第 15 个词独立答对各加 5 分。满分 100，同分各自保留押点。', 'Earn 2 points for each first attempt, plus 4 for an independent correct answer. Independently solving words 5 and 15 adds another 5 points each. A perfect score is 100. Both players keep their dots on a tie.')}</p>
    </details>}
    {taskToday && <div className="mp-actions"><button type="button" className="mp-primary" onClick={onStudy}>
      {t('去做单词测试', 'Take a word test')} <span className="material-symbols-outlined mp-icon" aria-hidden="true">arrow_forward</span>
    </button></div>}
  </section>;
}
