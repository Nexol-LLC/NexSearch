(()=>{
'use strict';
const call=(path,method='GET',body)=>api('/api/'+path,{method,...(body===undefined?{}:{body:JSON.stringify(body)})});
const stages={draft:'Черновики',confirmed:'Согласованы',transit:'В пути',delivered:'Доставлены',closed:'Закрыты',cancelled:'Отменены'};
const kinds={passport:'Паспорт водителя',license:'Водительское удостоверение',sts_truck:'СТС тягача / машины',
 sts_trailer:'СТС прицепа',pts_truck:'ПТС тягача / машины',pts_trailer:'ПТС прицепа',power:'Доверенность',
 power_tlk:'Доверенность ТЛК',carrier_card:'Карточка перевозчика',carrier_contract:'Договор-заявка перевозчика',
 client_contract:'Договор-заявка клиента',closing:'Закрывающие документы',adr:'ДОПОГ',other:'Другой документ'};
const field=(label,name,value='',type='text',attrs='')=>`<label>${label}<input name="${name}" type="${type}" value="${esc(value??'')}" ${attrs}></label>`;
const number=new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',maximumFractionDigits:2});
const rub=value=>value==null||value===''?'—':number.format(Number(value));
const dateLabel=value=>value?esc(value.slice(0,10).split('-').reverse().join('.')):'';
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(new Date());
const stagesOptions=(name,filtered)=>Object.entries(stages).filter(([code])=>filtered.includes(code))
 .map(([code,label])=>`<option value="${code}" ${code===name?'selected':''}>${label}</option>`).join('');
const page=document.createElement('section');
page.id='deals-view';page.hidden=true;names.deals='Рейсы';
page.innerHTML=`<div class="deals-toolbar"><label><span class="sr-only16">Поиск рейсов</span><input id="deals-search" type="search" placeholder="Название, номер, клиент или маршрут"></label>
 <select id="deals-stage" aria-label="Этап рейса"><option value="">Все этапы</option>${stagesOptions('',Object.keys(stages))}</select>
 <button type="button" class="primary" id="deals-new">＋ Рейс</button></div>
 <p id="deals-status" role="status" hidden></p><div id="deals-board" class="deals-board"></div>
 <button type="button" id="deals-more" hidden>Показать ещё</button>`;
document.querySelector('main').append(page);
const tab=document.createElement('button');
tab.type='button';tab.dataset.view='deals';tab.innerHTML='<span aria-hidden="true">▤</span>Рейсы';
$('.sidebar [data-view="clients"]').after(tab);tab.onclick=()=>void show('deals');

const editor=document.createElement('section');
editor.id='deal-editor';editor.hidden=true;editor.setAttribute('aria-labelledby','deal-title');
editor.innerHTML=`<header class="deal-heading"><div><div class="deal-title-row"><h2 id="deal-title"></h2>
 <button type="button" id="deal-rename" aria-label="Переименовать рейс" title="Переименовать рейс" hidden>✎</button></div>
 <div id="deal-caption"></div></div><button type="button" id="deal-close" aria-label="Свернуть рейс">×</button></header>
 <p id="deal-message" role="status" hidden></p><div class="deal-body"></div><footer class="deal-footer"></footer>`;
page.insertBefore(editor,$('#deals-board'));
const body=editor.querySelector('.deal-body'),footer=editor.querySelector('.deal-footer');
const message=(text='',error=false)=>{const el=$('#deal-message');el.hidden=!text;el.textContent=text;el.classList.toggle('deal-error',error)};
const pageMessage=(text='',error=false)=>{const el=$('#deals-status');el.hidden=!text;el.textContent=text;el.classList.toggle('deal-error',error)};
const report=error=>message(error.message||String(error),true);
let active=null,busy=false,dirty=false,searchTimer,queryTick=0,rows=[],hasMore=false,pickerTick=0,requestId;
let amending=false,attachmentTab='auto',closing=false;
let editorTab='overview',boardScroll=0;
const editorTabs=[['overview','Маршрут и ставки'],['carrier','Перевозчик'],['docs','Документы'],['payments','Оплаты'],['note','Заметка']];
const reduceMotion=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;

function drawBoard(){
 const stage=$('#deals-stage').value;
 const columns=Object.entries(stages).filter(([code])=>!stage||code===stage);
 if(board.contains(editor))page.insertBefore(editor,board);
 $('#deals-board').innerHTML=columns.map(([code,label])=>{
  const items=rows.filter(row=>row.stage===code);
  return `<section class="deals-column" data-deal-stage="${code}"><h2>${label}<span>${items.length}</span></h2>
  ${items.map(deal=>{
   const d=deal.details||{};
   return `<button class="deal-card" type="button" data-deal-open="${esc(deal.id)}" draggable="true" aria-expanded="false">
    <small>№ ${deal.number} · ${esc(deal.owner||'')}</small><strong>${esc(deal.title||deal.client)}</strong>
    <span>${esc(d.origin||'Погрузка')} → ${esc(d.destination||'Выгрузка')}</span>
    ${d.delta_net==null?'':`<small>Дельта без НДС · ${rub(d.delta_net)}</small>`}
   </button>`;
  }).join('')||'<p>Пока пусто</p>'}</section>`;
 }).join('');
 if(!editor.hidden&&active)mountEditor(false);
 $('#deals-more').hidden=!hasMore;
}
async function refresh(more=false){
 const ticket=++queryTick;
 const q=encodeURIComponent($('#deals-search').value);
 try{
  const data=await call('deals?q='+q+'&stage='+encodeURIComponent($('#deals-stage').value)+(more?'&offset='+rows.length:''));
  if(ticket!==queryTick||view!=='deals')return;
  rows=more?[...new Map([...rows,...data.deals].map(row=>[row.id,row])).values()]:data.deals;
  hasMore=data.has_more;drawBoard();pageMessage();
 }catch(error){if(ticket===queryTick&&view==='deals')pageMessage(error.message,true)}
}
$('#deals-search').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>void refresh(),230)};
$('#deals-stage').onchange=()=>void refresh();
$('#deals-more').onclick=()=>void refresh(true);
$('#deals-new').onclick=chooseClient;
const board=$('#deals-board');
let dragged;
board.addEventListener('dragstart',event=>{
 const card=event.target.closest('[data-deal-open]');if(!card)return;
 dragged=card.dataset.dealOpen;event.dataTransfer.setData('text/plain',dragged);event.dataTransfer.effectAllowed='move';
});
board.addEventListener('dragend',()=>{dragged=null;board.querySelectorAll('.deal-drop-target').forEach(el=>el.classList.remove('deal-drop-target'))});
board.addEventListener('dragover',event=>{
 const column=event.target.closest('[data-deal-stage]');if(!column||!dragged)return;
 event.preventDefault();board.querySelectorAll('.deal-drop-target').forEach(el=>el.classList.toggle('deal-drop-target',el===column));
});
board.addEventListener('drop',async event=>{
 const column=event.target.closest('[data-deal-stage]');
 const item=rows.find(row=>row.id===dragged);if(!column||!item)return;
 event.preventDefault();
 column.classList.remove('deal-drop-target');
 if(item.stage===column.dataset.dealStage)return;
 try{await call('deals/'+item.id,'PATCH',{revision:item.revision,stage:column.dataset.dealStage});await refresh()}
 catch(error){pageMessage(error.message,true)}
});

