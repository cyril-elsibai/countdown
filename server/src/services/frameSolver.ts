/**
 * =============================================================================
 * FRAME SOLVER SERVICE (services/frameSolver.ts)
 * =============================================================================
 *
 * Finds the closest value a frame's tiles can reach, under the game's rules:
 * each tile used at most once, + − × ÷ only, every intermediate result a
 * positive whole number. Not every tile has to be used.
 *
 * The search is exhaustive, so "no exact solution" is a proof, not a guess.
 * It stops as soon as the target is reached; a frame with no exact solution
 * explores everything, which still takes under 30 ms for 6 tiles.
 *
 * Pure: no database access. Callers store the result (Frame.closestPossible).
 *
 * @module server/services/frameSolver
 */

/**
 * Closest Possible Value
 *
 * @param tiles - The frame's number tiles
 * @param target - The frame's target number
 * @returns The reachable value nearest to the target; the target itself when solvable.
 *          On a tie (e.g. 770 and 780 for 775), the first one found.
 *
 * @example
 * closestPossible([1, 6, 4, 75, 6, 7], 775); // 774: no exact solution, 1 away
 * closestPossible([10, 5, 9, 50, 75, 6], 251); // 251: solvable
 */
export function closestPossible(tiles: number[], target: number): number {
  let best = tiles[0];
  const gap = (value: number) => Math.abs(target - value);

  // What can be reached only depends on which numbers are left, not on how we got
  // there: skipping a set of numbers seen before cuts the search by a large factor
  const explored = new Set<string>();

  const search = (numbers: number[]): void => {
    for (const n of numbers) {
      if (gap(n) < gap(best)) best = n;
    }
    if (best === target || numbers.length < 2) return;

    const key = [...numbers].sort((a, b) => a - b).join(',');
    if (explored.has(key)) return;
    explored.add(key);

    // Combine every pair into one number and search what's left
    for (let i = 0; i < numbers.length; i++) {
      for (let j = i + 1; j < numbers.length; j++) {
        const big = Math.max(numbers[i], numbers[j]);
        const small = Math.min(numbers[i], numbers[j]);
        const rest = numbers.filter((_, k) => k !== i && k !== j);

        const results = [big + small, big * small];
        if (big > small) results.push(big - small);         // must stay positive
        if (big % small === 0) results.push(big / small);   // must stay whole

        for (const result of results) {
          search([...rest, result]);
          if (best === target) return;
        }
      }
    }
  };

  search(tiles);
  return best;
}
