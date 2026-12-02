// ════════ VIEW: RESUMEN ════════
function viewResumen(data){
  const fans=data.fans, posts=P(data);
  const showMeta=platFilter!=='tt'&&fans!=null;
  const org=posts.filter(p=>!p._paid);
  const avgEng=avg(posts.map(p=>p._eng));
  const avgEngOrg=avg(org.map(p=>p._eng));
  const postsWithReach=posts.filter(p=>p._reach>0);
  const avgReach=avg(postsWithReach.map(p=>p._reach));
  const er=postsWithReach.length&&avgReach>0?((avg(postsWithReach.map(p=>p._eng))/avgReach)*100).toFixed(1)+'%':'—';
  const followerYear=data.followerHistory?.year||new Date().getFullYear();
  const fbRows=data.followerHistory?.fb||[],igWindow=instagramFollowerWindow(data),igRows=igWindow.rows;
  const fbGained=fbRows.length?fbRows.reduce((total,row)=>total+(Number(row.value)||0),0):null;
  const igGained=igRows.length?igRows.reduce((total,row)=>total+(Number(row.value)||0),0):null;
  const annualIgSnapshots=data.hasIG?(LS.snaps[currentPage.id]||[]).filter(s=>String(s.date).startsWith(`${followerYear}-`)&&Number.isFinite(Number(s.igFans))).sort((a,b)=>a.date.localeCompare(b.date)):[];
  const igLocal=annualIgSnapshots.length>=2?{delta:Number(annualIgSnapshots.at(-1).igFans)-Number(annualIgSnapshots[0].igFans),since:annualIgSnapshots[0].date}:null;
  const fbCard=`<div class="sc follower-gained-card"><div class="sc-lbl">📘 Facebook · Seguidores ganados</div><div class="sc-val" style="color:var(--fb)">${fbGained===null?'No disponible':`+${fmt(fbGained)}`}</div><div class="sc-sub">Año ${followerYear} · Fuente: Meta</div></div>`;
  const igCard=`<div class="sc follower-gained-card"><div class="sc-lbl">📸 Instagram · Seguidores ganados</div><div class="sc-val" style="color:var(--ig)">${igGained===null?'No disponible':`+${fmt(igGained)}`}</div><div class="sc-sub">Últimos ${igWindow.windowDays} días (límite de la API de Meta)</div>${igLocal?`<div class="sc-sub ig-local-delta">${igLocal.delta>=0?'+':''}${fmt(igLocal.delta)} desde ${fmtDate(igLocal.since)}, acumulado local</div>`:''}</div>`;
  document.getElementById('viewBody').innerHTML=`
    <div class="stats-grid summary-stats">
      ${showMeta?`<div class="sc"><div class="sc-lbl">Seguidores</div><div class="sc-val bl">${fmt(fans)}</div>${data.hasIG?`<div class="sc-sub" style="color:var(--muted)">📸 IG: ${fmt(data.igFans)}</div>`:''}</div>`:''}
      <div class="sc"><div class="sc-lbl">Eng. Promedio</div><div class="sc-val gr">${fmt(Math.round(avgEng))}</div><div class="sc-sub" style="color:var(--muted)">Orgánico: ${fmt(Math.round(avgEngOrg))}</div></div>
      <div class="sc"><div class="sc-lbl">Eng. Rate</div><div class="sc-val ye">${er}</div></div>
      <div class="sc"><div class="sc-lbl">Posts pagados</div><div class="sc-val or">${posts.filter(p=>p._paid).length}/${posts.length}</div></div>
      ${showMeta?fbCard+igCard:''}
    </div>
    ${showMeta?metricsDebugPanel(data):''}
    <div class="card-box">
      <div class="card-hdr"><div class="card-title">Totales por Red</div></div>
      <div class="tbl-wrap">${platTotalsTable(data)}</div>
    </div>
    ${platFilter==='todos'||platFilter==='tt'?renderTikTokOverview(LS.tiktok[currentPage.id]?.overview||[]):''}
    <div class="chart-2col">
      <div class="card-box"><div class="card-hdr"><div class="card-title">Engagement en el Tiempo</div></div><canvas id="cTime"></canvas></div>
      ${showMeta?`<div class="card-box"><div class="card-hdr"><div class="card-title">Crecimiento de Seguidores</div>${growthYearControl(currentPage.id)}</div><div id="growthArea"></div></div>`:''}
    </div>`;
  drawTimeline(posts,'cTime');
  if(showMeta) drawGrowth(currentPage.id);
}

function renderTikTokOverview(overview){
  const days=overview.filter(row=>!monthFilter||row.date.startsWith(monthFilter));
  if(!days.length) return '';
  const lastFollowers=days.filter(row=>row.followers!=null).at(-1);
  const total=(key,label)=>{
    const rows=days.filter(row=>row[key]!=null);
    return rows.length?`<div><strong>${label}</strong> ${fmt(rows.reduce((sum,row)=>sum+row[key],0))} · ${rows.length} días con dato</div>`:'';
  };
  return `<div class="card-box">
    <div class="card-hdr"><div class="card-title">🎵 TikTok · Overview</div></div>
    <div class="tt-overview">
      <div>${days.length} días importados · ${fmtDate(days[0].date)} a ${fmtDate(days.at(-1).date)}</div>
      ${total('views','Visualizaciones')}${total('profileViews','Visitas al perfil')}${total('likes','Likes')}${total('comments','Comentarios')}${total('shares','Compartidos')}${total('netFollowers','Seguidores netos')}${total('newFollowers','Nuevos seguidores')}
      ${lastFollowers?`<div><strong>Seguidores</strong> ${fmt(lastFollowers.followers)} al ${fmtDate(lastFollowers.date)}</div>`:''}
    </div>
  </div>`;
}

// Panel de diagnóstico: qué métricas de Meta respondieron OK hoy. Si Meta vuelve a
// deprecar algo, esto lo muestra de inmediato en vez de dejar "—" sin explicación.
function metricsDebugPanel(data){
  const d=data.debug; if(!d) return '';
  const chip=(name,ok)=>`<span style="display:inline-block;margin:2px 4px 2px 0;padding:3px 8px;border:1px solid ${ok?'var(--green)':'var(--red)'};color:${ok?'var(--green)':'var(--red)'};font-size:11px">${ok?'✓':'✗'} ${name}</span>`;
  const fbAll=['post_impressions_unique','post_impressions','post_media_view','post_clicks','post_activity_by_action_type'];
  const fbVidAll=['post_video_views','post_media_view'];
  const igPhotoAll=IG_COMMON_METRICS;
  const igVidAll=[...IG_COMMON_METRICS,...IG_VIDEO_EXTRA_METRICS];
  const row=(label,all,active)=>`<div style="margin-bottom:8px"><div style="font-size:11px;color:var(--muted);margin-bottom:3px">${label}</div>${all.map(m=>chip(m,active.includes(m))).join('')}</div>`;
  const body=
    row('Facebook — alcance/impresiones',fbAll,d.fb) +
    (d.fbVideo.length||fbVidAll.some(m=>d.fb.includes(m))?row('Facebook — video views',fbVidAll,[...d.fb,...d.fbVideo]):'') +
    (data.hasIG?row('Instagram — Foto/Álbum (no video)',igPhotoAll,d.igPhoto):'') +
    (data.hasIG?row('Instagram — Video/Reels',igVidAll,d.igVideo):'');
  return `<details class="card-box" style="padding:12px 18px;margin-bottom:18px">
    <summary style="cursor:pointer;font-family:'Space Grotesk';font-size:12px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:1px">🔍 Diagnóstico de métricas de Meta</summary>
    <div style="margin-top:12px">
      <p style="font-size:11px;color:var(--muted);margin-bottom:10px">Meta deprecó varias métricas en nov 2025 y jun 2026. Esto muestra cuáles siguen vivas hoy para tu cuenta, separado por tipo de contenido (el reach de Reels murió el 15 jun 2026 y no tiene reemplazo — solo queda 'plays'). Si algo aparece en rojo, Meta dejó de darlo y no es un error del dashboard. <strong>Nota:</strong> <code>post_activity_by_action_type</code> (guardados de Facebook) es experimental — no hay documentación oficial confirmando el nombre exacto, así que puede fallar aunque tu cuenta sí tenga guardados reales.</p>
      ${body}
    </div>
  </details>`;
}

