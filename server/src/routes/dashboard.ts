/**
 * =============================================================================
 * DASHBOARD ROUTES (routes/dashboard.ts)
 * =============================================================================
 *
 * This module handles all dashboard-related API endpoints for viewing
 * challenge history, leaderboards, and friends activity.
 *
 * @module server/routes/dashboard
 */

import { Router, Response } from 'express';
import { prisma } from '../db';
import { publishedSolvable } from '../services/solvability';
import { requireAuth, AuthRequest } from '../middleware/auth';

const router = Router();

/**
 * Extract the daily challenge number from a frame's name (e.g. "Daily #64" → 64).
 */
function getDailyNumber(name: string | null): number | null {
  if (!name) return null;
  const match = name.match(/Daily #(\d+)/);
  return match ? parseInt(match[1]) : null;
}

// =============================================================================
// HISTORY ENDPOINT
// =============================================================================

/**
 * GET /api/dashboard/history
 *
 * Returns challenges for a given month with difficulty stats and user's result.
 *
 * Query params:
 * - year: Year (defaults to current year)
 * - month: Month 1-12 (defaults to current month)
 *
 * Response:
 * {
 *   challenges: [{
 *     id: string,
 *     date: string,
 *     dailyNumber: number,
 *     targetNumber: number,
 *     tiles: number[],
 *     difficulty: {
 *       completionPercent: number,
 *       under60sPercent: number,
 *       under5minPercent: number,
 *       totalAttempts: number
 *     },
 *     userResult: {
 *       solved: boolean,
 *       duration: number | null,
 *       result: number | null
 *     } | null,
 *     solvable: boolean | null  // has an exact solution; null until published (the next day)
 *   }]
 * }
 */
router.get('/history', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const now = new Date();
    const year = parseInt(req.query.year as string) || now.getUTCFullYear();
    const month = parseInt(req.query.month as string) || (now.getUTCMonth() + 1);

    // Calculate start and end dates for the month
    const startDate = new Date(Date.UTC(year, month - 1, 1));
    const endDate = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));

    // Get all frames for the month with their game results
    const frames = await prisma.frame.findMany({
      where: {
        date: {
          gte: startDate,
          lte: endDate,
        },
      },
      include: {
        gameResults: {
          select: {
            userId: true,
            solved: true,
            duration: true,
            result: true,
          },
        },
      },
      orderBy: {
        date: 'asc',
      },
    });

    // Build response with difficulty stats
    const challenges = frames.map(frame => {
      const results = frame.gameResults;
      const totalAttempts = results.length;
      const solvedResults = results.filter(r => r.solved);
      const completionPercent = totalAttempts > 0
        ? Math.round((solvedResults.length / totalAttempts) * 100)
        : 0;

      const under60s = solvedResults.filter(r => r.duration !== null && r.duration < 60).length;
      const under5min = solvedResults.filter(r => r.duration !== null && r.duration < 300).length;

      const under60sPercent = solvedResults.length > 0
        ? Math.round((under60s / solvedResults.length) * 100)
        : 0;
      const under5minPercent = solvedResults.length > 0
        ? Math.round((under5min / solvedResults.length) * 100)
        : 0;

      // Get user's result if they played
      const userResult = results.find(r => r.userId === req.userId);

      return {
        id: frame.id,
        date: frame.date!.toISOString(),
        dailyNumber: getDailyNumber(frame.name),
        targetNumber: frame.targetNumber,
        tiles: frame.tiles,
        difficulty: {
          completionPercent,
          under60sPercent,
          under5minPercent,
          totalAttempts,
        },
        userResult: userResult ? {
          solved: userResult.solved,
          duration: userResult.duration,
          result: userResult.result,
        } : null,
        solvable: publishedSolvable(frame, !!userResult),
      };
    });

    res.json({ challenges });
  } catch (error) {
    console.error('History error:', error);
    res.status(500).json({ error: 'Failed to get history' });
  }
});

// =============================================================================
// SUGGESTIONS ENDPOINT (dashboard shortcuts)
// =============================================================================

