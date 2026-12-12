import { createServer as createHttpServer, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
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

function isLoopbackAddress(address) {
  return address === '::1'
    || address?.startsWith('127.')
    || address?.startsWith('::ffff:127.');
}

function normalizeAddress(address) {
  return address?.replace(/^::ffff:/i, '').split('%')[0].toLowerCase();
}

function isLocalMachineAddress(address) {
  const normalized = normalizeAddress(address);
  if (!normalized) return false;
  if (isLoopbackAddress(address) || isLoopbackAddress(normalized)) return true;
  return Object.values(networkInterfaces()).some((interfaces) =>
    interfaces?.some((details) => normalizeAddress(details.address) === normalized),
  );
}

function isLocalMachineHost(host) {
  try {
    const hostname = new URL(`http://${host}`).hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return hostname === 'localhost' || isLocalMachineAddress(hostname);
  } catch {
    return false;
  }
}

function isSameOrigin(origin, host) {
  try {
    const url = new URL(origin);
    return url.protocol === 'http:' && url.host.toLowerCase() === host?.toLowerCase();
  } catch {
    return false;
  }
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 4096) {
      const error = new Error('Параметры подключения слишком велики.');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('Некорректный JSON в настройках подключения.');
    error.statusCode = 400;
    throw error;
  }
}

export function createServer({ apiUrl = 'http://127.0.0.1:8000' } = {}) {
  let targetApiUrl = normalizeApiUrl(apiUrl);

  const server = createHttpServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      response.setHeader(name, value);
    }

    const requestUrl = new URL(request.url, 'http://localhost');
    if (requestUrl.pathname === '/__config') {
      const canChangeApi = isLocalMachineAddress(request.socket.remoteAddress)
        && isLocalMachineHost(request.headers.host);
      if (request.method === 'GET') {
        return jsonResponse(response, 200, { apiUrl: targetApiUrl, canChangeApi });
      }
      if (request.method !== 'POST') {
        response.setHeader('Allow', 'GET, POST');
        return jsonResponse(response, 405, { error: 'Метод не поддерживается' });
      }
      if (!canChangeApi || (request.headers.origin && !isSameOrigin(request.headers.origin, request.headers.host))) {
        return jsonResponse(response, 403, { error: 'Настраивать адрес API можно только с этого компьютера.' });
      }
      if (!request.headers['content-type']?.toLowerCase().startsWith('application/json')) {
        return jsonResponse(response, 415, { error: 'Ожидается JSON с адресом API.' });
      }
      try {
        const body = await readJsonBody(request);
        targetApiUrl = normalizeApiUrl(body?.apiUrl);
      } catch (error) {
        return jsonResponse(response, error.statusCode || 400, { error: error.message });
      }
      return jsonResponse(response, 200, { apiUrl: targetApiUrl, canChangeApi: true });
    }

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
