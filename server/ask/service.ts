import type pg from 'pg';
import { formatOvers, roundRunRate } from '../../shared/cricket.js';
import type { MatchEngineState } from '../cricket/engine.js';
import { MatchNotFoundError, toSafeNonNegativeInt } from '../matches/errors.js';
import type { AskIntentClassifier } from './groqIntent.js';
import {
  detectInjectionAttempt,
  isSafeInningsScope,
  resolveVerifiedPlayer,
  type AskIntent,
} from './intents.js';

// Only exact, unscoped questions can take this path. Statistics always come from SQL.
const knownQuestions = new Map<string, AskIntent['intent']>([
  ['what is the current score', 'score'],
  ['who is top scorer', 'top_scorer'],
  ['who is the top scorer', 'top_scorer'],
  ['how many wickets have fallen', 'wickets'],
  ['what is the run rate', 'run_rate'],
  ['last completed over total', 'last_completed_over'],
  ['how many sixes have been hit', 'sixes'],
]);

function knownQuestionIntent(question: string): AskIntent | undefined {
  const key = question.trim().toLowerCase().replace(/\s+/g, ' ').replace(/\s*\?$/, '');
  const intent = knownQuestions.get(key);
  return intent ? { intent, innings: null, playerName: null } : undefined;
}

export class AskUnavailableError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super('Match Q&A assistant is temporarily unavailable.');
    this.name = 'AskUnavailableError';
    this.reason = reason;
  }
}

interface SnapshotMatchRow {
  id: string;
  title: string;
  cycle: number;
  innings: number;
  last_seq: string | number;
  current_state: MatchEngineState;
}

const UNSUPPORTED_ANSWER =
  'I can only answer factual questions grounded in this live match: score, top scorer, a named squad batter’s runs, wickets, run rate, target, last completed over, fours, and sixes. I cannot answer weather, future predictions, other matches, unknown players, or unsupported stats.';

function buildScopeLabel(cycle: number, innings: 1 | 2 | null, headSeq: number): string {
  const innPart = innings === null ? 'both innings' : `innings ${innings}`;
  return `Cycle ${cycle}, ${innPart}, through ball #${headSeq}`;
}

