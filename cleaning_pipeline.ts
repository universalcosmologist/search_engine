//it has all the helper functions for removal of the type 1 and type 2 and type 3 dupplicates 
// ---------- Duplicate removal (type 1: same page, type 2: same content) ----------

import { z } from 'zod';
import { type Candidate, type Deduped, type Group,  MergeSchema, type Raw ,type TextLike} from './schema.ts';

export type Status = 'found' | 'probable' | 'not_found';

export function statusOf(top: { score: number; role: string; queries: number }[]): Status {
  // Coverage counts as an answer only when 3+ different queries converged on it
  const best = top.find(t =>
    t.role === 'itself' || t.role === 'reference' || (t.role === 'coverage' && t.queries >= 3));
  if (!best || best.score < 6) return 'not_found';
  return best.score >= 8 ? 'found' : 'probable';
}

const TRACKING_PARAMS = new Set([
  'fbclid', 'gclid', 'igshid', 'mc_cid', 'mc_eid', 'ref', 'ref_src',
  'feature', 'si', 'pp', 'vl', 'xstg', 'cmpid', 'spm',
]);

const ROLE_CAP = { itself: 10, reference: 10, coverage: 7, pointer: 3, unrelated: 1 } as const;

const norm = (s: string) =>
  s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'was', 'were', 'are',
  'his', 'her', 'their', 'they', 'she', 'him', 'has', 'had', 'but', 'not', 'one']);
const words = (s: string) => norm(s).split(' ').filter(w => w.length > 2 && !STOP.has(w));

// A quote counts if it appears exactly, or if at least 70% of its meaningful words appear in the text
function quoteSeen(quote: string, hayText: string, hayWords: Set<string>): boolean {
  const q = norm(quote);
  if (q.length < 4) return false;
  if (hayText.includes(q)) return true;
  const qw = words(quote);
  if (qw.length < 2) return false;
  return qw.filter(w => hayWords.has(w)).length / qw.length >= 0.7;
}

export function checkJudgement(r: any, g: Group) {
  const hayText = norm([...g.members.map(m => m.title), ...g.evidence].join(' '));
  const hayWords = new Set(hayText.split(' '));

  // A match counts only if it has a quote that really appears in the text
  const keep = (items: any[]) => (items ?? []).filter(it => {
    const q = String(it.quote ?? '').trim();
    return q !== '' && quoteSeen(q, hayText, hayWords);
  });

  const claimed = (r.matched ?? []).slice(0, 3);
  const matched = keep(claimed);
  const contradicted = keep(r.contradicted);
  const dropped = claimed.length - matched.length;
  const own: string[] = (r.ownKnowledge ?? []).slice(0, 3);
  const basis = matched.length && own.length ? 'both' : matched.length ? 'page_text' : 'own_knowledge';

  let cap: number = ROLE_CAP[r.role as keyof typeof ROLE_CAP] ?? 5;
  let capReason = cap < 10 ? `role ${r.role}` : '';
  const lower = (n: number, why: string) => { if (n < cap) { cap = n; capReason = why; } };

  if (g.evidence.join(' ').trim().length < 60) lower(7, 'title only');
  if (matched.length === 0) {
    // Own knowledge alone can reach 5 at most, so it can never produce "probable" or "found"
    own.length ? lower(5, 'own knowledge only') : lower(4, 'no usable match');
  } else {
    if (!matched.some(m => m.factRole === 'premise')) lower(5, 'no premise fact matched');
    if (!matched.some(m => m.high)) lower(5, 'no distinctive fact matched');
  }

  const pw = words(r.pointsTo ?? '').slice(0, 2);
  const pointsTo = pw.length && pw.every(w => hayWords.has(w)) ? r.pointsTo : null;

  return { matched, contradicted, dropped, cap, capReason, pointsTo, basis, own };
}

