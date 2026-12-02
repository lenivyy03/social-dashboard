const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// Mock ligero en memoria de Cloudflare D1 y R2 para probar el Worker completo sin red.
function createMockD1() {
  const accounts = new Map();
  const posts = new Map();

  function runQuery(sql, params) {
    const clean = sql.replace(/\s+/g, ' ').trim();
    if (/^INSERT INTO accounts/i.test(clean)) {
      const [page_id, page_name, ig_user_id, ig_username, encrypted_token, token_iv, token_type, default_auto_publish, updated_at] = params;
      accounts.set(page_id, { page_id, page_name, ig_user_id, ig_username, encrypted_token, token_iv, token_type, default_auto_publish, updated_at });
      return { success: true };
    }
    if (/^SELECT \* FROM accounts WHERE page_id = \?$/i.test(clean)) {
      const row = accounts.get(params[0]);
      return { first: row ? { ...row } : null };
    }
    if (/^SELECT page_id, page_name/i.test(clean)) {
      return { results: [...accounts.values()].sort((a, b) => a.page_name.localeCompare(b.page_name)).map(r => ({ ...r })) };
    }
    if (/^DELETE FROM accounts WHERE page_id = \?$/i.test(clean)) {
      accounts.delete(params[0]);
      return { success: true };
    }
    if (/^INSERT INTO scheduled_posts/i.test(clean)) {
      const [id, page_id, platforms, media_type, caption, media_urls, r2_keys, scheduled_at, timezone, auto_publish, approved, status, fb_status, ig_status, tt_status, created_by, created_at, updated_at] = params;
      posts.set(id, {
        id, page_id, platforms, media_type, caption, media_urls, r2_keys,
        scheduled_at, timezone, auto_publish, approved, status,
        fb_status, fb_post_id: null, fb_error: null,
        ig_status, ig_container_id: null, ig_child_ids: null, ig_media_id: null, ig_error: null,
        tt_status: tt_status || 'skipped', tt_post_url: null, tt_published_at: null,
        attempts: 0, last_attempt_at: null, published_at: null,
        created_by, created_at, updated_at
      });
      return { success: true };
    }
    if (/^SELECT p\.\*, a\.page_name, a\.ig_username FROM scheduled_posts p LEFT JOIN accounts a ON a\.page_id = p\.page_id WHERE p\.id = \?$/i.test(clean)) {
      const row = posts.get(params[0]);
      if (!row) return { first: null };
      const acc = accounts.get(row.page_id);
      return { first: { ...row, page_name: acc?.page_name, ig_username: acc?.ig_username } };
    }
    if (/^SELECT \* FROM scheduled_posts WHERE id = \?$/i.test(clean)) {
      const row = posts.get(params[0]);
      return { first: row ? { ...row } : null };
    }
    if (/^SELECT \* FROM scheduled_posts WHERE approved = 1/i.test(clean)) {
      const [nowIso, limit] = params;
      const results = [...posts.values()]
        .filter(r => r.approved === 1 && ((r.status === 'scheduled' && r.scheduled_at <= nowIso) || r.status === 'processing'))
        .sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at))
        .slice(0, limit)
        .map(r => ({ ...r }));
      return { results };
    }
    if (/^SELECT p\.\*, a\.page_name, a\.ig_username FROM scheduled_posts p LEFT JOIN accounts a/i.test(clean)) {
      let list = [...posts.values()];
      let idx = 0;
      if (clean.includes('p.page_id = ?')) { const val = params[idx++]; list = list.filter(r => r.page_id === val); }
      if (clean.includes('p.status = ?')) { const val = params[idx++]; list = list.filter(r => r.status === val); }
      const limit = params[idx];
      list = list.sort((a, b) => b.scheduled_at.localeCompare(a.scheduled_at)).slice(0, limit).map(r => {
        const acc = accounts.get(r.page_id);
        return { ...r, page_name: acc?.page_name, ig_username: acc?.ig_username };
      });
      return { results: list };
    }
    if (/^UPDATE scheduled_posts SET status = \?, fb_status = \?/i.test(clean)) {
      const [status, fb_status, fb_post_id, fb_error, ig_status, ig_container_id, ig_child_ids, ig_media_id, ig_error, tt_status, attempts, last_attempt_at, published_at, updated_at, id] = params;
      const row = posts.get(id);
      Object.assign(row, { status, fb_status, fb_post_id, fb_error, ig_status, ig_container_id, ig_child_ids, ig_media_id, ig_error, tt_status, attempts, last_attempt_at, published_at, updated_at });
      return { success: true };
    }
    if (/^UPDATE scheduled_posts SET status = \?, tt_status = 'published'/i.test(clean)) {
      const [status, tt_post_url, tt_published_at, published_at, updated_at, id] = params;
      const row = posts.get(id);
      Object.assign(row, { status, tt_status: 'published', tt_post_url, tt_published_at, published_at, updated_at });
      return { success: true };
    }
    if (/^UPDATE scheduled_posts SET platforms = \?/i.test(clean)) {
      const [platforms, media_type, caption, media_urls, r2_keys, scheduled_at, timezone, auto_publish, approved, status, fb_status, fb_error, ig_status, ig_container_id, ig_error, tt_status, attempts, updated_at, id] = params;
      const row = posts.get(id);
      Object.assign(row, { platforms, media_type, caption, media_urls, r2_keys, scheduled_at, timezone, auto_publish, approved, status, fb_status, fb_error, ig_status, ig_container_id, ig_error, tt_status, attempts, updated_at });
      return { success: true };
    }
    if (/^UPDATE scheduled_posts SET status = 'cancelled'/i.test(clean)) {
      const [updated_at, id] = params;
      const row = posts.get(id);
      Object.assign(row, { status: 'cancelled', updated_at });
      return { success: true };
    }
    if (/^DELETE FROM scheduled_posts WHERE id = \?$/i.test(clean)) {
      posts.delete(params[0]);
      return { success: true };
    }
    throw new Error(`Consulta SQL no simulada en prueba: ${clean}`);
  }

  return {
    accounts,
    posts,
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...args) { bound = args; return stmt; },
        async first() { return runQuery(sql, bound).first ?? null; },
        async all() { return { results: runQuery(sql, bound).results ?? [] }; },
        async run() { return runQuery(sql, bound); }
      };
      return stmt;
    }
  };
}

