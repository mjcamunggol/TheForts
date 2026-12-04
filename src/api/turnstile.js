const SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY || '1x00000000000000000000BB';
const TIMEOUT_MS = 15000;

let scriptPromise;
function loadScript() {
  scriptPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SRC;
    s.async = true;
    s.onload = () => resolve(window.turnstile);
    s.onerror = () => {
      scriptPromise = undefined; // allow a retry after a network failure
      reject(new Error('turnstile script failed'));
    };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

// Invisible challenge in an off-screen container (P5a-D1). Tokens are single-use,
// so the widget is reset after each one.
export async function getTurnstileToken() {
  const turnstile = await loadScript();
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:-10000px;top:0';
  document.body.appendChild(box);
  let widgetId;
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('turnstile timeout')), TIMEOUT_MS);
      const done = (fn, v) => {
        clearTimeout(timer);
        fn(v);
      };
      widgetId = turnstile.render(box, {
        sitekey: SITE_KEY,
        execution: 'execute',
        appearance: 'interaction-only',
        callback: (token) => done(resolve, token),
        'error-callback': () => done(reject, new Error('turnstile error'))
      });
      turnstile.execute(widgetId);
    });
  } finally {
    if (widgetId !== undefined) {
      try {
        turnstile.reset(widgetId);
        turnstile.remove?.(widgetId);
      } catch {
        /* widget already gone */
      }
    }
    box.remove();
  }
}
