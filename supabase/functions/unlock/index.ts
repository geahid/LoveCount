// LoveHub unlock — verifies the couple passcode SERVER-side and returns a
// Supabase session (access + refresh tokens) for `<who>.<room>@lovehub.local`.
// The passcode lives in the locked `app_secrets` table (service-role only),
// never in client code. Each person's password is derived deterministically
// from the service key via HMAC, so no password material is stored anywhere.
// Deploy: supabase functions deploy unlock  (no secrets/env needed beyond the
// platform-provided SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY).

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};
const json = (o: unknown, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });

const hits = new Map<string, number[]>();
function rateLimited(ip: string) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 60000);
  arr.push(now);
  hits.set(ip, arr);
  return arr.length > 10;
}

async function roomPassword(serviceKey: string, email: string) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(serviceKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('lovehub:' + email));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 48);
}

async function getSecret(url: string, service: string, k: string) {
  const r = await fetch(`${url}/rest/v1/app_secrets?k=eq.${encodeURIComponent(k)}&select=v`, {
    headers: { apikey: service, Authorization: `Bearer ${service}` },
  });
  if (!r.ok) return '';
  const rows = await r.json();
  return rows?.[0]?.v || '';
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method === 'GET') return json({ ok: true, service: 'lovehub-unlock' });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  if (rateLimited(ip)) return json({ error: 'too many tries — wait a minute' }, 429);

  const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
  const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
  const pin = String(body.pin || '');
  const room = String(body.room || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const who = body.who === 'her' ? 'her' : 'him';
  if (!room) return json({ error: 'room required' }, 400);

  const realPin = await getSecret(SUPABASE_URL, SERVICE, 'LOVE_PIN');
  if (!realPin || pin !== realPin) return json({ error: 'wrong pin' }, 401);

  const email = `${who}.${room}@lovehub.local`;
  const password = await roomPassword(SERVICE, email);
  const signIn = () =>
    fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: ANON, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });

  let r = await signIn();
  if (!r.ok) {
    const cr = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
      method: 'POST',
      headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { room, who } }),
    });
    if (!cr.ok) return json({ error: 'create failed' }, 500);
    r = await signIn();
  }
  if (!r.ok) return json({ error: 'signin failed' }, 500);
  const d = await r.json();
  return json({ access_token: d.access_token, refresh_token: d.refresh_token, expires_in: d.expires_in || 3600 });
});
