/**
 * Theme Phrase Spike Detector Service
 *
 * Counts distinct companies mentioning catalyst/theme phrases across:
 *   1. CorporateEvent filings (PostgreSQL, full 6-8 month historical baseline)
 *   2. Newsdesk articles (local SQLite data/newsdesk.db — corroborating live media breadth)
 *   3. Cached AI Concall Audits (data/ai_concall_audit_cache.json)
 *   4. Cached EP Event Briefs (data/ep_event_brief_cache.json)
 *
 * Cross-checks every phrase against live price action (avg/median 1M return & % above 50 DMA)
 * to separate real institutional themes from one-off hype. Provides on-demand 7-day cached AI
 * narrative synthesis (Nemotron -> Gemini pipeline).
 */

import fs from 'node:fs';
import path from 'node:path';
import { prisma } from '../db/prisma.js';
import { getRecentArticles } from './newsdesk/db.js';
import { createGeminiClient, FALLBACK_GEMINI_MODELS } from './geminiClient.js';
import { schedulePgCachePersist } from '../utils/persistentJsonCache.js';

export type PhraseVerdict = 'Confirmed Theme' | 'Early Watch' | 'Hype / Fade' | 'Quiet / Cooling';
export type PhraseWindowDays = 30 | 60;

export interface PhraseEvidenceSnippet {
  symbol: string;
  date: string;
  source: 'Filing' | 'News' | 'Concall' | 'EP Brief';
  text: string;
  ret1m: number | null;
}

export interface PhraseMentionedStock {
  symbol: string;
  name: string;
  sector: string;
  industry: string;
  close: number | null;
  ret1m: number | null;
  ret3m: number | null;
  above50Dma: boolean | null;
  rvol: number | null;
  sources: Array<'Filing' | 'News' | 'Concall' | 'EP Brief'>;
  recentCount: number;
  latestDate: string;
  latestSnippet: string;
}

export interface PhraseSpikeAiBrief {
  phraseId: string;
  verdict_headline: string;
  is_real_theme: 'Real Theme' | 'Early Catalyst' | 'Narrative Hype' | 'Mixed';
  why_now: string;
  risk_to_watch: string;
  related_keywords: string[];
  model_used: string;
  provider: 'nim' | 'gemini';
  generated_at: string;
}

export interface PhraseSpikeEntry {
  id: string;
  label: string;
  category: string;
  searchQuery: string;
  verdict: PhraseVerdict;
  velocityScore: number;
  spikeRatio: number | null; // Filings-anchored recent monthly rate / baseline monthly rate
  recentFilingCos: number;
  priorFilingCos: number;
  recentMonthlyFilingRate: number;
  baselineMonthlyFilingRate: number;
  recentNewsCos: number;
  recentNewsArticles: number;
  recentAuditCos: number;
  totalRecentCos: number;
  crossSourceCount: number;
  avgRet1m: number | null;
  medianRet1m: number | null;
  avgRet3m: number | null;
  pctAbove50Dma: number | null;
  pctPositive1m: number | null;
  topStocks: PhraseMentionedStock[];
  recentSnippets: PhraseEvidenceSnippet[];
  aiBrief: PhraseSpikeAiBrief | null;
}

export interface PhraseSpikeResult {
  windowDays: PhraseWindowDays;
  baselineDays: number;
  kpis: {
    confirmedThemes: number;
    earlyWatchCount: number;
    hypeFadeCount: number;
    filingsScanned: number;
    newsArticlesScanned: number;
    auditsScanned: number;
    phrasesTracked: number;
  };
  categories: string[];
  spikes: PhraseSpikeEntry[];
  computedAt: string;
  cacheHit: boolean;
}

interface PhraseDef {
  id: string;
  label: string;
  category: string;
  searchQuery: string;
  regex: RegExp;
}

interface TextDoc {
  symbol: string;
  dateMs: number;
  dateStr: string;
  source: 'Filing' | 'News' | 'Concall' | 'EP Brief';
  text: string;
}

const RESULT_CACHE_TTL_MS = 10 * 60 * 1000; // 10 min
const AI_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const BASELINE_DAYS = 180;

const BOILERPLATE_FILING_RE = /\b(closure of trading window|trading window|scrutinizer|postal ballot|record date|newspaper publication|newspaper advertisement|share transfer|loss of share certificate|duplicate share certificate|intimation of schedule of analyst|analyst\/institutional investor meet|investor meet|annual general meeting|resignation of|change in management|esop|allotment of equity shares under esop|dematerialisation|regulation 74\(5\))\b/i;

