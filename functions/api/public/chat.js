import { clientIp } from '../../lib/guard.js';
import { ApiError } from '../../lib/http.js';
import { hit } from '../../lib/rateLimit.js';
import { RESORT_SYSTEM_PROMPT } from '../../../src/data/chatbotData.js';
import { fillPrices, pricesFrom } from '../../lib/priceText.js';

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
      const [cfg, pkgs] = await env.DB.batch([
        env.DB.prepare("SELECT config_key, config_json FROM site_config WHERE config_key IN ('mattress_fees', 'room_upgrade_rate')"),
        env.DB.prepare("SELECT id, excess_fee_per_head, gas_fee, extended_hour_rate FROM packages WHERE id IN ('day-tour', 'night-tour', 'overnight-family')")
      ]);
      const c = Object.fromEntries((cfg.results || []).map((r) => [r.config_key, JSON.parse(r.config_json)]));
      prices = pricesFrom({
        ...c,
        packages: (pkgs.results || []).map((r) => ({ id: r.id, excessFeePerHead: r.excess_fee_per_head, gasFeeOption: r.gas_fee, extendedHourRate: r.extended_hour_rate })),
      });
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
      // Google's alias for the current Flash model (2 weeks' notice before it moves); gemini-2.5-flash was retired 2026-12-01.
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent',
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
      console.error('[chat] Gemini refused:', res.status, data?.error?.status || '', data?.error?.message || '');
      return Response.json({ status: 'error', message: 'AI error' }, { status: 502 });
    }

    const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    return Response.json({ status: 'success', reply });
  } catch (err) {
    console.error('[chat] failed:', err?.message || err);
    return Response.json({ status: 'error', message: 'AI error' }, { status: 500 });
  }
}
