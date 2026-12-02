// TikTok Studio exports vary by locale and by report (Content, Overview, Followers).
const TIKTOK_HEADERS={
  message:['video title|post title|title|caption|description|video description','título del video|título|descripción|descripción del video'],
  published:['post time|post date|video post time|publish time|publish date|date posted|date published|publication date','fecha de publicación|hora de publicación|fecha y hora de publicación'],
  date:['date|day','fecha|día'],
  videoId:['video id|post id','id del video|id de video|id de publicación'],
  link:['link|video link|post link|url|video url','enlace|enlace del video|enlace de video|url del video'],
  _vviews:['video views|total video views|total views|views','visualizaciones|visualizaciones de video|visualizaciones del video|visualizaciones totales|reproducciones|vistas'],
  _likes:['likes|video likes','me gusta|me gusta del video'],
  _comments:['comments|video comments','comentarios|comentarios del video'],
  _shares:['shares|video shares','veces compartido|compartidos|veces que se compartió'],
  _reach:['reached audience|reach|total viewers','alcance|audiencia alcanzada'],
  _avgWatchTime:['average watch time|avg watch time|average video watch time|average watch time seconds|average watch time s','tiempo promedio de visualización|tiempo promedio de visualización segundos|tiempo promedio de visualización s|tiempo medio de visualización'],
  _fullWatchRate:['full video watched|watched full video|watched full video percentage|full video watched rate','retención|video completo visto|vio el video completo|visualización del video completo|porcentaje de visualización completa'],
  followers:['followers|total followers|follower count','seguidores|total de seguidores|seguidores totales'],
  netFollowers:['net followers|net new followers','seguidores netos|nuevos seguidores netos'],
  newFollowers:['new followers','nuevos seguidores'],
  dailyViews:['daily views|daily video views|post views','visualizaciones diarias|vistas diarias|visualizaciones de publicaciones'],
  profileViews:['profile views','visitas al perfil|vistas del perfil|vistas al perfil|visitas de perfil']
};
const TIKTOK_VIDEO_METRICS=['_likes','_comments','_shares','_vviews','_reach','_avgWatchTime','_fullWatchRate'];
const TIKTOK_DAILY_METRICS=['views','profileViews','likes','comments','shares','followers','netFollowers','newFollowers'];
const TIKTOK_DAILY_SOURCE={profileViews:'profileViews',likes:'_likes',comments:'_comments',shares:'_shares',followers:'followers',netFollowers:'netFollowers',newFollowers:'newFollowers'};

function tiktokHeader(value){
  return String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
}
const TIKTOK_HEADER_KEYS=new Map(Object.entries(TIKTOK_HEADERS).flatMap(([key,languages])=>
  languages.flatMap((names,language)=>names.split('|').map(name=>[tiktokHeader(name),{key,spanish:language===1}]))));

function readTikTokCSV(text,delimiter){
  const rows=[];
  let row=[],field='',quoted=false,closed=false;
  for(let i=0;i<text.length;i++){
    const char=text[i];
    if(quoted){
      if(char!=='"') field+=char;
      else if(text[i+1]==='"'){field+='"';i++;}
      else {quoted=false;closed=true;}
      continue;
    }
    if(char===delimiter||char==='\n'||char==='\r'){
      row.push(field);field='';closed=false;
      if(char===delimiter) continue;
      rows.push(row);row=[];
      if(char==='\r'&&text[i+1]==='\n') i++;
    }else if(char==='"'&&!field.trim()&&!closed){field='';quoted=true;}
    else if(!closed) field+=char;
    else if(char!==' '&&char!=='\t') throw new Error('El CSV tiene texto después de una comilla de cierre.');
  }
  if(quoted) throw new Error('El CSV contiene una comilla sin cerrar.');
  if(row.length||field||closed) rows.push([...row,field]);
  return rows;
}

