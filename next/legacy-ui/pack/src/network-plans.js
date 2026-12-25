let savedPlan=null,shipmentOrder=null,dealPlan=null;
window.loadDealPlan=async id=>{
 if(new URLSearchParams(location.search).get('deal')!==id)throw Error('Откройте схему из карточки рейса.');
 const context=await planApi('/api/deals/'+encodeURIComponent(id)+'/loading');
 dealPlan=context;savedPlan=null;shipmentOrder=null;
 if(context.project)restorePlan(context.project);
 const header=$('shipment-context');header.hidden=false;header.textContent=(context.title||'Рейс № '+context.number)
  +(context.cargo?' · '+context.cargo:'')+' · схема сохраняется в рейсе';
 $('plan-save').textContent='Сохранить в рейс';
 $('plan-save').onclick=()=>void saveDealPlan();
 $('plan-message').textContent=context.project?'Схема рейса открыта':'Добавьте размеры и количество грузовых мест.';
};
async function saveDealPlan(){
 const button=$('plan-save');if(!dealPlan||button.disabled)return;
 button.disabled=true;
 try{
  const result=await planApi('/api/deals/'+encodeURIComponent(dealPlan.id)+'/loading',{method:'PUT',body:JSON.stringify({
   revision:dealPlan.revision,project:planSnapshot()
  })});
  dealPlan.revision=result.revision;
  $('plan-message').textContent='Схема рейса сохранена · версия '+result.revision;
 }catch(error){$('plan-message').textContent=error.message}
 finally{button.disabled=false}
}
window.loadAssistantExample=example=>{
 if(new URLSearchParams(location.search).get('assistant')!=='1')throw Error('Откройте пример из вкладки «ИИ-ассистент».');
 const vehicleId=example?.vehicle;
 const vehicle=['gazelle','truck5t','tent82'].includes(vehicleId)&&vehicleById(vehicleId);
 const cargo=example?.cargo;
 if(!vehicle||!cargo||!Number.isInteger(cargo.quantity)||cargo.quantity<1||cargo.quantity>500
    ||![cargo.length_mm,cargo.width_mm,cargo.height_mm].every(v=>Number.isFinite(v)&&v>0)
    ||(cargo.weight_kg!=null&&(!Number.isFinite(cargo.weight_kg)||cargo.weight_kg<=0)))throw Error('Неполные параметры примера погрузки.');
 const weightUnknown=cargo.weight_kg==null;
 const item={name:String(cargo.name||'Грузовое место').slice(0,100),L:cargo.length_mm,W:cargo.width_mm,H:cargo.height_mm,
  weight:cargo.weight_kg??0,qty:cargo.quantity,tiers:1,rotatable:true,verticalRotation:false};
 restorePlan({version:2,trucks:[{vehicle:JSON.parse(JSON.stringify(vehicle))}],cargo:[item],boxes:[],cur:0,seq:1});
 savedPlan=null;shipmentOrder=null;$('vehSel').value=vehicle.id;onVehicleSelChange();
 $('shipment-context').hidden=false;
 $('shipment-context').textContent=weightUnknown?'Пример ассистента · масса не указана, показана только геометрия.':'Пример ассистента · проверьте размеры кузова и параметры осей перед рейсом.';
 switchStep15('result');runPlanning14();
};
function planSnapshot(){const data=JSON.parse(snapshot14());data.version=2;data.settings={cargo_units:{...cargoDisplayUnits151},packing_mode:$('packing-mode').value,view_mode:typeof cameraMode14==='string'?cameraMode14:'3d',camera:{theta:_orbit.theta,phi:_orbit.phi,dist:_orbit.dist,target:[_orbit.target.x,_orbit.target.y,_orbit.target.z]}};if(shipmentOrder)data.order_id=shipmentOrder.id;return data}
function validatePlan20(input){
 if(!input||![1,2].includes(input.version)||!Array.isArray(input.trucks)||!Array.isArray(input.cargo)||!Array.isArray(input.boxes))throw Error('Неизвестный формат схемы');
 if(input.trucks.length>50||input.cargo.length>2000||input.boxes.length>20000)throw Error('Схема превышает допустимый размер');
 const data=JSON.parse(JSON.stringify(input)),number=(value,min=-1e8,max=1e8)=>typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max;
 for(const truck of data.trucks){if(!truck?.vehicle||getSections(truck.vehicle).some(s=>!['L','W','H'].every(k=>number(s[k],1))))throw Error('В схеме есть площадка с некорректными размерами');if(truck.vehicle.maxPayload==null)truck.vehicle.maxPayload=Infinity;if(truck.manualCg&&!truck.targetCg)truck.targetCg=truck.manualCg;delete truck.manualCg;}
 for(const cargo of data.cargo){if(!cargo||!['L','W','H'].every(k=>number(cargo[k],1))||!number(cargo.weight,0,1e9)||!Number.isInteger(cargo.qty)||cargo.qty<0)throw Error('В схеме есть некорректный груз')}
 const ids=new Set();for(const box of data.boxes){if(!box||!['x','y','z'].every(k=>number(box[k]))||!['l','w','h'].every(k=>number(box[k],1))||!Number.isInteger(box.itemIndex)||!data.cargo[box.itemIndex]||!['number','string'].includes(typeof box.id)||ids.has(String(box.id)))throw Error('В схеме есть некорректное грузовое место');ids.add(String(box.id));
  if(box.zone?.type==='truck'){const truck=data.trucks[box.zone.truck];if(!Number.isInteger(box.zone.truck)||!truck||!Number.isInteger(box.zone.section)||!getSections(truck.vehicle).some(s=>s.index===box.zone.section))throw Error('У груза указана неизвестная площадка')}
  else if(box.zone?.type!=='wh'||!['L','R'].includes(box.zone.side))throw Error('У груза указано неизвестное расположение');
 }
 data.cur=Number.isInteger(data.cur)&&data.cur>=0&&data.cur<data.trucks.length?data.cur:0;data.seq=Math.max(Number.isInteger(data.seq)?data.seq:1,1,...data.boxes.filter(b=>typeof b.id==='number').map(b=>b.id+1));
 return data;
}
function restorePlan(input){const data=validatePlan20(input);rememberEdit();restore14(data);const settings=data.settings||{};
 for(const kind of ['length','weight'])if(CARGO_UNITS151[kind]?.[settings.cargo_units?.[kind]]){cargoDisplayUnits151[kind]=settings.cargo_units[kind];$(kind==='length'?'cargo-length-unit151':'cargo-weight-unit151').value=cargoDisplayUnits151[kind]}
 try{localStorage.setItem(cargoUnitsKey151(),JSON.stringify(cargoDisplayUnits151))}catch{}
 if(['capacity','balance','unloading'].includes(settings.packing_mode))$('packing-mode').value=settings.packing_mode;
 if(['3d','top','side'].includes(settings.view_mode))sceneView14(settings.view_mode);
 const camera=settings.camera;if(camera&&['theta','phi','dist'].every(k=>Number.isFinite(camera[k]))&&camera.dist>=2&&camera.dist<=50000&&Array.isArray(camera.target)&&camera.target.length===3&&camera.target.every(v=>Number.isFinite(v)&&Math.abs(v)<1e6)){stopCameraFlight20();Object.assign(_orbit,{theta:camera.theta,phi:Math.max(.05,Math.min(Math.PI-.05,camera.phi)),dist:camera.dist});_orbit.target.set(...camera.target);sceneRender()}
 renderCargoCards15(true);
}
async function planApi(path,options={}){if(window.parent!==window&&window.parent.NexolApi)return window.parent.NexolApi(path,options);throw Error('Сохранение на хост доступно во вкладке «Погрузка» NexSearch')}
async function saveLinkedPlan(name,copy=false){
 const body={name,project:planSnapshot(),...(!copy&&savedPlan?{base_id:savedPlan.id,revision:savedPlan.revision}:{})};
 savedPlan=await planApi('/api/plans',{method:'POST',body:JSON.stringify(body)});
 if(shipmentOrder){shipmentOrder=await planApi('/api/orders/'+shipmentOrder.id+'/plan',{method:'POST',body:JSON.stringify({plan_id:savedPlan.id,revision:shipmentOrder.revision})});window.parent.NexOrderContext=shipmentOrder}
 $('plan-message').textContent=`${savedPlan.name} · версия ${savedPlan.version_number||1} сохранена`;
}
function savePlanDialog(copy=false){
 const previous=copy?null:savedPlan;
 modal14(previous?'Сохранить новую версию':'Сохранить новую схему',`<label>Название схемы<input id="plan-name14" required maxlength="200" value="${escapeHtml(previous?.name||'Погрузка')}" placeholder="Например: Поддоны · тент 13,6 м"></label><p class="hint">${previous?'Будет создана новая версия. Предыдущие версии останутся в «Моих схемах».':'Схема сохранится в вашей учётной записи на хосте.'} Сохраняются техника, грузы, расстановка и настройки редактора.</p>`,()=>saveLinkedPlan($('plan-name14').value.trim(),copy));
}
async function openPlanDialog(){
 modal14('Мои схемы','<div class="plan-library-head21"><input id="plan-search14" placeholder="Название, техника, груз или версия" aria-label="Поиск сохранённых схем"><button type="button" id="plan-new21">Сохранить как новую схему</button></div><p class="hint">У каждой схемы — свои версии. Открытие версии не изменяет сохранённый оригинал.</p><div id="plan-list14">Загружаем…</div>',null);
 const revision=advancedRevision20,alive=()=>revision===advancedRevision20&&$('advanced-dialog').open;
 $('plan-new21').onclick=()=>{$('advanced-dialog').close();savePlanDialog(true)};
 try{const data=await planApi('/api/plans');if(!alive())return;
 const draw=()=>{
  const q=$('plan-search14').value.trim().toLocaleLowerCase('ru'),groups=new Map();
  for(const p of data.plans){const text=[p.name,'версия '+(p.version_number||1),...(p.vehicles||[]).map(v=>typeof v==='object'?v?.ru||'':v),...(p.cargo_names||[])].join(' ').toLocaleLowerCase('ru');if(q&&!text.includes(q))continue;const key=p.series_id||p.id;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(p)}
  $('plan-list14').innerHTML=[...groups.values()].map(versions=>{versions.sort((a,b)=>(b.version_number||1)-(a.version_number||1));return `<details class="plan-family21" ${q?'open':''}><summary><strong>${escapeHtml(versions[0].name)}</strong><small>${versions.length} верс. · ${new Date(versions[0].updated_at).toLocaleDateString('ru-RU')}</small></summary><div>${versions.map(p=>`<div class="plan-version21"><button type="button" data-open-plan="${escapeHtml(p.id)}"><strong>Версия ${p.version_number||1}</strong><span>${escapeHtml(p.name)}</span><small>${new Date(p.updated_at).toLocaleString('ru-RU')}</small></button><button type="button" class="plan-delete21" data-delete-plan="${escapeHtml(p.id)}" title="Удалить версию ${p.version_number||1} — ${escapeHtml(p.name)}" aria-label="Удалить версию ${p.version_number||1} — ${escapeHtml(p.name)}">×</button></div>`).join('')}</div></details>`}).join('')||'<p class="hint">Ничего не найдено. Сохраните схему или измените поиск.</p>';
  $('plan-list14').querySelectorAll('[data-open-plan]').forEach(button=>button.onclick=async()=>{button.disabled=true;try{const plan=await planApi('/api/plans/'+encodeURIComponent(button.dataset.openPlan));if(!alive())return;restorePlan(plan.project);savedPlan=plan;shipmentOrder=null;$('advanced-dialog').close();$('plan-message').textContent=`Открыта: ${plan.name} · версия ${plan.version_number||1}`}catch(error){if(alive()){$('advanced-error').textContent=error.message;button.disabled=false}}});
  $('plan-list14').querySelectorAll('[data-delete-plan]').forEach(button=>button.onclick=async()=>{const p=data.plans.find(p=>p.id===button.dataset.deletePlan);button.disabled=true;try{await planApi('/api/plans/'+encodeURIComponent(p.id),{method:'DELETE',body:JSON.stringify({revision:p.revision})});if(!alive())return;data.plans=data.plans.filter(x=>x.id!==p.id);if(savedPlan?.id===p.id){savedPlan=null;$('plan-message').textContent='Сохранённая версия удалена. Текущая расстановка остаётся в редакторе.'}draw()}catch(error){if(alive()){$('advanced-error').textContent=error.message;button.disabled=false}}});
 };$('plan-search14').oninput=draw;draw();
 }catch(error){if(alive())$('advanced-error').textContent=error.message}
}
window.loadShipmentOrder=async order=>{shipmentOrder=order;savedPlan=null;$('plan-save').hidden=!!order.readonly;$('shipment-context').hidden=false;$('shipment-context').innerHTML=`<b>Заявка №${order.number}: ${escapeHtml(order.title)}</b><div>${escapeHtml(order.origin)} → ${escapeHtml(order.destination)}</div><small>План сохраняется в этой заявке</small>`;if(order.loading_plan_id){savedPlan=await planApi('/api/plans/'+order.loading_plan_id);restorePlan(savedPlan.project);return}rememberEdit();$('cargoRows').innerHTML='';order.cargo.forEach(c=>addCargoRow({...c,verticalRotation:!!c.vertical_rotation}));currentItems=readCargo();const template=order.vehicle_type==='lowbed'?vehicleById('pdf-lowbed5'):order.vehicle_type==='flatbed'?vehicleById('lowbed'):vehicleById('tent82');project={trucks:[{vehicle:JSON.parse(JSON.stringify(template))}],cur:0,seq:1,boxes:[]};$('vehSel').value=template.id;refreshAll();$('plan-message').textContent='Груз из заявки загружен'};
window.addEventListener('message',event=>{if(event.source!==window.parent||event.origin!==location.origin||event.data?.type!=='nexsearch:order')return;window.loadShipmentOrder(event.data.order).catch(error=>$('plan-message').textContent=error.message)});
window.addEventListener('DOMContentLoaded',()=>{const bar=document.createElement('div');bar.className='plan-toolbar20';bar.innerHTML='<button id="plan-save">Сохранить схему</button><button id="plan-open">Мои схемы</button><details><summary>Файл</summary><div><button id="plan-json">Скачать файл схемы</button><button id="plan-import">Открыть файл схемы</button></div></details><input id="plan-file" type="file" accept=".json" hidden><span id="plan-message" class="hint" role="status"></span>';$('panelBody').prepend(bar);$('plan-save').onclick=()=>savePlanDialog();$('plan-open').onclick=openPlanDialog;$('plan-json').onclick=async()=>{try{const name=(savedPlan?.name||'Схема погрузки').replace(/[\\/:*?"<>|]/g,'-')+'.json';const saved=await savePackFile20(JSON.stringify(planSnapshot(),null,2),name,'application/json');$('plan-message').textContent=saved?'Файл схемы сохранён':'Сохранение отменено'}catch(error){$('plan-message').textContent='Не удалось сохранить: '+error.message}};$('plan-import').onclick=()=> $('plan-file').click();$('plan-file').onchange=async e=>{try{const file=e.target.files[0];if(!file)return;if(file.size>5*1024*1024)throw Error('Файл схемы слишком большой');restorePlan(JSON.parse(await file.text()));savedPlan=null;shipmentOrder=null;$('plan-message').textContent='Открыт файл: '+file.name}catch(error){$('plan-message').textContent=error.message}finally{e.target.value=''}}});
