import {
  getPlanetAllocation,
  placePlanetTerritories,
  type PlanetTransfer,
} from '../../../features/monster-planet/planetAllocation.ts';
import { nearestPlanetDot } from '../../../features/monster-planet/planetDots.ts';
import type {
  CloudPlanetDuel,
  CloudPlanetPlayer,
  CloudPlanetSnapshot,
  PlanetCommand,
  PlanetTerritoryEvent,
} from '../../../features/monster-planet/planetCloudTypes.ts';

export interface WorldState {
  owners: [string, string][];
  transfers: PlanetTransfer[];
  issued?: Record<string, string>;
  duels: CloudPlanetDuel[];
  history: Record<string, CloudPlanetDuel>;
}
export interface WorldInput {
  revision: number;
  day: string;
  state: WorldState;
  players: CloudPlanetPlayer[];
  tasks: { player: string; day: string; score: number }[];
}
export class PlanetCommandError extends Error {}

function nextDay(day: string) {
  return new Date(Date.parse(day + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
}
const participant = (duel: CloudPlanetDuel, id: string) => duel.attacker === id || duel.defender === id;

export function updateWorld(
  input: WorldInput,
  viewerId: string,
  command: PlanetCommand,
  requestId: string,
) {
  const { state, day, players } = input;
  const playerScores = Object.fromEntries(players.map((p) => [p.id, p.learningScore]));
  const transfers = [...state.transfers];
  const issued = { ...state.issued };
  const history = { ...state.history };
  let allocation = getPlanetAllocation(playerScores, transfers);
  const reserved = new Map<string, string>();
  for (const duel of state.duels) {
    reserved.set(duel.stake, duel.attacker);
    reserved.set(duel.target, duel.defender);
  }
  const oldOwners = new Map(state.owners);
  let owners = placePlanetTerritories(oldOwners, allocation.quotas, { prefer: reserved });
  const territoryChanges: Omit<PlanetTerritoryEvent, 'id' | 'occurredAt'>[] = [];
  const names = new Map(players.map(player => [player.id, player.name]));
  function recordChanges(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>, wager?: string) {
    if (before === after) return;
    for (const [dot, ownerId] of after) {
      const previousOwnerId = before.get(dot);
      if (previousOwnerId === ownerId) continue;
      const ownerName = names.get(ownerId)!;
      if (dot === wager && previousOwnerId) {
        const holdings = (map: ReadonlyMap<string, string>) => [...map.values()].filter(id => id === previousOwnerId).length;
        territoryChanges.push({ dot, ownerId, ownerName, cause: 'duel', previousOwnerId,
          beforeCount: holdings(before), afterCount: holdings(after) });
      } else {
        territoryChanges.push({ dot, ownerId, ownerName, cause: 'growth' });
      }
    }
  }
  recordChanges(oldOwners, owners);
  const duels: CloudPlanetDuel[] = [];
  function archive(d: CloudPlanetDuel) {
    history[d.attacker] = d;
    history[d.defender] = d;
  }
  const scores = new Map(input.tasks.map((t) => [t.player + '/' + t.day, t.score]));
  for (const saved of state.duels) {
    const d = { ...saved };
    if (owners.get(d.stake) !== d.attacker || owners.get(d.target) !== d.defender) {
      archive({ ...d, status: 'void' });
      continue;
    }
    if (d.status === 'invited' && day > d.day) {
      archive({ ...d, status: 'expired' });
      continue;
    }
    if (d.status === 'accepted') {
      d.attackerScore = scores.get(d.attacker + '/' + d.taskDay) ?? 0;
      d.defenderScore = scores.get(d.defender + '/' + d.taskDay) ?? 0;
      if (day > d.taskDay) {
        d.status = 'settled';
        if (d.attackerScore !== d.defenderScore) {
          const attackWon = d.attackerScore > d.defenderScore;
          d.winner = attackWon ? d.attacker : d.defender;
          transfers.push({ from: attackWon ? d.defender : d.attacker, to: d.winner });
          // Transfer the exact agreed dot before reconciling the integer entitlements.
          const changed = new Map(owners);
          const wager = attackWon ? d.target : d.stake;
          changed.set(wager, d.winner);
          allocation = getPlanetAllocation(playerScores, transfers);
          const settledOwners = placePlanetTerritories(changed, allocation.quotas, { prefer: reserved });
          recordChanges(owners, settledOwners, wager);
          owners = settledOwners;
        }
        archive(d);
        continue;
      }
    }
    duels.push(d);
  }

  const existing = duels.find((d) => participant(d, viewerId));
  if (command.action === 'challenge') {
    const receiptKey = viewerId + '/' + requestId;
    const prior = state.issued?.[receiptKey];
    const intended = command.dot + '/' + command.expectedOwner;
    if (prior && prior !== intended) throw new PlanetCommandError('invalid_request');
    if (!prior) {
      const defender = owners.get(command.dot);
      if (defender !== command.expectedOwner) throw new PlanetCommandError('territory_changed');
      if (!defender || defender === viewerId) throw new PlanetCommandError('choose_rival_dot');
      if (existing || duels.some((d) => participant(d, defender))) {
        throw new PlanetCommandError('player_busy');
      }
      const stake = nearestPlanetDot(command.dot, (id) => owners.get(id) === viewerId);
      if (!stake) throw new PlanetCommandError('stake_required');
      issued[receiptKey] = intended;
      duels.push({
        id: receiptKey,
        attacker: viewerId,
        defender,
        stake,
        target: command.dot,
        day,
        taskDay: nextDay(day),
        status: 'invited',
        attackerScore: 0,
        defenderScore: 0,
        winner: null,
      });
    }
  } else if (command.action === 'accept' || command.action === 'decline') {
    const saved = existing ?? history[viewerId];
    if (!saved || saved.id !== command.duelId || saved.defender !== viewerId) {
      throw new PlanetCommandError('invitation_unavailable');
    }
    if (saved.status === 'invited') {
      if (command.action === 'accept') saved.status = 'accepted';
      else {
        duels.splice(duels.indexOf(saved), 1);
        archive({ ...saved, status: 'declined' });
      }
    } else if (
      !((command.action === 'accept' && saved.status === 'accepted') ||
        (command.action === 'decline' && saved.status === 'declined'))
    ) throw new PlanetCommandError('invitation_unavailable');
  }
  const next: WorldState = { owners: [...owners], transfers, duels, history, issued };
  const snapshot: CloudPlanetSnapshot = {
    revision: input.revision,
    day,
    viewerId,
    players,
    owners: next.owners,
    totalLearning: allocation.totalLearning,
    opened: allocation.lit,
    duel: duels.find((d) => participant(d, viewerId)) ?? history[viewerId] ?? null,
  };
  // Postgres jsonb does not preserve object key order.
  const changed = owners !== oldOwners || transfers.length !== state.transfers.length ||
    duels.length !== state.duels.length ||
    duels.some((d, i) =>
      d.id !== state.duels[i].id || d.status !== state.duels[i].status ||
      d.attackerScore !== state.duels[i].attackerScore ||
      d.defenderScore !== state.duels[i].defenderScore
    );
  return { next, snapshot, changed, territoryChanges };
}
