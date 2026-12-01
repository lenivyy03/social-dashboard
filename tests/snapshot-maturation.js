const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const root=path.resolve(__dirname,'..'),status={innerHTML:'',textContent:''};
const context=vm.createContext({
  window:{addEventListener:()=>{}},
  localStorage:{getItem:()=>null,setItem:()=>{}},
  document:{getElementById:id=>id==='snapshotStatus'?status:null},
  alert:message=>{throw new Error(message);}
});
for(const file of ['state','utils','laboratory']){
  vm.runInContext(fs.readFileSync(path.join(root,'assets/js',file+'.js'),'utf8'),context,{filename:file});
}

const hour=3600000,createdAt=Date.parse('2026-07-01T12:00:00Z');
function observation(postId,age,likes,reach,views){
  return {
    postId,postCreatedAt:new Date(createdAt).toISOString(),
    capturedAt:new Date(createdAt+age*hour).toISOString(),
    ageHours:Math.round(age),likes,comments:0,shares:0,reach,views
  };
}
const rows=[
  observation('a',168.01,20,160,300),
  observation('a',24,10,100,0),
  observation('a',12,6,60,0),
  observation('a',72,20,150,120),
  observation('a',168,25,0,240),
  observation('b',24.01,30,0,200),
  observation('b',72.01,0,0,300),
  observation('c',24,0,0,0),
  observation('c',168,40,0,0),
  {...observation('antes',-1,999,999,999),ageHours:0},
  {postId:'inválido',ageHours:24},
  {postId:'antiguo',capturedAt:'2026-07-01T18:00:00Z',ageHours:6,likes:5}
];
const summarize=vm.runInContext('summarizeSnapshotMaturation',context);
const plain=value=>JSON.parse(JSON.stringify(value));
const frozenRows=Object.freeze(rows.map(row=>Object.freeze(row)));
const summary=plain(summarize(frozenRows));
assert.equal(summary.observations,10);
assert.equal(summary.posts,4);
assert.deepEqual(summary.windows.map(window=>window.count),[3,2,3,1]);
assert.deepEqual(summary.windows[0].averages,{
  engagement:{count:3,mean:5},
  reach:{count:1,mean:100},
  views:{count:0,mean:null}
});
assert.deepEqual(summary.windows[2].averages.engagement,{count:3,mean:65/3});
assert.deepEqual(summary.growth[0],{
  label:'≤24 h → >24–72 h',
  changes:{engagement:{count:1,mean:100},reach:{count:1,mean:50},views:{count:0,mean:null}}
});
assert.deepEqual(summary.growth[1].changes.engagement,{count:1,mean:150},'La base cero no entra en el crecimiento de engagement');
assert.equal(summary.growth[2].label,'≤24 h → >7 días','Se pueden comparar ventanas no consecutivas');
assert.deepEqual(summary.growth[3].changes.engagement,{count:2,mean:-37.5},'Promedia el cambio individual e incluye caídas a cero');
assert.deepEqual(summary.growth[3].changes.views,{count:2,mean:75});
assert.deepEqual(summary.growth[5].changes.reach,{count:0,mean:null},'Un alcance no informado no equivale a una caída a cero');

const isolated=[observation('solo-24',9,10,50,100),observation('solo-72',48,25,150,300)];
assert.equal(summarize(isolated).growth.length,0);
assert.equal(summarize([]).posts,0);

(async()=>{
  const run=source=>vm.runInContext(source,context);
  context.rows=frozenRows;
  context.isolated=isolated;
  run(`
    currentPage={id:'page-1',name:'Cliente'};
    cache={'page-1':{posts:[]}};
    LS.personas={'page-1':[{id:'p1',name:'Perfil'}]};
    Object.assign(getLabDraft('page-1'),{personaId:'p1',topic:'Prueba'});
    saveLabDraft=()=>{};
    openReportModal=(title,description,text)=>{globalThis.packet=text;};
    getPostSnapshots=async pageId=>{globalThis.requestedPage=pageId;return rows;};
  `);
  await run("updateSnapshotStatus('page-1')");
  assert.match(status.innerHTML,/Promedios por edad de la publicación/);
  assert.match(status.innerHTML,/Variación entre ventanas/);
  assert.match(status.innerHTML,/\+100% \(n=1\)/);
  await run('generateLabPacket()');
  assert.equal(context.requestedPage,'page-1');
  assert.match(context.packet,/MADURACIÓN OBSERVADA EN ESTA CUENTA/);
  assert.match(context.packet,/≤24 h \| 3 publicaciones \| Engagement: 5 \(n=3\)/);
  assert.match(context.packet,/\+100% \(n=1\)/);

  run('getPostSnapshots=async()=>isolated;');
  await run("updateSnapshotStatus('page-1')");
  await run('generateLabPacket()');
  assert.match(status.innerHTML,/Aún faltan observaciones comparables/);
  assert.match(context.packet,/Aún faltan observaciones comparables/);

  run("getPostSnapshots=async()=>{throw new Error('IndexedDB');};");
  await run("updateSnapshotStatus('page-1')");
  await run('generateLabPacket()');
  assert.match(status.textContent,/El navegador no permitió consultar el histórico/);
  assert.match(context.packet,/El navegador no permitió consultar el histórico/);

  // Race guard: cambiar de página durante la lectura no debe sobreescribir la vista activa
  status.innerHTML='vista nueva';
  run("getPostSnapshots=async()=>{currentPage={id:'page-2',name:'Otra'};return rows;};");
  await run("updateSnapshotStatus('page-1')");
  assert.equal(status.innerHTML,'vista nueva','No debe sobreescribir snapshots si el usuario cambió de página');
  assert.equal(summarize(null).posts,0,'Debe tolerar entrada nula sin fallar');
  console.log('Snapshot maturation test OK: edades, bases pareadas, vista y paquete.');
})().catch(error=>{console.error(error);process.exitCode=1;});
