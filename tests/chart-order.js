const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const root=path.resolve(__dirname,'..');
const canvas={parentElement:{clientWidth:900},getContext:()=>({})};
const context=vm.createContext({
  console,Date,Math,String,
  window:{devicePixelRatio:1},document:{getElementById:id=>id==='chart'?canvas:null}
});
vm.runInContext(fs.readFileSync(path.join(root,'assets/js/charts.js'),'utf8'),context,{filename:'assets/js/charts.js'});
vm.runInContext(`
  setupCanvas=()=>{};
  platFilter='todos';
  barChartLabeled=(ctx,W,H,data,labels,colors,paid,max,legend)=>{globalThis.__chart={data,labels,colors,max,legend};};
  globalThis.__posts=[
    {_dt:new Date('2026-06-18T12:00:00'),_plat:'FB',_likes:18,_eng:18,_paid:false},
    {_dt:new Date('2025-06-01T12:00:00'),_plat:'FB',_likes:1,_eng:1,_paid:false},
    {_dt:new Date('2026-06-08T12:00:00'),_plat:'IG',_likes:8,_paid:false}
  ];
  drawBars([
    {_dt:new Date('2026-06-18T12:00:00'),_plat:'FB',_likes:18,_paid:false},
    {_dt:new Date('2025-06-01T12:00:00'),_plat:'FB',_likes:1,_paid:false},
    {_dt:new Date('2026-06-08T12:00:00'),_plat:'IG',_likes:8,_paid:false}
  ],'chart','_likes',25);
`,context);

assert.deepEqual(Array.from(context.__chart.data),[18,8,1]);
assert.deepEqual(Array.from(context.__chart.labels),['18/06/26','08/06/26','01/06/25']);
assert.deepEqual(Array.from(context.__chart.colors),['#1877F2','#E1306C','#1877F2']);
assert.equal(context.__chart.legend.platforms,true);
assert.equal(context.__chart.max,25);

vm.runInContext(`drawBars(__posts,'chart','_likes',25,'desc');`,context);
assert.deepEqual(Array.from(context.__chart.data),[18,8,1]);
assert.deepEqual(Array.from(context.__chart.labels),['18/06/26','08/06/26','01/06/25']);
vm.runInContext(`drawBars(__posts,'chart','_likes',25,'asc');`,context);
assert.deepEqual(Array.from(context.__chart.data),[1,8,18]);
vm.runInContext(`drawTimeline(__posts,'chart');`,context);
assert.deepEqual(Array.from(context.__chart.labels),['01/06/25','08/06/26','18/06/26']);
console.log('Chart order test OK: Comparar muestra fechas recientes primero y Resumen conserva su línea temporal.');
