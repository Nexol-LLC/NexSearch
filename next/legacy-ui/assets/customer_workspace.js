/* Shared client context, clear vehicle units, route filters and task links. */
const unit162=n=>Number(n||0).toLocaleString('ru-RU',{maximumFractionDigits:3});
const city162=s=>s.toLowerCase().replace(/ё/g,'е').replace(/^\s*(город\s+|г\.\s*)/,'').replace(/\s+/g,' ').trim();
let routeFrom162='',routeTo162='',routeReverse162=false,companyReturn162=null;
function routePairs162(text){return String(text||'').split(/[\n;]+/).flatMap(line=>{const points=line.split(/\s*(?:→|↔|->|=>|—|–|\s-\s)\s*/).map(s=>s.trim()).filter(Boolean);return points.length<2?[]:[{from:points[0],to:points.at(-1),both:line.includes('↔')}]})}
function routeMatches162(c){if(!routeFrom162&&!routeTo162)return true;const from=city162(routeFrom162),to=city162(routeTo162),matches=(a,b)=>(!from||city162(a).includes(from))&&(!to||city162(b).includes(to));return routePairs162(c.routes).some(p=>matches(p.from,p.to)||((p.both||routeReverse162)&&matches(p.to,p.from)))}
function routeCatalog162(){const pairs=carriers.flatMap(c=>routePairs162(c.routes)),cities=[...new Set(pairs.flatMap(p=>[p.from,p.to]))].sort((a,b)=>a.localeCompare(b,'ru'));for(const id of ['fleet-from-list162','fleet-to-list162'])if($('#'+id))$('#'+id).innerHTML=cities.map(c=>`<option value="${esc(c)}"></option>`).join('')}
const renderBefore162=render;render=()=>{if(view!=='carriers')return renderBefore162();routeCatalog162();const all=carriers;carriers=all.filter(routeMatches162);try{renderBefore162();$('#table-footer').textContent='Перевозчиков: '+$$('[data-carrier15]').length}finally{carriers=all}};
drawFleetFilters15=()=>{let bar=$('#fleet-filters15');if(!bar){bar=document.createElement('div');bar.id='fleet-filters15';bar.className='fleet-filters';$('#data-view .toolbar').after(bar)}bar.hidden=view!=='carriers';if(bar.hidden)return;fleetMinWeight='';if(fleetSort==='weight')fleetSort='name';
 bar.innerHTML=`<div class="route-filter162"><label>Откуда<input id="fleet-from162" list="fleet-from-list162" placeholder="Любой город" value="${esc(routeFrom162)}"><datalist id="fleet-from-list162"></datalist></label><button type="button" id="fleet-swap162" title="Поменять направление">⇄</button><label>Куда<input id="fleet-to162" list="fleet-to-list162" placeholder="Любой город" value="${esc(routeTo162)}"><datalist id="fleet-to-list162"></datalist></label><label class="route-check162"><input id="fleet-reverse162" type="checkbox" ${routeReverse162?'checked':''}>Включить обратное направление</label></div><label>Тип<select id="fleet-kind-filter">${options(vehicleKinds,fleetKind,'Все машины')}</select></label>${field('fleet-min-payload','Грузоподъёмность от, т',fleetMinPayload?+fleetMinPayload/1000:'','number','min="0" step="0.1"')}${field('fleet-min-volume','Объём от, м³',fleetMinVolume,'number','min="0" step="0.1"')}<label>Сортировать<select id="fleet-sort">${options({name:'По названию',payload:'По грузоподъёмности ↓',volume:'По объёму ↓'},fleetSort)}</select></label><button type="button" id="fleet-reset162">Сбросить</button><small class="route-help162">Направления взяты из маршрутов перевозчиков. Наличие машины и ставку уточняйте у перевозчика.</small>`;
 const change=()=>{routeFrom162=val('#fleet-from162');routeTo162=val('#fleet-to162');routeReverse162=$('#fleet-reverse162').checked;fleetKind=val('#fleet-kind-filter');fleetMinPayload=val('#fleet-min-payload')?+val('#fleet-min-payload')*1000:'';fleetMinVolume=val('#fleet-min-volume');fleetSort=val('#fleet-sort');render()};
 for(const id of ['fleet-from162','fleet-to162'])$('#'+id).oninput=change;for(const id of ['fleet-reverse162','fleet-kind-filter','fleet-min-payload','fleet-min-volume','fleet-sort'])$('#'+id).onchange=change;
 $('#fleet-swap162').onclick=()=>{const a=val('#fleet-from162');$('#fleet-from162').value=val('#fleet-to162');$('#fleet-to162').value=a;change()};$('#fleet-reset162').onclick=()=>{routeFrom162=routeTo162=fleetKind=fleetMinPayload=fleetMinVolume='';routeReverse162=false;fleetSort='name';drawFleetFilters15();render()};routeCatalog162();
};
fleetTable15=vehicles=>vehicles.length?`<div class="fleet-table-scroll"><table class="fleet-table"><thead><tr><th>Машина</th><th>Г/п, т</th><th>Объём, м³</th><th>Размеры, м</th></tr></thead><tbody>${vehicles.map(v=>`<tr><td>${esc(v.name)}<small class="meta">${esc(vehicleKinds[v.kind]||v.kind)}</small></td><td>${unit162(v.payload_kg/1000)}</td><td>${unit162(cubic(v))}</td><td>${[v.length_mm,v.width_mm,v.height_mm].map(n=>unit162(n/1000)).join(' × ')}<small class="meta">${esc(v.notes)}</small></td></tr>`).join('')}</tbody></table></div>`:'<small class="muted">Автопарк не заполнен</small>';
fleetInputRow15=(v={})=>`<tr data-vehicle15><td><input class="v-name" required maxlength="200" value="${esc(v.name)}" aria-label="Название машины"><select class="v-kind">${options(vehicleKinds,v.kind||'tent')}</select></td>${[['payload_t',v.payload_kg==null?'':v.payload_kg/1000,'Грузоподъёмность, т'],['volume_m3',v.volume_m3??'','Объём, м³'],['length_m',v.length_mm==null?'':v.length_mm/1000,'Длина, м'],['width_m',v.width_mm==null?'':v.width_mm/1000,'Ширина, м'],['height_m',v.height_mm==null?'':v.height_mm/1000,'Высота, м']].map(([k,n,label])=>`<td><input class="v-${k}" type="number" step="0.001" min="0.001" ${k==='volume_m3'?'':'required'} value="${n}" aria-label="${label}"></td>`).join('')}<td><input class="v-notes" maxlength="2000" value="${esc(v.notes)}" aria-label="Примечание"></td><td><button type="button" class="vehicle-remove15" aria-label="Удалить машину">×</button></td></tr>`;
editCarrier=(c={})=>{openEditor(c.id?c.name:'Новый перевозчик',`<div class="form-grid">${field('carrier-name','Наименование',c.name,'text','required maxlength="500"')}${field('carrier-inn','ИНН',c.inn,'text','inputmode="numeric" maxlength="12" pattern="[0-9]{10}|[0-9]{12}" placeholder="10 или 12 цифр"')}${field('carrier-phone','Телефон',c.phone,'tel','maxlength="200"')}${field('carrier-email','Почта',c.email,'email','maxlength="300"')}</div><label>Другие контакты<textarea id="carrier-contacts" maxlength="5000">${esc(c.contacts)}</textarea></label><div class="form-grid"><label>Направления<textarea id="carrier-routes" maxlength="5000" placeholder="Москва → Казань&#10;Самара ↔ Уфа">${esc(c.routes)}</textarea><small>По одному маршруту на строку. ↔ означает оба направления.</small></label><label>Регионы работы<input id="carrier-regions" maxlength="3000" value="${esc(c.regions)}"></label></div><div class="form-grid">${vatSelect('carrier-vat',c.vat_mode)}${field('carrier-vat-rate','Ставка НДС, %',c.vat_rate,'number','min="0" max="100"')}</div><label>Условия работы / ставка / оплата<textarea id="carrier-terms" maxlength="5000">${esc(c.work_terms)}</textarea></label><label>Описание<textarea id="carrier-description" maxlength="10000">${esc(c.description)}</textarea></label><h3>Автомобили</h3><p class="muted">Грузоподъёмность — тонны. Размеры кузова — метры. Пустой объём рассчитывается по размерам.</p><div class="fleet-edit-scroll"><table class="fleet-edit"><thead><tr><th>Название / тип</th><th>Г/п, т</th><th>Объём, м³</th><th>Д, м</th><th>Ш, м</th><th>В, м</th><th>Примечание</th><th></th></tr></thead><tbody id="carrier-vehicles15">${(c.vehicles||[]).map(fleetInputRow15).join('')}</tbody></table></div><button type="button" id="vehicle-add15">+ Автомобиль</button>${c.id?'<button type="button" id="carrier-feedback15">Опыт работы</button>':''}`,()=>api('/api/carriers/save',{method:'POST',body:JSON.stringify({id:c.id||null,revision:c.revision??null,name:val('#carrier-name'),inn:val('#carrier-inn').trim(),phone:val('#carrier-phone'),email:val('#carrier-email'),contacts:val('#carrier-contacts'),routes:val('#carrier-routes'),regions:val('#carrier-regions'),work_terms:val('#carrier-terms'),description:val('#carrier-description'),vat_mode:val('#carrier-vat'),vat_rate:num('#carrier-vat-rate'),vehicles:$$('[data-vehicle15]').map(e=>{const n=k=>+e.querySelector('.v-'+k).value;return {name:e.querySelector('.v-name').value,kind:e.querySelector('.v-kind').value,payload_kg:Math.round(n('payload_t')*1000),volume_m3:e.querySelector('.v-volume_m3').value===''?null:n('volume_m3'),length_mm:Math.round(n('length_m')*1000),width_mm:Math.round(n('width_m')*1000),height_mm:Math.round(n('height_m')*1000),notes:e.querySelector('.v-notes').value}})})}));$('#editor').classList.add('wide','fleet-dialog15');const bind=()=>$$('.vehicle-remove15').forEach(b=>b.onclick=()=>b.closest('tr').remove());bind();$('#vehicle-add15').onclick=()=>{$('#carrier-vehicles15').insertAdjacentHTML('beforeend',fleetInputRow15());bind()};if(c.id)$('#carrier-feedback15').onclick=()=>editFleet(c)};

