//we have quite a few changes for the pipeline
//first we are trying to remove the type 1 and type 2 duplicates
import {extractor} from './extractor.ts';
import {planner} from './planner.ts';
import { pathToFileURL } from 'node:url';
import {judge} from './judge.ts';
import {run} from './run_pipeline.ts';
import { FactsSchema,   PlanSchema,  JudgeSchema,type Candidate, MergeSchema} from './schema.ts';
import {tvly} from './api.ts';
import {dedupe,buildGroups,agreementBonus,checkJudgement,statusOf} from './cleaning_pipeline.ts';
import {grouper} from './grouper.ts';


type Raw = { title: string; url: string; text: string; queryIdx: number };


function baselineQuery(facts: any): string {
  const rank: any = { high: 0, medium: 1, low: 2 };
  const picked = facts.facts
    .filter((f: any) => f.certainty === 'sure' && f.distinctiveness !== 'low')
    .sort((a: any, b: any) => rank[a.distinctiveness] - rank[b.distinctiveness]);
  if (!picked.length) return facts.summary;

  const lead = ({ movie: 'movie', tv_show: 'tv show', video: 'video', article: 'article', podcast: 'podcast episode', other: '' } as any)[facts.contentType] ?? '';
  const parts: string[] = [];
  let len = lead.length;
  for (const f of picked) {
    const t = String(f.text).replace(/[.\s]+$/, '');
    if (parts.length && len + t.length > 220) break;   // stop before a fact would be cut in half
    parts.push(t);
    len += t.length + 2;
  }
  return `${lead} ${parts.join('. ')}`.trim();
}


