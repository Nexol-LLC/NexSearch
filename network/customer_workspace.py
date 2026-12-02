"""Company timelines and atomic, role-scoped reassignment of active clients."""
from uuid import UUID
from fastapi import Depends,HTTPException
from pydantic import Field
from psycopg import sql
from psycopg.types.json import Jsonb
from .api13 import Input
from .database import NotFound,Conflict
from .presentation import summary
from .notifications import notify
from fastapi.responses import Response

class Transfer(Input):
    employee_id:UUID
    revision:int=Field(ge=0)
    note:str=Field(default='',max_length=3000)
class Interaction(Input):description:str=Field(min_length=1,max_length=10000)

def install(app,db,employee):
    def company(user,ident):
        with db.transaction(user['id']) as c:
            row=c.execute('''SELECT co.id,co.payload,l.employee_id,l.status AS lead_status,l.called,l.call_note,l.called_at,l.revision,
              cl.stage,cl.revision AS stage_revision,cl.origin,cl.destination,cl.cargo,cl.weight_kg,COALESCE(cl.active,false) AS is_client,
              e.first_name AS owner_first_name,e.last_name AS owner_last_name
              FROM companies co JOIN employee_leads l ON l.company_id=co.id JOIN employees e ON e.id=l.employee_id
              LEFT JOIN employee_clients cl ON cl.company_id=co.id WHERE co.id=%s''',(ident,)).fetchone()
        if not row:raise NotFound('Компания недоступна: проверьте текущего ответственного')
        return {**summary(row.pop('payload')),**row}

    def may_manage(user,person):
        return user['role']=='director' or user['role']=='manager' and (str(person['id'])==str(user['id']) or person['role']=='logist' and person['department']==user['department'])

    @app.get('/api/clients/overview')
    def client_overview(employee_id:UUID|None=None,order:str='recent',user=Depends(employee)):
        if user['role'] not in ('manager','director'):raise HTTPException(403,'Общий канбан доступен руководителю отдела и генеральному директору')
        sorting={'recent':'cl.created_at DESC,co.id','stage':'lower(cl.stage),co.name,co.id','name':'co.name,co.id'}
        if order not in sorting:raise ValueError('Неизвестная сортировка')
        # Keep the normal actor context: PostgreSQL RLS restricts managers to
        # themselves and their department's logisticians, directors see everyone.
        with db.transaction(user['id']) as c:
            if employee_id:
                person=c.execute('SELECT id,role,department FROM employees WHERE id=%s',(employee_id,)).fetchone()
                if not person or not may_manage(user,person):raise NotFound('Сотрудник недоступен')
            rows=c.execute(f'''SELECT co.id,co.payload,l.employee_id,l.status AS lead_status,l.called,l.call_note,l.called_at,l.revision,
              cl.stage,cl.revision AS stage_revision,cl.origin,cl.destination,cl.cargo,cl.weight_kg,
              e.first_name AS owner_first_name,e.last_name AS owner_last_name
              FROM employee_clients cl JOIN employee_leads l ON l.company_id=cl.company_id AND l.employee_id=cl.employee_id
              JOIN companies co ON co.id=cl.company_id JOIN employees e ON e.id=cl.employee_id
              WHERE cl.active AND (%s::uuid IS NULL OR cl.employee_id=%s) ORDER BY {sorting[order]}''',(employee_id,employee_id)).fetchall()
            owners=c.execute('''SELECT e.id,e.first_name,e.last_name,count(*) AS client_count
              FROM employee_clients cl JOIN employees e ON e.id=cl.employee_id
              WHERE cl.active GROUP BY e.id,e.first_name,e.last_name ORDER BY lower(e.last_name),lower(e.first_name),e.id''').fetchall()
            saved=[r['name'] for r in c.execute('SELECT name FROM workspace_stages WHERE employee_id=%s ORDER BY position',(employee_id,))] if employee_id else []
        companies=[{**summary(r.pop('payload')),**r} for r in rows]
        stages=list(dict.fromkeys(saved+sorted({r['stage'] or 'В работе' for r in companies},key=str.casefold))) or ['В работе']
        return {'companies':companies,'stages':stages,'owners':owners}

    @app.get('/api/clients/overview/export')
    def export_overview(employee_id:UUID|None=None,order:str='recent',user=Depends(employee)):
        import io,xlsxwriter
        data=client_overview(employee_id,order,user);stream=io.BytesIO()
        with xlsxwriter.Workbook(stream,{'in_memory':True,'strings_to_formulas':False,'strings_to_urls':False}) as book:
            sheet=book.add_worksheet('Клиенты');columns=['Компания','ИНН','Ответственный','Этап','Регион','Телефоны','Почта','Откуда','Куда','Описание звонка']
            header=book.add_format({'bold':True,'bg_color':'#37316b','font_color':'white'})
            sheet.write_row(0,0,columns,header);sheet.freeze_panes(1,1);sheet.set_column(0,len(columns)-1,28)
            for row,c in enumerate(data['companies'],1):
                sheet.write_row(row,0,[c.get('name',''),c.get('inn',''),c['owner_first_name']+' '+c['owner_last_name'],c['stage'],c.get('region',''),'\n'.join(c.get('phones') or []),'\n'.join(c.get('emails') or []),c.get('origin',''),c.get('destination',''),c.get('call_note','')])
            sheet.autofilter(0,0,len(data['companies']),len(columns)-1)
        return Response(stream.getvalue(),media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',headers={'Content-Disposition':'attachment; filename=NexSearch-clients-overview.xlsx'})

    @app.get('/api/companies/{ident}')
    def get_company(ident:UUID,user=Depends(employee)):return company(user,ident)

    @app.get('/api/companies/{ident}/transfer-targets')
    def targets(ident:UUID,user=Depends(employee)):
        current=company(user,ident)
        if user['role'] not in ('manager','director'):raise HTTPException(403,'Передача доступна руководителю отдела и директору')
        if current['lead_status'] not in ('new','processing','taken'):raise Conflict('Компанию с этим статусом нельзя передать')
        with db.transaction(user['id']) as c:
            people=c.execute("SELECT id,first_name,last_name,role,department FROM employees WHERE active AND approved AND login<>'host' ORDER BY last_name,first_name").fetchall()
        return {'employees':[p for p in people if may_manage(user,p) and str(p['id'])!=str(current['employee_id'])]}

    @app.post('/api/companies/{ident}/transfer')
    def transfer(ident:UUID,body:Transfer,user=Depends(employee)):
        if user['role'] not in ('manager','director'):raise HTTPException(403,'Передача доступна руководителю отдела и директору')
        # Authorization, ownership change, tasks, contacts and audit share one commit.
        with db.transaction(admin=True) as c:
            lead=c.execute('SELECT * FROM employee_leads WHERE company_id=%s FOR UPDATE',(ident,)).fetchone()
            if not lead:raise NotFound('Клиент недоступен')
            source=c.execute('SELECT id,first_name,last_name,role,department FROM employees WHERE id=%s',(lead['employee_id'],)).fetchone()
            if not may_manage(user,source):raise NotFound('Клиент находится вне вашего отдела')
            target=c.execute("SELECT id,first_name,last_name,role,department FROM employees WHERE id=%s AND active AND approved AND login<>'host' FOR SHARE",(body.employee_id,)).fetchone()
            if not target or not may_manage(user,target):raise NotFound('Получатель недоступен в пределах вашей должности')
            if str(source['id'])==str(target['id']):raise Conflict('Этот сотрудник уже отвечает за клиента')
            if lead['revision']!=body.revision:raise Conflict('Карточка изменилась. Откройте её заново перед передачей')
            if lead['status'] not in ('new','processing','taken'):raise Conflict('Компанию с этим статусом нельзя передать')
            client=c.execute('DELETE FROM employee_clients WHERE company_id=%s RETURNING *',(ident,)).fetchone()
            in_work=lead['status']=='taken'
            if in_work and (not client or not client['active']):raise Conflict('Карточка клиента в работе недоступна')
            c.execute('UPDATE employee_leads SET employee_id=%s,revision=revision+1,updated_at=now() WHERE company_id=%s',(target['id'],ident))
            if client:
                client.update(employee_id=target['id'],revision=client['revision']+1)
                c.execute(sql.SQL('INSERT INTO employee_clients({}) VALUES({})').format(sql.SQL(',').join(map(sql.Identifier,client)),sql.SQL(',').join(sql.Placeholder() for _ in client)),tuple(client.values()))
            tasks=c.execute("UPDATE followup_tasks SET employee_id=%s,assigned_by=%s,revision=revision+1 WHERE company_id=%s AND status='open' RETURNING id",(target['id'],user['id'],ident)).fetchall()
            c.execute('UPDATE company_contacts SET employee_id=%s WHERE company_id=%s',(target['id'],ident))
            if tasks:c.execute("UPDATE notifications SET read_at=COALESCE(read_at,now()) WHERE employee_id=%s AND kind LIKE 'task.%%' AND entity_id=ANY(%s)",(source['id'],[str(t['id']) for t in tasks]))
            details={'from_employee_id':str(source['id']),'to_employee_id':str(target['id']),'from_name':source['first_name']+' '+source['last_name'],'to_name':target['first_name']+' '+target['last_name'],'description':body.note,'open_tasks':len(tasks)}
            c.execute("INSERT INTO audit_events(employee_id,kind,entity_id,details) VALUES(%s,'company.transfer',%s,%s)",(user['id'],str(ident),Jsonb(details)))
            name=c.execute('SELECT name FROM companies WHERE id=%s',(ident,)).fetchone()['name']
            for owner,title,text in [(target['id'],'Вам передан клиент' if in_work else 'Вам передана компания',name+' · от '+details['from_name']),(source['id'],'Клиент передан' if in_work else 'Компания передана',name+' · новый ответственный: '+details['to_name'])]:
                notify(c,owner,'client.transferred',title,text,ident)
        for person in (source,target):db.events.publish(person['id'],'company.transfer',person['role'],person['department'])
        return {'transferred':True,'employee_id':target['id'],'open_tasks':len(tasks)}

    @app.post('/api/companies/{ident}/interactions')
    def add_interaction(ident:UUID,body:Interaction,user=Depends(employee)):
        with db.transaction(admin=True) as c:
            owner=c.execute('SELECT e.id,e.role,e.department FROM employee_leads l JOIN employees e ON e.id=l.employee_id WHERE l.company_id=%s FOR SHARE OF l',(ident,)).fetchone()
            if not owner or not (str(owner['id'])==str(user['id']) or may_manage(user,owner)):raise NotFound('Компания недоступна')
            c.execute("INSERT INTO audit_events(employee_id,kind,entity_id,details) VALUES(%s,'company.note',%s,%s)",(user['id'],str(ident),Jsonb({'description':body.description})))
        db.events.publish(user['id'],'company.note',user['role'],user['department']);return {'saved':True}

    @app.get('/api/companies/{ident}/interactions')
    def interactions(ident:UUID,user=Depends(employee)):
        # Current client access grants its shared CRM history, never private email.
        with db.transaction(admin=True) as c:
            owner=c.execute('SELECT e.id,e.role,e.department FROM employee_leads l JOIN employees e ON e.id=l.employee_id WHERE l.company_id=%s FOR SHARE OF l',(ident,)).fetchone()
            if not owner or not (str(owner['id'])==str(user['id']) or may_manage(user,owner)):raise NotFound('История компании недоступна')
            calls=c.execute('SELECT r.*,e.first_name,e.last_name FROM call_records r JOIN employees e ON e.id=r.employee_id WHERE r.company_id=%s ORDER BY r.called_at DESC LIMIT 500',(ident,)).fetchall()
            events=c.execute('''SELECT a.*,e.first_name,e.last_name FROM audit_events a LEFT JOIN employees e ON e.id=a.employee_id
              WHERE (a.entity_id=%s AND (a.kind LIKE 'lead.%%' OR a.kind IN ('client.stage','company.contacts','company.transfer','company.note')))
              OR (a.details->>'company_id'=%s AND a.kind IN ('task.create','task.update','contact.create'))
              ORDER BY a.created_at DESC,a.id DESC LIMIT 500''',(str(ident),str(ident))).fetchall()
            tasks=c.execute('''SELECT t.*,e.first_name,e.last_name FROM followup_tasks t JOIN employees e ON e.id=t.employee_id
              WHERE t.company_id=%s AND NOT EXISTS(SELECT 1 FROM audit_events a WHERE a.kind='task.create' AND a.entity_id=t.id::text)
              ORDER BY t.created_at DESC LIMIT 500''',(ident,)).fetchall()
        items=[]
        for r in calls:items.append({'id':'call:'+str(r['id']),'kind':'call','at':r['called_at'],'title':r['result'],'description':r['description'],'actor':r['first_name']+' '+r['last_name'],'contact':r['contact_name'],'phone':r['phone']})
        labels={'client.stage':'Изменён этап','company.contacts':'Обновлены рабочие контакты','company.transfer':'Передан клиент','company.note':'Заметка','task.create':'Создана задача','task.update':'Изменена задача','contact.create':'Добавлено контактное лицо'}
        for r in events:
            d=r['details'];kind=r['kind'];description=d.get('description','');title=labels.get(kind,'Изменён статус компании')
            if kind=='client.stage':description=str(d.get('before',''))+' → '+str(d.get('after',''))
            elif kind=='company.transfer':description=d.get('from_name','')+' → '+d.get('to_name','')+('\n'+description if description else '')
            elif kind.startswith('task.'):description=d.get('title','')+(' · '+d['status'] if d.get('status') else '')+('\n'+description if description else '')
            elif kind=='company.contacts':description='Телефоны: '+', '.join(d.get('after',{}).get('phones',[]))+'\nПочта: '+', '.join(d.get('after',{}).get('emails',[]))
            elif kind.startswith('lead.'):description={'taken':'Взят в работу','refused':'Отказ','new':'Новый','processing':'В обработке'}.get(kind.split('.')[-1],kind)
            elif kind=='contact.create':description=d.get('name','')+' · '+d.get('phones','')+' · '+d.get('email','')
            items.append({'id':'audit:'+str(r['id']),'kind':kind,'at':r['created_at'],'title':title,'description':description,'actor':((r['first_name'] or '')+' '+(r['last_name'] or '')).strip() or 'Система'})
        for t in tasks:items.append({'id':'task:'+str(t['id']),'kind':'task.create','at':t['created_at'],'title':'Создана задача','description':t['title']+'\n'+t['description'],'actor':t['first_name']+' '+t['last_name']})
        items.sort(key=lambda i:(i['at'],i['id']),reverse=True)
        return {'interactions':items[:500],'limit':500}
