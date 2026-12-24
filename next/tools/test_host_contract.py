"""Real TLS + PostgreSQL contract tests. A new cluster per run; no work data."""
from pathlib import Path
from uuid import uuid4,UUID
import hashlib, json, os, subprocess, sys, time
from urllib.parse import quote
import pytest, requests
import io,zipfile
import shutil
from concurrent.futures import ThreadPoolExecutor

ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT))
from network.database import Database
from network.auth import HASHER, digest
from network.postgres_runtime import start_postgres,stop_postgres
from network.tls import identity
from network.client import PinnedAdapter
from psycopg.conninfo import conninfo_to_dict
from psycopg.types.json import Jsonb

@pytest.fixture(scope='module')
def service():
    home=ROOT/'next/local-data'/('host-contract-'+uuid4().hex)
    home.mkdir(parents=True)
    runtime=Path(os.environ.get('NEXSEARCH_TEST_POSTGRES',ROOT/'preview/HostWindows/postgres'))
    dsn=start_postgres(home,runtime,int(os.environ.get('NEXSEARCH_CONTRACT_PG_PORT','54359')))
    db=Database(dsn)
    with db.transaction(admin=True) as c:
        for name in ('schema.sql','schema14.sql','schema15.sql','schema16.sql','schema17.sql','schema18.sql','schema19.sql','schema20.sql'):
            c.execute((ROOT/'network'/name).read_text(encoding='utf8'))
    trust,cert,key=identity(home/'identity')
    info=conninfo_to_dict(dsn)
    url='postgres://'+quote(info['user'],safe='')+':'+quote(info['password'],safe='')+'@127.0.0.1:'+info['port']+'/'+info['dbname']
    bind='127.0.0.1:'+os.environ.get('NEXSEARCH_CONTRACT_PORT','18744')
    config={'database_url':url,'host_id':trust['host_id'],'bind':bind,'tls_cert':str(cert),'tls_key':str(key),'secret_file':str(home/'host-secrets.enc'),'web_dir':str(ROOT/'network/web'),'pack_dir':str(ROOT/'pack'),'update_dir':str(home/'updates'),'source_access':os.environ.get('NEXSEARCH_CONTRACT_SOURCE_ACCESS')=='1'}
    file=home/'config.json';file.write_text(json.dumps(config),encoding='utf8')
    out=(home/'server.log').open('wb');env={**os.environ,'NEXSEARCH_HOST_CONFIG':str(file)}
    binary=os.environ.get('NEXSEARCH_TEST_HOST_BIN',str(ROOT/'next/target/debug/nexsearch-host.exe'))
    process=subprocess.Popen([binary],env=env,stdout=out,stderr=out,creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)
    session=requests.Session();session.trust_env=False;session.mount('https://',PinnedAdapter(trust['fingerprint']))
    base='https://'+bind
    try:
        for _ in range(200):
            if process.poll() is not None:raise AssertionError((home/'server.log').read_text(errors='replace'))
            try:
                if session.get(base+'/health',timeout=1).status_code==200:break
            except requests.RequestException:pass
            time.sleep(.1)
        else:raise AssertionError('Native TLS host did not start')
        yield session,base,db,home
    finally:
        process.terminate()
        try:process.wait(timeout=10)
        except subprocess.TimeoutExpired:process.kill();process.wait()
        out.close();session.close();db.close();stop_postgres(home,runtime)

@pytest.fixture(scope='module')
def people(service):
    session,base,db,_=service;people={}
    # An old-format password and bearer session must work without re-registration.
    with db.transaction(admin=True) as c:
        for name,role,department in [('alice','logist','one'),('bob','logist','one'),('outside','logist','two'),('manager','manager','one'),('director','director','main')]:
            ident=uuid4();token='old-session-'+uuid4().hex
            c.execute('INSERT INTO employees(id,login,first_name,last_name,password_hash,role,requested_role,department,approved) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,true)',(ident,name,name,'Сотрудник',HASHER.hash('legacy-password-123'),role,role,department))
            c.execute("INSERT INTO sessions(token_hash,employee_id,device_id,expires_at) VALUES(%s,%s,%s,now()+interval '30 days')",(digest(token),ident,'legacy-'+name))
            people[name]={'id':str(ident),'headers':{'Authorization':'Bearer '+token}}
    return people

def request(service,people,name,method,path,**kwargs):
    session,base,_,_=service
    return session.request(method,base+path,headers=people[name]['headers'],timeout=10,**kwargs)

def test_assistant_chat_deletion_erases_turns_and_preserves_other_chats(service,people):
    _,_,db,_=service
    deleted,keep,turn=uuid4(),uuid4(),uuid4()
    owner=people['alice']['id']
    with db.transaction(employee=owner) as conn:
        for ident in (deleted,keep):
            conn.execute("INSERT INTO assistant_chats(employee_id,id,title) VALUES(%s,%s,'Проверка истории')",(owner,ident))
            conn.execute(
                "INSERT INTO assistant_chat_turns(employee_id,chat_id,id,message,answer) VALUES(%s,%s,%s,'Тест',%s)",
                (owner,ident,turn,Jsonb({'state':'reply','text':'Тестовый ответ'})))
    path='/api/assistant/chats/'+str(deleted)
    assert request(service,people,'bob','DELETE',path).status_code==404
    assert request(service,people,'alice','GET',path).json()['log'][1]['text']=='Тестовый ответ'
    result=request(service,people,'alice','DELETE',path)
    assert result.status_code==200 and result.json()['deleted'],result.text
    assert request(service,people,'alice','GET',path).status_code==404
    visible=request(service,people,'alice','GET','/api/assistant/chats').json()['chats']
    assert str(deleted) not in {chat['id'] for chat in visible}
    assert str(keep) in {chat['id'] for chat in visible}
    with db.transaction(employee=owner) as conn:
        assert not conn.execute("SELECT 1 FROM assistant_chat_turns WHERE chat_id=%s",(deleted,)).fetchone()
        assert conn.execute("SELECT title,state FROM assistant_chats WHERE id=%s",(deleted,)).fetchone()=={'title':'','state':{}}

