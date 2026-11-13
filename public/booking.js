'use strict';
/* Public meeting booking page: pick a day, pick a time, enter details. */
(function () {
  const app = document.getElementById('app');
  if (!app) return;
  const slug = app.dataset.slug, days = JSON.parse(app.dataset.days || '[]'), maxDays = Number(app.dataset.max) || 30, today = app.dataset.today;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dates = [];
  const start = new Date(today + 'T12:00:00Z');
  for (let i = 0; i <= maxDays && dates.length < 21; i++) {
    const d = new Date(start.getTime() + i * 864e5);
    if (days.includes(d.getUTCDay())) dates.push(d.toISOString().slice(0, 10));
  }
  let date = null, time = null;
  const label = iso => { const d = new Date(iso + 'T12:00:00Z'); return { dow: d.toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' }), day: d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' }) }; };
  function render(slots) {
    app.innerHTML = `<div class="days" role="group" aria-label="Choose a day">${dates.map(d => { const l = label(d); return `<button type="button" class="day" data-date="${d}" aria-pressed="${d === date}">${l.dow}<small>${l.day}</small></button>`; }).join('')}</div>
      <div id="slots">${!date ? '<p class="muted" style="margin-top:14px">Choose a day to see available times.</p>' : slots === null ? '<p class="muted" style="margin-top:14px">Loading times…</p>'
      : slots.length ? `<div class="slots" role="group" aria-label="Choose a time">${slots.map(t => `<button type="button" class="slot" data-time="${t}" aria-pressed="${t === time}">${t}</button>`).join('')}</div>` : '<p class="muted" style="margin-top:14px">No times left on this day — try another.</p>'}</div>
      ${time ? `<form id="bk"><label for="b_n">Your name</label><input id="b_n" name="name" required autocomplete="name"><label for="b_e">Email</label><input id="b_e" name="email" type="email" required autocomplete="email">
        <label for="b_p">Phone (optional)</label><input id="b_p" name="phone" type="tel" autocomplete="tel"><label for="b_c">Company (optional)</label><input id="b_c" name="company" autocomplete="organization">
        <label for="b_x">Anything we should know? (optional)</label><textarea id="b_x" name="notes"></textarea><div class="hp" aria-hidden="true"><input name="_gotcha" tabindex="-1" autocomplete="off"></div>
        <p class="err" id="b_err" hidden></p><button>Confirm ${esc(label(date).day)} at ${esc(time)}</button></form>` : ''}`;
  }
  async function loadSlots() {
    render(null);
    const r = await fetch(`/api/public/book/${encodeURIComponent(slug)}/slots?date=${date}`).then(x => x.json()).catch(() => ({ slots: [] }));
    render(r.slots || []);
    app._slots = r.slots || [];
  }
  app.addEventListener('click', e => {
    const d = e.target.closest('[data-date]'); if (d) { date = d.dataset.date; time = null; loadSlots(); return; }
    const t = e.target.closest('[data-time]'); if (t) { time = t.dataset.time; render(app._slots); const n = document.getElementById('b_n'); if (n) n.focus(); }
  });
  app.addEventListener('submit', async e => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target)); body.date = date; body.time = time;
    const btn = e.target.querySelector('button'); btn.disabled = true;
    const r = await fetch(`/api/public/book/${encodeURIComponent(slug)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (r.ok && data.confirmation_url) { location.href = data.confirmation_url; return; }
    const err = document.getElementById('b_err'); err.hidden = false; err.textContent = data.error || 'Something went wrong. Please try again.'; btn.disabled = false;
    if (r.status === 409) { time = null; loadSlots(); }
  });
  render();
})();
