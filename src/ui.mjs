import { CATEGORY_META } from './analyzer.mjs';
import { MODEL_PRICING } from './pricing.mjs';

// The dashboard needs only these event fields; leaving out the rest keeps the page small.
const EVENT_FIELDS = ['turn', 'category', 'label', 'tokens', 'snippet', 'fileRef', 'carriedCalls', 'resentTokens', 'measured'];

/**
 * Renders the single-page dashboard. All data is embedded in the page, so it
 * works offline and makes no requests. `<` and line separators are escaped so
 * transcript text cannot close the script tag or break the script.
 */
export function renderDashboardHtml(reports) {
  const sessions = reports.map((s) => ({
    ...s,
    events: s.events.map((e) => Object.fromEntries(EVENT_FIELDS.filter((k) => e[k] !== undefined).map((k) => [k, e[k]]))),
  }));
  const safeJson = JSON.stringify({ sessions, categories: CATEGORY_META, pricing: MODEL_PRICING })
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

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
    .diag-item.info { border-left-color: var(--accent); }
    .diag-detail { font-size: 12px; color: #cbd5e1; line-height: 1.45; margin-bottom: 5px; }
    .tag {
      display: inline-block;
      font-size: 10px;
      font-weight: 600;
      padding: 1px 6px;
      border-radius: 999px;
      vertical-align: middle;
      margin-left: 6px;
      font-family: var(--sans);
      letter-spacing: 0;
    }
    .tag.measured { background: #064e3b; color: #6ee7b7; }
    .tag.estimated { background: #3f2d0c; color: #fcd34d; }
    .note { font-size: 12px; color: var(--muted); margin-top: 8px; }
    footer { font-size: 12px; color: var(--muted); line-height: 1.5; margin-top: 8px; }
    code { font-family: var(--mono); font-size: 11.5px; background: #0b1220; padding: 1px 4px; border-radius: 4px; }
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
        <select id="pricingSelect" title="Price this session as another model"></select>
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
      <div class="note" id="flameNote"></div>
      <div class="inspector" id="inspector"></div>
    </section>

    <section class="two-col">
      <div class="card">
        <div class="card-title"><span id="timelineTitle">Turn-by-Turn Context Growth</span></div>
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
          <tr><th>Turn</th><th>Category</th><th>Item</th><th style="text-align:right">Tokens</th><th style="text-align:right">Re-sent</th><th style="text-align:right">Share</th></tr>
        </thead>
        <tbody id="hogsTable"></tbody>
      </table>
    </section>

    <footer>
      <span class="tag measured">measured</span> numbers come from the usage records your agent wrote (tokens per API call, cache reads and writes).
      <span class="tag estimated">estimated</span> numbers are counted from transcript text at about 4 characters per token.
      "Re-sent" is an item's size times the number of later API calls that carried it. Costs use list prices.
    </footer>
  </main>

  <script>
    const DATA = ${safeJson};
    const MAX_BLOCKS = 300;
    let activeIdx = 0;
    let selectedPricing = '';
    let activeCatFilter = 'all';

    const fmt = (n) => Math.round(Number(n || 0)).toLocaleString('en-US');
    const usd = (n) => n == null ? 'n/a' : n >= 100 ? '$' + Math.round(n) : n >= 0.995 ? '$' + n.toFixed(2) : '$' + n.toFixed(3);
    const gradeColor = (g) => g === 'A' ? '#10b981' : g === 'B' ? '#38bdf8' : g === 'C' ? '#f59e0b' : '#ef4444';
    const tag = (measured) => measured ? '<span class="tag measured">measured</span>' : '<span class="tag estimated">estimated</span>';

    function escapeHtml(s) {
      return String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m]));
    }
    // Fix texts mark commands with backticks; show them as code.
    const richText = (s) => escapeHtml(s).replace(/\`([^\`]+)\`/g, '<code>$1</code>');

    // Cost and savings at the selected pricing row ('' = the model each call used).
    function costFor(s) {
      if (!selectedPricing) return { cost: s.estimatedCostUsd, save: s.potentialSavingsUsd, diag: (d) => d.savingsUsd };
      const p = DATA.pricing[selectedPricing];
      const u = s.usage;
      const w1h = Math.min(u.cacheWrite1hTokens || 0, u.cacheWriteTokens);
      const cost = (u.inputTokens * p.inputPer1M + (u.cacheWriteTokens - w1h) * p.inputPer1M * 1.25 + w1h * p.inputPer1M * 2
        + u.cacheReadTokens * p.cacheReadPer1M + u.outputTokens * p.outputPer1M) / 1e6;
      const diag = (d) => d.savingsUsd == null ? null : (d.wastedTokens * p.inputPer1M * 1.25 + d.resentTokens * p.cacheReadPer1M) / 1e6;
      const save = Math.min(cost, s.diagnostics.reduce((a, d) => a + (diag(d) || 0), 0));
      return { cost, save, diag };
    }

    function renderSidebar() {
      const el = document.getElementById('sessionList');
      el.innerHTML = DATA.sessions.map((s, idx) => \`
        <div class="session-item \${idx === activeIdx ? 'active' : ''}" data-idx="\${idx}" title="\${escapeHtml(s.filePath)}">
          <div class="session-name">\${escapeHtml(s.name)}</div>
          <div class="session-meta">
            <span class="badge">\${escapeHtml(s.project || s.source)}</span>
            <span>\${fmt(s.peakContextTokens || s.totalTokens)} tok</span>
            <span class="grade-pill" style="background:\${gradeColor(s.grade)}22;color:\${gradeColor(s.grade)}">\${escapeHtml(s.grade)}</span>
          </div>
        </div>
      \`).join('');
      el.querySelectorAll('.session-item').forEach((node) => {
        node.onclick = () => {
          activeIdx = Number(node.dataset.idx);
          selectedPricing = '';
          activeCatFilter = 'all';
          render();
        };
      });
    }

    function renderPricingSelect(s) {
      const sel = document.getElementById('pricingSelect');
      const asLogged = s.usageSource === 'measured' ? 'Price: as logged (' + escapeHtml(s.model) + ')' : 'Price: ' + escapeHtml(DATA.pricing[s.pricingKey].label);
      sel.innerHTML = \`<option value="">\${asLogged}</option>\` + Object.entries(DATA.pricing).map(([k, v]) =>
        \`<option value="\${escapeHtml(k)}" \${k === selectedPricing ? 'selected' : ''}>\${escapeHtml(v.label)} ($\${v.inputPer1M}/M in)</option>\`
      ).join('');
      sel.onchange = () => {
        selectedPricing = sel.value;
        render();
      };
    }

    function renderChart(points, opts) {
      if (!points.length) return '<div style="color:var(--muted);font-size:13px;">No turn data.</div>';
      const w = 560, h = 210, pad = 34;
      const maxY = Math.max(...points.map((p) => p.y), 1000);
      const xAt = (i) => pad + (points.length === 1 ? (w - 2 * pad) / 2 : (i / (points.length - 1)) * (w - 2 * pad));
      const pts = points.map((p, i) => ({ ...p, x: xAt(i), y: h - pad - (p.y / maxY) * (h - 2 * pad) }));
      const poly = pts.map((p) => \`\${p.x.toFixed(1)},\${p.y.toFixed(1)}\`).join(' ');
      const area = \`\${pts[0].x.toFixed(1)},\${h - pad} \${poly} \${pts[pts.length - 1].x.toFixed(1)},\${h - pad}\`;
      const step = Math.max(1, Math.ceil(pts.length / 12));
      const dots = pts.length <= 60;
      return \`
        <svg viewBox="0 0 \${w} \${h}" style="width:100%;height:auto;">
          <defs>
            <linearGradient id="gArea" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.38"/>
              <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.02"/>
            </linearGradient>
          </defs>
          <line x1="\${pad}" y1="\${h - pad}" x2="\${w - pad}" y2="\${h - pad}" stroke="#1f2a3d" />
          \${(opts.marks || []).map((m) => \`<line x1="\${xAt(m.index).toFixed(1)}" y1="\${pad - 8}" x2="\${xAt(m.index).toFixed(1)}" y2="\${h - pad}" stroke="#f472b6" stroke-dasharray="4 3"><title>\${escapeHtml(m.title)}</title></line>\`).join('')}
          <polygon points="\${area}" fill="url(#gArea)" />
          <polyline fill="none" stroke="#38bdf8" stroke-width="2" points="\${poly}" />
          \${pts.map((p, i) => \`
            \${dots ? \`<circle cx="\${p.x}" cy="\${p.y}" r="4" fill="#38bdf8" stroke="#0b0f17" stroke-width="1.5"><title>\${escapeHtml(p.title)}</title></circle>\` : \`<rect x="\${(p.x - 2).toFixed(1)}" y="\${pad}" width="4" height="\${h - 2 * pad}" fill="transparent"><title>\${escapeHtml(p.title)}</title></rect>\`}
            \${i % step === 0 || i === pts.length - 1 ? \`<text x="\${p.x}" y="\${h - 12}" text-anchor="middle" fill="#94a3b8" font-size="11" font-family="monospace">\${escapeHtml(p.label)}</text>\` : ''}
          \`).join('')}
          <text x="\${pad}" y="16" fill="#94a3b8" font-size="11" font-family="monospace">\${escapeHtml(opts.caption)}: \${fmt(maxY)} tokens</text>
        </svg>
      \`;
    }

    function renderTimeline(s) {
      const title = document.getElementById('timelineTitle');
      if (s.usageSource === 'measured' && s.contextSeries.length > 1) {
        title.innerHTML = 'Context Size per API Call ' + tag(true);
        const indexOf = (call) => {
          let best = 0;
          s.contextSeries.forEach((p, i) => { if (p.call <= call) best = i; });
          return best;
        };
        const marks = s.compactionMarks.map((m) => ({ index: indexOf(m.call), title: 'Compaction' + (m.preTokens ? ' at ' + fmt(m.preTokens) + ' tokens' : '') }));
        return renderChart(s.contextSeries.map((p) => ({ y: p.context, label: '#' + p.call, title: \`API call #\${p.call} (turn \${p.turn}): \${fmt(p.context)} tokens in context\` })), { caption: 'Peak', marks });
      }
      title.innerHTML = 'Turn-by-Turn Context Growth ' + tag(false);
      return renderChart(s.timeline.map((t) => ({ y: t.cumulativeTokens, label: 'T' + t.turn, title: \`Turn \${t.turn}: \${fmt(t.cumulativeTokens)} cumulative tokens (+\${fmt(t.addedTokens)})\` })), { caption: 'Total' });
    }

    function render() {
      const s = DATA.sessions[activeIdx];
      const measured = s.usageSource === 'measured';
      renderSidebar();
      renderPricingSelect(s);

      document.getElementById('sessionTitle').textContent = s.name;
      document.getElementById('sessionPath').textContent =
        \`\${s.filePath} · \${s.turnCount} prompt\${s.turnCount === 1 ? '' : 's'} · \${fmt(s.apiCalls)} API calls · model: \${s.model}\${s.isDemo ? ' · demo data' : ''}\`;

      const { cost, save, diag } = costFor(s);
      const fixes = s.diagnostics.filter((d) => d.severity !== 'info');
      const peakSub = s.contextWindow ? \`of a \${fmt(s.contextWindow)}-token window\` : s.compactions ? \`compacted \${s.compactions}x\` : \`across \${fmt(s.apiCalls)} API calls\`;
      const costSub = s.loggedCostUsd != null && !selectedPricing ? \`Claude Code's own tally: \${usd(s.loggedCostUsd)} (incl. subagents)\` : \`Save ~\${usd(save)} by fixing the items below\`;
      document.getElementById('kpiGrid').innerHTML = \`
        <div class="kpi">
          <div class="kpi-label">Context Peak Size \${tag(measured)}</div>
          <div class="kpi-val">\${fmt(s.peakContextTokens)}</div>
          <div class="kpi-sub">tokens, \${escapeHtml(peakSub)}</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Avoidable Tokens \${tag(false)}</div>
          <div class="kpi-val" style="color:\${s.wastePct > 30 ? '#ef4444' : s.wastePct > 10 ? '#f59e0b' : '#10b981'}">\${s.wastePct}%</div>
          <div class="kpi-sub">~\${fmt(s.estimatedWasteTokens)} of \${fmt(s.totalTokens)} tokens added</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Session Cost \${tag(measured)}</div>
          <div class="kpi-val">\${usd(cost)}</div>
          <div class="kpi-sub">\${escapeHtml(costSub)}</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Context Health</div>
          <div class="kpi-val" style="color:\${gradeColor(s.grade)}">\${escapeHtml(s.grade)} (\${s.healthScore}/100)</div>
          <div class="kpi-sub">\${fixes.length} fix\${fixes.length === 1 ? '' : 'es'} suggested</div>
        </div>
      \`;

      // Category flame bar
      const cats = Object.entries(s.byCategory).filter(([, v]) => v.tokens > 0).sort((a, b) => b[1].tokens - a[1].tokens);
      document.getElementById('flameBar').innerHTML = cats.map(([k, v]) => {
        const meta = DATA.categories[k];
        return \`<div class="flame-seg" data-cat="\${k}" style="width:\${Math.max(v.pct, 2)}%;background:\${meta.color}" title="\${escapeHtml(meta.label)}: \${fmt(v.tokens)} tokens (\${v.pct}%)">\${v.pct >= 8 ? escapeHtml(meta.short) + ' ' + v.pct + '%' : ''}</div>\`;
      }).join('');

      document.getElementById('legend').innerHTML =
        \`<span class="legend-item" data-cat="all" style="cursor:pointer;padding:2px 8px;border-radius:999px;border:1px solid \${activeCatFilter==='all'?'#38bdf8':'#1f2a3d'}">All (\${fmt(s.events.length)})</span>\` +
        cats.map(([k, v]) => {
          const meta = DATA.categories[k];
          const on = activeCatFilter === k;
          return \`<span class="legend-item" data-cat="\${k}" style="cursor:pointer;padding:2px 8px;border-radius:999px;border:1px solid \${on?'#38bdf8':'transparent'}"><span class="swatch" style="background:\${meta.color}"></span>\${escapeHtml(meta.label)}: <strong>\${fmt(v.tokens)}</strong> (\${v.pct}%)</span>\`;
        }).join('');

      document.querySelectorAll('#legend .legend-item[data-cat], #flameBar .flame-seg').forEach((el) => {
        el.onclick = () => {
          activeCatFilter = activeCatFilter === el.dataset.cat ? 'all' : el.dataset.cat;
          render();
        };
      });

      // Individual blocks (filtered by category; only the largest when there are many)
      const total = Math.max(s.totalTokens, 1);
      const inspector = document.getElementById('inspector');
      inspector.style.display = 'none';
      let items = s.events.map((ev, idx) => ({ ev, idx })).filter(({ ev }) => activeCatFilter === 'all' || ev.category === activeCatFilter);
      const matching = items.length;
      if (items.length > MAX_BLOCKS) {
        items = [...items].sort((a, b) => b.ev.tokens - a.ev.tokens).slice(0, MAX_BLOCKS).sort((a, b) => a.idx - b.idx);
      }
      document.getElementById('flameNote').textContent = matching > MAX_BLOCKS ? \`Showing the \${MAX_BLOCKS} largest of \${fmt(matching)} items, in session order.\` : '';
      document.getElementById('flameEvents').innerHTML = items.map(({ ev, idx }) => {
        const meta = DATA.categories[ev.category] || DATA.categories.tool_output;
        const pct = Math.max(3, Math.min(48, (ev.tokens / total) * 180));
        return \`<div class="ev-block" data-ev="\${idx}" style="flex: 0 1 \${pct.toFixed(1)}%;background:\${meta.color}" title="\${escapeHtml(ev.label)} · \${fmt(ev.tokens)} tokens">T\${ev.turn} · \${escapeHtml(ev.label)} (\${fmt(ev.tokens)})</div>\`;
      }).join('');

      document.querySelectorAll('.ev-block').forEach((el) => {
        el.onclick = () => {
          const ev = s.events[Number(el.dataset.ev)];
          inspector.style.display = 'block';
          inspector.innerHTML = \`<strong>[Turn \${ev.turn}] \${escapeHtml(ev.label)}</strong> \${tag(Boolean(ev.measured))} · \${fmt(ev.tokens)} tokens\` +
            (ev.carriedCalls ? \` · carried through \${fmt(ev.carriedCalls)} later API calls (\${fmt(ev.resentTokens)} tokens re-sent)\` : '') +
            (ev.fileRef ? \`<br/><span style="color:#94a3b8">file: \${escapeHtml(ev.fileRef)}</span>\` : '') +
            \`<br/><span style="color:#94a3b8">\${escapeHtml(ev.snippet || '(no preview)')}</span>\`;
        };
      });

      document.getElementById('timelineChart').innerHTML = renderTimeline(s);

      document.getElementById('diagnosticsList').innerHTML = s.diagnostics.length
        ? s.diagnostics.map((d) => {
            const sv = diag(d);
            const line = d.severity === 'info' ? '' : \`<div class="diag-waste">\${sv != null ? 'Save ~' + usd(sv) + ' · ' : ''}\${fmt(d.wastedTokens)} tokens in context\${d.resentTokens ? ' · ' + fmt(d.resentTokens) + ' re-sent' : ''}</div>\`;
            return \`
            <div class="diag-item \${escapeHtml(d.severity)}">
              <div class="diag-title">\${escapeHtml(d.title)}</div>
              \${line}
              <div class="diag-detail">\${escapeHtml(d.detail || '')}</div>
              <div class="diag-fix">\${richText(d.fix)}</div>
            </div>\`;
          }).join('')
        : '<div style="color:#10b981;font-size:13px;">Clean session! No major context bloat detected.</div>';

      document.getElementById('hogsTable').innerHTML = s.topHogs.map((h) => {
        const meta = DATA.categories[h.category] || DATA.categories.tool_output;
        return \`
          <tr>
            <td class="num" style="text-align:left">T\${h.turn}</td>
            <td><span class="swatch" style="display:inline-block;vertical-align:middle;margin-right:6px;background:\${meta.color}"></span>\${escapeHtml(meta.short)}</td>
            <td>\${escapeHtml(h.label)}</td>
            <td class="num">\${fmt(h.tokens)}</td>
            <td class="num">\${fmt(h.resentTokens)}</td>
            <td class="num">\${h.pct}%</td>
          </tr>
        \`;
      }).join('');

      document.getElementById('exportBtn').onclick = () => {
        const md = [
          \`## Context-Xray Report: \${s.name}\`,
          \`- **Peak context:** \${fmt(s.peakContextTokens)} tokens (\${s.usageSource}), \${fmt(s.apiCalls)} API calls, \${s.turnCount} prompts\`,
          \`- **Avoidable:** \${s.wastePct}% of tokens added (~\${fmt(s.estimatedWasteTokens)} tokens)\`,
          \`- **Cost:** \${usd(cost)} (\${s.usageSource}); potential savings ~\${usd(save)}\`,
          \`- **Health grade:** \${s.grade} (\${s.healthScore}/100)\`,
          '',
          '### Fixes',
          ...s.diagnostics.map((d) => \`- **\${d.title}**\${diag(d) != null ? \` (save ~\${usd(diag(d))})\` : ''}: \${d.fix}\`),
        ].join('\\n');
        navigator.clipboard?.writeText(md);
        const btn = document.getElementById('exportBtn');
        btn.textContent = 'Copied!';
        setTimeout(() => (btn.textContent = 'Copy Markdown Report'), 1500);
      };
    }

    if (DATA.sessions.length) render();
    else document.getElementById('sessionTitle').textContent = 'No sessions to show';
  </script>
</body>
</html>
`;
}