def test_existing_password_and_session_are_accepted_without_hash_leaks(service,people):
    session,base,_,_=service
    assert session.get(base+'/api/me',timeout=5).status_code==401
    me=request(service,people,'alice','GET','/api/me');assert me.status_code==200,me.text
    assert me.json()['employee']['id']==people['alice']['id']
    assert 'password_hash' not in me.text and 'old-session-' not in me.text
    login=session.post(base+'/api/auth/login',json={'login':'alice','password':'legacy-password-123','device_id':'new-native-device','computer_name':'Native contract'},timeout=10)
    assert login.status_code==200,login.text
    assert len(login.json()['token'])>=40
    assert 'password_hash' not in login.text
    wrong=session.post(base+'/api/auth/login',json={'login':'alice','password':'wrong','device_id':'invalid-device'},timeout=10)
    assert wrong.status_code==401

def test_director_can_reset_an_employee_password_and_revoke_every_session(service, people):
    session, base, db, _ = service
    old_password = 'old-password-123'
    new_password = ' новая фраза 123 '
    account = session.post(base+'/api/auth/register', json={
        'login': 'password-reset-fixture', 'first_name': 'Проверка', 'last_name': 'Пароля',
        'password': old_password, 'device_id': 'reset-original', 'computer_name': 'Original',
    }, timeout=10)
    account.raise_for_status()
    employee = account.json()['employee']
    path = '/api/admin/employees/'+employee['id']+'/password'

    def login(password):
        return session.post(base+'/api/auth/login', json={
            'login': employee['login'], 'password': password, 'device_id': 'reset-second',
            'computer_name': 'Second',
        }, timeout=10)

    two = login(old_password)
    two.raise_for_status()
    tokens = [account.json()['token'], two.json()['token']]
    for role, allowed in [('manager', False), ('director', True)]:
        listing = request(service, people, role, 'GET', '/api/admin/employees')
        assert listing.json()['can_reset_password'] is allowed
    for role in ['alice', 'manager']:
        assert request(service, people, role, 'PATCH', path, json={'password': new_password}).status_code == 403
    assert request(service, people, 'director', 'PATCH', path, json={'password': 'short'}).status_code == 422

    reset = request(service, people, 'director', 'PATCH', path, json={'password': new_password})
    assert reset.status_code == 200 and reset.json() == {'updated': True}, reset.text
    for token in tokens:
        assert session.get(base+'/api/me', headers={'Authorization': 'Bearer '+token}, timeout=5).status_code == 401
    assert login(old_password).status_code == 401
    new_login = login(new_password)
    assert new_login.status_code == 200 and new_login.json()['employee']['id'] == employee['id']
    assert 'password_hash' not in new_login.text
    with db.transaction(admin=True) as conn:
        event = conn.execute("SELECT employee_id, details FROM audit_events WHERE kind='employee.password_reset' AND entity_id=%s", (employee['id'],)).fetchall()
        assert event == [{'employee_id': UUID(people['director']['id']), 'details': {}}]

@pytest.fixture(scope='module')
def company(service,people):
    _,_,db,_=service;ident=uuid4();other=uuid4()
    with db.transaction(admin=True) as c:
        for uid,name,owner,inn in [(ident,'Компания контактов',people['alice']['id'],'7700000016'),(other,'Другой отдел',people['outside']['id'],'7700000023')]:
            c.execute("INSERT INTO companies(id,name,inn,payload,active_verified,verified_at) VALUES(%s,%s,%s,%s,true,now())",(uid,name,inn,Jsonb({'name':name,'inn':inn,'phones':['+7 495 100-10-10'],'emails':['source@example.org'],'region':'Москва'})))
            c.execute("INSERT INTO employee_leads(company_id,employee_id,status,called) VALUES(%s,%s,'taken',true)",(uid,owner))
            c.execute('INSERT INTO employee_clients(company_id,employee_id,stage) VALUES(%s,%s,%s)',(uid,owner,'Переговоры'))
    return str(ident),str(other)

def test_company_privacy_and_department_kanban(service,people,company):
    ident,outside=company
    assert request(service,people,'bob','GET','/api/companies/'+ident).status_code==404
    assert request(service,people,'manager','GET','/api/companies/'+ident).status_code==200
    assert request(service,people,'manager','GET','/api/companies/'+outside).status_code==404
    assert request(service,people,'alice','GET','/api/clients/overview').status_code==403
    overview=request(service,people,'manager','GET','/api/clients/overview');assert overview.status_code==200,overview.text
    assert {r['id'] for r in overview.json()['companies']}=={ident}
    assert request(service,people,'director','GET','/api/clients/overview').status_code==200

def test_added_contacts_are_revision_checked_private_and_keep_sources(service,people,company):
    ident,_=company;path='/api/leads/'+ident+'/contacts'
    body={'phones':[' +7 900 200-20-20 ','+7 900 200-20-20'],'emails':['working@example.org'],'revision':0}
    assert request(service,people,'bob','PATCH',path,json=body).status_code in (403,404)
    result=request(service,people,'alice','PATCH',path,json=body);assert result.status_code==200,result.text
    assert result.json()['contacts_revision']==1 and len(result.json()['phones'])==1
    assert request(service,people,'alice','PATCH',path,json=body).status_code==409
    card=request(service,people,'alice','GET','/api/companies/'+ident).json()
    assert card['phones']==['+7 900 200-20-20'] and card['source_contacts']['phones']==['+7 495 100-10-10']
    added=request(service,people,'alice','POST','/api/contacts',json={'company_id':ident,'name':'Анна','phones':'+7 900 333-44-55','email':'person@example.org'})
    assert added.status_code==200,added.text
    assert request(service,people,'alice','GET','/api/contacts?company_id='+ident).json()['contacts'][0]['email']=='person@example.org'
    assert request(service,people,'bob','GET','/api/contacts?company_id='+ident).status_code==404
    invalid=request(service,people,'alice','PATCH',path,json={**body,'revision':1,'emails':['bad\nheader@example.org']});assert invalid.status_code==422

def test_leader_can_transfer_new_company_from_search_without_taking_it(service,people):
    _,_,db,_=service
    ident=uuid4()
    with db.transaction(admin=True) as conn:
        conn.execute('INSERT INTO companies(id,name,inn,payload) VALUES(%s,%s,%s,%s)',(ident,'Новый контрагент','7700000030',Jsonb({'name':'Новый контрагент'})))
        conn.execute("INSERT INTO employee_leads(company_id,employee_id,status) VALUES(%s,%s,'new')",(ident,people['manager']['id']))
    path='/api/companies/'+str(ident)
    card=request(service,people,'manager','GET',path).json()
    assert card['lead_status']=='new' and not card['is_client']
    targets=request(service,people,'manager','GET',path+'/transfer-targets')
    assert targets.status_code==200,targets.text
    ids={p['id'] for p in targets.json()['employees']}
    assert people['bob']['id'] in ids and people['outside']['id'] not in ids
    body={'employee_id':people['bob']['id'],'revision':card['revision']}
    assert request(service,people,'bob','POST',path+'/transfer',json=body).status_code==403
    result=request(service,people,'manager','POST',path+'/transfer',json=body)
    assert result.status_code==200,result.text
    new_card=request(service,people,'bob','GET',path).json()
    assert new_card['lead_status']=='new' and not new_card['is_client'] and not new_card['called']
    with db.transaction(admin=True) as conn:
        assert conn.execute('SELECT employee_id FROM employee_leads WHERE company_id=%s',(ident,)).fetchone()['employee_id']==UUID(people['bob']['id'])
        assert not conn.execute('SELECT 1 FROM employee_clients WHERE company_id=%s',(ident,)).fetchone()


