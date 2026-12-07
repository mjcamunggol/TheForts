import { clock } from '../../lib/clock.js';
import { manilaToday } from '../../lib/dates.js';
import { clientIp } from '../../lib/guard.js';
import { ApiError } from '../../lib/http.js';
import { hit } from '../../lib/rateLimit.js';
import { RESORT_SYSTEM_PROMPT } from '../../../src/data/chatbotData.js';
import { fillPrices, pricesFrom } from '../../lib/priceText.js';

const MAX_TURNS = 20; // caps tokens per call; older turns are dropped
const INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const DEFAULT_GEMINI_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  // Evergreen Google rolling aliases so chat keeps working automatically if pinned models retire (404).
  'gemini-flash-latest',
  'gemini-flash-lite-latest',
];
const DEFAULT_CF_AI_MODELS = [
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/meta/llama-3.1-8b-instruct-fp8',
];
// 404 = model retired; 429/503 = quota or temporary demand spike -> step to next model automatically.
const RETRYABLE_STATUSES = new Set([404, 429, 503]);
const PINNED_LOW_THINKING = new Set(['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
const INTERACTION_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

const uniqueModels = (override, defaults) => [
  ...new Set([
    ...(typeof override === 'string' ? override.split(',').map((s) => s.trim()).filter(Boolean) : []),
    ...defaults,
  ]),
];

export async function onRequestPost({ request, env }) {
  if (!(await hit(env.DB, `pub-chat:${clientIp(request)}`, 3600, 30)).allowed) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many messages. Please try again later.');
  }
  try {
    const { messages = [], previousInteractionId } = await request.json();
    const apiKey = (env.GEMINI_API_KEY || '').trim();
    const hasWorkersAi = typeof env.AI?.run === 'function';
    if (!apiKey && !hasWorkersAi) {
      return Response.json({ status: 'no_key' }, { status: 200 });
    }

    const steps = (Array.isArray(messages) ? messages : [])
      .filter((msg) => msg && typeof msg === 'object' && String(msg.text || '').trim())
      .slice(-MAX_TURNS)
      .map((msg) => ({
        type: msg.role === 'assistant' ? 'model_output' : 'user_input',
        content: [{ type: 'text', text: String(msg.text || '').slice(0, 1500) }],
      }));
    while (steps[0]?.type === 'model_output') steps.shift();
    if (!steps.length) {
      return Response.json({ status: 'error', message: 'Empty message' }, { status: 400 });
    }

    // Dynamically inject live D1 prices and active Promo Codes into the AI Concierge prompt.
    let promoContext = '';
    let prices = {};
    try {
      const [cfg, pkgs, activePromos] = await env.DB.batch([
        env.DB.prepare(
          "SELECT config_key, config_json FROM site_config WHERE config_key IN ('mattress_fees', 'room_upgrade_rate', 'rooms', 'promo_system_enabled')"
        ),
        env.DB.prepare(
          "SELECT id, excess_fee_per_head, gas_fee, extended_hour_rate FROM packages WHERE id IN ('day-tour', 'night-tour', 'overnight-family')"
        ),
        env.DB.prepare(
          `SELECT code, discount_type, discount_value, description, valid_from, valid_until, max_uses, current_uses
           FROM promo_codes WHERE is_active = 1`
        ),
      ]);
      const c = Object.fromEntries((cfg.results || []).map((r) => [r.config_key, JSON.parse(r.config_json)]));
      prices = pricesFrom({
        ...c,
        packages: (pkgs.results || []).map((r) => ({
          id: r.id,
          excessFeePerHead: r.excess_fee_per_head,
          gasFeeOption: r.gas_fee,
          extendedHourRate: r.extended_hour_rate,
        })),
      });
      if (c.promo_system_enabled !== false && activePromos.results?.length) {
        const today = manilaToday(clock.now());
        const livePromos = activePromos.results.filter(
          (p) =>
            (!p.valid_from || p.valid_from <= today) &&
            (!p.valid_until || p.valid_until >= today) &&
            (p.max_uses == null || p.current_uses < p.max_uses)
        );
        if (livePromos.length) {
          promoContext =
            '\n\nCURRENTLY ACTIVE PROMO CODES:\n' +
            livePromos
              .map(
                (p) =>
                  `- Code "${p.code}": ${
                    p.discount_type === 'PERCENT' ? `${p.discount_value}% OFF` : `₱${p.discount_value} OFF`
                  } (${p.description || 'Active resort promo'}${p.valid_until ? `, until ${p.valid_until}` : ''})`
              )
              .join('\n');
        }
      }
    } catch {
      // Ignore if DB not initialized
    }

    const prevId =
      typeof previousInteractionId === 'string' && INTERACTION_ID_RE.test(previousInteractionId)
        ? previousInteractionId
        : null;
    const useChain = Boolean(prevId && steps.at(-1)?.type === 'user_input');

    const systemInstruction = `${fillPrices(RESORT_SYSTEM_PROMPT, prices)}${promoContext}`;

    if (apiKey) {
      const geminiModels = uniqueModels(env.GEMINI_MODEL, DEFAULT_GEMINI_MODELS);
      let res;
      let data = null;
      for (const model of geminiModels) {
        const body = {
          model,
          system_instruction: systemInstruction,
          ...(PINNED_LOW_THINKING.has(model) ? { generation_config: { thinking_level: 'low' } } : {}),
          input: useChain ? [steps.at(-1)] : steps,
          ...(useChain ? { previous_interaction_id: prevId } : {}),
        };
        res = await fetch(INTERACTIONS_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
            'Api-Revision': '2026-05-20',
          },
          body: JSON.stringify(body),
        });
        data = await res.json().catch(() => null);
        if (res.ok || !RETRYABLE_STATUSES.has(res.status)) break;
      }

      if (res.ok) {
        const reply = (Array.isArray(data?.steps) ? data.steps : [])
          .filter((step) => step?.type === 'model_output')
          .flatMap((step) => (Array.isArray(step.content) ? step.content : []))
          .filter((part) => part?.type === 'text' && typeof part.text === 'string')
          .map((part) => part.text)
          .join('');

        return Response.json({
          status: 'success',
          reply,
          ...(typeof data?.id === 'string' && data.id ? { interactionId: data.id } : {}),
        });
      }

      const errInfo = Array.isArray(data) ? data[0]?.error : data?.error;
      console.error(
        '[chat] Gemini API error:',
        res.status,
        errInfo?.status || errInfo?.code || 'UPSTREAM_ERROR',
        errInfo?.details?.[0]?.reason || ''
      );
    }

    // Fallback to native Cloudflare Workers AI (e.g. when Cloudflare routes PH traffic via HKG,
    // or if all Gemini models fail). Tries multiple Workers AI models and supports CF_AI_MODEL override.
    if (hasWorkersAi) {
      const cfModels = uniqueModels(env.CF_AI_MODEL, DEFAULT_CF_AI_MODELS);
      const cfMessages = [
        { role: 'system', content: systemInstruction },
        ...steps.map((s) => ({
          role: s.type === 'model_output' ? 'assistant' : 'user',
          content: s.content[0].text,
        })),
      ];
      for (const cfModel of cfModels) {
        try {
          const aiRes = await env.AI.run(cfModel, { messages: cfMessages, max_tokens: 512 });
          const rawText =
            typeof aiRes?.response === 'string'
              ? aiRes.response
              : aiRes?.choices?.[0]?.message?.content || '';
          const cfReply = String(rawText).trim();
          if (cfReply) {
            return Response.json({ status: 'success', reply: cfReply });
          }
        } catch (aiErr) {
          console.error('[chat] Workers AI fallback error:', cfModel, aiErr?.name || 'Error');
        }
      }
    }

    return Response.json({ status: 'error', message: 'AI error' }, { status: 502 });
  } catch (err) {
    console.error('[chat] Handler error:', err?.name || 'Error');
    return Response.json({ status: 'error', message: 'AI error' }, { status: 500 });
  }
}
