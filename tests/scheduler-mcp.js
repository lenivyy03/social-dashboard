const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function mp4Box(type, sizeType = 'standard', payload = Buffer.alloc(0)) {
  const header = Buffer.alloc(sizeType === 'large' ? 16 : 8);
  const length = header.length + payload.length;
  header.writeUInt32BE(sizeType === 'eof' ? 0 : sizeType === 'large' ? 1 : length);
  header.write(type, 4, 4, 'ascii');
  if (sizeType === 'large') header.writeBigUInt64BE(BigInt(length), 8);
  return Buffer.concat([header, payload]);
}

async function testFaststart(mcp) {
  const ftyp = mp4Box('ftyp');
  const moov = mp4Box('moov', 'standard', Buffer.from('metadata'));
  const mdat = mp4Box('mdat', 'standard', Buffer.from('frames'));
  const late = Buffer.concat([ftyp, mdat, moov]);
  const fast = Buffer.concat([ftyp, moov, mdat]);
  assert.equal(mcp.mp4BoxOrder(late), 'late-moov');
  assert.equal(mcp.mp4BoxOrder(fast), 'faststart');
  assert.equal(mcp.mp4BoxOrder(Buffer.concat([mp4Box('mdat', 'large', moov), mp4Box('moov', 'eof', mdat)])), 'late-moov');
  assert.equal(mcp.mp4BoxOrder(Buffer.concat([moov, mp4Box('mdat', 'eof')])), 'faststart');
  assert.equal(mcp.mp4BoxOrder(mp4Box('mdat', 'eof', moov)), null);
  assert.equal(mcp.mp4BoxOrder(Buffer.concat([mdat, moov.subarray(0, 7)])), null);
  const oversized = mp4Box('mdat', 'large');
  oversized.writeBigUInt64BE(2n ** 63n, 8);
  assert.equal(mcp.mp4BoxOrder(oversized), null);

  const warnings = [];
  const originalError = console.error;
  console.error = message => warnings.push(message);
  try {
    for (const [scenario, filename] of [
      ['success', 'original.MOV'], ['multipart', 'original.m4v'], ['missing', 'original.mp4'],
      ['failure', 'original.mp4'], ['invalid', 'original.mp4'], ['empty', 'original.mp4'],
      ['upload failed', 'original.MP4'], ['skip', 'original.mp4']
    ]) {
      const original = scenario === 'skip' ? fast : late;
      const resolved = path.resolve(filename);
      const contentType = filename.endsWith('.MOV') ? 'video/quicktime' : 'video/mp4';
      let output;
      const uploadedParts = [];
      const client = mcp.createPublisherClient({
        apiUrl: 'https://worker.test',
        apiKey: 'test-key',
        singleUploadLimit: scenario === 'multipart' ? 1 : 1024,
        multipartChunkSize: 12,
        readFileImpl: async local => {
          assert.equal(local, resolved);
          return original;
        },
        execFileImpl: async (command, args) => {
          assert.equal(command, 'ffmpeg');
          assert.deepEqual(args.slice(args.indexOf('-i'), args.indexOf('-i') + 2), ['-i', resolved]);
          assert.deepEqual(args.slice(args.indexOf('-c'), args.indexOf('-c') + 4), ['-c', 'copy', '-movflags', '+faststart']);
          assert.equal(args[args.indexOf('-f') + 1], contentType === 'video/quicktime' ? 'mov' : 'mp4');
          output = args.at(-1);
          if (scenario === 'missing') throw Object.assign(new Error('missing'), { code: 'ENOENT' });
          await fs.writeFile(output, scenario === 'invalid' ? late : scenario === 'empty' ? Buffer.alloc(0) : fast);
          if (scenario === 'failure') throw new Error('failed after creating output');
        },
        fetchImpl: async (url, options) => {
          const route = new URL(url).pathname;
          if (route === '/api/media/multipart/start') {
            assert.deepEqual(JSON.parse(options.body), { filename, contentType, sizeBytes: fast.length });
            return Response.json({ key: 'key', uploadId: 'upload' });
          }
          if (route === '/api/media/multipart/part') {
            uploadedParts.push(options.body);
            return Response.json({ etag: 'etag' });
          }
          if (route === '/api/media/multipart/complete') {
            assert.deepEqual(Buffer.concat(uploadedParts), fast);
            return Response.json({ key: 'key' });
          }
          assert.equal(route, '/api/media');
          assert.equal(options.headers['X-Filename'], filename);
          assert.equal(options.headers['Content-Type'], contentType);
          assert.deepEqual(options.body, ['success', 'upload failed', 'skip'].includes(scenario) ? fast : original);
          return scenario === 'upload failed'
            ? Response.json({ error: 'Upload failed' }, { status: 500 })
            : Response.json({ key: 'key' });
        }
      });
      if (scenario === 'upload failed') await assert.rejects(client.uploadLocalFile(resolved), /Upload failed/);
      else assert.equal((await client.uploadLocalFile(resolved)).key, 'key');
      if (scenario === 'skip') assert.equal(output, undefined);
      else await assert.rejects(fs.stat(path.dirname(output)), { code: 'ENOENT' });
    }
  } finally {
    console.error = originalError;
  }
  assert.equal(warnings.length, 4);
  assert.match(warnings[0], /ffmpeg.*archivo original/);
  assert(warnings.every(warning => warning.startsWith('Faststart:')));
}

