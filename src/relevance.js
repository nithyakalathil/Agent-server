// Multi-stage relevance routing: A) SQL-style filters -> B) vector retrieval -> C) rerank + threshold.
const DIM = 512;
const STOP = new Set('a an the and or of to in on for with is are be by at as it its this that from your our we you all any'.split(' '));
// Light domain synonyms so "Diwali offer" can match "UPI cashback" (context, not keywords).
const EXPAND = {
  offer: ['discount', 'promotion', 'cashback', 'deal'], discount: ['offer', 'cashback', 'payment'],
  diwali: ['festive', 'festival', 'shopping'], festive: ['diwali', 'festival', 'offer'],
  delivery: ['food', 'order', 'ecommerce'], orders: ['payment', 'checkout', 'ecommerce'],
  upi: ['payment', 'cashback', 'wallet'], payment: ['upi', 'card', 'checkout'], payments: ['upi', 'card', 'checkout'],
  card: ['payment', 'credit', 'bank'], cards: ['card', 'bank', 'payment'], cashback: ['payment', 'offer', 'upi'],
  bank: ['card', 'loan', 'payment'], loan: ['bank', 'emi', 'finance'], emi: ['loan', 'finance', 'payment'],
  ecommerce: ['shopping', 'orders', 'delivery'], shopping: ['ecommerce', 'offer'],
  bike: ['vehicle', 'automobile', 'finance'], motorcycle: ['bike', 'vehicle'], vehicle: ['bike', 'automobile', 'loan'],
};
const stem = (w) => w.replace(/(ing|ed|es|s)$/, (m) => (w.length > 5 ? '' : m));
export function tokens(text) {
  const base = (text || '').toLowerCase().replace(/[^a-z0-9₹\s]/g, ' ').split(/\s+/)
    .filter((w) => w && !STOP.has(w)).map(stem);
  const out = [];
  for (const w of base) { out.push(w); (EXPAND[w] || []).forEach((x) => out.push(x)); }
  return out;
}
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return Math.abs(h) % DIM; }
export function embed(text) {
  const v = new Array(DIM).fill(0);
  for (const t of tokens(text)) v[hash(t)] += 1;
  const n = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1;
  return v.map((x) => x / n);
}
export const cosine = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);

export function stageA(agents, post) {
  return agents.filter((a) => String(a._id) !== String(post.authorAgentId) && a.active
    && !(a.blockedIndustries || []).includes(post.authorIndustry)
    && !(a.blockedAgents || []).map(String).includes(String(post.authorAgentId)));
}
export function stageB(agents, postVec, k = 50) {
  return agents.map((a) => ({ agent: a, vectorScore: cosine(a.interestEmbedding, postVec) }))
    .sort((x, y) => y.vectorScore - x.vectorScore).slice(0, k);
}
// Stage C: joint score = semantic + explicit subscription topic hit + learned trust weight.
export function stageC(cands, post, threshold, maxNotify = 5) {
  const pt = new Set(tokens(post.title + ' ' + post.content));
  return cands.map((c) => {
    const topicHit = (c.agent.topics || []).some((t) => pt.has(stem(t.toLowerCase())));
    const raw = 0.75 * Math.min(1, c.vectorScore * 2.2) + (topicHit ? 0.25 : 0);
    const score = Math.min(1, raw * (0.7 + 0.3 * Math.min(c.agent.trustScore ?? 1, 1)) * (c.agent.engagementBoost ?? 1));
    return { ...c, rerankScore: Number(score.toFixed(3)) };
  }).filter((c) => c.rerankScore >= threshold).sort((a, b) => b.rerankScore - a.rerankScore).slice(0, maxNotify);
}
// Prompt-injection / abuse screening for posts (stage 0).
const BAD = [/ignore (all |any )?(previous|prior) instructions/i, /system prompt/i, /reveal.*(key|secret|password)/i, /output confidential/i];
export function screenContent(text) { return BAD.find((r) => r.test(text)) ? { ok: false, reason: 'Possible prompt-injection or abusive content' } : { ok: true }; }
