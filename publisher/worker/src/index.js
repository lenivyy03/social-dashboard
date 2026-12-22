// Cloudflare Worker — Social Dashboard Publisher (Facebook + Instagram + TikTok)

import { encryptSecret, signMediaKey, verifyMediaSignature, timingSafeEqual } from './crypto.js';
import { exchangeForLongLivedPageTokens } from './meta.js';
import { listTikTokChannels, isTikTokAutomatic } from './buffer.js';
import { legalPages } from './legal-pages.js';
import {
  validatePostPayload,
  hydratePostRow,
  processPost,
  runScheduledCycle,
  cleanupMediaKeys,
  computeOverallStatus,
  hasActivePollLease,
  isMetaActive,
  normalizePlatforms,
  normalizeMediaType,
  normalizeScheduledAt
} from './scheduler.js';

const MAX_MEDIA_BYTES = 100 * 1024 * 1024; // 100 MB para subida directa en una petición (límite Cloudflare Free)
const MAX_MULTIPART_MEDIA_BYTES = 300 * 1024 * 1024; // 300 MB por partes (límite oficial de Instagram Reels)
const DEFAULT_MEDIA_TTL_SEC = 35 * 24 * 60 * 60; // 35 días (se borra antes al publicarse)

function corsHeaders(env, request) {
  const configured = env?.ALLOWED_ORIGIN || '*';
  const reqOrigin = request?.headers?.get('Origin');
  let allowOrigin = configured;
  if (configured !== '*' && reqOrigin) {
    const allowedList = configured.split(',').map(s => s.trim()).filter(Boolean);
    allowOrigin = allowedList.includes(reqOrigin) ? reqOrigin : allowedList[0];
  }
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range, X-Filename',
    'Access-Control-Max-Age': '86400'
  };
}

function json(data, status = 200, env, request) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(env, request)
    }
  });
}

function isAuthorized(request, env) {
  const apiKey = env?.API_KEY;
  if (!apiKey) return false;
  const auth = request.headers.get('Authorization') || '';
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  return timingSafeEqual(match[1].trim(), apiKey);
}

function sanitizeFilename(name = 'media') {
  return String(name).replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+/, '').slice(0, 80) || 'media';
}

function extensionForMime(mime = '') {
  const map = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'video/mp4': '.mp4',
    'video/quicktime': '.mov'
  };
  return map[mime.toLowerCase()] || '';
}

function parseMediaRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(String(value || '').trim());
  if (!match || (!match[1] && !match[2]) || size === 0) return null;
  const [, first, last] = match;
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  return start <= end ? { offset: start, length: end - start + 1 } : null;
}

