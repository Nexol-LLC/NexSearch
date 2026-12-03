"""Encrypt a generated office bundle for the verified office certificate."""
from pathlib import Path
import argparse
import io
import json
import tarfile
from envelope import ASSISTANT_FILE, FILES, canonical, seal
from urllib.parse import urlsplit


def build(bundle, certificate, output, assistant=None):
    profile_bytes = (bundle / 'employees/internet-access.json').read_bytes()
    profile = json.loads(profile_bytes)
    if urlsplit(profile['url']).scheme != 'https':
        raise ValueError('Expected an HTTPS gateway profile')
    archive = io.BytesIO()
    with tarfile.open(fileobj=archive, mode='w:gz') as package:
        names = FILES | ({ASSISTANT_FILE} if assistant is not None else set())
        for name in sorted(names):
            data = canonical(assistant) if name == ASSISTANT_FILE else (bundle / 'office' / name).read_bytes()
            if name.endswith('.sh'):
                data = data.replace(b'\r\n', b'\n')
            if name == 'internet-access.json' and json.loads(data) != profile:
                raise ValueError('Office and employee gateway profiles differ')
            member = tarfile.TarInfo('nexsearch-office-tunnel/' + name)
            member.size = len(data)
            member.mode = 0o600
            package.addfile(member, io.BytesIO(data))
    payload = seal(archive.getvalue(), certificate.read_bytes(), profile)
    with output.open('xb') as destination:
        destination.write(canonical(payload) + b'\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--bundle', required=True, type=Path)
    parser.add_argument('--office-certificate', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    build(args.bundle, args.office_certificate, args.output)
