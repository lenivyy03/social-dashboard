# Social Dashboard — Estado e historial del proyecto

Última actualización: **22 de diciembre de 2026**.
Base revisada: rama `feature/tiktok-buffer`, con la publicación automática de videos en
TikTok mediante Buffer dentro del Programador.

Este archivo reúne el trabajo implementado, las decisiones que deben conservarse y los
pendientes conocidos para retomar el proyecto en otro chat, equipo o agente. El resumen
se basa en los archivos y el historial de Git disponibles; no supone acceso a todas las
conversaciones anteriores ni a los datos privados del navegador.

## Cómo usar este contexto

1. Leer este archivo para entender el estado y la evolución del producto.
2. Leer [AGENTS.md](AGENTS.md) antes de modificar código; contiene las reglas detalladas.
   [CLAUDE.md](CLAUDE.md) conserva el contexto equivalente para Claude Code.
3. Consultar [README.md](README.md) para ejecutar la aplicación y sus verificaciones.
4. Al terminar cambios futuros, actualizar aquí la fecha, el comportamiento implementado,
   las decisiones nuevas, las verificaciones realizadas y los pendientes que cambien.
   Mantener también las reglas de `AGENTS.md` y `CLAUDE.md` coherentes entre sí.

## Producto y uso real

Social Dashboard v5 es un dashboard de analítica de Facebook, Instagram y TikTok para Angel
Ortega, social media manager en Hermosillo, Sonora. Sirve para revisar resultados por
cliente, comparar publicaciones, preparar reportes y planear contenido con evidencia
del histórico de cada cuenta.

Clientes de referencia: Botas San Felipe del Río, ALS (Ambientes Laborales Saludables),
Dra. Laura Quintanar, El Parián, Nissan Gran Auto y Mi Pensión Mi Retiro.

El flujo de trabajo combina consultas a Meta, marcado manual de contenido pagado,
comparaciones, exportación a Excel y textos que se copian a Codex para pedir análisis
o mejorar una pieza. El Laboratorio prepara ese contexto; no ejecuta por sí mismo un
análisis de IA ni publica contenido en las redes.

## Plataforma y archivos

Aplicación estática sin build step: HTML, JavaScript nativo, CSS y gráficas Canvas.
`index.html` es la entrada y debe conservar ese nombre. Excel usa
`xlsx-js-style@1.2.0` por CDN. La versión de Graph API configurada en el código revisado
es `v25.0`; esto describe el repositorio, no verifica cuál sea la versión más reciente.

| Archivo | Responsabilidad |
| --- | --- |
| `index.html` | Entrada, estructura, modales y orden de carga de scripts. |
| `assets/css/styles.css` | Tema y componentes visuales compartidos. |
| `assets/js/state.js` | Estado global, objetivos y preferencias locales. |
| `assets/js/utils.js` | Formatos, periodos, ER, percentiles y referencias históricas. |
| `assets/js/storage.js` | Snapshots, caché IndexedDB e importación/exportación de respaldos. |
| `assets/js/tiktok.js` | Importación de Content, Overview y Seguidores de TikTok Studio. |
| `assets/js/meta-api.js` | Consultas a Meta, paginación, insights, seguidores y vínculos automáticos. |
| `assets/js/charts.js` | Gráficas Canvas y controles de orden. |
| `assets/js/views.js` | Resumen, comparaciones, formatos, análisis y vinculación manual. |
| `assets/js/reports.js` | Reporte de texto v5 y exportación Excel. |
| `assets/js/laboratory.js` | Buyer personas, borradores, resultados y maduración de publicaciones. |
| `assets/js/scheduler.js` | Configuración, sincronización, formulario y cola del Programador. |
| `publisher/worker/` | API HTTP, D1, R2, Cron y publicación en Meta y TikTok (Buffer). |
| `publisher/mcp/server.mjs` | Servidor MCP de publicación para clientes de IA, sin dependencias. |
| `assets/js/app.js` | Inicio, navegación, filtros, token y carga de periodos. |
| `terms.html` / `privacy.html` | Términos y política de privacidad. |
| `tests/` / `.github/workflows/ci.yml` | Regresiones y verificaciones automáticas. |

