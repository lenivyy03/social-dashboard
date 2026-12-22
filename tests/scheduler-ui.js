const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const html=read('index.html');
assert.match(html,/assets\/js\/scheduler\.js[\s\S]*assets\/js\/app\.js/);

function node(properties={}){
  const events=new Map();
  const element={
    disabled:false,value:'',textContent:'',innerHTML:'',style:{},
    classList:{toggle(){},add(){},remove(){}},
    addEventListener(type,handler){events.set(type,handler);},
    emit(type,event={}){
      assert(events.has(type),`Falta el listener ${type}`);
      return events.get(type)({preventDefault(){},...event});
    },
    querySelectorAll:()=>[]
  };
  return Object.defineProperties(element,Object.getOwnPropertyDescriptors(properties));
}

function createDOM(){
  const nodes=new Map();
  let body,root;
  function resetComposer(){
    this.elements={fb:node({checked:true}),ig:node({checked:false}),tt:node({checked:false}),format:node({value:'text'}),
      caption:node(),date:node(),mediaUrls:node(),mediaFiles:node({files:[]}),autoPublish:node({checked:true})};
  }
  const makeBody=()=>node({
    set innerHTML(markup){
      this.markup=markup;
      root=null;
      if(markup.includes('id="publisherView"')){
        const parts=new Map(Array.from(markup.matchAll(/id="(publisher\w+)"/g),([,id])=>[`#${id}`,node()]));
        const newConnection=node({elements:{url:node(),apiKey:node()}});
        const newCompose=node({reset:resetComposer});
        newCompose.reset();
        parts.set('#publisherConnectionForm',newConnection);
        parts.set('#publisherPostForm',newCompose);
        root=node({querySelector:selector=>parts.get(selector)});
      }
    },
    get innerHTML(){return this.markup;}
  });
  const document={getElementById(id){
    if(id==='viewBody') return body;
    if(id==='publisherView') return root;
    if(!nodes.has(id)) nodes.set(id,node());
    return nodes.get(id);
  },querySelectorAll:()=>[]};
  const content=document.getElementById('pgContent');
  Object.defineProperty(content,'innerHTML',{
    set(markup){this.markup=markup;body=makeBody();root=null;},get(){return this.markup;}
  });
  return {document,content,part:name=>root.querySelector(`#publisher${name}`)};
}

function deferred(){
  let resolve;
  const promise=new Promise(ready=>{resolve=ready;});
  return {promise,resolve};
}
const response=(payload,status=200)=>({ok:status<400,status,json:async()=>payload});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const storage=new Map();
const requests=[];
const a={pageId:'page-a',igUserId:'business-a',igUsername:'marca.a'};
const b={pageId:'page-b'};
const hostileCaption='<script>alert("caption")</script>';
const hostileError='<img src=x onerror=alert(1)> worker-key';
const preparePost=(id,status,overrides={})=>({id,pageId:a.pageId,status,caption:'Pieza '+id,
  platforms:['fb','ig'],scheduledAt:'2026-12-01T22:30:00.000Z',mediaType:'reel',
  createdBy:'ai',fbStatus:'pending',igStatus:'pending',...overrides});
let accounts=[b];
let posts=[preparePost('approved-next','draft',{caption:hostileCaption}),
  preparePost('shall-retry','partial',{fbStatus:'published',igStatus:'failed',igError:hostileError}),
  preparePost('done','published',{fbStatus:'published',igStatus:'published'})];
