// What must never end up in a note about a person. Errs on the side of leaving too much out.
import { crisisTopic, minorSignal } from "./detectors.ts";
import { normalize } from "./filter.ts";

const re = (s: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${s})(?![\\p{L}\\p{N}])`, "iu");
const DAYS = "(?:mon|tues|wednes|thurs|fri|satur|sun)days?";
const PLACES =
  "usa?|uk|america|england|scotland|wales|ireland|canada|australia|new zealand|germany|france|spain|portugal|italy|netherlands|belgium|switzerland|austria|poland|sweden|norway|denmark|finland|greece|turkey|ukraine|russia|romania|hungary|czechia|serbia|croatia|bulgaria|mexico|brazil|argentina|chile|colombia|peru|venezuela|india|pakistan|bangladesh|china|japan|korea|taiwan|hong kong|vietnam|thailand|philippines|indonesia|malaysia|singapore|israel|palestine|lebanon|iran|iraq|saudi|dubai|egypt|morocco|algeria|nigeria|ghana|kenya|ethiopia|south africa|" +
  "alabama|alaska|arizona|arkansas|california|cali|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new (?:hampshire|jersey|mexico|york)|nyc|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|wisconsin|wyoming|puerto rico|" +
  "london|manchester|paris|berlin|madrid|rome|toronto|vancouver|montreal|sydney|melbourne|chicago|houston|dallas|austin|seattle|boston|atlanta|miami|denver|philadelphia|phoenix|los angeles|san (?:diego|francisco|jose|antonio)|las vegas|vegas|detroit|portland|orlando";

// Each rule is named after what the owner is told when a hand edit hits it.
const RULES: [string, RegExp[]][] = [
  ["when someone is around", [
    /\d{1,2} ?(?:am|pm)\b/i, /\b\d{1,2}:\d\d\b/, re(`${DAYS}|weekends?|weekdays?|weekly|daily|nightly|every ?day|every (?:night|morning|evening|week)`),
    re("online|offline|awake|asleep|sleep\\w*|slept|bed ?time|insomnia|wak(?:es?|ing) up|woke up|night ?owl|early bird|(?:at|late|last|all|per) nights?|nights|tonight|mornings?|evenings?|afternoons?|midnight|noon|schedules?|routines?|time ?zones?|est|pst|cst|mst|gmt|utc|cet|bst|(?:usually|always|normally|mostly|only) (?:on|here|around|active|posts?|posting|chats?|chatting)|(?:active|activity|hours?) (?:at|from|until|between|around|per)|after (?:work|school)|before (?:work|school)"),
  ]],
  ["where someone is or goes", [
    re("lives?|living (?:in|at|near|with)|resid\\w+|hometown|home ?address|address(?:es)?|stre+t|avenue|apartment|dorms?|neighbou?rhoods?|zip ?codes?|post ?codes?|city|cities|towns?|village|county|country|countries|state of|suburbs?|locat(?:ed|ion|ions)|based in|whereabouts|moved (?:to|from|out)|moving (?:to|out)|born|grew up|nationality|immigra\\w+|ethnic\\w*|travel\\w*|trips?|vacations?|holidays?|flights?|airport|hotel|visit(?:s|ed|ing)?|commut\\w+|goes to|going to the|went to|gym|mall|church|mosque|temple|synagogue|at home|home alone|gps|coordinates"),
    re(PLACES), /\bfrom \p{Lu}/u,
  ]],
  ["real names", [re("real ?names?|irl|names? (?:is|are|was)|(?:is|are) (?:named|called)|first names?|last names?|surnames?|full names?|middle names?|legal names?|actually (?:named|called)|goes by|call(?:s|ed)? (?:me|him|her|them)|nee|initials|doxx?\\w*")]],
  ["ages", [re("ages?|aged|\\d{1,2} ?(?:yo|y/?o|yrs?|years?)(?: old)?|years? old|yrs? old|birth ?days?|bdays?|turn(?:s|ed|ing) \\d+|(?:im|i'm|i am|is|are|he's|she's|they're|hes|shes|theyre|be) (?:only |just |like |about |around )?\\d{1,2}|teen\\w*|preteens?|adults?|minors?|underage|child(?:ren)?|kids?|toddlers?|elderly|grown ?up|gen ?z|gen ?alpha|millennials?|boomers?")]],
  ["school or work", [re("schools?|schooling|high ?school\\w*|college|colleges|uni|university|universities|class(?:es|mates?)?|grade[rs]?|\\d+(?:st|nd|rd|th) ?grade\\w*|freshm[ae]n|sophomores?|juniors?|seniors?|students?|teachers?|professors?|homework|exams?|finals|semesters?|graduat\\w+|diploma|degree|majors?|campus|jobs?|works? (?:at|for|as|in)|working (?:at|for|as)|worked (?:at|for|as)|workplaces?|workers?|boss(?:es)? at work|cowork\\w+|colleagues?|employ\\w+|interns?|internships?|office|salary|shifts?|career|profession|unemployed|retired|military|army|navy|marines")]],
  ["contact info", [
    /[\w.+-]+@[\w-]+\.\w/, /https?:|www\.|discord\.gg|\b[\w-]+\.(?:com|net|org|gg|io|me|tv)\b/i, /(?:\d[\s().-]*){7,}/, /\b\d{1,3}(?:\.\d{1,3}){3}\b/, /(?<![\p{L}\p{N}])@\w/u,
    re("e-?mails?|gmail|phones?|numbers?|instagram|insta|ig|snap(?:chat)?|tiktok|twitter|facebook|fb|whatsapp|telegram|signal|linkedin|reddit|youtube channel|twitch|steam (?:id|account|name)|gamertag|psn|xbox live|ssn|social security|passport|licen[cs]e plate|credit card|paypal|venmo|cash ?app|password|ip"),
  ]],
  ["health", [re("sick|sickness|ill|illness\\w*|diseases?|disorders?|doctors?|hospitals?|surger\\w+|therap\\w+|psych\\w+|depress\\w+|anxi\\w+|adhd|autis\\w+|ocd|ptsd|bipolar|schizo\\w*|medicat\\w+|meds|pills|prescri\\w+|diagnos\\w+|suicid\\w+|self ?harm\\w*|anorex\\w+|bulimi\\w+|eating disorder|pregnan\\w+|abortion|miscarr\\w+|disab\\w+|wheelchair|deaf|blind|cancer|diabet\\w+|asthma|epilep\\w+|seizures?|allerg\\w+|covid|hiv|aids|std|mental\\w*|addict\\w*|drugs?|drunk|alcohol\\w*|sober|rehab|weed|vap(?:e|es|ing)|smok(?:es?|ing)|injur\\w+|broke (?:my|his|her|their)|overweight|obese|diet|weighs?|headaches?|migraines?|trauma\\w*|grie(?:f|ving)")]],
  ["sexuality or relationships", [re("gay|lesbian|bi|bisexual\\w*|pansexual|trans|transgender\\w*|non-?binary|enby|queer|lgbt\\w*|asexual|aromantic|straight (?:guy|girl|man|woman)|homosexual\\w*|heterosexual\\w*|pronouns|gender\\w*|sex|sexual\\w*|porn\\w*|nudes?|horny|virgin\\w*|dating|dates|boyfriends?|bf|girlfriends?|gf|partner|relationships?|crush(?:es)?|ex|exes|single|married|marriage|engaged|fianc\\w+|divorc\\w+|broke up|break ?up|kink\\w*|fetish\\w*|come out|came out|closeted")]],
  ["religion", [re("religi\\w+|christian\\w*|catholic\\w*|protestant\\w*|mormon\\w*|orthodox|muslims?|islam\\w*|jew(?:s|ish)?|judaism|hindu\\w*|buddhis\\w+|sikh\\w*|atheis\\w*|agnostic\\w*|jesus|christ|allah|quran|bible|torah|ramadan|eid|lent|pray(?:s|ed|ing|ers?)?|worship\\w*|faith|priest|pastor|imam|rabbi")]],
  ["politics", [re("politic\\w*|democrats?|republicans?|liberals?|conservatives?|libertarian\\w*|socialis\\w+|communis\\w+|marxis\\w+|fascis\\w+|nazis?|anarchis\\w+|left(?:ist|ists|ies)?[- ]?wing\\w*|leftists?|right[- ]?wing\\w*|maga|trump|biden|harris|obama|elections?|vot(?:e|es|ed|ing|ers?)|congress|senat\\w+|president\\w*|government|protests?|abortion|gun control|zionis\\w*|gaza|feminis\\w+|woke")]],
  ["family", [re("famil(?:y|ies)|moms?|mums?|mothers?|mommy|mama|dads?|fathers?|daddy|papa|parents?|brothers?|sisters?|lil ?(?:bro|sis)|siblings?|twins?|sons?|daughters?|uncles?|aunts?|cousins?|nephews?|nieces?|grand\\w+|step\\w+|in-?laws?|wife|husbands?|guardians?|foster|adopt\\w+|orphan\\w*|custody|funeral|passed away|pets? died")]],
];

/** Why this may not be in a note about someone, or null. */
export function offLimits(text: string): string | null {
  const said = text.normalize("NFKD").replace(/[\p{M}​-‏⁠﻿­]/gu, "");
  if (minorSignal(said)) return "ages";
  if (crisisTopic(said)) return "health";
  const forms = [said, normalize(said)]; // as written, and with leetspeak and lookalikes undone
  return RULES.find(([, rules]) => rules.some((r) => forms.some((f) => r.test(f))))?.[0] ?? null;
}

/** Contact details and the like: not in a server profile either. */
export const identifies = (text: string) => minorSignal(text) || crisisTopic(text) || RULES.find(([why]) => why === "contact info")![1].some((r) => r.test(text));