export async function answerIntentFromSnapshot(
  client: pg.PoolClient,
  matchId: string,
  question: string,
  intent: AskIntent,
): Promise<string> {
  if (intent.intent === 'unsupported') {
    return UNSUPPORTED_ANSWER;
  }

  const verifiedPlayerResult =
    intent.intent === 'batter_runs'
      ? resolveVerifiedPlayer(intent.playerName, question)
      : null;

  if (intent.intent === 'batter_runs') {
    if (!verifiedPlayerResult || verifiedPlayerResult.status === 'unknown') {
      return 'I could not match that player to the current Deccan Comets or Coastal Strikers squads. Please ask about a player from this match.';
    }
    if (verifiedPlayerResult.status === 'ambiguous') {
      return 'That name matches more than one player in this match. Please include the full player name.';
    }
  }

  const matchRes = await client.query<SnapshotMatchRow>(
    `SELECT id, title, cycle, innings, last_seq, current_state
     FROM matches
     WHERE id = $1`,
    [matchId],
  );
  const matchRow = matchRes.rows[0];
  if (!matchRow) {
    throw new MatchNotFoundError(matchId);
  }

  const headSeq = toSafeNonNegativeInt(matchRow.last_seq, 'last_seq');
  const state = matchRow.current_state;
  const cycle = state.cycle;
  const currentInnings: 1 | 2 = state.innings === 2 ? 2 : 1;
  const requestedInnings = isSafeInningsScope(intent.innings, question);

  // If caller asked for innings 2 before innings 2 has started, report no evidence honestly.
  if (requestedInnings === 2 && currentInnings === 1) {
    return `No evidence yet: Cycle ${cycle}, innings 2 has not started (through ball #${headSeq}).`;
  }

  const cycleBallsCountRes = await client.query<{ count: string }>(
    `SELECT count(*)::text AS count
     FROM balls
     WHERE match_id = $1 AND cycle = $2 AND seq <= $3`,
    [matchId, cycle, headSeq],
  );
  const totalCycleBalls = Number(cycleBallsCountRes.rows[0]?.count ?? '0');

  if (totalCycleBalls === 0) {
    return `No deliveries have been bowled yet in Cycle ${cycle} (through ball #${headSeq}), so there is no match evidence for that stat yet.`;
  }

  switch (intent.intent) {
    case 'score': {
      const targetInnings = requestedInnings ?? currentInnings;
      const scope = buildScopeLabel(cycle, targetInnings, headSeq);
      const agg = await client.query<{
        runs: number;
        wickets: number;
        legal_balls: number;
        balls_count: number;
        batting_team: string | null;
      }>(
        `SELECT
           COALESCE(SUM(b.bat_runs + b.extras), 0)::int AS runs,
           COALESCE(SUM(CASE WHEN b.is_wicket THEN 1 ELSE 0 END), 0)::int AS wickets,
           COALESCE(SUM(CASE WHEN b.is_legal THEN 1 ELSE 0 END), 0)::int AS legal_balls,
           COUNT(*)::int AS balls_count,
           MAX(i.batting_team) AS batting_team
         FROM balls b
         LEFT JOIN innings i
           ON i.match_id = b.match_id AND i.cycle = b.cycle AND i.innings = b.innings
         WHERE b.match_id = $1 AND b.cycle = $2 AND b.innings = $3 AND b.seq <= $4`,
        [matchId, cycle, targetInnings, headSeq],
      );
      const row = agg.rows[0];
      if (!row || row.balls_count === 0) {
        return `No deliveries recorded yet (${scope}).`;
      }
      const teamLabel = row.batting_team ?? state.battingTeam;
      const overs = formatOvers(row.legal_balls);
      const statusSuffix =
        state.matchComplete && state.lastResult && targetInnings === currentInnings
          ? ` ${state.lastResult.summary}`
          : state.inningsComplete && !state.matchComplete && targetInnings === 1
            ? ' Innings complete.'
            : '';
      return `${scope}: ${teamLabel} ${row.runs}/${row.wickets} in ${overs} overs.${statusSuffix}`;
    }

    case 'wickets': {
      const targetInnings = requestedInnings ?? currentInnings;
      const scope = buildScopeLabel(cycle, targetInnings, headSeq);
      const agg = await client.query<{ wickets: number; balls_count: number }>(
        `SELECT
           COALESCE(SUM(CASE WHEN is_wicket THEN 1 ELSE 0 END), 0)::int AS wickets,
           COUNT(*)::int AS balls_count
         FROM balls
         WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND seq <= $4`,
        [matchId, cycle, targetInnings, headSeq],
      );
      const row = agg.rows[0];
      if (!row || row.balls_count === 0) {
        return `No deliveries recorded yet (${scope}).`;
      }
      return `${scope}: ${row.wickets} ${row.wickets === 1 ? 'wicket has' : 'wickets have'} fallen.`;
    }

    case 'run_rate': {
      const targetInnings = requestedInnings ?? currentInnings;
      const scope = buildScopeLabel(cycle, targetInnings, headSeq);
      const agg = await client.query<{ runs: number; legal_balls: number; balls_count: number }>(
        `SELECT
           COALESCE(SUM(bat_runs + extras), 0)::int AS runs,
           COALESCE(SUM(CASE WHEN is_legal THEN 1 ELSE 0 END), 0)::int AS legal_balls,
           COUNT(*)::int AS balls_count
         FROM balls
         WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND seq <= $4`,
        [matchId, cycle, targetInnings, headSeq],
      );
      const row = agg.rows[0];
      if (!row || row.balls_count === 0) {
        return `No deliveries recorded yet (${scope}).`;
      }
      if (row.legal_balls === 0) {
        return `${scope}: Run rate is 0.00 because no legal delivery has been bowled yet (${row.runs} extra ${row.runs === 1 ? 'run' : 'runs'} on the board).`;
      }
      const rr = roundRunRate(row.runs, row.legal_balls).toFixed(2);
      return `${scope}: Current run rate is ${rr} (${row.runs} runs in ${formatOvers(row.legal_balls)} overs).`;
    }

    case 'target': {
      if (state.innings !== 2 || state.target === null) {
        return `Cycle ${cycle}, innings 1 (through ball #${headSeq}): There is no chase target yet because the first innings is still in progress.`;
      }
      const needed = Math.max(0, state.target - state.runs);
      const scope = buildScopeLabel(cycle, 2, headSeq);
      if (state.matchComplete && state.lastResult) {
        return `${scope}: Target was ${state.target}. ${state.lastResult.summary}`;
      }
      return `${scope}: Target is ${state.target}; ${state.battingTeam} need ${needed} more ${needed === 1 ? 'run' : 'runs'} (${state.runs}/${state.wickets} in ${formatOvers(state.legalBalls)} overs).`;
    }

    case 'last_completed_over': {
      const targetInnings = requestedInnings ?? currentInnings;
      const scope = buildScopeLabel(cycle, targetInnings, headSeq);
      const overRes = await client.query<{ over_no: number; runs: number; legal_balls: number }>(
        `SELECT
           over_no,
           SUM(bat_runs + extras)::int AS runs,
           SUM(CASE WHEN is_legal THEN 1 ELSE 0 END)::int AS legal_balls
         FROM balls
         WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND seq <= $4
         GROUP BY over_no
         HAVING SUM(CASE WHEN is_legal THEN 1 ELSE 0 END) = 6
         ORDER BY over_no DESC
         LIMIT 1`,
        [matchId, cycle, targetInnings, headSeq],
      );
      const over = overRes.rows[0];
      if (!over) {
        return `No completed 6-legal-ball over yet (${scope}). Partial overs are not counted as completed.`;
      }
      return `${scope}: Last completed over was Over ${over.over_no}, which produced ${over.runs} ${over.runs === 1 ? 'run' : 'runs'} (including extras).`;
    }

    case 'fours':
    case 'sixes': {
      const kind = intent.intent === 'fours' ? '4' : '6';
      const label = intent.intent === 'fours' ? 'fours' : 'sixes';
      const scope = buildScopeLabel(cycle, requestedInnings, headSeq);
      const res =
        requestedInnings !== null
          ? await client.query<{ total: number; balls_count: number }>(
              `SELECT
                 COALESCE(SUM(CASE WHEN kind = $5 THEN 1 ELSE 0 END), 0)::int AS total,
                 COUNT(*)::int AS balls_count
               FROM balls
               WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND seq <= $4`,
              [matchId, cycle, requestedInnings, headSeq, kind],
            )
          : await client.query<{ total: number; balls_count: number }>(
              `SELECT
                 COALESCE(SUM(CASE WHEN kind = $4 THEN 1 ELSE 0 END), 0)::int AS total,
                 COUNT(*)::int AS balls_count
               FROM balls
               WHERE match_id = $1 AND cycle = $2 AND seq <= $3`,
              [matchId, cycle, headSeq, kind],
            );
      const row = res.rows[0];
      if (!row || row.balls_count === 0) {
        return `No deliveries recorded yet (${scope}).`;
      }
      const unit = row.total === 1 ? (kind === '4' ? 'four' : 'six') : label;
      return `${scope}: ${row.total} ${unit} hit so far.`;
    }

    case 'top_scorer': {
      const scope = buildScopeLabel(cycle, requestedInnings, headSeq);
      // Sum bat_runs strictly by striker (never crediting extras to batters).
      const leadersRes =
        requestedInnings !== null
          ? await client.query<{ striker_id: string; name: string; bat_runs: number }>(
              `SELECT
                 b.striker_id,
                 p.name,
                 COALESCE(SUM(b.bat_runs), 0)::int AS bat_runs
               FROM balls b
               INNER JOIN players p ON p.id = b.striker_id
               WHERE b.match_id = $1 AND b.cycle = $2 AND b.innings = $3 AND b.seq <= $4
               GROUP BY b.striker_id, p.name
               ORDER BY bat_runs DESC, p.name ASC`,
              [matchId, cycle, requestedInnings, headSeq],
            )
          : await client.query<{ striker_id: string; name: string; bat_runs: number }>(
              `SELECT
                 b.striker_id,
                 p.name,
                 COALESCE(SUM(b.bat_runs), 0)::int AS bat_runs
               FROM balls b
               INNER JOIN players p ON p.id = b.striker_id
               WHERE b.match_id = $1 AND b.cycle = $2 AND b.seq <= $3
               GROUP BY b.striker_id, p.name
               ORDER BY bat_runs DESC, p.name ASC`,
              [matchId, cycle, headSeq],
            );

      const first = leadersRes.rows[0];
      if (!first) {
        return `No batting data recorded yet (${scope}).`;
      }
      const maxRuns = first.bat_runs;
      const tied = leadersRes.rows.filter((r) => r.bat_runs === maxRuns);
      if (tied.length === 1) {
        return `${scope}: Top scorer is ${first.name} with ${maxRuns} bat ${maxRuns === 1 ? 'run' : 'runs'} (extras excluded).`;
      }
      const names = tied.map((r) => r.name).join(', ');
      return `${scope}: Top scorers are tied at ${maxRuns} bat ${maxRuns === 1 ? 'run' : 'runs'} each (extras excluded): ${names}.`;
    }

    case 'batter_runs': {
      if (!verifiedPlayerResult || verifiedPlayerResult.status !== 'matched') {
        return 'Please name a player from the current match squads.';
      }
      const player = verifiedPlayerResult.player;
      const scope = buildScopeLabel(cycle, requestedInnings, headSeq);
      const res =
        requestedInnings !== null
          ? await client.query<{ bat_runs: number; balls_faced: number }>(
              `SELECT
                 COALESCE(SUM(bat_runs), 0)::int AS bat_runs,
                 COUNT(*)::int AS balls_faced
               FROM balls
               WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND seq <= $4 AND striker_id = $5`,
              [matchId, cycle, requestedInnings, headSeq, player.id],
            )
          : await client.query<{ bat_runs: number; balls_faced: number }>(
              `SELECT
                 COALESCE(SUM(bat_runs), 0)::int AS bat_runs,
                 COUNT(*)::int AS balls_faced
               FROM balls
               WHERE match_id = $1 AND cycle = $2 AND seq <= $3 AND striker_id = $4`,
              [matchId, cycle, headSeq, player.id],
            );
      const row = res.rows[0];
      if (!row || row.balls_faced === 0) {
        return `${scope}: ${player.name} has not batted yet (no deliveries recorded as striker).`;
      }
      return `${scope}: ${player.name} has scored ${row.bat_runs} bat ${row.bat_runs === 1 ? 'run' : 'runs'} (extras excluded).`;
    }
  }
}

export interface AskService {
  askQuestion: (matchId: string, question: string) => Promise<string>;
}

export function createAskService(options: {
  pool: pg.Pool;
  classifier: AskIntentClassifier;
}): AskService {
  const { pool, classifier } = options;

  async function askQuestion(matchId: string, question: string): Promise<string> {
    // Reject obvious prompt/SQL injection deterministically without spending LLM tokens.
    if (detectInjectionAttempt(question)) {
      return UNSUPPORTED_ANSWER;
    }

    const existsRes = await pool.query<{ exists: boolean }>(
      'SELECT EXISTS (SELECT 1 FROM matches WHERE id = $1) AS exists',
      [matchId],
    );
    if (existsRes.rows[0]?.exists !== true) {
      throw new MatchNotFoundError(matchId);
    }

    // No DB client is held across the LLM intent classification request.
    let intent = knownQuestionIntent(question);
    if (!intent) {
      const classified = await classifier.classify(question);
      if (!classified.ok) throw new AskUnavailableError(classified.reason);
      intent = classified.intent;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const answer = await answerIntentFromSnapshot(client, matchId, question, intent);
      await client.query('COMMIT');
      return answer;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw error;
    } finally {
      client.release();
    }
  }

  return { askQuestion };
}
