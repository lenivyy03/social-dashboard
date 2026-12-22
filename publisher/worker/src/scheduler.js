// Máquina de estados y lógica de cola para publicación programada en Facebook, Instagram y TikTok.

import { decryptSecret } from './crypto.js';
import {
  publishToFacebook,
  checkFacebookVideo,
  createInstagramContainer,
  checkAndPublishInstagramContainer
} from './meta.js';
import { advanceTikTok, isTikTokAutomatic, supportsAutomaticTikTok, TIKTOK_CAPTION_LIMIT } from './buffer.js';

export const VALID_PLATFORMS = ['fb', 'ig', 'tt'];
export const VALID_MEDIA_TYPES = ['text', 'image', 'carousel', 'video', 'reel', 'story_image', 'story_video'];
const MAX_META_POLL_ATTEMPTS = 20;
const POLL_LEASE_PREFIX = 'lease:';
const POLL_LEASE_MS = 5 * 60_000;
// While Facebook is processing, fb_error records a successful finish without a schema change.
const FB_FINISH_ACKNOWLEDGED = 'reel_finish_acknowledged:';

export function isMetaActive(status) {
  return status === 'pending' || status === 'processing';
}

export function hasActivePollLease(row) {
  return row.last_attempt_at?.startsWith(POLL_LEASE_PREFIX) &&
    Date.parse(row.last_attempt_at.slice(POLL_LEASE_PREFIX.length, POLL_LEASE_PREFIX.length + 24)) > Date.now();
}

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
  if (mediaType === 'story_image' || mediaType === 'story_video') {
    if (platforms.includes('tt')) throw new Error('Selecciona Facebook o Instagram para programar una historia.');
    if (mediaUrls.length !== 1) throw new Error('Una historia requiere un solo archivo HTTPS.');
    if (caption.trim()) throw new Error('Para una historia, integra el texto en la imagen o el video.');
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
  if (platforms.includes('tt') && account.tt_channel_id && supportsAutomaticTikTok(mediaType) && caption.length > TIKTOK_CAPTION_LIMIT) {
    throw new Error(`TikTok admite hasta ${TIKTOK_CAPTION_LIMIT} caracteres de texto con video.`);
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
    fbError: row.fb_error?.startsWith(FB_FINISH_ACKNOWLEDGED) ? null : (row.fb_error || null),
    igStatus: row.ig_status,
    igContainerId: row.ig_container_id || null,
    igMediaId: row.ig_media_id || null,
    igError: row.ig_error || null,
    ttStatus: row.tt_status || 'skipped',
    ttPostUrl: row.tt_post_url || null,
    ttPublishedAt: row.tt_published_at || null,
    ttError: row.tt_error || null,
    attempts: Number(row.attempts) || 0,
    lastAttemptAt: row.last_attempt_at?.startsWith(POLL_LEASE_PREFIX) ? null : (row.last_attempt_at || null),
    publishedAt: row.published_at || null,
    createdBy: row.created_by || 'ai',
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function computeOverallStatus(fbStatus, igStatus, ttStatus = 'skipped') {
  const active = [fbStatus, igStatus, ttStatus].filter(s => s && s !== 'skipped');
  if (!active.length) return 'failed';
  if (active.some(isMetaActive)) return 'processing';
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
  if (!row || ['published', 'cancelled'].includes(row.status) || hasActivePollLease(row)) {
    return hydratePostRow(row);
  }
  // Claim the row before contacting Meta. Cron and publish-now can run in different isolates.
  const lease = `${POLL_LEASE_PREFIX}${new Date(Date.now() + POLL_LEASE_MS).toISOString()}:${crypto.randomUUID()}`;
  const claimed = await env.DB.prepare(
    `UPDATE scheduled_posts SET last_attempt_at = ?
     WHERE id = ? AND last_attempt_at IS ? AND updated_at = ?`
  ).bind(lease, row.id, row.last_attempt_at || null, row.updated_at).run();
  if (!claimed.meta.changes) {
    return hydratePostRow(await env.DB.prepare('SELECT * FROM scheduled_posts WHERE id = ?').bind(row.id).first());
  }
  try {
    return await processClaimedPost(row, env, options, lease);
  } catch (error) {
    await env.DB.prepare(
      'UPDATE scheduled_posts SET last_attempt_at = ? WHERE id = ? AND last_attempt_at = ?'
    ).bind((options.now || new Date()).toISOString(), row.id, lease).run();
    throw error;
  }
}

async function processClaimedPost(row, env, options, lease) {
  const fetchImpl = options.fetchImpl || fetch;
  const nowIso = (options.now || new Date()).toISOString();
  const post = hydratePostRow(row);

  const needsMeta = isMetaActive(post.fbStatus) || isMetaActive(post.igStatus);
  const needsTikTok = isMetaActive(post.ttStatus);
  const account = needsMeta || needsTikTok
    ? await env.DB.prepare('SELECT * FROM accounts WHERE page_id = ?').bind(post.pageId).first()
    : null;
  let token = null;
  let accountError = null;
  if (needsMeta) {
    try {
      if (!account) throw new Error('La cuenta asociada ya no está conectada en el Worker.');
      token = await decryptSecret(account.encrypted_token, account.token_iv, env.TOKEN_ENCRYPTION_KEY);
    } catch (error) {
      accountError = error;
    }
  }

  let fbStatus = post.fbStatus;
  let fbPostId = post.fbPostId;
  let fbError = row.fb_error || null;
  let igStatus = post.igStatus;
  let igContainerId = post.igContainerId;
  let igChildIds = row.ig_child_ids || null;
  let igMediaId = post.igMediaId;
  let igError = post.igError;
  let tiktok = {
    status: post.ttStatus,
    assetId: row.tt_asset_id || null,
    remoteId: row.tt_remote_id || null,
    startedAt: row.tt_started_at || null,
    submittedAt: row.tt_submitted_at || null,
    error: post.ttError,
    postUrl: post.ttPostUrl
  };
  const attempts = post.attempts + 1;

  // 1) Facebook
  if (isMetaActive(fbStatus)) {
    try {
      if (accountError) throw accountError;
      if (fbStatus === 'pending') {
        const started = await publishToFacebook(account, post, token, env, fetchImpl);
        fbStatus = started.processing ? 'processing' : 'published';
        fbPostId = started.postId || null;
        fbError = null;
      } else {
        if (!fbPostId) throw new Error('Falta fb_post_id para completar la publicación.');
        const finishAck = fbError?.startsWith(FB_FINISH_ACKNOWLEDGED)
          ? fbError.slice(FB_FINISH_ACKNOWLEDGED.length).split(':') : [];
        const fbFinishAcknowledged = finishAck.length > 0;
        const [phaseStartedAt = '1', storyPostId] = finishAck;
        const checked = await checkFacebookVideo(account, { ...post, fbFinishAcknowledged }, token, env, fetchImpl);
        if (checked.ready) {
          fbStatus = 'published';
          if (storyPostId) fbPostId = storyPostId;
          fbError = null;
        } else if (checked.finishAcknowledged) {
          const postIdSuffix = checked.storyPostId ? `:${checked.storyPostId}` : '';
          fbError = `${FB_FINISH_ACKNOWLEDGED}${attempts}${postIdSuffix}`;
        } else if (attempts - Number(phaseStartedAt) >= MAX_META_POLL_ATTEMPTS) {
          throw new Error(`Tiempo de espera agotado (${MAX_META_POLL_ATTEMPTS} consultas) esperando procesamiento en Facebook.`);
        }
      }
    } catch (e) {
      fbStatus = 'failed';
      fbError = e.message || String(e);
      if (token) {
        fbError = fbError.replaceAll(token, '[oculto]').replaceAll(encodeURIComponent(token), '[oculto]');
      }
      for (const url of post.mediaUrls) fbError = fbError.replaceAll(url, '[URL del archivo]');
    }
  }

  // 2) Instagram (máquina de estados de 2 pasos)
  if (igStatus === 'pending') {
    try {
      if (accountError) throw accountError;
      const created = await createInstagramContainer(account, post, token, env, fetchImpl);
      igContainerId = created.containerId;
      igChildIds = created.childIds?.length ? JSON.stringify(created.childIds) : null;
      igStatus = 'processing';
      igError = null;

      // Vía rápida para imágenes (suelen quedar FINISHED de inmediato)
      if (post.mediaType === 'image' || post.mediaType === 'story_image') {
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
    } else {
      try {
        if (accountError) throw accountError;
        const checked = await checkAndPublishInstagramContainer(account, igContainerId, token, env, fetchImpl);
        if (checked.ready) {
          igStatus = 'published';
          igMediaId = checked.mediaId || null;
          igError = null;
        } else if (attempts - 1 >= MAX_META_POLL_ATTEMPTS) {
          throw new Error(`Tiempo de espera agotado (${MAX_META_POLL_ATTEMPTS} consultas) esperando procesamiento en Instagram.`);
        }
      } catch (e) {
        igStatus = 'failed';
        igError = e.message || String(e);
      }
    }
  }

  // 3) TikTok: automático si la cuenta está conectada a Buffer y es video; si no, o si falla,
  // queda listo para descargar y publicar en TikTok Studio / móvil.
  if (needsTikTok) {
    const automatic = isTikTokAutomatic(account, env) && supportsAutomaticTikTok(post.mediaType);
    if (automatic) {
      tiktok = await advanceTikTok(tiktok, {
        account, post, env, fetchImpl, now: options.now || new Date(),
        checkpoint: async state => {
          const marked = await env.DB.prepare(
            `UPDATE scheduled_posts SET tt_status = 'processing', tt_asset_id = ?, tt_started_at = ?, tt_submitted_at = ?
             WHERE id = ? AND last_attempt_at = ?`
          ).bind(state.assetId, state.startedAt, state.submittedAt, post.id, lease).run();
          if (!marked.meta.changes) throw new Error('La publicación cambió antes de enviarla a TikTok.');
        }
      });
      if (tiktok.error) {
        tiktok.error = tiktok.error.replaceAll(env.BUFFER_API_KEY, '[oculto]');
        for (const url of post.mediaUrls) tiktok.error = tiktok.error.replaceAll(url, '[URL del archivo]');
      }
    } else {
      tiktok = {
        ...tiktok, status: 'ready',
        error: tiktok.submittedAt ? 'TikTok se desconectó durante el envío. Revisa el perfil antes de subir el video.' : null
      };
    }
  }
  const ttPublishedAt = needsTikTok && tiktok.status === 'published' ? nowIso : post.ttPublishedAt;

  const nextStatus = computeOverallStatus(fbStatus, igStatus, tiktok.status);
  const publishedAt = nextStatus === 'published' ? nowIso : post.publishedAt;

  const saved = await env.DB.prepare(
    `UPDATE scheduled_posts
     SET status = ?, fb_status = ?, fb_post_id = ?, fb_error = ?,
         ig_status = ?, ig_container_id = ?, ig_child_ids = ?, ig_media_id = ?, ig_error = ?,
         tt_status = ?, tt_error = ?, tt_asset_id = ?, tt_remote_id = ?, tt_started_at = ?, tt_submitted_at = ?,
         tt_post_url = ?, tt_published_at = ?,
         attempts = ?, last_attempt_at = ?, published_at = ?, updated_at = ?
     WHERE id = ? AND last_attempt_at = ?`
  ).bind(
    nextStatus, fbStatus, fbPostId, fbError,
    igStatus, igContainerId, igChildIds, igMediaId, igError,
    tiktok.status, tiktok.error, tiktok.assetId, tiktok.remoteId, tiktok.startedAt, tiktok.submittedAt,
    tiktok.postUrl, ttPublishedAt,
    attempts, nowIso, publishedAt, nowIso, post.id, lease
  ).run();

  if (saved.meta.changes && nextStatus === 'published' && post.r2Keys.length) {
    await cleanupMediaKeys(env, post.r2Keys);
  }

  return hydratePostRow(await env.DB.prepare('SELECT * FROM scheduled_posts WHERE id = ?').bind(post.id).first());
}

/**
 * Ejecuta un ciclo del Cron: busca publicaciones aprobadas cuya hora ya llegó
 * o que siguen esperando procesamiento en Meta o TikTok.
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
