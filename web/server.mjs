import { createServer as createHttpServer, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const WEB_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)));
const STATIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
]);
const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; connect-src 'self'; img-src 'self' blob: data:; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};

export function normalizeApiUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Укажите полный адрес API, например http://127.0.0.1:8000');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Разрешены только HTTP(S) адреса без логина и пароля');
  }
  if (url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Укажите только адрес сервера и порт, без пути');
  }
  return url.origin;
}

function jsonResponse(response, status, value) {
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(value));
}

function copyProxyHeaders(headers) {
  return Object.fromEntries(
    Object.entries(headers).filter(([name]) => !HOP_BY_HOP_HEADERS.has(name.toLowerCase())),
  );
}

export function createServer({ apiUrl = 'http://127.0.0.1:8000' } = {}) {
  const targetApiUrl = normalizeApiUrl(apiUrl);

  const server = createHttpServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      response.setHeader(name, value);
    }

    const requestUrl = new URL(request.url, 'http://localhost');
    if (requestUrl.pathname === '/api/v1' || requestUrl.pathname.startsWith('/api/v1/')) {
      const target = new URL(targetApiUrl);
      const proxyOptions = {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || undefined,
        method: request.method,
        path: `${requestUrl.pathname}${requestUrl.search}`,
        headers: {
          ...request.headers,
          host: target.host,
        },
      };
      const makeProxyRequest = target.protocol === 'https:' ? httpsRequest : httpRequest;
      const proxyRequest = makeProxyRequest(proxyOptions, (proxyResponse) => {
        response.writeHead(proxyResponse.statusCode || 502, copyProxyHeaders(proxyResponse.headers));
        proxyResponse.pipe(response);
      });
      proxyRequest.setTimeout(120_000, () => {
        proxyRequest.destroy(new Error('Время ожидания API истекло'));
      });
      proxyRequest.on('error', (error) => {
        if (!response.headersSent) {
          jsonResponse(response, 502, { error: `Не удалось связаться с API: ${error.message}` });
        } else {
          response.destroy(error);
        }
      });
      request.pipe(proxyRequest);
      return;
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.setHeader('Allow', 'GET, HEAD');
      return jsonResponse(response, 405, { error: 'Метод не поддерживается' });
    }

    const entry = STATIC_FILES.get(requestUrl.pathname);
    if (!entry) {
      return jsonResponse(response, 404, { error: 'Страница не найдена' });
    }
    const [fileName, contentType] = entry;
    const filePath = resolve(WEB_ROOT, fileName);
    if (!filePath.startsWith(`${WEB_ROOT}${sep}`) && filePath !== WEB_ROOT) {
      return jsonResponse(response, 404, { error: 'Страница не найдена' });
    }
    try {
      const content = await readFile(filePath);
      response.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': contentType || `application/${extname(filePath).slice(1)}`,
      });
      response.end(request.method === 'HEAD' ? undefined : content);
    } catch (error) {
      jsonResponse(response, 500, { error: `Не удалось прочитать файл интерфейса: ${error.message}` });
    }
  });

  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.WEB_PORT || 4173);
  const apiUrl = process.env.MAXOPS_API_URL || 'http://127.0.0.1:8000';
  const host = process.env.WEB_HOST || '127.0.0.1';
  const server = createServer({ apiUrl });
  server.listen(port, host, () => {
    console.log(`Веб-приложение: http://${host}:${port}`);
    console.log(`Backend API: ${normalizeApiUrl(apiUrl)}`);
  });
}
