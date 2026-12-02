const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const bundle=process.argv[2];
if(!bundle) throw new Error('Uso: node tests/tiktok-import.js /ruta/xlsx.bundle.js');
const xlsxContext={window:{},self:{},console,Date,Uint8Array,ArrayBuffer,TextEncoder,TextDecoder,setTimeout,clearTimeout};
vm.runInNewContext(fs.readFileSync(bundle,'utf8'),xlsxContext,{filename:bundle});
const XLSX=xlsxContext.XLSX||xlsxContext.window.XLSX||xlsxContext.self.XLSX;
assert(XLSX);
let workbook;
XLSX.writeFile=book=>{workbook=book;};

const english=[
  '\uFEFFTikTok Studio',
  'Video title,Post time,Video views,Likes,Comments,Shares,Reached audience,Average watch time,Full video watched,Video link',
  '"Launch, ""new""\r\n<img src=x onerror=alert(1)>",2026-07-10 14:35,"1,234",1.2K,4,5,900,00:00:06.5,32.5%,https://www.tiktok.com/@brand/video/7567890123456789001?from=studio'
].join('\r\n');
const spanish=[
  '\uFEFFTítulo;Fecha de publicación;Visualizaciones;Me gusta;Comentarios;Veces compartido;Alcance;Tiempo promedio de visualización;Retención;ID del video',
  '"Actualizado; ""dos""";10/07/2026 14:35;1,25M;1.500;10;3;1.000;5,5 s;41,7%;7567890123456789001',
  '"Sin alcance";09/06/2026;2K;6;1;0;;—;;',
  'Fecha imposible;31/02/2026;33;1;0;0;21;;;'
].join('\r\n');
const overview='Fecha;Visualizaciones diarias;Total de seguidores;Seguidores netos\r\n09/07/2026;1.234;6K;-2\r\n10/07/2026;2,5K;;1';
const injected='<svg/onload=alert(1)>';
const elements={};
for(const id of ['pgContent','welcome','pt-todos','pt-fb','pt-ig','pt-tt','platTabs','monthTabsWrap','loadMoreWrap','subLine','viewBody','tblWrap','tblWrapA','tblWrapB','ttImportStatus','ttClearBtn','tkModal','tkInput','rptModal','rptText','rptTitle','rptDescription','linkModal']){
  elements[id]={style:{},addEventListener(){},innerHTML:'',textContent:''};
}
const memory=new Map();
const sandbox={XLSX,Date,console,setTimeout,clearTimeout,english,spanish,overview,injected,
  window:{addEventListener(){}},navigator:{},
  document:{getElementById:id=>elements[id]||null,querySelectorAll:()=>[]},
  localStorage:{getItem:key=>memory.get(key)??null,setItem:(key,value)=>memory.set(key,String(value))},
  alert:msg=>{throw new Error(msg);},confirm:()=>true};
const context=vm.createContext(sandbox);
const run=source=>vm.runInContext(source,context);
const result=source=>JSON.parse(run('JSON.stringify('+source+')'));
const root=path.resolve(__dirname,'..');
for(const name of ['state','utils','storage','tiktok','meta-api','charts','views','reports','laboratory','app']){
  const file=path.join(root,'assets/js',name+'.js');
  vm.runInContext(fs.readFileSync(file,'utf8'),context,{filename:file});
}