(async () => {
  const mcpPath = path.resolve(__dirname, '../publisher/mcp/server.mjs');
  const mcp = await import(pathToFileURL(mcpPath).href);

  const calls = [];
  const mockFetch = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || 'GET', headers: options.headers || {}, body: options.body });
    if (String(url).endsWith('/api/accounts')) {
      return new Response(JSON.stringify({ accounts: [{ pageId: 'p1', pageName: 'Cliente Demo', igUserId: 'ig1' }] }), { status: 200 });
    }
    if (String(url).endsWith('/api/media')) {
      return new Response(JSON.stringify({ key: 'uploads/1-demo.jpg', url: 'https://worker.test/media/uploads%2F1-demo.jpg?exp=999&sig=abc' }), { status: 201 });
    }
    if (String(url).endsWith('/api/posts') && options.method === 'POST') {
      const payload = JSON.parse(options.body);
      return new Response(JSON.stringify({ post: { id: 'post_1', status: 'scheduled', ...payload } }), { status: 201 });
    }
    if (String(url).includes('/api/posts?pageId=p1')) {
      return new Response(JSON.stringify({ posts: [{ id: 'post_1', status: 'scheduled' }] }), { status: 200 });
    }
    if (String(url).endsWith('/api/posts/post_1/tiktok-done') && options.method === 'POST') {
      return new Response(JSON.stringify({ post: { id: 'post_1', status: 'published', ttStatus: 'published' } }), { status: 200 });
    }
    if (String(url).endsWith('/api/tiktok/channels')) {
      return Response.json({ channels: [{ id: 'canal-1', username: 'demo', available: true }] });
    }
    if (String(url).endsWith('/api/accounts/p1/tiktok') && options.method === 'PUT') {
      return Response.json({ pageId: 'p1', ttChannelId: JSON.parse(options.body).channelId });
    }
    if (String(url).endsWith('/api/posts/post_1') && options.method === 'DELETE') {
      return new Response(JSON.stringify({ ok: true, id: 'post_1', status: 'cancelled' }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: 'Ruta inesperada' }), { status: 404 });
  };

  const client = mcp.createPublisherClient({
    apiUrl: 'https://worker.test',
    apiKey: 'secret-key',
    fetchImpl: mockFetch,
    readFileImpl: async () => Buffer.from([0xff, 0xd8, 0xff])
  });
  const handle = mcp.createMcpHandler(client);

  // Handshake MCP estándar
  const init = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  assert.equal(init.result.serverInfo.name, 'social-dashboard-publisher');

  const list = await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.equal(list.result.tools.length, 9);
  const scheduleTool = list.result.tools.find(tool => tool.name === 'schedule_post');
  assert(scheduleTool.inputSchema.properties.mediaType.enum.includes('story_image'));
  assert(scheduleTool.inputSchema.properties.mediaType.enum.includes('story_video'));
  assert(list.result.tools.some(t => t.name === 'mark_tiktok_published'));

  // Notificación sin id devuelve null
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);

  // schedule_post con archivo local sube a /api/media y programa en /api/posts
  const scheduled = await handle({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: {
      name: 'schedule_post',
      arguments: {
        pageId: 'p1',
        platforms: ['fb', 'ig'],
        mediaType: 'story_image',
        scheduledAt: '2026-12-08 17:30',
        localFiles: ['/tmp/promo.jpg']
      }
    }
  });
  assert.equal(scheduled.result.isError, false);
  assert.equal(scheduled.result.structuredContent.post.mediaType, 'story_image');
  assert.equal(scheduled.result.structuredContent.post.autoPublish, true);
  assert.equal(scheduled.result.structuredContent.post.r2Keys[0], 'uploads/1-demo.jpg');
  assert.equal(calls[0].headers['Content-Type'], 'image/jpeg');
  assert.equal(calls[0].headers.Authorization, 'Bearer secret-key');

  // list_scheduled_posts y cancel_scheduled_post
  const listed = await handle({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'list_scheduled_posts', arguments: { pageId: 'p1' } }
  });
  assert.equal(listed.result.structuredContent.posts.length, 1);

  const cancelled = await handle({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: { name: 'cancel_scheduled_post', arguments: { postId: 'post_1' } }
  });
  assert.equal(cancelled.result.structuredContent.status, 'cancelled');

  // Archivo con extensión inválida devuelve isError: true sin romper el servidor
  const badExt = await handle({
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: {
      name: 'schedule_post',
      arguments: { pageId: 'p1', platforms: ['fb'], scheduledAt: '2026-12-08 17:30', localFiles: ['/tmp/doc.pdf'] }
    }
  });
  assert.equal(badExt.result.isError, true);

  const ttDone = await handle({
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/call',
    params: { name: 'mark_tiktok_published', arguments: { postId: 'post_1' } }
  });
  assert.equal(ttDone.result.isError, false);
  assert.equal(ttDone.result.structuredContent.post.ttStatus, 'published');

  const callTool = async (name, args) => (await handle({
    jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name, arguments: args }
  })).result;
  assert.equal((await callTool('list_tiktok_channels', {})).structuredContent.channels[0].id, 'canal-1');
  for (const channelId of ['canal-1', null]) {
    assert.equal((await callTool('connect_tiktok_channel', { pageId: 'p1', channelId })).structuredContent.ttChannelId, channelId);
  }
  assert.equal((await callTool('connect_tiktok_channel', { pageId: 'p1' })).isError, true);

  await testFaststart(mcp);

  console.log('Scheduler MCP test OK: JSON-RPC 2.0, subida local con faststart, TikTok asistido y automático, y programación directa.');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
