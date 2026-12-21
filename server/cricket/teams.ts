export interface TeamPlayer {
  readonly id: string;
  readonly team: string;
  readonly name: string;
  readonly battingPosition: number;
  readonly isBowler: boolean;
}

export const DEMO_MATCH_ID = 'demo';
export const HOME_TEAM_NAME = 'Deccan Comets';
export const AWAY_TEAM_NAME = 'Coastal Strikers';
export const DEMO_MATCH_TITLE = `${HOME_TEAM_NAME} vs ${AWAY_TEAM_NAME}`;

export const HOME_PLAYERS: readonly TeamPlayer[] = Object.freeze([
  { id: 'dc-01', team: HOME_TEAM_NAME, name: 'Aarav Rao', battingPosition: 1, isBowler: false },
  { id: 'dc-02', team: HOME_TEAM_NAME, name: 'Kabir Menon', battingPosition: 2, isBowler: false },
  { id: 'dc-03', team: HOME_TEAM_NAME, name: 'Rohan Nair', battingPosition: 3, isBowler: false },
  { id: 'dc-04', team: HOME_TEAM_NAME, name: 'Dev Kulkarni', battingPosition: 4, isBowler: false },
  { id: 'dc-05', team: HOME_TEAM_NAME, name: 'Siddharth Joshi', battingPosition: 5, isBowler: false },
  { id: 'dc-06', team: HOME_TEAM_NAME, name: 'Vikram Deshmukh', battingPosition: 6, isBowler: false },
  { id: 'dc-07', team: HOME_TEAM_NAME, name: 'Nikhil Iyer', battingPosition: 7, isBowler: true },
  { id: 'dc-08', team: HOME_TEAM_NAME, name: 'Pranav Shetty', battingPosition: 8, isBowler: true },
  { id: 'dc-09', team: HOME_TEAM_NAME, name: 'Arjun Reddy', battingPosition: 9, isBowler: true },
  { id: 'dc-10', team: HOME_TEAM_NAME, name: 'Tanmay Verma', battingPosition: 10, isBowler: true },
  { id: 'dc-11', team: HOME_TEAM_NAME, name: 'Karan Malhotra', battingPosition: 11, isBowler: true },
]);

export const AWAY_PLAYERS: readonly TeamPlayer[] = Object.freeze([
  { id: 'cs-01', team: AWAY_TEAM_NAME, name: 'Vivek Shah', battingPosition: 1, isBowler: false },
  { id: 'cs-02', team: AWAY_TEAM_NAME, name: 'Ishan Kapoor', battingPosition: 2, isBowler: false },
  { id: 'cs-03', team: AWAY_TEAM_NAME, name: 'Raghav Bhat', battingPosition: 3, isBowler: false },
  { id: 'cs-04', team: AWAY_TEAM_NAME, name: 'Harsh Patel', battingPosition: 4, isBowler: false },
  { id: 'cs-05', team: AWAY_TEAM_NAME, name: 'Aditya Sen', battingPosition: 5, isBowler: false },
  { id: 'cs-06', team: AWAY_TEAM_NAME, name: 'Gaurav Bose', battingPosition: 6, isBowler: false },
  { id: 'cs-07', team: AWAY_TEAM_NAME, name: 'Omkar Sawant', battingPosition: 7, isBowler: true },
  { id: 'cs-08', team: AWAY_TEAM_NAME, name: 'Manav Gill', battingPosition: 8, isBowler: true },
  { id: 'cs-09', team: AWAY_TEAM_NAME, name: 'Yash Choudhary', battingPosition: 9, isBowler: true },
  { id: 'cs-10', team: AWAY_TEAM_NAME, name: 'Tarun Das', battingPosition: 10, isBowler: true },
  { id: 'cs-11', team: AWAY_TEAM_NAME, name: 'Varun Hegde', battingPosition: 11, isBowler: true },
]);

export const ALL_PLAYERS: readonly TeamPlayer[] = Object.freeze([...HOME_PLAYERS, ...AWAY_PLAYERS]);

const PLAYER_BY_ID = new Map<string, TeamPlayer>(ALL_PLAYERS.map((player) => [player.id, player]));

export function getTeamPlayers(team: string): readonly TeamPlayer[] {
  if (team === HOME_TEAM_NAME) {
    return HOME_PLAYERS;
  }
  if (team === AWAY_TEAM_NAME) {
    return AWAY_PLAYERS;
  }
  throw new Error(`Unknown team: ${team}`);
}

export function getTeamBowlers(team: string): readonly TeamPlayer[] {
  return getTeamPlayers(team).filter((player) => player.isBowler);
}

export function getPlayerById(id: string): TeamPlayer {
  const found = PLAYER_BY_ID.get(id);
  if (!found) {
    throw new Error(`Unknown player id: ${id}`);
  }
  return found;
}
