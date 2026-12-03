"""Root-only scheduled fetch of signed artifacts; the app holds no Git credentials."""
from pathlib import Path
import os,sys,json,subprocess,hashlib,shutil,tempfile,time,ssl,urllib.request,fcntl
BASE=Path('/opt/nexsearch');CACHE=Path('/var/lib/nexsearch-updater');PUBLIC=Path('/etc/nexsearch/updates-public.pem');PACKAGES=Path('/var/lib/nexsearch-updates')
SYSTEM_UNIT=Path('/etc/systemd/system/nexsearch.service')
os.environ['GIT_ASKPASS']='/etc/nexsearch/github-askpass'
os.environ['GIT_TERMINAL_PROMPT']='0'
def run(*args,**kwargs):return subprocess.run(args,check=True,**kwargs)
def atomic(path,value):
 temp=path.with_suffix('.tmp');temp.write_text(json.dumps(value,indent=2));temp.chmod(0o640);shutil.chown(temp,group='nexsearch');temp.replace(path)
def audit(kind,details):
 payload=json.dumps(details)
 code="import psycopg,json,sys; from psycopg.types.json import Jsonb; c=psycopg.connect('dbname=nexsearch'); c.execute(\"INSERT INTO audit_events(kind,entity_id,details) VALUES(%s,'',%s)\",(sys.argv[1],Jsonb(json.loads(sys.stdin.read())))); c.commit()"
 run('runuser','-u','postgres','--',str(BASE/'venv/bin/python'),'-c',code,kind,input=payload,text=True)
def read_package(branch,name,destination):
 data=subprocess.check_output(['git','--git-dir',str(CACHE/'repo.git'),'show','refs/remotes/origin/'+branch+':.updates/'+name])
 destination.write_bytes(data);return hashlib.sha256(data).hexdigest()
def fetch_updates(repo):
 for attempt in range(1,3):
  print(f'GitHub: загрузка обновлений, попытка {attempt} из 2',flush=True)
  try:
   run('git','-c','http.version=HTTP/1.1','-c','http.lowSpeedLimit=1024',
       '-c','http.lowSpeedTime=45','--git-dir',str(repo),'fetch','--atomic',
       '--depth=1','--no-tags','--progress','origin',
       '+refs/heads/host:refs/remotes/origin/host',
       '+refs/heads/employe:refs/remotes/origin/employe',stdout=subprocess.DEVNULL,timeout=420)
   return
  except (subprocess.CalledProcessError,subprocess.TimeoutExpired):
   if attempt==2:raise
   time.sleep(3)
def verified(archive,role):
 # Bootstrap verifier is installed by the operator and refreshed after a signed deployment.
 sys.path.insert(0,str(BASE/'control'))
 from network.updates import prepare
 return prepare(archive,Path('/etc/nexsearch'),CACHE,role)
def healthy():
 from cryptography import x509
 from cryptography.hazmat.primitives import hashes
 trust=json.loads((BASE/'current/network/client-trust.json').read_text())
 context=ssl._create_unverified_context()
 import http.client
 for _ in range(60):
  try:
   c=http.client.HTTPSConnection('127.0.0.1',8743,context=context,timeout=2);c.connect()
   fingerprint=x509.load_der_x509_certificate(c.sock.getpeercert(True)).fingerprint(hashes.SHA256()).hex()
   if fingerprint!=trust['fingerprint'].replace(':','').lower():raise ValueError('Host certificate differs')
   c.request('GET','/api/host-info');r=c.getresponse();body=json.loads(r.read());c.close()
   if r.status==200 and body['host_id']==trust['host_id']:return True
  except Exception:pass
  time.sleep(1)
 return False
def configure_retry_units():
 # Called by the root updater after the signed program has reached this version.
 source=BASE/'current/ubuntu';destination=Path('/etc/systemd/system');changed=False
 names=('nexsearch-update-retry.service','nexsearch-update-retry.timer')
 if not all((source/name).is_file() for name in names):return
 for name in names:
  data=(source/name).read_bytes();target=destination/name
  if not target.exists() or target.read_bytes()!=data:
   temporary=target.with_suffix(target.suffix+'.nexsearch-tmp');temporary.write_bytes(data);temporary.chmod(0o644);temporary.replace(target);changed=True
 if changed:run('systemctl','daemon-reload')
 stamp=CACHE/'retry-timer.configured'
 if changed or not stamp.exists():
  run('systemctl','enable','--now','nexsearch-update.timer','nexsearch-update-retry.timer');stamp.write_text('1')

