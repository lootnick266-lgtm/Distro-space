#!/bin/bash
# Managed host installation. No Telegram token is stored on the VPS.
set -euo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077

if [[ ${EUID} -ne 0 ]]; then
  echo "Run this installer as root." >&2
  exit 1
fi
mode=${1:---install}
if [[ "$mode" != --install && "$mode" != --disable ]]; then
  echo "Usage: install-ssh-alerts.sh [--install|--disable]" >&2
  exit 2
fi
changed=0
worker=/usr/local/sbin/distro-ssh-alert.py
queue=/var/spool/distro-ssh-alert
pam=/etc/pam.d/sshd
pam_line='session optional pam_exec.so quiet seteuid type=open_session /usr/bin/timeout 2s /usr/bin/python3 -I /usr/local/sbin/distro-ssh-alert.py enqueue'
work_dir=$(mktemp -d /run/distro-ssh-alert-install.XXXXXX)
trap 'rm -rf -- "$work_dir"' EXIT

install_managed() {
  local source=$1 target=$2 permissions=$3
  if [[ -L "$target" || ( -e "$target" && ! -f "$target" ) ]]; then
    echo "Refusing non-regular managed file: $target" >&2
    exit 1
  fi
  if ! cmp -s "$source" "$target" || [[ $(stat -c '%u:%g:%a' "$target" 2>/dev/null || true) != "0:0:$permissions" ]]; then
    install -o root -g root -m "$permissions" "$source" "$target"
    changed=1
  fi
}

# Generate a new PAM file from the existing one; preserve all unrelated lines.
render_pam() {
  /usr/bin/python3 -I - "$pam" "$work_dir/sshd.pam" "$mode" "$pam_line" <<'PY_PAM'
import sys
from pathlib import Path
source, target, mode, canonical = sys.argv[1:]
content = Path(source).read_text()
lines = content.splitlines(keepends=True)
def managed(line):
    return line.lstrip().startswith('session ') and '/usr/local/sbin/distro-ssh-alert.py enqueue' in line
result = ''.join(line for line in lines if not managed(line))
if mode == '--install':
    result = result.rstrip('\n') + '\n\n' + canonical + '\n'
Path(target).write_text(result)
PY_PAM
}

if [[ -L "$pam" || ! -f "$pam" ]]; then
  echo "Expected a regular /etc/pam.d/sshd file." >&2
  exit 1
fi

if [[ "$mode" == --disable ]]; then
  render_pam
  install_managed "$work_dir/sshd.pam" "$pam" "$(stat -c '%a' "$pam")"
  if systemctl is-enabled --quiet distro-ssh-alert.timer 2>/dev/null || systemctl is-active --quiet distro-ssh-alert.timer; then
    systemctl disable --now distro-ssh-alert.timer
    changed=1
  fi
  if systemctl is-active --quiet distro-ssh-alert.service; then
    systemctl stop distro-ssh-alert.service
    changed=1
  fi
  echo "changed=$changed"
  exit 0
fi

if [[ -L "$queue" || ( -e "$queue" && ! -d "$queue" ) ]]; then
  echo "Expected a private queue directory." >&2
  exit 1
fi
if [[ $(stat -c '%u:%g:%a' "$queue" 2>/dev/null || true) != '0:0:700' ]]; then
  install -d -o root -g root -m 0700 "$queue"
  changed=1
fi

cat > "$work_dir/distro-ssh-alert.py" <<'PY_WORKER'
#!/usr/bin/python3
"""Queue SSH session events locally and deliver through the existing bot webhook."""
import datetime
import fcntl
import ipaddress
import json
import os
from pathlib import Path
import socket
import stat
import subprocess
import sys
import syslog
import tempfile
import time
import urllib.error
import urllib.request
import uuid

QUEUE = Path('/var/spool/distro-ssh-alert')
MAX_EVENTS = 1000


def report(message):
    syslog.openlog('distro-ssh-alert')
    syslog.syslog(syslog.LOG_ERR, message)


def private_queue():
    if os.geteuid() != 0:
        raise RuntimeError('root required')
    QUEUE.mkdir(mode=0o700, parents=False, exist_ok=True)
    info = QUEUE.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0 or stat.S_IMODE(info.st_mode) != 0o700:
        raise RuntimeError('unsafe queue permissions')
    return QUEUE


def text(value, limit=128):
    return ' '.join(str(value).split())[:limit]


def enqueue(test=False):
    if not test and (os.environ.get('PAM_SERVICE') != 'sshd' or os.environ.get('PAM_TYPE') != 'open_session'):
        return
    folder = private_queue()
    if sum(1 for _ in folder.glob('*.json')) >= MAX_EVENTS:
        raise RuntimeError('SSH alert queue full; new event not stored')
    event = {
        'id': uuid.uuid4().hex,
        'host': text(socket.gethostname()),
        'user': 'root' if test else text(os.environ.get('PAM_USER', '')),
        'source': '127.0.0.1' if test else text(os.environ.get('PAM_RHOST', '')),
        'tty': 'self-test' if test else text(os.environ.get('PAM_TTY', '')),
        'time': datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds'),
        'test': test,
    }
    if not event['user'] or not event['source']:
        raise RuntimeError('SSH event missing user or source')
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=folder, prefix='.event-', delete=False) as output:
            temporary = Path(output.name)
            json.dump(event, output, ensure_ascii=False)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, folder / (str(time.time_ns()) + '-' + event['id'] + '.json'))
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def bot_url():
    result = subprocess.run([
        '/usr/local/bin/k3s', 'kubectl',
        '--kubeconfig=/etc/rancher/k3s/k3s.yaml', '--request-timeout=4s',
        '--cache-dir=' + str(QUEUE / '.kubectl-cache'),
        '-n', 'distro-space', 'get', 'service', 'telegrambot',
        '-o', 'jsonpath={.spec.clusterIP}',
    ], capture_output=True, text=True, timeout=8, check=True)
    address = ipaddress.ip_address(result.stdout.strip())
    host = '[' + str(address) + ']' if address.version == 6 else str(address)
    return 'http://' + host + ':8080/webhook'


