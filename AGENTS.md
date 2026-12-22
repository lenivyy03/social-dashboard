# Social Dashboard — Contexto del proyecto

## Contexto acumulado y continuidad

Leer [CONTEXTO.md](CONTEXTO.md) para el estado actual, el historial de mejoras,
las verificaciones y los pendientes conocidos (actualizado el 22 de diciembre de 2026).
Al terminar cambios en el proyecto, actualizar ese archivo con lo implementado,
las decisiones nuevas, las verificaciones realizadas y los pendientes que cambien.
Mantener las reglas de este archivo y `CLAUDE.md` coherentes entre sí.

Dashboard de analítica para Meta (Facebook + Instagram) y TikTok Studio construido para Angel Ortega,
social media manager en Hermosillo. Aplicación estática modular, sin build step, con
`index.html` como entrada, JavaScript nativo, Canvas y `xlsx-js-style@1.2.0` por CDN.
Se publica vía GitHub Pages.

## Cómo correrlo
Abrir `index.html` en el navegador. Pide un Access Token de Meta Graph API (se guarda en
localStorage, nunca en el código ni en el repo — nunca hardcodear tokens aquí).

Permisos de Meta necesarios (Graph API Explorer → developers.facebook.com/tools/explorer):
`pages_show_list`, `pages_read_engagement`, `pages_read_user_content`, `read_insights`,
`instagram_basic`, `instagram_manage_insights` (este último es fácil de olvidar — sin él,
Instagram carga captions/likes pero el alcance/guardados quedan en 0 en silencio, sin error).

## Arquitectura
- `assets/css/styles.css` contiene el tema compartido. `assets/js/state.js` define el estado
  y las preferencias locales. `utils.js` concentra formateo y cálculos de analítica.
- En `assets/js/`, `meta-api.js` consulta Meta, `storage.js` administra históricos, caché y
  respaldos, `tiktok.js` importa TikTok Studio, `charts.js` dibuja en Canvas,
  `views.js` contiene las vistas, `reports.js`
  genera reportes y Excel, `laboratory.js` maneja el Laboratorio, `scheduler.js` el
  Programador y `app.js` lo conecta todo.
- `loadPageData(pageId)` carga el mes calendario actual y los tres anteriores. Meta
  devuelve lotes de 50 por red. La carga sigue la paginación dentro de esa ventana en
  segundo plano, enriquece las publicaciones con insights y guarda caché en memoria y
  en IndexedDB. La caché persistente dura dos horas.
- `loadMorePosts(pageId, rango)` amplía el historial en 1, 3, 6, 12 o 24 meses, o recorre
  todo el historial disponible en Meta. Deduplica por ID y conserva el periodo ampliado
  mientras la caché siga vigente.
- `probeMetrics(sampleIds, candidates, token)` — prueba qué métricas responde Meta ANTES
  de pedirlas en bulk. Prueba contra 2-3 posts de muestra (no solo 1) para no perder
  métricas válidas por mala suerte con el primer post. Es seguro agregar candidatas
  especulativas a las listas — si Meta no las reconoce, simplemente se descartan.
- `batchInsights(ids, metrics, token)` — pide insights en bloques de 50 (límite real de
  Meta para batch requests; con 100 posts de golpe la llamada completa fallaba).
- **Comparar Todas** usa hasta 15 publicaciones recientes disponibles por red, desde la
  caché en memoria o mediante consultas ligeras en paralelo. Reporta seguidores por red,
  promedio de interacciones y ER sobre alcance real verificable cuando lo hay. Si solo
  hay seguidores, indica que el ER usa el total actual de la red de cada publicación.

## Almacenamiento y Laboratorio

- El respaldo JSON v2 incluye marcas de pagado, vínculos y rechazos, perfiles, borradores,
  resultados de negocio, datos importados de TikTok y snapshots de seguidores y de
  publicaciones de todas las cuentas. La importación admite v1 y v2 y combina los datos locales. El respaldo
  excluye tokens, la configuración y API Key del Programador, caché de páginas y URLs
  de paginación.
- El Laboratorio guarda buyer personas, objetivos según red y formato, borradores y
  resultados de negocio. El paso 05 y el paquete para Codex resumen los snapshots por
  edad desde la publicación (≤24 h, >24 a 72 h, >72 h a 7 días y >7 días). Se guarda una
  captura por publicación y día UTC cuando se consultan sus métricas. Cada promedio
  usa la última captura de cada publicación en la ventana. La variación se calcula
  para la misma publicación con datos en dos ventanas y base mayor a cero.
  El alcance registrado en el histórico puede incluir impresiones o vistas.