function editorBack162(callback,label='← Назад'){let button=$('#editor-back162');if(!button){button=document.createElement('button');button.type='button';button.id='editor-back162';$('.dialog-head').prepend(button)}button.textContent=label;button.onclick=callback}
const editorBefore162=openEditor;
openEditor=(...args)=>{
 $('#editor-back162')?.remove();
 $('#editor').classList.remove('task-editor-dialog');
 $('#cancel-editor').textContent='Закрыть';
 editorBefore162(...args);
};
const companyBefore162=editCompany;editCompany=(company,back=null)=>{companyReturn162=back;companyBefore162(company);if(!company)return;const body=$('#editor-body');const history=document.createElement('section');history.className='company-section165';history.innerHTML='<h3>История взаимодействий</h3><div id="company-history162"></div>';body.insertBefore(history,$('#company-mail16'));loadInteractions162(company,$('#company-history162'));
 if(['new','processing','taken'].includes(company.lead_status)&&['manager','director'].includes(user.role)&&company.employee_id){
  const button=document.createElement('button');button.type='button';button.id='client-transfer162';button.textContent='Передать клиента';
  const task=$('#lead-task15');
  if(task?.closest('.company-actions16'))task.after(button);
  else $('.company-actions16').append(button);
  button.onclick=()=>transferClient162(company);
 }
 if(companyReturn162)editorBack162(companyReturn162,'← К задаче');$('#save-editor').hidden=!editing;

};
async function openCompany162(id,back=null){const ticket=nav,rev=editorRevision16;try{const company=await api('/api/companies/'+id);if(ticket!==nav||rev!==editorRevision16)return;companyReturn162=back;const priorReadonly=readonly;readonly=company.employee_id!==user.id;try{editCompany(company,back)}finally{readonly=priorReadonly}}catch(e){asyncError16(e)}}
async function reloadCompany162(company,history=false){const back=companyReturn162;await openCompany162(company.id,back);if(history)$('#company-history162')?.scrollIntoView({block:'start'})}
async function loadInteractions162(company,pane){pane.innerHTML='<div class="empty">Загружаем историю…</div>';try{const data=await api('/api/companies/'+company.id+'/interactions');if(!pane.isConnected)return;pane.innerHTML=`<div class="interaction-note162"><label>Добавить заметку<textarea id="interaction-note162" rows="3" maxlength="10000" placeholder="О чём договорились и что сделать дальше"></textarea></label><button type="button" id="interaction-save162">Добавить в историю</button></div><div class="interaction-list162">${data.interactions.map(i=>`<article class="interaction-entry162"><div><strong>${esc(i.title)}</strong><small>${dateFull(i.at)} · ${esc(i.actor)}</small></div><p>${esc(i.description)}</p>${i.contact||i.phone?`<small>${esc(i.contact)} ${esc(i.phone)}</small>`:''}</article>`).join('')||'<div class="empty">История пока пуста</div>'}</div>${data.interactions.length===data.limit?'<p class="muted">Показаны последние 500 событий.</p>':''}`;$('#interaction-save162').onclick=async()=>{const text=val('#interaction-note162').trim();if(!text){$('#interaction-note162').focus();return}const b=$('#interaction-save162');b.disabled=true;try{await api('/api/companies/'+company.id+'/interactions',{method:'POST',body:JSON.stringify({description:text})});await loadInteractions162(company,pane)}catch(e){asyncError16(e)}finally{if(b.isConnected)b.disabled=false}}}catch(e){if(pane.isConnected)pane.textContent=e.message}}
showCalls=async company=>{const rev=editorRevision16;try{const data=await api('/api/companies/'+company.id+'/interactions');if(rev!==editorRevision16)return;openEditor('История звонков · '+company.name,data.interactions.filter(i=>i.kind==='call').map(i=>`<article class="call-entry"><small>${dateFull(i.at)} · ${esc(i.actor)}</small><h3>${esc(i.title)}</h3><p>${esc(i.contact)} ${esc(i.phone)}</p><p>${esc(i.description)}</p></article>`).join('')||'<div class="empty">Звонков пока нет</div>',null);editorBack162(()=>reloadCompany162(company),'← К компании')}catch(e){asyncError16(e)}};
const newCallBefore162=newCall;newCall=company=>{newCallBefore162(company);editorBack162(()=>reloadCompany162(company),'← К компании')};
const contactsBefore162=showContacts;showContacts=async company=>{await contactsBefore162(company);editorBack162(()=>reloadCompany162(company),'← К компании')};
const fleetFeedbackBefore162=editFleet;editFleet=carrier=>{fleetFeedbackBefore162(carrier);editorBack162(()=>editCarrier(carrier),'← К перевозчику')};
async function transferClient162(company){const rev=editorRevision16;try{const data=await api('/api/companies/'+company.id+'/transfer-targets');if(rev!==editorRevision16)return;openEditor('Передать клиента',`<div class="transfer-summary162"><strong>${esc(company.name)}</strong><p>Новому ответственному перейдут карточка, контакты и открытые задачи. Статус и история сохранятся.</p></div><label>Новый ответственный<select id="transfer-owner162" required><option value="">Выберите сотрудника</option>${data.employees.map(p=>`<option value="${p.id}">${esc(p.first_name+' '+p.last_name)}</option>`).join('')}</select></label><label>Комментарий к передаче<textarea id="transfer-note162" rows="4" maxlength="3000"></textarea></label>${!data.employees.length?'<p class="notice">Нет доступных сотрудников для передачи.</p>':''}`,async()=>{await api('/api/companies/'+company.id+'/transfer',{method:'POST',body:JSON.stringify({employee_id:val('#transfer-owner162'),revision:company.revision,note:val('#transfer-note162')})});notice('Компания передана')});$('#save-editor').textContent='Передать клиента';$('#save-editor').disabled=!data.employees.length;editorBack162(()=>reloadCompany162(company),'← К компании')}catch(e){asyncError16(e)}}

