import type { Dispatch, SetStateAction } from 'react';
import { recentClaimWindow } from './planetClaimHistory.ts';
import { growthClaim, type ClaimMarker } from './planetConquest.ts';
import { mineHomeDot, nearestPlanetDot, planetDots } from './planetDots.ts';
import { createPlanetEffort, creditPlanetReview, normalizeStudyWord, type PlanetEffort } from './planetEffort.ts';
import { getPlanetOwner, initialPlanetOwners, initialPlanetScores, type PlanetOwnerMap } from './planetOwners.ts';

import { getPlanetAllocation, placePlanetTerritories, type PlanetScores, type PlanetTransfer } from './planetAllocation.ts';

export type Stage = 'map' | 'invite' | 'booked' | 'ready' | 'turn' | 'score' | 'result';
export type Scenario = 'normal' | 'match' | 'tough';
type Stats = { attempted: number; correct: number; starred: number };
type Notice = [zh: string, en: string];
interface GrowthMarker extends ClaimMarker { id: string; sequence: number }
export interface PlanetGame {
  owners: PlanetOwnerMap;
  effort: PlanetEffort;
  /** Lifetime learning scores of eligible players, including study credited in this snapshot. */
  scores: PlanetScores;
  transfers: readonly PlanetTransfer[];
  creditedEffort: number;
  lastLit?: { id: string; sequence: number; kind?: 'growth' | 'duel'; count?: number };
  lastGrowth?: GrowthMarker;
  recentClaims?: Record<string, number>;
  lastSeenGrowthSequence: number;
  selected: string;
  opponent: string;
  stake?: string;
  target?: string;
  stage: Stage;
  round: number;
  stats: Stats;
  rivalStats: Stats;
  reviewGrowth: number;
  scenario: Scenario;
  notice?: Notice;
}
export type PlanetPlaySession = [PlanetGame, Dispatch<SetStateAction<PlanetGame>>];
const emptyStats = (): Stats => ({ attempted: 0, correct: 0, starred: 0 });
export const prompts = [
  { zh: '海岸', en: 'The edge of land beside the sea', answer: 'coast', starred: false },
  { zh: '岛屿', en: 'Land surrounded by water', answer: 'island', starred: false },
  { zh: '灯塔', en: 'A tower that guides ships with light', answer: 'lighthouse', starred: true },
];
export const tally = ({ attempted, correct, starred }: Stats) => attempted * 2 + correct * 4 + starred * 5;
export const gridLabel = (id?: string) => id && planetDots.has(id) ? id : '—';
export const normalizeWord = normalizeStudyWord;
/** Growth has its own sequence so a later duel cannot replace an unseen study reward. */
export function unreadPlanetGrowth(g: PlanetGame): (GrowthMarker & { count: number }) | undefined {
  if (!g.lastGrowth) return;
  const count = g.lastGrowth.sequence - g.lastSeenGrowthSequence;
  if (count > 0) return { ...g.lastGrowth, count };
}

export function acknowledgePlanetGrowth(g: PlanetGame, sequence: number): PlanetGame {
  if (!g.lastGrowth || !Number.isSafeInteger(sequence) || sequence <= g.lastSeenGrowthSequence ||
      sequence > g.lastGrowth.sequence) return g;
  return { ...g, lastSeenGrowthSequence: sequence };
}

export function newGame(): PlanetGame {
  return {
    owners: initialPlanetOwners, scores: initialPlanetScores, transfers: [], creditedEffort: 0,
    selected: mineHomeDot, opponent: 'rival', effort: createPlanetEffort(), lastSeenGrowthSequence: 0,
    reviewGrowth: 0, stage: 'map', round: 0, stats: emptyStats(), rivalStats: emptyStats(), scenario: 'normal',
  };
}
export function resetGame(g: PlanetGame): PlanetGame {
  return { ...g, selected: mineHomeDot, opponent: 'rival', stage: 'map', round: 0,
    target: undefined, stake: undefined, notice: undefined, stats: emptyStats(), rivalStats: emptyStats(),
    reviewGrowth: 0, scenario: 'normal' };
}

function hasActiveStakes(g: PlanetGame) {
  return g.stage !== 'map' && g.stage !== 'result';
}

function cancelStaleDuel(g: PlanetGame): PlanetGame {
  return { ...resetGame(g), notice: [
    '领地配额已更新，押点已换手。本场挑战取消，双方保留各自的学习分。',
    'A staked dot changed hands during reapportionment. The duel was canceled. Both players keep their learning scores.',
  ] };
}

