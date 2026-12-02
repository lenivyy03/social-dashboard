# Social Dashboard Publisher (Cloudflare Workers + MCP)

Módulo ligero para **programar y autopublicar en Facebook e Instagram a cualquier hora** desde la pestaña **Programador** del dashboard o desde cualquier IA (Gemini, ChatGPT/Codex, Claude) mediante MCP.

## Por qué corre en el plan gratis de Cloudflare ($0/mes)

- **Cloudflare Worker + Cron (`* * * * *`)**: revisa cada minuto qué publicaciones ya llegaron a su hora y ejecuta la publicación con una máquina de estados de 2 pasos (sin esperar en bucle mientras Instagram procesa un Reel, manteniendo el CPU en ~1–3 ms por ejecución).
- **Cloudflare D1 (SQLite)**: almacena la cola de publicaciones y los **Long-Lived Page Access Tokens** cifrados con AES-GCM.
- **Cloudflare R2**: aloja temporalmente imágenes y videos con URLs HTTPS firmadas (sin hacer público el bucket) y elimina el archivo automáticamente una vez publicado o cancelado.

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
| `GET /media/:key?exp=&sig=` | Proxy HTTPS firmado de R2 para que Meta descargue la media. |
| `GET /api/accounts` | Lista páginas conectadas (nunca devuelve tokens). |
| `POST /api/accounts/connect` | Recibe `{ userAccessToken }` (intercambia a Long-Lived Page Tokens) o `{ pageId, pageName, pageAccessToken, igUserId?, igUsername? }`. |
| `DELETE /api/accounts/:pageId` | Desconecta una cuenta del Worker. |
| `POST /api/media` | Sube imagen/video (`multipart/form-data` con campo `file` o cuerpo binario + `Content-Type` y `X-Filename`). Devuelve `{ key, url, contentType, sizeBytes, expiresAt }`. |
| `GET /api/posts?pageId=&status=&limit=` | Lista la cola programada ordenada por `scheduled_at DESC`. |
| `POST /api/posts` | Agenda una publicación (`pageId`, `platforms`, `mediaType`, `caption`, `mediaUrls`, `r2Keys`, `scheduledAt`, `timezone`, `autoPublish`, `createdBy`). |
| `PATCH /api/posts/:id` | Edita caption, fecha/hora, redes, aprobación o reintenta una fallida. |
| `DELETE /api/posts/:id` | Cancela (o borra con `?hard=1`) y limpia archivos R2. |
| `POST /api/posts/:id/publish-now` | Ejecuta publicación inmediata (o avanza un paso de IG). |
| `POST /api/cron/run` | Ejecuta manualmente un ciclo del scheduler. |
