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

  let schema = ls.get('mr.schema', null), edits = {}, bsTab = null, shot = null, ctx = null, es = null, st = ls.get('mr.status', null), events = ls.get('mr.events', []);
  const toast = (t) => { const el = $('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 3200); };
  const conn = (c, t) => { $('dot').className = 'dot ' + (c || ''); $('conn').textContent = t; };

  // ---------- pairing ----------
  const secretFrom = (s) => { const m = String(s || '').match(/[#&?]k=([A-Za-z0-9_-]{16,64})/) || String(s || '').match(/^([A-Za-z0-9_-]{16,64})$/); return m ? m[1] : null; };
  const dbFrom = (s) => { const m = String(s || '').match(/[#&?]db=([^&]+)/); if (!m) return null; const u = decodeURIComponent(m[1]).replace(/\/+$/, ''); return /^https:\/\/[a-z0-9.-]+\.(firebasedatabase\.app|firebaseio\.com)$/.test(u) ? u : null; };
  let DB = '';
  const pair = async (secret, db) => {
    ls.set('mr.secret', secret); ls.set('mr.db', db); DB = db;
    history.replaceState(null, '', '#k=' + secret + '&db=' + encodeURIComponent(db)); // the home-screen icon keeps both
    ctx = await MRC.derive(secret);
    $('pair').hidden = true; $('app').hidden = false; $('nav').hidden = false;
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
      if (!events.some((e) => e.t === m.t) && Date.now() - m.t < 90000 && m.d.e === 'deal' && /^.?\S*\s*(Bought|Sold)/u.test(m.d.text || '') && typeof dealBanner === 'function') dealBanner({ t: m.t, e: m.d.e, text: m.d.text, img: m.d.img || null });
      if (!events.some((e) => e.t === m.t)) { events.unshift({ t: m.t, e: m.d.e, text: m.d.text, img: m.d.img || null }); events = events.sort((x, y) => y.t - x.t).slice(0, 120); ls.set('mr.events', events); }
    } else if (m.k === 'ack' && Date.now() - m.t < 120000) { if (m.d.text) { toast(m.d.text); if (/^🔑 PC got it|^⚠️|^🔐 Sent to EA/.test(m.d.text) && typeof siPending !== 'undefined') { siPending = 0; if ($('siTx')) $('siTx').textContent = m.d.text; } } if (m.d.tail) $('tail').textContent = m.d.tail.join('\n') || '(empty)'; if (m.d.runs) drawRuns(m.d.runs); if (m.d.deals) { drawDeals(m.d.deals); drawDov(); }
        if (m.d.report) drawReport(m.d.report);
        if (m.d.ps5) drawP5(m.d.ps5); if (m.d.more) onMore(m.d.more); if (m.d.days) { ls.set('mr.days', m.d.days); window.mrSpark && window.mrSpark(); } if (m.d.pile) drawPile(m.d.pile, m.d.sales || []); if (m.d.fresh) { $('fresh').style.display = ''; $('fresh').textContent = m.d.fresh.text.join('\n'); } }
    else if (m.k === 'schema') { if (!schema || m.t >= schema.t) { schema = { t: m.t, fields: m.d.fields || [] }; ls.set('mr.schema', schema); drawSettings(); } }
    else if (m.k === 'shot') { if (!shot || m.t >= shot.t) { shot = { t: m.t, img: m.d.img }; drawShot(); } }
  };
  const takeUp = async (key, val) => { if (seenKeys.has(key)) return; seenKeys.add(key); await take(await MRC.open(ctx, val)); };
  const onPut = async (path, data) => {
    if (path === '/schema') { if (data) await take(await MRC.open(ctx, data)); }
    else if (path === '/shot') { if (data) await take(await MRC.open(ctx, data)); }
    else if (path === '/') { if (data && data.status) await take(await MRC.open(ctx, data.status)); if (data && data.shot) await take(await MRC.open(ctx, data.shot)); if (data && data.schema) await take(await MRC.open(ctx, data.schema)); for (const k of Object.keys((data && data.up) || {}).sort()) await takeUp(k, data.up[k]); }
    else if (path === '/status') { if (data) await take(await MRC.open(ctx, data)); }
    else if (path === '/up') { for (const k of Object.keys(data || {}).sort()) await takeUp(k, data[k]); }
    else if (path.startsWith('/up/')) { if (data) await takeUp(path.slice(4), data); }
    render();
  };
  // live stream of /r/<room>. iOS freezes it when the app is in the background without closing it,
  // so a watchdog reopens it when no event or keep-alive (Firebase sends one every ~30 s) arrived for 45 s.
  let retry = 0, rT = null, lastBeat = 0;
  const stream = () => {
    clearTimeout(rT); if (es) { try { es.close(); } catch { /* ignore */ } } es = null;
    lastBeat = Date.now();
    es = new EventSource(room() + '.json');
    es.onopen = () => { retry = 0; lastBeat = Date.now(); conn('on', 'Connected'); };
    const beat = () => { lastBeat = Date.now(); if ($('conn').textContent !== 'Connected') conn('on', 'Connected'); };
    const handler = (e) => { beat(); try { const j = JSON.parse(e.data); if (j) onPut(j.path, j.data); } catch { /* skip */ } };
    es.addEventListener('put', handler);
    es.addEventListener('patch', (e) => { beat(); try { const j = JSON.parse(e.data); for (const k of Object.keys(j.data || {})) onPut((j.path === '/' ? '' : j.path) + '/' + k, j.data[k]); } catch { /* skip */ } });
    es.addEventListener('keep-alive', beat);
    es.addEventListener('cancel', () => { conn('off', 'Database refused (Rules?)'); });
    es.onerror = () => { try { es.close(); } catch { /* ignore */ } es = null; const w = [2, 5, 10, 20, 40][Math.min(retry++, 4)] * 1000; conn('off', 'Reconnecting…'); rT = setTimeout(() => { if (!document.hidden) stream(); }, w); };
  };
  const revive = () => { if (!ctx || document.hidden) return; stream(); send('hello'); };
  setInterval(() => { if (ctx && !document.hidden && Date.now() - lastBeat > 45000) { conn('off', 'Reconnecting…'); revive(); } }, 10000);
  window.addEventListener('pageshow', revive);
  window.addEventListener('online', revive);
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
  const twoTap = (key, msg, el) => { document.querySelectorAll('.armed').forEach((x) => x.classList.remove('armed')); if (armed === key) { armed = null; return true; } armed = key; if (el) el.classList.add('armed'); toast(msg); setTimeout(() => { if (armed === key) { armed = null; if (el) el.classList.remove('armed'); } }, 4000); return false; };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cmd]');
    if (b) { const c = b.dataset.cmd; if ((c === 'stop' || c === 'reset') && !twoTap(c, 'Tap again to ' + c, b)) return; send(c); }
    const tb = e.target.closest('[data-tab]'); if (tb) showTab(tb.dataset.tab);
    const ps = e.target.closest('[data-preset]');
    if (ps) { if (st && (st.running || st.paused)) return toast('Stop the bot first — presets load only while stopped'); if (!twoTap('ps' + ps.dataset.preset, 'Tap again to load preset "' + ps.dataset.preset + '"', ps)) return; send('preset', { name: ps.dataset.preset }); if (ps.closest('#presetsLive')) setTimeout(() => { $('presetPick').hidden = true; $('presetTile').classList.remove('open'); }, 1200); }
    const p = e.target.closest('[data-prof]');
    if (p) { if (st && (st.running || st.paused)) return toast('Stop the bot first — profiles change only while stopped'); if (!twoTap('p' + p.dataset.prof, 'Tap again to switch to ' + p.querySelector('.n').textContent, p)) return; send('profile', { key: p.dataset.prof }); }
  });
  const num = (v) => { const s = String(v).trim().toUpperCase().replace(/,/g, ''); const m = s.match(/^([\d.]+)\s*([KM]?)$/); return m ? Math.round(+m[1] * (m[2] === 'M' ? 1e6 : m[2] === 'K' ? 1e3 : 1)) : NaN; };
  // edit the Buy Now range right from Live
  $('presetTile').onclick = () => { const p = $('presetPick'), o = p.hidden; p.hidden = !o; $('presetTile').classList.toggle('open', o); if (o && st && (st.running || st.paused)) toast('The bot is running — stop it to load another preset'); };
  $('rangeTile').onclick = () => {
    if (st && (st.running || st.paused)) return toast('Stop the bot first — the range can only be changed while it is stopped');
    const ed = $('rangeEd'); ed.hidden = !ed.hidden; if (ed.hidden) return;
    if (st && st.range) { $('lrMin').value = fmt(st.range[0]); $('lrMax').value = fmt(st.range[1]); }
    $('lrMin').focus();
  };
  $('lrX').onclick = () => ($('rangeEd').hidden = true);
  $('lrBal').onclick = () => { const c = st && (st.coinsReal || st.coins); if (c) $('lrMax').value = fmt(c); };
  $('lrSet').onclick = () => { const a = num($('lrMin').value), b = num($('lrMax').value); if (!(a >= 0 && b > a)) return toast('Max must be bigger than min'); if (st && st.coinsReal && b > st.coinsReal) toast('Note: max is above your balance (' + fmt(st.coinsReal) + ')'); send('range', { min: a, max: b }); $('rangeEd').hidden = true; };
  $('rStd').onclick = () => { $('rMin').value = '850,000'; if (st && st.coins) $('rMax').value = fmt(st.coins); };
  $('rSet').onclick = () => { const a = num($('rMin').value), b = num($('rMax').value); if (!(a >= 0 && b > a)) return toast('Enter min and max (e.g. 850K and 10.3M)'); send('range', { min: a, max: b }); };
  const chSend = (on, extra) => { const a = num($('chMin').value), b = num($('chMax').value), c = num($('chDay').value || '3'), cl = num($('chCool').value || '30'); if (!(b > a)) return toast('Max must be bigger than min'); send('chain', Object.assign({ on, min: a, max: b, perDay: c, coolMin: cl }, extra || {})); };
  $('chOn').onclick = () => { const on = $('chOn').getAttribute('aria-checked') !== 'true'; $('chOn').setAttribute('aria-checked', on); chSend(on); };
  $('chSave').onclick = () => chSend($('chOn').getAttribute('aria-checked') === 'true');
  $('chCancel').onclick = () => chSend($('chOn').getAttribute('aria-checked') === 'true', { cancel: true });
  $('rcOn').onclick = () => { const on = $('rcOn').getAttribute('aria-checked') !== 'true'; $('rcOn').setAttribute('aria-checked', on); send('resumeCoins', { on }); };
  const limSend = (on) => { const v = num($('limSph').value || '300'); if (!(v >= 60)) return toast('At least 60 searches/hour'); send('limit', { on, sph: v }); };
  $('limOn').onclick = () => { const on = $('limOn').getAttribute('aria-checked') !== 'true'; $('limOn').setAttribute('aria-checked', on); limSend(on); };
  $('limSave').onclick = () => limSend($('limOn').getAttribute('aria-checked') === 'true');
  $('sbSet').onclick = () => { const v = num($('sb').value || '0'); if (!(v >= 0)) return toast('Enter a number, 0 = off'); send('stopBelow', { value: v }); };
  const drawShot = () => { if (!shot) return; $('shotBox').innerHTML = `<img class="shot" src="${shot.img}" alt="PC screen"><div class="small" style="margin-top:6px">${ago(shot.t)} · tap to enlarge</div>`; $('shotBox').querySelector('img').onclick = () => { $('viewImg').src = shot.img; $('viewer').hidden = false; }; };
  $('viewer').onclick = () => ($('viewer').hidden = true);
  $('shotBtn').onclick = () => { $('shotBox').innerHTML = '<span class="small">📸 Capturing… (the Web App tab must be the visible tab on the PC)</span>'; send('shot', null, true); };
  const REASON = { you: ['Stopped by you', 'ok'], timer: ['Cycle timer', 'ok'], coins: ['Low balance', ''], captcha: ['CAPTCHA', 'bad'], server: ['Server error', 'bad'], duration: ['Duration end', 'ok'], self: ['Stopped itself', 'bad'] };
  const PNAME = Object.fromEntries(PROFILES.map(([k, n]) => [k, n]));
  const drawRuns = (runs) => {
    drawChart(runs);
    if (!runs.length) { $('runs').innerHTML = '<div class="empty">No runs recorded yet.</div>'; return; }
    $('runs').innerHTML = runs.slice().reverse().map((r) => { const [rt, cls] = REASON[r.reason] || [r.reason, '']; const d = r.coinsDelta;
      return `<div class="run"><div class="h"><span>${new Date(r.start || r.end).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · ${r.min} min</span><span class="tag ${cls}">${rt}</span></div>
      <div class="m">${fmt(r.searches)} searches${r.sph ? ' · ' + r.sph + '/h' : ''} · ${r.deals ?? 0} deals${d != null ? ` · <span class="${d >= 0 ? 'pos' : 'neg'}">${d >= 0 ? '+' : ''}${fmt(d)}</span>` : ''}${r.profile ? ' · ' + esc(PNAME[r.profile] || r.profile) : ''}</div></div>`; }).join('');
  };
  // soft-ban analysis from the run history: at what searches/hour and after how long do runs get stopped by EA?
  function drawBans(runs) {
    const R = runs.filter((r) => r.min >= 3 && r.reason !== 'duration' || ['captcha', 'server', 'self'].includes(r.reason));
    const bad = (r) => ['captcha', 'server', 'self'].includes(r.reason);
    if (R.length < 8) { $('banBox').innerHTML = `<div class="rec">🔬 Soft-ban analysis needs at least 8 runs — ${R.length} so far. Keep running with different presets; each run is recorded automatically.</div>`; return; }
    const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '—');
    const avg = (a, k) => (a.length ? Math.round(a.reduce((t, r) => t + (r[k] || 0), 0) / a.length) : null);
    const B = R.filter(bad), G = R.filter((r) => !bad(r));
    const sphB = [[0, 250, '< 250'], [250, 300, '250–299'], [300, 350, '300–349'], [350, 1e9, '350+']];
    const minB = [[0, 30, '< 30 min'], [30, 45, '30–44 min'], [45, 60, '45–59 min'], [60, 1e9, '60+ min']];
    const rowsSph = sphB.map(([a, b, l]) => { const x = R.filter((r) => r.sph >= a && r.sph < b); return [l, x.length, x.filter(bad).length]; }).filter((r) => r[1]);
    const rowsMin = minB.map(([a, b, l]) => { const x = B.filter((r) => r.min >= a && r.min < b); return [l, x.length]; });
    const byProf = {}; for (const r of R) { const k = r.profile || 'unknown'; (byProf[k] = byProf[k] || [0, 0, 0])[0]++; if (bad(r)) byProf[k][1]++; byProf[k][2] += r.sph || 0; }
    // recommendation: highest searches/hour band with a ban rate of 20% or less
    let safe = null; for (const [l, n, b] of rowsSph) if (n >= 2 && b / n <= 0.2) safe = l;
    const banMinAvg = avg(B, 'min'), tight = B.length >= 3 && B.filter((r) => Math.abs(r.min - banMinAvg) <= 6).length / B.length >= 0.7;
    let rec = '';
    if (safe) rec += `✅ Runs at <b>${safe}</b> searches/hour got stopped ${pct(rowsSph.find((r) => r[0] === safe)[2], rowsSph.find((r) => r[0] === safe)[1])} of the time — the fastest band that stayed safe. `;
    if (avg(B, 'sph') && avg(G, 'sph')) rec += `Stopped runs averaged <b>${avg(B, 'sph')}/h</b>, clean runs <b>${avg(G, 'sph')}/h</b>. `;
    if (tight) rec += `Bans cluster around <b>${banMinAvg} min</b> — try runs of ~${Math.max(20, banMinAvg - 10)} min with a rest (Smart cycles).`;
    else if (B.length) rec += `Bans don't cluster at one run length, so speed matters more than time.`;
    $('banBox').innerHTML = `<div class="label grp" style="margin-top:6px">🔬 Soft-ban analysis · ${R.length} runs · ${B.length} stopped by EA (${pct(B.length, R.length)})</div>
      <table class="bt"><tr><th>Searches/h</th><th>Runs</th><th>Stopped</th></tr>${rowsSph.map(([l, n, b]) => `<tr><td>${l}</td><td>${n}</td><td class="${b / n > 0.3 ? 'neg' : ''}">${b} (${pct(b, n)})</td></tr>`).join('')}</table>
      <table class="bt"><tr><th>Stopped after</th><th>Runs</th></tr>${rowsMin.map(([l, n]) => `<tr><td>${l}</td><td>${n}</td></tr>`).join('')}</table>
      <table class="bt"><tr><th>Preset / profile</th><th>Runs</th><th>Stopped</th><th>Avg /h</th></tr>${Object.entries(byProf).map(([k, [n, b, sp]]) => `<tr><td>${esc(PNAME[k] || k)}</td><td>${n}</td><td>${b} (${pct(b, n)})</td><td>${Math.round(sp / n) || '—'}</td></tr>`).join('')}</table>
      ${rec ? `<div class="rec">${rec}</div>` : ''}<p class="small" style="margin-top:6px">"Stopped" = CAPTCHA, server error, or stopped by itself. A pattern, not proof — more runs make it more reliable.</p>`;
  }
  function drawChart(runs) {
    drawBans(runs);
    const R = runs.slice(-20); if (!R.length) { $('runChart').innerHTML = ''; return; }
    const W = 340, H = 150, P = 24, bw = (W - P) / R.length, maxM = Math.max(60, ...R.map((r) => r.min || 0));
    const bars = R.map((r, i) => { const h = ((r.min || 0) / maxM) * (H - P - 10), x = P + i * bw + 2, y = H - P - h; const bad = ['captcha', 'server', 'self'].includes(r.reason);
      return `<rect class="gb" style="animation-delay:${(i * 0.03).toFixed(2)}s" x="${x}" y="${y}" width="${Math.max(3, bw - 4)}" height="${h}" rx="3" fill="${bad ? '#ef5350' : '#00adb5'}"><title>${r.min} min · ${r.sph || '?'}/h · ${r.reason}</title></rect>${r.sph ? `<text x="${x + (bw - 4) / 2}" y="${y - 3}" font-size="8" text-anchor="middle" fill="#9aa8b8">${r.sph}</text>` : ''}`; }).join('');
    const y45 = H - P - (45 / maxM) * (H - P - 10);
    $('runChart').innerHTML = `<svg class="chart" viewBox="0 0 ${W} ${H}"><line x1="${P}" x2="${W}" y1="${y45}" y2="${y45}" stroke="#f5c84c" stroke-dasharray="4 3"/><text x="0" y="${y45 + 3}" font-size="9" fill="#f5c84c">45m</text>${bars}<text x="${P}" y="${H - 6}" font-size="9" fill="#9aa8b8">Last ${R.length} runs · bar = minutes, number = searches/h · red = stopped by CAPTCHA/error</text></svg>`;
  }
  const skel = (n) => '<div class="skl">' + '<div class="skr"><i></i><b></b></div>'.repeat(n) + '</div>';
  $('runsBtn').onclick = () => { $('runs').innerHTML = skel(4); send('runs', null, true); };
  $('cycOn').onclick = () => { const on = $('cycOn').getAttribute('aria-checked') !== 'true'; $('cycOn').setAttribute('aria-checked', on); cycDirty = true; };
  let cycDirty = false;
  ['cRun', 'cRest', 'cMax'].forEach((id) => ($(id).oninput = () => (cycDirty = true)));
  $('cycSave').onclick = () => { cycDirty = false; send('cycle', { on: $('cycOn').getAttribute('aria-checked') === 'true', runMin: +$('cRun').value, restMin: +$('cRest').value, max: +$('cMax').value }); };
  const doOpen = (el) => { if (st && (st.running || st.paused)) return toast('The bot is running — not reloading the Web App'); if (!twoTap('open', st && st.noTab ? 'Tap again to open the Web App on the PC' : 'Tap again to reload the Web App on the PC', el)) return; send('open'); };
  const doLogin = (el) => { if (!twoTap('login', 'Tap again to log in — this kicks FC out on the console/phone', el)) return; send('login'); };
  $('openBtn').onclick = (e) => doOpen(e.currentTarget);
  let siPending = 0;
  $('siEmail').value = ls.get('mr.email', '');
  $('siBtn').onclick = () => {
    const email = $('siEmail').value.trim(), password = $('siPass').value;
    if (!password) return toast('Enter the password');
    if (email) ls.set('mr.email', email); // the email is kept on this phone for next time; the password never is
    send('signin', { email, password }); $('siPass').value = '';
    siPending = Date.now(); $('siTx').textContent = '⏳ Sending to the PC…';
    setTimeout(() => { if (siPending && Date.now() - siPending >= 19000) { siPending = 0; $('siTx').textContent = '⚠️ The PC did not answer in 20 s. Is Chrome open on the EA sign-in page? Tap ↻ and try again.'; toast('The PC did not answer — is the EA sign-in page open in Chrome?'); } }, 20000);
  };
  $('siCodeBtn').onclick = () => { const code = $('siCodeIn').value.trim(); if (!code) return toast('Enter the code'); send('code', { code }); $('siCodeIn').value = ''; };
  $('siSend').onclick = () => send('sendcode');
  $('f5Btn').onclick = (e) => {
    const running = st && (st.running || st.paused);
    if (!twoTap('f5', running ? 'The bot is RUNNING — F5 stops it. Tap again to refresh anyway' : 'Tap again to refresh (F5) the Web App on the PC', e.currentTarget)) return;
    send('reload', running ? { force: true } : null);
  };
  $('loginBtn').onclick = (e) => doLogin(e.currentTarget);
  $('waBtn').onclick = (e) => (st && st.noTab ? doOpen(e.currentTarget) : doLogin(e.currentTarget));

  // ---------- Bot settings editor ----------
  const fieldInput = (f) => {
    const v = f.key in edits ? edits[f.key] : f.value, id = 'f_' + btoa(unescape(encodeURIComponent(f.key))).replace(/[^a-z0-9]/gi, '');
    if (f.secret) return `<input value="${esc(f.value || '—')}" disabled>`;
    if (f.type === 'bool') return `<button class="switch" role="switch" aria-checked="${!!v}" data-fk="${esc(f.key)}"><i></i></button>`;
    if (f.type === 'choice') return `<select data-fk="${esc(f.key)}">${f.options.map((o) => `<option${o === v ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    return `<input data-fk="${esc(f.key)}" value="${esc(v)}" autocapitalize="none" autocorrect="off" ${/^[\d,.\s]*$/.test(String(f.value)) ? 'inputmode="numeric"' : ''}>`;
  };
  function drawSettings() {
    if (!schema || !schema.fields.length) return;
    const tabs = [...new Set(schema.fields.map((f) => f.tab))];
    if (!bsTab || !tabs.includes(bsTab)) bsTab = tabs[0];
    $('bsTabs').innerHTML = tabs.map((t) => `<button class="seg${t === bsTab ? ' on' : ''}" data-bstab="${esc(t)}">${esc(t)}</button>`).join('');
    $('bsMeta').textContent = 'Read ' + ago(schema.t) + ' · exactly as in the bot\'s Settings';
    const qy = ($('bsFind') && $('bsFind').value || '').trim().toLowerCase();
    const fs = qy ? schema.fields.filter((f) => (f.label + ' ' + f.group + ' ' + (f.help || '')).toLowerCase().includes(qy)) : schema.fields.filter((f) => f.tab === bsTab);
    const groups = []; for (const f of fs) { const g = f.group || ''; let G = groups.find((x) => x.g === g); if (!G) groups.push((G = { g, list: [] })); G.list.push(f); }
    $('bsBody').innerHTML = groups.map((G) => `<section class="card" style="margin-bottom:12px">${G.g ? `<div class="label grp">${esc(G.g)}</div>` : ''}${G.list.map((f) => {
      const show = f.label !== G.g || f.type !== 'choice' ? f.label : '';
      return `<div class="fld2${f.type === 'bool' ? ' row2' : ''}${f.key in edits ? ' dirty' : ''}"><div style="min-width:0"><div class="l">${esc(show || f.label)}</div>${f.help ? `<div class="h">${esc(f.help)}</div>` : ''}</div><div class="c">${fieldInput(f)}</div></div>`; }).join('')}</section>`).join('');
    const n = Object.keys(edits).length; $('bsBar').hidden = !n || botSub !== 's'; $('bsCount').textContent = n + ' change' + (n === 1 ? '' : 's');
  }
  const setEdit = (key, val) => { const f = schema.fields.find((x) => x.key === key); if (!f) return; if (String(val) === String(f.value)) delete edits[key]; else edits[key] = val; drawSettings(); };
  $('bsBody').addEventListener('click', (e) => { const sw = e.target.closest('.switch[data-fk]'); if (sw) setEdit(sw.dataset.fk, sw.getAttribute('aria-checked') !== 'true'); });
  $('bsBody').addEventListener('change', (e) => { const el = e.target.closest('[data-fk]'); if (el && el.tagName !== 'BUTTON') setEdit(el.dataset.fk, el.value); });
  $('bsTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-bstab]'); if (b) { bsTab = b.dataset.bstab; drawSettings(); } });
  $('bsRead').onclick = () => { send('schema', null, true); toast('Reading the bot\'s settings…'); };
  $('bsUndo').onclick = () => { edits = {}; drawSettings(); };
  $('bsSave').onclick = (e) => {
    if (st && (st.running || st.paused)) return toast('Stop the bot first — settings change only while it is stopped');
    const changes = Object.entries(edits).map(([key, value]) => ({ key, value }));
    if (!twoTap('bssave', 'Tap again to save ' + changes.length + ' change' + (changes.length === 1 ? '' : 's') + ' in the bot', e.currentTarget)) return;
    send('settings', { changes }); edits = {}; drawSettings();
  };
  // ---------- deals / freshness / log controls ----------
  let dealsData = ls.get('mr.deals', null), dealFilter = 'all';
  const ST = (x) => (/WON/i.test(x) ? 'won' : /LOST/i.test(x) ? 'lost' : 'other');
  // search ignores case and accents (Kaká = kaka)
  const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  setTimeout(() => { const fs = $('fSearch'), ds = $('dSearch'); if (fs) fs.addEventListener('input', () => render()); if (ds) ds.addEventListener('input', () => drawDeals()); }, 0);
  const drawDeals = (dl) => {
    if (dl) { dealsData = dl; ls.set('mr.deals', dl); }
    if (!dealsData) return;
    const rows = dealsData.rows || [];
    const won = rows.filter((r) => ST(r.status) === 'won');
    const sum = (a, k) => a.reduce((t, r) => t + (r[k] || 0), 0);
    const dq = norm(($('dSearch') || {}).value), list = rows.filter((r) => (dealFilter === 'all' || ST(r.status) === dealFilter) && (!dq || norm(r.name).includes(dq)));
    $('dealsList').innerHTML = `<div class="dstats"><div><b>${won.length}</b><span>bought</span></div><div><b>${fmt(sum(won, 'buy'))}</b><span>spent</span></div><div><b class="pos">+${fmt(sum(won, 'profit'))}</b><span>potential</span></div></div>
      <div class="segs" style="margin:10px 0 12px">${[['all', 'All ' + rows.length], ['won', 'Won ' + won.length], ['lost', 'Lost ' + rows.filter((r) => ST(r.status) === 'lost').length], ['other', 'Skipped ' + rows.filter((r) => ST(r.status) === 'other').length]].map(([k, l]) => `<button class="seg${k === dealFilter ? ' on' : ''}" data-df="${k}">${l}</button>`).join('')}</div>
      <div class="dgrid">${list.map((r) => `<div class="dcard ${ST(r.status)}${r.profit >= 50000 ? ' t-elite' : r.profit >= 20000 ? ' t-holo' : ''}">${r.img ? `<img src="${esc(r.img)}" loading="lazy" alt="" referrerpolicy="no-referrer">` : '<div class="noimg">🃏</div>'}
        <div class="dn">${esc(r.color || '')} ${esc(r.name)}</div><div class="dp num">${fmt(r.buy)}</div><div class="dpr num ${r.profit > 0 ? 'pos' : ''}">${r.profit < 0 ? '' : '+'}${fmt(r.profit)}${r.buy > 0 && r.profit != null ? `<i class="roi${r.profit / r.buy < 0.03 ? ' thin' : ''}">${r.profit / r.buy < 0.03 ? '⚠️ ' : ''}${(r.profit / r.buy * 100).toFixed(1)}%</i>` : ''}</div><div class="tag ${ST(r.status) === 'won' ? 'ok' : ST(r.status) === 'lost' ? 'bad' : ''}">${esc(r.status)}</div>${r.t ? `<div class="dt">${new Date(r.t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>` : ''}</div>`).join('') || '<div class="empty">Nothing here.</div>'}</div>`;
  };
  // ---- Deals Overview popup (same as Minty's: this run's deals) ----
  const drawDov = () => {
    if ($('dov').hidden || !dealsData) return;
    const sum = dealsData.sum || {}, rows = dealsData.session && dealsData.session.length ? dealsData.session : (dealsData.rows || []).slice(0, 60);
    $('dovSum').innerHTML = ['WON', 'LOST', 'DISCARDED', 'EXCLUDED'].map((k) => { const x = sum[k] || { n: rows.filter((r) => String(r.status).toUpperCase().includes(k)).length }; return `<div><span>${k}</span><b>${x.n}</b>${x.v != null ? `<i>${fmt(x.v)}</i>` : ''}</div>`; }).join('');
    $('dovList').innerHTML = rows.map((r, i) => `<div class="dov-r" data-di="${i}">${r.img ? `<img src="${esc(r.img)}" loading="lazy" alt="" referrerpolicy="no-referrer">` : '<div class="noimg">🃏</div>'}<div style="min-width:0"><div class="nm">${esc(r.name)}</div><div class="cl">${esc(r.color || '')}</div></div><div class="num">${fmt(r.buy)}</div><div class="num ${r.profit > 0 ? 'pos' : ''}">${r.profit ? '+' + fmt(r.profit) : '—'}</div><div class="st ${ST(r.status)}">${esc(r.status)}</div></div>`).join('') || '<div class="empty">No deals in this run yet.</div>';
  };
  $('dealsTile').onclick = () => { $('dov').hidden = false; drawDov(); send('deals', { overview: true }, true); };
  $('dovX').onclick = () => ($('dov').hidden = true);
  $('dov').addEventListener('click', (e) => { if (e.target.id === 'dov') $('dov').hidden = true; });
  $('dealsList').addEventListener('click', (e) => { const b = e.target.closest('[data-df]'); if (b) { dealFilter = b.dataset.df; drawDeals(); } });
  $('dealsBtn').onclick = () => { $('dealsBtn').textContent = 'Reading…'; if (!$('dealsList').querySelector('.dcard')) $('dealsList').innerHTML = `<div class="dgrid">${'<div class="dcard sk"></div>'.repeat(6)}</div>`; send('deals', null, true); setTimeout(() => ($('dealsBtn').textContent = '↻ Load'), 8000); };
  $('freshBtn').onclick = () => { $('fresh').style.display = ''; $('fresh').textContent = 'Reading…'; send('fresh', null, true); };
  $('silentBtn').onclick = () => { const on = !(st && st.silent); send('silent', { on }); };
  function silentLabel() { $('silentBtn').textContent = st && st.silent ? '🔊 Silent Mode: ON' : '🔇 Silent Mode: off'; }
  $('clearBtn').onclick = (e) => { if (!twoTap('clr', 'Tap again to clear the bot\'s logs', e.currentTarget)) return; send('clearlogs'); };

  let schDirty = false, gDirty = false;
  $('schOn').onclick = () => { $('schOn').setAttribute('aria-checked', $('schOn').getAttribute('aria-checked') !== 'true'); schDirty = true; };
  ['schStart', 'schStop'].forEach((id) => ($(id).oninput = () => (schDirty = true)));
  ['gDeals', 'gProfit'].forEach((id) => ($(id).oninput = () => (gDirty = true)));
  $('schSave').onclick = () => { schDirty = false; send('sched', { on: $('schOn').getAttribute('aria-checked') === 'true', start: $('schStart').value, stop: $('schStop').value }); };
  $('gSave').onclick = () => { gDirty = false; send('goals', { deals: num($('gDeals').value || '0'), profit: num($('gProfit').value || '0') }); };
  let flEdit = null;
  function drawFilters(f) {
    if (!f) return;
    const cur = flEdit || { rarities: {}, useMinty: null, rotate: null, holo: null };
    const v = (k, base) => (cur[k] != null ? cur[k] : base);
    const sw = (key, on, title, sub) => `<div class="fld2 row2"><div style="min-width:0"><div class="l">${esc(title)}</div>${sub ? `<div class="h">${esc(sub)}</div>` : ''}</div><button class="switch" role="switch" aria-checked="${!!on}" data-fl="${esc(key)}"><i></i></button></div>`;
    const html = sw('useMinty', v('useMinty', f.useMinty), 'Use Minty Filters') + sw('rotate', v('rotate', f.rotate), 'Rotate promos')
      + `<div class="fld2"><div class="l">Holographic</div><div class="segs" style="margin-top:8px">${(f.holoOptions || []).map((o) => `<button class="seg${o === v('holo', f.holo) ? ' on' : ''}" data-flh="${esc(o)}">${esc(o)}</button>`).join('')}</div></div>`
      + `<div class="label grp" style="margin-top:12px">Rarity / promos (${f.rarities.filter((r) => (r.name in cur.rarities ? cur.rarities[r.name] : r.on)).length} on)</div>`
      + f.rarities.map((r) => sw('r:' + r.name, r.name in cur.rarities ? cur.rarities[r.name] : r.on, r.name + ' (' + r.count + ')', [r.range, r.priced].filter(Boolean).join(' · '))).join('');
    if ($('flBody').dataset.h !== html) { $('flBody').innerHTML = html; $('flBody').dataset.h = html; }
    $('flSave').hidden = !flEdit;
  }
  $('flBody').addEventListener('click', (e) => {
    const f = st && st.filters; if (!f) return;
    flEdit = flEdit || { rarities: {}, useMinty: null, rotate: null, holo: null };
    const b = e.target.closest('[data-fl]'); const h = e.target.closest('[data-flh]');
    if (b) { const k = b.dataset.fl, on = b.getAttribute('aria-checked') !== 'true'; if (k.startsWith('r:')) flEdit.rarities[k.slice(2)] = on; else flEdit[k] = on; }
    if (h) flEdit.holo = h.dataset.flh;
    drawFilters(f);
  });
  $('flSave').onclick = (e) => {
    if (st && (st.running || st.paused)) return toast('Stop the bot first — filters change only while it is stopped');
    if (!twoTap('fl', 'Tap again to save the filters in the bot', e.currentTarget)) return;
    const d = { rarities: flEdit.rarities }; ['useMinty', 'rotate', 'holo'].forEach((k) => { if (flEdit[k] != null) d[k] = flEdit[k]; });
    send('filters', d); flEdit = null;
  };
  // ---- search filters / exclude list / presets ----
  let eaPending = null;
  const stoppedOnly = () => { if (st && (st.running || st.paused)) { toast('Stop the bot first — this changes only while it is stopped'); return false; } return true; };
  $('ovrSet').onclick = () => { if (stoppedOnly()) send('ovr', { min: +$('ovrMin').value, max: +$('ovrMax').value }); };
  $('cySet').onclick = () => { if (stoppedOnly()) send('cycles', { min: +$('cyMin').value, max: +$('cyMax').value }); };
  $('mfSave').onclick = () => { const n = $('mfName').value.trim(); if (!n) return toast('Enter a name'); if (stoppedOnly()) { send('mfSave', { name: n }); $('mfName').value = ''; } };
  $('mfList').addEventListener('click', (e) => { const b = e.target.closest('[data-mf]'); const x = e.target.closest('[data-mfdel]'); if (!stoppedOnly()) return;
    if (x) { if (twoTap('mfd' + x.dataset.mfdel, 'Tap × again to delete "' + x.dataset.mfdel + '"', x)) send('mfDelete', { name: x.dataset.mfdel }); return; }
    if (b && twoTap('mf' + b.dataset.mf, 'Tap again to load "' + b.dataset.mf + '"', b)) send('mfLoad', { name: b.dataset.mf }); });
  $('pGo').onclick = () => { if (stoppedOnly()) { $('pRes').innerHTML = '<div class="empty">Searching…</div>'; send('pSearch', { q: $('pQ').value }, true); } };
  $('pClr').onclick = () => { if (stoppedOnly()) send('pClear'); };
  $('pRes').addEventListener('click', (e) => { const b = e.target.closest('[data-pp]'); if (b && stoppedOnly()) send('pPick', { label: b.dataset.pp }); });
  $('eaList').addEventListener('click', (e) => { const b = e.target.closest('[data-ea]'); if (b && stoppedOnly()) { eaPending = b.dataset.ea; b.querySelector('.d').textContent = 'Loading options…'; send('eaOpts', { name: b.dataset.ea }, true); } });
  $('eaList').addEventListener('change', (e) => { const s0 = e.target.closest('[data-easet]'); if (s0 && s0.value && stoppedOnly()) send('eaSet', { name: s0.dataset.easet, value: s0.value }); });
  $('exAllBtn').onclick = () => { if (stoppedOnly()) { $('exList').innerHTML = '<div class="empty">Reading…</div>'; send('exAll', null, true); } };
  $('exGo').onclick = () => { if (stoppedOnly()) { $('exRes').innerHTML = '<div class="empty">Searching…</div>'; send('exSearch', { q: $('exQ').value }, true); } };
  $('exRes').addEventListener('click', (e) => { const b = e.target.closest('[data-exadd]'); if (b && stoppedOnly() && twoTap('exa' + b.dataset.exadd, 'Tap again to exclude ' + b.dataset.exadd, b)) send('exAdd', { q: $('exQ').value, label: b.dataset.exadd }); });
  $('exList').addEventListener('click', (e) => { const b = e.target.closest('[data-exrm]'); if (b && stoppedOnly() && twoTap('exr' + b.dataset.exrm, 'Tap again to remove ' + b.dataset.exname + ' from the exclude list', b)) send('exRemove', { id: b.dataset.exrm }); });
  $('psSave').onclick = () => { const n = $('psName').value.trim(); if (!n) return toast('Enter a name'); if (stoppedOnly()) { send('presetSave', { name: n }); $('psName').value = ''; } };
  $('psDelBtn').onclick = (e) => { const n = $('psDel').value; if (!n) return; if (stoppedOnly() && twoTap('psd', 'Tap again to delete preset "' + n + '"', e.currentTarget)) send('presetDelete', { name: n }); };
  const exRow = (x) => `<div class="chip" style="cursor:default"><span class="n" style="margin:0">${esc(x.name)}</span><button class="sbtn ghost danger" style="height:32px;padding:0 12px" data-exrm="${esc(x.id)}" data-exname="${esc(x.name)}">×</button></div>`;
  function onMore(r) {
    if (r.opts) { const row = [...document.querySelectorAll('[data-ea]')].find((x) => x.dataset.ea === eaPending); if (row) { const old = row.nextElementSibling; if (old && old.matches('select[data-easet]')) old.remove(); row.insertAdjacentHTML('afterend', `<select data-easet="${esc(eaPending)}" style="margin:6px 0 10px"><option value="">Choose ${esc(eaPending)}…</option>${r.opts.map((o) => `<option>${esc(o)}</option>`).join('')}</select>`); row.querySelector('.d').textContent = r.opts.length + ' options below'; } }
    if (r.results) $('pRes').innerHTML = r.results.length ? r.results.map((x) => `<button class="chip" data-pp="${esc(x)}"><span class="n" style="margin:0">${esc(x)}</span></button>`).join('') : '<div class="empty">No results</div>';
    if (r.exResults) $('exRes').innerHTML = r.exResults.length ? r.exResults.map((x) => `<button class="chip" data-exadd="${esc(x)}"><span class="n" style="margin:0">${esc(x)}</span><span class="d">tap twice to exclude</span></button>`).join('') : '<div class="empty">No results</div>';
    if (r.excludedAll) { $('exList').innerHTML = r.excludedAll.map(exRow).join('') || '<div class="empty">Nobody excluded</div>'; $('exList').dataset.all = '1'; }
  }
  function drawMore(mo) {
    if (!mo) return;
    const act = document.activeElement && document.activeElement.tagName === 'INPUT';
    if (!act) { if (mo.ovr) { $('ovrMin').value = mo.ovr[0]; $('ovrMax').value = mo.ovr[1]; } if (mo.cycles) { $('cyMin').value = mo.cycles[0]; $('cyMax').value = mo.cycles[1]; } }
    const mf = (mo.marketFilters || []).map((n) => `<button class="seg" data-mf="${esc(n)}">${esc(n)} <span data-mfdel="${esc(n)}" style="margin-left:6px;opacity:.7">×</span></button>`).join('') || '<span class="small">No saved filters</span>';
    if ($('mfList').dataset.h !== mf) { $('mfList').innerHTML = mf; $('mfList').dataset.h = mf; }
    const ea = (mo.eaFilters || []).map((f) => `<div class="fld2 row2" data-ea="${esc(f.name)}" style="cursor:pointer"><div><div class="l">${esc(f.name)}</div><div class="h d">${esc(f.value || 'Any')} · tap to choose</div></div><span class="small">›</span></div>`).join('');
    if ($('eaList').dataset.h !== ea) { $('eaList').innerHTML = ea; $('eaList').dataset.h = ea; }
    $('exTitle').textContent = 'Excluded players (' + (mo.excludedTotal || (mo.excluded || []).length) + ')';
    if (!$('exList').dataset.all) { const h = (mo.excluded || []).map(exRow).join('') || '<div class="empty">Nobody excluded</div>'; if ($('exList').dataset.h !== h) { $('exList').innerHTML = h; $('exList').dataset.h = h; } }
  }

  // ---- real profit / transfer list ----
  let salesCache = ls.get('mr.sales', []);
  const cardImg = (name) => { const d = (dealsData && dealsData.rows || []).find((r) => r.img && name && r.name.startsWith(name.split(' ').pop())); return d ? d.img : null; };
  const pimg = (x) => cardImg(x.name) || x.img;
  // ---- profit by day, from the sales the Transfer list already returned (no extra EA requests) ----
  let dayN = 7;
  function drawDays() {
    const box = $('dayBox'); if (!box) return;
    const ok = (salesCache || []).filter((x) => x.net != null && x.bought > 0 && x.t);
    if (!ok.length) { box.innerHTML = '<div class="small">Sales are read from the Transfer list. <button class="link" id="dayLoad">Load them</button></div>'; $('dayLoad').onclick = () => $('pileBtn').click(); return; }
    const d0 = new Date(); d0.setHours(0, 0, 0, 0); const days = [];
    for (let i = dayN - 1; i >= 0; i--) { const s0 = d0.getTime() - i * 86400000; days.push({ t: s0, v: 0, n: 0 }); }
    const DT = ls.get('mr.days'); const dk = (t) => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
    if (DT && Object.keys(DT).length) { for (const d of days) { const e = DT[dk(d.t)]; if (e) { d.v = e.v; d.n = e.n; } } }
    else for (const x of ok) { const i = Math.floor((x.t - (d0.getTime() - (dayN - 1) * 86400000)) / 86400000); if (i >= 0 && i < dayN) { days[i].v += x.net; days[i].n++; } }
    const hi = Math.max(1, ...days.map((d) => Math.abs(d.v))), W = 300, H = 110, bw = W / dayN, mid = days.some((d) => d.v < 0) ? H * 0.72 : H - 14;
    let svg = '';
    days.forEach((d, i) => { const h = Math.max(d.v ? 3 : 0, (Math.abs(d.v) / hi) * (mid - 8)), x = i * bw + bw * 0.18, w = bw * 0.64, y = d.v >= 0 ? mid - h : mid;
      const today = i === dayN - 1, col = d.v > 0 ? (today ? 'url(#dg)' : '#3ee07f') : d.v < 0 ? '#ef4444' : 'rgba(255,255,255,.08)';
      svg += `<rect class="gb${d.v < 0 ? ' dn' : ''}" style="animation-delay:${(i * 0.035).toFixed(2)}s" x="${x.toFixed(1)}" y="${(d.v ? y : mid - 1.5).toFixed(1)}" width="${w.toFixed(1)}" height="${(d.v ? h : 3).toFixed(1)}" rx="3" fill="${col}"/>`;
      if (dayN <= 14 || i % 5 === 0 || today) svg += `<text x="${(x + w / 2).toFixed(1)}" y="${H - 2}" text-anchor="middle" font-size="8" fill="rgba(255,255,255,${today ? '.8' : '.4'})">${today ? 'today' : new Date(d.t).toLocaleDateString([], { day: 'numeric', month: 'numeric' })}</text>`; });
    svg = `<defs><linearGradient id="dg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5eead4"/><stop offset="1" stop-color="#3ee07f"/></linearGradient></defs><line x1="0" x2="300" y1="${mid}" y2="${mid}" stroke="rgba(255,255,255,.12)" stroke-width=".6"/>` + svg;
    const tot = days.reduce((a, d) => a + d.v, 0), act = days.filter((d) => d.n), best = days.reduce((b, d) => (d.v > b.v ? d : b), days[0]);
    const f = (n) => (n >= 0 ? '+' : '') + fmt(Math.round(n));
    const DTk = DT ? Object.keys(DT).sort() : [], oldest = DTk.length ? new Date(DTk[0] + 'T00:00:00').getTime() : ok.reduce((m, x) => Math.min(m, x.t), Infinity), partial = oldest > d0.getTime() - (dayN - 1) * 86400000;
    box.innerHTML = `<svg viewBox="0 0 300 ${H}" preserveAspectRatio="none" aria-hidden="true">${svg}</svg>
      <div class="dstat3"><div><b class="${tot >= 0 ? 'pos' : 'neg'}">${f(tot)}</b><span>${dayN} days</span></div><div><b>${act.length ? f(tot / act.length) : '—'}</b><span>per active day</span></div><div><b class="pos">${best.v > 0 ? f(best.v) : '—'}</b><span>${best.v > 0 ? 'best · ' + new Date(best.t).toLocaleDateString([], { weekday: 'short' }) : 'best day'}</span></div></div>
      ${partial ? '<div class="small" style="margin-top:8px">The history starts ' + new Date(oldest).toLocaleDateString([], { day: 'numeric', month: 'short' }) + ' — older days are not recorded yet.</div>' : ''}`;
  }
  document.getElementById('dayX') && document.getElementById('dayX').addEventListener('click', (e) => { const b = e.target.closest('[data-d]'); if (!b) return; dayN = +b.dataset.d; document.querySelectorAll('#dayX [data-d]').forEach((x) => x.classList.toggle('on', x === b)); drawDays(); });
  // ---- records (kept on this phone, so they outlive the Transfer list history) ----
  function drawRecords() {
    const box = $('recBox'); if (!box) return;
    const ok = (salesCache || []).filter((x) => x.net != null && x.bought > 0 && x.t); let R = ls.get('mr.records') || {}; const was = JSON.stringify(R), fresh = [];
    const dayKey = (t) => { const d = new Date(t); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); };
    const days = {}; const DT = ls.get('mr.days');
    if (DT && Object.keys(DT).length) { for (const k in DT) { const t = new Date(k + 'T12:00:00').getTime(); days[dayKey(t)] = { v: DT[k].v, n: DT[k].n, t }; } }
    else for (const x of ok) { const k = dayKey(x.t); days[k] = days[k] || { v: 0, n: 0, t: x.t }; days[k].v += x.net; days[k].n++; }
    const upd = (key, val, meta) => { if (val > 0 && (!R[key] || val > R[key].v)) { if (R[key]) fresh.push(key); R[key] = Object.assign({ v: val }, meta); } };
    for (const k in days) upd('day', days[k].v, { t: days[k].t, n: days[k].n });
    for (const x of ok) upd('deal', x.net, { t: x.t, name: x.name + (x.rating ? ' (' + x.rating + ')' : '') });
    const wk = {}; for (const k0 in days) { const x = days[k0], d = new Date(x.t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); const k = d.getTime(); wk[k] = (wk[k] || 0) + x.v; }
    for (const k in wk) upd('week', wk[k], { t: +k });
    // streak: days in a row ending today (or yesterday) with a positive day
    let st = 0; const d0 = new Date(); d0.setHours(0, 0, 0, 0); for (let i = 0; i < 60; i++) { const k = dayKey(d0.getTime() - i * 86400000), v = days[k]; if (v && v.v > 0) st++; else if (i === 0) continue; else break; }
    upd('streak', st, { t: Date.now() });
    if (!Object.keys(R).length && !Object.keys(days).length) { box.innerHTML = '<div class="small">Load the Transfer list once to start counting records.</div>'; return; }
    if (JSON.stringify(R) !== was) ls.set('mr.records', R);
    const f = (n) => '+' + fmt(Math.round(n)), dt = (t) => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' });
    const card = (k, label, val, sub, gold) => `<div class="rec${gold ? ' gold' : ''}${fresh.includes(k) ? ' new' : ''}"><span>${label}</span><b class="${k === 'streak' ? '' : 'pos'}">${val}</b><i>${sub}</i></div>`;
    box.innerHTML = '<div class="recs">' + [R.day ? card('day', '📅 Best day', f(R.day.v), dt(R.day.t) + ' · ' + R.day.n + ' sales', true) : '', R.deal ? card('deal', '💎 Best deal', f(R.deal.v), esc(R.deal.name || '') + ' · ' + dt(R.deal.t)) : '', R.week ? card('week', '🗓 Best week', f(R.week.v), 'from ' + dt(R.week.t)) : '', card('streak', '🔥 Streak', (st || 0) + (st === 1 ? ' day' : ' days'), 'in profit in a row' + (R.streak && R.streak.v > st ? ' · best ' + R.streak.v : ''))].join('') + '</div>';
    if (fresh.length && window.mrConfetti) { window.mrConfetti(); toast('🏆 New record: ' + fresh.map((k) => ({ day: 'best day', deal: 'best deal', week: 'best week', streak: 'streak' }[k])).join(', ')); }
  }
  function drawPile(p, sl) {
    pileData = p; salesCache = sl; ls.set('mr.sales', sl);
    if (window.mrRealOpen && !$('sheet').hidden) window.mrRealOpen(true);
    drawRecords();
    drawDays();
    const active = (p.items || []).filter((x) => x.ts === 'active'), sold = (p.items || []).filter((x) => x.ts === 'closed' && x.bid > 0), expired = (p.items || []).filter((x) => x.ts === 'expired');
    const left = (sec) => (sec > 0 ? (sec >= 3600 ? Math.floor(sec / 3600) + 'h ' : '') + Math.floor((sec % 3600) / 60) + 'm left' : 'ending');
    const row = (img, name, meta, val, cls) => `<div class="pitem">${img ? `<img src="${esc(img)}" referrerpolicy="no-referrer" alt="">` : ''}<div class="pi"><div class="pn">${esc(name)}</div><div class="pm">${meta}</div></div><div class="pv ${cls || ''}">${val}</div></div>`;
    const okS = (x) => x.net != null && x.bought > 0; const totalNet = sl.filter(okS).reduce((a, x) => a + x.net, 0);
    $('pileBox').innerHTML = `<div class="dstats"><div><b>${active.length}</b><span>listed</span></div><div><b>${sl.length}</b><span>sold (all)</span></div><div><b class="${totalNet >= 0 ? 'pos' : 'neg'}">${totalNet >= 0 ? '+' : ''}${fmt(totalNet)}</b><span>real profit</span></div></div>`
      + (active.length ? `<div class="label grp" style="margin-top:12px">Listed now</div>` + active.map((x) => row(pimg(x), x.name + (x.rating ? ' (' + x.rating + ')' : ''), 'bought ' + fmt(x.bought) + ' · ' + left(x.exp) + ' · net if sold ' + ((Math.floor(x.bin * 0.95) - x.bought) >= 0 ? '+' : '') + fmt(Math.floor(x.bin * 0.95) - x.bought), fmt(x.bin))).join('') : '')
      + (expired.length ? `<div class="label grp" style="margin-top:12px">Expired (the bot relists)</div>` + expired.map((x) => row(pimg(x), x.name + (x.rating ? ' (' + x.rating + ')' : ''), 'bought ' + fmt(x.bought) + ' · not sold, waiting for relist', fmt(x.bin))).join('') : '')
      + (sl.length ? `<div class="label grp" style="margin-top:12px">Sales</div>` + sl.slice(0, 60).map((x) => row(x.img || cardImg(x.name), x.name + (x.rating ? ' (' + x.rating + ')' : ''), (x.bought > 0 ? 'bought ' + fmt(x.bought) : 'purchase price unknown') + ' · sold ' + fmt(x.sold) + ' · ' + new Date(x.t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }), okS(x) ? (x.net >= 0 ? '+' : '') + fmt(x.net) : '?', okS(x) ? (x.net >= 0 ? 'pos' : 'neg') : '')).join('') : '<div class="empty">No sales recorded yet.</div>');
  }
  let pileData = null;
  const _drawPile = drawPile;
  // export: every card listed and not sold (listed now + expired), with images, as a page and a spreadsheet file
  const exportPile = async () => {
    if (!pileData) return toast('Tap Load first');
    const rows = (pileData.items || []).filter((x) => x.ts === 'active' || x.ts === 'expired');
    if (!rows.length) return toast('Nothing listed right now');
    const left = (sec) => (sec > 0 ? Math.floor(sec / 60) + ' min' : sec === -1 ? 'ended' : '—');
    const net = (x) => Math.floor((x.bin || 0) * 0.95) - (x.bought || 0);
    const when = new Date().toLocaleString();
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unsold cards ${when}</title>
<style>body{font:15px -apple-system,system-ui,sans-serif;background:#15191d;color:#fcfcfc;margin:0;padding:16px}h1{font-size:20px}p{color:#9aa8b8}
.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:12px}.c{background:#2d3849;border:1px solid #00adb5;border-radius:12px;padding:10px}
.c img{width:100%;aspect-ratio:1;object-fit:contain;background:#0e1517;border-radius:8px}.n{font-weight:700;margin-top:6px}.k{display:flex;justify-content:space-between;font-size:13px;color:#cfd8e3;margin-top:3px}.pos{color:#7ff0c2}.neg{color:#ef5350}</style></head><body>
<h1>Unsold cards on the transfer market</h1><p>${rows.length} cards · exported ${when} · net = price × 0.95 − purchase</p><div class="g">${rows.map((x) => `<div class="c"><img src="${esc(pimg(x) || '')}" alt=""><div class="n">${esc(x.name || '?')} ${x.rating ? '(' + x.rating + ')' : ''}</div>
<div class="k"><span>Bought</span><b>${fmt(x.bought)}</b></div><div class="k"><span>Buy Now</span><b>${fmt(x.bin)}</b></div><div class="k"><span>Start bid</span><b>${fmt(x.start)}</b></div>
<div class="k"><span>Net if sold</span><b class="${net(x) >= 0 ? 'pos' : 'neg'}">${net(x) >= 0 ? '+' : ''}${fmt(net(x))}</b></div><div class="k"><span>${x.ts === 'expired' ? 'Expired' : 'Time left'}</span><b>${x.ts === 'expired' ? 'relist' : left(x.exp)}</b></div></div>`).join('')}</div></body></html>`;
    const csv = 'Player,Rating,Bought,Buy Now,Start bid,Net if sold,Status,Minutes left,Image\n' + rows.map((x) => [x.name, x.rating, x.bought, x.bin, x.start, net(x), x.ts === 'expired' ? 'expired' : 'listed', x.exp > 0 ? Math.floor(x.exp / 60) : '', pimg(x) || ''].map((v) => '"' + String(v ?? '').replace(/"/g, '""') + '"').join(',')).join('\n');
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const files = [new File([html], 'unsold-cards-' + stamp + '.html', { type: 'text/html' }), new File(['\ufeff' + csv], 'unsold-cards-' + stamp + '.csv', { type: 'text/csv' })];
    try { if (navigator.canShare && navigator.canShare({ files })) { await navigator.share({ files, title: 'Unsold cards' }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
    for (const f of files) { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); }
  };
  $('pileExport').onclick = exportPile;
  $('pileBtn').onclick = () => { $('pileBtn').textContent = 'Reading…'; send('pile', null, true); setTimeout(() => ($('pileBtn').textContent = '↻ Load'), 6000); };
  // ---- notifications (ntfy app) ----
  // ---- Web Push (our own notifications) ----
  const WPC = [['deal', '🎯 Deals found / bought'], ['sale', '💰 Cards sold'], ['warn', '⚠️ CAPTCHA, soft ban, errors, logged out'], ['status', '🤖 Bot started / stopped'], ['daily', '📊 Daily summary']];
  const b64d = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); };
  let swReg = null;
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then((r) => { swReg = r; drawWp(); }).catch(() => {});
  const wpSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  let wpHealAt = 0;
  function drawWp() {
    // the PC lost this phone (or never got it) but the phone still has its subscription: send it again by itself
    try { const w0 = st && st.wpush, sub0 = ls.get('mr.wpSub', null);
      if (w0 && w0.key && sub0 && sub0.endpoint && typeof Notification !== 'undefined' && Notification.permission === 'granted' && !w0.ends.some((e) => sub0.endpoint.endsWith(e)) && Date.now() - wpHealAt > 60000) { wpHealAt = Date.now(); send('wpush', { sub: sub0 }, true); }
    } catch (e) { /* ok */ }
    const w = st && st.wpush, mine = ls.get('mr.wpEnd', ''), on = !!(w && mine && w.ends.some((e) => mine.endsWith(e)) && typeof Notification !== 'undefined' && Notification.permission === 'granted');
    if (!wpSupported()) $('wpTx').innerHTML = navigator.standalone === false || !window.matchMedia('(display-mode: standalone)').matches ? 'On iPhone, notifications only work from the Home Screen app: Safari → Share → <b>Add to Home Screen</b>, then open MR Remote from there.' : 'This browser does not support push notifications.';
    else if (typeof Notification !== 'undefined' && Notification.permission === 'denied') $('wpTx').innerHTML = 'Notifications are blocked. iPhone: Settings → Notifications → <b>MR Remote</b> → Allow.';
    else $('wpTx').innerHTML = on ? '✅ <b>On.</b> You get these even when the app is closed (PC must be on).' : 'Straight from your PC to this app — even when the app is closed. No other app needed.';
    $('wpOn').hidden = on; $('wpOff').hidden = $('wpTest').hidden = !on;
    const cats = (w && w.cats) || {};
    $('wpCats').innerHTML = on ? WPC.map(([k, l]) => `<div class="row" style="justify-content:space-between;padding:6px 0"><span>${l}</span><button class="switch" role="switch" data-wpc="${k}" aria-checked="${cats[k] !== false}"><i></i></button></div>`).join('') : '';
  }
  $('wpOn').onclick = async () => {
    if (!wpSupported()) return drawWp();
    if (!st || !st.wpush || !st.wpush.key) return toast('Waiting for the PC… make sure it is connected (extension 1.15+)');
    try {
      const p = await Notification.requestPermission(); if (p !== 'granted') { drawWp(); return toast('Notifications not allowed'); }
      const reg = swReg || (await navigator.serviceWorker.ready);
      let sub = await reg.pushManager.getSubscription();
      if (sub && sub.options && sub.options.applicationServerKey && btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== st.wpush.key) { await sub.unsubscribe(); sub = null; }
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64d(st.wpush.key) });
      const j = sub.toJSON(); ls.set('mr.wpEnd', j.endpoint); ls.set('mr.wpSub', { endpoint: j.endpoint, keys: j.keys }); send('wpush', { sub: { endpoint: j.endpoint, keys: j.keys } });
      setTimeout(() => send('wpush', { test: true }), 1500);
      setTimeout(() => { const w = st && st.wpush; if (!(w && w.ends.some((e) => j.endpoint.endsWith(e)))) toast('⚠️ The PC did not confirm. Is it on and is the Web App open? Tap Turn on again.'); }, 20000);
    } catch (e) { toast('Could not turn on: ' + e.message); }
  };
  $('wpTest').onclick = () => send('wpush', { test: true });
  $('wpOff').onclick = async () => { const e = ls.get('mr.wpEnd', ''); if (e) send('wpush', { off: e.slice(-24) }); ls.set('mr.wpEnd', ''); ls.set('mr.wpSub', null); try { const s2 = await (swReg && swReg.pushManager.getSubscription()); if (s2) await s2.unsubscribe(); } catch (x) { /* ok */ } };
  $('wpCats').addEventListener('click', (e) => { const b = e.target.closest('[data-wpc]'); if (!b) return; const on = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', on); send('wpush', { cats: { [b.dataset.wpc]: on } }); });
  $('pushOn').onclick = () => { const on = $('pushOn').getAttribute('aria-checked') !== 'true'; $('pushOn').setAttribute('aria-checked', on); send('push', { on }); };
  $('pushTest').onclick = () => send('push', { on: true, test: true });
  $('pushCopy').onclick = () => { if ($('pushTopic').value) { navigator.clipboard.writeText($('pushTopic').value).then(() => toast('Topic copied — paste it in the ntfy app')); } };
  // ---- Bot sub-tabs + search ----
  // Feed sub-tabs: one topic at a time; the first time a topic opens, load it by itself
  let feedSub = ls.get('mr.feedSub', 'ev'); const fsLoaded = {};
  const FS_LOAD = { pr: 'repBtn', tl: 'pileBtn', dl: 'dealsBtn', rn: 'runsBtn', lg: 'tailBtn' };
  const showFeedSub = () => { document.querySelectorAll('[data-fs]').forEach((b) => b.classList.toggle('on', b.dataset.fs === feedSub)); document.querySelectorAll('[data-fsec]').forEach((x) => (x.hidden = x.dataset.fsec !== feedSub));
    if (tab === 'feed' && FS_LOAD[feedSub] && !fsLoaded[feedSub] && st && st._t) { fsLoaded[feedSub] = true; const b = $(FS_LOAD[feedSub]); if (b) b.click(); } };
  $('feedSub').addEventListener('click', (e) => { const b = e.target.closest('[data-fs]'); if (!b) return; feedSub = b.dataset.fs; ls.set('mr.feedSub', feedSub); showFeedSub(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
  // numbers glide to their new value instead of jumping
  const glide = (el, to, txt) => { if (!el) return; const from = +el.dataset.gv; el.dataset.gv = to; if (!isFinite(from) || from === to || matchMedia('(prefers-reduced-motion: reduce)').matches || Math.abs(to - from) < 2) { el.textContent = txt(to); return; }
    const t0 = performance.now(), D = 650; const step = (t) => { const k = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - k, 3); el.textContent = txt(Math.round(from + (to - from) * e)); if (k < 1) requestAnimationFrame(step); }; requestAnimationFrame(step); };
  // ---- PS5 bot ----
  const p5Ask = (shot) => send('ps5', { action: 'status', shot: !!shot }, true);
  let p5Times = 1;
  document.querySelectorAll('#p5X button').forEach((b) => b.onclick = () => { p5Times = +b.dataset.x; document.querySelectorAll('#p5X button').forEach((x) => x.classList.toggle('on', x === b)); });
  const p5Run = (o, label) => { if (st && (st.running || st.paused)) return toast('Stop Minty first — FC on the PS5 signs the Web App out'); if (!confirm(label + (p5Times > 1 ? ' × ' + p5Times : '') + '\n\nThe PC must not be touched until it ends. Each match it leaves counts as a loss. Start?')) return; send('ps5', Object.assign({ action: 'run' }, o, p5Times > 1 ? { times: p5Times } : {})); setTimeout(() => p5Ask(false), 6000); };
  $('p5Run').onclick = () => p5Run({}, 'Run PS4 + PS5 on the PS5');
  $('p5R4').onclick = () => p5Run({ rounds: 'PS4' }, 'Run the PS4 version only');
  $('p5R5').onclick = () => p5Run({ rounds: 'PS5' }, 'Run the PS5 version only');
  $('p5Test').onclick = () => { send('ps5', { action: 'run', test: true }); setTimeout(() => p5Ask(true), 25000); };
  $('p5Stop').onclick = () => send('ps5', { action: 'stop' });
  $('p5Ref').onclick = () => p5Ask(true);
  function drawP5(r) {
    if (!r) return;
    if (r.error) { $('p5Log').textContent = '⚠️ ' + r.error + (/helper/i.test(r.error) ? '\nThe Windows helper (install-push-helper.bat) must be installed.' : ''); return; }
    $('p5Pill').textContent = r.running ? 'RUNNING' : 'IDLE'; $('p5Pill').className = 'pill ' + (r.running ? 'on' : 'off');
    const tail = (r.tail || '').trim(), lines = tail.split('\n').filter((x) => !/screen saved to/.test(x)), last = lines.reverse().find((x) => /STOPPED|all done|done in/.test(x)) || lines[0] || '';
    $('p5Last').innerHTML = r.log ? `${/STOPPED/.test(tail) ? '⚠️' : /all done/.test(tail) ? '✅' : r.running ? '⏳' : '•'} ${esc(last.replace(/^\s*[\d.]+s\s+/, ''))} <span class="small">· ${r.at ? new Date(r.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}</span>` : (r.installed ? 'No runs yet.' : '⚠️ fc27-ps5-bot not found on the PC.');
    $('p5Log').textContent = tail || r.out || '—';
    if (r.img) $('p5Shot').innerHTML = `<img src="data:image/jpeg;base64,${r.img}" alt="PS5 screen at the last stop">`;
    if (r.running && tab === 'bot' && botSub === 'p') { clearTimeout(drawP5.t); drawP5.t = setTimeout(() => p5Ask(false), 8000); }
  }
  let botSub = 'f';
  const showBotSub = () => { document.querySelectorAll('[data-bs]').forEach((b) => b.classList.toggle('on', b.dataset.bs === botSub)); document.querySelectorAll('[data-bsec]').forEach((x) => (x.hidden = x.dataset.bsec !== botSub)); $('bsBar').hidden = botSub !== 's' || !Object.keys(edits).length; };
  $('botSub').addEventListener('click', (e) => { const b = e.target.closest('[data-bs]'); if (b) { botSub = b.dataset.bs; showBotSub(); if (botSub === 'p') p5Ask(true); } });
  $('bsFind').addEventListener('input', () => drawSettings());
  // ---- deal detail sheet ----
  $('dealsList').addEventListener('click', (e) => {
    const c = e.target.closest('.dcard'); if (!c || e.target.closest('img') && false) return;
    const i = [...$('dealsList').querySelectorAll('.dcard')].indexOf(c); const dq = norm(($('dSearch') || {}).value), rows = (dealsData.rows || []).filter((r) => (dealFilter === 'all' || ST(r.status) === dealFilter) && (!dq || norm(r.name).includes(dq))); const r = rows[i]; if (!r) return;
    const sale = salesCache.find((x) => x.name && r.name.startsWith(x.name.split(' ').pop()) && x.t >= (r.t || 0));
    $('sheetBody').innerHTML = (r.img ? `<img src="${esc(r.img)}" referrerpolicy="no-referrer" alt="">` : '') + `<div style="font-family:var(--cond);font-size:24px;font-weight:700;text-align:center">${esc(r.color || '')} ${esc(r.name)}</div>`
      + [['Status', esc(r.status)], ['Buy Now price', fmt(r.buy)], ['Potential profit (bot)', '+' + fmt(r.profit)], ['Found', r.t ? new Date(r.t).toLocaleString() : '—'], ['Sold for', sale ? fmt(sale.sold) : 'not yet'], ['Real profit', sale ? `<b class="${sale.net >= 0 ? 'pos' : 'neg'}">${sale.net >= 0 ? '+' : ''}${fmt(sale.net)}</b>` : '—']].map(([k, v]) => `<div class="kv"><span>${k}</span><b>${v}</b></div>`).join('');
    $('sheet').hidden = false;
  }, true);
  // ---- tap Real profit / Daily Profit: today's list behind the number ----
  const d0t = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const hm = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const sgn = (v) => (v >= 0 ? '+' : '') + fmt(v);
  function todaySheet(title, sub, rows, total, empty) {
    $('sheetBody').innerHTML = `<div class="tsh${title.startsWith('Real') ? ' tsh-real' : ''}"><div class="tsh-h"><span>${esc(title)}</span><b class="num ${total < 0 ? 'neg' : 'pos'}">${sgn(total)}</b><small>${esc(sub)}</small></div>`
      + (rows.length ? `<div class="tsh-l">${rows.join('')}</div>` : `<div class="empty">${esc(empty)}</div>`) + '</div>';
    $('sheet').hidden = false;
  }
  const tRow = (img, name, line, val, pct, t, i) => `<div class="tsr" style="animation-delay:${Math.min(i, 12) * 35}ms">${img ? `<img src="${esc(img)}" referrerpolicy="no-referrer" alt="" onerror="this.replaceWith(Object.assign(document.createElement('i'),{className:'tsr-ph',textContent:'⚽'}))">` : '<i class="tsr-ph">⚽</i>'}<div class="tsr-m"><b>${esc(name)}</b><span>${line}</span></div><div class="tsr-v"><b class="num ${val < 0 ? 'neg' : 'pos'}">${sgn(val)}</b><span>${pct}${t ? ' · ' + hm(t) : ''}</span></div></div>`;
  let realAsked = 0;
  function openRealToday(fromPile) {
    const t0 = d0t(), sl = (salesCache || []).filter((x) => x.t >= t0 && x.net != null).sort((a, b) => b.t - a.t);
    const tot = sl.reduce((a, x) => a + x.net, 0);
    const rows = sl.map((x, i) => tRow(pimg(x), x.name + (x.rating ? ' (' + x.rating + ')' : ''), `${fmt(x.bought)} → ${fmt(x.sold != null ? x.sold : x.bid)}`, x.net, x.bought > 0 ? (x.net / x.bought * 100).toFixed(1) + '%' : '', x.t, i));
    const live = st && st.sales ? st.sales.net : null;
    const stale = live != null && live !== tot, ask = stale && fromPile !== true && Date.now() - realAsked > 60000;
    if (ask) { realAsked = Date.now(); $('pileBtn').click(); }
    todaySheet('Real profit today', `${sl.length} sold · after 5% EA tax` + (ask ? ' · reading today\'s sales…' : stale ? ' · list from the last Transfer list read' : ''), rows, sl.length && !stale ? tot : (live != null ? live : tot), ask ? 'Reading today\'s sales from the PC…' : 'No sales loaded for today yet. Open Bot → Transfer list to read them.');
  }
  window.mrRealOpen = (x) => { if ($('sheetBody').querySelector('.tsh-real')) openRealToday(x); };
  function openDailyEst() {
    const t0 = d0t(), dl = ((dealsData && dealsData.rows) || []).filter((r) => /WON/i.test(r.status || '') && r.t >= t0).sort((a, b) => b.t - a.t);
    const tot = dl.reduce((a, r) => a + (+r.profit || 0), 0);
    const rows = dl.map((r, i) => { const pr = +r.profit || 0, q = r.buy > 0 ? pr / r.buy : null; return tRow(r.img, r.name, `bought ${fmt(r.buy)}`, pr, q != null ? (q < 0.03 ? '⚠️ ' : '') + (q * 100).toFixed(1) + '%' : '', r.t, i); });
    todaySheet('Daily Profit · bot estimate', `${dl.length} bought today · expected, not sold yet`, rows, dl.length ? tot : (+String($('daily').textContent).replace(/[^\d-]/g, '') || 0), 'No purchases today in the deals list yet. Tap Deals to refresh it.');
  }
  { const rp = $('realP').closest('.t2-top > div'), dp = document.querySelector('.t2-r.dp');
    [[rp, () => openRealToday()], [dp, openDailyEst]].forEach(([el, fn]) => { if (!el) return; el.classList.add('tapme'); el.setAttribute('role', 'button'); el.addEventListener('click', fn); }); }
  $('sheetClose').onclick = () => ($('sheet').hidden = true);
  $('sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') $('sheet').hidden = true; });
  // ---- pull to refresh ----
  let ptrY = null;
  window.addEventListener('touchstart', (e) => { ptrY = window.scrollY <= 0 ? e.touches[0].clientY : null; }, { passive: true });
  window.addEventListener('touchmove', (e) => { if (ptrY == null) return; const dy = e.touches[0].clientY - ptrY; const k = Math.max(0, Math.min(1, dy / 80)); $('ptr').style.transition = 'none'; $('ptr').style.opacity = String(k); $('ptr').style.transform = `translate(-50%,${-60 + 70 * k}px) rotate(${Math.round(k * 300)}deg)`; $('ptr').classList.toggle('ready', dy > 80); }, { passive: true });
  window.addEventListener('touchend', (e) => { if (ptrY == null) return; const dy = (e.changedTouches[0].clientY - ptrY); const P = $('ptr'); P.style.transition = ''; if (dy > 80) { send('hello'); P.classList.add('go'); P.style.transform = 'translate(-50%,10px)'; setTimeout(() => { P.classList.remove('go', 'ready'); P.style.transform = 'translate(-50%,-60px)'; P.style.opacity = '0'; }, 1300); } else { P.style.transform = 'translate(-50%,-60px)'; P.style.opacity = '0'; P.classList.remove('ready'); } ptrY = null; });
  // ---- language ----
  const HE = { 'Real today': 'רווח אמיתי היום', 'Listed': 'ברשימה', 'Searches': 'חיפושים', 'Duration': 'משך', 'Deals ›': 'דילים ›', 'Live': 'חי', 'Feed': 'פיד', 'Bot': 'בוט', 'Setup': 'הגדרות', 'Start': 'הפעל', 'Pause': 'השהה', 'Stop': 'עצור', 'Status': 'סטטוס', 'Profit': 'רווח', 'Deals': 'דילים', 'Daily Profit': 'רווח יומי', 'Coins': 'מטבעות', 'Real profit today': 'רווח אמיתי היום', 'On transfer list': 'ברשימת ההעברות', 'Buy Now': 'Buy Now', 'Preset': 'פריסט', 'PC screen': 'מסך המחשב', 'Latest': 'אחרונים', 'See all': 'הכל', 'All deals': 'כל הדילים', 'Transfer list & sales': 'רשימת העברות ומכירות', 'Run history': 'היסטוריית ריצות', 'Bot log': 'לוג הבוט', 'Price Freshness': 'רעננות מחירים', 'Feed ': 'פיד', 'Filters': 'פילטרים', 'Settings': 'הגדרות', 'Exclude': 'החרגות', 'Search filters': 'פילטרי חיפוש', 'Excluded players': 'שחקנים מוחרגים', 'Bot settings': 'הגדרות הבוט', 'Presets in the bot': 'פריסטים בבוט', 'Manual values': 'ערכים ידניים', 'Buy Now range': 'טווח Buy Now', 'Smart cycles': 'מחזורים חכמים', 'Web App on the PC': 'ה־Web App במחשב', 'Load': 'טען', '↻ Load': '↻ טען', 'Save': 'שמור', 'Set': 'קבע', 'Search': 'חפש', 'Clear': 'נקה', 'Copy': 'העתק', 'Send a test': 'שלח בדיקה', 'Unpair': 'נתק', '↻ Reset': '↻ איפוס', 'View all': 'הצג הכל', '📸 Take': '📸 צלם', 'Save filters': 'שמור פילטרים', 'Save cycles': 'שמור מחזורים', 'Save schedule': 'שמור תזמון', 'Save goals': 'שמור יעדים', 'Set range': 'קבע טווח', 'Close': 'סגור', 'Sign in': 'התחבר', 'Verify': 'אמת' };
  const applyLang = (lang) => {
    document.documentElement.dir = lang === 'he' ? 'rtl' : 'ltr'; document.documentElement.lang = lang;
    document.querySelectorAll('[data-lang]').forEach((b) => b.classList.toggle('on', b.dataset.lang === lang));
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) { const t = n.textContent.trim(); if (!t) continue; if (n.__en == null) n.__en = t; const tr = lang === 'he' ? HE[n.__en] : null; const want = tr || n.__en; if (t !== want) n.textContent = n.textContent.replace(t, want); }
  };
  document.querySelectorAll('[data-lang]').forEach((b) => (b.onclick = () => { ls.set('mr.lang', b.dataset.lang); applyLang(b.dataset.lang); }));

  $('coinBox').onclick = () => { $('coinsSub').textContent = 'asking EA…'; send('coins', { now: true }, true); };
  $('coinEv').addEventListener('click', (e) => { const b = e.target.closest('[data-ce]'); if (b) send('coins', { every: +b.dataset.ce }); });
  // today's real profit as a small area chart (cumulative, from midnight to now)
  function drawSpark(pts) {
    const el = $('spark'); const d0 = new Date(); d0.setHours(0, 0, 0, 0); const t0 = d0.getTime(), now = Date.now();
    const P = [[t0, 0]].concat(pts.map((p) => [p[0], p[1]])).concat(pts.length ? [[now, pts[pts.length - 1][1]]] : [[now, 0]]);
    const ys = P.map((p) => p[1]), lo = Math.min(0, ...ys), hi = Math.max(1, ...ys), W = 300, H = 56, pad = 4;
    const X = (t) => ((t - t0) / Math.max(1, now - t0)) * W, Y = (v) => H - pad - ((v - lo) / (hi - lo || 1)) * (H - pad * 2);
    let dPath = ''; P.forEach((p, i) => { const x = X(p[0]).toFixed(1), y = Y(p[1]).toFixed(1); if (i === 0) dPath = `M${x},${y}`; else { dPath += `H${x}V${y}`; } });
    const area = dPath + `V${H}H0Z`;
    el.innerHTML = `<defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3ee07f" stop-opacity=".38"/><stop offset="1" stop-color="#3ee07f" stop-opacity="0"/></linearGradient></defs>` + (lo < 0 ? `<line class="zl" x1="0" x2="${W}" y1="${Y(0)}" y2="${Y(0)}"/>` : '') + `<path class="ar" d="${area}"/><path class="ln" d="${dPath}"/>` + (pts.length ? '' : `<text x="${W / 2}" y="${H / 2}" text-anchor="middle">no sales yet today</text>`);
  }
  // ---- profit per hour today, from the same sales points as the line above ----
  function drawHours(pts) {
    const box = $('hrs'); if (!pts.length) { box.hidden = true; return; } box.hidden = false;
    const per = new Array(24).fill(0); let prev = 0;
    for (const [t, c] of pts) { per[new Date(t).getHours()] += c - prev; prev = c; }
    const nowH = new Date().getHours(), hi = Math.max(1, ...per.map(Math.abs)), W = 300 / 24, mid = 17;
    let svg = '';
    for (let h = 0; h <= 23; h++) {
      const v = per[h], bh = Math.max(v ? 2 : 0, (Math.abs(v) / hi) * 15), x = h * W + 1.5, w = W - 3;
      const y = v >= 0 ? mid - bh : mid; const col = v > 0 ? '#3ee07f' : v < 0 ? '#ef4444' : 'rgba(255,255,255,.08)';
      svg += `<rect class="gb${v < 0 ? ' dn' : ''}" style="animation-delay:${(h * 0.02).toFixed(2)}s" x="${x.toFixed(1)}" y="${(v ? y : mid - 1).toFixed(1)}" width="${w.toFixed(1)}" height="${(v ? bh : 2).toFixed(1)}" rx="1.5" fill="${col}" opacity="${h > nowH ? .25 : 1}"/>`;
    }
    svg += `<line x1="0" x2="300" y1="${mid}" y2="${mid}" stroke="rgba(255,255,255,.12)" stroke-width=".5"/>`;
    [0, 6, 12, 18].forEach((h) => { svg += `<text x="${(h * W + 1).toFixed(1)}" y="33" font-size="6" fill="rgba(255,255,255,.4)">${String(h).padStart(2, '0')}</text>`; });
    $('hrsSvg').innerHTML = svg;
    const best = per.reduce((b, v, h) => (v > per[b] ? h : b), 0), fmt = (n) => (n >= 0 ? '+' : '') + Math.round(n).toLocaleString('en-US');
    const active = per.filter((v) => v !== 0).length;
    $('hrsTx').textContent = per[best] > 0 ? `By hour · best ${String(best).padStart(2, '0')}:00 (${fmt(per[best])}) · ${active} hour${active === 1 ? '' : 's'} with sales` : 'By hour · no profitable hour yet';
  }
  // ---- profit by player ----
  $('repBtn').onclick = () => { $('repBox').textContent = 'Reading the sales history…'; send('report', {}, true); };
  const mins = (m) => (m == null ? '—' : m < 90 ? m + 'm' : (m / 60).toFixed(m < 600 ? 1 : 0) + 'h');
  function drawReport(R) {
    const rows = R.rows || []; if (!rows.length) { $('repBox').textContent = 'No sales recorded yet.'; return; }
    const sold = rows.filter((r) => r.n), tot = sold.reduce((t, r) => t + r.net, 0), n = sold.reduce((t, r) => t + r.n, 0);
    const best = sold.filter((r) => r.n >= 2 && r.avg > 0).sort((a, b) => b.avg - a.avg).slice(0, 3);
    const weak = sold.filter((r) => r.n >= 3 && (r.avg < 3000 || r.losses / r.n >= 0.34));
    const stuck = rows.filter((r) => r.stuck);
    const recs = [];
    if (best.length) recs.push(`<div class="g">✅ <b>Best:</b> ${best.map((r) => `${esc(r.name)} (avg +${fmt(r.avg)}${r.holdMin != null ? ', sells in ~' + mins(r.holdMin) : ''})`).join(' · ')}</div>`);
    if (weak.length) recs.push(`<div class="b">⛔ <b>Not worth it:</b> ${weak.map((r) => `${esc(r.name)} (${r.n} sales, avg ${r.avg >= 0 ? '+' : ''}${fmt(r.avg)}${r.losses ? ', ' + r.losses + ' at a loss' : ''})`).join(' · ')} — consider adding to Exclude.</div>`);
    if (stuck.length) recs.push(`<div class="y">⏳ <b>Listing ended without a sale:</b> ${stuck.map((r) => esc(r.name) + (r.stuck > 1 ? ' ×' + r.stuck : '')).join(' · ')} — relist cheaper or keep an eye on these.</div>`);
    if (R.unknown) recs.push(`<div class="y">❔ ${R.unknown} sale${R.unknown > 1 ? 's' : ''} left out: the purchase price is unknown (bought before the bot recorded deals), so the profit can't be worked out.</div>`);
    if (stuck.length && false) {}
    if (n < 15) recs.push(`<div class="y">ℹ️ Only ${n} sales so far — treat this as a first look; it gets reliable after a few days.</div>`);
    // gallery: the players that made the most, as cards (gold for the top one, holo for the next)
    const top = sold.filter((r) => r.net > 0).sort((a, b) => b.net - a.net).slice(0, 6);
    const gal = top.length ? `<div class="gal">${top.map((r, i) => { const im = r.img || cardImg(r.name); return `<div class="gcard ${i === 0 ? 't-elite' : i < 3 ? 't-holo' : ''}"><span class="rk">${i + 1}</span>${im ? `<img src="${esc(im)}" loading="lazy" alt="" referrerpolicy="no-referrer">` : '<div class="noimg">🃏</div>'}<b>${esc(r.name)}</b><span class="pos">+${fmt(r.net)}</span><i>${r.n} sale${r.n === 1 ? '' : 's'}</i></div>`; }).join('')}</div>` : '';
    const timed = sold.filter((r) => r.holdMin != null && r.n > 0), fast = timed.slice().sort((a, b) => a.holdMin - b.holdMin).slice(0, 4), slow = timed.slice().sort((a, b) => b.holdMin - a.holdMin).filter((r) => !fast.includes(r)).slice(0, 3), stuckL = sold.filter((r) => r.stuck > 0).sort((a, b) => b.stuck - a.stuck).slice(0, 4);
    const maxH = Math.max(1, ...timed.map((r) => r.holdMin)), hm = (m) => (m >= 60 ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm' : m + 'm');
    const row = (r, cls) => `<div class="sp ${cls || ''}"><span class="nm">${esc(r.name)}</span><span class="bar"><i style="width:${Math.max(6, Math.round((r.holdMin / maxH) * 100))}%"></i></span><span class="tm">${hm(r.holdMin)}</span></div>`;
    const speed = timed.length ? `<div class="speed"><div class="label">⏱ Time to sell <span class="small">(median, bought → sold)</span></div><h4>⚡ Sell fastest</h4>${fast.map((r) => row(r)).join('')}${slow.length ? '<h4>🐢 Sell slowest</h4>' + slow.map((r) => row(r, 'slow')).join('') : ''}${stuckL.length ? '<h4>🧱 Stuck now (listing expired)</h4>' + stuckL.map((r) => `<div class="sp slow"><span class="nm">${esc(r.name)}</span><span class="tm">${r.stuck}×</span></div>`).join('') : ''}</div>` : '';
    $('repBox').innerHTML = `${gal}${speed}<div style="margin-bottom:8px">${n} sales · total <b class="${tot >= 0 ? 'pos' : 'neg'}">${tot >= 0 ? '+' : ''}${fmt(tot)}</b>${R.since ? ' · since ' + new Date(R.since).toLocaleDateString([], { day: 'numeric', month: 'short' }) : ''}</div><div class="recs">${recs.join('')}</div>
      <table class="rep"><tr><th></th><th>Player</th><th class="r">Sold</th><th class="r">Total</th><th class="r">Avg</th><th class="r">Sells in</th></tr>${rows.map((r) => `<tr><td>${r.img ? `<img src="${esc(r.img)}" loading="lazy" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</td><td class="nm">${esc(r.name)}${r.stuck ? ' ⏳' : ''}</td><td class="r">${r.n}${r.losses ? `<span class="neg"> (${r.losses}↓)</span>` : ''}</td><td class="r ${r.net >= 0 ? 'pos' : 'neg'}">${r.n ? (r.net >= 0 ? '+' : '') + fmt(r.net) : '—'}</td><td class="r">${r.n ? fmt(r.avg) + `<div class="small">${r.pct}%</div>` : '—'}</td><td class="r">${mins(r.holdMin)}</td></tr>`).join('')}</table>
      <p class="small" style="margin-top:6px">Net = sale − 5% EA tax − what you paid. "Sells in" = median time from purchase to sale (when the purchase was recorded). ⏳ = on the transfer list as expired (listing ended unsold).</p>`;
  }
  $('fchips').addEventListener('click', (e) => { const b = e.target.closest('[data-f]'); if (!b) return; feedF = b.dataset.f; ls.set('mr.feedF', feedF); render(); });
  // Setup groups: remember which are open (Protection open the first time)
  { const op = ls.get('mr.grpOpen', { prot: true }); for (const d of document.querySelectorAll('details.grp')) { d.open = !!op[d.dataset.g]; d.addEventListener('toggle', () => { const o = ls.get('mr.grpOpen', {}); o[d.dataset.g] = d.open; ls.set('mr.grpOpen', o); }); } }
  $('dsOn').onclick = () => { const on = $('dsOn').getAttribute('aria-checked') !== 'true'; $('dsOn').setAttribute('aria-checked', on); send('daily', { on, at: $('dsAt').value }); };
  $('dsSave').onclick = () => send('daily', { on: $('dsOn').getAttribute('aria-checked') === 'true', at: $('dsAt').value });
  $('dsNow').onclick = () => send('daily', { now: true });
  $('wkNow').onclick = () => send('daily', { week: true });
  $('tailBtn').onclick = () => { $('tail').textContent = 'Waiting for the PC…'; send('tail', null, true); };
  const MLAB = ['Wait Time Between Each Search', 'How Many Searches For Each Cycle', 'Pause Time Between Each Cycle'];
  const mLines = (vals) => vals.map((v, i) => `<span class="ml"><span>${MLAB[i]}</span><b>${v}</b></span>`).join('');
  $('profiles').innerHTML = PROFILES.map(([k, n, v]) => `<button class="chip" data-prof="${k}"><span style="flex:1;min-width:0"><span class="n">${n}</span>${mLines(v.split(' · '))}</span><span class="ck"></span></button>`).join('');
  let tab = 'live', seenCount = ls.get('mr.seenT', 0);
  const TABS = ['live', 'feed', 'bot', 'setup'];
  const showTab = (t) => { { const from = TABS.indexOf(tab), to = TABS.indexOf(t); document.querySelectorAll('[data-v]').forEach((v) => v.classList.remove('sl-r', 'sl-l')); const v = document.querySelector(`[data-v="${t}"]`); if (v && from >= 0 && to >= 0 && from !== to) v.classList.add(to > from ? 'sl-r' : 'sl-l'); } tab = t; document.querySelectorAll('nav button').forEach((x) => x.classList.toggle('on', x.dataset.tab === t)); document.querySelectorAll('[data-v]').forEach((v) => (v.hidden = v.dataset.v !== t)); if (t === 'feed') { seenCount = events[0] ? events[0].t : 0; ls.set('mr.seenT', seenCount); } window.scrollTo(0, 0); render(); if (t === 'feed') showFeedSub(); };
  showFeedSub(); drawDays(); setTimeout(drawRecords, 0);
  const ICON = { warn: '⚠️', deal: '🎯', info: '•' };
  const esc = (t) => String(t ?? '').replace(/[<&"]/g, (c) => (c === '<' ? '&lt;' : c === '&' ? '&amp;' : '&quot;'));
  const splitIcon = (t) => { const m = String(t).match(/^([^\w\s(]{1,4})\s+([\s\S]*)$/u); return m ? [m[1], m[2]] : [null, String(t)]; };
  const evName = (t) => { const m = String(t || '').match(/(?:Bought|Deal:|Sold)\s+(.+?)\s*(?:\(\d+\))?\s*(?:·|for\b)/); return m ? m[1] : null; };
  const evKind = (e) => (/^💰/.test(e.text) ? 'sale' : e.e === 'deal' ? 'deal' : e.e === 'warn' || e.e === 'err' ? 'warn' : 'bot');
  let feedF = ls.get('mr.feedF', 'all');
  const dayLabel = (t) => { const d = new Date(t), n = new Date(); const k = (x) => x.toDateString(); if (k(d) === k(n)) return 'Today'; n.setDate(n.getDate() - 1); if (k(d) === k(n)) return 'Yesterday'; return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' }); };
  // deal / sale lines become a card: bold title, details under it, and a coloured profit badge on the right
  const evParse = (tx) => {
    let m = tx.match(/^(Bought|Deal:)\s+(.+?)\s+·\s+([\d,]+)\s+·\s+([+-][\d,]+)\s+·\s+(.+)$/);
    if (m) return { title: (m[1] === 'Deal:' ? '' : 'Bought ') + m[2], meta: m[3], badge: m[4], st: m[5] };
    m = tx.match(/^Sold\s+(.+?)\s+for\s+([\d,]+)\s+·\s+(?:net\s+([+-][\d,]+)|purchase price unknown)(.*)$/);
    if (m) return { title: 'Sold ' + m[1], meta: 'for ' + m[2] + (m[4] ? ' ' + m[4].trim() : '') + (m[3] ? '' : ' · purchase price unknown'), badge: m[3] || null };
    return null;
  };
  // a fresh purchase or sale slides in at the top for a few seconds
  function dealBanner(e) { const b = $('dban'); if (!b || document.hidden) return; b.innerHTML = evHtml(e); { const mm = String(e.text).match(/Sold .*?net \+([\d,]+)/); if (mm && +mm[1].replace(/,/g, '') >= 50000) window.mrCoins && window.mrCoins(); } window.mrChime && window.mrChime(/Sold/.test(e.text) ? 'sale' : 'buy'); if (b.querySelector('.t-elite')) { const host = b.querySelector('.ev'); for (let i = 0; i < 14; i++) { const sp = document.createElement('i'); sp.className = 'spark'; const ang = (i / 14) * Math.PI * 2, d = 40 + Math.random() * 46; sp.style.setProperty('--dx', Math.cos(ang) * d + 'px'); sp.style.setProperty('--dy', Math.sin(ang) * d * 0.6 + 'px'); sp.style.animationDelay = (Math.random() * 0.15) + 's'; host.appendChild(sp); } } b.classList.remove('show'); void b.offsetWidth; b.classList.add('show'); clearTimeout(dealBanner.t); dealBanner.t = setTimeout(() => b.classList.remove('show'), 4500); b.onclick = () => { b.classList.remove('show'); showTab('feed'); }; }
  const evHtml = (e) => { const [ic, tx] = splitIcon(e.text); const img = e.img || (e.e === 'deal' && evName(e.text) ? cardImg(evName(e.text)) : null); const P = evParse(tx); const when = new Date(e.t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const lead = img ? `<img class="thumb" src="${esc(img)}" loading="lazy" alt="" referrerpolicy="no-referrer" onerror="this.outerHTML='<div class=ico>${ic || '•'}</div>'">` : `<div class="ico">${ic || ICON[e.e] || '•'}</div>`;
    if (P) { const st = P.st ? String(P.st).toUpperCase() : ''; const sc = /WON/.test(st) ? 'won' : /LOST/.test(st) ? 'lost' : st ? 'other' : '';
      const pv = P.badge ? +String(P.badge).replace(/[^\d-]/g, '') : 0, tier = pv >= 50000 ? ' t-elite' : pv >= 20000 ? ' t-holo' : '';
      return `<div class="ev ${e.e || ''} k-${evKind(e)} evc${tier}" data-raw="${esc(e.text)}"><span class="cardw">${lead}</span><div class="body"><div class="t"><b>${esc(P.title)}</b></div><div class="m">${esc(P.meta)}${sc ? ` <span class="sts ${sc}">${esc(st.length > 22 ? st.slice(0, 22) + '…' : st)}</span>` : ''}</div><time>${when}</time></div>${P.badge ? `<span class="pb ${/^-/.test(P.badge) ? 'neg' : 'pos'}">${esc(P.badge)}${(() => { const by = P.st ? +String(P.meta).replace(/[^\d]/g, '') : 0; if (!(by > 0)) return ''; const r = pv / by; return `<i class="roi${r < 0.03 ? ' thin' : ''}">${r < 0.03 ? '⚠️ ' : ''}${(r * 100).toFixed(1)}%</i>`; })()}</span>` : ''}</div>`; }
    return `<div class="ev ${e.e || ''} k-${evKind(e)}">${lead}<div class="body"><div class="t">${esc(tx)}</div><time>${when}</time></div></div>`; };

  function render() {
    { const sp = document.getElementById('splash'); if (sp && !sp.dataset.gone) { sp.dataset.gone = 1; setTimeout(() => sp.classList.add('out'), 350); setTimeout(() => sp.remove(), 900); } }
    const s = st || {};
    const age = s._t ? Date.now() - s._t : Infinity;
    const pill = $('pill'), kind = s.login || s.noTab ? 'out' : s.running ? 'run' : s.paused ? 'pause' : '';
    if (s._t) document.body.classList.remove('loading');
    if (s.ps5) { const p = s.ps5, prog = p.running && p.total ? ' · ' + Math.min(p.done + 1, p.total) + '/' + p.total + (p.cur ? ' · ' + p.cur : '') : ''; $('p5Pill').textContent = (p.running ? 'RUNNING' : 'IDLE') + prog; $('p5Pill').className = 'pill ' + (p.running ? 'on' : 'off');
      const el = $('eaH'); if (p.running && el) { el.hidden = false; el.className = 'eah warn'; el.textContent = '🎮 PS5 routine running' + prog + ' — don\'t start Minty'; } }
    { const full = s.noTab ? 'WEB APP CLOSED' : s.login ? 'LOGGED OUT' : s.statusText || s.status || '—', m = String(full).match(/^([^(]+?)\s*(\(.*)$/);
      // big word on top ("RUNNING"), Minty's counters "(3/19) (7s)" small next to it
      { const word = m ? m[1] : full, el = $('pillTx'); if (el.dataset.w && el.dataset.w !== word) { el.classList.remove('flip'); void el.offsetWidth; el.classList.add('flip'); } el.dataset.w = word; }
      $('pillTx').innerHTML = m ? esc(m[1]) + ` <small class="pt2">${esc(m[2])}</small>` : esc(full); }
    const si = s.signin || (s.login && !s.noTab && s._t ? { step: 'email', webapp: true } : null);
    $('siCard').hidden = !si;
    if (si) {
      $('siErr').hidden = !si.error; $('siErr').textContent = si.error ? '⚠️ EA: ' + si.error : '';
      $('siCreds').style.display = si.step === 'code' || si.step === 'captcha' ? 'none' : 'flex';
      $('siCode').style.display = si.step === 'code' ? 'flex' : 'none';
      $('siTx').textContent = si.step === 'captcha' ? '🧩 EA is showing a CAPTCHA. That one can only be solved on the PC.' : si.step === 'code' ? 'EA wants a verification code. Enter the code it sent you.' : si.webapp ? 'Logged out. Try 🔐 Log in first (often no password needed). If EA wants the password, enter it here — the PC opens EA\'s sign-in and fills it in.' : 'Your EA session expired. Sign in from here — the password goes encrypted to the PC, is typed into EA\'s page and is never stored.';
      $('siPass').style.display = si.step === 'email' || si.step === 'password' || si.step === 'unknown' ? '' : 'none';
    }
    const showWa = !!(s._t && (s.noTab || s.login) && (!si || si.webapp));
    $('waCard').hidden = !showWa;
    if (showWa) { $('waTitle').textContent = s.noTab ? 'Web App is closed' : 'Logged out'; $('waTx').textContent = s.noTab ? 'Open it on the PC from here.' : 'Press the Web App Login button from here.'; $('waBtn').textContent = s.noTab ? '🌐 Open' : '🔐 Log in'; }
    $('hero').className = 'mp st hero ' + (s.running ? 'run' : kind);
    { const p5 = s.ps5 && s.ps5.running, bad = !!(s.login || (s.ea && /limit|captcha/.test(s.ea.state)) || (s._t && Date.now() - s._t > 150000));
      document.body.dataset.st = p5 ? 'ps5' : bad ? 'bad' : s.paused ? 'pause' : s.running ? 'run' : 'idle';
      const pg = $('p5Prog'); if (pg) { const on = !!(p5 && s.ps5.total); pg.hidden = !on; if (on) $('p5ProgBar').style.width = Math.min(100, Math.round((s.ps5.done / s.ps5.total) * 100)) + '%'; } }
    { const live = !!(s.running || s.paused), pr = s.profile && s.profile.preset;
      $('heroSub').textContent = live ? [pr, s.runMin != null ? s.runMin + ' min' : null, s.sph ? s.sph + '/h' : null].filter(Boolean).join(' · ') : '';
      $('runStrip').hidden = !live; document.querySelector('.mh').classList.toggle('idle', !live);
      // flash a tile green when its number goes up
      const prev = render.prev || {}; const bump = (id, v) => { if (v != null && prev[id] != null && v > prev[id]) { const t = $(id).closest('.mp, section'); if (!t) return; t.classList.remove('bump'); void t.offsetWidth; t.classList.add('bump'); } prev[id] = v; };
      // run-progress ring: elapsed vs (elapsed + time left on the bot's Duration)
      { const ring = $('ring'); ring.hidden = !live; if (live) { const m = s.runMin || 0, cd = String(s.countdown || '').match(/(\d+):(\d+):(\d+)/), left = cd ? (+cd[1]) * 60 + (+cd[2]) : null; const f = left != null && m + left > 0 ? m / (m + left) : Math.min(1, m / 60); $('ringV').style.strokeDashoffset = String(213.6 * (1 - Math.max(0.02, Math.min(1, f)))); $('ringT').textContent = m; $('ringS').textContent = left != null ? 'of ' + (m + left >= 90 ? (Math.round((m + left) / 30) / 2) + 'h' : (m + left) + 'm') : 'min'; } }
      // total worth = coins + what's on the transfer list
      { const c = s.coinsReal || s.coins; if (c != null) glide($('worth'), c + (s.listedValue || 0), fmt); else $('worth').textContent = '—'; }
      drawSpark(s.spark || []); drawHours(s.spark || []);
      bump('profit', s.profit); bump('deals', s.deals); bump('daily', s.daily); bump('realP', s.sales && s.sales.net); render.prev = prev; }
    $('pgBox').className = 'mp pg runonly' + (/success|reached|found|ok|done/i.test(s.page1hCls || '') || /reached|found|✓|✔/i.test(s.page1h || '') ? ' ok' : '');
    const stale = s._t && Date.now() - s._t > 150000;
    { const e = s.ea, el = $('eaH'); if (s.ps5 && s.ps5.running) { /* the PS5 line set above stays */ } else if (!e) el.hidden = true; else { el.hidden = false; const hm = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }); const bad = Object.entries(e.codes || {}).filter(([c]) => c !== '401'), n = bad.reduce((a, [, x]) => a + x, 0);   // 401 = session renewal, not a warning
      if (e.state === 'limit') { el.className = 'eah bad'; el.textContent = '🧊 EA limit (soft ban) · ' + (e.last ? e.last.st : '') + ' since ' + hm(e.since); }
      else if (e.state === 'captcha') { el.className = 'eah bad'; el.textContent = '🧩 EA wants a CAPTCHA · since ' + hm(e.since); }
      else if (e.state === 'session') { el.className = 'eah warn'; el.textContent = '🔑 EA session expired · ' + hm(e.since); }
      else if (e.lastSearchOk) { el.className = 'eah ' + (n ? 'warn' : 'good'); el.textContent = '✅ EA OK · searched ' + hm(e.lastSearchOk) + (n ? ' · ' + bad.map(([c, k]) => c + '×' + k).join(' ') + ' in 30 min' : ''); }
      else { el.className = 'eah'; el.textContent = '⚪ EA: no searches yet — checked while the bot runs'; } } }
    $('seen').textContent = s._t ? (stale ? '⚠️ PC not answering since ' + new Date(s._t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' — Chrome closed or PC asleep. The watchdog restarts Chrome within ~2 min.' : ago(s._t)) : '';
    $('runMin').textContent = s.runMin != null ? s.runMin + ' min' : '—';
    $('runMin').className = 'num' + (s.runMin >= 45 ? ' hot' : '');
    const pct = s.runMin != null ? Math.min(100, (s.runMin / 60) * 100) : 0;
    $('runBar').style.width = pct + '%'; $('runBar').style.background = s.runMin >= 45 ? 'var(--warn)' : 'var(--ac)';
    for (const k of ['coins', 'searches', 'deals', 'profit', 'daily']) { const v = s[k]; if (typeof v === 'number') glide($(k), v, fmt); else $(k).textContent = fmt(v); }   // numbers roll to the new value
    silentLabel();
    if (s.dailyCfg && document.activeElement !== $('dsAt')) { $('dsOn').setAttribute('aria-checked', !!s.dailyCfg.on); $('dsAt').value = s.dailyCfg.at || '23:30'; }
    const real = s.coinsReal != null && s.coinsAt && s.coinsAt > Date.now() - 600000;
    { const cv = real ? s.coinsReal : s.coins, el = $('coinsR'), was = +el.dataset.gv; if (typeof cv === 'number') { if (isFinite(was) && was !== cv) { const c = cv > was ? 'tickUp' : 'tickDn'; el.classList.remove('tickUp', 'tickDn'); void el.offsetWidth; el.classList.add(c); } glide(el, cv, fmt); } else el.textContent = fmt(cv); }
    $('coinsSub').textContent = real ? 'EA · ' + ago(s.coinsAt) + (s.coins != null && s.coins !== s.coinsReal ? ' · Web App ' + fmt(s.coins) : '') : 'Web App · tap to ask EA';
    document.querySelectorAll('[data-ce]').forEach((b) => b.classList.toggle('on', +b.dataset.ce === (s.coinEvery || 0)));
    const sa = s.sales; if (sa) { const el = $('realP'), was = +el.dataset.gv; if (isFinite(was) && sa.net > was) { const d = sa.net - was, c = document.createElement('span'); c.className = 'gain'; c.textContent = '+' + fmt(d); el.parentNode.style.position = 'relative'; el.parentNode.appendChild(c); setTimeout(() => c.remove(), 2600); el.classList.remove('pulse'); void el.offsetWidth; el.classList.add('pulse'); } glide(el, sa.net, (v) => (v >= 0 ? '+' : '') + fmt(v)); } else $('realP').textContent = '—'; $('realP').className = 'num ' + (sa && sa.net < 0 ? 'neg' : '') + ($('realP').classList.contains('pulse') ? ' pulse' : ''); { const y = (() => { const d0 = new Date(); d0.setHours(0, 0, 0, 0); const a0 = d0.getTime() - 86400000, ok = (salesCache || []).filter((x) => x.net != null && x.bought > 0 && x.t >= a0 && x.t < d0.getTime()); return ok.length ? ok.reduce((t, x) => t + x.net, 0) : null; })();
      $('realSub').innerHTML = sa ? esc(sa.n + ' sold today' + (sa.unknown ? ' · ' + sa.unknown + ' not counted' : '')) + (y != null ? ` · <span class="yday">yesterday ${y >= 0 ? '+' : ''}${fmt(y)}${sa.net > y ? ' ↑' : sa.net < y ? '' : ''}</span>` : '') : ''; }
    $('listedN').textContent = s.listed != null ? s.listed : '—'; if (s.listedValue) glide($('listedV'), s.listedValue, (v) => fmt(v) + ' total'); else $('listedV').textContent = '';
    { const pc = s.pc, el = $('pcBat'); if (el) { const show = pc && pc.pct != null && !pc.charging; el.hidden = !show; if (show) { el.className = 'eah ' + (pc.pct <= 30 ? 'bad' : 'warn'); el.textContent = '🔋 On battery ' + pc.pct + '%' + (pc.mins > 0 && pc.mins < 2000 ? ' · ~' + (pc.mins >= 60 ? Math.floor(pc.mins / 60) + 'h ' : '') + (pc.mins % 60) + 'm left' : '') + ' · plug in'; } } }
    drawWp();
    if (s.push) { $('pushOn').setAttribute('aria-checked', !!s.push.on); $('pushTopic').value = s.push.topic || ''; }
    document.body.classList.toggle('stale', !!(s._t && Date.now() - s._t > 120000));
    drawMore(s.more);
    if (s.presets) { const o = '<option value="">Preset to delete…</option>' + s.presets.map((n) => `<option>${esc(n)}</option>`).join(''); if ($('psDel').dataset.h !== o) { $('psDel').innerHTML = o; $('psDel').dataset.h = o; } }
    if (!flEdit) drawFilters(s.filters); else $('flSave').hidden = false;
    if (s.sched && !schDirty && document.activeElement.tagName !== 'INPUT') { $('schOn').setAttribute('aria-checked', !!s.sched.on); $('schStart').value = s.sched.start || ''; $('schStop').value = s.sched.stop || ''; }
    { const g = s.goals || {}, box = $('goalBox'), live = !!(s.running || s.paused); const useP = g.profit > 0, tgt = useP ? g.profit : g.deals, cur = useP ? (s.profit || 0) : (s.deals || 0);
      box.hidden = !(live && tgt > 0); if (!box.hidden) { const pc = Math.max(0, Math.min(100, Math.round((cur / tgt) * 100))); $('goalTx').textContent = '🎯 Goal: ' + (useP ? fmt(cur) + ' / ' + fmt(tgt) + ' profit' : cur + ' / ' + tgt + ' deals'); $('goalPct').textContent = pc + '%'; $('goalBar').style.width = pc + '%'; box.classList.toggle('done', pc >= 100); if (pc >= 100 && (render.goalPc || 0) < 100 && render.goalPc != null) window.mrConfetti && window.mrConfetti(); render.goalPc = pc; } }
    if (s.goals && !gDirty && document.activeElement.tagName !== 'INPUT') { $('gDeals').value = s.goals.deals || 0; $('gProfit').value = s.goals.profit ? fmt(s.goals.profit) : 0; }
    const tdd = s.todayDeals; $('todayBox').hidden = !tdd || !tdd.won;
    if (tdd && tdd.won) $('todayBox').innerHTML = `<span><b>${tdd.won}</b><i>bought today</i></span><span><b>${fmt(tdd.spent)}</b><i>spent</i></span><span class="pos"><b class="pos">+${fmt(tdd.potential)}</b><i>potential</i></span>`;
    $('vers').textContent = 'App v44 · PC extension ' + (s.ext || '(updates on its next report)');
    $('page1h').textContent = s.page1h || '—'; $('countdown').textContent = s.countdown || '—';
    $('sph').textContent = s.sph ? s.sph : '—'; $('sph').className = 'num' + (s.sph > 300 ? ' hot' : ''); $('sphW').hidden = !s.sph;
    const td = s.todayDelta; $('todayDelta').textContent = td == null ? '—' : (td >= 0 ? '+' : '') + fmt(td); $('todayDelta').className = 'num ' + (td > 0 ? 'pos' : td < 0 ? 'neg' : '');
    const c = s.cycle || {}; $('cyc').textContent = c.on ? (s.cycDone || 0) + '/' + c.max : 'Off';
    if (!cycDirty && s.cycle) { $('cycOn').setAttribute('aria-checked', !!c.on); if (document.activeElement.tagName !== 'INPUT') { $('cRun').value = c.runMin; $('cRest').value = c.restMin; $('cMax').value = c.max; } }
    if (s.restUntil && !s.running && !s.paused && s.restUntil > Date.now() - 60000) { $('pillTx').textContent = 'RESTING · restart ' + new Date(s.restUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); $('hero').className = 'mp st hero rest';
      { const ring = $('ring'), tot = ((s.cycle && s.cycle.restMin) || 15) * 60000, left = Math.max(0, s.restUntil - Date.now()); ring.hidden = false; $('ringV').style.strokeDashoffset = String(213.6 * (1 - Math.max(0.02, Math.min(1, left / tot)))); $('ringT').textContent = Math.ceil(left / 60000); $('ringS').textContent = 'min rest'; } }
    $('range').textContent = s.range ? fmt(s.range[0]) + ' – ' + fmt(s.range[1]) : '—';
    const pk = s.profile && s.profile.key;
    $('profile').textContent = s.profile && s.profile.preset ? s.profile.preset : pk ? PROFILES.find((p) => p[0] === pk)[1] : s.profile && s.profile.wait ? s.profile.wait + ' · ' + s.profile.cycle + ' · ' + s.profile.pause : '—';
    document.querySelectorAll('[data-prof]').forEach((c) => c.classList.toggle('on', c.dataset.prof === pk));
    if (s.presets && s.presets.length) {
      const act = s.profile && s.profile.preset, pv = s.presetVals || {};
      const html = s.presets.map((n) => `<button class="chip${n === act ? ' on' : ''}" data-preset="${esc(n)}"><span style="flex:1;min-width:0"><span class="n">${esc(n)}</span>${pv[n] ? mLines([pv[n].wait, pv[n].cycle, pv[n].pause]) : '<span class="d">Values show after it is loaded once</span>'}</span><span class="ck"></span></button>`).join('');
      if ($('presets').dataset.h !== html) { $('presets').innerHTML = html; $('presets').dataset.h = html; }
      if ($('presetsLive').dataset.h !== html) { $('presetsLive').innerHTML = html; $('presetsLive').dataset.h = html; }
    }
    $('profNote').innerHTML = s.profile && s.profile.wait ? '<span class="n" style="color:var(--tx)">In the bot now (Settings → Auto Buyer)' + (s.profile.readAt ? ' · read ' + new Date(s.profile.readAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '') + '</span>' + mLines([s.profile.wait, s.profile.cycle, s.profile.pause]) : 'Not read yet — the values are read from the bot\'s Settings the next time the Web App loads while the bot is stopped.';
    if (s.chain && document.activeElement !== $('chCool')) $('chCool').value = s.chain.coolMin || 30;
    { const h = s.chainHist || [], el = $('chHist'); if (el) { if (!h.length) el.innerHTML = ''; else { const done = h.filter((x) => x.result === 'clean' || x.result === 'banned again'), good = done.filter((x) => x.result === 'clean').length;
      el.innerHTML = (done.length ? `<div class="rate">Worked ${good} of ${done.length} times (no ban in the 10 min after the restart)</div>` : '') + h.slice().reverse().slice(0, 5).map((x) => `<div class="ch ${x.result === 'clean' ? 'ok' : x.result === 'banned again' ? 'bad' : 'wait'}"><span>${new Date(x.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}</span><span>${x.ps5 === 'ok' ? '🎮 routine ✅' : '🎮 routine ❌ · cool-down'}</span><b>${x.result === 'clean' ? 'ban lifted' : x.result === 'banned again' ? 'ban came back' : 'checking…'}</b></div>`).join(''); } } }
    if (s.chain) { $('chOn').setAttribute('aria-checked', !!s.chain.on); for (const [id, k] of [['chMin', 'min'], ['chMax', 'max'], ['chDay', 'perDay']]) if (document.activeElement !== $(id)) $(id).value = k === 'perDay' ? s.chain[k] : fmt(s.chain[k]); }
    { const c = s.chainSt || {}; $('chCancel').hidden = !c.stage; $('chTx').textContent = c.stage === 'ps5' ? '🎮 Running the PS5 routine since ' + new Date(c.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '…' : c.stage === 'web' ? '🌐 Bringing the Web App back…' : c.n ? 'Ran ' + c.n + '× today.' : ''; }
    $('rcOn').setAttribute('aria-checked', !!s.resumeCoins); $('rcTx').textContent = s.coinWait ? '⏳ Waiting for the balance to reach ' + fmt(Math.round((s.stopBelow || 0) * 1.1)) + '…' : '';
    $('riskTx').textContent = s.risk ? (s.risk.n ? `Learned from your runs: ${s.risk.n} soft ban${s.risk.n > 1 ? 's' : ''}, the earliest at ${Math.round(s.risk.sph / 0.9)}/h. Set the limit below that.` : 'Your runs so far: no soft bans recorded, so no limit is needed yet. Turn it on if you want a safety cap.') : '';
    if (s.limit) { $('limOn').setAttribute('aria-checked', !!s.limit.on); if (document.activeElement !== $('limSph')) $('limSph').value = s.limit.sph; }
    $('limTx').textContent = s.limitUntil ? '⏸ Paused by the limiter — resumes at ' + new Date(s.limitUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    if (document.activeElement !== $('sb')) $('sb').value = s.stopBelow != null ? fmt(s.stopBelow) : '';
    const off = !s._t ? 'No word from the PC yet. Tap ↻ and wait up to 30 s — Chrome must be open on the PC.' : age > 600000 ? 'Last update ' + ago(s._t) + '. Tap ↻ — if nothing comes, the PC may be asleep or the Web App tab closed.' : '';
    $('offline').hidden = !off; $('offTxt').textContent = off;
    { const fq = norm(($('fSearch') || {}).value), list = events.filter((e) => (feedF === 'all' || evKind(e) === feedF) && (!fq || norm(e.text).includes(fq))).slice(0, 80); let last = '', h = '';
      const fold = []; for (const e of list) { const p = fold[fold.length - 1]; if (p && p.e.text === e.text && p.e.t - e.t < 15 * 60000) p.n++; else fold.push({ e, n: 1 }); }
      for (const { e, n } of fold) { const dl = dayLabel(e.t); if (dl !== last) { h += `<div class="dayh">${dl}</div>`; last = dl; } h += n > 1 ? evHtml(e).replace('</time>', `</time><span class="rep">×${n} in a row</span>`) : evHtml(e); }
      { const top = events[0] ? events[0].t : 0, prevTop = render.feedTop || 0; render.feedTop = top; if (prevTop && top > prevTop) { const nwN = events.filter((e) => e.t > prevTop).length; let i = 0; h = h.replace(/<div class="ev /g, (m0) => (i++ < nwN ? '<div class="ev nw ' : m0)); } }
      $('feed').innerHTML = h || `<div class="empty">${events.length ? 'Nothing of this kind yet.' : 'No events yet. Deals, stops and warnings show up here.'}</div>`;
      for (const b of document.querySelectorAll('#fchips button')) b.classList.toggle('on', b.dataset.f === feedF); }
    $('feedMini').innerHTML = events.length ? events.slice(0, 3).map(evHtml).join('') : '<div class="empty">Nothing yet.</div>';
    const unread = tab === 'feed' ? 0 : events.filter((e) => e.t > seenCount).length;
    $('badge').hidden = !unread; $('badge').textContent = unread > 9 ? '9+' : unread;
  }
  // the relay counts every message per day: ask for status only every 3 minutes while the app is on screen
  setInterval(() => { if (ctx && !document.hidden) send('hello'); }, 45000); // keeps the PC sending live numbers while the app is on screen
  setInterval(render, 15000);
  $('refresh').onclick = () => { send('hello'); toast('Asking the PC…'); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) revive(); });

  drawSettings(); drawDeals(); showBotSub(); applyLang(ls.get('mr.lang', 'en'));
  const s0 = secretFrom(location.hash) || ls.get('mr.secret', null), d0 = dbFrom(location.hash) || ls.get('mr.db', null);
  if (s0 && d0) pair(s0, d0); else { $('pair').hidden = false; conn('', 'Not paired'); }
}
// scrolling tab strips: fade the right edge only while there is more to see
(() => { const upd = (el) => el.classList.toggle('atend', el.scrollLeft + el.clientWidth >= el.scrollWidth - 4);
  document.querySelectorAll('.segs').forEach((el) => { el.addEventListener('scroll', () => upd(el), { passive: true }); upd(el); });
  window.addEventListener('resize', () => document.querySelectorAll('.segs').forEach(upd)); setTimeout(() => document.querySelectorAll('.segs').forEach(upd), 800); })();

// long helper texts in Setup/Bot: show two lines, tap to read the rest
(() => { const mark = () => document.querySelectorAll('.view[data-v="setup"] .small, .view[data-v="bot"] .small').forEach((el) => {
    if (el.dataset.clamp || el.closest('button') || el.querySelector('input,button,select')) return; if ((el.textContent || '').trim().length < 110) return;
    el.dataset.clamp = 1; el.classList.add('clamp'); el.addEventListener('click', () => el.classList.toggle('open')); });
  mark(); setTimeout(mark, 1500); document.addEventListener('click', (e) => { if (e.target.closest('[data-tab],.grp summary')) setTimeout(mark, 300); }); })();

{ const ps = document.getElementById('p5Shot'); if (ps) ps.addEventListener('click', (e) => { if (e.target.tagName === 'IMG') ps.classList.toggle('open'); }); }
// never leave the splash up (pairing screen, offline start): it goes after 2.5 s at the latest
setTimeout(() => { const sp = document.getElementById('splash'); if (sp) { sp.classList.add('out'); setTimeout(() => sp.remove(), 600); } }, 2500);

// EA tax calculator: EA keeps 5% of the sale price
{ const nm = (v) => +String(v || '').replace(/[^\d]/g, '') || 0, f = (n) => Math.round(n).toLocaleString('en-US');
  const calc = () => { const b = nm(document.getElementById('cBuy').value), sl = nm(document.getElementById('cSell').value), out = document.getElementById('cOut');
    if (!b && !sl) { out.innerHTML = '<span class="small">Type the prices — EA keeps 5% of every sale.</span>'; return; }
    const net = Math.floor(sl * 0.95) - b, be = Math.ceil(b / 0.95), pct = b ? (net / b) * 100 : 0;
    out.innerHTML = `<div><b class="${net >= 0 ? 'pos' : 'neg'}">${sl ? (net >= 0 ? '+' : '') + f(net) : '—'}</b><span>profit after tax</span></div><div><b>${b ? f(be) : '—'}</b><span>sell at least</span></div><div><b class="${pct >= 0 ? 'pos' : 'neg'}">${sl && b ? pct.toFixed(1) + '%' : '—'}</b><span>return</span></div>`; };
  ['cBuy', 'cSell'].forEach((id) => { const el = document.getElementById(id); if (!el) return; el.addEventListener('input', () => { const n = nm(el.value); el.value = n ? n.toLocaleString('en-US') : ''; calc(); }); }); }

// sliding pill under the active tab in the bottom bar
(() => { const nav = document.getElementById('nav'); if (!nav) return; const pill = document.createElement('span'); pill.className = 'navpill'; nav.prepend(pill);
  const move = (instant) => { const b = nav.querySelector('button.on'); if (!b) return; const r = b.getBoundingClientRect(), n = nav.getBoundingClientRect(); if (instant) pill.style.transition = 'none'; pill.style.width = r.width + 'px'; pill.style.height = r.height + 'px'; pill.style.transform = `translate(${r.left - n.left}px, ${r.top - n.top}px)`; if (instant) { void pill.offsetWidth; pill.style.transition = ''; } };
  new MutationObserver(() => move(false)).observe(nav, { subtree: true, attributes: true, attributeFilter: ['class'] }); window.addEventListener('resize', () => move(true)); setTimeout(() => move(true), 300); })();
// the refresh button spins while it asks the PC
{ const rb = document.getElementById('refresh'); if (rb) rb.addEventListener('click', () => { rb.classList.remove('spin'); void rb.offsetWidth; rb.classList.add('spin'); }); }

// a soft light follows the finger on the wallet tiles
document.querySelectorAll('.wallet .mp').forEach((t) => { const g = document.createElement('span'); g.className = 'tglow'; t.appendChild(g);
  const at = (e) => { const r = t.getBoundingClientRect(); t.style.setProperty('--mx', (e.clientX - r.left) + 'px'); t.style.setProperty('--my', (e.clientY - r.top) + 'px'); };
  t.addEventListener('pointerdown', (e) => { at(e); t.classList.add('lit'); }); t.addEventListener('pointermove', at, { passive: true });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((k) => t.addEventListener(k, () => t.classList.remove('lit'))); });

// confetti (goal reached)
window.mrConfetti = () => { if (matchMedia('(prefers-reduced-motion: reduce)').matches) return; const cols = ['#facc15', '#fde68a', '#3ee07f', '#5eead4', '#a78bfa', '#f472b6'];
  for (let i = 0; i < 46; i++) { const c = document.createElement('i'); c.className = 'conf'; c.style.left = Math.random() * 100 + 'vw'; c.style.background = cols[i % cols.length]; c.style.setProperty('--dx', (Math.random() * 120 - 60) + 'px'); c.style.setProperty('--r', (Math.random() * 720 - 360) + 'deg'); c.style.setProperty('--t', (1.4 + Math.random() * 1.2) + 's'); c.style.animationDelay = Math.random() * 0.3 + 's'; document.body.appendChild(c); setTimeout(() => c.remove(), 3200); } };
// soft chime (off by default; iPhone only plays sound after the first tap in the app)
{ let ac = null; const on = () => { try { return JSON.parse(localStorage.getItem('mr.sound')) === true; } catch (e) { return false; } };
  const unlock = () => { if (!ac && on()) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { /* no audio */ } } if (ac && ac.state === 'suspended') ac.resume(); };
  document.addEventListener('pointerdown', unlock, { passive: true });
  window.mrChime = (kind) => { if (!on()) return; unlock(); if (!ac) return; const t = ac.currentTime, notes = kind === 'sale' ? [784, 988, 1319] : [659, 880];
    notes.forEach((f, i) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(0, t + i * 0.09); g.gain.linearRampToValueAtTime(0.12, t + i * 0.09 + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.09 + 0.45); o.connect(g).connect(ac.destination); o.start(t + i * 0.09); o.stop(t + i * 0.09 + 0.5); }); };
  const sw = document.getElementById('sndOn'); if (sw) { sw.setAttribute('aria-checked', on()); sw.addEventListener('click', () => { const v = !on(); localStorage.setItem('mr.sound', JSON.stringify(v)); sw.setAttribute('aria-checked', v); if (v) { unlock(); setTimeout(() => window.mrChime('sale'), 60); } }); } }

// tap a deal in the feed: the card flips and shows the numbers behind it
{ const back = (t) => { const n = (x) => +String(x).replace(/[^\d]/g, ''), f = (v) => Math.round(v).toLocaleString('en-US'); let m;
    if ((m = t.match(/Sold (.+?) for ([\d,]+).*?net ([+-][\d,]+).*?bought ([\d,]+)/))) { const sell = n(m[2]), buy = n(m[4]), tax = Math.round(sell * 0.05), net = sell - tax - buy;
      return `<div class="bk"><b>${m[1]}</b><div class="bkg"><span>Bought</span><i>${f(buy)}</i><span>Sold</span><i>${f(sell)}</i><span>EA tax 5%</span><i class="neg">−${f(tax)}</i><span>Net</span><i class="${net >= 0 ? 'pos' : 'neg'}">${net >= 0 ? '+' : ''}${f(net)}</i><span>Return</span><i>${buy ? ((net / buy) * 100).toFixed(1) + '%' : '—'}</i></div></div>`; }
    if ((m = t.match(/Bought (.+?) · ([\d,]+) · ([+-][\d,]+)/))) { const buy = n(m[2]), exp = n(m[3]) * (m[3][0] === '-' ? -1 : 1), sellAt = Math.ceil((buy + exp) / 0.95);
      return `<div class="bk"><b>${m[1]}</b><div class="bkg"><span>Paid</span><i>${f(buy)}</i><span>Expected profit</span><i class="pos">+${f(exp)}</i><span>Sell at least</span><i>${f(Math.ceil(buy / 0.95))}</i><span>Target price</span><i>${f(sellAt)}</i></div></div>`; }
    return null; };
  document.addEventListener('click', (e) => { const c = e.target.closest('#feed .evc, #dban .evc'); if (!c || e.target.closest('a,button')) return; const txt = c.dataset.raw || c.textContent;
    if (!c.querySelector('.bk')) { const h = back(txt); if (!h) return; c.insertAdjacentHTML('beforeend', h); }
    c.classList.add('flipping'); setTimeout(() => { c.classList.toggle('showback'); c.classList.remove('flipping'); c.classList.add('flipin'); setTimeout(() => c.classList.remove('flipin'), 260); }, 170); }); }
// a big sale makes it rain coins
window.mrCoins = () => { if (matchMedia('(prefers-reduced-motion: reduce)').matches) return; for (let i = 0; i < 26; i++) { const c = document.createElement('i'); c.className = 'coin'; c.style.left = (Math.random() * 96) + 'vw'; c.style.setProperty('--t', (1.3 + Math.random() * 1.1) + 's'); c.style.setProperty('--r', (Math.random() * 900 - 450) + 'deg'); c.style.animationDelay = (Math.random() * 0.5) + 's'; c.style.width = c.style.height = (14 + Math.random() * 10) + 'px'; document.body.appendChild(c); setTimeout(() => c.remove(), 3300); } };

// colour theme + compact view (kept on this phone)
{ const R = document.documentElement, get = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  const mark = () => document.querySelectorAll('#accs [data-acc]').forEach((b) => b.classList.toggle('on', b.dataset.acc === get('mr.acc', 'teal')));
  document.querySelectorAll('#accs [data-acc]').forEach((b) => b.addEventListener('click', () => { const a = b.dataset.acc; localStorage.setItem('mr.acc', JSON.stringify(a)); if (a === 'teal') delete R.dataset.acc; else R.dataset.acc = a; mark(); }));
  mark(); const cs = document.getElementById('cmpOn'); if (cs) { cs.setAttribute('aria-checked', get('mr.compact', false)); cs.addEventListener('click', () => { const v = !get('mr.compact', false); localStorage.setItem('mr.compact', JSON.stringify(v)); cs.setAttribute('aria-checked', v); if (v) R.dataset.compact = '1'; else delete R.dataset.compact; }); } }

// "Share today": draws a summary picture of the day and opens the phone's share sheet
{ const btn = document.getElementById('shareDay'); if (btn) btn.addEventListener('click', async () => {
    let st = {}; try { st = JSON.parse(localStorage.getItem('mr.status')) || {}; } catch (e) { /* none */ }
    let sl = []; try { sl = JSON.parse(localStorage.getItem('mr.sales')) || []; } catch (e) { /* none */ }
    const d0 = new Date(); d0.setHours(0, 0, 0, 0); const today = sl.filter((x) => x.t >= d0.getTime() && x.net != null && x.bought > 0);
    const sa = st.sales || {}, td = st.todayDeals || {}, net = sa.net != null ? sa.net : today.reduce((a, x) => a + x.net, 0);
    const best = today.slice().sort((a, b) => b.net - a.net)[0];
    const W = 1080, H = 1350, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
    const css = getComputedStyle(document.documentElement), ac = (css.getPropertyValue('--ac') || '#00adb5').trim(), acl = (css.getPropertyValue('--acl') || '#3fdde4').trim();
    const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#0d1418'); bg.addColorStop(1, '#141024'); g.fillStyle = bg; g.fillRect(0, 0, W, H);
    const glow = g.createRadialGradient(W * 0.2, 120, 0, W * 0.2, 120, 700); glow.addColorStop(0, ac + '55'); glow.addColorStop(1, 'transparent'); g.fillStyle = glow; g.fillRect(0, 0, W, H);
    const fmt2 = (n) => Math.round(n).toLocaleString('en-US'), F = (w, sz) => `${w} ${sz}px -apple-system, "SF Pro Display", Inter, Arial`;
    g.fillStyle = '#fff'; g.font = F(800, 46); g.fillText('MR Remote', 80, 120); g.fillStyle = 'rgba(255,255,255,.55)'; g.font = F(600, 34); g.fillText(new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }), 80, 172);
    g.fillStyle = 'rgba(255,255,255,.6)'; g.font = F(700, 34); g.fillText('REAL PROFIT TODAY', 80, 330);
    g.fillStyle = net >= 0 ? '#3ee07f' : '#f87171'; g.font = F(900, 150); g.fillText((net >= 0 ? '+' : '') + fmt2(net), 72, 480);
    const box = (x, y, w, label, val) => { g.fillStyle = 'rgba(255,255,255,.06)'; g.beginPath(); g.roundRect(x, y, w, 170, 28); g.fill(); g.fillStyle = 'rgba(255,255,255,.55)'; g.font = F(700, 28); g.fillText(label, x + 32, y + 58); g.fillStyle = '#fff'; g.font = F(800, 56); g.fillText(val, x + 32, y + 132); };
    box(80, 560, 290, 'SOLD', String(sa.n || today.length || 0)); box(395, 560, 290, 'BOUGHT', String(td.won || 0)); box(710, 560, 290, 'POTENTIAL', td.potential ? '+' + fmt2(td.potential / 1000) + 'K' : '—');
    // hour bars
    const per = new Array(24).fill(0); let prev = 0; for (const [t, cum] of (st.spark || [])) { per[new Date(t).getHours()] += cum - prev; prev = cum; }
    const hi = Math.max(1, ...per.map(Math.abs)), bx = 80, by = 1000, bw = (W - 160) / 24;
    g.fillStyle = 'rgba(255,255,255,.55)'; g.font = F(700, 28); g.fillText('BY HOUR', 80, 800);
    per.forEach((v, h) => { const bh = Math.max(v ? 8 : 4, (Math.abs(v) / hi) * 160); g.fillStyle = v > 0 ? acl : v < 0 ? '#f87171' : 'rgba(255,255,255,.08)'; g.beginPath(); g.roundRect(bx + h * bw + 4, v >= 0 ? by - bh : by, bw - 8, bh, 6); g.fill(); });
    if (best) { g.fillStyle = 'rgba(250,204,21,.12)'; g.beginPath(); g.roundRect(80, 1080, W - 160, 150, 28); g.fill(); g.strokeStyle = 'rgba(250,204,21,.5)'; g.lineWidth = 3; g.stroke(); g.fillStyle = '#fde68a'; g.font = F(700, 28); g.fillText('⭐ BEST DEAL', 112, 1135); g.fillStyle = '#fff'; g.font = F(800, 46); g.fillText(String(best.name || '').slice(0, 22) + (best.rating ? ' (' + best.rating + ')' : ''), 112, 1195); g.fillStyle = '#3ee07f'; g.textAlign = 'right'; g.fillText('+' + fmt2(best.net), W - 112, 1195); g.textAlign = 'left'; }
    g.fillStyle = 'rgba(255,255,255,.3)'; g.font = F(600, 26); g.fillText('EA FC 27 · Ultimate Team', 80, 1300);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png')); const file = new File([blob], 'mr-remote-today.png', { type: 'image/png' });
    try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Today' }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
    const u = URL.createObjectURL(blob), w = window.open(u, '_blank'); if (!w) { const a = document.createElement('a'); a.href = u; a.download = 'mr-remote-today.png'; a.click(); } }); }

// ---- hero: faint 14-day profit line drawn behind the status ----
(function () {
  function draw() {
    const h = document.getElementById('hero'); if (!h) return;
    let D = null; try { D = JSON.parse(localStorage.getItem('mr.days') || 'null'); } catch (e) { /* bad cache */ }
    let sv = h.querySelector('.hspark');
    if (!D) { if (sv) sv.remove(); return; }
    const vals = [], d = new Date(); d.setHours(12, 0, 0, 0);
    for (let i = 13; i >= 0; i--) { const x = new Date(d); x.setDate(d.getDate() - i); const k = x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); vals.push(D[k] ? +D[k].v || 0 : 0); }
    if (vals.filter((v) => v !== 0).length < 2) { if (sv) sv.remove(); return; }
    const W = 300, H = 60, mx = Math.max(...vals, 1), mn = Math.min(0, ...vals);
    const pts = vals.map((v, i) => [6 + (i / 13) * (W - 12), H - 5 - ((v - mn) / (mx - mn || 1)) * (H - 12)]);
    const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
    const last = pts[pts.length - 1];
    const html = `<defs><linearGradient id="hsg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><path class="ar" d="${line} L${W} ${H} L0 ${H} Z" fill="url(#hsg)"/><path class="ln" d="${line}" fill="none" stroke="rgba(255,255,255,.5)" stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round" pathLength="1"/><circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="2.6" fill="#fff"/>`;
    if (!sv) { sv = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); sv.setAttribute('class', 'hspark'); sv.setAttribute('viewBox', '0 0 ' + W + ' ' + H); sv.setAttribute('preserveAspectRatio', 'none'); sv.setAttribute('aria-hidden', 'true'); h.insertBefore(sv, h.firstChild); }
    if (sv.dataset.k !== line) { sv.dataset.k = line; sv.innerHTML = html; sv.classList.remove('in'); void sv.getBoundingClientRect(); sv.classList.add('in'); }
  }
  window.mrSpark = draw; setTimeout(draw, 0);
})();