const taskCardBefore162=taskCard;taskCard=t=>taskCardBefore162(t).replace(`<small>${esc(t.company_name||'')}`,`<small>${t.company_id?`<span class="task-company-link162" role="link" tabindex="0" data-task-company162="${t.company_id}" data-task-link162="${t.id}">${esc(t.company_name||'Компания')}</span>`:esc(t.company_name||'')}`);
document.addEventListener('click',event=>{const link=event.target.closest('[data-task-company162]');if(!link)return;event.preventDefault();event.stopImmediatePropagation();companyReturn162=null;openCompany162(link.dataset.taskCompany162,()=>editTask14(taskRows.find(t=>t.id===link.dataset.taskLink162)||{}))},true);
document.addEventListener('keydown',event=>{const link=event.target.closest('[data-task-company162]');if(link&&['Enter',' '].includes(event.key)){event.preventDefault();link.click()}});
let taskEditorRequest=0;

function formatTaskTimeInput(input){
 const raw=input.value;
 const digitsBeforeCaret=raw.slice(0,input.selectionStart).replace(/\D/g,'').length;
 const digits=raw.replace(/\D/g,'').slice(0,4);
 const value=digits.length>2?`${digits.slice(0,2)}:${digits.slice(2)}`:digits;
 if(raw===value)return;
 input.value=value;
 let caret=0, seen=0;
 while(caret<value.length&&seen<digitsBeforeCaret){
  if(value[caret]!==':')seen++;
  caret++;
 }
 input.setSelectionRange(caret,caret);
}

