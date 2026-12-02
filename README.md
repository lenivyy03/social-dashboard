# Social Dashboard

Dashboard local de analítica para Facebook e Instagram, diseñado para comparar contenido orgánico y pagado, conservar históricos y preparar análisis estratégicos por cliente.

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
- Snapshots diarios de seguidores y snapshots individuales por publicación.
- Buyer personas guardados por cliente.
- Laboratorio de contenido con objetivos configurables y paquete para Codex.
- Registro manual de mensajes, prospectos, ventas e ingresos.

## Historial y comparación de publicaciones

- La carga inicial abarca el mes actual y los tres anteriores. **Cargar periodo** amplía ese rango con 1, 3, 6, 12 o 24 meses adicionales, o recorre todo el historial que devuelve Meta. El periodo ampliado se conserva mientras siga vigente la caché local.
- En **Comparar Posts**, la opción **Por fecha** ordena las barras y las tablas de más reciente a más antiguo. Los controles superiores seleccionan la métrica y el orden. La gráfica temporal de **Resumen** conserva el orden de antiguo a reciente.
- El eje de las gráficas de publicaciones incluye día, mes y año corto. Al comparar meses de años distintos, los encabezados resaltan el año.

## Uso local

Abre `index.html` en el navegador o sirve la carpeta con un servidor estático. No existe proceso de compilación ni dependencias que instalar.

El Access Token se guarda solamente en el navegador. Nunca debe escribirse en los archivos del proyecto ni publicarse en GitHub.

Permisos habituales de Meta:

- `pages_show_list`
- `pages_read_engagement`
- `pages_read_user_content`
- `read_insights`
- `instagram_basic`
- `instagram_manage_insights`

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
    laboratory.js Buyer personas y Laboratorio
    app.js         Navegación e inicio de la aplicación
tests/             Pruebas de regresión con Node.js
```

## Privacidad y almacenamiento

- Token de Meta: almacenamiento local del navegador.
- Buyer personas, borradores y resultados: almacenamiento local del navegador.
- Snapshots por publicación: IndexedDB.
- Respaldos: archivo JSON exportado manualmente.
- GitHub contiene únicamente el código; no contiene datos privados de clientes.

## Publicación

GitHub Pages sirve la rama `main` desde la raíz. `index.html` debe permanecer como archivo de entrada.

## Verificación

Desde la raíz del repositorio, ejecuta las pruebas con Node.js. La prueba de Excel recibe la misma librería que carga `index.html`.

```sh
(
  for archivo in assets/js/*.js tests/*.js; do
    node --check "$archivo" || exit 1
  done

  directorio_pruebas=$(mktemp -d) || exit 1
  trap 'rm -rf -- "$directorio_pruebas"' 0
  curl -fsSL https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js \
    -o "$directorio_pruebas/xlsx.bundle.js" || exit 1

  for prueba in tests/*.js; do
    if [ "$prueba" = tests/excel-smoke.js ]; then
      node "$prueba" "$directorio_pruebas/xlsx.bundle.js" || exit 1
    else
      node "$prueba" || exit 1
    fi
  done
)
```