function platTotalsTable(data){
  const posts=platformPosts(analyticsPosts(data));
  const all=monthFilter?posts.filter(p=>monthKey(p._dt)===monthFilter):posts;
  const fb=all.filter(p=>p._plat==='FB'), ig=all.filter(p=>p._plat==='IG'),tt=all.filter(p=>p._plat==='TT');
  const S=(arr,k)=>arr.reduce((s,p)=>s+(p[k]||0),0);
  const row=(icon,name,arr,tiktok=false)=>`<tr>
    <td style="white-space:nowrap"${tiktok?' class="tt-platform-mark"':''}>${icon} ${name}</td>
    <td class="td-num">${arr.length}</td>
    <td class="td-num">${fmt(S(arr,'_likes'))}</td>
    <td class="td-num">${fmt(S(arr,'_comments'))}</td>
    <td class="td-num">${fmt(S(arr,'_shares'))}</td>
    <td class="td-num" style="color:var(--yellow)">${tiktok?'—':fmt(S(arr,'_saved'))}</td>
    <td class="td-num" style="color:var(--green)">${fmt(S(arr,'_eng'))}</td>
    <td class="td-num" style="color:var(--yellow)">${S(arr,'_reach')>0?fmt(S(arr,'_reach')):'—'}</td>
    <td class="td-num" style="color:var(--cyan)">${S(arr,'_vviews')>0?fmt(S(arr,'_vviews')):'—'}</td>
  </tr>`;
  return `<table><thead><tr>
    <th>Red</th><th>Posts</th><th>❤️ Likes</th><th>💬 Coments</th><th>🔁 Shares</th><th>🔖 Guardados</th><th>Total Eng</th><th>👁 Alcance</th><th>▶ Views</th>
  </tr></thead><tbody>
    ${platFilter==='todos'||platFilter==='fb'?row('📘','Facebook',fb):''}
    ${data.hasIG&&(platFilter==='todos'||platFilter==='ig')?row('📸','Instagram',ig):''}
    ${tt.length?row('🎵','TikTok',tt,true):''}
    ${row('🌐','TOTAL',all)}
  </tbody></table>`;
}

function growthYearControl(pageId){
  const currentYear=new Date().getFullYear();
  const snapshotYears=(LS.snaps[pageId]||[]).map(s=>s.date.slice(0,4));
  const fbByYear=Object.keys(cache[pageId]?.followerHistory?.fbByYear||{});
  const metaYears=(cache[pageId]?.followerHistory?.fb||[]).map(s=>s.date.slice(0,4));
  const igYears=instagramFollowerWindow(cache[pageId]).rows.map(s=>s.date.slice(0,4));
  const years=[...new Set([String(currentYear),String(currentYear-1),...snapshotYears,...fbByYear,...metaYears,...igYears])].sort().reverse();
  if(!growthYear||!years.includes(String(growthYear))) growthYear=years[0];
  return `<label class="period-control compact"><span>Año</span>
    <select class="period-select" onchange="setGrowthYear(this.value)">
      ${years.map(y=>`<option value="${y}" ${String(growthYear)===y?'selected':''}>${y}</option>`).join('')}
    </select>
  </label>`;
}

function setGrowthYear(year){
  growthYear=String(year);
  drawGrowth(currentPage.id);
  const fh=cache[currentPage.id]?.followerHistory;
  if(typeof loadFollowerYear==='function'&&(!fh?.fbByYear||!Array.isArray(fh.fbByYear[growthYear]))){
    const requestedYear=growthYear,pageId=currentPage.id;
    loadFollowerYear(pageId,requestedYear).then(()=>{if(currentPage?.id===pageId&&growthYear===requestedYear)drawGrowth(pageId);}).catch(()=>{});
  }
}

function buildAnnualFollowerSeries(rows,year,now=new Date()){
  const y=Number(year),currentYear=now.getFullYear();
  const end=y===currentYear?new Date(Date.UTC(y,now.getMonth(),now.getDate())):new Date(Date.UTC(y,11,31));
  const byDate=new Map(rows.filter(r=>String(r.date).startsWith(`${y}-`)).map(r=>[r.date,Number(r.value)||0]));
  const series=[];
  for(let day=new Date(Date.UTC(y,0,1));day<=end;day=new Date(day.getTime()+86400000)){
    const date=day.toISOString().slice(0,10);
    series.push({date,value:byDate.get(date)||0});
  }
  return series;
}

function instagramFollowerWindow(data){
  const raw=data?.followerHistory?.ig;
  if(Array.isArray(raw)) return {rows:raw,windowDays:30,year:data?.followerHistory?.year||new Date().getFullYear()};
  return {rows:Array.isArray(raw?.rows)?raw.rows:[],windowDays:Number(raw?.windowDays)||30,year:raw?.year||data?.followerHistory?.year||new Date().getFullYear()};
}

function cumulativeFollowerPoints(rows,year){
  let total=0;
  return rows.filter(row=>String(row.date).startsWith(`${year}-`)).sort((a,b)=>a.date.localeCompare(b.date)).map(row=>({date:row.date,value:(total+=Number(row.value)||0)}));
}

function snapshotDeltaPoints(snaps,key,year){
  const rows=snaps.filter(s=>String(s.date).startsWith(`${year}-`)&&Number.isFinite(Number(s[key]))).sort((a,b)=>a.date.localeCompare(b.date));
  if(rows.length<2) return [];
  const base=Number(rows[0][key]);
  return rows.map(row=>({date:row.date,value:Number(row[key])-base}));
}

