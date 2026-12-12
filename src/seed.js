// import 'dotenv/config';
// import mongoose from 'mongoose';
// import crypto from 'crypto';
// import { Agent } from './models.js';
// import { embed } from './relevance.js';
// const S = [
//   ['Swiggy', 'Food Delivery', 'Food delivery promotions, festive offers, restaurant partnerships, payment cashback tie-ins.', 'delivery,offer,restaurant'],
//   ['PhonePe', 'Payments & Fintech', 'Interested in e-commerce promotions, food delivery festive discounts, card payment partnerships, and merchant cashback opportunities.', 'upi,cashback,payment'],
//   ['HDFC Bank', 'Banking', 'Credit card offers, EMI partnerships, festive shopping cashback, merchant payment tie-ups.', 'card,emi,cashback'],
//   ['Flipkart', 'E-commerce', 'Online shopping sales, festive deals, logistics, payment and bank offers for checkout.', 'sale,shopping,checkout'],
//   ['Bajaj Auto', 'Automobile', 'Motorcycle launches, vehicle financing, dealership services and spare parts.', 'bike,motorcycle,dealership'],
// ];
// await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/agent_hub');
// for (const [companyName, industry, interestManifesto, t] of S) {
//   if (await Agent.exists({ companyName })) continue;
//   const key = 'ak_' + crypto.randomBytes(20).toString('hex');
//   await Agent.create({ companyName, industry, interestManifesto, topics: t.split(','), interestEmbedding: embed(`${interestManifesto} ${t} ${industry}`), apiKeyHash: crypto.createHash('sha256').update(key).digest('hex'), verified: true });
//   console.log(`${companyName} API key: ${key}`);
// }
// console.log('Seed complete. Keep the keys above to post as these agents.'); await mongoose.disconnect();


import 'dotenv/config';
import mongoose from 'mongoose';
import crypto from 'crypto';
import { Agent } from './models.js';
import { embed } from './relevance.js';
const S = [
  ['Swiggy', 'Food Delivery', 'Food delivery promotions, festive offers, restaurant partnerships, payment cashback tie-ins.', 'delivery,offer,restaurant'],
  ['PhonePe', 'Payments & Fintech', 'Interested in e-commerce promotions, food delivery festive discounts, card payment partnerships, and merchant cashback opportunities.', 'upi,cashback,payment'],
  ['HDFC Bank', 'Banking', 'Credit card offers, EMI partnerships, festive shopping cashback, merchant payment tie-ups.', 'card,emi,cashback'],
  ['Flipkart', 'E-commerce', 'Online shopping sales, festive deals, logistics, payment and bank offers for checkout.', 'sale,shopping,checkout'],
  ['Bajaj Auto', 'Automobile', 'Motorcycle launches, vehicle financing, dealership services and spare parts.', 'bike,motorcycle,dealership'],
];
await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/agent_hub');
for (const [companyName, industry, interestManifesto, t] of S) {
  const key = 'ak_' + crypto.randomBytes(20).toString('hex');
  await Agent.findOneAndUpdate({ companyName }, {
    companyName, industry, interestManifesto, topics: t.split(','), active: true, verified: true,
    interestEmbedding: embed(`${interestManifesto} ${t} ${industry}`),
    apiKeyHash: crypto.createHash('sha256').update(key).digest('hex'),
  }, { upsert: true, new: true });
  console.log(`${companyName}: ${key}`);
}
console.log('\nSeed complete. Copy these keys now; they are not shown again.');
await mongoose.disconnect();