Los scripts se cargan como archivos clásicos en el orden definido en `index.html` y
comparten estado y funciones globales. No introducir requisitos de compilación sin
una decisión explícita sobre la arquitectura.

## Funcionalidad implementada

### Conexión y carga de publicaciones

- Conexión con un Access Token introducido en el navegador. Los seis permisos necesarios
  están enumerados en `README.md`, `AGENTS.md` y el modal de conexión.
- Carga inicial del mes calendario actual y los tres anteriores. Facebook e Instagram
  arrancan en paralelo y la interfaz puede mostrar datos base antes de completar insights.
- Lotes iniciales de 50 por red, seguimiento de la paginación dentro del periodo y
  deduplicación por ID. Los recorridos tienen límites de seguridad; no suponer que una
  sola respuesta de Meta representa todo el histórico.
- Selector **Cargar periodo** con 1, 3, 6, 12 o 24 meses adicionales, o recorrido del
  historial disponible. La ventana ampliada se conserva en la caché vigente.
- Caché en memoria e IndexedDB durante dos horas. Consultar datos de caché no debe
  fabricar una observación nueva de métricas por publicación.
- Detección de compatibilidad de métricas con varias publicaciones de muestra antes
  de pedir insights en bloques de hasta 50; compatibilidad guardada durante 24 horas.
- Panel **Diagnóstico de métricas de Meta** en Resumen para revisar qué respondió la API,
  con pruebas separadas por tipo de contenido cuando corresponda.

### Resumen, comparaciones y análisis

- Filtros de red y mes, totales, evolución temporal y análisis por formato y horario.
- **Comparar Posts** permite elegir métrica, ordenar y comparar dos meses con sus
  tablas separadas. **Por fecha** muestra primero lo reciente; Resumen mantiene su
  línea temporal de antiguo a reciente. Las fechas de publicaciones incluyen el año.
- **Periodo sin VS** usa el filtro general de mes en Comparar Posts. La comparación
  VS usa los dos meses de sus propios controles.
- Las piezas vinculadas de Facebook e Instagram se pueden combinar. Su marcado de
  pagado se aplica a las publicaciones originales, no a un ID sintético del grupo.
- **Comparar Todas** usa hasta 15 publicaciones recientes disponibles por red, aprovecha
  la caché y consulta cuentas en paralelo cuando hace falta. Muestra seguidores por red,
  promedio de interacciones, tamaño de muestra y errores parciales.
- Ese comparador solo llama ER de alcance real al calculado con una métrica de alcance
  verificable en los insights. Si estima sobre seguidores, usa el total actual de la red
  de cada publicación y lo indica. No sustituye seguidores de IG por seguidores de FB.
  Facebook puede usar `fan_count` como respaldo si falta su total de seguidores.
- En **Análisis** y **Reporte**, las publicaciones orgánicas usan `_reach` como primera
  base de ER. Si falta, usan el snapshot de seguidores más cercano anterior o del mismo
  día; IG usa `igFans` y conserva el respaldo histórico de `fans`. Sin base válida se
  excluyen del ranking. No se puntúan posts antiguos con seguidores actuales.
- `_reach` puede conservar sustitutos históricos como impresiones o vistas; no asumir
  que ese campo siempre equivale a personas únicas, aunque algunas etiquetas heredadas
  digan «alcance real». El score es un percentil dentro de la misma red y formato.

### Importación de TikTok Studio

- **Importar CSV TikTok** acepta CSV y XLSX con encabezados en inglés o español.
  Content actualiza videos por cliente e ID de TikTok. Si el archivo solo trae fecha
  y título, ambos forman el identificador. Un CSV posterior que cambie el título
  requiere el ID nativo para reconocer la misma pieza.
- Los videos se guardan en `sd_tiktok` junto con las series diarias de Overview y
  Seguidores. El respaldo v2 los combina por cliente, video y fecha. Los respaldos
  v1 y v2 anteriores se siguen importando.
- Las vistas leen TikTok junto con los posts en caché de Meta. TikTok necesita
  alcance propio para entrar al ranking de ER.
- Las horas sin zona se interpretan en la hora local del navegador. Las publicaciones
  con solo fecha se incluyen en los totales y se omiten del mapa horario.