def host_retry_needed(state):
 return bool(state.get('host_deferred') or state.get('error') or (PACKAGES/'maintenance.json').exists() or native_pending())

def pending_office_commit(state):
 try:
  metadata=json.loads((BASE/'current/package-info.json').read_text())
  commit=metadata['source_commit']
 except (OSError,ValueError,TypeError,KeyError):return None
 if metadata.get('office_tunnel_auto') is not True or not isinstance(commit,str) or not commit:
  return None
 office=state.get('office_tunnel',{})
 return None if office.get('source_commit')==commit and office.get('status')=='connected' else commit

def retry_needed(state):
 return host_retry_needed(state) or pending_office_commit(state) is not None

def connect_office(state):
 commit=pending_office_commit(state)
 if not commit or native_pending() or state.get('host_deferred') or (PACKAGES/'maintenance.json').exists():
  return
 installer=BASE/'current/ubuntu/tunnel/install-from-cache.py'
 from datetime import datetime,timezone
 office={'source_commit':commit,'checked_at':datetime.now(timezone.utc).isoformat()}
 try:
  run('systemctl','is-active','--quiet','nexsearch.service')
  run(str(BASE/'venv/bin/python'),str(installer),'--replace-tunnel',timeout=360)
 except (OSError,subprocess.CalledProcessError,subprocess.TimeoutExpired) as error:
  office.update(status='pending',message='Подключение офисных сервисов не завершено. Повтор через 5 минут.',error=type(error).__name__)
  print(office['message'],flush=True)
 else:
  office.update(status='connected',message='Подключение офисных сервисов проверено.')
  print(office['message'],flush=True)
 state['office_tunnel']=office

def native_pending():
 try:
  meta=json.loads((BASE/'current/package-info.json').read_text())
  return meta.get('runtime') in ('rust','rust-transition') and (not (CACHE/'native-runtime.commit').exists() or (CACHE/'native-runtime.commit').read_text()!=meta['source_commit'])
 except (OSError,ValueError,KeyError):return False

def activate_native(state):
 """Complete a signed two-phase upgrade installed by the unmodified 1.6.7 updater.

 That updater only grants executable bits to its known helpers. Its next root
 retry installs the native unit after re-verifying the package and a DB backup.
 """
 if not native_pending():return
 current=BASE/'current';meta=json.loads((current/'package-info.json').read_text())
 archive=CACHE/'host-linux.zip';prepared=verified(archive,'HostUbuntu');stage=Path(prepared['state_file']).parent
 try:
  signed=json.loads((stage/'package-info.json').read_text())
  if signed['source_commit']!=meta['source_commit']:raise ValueError('Native upgrade cache does not match installed source')
  binary=current/'nexsearch-host'
  if hashlib.sha256(binary.read_bytes()).hexdigest()!=hashlib.sha256((stage/'nexsearch-host').read_bytes()).hexdigest():raise ValueError('Native executable differs from signed package')
 finally:shutil.rmtree(stage)
 atomic(PACKAGES/'maintenance.json',{'target_commit':meta['source_commit'],'expires_at':time.time()+2400})
 deferred=False
 try:
  code="import sys,psycopg; from psycopg.rows import dict_row; sys.path.insert(0,'/opt/nexsearch/current'); from network.update_maintenance import running_searches; c=psycopg.connect('dbname=nexsearch',row_factory=dict_row); print(running_searches(c)); c.commit()"
  count=int(subprocess.check_output(['runuser','-u','postgres','--',str(BASE/'venv/bin/python'),'-c',code],text=True))
  if count:
   deferred=True;state.update(host_deferred='Завершаем поиск перед переходом на Rust',retry_after_seconds=300);return
  run('runuser','-u','postgres','--',str(BASE/'venv/bin/python'),str(current/'ubuntu/backup_pg.py'))
  unit=SYSTEM_UNIT;original=unit.read_bytes()
  text=original.decode();legacy='ExecStart=/opt/nexsearch/venv/bin/python -m network.server';native='ExecStart=/opt/nexsearch/current/nexsearch-host'
  if legacy not in text and native not in text:raise ValueError('Unknown host unit; refusing to replace it')
  binary.chmod(0o755)
  run('systemctl','stop','nexsearch')
  try:
   pending=unit.with_suffix('.native-tmp');pending.write_text(text.replace(legacy,native));pending.chmod(0o644);pending.replace(unit)
   run('systemctl','daemon-reload');run('systemctl','start','nexsearch')
   if not healthy():raise RuntimeError('Native host did not pass pinned health check')
   (CACHE/'native-runtime.commit').write_text(meta['source_commit']);state['host_runtime']='rust';state.pop('host_deferred',None);state.pop('retry_after_seconds',None)
   audit('update.native_activated',{'version':meta['version'],'source_commit':meta['source_commit']})
  except Exception:
   unit.write_bytes(original);unit.chmod(0o644);run('systemctl','daemon-reload');run('systemctl','restart','nexsearch');state['host_runtime']='legacy-rollback';audit('update.native_rollback',{'source_commit':meta['source_commit']});raise
 finally:
  if not deferred:(PACKAGES/'maintenance.json').unlink(missing_ok=True)

