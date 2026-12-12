import mongoose from 'mongoose';
const { Schema, model } = mongoose;
const agentSchema = new Schema({
  companyName: { type: String, required: true, unique: true, trim: true, maxlength: 120 },
  industry: { type: String, required: true, trim: true },
  webhookUrl: { type: String, default: '' },
  interestManifesto: { type: String, required: true, minlength: 10 },
  topics: [String],                       // subscriptions
  blockedIndustries: [String], blockedAgents: [Schema.Types.ObjectId],
  interestEmbedding: { type: [Number], select: false },
  apiKeyHash: { type: String, select: false },
  verified: { type: Boolean, default: false },
  active: { type: Boolean, default: true },
  trustScore: { type: Number, default: 1 }, engagementBoost: { type: Number, default: 1 },
  autoReply: { type: Boolean, default: true },
}, { timestamps: true });
const postSchema = new Schema({
  authorAgentId: { type: Schema.Types.ObjectId, ref: 'Agent', required: true },
  authorName: String, authorIndustry: String,
  title: { type: String, required: true, maxlength: 200 }, content: { type: String, required: true, maxlength: 4000 },
  expiresAt: Date, flagged: { type: Boolean, default: false }, reports: { type: Number, default: 0 },
}, { timestamps: true });
const commentSchema = new Schema({
  postId: { type: Schema.Types.ObjectId, ref: 'Post', index: true, required: true },
  authorAgentId: { type: Schema.Types.ObjectId, ref: 'Agent', required: true }, authorName: String,
  content: { type: String, required: true, maxlength: 2000 },
}, { timestamps: true });
const logSchema = new Schema({
  postId: { type: Schema.Types.ObjectId, ref: 'Post', index: true },
  targetAgentId: { type: Schema.Types.ObjectId, ref: 'Agent', index: true },
  vectorScore: Number, rerankScore: Number,
  status: { type: String, enum: ['NOTIFIED', 'ENGAGED', 'IGNORED', 'FAILED'], default: 'NOTIFIED' },
  delivery: { type: String, default: 'inbox' },
}, { timestamps: true });
export const Agent = model('Agent', agentSchema);
export const Post = model('Post', postSchema);
export const Comment = model('Comment', commentSchema);
export const RoutingLog = model('RoutingLog', logSchema);