def payload(event):
    details = '\n'.join([
        'Сервер: ' + text(event['host']),
        'Пользователь: ' + text(event['user']),
        'Источник: ' + text(event['source']),
        'Терминал: ' + (text(event['tty']) or 'без терминала'),
        'Время UTC: ' + text(event['time']),
        'ID события: ' + text(event['id']),
    ])
    return {
        'status': 'firing',
        'alerts': [{
            'status': 'firing',
            'labels': {
                'alertname': 'SSHLoginTest' if event.get('test') else 'SSHLogin',
                'severity': 'info',
            },
            'annotations': {
                'summary': 'Тест SSH-уведомлений' if event.get('test') else 'Открыта SSH-сессия',
                'description': details,
            },
        }],
    }


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def deliver(url, event):
    # Cluster traffic goes directly to the Service, without proxies or redirects.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    request = urllib.request.Request(
        url, data=json.dumps(payload(event), ensure_ascii=False).encode('utf-8'),
        headers={'Content-Type': 'application/json'}, method='POST',
    )
    with opener.open(request, timeout=12) as response:
        if response.status != 200:
            raise RuntimeError('bot did not accept SSH event')
        response.read(4096)


def check_bot():
    private_queue()
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    request = urllib.request.Request(bot_url(), method='GET')
    try:
        with opener.open(request, timeout=5) as response:
            status = response.status
    except urllib.error.HTTPError as error:
        status = error.code
        error.close()
    if status != 405:
        raise RuntimeError('expected HTTP 405 from the bot GET probe')


def send_pending():
    folder = private_queue()
    with (folder / '.sender.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        events = sorted(folder.glob('*.json'))
        if not events:
            return
        deadline = time.monotonic() + 35
        url = bot_url()
        for path in events:
            if time.monotonic() >= deadline:
                break
            if path.is_symlink() or path.stat().st_size > 8192:
                raise RuntimeError('invalid queue entry; retained')
            event = json.loads(path.read_text(encoding='utf-8'))
            deliver(url, event)
            path.unlink()


def main():
    mode = sys.argv[1] if len(sys.argv) == 2 else ''
    if mode not in {'enqueue', 'send', 'test', 'check'}:
        print('Usage: distro-ssh-alert.py enqueue|send|test|check', file=sys.stderr)
        return 2
    try:
        if mode == 'check':
            check_bot()
        elif mode == 'send':
            send_pending()
        else:
            enqueue(test=mode == 'test')
        return 0
    except Exception:
        # Never log event bodies, kubeconfig data or command stderr.
        report('SSH alert ' + mode + ' failed; check queue permissions, size and bot availability')
        # An alert problem must not turn a PAM session hook into an access failure.
        return 0 if mode == 'enqueue' else 1


if __name__ == '__main__':
    raise SystemExit(main())
PY_WORKER

# Parse without executing notification code or writing pycache files.
/usr/bin/python3 -I -c 'import ast,sys; ast.parse(open(sys.argv[1]).read())' "$work_dir/distro-ssh-alert.py"
install_managed "$work_dir/distro-ssh-alert.py" "$worker" 700

cat > "$work_dir/distro-ssh-alert.service" <<'UNIT_SERVICE'
[Unit]
Description=Deliver queued SSH events through the Distro Telegram bot
Wants=network-online.target
After=network-online.target k3s.service

[Service]
Type=oneshot
User=root
Group=root
UMask=0077
ExecStart=/usr/bin/python3 -I /usr/local/sbin/distro-ssh-alert.py send
TimeoutStartSec=55
NoNewPrivileges=yes
PrivateTmp=yes
UNIT_SERVICE

cat > "$work_dir/distro-ssh-alert.timer" <<'UNIT_TIMER'
[Unit]
Description=Check queued SSH events every 15 seconds

[Timer]
OnBootSec=15s
OnUnitInactiveSec=15s
AccuracySec=1s
Unit=distro-ssh-alert.service

[Install]
WantedBy=timers.target
UNIT_TIMER

systemd-analyze verify "$work_dir/distro-ssh-alert.service" "$work_dir/distro-ssh-alert.timer"
# Read-only probe: no synthetic Telegram notification during deployment.
/usr/bin/python3 -I "$worker" check

install_managed "$work_dir/distro-ssh-alert.service" /etc/systemd/system/distro-ssh-alert.service 644
install_managed "$work_dir/distro-ssh-alert.timer" /etc/systemd/system/distro-ssh-alert.timer 644
systemctl daemon-reload

if ! systemctl is-enabled --quiet distro-ssh-alert.timer || ! systemctl is-active --quiet distro-ssh-alert.timer; then
  systemctl enable --now distro-ssh-alert.timer
  changed=1
fi

if [[ ! -e /etc/pam.d/sshd.before-distro-ssh-alert ]]; then
  cp -a -- "$pam" /etc/pam.d/sshd.before-distro-ssh-alert
  chmod 0600 /etc/pam.d/sshd.before-distro-ssh-alert
  changed=1
fi
render_pam
install_managed "$work_dir/sshd.pam" "$pam" "$(stat -c '%a' "$pam")"
echo "changed=$changed"
