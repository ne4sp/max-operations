import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createServer as createMockServer, request as httpRequest } from 'node:http';
import { networkInterfaces } from 'node:os';
import test from 'node:test';
import { once } from 'node:events';

import { createServer, normalizeApiUrl } from './server.mjs';

function listen(server) {
  server.listen(0, '127.0.0.1');
  return once(server, 'listening').then(() => `http://127.0.0.1:${server.address().port}`);
}

function listenOnAllInterfaces(server) {
  server.listen(0, '0.0.0.0');
  return once(server, 'listening').then(() => `http://127.0.0.1:${server.address().port}`);
}

function close(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}

test('normalizes valid API origins and rejects invalid targets', () => {
  assert.equal(normalizeApiUrl('http://127.0.0.1:8000/'), 'http://127.0.0.1:8000');
  assert.equal(normalizeApiUrl('https://api.example.test'), 'https://api.example.test');
  for (const value of [
    'not a URL',
    'ftp://api.example.test',
    'http://user:pass@api.example.test',
    'http://api.example.test/api/v1',
    'http://api.example.test?debug=true',
  ]) {
    assert.throws(() => normalizeApiUrl(value));
  }
});

test('serves the panel and restricts API configuration changes to the local computer', async (context) => {
  const mockApi = createMockServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ path: request.url, status: 'ok' }));
  });
  const apiUrl = await listen(mockApi);
  context.after(() => close(mockApi));

  const panel = createServer({ apiUrl: 'http://127.0.0.1:8000' });
  const panelUrl = await listenOnAllInterfaces(panel);
  context.after(() => close(panel));

  const page = await fetch(panelUrl);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Заявки на обслуживание · Максимум Операции/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');

  const config = await fetch(`${panelUrl}/__config`);
  assert.deepEqual(await config.json(), {
    apiUrl: 'http://127.0.0.1:8000',
    canChangeApi: true,
  });

  const lanAddress = Object.values(networkInterfaces())
    .flat()
    .find((details) => details && !details.internal
      && details.family === 'IPv4'
      && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(details.address))
    ?.address;
  if (lanAddress) {
    const lanConfig = await fetch(`http://${lanAddress}:${panel.address().port}/__config`);
    assert.deepEqual(await lanConfig.json(), {
      apiUrl: 'http://127.0.0.1:8000',
      canChangeApi: true,
    });
  }

  const nonLocalHost = await new Promise((resolve, reject) => {
    const request = httpRequest(`${panelUrl}/__config`, { headers: { Host: 'panel.example' } }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; });
      response.on('end', () => resolve(JSON.parse(body)));
    });
    request.on('error', reject);
    request.end();
  });
  assert.deepEqual(nonLocalHost, {
    apiUrl: 'http://127.0.0.1:8000',
    canChangeApi: false,
  });

  const crossOrigin = await fetch(`${panelUrl}/__config`, {
    method: 'POST',
    headers: {
      Origin: 'http://malicious.example',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ apiUrl }),
  });
  assert.equal(crossOrigin.status, 403);

  const invalid = await fetch(`${panelUrl}/__config`, {
    method: 'POST',
    headers: {
      Origin: panelUrl,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ apiUrl: `${apiUrl}/api/v1` }),
  });
  assert.equal(invalid.status, 400);

  const update = await fetch(`${panelUrl}/__config`, {
    method: 'POST',
    headers: {
      Origin: panelUrl,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ apiUrl }),
  });
  assert.deepEqual(await update.json(), { apiUrl, canChangeApi: true });

  const proxiedHealth = await fetch(`${panelUrl}/api/v1/health`);
  assert.deepEqual(await proxiedHealth.json(), { path: '/api/v1/health', status: 'ok' });
});

test('proxies authenticated JSON and multipart uploads without changing the body', async (context) => {
  let captured;
  const mockApi = createMockServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    captured = {
      path: request.url,
      method: request.method,
      authorization: request.headers.authorization,
      idempotencyKey: request.headers['idempotency-key'],
      contentType: request.headers['content-type'],
      body: Buffer.concat(chunks),
    };
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ ok: true }));
  });
  const apiUrl = await listen(mockApi);
  context.after(() => close(mockApi));

  const panel = createServer({ apiUrl });
  const panelUrl = await listen(panel);
  context.after(() => close(panel));

  const jsonBody = JSON.stringify({ tenantId: 'tenant-1' });
  const jsonResponse = await fetch(`${panelUrl}/api/v1/requests?limit=5`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer session-token',
      'Idempotency-Key': 'request-key',
      'Content-Type': 'application/json',
    },
    body: jsonBody,
  });
  assert.equal(jsonResponse.status, 200);
  assert.deepEqual(await jsonResponse.json(), { ok: true });
  assert.equal(captured.path, '/api/v1/requests?limit=5');
  assert.equal(captured.authorization, 'Bearer session-token');
  assert.equal(captured.idempotencyKey, 'request-key');
  assert.equal(captured.body.toString(), jsonBody);

  const boundary = 'maxops-test-boundary';
  const multipartBody = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="report.jpg"\r\nContent-Type: image/jpeg\r\n\r\nimage-bytes\r\n--${boundary}--\r\n`,
  );
  const uploadResponse = await fetch(`${panelUrl}/api/v1/requests/request-1/photo-reports?expectedVersion=2`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer session-token',
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
    },
    body: multipartBody,
  });
  assert.equal(uploadResponse.status, 200);
  assert.equal(captured.path, '/api/v1/requests/request-1/photo-reports?expectedVersion=2');
  assert.equal(captured.contentType, `multipart/form-data; boundary=${boundary}`);
  assert.deepEqual(captured.body, multipartBody);
});