def test_transfer_is_atomic_and_preserves_contacts_stage_and_history(service,people,company):
    ident,_=company;path='/api/companies/'+ident+'/transfer'
    card=request(service,people,'manager','GET','/api/companies/'+ident).json()
    body={'employee_id':people['bob']['id'],'revision':card['revision'],'note':'Передача с сохранением истории'}
    assert request(service,people,'alice','POST',path,json=body).status_code==403
    assert request(service,people,'manager','POST',path,json={**body,'employee_id':people['outside']['id']}).status_code==404
    assert request(service,people,'manager','POST',path,json={**body,'revision':999}).status_code==409
    result=request(service,people,'manager','POST',path,json=body);assert result.status_code==200,result.text
    assert request(service,people,'alice','GET','/api/companies/'+ident).status_code==404
    card=request(service,people,'bob','GET','/api/companies/'+ident).json();assert card['stage']=='Переговоры' and card['emails']==['working@example.org']
    assert len(request(service,people,'bob','GET','/api/contacts?company_id='+ident).json()['contacts'])==1
    history=request(service,people,'bob','GET','/api/companies/'+ident+'/interactions');assert history.status_code==200,history.text
    assert any(r['kind']=='company.transfer' for r in history.json()['interactions'])


@pytest.fixture(scope='module')
def mailbox_cache(service,people):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    _,_,db,home=service
    account,message=uuid4(),uuid4();owner=people['alice']['id']
    # Exact 1.6.7 encrypted password layout; a new host must keep this readable.
    key=hashlib.sha256((home/'identity'/'host-key.pem').read_bytes()+b'NexSearch personal mail 1.6').digest()
    nonce=os.urandom(12);secret=nonce+AESGCM(key).encrypt(nonce,b'fixture-app-password',f'{owner}:{account}'.encode())
    with db.transaction(admin=True) as c:
        c.execute('INSERT INTO mail_accounts(id,employee_id,email,login,label,imap_host,smtp_host,secret,folders) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s)',(account,owner,'me@example.org','me@example.org','Личная почта','imap.example.org','smtp.example.org',secret,Jsonb([{'id':'INBOX','name':'Входящие','selectable':True}])) )
        c.execute("INSERT INTO mail_messages(id,employee_id,account_id,folder,uidvalidity,uid,subject,sender,recipients,addresses,seen,body_text,body_html,content_version) VALUES(%s,%s,%s,'INBOX','42',1,'Сохранённое письмо','a@example.org','[]',ARRAY['a@example.org'],true,'Старый текст','<p>Сохранённый HTML</p>',2)",(message,owner,account))
    return str(account),str(message)


def test_native_mail_opens_old_cache_and_remains_private_even_from_director(service,people,mailbox_cache):
    account,message=mailbox_cache
    read=request(service,people,'alice','GET','/api/mail/messages/'+message)
    assert read.status_code==200,read.text
    assert read.json()['body_text']=='Старый текст'
    assert '<p>Сохранённый HTML</p>'==read.json()['body_html']
    assert 'uidvalidity' not in read.json() and 'employee_id' not in read.json()
    public=request(service,people,'alice','GET','/api/mail/accounts')
    assert public.status_code==200 and len(public.json()['accounts'])==1
    assert 'secret' not in public.text and 'fixture-app-password' not in public.text
    listing=request(service,people,'alice','GET','/api/mail/messages?account_id='+account).json()['messages']
    assert listing[0]['id']==message and listing[0]['preview']=='Старый текст' and listing[0]['attachment_count']==0
    for person in ('bob','manager','director'):
        assert request(service,people,person,'GET','/api/mail/messages/'+message).status_code==404
        assert request(service,people,person,'GET','/api/mail/accounts').json()['accounts']==[]
        assert request(service,people,person,'POST',f'/api/mail/accounts/{account}/sync',json={}).status_code==404
        assert request(service,people,person,'PATCH',f'/api/mail/accounts/{account}/settings',json={'read_mode':'text'}).status_code==404


@pytest.mark.skipif(os.environ.get('NEXSEARCH_TEST_LIVE_MAIL')!='1',reason='Requires the configured live local model')
def test_assistant_reads_own_mail_and_refreshes_access_to_history(service,people,mailbox_cache):
    session,base,db,_=service
    account,_=mailbox_cache
    mailbox=uuid4();alice=people['alice']['id']
    with db.transaction(admin=True) as conn:
        conn.execute("""INSERT INTO mail_messages(id,employee_id,account_id,folder,uidvalidity,uid,subject,sender,addresses,seen,body_text)
           VALUES(%s,%s,%s,'INBOX','42',123,'Перенос рейса для СеверТранс','dispatcher@severtrans.example',
           ARRAY['dispatcher@severtrans.example'],false,'Погрузка назначена на 14:20. Водителю нужно привезти доверенность ТЛК.')""",(mailbox,alice,account))
    def ask(who,chat,message,**context):
        response=session.post(base+'/api/assistant/conversation',headers=people[who]['headers'],
                              json={'chat_id':str(chat),'turn_id':str(uuid4()),'message':message,**context},timeout=85)
        assert response.status_code==200,response.text
        return response.json()
    chat=uuid4()
    picked=ask('alice',chat,'На какое время назначена погрузка в этом письме?',mail_message=str(mailbox))
    assert picked['state']=='mail_summary' and picked['points'],picked
    assert '14:20' in json.dumps(picked,ensure_ascii=False)
    assert any(s['id']==str(mailbox) for p in picked['points'] for s in p['sources'])
    searched=ask('alice',uuid4(),'Найди у меня в почте письмо от dispatcher@severtrans.example. Что должен привезти водитель?')
    assert searched['state']=='mail_summary' and 'ТЛК' in json.dumps(searched,ensure_ascii=False),searched
    blocked=ask('director',uuid4(),'На какое время назначена погрузка в этом письме?',mail_message=str(mailbox))
    assert blocked['state']=='reply' and '14:20' not in str(blocked)
    with db.transaction(admin=True) as conn:
        conn.execute('UPDATE mail_accounts SET enabled=false WHERE id=%s',(account,))
    try:
        result=request(service,people,'alice','GET','/api/assistant/chats/'+str(chat)).json()
        assert '14:20' not in str(result) and 'Источники этого ответа больше не доступны' in str(result)
    finally:
        with db.transaction(admin=True) as conn:
            conn.execute('UPDATE mail_accounts SET enabled=true WHERE id=%s',(account,))
            conn.execute('DELETE FROM mail_messages WHERE id=%s',(mailbox,))