const PHRASE_CATALOG: PhraseDef[] = [
  // Power & Grid
  { id: 'data-center', label: 'Data Center', category: 'AI & Tech', searchQuery: 'data center, hyperscale, cooling', regex: /\b(data cent(?:er|re)s?|hyperscal(?:e|er)|colocation|dc capacity)\b/i },
  { id: 'transformer', label: 'Transformers', category: 'Power & Grid', searchQuery: 'transformer, crgo, bushing', regex: /\b(transformers?|distribution transformer|power transformer|crgo)\b/i },
  { id: 'hvdc-grid', label: 'HVDC / Grid Capex', category: 'Power & Grid', searchQuery: 'hvdc, grid, substation', regex: /\b(hvdc|grid capex|grid modernization|grid expansion|smart grid|sub-?station)\b/i },
  { id: 'power-transmission', label: 'Power Transmission', category: 'Power & Grid', searchQuery: 'transmission, tower, conductor', regex: /\b(power transmission|transmission line|t&d|transmission project|transmission tower)\b/i },
  { id: 'switchgear', label: 'Switchgear', category: 'Power & Grid', searchQuery: 'switchgear, gis, circuit breaker', regex: /\b(switchgears?|circuit breaker|gas insulated switchgear)\b/i },
  { id: 'cables-wires', label: 'Cables & Wires', category: 'Power & Grid', searchQuery: 'cable, wire, conductor', regex: /\b(cables?\s*(?:&|and)\s*wires?|power cable|ehv cable|optical fibre|optical fiber|conductors?)\b/i },
  { id: 'smart-meter', label: 'Smart Meters', category: 'Power & Grid', searchQuery: 'smart meter, ami', regex: /\b(smart meters?|advanced metering|ami project|prepaid meter)\b/i },
  { id: 'turbines-genset', label: 'Turbines & Generators', category: 'Power & Grid', searchQuery: 'turbine, generator, boiler', regex: /\b(steam turbine|gas turbine|wind turbine|genset|power generator|heat recovery)\b/i },

  // AI & Tech
  { id: 'artificial-intel', label: 'Artificial Intelligence', category: 'AI & Tech', searchQuery: 'ai, cloud, analytics', regex: /\b(artificial intelligence|generative ai|gen ?ai|ai platform|ai infrastructure|ai cloud|ai chip|ai-led|gpu)\b/i },
  { id: 'semiconductor', label: 'Semiconductors / OSAT', category: 'AI & Tech', searchQuery: 'semiconductor, osat, wafer', regex: /\b(semiconductors?|semicon|osat|atmp|chip manufactur|fabless|wafer)\b/i },
  { id: 'ems-pcb', label: 'Electronics Mfg (EMS/PCB)', category: 'AI & Tech', searchQuery: 'ems, pcb, electronics', regex: /\b(electronics manufactur|\bems\b|printed circuit board|\bpcb\b|pcba|box build)\b/i },
  { id: 'cloud-cyber', label: 'Cloud & Cybersecurity', category: 'AI & Tech', searchQuery: 'cloud, cyber, saas', regex: /\b(cyber ?security|cloud infrastructure|cloud migration|saas platform|sovereign cloud)\b/i },
  { id: 'robotics-auto', label: 'Robotics & Automation', category: 'AI & Tech', searchQuery: 'automation, robotics, iot', regex: /\b(industrial automation|robotics|factory automation|smart manufacturing|industry 4\.0)\b/i },
  { id: 'cooling-hvac', label: 'Cooling / HVAC / Chillers', category: 'AI & Tech', searchQuery: 'cooling, hvac, chiller', regex: /\b(liquid cooling|cooling tower|chiller|hvac|precision cooling|thermal management)\b/i },

  // Defense & Aero
  { id: 'defence-orders', label: 'Defense & Aerospace', category: 'Defense & Aero', searchQuery: 'defense, aerospace, radar', regex: /\b(defen[cs]e|aerospace|ministry of defen[cs]e|hal order|drdo|indigeni[sz]ation)\b/i },
  { id: 'missile-radar', label: 'Missiles, Radar & EW', category: 'Defense & Aero', searchQuery: 'radar, missile, sonar', regex: /\b(missiles?|radar|electronic warfare|sonar|ammunition|artillery|armoured)\b/i },
  { id: 'drones-uav', label: 'Drones / UAVs', category: 'Defense & Aero', searchQuery: 'drone, uav, autonomous', regex: /\b(drones?|uavs?|unmanned aerial|loitering munition|counter-?drone)\b/i },
  { id: 'shipbuilding', label: 'Shipbuilding & Maritime', category: 'Defense & Aero', searchQuery: 'shipbuilding, naval, port', regex: /\b(shipbuilding|shipyard|naval vessel|warship|offshore vessel|maritime|submarine)\b/i },

  // Energy Transition
  { id: 'solar-power', label: 'Solar Modules & EPC', category: 'Energy Transition', searchQuery: 'solar, pv, inverter', regex: /\b(solar module|solar cell|solar epc|solar park|solar project|rooftop solar|wafer.*solar|solar power)\b/i },
  { id: 'bess-storage', label: 'BESS / Battery Storage', category: 'Energy Transition', searchQuery: 'bess, battery, storage', regex: /\b(\bbess\b|battery energy storage|energy storage system|lithium[- ]?ion|gigafactory|pumped hydro)\b/i },
  { id: 'green-hydrogen', label: 'Green Hydrogen & CBG', category: 'Energy Transition', searchQuery: 'hydrogen, electrolyser, biogas', regex: /\b(green hydrogen|electroly[sz]er|green ammonia|biogas|\bcbg\b|compressed bio-?gas)\b/i },
  { id: 'wind-renewable', label: 'Wind & Renewables', category: 'Energy Transition', searchQuery: 'wind, renewable, hybrid', regex: /\b(wind energy|wind power|renewable energy|round-?the-?clock|rtc power|hybrid power)\b/i },
  { id: 'ethanol-biofuel', label: 'Ethanol & Biofuels', category: 'Energy Transition', searchQuery: 'ethanol, biofuel, distillery', regex: /\b(ethanol|biofuel|bio-?diesel|grain distillery|sugar.*blending)\b/i },
  { id: 'nuclear-power', label: 'Nuclear Power', category: 'Energy Transition', searchQuery: 'nuclear, smr', regex: /\b(nuclear power|nuclear plant|npcil|small modular reactor|\bsmr\b)\b/i },
  { id: 'city-gas', label: 'City Gas & LNG', category: 'Energy Transition', searchQuery: 'gas, pipeline, lng', regex: /\b(city gas|cng station|\blng\b|gas pipeline|png connection)\b/i },

  // Chemicals & China+1
  { id: 'specialty-chem', label: 'Specialty Chemicals', category: 'Chemicals & China+1', searchQuery: 'specialty chemical, intermediate', regex: /\b(specialty chemical|speciality chemical|fine chemical|performance chemical|custom synthesis)\b/i },
  { id: 'fluorochem', label: 'Fluorochemicals / Ref. Gas', category: 'Chemicals & China+1', searchQuery: 'fluoro, refrigerant, ptfe', regex: /\b(fluorochemical|fluoropolymer|refrigerant gas|\bptfe\b|hfc|hfo)\b/i },
  { id: 'agrochem', label: 'Agrochemicals', category: 'Chemicals & China+1', searchQuery: 'agrochemical, crop protection', regex: /\b(agrochemical|crop protection|pesticide|herbicide|fungicide|insecticide)\b/i },
  { id: 'electronic-chem', label: 'Battery / Electronic Chem', category: 'Chemicals & China+1', searchQuery: 'electrolyte, dielectric, chemical', regex: /\b(electrolyte|dielectric fluid|transformer oil|electronic chemical|cathode material|anode material)\b/i },
  { id: 'china-plus-one', label: 'China+1 / Import Sub.', category: 'Chemicals & China+1', searchQuery: 'china, import substitution, export', regex: /\b(china\s*\+\s*1|china plus one|import substitution|anti-?dumping|supply chain diversification|backward integration)\b/i },

  // Infra & Rail
  { id: 'railways-kavach', label: 'Railways & Kavach', category: 'Infra & Rail', searchQuery: 'railway, kavach, locomotive', regex: /\b(railways?|kavach|locomotive|vande bharat|rolling stock|rail coach|freight corridor|signalling)\b/i },
  { id: 'metro-urban', label: 'Metro & Urban Transit', category: 'Infra & Rail', searchQuery: 'metro, transit, tunnel', regex: /\b(metro rail|metro project|tunnel boring|elevated corridor|rapid transit)\b/i },
  { id: 'highways-epc', label: 'Highways, Roads & EPC', category: 'Infra & Rail', searchQuery: 'highway, road, epc', regex: /\b(highway project|nhai|\bham project\b|expressway|road construction|epc contract|epc order)\b/i },
  { id: 'water-infra', label: 'Water & Wastewater', category: 'Infra & Rail', searchQuery: 'water, stp, pipeline', regex: /\b(water treatment|wastewater|sewage treatment|\bstp\b|desalination|jal jeevan|water supply project)\b/i },
  { id: 'real-estate', label: 'Real Estate & Pre-Sales', category: 'Infra & Rail', searchQuery: 'real estate, township, residential', regex: /\b(pre-?sales|bookings|residential project|commercial tower|gross development value|\bgdv\b|land parcel)\b/i },

  // Healthcare & CDMO
  { id: 'cdmo-crams', label: 'CDMO / CRAMS / GLP-1', category: 'Healthcare & CDMO', searchQuery: 'cdmo, crams, peptide', regex: /\b(\bcdmo\b|\bcrams\b|contract manufacturing|glp-?1|peptides?|biologics|biosimilar)\b/i },
  { id: 'usfda-api', label: 'USFDA & API Approvals', category: 'Healthcare & CDMO', searchQuery: 'usfda, api, pharma', regex: /\b(usfda|anda approval|eir received|form 483|zero observations|api facility|bulk drug)\b/i },
  { id: 'hospital-exp', label: 'Hospital Bed Expansion', category: 'Healthcare & CDMO', searchQuery: 'hospital, beds, healthcare', regex: /\b(hospital expansion|bed capacity|new hospital|beds added|occupancy|arpob|diagnostics)\b/i },

  // Auto & EV
  { id: 'ev-mobility', label: 'EV & Charging Infra', category: 'Auto & EV', searchQuery: 'ev, electric vehicle, charging', regex: /\b(electric vehicle|\bev\b battery|ev charging|ev charger|e-?mobility|electric bus|e2w|e3w)\b/i },
  { id: 'auto-exports', label: 'Auto Components / OEM', category: 'Auto & EV', searchQuery: 'auto, powertrain, forging', regex: /\b(tier-?1.*auto|auto component|powertrain|forging|die casting|adas|premium suv)\b/i },

  // Metals & Policy
  { id: 'critical-minerals', label: 'Critical Minerals & Metals', category: 'Metals & Policy', searchQuery: 'copper, aluminium, lithium', regex: /\b(critical mineral|rare earth|copper foil|copper tube|aluminium extrusion|lithium mine|zinc)\b/i },
  { id: 'pli-make-india', label: 'PLI / Make in India', category: 'Metals & Policy', searchQuery: 'pli, incentive, government', regex: /\b(pli scheme|production linked incentive|make in india|atmanirbhar|subsidy approval|fiscal incentive)\b/i },
  { id: 'tariff-trade', label: 'Tariffs & Trade Policy', category: 'Metals & Policy', searchQuery: 'tariff, export, duty', regex: /\b(tariff|customs duty|export duty|safeguard duty|trade war|us tariff)\b/i },

  // Capex & Orders
  { id: 'order-win', label: 'Order Wins & L1 Bids', category: 'Capex & Orders', searchQuery: 'order, contract, epc', regex: /\b(order win|bagged order|bags order|letter of award|\bloa\b|lowest bidder|l1 bidder|order book|contract worth|work order)\b/i },
  { id: 'capacity-exp', label: 'Capacity Expansion / Capex', category: 'Capex & Orders', searchQuery: 'expansion, greenfield, capex', regex: /\b(capacity expansion|greenfield|brownfield|commissioning of|commenced commercial production|new plant|capex plan|debottlenecking)\b/i },
  { id: 'export-order', label: 'Export Orders & Global', category: 'Capex & Orders', searchQuery: 'export, international, overseas', regex: /\b(export order|international order|overseas order|global customer|us market entry|europe.*order)\b/i },

  // Corporate Catalysts
  { id: 'jv-partnership', label: 'Joint Ventures & Tech Tie-ups', category: 'Corporate Catalysts', searchQuery: 'joint venture, licensing', regex: /\b(joint venture|\bjv\b agreement|strategic partnership|memorandum of understanding|\bmou\b|technology license|technical collaboration)\b/i },
  { id: 'acquisition', label: 'Acquisitions & M&A', category: 'Corporate Catalysts', searchQuery: 'acquisition, merger', regex: /\b(strategic acquisition|acquired|acquisition of|share purchase agreement|definitive agreement|buyout)\b/i },
  { id: 'demerger-value', label: 'Demergers & Restructuring', category: 'Corporate Catalysts', searchQuery: 'demerger, spin-off', regex: /\b(demerger|scheme of arrangement|spin-?off|value unlocking|hiving off|restructuring)\b/i },
  { id: 'fundraise-qip', label: 'QIP / Pref. Issue / Warrant', category: 'Corporate Catalysts', searchQuery: 'qip, fundraise, capex', regex: /\b(\bqip\b|qualified institutional placement|preferential issue|convertible warrants?|fund ?raise|rights issue)\b/i },
  { id: 'rating-upgrade', label: 'Credit Rating Upgrade', category: 'Corporate Catalysts', searchQuery: 'rating, outlook, upgrade', regex: /\b(rating upgraded|outlook revised to positive|credit rating upgrade|crisil.*upgrade|icra.*upgrade|care.*upgrade)\b/i },
];