function createMockR2() {
  const store = new Map();
  const multiparts = new Map();
  return {
    store,
    async put(key, body, meta = {}) {
      const bytes = body instanceof ArrayBuffer ? new Uint8Array(body) : new Uint8Array(body);
      store.set(key, { body: bytes, size: bytes.byteLength, httpMetadata: meta.httpMetadata || {} });
    },
    async createMultipartUpload(key, meta = {}) {
      const uploadId = `mp_${Date.now()}_${multiparts.size + 1}`;
      multiparts.set(`${key}|${uploadId}`, { key, meta, parts: new Map() });
      return { uploadId };
    },
    resumeMultipartUpload(key, uploadId) {
      const state = multiparts.get(`${key}|${uploadId}`);
      if (!state) throw new Error('Upload multiparte no encontrado');
      return {
        async uploadPart(partNumber, body) {
          const bytes = body instanceof ArrayBuffer ? new Uint8Array(body) : new Uint8Array(body);
          const etag = `etag_${partNumber}_${bytes.byteLength}`;
          state.parts.set(partNumber, { bytes, etag });
          return { partNumber, etag };
        },
        async complete(parts) {
          const ordered = parts.map(p => state.parts.get(p.partNumber).bytes);
          const total = ordered.reduce((sum, arr) => sum + arr.byteLength, 0);
          const merged = new Uint8Array(total);
          let offset = 0;
          for (const chunk of ordered) { merged.set(chunk, offset); offset += chunk.byteLength; }
          store.set(key, { body: merged, size: total, httpMetadata: state.meta.httpMetadata || {} });
          multiparts.delete(`${key}|${uploadId}`);
        },
        async abort() {
          multiparts.delete(`${key}|${uploadId}`);
        }
      };
    },
    async get(key) {
      return store.get(key) || null;
    },
    async delete(key) {
      store.delete(key);
    }
  };
}

