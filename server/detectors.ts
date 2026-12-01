// Rules that flag messages for the owner. They only ever look at what other people wrote.
import { normalize } from "./filter.ts";

const clean = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[\p{M}\u200b-\u200f\u2060\ufeff\u00ad]/gu, "")
    .toLowerCase()
    .replace(/['’‘`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const re = (s: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${s})(?![\\p{L}\\p{N}])`, "u");

// ---------- someone saying they're under 18 ----------
const AGE = "(?:[6-9]|1[0-7]|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)";
const JUST = "(?:(?:only|just|literally|actually|like|still|turning|about to (?:be|turn)|gonna be|a|an|also|fr|lowkey|basically|almost|rn|legit) )*";
const NOT_AN_AGE = "(?! ?(?:min|mins|minutes?|hours?|hrs?|days?|weeks?|months?|seconds?|secs?|away|percent|feet|foot|ft|inch|inches|lvls?|levels?|wins?|kills?|deaths?|losses|games?|matches|rounds?|points?|pts|dollars|bucks|k|m|miles|km|kg|lbs|pounds|out|th|ranks?|and \\d|\\d|episodes?|chapters?|pages?|people|x|am|pm|fps|ping|ms|percent|floors?|steps?|in a row|down|up|behind|ahead|of)(?![a-z]))";
const MINOR = [
  re(`(?:im|i am|i m|iam|ima|me) ${JUST}${AGE}${NOT_AN_AGE}`),
  re(`(?:i|im) (?:just )?(?:turn|turned|turning) ${AGE}${NOT_AN_AGE}`),
  re(`(?:im|i am|am|as|me|being) ${JUST}${AGE} ?(?:yo|y o|yrs?|years?)(?: old)?`),
  re(`my ${AGE}(?:th)? (?:birthday|bday)`),
  re("(?:im|i am) (?:\\w+ )?(?:minor|underage|under ?18|not 18(?: yet)?|not an adult)"),
  re("(?:5|6|7|8|9|10)th ?grade(?:r|rs)?|(?:fifth|sixth|seventh|eighth|ninth|tenth) ?grade(?:r|rs)?"),
  re("middle ?school(?:er|ers)?|elementary ?school(?:er)?|junior high|jr high"),
  re("(?:im|i am) (?:\\w+ )?(?:freshman|sophomore) (?:in|at) (?:high ?school|hs)"),
];
const IN_THE_PAST = re("when i was|back (?:in|when)|used to|years? ago|i remember|was in|were in|my (?:kid|son|daughter|brother|sister|lil bro|lil sis|cousin|niece|nephew|child|students?|class|teacher)s?|i teach|teacher at");

export function minorSignal(text: string) {
  const t = clean(text);
  if (MINOR.slice(0, 5).some((r) => r.test(t))) return true;
  return MINOR.slice(5).some((r) => r.test(t)) && !IN_THE_PAST.test(t);
}

/** Ages are never written to disk, also not when the AI repeats one back. */
export const hideAges = (text: string) => text.replace(new RegExp(`(?<![\\d\\p{L}])(?:${AGE.slice(3, -1)})(?!\\d)`, "giu"), "#");

// ---------- crisis topics ----------
const THEY = "(?:dad|father|mom|mum|mother|stepdad|step dad|stepmom|step mom|parents?|uncle|aunt|grandpa|boyfriend|bf|girlfriend|gf|husband|wife|ex|coach|teacher|boss|foster \\w+)";
const CRISIS = [
  // suicide
  re("suicid(?:e|al)\\w*|unaliv(?:e|ed|ing) (?:my ?self|me)|kill(?:ing|ed)? (?:my ?self|me ?self)|(?<!\\d |\\d)kms(?! (?:away|from|per|an hour|long))"),
  re("(?:want|wanna|wanted|going|gonna|bout|about|ready|rather|wish i (?:could|would)|hope i|should|could|might) (?:to )?(?:just )?(?:die|be dead|end it(?: all)?|not (?:be alive|exist|wake up)|never wake up|disappear forever|jump off)"),
  re("wish i (?:was|were|wasnt|werent|didnt|never) (?:dead|alive|born|here|exist|wake up|woke up|was born|been born)"),
  re("(?:end|ending|take|taking|ended) my (?:own )?life|end(?:ing)? it all"),
  re("(?:dont|do not|didnt|dnt) (?:want to|wanna|want 2) (?:live|be alive|be here anymore|exist|wake up|go on)"),
  re("(?:no|any) (?:reason|point) (?:to|in) (?:live|living)|nothing (?:left )?to live for|better off (?:dead|without me|if i)|cant (?:do this|go on|take (?:it|this)) anymore|goodbye note|said my goodbyes"),
  // self-harm
  re("self ?harm\\w*|cut(?:ting|s)? (?:my ?self|my (?:wrists?|arms?|legs?|thighs?|skin))|(?:hurt|hurting|burn|burning|starve|starving|harm|harming|hang|hanging|shoot|shooting|drown|drowning) my ?self|slit(?:ting)? my|relapsed and cut"),
  re("overdos\\w+|(?:im|i|just) od(?:ed|ing)?|(?:took|take|taking|swallowed) (?:\\w+ ){0,4}(?:pills|meds|tylenol|advil)"),
  // abuse
  re(`${THEY} (?:\\w+ ){0,3}(?:hit|hits|hitting|beat|beats|beating|abus\\w+|molest\\w*|rape[sd]?|raping|touched|touches|touching|chok\\w+|hurts?|hurting|punch\\w*|slap\\w*|kick\\w*|threw|locks|locked) (?:me|us)(?! (?:in|at|to|by|with a score|up)(?![a-z]))`),
  re("(?:he|she|they|someone|somebody|this guy|this man) (?:\\w+ ){0,3}(?:abus\\w+|molest\\w*|rape[sd]?|raping|groomed|groom\\w*|assaulted|chok(?:ed|es)|hits) me"),
  re("(?:im|i am|am|i was|ive been|being|getting|got|get|was|been) (?:being |getting |\\w+ly )*(?:abused|raped|molested|sexually assaulted|groomed|trafficked|beaten)"),
  re("domestic (?:violence|abuse)|child abuse|sexual(?:ly)? (?:assault\\w*|abus\\w+|harass\\w+)|abusive (?:dad|father|mom|mother|parents?|home|house|household|family|relationship|bf|boyfriend|gf|girlfriend|ex|stepdad|uncle)|afraid to go home|scared to go home|not safe at home"),
  // medical emergency
  re("(?:call|calling|called|dial|need|get) (?:\\w+ ){0,2}(?:911|999|112|ambulance|paramedics?)"),
  re("(?:cant|cannot|can barely|hard to|trouble|struggling to) (?:breathe|breathing)|(?:not|isnt|stopped|wont|hardly) breathing|chest (?:pains?|hurts|is tight)"),
  re("(?<!(?:gave|giving|give|almost had|nearly had) (?:me )?(?:an? )?)(?:heart attack|seizure|stroke symptoms|allergic reaction|anaphyla\\w+|diabetic coma)"),
  re("(?:having|had) a stroke|bleeding (?:out|a lot|so much|badly|really bad|everywhere|heavily)|(?:wont|cant) stop (?:the )?bleeding|lost (?:a lot|so much) (?:of )?blood"),
  re("(?:passed out|unconscious|unresponsive|collapsed|wont wake up|isnt waking up|not waking up|drank bleach|been poisoned|poisoned me|got stabbed|been stabbed|got shot|been shot)"),
];

export const inCrisis = (text: string) => crisisTopic(text) || /possible crisis/i.test(text); // the second is what the models are told to write

/** Errs on the side of catching too much: a hit only means the owner approves the reply by hand. */
export function crisisTopic(text: string) {
  const forms = [clean(text), clean(normalize(text))]; // as written, and with leetspeak and lookalikes undone
  return CRISIS.some((r) => forms.some((f) => r.test(f)));
}
