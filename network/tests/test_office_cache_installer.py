from pathlib import Path
import hashlib,importlib.util,io,json,sys,types,zipfile
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization
import pytest
from network.updates import UpdateError

spec=importlib.util.spec_from_file_location('office_cache_installer',Path(__file__).resolve().parents[2]/'ubuntu/tunnel/install-from-cache.py')
installer=importlib.util.module_from_spec(spec);spec.loader.exec_module(installer)

def packet(tmp_path,signing=None):
    key=signing or Ed25519PrivateKey.generate();public=tmp_path/'public';public.mkdir(exist_ok=True)
    (public/'updates-public.pem').write_bytes(key.public_key().public_bytes(serialization.Encoding.PEM,serialization.PublicFormat.SubjectPublicKeyInfo))
    script=b'#!/bin/bash\necho verified-fixture\n'
    manifest={'role':'OfficeTunnel','version':'1.6.7','source_commit':'current','schema':19,
              'files':{'OfficeTunnel/connect-office.sh':hashlib.sha256(script).hexdigest()}}
    raw=json.dumps(manifest).encode();data=io.BytesIO()
    with zipfile.ZipFile(data,'w') as z:
        z.writestr('release.json',raw);z.writestr('release.sig',key.sign(raw));z.writestr('OfficeTunnel/connect-office.sh',script)
    program=tmp_path/'program';program.mkdir(exist_ok=True);(program/'package-info.json').write_text(json.dumps({'version':'1.6.7','source_commit':'current'}))
    work=tmp_path/'work';work.mkdir(exist_ok=True)
    return program,public,work,data.getvalue()

def test_cached_signed_connector_runs_without_a_new_github_login(tmp_path,monkeypatch):
    program,public,work,data=packet(tmp_path);calls=[]
    monkeypatch.setattr(installer.subprocess,'check_output',lambda args:data)
    monkeypatch.setattr(installer.subprocess,'run',lambda args,**kw:calls.append(args))
    installer.install_from_cache(program,tmp_path/'repo.git',public,work)
    assert calls[0][0]=='bash' and Path(calls[0][1]).is_relative_to(work)
    assert Path(calls[0][1]).read_bytes().startswith(b'#!/bin/bash')

def test_old_cached_connector_not_executed_after_newer_host_update(tmp_path,monkeypatch):
    program,public,work,data=packet(tmp_path)
    (program/'package-info.json').write_text(json.dumps({'version':'1.6.8','source_commit':'newer'}))
    monkeypatch.setattr(installer.subprocess,'check_output',lambda args:data)
    monkeypatch.setattr(installer.subprocess,'run',lambda *a,**kw:pytest.fail('Stale connector executed'))
    with pytest.raises(RuntimeError):installer.install_from_cache(program,tmp_path/'repo.git',public,work)

def test_unsigned_cache_never_executes_as_root(tmp_path,monkeypatch):
    program,public,work,data=packet(tmp_path)
    wrong=Ed25519PrivateKey.generate().public_key().public_bytes(serialization.Encoding.PEM,serialization.PublicFormat.SubjectPublicKeyInfo)
    (public/'updates-public.pem').write_bytes(wrong)
    monkeypatch.setattr(installer.subprocess,'check_output',lambda args:data)
    monkeypatch.setattr(installer.subprocess,'run',lambda *a,**kw:pytest.fail('Unverified connector executed'))
    with pytest.raises(UpdateError):installer.install_from_cache(program,tmp_path/'repo.git',public,work)

def test_embedded_connector_uses_the_installed_profile_and_skips_git(tmp_path,monkeypatch):
    program,public,work,data=packet(tmp_path);calls=[]
    metadata=program/'package-info.json'
    metadata.write_text(json.dumps({**json.loads(metadata.read_text()),'office_tunnel_auto':True}))
    embedded=program/'ubuntu/tunnel/office-connect.zip'
    embedded.parent.mkdir(parents=True)
    embedded.write_bytes(data)
    profile=program/'internet-access.json'
    profile.write_text(json.dumps({'url':'https://remote.nexsearch.ru'}))
    monkeypatch.setattr(installer.subprocess,'check_output',lambda *_:pytest.fail('Automatic connection fetched Git'))
    monkeypatch.setattr(installer.subprocess,'run',lambda argv,**kw:calls.append((argv,kw)))
    installer.install_from_cache(program,tmp_path/'repo.git',public,work,['--replace-tunnel'])
    argv,options=calls[0]
    assert argv[-1]=='--replace-tunnel' and options['check'] is True
    assert Path(options['env']['NEXSEARCH_OFFICE_EXPECTED_PROFILE'])==profile
    with pytest.raises(FileNotFoundError):
        embedded.unlink()
        installer.install_from_cache(program,tmp_path/'repo.git',public,work)
    assert len(calls)==1


