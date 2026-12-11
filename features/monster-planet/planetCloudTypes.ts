export interface CloudPlanetPlayer {
  id: string;
  name: string;
  learningScore: number;
}
export interface PlanetOwnerStats {
  coins: number;
  wordCount: number;
  /** The cumulative daily score used by the global daily leaderboard. */
  totalScore: number;
}
export type PlanetActivityChannel = 'broadcasts' | 'losses';
export interface PlanetTerritoryEvent {
  id: number;
  dot: string;
  ownerId: string;
  ownerName: string;
  occurredAt: string;
  cause: 'growth' | 'duel';
  /** These three fields are included only in the former owner's loss feed. */
  previousOwnerId?: string;
  beforeCount?: number;
  afterCount?: number;
}
export interface PlanetActivity {
  broadcasts: PlanetTerritoryEvent[];
  losses: PlanetTerritoryEvent[];
  broadcastUnread: number;
  lossUnread: number;
}
export interface CloudPlanetDuel {
  id: string;
  attacker: string;
  defender: string;
  stake: string;
  target: string;
  day: string;
  taskDay: string;
  status: 'invited' | 'accepted' | 'settled' | 'declined' | 'expired' | 'void';
  attackerScore: number;
  defenderScore: number;
  winner: string | null;
}
export interface CloudPlanetSnapshot {
  viewerId: string;
  revision: number;
  day: string;
  owners: [string, string][];
  players: CloudPlanetPlayer[];
  duel: CloudPlanetDuel | null;
  opened: number;
  totalLearning: number;
  recentClaims?: [dot: string, acquiredAt: string][];
  activity?: PlanetActivity;
}
export type PlanetCommand =
  | { action: 'read' }
  | { action: 'ackActivity'; channel: PlanetActivityChannel; throughId: number }
  | { action: 'challenge'; dot: string; expectedOwner: string; requestId?: string }
  | { action: 'accept' | 'decline'; duelId: string };