function fitEditor(){
 if(editor.hidden||page.hidden)return;
 const top=Math.max(editor.getBoundingClientRect().top,0);
 editor.style.setProperty('--deal-editor-space',Math.max(260,window.innerHeight-top-14)+'px');
}
window.addEventListener('resize',fitEditor);

function mountEditor(animate){
 const picked=active&&board.querySelector('[data-deal-open="'+CSS.escape(active.id)+'"]');
 const before=picked?.getBoundingClientRect();
 const main=page.closest('main');
 for(const button of board.querySelectorAll('[aria-expanded][data-deal-open]'))button.setAttribute('aria-expanded',String(button===picked));
 if(editor.hidden)boardScroll=main.scrollTop;
 editor.hidden=false;
 page.classList.add('deal-workspace-open');
 if(animate)main.scrollTop=0;
 fitEditor();
 if(!animate)return;
 const after=editor.getBoundingClientRect();
 if(!reduceMotion()&&after.height){
  const dx=before?Math.max(0,Math.min(after.width*.65,before.left-after.left)):0;
  const dy=before?Math.max(0,Math.min(after.height*.35,before.top-after.top)):12;
  const scale=before?Math.max(.42,before.width/after.width):.98;
  editor.getAnimations().forEach(animation=>animation.cancel());
  editor.animate([{opacity:.35,transform:`translate(${dx}px,${dy}px) scale(${scale})`},{opacity:1,transform:'none'}],
   {duration:320,easing:'cubic-bezier(.21,.76,.23,1)'});
  board.animate([{opacity:.6,transform:'translateY(-18px)'},{opacity:1,transform:'none'}],{duration:260,easing:'ease-out'});
 }
}
function openDialog(title,caption=''){
 $('#deal-title').textContent=title;$('#deal-caption').textContent=caption;
 $('#deal-rename').hidden=!active;
 mountEditor(true);
}
async function closeDialog(){
 if(busy||closing)return;
 if(dirty&&active&&!(await act(save)))return;
 closing=true;
 if(!reduceMotion())await editor.animate([{opacity:1,transform:'none'},{opacity:0,transform:'translateY(10px) scale(.985)'}],{duration:140}).finished.catch(()=>{});
 const picked=board.querySelector('.deal-card[aria-expanded="true"]');
 editor.hidden=true;page.classList.remove('deal-workspace-open');active=null;dirty=false;amending=false;pointDraft={};pickerTick++;closing=false;
 page.closest('main').scrollTop=boardScroll;
 if(picked){picked.setAttribute('aria-expanded','false');picked.focus({preventScroll:true})}
 if(view==='deals')void refresh();
}
$('#deal-close').onclick=()=>void closeDialog();
editor.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();void closeDialog()}});
async function act(work){
 if(busy)return false;
 busy=true;editor.setAttribute('aria-busy','true');message();
 try{await work();return true}
 catch(error){if(editor.hidden)pageMessage(error.message,true);else report(error);return false}
 finally{busy=false;editor.removeAttribute('aria-busy')}
}
async function chooseClient(){
 if(busy||closing)return;
 if(dirty&&active&&!(await act(save)))return;
 active=null;dirty=false;amending=false;requestId=crypto.randomUUID();message();
 openDialog('Новый рейс','Выберите клиента из своей базы');
 footer.replaceChildren();
 body.innerHTML='<label>Клиент или ИНН<input id="deal-client-q" type="search" placeholder="Введите название или ИНН"></label><div class="deal-client-list"></div>';
 const input=$('#deal-client-q'),list=body.querySelector('.deal-client-list');
 let timer;
 async function find(){
  const ticket=++pickerTick;
  try{
   const data=await call('deals/clients?q='+encodeURIComponent(input.value));
   if(ticket!==pickerTick||editor.hidden||active)return;
   list.innerHTML=data.clients.map(row=>`<button type="button" data-deal-client="${esc(row.id)}"><strong>${esc(row.name)}</strong><small>${esc(row.inn||'')}</small></button>`).join('')||'<p>Клиенты не найдены.</p>';
  }catch(error){if(ticket===pickerTick)report(error)}
 }
 input.oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>void find(),240)};
 input.focus();void find();
}
async function createDeal(company,id){
 const record=await call('deals','POST',{id,company_id:company});
 await loadDeal(record.id);
}
async function loadDeal(id){
 const deal=await call('deals/'+id);
 const animate=editor.hidden||active?.id!==deal.id;
 if(active?.id!==deal.id){amending=false;attachmentTab='auto';editorTab='overview';pointDraft={};message()}
 renderDeal(deal);
 mountEditor(animate);
}

