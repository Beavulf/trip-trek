import { library, loadTrip, ownerId, prepareFullTrip, readCopy, removeCopy, returnList, storeCopy, TemporaryTripError, type TravelPack } from "./data";
import { travelDestinations, type TravelDestination } from "../../src/lib/travel-pack";
import { clockLabel } from "../../src/lib/day-schedule";
import { timeLabel } from "../../src/lib/time-of-day";

const root = document.querySelector<HTMLElement>("#root")!;
const refresh = document.querySelector<HTMLButtonElement>("#refresh")!;
const back = document.querySelector<HTMLButtonElement>("#back")!;
const notice = document.querySelector<HTMLElement>("#notice")!;
const esc = (v: string) => String(v ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
const icons = {
  arrow: "M5 12h14m-6-6 6 6-6 6", back: "M19 12H5m7-7-7 7 7 7",
  sync: "M20 10a8 8 0 1 0-1.6 7.2M20 4v6h-6", right:"m9 6 6 6-6 6",
  bag:"M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M5 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Zm3 0v13m8-13v13",
  save:"M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4", check:"m4 12 5 5L20 6", map:"m3 10 18-7-7 18-3-8-8-3Z",
};
function icon(name: keyof typeof icons) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
}
const art='<svg class="hero" viewBox="0 0 360 180" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><use href="#lisbon"/></svg>';
back.innerHTML=icon("back");
refresh.innerHTML=icon("sync");
const stamp=(s:string)=>new Date(s).toLocaleString("ru-RU",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"});
const date=(s:string)=>new Date(s).toLocaleDateString("ru-RU",{day:"numeric",month:"long",timeZone:"UTC"});
const demo: TravelPack = {
  title:"Лиссабон",saved:"",canEdit:false,currency:"EUR",
  days:[
    { dayNumber:1,city:"Лиссабон",title:"От Байши до Алфамы",date:"2027-05-07",
      places:[
        {timeOfDay:"morning",name:"Площадь Коммерции",address:"Praça do Comércio, Lisboa",lat:38.7076,lng:-9.1365},
        {timeOfDay:"afternoon",name:"Замок Святого Георгия",address:"Rua de Santa Cruz do Castelo",lat:38.7139,lng:-9.1335},
        {timeOfDay:"evening",name:"Смотровая Санта-Лузия",address:"Largo de Santa Luzia",lat:38.7117,lng:-9.1303},
      ] },
    { dayNumber:2,city:"Белен",title:"По набережной Тежу",date:"2027-05-08",
      places:[
        {timeOfDay:"morning",name:"Монастырь Жеронимуш",address:"Praça do Império",lat:38.6978,lng:-9.2069},
        {timeOfDay:"afternoon",name:"Башня Белен",address:"Av. Brasília",lat:38.6916,lng:-9.216},
      ] },
  ],
  stays:[{name:"Дом у реки · Пример",nameLocal:"Casa do Rio",address:"Rua da Prata, 20",city:"Лиссабон",checkIn:"2027-05-07",checkOut:"2027-05-09",checkInTime:"15:00",checkOutTime:"11:00"}],
  phrases:[
    ["Где находится вокзал?","Onde fica a estação de comboios?"],
    ["Сколько стоит билет?","Quanto custa o bilhete?"],
    ["Счёт, пожалуйста","A conta, por favor."],
    ["Мне нужна помощь","Preciso de ajuda."],
  ].map(([ru,cn])=>({ru,cn,pinyin:"",language:"pt"})),
};

let session: Awaited<ReturnType<typeof library>> | undefined;
let task = new AbortController();
let timer = 0;
let message = 0;
let pack:TravelPack | null=null;
let current="";
let openedBy="";
let stale=false;
let checking=false;
let day=0,section=0;
let loading=false;
let fresh=false;
let activeSince=0;
let scrollAt=0;

function notify(msg:string) {
  notice.textContent=msg;
  notice.hidden=false;
  window.clearTimeout(message);
  message=window.setTimeout(()=>{notice.hidden=true;},3300);
}
function request() {
  task.abort();
  task=new AbortController();
  const controller=task;
  refresh.disabled=loading=true;
  window.clearTimeout(timer);
  timer=window.setTimeout(()=>{
    controller.abort();done();
    if(pack&&current&&openedBy===ownerId()){setStale(true);return;}
    if(!pack)showLibrary();
    notify("Проверьте связь и попробуйте ещё раз.");
  },12000);
  return controller.signal;
}
function done() {
  refresh.disabled=loading=false;
  checking=false;
  window.clearTimeout(timer);
}
function setStale(value:boolean) {
  stale=value;
  const warning=root.querySelector<HTMLElement>("#stale");
  if(warning)warning.hidden=!value;
  const save=root.querySelector<HTMLButtonElement>("[data-op=save]");
  if(save)save.disabled=save.hidden=value;
  const status=root.querySelector<HTMLElement>(".status");
  if(status)status.hidden=value;
  if(value)notify("Не удалось обновить план. Проверьте связь и попробуйте ещё раз.");
}
function showLibrary(){
  back.hidden=true;
  refresh.setAttribute("aria-label","Обновить поездки");
  // Не подменяем список приглашением войти при каждом возврате в приложение.
  if (!session && loading) {
    try {
      if (localStorage.getItem("tt_offline_mobile_owner")) {
        root.innerHTML='<h1>Мои поездки</h1><p role="status">Проверяем доступ к поездкам…</p><div class="placeholder"></div>';
        return;
      }
    } catch { /* Без хранилища доступен вход. */ }
  }
  const guest=session?.mode==="guest";
  const offline=session?.mode==="offline";
  const broken=session?.mode==="error";
  const trips=session?.trips ?? [];
  const preview=`<button class="card" data-op="demo"><span class="symbol">${icon("map")}</span><span class="label"><b>Лиссабон за два дня</b><small>Пример без входа</small></span>${icon("right")}</button>`;
  const link=`<a class="main" href="/${guest||!session?"login?mode=login":""}">${guest||!session?"Войти в TripTrek":"Открыть TripTrek"} ${icon("arrow")}</a>`;
  const rows=trips.map((t,i)=>`<button class="card" data-id="${i}"><span class="symbol">${icon("bag")}</span><span class="label"><b>${esc(t.title)}</b><small>${t.saved?"На устройстве · "+stamp(t.saved):"Открыть план и адреса"}</small></span>${icon("right")}</button>`).join("");
  const content = trips.length
    ? `<h1>${offline?"На устройстве":"Мои поездки"}</h1><p>${offline?"Без связи доступны сохранённые планы.":"Выберите поездку, чтобы сохранить её на телефоне."}</p>${rows}`
    : `${art}<div class="caption">${offline?"Без сети":broken?"Нет ответа от сервера":"Путешествия с друзьями"}</div><h1>${offline?"Пока нет сохранённых поездок":guest||!session?"Ваш маршрут под рукой":broken?"Проверим связь?":"Куда отправимся?"}</h1><p>${offline?"Сохраните поездку заранее, пока есть интернет.":broken?"Обновите список или откройте пример поездки.":guest||!session?"Сохраните план по дням, адреса жилья и нужные фразы. Они откроются даже без интернета.":"Создайте первую поездку или присоединитесь к друзьям в TripTrek."}</p>`;
  root.innerHTML=content+(offline||broken?`<button class="outlined" data-op="retry">Обновить список</button>`:"")+
    (offline?"":link+`<p class="explain">${guest||!session?"Есть приглашение? Регистрация доступна на экране входа.":"Маршрут, фото, бюджет и чат в полном режиме"}</p>`)+
    (trips.length?"":`<h2>Как это выглядит</h2>${preview}`);
}
async function home(){
  current="";pack=null;fresh=false;
  const signal=request();
  if (!session)showLibrary();
  try{
    const next=await library(signal);
    if(signal.aborted)return;
    session=next;done();showLibrary();
    window.scrollTo(0,scrollAt);
  }catch{
    if(signal.aborted)return;
    done();session=undefined;showLibrary();notify("Не удалось обновить поездки. Попробуйте ещё раз.");
  }
}
function selectDay(p:TravelPack){
  const today=new Date();
  const dateKey=[today.getFullYear(),String(today.getMonth()+1).padStart(2,"0"),String(today.getDate()).padStart(2,"0")].join("-");
  day=Math.max(0,p.days.findIndex(d=>d.date.slice(0,10)===dateKey));
  section=0;
}
function visit(p:TravelPack,id:string,latest:boolean) {
  pack=p;current=id;fresh=latest;
  openedBy=ownerId();stale=false;
  scrollAt=window.scrollY;
  selectDay(p);
  try { history.pushState({detail:true},"","#plan"); }
  catch { location.hash="plan"; }
  details();window.scrollTo(0,0);
}
async function load(id:string,updating=false){
  if (loading) return;
  if(!updating) {
    const local=readCopy(id);
    if(local){visit(local,id,false);return;}
  }
  const signal=request();
  try{
    const received=await loadTrip(id,signal);
    if(signal.aborted)return;
    done();
    if(updating){
      if(readCopy(id))storeCopy(id,received);
      pack=received;fresh=true;
      day=Math.min(day,Math.max(0,pack.days.length-1));
      details();notify("План обновлён");
    }else visit(received,id,true);
  }catch(e){
    if(signal.aborted)return;
    done();
    if(updating&&e instanceof TemporaryTripError&&openedBy&&openedBy===ownerId()){
      setStale(true);return;
    }
    if(!readCopy(id)&&updating){pack=null;root.replaceChildren();history.back();}
    notify(e instanceof Error&&e.name==="Error"?e.message:"Не удалось открыть поездку. Проверьте подключение.");
  }
}
function details(){
  if(!pack)return;
  const sample=pack===demo;
  const local=!sample&&readCopy(current);
  back.hidden=false;
  refresh.hidden=sample;
  refresh.setAttribute("aria-label","Обновить план поездки");
  const saved=local?`<div class="status">${icon("check")} На устройстве · ${stamp(local.saved)}</div>`:
    fresh&&!sample?`<button class="outlined" data-op="save">${icon("save")} Сохранить без сети</button>`:"";
  root.innerHTML=`${sample?`<div class="caption">Пример поездки</div>`:""}<h1>${esc(pack.title)}</h1>${saved}
    <button id="stale" class="outlined" data-op="refresh" hidden>${icon("sync")} План мог устареть. Обновить</button>
    <div class="bar" role="group" aria-label="Раздел маршрута">${["План","Жильё","Фразы"].map((s,i)=>`<button data-section="${i}" aria-pressed="${section===i}">${s}</button>`).join("")}</div>
    <div id="body"></div>
    ${sample?`<button class="outlined" data-op="back">К моим поездкам</button>`:
      (local?`<button class="text-action" data-op="remove">Удалить копию с телефона</button>`:"")+
      `<a class="main" data-op="full" href="/">Открыть в TripTrek ${icon("arrow")}</a><p class="explain">Для редактирования нужен интернет</p>`}`;
  renderSection();
}
function renderSection(){
  if(!pack)return;
  const {days,stays,phrases}=pack;
  const body=document.querySelector<HTMLElement>("#body")!;
  const stop=(i:number,content:string)=>`<div class="stop"><span class="num">${i+1}</span><div class="content">${content}</div></div>`;
  const getDestination=travelDestinations(days);
  const maps=(dest:TravelDestination)=>dest.copy?`<div class="road-tools"><a href="${esc(dest.url)}">${icon("map")} Открыть карту</a>
    <button data-copy="${esc(dest.copy)}" aria-label="Скопировать ${dest.kind}">Копировать</button></div>`:"";
  if(section===0){
    const d=days[day];
    body.innerHTML=d?`<select aria-label="День маршрута">${days.map((v,i)=>`<option value="${i}" ${i===day?"selected":""}>День ${v.dayNumber} · ${date(v.date)} · ${esc(v.city)}</option>`).join("")}</select><h2>${esc(d.title)}</h2>`+
      (d.places.map((p,i)=>{
        const dest=getDestination(p,d.city);
        const timing=p.startMinute!=null ? clockLabel(p.startMinute)+(p.fixed?" · Закреплено":"") : timeLabel(p.timeOfDay);
        return stop(i,`<small>${esc(timing)}</small><h3>${esc(p.name)}</h3><p>${esc(dest.display||"Без адреса")}</p>`+maps(dest));
      }).join("")||'<p class="note">На этот день мест пока нет.</p>'):'<p class="note">Добавьте дни в полном режиме.</p>';
    const select=body.querySelector("select");
    if(select)select.onchange=()=>{day=Number(select.value);renderSection();};
  }else if(section===1){
    body.innerHTML=stays.map((stay,i)=>stop(i,`<h3>${esc(stay.name)}</h3><p>${esc(stay.nameLocal)}</p><p>${esc([stay.city,stay.address].filter(Boolean).join(" · "))}</p>
      <p>Заезд · ${date(stay.checkIn)} ${esc(stay.checkInTime)}<br>Выезд · ${date(stay.checkOut)} ${esc(stay.checkOutTime)}</p>${maps(getDestination(stay,stay.city))}`)).join("")||'<p class="note">В поездке пока нет жилья.</p>';
  }else{
    body.innerHTML='<input aria-label="Поиск по фразам" type="search" placeholder="Например, билет"><div id="results"></div>';
    const field=body.querySelector("input")!;
    const results=body.querySelector<HTMLElement>("#results")!;
    let limit=32;
    const search=()=>{
      const q=field.value.trim().toLowerCase();
      const matches=phrases.filter(p=>[p.ru,p.cn,p.pinyin].some(v=>v.toLowerCase().includes(q)));
      results.innerHTML=matches.slice(0,limit).map((p,i)=>stop(i,`<p>${esc(p.ru)}</p><h3>${esc(p.cn)}</h3><p>${esc(p.pinyin)}</p>`)).join("")||
        `<p class="note">${phrases.length?"Попробуйте другие слова.":"Добавьте фразы в полном режиме."}</p>`;
      if(matches.length>limit){
        const more=document.createElement("button");more.textContent="Показать ещё";more.className="outlined";
        more.onclick=()=>{limit+=32;search();};results.append(more);
      }
    };
    field.oninput=()=>{limit=32;search();};
    search();
  }
}
function confirmRemove() {
  const box=document.createElement("dialog");
  box.setAttribute("aria-label","Удалить копию с телефона?");
  box.innerHTML='<h2>Удалить копию с телефона?</h2><p>План останется в TripTrek. Чтобы открыть его снова, понадобится интернет.</p><button class="outlined">Оставить</button><button class="main">Удалить копию</button>';
  document.body.append(box);
  box.onclose=()=>box.remove();
  const id=current;
  box.querySelector("button")!.onclick=()=>box.close();
  box.querySelectorAll("button")[1].onclick=()=>{
    box.close();
    try {removeCopy(id);history.back();notify("Копия удалена с телефона");}
    catch {notify("Не удалось удалить копию");}
  };
  box.showModal();
}
root.addEventListener("click",event=>{
  const button=(event.target as HTMLElement).closest<HTMLElement>("button,a[data-op]");
  if(!button)return;
  const {op,id,section:tab,copy}=button.dataset;
  if(copy){
    if (!navigator.clipboard?.writeText) notify("Зажмите адрес, чтобы скопировать.");
    else void navigator.clipboard.writeText(copy).then(()=>notify("Скопировано"),()=>notify("Зажмите адрес, чтобы скопировать."));
    return;
  }
  if(op==="demo"){task.abort();done();visit(demo,"",false);}
  if(op==="full"){
    if(loading)notify("Подождите, проверяем доступ.");
    else if(!navigator.onLine)notify("Подключитесь к интернету, чтобы открыть полный режим.");
    else if(current&&pack&&prepareFullTrip(current,pack.days[day]?.dayNumber)){
      const number=pack.days[day]?.dayNumber;
      // При загрузке полного режима смена поездки сбрасывает selectedDay.
      // Ссылка применяется после загрузки дней и сохраняет выбор в обеих оболочках.
      button.setAttribute("href",number?"/?day="+number:"/");
      return;
    }
    else notify("Не удалось выбрать поездку. Обновите список и попробуйте снова.");
    event.preventDefault();return;
  }
  if(op==="retry")void home();
  if(op==="refresh")refresh.click();
  if(op==="back")history.back();
  if(id!==undefined&&session?.trips[Number(id)])void load(session.trips[Number(id)].id);
  if(tab!==undefined&&pack){
    section=Number(tab);
    root.querySelectorAll<HTMLElement>("[data-section]").forEach(el=>el.setAttribute("aria-pressed",String(el.dataset.section===tab)));
    renderSection();
  }
  if(op==="save"&&current&&pack&&!loading&&!stale){
    try{storeCopy(current,pack);details();notify("Поездка сохранена на телефоне");}
    catch(e){notify(e instanceof Error?e.message:"Не удалось сохранить копию");}
  }
  if(op==="remove"&&current&&!loading)confirmRemove();
});
refresh.onclick=()=>current?(stale?void resume(true):void load(current,true)):void home();
back.onclick=()=>history.back();
function reset(){
  refresh.hidden=false;back.hidden=true;
  document.querySelector("dialog")?.close();
  task.abort();done();
  pack=null;current="";session=undefined;
  void home();
}
// Проверяем членство заново, но не пересоздаём DOM открытого плана при
// неизменной копии. Так остаются на месте поиск, фокус, выбранный день и скролл.
async function resume(force=false){
  if(pack===demo||checking)return;
  if(!pack||!current){void home();return;}
  const id=current;
  const before=openedBy;
  if(!before||ownerId()!==before){reset();return;}
  const signal=request();
  checking=true;
  try{
    const next=await library(signal);
    if(signal.aborted)return;
    const row=next.trips.find(t=>t.id===id);
    if(!row&&ownerId()===before&&(next.mode==="offline"||next.temporary)&&
      (!next.confirmed||next.confirmed.has(id))){
      done();setStale(true);return;
    }
    if(!row||ownerId()!==before){
      document.querySelector("dialog")?.close();
      session=next;current="";pack=null;done();showLibrary();
      if(location.hash)history.replaceState(null,"",location.href.split("#")[0]);
      notify("Доступ к поездке изменился. Проверьте список поездок.");
      return;
    }
    session=next;
    const local=readCopy(id);
    const latest=local&&!force?local:await loadTrip(id,signal);
    if(signal.aborted)return;
    if(local&&force)storeCopy(id,latest);
    fresh=!local||force;
    done();setStale(false);
    if(latest.saved===pack.saved&&local)return;
    const previous=pack;
    pack=latest;
    if(!local&&JSON.stringify({...previous,saved:""})===JSON.stringify({...latest,saved:""}))return;
    const y=window.scrollY;
    const search=root.querySelector("input")?.value;
    day=Math.max(0,latest.days.findIndex(d=>d.date===previous.days[day]?.date));
    details();
    const field=root.querySelector("input");
    if(field&&search){field.value=search;field.dispatchEvent(new Event("input"));}
    window.scrollTo(0,y);
  }catch(e){
    if(signal.aborted)return;
    if(e instanceof TemporaryTripError&&before===ownerId()){
      done();setStale(true);return;
    }
    reset();
    notify("Не удалось обновить план. Проверьте связь.");
  }
}
window.addEventListener("popstate",()=>{
  if(location.hash==="#plan"&&pack)return;
  const previous=!loading&&pack&&session&&navigator.onLine===(session.mode==="online")&&
    returnList(session,current,openedBy);
  if(!previous){reset();return;}
  document.querySelector("dialog")?.close();
  session=previous;current="";pack=null;showLibrary();
  window.scrollTo(0,scrollAt);
});
window.addEventListener("pageshow",e=>{if(e.persisted){activeSince=0;void resume();}});
window.addEventListener("online",()=>void resume());
window.addEventListener("offline",()=>{if(!pack)void home();});
window.addEventListener("storage",e=>{
  if(e.key===null||e.key==="tt_offline_mobile_owner"||(current&&e.key==="tt_offline_mobile_pack_"+current&&!e.newValue))reset();
});
document.addEventListener("visibilitychange",()=>{
  if(document.hidden)activeSince=Date.now();
  else if(activeSince && Date.now()-activeSince>60000 && navigator.onLine){activeSince=0;void resume();}
});
if(location.hash&&location.protocol!=="about:")history.replaceState(null,"",location.pathname);
void home();
