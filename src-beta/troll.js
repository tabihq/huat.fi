// Trollbox: a small public chat docked at the bottom of the screen. Messages travel through ntfy.sh, a free public
// message relay that needs no account: a visitor's browser posts to one shared topic and listens to it. Nothing is
// contacted until the visitor opens the chat. Everything received is treated as plain text from a stranger.
(function () {
  const RELAY = 'https://ntfy.sh/huatfi-trollbox';
  // Wiping the chat: set this to the current time in seconds (date +%s). Nothing written before it is asked for or
  // shown. The relay itself cannot be emptied from here; it drops messages by itself after about 12 hours.
  const WIPED = 1796577190;   // 6 Dec 2026, 17:13 UTC
  const $ = id => document.getElementById(id);
  const tab = $('trolltab'), panel = $('trollpanel'), log = $('trolllog'), badge = $('trollnew'), who = $('trollwho'), note = $('trollnote');
  const join = $('trolljoin'), send = $('trollsend'), nameBox = $('trollname'), textBox = $('trolltext');
  const NOTE = note.textContent;
  const get = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const put = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  // Control characters and the invisible marks that can flip or hide text are removed, so a message cannot disguise itself.
  const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  let name = clean(get('huat.chat.name'), 20);
  let me = get('huat.chat.id');
  if (!/^[0-9a-f]{6}$/.test(me || '')) { me = Array.from(crypto.getRandomValues(new Uint8Array(3)), b => b.toString(16).padStart(2, '0')).join(''); put('huat.chat.id', me); }
  const seen = new Set();
  let stream = null, unread = 0, lastSent = 0;

  function say(text) { note.textContent = text || NOTE; note.classList.toggle('warn', !!text); }
  function row(d) {
    if (!d || d.event !== 'message' || seen.has(d.id) || d.time < WIPED) return;
    seen.add(d.id);
    let body;
    try { body = JSON.parse(d.message); } catch (e) { return; }
    if (!body || typeof body !== 'object') return;
    const n = clean(body.n, 20), m = clean(body.m, 300), k = /^[0-9a-f]{6}$/.test(body.k) ? body.k : '';
    if (!n || !m) return;
    const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    const line = document.createElement('div'), time = document.createElement('time'), by = document.createElement('b'), tag = document.createElement('i'), text = document.createElement('span');
    line.className = 'troll-row' + (k && k === me ? ' mine' : '');
    time.textContent = new Date(d.time * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    by.textContent = n;
    // The three characters after a name belong to the browser that wrote it, so two people using one name can be told apart.
    by.style.color = 'hsl(' + (parseInt(k || '0', 16) % 360) + ' 65% 68%)';
    tag.textContent = k ? '#' + k.slice(0, 3) : '';
    text.textContent = m;
    line.append(time, by, tag, text);
    log.appendChild(line);
    while (log.children.length > 300) log.firstChild.remove();
    if (atEnd || (k && k === me)) log.scrollTop = log.scrollHeight;
    if (panel.hidden && Date.now() / 1000 - d.time < 20) { unread++; badge.textContent = unread > 99 ? '99+' : unread; badge.hidden = false; }
  }
  function connect() {
    if (stream) return;
    // the last 12 hours first (or less, back to the last wipe), then new messages as they are written
    stream = new EventSource(RELAY + '/sse?since=' + Math.max(WIPED, Math.floor(Date.now() / 1000) - 43200));
    stream.onmessage = e => { try { row(JSON.parse(e.data)); } catch (err) {} };
    stream.onopen = () => { who.classList.add('on'); };
    stream.onerror = () => { who.classList.remove('on'); };   // the browser reconnects by itself; repeats are skipped by id
  }
  function showName() {
    who.textContent = name ? name + ' #' + me.slice(0, 3) : 'not joined';
    who.title = name ? 'Click to change your username' : '';
    join.hidden = !!name; send.hidden = !name;
  }
  function open(yes) {
    panel.hidden = !yes;
    tab.setAttribute('aria-expanded', yes);
    put('huat.chat.open', yes ? '1' : '');
    if (!yes) return;
    unread = 0; badge.hidden = true;
    connect();
    log.scrollTop = log.scrollHeight;
    (name ? textBox : nameBox).focus({ preventScroll: true });
  }
  tab.addEventListener('click', () => open(panel.hidden));
  $('trollclose').addEventListener('click', () => open(false));
  who.addEventListener('click', () => { if (name) { nameBox.value = name; name = ''; showName(); nameBox.focus(); } });
  join.addEventListener('submit', e => {
    e.preventDefault();
    const n = clean(nameBox.value, 20);
    if (!n) return;
    name = n; put('huat.chat.name', n); showName(); say(''); textBox.focus();
  });
  send.addEventListener('submit', async e => {
    e.preventDefault();
    const m = clean(textBox.value, 280);
    if (!m || !name) return;
    if (Date.now() - lastSent < 1500) return say('One message every couple of seconds, please.');
    lastSent = Date.now();
    textBox.value = '';
    try {
      const r = await fetch(RELAY, { method: 'POST', body: JSON.stringify({ n: name, m, k: me }) });
      if (r.status === 429) { textBox.value = m; return say('The chat service is limiting how fast you can post. Wait a minute and try again.'); }
      if (!r.ok) throw new Error(r.status);
      say('');
    } catch (err) { textBox.value = m; say('That message could not be sent. Check your connection and try again.'); }
  });
  showName();
  // Someone who has used the chat before stays connected, so the tab can show how many new messages came in.
  if (get('huat.chat.open')) open(true); else if (name) connect();
})();