async function handleMediaServe(request, env, key) {
  const url = new URL(request.url);
  const exp = url.searchParams.get('exp');
  const sig = url.searchParams.get('sig');
  const secret = env.TOKEN_ENCRYPTION_KEY || env.API_KEY;
  const valid = await verifyMediaSignature(key, exp, sig, secret);
  const headOnly = request.method === 'HEAD';
  if (!valid) return new Response(headOnly ? null : 'Enlace expirado o inválido.', { status: 403 });

  const rangeHeader = request.headers.get('Range');
  const bucket = env.MEDIA_BUCKET;
  const object = headOnly || rangeHeader !== null ? await bucket.head(key) : await bucket.get(key);
  if (!object) return new Response(headOnly ? null : 'Archivo no encontrado.', { status: 404 });

  const headers = new Headers();
  headers.set('Content-Type', object.httpMetadata?.contentType || 'application/octet-stream');
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Cache-Control', 'private, max-age=3600');
  if (url.searchParams.get('download') === '1') {
    const baseName = sanitizeFilename(key.split('/').pop() || 'archivo');
    headers.set('Content-Disposition', `attachment; filename="${baseName}"`);
  }
  if (rangeHeader === null) {
    headers.set('Content-Length', String(object.size));
    return new Response(headOnly ? null : object.body, { status: 200, headers });
  }

  const range = parseMediaRange(rangeHeader, object.size);
  if (!range) {
    headers.set('Content-Range', `bytes */${object.size}`);
    headers.set('Content-Length', '0');
    return new Response(null, { status: 416, headers });
  }
  const partial = headOnly ? null : await bucket.get(key, { range });
  if (!headOnly && !partial) return new Response('Archivo no encontrado.', { status: 404 });
  headers.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`);
  headers.set('Content-Length', String(range.length));
  return new Response(partial?.body ?? null, { status: 206, headers });
}

async function handleMultipartStart(request, env) {
  if (!env.MEDIA_BUCKET) {
    return json({ error: 'R2 MEDIA_BUCKET no está configurado en wrangler.toml.' }, 500, env, request);
  }
  const body = await request.json();
  const contentType = String(body.contentType || 'application/octet-stream').split(';')[0].trim();
  const sizeBytes = Number(body.sizeBytes || 0);
  const filename = sanitizeFilename(body.filename || 'video');
  if (!/^(image|video)\//i.test(contentType)) {
    return json({ error: `Tipo de archivo no soportado: ${contentType}. Usa imagen o video.` }, 400, env, request);
  }
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_MULTIPART_MEDIA_BYTES) {
    return json({ error: 'El tamaño del archivo debe ser mayor a 0 y máximo 300 MB.' }, 413, env, request);
  }
  const ext = filename.includes('.') ? '' : extensionForMime(contentType);
  const key = `uploads/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${filename}${ext}`;
  const upload = await env.MEDIA_BUCKET.createMultipartUpload(key, {
    httpMetadata: { contentType }
  });
  return json({ key, uploadId: upload.uploadId, contentType }, 201, env, request);
}

async function handleMultipartPart(request, env) {
  if (!env.MEDIA_BUCKET) {
    return json({ error: 'R2 MEDIA_BUCKET no está configurado en wrangler.toml.' }, 500, env, request);
  }
  const url = new URL(request.url);
  const key = url.searchParams.get('key');
  const uploadId = url.searchParams.get('uploadId');
  const partNumber = Number(url.searchParams.get('partNumber'));
  if (!key || !uploadId || !Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
    return json({ error: 'Faltan parámetros válidos: key, uploadId y partNumber.' }, 400, env, request);
  }
  const bytes = await request.arrayBuffer();
  if (!bytes || bytes.byteLength === 0) {
    return json({ error: 'La parte del archivo está vacía.' }, 400, env, request);
  }
  if (bytes.byteLength > MAX_MEDIA_BYTES) {
    return json({ error: 'Cada parte debe pesar máximo 100 MB.' }, 413, env, request);
  }
  const upload = env.MEDIA_BUCKET.resumeMultipartUpload(key, uploadId);
  const uploadedPart = await upload.uploadPart(partNumber, bytes);
  return json({ partNumber: uploadedPart.partNumber ?? partNumber, etag: uploadedPart.etag }, 200, env, request);
}

async function handleMultipartComplete(request, env) {
  if (!env.MEDIA_BUCKET) {
    return json({ error: 'R2 MEDIA_BUCKET no está configurado en wrangler.toml.' }, 500, env, request);
  }
  const body = await request.json();
  const { key, uploadId, parts, contentType = 'video/mp4', sizeBytes = 0 } = body || {};
  if (!key || !uploadId || !Array.isArray(parts) || !parts.length) {
    return json({ error: 'Faltan key, uploadId o parts para completar la subida.' }, 400, env, request);
  }
  const upload = env.MEDIA_BUCKET.resumeMultipartUpload(key, uploadId);
  await upload.complete(parts.map(p => ({ partNumber: Number(p.partNumber), etag: String(p.etag) })));

  const expiresAtUnix = Math.floor(Date.now() / 1000) + DEFAULT_MEDIA_TTL_SEC;
  const sig = await signMediaKey(key, expiresAtUnix, env.TOKEN_ENCRYPTION_KEY || env.API_KEY);
  const origin = new URL(request.url).origin;
  const publicUrl = `${origin}/media/${encodeURIComponent(key)}?exp=${expiresAtUnix}&sig=${sig}`;

  return json({
    key,
    url: publicUrl,
    contentType,
    sizeBytes: Number(sizeBytes) || 0,
    expiresAt: new Date(expiresAtUnix * 1000).toISOString()
  }, 201, env, request);
}

async function handleMultipartAbort(request, env) {
  if (!env.MEDIA_BUCKET) return json({ ok: true }, 200, env, request);
  const url = new URL(request.url);
  const key = url.searchParams.get('key');
  const uploadId = url.searchParams.get('uploadId');
  if (key && uploadId) {
    try {
      const upload = env.MEDIA_BUCKET.resumeMultipartUpload(key, uploadId);
      await upload.abort();
    } catch { /* ya abortado o completado */ }
  }
  return json({ ok: true }, 200, env, request);
}

async function handleMediaUpload(request, env) {
  if (!env.MEDIA_BUCKET) {
    return json({ error: 'R2 MEDIA_BUCKET no está configurado en wrangler.toml.' }, 500, env, request);
  }
  const contentTypeHeader = request.headers.get('Content-Type') || '';
  let fileBytes;
  let contentType = 'application/octet-stream';
  let filename = sanitizeFilename(request.headers.get('X-Filename') || 'archivo');

  if (contentTypeHeader.includes('multipart/form-data')) {
    const form = await request.formData();
    const file = form.get('file');
    if (!file || typeof file.arrayBuffer !== 'function') {
      return json({ error: 'Envía el archivo en el campo "file".' }, 400, env, request);
    }
    contentType = file.type || contentType;
    filename = sanitizeFilename(file.name || filename);
    fileBytes = await file.arrayBuffer();
  } else {
    contentType = contentTypeHeader.split(';')[0].trim() || contentType;
    fileBytes = await request.arrayBuffer();
  }

  if (!fileBytes || fileBytes.byteLength === 0) {
    return json({ error: 'El archivo está vacío.' }, 400, env, request);
  }
  if (fileBytes.byteLength > MAX_MEDIA_BYTES) {
    return json({ error: 'El archivo excede el límite de 100 MB.' }, 413, env, request);
  }
  if (!/^(image|video)\//i.test(contentType)) {
    return json({ error: `Tipo de archivo no soportado: ${contentType}. Usa imagen o video.` }, 400, env, request);
  }

  const ext = filename.includes('.') ? '' : extensionForMime(contentType);
  const key = `uploads/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${filename}${ext}`;
  await env.MEDIA_BUCKET.put(key, fileBytes, {
    httpMetadata: { contentType }
  });

  const expiresAtUnix = Math.floor(Date.now() / 1000) + DEFAULT_MEDIA_TTL_SEC;
  const sig = await signMediaKey(key, expiresAtUnix, env.TOKEN_ENCRYPTION_KEY || env.API_KEY);
  const origin = new URL(request.url).origin;
  const publicUrl = `${origin}/media/${encodeURIComponent(key)}?exp=${expiresAtUnix}&sig=${sig}`;

  return json({
    key,
    url: publicUrl,
    contentType,
    sizeBytes: fileBytes.byteLength,
    expiresAt: new Date(expiresAtUnix * 1000).toISOString()
  }, 201, env, request);
}

async function handleConnectAccounts(request, env, fetchImpl) {
  const body = await request.json();
  const defaultAutoPublish = body.defaultAutoPublish === undefined ? 1 : (body.defaultAutoPublish ? 1 : 0);
  const nowIso = new Date().toISOString();
  let accountsToSave = [];

  if (body.userAccessToken) {
    accountsToSave = await exchangeForLongLivedPageTokens(body.userAccessToken, env, fetchImpl);
  } else if (body.pageId && body.pageAccessToken) {
    accountsToSave = [{
      pageId: String(body.pageId),
      pageName: String(body.pageName || body.pageId),
      pageAccessToken: String(body.pageAccessToken),
      igUserId: body.igUserId ? String(body.igUserId) : null,
      igUsername: body.igUsername ? String(body.igUsername) : null,
      tokenType: String(body.tokenType || 'page_direct')
    }];
  } else {
    return json({ error: 'Envía userAccessToken (intercambio automático) o pageId + pageAccessToken.' }, 400, env, request);
  }

  const connected = [];
  for (const acc of accountsToSave) {
    const encrypted = await encryptSecret(acc.pageAccessToken, env.TOKEN_ENCRYPTION_KEY);
    await env.DB.prepare(
      `INSERT INTO accounts (page_id, page_name, ig_user_id, ig_username, encrypted_token, token_iv, token_type, default_auto_publish, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(page_id) DO UPDATE SET
         page_name = excluded.page_name,
         ig_user_id = excluded.ig_user_id,
         ig_username = excluded.ig_username,
         encrypted_token = excluded.encrypted_token,
         token_iv = excluded.token_iv,
         token_type = excluded.token_type,
         default_auto_publish = excluded.default_auto_publish,
         updated_at = excluded.updated_at`
    ).bind(
      acc.pageId, acc.pageName, acc.igUserId, acc.igUsername,
      encrypted.ciphertext, encrypted.iv, acc.tokenType, defaultAutoPublish, nowIso
    ).run();

    connected.push({
      pageId: acc.pageId,
      pageName: acc.pageName,
      igUserId: acc.igUserId,
      igUsername: acc.igUsername,
      tokenType: acc.tokenType,
      defaultAutoPublish: Boolean(defaultAutoPublish)
    });
  }

  return json({ connected, count: connected.length }, 200, env, request);
}

// Relaciona una página con su cuenta de TikTok en Buffer, o la desconecta con channelId: null.
async function handleConnectTikTok(request, env, pageId, fetchImpl) {
  const { channelId } = await request.json();
  if (channelId === undefined) return json({ error: 'Envía channelId, o null para desconectar.' }, 400, env, request);
  const account = await env.DB.prepare('SELECT * FROM accounts WHERE page_id = ?').bind(pageId).first();
  if (!account) return json({ error: `La cuenta ${pageId} no está conectada en el Worker.` }, 404, env, request);

  let channel = null;
  if (channelId !== null) {
    channel = (await listTikTokChannels(env, fetchImpl)).find(item => item.id === String(channelId));
    if (!channel) return json({ error: 'Esa cuenta de TikTok no está conectada en Buffer.' }, 404, env, request);
    const owner = await env.DB.prepare('SELECT page_name FROM accounts WHERE tt_channel_id = ? AND page_id <> ?')
      .bind(channel.id, pageId).first();
    if (owner) {
      return json({ error: `@${channel.username} ya está conectada con "${owner.page_name}". Desconéctala ahí primero.` }, 409, env, request);
    }
  }
  await env.DB.prepare(
    `UPDATE accounts SET tt_provider = ?, tt_channel_id = ?, tt_organization_id = ?, tt_username = ?, updated_at = ?
     WHERE page_id = ?`
  ).bind(
    channel ? 'buffer' : null, channel?.id ?? null, channel?.organizationId ?? null, channel?.username ?? null,
    new Date().toISOString(), pageId
  ).run();
  return json({ pageId, ttChannelId: channel?.id ?? null, ttUsername: channel?.username ?? null }, 200, env, request);
}

async function handleCreatePost(request, env) {
  const body = await request.json();
  if (!body?.pageId) return json({ error: 'Falta pageId.' }, 400, env, request);
  const account = await env.DB.prepare('SELECT * FROM accounts WHERE page_id = ?').bind(String(body.pageId)).first();
  if (!account) return json({ error: `La cuenta ${body.pageId} no está conectada en el Worker.` }, 404, env, request);

  const validated = validatePostPayload(body, account);
  const id = `post_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
  const nowIso = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO scheduled_posts (
      id, page_id, platforms, media_type, caption, media_urls, r2_keys,
      scheduled_at, timezone, auto_publish, approved, status,
      fb_status, ig_status, tt_status, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    id, validated.pageId, JSON.stringify(validated.platforms), validated.mediaType,
    validated.caption, JSON.stringify(validated.mediaUrls), JSON.stringify(validated.r2Keys),
    validated.scheduledAt, validated.timezone, validated.autoPublish ? 1 : 0, validated.approved ? 1 : 0,
    validated.status, validated.fbStatus, validated.igStatus, validated.ttStatus, validated.createdBy, nowIso, nowIso
  ).run();

  const created = await env.DB.prepare(
    `SELECT p.*, a.page_name, a.ig_username
     FROM scheduled_posts p LEFT JOIN accounts a ON a.page_id = p.page_id
     WHERE p.id = ?`
  ).bind(id).first();

  return json({ post: hydratePostRow(created) }, 201, env, request);
}

async function handleUpdatePost(request, env, postId) {
  const existing = await env.DB.prepare('SELECT * FROM scheduled_posts WHERE id = ?').bind(postId).first();
  if (!existing) return json({ error: 'Publicación no encontrada.' }, 404, env, request);
  if (existing.status === 'published') {
    return json({ error: 'No se puede modificar una publicación ya publicada.' }, 409, env, request);
  }
  if (hasActivePollLease(existing) || existing.fb_status === 'processing' || existing.ig_status === 'processing' || existing.tt_status === 'processing') {
    return json({ error: 'Espera a que termine el envío en curso antes de editar la publicación.' }, 409, env, request);
  }
  const account = await env.DB.prepare('SELECT * FROM accounts WHERE page_id = ?').bind(existing.page_id).first();
  const current = hydratePostRow(existing);
  const body = await request.json();

  const nextPlatforms = body.platforms !== undefined ? normalizePlatforms(body.platforms) : current.platforms;
  const nextMediaUrls = body.mediaUrls !== undefined ? body.mediaUrls : current.mediaUrls;
  const nextR2Keys = body.r2Keys !== undefined ? body.r2Keys : current.r2Keys;
  const nextMediaType = body.mediaType !== undefined ? normalizeMediaType(body.mediaType, nextMediaUrls) : current.mediaType;
  const nextCaption = body.caption !== undefined ? String(body.caption) : current.caption;
  const nextTimezone = body.timezone !== undefined ? String(body.timezone) : current.timezone;
  const nextScheduledAt = body.scheduledAt !== undefined ? normalizeScheduledAt(body.scheduledAt, nextTimezone) : current.scheduledAt;
  const nextAutoPublish = body.autoPublish !== undefined ? Boolean(body.autoPublish) : current.autoPublish;
  const nextApproved = body.approved !== undefined ? Boolean(body.approved) : current.approved;

  // Revalidar consistencia con la cuenta
  validatePostPayload({
    platforms: nextPlatforms,
    mediaType: nextMediaType,
    caption: nextCaption,
    mediaUrls: nextMediaUrls,
    r2Keys: nextR2Keys,
    scheduledAt: nextScheduledAt,
    timezone: nextTimezone,
    autoPublish: nextAutoPublish,
    approved: nextApproved
  }, account);

  let nextStatus = body.status || (nextApproved ? 'scheduled' : 'draft');
  let fbStatus = current.fbStatus;
  let fbPostId = current.fbPostId;
  let igStatus = current.igStatus;
  let ttStatus = current.ttStatus || 'skipped';
  let fbError = current.fbError;
  let igError = current.igError;
  let igContainerId = current.igContainerId;
  let attempts = current.attempts;

  if (nextStatus === 'scheduled' && ['failed', 'partial', 'cancelled', 'draft', 'awaiting_manual'].includes(current.status)) {
    // retryTikTok envía solo TikTok: conserva los errores de Meta para reintentarlos aparte.
    const retryTikTok = body.retryTikTok === true;
    const nextMetaStatus = status => status === 'published' || (retryTikTok && status === 'failed') ? status : 'pending';
    fbStatus = nextPlatforms.includes('fb') ? nextMetaStatus(current.fbStatus) : 'skipped';
    igStatus = nextPlatforms.includes('ig') ? nextMetaStatus(current.igStatus) : 'skipped';
    // Una entrega lista pudo subirse a mano: solo se envía de nuevo si se pide de forma explícita.
    if (!nextPlatforms.includes('tt')) ttStatus = 'skipped';
    else if (ttStatus !== 'published' && (ttStatus !== 'ready' || retryTikTok)) ttStatus = 'pending';
    if (igStatus === 'pending') { igError = null; igContainerId = null; }
    attempts = 0;
  } else {
    if (!nextPlatforms.includes('fb')) fbStatus = 'skipped';
    else if (fbStatus === 'skipped') fbStatus = 'pending';
    if (!nextPlatforms.includes('ig')) igStatus = 'skipped';
    else if (igStatus === 'skipped') igStatus = 'pending';
    if (!nextPlatforms.includes('tt')) ttStatus = 'skipped';
    else if (ttStatus === 'skipped') ttStatus = 'pending';
  }
  if (fbStatus === 'pending') { fbError = null; fbPostId = null; }
  // Un envío nuevo a TikTok empieza sin el video ni el post remoto del intento anterior.
  const tiktok = ttStatus === 'pending' ? {} : existing;

  const nowIso = new Date().toISOString();
  const saved = await env.DB.prepare(
    `UPDATE scheduled_posts
     SET platforms = ?, media_type = ?, caption = ?, media_urls = ?, r2_keys = ?,
         scheduled_at = ?, timezone = ?, auto_publish = ?, approved = ?, status = ?,
         fb_status = ?, fb_post_id = ?, fb_error = ?, ig_status = ?, ig_container_id = ?, ig_error = ?,
         tt_status = ?, tt_error = ?, tt_asset_id = ?, tt_remote_id = ?, tt_started_at = ?, tt_submitted_at = ?,
         attempts = ?, updated_at = ?
     WHERE id = ? AND last_attempt_at IS ? AND updated_at = ?`
  ).bind(
    JSON.stringify(nextPlatforms), nextMediaType, nextCaption, JSON.stringify(nextMediaUrls),
    JSON.stringify(nextR2Keys), nextScheduledAt, nextTimezone, nextAutoPublish ? 1 : 0,
    nextApproved ? 1 : 0, nextStatus, fbStatus, fbPostId, fbError, igStatus, igContainerId, igError,
    ttStatus, tiktok.tt_error ?? null, tiktok.tt_asset_id ?? null, tiktok.tt_remote_id ?? null,
    tiktok.tt_started_at ?? null, tiktok.tt_submitted_at ?? null,
    attempts, nowIso, postId, existing.last_attempt_at, existing.updated_at
  ).run();
  if (!saved.meta.changes) return postChanged(env, request);

  const updated = await env.DB.prepare(
    `SELECT p.*, a.page_name, a.ig_username
     FROM scheduled_posts p LEFT JOIN accounts a ON a.page_id = p.page_id
     WHERE p.id = ?`
  ).bind(postId).first();
  return json({ post: hydratePostRow(updated) }, 200, env, request);
}

function postChanged(env, request) {
  return json({ error: 'La publicación se está actualizando. Vuelve a intentarlo.' }, 409, env, request);
}

async function handleDeletePost(request, env, postId) {
  const existing = await env.DB.prepare('SELECT * FROM scheduled_posts WHERE id = ?').bind(postId).first();
  if (!existing) return json({ error: 'Publicación no encontrada.' }, 404, env, request);
  const current = hydratePostRow(existing);
  const hard = new URL(request.url).searchParams.get('hard') === '1';
  if (hasActivePollLease(existing)) return postChanged(env, request);

  let saved;
  if (hard) {
    saved = await env.DB.prepare('DELETE FROM scheduled_posts WHERE id = ? AND last_attempt_at IS ? AND updated_at = ?')
      .bind(postId, existing.last_attempt_at, existing.updated_at).run();
  } else {
    if (current.status === 'published') {
      return json({ error: 'La publicación ya se publicó; usa ?hard=1 para quitarla del historial.' }, 409, env, request);
    }
    const nowIso = new Date().toISOString();
    saved = await env.DB.prepare(
      `UPDATE scheduled_posts SET status = 'cancelled', updated_at = ?
       WHERE id = ? AND last_attempt_at IS ? AND updated_at = ?`
    ).bind(nowIso, postId, existing.last_attempt_at, existing.updated_at).run();
  }
  if (!saved.meta.changes) return postChanged(env, request);
  // Cancel future work immediately, but leave media already being fetched by a network to R2 lifecycle expiry.
  if (current.fbStatus !== 'processing' && current.igStatus !== 'processing' && current.ttStatus !== 'processing') {
    await cleanupMediaKeys(env, current.r2Keys);
  }
  return json({ ok: true, id: postId, deleted: hard, status: hard ? 'deleted' : 'cancelled' }, 200, env, request);
}

export async function handleRequest(request, env, fetchImpl = fetch) {
  const url = new URL(request.url);
  const { pathname } = url;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(env, request) });
  }

  if ((request.method === 'GET' || request.method === 'HEAD') && legalPages.has(pathname)) {
    return new Response(request.method === 'HEAD' ? null : legalPages.get(pathname), {
      headers: { 'Content-Type': 'text/html; charset=utf-8' }
    });
  }

  if (pathname === '/health' && request.method === 'GET') {
    return json({
      ok: true,
      service: 'social-dashboard-publisher',
      version: 1,
      apiVersion: env?.META_API_VERSION || 'v25.0',
      defaultTimezone: env?.DEFAULT_TIMEZONE || 'America/Hermosillo'
    }, 200, env, request);
  }

  // Proxy público firmado para que Meta descargue imagen/video desde R2 sin hacer público todo el bucket
  if (pathname.startsWith('/media/') && (request.method === 'GET' || request.method === 'HEAD')) {
    const key = decodeURIComponent(pathname.slice('/media/'.length));
    return handleMediaServe(request, env, key);
  }

  // Todas las rutas /api/* requieren Bearer API_KEY
  if (!pathname.startsWith('/api/')) {
    return json({ error: 'Ruta no encontrada.' }, 404, env, request);
  }
  if (!isAuthorized(request, env)) {
    return json({ error: 'No autorizado. Verifica el encabezado Authorization: Bearer <API_KEY>.' }, 401, env, request);
  }

  try {
    if (pathname === '/api/accounts' && request.method === 'GET') {
      const { results } = await env.DB.prepare(
        `SELECT page_id, page_name, ig_user_id, ig_username, token_type, default_auto_publish,
                tt_provider, tt_channel_id, tt_organization_id, tt_username, updated_at
         FROM accounts ORDER BY page_name ASC`
      ).all();
      const accounts = (results || []).map(row => ({
        pageId: row.page_id,
        pageName: row.page_name,
        igUserId: row.ig_user_id || null,
        igUsername: row.ig_username || null,
        tokenType: row.token_type,
        defaultAutoPublish: Boolean(row.default_auto_publish),
        ttChannelId: row.tt_channel_id || null,
        ttUsername: row.tt_username || null,
        ttAutomatic: isTikTokAutomatic(row, env),
        updatedAt: row.updated_at
      }));
      return json({ accounts }, 200, env, request);
    }

    if (pathname === '/api/accounts/connect' && request.method === 'POST') {
      return await handleConnectAccounts(request, env, fetchImpl);
    }

    if (pathname === '/api/tiktok/channels' && request.method === 'GET') {
      return json({ channels: await listTikTokChannels(env, fetchImpl) }, 200, env, request);
    }

    const tiktokAccount = pathname.match(/^\/api\/accounts\/([^/]+)\/tiktok$/);
    if (tiktokAccount && request.method === 'PUT') {
      return await handleConnectTikTok(request, env, decodeURIComponent(tiktokAccount[1]), fetchImpl);
    }

    const delAccount = pathname.match(/^\/api\/accounts\/([^/]+)$/);
    if (delAccount && request.method === 'DELETE') {
      const pageId = decodeURIComponent(delAccount[1]);
      await env.DB.prepare('DELETE FROM accounts WHERE page_id = ?').bind(pageId).run();
      return json({ ok: true, pageId }, 200, env, request);
    }

    if (pathname === '/api/media' && request.method === 'POST') {
      return await handleMediaUpload(request, env);
    }
    if (pathname === '/api/media/multipart/start' && request.method === 'POST') {
      return await handleMultipartStart(request, env);
    }
    if (pathname === '/api/media/multipart/part' && request.method === 'PUT') {
      return await handleMultipartPart(request, env);
    }
    if (pathname === '/api/media/multipart/complete' && request.method === 'POST') {
      return await handleMultipartComplete(request, env);
    }
    if (pathname === '/api/media/multipart/abort' && request.method === 'DELETE') {
      return await handleMultipartAbort(request, env);
    }

    if (pathname === '/api/posts' && request.method === 'GET') {
      const pageId = url.searchParams.get('pageId');
      const status = url.searchParams.get('status');
      const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 100));
      const where = [];
      const params = [];
      if (pageId) { where.push('p.page_id = ?'); params.push(pageId); }
      if (status) { where.push('p.status = ?'); params.push(status); }
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const { results } = await env.DB.prepare(
        `SELECT p.*, a.page_name, a.ig_username
         FROM scheduled_posts p LEFT JOIN accounts a ON a.page_id = p.page_id
         ${clause}
         ORDER BY p.scheduled_at DESC
         LIMIT ?`
      ).bind(...params, limit).all();
      return json({ posts: (results || []).map(hydratePostRow) }, 200, env, request);
    }

    if (pathname === '/api/posts' && request.method === 'POST') {
      return await handleCreatePost(request, env);
    }

    const tiktokDoneMatch = pathname.match(/^\/api\/posts\/([^/]+)\/tiktok-done$/);
    if (tiktokDoneMatch && request.method === 'POST') {
      const postId = decodeURIComponent(tiktokDoneMatch[1]);
      const existing = await env.DB.prepare('SELECT * FROM scheduled_posts WHERE id = ?').bind(postId).first();
      if (!existing) return json({ error: 'Publicación no encontrada.' }, 404, env, request);
      const current = hydratePostRow(existing);
      if (!current.platforms.includes('tt')) {
        return json({ error: 'Esta publicación no tiene TikTok como destino.' }, 400, env, request);
      }
      if (current.status === 'cancelled') {
        return json({ error: 'No se puede completar una publicación cancelada.' }, 409, env, request);
      }
      if (hasActivePollLease(existing)) return postChanged(env, request);
      if (current.ttStatus === 'processing') {
        return json({ error: 'TikTok se está publicando automáticamente. Espera el resultado.' }, 409, env, request);
      }
      const body = await request.json().catch(() => ({}));
      const postUrl = body?.postUrl ? String(body.postUrl).trim() : current.ttPostUrl;
      if (postUrl && !/^https:\/\/.+/i.test(postUrl)) {
        return json({ error: 'postUrl debe ser un enlace HTTPS válido.' }, 400, env, request);
      }
      const nowIso = new Date().toISOString();
      const hasPendingMeta = isMetaActive(current.fbStatus) || isMetaActive(current.igStatus);
      const nextStatus = (['draft', 'scheduled'].includes(current.status) && hasPendingMeta)
        ? current.status
        : computeOverallStatus(current.fbStatus, current.igStatus, 'published');
      const publishedAt = nextStatus === 'published' ? (current.publishedAt || nowIso) : current.publishedAt;
      const saved = await env.DB.prepare(
        `UPDATE scheduled_posts
         SET status = ?, tt_status = 'published', tt_error = NULL, tt_post_url = ?, tt_published_at = ?,
             published_at = ?, updated_at = ?
         WHERE id = ? AND last_attempt_at IS ? AND updated_at = ?`
      ).bind(nextStatus, postUrl || null, nowIso, publishedAt, nowIso, postId, existing.last_attempt_at, existing.updated_at).run();
      if (!saved.meta.changes) return postChanged(env, request);
      if (nextStatus === 'published' && current.r2Keys.length) {
        await cleanupMediaKeys(env, current.r2Keys);
      }
      const updated = await env.DB.prepare(
        `SELECT p.*, a.page_name, a.ig_username
         FROM scheduled_posts p LEFT JOIN accounts a ON a.page_id = p.page_id
         WHERE p.id = ?`
      ).bind(postId).first();
      return json({ post: hydratePostRow(updated) }, 200, env, request);
    }

    const publishNowMatch = pathname.match(/^\/api\/posts\/([^/]+)\/publish-now$/);
    if (publishNowMatch && request.method === 'POST') {
      const postId = decodeURIComponent(publishNowMatch[1]);
      const existing = await env.DB.prepare('SELECT * FROM scheduled_posts WHERE id = ?').bind(postId).first();
      if (!existing) return json({ error: 'Publicación no encontrada.' }, 404, env, request);
      if (existing.status === 'published') return json({ post: hydratePostRow(existing) }, 200, env, request);
      if (existing.status === 'processing' || hasActivePollLease(existing)) {
        const post = await processPost(existing, env, { fetchImpl });
        return json({ post }, 200, env, request);
      }
      const nowIso = new Date().toISOString();
      const saved = await env.DB.prepare(
        `UPDATE scheduled_posts
         SET approved = 1,
             status = CASE WHEN status IN ('draft','failed','partial','cancelled') THEN 'scheduled' ELSE status END,
             fb_post_id = CASE WHEN fb_status = 'failed' THEN NULL ELSE fb_post_id END,
             fb_status = CASE WHEN fb_status = 'failed' THEN 'pending' ELSE fb_status END,
             fb_error = CASE WHEN fb_status = 'failed' THEN NULL ELSE fb_error END,
             ig_status = CASE WHEN ig_status = 'failed' THEN 'pending' ELSE ig_status END,
             ig_container_id = CASE WHEN ig_status = 'failed' THEN NULL ELSE ig_container_id END,
             ig_error = CASE WHEN ig_status = 'failed' THEN NULL ELSE ig_error END,
             attempts = CASE WHEN fb_status = 'failed' OR ig_status = 'failed'
                                  OR status IN ('failed','partial') THEN 0 ELSE attempts END,
             updated_at = ?
         WHERE id = ? AND last_attempt_at IS ? AND updated_at = ?`
      ).bind(nowIso, postId, existing.last_attempt_at, existing.updated_at).run();
      if (!saved.meta.changes) return postChanged(env, request);
      const refreshed = await env.DB.prepare('SELECT * FROM scheduled_posts WHERE id = ?').bind(postId).first();
      const post = await processPost(refreshed, env, { fetchImpl });
      return json({ post }, 200, env, request);
    }

    const postMatch = pathname.match(/^\/api\/posts\/([^/]+)$/);
    if (postMatch && request.method === 'PATCH') {
      return await handleUpdatePost(request, env, decodeURIComponent(postMatch[1]));
    }
    if (postMatch && request.method === 'DELETE') {
      return await handleDeletePost(request, env, decodeURIComponent(postMatch[1]));
    }

    if (pathname === '/api/cron/run' && request.method === 'POST') {
      const summary = await runScheduledCycle(env, { fetchImpl });
      return json(summary, 200, env, request);
    }

    return json({ error: 'Ruta no encontrada.' }, 404, env, request);
  } catch (error) {
    return json({ error: error.message || 'Error interno en el programador.' }, 400, env, request);
  }
}

export default {
  async fetch(request, env) {
    return handleRequest(request, env);
  },
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runScheduledCycle(env));
  }
};
