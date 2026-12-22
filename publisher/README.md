# Social Dashboard Publisher (Cloudflare Workers + MCP)

Módulo ligero para **programar y autopublicar en Facebook, Instagram y TikTok (videos, mediante Buffer) a cualquier hora** —con entrega asistida para lo que TikTok no recibe automáticamente— desde la pestaña **Programador** del dashboard o desde cualquier IA (Gemini, ChatGPT/Codex, Claude) mediante MCP.

## Por qué corre en el plan gratis de Cloudflare ($0/mes)

- **Cloudflare Worker + Cron (`* * * * *`)**: revisa cada minuto qué publicaciones ya llegaron a su hora y ejecuta la publicación con una máquina de estados de 2 pasos (sin esperar en bucle mientras Instagram procesa un Reel, manteniendo el CPU en ~1–3 ms por ejecución). Los videos de TikTok (`tt`) se publican mediante Buffer si la cuenta está conectada; en modo asistido, deja el paquete en estado `awaiting_manual` (`ttStatus: "ready"`) listo para descarga y publicación en PC o móvil.
- **Cloudflare D1 (SQLite)**: almacena la cola de publicaciones y los **Long-Lived Page Access Tokens** cifrados con AES-GCM.
- **Cloudflare R2**: aloja temporalmente imágenes y videos (hasta **300 MB** mediante subida multiparte por bloques de 25 MB para archivos >50 MB) con URLs HTTPS firmadas (sin hacer público el bucket), admite descarga directa con `?download=1` y elimina el archivo automáticamente cuando todas las redes concluyen o al cancelarse.

## Despliegue en Cloudflare (una sola vez)

Desde `publisher/worker/`:

```sh
# 1. Iniciar sesión en tu cuenta de Cloudflare
npx wrangler login

# 2. Crear la base D1 y copiar el database_id en wrangler.toml
npx wrangler d1 create social-dashboard-publisher

# 3. Aplicar el esquema
npx wrangler d1 execute social-dashboard-publisher --remote --file=schema.sql

# 4. Crear el bucket R2 para media temporal
npx wrangler r2 bucket create social-dashboard-media

# 5. Guardar los secretos (nunca escribirlos en wrangler.toml ni en Git)
npx wrangler secret put API_KEY
npx wrangler secret put TOKEN_ENCRYPTION_KEY
npx wrangler secret put META_APP_ID
npx wrangler secret put META_APP_SECRET

# 6. Publicar el Worker
npx wrangler deploy
```

> **Permisos de Meta necesarios** (además de los de analítica): `pages_manage_posts` e `instagram_content_publish`. Para páginas que administras con tu propia app en **Standard Access**, no se requiere App Review.

## Publicar videos en TikTok automáticamente ($0 con Buffer Free)

