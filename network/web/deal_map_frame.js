(()=>{
'use strict';
const token=decodeURIComponent(location.hash.slice(1));
const post=(kind,data={})=>parent.postMessage({kind,token,...data},'*');
window.addEventListener('message',function init(event){
 const data=event.data;
 if(event.source!==parent||data?.kind!=='init'||data.token!==token)return;
 window.removeEventListener('message',init);
 const url=new URL('https://api-maps.yandex.ru/2.1/');
 url.searchParams.set('lang','ru_RU');url.searchParams.set('apikey',data.key);
 const script=document.createElement('script');script.src=url.href;script.referrerPolicy='origin';
 script.onerror=()=>post('unavailable');
 let started=false;
 setTimeout(()=>{if(!started)post('unavailable')},10000);
 script.onload=()=>{
  if(!window.ymaps){post('unavailable');return}
  ymaps.ready(()=>{
   try{
    const center=data.point||[55.7558,37.6176];
    const map=new ymaps.Map('map',{center,zoom:data.point?14:10,controls:['zoomControl','searchControl']});
    let marker=null,generation=0;
    const select=point=>{
     const turn=++generation;
     if(marker)marker.geometry.setCoordinates(point);
     else{marker=new ymaps.Placemark(point);map.geoObjects.add(marker)}
     post('selected',{point});
     ymaps.geocode(point,{results:1}).then(result=>{
      if(turn===generation)post('selected',{point,address:result.geoObjects.get(0)?.getAddressLine()});
     },()=>{});
    };
    map.events.add('click',event=>select(event.get('coords')));
    if(data.point)select(data.point);
    else if(data.query)ymaps.geocode(data.query,{results:1}).then(result=>{
     const match=result.geoObjects.get(0);
     if(!match||generation)return;
     const point=match.geometry.getCoordinates(),viewport=match.properties.get('boundedBy');
     if(viewport)map.setBounds(viewport,{checkZoomRange:true});
     else map.setCenter(point,13);
     select(point);
    },()=>{});
    started=true;
   }catch{post('unavailable')}
  });
 };
 document.head.append(script);
});
post('ready');
})();