function parseTaskDeadline({day,time}){
 if(!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(time))throw Error('Укажите время от 00:00 до 23:59.');
 const local=`${day}T${time}`;
 const date=new Date(local);
 if(!Number.isFinite(date.getTime())||dateField(date)!==local)throw Error('Проверьте дату и время.');
 return date.toISOString();
}

const taskWeekday=new Intl.DateTimeFormat('ru-RU',{weekday:'long'});
const taskMonth=new Intl.DateTimeFormat('ru-RU',{month:'long',year:'numeric'});
const taskFullDay=new Intl.DateTimeFormat('ru-RU',{dateStyle:'full'});
const titleCaseTaskDate=text=>text[0].toLocaleUpperCase('ru')+text.slice(1);
const taskDayKey=date=>dateField(date).slice(0,10);

function taskDateLabel(day){
 const [,month,date]=day.split('-');
 return `${titleCaseTaskDate(taskWeekday.format(new Date(day+'T12:00')))}, ${date}.${month}`;
}

function taskCalendarDate(year,month,day){
 const date=new Date(0);
 date.setFullYear(year,month,day);
 date.setHours(12,0,0,0);
 return date;
}

function bindTaskDatePicker(field,initialDay,onSelect){
 const trigger=field.querySelector('#task-day'), calendar=field.querySelector('#task-calendar');
 if(trigger.disabled)return;
 const heading=calendar.querySelector('#task-calendar-month'), grid=calendar.querySelector('.task-calendar-grid');
 const prev=calendar.querySelector('#task-month-prev'), next=calendar.querySelector('#task-month-next');
 let selected=initialDay;
 let page=new Date(selected+'T12:00');

 function draw(focusedDay){
  const year=page.getFullYear(), month=page.getMonth();
  const start=taskCalendarDate(year,month,1), length=taskCalendarDate(year,month+1,0).getDate();
  const offset=(start.getDay()+6)%7;
  const today=taskDayKey(new Date());
  const active=focusedDay||(selected.slice(0,7)===taskDayKey(start).slice(0,7)?selected:taskDayKey(start));
  heading.textContent=titleCaseTaskDate(taskMonth.format(start));
  prev.disabled=year===1&&month===0;
  next.disabled=year===9999&&month===11;
  grid.innerHTML='<span></span>'.repeat(offset)+Array.from({length},(_,index)=>{
   const date=taskCalendarDate(year,month,index+1), key=taskDayKey(date);
   return `<button type="button" data-task-day="${key}" aria-label="${esc(taskFullDay.format(date))}" aria-pressed="${key===selected}" ${key===today?'aria-current="date"':''} tabindex="${key===active?0:-1}">${index+1}</button>`;
  }).join('');
 }
 function toggle(open){
  calendar.hidden=!open;
  trigger.setAttribute('aria-expanded',String(open));
  if(open){page=new Date(selected+'T12:00');draw();grid.querySelector('[tabindex="0"]').focus()}
  else trigger.focus();
 }
 function choose(day){
  selected=day;trigger.textContent=taskDateLabel(day);
  trigger.setAttribute('aria-label','Дата: '+taskFullDay.format(new Date(day+'T12:00')));
  onSelect(day);toggle(false);
 }
 trigger.onclick=()=>toggle(calendar.hidden);
 prev.onclick=()=>{page=taskCalendarDate(page.getFullYear(),page.getMonth()-1,1);draw()};
 next.onclick=()=>{page=taskCalendarDate(page.getFullYear(),page.getMonth()+1,1);draw()};
 calendar.querySelector('#task-calendar-today').onclick=()=>choose(taskDayKey(new Date()));
 grid.onclick=event=>{
  const button=event.target.closest('[data-task-day]');
  if(button)choose(button.dataset.taskDay);
 };
 field.onkeydown=event=>{
  if(calendar.hidden)return;
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();toggle(false);return}
  const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[event.key];
  const key=event.target.dataset.taskDay;
  if(!key||!delta)return;
  event.preventDefault();
  const date=new Date(key+'T12:00');
  date.setDate(date.getDate()+delta);
  if(date.getFullYear()<1||date.getFullYear()>9999)return;
  const moved=taskDayKey(date);
  page=date;
  draw(moved);
  grid.querySelector('[tabindex="0"]').focus();
 };
}

