"""Verify the office identity and end-to-end availability before accepting cutover."""
from pathlib import Path
import argparse
import json
import socket
import time
import tomllib
from urllib.parse import urlsplit

from check import check


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('scope', choices=['local', 'public'])
    args = parser.parse_args()
    bundle = Path(__file__).resolve().parent
    profile = json.loads((bundle / 'internet-access.json').read_text(encoding='utf-8'))
    config = tomllib.loads((bundle / 'frpc.toml').read_text(encoding='utf-8'))
    endpoint = urlsplit(profile['url'])
    if config['serverAddr'] != endpoint.hostname or config['proxies'][0]['remotePort'] != (endpoint.port or 443):
        raise SystemExit('Office and employee gateway addresses differ.')
    if args.scope == 'local':
        status = check(dict(profile, url='https://127.0.0.1:8743'))
        with socket.create_connection((endpoint.hostname, config['serverPort']), timeout=8):
            pass
        print(json.dumps(status))
        return
    deadline = time.monotonic() + 60
    while True:
        try:
            print(json.dumps(check(profile)))
            return
        except (OSError, ValueError, TimeoutError) as error:
            if time.monotonic() >= deadline:
                raise SystemExit(f'Office HTTPS did not pass the end-to-end check: {error}') from error
            time.sleep(2)


if __name__ == '__main__':
    main()
