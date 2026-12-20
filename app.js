// FC Remote — iPhone remote for FC Sniper. Talks to the bot through ntfy.sh; every message is encrypted
// with the pairing secret (see crypto.js). The secret comes from the link the bot sends with /phone.
{
  const RELAY = 'https://ntfy.sh/';
  const $ = (id) => document.getElementById(id);
  const fmt = (n) => (Number.isFinite(+n) && n !== null ? Math.round(+n).toLocaleString('en-US') : '—');
  const sgn = (n) => (Number.isFinite(+n) && n !== null ? (n > 0 ? '+' : '') + fmt(n) : '—');
  const dur = (ms) => { if (!(ms > 0)) return '—'; const m = Math.floor(ms / 60000); return Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm'; };
  const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? s + 's ago' : s < 3600 ? Math.round(s / 60) + ' min ago' : new Date(t).toLocaleTimeString(); };
  const ls = { get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } } };

  let ctx = null, es = null, lastId = ls.get('fcr.last', ''), lastStatus = ls.get('fcr.status', null), events = ls.get('fcr.events', []);
  let gotAt = ls.get('fcr.gotAt', 0);

  const toast = (t) => { const el = $('toast'); el.textContent = t; el.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => (el.style.display = 'none'), 3500); };
  const conn = (state, text) => { $('dot').className = 'dot ' + (state || ''); $('conn').textContent = text; };

  // ---------- pairing ----------
  const secretFrom = (s) => { const m = String(s || '').match(/[#&?]k=([A-Za-z0-9_-]{16,64})/) || String(s || '').match(/^([A-Za-z0-9_-]{16,64})$/); return m ? m[1] : null; };
  const pair = async (secret) => {
    ls.set('fcr.secret', secret);
    if (!location.hash.includes('k=')) history.replaceState(null, '', '#k=' + secret); // the home-screen icon keeps the key
    ctx = await FCR.derive(secret);
    $('pair').hidden = true; $('app').hidden = false; $('nav').hidden = false;
    render(); connect();
  };
  $('pairBtn').onclick = () => { const s = secretFrom($('pairIn').value.trim()); s ? pair(s) : toast('That is not a pairing link — send /phone to the bot in Telegram'); };
  $('unpair').onclick = () => { localStorage.clear(); history.replaceState(null, '', location.pathname); location.reload(); };

  // ---------- incoming ----------
  const take = async (ev) => {
    if (!ev || ev.event !== 'message' || !ev.message) return;
    if (ev.id) { lastId = ev.id; ls.set('fcr.last', lastId); }
    const m = await FCR.open(ctx, ev.message);
    if (!m) return;
    gotAt = Math.max(gotAt, m.t || 0); ls.set('fcr.gotAt', gotAt);
    if (m.k === 'status') { if (!lastStatus || (m.t || 0) >= (lastStatus._t || 0)) { lastStatus = { ...m.d, _t: m.t }; ls.set('fcr.status', lastStatus); } }
    else if (m.k === 'event') { if (!events.some((e) => e.t === m.t && e.text === m.d.text)) { events.unshift({ t: m.t, e: m.d.e, text: m.d.text }); events = events.sort((a, b) => b.t - a.t).slice(0, 150); ls.set('fcr.events', events); } }
    else if (m.k === 'ack') {
      if (Date.now() - m.t > 120000) return;
      if (m.d.text) toast(m.d.text);
      if (m.d.report != null) $('report').textContent = m.d.report || 'No data for that day.';
      if (m.d.cards) drawCards(m.d.cards);
    }
    render();
  };
  const backfill = async () => {
    try {
      const r = await fetch(RELAY + ctx.up + '/json?poll=1&since=' + (lastId || '12h'), { cache: 'no-store' });
      const lines = (await r.text()).split('\n').filter(Boolean);
      for (const l of lines) { try { await take(JSON.parse(l)); } catch { /* skip */ } }
    } catch { /* offline */ }
  };
  const connect = async () => {
    if (!ctx) return;
    conn('', 'Connecting…');
    await backfill();
    if (es) es.close();
    es = new EventSource(RELAY + ctx.up + '/sse' + (lastId ? '?since=' + lastId : ''));
    es.onopen = () => conn('on', 'Connected');
    es.onmessage = (e) => { try { take(JSON.parse(e.data)); } catch { /* keepalive */ } };
    es.onerror = () => conn('off', 'Reconnecting…');
    send('hello');
  };

  // ---------- outgoing ----------
  const send = async (cmd, arg) => {
    if (!ctx) return;
    try {
      const r = await fetch(RELAY + ctx.down, { method: 'POST', body: await FCR.seal(ctx, { t: Date.now(), k: cmd, d: arg ?? null }) });
      if (!r.ok) throw new Error('relay ' + r.status);
      if (cmd !== 'hello') toast('Sent — the bot answers within ~10 seconds');
    } catch (e) { toast('Could not send: ' + e.message); }
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cmd]');
    if (b) { if (b.dataset.cmd === 'stop' && !window.confirmStop) { window.confirmStop = true; toast('Tap Stop again to stop the bot'); setTimeout(() => (window.confirmStop = false), 4000); return; } window.confirmStop = false; send(b.dataset.cmd); if (b.dataset.cmd === 'today' || b.dataset.cmd === 'yesterday') $('report').innerHTML = '<span class="muted">Waiting for the bot…</span>'; }
    const t = e.target.closest('[data-tab]');
    if (t) {
      document.querySelectorAll('nav button').forEach((x) => x.classList.toggle('on', x === t));
      document.querySelectorAll('[data-v]').forEach((s) => (s.hidden = s.dataset.v !== t.dataset.tab));
      if (t.dataset.tab === 'cards') send('open');
      scrollTo(0, 0);
    }
  });
  $('dry').onclick = () => send('dry', !(lastStatus && lastStatus.dry));
  $('refreshCards').onclick = () => send('open');
  $('undo').onclick = () => send('undo');

  // ---------- cards / sold ----------
  let soldFor = null;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const drawCards = (list) => {
    $('cards').innerHTML = list.length ? list.map((c) => `<div><span>${esc(c.n)}<small>bought ${fmt(c.b)}${c.l ? ' · listed ' + fmt(c.l) : ''}</small></span><button data-sold="${esc(c.id)}" data-name="${esc(c.n)}" data-l="${c.l || ''}" style="min-height:40px">Sold</button></div>`).join('') : '<p class="muted">Nothing open — every card is sold.</p>';
  };
  $('cards').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sold]');
    if (!b) return;
    soldFor = b.dataset.sold;
    $('soldName').textContent = b.dataset.name;
    $('soldPrice').value = b.dataset.l || '';
    $('soldBox').hidden = false; $('soldPrice').focus();
  });
  const parsePrice = (s) => { const m = String(s).toLowerCase().replace(/[,\s]/g, '').match(/^(\d+(?:\.\d+)?)(k|m)?$/); return m ? Math.round(parseFloat(m[1]) * (m[2] === 'm' ? 1e6 : m[2] === 'k' ? 1e3 : 1)) : null; };
  $('soldOk').onclick = () => { const p = parsePrice($('soldPrice').value); if (!p) return toast('Type the price, e.g. 215000 or 2.15m'); send('sold', { id: soldFor, price: p }); $('soldBox').hidden = true; };
  $('soldX').onclick = () => ($('soldBox').hidden = true);

  // ---------- render ----------
  const LABEL = { running: '🟢 Running', paused: '⏸ Paused', idle: '⏹ Stopped' };
  const render = () => {
    const s = lastStatus;
    if (s) {
      $('st').textContent = (LABEL[s.status] || s.status) + (s.dry ? ' · 🧪 dry run' : '');
      $('sub').textContent = s.sub || (s.status === 'idle' && s.lastStop ? String(s.lastStop.reason || s.lastStop) : '') || '';
      $('g-today').textContent = sgn(s.todayActual);
      $('g-exp').textContent = sgn(s.expected);
      $('g-bf').textContent = fmt(s.bought) + ' / ' + fmt(s.failed) + (s.dry && s.dryBuys ? ' (🧪' + s.dryBuys + ')' : '');
      $('g-s').textContent = fmt(s.searches) + (s.lastHour != null ? ' (' + s.lastHour + ')' : '');
      $('g-c').textContent = fmt(s.coins);
      $('g-t').textContent = dur(s.elapsed);
      $('dry').classList.toggle('on', !!s.dry);
      $('upd').textContent = 'Updated ' + ago(s._t) + (Date.now() - s._t > 120000 ? ' — the bot updates every 20 s while this app is open; if this stays old, the PC or the Web App tab may be off.' : '');
    } else $('st').textContent = 'Waiting for the bot…';
    const row = (e) => `<div class="${esc(e.e || '')}"><time>${new Date(e.t).toLocaleString()}</time>${esc(e.text)}</div>`;
    $('feed').innerHTML = events.length ? events.map(row).join('') : '<p class="muted">No activity yet.</p>';
    $('feedTop').innerHTML = events.length ? events.slice(0, 3).map(row).join('') : '<p class="muted">No activity yet.</p>';
    $('feedN').textContent = events.length ? events.length + ' saved' : '';
  };
  setInterval(() => { render(); if (ctx && !document.hidden) send('hello'); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx) connect(); });

  // ---------- boot ----------
  const s = secretFrom(location.hash) || ls.get('fcr.secret', null);
  if (s) pair(s); else { $('pair').hidden = false; conn('off', 'Not paired'); }
}
