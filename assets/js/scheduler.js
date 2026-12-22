// Programador de Facebook, Instagram y TikTok. El Worker conserva la cola y publica por Cron.
const PUBLISHER_FORMATS={
  text:'Texto',image:'Imagen',carousel:'Carrusel',video:'Video',reel:'Reel',
  story_image:'Historia (imagen)',story_video:'Historia (video)'
};
const PUBLISHER_STATES={
  draft:'Borrador',scheduled:'Programada',processing:'En proceso',awaiting_manual:'Listo para TikTok',
  published:'Publicada',partial:'Publicada en parte',failed:'Fallida',cancelled:'Cancelada',
  pending:'Pendiente',ready:'Listo para publicar',skipped:'Sin destino'
};
const PUBLISHER_QUEUE_STATES=['draft','scheduled','processing','awaiting_manual','published','partial','failed','cancelled'];
const PUBLISHER_NETWORKS={fb:'Facebook',ig:'Instagram',tt:'TikTok'};
const TIKTOK_AUTO_FORMATS=['video','reel'];
const TIKTOK_CAPTION_LIMIT=2200;
const TIKTOK_STUDIO_UPLOAD_URL='https://www.tiktok.com/tiktokstudio/upload';
const PUBLISHER_MEDIA_LIMIT=300*1024*1024;
const PUBLISHER_SINGLE_UPLOAD_LIMIT=50*1024*1024;
const PUBLISHER_MULTIPART_CHUNK=25*1024*1024;
const PUBLISHER_MEDIA_TTL=35*24*60*60*1000;
let publisherView=null;

function publisherViewIsActive(view){
  return publisherView===view&&currentView==='programador'&&currentPage?.id===view.pageId&&
    TOKEN===view.token&&document.getElementById('publisherView')===view.root;
}

