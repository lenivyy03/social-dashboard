// Cliente mínimo para publicación en Meta Graph API (Facebook Pages + Instagram Business).

const DEFAULT_API_VERSION = 'v25.0';

function graphBase(env) {
  const version = env?.META_API_VERSION || DEFAULT_API_VERSION;
  return `https://graph.facebook.com/${version}`;
}

async function metaRequest(fetchImpl, url, options = {}) {
  const response = await fetchImpl(url, options);
  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!response.ok || data.error) {
    const err = data.error || {};
    const detail = err.error_user_msg || err.message || text || `HTTP ${response.status}`;
    const code = err.code ? ` (code ${err.code}${err.error_subcode ? `/${err.error_subcode}` : ''})` : '';
    throw new Error(`Meta API: ${detail}${code}`);
  }
  return data;
}

function formBody(params) {
  const body = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null) return;
    body.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
  });
  return body;
}

/**
 * Intercambia un User Access Token (corto o largo) por tokens de página permanentes
 * (Long-Lived Page Access Tokens) y detecta cuentas de Instagram Business vinculadas.
 */
export async function exchangeForLongLivedPageTokens(userAccessToken, env, fetchImpl = fetch) {
  if (!userAccessToken) throw new Error('Falta userAccessToken.');
  if (!env?.META_APP_ID || !env?.META_APP_SECRET) {
    throw new Error('Configura META_APP_ID y META_APP_SECRET en Cloudflare Secrets.');
  }
  const base = graphBase(env);
  const exchangeUrl = `${base}/oauth/access_token?${formBody({
    grant_type: 'fb_exchange_token',
    client_id: env.META_APP_ID,
    client_secret: env.META_APP_SECRET,
    fb_exchange_token: userAccessToken
  })}`;
  const exchanged = await metaRequest(fetchImpl, exchangeUrl, { method: 'GET' });
  const longLivedUserToken = exchanged.access_token || userAccessToken;

  const accountsUrl = `${base}/me/accounts?${formBody({
    fields: 'id,name,access_token,instagram_business_account{id,username}',
    limit: 50,
    access_token: longLivedUserToken
  })}`;
  const accountsRes = await metaRequest(fetchImpl, accountsUrl, { method: 'GET' });
  const list = accountsRes.data || [];
  if (!list.length) throw new Error('Meta no devolvió páginas administradas para este token.');

  return list
    .filter(page => page?.id && page?.access_token)
    .map(page => ({
      pageId: String(page.id),
      pageName: String(page.name || page.id),
      pageAccessToken: String(page.access_token),
      igUserId: page.instagram_business_account?.id ? String(page.instagram_business_account.id) : null,
      igUsername: page.instagram_business_account?.username ? String(page.instagram_business_account.username) : null,
      tokenType: 'page_long_lived'
    }));
}

/**
 * Publica una pieza en Facebook Page (texto, imagen, carrusel o video/reel).
 */
export async function publishToFacebook(account, post, token, env, fetchImpl = fetch) {
  const base = graphBase(env);
  const mediaUrls = post.mediaUrls || [];
  const caption = post.caption || '';

  if (post.mediaType === 'text' || !mediaUrls.length) {
    if (!caption.trim()) throw new Error('Una publicación de texto en Facebook requiere caption.');
    const res = await metaRequest(fetchImpl, `${base}/${account.page_id}/feed`, {
      method: 'POST',
      body: formBody({ message: caption, access_token: token })
    });
    return { postId: String(res.id || '') };
  }

  if (post.mediaType === 'story_image') {
    const photo = await metaRequest(fetchImpl, `${base}/${account.page_id}/photos`, {
      method: 'POST',
      body: formBody({ url: mediaUrls[0], published: false, access_token: token })
    });
    if (!photo.id) throw new Error('Facebook no devolvió ID de foto para la historia.');
    const story = await metaRequest(fetchImpl, `${base}/${account.page_id}/photo_stories`, {
      method: 'POST',
      body: formBody({ photo_id: photo.id, access_token: token })
    });
    if (story.success !== true || !story.post_id) throw new Error('Facebook no confirmó la publicación de la historia.');
    return { postId: String(story.post_id) };
  }

  if (post.mediaType === 'reel' || post.mediaType === 'story_video') {
    const isStory = post.mediaType === 'story_video';
    const edge = isStory ? 'video_stories' : 'video_reels';
    const format = isStory ? 'video de la historia' : 'Reel';
    const started = await metaRequest(fetchImpl, `${base}/${account.page_id}/${edge}`, {
      method: 'POST',
      body: formBody({ upload_phase: 'start', access_token: token })
    });
    if (!started.video_id) throw new Error(`Facebook no devolvió ID de ${format}.`);
    const postId = String(started.video_id);
    const version = env?.META_API_VERSION || DEFAULT_API_VERSION;
    const uploadUrl = new URL(started.upload_url || `https://rupload.facebook.com/video-upload/${version}/${postId}`);
    if (uploadUrl.origin !== 'https://rupload.facebook.com') {
      throw new Error(`Facebook devolvió una URL de carga inválida para ${format}.`);
    }
    const uploaded = await metaRequest(fetchImpl, uploadUrl.href, {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: `OAuth ${token}`, file_url: mediaUrls[0] }
    });
    if (uploaded.success !== true) throw new Error(`Facebook no confirmó la carga de ${format}.`);
    return { postId, processing: true };
  }

  if (post.mediaType === 'video') {
    const res = await metaRequest(fetchImpl, `${base}/${account.page_id}/videos`, {
      method: 'POST',
      body: formBody({ file_url: mediaUrls[0], description: caption, access_token: token })
    });
    if (!res.id) throw new Error('Facebook no devolvió ID de video.');
    return { postId: String(res.id), processing: true };
  }

  if (post.mediaType === 'carousel' && mediaUrls.length > 1) {
    const photoIds = [];
    for (const url of mediaUrls) {
      const uploaded = await metaRequest(fetchImpl, `${base}/${account.page_id}/photos`, {
        method: 'POST',
        body: formBody({ url, published: false, access_token: token })
      });
      if (!uploaded.id) throw new Error('Facebook no devolvió ID de foto para carrusel.');
      photoIds.push(String(uploaded.id));
    }
    const res = await metaRequest(fetchImpl, `${base}/${account.page_id}/feed`, {
      method: 'POST',
      body: formBody({
        message: caption,
        attached_media: photoIds.map(id => ({ media_fbid: id })),
        access_token: token
      })
    });
    return { postId: String(res.id || '') };
  }

  // Imagen individual
  const res = await metaRequest(fetchImpl, `${base}/${account.page_id}/photos`, {
    method: 'POST',
    body: formBody({ url: mediaUrls[0], caption, published: true, access_token: token })
  });
  return { postId: String(res.post_id || res.id || '') };
}