@pytest.mark.skipif(os.environ.get('NEXSEARCH_TEST_LIVE_MAIL')!='1',reason='Requires the configured live local model')
def test_work_dialogue_remembers_registry_and_deal_without_exposing_other_accounts(service,people):
    session,base,db,_=service
    company,deal=uuid4(),uuid4()
    owner=people['alice']['id']
    with db.transaction(admin=True) as conn:
        conn.execute("INSERT INTO company_checks(inn,payload,expires_at) VALUES(%s,%s,now()+interval '1 hour') ON CONFLICT(inn) DO NOTHING",
                     ('3525331632',Jsonb({'inn':'3525331632','name':'ООО Меховая мануфактура Овечкинъ','status':'Действует'})))
        conn.execute("INSERT INTO companies(id,name,inn,payload) VALUES(%s,'Транспортная компания Северный Мост',NULL,'{}')",(company,))
        conn.execute("INSERT INTO employee_leads(company_id,employee_id,status) VALUES(%s,%s,'taken')",(company,owner))
        conn.execute("INSERT INTO employee_clients(company_id,employee_id) VALUES(%s,%s)",(company,owner))
        conn.execute("INSERT INTO deals(id,employee_id,company_id,title,details) VALUES(%s,%s,%s,'Рейс с запчастями',%s)",
                     (deal,owner,company,Jsonb({'origin':'Казань','destination':'Пермь','cargo':'Запчасти'})))
    def dialogue(who,*messages):
        chat=uuid4();previous=None;answers=[]
        for message in messages:
            response=session.post(base+'/api/assistant/conversation',headers=people[who]['headers'],
                json={'chat_id':str(chat),'turn_id':str(uuid4()),'previous_turn':previous,'message':message},timeout=90)
            assert response.ok,response.text
            answer=response.json();answers.append(answer);previous=answer['turn']
        return answers
    external=dialogue('alice','Привет, что у нас по этому клиенту 3525331632','И какие у нас с ним сделки?')
    assert external[1]['state']=='work_reply' and not external[1].get('question')
    assert 'овечкин' in external[1]['text'].lower() or '3525331632' in external[1]['text']
    work=dialogue('alice','Что мы возим для компании Северный Мост?','Куда именно идёт эта машина?')
    assert work[1]['state']=='work_reply' and 'перм' in work[1]['text'].lower() and not work[1].get('question'),work
    private=dialogue('outside','Куда идёт рейс с запчастями для компании Северный Мост?')[0]
    assert 'Пермь' not in private.get('text','') and not any(a['id']==str(deal) for a in private.get('actions',[]))
    unrelated=dialogue('alice','Напиши школьное сочинение про Ромео и Джульетту')[0]
    assert unrelated['state']=='reply' and 'логиста' in unrelated.get('text','')
    with db.transaction(admin=True) as conn:
        conn.execute('DELETE FROM deals WHERE id=%s',(deal,))
        conn.execute('DELETE FROM employee_clients WHERE company_id=%s',(company,))
        conn.execute('DELETE FROM employee_leads WHERE company_id=%s',(company,))
        conn.execute('DELETE FROM companies WHERE id=%s',(company,))


def test_native_mail_settings_and_failure_release_account_lock(service,people,mailbox_cache):
    account,_=mailbox_cache;path=f'/api/mail/accounts/{account}'
    result=request(service,people,'alice','PATCH',path+'/settings',json={'read_mode':'html','signature':'С уважением','notifications':False,'sync_folders':['INBOX']})
    assert result.status_code==200,result.text
    assert result.json()['saved'] is True
    invalid=request(service,people,'alice','PATCH',path+'/settings',json={'read_mode':'active-script'})
    assert invalid.status_code==422,invalid.text
    for _ in range(2):
        failed=request(service,people,'alice','POST',path+'/sync',json={})
        assert failed.status_code==503,failed.text
        assert failed.json().get('syncing') is not True
    saved=request(service,people,'alice','GET','/api/mail/accounts').json()['accounts'][0]
    assert saved['settings']['read_mode']=='html' and saved['last_error']


@pytest.mark.skipif(os.environ.get('NEXSEARCH_TEST_LIVE_MAIL')!='1',reason='Requires the configured live local model')
def test_assistant_saves_registry_company_in_clients_with_status_and_call(service,people):
    session,base,db,_=service
    inn='3525331632'
    with db.transaction(admin=True) as conn:
        card={'inn':inn,'name':'ООО Меховая мануфактура Овечкинъ','status':'Действует',
              'verification':{'active':True},'region':'Вологодская область'}
        conn.execute("""INSERT INTO company_checks(inn,payload,expires_at) VALUES(%s,%s,now()+interval '1 hour')
                        ON CONFLICT(inn) DO UPDATE SET payload=EXCLUDED.payload,expires_at=EXCLUDED.expires_at""",
                     (inn,Jsonb(card)))
    chat=str(uuid4());previous=None
    def say(message, who='alice', chat_id=chat, last=None, turn=None):
        body={'chat_id':chat_id,'turn_id':str(turn or uuid4()),'previous_turn':last,'message':message}
        return session.post(base+'/api/assistant/conversation',headers=people[who]['headers'],json=body,timeout=90)
    found=say(f'Привет, расскажи что у нас по этому клиенту ИНН {inn}')
    assert found.ok,found.text
    previous=found.json()['turn']
    first=say('Давай, оформляй базу, я ему звонил, он пока в обработке',last=previous)
    assert first.ok and first.json()['state']=='client_saved',first.text
    saved=first.json()
    company=saved['company']['id']
    clients=request(service,people,'alice','GET','/api/clients').json()['companies']
    record=next(c for c in clients if c['id']==company)
    assert record['is_client'] and record['lead_status']=='processing' and record['called'] and record['called_at']
    next_turn=uuid4()
    repeat=lambda: say('Добавь его в клиентскую базу с статусом в обработке',last=saved['turn'],turn=next_turn)
    second=repeat()
    assert second.ok and second.json()['company']['id']==company,second.text
    assert repeat().json()==second.json()
    conflict=say(f'Добавь компанию с ИНН {inn} в мою клиентскую базу',who='bob',chat_id=str(uuid4()))
    assert conflict.status_code==409,conflict.text
    assert all(c['id']!=company for c in request(service,people,'bob','GET','/api/clients').json()['companies'])
    edited=request(service,people,'alice','PATCH',f'/api/leads/{company}',json={
        'status':'processing','called':True,'call_note':'Договорились созвониться','revision':record['revision']})
    assert edited.ok and edited.json()['is_client'],edited.text
    visible=request(service,people,'alice','GET','/api/clients').json()['companies']
    assert sum(c['id']==company for c in visible)==1
    history=request(service,people,'alice','GET',f'/api/companies/{company}/interactions').json()['interactions']
    assert sum(r['kind']=='client.added' for r in history)==1
    assert sum(r['kind']=='call' for r in history)==2
    assert any('В обработке' in r['description'] and 'Звонок отмечен' in r['description'] for r in history)
    assert all('company_id' not in r['description'] and 'details' not in r for r in history)


