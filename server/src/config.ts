/**
 * =============================================================================
 * SERVER SETTINGS (config.ts)
 * =============================================================================
 *
 * Tunable game settings, kept in one place instead of spread through the code.
 *
 * @module server/config
 */

/**
 * Largest accepted gap between a frame's target and the closest value its tiles
 * can reach. Like the TV show, some frames have no exact solution and spotting
 * that is part of the game, so a near miss is kept. A frame that can't get within
 * this distance (e.g. tiles 2 6 7 1 2 3 for 999, best 756) is never generated,
 * and the admin can't create one by hand.
 */
export const MAX_CLOSEST_POSSIBLE_GAP = 5;

/**
 * Days after a daily's own date before players are told whether it was solvable.
 * 1 = the next day: the daily is over, so the answer can't help anyone play it.
 */
export const SOLVABILITY_PUBLISH_DELAY_DAYS = 1;