function rateInputs(key,label,rate={},locked=false){
 const stop=locked?'disabled':'';
 const mode=rate?.mode||'without';
 return `<fieldset class="deal-rate"><legend>${label}</legend>
  ${field('Сумма, ₽',key+'_amount',rate?.amount,'text','inputmode="decimal" '+stop)}
  <label>НДС<select name="${key}_mode" ${stop}>
  ${[['without','Без НДС'],['add','Начислить НДС'],['extract','НДС в сумме']].map(([code,text])=>`<option value="${code}" ${code===mode?'selected':''}>${text}</option>`).join('')}
  </select></label><label>Ставка<select name="${key}_rate" ${stop}>
  ${[0,5,7,10,20,22].map(n=>`<option value="${n}" ${String(n)===String(rate?.rate??22)?'selected':''}>${n}%</option>`).join('')}</select></label>
  <small>К оплате · <strong data-deal-gross="${key}">${rub(rate?.gross)}</strong></small></fieldset>`;
}
function docsMarkup(docs){
 if(!docs.length)return '<p class="deal-muted">Файлов пока нет.</p>';
 return docs.map(doc=>`<div class="deal-file" data-deal-file="${esc(doc.id)}">
  <div><strong>${esc(kinds[doc.kind]||'Вид не определён')}</strong><small>${esc(doc.name)}${doc.extracted?.plate?' · '+esc(doc.extracted.plate):''}${doc.extracted?.driver?' · '+esc(doc.extracted.driver):''}</small></div>
  <button class="deal-file-folder" type="button" data-deal-download aria-label="Показать файл в папке" title="Показать файл в папке">📁</button>
  ${doc.status==='filed'?`<button type="button" data-deal-change-kind>Изменить вид</button>`:`
  <p>${esc(doc.question||(doc.status==='pending'?'Файл загружен. Можно запустить распознавание.':'Укажите вид документа.'))}</p>`}
  <div class="deal-file-choice" ${doc.status==='filed'?'hidden':''}>
   <div class="deal-doc-tabs" aria-label="Категории документов">
    <button type="button" data-doc-group="carrier">Перевозчик</button><button type="button" data-doc-group="client">Клиент</button>
   </div>
   <div class="deal-kind-pane" data-doc-group-pane="carrier" ${doc.side==='client'?'hidden':''}>${kindChips(doc,'carrier')}</div>
   <div class="deal-kind-pane" data-doc-group-pane="client" ${doc.side!=='client'?'hidden':''}>${kindChips(doc,'client')}</div>
   <button type="button" data-deal-classify>Прикрепить</button>
   ${doc.status==='filed'?'':'<button type="button" data-deal-analyze>Распознать</button>'}
  </div></div>`).join('');
}
const clientKinds=new Set(['client_contract','closing']);
function kindChips(doc,side){
 const own=Object.entries(kinds).filter(([key])=>key!=='other'&&(clientKinds.has(key)===(side==='client')));
 return [...own,[side+'_other','Другой файл']].map(([kind,title])=>
  `<button type="button" data-doc-kind="${kind}" aria-pressed="${doc.kind===kind}">${esc(title)}</button>`).join('');
}
function routeField(label,key,details,stop){
 return `<div class="deal-route-field">${field(label,key,details[key],'text',`maxlength="200" title="${esc(details[key]||'')}" `+stop)}
  <button type="button" class="deal-pin" data-deal-point="${key}" aria-label="Выбрать точку «${label}»" title="Выбрать точку на Яндекс Картах" ${stop}><span class="deal-pin-shape" aria-hidden="true"></span></button></div>`;
}
function calendarField(label,key,value,stop){
 return `<label>${label}<span class="deal-calendar">
  <span data-deal-date-label aria-hidden="true">${dateLabel(value)||'ДД.ММ.ГГГГ'}</span>
  <span aria-hidden="true">▦</span><input name="${key}" type="date" value="${esc(value||'')}" ${stop}></span></label>`;
}
const documentTabs=[['auto','Все'],['carrier','Перевозчик'],['client','Клиент']];
function showAttachmentTab(tab){
 attachmentTab=tab;
 body.querySelectorAll('[data-attachment-tab]').forEach(el=>el.setAttribute('aria-selected',String(el.dataset.attachmentTab===tab)));
 body.querySelector('.deal-doc-list').innerHTML=docsMarkup(active.documents.filter(doc=>tab==='auto'||doc.side===tab||doc.status!=='filed'&&doc.side==='auto'));
}
function renderDeal(deal){
 const same=active?.id===deal.id,scroll=same?body.scrollTop:0;
 active=deal;dirty=false;
 $('#deal-title').textContent=deal.title||'Рейс № '+deal.number;
 $('#deal-caption').textContent=deal.client+' · '+deal.owner+(deal.title?' · № '+deal.number:'');
 $('#deal-rename').hidden=false;
 const d=deal.details||{},locked=Boolean(deal.fixed_at),stop=locked&&!amending?'disabled':'';
 const stageOptions=locked?Object.keys(stages).filter(key=>key!=='draft'):['draft','cancelled'];
 body.innerHTML=`<div class="deal-editor-tabs" role="tablist" aria-label="Карточка рейса">${editorTabs.map(([key,label])=>
  `<button type="button" role="tab" id="deal-tab-${key}" data-editor-tab="${key}" aria-controls="deal-pane-${key}" aria-selected="false" tabindex="-1">${label}${key==='docs'&&deal.documents.length?` <small>${deal.documents.length}</small>`:''}</button>`).join('')}</div>
 <form id="deal-form" class="deal-form">
 <div class="deal-overview" data-editor-pane="overview" role="tabpanel">
 <section class="deal-main"><div class="deal-section-heading"><h3>Маршрут</h3><label class="deal-stage-label"><span class="sr-only16">Этап</span><select name="stage">${stagesOptions(deal.stage,stageOptions)}</select></label></div>
  <div class="deal-grid">${routeField('Откуда','origin',d,stop)}${routeField('Куда','destination',d,stop)}
  <div class="deal-load-date">${calendarField('Дата погрузки','load_on',d.load_on,stop)}
   ${field('Время','load_time',d.load_time,'time',stop||(!d.load_on?'disabled':''))}</div>
  ${calendarField('Дата выгрузки','unload_on',d.unload_on,stop)}</div>
  <div class="deal-route-field">${field('Груз','cargo',d.cargo,'text','maxlength="500" '+stop)}
   <button type="button" data-deal-packing>${deal.loading_revision?'Открыть схему погрузки':'PackOnTruck'}</button></div>
 </section>
 <section class="deal-main"><div class="deal-section-heading"><h3>Ставки</h3><div class="deal-delta"><small>Дельта без НДС</small> <strong id="deal-delta-net">${rub(d.delta_net)}</strong><small>Разница к оплате · <b id="deal-delta-gross">${rub(d.delta_gross)}</b></small></div></div>
  <div class="deal-grid">${rateInputs('client','Клиенту',d.client_rate,locked&&!amending)}${rateInputs('carrier','Перевозчику',d.carrier_rate,locked&&!amending)}</div>
 </section>
 </div>
 <section class="deal-panel" data-editor-pane="carrier" role="tabpanel" hidden>
  <div class="deal-panel-body">
    <div class="deal-carrier-banner"><div><strong>${esc(deal.carrier||'Перевозчик не указан')}</strong><small>${esc([deal.carrier_inn,deal.carrier_phone,deal.carrier_email].filter(Boolean).join(' · '))}</small></div>
    ${deal.carrier?'<button type="button" data-deal-known>Экипажи из прошлых рейсов</button>':''}</div>
    ${locked?'':`<div class="deal-inline">${field('ИНН перевозчика','lookup_inn',deal.carrier_inn,'text','inputmode="numeric" maxlength="12"')}<button type="button" data-deal-lookup>Подтянуть по ИНН</button></div>`}
    <div id="deal-known"></div>
    <div class="deal-grid">
    ${field('Госномер машины или тягача','truck',d.truck,'text','maxlength="25"')}
    ${field('Госномер прицепа','trailer',d.trailer,'text','maxlength="25"')}
    ${field('ФИО водителя','driver',d.driver,'text','maxlength="160"')}
    ${field('Телефон водителя','driver_phone',d.driver_phone,'tel','maxlength="40"')}</div>
    <label class="deal-check"><input name="power_tlk" type="checkbox" ${d.power_tlk?'checked':''}> Доверенность ТЛК</label>
  </div>
 </section>
 <section class="deal-panel" data-editor-pane="docs" role="tabpanel" hidden>
  <div class="deal-panel-body"><div class="deal-inline"><div class="deal-doc-tabs" role="tablist" aria-label="Документы рейса">
   ${documentTabs.map(([key,label])=>`<button type="button" role="tab" data-attachment-tab="${key}" aria-selected="false">${label}</button>`).join('')}</div>
   <label class="deal-check"><input name="edo" type="checkbox" ${d.edo?'checked':''}> ЭДО у клиента</label></div>
   <div class="deal-drop" tabindex="0" role="button" aria-label="Прикрепить документы">Перетащите файлы сюда или нажмите, чтобы выбрать
   <small>PDF, JPG, PNG · до 3,5 МБ каждый</small><input type="file" id="deal-input-files" accept=".pdf,.png,.jpg,.jpeg" multiple hidden></div>
   <div class="deal-doc-list" role="tabpanel"></div>
  </div>
 </section>
 <section class="deal-panel" data-editor-pane="payments" role="tabpanel" hidden>
  <div class="deal-panel-body">${locked?`<div class="deal-grid">
   <p class="deal-muted">Остаток от клиента · ${rub(deal.outstanding.client)}</p><p class="deal-muted">Остаток перевозчику · ${rub(deal.outstanding.carrier)}</p>
   <label>Сторона<select name="payment_side"><option value="client">Получили от клиента</option><option value="carrier">Заплатили перевозчику</option></select></label>
   ${field('Сумма, ₽','payment_amount','','text','inputmode="decimal"')}
   ${field('Дата оплаты','paid_on',today(),'date')}${field('Платёж / комментарий','payment_reference','','text','maxlength="200"')}</div>
   <button type="button" data-deal-payment>Записать платёж</button>`:'<p class="deal-muted">Оплаты доступны после фиксации условий.</p>'}
   ${deal.payments.map(p=>`<div class="deal-payment"><strong>${rub(p.amount)}</strong><span>${p.side==='client'?'От клиента':'Перевозчику'} · ${dateLabel(p.paid_on)}</span><small>${esc(p.reference)}</small></div>`).join('')}
  </div>
 </section>
 <section class="deal-panel" data-editor-pane="note" role="tabpanel" hidden><div class="deal-panel-body"><textarea name="note" aria-label="Заметка" maxlength="3000" rows="3">${esc(d.note||'')}</textarea></div></section>
 </form>`;
 footer.innerHTML=`${locked?`<small>${amending?'Редактирование согласованных условий':'Условия зафиксированы '+dateLabel(deal.fixed_at)}</small>
  ${amending?'<button type="button" data-deal-cancel-amend>Отмена</button>':!['cancelled','closed'].includes(deal.stage)?'<button type="button" data-deal-amend>Изменить условия</button>':''}`
  :'<button type="button" data-deal-fix>Зафиксировать условия</button>'}
  <button class="primary" type="button" data-deal-save>${amending?'Сохранить условия':'Сохранить'}</button>`;
 for(const panel of body.querySelectorAll('[data-editor-pane]')){
  const key=panel.dataset.editorPane;
  panel.id='deal-pane-'+key;panel.setAttribute('aria-labelledby','deal-tab-'+key);
 }
 showEditorTab(editorTab);
 body.scrollTop=scroll;
 showAttachmentTab(attachmentTab);
 wireInputs();
}
function showEditorTab(tab){
 editorTab=tab;
 body.querySelectorAll('[data-editor-tab]').forEach(button=>{
  const selected=button.dataset.editorTab===tab;
  button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;
 });
 body.querySelectorAll('[data-editor-pane]').forEach(pane=>pane.hidden=pane.dataset.editorPane!==tab);
 body.scrollTop=0;
}
body.addEventListener('keydown',event=>{
 const tab=event.target.closest('[data-editor-tab]');
 if(!tab||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
 event.preventDefault();
 const tabs=[...tab.parentElement.querySelectorAll('[data-editor-tab]')];
 const index=tabs.indexOf(tab),last=tabs.length-1;
 const next=event.key==='Home'?0:event.key==='End'?last:
  (index+(event.key==='ArrowLeft'?-1:1)+tabs.length)%tabs.length;
 showEditorTab(tabs[next].dataset.editorTab);
 tabs[next].focus();
});

const readInput=(form,key)=>form.elements.namedItem(key)?.value??'';
const numeric=value=>value.trim().replace(/[\s\u00a0\u202f]/g,'').replace(',','.');
const detailFields=['origin','destination','load_on','load_time','unload_on','cargo','truck','trailer','driver','driver_phone','note'];
let pointDraft={};
async function save(){
 if(!active||!dirty)return;
 const form=$('#deal-form');
 const current=structuredClone(active.details||{});
 for(const key of detailFields)current[key]=readInput(form,key);
 Object.assign(current,pointDraft);
 for(const key of ['edo','power_tlk'])current[key]=form.elements.namedItem(key).checked;
 for(const key of ['client','carrier'])current[key+'_rate']={
  amount:numeric(readInput(form,key+'_amount')),mode:readInput(form,key+'_mode'),rate:readInput(form,key+'_rate')};
 const proposedInn=readInput(form,'lookup_inn');
 const deal=await call('deals/'+active.id,'PATCH',{revision:active.revision,stage:readInput(form,'stage'),details:current,change_conditions:amending});
 amending=false;pointDraft={};
 renderDeal(deal);
 const input=$('#deal-form').elements.lookup_inn;
 if(input&&proposedInn!==String(deal.carrier_inn??''))input.value=proposedInn;
}
function wireInputs(){
 const form=$('#deal-form');
 for(const input of form.querySelectorAll('.deal-calendar input'))input.onclick=()=>{try{input.showPicker()}catch{}};
 form.addEventListener('input',event=>{
  if(!event.target.name||['lookup_inn','payment_side','payment_amount','paid_on','payment_reference'].includes(event.target.name))return;
  dirty=true;
  const renderedDate=event.target.closest('.deal-calendar')?.querySelector('[data-deal-date-label]');
  if(renderedDate)renderedDate.textContent=event.target.value?event.target.value.split('-').reverse().join('.'):'ДД.ММ.ГГГГ';
  if(['origin','destination'].includes(event.target.name)){
   pointDraft[event.target.name+'_point']=null;
   event.target.title=event.target.value;
  }
  if(event.target.name==='load_on'){
   form.elements.load_time.disabled=!event.target.value;
   if(!event.target.value)form.elements.load_time.value='';
  }
  if(event.target.name.startsWith('client_')||event.target.name.startsWith('carrier_'))previewRates(form);
 });
 const drop=body.querySelector('.deal-drop'),input=$('#deal-input-files');
 drop.onclick=event=>{if(event.target!==input&&!busy)input.click()};
 drop.onkeydown=event=>{if(event.target===drop&&['Enter',' '].includes(event.key)){event.preventDefault();if(!busy)input.click()}};
 drop.ondragover=event=>{if(event.dataTransfer.types.includes('Files')){event.preventDefault();drop.classList.add('deal-drop-target')}};
 drop.ondragleave=()=>drop.classList.remove('deal-drop-target');
 drop.ondrop=event=>{event.preventDefault();drop.classList.remove('deal-drop-target');void act(()=>upload([...event.dataTransfer.files],attachmentTab))};
 input.onchange=()=>{const files=[...input.files];input.value='';void act(()=>upload(files,attachmentTab))};
}
function previewRates(form){
 if(active.fixed_at&&!amending)return;
 const computes=['client','carrier'].map(key=>{
  const text=numeric(readInput(form,key+'_amount'));
  const a=Number(text),mode=readInput(form,key+'_mode'),rate=Number(readInput(form,key+'_rate'));
  const round=n=>Math.round((n+Number.EPSILON)*100)/100;
  if(!text||!Number.isFinite(a)||a<0)return null;
  const rounded=round(a);
  const tax=mode==='without'?0:round(rounded*rate/(mode==='extract'?100+rate:100));
  return {net:mode==='extract'?rounded-tax:rounded,gross:mode==='add'?rounded+tax:rounded};
 });
 ['client','carrier'].forEach((key,i)=>{form.querySelector('[data-deal-gross="'+key+'"]').textContent=rub(computes[i]?.gross)});
 for(const key of ['net','gross'])$('#deal-delta-'+key).textContent=computes.every(Boolean)?rub(computes[0][key]-computes[1][key]):'—';
}
const payload=file=>new Promise((resolve,reject)=>{
 const reader=new FileReader();reader.onerror=()=>reject(Error('Не удалось прочитать '+file.name));
 reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.readAsDataURL(file);
});
async function upload(files,side){
 if(!files.length)return;
 await save();
 const dealId=active.id;
 const problems=await uploadFiles(dealId,files,side,message);
 await loadDeal(dealId);
 showEditorTab('docs');
 const pending=active.documents.filter(doc=>doc.status!=='filed').length;
 message(problems.join(' / ')||(pending?'Проверьте вопросы по документам · '+pending:'Файлы прикреплены.'),Boolean(problems.length));
}
async function uploadFiles(dealId,files,side='auto',progress=()=>{}){
 const problems=[];
 for(const [i,file] of files.entries()){
  progress('Файл '+(i+1)+' из '+files.length+' · '+file.name);
  try{
   if(file.size>3670016)throw Error('допустимо до 3,5 МБ');
   const saved=await call('deals/'+dealId+'/documents','POST',
     {id:crypto.randomUUID(),name:file.name,side,base64:await payload(file)});
   if(!saved.duplicate){
    progress('Распознаю · '+file.name);
    await call('deals/'+dealId+'/documents/'+saved.id+'/analyze','POST',{});
   }
  }catch(error){problems.push(file.name+' · '+error.message)}
 }
 return problems;
}
async function download(deal,doc){
 if(window.NexDesktop?.revealDealDocument){
  await window.NexDesktop.revealDealDocument(deal,{id:doc.id,name:doc.name,mime:doc.mime,size_bytes:doc.size_bytes});
  return;
 }
 const response=await fetch('/api/deals/'+deal+'/documents/'+doc.id);
 if(!response.ok)throw Error('Документ недоступен.');
 const bytes=await response.arrayBuffer();
 const url=URL.createObjectURL(new Blob([bytes],{type:doc.mime}));
 const anchor=document.createElement('a');anchor.href=url;anchor.download=doc.name;anchor.click();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}

page.addEventListener('click',async event=>{
 const card=event.target.closest('[data-deal-open]');
 if(!card||busy||closing)return;
 if(active?.id===card.dataset.dealOpen){await closeDialog();return}
 if(dirty&&active&&!(await act(save)))return;
 await act(()=>loadDeal(card.dataset.dealOpen));
});
editor.addEventListener('click',event=>{
 const button=event.target.closest('button');if(!button)return;
 if(button.dataset.dealClient){void act(()=>createDeal(button.dataset.dealClient,requestId));return}
 if(!active||busy)return;
 const has=name=>button.hasAttribute('data-deal-'+name);
 const id=active.id,form=$('#deal-form');
 if(button.dataset.attachmentTab){showAttachmentTab(button.dataset.attachmentTab);return}
 if(button.dataset.editorTab){showEditorTab(button.dataset.editorTab);return}
 if(button.id==='deal-rename'){editTitle();return}
 if(has('amend')){void act(async()=>{await save();amending=true;renderDeal(active)});return}
 if(has('cancel-amend')){amending=false;pointDraft={};renderDeal(active);return}
 if(button.dataset.dealPoint){
  const key=button.dataset.dealPoint,pointKey=key+'_point';
  const currentPoint=Object.hasOwn(pointDraft,pointKey)?pointDraft[pointKey]:active.details[pointKey];
  window.NexDealMap.pick(readInput(form,key),currentPoint,({label,point})=>{
   if(active?.id!==id||editor.hidden)return;
   const input=form.elements.namedItem(key);
   input.value=label;input.title=label;
   pointDraft[pointKey]=point;dirty=true;
  },key);
  return;
 }
 if(has('packing')){void act(async()=>{await save();openPack(id)});return}
 if(has('save'))void act(async()=>{await save();message('Сохранено.');if(view==='deals')void refresh()});
 if(has('fix'))void act(async()=>{await save();renderDeal(await call('deals/'+id+'/fix','POST',{revision:active.revision}));message('Условия рейса зафиксированы.');if(view==='deals')void refresh()});
 if(has('lookup'))void act(async()=>{
  const inn=readInput(form,'lookup_inn');
  await save();message('Ищу перевозчика по ИНН…');
  renderDeal(await call('deals/'+id+'/carrier','POST',{revision:active.revision,inn}));
  message('Перевозчик привязан.');
 });
 if(has('payment'))void act(async()=>{
  const key=button.dataset.paymentId||crypto.randomUUID();button.dataset.paymentId=key;
  const payment={id:key,side:readInput(form,'payment_side'),amount:numeric(readInput(form,'payment_amount')),
   paid_on:readInput(form,'paid_on'),reference:readInput(form,'payment_reference')};
  await save();renderDeal(await call('deals/'+id+'/payments','POST',payment));message('Платёж записан.');
 });
 if(has('known'))void act(async()=>{
  const data=await call('carriers/'+active.carrier_id+'/deal-assets');
  const box=$('#deal-known');box.replaceChildren();
  const seen=new Set();
  for(const record of data.records){
   if(record.deal_id===active.id||(!record.driver&&!record.truck))continue;
   const label=[record.driver,record.truck,record.trailer].filter(Boolean).join(' · ');
   if(seen.has(label))continue;seen.add(label);
   const entry=document.createElement('button');entry.type='button';entry.textContent=label;
   entry.onclick=()=>{
    if(busy)return;const form=$('#deal-form');
    for(const field of ['driver','driver_phone','truck','trailer'])if(record[field])form.elements.namedItem(field).value=record[field];
    form.elements.power_tlk.checked=record.power_tlk===true;dirty=true;box.replaceChildren();
   };
   box.append(entry);
  }
  if(!seen.size)box.textContent='В доступных сделках пока нет водителей и машин этого перевозчика.';
 });
 const file=button.closest('[data-deal-file]');
 if(!file)return;
 const doc=active.documents.find(doc=>doc.id===file.dataset.dealFile);
 const path='deals/'+id+'/documents/'+doc.id;
 if(button.dataset.docGroup){
  file.querySelectorAll('[data-doc-group-pane]').forEach(pane=>pane.hidden=pane.dataset.docGroupPane!==button.dataset.docGroup);
  file.querySelectorAll('[data-doc-group]').forEach(tab=>tab.setAttribute('aria-pressed',String(tab===button)));
  return;
 }
 if(button.dataset.docKind){
  file.querySelectorAll('[data-doc-kind]').forEach(chip=>chip.setAttribute('aria-pressed',String(chip===button)));
  return;
 }
 if(has('download'))void act(()=>download(id,doc));
 if(has('change-kind'))file.querySelector('.deal-file-choice').hidden=!file.querySelector('.deal-file-choice').hidden;
 if(has('classify'))void act(async()=>{
  const selected=file.querySelector('[data-doc-kind][aria-pressed="true"]')?.dataset.docKind;
  if(!selected)throw Error('Выберите вид документа.');
  const [side,suffix]=selected.split('_');
  await save();
  renderDeal(await call(path,'PATCH',{kind:suffix==='other'?'other':selected,side}));
  message('Документ прикреплён.');
 });
 if(has('analyze'))void act(async()=>{
  await save();message('Распознаю документ…');renderDeal(await call(path+'/analyze','POST',{}));message();
 });
});

function editTitle(){
 const row=editor.querySelector('.deal-title-row');
 if(row.querySelector('input'))return;
 const h=$('#deal-title'),button=$('#deal-rename'),input=document.createElement('input');
 input.value=active.title||'';input.placeholder='Название рейса';input.maxLength=160;input.setAttribute('aria-label','Название рейса');
 const confirm=document.createElement('button');confirm.type='button';confirm.textContent='✓';confirm.setAttribute('aria-label','Сохранить название');
 const undo=()=>{input.remove();confirm.remove();h.hidden=false;button.hidden=false;button.focus({preventScroll:true})};
 h.hidden=true;button.hidden=true;row.append(input,confirm);input.focus();
 const commit=()=>{
  const title=input.value.trim();if(!title){input.reportValidity();return}
  void act(async()=>{
   await save();const id=active.id;
   await call('deals/'+id+'/title','PATCH',{title});
   undo();await loadDeal(id);if(view==='deals')void refresh();
  });
 };
 input.onkeydown=event=>{
  if(event.key==='Escape'){event.stopPropagation();undo();return}
  if(event.key==='Enter'){event.preventDefault();commit()}
 };
 input.required=true;
 confirm.onclick=commit;
 row.onfocusout=event=>{if(!row.contains(event.relatedTarget)&&!busy&&row.contains(input))undo()};
}

const packDialog=document.createElement('dialog');
packDialog.id='deal-pack-dialog';packDialog.innerHTML='<header class="deal-heading"><div><h2>Погрузка рейса</h2><small role="status"></small></div><button type="button" aria-label="Закрыть схему">×</button></header><iframe title="PackOnTruck · схема рейса"></iframe>';
document.body.append(packDialog);
const packFrame=packDialog.querySelector('iframe'),packNote=packDialog.querySelector('small');
function closePack(){
 packFrame.onload=null;packFrame.removeAttribute('src');packDialog.close();dialogOpen=$('#editor').open;
 if(active)void loadDeal(active.id);
}
packDialog.querySelector('button').onclick=closePack;
packDialog.addEventListener('cancel',event=>{event.preventDefault();closePack()});
function openPack(id){
 if(packDialog.open)return;
 packNote.textContent='Загружаю схему…';
 packFrame.onload=async()=>{
  try{await packFrame.contentWindow.loadDealPlan(id);packNote.textContent='Схема связана с текущим рейсом.'}
  catch(error){packNote.textContent=error.message}
 };
 dialogOpen=true;packDialog.showModal();
 packFrame.src='/pack/?deal='+encodeURIComponent(id);
}

const previousShow=show;
show=async function(next){
 page.hidden=next!=='deals';
 if(next!=='deals')return previousShow(next);
 ++nav;view=next;readonly=false;teamPerson=null;workspaceOwner=null;
 window.NexDesktop?.hide();document.body.classList.remove('service-layout15','assistant-page-active');
 for(const section of document.querySelectorAll('main > section'))if(section!==page)section.hidden=true;
 for(const id of ['job','search-controls','preset-bar','fleet-filters15','inn-search16','notice'])if($('#'+id))$('#'+id).hidden=true;
 $$('.sidebar [data-view]').forEach(button=>button.classList.toggle('active',button===tab));
 $('#page-title').textContent=$('#page-heading').textContent='Рейсы';
 $('#page-kicker').textContent=$('#page-meta').textContent='';
 document.querySelector('main').scrollTop=0;
 await refresh();
};
const previousLoad=load;
load=async(...args)=>view==='deals'?refresh():previousLoad(...args);

const companyEditor=editCompany;
editCompany=(company,...args)=>{
 companyEditor(company,...args);
 if(!company?.id||!company.is_client||!$('#editor').open)return;
 const actions=$('#editor-body .company-actions16')||$('#editor .dialog-head');
 if(!actions||actions.querySelector('[data-new-deal]'))return;
 const button=document.createElement('button');button.type='button';button.dataset.newDeal='';
 button.textContent='＋ Рейс';
 const id=crypto.randomUUID();
 button.onclick=async()=>{
  button.disabled=true;
  try{
   const record=await call('deals','POST',{company_id:company.id,id});
   closeEditor();await show('deals');await loadDeal(record.id);
  }catch(error){asyncError16(error)}
  finally{button.disabled=false}
 };
 actions.append(button);
};
const carrierEditor=editCarrier;
editCarrier=(carrier,...args)=>{
 carrierEditor(carrier,...args);
 if(!carrier?.id||!$('#editor').open)return;
 const details=document.createElement('details');details.className='deal-carrier-assets';
 details.innerHTML='<summary>Водители, машины и документы из сделок</summary><div></div>';
 $('#editor-body').append(details);
 const base=details.querySelector('div');
 details.addEventListener('toggle',async()=>{
  if(!details.open||details.dataset.loaded)return;
  details.dataset.loaded='1';base.textContent='Загружаю…';
  try{
   const data=await call('carriers/'+carrier.id+'/deal-assets');
   const drivers=new Map(),vehicles=new Set();
   for(const row of data.records){
    if(row.driver)drivers.set([row.driver,row.driver_phone].filter(Boolean).join(' · '),row.driver);
    for(const plate of [row.truck,row.trailer])if(plate)vehicles.add(plate);
   }
   const group=docs=>docs.map(d=>`<button type="button" data-carrier-doc="${esc(d.id)}" title="${esc(d.name)}">
     ${esc(kinds[d.kind]||'Документ')}${d.extracted?.driver?' · '+esc(d.extracted.driver):''}${d.extracted?.plate?' · '+esc(d.extracted.plate):''} · № ${d.number}</button>`).join('');
   const driverDocs=new Set(['passport','license','power','power_tlk','adr']);
   const vehicleDoc=d=>/^(sts|pts)_/.test(d.kind);
   base.innerHTML=`<p><strong>Водители</strong> · ${[...drivers.keys()].map(esc).join(' / ')||'—'}</p>
    <div class="deal-carrier-files">${group(data.documents.filter(d=>driverDocs.has(d.kind)))}</div>
    <p><strong>Машины и прицепы</strong> · ${[...vehicles].map(esc).join(' / ')||'—'}</p>
    <div class="deal-carrier-files">${group(data.documents.filter(vehicleDoc))}</div>
    <div class="deal-carrier-files">${group(data.documents.filter(d=>!driverDocs.has(d.kind)&&!vehicleDoc(d)))}</div>`;
   base.onclick=event=>{
    const doc=data.documents.find(item=>item.id===event.target.closest('[data-carrier-doc]')?.dataset.carrierDoc);
    if(doc)void download(doc.deal_id,doc).catch(asyncError16);
   };
  }catch(error){base.textContent=error.message;delete details.dataset.loaded}
 });
};
const previousSignOut=signOut;
signOut=async(...args)=>{
 if(packDialog.open){packFrame.onload=null;packFrame.removeAttribute('src');packDialog.close()}
 editor.hidden=true;
 active=null;busy=false;dirty=false;rows=[];queryTick++;pickerTick++;
 page.hidden=true;return previousSignOut(...args);
};
window.NexDeal={
 async open(id){await show('deals');await loadDeal(id)},
 uploadFiles,
 read:id=>call('deals/'+id)
};
})();
