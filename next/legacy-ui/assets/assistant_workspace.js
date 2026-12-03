const assistantPath='/api/assistant/conversation';
names.assistant='ИИ-ассистент';
const assistantTab=document.createElement('button');
assistantTab.type='button';assistantTab.dataset.view='assistant';
assistantTab.innerHTML='<span aria-hidden="true">✦</span>ИИ-ассистент<i hidden></i>';
$('.sidebar [data-view="today"]').after(assistantTab);
assistantTab.onclick=()=>openAssistant();

const assistantPage=document.createElement('section');
assistantPage.id='assistant-workspace';
assistantPage.hidden=true;
assistantPage.setAttribute('aria-label','ИИ-ассистент');
assistantPage.innerHTML=`
 <div class="assistant-layout">
  <div class="assistant-main">
   <section class="assistant-conversation" aria-label="Диалог с ассистентом">
    <header><div><strong id="assistant-chat-title">Рабочий диалог</strong><span id="task-ai-scope"></span></div></header>
    <div id="task-ai-thread" role="log" aria-live="polite"></div>
    <div id="task-ai-question" hidden></div>
    <form id="task-ai-form">
     <p id="task-ai-status" role="status" hidden></p>
     <label for="task-ai-input" class="sr-only16">Поручение ассистенту</label>
     <textarea id="task-ai-input" rows="2" maxlength="1200" aria-describedby="task-ai-status"></textarea>
     <button type="submit" class="primary" id="task-ai-send">Отправить</button>
    </form>
   </section>
  </div>

  <aside class="assistant-sidebar" aria-label="История чатов">
   <section class="assistant-side-card assistant-chat-picker">
    <button type="button" id="task-ai-reset"><span aria-hidden="true">＋</span> Новый чат</button>
    <h2>Недавние</h2>
    <div id="assistant-chat-list"></div>
    <button type="button" id="assistant-history-more" hidden>Больше чатов</button>
   </section>
  </aside>
 </div>`;
document.querySelector('main').append(assistantPage);
const assistantDeleteDialog=document.createElement('dialog');
assistantDeleteDialog.id='assistant-delete-dialog';
assistantDeleteDialog.setAttribute('aria-labelledby','assistant-delete-title');
assistantDeleteDialog.innerHTML=`<form method="dialog">
 <h2 id="assistant-delete-title">Удалить чат?</h2>
 <p id="assistant-delete-name"></p>
 <div class="assistant-delete-actions"><button value="cancel" autofocus>Отмена</button><button value="delete" class="assistant-delete-confirm">Удалить</button></div>
</form>`;
document.body.append(assistantDeleteDialog);
assistantDeleteDialog.querySelector('form').onsubmit=event=>{
 event.preventDefault();
 assistantDeleteDialog.close(event.submitter?.value||'cancel');
};
const assistantNotice=document.createElement('button');
assistantNotice.type='button';
assistantNotice.className='assistant-notice';
assistantNotice.hidden=true;
alerts16.querySelector('.alerts-toolbar16').after(assistantNotice);
const aiPart=id=>$('#task-ai-'+id);
let assistantSession=null;
let assistantBellUnread=0;

function syncAssistantBell(){
 const question=assistantSession?.question;
 assistantNotice.hidden=!question;
 assistantNotice.textContent=question?'✦ Вопрос ассистента · '+question.question:'';
 assistantTab.querySelector('i').hidden=!question;
 const unread=assistantBellUnread+Number(Boolean(question));
 const count=bell16.querySelector('b');count.textContent=unread>99?'99+':unread;count.hidden=!unread;
 bell16.setAttribute('aria-label','Уведомления: '+unread+' непрочитанных');
}
window.addEventListener('nex:notifications',event=>{
 assistantBellUnread=Number(event.detail.data.unread)||0;
 queueMicrotask(syncAssistantBell);
});

