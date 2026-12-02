async function init(){
  setStatus('loading');
  try{ await loadPages(); setStatus('ok','Conectado'); }
  catch(e){ setStatus('err','Token inválido'); welcomeErr(e.message); }
}

// ── Pages ──
async function loadPages(){
  const r=await api('/me/accounts?fields=id,name,access_token,fan_count,followers_count,picture,instagram_business_account&limit=25');
  if(!r.data?.length) throw new Error('No se encontraron páginas.');
  pages=r.data; window._pt={};
  pages.forEach(p=>{ window._pt[p.id]=p.access_token; });
  renderSidebar();
  selectPage(pages[0].id);
}

function renderSidebar(){
  document.getElementById('pgList').innerHTML=pages.map((p,i)=>{
    const pic=p.picture?.data?.url||'';
    return `<button class="pg-btn${i===0?' active':''}" id="b-${p.id}" onclick="selectPage('${p.id}',this)">
      <div class="pg-icon">${pic?`<img src="${pic}"/>`:(p.name[0]||'?')}</div>
      <div class="pg-info"><div class="pg-name">${esc(p.name)}</div>
      <div class="pg-fans">${fmt(p.fan_count||p.followers_count||0)} seg.${p.instagram_business_account?' 📸':''}</div></div></button>`;
  }).join('');
}

function selectPage(id, btn, initialView='resumen'){
  const page=pages.find(p=>p.id===id); if(!page) return;
  document.querySelectorAll('.pg-btn').forEach(b=>b.classList.remove('active'));
  (btn||document.getElementById(`b-${id}`))?.classList.add('active');
  document.getElementById('cmpBtn').classList.remove('active');
  currentPage=page; currentView=initialView; closeSB();
  monthFilter=null; compareMonthA=null; compareMonthB=null; growthYear=null;
  labOutcomeMonth=''; labOutcomePlatform='todos'; labOutcomeSearch='';
  renderShell(page);
  document.querySelectorAll('.vtab').forEach(t=>t.classList.toggle('active',t.dataset.v===currentView));
  if(currentView==='programador'||LS.tiktok[id]){
    initMonthFilter();
    renderView();
  }
  let initialized=false;
  const showProgress=()=>{
    if(currentPage?.id!==page.id||!document.getElementById('viewBody')) return;
    if(!initialized){ initMonthFilter(); initialized=true; }
    renderView();
  };
  loadPageData(page.id,showProgress).then(showProgress).catch(e=>{
    const body=document.getElementById('viewBody');
    if(currentPage?.id!==page.id||!body||currentView==='programador') return;
    if(LS.tiktok[page.id]&&currentView!=='laboratorio') renderView();
    else body.innerHTML=`<div class="state-box"><div class="ico">⚠️</div><h3>Error</h3><p>${esc(e.message)}</p></div>`;
  });
}