function viewProgramador(){
  // Los refrescos de analítica y el resize no deben reemplazar un formulario activo.
  if(publisherView&&publisherViewIsActive(publisherView)) return;
  const body=document.getElementById('viewBody');
  body.innerHTML=`<div id="publisherView" class="publisher">
    <section class="card-box publisher-panel" aria-labelledby="publisherConnectTitle">
      <h2 id="publisherConnectTitle">Conexión al Worker</h2>
      <form id="publisherConnectionForm">
        <fieldset id="publisherConnectionFields" class="publisher-fields">
          <div class="form-grid two">
            <div class="form-field"><label for="publisherUrl">URL del Worker</label><input id="publisherUrl" name="url" type="url" placeholder="https://nombre.workers.dev" required></div>
            <div class="form-field"><label for="publisherApiKey">API Key</label><input id="publisherApiKey" name="apiKey" type="password" autocomplete="off" required></div>
          </div>
          <div class="publisher-actions">
            <button type="submit" class="ctrl-btn">Probar conexión</button>
            <button type="button" class="ctrl-btn" id="publisherSync">Sincronizar páginas con el Worker</button>
          </div>
        </fieldset>
      </form>
      <p class="publisher-note">Probar conexión guarda la configuración en este navegador. La sincronización envía al Worker el token de Meta para conectar tus páginas autorizadas.</p>
      <p id="publisherAccount" class="publisher-account" role="status"></p>
      <div id="publisherTikTok" class="publisher-actions"></div>
      <p id="publisherConnectionFeedback" class="publisher-feedback" role="status"></p>
    </section>
    <section class="card-box publisher-panel" aria-labelledby="publisherComposeTitle">
      <h2 id="publisherComposeTitle">Programar publicación</h2>
      <p class="publisher-note">Destino · <strong>${esc(currentPage.name)}</strong></p>
      <form id="publisherPostForm">
        <fieldset id="publisherPostFields" class="publisher-fields" disabled>
          <fieldset class="publisher-networks"><legend>Redes de destino</legend>
            <label><input type="checkbox" name="fb" checked> Facebook</label>
            <label><input type="checkbox" name="ig" disabled> Instagram</label>
            <label><input type="checkbox" name="tt"> <span id="publisherTikTokMode">TikTok (asistido)</span></label>
          </fieldset>
          <div class="form-grid two">
            <div class="form-field"><label for="publisherFormat">Formato</label><select id="publisherFormat" name="format">${Object.entries(PUBLISHER_FORMATS).map(([value,label])=>`<option value="${value}">${label}</option>`).join('')}</select></div>
            <div class="form-field"><label for="publisherDate">Fecha y hora · Hermosillo</label><input id="publisherDate" name="date" type="datetime-local" required></div>
            <div class="form-field span-2"><label for="publisherCaption">Texto de la publicación</label><textarea id="publisherCaption" name="caption" rows="4"></textarea></div>
            <div class="form-field"><label for="publisherFiles">Archivos</label><input id="publisherFiles" name="mediaFiles" type="file" accept="image/*,video/*" multiple><small>Hasta 300 MB por archivo (subida automática por partes >50 MB). Programa con menos de 35 días de anticipación.</small></div>
            <div class="form-field"><label for="publisherUrls">URLs HTTPS</label><textarea id="publisherUrls" name="mediaUrls" rows="2" spellcheck="false"></textarea><small>Una URL pública por línea. Se añadirá después de los archivos.</small></div>
          </div>
          <label class="check-row"><input type="checkbox" name="autoPublish" checked> Autopublicación directa</label>
          <p class="publisher-note">Desactívala para guardar un borrador que requiere aprobación.</p>
          <div class="publisher-actions"><button class="publisher-primary" type="submit">Programar</button></div>
        </fieldset>
      </form>
      <p id="publisherPostFeedback" class="publisher-feedback" role="status"></p>
    </section>
    <section class="card-box publisher-panel" aria-labelledby="publisherQueueTitle">
      <div class="publisher-queue-header">
        <h2 id="publisherQueueTitle">Cola de publicaciones</h2>
        <div class="publisher-actions">
          <label class="period-control" for="publisherFilter">Estado<select class="period-select" id="publisherFilter"><option value="">Todos</option>${PUBLISHER_QUEUE_STATES.map(status=>`<option value="${status}">${PUBLISHER_STATES[status]}</option>`).join('')}</select></label>
          <button class="ctrl-btn" id="publisherReload" type="button">Actualizar cola</button>
        </div>
      </div>
      <p class="publisher-note">Hora de Hermosillo · Hasta 100 publicaciones por consulta</p>
      <p id="publisherQueueFeedback" class="publisher-feedback" role="status"></p>
      <p id="publisherQueueStatus" class="publisher-feedback" role="status"></p>
      <div id="publisherQueue" class="publisher-queue"></div>
    </section>
  </div>`;

  const root=document.getElementById('publisherView');
  const find=id=>root.querySelector(`#publisher${id}`);
  const view={
    root,pageId:currentPage.id,token:TOKEN,config:LS.publisher,accounts:[],account:null,checked:false,
    busy:false,posts:[],connectionForm:find('ConnectionForm'),connectionFields:find('ConnectionFields'),
    sync:find('Sync'),accountStatus:find('Account'),tiktok:find('TikTok'),tiktokMode:find('TikTokMode'),connectionFeedback:find('ConnectionFeedback'),
    postForm:find('PostForm'),postFields:find('PostFields'),postFeedback:find('PostFeedback'),
    filter:find('Filter'),reload:find('Reload'),queue:find('Queue'),
    queueFeedback:find('QueueFeedback'),queueStatus:find('QueueStatus')
  };
  publisherView=view;
  view.connectionForm.elements.url.value=view.config.url;
  view.connectionForm.elements.apiKey.value=view.config.apiKey;
  view.connectionForm.addEventListener('submit',event=>{event.preventDefault();testPublisherConnection(view);});
  view.connectionForm.addEventListener('input',()=>updatePublisherControls(view));
  view.sync.addEventListener('click',()=>syncPublisherAccounts(view));
  view.tiktok.addEventListener('click',event=>{
    const button=event.target.closest('button[data-tiktok-action]');
    if(button) changePublisherTikTok(view,button.dataset.tiktokAction,button.dataset.channelId);
  });
  view.postForm.addEventListener('submit',event=>{event.preventDefault();schedulePublisherPost(view);});
  view.postForm.addEventListener('change',event=>{
    if(event.target.name==='format') updatePublisherControls(view);
  });
  view.filter.addEventListener('change',()=>reloadPublisherQueue(view));
  view.reload.addEventListener('click',()=>reloadPublisherQueue(view));
  view.queue.addEventListener('click',event=>{
    const button=event.target.closest('button[data-publisher-action]');
    if(button) changePublisherPost(view,button.dataset.postId,button.dataset.publisherAction);
  });
  updatePublisherControls(view);
  if(view.config.url&&view.config.apiKey){
    return runPublisherTask(view,view.connectionFeedback,'Consultando páginas sincronizadas…',async()=>{
      await loadPublisherAccounts(view);
      setPublisherFeedback(view,view.connectionFeedback,'');
      await refreshPublisherQueue(view);
    });
  }
  view.queueStatus.textContent='Configura la conexión para consultar la cola.';
}

