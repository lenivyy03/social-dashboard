const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const { readFileSync } = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

// Ejecuta el esquema y las consultas SQL reales detrás de la interfaz D1.
function createTestD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(path.join(__dirname, '../publisher/worker/schema.sql'), 'utf8'));
  return {
    prepare(sql) {
      const query = db.prepare(sql);
      let bound = [];
      const stmt = {
        bind(...args) { bound = args; return stmt; },
        async first() { return query.get(...bound) ?? null; },
        async all() { return { results: query.all(...bound) }; },
        async run() { return { meta: query.run(...bound) }; }
      };
      return stmt;
    }
  };
}

function createMockR2() {
  const store = new Map();
  const multiparts = new Map();
  const reads = [];
  const deletes = [];
  return {
    store, reads, deletes,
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
    async head(key) {
      const object = store.get(key);
      return object ? { size: object.size, httpMetadata: object.httpMetadata } : null;
    },
    async get(key, { range } = {}) {
      reads.push(range);
      const object = store.get(key);
      if (!object) return null;
      if (!range) return object;
      return { ...object, body: object.body.slice(range.offset, range.offset + range.length) };
    },
    async delete(key) {
      deletes.push(key);
      store.delete(key);
    }
  };
}

(async () => {
  const workerDir = path.resolve(__dirname, '../publisher/worker/src');
  const cryptoMod = await import(pathToFileURL(path.join(workerDir, 'crypto.js')).href);
  const schedulerMod = await import(pathToFileURL(path.join(workerDir, 'scheduler.js')).href);
  const indexMod = await import(pathToFileURL(path.join(workerDir, 'index.js')).href);
  const metaMod = await import(pathToFileURL(path.join(workerDir, 'meta.js')).href);

  // meta.js usa redirect: 'error' para rupload.facebook.com; Cloudflare Workers lo requiere habilitado en wrangler.toml.
  const wranglerConfig = readFileSync(path.join(__dirname, '../publisher/worker/wrangler.toml'), 'utf8');
  const compatDateMatch = wranglerConfig.match(/compatibility_date\s*=\s*"(\d{4}-\d{2}-\d{2})"/);
  const hasRedirectErrorFlag = /compatibility_flags\s*=\s*\[[^\]]*"fetch_redirect_error"/.test(wranglerConfig);
  assert.ok(
    hasRedirectErrorFlag || (compatDateMatch && compatDateMatch[1] >= '2026-12-22'),
    'wrangler.toml debe habilitar fetch_redirect_error o compatibility_date >= 2026-12-22 para redirect: "error"'
  );

  // Las páginas para Meta son públicas y no dependen de credenciales ni bindings.
  for (const [route, title] of Object.entries({
    '/privacy': 'Política de privacidad',
    '/data-deletion': 'Eliminación de datos'
  })) {
    const url = `https://publisher.example${route}`;
    const page = await indexMod.handleRequest(new Request(url), {});
    const head = await indexMod.handleRequest(new Request(url, { method: 'HEAD' }), {});
    assert.equal(page.status, 200);
    assert.equal(head.status, 200);
    assert.equal(page.headers.get('Content-Type'), 'text/html; charset=utf-8');
    assert.equal(head.headers.get('Content-Type'), page.headers.get('Content-Type'));
    assert.match(await page.text(), new RegExp(`^<!DOCTYPE html>[\\s\\S]*<h1>${title}</h1>`));
    assert.equal(await head.text(), '');
  }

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
  const DB = createTestD1();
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
  let fbVideoStatus = { video_status: 'processing' };
  const uploadedReel = {
    video_status: 'processing', uploading_phase: { status: 'complete' },
    processing_phase: { status: 'not_started' }, publishing_phase: { status: 'not_started' }
  };
  let fbReelStatus = uploadedReel;
  let fbStoryStatus = uploadedReel;
  let finishCount = 0;
  let fbReelStartCount = 0;
  let videoStartCount = 0;
  let pauseFinish;
  const metaCalls = [];
  const mockFetch = async (url, options = {}) => {
    const rawUrl = String(url);
    metaCalls.push({ url: rawUrl, method: options.method || 'GET', body: options.body, headers: options.headers });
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
      assert.equal(options.body.get('file_url').startsWith('https://worker.example.dev/media/'), true);
      return Response.json({ id: `fb_video_${++videoStartCount}` });
    }
    if (rawUrl.endsWith('/page-als/video_reels')) {
      assert.equal(options.body.get('access_token'), 'PERMANENT_PAGE_TOKEN');
      if (options.body.get('upload_phase') === 'start') {
        const video_id = `fb_reel_${++fbReelStartCount}`;
        return Response.json(fbReelStartCount === 1 ? {
          video_id, upload_url: `https://rupload.facebook.com/video-upload/v25.0/${video_id}`
        } : { video_id });
      }
      assert.equal(options.body.get('upload_phase'), 'finish');
      assert.equal(options.body.get('video_state'), 'PUBLISHED');
      finishCount++;
      if (pauseFinish) await pauseFinish();
      return Response.json({ success: true });
    }
    if (rawUrl.endsWith('/page-als/photos')) {
      assert.equal(options.body.get('published'), 'false');
      return Response.json({ id: 'fb_story_photo' });
    }
    if (rawUrl.endsWith('/page-als/photo_stories')) {
      assert.equal(options.body.get('photo_id'), 'fb_story_photo');
      return Response.json({ success: true, post_id: 'fb_photo_story_post' });
    }
    if (rawUrl.endsWith('/page-als/video_stories')) {
      if (options.body.get('upload_phase') === 'start') {
        return Response.json({ video_id: 'fb_story_video' });
      }
      assert.equal(options.body.get('upload_phase'), 'finish');
      assert.equal(options.body.get('video_id'), 'fb_story_video');
      assert.equal(options.body.has('video_state'), false);
      return Response.json({ success: true, post_id: 'fb_video_story_post' });
    }
    if (rawUrl.startsWith('https://rupload.facebook.com/')) {
      assert.equal(options.method, 'POST');
      assert.equal(options.headers.Authorization, 'OAuth PERMANENT_PAGE_TOKEN');
      assert.match(options.headers.file_url, /^https:\/\/worker\.example\.dev\/media\/.+sig=/);
      return Response.json({ success: true });
    }
    if (/\/fb_(reel|video)_\d+\?/.test(rawUrl)) {
      assert.equal(new URL(rawUrl).searchParams.get('fields'), 'status');
      return Response.json({ status: rawUrl.includes('/fb_reel_') ? fbReelStatus : fbVideoStatus });
    }
    if (rawUrl.includes('/fb_story_video?')) return Response.json({ status: fbStoryStatus });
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
  const media = Uint8Array.from({ length: 200 }, (_, index) => index);
  const uploadRes = await indexMod.handleRequest(new Request('https://worker.example.dev/api/media', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'video/mp4', 'X-Filename': 'reel-demo.mp4' },
    body: media
  }), env, mockFetch);
  assert.equal(uploadRes.status, 201);
  const uploaded = await uploadRes.json();
  assert(MEDIA_BUCKET.store.has(uploaded.key));

  const serveOk = await indexMod.handleRequest(new Request(uploaded.url), env, mockFetch);
  assert.equal(serveOk.status, 200);
  assert.equal(serveOk.headers.get('Content-Type'), 'video/mp4');
  assert.equal(serveOk.headers.get('Accept-Ranges'), 'bytes');
  assert.equal(serveOk.headers.get('Content-Length'), '200');
  assert.deepEqual(new Uint8Array(await serveOk.arrayBuffer()), media);
  const fullHead = await indexMod.handleRequest(new Request(uploaded.url, { method: 'HEAD' }), env, mockFetch);
  assert.equal(fullHead.status, 200);
  assert.equal(fullHead.headers.get('Content-Length'), '200');
  assert.equal(fullHead.headers.get('Accept-Ranges'), 'bytes');
  assert.equal(fullHead.body, null);
  assert.deepEqual(MEDIA_BUCKET.reads, [undefined], 'HEAD solo consulta metadatos');

  for (const [range, start, end] of [
    ['bytes=0-99', 0, 99], ['bytes=100-', 100, 199], ['bytes=-50', 150, 199],
    ['bytes=190-300', 190, 199], ['bytes=-999', 0, 199]
  ]) {
    for (const method of ['GET', 'HEAD']) {
      const response = await indexMod.handleRequest(new Request(uploaded.url, { method, headers: { Range: range } }), env, mockFetch);
      assert.equal(response.status, 206);
      assert.equal(response.headers.get('Accept-Ranges'), 'bytes');
      assert.equal(response.headers.get('Content-Range'), `bytes ${start}-${end}/200`);
      assert.equal(response.headers.get('Content-Length'), String(end - start + 1));
      if (method === 'HEAD') assert.equal(response.body, null);
      else assert.deepEqual(new Uint8Array(await response.arrayBuffer()), media.slice(start, end + 1));
    }
    assert.deepEqual(MEDIA_BUCKET.reads.at(-1), { offset: start, length: end - start + 1 });
  }
  for (const range of ['bytes=200-', 'bytes=100-20', 'bytes=-0', 'bytes=-', 'bytes=0-3,10-20', 'items=1-5']) {
    const response = await indexMod.handleRequest(new Request(uploaded.url, { headers: { Range: range } }), env, mockFetch);
    assert.equal(response.status, 416);
    assert.equal(response.headers.get('Content-Range'), 'bytes */200');
    assert.equal(response.headers.get('Content-Length'), '0');
  }
  assert.equal(MEDIA_BUCKET.reads.length, 6, 'Las peticiones inválidas tampoco descargan el cuerpo');
  const serveBad = await indexMod.handleRequest(new Request(uploaded.url + 'tampered'), env, mockFetch);
  assert.equal(serveBad.status, 403);
  const invalidHead = await indexMod.handleRequest(new Request(uploaded.url + 'tampered', {
    method: 'HEAD', headers: { Range: 'bytes=0-99' }
  }), env, mockFetch);
  assert.equal(invalidHead.status, 403);
  assert.equal(invalidHead.body, null);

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

  // Minuto T: FB inicia el Reel con la URL firmada e IG crea su contenedor.
  const cycle1 = await schedulerMod.runScheduledCycle(env, {
    now: new Date('2026-12-06T01:00:00.000Z'),
    fetchImpl: mockFetch
  });
  assert.equal(cycle1.processedCount, 1);
  assert.equal(cycle1.processed[0].fbStatus, 'processing');
  assert.equal(cycle1.processed[0].fbPostId, 'fb_reel_1');
  assert.equal(cycle1.processed[0].igStatus, 'processing');
  assert.equal(cycle1.processed[0].igContainerId, 'ig_container_777');
  assert.equal(cycle1.processed[0].status, 'processing');
  assert(MEDIA_BUCKET.store.has(uploaded.key), 'El archivo R2 debe seguir disponible mientras IG procesa');

  // Minuto T+1: FB acepta finish e IG termina. R2 sigue disponible para FB.
  igStatusCode = 'FINISHED';
  const cycle2 = await schedulerMod.runScheduledCycle(env, {
    now: new Date('2026-12-06T01:01:00.000Z'),
    fetchImpl: mockFetch
  });
  assert.equal(cycle2.processed[0].status, 'processing');
  assert.equal(cycle2.processed[0].igStatus, 'published');
  assert.equal(cycle2.processed[0].igMediaId, 'ig_media_888');
  assert.equal(cycle2.processed[0].fbStatus, 'processing');
  assert.equal(cycle2.processed[0].fbError, null);
  assert.equal(finishCount, 1);
  const finishCall = metaCalls.find(call => call.body?.get('upload_phase') === 'finish');
  assert.equal(finishCall.body.get('video_id'), 'fb_reel_1');
  assert.equal(finishCall.body.get('description'), 'Reel programado por IA');
  assert.deepEqual(MEDIA_BUCKET.deletes, []);
  assert(MEDIA_BUCKET.store.has(uploaded.key));

  // Minuto T+2: FB devuelve ready sin fases y se limpia R2.
  fbReelStatus = { video_status: 'ready' };
  const cycle3 = await schedulerMod.runScheduledCycle(env, {
    now: new Date('2026-12-06T01:02:00.000Z'),
    fetchImpl: mockFetch
  });
  assert.equal(cycle3.processed[0].igStatus, 'published');
  assert.equal(cycle3.processed[0].igMediaId, 'ig_media_888');
  assert.equal(cycle3.processed[0].status, 'published');
  assert.equal(cycle3.processed[0].fbStatus, 'published');
  assert.equal(finishCount, 1);
  assert.deepEqual(MEDIA_BUCKET.deletes, [uploaded.key]);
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

  // TikTok queda listo y puede confirmarse mientras el Reel está en procesamiento.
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
  assert.equal(ttCycle.processed[0].fbStatus, 'processing');
  assert.equal(ttCycle.processed[0].ttStatus, 'ready');
  assert.equal(ttCycle.processed[0].status, 'processing');
  assert(metaCalls.some(call => call.url === 'https://rupload.facebook.com/video-upload/v25.0/fb_reel_2'));

  const tick = minute => schedulerMod.runScheduledCycle(env, {
    now: new Date(Date.UTC(2026, 11, 8, 19, minute)), fetchImpl: mockFetch
  });
  const publishNow = async id => {
    const response = await indexMod.handleRequest(new Request(`https://worker.example.dev/api/posts/${id}/publish-now`, {
      method: 'POST', headers: authHeaders
    }), env, mockFetch);
    assert.equal(response.status, 200);
    return (await response.json()).post;
  };
  fbReelStatus = { ...uploadedReel, uploading_phase: { status: 'in_progress' } };
  assert.equal((await tick(1)).processed[0].fbStatus, 'processing');
  assert.equal(finishCount, 1);

  // Cron y publish-now se solapan mientras se envía finish.
  fbReelStatus = { ...uploadedReel, uploading_phase: { status: 'completed' } };
  const enteredFinish = Promise.withResolvers();
  const releaseFinish = Promise.withResolvers();
  pauseFinish = () => {
    enteredFinish.resolve();
    return releaseFinish.promise;
  };
  const finishingCycle = tick(2);
  await Promise.race([enteredFinish.promise, finishingCycle.then(() => assert.fail('Falta finish'))]);
  assert.equal((await publishNow(ttPost.id)).fbStatus, 'processing');
  assert.equal(finishCount, 2);
  releaseFinish.resolve();
  await finishingCycle;
  pauseFinish = null;

  // Un resultado atrasado de Meta sigue mostrando not_started tras aceptar finish
  // (incluso si video_status reporta ready mientras publishing_phase o processing_phase siguen pendientes).
  assert.equal((await tick(3)).processed[0].fbStatus, 'processing');
  assert.equal(finishCount, 2);
  fbReelStatus = {
    video_status: 'ready', uploading_phase: { status: 'complete' },
    processing_phase: { status: 'in_progress' }, publishing_phase: { status: 'not_started' }
  };
  assert.equal((await tick(3)).processed[0].fbStatus, 'processing');
  assert.equal(finishCount, 2);
  fbReelStatus = {
    ...uploadedReel, processing_phase: { status: 'in_progress' }, publishing_phase: { status: 'in_progress' }
  };
  assert.equal((await tick(4)).processed[0].fbStatus, 'processing');
  fbReelStatus = { ...fbReelStatus, publishing_phase: { status: 'complete' } };
  assert.equal((await tick(5)).processed[0].fbStatus, 'processing');
  assert.equal(finishCount, 2);

  const ttDoneRes = await indexMod.handleRequest(new Request(`https://worker.example.dev/api/posts/${ttPost.id}/tiktok-done`, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ postUrl: 'https://www.tiktok.com/@als20mx/video/123456' })
  }), env, mockFetch);
  assert.equal(ttDoneRes.status, 200);
  const { post: ttFinished } = await ttDoneRes.json();
  assert.equal(ttFinished.ttStatus, 'published');
  assert.equal(ttFinished.status, 'processing');
  assert(MEDIA_BUCKET.store.has(mpStart.key), 'R2 sigue disponible aunque TikTok esté publicado');
  fbReelStatus = { processing_phase: { status: 'complete' }, uploading_phase: { status: 'complete' } };
  assert.equal((await tick(6)).processed[0].status, 'published');
  assert.equal(MEDIA_BUCKET.store.has(mpStart.key), false, 'Se limpia R2 cuando FB y TikTok terminan');

  const scheduleVideo = async (platforms = ['fb']) => {
    const asset = await (await indexMod.handleRequest(new Request('https://worker.example.dev/api/media', {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'video/mp4', 'X-Filename': 'video.mp4' },
      body: media
    }), env, mockFetch)).json();
    const response = await indexMod.handleRequest(new Request('https://worker.example.dev/api/posts', {
      method: 'POST', headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pageId: 'page-als', platforms, mediaType: 'video', caption: 'Video',
        mediaUrls: [asset.url], r2Keys: [asset.key], scheduledAt: '2026-12-10 10:00'
      })
    }), env, mockFetch);
    assert.equal(response.status, 201);
    return { asset, post: (await response.json()).post };
  };
  const regular = await scheduleVideo();
  const videoStarted = await publishNow(regular.post.id);
  assert.equal(videoStarted.fbStatus, 'processing');
  assert.equal(videoStarted.fbPostId, 'fb_video_1');
  assert.equal((await publishNow(regular.post.id)).fbStatus, 'processing');
  assert(MEDIA_BUCKET.store.has(regular.asset.key));
  assert.equal(videoStartCount, 1);
  fbVideoStatus = { video_status: 'ready' };
  assert.equal((await publishNow(regular.post.id)).status, 'published');
  assert.equal(MEDIA_BUCKET.store.has(regular.asset.key), false);

  const retry = await scheduleVideo();
  assert.equal((await publishNow(retry.post.id)).fbPostId, 'fb_video_2');
  fbVideoStatus = { video_status: 'error', errors: [{ code: 136, message: 'Invalid media' }] };
  const failed = await publishNow(retry.post.id);
  assert.equal(failed.fbStatus, 'failed');
  assert.match(failed.fbError, /Invalid media.*136/);
  assert(MEDIA_BUCKET.store.has(retry.asset.key));
  assert.equal((await publishNow(retry.post.id)).fbPostId, 'fb_video_3');
  fbVideoStatus = { processing_phase: { status: 'complete' } };
  assert.equal((await publishNow(retry.post.id)).status, 'published');

  const slow = await scheduleVideo(['fb', 'tt']);
  assert.equal((await publishNow(slow.post.id)).fbStatus, 'processing');
  fbVideoStatus = { video_status: 'processing' };
  for (let poll = 1; poll < 20; poll++) {
    assert.equal((await publishNow(slow.post.id)).fbStatus, 'processing');
    assert(MEDIA_BUCKET.store.has(slow.asset.key));
  }
  const timedOut = await publishNow(slow.post.id);
  assert.equal(timedOut.fbStatus, 'failed');
  assert.match(timedOut.fbError, /20 consultas/);
  assert.equal(timedOut.status, 'awaiting_manual');
  assert.equal((await publishNow(slow.post.id)).attempts, 1);
  assert.equal((await publishNow(slow.post.id)).fbStatus, 'processing');
  fbVideoStatus = { video_status: 'ready' };
  assert.equal((await publishNow(slow.post.id)).status, 'awaiting_manual');
  assert(MEDIA_BUCKET.store.has(slow.asset.key));

  const cancelledVideo = await scheduleVideo();
  assert.equal((await publishNow(cancelledVideo.post.id)).fbStatus, 'processing');
  const cancelled = await indexMod.handleRequest(new Request(`https://worker.example.dev/api/posts/${cancelledVideo.post.id}`, {
    method: 'DELETE', headers: authHeaders
  }), env, mockFetch);
  assert.equal(cancelled.status, 200);
  assert(MEDIA_BUCKET.store.has(cancelledVideo.asset.key), 'Cancelar una descarga iniciada conserva la media en R2');

  // Los errores de cualquier fase tienen prioridad sobre un estado general listo.
  const target = { page_id: 'test-page' };
  const reel = { mediaType: 'reel', fbPostId: 'test-reel', mediaUrls: [uploaded.url] };
  for (const phase of ['uploading_phase', 'processing_phase', 'publishing_phase']) {
    await assert.rejects(metaMod.checkFacebookVideo(target, reel, 'test-token', env, async () => Response.json({
      status: { video_status: 'ready', [phase]: { status: 'error', errors: [{ error_message: 'Cannot decode', error_code: 42 }] } }
    })), new RegExp(`${phase}.*Cannot decode.*42`));
  }
  await assert.rejects(metaMod.checkFacebookVideo(target, reel, 'test-token', env, async () => Response.json({
    status: { video_status: 'error' }
  })), /error en video/);
  await assert.rejects(metaMod.checkFacebookVideo(target, reel, 'test-token', env, async () => Response.json({
    status: { processing_phase: { status: 'not_started', error: { message: 'Resolution too low' } } }
  })), /Resolution too low/);
  const alreadyPublished = await metaMod.checkFacebookVideo(target, reel, 'test-token', env, async (_url, options) => {
    assert.equal(options.method, 'GET');
    return Response.json({ status: {
      uploading_phase: { status: 'completed' }, processing_phase: { status: 'completed' },
      publishing_phase: { status: 'completed', publish_status: 'published' }
    } });
  });
  assert.equal(alreadyPublished.ready, true);
  await assert.rejects(metaMod.publishToFacebook(target, reel, 'test-token', env, async url => (
    String(url).includes('/video_reels') ? Response.json({ video_id: 'test-reel' }) : Response.json({ success: false })
  )), /no confirmó la carga/);
  await assert.rejects(metaMod.checkFacebookVideo(target, reel, 'test-token', env, async (_url, options) => (
    options.method === 'GET' ? Response.json({ status: uploadedReel }) : Response.json({ success: false })
  )), /no confirmó la finalización/);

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

  const scheduleStory = (mediaType, asset, overrides = {}) => indexMod.handleRequest(new Request(
    'https://worker.example.dev/api/posts', {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pageId: 'page-als', platforms: ['fb', 'ig'], mediaType,
        mediaUrls: [asset.url], r2Keys: [asset.key], scheduledAt: '2026-12-10 10:00', ...overrides
      })
    }
  ), env, mockFetch);
  const storyPhoto = await (await indexMod.handleRequest(new Request('https://worker.example.dev/api/media', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'image/jpeg', 'X-Filename': 'historia.jpg' },
    body: new Uint8Array([255, 216, 255])
  }), env, mockFetch)).json();
  const storyPhotoResponse = await scheduleStory('story_image', storyPhoto);
  assert.equal(storyPhotoResponse.status, 201);
  const { post: storyPhotoPost } = await storyPhotoResponse.json();
  assert.equal(storyPhotoPost.status, 'scheduled');
  igStatusCode = 'FINISHED';
  const photoResult = await publishNow(storyPhotoPost.id);
  assert.equal(photoResult.status, 'published');
  assert.equal(photoResult.fbPostId, 'fb_photo_story_post');
  assert(!MEDIA_BUCKET.store.has(storyPhoto.key));
  const imageContainer = metaCalls.findLast(call => call.url.endsWith('/ig-als/media'));
  assert.equal(imageContainer.body.get('media_type'), 'STORIES');
  assert.equal(imageContainer.body.get('image_url'), storyPhoto.url);
  assert.equal((await scheduleStory('story_video', upload3, { platforms: ['fb', 'tt'] })).status, 400);
  assert.equal((await scheduleStory('story_video', upload3, { mediaUrls: [] })).status, 400);

  const videoStoryAsset = await (await indexMod.handleRequest(new Request('https://worker.example.dev/api/media', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'video/mp4', 'X-Filename': 'historia.mp4' },
    body: new Uint8Array([8, 9, 10])
  }), env, mockFetch)).json();
  const { post: storyVideoPost } = await (await scheduleStory('story_video', videoStoryAsset)).json();
  assert.equal((await publishNow(storyVideoPost.id)).status, 'processing');
  const videoContainer = metaCalls.findLast(call => call.url.endsWith('/ig-als/media'));
  assert.equal(videoContainer.body.get('media_type'), 'STORIES');
  assert.equal(videoContainer.body.get('video_url'), videoStoryAsset.url);
  const videoAfterFinish = await publishNow(storyVideoPost.id);
  assert.equal(videoAfterFinish.fbStatus, 'processing');
  assert.equal(videoAfterFinish.igStatus, 'published');
  assert(MEDIA_BUCKET.store.has(videoStoryAsset.key));
  fbStoryStatus = { video_status: 'ready' };
  const videoResult = await publishNow(storyVideoPost.id);
  assert.equal(videoResult.status, 'published');
  assert.equal(videoResult.fbPostId, 'fb_video_story_post');
  assert(!MEDIA_BUCKET.store.has(videoStoryAsset.key));

  // TikTok automático mediante Buffer. Cada caso usa un canal enlazado y respuestas simuladas.
  const bufferEnv = { ...env, BUFFER_API_KEY: 'buffer-secreta' };
  let buffer;
  const resetBuffer = (overrides = {}) => {
    buffer = {
      upload: () => Response.json({ id: 'asset-1', status: 'ready' }),
      asset: () => 'ready',
      create: () => Response.json({ data: { createPost: { post: { id: 'buffer-post-1' } } } }),
      post: () => ({ status: 'sent', externalLink: 'https://www.tiktok.com/@als20mx/video/1' }),
      uploads: [], created: [], ...overrides
    };
  };
  const bufferFetch = async (url, options = {}) => {
    const { host } = new URL(String(url));
    if (!host.endsWith('buffer.com')) return mockFetch(url, options);
    assert.equal(options.headers.Authorization, 'Bearer buffer-secreta');
    const body = JSON.parse(options.body);
    if (host === 'uploads.buffer.com') {
      buffer.uploads.push(body);
      return buffer.upload();
    }
    const data = payload => Response.json({ data: payload });
    if (body.query.includes('account {')) return data({ account: { organizations: [{ id: 'org-1' }] } });
    if (body.query.includes('channels(')) {
      const channel = (id, name, overrides) => ({ id, name, service: 'tiktok', externalLink: null, isDisconnected: false, isLocked: false, ...overrides });
      return data({ channels: [channel('tt-als', 'als20mx'), channel('tt-caido', 'caido', { isDisconnected: true }), channel('ig', 'otra', { service: 'instagram' })] });
    }
    if (body.query.includes('assets(')) {
      return data({ assets: { edges: [{ node: { id: body.variables.ids[0], status: buffer.asset() } }] } });
    }
    if (body.query.includes('createPost(')) {
      buffer.created.push(body.variables.input);
      return buffer.create();
    }
    assert.match(body.query, /post\(input/);
    return data({ post: buffer.post() });
  };
  const api = async (route, method = 'GET', body, status = 200) => {
    const response = await indexMod.handleRequest(new Request(`https://worker.example.dev${route}`, {
      method, headers: { ...authHeaders, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body)
    }), bufferEnv, bufferFetch);
    const payload = await response.json();
    assert.equal(response.status, status, JSON.stringify(payload));
    return payload;
  };
  await DB.prepare("UPDATE scheduled_posts SET status = 'cancelled'").run();
  resetBuffer();

  // Enlazar la cuenta
  const { channels } = await api('/api/tiktok/channels');
  assert.deepEqual(channels.map(item => [item.id, item.available]), [['tt-als', true], ['tt-caido', false]]);
  await DB.prepare(
    `INSERT INTO accounts (page_id, page_name, encrypted_token, token_iv, updated_at) VALUES ('page-b', 'Otra', 'x', 'x', 'x')`
  ).run();
  await api('/api/accounts/no-existe/tiktok', 'PUT', { channelId: 'tt-als' }, 404);
  await api('/api/accounts/page-als/tiktok', 'PUT', { channelId: 'ig' }, 404);
  await api('/api/accounts/page-als/tiktok', 'PUT', {}, 400);
  await api('/api/accounts/page-als/tiktok', 'PUT', { channelId: 'tt-als' });
  await api('/api/accounts/page-b/tiktok', 'PUT', { channelId: 'tt-als' }, 409);
  const linkedAccount = async () => (await api('/api/accounts')).accounts.find(item => item.pageId === 'page-als');
  assert.equal((await linkedAccount()).ttAutomatic, true);
  assert.equal((await linkedAccount()).ttUsername, 'als20mx');
  await api('/api/accounts/connect', 'POST', { userAccessToken: 'SHORT_TOKEN' });
  assert.equal((await linkedAccount()).ttChannelId, 'tt-als', 'Sincronizar Meta conserva el enlace con TikTok');

  let bufferClock = Date.UTC(2026, 11, 20, 18);
  const advance = async (id, minutes = 1) => {
    bufferClock += minutes * 60_000;
    const cycle = await schedulerMod.runScheduledCycle(bufferEnv, { now: new Date(bufferClock), fetchImpl: bufferFetch });
    return cycle.processed.find(item => item.id === id);
  };
  const scheduleTikTok = async (overrides = {}, status = 201) => {
    const key = `uploads/${crypto.randomUUID()}.mp4`;
    await MEDIA_BUCKET.put(key, media);
    const payload = await api('/api/posts', 'POST', {
      pageId: 'page-als', platforms: ['tt'], mediaType: 'reel', caption: 'Video automático',
      mediaUrls: [`https://worker.example.dev/media/${encodeURIComponent(key)}?exp=1&sig=firma`],
      r2Keys: [key], scheduledAt: '2026-12-20 10:00', ...overrides
    }, status);
    return { key, ...payload.post };
  };

  // Camino completo: importar → esperar → crear una sola vez → confirmar y limpiar R2.
  resetBuffer({ upload: () => Response.json({ id: 'asset-1', status: 'processing' }, { status: 202 }), asset: () => 'processing' });
  const automatic = await scheduleTikTok();
  assert.equal((await advance(automatic.id)).ttStatus, 'processing');
  assert.equal(buffer.uploads[0].metadata.filename, automatic.key.split('/').pop());
  assert.equal(buffer.uploads[0].metadata.organizationId, 'org-1');
  await advance(automatic.id);
  assert.equal(buffer.created.length, 0);
  await api(`/api/posts/${automatic.id}/tiktok-done`, 'POST', {}, 409);
  await api(`/api/posts/${automatic.id}`, 'PATCH', { caption: 'Tarde' }, 409);
  buffer.asset = () => 'ready';
  buffer.post = () => ({ status: 'sending' });
  await advance(automatic.id);
  assert.deepEqual(buffer.created, [{
    channelId: 'tt-als', text: 'Video automático', schedulingType: 'automatic', mode: 'shareNow', assets: [{ video: { id: 'asset-1' } }]
  }]);
  assert.equal((await advance(automatic.id)).status, 'processing');
  assert(MEDIA_BUCKET.store.has(automatic.key));
  buffer.post = () => ({ status: 'sent', externalLink: 'https://www.tiktok.com/@als20mx/video/1' });
  const sent = await advance(automatic.id);
  assert.equal(sent.status, 'published');
  assert.equal(sent.ttPostUrl, 'https://www.tiktok.com/@als20mx/video/1');
  assert(sent.ttPublishedAt);
  assert.equal(buffer.uploads.length, 1);
  assert.equal(buffer.created.length, 1);
  assert.equal(MEDIA_BUCKET.store.has(automatic.key), false);

  // Lo que Buffer no cubre sigue asistido y no contacta a Buffer.
  resetBuffer();
  const photo = await scheduleTikTok({ mediaType: 'image' });
  assert.equal((await advance(photo.id)).ttStatus, 'ready');
  assert.equal(buffer.uploads.length, 0);
  await scheduleTikTok({ caption: 'x'.repeat(2201) }, 400);

  // Una falla temporal al importar se reintenta; un rechazo entrega el video en modo asistido.
  resetBuffer({ upload: () => Response.json({ error: 'espera' }, { status: 429 }) });
  const throttled = await scheduleTikTok();
  const waiting = await advance(throttled.id);
  assert.equal(waiting.ttStatus, 'processing');
  assert.match(waiting.ttError, /429/);
  const expired = await advance(throttled.id, 21);
  assert.equal(expired.ttStatus, 'ready');
  assert.equal(expired.status, 'awaiting_manual');
  assert(MEDIA_BUCKET.store.has(throttled.key), 'La entrega asistida conserva el archivo');

  resetBuffer({ upload: () => Response.json({ error: 'buffer-secreta no puede leer' }, { status: 422 }) });
  const unreadable = await scheduleTikTok();
  const refused = await advance(unreadable.id);
  assert.equal(refused.ttStatus, 'ready');
  assert.match(refused.ttError, /422/);
  assert.doesNotMatch(refused.ttError, /buffer-secreta/);

  resetBuffer({ create: () => Response.json({ data: { createPost: { message: 'Límite diario' } } }) });
  const rejected = await scheduleTikTok();
  assert.match((await advance(rejected.id)).ttError, /Límite diario/);

  resetBuffer({ post: () => ({ status: 'error', error: { message: 'Video muy corto' } }) });
  const refusedByTikTok = await scheduleTikTok();
  await advance(refusedByTikTok.id);
  const tiktokError = await advance(refusedByTikTok.id);
  assert.equal(tiktokError.ttStatus, 'ready');
  assert.match(tiktokError.ttError, /Video muy corto/);

  // Reintentar es explícito: publicar ahora o reprogramar no duplica un video entregado.
  resetBuffer();
  await api(`/api/posts/${refusedByTikTok.id}/publish-now`, 'POST');
  await api(`/api/posts/${refusedByTikTok.id}`, 'PATCH', { approved: true, status: 'scheduled' });
  assert.equal((await advance(refusedByTikTok.id)).ttStatus, 'ready');
  assert.equal(buffer.uploads.length, 0);
  await api(`/api/posts/${refusedByTikTok.id}`, 'PATCH', { approved: true, status: 'scheduled', retryTikTok: true });
  await advance(refusedByTikTok.id);
  assert.equal((await advance(refusedByTikTok.id)).status, 'published');
  assert.equal(buffer.created.length, 1);

  // retryTikTok no reenvía una red de Meta que falló.
  resetBuffer({ upload: () => Response.json({}, { status: 422 }) });
  const mixed = await scheduleTikTok({ platforms: ['fb', 'tt'] });
  await advance(mixed.id);
  await DB.prepare("UPDATE scheduled_posts SET status = 'awaiting_manual', fb_status = 'failed', fb_error = 'Meta' WHERE id = ?").bind(mixed.id).run();
  const retriedMixed = (await api(`/api/posts/${mixed.id}`, 'PATCH', { approved: true, status: 'scheduled', retryTikTok: true })).post;
  assert.deepEqual([retriedMixed.fbStatus, retriedMixed.fbError, retriedMixed.ttStatus], ['failed', 'Meta', 'pending']);
  await api(`/api/posts/${mixed.id}`, 'DELETE');

  // Un resultado ambiguo al crear el post nunca se repite.
  for (const create of [
    () => { throw new Error('conexión cerrada'); },
    () => Response.json({}, { status: 502 }),
    () => Response.json({ errors: [{ message: 'interno' }] })
  ]) {
    resetBuffer({ create });
    const ambiguous = await scheduleTikTok();
    const result = await advance(ambiguous.id);
    assert.equal(result.ttStatus, 'ready');
    assert.match(result.ttError, /Revisa el perfil de TikTok/);
    await advance(ambiguous.id);
    assert.equal(buffer.created.length, 1);
  }

  // Un límite de solicitudes al crear sí se reintenta, sin importar otra vez el video.
  resetBuffer({ create: () => Response.json({}, { status: 429 }) });
  const limited = await scheduleTikTok();
  assert.equal((await advance(limited.id)).ttStatus, 'processing');
  buffer.create = () => Response.json({ data: { createPost: { post: { id: 'buffer-post-2' } } } });
  await advance(limited.id);
  assert.equal((await advance(limited.id)).status, 'published');
  assert.deepEqual([buffer.uploads.length, buffer.created.length], [1, 2]);

  // El Worker se interrumpió después de enviar: el siguiente ciclo no crea otro post.
  resetBuffer();
  const interrupted = await scheduleTikTok();
  await DB.prepare(
    "UPDATE scheduled_posts SET tt_status = 'processing', tt_asset_id = 'asset-1', tt_started_at = ?, tt_submitted_at = ? WHERE id = ?"
  ).bind(new Date(bufferClock).toISOString(), new Date(bufferClock).toISOString(), interrupted.id).run();
  assert.match((await advance(interrupted.id)).ttError, /Revisa el perfil de TikTok/);
  assert.equal(buffer.created.length, 0);

  // Consultar un post ya enviado tolera fallas y termina por tiempo.
  resetBuffer({ post: () => { throw new Error('sin red'); } });
  const stuck = await scheduleTikTok();
  await advance(stuck.id);
  assert.equal((await advance(stuck.id)).ttStatus, 'processing');
  const gaveUp = await advance(stuck.id, 61);
  assert.equal(gaveUp.ttStatus, 'ready');
  assert.match(gaveUp.ttError, /Revisa el perfil de TikTok/);
  assert.equal((await api(`/api/posts/${stuck.id}/tiktok-done`, 'POST', {})).post.ttError, null);

  // Desconectar vuelve al modo asistido.
  await api('/api/accounts/page-als/tiktok', 'PUT', { channelId: null });
  assert.equal((await linkedAccount()).ttAutomatic, false);
  resetBuffer();
  const assisted = await scheduleTikTok();
  assert.equal((await advance(assisted.id)).ttStatus, 'ready');
  assert.equal(buffer.uploads.length, 0);

  console.log('Scheduler worker test OK: AES-GCM, R2 firmado y rangos HTTP, Facebook asíncrono, Instagram, TikTok asistido y automático, y limpieza.');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
