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
      if (m.d.settings) drawSettings(m.d.settings);
      if (m.d.stats) drawStats(m.d.stats);
      if (m.d.promos) drawPromos(m.d.promos);
      if (m.d.blocked) drawBlocked(m.d.blocked);
      if (m.d.players) drawPlayers(m.d.players);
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
  let esRetry = 0, esT = null;
  const openStream = () => {
    clearTimeout(esT);
    if (es) es.close();
    es = new EventSource(RELAY + ctx.up + '/sse' + (lastId ? '?since=' + lastId : ''));
    es.onopen = () => { esRetry = 0; conn('on', 'Connected'); };
    es.onmessage = (e) => { try { take(JSON.parse(e.data)); } catch { /* keepalive */ } };
    es.onerror = () => {
      es.close(); es = null;
      const wait = [3, 8, 20, 45, 90][Math.min(esRetry++, 4)] * 1000;
      conn('off', 'Reconnecting in ' + Math.round(wait / 1000) + 's…');
      esT = setTimeout(() => { if (!document.hidden) backfill().then(openStream); }, wait);
    };
  };
  const connect = async () => {
    if (!ctx) return;
    conn('', 'Connecting…');
    await backfill();
    openStream();
    if (!window.helloAt) window.helloAt = Date.now();
    send('hello');
  };

  // ---------- outgoing ----------
  // ntfy accepts a message as a plain GET (/<topic>/publish?message=…) — the same kind of request as the live
  // stream, which works on iPhone. POST is the fallback.
  let postWorks = null;
  const publish = async (body) => {
    try {
      const r = await fetch(RELAY + ctx.down + '/publish?message=' + encodeURIComponent(body), { cache: 'no-store' });
      if (r.ok || postWorks === false) return r;
    } catch (e) { if (postWorks === false) throw e; }
    const r = await fetch(RELAY + ctx.down, { method: 'POST', body });
    postWorks = r.ok;
    return r;
  };
  // one request at a time, with retries: a burst of taps (or a flaky mobile network) must not lose commands
  let queue = Promise.resolve();
  const post = async (body) => {
    let last;
    for (let i = 0; i < 4; i++) {
      try {
        const r = await publish(body);
        if (r.ok) return;
        last = new Error(r.status === 429 ? 'relay busy (429)' : 'relay ' + r.status);
      } catch (e) { last = e; }
      await new Promise((res) => setTimeout(res, [1500, 4000, 9000][i] || 0));
    }
    throw last;
  };
  // reads and the keep-alive never wait in line and are tried once; a tap gets instant feedback
  const READS = ['hello', 'settings', 'blocked', 'players', 'open', 'stats', 'promos'];
  const send = (cmd, arg) => {
    if (READS.includes(cmd)) return sendNow(cmd, arg, true);
    toast('Sending…');
    return (queue = queue.then(() => sendNow(cmd, arg)).catch(() => {}));
  };
  const relayNote = (ok, why) => { const el = $('relay'); if (el) el.textContent = ok ? '' : 'Relay: ' + why; };
  const sendNow = async (cmd, arg, once) => {
    if (!ctx) return;
    try {
      const body = await FCR.seal(ctx, { t: Date.now(), k: cmd, d: arg ?? null });
      if (once) { const r = await publish(body); if (!r.ok) throw new Error('relay ' + r.status); }
      else await post(body);
      relayNote(true);
      if (!['hello', 'settings', 'blocked', 'players', 'open', 'stats', 'promos'].includes(cmd)) toast('Sent — the bot answers within ~10 seconds');
    } catch (e) { relayNote(false, (e && e.message) || 'network error'); if (!once) toast('Could not reach the relay (' + ((e && e.message) || 'network') + ') — check the internet and try again'); }
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cmd]');
    if (b) { if (b.dataset.cmd === 'stop' && !window.confirmStop) { window.confirmStop = true; toast('Tap Stop again to stop the bot'); setTimeout(() => (window.confirmStop = false), 4000); return; } window.confirmStop = false; send(b.dataset.cmd); if (b.dataset.cmd === 'today' || b.dataset.cmd === 'yesterday') $('report').innerHTML = '<span class="muted">Waiting for the bot…</span>'; }
    const t = e.target.closest('[data-tab]');
    if (t) {
      document.querySelectorAll('nav button').forEach((x) => x.classList.toggle('on', x === t));
      document.querySelectorAll('[data-v]').forEach((s) => (s.hidden = s.dataset.v !== t.dataset.tab));
      if (t.dataset.tab === 'cards') send('open');
      if (t.dataset.tab === 'report') send('stats');
      if (t.dataset.tab === 'settings') { send('settings'); send('promos', {}); send('blocked'); }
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
    $('cards').innerHTML = list.length ? list.map((c) => `<div><span>${esc(c.n)}<small>bought ${fmt(c.b)}${c.l ? ' · listed ' + fmt(c.l) : ''}${c.f ? ' · FUT.GG ' + fmt(c.f) : ''}${c.h != null ? ' · ' + (c.h >= 24 ? Math.floor(c.h / 24) + 'd' : c.h + 'h') : ''}${c.h >= 12 ? ' ⚠️' : ''}</small></span><span class="acts"><button data-drop="${esc(c.id)}" data-name="${esc(c.n)}" data-f="${c.f || ''}" data-l="${c.l || ''}" style="min-height:40px">Price</button><button data-sold="${esc(c.id)}" data-name="${esc(c.n)}" data-l="${c.l || ''}" style="min-height:40px">Sold</button></span></div>`).join('') : '<p class="muted">Nothing open — every card is sold.</p>';
  };
  let boxMode = 'sold';
  $('cards').addEventListener('click', (e) => {
    const d = e.target.closest('[data-drop]');
    if (d) {
      soldFor = d.dataset.drop; boxMode = 'drop';
      $('soldName').textContent = d.dataset.name + ' — list it at:';
      $('soldOk').textContent = 'List at this price';
      $('soldPrice').value = d.dataset.f || d.dataset.l || '';
      $('soldBox').hidden = false; $('soldPrice').focus();
      return;
    }
    const b = e.target.closest('[data-sold]');
    if (!b) return;
    soldFor = b.dataset.sold; boxMode = 'sold';
    $('soldName').textContent = b.dataset.name + ' — sold for?';
    $('soldOk').textContent = 'Report sale';
    $('soldPrice').value = b.dataset.l || '';
    $('soldBox').hidden = false; $('soldPrice').focus();
  });
  const parsePrice = (s) => { const m = String(s).toLowerCase().replace(/[,\s]/g, '').match(/^(\d+(?:\.\d+)?)(k|m)?$/); return m ? Math.round(parseFloat(m[1]) * (m[2] === 'm' ? 1e6 : m[2] === 'k' ? 1e3 : 1)) : null; };
  $('soldOk').onclick = () => { const p = parsePrice($('soldPrice').value); if (!p) return toast('Type the price, e.g. 215000 or 2.15m'); send(boxMode === 'drop' ? 'drop' : 'sold', { id: soldFor, price: p }); $('soldBox').hidden = true; };
  $('soldX').onclick = () => ($('soldBox').hidden = true);

  // ---------- settings ----------
  // [path, label, type, hint]; the bot checks every value again before saving it
  const FORM = [
    ['Search', [
      ['search.minBuyOverride', 'Search from (min Buy Now)', 'num', '0 = use the filter set'],
      ['search.maxBuyOverride', 'Search up to (max Buy Now)', 'num', '0 = use the filter set'],
      ['search.maxPages', 'Max pages per search', 'num'],
    ]],
    ['Buying', [
      ['buy.minPct', 'Min % under market', 'num'],
      ['buy.colors.red.minProfit', '🔴 Min profit (red)', 'num'], ['buy.colors.purple.minProfit', '🟣 Min profit (purple)', 'num'],
      ['buy.colors.orange.minProfit', '🟠 Min profit (orange)', 'num'], ['buy.colors.green.minProfit', '🟢 Min profit (green)', 'num'],
      ['buy.maxPriceAll', 'Max buy price (all colors)', 'num'],
      ['buy.holoMode', 'HOLO cards', 'sel', '', [['base', 'Skip HOLO'], ['all', 'Buy both'], ['holo', 'Only HOLO']]],
      ['buy.crash.enabled', 'Market-crash mode', 'bool'],
    ]],
    ['Run & safety', [
      ['run.searchDelay', 'Wait between searches (sec)', 'range'], ['run.searchesPerCycle', 'Searches per cycle', 'range'],
      ['run.cyclePause', 'Pause between cycles (sec)', 'range'], ['run.hourlyLimit', 'Max searches per hour', 'num'],
      ['run.maxSearches', 'Max searches per run', 'num', '0 = no limit'], ['run.durationMin', 'Run length (min)', 'num', '0 = no limit'],
      ['run.stopAtCoins', 'Stop when coins ≤', 'num', '0 = off'], ['run.breaks.enabled', 'Random longer breaks', 'bool'],
      ['run.schedule.enabled', 'Run hours', 'bool'], ['run.schedule.windows', 'Run hours windows', 'text', 'e.g. 18:00-01:00'],
    ]],
    ['Selling', [
      ['sell.enabled', 'Auto-sell', 'bool'],
      ['sell.mode', 'Sell price', 'sel', '', [['market', 'Market (lowest)'], ['quick', 'Quick'], ['min', 'FUT.GG min'], ['avg', 'FUT.GG average'], ['max', 'FUT.GG max'], ['transferOnly', 'Transfer list only']]],
      ['sell.durationH', 'Listing length', 'sel', '', [[1, '1 hour'], [3, '3 hours'], [6, '6 hours'], [12, '12 hours'], [24, '24 hours'], [72, '3 days']]],
      ['sell.relist', 'Relist unsold', 'bool'], ['sell.neverAtLoss', 'Never sell at a loss', 'bool'], ['sell.tlReserve', 'Keep free transfer-list slots', 'num'],
    ]],
    ['Telegram notifications', [
      ['notify.events.buy', 'Buys', 'bool'], ['notify.events.failed', 'Misses', 'bool'], ['notify.events.sold', 'Sales', 'bool'], ['notify.events.listed', 'Listings', 'bool'],
    ]],
    ['Prices', [['prices.platform', 'Platform', 'sel', '', [['ps5', 'Console'], ['pc', 'PC']]]]],
  ];
  let curSet = null;
  const num = (v) => (Number.isFinite(+v) ? String(v) : '');
  const drawSettings = (st) => {
    curSet = st;
    const v = st.v || {};
    $('speedNow').textContent = st.speed === 'custom' ? 'Custom' : '';
    if (document.activeElement !== $('rMin') && document.activeElement !== $('rMax')) { $('rMin').value = v['search.minBuyOverride'] ? short(v['search.minBuyOverride']) : ''; $('rMax').value = v['search.maxBuyOverride'] ? short(v['search.maxBuyOverride']) : ''; }
    document.querySelectorAll('[data-speed]').forEach((b) => b.classList.toggle('on', b.dataset.speed === st.speed));
    $('presets').innerHTML = (st.presets || []).length ? st.presets.map((p) => `<button data-preset="${esc(p.id)}" data-a="${p.a ? 1 : 0}" class="${p.a ? 'on' : ''}">${esc(p.n || 'Filter')}</button>`).join('') : '<span class="muted">No saved filter sets — the bot uses the filters on its screen.</span>';
    if (document.activeElement && document.activeElement.closest && document.activeElement.closest('#setForm')) return; // don't redraw under the finger
    $('setForm').innerHTML = FORM.map(([g, fields]) => `<h3>${esc(g)}</h3>` + fields.map(([p, l, t, hint, opts]) => {
      const val = v[p];
      let input;
      if (t === 'bool') input = `<button class="sw ${val ? 'on' : ''}" data-p="${p}" data-t="bool"></button>`;
      else if (t === 'sel') input = `<select data-p="${p}" data-t="sel">${opts.map(([o, n]) => `<option value="${esc(o)}" ${String(o) === String(val) ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
      else if (t === 'range') input = `<span class="rg"><input data-p="${p}" data-t="range" data-i="0" inputmode="decimal" value="${num(val && val[0])}"><input data-p="${p}" data-t="range" data-i="1" inputmode="decimal" value="${num(val && val[1])}"></span>`;
      else if (t === 'text') input = `<input data-p="${p}" data-t="text" value="${esc(val ?? '')}" autocapitalize="off">`;
      else input = `<input data-p="${p}" data-t="num" inputmode="decimal" value="${num(val)}">`;
      return `<div class="f"><label>${esc(l)}${hint ? `<small>${esc(hint)}</small>` : ''}</label>${input}</div>`;
    }).join('')).join('');
  };
  const pnum = (x) => { const m = String(x).toLowerCase().replace(/[,\s]/g, '').match(/^(\d+(?:\.\d+)?)(k|m)?$/); return m ? parseFloat(m[1]) * (m[2] === 'm' ? 1e6 : m[2] === 'k' ? 1e3 : 1) : NaN; };
  $('setForm').addEventListener('click', (e) => { const b = e.target.closest('[data-t=bool]'); if (b) { b.classList.toggle('on'); send('set', { p: b.dataset.p, v: b.classList.contains('on') }); } });
  $('setForm').addEventListener('change', (e) => {
    const el = e.target.closest('[data-p]'); if (!el) return;
    const p = el.dataset.p, t = el.dataset.t;
    if (t === 'sel') return send('set', { p, v: el.value });
    if (t === 'text') return send('set', { p, v: el.value });
    if (t === 'range') {
      const [a, b] = [...el.parentElement.querySelectorAll('input')].map((i) => pnum(i.value));
      if (!(a >= 0 && b >= 0)) return toast('Type two numbers');
      return send('set', { p, v: [a, b] });
    }
    const n = pnum(el.value); if (!(n >= 0)) return toast('Type a number, e.g. 25000 or 25k');
    send('set', { p, v: n });
  });
  $('speeds').addEventListener('click', (e) => { const b = e.target.closest('[data-speed]'); if (b) send('speed', b.dataset.speed); });
  $('presets').addEventListener('click', (e) => { const b = e.target.closest('[data-preset]'); if (b) send('preset', { id: b.dataset.preset, a: b.dataset.a !== '1' }); });
  $('reloadSet').onclick = () => { send('settings'); send('promos', { q: $('prQ').value }); send('blocked'); };
  // players
  const drawBlocked = (list) => { $('blocked').innerHTML = list.length ? list.map((p) => `<div><span>${esc(p.n)}</span><button data-unblock="${esc(p.id)}" data-n="${esc(p.n)}" style="min-height:38px">Unblock</button></div>`).join('') : '<span class="muted">Nobody is blocked.</span>'; };
  const drawPlayers = (list) => { $('pres').innerHTML = list.length ? list.map((p) => `<div><span>${esc(p.n)} ${p.r || ''}<small>${esc(p.pr || '')}${p.p ? ' · ' + fmt(p.p) : ''}</small></span>${p.x ? '<span class="muted">blocked</span>' : `<button data-block="${esc(p.id)}" data-n="${esc(p.n + (p.r ? ' ' + p.r : ''))}" style="min-height:38px">Block</button>`}</div>`).join('') : '<span class="muted">No card with that name in what the bot has seen yet.</span>'; };
  let pqT = null;
  $('pq').addEventListener('input', () => { clearTimeout(pqT); const q = $('pq').value.trim(); if (q.length < 2) { $('pres').innerHTML = ''; return; } pqT = setTimeout(() => { $('pres').innerHTML = '<span class="muted">Searching…</span>'; send('players', q); }, 700); });
  $('pres').addEventListener('click', (e) => { const b = e.target.closest('[data-block]'); if (b) { send('block', { id: b.dataset.block, n: b.dataset.n }); b.replaceWith(Object.assign(document.createElement('span'), { className: 'muted', textContent: 'blocked' })); } });
  $('blocked').addEventListener('click', (e) => { const b = e.target.closest('[data-unblock]'); if (b) send('unblock', { id: b.dataset.unblock, n: b.dataset.n }); });

  // ---------- coin range ----------
  const pr = (x) => { x = String(x || '').trim(); if (!x) return 0; const n = pnum(x); return Number.isFinite(n) ? Math.round(n) : NaN; };
  $('rChips').addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (!b) return; const [a, z] = b.dataset.r.split('-').map(Number); $('rMin').value = a ? short(a) : ''; $('rMax').value = z ? short(z) : ''; });
  $('rSave').onclick = async () => {
    const a = pr($('rMin').value), z = pr($('rMax').value);
    if (!(a >= 0) || !(z >= 0)) return toast('Type prices like 20000, 20k or 1.5m');
    if (a && z && a >= z) return toast('"From" must be lower than "To"');
    send('set', { p: 'search.minBuyOverride', v: a }); setTimeout(() => send('set', { p: 'search.maxBuyOverride', v: z }), 400);
  };
  // ---------- promos ----------
  let promoState = null;
  const drawPromos = (p) => {
    promoState = p;
    $('prOn').classList.toggle('on', p.on); $('prRot').classList.toggle('on', p.rot);
    $('prNote').textContent = p.on ? (p.sel.length ? 'On — the bot searches only these ' + p.sel.length + ' promo' + (p.sel.length > 1 ? 's' : '') + (p.rot ? ', one per cycle.' : ' together.') : 'On, but nothing picked — pick below.') : 'Off — the bot uses the Rarity of the filter set. Pick promos and switch on.';
    $('prSel').innerHTML = p.sel.length ? p.sel.map(([id, n]) => `<button class="on" data-pdel="${esc(id)}">${esc(n)} ✕</button>`).join('') + (p.sel.length > 1 ? '<button data-pclear="1">Clear all</button>' : '') : '<span class="muted">No promo picked.</span>';
    $('prList').innerHTML = p.list.length ? p.list.map(([id, n]) => `<button data-padd="${esc(id)}">+ ${esc(n)}</button>`).join('') : '<span class="muted">' + (p.total ? 'No promo matches.' : 'The bot has not loaded the promo list yet.') + '</span>';
  };
  const pq = () => ({ q: $('prQ').value });
  $('prOn').onclick = () => { if (promoState) send('promoSet', { ...pq(), on: !promoState.on }); };
  $('prRot').onclick = () => { if (promoState) send('promoSet', { ...pq(), rot: !promoState.rot }); };
  $('prSel').addEventListener('click', (e) => { const b = e.target.closest('[data-pdel]'); if (b) { b.remove(); send('promoSet', { ...pq(), del: b.dataset.pdel }); } if (e.target.closest('[data-pclear]')) send('promoSet', { ...pq(), clear: true }); });
  $('prList').addEventListener('click', (e) => { const b = e.target.closest('[data-padd]'); if (b) { b.disabled = true; b.textContent = '✓ ' + b.textContent.slice(2); send('promoSet', { ...pq(), add: b.dataset.padd }); } });
  let prT = null;
  $('prQ').addEventListener('input', () => { clearTimeout(prT); prT = setTimeout(() => send('promos', pq()), 700); });

  // ---------- EA Web App on the phone ----------
  const EA_URL = 'https://www.ea.com/ea-sports-fc/ultimate-team/web-app/';
  $('openEa').onclick = () => {
    const running = lastStatus && lastStatus.status === 'running' && Date.now() - lastStatus._t < 180000;
    if (running && !window.eaSure) { window.eaSure = true; $('openEa').textContent = 'The bot is running — tap again to open anyway'; setTimeout(() => { window.eaSure = false; $('openEa').textContent = 'Open the Web App on this phone'; }, 5000); return; }
    window.eaSure = false;
    window.open(EA_URL, '_blank') || (location.href = EA_URL);
  };

  // ---------- stats ----------
  const short = (n) => { const a = Math.abs(n); return (n < 0 ? '−' : '') + (a >= 1e6 ? (a / 1e6).toFixed(2).replace(/\.?0+$/, '') + 'M' : a >= 1e3 ? Math.round(a / 1e3) + 'K' : String(Math.round(a))); };
  const drawStats = (st) => {
    const days = st.days || [];
    const max = Math.max(1, ...days.map((d) => Math.abs(d[4])));
    const dn = (k) => new Date(k + 'T12:00').toLocaleDateString('en-GB', { weekday: 'short' });
    $('bars').innerHTML = days.length ? days.map((d) => `<div class="bar"><span>${dn(d[0])}</span><span><i class="${d[4] < 0 ? 'neg' : ''}" style="width:${Math.round((Math.abs(d[4]) / max) * 100)}%"></i></span><b>${d[4] ? (d[4] > 0 ? '+' : '') + short(d[4]) : '—'}</b></div>`).join('') : '<span class="muted">No data yet.</span>';
    const sum = (i) => days.reduce((t, d) => t + d[i], 0);
    const pva = st.pva;
    $('tot').innerHTML = `<div><span>Real profit (7d)</span><b>${sgn(sum(4))}</b></div><div><span>Bought / sold (7d)</span><b>${sum(1)} / ${sum(2)}</b></div>` +
      `<div><span>Real vs expected</span><b>${pva && pva.acc != null ? Math.round(pva.acc * 100) + '%' : '—'}</b></div>`;
    const f = st.fn;
    $('fn').innerHTML = f ? [['Searches', f.s], ['Results seen', f.r], ['Deals found', f.d], ['Buy tries', f.t], ['Bought', f.b + (f.dry ? ' (🧪 ' + f.dry + ')' : '')], ['Someone was faster', f.l + (f.lm ? ' · median ' + f.lm + 'ms' : '')], ['Other buy errors', f.e]]
      .map(([a, b]) => `<div><span>${a}</span><b>${esc(b ?? '—')}</b></div>`).join('') +
      (f.sk && f.sk.length ? '<div style="display:block"><span class="muted">Skipped deals: </span>' + f.sk.map(([k, v]) => esc(k) + ' ' + v).join(' · ') + '</div>' : '') +
      (f.why ? `<p style="margin:10px 0 0">💡 ${esc(f.why)}</p>` : '') : '<span class="muted">No run yet.</span>';
  };
  $('reloadStats').onclick = () => send('stats');
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-limit]'); if (b) send('limit', b.dataset.limit); });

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
      const la = s.limitAsk && Date.now() - s._t < 120000 ? s.limitAsk : null;
      $('limitAsk').hidden = !la;
      if (la) $('limitTxt').textContent = la.n + ' searches in the last hour (limit ' + la.lim + '). Waiting frees up ' + (la.until > Date.now() ? 'in ~' + Math.ceil((la.until - Date.now()) / 60000) + ' min' : 'soon') + '.';
      $('upd').textContent = 'Updated ' + ago(s._t) + (Date.now() - s._t > 120000 ? ' — the bot updates every 20 s while this app is open; if this stays old, the PC or the Web App tab may be off.' : '');
    } else $('st').textContent = 'Waiting for the bot…';
    const helloAge = Date.now() - (window.helloAt || Date.now());
    const silent = (!s || Date.now() - s._t > 180000) && helloAge > 45000;
    $('offline').hidden = !silent;
    if (silent) $('offline').innerHTML = '⚠️ <b>The bot is not answering</b>' + (s ? ' — last update ' + ago(s._t) : '') + '.<br><span class="muted">The PC may be off or asleep, the Web App tab closed or logged out, or the bot needs an update (⟳ in Opera).</span>';
    const row = (e) => `<div class="${esc(e.e || '')}"><time>${new Date(e.t).toLocaleString()}</time>${esc(e.text)}</div>`;
    $('feed').innerHTML = events.length ? events.map(row).join('') : '<p class="muted">No activity yet.</p>';
    $('feedTop').innerHTML = events.length ? events.slice(0, 3).map(row).join('') : '<p class="muted">No activity yet.</p>';
    $('feedN').textContent = events.length ? events.length + ' saved' : '';
  };
  setInterval(() => { if (ctx && !document.hidden) send('hello'); }, 60000);
  setInterval(render, 10000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx) connect(); });

  // ---------- boot ----------
  const s = secretFrom(location.hash) || ls.get('fcr.secret', null);
  if (s) pair(s); else { $('pair').hidden = false; conn('off', 'Not paired'); }
}