/** Record accepted study exactly once, then apportion the whole board from one score snapshot. */
export function applyPlanetGrowth(g: PlanetGame, announce = true): PlanetGame {
  const delta = g.effort.total - g.creditedEffort;
  // The current player accrues scores only after their first verified manual addition.
  // While ineligible their effort stays in the learning ledger for that first admission.
  const mineEligible = Object.hasOwn(g.scores, 'mine') || g.effort.learnedWords.length > 0;
  const credited = mineEligible && (delta > 0 || !Object.hasOwn(g.scores, 'mine'))
    ? { ...g, creditedEffort: g.effort.total, scores: { ...g.scores, mine: (g.scores.mine ?? 0) + Math.max(0, delta) } }
    : g;
  const { quotas } = getPlanetAllocation(credited.scores, credited.transfers);
  const prefer = new Map<string, string>();
  if (hasActiveStakes(credited) && stakesIntact(credited)) {
    prefer.set(credited.target!, credited.opponent);
    prefer.set(credited.stake!, 'mine');
  }
  const owners = placePlanetTerritories(credited.owners, quotas, { prefer });
  let settled = owners === credited.owners ? credited : { ...credited, owners };
  if (hasActiveStakes(settled) && !stakesIntact(settled)) settled = cancelStaleDuel(settled);
  if (settled.lastGrowth && owners.get(settled.lastGrowth.id) !== 'mine' &&
      settled.lastSeenGrowthSequence < settled.lastGrowth.sequence) {
    // Do not send the player to a dot that has since become another player's land.
    settled = { ...settled, lastSeenGrowthSequence: settled.lastGrowth.sequence };
  }
  if (!announce || owners === credited.owners) return settled;

  const now = Date.now();
  const recentClaims: Record<string, number> = {};
  for (const [dot, owner] of owners) {
    const acquiredAt = credited.owners.get(dot) === owner ? credited.recentClaims?.[dot] : now;
    if (acquiredAt && acquiredAt > now - recentClaimWindow) recentClaims[dot] = acquiredAt;
  }
  settled = { ...settled, recentClaims };

  const heldByMe = (map: PlanetOwnerMap) => new Set([...map].filter(([, player]) => player === 'mine').map(([id]) => id));
  const claim = growthClaim(heldByMe(credited.owners), heldByMe(owners), mineHomeDot);
  if (!claim) return settled;
  const count = claim.dots.length;
  return { ...settled,
    lastGrowth: { ...claim, sequence: (settled.lastGrowth?.sequence ?? 0) + count },
    lastLit: { id: claim.id, sequence: (settled.lastLit?.sequence ?? 0) + count, kind: 'growth', count } };
}

