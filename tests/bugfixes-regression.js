const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const root=path.resolve(__dirname,'..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
assert.match(html,/instagram_basic/,'El modal del token debe mencionar instagram_basic');
assert.match(html,/instagram_manage_insights/,'El modal del token debe mencionar instagram_manage_insights');

const chartsSource=fs.readFileSync(path.join(root,'assets/js/charts.js'),'utf8');
assert.doesNotMatch(chartsSource,/Share Tech Mono/,'charts.js debe usar JetBrains Mono');

const memory=new Map();
const elements={
  viewBody:{innerHTML:''},
  tblWrap:{innerHTML:''},
  tblWrapA:{innerHTML:''},
  tblWrapB:{innerHTML:''},
  rptTitle:{textContent:''},
  rptDescription:{textContent:''},
  rptText:{textContent:''},
  rptModal:{style:{display:'none'}}
};

const context=vm.createContext({
  console,Date,Math,Number,String,Set,Map,JSON,Promise,setTimeout,clearTimeout,
  localStorage:{getItem:key=>memory.has(key)?memory.get(key):null,setItem:(key,value)=>memory.set(key,String(value))},
  window:{addEventListener:()=>{},_pt:{'page-1':'token'}},
  document:{getElementById:id=>elements[id]||null,querySelectorAll:()=>[]},
  navigator:{},SAVED_TOKEN:'',alert:msg=>{throw new Error(msg);},confirm:()=>true
});

for(const file of ['assets/js/state.js','assets/js/utils.js','assets/js/storage.js','assets/js/meta-api.js','assets/js/charts.js','assets/js/views.js','assets/js/reports.js','assets/js/laboratory.js']){
  vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file});
}