- Excel agrega **TikTok** cuando el cliente tiene videos y los incluye también en
  **General**. Overview muestra visualizaciones de cuenta y cifras de seguidores por
  fecha en Resumen.

### Seguidores e históricos locales

- Facebook: seguidores ganados por año calendario, consultados en ventanas de hasta
  89 días; los años anteriores se cargan bajo demanda.
- Instagram: seguidores ganados únicamente en los últimos 30 días. La interfaz muestra
  que la ventana es parcial y conserva respuestas con días válidos aunque otros falten.
- Snapshots locales de seguidores por cuenta y día UTC con
  `{date, fans, igFans, avgEng}`; compatibilidad con entradas antiguas sin `igFans`.
  Se conservan hasta 400 entradas por cuenta para la tendencia local.
- Snapshots por publicación en IndexedDB: una captura por cuenta, publicación y día UTC,
  actualizada si se vuelve a consultar ese día. Al ampliar el historial solo se registran
  como observadas las publicaciones consultadas en esa carga.

### Laboratorio de contenido

- Buyer personas por cliente: perfil, problemas, deseos, objeciones, disparadores,
  tono y acción esperada; edición e importación desde archivo.
- Borradores con etapa, red, formato, distribución, tema, hook, mensaje, oferta, CTA,
  notas y datos de campaña cuando la distribución es pagada.
- Objetivos válidos según red y formato; los que dejan de aplicar se reajustan y se
  avisa al usuario. Ejemplos: retención para Reel de IG, clics para FB y guardados para IG.
- Benchmark de la misma red, formato y distribución; Top con valores positivos y aviso
  cuando menos del 30% de la muestra tiene datos positivos para la métrica elegida.
- Confianza por tamaño de muestra: menos de 5 comparables, baja; de 5 a 14, media;
  15 o más, alta. No representa una predicción del algoritmo ni garantiza resultados.
- Registro manual por publicación de mensajes, prospectos, ventas e ingresos, con filtros.
- Paquete para Codex con buyer persona, pieza, objetivos, referencias históricas,
  mejor horario observado y tareas de revisión y medición. Los archivos visuales de
  referencia se adjuntan por separado.
- Paso 05 y paquete con maduración observada: ≤24 h, >24 a 72 h, >72 h a 7 días y >7 días.
  Cada promedio usa la última captura de cada publicación en su ventana; la variación
  compara la misma publicación en dos ventanas con base mayor a cero. Se informa `n`
  por métrica y se omiten ceros de alcance/vistas que pueden indicar falta de datos.
- Las actualizaciones asíncronas del histórico comprueban cuenta y elemento activo
  antes de escribir en la interfaz para evitar resultados de una vista anterior.

### Programador de Facebook, Instagram y TikTok

- La pestaña **📅 Programador** funciona por página con un Worker opcional que también
  atiende al MCP (`social_publisher`). La cola y los tokens de página cifrados con AES-GCM
  se guardan en D1. Los archivos subidos se sirven por HTTPS desde R2 con una firma temporal
  (y descarga directa con `?download=1`).
- **Probar conexión** guarda la URL y API Key en `sd_publisher_cfg` y consulta `/health`
  y `/api/accounts`. **Sincronizar páginas con el Worker** envía el token de Meta para
  conectar las páginas autorizadas. Se muestra si la página activa está sincronizada
  y tiene Instagram Business vinculado.
- El formulario envía la hora local de Hermosillo al Worker, que la convierte a UTC.
  Con autopublicación se agenda para el Cron. Al desactivarla, queda en borrador hasta
  aprobarla. Para la media admite archivos de hasta **300 MB** (subida directa ≤50 MB y
  subida multiparte por bloques de 25 MB para archivos >50 MB) o URLs públicas HTTPS.
- **TikTok automático (Buffer):** los formatos Video y Reel se publican solos si la página
  tiene una cuenta de TikTok enlazada con **Conectar TikTok automático**. El Cron importa
  el video en Buffer desde el enlace firmado de R2, crea el post con publicación inmediata
  y consulta el resultado cada minuto hasta guardar el enlace de TikTok. El código está en
  `publisher/worker/src/buffer.js`; `accounts.tt_provider` permite agregar otro proveedor.
  Los tiempos máximos son 20 minutos para importar y 60 para confirmar la publicación.
