// Publicación automática de videos en TikTok mediante la API de Buffer.

const API_URL = 'https://api.buffer.com';
const UPLOAD_URL = 'https://uploads.buffer.com/uploads/url';
const REQUEST_TIMEOUT_MS = 30_000;
const UPLOAD_WAIT_SEC = 10;
const ASSET_TIMEOUT_MS = 20 * 60_000;
const SEND_TIMEOUT_MS = 60 * 60_000;
const UNCONFIRMED = 'No se pudo confirmar si Buffer recibió el video. Revisa el perfil de TikTok antes de subirlo o reintentar.';

export const TIKTOK_CAPTION_LIMIT = 2200;

// `retryable`: Buffer no aceptó la solicitud y repetirla no duplica nada.
class BufferError extends Error {
  constructor(message, { retryable = false, rejected = false } = {}) {
    super(message);
    this.retryable = retryable;
    this.rejected = rejected;
  }
}

async function send(url, body, env, fetchImpl, headers = {}) {
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.BUFFER_API_KEY}`, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
  } catch (error) {
    throw new BufferError(`Sin respuesta de Buffer: ${error.message || error}`, { retryable: true });
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = data?.error || data?.message || data?.errors?.[0]?.message || '';
    throw new BufferError(`Buffer respondió HTTP ${response.status}${detail ? `: ${detail}` : ''}`, {
      retryable: response.status === 429 || response.status >= 500,
      rejected: response.status < 500
    });
  }
  return data;
}

async function graphql(query, variables, env, fetchImpl) {
  const payload = await send(API_URL, { query, variables }, env, fetchImpl);
  if (!payload?.data || payload.errors?.length) {
    throw new BufferError(`Buffer: ${payload?.errors?.[0]?.message || 'respuesta inesperada'}`);
  }
  return payload.data;
}

export async function listTikTokChannels(env, fetchImpl = fetch) {
  if (!env?.BUFFER_API_KEY) throw new Error('Falta configurar BUFFER_API_KEY en el Worker.');
  const { account } = await graphql('query { account { organizations { id } } }', {}, env, fetchImpl);
  const channels = [];
  for (const { id } of account.organizations) {
    const data = await graphql(
      `query($id: OrganizationId!) {
        channels(input: { organizationId: $id }) { id name service externalLink isDisconnected isLocked }
      }`, { id }, env, fetchImpl
    );
    for (const channel of data.channels) {
      if (channel.service !== 'tiktok') continue;
      channels.push({
        id: channel.id,
        organizationId: id,
        username: channel.name,
        url: channel.externalLink || null,
        available: !channel.isDisconnected && !channel.isLocked
      });
    }
  }
  return channels;
}

export function isTikTokAutomatic(account, env) {
  return Boolean(env?.BUFFER_API_KEY && account?.tt_provider === 'buffer' && account.tt_channel_id && account.tt_organization_id);
}

export function supportsAutomaticTikTok(mediaType) {
  return mediaType === 'video' || mediaType === 'reel';
}

function videoFilename(url) {
  const name = decodeURIComponent(new URL(url).pathname).split('/').pop() || 'video';
  return /\.(mp4|mov|m4v|avi|webm)$/i.test(name) ? name : `${name}.mp4`;
}

async function importVideo(account, post, env, fetchImpl) {
  const [url] = post.mediaUrls;
  const asset = await send(UPLOAD_URL, {
    url, metadata: { filename: videoFilename(url), organizationId: account.tt_organization_id }
  }, env, fetchImpl, { Prefer: `wait=${UPLOAD_WAIT_SEC}` });
  if (!asset?.id) throw new BufferError('Buffer no devolvió el identificador del video.');
  return asset;
}

async function readAssetStatus(account, assetId, env, fetchImpl) {
  const data = await graphql(
    `query($org: OrganizationId!, $ids: [AssetId!]!) {
      assets(input: { organizationId: $org, ids: $ids }) { edges { node { id status } } }
    }`, { org: account.tt_organization_id, ids: [assetId] }, env, fetchImpl
  );
  return data.assets.edges.find(({ node }) => node.id === assetId)?.node.status || 'processing';
}

async function createPost(account, post, assetId, env, fetchImpl) {
  const { createPost: result } = await graphql(
    `mutation($input: CreatePostInput!) {
      createPost(input: $input) {
        ... on PostActionSuccess { post { id } }
        ... on MutationError { message }
      }
    }`, {
      input: {
        channelId: account.tt_channel_id,
        text: post.caption,
        schedulingType: 'automatic',
        mode: 'shareNow',
        assets: [{ video: { id: assetId } }]
      }
    }, env, fetchImpl
  );
  if (result?.post?.id) return result.post.id;
  throw new BufferError(`Buffer rechazó el video: ${result?.message || 'sin detalle'}`, { rejected: Boolean(result?.message) });
}

async function readPost(id, env, fetchImpl) {
  const { post } = await graphql(
    'query($id: PostId!) { post(input: { id: $id }) { status externalLink error { message } } }',
    { id }, env, fetchImpl
  );
  return post;
}

/**
 * Avanza TikTok un paso: importar video → crear post → confirmar publicación.
 * `state` tiene { status, assetId, remoteId, startedAt, submittedAt, error, postUrl }.
 * `checkpoint` guarda el estado antes de crear el post: si el Worker se interrumpe
 * en ese punto, el siguiente ciclo no lo crea otra vez.
 */
export async function advanceTikTok(state, { account, post, env, fetchImpl = fetch, now = new Date(), checkpoint }) {
  const next = { ...state, status: 'processing', startedAt: state.startedAt || now.toISOString(), error: null };
  const handOver = message => ({ ...next, status: 'ready', error: message });
  const elapsed = since => now.getTime() - Date.parse(since);

  try {
    if (!next.remoteId) {
      if (next.submittedAt) return handOver(UNCONFIRMED);
      if (elapsed(next.startedAt) > ASSET_TIMEOUT_MS) {
        return handOver(state.error || 'Buffer tardó demasiado en recibir el video.');
      }
      let status;
      if (next.assetId) {
        status = await readAssetStatus(account, next.assetId, env, fetchImpl);
      } else {
        const asset = await importVideo(account, post, env, fetchImpl);
        next.assetId = asset.id;
        status = asset.status;
      }
      if (status === 'failed') return handOver('Buffer no pudo leer el video.');
      if (status !== 'ready') return next;

      next.submittedAt = now.toISOString();
      await checkpoint(next);
      try {
        next.remoteId = await createPost(account, post, next.assetId, env, fetchImpl);
      } catch (error) {
        if (!error.rejected) return handOver(`${UNCONFIRMED} (${error.message})`);
        next.submittedAt = null;
        throw error;
      }
      return next;
    }

    const remote = await readPost(next.remoteId, env, fetchImpl);
    if (remote?.status === 'sent') {
      return { ...next, status: 'published', postUrl: remote.externalLink || null };
    }
    if (remote?.status === 'error') {
      return handOver(`TikTok no publicó el video: ${remote.error?.message || 'sin detalle'}`);
    }
    if (elapsed(next.submittedAt) > SEND_TIMEOUT_MS) return handOver(UNCONFIRMED);
    return next;
  } catch (error) {
    // Consultar un post ya creado siempre se puede repetir hasta agotar el tiempo.
    if (next.remoteId) {
      return elapsed(next.submittedAt) > SEND_TIMEOUT_MS ? handOver(UNCONFIRMED) : { ...next, error: error.message };
    }
    if (error.retryable) return { ...next, error: error.message };
    return handOver(error.message || String(error));
  }
}