/**
 * GET /api/dashboard/suggestions
 *
 * Shortcuts for daily players so they don't have to page back through the
 * calendar. Only past dailies are considered: today's daily already has its
 * own button in the dashboard dock. Each list is newest first and capped at
 * a few items: the lists overlap (a daily a friend solved may also be
 * unplayed), so the client picks, per row, the newest item not already shown.
 *
 * Response:
 * {
 *   unplayed:         { count, items: Pick[] }  // past dailies you never submitted
 *   othersSolved:     { count, items: Pick[] }  // you submitted but didn't solve; someone else did
 *   friendsSolved:    { count, items: Pick[] }  // a friend solved it, you haven't
 *   solvableUnsolved: { count, items: Pick[] }  // you played it without solving it, and it has an
 *                                               // exact solution: past dailies and random frames,
 *                                               // newest play first (see services/solvability)
 * }
 * Pick = { id, name, dailyNumber, date, targetNumber, yourResult: number | null, friendName?: string }
 * (date and dailyNumber are null for a random frame)
 */
router.get('/suggestions', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const todayStart = new Date();
    todayStart.setUTCHours(0, 0, 0, 0);

    const friendships = await prisma.friendship.findMany({
      where: { status: 'ACCEPTED', OR: [{ userId: req.userId }, { friendId: req.userId }] },
      select: { userId: true, friendId: true },
    });
    const friendIds = new Set(friendships.map(f => (f.userId === req.userId ? f.friendId : f.userId)));

    const frames = await prisma.frame.findMany({
      where: { date: { not: null, lt: todayStart } },
      select: {
        id: true,
        name: true,
        date: true,
        targetNumber: true,
        gameResults: {
          select: { userId: true, solved: true, result: true, user: { select: { name: true } } },
        },
      },
      orderBy: { date: 'desc' },
    });

    type Pick = {
      id: string;
      name: string;
      dailyNumber: number | null;
      date: string | null;
      targetNumber: number;
      yourResult: number | null;
      friendName?: string;
    };
    const unplayed: Pick[] = [];
    const othersSolved: Pick[] = [];
    const friendsSolved: Pick[] = [];

    for (const frame of frames) {
      const mine = frame.gameResults.find(r => r.userId === req.userId);
      if (mine?.solved) continue;

      const pick: Pick = {
        id: frame.id,
        name: frame.name,
        dailyNumber: getDailyNumber(frame.name),
        date: frame.date!.toISOString(),
        targetNumber: frame.targetNumber,
        yourResult: mine?.result ?? null,
      };

      if (!mine) unplayed.push(pick);
      else if (frame.gameResults.some(r => r.solved && r.userId !== req.userId)) othersSolved.push(pick);

      const friendWin = frame.gameResults.find(r => r.solved && r.userId && friendIds.has(r.userId));
      if (friendWin) friendsSolved.push({ ...pick, friendName: friendWin.user?.name ?? 'A friend' });
    }

    // Played, not solved, and solvable. Built from your own results rather than the
    // dailies above, because it also covers random frames
    const unsolvedPlays = await prisma.gameResult.findMany({
      where: { userId: req.userId, solved: false },
      orderBy: { playedAt: 'desc' },
      select: {
        result: true,
        frame: { select: { id: true, name: true, date: true, targetNumber: true, closestPossible: true } },
      },
    });
    const solvableUnsolved: Pick[] = unsolvedPlays
      // Played by the asker by construction; today's and later dailies stay unpublished
      .filter(play => publishedSolvable(play.frame, true) === true)
      .map(play => ({
        id: play.frame.id,
        name: play.frame.name,
        dailyNumber: getDailyNumber(play.frame.name),
        date: play.frame.date?.toISOString() ?? null,
        targetNumber: play.frame.targetNumber,
        yourResult: play.result,
      }));

    const summarize = (list: Pick[]) => ({ count: list.length, items: list.slice(0, 5) });
    res.json({
      unplayed: summarize(unplayed),
      othersSolved: summarize(othersSolved),
      friendsSolved: summarize(friendsSolved),
      solvableUnsolved: summarize(solvableUnsolved),
    });
  } catch (error) {
    console.error('Suggestions error:', error);
    res.status(500).json({ error: 'Failed to get suggestions' });
  }
});

// =============================================================================
// PER-FRAME LEADERBOARD ENDPOINT
// =============================================================================