def test_pending_registration_can_check_approval_but_cannot_read_business_data(service):
    session,base,_,_=service
    register=session.post(base+'/api/auth/register',json={'first_name':'Новый','last_name':'Сотрудник','password':'  significant spaces  ','device_id':'pending-device'},timeout=10)
    assert register.status_code==200,register.text
    headers={'Authorization':'Bearer '+register.json()['token']}
    status=session.get(base+'/api/auth/status',headers=headers,timeout=5)
    assert status.status_code==200 and status.json()['approved'] is False
    assert session.get(base+'/api/leads',headers=headers,timeout=5).status_code==403
    login=register.json()['employee']['login']
    entered=session.post(base+'/api/auth/login',json={'login':login,'password':'  significant spaces  ','device_id':'pending-device2'},timeout=10)
    assert entered.status_code==200,entered.text
    trimmed=session.post(base+'/api/auth/login',json={'login':login,'password':'significant spaces','device_id':'pending-device3'},timeout=10)
    assert trimmed.status_code==401


def test_native_host_serves_interface_without_exposing_server_sources(service):
    session,base,_,_=service
    page=session.get(base+'/',timeout=5)
    assert page.status_code==200 and '<!doctype html>' in page.text.lower()
    assert '<title>NexSearch</title>' in page.text and 'NexSearch 2.0' not in page.text
    assert page.headers['X-Content-Type-Options']=='nosniff'
    script=session.get(base+'/assets/app.js',timeout=5)
    assert script.status_code==200 and 'javascript' in script.headers['Content-Type']
    models=session.get(base+'/pack/src/models.js',timeout=5)
    assert models.status_code==200 and 'cargoRotationAllowed' in models.text
    for path in ('/assets/%2e%2e/schema.sql','/pack/%2e%2e/network/schema.sql','/schema.sql','/config.json'):
        response=session.get(base+path,timeout=5)
        assert response.status_code in (400,404),path
        assert 'CREATE TABLE' not in response.text


def test_native_host_distributes_prepared_employee_package_only_after_login(service,people):
    session,base,_,home=service;updates=home/'updates';cache=updates/'packages';cache.mkdir(parents=True,exist_ok=True)
    # Distribution contract only. Signature validation belongs to the separate
    # privileged preparer and employee installer, not this fixture.
    payload=b'fixture package stream: not a release';digest=hashlib.sha256(payload).hexdigest()
    package={'version':'2.0.0','source_commit':'a'*40,'sha256':digest,'size_bytes':len(payload)}
    (cache/(digest+'.zip')).write_bytes(payload)
    (updates/'status.json').write_text(json.dumps({'checked_at':'2026-11-11T07:00:00+00:00','packages':{'EmployeeWindows':package}}),encoding='utf8')
    assert session.get(base+'/api/update/info',timeout=5).status_code==401
    info=request(service,people,'alice','GET','/api/update/info')
    assert info.status_code==200 and info.json()['available'] and info.json()['sha256']==digest
    path='/api/update/package?platform=EmployeeWindows&sha256='+digest
    assert session.get(base+path,timeout=5).status_code==401
    download=request(service,people,'alice','GET',path)
    assert download.status_code==200 and download.content==payload
    assert download.headers['Content-Type']=='application/zip'
    assert request(service,people,'alice','GET','/api/update/package?sha256=../../config.json').status_code==409
    assert request(service,people,'director','GET','/api/update/info?platform=HostUbuntu').status_code==400
    package['requires_host_commit']=package['source_commit']
    status={'packages':{'EmployeeWindows':package},'host_runtime':'rust','host_installed':{'source_commit':'b'*40}}
    (updates/'status.json').write_text(json.dumps(status),encoding='utf8')
    assert not request(service,people,'alice','GET','/api/update/info').json()['available']
    assert request(service,people,'alice','GET',path).status_code==409
    status['host_installed']['source_commit']=package['source_commit']
    (updates/'status.json').write_text(json.dumps(status),encoding='utf8')
    assert request(service,people,'alice','GET','/api/update/info').json()['available']
    (cache/(digest+'.zip')).write_bytes(b'partial')
    assert request(service,people,'alice','GET',path).status_code==503

def test_native_status_diagnostics_and_backup_history_keep_credentials_private(service,people):
    for route in ('/api/host/status','/api/diagnostics'):
        result=request(service,people,'alice','GET',route)
        assert result.status_code==200,result.text
        assert result.json()['runtime']=='rust'
        assert not any(word in result.text.lower() for word in ('password','database_url','private_key','old-session-'))
    assert request(service,people,'alice','GET','/api/admin/backups').status_code==403
    assert request(service,people,'director','GET','/api/admin/backups').status_code==200

