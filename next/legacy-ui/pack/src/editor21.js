/* Scene-first controls. Geometry and axle calculations remain in their engines. */
function packSummary21(trucks,boxes,items,active){
 const truck=trucks[active],sections=truck?getSections(truck.vehicle):[];
 const loaded=boxes.filter(b=>b.zone.type==='truck'&&b.zone.truck===active);
 let area=0,length=0,volume=0,weight=0;
 for(const sec of sections){let start=Infinity,end=-Infinity;for(const b of loaded.filter(b=>b.zone.section===sec.index)){weight+=b.item.weight;volume+=b.l*b.w*b.h/1e9;start=Math.min(start,b.x);end=Math.max(end,b.x+b.l);const floor=floorHeight(b,sec);if(floor!=null&&Math.abs(b.z-floor)<1)area+=b.l*b.w/1e6}if(Number.isFinite(start))length+=(end-start)/1000}
 const limit=Number.isFinite(truck?.vehicle.maxPayload)?truck.vehicle.maxPayload:Infinity;
 const capacity=trucks.reduce((s,t)=>s+(Number.isFinite(t.vehicle.maxPayload)?t.vehicle.maxPayload:Infinity),0);
 const requested=items.reduce((s,it)=>s+it.weight*it.qty,0);
 return {count:loaded.length,weight,volume,area,length,ldm:area/2.4,limit,capacity,requested,over:Math.max(0,weight-limit),shortfall:Math.max(0,requested-capacity),warehouse:boxes.filter(b=>b.zone.type==='wh').length};
}
function cargoDescription21(b){
 const units=typeof cargoDisplayUnits151==='undefined'?{length:'mm',weight:'kg'}:cargoDisplayUnits151;
 const n=value=>Number(value).toLocaleString('ru-RU',{maximumFractionDigits:3});
 const lengths=[b.l,b.w,b.h].map(v=>n(cargoFromBase151(v,'length',units.length))).join(' × ');
 return `${b.item.name||'Груз'} · ${lengths} ${{mm:'мм',cm:'см',m:'м'}[units.length]} · ${n(cargoFromBase151(b.item.weight,'weight',units.weight))} ${units.weight==='t'?'т':'кг'}`;
}
function overlapArea21(a,b){return Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y))}
function fitsHudPosition21(width,height,w,h,point){
 return !!point&&point.x>=12&&point.y>=12&&point.x+w+12<=width&&point.y+h+12<=height;
}
function chooseHudPosition21(width,height,w,h,obstacles,current){
 const pad=12,maxX=Math.max(pad,width-w-pad),maxY=Math.max(pad,height-h-pad);
 const options=[{x:pad,y:pad},{x:pad,y:maxY},{x:maxX,y:pad},{x:maxX,y:maxY},{x:pad,y:Math.max(pad,(height-h)/2)},{x:maxX,y:Math.max(pad,(height-h)/2)}];
 const score=p=>obstacles.reduce((s,r)=>s+overlapArea21({...p,w,h},r),0);
 let best=options[0],cost=score(best);
 for(const p of options.slice(1)){const value=score(p);if(value<cost-1){best=p;cost=value}}
 if(fitsHudPosition21(width,height,w,h,current)&&(score(current)===0||cost>0&&score(current)<=cost+w*h*.06))return current;
 return best;
}
let hudPosition21=null,compactHudPosition21=null,hudDetailsOpen21=false,lastHudFrame21=0;
function projectedRect21(bounds){
 const r=_canvasEl.getBoundingClientRect(),points=[];
 for(const x of [bounds.minX,bounds.maxX])for(const y of [bounds.minY,bounds.maxY])for(const z of [bounds.minZ,bounds.maxZ]){const p=new THREE.Vector3(x,y,z).project(_camera);if(p.z>=-1&&p.z<=1)points.push({x:(p.x+1)*r.width/2,y:(1-p.y)*r.height/2})}
 if(!points.length)return null;const x=Math.max(0,Math.min(...points.map(p=>p.x))),y=Math.max(0,Math.min(...points.map(p=>p.y)));
 return {x,y,w:Math.max(0,Math.min(r.width,Math.max(...points.map(p=>p.x)))-x),h:Math.max(0,Math.min(r.height,Math.max(...points.map(p=>p.y)))-y)};
}
function positionHud21(force=false){
 const hud=$('scene-report21');if(!hud||!_camera||!_canvasEl)return;
 const now=performance.now();if(!force&&now-lastHudFrame21<90)return;lastHudFrame21=now;
 const rect=_canvasEl.getBoundingClientRect(),obstacles=[],record=_sceneRecords20[project.cur];
 if(!rect.width||!rect.height)return;
 const limit=`${Math.max(1,Math.floor(rect.height)-24)}px`;
 if(hud.style.maxHeight!==limit)hud.style.maxHeight=limit;
 const w=hud.offsetWidth,h=hud.offsetHeight;
 const expanded=$('scene-details21')?.open===true;
 const restoring=!expanded&&hudDetailsOpen21;
 hudDetailsOpen21=expanded;
 const fits=fitsHudPosition21(rect.width,rect.height,w,h,hudPosition21);
 // Keep the panel steady during ordinary interaction, but allow toggling to move it.
 if(!restoring&&fits&&(hud.matches(':hover')||hud.contains(document.activeElement))){
  if(!expanded)compactHudPosition21=hudPosition21;
  return;
 }
 if(record){const p=projectedRect21(record);if(p)obstacles.push(p)}
 // Separate cargo rectangles retain free gaps between loads and warehouse items.
 for(const box of project.boxes.slice(0,500)){const p=boxWorld(box);if(!p)continue;const r=projectedRect21({minX:p.x-box.l/2000,maxX:p.x+box.l/2000,minY:p.y-box.h/2000,maxY:p.y+box.h/2000,minZ:p.z-box.w/2000,maxZ:p.z+box.w/2000});if(r)obstacles.push(r)}
 for(const id of ['scene-tools15','scene-variants21','boxbar','cargo-peek21']){const element=$(id);if(!element||element.hidden||!element.offsetWidth)continue;const tools=element.getBoundingClientRect();obstacles.push({x:tools.left-rect.left-8,y:tools.top-rect.top-8,w:tools.width+16,h:tools.height+16})}
 const next=chooseHudPosition21(rect.width,rect.height,w,h,obstacles,restoring?compactHudPosition21:hudPosition21);
 hudPosition21=next;
 if(!expanded)compactHudPosition21=next;
 const main=document.querySelector('main').getBoundingClientRect();hud.style.transform=`translate(${Math.round(rect.left-main.left+next.x)}px,${Math.round(rect.top-main.top+next.y)}px)`;
}
window.NexPackFrame20=()=>positionHud21();
function renderReport21(){
 const host=$('scene-report21');if(!host)return;
 const n=value=>Number(value).toLocaleString('ru-RU',{maximumFractionDigits:2});
 const items=readCargo(),stats=packSummary21(project.trucks,project.boxes,items,project.cur);
 host.querySelector('.scene-report-title21').textContent=project.boxes.length&&JSON.stringify(items)!==JSON.stringify(currentItems)?'Предыдущий расчёт · данные изменены':'Текущая машина';
 $('scene-summary21').innerHTML=[['Размещено',stats.count+' мест'],['Вес груза',n(stats.weight/1000)+' т'],['Занятая длина',n(stats.length)+' м'],['Площадь пола',n(stats.area)+' м²'],['Объём',n(stats.volume)+' м³'],['LDM · база 2,4 м',n(stats.ldm)+' м']].map(([title,value])=>`<div><span>${title}</span><strong>${value}</strong></div>`).join('');
 $('scene-capacity21').textContent=`Грузоподъёмность: ${Number.isFinite(stats.limit)?n(stats.limit/1000)+' т':'не задана'} · На складе: ${stats.warehouse} мест`;
 const warning=$('scene-warning21');warning.hidden=!stats.over&&!stats.shortfall;
 warning.textContent=stats.over?`Перегруз машины: +${n(stats.over/1000)} т. Размещено ${n(stats.weight/1000)} т при лимите ${n(stats.limit/1000)} т.`:stats.shortfall?`Задано ${n(stats.requested/1000)} т при общей грузоподъёмности ${n(stats.capacity/1000)} т. Превышение ${n(stats.shortfall/1000)} т; весь груз в выбранную технику не поместится.`:'';
 host.classList.toggle('has-warning',!warning.hidden);positionHud21(true);
}
function previewVehicle21(){
 const target=$('equipment-preview21');if(!target)return;const v=selectedVehicle();
 target.innerHTML=v?`<small>Будет добавлено по кнопке «+ Машина»</small><strong>${escapeHtml(typeof v.name==='object'?v.name.ru:v.name||'Свои размеры')}</strong><span>${getSections(v).map(s=>`${s.L/1000} × ${s.W/1000} × ${s.H/1000} м`).join(' + ')} · до ${Number.isFinite(v.maxPayload)?v.maxPayload/1000+' т':'—'}</span>`:'Проверьте размеры выбранной техники';
}
window.NexPackPreview21=previewVehicle21;
function technicalSheet21(){
 const v=vehicleById($('vehSel').value),page=v?.trailer?.page;if(!page)return;
 modal14('Технический лист · '+v.name.ru,`<div class="technical-sheet21"><img tabindex="0" role="button" aria-label="Увеличить чертёж" src="docs/trailers/page-${page}.png" alt="Технический лист ${escapeHtml(v.name.ru)}, страница ${page}"><p class="hint">Нажмите на чертёж, чтобы увеличить. Колесо мыши прокручивает лист.</p><button type="button" id="sheet-download21">Скачать исходный PDF</button></div>`,null);
 const sheet=document.querySelector('.technical-sheet21 img'),zoom=()=>{sheet.classList.toggle('zoomed');sheet.setAttribute('aria-label',sheet.classList.contains('zoomed')?'Уместить чертёж по ширине':'Увеличить чертёж')};sheet.onclick=zoom;sheet.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();zoom()}};
 $('sheet-download21').onclick=async()=>{const b=$('sheet-download21');b.disabled=true;try{const response=await fetch('docs/trailers.pdf');if(!response.ok)throw Error('Технический лист не найден');const saved=await savePackFile20(await response.blob(),'Технические листы прицепов.pdf','application/pdf');b.textContent=saved?'PDF сохранён':'Сохранение отменено'}catch(error){$('advanced-error').textContent=error.message}finally{b.disabled=false}};
}
function focusCargoType21(ci){sceneHighlightCargo21(ci,true);document.querySelectorAll('[data-card15]').forEach(card=>{const selected=+card.dataset.card15===ci;card.classList.toggle('cargo-active21',selected);card.querySelector('.cargo-palette21')?.setAttribute('aria-pressed',String(selected))})}
window.addEventListener('DOMContentLoaded',()=>{
 const main=document.querySelector('main'),report=document.createElement('aside');report.id='scene-report21';report.className='scene-glass21';report.setAttribute('aria-label','Итоги погрузки');
 report.innerHTML='<div class="scene-report-title21">Текущая машина</div><div id="scene-summary21"></div><p id="scene-capacity21"></p><p id="scene-warning21" role="status" hidden></p><details id="scene-details21"><summary>Подробный расчёт</summary></details>';
 main.append(report);const stats=$('stats'),old=stats.parentElement;$('scene-details21').append(stats);if(old.tagName==='DETAILS')old.remove();
 const choices=$('planning-alternatives'),oldChoices=choices.parentElement,menu=document.createElement('details');menu.id='scene-variants21';menu.className='scene-glass21';menu.innerHTML='<summary>Варианты расстановки</summary><div class="scene-variants-body21"></div>';menu.lastElementChild.append($('planning-state'),choices);main.append(menu);if(oldChoices.tagName==='DETAILS')oldChoices.remove();
 $('packing-mode').closest('.advanced-toolbar').hidden=true;
 const applied=applyPlanning14;applyPlanning14=plan=>{applied(plan);$('packing-mode').value=plan.strategy;choices.querySelectorAll('[data-plan-choice]').forEach(b=>{const active=planningChoices[+b.dataset.planChoice]===plan;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active))});renderReport21()};
 const pending=new MutationObserver(()=>{menu.hidden=!choices.children.length&&!planWorker;if(choices.children.length)menu.open=true});pending.observe(choices,{childList:true});menu.hidden=true;
 const peek=document.createElement('div');peek.id='cargo-peek21';peek.className='scene-glass21';peek.hidden=true;main.append(peek);
 _api.onHover=b=>{peek.hidden=!b;if(b)peek.textContent=cargoDescription21(b)};
 const oldSelect=_api.onSelect;_api.onSelect=id=>{oldSelect?.(id);const b=project.boxes.find(b=>b.id===id);_api.onHover(b||null)};
 const bar=$('boxbar'),actions=document.createElement('details');actions.className='cargo-actions21';actions.innerHTML='<summary>Действия с выбранным грузом</summary><div></div>';for(const button of [...bar.querySelectorAll('button')])actions.lastElementChild.append(button);bar.append(actions);
 const preview=document.createElement('div');preview.id='equipment-preview21';preview.className='equipment-card15';$('equipment-summary15').before(preview);$('equipment-summary15').setAttribute('aria-label','Техника в сцене');
 $('trailerPdf').onclick=e=>{e.preventDefault();technicalSheet21()};
 for(const id of ['cvL','cvW','cvH','cvP','trailerL','trailerW','trailerH'])$(id)?.addEventListener('input',previewVehicle21);
 const oldCards=renderCargoCards15;renderCargoCards15=(...args)=>{oldCards(...args);for(const card of document.querySelectorAll('[data-card15]')){const ci=+card.dataset.card15,color=CARGO_COLORS[ci%CARGO_COLORS.length];card.style.setProperty('--cargo-color',color);let button=card.querySelector('.cargo-palette21');if(!button){button=document.createElement('button');button.type='button';button.className='cargo-palette21';button.title='Найти и выделить этот груз в сцене';button.setAttribute('aria-label','Показать груз '+(ci+1)+' в сцене');button.setAttribute('aria-pressed','false');button.textContent=String(ci+1);card.querySelector('.cargo-number20').replaceWith(button)}button.onclick=()=>focusCargoType21(ci)}};
 const oldStats=showStats;showStats=(...args)=>{oldStats(...args);renderReport21()};
 const oldRefresh=refreshAll;refreshAll=(...args)=>{oldRefresh(...args);renderReport21()};
 let pendingInput=false;$('cargo-cards15').addEventListener('input',()=>{if(!pendingInput){pendingInput=true;requestAnimationFrame(()=>{pendingInput=false;renderReport21()})}});
 $('scene-details21').addEventListener('toggle',()=>positionHud21(true));new ResizeObserver(()=>positionHud21(true)).observe(report);
 $('btnAuto').hidden=true;$('btnCalc').title='Заново распределить весь груз по выбранным машинам';previewVehicle21();renderCargoCards15(true);renderReport21();
});