function facebookStatusError(status) {
  const phases = [
    ['video', status.video_status, status.errors, status.error],
    ...['uploading_phase', 'processing_phase', 'publishing_phase'].map(name => [
      name, status[name]?.status, status[name]?.errors, status[name]?.error
    ])
  ];
  for (const [name, phaseStatus, errors, error] of phases) {
    const issues = Array.isArray(errors) ? [...errors] : [];
    if (error) issues.push(error);
    if (name === 'publishing_phase' && status.publishing_phase?.publish_status === 'error') {
      issues.push('publish_status=error');
    }
    if (!['error', 'expired', 'upload_failed'].includes(phaseStatus) && !issues.length) continue;
    const details = issues.map(error => {
      if (typeof error === 'string') return error;
      const message = error?.error_user_msg || error?.error_message || error?.message || error?.description;
      const code = error?.code ?? error?.error_code;
      return [message, code != null ? `código ${code}` : null].filter(Boolean).join(' ');
    }).filter(Boolean).join(', ');
    return `Facebook reportó un error en ${name} (${phaseStatus || 'sin estado'})${details ? `: ${details}` : '.'}`;
  }
  return null;
}

function completed(status) {
  return status === 'complete' || status === 'completed';
}

export async function checkFacebookVideo(account, post, token, env, fetchImpl = fetch) {
  const base = graphBase(env);
  const result = await metaRequest(fetchImpl, `${base}/${post.fbPostId}?${formBody({
    fields: 'status', access_token: token
  })}`, { method: 'GET' });
  const status = typeof result.status === 'string' ? { video_status: result.status } : (result.status || {});
  const error = facebookStatusError(status);
  if (error) throw new Error(error);

  const upload = status.uploading_phase?.status;
  const processing = status.processing_phase?.status;
  const publishing = status.publishing_phase?.status;
  const publishStatus = status.publishing_phase?.publish_status;
  const video = status.video_status;
  if (upload === 'not_started' || upload === 'in_progress' || video === 'uploading') return { ready: false };

  const processingActive = processing === 'in_progress' || processing === 'not_started';
  if (post.mediaType === 'video') {
    return { ready: video === 'ready' || (completed(processing) && (!publishing || completed(publishing))) };
  }

  // Meta also reports video_status "processing" before finish. Use the upload/publish phases
  // and the persisted finish acknowledgement to distinguish that response from a stale poll.
  const publishingComplete = publishStatus === 'published' || (completed(publishing) && !publishStatus);
  const readyAfterFinish = post.fbFinishAcknowledged && video === 'ready' &&
    !processingActive && publishing !== 'not_started' && publishing !== 'in_progress' &&
    (!publishStatus || publishStatus === 'published');
  if (readyAfterFinish || (publishingComplete && !processingActive)) {
    return { ready: true };
  }
  if (post.fbFinishAcknowledged) {
    return { ready: !publishing && !publishStatus && !video && completed(processing) };
  }
  if (publishing === 'in_progress' || publishingComplete) {
    return { ready: false, finishAcknowledged: true };
  }
  if ((completed(upload) || (!upload && video === 'upload_complete')) &&
    (publishing === 'not_started' || (!publishing && video === 'upload_complete'))) {
    const isStory = post.mediaType === 'story_video';
    const edge = isStory ? 'video_stories' : 'video_reels';
    const params = { upload_phase: 'finish', video_id: post.fbPostId, access_token: token };
    if (!isStory) {
      params.video_state = 'PUBLISHED';
      params.description = post.caption || '';
    }
    const finished = await metaRequest(fetchImpl, `${base}/${account.page_id}/${edge}`, {
      method: 'POST',
      body: formBody(params)
    });
    if (finished.success !== true) {
      throw new Error(isStory ? 'Facebook no confirmó la finalización de la historia.' : 'Facebook no confirmó la finalización del Reel.');
    }
    return {
      ready: false,
      finishAcknowledged: true,
      storyPostId: isStory && finished.post_id ? String(finished.post_id) : null
    };
  }
  return { ready: false };
}

