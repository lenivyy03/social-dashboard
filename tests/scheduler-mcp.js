const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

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
  assert.equal(list.result.tools.length, 7);
  assert(list.result.tools.some(t => t.name === 'schedule_post'));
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
        caption: 'Hola desde MCP',
        scheduledAt: '2026-12-08 17:30',
        localFiles: ['/tmp/promo.jpg']
      }
    }
  });
  assert.equal(scheduled.result.isError, false);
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

  console.log('Scheduler MCP test OK: JSON-RPC 2.0, subida de archivo local, TikTok asistido y programación directa.');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
