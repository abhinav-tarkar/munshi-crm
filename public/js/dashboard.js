'use strict';
/* Dashboard and reports. Charts are hand-built SVG/HTML — no chart library needed. */
App.dash = { days: 30, scope: '' };

function hbars(rows, { fmt = v => v, link, sub } = {}) {
  if (!rows.length) return '<p class="muted">No data for this period.</p>';
  const max = Math.max(...rows.map(r => r.v ?? r.n ?? 0), 1);
  return `<ul class="hbars">${rows.map(r => {
    const v = r.v ?? r.n;
    const label = link ? `<a href="${link(r)}">${esc(r.k || r.name)}</a>` : esc(r.k || r.name);
    return `<li><div class="hb-label">${label}${sub ? `<span class="muted"> ${sub(r)}</span>` : ''}</div><div class="hb-track"><i style="width:${Math.max(1.5, 100 * v / max)}%"></i></div><div class="hb-val num">${fmt(v)}</div></li>`;
  }).join('')}</ul>`;
}

function columnChart(series, { height = 160, fmt = v => v, labelEvery = 1, label = d => d } = {}) {
  if (!series.length) return '<p class="muted">No data for this period.</p>';
  const W = 640, H = height, pad = 22, max = Math.max(...series.map(s => s.v), 1);
  const bw = (W - 8) / series.length;
  const bars = series.map((s, i) => {
    const h = (H - pad - 8) * s.v / max, x = 4 + i * bw, y = H - pad - h;
    return `<g><rect x="${x + bw * 0.15}" y="${y}" width="${Math.max(1, bw * 0.7)}" height="${Math.max(h, s.v ? 1.5 : 0)}" rx="2" class="${s.cls || 'bar'}"><title>${esc(label(s.k))}: ${esc(fmt(s.v))}</title></rect>
      ${s.w !== undefined ? `<rect x="${x + bw * 0.15}" y="${H - pad - (H - pad - 8) * s.w / max}" width="${Math.max(1, bw * 0.7)}" height="${(H - pad - 8) * s.w / max}" rx="2" class="bar-w"><title>Weighted: ${esc(fmt(s.w))}</title></rect>` : ''}
      ${i % labelEvery === 0 ? `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(label(s.k))}</text>` : ''}</g>`;
  }).join('');
  return `<svg class="colchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Chart"><line x1="0" x2="${W}" y1="${H - pad}" y2="${H - pad}" class="axis"/>${bars}
    <text x="4" y="12" class="maxlbl">${esc(fmt(max))}</text></svg>`;
}

function fillDays(rows, days) {
  const map = Object.fromEntries(rows.map(r => [r.d, r.n])), out = [];
  for (let i = days - 1; i >= 0; i--) { const d = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10); out.push({ k: d, v: map[d] || 0 }); }
  return out;
}

function funnel(f) {
  const steps = [['Leads', f.leads], ['Contacted', f.contacted], ['Qualified', f.qualified], ['Converted', f.converted], ['Won', f.won]];
  const max = Math.max(f.leads, 1);
  return `<ol class="funnel">${steps.map(([k, v], i) => {
    const prev = i ? steps[i - 1][1] : null;
    return `<li><span class="f-label">${k}</span><span class="f-bar" style="width:${Math.max(3, 100 * v / max)}%"></span><span class="num f-n">${v}</span><span class="f-pct muted">${prev ? Math.round(100 * v / prev) + '%' : ''}</span></li>`;
  }).join('')}</ol>`;
}

function greeting() { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; }