export function stakesFor(g: PlanetGame, target: string): string[] {
  const dot = planetDots.get(target);
  if (!dot) return [];
  const score = (id: string) => {
    const p = planetDots.get(id)!;
    return dot.x * p.x + dot.y * p.y + dot.z * p.z;
  };
  return [...g.owners].filter(([, owner]) => owner === 'mine')
    .map(([id]) => id).sort((a, b) => score(b) - score(a) || a.localeCompare(b));
}
export function canAttack(g: PlanetGame, id: string): boolean {
  const owner = g.owners.get(id);
  return !!owner && owner !== 'mine' && [...g.owners.values()].includes('mine');
}
export function nextPlot(g: PlanetGame, check: (g: PlanetGame, id: string) => boolean): string | undefined {
  const options = [...planetDots.keys()].filter(id => check(g, id));
  if (!options.length) return;
  const current = options.indexOf(g.selected);
  return current >= 0 ? options[(current + 1) % options.length] :
    nearestPlanetDot(g.selected, id => check(g, id)) ?? options[0];
}
export function selectPlot(g: PlanetGame, id?: string): PlanetGame {
  if (g.stage !== 'map') return g;
  if (!id || !planetDots.has(id)) return { ...g, notice: ['请点选一个陆地圆点。', 'Select a land dot.'] };
  if (g.target && g.owners.get(id) === 'mine')
    return { ...g, stake: id, notice: [`已选 ${id} 应战。`, `Staking ${id}.`] };
  const target = canAttack(g, id) ? id : undefined;
  const who = g.owners.get(id);
  return { ...g, selected: id, opponent: who && who !== 'mine' ? who : g.opponent,
    target, stake: target ? stakesFor(g, target)[0] : undefined, notice: undefined };
}
function stakesIntact(g: PlanetGame) {
  return !!g.target && !!g.stake &&
    g.opponent !== 'mine' && g.owners.get(g.target) === g.opponent && g.owners.get(g.stake) === 'mine';
}
export function invite(g: PlanetGame): PlanetGame {
  if (g.stage !== 'map' || !stakesIntact(g)) return g;
  return { ...g, stage: 'invite', notice: undefined, round: 0, stats: emptyStats(), rivalStats: emptyStats(), reviewGrowth: 0 };
}
function startRound(g: PlanetGame, round: number): PlanetGame {
  // Four staged sample answers illustrate each five-word round. Only the user's own answer earns effort.
  return { ...g, stage: 'turn', round, stats: { attempted: g.stats.attempted + 4, correct: g.stats.correct + 3, starred: g.stats.starred + (round === 0 ? 1 : 0) } };
}
function closeDay(g: PlanetGame, absent = false): PlanetGame {
  const rivalStats = absent ? emptyStats() : g.scenario === 'match' ? { ...g.stats } :
    { attempted: 15, correct: g.scenario === 'normal' ? 11 : 15, starred: g.scenario === 'normal' ? 1 : 2 };
  return { ...g, rivalStats, stage: 'score' };
}
export function answer(g: PlanetGame, raw: string, occurredAt = Date.now()): PlanetGame {
  if (g.stage !== 'turn' || !raw.trim()) return g;
  const prompt = prompts[g.round];
  const correct = normalizeWord(raw) === prompt.answer;
  const stats = { attempted: g.stats.attempted + 1, correct: g.stats.correct + Number(correct),
    starred: g.stats.starred + Number(prompt.starred && correct) };
  const id = 'duel:' + prompt.answer;
  const effort = creditPlanetReview(g.effort, { id, text: prompt.answer, language: 'en' }, {
    eventId: id + ':' + occurredAt, occurredAt,
    result: { wordId: id, status: correct ? 'correct' : 'incorrect', hintUsed: false, hadMistake: !correct },
  });
  const points = correct ? (prompt.starred ? 11 : 6) : 2;
  const updated: PlanetGame = { ...g, stats, effort, reviewGrowth: g.reviewGrowth + effort.total - g.effort.total, notice: [
    `第 ${g.round + 1} 回合：${correct ? '答对' : '正确拼写为'} ${prompt.answer}，+${points} 分。`,
    `Round ${g.round + 1}: ${correct ? 'correct' : 'the spelling was'} ${prompt.answer}, +${points} points.`,
  ] };
  return applyPlanetGrowth(g.round === 2 ? closeDay(updated) : startRound(updated, g.round + 1));
}
type Move = 'accept' | 'decline' | 'tomorrow' | 'start' | 'absent' | 'settle' | 'return';
export function move(g: PlanetGame, action: Move): PlanetGame {
  if (hasActiveStakes(g) && !stakesIntact(g)) return cancelStaleDuel(g);
  if (g.stage === 'invite' && action === 'accept') return { ...g, stage: 'booked', notice: undefined };
  if (g.stage === 'invite' && action === 'decline') {
    const rival = getPlanetOwner(g.opponent);
    return { ...g, stage: 'map', target: undefined, stake: undefined,
      notice: [`${rival.nameZh}婉拒了邀请，双方保留领地。`, `${rival.nameEn} declined. Both players keep their land.`] };
  }
  if (g.stage === 'booked' && action === 'tomorrow') return { ...g, stage: 'ready', notice: undefined };
  if (g.stage === 'ready' && action === 'start') return startRound({ ...g, notice: undefined }, 0);
  if (g.stage === 'ready' && action === 'absent') return closeDay({ ...g, notice: ['双方均未提交任务。', 'Neither player submitted a task.'] }, true);
  if (g.stage === 'score' && action === 'settle') {
    const delta = tally(g.stats) - tally(g.rivalStats);
    if (!delta) return { ...g, stage: 'result', notice: undefined };
    const won = delta > 0;
    const dot = won ? g.target! : g.stake!;
    const from = won ? g.opponent : 'mine';
    const to = won ? 'mine' : g.opponent;
    // Replayable bilateral transfers keep the won coordinate and its quota in agreement.
    const owners = new Map(g.owners).set(dot, to);
    return applyPlanetGrowth({ ...g, owners, recentClaims: { ...g.recentClaims, [dot]: Date.now() }, transfers: [...g.transfers, { from, to }], selected: dot,
      stage: 'result', notice: undefined,
      lastLit: won ? { id: dot, sequence: (g.lastLit?.sequence ?? 0) + 1, kind: 'duel', count: 1 } : g.lastLit });
  }
  if (g.stage === 'result' && action === 'return') return { ...resetGame(g),
    notice: ['决斗已结算，可以选择下一位对手。', 'Duel settled. Choose your next opponent.'] };
  return g;
}
