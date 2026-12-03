// Tokenising, stopwords, typo detection and privacy filters for the collector.
// Pure functions. The only reads are local lookups: the OS account, host and home-path names (node:os)
// and, when the machine has one, the system word list (systemWords). Nothing here ever writes prompt text.
import fs from 'node:fs';
import os from 'node:os';

const words = (s) => s.split(/\s+/).filter(Boolean);

// ~400 English stopwords (function words, pronouns, auxiliaries, common adverbs).
export const STOPWORDS = new Set(words(`
a about above across after afterwards again against all almost alone along already also although always am among amongst amoungst an and another any anyhow anyone anything anyway anywhere are aren't around as at
be became because become becomes becoming been before beforehand behind being below beside besides between beyond both but by
can can't cannot could couldn't
did didn't do does doesn't doing done don't down due during
each eg either else elsewhere enough etc even ever every everyone everything everywhere except
few first for former formerly from further
had hadn't has hasn't have haven't having he he'd he'll he's hence her here hereafter hereby herein hereupon hers herself him himself his how however hundred
i i'd i'll i'm i've ie if in indeed into is isn't it it'd it'll it's its itself
just
last latter latterly least less let let's like likely ltd
made many may me meanwhile might mine more moreover most mostly much must mustn't my myself
namely neither never nevertheless next no nobody none noone nor not nothing now nowhere
of off often on once one only onto or other others otherwise our ours ourselves out over own
per perhaps please
rather re
same seem seemed seeming seems several shall shan't she she'd she'll she's should shouldn't since so some somehow someone something sometime sometimes somewhere still such
than that that'll that's the their theirs them themselves then thence there thereafter thereby therefore therein thereupon these they they'd they'll they're they've this those though through throughout thru thus to together too toward towards
under unless until up upon us
very via
was wasn't we we'd we'll we're we've well were weren't what what's whatever when whence whenever where where's whereafter whereas whereby wherein whereupon wherever whether which while whither who who's whoever whole whom whose why why's will with within without won't would wouldn't
yet you you'd you'll you're you've your yours yourself yourselves
zero
dont cant wont doesnt didnt isnt arent wasnt werent havent hasnt hadnt couldnt wouldnt shouldnt thats whats im ive youre theyre lets
one two three four five six seven eight nine ten eleven twelve twenty thirty forty fifty hundred thousand million
also among amongst ever every mr mrs ms dr vs via yes
`));

// Filler words: common in prompts but say nothing about the person.
export const FILLER = new Set(words(`
please can make also just like need want thanks thank thx pls plz ok okay yes yeah yep hey hi hello lets let get now really actually sure maybe try something anything everything nothing things thing way look see know think help
`));

// Swear words: counted in `swears` only, never emitted.
export const SWEARS = new Set(words(`
fuck fucking fucked fucker fucks fuckin fuckn shit shitty shitting bullshit damn damned dammit damnit goddamn goddamnit bitch bitches bastard asshole crap crappy piss pissed dick wtf stfu
`));

