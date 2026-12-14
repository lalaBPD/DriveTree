import type { CommitRecord } from '../types/drivetree';

export const LANE_COLORS = [
  '#3b82f6', // Blue
  '#a855f7', // Purple
  '#10b981', // Emerald
  '#f59e0b', // Amber
  '#ec4899', // Pink
  '#06b6d4', // Cyan
];

export interface GraphSegment {
  fromLane: number;
  toLane: number;
  kind: 'top-in' | 'bottom-out' | 'pass-through';
  color: string;
}

export interface CommitGraphRow {
  sha: string;
  lane: number;
  color: string;
  isMerge: boolean;
  segments: GraphSegment[];
  maxLane: number;
}

/**
 * Computes per-row lane indices and SVG edge segments for a topologically ordered commit list.
 */
export function computeGraphLayout(commits: CommitRecord[]): CommitGraphRow[] {
  let activeLanes: Array<string | null> = [];
  let maxLaneOverall = 0;

  const rows: CommitGraphRow[] = commits.map((commit) => {
    const incomingLanes = [...activeLanes];
    let lane = activeLanes.indexOf(commit.sha);

    if (lane === -1) {
      const freeSlot = activeLanes.indexOf(null);
      if (freeSlot !== -1) {
        lane = freeSlot;
      } else {
        lane = activeLanes.length;
        activeLanes.push(commit.sha);
      }
    }

    const segments: GraphSegment[] = [];

    // Incoming vertical edges from previous row into this row
    for (let i = 0; i < incomingLanes.length; i += 1) {
      const targetSha = incomingLanes[i];
      if (!targetSha) continue;
      if (targetSha === commit.sha) {
        segments.push({
          fromLane: i,
          toLane: lane,
          kind: 'top-in',
          color: LANE_COLORS[i % LANE_COLORS.length],
        });
      }
    }

    // Build next row's active lanes
    const nextLanes = [...activeLanes];
    // Clear any extra slots pointing to this commit (converged branches)
    for (let i = 0; i < nextLanes.length; i += 1) {
      if (nextLanes[i] === commit.sha) {
        nextLanes[i] = null;
      }
    }

    const parents = commit.parents || [];
    if (parents.length > 0) {
      // First parent continues on the same lane if not already tracked elsewhere
      const p0 = parents[0];
      const existingP0 = nextLanes.indexOf(p0);
      if (existingP0 !== -1 && existingP0 !== lane) {
        segments.push({
          fromLane: lane,
          toLane: existingP0,
          kind: 'bottom-out',
          color: LANE_COLORS[existingP0 % LANE_COLORS.length],
        });
      } else {
        nextLanes[lane] = p0;
        segments.push({
          fromLane: lane,
          toLane: lane,
          kind: 'bottom-out',
          color: LANE_COLORS[lane % LANE_COLORS.length],
        });
      }

      // Additional parents (merge commit)
      for (let pIdx = 1; pIdx < parents.length; pIdx += 1) {
        const parentSha = parents[pIdx];
        let pLane = nextLanes.indexOf(parentSha);
        if (pLane === -1) {
          const free = nextLanes.indexOf(null);
          if (free !== -1) {
            pLane = free;
          } else {
            pLane = nextLanes.length;
            nextLanes.push(null);
          }
          nextLanes[pLane] = parentSha;
        }
        segments.push({
          fromLane: lane,
          toLane: pLane,
          kind: 'bottom-out',
          color: LANE_COLORS[pLane % LANE_COLORS.length],
        });
      }
    }

    // Pass-through lanes (active lanes that did not terminate on this commit)
    for (let i = 0; i < incomingLanes.length; i += 1) {
      const targetSha = incomingLanes[i];
      if (targetSha && targetSha !== commit.sha && nextLanes[i] === targetSha) {
        segments.push({
          fromLane: i,
          toLane: i,
          kind: 'pass-through',
          color: LANE_COLORS[i % LANE_COLORS.length],
        });
      }
    }

    // Trim trailing nulls
    while (nextLanes.length > 0 && nextLanes[nextLanes.length - 1] === null) {
      nextLanes.pop();
    }

    maxLaneOverall = Math.max(maxLaneOverall, lane, nextLanes.length - 1);
    activeLanes = nextLanes;

    return {
      sha: commit.sha,
      lane,
      color: LANE_COLORS[lane % LANE_COLORS.length],
      isMerge: parents.length > 1,
      segments,
      maxLane: maxLaneOverall,
    };
  });

  return rows.map((r) => ({ ...r, maxLane: Math.max(r.maxLane, maxLaneOverall) }));
}
