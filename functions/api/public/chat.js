export async function onRequestPost({ request, env }) {
  try {
    const { messages = [], fallbackSystemPrompt = '' } = await request.json();
    const apiKey = env.GEMINI_API_KEY;
    if (!apiKey) {
      return Response.json({ status: 'no_key' }, { status: 200 });
    }

    // Dynamically inject active Promo Codes from D1 into the AI Concierge prompt!
    let promoContext = '';
    try {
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

    const contents = messages.map((msg) => ({
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(msg.text || '').slice(0, 1500) }]
    }));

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
            parts: [{ text: `${fallbackSystemPrompt}${promoContext}` }]
          },
          contents
        })
      }
    );

    const data = await res.json();
    if (!res.ok) {
      return Response.json({ status: 'error', message: data?.error?.message || 'AI error' }, { status: 502 });
    }

    const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    return Response.json({ status: 'success', reply });
  } catch (err) {
    return Response.json({ status: 'error', message: err.message }, { status: 500 });
  }
}