function findTikTokHeader(rows){
  for(const [index,row] of rows.entries()){
    const matches=row.map(cell=>TIKTOK_HEADER_KEYS.get(tiktokHeader(cell).replace(/ (?:utc|gmt)$/,'')));
    const columns=Object.fromEntries(matches.map((match,col)=>[match?.key,col]).filter(([key])=>key));
    const date=columns.published??columns.date;
    if(date===undefined) continue;
    const hasIdentity=['message','videoId','link'].some(key=>columns[key]!==undefined);
    const hasVideoMetric=TIKTOK_VIDEO_METRICS.some(key=>columns[key]!==undefined);
    const hasDailyMetric=['_vviews','dailyViews','profileViews','followers','netFollowers','newFollowers','_likes','_comments','_shares'].some(key=>columns[key]!==undefined);
    const kind=hasIdentity&&hasVideoMetric?'posts':!hasIdentity&&columns.published===undefined&&hasDailyMetric?'overview':null;
    if(kind) return {index,columns,date,kind,spanish:matches[date].spanish,utc:/ (?:utc|gmt)$/.test(tiktokHeader(row[date]))};
  }
  return null;
}

function tiktokNumber(value,spanish){
  if(typeof value==='number') return Number.isFinite(value)?value:null;
  const match=String(value??'').trim().replace(/[\s\u00a0\u202f]/g,'').match(/^([+-]?\d[\d.,]*|[+-]?[.,]\d+)([kmb])?$/i);
  if(!match) return null;
  let [,digits,suffix]=match;
  const comma=digits.lastIndexOf(','),dot=digits.lastIndexOf('.');
  if(comma>=0&&dot>=0){
    digits=comma>dot?digits.replace(/\./g,'').replace(',','.'):digits.replace(/,/g,'');
  }else if(comma>=0||dot>=0){
    const separator=comma>=0?',':'.';
    const parts=digits.split(separator);
    const grouping=parts.length>2||(!suffix&&parts[1].length===3&&/^[+-]?[1-9]\d{0,2}$/.test(parts[0])&&separator===(spanish?'.':','));
    if(grouping&&(!/^[+-]?\d{1,3}$/.test(parts[0])||parts.slice(1).some(part=>!/^\d{3}$/.test(part)))) return null;
    digits=parts.join(grouping?'':'.');
  }
  const number=Number(digits)*({k:1e3,m:1e6,b:1e9}[suffix?.toLowerCase()]||1);
  return Number.isFinite(number)?number:null;
}

function tiktokWatchTime(value,spanish){
  const text=String(value??'').trim();
  if(/^\d+(?::[0-5]?\d){1,2}(?:[.,]\d+)?$/.test(text)){
    return text.replace(',','.').split(':').reduce((seconds,part)=>seconds*60+Number(part),0);
  }
  const units=text.match(/^(\d+(?:[.,]\d+)?)\s*(ms|s|sec(?:onds?)?|seg(?:undos?)?|m|min(?:utos?|utes?)?)\.?$/i);
  if(!units) return tiktokNumber(value,spanish);
  const unit=units[2].toLowerCase();
  return tiktokNumber(units[1],spanish)*(unit==='ms'?0.001:unit[0]==='m'?60:1);
}

