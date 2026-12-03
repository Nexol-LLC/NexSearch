#!/usr/bin/env python3
"""Install the office-side SSH relay using only its signed, decrypted settings."""
import http.client
import json
import os
from pathlib import Path
import re
import select
import socket
import subprocess
import sys
import tempfile
import time


VPS = '104.171.129.16'
MODEL = 'qwen3.8-flash-next'
PORT = 18081
RELAY = 'nexsearch-ai-client.service'
HTTPS_RELAY = 'nexsearch-https-client.service'
HOST = 'nexsearch.service'
CONFIG = Path('/etc/nexsearch-ai')
PROXY = CONFIG / 'ssh-proxy.py'
UNIT = Path('/etc/systemd/system') / RELAY
HTTPS_UNIT = Path('/etc/systemd/system') / HTTPS_RELAY
DROPIN = Path('/etc/systemd/system/nexsearch.service.d/55-assistant-relay.conf')


def proxy():
    with socket.create_connection((VPS, 22), timeout=7) as connection:
        if not connection.recv(256, socket.MSG_PEEK).startswith(b'SSH-'):
            raise RuntimeError('The VPS did not send its SSH identification')
        connection.settimeout(None)
        input_fd = sys.stdin.fileno()
        while True:
            ready, _, _ = select.select([input_fd, connection], [], [])
            if connection in ready:
                data = connection.recv(65536)
                if not data:
                    return
                sys.stdout.buffer.write(data)
                sys.stdout.buffer.flush()
            if input_fd in ready:
                data = os.read(input_fd, 65536)
                if not data:
                    return
                connection.sendall(data)


def validate(value):
    if set(value) != {'api_key', 'ssh_key', 'known_hosts'}:
        raise ValueError('Unexpected assistant relay settings')
    if not re.fullmatch(r'[A-Za-z0-9._~+/-]{8,510}={0,2}', value['api_key']):
        raise ValueError('Invalid model key format')
    key = value['ssh_key']
    if not key.startswith('-----BEGIN OPENSSH PRIVATE KEY-----\n') or len(key) > 4000:
        raise ValueError('Invalid assistant relay identity')
    host = re.escape(VPS)
    if not re.fullmatch(host + r' ssh-ed25519 [A-Za-z0-9+/=]{60,90}\n', value['known_hosts']):
        raise ValueError('Invalid pinned VPS host key')
    return value


def systemctl(*args, capture=False):
    return subprocess.run(['systemctl', *args], check=True, timeout=100,
                          capture_output=capture, text=True).stdout


def write(path, data, mode=0o644, uid=0, gid=0):
    if path.exists() and path.read_bytes() == data:
        stat = path.stat()
        if (stat.st_mode & 0o777, stat.st_uid, stat.st_gid) == (mode, uid, gid):
            return False
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        name = Path(handle.name)
        try:
            handle.write(data)
            handle.flush()
            os.fchmod(handle.fileno(), mode)
            os.fchown(handle.fileno(), uid, gid)
            name.replace(path)
        finally:
            name.unlink(missing_ok=True)
    return True


def wait_for(check, seconds, failure):
    deadline = time.monotonic() + seconds
    while True:
        try:
            if check():
                return
        except (OSError, ValueError, http.client.HTTPException):
            pass
        if time.monotonic() >= deadline:
            raise RuntimeError(failure)
        time.sleep(1)


def model_ok(token):
    conn = http.client.HTTPConnection('127.0.0.1', PORT, timeout=6)
    try:
        conn.request('GET', '/v1/models', headers={'Authorization': 'Bearer ' + token})
        response = conn.getresponse()
        return response.status == 200 and any(
            item.get('id') == MODEL for item in json.loads(response.read(65536)).get('data', []))
    finally:
        conn.close()


def relay_unit(https=False):
    description = 'NexSearch public HTTPS relay' if https else 'NexSearch private model relay'
    forwarding = ('-R 127.0.0.1:18743:127.0.0.1:8743 nexsearch-https-client' if https
                  else f'-L 127.0.0.1:{PORT}:127.0.0.1:18080 nexsearch-ai-client')
    return f"""[Unit]
Description={description}
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
User=nexsearch
Group=nexsearch
ExecStart=/usr/bin/ssh -F /dev/null -N -T -i {CONFIG}/relay.key -o IdentityAgent=none -o IdentitiesOnly=yes -o BatchMode=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=20 -o ServerAliveCountMax=3 -o StrictHostKeyChecking=yes -o UserKnownHostsFile={CONFIG}/known_hosts -o HostKeyAlgorithms=ssh-ed25519 -o "ProxyCommand=/usr/bin/python3 {PROXY} proxy" {forwarding}@{VPS}
Restart=always
RestartSec=5
NoNewPrivileges=yes
PrivateTmp=yes
ProtectHome=yes
ProtectSystem=strict

[Install]
WantedBy=multi-user.target
""".encode()