TikTok no aprueba aplicaciones internas de agencia para publicar directo, así que el Worker entrega el video a [Buffer](https://buffer.com). El plan gratuito incluye API y tres cuentas.

1. Conecta cada cuenta de TikTok en Buffer con publicación automática y crea una API Key en su configuración.
2. Si la base D1 ya existía, aplica la migración **antes** de desplegar. Después guarda la clave y publica el Worker, desde `publisher/worker/`:

```sh
npx wrangler d1 execute social-dashboard-publisher --remote --file=migrations/003_tiktok_buffer.sql
npx wrangler secret put BUFFER_API_KEY
npx wrangler deploy
```

3. En el Programador, abre la página del cliente y usa **Conectar TikTok automático** (o `connect_tiktok_channel` en el MCP).

El Cron importa el video en Buffer desde el enlace firmado de R2, crea el post para publicarlo de inmediato y consulta el resultado cada minuto. Límites: formatos `video` y `reel`, y 2,200 caracteres de texto. Si algo falla, la pieza pasa a entrega asistida con el motivo. Cuando no se puede confirmar si Buffer recibió el video, el Worker no lo vuelve a crear: revisa el perfil antes de reintentar.

## Conectar la IA mediante MCP (Gemini / Codex / Claude)

El servidor MCP en `publisher/mcp/server.mjs` no tiene dependencias externas (solo Node.js 20+). Regístralo en tu cliente MCP:

```json
{
  "mcpServers": {
    "social-publisher": {
      "command": "node",
      "args": ["/RUTA/ABSOLUTA/social-dashboard/publisher/mcp/server.mjs"],
      "env": {
        "PUBLISHER_API_URL": "https://social-dashboard-publisher.<tu-subdominio>.workers.dev",
        "PUBLISHER_API_KEY": "<TU_API_KEY>",
        "PUBLISHER_DEFAULT_TIMEZONE": "America/Hermosillo"
      }
    }
  }
}
```

También puede usarse por CLI rápida:

```sh
PUBLISHER_API_URL="https://..." PUBLISHER_API_KEY="..." \
  node publisher/mcp/server.mjs --cli list_accounts '{}'
```

## Contrato HTTP del Worker (usado por el Dashboard y el MCP)

Todas las rutas `/api/*` requieren `Authorization: Bearer <API_KEY>`.

| Método y ruta | Descripción |
| --- | --- |
| `GET /health` | Estado público del Worker (sin autenticación). |
| `GET /media/:key?exp=&sig=[&download=1]` | Proxy HTTPS firmado de R2 para que Meta o el usuario (con `download=1`) descarguen la media. |
| `GET /api/accounts` | Lista páginas conectadas (nunca devuelve tokens). |
| `POST /api/accounts/connect` | Recibe `{ userAccessToken }` (intercambia a Long-Lived Page Tokens) o `{ pageId, pageName, pageAccessToken, igUserId?, igUsername? }`. |
| `DELETE /api/accounts/:pageId` | Desconecta una cuenta del Worker. |
| `GET /api/tiktok/channels` | Lista las cuentas de TikTok conectadas en Buffer. |
| `PUT /api/accounts/:pageId/tiktok` | Enlaza la página con `{ channelId }` de Buffer, o vuelve al modo asistido con `{ channelId: null }`. |
| `POST /api/media` | Sube imagen/video de hasta 50 MB (`multipart/form-data` con campo `file` o cuerpo binario + `Content-Type` y `X-Filename`). Devuelve `{ key, url, contentType, sizeBytes, expiresAt }`. |
| `POST/PUT/DELETE /api/media/multipart/{start,part,complete,abort}` | Subida multiparte directa a R2 por bloques (hasta 300 MB) para videos largos sin rebasar el límite de 100 MB por petición del plan Free. |
| `GET /api/posts?pageId=&status=&limit=` | Lista la cola programada ordenada por `scheduled_at DESC`. |
| `POST /api/posts` | Agenda una publicación (`pageId`, `platforms` con `fb`/`ig`/`tt`, `mediaType`, `caption`, `mediaUrls`, `r2Keys`, `scheduledAt`, `timezone`, `autoPublish`, `createdBy`). |
| `PATCH /api/posts/:id` | Edita caption, fecha/hora, redes, aprobación o reintenta una fallida. Con `status: "scheduled"` y `retryTikTok: true` reenvía a TikTok una pieza en `ready`. |
| `DELETE /api/posts/:id` | Cancela (o borra con `?hard=1`) y limpia archivos R2. |
| `POST /api/posts/:id/publish-now` | Ejecuta publicación inmediata en Meta y TikTok automático (o avanza un paso del procesamiento). En modo asistido marca TikTok como `ready`. |
| `POST /api/posts/:id/tiktok-done` | Marca la entrega asistida de TikTok como `published` (`postUrl` opcional), recalcula el estado global y limpia R2 cuando todas las redes concluyeron. |
| `POST /api/cron/run` | Ejecuta manualmente un ciclo del scheduler. |
