"""Compatibility host: append personal snapshots, never replace plan contents."""
from copy import deepcopy
from uuid import UUID,uuid4
from psycopg.types.json import Jsonb
from .database import Conflict,NotFound
META='__nexsearch_plan'
def describe(row,full=True):
    row=deepcopy(row);meta=row['project'].pop(META,{})
    try:series=str(UUID(str(meta.get('series_id',row['id']))))
    except (ValueError,TypeError):series=str(row['id'])
    version=meta.get('version',1);version=version if isinstance(version,int) and 0<version<1000000 else 1
    row.update(series_id=series,version_number=version)
    if not full:
        row['vehicles']=[t.get('vehicle',{}).get('name','') for t in row['project'].get('trucks',[])]
        row['cargo_names']=[t.get('name','') for t in row['project'].get('cargo',[])]
        row.pop('project')
    return row
def save(conn,user,body,base=None):
    ident=uuid4();series=ident;version=1
    if base:
        old=conn.execute('SELECT * FROM loading_plans WHERE id=%s AND employee_id=%s FOR UPDATE',(base,user)).fetchone()
        if not old:raise NotFound('Схема недоступна')
        if old['revision']!=body.revision:raise Conflict('Схема изменена. Откройте нужную версию заново.')
        old=describe(old);series=UUID(old['series_id']);version=old['version_number']+1
        conn.execute('UPDATE loading_plans SET revision=revision+1 WHERE id=%s',(base,))
    conn.execute('SELECT pg_advisory_xact_lock(hashtextextended(%s,73142021))',(str(user)+':'+str(series),))
    latest=conn.execute("SELECT details FROM audit_events WHERE employee_id=%s AND kind='plan.version' AND details->>'series_id'=%s ORDER BY id DESC LIMIT 1",(user,str(series))).fetchone()
    if latest:version=max(version,int(latest['details']['version'])+1)
    project=deepcopy(body.project);project[META]={'series_id':str(series),'version':version}
    row=conn.execute('INSERT INTO loading_plans(id,employee_id,name,project) VALUES(%s,%s,%s,%s) RETURNING *',(ident,user,body.name,Jsonb(project))).fetchone()
    conn.execute("INSERT INTO audit_events(employee_id,kind,entity_id,details) VALUES(%s,'plan.version',%s,%s)",(user,str(ident),Jsonb({'name':body.name,'series_id':str(series),'version':version})))
    return describe(row)