const resultCache = new Map<string, { ts: number; data: PhraseSpikeResult }>();
const inFlight = new Map<string, Promise<PhraseSpikeResult>>();
const aiInFlight = new Map<string, Promise<PhraseSpikeAiBrief>>();
const nimCooldownUntil = new Map<string, number>();
const geminiCooldownUntil = new Map<string, number>();

let aiCacheLoaded = false;
let aiFlushTimer: NodeJS.Timeout | null = null;
const aiCacheMap = new Map<string, { ts: number; data: PhraseSpikeAiBrief }>();

function getAiCachePath(): string {
  return path.join(process.cwd(), 'data', 'phrase_spike_ai_cache.json');
}

function ensureAiCacheLoaded(): void {
  if (aiCacheLoaded) return;
  aiCacheLoaded = true;
  try {
    const file = getAiCachePath();
    if (!fs.existsSync(file)) return;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object') return;
    const now = Date.now();
    for (const [k, v] of Object.entries(raw as Record<string, { ts: number; data: PhraseSpikeAiBrief }>)) {
      if (v && v.data && v.ts && now - v.ts < AI_CACHE_TTL_MS) {
        aiCacheMap.set(k, { ts: v.ts, data: v.data });
      }
    }
  } catch {
    // ignore corrupt cache
  }
}