- **TikTok asistido:** se usa con imágenes, carruseles, cuentas sin enlazar y cuando falla
  el envío automático (la tarjeta muestra el motivo en `ttError`). La pieza pasa a
  `awaiting_manual` (`ttStatus: "ready"`) y ofrece **⬇ Descargar archivo**,
  **📋 Copiar caption**, **↗ Abrir TikTok Studio** y **✓ Marcar publicado en TikTok**
  (`POST /api/posts/:id/tiktok-done` o `mark_tiktok_published`). Si TikTok termina antes
  que Facebook/Instagram, Meta conserva su horario y el archivo R2 no se borra hasta que
  todas las redes concluyan.
- **Sin duplicados en TikTok:** el Worker guarda `tt_submitted_at` antes de crear el post.
  Si el resultado queda incierto, entrega la pieza en modo asistido con un aviso para
  revisar el perfil y no la crea otra vez. Una pieza `ready` solo se reenvía con
  **Publicar en TikTok automáticamente** (`retryTikTok: true`), que no toca Meta.
- La cola se filtra por estado (incluyendo **Listo para TikTok**) y muestra el origen
  (IA o Dashboard), los destinos, sus estados y errores. Se puede publicar de inmediato,
  aprobar, reintentar, marcar TikTok publicado o cancelar según el estado. La navegación
  descarta respuestas obsoletas y detiene/aborta las subidas pendientes si se dejó el formulario.
- El Worker usa `/video_reels` para los Reels de Facebook y `/videos` para el video
  regular. Conserva los IDs de Meta y avanza el procesamiento en el cron de cada minuto
  o con **Publicar ahora**. D1 coordina ambas entradas y conserva la confirmación de
  `finish` del Reel con las columnas existentes.
- **Historias** de un archivo para Facebook e Instagram Business. El Programador ofrece
  **Historia (imagen)** e **Historia (video)** y el MCP las expone como `story_image` y
  `story_video`. Facebook usa `/photo_stories` y `/video_stories`, e Instagram usa
  contenedores `STORIES`. Comparten la cola, los estados por red y el procesamiento de
  video existente. El texto se integra en el archivo y el envío se verifica con Meta
  simulada en las pruebas del Programador.
- Se elimina la media de R2 al concluir todos los destinos con éxito o al cancelar
  antes de que Meta empiece a procesarla. Si se cancela durante el procesamiento,
  la regla de ciclo de vida de R2 elimina el archivo a los 36 días. Los enlaces
  firmados vencen a los 35 días y sirven `GET` y `HEAD` con rangos de bytes.
