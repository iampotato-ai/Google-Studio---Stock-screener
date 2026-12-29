/**
 * Theme Radar Alert Service
 *
 * Reuses the existing PostgreSQL "Alert" table (zero schema migrations) with `symbol`
 * prefixed by `THEME:<themeId>` (or `THEME:*` for any sub-theme) and `conditionType`:
 *  - THEME_HEAT_ABOVE     (fires when sub-theme heatScore >= threshold)
 *  - THEME_EARLY_FLIP     (fires when sub-theme hits RRG 'Early Flip' status)
 *  - THEME_BREADTH_THRUST (fires when sub-theme >50 DMA flips <30% -> >=65%)
 */

import { prisma } from '../db/prisma.js';

export type ThemeAlertCondition =
  | 'THEME_HEAT_ABOVE'
  | 'THEME_EARLY_FLIP'
  | 'THEME_BREADTH_THRUST';

export interface ThemeAlertRow {
  id: number;
  themeId: string;
  themeLabel: string;
  conditionType: ThemeAlertCondition;
  threshold: number | null;
  isActive: boolean;
  lastTriggered: string | null;
  createdAt: string;
}

export interface EvaluatedThemeMatch {
  alertId: number;
  themeId: string;
  themeName: string;
  conditionType: ThemeAlertCondition;
  threshold: number | null;
  detail: string;
  heatScore: number;
  breadth50Pct: number;
}

const THEME_PREFIX = 'THEME:';
const ALLOWED_CONDITIONS = new Set<ThemeAlertCondition>([
  'THEME_HEAT_ABOVE',
  'THEME_EARLY_FLIP',
  'THEME_BREADTH_THRUST',
]);

function slugId(raw: string): string {
  const s = String(raw || '').trim();
  if (!s || s === '*' || s.toUpperCase() === 'ALL') return '*';
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || '*';
}

function ownerWhere(userIdHash: number): any {
  if (!userIdHash || userIdHash === 0) {
    return { OR: [{ userId: null }, { userId: 0 }] };
  }
  return { userId: userIdHash };
}

