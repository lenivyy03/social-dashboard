const contact = '<a href="mailto:angelortega1170@gmail.com">angelortega1170@gmail.com</a>';

function renderPage(title, content) {
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} | Social Dashboard Publisher</title>
  <style>
    :root { color-scheme: light; background: #f5f3ee; color: #171717; }
    body { max-width: 46rem; margin: 0 auto; padding: 0 1.25rem; font: 1rem/1.65 system-ui, sans-serif; }
    header { padding: 1.5rem 0; border-bottom: 3px solid #171717; }
    nav { display: flex; flex-wrap: wrap; gap: 0.25rem 1.25rem; margin-top: 0.4rem; }
    main { padding: 2rem 0; }
    h1 { margin: 0 0 1rem; font-size: clamp(2rem, 6vw, 3rem); line-height: 1.1; }
    h2 { margin: 1.75rem 0 0.5rem; font-size: 1.25rem; line-height: 1.3; }
    p, ul { margin: 0 0 0.85rem; }
    ul { padding-inline-start: 1.4rem; }
    li + li { margin-top: 0.5rem; }
    a { color: #963700; text-underline-offset: 0.18em; overflow-wrap: anywhere; }
    a:focus-visible { outline: 2px solid #963700; outline-offset: 3px; }
    footer { border-top: 1px solid #aaa49a; padding: 1rem 0 2rem; }
  </style>
</head>
<body>
  <header>
    <strong>Social Dashboard Publisher</strong>
    <nav aria-label="Privacidad">
      <a href="/privacy">Política de privacidad</a>
      <a href="/data-deletion">Eliminación de datos</a>
    </nav>
  </header>
  <main>
    <h1>${title}</h1>${content.trimEnd()}
  </main>
  <footer>Angel David Ortega Felix · Hermosillo, Sonora, México · ${contact}</footer>
</body>
</html>`;
}

export const legalPages = new Map([
  ['/privacy', renderPage('Política de privacidad', `
    <p>Actualizada el <time datetime="2026-12-08">8 de diciembre de 2026</time>.</p>
    <p>Social Dashboard Publisher es una herramienta interna de programación de publicaciones
      y análisis de páginas de Facebook y cuentas profesionales de Instagram. Angel David Ortega Felix
      administra el servicio en Hermosillo, Sonora, México, y atiende las solicitudes de
      privacidad en ${contact}.</p>

    <h2>Qué datos usamos y para qué</h2>
    <ul>
      <li><strong>Conexión a Meta.</strong> Con tu autorización, usamos Meta Graph API para
        identificar las páginas de Facebook que administras y las cuentas de Instagram
        vinculadas. Tratamos sus nombres, identificadores y nombres de usuario. Al sincronizar,
        el Worker usa el token de acceso de usuario para obtener tokens de página. Esos tokens
        de página permiten publicar en los destinos autorizados.</li>
      <li><strong>Programación.</strong> Guardamos los textos, archivos o enlaces, destinos,
        horarios, estados, errores e identificadores de las publicaciones para gestionar
        la cola, enviar el contenido a Meta y consultar su estado.</li>
      <li><strong>Analítica.</strong> El dashboard consulta las publicaciones de las cuentas
        autorizadas y las métricas que Meta pone a disposición, como alcance, reproducciones,
        interacciones y recuentos de seguidores. Usa esos datos para mostrar históricos,
        comparar rendimiento y generar reportes.</li>
    </ul>

    <h2>Dónde guardamos los datos y por cuánto tiempo</h2>
    <p>El Worker guarda en Cloudflare D1 los datos de las cuentas, la cola de publicaciones
      y los tokens de página cifrados con AES-GCM. La conexión usa HTTPS y las operaciones
      administrativas requieren autenticación. Los datos de cuenta e historial se conservan
      hasta que se eliminen del servicio. El dashboard guarda el token de usuario y los
      datos locales de analítica en el navegador. Los históricos locales se conservan
      hasta que se borren los datos del sitio.</p>
    <p>Los archivos subidos se guardan temporalmente en Cloudflare R2. Meta puede
      descargarlos mediante enlaces firmados que caducan a los 35 días. El Worker los borra
      al completarse la publicación en todos los destinos o al cancelar antes de que Meta
      empiece a procesarlos. Si quedan archivos, por ejemplo al cancelar durante el
      procesamiento, R2 los elimina por caducidad a los 36 días. Los archivos externos
      y los reportes descargados siguen bajo el control de quien los aloja o guarda.</p>

    <h2>Con quién compartimos los datos</h2>
    <p>Meta recibe las consultas y el contenido necesario para publicar en Facebook e
      Instagram. Cloudflare presta los servicios de ejecución, base de datos y
      almacenamiento. No vendemos datos a terceros ni usamos los datos de Meta para
      publicidad de terceros.</p>

    <h2>Cómo ejercer tus derechos y retirar el acceso</h2>
    <p>Puedes solicitar acceso, corrección o eliminación de tus datos, o retirar los
      permisos en Meta. Consulta las <a href="/data-deletion">instrucciones de eliminación
      de datos</a> o escribe a ${contact} para obtener ayuda.</p>
  `)],
  ['/data-deletion', renderPage('Eliminación de datos', `
    <p>Puedes retirar el acceso de Social Dashboard Publisher a tus cuentas y solicitar
      que eliminemos los datos asociados.</p>

    <h2>1. Detén las publicaciones pendientes</h2>
    <p>Abre <a href="https://lenivyy03.github.io/social-dashboard/">Social Dashboard</a>,
      selecciona tu página y entra en <strong>Programador → Cola de publicaciones</strong>.
      Usa <strong>Cancelar</strong> en las publicaciones pendientes que quieras detener.</p>
    <p>La desconexión de la página del Worker se hace mediante su API administrativa.
      Si cuentas con acceso administrativo, puedes desconectarla en el momento con
      <code>DELETE /api/accounts/&lt;pageId&gt;</code>. Esta operación elimina la conexión
      y el historial de la cola de esa página. Si necesitas ayuda o quieres eliminar
      archivos temporales asociados, escribe a ${contact}.</p>

    <h2>2. Revoca los permisos en Meta</h2>
    <ul>
      <li><strong>Facebook.</strong> En la cuenta que autorizó la conexión, ve a
        <strong>Configuración → Integraciones comerciales</strong> o
        <a href="https://www.facebook.com/settings?tab=applications">Apps y sitios web</a>.
        Busca <strong>Social Dashboard Publisher</strong>
        y selecciona <strong>Eliminar</strong>.</li>
      <li><strong>Instagram.</strong> Si autorizaste la app desde Instagram, ve a
        <strong>Permisos del sitio web → Apps y sitios web</strong>, busca la app y
        selecciona <strong>Eliminar</strong>. Si conectaste Instagram mediante una página
        de Facebook, revoca la integración desde la cuenta de Facebook que la autorizó.</li>
    </ul>
    <p>Una publicación que ya llegó a Facebook o Instagram se elimina desde esa red.
      Para quitar el token de usuario y el historial local, borra los datos del sitio
      de Social Dashboard en tu navegador.</p>

    <h2>3. Solicita la eliminación de los datos que conserva el servicio</h2>
    <p>Escribe a ${contact} con el asunto <strong>Eliminación de datos — Social Dashboard
      Publisher</strong>. Indica el nombre o ID de la página, el usuario de Instagram
      vinculado si corresponde y qué datos solicitas eliminar. No envíes contraseñas
      ni credenciales de acceso.</p>
    <p>Angel David Ortega Felix verificará que administras la cuenta y procesará la eliminación de
      la conexión, el token guardado, los registros de la cola y los archivos asociados
      que sigan en el servicio. Recibirás una confirmación por correo.</p>
  `)]
]);
