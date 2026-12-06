import z from 'zod';

const Quoted = z.object({
  fact: z.string(),
  quote: z.string().describe('Exact words copied from a title or excerpt, at most 12 words'),
});

const Matched = z.object({
  fact: z.string().describe('The remembered fact, in a few words'),
  quote: z.string().describe('Exact words copied from a title or excerpt, at most 12 words. Empty only if you used your own knowledge'),
  factRole: z.enum(['premise', 'inside']).describe("Copy this fact's role from the input"),
  high: z.boolean().describe("true only if this fact's distinctiveness is 'high' in the input"),
});

const Contradicted = z.object({
  fact: z.string(),
  quote: z.string().describe('Exact words copied from a title or excerpt'),
});

export const JudgeSchema = z.object({
  ranked: z.array(z.object({
    id: z.number().describe('The subject id from the input'),
    role: z.enum(['itself', 'reference', 'coverage', 'pointer', 'unrelated']),
    score: z.number().describe('0 to 10'),
    matched: z.array(Matched),
    contradicted: z.array(Contradicted),
    basis: z.enum(['page_text', 'own_knowledge', 'both']),
    pointsTo: z.string().nullable().describe('Only for role pointer: the name of the work the page names, as written on the page'),
  })),
  followUpQuestion: z.string().nullable(),
});

export const FactsSchema = z.object({
  contentType: z.enum(['movie', 'tv_show', 'video', 'article', 'podcast', 'other']),
  summary: z.string().describe('One sentence on what the work is about, using only the person\'s words'),
  facts: z.array(z.object({
    text: z.string(),
    role: z.enum(['premise', 'inside']),
    certainty: z.enum(['sure', 'unsure']),
    distinctiveness: z.enum(['high', 'medium', 'low']),
  })),
  context: z.array(z.string()).describe('Format, when or where it was seen, language. Not facts about the content'),
  notStated: z.array(z.string()),
});

export const PlanSchema = z.object({
  queries: z.array(z.object({
    query: z.string(),
    kind: z.enum(['premise', 'premise_plus_detail', 'outcome', 'question']),
  })),
});

export const MergeSchema = z.object({
  merges: z.array(z.object({
    subject: z.string().describe('Short name from the page text or URL'),
    ids: z.array(z.number()).describe('Two or more ids'),
    reason: z.string(),
  })),
  notSpecific: z.array(z.number()),
});

// Judge now scores subjects, so `work` is gone and `id` means subject id

export const GroupSchema = z.object({
  groups: z.array(z.object({
    subject: z.string().describe('Short name from the page text or URL: title + year, or what/where/when'),
    ids: z.array(z.number()),
    reason: z.string().describe('The evidence used, e.g. "same imdb id tt1375666" or "both titles name The Last Cabin (2025)"'),
  })),
  notSpecific: z.array(z.number()).describe('ids of pages that are about no single subject'),
});

export type TextLike = { title: string; text: string };

export type Raw = { title: string; url: string; text: string; queryIdx: number };

export type Deduped = Raw & {
  foundBy: Set<number>;   // which queries surfaced this result
  alsoAt: string[];       // other URLs merged into this entry
};

export type Candidate = {
  id: number;
  title: string;
  url: string;
  text: string;      // full text, used to choose the representative page
  snippet: string;   // 250 chars, what the models see
  foundBy: number[];
  alsoAt: string[];
};

export type Group = {
  gid: number;
  subject: string;
  reason: string;        // why the grouper put these pages together
  members: Candidate[];
  rep: Candidate;        // the page shown to the user
  sources: number;       // independent sources covering the subject
  queries: number;       // different queries that surfaced it
  evidence: string[];    // 1-2 snippets for the judge
};