@pytest.mark.skipif(sys.platform!='win32',reason='real DPAPI and Windows installer handoff')
def test_employee_downloads_and_installs_native_update_over_pinned_tls(service,people,tmp_path):
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    from cryptography.hazmat.primitives import serialization
    from network import secure_store
    session,base,_,host_home=service
    program=tmp_path/'program';home=tmp_path/'employee';program.mkdir();home.mkdir()
    helper=Path(os.environ.get('NEXSEARCH_TEST_NATIVE_HELPER',ROOT/'next/target/debug/nexsearch-maintenance.exe'));assert helper.is_file()
    shutil.copy2(helper,program/'NexSearch Maintenance.exe')
    trust=json.loads((host_home/'identity/host-identity.json').read_text())
    (program/'client-trust.json').write_text(json.dumps(trust))
    key=Ed25519PrivateKey.generate();(program/'updates-public.pem').write_bytes(key.public_key().public_bytes(serialization.Encoding.PEM,serialization.PublicFormat.SubjectPublicKeyInfo))
    (program/'NexSearch.exe').write_bytes(b'old-program-fixture');(program/'package-info.json').write_text(json.dumps({'version':'1.6.7','source_commit':'before'}))
    token=people['alice']['headers']['Authorization'][7:]
    secure_store.write(home/'employee.sec',{'token':token,'device_id':'old-device','host_url':base,'connection_preference':'auto'})
    before=(home/'employee.sec').read_bytes()
    files={'NexSearch.exe':b'new-program-fixture','package-info.json':json.dumps({'version':'2.0.0','source_commit':'native-integration','runtime':'rust'}).encode()}
    manifest={'role':'EmployeeWindows','schema':19,'version':'2.0.0','source_commit':'native-integration','runtime':'rust','files':{'EmployeeWindows/'+n:hashlib.sha256(v).hexdigest() for n,v in files.items()}}
    raw=json.dumps(manifest,sort_keys=True).encode();payload=io.BytesIO()
    with zipfile.ZipFile(payload,'w',zipfile.ZIP_DEFLATED) as z:
        z.writestr('release.json',raw);z.writestr('release.sig',key.sign(raw))
        for name,value in files.items():z.writestr('EmployeeWindows/'+name,value)
    archive=payload.getvalue();digest=hashlib.sha256(archive).hexdigest();cache=host_home/'updates/packages';cache.mkdir(parents=True,exist_ok=True);(cache/(digest+'.zip')).write_bytes(archive)
    (host_home/'updates/status.json').write_text(json.dumps({'checked_at':'2026-11-13T07:00:00+00:00','packages':{'EmployeeWindows':{'version':'2.0.0','source_commit':'native-integration','sha256':digest,'size_bytes':len(archive)}}}))
    env={**os.environ,'APPDATA':str(tmp_path/'appdata'),'NEXOL_HOME':str(home)}
    result=subprocess.run([str(helper),'check-daily','--program',str(program),'--home',str(home),'--force'],env=env,capture_output=True,text=True,encoding='utf-8',timeout=30)
    assert result.returncode==0,result.stderr
    until=time.monotonic()+10
    while time.monotonic()<until and (program/'NexSearch.exe').read_bytes()!=b'new-program-fixture':time.sleep(.1)
    assert (program/'NexSearch.exe').read_bytes()==b'new-program-fixture',result.stdout
    assert (home/'employee.sec').read_bytes()==before
    assert json.loads((home/'updates/daily.json').read_text())['phase']=='installed'
    assert token not in result.stdout+result.stderr

def test_four_simultaneous_searches_each_receive_distinct_companies(service,people):
    session,base,db,_=service
    with db.transaction(admin=True) as conn:
        for i in range(8):
            digits='7800'+str(i+8000).zfill(5)
            inn=digits+str(sum(int(d)*w for d,w in zip(digits,[2,4,10,3,5,9,4,6,8]))%11%10)
            payload={'name':'Проверка параллельного поиска '+str(i),'inn':inn,'region':'Тест параллелизма','verification':{'active':True},'financial':{'revenue_rub':50000000}}
            conn.execute("INSERT INTO companies(id,name,inn,payload,state,active_verified,verified_at) VALUES(%s,%s,%s,%s,'ready',true,now())",(uuid4(),payload['name'],inn,Jsonb(payload)))
    names=['alice','bob','outside','director']
    def start(name):
        # Each request has its own HTTP session; do not serialize through a test lock.
        with requests.Session() as s:
            s.trust_env=False;s.mount('https://',PinnedAdapter(session.adapters['https://'].fingerprint))
            result=s.post(base+'/api/search',headers=people[name]['headers'],json={'target':2,'criteria':{'region':'Тест параллелизма','company_count':2}},timeout=10)
        assert result.status_code==200,result.text
        return result.json()
    started=time.monotonic()
    with ThreadPoolExecutor(max_workers=4) as pool:jobs=list(pool.map(start,names))
    until=time.monotonic()+15
    while time.monotonic()<until:
        with db.transaction(admin=True) as conn:
            rows=conn.execute('SELECT id,status,added FROM jobs WHERE id=ANY(%s)',([UUID(job['id']) for job in jobs],)).fetchall()
        if len(rows)==4 and all(row['status'] in ('completed','partial','error','stopped') for row in rows):break
        time.sleep(.1)
    assert len(rows)==4 and all(row['status']=='completed' and row['added']==2 for row in rows),rows
    with db.transaction(admin=True) as conn:
        found=conn.execute('SELECT company_id,employee_id FROM employee_leads WHERE job_id=ANY(%s)',([UUID(job['id']) for job in jobs],)).fetchall()
    assert len(found)==8 and len({r['company_id'] for r in found})==8
    assert time.monotonic()-started<15

def test_native_excel_uses_the_same_role_scope_and_writes_contacts_as_text(service,people,company):
    response=request(service,people,'manager','GET','/api/clients/overview/export')
    assert response.status_code==200
    with zipfile.ZipFile(io.BytesIO(response.content)) as z:
        strings=z.read('xl/sharedStrings.xml').decode()
        assert 'Другой отдел' not in strings
        assert 'Компания контактов' in strings
        assert b'<f>' not in z.read('xl/worksheets/sheet1.xml')
    assert request(service,people,'alice','GET','/api/clients/overview/export').status_code==403
    for section in ('leads','clients','carriers'):
        result=request(service,people,'bob','GET','/api/export/'+section)
        assert result.status_code==200
        assert zipfile.is_zipfile(io.BytesIO(result.content))


