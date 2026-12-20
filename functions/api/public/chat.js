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
// Any failure moves on to the next model (retired 404, renamed or newly strict 400, quota 429, 5xx, timeout),
// except a bad key (401/403) or a region block: every Gemini model would fail the same way, so those go
// straight to the Workers AI fallback. New models therefore need no code change, only GEMINI_MODEL if wanted.
const STOP_GEMINI_STATUSES = new Set([401, 403]);
const DEFAULT_API_REVISION = '2026-05-20';
const ATTEMPT_TIMEOUT_MS = 7000; // one slow model must not stall the whole chain
const GEMINI_BUDGET_MS = 12000; // after this, skip the remaining Gemini models and use Workers AI
const PINNED_LOW_THINKING = new Set(['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
const INTERACTION_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

const isRegionBlock = (data) => {
  const err = Array.isArray(data) ? data[0]?.error : data?.error;
  return /location|region|country/i.test(`${err?.message || ''} ${err?.status || ''}`);
};

// Interactions API steps first; older generateContent-style shapes kept so a response format change
// degrades to the next model instead of a blank reply.
const replyText = (data) => {
  const fromSteps = (Array.isArray(data?.steps) ? data.steps : [])
    .filter((step) => step?.type === 'model_output')
    .flatMap((step) => (Array.isArray(step.content) ? step.content : []))
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('');
  if (fromSteps.trim()) return fromSteps;
  const fromOutputs = (Array.isArray(data?.outputs) ? data.outputs : [])
    .filter((o) => typeof o?.text === 'string')
    .map((o) => o.text)
    .join('');
  if (fromOutputs.trim()) return fromOutputs;
  const parts = data?.candidates?.[0]?.content?.parts;
  return (Array.isArray(parts) ? parts : [])
    .filter((part) => typeof part?.text === 'string' && !part.thought)
    .map((part) => part.text)
    .join('');
};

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
      const revision = (env.GEMINI_API_REVISION || '').trim() || DEFAULT_API_REVISION;
      const started = Date.now();
      let lastStatus = 0;
      let lastData = null;

      const attempt = async (body) => {
        try {
          const res = await fetch(INTERACTIONS_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey, 'Api-Revision': revision },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
          });
          const data = await res.json().catch(() => null);
          return { res, data };
        } catch (err) {
          // Timeout: try the next model. Network failure: Gemini is unreachable, go to Workers AI.
          const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
          return { res: null, data: null, unreachable: !timedOut };
        }
      };

      gemini: for (const model of geminiModels) {
        if (Date.now() - started > GEMINI_BUDGET_MS) break;
        const base = {
          model,
          system_instruction: systemInstruction,
          input: useChain ? [steps.at(-1)] : steps,
          ...(useChain ? { previous_interaction_id: prevId } : {}),
        };
        // Variants for one model: as configured, then without the thinking setting (a newer model may
        // reject it), then without the conversation chain (an id from another model may not carry over).
        const variants = [
          PINNED_LOW_THINKING.has(model) ? { ...base, generation_config: { thinking_level: 'low' } } : base,
        ];
        if (PINNED_LOW_THINKING.has(model)) variants.push(base);
        if (useChain) variants.push({ model, system_instruction: systemInstruction, input: steps });

        for (const body of variants) {
          const { res, data, unreachable } = await attempt(body);
          if (unreachable) break gemini;
          lastStatus = res?.status || 0;
          lastData = data;
          if (res?.ok) {
            const reply = replyText(data);
            if (reply.trim()) {
              return Response.json({
                status: 'success',
                reply,
                ...(typeof data?.id === 'string' && data.id ? { interactionId: data.id } : {}),
              });
            }
            continue; // empty answer (only thoughts): try the next variant or model
          }
          if (STOP_GEMINI_STATUSES.has(lastStatus) || isRegionBlock(data)) break gemini;
          if (lastStatus !== 400) break; // only a 400 is worth retrying the same model differently
        }
      }

      const errInfo = Array.isArray(lastData) ? lastData[0]?.error : lastData?.error;
      console.error(
        '[chat] Gemini API error:',
        lastStatus || 'NO_RESPONSE',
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
              : typeof aiRes?.result?.response === 'string'
              ? aiRes.result.response
              : aiRes?.choices?.[0]?.message?.content || aiRes?.output_text || '';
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