def host_install(archive,digest,state):
 prepared=verified(archive,'HostUbuntu');stage=Path(prepared['state_file']).parent;meta=json.loads((stage/'package-info.json').read_text())
 state['host_available']=meta;current=BASE/'current';old=current.resolve()
 if (old/'package-info.json').is_file() and json.loads((old/'package-info.json').read_text()).get('source_commit')==meta['source_commit']:
  shutil.rmtree(stage);state.pop('host_deferred',None);state.pop('retry_after_seconds',None);(PACKAGES/'maintenance.json').unlink(missing_ok=True);return
 # Freeze new claims, finish live searches, then preserve queued jobs across restart.
 atomic(PACKAGES/'maintenance.json',{'target_commit':meta['source_commit'],'expires_at':time.time()+2400})
 code="import sys,psycopg; from psycopg.rows import dict_row; sys.path.insert(0,'/opt/nexsearch/current'); from network.update_maintenance import running_searches; c=psycopg.connect('dbname=nexsearch',row_factory=dict_row); print(running_searches(c)); c.commit()"
 count=int(subprocess.check_output(['runuser','-u','postgres','--',str(BASE/'venv/bin/python'),'-c',code],text=True))
 if count:
  state['host_deferred']='Ждём завершения выполняющихся поисков. Повтор через 5 минут';state['retry_after_seconds']=300;shutil.rmtree(stage);return
 try:
  run('runuser','-u','postgres','--',str(BASE/'venv/bin/python'),str(old/'ubuntu/backup_pg.py'))
  target=BASE/'releases'/('github-'+digest[:20])
  if not target.exists():shutil.copytree(stage,target,ignore=shutil.ignore_patterns('release.json','release.sig','update-state.json'))
  target.chmod(0o755)
  for entry in target.rglob('*'):entry.chmod(0o755 if entry.is_dir() or (entry.name=='nexsearch-vpn' and entry.parent.parent==target/'network/bin') or (entry.parent==target and entry.name in ('nexsearch-host','nexsearch-maintenance')) else 0o644)
  shutil.rmtree(stage)
  # Dependencies and all privileged migrations come only from signed packages.
  run(str(BASE/'venv/bin/pip'),'install','-r',str(target/'network/requirements.txt'),stdout=subprocess.DEVNULL)
  run('systemctl','stop','nexsearch')
  try:
   migration="import psycopg,sys; from pathlib import Path; c=psycopg.connect('dbname=nexsearch'); c.execute('SET ROLE nexsearch_owner'); c.execute(\"SELECT set_config('nexol.is_admin','true',true)\"); [c.execute(Path(p).read_text()) for p in sys.argv[1:]]; c.execute('GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO nexsearch_app'); c.execute('GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO nexsearch_app'); c.execute('REVOKE UPDATE,DELETE ON audit_events,call_records FROM nexsearch_app'); c.commit()"
   run('runuser','-u','postgres','--',str(BASE/'venv/bin/python'),'-c',migration,str(target/'network/schema14.sql'),str(target/'network/schema15.sql'),str(target/'network/schema16.sql'),str(target/'network/schema17.sql'),str(target/'network/schema18.sql'),str(target/'network/schema19.sql'))
   pending=BASE/'current.new';pending.unlink(missing_ok=True);pending.symlink_to(target);pending.replace(current)
   run('systemctl','start','nexsearch')
   if not healthy():raise RuntimeError('Updated host did not pass health check')
   if SYSTEM_UNIT.exists() and 'ExecStart=/opt/nexsearch/current/nexsearch-host' in SYSTEM_UNIT.read_text():
    (CACHE/'native-runtime.commit').write_text(meta['source_commit']);state['host_runtime']='rust'
   shutil.copy2(target/'ubuntu/updater.py',BASE/'control/updater.py');(BASE/'control/updater.py').chmod(0o755)
   (BASE/'control/network').mkdir(exist_ok=True);(BASE/'control/network/__init__.py').touch();shutil.copy2(target/'network/updates.py',BASE/'control/network/updates.py')
   configure_retry_units()
   state.pop('host_deferred',None);state.pop('retry_after_seconds',None);state['host_installed']={**meta,'installed_at':time.time()};audit('update.host_installed',meta)
  except Exception:
   pending=BASE/'current.new';pending.unlink(missing_ok=True);pending.symlink_to(old);pending.replace(current);run('systemctl','restart','nexsearch');audit('update.host_rollback',meta);raise
 finally:(PACKAGES/'maintenance.json').unlink(missing_ok=True)

