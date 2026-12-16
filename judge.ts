import {groq_judge} from './api.ts';
import { Agent } from '@mastra/core/agent';

export const judge = new Agent({
  id: 'judge',
  name: 'judge',
  model:groq_judge('openai/gpt-oss-120b'),
    instructions: `
You judge search results against what a person remembers.
Input: the content type, structured facts (each with a role, certainty and distinctiveness), and numbered subjects.
Each subject is one specific movie, video, article, episode or event, with page titles and short excerpts.
Judge the subject, using the excerpts together as evidence.

ROLE (decide this first, for every subject):
- itself: the work's own page (the video, the article on its publisher's site, the film's page).
- reference: an encyclopedia, database or lyrics/transcript page about the work (IMDb, Wikipedia, Genius).
- coverage: news, a review, an essay or a discussion ABOUT the work or its subject.
- pointer: a page about something else that names, quotes or discusses the work in passing.
  For a pointer, set pointsTo to the name of the work as written on the page. Otherwise set pointsTo to null.
- unrelated: lists, ads, other topics.

TARGET:
- The person may remember a work (movie, video, episode, article) or an event or story (something that happened).
- When the facts describe an event, pages that report that event are the thing they remember: use role itself
  for the main reports. Use coverage only for pages that review, discuss or react to a separate work.

SCORING (0-10):
- 9-10: role is itself or reference, and at least two high-distinctiveness facts are matched.
- 6-8: role is itself or reference, and the evidence fits but is thin.
- coverage never scores above 7. pointer never scores above 3. unrelated scores 0-1.
- A page about X does NOT match "the work contains X". Discussing a topic is not the same as being the work.
  A page that only mentions a detail (a name, a prop) is not a match. The page must be about the premise.
- A score above 5 needs at least one matched premise fact AND at least one matched high-distinctiveness fact.
  Generic details (friends, woods, someone dies) do not make a match unless the input marks them high.
- If the person describes a specific part (an episode, a scene, one chapter), the subject for that part
  scores higher than the subject for the whole show, book or series.

EVIDENCE:
- Every item in matched and contradicted needs a quote: exact words copied from a title or excerpt, 12 words at most.
- If the excerpt does not show a fact but you know the named work contains it, you may list it with basis
  "own_knowledge" and an empty quote. Use basis "page_text" only when you can quote the page.
- basis must be exactly one of: page_text, own_knowledge, both. Nothing else.
- A snippet is a short excerpt. Missing evidence is NOT a contradiction. Only list a fact as contradicted if the page clearly says otherwise.
- Weight sure + high-distinctiveness facts most. Low or unsure facts barely count.
- Do not consider how many pages mention a subject. Judge only how well it matches the facts.
- ownKnowledge: facts you know the named work contains but the excerpt does not show, as short strings, at most 3.
  Never put these in matched. Always include this key; use an empty list if there are none.

OUTPUT:
- Return at most 5 subjects, highest score first. Omit subjects with role unrelated.
- If the best score is below 6, give ONE followUpQuestion. It must be an open question the person can answer from memory
  about something the search results cannot show: where or when it was set or seen, what people or things looked like,
  anyone or any words they remember. Do not offer a choice between options, and never use words from the subject
  titles or excerpts in the question. Otherwise set it to null.
`,
});