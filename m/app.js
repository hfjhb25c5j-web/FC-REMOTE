// MR Remote phone page. Talks to the PC extension through the user's Firebase Realtime Database; every message is AES-GCM encrypted (crypto.js).
{
    const $ = (id) => document.getElementById(id);
  const fmt = (n) => (n != null && Number.isFinite(+n) ? Math.round(+n).toLocaleString('en-US') : '—');
  const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? s + 's ago' : s < 3600 ? Math.round(s / 60) + ' min ago' : new Date(t).toLocaleTimeString(); };
  const ls = { get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private */ } } };
  const PROFILES = [
    ['long', 'Long / Solid', '6-14S · 18-32 · 28-56S'], ['short', 'Short / Fast', '5-7S · 10-15 · 10-20S'],
    ['testA', 'Test A', '5-9S · 14-22 · 20-35S'], ['testB', 'Test B', '6-12S · 18-28 · 30-50S'], ['testC', 'Test C', '6-10S · 8-12 · 15-30S'],
  ];

  let ctx = null, es = null, st = ls.get('mr.status', null), events = ls.get('mr.events', []);
  const toast = (t) => { const el = $('toast'); el.textContent = t; el.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => (el.style.display = 'none'), 3500); };
  const conn = (c, t) => { $('dot').className = 'dot ' + (c || ''); $('conn').textContent = t; };

  // ---------- pairing ----------
  const secretFrom = (s) => { const m = String(s || '').match(/[#&?]k=([A-Za-z0-9_-]{16,64})/) || String(s || '').match(/^([A-Za-z0-9_-]{16,64})$/); return m ? m[1] : null; };
  const dbFrom = (s) => { const m = String(s || '').match(/[#&?]db=([^&]+)/); if (!m) return null; const u = decodeURIComponent(m[1]).replace(/\/+$/, ''); return /^https:\/\/[a-z0-9.-]+\.(firebasedatabase\.app|firebaseio\.com)$/.test(u) ? u : null; };
  let DB = '';
  const pair = async (secret, db) => {
    ls.set('mr.secret', secret); ls.set('mr.db', db); DB = db;
    history.replaceState(null, '', '#k=' + secret + '&db=' + encodeURIComponent(db)); // the home-screen icon keeps both
    ctx = await MRC.derive(secret);
    $('pair').hidden = true; $('app').hidden = false;
    render(); connect();
  };
  $('pairBtn').onclick = () => { const v = $('pairIn').value.trim(); const s = secretFrom(v), d = dbFrom(v); s && d ? pair(s, d) : toast('Not a pairing link — scan the QR from the extension on the PC'); };
  $('unpair').onclick = () => { if (!confirm('Unpair this phone?')) return; localStorage.clear(); history.replaceState(null, '', location.pathname); location.reload(); };

  // ---------- incoming (Firebase live stream of /r/<room>) ----------
  const room = () => DB + '/r/' + ctx.room;
  const seenKeys = new Set();
  const take = async (m) => {
    if (!m) return;
    if (m.k === 'status') { if (!st || m.t >= (st._t || 0)) { st = { ...m.d, _t: m.t }; ls.set('mr.status', st); } }
    else if (m.k === 'event') {
      if (m.d.s && (!st || m.t >= (st._t || 0))) { st = { ...m.d.s, _t: m.t }; ls.set('mr.status', st); }
      if (!events.some((e) => e.t === m.t)) { events.unshift({ t: m.t, e: m.d.e, text: m.d.text }); events = events.sort((x, y) => y.t - x.t).slice(0, 120); ls.set('mr.events', events); }
    } else if (m.k === 'ack' && Date.now() - m.t < 120000) { if (m.d.text) toast(m.d.text); if (m.d.tail) $('tail').textContent = m.d.tail.join('\n') || '(empty)'; }
  };
  const takeUp = async (key, val) => { if (seenKeys.has(key)) return; seenKeys.add(key); await take(await MRC.open(ctx, val)); };
  const onPut = async (path, data) => {
    if (path === '/') { if (data && data.status) await take(await MRC.open(ctx, data.status)); for (const k of Object.keys((data && data.up) || {}).sort()) await takeUp(k, data.up[k]); }
    else if (path === '/status') { if (data) await take(await MRC.open(ctx, data)); }
    else if (path === '/up') { for (const k of Object.keys(data || {}).sort()) await takeUp(k, data[k]); }
    else if (path.startsWith('/up/')) { if (data) await takeUp(path.slice(4), data); }
    render();
  };
  let retry = 0, rT = null;
  const stream = () => {
    clearTimeout(rT); if (es) es.close();
    es = new EventSource(room() + '.json');
    es.onopen = () => { retry = 0; conn('on', 'Connected'); };
    const handler = (e) => { try { const j = JSON.parse(e.data); if (j) onPut(j.path, j.data); } catch { /* skip */ } };
    es.addEventListener('put', handler);
    es.addEventListener('patch', (e) => { try { const j = JSON.parse(e.data); for (const k of Object.keys(j.data || {})) onPut((j.path === '/' ? '' : j.path) + '/' + k, j.data[k]); } catch { /* skip */ } });
    es.addEventListener('cancel', () => { conn('off', 'Database refused (Rules?)'); });
    es.onerror = () => { es.close(); es = null; const w = [3, 8, 20, 45, 90][Math.min(retry++, 4)] * 1000; conn('off', 'Reconnecting…'); rT = setTimeout(() => { if (!document.hidden) stream(); }, w); };
  };
  const connect = async () => { if (!ctx) return; conn('', 'Connecting…'); stream(); send('hello'); };

  // ---------- outgoing ----------
  let queue = Promise.resolve();
  const send = (k, d, quiet) => {
    if (!ctx) return;
    if (!quiet && k !== 'hello') toast('Sending…');
    return (queue = queue.then(async () => {
      const body = JSON.stringify(await MRC.seal(ctx, { t: Date.now(), k, d: d ?? null }));
      let why = '';
      for (let i = 0; i < (k === 'hello' ? 2 : 4); i++) {
        try {
          const r = await fetch(room() + '/dn.json', { method: 'POST', body });
          if (r.ok) { $('relay').textContent = ''; if (k !== 'hello' && !quiet) toast('Sent — the PC answers within a few seconds'); return; }
          why = 'database answered ' + r.status + (r.status === 401 ? ' (check the Rules)' : '');
        } catch (e) { why = (e && e.message) || 'network error'; }
        await new Promise((r) => setTimeout(r, [1500, 4000, 9000][i] || 0));
      }
      $('relay').textContent = '⚠️ Could not send: ' + why;
      if (k !== 'hello') toast('Not sent: ' + why);
    }).catch(() => {}));
  };

  // ---------- UI ----------
  let armed = null;
  const twoTap = (key, msg) => { if (armed === key) { armed = null; return true; } armed = key; toast(msg); setTimeout(() => { if (armed === key) armed = null; }, 4000); return false; };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cmd]');
    if (b) { const c = b.dataset.cmd; if ((c === 'stop' || c === 'reset') && !twoTap(c, 'Tap again to ' + c)) return; send(c); }
    const p = e.target.closest('[data-prof]');
    if (p) { if (st && (st.running || st.paused)) return toast('Stop the bot first — profiles change only while stopped'); if (!twoTap('p' + p.dataset.prof, 'Tap again to switch to ' + p.textContent.trim())) return; send('profile', { key: p.dataset.prof }); }
  });
  const num = (v) => { const s = String(v).trim().toUpperCase().replace(/,/g, ''); const m = s.match(/^([\d.]+)\s*([KM]?)$/); return m ? Math.round(+m[1] * (m[2] === 'M' ? 1e6 : m[2] === 'K' ? 1e3 : 1)) : NaN; };
  $('rStd').onclick = () => { $('rMin').value = '850,000'; if (st && st.coins) $('rMax').value = fmt(st.coins); };
  $('rSet').onclick = () => { const a = num($('rMin').value), b = num($('rMax').value); if (!(a >= 0 && b > a)) return toast('Enter min and max (e.g. 850K and 10.3M)'); send('range', { min: a, max: b }); };
  $('sbSet').onclick = () => { const v = num($('sb').value || '0'); if (!(v >= 0)) return toast('Enter a number, 0 = off'); send('stopBelow', { value: v }); };
  $('tailBtn').onclick = () => { $('tail').textContent = 'Waiting for the PC…'; send('tail', null, true); };
  $('profiles').innerHTML = PROFILES.map(([k, n, v]) => `<span class="chip" data-prof="${k}">${n}<br><span class="small">${v}</span></span>`).join('');

  function render() {
    const s = st || {};
    const age = s._t ? Date.now() - s._t : Infinity;
    const pill = $('pill');
    pill.textContent = s.login ? 'LOGGED OUT' : s.status || '—';
    pill.className = 'pill' + (s.running ? ' run' : s.paused ? ' pause' : '');
    $('seen').textContent = s._t ? 'updated ' + ago(s._t) : '';
    $('runMin').textContent = s.runMin != null ? s.runMin + ' min' : '—';
    $('runMin').className = s.runMin >= 45 ? 'hot' : '';
    for (const k of ['coins', 'searches', 'deals', 'profit', 'daily']) $(k).textContent = fmt(s[k]);
    $('page1h').textContent = s.page1h || '—'; $('countdown').textContent = s.countdown || '—';
    $('range').textContent = s.range ? fmt(s.range[0]) + ' – ' + fmt(s.range[1]) : '—';
    const pk = s.profile && s.profile.key;
    $('profile').textContent = pk ? PROFILES.find((p) => p[0] === pk)[1] : s.profile && s.profile.wait ? 'Custom' : '—';
    document.querySelectorAll('[data-prof]').forEach((c) => c.classList.toggle('on', c.dataset.prof === pk));
    $('profNote').textContent = s.profile && s.profile.wait ? 'Now: ' + [s.profile.wait, s.profile.cycle, s.profile.pause].join(' · ') : 'The current profile shows after Settings was opened once on the PC.';
    if (document.activeElement !== $('sb')) $('sb').value = s.stopBelow != null ? fmt(s.stopBelow) : '';
    const off = !s._t ? 'No word from the PC yet. Is the Web App tab open with the extension?' : age > 600000 ? 'Last update ' + ago(s._t) + '. Tap ↻ — if nothing comes, the PC may be asleep or the Web App tab closed.' : s.login ? 'The Web App is on the Login screen — log in on the PC.' : '';
    $('offline').hidden = !off; $('offTxt').textContent = off;
    $('feed').innerHTML = events.length ? events.slice(0, 40).map((e) => `<div class="${e.e || ''}"><time>${new Date(e.t).toLocaleString()}</time>${e.text.replace(/[<&]/g, (c) => (c === '<' ? '&lt;' : '&amp;'))}</div>`).join('') : '<div class="small">No events yet.</div>';
  }
  // the relay counts every message per day: ask for status only every 3 minutes while the app is on screen
  setInterval(() => { if (ctx && !document.hidden) send('hello'); }, 180000);
  setInterval(render, 15000);
  $('refresh').onclick = () => { send('hello'); toast('Asking the PC…'); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx) { if (!es) stream(); send('hello'); } });

  const s0 = secretFrom(location.hash) || ls.get('mr.secret', null), d0 = dbFrom(location.hash) || ls.get('mr.db', null);
  if (s0 && d0) pair(s0, d0); else { $('pair').hidden = false; conn('', 'Not paired'); }
}