function publisherOrigin(value){
  let url;
  try{url=new URL(value);}catch{throw new Error('Introduce una URL válida para el Worker.');}
  const isLocal=url.protocol==='http:'&&(url.hostname==='localhost'||url.hostname==='127.0.0.1');
  if((url.protocol!=='https:'&&!isLocal)||url.username||url.password||url.pathname!=='/'||url.search||url.hash){
    throw new Error('Usa la URL base HTTPS del Worker (o http://localhost para pruebas locales), sin ruta, credenciales ni parámetros.');
  }
  return url.origin;
}

async function publisherRequest(config,path,{method='GET',json,form,body,contentType}={}){
  const headers={};
  if(path.startsWith('/api/')) headers.Authorization=`Bearer ${config.apiKey}`;
  if(json!==undefined) headers['Content-Type']='application/json';
  else if(contentType) headers['Content-Type']=contentType;
  const response=await fetch(`${publisherOrigin(config.url)}${path}`,{
    method,headers,body:body??form??(json===undefined?undefined:JSON.stringify(json)),redirect:'error'
  });
  const payload=await response.json().catch(()=>null);
  if(!response.ok||!payload||payload.error){
    throw new Error(payload?.error||`El Worker devolvió una respuesta inesperada (HTTP ${response.status}).`);
  }
  return payload;
}

function redactPublisherSecrets(view,message){
  let safeMessage=String(message);
  for(const secret of [view.config.apiKey,view.token]){
    if(secret) safeMessage=safeMessage.replaceAll(secret,'[oculto]');
  }
  return safeMessage;
}

function setPublisherFeedback(view,element,message,isError=false){
  if(!publisherViewIsActive(view)) return;
  element.textContent=redactPublisherSecrets(view,message);
  element.classList.toggle('publisher-error',isError);
}

function updatePublisherControls(view){
  const configured=Boolean(view.config.url&&view.config.apiKey);
  const {url,apiKey}=view.connectionForm.elements;
  const connectionEdited=url.value.trim()!==view.config.url||apiKey.value.trim()!==view.config.apiKey;
  const unavailable=view.busy||connectionEdited;
  view.connectionFields.disabled=view.busy;
  view.sync.disabled=unavailable||!configured||!view.token;
  view.postFields.disabled=unavailable||!view.account;
  view.postForm.elements.ig.disabled=!view.account?.igUserId;
  if(!view.account?.igUserId) view.postForm.elements.ig.checked=false;
  const {format,tt,caption,mediaFiles}=view.postForm.elements;
  const isStory=format.value==='story_image'||format.value==='story_video';
  tt.disabled=isStory;
  if(isStory) tt.checked=false;
  caption.disabled=isStory;
  caption.placeholder=isStory?'Integra el texto en la imagen o el video.':'';
  mediaFiles.multiple=!isStory;
  mediaFiles.accept=isStory?(format.value==='story_image'?'image/*':'video/*'):'image/*,video/*';
  view.filter.disabled=view.reload.disabled=unavailable||!configured||!view.checked;
  for(const container of [view.queue,view.tiktok]){
    container.querySelectorAll('button').forEach(button=>{button.disabled=unavailable;});
  }
  view.tiktokMode.textContent=isTikTokAutomatic(view.account,format.value)
    ? `TikTok (automático · @${view.account.ttUsername})`:'TikTok (asistido)';
  const ig=view.account?.igUsername?` (@${view.account.igUsername})`:'';
  view.accountStatus.textContent=view.account
    ? `Página activa sincronizada · ${view.account.igUserId?`Instagram Business vinculado${ig}`:'Sin Instagram Business vinculado'}`
    : view.checked?'Página activa sin sincronizar.':'Sincronización de la página activa sin verificar.';
}

