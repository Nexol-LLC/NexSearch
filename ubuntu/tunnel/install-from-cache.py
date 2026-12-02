"""Install the office connector from the signed host release or its legacy Git cache."""
from pathlib import Path
import json, os, subprocess, sys, tempfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from network.updates import prepare

def install_from_cache(program, cache, public, work, options=()):
    installed = json.loads((program / 'package-info.json').read_text())
    archive = program / 'ubuntu/tunnel/office-connect.zip'
    embedded = installed.get('office_tunnel_auto') is True
    if not embedded:
        archive = work / 'office-connect.zip'
        archive.write_bytes(subprocess.check_output([
            'git', '--git-dir', str(cache), 'show',
            'refs/remotes/origin/host:.updates/host-office-connect.zip']))
        archive.chmod(0o600)
    result = prepare(archive, public, work, 'OfficeTunnel')
    stage = Path(result['state_file']).parent
    manifest = json.loads((stage / 'release.json').read_text())
    if manifest['source_commit'] != installed['source_commit'] or manifest['version'] != installed['version']:
        raise RuntimeError('Пакет подключения не совпадает с установленной версией хоста. Дождитесь завершения nexsearch-update.service и повторите команду.')
    env = None
    if embedded:
        profile = program / 'internet-access.json'
        if not profile.is_file():
            raise RuntimeError('В установленном обновлении нет профиля подключения.')
        env = {**os.environ, 'NEXSEARCH_OFFICE_EXPECTED_PROFILE': str(profile)}
    subprocess.run(['bash', str(stage / 'connect-office.sh'), *options], check=True, env=env)

if __name__ == '__main__':
    if sys.platform != 'linux' or os.geteuid() != 0:
        raise SystemExit('Запустите эту команду через sudo на офисном Ubuntu-хосте NexSearch')
    if sys.argv[1:] not in ([], ['--replace-tunnel']):
        raise SystemExit('Допустимый аргумент: --replace-tunnel')
    with tempfile.TemporaryDirectory(prefix='nexsearch-office-connect-', dir='/var/tmp') as temporary:
        install_from_cache(Path('/opt/nexsearch/current'), Path('/var/lib/nexsearch-updater/repo.git'),
                           Path('/etc/nexsearch'), Path(temporary), sys.argv[1:])