export const findContent = async (userMemory: string) => {
  // 1. EXTRACT
  const facts = await run(extractor, `Person's memory:\n${userMemory}`, FactsSchema, 'EXTRACT',{
    generateOptions: { modelSettings: { temperature: 0 } },
  });

  // 2. PLAN
  const plan = await run(planner, `Facts:\n${JSON.stringify(facts)}`, PlanSchema, 'PLAN',{
    generateOptions: { modelSettings: { temperature: 0 } },
  });

  // 3. SEARCH (round-robin so every query contributes)
  // 3. SEARCH (imporved for removing duplicates)
  const seen = new Set<string>();
  const queries: string[] = [baselineQuery(facts), ...plan.queries.map((q: any) => q.query)]
    .filter(q => {
      const key = q.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 5);
  const perQuery: any[][] = [];
  for (const q of queries) {
    console.log('[SEARCH]', q);
    const res = await tvly.search(q, { maxResults: 5 });
    console.log(res);
    perQuery.push(res.results);
  }

  // Interleave so every query contributes, and remember which query found each result
  const raws: Raw[] = [];
  for (let rank = 0; rank < 5; rank++) {
    perQuery.forEach((results, queryIdx) => {
      const r = results[rank];
      if (r) raws.push({ title: r.title, url: r.url, text: String(r.content), queryIdx });
    });
  }

   // Remove duplicates BEFORE cutting to 15, so copies never take up candidate slots
    const unique = dedupe(raws);
  console.log(`[DEDUPE] ${raws.length} raw results -> ${unique.length} unique`);

  const candidates: Candidate[] = unique.slice(0, 15).map((c, i) => ({
    id: i,
    title: c.title,
    url: c.url,
    text: c.text,
    snippet: c.text.slice(0, 250),
    foundBy: [...c.foundBy],
    alsoAt: c.alsoAt,
  }));

  // 4. GROUP by subject (type 3). The grouper sees the URL, truncated.
   let grouping: any;
  try {
    grouping = await run(
      grouper,
      `Candidates:\n${JSON.stringify(candidates.map(c => ({
        id: c.id, title: c.title, snippet: c.snippet, url: c.url.slice(0, 120),
      })))}`,
      MergeSchema,
      'GROUP',
      { fill: { merges: [], notSpecific: [] } ,
      generateOptions: { modelSettings: { temperature: 0 } },
    },
    );
  } catch (err: any) {
    if (err?.quota) throw err;   // a daily-limit stop should still reach the harness
    console.log('[GROUP] failed, treating every page as its own subject:', String(err?.message).slice(0, 150));
    grouping = { merges: [], notSpecific: [] };
  }
  const { groups, setAside } = buildGroups(candidates, grouping, facts.contentType);

  console.log(`[GROUP] ${candidates.length} pages -> ${groups.length} subjects (${setAside.length} set aside)`);
  for (const g of groups) {
    if (g.members.length > 1) {
      console.log(`[GROUP merged] "${g.subject}": ${g.members.map(m => m.title).join('  +  ')}  (${g.reason})`);
    }
  }
  for (const s of setAside) console.log(`[GROUP set aside] "${s.title}" ${s.url}`);

    // 5. JUDGE subjects
  const verdict = await run(
    judge,
    `Facts:\n${JSON.stringify(facts)}\n\nSubjects:\n${JSON.stringify(groups.map(g => ({
      id: g.gid,
      subject: g.subject,
      titles: g.members.map(m => m.title),
      evidence: g.evidence,
    })))}`,
    JudgeSchema,
    'JUDGE',
    { fill: { followUpQuestion: null },
    generateOptions: { modelSettings: { temperature: 0, maxOutputTokens: 3000 } },
  },
  );

  // 6. Map back to real URLs, enforce rules in code, then apply the agreement bonus
  const top = verdict.ranked
    .flatMap((r: any) => {
      const g = groups.find(g => g.gid === r.id);
      if (!g) return [];
      const chk = checkJudgement(r, g);
      const base = Math.min(r.score, chk.cap);
      const bonus = agreementBonus(base, g.sources, g.queries);
      return [{
        subject: g.subject,
        role: r.role,
        score: Math.min(10, chk.cap, base + bonus),   // the bonus can never lift a page past its cap
        judgeScore: r.score,
        baseScore: base,
        bonus,
        matched: chk.matched,
        contradicted: chk.contradicted,
        droppedQuotes: chk.dropped,
        basis: chk.basis,
        ownKnowledge: chk.own,
        pointsTo: chk.pointsTo,
        capReason: r.score > chk.cap ? chk.capReason : '',
        url: g.rep.url,
        alsoCoveredBy: g.members.filter(m => m !== g.rep).map(m => m.url),
        sources: g.sources,
        queries: g.queries,
        groupReason: g.reason,
        members: g.members.map(m => ({ title: m.title, url: m.url, queries: m.foundBy })),
      }];
    })
    .sort((a: any, b: any) => b.score - a.score);

  const status = statusOf(top);
  // Names that pointer pages mention: input for the step 6 second round
  const learned = [...new Set<string>(
  top
    .filter((t: any) =>
      t.role === 'pointer' &&
      typeof t.pointsTo === 'string' &&
      t.pointsTo.length > 0
    )
    .map((t: any) => t.pointsTo),
)].filter((n: string) =>
  !top.some((t: any) =>
    t.role !== 'pointer' &&
    t.subject.toLowerCase().includes(
      n.toLowerCase().split(' ').slice(0, 2).join(' ')
    )
  )
);
   return {
    status,
    top,
    learned,
    followUpQuestion: status === 'not_found' ? verdict.followUpQuestion : null,
    trace: {
      queries,
      pool: unique.map(u => ({ title: u.title, url: u.url, queries: [...u.foundBy] })),
      candidates: candidates.map(c => ({ title: c.title, url: c.url, queries: c.foundBy })),
      setAside: setAside.map(s => ({ title: s.title, url: s.url, queries: s.foundBy })),
      groups: groups.map(g => ({ subject: g.subject, size: g.members.length, reason: g.reason })),
      grouperReturned: (grouping.groups ?? grouping.merges ?? []).length,
    },
  }
};