/**
 * GET /api/dashboard/leaderboard
 *
 * Returns ranked list of users for a specific frame (daily or random).
 *
 * RANKING ALGORITHM (multi-tier):
 * 1. Solved users ranked above unsolved
 * 2. Among equal solve status, closest to target wins
 * 3. Among equal distance, fastest time wins
 *
 * Query params:
 * - type: 'global' | 'friends' (defaults to 'global')
 * - frameId: Frame ID (defaults to today's frame)
 *
 * Response:
 * {
 *   leaderboard: [{
 *     rank: number,
 *     userId: string,
 *     name: string | null,
 *     duration: number | null,
 *     solved: boolean,
 *     result: number | null,
 *     difference: number | null  // Distance from target
 *   }],
 *   userRank: number | null,
 *   frameId: string,
 *   dailyNumber: number | null
 * }
 */
router.get('/leaderboard', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const type = (req.query.type as string) || 'global';
    let frameId = req.query.frameId as string;

    // If no frameId provided, use today's frame
    if (!frameId) {
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);

      const todayFrame = await prisma.frame.findUnique({
        where: { date: today },
      });

      if (!todayFrame) {
        return res.json({ leaderboard: [], userRank: null, frameId: null, dailyNumber: null });
      }
      frameId = todayFrame.id;
    }

    // Get the frame for daily number
    const frame = await prisma.frame.findUnique({
      where: { id: frameId },
    });

    if (!frame) {
      return res.status(404).json({ error: 'Frame not found' });
    }

    // Get user IDs to filter by (for friends leaderboard)
    let userIdFilter: string[] | undefined;

    if (type === 'friends') {
      // Get all accepted friendships
      const friendships = await prisma.friendship.findMany({
        where: {
          status: 'ACCEPTED',
          OR: [
            { userId: req.userId },
            { friendId: req.userId },
          ],
        },
      });

      // Extract friend IDs
      const friendIds = friendships.map(f =>
        f.userId === req.userId ? f.friendId : f.userId
      );

      // Include current user in friends leaderboard
      userIdFilter = [...friendIds, req.userId!];
    }

    // Get game results for this frame
    const results = await prisma.gameResult.findMany({
      where: {
        frameId,
        userId: userIdFilter ? { in: userIdFilter } : { not: null },
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
          },
        },
      },
    });

    const targetNumber = frame.targetNumber;

    // Exclude entries where no result was ever submitted (opened but never calculated)
    const submitted = results.filter(r => r.result !== null);

    const solved   = submitted.filter(r => r.solved);
    const unsolved = submitted.filter(r => !r.solved);

    // Solved → fastest first, overtime included (a 70s solve beats a 4min one)
    solved.sort((a, b) => (a.duration ?? Infinity) - (b.duration ?? Infinity));

    // Unsolved → closest to target, then submission time for ties
    unsolved.sort((a, b) => {
      const diffA = Math.abs(targetNumber - a.result!);
      const diffB = Math.abs(targetNumber - b.result!);
      if (diffA !== diffB) return diffA - diffB;
      return a.playedAt.getTime() - b.playedAt.getTime();
    });

    const sortedResults = [...solved, ...unsolved];

    // Build leaderboard with ranks
    const leaderboard = sortedResults.map((result, index) => ({
      rank: index + 1,
      userId: result.userId!,
      name: result.user?.name || result.user?.email?.split('@')[0] || 'Anonymous',
      duration: result.duration,
      solved: result.solved,
      result: result.result,
      difference: result.result !== null ? Math.abs(targetNumber - result.result) : null,
      playedAt: result.playedAt,
    }));

    // Find current user's rank
    const userRank = leaderboard.find(entry => entry.userId === req.userId)?.rank || null;

    res.json({
      leaderboard,
      userRank,
      frameId,
      dailyNumber: getDailyNumber(frame.name ?? null),
    });
  } catch (error) {
    console.error('Leaderboard error:', error);
    res.status(500).json({ error: 'Failed to get leaderboard' });
  }
});

/** You plus your accepted friends: the "Friends" scope of the leaderboards */
async function friendAndSelfIds(userId: string): Promise<string[]> {
  const friendships = await prisma.friendship.findMany({
    where: { status: 'ACCEPTED', OR: [{ userId }, { friendId: userId }] },
    select: { userId: true, friendId: true },
  });
  return [...friendships.map(f => (f.userId === userId ? f.friendId : f.userId)), userId];
}

// =============================================================================
// OVERALL LEADERBOARD ENDPOINT
// =============================================================================

