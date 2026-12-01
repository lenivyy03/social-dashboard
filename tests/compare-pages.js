const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const root=path.resolve(__dirname,'..'),elements={};
function mountCompareGrid(){
  const grid={
    innerHTML:'',
    setAttribute(name,value){this[name]=value;},
    querySelectorAll(selector){
      assert.equal(selector,'.cmp-card');
      return Array.from(this.innerHTML.matchAll(/<button [^>]*data-page-id="([^"]+)"/g),([,pageId])=>({
        dataset:{pageId},addEventListener:(type,listener)=>{assert.equal(type,'click');clicks[pageId]=listener;}
      }));
    }
  };
  elements.cGrid=grid;
  elements.cmpBars={getContext:()=>({}),replaceWith:message=>{grid.emptyChart=message;}};
  return grid;
}
const calls=[],clicks={},selected=[];
elements.pgContent={style:{},set innerHTML(value){this.shell=value;mountCompareGrid();}};
elements.welcome={style:{}};
elements.cmpBtn={classList:{add:()=>{}}};

const context=vm.createContext({
  calls,
  window:{addEventListener:()=>{},_pt:{cold:'page-auth'}},
  localStorage:{getItem:()=>null,setItem:()=>{}},
  document:{getElementById:id=>elements[id]||null,querySelectorAll:()=>[]},
  closeSB:()=>{},selectPage:id=>selected.push(id)
});
for(const file of ['state','utils','meta-api','views']){
  vm.runInContext(fs.readFileSync(path.join(root,'assets/js',file+'.js'),'utf8'),context,{filename:file});
}
const run=source=>vm.runInContext(source,context);
const plain=value=>JSON.parse(JSON.stringify(value));