// Mes por default: el mes calendario actual si hay posts ahí; si no, el mes más
// reciente que sí tenga posts. El usuario puede luego elegir otro mes o "Todos".
function initMonthFilter(){
  const months=analyticsMonths(cache[currentPage.id]);
  const nowKey=monthKey(new Date());
  if(months.includes(nowKey)) monthFilter=nowKey;
  else if(months.length) monthFilter=months[0];
  else monthFilter=null;
  if(!compareMonthA||!months.includes(compareMonthA)) compareMonthA=monthFilter||months[0]||null;
  if(compareMonthB&&!months.includes(compareMonthB)) compareMonthB=null;
}
function monthKey(d){ return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0'); }
function analyticsMonths(data){
  return [...new Set([
    ...analyticsPosts(data).map(p=>monthKey(p._dt)),
    ...(LS.tiktok[currentPage?.id]?.overview||[]).map(row=>row.date.slice(0,7))
  ])].sort().reverse();
}
function monthLabel(k){
  if(!k) return 'Todos';
  const [y,m]=k.split('-');
  return `${MONTHS_ES[parseInt(m,10)-1]} ${y}`;
}

function renderMonthDropdown(data){
  const months=analyticsMonths(data);
  if(!months.length) return '';
  return `<label class="period-control"><span>📅 ${currentView==='comparar'?'Periodo sin VS':'Periodo'}</span>
    <select class="period-select" onchange="setMonthFilter(this.value)">
      <option value="" ${!monthFilter?'selected':''}>Todos los meses</option>
      ${months.map(k=>`<option value="${k}" ${monthFilter===k?'selected':''}>${monthLabel(k)}</option>`).join('')}
    </select>
  </label>`;
}
function setMonthFilter(v){
  monthFilter=v||null;
  if(currentView==='comparar'){compareMonthA=monthFilter;compareMonthB=null;}
  renderView();
}

function historyRangeLabel(value){return {1:'1 mes',3:'3 meses',6:'6 meses',12:'1 año',24:'2 años',all:'todo el historial'}[String(value)]||'1 mes';}
function loadSelectedHistory(pageId){
  const range=document.getElementById('historyRangeSelect')?.value||'1';
  loadMorePosts(pageId,range);
}
function renderLoadMoreBtn(data){
  const nextMonth=olderMonthRange(loadedMonthCount(data)).key;
  if(data.allHistoryLoaded)return `<button class="ctrl-btn" disabled style="opacity:.65;cursor:default">✓ Todo el historial disponible ya está cargado</button>`;
  if(data.loadingMore)return `<button class="ctrl-btn" disabled style="opacity:.5;cursor:default">⏳ Cargando ${historyRangeLabel(data.loadingMoreSelection)}...</button>`;
  return `<div class="controls">
    <label class="period-control"><span>⏬ Cargar historial desde ${monthLabel(nextMonth)}</span>
      <select class="period-select" id="historyRangeSelect">
        <option value="1">1 mes anterior</option>
        <option value="3">3 meses anteriores</option>
        <option value="6">6 meses anteriores</option>
        <option value="12">1 año anterior</option>
        <option value="24">2 años anteriores</option>
        <option value="all">Todo el historial disponible</option>
      </select>
    </label>
    <button class="ctrl-btn load-older-btn" onclick="loadSelectedHistory('${currentPage.id}')">Cargar periodo</button>
  </div>`;
}

// ── Shell with view tabs ──
function renderShell(page){
  const hasIG=!!page.instagram_business_account;
  const tiktok=LS.tiktok[page.id];
  const c=document.getElementById('pgContent');
  document.getElementById('welcome').style.display='none';
  c.style.display='block';
  c.innerHTML=`
    <div class="main-header">
      <div><div class="main-title">${esc(page.name)}</div><div class="main-sub" id="subLine">Cargando datos...</div></div>
      <div class="controls">
        <button class="ctrl-btn" id="refreshPageBtn" onclick="refreshCurrentPage()" title="Ignorar caché local y volver a consultar Meta">↻ Actualizar</button>
        <button class="ctrl-btn" onclick="document.getElementById('ttImportFile').click()" title="Importar Content u Overview de TikTok Studio (CSV o XLSX)">🎵 Importar CSV TikTok</button>
        <input id="ttImportFile" type="file" accept=".csv,.xlsx" onchange="importTikTokFile(this)" hidden>
        <button class="ctrl-btn" id="ttClearBtn" onclick="clearTikTokImport()" ${tiktok?.posts.length||tiktok?.overview.length?'':'hidden'}>Limpiar TikTok</button>
      </div>
    </div>
    <div id="ttImportStatus" class="tt-import-status" role="status"></div>
    <div class="vtabs">
      <button class="vtab active" data-v="resumen" onclick="setView('resumen')">📊 Resumen</button>
      <button class="vtab" data-v="comparar" onclick="setView('comparar')">📈 Comparar Posts</button>
      <button class="vtab" data-v="formatos" onclick="setView('formatos')">🎬 Formatos y Horarios</button>
      <button class="vtab" data-v="analisis" onclick="setView('analisis')">🧠 Análisis</button>
      <button class="vtab" data-v="laboratorio" onclick="setView('laboratorio')">🧪 Laboratorio</button>
      <button class="vtab" data-v="programador" onclick="setView('programador')">📅 Programador</button>
    </div>
    <div class="ptabs" id="platTabs">
      <button class="ptab" id="pt-todos" onclick="setPlat('todos')">🌐 Todos</button>
      <button class="ptab" id="pt-fb" onclick="setPlat('fb')">📘 Facebook</button>
      ${hasIG?`<button class="ptab" id="pt-ig" onclick="setPlat('ig')">📸 Instagram</button>`:''}
      <button class="ptab" id="pt-tt" onclick="setPlat('tt')" ${tiktok?.posts.length?'':'hidden'}>🎵 TikTok</button>
    </div>
    <div class="controls" id="monthTabsWrap" style="margin-bottom:10px"></div>
    <div id="loadMoreWrap" style="margin-bottom:16px"></div>
    <div id="viewBody"><div class="stats-grid">${sk(4,70)}</div><div class="card-box"><div class="skel" style="height:200px;border-radius:10px"></div></div></div>`;
  updatePlatTabs();
}

function setPlat(f){ platFilter=f; updatePlatTabs(); renderView(); }
function updatePlatTabs(){
  const hasTikTok=!!LS.tiktok[currentPage?.id]?.posts.length;
  if(platFilter==='tt'&&!hasTikTok) platFilter='todos';
  Object.entries({todos:'fb',fb:'fb',ig:'ig',tt:'tt'}).forEach(([key,activeClass])=>{
    const el=document.getElementById('pt-'+key); if(!el) return;
    if(key==='tt') el.hidden=!hasTikTok;
    el.className='ptab'+(platFilter===key?' '+activeClass:'');
  });
}
function P(data,pageId=currentPage?.id){
  let arr=platformPosts(analyticsPosts(data,pageId));
  if(monthFilter) arr=arr.filter(p=>monthKey(p._dt)===monthFilter);
  return arr;
}

function setView(v){
  currentView=v;
  document.querySelectorAll('.vtab').forEach(t=>t.classList.toggle('active',t.dataset.v===v));
  renderView();
}


// ── VIEW ROUTER ──
function renderView(){
  const body=document.getElementById('viewBody');
  if(!currentPage||!body) return;
  const meta=cache[currentPage.id],tiktok=LS.tiktok[currentPage.id];
  const publisherMode=currentView==='programador';
  const hideAnalytics=currentView==='laboratorio'||publisherMode;
  const data=meta||(!hideAnalytics&&tiktok?{posts:[],fans:null,igFans:null,hasIG:false}:null);
  updatePlatTabs();
  const clearTikTok=document.getElementById('ttClearBtn');
  if(clearTikTok) clearTikTok.hidden=!(tiktok?.posts.length||tiktok?.overview.length);
  if(monthFilter&&data&&!analyticsMonths(data).includes(monthFilter)) monthFilter=null;
  document.getElementById('platTabs').style.display=hideAnalytics?'none':'flex';
  document.getElementById('monthTabsWrap').style.display=hideAnalytics?'none':'flex';
  const showMetaHistory=!hideAnalytics&&meta&&platFilter!=='tt';
  document.getElementById('loadMoreWrap').style.display=showMetaHistory?'block':'none';
  document.getElementById('monthTabsWrap').innerHTML=(hideAnalytics||!data)?'':renderMonthDropdown(data);
  document.getElementById('loadMoreWrap').innerHTML=showMetaHistory?renderLoadMoreBtn(meta):'';
  if(publisherMode){
    document.getElementById('subLine').textContent='Publicación programada · Facebook, Instagram y TikTok (asistido)';
    viewProgramador(meta);
    return;
  }
  if(!data){ body.innerHTML=`<div class="state-box"><div class="ico">⚠️</div><h3>Sin datos</h3></div>`; return; }
  const nFb=data.posts.filter(p=>p._plat==='FB').length, nIg=data.posts.filter(p=>p._plat==='IG').length;
  const loadNote=data.metricsLoading?' · ⏳ completando alcance y views':data.fromCache?' · ⚡ datos guardados':'';
  const metaLine=meta?`${loadedPeriodLabel(meta)} de Meta · 📘 ${nFb} posts · ${fmt(data.fans)} seg.${data.hasIG?` | 📸 ${nIg} posts · ${fmt(data.igFans)} seg.`:''}${loadNote}`:'';
  const ttParts=[];
  if(tiktok?.posts.length) ttParts.push(`${tiktok.posts.length} ${tiktok.posts.length===1?'video':'videos'}`);
  if(tiktok?.overview.length) ttParts.push(`${tiktok.overview.length} ${tiktok.overview.length===1?'día':'días'} de Overview`);
  const tiktokLine=ttParts.length?`🎵 TikTok Studio · ${ttParts.join(' · ')}`:'';
  document.getElementById('subLine').textContent=([platFilter==='tt'?'':metaLine,tiktokLine].filter(Boolean)).join(' | ');
  if(currentView==='resumen') viewResumen(data);
  else if(currentView==='comparar') viewComparar(data);
  else if(currentView==='formatos') viewFormatos(data);
  else if(currentView==='analisis') viewAnalisis(data);
  else if(currentView==='laboratorio') viewLaboratorio(data);
}


function setStatus(s,m){const d=document.getElementById('sDot'),t=document.getElementById('sTxt');d.className='dot';t.textContent=m||'Cargando...';if(s==='ok')d.classList.add('ok');else if(s==='err')d.classList.add('err');}
function welcomeErr(msg){const w=document.getElementById('welcome');w.style.display='flex';w.innerHTML=`<div class="ico">⚠️</div><h3>Error</h3><p>${esc(msg)}</p><button class="btn-p" onclick="openTM()">🔑 Actualizar Token</button>`;}
function openTM(){document.getElementById('tkModal').style.display='flex';if(TOKEN)document.getElementById('tkInput').value=TOKEN;}
function closeTM(){document.getElementById('tkModal').style.display='none';}
function saveTK(){const t=document.getElementById('tkInput').value.trim();if(!t)return;TOKEN=t;localStorage.setItem('meta_token',t);closeTM();cache={};clearPageDataCache().catch(()=>{});init();}
async function refreshCurrentPage(){
  if(!currentPage) return;
  const pageId=currentPage.id,activeView=currentView;
  const body=document.getElementById('viewBody');
  delete cache[pageId];
  Object.keys(LS.metricSupport).forEach(key=>{ if(key.startsWith(`v25:${pageId}:`)) delete LS.metricSupport[key]; });
  LS.save();
  await deletePageDataCache(pageId).catch(()=>{});
  if(currentPage?.id!==pageId||currentView!==activeView||document.getElementById('viewBody')!==body) return;
  selectPage(pageId,null,activeView);
}
function toggleSB(){document.getElementById('sidebar').classList.toggle('open');document.getElementById('sOv').classList.toggle('show');}
function closeSB(){document.getElementById('sidebar').classList.remove('open');document.getElementById('sOv').classList.remove('show');}

document.getElementById('tkModal').addEventListener('click',function(e){if(e.target===this)closeTM();});
document.getElementById('tkInput').addEventListener('keydown',e=>{if(e.key==='Enter')saveTK();});
document.getElementById('rptModal').addEventListener('click',function(e){if(e.target===this)this.style.display='none';});
document.getElementById('linkModal').addEventListener('click',function(e){if(e.target===this)closeLinkModal();});
let _rt;window.addEventListener('resize',()=>{clearTimeout(_rt);_rt=setTimeout(()=>{if(currentPage&&(cache[currentPage.id]||LS.tiktok[currentPage.id]))renderView();},250);});