const TIKTOK_MONTHS=['jan|ene','feb','mar','apr|abr','may','jun','jul','aug|ago','sep|set','oct','nov','dec|dic'];
function tiktokDate(value,spanish,{date1904=false,excelTime=false,utc=false,referenceDate=new Date()}={}){
  let iso;
  if(typeof value==='number'){
    const parts=XLSX.SSF.parse_date_code(value,{date1904});
    if(!parts) return null;
    const pad=n=>String(n).padStart(2,'0');
    iso=`${parts.y}-${pad(parts.m)}-${pad(parts.d)}${value%1||excelTime?`T${pad(parts.H)}:${pad(parts.M)}:${pad(parts.S)}`:''}`;
  }else{
    iso=String(value??'').trim();
    const local=iso.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2}|\d{4})(?=\D|$)/);
    const named=iso.match(/^(?:([a-záéíóú]+)\.?\s+(\d{1,2})|(\d{1,2})\s+(?:de\s+)?([a-záéíóú]+)\.?)[,\s]+(?:de\s+)?(\d{4})/i);
    const namedNoYear=!named&&iso.match(/^(?:([a-záéíóú]+)\.?\s+(\d{1,2})|(\d{1,2})\s+(?:de\s+)?([a-záéíóú]+)\.?)(?=$|[,\s]+\d{1,2}:\d{2})/i);
    if(local){
      const [,first,second,year]=local;
      const dayFirst=Number(first)>12||(Number(second)<=12&&spanish);
      iso=`${year.length===2?'20'+year:year}-${(dayFirst?second:first).padStart(2,'0')}-${(dayFirst?first:second).padStart(2,'0')}${iso.slice(local[0].length)}`;
    }else if(named){
      const month=tiktokHeader(named[1]||named[4]).slice(0,3);
      const index=TIKTOK_MONTHS.findIndex(names=>names.split('|').includes(month));
      if(index<0) return null;
      iso=`${named[5]}-${String(index+1).padStart(2,'0')}-${(named[2]||named[3]).padStart(2,'0')}${iso.slice(named[0].length)}`;
    }else if(namedNoYear){
      const month=tiktokHeader(namedNoYear[1]||namedNoYear[4]).slice(0,3);
      const index=TIKTOK_MONTHS.findIndex(names=>names.split('|').includes(month));
      if(index<0) return null;
      const m=String(index+1).padStart(2,'0'), d=(namedNoYear[2]||namedNoYear[3]).padStart(2,'0');
      const ref=referenceDate instanceof Date&&Number.isFinite(+referenceDate)?referenceDate:new Date();
      const refCutoff=Date.UTC(ref.getFullYear(),ref.getMonth(),ref.getDate()+2);
      let year=ref.getFullYear();
      if(m==='02'&&d==='29') while(year>1970&&new Date(Date.UTC(year,1,29)).getUTCMonth()!==1) year--;
      if(Date.UTC(year,index,Number(d))>refCutoff) year--;
      if(m==='02'&&d==='29') while(year>1970&&new Date(Date.UTC(year,1,29)).getUTCMonth()!==1) year--;
      iso=`${year}-${m}-${d}${iso.slice(namedNoYear[0].length)}`;
    }
  }
  const parts=iso.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ,]+(\d{1,2}):(\d{2})(?::(\d{2})(\.\d{1,3})?)?\s*(am|pm|[ap]\.\s*m\.)?\s*(Z|UTC|GMT|[+-]\d{2}:?\d{2})?)?$/i);
  if(!parts) return null;
  const [,year,month,day,hour,minute='00',second='00',fraction='',meridiem,zone]=parts;
  const dateKey=`${year}-${month.padStart(2,'0')}-${day.padStart(2,'0')}`;
  const calendar=new Date(dateKey+'T00:00:00Z');
  if(!Number.isFinite(+calendar)||calendar.toISOString().slice(0,10)!==dateKey) return null;
  let h=Number(hour||0);
  if(h>23||+minute>59||+second>59||(meridiem&&(h<1||h>12))) return null;
  if(meridiem) h=h%12+(meridiem.toLowerCase().startsWith('p')?12:0);
  const clock=`${String(h).padStart(2,'0')}:${minute}:${second}${fraction}`;
  const offset=zone?(/^(?:Z|UTC|GMT)$/i.test(zone)?'Z':zone):utc&&hour!==undefined?'Z':'';
  const date=new Date(`${dateKey}T${clock}${offset}`);
  if(!Number.isFinite(+date)) return null;
  const timestamp=`${dateKey}T${clock}`;
  return {date,dateKey,hasTime:hour!==undefined,createdTime:offset?date.toISOString():hour===undefined?dateKey:timestamp};
}

