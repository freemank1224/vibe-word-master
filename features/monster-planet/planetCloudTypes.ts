export interface CloudPlanetPlayer {
  id: string;
  name: string;
  learningScore: number;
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
}
export type PlanetCommand =
  | { action: 'read' }
  | { action: 'challenge'; dot: string; expectedOwner: string; requestId?: string }
  | { action: 'accept' | 'decline'; duelId: string };