function scheduleAiFlush(): void {
  if (aiFlushTimer) return;
  aiFlushTimer = setTimeout(() => {
    aiFlushTimer = null;
    try {
      const dir = path.join(process.cwd(), 'data');
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const out: Record<string, { ts: number; data: PhraseSpikeAiBrief }> = {};
      const entries = Array.from(aiCacheMap.entries()).sort((a, b) => b[1].ts - a[1].ts).slice(0, 150);
      for (const [k, v] of entries) out[k] = v;
      fs.writeFileSync(getAiCachePath(), JSON.stringify(out), 'utf8');
      schedulePgCachePersist('phrase_spike_ai_cache', out);
    } catch {
      // ignore disk errors
    }
  }, 500);
}

export function reloadPhraseSpikeAiCacheFromDisk(): void {
  aiCacheLoaded = false;
  ensureAiCacheLoaded();
}

function normSym(raw: any): string {
  return String(raw || '')
    .toUpperCase()
    .trim()
    .replace(/^NSE:/i, '')
    .replace(/^BSE:/i, '')
    .replace(/\.NS$/i, '')
    .replace(/\.BO$/i, '');
}

function round1(n: number | null): number | null {
  if (n === null || !Number.isFinite(n)) return null;
  return Math.round(n * 10) / 10;
}

function round2(n: number | null): number | null {
  if (n === null || !Number.isFinite(n)) return null;
  return Math.round(n * 100) / 100;
}

