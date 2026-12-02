/* Orders, tasks and dated rate comparisons share the existing authenticated bridge. */
Object.assign(names,{today:'Сегодня',orders:'Заявки и рейсы',tasks:'Задачи'});
Object.assign(actionNames,{'order.create':'Создана заявка','order.update':'Изменена заявка','order.plan':'Прикреплён план погрузки','order.quote':'Добавлена ставка по заявке','call.create':'Записан звонок','task.create':'Создана задача','task.update':'Изменена задача','carrier.fleet':'Изменён автопарк','carrier.feedback':'Записан опыт работы','employee.approval':'Подтверждён доступ сотрудника'});
const orderStates={new:'Новая',costing:'Расчёт',offer:'Предложение',agreed:'Согласована',loading:'Погрузка',on_route:'В пути',done:'Завершена',cancelled:'Отменена'};
const vehicleKinds={tent:'Тент',refrigerator:'Рефрижератор',flatbed:'Бортовой',lowbed:'Трал',van:'Фургон',container:'Контейнеровоз'};
let orderRows=[],taskRows=[],pushStream=null,pushRefresh=null,approvalPoll=null,pendingProfile=null;
let workspaceOwner=null,selectedOrder=null;
window.NexOrderContext=null;
const dateFull=v=>v?new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'Дата не указана';
const dateField=v=>{if(!v)return '';const d=new Date(v);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)};
const readDate=id=>$(id).value?new Date($(id).value).toISOString():null;
const val=id=>$(id).value;
const num=id=>val(id)===''?null:+val(id);
const options=(map,current,empty='')=>(empty?`<option value="">${esc(empty)}</option>`:'')+Object.entries(map).map(([k,v])=>`<option value="${k}" ${k===current?'selected':''}>${esc(v)}</option>`).join('');
const freshChip=f=>`<span class="freshness ${esc(f?.state||'undated')}">${esc(f?.label||'Дата не указана')}</span>`;
const field=(id,label,value='',type='text',extra='')=>`<label>${label}<input id="${id}" type="${type}" value="${esc(value??'')}" ${extra}></label>`;
const vatSelect=(id,current='unknown')=>`<label>Условия НДС<select id="${id}">${options({unknown:'Не определены',without:'Без НДС',included:'НДС включён'},current)}</select></label>`;
const extraSection=document.createElement('section');extraSection.id='operations-view';extraSection.hidden=true;document.querySelector('main').append(extraSection);
const navRoot=document.querySelector('.sidebar nav');
for(const [key,icon] of [['tasks','✓'],['today','◉']]){const b=document.createElement('button');b.dataset.view=key;b.innerHTML=`<span>${icon}</span>${names[key]}`;b.onclick=()=>{workspaceOwner=null;readonly=false;show(key)};navRoot.prepend(b)}
const baseShow=show,baseLoad=load,baseMeta=meta,baseEnter=enter,baseSignOut=signOut,baseCompany=editCompany,baseCarrier=editCarrier,baseTeam=loadTeam;
show=async next=>{
 if(next==='orders')next='today';
 extraSection.hidden=true;if($('#preset-bar'))$('#preset-bar').hidden=next!=='search';
 if(!['today','orders','tasks'].includes(next)){await baseShow(next);if(next==='search')await drawPresets();return}
 const ticket=++nav;view=next;window.NexDesktop?.hide();$('#notice').hidden=true;
 for(const id of ['data-view','pack-view','external-view','team-view','history-view','job','search-controls'])$('#'+id).hidden=true;
 extraSection.hidden=false;$$('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===next));
 $('#page-title').textContent=$('#page-heading').textContent=names[next];$('#page-kicker').textContent=next==='today'?'РАБОЧИЙ ДЕНЬ':'ПЕРЕВОЗКИ';
 activity('view.'+next);await loadOperations(ticket);
};
load=async ticket=>['today','orders','tasks'].includes(view)?loadOperations(ticket??nav):baseLoad(ticket);
meta=()=>{baseMeta();if(['today','orders','tasks'].includes(view))$('#page-meta').textContent=workspaceOwner?'Рабочая база сотрудника · просмотр':view==='today'?'Задачи на сегодня и следующие действия':view==='orders'?'Клиент, перевозчик, ставки и погрузка в одной заявке':'Сроки и результаты ваших задач'};
async function loadOperations(ticket=nav){
 const owner=workspaceOwner?'?employee_id='+workspaceOwner:'';
 if(view==='today'){
  const data=await api('/api/today'+owner);if(ticket!==nav)return;
  taskRows=data.tasks;orderRows=[];
  renderTodayTasks(data);
 }else if(view==='orders'){
  const data=await api('/api/orders'+owner);if(ticket!==nav)return;orderRows=data.orders;
  extraSection.innerHTML=`<div class="toolbar"><input id="order-search" type="search" placeholder="Номер, клиент, маршрут"><select id="order-status">${options(orderStates,'','Все статусы')}</select><span class="grow"></span><button id="order-new" class="primary">+ Заявка</button></div><div class="panel table-scroll"><table><thead><tr><th>Заявка / клиент</th><th>Маршрут / дата</th><th>Груз / автомобиль</th><th>Статус</th><th>Цены / маржа</th></tr></thead><tbody id="order-table"></tbody></table></div>`;
  $('#order-new').hidden=!!workspaceOwner;$('#order-new').onclick=()=>editOrder14();$('#order-search').oninput=$('#order-status').onchange=drawOrders;drawOrders();
 }else{
  const data=await api('/api/tasks'+owner);if(ticket!==nav)return;taskRows=data.tasks;
  if(typeof renderTaskWorkspace==='function')renderTaskWorkspace(extraSection);
  else {
   extraSection.innerHTML=`<div class="toolbar"><select id="task-filter"><option value="open">Открытые</option><option value="done">Выполненные</option><option value="all">Все задачи</option></select><span class="grow"></span><button id="task-new" class="primary">+ Задача</button></div><div id="task-list" class="panel"></div>`;
   $('#task-new').hidden=!!workspaceOwner;$('#task-new').onclick=()=>editTask14();$('#task-filter').onchange=drawTasks;drawTasks();
  }
 }
 meta();bindOperationCards();
}

let activeTodayTaskTab='today';

function renderTodayTasks(data){
 const labels={today:'Сегодня',overdue:'Просрочено'};
 const groups={today:[],overdue:[]};
 const now=Date.parse(data.server_time);
 for(const task of data.tasks){
  if(task.status!=='open')continue;
  groups[Date.parse(task.due_at)<now?'overdue':'today'].push(task);
 }

 if(!$('#today-tasks-card')){
  extraSection.innerHTML=`<div class="today-layout">
   <div class="today-brief-slot"></div>
   <aside class="today-side" aria-label="Задачи рабочего дня">
    <section id="today-tasks-card" class="panel today-tasks-card" aria-label="Задачи">
     <div class="today-tasks-header">
      <div class="today-task-tabs" role="tablist" aria-label="Срок задач">
       ${Object.entries(labels).map(([key,label])=>`<button type="button" id="today-tab-${key}" role="tab" aria-controls="today-panel-${key}" data-task-period="${key}">${label}<span></span></button>`).join('')}
      </div>
      <button type="button" id="today-new-task" title="Создать задачу" aria-label="Создать задачу">+</button>
     </div>
     ${Object.keys(labels).map(key=>`<div id="today-panel-${key}" class="today-task-list" role="tabpanel" aria-labelledby="today-tab-${key}" hidden></div>`).join('')}
    </section>
   </aside>
  </div>`;
  const tabs=$$('.today-task-tabs [role=tab]');
  const select=key=>{
   activeTodayTaskTab=key;
   $('#today-tasks-card').dataset.activePeriod=key;
   for(const tab of tabs){
    const selected=tab.dataset.taskPeriod===key;
    tab.setAttribute('aria-selected',String(selected));
    tab.tabIndex=selected?0:-1;
    $('#'+tab.getAttribute('aria-controls')).hidden=!selected;
   }
  };
  for(const tab of tabs){
   tab.onclick=()=>select(tab.dataset.taskPeriod);
   tab.onkeydown=event=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
    event.preventDefault();
    const target=event.key==='Home'?tabs[0]:event.key==='End'?tabs[1]:tabs.find(other=>other!==tab);
    select(target.dataset.taskPeriod);
    target.focus();
   };
  }
  select(activeTodayTaskTab);
  $('#today-new-task').onclick=()=>editTask14();
 }

 if(typeof mountTodayBrief==='function')mountTodayBrief(extraSection.querySelector('.today-brief-slot'),data.brief);
 $('#today-new-task').hidden=!!workspaceOwner;
 for(const [key,tasks] of Object.entries(groups)){
  const count=$(`#today-tab-${key} span`);
  count.textContent=tasks.length;
  const panel=$(`#today-panel-${key}`);
  const content=tasks.map(task=>`<button type="button" class="today-task-row" data-task="${esc(task.id)}">
   <strong>${esc(task.title)}</strong>
   <small>${esc(task.company_name?`${task.company_name} · `:'')}${dateFull(task.due_at)}</small>
  </button>`).join('')||`<p class="today-task-empty">${key==='today'?'На сегодня задач нет':'Нет просроченных задач'}</p>`;
  // Keep focus and scroll on background refreshes when the list is unchanged.
  if(panel.taskMarkup!==content){
   panel.innerHTML=content;
   panel.taskMarkup=content;
  }
 }
}