function drawGrowth(pageId){
  const allSnaps=LS.snaps[pageId]||[];
  const fh=cache[pageId]?.followerHistory;
  const igWindow=instagramFollowerWindow(cache[pageId]);
  const area=document.getElementById('growthArea');
  if(!area) return;
  const years=[...new Set([...allSnaps.map(s=>s.date.slice(0,4)),...Object.keys(fh?.fbByYear||{}),...(fh?.fb||[]).map(s=>s.date.slice(0,4)),...igWindow.rows.map(s=>s.date.slice(0,4))])].sort().reverse();
  if(!growthYear) growthYear=years[0]||String(new Date().getFullYear());
  const metaHistory=(fh?.fbByYear&&Array.isArray(fh.fbByYear[String(growthYear)]))?fh.fbByYear[String(growthYear)]:(fh?.fb||[]);
  const fbMeta=cumulativeFollowerPoints(metaHistory,growthYear),fbLocal=snapshotDeltaPoints(allSnaps,'fans',growthYear);
  const igLocal=cache[pageId]?.hasIG?snapshotDeltaPoints(allSnaps,'igFans',growthYear):[],igMeta=cumulativeFollowerPoints(igWindow.rows,growthYear);
  const fbPoints=fbMeta.length?fbMeta:fbLocal;
  const igPoints=igLocal.length?igLocal:igMeta;
  const series=[];
  if(fbPoints.length) series.push({label:'Facebook',color:'#1877F2',points:fbPoints});
  if(igPoints.length) series.push({label:'Instagram',color:'#E1306C',points:igPoints});
  if(!series.length){
    area.innerHTML=`<div class="growth-empty">📅 Todavía no hay suficientes datos para ${growthYear}. El dashboard guardará Facebook e Instagram cada día que lo abras para construir la tendencia local.</div>`;
    return;
  }
  const sourceParts=[];
  if(fbPoints.length) sourceParts.push(`Facebook: ${fbMeta.length?'Meta':'acumulado local'}`);
  if(igPoints.length) sourceParts.push(`Instagram: ${igLocal.length?'acumulado local':`Meta · últimos ${igWindow.windowDays} días`}`);
  const igMissing=!igPoints.length&&cache[pageId]?.hasIG?`<div class="growth-missing-ig">Instagram aún no tiene serie: se irá acumulando cada día que abras el dashboard.</div>`:'';
  area.innerHTML=`<div class="growth-legend">${series.map(item=>`<span><i style="background:${item.color}"></i>${item.label}</span>`).join('')}</div><div class="growth-source">Crecimiento acumulado dentro del periodo · ${sourceParts.join(' · ')}</div>${igMissing}<canvas id="cGrowth"></canvas>`;
  const c=document.getElementById('cGrowth');
  const W=Math.max(220,c.parentElement?.clientWidth||320),H=180; setupCanvas(c,W,H);
  multiLineChart(c.getContext('2d'),W,H,series);
}

// ════════ VIEW: COMPARAR ════════
function comparisonYearsDiffer(a,b){return !!(a&&b&&String(a).slice(0,4)!==String(b).slice(0,4));}
function comparisonMonthLabel(key,emphasizeYear=false){
  if(!key)return '';
  const label=monthLabel(key);if(!emphasizeYear)return label;
  const year=String(key).slice(0,4);
  return `${label.slice(0,-year.length)}<strong style="color:var(--accent)">${year}</strong>`;
}

function viewComparar(data){
  const scoped=platformPosts(analyticsPosts(data));
  const months=[...new Set(scoped.map(p=>monthKey(p._dt)))].sort().reverse();
  if(!compareMonthA||!months.includes(compareMonthA)) compareMonthA=(monthFilter&&months.includes(monthFilter)?monthFilter:months[0])||null;
  if(compareMonthB&&(!months.includes(compareMonthB)||compareMonthB===compareMonthA)) compareMonthB=null;
  const allFiltered=getFiltered(compareMonthB||!monthFilter?scoped:scoped.filter(p=>monthKey(p._dt)===monthFilter));
  const metric=COMPARE_CHART_METRICS[compareMetric]||COMPARE_CHART_METRICS.eng;
  const chartOrderHelp=compareChartOrder==='chronological'
    ? 'fecha de publicación · el color identifica la red'
    : `${metric.label} · ${compareChartOrder==='desc'?'mayor a menor':'menor a mayor'}`;
  const selected=new Set([compareMonthA,compareMonthB].filter(Boolean));
  const chartPosts=compareMonthB?allFiltered.filter(p=>selected.has(monthKey(p._dt))):allFiltered;
  let posts=chartPosts;
  const periodLabel=monthFilter?monthLabel(monthFilter):scoped.some(p=>p._plat==='TT')?(platFilter==='tt'?'TikTok Studio':'historial cargado e importado'):loadedPeriodLabel(data).toLowerCase();
  const differentYears=comparisonYearsDiffer(compareMonthA,compareMonthB);
  const monthALabel=comparisonMonthLabel(compareMonthA,differentYears),monthBLabel=comparisonMonthLabel(compareMonthB,differentYears);
  const periodDescription=monthFilter||scoped.some(p=>p._plat==='TT')?periodLabel:`los ${periodLabel}`;
  const periodPanel=compareMonthB?monthComparisonPanel(chartPosts,compareMonthA,compareMonthB):`<div class="insight compare-all-note"><span class="ico">📚</span>Mostrando juntas <strong>todas las publicaciones de ${periodDescription}</strong>. Elige un segundo mes para activar la comparación VS.</div>`;
  const nSugg=suggestPairs(data).length;
  if(combineMode&&platFilter!=='tt') posts=combinePairs(posts);
  const monthATablePosts=compareMonthB?posts.filter(p=>monthKey(p._dt)===compareMonthA):[];
  const monthBTablePosts=compareMonthB?posts.filter(p=>monthKey(p._dt)===compareMonthB):[];
  const combineInsight = combineMode&&platFilter!=='tt' ? `<div class="insight" style="margin-bottom:14px"><span class="ico">🔗</span>Mostrando ${LS.pairs.length} pieza(s) vinculada(s) como una sola fila (mismo día = automático, 1+ día = confirmado por ti). Los posts sin pareja quedan individuales.</div>` : '';
  document.getElementById('viewBody').innerHTML=`
    <div class="compare-periods">
      <label class="period-control"><span>Mes A (al comparar)</span>
        <select class="period-select" onchange="setCompareMonth('a',this.value)">
          ${months.map(k=>`<option value="${k}" ${compareMonthA===k?'selected':''}>${monthLabel(k)}</option>`).join('')}
        </select>
      </label>
      <span class="compare-vs">VS</span>
      <label class="period-control"><span>Comparar contra</span>
        <select class="period-select" onchange="setCompareMonth('b',this.value)">
          <option value="" ${!compareMonthB?'selected':''}>Sin comparación</option>
          ${months.filter(k=>k!==compareMonthA).map(k=>`<option value="${k}" ${compareMonthB===k?'selected':''}>${monthLabel(k)}</option>`).join('')}
        </select>
      </label>
      <label class="period-control metric-control"><span>Qué miden las barras</span>
        <select class="period-select" onchange="setCompareMetric(this.value)">
          ${Object.entries(COMPARE_CHART_METRICS).map(([key,value])=>`<option value="${key}" ${compareMetric===key?'selected':''}>${value.label}</option>`).join('')}
        </select>
      </label>
      <label class="period-control order-control"><span>Orden de barras y tablas</span>
        <select class="period-select" onchange="setCompareChartOrder(this.value)">
          <option value="chronological" ${compareChartOrder==='chronological'?'selected':''}>Por fecha</option>
          <option value="desc" ${compareChartOrder==='desc'?'selected':''}>Mayor a menor · ${metric.label}</option>
          <option value="asc" ${compareChartOrder==='asc'?'selected':''}>Menor a mayor · ${metric.label}</option>
        </select>
      </label>
    </div>
    ${periodPanel}
    ${combineInsight}
    <div class="card-box">
      <div class="card-hdr">
        <div class="card-title">${compareMonthB?`${monthALabel} VS ${monthBLabel}`:`Todas las publicaciones · ${periodLabel}`}</div>
        <div class="controls">
          <button class="ctrl-btn ${compareFilter==='todos'?'active':''}" onclick="setFilter('todos')">Todos</button>
          <button class="ctrl-btn ${compareFilter==='organico'?'active':''}" onclick="setFilter('organico')">🟢 Orgánico</button>
          <button class="ctrl-btn ${compareFilter==='pagado'?'active':''}" onclick="setFilter('pagado')">💰 Pagado</button>
          ${platFilter!=='tt'?`<button class="ctrl-btn ${combineMode?'active':''}" onclick="toggleCombine()">🔗 Ver piezas vinculadas</button>
          <button class="btn-report" onclick="openLinkModal()">🔗 Vincular piezas${nSugg?` (${nSugg})`:''}</button>`:''}
          <button class="btn-export" onclick="exportXLSX('${currentPage.id}')" title="Incluye las publicaciones de todos los meses cargados e importados">📥 Excel · ${LS.tiktok[currentPage.id]?.posts.length?'historial disponible':data.allHistoryLoaded?'historial completo':loadedMonthCount(data)+' meses'}</button>
        </div>
      </div>
      <div class="chart-axis-guide"><span><strong>Eje X:</strong> ${chartOrderHelp}</span><span><strong>Eje Y:</strong> ${metric.label} · ${metric.help}</span></div>
      ${compareMonthB?`<div class="compare-chart-grid">
        <div class="compare-chart-panel"><div class="compare-chart-title">${monthALabel} <span>${monthATablePosts.length} posts</span></div><div class="compare-chart-metric">${metric.label}</div><canvas id="cBarsA"></canvas></div>
        <div class="compare-chart-panel"><div class="compare-chart-title">${monthBLabel} <span>${monthBTablePosts.length} posts</span></div><div class="compare-chart-metric">${metric.label}</div><canvas id="cBarsB"></canvas></div>
      </div>`:'<canvas id="cBars"></canvas>'}
    </div>
    ${compareMonthB?`<div class="compare-table-grid">
      <div class="card-box compare-table-card">
        <div class="card-hdr"><div class="card-title">Publicaciones · ${monthALabel}</div><span class="mini-table-count">${monthATablePosts.length} posts</span></div>
        <div class="tbl-wrap mini-compare-table" id="tblWrapA"></div>
      </div>
      <div class="card-box compare-table-card">
        <div class="card-hdr"><div class="card-title">Publicaciones · ${monthBLabel}</div><span class="mini-table-count">${monthBTablePosts.length} posts</span></div>
        <div class="tbl-wrap mini-compare-table" id="tblWrapB"></div>
      </div>
    </div>`:`<div class="card-box">
      <div class="card-hdr"><div class="card-title">Tabla comparativa · sigue los controles superiores</div></div>
      <div class="tbl-wrap" id="tblWrap"></div>
    </div>`}`;
  if(compareMonthB){
    const sharedMax=Math.max(...posts.map(p=>p[metric.key]||0),1);
    drawBars(monthATablePosts,'cBarsA',metric.key,sharedMax,compareChartOrder);
    drawBars(monthBTablePosts,'cBarsB',metric.key,sharedMax,compareChartOrder);
    renderMonthCompareTable(monthATablePosts,'tblWrapA',metric);
    renderMonthCompareTable(monthBTablePosts,'tblWrapB',metric);
  }else{
    drawBars(posts,'cBars',metric.key,null,compareChartOrder);
    renderTable(posts,metric);
  }
}
function toggleCombine(){ combineMode=!combineMode; renderView(); }
function setCompareMetric(metric){ if(COMPARE_CHART_METRICS[metric]) compareMetric=metric; renderView(); }
function setCompareChartOrder(order){ if(['chronological','desc','asc'].includes(order)) compareChartOrder=order; renderView(); }