/**
 * GET /api/dashboard/overall-leaderboard
 *
 * Returns top users by total points with current user's rank.
 * Points are pre-calculated by the daily batch job and stored in UserStats.
 *
 * Response:
 * {
 *   leaderboard: [{
 *     rank: number,
 *     userId: string,
 *     name: string | null,
 *     totalPoints: number
 *   }],
 *   userRank: number | null,
 *   userPoints: number,
 *   lastCalculated: string | null
 * }
 */
router.get('/overall-leaderboard', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    // ?filter=friends → only you and your accepted friends, ranked among yourselves
    const scope = req.query.filter === 'friends' ? await friendAndSelfIds(req.userId!) : undefined;

    // Get top 50 users by total points from cached UserStats
    const topStats = await prisma.userStats.findMany({
      where: {
        totalPoints: { gt: 0 },
        ...(scope && { userId: { in: scope } }),
      },
      orderBy: {
        totalPoints: 'desc',
      },
      take: 50,
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
          },
        },
      },
    });

    // Build leaderboard with ranks
    const leaderboard = topStats.map((stats, index) => ({
      rank: index + 1,
      userId: stats.userId,
      name: stats.user.name || stats.user.email.split('@')[0],
      totalPoints: stats.totalPoints,
    }));

    // Get current user's stats
    const currentUserStats = await prisma.userStats.findUnique({
      where: { userId: req.userId! },
    });

    // Find current user's rank (count users with more points + 1)
    let userRank: number | null = null;
    if (currentUserStats && currentUserStats.totalPoints > 0) {
      const usersAhead = await prisma.userStats.count({
        where: {
          totalPoints: { gt: currentUserStats.totalPoints },
          ...(scope && { userId: { in: scope } }),
        },
      });
      userRank = usersAhead + 1;
    }

    // Get last calculation time from most recent completed calculation
    const lastCalculation = await prisma.pointsCalculation.findFirst({
      where: { status: 'COMPLETED' },
      orderBy: { completedAt: 'desc' },
      select: { completedAt: true },
    });

    res.json({
      leaderboard,
      userRank,
      userPoints: currentUserStats?.totalPoints || 0,
      lastCalculated: lastCalculation?.completedAt?.toISOString() || null,
    });
  } catch (error) {
    console.error('Overall leaderboard error:', error);
    res.status(500).json({ error: 'Failed to get overall leaderboard' });
  }
});

// =============================================================================
// FRIENDS ACTIVITY ENDPOINT
// =============================================================================

/**
 * GET /api/dashboard/friends-activity
 *
 * Returns recent game results from friends.
 *
 * Query params:
 * - limit: Number of results to return (defaults to 20)
 *
 * Response:
 * {
 *   activity: [{
 *     id: string,
 *     userId: string,
 *     name: string | null,
 *     frameId: string,
 *     dailyNumber: number | null,
 *     solved: boolean,
 *     duration: number | null,
 *     playedAt: string
 *   }]
 * }
 */
router.get('/friends-activity', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const limit = parseInt(req.query.limit as string) || 20;

    // Get all accepted friendships
    const friendships = await prisma.friendship.findMany({
      where: {
        status: 'ACCEPTED',
        OR: [
          { userId: req.userId },
          { friendId: req.userId },
        ],
      },
    });

    // Extract friend IDs
    const friendIds = friendships.map(f =>
      f.userId === req.userId ? f.friendId : f.userId
    );

    if (friendIds.length === 0) {
      return res.json({ activity: [] });
    }

    // Get recent game results from friends
    const results = await prisma.gameResult.findMany({
      where: {
        userId: { in: friendIds },
        frame: {
          date: { not: null }, // Only daily challenges
        },
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
          },
        },
        frame: {
          select: {
            id: true,
            date: true,
            name: true,
          },
        },
      },
      orderBy: {
        playedAt: 'desc',
      },
      take: limit,
    });

    const activity = results.map(result => ({
      id: result.id,
      userId: result.userId!,
      name: result.user?.name || result.user?.email?.split('@')[0] || 'Friend',
      frameId: result.frameId,
      dailyNumber: getDailyNumber(result.frame.name ?? null),
      solved: result.solved,
      duration: result.duration,
      playedAt: result.playedAt.toISOString(),
    }));

    res.json({ activity });
  } catch (error) {
    console.error('Friends activity error:', error);
    res.status(500).json({ error: 'Failed to get friends activity' });
  }
});

// =============================================================================
// PLAY HISTORY ENDPOINT
// =============================================================================