async function runPublisherTask(view,feedback,progress,task){
  if(!publisherViewIsActive(view)||view.busy) return;
  view.busy=true;
  updatePublisherControls(view);
  setPublisherFeedback(view,feedback,progress);
  try{await task();}
  catch(error){setPublisherFeedback(view,feedback,error.message,true);}
  finally{
    if(publisherViewIsActive(view)){
      view.busy=false;
      updatePublisherControls(view);
    }
  }
}

async function loadPublisherAccounts(view){
  const {accounts}=await publisherRequest(view.config,'/api/accounts');
  if(!publisherViewIsActive(view)) return;
  view.accounts=accounts;
  view.account=accounts.find(account=>String(account.pageId)===String(view.pageId))||null;
  view.checked=true;
  renderPublisherTikTok(view);
}

function isTikTokAutomatic(account,mediaType){
  return Boolean(account?.ttAutomatic)&&TIKTOK_AUTO_FORMATS.includes(mediaType);
}

function renderPublisherTikTok(view,channels=null){
  const button=(action,label,id='')=>`<button class="ctrl-btn" type="button" data-tiktok-action="${action}" data-channel-id="${esc(id)}">${esc(label)}</button>`;
  if(!view.account) view.tiktok.innerHTML='';
  else if(view.account.ttChannelId){
    const state=view.account.ttAutomatic?'TikTok automático para videos':'TikTok enlazado · Falta la clave de Buffer en el Worker';
    view.tiktok.innerHTML=`<span class="publisher-note">${state} · <strong>@${esc(view.account.ttUsername)}</strong></span>${button('disconnect','Desconectar TikTok')}`;
  }else if(channels){
    view.tiktok.innerHTML=channels.length
      ? `<span class="publisher-note">Elige la cuenta de este cliente</span>${channels.map(channel=>button('connect',`@${channel.username}`,channel.id)).join('')}`
      : '<span class="publisher-note">No hay cuentas de TikTok libres en Buffer. Conéctala primero en buffer.com.</span>';
  }else view.tiktok.innerHTML=button('list','Conectar TikTok automático');
}

function changePublisherTikTok(view,action,channelId){
  if(!view.account) return;
  return runPublisherTask(view,view.connectionFeedback,'Consultando TikTok…',async()=>{
    if(action==='list'){
      const {channels}=await publisherRequest(view.config,'/api/tiktok/channels');
      if(!publisherViewIsActive(view)) return;
      const linked=new Set(view.accounts.map(account=>account.ttChannelId));
      renderPublisherTikTok(view,channels.filter(channel=>channel.available&&!linked.has(channel.id)));
      setPublisherFeedback(view,view.connectionFeedback,'');
      return;
    }
    await publisherRequest(view.config,`/api/accounts/${encodeURIComponent(view.pageId)}/tiktok`,{
      method:'PUT',json:{channelId:action==='connect'?channelId:null}
    });
    if(!publisherViewIsActive(view)) return;
    await loadPublisherAccounts(view);
    setPublisherFeedback(view,view.connectionFeedback,action==='connect'?'TikTok automático conectado.':'TikTok vuelve al modo asistido.');
    await refreshPublisherQueue(view);
  });
}

function testPublisherConnection(view){
  return runPublisherTask(view,view.connectionFeedback,'Probando conexión…',async()=>{
    const fields=view.connectionForm.elements;
    const config={url:publisherOrigin(fields.url.value.trim()),apiKey:fields.apiKey.value.trim(),defaultTimezone:PUBLISHER_TIMEZONE};
    if(!config.apiKey) throw new Error('Introduce la API Key del Worker.');
    LS.savePublisher(config);
    view.config=config;
    fields.url.value=config.url;
    fields.apiKey.value=config.apiKey;
    view.checked=false;
    view.account=null;
    view.accounts=[];
    renderPublisherTikTok(view);
    view.posts=[];
    view.queue.innerHTML='';
    setPublisherFeedback(view,view.queueFeedback,'');
    setPublisherFeedback(view,view.queueStatus,'Pendiente de verificar la conexión.');
    updatePublisherControls(view);
    const health=await publisherRequest(config,'/health');
    if(!publisherViewIsActive(view)) return;
    if(!health.ok||health.service!=='social-dashboard-publisher') throw new Error('La URL no corresponde al Worker de publicación.');
    await loadPublisherAccounts(view);
    setPublisherFeedback(view,view.connectionFeedback,'Conexión verificada.');
    await refreshPublisherQueue(view);
  });
}