(async()=>{
  // 1) Respaldo completo v2 + compatibilidad v1
  vm.runInContext(`
    currentPage={id:'page-1',name:'Cliente'};
    LS.paid={'fb-1':true};
    LS.snaps={'page-1':[{date:'2026-01-01',fans:100,igFans:50,avgEng:5}]};
    LS.pairs=[{fb:'fb-1',ig:'ig-1',auto:true}];
    LS.rejected=['fb-2|ig-2'];
    LS.personas={'page-1':[{id:'p1',name:'Buyer'}]};
    LS.outcomes={'fb-1':{messages:3}};
    globalThis.__backup=buildBackupPayload([{key:'page-1|fb-1|2026-01-01',pageId:'page-1',postId:'fb-1',capturedAt:'2026-01-01T00:00:00Z'}]);
  `,context);
  assert.equal(context.__backup.version,2);
  assert.equal(context.__backup.paid['fb-1'],true);
  assert.equal(context.__backup.snaps['page-1'][0].igFans,50);
  assert.equal(context.__backup.pairs.length,1);
  assert.equal(context.__backup.rejected[0],'fb-2|ig-2');

  vm.runInContext(`
    LS.paid={};LS.snaps={};LS.pairs=[];LS.rejected=[];LS.personas={};LS.outcomes={};
    cache={'page-1':{posts:[{id:'fb-1',_paid:false}]}};
    restorePostSnapshots=async rows=>{globalThis.__restoredRows=rows;};
  `,context);
  await vm.runInContext(`applyBackupPayload(__backup)`,context);
  assert.equal(vm.runInContext("LS.paid['fb-1']",context),true);
  assert.equal(vm.runInContext("cache['page-1'].posts[0]._paid",context),true);
  assert.equal(vm.runInContext("LS.snaps['page-1'][0].igFans",context),50);
  assert.equal(vm.runInContext("LS.pairs.length",context),1);
  assert.equal(context.__restoredRows.length,1);

  // 2) togglePaid en fila combinada FB+IG actualiza ambos posts reales
  vm.runInContext(`
    renderView=()=>{};
    LS.paid={};
    LS.pairs=[{fb:'fb-1',ig:'ig-1',auto:true}];
    cache={'page-1':{posts:[{id:'fb-1',_paid:false},{id:'ig-1',_paid:false}]}};
    togglePaid('pair_fb-1_ig-1');
  `,context);
  assert.equal(vm.runInContext("LS.paid['fb-1']",context),true);
  assert.equal(vm.runInContext("LS.paid['ig-1']",context),true);
  assert.equal(vm.runInContext("LS.paid['pair_fb-1_ig-1']",context),undefined);
  assert.equal(vm.runInContext("cache['page-1'].posts.every(p=>p._paid)",context),true);

  vm.runInContext(`togglePaid('pair_fb-1_ig-1');`,context);
  assert.equal(vm.runInContext("cache['page-1'].posts.some(p=>p._paid)",context),false);

  // 3) combineMode alinea gráficas y tablas + sin clases CSS inválidas
  vm.runInContext(`
    monthKey=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
    monthLabel=k=>{const [y,m]=k.split('-');return MONTHS_ES[Number(m)-1]+' '+y;};
    globalThis.__barCounts=[];
    drawBars=(posts,id)=>{__barCounts.push({id,count:posts.length});};
    LS.pairs=[{fb:'fb-1',ig:'ig-1',auto:true}];
    combineMode=true;platFilter='todos';compareFilter='todos';compareMonthA='2026-07';compareMonthB='2026-06';
    const d1=new Date('2026-07-05T12:00:00Z'),d2=new Date('2026-06-05T12:00:00Z');
    viewComparar({posts:[
      {id:'fb-1',_dt:d1,created_time:d1.toISOString(),_plat:'FB',_fmt:'Foto',_paid:false,_likes:5,_comments:1,_shares:1,_eng:7,_reach:100,_vviews:0,message:'FB'},
      {id:'ig-1',_dt:d1,created_time:d1.toISOString(),_plat:'IG',_fmt:'Video',_paid:false,_likes:8,_comments:2,_shares:0,_eng:10,_reach:120,_vviews:50,message:'IG'},
      {id:'fb-2',_dt:d2,created_time:d2.toISOString(),_plat:'FB',_fmt:'Foto',_paid:false,_likes:3,_comments:0,_shares:0,_eng:3,_reach:50,_vviews:0,message:'Jun'}
    ]});
  `,context);
  assert.equal(context.__barCounts[0].count,1,'En combineMode la gráfica de Mes A debe contar 1 pieza combinada');
  assert.doesNotMatch(elements.tblWrapA.innerHTML,/tag-foto \/ video/,'No debe emitir clases CSS inválidas en formato combinado');

  // 4) onerror en viewAnalisis no destruye la tarjeta .rank-post
  vm.runInContext(`
    P=data=>data.posts;
    LS.snaps={'page-1':[{date:'2026-07-01',fans:100,igFans:100}]};
    viewAnalisis({posts:[
      {id:'p1',_dt:new Date('2026-07-10T12:00:00Z'),created_time:'2026-07-10T12:00:00Z',_plat:'FB',_fmt:'Foto',_paid:false,_eng:10,_reach:100,full_picture:'https://example.com/a.jpg',message:'Post 1'}
    ]});
  `,context);
  assert.doesNotMatch(elements.viewBody.innerHTML,/this\.parentElement\.innerHTML/);
  assert.match(elements.viewBody.innerHTML,/this\.outerHTML=/);

  // 5) genReport respeta filtros activos, usa v5 e incluye igFans
  vm.runInContext(`
    pages=[{id:'page-1',name:'Cliente Demo'}];
    platFilter='ig';monthFilter='2026-07';
    P=data=>data.posts.filter(p=>p._plat==='IG'&&monthKey(p._dt)==='2026-07');
    cache={'page-1':{fans:1200,igFans:850,hasIG:true,posts:[
      {id:'fb-1',_dt:new Date('2026-07-05T12:00:00Z'),created_time:'2026-07-05T12:00:00Z',_plat:'FB',_fmt:'Foto',_paid:false,_likes:5,_comments:0,_shares:0,_eng:5,_reach:100,message:'FB'},
      {id:'ig-1',_dt:new Date('2026-07-06T12:00:00Z'),created_time:'2026-07-06T12:00:00Z',_plat:'IG',_fmt:'Video',_paid:false,_likes:9,_comments:1,_shares:0,_eng:10,_reach:100,message:'IG'}
    ]}};
    genReport('page-1');
  `,context);
  assert.match(elements.rptText.textContent,/REPORTE SOCIAL MEDIA \(v5\)/);
  assert.match(elements.rptText.textContent,/Seguidores IG: 850/);
  assert.match(elements.rptText.textContent,/Posts en reporte: 1 — FB: 0, IG: 1/);

  // 6) Paginación automática dentro de la ventana inicial de 4 meses
  vm.runInContext(`
    const nowIso=new Date().toISOString();
    pages=[{id:'page-2',name:'Cliente Paginado'}];
    cache={};
    getPageDataCache=async()=>null;
    savePageDataCache=async()=>{};
    recordSnapshot=()=>{};
    autoLinkSameDay=()=>{};
    fetchPageFollowerHistory=async()=>[];
    enrichFBPosts=async()=>({fb:[],fbVideo:[]});
    enrichIGPosts=async()=>({igPhoto:[],igVideo:[]});
    api=async path=>{
      if(path.includes('/posts?')) return {data:[{id:'fb-a',created_time:nowIso,message:'A',likes:{summary:{total_count:1}},comments:{summary:{total_count:0}},shares:{count:0}}],paging:{next:'https://graph.facebook.com/next-1'}};
      return {fan_count:50};
    };
    apiUrl=async url=>{
      if(url==='https://graph.facebook.com/next-1') return {data:[{id:'fb-b',created_time:nowIso,message:'B',likes:{summary:{total_count:2}},comments:{summary:{total_count:0}},shares:{count:0}}],paging:{}};
      return {data:[],paging:{}};
    };
  `,context);
  await vm.runInContext(`loadPageData('page-2')`,context);
  assert.equal(vm.runInContext("cache['page-2'].posts.length",context),2,'Debe seguir paging.next para completar los 4 meses iniciales');
  assert.equal(vm.runInContext("cache['page-2'].paging.fb",context),null,'Al agotar la paginación reciente paging.fb queda en null');

  console.log('Bugfixes regression test OK: respaldo v2, togglePaid combinado, combineMode, onerror, reporte v5 y paginación inicial.');
})().catch(error=>{console.error(error);process.exitCode=1;});
