/* The dashboard uses the authorized summary returned by /api/today. */
function mountTodayBrief(slot,brief){
 if(!slot)return;
 const label={personal:'Мои рейсы',department:'Рейсы отдела',company:'Рейсы компании'};
 const stages={draft:'Черновик',confirmed:'Согласован',transit:'В пути'};
 const tripDate=date=>/^\d{4}-\d{2}-\d{2}$/.test(date||'')?date.slice(5).split('-').reverse().join('.'):'';
 const row=(kind,id,title,description,aside='',account='')=>`<button type="button" class="brief-row" data-brief-kind="${kind}" data-brief-id="${esc(id)}" data-brief-account="${esc(account)}">
  <span><strong>${esc(title)}</strong><small>${esc(description)}</small></span>
  ${aside?`<small class="brief-row-date">${esc(aside)}</small>`:''}<span aria-hidden="true" class="brief-arrow">›</span></button>`;
 const section=(title,count,rows,empty,kind,action)=>`<article class="brief-group">
  <header><h3>${title}</h3>${count===null?'':`<span>${count}</span>`}</header>
  ${rows.join('')||`<p class="brief-empty">${empty}</p>`}
  <button type="button" class="brief-link" data-brief-kind="${kind}">${action} <span aria-hidden="true">›</span></button>
 </article>`;
 const trips=brief?.trips||[],mail=brief?.mail;
 const tripRows=trips.map(trip=>{
  const route=[trip.origin,trip.destination].filter(Boolean).join(' → ');
  const caption=[route,stages[trip.stage],brief.scope!=='personal'&&trip.owner].filter(Boolean).join(' · ');
  return row('trip',trip.id,trip.title||`№ ${trip.number} · ${trip.client}`,caption,[tripDate(trip.load_on),trip.load_time?.slice(0,5)].filter(Boolean).join(' '));
 });
 const mailRows=(mail?.messages||[]).map(message=>row('message',message.id,message.subject||'Без темы',message.sender||'',dateFull(message.date),message.account_id));
 const markup=`<section class="panel today-brief" aria-labelledby="today-brief-title">
  <header class="brief-head"><h2 id="today-brief-title">Ваш день</h2></header>
  ${brief?`<div class="brief-grid">
   ${section(label[brief.scope]||label.personal,brief.trip_count,tripRows,'Рейсов в работе пока нет.','deals','Все рейсы')}
   ${mail?section('Мои непрочитанные',mail.connected?mail.unread:null,mailRows,mail.connected?'Непрочитанных писем нет.':'Подключите почтовый ящик, чтобы видеть входящие.','mail','Открыть почту'):''}
  </div>`:'<p class="brief-empty">Сводка рейсов и почты доступна после обновления хоста.</p>'}
 </section>`;
 if(slot.briefMarkup!==markup){slot.innerHTML=markup;slot.briefMarkup=markup}
 slot.onclick=async event=>{
  const action=event.target.closest('[data-brief-kind]');if(!action)return;
  const {briefKind:kind,briefId:id,briefAccount:account}=action.dataset;
  try{
   if(kind==='trip'){await window.NexDeal.open(id);return}
   if(kind==='message'){
    mailAccount16=account;mailFolder16='INBOX';mailQuery16='';mailWS16.message=null;
    await show('mail');if(view==='mail')await readMail16(id);return;
   }
   await show(kind);
  }catch(error){notice(error.message,true)}
 };
}
