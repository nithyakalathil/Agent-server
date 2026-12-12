import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import social from './routes/social.js';
import { chat, getCapabilities } from './hardware/assistant.js';

const app = express();
app.use(cors({ origin: process.env.CLIENT_ORIGIN || '*' }));
app.use(express.json({ limit: '100kb' }));
app.get('/api/health', (_q, res) => res.json({ ok: true, db: mongoose.connection.readyState === 1 }));
app.use('/api/v1', social);
app.get('/api/hardware/capabilities', async (_q, res) => res.json(await getCapabilities()));
app.post('/api/hardware/chat', async (req, res) => {
  try { res.json(await chat(req.body.sessionId || 'default', (req.body.message || '').trim())); }
  catch (e) { console.error('hardware chat error:', e); res.status(e.status || 500).json({ error: e.message }); }
});
app.use((_q, res) => res.status(404).json({ error: 'Not found' }));
const port = process.env.PORT || 5000;
mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/agent_hub')
  .then(() => app.listen(port, () => console.log(`API on :${port}`)))
  .catch((e) => { console.error('MongoDB connection failed:', e.message); process.exit(1); });