(async () => {
  const workerDir = path.resolve(__dirname, '../publisher/worker/src');
  const cryptoMod = await import(pathToFileURL(path.join(workerDir, 'crypto.js')).href);
  const schedulerMod = await import(pathToFileURL(path.join(workerDir, 'scheduler.js')).href);
  const indexMod = await import(pathToFileURL(path.join(workerDir, 'index.js')).href);

  // 1) Cifrado AES-GCM y firma HMAC
  const secret = 'super-clave-de-prueba-32-caracteres!';
  const enc = await cryptoMod.encryptSecret('EAA_SECRET_TOKEN_123', secret);
  assert.notEqual(enc.ciphertext, 'EAA_SECRET_TOKEN_123');
  assert.equal(await cryptoMod.decryptSecret(enc.ciphertext, enc.iv, secret), 'EAA_SECRET_TOKEN_123');

  const futureExp = Math.floor(Date.now() / 1000) + 3600;
  const sig = await cryptoMod.signMediaKey('uploads/demo.mp4', futureExp, secret);
  assert.equal(await cryptoMod.verifyMediaSignature('uploads/demo.mp4', futureExp, sig, secret), true);
  assert.equal(await cryptoMod.verifyMediaSignature('uploads/demo.mp4', futureExp, '0000', secret), false);
  assert.equal(await cryptoMod.verifyMediaSignature('uploads/demo.mp4', futureExp - 7200, sig, secret), false);

  // 2) Normalización horaria Hermosillo (UTC-7 todo el año)
  assert.equal(
    schedulerMod.normalizeScheduledAt('2026-12-05 18:00', 'America/Hermosillo'),
    '2026-12-06T01:00:00.000Z'
  );

  // 3) Flujo completo del Worker (auth, conexión, R2, agenda y máquina de estados 2 pasos de IG)
  const DB = createMockD1();
  const MEDIA_BUCKET = createMockR2();
  const env = {
    DB,
    MEDIA_BUCKET,
    API_KEY: 'api-key-secreta',
    TOKEN_ENCRYPTION_KEY: secret,
    META_APP_ID: 'app-123',
    META_APP_SECRET: 'app-secret-456',
    META_API_VERSION: 'v25.0',
    ALLOWED_ORIGIN: '*'
  };

  let igStatusCode = 'IN_PROGRESS';
  const metaCalls = [];
  const mockFetch = async (url, options = {}) => {
    const rawUrl = String(url);
    metaCalls.push({ url: rawUrl, method: options.method || 'GET', body: options.body ? String(options.body) : '' });
    if (rawUrl.includes('/oauth/access_token')) {
      return new Response(JSON.stringify({ access_token: 'LONG_USER_TOKEN' }), { status: 200 });
    }
    if (rawUrl.includes('/me/accounts')) {
      return new Response(JSON.stringify({
        data: [{
          id: 'page-als',
          name: 'ALS Hermosillo',
          access_token: 'PERMANENT_PAGE_TOKEN',
          instagram_business_account: { id: 'ig-als', username: 'als.hermosillo' }
        }]
      }), { status: 200 });
    }
    if (rawUrl.endsWith('/page-als/videos')) {
      return new Response(JSON.stringify({ id: 'fb_vid_999' }), { status: 200 });
    }
    if (rawUrl.endsWith('/ig-als/media')) {
      return new Response(JSON.stringify({ id: 'ig_container_777' }), { status: 200 });
    }
    if (rawUrl.includes('/ig_container_777?')) {
      return new Response(JSON.stringify({ status_code: igStatusCode }), { status: 200 });
    }
    if (rawUrl.endsWith('/ig-als/media_publish')) {
      return new Response(JSON.stringify({ id: 'ig_media_888' }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: { message: `Ruta inesperada: ${rawUrl}` } }), { status: 400 });
  };

  const authHeaders = { Authorization: 'Bearer api-key-secreta' };

  // Health y 401
  const healthRes = await indexMod.handleRequest(new Request('https://worker.example.dev/health'), env, mockFetch);
  assert.equal(healthRes.status, 200);
  const unauthRes = await indexMod.handleRequest(new Request('https://worker.example.dev/api/accounts'), env, mockFetch);
  assert.equal(unauthRes.status, 401);

  // Conectar cuentas con intercambio a token permanente
  const connectRes = await indexMod.handleRequest(new Request('https://worker.example.dev/api/accounts/connect', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ userAccessToken: 'SHORT_TOKEN' })
  }), env, mockFetch);
  assert.equal(connectRes.status, 200);
  const connected = await connectRes.json();
  assert.equal(connected.count, 1);
  assert.equal(connected.connected[0].igUsername, 'als.hermosillo');

  // GET /api/accounts nunca filtra tokens
  const accRes = await indexMod.handleRequest(new Request('https://worker.example.dev/api/accounts', { headers: authHeaders }), env, mockFetch);
  const accJson = await accRes.json();
  assert.equal(accJson.accounts.length, 1);
  assert.equal(accJson.accounts[0].encrypted_token, undefined);
  assert.equal(accJson.accounts[0].pageAccessToken, undefined);

  // Subir video a R2 y probar proxy firmado
  const uploadRes = await indexMod.handleRequest(new Request('https://worker.example.dev/api/media', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'video/mp4', 'X-Filename': 'reel-demo.mp4' },
    body: new Uint8Array([1, 2, 3, 4])
  }), env, mockFetch);
  assert.equal(uploadRes.status, 201);
  const uploaded = await uploadRes.json();
  assert(MEDIA_BUCKET.store.has(uploaded.key));

  const serveOk = await indexMod.handleRequest(new Request(uploaded.url), env, mockFetch);
  assert.equal(serveOk.status, 200);
  assert.equal(serveOk.headers.get('Content-Type'), 'video/mp4');
  const serveBad = await indexMod.handleRequest(new Request(uploaded.url + 'tampered'), env, mockFetch);
  assert.equal(serveBad.status, 403);

  // Validación: Instagram no acepta solo texto
  const invalidIg = await indexMod.handleRequest(new Request('https://worker.example.dev/api/posts', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ pageId: 'page-als', platforms: ['ig'], mediaType: 'text', caption: 'Hola', scheduledAt: '2026-12-05 10:00' })
  }), env, mockFetch);
  assert.equal(invalidIg.status, 400);

  // Programar Reel en FB + IG con autopublicación directa
  const createRes = await indexMod.handleRequest(new Request('https://worker.example.dev/api/posts', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pageId: 'page-als',
      platforms: ['fb', 'ig'],
      mediaType: 'reel',
      caption: 'Reel programado por IA',
      mediaUrls: [uploaded.url],
      r2Keys: [uploaded.key],
      scheduledAt: '2026-12-05 18:00',
      timezone: 'America/Hermosillo',
      autoPublish: true
    })
  }), env, mockFetch);
  assert.equal(createRes.status, 201);
  const { post } = await createRes.json();
  assert.equal(post.status, 'scheduled');
  assert.equal(post.approved, true);

  // Antes de la hora programada: el Cron no publica nada
  const earlyCycle = await schedulerMod.runScheduledCycle(env, {
    now: new Date('2026-12-06T00:59:00.000Z'),
    fetchImpl: mockFetch
  });
  assert.equal(earlyCycle.processedCount, 0);

  // Minuto T (hora exacta): FB publica, IG crea contenedor y queda en 'processing'
  const cycle1 = await schedulerMod.runScheduledCycle(env, {
    now: new Date('2026-12-06T01:00:00.000Z'),
    fetchImpl: mockFetch
  });
  assert.equal(cycle1.processedCount, 1);
  assert.equal(cycle1.processed[0].fbStatus, 'published');
  assert.equal(cycle1.processed[0].fbPostId, 'fb_vid_999');
  assert.equal(cycle1.processed[0].igStatus, 'processing');
  assert.equal(cycle1.processed[0].igContainerId, 'ig_container_777');
  assert.equal(cycle1.processed[0].status, 'processing');
  assert(MEDIA_BUCKET.store.has(uploaded.key), 'El archivo R2 debe seguir disponible mientras IG procesa');

  // Minuto T+1: IG sigue IN_PROGRESS
  const cycle2 = await schedulerMod.runScheduledCycle(env, {
    now: new Date('2026-12-06T01:01:00.000Z'),
    fetchImpl: mockFetch
  });
  assert.equal(cycle2.processed[0].status, 'processing');

  // Minuto T+2: IG pasa a FINISHED -> media_publish y borrado automático en R2
  igStatusCode = 'FINISHED';
  const cycle3 = await schedulerMod.runScheduledCycle(env, {
    now: new Date('2026-12-06T01:02:00.000Z'),
    fetchImpl: mockFetch
  });
  assert.equal(cycle3.processed[0].igStatus, 'published');
  assert.equal(cycle3.processed[0].igMediaId, 'ig_media_888');
  assert.equal(cycle3.processed[0].status, 'published');
  assert.equal(MEDIA_BUCKET.store.has(uploaded.key), false, 'Al publicarse en todas las redes se borra el archivo temporal de R2');

  // Cancelar borra R2 también
  const upload2 = await (await indexMod.handleRequest(new Request('https://worker.example.dev/api/media', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'image/jpeg', 'X-Filename': 'foto.jpg' },
    body: new Uint8Array([9, 8, 7])
  }), env, mockFetch)).json();
  const post2 = (await (await indexMod.handleRequest(new Request('https://worker.example.dev/api/posts', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ pageId: 'page-als', platforms: ['fb'], mediaType: 'image', caption: 'Cancelar', mediaUrls: [upload2.url], r2Keys: [upload2.key], scheduledAt: '2026-12-07 10:00' })
  }), env, mockFetch)).json()).post;
  const delRes = await indexMod.handleRequest(new Request(`https://worker.example.dev/api/posts/${post2.id}`, {
    method: 'DELETE',
    headers: authHeaders
  }), env, mockFetch);
  assert.equal(delRes.status, 200);
  assert.equal(MEDIA_BUCKET.store.has(upload2.key), false);

  // Subida multiparte para videos grandes (>100 MB, hasta 300 MB)
  const mpStart = await (await indexMod.handleRequest(new Request('https://worker.example.dev/api/media/multipart/start', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: 'reel-150mb.mp4', contentType: 'video/mp4', sizeBytes: 150 * 1024 * 1024 })
  }), env, mockFetch)).json();
  assert(mpStart.key && mpStart.uploadId);
  const p1 = await (await indexMod.handleRequest(new Request(`https://worker.example.dev/api/media/multipart/part?key=${encodeURIComponent(mpStart.key)}&uploadId=${encodeURIComponent(mpStart.uploadId)}&partNumber=1`, {
    method: 'PUT',
    headers: { ...authHeaders, 'Content-Type': 'application/octet-stream' },
    body: new Uint8Array([10, 20, 30])
  }), env, mockFetch)).json();
  const p2 = await (await indexMod.handleRequest(new Request(`https://worker.example.dev/api/media/multipart/part?key=${encodeURIComponent(mpStart.key)}&uploadId=${encodeURIComponent(mpStart.uploadId)}&partNumber=2`, {
    method: 'PUT',
    headers: { ...authHeaders, 'Content-Type': 'application/octet-stream' },
    body: new Uint8Array([40, 50])
  }), env, mockFetch)).json();
  const mpComplete = await (await indexMod.handleRequest(new Request('https://worker.example.dev/api/media/multipart/complete', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: mpStart.key, uploadId: mpStart.uploadId, parts: [p1, p2], contentType: 'video/mp4', sizeBytes: 5 })
  }), env, mockFetch)).json();
  assert.equal(MEDIA_BUCKET.store.get(mpStart.key).size, 5);
  const mpServe = await indexMod.handleRequest(new Request(`${mpComplete.url}&download=1`), env, mockFetch);
  assert.equal(mpServe.status, 200);
  assert.match(mpServe.headers.get('Content-Disposition') || '', /^attachment; filename="/);

  // Flujo TikTok asistido (Opción B): FB autopublica, TikTok queda 'ready' conservando R2 hasta tiktok-done
  const ttPost = (await (await indexMod.handleRequest(new Request('https://worker.example.dev/api/posts', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pageId: 'page-als',
      platforms: ['fb', 'tt'],
      mediaType: 'reel',
      caption: 'Reel FB automático + TikTok asistido',
      mediaUrls: [mpComplete.url],
      r2Keys: [mpStart.key],
      scheduledAt: '2026-12-08 12:00'
    })
  }), env, mockFetch)).json()).post;
  assert.equal(ttPost.ttStatus, 'pending');
  const ttCycle = await schedulerMod.runScheduledCycle(env, {
    now: new Date('2026-12-08T19:00:00.000Z'),
    fetchImpl: mockFetch
  });
  assert.equal(ttCycle.processed[0].fbStatus, 'published');
  assert.equal(ttCycle.processed[0].ttStatus, 'ready');
  assert.equal(ttCycle.processed[0].status, 'awaiting_manual');
  assert(MEDIA_BUCKET.store.has(mpStart.key), 'R2 debe mantenerse descargable hasta marcar TikTok publicado');

  const ttDoneRes = await indexMod.handleRequest(new Request(`https://worker.example.dev/api/posts/${ttPost.id}/tiktok-done`, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ postUrl: 'https://www.tiktok.com/@als20mx/video/123456' })
  }), env, mockFetch);
  assert.equal(ttDoneRes.status, 200);
  const { post: ttFinished } = await ttDoneRes.json();
  assert.equal(ttFinished.ttStatus, 'published');
  assert.equal(ttFinished.status, 'published');
  assert.equal(MEDIA_BUCKET.store.has(mpStart.key), false, 'Al confirmar TikTok publicado se limpia R2');

  // Marcar TikTok publicado antes de la hora de FB no adelanta FB ni borra R2
  const upload3 = await (await indexMod.handleRequest(new Request('https://worker.example.dev/api/media', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'video/mp4', 'X-Filename': 'early-tt.mp4' },
    body: new Uint8Array([5, 6, 7])
  }), env, mockFetch)).json();
  const earlyTtPost = (await (await indexMod.handleRequest(new Request('https://worker.example.dev/api/posts', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pageId: 'page-als',
      platforms: ['fb', 'tt'],
      mediaType: 'reel',
      caption: 'TikTok temprano + FB después',
      mediaUrls: [upload3.url],
      r2Keys: [upload3.key],
      scheduledAt: '2026-12-09 18:00'
    })
  }), env, mockFetch)).json()).post;
  const earlyDone = await (await indexMod.handleRequest(new Request(`https://worker.example.dev/api/posts/${earlyTtPost.id}/tiktok-done`, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({})
  }), env, mockFetch)).json();
  assert.equal(earlyDone.post.ttStatus, 'published');
  assert.equal(earlyDone.post.fbStatus, 'pending');
  assert.equal(earlyDone.post.status, 'scheduled', 'FB sigue programado para su hora sin adelantarse');
  assert(MEDIA_BUCKET.store.has(upload3.key), 'R2 debe permanecer disponible para el envío futuro de FB');

  console.log('Scheduler worker test OK: cifrado AES-GCM, R2 firmado, multiparte 300MB, FB+IG 2 pasos, TikTok asistido y limpieza automática.');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