- Una futura integración con Meta Marketing API para gasto y entrega requiere
  `ads_read`, acceso a la cuenta publicitaria consultada como `act_<id>` y usar
  `effective_object_story_id` del creativo, cuando exista, para vincularlo con la
  publicación de Facebook. La tarea sigue pendiente y el marcado de pagado es manual.

## Programador de Facebook, Instagram y TikTok

- `publisher/worker/` atiende el dashboard y `publisher/mcp/server.mjs`. El Worker
  guarda la cola y los tokens de página cifrados en D1, sube media temporal a R2
  (hasta 300 MB con subida multiparte >50 MB) y usa Cron para publicar en Meta y
  continuar el procesamiento de Instagram.
- El Programador usa hora de Hermosillo y admite texto en Facebook, imagen, carrusel,
  video y Reel. Las historias de imagen o video usan un archivo y destino Facebook o
  Instagram Business. Instagram requiere una cuenta Business vinculada. Para
  sincronizar páginas, el token de Meta requiere también `pages_manage_posts` e
  `instagram_content_publish`. El despliegue se describe en `publisher/README.md`.
- **TikTok (`tt`) automático:** los formatos `video` y `reel` se publican mediante la API
  de Buffer (`publisher/worker/src/buffer.js`, secreto `BUFFER_API_KEY`) si la página
  tiene una cuenta enlazada en `accounts.tt_channel_id`. Debe costar $0: se usa Buffer
  Free (3 cuentas de TikTok). TikTok no aprueba apps internas de agencia para publicar
  directo, por eso se usa un intermediario.
- **TikTok asistido (PC y celular):** se usa con imágenes, carruseles, cuentas sin enlazar
  y cuando falla el envío automático. Conserva el archivo en R2 con enlace de descarga
  (`?download=1`), botón para copiar caption y enlace a TikTok Studio hasta confirmar
  con `POST /api/posts/:id/tiktok-done` (o `mark_tiktok_published` en MCP).
- **No duplicar videos en TikTok:** `tt_submitted_at` se guarda antes de crear el post en
  Buffer. Si el resultado es incierto, la pieza pasa a `ready` con un aviso y nunca se
  crea otra vez sola. Una pieza `ready` solo se reenvía con `retryTikTok: true`.
- La conexión vive en `sd_publisher_cfg` dentro de `localStorage`. Los secretos del
  Worker se configuran en Cloudflare. Nunca exportar `LS.publisher` ni tokens en el
  respaldo JSON v2 y nunca guardar credenciales reales en Git.
- Las operaciones de la interfaz quedan ligadas a la página, el token y el montaje
  que las originaron. La cola se actualiza tras cada acción y con **Actualizar cola**.

## Métricas de Meta — historial de depreciaciones (IMPORTANTE, cambia seguido)
Meta mata métricas de insights cada pocos meses sin avisar mucho. Esto YA nos pasó dos
veces en este proyecto:

- **15 nov 2025 / 15 jun 2026**: Facebook mató `post_impressions`, `post_impressions_unique`,
  `post_video_views`. Reemplazo oficial: `post_media_view`.
- **8 ene 2025**: Instagram mató `impressions` a nivel media.
- **15 jun 2026**: el "reach" de Reels de Instagram murió sin reemplazo directo — solo
  queda `plays`. Fotos/álbumes de IG SÍ pueden seguir teniendo `reach` real (probar por
  separado, no asumir que si falla en video falla en foto, y viceversa).
- `post_activity_by_action_type` (guardados de Facebook) es EXPERIMENTAL — no hay doc
  oficial confirmando el nombre exacto. Puede fallar aunque la cuenta sí tenga guardados.

**Regla de oro**: si algo sale en "—" en el dashboard, antes de asumir que es un bug,
abrir el panel "🔍 Diagnóstico de métricas de Meta" en la vista Resumen — ahí se ve
exactamente qué métrica respondió y cuál no. Si Meta vuelve a deprecar algo, se va a
notar ahí primero. Buscar en la web la fecha actual de depreciaciones antes de tocar
nombres de métricas — no confiar en el conocimiento previo del modelo para esto.

## Sistema de "vincular piezas" (FB + IG del mismo contenido)
Un mismo video/post se publica en FB e IG con distinto caption por red — Meta les da IDs
completamente independientes, no hay forma de saber que son la misma pieza desde la API.

- **Mismo día calendario → se vincula automático** (`autoLinkSameDay()`), sin pedir
  confirmación. En la práctica casi nunca falla.