function looksLikeVideoUrl(url) {
  return /\.(mp4|mov|m4v|webm)(\?|$)/i.test(String(url || ''));
}

/**
 * Paso 1 de Instagram: crea el contenedor (imagen, carrusel o Reel).
 * No espera en bucle a que procese el video para mantenerse muy debajo del límite de CPU.
 */
export async function createInstagramContainer(account, post, token, env, fetchImpl = fetch) {
  if (!account.ig_user_id) throw new Error('Esta cuenta no tiene Instagram Business vinculado.');
  const mediaUrls = post.mediaUrls || [];
  if (!mediaUrls.length) throw new Error('Instagram requiere al menos una imagen o video HTTPS.');
  const base = graphBase(env);
  const caption = post.caption || '';

  if (post.mediaType === 'story_image' || post.mediaType === 'story_video') {
    const mediaParam = post.mediaType === 'story_image' ? 'image_url' : 'video_url';
    const container = await metaRequest(fetchImpl, `${base}/${account.ig_user_id}/media`, {
      method: 'POST',
      body: formBody({ media_type: 'STORIES', [mediaParam]: mediaUrls[0], access_token: token })
    });
    if (!container.id) throw new Error('Instagram no devolvió ID para la historia.');
    return { containerId: String(container.id), childIds: [] };
  }

  if (post.mediaType === 'carousel' && mediaUrls.length > 1) {
    const childIds = [];
    for (const url of mediaUrls.slice(0, 10)) {
      const isVideo = looksLikeVideoUrl(url);
      const childParams = isVideo
        ? { media_type: 'VIDEO', video_url: url, is_carousel_item: true, access_token: token }
        : { image_url: url, is_carousel_item: true, access_token: token };
      const child = await metaRequest(fetchImpl, `${base}/${account.ig_user_id}/media`, {
        method: 'POST',
        body: formBody(childParams)
      });
      if (!child.id) throw new Error('Instagram no devolvió ID para un elemento del carrusel.');
      childIds.push(String(child.id));
    }
    const parent = await metaRequest(fetchImpl, `${base}/${account.ig_user_id}/media`, {
      method: 'POST',
      body: formBody({
        media_type: 'CAROUSEL',
        children: childIds.join(','),
        caption,
        access_token: token
      })
    });
    return { containerId: String(parent.id), childIds };
  }

  if (post.mediaType === 'reel' || post.mediaType === 'video') {
    const container = await metaRequest(fetchImpl, `${base}/${account.ig_user_id}/media`, {
      method: 'POST',
      body: formBody({
        media_type: 'REELS',
        video_url: mediaUrls[0],
        caption,
        share_to_feed: true,
        access_token: token
      })
    });
    return { containerId: String(container.id), childIds: [] };
  }

  // Imagen individual
  const container = await metaRequest(fetchImpl, `${base}/${account.ig_user_id}/media`, {
    method: 'POST',
    body: formBody({
      image_url: mediaUrls[0],
      caption,
      access_token: token
    })
  });
  return { containerId: String(container.id), childIds: [] };
}

/**
 * Paso 2 de Instagram: verifica el estado del contenedor y publica si ya está FINISHED.
 */
export async function checkAndPublishInstagramContainer(account, containerId, token, env, fetchImpl = fetch) {
  const base = graphBase(env);
  const statusRes = await metaRequest(
    fetchImpl,
    `${base}/${containerId}?${formBody({ fields: 'status_code,status', access_token: token })}`,
    { method: 'GET' }
  );
  const code = String(statusRes.status_code || 'IN_PROGRESS').toUpperCase();
  if (code === 'IN_PROGRESS') {
    return { ready: false, statusCode: code };
  }
  if (code === 'ERROR' || code === 'EXPIRED') {
    throw new Error(`Contenedor de Instagram en estado ${code}: ${statusRes.status || 'error de procesamiento'}`);
  }
  if (code === 'PUBLISHED') {
    return { ready: true, mediaId: String(containerId), statusCode: code };
  }
  // FINISHED -> publicar
  const published = await metaRequest(fetchImpl, `${base}/${account.ig_user_id}/media_publish`, {
    method: 'POST',
    body: formBody({ creation_id: containerId, access_token: token })
  });
  return { ready: true, mediaId: String(published.id || ''), statusCode: code };
}