function countSources(members: Candidate[]): number {
  const independent: Candidate[] = [];
  for (const m of members) {
    const isCopy = independent.some(k => sourceKey(k.url) === sourceKey(m.url) || isNearDuplicate(k, m));
    if (!isCopy) independent.push(m);
  }
  return independent.length;
}
// Type 1: reduce a URL to an identity, so different spellings of one page match
export const canonicalUrl=(raw: string): string => {
  try {
    const u = new URL(raw.trim());
    const host = u.hostname.toLowerCase().replace(/^(www|m|mobile|amp|old|np)\./, '');

    // YouTube: the video id is the identity, everything else is noise
    if (host === 'youtu.be') {
      const id = u.pathname.slice(1).split('/')[0];
      if (id) return `youtube:${id}`;
    }
    if (host === 'youtube.com' || host === 'music.youtube.com') {
      const v = u.searchParams.get('v');
      if (v) return `youtube:${v}`;
      const m = u.pathname.match(/^\/(shorts|embed|live)\/([\w-]+)/);
      if (m) return `youtube:${m[2]}`;
    }

    // Everything else: drop tracking params, fragment, trailing slash, /amp
    const params = [...u.searchParams.entries()]
      .filter(([k]) => !k.toLowerCase().startsWith('utm_') && !TRACKING_PARAMS.has(k.toLowerCase()))
      .sort(([a], [b]) => a.localeCompare(b));
    const query = params.map(([k, v]) => `${k}=${v}`).join('&');
    const path = u.pathname.replace(/\/amp\/?$/, '').replace(/\/+$/, '') || '/';
    return host + path + (query ? `?${query}` : '');
  } catch {
    return raw.trim().toLowerCase();
  }
}

// Type 2 helpers: compare word sets, ignoring punctuation, case and emoji
export const tokens=(text: string): Set<string> => {
  return new Set(
    text.toLowerCase()
      .normalize('NFKD')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter(Boolean),
  );
}

export const jaccard=(a: Set<string>, b: Set<string>): number => {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

export const years=(text: string): Set<string> => {
  return new Set(text.match(/\b(19|20)\d{2}\b/g) ?? []);
}

// Lowercase, letters and digits only, single spaces
function normText(s: string): string {
  return s.toLowerCase().normalize('NFKD')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

export const isNearDuplicate=(a: TextLike, b: TextLike): boolean => {
  const titleSim = jaccard(tokens(a.title), tokens(b.title));

  // Same text under a different address is a copy, even when the site name in the title differs.
  // Short texts (error pages, login walls) are ignored, and the titles must still be somewhat alike.
  const na = normText(a.text).slice(0, 300);
  const nb = normText(b.text).slice(0, 300);
  if (na.length >= 150 && na === nb && titleSim >= 0.3) return true;

  // Both titles name a year and the years differ: a remake or a different event, keep both
  const ya = years(a.title), yb = years(b.title);
  if (ya.size && yb.size && ![...ya].some(y => yb.has(y))) return false;

  if (titleSim >= 0.85) return true;
  const snippetSim = jaccard(tokens(a.text.slice(0, 600)), tokens(b.text.slice(0, 600)));
  return titleSim >= 0.6 && snippetSim >= 0.7;
}

export const dedupe = (raws: Raw[]): Deduped[] => {
  const kept: Deduped[] = [];
  const byCanon = new Map<string, Deduped>();

  for (const r of raws) {
    const key = canonicalUrl(r.url);

    // Type 1: same page under a different address
    const same = byCanon.get(key);
    if (same) {
      console.log(`[DEDUPE type1] "${r.title}" is the same page as "${same.title}"`);
      same.foundBy.add(r.queryIdx);
      same.alsoAt.push(r.url);
      continue;
    }

    // Type 2: different address, near-identical content
    const twin = kept.find(k => isNearDuplicate(k, r));
    if (twin) {
      console.log(`[DEDUPE type2] "${r.title}" looks like a copy of "${twin.title}"`);
      twin.foundBy.add(r.queryIdx);
      twin.alsoAt.push(r.url);
      byCanon.set(key, twin);
      continue;
    }

    const best = kept.reduce((m, k) => Math.max(m, jaccard(tokens(k.title), tokens(r.title))), 0);
    if (best >= 0.4) console.log(`[DEDUPE near-miss] ${best.toFixed(2)} "${r.title}"`);

    const entry: Deduped = { ...r, foundBy: new Set<number>([r.queryIdx]), alsoAt: [] };
    kept.push(entry);
    byCanon.set(key, entry);
  }
  return kept;
};

// ---------- Type 3: group pages by subject ----------

// The one remaining hardcoded list. Used only to count independent sources.
// Sites where each page has a different author, so each page is its own source.
const MULTI_AUTHOR_HOSTS = new Set([
  'youtube.com', 'youtu.be', 'reddit.com', 'facebook.com', 'medium.com',
  'substack.com', 'x.com', 'twitter.com', 'tiktok.com', 'instagram.com', 'quora.com',
]);

function sourceKey(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^(www|m)\./, '');
    return MULTI_AUTHOR_HOSTS.has(host) ? canonicalUrl(url) : host;
  } catch {
    return url;
  }
}

