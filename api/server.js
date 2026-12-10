// Kotzebue Track Finder: photo identification server.
// Receives a track photo from the app, asks Claude to identify it, returns a short JSON answer.
// No dependencies: needs Node 18+ (built-in fetch).
//
// Environment variables (set in the Render dashboard):
//   OPENROUTER_API_KEY OpenRouter key (free models, 50 photos a day, from openrouter.ai). Used first if set.
//   OPENROUTER_MODELS  optional, comma-separated free model list to try in order.
//   GEMINI_API_KEY     Google Gemini key (free plan, from aistudio.google.com). Used first if set.
//   ANTHROPIC_API_KEY  Anthropic key (paid). Used if no Gemini key is set.
//   GEMINI_MODEL       optional. Defaults to gemini-3.5-flash (about 2 seconds per photo).
//   GEMINI_BACKUP_MODEL optional. Tried if the main model fails. Defaults to gemini-3.1-flash-lite.
//   APP_CODE           required. Access code the app must send, so strangers can't use your key.
//   ALLOWED_ORIGIN     optional. Defaults to the app's address.
//   MODEL              optional. Defaults to claude-sonnet-5-5.

const http = require('http');

const PORT = process.env.PORT || 10000;
const KEY = process.env.ANTHROPIC_API_KEY || '';
const GKEY = process.env.GEMINI_API_KEY || '';
const OKEY = process.env.OPENROUTER_API_KEY || '';
const OMODELS = (process.env.OPENROUTER_MODELS || 'google/gemma-4-31b-it:free,nvidia/nemotron-3.5-super-vl:free,google/gemma-4-26b-a4b-it:free,openrouter/free').split(',').map(x => x.trim()).filter(Boolean);
const GMODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash';
const GBACKUP = process.env.GEMINI_BACKUP_MODEL || 'gemini-3.1-flash-lite';
const CODE = process.env.APP_CODE || '';
const ORIGIN = process.env.ALLOWED_ORIGIN || 'https://kotzebue-track-finder-5frq.onrender.com';
const MODEL = process.env.MODEL || 'claude-sonnet-5-5';
const MAX_BODY = 4 * 1024 * 1024; // 4 MB
const PER_HOUR = 30;              // photos per hour per phone

const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter(t => now - t < 3600e3);
  if (list.length >= PER_HOUR) { hits.set(ip, list); return true; }
  list.push(now); hits.set(ip, list); return false;
}

function send(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': ORIGIN,
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin'
  });
  res.end(JSON.stringify(obj));
}

const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, n);

async function identify(body) {
  const answers = clean(body.answers, 700) || 'none';
  const month = MONTHS[+body.month] || MONTHS[new Date().getMonth()];
  const prompt =
`You are an expert wildlife tracker and naturalist in Kotzebue, Alaska (Northwest Arctic coastal tundra, Kotzebue Sound, Baldwin Peninsula, Noatak and Kobuk rivers).
Identify the animal or bird that made the track or sign in this photo. Month: ${month}.
What the person tapped in the app (may be blank or rough): ${answers}.
Size codes: xs under 1 in, s 1-2.5 in, m 2.5-4.5 in, l 4.5-7 in, xl over 7 in.
It can be any mammal or bird, but strongly prefer species that really occur around Kotzebue in this month. Include people's dogs and snowmachine or human tracks if that is what it is.
Be honest: if the photo does not clearly show a track, say so and use "Rough guess". Write for an adult reading on a phone on the trail: short, plain sentences.
Size: look for something of known size next to the print (a glove, an adult hand, a bank card 3.4 in wide, a coin, a boot, a ruler). If one is there, estimate the length of the clearest print in inches and cm and say what you measured it against, and use that size to choose the animal. If nothing shows the scale, leave "size" empty and do not guess a size.
If the answers include recent weather, use it with how the track edges look to judge the track's age.
For "inupiaq", give the Iñupiaq name only if you are confident of it; otherwise leave it empty.
Reply with JSON only, no other text:
{"name":"common name","sure":"Pretty sure|Good guess|Rough guess","why":"what in the photo points to it, one sentence","also":"second most likely, or empty","inupiaq":"","size":"e.g. about 2.5 in (6 cm), measured against your glove; or empty","about":"two sentences on what the animal is like","doing":"what it was probably doing, from the track, one sentence","age":"how old the track looks and why, one sentence","local":"where and when it is found around Kotzebue, one sentence","safety":"one sentence if there is any safety concern (bear, moose, wolf, thin ice, a fresh kill), else empty","fact":"one interesting fact","next":"one tip to get a surer answer, or empty"}`;

  let text;
  if (OKEY) text = await askOpenRouter(body.image, prompt);
  else if (!GKEY) text = await askClaude(body.image, prompt);
  else {
    try { text = await askGemini(body.image, prompt, GMODEL); }
    catch (e) { console.warn('main model failed, trying backup', GBACKUP); text = await askGemini(body.image, prompt, GBACKUP); }
  }
  const j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  const out = {};
  for (const k of ['name','sure','why','also','inupiaq','size','about','doing','age','local','safety','fact','next']) out[k] = clean(j[k], 400);
  return out;
}