function syncPublisherAccounts(view){
  if(view.sync.disabled) return;
  return runPublisherTask(view,view.connectionFeedback,'Sincronizando páginas con el Worker…',async()=>{
    const {count}=await publisherRequest(view.config,'/api/accounts/connect',{
      method:'POST',json:{userAccessToken:view.token,defaultAutoPublish:true}
    });
    if(!publisherViewIsActive(view)) return;
    await loadPublisherAccounts(view);
    setPublisherFeedback(view,view.connectionFeedback,`Páginas sincronizadas · ${count}`);
    await refreshPublisherQueue(view);
  });
}

function readPublisherPost(view){
  const fields=view.postForm.elements;
  const platforms=Object.keys(PUBLISHER_NETWORKS).filter(key=>fields[key]?.checked&&!fields[key]?.disabled);
  const mediaType=fields.format.value;
  const isStory=mediaType==='story_image'||mediaType==='story_video';
  const caption=isStory?'':fields.caption.value;
  const scheduledAt=fields.date.value;
  const mediaUrls=fields.mediaUrls.value.split(/\r?\n/).map(url=>url.trim()).filter(Boolean);
  const files=Array.from(fields.mediaFiles.files);
  const count=mediaUrls.length+files.length;
  const isoDate=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(scheduledAt)?`${scheduledAt}:00`:scheduledAt;
  const scheduleMs=Date.parse(`${isoDate}-07:00`);
  if(!platforms.length) throw new Error('Selecciona Facebook, Instagram, TikTok o varias redes.');
  if(isStory&&platforms.includes('tt')) throw new Error('Selecciona Facebook o Instagram para programar una historia.');
  if(platforms.includes('tt')&&isTikTokAutomatic(view.account,mediaType)&&caption.length>TIKTOK_CAPTION_LIMIT){
    throw new Error(`TikTok admite hasta ${TIKTOK_CAPTION_LIMIT} caracteres de texto con video.`);
  }
  if(!Number.isFinite(scheduleMs)) throw new Error('Introduce una fecha y hora válidas de Hermosillo.');
  if(mediaType==='text'){
    if(platforms.includes('ig')||platforms.includes('tt')) throw new Error('Instagram y TikTok requieren un formato con imagen o video.');
    if(!caption.trim()||count) throw new Error('Para el formato Texto, escribe el texto y retira los archivos y las URLs.');
  }else if(mediaType==='carousel'){
    if(count<2||(platforms.includes('ig')&&count>10)) throw new Error('El carrusel requiere al menos dos archivos y admite hasta diez en Instagram.');
  }else if(count!==1){
    throw new Error('Selecciona un archivo o indica una URL para este formato.');
  }
  for(const url of mediaUrls){
    let parsed;
    try{parsed=new URL(url);}catch{/* El aviso también cubre URLs sin protocolo. */}
    if(!/^https:\/\//i.test(url)||parsed?.protocol!=='https:'||parsed.username||parsed.password){
      throw new Error('Usa URLs HTTPS públicas sin credenciales.');
    }
  }
  if(files.length&&scheduleMs-Date.now()>=PUBLISHER_MEDIA_TTL) throw new Error('Usa URLs externas para programar archivos con 35 días de anticipación o más.');
  const imageOnly=mediaType==='image'||mediaType==='story_image'||(mediaType==='carousel'&&platforms.includes('fb'));
  const mediaPattern=imageOnly?/^image\//:mediaType==='carousel'?/^(image|video)\//:/^video\//;
  for(const file of files){
    if(!file.size||file.size>PUBLISHER_MEDIA_LIMIT) throw new Error('Cada archivo debe tener un tamaño mayor que cero y de hasta 300 MB.');
    if(!mediaPattern.test(file.type)) throw new Error('El tipo de archivo no corresponde al formato. Facebook admite imágenes en carrusel.');
    if(mediaType==='story_image'&&platforms.includes('ig')&&file.type!=='image/jpeg'){
      throw new Error('Usa una imagen JPEG para la historia de Instagram.');
    }
    if(mediaType==='story_image'&&platforms.includes('fb')&&file.size>10*1024*1024){
      throw new Error('La imagen de una historia de Facebook admite hasta 10 MB.');
    }
  }
  const post={
    pageId:view.pageId,platforms,mediaType,caption,mediaUrls,r2Keys:[],scheduledAt,
    timezone:view.config.defaultTimezone,autoPublish:fields.autoPublish.checked,createdBy:'dashboard'
  };
  return {post,files};
}

