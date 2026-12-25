const taskDateKey = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'});
const taskDateLabelRu = new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',weekday:'short',day:'2-digit',month:'2-digit'});
const taskTimeLabelRu = new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
let taskListFilter='open', taskListSearch='';
const completingTasks=new Set();

function taskListGroup(task,now){
 if(task.status==='done')return 'done';
 if(task.status==='cancelled')return 'cancelled';
 const due=new Date(task.due_at);
 if(due<now)return 'late';
 return taskDateKey.format(due)===taskDateKey.format(now)?'today':'upcoming';
}

function renderTaskWorkspace(container){
 if(!container.querySelector('.tasks-workspace')){
  container.innerHTML=`<section class="tasks-workspace" aria-label="Рабочие задачи">
   <div class="tasks-toolbar">
    <div class="tasks-filters" role="group" aria-label="Показать задачи"></div>
    <button type="button" id="task-new" class="primary">+ Новая задача</button>
   </div>
   <label class="tasks-search"><input id="task-query" type="search" aria-label="Поиск задач" placeholder="Поиск по задачам" autocomplete="off"></label>
   <div id="task-list"></div>
  </section>`;
  const search=container.querySelector('#task-query');
  search.value=taskListSearch;
  search.oninput=()=>{taskListSearch=search.value;drawTaskGroups(container)};
  const filters=container.querySelector('.tasks-filters');
  filters.onclick=event=>{
   const filter=event.target.closest('[data-task-filter]');
   if(!filter)return;
   taskListFilter=filter.dataset.taskFilter;drawTaskGroups(container);
   filters.querySelector(`[data-task-filter="${taskListFilter}"]`).focus();
  };
  container.querySelector('#task-new').onclick=()=>editTask14();
  container.querySelector('#task-list').onclick=event=>{
   const button=event.target.closest('[data-complete-work-task],[data-open-work-task],[data-open-work-company]');
   if(!button)return;
   const {completeWorkTask,openWorkTask,openWorkCompany}=button.dataset;
   const task=taskRows.find(item=>item.id===(completeWorkTask||openWorkTask||openWorkCompany));
   if(!task)return;
   if(completeWorkTask)void completeWorkspaceTask(container,task,button);
   else if(openWorkCompany)openCompany162(task.company_id,()=>editTask14(task));
   else editTask14(task);
  };
 }
 drawTaskGroups(container);
}

async function completeWorkspaceTask(container,task,button){
 const {id,employee_id,company_id,order_id,title,description,due_at,priority,revision}=task;
 if(task.status!=='open'||completingTasks.has(id))return;
 const account=user.id,owner=workspaceOwner;
 const onTaskList=()=>user?.id===account&&view==='tasks'&&workspaceOwner===owner&&container.querySelector('.tasks-workspace');
 completingTasks.add(id);
 button.disabled=true;
 try{
  const saved=await api('/api/tasks/'+id,{method:'PUT',body:JSON.stringify({
   employee_id,company_id,order_id,title,description,due_at,priority,revision,status:'done',
  })});
  if(onTaskList())taskRows=taskRows.map(row=>row.id===id&&row.revision<saved.revision?{...row,...saved}:row);
 }catch(error){
  if(onTaskList()){
   notice(error.message,true);
   if(error.status===409)await load(nav).catch(error=>notice(error.message,true));
  }
 }finally{
  completingTasks.delete(id);
  button.disabled=false;
  if(onTaskList())drawTaskGroups(container);
 }
}

function drawTaskGroups(container){
 const now=new Date();
 const groups={late:'Просрочено',today:'Сегодня',upcoming:'Предстоит',done:'Выполнено',cancelled:'Отменено'};
 const entries=taskRows.map(task=>({task,group:taskListGroup(task,now)}));
 const search=taskListSearch.trim().toLocaleLowerCase('ru');
 const open=entries.filter(({task})=>task.status==='open').length;
 const tabs=[['open','Открытые',open],['late','Просроченные',entries.filter(e=>e.group==='late').length],['done','Выполненные',entries.filter(e=>e.group==='done').length],['all','Все',entries.length]];
 const filters=container.querySelector('.tasks-filters');
 if(!filters.childElementCount)filters.innerHTML=tabs.map(([key,label])=>`<button type="button" data-task-filter="${key}">${label}<span></span></button>`).join('');
 for(const [key,,count] of tabs){
  const button=filters.querySelector(`[data-task-filter="${key}"]`);
  button.setAttribute('aria-pressed',String(taskListFilter===key));
  button.firstElementChild.textContent=count;
 }
 const filtered=entries.filter(({task,group})=>{
  const status=taskListFilter==='all'||(taskListFilter==='open'?task.status==='open':group===taskListFilter);
  return status&&(!search||[task.title,task.company_name,task.description].join(' ').toLocaleLowerCase('ru').includes(search));
 });
 const card=task=>{
  const done=task.status==='done';
  const date=new Date(task.due_at);
  const when=taskDateLabelRu.format(date)+' · '+taskTimeLabelRu.format(date);
  const dot=`<span class="work-task-dot" aria-hidden="true">${done?'✓':task.priority==='high'?'!':''}</span>`;
  return `<article class="work-task-row">
    <div class="work-task-main">
     ${task.status==='open'?`<button type="button" class="work-task-check" data-complete-work-task="${esc(task.id)}" aria-label="Отметить выполненной: ${esc(task.title)}" title="Отметить выполненной" ${completingTasks.has(task.id)?'disabled':''}>${dot}</button>`:`<span class="work-task-check">${dot}</span>`}
     <button type="button" class="work-task-open" data-open-work-task="${esc(task.id)}">
      <span class="work-task-copy"><strong>${esc(task.title)}</strong>${task.description?`<small>${esc(task.description)}</small>`:''}</span>
      <time datetime="${esc(task.due_at)}">${esc(when)}</time><span class="work-task-arrow" aria-hidden="true">›</span>
     </button>
    </div>
    ${task.company_id?`<button type="button" class="work-task-company" data-open-work-company="${esc(task.id)}">${esc(task.company_name||'Карточка компании')} <span aria-hidden="true">›</span></button>`:''}
   </article>`;
 };
 const markup=Object.entries(groups).map(([key,label])=>{
  const list=filtered.filter(e=>e.group===key).map(e=>e.task).sort((a,b)=>Date.parse(a.due_at)-Date.parse(b.due_at));
  return list.length?`<section class="work-task-group" data-task-group="${key}"><h2>${label}</h2><div class="panel">${list.map(card).join('')}</div></section>`:'';
 }).join('')||`<p class="work-task-empty panel">${search?'Задачи не найдены':'В этой группе задач нет'}</p>`;
 const list=container.querySelector('#task-list');
 if(list.taskMarkup!==markup){list.innerHTML=markup;list.taskMarkup=markup}
}