const isVideoHost = (u: string) => /youtube\.com|youtu\.be|vimeo\.com|dailymotion\.com/.test(u);

// Choose the page shown to the user: right format first, then most text, then best-ranked
export const pickRep = (members: Candidate[], contentType: string): Candidate => {
  const fmt = (c: Candidate) =>
    contentType === 'video' ? (isVideoHost(c.url) ? 1 : 0)
    : contentType === 'article' ? (isVideoHost(c.url) ? 0 : 1)
    : 0;
  return [...members].sort((a, b) => fmt(b) - fmt(a) || b.text.length - a.text.length || a.id - b.id)[0];
}

export const makeGroup = (gid: number, subject: string, reason: string, members: Candidate[], contentType: string): Group => {
  const rep = pickRep(members, contentType);
  const others = members.filter(m => m !== rep);
  return {
    gid,
    subject,
    reason,
    members,
    rep,
    sources: countSources(members),
    queries: new Set(members.flatMap(m => m.foundBy)).size,
    evidence: [rep, ...others].slice(0, 2).map(m => m.snippet),
  };
}

// Turn the model's grouping into real groups, repairing anything it got wrong
export const buildGroups = (candidates: Candidate[], g: z.infer<typeof MergeSchema>, contentType: string) => {
  const byId = new Map(candidates.map(c => [c.id, c]));
  const used = new Set<number>();

  // Keep only ids that exist and haven't been placed already
  const take = (ids: number[]): Candidate[] =>
    ids.filter(id => byId.has(id) && !used.has(id)).map(id => {
      used.add(id);
      return byId.get(id)!;
    });

  const groups: Group[] = [];
  for (const raw of g.merges) {
    const members = take(raw.ids);
    if (members.length) groups.push(makeGroup(groups.length, raw.subject, raw.reason, members, contentType));
  }
  const setAside = take(g.notSpecific);

  // Safety net: a candidate the model forgot becomes its own group, never silently lost
  for (const c of candidates) {
    if (!used.has(c.id)) {
      used.add(c.id);
      groups.push(makeGroup(groups.length, c.title, 'not placed by grouper', [c], contentType));
    }
  }
  return { groups, setAside };
}

// Agreement bonus: small, capped, and never rescues a poor match
export const agreementBonus = (baseScore: number, sources: number, queries: number): number => {
  // Many pages from ONE query is not agreement; the query may simply be biased
  if (baseScore < 4 || queries < 2) return 0;
  const extra = (queries - 1) + Math.max(0, sources - 1);
  const raw = Math.min(1.5, 0.5 * extra);
  // One page seen by several queries is weak agreement, since the queries share words. Only other sites count as strong.
  return sources < 2 ? Math.min(raw, 0.5) : raw;
};


// Enforce the judge's rules in code, because the model does not always follow them.