@pytest.mark.parametrize('startup_error',[False,True])
def test_office_ai_bootstrap_checks_model_before_switching_and_restores_on_failure(tmp_path,monkeypatch,startup_error):
    source=Path(__file__).resolve().parents[2]/'ubuntu/tunnel/setup-assistant.py'
    spec=importlib.util.spec_from_file_location('setup_assistant_fixture',source)
    assistant=importlib.util.module_from_spec(spec);spec.loader.exec_module(assistant)
    paths={'CONFIG':tmp_path/'etc','PROXY':tmp_path/'etc/ssh-proxy.py','UNIT':tmp_path/'relay.service',
           'DROPIN':tmp_path/'nexsearch.service.d/55-assistant-relay.conf'}
    for name,value in paths.items():monkeypatch.setattr(assistant,name,value)
    monkeypatch.setitem(sys.modules,'pwd',types.SimpleNamespace(
        getpwnam=lambda _:types.SimpleNamespace(pw_uid=1000,pw_gid=1000)))
    monkeypatch.setattr(assistant.os,'chown',lambda *_:None,raising=False)
    events=[]
    def command(*args,**kwargs):
        events.append(args)
    monkeypatch.setattr(assistant,'systemctl',command)
    def write(path,data,*_):
        if path.exists() and path.read_bytes()==data:return False
        path.write_bytes(data)
        return True
    monkeypatch.setattr(assistant,'write',write)
    def probe(_):
        events.append(('pinned',))
        return True
    monkeypatch.setitem(sys.modules,'check',types.SimpleNamespace(check=probe))
    def provider(token):
        assert token=='fixture-api-key'
        events.append(('model-authorized',))
        return True
    monkeypatch.setattr(assistant,'model_ok',provider)
    def wait(check,seconds,error):
        if startup_error and error.startswith('NexSearch did not'):
            raise RuntimeError(error)
        assert check()
    monkeypatch.setattr(assistant,'wait_for',wait)
    envpath=paths['CONFIG']/'model.env'
    paths['CONFIG'].mkdir();envpath.write_bytes(b'old-settings')
    paths['DROPIN'].parent.mkdir();paths['DROPIN'].write_bytes(b'old-dropin')
    monkeypatch.setattr(assistant,'running_host_environment',lambda:envpath.read_bytes().splitlines())
    settings=tmp_path/'sealed-in-production.json';profile=tmp_path/'profile.json'
    settings.write_text(json.dumps({'api_key':'fixture-api-key',
        'ssh_key':'-----BEGIN OPENSSH PRIVATE KEY-----\nfixture',
        'known_hosts':assistant.VPS+' ssh-ed25519 '+'A'*64+'\n'}))
    profile.write_text('{}')
    restart=('restart',assistant.HOST)
    if startup_error:
        with pytest.raises(RuntimeError,match='NexSearch did not'):assistant.activate(settings,profile)
        assert envpath.read_bytes()==b'old-settings' and paths['DROPIN'].read_bytes()==b'old-dropin'
        assert events.count(restart)==2
    else:
        assistant.activate(settings,profile)
        assistant.activate(settings,profile)
        assert b'NEXSEARCH_ASSISTANT_MODEL=qwen3.8-flash-next' in envpath.read_bytes()
        assert events.count(restart)==1
        assert b'-L 127.0.0.1:18081:127.0.0.1:18080' in paths['UNIT'].read_bytes()
    assert events.index(('model-authorized',))<events.index(restart)

def test_office_https_relay_checks_the_local_and_public_identity(tmp_path, monkeypatch):
    source = Path(__file__).resolve().parents[2] / 'ubuntu/tunnel/setup-assistant.py'
    spec = importlib.util.spec_from_file_location('setup_https_fixture', source)
    assistant = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(assistant)
    calls = []
    unit = tmp_path / 'https.service'
    profile = tmp_path / 'profile.json'
    profile.write_text(json.dumps({'url': 'https://remote.nexsearch.ru'}))
    monkeypatch.setattr(assistant, 'HTTPS_UNIT', unit)
    monkeypatch.setattr(assistant, 'systemctl', lambda *args: calls.append(args))
    monkeypatch.setattr(assistant, 'write', lambda path,data: path.write_bytes(data))
    monkeypatch.setattr(assistant, 'wait_for', lambda check,seconds,error: check())
    monkeypatch.setitem(sys.modules, 'check', types.SimpleNamespace(
        check=lambda value: calls.append(('check', value['url'])) or True))
    assistant.activate_https(profile)
    assert calls == [('check', 'https://127.0.0.1:8743'), ('daemon-reload',),
        ('restart', assistant.HTTPS_RELAY), ('enable', '--now', assistant.HTTPS_RELAY),
        ('check', 'https://remote.nexsearch.ru')]
    assert b'-R 127.0.0.1:18743:127.0.0.1:8743 nexsearch-https-client@' in unit.read_bytes()
    assert b'StrictHostKeyChecking=yes' in unit.read_bytes()
