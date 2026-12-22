#!/usr/bin/env node
// Servidor MCP (stdio JSON-RPC 2.0) sin dependencias externas para programar y publicar
// en Facebook, Instagram y TikTok a través del Cloudflare Worker de Social Dashboard.
//
// Variables de entorno requeridas:
//   PUBLISHER_API_URL          Ej. https://social-dashboard-publisher.tu-subdominio.workers.dev
//   PUBLISHER_API_KEY          Clave secreta configurada en Cloudflare Secrets
//   PUBLISHER_DEFAULT_TIMEZONE Opcional (default: America/Hermosillo)

import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const runFFmpeg = promisify(execFile);

function loadDefaultEnvFile(envFilePath = path.join(os.homedir(), '.social-dashboard-publisher.env')) {
  const loaded = {};
  try {
    const raw = readFileSync(envFilePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      loaded[key] = val;
    }
  } catch {
    // Archivo opcional; si no existe, se usan variables de entorno o config explícita.
  }
  return loaded;
}

const SERVER_INFO = {
  name: 'social-dashboard-publisher',
  version: '1.0.0'
};

const PROTOCOL_VERSION = '2024-11-05';

export const TOOLS = [
  {
    name: 'list_accounts',
    description: 'Lista las cuentas conectadas en el programador de Cloudflare. ttAutomatic indica si sus videos se publican solos en TikTok; ttUsername es la cuenta de TikTok enlazada.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: 'schedule_post',
    description: 'Programa una publicación para Facebook, Instagram y/o TikTok en cualquier fecha y hora. Si se pasan archivos locales (localFiles), los sube automáticamente a Cloudflare R2 antes de agendar. Facebook e Instagram se autopublican. TikTok también se autopublica con formato video o reel cuando la cuenta tiene ttAutomatic en list_accounts; con imágenes, carruseles u otras cuentas queda listo con enlace descargable para publicar a mano.',
    inputSchema: {
      type: 'object',
      properties: {
        pageId: { type: 'string', description: 'ID de la página de Facebook conectada (usa list_accounts para consultarlo).' },
        platforms: {
          type: 'array',
          items: { type: 'string', enum: ['fb', 'ig', 'tt'] },
          description: 'Redes destino: combinaciones de "fb", "ig" y "tt" (TikTok).'
        },
        mediaType: {
          type: 'string',
          enum: ['text', 'image', 'carousel', 'video', 'reel', 'story_image', 'story_video'],
          description: 'Si se omite, se infiere según los archivos. Para historias indica story_image o story_video, un archivo y destino Facebook y/o Instagram Business.'
        },
        caption: { type: 'string', description: 'Texto o descripción de la publicación. Omite este campo para historias e integra el texto en el archivo.' },
        scheduledAt: {
          type: 'string',
          description: 'Fecha y hora de publicación (ISO con zona horaria, ej. 2026-12-05T18:00:00-07:00, o local en Hermosillo: 2026-12-05 18:00).'
        },
        timezone: { type: 'string', description: 'Zona horaria IANA. Default: America/Hermosillo.' },
        localFiles: {
          type: 'array',
          items: { type: 'string' },
          description: 'Rutas absolutas locales de imágenes o videos para subir automáticamente a R2.'
        },
        mediaUrls: {
          type: 'array',
          items: { type: 'string' },
          description: 'URLs públicas HTTPS ya alojadas (alternativa a localFiles).'
        },
        autoPublish: {
          type: 'boolean',
          description: 'true (default) para autopublicar en la fecha exacta; false para dejar en borrador.'
        }
      },
      required: ['pageId', 'platforms', 'scheduledAt'],
      additionalProperties: false
    }
  },
  {
    name: 'list_scheduled_posts',
    description: 'Consulta la cola de publicaciones programadas, en proceso, publicadas o fallidas.',
    inputSchema: {
      type: 'object',
      properties: {
        pageId: { type: 'string', description: 'Filtrar por página (opcional).' },
        status: {
          type: 'string',
          enum: ['draft', 'scheduled', 'processing', 'awaiting_manual', 'published', 'partial', 'failed', 'cancelled'],
          description: 'Filtrar por estado (opcional).'
        },
        limit: { type: 'number', description: 'Cantidad máxima de resultados (1-200).' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'update_scheduled_post',
    description: 'Modifica caption, horario, redes o aprueba/reintenta una publicación existente que aún no se publica.',
    inputSchema: {
      type: 'object',
      properties: {
        postId: { type: 'string', description: 'ID de la publicación en la cola.' },
        caption: { type: 'string' },
        scheduledAt: { type: 'string' },
        timezone: { type: 'string' },
        platforms: { type: 'array', items: { type: 'string', enum: ['fb', 'ig', 'tt'] } },
        approved: { type: 'boolean' },
        retryTikTok: {
          type: 'boolean',
          description: 'true, con approved: true y status: "scheduled", envía a TikTok un video en estado ready. Confirma antes que no se haya subido a mano para no duplicarlo.'
        },
        status: { type: 'string', enum: ['draft', 'scheduled'] }
      },
      required: ['postId'],
      additionalProperties: false
    }
  },
  {
    name: 'cancel_scheduled_post',
    description: 'Cancela una publicación programada y elimina sus archivos temporales de R2.',
    inputSchema: {
      type: 'object',
      properties: {
        postId: { type: 'string', description: 'ID de la publicación a cancelar.' },
        hardDelete: { type: 'boolean', description: 'true para borrar también del historial.' }
      },
      required: ['postId'],
      additionalProperties: false
    }
  },
  {
    name: 'publish_post_now',
    description: 'Dispara de inmediato la publicación o el siguiente paso de procesamiento en Facebook, Instagram y TikTok automático.',
    inputSchema: {
      type: 'object',
      properties: {
        postId: { type: 'string', description: 'ID de la publicación a publicar ahora.' }
      },
      required: ['postId'],
      additionalProperties: false
    }
  },
  {
    name: 'list_tiktok_channels',
    description: 'Lista las cuentas de TikTok conectadas en Buffer que se pueden enlazar con una página.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'connect_tiktok_channel',
    description: 'Enlaza una página con su cuenta de TikTok en Buffer para publicar videos automáticamente, o la desconecta.',
    inputSchema: {
      type: 'object',
      properties: {
        pageId: { type: 'string', description: 'ID de la página de Facebook del cliente.' },
        channelId: { type: ['string', 'null'], description: 'ID de list_tiktok_channels, o null para volver al modo asistido.' }
      },
      required: ['pageId', 'channelId'],
      additionalProperties: false
    }
  },
  {
    name: 'mark_tiktok_published',
    description: 'Marca como publicado en TikTok un post asistido y elimina el archivo temporal de R2 cuando todas las redes estén completas.',
    inputSchema: {
      type: 'object',
      properties: {
        postId: { type: 'string', description: 'ID de la publicación en la cola.' },
        postUrl: { type: 'string', description: 'URL HTTPS del video publicado en TikTok (opcional).' }
      },
      required: ['postId'],
      additionalProperties: false
    }
  }
];

export function mimeTypeFromPath(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  const map = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.m4v': 'video/mp4'
  };
  return map[ext] || 'application/octet-stream';
}

export function mp4BoxOrder(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let moov = null;
  let mdat = null;
  for (let offset = 0; offset < view.byteLength;) {
    const remaining = view.byteLength - offset;
    if (remaining < 8) return null;
    let size = view.getUint32(offset);
    let headerSize = 8;
    if (size === 1) {
      headerSize = 16;
      if (remaining < headerSize) return null;
      const largeSize = view.getBigUint64(offset + 8);
      if (largeSize > BigInt(remaining)) return null;
      size = Number(largeSize);
    } else if (size === 0) {
      size = remaining;
    }
    if (size < headerSize || size > remaining) return null;
    const type = view.getUint32(offset + 4);
    if (type === 0x6d6f6f76) moov ??= offset;
    if (type === 0x6d646174) mdat ??= offset;
    if (moov !== null && mdat !== null) return moov < mdat ? 'faststart' : 'late-moov';
    offset += size;
  }
  return null;
}

async function optimizeMp4(filePath, originalBytes, execFileImpl) {
  const extension = path.extname(filePath).toLowerCase();
  if (!['.mp4', '.mov', '.m4v'].includes(extension) || mp4BoxOrder(originalBytes) !== 'late-moov') {
    return originalBytes;
  }

  let tempDir;
  try {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'publisher-faststart-'));
    const output = path.join(tempDir, `optimized${extension}`);
    await execFileImpl('ffmpeg', [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', filePath,
      '-map', '0', '-c', 'copy', '-movflags', '+faststart', '-f', extension === '.mov' ? 'mov' : 'mp4', output
    ]);
    const optimized = await fs.readFile(output);
    if (!optimized.length || mp4BoxOrder(optimized) !== 'faststart') {
      throw new Error('El remux no colocó moov antes de mdat.');
    }
    return optimized;
  } catch (error) {
    const reason = error.code === 'ENOENT' ? 'ffmpeg o su salida no está disponible' : 'falló el remux o su validación';
    console.error(`Faststart: ${reason}. Se subirá el archivo original.`);
    return originalBytes;
  } finally {
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true });
  }
}

