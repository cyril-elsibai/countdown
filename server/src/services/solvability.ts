/**
 * =============================================================================
 * SOLVABILITY SERVICE (services/solvability.ts)
 * =============================================================================
 *
 * Decides when players may learn whether a frame has an exact solution.
 * Knowing that a frame has none is part of the skill, so it is only told once
 * the frame can no longer be played for the record:
 *   - a daily: SOLVABILITY_PUBLISH_DELAY_DAYS after its date (the next day)
 *   - a random frame: once the player has played it (callers check that, since
 *     it depends on who asks)
 * Only "solvable or not" is published, never the closest value itself.
 *
 * @module server/services/solvability
 */

import { SOLVABILITY_PUBLISH_DELAY_DAYS } from '../config';
import { getDailyDateKey } from './frameGenerator';

type MeasuredFrame = { date: Date | null; targetNumber: number; closestPossible: number | null };

/**
 * Whether a daily's solvability is public yet.
 *
 * @example
 * // Today is 9 Dec: the 8 Dec daily is published, the 9 Dec one isn't
 */
export function isDailyPublished(date: Date, today: Date = getDailyDateKey()): boolean {
  const publishedFrom = new Date(date);
  publishedFrom.setUTCDate(publishedFrom.getUTCDate() + SOLVABILITY_PUBLISH_DELAY_DAYS);
  return publishedFrom <= today;
}

/**
 * Published solvability of a frame: true / false, or null while it isn't public
 * (daily not over yet) or not measured yet.
 *
 * @param playedByAsker - Whether the asking player has played it; only matters for random frames
 */
export function publishedSolvable(frame: MeasuredFrame, playedByAsker: boolean, today?: Date): boolean | null {
  if (frame.closestPossible === null) return null;
  const published = frame.date ? isDailyPublished(frame.date, today) : playedByAsker;
  return published ? frame.closestPossible === frame.targetNumber : null;
}