// Extra common English content words. Used only to stop the fuzzy typo detector
// from flagging real words that happen to be one edit away from a frequent word.
const COMMON = new Set(words(`
able access account action active add added adding after again against age agent all allow almost alone already always among answer any anyone app append apply area argument around array ask assume attempt author available back base basic batch before begin behind being below best better between beyond big bit blank block body book bool both branch break bring broken browser bug build built bulk business but buy call called calls came can cannot cant card care case cases cause cause center change changed changes check checked choose class clean clear client close code color column come command comment commit common compare complete config connect console contain content context continue control copy core correct cost could count course cover create created current cut data date day deal debug default define delete demo depend deploy describe design detail details develop dev dict did different direct directory display distance doc docs document does doing done double down draft drop due dump each early easy edge edit editor effect either element else email empty end enough enter entry environment error errors escape even event ever every example exist exists exit expect explain export express extra fact fail failed fails false family far fast feature feel few field fields file files fill filter final find fine finish fire first fix fixed fixes flag flow focus folder follow font force form format found frame free frequently from front full function functions gain game general generate get give given global goal going good got graph great group guess guide had half hand handle hard has hash head header health heavy help hidden high hit hold home hook hope host hour however html http icon idea image import important include includes index info init inline input insert inside install instead issue issues item items job join json just keep key keys kind know known label language large last late later launch layer layout lead learn least leave left length less let letter level library lift light like limit line lines link list listen little live load local log logic long look loop lose lost low machine main make makes making manage map mark match matter max may mean meant media member memory menu merge message method middle might mind min minute mix mock mode model modify module monitor month more most move much multi must name native need needs nest network never new news next nice node none normal note nothing notice number object off offer often okay old once one only open option options order other others output over overview owner pack package page pages paint pair panel paper parse part pass past path patch pattern pause pay peer pending people perform period permission phase pick piece pin pipe place plain plan plant platform play plugin point policy poll pop port position post power practice prefer prepare present preview previous print prior private problem process produce product profile program project prompt prompts properly property protect provide public pull purpose push put query question quick quite range rate rather raw read ready real reason receive record recover reduce refer refresh regular related release remain remote remove rename render repeat replace reply report request require reset resize resolve resource rest result return review right role root round route row rule run running runs safe same sample save scale scan scope screen script search second section secure see seem select self send sense sent separate serial server service session set setup several shape share shell shift short show side sign signal simple since single site size skip slow small smart snap sort source space spec special speed spell split stack stage stand standard start state static status step stop store story stream string strip structure style subject submit success such suite summary support sure switch symbol sync system table tag take talk target task team tell temp term test tests text than thank thanks that their them then there these they thing things think third this those though thread through throw tile time timeout title today together token tool tools top total touch trace track trade train transfer tree trial trigger true trust try turn type types typo under unit unless until update upload upper usage use used user users uses using usual valid value values variable variant vary verify version very view visible wait want warning watch week well were what whatever when where whether which while white whole whose wide widget width will window wish with within without wonder word words work worked worker working works world would wrap write wrong year yes yet you young your zero
`));

// BORING: ~600 very common English words plus generic developer words. They say nothing distinctive
// about the person, so they are excluded from `words` (and from name review). Technology names
// (languages, frameworks, tools) are deliberately NOT here: they are the interesting part.
export const BORING = new Set(words(`
people year years day days week weeks month months hour hours minute minutes second seconds morning night today tomorrow yesterday
start started starts starting end ended ends big small long short high low old young great little bad best better right wrong left
sure different possible able important large several general certain enough whole free full open simple easy hard true false final
clear last next first third early late later soon still even back away home world life hand hands part place case point fact group
number problem question answer reason lot kind sort side head name team company system program government job money school state country
idea information service area water room mother father friend friends family child children man men woman women boy girl person
stuff bit everyone someone anyone everybody somebody nobody everything anything nothing something everywhere somewhere anywhere
be have do go say get make know take see come think look want give use find tell ask seem feel try leave call keep let begin
show hear play run move live believe bring happen write provide sit stand lose pay meet include continue set learn change lead
understand watch follow stop create speak read allow add spend grow open walk win offer remember love consider appear buy wait serve
send expect build stay fall cut reach kill remain suggest raise pass sell require report decide pull return explain hope develop
carry break receive agree support hit produce eat cover catch draw choose apply plan object sound got gotten going done doing made
many much more most every each both either few another other such own same available certain given human key main major minor
natural normal obvious particular public recent ready wide quick quickly slowly simply exactly probably usually instead already
perhaps maybe mostly really actually basically completely totally somewhat pretty fairly quite too anyway anymore else together
around almost nearly ago far near forward inside outside above below across along toward upon within without
file files folder folders directory directories run running runs test tests testing code use used using add added adding check checked
checks read write writes writing line lines list lists work works working current new real text user users image images app apps
model models make makes making change changed changes update updated updates error errors issue issues thing things way ways
time want wants need needs like look looks see try think also good now etc function functions method methods class classes
variable variables value values data input output result results option options setting settings config configuration version versions
build builds project projects feature features bug bugs fix fixed fixes step steps page pages screen view component components
script scripts command commands prompt prompts message messages response responses request requests server client service module
package library tool tools status state store path paths type types object objects array string strings number numbers return returns
call calls import export default cache log logs debug deploy release branch commit commits merge push pull repo repos repository
site website link links button menu form table row rows column columns field fields item items content title label select source
target mode level layer layers size width height style styles color colors font fonts video videos audio sound chart charts graph
plot dataset api endpoint token tokens env environment instance process thread task tasks job jobs goal goals summary description
details detail info example examples sample install installed setup restart reload refresh save saved load loaded delete remove
removed rename copy paste undo redo search found show hide display render rendered generate generated parse format convert handle
handler event events hook hooks loop loops condition conditions index map sort filter reduce pop shift join match replace insert query
queries schema migration migrations database db dev production prod staging local global remote network port host url urls
tree node nodes edge edges interface interfaces props context provider router route routes spec specs mock mocks fixture fixtures
assert expect coverage lint linter formatter pass passes passing fail fails failed failing pending done okay yeah sure stuff
says said plus correct exact specific section order rules shows showing given actual various whether fine instead
things kinds sorts parts places points cases ways lots reasons questions answers problems ideas names teams types options
`));