const dom=createDOM();
let pending=null;
const context=vm.createContext({
  URL,URLSearchParams,FormData,console,document:dom.document,
  window:{addEventListener(){}},setTimeout,clearTimeout,
  localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},
  loadPageData:async()=>{throw new Error('Meta Insights no disponible');},
  fetch(url,options){
    const target=new URL(url);
    const route=target.pathname;
    const {method,headers,body,redirect}=options;
    const json=typeof body==='string'?JSON.parse(body):undefined;
    requests.push({route,target,method,headers,json,body});
    assert.equal(target.origin,'https://worker.example');
    assert.equal(redirect,'error');
    if(route==='/health'){
      assert.equal(headers.Authorization,undefined);
      return response({ok:true,service:'social-dashboard-publisher'});
    }
    assert.equal(headers.Authorization,'Bearer worker-key');
    if(pending?.match(route,method,target)){
      const delayed=pending;
      pending=null;
      return delayed.promise;
    }
    if(route==='/api/accounts'&&method==='GET') return response({accounts});
    if(route==='/api/accounts/connect'){
      assert.equal(method,'POST');
      assert.deepEqual(json,{userAccessToken:'meta-token',defaultAutoPublish:true});
      accounts=[a,b];
      return response({connected:accounts,count:2});
    }
    if(route==='/api/tiktok/channels') return response({channels:[
      {id:'canal-libre',username:'libre<b>',available:true},
      {id:'canal-ocupado',username:'ocupado',available:true},
      {id:'canal-caido',username:'caido',available:false}
    ]});
    if(route==='/api/accounts/page-b/tiktok'){
      assert.equal(method,'PUT');
      Object.assign(b,{ttChannelId:json.channelId,ttUsername:json.channelId&&'libre',ttAutomatic:Boolean(json.channelId)});
      return response({pageId:'page-b'});
    }
    if(route==='/api/media'){
      assert.equal(method,'POST');
      assert.equal(headers['Content-Type'],undefined,'El navegador agrega el límite de multipart/form-data');
      assert.deepEqual(Array.from(body.keys()),['file']);
      assert.equal(body.get('file').name,'pieza.jpg');
      return response({key:'uploads/pieza.jpg',url:'https://worker.example/media/pieza.jpg?sig=firma'},201);
    }
    if(route==='/api/posts'&&method==='GET'){
      const pageId=target.searchParams.get('pageId');
      const status=target.searchParams.get('status');
      return response({posts:posts.filter(post=>post.pageId===pageId&&(!status||post.status===status))});
    }
    if(route==='/api/posts'&&method==='POST'){
      const post=preparePost('from-dashboard',json.autoPublish?'scheduled':'draft',json);
      posts.push(post);
      return response({post},201);
    }
    const [,id,suffix]=route.match(/^\/api\/posts\/([^/]+)(\/publish-now|\/tiktok-done)?$/)||[];
    const post=posts.find(post=>post.id===id);
    assert(post,`Ruta inesperada ${method} ${route}`);
    if(method==='POST'&&suffix==='/publish-now'){post.status='processing';return response({post});}
    if(method==='POST'&&suffix==='/tiktok-done'){post.ttStatus='published';post.status='published';return response({post});}
    if(method==='PATCH'){
      assert.deepEqual(json,id==='tt-retry'?{approved:true,status:'scheduled',retryTikTok:true}:{approved:true,status:'scheduled'});
      post.status='scheduled';
      return response({post});
    }
    assert.equal(method,'DELETE');
    post.status='cancelled';
    return response({ok:true,status:'cancelled'});
  }
});
const run=source=>vm.runInContext(source,context);
for(const file of ['state.js','utils.js','storage.js','scheduler.js','app.js']){
  vm.runInContext(read(`assets/js/${file}`),context,{filename:file});
}

function action(id,key){
  dom.part('Queue').emit('click',{target:{closest(){return {dataset:{postId:id,publisherAction:key}};}}});
  return tick();
}

