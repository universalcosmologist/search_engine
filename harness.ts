import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { findContent } from './pipeline.ts';

// ---------- Test cases ----------
// match:    regex tested on page title + URL (and the subject name). Do NOT use the /g flag.
// goodLink: optional. The page you would actually want returned for this memory.
// The answer keys below are from my memory. Verify them before trusting the results.
const CASES = [
  {
    name: 'suez',
    type: 'event',
    answer: 'Ever Given blocking the Suez Canal, March 2021',
    match: /suez|ever given/i,
    goodLink: undefined,
    memory: `A few years ago a huge cargo ship got stuck sideways in a canal and blocked world trade for about a week. There was a photo of a tiny digger trying to dig it free, and everyone made jokes about it.`,
  },
  {
    name: 'david',
    type: 'video',
    answer: 'David After Dentist (YouTube, 2009)',
    match: /david after dentist/i,
    goodLink: /txqiwrbYGrs/,
    memory: `A video of a little kid in the back of a car after getting dental surgery, completely out of it from the anesthesia, asking his dad if this was real life. His dad was filming him.`,
  },
  {
    name: 'serial',
    type: 'podcast',
    answer: 'Serial, season 1 (2014)',
    match: /serialpodcast\.org|genius\.com\/serial|serial podcast|serial.*episode \d|episode \d.*serial/i,
    goodLink: undefined,
    memory: `A podcast about a murder from the 90s of a high school girl in Baltimore. Her ex-boyfriend was convicted, and the host questions whether he did it. There was a lot about a payphone and a Best Buy. I think it was an NPR show.`,
  },
  {
    name: 'carr-article',
    type: 'article',
    answer: '"Is Google Making Us Stupid?" by Nicholas Carr, The Atlantic, 2008',
    match: /google making us stupid|nicholas carr/i,
    goodLink: /theatlantic\.com.*google-making-us-stupid/i,
    memory: `I read a long magazine article years ago by a writer who said he couldn't concentrate on long books anymore because of the internet. It brought up Nietzsche and a typewriter, and ended with a scene from a space movie where a computer begs not to be shut down.`,
  },
  {
    name: 'movie',
    type: 'movie',
    answer: 'Wrong Turn (2021)',
    match: /wrong turn/i,
    goodLink: undefined,
    memory: `There was a movie I saw a few years ago. I don't remember the title but it was about a group of friends who visit an unknown place and get followed by people with weird masks. One of the friends knocks one of them with a wooden log, then they all get captured and punished one by one. The friend who hit the masked person gets brutally killed by their leader with a wooden log, and another friend gets his eyes burnt with an iron rod. Only one girl survives and her father finds that place and tries to save her. At the end of the movie the leader and his people visit that same girl's house. It is a Hollywood movie and the actors were talking in English.`,
  },
];

// ---------- Arguments ----------
// Examples:  node harness.ts --only suez --verbose
//            node harness.ts --only carr-article,serial --repeat 3 --label "temp 0"
const args = process.argv.slice(2);
const flag = (name: string): string | null => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? null : (args[i + 1] ?? '');
};
const verbose = args.includes('--verbose');   // show the pipeline's own logs
const details = args.includes('--details');   // show ranked subjects and grouper work for every case
const dump = args.includes('--dump');         // print each raw findContent result (debugging)
const only = flag('only')?.split(',').map(s => s.trim().toLowerCase());
const repeat = Math.max(1, Number(flag('repeat') ?? 1));
const pauseSec = Number(flag('pause') ?? 30);   // pause between cases, for Groq's per-minute token limit
const label = flag('label') ?? '';

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const text = (p: { title: string; url: string }) => `${p.title} ${p.url}`;

// Silence the pipeline's logs, but keep retry, rescue and grouping-summary messages visible
async function quiet<T>(fn: () => Promise<T>): Promise<T> {
  if (verbose) return fn();
  const realLog = console.log;
  console.log = (...a: any[]) => {
    const s = a.map(String).join(' ');
    if (/SALVAGED|Retrying|too long to wait|could not parse|still fails|\[GROUP\]/i.test(s)) realLog('\n   ' + s);
  };
  try {
    return await fn();
  } finally {
    console.log = realLog;
  }
}

