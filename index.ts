//we are building a agent which can search on internet for a video with only the description and info about what's inside
//  but no title 
//atach some api key here 
//reolsve this and add search agent
//we are using groq api key instead here
//integrate the tavily api key to search for videos on internet
//we need to define the tool itself as what mastra passes to the groq is not enough as groq requires some more input 
//so optional arguments for mastra as needed by groq
//now we are gonna test it on few videos which are rare
//we need to improve the plan phase the queries are so stupid 
//code refactoring done and type 1 and type 2 duplicates removed
//type 3 duplicates are left 
//planner queries refactoring (can also append direct results of extractor also and also give example bro
//giving examples to planner on how to form good queries is most basic thing left )
//judge improvements left
//also the queries being made are hallucinating making facts of their own
import "dotenv/config";
import {findContent} from './pipeline.ts';

const memory = `I read a long magazine article years ago by a writer who said he couldn't concentrate on long books anymore because of the internet. It brought up Nietzsche and a typewriter, and ended with a scene from a space movie where a computer begs not to be shut down.`;
const out = await findContent(memory);
console.log('\n=== TOP RESULTS ===');
console.log(JSON.stringify(out, null, 2));

/*const webSearchTool=createTool({
  id:'web_search',
  description:'Search the web. Returns titles, URLs and short snippets.',
  inputSchema:z.object({
    query:z.string().describe('The search query to use.'),
  }),
  execute:async(args:any)=>{
    const query=args.query ?? args.context?.query;
    console.log('[web_search] model asked for:', query);
    try {
      const res = await tvly.search(query, { maxResults: 5 });
      console.log('[web_search] results:', res.results.map((r: any) => r.url));
      return { results: res.results.map((r: any) => ({
        title: r.title, url: r.url, snippet: String(r.content).slice(0, 300),
      })) };
    } catch (err) {
      console.error('[web_search] FAILED:', err);
      throw err;
    }
  },
})


const ResultSchema = z.object({
  status: z.enum(['found', 'not_found']),
  url: z.string().nullable(),
  failureReason: z
    .enum(['NO_SEARCH_TOOL', 'DESCRIPTION_TOO_VAGUE', 'NO_RESULTS_FOUND', 'RESULTS_NOT_MATCHING'])
    .nullable(),
  explanation: z.string(),
  whatWouldHelp: z.string(),
});
*/

// ---------- Three tool-free agents ----------

/*export const SearchAgent = new Agent({
  id:'search_agent',
  name: 'you are expert in finding stuff on the internet with little information',
  tools:{search:webSearchTool},
  instructions: `
    You help find a video from a description. The user will NOT give a title.
    Your available tools: ${{ search: webSearchTool }}.
    The response should follow the schema provided,with the following fields:
         status: enum(['found', 'not_found']),
         url: string or nullable,
         failureReason: 
         enum(['NO_SEARCH_TOOL', 'DESCRIPTION_TOO_VAGUE', 'NO_RESULTS_FOUND', 'RESULTS_NOT_MATCHING'])
         or nullable,
        explanation: string,
        whatWouldHelp: string,

   Rules:
    - You can only use the tools provided to you and nothing else.
    - Only return a URL if it came from a tool result. Never invent or recall links from memory.
    - If you cannot complete the task, say exactly why, using one of these reasons:
      NO_SEARCH_TOOL, DESCRIPTION_TOO_VAGUE, NO_RESULTS_FOUND, RESULTS_NOT_MATCHING.
    - Also state what additional information or tool would let you succeed.

  `,
  model: groq('openai/gpt-oss-120b'),
});
*/

/*
const result = await SearchAgent
  .generate("There was a movie which i saw few years ago.I don't remember the title but it was about a group of friends who visit some unknown place and they get followed my people with some wierd mask and one of those friends knocks one of those people with a wodden log then they all get captured and one by one they all get killed,the friend who killed the person in the mask gets brutally killed by leader of those people with a wooden log and one friend gets this eyes gauged off only one girl among them survives and the father of that girl finds that place and tries saving her.At last part of the movie these people visit that same girl's house.It was hollywood movie and actors were talking in english.I want the closest video related to this movie.",{
    structuredOutput:{schema:ResultSchema},
    maxSteps: 10, // allow several search + answer rounds
    onStepFinish: (step: any) => {
       console.log('\n--- step finished ---');
       console.log('finishReason:', step.finishReason);
       console.log('text:', step.text);
       console.log('toolCalls:', JSON.stringify(step.toolCalls, null, 2));
       console.log('toolResults:', JSON.stringify(step.toolResults, null, 2));
    },
  });


console.log('\n=== FINAL ===');
console.log('finishReason:', result.finishReason);
console.log('text:', result.text);
console.log('object:', result.object);
console.log('usage:', result.usage);
console.log('warnings:', result.warnings);
console.log('steps:', result.steps?.length);

console.log(result.object);
*/