def test_named_loading_plans_keep_all_preferences_and_are_personal(service,people):
    project={'version':2,'trucks':[{'vehicle':{'L':6000,'W':2400,'H':2500,'maxPayload':20000}}],'cargo':[],'boxes':[],'cur':0,'seq':1,'settings':{'cargo_units':{'length':'cm','weight':'kg'},'packing_mode':'balance','view_mode':'top','camera':{'theta':1,'phi':1,'dist':25,'target':[3,2,1]}}}
    saved=request(service,people,'alice','POST','/api/plans',json={'name':'Моя постоянная погрузка','project':project})
    assert saved.status_code==200,saved.text
    plan=saved.json();path='/api/plans/'+plan['id']
    assert request(service,people,'alice','GET',path).json()['project']==project
    assert any(p['id']==plan['id'] for p in request(service,people,'alice','GET','/api/plans').json()['plans'])
    for employee in ('bob','manager','director'):
        assert request(service,people,employee,'GET',path).status_code==404
        assert not any(p['id']==plan['id'] for p in request(service,people,employee,'GET','/api/plans').json()['plans'])
        assert request(service,people,employee,'PUT',path,json={'name':'Чужое изменение','project':project,'revision':plan['revision']}).status_code in (403,404,409)
    changed=request(service,people,'alice','PUT',path,json={'name':'Обновлённая схема','project':project,'revision':plan['revision']})
    assert changed.status_code==200,changed.text
    version2=changed.json()
    assert version2['id']!=plan['id'] and version2['series_id']==plan['series_id'] and version2['version_number']==2
    assert request(service,people,'alice','GET',path).json()['project']==project
    assert request(service,people,'alice','PUT',path,json={'name':'Устаревшее изменение','project':project,'revision':plan['revision']}).status_code==409
    second='/api/plans/'+version2['id']
    assert request(service,people,'bob','DELETE',second,json={'revision':version2['revision']}).status_code==404
    assert request(service,people,'alice','DELETE',second,json={'revision':version2['revision']}).status_code==200
    assert request(service,people,'alice','GET',second).status_code==404
    original=request(service,people,'alice','GET',path).json()
    third=request(service,people,'alice','POST','/api/plans',json={'name':'Следующая версия','project':project,'base_id':original['id'],'revision':original['revision']})
    assert third.status_code==200,third.text
    assert third.json()['version_number']==3,'Deleting version 2 must not reuse its number'
    assert request(service,people,'alice','DELETE',path,json={'revision':0}).status_code==409
    versions=request(service,people,'alice','GET','/api/plans').json()['plans']
    assert {p['version_number'] for p in versions if p['series_id']==plan['series_id']}=={1,3}


def test_legacy_linked_plan_remains_readable_through_visible_order_only(service,people,company):
    saved=request(service,people,'alice','POST','/api/plans',json={'name':'Связанная схема','project':{'version':1}})
    assert saved.status_code==200,saved.text
    plan=saved.json();path='/api/plans/'+plan['id']
    assert request(service,people,'manager','GET',path).status_code==404
    with service[2].transaction(admin=True) as conn:
        conn.execute('INSERT INTO shipment_orders(id,employee_id,company_id,title,origin,destination,loading_plan_id) VALUES(%s,%s,%s,%s,%s,%s,%s)',(uuid4(),people['alice']['id'],company[0],'Прежняя заявка','Москва','Казань',plan['id']))
    for employee in ('manager','director'):
        assert request(service,people,employee,'GET',path).status_code==200
        assert not any(p['id']==plan['id'] for p in request(service,people,employee,'GET','/api/plans').json()['plans'])
        assert request(service,people,employee,'DELETE',path,json={'revision':plan['revision']}).status_code==404
    for employee in ('bob','outside'):
        assert request(service,people,employee,'GET',path).status_code==404


def test_dated_route_quotes_keep_amount_vat_and_employee_scope(service,people):
    from datetime import datetime,timezone,timedelta
    now=datetime.now(timezone.utc)
    body={'origin':'Москва','destination':'Казань','source':'Перевозчик','amount_rub':'120000.50','vat':'included','vat_rate':22,'vehicle_type':'tent','pricing_basis':'trip','as_of':now.isoformat(),'valid_until':(now+timedelta(days=1)).isoformat()}
    saved=request(service,people,'alice','POST','/api/routes/quotes',json=body)
    assert saved.status_code==200,saved.text
    quote=saved.json()
    assert float(quote['amount_rub'])==120000.50 and float(quote['vat_rate'])==22
    rows=request(service,people,'alice','GET','/api/rates/history?origin=Москва').json()['quotes']
    assert any(q['id']==quote['id'] and q['freshness']['state']=='fresh' for q in rows)
    assert not any(q['id']==quote['id'] for q in request(service,people,'bob','GET','/api/rates/history').json()['quotes'])
    routes=request(service,people,'alice','GET','/api/routes')
    assert routes.status_code==200,routes.text
    assert any(r['origin']=='Москва' and r['destination']=='Казань' for r in routes.json()['routes'])
    future={**body,'as_of':(now+timedelta(days=2)).isoformat()}
    assert request(service,people,'alice','POST','/api/routes/quotes',json=future).status_code==422


def test_legacy_updater_recognizes_native_live_search_and_maintenance_keeps_queue(service,people):
    from network.update_maintenance import running_searches
    _,_,db,home=service
    ident=uuid4()
    with db.transaction(admin=True) as conn:
        assert conn.execute('SELECT pg_try_advisory_xact_lock(73142003) AS available').fetchone()['available'] is False
        conn.execute("INSERT INTO jobs(id,employee_id,target,status) VALUES(%s,%s,1,'running')",(ident,people['alice']['id']))
        assert running_searches(conn)==1
        assert conn.execute('SELECT status FROM jobs WHERE id=%s',(ident,)).fetchone()['status']=='running'
        conn.execute("UPDATE jobs SET status='stopped',stop_requested=true WHERE id=%s",(ident,))
    marker=home/'updates/maintenance.json';marker.parent.mkdir(exist_ok=True)
    marker.write_text(json.dumps({'expires_at':time.time()+30}))
    try:
        created=request(service,people,'alice','POST','/api/search',json={'target':1,'criteria':{'region':'Проверка заморозки'}})
        assert created.status_code==200,created.text
        job=created.json()['id'];time.sleep(1.5)
        with db.transaction(admin=True) as conn:
            assert conn.execute('SELECT status FROM jobs WHERE id=%s',(job,)).fetchone()['status']=='queued'
            conn.execute("UPDATE jobs SET status='stopped',stop_requested=true WHERE id=%s",(job,))
    finally:marker.unlink(missing_ok=True)