// Compact, attribute-safe IDs for captions or short links; keep native IDs as strings.
function tiktokHash(value){
  let first=2166136261,second=0x9e3779b9;
  for(let i=0;i<value.length;i++){
    first=Math.imul(first^value.charCodeAt(i),16777619);
    second=Math.imul(second^value.charCodeAt(i),1597334677);
  }
  return (first>>>0).toString(36)+'-'+(second>>>0).toString(36);
}

function tiktokVideoKey(videoId,link){
  const id=String(videoId??'').trim();
  if(/^\d+$/.test(id)&&(typeof videoId!=='number'||Number.isSafeInteger(videoId))) return 'video-'+id;
  const url=String(link??'').trim();
  const nativeId=url.match(/^(?:https?:\/\/)?(?:[\w-]+\.)?tiktok\.com\/(?:@[^/]+\/(?:video|photo)|v)\/(\d+)(?=[/?#.]|$)/i)?.[1];
  if(nativeId) return 'video-'+nativeId;
  const shortLink=url.match(/^(?:https?:\/\/)?((?:vm|vt)\.tiktok\.com|(?:www\.)?tiktok\.com\/t)\/([\w-]+)(?=[/?#]|$)/i);
  return shortLink?'link-'+tiktokHash(shortLink[1].toLowerCase().replace(/^www\./,'')+'/'+shortLink[2]):null;
}

function parseTikTokRows(rows,header,pageId,{formatCell,date1904=false}={}){
  const {index,columns,date:dateCol,kind,spanish,utc}=header;
  const result={posts:[],overview:[],skipped:0};
  const prefix=`tt_${tiktokHash(String(pageId))}_`;
  rows.slice(index+1).forEach((row,offset)=>{
    if(!row.some(cell=>String(cell??'').trim())) return;
    const value=key=>row[columns[key]];
    const cellAt=col=>formatCell?.(index+1+offset,col);
    const date=tiktokDate(row[dateCol],spanish,{date1904,utc,excelTime:/h.*m/i.test(cellAt(dateCol)?.z||'')});
    if(!date){result.skipped++;return;}
    if(kind==='overview'){
      const daily={date:date.dateKey};
      TIKTOK_DAILY_METRICS.forEach(key=>{
        const raw=key==='views'?(value('dailyViews')??value('_vviews')):value(TIKTOK_DAILY_SOURCE[key]);
        const metric=tiktokNumber(raw,spanish);
        if(metric!==null&&(metric>=0||key==='netFollowers')) daily[key]=metric;
      });
      if(Object.keys(daily).length>1) result.overview.push(daily);
      else result.skipped++;
      return;
    }
    const message=String(value('message')??'').trim().replace(/\r\n?/g,'\n');
    const key=tiktokVideoKey(value('videoId'),cellAt(columns.link)?.l?.Target||value('link'));
    const metrics={};
    TIKTOK_VIDEO_METRICS.forEach(metric=>{
      const raw=value(metric),cell=cellAt(columns[metric]);
      let number;
      if(metric==='_avgWatchTime') number=tiktokWatchTime(cell?.z?.includes(':')?cell.w:raw,spanish);
      else if(metric==='_fullWatchRate'){
        number=tiktokNumber(typeof raw==='string'?raw.replace(/\s*%\s*$/,''):raw,spanish);
        if(number!==null&&typeof raw==='number'&&(cell?.z?.includes('%')||(raw>0&&raw<1))) number*=100;
        if(number>100) number=null;
      }else number=tiktokNumber(raw,spanish);
      if(number!==null&&number>=0) metrics[metric]=number;
    });
    if((!key&&!message)||!Object.keys(metrics).length){result.skipped++;return;}
    const id=prefix+(key||'caption-'+tiktokHash(`${date.createdTime}\n${message}`));
    result.posts.push(normalizeTikTokPost({id,message,created_time:date.createdTime,...metrics}));
  });
  return result;
}

function parseTikTokCSV(text,pageId){
  const contents=text.replace(/^\uFEFF/,'');
  let csvError;
  for(const delimiter of [',',';']){
    let rows;
    try{rows=readTikTokCSV(contents,delimiter);}catch(error){csvError=error;continue;}
    const header=findTikTokHeader(rows);
    if(header) return parseTikTokRows(rows,header,pageId);
  }
  throw csvError||new Error('Columnas de TikTok Studio no reconocidas. Usa Content con fecha, título o ID y métricas, u Overview con fecha y seguidores o visualizaciones diarias.');
}

function parseTikTokXLSX(bytes,pageId){
  if(typeof XLSX==='undefined') throw new Error('La librería de Excel no cargó. Puedes volver a intentar o importar el archivo en CSV.');
  const book=XLSX.read(bytes,{type:'array',cellNF:true});
  const result={posts:[],overview:[],skipped:0};
  let recognized=false;
  for(const name of book.SheetNames){
    const sheet=book.Sheets[name];
    if(!sheet['!ref']) continue;
    const rows=XLSX.utils.sheet_to_json(sheet,{header:1,raw:true,blankrows:true});
    const header=findTikTokHeader(rows);
    if(!header) continue;
    recognized=true;
    const {s}=XLSX.utils.decode_range(sheet['!ref']);
    const parsed=parseTikTokRows(rows,header,pageId,{
      date1904:!!book.Workbook?.WBProps?.date1904,
      formatCell:(r,c)=>c===undefined?null:sheet[XLSX.utils.encode_cell({r:r+s.r,c:c+s.c})]
    });
    result.posts.push(...parsed.posts);
    result.overview.push(...parsed.overview);
    result.skipped+=parsed.skipped;
  }
  if(!recognized) throw new Error('Ninguna hoja tiene columnas de Content, Overview o Seguidores reconocidas de TikTok Studio.');
  return result;
}

function normalizeTikTokPost(post){
  if(typeof post?.id!=='string'||!/^tt_[a-z0-9_-]+$/.test(post.id)||typeof post.created_time!=='string') return null;
  const timestamp=tiktokDate(post.created_time,false);
  if(!timestamp) return null;
  const metrics=Object.fromEntries(TIKTOK_VIDEO_METRICS.map(key=>[key,Number.isFinite(post[key])&&post[key]>=0?post[key]:null]));
  if(metrics._fullWatchRate>100) metrics._fullWatchRate=null;
  const _likes=metrics._likes??0,_comments=metrics._comments??0,_shares=metrics._shares??0;
  return {...metrics,id:post.id,created_time:timestamp.createdTime,_dt:timestamp.date,_hasPostTime:timestamp.hasTime,
    message:typeof post.message==='string'?post.message:'',_plat:'TT',_fmt:'Video',_likes,_comments,_shares,
    _eng:_likes+_comments+_shares,_paid:!!LS.paid[post.id]};
}

function mergeTikTokClient(existing={},incoming={}){
  const posts=new Map(),overview=new Map();
  for(const source of [existing,incoming]){
    if(Array.isArray(source?.posts)) source.posts.forEach(raw=>{
      const post=normalizeTikTokPost(raw);
      if(post) posts.set(post.id,post);
    });
    if(Array.isArray(source?.overview)) source.overview.forEach(raw=>{
      if(!/^\d{4}-\d{2}-\d{2}$/.test(raw?.date)||!tiktokDate(raw.date,false)) return;
      const metrics=Object.fromEntries(TIKTOK_DAILY_METRICS.filter(key=>Number.isFinite(raw[key])&&(raw[key]>=0||key==='netFollowers')).map(key=>[key,raw[key]]));
      if(Object.keys(metrics).length) overview.set(raw.date,{...overview.get(raw.date),date:raw.date,...metrics});
    });
  }
  return {posts:[...posts.values()],overview:[...overview.values()].sort((a,b)=>a.date.localeCompare(b.date))};
}

function mergeTikTokBackup(existing,incoming){
  const merged={...existing};
  for(const [pageId,data] of Object.entries(incoming||{})){
    if(!/^[a-z0-9_-]+$/i.test(pageId)||['__proto__','constructor','prototype'].includes(pageId)) continue;
    const client=mergeTikTokClient(merged[pageId],data);
    if(client.posts.length||client.overview.length) merged[pageId]=client;
  }
  return merged;
}

function saveTikTokImport(pageId,result){
  const before=LS.tiktok[pageId], merged=mergeTikTokClient(before,result);
  const known=new Set((before?.posts||[]).map(post=>post.id));
  const imported=new Set(result.posts.map(post=>post.id));
  const added=[...imported].filter(id=>!known.has(id)).length;
  const days=new Set(result.overview.map(row=>row.date)).size;
  if(imported.size||days) LS.saveTikTok({...LS.tiktok,[pageId]:merged});
  return {added,updated:imported.size-added,days,skipped:result.skipped};
}

const tiktokImportsInProgress=new Set();
function showTikTokStatus(pageId,message){
  const status=document.getElementById('ttImportStatus');
  if(currentPage?.id!==pageId||!status) return false;
  status.textContent=message;
  return true;
}

async function importTikTokFile(input){
  const file=input.files?.[0],pageId=currentPage?.id;
  if(!file||!pageId) return;
  if(tiktokImportsInProgress.has(pageId)){
    input.value='';
    showTikTokStatus(pageId,'Ya hay una importación en curso para este cliente.');
    return;
  }
  tiktokImportsInProgress.add(pageId);
  showTikTokStatus(pageId,'Importando…');
  input.disabled=true;
  let message,imported=false;
  try{
    let parsed;
    if(/\.csv$/i.test(file.name)) parsed=parseTikTokCSV(await file.text(),pageId);
    else if(/\.xlsx$/i.test(file.name)) parsed=parseTikTokXLSX(await file.arrayBuffer(),pageId);
    else throw new Error('Selecciona un archivo CSV o XLSX.');
    const {added,updated,days,skipped}=saveTikTokImport(pageId,parsed);
    imported=!!(added||updated||days);
    const parts=[];
    if(added||updated) parts.push(`${added} ${added===1?'video nuevo':'videos nuevos'} · ${updated} ${updated===1?'actualizado':'actualizados'}`);
    if(days) parts.push(`${days} ${days===1?'día guardado':'días guardados'} de Overview`);
    message=imported?parts.join(' · '):'El archivo tiene encabezados reconocidos pero ninguna fila válida.';
    if(skipped) message+=` · ${skipped} ${skipped===1?'fila omitida':'filas omitidas'}`;
    if(imported){
      const hints=[];
      const hasInMonth=(parsed.posts.some(p=>monthKey(p._dt)===monthFilter))||(parsed.overview.some(row=>row.date.startsWith(monthFilter)));
      if(monthFilter&&!hasInMonth) hints.push('cambia Periodo para ver los datos importados');
      if(platFilter==='fb'||platFilter==='ig') hints.push('cambia la red a Todos o TikTok');
      if(hints.length) message+=` · ${hints.join(' y ')}`;
    }
  }catch(error){
    message=`No se pudo importar. ${error.message}`;
  }finally{
    tiktokImportsInProgress.delete(pageId);
    input.disabled=false;input.value='';
  }
  if(showTikTokStatus(pageId,message)&&imported) renderView();
}

function clearTikTokImport(){
  const pageId=currentPage?.id;
  if(!pageId||!LS.tiktok[pageId]) return;
  if(tiktokImportsInProgress.has(pageId)){
    showTikTokStatus(pageId,'Hay una importación en curso. Espera a que termine para limpiar los datos.');
    return;
  }
  if(!confirm('¿Eliminar los videos y datos diarios de TikTok de este cliente?')) return;
  const next={...LS.tiktok};delete next[pageId];
  try{
    LS.saveTikTok(next);
  }catch(error){
    showTikTokStatus(pageId,`No se pudieron eliminar los datos. ${error.message}`);
    return;
  }
  showTikTokStatus(pageId,'Datos importados de TikTok eliminados.');
  renderView();
}