function median(vals: number[]): number | null {
  if (!vals.length) return null;
  const s = [...vals].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function parseDateMs(raw?: any): number | null {
  if (!raw) return null;
  const s = String(raw).trim();
  const iso = s.match(/(\d{4}-\d{2}-\d{2})/);
  const t = Date.parse(iso ? iso[1] : s);
  return Number.isFinite(t) ? t : null;
}

function cleanSnippet(raw: string, maxLen = 190): string {
  const s = String(raw || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^Announcement under Regulation 30 \(LODR\)-?/i, '')
    .trim();
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

function safeReadJson(relPath: string): any | null {
  try {
    const full = path.join(process.cwd(), relPath);
    if (!fs.existsSync(full)) return null;
    return JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch {
    return null;
  }
}

interface UniverseMeta {
  symbol: string;
  name: string;
  sector: string;
  industry: string;
  close: number | null;
  ret1m: number | null;
  ret3m: number | null;
  above50Dma: boolean | null;
  rvol: number | null;
}

function buildUniverseMap(universe: any[]): Map<string, UniverseMeta> {
  const map = new Map<string, UniverseMeta>();
  for (const row of universe || []) {
    const sym = normSym(row?.ticker || row?.symbol);
    if (!sym) continue;
    const close = Number(row?.close);
    const sma50 = Number(row?.SMA50);
    const ret1m = row?.['Perf.1M'] != null ? Number(row['Perf.1M']) : null;
    const ret3m = row?.['Perf.3M'] != null ? Number(row['Perf.3M']) : null;
    const rvol = row?.relative_volume_10d_calc != null ? Number(row.relative_volume_10d_calc) : null;
    map.set(sym, {
      symbol: sym,
      name: String(row?.name || sym).trim(),
      sector: String(row?.sector || 'General').trim() || 'General',
      industry: String(row?.industry || 'Other').trim() || 'Other',
      close: Number.isFinite(close) ? round2(close) : null,
      ret1m: ret1m !== null && Number.isFinite(ret1m) ? round1(ret1m) : null,
      ret3m: ret3m !== null && Number.isFinite(ret3m) ? round1(ret3m) : null,
      above50Dma: Number.isFinite(close) && Number.isFinite(sma50) && sma50 > 0 ? close > sma50 : null,
      rvol: rvol !== null && Number.isFinite(rvol) ? round1(rvol) : null,
    });
  }
  return map;
}

function loadAuditAndBriefDocs(): TextDoc[] {
  const docs: TextDoc[] = [];

  const audits = safeReadJson('data/ai_concall_audit_cache.json');
  if (audits && typeof audits === 'object') {
    for (const [key, entry] of Object.entries(audits as Record<string, any>)) {
      const d = entry?.data;
      if (!d) continue;
      const sym = normSym(d.symbol || key);
      if (!sym) continue;
      const dt = parseDateMs(d.generated_at) || Number(entry?.ts) || Date.now();
      const drivers = Array.isArray(d.key_growth_triggers) ? d.key_growth_triggers.map((x: any) => String(x || '')).join(' | ') : '';
      const highlights = Array.isArray(d.transcript_highlights) ? d.transcript_highlights.map((x: any) => String(x?.title || x?.detail || x || '')).join(' | ') : '';
      const text = [d.active_theme_label, d.active_story_summary, drivers, highlights].filter(Boolean).join(' — ');
      if (text.length < 10) continue;
      docs.push({
        symbol: sym,
        dateMs: dt,
        dateStr: new Date(dt).toISOString().slice(0, 10),
        source: 'Concall',
        text,
      });
    }
  }

  const briefs = safeReadJson('data/ep_event_brief_cache.json');
  if (briefs && typeof briefs === 'object') {
    for (const [key, entry] of Object.entries(briefs as Record<string, any>)) {
      const d = entry?.data;
      if (!d) continue;
      const sym = normSym(d.symbol || key.split('_')[0]);
      if (!sym) continue;
      const dt = parseDateMs(d.featureDate || d.generated_at) || Number(entry?.ts) || Date.now();
      const facts = Array.isArray(d.key_facts) ? d.key_facts.map((x: any) => String(x || '')).join(' | ') : '';
      const drivers = Array.isArray(d.durability_drivers) ? d.durability_drivers.map((x: any) => String(x || '')).join(' | ') : '';
      const text = [d.event_title, d.event_summary, facts, drivers].filter(Boolean).join(' — ');
      if (text.length < 10) continue;
      docs.push({
        symbol: sym,
        dateMs: dt,
        dateStr: new Date(dt).toISOString().slice(0, 10),
        source: 'EP Brief',
        text,
      });
    }
  }

  return docs;
}

export async function getThemePhraseSpikes(
  universe: any[],
  options?: { windowDays?: number; force?: boolean }
): Promise<PhraseSpikeResult> {
  ensureAiCacheLoaded();
  const windowDays: PhraseWindowDays = options?.windowDays === 60 ? 60 : 30;
  const cacheKey = `w${windowDays}`;

  if (!options?.force) {
    const cached = resultCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < RESULT_CACHE_TTL_MS) {
      return {
        ...cached.data,
        spikes: cached.data.spikes.map(s => ({
          ...s,
          aiBrief: aiCacheMap.get(s.id)?.data || s.aiBrief || null,
        })),
        cacheHit: true,
      };
    }
  }

  if (inFlight.has(cacheKey) && !options?.force) {
    return inFlight.get(cacheKey)!;
  }

  const task = (async (): Promise<PhraseSpikeResult> => {
    const nowMs = Date.now();
    const recentCutoffMs = nowMs - windowDays * 86400_000;
    const baselineCutoffMs = nowMs - (windowDays + BASELINE_DAYS) * 86400_000;
    const baselineCutoffIso = new Date(baselineCutoffMs).toISOString().slice(0, 10);

    const universeMap = buildUniverseMap(universe);

    // 1. Bounded CorporateEvent query (~8 months)
    const rawFilings = await prisma.corporateEvent.findMany({
      where: { eventDate: { gte: baselineCutoffIso } },
      select: { symbol: true, eventDate: true, headline: true, summary: true },
      orderBy: { eventDate: 'desc' },
      take: 15000,
    });

    const filings: TextDoc[] = [];
    for (const row of rawFilings) {
      const sym = normSym(row.symbol);
      if (!sym) continue;
      const combined = `${row.headline || ''} ${row.summary || ''}`.trim();
      if (combined.length < 12) continue;
      if (BOILERPLATE_FILING_RE.test(combined) && !/\b(order|capex|expansion|acquisition|commission|joint venture|contract|approval)\b/i.test(combined)) {
        continue;
      }
      const dateMs = parseDateMs(row.eventDate);
      if (!dateMs || dateMs < baselineCutoffMs) continue;
      filings.push({
        symbol: sym,
        dateMs,
        dateStr: String(row.eventDate).slice(0, 10),
        source: 'Filing',
        text: combined,
      });
    }

    // 2. Local SQLite Newsdesk articles
    let newsDocs: TextDoc[] = [];
    try {
      const articles = getRecentArticles(windowDays, 4500);
      for (const a of articles) {
        const dateMs = parseDateMs(a.pubDate);
        if (!dateMs || dateMs < recentCutoffMs) continue;
        const text = `${a.title || ''} ${a.description || ''}`.trim();
        if (text.length < 16) continue;
        const comps = Array.isArray(a.companies) ? a.companies.map(normSym).filter(Boolean) : [];
        if (!comps.length) {
          // Track media-wide article with synthetic empty symbol placeholder
          newsDocs.push({
            symbol: '',
            dateMs,
            dateStr: new Date(dateMs).toISOString().slice(0, 10),
            source: 'News',
            text,
          });
        } else {
          for (const sym of comps.slice(0, 6)) {
            newsDocs.push({
              symbol: sym,
              dateMs,
              dateStr: new Date(dateMs).toISOString().slice(0, 10),
              source: 'News',
              text,
            });
          }
        }
      }
    } catch {
      newsDocs = [];
    }

    // 3. Cached AI Concall Audits & EP Event Briefs
    const auditDocs = loadAuditAndBriefDocs();

    // 4. Evaluate phrase catalog
    const recentMonths = windowDays / 30;
    const baselineMonths = BASELINE_DAYS / 30;

    const spikes: PhraseSpikeEntry[] = [];
    const categoriesSet = new Set<string>();

    for (const phrase of PHRASE_CATALOG) {
      categoriesSet.add(phrase.category);

      const recentFilingCos = new Set<string>();
      const priorFilingCos = new Set<string>();
      const recentNewsCos = new Set<string>();
      const recentAuditCos = new Set<string>();
      let recentNewsArticles = 0;

      const stockAgg = new Map<string, {
        sources: Set<'Filing' | 'News' | 'Concall' | 'EP Brief'>;
        recentCount: number;
        latestMs: number;
        latestDate: string;
        latestSnippet: string;
      }>();
      const recentSnippets: PhraseEvidenceSnippet[] = [];

      const recordMatch = (doc: TextDoc, isRecent: boolean) => {
        if (!doc.symbol) return;
        let entry = stockAgg.get(doc.symbol);
        if (!entry) {
          entry = { sources: new Set(), recentCount: 0, latestMs: 0, latestDate: '', latestSnippet: '' };
          stockAgg.set(doc.symbol, entry);
        }
        if (isRecent) {
          entry.sources.add(doc.source);
          entry.recentCount += 1;
          if (doc.dateMs >= entry.latestMs) {
            entry.latestMs = doc.dateMs;
            entry.latestDate = doc.dateStr;
            entry.latestSnippet = cleanSnippet(doc.text);
          }
        }
      };

      // Filings
      for (const doc of filings) {
        if (!phrase.regex.test(doc.text)) continue;
        if (doc.dateMs >= recentCutoffMs) {
          recentFilingCos.add(doc.symbol);
          recordMatch(doc, true);
          if (recentSnippets.length < 18) {
            recentSnippets.push({
              symbol: doc.symbol,
              date: doc.dateStr,
              source: 'Filing',
              text: cleanSnippet(doc.text),
              ret1m: universeMap.get(doc.symbol)?.ret1m ?? null,
            });
          }
        } else {
          priorFilingCos.add(doc.symbol);
        }
      }

      // Newsdesk (dedup articles by text prefix so multi-company articles count once in article total)
      const seenArticleKeys = new Set<string>();
      for (const doc of newsDocs) {
        if (!phrase.regex.test(doc.text)) continue;
        const artKey = `${doc.dateStr}|${doc.text.slice(0, 60)}`;
        if (!seenArticleKeys.has(artKey)) {
          seenArticleKeys.add(artKey);
          recentNewsArticles += 1;
        }
        if (doc.symbol) {
          recentNewsCos.add(doc.symbol);
          recordMatch(doc, true);
          if (recentSnippets.length < 24) {
            recentSnippets.push({
              symbol: doc.symbol,
              date: doc.dateStr,
              source: 'News',
              text: cleanSnippet(doc.text),
              ret1m: universeMap.get(doc.symbol)?.ret1m ?? null,
            });
          }
        }
      }

      // Audits & EP Briefs
      for (const doc of auditDocs) {
        if (!phrase.regex.test(doc.text)) continue;
        if (doc.dateMs >= recentCutoffMs) {
          recentAuditCos.add(doc.symbol);
          recordMatch(doc, true);
          if (recentSnippets.length < 28) {
            recentSnippets.push({
              symbol: doc.symbol,
              date: doc.dateStr,
              source: doc.source,
              text: cleanSnippet(doc.text),
              ret1m: universeMap.get(doc.symbol)?.ret1m ?? null,
            });
          }
        }
      }

      const allRecentCos = new Set<string>([...recentFilingCos, ...recentNewsCos, ...recentAuditCos]);
      const totalRecentCos = allRecentCos.size;
      if (totalRecentCos === 0 && recentNewsArticles < 2) continue;

      const recentMonthlyFilingRate = recentFilingCos.size / recentMonths;
      const baselineMonthlyFilingRate = priorFilingCos.size / baselineMonths;
      const smoothedSpikeRatio =
        recentFilingCos.size > 0
          ? round2(recentMonthlyFilingRate / ((priorFilingCos.size + 1) / baselineMonths))
          : priorFilingCos.size > 0
          ? 0
          : null;

      const crossSourceCount =
        (recentFilingCos.size > 0 ? 1 : 0) +
        (recentNewsCos.size > 0 || recentNewsArticles >= 2 ? 1 : 0) +
        (recentAuditCos.size > 0 ? 1 : 0);

      // Price cross-check across unique recent mentioning stocks present in live universe
      const ret1ms: number[] = [];
      const ret3ms: number[] = [];
      let above50Count = 0;
      let has50Count = 0;
      let pos1mCount = 0;

      const topStocks: PhraseMentionedStock[] = [];
      for (const [sym, agg] of stockAgg.entries()) {
        if (agg.recentCount === 0) continue;
        const u = universeMap.get(sym);
        if (u) {
          if (u.ret1m !== null) {
            ret1ms.push(u.ret1m);
            if (u.ret1m > 0) pos1mCount += 1;
          }
          if (u.ret3m !== null) ret3ms.push(u.ret3m);
          if (u.above50Dma !== null) {
            has50Count += 1;
            if (u.above50Dma) above50Count += 1;
          }
        }
        topStocks.push({
          symbol: sym,
          name: u?.name || sym,
          sector: u?.sector || 'General',
          industry: u?.industry || 'Other',
          close: u?.close ?? null,
          ret1m: u?.ret1m ?? null,
          ret3m: u?.ret3m ?? null,
          above50Dma: u?.above50Dma ?? null,
          rvol: u?.rvol ?? null,
          sources: Array.from(agg.sources),
          recentCount: agg.recentCount,
          latestDate: agg.latestDate,
          latestSnippet: agg.latestSnippet,
        });
      }

      // Sort stocks: cross-source + recentCount + 1M return
      topStocks.sort((a, b) => {
        if (b.sources.length !== a.sources.length) return b.sources.length - a.sources.length;
        if (b.recentCount !== a.recentCount) return b.recentCount - a.recentCount;
        return (b.ret1m ?? -999) - (a.ret1m ?? -999);
      });

      const avgRet1m = ret1ms.length ? round1(ret1ms.reduce((s, x) => s + x, 0) / ret1ms.length) : null;
      const medianRet1m = round1(median(ret1ms));
      const avgRet3m = ret3ms.length ? round1(ret3ms.reduce((s, x) => s + x, 0) / ret3ms.length) : null;
      const pctAbove50Dma = has50Count ? Math.round((above50Count / has50Count) * 100) : null;
      const pctPositive1m = ret1ms.length ? Math.round((pos1mCount / ret1ms.length) * 100) : null;

      // Velocity Score (0-100): filing acceleration (40) + unique company breadth (35) + cross-source confirmation (25)
      const spikePts =
        smoothedSpikeRatio === null
          ? Math.min(20, recentNewsArticles * 2)
          : Math.min(40, Math.max(0, smoothedSpikeRatio * 14));
      const breadthPts = Math.min(35, totalRecentCos * 2.4 + Math.min(6, recentNewsArticles * 0.4));
      const sourcePts = crossSourceCount === 3 ? 25 : crossSourceCount === 2 ? 16 : 6;
      const velocityScore = Math.round(Math.min(100, spikePts + breadthPts + sourcePts));

      // Verdict separating real themes from one-off hype
      const isSpiking =
        (smoothedSpikeRatio !== null && smoothedSpikeRatio >= 1.25 && recentFilingCos.size >= 2) ||
        (totalRecentCos >= 5 && crossSourceCount >= 2) ||
        (velocityScore >= 52);

      let verdict: PhraseVerdict = 'Quiet / Cooling';
      if (isSpiking) {
        if ((avgRet1m !== null && avgRet1m >= 2.0 && (pctAbove50Dma === null || pctAbove50Dma >= 45)) || (medianRet1m !== null && medianRet1m >= 2.5)) {
          verdict = 'Confirmed Theme';
        } else if (avgRet1m !== null && avgRet1m < -3.0) {
          verdict = 'Hype / Fade';
        } else {
          verdict = 'Early Watch';
        }
      }

      // Deduplicate & sort snippets newest first, preferring Filing & EP Brief & Concall
      recentSnippets.sort((a, b) => {
        if (b.date !== a.date) return b.date.localeCompare(a.date);
        const w = { 'EP Brief': 4, Concall: 3, Filing: 2, News: 1 };
        return w[b.source] - w[a.source];
      });
      const dedupedSnippets: PhraseEvidenceSnippet[] = [];
      const seenSnippetKeys = new Set<string>();
      for (const sn of recentSnippets) {
        const key = `${sn.date}|${sn.source}|${sn.text.slice(0, 60)}`;
        if (seenSnippetKeys.has(key)) continue;
        seenSnippetKeys.add(key);
        dedupedSnippets.push(sn);
      }
      recentSnippets.length = 0;
      recentSnippets.push(...dedupedSnippets);

      spikes.push({
        id: phrase.id,
        label: phrase.label,
        category: phrase.category,
        searchQuery: phrase.searchQuery,
        verdict,
        velocityScore,
        spikeRatio: smoothedSpikeRatio,
        recentFilingCos: recentFilingCos.size,
        priorFilingCos: priorFilingCos.size,
        recentMonthlyFilingRate: round1(recentMonthlyFilingRate) ?? 0,
        baselineMonthlyFilingRate: round1(baselineMonthlyFilingRate) ?? 0,
        recentNewsCos: recentNewsCos.size,
        recentNewsArticles,
        recentAuditCos: recentAuditCos.size,
        totalRecentCos,
        crossSourceCount,
        avgRet1m,
        medianRet1m,
        avgRet3m,
        pctAbove50Dma,
        pctPositive1m,
        topStocks: topStocks.slice(0, 18),
        recentSnippets: recentSnippets.slice(0, 12),
        aiBrief: aiCacheMap.get(phrase.id)?.data || null,
      });
    }

    // Sort: Confirmed Theme / Early Watch priority by velocityScore desc
    const verdictRank: Record<PhraseVerdict, number> = {
      'Confirmed Theme': 4,
      'Early Watch': 3,
      'Hype / Fade': 2,
      'Quiet / Cooling': 1,
    };
    spikes.sort((a, b) => {
      if (verdictRank[b.verdict] !== verdictRank[a.verdict]) return verdictRank[b.verdict] - verdictRank[a.verdict];
      return b.velocityScore - a.velocityScore;
    });

    const out: PhraseSpikeResult = {
      windowDays,
      baselineDays: BASELINE_DAYS,
      kpis: {
        confirmedThemes: spikes.filter(s => s.verdict === 'Confirmed Theme').length,
        earlyWatchCount: spikes.filter(s => s.verdict === 'Early Watch').length,
        hypeFadeCount: spikes.filter(s => s.verdict === 'Hype / Fade').length,
        filingsScanned: filings.length,
        newsArticlesScanned: newsDocs.length,
        auditsScanned: auditDocs.length,
        phrasesTracked: PHRASE_CATALOG.length,
      },
      categories: Array.from(categoriesSet).sort(),
      spikes,
      computedAt: new Date().toISOString(),
      cacheHit: false,
    };

    resultCache.set(cacheKey, { ts: Date.now(), data: out });
    return out;
  })();

  inFlight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inFlight.delete(cacheKey);
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(label)), ms);
    promise.then(
      val => { if (timer) clearTimeout(timer); resolve(val); },
      err => { if (timer) clearTimeout(timer); reject(err); }
    );
  });
}

