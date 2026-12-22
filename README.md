# Social Dashboard

Dashboard local de analítica para Facebook, Instagram y TikTok Studio, diseñado para comparar contenido orgánico y pagado, conservar históricos, programar publicaciones y preparar análisis estratégicos por cliente.

## Contexto para retomar el proyecto

[CONTEXTO.md](CONTEXTO.md) reúne el estado actual, las funcionalidades implementadas,
el historial de mejoras, las decisiones y los pendientes. Para dar contexto en otro chat
o agente, empezar por ese archivo y leer también las reglas de [AGENTS.md](AGENTS.md)
o [CLAUDE.md](CLAUDE.md). Actualizar el contexto al cerrar cambios en el proyecto.

## Funciones principales

- Lectura de páginas, publicaciones e insights mediante Meta Graph API.
- Comparación de Facebook e Instagram por periodo, formato y tipo de distribución.
- Diagnóstico automático de métricas disponibles y depreciadas.
- Vinculación de una misma pieza publicada en ambas redes.
- Exportación Excel con pestañas separadas.
- Importación de videos y datos diarios de TikTok Studio por cliente.
- Snapshots diarios de seguidores y snapshots individuales por publicación.
- Buyer personas guardados por cliente.
- Laboratorio de contenido con objetivos configurables y paquete para Codex.
- Registro manual de mensajes, prospectos, ventas e ingresos.
- Programador opcional de Facebook, Instagram y TikTok (videos automáticos mediante Buffer o entrega asistida), con cola compartida con el servidor MCP.

## Historial y comparación de publicaciones

- La carga inicial abarca el mes actual y los tres anteriores. **Cargar periodo** amplía ese rango con 1, 3, 6, 12 o 24 meses adicionales, o recorre todo el historial que devuelve Meta. El periodo ampliado se conserva mientras siga vigente la caché local.
- En **Comparar Posts**, la opción **Por fecha** ordena las barras y las tablas de más reciente a más antiguo. Los controles superiores seleccionan la métrica y el orden. La gráfica temporal de **Resumen** conserva el orden de antiguo a reciente.
- En **Comparar Posts**, **Periodo sin VS** aplica el filtro de mes. Al elegir dos meses, las tablas VS usan esos dos periodos.

### TikTok Studio

1. Selecciona el cliente y usa **🎵 Importar CSV TikTok** para abrir un CSV o XLSX de TikTok Studio.
2. Usa **Content** para importar videos. Usa **Overview** o **Seguidores** para ver visualizaciones diarias y cifras de seguidores en **Resumen**.
3. El subtab **🎵 TikTok** aparece cuando hay videos. El Excel incluye entonces una hoja **TikTok** y el respaldo JSON conserva los datos importados por cliente.

Reimportar actualiza los videos que coinciden por ID o enlace. Si el archivo solo trae fecha y texto, el dashboard usa ambos campos para identificar el video. **Limpiar TikTok** elimina los videos y los datos diarios importados del cliente actual.
- El eje de las gráficas de publicaciones incluye día, mes y año corto. Al comparar meses de años distintos, los encabezados resaltan el año.

## Uso local

Abre `index.html` en el navegador o sirve la carpeta con un servidor estático. No existe proceso de compilación ni dependencias que instalar.

El Access Token de Meta se guarda en el navegador y se envía a Meta para consultar datos. Al sincronizar páginas en el Programador, el dashboard también lo envía al Worker que configuraste. Mantén las credenciales fuera de los archivos del proyecto y de GitHub.

Permisos habituales de Meta:

- `pages_show_list`
- `pages_read_engagement`
- `pages_read_user_content`
- `read_insights`
- `instagram_basic`
- `instagram_manage_insights`

## Programador de Facebook, Instagram y TikTok

1. Despliega el Worker y configura D1, R2 y los secretos siguiendo la [guía del Publisher](publisher/README.md). El mismo Worker atiende el dashboard y el servidor MCP opcional para programar desde una IA.
2. Genera un Access Token de Meta con `pages_manage_posts` e `instagram_content_publish` además de los permisos habituales. Instagram requiere una cuenta Business vinculada a la página de Facebook.
3. Selecciona una página y abre **📅 Programador**. Introduce la URL base HTTPS y la API Key de tu Worker y usa **Probar conexión** para guardar la configuración en ese navegador y verificar `/health` y `/api/accounts`.
4. Usa **Sincronizar páginas con el Worker** para conectar las páginas autorizadas por tu token. El panel confirma la sincronización de la página activa y su vínculo con Instagram Business.
5. Elige destino (`Facebook`, `Instagram` y/o `TikTok`), formato y hora de Hermosillo. Añade archivos (hasta 300 MB; subida automática por partes si supera 50 MB) o URLs HTTPS públicas según el formato. La autopublicación viene activada. Si la desactivas, la pieza queda pendiente de aprobación y el Cron la puede publicar a partir de la hora indicada una vez aprobada.

