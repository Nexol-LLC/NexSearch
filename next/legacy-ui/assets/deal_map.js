(()=>{
'use strict';
const dialog=document.createElement('dialog');
dialog.id='deal-point-dialog';
dialog.innerHTML=`<header class="deal-heading"><div><h2 id="deal-point-title">Яндекс Карты</h2>
 <small id="deal-point-status" role="status"></small></div>
 <button type="button" data-point-close aria-label="Закрыть карту">×</button></header>
 <div class="deal-point-body"><div class="deal-native-map" hidden></div><iframe title="Яндекс Карты" sandbox="allow-scripts" hidden></iframe></div>
 <footer class="deal-footer"><button type="button" class="primary" data-point-apply disabled>Выбрать точку</button></footer>`;
document.body.append(dialog);
const frame=dialog.querySelector('iframe'),surface=dialog.querySelector('.deal-native-map');
const status=$('#deal-point-status'),applyButton=dialog.querySelector('[data-point-apply]');
const invoke=(action,options={})=>window.__TAURI__.core.invoke('deal_map',{action,...options});
const native=Boolean(window.__TAURI__);
let current=null;
const valid=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=90&&Math.abs(p[1])<=180;
function bounds(){
 const r=surface.getBoundingClientRect();
 return {x:Math.max(0,r.x),y:Math.max(0,r.y),width:r.width,height:r.height};
}
function resize(){
 if(native&&current?.ready&&!surface.hidden)void invoke('bounds',{bounds:bounds()}).catch(()=>{});
}
new ResizeObserver(resize).observe(surface);
window.addEventListener('resize',resize);
async function close(){
 if(!current)return;
 current=null;
 if(native)await invoke('close').catch(()=>{});
 frame.removeAttribute('src');dialog.close();
}
dialog.addEventListener('cancel',event=>{event.preventDefault();void close()});
dialog.querySelector('[data-point-close]').onclick=()=>void close();
applyButton.onclick=async()=>{
 const item=current;if(!item)return;
 applyButton.disabled=true;
 try{
  if(native){
   status.textContent='Определяю адрес…';
   const result=await invoke('select');
   if(current!==item)return;
   item.point=result.point;item.address=result.label;
  }
  if(!valid(item.point))throw Error('Выберите точку на карте.');
  item.apply({label:item.address||item.fallback,point:item.point});
  await close();
 }catch(error){if(current===item){status.textContent=error.message||String(error);applyButton.disabled=false}}
};
window.addEventListener('message',event=>{
 const data=event.data,item=current;
 if(native||!item||event.source!==frame.contentWindow||data?.token!==item.token)return;
 if(data.kind==='ready')frame.contentWindow.postMessage({kind:'init',token:item.token,key:item.key,point:item.point,query:item.query},'*');
 if(data.kind==='unavailable')status.textContent='Яндекс Карты недоступны.';
 if(data.kind==='selected'&&valid(data.point)){
  item.point=data.point;item.address=typeof data.address==='string'?data.address.slice(0,190):'';
  status.textContent=item.address||'Точка выбрана.';applyButton.disabled=false;
 }
});
window.NexDealMap={
 async pick(text,point,apply,field){
  if(current||dialog.open)return;
  const fallback=field==='destination'?'Точка выгрузки':'Точка погрузки';
  const item={token:crypto.randomUUID(),point:valid(point)?point:null,query:text.trim(),apply,fallback};
  current=item;$('#deal-point-title').textContent=fallback;
  applyButton.disabled=true;surface.hidden=!native;frame.hidden=true;
  status.textContent='Загружаю Яндекс Карты…';dialog.showModal();
  try{
   if(native){
    await invoke('open',{bounds:bounds(),query:item.query,point:item.point});
    if(current!==item){if(!current)await invoke('close');return}
    item.ready=true;
    status.textContent='Переместите карту под метку или выберите «Что здесь?» на карте.';
    applyButton.disabled=false;
   }else{
    const config=await api('/api/deals/map-config');
    if(current!==item)return;
    if(!config.key)throw Error('Откройте рейс в настольном NexSearch, чтобы выбрать точку на карте.');
    item.key=config.key;frame.hidden=false;
    frame.src='/assets/deal_map_frame.html#'+encodeURIComponent(item.token);
    status.textContent='Нажмите на карту, затем подтвердите точку.';
   }
  }catch(error){if(current===item)status.textContent=error.message||String(error)}
 }
};
})();
