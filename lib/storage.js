import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PARTS = [
  { key: 'gpu', name: 'كارت الشاشة (GPU)' },
  { key: 'cpu', name: 'المعالج (CPU)' },
  { key: 'ram', name: 'الرامات (RAM)' },
  { key: 'mb', name: 'اللوحة الأم (Motherboard)' },
  { key: 'psu', name: 'الباور (PSU)' },
  { key: 'ssd', name: 'الهارد (SSD)' },
  { key: 'case', name: 'الكيسة (Case)' },
  { key: 'aio', name: 'المبرد المائي (AIO Cooler)' },
  { key: 'fans', name: 'المراوح (Fans)' }
];

const DEFAULT_KEY = 'tagme3a:state:v2';
const DEFAULT_SEED_PATH = fileURLToPath(new URL('../all-stores.json', import.meta.url));

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function safeUrl(u) {
  let str = String(u ?? '').trim();
  if (!str) return '';
  if (!/^https?:\/\//i.test(str)) str = 'https://' + str;
  try {
    const parsed = new URL(str);
    return /^https?:$/.test(parsed.protocol) ? parsed.href : '';
  } catch {
    return '';
  }
}

export function normalizePart(p) {
  const part = p || {};
  const price = Number(part.price);
  const available =
    Boolean(part.available) &&
    Number.isFinite(price) &&
    price >= 0 &&
    part.price !== '' &&
    part.price !== null;
  const ratingNum = Number(part.rating);
  return {
    available,
    price: available ? price : null,
    model: String(part.model ?? ''),
    condition: part.condition === 'used' ? 'used' : 'new',
    warranty: String(part.warranty ?? ''),
    notes: String(part.notes ?? ''),
    link: safeUrl(part.link),
    rating: [1, 2, 3, 4, 5].includes(ratingNum) ? ratingNum : 0
  };
}

export function normalizeStores(data) {
  const arr = Array.isArray(data)
    ? data
    : data && Array.isArray(data.stores)
      ? data.stores
      : null;
  if (!arr) throw new Error('صيغة البيانات غير صحيحة: مصفوفة المحلات مفقودة');

  return arr
    .filter(s => s && String(s.name ?? '').trim())
    .map(s => {
      const parts = {};
      for (const pt of PARTS) {
        parts[pt.key] = normalizePart(s.parts && s.parts[pt.key]);
      }
      const d = Number(s.discount);
      return {
        id: String(s.id || uid()),
        name: String(s.name).trim(),
        location: String(s.location ?? ''),
        discount: Number.isFinite(d) && d > 0 ? d : 0,
        parts
      };
    });
}

export function normalizeState(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('صيغة البيانات غير صحيحة');
  }
  const stores = normalizeStores(raw);
  const validIds = new Set(stores.map(s => s.id));
  const bestPicks = {};
  if (raw.bestPicks && typeof raw.bestPicks === 'object') {
    for (const pt of PARTS) {
      const sid = raw.bestPicks[pt.key];
      if (sid && validIds.has(String(sid))) {
        bestPicks[pt.key] = String(sid);
      }
    }
  }
  const mixMode = raw.mixMode === 'cheapest' ? 'cheapest' : 'best';
  const deletedSeeds = Array.isArray(raw.deletedSeeds)
    ? [...new Set(raw.deletedSeeds.map(String))]
    : [];

  return {
    version: 2,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : new Date().toISOString(),
    mixMode,
    bestPicks,
    deletedSeeds,
    stores
  };
}

