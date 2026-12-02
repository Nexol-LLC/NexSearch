/* Personal mailbox workspace. Background refresh preserves the open letter. */
const mailWS16={account:'',folder:'',selected:new Set(),unread:false,message:null,sequence:0,accountsSequence:0,alerts:'all',right:window.innerWidth>=1300,refreshing:false};
const mailModes16={auto:'HTML и текст',text:'Только текст',html:'Только HTML'};
const accountNow16=()=>mailAccounts16.find(a=>a.id===mailAccount16);
const mailFolderTitles16={inbox:'Входящие',sent:'Отправленные',drafts:'Черновики',archive:'Архив',all:'Вся почта',spam:'Спам',trash:'Корзина',important:'Важные',flagged:'С пометкой',outbox:'Исходящие',gmail:'Папки Gmail'};
const mailFolderAliases16=new Map(Object.entries({
 inbox:'inbox',sent:'sent',sentitems:'sent',sentmail:'sent',sentmessages:'sent',draft:'drafts',drafts:'drafts',
 archive:'archive',archives:'archive',archived:'archive',all:'all',allmail:'all',allmessages:'all',spam:'spam',
 junk:'spam',junkemail:'spam',junkmail:'spam',bulkmail:'spam',trash:'trash',deleted:'trash',deleteditems:'trash',
 deletedmessages:'trash',wastebasket:'trash',bin:'trash',important:'important',starred:'flagged',flagged:'flagged',
 outbox:'outbox',gmail:'gmail',
}));
function folderRole16(f){
 if(f.id.toUpperCase()==='INBOX')return 'inbox';
 if(f.sent)return 'sent';
 const clean=value=>String(value||'').trim().toLowerCase().replace(/[^a-z]/g,'');
 for(const flag of f.flags||[]){const type=mailFolderAliases16.get(clean(flag));if(type)return type}
 const tail=f.delimiter?f.id.split(f.delimiter).at(-1):f.id;
 return mailFolderAliases16.get(clean(tail))||mailFolderAliases16.get(clean(f.name))||'';
}
const folderTitle16=f=>mailFolderTitles16[folderRole16(f)]||f.name||f.id;
const mailShortDate16=v=>v?new Date(v).toLocaleDateString('ru-RU',{day:'numeric',month:'short'}):'—';
function mailError16(error){const el=$('#mail-inline-error16');if(view==='mail'&&el){el.hidden=false;el.textContent=error.message||String(error)}else asyncError16(error)}
function mailboxInfo16(account){return account.last_error|| (account.last_sync_at?'Обновлено '+dateFull(account.last_sync_at):'Ожидаем первую синхронизацию')}
function drawMailFolderStats16(account){
 const area=$('#mail-folder-stats16');if(!area)return;
 const count=account.folder_counts?.[mailFolder16];
 area.textContent=count?`В папке ${count.total} · Непрочитанных ${count.unread}`:'';
}
const wideMail16=matchMedia('(min-width: 1180px)');
function layoutMailReader16(open){
 const panel=$('#mail-list-panel16'),reader=$('#mail-reader16');
 if(!panel||!reader)return;
 panel.closest('.mail-center16').classList.toggle('reader-open16',open);
 panel.hidden=open&&!wideMail16.matches;reader.hidden=!open;
}
wideMail16.addEventListener('change',()=>{if(view==='mail'&&$('#mail-reader16'))layoutMailReader16(!$('#mail-reader16').hidden)});
function foldersDraw16(){const account=accountNow16();if(!account||!$('#mail-folders16'))return;
 $('#mail-folders16').innerHTML=(account.folders||[]).map(f=>{const count=account.folder_counts?.[f.id]?.unread||0,depth=f.delimiter?Math.min(3,f.id.split(f.delimiter).length-1):0;return `<button type="button" data-folder16="${esc(f.id)}" class="${f.id===mailFolder16?'active':''}" style="padding-left:${12+depth*13}px"><span class="folder-icon16">${f.id.toUpperCase()==='INBOX'?'▣':f.sent?'↗':'▱'}</span><span>${esc(folderTitle16(f))}</span>${count?`<b title="Непрочитанные в загруженной почте">${count}</b>`:''}</button>`}).join('');
 $$('#mail-folders16 [data-folder16]').forEach(b=>b.onclick=async()=>{if(mailFolder16===b.dataset.folder16)return;mailFolder16=b.dataset.folder16;mailQuery16='';mailWS16.message=null;mailWS16.selected.clear();try{await loadMail16();await syncVisibleMail16()}catch(e){mailError16(e)}});
 const state=$('#mail-sync-status16');if(state)state.textContent=mailboxInfo16(account);
}
loadMail16=async()=>{
 const sequence=++mailWS16.accountsSequence,owner=user?.id;const data=await api('/api/mail/accounts');
 if(sequence!==mailWS16.accountsSequence||view!=='mail'||owner!==user?.id)return;mailAccounts16=data.accounts;
 if(!accountNow16())mailAccount16=mailAccounts16[0]?.id||'';
 const account=accountNow16();if(account&&!account.folders.some(f=>f.id===mailFolder16))mailFolder16='INBOX';
 const same=$('#mail-workspace16')&&mailWS16.account===mailAccount16&&mailWS16.folder===mailFolder16;
 if(same){const selected=$('#mail-account16');if(selected)for(const option of selected.options){const a=mailAccounts16.find(a=>a.id===option.value);if(a)option.textContent=a.label||a.email}foldersDraw16();drawMailFolderStats16(account);await loadMailItems16();drawMailAlerts16();return}
 ++mailRequest16;++mailReadTicket16;mailWS16.message=null;mailWS16.selected.clear();mailWS16.account=mailAccount16;mailWS16.folder=mailFolder16;
 mailSection16.innerHTML=`<div class="mail-toolbar16 mail-top16"><div><h2>Почта</h2></div><span class="grow"></span><button type="button" id="mail-connect16">+ Ящик</button>${account?'<button type="button" id="mail-settings16" aria-label="Настройки почтового ящика">⚙ Настройки</button><button type="button" id="mail-compose16" class="primary">+ Написать письмо</button>':''}<button type="button" id="mail-alerts-toggle16">Уведомления</button></div><p id="mail-inline-error16" class="notice error" hidden role="alert"></p>${!account?'<div class="mail-empty16"><span>✉</span><h2>Подключите свою почту</h2><p>Письма, папки и уведомления будут здесь. Ваш ящик доступен только вам.</p><button type="button" id="mail-empty-connect16" class="primary">Подключить почтовый ящик</button></div>':`<div id="mail-workspace16" class="mail-workspace16 ${mailWS16.right?'':'alerts-closed16'}"><aside class="mail-nav16"><label class="mail-account-label16">Почтовый ящик<select id="mail-account16">${mailAccounts16.map(a=>`<option value="${a.id}" ${a.id===account.id?'selected':''}>${esc(a.label||a.email)}</option>`).join('')}</select></label><div class="mail-nav-title16"><span>Папки</span><button type="button" id="mail-folder-create16" aria-label="Создать папку" title="Создать папку">+</button></div><div class="mail-folders16" id="mail-folders16"></div><div class="mail-nav-bottom16"><button type="button" id="mail-sync16">↻ Проверить почту</button><small id="mail-sync-status16" role="status"></small><small>Автообновление каждые 60 секунд</small></div></aside><section class="mail-center16"><div id="mail-list-panel16"><div class="mail-list-heading16"><div><h3 id="mail-folder-title16">${esc(folderTitle16(account.folders.find(f=>f.id===mailFolder16)||{id:'INBOX',name:'Входящие'}))}</h3><small id="mail-folder-stats16"></small></div><button type="button" id="mail-summary16" title="Спросить о непрочитанных письмах">✦ Сводка</button><button type="button" id="mail-unread-filter16" class="${mailWS16.unread?'active':''}">Непрочитанные</button></div><label class="mail-search16"><span>⌕</span><input id="mail-search16" type="search" aria-label="Поиск в почте" placeholder="Поиск в загруженной почте" value="${esc(mailQuery16)}"></label><div class="mail-bulk16"><label><input type="checkbox" id="mail-select-all16" aria-label="Выбрать все письма"> <span id="mail-selected-count16">Выбрано: 0</span></label><button type="button" id="mail-mark-read16" disabled>Прочитано</button><button type="button" id="mail-mark-unread16" disabled>Не прочитано</button></div><div id="mail-items16" class="mail-rows16"></div><button type="button" id="mail-older16">Загрузить более ранние</button></div><section id="mail-reader16" class="mail-reader16" hidden></section></section><aside id="mail-alerts-side16" class="mail-alerts-side16"><div class="mail-alerts-head16"><h3>Уведомления</h3><button type="button" id="mail-alerts-read16" title="Прочитать все" aria-label="Прочитать все уведомления">✓</button></div><div class="mail-alert-filter16">${[['all','Все'],['mail','Почта'],['task','Задачи']].map(([k,v])=>`<button type="button" data-mail-alert-filter16="${k}" class="${mailWS16.alerts===k?'active':''}">${v}</button>`).join('')}</div><div id="mail-alerts-items16"></div></aside></div>`}`;
 $('#mail-connect16').onclick=connectMail16;$('#mail-empty-connect16')?.addEventListener('click',connectMail16);
 $('#mail-alerts-toggle16').onclick=()=>{mailWS16.right=!mailWS16.right;$('#mail-workspace16')?.classList.toggle('alerts-closed16',!mailWS16.right)};
 if(!account)return;
 $('#mail-settings16').onclick=mailSettings16;$('#mail-compose16').onclick=()=>composeMail16();$('#mail-account16').onchange=async()=>{mailAccount16=val('#mail-account16');mailFolder16='INBOX';mailQuery16='';mailWS16.unread=false;try{await loadMail16()}catch(e){mailError16(e)}};
 $('#mail-folder-create16').onclick=createMailFolder16;$('#mail-sync16').onclick=()=>syncVisibleMail16().catch(mailError16);
 $('#mail-older16').onclick=()=>loadOlderMail16().catch(mailError16);
 const summary=$('#mail-summary16');summary.hidden=!window.NexAssistantMail;summary.onclick=()=>window.NexAssistantMail?.(null);
 $('#mail-unread-filter16').onclick=()=>{mailWS16.unread=!mailWS16.unread;$('#mail-unread-filter16').classList.toggle('active',mailWS16.unread);loadMailItems16().catch(mailError16)};
 let searchTimer;$('#mail-search16').oninput=()=>{mailQuery16=val('#mail-search16');clearTimeout(searchTimer);searchTimer=setTimeout(()=>loadMailItems16().catch(mailError16),250)};
 $('#mail-select-all16').onchange=e=>{mailWS16.selected=new Set(e.target.checked?mailItems16.map(m=>m.id):[]);mailRowsDraw16()};
 $('#mail-mark-read16').onclick=()=>markSelectedMail16(true);$('#mail-mark-unread16').onclick=()=>markSelectedMail16(false);
 $('#mail-alerts-read16').onclick=async()=>{try{await api('/api/notifications/read-all',{method:'POST',body:'{}'});await refreshNotifications16()}catch(e){mailError16(e)}};
 $$('[data-mail-alert-filter16]').forEach(b=>b.onclick=()=>{mailWS16.alerts=b.dataset.mailAlertFilter16;$$('[data-mail-alert-filter16]').forEach(x=>x.classList.toggle('active',x===b));drawMailAlerts16()});
 foldersDraw16();drawMailFolderStats16(account);drawMailAlerts16();await loadMailItems16();refreshNotifications16().catch(()=>{});
};
function mailRowsDraw16(){if(!$('#mail-items16'))return;
 $('#mail-items16').innerHTML=mailItems16.map(m=>{const name=m.sender.replace(/<[^>]*>/g,'').replace(/"/g,'').trim()||m.sender;return `<article class="mail-row16 ${m.seen?'':'unread'}"><input type="checkbox" data-mail-check16="${m.id}" aria-label="Выбрать ${esc(m.subject)}" ${mailWS16.selected.has(m.id)?'checked':''}><button type="button" data-mail-id16="${m.id}"><span class="mail-avatar16">${esc(name[0]||'✉')}</span><span class="mail-row-sender16" title="${esc(m.sender)}">${esc(name)}</span><strong>${esc(m.subject||'Без темы')}</strong><time>${mailShortDate16(m.sent_at)}</time></button></article>`}).join('')||'<div class="empty">Писем не найдено</div>';
 $$('#mail-items16 [data-mail-id16]').forEach(b=>b.onclick=()=>readMail16(b.dataset.mailId16));
 $$('#mail-items16 [data-mail-check16]').forEach(c=>c.onchange=()=>{c.checked?mailWS16.selected.add(c.dataset.mailCheck16):mailWS16.selected.delete(c.dataset.mailCheck16);mailSelectedDraw16()});mailSelectedDraw16();
}
function mailSelectedDraw16(){const n=mailWS16.selected.size;$('#mail-selected-count16').textContent='Выбрано: '+n;$('#mail-mark-read16').disabled=$('#mail-mark-unread16').disabled=!n;$('#mail-select-all16').checked=!!mailItems16.length&&n===mailItems16.length;$('#mail-select-all16').indeterminate=!!n&&n<mailItems16.length}
loadMailItems16=async()=>{const seq=++mailWS16.sequence,ticket=mailRequest16,account=mailAccount16,folder=mailFolder16,query=mailQuery16,unread=mailWS16.unread;
 const data=await api('/api/mail/messages?'+new URLSearchParams({account_id:account,folder,q:query,unread,limit:Math.min(500,Math.max(100,mailItems16.length))}));
 if(seq!==mailWS16.sequence||ticket!==mailRequest16||view!=='mail'||account!==mailAccount16||folder!==mailFolder16||query!==mailQuery16||!$('#mail-items16'))return;
 mailItems16=data.messages;mailWS16.selected=new Set([...mailWS16.selected].filter(id=>mailItems16.some(m=>m.id===id)));mailRowsDraw16();$('#mail-older16').disabled=!data.messages.length;$('#mail-older16').textContent='Загрузить более ранние';
};
const mailSyncRequests16=new Map();
async function syncVisibleMail16(){
 const account=mailAccount16,folder=mailFolder16,button=$('#mail-sync16');if(!account||button?.disabled||mailSyncRequests16.has(account))return;
 const controller=new AbortController(),request={controller};mailSyncRequests16.set(account,request);
 const status=()=>view==='mail'&&account===mailAccount16&&folder===mailFolder16?$('#mail-sync-status16'):null;
 if(button)button.disabled=true;if(status())status().textContent='Проверяем новые письма…';
 const timer=setTimeout(()=>controller.abort(),100000);
 try{
  const result=await api('/api/mail/accounts/'+account+'/sync',{method:'POST',body:JSON.stringify({folder}),signal:controller.signal});
  if(status()){
   const error=$('#mail-inline-error16');if(error){error.hidden=true;error.textContent=''}
   await loadMail16();await refreshNotifications16();
   if(result.syncing&&status())status().textContent='Проверка уже идёт на хосте. Результат появится автоматически.';
  }
 }catch(error){
  if(status()){
   // Older hosts still return 409 when automatic and manual checks overlap.
   if(error.status===409&&/синхрониз|обновля|подключения заняты/i.test(error.message)){
    const inline=$('#mail-inline-error16');if(inline){inline.hidden=true;inline.textContent=''}
    status().textContent='Проверка идёт на хосте. Результат появится автоматически.';return;
   }
   status().textContent='Проверка не завершена. Можно повторить.';
   if(error.name==='AbortError')throw Error('Проверка заняла слишком много времени. Попробуйте ещё раз.');
   throw error;
  }
 }finally{clearTimeout(timer);if(mailSyncRequests16.get(account)===request)mailSyncRequests16.delete(account);if(button?.isConnected)button.disabled=false}
}
async function markSelectedMail16(seen){const ids=[...mailWS16.selected];if(!ids.length)return;try{await api('/api/mail/accounts/'+mailAccount16+'/mark',{method:'POST',body:JSON.stringify({ids,seen})});mailWS16.selected.clear();await loadMail16();await refreshNotifications16()}catch(e){mailError16(e)}}

const mailBodyBeforeRich16=mailBody16,bindMailBeforeRich16=bindMailBody16;
mailBody16=message=>mailBodyBeforeRich16(message).replace(/<pre class="mail-body-text16">[\s\S]*?<\/pre>/,'<div class="mail-format-controls16"></div><div class="mail-rich-content16"></div>');
function renderMailContent16(message,container){const controls=container.querySelector('.mail-format-controls16'),area=container.querySelector('.mail-rich-content16');if(!area)return;
 const mode=message.read_mode||'auto';let chosen=mode==='text'?'text':message.body_html?'html':'text';
 const draw=type=>{area.replaceChildren();if(type==='html'){
  if(!message.body_html){area.innerHTML='<div class="empty">В этом письме нет HTML-версии. Изменить режим можно в настройках ящика.</div>';return}
  const frame=document.createElement('iframe');frame.className='mail-html-frame16';frame.title='HTML письма';frame.setAttribute('sandbox','allow-same-origin');frame.referrerPolicy='no-referrer';
  frame.srcdoc='<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; img-src data:; style-src &#39;unsafe-inline&#39;; base-uri &#39;none&#39;; form-action &#39;none&#39;"><style>body{margin:16px;color:#263247;font:14px/1.6 Arial,sans-serif;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}pre{white-space:pre-wrap}</style></head><body>'+message.body_html+'</body></html>';
  frame.onload=()=>{try{const doc=frame.contentDocument;doc.addEventListener('click',e=>{const a=e.target.closest('a');if(a){e.preventDefault();const url=safe(a.getAttribute('href'));if(/^https?:/.test(url))window.open(url,'_blank','noopener,noreferrer')}})}catch{}};area.append(frame);
 }else{const text=document.createElement('pre');text.className='mail-body-text16';text.textContent=message.body_text||'Текст письма отсутствует';area.append(text)}controls.querySelectorAll('button').forEach(b=>b.classList.toggle('active',b.dataset.mailFormat16===type))};
 controls.innerHTML=mode==='auto'?'<button type="button" data-mail-format16="html" '+(!message.body_html?'disabled':'')+'>HTML</button><button type="button" data-mail-format16="text">Текст</button>':'<small>'+mailModes16[mode]+'</small>';
 controls.querySelectorAll('button').forEach(b=>b.onclick=()=>draw(b.dataset.mailFormat16));draw(mode==='html'?'html':chosen);
}
bindMailBody16=(message,container)=>{bindMailBeforeRich16(message,container);renderMailContent16(message,container);if(message.warning){const warning=document.createElement('p');warning.className='notice';warning.textContent=message.warning;container.prepend(warning)}
 container.querySelectorAll('[data-attachment16]').forEach(button=>button.onclick=async()=>{try{const item=message.attachments.find(a=>a.index===+button.dataset.attachment16);await downloadFile16(await fetch('/api/mail/messages/'+message.id+'/attachments/'+button.dataset.attachment16),item?.name||'attachment')}catch(e){mailError16(e)}});
 const move=document.createElement('button');move.type='button';move.id='mail-move16';move.textContent='Переместить в папку';container.querySelector('.mail-message-actions16').append(move);move.onclick=async()=>{try{const accounts=(await api('/api/mail/accounts')).accounts,account=accounts.find(a=>a.id===message.account_id);openEditor('Переместить письмо',`<label>Папка<select id="mail-move-folder16">${account.folders.filter(f=>f.id!==message.folder).map(f=>`<option value="${esc(f.id)}">${esc(folderTitle16(f))}</option>`).join('')}</select></label>`,async()=>{await api('/api/mail/messages/'+message.id+'/move',{method:'POST',body:JSON.stringify({folder:val('#mail-move-folder16')})});mailWS16.message=null;if(view==='mail')backToMailList16()})}catch(e){mailError16(e)}};
 const assistant=document.createElement('button');assistant.type='button';assistant.textContent='✦ Спросить ассистента';assistant.hidden=!window.NexAssistantMail;assistant.onclick=()=>window.NexAssistantMail?.(message);container.querySelector('.mail-message-actions16').append(assistant);
 const unread=container.querySelector('#mail-unread16');unread.onclick=async()=>{try{await api('/api/mail/messages/'+message.id,{method:'PATCH',body:JSON.stringify({seen:false})});if(dialogOpen)closeEditor();if(view==='mail'){backToMailList16();await loadMail16()}}catch(e){mailError16(e)}};
};
function backToMailList16(){++mailReadTicket16;mailWS16.message=null;if($('#mail-reader16')){layoutMailReader16(false);$('#mail-reader16').replaceChildren();mailRowsDraw16()}}
function presentMail16(message){mailWS16.message=message;layoutMailReader16(true);const reader=$('#mail-reader16');reader.innerHTML='<button type="button" id="mail-back16" class="mail-back16">← К письмам</button>'+mailBody16(message);$('#mail-back16').onclick=backToMailList16;bindMailBody16(message,reader);const item=mailItems16.find(m=>m.id===message.id);if(item)item.seen=message.seen;mailRowsDraw16()}
readMail16=async ident=>{const ticket=++mailReadTicket16,request=mailRequest16;layoutMailReader16(true);$('#mail-reader16').innerHTML='<div class="empty">Загружаем письмо…</div>';try{const message=await api('/api/mail/messages/'+ident);if(view!=='mail'||ticket!==mailReadTicket16||request!==mailRequest16)return;presentMail16(message);refreshNotifications16().catch(()=>{})}catch(e){if(ticket===mailReadTicket16){backToMailList16();mailError16(e)}}};

async function createMailFolder16(){const account=accountNow16();openEditor('Новая папка',`${field('mail-new-folder-name16','Название','','text','required maxlength="100"')}<label>Расположение<select id="mail-new-folder-parent16"><option value="">Корень ящика</option>${account.folders.map(f=>`<option value="${esc(f.id)}">${esc(folderTitle16(f))}</option>`).join('')}</select></label>`,async()=>{const result=await api('/api/mail/accounts/'+account.id+'/folders',{method:'POST',body:JSON.stringify({name:val('#mail-new-folder-name16'),parent:val('#mail-new-folder-parent16')})});mailFolder16=result.id;mailQuery16='';mailWS16.unread=false});$('#save-editor').textContent='Создать папку'}
async function mailSettings16(){const account=accountNow16();if(!account)return;const prefs={read_mode:'auto',signature:'',notifications:true,sync_folders:['INBOX'],...account.settings};
 openEditor('Настройки почтового ящика',`<div class="mail-settings-summary16"><span>✉</span><div><strong>${esc(account.email)}</strong><small>${esc(mailboxInfo16(account))}</small></div></div><div class="mail-settings-tabs16"><button type="button" class="active" data-mail-settings-tab16="account">Ящик</button><button type="button" data-mail-settings-tab16="folders">Папки</button><button type="button" data-mail-settings-tab16="display">Вид и уведомления</button></div><section data-mail-settings-pane16="account">${field('mail-settings-label16','Название ящика',account.label)}${field('mail-settings-login16','Логин',account.login,'text','required')}<label>Новый пароль приложения<input id="mail-settings-password16" type="password" autocomplete="new-password" maxlength="512" placeholder="Оставьте пустым, чтобы сохранить текущий"></label><button type="button" id="mail-password-show16" class="link">Показать пароль</button><div class="form-grid">${field('mail-settings-imap16','IMAP · TLS 993',account.imap_host,'text','required')}${field('mail-settings-smtp16','SMTP · TLS 465',account.smtp_host)}</div><p class="muted">Пароль проверяется при сохранении и хранится зашифрованным. Ваш ящик доступен только вам.</p><button type="button" id="mail-disconnect16" class="mail-disconnect-action16">Отключить этот ящик</button></section><section data-mail-settings-pane16="folders" hidden><h3>Папки для автообновления</h3><p class="muted">Проверяются на хосте каждые 60 секунд. Выберите хотя бы одну папку.</p><div class="mail-sync-folders16">${account.folders.map(f=>`<label><input type="checkbox" data-sync-folder16="${esc(f.id)}" ${prefs.sync_folders.includes(f.id)?'checked':''}>${esc(folderTitle16(f))}</label>`).join('')}</div></section><section data-mail-settings-pane16="display" hidden><label>Отображение писем<select id="mail-settings-mode16">${options(mailModes16,prefs.read_mode)}</select></label><label class="mail-check16"><input id="mail-settings-notify16" type="checkbox" ${prefs.notifications?'checked':''}>Уведомлять о новых письмах</label><label>Подпись<textarea id="mail-settings-signature16" rows="6" maxlength="10000">${esc(prefs.signature)}</textarea></label><p class="muted">Подпись подставляется в новые письма и ответы. Письма с известными адресами доступны также в карточках ваших компаний.</p></section>`,async()=>{const body={label:val('#mail-settings-label16'),login:val('#mail-settings-login16'),password:val('#mail-settings-password16')||null,imap_host:val('#mail-settings-imap16'),smtp_host:val('#mail-settings-smtp16'),read_mode:val('#mail-settings-mode16'),notifications:$('#mail-settings-notify16').checked,signature:val('#mail-settings-signature16'),sync_folders:$$('[data-sync-folder16]:checked').map(c=>c.dataset.syncFolder16)};await api('/api/mail/accounts/'+account.id+'/settings',{method:'PATCH',body:JSON.stringify(body)});$('#mail-settings-password16').value='';if(mailWS16.message){mailWS16.message.read_mode=body.read_mode;presentMail16(mailWS16.message)}});
 $('#editor').classList.add('wide','mail-settings-dialog16');$$('[data-mail-settings-tab16]').forEach(b=>b.onclick=()=>{$$('[data-mail-settings-tab16]').forEach(x=>x.classList.toggle('active',x===b));$$('[data-mail-settings-pane16]').forEach(p=>p.hidden=p.dataset.mailSettingsPane16!==b.dataset.mailSettingsTab16)});
 $('#mail-password-show16').onclick=()=>{const input=$('#mail-settings-password16');input.type=input.type==='password'?'text':'password';$('#mail-password-show16').textContent=input.type==='password'?'Показать пароль':'Скрыть пароль'};
 $('#mail-disconnect16').onclick=async()=>{if(!confirm('Отключить '+account.email+' от NexSearch? Письма останутся у почтового провайдера.'))return;try{await api('/api/mail/accounts/'+account.id,{method:'DELETE'});closeEditor();mailAccount16='';mailWS16.account='';await loadMail16()}catch(e){asyncError16(e)}};
}
const composeBeforeWorkspace16=composeMail16;composeMail16=async(draft={})=>{try{const accounts=(await api('/api/mail/accounts')).accounts,account=accounts.find(a=>a.id===(draft.account_id||mailAccount16))||accounts[0],signature=account?.settings?.signature||'';await composeBeforeWorkspace16({...draft,text:signature?signature+(draft.text?'\n\n'+draft.text:''):draft.text})}catch(e){asyncError16(e)}};

function drawMailAlerts16(){const area=$('#mail-alerts-items16');if(!area)return;const data=alertsData16.filter(n=>mailWS16.alerts==='all'||n.kind.startsWith(mailWS16.alerts+'.'));
 area.innerHTML=data.slice(0,35).map(n=>`<button type="button" class="mail-alert-card16 ${n.read_at?'':'unread'}" data-side-alert16="${n.id}"><small>${n.kind.startsWith('mail.')?'✉ Почта':n.kind.startsWith('task.')?'✓ Задача':n.kind.startsWith('client.')?'▥ Клиент':'⌕ Поиск'} · ${mailShortDate16(n.created_at)}</small><strong>${esc(n.title)}</strong><span>${esc(n.description)}</span></button>`).join('')||'<div class="mail-alert-empty16">Новых уведомлений нет</div>';
 area.querySelectorAll('button').forEach(b=>b.onclick=async()=>{const item=alertsData16.find(n=>n.id===b.dataset.sideAlert16);try{await api('/api/notifications/'+item.id+'/read',{method:'POST',body:'{}'});if(item.kind.startsWith('mail.')){const message=await api('/api/mail/messages/'+item.entity_id);mailAccount16=message.account_id;mailFolder16=message.folder;await loadMail16();if(view==='mail')presentMail16(message)}else if(item.kind.startsWith('task.'))await editTask14(await api('/api/tasks/'+item.entity_id));else if(item.kind==='search.finished')await show('search');await refreshNotifications16()}catch(e){mailError16(e)}});
}
const notificationsBeforeMailWorkspace16=refreshNotifications16;refreshNotifications16=async draw=>{await notificationsBeforeMailWorkspace16(draw);if(view==='mail')drawMailAlerts16()};
setInterval(async()=>{if(!user||view!=='mail'||dialogOpen||mailWS16.refreshing)return;mailWS16.refreshing=true;try{await loadMail16()}catch(e){mailError16(e)}finally{mailWS16.refreshing=false}},10000);
const editorBeforeMailWorkspace16=openEditor;openEditor=(...args)=>{$('#editor').classList.remove('mail-settings-dialog16');editorBeforeMailWorkspace16(...args)};
loadOlderMail16=async()=>{const button=$('#mail-older16'),account=mailAccount16,folder=mailFolder16,ticket=mailRequest16,sequence=++mailWS16.sequence,oldest=mailItems16.length?Math.min(...mailItems16.map(m=>m.uid)):null;if(!oldest)return;button.disabled=true;button.textContent='Загружаем…';
 try{const query=new URLSearchParams({account_id:account,folder,q:mailQuery16,unread:mailWS16.unread,before_uid:oldest});let data=await api('/api/mail/messages?'+query);
  if(!data.messages.length&&!mailQuery16){await api('/api/mail/accounts/'+account+'/sync',{method:'POST',body:JSON.stringify({folder,before_uid:oldest})});data=await api('/api/mail/messages?'+query)}
  if(view!=='mail'||ticket!==mailRequest16||sequence!==mailWS16.sequence||account!==mailAccount16||folder!==mailFolder16)return;
  const known=new Set(mailItems16.map(m=>m.id));mailItems16.push(...data.messages.filter(m=>!known.has(m.id)));mailRowsDraw16();button.textContent=data.messages.length?'Загрузить более ранние':'Более ранних писем нет';button.disabled=!data.messages.length;
 }catch(error){if(button.isConnected){button.disabled=false;button.textContent='Повторить загрузку'}throw error}};

const signOutBeforeMailWorkspace16=signOut;signOut=()=>{for(const request of mailSyncRequests16.values())request.controller.abort();mailSyncRequests16.clear();++mailWS16.accountsSequence;++mailWS16.sequence;mailWS16.account='';mailWS16.folder='';mailWS16.message=null;mailWS16.selected.clear();mailWS16.unread=false;mailWS16.alerts='all';signOutBeforeMailWorkspace16()};
