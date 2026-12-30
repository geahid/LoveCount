// LoveHub push notify — called by the sender's phone right after posting a
// message/photo/ping. Looks up the latest activity from that person, then
// sends a Web Push notification to the partner's subscribed devices.
// VAPID private key lives in the locked `app_secrets` table (service-role).
// Deploy: supabase functions deploy notify

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};
const json = (o: unknown, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const te = (s: string) => new TextEncoder().encode(s);

function b64url(bytes: Uint8Array): string {
  let s = '';
  bytes.forEach((b) => { s += String.fromCharCode(b); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64dec(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function concat(parts: Uint8Array[]): Uint8Array {
  const len = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
async function hkdf(ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, len: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, len * 8);
  return new Uint8Array(bits);
}

// RFC 8291 aes128gcm content encoding (single record).
async function encryptPush(plain: string, p256dhB64: string, authB64: string): Promise<Uint8Array> {
  const uaPub = b64dec(p256dhB64);
  const auth = b64dec(authB64);
  const server = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', server.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey, privateKey: server.privateKey }, 256),
  );
  const prk = await hkdf(shared, auth, concat([te('Content-Encoding: auth'), new Uint8Array([0])]), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const ctx = concat([
    new Uint8Array([uaPub.length >> 8, uaPub.length & 255]), uaPub,
    new Uint8Array([asPub.length >> 8, asPub.length & 255]), asPub,
  ]);
  const cek = await hkdf(prk, salt, concat([te('Content-Encoding: aes128gcm'), new Uint8Array([0]), ctx]), 16);
  const nonce = await hkdf(prk, salt, concat([te('Content-Encoding: nonce'), new Uint8Array([0]), ctx]), 12);
  const pt = concat([te(plain), new Uint8Array([2])]); // 0x02 = final record delimiter
  const aes = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, pt));
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096);
  return concat([salt, rs, new Uint8Array([asPub.length]), asPub, ct]);
}

const VAPID_PUBLIC = 'BEIwdBoJ-SONd2TrsLix_ByhVuqvxXE24q9f44it-S1ZlE75Y4fjp0ur8tg5ibghW75sAKrRoXQnkAf7gj-2SVQ';

async function sendPush(sub: Record<string, string>, payload: string, privJwk: JsonWebKey) {
  const aud = new URL(sub.endpoint).origin;
  const header = b64url(te(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const now = Math.floor(Date.now() / 1000);
  const claims = b64url(te(JSON.stringify({ aud, exp: now + 43200, sub: 'mailto:geahid@lovehub.local' })));
  const input = `${header}.${claims}`;
  const key = await crypto.subtle.importKey('jwk', privJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = b64url(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te(input))));
  const body = await encryptPush(payload, sub.p256dh, sub.auth);
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: `vapid t=${input}.${sig}, k=${VAPID_PUBLIC}`,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/json',
      TTL: '86400',
      Urgency: 'high',
    },
    body,
  });
  return res.status;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method === 'GET') return json({ ok: true, service: 'lovehub-notify' });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);

  const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
  const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const svc = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' };

  const secR = await fetch(`${SUPABASE_URL}/rest/v1/app_secrets?k=eq.VAPID_PRIVATE_JWK&select=v`, { headers: svc });
  const secRows = secR.ok ? await secR.json() : [];
  const privRaw = secRows?.[0]?.v || '';
  if (!privRaw) return json({ error: 'vapid missing' }, 500);
  const privJwk = JSON.parse(privRaw) as JsonWebKey;

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
  const room = String(body.room || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const from = body.from === 'her' ? 'her' : 'him';
  const kind = String(body.kind || 'message');
  if (!room) return json({ error: 'room required' }, 400);

  const roomR = await fetch(`${SUPABASE_URL}/rest/v1/rooms?code=eq.${encodeURIComponent(room)}&select=name_him,name_her,start`, { headers: svc });
  const roomRows = roomR.ok ? await roomR.json() : [];
  const names = { him: roomRows?.[0]?.name_him || 'He', her: roomRows?.[0]?.name_her || 'She' };

  let title = 'LoveHub 💗', text = 'Thinking of you 💌', tag = 'lovehub', url = './#chat';
  let targets: 'partner' | 'self' | 'both' = 'partner';
  if (kind === 'ping') {
    title = '💗 Ping!';
    text = `${names[from]} is thinking of you`;
    tag = 'lh-ping';
  } else if (kind === 'test') {
    title = 'LoveHub 🔔 Test';
    text = 'It works! Notifications reach this phone 💗';
    tag = 'lh-test';
    targets = 'self';
  } else if (kind === 'monthsary') {
    // Only ever sends on the real monthsary date (Asia/Manila), so the daily
    // cron that calls this is harmless on every other day.
    const start = String((roomRows?.[0] as Record<string, unknown> | undefined)?.start || '');
    if (!start) return json({ skipped: 'no start date' });
    const [ty, tm, td] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date()).split('-').map(Number);
    const sd = Number(start.split('-')[2]) || 1;
    const dim = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
    const wantDay = Math.min(sd, dim);
    if (td !== wantDay) return json({ skipped: 'not monthsary today', today: `${ty}-${tm}-${td}` });
    const sy = Number(start.split('-')[0]), sm = Number(start.split('-')[1]);
    let months = (ty - sy) * 12 + (tm - sm);
    if (td < wantDay) months -= 1;
    const suf = (n: number) => { const v = n % 100; const arr = ['th', 'st', 'nd', 'rd']; return arr[(v - 20) % 10] || arr[v] || arr[0]; };
    title = '🎉 Happy monthsary!';
    text = `${names.him} & ${names.her} — ${months}${suf(months)} monthsary 💗`;
    tag = 'lh-monthsary';
    url = './#home';
    targets = 'both';
  } else {
    const ir = await fetch(
      `${SUPABASE_URL}/rest/v1/items?room_code=eq.${encodeURIComponent(room)}&from_who=eq.${from}&order=created_at.desc&limit=1&select=*`,
      { headers: svc },
    );
    if (ir.ok) {
      const rows = await ir.json();
      const it = rows[0];
      if (it) {
        const label =
          ({ message: 'sent a message', photo: 'shared a photo 📷', video: 'shared a video 🎬', voice: 'sent a voice note 🎙️', note: 'wrote a love note 💌' } as Record<string, string>)[it.type] ||
          'added something';
        title = 'LoveHub 💌';
        tag = 'lh-msg';
        text = `${names[from]} ${label}${it.text ? ': ' + String(it.text).slice(0, 60) : ''}`;
      }
    }
  }

  const sr = await fetch(
    `${SUPABASE_URL}/rest/v1/subscriptions?room_code=eq.${encodeURIComponent(room)}${targets === 'both' ? '' : targets === 'self' ? `&who=eq.${from}` : `&who=neq.${from}`}&select=*`,
    { headers: svc },
  );
  if (!sr.ok) return json({ error: 'subs fetch failed' }, 500);
  const subs = await sr.json();
  const payload = JSON.stringify({ title, body: text, tag, url });
  let sent = 0;
  const fails: string[] = [];
  const dead: string[] = [];
  for (const sub of subs) {
    try {
      const st = await sendPush(sub, payload, privJwk);
      if (st >= 200 && st < 300) sent++;
      else {
        fails.push('http ' + st);
        if (st === 404 || st === 410) dead.push(String(sub.endpoint));
      }
    } catch (e) {
      fails.push(String(e).slice(0, 80));
    }
  }
  // Prune gone subscriptions (uninstalled/reset browsers) instead of aiming at them forever.
  if (dead.length) {
    try {
      await fetch(`${SUPABASE_URL}/rest/v1/subscriptions?endpoint=in.(${dead.map((e) => `"${e}"`).join(',')})`, { method: 'DELETE', headers: svc });
    } catch { /* best effort */ }
  }
  return json({ sent, total: subs.length, fails: fails.slice(0, 3), pruned: dead.length });
});
