import { clientIp } from '../../lib/guard.js';
import { ApiError } from '../../lib/http.js';
import { hit } from '../../lib/rateLimit.js';
import { RESORT_SYSTEM_PROMPT } from '../../../src/data/chatbotData.js';
import { fillPrices } from '../../lib/priceText.js';

const MAX_TURNS = 20; // caps tokens per call; older turns are dropped

export async function onRequestPost({ request, env }) {
  if (!(await hit(env.DB, `pub-chat:${clientIp(request)}`, 3600, 30)).allowed) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many messages. Please try again later.');
  }
  try {
    const { messages = [] } = await request.json();
    const apiKey = env.GEMINI_API_KEY;
    if (!apiKey) {
      return Response.json({ status: 'no_key' }, { status: 200 });
    }

    // Dynamically inject active Promo Codes from D1 into the AI Concierge prompt!
    let promoContext = '';
    let prices = {};
    try {
      const [fees, excess] = await env.DB.batch([
        env.DB.prepare("SELECT config_json FROM site_config WHERE config_key = 'mattress_fees'"),
        env.DB.prepare("SELECT id, excess_fee_per_head FROM packages WHERE id IN ('day-tour', 'night-tour')")
      ]);
      const m = JSON.parse(fees.results?.[0]?.config_json || '{}');
      const e = Object.fromEntries((excess.results || []).map((r) => [r.id, r.excess_fee_per_head]));
      prices = { mattressSingle: m.single, mattressDouble: m.double, excessDay: e['day-tour'], excessNight: e['night-tour'] };
      const activePromos = await env.DB.prepare(
        `SELECT code, discount_type, discount_value, description, valid_until
         FROM promo_codes WHERE is_active = 1`
      ).all();
      if (activePromos.results?.length) {
        promoContext =
          '\n\nCURRENTLY ACTIVE PROMO CODES:\n' +
          activePromos.results
            .map(
              (p) =>
                `- Code "${p.code}": ${
                  p.discount_type === 'PERCENT' ? `${p.discount_value}% OFF` : `₱${p.discount_value} OFF`
                } (${p.description || 'Active resort promo'}${p.valid_until ? `, until ${p.valid_until}` : ''})`
            )
            .join('\n');
      }
    } catch {
      // Ignore if DB not initialized
    }

    const contents = (Array.isArray(messages) ? messages : [])
      .filter((msg) => msg && typeof msg === 'object')
      .slice(-MAX_TURNS)
      .map((msg) => ({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: String(msg.text || '').slice(0, 1500) }]
      }));
    while (contents[0]?.role === 'model') contents.shift(); // Gemini expects the conversation to open with a user turn

    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: `${fillPrices(RESORT_SYSTEM_PROMPT, prices)}${promoContext}` }]
          },
          contents
        })
      }
    );

    const data = await res.json();
    if (!res.ok) {
      return Response.json({ status: 'error', message: 'AI error' }, { status: 502 });
    }

    const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    return Response.json({ status: 'success', reply });
  } catch {
    return Response.json({ status: 'error', message: 'AI error' }, { status: 500 });
  }
}
