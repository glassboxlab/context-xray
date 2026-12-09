import { CATEGORY_META, MODEL_PRICING } from './analyzer.mjs';

export function renderDashboardHtml(initialPayload) {
  const safeJson = JSON.stringify({
    sessions: initialPayload,
    categories: CATEGORY_META,
    pricing: MODEL_PRICING,
  }).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Context-Xray — AI Agent Token & Context Flamegraph</title>
  <style>
    :root {
      --bg: #0b0f17;
      --panel: #111827;
      --panel-2: #161f31;
      --border: #1f2a3d;
      --text: #f3f4f6;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --danger: #ef4444;
      --warn: #f59e0b;
      --good: #10b981;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: var(--sans);
      display: grid;
      grid-template-columns: 290px 1fr;
      min-height: 100vh;
    }
    aside {
      background: #0d1320;
      border-right: 1px solid var(--border);
      padding: 20px 16px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      font-weight: 700;
      font-size: 18px;
      letter-spacing: -0.02em;
    }
    .brand-dot {
      width: 12px;
      height: 12px;
      border-radius: 3px;
      background: linear-gradient(135deg, #38bdf8, #a855f7);
      box-shadow: 0 0 12px rgba(56, 189, 248, 0.55);
    }
    .subtitle {
      font-size: 12px;
      color: var(--muted);
      margin-top: -8px;
      line-height: 1.4;
    }
    .session-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
      overflow-y: auto;
    }
    .session-item {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 11px 12px;
      cursor: pointer;
      transition: border-color 0.15s, background 0.15s;
    }
    .session-item:hover { border-color: #334155; }
    .session-item.active {
      border-color: var(--accent);
      background: #132036;
    }
    .session-name {
      font-size: 13px;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      margin-bottom: 6px;
    }
    .session-meta {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 11px;
      color: var(--muted);
      font-family: var(--mono);
    }
    .badge {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      background: #1e293b;
      color: #cbd5e1;
    }
    .grade-pill {
      padding: 2px 7px;
      border-radius: 6px;
      font-weight: 700;
      font-family: var(--mono);
    }
    main {
      padding: 24px 30px 48px;
      max-width: 1280px;
      width: 100%;
    }
    header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      flex-wrap: wrap;
      margin-bottom: 22px;
    }
    h1 {
      margin: 0;
      font-size: 22px;
      letter-spacing: -0.02em;
    }
    .path-line {
      font-family: var(--mono);
      font-size: 12px;
      color: var(--muted);
      margin-top: 5px;
    }
    .controls {
      display: flex;
      gap: 10px;
      align-items: center;
    }
    select, button {
      background: var(--panel);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 8px 12px;
      font-size: 13px;
      cursor: pointer;
    }
    button:hover, select:hover { border-color: var(--accent); }
    button.primary {
      background: #0ea5e9;
      border-color: #0ea5e9;
      color: #04131c;
      font-weight: 600;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 14px;
      margin-bottom: 20px;
    }
    .kpi {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 16px;
    }
    .kpi-label {
      font-size: 12px;
      color: var(--muted);
      margin-bottom: 6px;
    }
    .kpi-val {
      font-size: 26px;
      font-weight: 700;
      font-family: var(--mono);
      letter-spacing: -0.03em;
    }
    .kpi-sub {
      font-size: 12px;
      color: var(--muted);
      margin-top: 4px;
    }
    .card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 18px 20px;
      margin-bottom: 18px;
    }
    .card-title {
      font-size: 14px;
      font-weight: 600;
      margin: 0 0 14px;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .flame-bar {
      display: flex;
      height: 44px;
      border-radius: 8px;
      overflow: hidden;
      background: #0b1220;
      gap: 2px;
    }
    .flame-seg {
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
      font-weight: 700;
      color: #0b0f17;
      cursor: pointer;
      transition: filter 0.15s, transform 0.12s;
      overflow: hidden;
      white-space: nowrap;
      padding: 0 4px;
    }
    .flame-seg:hover { filter: brightness(1.15); }
    .flame-events {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      margin-top: 12px;
    }
    .ev-block {
      height: 28px;
      border-radius: 5px;
      padding: 0 8px;
      display: flex;
      align-items: center;
      font-size: 11px;
      font-family: var(--mono);
      color: #0b0f17;
      font-weight: 600;
      cursor: pointer;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ev-block:hover { outline: 2px solid #fff; }
    .legend {
      display: flex;
      flex-wrap: wrap;
      gap: 14px;
      margin-top: 12px;
      font-size: 12px;
      color: var(--muted);
    }
    .legend-item {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .swatch {
      width: 10px;
      height: 10px;
      border-radius: 3px;
    }
    .inspector {
      margin-top: 12px;
      background: #0b111d;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px 14px;
      font-family: var(--mono);
      font-size: 12px;
      color: #cbd5e1;
      display: none;
    }
    .two-col {
      display: grid;
      grid-template-columns: 1.15fr 0.85fr;
      gap: 18px;
    }
    .diag-item {
      border-left: 3px solid var(--warn);
      background: var(--panel-2);
      border-radius: 8px;
      padding: 12px 14px;
      margin-bottom: 10px;
    }
    .diag-item.high { border-left-color: var(--danger); }
    .diag-title { font-weight: 600; font-size: 13px; margin-bottom: 4px; }
    .diag-waste { font-family: var(--mono); font-size: 12px; color: #fca5a5; margin-bottom: 5px; }
    .diag-fix { font-size: 12px; color: var(--muted); line-height: 1.45; }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }
    th, td {
      text-align: left;
      padding: 9px 10px;
      border-bottom: 1px solid var(--border);
    }
    th {
      color: var(--muted);
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    td.num { font-family: var(--mono); text-align: right; }
    @media (max-width: 980px) {
      body { grid-template-columns: 1fr; }
      .kpi-grid { grid-template-columns: repeat(2, 1fr); }
      .two-col { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <aside>
    <div class="brand"><span class="brand-dot"></span>Context-Xray</div>
    <div class="subtitle">100% local flamegraph & token-burn profiler for coding agents.</div>
    <div class="session-list" id="sessionList"></div>
  </aside>
  <main>
    <header>
      <div>
        <h1 id="sessionTitle">Loading...</h1>
        <div class="path-line" id="sessionPath"></div>
      </div>
      <div class="controls">
        <select id="pricingSelect"></select>
        <button class="primary" id="exportBtn">Copy Markdown Report</button>
      </div>
    </header>

    <section class="kpi-grid" id="kpiGrid"></section>

    <section class="card">
      <div class="card-title">
        <span>Context Composition Flamegraph</span>
        <span style="font-size:12px;color:var(--muted);font-weight:400;">Click any block below to inspect</span>
      </div>
      <div class="flame-bar" id="flameBar"></div>
      <div class="legend" id="legend"></div>
      <div class="flame-events" id="flameEvents"></div>
      <div class="inspector" id="inspector"></div>
    </section>

    <section class="two-col">
      <div class="card">
        <div class="card-title"><span>Turn-by-Turn Context Growth</span></div>
        <div id="timelineChart"></div>
      </div>
      <div class="card">
        <div class="card-title"><span>Bloat Diagnostics & Quick Fixes</span></div>
        <div id="diagnosticsList"></div>
      </div>
    </section>

    <section class="card">
      <div class="card-title"><span>Top Token Hogs</span></div>
      <table>
        <thead>
          <tr><th>Turn</th><th>Category</th><th>Item</th><th style="text-align:right">Tokens</th><th style="text-align:right">Share</th></tr>
        </thead>
        <tbody id="hogsTable"></tbody>
      </table>
    </section>
  </main>

  <script>
    const DATA = ${safeJson};
    let activeIdx = 0;
    let selectedPricing = null;
    let activeCatFilter = 'all';

    const fmt = (n) => Number(n || 0).toLocaleString('en-US');
    const gradeColor = (g) => g === 'A' ? '#10b981' : g === 'B' ? '#38bdf8' : g === 'C' ? '#f59e0b' : '#ef4444';

    function calcCost(s, pKey) {
      const p = DATA.pricing[pKey] || DATA.pricing['claude-sonnet-4-6'];
      const cost = (s.billedInputTokens / 1e6) * p.inputPer1M + (s.billedOutputTokens / 1e6) * p.outputPer1M;
      const save = cost * (s.wastePct / 100);
      return { cost: cost.toFixed(2), save: save.toFixed(2) };
    }

    function renderSidebar() {
      const el = document.getElementById('sessionList');
      el.innerHTML = DATA.sessions.map((s, idx) => \`
        <div class="session-item \${idx === activeIdx ? 'active' : ''}" data-idx="\${idx}">
          <div class="session-name">\${escapeHtml(s.name)}</div>
          <div class="session-meta">
            <span class="badge">\${escapeHtml(s.source)}</span>
            <span>\${fmt(s.totalTokens)} tok</span>
            <span class="grade-pill" style="background:\${gradeColor(s.grade)}22;color:\${gradeColor(s.grade)}">\${s.grade}</span>
          </div>
        </div>
      \`).join('');
      el.querySelectorAll('.session-item').forEach((node) => {
        node.onclick = () => {
          activeIdx = Number(node.dataset.idx);
          selectedPricing = DATA.sessions[activeIdx].pricingKey;
          render();
        };
      });
    }

    function renderPricingSelect() {
      const sel = document.getElementById('pricingSelect');
      sel.innerHTML = Object.entries(DATA.pricing).map(([k, v]) =>
        \`<option value="\${k}" \${k === selectedPricing ? 'selected' : ''}>\${v.label} ($\${v.inputPer1M}/M in)</option>\`
      ).join('');
      sel.onchange = () => {
        selectedPricing = sel.value;
        render();
      };
    }

    function renderTimeline(timeline) {
      if (!timeline.length) return '<div style="color:var(--muted);font-size:13px;">No turn data.</div>';
      const w = 560, h = 210, pad = 34;
      const maxY = Math.max(...timeline.map((t) => t.cumulativeTokens), 1000);
      const pts = timeline.map((t, i) => {
        const x = pad + (timeline.length === 1 ? (w - 2 * pad) / 2 : (i / (timeline.length - 1)) * (w - 2 * pad));
        const y = h - pad - (t.cumulativeTokens / maxY) * (h - 2 * pad);
        return { x, y, ...t };
      });
      const poly = pts.map((p) => \`\${p.x.toFixed(1)},\${p.y.toFixed(1)}\`).join(' ');
      const area = \`\${pts[0].x.toFixed(1)},\${h - pad} \${poly} \${pts[pts.length - 1].x.toFixed(1)},\${h - pad}\`;
      return \`
        <svg viewBox="0 0 \${w} \${h}" style="width:100%;height:auto;">
          <defs>
            <linearGradient id="gArea" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.38"/>
              <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.02"/>
            </linearGradient>
          </defs>
          <line x1="\${pad}" y1="\${h - pad}" x2="\${w - pad}" y2="\${h - pad}" stroke="#1f2a3d" />
          <polygon points="\${area}" fill="url(#gArea)" />
          <polyline fill="none" stroke="#38bdf8" stroke-width="2.5" points="\${poly}" />
          \${pts.map((p) => \`
            <circle cx="\${p.x}" cy="\${p.y}" r="4.5" fill="#38bdf8" stroke="#0b0f17" stroke-width="1.5">
              <title>Turn \${p.turn}: \${fmt(p.cumulativeTokens)} cumulative tokens (+\${fmt(p.addedTokens)})</title>
            </circle>
            <text x="\${p.x}" y="\${h - 12}" text-anchor="middle" fill="#94a3b8" font-size="11" font-family="monospace">T\${p.turn}</text>
          \`).join('')}
          <text x="\${pad}" y="16" fill="#94a3b8" font-size="11" font-family="monospace">Peak: \${fmt(maxY)} tokens</text>
        </svg>
      \`;
    }

    function escapeHtml(s) {
      return String(s || '').replace(/[&<>"']/g, (m) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m]));
    }

    function render() {
      const s = DATA.sessions[activeIdx];
      if (!selectedPricing) selectedPricing = s.pricingKey;
      renderSidebar();
      renderPricingSelect();

      document.getElementById('sessionTitle').textContent = s.name;
      document.getElementById('sessionPath').textContent = \`\${s.filePath} · \${s.turnCount} turns · model: \${s.model}\`;

      const { cost, save } = calcCost(s, selectedPricing);
      document.getElementById('kpiGrid').innerHTML = \`
        <div class="kpi">
          <div class="kpi-label">Context Peak Size</div>
          <div class="kpi-val">\${fmt(s.totalTokens)}</div>
          <div class="kpi-sub">tokens across \${s.events.length} events</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Estimated Waste</div>
          <div class="kpi-val" style="color:\${s.wastePct > 30 ? '#ef4444' : '#f59e0b'}">\${s.wastePct}%</div>
          <div class="kpi-sub">~\${fmt(s.estimatedWasteTokens)} avoidable tokens</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Est. Session Cost</div>
          <div class="kpi-val">$\${cost}</div>
          <div class="kpi-sub">Save ~$\${save} by pruning bloat</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Context Health</div>
          <div class="kpi-val" style="color:\${gradeColor(s.grade)}">\${s.grade} (\${s.healthScore}/100)</div>
          <div class="kpi-sub">\${s.diagnostics.length} bloat issues found</div>
        </div>
      \`;

      // Category flame bar
      const cats = Object.entries(s.byCategory).filter(([, v]) => v.tokens > 0).sort((a, b) => b[1].tokens - a[1].tokens);
      document.getElementById('flameBar').innerHTML = cats.map(([k, v]) => {
        const meta = DATA.categories[k];
        return \`<div class="flame-seg" style="width:\${Math.max(v.pct, 2)}%;background:\${meta.color}" title="\${meta.label}: \${fmt(v.tokens)} tokens (\${v.pct}%)">\${v.pct >= 8 ? meta.short + ' ' + v.pct + '%' : ''}</div>\`;
      }).join('');

      document.getElementById('legend').innerHTML =
        \`<span class="legend-item" data-cat="all" style="cursor:pointer;padding:2px 8px;border-radius:999px;border:1px solid \${activeCatFilter==='all'?'#38bdf8':'#1f2a3d'}">All (\${s.events.length})</span>\` +
        cats.map(([k, v]) => {
          const meta = DATA.categories[k];
          const on = activeCatFilter === k;
          return \`<span class="legend-item" data-cat="\${k}" style="cursor:pointer;padding:2px 8px;border-radius:999px;border:1px solid \${on?'#38bdf8':'transparent'}"><span class="swatch" style="background:\${meta.color}"></span>\${meta.label}: <strong>\${fmt(v.tokens)}</strong> (\${v.pct}%)</span>\`;
        }).join('');

      document.querySelectorAll('#legend .legend-item[data-cat]').forEach((el) => {
        el.onclick = () => {
          activeCatFilter = activeCatFilter === el.dataset.cat ? 'all' : el.dataset.cat;
          render();
        };
      });

      // Individual event blocks (filtered by selected category)
      const total = Math.max(s.totalTokens, 1);
      const inspector = document.getElementById('inspector');
      inspector.style.display = 'none';
      document.getElementById('flameEvents').innerHTML = s.events
        .map((ev, idx) => ({ ev, idx }))
        .filter(({ ev }) => activeCatFilter === 'all' || ev.category === activeCatFilter)
        .map(({ ev, idx }) => {
          const meta = DATA.categories[ev.category] || DATA.categories.tool_output;
          const pct = Math.max(3, Math.min(48, (ev.tokens / total) * 180));
          return \`<div class="ev-block" data-ev="\${idx}" style="flex: 0 1 \${pct.toFixed(1)}%;background:\${meta.color}" title="\${escapeHtml(ev.label)} — \${fmt(ev.tokens)} tokens">T\${ev.turn} · \${escapeHtml(ev.label)} (\${fmt(ev.tokens)})</div>\`;
        }).join('');

      document.querySelectorAll('.ev-block').forEach((el) => {
        el.onclick = () => {
          const ev = s.events[Number(el.dataset.ev)];
          inspector.style.display = 'block';
          inspector.innerHTML = \`<strong>[Turn \${ev.turn}] \${escapeHtml(ev.label)}</strong> · \${fmt(ev.tokens)} tokens (\${fmt(ev.chars)} chars)<br/><span style="color:#94a3b8">\${escapeHtml(ev.snippet || '(no preview)')}</span>\`;
        };
      });

      document.getElementById('timelineChart').innerHTML = renderTimeline(s.timeline);

      document.getElementById('diagnosticsList').innerHTML = s.diagnostics.length
        ? s.diagnostics.map((d) => \`
            <div class="diag-item \${d.severity}">
              <div class="diag-title">\${escapeHtml(d.title)}</div>
              <div class="diag-waste">~\${fmt(d.wastedTokens)} wasted tokens</div>
              <div class="diag-fix">\${escapeHtml(d.fix)}</div>
            </div>
          \`).join('')
        : '<div style="color:#10b981;font-size:13px;">Clean session! No major context bloat detected.</div>';

      document.getElementById('hogsTable').innerHTML = s.topHogs.map((h) => {
        const meta = DATA.categories[h.category] || DATA.categories.tool_output;
        return \`
          <tr>
            <td class="num" style="text-align:left">T\${h.turn}</td>
            <td><span class="swatch" style="display:inline-block;vertical-align:middle;margin-right:6px;background:\${meta.color}"></span>\${meta.short}</td>
            <td>\${escapeHtml(h.label)}</td>
            <td class="num">\${fmt(h.tokens)}</td>
            <td class="num">\${h.pct}%</td>
          </tr>
        \`;
      }).join('');

      document.getElementById('exportBtn').onclick = () => {
        const md = [
          \`## Context-Xray Report: \${s.name}\`,
          \`- **Context Peak:** \${fmt(s.totalTokens)} tokens (\${s.turnCount} turns)\`,
          \`- **Estimated Waste:** \${s.wastePct}% (~\${fmt(s.estimatedWasteTokens)} tokens)\`,
          \`- **Estimated Cost:** $\${cost} (Potential savings: ~$\${save})\`,
          \`- **Health Grade:** \${s.grade} (\${s.healthScore}/100)\`,
          '',
          '### Top Bloat Issues',
          ...s.diagnostics.map((d) => \`- **\${d.title}** (~\${fmt(d.wastedTokens)} tok): \${d.fix}\`),
        ].join('\\n');
        navigator.clipboard?.writeText(md);
        const btn = document.getElementById('exportBtn');
        btn.textContent = 'Copied!';
        setTimeout(() => (btn.textContent = 'Copy Markdown Report'), 1500);
      };
    }

    render();
  </script>
</body>
</html>`;
}
