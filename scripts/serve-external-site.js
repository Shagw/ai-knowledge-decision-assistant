/**
 * Serves examples/external-site on a DIFFERENT origin (http://localhost:5500)
 * to demonstrate cross-origin embedding of the assistant.
 *   npm run demo:site
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../examples/external-site/index.html');
const port = Number(process.env.DEMO_SITE_PORT || 5500);

http
  .createServer((req, res) => {
    if (new URL(req.url, 'http://x').pathname !== '/') {
      res.writeHead(404).end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(file).pipe(res);
  })
  .listen(port, () => console.log(`External demo site: http://localhost:${port}/?token=<assistant token>`));