Para publicar videos en TikTok sin intervención, conecta la cuenta en [Buffer](https://buffer.com) (el plan gratuito admite tres), configura `BUFFER_API_KEY` en el Worker y pulsa **Conectar TikTok automático** en la página del cliente. La casilla de TikTok indica si el formato elegido será **automático** (Video y Reel) o **asistido** (imágenes, carruseles y cuentas sin conectar). Si TikTok o Buffer rechazan un video, la tarjeta muestra el motivo y ofrece la entrega asistida y **Publicar en TikTok automáticamente** para reintentar.

Para historias, elige **Historia (imagen)** o **Historia (video)** y adjunta un archivo o URL HTTPS. Los destinos son páginas de Facebook y cuentas de Instagram Business. Usa JPEG para las imágenes de Instagram e integra el texto en el archivo. Desde el MCP, elige `story_image` o `story_video`.

La cola por página permite filtrar por estado (incluido **Listo para TikTok**) y ver el resultado y los errores de cada red. Las piezas creadas desde el dashboard o el MCP se identifican en la cola. En piezas con TikTok asistido, Facebook e Instagram se autopublican por Cron mientras la tarjeta ofrece **⬇ Descargar archivo**, **📋 Copiar caption**, **↗ Abrir TikTok Studio** y **✓ Marcar publicado en TikTok** (funciona desde PC y celular, y limpia el archivo en R2 al concluir todas las redes). **Publicar ahora** inicia el envío inmediato, **Aprobar** habilita un borrador, **Reintentar** vuelve a programar las redes fallidas y **Cancelar** detiene lo pendiente y limpia R2. Para consultar un cambio posterior del Cron, usa **Actualizar cola**.

## Estructura

Lee `AGENTS.md` antes de cambiar el código. Ahí están las decisiones sobre métricas de Meta, vinculación de publicaciones y cálculo del engagement.

```text
index.html
assets/
  css/
    styles.css
  js/
    state.js       Estado y configuración local
    utils.js       Formatos y cálculos de analítica
    storage.js     Snapshots, respaldos e IndexedDB
    meta-api.js    Meta Graph API e insights
    charts.js      Gráficas Canvas
    views.js       Vistas de analítica
    reports.js     Reportes y exportación Excel
    tiktok.js      Importación local de TikTok Studio
    laboratory.js Buyer personas y Laboratorio
    scheduler.js  Conexión al Worker, formulario y cola de publicaciones
    app.js         Navegación e inicio de la aplicación
publisher/
  worker/          Cloudflare Workers, D1, R2 y Cron
  mcp/server.mjs   Servidor MCP de publicación sin dependencias
tests/             Pruebas de regresión con Node.js
```

## Privacidad y almacenamiento

- Token de Meta: almacenamiento local del navegador.
- Programador: URL y API Key en almacenamiento local. Al sincronizar, D1 conserva tokens de página cifrados con AES-GCM y los datos de la cola. R2 elimina los archivos temporales asociados al finalizar la publicación o cancelarla.
- Buyer personas, borradores y resultados: almacenamiento local del navegador.
- Snapshots por publicación: IndexedDB.
- Respaldos: archivo JSON exportado manualmente, sin tokens, configuración del Worker ni API Key.
- GitHub contiene únicamente el código; no contiene datos privados de clientes.

## Publicación

GitHub Pages sirve la rama `main` desde la raíz. `index.html` debe permanecer como archivo de entrada.

## Verificación

Desde la raíz del repositorio, ejecuta las pruebas con Node.js. Las pruebas de Excel y TikTok reciben la misma librería que carga `index.html`.

```sh
(
  for archivo in assets/js/*.js tests/*.js publisher/worker/src/*.js publisher/mcp/*.mjs; do
    node --check "$archivo" || exit 1
  done

  directorio_pruebas=$(mktemp -d) || exit 1
  trap 'rm -rf -- "$directorio_pruebas"' 0
  curl -fsSL https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js \
    -o "$directorio_pruebas/xlsx.bundle.js" || exit 1

  for prueba in tests/*.js; do
    if [ "$prueba" = tests/excel-smoke.js ] || [ "$prueba" = tests/tiktok-import.js ]; then
      node "$prueba" "$directorio_pruebas/xlsx.bundle.js" || exit 1
    else
      node "$prueba" || exit 1
    fi
  done
)
```