async function uploadPublisherFile(view,file){
  if(file.size<=PUBLISHER_SINGLE_UPLOAD_LIMIT){
    const form=new FormData();
    form.append('file',file);
    return publisherRequest(view.config,'/api/media',{method:'POST',form});
  }
  const started=await publisherRequest(view.config,'/api/media/multipart/start',{
    method:'POST',
    json:{filename:file.name,contentType:file.type||'video/mp4',sizeBytes:file.size}
  });
  const parts=[];
  const totalParts=Math.ceil(file.size/PUBLISHER_MULTIPART_CHUNK);
  try{
    for(let partNumber=1;partNumber<=totalParts;partNumber++){
      if(!publisherViewIsActive(view)){
        await publisherRequest(view.config,`/api/media/multipart/abort?key=${encodeURIComponent(started.key)}&uploadId=${encodeURIComponent(started.uploadId)}`,{method:'DELETE'}).catch(()=>{});
        return null;
      }
      setPublisherFeedback(view,view.postFeedback,`Subiendo ${file.name} (${partNumber}/${totalParts})…`);
      const start=(partNumber-1)*PUBLISHER_MULTIPART_CHUNK;
      const chunk=file.slice(start,Math.min(file.size,start+PUBLISHER_MULTIPART_CHUNK));
      const uploaded=await publisherRequest(
        view.config,
        `/api/media/multipart/part?key=${encodeURIComponent(started.key)}&uploadId=${encodeURIComponent(started.uploadId)}&partNumber=${partNumber}`,
        {method:'PUT',body:chunk,contentType:'application/octet-stream'}
      );
      parts.push({partNumber:uploaded.partNumber??partNumber,etag:uploaded.etag});
    }
    return await publisherRequest(view.config,'/api/media/multipart/complete',{
      method:'POST',
      json:{key:started.key,uploadId:started.uploadId,parts,contentType:file.type||'video/mp4',sizeBytes:file.size}
    });
  }catch(err){
    await publisherRequest(view.config,`/api/media/multipart/abort?key=${encodeURIComponent(started.key)}&uploadId=${encodeURIComponent(started.uploadId)}`,{method:'DELETE'}).catch(()=>{});
    throw err;
  }
}

function schedulePublisherPost(view){
  if(view.postFields.disabled) return;
  return runPublisherTask(view,view.postFeedback,'Guardando publicación…',async()=>{
    const {post,files}=readPublisherPost(view);
    const uploadedUrls=[];
    for(const file of files){
      const media=await uploadPublisherFile(view,file);
      if(!media||!publisherViewIsActive(view)) return;
      uploadedUrls.push(media.url);
      post.r2Keys.push(media.key);
    }
    post.mediaUrls.unshift(...uploadedUrls);
    const {post:created}=await publisherRequest(view.config,'/api/posts',{method:'POST',json:post});
    if(!publisherViewIsActive(view)) return;
    view.postForm.reset();
    view.filter.value='';
    const message=created.status==='draft'?'Borrador guardado.':'Publicación programada.';
    setPublisherFeedback(view,view.postFeedback,message);
    await refreshPublisherQueue(view);
  });
}

const publisherDateFormatter=new Intl.DateTimeFormat('es-MX',{
  dateStyle:'medium',timeStyle:'short',timeZone:PUBLISHER_TIMEZONE,hourCycle:'h23'
});