// Words that stay eligible as openers although they are stopwords: "why", "now", "no" are fine and fun.
const OPENER_KEEP = new Set(['why', 'now', 'no']);
// Openers are excluded only for these: stopwords (minus OPENER_KEEP), a few generic starters, swears (checked separately).
export const OPENER_STOP = new Set([
  ...[...STOPWORDS].filter((w) => !OPENER_KEEP.has(w)),
  ...words(`attached pasted ok okay yes hi hey hello thanks thank please lets let`),
]);

// Terms that must never appear in output: the OS account name and host name parts (`isPrivateName`),
// plus every home-directory path segment (`isPrivateTerm`). Computed once from the local machine.
function computePrivateSets() {
  const names = new Set();
  const addTo = (set, s) => {
    for (const part of String(s ?? '').toLowerCase().split(/[^\p{L}]+/u)) if (part.length >= 2) set.add(part);
  };
  try { addTo(names, os.userInfo().username); } catch { /* no account info in some sandboxes */ }
  try { addTo(names, os.hostname()); } catch { /* ignore */ }
  const all = new Set(names);
  try { for (const seg of os.homedir().split(/[\\/]+/)) addTo(all, seg); } catch { /* ignore */ }
  return { names, all };
}
const PRIVATE = computePrivateSets();
// Username or host name part: also dropped from file and project names.
export const isPrivateName = (w) => PRIVATE.names.has(String(w).toLowerCase());
// Any token equal to a home-directory path segment, username or host name part.
export const isPrivateTerm = (w) => PRIVATE.all.has(String(w).toLowerCase());

// Words the user is unlikely to be typing as misspellings.
const NEG_FIX = new Map(words(`
dont:don't cant:can't wont:won't doesnt:doesn't didnt:didn't isnt:isn't arent:aren't wasnt:wasn't werent:weren't
havent:haven't hasnt:hasn't hadnt:hadn't couldnt:couldn't wouldnt:wouldn't shouldnt:shouldn't thats:that's whats:what's
im:i'm ive:i've youre:you're theyre:they're lets:let's
`).map((p) => p.split(':')));

// Curated common misspellings: typo -> fix. Pairs are "typo:fix".
export const CURATED_TYPOS = new Map(words(`
teh:the hte:the tehn:then thn:then nad:and adn:and taht:that waht:what whcih:which wich:which
thier:their recieve:receive recieved:received seperate:separate seperately:separately definately:definitely definatly:definitely
definitly:definitely occured:occurred occurence:occurrence untill:until becuase:because becasue:because beleive:believe beleif:belief
accomodate:accommodate acheive:achieve arguement:argument begining:beginning calender:calendar cemetary:cemetery collegue:colleague
commitee:committee concious:conscious dilemna:dilemma embarass:embarrass enviroment:environment existance:existence foriegn:foreign
freind:friend goverment:government grammer:grammar happend:happened harrass:harass hygene:hygiene immediatly:immediately
independant:independent infinate:infinite liason:liaison lenght:length maintainance:maintenance millenium:millennium neccessary:necessary
necesary:necessary noticable:noticeable occassion:occasion ocurr:occur ocurred:occurred paralel:parallel persue:pursue posession:possession
prefered:preferred probaly:probably pronounciation:pronunciation publically:publicly realy:really reccomend:recommend recomend:recommend
refered:referred relevent:relevant religous:religious remeber:remember repitition:repetition resistence:resistance rythm:rhythm
sentance:sentence sieze:seize sucess:success supercede:supersede suprise:surprise tommorrow:tomorrow tomorow:tomorrow tounge:tongue
truely:truly tusday:tuesday unfortunatly:unfortunately wiht:with whant:want woudl:would shoudl:should coudl:could cahnge:change
funtion:function fucntion:function retrun:return pritn:print improt:import cosnt:const widht:width heigth:height
jsut:just mkae:make ahve:have hvae:have langauge:language lauch:launch wrok:work wokr:work nmae:name ture:true flase:false
fasle:false retunr:return sytem:system proram:program progam:program proejct:project projet:project implmement:implement
implment:implement obejct:object objcet:object conect:connect connnect:connect initalize:initialize intialize:initialize
recieves:receives occurs:occurs writting:writing runing:running stoped:stopped comit:commit comitted:committed
dependancy:dependency dependancies:dependencies wierd:weird wierdly:weirdly pleae:please plese:please thansk:thanks
thsi:this tihs:this hwat:what wehn:when becuse:because beacuse:because
`).map((p) => p.split(':')));