function extractJsonObject(raw: string): any {
  const cleaned = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first >= 0 && last > first) return JSON.parse(cleaned.slice(first, last + 1));
    throw new Error('Malformed JSON response from AI model');
  }
}

async function callSpikeModel(systemInstruction: string, prompt: string): Promise<{ rawText: string; modelUsed: string; provider: 'nim' | 'gemini' }> {
  const hasNim = Boolean(process.env.NVIDIA_NIM_API_KEY && process.env.NVIDIA_NIM_API_KEY !== 'dummy');
  const hasGemini = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'dummy');
  if (!hasNim && !hasGemini) {
    const err: any = new Error('No AI provider key configured. Add NVIDIA_NIM_API_KEY or GEMINI_API_KEY in Settings > Secrets.');
    err.statusCode = 503;
    throw err;
  }

  if (hasNim) {
    const { default: OpenAI } = await import('openai');
    const client = new OpenAI({
      apiKey: process.env.NVIDIA_NIM_API_KEY!.trim(),
      baseURL: 'https://integrate.api.nvidia.com/v1',
      timeout: 45_000,
      maxRetries: 0,
    });
    const preferred = (process.env.NVIDIA_NIM_CONCALL_MODEL || '').trim();
    const allModels = [
      ...(preferred ? [preferred] : []),
      'nvidia/nemotron-3.5-lightning-30b-a3b',
      'nvidia/nemotron-3.5-super-vl-120b-a12b',
      'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
    ].filter((v, i, a) => a.indexOf(v) === i);
    const now = Date.now();
    const ready = allModels.filter(m => (nimCooldownUntil.get(m) || 0) <= now);
    const models = ready.length ? ready : allModels;

    for (const model of models) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error(`NIM (${model}) timeout`)), 35_000);
      try {
        const stream: any = await client.chat.completions.create({
          model,
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: prompt },
          ],
          temperature: 0.2,
          max_tokens: 1400,
          stream: true,
          response_format: { type: 'json_object' },
          ...(/nemotron/i.test(model) ? { chat_template_kwargs: { enable_thinking: false } } : {}),
        } as any, { signal: controller.signal });
        const parts: string[] = [];
        for await (const ch of stream) {
          const d = ch?.choices?.[0]?.delta?.content;
          if (typeof d === 'string' && d) parts.push(d);
        }
        const rawText = parts.join('').trim();
        if (rawText) {
          extractJsonObject(rawText);
          return { rawText, modelUsed: model, provider: 'nim' };
        }
      } catch (err: any) {
        const status = Number(err?.status || err?.statusCode || 0);
        if (status === 404 || status === 503 || /timeout|abort/i.test(String(err?.message || ''))) {
          nimCooldownUntil.set(model, Date.now() + 180_000);
        }
      } finally {
        clearTimeout(timer);
      }
    }
  }

  if (!hasGemini) {
    const err: any = new Error('AI provider temporarily unavailable. Please retry shortly.');
    err.statusCode = 503;
    throw err;
  }

  const ai = createGeminiClient();
  const now = Date.now();
  const ordered = FALLBACK_GEMINI_MODELS.filter(m => (geminiCooldownUntil.get(m) || 0) <= now);
  const models = ordered.length ? ordered : [...FALLBACK_GEMINI_MODELS];
  let lastErr: any = null;

  for (const modelUsed of models) {
    const thinkingLevel = modelUsed === 'gemini-helium' ? 'minimal' : 'low';
    try {
      const stream: any = await withTimeout(
        (ai as any).interactions.create({
          model: modelUsed,
          input: prompt,
          system_instruction: systemInstruction,
          store: false,
          stream: true,
          generation_config: { thinking_level: thinkingLevel },
          response_format: { type: 'text', mime_type: 'application/json' },
        }),
        40_000,
        `Gemini (${modelUsed}) timed out`
      );
      const parts: string[] = [];
      for await (const ev of stream) {
        if (ev?.event_type === 'step.delta' && ev?.delta?.type === 'text' && ev.delta.text) {
          parts.push(ev.delta.text);
        }
      }
      const rawText = parts.join('').trim();
      if (rawText) {
        extractJsonObject(rawText);
        return { rawText, modelUsed, provider: 'gemini' };
      }
    } catch (err: any) {
      lastErr = err;
      const status = Number(err?.status || err?.statusCode || 0);
      if (status === 429 || /quota|rate limit|free tier/i.test(String(err?.message || ''))) {
        geminiCooldownUntil.set(modelUsed, Date.now() + 300_000);
      }
    }
  }

  const err: any = new Error(lastErr?.message || 'Phrase Spike AI temporarily unavailable.');
  err.statusCode = /429|quota/i.test(String(lastErr?.message || '')) ? 429 : 503;
  throw err;
}