def running_host_environment():
    pid = int(systemctl('show', HOST, '-p', 'MainPID', '--value', capture=True))
    return (Path('/proc') / str(pid) / 'environ').read_bytes().split(b'\0')


def activate(settings_path, profile_path):
    import pwd
    from check import check

    settings = validate(json.loads(settings_path.read_text(encoding='utf-8')))
    profile = json.loads(profile_path.read_text(encoding='utf-8'))
    local = dict(profile, url='https://127.0.0.1:8743')
    check(local)
    account = pwd.getpwnam('nexsearch')
    CONFIG.mkdir(exist_ok=True, mode=0o750)
    os.chown(CONFIG, 0, account.pw_gid)
    CONFIG.chmod(0o750)
    relay_parts = [
        write(PROXY, Path(__file__).read_bytes(), 0o640, 0, account.pw_gid),
        write(CONFIG / 'relay.key', settings['ssh_key'].encode(), 0o600, account.pw_uid, account.pw_gid),
        write(CONFIG / 'known_hosts', settings['known_hosts'].encode()),
        write(UNIT, relay_unit()),
    ]
    if any(relay_parts):
        systemctl('daemon-reload')
        systemctl('restart', RELAY)
    systemctl('enable', '--now', RELAY)
    token = settings['api_key']
    wait_for(lambda: model_ok(token), 35, 'The authenticated model relay is not ready')

    DROPIN.parent.mkdir(exist_ok=True, mode=0o755)
    envpath = CONFIG / 'model.env'
    dropin = f'[Service]\nEnvironmentFile={envpath}\n'.encode()
    environment = (
        f'NEXSEARCH_ASSISTANT=1\nNEXSEARCH_ASSISTANT_URL=http://127.0.0.1:{PORT}/v1\n'
        f'NEXSEARCH_ASSISTANT_MODEL={MODEL}\nNEXSEARCH_ASSISTANT_STRATA=1\n'
        f'NEXSEARCH_ASSISTANT_API_KEY={token}\n').encode()
    previous_env = envpath.read_bytes() if envpath.exists() else None
    previous_dropin = DROPIN.read_bytes() if DROPIN.exists() else None
    saved = previous_env == environment and previous_dropin == dropin
    active = saved and set(environment.splitlines()).issubset(running_host_environment())
    if not active:
        try:
            write(envpath, environment, 0o600)
            write(DROPIN, dropin)
            systemctl('daemon-reload')
            systemctl('restart', HOST)
            wait_for(lambda: check(local), 40, 'NexSearch did not pass the health check with the new model')
        except Exception:
            for path, data, mode in ((envpath, previous_env, 0o600), (DROPIN, previous_dropin, 0o644)):
                if data is None:
                    path.unlink(missing_ok=True)
                else:
                    write(path, data, mode)
            systemctl('daemon-reload')
            systemctl('restart', HOST)
            raise
    print('Office assistant activated via the authenticated Qwen relay.')


def activate_https(profile_path):
    from check import check

    profile = json.loads(profile_path.read_text(encoding='utf-8'))
    check(dict(profile, url='https://127.0.0.1:8743'))
    if write(HTTPS_UNIT, relay_unit(https=True)):
        systemctl('daemon-reload')
        systemctl('restart', HTTPS_RELAY)
    systemctl('enable', '--now', HTTPS_RELAY)
    wait_for(lambda: check(profile), 65, 'Office HTTPS through SSH is not reachable')
    print('Office HTTPS is reachable through SSH with the pinned certificate.')


if __name__ == '__main__':
    if sys.argv[1:] == ['proxy']:
        proxy()
    elif len(sys.argv) == 3 and sys.argv[1] == '--https':
        activate_https(Path(sys.argv[2]))
    else:
        activate(*(Path(value) for value in sys.argv[1:]))
