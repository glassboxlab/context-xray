import os from 'node:os';
import { CATEGORY_META } from './analyzer.mjs';

const CODES = { bold: [1, 22], dim: [2, 22], red: [31, 39], yellow: [33, 39], green: [32, 39], cyan: [36, 39] };

function painter(color) {
  const p = {};
  for (const [name, [open, close]] of Object.entries(CODES)) {
    p[name] = color ? (s) => `\x1b[${open}m${s}\x1b[${close}m` : (s) => String(s);
  }
  return p;
}

export const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
export const usd = (n) => (n === null || n === undefined ? 'n/a' : n >= 100 ? `$${Math.round(n)}` : n >= 0.995 ? `$${n.toFixed(2)}` : `$${n.toFixed(3)}`);
export const tildify = (p) => {
  const home = os.homedir();
  return home && String(p || '').startsWith(home) ? `~${String(p).slice(home.length)}` : String(p || '');
};

const gradeColor = (c, g) => (g === 'A' || g === 'B' ? c.green : g === 'C' ? c.yellow : c.red);

/** Plain-text report for the terminal (`--cli`). */
export function renderTerminalReport(reports, { color = false, maxSessions = 5, maxFixes = 3, width = 64 } = {}) {
  const c = painter(color);
  const out = [];
  const rule = c.dim('─'.repeat(width));

  for (const s of reports.slice(0, maxSessions)) {
    const est = s.usageSource === 'measured' ? '' : c.dim(' (est.)');
    out.push('');
    out.push(c.bold(s.name) + c.dim(`  [${s.source}${s.isDemo ? ', demo' : ''}]`));
    const meta = [s.project, s.model !== 'unknown' ? s.model : null, `${s.turnCount} prompt${s.turnCount === 1 ? '' : 's'}`, `${fmt(s.apiCalls)} API calls${s.usageSource === 'measured' ? '' : ' (est.)'}`]
      .filter(Boolean).join(' · ');
    out.push(c.dim(`${meta}\n${tildify(s.filePath)}`));
    out.push(rule);
    const window = s.contextWindow ? c.dim(` of ${fmt(s.contextWindow)}`) : '';
    out.push(
      `Peak context ${c.bold(fmt(s.peakContextTokens))}${window}${est}   ` +
      `Cost ${c.bold(usd(s.estimatedCostUsd))}${est}   ` +
      `Grade ${gradeColor(c, s.grade)(c.bold(`${s.grade}`))} ${c.dim(`(${s.healthScore}/100)`)}`
    );
    if (s.loggedCostUsd !== null && s.loggedCostUsd !== undefined) out.push(c.dim(`Claude Code's own cost tally for this session (incl. subagents): ${usd(s.loggedCostUsd)}`));
    if (s.compactions) out.push(c.dim(`Compacted ${s.compactions}x`));
    out.push('');
    out.push(c.dim('Where the tokens went (estimated from transcript text)'));
    const cats = Object.entries(s.byCategory).filter(([, v]) => v.tokens > 0).sort((a, b) => b[1].tokens - a[1].tokens);
    for (const [k, v] of cats) {
      const n = Math.max(1, Math.round(v.pct / 4));
      const bar = '█'.repeat(n) + c.dim('░'.repeat(Math.max(0, 25 - n)));
      out.push(`  ${CATEGORY_META[k].short.padEnd(10)} ${bar} ${String(v.pct.toFixed(1) + '%').padStart(6)} ${c.dim(fmt(v.tokens).padStart(10))}`);
    }
    const fixes = s.diagnostics.filter((d) => d.severity !== 'info').slice(0, maxFixes);
    const infos = s.diagnostics.filter((d) => d.severity === 'info');
    out.push('');
    if (fixes.length) {
      out.push(c.bold('Top fixes') + c.dim(`  ~${fmt(s.estimatedWasteTokens)} avoidable tokens (${s.wastePct}%), ~${usd(s.potentialSavingsUsd)} at list prices`));
      fixes.forEach((d, i) => {
        const sev = d.severity === 'high' ? c.red('●') : c.yellow('●');
        const save = d.savingsUsd !== null ? `save ~${usd(d.savingsUsd)}, ` : '';
        out.push(` ${sev} ${i + 1}. ${d.title}`);
        out.push(c.dim(`      ${save}${fmt(d.wastedTokens)} tok in context${d.resentTokens ? `, ${fmt(d.resentTokens)} tok re-sent` : ''}`));
        out.push(`      ${c.cyan('→')} ${d.fix}`);
      });
      const more = s.diagnostics.filter((d) => d.severity !== 'info').length - fixes.length;
      if (more > 0) out.push(c.dim(`   + ${more} more in the dashboard or --json`));
    } else {
      out.push(c.green('No avoidable bloat found.'));
    }
    for (const d of infos) {
      out.push(` ${c.dim('i')} ${d.title}`);
      out.push(c.dim(`      ${d.fix}`));
    }
  }

  if (reports.length > maxSessions) {
    out.push('');
    out.push(c.dim(`Showing ${maxSessions} of ${reports.length} sessions. Open the dashboard (run without --cli) to see all of them.`));
  }
  if (reports.length > 1) {
    const cost = reports.reduce((a, s) => a + s.estimatedCostUsd, 0);
    const save = reports.reduce((a, s) => a + s.potentialSavingsUsd, 0);
    out.push('');
    out.push(`${c.bold(`${reports.length} sessions`)}: ${usd(cost)} total, ~${usd(save)} avoidable.`);
  }
  out.push('');
  return out.join('\n');
}