export async function generatePhraseSpikeAiBrief(params: {
  phrase: PhraseSpikeEntry;
  forceRefresh?: boolean;
}): Promise<PhraseSpikeAiBrief> {
  ensureAiCacheLoaded();
  const p = params.phrase;
  if (!params.forceRefresh) {
    const cached = aiCacheMap.get(p.id);
    if (cached && Date.now() - cached.ts < AI_CACHE_TTL_MS) return cached.data;
  }
  if (aiInFlight.has(p.id) && !params.forceRefresh) return aiInFlight.get(p.id)!;

  const task = (async (): Promise<PhraseSpikeAiBrief> => {
    const stocksText = p.topStocks.slice(0, 10).map(s =>
      `- ${s.symbol} (${s.sector}) | 1M: ${s.ret1m != null ? `${s.ret1m >= 0 ? '+' : ''}${s.ret1m}%` : 'N/A'} | Sources: ${s.sources.join(', ')}`
    ).join('\n');
    const snippetsText = p.recentSnippets.slice(0, 8).map(sn =>
      `- [${sn.source} ${sn.date}] ${sn.symbol}: ${sn.text}`
    ).join('\n');

    const sys = 'You are an institutional Indian equity theme analyst. Distinguish genuine multi-company fundamental inflection from headline noise or one-off hype. Output valid JSON only.';
    const prompt = `Analyze this surging theme phrase from NSE filings, news, concall audits, and EP briefs:
- Phrase: ${p.label} (${p.category})
- Current Verdict: ${p.verdict} | Velocity Score: ${p.velocityScore}/100
- Filing Spike Ratio: ${p.spikeRatio ?? 'N/A'}x (${p.recentFilingCos} cos recent vs ${p.priorFilingCos} cos prior 6m)
- Cross-Source Breadth: ${p.totalRecentCos} distinct cos (${p.recentNewsArticles} news articles, ${p.recentAuditCos} audited/EP)
- Price Cross-Check: Avg 1M ${p.avgRet1m ?? 'N/A'}%, Median 1M ${p.medianRet1m ?? 'N/A'}%, >50 DMA ${p.pctAbove50Dma ?? 'N/A'}%

TOP MENTIONING STOCKS:
${stocksText || 'None mapped'}

RECENT EVIDENCE SNIPPETS:
${snippetsText || 'None'}

Return ONLY valid JSON:
{
  "verdict_headline": "Sharp 1-line summary (max 14 words)",
  "is_real_theme": "Real Theme | Early Catalyst | Narrative Hype | Mixed",
  "why_now": "2 concise sentences synthesizing what actually changed in the evidence and price action",
  "risk_to_watch": "1 concise sentence on the main trap or execution risk",
  "related_keywords": ["4-6 concise 1-2 word product/supply-chain terms to search for 2nd-order beneficiaries"]
}`;

    const res = await callSpikeModel(sys, prompt);
    const parsed = extractJsonObject(res.rawText);
    const rRaw = String(parsed.is_real_theme || 'Mixed').toLowerCase();
    const is_real_theme: PhraseSpikeAiBrief['is_real_theme'] =
      rRaw.includes('real') ? 'Real Theme' :
      rRaw.includes('early') ? 'Early Catalyst' :
      rRaw.includes('hype') ? 'Narrative Hype' : 'Mixed';

    const out: PhraseSpikeAiBrief = {
      phraseId: p.id,
      verdict_headline: String(parsed.verdict_headline || p.label).trim().slice(0, 140),
      is_real_theme,
      why_now: String(parsed.why_now || '').trim().slice(0, 500),
      risk_to_watch: String(parsed.risk_to_watch || '').trim().slice(0, 280),
      related_keywords: Array.isArray(parsed.related_keywords)
        ? parsed.related_keywords.map((x: any) => String(x || '').trim().toLowerCase()).filter((x: string) => x.length >= 2).slice(0, 6)
        : [],
      model_used: res.modelUsed,
      provider: res.provider,
      generated_at: new Date().toISOString(),
    };

    aiCacheMap.set(p.id, { ts: Date.now(), data: out });
    scheduleAiFlush();
    return out;
  })();

  aiInFlight.set(p.id, task);
  try {
    return await task;
  } finally {
    aiInFlight.delete(p.id);
  }
}