export function createPublisherClient(config = {}) {
  const fileEnv = (config.apiUrl && config.apiKey) ? {} : loadDefaultEnvFile(config.envFilePath);
  const baseUrl = String(config.apiUrl || process.env.PUBLISHER_API_URL || fileEnv.PUBLISHER_API_URL || '').replace(/\/+$/, '');
  const apiKey = String(config.apiKey || process.env.PUBLISHER_API_KEY || fileEnv.PUBLISHER_API_KEY || '');
  const defaultTimezone = String(config.defaultTimezone || process.env.PUBLISHER_DEFAULT_TIMEZONE || fileEnv.PUBLISHER_DEFAULT_TIMEZONE || 'America/Hermosillo');
  const fetchImpl = config.fetchImpl || fetch;
  const readFileImpl = config.readFileImpl || fs.readFile;
  const execFileImpl = config.execFileImpl || runFFmpeg;

  function ensureConfig() {
    if (!baseUrl) throw new Error('Falta PUBLISHER_API_URL (URL de tu Cloudflare Worker).');
    if (!apiKey) throw new Error('Falta PUBLISHER_API_KEY.');
  }

  async function request(pathname, options = {}) {
    ensureConfig();
    const headers = {
      Authorization: `Bearer ${apiKey}`,
      ...(options.headers || {})
    };
    const res = await fetchImpl(`${baseUrl}${pathname}`, { ...options, headers });
    const text = await res.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
    if (!res.ok) {
      throw new Error(data.error || `Error HTTP ${res.status} del Worker.`);
    }
    return data;
  }

  const singleUploadLimit = Number(config.singleUploadLimit || 50 * 1024 * 1024);
  const multipartChunkSize = Number(config.multipartChunkSize || 25 * 1024 * 1024);

  async function uploadLocalFile(filePath) {
    ensureConfig();
    const resolved = path.resolve(filePath);
    const contentType = mimeTypeFromPath(resolved);
    const filename = path.basename(resolved);
    if (!/^(image|video)\//i.test(contentType)) {
      throw new Error(`Extensión no soportada para publicación: ${filename}. Usa jpg, png, webp, mp4 o mov.`);
    }
    const bytes = await optimizeMp4(resolved, await readFileImpl(resolved), execFileImpl);
    if (bytes.byteLength <= singleUploadLimit) {
      return request('/api/media', {
        method: 'POST',
        headers: {
          'Content-Type': contentType,
          'X-Filename': filename
        },
        body: bytes
      });
    }
    // Archivos >50 MB (hasta 300 MB): subida automática por partes a R2
    const started = await request('/api/media/multipart/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename, contentType, sizeBytes: bytes.byteLength })
    });
    const parts = [];
    const totalParts = Math.ceil(bytes.byteLength / multipartChunkSize);
    try {
      for (let partNumber = 1; partNumber <= totalParts; partNumber++) {
        const start = (partNumber - 1) * multipartChunkSize;
        const chunk = bytes.subarray(start, Math.min(bytes.byteLength, start + multipartChunkSize));
        const uploaded = await request(
          `/api/media/multipart/part?key=${encodeURIComponent(started.key)}&uploadId=${encodeURIComponent(started.uploadId)}&partNumber=${partNumber}`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: chunk
          }
        );
        parts.push({ partNumber: uploaded.partNumber ?? partNumber, etag: uploaded.etag });
      }
      return await request('/api/media/multipart/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: started.key,
          uploadId: started.uploadId,
          parts,
          contentType,
          sizeBytes: bytes.byteLength
        })
      });
    } catch (err) {
      await request(
        `/api/media/multipart/abort?key=${encodeURIComponent(started.key)}&uploadId=${encodeURIComponent(started.uploadId)}`,
        { method: 'DELETE' }
      ).catch(() => {});
      throw err;
    }
  }

  async function callTool(name, args = {}) {
    if (name === 'list_accounts') {
      return request('/api/accounts', { method: 'GET' });
    }
    if (name === 'schedule_post') {
      const mediaUrls = Array.isArray(args.mediaUrls) ? [...args.mediaUrls] : [];
      const localFiles = Array.isArray(args.localFiles) ? args.localFiles : [];
      const r2Keys = [];
      if (args.mediaType === 'story_image' || args.mediaType === 'story_video') {
        if (localFiles.length + mediaUrls.length !== 1) throw new Error('Una historia requiere un solo archivo o URL HTTPS.');
        if (args.platforms?.includes('tt')) throw new Error('Selecciona Facebook o Instagram para programar una historia.');
        if (String(args.caption || '').trim()) throw new Error('Para una historia, integra el texto en la imagen o el video.');
        if (localFiles.length) {
          const mime = mimeTypeFromPath(localFiles[0]);
          const validMedia = args.mediaType === 'story_video' ? mime.startsWith('video/') : mime.startsWith('image/');
          if (!validMedia) throw new Error('El tipo de archivo no corresponde al formato de la historia.');
          if (args.mediaType === 'story_image' && args.platforms?.includes('ig') && mime !== 'image/jpeg') {
            throw new Error('Usa una imagen JPEG para la historia de Instagram.');
          }
        }
      }
      for (const filePath of localFiles) {
        const uploaded = await uploadLocalFile(filePath);
        mediaUrls.push(uploaded.url);
        if (uploaded.key) r2Keys.push(uploaded.key);
      }
      return request('/api/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pageId: args.pageId,
          platforms: args.platforms,
          mediaType: args.mediaType,
          caption: args.caption || '',
          mediaUrls,
          r2Keys,
          scheduledAt: args.scheduledAt,
          timezone: args.timezone || defaultTimezone,
          autoPublish: args.autoPublish === undefined ? true : Boolean(args.autoPublish),
          createdBy: 'ai'
        })
      });
    }
    if (name === 'list_scheduled_posts') {
      const params = new URLSearchParams();
      if (args.pageId) params.set('pageId', args.pageId);
      if (args.status) params.set('status', args.status);
      if (args.limit) params.set('limit', String(args.limit));
      const qs = params.toString();
      return request(`/api/posts${qs ? `?${qs}` : ''}`, { method: 'GET' });
    }
    if (name === 'update_scheduled_post') {
      const { postId, ...patch } = args;
      if (!postId) throw new Error('Falta postId.');
      return request(`/api/posts/${encodeURIComponent(postId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
    }
    if (name === 'cancel_scheduled_post') {
      if (!args.postId) throw new Error('Falta postId.');
      const suffix = args.hardDelete ? '?hard=1' : '';
      return request(`/api/posts/${encodeURIComponent(args.postId)}${suffix}`, { method: 'DELETE' });
    }
    if (name === 'publish_post_now') {
      if (!args.postId) throw new Error('Falta postId.');
      return request(`/api/posts/${encodeURIComponent(args.postId)}/publish-now`, { method: 'POST' });
    }
    if (name === 'list_tiktok_channels') {
      return request('/api/tiktok/channels', { method: 'GET' });
    }
    if (name === 'connect_tiktok_channel') {
      if (!args.pageId) throw new Error('Falta pageId.');
      if (args.channelId === undefined) throw new Error('Falta channelId (o null para desconectar).');
      return request(`/api/accounts/${encodeURIComponent(args.pageId)}/tiktok`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channelId: args.channelId })
      });
    }
    if (name === 'mark_tiktok_published') {
      if (!args.postId) throw new Error('Falta postId.');
      return request(`/api/posts/${encodeURIComponent(args.postId)}/tiktok-done`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(args.postUrl ? { postUrl: args.postUrl } : {})
      });
    }
    throw new Error(`Herramienta desconocida: ${name}`);
  }

  return { request, uploadLocalFile, callTool };
}

export function createMcpHandler(client) {
  return async function handleMessage(message) {
    if (!message || typeof message !== 'object') return null;
    const { id, method, params } = message;

    // Las notificaciones no llevan id y no esperan respuesta
    if (id === undefined || id === null) return null;

    try {
      if (method === 'initialize') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: SERVER_INFO
          }
        };
      }
      if (method === 'ping') {
        return { jsonrpc: '2.0', id, result: {} };
      }
      if (method === 'tools/list') {
        return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
      }
      if (method === 'tools/call') {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};
        try {
          const data = await client.callTool(toolName, toolArgs);
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
              structuredContent: data,
              isError: false
            }
          };
        } catch (toolError) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: `Error: ${toolError.message}` }],
              isError: true
            }
          };
        }
      }
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Método no soportado: ${method}` }
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: err.message || 'Error interno MCP' }
      };
    }
  };
}

// Modo ejecutable: stdio MCP o CLI rápido (`node server.mjs --cli list_accounts '{}'`)
async function main() {
  const client = createPublisherClient();
  const cliIndex = process.argv.indexOf('--cli');
  if (cliIndex !== -1) {
    const toolName = process.argv[cliIndex + 1];
    const rawArgs = process.argv[cliIndex + 2] || '{}';
    if (!toolName) {
      console.error('Uso: node publisher/mcp/server.mjs --cli <toolName> \'<jsonArgs>\'');
      process.exit(1);
    }
    const result = await client.callTool(toolName, JSON.parse(rawArgs));
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return;
  }

  const handleMessage = createMcpHandler(client);
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async line => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const msg = JSON.parse(trimmed);
      const reply = await handleMessage(msg);
      if (reply) process.stdout.write(JSON.stringify(reply) + '\n');
    } catch (err) {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: `JSON inválido: ${err.message}` }
      }) + '\n');
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch(err => {
    console.error(err.message || err);
    process.exit(1);
  });
}