export function detectBackendConfig(env = process.env) {
  const upstashUrl = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const upstashToken = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  if (upstashUrl && upstashToken) {
    return {
      backend: 'upstash',
      persistent: true,
      url: upstashUrl.replace(/\/+$/, ''),
      token: upstashToken,
      key: env.TAGME3A_STATE_KEY || DEFAULT_KEY
    };
  }

  const ghToken = env.GITHUB_TOKEN;
  if (ghToken) {
    const ghRepo =
      env.GITHUB_REPO ||
      (env.VERCEL_GIT_REPO_OWNER && env.VERCEL_GIT_REPO_SLUG
        ? `${env.VERCEL_GIT_REPO_OWNER}/${env.VERCEL_GIT_REPO_SLUG}`
        : 'KirolosArian/test-eltagme3a');
    return {
      backend: 'github',
      persistent: true,
      token: ghToken,
      repo: ghRepo,
      branch: env.GITHUB_BRANCH || 'data',
      filePath: env.GITHUB_FILE_PATH || 'all-stores.json'
    };
  }

  if (env.VERCEL) {
    return {
      backend: 'browser-only',
      persistent: false
    };
  }

  return {
    backend: 'file',
    persistent: true
  };
}

export function createStorage(options = {}) {
  const env = options.env || process.env;
  const fetchFn = options.fetchFn || globalThis.fetch;
  const dataFilePath = options.dataFilePath || DEFAULT_SEED_PATH;
  const seedFilePath = options.seedFilePath || DEFAULT_SEED_PATH;
  const cfg = detectBackendConfig(env);

  async function readSeedFromDisk() {
    try {
      const raw = await fs.readFile(seedFilePath, 'utf8');
      return normalizeState(JSON.parse(raw));
    } catch {
      return normalizeState({ version: 2, stores: [], bestPicks: {}, mixMode: 'best', deletedSeeds: [] });
    }
  }

  async function upstashCommand(command) {
    const resp = await fetchFn(cfg.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(command)
    });
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      throw new Error(`Upstash error (${resp.status}): ${text}`);
    }
    const json = await resp.json();
    if (json.error) throw new Error(`Upstash error: ${json.error}`);
    return json.result;
  }

  function ghHeaders() {
    return {
      Authorization: `Bearer ${cfg.token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'tagme3a-vercel-app',
      'X-GitHub-Api-Version': '2022-11-28'
    };
  }

  function encodeRepoPath(p) {
    return p.split('/').map(encodeURIComponent).join('/');
  }

  async function ensureGitHubBranch() {
    const refUrl = `https://api.github.com/repos/${cfg.repo}/git/ref/heads/${encodeURIComponent(cfg.branch)}`;
    const check = await fetchFn(refUrl, { headers: ghHeaders() });
    if (check.ok) return;
    if (check.status !== 404) {
      throw new Error(`GitHub ref check failed (${check.status})`);
    }

    const repoResp = await fetchFn(`https://api.github.com/repos/${cfg.repo}`, { headers: ghHeaders() });
    if (!repoResp.ok) throw new Error(`GitHub repo fetch failed (${repoResp.status})`);
    const repoMeta = await repoResp.json();
    const defaultBranch = repoMeta.default_branch || 'main';

    const baseRefResp = await fetchFn(
      `https://api.github.com/repos/${cfg.repo}/git/ref/heads/${encodeURIComponent(defaultBranch)}`,
      { headers: ghHeaders() }
    );
    if (!baseRefResp.ok) throw new Error(`GitHub base branch fetch failed (${baseRefResp.status})`);
    const baseRef = await baseRefResp.json();

    const createResp = await fetchFn(`https://api.github.com/repos/${cfg.repo}/git/refs`, {
      method: 'POST',
      headers: ghHeaders(),
      body: JSON.stringify({
        ref: `refs/heads/${cfg.branch}`,
        sha: baseRef.object.sha
      })
    });
    if (!createResp.ok && createResp.status !== 422) {
      throw new Error(`GitHub branch create failed (${createResp.status})`);
    }
  }

  async function getGitHubFile() {
    const url = `https://api.github.com/repos/${cfg.repo}/contents/${encodeRepoPath(cfg.filePath)}?ref=${encodeURIComponent(cfg.branch)}`;
    const resp = await fetchFn(url, { headers: ghHeaders() });
    if (resp.status === 404) return null;
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      throw new Error(`GitHub read failed (${resp.status}): ${text}`);
    }
    const json = await resp.json();
    const content = Buffer.from(json.content || '', 'base64').toString('utf8');
    return {
      sha: json.sha,
      state: normalizeState(JSON.parse(content))
    };
  }

  async function putGitHubFile(nextState, existingSha) {
    const url = `https://api.github.com/repos/${cfg.repo}/contents/${encodeRepoPath(cfg.filePath)}`;
    const body = {
      message: `chore(data): update stores (${nextState.stores.length} stores)`,
      content: Buffer.from(JSON.stringify(nextState, null, 2) + '\n', 'utf8').toString('base64'),
      branch: cfg.branch
    };
    if (existingSha) body.sha = existingSha;

    const resp = await fetchFn(url, {
      method: 'PUT',
      headers: ghHeaders(),
      body: JSON.stringify(body)
    });
    return resp;
  }

  async function writeLocalAtomic(filePath, content) {
    const dir = path.dirname(filePath);
    await fs.mkdir(dir, { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, content, 'utf8');
    await fs.rename(tmpPath, filePath);
  }

  async function getState() {
    if (cfg.backend === 'upstash') {
      const raw = await upstashCommand(['GET', cfg.key]);
      if (raw === null || raw === undefined) {
        const seed = await readSeedFromDisk();
        await upstashCommand(['SET', cfg.key, JSON.stringify(seed)]);
        return { backend: cfg.backend, persistent: true, state: seed };
      }
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return { backend: cfg.backend, persistent: true, state: normalizeState(parsed) };
    }

    if (cfg.backend === 'github') {
      const existing = await getGitHubFile();
      if (existing) {
        return { backend: cfg.backend, persistent: true, state: existing.state };
      }
      const seed = await readSeedFromDisk();
      await ensureGitHubBranch();
      const firstWrite = await putGitHubFile(seed, null);
      if (!firstWrite.ok && firstWrite.status !== 409 && firstWrite.status !== 422) {
        const text = await firstWrite.text().catch(() => '');
        throw new Error(`GitHub seed write failed (${firstWrite.status}): ${text}`);
      }
      return { backend: cfg.backend, persistent: true, state: seed };
    }

    if (cfg.backend === 'file') {
      try {
        const raw = await fs.readFile(dataFilePath, 'utf8');
        return { backend: 'file', persistent: true, state: normalizeState(JSON.parse(raw)) };
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          const seed = await readSeedFromDisk();
          return { backend: 'file', persistent: true, state: seed };
        }
        throw err;
      }
    }

    const seed = await readSeedFromDisk();
    return { backend: 'browser-only', persistent: false, state: seed };
  }

  async function saveState(rawPayload) {
    const nextState = normalizeState({
      ...rawPayload,
      updatedAt: new Date().toISOString()
    });

    if (cfg.backend === 'upstash') {
      await upstashCommand(['SET', cfg.key, JSON.stringify(nextState)]);
      return { ok: true, backend: cfg.backend, persistent: true, state: nextState };
    }

    if (cfg.backend === 'github') {
      await ensureGitHubBranch();
      const current = await getGitHubFile();
      let resp = await putGitHubFile(nextState, current ? current.sha : null);
      if (resp.status === 409 || resp.status === 422) {
        const latest = await getGitHubFile();
        resp = await putGitHubFile(nextState, latest ? latest.sha : null);
      }
      if (!resp.ok) {
        const text = await resp.text().catch(() => '');
        throw new Error(`GitHub write failed (${resp.status}): ${text}`);
      }
      return { ok: true, backend: cfg.backend, persistent: true, state: nextState };
    }

    if (cfg.backend === 'file') {
      await writeLocalAtomic(dataFilePath, JSON.stringify(nextState, null, 2) + '\n');
      return { ok: true, backend: 'file', persistent: true, state: nextState };
    }

    return {
      ok: true,
      backend: 'browser-only',
      persistent: false,
      state: nextState
    };
  }

  return {
    config: cfg,
    getState,
    saveState
  };
}

export async function readJsonBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      return req.body.trim() ? JSON.parse(req.body) : {};
    }
    if (Buffer.isBuffer(req.body)) {
      const str = req.body.toString('utf8').trim();
      return str ? JSON.parse(str) : {};
    }
    return req.body;
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

export function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.end(JSON.stringify(payload));
}