function publisherPostActions(post,account){
  if(['published','cancelled','processing'].includes(post.status)) return [];
  const actions=[];
  const needsTikTokDone=post.platforms.includes('tt')&&post.ttStatus!=='published';
  const hasFailedMeta=post.fbStatus==='failed'||post.igStatus==='failed';
  if(post.status==='awaiting_manual'){
    if(post.ttStatus==='ready'&&isTikTokAutomatic(account,post.mediaType)) actions.push(['tiktok-auto','Publicar en TikTok automáticamente']);
    if(needsTikTokDone) actions.push(['tiktok-done','✓ Marcar publicado en TikTok']);
    if(account&&hasFailedMeta) actions.push(['approve','Reintentar']);
    actions.push(['cancel','Cancelar']);
    return actions;
  }
  if(account){
    actions.push(['publish','Publicar ahora']);
    if(post.status==='draft') actions.push(['approve','Aprobar']);
    if(['failed','partial'].includes(post.status)) actions.push(['approve','Reintentar']);
    if(needsTikTokDone) actions.push(['tiktok-done','✓ Marcar publicado en TikTok']);
  }
  actions.push(['cancel','Cancelar']);
  return actions;
}

function publisherDownloadUrl(url){
  try{
    const parsed=new URL(url);
    if(parsed.pathname.startsWith('/media/')) parsed.searchParams.set('download','1');
    return parsed.toString();
  }catch{return url;}
}

function renderTikTokAssistBar(post,view){
  if(!post.platforms.includes('tt')||post.status==='cancelled'||['published','processing'].includes(post.ttStatus)) return '';
  if(post.ttStatus==='pending'&&isTikTokAutomatic(view.account,post.mediaType)) return '';
  const urls=Array.isArray(post.mediaUrls)?post.mediaUrls:[];
  const downloads=urls.map((url,idx)=>`<a class="ctrl-btn tt-assist-link" href="${esc(publisherDownloadUrl(url))}" target="_blank" rel="noopener" download>${urls.length>1?`⬇ Archivo ${idx+1}`:'⬇ Descargar archivo'}</a>`).join('');
  const copyBtn=post.caption?`<button class="ctrl-btn" type="button" data-publisher-action="copy-caption" data-post-id="${esc(post.id)}" ${view.busy?'disabled':''}>📋 Copiar caption</button>`:'';
  return `<div class="publisher-tt-assist">
    <div class="publisher-tt-assist-title">🎵 Entrega asistida para TikTok (PC y celular)</div>
    <div class="publisher-actions">${downloads}${copyBtn}<a class="ctrl-btn tt-assist-link" href="${TIKTOK_STUDIO_UPLOAD_URL}" target="_blank" rel="noopener">↗ Abrir TikTok Studio</a></div>
  </div>`;
}

function publisherStatusLabel(status){return Object.hasOwn(PUBLISHER_STATES,status)?PUBLISHER_STATES[status]:status;}

function publisherPostStatusBadge(post){
  const base=publisherStatusLabel(post.status);
  if(post.status==='awaiting_manual'&&(post.fbStatus==='failed'||post.igStatus==='failed')){
    return `${base} · Error en Meta`;
  }
  return base;
}