export interface NarrativeSignalInfo {
  score: number;
  topPhrase: string;
  topPhraseId: string;
  verdict: PhraseVerdict;
  mentions: number;
}

/**
 * Returns a symbol-level narrative velocity map derived from active Phrase Spikes.
 * Reuses the cached getThemePhraseSpikes result so Sub-Theme Radar overview stays fast.
 */
export async function getNarrativeSignalsBySymbol(
  universe: any[],
  windowDays: PhraseWindowDays = 30
): Promise<Map<string, NarrativeSignalInfo>> {
  const result = await getThemePhraseSpikes(universe, { windowDays });
  const map = new Map<string, NarrativeSignalInfo>();

  const weightForVerdict = (v: PhraseVerdict): number => {
    if (v === 'Confirmed Theme') return 1.0;
    if (v === 'Early Watch') return 0.85;
    if (v === 'Hype / Fade') return 0.35;
    return 0.25;
  };

  for (const sp of result.spikes) {
    if (sp.velocityScore < 30 && sp.verdict === 'Quiet / Cooling') continue;
    const weighted = Math.round(sp.velocityScore * weightForVerdict(sp.verdict));
    if (weighted <= 0) continue;

    for (const st of sp.topStocks || []) {
      const sym = normSym(st.symbol);
      if (!sym) continue;
      const existing = map.get(sym);
      if (!existing) {
        map.set(sym, {
          score: Math.min(100, weighted),
          topPhrase: sp.label,
          topPhraseId: sp.id,
          verdict: sp.verdict,
          mentions: 1,
        });
      } else {
        existing.mentions += 1;
        // Blend strongest phrase with a modest multi-phrase confirmation bonus
        if (weighted > existing.score) {
          existing.topPhrase = sp.label;
          existing.topPhraseId = sp.id;
          existing.verdict = sp.verdict;
          existing.score = Math.min(100, weighted + 8);
        } else {
          existing.score = Math.min(100, existing.score + 6);
        }
      }
    }
  }

  return map;
}