(async()=>{
  run(`
    TOKEN='general-auth';
    pages=[
      {id:'cached',name:'Cuenta <Caché>',followers_count:40,fan_count:800,instagram_business_account:{id:'cached-ig'}},
      {id:'cold',name:'Cuenta nueva',followers_count:100,fan_count:900,instagram_business_account:{id:'cold-ig'}},
      {id:'partial',name:'IG parcial',followers_count:200,instagram_business_account:{id:'partial-ig'}},
      {id:'empty',name:'Sin publicaciones',followers_count:80}
    ];
    const cachePosts=[
      {_plat:'FB',_likes:8,_comments:1,_shares:1,_reach:200,_ins:{post_impressions_unique:200}},
      {_plat:'IG',_likes:19,_comments:1,_shares:60,_reach:100,_ins:{reach:100}},
      ...Array.from({length:14},()=>({_plat:'FB',_likes:10,_reach:400,_ins:{post_media_view:400}})),
      ...Array.from({length:15},()=>({_plat:'IG',_likes:20,_reach:500,_ins:{impressions:500}}))
    ];
    cache={cached:{posts:cachePosts,fbFollowers:50,fans:700,igFans:70}};
    const pending={};
    api=(path,token)=>new Promise((resolve,reject)=>{
      const key=path.split('?')[0];
      calls.push({path,token});
      pending[key]={resolve,reject};
    });
    setupCanvas=()=>{};
    barChartLabeled=(_ctx,_width,_height,values,labels)=>{globalThis.chart={values,labels};};
  `);
  const summary=await run('loadPageComparison(pages[0])');
  assert.equal(calls.length,0,'Una página en caché no consulta Meta');
  assert.deepEqual(plain(summary.followers),{FB:50,IG:70});
  assert.deepEqual(plain(summary.counts),{FB:15,IG:15});
  assert.equal(summary.avgEng,15,'Los compartidos de IG se omiten también en caché');
  assert.equal(summary.er,12.5);
  assert.equal(summary.erSample,2,'Excluye impresiones y vistas del ER real');

  const render=run('showCompare()');
  assert.equal(calls.length,7,'Los tres endpoints de cada página con IG arrancan antes de resolver cualquiera');
  assert(!calls.some(call=>call.path.includes('/cached')));
  assert(calls.filter(call=>call.path.includes('/cold')).every(call=>call.token==='page-auth'));
  assert(calls.filter(call=>/\/(posts|media)\?/.test(call.path)).every(call=>call.path.endsWith('limit=15')));
  assert.match(elements.pgContent.shell,/id="cGrid" aria-busy="true"/);
  run(`
    pending['/cold/posts'].resolve({data:[{likes:{summary:{total_count:7}},comments:{summary:{total_count:2}},shares:{count:1}}]});
    pending['/cold-ig/media'].resolve({data:[{like_count:20,comments_count:5}]});
    pending['/cold-ig'].resolve({followers_count:50});
    pending['/partial/posts'].resolve({data:[{likes:{summary:{total_count:6}}}]});
    pending['/partial-ig/media'].reject(new Error('IG media'));
    pending['/partial-ig'].resolve({followers_count:10});
    pending['/empty/posts'].resolve({data:[]});
  `);
  await render;
  const grid=elements.cGrid;
  assert.equal(grid['aria-busy'],'false');
  assert.match(grid.innerHTML,/type="button" class="cmp-card" data-page-id="cached"/);
  assert.match(grid.innerHTML,/Cuenta &lt;Caché&gt;/);
  assert.match(grid.innerHTML,/12\.50%[\s\S]*?ER · alcance real · 2 de 30 posts/);
  assert.match(grid.innerHTML,/30\.00%[\s\S]*?ER est\. sobre seguidores · 2 de 2 posts/,'El ER usa el denominador de la red de cada post');
  assert.match(grid.innerHTML,/Posts · 1 FB \/ 1 IG/);
  assert.match(grid.innerHTML,/>10<\/strong><small class="csl2">Seguidores IG/,'Conserva los seguidores si falla la consulta de media');
  assert.match(grid.innerHTML,/Datos de Meta no disponibles · Posts IG/);
  assert.match(grid.innerHTML,/ER sin datos/);
  assert.deepEqual(plain(context.chart.values),[15,17.5,6]);
  clicks.cached();
  clicks.cold();
  assert.deepEqual(selected,['cached','cold']);

  const partial=run('loadPageComparison(pages[2])');
  run(`
    pending['/partial/posts'].reject(new Error('FB posts'));
    pending['/partial-ig/media'].resolve({data:[{like_count:3,comments_count:1}]});
    pending['/partial-ig'].reject(new Error('IG profile'));
  `);
  const partialSummary=await partial;
  assert.equal(partialSummary.avgEng,4);
  assert.equal(partialSummary.er,null,'No estima ER de Instagram con seguidores de Facebook');
  assert.deepEqual(plain(partialSummary.errors),['Posts FB','Seguidores IG']);

  const stale=run('pages=[pages[3]]; showCompare()');
  const abandoned=elements.cGrid;
  delete elements.cGrid;
  delete elements.cmpBars;
  run("pending['/empty/posts'].resolve({data:[]});");
  await stale;
  assert.equal(abandoned.innerHTML,'','No escribe en el comparador después de salir de la vista');

  // Fallback a fan_count si Meta no devuelve followers_count
  const fanOnly=run("loadPageComparison({id:'fan-only',name:'Solo Fans',fan_count:320})");
  run("pending['/fan-only/posts'].resolve({data:[{likes:{summary:{total_count:16}}}]});");
  const fanOnlySummary=await fanOnly;
  assert.equal(fanOnlySummary.followers.FB,320,'Debe usar fan_count cuando followers_count no está disponible');
  assert.equal(fanOnlySummary.er,5,'Debe calcular ER estimado con fan_count como respaldo');
  console.log('Compare pages test OK: caché, consultas paralelas, ER, fallas parciales y navegación.');
})().catch(error=>{console.error(error);process.exitCode=1;});
