/**
 * Replaces future daily challenges whose tiles can't get close enough to the target
 * (more than MAX_CLOSEST_POSSIBLE_GAP away, e.g. tiles 2 4 4 1 6 1 for 814, best 384).
 * New generation already avoids them; this fixes the ones drawn before that rule.
 *
 * Each one gets a new draw from generateUniqueFrame and keeps its date and name.
 * Only frames dated after today that nobody has opened are touched: a frame someone
 * started or played is left as it is and listed.
 *
 * Dry run by default (lists what it would do). To write:
 *   npx ts-node src/scripts/replace-unfair-future-dailies.ts --apply
 */

import 'dotenv/config';
import { prisma } from '../db';
import { generateUniqueFrame, getDailyDateKey, isTooFarFromTarget } from '../services/frameGenerator';
import { closestPossible } from '../services/frameSolver';

async function main() {
  const apply = process.argv.includes('--apply');

  const future = await prisma.frame.findMany({
    where: { date: { gt: getDailyDateKey() } },
    orderBy: { date: 'asc' },
    select: {
      id: true, name: true, date: true, tiles: true, targetNumber: true,
      _count: { select: { gameResults: true, dailyAttempts: true } },
    },
  });

  // Measured here rather than read from closestPossible, so the script doesn't
  // depend on the startup backfill having run
  const unfair = future
    .map(frame => ({ ...frame, closest: closestPossible(frame.tiles, frame.targetNumber) }))
    .filter(frame => isTooFarFromTarget(frame.targetNumber, frame.closest));

  console.log(`${future.length} future dailies, ${unfair.length} too far from their target${apply ? '' : ' (dry run)'}`);

  for (const frame of unfair) {
    const day = frame.date!.toISOString().slice(0, 10);
    const before = `${frame.name} ${day}: ${frame.tiles.join(' ')} → ${frame.targetNumber}, best ${frame.closest}`;

    if (frame._count.gameResults > 0 || frame._count.dailyAttempts > 0) {
      console.log(`SKIP ${before} (already opened by a player)`);
      continue;
    }
    if (!apply) {
      console.log(`WOULD REPLACE ${before}`);
      continue;
    }

    const generated = await generateUniqueFrame();
    if (!generated) {
      console.log(`FAILED ${before} (no new draw found, left as it is)`);
      continue;
    }
    await prisma.frame.update({
      where: { id: frame.id },
      data: {
        tiles: generated.tiles,
        targetNumber: generated.targetNumber,
        closestPossible: generated.closestPossible,
        isManual: false,
      },
    });
    console.log(`REPLACED ${before} with ${generated.tiles.join(' ')} → ${generated.targetNumber}`);
  }

  await prisma.$disconnect();
}

main().catch(async error => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