async function fetchAssistantConversation(state,id){
 const info=await api('/api/assistant/chats/'+encodeURIComponent(id));
 if(assistantSession!==state)return;
 Object.assign(state,{chatId:info.id,title:info.title,turn:info.turn??null,question:info.question??null,
  log:info.log||[],before:info.before,scope:null,mailMessage:null,error:'',retry:null});
}
async function loadAssistantHistory(state,more=false){
 const request=++state.historyRequest;
 const data=await api('/api/assistant/chats'+(more?'?offset='+state.chats.length:''));
 if(assistantSession!==state||request!==state.historyRequest)return;
 state.enabled=Boolean(data.enabled);
 state.chats=more?[...new Map([...state.chats,...data.chats].map(chat=>[chat.id,chat])).values()]:data.chats;
 state.moreChats=data.has_more;
 state.historyError='';
}
function refreshAssistantHistory(state){
 void loadAssistantHistory(state).then(()=>{
  if(assistantSession===state)renderAssistant();
 }).catch(()=>{});
}
function syncAssistant(){
 const actor=user?.id;
 if(assistantSession?.actor===actor||!actor)return;
 const state={actor,enabled:null,chatId:crypto.randomUUID(),title:'',turn:null,question:null,log:[],scope:null,
  busy:false,error:'',historyError:'',retry:null,before:null,chats:[],moreChats:false,initialized:false,historyRequest:0};
 assistantSession=state;aiPart('input').value='';
 void initializeAssistantHistory(state);
}
async function initializeAssistantHistory(state){
 try{
  await loadAssistantHistory(state);
  if(assistantSession===state&&state.chats.length&&!state.explicitChat&&!state.busy)await fetchAssistantConversation(state,state.chats[0].id);
 }catch(error){
  if(assistantSession===state)state.historyError=error.message;
 }finally{
  if(assistantSession===state){state.initialized=true;renderAssistant()}
 }
}
const assistantChatDate=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function renderAssistantHistory(state){
 if(assistantSession!==state)return;
 const list=$('#assistant-chat-list'),scroll=list.scrollTop;
 list.innerHTML=state.chats.map(chat=>`<div class="assistant-chat-row" data-active="${chat.id===state.chatId}">
  <button type="button" class="assistant-chat" title="${esc(chat.title)} · ${esc(assistantChatDate.format(new Date(chat.updated_at)))}"
  data-assistant-chat="${esc(chat.id)}" aria-current="${chat.id===state.chatId?'true':'false'}" ${state.busy?'disabled':''}>
  ${esc(chat.title)}</button><button type="button" class="assistant-chat-delete" data-assistant-delete="${esc(chat.id)}"
  aria-label="Удалить чат: ${esc(chat.title)}" title="Удалить чат" ${state.busy?'disabled':''}>×</button></div>`).join('')
  ||`<p class="assistant-muted">${state.initialized?'Чаты появятся после первого запроса.':'Загружаю чаты…'}</p>`;
 list.scrollTop=scroll;
 const more=$('#assistant-history-more');more.hidden=!state.moreChats;more.disabled=state.busy;
}
function confirmAssistantDelete(id){
 const state=assistantSession, chat=state?.chats.find(chat=>chat.id===id);
 if(!chat||state.busy||assistantDeleteDialog.open)return;
 $('#assistant-delete-name').textContent=chat.title;
 assistantDeleteDialog.returnValue='';
 assistantDeleteDialog.onclose=()=>{
  if(assistantDeleteDialog.returnValue==='delete'&&assistantSession===state)void deleteAssistantChat(state,id);
 };
 assistantDeleteDialog.showModal();
}
async function deleteAssistantChat(state,id){
 if(state.busy)return;
 state.busy=true;state.error='';renderAssistant();
 try{
  const path='/api/assistant/chats/'+encodeURIComponent(id);
  await api(path,{method:'DELETE'}).catch(error=>{if(error.status!==404)throw error});
  if(assistantSession!==state)return;
  const index=state.chats.findIndex(chat=>chat.id===id);
  const next=state.chats[index+1]||state.chats[index-1];
  ++state.historyRequest;
  state.chats=state.chats.filter(chat=>chat.id!==id);
  if(state.chatId===id){
   startAssistantChat(state);
   if(next)await fetchAssistantConversation(state,next.id);
  }
  await loadAssistantHistory(state);
 }catch(error){
  if(assistantSession===state)state.error=error.message;
 }finally{
  if(assistantSession===state){
   state.busy=false;renderAssistant();
   if(!assistantPage.hidden)aiPart('input').focus();
  }
 }
}
function startAssistantChat(state,scope=null){
 Object.assign(state,{chatId:crypto.randomUUID(),title:'',turn:null,question:null,log:[],before:null,scope,mailMessage:null,explicitChat:true,retry:null,error:''});
 aiPart('input').value='';renderAssistant();
}
async function selectAssistantChat(id){
 const state=assistantSession;
 if(!state||state.busy||id===state.chatId)return;
 state.busy=true;renderAssistantHistory(state);
 try{await fetchAssistantConversation(state,id);aiPart('input').value=''}
 catch(error){if(assistantSession===state)state.error=error.message}
 finally{if(assistantSession===state){state.busy=false;renderAssistant()}}
}
async function olderAssistantTurns(){
 const state=assistantSession;
 if(!state?.before||state.busy)return;
 const thread=aiPart('thread'),height=thread.scrollHeight,top=thread.scrollTop;
 state.busy=true;
 try{
  const result=await api('/api/assistant/chats/'+encodeURIComponent(state.chatId)+'?before='+encodeURIComponent(state.before));
  if(assistantSession===state){state.log=[...(result.log||[]),...state.log];state.before=result.before}
 }catch(error){if(assistantSession===state)state.error=error.message}
 finally{if(assistantSession===state){state.busy=false;renderAssistant();thread.scrollTop=thread.scrollHeight-height+top}}
}

const taskTotals=item=>Object.fromEntries(['today','overdue','upcoming'].map(period=>[period,item.tasks.find(t=>t.period===period)?.total||0]));