// Basic privacy check on a raw whitespace chunk is folded into tokenChunk below.
const EDGE = /^[.,;:!?'"“”()\[\]{}<>*`…]+|[.,;:!?'"“”()\[\]{}<>*`…]+$/gu;

// Turns one whitespace-delimited chunk into a token, or null if it fails the privacy filter.
// Drops anything with digits, @ / \ . : _ = - and other symbols inside the word,
// identifiers (camelCase), hex-looking hashes, and anything that is not letters or apostrophes.
function tokenChunk(raw, atStart) {
  let t = raw.replace(EDGE, '');
  if (!t || !/^[\p{L}']+$/u.test(t)) return null;
  t = t.replace(/^'+|'+$/g, '');
  if (!t || /\p{Ll}\p{Lu}/u.test(t)) return null;
  let lower = t.toLowerCase();
  if (NEG_FIX.has(lower)) {
    lower = NEG_FIX.get(lower);
  } else if (lower.endsWith("'s")) {
    t = t.slice(0, -2);
    lower = t.toLowerCase();
  }
  if (!lower || /^[a-f]{8,}$/.test(lower)) return null; // hex-looking hash
  if (PRIVATE.all.has(lower)) return null; // account name, host name part or home-path segment
  const capStyle = /^\p{Lu}[\p{Ll}']*$/u.test(t);
  return { word: lower, surface: t, capStyle, midSentence: capStyle && !atStart };
}

// Tokenise prompt text. Returns [{ word, surface, capStyle, midSentence }] after the
// privacy filter (no stopword or length filtering; see isCountable for that).
export function tokenize(text) {
  const out = [];
  const lines = String(text ?? '').replace(/[‘’]/g, "'").split(/\r?\n/);
  for (const line of lines) {
    let atStart = true;
    for (const raw of line.split(/\s+/)) {
      if (!raw) continue;
      const tok = tokenChunk(raw, atStart);
      if (tok) out.push(tok);
      atStart = /[.!?]["')\]]*$/.test(raw);
    }
  }
  return out;
}

// ---- Pasted content -----------------------------------------------------------------------------
// Prompts often carry pasted logs, terminal output or code. None of that is the person's prose, so
// it is removed before any word, opener, typo or prompt-length statistic is computed.
const PASTE_TAG = /<(pasted[\w-]*|paste|terminal[\w-]*|command[\w-]*output|tool[\w-]*output|code[\w-]*block)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi;
const SYMBOL_CHAR = /[^\p{L}\p{N}\s.,!?'"’“”]/gu; // letters, digits and plain sentence punctuation are not symbols
const LOG_START = /^\s*(?:\$ |>|\{|\}|<|\[?(?:INFO|WARN|WARNING|ERROR|DEBUG|TRACE|FATAL)\]?\b)/;
const TIMESTAMP_START = /^\s*\[?\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}|^\s*\[?\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?\]?\s/;
const PERMS_START = /^\s*[-dlcbps][-rwxsStT]{9}[@+.]?(?:\s|$)/; // ls -l / drwxr-xr-x style
// Stack frames: "at fn (path:12:3)" and "at path/file.ts:12:3" (must start with a letter, so "at 10:30" is prose).
const STACK_FRAME = /^\s*at\s+[\w$.<>\[\] ]+\s\([^)]*:\d+(?::\d+)?\)\s*$|^\s*at\s+[A-Za-z_$][\w$./\\-]*:\d+(?::\d+)?\s*$/;

// True for a line that looks like code, a shell prompt, a log record or a stack frame rather than prose.
export function isCodeOrLogLine(line) {
  const s = String(line ?? '');
  if (LOG_START.test(s) || TIMESTAMP_START.test(s) || PERMS_START.test(s) || STACK_FRAME.test(s)) return true;
  const nonWs = s.replace(/\s+/g, '');
  if (!nonWs.length) return false;
  return (nonWs.match(SYMBOL_CHAR) ?? []).length / nonWs.length >= 0.2;
}

// Returns the prompt text with pasted/code/log content removed. Plain prose passes through unchanged.
export function stripPasted(text) {
  const s = String(text ?? '').replace(PASTE_TAG, '\n').replace(/[‘’]/g, "'");
  const kept = [];
  let inFence = false;
  for (const line of s.split(/\r?\n/)) {
    if (/^\s*(?:```|~~~)/.test(line)) { // fenced block: drop the fences and everything between them
      inFence = !inFence;
      continue;
    }
    if (inFence || isCodeOrLogLine(line)) continue;
    kept.push(line);
  }
  return kept.join('\n');
}

export function isSwear(word) {
  return SWEARS.has(word);
}

// A word that may go into `words` and name review: length 3..20, letters only, not a stopword,
// filler, swear or boring word.
export function isCountable(word) {
  return (
    word.length >= 3 &&
    word.length <= 20 &&
    !word.includes("'") &&
    !STOPWORDS.has(word) &&
    !FILLER.has(word) &&
    !SWEARS.has(word) &&
    !BORING.has(word)
  );
}

// An opener is the first eligible word of a prompt: letters only, 2..20 long, not in OPENER_STOP, not a swear.
export function isOpenerWord(word) {
  return /^[a-z]{2,20}$/.test(word) && !OPENER_STOP.has(word) && !SWEARS.has(word);
}

// Full Damerau-Levenshtein distance (optimal string alignment variant).
export function damerauLevenshtein(a, b) {
  const n = a.length;
  const m = b.length;
  if (n === 0) return m;
  if (m === 0) return n;
  const d = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 0; i <= n; i++) d[i][0] = i;
  for (let j = 0; j <= m; j++) d[0][j] = j;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[n][m];
}

// True when damerauLevenshtein(a, b) === 1, computed in O(n).
export function isOneEdit(a, b) {
  if (a === b) return false;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (la === lb) {
    let first = -1;
    let second = -1;
    for (let i = 0; i < la; i++) {
      if (a[i] !== b[i]) {
        if (first === -1) first = i;
        else if (second === -1) second = i;
        else return false;
      }
    }
    if (second === -1) return true; // one substitution
    return second === first + 1 && a[first] === b[second] && a[second] === b[first]; // transposition
  }
  if (la > lb) return isOneEdit(b, a);
  let i = 0;
  while (i < la && a[i] === b[i]) i++;
  return a.slice(i) === b.slice(i + 1); // one insertion into the shorter word
}

// Plural / simple inflection pairs (prompt vs prompts, make vs makes) are not typos.
function isInflectionPair(x, y) {
  const [s, l] = x.length < y.length ? [x, y] : [y, x];
  return l === s + 's' || l === s + 'es' || l === s + 'd' || l === s + 'ed';
}

// ---- Real-word check ----------------------------------------------------------------------------
// A word is "real" when it is in the system dictionary (if this machine has one), in one of the
// built-in word lists, or is a real word once a simple inflection is stripped.
let systemWordSet;
// The system word list, loaded once. null when the machine has none (e.g. Windows): the built-in lists are used then.
export function systemWords() {
  if (systemWordSet === undefined) {
    systemWordSet = null;
    for (const file of ['/usr/share/dict/words', '/usr/dict/words']) {
      try {
        const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
        systemWordSet = new Set(lines.map((w) => w.trim().toLowerCase()).filter(Boolean));
        break;
      } catch {
        /* not on this machine */
      }
    }
  }
  return systemWordSet;
}

// Real words the system dictionary usually lacks: tech terms, file types, slang. Only used by the real-word check.
const TECH_REAL = new Set(words(`
iframe hype stat stats gonna wanna gotta kinda sorta alot docs dev devs api apis json html css sql url urls npm pnpm
repo repos config configs env envs cli sdk ui ux pr prs png jpg jpeg svg gif pdf csv ts tsx js jsx md txt yaml
`));
const inLists = (w, dict) =>
  Boolean(dict?.has(w)) || COMMON.has(w) || BORING.has(w) || STOPWORDS.has(w) || FILLER.has(w) || TECH_REAL.has(w);

// Base forms of a word with one simple inflection stripped: s, es, ies, ed, d, ing, ly, er, est, 's.
// Doubled consonants are undone (stopped -> stop, getting -> get).
function baseForms(w) {
  const out = [];
  const add = (b) => {
    if (b.length >= 3) out.push(b);
  };
  const undouble = (b) => {
    if (/([^aeiou])\1$/.test(b)) add(b.slice(0, -1));
  };
  if (w.endsWith("'s")) add(w.slice(0, -2));
  if (w.endsWith('ies')) add(`${w.slice(0, -3)}y`);
  if (w.endsWith('es')) add(w.slice(0, -2));
  if (w.endsWith('s')) add(w.slice(0, -1));
  if (w.endsWith('ied')) add(`${w.slice(0, -3)}y`);
  if (w.endsWith('ed')) {
    add(w.slice(0, -2));
    add(w.slice(0, -1));
    undouble(w.slice(0, -2));
  }
  if (w.endsWith('ing')) {
    add(w.slice(0, -3));
    add(`${w.slice(0, -3)}e`);
    undouble(w.slice(0, -3));
  }
  if (w.endsWith('ly')) add(w.slice(0, -2));
  if (w.endsWith('est')) {
    add(w.slice(0, -3));
    add(w.slice(0, -4));
    undouble(w.slice(0, -3));
  }
  if (w.endsWith('er')) {
    add(w.slice(0, -2));
    add(w.slice(0, -1));
    undouble(w.slice(0, -2));
  }
  return out;
}

// Generic words (boring, stopwords, fillers) that misspellings are checked against.
let genericByLength;
const genericMisspell = new Map();
// True when W is not a real word but sits one edit from a generic word ("somthing" -> "something").
// Such a token is noise for the distinctive-words list, so `words` and `openers` drop it.
export function isGenericMisspelling(w, dict = systemWords()) {
  if (genericMisspell.has(w)) return genericMisspell.get(w);
  if (!genericByLength) {
    genericByLength = new Map();
    for (const g of [...BORING, ...STOPWORDS, ...FILLER]) {
      if (!genericByLength.has(g.length)) genericByLength.set(g.length, []);
      genericByLength.get(g.length).push(g);
    }
  }
  let hit = false;
  if (w.length >= 4 && !isRealWord(w, dict)) {
    for (let L = w.length - 1; L <= w.length + 1 && !hit; L++) {
      for (const g of genericByLength.get(L) ?? []) {
        if (isOneEdit(w, g) && !isInflectionPair(w, g)) {
          hit = true;
          break;
        }
      }
    }
  }
  genericMisspell.set(w, hit);
  return hit;
}

// True when W is a real word: listed, in the system dictionary, or a real word with an inflection stripped.
export function isRealWord(w, dict = systemWords()) {
  if (inLists(w, dict)) return true;
  return baseForms(w).some((b) => inLists(b, dict));
}

// Finds typos in a Map(word -> count) of the user's own prompt tokens.
// Returns Map(typo -> { fix, count }). Every reported typo occurs at least 3 times.
// - Curated misspellings (CURATED_TYPOS): always valid, no real-word check.
// - Fuzzy: W (>= 4 letters) is one edit from V; V occurs >= 5x as often as W; W is NOT a real word
//   (see isRealWord), and V IS a real word. Both checks use the same real-word test.
export function findTypos(counts, excluded = new Set(), { dict = systemWords() } = {}) {
  const MIN_COUNT = 3;
  const real = (w) => isRealWord(w, dict);
  const result = new Map();
  const bad = (w) =>
    excluded.has(w) || STOPWORDS.has(w) || FILLER.has(w) || SWEARS.has(w) || w.includes("'");

  for (const [typo, fix] of CURATED_TYPOS) {
    const c = counts.get(typo) ?? 0;
    if (c >= MIN_COUNT && !excluded.has(fix)) result.set(typo, { fix, count: c });
  }

  // Candidate fixes: real words, bucketed by length.
  const buckets = new Map();
  for (const [w, c] of counts) {
    if (c < 1 || w.length < 3 || bad(w) || !real(w)) continue;
    if (!buckets.has(w.length)) buckets.set(w.length, []);
    buckets.get(w.length).push([w, c]);
  }

  for (const [w, c] of counts) {
    if (c < MIN_COUNT || w.length < 4 || result.has(w) || CURATED_TYPOS.has(w) || bad(w)) continue;
    if (real(w)) continue; // a real word is never a typo
    let best = null;
    for (let L = w.length - 1; L <= w.length + 1; L++) {
      for (const [v, vc] of buckets.get(L) ?? []) {
        if (vc < 5 * c || v === w) continue;
        if (!isOneEdit(w, v) || isInflectionPair(w, v)) continue;
        if (!best || vc > best.vc) best = { v, vc };
      }
    }
    if (best) result.set(w, { fix: best.v, count: c });
  }
  return result;
}