function taskCard(t){const late=t.status==='open'&&new Date(t.due_at)<new Date();return `<button class="task-card ${late?'overdue':''}" data-task="${t.id}"><span class="task-mark">${t.status==='done'?'✓':t.priority==='high'?'!':'○'}</span><div><strong>${esc(t.title)}</strong><small>${esc(t.company_name||'')} · ${dateFull(t.due_at)}</small><p>${esc(t.description)}</p></div><span class="badge ${late?'refused':t.status==='done'?'taken':'new'}">${late?'Просрочено':t.status==='done'?'Выполнено':'Запланировано'}</span></button>`}
function bindOperationCards(){$$('[data-task]').forEach(b=>b.onclick=()=>editTask14(taskRows.find(t=>t.id===b.dataset.task)));$$('[data-order]').forEach(b=>b.onclick=()=>openOrder14(b.dataset.order))}
function drawTasks(){const kind=$('#task-filter').value;$('#task-list').innerHTML=taskRows.filter(t=>kind==='all'||t.status===kind).map(taskCard).join('')||'<div class="empty">Задач пока нет</div>';bindOperationCards()}
function drawOrders(){const q=$('#order-search').value.toLowerCase(),status=$('#order-status').value;const list=orderRows.filter(o=>(!status||o.status===status)&&[o.number,o.title,o.company_name,o.origin,o.destination].join(' ').toLowerCase().includes(q));$('#order-table').innerHTML=list.map(o=>`<tr data-order="${o.id}"><td><strong class="name">№${o.number} · ${esc(o.title)}</strong><small class="meta">${esc(o.company_name)}</small></td><td>${esc(o.origin)} → ${esc(o.destination)}<small class="meta">${o.pickup_at?dateFull(o.pickup_at):'Дата погрузки не задана'}</small></td><td>${esc(o.cargo.map(c=>c.name).join(', '))}<small class="meta">${vehicleKinds[o.vehicle_type]||'Машина не выбрана'} · ${o.cargo.reduce((s,c)=>s+c.weight*c.qty,0).toLocaleString('ru-RU')} кг</small></td><td><span class="order-state ${o.status}">${orderStates[o.status]}</span></td><td>${o.client_price==null?'Цена не задана':money(o.client_price)}<small class="meta">${o.margin.available?'Маржа '+money(o.margin.margin_rub):'Маржа: условия не определены'}</small></td></tr>`).join('')||'<tr><td colspan="5" class="empty">Создайте первую заявку из карточки клиента</td></tr>';bindOperationCards()}
async function myCompanies(){return (await api('/api/leads')).companies.filter(c=>c.employee_id===user.id)}
function companyOptions(companies,id){return '<option value="">Без привязки</option>'+companies.map(c=>`<option value="${c.id}" ${c.id===id?'selected':''}>${esc(c.name)}</option>`).join('')}
async function editTask14(task={}){const companies=await myCompanies(),canEdit=!workspaceOwner;if(task.company_id&&!companies.some(c=>c.id===task.company_id)){const lead=rows.find(c=>c.id===task.company_id);if(lead)companies.push(lead)}openEditor(task.id?'Задача':'Новая задача',`${field('task-title','Следующее действие',task.title||'','text','required maxlength="300"')}<label>Клиент<select id="task-company">${companyOptions(companies,task.company_id)}</select></label><div class="form-grid">${field('task-due','Когда',dateField(task.due_at||new Date(Date.now()+3600000)),'datetime-local','required')}<label>Приоритет<select id="task-priority">${options({normal:'Обычный',high:'Высокий'},task.priority||'normal')}</select></label></div><label>Статус<select id="task-status">${options({open:'Открыта',done:'Выполнена',cancelled:'Отменена'},task.status||'open')}</select></label><label>Описание<textarea id="task-description">${esc(task.description)}</textarea></label>`,canEdit?()=>api('/api/tasks'+(task.id?'/'+task.id:''),{method:task.id?'PUT':'POST',body:JSON.stringify({company_id:val('#task-company')||null,order_id:task.order_id||null,title:val('#task-title'),description:val('#task-description'),due_at:readDate('#task-due'),status:val('#task-status'),priority:val('#task-priority'),...(task.id?{revision:task.revision}:{})})}):null)}
function cargoRowHtml(c={},i=0){return `<tr data-cargo-row><td><input class="cg-name" value="${esc(c.name||'Груз')}" required></td>${[['L',c.L||1200],['W',c.W||800],['H',c.H||1500],['weight',c.weight??500],['qty',c.qty||1],['stop',c.stop||1]].map(([k,v])=>`<td><input class="cg-${k}" type="number" min="${k==='weight'?0:1}" value="${v}" required></td>`).join('')}<td><input class="cg-rotate" type="checkbox" ${c.rotatable!==false?'checked':''}></td><td><button type="button" class="cargo-delete">×</button></td></tr>`}
function bindCargoRows(){$$('.cargo-delete').forEach(b=>b.onclick=()=>b.closest('tr').remove())}
function readOrderCargo(){return $$('[data-cargo-row]').map(tr=>({name:tr.querySelector('.cg-name').value,...Object.fromEntries(['L','W','H','weight','qty','stop'].map(k=>[k,+tr.querySelector('.cg-'+k).value])),rotatable:tr.querySelector('.cg-rotate').checked,vertical_rotation:false,tiers:1,group:''}))}
async function editOrder14(order={},company=null){
 const companies=await myCompanies();const carriersList=(await api('/api/carriers')).carriers;const owner=order.employee_id&&order.employee_id!==user.id;
 let html=`<div class="form-grid"><label>Клиент<select id="o-company" required><option value="">Выберите клиента</option>${companies.map(c=>`<option value="${c.id}" ${c.id===(order.company_id||company?.id)?'selected':''}>${esc(c.name)}</option>`).join('')}</select></label>${field('o-title','Название заявки',order.title||'','text','required')}</div><div class="form-grid">${field('o-from','Откуда',order.origin||company?.origin||'','text','required')}${field('o-to','Куда',order.destination||company?.destination||'','text','required')}</div><div class="form-grid">${field('o-pickup','Погрузка',dateField(order.pickup_at),'datetime-local')}${field('o-delivery','Выгрузка',dateField(order.delivery_at),'datetime-local')}</div><div class="form-grid"><label>Статус<select id="o-status">${options(orderStates,order.status||'new')}</select></label><label>Тип автомобиля<select id="o-vehicle">${options(vehicleKinds,order.vehicle_type||'','Не выбран')}</select></label></div><h3>Груз · размеры в мм, масса одного места в кг</h3><div class="cargo-editor-scroll"><table class="cargo-editor"><thead><tr><th>Название</th><th>Д</th><th>Ш</th><th>В</th><th>кг</th><th>шт.</th><th>Выгрузка №</th><th>Поворот</th><th></th></tr></thead><tbody id="order-cargo">${(order.cargo?.length?order.cargo:[{}]).map(cargoRowHtml).join('')}</tbody></table></div><button type="button" id="cargo-add">+ Позиция</button><h3>Цены и расходы</h3><label>Перевозчик<select id="o-carrier"><option value="">Не выбран</option>${carriersList.map(c=>`<option value="${c.id}" ${c.id===order.carrier_id?'selected':''}>${esc(c.name)}</option>`).join('')}</select></label><div class="price-columns"><div>${field('o-customer','Цена клиенту, ₽',order.client_price,'number','min="0"')}${vatSelect('o-customer-vat',order.client_vat)}${field('o-customer-vat-rate','Ставка НДС, %',order.client_vat_rate,'number','min="0" max="100"')}</div><div>${field('o-supplier','Цена перевозчика, ₽',order.carrier_price,'number','min="0"')}${vatSelect('o-supplier-vat',order.carrier_vat)}${field('o-supplier-vat-rate','Ставка НДС, %',order.carrier_vat_rate,'number','min="0" max="100"')}</div></div><div id="order-costs">${(order.costs||[]).map(costHtml).join('')}</div><button type="button" id="cost-add">+ Расход</button><label>Примечание<textarea id="o-notes">${esc(order.notes)}</textarea></label>`;
 openEditor(order.id?'Заявка №'+order.number:'Новая заявка',html,owner?null:async()=>{
  const body={company_id:val('#o-company'),title:val('#o-title'),origin:val('#o-from'),destination:val('#o-to'),pickup_at:readDate('#o-pickup'),delivery_at:readDate('#o-delivery'),status:val('#o-status'),vehicle_type:val('#o-vehicle'),cargo:readOrderCargo(),notes:val('#o-notes'),carrier_id:val('#o-carrier')||null,client_price:num('#o-customer'),carrier_price:num('#o-supplier'),client_vat:val('#o-customer-vat'),carrier_vat:val('#o-supplier-vat'),client_vat_rate:num('#o-customer-vat-rate'),carrier_vat_rate:num('#o-supplier-vat-rate'),costs:$$('[data-cost]').map(e=>({name:e.querySelector('.cost-name').value,amount:+e.querySelector('.cost-amount').value,vat:e.querySelector('.cost-vat').value,vat_rate:e.querySelector('.cost-rate').value===''?null:+e.querySelector('.cost-rate').value})),...(order.id?{revision:order.revision}:{})};
  await api('/api/orders'+(order.id?'/'+order.id:''),{method:order.id?'PUT':'POST',body:JSON.stringify(body)});
 });$('#editor').classList.add('wide');$('#cargo-add').onclick=()=>{$('#order-cargo').insertAdjacentHTML('beforeend',cargoRowHtml());bindCargoRows()};bindCargoRows();$('#cost-add').onclick=()=>{$('#order-costs').insertAdjacentHTML('beforeend',costHtml({}));bindCosts()};bindCosts();
}
function costHtml(c){return `<div class="cost-row" data-cost><input class="cost-name" placeholder="Название расхода" required value="${esc(c.name)}"><input class="cost-amount" type="number" min="0" required value="${c.amount??''}" placeholder="₽"><select class="cost-vat">${options({unknown:'НДС не определён',without:'Без НДС',included:'НДС включён'},c.vat||'unknown')}</select><input class="cost-rate" type="number" min="0" max="100" value="${c.vat_rate??''}" placeholder="НДС %"><button type="button" class="cost-remove">×</button></div>`}
function bindCosts(){$$('.cost-remove').forEach(b=>b.onclick=()=>b.closest('[data-cost]').remove())}
async function openOrder14(ident){
 const order=await api('/api/orders/'+ident);selectedOrder=order;activity('order.view',ident);
 const weight=order.cargo.reduce((s,c)=>s+c.weight*c.qty,0);
 openEditor('Заявка №'+order.number,`<div class="order-summary"><span class="order-state ${order.status}">${orderStates[order.status]}</span><h2>${esc(order.title)}</h2><p>${esc(order.origin)} → ${esc(order.destination)}</p><small>Погрузка: ${order.pickup_at?dateFull(order.pickup_at):'Не задана'} · ${vehicleKinds[order.vehicle_type]||'Машина не выбрана'} · ${weight.toLocaleString('ru-RU')} кг</small></div><div class="finance-grid"><div>Клиент<strong>${money(order.client_price)}</strong><small>${order.client_vat==='without'?'Без НДС':order.client_vat==='included'?'НДС включён':'Условия НДС не определены'}</small></div><div>Перевозчик<strong>${money(order.carrier_price)}</strong></div><div>Маржа<strong>${order.margin.available?money(order.margin.margin_rub):'Не рассчитана'}</strong><small>${esc(order.margin.message||order.margin.basis)}</small></div></div><div class="order-actions"><button id="order-edit">Изменить</button><button id="order-quotes">Сравнить ставки</button><button id="order-carriers">Подобрать перевозчика</button><button id="order-pack" class="primary">Схема погрузки ↗</button></div><h3>Груз</h3>${order.cargo.map(c=>detail(c.name,`${c.qty} шт. · ${c.L}×${c.W}×${c.H} мм · ${c.weight} кг/место · выгрузка №${c.stop}`)).join('')}${detail('Описание',order.notes)}`,null);
 $('#editor').classList.add('wide');$('#order-edit').hidden=order.employee_id!==user.id;$('#order-edit').onclick=()=>editOrder14(order);$('#order-quotes').onclick=()=>showOrderQuotes(order);$('#order-carriers').onclick=()=>showCarrierMatches(order);$('#order-pack').onclick=()=>launchPacking(order);
}
async function showOrderQuotes(order){const data=await api('/api/orders/'+order.id+'/quotes');openEditor('Ставки · заявка №'+order.number,`<p class="muted">${esc(order.origin)} → ${esc(order.destination)} · ${vehicleKinds[order.vehicle_type]||'Тип автомобиля не задан'}. Для сравнения учитываются дата, тип машины и НДС.</p><button type="button" id="offer-add" class="primary">+ Предложение</button><div class="offer-list">${data.quotes.map(q=>`<article class="offer-card"><div><strong>${money(q.amount_rub)}</strong>${freshChip(q.freshness)}</div><p>${esc(q.carrier_name||q.source)} · ${vehicleKinds[q.vehicle_type]} · ${q.vat==='without'?'Без НДС':q.vat==='included'?'НДС включён'+(q.vat_rate!=null?' '+q.vat_rate+'%':''):'Условия НДС не определены'}</p><small><b>Дата ставки:</b> ${dateFull(q.as_of)}<br>Срок действия: ${q.valid_until?dateFull(q.valid_until):'Не указан'}<br>Источник: ${esc(q.source)}${q.source_url?` · <a href="${esc(safe(q.source_url))}" target="_blank" rel="noreferrer">Открыть ↗</a>`:''}</small>${!q.comparable?`<p class="comparison-warning">${q.reasons.map(esc).join(' · ')}</p>`:'<p class="comparison-ok">Можно сравнивать с этой заявкой</p>'}${detail('Комментарий',q.description)}</article>`).join('')||'<div class="empty">Подтверждённых предложений пока нет. Внешние калькуляторы доступны в разделе ставок.</div>'}</div>`,null);$('#editor').classList.add('wide');$('#offer-add').hidden=order.employee_id!==user.id;$('#offer-add').onclick=()=>editOffer(order)}
async function editOffer(order){const list=(await api('/api/carriers')).carriers;openEditor('Предложение по заявке №'+order.number,`<label>Перевозчик<select id="offer-carrier"><option value="">Без привязки</option>${list.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label><div class="form-grid">${field('offer-amount','Цена за рейс, ₽','','number','required min="0"')}<label>Тип автомобиля<select id="offer-vehicle">${options(vehicleKinds,order.vehicle_type||'tent')}</select></label></div><div class="form-grid">${vatSelect('offer-vat','unknown')}${field('offer-vat-rate','Процент НДС','','number','min="0" max="100"')}</div><div class="form-grid">${field('offer-date','Дата ставки у источника',dateField(new Date()),'datetime-local','required')}${field('offer-until','Действует до','','datetime-local')}</div>${field('offer-source','Источник','Перевозчик','text','required')}${field('offer-url','Ссылка на источник','','url')}<label>Описание<textarea id="offer-note"></textarea></label>`,()=>api('/api/orders/'+order.id+'/quotes',{method:'POST',body:JSON.stringify({carrier_id:val('#offer-carrier')||null,amount_rub:num('#offer-amount'),vehicle_type:val('#offer-vehicle'),vat:val('#offer-vat'),vat_rate:num('#offer-vat-rate'),as_of:readDate('#offer-date'),valid_until:readDate('#offer-until'),source:val('#offer-source'),source_url:val('#offer-url'),description:val('#offer-note')})}))}
async function showCarrierMatches(order){const data=await api('/api/orders/'+order.id+'/carriers');openEditor('Перевозчики · заявка №'+order.number,`<p class="muted">${esc(data.message)}</p>${data.carriers.map(c=>`<article class="carrier-match"><strong>${esc(c.name)}</strong><span class="badge ${c.route_match?'taken':'new'}">${c.route_match?'Направление найдено в описании':'Маршрут уточнить'}</span><p>${esc(c.contacts)}</p>${c.vehicle_matches.map(v=>`<div class="fleet-match ${v.fits?'fits':''}"><b>${esc(v.name)} · ${vehicleKinds[v.kind]}</b><small>${v.length_mm}×${v.width_mm}×${v.height_mm} мм · ${v.payload_kg} кг</small><p>${v.fits?'Габариты отдельных мест и масса подходят':v.reasons.map(esc).join(' · ')}</p></div>`).join('')||'<p class="muted">Автопарк ещё не заполнен</p>'}${c.own_feedback?`<small>Ваш опыт: ${(+c.own_feedback.rating).toFixed(1)} / 5 · ${c.own_feedback.count} оценок</small>`:''}<button type="button" data-fleet="${c.id}">Автопарк и опыт</button></article>`).join('')||'<div class="empty">Добавьте перевозчиков в общую базу</div>'}`,null);$('#editor').classList.add('wide');$$('[data-fleet]').forEach(b=>b.onclick=()=>editFleet(data.carriers.find(c=>c.id===b.dataset.fleet)))}
async function launchPacking(order){closeEditor();window.NexOrderContext=order;await show('pack');const frame=$('#pack-frame');const send=()=>frame.contentWindow.postMessage({type:'nexsearch:order',order:{...order,readonly:order.employee_id!==user.id}},location.origin);if(frame.contentDocument?.readyState==='complete'&&frame.contentWindow?.loadShipmentOrder)send();else frame.addEventListener('load',send,{once:true})}
editCompany=c=>{baseCompany(c);if(!c)return;$('#editor-body').insertAdjacentHTML('beforeend',`<div class="client-operations"><button type="button" id="client-calls">История звонков</button><button type="button" id="client-contacts">Контактные лица</button>${!readonly&&c.employee_id===user.id?'<button type="button" id="client-new-call">+ Звонок</button>':''}</div>`);$('#client-calls').onclick=()=>showCalls(c);$('#client-contacts').onclick=()=>showContacts(c);if($('#client-new-call'))$('#client-new-call').onclick=()=>newCall(c);if($('#client-order-new'))$('#client-order-new').onclick=()=>editOrder14({},c)};
async function showCalls(c){const data=await api('/api/calls?company_id='+c.id+(readonly&&teamPerson?'&employee_id='+teamPerson.id:''));openEditor('История звонков · '+c.name,data.calls.map(call=>`<article class="call-entry"><small>${dateFull(call.called_at)}</small><h3>${esc(call.result)}</h3><p>${esc(call.contact_name)} ${esc(call.phone)}</p><p>${esc(call.description)}</p>${call.next_contact_at?`<small>Следующий контакт: ${dateFull(call.next_contact_at)}</small>`:''}</article>`).join('')||'<div class="empty">Записей пока нет</div>',null)}
function newCall(c){openEditor('Новый звонок · '+c.name,`<div class="form-grid">${field('call-name','Контактное лицо')}${field('call-phone','Телефон',(c.phones||[])[0]||'')}</div>${field('call-result','Результат','','text','required')}${field('call-time','Дата звонка',dateField(new Date()),'datetime-local','required')}<label>Описание<textarea id="call-description"></textarea></label>${field('call-next','Когда связаться снова','','datetime-local')}<p class="muted">Следующая дата создаст задачу. Предыдущие записи звонков сохраняются.</p>`,()=>api('/api/calls',{method:'POST',body:JSON.stringify({company_id:c.id,contact_name:val('#call-name'),phone:val('#call-phone'),result:val('#call-result'),description:val('#call-description'),called_at:readDate('#call-time'),next_contact_at:readDate('#call-next')})}))}
async function showContacts(c){const data=await api('/api/contacts?company_id='+c.id);openEditor('Контакты · '+c.name,`${!readonly&&c.employee_id===user.id?'<button type="button" id="contact-add">+ Контакт</button>':''}${data.contacts.map(p=>`<article class="call-entry"><h3>${esc(p.name)}</h3><p>${esc(p.position)}</p><p>${esc(p.phones)} · ${esc(p.email)}</p><p>${esc(p.description)}</p></article>`).join('')||'<div class="empty">Контактных лиц пока нет</div>'}`,null);if($('#contact-add'))$('#contact-add').onclick=()=>{openEditor('Контактное лицо',`${field('contact-name','Имя','','text','required')}${field('contact-position','Должность')}${field('contact-phones','Телефоны')}${field('contact-email','Почта','','email')}<label>Описание<textarea id="contact-note"></textarea></label>`,()=>api('/api/contacts',{method:'POST',body:JSON.stringify({company_id:c.id,name:val('#contact-name'),position:val('#contact-position'),phones:val('#contact-phones'),email:val('#contact-email'),description:val('#contact-note')})}))}}
editCarrier=c=>{baseCarrier(c);if(c?.id){$('#editor-body').insertAdjacentHTML('beforeend','<button type="button" id="carrier-fleet-open">Автопарк и опыт работы</button>');$('#carrier-fleet-open').onclick=()=>editFleet(c)}};
function fleetRow(v={}){return `<div class="fleet-row" data-vehicle>${field('','Название',v.name||'','text').replace('id=""','class="fleet-name"')}<label>Тип<select class="fleet-kind">${options(vehicleKinds,v.kind||'tent')}</select></label>${[['length_mm','Длина, мм',v.length_mm],['width_mm','Ширина, мм',v.width_mm],['height_mm','Высота, мм',v.height_mm],['payload_kg','Грузоподъёмность, кг',v.payload_kg]].map(([k,label,value])=>`<label>${label}<input class="fleet-${k}" type="number" min="1" required value="${value??''}"></label>`).join('')}<label>Примечания<input class="fleet-notes" value="${esc(v.notes)}"></label><button type="button" class="fleet-remove">Убрать</button></div>`}
function bindFleet(){$$('.fleet-remove').forEach(b=>b.onclick=()=>b.closest('[data-vehicle]').remove())}
function editFleet(carrier){openEditor('Автопарк · '+carrier.name,`<label>Регионы работы<textarea id="fleet-regions">${esc(carrier.regions)}</textarea></label><div id="fleet-vehicles">${(carrier.vehicles||[]).map(fleetRow).join('')}</div><button type="button" id="fleet-add">+ Автомобиль</button><h3>Ваш опыт работы</h3><label>Оценка<select id="feedback-rating">${[5,4,3,2,1].map(n=>`<option>${n}</option>`).join('')}</select></label><label>Описание<textarea id="feedback-note"></textarea></label><button type="button" id="feedback-save">Записать опыт</button>`,()=>api('/api/carriers/'+carrier.id+'/fleet',{method:'PUT',body:JSON.stringify({revision:carrier.revision,regions:val('#fleet-regions'),vehicles:$$('[data-vehicle]').map(e=>({name:e.querySelector('.fleet-name').value,kind:e.querySelector('.fleet-kind').value,...Object.fromEntries(['length_mm','width_mm','height_mm','payload_kg'].map(k=>[k,+e.querySelector('.fleet-'+k).value])),notes:e.querySelector('.fleet-notes').value}))})}));$('#editor').classList.add('wide');$('#fleet-add').onclick=()=>{$('#fleet-vehicles').insertAdjacentHTML('beforeend',fleetRow());bindFleet()};bindFleet();$('#feedback-save').onclick=async()=>{try{await api('/api/carriers/feedback',{method:'POST',body:JSON.stringify({carrier_id:carrier.id,rating:+val('#feedback-rating'),description:val('#feedback-note')})});notice('Опыт работы записан');$('#feedback-note').value=''}catch(e){$('#editor-error').textContent=e.message}}}
loadTeam=async()=>{await baseTeam();const data=await api('/api/admin/employees');for(const p of data.employees){const card=$$('[data-employee]').find(e=>e.dataset.employee===p.id)||$$('.team-card').find(e=>e.textContent.includes(p.login));if(card){const actions=card.querySelector('.team-actions');for(const [label,section] of [['Задачи','tasks']]){const b=document.createElement('button');b.textContent=label;b.onclick=()=>{workspaceOwner=p.id;readonly=true;show(section)};actions?.append(b)}}if(card&&!p.approved&&user.role==='director'){const button=document.createElement('button');button.className='primary';button.textContent='Подтвердить регистрацию';button.onclick=async()=>{try{await api('/api/admin/employees/'+p.id+'/approval',{method:'PATCH',body:'{"approved":true}'});await loadTeam()}catch(e){notice(e.message,true)}};card.append(button)}}};
async function drawPresets(){let bar=$('#preset-bar');if(!bar){bar=document.createElement('div');bar.id='preset-bar';bar.className='preset-bar';$('#data-view').prepend(bar)}bar.hidden=view!=='search';const data=await api('/api/search/presets');bar.innerHTML=`<span>Критерии:</span>${data.presets.map(p=>`<button data-preset="${p.id}">${esc(p.name)}</button>`).join('')}<button id="preset-save">+ Сохранить набор</button>`;$$('[data-preset]').forEach(b=>b.onclick=async()=>{criteria=data.presets.find(p=>p.id===b.dataset.preset).criteria;await api('/api/search/preferences',{method:'PUT',body:JSON.stringify(criteria)});buildCriteria();notice('Критерии применены')});$('#preset-save').onclick=()=>openEditor('Сохранить критерии',field('preset-name','Название набора','','text','required'),()=>api('/api/search/presets',{method:'POST',body:JSON.stringify({name:val('#preset-name'),criteria})}))}
function connectPush(){pushStream?.close();pushStream=new EventSource('/api/events');pushStream.addEventListener('change',()=>{clearTimeout(pushRefresh);pushRefresh=setTimeout(async()=>{if(!user||dialogOpen)return;try{const s=await api('/api/state');state=s;adopt(s.employee);meta();if(!['pack','rates','maps'].includes(view))await load()}catch(e){if(e.status===401)signOut()}},250)});pushStream.addEventListener('access',()=>signOut())}
enter=async person=>{if(person.approved===false){pendingProfile=person;$('#workspace').hidden=true;$('#auth-screen').hidden=false;authMode(false);$('#login').value=person.login;$('#auth-title').textContent='Ожидаем подтверждения';$('#connection-message').textContent='Директор подтвердит вашу регистрацию на вкладке «Сотрудники».';$('#auth-error').textContent='Ваш логин: '+person.login;clearInterval(approvalPoll);approvalPoll=setInterval(async()=>{try{const p=(await api('/api/auth/status')).employee;if(p.approved){clearInterval(approvalPoll);pendingProfile=null;await enter(p)}}catch{}},2500);return}const defaultTicket=await baseEnter(person);if(!user)return;connectPush();if(defaultTicket!==null&&nav===defaultTicket&&view==='search')await show('today')};
signOut=()=>{pushStream?.close();clearInterval(approvalPoll);baseSignOut()};
const oldCloseEditor=closeEditor;closeEditor=()=>{$('#editor').classList.remove('wide');oldCloseEditor()};


poll=async()=>{if(!user||pollBusy)return;pollBusy=true;try{const version=await refreshState();$('#host-state').textContent='Хост подключён';if(version!==lastVersion&&!dialogOpen&&!['pack','rates','maps'].includes(view)){await load();lastVersion=version}}catch(e){if(e.status===401)signOut();else{$('#host-state').textContent='Восстанавливаем связь';notice(e.message,true)}}finally{pollBusy=false;clearTimeout(pollTimer);if(user)pollTimer=setTimeout(poll,pushStream?.readyState===EventSource.OPEN?15000:2500)}};