def test_deals_lifecycle_and_document_scope(service,people):
    import base64
    _,_,db,_=service
    company,carrier,deal=uuid4(),uuid4(),uuid4()
    owner=people['alice']['id']
    with db.transaction(admin=True) as conn:
        conn.execute("INSERT INTO companies(id,name,payload) VALUES(%s,'Клиент сделки','{}')",(company,))
        conn.execute("INSERT INTO employee_leads(company_id,employee_id,status) VALUES(%s,%s,'taken')",(company,owner))
        conn.execute("INSERT INTO employee_clients(company_id,employee_id,origin,destination,cargo) VALUES(%s,%s,'Москва','Тула','Оборудование')",(company,owner))
        conn.execute("INSERT INTO carriers(id,name,inn,created_by,updated_by) VALUES(%s,'Перевозчик сделки','7700000030',%s,%s)",(carrier,owner,owner))
    def api(method,path='',body=None,who='alice',expected=200):
        response=request(service,people,who,method,'/api/deals'+path,json=body) if body is not None else request(service,people,who,method,'/api/deals'+path)
        assert response.status_code==expected,response.text
        return response
    payload={'id':str(deal),'company_id':str(company)}
    api('POST',body=payload,who='outside',expected=404)
    api('POST',body=payload)
    api('POST',body=payload)
    path='/'+str(deal)
    assert len(api('GET','?q=Клиент сделки').json()['deals'])==1
    row=api('GET',path).json()
    assert row['details']['origin']=='Москва' and row['details']['cargo']=='Оборудование'
    api('GET',path,who='manager')
    api('GET',path,who='bob',expected=404)
    api('POST',path+'/fix',{'revision':row['revision']},expected=422)
    row=api('POST',path+'/carrier',{'revision':row['revision'],'inn':'7700000030'}).json()
    assert row['carrier_id']==str(carrier)
    revision=row['revision']
    edited={**row['details'],'client_rate':{'amount':'122000','mode':'extract','rate':22},
      'carrier_rate':{'amount':'83000','mode':'without','rate':0},'driver':'Вымышленный водитель',
      'driver_phone':'+7 900 000-00-00','truck':'А111АА77','trailer':'ВА111177','edo':True,
      'origin_point':[55.75583,37.61778],'load_on':'2026-11-30','load_time':'09:15','unload_on':'2026-12-01'}
    row=api('PATCH',path,{'revision':revision,'details':edited}).json()
    assert row['details']['delta_net']=='17000.00' and row['details']['delta_gross']=='39000.00'
    assert row['details']['origin_point']==edited['origin_point'] and row['details']['load_time']=='09:15'
    api('PATCH',path,{'revision':revision,'stage':'cancelled'},expected=409)
    license=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP0sAAAAASUVORK5CYII=')
    doc_id=str(uuid4())
    doc={'id':doc_id,'name':'Учебный скан.png','base64':base64.b64encode(license).decode(),'side':'carrier'}
    docs=path+'/documents'
    assert api('POST',docs,doc).json()['id']==doc_id
    repeated=api('POST',docs,{**doc,'id':str(uuid4())}).json()
    assert repeated=={'duplicate':True,'id':doc_id}
    row=api('PATCH',docs+'/'+doc_id,{'kind':'license'}).json()
    assert row['documents'][0]['status']=='filed' and row['documents'][0]['extracted']['driver']==edited['driver']
    assert api('GET',docs+'/'+doc_id).content==license
    api('GET',docs+'/'+doc_id,who='bob',expected=404)
    with db.transaction(admin=True) as conn:
        assert bytes(conn.execute('SELECT content FROM deal_documents WHERE id=%s',(doc_id,)).fetchone()['content'])!=license
    path_assets='/api/carriers/'+str(carrier)+'/deal-assets'
    found=request(service,people,'alice','GET',path_assets).json()
    assert found['documents'][0]['id']==doc_id and found['records'][0]['trailer']==edited['trailer']
    assert found['documents'][0]['mime']=='image/png' and found['documents'][0]['size_bytes']==len(license)
    assert request(service,people,'outside','GET',path_assets).json()=={'records':[],'documents':[]}
    row=api('POST',path+'/fix',{'revision':row['revision']}).json()
    assert row['stage']=='confirmed' and row['fixed_at']
    row=api('PATCH',path,{'revision':row['revision'],'stage':'transit','details':{**edited,'origin':'Пермь'}}).json()
    assert row['details']['origin']=='Москва' and row['stage']=='transit'
    row=api('PATCH',path,{'revision':row['revision'],'details':{**edited,'destination':'Калуга'},'change_conditions':True}).json()
    assert row['details']['destination']=='Калуга' and row['fixed_at'] and row['stage']=='transit'
    for employee,scope,allowed in [('alice','personal',True),('manager','department',True),('director','company',True),('outside','personal',False)]:
        home=request(service,people,employee,'GET','/api/today')
        assert home.ok,home.text
        brief=home.json()['brief']
        assert brief['scope']==scope and any(t['id']==str(deal) for t in brief['trips'])==allowed
        assert not any('delta_net' in t or 'documents' in t for t in brief['trips'])
    named=api('PATCH',path+'/title',{'title':'Поставка оборудования'}).json()
    assert named['title']=='Поставка оборудования' and len(api('GET','?q=Поставка оборудования').json()['deals'])==1
    snapshot={'version':2,'trucks':[],'cargo':[],'boxes':[]}
    assert api('PUT',path+'/loading',{'revision':0,'project':snapshot}).json()['revision']==1
    assert api('GET',path+'/loading',who='manager').json()['project']==snapshot
    api('GET',path+'/loading',who='outside',expected=404)
    api('PUT',path+'/loading',{'revision':0,'project':snapshot},expected=409)
    assert api('GET','?stage=draft').json()['deals']==[]
    payment={'id':str(uuid4()),'side':'client','amount':'55000','paid_on':'2026-11-29'}
    api('POST',path+'/payments',payment)
    row=api('POST',path+'/payments',payment).json()
    assert row['paid']['client']=='55000.00' and row['outstanding']['client']=='67000.00' and len(row['payments'])==1
    def mcp(method,params,who='alice'):
        r=request(service,people,who,'POST','/api/mcp',json={'jsonrpc':'2.0','id':1,'method':method,'params':params})
        assert r.status_code==200,r.text
        return r.json()['result']
    assert mcp('tools/list',{})['tools'][0]['name']=='Deal'
    arguments={'action':'create','company_id':str(company),'request_id':str(uuid4()),'title':'Запасной рейс'}
    params={'name':'Deal','arguments':arguments}
    assert mcp('tools/call',params,who='outside')['isError']
    created=mcp('tools/call',params)['structuredContent']
    assert created['state']=='deal_ready' and created['deal']['title']=='Запасной рейс'
    assert mcp('tools/call',params)['structuredContent']==created
