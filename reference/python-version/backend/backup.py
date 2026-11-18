"""python3 backend/backup.py /absolute/path/backup.sqlite3"""
import os
from pathlib import Path
import sqlite3
import sys
source=Path(os.environ.get('DATA_DIR',Path(__file__).resolve().parents[1]/'data'))/'manager.sqlite3'
if len(sys.argv)!=2: raise SystemExit('Usage: python3 backend/backup.py <new-backup.sqlite3>')
target=Path(sys.argv[1]).resolve()
if not source.exists():raise SystemExit('Database not found')
if target.exists():raise SystemExit('Refusing to overwrite existing backup')
target.parent.mkdir(parents=True,exist_ok=True)
with sqlite3.connect(str(source)) as src,sqlite3.connect(str(target)) as dst:
    src.backup(dst)
    if dst.execute('PRAGMA integrity_check').fetchone()[0]!='ok':raise SystemExit('Integrity check failed')
print('Backup saved:',target)
