// Simple static file server using Node core modules (no dependencies)
// Serves files from ./public on port 3000
// Works well when exposed via `ngrok http 3000`

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp'
};

function send(res, code, content, headers = {}) {
  res.writeHead(code, headers);
  res.end(content);
}

function serveFile(filePath, res) {
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      return send(res, 404, 'Not Found');
    }
    const ext = path.extname(filePath).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  let pathname = decodeURIComponent(url.pathname);

  // Health check
  if (pathname === '/health') return send(res, 200, 'ok', { 'Content-Type': 'text/plain' });

  // Security: prevent path traversal
  let safePath = path.normalize(pathname).replace(/^\/+/, '');
  if (safePath === '') safePath = 'index.html';

  const target = path.join(PUBLIC_DIR, safePath);

  // If path is a directory, serve its index.html
  fs.stat(target, (err, stat) => {
    if (!err && stat.isDirectory()) {
      return serveFile(path.join(target, 'index.html'), res);
    }
    // Try the file; if missing, fall back to /index.html (SPA support)
    fs.access(target, fs.constants.R_OK, (accErr) => {
      if (accErr) {
        return serveFile(path.join(PUBLIC_DIR, 'index.html'), res);
      }
      return serveFile(target, res);
    });
  });
});

server.listen(PORT, () => {
  console.log(`[mini-photo-editor] http://localhost:${PORT}`);
  console.log('Expose with: ngrok http ' + PORT);
});