// ---------- Where did the right answer end up? ----------
function evaluate(c: (typeof CASES)[number], out: any) {
  if (dump) {
    console.log('\nRAW RESULT:');
    console.log(out);
  }
  const t = out.trace;
  const re = c.match;

  const poolHits = t.pool.filter((p: any) => re.test(text(p)));
  const candHits = t.candidates.filter((p: any) => re.test(text(p)));
  const asideHit = t.setAside.some((p: any) => re.test(text(p)));
  const idx = out.top.findIndex(
    (e: any) => re.test(e.subject) || e.members.some((m: any) => re.test(text(m))),
  );
  const rank = idx === -1 ? null : idx + 1;

  let stage: string;
  if (rank) stage = `ranked #${rank}`;
  else if (asideHit) stage = 'set aside by grouper';
  else if (candHits.length) stage = 'grouped, not ranked';
  else if (poolHits.length) stage = 'cut before grouping';
  else stage = 'never retrieved';

  const foundBy: number[] = [...new Set<number>(poolHits.flatMap((p: any) => p.queries))].sort();

  let link = '-';
  if (c.goodLink && rank) {
    const rep: string = out.top[idx].url;
    link = c.goodLink.test(rep) ? 'ok' : poolHits.some((p: any) => c.goodLink!.test(p.url)) ? 'other+' : 'other';
  }

  // Grouper: pages -> subjects. "15>15!" means nothing merged across 8+ pages, a likely grouper failure.
  const groups = t.groups ?? [];
  const mergedGroups = groups.filter((x: any) => x.size > 1);
  const groupsCol = t.groups
    ? `${t.candidates.length}>${groups.length}${mergedGroups.length === 0 && t.candidates.length >= 8 ? '!' : ''}`
    : '-';

  return {
    stage,
    rank,
    status: out.status,
    role: rank ? out.top[idx].role : null,
    queriesFound: foundBy.length,
    queriesRun: t.queries.length,
    queries: t.queries,
    foundByQueries: foundBy.map((i: number) => t.queries[i]),
    link,
    score: rank ? out.top[idx].score : null,
    returnedUrl: rank ? out.top[idx].url : null,
    topSubjects: out.top.map((e: any) => `${e.score} [${e.role}] ${e.subject}${e.capReason ? `   (capped: ${e.capReason})` : ''}`),
    topCandidates: t.candidates.slice(0, 8).map((c: any) => `${c.title}  (queries ${c.queries.join(',')})`),
    groupsCol,
    grouperReturned: t.grouperReturned,
    mergedGroups: mergedGroups.map((g: any) => `${g.subject} (${g.size} pages): ${g.reason}`),
    learned: out.learned ?? [],
    followUp: out.followUpQuestion ?? null,
  };
}

// ---------- Run ----------
const cases = CASES.filter(c => !only || only.includes(c.name));
const jobs = cases.flatMap(c => Array.from({ length: repeat }, (_, i) => ({ c, run: i + 1 })));
const rows: any[] = [];

for (let i = 0; i < jobs.length; i++) {
  const { c, run } = jobs[i];
  const name = repeat > 1 ? `${c.name}#${run}` : c.name;
  const started = Date.now();
  process.stdout.write(`[${i + 1}/${jobs.length}] ${name} ... `);
  try {
    const out = await quiet(() => findContent(c.memory));
    const row = { name, ...evaluate(c, out), seconds: Math.round((Date.now() - started) / 1000) };
    rows.push(row);
    console.log(row.stage);
  } catch (err: any) {
    rows.push({ name, stage: 'ERROR', error: String(err?.message ?? err).slice(0, 300), seconds: Math.round((Date.now() - started) / 1000) });
    console.log('ERROR');
  }
  if (i < jobs.length - 1 && pauseSec > 0) await sleep(pauseSec * 1000);
}

