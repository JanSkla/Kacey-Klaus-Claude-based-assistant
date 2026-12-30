"""Puts the films, the pictures and the shop's texts into the plugins.

    python tools/plugin-films/install.py [<folder with the renders>]

plugins/<id>/shop/{day,evening}.{mp4,png} from out/<id>-<theme>.mp4 and
<id>-<theme>-poster.png; the texts (canvas/data.py) into manifest.json "shop".
What a plugin may do is not a text: the page says it from `capabilities`.
"""
import json, os, re, shutil, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, 'canvas'))
from data import P, ORDER
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, 'out')
CAT = {'den': 'day', 'dum': 'home', 'soubory': 'files', 'kacey': 'self'}
for n, i in enumerate(ORDER):
    d = os.path.join(HERE, '..', '..', 'plugins', i)
    os.makedirs(os.path.join(d, 'shop'), exist_ok=True)
    for th in ('day', 'evening'):
        shutil.copyfile(os.path.join(OUT, f'{i}-{th}.mp4'), os.path.join(d, 'shop', th + '.mp4'))
        shutil.copyfile(os.path.join(OUT, f'{i}-{th}-poster.png'), os.path.join(d, 'shop', th + '.png'))
    p = os.path.join(d, 'manifest.json')
    s = open(p, encoding='utf-8').read()
    m = json.loads(s)
    block = '"shop": ' + json.dumps({'line': P[i][1], 'category': CAT[P[i][2]], 'does': P[i][3], 'order': n + 1}, ensure_ascii=False, indent=2).replace('\n', '\n  ')
    if 'shop' in m:
        s = re.sub(r'"shop": \{[^{}]*\}', lambda _: block, s)
    else:
        s = re.sub(r'("description": "(?:[^"\\]|\\.)*",?)', lambda g: g.group(1) + '\n  ' + block + ',', s, count=1)
    assert json.loads(s)['shop']['line'] == P[i][1], i
    open(p, 'w', encoding='utf-8', newline='\n').write(s)
    print(i, 'ok')