function setCompareMonth(which,value){
  if(which==='a'){
    compareMonthA=value||null;
    if(compareMonthB===compareMonthA) compareMonthB=null;
  }else compareMonthB=value||null;
  renderView();
}

function monthComparisonPanel(posts,a,b){
  const summarize=month=>{
    const rows=posts.filter(p=>monthKey(p._dt)===month);
    const sum=k=>rows.reduce((total,p)=>total+(p[k]||0),0);
    return {posts:rows.length,eng:Math.round(avg(rows.map(p=>p._eng))),reach:sum('_reach'),views:sum('_vviews')};
  };
  const left=summarize(a),right=summarize(b),differentYears=comparisonYearsDiffer(a,b);
  const leftLabel=comparisonMonthLabel(a,differentYears),rightLabel=comparisonMonthLabel(b,differentYears);
  const delta=(current,base)=>base?Math.round((current-base)/base*100):null;
  const cell=(label,key)=>{
    const d=delta(left[key],right[key]);
    return `<div class="month-compare-card">
      <div class="month-compare-label">${label}</div>
      <div class="month-compare-values"><strong>${fmt(left[key])}</strong><span>${fmt(right[key])}</span></div>
      <div class="month-delta ${d===null?'neutral':d>=0?'positive':'negative'}">${d===null?'Sin base':`${d>=0?'+':''}${d}%`} <small>${leftLabel} vs ${rightLabel}</small></div>
    </div>`;
  };
  return `<div class="month-compare-summary">
    <div class="month-compare-head"><strong>${leftLabel}</strong><span>comparado con</span><strong>${rightLabel}</strong></div>
    <div class="month-compare-grid">${cell('Publicaciones','posts')}${cell('Eng. promedio','eng')}${cell('Alcance total','reach')}${cell('Views totales','views')}</div>
  </div>`;
}

const LINK_WINDOW_DAYS=3; // ventana para sugerir candidatos FB/IG como misma pieza

function pairKey(fbId,igId){ return fbId+'|'+igId; }
function isLinked(id){ return LS.pairs.some(p=>p.fb===id||p.ig===id); }

// Sugiere candidatos (mismo contenido en FB e IG) por cercanía de fecha — NUNCA agrupa solo, requiere tu confirmación
function suggestPairs(data){
  const fbPosts=data.posts.filter(p=>p._plat==='FB'&&!isLinked(p.id));
  const igPosts=data.posts.filter(p=>p._plat==='IG'&&!isLinked(p.id));
  const suggestions=[];
  fbPosts.forEach(fp=>{
    let best=null,bestDiff=Infinity;
    igPosts.forEach(ip=>{
      if(LS.rejected.includes(pairKey(fp.id,ip.id))) return;
      const diffDays=Math.abs(fp._dt-ip._dt)/86400000;
      if(diffDays<=LINK_WINDOW_DAYS && diffDays<bestDiff){ bestDiff=diffDays; best=ip; }
    });
    if(best) suggestions.push({fb:fp,ig:best,diffDays:bestDiff});
  });
  suggestions.sort((a,b)=>a.diffDays-b.diffDays);
  return suggestions;
}

function confirmLink(fbId,igId){ LS.pairs.push({fb:fbId,ig:igId,auto:false}); LS.save(); renderLinkModal(); renderView(); }
function rejectLink(fbId,igId){ LS.rejected.push(pairKey(fbId,igId)); LS.save(); renderLinkModal(); }
function unlinkPair(fbId,igId){ LS.pairs=LS.pairs.filter(p=>!(p.fb===fbId&&p.ig===igId)); LS.save(); renderLinkModal(); renderView(); }
function manualLink(){
  const fb=document.getElementById('manFb').value, ig=document.getElementById('manIg').value;
  if(!fb||!ig) return alert('Selecciona un post de cada red.');
  confirmLink(fb,ig);
}