/**
 * GET /api/dashboard/play-history
 *
 * Returns all frames played by the current user, most recent first.
 */
router.get('/play-history', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const results = await prisma.gameResult.findMany({
      where: { userId: req.userId! },
      include: {
        frame: {
          select: { id: true, name: true, date: true, targetNumber: true },
        },
      },
      orderBy: { playedAt: 'desc' },
    });

    const history = results.map(r => ({
      frameId: r.frameId,
      name: r.frame.name,
      date: r.frame.date ? r.frame.date.toISOString() : null,
      targetNumber: r.frame.targetNumber,
      solved: r.solved,
      result: r.result,
      duration: r.duration,
      playedAt: r.playedAt.toISOString(),
    }));

    res.json({ history });
  } catch (error) {
    console.error('Play history error:', error);
    res.status(500).json({ error: 'Failed to get play history' });
  }
});

// =============================================================================
// STATS ENDPOINT
// =============================================================================

/**
 * Compute aggregate stats for a given user.
 */
function sliceResults(results: { solved: boolean; result: number | null; duration: number | null; playedAt: Date; frame: { targetNumber: number; date: Date | null } }[], since: Date | undefined) {
  return since ? results.filter(r => r.playedAt >= since) : results;
}

function computeStatsFromResults(results: { solved: boolean; result: number | null; duration: number | null; playedAt: Date; frame: { targetNumber: number; date: Date | null } }[]) {
  const totalGamesPlayed = results.length;
  const solvedResults = results.filter(r => r.solved);
  const successRate = totalGamesPlayed > 0
    ? Math.round((solvedResults.length / totalGamesPlayed) * 100)
    : 0;

  const resultsWithValue = results.filter(r => r.result !== null);
  // "Avg. miss": how far off on the games not solved (solves would only drag it to 0,
  // and the success rate already says how often you solve)
  const missed = resultsWithValue.filter(r => !r.solved);
  const averageDistance = missed.length > 0
    ? Math.round(
        missed.reduce((sum, r) => sum + Math.abs(r.frame.targetNumber - r.result!), 0)
        / missed.length
      )
    : null;

  const solvedWithTime = solvedResults.filter(r => r.duration !== null && r.duration < 10000);
  const bestTime = solvedWithTime.length > 0
    ? Math.min(...solvedWithTime.map(r => r.duration!))
    : null;

  const perfectSolves = solvedResults.length;

  // How far from the target each game ended, in the game's three color bands
  // (exact = green, within 10 = yellow, further = gray). Drives the Stats tab bar chart.
  const distanceDist = { exact: 0, close: 0, further: 0 };
  for (const r of resultsWithValue) {
    const d = Math.abs(r.frame.targetNumber - r.result!);
    if (d === 0) distanceDist.exact++;
    else if (d <= 10) distanceDist.close++;
    else distanceDist.further++;
  }

  // A daily only counts toward the streak if it was solved on its own (UTC) day.
  // Past dailies played later still earn points but can't fill streak gaps.
  // A solved result can't be resubmitted, so playedAt is the solve time.
  const dayOf = (d: Date) => d.toISOString().split('T')[0];
  const solvedDailyDates = results
    .filter(r => r.solved && r.frame.date !== null && dayOf(r.playedAt) === dayOf(r.frame.date))
    .map(r => dayOf(r.frame.date!))
    .sort();

  let currentStreak = 0;
  let longestStreak = 0;

  if (solvedDailyDates.length > 0) {
    let tempStreak = 1;
    for (let i = 1; i < solvedDailyDates.length; i++) {
      const prev = new Date(solvedDailyDates[i - 1]);
      const curr = new Date(solvedDailyDates[i]);
      const diffDays = Math.round((curr.getTime() - prev.getTime()) / 86400000);
      if (diffDays === 1) {
        tempStreak++;
      } else {
        longestStreak = Math.max(longestStreak, tempStreak);
        tempStreak = 1;
      }
    }
    longestStreak = Math.max(longestStreak, tempStreak);

    const todayUTC = new Date();
    todayUTC.setUTCHours(0, 0, 0, 0);
    const todayStr = todayUTC.toISOString().split('T')[0];
    const yesterdayStr = new Date(todayUTC.getTime() - 86400000).toISOString().split('T')[0];

    const lastDate = solvedDailyDates[solvedDailyDates.length - 1];
    if (lastDate === todayStr || lastDate === yesterdayStr) {
      currentStreak = 1;
      for (let i = solvedDailyDates.length - 2; i >= 0; i--) {
        const expected = new Date(new Date(solvedDailyDates[i + 1]).getTime() - 86400000)
          .toISOString().split('T')[0];
        if (solvedDailyDates[i] === expected) {
          currentStreak++;
        } else {
          break;
        }
      }
    }
  }

  return { totalGamesPlayed, successRate, averageDistance, bestTime, perfectSolves, distanceDist, currentStreak, longestStreak };
}

