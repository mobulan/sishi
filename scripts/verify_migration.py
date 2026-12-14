"""Independent, read-only reconciliation of a freshly migrated, untouched book.
Usage: python scripts/verify_migration.py source.xlsm data
Requires openpyxl. No values, security codes or personal paths are printed.
"""
import argparse
import datetime as dt
import hashlib
import json
import math
from pathlib import Path

from openpyxl import load_workbook
from openpyxl.utils.datetime import from_excel


def require(condition, info):
    if not condition:
        raise ValueError(info)


def close(a, b, tolerance=1e-7):
    return math.isclose(float(a), float(b), rel_tol=1e-12, abs_tol=tolerance)


def sha256(path):
    return hashlib.sha256(path.read_bytes()).digest()


def verify(source, directory):
    book_file = directory / 'book.json'
    before = sha256(source), sha256(book_file)
    book = json.loads(book_file.read_text(encoding='utf-8'))
    wb = load_workbook(source, data_only=True, read_only=True, keep_links=False)
    try:
        require(not book['events'] and not book['plans'] and not book['prices'] and not book.get('draft'),
                'Please use a clean migration in a separate folder')
        dash = wb['Dashboard']
        require(len(book['assets']) == len(book['groups']) == 4, 'Opening asset count')
        require(close(dash['K2'].value, book['threshold']), 'Trigger threshold')
        rows = list(r for r in wb['History'].iter_rows(min_row=2, max_col=11, values_only=True)
                    if any(x is not None for x in r))
        require(len(rows) == len(book['archive']) > 0, 'Snapshot count')
        for i, (row, snapshot) in enumerate(zip(rows, book['archive']), 2):
            day = row[0]
            if isinstance(day, (int, float)):
                day = from_excel(day, epoch=wb.epoch)
            if isinstance(day, dt.datetime):
                day = day.date()
            require(str(day).replace('/', '-') == snapshot['d'], f'History A{i}')
            values = [*snapshot['v'], snapshot['total'], *snapshot['b'], snapshot['capital']]
            require(len(values) == 10 and all(close(a, b) for a, b in zip(row[1:], values)),
                    f'History B:K row {i}')
        require(book['archive'][-1]['d'] == book['base'], 'Migration date')
        matches = 0
        for i, (a, g, target) in enumerate(zip(book['assets'], book['groups'], ['J4','J5','K4','K5'])):
            row = i + 2
            require(g['name'] == dash[f'A{row}'].value and a['group'] == g['id'], 'Class order')
            require(close(g['target'], dash[target].value), 'Class target')
            require(a['key'] == 'f' + str(dash[f'C{row}'].value).zfill(6), 'Asset code')
            require(close(a['opening'], dash[f'D{row}'].value), 'Opening market value')
            require(close(a['basis'], dash[f'H{row}'].value), 'Opening net capital')
            require(not a['pending'] and a['inferred'], 'Unconfirmed opening estimate required')
            market = json.loads((directory / 'market' / (a['key']+'.json')).read_text(encoding='utf-8'))
            require(market['key'] == a['key'] and market['kind'] == a['kind'], 'Series identity')
            nav = {p['d']: p['p'] for p in market['points']}
            require(a['kind'] != 'money' or (a['price'] == 1 and close(a['qty'],a['opening'])), 'Money face value')
            if a['kind'] == 'money':
                continue
            require(close(a['price'], nav[book['base']]), 'Migration NAV')
            require(abs(a['qty'] - a['opening']/a['price']) <= .00500001, 'Opening quantity')
            n = sum(abs(s['v'][i] - nav[s['d']]*a['qty']) < .015
                    for s in book['archive'][-10:] if s['d'] in nav)
            require(a['matches'] == n, 'Recent overlap count')
            matches += n
    finally:
        wb.close()
    require(before == (sha256(source), sha256(book_file)), 'File changed while checking')
    print(f"Verified {len(rows)} snapshots | {book['archive'][0]['d']} to {book['base']} | "
          f"{len(rows)*10} numeric fields | {matches} recent NAV matches | files unchanged")


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('source', type=Path)
    parser.add_argument('directory', type=Path)
    args = parser.parse_args()
    verify(args.source, args.directory)
