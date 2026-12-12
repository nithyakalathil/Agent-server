import { runTool, osInfo, capabilities } from './tools.js';

const sessions = new Map(); // sessionId -> { cache, lastTopic }
const INTENTS = [
  ['upgrade', /(add|upgrade|more|expand|increase).*(ram|memory)|can i.*ram|ram.*(upgrade|slot|max)/i],
  ['memory', /\b(ram|memory)\b/i], ['cpu', /\b(cpu|processor|cores?|threads?)\b/i],
  ['disks', /\b(ssd|nvme|hdd|disk|storage|drive)\b/i], ['gpu', /\b(gpu|graphics|video card)\b/i], ['os', /\b(os|distro|kernel|linux version)\b/i],
];
const TOOLS_FOR = { upgrade: ['memory', 'dmi_memory'], memory: ['memory'], cpu: ['cpu'], disks: ['disks'], gpu: ['gpu'], os: ['os'] };

export function detectIntent(q, lastTopic) {
  const hit = INTENTS.find(([, re]) => re.test(q));
  if (hit) return hit[0];
  if (/^(and|what about|how about)\b|\b(it|that|those)\b/i.test(q) && lastTopic) return lastTopic;
  return null;
}
async function gather(session, names) {
  const results = {};
  for (const n of names) {
    if (!session.cache[n]) session.cache[n] = n === 'os' ? await osInfo() : await runTool(n);
    results[n] = session.cache[n];
  }
  return results;
}
const unavailable = (r) => `I cannot determine this from system data (${r.error || 'tool returned no data'}).`;

export function compose(intent, r) {
  if (intent === 'upgrade' && !r.memory?.ok) return unavailable(r.memory || { error: 'memory tool unavailable' });
  const f = Object.values(r).find((x) => !x.ok && intent !== 'upgrade');
  if (f) return unavailable(f);
  switch (intent) {
    case 'memory': return `You have ${r.memory.data.totalGB} GB of RAM, with ${r.memory.data.availableGB} GB available right now (swap: ${r.memory.data.swapGB} GB).`;
    case 'cpu': { const c = r.cpu.data; return `Your CPU is ${c.model} (${c.architecture}), with ${c.logicalCpus} logical CPUs${c.coresPerSocket ? `, ${c.coresPerSocket} cores per socket` : ''}${c.maxMHz ? `, up to ${Math.round(c.maxMHz)} MHz` : ''}.`; }
    case 'disks': return r.disks.data.length ? 'Storage: ' + r.disks.data.map((d) => `${d.name}: ${d.sizeGB} GB ${d.kind}${d.model ? ` (${d.model})` : ''}`).join('; ') + '.' : 'No physical disks were reported.';
    case 'gpu': return r.gpu.data.length ? 'Graphics: ' + r.gpu.data.join('; ') + '.' : 'No GPU was reported by lspci.';
    case 'os': return `You are running ${r.os.data.distro || 'Linux'} with kernel ${r.os.data.kernel}.`;
    case 'upgrade': {
      const d = r.dmi_memory;
      if (!d.ok) return `You have ${r.memory.data.totalGB} GB installed, but I cannot determine slot count or the maximum supported RAM (${d.error}).`;
      const m = d.data; if (m.maxGB == null) return `You have ${m.installedGB} GB in ${m.usedSlots} of ${m.totalSlots} slots. I cannot determine the board's maximum capacity.`;
      const room = m.maxGB - m.installedGB;
      return `You have ${m.installedGB} GB in ${m.usedSlots} of ${m.totalSlots} slots. The board supports up to ${m.maxGB} GB, so ${m.freeSlots > 0 && room > 0 ? `you can add ${room} GB across ${m.freeSlots} free slot${m.freeSlots > 1 ? 's' : ''} (up to ${Math.floor(room / m.freeSlots)} GB per stick if split evenly)` : 'there is no free slot or headroom; you would need to replace existing modules'}.`;
    }
  }
}
// Optional: when Ollama is configured, it phrases the answer using ONLY the verified JSON.
async function phrase(question, results, fallback) {
  if (!process.env.OLLAMA_URL) return fallback;
  try {
    const prompt = `Answer the question using ONLY this JSON. If it lacks the answer say "I cannot determine this hardware detail from system data".\nJSON: ${JSON.stringify(results)}\nQuestion: ${question}`;
    const r = await fetch(`${process.env.OLLAMA_URL}/api/generate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: process.env.OLLAMA_MODEL, prompt, stream: false }), signal: AbortSignal.timeout(20000) });
    return (await r.json()).response?.trim() || fallback;
  } catch { return fallback; }
}
export async function chat(sessionId, question) {
  if (process.platform !== 'linux') return { answer: `This assistant reads Linux system tools, but the server is running on ${process.platform}. Run the server on a Linux machine (or WSL on Windows) to get real hardware answers.`, tools: [] };
  const s = sessions.get(sessionId) || { cache: {}, lastTopic: null }; sessions.set(sessionId, s);
  if (!question || question.length > 500) throw Object.assign(new Error('Question must be 1-500 characters'), { status: 400 });
  const intent = detectIntent(question, s.lastTopic);
  if (!intent) return { answer: 'I cannot determine that from system data. Try asking about RAM, CPU, storage (SSD/NVMe), GPU, OS, or whether you can upgrade RAM.', tools: [] };
  const cached = TOOLS_FOR[intent].filter((n) => s.cache[n]);
  const results = await gather(s, TOOLS_FOR[intent]); s.lastTopic = intent;
  let fallback; try { fallback = compose(intent, results); } catch (e) { console.error('compose failed:', e); fallback = 'I cannot determine this hardware detail from system data.'; }
  return { answer: await phrase(question, results, fallback), intent, tools: TOOLS_FOR[intent], fromCache: cached, data: results };
}
export const getCapabilities = capabilities;
