/**
 * =============================================================================
 * SHORTCUTS (Dashboard/Shortcuts.tsx)
 * =============================================================================
 *
 * "Jump to" list at the top of the Daily tab, so regular players don't have
 * to page back through the calendar to find something to play:
 *   - dailies a friend solved and you haven't
 *   - past dailies you haven't played
 *   - dailies you didn't solve but someone else did
 *   - frames you played without solving that have an exact solution
 *     (past dailies and random frames; told only once the daily is over)
 * Two rows are shown, "Show more" reveals the others. Today's daily isn't
 * included: the dock below already has a button for it. The whole block is
 * hidden when everything is done. Rules: TECHNICAL_SPECIFICATION.md, 8.5.
 *
 * @module client/components/Dashboard/Shortcuts
 */

import { useEffect, useState } from 'react';
import { dashboardApi, SuggestionGroup, SuggestionPick, SuggestionsResponse } from '../../api';

/** Rows shown before "Show more" is tapped: keeps the calendar close to the top. */
const COLLAPSED_ROWS = 2;
/** Most rows ever shown, once unfolded. */
const MAX_ROWS = 10;

interface ShortcutsProps {
  onPlayFrame: (frameId: string, frameName?: string) => void;
}

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

function awayText(p: SuggestionPick): string {
  return p.yourResult != null ? `you were ${Math.abs(p.targetNumber - p.yourResult)} away` : '';
}

interface Row {
  pick: SuggestionPick;
  title: string;
  detail: string;
  /** How many other items the category holds; only set on its first row. */
  moreCount: number;
}

/**
 * Turns the server's overlapping lists into rows, each frame listed once:
 * the newest item of every category first, then the second newest, and so on.
 */
export function buildRows(data: SuggestionsResponse): Row[] {
  // A daily a friend solved is also in "others solved" or "not played". It must stay
  // under the friend's name: otherwise the name comes and goes as other dailies get solved
  const solvedByFriend = new Set(data.friendsSolved.items.map(p => p.id));

  type Category = { count: number; picks: SuggestionPick[]; title: (p: SuggestionPick) => string; detail: (p: SuggestionPick) => string };
  const category = (group: SuggestionGroup, title: string, detail: Category['detail']): Category => {
    const picks = group.items.filter(p => !solvedByFriend.has(p.id));
    // Those listed under a friend's name don't count as "more" here
    return { count: group.count - (group.items.length - picks.length), picks, title: () => title, detail };
  };

  const categories: Category[] = [
    {
      count: data.friendsSolved.count,
      picks: data.friendsSolved.items,
      title: p => `Solved by ${p.friendName ?? 'a friend'}`,
      detail: p => p.yourResult != null ? awayText(p) : 'not played',
    },
    category(data.unplayed, 'Not played yet', () => ''),
    category(data.othersSolved, 'Others solved it, you didn\u2019t', awayText),
    // Older servers don't send it: the category is simply left out
    ...(data.solvableUnsolved ? [category(data.solvableUnsolved, 'Solvable, you didn\u2019t solve it', awayText)] : []),
  ];

  const shown = new Set<string>();
  const started = new Set<Category>();
  const rows: Row[] = [];
  // Each round takes the newest item left in every category, until a round finds nothing
  let added = true;
  while (added) {
    added = false;
    for (const cat of categories) {
      const pick = cat.picks.find(p => !shown.has(p.id));
      if (!pick) continue;
      rows.push({
        pick,
        title: cat.title(pick),
        detail: cat.detail(pick),
        moreCount: started.has(cat) ? 0 : cat.count - 1,
      });
      shown.add(pick.id);
      started.add(cat);
      added = true;
    }
  }
  return rows.slice(0, MAX_ROWS);
}

export default function Shortcuts({ onPlayFrame }: ShortcutsProps) {
  const [data, setData] = useState<SuggestionsResponse | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    // Older servers don't have the endpoint yet: just show nothing
    dashboardApi.getSuggestions().then(setData).catch(() => setData(null));
  }, []);

  if (!data) return null;

  const rows = buildRows(data);
  if (rows.length === 0) return null;

  return (
    <section className="shortcuts">
      <h3 className="section-label">Jump to</h3>
      <ul className="list">
        {(expanded ? rows : rows.slice(0, COLLAPSED_ROWS)).map(({ pick, title, detail, moreCount }) => {
          // Random frames have a name but no number or date
          const name = pick.name ?? `Daily #${pick.dailyNumber}`;
          // Unfolded, the others are listed below: the count would only confuse
          const more = !expanded && moreCount > 0 ? `+${moreCount} more` : '';
          const extra = [name, pick.date ? shortDate(pick.date) : '', detail, more].filter(Boolean).join(' · ');
          return (
            <li key={pick.id} className="srow">
              <div>
                <b>{title}</b>
                <span className="sub">{extra}</span>
              </div>
              <button className="btn mini ink" onClick={() => onPlayFrame(pick.id, name)}>
                {pick.yourResult != null ? 'Try again' : 'Play'}
              </button>
            </li>
          );
        })}
      </ul>
      {rows.length > COLLAPSED_ROWS && (
        <button className="btn text wide" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </section>
  );
}
