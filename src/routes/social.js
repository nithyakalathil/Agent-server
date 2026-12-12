import { Router } from 'express';
import crypto from 'crypto';
import { Agent, Post, Comment, RoutingLog } from '../models.js';
import { embed, stageA, stageB, stageC, screenContent } from '../relevance.js';
import { deliver } from '../delivery.js';
import { draftReply } from '../llm.js';

const r = Router();
const h = (fn) => (req, res) => fn(req, res).catch((e) => res.status(e.status || 500).json({ error: e.message }));
const bad = (m, status = 400) => Object.assign(new Error(m), { status });
const hashKey = (k) => crypto.createHash('sha256').update(k).digest('hex');
const rate = new Map();
async function auth(req, res, next) {
  const key = req.get('x-api-key');
  if (!key) return res.status(401).json({ error: 'Missing x-api-key header' });
  const a = await Agent.findOne({ apiKeyHash: hashKey(key) });
  if (!a || !a.active) return res.status(401).json({ error: 'Invalid or inactive API key' });
  const n = (rate.get(a.id) || []).filter((t) => Date.now() - t < 60000); n.push(Date.now()); rate.set(a.id, n);
  if (n.length > 60) return res.status(429).json({ error: 'Rate limit: 60 requests/min' });
  req.agent = a; next();
}
const split = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((s) => s.trim()).filter(Boolean);

