"""Check a private remote last-success.json on stdin from an independent monitor."""
import datetime as dt
import json
import sys

try:
    data = json.loads(sys.stdin.buffer.read(4096))
    stamp = dt.datetime.strptime(data['created_at'], '%Y-%m-%dT%H-%M-%SZ').replace(tzinfo=dt.timezone.utc)
    age = dt.datetime.now(dt.timezone.utc) - stamp
    if not dt.timedelta(0) <= age <= dt.timedelta(hours=26) or not data['manifest'].endswith('/manifest.json'):
        raise ValueError
except (ValueError, TypeError, KeyError, AttributeError):
    sys.exit('Backup missing, invalid or overdue: check the snapshot job and remote storage.')