def acquire_update_lock(lock,retry):
 try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
 except BlockingIOError:
  if retry:return False
  print('Ждём завершения предыдущей проверки обновлений.',flush=True)
  fcntl.flock(lock,fcntl.LOCK_EX)
 return True

def main():
 CACHE.mkdir(parents=True,exist_ok=True);lock=(CACHE/'update.lock').open('w')
 retry='--retry' in sys.argv
 if not acquire_update_lock(lock,retry):return
 PACKAGES.mkdir(parents=True,exist_ok=True);(PACKAGES/'packages').mkdir(exist_ok=True)
 path=PACKAGES/'status.json'
 try:state=json.loads(path.read_text())
 except (OSError,ValueError):state={'packages':{}}
 configure_retry_units()
 if '--configure-schedule' in sys.argv:return
 if retry and not host_retry_needed(state):
  if pending_office_commit(state) is not None:
   connect_office(state)
   atomic(path,state)
  return
 from datetime import datetime,timezone
 state.update(checked_at=datetime.now(timezone.utc).isoformat(),schedule='10:00 Europe/Moscow',message='Проверяем GitHub')
 try:
  activate_native(state)
  if native_pending():
   state['message']=state.get('host_deferred','Продолжаем переход на Rust при следующем автоматическом повторе');return
  repo=CACHE/'repo.git'
  if not repo.exists():run('git','init','--bare',str(repo));run('git','--git-dir',str(repo),'remote','add','origin','https://github.com/Nexol-LLC/NexSearch.git')
  fetch_updates(repo)
  for role,name in [('EmployeeWindows','employee-windows.zip'),('EmployeeMac','employee-mac.zip')]:
   archive=CACHE/name
   try:digest=read_package('employe',name,archive)
   except subprocess.CalledProcessError:continue
   prepared=verified(archive,role);stage=Path(prepared['state_file']).parent;meta=json.loads((stage/'package-info.json').read_text());target=PACKAGES/'packages'/(digest+'.zip')
   if not target.exists():shutil.copy2(archive,target);target.chmod(0o640);shutil.chown(target,group='nexsearch')
   state['packages'][role]={**meta,'sha256':digest,'size_bytes':target.stat().st_size};shutil.rmtree(stage)
  archive=CACHE/'host-linux.zip'
  try:digest=read_package('host','host-linux.zip',archive)
  except subprocess.CalledProcessError:digest=None
  if digest:host_install(archive,digest,state)
  state['message']=state.get('host_deferred') or 'Проверка завершена';state.pop('error',None);audit('update.checked',{'branches':['host','employe'],'packages':list(state['packages'])})
 except Exception as error:
  (PACKAGES/'maintenance.json').unlink(missing_ok=True)
  state.update(message='Обновление не завершено; рабочая версия сохранена',error=type(error).__name__);audit('update.failed',{'error':type(error).__name__});raise
 finally:
  try:connect_office(state)
  finally:atomic(path,state)
if __name__=='__main__':main()