function formatThemeLabel(themeId: string, nameMap?: Map<string, string>): string {
  if (themeId === '*') return 'Any Sub-Theme';
  if (nameMap?.has(themeId)) return nameMap.get(themeId)!;
  return themeId
    .split('-')
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function mapDbRow(row: any, nameMap?: Map<string, string>): ThemeAlertRow {
  const rawSym = String(row.symbol || '');
  const themeId = rawSym.startsWith(THEME_PREFIX) ? rawSym.slice(THEME_PREFIX.length) : rawSym;
  return {
    id: Number(row.id),
    themeId,
    themeLabel: formatThemeLabel(themeId, nameMap),
    conditionType: (ALLOWED_CONDITIONS.has(row.conditionType) ? row.conditionType : 'THEME_HEAT_ABOVE') as ThemeAlertCondition,
    threshold: row.threshold !== null && row.threshold !== undefined ? Number(row.threshold) : null,
    isActive: Number(row.isActive) === 1,
    lastTriggered: row.lastTriggered ? new Date(row.lastTriggered).toISOString() : null,
    createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
  };
}

export function isThemeAlertSymbol(symbol: any): boolean {
  return String(symbol || '').toUpperCase().startsWith(THEME_PREFIX);
}

export async function listThemeAlerts(
  userIdHash: number,
  nameMap?: Map<string, string>
): Promise<ThemeAlertRow[]> {
  const rows = await prisma.alert.findMany({
    where: {
      AND: [
        ownerWhere(userIdHash),
        { symbol: { startsWith: THEME_PREFIX } },
      ],
    },
    orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
    take: 100,
  });
  return rows.map((r: any) => mapDbRow(r, nameMap));
}

export async function createThemeAlert(
  userIdHash: number,
  input: {
    themeId?: string;
    conditionType?: string;
    threshold?: number | null;
  },
  nameMap?: Map<string, string>
): Promise<ThemeAlertRow> {
  const cond = String(input.conditionType || '').trim().toUpperCase() as ThemeAlertCondition;
  if (!ALLOWED_CONDITIONS.has(cond)) {
    throw new Error('Invalid theme alert condition type');
  }
  const cleanThemeId = slugId(String(input.themeId || '*'));
  const dbSymbol = `${THEME_PREFIX}${cleanThemeId}`;
  const threshold =
    cond === 'THEME_HEAT_ABOVE'
      ? Math.max(10, Math.min(100, Math.round(Number(input.threshold) || 60)))
      : null;

  // Deduplicate identical active rules for this user
  const existing = await prisma.alert.findFirst({
    where: {
      AND: [
        ownerWhere(userIdHash),
        { symbol: dbSymbol, conditionType: cond, isActive: 1 },
      ],
    },
  });
  if (existing) {
    if (cond === 'THEME_HEAT_ABOVE' && existing.threshold !== threshold) {
      const updated = await prisma.alert.update({
        where: { id: existing.id },
        data: { threshold },
      });
      return mapDbRow(updated, nameMap);
    }
    return mapDbRow(existing, nameMap);
  }

  const created = await prisma.alert.create({
    data: {
      userId: userIdHash === 0 ? null : userIdHash,
      symbol: dbSymbol,
      conditionType: cond,
      threshold,
      isActive: 1,
      lastTriggered: null,
    },
  });
  return mapDbRow(created, nameMap);
}

export async function rearmThemeAlert(
  userIdHash: number,
  alertId: number,
  nameMap?: Map<string, string>
): Promise<ThemeAlertRow | null> {
  const row = await prisma.alert.findFirst({
    where: {
      AND: [
        ownerWhere(userIdHash),
        { id: alertId, symbol: { startsWith: THEME_PREFIX } },
      ],
    },
  });
  if (!row) return null;
  const updated = await prisma.alert.update({
    where: { id: row.id },
    data: { isActive: 1 },
  });
  return mapDbRow(updated, nameMap);
}

export async function deleteThemeAlert(userIdHash: number, alertId: number): Promise<boolean> {
  const res = await prisma.alert.deleteMany({
    where: {
      AND: [
        ownerWhere(userIdHash),
        { id: alertId, symbol: { startsWith: THEME_PREFIX } },
      ],
    },
  });
  return res.count > 0;
}

export interface EvaluatableThemeRow {
  id: string;
  name: string;
  heatScore: number;
  breadth50Pct: number;
  breadthThrust?: { kind: 'thrust' | 'surge'; fromDate: string; fromPct: number; toPct: number; jumpPp: number } | null;
}

export async function evaluateThemeAlerts(params: {
  userIdHash?: number | null; // pass null/undefined to evaluate across all users (cron)
  themes: EvaluatableThemeRow[];
  earlyFlipIds: Set<string>;
}): Promise<{ triggered: EvaluatedThemeMatch[]; checkedCount: number }> {
  const whereClause: any = {
    isActive: 1,
    symbol: { startsWith: THEME_PREFIX },
  };
  if (params.userIdHash !== undefined && params.userIdHash !== null) {
    Object.assign(whereClause, ownerWhere(params.userIdHash));
  }

  const active = await prisma.alert.findMany({ where: whereClause });
  if (!active.length) return { triggered: [], checkedCount: 0 };

  const byId = new Map<string, EvaluatableThemeRow>();
  for (const t of params.themes || []) byId.set(t.id, t);

  const triggered: EvaluatedThemeMatch[] = [];
  const now = new Date();

  for (const row of active) {
    const rawSym = String(row.symbol || '');
    const targetId = rawSym.slice(THEME_PREFIX.length);
    const cond = row.conditionType as ThemeAlertCondition;
    const candidates = targetId === '*' ? params.themes : (byId.has(targetId) ? [byId.get(targetId)!] : []);
    if (!candidates.length) continue;

    let hit: { theme: EvaluatableThemeRow; detail: string } | null = null;

    if (cond === 'THEME_HEAT_ABOVE') {
      const thresh = Number(row.threshold ?? 60);
      const best = [...candidates]
        .filter(t => t.heatScore >= thresh)
        .sort((a, b) => b.heatScore - a.heatScore)[0];
      if (best) {
        hit = { theme: best, detail: `Heat ${best.heatScore} ≥ ${thresh} (>50 DMA ${best.breadth50Pct}%)` };
      }
    } else if (cond === 'THEME_EARLY_FLIP') {
      const best = [...candidates]
        .filter(t => params.earlyFlipIds.has(t.id))
        .sort((a, b) => b.heatScore - a.heatScore)[0];
      if (best) {
        hit = { theme: best, detail: `Early Flip triggered (Heat ${best.heatScore}, >50 DMA ${best.breadth50Pct}%)` };
      }
    } else if (cond === 'THEME_BREADTH_THRUST') {
      const best = [...candidates]
        .filter(t => t.breadthThrust?.kind === 'thrust')
        .sort((a, b) => (b.breadthThrust?.jumpPp || 0) - (a.breadthThrust?.jumpPp || 0))[0];
      if (best && best.breadthThrust) {
        hit = {
          theme: best,
          detail: `Breadth Thrust ${best.breadthThrust.fromPct}% → ${best.breadthThrust.toPct}% (+${best.breadthThrust.jumpPp}pp)`,
        };
      }
    }

    if (hit) {
      await prisma.alert.update({
        where: { id: row.id },
        data: { isActive: 0, lastTriggered: now },
      });
      triggered.push({
        alertId: row.id,
        themeId: hit.theme.id,
        themeName: hit.theme.name,
        conditionType: cond,
        threshold: row.threshold !== null && row.threshold !== undefined ? Number(row.threshold) : null,
        detail: hit.detail,
        heatScore: hit.theme.heatScore,
        breadth50Pct: hit.theme.breadth50Pct,
      });
    }
  }

  return { triggered, checkedCount: active.length };
}