editTask14=async(task={})=>{
 const request=++taskEditorRequest, ticket=nav, editorRevision=editorRevision16;
 try{
  const {employees}=await api('/api/tasks/assignees');
  if(request!==taskEditorRequest||ticket!==nav||editorRevision!==editorRevision16)return;
  const owner=task.employee_id||workspaceOwner||user.id;
  const editable=employees.some(employee=>employee.id===owner);
  const locked=editable?'':'disabled';
  const [defaultDay,defaultTime]=dateField(task.due_at||new Date(Date.now()+3600000)).split('T');
  const {day,time}=task.deadlineDraft??{day:defaultDay,time:defaultTime};
  let dueDay=day;
  const extraOpen=task.extraOpen??Boolean(task.description||task.priority==='high'||(task.status&&task.status!=='open'));
  const assignees=employees.map(person=>`<option value="${esc(person.id)}" ${person.id===owner?'selected':''}>${person.id===user.id?'Я':esc(person.first_name+' '+person.last_name)}</option>`).join('');
  let selected=task.company_id?{id:task.company_id,name:task.company_name||'Привязанная компания'}:null;
  const draft=()=>({
   employee_id:val('#task-owner16'),company_id:selected?.id||null,order_id:task.order_id||null,
   title:val('#task-title').trim(),description:val('#task-description'),
   priority:val('#task-priority'),status:val('#task-status'),
  });
  const deadline=()=>({day:dueDay,time:val('#task-time')});

  openEditor(task.id?'Задача':'Новая задача',`<div class="task-editor-simple">
   ${field('task-title','Что нужно сделать?',task.title||'','text',`required maxlength="300" placeholder="Например, позвонить клиенту" ${task.id?'':'autofocus'} ${locked}`)}
   <fieldset class="task-deadline"><legend>Срок</legend>
    <div class="task-deadline-fields">
     <button type="button" id="task-day" aria-expanded="false" aria-controls="task-calendar" aria-label="Дата: ${esc(taskFullDay.format(new Date(day+'T12:00')))}" ${locked}>${esc(taskDateLabel(day))}</button>
     <input id="task-time" type="text" inputmode="numeric" autocomplete="off" aria-label="Время, часы и минуты" placeholder="ЧЧ:ММ" value="${esc(time)}" ${locked}>
    </div>
    <div id="task-calendar" hidden>
     <div class="task-calendar-header">
      <button type="button" id="task-month-prev" aria-label="Предыдущий месяц">‹</button>
      <strong id="task-calendar-month" aria-live="polite"></strong>
      <button type="button" id="task-month-next" aria-label="Следующий месяц">›</button>
     </div>
     <div class="task-calendar-week" aria-hidden="true">${['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(label=>`<span>${label}</span>`).join('')}</div>
     <div class="task-calendar-grid" role="group" aria-label="Дни месяца"></div>
     <button type="button" class="task-quiet" id="task-calendar-today">Сегодня</button>
    </div>
   </fieldset>
   <div class="task-company-simple">
    <div class="task-company-summary">
     <div id="task-company-picked" hidden><small>Компания</small><strong id="task-company-name"></strong></div>
     <button type="button" id="task-company-choose" class="task-quiet" aria-expanded="false" aria-controls="task-company-picker" ${locked}>Привязать компанию</button>
     <button type="button" id="task-company-open162" class="task-quiet" hidden>Открыть</button>
     <button type="button" id="task-company-clear" class="task-quiet" hidden>Убрать</button>
    </div>
    <div id="task-company-picker" hidden>
     <input id="task-company-query" type="search" aria-label="Найти компанию" placeholder="Название или ИНН" maxlength="300" autocomplete="off">
     <div id="task-company-results" aria-label="Результаты поиска компании"></div>
    </div>
   </div>
   <details id="task-extra" ${extraOpen?'open':''}>
    <summary><span>Ещё параметры</span><small id="task-extra-summary"></small></summary>
    <div class="task-extra-fields">
     <label>Исполнитель<select id="task-owner16" ${task.id||employees.length<2?'disabled':''}>${assignees}${editable?'':`<option selected value="${esc(owner)}">Задача сотрудника</option>`}</select></label>
     <label>Приоритет<select id="task-priority" ${locked}>${options({normal:'Обычный',high:'Высокий'},task.priority||'normal')}</select></label>
     <label>Статус<select id="task-status" ${locked}>${options({open:'Открыта',done:'Выполнена',cancelled:'Отменена'},task.status||'open')}</select></label>
     <label class="task-note">Заметка<textarea id="task-description" rows="2" maxlength="5000" placeholder="Детали задачи" ${locked}>${esc(task.description)}</textarea></label>
    </div>
   </details>
  </div>`,editable?()=>{
   const body=draft();
   if(!body.title)throw Error('Напишите, что нужно сделать.');
   return api('/api/tasks'+(task.id?'/'+task.id:''),{
    method:task.id?'PUT':'POST',
    body:JSON.stringify({...body,due_at:parseTaskDeadline(deadline()),...(task.id?{revision:task.revision}:{})}),
   });
  }:null);

  const form=$('.task-editor-simple'), dialog=$('#editor'), openedRevision=editorRevision16;
  const save=$('#save-editor'), cancel=$('#cancel-editor');
  dialog.classList.add('task-editor-dialog');
  $('#close-editor').setAttribute('aria-label','Закрыть');
  save.textContent=task.id?'Сохранить':'Создать задачу';
  cancel.textContent=editable?'Отмена':'Закрыть';
  const alive=()=>form.isConnected&&dialog.open&&openedRevision===editorRevision16&&ticket===nav;
  const summary=()=>{
   const options=$('#task-owner16').selectedOptions;
   const name=options[0]?.textContent||'';
   $('#task-extra-summary').textContent=name==='Я'?'Исполнитель · я':name;
  };
  bindTaskDatePicker(form.querySelector('.task-deadline'),day,value=>{dueDay=value});
  $('#task-time').oninput=event=>formatTaskTimeInput(event.target);
  summary();
  bindTaskCompanyPicker();

  function bindTaskCompanyPicker(){
   const picker=$('#task-company-picker'), search=$('#task-company-query'), results=$('#task-company-results');
   const choose=$('#task-company-choose'), open=$('#task-company-open162'), clear=$('#task-company-clear');
   let catalog=null, loading=false, sequence=0;
   const showSelection=()=>{
    $('#task-company-picked').hidden=!selected;
    $('#task-company-name').textContent=selected?.name||'';
    choose.hidden=!!selected||!editable;
    open.hidden=!selected;
    clear.hidden=!selected||!editable;
   };
   const closePicker=()=>{
    picker.hidden=true;
    choose.setAttribute('aria-expanded','false');
   };
   function drawResults(){
    if(loading||!catalog)return;
    const query=search.value.trim().toLocaleLowerCase('ru').replaceAll('ё','е');
    const matches=catalog.filter(company=>[company.name,company.inn].join(' ').toLocaleLowerCase('ru').replaceAll('ё','е').includes(query));
    results.innerHTML=matches.slice(0,8).map(company=>`<button type="button" data-task-pick="${esc(company.id)}"><strong>${esc(company.name)}</strong><small>${company.is_client?'Клиент':'Найдена'}${company.inn?' · ИНН '+esc(company.inn):''}</small></button>`).join('')||`<p role="status">${query?'Компании не найдены':'В базе исполнителя пока нет компаний'}</p>`;
    if(matches.length>8)results.insertAdjacentHTML('beforeend','<p>Уточните название или ИНН, чтобы увидеть остальные совпадения.</p>');
   }
   async function loadCompanies(){
    if(catalog||loading||!editable)return;
    const current=++sequence;
    loading=true;
    results.innerHTML='<p role="status">Загружаем компании…</p>';
    try{
     const params=new URLSearchParams({employee_id:val('#task-owner16')});
     const {companies}=await api('/api/tasks/companies?'+params);
     if(!alive()||current!==sequence)return;
     catalog=companies;
     if(selected){selected=catalog.find(company=>company.id===selected.id)||selected;showSelection()}
    }catch(error){
     if(!alive()||current!==sequence)return;
     results.innerHTML='<p role="status"></p><button type="button" class="task-quiet" data-task-retry>Повторить</button>';
     results.firstElementChild.textContent=error.message;
    }finally{
     if(alive()&&current===sequence){loading=false;drawResults()}
    }
   }
   choose.onclick=()=>{
    if(!picker.hidden){closePicker();return}
    picker.hidden=false;
    choose.setAttribute('aria-expanded','true');
    search.focus();
    drawResults();
    loadCompanies();
   };
   search.oninput=drawResults;
   search.onkeydown=event=>{
    if(event.key==='Enter'||event.key==='ArrowDown'){
     event.preventDefault();
     results.querySelector('button')?.focus();
    }
   };
   results.onclick=event=>{
    const button=event.target.closest('button');
    if(!button)return;
    if(button.hasAttribute('data-task-retry')){loadCompanies();return}
    const company=catalog?.find(item=>item.id===button.dataset.taskPick);
    if(!company)return;
    selected=company;closePicker();showSelection();open.focus();
   };
   clear.onclick=()=>{selected=null;showSelection();choose.focus()};
   open.onclick=()=>{
    const snapshot={...task,...draft(),title:val('#task-title'),company_name:selected.name,
     deadlineDraft:deadline(),extraOpen:$('#task-extra').open};
    openCompany162(selected.id,()=>editTask14(snapshot));
   };
   $('#task-owner16').onchange=()=>{
    ++sequence;catalog=null;loading=false;selected=null;
    search.value='';closePicker();showSelection();summary();
   };
   showSelection();
   if(selected)loadCompanies();
  }
 }catch(error){
  if(request===taskEditorRequest&&ticket===nav)asyncError16(error);
 }
};

Object.assign(actionNames,{'company.transfer':'Передан клиент','company.note':'Добавлена заметка'});
document.addEventListener('click',async event=>{const b=event.target.closest('[data-alert16],[data-side-alert16]');if(!b)return;const item=alertsData16.find(n=>n.id===(b.dataset.alert16||b.dataset.sideAlert16));if(item?.kind!=='client.transferred')return;event.preventDefault();event.stopImmediatePropagation();try{await api('/api/notifications/'+item.id+'/read',{method:'POST',body:'{}'});alerts16.close();dialogOpen=$('#editor').open;await openCompany162(item.entity_id);await refreshNotifications16()}catch(e){asyncError16(e)}},true);