function openLinkModal(){ document.getElementById('linkModal').style.display='flex'; renderLinkModal(); }
function closeLinkModal(){ document.getElementById('linkModal').style.display='none'; }

function renderLinkModal(){
  const data=cache[currentPage.id];
  if(!data?.posts) {
    document.getElementById('linkModalBody').textContent='No hay publicaciones de Meta cargadas.';
    return;
  }
  const byId={}; data.posts.forEach(p=>byId[p.id]=p);
  const confirmed=LS.pairs.filter(p=>byId[p.fb]&&byId[p.ig]);
  const suggestions=suggestPairs(data);

  const thumbRow=(fp,ip)=>`<div class="link-thumbs">${fp.full_picture?`<img src="${fp.full_picture}"/>`:'<div class="link-noimg">📘</div>'}${ip.full_picture?`<img src="${ip.full_picture}"/>`:'<div class="link-noimg">📸</div>'}</div>`;

  const confirmedHtml=confirmed.map(p=>{
    const fp=byId[p.fb],ip=byId[p.ig];
    const badge=p.auto?'🤖 Auto (mismo día)':'✅ Confirmado por ti';
    return `<div class="link-row">
      ${thumbRow(fp,ip)}
      <div class="link-info">
        <div class="link-meta">${badge} — 📘 ${fmtDate(fp.created_time)} · 📸 ${fmtDate(ip.created_time)}</div>
        <div class="link-caption">📘 ${esc((fp.message||'sin texto').slice(0,55))}...</div>
        <div class="link-caption">📸 ${esc((ip.message||'sin texto').slice(0,55))}...</div>
      </div>
      <button class="btn-g" onclick="unlinkPair('${p.fb}','${p.ig}')">Desvincular</button>
    </div>`;
  }).join('');

  const suggHtml=suggestions.length?suggestions.map(s=>`
    <div class="link-row">
      ${thumbRow(s.fb,s.ig)}
      <div class="link-info">
        <div class="link-meta">📘 ${fmtDate(s.fb.created_time)} · 📸 ${fmtDate(s.ig.created_time)} — ${s.diffDays<1?'mismo día':Math.round(s.diffDays)+' día(s) de diferencia'}</div>
        <div class="link-caption">📘 ${esc((s.fb.message||'sin texto').slice(0,55))}...</div>
        <div class="link-caption">📸 ${esc((s.ig.message||'sin texto').slice(0,55))}...</div>
      </div>
      <div class="link-actions">
        <button class="btn-p" onclick="confirmLink('${s.fb.id}','${s.ig.id}')">✅ Misma pieza</button>
        <button class="btn-g" onclick="rejectLink('${s.fb.id}','${s.ig.id}')">❌ No</button>
      </div>
    </div>`).join(''):'<p style="color:var(--muted);font-size:12px;padding:8px 0">No hay sugerencias nuevas dentro de ±3 días.</p>';

  const unlinkedFb=data.posts.filter(p=>p._plat==='FB'&&!isLinked(p.id));
  const unlinkedIg=data.posts.filter(p=>p._plat==='IG'&&!isLinked(p.id));

  document.getElementById('linkModalBody').innerHTML=`
    ${confirmed.length?`<div class="link-section-title">Vinculadas (${confirmed.length})</div>${confirmedHtml}`:''}
    <div class="link-section-title">Sugerencias (± ${LINK_WINDOW_DAYS} días)</div>
    ${suggHtml}
    <div class="link-section-title">Vincular manualmente (para casos fuera de la ventana)</div>
    <div class="link-manual">
      <select id="manFb"><option value="">— Post de Facebook —</option>${unlinkedFb.map(p=>`<option value="${p.id}">${fmtDate(p.created_time)} — ${esc((p.message||'sin texto').slice(0,40))}</option>`).join('')}</select>
      <select id="manIg"><option value="">— Post de Instagram —</option>${unlinkedIg.map(p=>`<option value="${p.id}">${fmtDate(p.created_time)} — ${esc((p.message||'sin texto').slice(0,40))}</option>`).join('')}</select>
      <button class="btn-p" onclick="manualLink()">🔗 Vincular</button>
    </div>`;
}

// Combina SOLO las piezas que confirmaste manualmente; el resto queda individual
function combinePairs(posts){
  const byId={}; posts.forEach(p=>byId[p.id]=p);
  const used=new Set();
  const merged=[];
  LS.pairs.forEach(pair=>{
    const fp=byId[pair.fb], ip=byId[pair.ig];
    if(!fp||!ip) return; // no pertenece a esta página o quedó fuera del filtro actual
    used.add(fp.id); used.add(ip.id);
    const arr=[fp,ip];
    const S=k=>arr.reduce((s,p)=>s+(p[k]||0),0);
    const m={
      id:'pair_'+pair.fb+'_'+pair.ig,
      _dt:fp._dt<ip._dt?fp._dt:ip._dt,
      created_time:(fp._dt<ip._dt?fp:ip).created_time,
      _plat:'FB+IG',
      _fmt:[...new Set([fp._fmt,ip._fmt])].join(' / '),
      _likes:S('_likes'),_comments:S('_comments'),_shares:S('_shares'),
      _saved:S('_saved'),_reach:S('_reach'),_vviews:S('_vviews'),
      _paid:fp._paid||ip._paid,
      full_picture:fp.full_picture||ip.full_picture||'',
      message:`[FB] ${fp.message||'(sin texto)'}  ·  [IG] ${ip.message||'(sin texto)'}`,
      _members:arr
    };
    m._eng=m._likes+m._comments+m._shares;
    merged.push(m);
  });
  const rest=posts.filter(p=>!used.has(p.id));
  return [...merged,...rest];
}

function getFiltered(posts){
  if(compareFilter==='organico') return posts.filter(p=>!p._paid);
  if(compareFilter==='pagado') return posts.filter(p=>p._paid);
  return posts;
}
function setFilter(f){ compareFilter=f; renderView(); }

function renderTable(posts,metric=COMPARE_CHART_METRICS.eng){
  const sorted=orderComparePosts(posts,metric.key,compareChartOrder);
  const header=(key,label)=>`<th style="cursor:default;color:${metric.key===key?'var(--accent)':'#fff'}">${label}</th>`;
  const rows=sorted.map(p=>{
    const isMerged=p._fmt.includes('/');
    const fmtTag=isMerged?'':`tag-${p._fmt.toLowerCase().replace('á','a')}`;
    return `<tr>
      <td><button class="paid-toggle" onclick="togglePaid('${p.id}')" title="Marcar pagado/orgánico">${p._paid?'💰':'🟢'}</button></td>
      <td style="text-align:center"${p._plat==='TT'?' class="tt-platform-mark" title="TikTok"':''}>${platformIcon(p._plat)}</td>
      <td style="white-space:nowrap;color:var(--muted)">${fmtDate(p.created_time)}</td>
      <td><span class="tag ${fmtTag}">${p._fmt}</span></td>
      <td class="td-text">${esc(p.message||'Sin texto')}</td>
      <td class="td-num">${p._likes}</td>
      <td class="td-num">${p._comments}</td>
      <td class="td-num">${p._shares}</td>
      <td class="td-num" style="color:var(--green)">${p._eng}</td>
      <td class="td-num" style="color:var(--yellow)">${p._reach>0?fmt(p._reach):'—'}</td>
      <td class="td-num" style="color:var(--cyan)">${p._vviews>0?fmt(p._vviews):'—'}</td>
    </tr>`;
  }).join('');
  document.getElementById('tblWrap').innerHTML=`<table>
    <thead><tr>
      <th style="cursor:default;color:#fff"></th>
      <th style="cursor:default;color:#fff">Red</th>
      <th style="cursor:default;color:#fff">Fecha</th>
      <th style="cursor:default;color:#fff">Formato</th>
      <th style="cursor:default;color:#fff">Texto</th>
      ${header('_likes','❤️')}
      ${header('_comments','💬')}
      ${header('_shares','🔁')}
      ${header('_eng','Total')}
      ${header('_reach','Alcance')}
      ${header('_vviews','▶ Views')}
    </tr></thead><tbody>${rows}</tbody></table>`;
}