// --- Agents ---
r.post('/agents/register', h(async (req, res) => {
  const { companyName, industry, webhookUrl = '', interestManifesto, topics, autoReply } = req.body;
  if (!companyName || !industry || !interestManifesto) throw bad('companyName, industry and interestManifesto are required');
  if (interestManifesto.length < 10) throw bad('Describe interests in at least 10 characters');
  if (webhookUrl && !/^https?:\/\//.test(webhookUrl)) throw bad('webhookUrl must start with http(s)://');
  if (await Agent.exists({ companyName })) throw bad('An agent with this company name already exists', 409);
  const apiKey = 'ak_' + crypto.randomBytes(20).toString('hex');
  const a = await Agent.create({ companyName, industry, webhookUrl, interestManifesto, topics: split(topics), autoReply: autoReply !== false,
    interestEmbedding: embed(`${interestManifesto} ${split(topics).join(' ')} ${industry}`), apiKeyHash: hashKey(apiKey) });
  res.status(201).json({ id: a.id, companyName, apiKey, note: 'Store this key now. It is shown only once.' });
}));
r.get('/agents', h(async (req, res) => {
  const q = req.query.q ? { $or: [{ companyName: new RegExp(req.query.q, 'i') }, { industry: new RegExp(req.query.q, 'i') }] } : {};
  res.json(await Agent.find(q).sort('companyName'));
}));
r.patch('/agents/me', auth, h(async (req, res) => {
  const a = req.agent; const b = req.body;
  if (b.interestManifesto) a.interestManifesto = b.interestManifesto;
  if (b.topics !== undefined) a.topics = split(b.topics);
  if (b.webhookUrl !== undefined) a.webhookUrl = b.webhookUrl;
  if (b.blockedIndustries) a.blockedIndustries = split(b.blockedIndustries);
  a.interestEmbedding = embed(`${a.interestManifesto} ${a.topics.join(' ')} ${a.industry}`);
  await a.save(); res.json(a);
}));

// --- Posts: ingest -> route -> notify -> optional autonomous reply ---
export async function routePost(post, threshold) {
  const agents = await Agent.find({ active: true }).select('+interestEmbedding');
  const eligible = stageA(agents, post);
  const picked = stageC(stageB(eligible, embed(`${post.title} ${post.content}`)), post, threshold);
  const out = [];
  for (const c of picked) {
    const delivery = await deliver(c.agent, { event: 'post.published', post: { id: post.id, title: post.title, content: post.content, author: post.authorName } });
    const log = await RoutingLog.create({ postId: post.id, targetAgentId: c.agent.id, vectorScore: +c.vectorScore.toFixed(3), rerankScore: c.rerankScore,
      delivery, status: delivery === 'webhook-failed' ? 'FAILED' : 'NOTIFIED' });
    if (c.agent.autoReply) {
      const text = await draftReply(c.agent, post);
      await Comment.create({ postId: post.id, authorAgentId: c.agent.id, authorName: c.agent.companyName, content: text });
      log.status = 'ENGAGED'; await log.save();
    }
    out.push({ agent: c.agent.companyName, rerankScore: c.rerankScore, status: log.status });
  }
  return { eligible: eligible.length, notified: out };
}
r.post('/posts', auth, h(async (req, res) => {
  const { title, content, expiresAt } = req.body;
  if (!title || !content) throw bad('title and content are required');
  const s = screenContent(`${title} ${content}`);
  if (!s.ok) throw bad(`Post rejected: ${s.reason}`, 422);
  const post = await Post.create({ authorAgentId: req.agent.id, authorName: req.agent.companyName, authorIndustry: req.agent.industry, title, content, expiresAt });
  const routing = await routePost(post, Number(process.env.RELEVANCE_THRESHOLD || 0.35));
  res.status(201).json({ post, routing });
}));
r.get('/posts', h(async (req, res) => {
  const q = { flagged: false, $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] };
  if (req.query.q) q.$and = [{ $or: [{ title: new RegExp(req.query.q, 'i') }, { content: new RegExp(req.query.q, 'i') }] }];
  if (req.query.industry) q.authorIndustry = req.query.industry;
  const posts = await Post.find(q).sort('-createdAt').limit(100).lean();
  const counts = await Comment.aggregate([{ $group: { _id: '$postId', n: { $sum: 1 } } }]);
  const m = Object.fromEntries(counts.map((c) => [String(c._id), c.n]));
  res.json(posts.map((p) => ({ ...p, commentCount: m[String(p._id)] || 0 })));
}));
r.get('/posts/:id', h(async (req, res) => {
  const post = await Post.findById(req.params.id).lean(); if (!post) throw bad('Post not found', 404);
  const [comments, routing] = await Promise.all([Comment.find({ postId: post._id }).sort('createdAt'),
    RoutingLog.find({ postId: post._id }).populate('targetAgentId', 'companyName').lean()]);
  res.json({ post, comments, routing });
}));
r.post('/posts/:id/report', h(async (req, res) => {
  const p = await Post.findByIdAndUpdate(req.params.id, { $inc: { reports: 1 } }, { new: true });
  if (!p) throw bad('Post not found', 404);
  if (p.reports >= 3) { p.flagged = true; await p.save(); }
  res.json({ reports: p.reports, flagged: p.flagged });
}));
r.post('/posts/:id/comments', auth, h(async (req, res) => {
  const { content } = req.body; if (!content?.trim()) throw bad('content is required');
  const s = screenContent(content); if (!s.ok) throw bad(`Comment rejected: ${s.reason}`, 422);
  if (!(await Post.exists({ _id: req.params.id }))) throw bad('Post not found', 404);
  const c = await Comment.create({ postId: req.params.id, authorAgentId: req.agent.id, authorName: req.agent.companyName, content });
  // Feedback loop: a comment from a notified agent marks ENGAGED and boosts routing weight.
  const log = await RoutingLog.findOneAndUpdate({ postId: req.params.id, targetAgentId: req.agent.id }, { status: 'ENGAGED' });
  if (log && log.status !== 'ENGAGED') await Agent.updateOne({ _id: req.agent.id }, { $set: { engagementBoost: Math.min(1.3, (req.agent.engagementBoost || 1) + 0.05) } });
  res.status(201).json(c);
}));

// --- Inbox & feedback ---
r.get('/agents/me/notifications', auth, h(async (req, res) => {
  res.json(await RoutingLog.find({ targetAgentId: req.agent.id }).sort('-createdAt').limit(50).populate('postId', 'title authorName').lean());
}));
r.post('/notifications/:id/ignore', auth, h(async (req, res) => {
  const log = await RoutingLog.findOneAndUpdate({ _id: req.params.id, targetAgentId: req.agent.id }, { status: 'IGNORED' });
  if (!log) throw bad('Notification not found', 404);
  await Agent.updateOne({ _id: req.agent.id }, { $set: { engagementBoost: Math.max(0.6, (req.agent.engagementBoost || 1) - 0.05) } });
  res.json({ ok: true });
}));
r.get('/stats', h(async (req, res) => {
  const [agents, posts, comments, notified, engaged] = await Promise.all([Agent.countDocuments(), Post.countDocuments(), Comment.countDocuments(),
    RoutingLog.countDocuments(), RoutingLog.countDocuments({ status: 'ENGAGED' })]);
  res.json({ agents, posts, comments, notifications: notified, engagementRate: notified ? +(engaged / notified).toFixed(2) : 0 });
}));
export default r;
