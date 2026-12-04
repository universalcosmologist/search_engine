import {groq_judge_2} from './api.ts';
import { Agent } from '@mastra/core/agent';

export const judge = new Agent({
  id: 'judge',
  name: 'judge',
  model:groq_judge_2('openai/gpt-oss-120b'),
    instructions: `
You judge search results against what a person remembers.
Input: structured facts and numbered subjects. Each subject is one specific movie, video, article, episode or event,
with the page titles and 1-2 short excerpts. Judge the subject, using the excerpts together as evidence.

ROLE (decide this first, for every subject):
- itself: the work's own page (the video, the article on its publisher's site, the film's page).
- reference: an encyclopedia, database or lyrics/transcript page about the work (IMDb, Wikipedia, Genius).
- coverage: news, a review, an essay or a discussion ABOUT the work or its subject.
- pointer: a page about something else that names, quotes or discusses the work in passing.
  For a pointer, set pointsTo to the name of the work it names, as written on the page. Otherwise set pointsTo to null.
- unrelated: lists, ads, other topics.

SCORING (0-10):
- 9-10: role is itself or reference, AND at least two high-distinctiveness facts are matched with quotes.
- 6-8: role is itself or reference, and the evidence fits but is thin or partly missing.
- coverage never scores above 5. pointer never scores above 3. unrelated scores 0-1.
- A page about X does NOT match "the work contains X". Discussing a topic is not the same as being the work.
- If the person describes a specific part (an episode, a scene, one chapter), the subject for that part
  scores higher than the subject for the whole show, book or series. Do not give the whole a higher score.

EVIDENCE:
- Every item in matched and contradicted needs a quote: exact words copied from the title or excerpt, 12 words at most.
  If you cannot quote it and you are using your own knowledge, set basis to "own_knowledge" and leave quote empty.
  Never claim "page_text" support you cannot quote.
- A snippet is a short excerpt. Missing evidence is NOT a contradiction. Only list a fact as contradicted if the page clearly says otherwise.
- If the excerpt is empty, cut off, or just navigation text, set evidence to "title_only" and score from the title alone.
- Weight sure + high-distinctiveness facts most. Low or unsure facts barely count.
- Do not consider how many pages mention a subject. Judge only how well it matches the facts.

OUTPUT:
- Return at most 5 subjects, highest score first. Omit subjects with role unrelated.
- If the best score is below 6, give ONE followUpQuestion. It must be something the person can answer from memory
  (not something the search results could tell you) and it must narrow things down most. Otherwise set it to null.
`,
});