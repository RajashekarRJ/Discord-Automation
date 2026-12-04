export type OpportunityKind = "paid-project" | "revenue-project";
export type OpportunityIntent = "hiring" | "offering" | "venture";
export const OPPORTUNITY_VERSION = 4;
type Embed = { title?: string | null; description?: string | null; fields?: { name?: string | null; value?: string | null }[] | null };
export function opportunityText(body: string, embeds: Embed[] = []) {
  return [body, ...embeds.flatMap(embed => [embed.title, embed.description, ...(embed.fields ?? []).map(field => `${field.name ?? ""}: ${field.value ?? ""}`)])]
    .filter(Boolean).join("\n").normalize("NFKC").replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/’/g, "'").replace(/\\([.!\-])/g, "$1");
}
export const opportunityCandidate = /\b(?:hir\w*|recruit\w*|looking|seeking|need|wanted|jobs?|work|build|develop|create|services?|projects?|commission|bounty|partners?|co[- ]?founder|revenues?|profits?|income|moneti[sz]\w*|freelanc\w*)\b|有偿|招聘|案件|報酬|оплат|работ/i;
const amount = /[$€£¥₹]\s*\d[\d,.]*(?:\s*[kKmM](?![a-zA-Z]))?(?:\s*[-–]\s*[$€£¥₹]?\s*\d[\d,.]*(?:\s*[kKmM](?![a-zA-Z]))?)?(?:\s*\/\s*(?:hr?|hours?|day|week|month|project))?|\b\d[\d,.]*(?:\s*[kKmM](?![a-zA-Z]))?\s*(?:USD|EUR|GBP|INR|USDT|ETH|BTC)\b/gi;
const work = /\b(?:developer|engineer|programmer|coder|designer|artist|editor|writer|translator|moderator|assistant|marketer|manager|researcher|animator|freelancer|illustrator|consultant|copywriter|scriptwriter)s?\b|\b(?:software|full[- ]?stack|front[- ]?end|back[- ]?end|websites?|apps?|bots?|scripts?|videos?|design|translation|writing|data entry|testing|dashboard|plugins?|platforms?|positions?|roles?|jobs?|work|logo|3d model|voice[- ]?over|ugc|deliverables?|bount(?:y|ies)|tasks?|gigs?)\b|開発|翻訳|デザイン|开发|设计|перевод|дизайн/i;
const request = /\b(?:hir(?:e|ing)|recruit(?:ing)?|looking\s+for|seeking|searching\s+for|need(?:ed|ing)?|wanted|job\s+opening|vacanc(?:y|ies)|help\s+wanted|commission(?:ing)?)\b|募集|招聘|ищем|busco|buscamos|recherche/i;
const offers = /\b(?:for\s+hire|available\s+for\s+(?:hire|work|projects|commissions)|offering\s+(?:my\s+)?services|looking\s+for\s+clients|open\s+for\s+commissions|my\s+(?:rates?|services)|services\s+(?:offered|available)|i\s+(?:build|design|create|edit|translate))\b/i;
const payment = /\b(?:paid|paying|payment|we\s+pay|will\s+pay|budget|salary|salaried|hourly|compensation|remuneration|wages?|rates?|fixed[- ]price)\b|有偿|预算|報酬|予算|時給|оплат|presupuesto|salario|pagad[oa]|rémunér/i;
const unpaid = /\b(?:unpaid|volunteer(?:s|ing)?|no\s+(?:pay|payment|budget)|not\s+paid|free\s+(?:work|project)|equity[- ]only|(?:rev|revenue)[- ]share[- ]only|exposure\s+only)\b/i;
const sharing = /\b(?:rev(?:enue)?|profit)[- ]shar(?:e|ing)\b|\bshare\s+(?:the\s+)?(?:revenues?|profits?)\b|\b\d+\s*%\s*(?:of\s+)?(?:revenues?|profits?)\b|分成|利益分配/i;
const profitModel = /\b(?:moneti[sz](?:e|ed|ing|ation)|subscription[- ]based|paying\s+(?:users|customers)|paid\s+(?:subscriptions?|product)|(?:generate|generating|earn|earning|make|making)\s+(?:recurring\s+)?(?:revenue|income|money)|(?:revenue|profit)[- ]generating|mrr|arr)\b/i;
// This is a superset of the classifier's commercial evidence, including text normalized before matching.
// It avoids loading every casual reply just because its channel has a hiring-related name.
export const opportunityCommercialHint = new RegExp([payment.source, amount.source, sharing.source, profitModel.source, "\\bequity\\b", "[\u200B-\u200D\uFEFF\uFF01-\uFF5E]"].join("|"), "i");
const initiative = /\b(?:projects?|ventures?|startups?|business|products?|platform|saas|apps?|websites?|agency|marketplace|partnership)\b/i;
const collaboration = /\b(?:partners?|co[- ]?founders?|collaborat\w*|join\s+(?:us|our|my)|let'?s\s+(?:build|launch|start)|building|launching|starting|developing|working\s+on|our\s+(?:project|product|business)|my\s+(?:project|product|business))\b/i;
const closed = /\b(?:not\s+hiring|no\s+longer\s+(?:hiring|looking|seeking)|(?:position|role|vacancy)\s+(?:is\s+)?filled|hiring\s+(?:is\s+)?closed|project\s+cancelled)\b|\[(?:closed|filled|cancelled)\]/i;
const unrelated = /\b(?:sale receipt|successful purchase|you (?:have |are )?now working|salary starts at\s*⏣|daily reward|casino|giveaway|airdrop|seed phrase|private key|verified accounts?\s+(?:for sale|available)|bank accounts?\s+(?:for sale|available))\b/i;
const skills: [string, RegExp][] = [
  ["React", /\breact(?:js|\.js)?\b/i], ["Next.js", /\bnext(?:js|\.js)\b/i], ["Vue", /\bvue(?:js|\.js)?\b/i], ["TypeScript", /\btypescript\b/i],
  ["JavaScript", /\bjavascript\b/i], ["Node.js", /\bnode(?:js|\.js)?\b/i], ["Python", /\bpython\b/i], ["Django", /\bdjango\b/i], ["Java", /\bjava\b/i],
  ["C#", /\bc#(?:\W|$)/i], ["C++", /\bc\+\+(?:\W|$)/i], [".NET", /\.net\b/i], ["PHP", /\bphp\b/i], ["Laravel", /\blaravel\b/i],
  ["Golang", /\bgolang\b/i], ["Rust", /\brust\b/i], ["Flutter", /\bflutter\b/i], ["Swift", /\bswift\b/i], ["Kotlin", /\bkotlin\b/i],
  ["Unity", /\bunity\b/i], ["Unreal", /\bunreal\b/i], ["Roblox", /\broblox\b/i], ["Discord", /\bdiscord\b/i], ["AI / ML", /\b(?:ai|machine learning|llm)\b/i],
  ["Design", /\b(?:design|designer|figma|photoshop|illustrator)\b/i], ["Video", /\b(?:video|editing|editor|motion design)\b/i], ["Translation", /\btranslat\w*\b/i], ["Writing", /\b(?:copywriter|scriptwriter|writing|writer)\b/i],
];

export function classifyOpportunity(body: string, postTitle = "", embeds: Embed[] = []) {
  const original = opportunityText(body, embeds), text = `${postTitle}\n${original}`;
  const substantive = original.replace(/https?:\/\/\S+|<[@#][!&]?\d+>|[*_`#>]/g, "").trim();
  if (substantive.length < 10 || closed.test(text) || unrelated.test(original) || /\b(?:seed phrase|private key|session token)\b/i.test(original)) return null;
  if (/\b(?:guaranteed|risk[- ]free)\b.{0,60}\b(?:profits?|returns?|income)\b|\b(?:double|triple) your (?:money|crypto)\b/i.test(original)) return null;
  const isOffer = offers.test(original) || offers.test(postTitle) || /\b(?:open to work|looking for (?:paid )?(?:work|projects|clients))\b/i.test(text), isRequest = request.test(original) || request.test(postTitle);
  const amounts = [...new Set((original.match(amount) ?? []).map(value => value.trim().replace(/[.,]+$/, "")))].filter(value => (value.match(/\d[\d,.]*/g) ?? []).some(number => Number(number.replaceAll(",", "")) > 0)).slice(0, 2);
  const zeroBudget = /(?:budget|paid|pay(?:ment)?|rate|salary)\s*[:=]?\s*[$€£¥₹]?0(?:[.,]0+)?\s*(?:[$€£¥₹]|USD|EUR|GBP|INR)?(?:\s|$|[.!])/i.test(original)
    || /\b(?:for free|free of charge|without payment)\b/i.test(original);
  const paidEvidence = !zeroBudget && (payment.test(original) || amounts.length > 0), shared = sharing.test(original);
  const business = initiative.test(text) && (collaboration.test(text) || request.test(text) && /\bteam\b/i.test(text)) && (shared || profitModel.test(original) || /\bequity\b/i.test(original) && /\b(?:startup|business|venture)\b/i.test(text));
  const learning = /\b(?:tutorial|course|lesson|bootcamp|how\s+(?:to|do|can)|interview\s+tips)\b/i.test(original);
  const actualBuild = /\b(?:build|develop|create|edit|translate|design|implement|make|code)\b[\s\S]{0,100}\b(?:website|app|bot|software|platform|video|logo|dashboard|script|plugin)\b/i.test(original);
  const employment = /\b(?:apply|application|job\s+title|position|full[- ]time|part[- ]time|contractor)\b/i.test(original) && work.test(original);
  const paidWork = work.test(text) && (isRequest || isOffer || employment || actualBuild || /\bbount(?:y|ies)\b/i.test(original)) && paidEvidence && !unpaid.test(original) && (!learning || actualBuild || employment);
  if (!paidWork && !business) return null;
  const kind: OpportunityKind = paidWork ? "paid-project" : "revenue-project";
  const intent: OpportunityIntent = paidWork ? isOffer ? "offering" : "hiring" : "venture";
  const evidence = original.split(/\n|(?<=[.!?])\s+/).map(line => line.replace(/[*_`#>]/g, "").trim())
    .filter(line => line.length >= 8 && (kind === "paid-project" ? payment.test(line) || !!line.match(amount) : sharing.test(line) || profitModel.test(line) || /\bequity\b/i.test(line))).slice(0, 3).map(line => line.slice(0, 240));
  const compensation = kind === "revenue-project" ? shared ? "Revenue / profit share" : /\bequity\b/i.test(original) ? "Equity partnership" : "Revenue model stated"
    : amounts.length ? amounts.join(" · ") : "Payment stated · amount unspecified";
  const firstLine = [body, ...embeds.map(embed => embed.title ?? "")].join("\n").split(/\r?\n/).map(line => line.trim()).find(line => line && !/^https?:\/\/\S+$/.test(line)) ?? "Paid work opportunity";
  const title = (postTitle || firstLine).replace(/^[#>*\s]+/, "").replace(/[*_`]/g, "").slice(0, 180);
  return { kind, intent, title, compensation, evidence, reasons: [intent === "hiring" ? "Work requested" : intent === "offering" ? "Paid services offered" : "Commercial initiative", kind === "paid-project" ? amounts.length ? "Amount in original post" : "Payment in original post" : shared ? "Profit sharing in original post" : "Revenue model in original post"], skills: skills.filter(([, pattern]) => pattern.test(text)).map(([name]) => name).slice(0, 8) };
}
