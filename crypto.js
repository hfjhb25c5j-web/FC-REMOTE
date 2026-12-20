// FC Remote — shared crypto with the bot (page/18-phone.js in FC Sniper). Same derivation, same format:
// AES-GCM key = SHA-256("fc-remote:" + secret); topics = "fcs_" + SHA-256("topic:" + secret)[0..24] + "_up" | "_dn";
// message = base64url(iv) + "." + base64url(ciphertext).
(function (root) {
  const enc = new TextEncoder();
  const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64u = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4)), (c) => c.charCodeAt(0));
  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  const subtle = () => (root.crypto || globalThis.crypto).subtle;

  async function derive(secret) {
    const h = await subtle().digest('SHA-256', enc.encode('fc-remote:' + secret));
    const t = hex(await subtle().digest('SHA-256', enc.encode('topic:' + secret))).slice(0, 24);
    const key = await subtle().importKey('raw', h, 'AES-GCM', false, ['encrypt', 'decrypt']);
    return { key, up: 'fcs_' + t + '_up', down: 'fcs_' + t + '_dn' };
  }
  async function seal(ctx, obj) {
    const iv = (root.crypto || globalThis.crypto).getRandomValues(new Uint8Array(12));
    const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, ctx.key, enc.encode(JSON.stringify(obj)));
    return b64u(iv) + '.' + b64u(ct);
  }
  async function open(ctx, text) {
    const [iv, ct] = String(text || '').split('.');
    if (!iv || !ct) return null;
    try { return JSON.parse(new TextDecoder().decode(await subtle().decrypt({ name: 'AES-GCM', iv: unb64u(iv) }, ctx.key, unb64u(ct)))); }
    catch { return null; }
  }
  root.FCR = { derive, seal, open };
})(typeof window !== 'undefined' ? window : globalThis);