async function renderDashboard(el) {
  el = fresh(el);
  const st = App.dash;
  const d = await GET(`/api/reports/dashboard?days=${st.days}&scope=${st.scope}`);
  const k = d.kpi;
  const delta = k.new_leads_prev ? Math.round(100 * (k.new_leads - k.new_leads_prev) / k.new_leads_prev) : null;
  el.innerHTML = `
  <div class="page-head"><h1>${greeting()}, ${esc(App.me.name.split(' ')[0])}</h1><div class="actions">
    ${isManager() ? `<select id="scope" aria-label="Whose numbers"><option value="">Whole team</option><option value="me" ${st.scope === 'me' ? 'selected' : ''}>Just me</option></select>` : ''}
    <select id="days" aria-label="Period">${[[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [365, 'Last 12 months']].map(([v, l]) => `<option value="${v}" ${st.days === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
  <div class="kpis">
    <a class="kpi" href="#/leads"><span class="kpi-l">New leads</span><b>${k.new_leads}</b><span class="kpi-s ${delta > 0 ? 'up' : delta < 0 ? 'down' : ''}">${delta === null ? 'no earlier data' : `${delta > 0 ? '+' : ''}${delta}% vs previous period`}</span></a>
    <a class="kpi ${k.uncontacted ? 'attn' : ''}" href="#/leads" data-uncontacted><span class="kpi-l">Waiting for first contact</span><b>${k.uncontacted}</b><span class="kpi-s">of ${k.open_leads} open leads</span></a>
    <a class="kpi" href="#/deals"><span class="kpi-l">Open pipeline</span><b>${moneyShort(k.open_pipeline)}</b><span class="kpi-s">${moneyShort(k.weighted_pipeline)} weighted by stage</span></a>
    <div class="kpi"><span class="kpi-l">Won</span><b>${moneyShort(k.won_value)}</b><span class="kpi-s">${k.won_count} deals${k.win_rate !== null ? ` · ${k.win_rate}% win rate` : ''}</span></div>
    <a class="kpi ${k.tasks_overdue ? 'attn' : ''}" href="#/tasks"><span class="kpi-l">Tasks due today</span><b>${k.tasks_today}</b><span class="kpi-s ${k.tasks_overdue ? 'down' : ''}">${k.tasks_overdue} overdue</span></a>
  </div>
  <div class="dash-grid">
    <section class="panel span2"><h3>Leads captured</h3>${columnChart(st.days > 90 ? monthly(d.leadsByDay) : fillDays(d.leadsByDay, st.days), { labelEvery: st.days > 90 ? 1 : st.days > 14 ? 7 : 1, label: x => st.days > 90 ? new Date(x + '-01').toLocaleDateString(undefined, { month: 'short' }) : new Date(x).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) })}</section>
    <section class="panel"><h3>Where leads come from</h3>${hbars(d.leadsBySource, { sub: r => r.converted ? `· ${r.converted} converted` : '' })}</section>
    <section class="panel span2"><h3>Pipeline by stage</h3>${hbars(d.pipeline.map(s => ({ k: s.name, v: s.v, n: s.n })), { fmt: moneyShort, sub: r => `· ${r.n} ${r.n === 1 ? 'deal' : 'deals'}`, link: () => '#/deals' })}</section>
    <section class="panel"><h3>Lead funnel</h3>${funnel(d.funnel)}</section>
    <section class="panel"><div class="panel-head"><h3>My open tasks</h3><a href="#/tasks">All tasks</a></div>${d.myTasks.length ? `<ul class="mini">${d.myTasks.map(t => `<li><span>${esc(t.title)}${t.related_name ? `<span class="sub"> · ${esc(t.related_name)}</span>` : ''}</span>${dueLabel(t.due_at)}</li>`).join('')}</ul>` : '<p class="muted">You’re all caught up.</p>'}</section>
    <section class="panel"><div class="panel-head"><h3>Newest leads</h3><a href="#/leads">All leads</a></div>${d.recentLeads.length ? `<ul class="mini">${d.recentLeads.map(l => `<li><a href="#/leads/${l.id}">${esc(fullName(l))}</a><span>${heat(l.score, l.rating)}</span></li>`).join('')}</ul>` : '<p class="muted">No leads yet. Connect your website under Settings → Website forms.</p>'}</section>
    <section class="panel"><h3>Deals going quiet</h3>${d.stale.length ? `<ul class="mini">${d.stale.map(x => `<li><a href="#/deals/${x.id}">${esc(x.title)}</a><span class="muted">${esc(x.stage_name)} · ${ago(x.stage_changed_at || x.created_at)}</span></li>`).join('')}</ul>` : '<p class="muted">No open deal has sat in one stage for more than 14 days.</p>'}</section>
  </div>`;
  $('#days', el).onchange = e => { st.days = Number(e.target.value); renderDashboard(el).catch(fail); };
  if ($('#scope', el)) $('#scope', el).onchange = e => { st.scope = e.target.value; renderDashboard(el).catch(fail); };
  $('[data-uncontacted]', el).onclick = () => { App.listState.leads = { ...LISTS.leads.defaults, status: 'new', page: 1, q: '' }; };
}
function monthly(rows) {
  const m = {}; rows.forEach(r => { const k = r.d.slice(0, 7); m[k] = (m[k] || 0) + r.n; });
  const out = []; const now = new Date();
  for (let i = 11; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; out.push({ k, v: m[k] || 0 }); }
  return out;
}

async function renderReports(el) {
  el = fresh(el);
  const st = App.dash;
  const d = await GET(`/api/reports/dashboard?days=${st.days}&scope=${st.scope}`);
  el.innerHTML = `<div class="page-head"><h1>Reports</h1><div class="actions">
    <select id="days" aria-label="Period">${[[30, 'Last 30 days'], [90, 'Last 90 days'], [180, 'Last 6 months'], [365, 'Last 12 months']].map(([v, l]) => `<option value="${v}" ${st.days === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    ${isManager() ? `<button class="btn" id="xl">Export leads</button><button class="btn" id="xd">Export deals</button>` : ''}</div></div>
  <div class="dash-grid">
    <section class="panel span2"><h3>Revenue forecast by expected close month</h3><p class="muted small">Light bars are total open value; dark bars are weighted by each stage’s win probability.</p>
      ${columnChart(d.forecast.map(f => ({ k: f.m, v: f.v, w: f.w, cls: 'bar-light' })), { fmt: moneyShort, label: m => m ? new Date(m + '-01').toLocaleDateString(undefined, { month: 'short', year: '2-digit' }) : 'No date' })}</section>
    <section class="panel"><h3>Lead funnel</h3>${funnel(d.funnel)}</section>
    <section class="panel span2"><h3>Team leaderboard</h3><div class="table-wrap" tabindex="0" role="region" aria-label="Table, scrolls sideways"><table class="table compact"><thead><tr><th>Rep</th><th>Won deals</th><th>Won value</th><th>Calls, emails & meetings</th><th>Open leads</th></tr></thead>
      <tbody>${d.leaderboard.map(u => `<tr><td class="strong">${esc(u.name)}</td><td>${u.won_count}</td><td class="num">${money(u.won_value)}</td><td>${u.activities}</td><td>${u.open_leads}</td></tr>`).join('')}</tbody></table></div></section>
    <section class="panel"><h3>Why deals were lost</h3>${hbars(d.lostReasons)}</section>
    <section class="panel span2"><h3>Lead sources and conversion</h3><div class="table-wrap" tabindex="0" role="region" aria-label="Table, scrolls sideways"><table class="table compact"><thead><tr><th>Source</th><th>Leads</th><th>Converted</th><th>Conversion rate</th></tr></thead>
      <tbody>${d.leadsBySource.map(s => `<tr><td>${esc(s.k)}</td><td>${s.n}</td><td>${s.converted}</td><td>${s.n ? Math.round(100 * s.converted / s.n) : 0}%</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No leads in this period.</td></tr>'}</tbody></table></div></section>
    <section class="panel"><h3>Top campaigns (UTM)</h3>${hbars(d.campaigns, { sub: r => r.converted ? `· ${r.converted} converted` : '' })}</section>
    <section class="panel"><h3>Lead status today</h3>${hbars(d.leadsByStatus.map(s => ({ k: STATUS_LABEL[s.k] || s.k, n: s.n })))}</section>
  </div>`;
  $('#days', el).onchange = e => { st.days = Number(e.target.value); renderReports(el).catch(fail); };
  if ($('#xl', el)) { $('#xl', el).onclick = () => download('/api/leads/export.csv'); $('#xd', el).onclick = () => download('/api/deals/export.csv?status=open,won,lost'); }
}