function assistantButton(item,label=item.label){
 return `<button type="button" class="assistant-action" data-assistant-kind="${esc(item.kind)}" data-assistant-id="${esc(item.id)}">${esc(label||'Открыть источник')} ›</button>`;
}
function assistantOverview(item){
 const counts=taskTotals(item);
 return `<article class="assistant-result">
  <h3>${esc(item.title)}</h3><div class="assistant-metrics">${[['Клиенты',item.client_count],['На сегодня',counts.today],['Просрочено',counts.overdue]].map(([label,n])=>`<div><strong>${esc(n)}</strong><span>${label}</span></div>`).join('')}</div>
  ${item.stages.length?`<div class="assistant-chips">${item.stages.map(stage=>`<span>${esc(stage.stage||'Без этапа')} <b>${esc(stage.count)}</b></span>`).join('')}</div>`:''}
  ${item.clients.length?`<details><summary>Карточки клиентов</summary><div class="assistant-links">${item.clients.map(c=>assistantButton({kind:'company',id:c.id},c.name+' · '+(c.stage||'Без этапа'))).join('')}</div></details>`:'<p>В клиентской базе пока пусто.</p>'}
  ${item.tasks.length?`<div class="assistant-task-rows">${item.tasks.slice(0,10).map(task=>`<div><span class="${task.period==='overdue'?'assistant-late':''}">${task.period==='overdue'?'Просрочено':task.period==='today'?'Сегодня':'Предстоит'}</span>${assistantButton({kind:'task',id:task.id},task.title)}<small>${esc(dateFull(task.due_at))}</small></div>`).join('')}</div>`:'<p>Открытых задач нет.</p>'}
  <div class="assistant-links">${item.actions.map(action=>assistantButton(action)).join('')}</div></article>`;
}
function assistantTransport(item,review){
 const vip=item.vip||{};
 const vehicle={tent:'Тент',close:'Фургон',ref:'Рефрижератор',iso:'Изотерм',open:'Открытая'}[item.params?.vehicle]||'Тент';
 const vehicleLabel=vehicle+' '+(item.params?.tonnage??20)+' т';
 const taxes=(vip.with_vat??item.params?.with_vat)===false?'без НДС':'с НДС';
 const date=assistantTariffDate(vip.date);
 return `<article class="assistant-result assistant-dialogue assistant-transport">
  ${review?assistantResearch(review):''}
  ${vip.state==='available'?`<p>Рыночный ориентир по маршруту <strong>${esc(item.origin)} → ${esc(item.destination)}</strong> — <strong>${money(vip.amount)}</strong> за ${esc(vehicleLabel.toLowerCase())} ${taxes}${date?' по данным VIP от '+esc(date):''}.</p>`:!review?
  `<p><strong>${esc(item.origin)} → ${esc(item.destination)}.</strong> ${esc(vip.message||'VIP-калькулятор не вернул рыночный ориентир.')}</p>`:''}
  <div class="assistant-links">${item.multimodal?'':'<button type="button" data-ai-map>Показать карту</button>'}
  ${item.example?'<button type="button" data-ai-packing>Пример погрузки ›</button>':''}</div>
  <div class="assistant-map" hidden></div>
  <details><summary>Данные по маршруту и перевозчики</summary>
   <div class="assistant-details-body">
    ${vip.state==='available'?`<p>${vip.min&&vip.max?'Диапазон '+money(vip.min)+' — '+money(vip.max)+'. ':''}${vip.distance_km?'Расстояние по данным калькулятора '+esc(vip.distance_km)+' км. ':''}${vip.samples?'Предложений в выборке '+esc(vip.samples)+'.':''}</p>`:`<p>${esc(vip.message||'VIP-калькулятор не вернул рыночный ориентир.')}</p>`}
    ${item.example?assistantPacking(item.example):''}
    ${item.quotes?.length?`<div><strong>Ставки из базы</strong>
     ${item.quotes.map(q=>`<section><strong>${money(q.amount_rub)} · ${esc(q.freshness)}</strong><p>${esc(q.carrier_name||q.source)} · ${q.vat==='included'?'НДС включён'+(q.vat_rate==null?'':' '+esc(q.vat_rate)+'%'):q.vat==='without'?'Без НДС':'НДС не указан'}</p><small>Дата ставки ${q.as_of?esc(dateFull(q.as_of)):'не указана'} · Действует до ${q.valid_until?esc(dateFull(q.valid_until)):'не указано'}</small></section>`).join('')}</div>`:''}
    ${item.carriers?.length?`<div class="assistant-links">${item.carriers.map(carrier=>assistantButton({...carrier,kind:'carrier'},carrier.label+(carrier.vehicles?' · '+carrier.vehicles+' маш.':''))).join('')}</div>`:'<p class="assistant-muted">В базе перевозчиков совпадений по направлению и известным параметрам груза нет.</p>'}
    ${item.multimodal?'':'<div class="assistant-links"><button type="button" data-ai-service="map">Яндекс Карты ↗</button><button type="button" data-ai-service="vip">VIP-калькулятор ↗</button></div>'}
   </div>
  </details>
 </article>`;
}
const assistantNumber=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2});
const assistantTariffDate=date=>typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)?date.split('-').reverse().join('.'):'';
const assistantRub=value=>assistantNumber.format(value)+' ₽';
function assistantPacking(example){
 const cargo=example.cargo;
 return `<div class="assistant-packing-summary">
  <div><strong>${esc(cargo.name||'Грузовые места')} · ${esc(cargo.quantity)} шт.</strong><small>${[cargo.length_mm,cargo.width_mm,cargo.height_mm].map(mm=>assistantNumber.format(mm/1000)).join(' × ')} м · ${assistantNumber.format(example.volume_m3)} м³ · пол ${assistantNumber.format(example.floor_m2)} м²${cargo.weight_kg?` · ${assistantNumber.format(cargo.weight_kg)} кг / место`:''}</small></div>
  <button type="button" data-ai-packing>Показать пример погрузки ›</button>
 </div>`;
}
function assistantFollowUp(question){
 return question?`<p class="assistant-reply-question">${esc(question)} <button type="button" data-ai-answer>Ответить</button></p>`:'';
}
function assistantResearch(item){
 const {pecom,orders}=item.market||{},compact=item.compact,rate=compact?.rate;
 const budgets=orders?.orders||[];
 const prices=budgets.map(order=>order.amount);
 const min=Math.min(...prices),max=Math.max(...prices);
 const pecAvailable=pecom?.state==='available', compactAvailable=rate?.state==='available';
 const compactDate=assistantTariffDate(rate?.date);
 const noRate=rate?.state==='no_data';
 const checked=source=>source?.checked_at?'Проверено '+assistantChatDate.format(new Date(source.checked_at))+' МСК':'';
 const compactLabel=compact?'Фургон · '+compact.tonnage+' т':'';
 const shipping=item.shipping;
 return `<div class="assistant-research">
  ${item.text?`<p>${esc(item.text)}</p>`:''}
  ${item.special_equipment?'<p>Груз выходит за пределы типовых схем погрузки. Перед расчётом ставки нужно подтвердить подходящую технику.</p>':''}
  ${shipping&&!item.text?`<p>${esc(shipping.note)}</p>`:''}
  ${item.transfer_conflict?'<p>Запрет перегрузок нужно отдельно согласовать с оператором: маршрут включает морское плечо.</p>':''}
  ${pecAvailable?`<p>Для этого груза ПЭК рассчитал <strong>${assistantRub(pecom.terminal_amount)}</strong> между терминалами${pecom.door_amount!=null?` или <strong>${assistantRub(pecom.door_amount)}</strong> с забором и доставкой по городу`:''}.${pecom.packing_amount>0?' В расчёт включена стандартная упаковка.':''}${pecom.delivery_days?` Срок по калькулятору — ${esc(pecom.delivery_days)} дн.`:''}</p>`:''}
  ${compactAvailable?`<p>По фургону на ${esc(compact.tonnage)} т VIP даёт ориентир <strong>${money(rate.amount)}</strong>${compactDate?' по данным от '+esc(compactDate):''}.</p>`:''}
  ${budgets.length?`<p>В открытых заявках CARGO.RUN на этом направлении ${budgets.length===1?'указан бюджет':'бюджеты составляют'} <strong>${assistantRub(min)}${min!==max?' — '+assistantRub(max):''}</strong> с НДС. Это заявки других грузоотправителей.</p>`:''}
  ${pecom?.state==='needs_weight'?'<p>Чтобы посчитать сборную доставку именно для этого груза, нужна масса одного места.</p>':''}
  ${noRate?`<p>VIP не нашёл ставки для фургона на ${esc(compact.tonnage)} т. ${orders?.state==='unavailable'?'Выдачу CARGO.RUN проверить не удалось. ':''}Цену отдельной машины под этот груз нужно запросить у перевозчика.</p>`:''}
  ${!pecAvailable&&!compactAvailable&&!budgets.length&&!noRate
   ?`<p>${shipping?'Открытой сквозной цены с морским участком нет в проверенных источниках.':'Результаты проверки открытых источников — ниже.'}</p>`:''}
  ${item.reply_unavailable?'<small>Модель не успела подготовить пояснение. Результаты источников готовы.</small>':''}
  ${item.market||compact||shipping?`<details><summary>Источники и дата проверки</summary><div class="assistant-details-body">
    ${shipping?.sources?.length?`<section><strong>Морской участок</strong><p>${esc(shipping.note)}</p>${shipping.sources.map(source=>`<div class="assistant-links">
     <button type="button" data-ai-external="${esc(source.url)}">${esc(source.label)} ↗</button><small>${esc(checked(source)||'Не удалось проверить страницу автоматически')}</small></div>`).join('')}</section>`:''}
    ${pecom?`<section><strong>ПЭК</strong><p>${esc(pecom.message)}</p><small>${esc(checked(pecom))}</small><div class="assistant-links"><button type="button" data-ai-external="${esc(pecom.url)}">Калькулятор ПЭК ↗</button></div></section>`:''}
    ${orders?`<section><strong>CARGO.RUN</strong><p>${esc(orders.message)}</p><small>${esc(checked(orders))}</small>
    <div class="assistant-links">${budgets.length?budgets.map(order=>`<button type="button" data-ai-external="${esc(order.url)}">${assistantRub(order.amount)} · ${esc(order.vehicle||'Машина не указана')} · погрузка ${esc(dateFull(order.loading_at))} ↗</button>`).join(''):`<button type="button" data-ai-external="${esc(orders.url)}">Открытые заявки ↗</button>`}</div></section>`:''}
    ${compact?`<section><strong>VIP · ${esc(compactLabel)}</strong><p>${compactAvailable?`${money(rate.amount)} · ${rate.with_vat===false?'без НДС':'с НДС'}${compactDate?' · '+esc(compactDate):''}`:esc(rate?.message||'Нет данных по этому классу машины.')}</p></section>`:''}
   </div></details>`:''}
  ${item.packing_note?`<details><summary>Груз и крепление</summary><p>${esc(item.packing_note)}</p></details>`:''}
  ${assistantFollowUp(item.follow_up)}
 </div>`;
}
function assistantResult(item){
 if(item.state==='deal_ready')return assistantDealFiles(item);
 if(item.state==='welcome')return `<article class="assistant-result assistant-welcome-result"><h3>${esc(item.text)}</h3>
  <div class="assistant-capabilities">${item.capabilities.map(c=>`<div><strong>${esc(c.title)}</strong><p>${esc(c.text)}</p></div>`).join('')}</div>${promptButtons(item.prompts||[])}</article>`;
 if(item.state==='transport-review')return `<article class="assistant-result assistant-dialogue">${assistantResearch(item)}</article>`;
 if(item.state==='transport-dialogue')return `<article class="assistant-result assistant-dialogue"><p>${esc(item.text)}</p>${assistantFollowUp(item.follow_up)}</article>`;
 if(item.state==='work_reply'){
  const prose=esc(item.text).replace(/\*\*([^*\n]+)\*\*/g,'<strong>$1</strong>');
  return `<div class="task-ai-message assistant-work-prose">${prose}</div>`
   +(item.actions?.length?`<div class="assistant-links">${item.actions.map(action=>assistantButton(action)).join('')}</div>`:'');
 }
 if(item.state==='loading-example')return `<article class="assistant-result"><h3>Пример погрузки</h3><p>${esc(item.text)}</p>${item.example?assistantPacking(item.example):''}</article>`;
 if(item.state==='question')return `<p class="task-ai-message">${esc(item.question)}</p>`;
 if(item.state==='overview')return assistantOverview(item);
 if(item.state==='transport')return assistantTransport(item);
 if(item.state==='registry'){
  const card=item.company;
  const status=card.status||(card.active===true?'Действующая':card.active===false?'Недействующая':'');
  return `<article class="assistant-result"><h3>${esc(card.name||'Компания')}</h3><div class="assistant-chips"><span>ИНН <b>${esc(card.inn)}</b></span>${status?`<span>${esc(status)}</span>`:''}</div>
   <dl class="assistant-company-fields">${[['ОГРН',card.ogrn],['Регион',card.region],['Адрес',card.address],['Руководитель',card.director],['Вид деятельности',card.activity],['Источник',card.source]].filter(([,value])=>typeof value==='string'&&value).map(([label,value])=>`<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
   ${item.text?`<small>${esc(item.text)}</small>`:''}<div class="assistant-links">${item.actions.map(action=>assistantButton(action)).join('')}</div></article>`;
 }
 if(item.state==='summary'||item.state==='mail_summary'){
  return `<article class="assistant-result"><h3>${esc(item.company?.name||item.title||'Сводка по клиенту')}</h3>
    ${item.text?`<p>${esc(item.text)}</p>`:''}
    ${item.points.map(point=>`<section><p>${esc(point.text)}</p><div class="assistant-links">${point.sources.map(source=>assistantButton(source,source.label+(source.at?' · '+dateFull(source.at):''))).join('')}</div></section>`).join('')}
    ${item.actions?.length?`<div class="assistant-links">${item.actions.map(action=>assistantButton(action)).join('')}</div>`:''}
    ${item.coverage?`<small>${esc(item.coverage)}</small>`:''}</article>`;
 }
 if(item.state==='created'){
  const due=new Date(item.task.due_at);
  return `<article class="assistant-result"><h3>Задача создана</h3><p>${esc(item.task.title)} · ${taskDateLabelRu.format(due)} в ${taskTimeLabelRu.format(due)} МСК</p>${assistantButton({kind:'task',id:item.task.id,label:'Открыть задачу'})}</article>`;
 }
 if(item.state==='service')return `<article class="assistant-result"><h3>${esc(item.site)}</h3><p>${esc(item.text)}</p>${item.site==='Яндекс Карты'?'<small>Данные открытого маршрута для автомобиля. Для грузового рейса отдельно проверяются ограничения по машине и дорогам.</small>':''}</article>`;
 return `<p class="task-ai-message${item.mine?' mine':''}">${esc(item.text)}</p>`
  +(item.actions?.length?`<div class="assistant-links">${item.actions.map(action=>assistantButton(action)).join('')}</div>`:'')
  +(item.prompts?.length?promptButtons(item.prompts):'');
}
function promptButtons(prompts){
 return `<div class="assistant-links">${prompts.map(p=>`<button type="button" data-ai-prompt="${esc(p.text)}">${esc(p.label)}</button>`).join('')}</div>`;
}
function dealTray(state,id){
 state.dealTrays??=new Map();
 if(!state.dealTrays.has(id))state.dealTrays.set(id,{files:[],pending:false,note:'',questions:[]});
 return state.dealTrays.get(id);
}
function assistantDealFiles(item){
 const id=item.deal.id,tray=dealTray(assistantSession,id);
 const title=item.deal.title||'Рейс № '+item.deal.number;
 return `<article class="assistant-result assistant-dialogue">
  <p><strong>${esc(title)}</strong> создан. ${esc(item.text)}</p>
  <section class="assistant-deal-tray" data-ai-deal="${esc(id)}">
   <button type="button" class="deal-drop" data-ai-deal-pick ${tray.pending?'disabled':''}>Перетащите документы сюда или выберите файлы</button>
   <input type="file" data-ai-deal-input accept=".pdf,.jpg,.jpeg,.png" multiple hidden>
   ${tray.files.length?`<div class="assistant-links">${tray.files.map((file,index)=>`<button type="button" data-ai-deal-remove="${index}" ${tray.pending?'disabled':''}>${esc(file.name)} · ×</button>`).join('')}</div>`:''}
   <div class="assistant-links"><button class="primary" type="button" data-ai-deal-send ${!tray.files.length||tray.pending?'disabled':''}>Отправить ассистенту</button>
   ${assistantButton({kind:'deal',id,label:'Открыть рейс'})}</div>
   <small data-ai-deal-status role="status">${esc(tray.note)}</small>
   ${tray.questions.length?`<ul class="assistant-deal-questions">${tray.questions.map(item=>`<li>${esc(item.name)} · ${esc(item.question||'Уточните вид документа.')}</li>`).join('')}</ul>`:''}
  </section></article>`;
}
function stageDealFiles(state,id,files){
 const tray=dealTray(state,id);
 if(tray.pending)return;
 const indexed=new Map(tray.files.map(file=>[file.name+'|'+file.size+'|'+file.lastModified,file]));
 for(const file of files)indexed.set(file.name+'|'+file.size+'|'+file.lastModified,file);
 tray.files=[...indexed.values()].slice(0,60);tray.note='';
 renderAssistant();
}
async function sendDealFiles(state,id){
 const tray=dealTray(state,id);
 if(!tray.files.length||tray.pending)return;
 tray.pending=true;tray.note='Прикрепляю документы…';renderAssistant();
 try{
  const errors=await window.NexDeal.uploadFiles(id,tray.files,'auto',note=>{
   tray.note=note;
   const label=assistantPage.querySelector('[data-ai-deal="'+CSS.escape(id)+'"] [data-ai-deal-status]');
   if(label&&assistantSession===state)label.textContent=note;
  });
  const updated=await window.NexDeal.read(id);
  const questions=updated.documents.filter(doc=>doc.status!=='filed');
  tray.questions=questions.map(({name,question})=>({name,question}));
  if(!errors.length)tray.files=[];
  tray.note=errors.join(' / ')||(questions.length?'Нужно уточнить вид для '+questions.length+' файлов. Откройте раздел «Документы» в рейсе.':'Документы прикреплены к рейсу.');
 }catch(error){tray.note=error.message}
 finally{tray.pending=false;if(assistantSession===state)renderAssistant()}
}
const initialPrompts=[
 {label:'Мои клиенты и задачи',text:'Расскажи, что у меня по клиентам и задачам'},
 {label:'Найти компанию по ИНН',text:'Найди новую компанию по ИНН'},
 {label:'Поставить задачу',text:'Поставь мне задачу'},
];

function renderAssistant(){
 const state=assistantSession;
 syncAssistantBell();
 if(!state||assistantPage.hidden)return;
 renderAssistantHistory(state);
 $('#assistant-chat-title').textContent=state.title||'Рабочий диалог';
 const question=state.question;
 aiPart('scope').textContent=state.scope?.name||'NexSearch';
 aiPart('send').disabled=state.busy||!state.initialized;
 aiPart('reset').disabled=state.busy||!state.initialized;
 const status=aiPart('status');
 status.textContent=!state.initialized?'Загружаю историю чатов…':state.historyError?'История чатов недоступна. Можно написать новый запрос.':state.enabled===false?'Ассистент на хосте пока не подключён. Черновик можно набрать.':'';
 status.hidden=!status.textContent;
 aiPart('send').textContent=question?'Ответить':'Отправить';
 aiPart('input').placeholder=question?'Напишите ответ':'Спросите о клиенте, задаче или перевозке';
 const area=aiPart('question');area.hidden=!question;
 area.innerHTML=question?`<strong>${esc(question.question)}</strong><div class="assistant-links">${(question.choices||[]).map(item=>`<button type="button" data-assistant-company="${esc(item.id)}" data-assistant-name="${esc(item.name)}">${esc(item.name)}${item.inn?' · '+esc(item.inn):''}</button>`).join('')}</div>`:'';
 const thread=aiPart('thread');
 const chatChanged=thread.dataset.chatId!==state.chatId;
 thread.dataset.chatId=state.chatId;
 const nearBottom=chatChanged||thread.scrollHeight-thread.scrollTop-thread.clientHeight<75;
 const previousTop=thread.scrollTop;
 const opened=chatChanged?[]:[...thread.querySelectorAll('details[open]')].map(details=>{
  const turn=details.closest('[data-ai-entry]');
  return [turn?.dataset.aiEntry,details.querySelector('summary')?.textContent];
 });
 const reviews=new Map(state.log.filter(item=>item.state==='transport-review'&&item.source_turn).map(item=>[item.source_turn,item]));
 const routes=new Set(state.log.filter(item=>item.state==='transport').map(item=>item.turn));
 const content=state.log.map((item,index)=>{
  if((question&&index===state.log.length-1&&item.state==='question')
    ||(item.state==='transport-review'&&routes.has(item.source_turn)))return '';
  const body=item.state==='transport'?assistantTransport(item,reviews.get(item.turn)):assistantResult(item);
  return `<div class="assistant-turn" data-ai-entry="${index}">${body}</div>`;
 }).join('')||`
  <div class="assistant-welcome"><span aria-hidden="true">✦</span><h2>Чем помочь?</h2><p>Спросите о клиенте, проверьте ставку или поручите задачу.</p>${state.enabled?promptButtons(initialPrompts):''}</div>`;
 thread.innerHTML=(state.before?'<button type="button" data-ai-older>Предыдущие сообщения</button>':'')+content;
 for(const [turn,title] of opened){
  const details=[...(thread.querySelector(`[data-ai-entry="${turn}"]`)?.querySelectorAll('details')||[])].find(node=>node.querySelector('summary')?.textContent===title);
  if(details)details.open=true;
 }
 if(state.pendingMessage)thread.insertAdjacentHTML('beforeend',`<div class="assistant-turn">${assistantResult({mine:true,text:state.pendingMessage})}</div>`);
 if(state.error)thread.insertAdjacentHTML('beforeend',`<p class="task-ai-error" role="alert">${esc(state.error)}</p>`);
 if(state.pendingMessage||state.enriching)thread.insertAdjacentHTML('beforeend',`<p class="task-ai-progress">${state.enriching?'Проверяю открытые заявки и калькуляторы…':'Работаю над запросом…'}</p>`);
 thread.scrollTop=nearBottom||state.pendingMessage?thread.scrollHeight:previousTop;
}

function openAssistant(company=null){
 syncAssistant();
 if(company?.id&&!assistantSession.busy)startAssistantChat(assistantSession,{id:company.id,name:company.name});
 if(alerts16.open)alerts16.close();
 if($('#editor').open)closeEditor();
 dialogOpen=false;
 void show('assistant');
}
window.NexAssistantMail=async message=>{
 syncAssistant();
 const state=assistantSession;if(!state)return;
 if(state.busy){notice('Ассистент уже выполняет запрос.');return}
 startAssistantChat(state);
 state.mailMessage=message?.id||null;
 if($('#editor').open)closeEditor();
 await show('assistant');
 if(assistantSession!==state||view!=='assistant')return;
 const input=aiPart('input');
 input.value=message?'Кратко перескажи это письмо и выдели, что нужно сделать.':'Что важного в моих непрочитанных письмах?';
 input.focus();
};
function pushAssistant(state,item){
 state.log.push(item);
}

async function sendAssistant(text,selectedCompany=null){
 const state=assistantSession, message=text.trim();
 if(!state?.initialized||state.busy||!message)return;
 const turn=state.retry?.message===message?state.retry.id:crypto.randomUUID();
 state.retry={id:turn,message};state.busy=true;state.error='';state.pendingMessage=message;aiPart('input').value='';renderAssistant();
 try{
  const result=await api(assistantPath,{method:'POST',body:JSON.stringify({
   chat_id:state.chatId,turn_id:turn,previous_turn:state.turn,message,company_id:state.scope?.id||null,selected_company:selectedCompany,
   mail_message:state.mailMessage,
  })});
  if(assistantSession!==state)return;
  if(!result.state)throw Error('Ассистент отключён на хосте.');
  state.enabled=true;
  state.turn=result.turn;state.retry=null;state.pendingMessage=null;state.mailMessage=null;state.question=result.state==='question'?result:null;
  pushAssistant(state,{mine:true,text:message});
  pushAssistant(state,result);
  if(!state.title)state.title=message.replace(/\s+/g,' ').slice(0,75);
  refreshAssistantHistory(state);
  if(result.state==='summary')state.scope=result.company;
  if(result.state==='created'){
   if(['tasks','today'].includes(view))load(nav).catch(error=>notice(error.message,true));
  }
  if(result.state==='transport'&&(result.read_map||result.review)){
   state.enriching=true;renderAssistant();
   await enrichAssistantTrip(state,result,message);
  }
  if(result.navigate&&result.actions?.[0])await openAssistantSource(result.actions[0].kind,result.actions[0].id);
 }catch(error){
  if(assistantSession!==state)return;
  state.error=error.message;
  if(!aiPart('input').value)aiPart('input').value=message;
  if(error.status===409){await fetchAssistantConversation(state,state.chatId).catch(()=>{});if(assistantSession===state)state.error=error.message}
 }finally{
  if(assistantSession===state){state.busy=false;state.pendingMessage=null;state.enriching=false;renderAssistant();if(view==='assistant')aiPart('input').focus()}
 }
}

async function openAssistantSource(kind,id){
 if(kind==='view'){
  const button=$$('[data-view]').find(b=>b.dataset.view===id&&!b.hidden);
  if(button)button.click();
  return;
 }
 try{
  if(kind==='deal'){await window.NexDeal.open(id);return}
  if(kind==='inn'){await show('search');$('#inn-value16').value=id;$('#inn-value16').focus();return}
  if(kind==='mail')await openMailDialog16(id);
  if(kind==='task')await editTask14(await api('/api/tasks/'+id));
  if(kind==='company'||kind==='history'){
   await openCompany162(id);
   if(kind==='history')$('#company-history162')?.scrollIntoView({block:'start'});
  }
  if(kind==='carrier'){
   const data=await api('/api/carriers');const carrier=data.carriers.find(row=>row.id===id);
   if(carrier)editCarrier(carrier);
  }
 }catch(error){asyncError16(error)}
}

function currentAssistantTrip(button){
 const state=assistantSession;
 const entry=button.closest('[data-ai-entry]');
 return entry?state.log[Number(entry.dataset.aiEntry)]:[...state.log].reverse().find(item=>item.state==='transport');
}
function assistantMap(button,trip){
 if(!trip)return;
 const slot=button.closest('.assistant-result').querySelector('.assistant-map');
 slot.hidden=!slot.hidden;
 button.textContent=slot.hidden?'Показать карту':'Свернуть карту';
 if(slot.hidden||slot.childElementCount)return;
 const coords=trip.vip?.points?.every(p=>Number.isFinite(p?.lat)&&Number.isFinite(p?.lon))&&trip.vip.points.length===2?
  trip.vip.points.map(p=>p.lat+','+p.lon):[trip.origin,trip.destination];
 const url=new URL('https://yandex.ru/map-widget/v1/');
 url.searchParams.set('rtext',coords.join('~'));url.searchParams.set('rtt','auto');
 const frame=document.createElement('iframe');frame.title='Маршрут в Яндекс Картах';
 frame.sandbox='allow-scripts allow-same-origin';frame.loading='lazy';frame.src=url.href;
 const caption=document.createElement('small');caption.textContent='Предпросмотр Яндекс Карт. Грузовые ограничения проверяйте отдельно.';
 slot.append(frame,caption);
}
async function openAssistantService(kind,trip,activate=true){
 if(window.__TAURI__){
  await window.__TAURI__.core.invoke('assistant_service_open',{kind,origin:trip?.origin||null,destination:trip?.destination||null,activate});
 }else{
  const url=new URL(kind==='map'?'https://yandex.ru/maps/':'https://tkblack.ru/calculator/');
  if(kind==='map'&&trip){url.searchParams.set('rtext',trip.origin+'~'+trip.destination);url.searchParams.set('rtt','auto')}
  window.open(url.href,'_blank','noopener');
 }
}
async function readOpenAssistantService(question,chatId){
 const report=await window.__TAURI__.core.invoke('assistant_service_read');
 return api('/api/assistant/service-view',{method:'POST',body:JSON.stringify({...report,question:question.slice(0,400),chat_id:chatId})});
}
async function enrichAssistantTrip(state,result,message){
 const tasks=[];
 const show=answer=>{if(assistantSession===state){pushAssistant(state,answer);renderAssistant()}};
 const fail=error=>{if(assistantSession===state){state.error=error.message||String(error);renderAssistant()}};
 if(result.review)tasks.push(api('/api/assistant/transport-review',{method:'POST',body:JSON.stringify({
  chat_id:state.chatId,turn_id:result.turn,
 })}).then(show).catch(fail));
 if(result.read_map&&window.__TAURI__)tasks.push(openAssistantService('map',result,false)
  .then(()=>readOpenAssistantService('Оцени показанный маршрут, расстояние и время проезда. '+message,state.chatId))
  .then(show).catch(()=>show({state:'reply',text:'Яндекс Карты не вернули маршрут. Его можно открыть вручную из данных по рейсу.'})));
 await Promise.all(tasks);
}

const assistantPack=document.createElement('dialog');
assistantPack.id='assistant-pack-dialog';
assistantPack.setAttribute('aria-labelledby','assistant-pack-title');
assistantPack.innerHTML='<div class="assistant-pack-head"><div><h2 id="assistant-pack-title">Пример погрузки</h2><small id="assistant-pack-note" role="status"></small></div><button type="button" id="assistant-pack-close" aria-label="Закрыть пример">×</button></div><iframe title="Пример погрузки PackOnTruck"></iframe>';
document.body.append(assistantPack);
const assistantPackFrame=assistantPack.querySelector('iframe');
let assistantPackLoad=0;
function closeAssistantPack(){
 ++assistantPackLoad;assistantPackFrame.onload=null;assistantPackFrame.removeAttribute('src');
 assistantPack.close();dialogOpen=$('#editor').open;
}
$('#assistant-pack-close').onclick=closeAssistantPack;
assistantPack.addEventListener('cancel',event=>{event.preventDefault();closeAssistantPack()});
function openAssistantPacking(example){
 if(!example?.cargo||assistantPack.open)return;
 const ticket=++assistantPackLoad;
 const note=$('#assistant-pack-note');
 note.textContent='Загружаю PackOnTruck…';
 assistantPackFrame.onload=()=>{
  if(ticket!==assistantPackLoad||!assistantPack.open)return;
  try{
   const embedded=assistantPackFrame.contentWindow;
   if(typeof embedded.loadAssistantExample!=='function')throw Error('Не удалось загрузить редактор.');
   embedded.loadAssistantExample(example);
   note.textContent=example.cargo.weight_kg==null?'Масса не указана · пример показывает геометрию.':'Расчёт для указанных размеров и массы.';
  }catch(error){note.textContent=error.message}
 };
 assistantPackFrame.src='/pack/?assistant=1&sample='+ticket;
 dialogOpen=true;assistantPack.showModal();
}

assistantPage.onclick=event=>{
 const button=event.target.closest('button');if(!button||!assistantSession)return;
 const state=assistantSession;
 const deal=button.closest('[data-ai-deal]');
 if(deal){
  const id=deal.dataset.aiDeal;
  if(button.hasAttribute('data-ai-deal-pick')){deal.querySelector('[data-ai-deal-input]').click();return}
  if(button.hasAttribute('data-ai-deal-send')){void sendDealFiles(state,id);return}
  if(button.hasAttribute('data-ai-deal-remove')){
   const tray=dealTray(state,id);tray.files.splice(Number(button.dataset.aiDealRemove),1);renderAssistant();return;
  }
 }
 if(button.dataset.aiPrompt)void sendAssistant(button.dataset.aiPrompt);
 else if(button.dataset.assistantKind)void openAssistantSource(button.dataset.assistantKind,button.dataset.assistantId);
 else if(button.dataset.assistantCompany)void sendAssistant(button.dataset.assistantName,button.dataset.assistantCompany);
 else if(button.dataset.assistantChat)void selectAssistantChat(button.dataset.assistantChat);
 else if(button.dataset.assistantDelete)confirmAssistantDelete(button.dataset.assistantDelete);
 else if(button.dataset.aiExternal){
  const url=button.dataset.aiExternal;
  if(window.__TAURI__)window.__TAURI__.core.invoke('open_external',{url}).catch(asyncError16);
  else window.open(url,'_blank','noopener');
 }
 else if(button.hasAttribute('data-ai-older'))void olderAssistantTurns();
 else if(button.hasAttribute('data-ai-answer'))aiPart('input').focus();
 else if(button.hasAttribute('data-ai-map'))assistantMap(button,currentAssistantTrip(button));
 else if(button.hasAttribute('data-ai-packing'))openAssistantPacking(currentAssistantTrip(button)?.example);
 else if(button.dataset.aiService)openAssistantService(button.dataset.aiService,currentAssistantTrip(button)).catch(error=>{
  if(assistantSession===state){state.error=error.message||String(error);renderAssistant()}
 });
};
assistantPage.addEventListener('change',event=>{
 const input=event.target.closest('[data-ai-deal-input]'),deal=input?.closest('[data-ai-deal]');
 if(deal&&assistantSession)stageDealFiles(assistantSession,deal.dataset.aiDeal,[...input.files]);
});
assistantPage.addEventListener('dragover',event=>{
 const tray=event.target.closest('[data-ai-deal]');
 if(tray&&event.dataTransfer.types.includes('Files'))event.preventDefault();
});
assistantPage.addEventListener('drop',event=>{
 const tray=event.target.closest('[data-ai-deal]');
 if(!tray||!assistantSession||!event.dataTransfer.files.length)return;
 event.preventDefault();stageDealFiles(assistantSession,tray.dataset.aiDeal,[...event.dataTransfer.files]);
});
assistantNotice.onclick=()=>openAssistant();
aiPart('form').onsubmit=event=>{event.preventDefault();void sendAssistant(aiPart('input').value)};
aiPart('input').onkeydown=event=>{
 if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();void sendAssistant(event.target.value)}
};
$('#assistant-history-more').onclick=async()=>{
 const state=assistantSession;if(!state||state.busy)return;
 const button=$('#assistant-history-more');button.disabled=true;
 try{await loadAssistantHistory(state,true)}
 catch(error){if(assistantSession===state)state.error=error.message}
 finally{if(assistantSession===state)renderAssistant()}
};
aiPart('reset').onclick=()=>{
 const state=assistantSession;if(!state||state.busy)return;
 startAssistantChat(state);aiPart('input').focus();
};

const editCompanyBeforeAssistant=editCompany;
editCompany=(company,...args)=>{
 editCompanyBeforeAssistant(company,...args);
 if(!company?.id||!$('#editor').open)return;
 const actions=$('#editor-body .company-actions16')||$('#editor .dialog-head');
 if(!actions||actions.querySelector('[data-company-assistant]'))return;
 const button=document.createElement('button');
 button.type='button';button.dataset.companyAssistant='';button.textContent='✦ Ассистент';
 button.onclick=()=>openAssistant(company);actions.prepend(button);
};

const showBeforeAssistant=show;
show=async next=>{
 assistantPage.hidden=next!=='assistant';
 document.body.classList.toggle('assistant-page-active',next==='assistant');
 if(next!=='assistant'){
  const showing=showBeforeAssistant(next);syncAssistant();await showing;return;
 }
 ++nav;view=next;readonly=false;teamPerson=null;workspaceOwner=null;
 window.NexDesktop?.hide();
 document.body.classList.remove('service-layout15');
 document.querySelector('main').scrollTop=0;
 window.scrollTo(0,0);
 for(const id of ['data-view','pack-view','external-view','team-view','history-view','job','search-controls','operations-view','preset-bar','fleet-filters15','mail-view16','inn-search16','notice'])if($('#'+id))$('#'+id).hidden=true;
 $$('.sidebar [data-view]').forEach(b=>b.classList.toggle('active',b===assistantTab));
 $('#page-title').textContent=$('#page-heading').textContent=names[next];
 $('#page-kicker').textContent='';
 $('#page-meta').textContent='';
 activity('view.assistant');
 syncAssistant();renderAssistant();
 const state=assistantSession;
 if(state?.initialized&&!state.busy&&(state.enabled!==true||state.historyError))refreshAssistantHistory(state);
};

const loadBeforeAssistant=load;
load=async(...args)=>{if(view!=='assistant')return loadBeforeAssistant(...args)};
const signOutBeforeAssistant=signOut;
signOut=async(...args)=>{
 if(assistantPack.open)closeAssistantPack();
 if(assistantDeleteDialog.open)assistantDeleteDialog.close('cancel');
 assistantSession=null;assistantBellUnread=0;assistantPage.hidden=true;
 aiPart('input').value='';aiPart('thread').replaceChildren();aiPart('question').replaceChildren();syncAssistantBell();
 return signOutBeforeAssistant(...args);
};