- **1+ día de diferencia → requiere confirmación manual** vía el modal "🔗 Vincular
  piezas" (sugerencias por cercanía de fecha, ±3 días, tú confirmas o rechazas).
- Se guarda en localStorage (`sd_pairs`, `sd_rejected`), persiste entre sesiones.
- Cada par tiene `auto:true/false` para distinguir en la UI qué fue automático vs
  confirmado a mano.
- **No volver a implementar agrupado automático por fecha sin confirmación para
  diferencias de 1+ día** — ya se intentó, era impreciso (ver historial de commits),
  y el usuario específicamente pidió mantener confirmación manual para esos casos.

## Otras decisiones ya tomadas (no revertir sin razón)
- **Pagado vs orgánico**: marcado manual por el usuario (botón 💰/🟢 por post), NO
  detección automática por outliers — el usuario prefirió control total aquí.
- **Exportación a Excel (.xlsx):** Facebook, Instagram, General y Vinculadas.
  La quinta hoja, TikTok, aparece cuando el cliente tiene videos importados.
- **TikTok Studio:** CSV y XLSX se guardan por cliente en `sd_tiktok`. La analítica une los
  videos con Meta al leerlos. Overview se resume por fecha y el ER de TikTok requiere alcance.
- **Tema visual**: neobrutalista tipo "hoja de especificaciones técnicas" — fondo claro,
  bordes negros sólidos, sin border-radius, un solo acento naranja (#ff3d00), tipografía
  Space Grotesk (títulos) + JetBrains Mono (todo lo demás). Colores de marca reales para
  las etiquetas FB (#1877F2) e IG (#E1306C). No usar gradientes ni glassmorphism.
- **Seguidores nuevos de Facebook**: `page_daily_follows` se consulta por año calendario
  en ventanas de hasta 89 días. El selector carga los años anteriores bajo demanda.
- **Seguidores nuevos de Instagram**: `follower_count` se consulta únicamente para los
  últimos 30 días y se presenta siempre como una ventana parcial, nunca como total anual.
  `fetchInstagramFollowerHistory` devuelve `{rows, windowDays: 30}`. No volver a pedir el
  año completo ni a descartar toda la respuesta porque algún día venga vacío.
- **Snapshots de seguidores**: se guarda un snapshot local cada vez que se abre el
  dashboard (`recordSnapshot`). Cada entrada de `sd_snaps` usa
  `{date, fans, igFans, avgEng}`; `igFans` puede faltar en entradas antiguas y debe seguir
  siendo compatible. Esto permite acumular la tendencia anual local de ambas redes.
- **Metodología de Engagement Rate para Análisis y Reporte**: para cada publicación
  orgánica se usa, en orden:
  (1) engagement / alcance guardado en `_reach`; (2) si no hay alcance, engagement / seguidores del
  snapshot local más cercano cuya fecha sea anterior o igual a la publicación (para IG,
  `igFans` y como respaldo `fans`), marcado como estimado; (3) si tampoco existe ese
  snapshot, la publicación se excluye del ranking. Nunca usar seguidores actuales para
  puntuar publicaciones antiguas. El score expresa el percentil dentro de la misma red
  y formato. El campo `_reach` conserva los sustitutos de alcance de la carga histórica
  cuando Meta no devuelve alcance real.

## Clientes que usa el usuario (contexto de negocio, no técnico)
Botas San Felipe del Río, ALS (Ambientes Laborales Saludables), Dra. Laura Quintanar
(radióloga), El Parián, Nissan Gran Auto, Mi Pensión Mi Retiro. Todos en Hermosillo,
Sonora. El usuario usa este dashboard para armar reportes y recomendaciones de contenido
para cada cliente — el botón "📋 Generar Reporte" produce texto para pegar en Codex.ai
y pedir análisis con la skill de social media manager.

## Deploy
GitHub Pages, branch `main`, root. El archivo se llama `index.html` (no otro nombre, o
GitHub Pages no lo sirve en la raíz). Repo: github.com/lenivyy03/social-dashboard (privado).
Las páginas estáticas `terms.html` y `privacy.html` contienen los términos y la política de
privacidad. GitHub Actions comprueba la sintaxis y ejecuta todos los scripts de
`tests/` en push a `main` y en pull requests. Los pasos de verificación local están
en `README.md`. Para comprobar la sintaxis de todos los módulos, incluidas las dos
partes del Publisher:

```sh
for archivo in assets/js/*.js tests/*.js publisher/worker/src/*.js publisher/mcp/*.mjs; do
  node --check "$archivo" || exit 1
done
```
