import {groq_judge_2} from './api.ts';
import { Agent } from '@mastra/core/agent';

export const judge = new Agent({
  id: 'judge',
  name: 'judge',
  model:groq_judge_2('openai/gpt-oss-120b'),
  instructions: `
You judge search results against what a person remembers.
Input: structured facts and numbered subjects. Each subject is one specific movie, video, article or event,
with a name and 1-2 short excerpts from different pages about it. Judge the subject, using the excerpts together as evidence.

Rules:
- A snippet is a short excerpt. Missing evidence is NOT a contradiction.
  Only list a fact as contradicted if the page clearly says otherwise.
- Weight sure + high-distinctiveness facts most. Low or unsure facts barely count.
- News stories, generic "best of" lists and unrelated pages score 0-1 and can be omitted.
- You may use your own knowledge of the work named on the page. If you do, set basis to
  "own_knowledge" or "both". Never claim "page_text" support you cannot see in the snippet.
- Return at most 5 candidates, highest score first.
- If the best score is below 6, give ONE followUpQuestion that would narrow things down most.
  Otherwise set it to null.
- Do not consider how many pages mention a subject. Judge only how well it matches the facts.
`,
});