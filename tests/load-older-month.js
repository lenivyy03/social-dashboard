const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const root=path.resolve(__dirname,'..');
const memory=new Map();
const context=vm.createContext({
  console,Date,Math,Number,String,Set,Map,JSON,Promise,setTimeout,clearTimeout,
  localStorage:{getItem:key=>memory.has(key)?memory.get(key):null,setItem:(key,value)=>memory.set(key,String(value))},
  window:{addEventListener:()=>{},_pt:{'page-1':'token'}},document:{},navigator:{},SAVED_TOKEN:'',
  alert:message=>{throw new Error(message);}
});

for(const file of ['assets/js/state.js','assets/js/utils.js','assets/js/meta-api.js']){
  vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file});
}

(async()=>{
  vm.runInContext(`
    pages=[{id:'page-1',name:'Cliente'}];
    const range=olderPeriodRange(4,3);
    globalThis.__since=Math.floor(range.start.getTime()/1000);
    globalThis.__until=Math.floor(range.end.getTime()/1000);
    globalThis.__monthDate=new Date(range.start.getFullYear(),range.start.getMonth(),10,12).toISOString();
    globalThis.__paths=[];
    const recent={id:'recent-fb',created_time:new Date().toISOString(),_plat:'FB'};
    cache={'page-1':{posts:[recent],fans:100,hasIG:false,loadedMonths:4,loadingMore:false,debug:{fb:[],fbVideo:[],igPhoto:[],igVideo:[]}}};
    api=async path=>{__paths.push(path);return {data:[{id:'older-fb',created_time:__monthDate,message:'Mes anterior',likes:{summary:{total_count:4}},comments:{summary:{total_count:1}},shares:{count:1}}],paging:{}};};
    enrichFBPosts=async posts=>{posts.forEach(p=>p._reach=25);return {fb:['post_media_view'],fbVideo:[]};};
    enrichIGPosts=async()=>({igPhoto:[],igVideo:[]});
    renderView=()=>{};autoLinkSameDay=()=>{};savePageDataCache=async()=>{};
    recordSnapshot=(_id,_fans,_ig,posts,observed)=>{globalThis.__snapshot={posts,observed};};
  `,context);

  await vm.runInContext(`loadMorePosts('page-1','3')`,context);
  assert.equal(vm.runInContext("cache['page-1'].loadedMonths",context),7);
  assert.deepEqual(Array.from(context.__snapshot.posts,post=>post.id),['recent-fb','older-fb']);
  assert.deepEqual(Array.from(context.__snapshot.observed,post=>post.id),['older-fb'],'El rango anterior solo genera observaciones de los posts consultados');
  assert.match(context.__paths[0],new RegExp(`since=${context.__since}`));
  assert.match(context.__paths[0],new RegExp(`until=${context.__until}`));
  vm.runInContext(`__paths=[];`,context);
  await vm.runInContext(`loadMorePosts('page-1','all')`,context);
  assert.equal(vm.runInContext("cache['page-1'].allHistoryLoaded",context),true);
  assert(!context.__paths[0].includes('since='),'Todo el historial no debe limitarse por fecha inicial');
  assert(!context.__paths[0].includes('until='),'Todo el historial debe recorrer la paginación disponible');
  console.log('History range test OK: carga rangos de meses o todo el historial.');
})().catch(error=>{console.error(error);process.exitCode=1;});