async function computeStats(userId: string) {
  const now = new Date();
  const sincMonth = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const sinceWeek = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  // Fetch all game results once
  const results = await prisma.gameResult.findMany({
    where: { userId },
    include: {
      frame: { select: { targetNumber: true, date: true } },
    },
  });

  return {
    forever: computeStatsFromResults(results),
    month: computeStatsFromResults(sliceResults(results, sincMonth)),
    week: computeStatsFromResults(sliceResults(results, sinceWeek)),
  };
}

/**
 * GET /api/dashboard/stats
 *
 * Returns aggregate stats for the current user and optionally a friend.
 * Also returns the list of accepted friends for the comparison dropdown.
 *
 * Query params:
 * - compareWith: userId of a friend to compare against (optional)
 */
router.get('/stats', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const compareWithId = req.query.compareWith as string | undefined;

    // Any player can be compared (stats are public to signed-in players, see /player/:id)
    if (compareWithId) {
      const exists = await prisma.user.findUnique({ where: { id: compareWithId }, select: { id: true } });
      if (!exists) {
        return res.status(404).json({ error: 'Player not found' });
      }
    }

    // Get accepted friends for the dropdown
    const friendships = await prisma.friendship.findMany({
      where: {
        status: 'ACCEPTED',
        OR: [{ userId }, { friendId: userId }],
      },
      include: {
        user: { select: { id: true, name: true } },
        friend: { select: { id: true, name: true } },
      },
    });

    const friends = friendships.map(f =>
      f.userId === userId
        ? { id: f.friendId, name: f.friend.name }
        : { id: f.userId, name: f.user.name }
    );

    const myStats = await computeStats(userId);
    const friendStats = compareWithId ? await computeStats(compareWithId) : null;

    let friendName: string | null = null;
    if (compareWithId) {
      const friend = await prisma.user.findUnique({
        where: { id: compareWithId },
        select: { name: true },
      });
      friendName = friend?.name ?? 'Player';
    }

    res.json({ myStats, friendStats, friendName, friends });
  } catch (error) {
    console.error('Stats error:', error);
    res.status(500).json({ error: 'Failed to get stats' });
  }
});

/**
 * GET /api/dashboard/player/:id
 *
 * Player sheet, opened from any leaderboard row. Stats are visible to every
 * signed-in player, friend or not. Aggregates only: no email, no game list.
 *
 * Response:
 * {
 *   player: { id, name },
 *   rank: number | null, points: number,
 *   stats: { forever, month, week },
 *   friendship: 'self' | 'friends' | 'pending' | 'none'
 * }
 */
router.get('/player/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const playerId = req.params.id as string;
    const player = await prisma.user.findUnique({
      where: { id: playerId },
      select: { id: true, name: true, email: true, stats: { select: { totalPoints: true } } },
    });
    if (!player) {
      return res.status(404).json({ error: 'Player not found' });
    }

    const points = player.stats?.totalPoints ?? 0;
    const rank = points > 0
      ? (await prisma.userStats.count({ where: { totalPoints: { gt: points } } })) + 1
      : null;

    let friendship: 'self' | 'friends' | 'pending' | 'none' = 'self';
    if (playerId !== req.userId) {
      const link = await prisma.friendship.findFirst({
        where: {
          OR: [
            { userId: req.userId, friendId: playerId },
            { userId: playerId, friendId: req.userId },
          ],
        },
      });
      friendship = !link ? 'none' : link.status === 'ACCEPTED' ? 'friends' : 'pending';
    }

    res.json({
      // Same name fallback as the all-time leaderboard
      player: { id: player.id, name: player.name || player.email.split('@')[0] },
      rank,
      points,
      stats: await computeStats(playerId),
      friendship,
    });
  } catch (error) {
    console.error('Player sheet error:', error);
    res.status(500).json({ error: 'Failed to get player' });
  }
});

export default router;
