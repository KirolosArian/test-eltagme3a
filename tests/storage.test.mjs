import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';

import { createStorage, detectBackendConfig, normalizeState } from '../lib/storage.js';
import { createStateHandler } from '../api/state.js';

const SEED_PATH = fileURLToPath(new URL('../all-stores.json', import.meta.url));

function makeMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    end(chunk = '') {
      this.body += chunk;
    }
  };
  return res;
}

function makeMockReq(method, bodyObj) {
  const req = new EventEmitter();
  req.method = method;
  req.headers = { 'content-type': 'application/json' };
  if (bodyObj !== undefined) {
    req.body = bodyObj;
  }
  return req;
}

test('detectBackendConfig selects upstash, github, browser-only, or file properly', () => {
  assert.equal(detectBackendConfig({}).backend, 'file');
  assert.equal(detectBackendConfig({ VERCEL: '1' }).backend, 'browser-only');
  assert.equal(
    detectBackendConfig({
      VERCEL: '1',
      UPSTASH_REDIS_REST_URL: 'https://example.upstash.io',
      UPSTASH_REDIS_REST_TOKEN: 'tok'
    }).backend,
    'upstash'
  );
  assert.equal(
    detectBackendConfig({
      VERCEL: '1',
      KV_REST_API_URL: 'https://kv.example.com',
      KV_REST_API_TOKEN: 'kvtok'
    }).backend,
    'upstash'
  );
  assert.equal(
    detectBackendConfig({
      VERCEL: '1',
      GITHUB_TOKEN: 'ghp_123'
    }).backend,
    'github'
  );
});