function renderPublisherPost(post,view){
  const scheduled=new Date(post.scheduledAt);
  const date=Number.isFinite(scheduled.getTime())?publisherDateFormatter.format(scheduled):'Fecha sin confirmar';
  const format=Object.hasOwn(PUBLISHER_FORMATS,post.mediaType)?PUBLISHER_FORMATS[post.mediaType]:post.mediaType;
  const origin=post.createdBy==='dashboard'?'Dashboard':'IA';
  const visibleNetworks=Object.entries(PUBLISHER_NETWORKS).filter(([key])=>key!=='tt'||post.platforms.includes('tt'));
  const networks=visibleNetworks.map(([key,label])=>{
    const active=post.platforms.includes(key);
    const error=active?post[`${key}Error`]:null;
    const status=active?publisherStatusLabel(post[`${key}Status`]):'Sin destino';
    const link=key==='tt'&&/^https:\/\//i.test(post.ttPostUrl||'')
      ? ` · <a href="${esc(post.ttPostUrl)}" target="_blank" rel="noopener">Ver en TikTok</a>`:'';
    return `<div><dt class="publisher-network ${key}">${label}</dt><dd>${esc(status)||'—'}${link}${error?`<span class="publisher-error">${esc(redactPublisherSecrets(view,error))}</span>`:''}</dd></div>`;
  }).join('');
  const actions=publisherPostActions(post,view.account).map(([action,label])=>
    `<button class="ctrl-btn" type="button" data-publisher-action="${action}" data-post-id="${esc(post.id)}" ${view.busy?'disabled':''}>${label}</button>`
  ).join('');
  return `<article class="publisher-post">
    <div class="publisher-post-header"><h3>${esc(date)}</h3><span class="publisher-status">${esc(publisherPostStatusBadge(post))}</span></div>
    <p class="publisher-note">${esc(format)} · ${origin}</p>
    ${post.caption?`<p class="publisher-caption">${esc(post.caption)}</p>`:''}
    <dl class="publisher-post-networks">${networks}</dl>
    ${renderTikTokAssistBar(post,view)}
    ${actions?`<div class="publisher-actions">${actions}</div>`:''}
  </article>`;
}

async function refreshPublisherQueue(view){
  if(!publisherViewIsActive(view)) return;
  const params=new URLSearchParams({pageId:view.pageId});
  if(view.filter.value) params.set('status',view.filter.value);
  setPublisherFeedback(view,view.queueStatus,'Consultando la cola…');
  view.posts=[];
  view.queue.innerHTML='';
  try{
    const {posts}=await publisherRequest(view.config,`/api/posts?${params}`);
    if(!publisherViewIsActive(view)) return;
    view.posts=posts.filter(post=>String(post.pageId)===String(view.pageId));
    view.queue.innerHTML=view.posts.map(post=>renderPublisherPost(post,view)).join('');
    setPublisherFeedback(view,view.queueStatus,view.posts.length?'':'No hay publicaciones para este filtro.');
  }catch(error){setPublisherFeedback(view,view.queueStatus,error.message,true);}
}

function reloadPublisherQueue(view){
  return runPublisherTask(view,view.queueFeedback,'',()=>refreshPublisherQueue(view));
}

function changePublisherPost(view,id,action){
  const post=view.posts.find(item=>String(item.id)===id);
  if(!post) return;
  if(action==='copy-caption'){
    if(navigator.clipboard?.writeText){
      navigator.clipboard.writeText(post.caption||'').then(()=>setPublisherFeedback(view,view.queueFeedback,'Caption copiado para TikTok.')).catch(()=>setPublisherFeedback(view,view.queueFeedback,'No se pudo copiar automáticamente al portapapeles.',true));
    }else{
      setPublisherFeedback(view,view.queueFeedback,'Copia el texto directamente desde la tarjeta.');
    }
    return;
  }
  if(!publisherPostActions(post,view.account).some(([key])=>key===action)) return;
  return runPublisherTask(view,view.queueFeedback,'Actualizando publicación…',async()=>{
    const path=`/api/posts/${encodeURIComponent(id)}`;
    let message;
    if(action==='publish'){
      const {post:updated}=await publisherRequest(view.config,`${path}/publish-now`,{method:'POST'});
      message=`Resultado del envío · ${publisherStatusLabel(updated.status)}`;
    }else if(action==='tiktok-done'){
      const {post:updated}=await publisherRequest(view.config,`${path}/tiktok-done`,{method:'POST',json:{}});
      message=`TikTok marcado como publicado · ${publisherStatusLabel(updated.status)}`;
    }else if(action==='tiktok-auto'){
      await publisherRequest(view.config,path,{method:'PATCH',json:{approved:true,status:'scheduled',retryTikTok:true}});
      message='El video se enviará a TikTok en el siguiente minuto.';
    }else if(action==='approve'){
      await publisherRequest(view.config,path,{method:'PATCH',json:{approved:true,status:'scheduled'}});
      message=post.status==='draft'?'Publicación aprobada.':'Reintento programado.';
    }else{
      await publisherRequest(view.config,path,{method:'DELETE'});
      message='Publicación cancelada.';
    }
    setPublisherFeedback(view,view.queueFeedback,message);
    await refreshPublisherQueue(view);
  });
}