// ---------- Report ----------
const pad = (v: any, n: number) => String(v ?? '-').padEnd(n);
const LINE = 96;
console.log('\n' + pad('case', 16) + pad('result', 24) + pad('status', 11) + pad('rank', 6) + pad('queries', 9) + pad('groups', 9) + pad('link', 8) + pad('score', 7) + 'sec');
console.log('-'.repeat(LINE));
for (const r of rows) {
  const q = r.queriesRun ? `${r.queriesFound}/${r.queriesRun}` : '-';
  console.log(pad(r.name, 16) + pad(r.stage, 24) + pad(r.status, 11) + pad(r.rank, 6) + pad(q, 9) + pad(r.groupsCol, 9) + pad(r.link, 8) + pad(r.score, 7) + (r.seconds ?? '-'));
}

const n = rows.length;
console.log('-'.repeat(LINE));
console.log(
  `answered (rank 1, not abstained): ${rows.filter(r => r.rank === 1 && r.status !== 'not_found').length}/${n}   ` +
  `rank 1: ${rows.filter(r => r.rank === 1).length}/${n}   ` +
  `top 5: ${rows.filter(r => r.rank).length}/${n}   ` +
  `retrieved at all: ${rows.filter(r => r.stage !== 'never retrieved' && r.stage !== 'ERROR').length}/${n}   ` +
  `errors: ${rows.filter(r => r.stage === 'ERROR').length}`,
);
// The worst outcome: confident but wrong
const confidentWrong = rows.filter(r => r.stage !== 'ERROR' && r.rank !== 1 && r.status && r.status !== 'not_found');
console.log(`confident but wrong: ${confidentWrong.length}/${n}${confidentWrong.length ? '  (' + confidentWrong.map(r => r.name).join(', ') + ')' : ''}`);
// Possible grouper failures: 8+ pages and nothing merged
const grouperSuspect = rows.filter(r => typeof r.groupsCol === 'string' && r.groupsCol.endsWith('!'));
if (grouperSuspect.length) console.log(`grouper merged nothing: ${grouperSuspect.map(r => r.name).join(', ')}`);

for (const r of rows.filter(r => r.error)) console.log(`\n${r.name}: ${r.error}`);

const failed = (r: any) => r.topSubjects && (r.rank !== 1 || r.status === 'not_found');

for (const r of rows.filter(r => r.topSubjects && (details || failed(r)))) {
  console.log(`\n${r.name} — ${r.status}, what the judge ranked:`);
  r.topSubjects.forEach((s: string) => console.log('   ' + s));
  if (r.foundByQueries?.length) console.log('   answer found by: ' + r.foundByQueries.join('  |  '));

  if (r.grouperReturned !== undefined) {
    console.log(`   grouper returned ${r.grouperReturned} groups; ${r.mergedGroups.length} merged subjects:`);
    r.mergedGroups.forEach((m: string) => console.log('     ' + m));
  }

  if (failed(r)) {   // always shown for failures, even without --details
    console.log('   queries run:');
    r.queries.forEach((q: string, i: number) => console.log(`     ${i}. ${q}`));
    console.log('   top candidates:');
    r.topCandidates.forEach((c: string) => console.log('     ' + c));
    if (r.learned.length) console.log('   names learned from pointer pages: ' + r.learned.join(', '));
    if (r.followUp) console.log('   judge asks: ' + r.followUp);
  }
}

// ---------- Compare with the previous run, then save ----------
mkdirSync('results', { recursive: true });
if (existsSync('results/last.json')) {
  const prev = JSON.parse(readFileSync('results/last.json', 'utf8'));
  console.log(`\nChanges since the previous run${prev.label ? ` ("${prev.label}")` : ''}:`);
  let changed = false;
  for (const r of rows) {
    const p = prev.rows.find((x: any) => x.name === r.name);
    if (p && p.stage !== r.stage) {
      console.log(`   ${r.name}: ${p.stage}  ->  ${r.stage}`);
      changed = true;
    }
  }
  if (!changed) console.log('   no change in any case');
}
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const payload = JSON.stringify({ label, when: new Date().toISOString(), rows }, null, 2);
writeFileSync(`results/run-${stamp}.json`, payload);
writeFileSync('results/last.json', payload);
console.log(`\nSaved results/run-${stamp}.json`);