test('local file backend persists added and deleted stores across storage restarts', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tagme3a-test-'));
  const dataFile = path.join(tmpDir, 'stores.json');
  await fs.copyFile(SEED_PATH, dataFile);

  try {
    const storage1 = createStorage({ env: {}, dataFilePath: dataFile, seedFilePath: SEED_PATH });
    const initial = await storage1.getState();
    assert.equal(initial.backend, 'file');
    assert.equal(initial.persistent, true);
    assert.equal(initial.state.stores.length, 5);

    const newStore = {
      id: 'custom-store-1',
      name: 'New Test Store',
      location: 'Cairo',
      discount: 500,
      parts: {
        gpu: { available: true, price: 70000, model: 'RTX 3090', condition: 'used', warranty: '6 months', notes: '', link: 'example.com/gpu', rating: 4 }
      }
    };

    const updatedPayload = {
      ...initial.state,
      stores: [...initial.state.stores, newStore],
      bestPicks: { gpu: 'custom-store-1' },
      mixMode: 'cheapest'
    };

    const saved = await storage1.saveState(updatedPayload);
    assert.equal(saved.ok, true);
    assert.equal(saved.state.stores.length, 6);
    assert.equal(saved.state.stores[5].parts.gpu.link, 'https://example.com/gpu');

    // Simulate full server restart with a brand new storage instance
    const storage2 = createStorage({ env: {}, dataFilePath: dataFile, seedFilePath: SEED_PATH });
    const reloaded = await storage2.getState();
    assert.equal(reloaded.state.stores.length, 6);
    assert.equal(reloaded.state.stores[5].name, 'New Test Store');
    assert.equal(reloaded.state.bestPicks.gpu, 'custom-store-1');
    assert.equal(reloaded.state.mixMode, 'cheapest');

    // Explicit deletion persists across restarts (including seed stores)
    const afterDelete = {
      ...reloaded.state,
      stores: reloaded.state.stores.filter(s => s.id !== 'pc-tech' && s.id !== 'custom-store-1'),
      deletedSeeds: ['pc-tech']
    };
    await storage2.saveState(afterDelete);

    const storage3 = createStorage({ env: {}, dataFilePath: dataFile, seedFilePath: SEED_PATH });
    const reloadedAfterDelete = await storage3.getState();
    assert.equal(reloadedAfterDelete.state.stores.length, 4);
    assert.deepEqual(reloadedAfterDelete.state.deletedSeeds, ['pc-tech']);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('upstash backend seeds on first read and persists mutations across restarts', async () => {
  const kvStore = new Map();
  const mockFetch = async (url, init) => {
    assert.equal(url, 'https://redis.example.test');
    assert.equal(init.headers.Authorization, 'Bearer secret-token');
    const cmd = JSON.parse(init.body);
    if (cmd[0] === 'GET') {
      return new Response(JSON.stringify({ result: kvStore.has(cmd[1]) ? kvStore.get(cmd[1]) : null }), { status: 200 });
    }
    if (cmd[0] === 'SET') {
      kvStore.set(cmd[1], cmd[2]);
      return new Response(JSON.stringify({ result: 'OK' }), { status: 200 });
    }
    throw new Error('Unexpected command: ' + cmd[0]);
  };

  const env = {
    VERCEL: '1',
    UPSTASH_REDIS_REST_URL: 'https://redis.example.test/',
    UPSTASH_REDIS_REST_TOKEN: 'secret-token'
  };

  const s1 = createStorage({ env, fetchFn: mockFetch, seedFilePath: SEED_PATH });
  const initRes = await s1.getState();
  assert.equal(initRes.backend, 'upstash');
  assert.equal(initRes.persistent, true);
  assert.equal(initRes.state.stores.length, 5);

  await s1.saveState({
    ...initRes.state,
    stores: [...initRes.state.stores, { id: 'store-upstash', name: 'Upstash Store', parts: {} }]
  });

  const s2 = createStorage({ env, fetchFn: mockFetch, seedFilePath: SEED_PATH });
  const reloaded = await s2.getState();
  assert.equal(reloaded.state.stores.length, 6);
  assert.equal(reloaded.state.stores[5].id, 'store-upstash');
});

test('github backend creates data branch if missing and reads/writes all-stores.json', async () => {
  const branches = new Set(['main']);
  const files = new Map();
  let shaCounter = 1;

  const mockFetch = async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase();
    if (url.endsWith('/git/ref/heads/data') && method === 'GET') {
      if (!branches.has('data')) return new Response('Not Found', { status: 404 });
      return new Response(JSON.stringify({ object: { sha: 'abc' } }), { status: 200 });
    }
    if (url.endsWith('/repos/KirolosArian/test-eltagme3a') && method === 'GET') {
      return new Response(JSON.stringify({ default_branch: 'main' }), { status: 200 });
    }
    if (url.endsWith('/git/ref/heads/main') && method === 'GET') {
      return new Response(JSON.stringify({ object: { sha: 'main-sha' } }), { status: 200 });
    }
    if (url.endsWith('/git/refs') && method === 'POST') {
      branches.add('data');
      return new Response(JSON.stringify({ ref: 'refs/heads/data' }), { status: 201 });
    }
    if (url.includes('/contents/all-stores.json')) {
      if (method === 'GET') {
        const entry = files.get('data:all-stores.json');
        if (!entry) return new Response('Not Found', { status: 404 });
        return new Response(JSON.stringify({ sha: entry.sha, content: entry.content }), { status: 200 });
      }
      if (method === 'PUT') {
        const body = JSON.parse(init.body);
        const existing = files.get('data:all-stores.json');
        if (existing && body.sha !== existing.sha) {
          return new Response('Conflict', { status: 409 });
        }
        const nextSha = 'sha-' + shaCounter++;
        files.set('data:all-stores.json', { sha: nextSha, content: body.content });
        return new Response(JSON.stringify({ content: { sha: nextSha } }), { status: 200 });
      }
    }
    throw new Error(`Unhandled fetch: ${method} ${url}`);
  };

  const env = {
    VERCEL: '1',
    GITHUB_TOKEN: 'ghp_test',
    GITHUB_REPO: 'KirolosArian/test-eltagme3a',
    GITHUB_BRANCH: 'data'
  };

  const s1 = createStorage({ env, fetchFn: mockFetch, seedFilePath: SEED_PATH });
  const initial = await s1.getState();
  assert.equal(initial.backend, 'github');
  assert.equal(initial.state.stores.length, 5);
  assert.equal(branches.has('data'), true);

  await s1.saveState({
    ...initial.state,
    stores: [...initial.state.stores, { id: 'gh-store', name: 'GH Store', parts: {} }]
  });

  const s2 = createStorage({ env, fetchFn: mockFetch, seedFilePath: SEED_PATH });
  const reloaded = await s2.getState();
  assert.equal(reloaded.state.stores.length, 6);
  assert.equal(reloaded.state.stores[5].name, 'GH Store');
});

test('HTTP /api/state handler handles GET, PUT, invalid payload, and 405', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tagme3a-http-'));
  const dataFile = path.join(tmpDir, 'stores.json');
  await fs.copyFile(SEED_PATH, dataFile);

  try {
    const storage = createStorage({ env: {}, dataFilePath: dataFile, seedFilePath: SEED_PATH });
    const handler = createStateHandler(storage);

    const getRes = makeMockRes();
    await handler(makeMockReq('GET'), getRes);
    assert.equal(getRes.statusCode, 200);
    const getBody = JSON.parse(getRes.body);
    assert.equal(getBody.ok, true);
    assert.equal(getBody.state.stores.length, 5);

    const badRes = makeMockRes();
    await handler(makeMockReq('PUT', { invalid: true }), badRes);
    assert.equal(badRes.statusCode, 400);

    const delRes = makeMockRes();
    await handler(makeMockReq('DELETE'), delRes);
    assert.equal(delRes.statusCode, 405);

    const putRes = makeMockRes();
    await handler(makeMockReq('PUT', { ...getBody.state, mixMode: 'cheapest' }), putRes);
    assert.equal(putRes.statusCode, 200);
    const putBody = JSON.parse(putRes.body);
    assert.equal(putBody.state.mixMode, 'cheapest');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('normalizeState validates malformed inputs cleanly', () => {
  assert.throws(() => normalizeState(null));
  assert.throws(() => normalizeState({ stores: 'not-array' }));
  const empty = normalizeState({ stores: [] });
  assert.deepEqual(empty.stores, []);
});
