import { json } from './_shared.js';
export const onRequestGet = ({ env }) => json({ ok: true, builtinAI: !!env.AI, host: 'cloudflare' });