// Keep thinking short so answers come back in seconds, not minutes.
function thinking(model) {
  if (/^gemini-2\.5/.test(model)) return { thinkingBudget: 0 };
  if (/^gemini-[3-9]/.test(model)) return { thinkingLevel: 'low' };
  return null;
}
async function askGemini(image, prompt, model = GMODEL) {
  const call = think => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST', signal: AbortSignal.timeout(25000),
    headers: { 'x-goog-api-key': GKEY, 'content-type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ inline_data: { mime_type: 'image/jpeg', data: image } }, { text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 4096, temperature: 0.2, ...(think ? { thinkingConfig: think } : {}) }
    })
  });
  let r = await call(thinking(model));
  if (r.status === 400 && thinking(model)) { console.warn('Gemini rejected thinking setting, retrying without it'); r = await call(null); }
  if (!r.ok) { console.error('Gemini error', r.status, (await r.text()).slice(0, 300)); throw new Error('upstream'); }
  const data = await r.json();
  return ((data.candidates || [])[0]?.content?.parts || []).map(p => p.text || '').join('');
}

// OpenRouter free models (no card needed; 50 requests a day). Tries each free model until one gives a usable answer.
async function askOpenRouter(image, prompt) {
  let last = 'no models';
  for (const model of OMODELS) {
    try {
      const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST', signal: AbortSignal.timeout(30000),
        headers: { 'Authorization': `Bearer ${OKEY}`, 'Content-Type': 'application/json', 'HTTP-Referer': ORIGIN, 'X-Title': 'Kotzebue Track Finder' },
        body: JSON.stringify({
          model, temperature: 0.2, max_tokens: 4000, reasoning: { effort: 'low', exclude: true },
          messages: [{ role: 'user', content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${image}` } }
          ] }]
        })
      });
      const raw = await r.text();
      if (!r.ok) { last = `${r.status} ${raw.replace(/\s+/g, ' ').slice(0, 200)}`; console.error('OpenRouter error with', model, last); if (r.status === 401) break; continue; }
      const data = JSON.parse(raw);
      const text = data.choices?.[0]?.message?.content || '';
      if (text.includes('{') && text.includes('"name"')) { console.log('openrouter: answered by', data.model || model); return text; }
      last = `unusable answer (${data.choices?.[0]?.finish_reason || '?'}): ${text.replace(/\s+/g, ' ').slice(0, 120)}`;
      console.error('OpenRouter', model, last);
    } catch (e) { last = e.name + ' ' + e.message; console.error('OpenRouter failed with', model, last); }
  }
  throw new Error('upstream ' + last);
}

async function askClaude(image, prompt) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', signal: AbortSignal.timeout(45000),
    headers: { 'x-api-key': KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 900,
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } },
        { type: 'text', text: prompt }
      ] }]
    })
  });
  if (!r.ok) { console.error('Anthropic error', r.status, (await r.text()).slice(0, 300)); throw new Error('upstream'); }
  const data = await r.json();
  return (data.content || []).map(c => c.text || '').join('');
}

http.createServer((req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, {});
  if (req.method === 'GET' && (req.url === '/' || req.url === '/health')) {
    return send(res, 200, { ok: true, ready: !!((OKEY || GKEY || KEY) && CODE), using: OKEY ? 'openrouter' : GKEY ? 'gemini' : KEY ? 'claude' : 'none' });
  }
  if (req.method !== 'POST' || req.url !== '/api/identify') return send(res, 404, { error: 'not_found' });

  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  let size = 0; const chunks = [];
  req.on('data', c => {
    size += c.length;
    if (size > MAX_BODY) { send(res, 413, { error: 'too_big' }); req.destroy(); } else chunks.push(c);
  });
  req.on('end', async () => {
    if (res.writableEnded) return;
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch { return send(res, 400, { error: 'bad_request' }); }
    if (!(OKEY || GKEY || KEY) || !CODE) return send(res, 503, { error: 'not_set_up' });
    if (String(body.code || '').trim().toLowerCase() !== CODE.trim().toLowerCase()) return send(res, 401, { error: 'wrong_code' });
    if (typeof body.image !== 'string' || body.image.length < 100 || !/^[A-Za-z0-9+/=]+$/.test(body.image)) return send(res, 400, { error: 'no_photo' });
    if (limited(ip)) return send(res, 429, { error: 'too_many' });
    const t0 = Date.now();
    console.log('identify: start, photo', Math.round(body.image.length / 1024), 'KB, using', OKEY ? 'openrouter:' + OMODELS[0] : GKEY ? GMODEL : MODEL);
    try { const out = await identify(body); console.log('identify: ok in', Date.now() - t0, 'ms ->', out.name); send(res, 200, out); }
    catch (e) { console.error('identify: failed in', Date.now() - t0, 'ms:', e.name, e.message); send(res, 502, { error: 'failed' }); }
  });
}).listen(PORT, () => {
  console.log('Track Finder photo server on port', PORT);
  if (OKEY) fetch('https://openrouter.ai/api/v1/key', { headers: { 'Authorization': `Bearer ${OKEY}` } })
    .then(async r => console.log('openrouter: key check', r.status === 200 ? 'OK' : 'failed ' + r.status))
    .catch(e => console.error('openrouter: key check failed', e.message));
  else if (GKEY) fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': GKEY } })
    .then(r => r.json())
    .then(d => console.log('gemini models:', (d.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => m.name.replace('models/', '')).join(', ') || JSON.stringify(d).slice(0, 300)))
    .catch(e => console.error('gemini models: failed', e.message));
});