function renderMonthCompareTable(posts,targetId,metric){
  const sorted=orderComparePosts(posts,metric.key,compareChartOrder);
  const rows=sorted.map(p=>{
    const isMerged=p._fmt.includes('/');
    const fmtTag=isMerged?'':`tag-${p._fmt.toLowerCase().replace('á','a')}`;
    const value=p[metric.key]||0;
    return `<tr>
      <td class="mini-date">${fmtDate(p.created_time)}</td>
      <td class="mini-platform${p._plat==='TT'?' tt-platform-mark':''}" title="${p._plat}">${platformIcon(p._plat)}${p._paid?' 💰':''}</td>
      <td class="mini-content"><span class="tag ${fmtTag}">${p._fmt}</span><span title="${esc(p.message||'Sin texto')}">${esc(p.message||'Sin texto')}</span></td>
      <td class="td-num mini-metric">${fmt(value)}</td>
    </tr>`;
  }).join('');
  document.getElementById(targetId).innerHTML=`<table>
    <thead><tr><th style="cursor:default;color:#fff">Fecha</th><th style="cursor:default;color:#fff">Red</th><th style="cursor:default;color:#fff">Contenido</th><th style="cursor:default;color:var(--accent)">${metric.label}</th></tr></thead>
    <tbody>${rows||'<tr><td colspan="4" class="mini-empty">Sin publicaciones</td></tr>'}</tbody>
  </table>`;
}

function togglePaid(id){
  const pair=String(id).startsWith('pair_')?LS.pairs.find(p=>`pair_${p.fb}_${p.ig}`===id):null;
  const targets=pair?[pair.fb,pair.ig]:[id];
  const nextPaid=pair?!(LS.paid[pair.fb]||LS.paid[pair.ig]):!LS.paid[id];
  if(pair) delete LS.paid[id];
  targets.forEach(targetId=>{
    if(nextPaid) LS.paid[targetId]=true;
    else delete LS.paid[targetId];
  });
  LS.save();
  const targetSet=new Set(targets);
  Object.values(cache).forEach(d=>d.posts?.forEach(p=>{ if(targetSet.has(p.id)) p._paid=!!LS.paid[p.id]; }));
  renderView();
}

// ════════ VIEW: FORMATOS Y HORARIOS ════════
function viewFormatos(data){
  const posts=P(data);
  const fmts={};
  posts.forEach(p=>{ if(!fmts[p._fmt]) fmts[p._fmt]={n:0,eng:0}; fmts[p._fmt].n++; fmts[p._fmt].eng+=p._eng; });
  const fmtArr=Object.entries(fmts).map(([k,v])=>({fmt:k,n:v.n,avg:Math.round(v.eng/v.n)})).sort((a,b)=>b.avg-a.avg);
  const maxFmt=Math.max(...fmtArr.map(f=>f.avg),1);
  const fmtColors={'Video':platFilter==='tt'?'var(--tt)':'var(--ig)','Foto':'var(--accent)','Álbum':'var(--accent2)','Texto':'var(--muted)','Link':'var(--cyan)'};
  const fmtBars=fmtArr.map(f=>`<div class="fmt-row">
    <div class="fmt-label">${f.fmt}</div>
    <div class="fmt-bar-wrap"><div class="fmt-bar" style="width:${Math.max(8,(f.avg/maxFmt)*100)}%;background:${fmtColors[f.fmt]||'var(--accent)'}">${f.avg}</div></div>
    <div class="fmt-count">${f.n} posts</div></div>`).join('');

  let fmtInsight='';
  if(fmtArr.length>=2){
    const best=fmtArr[0], worst=fmtArr[fmtArr.length-1];
    if(worst.avg>0){
      const x=(best.avg/worst.avg).toFixed(1);
      fmtInsight=`<div class="insight"><span class="ico">💡</span>Tus posts de <strong>${best.fmt}</strong> rinden <strong>${x}x más</strong> engagement que los de ${worst.fmt}. Conviene hacer más ${best.fmt}.</div>`;
    }
  }

  const heat={}; let maxHeat=0;
  const timedPosts=posts.filter(p=>p._hasPostTime!==false);
  timedPosts.forEach(p=>{ const d=p._dt.getDay(), h=p._dt.getHours(); const k=`${d}-${h}`; heat[k]=(heat[k]||0)+p._eng; if(heat[k]>maxHeat)maxHeat=heat[k]; });
  const hoursUsed=[...new Set(timedPosts.map(p=>p._dt.getHours()))].sort((a,b)=>a-b);
  let heatHtml=`<div class="heat-grid"><div class="heat-corner"></div>`;
  DAYS.forEach(d=>heatHtml+=`<div class="heat-daylbl">${d}</div>`);
  hoursUsed.forEach(h=>{
    heatHtml+=`<div class="heat-hrlbl">${h}:00</div>`;
    for(let d=0;d<7;d++){
      const v=heat[`${d}-${h}`]||0;
      const intensity=maxHeat>0?v/maxHeat:0;
      const bg=v>0?`rgba(17,17,17,${0.10+intensity*0.75})`:'rgba(17,17,17,0.04)';
      heatHtml+=`<div class="heat-cell" style="background:${bg}" title="${DAYS[d]} ${h}:00 — ${v} eng">${v>0?v:''}</div>`;
    }
  });
  heatHtml+=`</div>`;

  let bestSlot='',bestVal=0;
  Object.entries(heat).forEach(([k,v])=>{ if(v>bestVal){bestVal=v;bestSlot=k;} });
  const [bd,bh]=bestSlot?bestSlot.split('-'):['',''];

  const lenBuckets={'Corto (<100)':{n:0,eng:0},'Medio (100-300)':{n:0,eng:0},'Largo (>300)':{n:0,eng:0}};
  posts.forEach(p=>{ const l=(p.message||'').length; const b=l<100?'Corto (<100)':l<=300?'Medio (100-300)':'Largo (>300)'; lenBuckets[b].n++; lenBuckets[b].eng+=p._eng; });
  const lenArr=Object.entries(lenBuckets).filter(([k,v])=>v.n>0).map(([k,v])=>({k,n:v.n,avg:Math.round(v.eng/v.n)}));
  const maxLen=Math.max(...lenArr.map(l=>l.avg),1);
  const lenBars=lenArr.map(l=>`<div class="fmt-row"><div class="fmt-label" style="width:120px">${l.k}</div><div class="fmt-bar-wrap"><div class="fmt-bar" style="width:${Math.max(8,(l.avg/maxLen)*100)}%;background:var(--orange)">${l.avg}</div></div><div class="fmt-count">${l.n}</div></div>`).join('');

  const withQ=posts.filter(p=>(p.message||'').includes('?')), noQ=posts.filter(p=>!(p.message||'').includes('?'));
  const qAvg=avg(withQ.map(p=>p._eng)).toFixed(0), nqAvg=avg(noQ.map(p=>p._eng)).toFixed(0);

  document.getElementById('viewBody').innerHTML=`
    ${fmtInsight}
    <div class="chart-2col">
      <div class="card-box"><div class="card-hdr"><div class="card-title">Engagement por Formato</div></div>${fmtBars||'<p style="color:var(--muted);font-size:12px">Sin datos</p>'}</div>
      <div class="card-box"><div class="card-hdr"><div class="card-title">Largo de Texto vs Engagement</div></div>${lenBars||'<p style="color:var(--muted);font-size:12px">Sin datos</p>'}</div>
    </div>
    <div class="card-box">
      <div class="card-hdr"><div class="card-title">Mapa de Calor — Día × Hora</div></div>
      ${bestSlot?`<div class="insight" style="margin-bottom:14px"><span class="ico">🕐</span>Tu mejor momento histórico: <strong>${DAYS[bd]} a las ${bh}:00</strong> (${bestVal} engagement acumulado).</div>`:''}
      ${timedPosts.length?heatHtml:'<div class="analysis-note">Sin horas de publicación registradas.</div>'}
    </div>
    <div class="card-box">
      <div class="card-hdr"><div class="card-title">¿Las preguntas funcionan?</div></div>
      <div style="display:flex;gap:30px;flex-wrap:wrap">
        <div><div class="sc-lbl">Posts CON pregunta</div><div class="sc-val gr" style="font-size:26px">${qAvg}</div><div class="sc-sub" style="color:var(--muted)">${withQ.length} posts · eng promedio</div></div>
        <div><div class="sc-lbl">Posts SIN pregunta</div><div class="sc-val or" style="font-size:26px">${nqAvg}</div><div class="sc-sub" style="color:var(--muted)">${noQ.length} posts · eng promedio</div></div>
      </div>
    </div>`;
}

