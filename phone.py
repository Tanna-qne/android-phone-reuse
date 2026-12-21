"""Termux runner. Pull a single, predefined read-only task at a time."""
import getpass
import json
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import time
import urllib.request
from urllib.parse import urlsplit

ERROR_TYPES = (OSError, ValueError, KeyError, TypeError)

def run(kind):
    if kind == 'ping':
        return {'reply': 'pong'}
    if kind == 'storage':
        return {'free_mib': shutil.disk_usage(Path.home()).free // (1024**2)}
    if kind == 'battery':
        if not shutil.which('termux-battery-status'):
            return {'error': 'install_termux_api'}
        try:
            raw = subprocess.check_output(['termux-battery-status'], timeout=12,
                                          stderr=subprocess.DEVNULL)
            percent = json.loads(raw)['percentage']
            if type(percent) is int and 0 <= percent <= 100:
                return {'percent': percent}
        except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
            pass
        return {'error': 'battery_unavailable'}
    raise ValueError('unsupported task')

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None

def worker(url, key):
    parts = urlsplit(url)
    if parts.scheme != 'https' or not parts.hostname or parts.netloc != parts.hostname or parts.path not in ('','/') or parts.query or parts.fragment:
        raise ValueError('请输入 HTTPS Worker 根地址')
    if not re.fullmatch('[a-f0-9]{64}',key):
        raise ValueError('设备口令格式不对')
    client = urllib.request.build_opener(NoRedirect)
    def post(path, data):
        request = urllib.request.Request(url.rstrip('/') + path,
            json.dumps(data).encode(), headers={'Content-Type':'application/json',
            'Authorization':'Bearer '+key,
            'User-Agent':'android-phone-reuse/1.0'})
        with client.open(request,timeout=15) as response:
            return json.loads(response.read(4096))
    return post

def once(post):
    job = post('/take', {})
    if not job:
        return '空闲'
    result = run(job['kind'])
    post('/done', {'id':job['id'], 'lease':job['lease'], 'result':result})
    return '已回传 '+job['kind']

def main(argv=None, post_factory=worker, prompt=input, read_secret=getpass.getpass,
         sleep=time.sleep, out=print):
    """Entry point. Returns 0 on idle/success, non-zero on any failure.

    Single-run mode exits non-zero on connection, auth, response or report
    failure so automation cannot mistake it for an idle run. Loop mode keeps
    the original retry/back-off behaviour.
    """
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv == ['keys']:
        for name in ('OWNER','DEVICE'):
            print(name, secrets.token_hex(32))
        return 0
    if argv == ['check']:
        for kind in ('ping','storage','battery'):
            print(kind,run(kind))
        return 0
    loop = '--loop' in argv
    try:
        post = post_factory(prompt('Worker 根地址：').strip(),
                            read_secret('DEVICE：').strip())
    except ERROR_TYPES as exc:
        out('连接失败', getattr(exc,'code',type(exc).__name__), flush=True)
        return 1
    delay = 60
    while True:
        try:
            out(once(post), flush=True)
            delay = 60
        except ERROR_TYPES as exc:
            out('连接失败', getattr(exc,'code',type(exc).__name__), flush=True)
            delay = min(delay*2,900)
            if not loop:
                return 1
            sleep(delay)
            continue
        if not loop:
            return 0
        sleep(delay)

if __name__ == '__main__':
    raise SystemExit(main())
