import http from 'node:http';
import { execFile } from 'node:child_process';
import { renderDashboardHtml } from './ui.mjs';

const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;

/**
 * Serves the dashboard on 127.0.0.1 only. Requests whose Host header is not
 * a loopback name are refused, so a web page cannot read the transcripts
 * through DNS rebinding.
 */
export function createDashboardServer(reports) {
  const html = renderDashboardHtml(reports);
  const json = JSON.stringify(reports);
  return http.createServer((req, res) => {
    if (!LOCAL_HOST.test(req.headers.host || '')) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('forbidden');
      return;
    }
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    if (req.url === '/api/sessions') {
      res.writeHead(200, { ...headers, 'Content-Type': 'application/json' });
      res.end(json);
      return;
    }
    if (req.url === '/' || req.url.startsWith('/?') || req.url === '/index.html') {
      res.writeHead(200, { ...headers, 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  });
}

/** Starts the server; resolves with its URL, rejects on listen errors (e.g. EADDRINUSE). */
export function startDashboard(reports, { port, open = true }) {
  const server = createDashboardServer(reports);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${port}`;
      if (open) openBrowser(url);
      resolve(url);
    });
  });
}

function openBrowser(url) {
  const [cmd, args] =
    process.platform === 'darwin' ? ['open', [url]]
      : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
        : ['xdg-open', [url]];
  // No browser (SSH, CI) is fine: the URL is printed either way.
  execFile(cmd, args, () => {});
}