async function main(){
  run(`
    currentPage={id:'page-a',name:'Cliente A',instagram_business_account:{id:'ig-account'}};
    pages=[currentPage,{id:'page-b',name:'Cliente B'}];
    const en=parseTikTokCSV(english,'page-a');
    const es=parseTikTokCSV(spanish,'page-a');
    const fromOverview=parseTikTokCSV(overview,'page-a');
    const nativeId=en.posts[0].id;
  `);
  const en=result('en.posts[0]'),es=result('es.posts[0]');
  assert.deepEqual([en._plat,en._fmt,en._likes,en._comments,en._shares,en._eng,en._vviews,en._reach,en._avgWatchTime,en._fullWatchRate],
    ['TT','Video',1200,4,5,1209,1234,900,6.5,32.5]);
  assert.equal(en.message,'Launch, "new"\n<img src=x onerror=alert(1)>');
  assert.match(en.id,/7567890123456789001$/);
  assert.equal(en.id,es.id,'Link y Video ID deben identificar el mismo video');
  assert.deepEqual([es._likes,es._eng,es._vviews,es._reach,es._avgWatchTime,es._fullWatchRate],[1500,1513,1250000,1000,5.5,41.7]);
  assert.equal(run('es.posts[0]._dt.getMonth()'),6);
  assert.equal(run('es.posts[0]._dt.getHours()'),14);
  assert.equal(run('es.skipped'),1);
  assert.throws(()=>run('parseTikTokCSV("foo,bar\\nA,1","page-a")'),/Columnas.*no reconocidas/);
  assert.throws(()=>run('parseTikTokCSV(english+\'\\r\\n"sin cerrar\',"page-a")'),/comilla/);
  assert.notEqual(run("parseTikTokCSV(english,'page-b').posts[0].id"),en.id);
  assert.equal(run(`
    const datesOnly='Caption,Date,Views\\nStable,2026-07-01,9';
    const datePost=parseTikTokCSV(datesOnly,'page-a').posts[0];
    datePost.created_time==='2026-07-01'&&datePost.id===parseTikTokCSV(datesOnly.replace(',9',',84'),'page-a').posts[0].id
  `),true);

  assert.deepEqual(result("saveTikTokImport('page-a',en)"),{added:1,updated:0,days:0,skipped:0});
  run('LS.paid[nativeId]=true; LS.save();');
  assert.deepEqual(result("saveTikTokImport('page-a',es)"),{added:1,updated:1,days:0,skipped:1});
  assert.deepEqual(result("saveTikTokImport('page-a',es)"),{added:0,updated:2,days:0,skipped:1});
  assert.equal(run("analyticsPosts({},'page-a').find(p=>p.id===nativeId)._paid"),true);
  assert.equal(run("analyticsPosts({},'page-b').length"),0);
  assert.equal(run("analyticsPosts({},'page-a')[0]._dt instanceof Date"),true);
  assert.equal(run("saveTikTokImport('page-a',fromOverview).days"),2);
  assert.equal(run("saveTikTokImport('page-a',parseTikTokCSV('Date,New followers\\n2026-07-09,4','page-a')).days"),1);
  assert.deepEqual(result("LS.tiktok['page-a'].overview[0]"),{date:'2026-07-09',views:1234,followers:6000,netFollowers:-2,newFollowers:4});
  // Exportación real de TikTok Studio: encabezados en inglés + fechas en español sin año + Profile Views/Likes/Comments/Shares
  run(`
    const realOverview=[
      '"Date","Video Views","Profile Views","Likes","Comments","Shares"',
      '"24 de noviembre","69","0","1","0","0"',
      '"26 de noviembre","81","1","0","0","0"',
      '"30 de noviembre","60","0","1","0","0"'
    ].join('\\n');
    const parsedReal=parseTikTokCSV(realOverview,'page-b');
  `);
  assert.equal(run('parsedReal.skipped'),0);
  assert.equal(run('parsedReal.overview.length'),3);
  assert.deepEqual(result('parsedReal.overview[1]'),{
    date:result("tiktokDate('26 de noviembre',false).dateKey"),
    views:81,profileViews:1,likes:0,comments:0,shares:0
  });
  assert.equal(run("tiktokDate('28 de diciembre',false,{referenceDate:new Date('2027-01-05T12:00:00Z')}).dateKey"),'2026-12-28');
  assert.equal(run("tiktokDate('November 24',false,{referenceDate:new Date('2026-12-02T12:00:00Z')}).dateKey"),'2026-11-24');
  assert.equal(JSON.parse(memory.get('sd_tiktok'))['page-a'].posts.length,2);

  const fixture=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(fixture,XLSX.utils.aoa_to_sheet([['Readme']]),'Portada');
  const content=XLSX.utils.aoa_to_sheet([
    ['TikTok Studio – Content'],
    ['Caption','Post time','Total views','Likes','Average watch time','Watched full video','Reach','Video ID'],
    [injected,46213.75,1200,20,6.25/86400,0.333,800,'7567890123456789009']
  ]);
  content.B3.z='yyyy-mm-dd hh:mm:ss';
  content.E3.z='hh:mm:ss.00';
  content.F3.z='0.00%';
  XLSX.utils.book_append_sheet(fixture,content,'Content');
  XLSX.utils.book_append_sheet(fixture,XLSX.utils.aoa_to_sheet([['Date','Followers'],['2026-08-01',6050]]),'Overview');
  sandbox.fixtureBytes=XLSX.write(fixture,{type:'array',bookType:'xlsx'});
  run("const xl=parseTikTokXLSX(fixtureBytes,'page-a');");
  assert.equal(run('xl.posts.length'),1);
  assert.equal(run('xl.posts[0]._dt.getHours()'),18);
  assert.equal(run('xl.posts[0]._avgWatchTime'),6.25);
  assert.ok(Math.abs(run('xl.posts[0]._fullWatchRate')-33.3)<1e-8);
  assert.equal(run('xl.overview[0].followers'),6050);
  assert.deepEqual(result("saveTikTokImport('page-a',xl)"),{added:1,updated:0,days:1,skipped:0});
  assert.deepEqual(result("saveTikTokImport('page-a',xl)"),{added:0,updated:1,days:1,skipped:0});
  const previous=sandbox.XLSX;
  delete sandbox.XLSX;
  assert.throws(()=>run("parseTikTokXLSX(fixtureBytes,'page-a')"),/librería de Excel no cargó/);
  sandbox.XLSX=previous;

  run(`
    const backup=JSON.parse(JSON.stringify(buildBackupPayload()));
    LS.saveTikTok({'page-b':{posts:[],overview:[{date:'2026-01-01',views:23}]}});
    LS.paid={};
  `);
  assert.equal(run('backup.version'),2);
  await run('applyBackupPayload(backup)');
  await run('applyBackupPayload({version:1})');
  await run('applyBackupPayload({version:2})');
  assert.equal(run("analyticsPosts({},'page-a').length"),3);
  assert.equal(run("analyticsPosts({},'page-a').find(p=>p.id===nativeId)._paid"),true);
  assert.equal(run("LS.tiktok['page-b'].overview[0].views"),23);

  run(`
    const makeMeta=(id,network,date)=>({id,_plat:network,_fmt:'Foto',created_time:date,_dt:new Date(date),message:id,_likes:10,_comments:1,_shares:0,_eng:11,_reach:100,_paid:false});
    const meta={posts:[makeMeta('Prueba FB','FB','2026-07-11T10:00:00'),makeMeta('Prueba IG','IG','2026-07-12T10:00:00')],fans:500,igFans:100,hasIG:true};
    cache={'page-a':meta,'page-b':{posts:[makeMeta('Otro cliente','FB','2026-07-01T12:00:00')]}};
    renderShell(currentPage);
    monthFilter='2026-07';
    updatePlatTabs();
  `);
  assert.match(elements.pgContent.innerHTML,/Importar CSV TikTok/);
  assert.match(elements.pgContent.innerHTML,/accept="\.csv,\.xlsx"/);
  assert.equal(elements['pt-tt'].hidden,false);
  assert.deepEqual(result('P(meta).map(p=>p._plat)'),['FB','IG','TT','TT']);
  assert.equal(run("cache['page-a'].posts.length"),2,'La caché de Meta no contiene videos importados');
  assert.match(run('renderMonthDropdown(meta)'),/2026-06/);
  run("setPlat('tt');");
  assert.deepEqual(result('P(meta).map(p=>p._plat)'),['TT','TT']);
  assert.match(elements['pt-tt'].className,/\btt\b/);
  assert.match(elements.viewBody.innerHTML,/🎵 TikTok<\/td>/);
  assert.match(elements.viewBody.innerHTML,/Visualizaciones<\/strong> 3\.7K · 2 días con dato/);
  assert.doesNotMatch(elements.viewBody.innerHTML,/Facebook|Instagram/);

  run("setView('comparar');");
  assert.match(elements.tblWrap.innerHTML,/Actualizado; &quot;dos&quot;/);
  assert.doesNotMatch(elements.tblWrap.innerHTML,/Sin alcance|Prueba [FI][BG]/);
  assert.match(elements.tblWrap.innerHTML,/🎵/);
  assert.match(elements.tblWrap.innerHTML,/&lt;svg\/onload=alert\(1\)&gt;/);
  assert.doesNotMatch(elements.tblWrap.innerHTML,/<svg/);
  run("setCompareMonth('b','2026-06');");
  assert.match(elements.tblWrapB.innerHTML,/Sin alcance/);
  run("setView('formatos');");
  assert.match(elements.viewBody.innerHTML,/>Video</);
  assert.match(elements.viewBody.innerHTML,/14:00/);
  run("setMonthFilter('2026-06');");
  assert.match(elements.viewBody.innerHTML,/Sin horas de publicación registradas/);
  assert.equal(run("calculatePostER(P(meta)[0],[{date:'2026-06-01',fans:1000}]).rankable"),false);
  run("setView('analisis');");
  assert.match(elements.viewBody.innerHTML,/Sin alcance/);
  run("setMonthFilter('2026-07');");
  assert.match(elements.viewBody.innerHTML,/🎵 TikTok/);
  assert.match(elements.viewBody.innerHTML,/&lt;svg\/onload=alert\(1\)&gt;/);
  assert.doesNotMatch(elements.viewBody.innerHTML,/Prueba [FI][BG]|<svg/);
  run("genReport('page-a');");
  assert.match(elements.rptText.textContent,/Jul 2026 · Solo TikTok/);
  assert.match(elements.rptText.textContent,/Posts en reporte: 2 — FB: 0, IG: 0, TT: 2/);
  assert.match(elements.rptText.textContent,/Visualización completa promedio por video: 37\.50%/);
  assert.doesNotMatch(elements.rptText.textContent,/Sin alcance|Prueba [FI][BG]/);

  run("exportXLSX('page-a')");
  assert.deepEqual(Array.from(workbook.SheetNames),['Facebook','Instagram','General','Vinculadas','TikTok']);
  const bytes=XLSX.write(workbook,{type:'array',bookType:'xlsx',cellStyles:true});
  const parsed=XLSX.read(bytes,{type:'array',cellNF:true});
  const rows=XLSX.utils.sheet_to_json(parsed.Sheets.TikTok,{range:3,raw:false});
  const xlsxRow=rows.find(row=>row.Texto===injected);
  assert.equal(xlsxRow['Tiempo medio (s)'],'6.25');
  assert.equal(xlsxRow['Visualización completa'],'33.30%');
  assert.equal(rows.find(row=>row.Texto==='Sin alcance').Hora,'');
  assert.equal(XLSX.utils.sheet_to_json(parsed.Sheets.General,{range:3}).filter(row=>row.Red==='TT').length,3);
  run("exportXLSX('page-b')");
  assert.deepEqual(Array.from(workbook.SheetNames),['Facebook','Instagram','General','Vinculadas']);

  await run("importTikTokFile({files:[{name:'bad.csv',text:async()=> 'foo,bar\\nA,1'}]})");
  assert.match(elements.ttImportStatus.textContent,/Columnas.*no reconocidas/);
  await run("importTikTokFile({files:[{name:'actualizado.CSV',text:async()=>spanish}]})");
  assert.match(elements.ttImportStatus.textContent,/0 videos nuevos · 2 actualizados · 1 fila omitida/);
  const delayedImport=run("importTikTokFile({files:[{name:'late.csv',text:()=>new Promise(resolve=>{globalThis.endRead=resolve;})}]})");
  run("clearTikTokImport();");
  assert.match(elements.ttImportStatus.textContent,/Espera a que termine/);
  run("currentPage=pages[1]; endRead(spanish);");
  await delayedImport;
  assert.equal(run("LS.tiktok['page-b'].posts.length"),0);
  run("currentPage=pages[0];");
  run("clearTikTokImport()");
  assert.equal(run("LS.tiktok['page-a']"),undefined);
  assert.equal(run("LS.tiktok['page-b'].overview.length"),1);
  assert.equal(elements['pt-tt'].hidden,true);
  assert.equal(run('platFilter'),'todos');
  run("exportXLSX('page-a')");
  assert.equal(workbook.SheetNames.length,4);
  console.log('TikTok import test OK: CSV y XLSX, respaldo, filtros, vistas y exportación con 4/5 hojas.');
}

main().catch(error=>{console.error(error);process.exitCode=1;});
