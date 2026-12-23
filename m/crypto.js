// MR Remote crypto, shared with the phone page. AES-GCM key = SHA-256("mr-remote:" + secret);
// room (Firebase path) = SHA-256("mr-room:" + secret)[0..32]; old ntfy topics = "mr_" + SHA-256("mr-topic:" + secret)[0..24] + "_up" (PC -> phone) | "_dn" (phone -> PC).
(function (root) {
  const enc = new TextEncoder();
  const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64u = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4)), (c) => c.charCodeAt(0));
  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  const c = () => root.crypto || globalThis.crypto;
  async function derive(secret) {
    const h = await c().subtle.digest('SHA-256', enc.encode('mr-remote:' + secret));
    const t = hex(await c().subtle.digest('SHA-256', enc.encode('mr-topic:' + secret))).slice(0, 24);
    const key = await c().subtle.importKey('raw', h, 'AES-GCM', false, ['encrypt', 'decrypt']);
    const room = hex(await c().subtle.digest('SHA-256', enc.encode('mr-room:' + secret))).slice(0, 32);
    return { key, room, up: 'mr_' + t + '_up', down: 'mr_' + t + '_dn' };
  }
  async function seal(ctx, obj) {
    const iv = c().getRandomValues(new Uint8Array(12));
    const ct = await c().subtle.encrypt({ name: 'AES-GCM', iv }, ctx.key, enc.encode(JSON.stringify(obj)));
    return b64u(iv) + '.' + b64u(ct);
  }
  async function open(ctx, text) {
    const [iv, ct] = String(text || '').split('.');
    if (!iv || !ct) return null;
    try { return JSON.parse(new TextDecoder().decode(await c().subtle.decrypt({ name: 'AES-GCM', iv: unb64u(iv) }, ctx.key, unb64u(ct)))); } catch { return null; }
  }
  const newSecret = () => b64u(c().getRandomValues(new Uint8Array(18)));
  root.MRC = { derive, seal, open, newSecret };
})(typeof window !== 'undefined' ? window : globalThis);