- Para Meta Developers, el Worker sirve [Política de privacidad](https://social-dashboard-publisher.angelortega1170.workers.dev/privacy)
  e [Instrucciones de eliminación de datos](https://social-dashboard-publisher.angelortega1170.workers.dev/data-deletion).
  Ambas rutas aceptan `GET` y `HEAD` sin credenciales. La eliminación se solicita por
  correo. El Programador permite cancelar pendientes y la API administrativa permite
  desconectar la página. El ícono para Meta está en `publisher/app-icon-1024.png`.
- El MCP revisa los archivos locales MP4, MOV y M4V. Si el índice está después de los
  datos de video, intenta moverlo al inicio con ffmpeg sin recodificar. Si la
  optimización falla, sube el original.

### Reportes, Excel y respaldos

- Reporte de texto **v5** con periodo, seguidores por red, filtros y metodología de ER.
- Excel real `.xlsx` con **Facebook, Instagram, General y Vinculadas** y una quinta
  pestaña condicional para **TikTok**. Incluye estilos, filtros y fechas reales.
- Respaldo JSON **v2** de todas las cuentas: pagado, vínculos, rechazos, personas,
  borradores, resultados de negocio, datos de TikTok y ambos tipos de snapshots.
- Importación compatible con v1 y v2 que combina los datos locales; no es un borrado
  total. Se deduplican vínculos/rechazos y se actualizan marcas de los posts en caché.
- Los respaldos excluyen tokens, la configuración y API Key del Worker, caché de
  páginas y URLs de paginación de Meta.

## Decisiones que deben conservarse

- **Pagado/orgánico:** marcado manual; no inferir pauta por outliers.
- **Vinculación FB + IG:** automático solo para el mismo día calendario; con uno o más
  días de diferencia, sugerir y pedir confirmación manual. Conservar rechazos y `auto`.
- **Excel:** conservar las cuatro pestañas base y agregar TikTok si hay videos.
- **Diseño:** fondo claro, bordes negros, sin redondeados, sin gradientes ni glassmorphism;
  acento naranja `#ff3d00`, FB `#1877F2`, IG `#E1306C`. Space Grotesk para títulos y
  JetBrains Mono para el resto; ambas se cargan desde Google Fonts.
- **Métricas:** consultar primero el diagnóstico. Antes de cambiar nombres o tratar
  depreciaciones, verificar documentación oficial vigente en la web. Las fechas y
  advertencias ya registradas están en `AGENTS.md` y no se han vuelto a validar aquí.
- **TikTok sin costo:** usar Buffer Free (3 cuentas, 10 posts programados por cuenta; el
  Worker publica al momento y no ocupa esa cola). Cuentas elegidas: Botas San Felipe, ALS
  y Dra. Laura. El Parián sigue en modo asistido. No crear más cuentas gratuitas de Buffer
  para rebasar el límite.
- **Datos privados:** el Programador guarda sus credenciales de conexión en el navegador
  y envía el token de Meta al Worker al sincronizar. Los tokens de página quedan cifrados
  en D1. Nunca incluir credenciales reales en código, documentación, pruebas ni Git.

## Historial de trabajo documentado

| Fecha | Trabajo consolidado | Commits de referencia |
| --- | --- | --- |
| 9 jun 2026 | Primera versión en Git y entrada renombrada a `index.html` para Pages. | `ef1b3ea`, `cffb411`, `bbbadb0` |
| 8 jul 2026 | Contexto para Claude Code, tema neobrutalista y mejoras de métricas. | `3aaf005`, `6b8d43e` |
| 16 jul 2026 | Separación en módulos; Laboratorio y primera base de pruebas. | `5793960` |
| 17 jul 2026 | Comparativas, caché/carga, exportación, orden interactivo, tablas mensuales separadas y carga de meses anteriores; PR #1 integrada. | `a60bf3f`, `586c4c3`, `2b76f24`, `7e54af2`, `23784cf` |
| 18 jul 2026 | Seguidores por red, Facebook anual, ventana parcial de IG, snapshots IG, metodología de ER y mejoras del Laboratorio. | `5c58bf0`, `6d4a67e`, `efd969d` |
| 30 oct 2026 | Términos y privacidad para el dashboard y preparación de sandbox TikTok. | `075edf6`, `0aa5e0a` |
| 1 dic 2026 | Comparación por fecha, años visibles, selector de rangos históricos y documentación de uso; PR #2 integrada. | `271d133`, `2ffe283`, `3c798be` |
| 1 dic 2026 | Correcciones de respaldo v2, marcado pagado combinado, comparación de piezas, imágenes fallidas, reporte v5 y paginación inicial. | `04a9e73` |
| 1 dic 2026 | Resumen de maduración, comparador de cuentas, guardado de observaciones reales y CI. | `660a4ef` |
| 1 dic 2026 | Corrección de carrera al mostrar snapshots y respaldo `fan_count` en Comparar Todas. | `e11786d` |
| 1 dic 2026 | Creación de este contexto consolidado y enlaces desde README, AGENTS y CLAUDE. | Commit de incorporación de `CONTEXTO.md`. |
| 1 dic 2026 | Worker y MCP de publicación para Facebook e Instagram. | `a6415f7` |
| 1 dic 2026 | Interfaz del Programador, pruebas de UI y actualización de términos y privacidad. | `802b3d1` (PR #3) |
| 2 dic 2026 | Subida multiparte R2 hasta 300 MB, despliegue real en Cloudflare (D1 + R2 + Worker + 6 cuentas), MCP global y skill `social-publisher`. | `56f11a2` (PR #4), `4909fa2` |
| 2 dic 2026 | Importador local de TikTok Studio (CSV/XLSX) y entrega asistida de TikTok (Opción B) en Worker, MCP y Programador. | `7ba11c1` y rama `feature/tiktok-analytics-assisted` |
| 22 dic 2026 | Publicación automática de videos en TikTok mediante Buffer en Worker, MCP y Programador; migración D1 003 y avisos legales. | rama `feature/tiktok-buffer` |

## Verificación y cobertura existente

Hay 17 scripts de regresión ejecutables con Node.js:

| Prueba | Cobertura principal |
| --- | --- |
| `tests/smoke.js` | Estructura, carga de scripts y funciones principales. |
| `tests/chart-order.js` | Orden y fechas en gráficas. |
| `tests/compare-view.js` | Comparación de publicaciones y meses. |
| `tests/compare-pages.js` | Comparación de cuentas, caché, seguidores, ER y errores parciales. |
| `tests/excel-smoke.js` | Cuatro pestañas, estilos, filtros, periodo y fechas. |
| `tests/load-performance.js` | Carga, paralelismo y reutilización de caché. |
| `tests/load-older-month.js` | Rangos históricos y publicaciones realmente observadas. |
| `tests/follower-growth.js` | Facebook anual e Instagram parcial y local. |
| `tests/snapshot-ig.js` | Compatibilidad de snapshots de seguidores de IG. |
| `tests/analysis-methodology.js` | ER y percentiles por red/formato. |
| `tests/laboratory-rules.js` | Objetivos y disponibilidad del benchmark. |
| `tests/snapshot-maturation.js` | Ventanas, variaciones, muestras y actualizaciones asíncronas. |
| `tests/bugfixes-regression.js` | Respaldos, piezas combinadas, reportes y paginación. |
| `tests/scheduler-worker.js` | API, R2 multiparte y rangos HTTP, Reel y video FB asíncronos, concurrencia, limpieza junto con IG, TikTok asistido y envío a TikTok con Buffer (fallas, límites y duplicados). |
| `tests/scheduler-mcp.js` | Las 9 herramientas del MCP, contrato con el Worker y optimización faststart con recuperación ante fallas. |
| `tests/scheduler-ui.js` | Configuración local, exclusión del respaldo, sincronización, subida, cola, TikTok asistido y automático, acciones y carreras. |
| `tests/tiktok-import.js` | Importación CSV/XLSX de TikTok Studio, respaldo v2, filtros, vistas y Excel de 4/5 hojas. |

`README.md` contiene el comando completo de verificación, incluida la descarga temporal
de la librería Excel. La comprobación de sintaxis incluye el Publisher:

```sh
for archivo in assets/js/*.js tests/*.js publisher/worker/src/*.js publisher/mcp/*.mjs; do
  node --check "$archivo" || exit 1
done
```

GitHub Actions revisa sintaxis y ejecuta todos los scripts en push
a `main` y en pull requests, con Node.js 24. Las pruebas locales simulan las respuestas;
no demuestran por sí solas que una métrica siga disponible en Meta para cada cuenta.

El 1 de diciembre de 2026, Node.js v26.8.1 validó la sintaxis y pasó los 16 scripts,
incluida la exportación con `xlsx-js-style@1.2.0` descargada a un directorio temporal
que se eliminó al terminar. La prueba de interfaz simuló las respuestas del Worker.
También se comprobó en Chrome el envío del formulario con un Worker simulado y los
estilos y el desbordamiento horizontal de los controles a 390 y 1366 px.

El 2 de diciembre de 2026, Node.js v26.8.1 validó la sintaxis y pasó los 17 scripts.
La prueba de TikTok reabrió el Excel exportado y verificó contenido, estilos numéricos
y la quinta pestaña condicional. Chrome probó la importación CSV, el subtab y la
limpieza por cliente con archivos de prueba a 390 y 1366 px.

El 4 de diciembre de 2026, Node.js v26.8.1 validó la sintaxis y pasó los 17 scripts.
Wrangler local verificó las respuestas HTTP completas y parciales de R2 con `GET`
y `HEAD`. Un remux H.264/AAC con ffmpeg conservó los hashes de los paquetes y movió
`moov` al inicio. La reproducción de un Reel publicado mediante el nuevo flujo
queda pendiente de verificar en Facebook.

El 5 de diciembre de 2026 pasaron los 17 scripts, incluida la prueba de las rutas
públicas del Publisher. Se desplegó el Worker con Wrangler (versión
`be035934-53a8-4835-9d88-07f6b28d524b`). Se validó el HTML servido en producción,
HTTP 200 en ambas páginas y en `/health`, y HTTP 401 sin credenciales en
`/api/accounts`. Se confirmó el ícono PNG de 1024 × 1024 px en sRGB.

El 12 de diciembre de 2026 se habilitó `compatibility_flags = ["fetch_redirect_error"]`
en `publisher/worker/wrangler.toml` (desplegado en versión
`297eea75-bfe9-4b38-ad26-e92bb4a6fb3f`) para que la carga de Reels de Facebook en
`rupload.facebook.com` con `redirect: 'error'` no sea rechazada por Cloudflare Workers
antes de llegar a Meta, se agregó prueba de regresión en `tests/scheduler-worker.js` y se
actualizó la insignia del Programador (`assets/js/scheduler.js`) para mostrar
`Listo para TikTok · Error en Meta` cuando TikTok está pendiente y Facebook o Instagram
falló.

El 14 de diciembre de 2026 pasaron los 17 scripts, incluyendo historias de imagen y
video en Facebook e Instagram con respuestas simuladas de Meta. Se desplegó el Worker
`902b8bfa-8974-4173-aecb-6b6700caf1e8` y se comprobó en producción la validación de ambos
formatos. Queda pendiente observar una historia real completada por Meta.

El 22 de diciembre de 2026 pasaron los 17 scripts con la publicación automática en TikTok.
La migración 003 aplicada sobre el esquema anterior produce las mismas columnas que
`schema.sql`. Contra la API real de Buffer se comprobaron la lista de cuentas, la importación
de un clip de prueba desde un enlace firmado del Worker y la validación de las consultas,
sin publicar. Antes se publicaron 15 videos de la Dra. Laura con esa API mediante un script.

Ese mismo día se aplicó la migración 003 en D1, se configuró `BUFFER_API_KEY`, se desplegó
el Worker `1373a875-885f-4786-a2ab-6b81430d0e9e` y se enlazaron Botas San Felipe, ALS y
Dra. Laura. El primer reel enviado desde la cola fue el de texanas de Botas: quedó
publicado en unos 80 segundos con su enlace guardado.

## Pendientes y límites conocidos

- **TikTok automático:** los carruseles y las imágenes siguen asistidos.
- **Marketing API:** integración de gasto y entrega aún pendiente. Requiere `ads_read`,
  acceso a `act_<id>` y, cuando exista, `effective_object_story_id` del creativo para
  enlazarlo con Facebook. El marcado de pagado sigue siendo manual.
- **TikTok:** analítica implementada por importación local CSV/XLSX de TikTok Studio
  (probada con `Overview.csv` real de TikTok Studio con fechas sin año tipo
  `24 de noviembre` y columnas `Profile Views`/`Likes`/`Comments`/`Shares`) y
  publicación automática de videos mediante Buffer, con respaldo asistido. Se decidió no
  depender de la auditoría Direct Post de TikTok (que rechaza herramientas internas de
  agencia). Queda por validar con un `Content.csv` real de TikTok Studio cuando exista.
- **Histórico:** no se reconstruyen capturas de 24/72 horas pasadas; la maduración depende
  de observaciones efectivamente guardadas al consultar métricas.
- **Disponibilidad de Meta:** permisos, formato y depreciaciones pueden dejar métricas
  sin datos. Conservar diagnóstico y advertencias; no convertir faltantes en conclusiones.
- **Persistencia:** los datos están asociados al navegador y origen. Abrir otra instalación
  no transfiere históricos; usar el respaldo JSON para trasladarlos.

## Repositorio y publicación

Repositorio privado: [lenivyy03/social-dashboard](https://github.com/lenivyy03/social-dashboard).
La configuración de [GitHub Pages](https://lenivyy03.github.io/social-dashboard/)
se verificó el 1 de diciembre de 2026. Publica desde la raíz de la rama `main`.
