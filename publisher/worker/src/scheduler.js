// Máquina de estados y lógica de cola para publicación programada en Facebook e Instagram.

import { decryptSecret } from './crypto.js';
import {
  publishToFacebook,
  createInstagramContainer,
  checkAndPublishInstagramContainer
} from './meta.js';

export const VALID_PLATFORMS = ['fb', 'ig', 'tt'];
export const VALID_MEDIA_TYPES = ['text', 'image', 'carousel', 'video', 'reel'];
export const MAX_IG_POLL_ATTEMPTS = 20;

export function normalizeScheduledAt(input, timezone = 'America/Hermosillo') {
  const raw = String(input || '').trim();
  if (!raw) throw new Error('Falta la fecha y hora programada (scheduledAt).');

  let candidate = raw.replace(' ', 'T');
  const hasOffset = /(?:Z|[+-]\d{2}:\d{2})$/i.test(candidate);
  if (!hasOffset) {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(candidate)) candidate += ':00';
    if (timezone === 'America/Hermosillo') {
      // Sonora no aplica horario de verano: UTC-07:00 todo el año.
      candidate += '-07:00';
    } else {
      throw new Error('Incluye zona horaria en scheduledAt (ej. 2026-12-05T18:00:00-07:00) o usa America/Hermosillo.');
    }
  }
  const date = new Date(candidate);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Fecha programada inválida: ${raw}`);
  }
  return date.toISOString();
}

export function normalizePlatforms(platforms) {
  const list = Array.isArray(platforms)
    ? platforms
    : String(platforms || '').split(',').map(s => s.trim()).filter(Boolean);
  const clean = [...new Set(list.map(p => String(p).toLowerCase()).filter(p => VALID_PLATFORMS.includes(p)))];
  if (!clean.length) throw new Error('Selecciona al menos una red válida: fb, ig o tt.');
  return clean;
}

export function normalizeMediaType(mediaType, mediaUrls = []) {
  const raw = String(mediaType || '').trim().toLowerCase();
  if (raw) {
    if (!VALID_MEDIA_TYPES.includes(raw)) {
      throw new Error(`mediaType inválido: ${mediaType}. Usa: ${VALID_MEDIA_TYPES.join(', ')}.`);
    }
    return raw;
  }
  if (!mediaUrls.length) return 'text';
  if (mediaUrls.length > 1) return 'carousel';
  if (/\.(mp4|mov|m4v|webm)(\?|$)/i.test(mediaUrls[0])) return 'reel';
  return 'image';
}

export function validatePostPayload(payload, account) {
  if (!account) throw new Error('Cuenta no encontrada en el programador.');
  const platforms = normalizePlatforms(payload.platforms);
  const mediaUrls = Array.isArray(payload.mediaUrls)
    ? payload.mediaUrls.map(u => String(u || '').trim()).filter(Boolean)
    : [];
  const r2Keys = Array.isArray(payload.r2Keys)
    ? payload.r2Keys.map(k => String(k || '').trim()).filter(Boolean)
    : [];
  const mediaType = normalizeMediaType(payload.mediaType, mediaUrls);
  const caption = String(payload.caption || '');
  const timezone = String(payload.timezone || 'America/Hermosillo');
  const scheduledAt = normalizeScheduledAt(payload.scheduledAt, timezone);
  const autoPublish = payload.autoPublish === undefined
    ? Boolean(account.default_auto_publish)
    : Boolean(payload.autoPublish);
  const approved = payload.approved === undefined ? autoPublish : Boolean(payload.approved);

  for (const url of mediaUrls) {
    if (!/^https:\/\/.+/i.test(url)) {
      throw new Error('Todas las URLs de media deben ser HTTPS públicas.');
    }
  }
  if (platforms.includes('ig')) {
    if (!account.ig_user_id) {
      throw new Error(`La página "${account.page_name}" no tiene cuenta de Instagram Business vinculada.`);
    }
    if (mediaType === 'text' || !mediaUrls.length) {
      throw new Error('Instagram no permite publicaciones de solo texto; adjunta imagen, carrusel o Reel.');
    }
  }
  if (platforms.includes('tt') && (mediaType === 'text' || !mediaUrls.length)) {
    throw new Error('TikTok requiere video, Reel, imagen o carrusel (no admite solo texto).');
  }
  if (mediaType === 'text' && !caption.trim()) {
    throw new Error('Una publicación de texto requiere caption.');
  }
  if (mediaType === 'carousel' && mediaUrls.length < 2) {
    throw new Error('Un carrusel requiere al menos 2 archivos HTTPS.');
  }
  if ((mediaType === 'image' || mediaType === 'video' || mediaType === 'reel') && !mediaUrls.length) {
    throw new Error(`El formato "${mediaType}" requiere al menos un archivo HTTPS.`);
  }

  return {
    pageId: String(account.page_id),
    platforms,
    mediaType,
    caption,
    mediaUrls,
    r2Keys,
    scheduledAt,
    timezone,
    autoPublish,
    approved,
    status: approved ? 'scheduled' : 'draft',
    fbStatus: platforms.includes('fb') ? 'pending' : 'skipped',
    igStatus: platforms.includes('ig') ? 'pending' : 'skipped',
    ttStatus: platforms.includes('tt') ? 'pending' : 'skipped',
    createdBy: String(payload.createdBy || 'ai')
  };
}

export function hydratePostRow(row) {
  if (!row) return null;
  const parseArr = value => {
    try {
      const parsed = JSON.parse(value || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };
  return {
    id: row.id,
    pageId: row.page_id,
    pageName: row.page_name || undefined,
    igUsername: row.ig_username || undefined,
    platforms: parseArr(row.platforms),
    mediaType: row.media_type,
    caption: row.caption || '',
    mediaUrls: parseArr(row.media_urls),
    r2Keys: parseArr(row.r2_keys),
    scheduledAt: row.scheduled_at,
    timezone: row.timezone || 'America/Hermosillo',
    autoPublish: Boolean(row.auto_publish),
    approved: Boolean(row.approved),
    status: row.status,
    fbStatus: row.fb_status,
    fbPostId: row.fb_post_id || null,
    fbError: row.fb_error || null,
    igStatus: row.ig_status,
    igContainerId: row.ig_container_id || null,
    igMediaId: row.ig_media_id || null,
    igError: row.ig_error || null,
    ttStatus: row.tt_status || 'skipped',
    ttPostUrl: row.tt_post_url || null,
    ttPublishedAt: row.tt_published_at || null,
    attempts: Number(row.attempts) || 0,
    lastAttemptAt: row.last_attempt_at || null,
    publishedAt: row.published_at || null,
    createdBy: row.created_by || 'ai',
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function computeOverallStatus(fbStatus, igStatus, ttStatus = 'skipped') {
  const active = [fbStatus, igStatus, ttStatus].filter(s => s && s !== 'skipped');
  if (!active.length) return 'failed';
  if (active.some(s => s === 'pending' || s === 'processing')) return 'processing';
  if (active.some(s => s === 'ready')) return 'awaiting_manual';
  if (active.every(s => s === 'published')) return 'published';
  if (active.some(s => s === 'published')) return 'partial';
  return 'failed';
}

export async function cleanupMediaKeys(env, r2Keys = []) {
  if (!env?.MEDIA_BUCKET || !Array.isArray(r2Keys) || !r2Keys.length) return;
  await Promise.allSettled(r2Keys.map(key => env.MEDIA_BUCKET.delete(key)));
}

/**
 * Ejecuta un paso de publicación para un post debido o en procesamiento.
 * Diseñado para mantenerse en ~1-3 ms de CPU (compatible con Cloudflare Workers Free).
 */
export async function processPost(row, env, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const nowIso = (options.now || new Date()).toISOString();
  const post = hydratePostRow(row);
  if (!post || post.status === 'published' || post.status === 'cancelled') return post;

  const needsMeta = post.fbStatus === 'pending' || post.igStatus === 'pending' || post.igStatus === 'processing';
  const account = needsMeta
    ? await env.DB.prepare('SELECT * FROM accounts WHERE page_id = ?').bind(post.pageId).first()
    : null;
  if (needsMeta && !account) {
    const err = 'La cuenta asociada ya no está conectada en el Worker.';
    await env.DB.prepare(
      `UPDATE scheduled_posts
       SET status = 'failed',
           fb_status = CASE WHEN fb_status IN ('pending','processing') THEN 'failed' ELSE fb_status END,
           fb_error = CASE WHEN fb_status IN ('pending','processing') THEN ? ELSE fb_error END,
           ig_status = CASE WHEN ig_status IN ('pending','processing') THEN 'failed' ELSE ig_status END,
           ig_error = CASE WHEN ig_status IN ('pending','processing') THEN ? ELSE ig_error END,
           attempts = attempts + 1, last_attempt_at = ?, updated_at = ?
       WHERE id = ?`
    ).bind(err, err, nowIso, nowIso, post.id).run();
    return hydratePostRow(await env.DB.prepare('SELECT * FROM scheduled_posts WHERE id = ?').bind(post.id).first());
  }

  let token = null;
  if (needsMeta) {
    try {
      token = await decryptSecret(account.encrypted_token, account.token_iv, env.TOKEN_ENCRYPTION_KEY);
    } catch (e) {
      const err = `No se pudo descifrar el token de la cuenta: ${e.message}`;
      await env.DB.prepare(
        `UPDATE scheduled_posts
         SET status = 'failed', fb_error = COALESCE(fb_error, ?), ig_error = COALESCE(ig_error, ?),
             attempts = attempts + 1, last_attempt_at = ?, updated_at = ?
         WHERE id = ?`
      ).bind(err, err, nowIso, nowIso, post.id).run();
      return hydratePostRow(await env.DB.prepare('SELECT * FROM scheduled_posts WHERE id = ?').bind(post.id).first());
    }
  }

  let fbStatus = post.fbStatus;
  let fbPostId = post.fbPostId;
  let fbError = post.fbError;
  let igStatus = post.igStatus;
  let igContainerId = post.igContainerId;
  let igChildIds = row.ig_child_ids || null;
  let igMediaId = post.igMediaId;
  let igError = post.igError;
  let ttStatus = post.ttStatus || 'skipped';
  const attempts = post.attempts + 1;

  // 1) Facebook
  if (fbStatus === 'pending') {
    try {
      const fbRes = await publishToFacebook(account, post, token, env, fetchImpl);
      fbStatus = 'published';
      fbPostId = fbRes.postId || null;
      fbError = null;
    } catch (e) {
      fbStatus = 'failed';
      fbError = e.message || String(e);
    }
  }

  // 2) Instagram (máquina de estados de 2 pasos)
  if (igStatus === 'pending') {
    try {
      const created = await createInstagramContainer(account, post, token, env, fetchImpl);
      igContainerId = created.containerId;
      igChildIds = created.childIds?.length ? JSON.stringify(created.childIds) : null;
      igStatus = 'processing';
      igError = null;

      // Vía rápida para imágenes (suelen quedar FINISHED de inmediato)
      if (post.mediaType === 'image') {
        const checked = await checkAndPublishInstagramContainer(account, igContainerId, token, env, fetchImpl);
        if (checked.ready) {
          igStatus = 'published';
          igMediaId = checked.mediaId || null;
        }
      }
    } catch (e) {
      igStatus = 'failed';
      igError = e.message || String(e);
    }
  } else if (igStatus === 'processing') {
    if (!igContainerId) {
      igStatus = 'failed';
      igError = 'Falta ig_container_id para completar la publicación.';
    } else if (attempts > MAX_IG_POLL_ATTEMPTS) {
      igStatus = 'failed';
      igError = `Tiempo de espera agotado (${MAX_IG_POLL_ATTEMPTS} intentos) esperando procesamiento en Instagram.`;
    } else {
      try {
        const checked = await checkAndPublishInstagramContainer(account, igContainerId, token, env, fetchImpl);
        if (checked.ready) {
          igStatus = 'published';
          igMediaId = checked.mediaId || null;
          igError = null;
        }
      } catch (e) {
        igStatus = 'failed';
        igError = e.message || String(e);
      }
    }
  }

  // 3) TikTok (entrega asistida: queda listo para descargar y publicar en TikTok Studio / móvil)
  if (ttStatus === 'pending') {
    ttStatus = 'ready';
  }

  const nextStatus = computeOverallStatus(fbStatus, igStatus, ttStatus);
  const publishedAt = nextStatus === 'published' ? nowIso : post.publishedAt;

  await env.DB.prepare(
    `UPDATE scheduled_posts
     SET status = ?, fb_status = ?, fb_post_id = ?, fb_error = ?,
         ig_status = ?, ig_container_id = ?, ig_child_ids = ?, ig_media_id = ?, ig_error = ?,
         tt_status = ?,
         attempts = ?, last_attempt_at = ?, published_at = ?, updated_at = ?
     WHERE id = ?`
  ).bind(
    nextStatus, fbStatus, fbPostId, fbError,
    igStatus, igContainerId, igChildIds, igMediaId, igError,
    ttStatus,
    attempts, nowIso, publishedAt, nowIso, post.id
  ).run();

  if (nextStatus === 'published' && post.r2Keys.length) {
    await cleanupMediaKeys(env, post.r2Keys);
  }

  return hydratePostRow(await env.DB.prepare('SELECT * FROM scheduled_posts WHERE id = ?').bind(post.id).first());
}

/**
 * Ejecuta un ciclo del Cron: busca publicaciones aprobadas cuya hora ya llegó
 * o que siguen esperando procesamiento de video/Reel en Instagram.
 */
export async function runScheduledCycle(env, options = {}) {
  const now = options.now || new Date();
  const nowIso = now.toISOString();
  const limit = Number(options.limit) || 10;

  const { results } = await env.DB.prepare(
    `SELECT * FROM scheduled_posts
     WHERE approved = 1
       AND (
         (status = 'scheduled' AND scheduled_at <= ?)
         OR status = 'processing'
       )
     ORDER BY scheduled_at ASC
     LIMIT ?`
  ).bind(nowIso, limit).all();

  const processed = [];
  for (const row of results || []) {
    processed.push(await processPost(row, env, { ...options, now }));
  }
  return { checkedAt: nowIso, processedCount: processed.length, processed };
}