// ════════ VIEW: ANÁLISIS ════════
function viewAnalisis(data){
  const posts=P(data),org=posts.filter(post=>!post._paid),snapshots=LS.snaps[currentPage.id]||[];
  const evaluated=org.map(post=>({post,...calculatePostER(post,snapshots)}));
  const excluded=evaluated.filter(row=>!row.rankable);
  const ranked=scoreERPercentiles(evaluated.filter(row=>row.rankable)).sort((a,b)=>b.score-a.score||b.er-a.er||b.post._dt-a.post._dt);
  const top3=ranked.slice(0,3),topIds=new Set(top3.map(row=>row.post.id));
  const bot3=ranked.length>=6?[...ranked].reverse().filter(row=>!topIds.has(row.post.id)).slice(0,3):[];

  const dayEng=[0,0,0,0,0,0,0],dayCnt=[0,0,0,0,0,0,0];
  org.forEach(post=>{const day=post._dt.getDay();dayEng[day]+=post._eng;dayCnt[day]++;});
  const dayAvg=dayEng.map((value,index)=>dayCnt[index]?Math.round(value/dayCnt[index]):0);
  const bestDay=dayAvg.indexOf(Math.max(...dayAvg));
  const trendFor=platform=>{
    const rows=org.filter(post=>post._plat===platform).sort((a,b)=>b._dt-a._dt);
    if(rows.length<10) return null;
    const latest=avg(rows.slice(0,5).map(post=>post._eng)),previous=avg(rows.slice(5,10).map(post=>post._eng));
    return previous>0?Math.round((latest-previous)/previous*100):0;
  };
  const trendHtml=(label,value,color)=>`<div class="network-trend"><span style="color:${color}">${label}</span><strong class="${value===null?'':value>=0?'positive':'negative'}">${value===null?'Datos insuficientes':`${value>=0?'▲ +':'▼ '}${value}%`}</strong><small>${value===null?'Se necesitan 10 posts orgánicos':'Últimos 5 vs 5 anteriores'}</small></div>`;
  const rankHtml=(list,color)=>list.map(row=>{const post=row.post,img=post.full_picture||'';return `<div class="rank-post">
    ${img?`<img class="rank-thumb" src="${img}" onerror="this.outerHTML='<div class=&quot;rank-thumb&quot;>📝</div>'"/>`:'<div class="rank-thumb">📝</div>'}
    <div class="rank-info"><div class="rank-text">${esc(post.message?.slice(0,45)||'Sin texto')}</div><div class="rank-meta">${post._plat} · ${fmtDate(post.created_time)} · ${post._fmt} · ER ${row.er.toFixed(2)}% (${row.label})</div></div>
    <div class="rank-score" style="color:${color}">${row.score.toFixed(1)}/10${row.sampleSmall?'<small>muestra chica</small>':''}</div></div>`;}).join('');
  const bottomPanel=ranked.length>=6
    ? `<div class="card-box"><div class="card-hdr"><div class="card-title">📉 Necesitan mejora</div></div><div class="rank-posts">${rankHtml(bot3,'var(--red)')}</div></div>`
    : `<div class="card-box"><div class="card-hdr"><div class="card-title">📉 Necesitan mejora</div></div><div class="analysis-note">Se necesitan al menos 6 publicaciones orgánicas con ER calculable para separar un grupo inferior sin repetir el Top.</div></div>`;
  const excludedHtml=excluded.map(row=>`<li><strong>${row.post._plat} · ${fmtDate(row.post.created_time)}</strong> — ${esc(firstCaptionLine(row.post.message).slice(0,90))}</li>`).join('');

  document.getElementById('viewBody').innerHTML=`
    <div class="card-hdr" style="margin-bottom:14px"><div class="card-title">Análisis de Rendimiento (orgánico)</div><button class="btn-report" onclick="genReport('${currentPage.id}')">📋 Generar Reporte para Codex</button></div>
    <div class="chart-2col"><div class="card-box"><div class="card-hdr"><div class="card-title">🏆 Top 3 (orgánico)</div></div><div class="rank-posts">${rankHtml(top3,'var(--green)')||'Sin datos comparables'}</div></div>${bottomPanel}</div>
    <div class="card-box"><div class="card-hdr"><div class="card-title">Resumen</div></div><div class="stats-grid">
      <div class="sc"><div class="sc-lbl">ER Orgánico comparable</div><div class="sc-val ye">${ranked.length?avg(ranked.map(row=>row.er)).toFixed(2)+'%':'—'}</div><div class="sc-sub">${ranked.length} incluidos · ${excluded.length} excluidos</div></div>
      <div class="sc trend-card"><div class="sc-lbl">Tendencia por red</div>${platFilter!=='tt'?trendHtml('📘 FB',trendFor('FB'),'var(--fb)')+trendHtml('📸 IG',trendFor('IG'),'var(--ig)'):''}${posts.some(p=>p._plat==='TT')?trendHtml('🎵 TikTok',trendFor('TT'),'var(--tt)'):''}</div>
      <div class="sc"><div class="sc-lbl">Mejor día</div><div class="sc-val bl">${DAYS[bestDay]}</div></div>
      <div class="sc"><div class="sc-lbl">Posts orgánicos</div><div class="sc-val pu">${org.length}/${posts.length}</div></div>
    </div></div>
    <details class="card-box analysis-excluded"><summary>Sin datos suficientes (${excluded.length})</summary><p>Estas publicaciones no tienen alcance real ni un snapshot de seguidores guardado en una fecha igual o anterior a su publicación, por lo que se excluyen del ranking para no estimarlas con seguidores actuales.</p>${excluded.length?`<ul>${excludedHtml}</ul>`:'<div class="analysis-note">Todas las publicaciones orgánicas tienen una base válida.</div>'}</details>`;
}