async function main(){
  run(`
    TOKEN='meta-token';
    pages=[{id:'page-a',name:'Página A <Prueba>'},{id:'page-b',name:'Página B'}];
    selectPage('page-a',null,'programador');
  `);
  await tick();
  assert.match(dom.content.innerHTML,/data-v="programador"[^>]*>📅 Programador/);
  const body=dom.document.getElementById('viewBody');
  assert.match(body.innerHTML,/Página A &lt;Prueba&gt;/,'El Programador está disponible aunque fallen los Insights');
  assert.match(body.innerHTML,/name="apiKey" type="password"/);
  for(const id of ['platTabs','monthTabsWrap','loadMoreWrap']) assert.equal(dom.document.getElementById(id).style.display,'none');
  const connection=dom.part('ConnectionForm');
  assert.equal(dom.part('PostFields').disabled,true);
  connection.elements.url.value='https://worker.example/';
  connection.elements.apiKey.value='worker-key';
  connection.emit('submit');
  await tick();
  assert.deepEqual(requests.map(request=>request.route),['/health','/api/accounts','/api/posts']);
  const expectedConfig={url:'https://worker.example',apiKey:'worker-key',defaultTimezone:'America/Hermosillo'};
  assert.deepEqual(JSON.parse(storage.get('sd_publisher_cfg')),expectedConfig);
  assert.deepEqual(JSON.parse(run('JSON.stringify(loadPublisherConfig())')),expectedConfig);
  const backup=JSON.parse(run('JSON.stringify(buildBackupPayload())'));
  assert.equal(backup.version,2);
  assert.doesNotMatch(JSON.stringify(backup),/apiKey|worker-key|worker\.example|publisher|meta-token/);
  await run(`applyBackupPayload({version:2,publisher:{apiKey:'imported-secret'}})`);
  assert.deepEqual(JSON.parse(storage.get('sd_publisher_cfg')),expectedConfig);
  assert.match(dom.part('Account').textContent,/Página activa sin sincronizar/);
  assert.equal(dom.part('PostForm').elements.ig.disabled,true);

  dom.part('Sync').emit('click');
  await tick();
  assert.equal(requests.filter(request=>request.route==='/api/accounts/connect').length,1);
  assert.match(dom.part('Account').textContent,/Instagram Business vinculado \(@marca\.a\)/);
  assert.equal(dom.part('PostFields').disabled,false);
  const compose=dom.part('PostForm');
  const {elements}=compose;
  assert.equal(elements.ig.disabled,false);
  assert.equal(elements.autoPublish.checked,true);
  elements.ig.checked=true;
  elements.date.value=new Date().toISOString().slice(0,16);
  elements.caption.value='Nueva pieza';
  elements.format.value='carousel';
  elements.mediaUrls.value='https://images.example/segunda.jpg';
  elements.mediaFiles.files=[new File(['imagen'],'pieza.jpg',{type:'image/jpeg'})];
  elements.autoPublish.checked=false;
  run('renderView()');
  assert.equal(dom.part('PostForm'),compose,'Un refresco de analítica no borra el formulario');
  compose.emit('submit');
  await tick();
  const [upload,create,list]=requests.slice(-3);
  assert.deepEqual([upload.route,create.route,list.route],['/api/media','/api/posts','/api/posts']);
  assert.deepEqual(create.json,{
    pageId:a.pageId,platforms:['fb','ig'],mediaType:'carousel',caption:'Nueva pieza',
    mediaUrls:['https://worker.example/media/pieza.jpg?sig=firma','https://images.example/segunda.jpg'],
    r2Keys:['uploads/pieza.jpg'],scheduledAt:elements.date.value,timezone:'America/Hermosillo',
    createdBy:'dashboard',autoPublish:false
  });
  assert.match(dom.part('PostFeedback').textContent,/Borrador guardado/);
  const queue=dom.part('Queue');
  assert.match(queue.innerHTML,/15:30/,'La cola se formatea con la hora de Hermosillo');
  assert.match(queue.innerHTML,/Carrusel · Dashboard/);
  assert.match(queue.innerHTML,/Reel · IA/);
  assert.match(queue.innerHTML,/Publicar ahora/);
  assert.match(queue.innerHTML,/Aprobar/);
  assert.match(queue.innerHTML,/Reintentar/);
  assert.match(queue.innerHTML,/Cancelar/);
  assert.match(queue.innerHTML,/Publicado|Publicada/);
  assert.match(queue.innerHTML,/&lt;script&gt;/);
  assert.match(queue.innerHTML,/&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(queue.innerHTML,/<script>|<img |worker-key|data-post-id="done"/);
  const filter=dom.part('Filter');
  filter.value='draft';
  filter.emit('change');
  await tick();
  assert.equal(requests.at(-1).target.searchParams.get('status'),'draft');
  assert.doesNotMatch(queue.innerHTML,/shall-retry/);
  await action('approved-next','approve');
  assert.equal(requests.at(-2).method,'PATCH');
  assert.equal(requests.at(-2).route,'/api/posts/approved-next');
  assert.doesNotMatch(queue.innerHTML,/approved-next/);
  filter.value='';
  filter.emit('change');
  await tick();
  await action('shall-retry','approve');
  assert.equal(requests.at(-2).method,'PATCH');
  assert.match(dom.part('QueueFeedback').textContent,/Reintento programado/);
  await action('approved-next','publish');
  assert.equal(requests.at(-2).method,'POST');
  assert.equal(requests.at(-2).route,'/api/posts/approved-next/publish-now');
  assert.match(dom.part('QueueFeedback').textContent,/En proceso/);
  await action('from-dashboard','cancel');
  assert.equal(requests.at(-2).method,'DELETE');
  assert.equal(requests.at(-2).route,'/api/posts/from-dashboard');

  const storyFields=compose.elements;
  storyFields.format.value='story_image';
  storyFields.tt.checked=true;
  compose.emit('change',{target:{name:'format'}});
  assert.equal(storyFields.tt.disabled,true);
  assert.equal(storyFields.tt.checked,false);
  assert.equal(storyFields.caption.disabled,true);
  storyFields.date.value=elements.date.value;
  storyFields.ig.checked=true;
  storyFields.mediaUrls.value='https://images.example/historia.jpg';
  compose.emit('submit');
  await tick();
  assert.equal(requests.at(-2).json.mediaType,'story_image');
  assert.deepEqual(requests.at(-2).json.platforms,['fb','ig']);
  assert.match(queue.innerHTML,/Historia \(imagen\) · Dashboard/);
  assert.equal(compose.elements.tt.disabled,false);

  // Una consulta tardía de la primera página no reemplaza la cola de la segunda.
  const oldQueue=deferred();
  pending={...oldQueue,match:(route,method,target)=>route==='/api/posts'&&method==='GET'&&target.searchParams.get('pageId')===a.pageId};
  dom.part('Reload').emit('click');
  run(`selectPage('page-b',null,'programador')`);
  await tick();
  const queueB=dom.part('Queue');
  assert.equal(dom.part('PostForm').elements.ig.disabled,true);
  oldQueue.resolve(response({posts:[preparePost('stale','draft')]}));
  await tick();
  assert.doesNotMatch(queueB.innerHTML,/stale/);
  assert.match(dom.part('Account').textContent,/Sin Instagram Business vinculado/);

  // Si se abandona el formulario durante una subida, no se crea un post tardío.
  const oldUpload=deferred();
  pending={...oldUpload,match:route=>route==='/api/media'};
  const formB=dom.part('PostForm');
  formB.elements.date.value=elements.date.value;
  formB.elements.format.value='image';
  formB.elements.mediaFiles.files=elements.mediaFiles.files;
  formB.emit('submit');
  assert.equal(requests.at(-1).route,'/api/media');
  const before=posts.length;
  run(`setView('resumen');setView('programador')`);
  await tick();
  oldUpload.resolve(response({key:'viejo',url:'https://worker.example/media/viejo'}));
  await tick();
  assert.equal(posts.length,before);
  assert.equal(dom.part('PostFeedback').textContent,'');
  assert.equal(dom.part('PostFields').disabled,false);

  // Permite localhost/127.0.0.1 para wrangler dev pero rechaza http remoto
  assert.equal(run("publisherOrigin('http://127.0.0.1:8787/')"),'http://127.0.0.1:8787');
  assert.throws(()=>run("publisherOrigin('http://worker.example/')"),/HTTPS/);

  // Flujo TikTok asistido: barra con descarga ?download=1, TikTok Studio y confirmar publicado
  posts.push(preparePost('tt-ready','awaiting_manual',{
    pageId:'page-b',platforms:['fb','tt'],fbStatus:'published',igStatus:'skipped',ttStatus:'ready',
    mediaUrls:['https://worker.example/media/uploads%2Freel.mp4?exp=999&sig=abc']
  }));
  posts.push(preparePost('tt-meta-fail','awaiting_manual',{
    pageId:'page-b',platforms:['fb','tt'],fbStatus:'failed',fbError:'Error de Facebook',igStatus:'skipped',ttStatus:'ready',
    mediaUrls:['https://worker.example/media/uploads%2Freel2.mp4?exp=999&sig=def']
  }));
  dom.part('Reload').emit('click');
  await tick();
  assert.match(dom.part('Queue').innerHTML,/Entrega asistida para TikTok/);
  assert.match(dom.part('Queue').innerHTML,/Listo para TikTok · Error en Meta/);
  assert.match(dom.part('Queue').innerHTML,/download=1/);
  assert.match(dom.part('Queue').innerHTML,/tiktok\.com\/tiktokstudio\/upload/);
  await action('tt-ready','tiktok-done');
  assert.equal(requests.at(-2).route,'/api/posts/tt-ready/tiktok-done');
  assert.match(dom.part('QueueFeedback').textContent,/TikTok marcado como publicado/);

  // TikTok automático: elegir una cuenta libre, etiquetas por formato y reintento explícito.
  a.ttChannelId='canal-ocupado';
  const tiktok=dom.part('TikTok');
  const tiktokAction=(tiktokAction,channelId='')=>{
    tiktok.emit('click',{target:{closest:()=>({dataset:{tiktokAction,channelId}})}});
    return tick();
  };
  dom.part('ConnectionForm').emit('submit');
  await tick();
  assert.match(tiktok.innerHTML,/Conectar TikTok automático/);
  assert.equal(dom.part('TikTokMode').textContent,'TikTok (asistido)');
  await tiktokAction('list');
  assert.match(tiktok.innerHTML,/data-channel-id="canal-libre">@libre&lt;b&gt;/);
  assert.doesNotMatch(tiktok.innerHTML,/ocupado|caido/);
  posts.push(preparePost('tt-retry','awaiting_manual',{pageId:'page-b',platforms:['tt'],ttStatus:'ready',ttError:'Buffer respondió HTTP 422',mediaUrls:[]}));
  posts.push(preparePost('tt-foto','awaiting_manual',{pageId:'page-b',platforms:['tt'],mediaType:'image',ttStatus:'ready',mediaUrls:[]}));
  await tiktokAction('connect','canal-libre');
  assert.match(tiktok.innerHTML,/TikTok automático para videos[\s\S]*@libre/);
  const formTikTok=dom.part('PostForm');
  for(const [format,label] of [['reel','TikTok (automático · @libre)'],['image','TikTok (asistido)'],['video','TikTok (automático · @libre)']]){
    formTikTok.elements.format.value=format;
    formTikTok.emit('change',{target:{name:'format'}});
    assert.equal(dom.part('TikTokMode').textContent,label);
  }
  const queueTikTok=dom.part('Queue');
  assert.match(queueTikTok.innerHTML,/data-publisher-action="tiktok-auto" data-post-id="tt-retry"/);
  assert.doesNotMatch(queueTikTok.innerHTML,/data-publisher-action="tiktok-auto" data-post-id="tt-foto"/);
  assert.match(queueTikTok.innerHTML,/HTTP 422/);
  await action('tt-retry','tiktok-auto');
  assert.equal(requests.at(-2).method,'PATCH');

  posts=[preparePost('tt-auto','scheduled',{pageId:'page-b',platforms:['tt'],ttStatus:'pending',mediaUrls:[]})];
  for(const [status,ttStatus] of [['scheduled','pending'],['processing','processing'],['published','published']]){
    Object.assign(posts[0],{status,ttStatus,ttPostUrl:ttStatus==='published'?'https://www.tiktok.com/@libre/video/1':null});
    dom.part('Reload').emit('click');
    await tick();
    assert.doesNotMatch(queueTikTok.innerHTML,/Entrega asistida/);
  }
  assert.match(queueTikTok.innerHTML,/href="https:\/\/www\.tiktok\.com\/@libre\/video\/1"[^>]*>Ver en TikTok/);
  formTikTok.elements.date.value=elements.date.value;
  formTikTok.elements.fb.checked=false;
  formTikTok.elements.tt.checked=true;
  formTikTok.elements.caption.value='x'.repeat(2201);
  formTikTok.emit('submit');
  await tick();
  assert.match(dom.part('PostFeedback').textContent,/2200 caracteres/);
  await tiktokAction('disconnect');
  assert.match(tiktok.innerHTML,/Conectar TikTok automático/);
  assert.equal(dom.part('TikTokMode').textContent,'TikTok (asistido)');
  console.log('Programador UI OK: respaldo sin credenciales, conexión, archivos, cola, TikTok asistido y automático, acciones y carreras.');
}

main().catch(error=>{console.error(error);process.exitCode=1;});
