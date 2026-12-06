/**
 * Zero-dependency static file server for local development.
 *
 *   npm run serve            # http://127.0.0.1:8080
 *   PORT=3000 npm run serve
 *
 * The app is plain static files, so any static server works; this one exists so
 * the repo needs no dev tooling. It sends `Cache-Control: no-store` to keep
 * service-worker iterations predictable.
 */

import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const port = Number(process.env.PORT || 8080);

const CONTENT_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain; charset=utf-8',
    '.md': 'text/markdown; charset=utf-8',
    '.webmanifest': 'application/manifest+json'
};

function send(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(body);
}

createServer((req, res) => {
    let pathname;
    try {
        pathname = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname);
    } catch {
        send(res, 400, 'Bad request');
        return;
    }

    let filePath = resolve(join(root, pathname));
    if (filePath !== root && !filePath.startsWith(root + sep)) {
        send(res, 403, 'Forbidden');
        return;
    }

    try {
        if (statSync(filePath).isDirectory()) {
            filePath = join(filePath, 'index.html');
        }
        if (!statSync(filePath).isFile()) {
            throw new Error('not a file');
        }
    } catch {
        send(res, 404, 'Not found');
        return;
    }

    res.writeHead(200, {
        'Content-Type': CONTENT_TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store'
    });

    createReadStream(filePath)
        .on('error', () => res.destroy())
        .pipe(res);
}).listen(port, '127.0.0.1', () => {
    console.log(`Tabbypad Markdown running at http://127.0.0.1:${port}/`);
});