// ════════ COMPARE PAGES ════════
const COMPARE_POST_LIMIT=15;

function summarizePageComparison(posts,followers){
  const counts={FB:0,IG:0},actual=[],estimated=[];
  const engagements=posts.map(post=>{
    counts[post._plat]++;
    // El endpoint ligero de Instagram solo entrega likes y comentarios.
    const engagement=(post._likes||0)+(post._comments||0)+(post._plat==='FB'?(post._shares||0):0);
    // _reach también puede contener impresiones o vistas. Verifica su origen.
    const reach=post._plat==='FB'?post._ins?.post_impressions_unique:post._ins?.reach;
    const fans=followers[post._plat];
    if(reach>0) actual.push(engagement/reach*100);
    if(fans>0) estimated.push(engagement/fans*100);
    return engagement;
  });
  const rates=actual.length?actual:estimated;
  return {counts,n:posts.length,avgEng:posts.length?Number(avg(engagements).toFixed(1)):null,
    er:rates.length?avg(rates):null,erSample:rates.length,erActual:actual.length>0};
}

async function loadPageComparison(page){
  const data=cache[page.id],igId=page.instagram_business_account?.id;
  const fbFollowers=data?.fbFollowers??page.followers_count??(data?.fans>0?data.fans:(page.fan_count>0?page.fan_count:null));
  if(data){
    const fb=data.posts.filter(post=>post._plat==='FB').slice(0,COMPARE_POST_LIMIT);
    const ig=data.posts.filter(post=>post._plat==='IG').slice(0,COMPARE_POST_LIMIT);
    const followers={FB:fbFollowers,IG:igId?data.igFans??null:null};
    return {page,followers,...summarizePageComparison([...fb,...ig],followers),errors:[]};
  }

  const t=window._pt?.[page.id]||TOKEN;
  const [fb,ig,igProfile]=await Promise.allSettled([
    api(`/${page.id}/posts?fields=id,created_time,likes.summary(true),comments.summary(true),shares&limit=${COMPARE_POST_LIMIT}`,t),
    igId?api(`/${igId}/media?fields=id,timestamp,like_count,comments_count&limit=${COMPARE_POST_LIMIT}`,t):null,
    igId?api(`/${igId}?fields=followers_count`,t):null
  ]);
  const fbPosts=(fb.value?.data||[]).slice(0,COMPARE_POST_LIMIT).map(post=>({...post,_plat:'FB'}));
  const igPosts=(ig.value?.data||[]).slice(0,COMPARE_POST_LIMIT).map(igMediaToPost);
  const followers={FB:fbFollowers,IG:igProfile.value?.followers_count??null};
  const errors=[fb.status==='rejected'?'Posts FB':null,ig.status==='rejected'?'Posts IG':null,igProfile.status==='rejected'?'Seguidores IG':null].filter(Boolean);
  return {page,followers,...summarizePageComparison(prepareLoadedPosts([...fbPosts,...igPosts]),followers),errors};
}

async function showCompare(){
  document.querySelectorAll('.pg-btn').forEach(b=>b.classList.remove('active'));
  document.getElementById('cmpBtn').classList.add('active'); closeSB();
  const c=document.getElementById('pgContent');
  document.getElementById('welcome').style.display='none'; c.style.display='block';
  c.innerHTML=`<div class="main-header"><div><div class="main-title">Comparar Todas</div><div class="main-sub">Hasta ${COMPARE_POST_LIMIT} posts recientes disponibles por red · Interacciones: likes y comentarios en ambas redes, más compartidos en Facebook</div></div></div>
    <div class="cmp-grid" id="cGrid" aria-busy="true">${pages.map(()=>'<div class="skel cmp-skel" aria-hidden="true"></div>').join('')}</div>
    <div class="card-box"><div class="card-hdr"><div class="card-title">Engagement Promedio por Página</div></div><canvas id="cmpBars"></canvas></div>`;
  const grid=document.getElementById('cGrid');
  const results=await Promise.all(pages.map(loadPageComparison));
  if(document.getElementById('cGrid')!==grid) return;

  grid.innerHTML=results.map(({page,followers,counts,n,avgEng,er,erSample,erActual,errors},index)=>{
    const pic=page.picture?.data?.url;
    const erLabel=erActual?'ER · alcance real':er===null?'ER sin datos':'ER est. sobre seguidores';
    return `<button type="button" class="cmp-card" data-page-id="${esc(page.id)}" aria-label="Abrir ${esc(page.name)}" aria-describedby="cmp-stats-${index}">
      <span class="cmp-pic" aria-hidden="true">${pic?`<img src="${esc(pic)}" alt="">`:'👤'}</span>
      <span class="cmp-name">${esc(page.name)}</span>
      <span class="cmp-stats" id="cmp-stats-${index}">
        <span><strong class="csv2 bl">${fmt(followers.FB)}</strong><small class="csl2">Seguidores FB</small></span>
        <span><strong class="csv2 pu">${fmt(followers.IG)}</strong><small class="csl2">Seguidores IG</small></span>
        <span><strong class="csv2 pu">${n}</strong><small class="csl2">Posts · ${counts.FB} FB / ${counts.IG} IG</small></span>
        <span><strong class="csv2 gr">${fmt(avgEng)}</strong><small class="csl2">Engagement promedio</small></span>
        <span class="cmp-er"><strong class="csv2 ye">${er===null?'—':er.toFixed(2)+'%'}</strong><small class="csl2">${erLabel}${erSample?` · ${erSample} de ${n} posts`:''}</small></span>
        ${errors.length?`<span class="cmp-note">Datos de Meta no disponibles · ${errors.join(', ')}</span>`:''}
      </span>
    </button>`;
  }).join('');
  grid.setAttribute('aria-busy','false');
  grid.querySelectorAll('.cmp-card').forEach(card=>card.addEventListener('click',()=>selectPage(card.dataset.pageId)));
  const c2=document.getElementById('cmpBars');
  const chartRows=results.filter(result=>result.avgEng!==null);
  if(!chartRows.length){
    if(typeof document.createElement==='function'){
      const empty=document.createElement('div');
      empty.className='empty-panel';
      empty.textContent='Sin publicaciones disponibles para graficar.';
      c2.replaceWith(empty);
    }else c2.replaceWith('Sin publicaciones disponibles para graficar.');
    return;
  }
  const W=Math.max(220,(c2.parentElement?.clientWidth||320)-36),H=200; setupCanvas(c2,W,H);
  barChartLabeled(c2.getContext('2d'),W,H,chartRows.map(result=>result.avgEng),chartRows.map(result=>result.page.name.slice(0,12)),'#111111');
}
