import re, json, random, math, os
HERE=os.path.dirname(os.path.abspath(__file__)); OUT=os.path.join(HERE,'project')
REPO=os.path.abspath(os.path.join(HERE,'../../..'))
LOGO=re.search(r' d="([^"]+)"',open(REPO+'/public/icons/logo.svg',encoding='utf-8').read()).group(1)
IC=dict(re.findall(r"^\s+(\w+): '([^']+)'",open(REPO+'/public/js/core/icons.js',encoding='utf-8').read(),re.M))
IC['pin']='M-5,-7 L5,-7 L5,1 L0,7 L-5,1 Z M-1,-3 L1,-3 L1,-1 L-1,-1 Z'
IC['way']='M-7,-7 L-3,-7 L-3,-3 L-7,-3 Z M3,3 L7,3 L7,7 L3,7 Z M0,-5 L5,-5 L5,0'
IC['here']='M-3,-3 L3,-3 L3,3 L-3,3 Z M0,-8 L0,-5 M0,5 L0,8 M-8,0 L-5,0 M5,0 L8,0'
IC['minus']='M-6,0 L6,0'
IC['brush']='M-7,5 L-3,-3 L2,3 L7,-6'
def ic(n,s=18): return f'<svg viewBox="-9 -9 18 18" width="{s}" height="{s}" aria-hidden="true" style="display:block;flex:none;fill:none;stroke:currentColor;stroke-width:1.6"><path d="{IC[n]}"/></svg>'
WAY='#78a9ff'; MIMO='#a56eff'
HEAD='''<!doctype html>
<html lang="cs">
<head>
<meta charset="utf-8">
<title>%s</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Handjet:wght@500;600&family=Instrument+Sans:wght@400;500;600&display=swap">
<style>
body{margin:0;background:#08080B}
a{color:#fff}a:hover{color:#9A9AA6}
.k{--bg:#08080B;--l2:#15151A;--l3:#2A2A32;--line:#2A2A32;--line2:#5C5C66;--ink:#fff;--ink3:#9A9AA6;--acc:#1414FF;--err:#FF5A4F;color-scheme:dark;box-sizing:border-box;background:var(--bg);color:var(--ink);font:400 13px/1.4 "Instrument Sans",system-ui,sans-serif;font-variant-numeric:tabular-nums}
.k.vecer{--bg:#0B0A09;--l2:#161615;--l3:#2C2B29;--line:#2C2B29;--line2:#63605A;--ink:#F4ECDD;--ink3:#A5A198;--acc:#B34A12;--err:#FF4242}
.k *{box-sizing:border-box}.k button,.k input,.k select{font:inherit;color:inherit;border-radius:0}.k button{cursor:pointer}
.k :focus-visible{outline:2px solid var(--ink);outline-offset:1px}
.k .btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:36px;padding:0 14px;font-size:12px;font-weight:600;white-space:nowrap;background:var(--bg);border:1.6px solid var(--ink)}
.k .pri{background:var(--ink);color:var(--acc)}
.k .in{width:100%%;min-width:0;min-height:38px;padding:7px 10px;background:var(--l2);border:1px solid var(--line2)}
.k .cap{display:flex;flex-direction:column;gap:6px;font-size:11px;color:var(--ink3)}.k .cap>*{font-size:13px;color:var(--ink)}
.k .seg{display:flex;border:1px solid var(--line2)}.k .seg button{flex:1 0 auto;white-space:nowrap;min-height:36px;padding:0 12px;font-size:12px;font-weight:600;background:none;border:0}.k .seg button[aria-pressed="true"]{background:var(--acc);box-shadow:inset 0 0 0 1px var(--ink)}
.k .row{display:flex;align-items:center;gap:10px;width:100%%;min-height:44px;padding:6px 0;text-align:left;background:none;border:0;border-bottom:1px solid var(--line)}
.k .pix{font-family:Handjet,"Instrument Sans",sans-serif;font-weight:600}
.k .lnk{padding:0;background:none;border:0;font-size:12px;font-weight:600;text-decoration:underline;text-underline-offset:3px}
</style>
</helmet>
'''
def page(name,title,body,w,h,logic='class Component extends DCLogic { renderVals() { return {}; } }',props=None):
    p=dict(props or {}); p['$preview']={'width':w,'height':h}
    open(os.path.join(OUT,name+'.dc.html'),'w',encoding='utf-8',newline='\n').write(HEAD%title+body+"\n</x-dc>\n<script type=\"text/x-dc\" data-dc-script data-props='"+json.dumps(p,ensure_ascii=False).replace("'",'&#39;')+"'>\n"+logic+"\n</script>\n</body>\n</html>\n")

def sq(style,s=8): return f'<span aria-hidden="true" style="flex:none;width:{s}px;height:{s}px;{style}"></span>'
NAV=[(None,[('chat','Chat',''),('cal','Kalendář','11'),('tick2','Úkoly','4'),('book','Deník','')]),('Ráno a noc',[('sun','Ráno',''),('tick2','Návrhy od Kacey','2'),('doc','Ranní brief',''),('rule','Pravidla','')]),('Soubory',[('pic','Galerie',''),('board','Whiteboardy',''),('book','Knihovna',''),('box','Úložiště','')]),('Doma a venku',[('eye','Hlídač zpráv','1'),('bulb','Světla',''),('pin','Lokace','')]),('Kacey',[('plug','Pluginy',''),('set','Nastavení','')])]
def nav(cur):
    o=f'<nav aria-label="Menu" style="flex:0 0 208px;padding:18px 10px;border-right:1px solid var(--line)"><svg role="img" aria-label="Kacey" viewBox="11.9 11.4 50.4 11.1" width="90" height="20" style="display:block;margin:-1px 10px 14px"><path fill="currentColor" d="{LOGO}"/></svg>'
    for h,items in NAV:
        if h: o+=f'<div style="height:32px;padding:12px 0 0 10px;font-size:11px;font-weight:500;color:var(--ink3)">{h}</div>'
        for i,n,b in items:
            on=n==cur
            o+=f'<button type="button"{" aria-current=page".replace("page",chr(34)+"page"+chr(34)) if on else ""} style="display:flex;align-items:center;gap:10px;width:100%;height:{34 if not h else 31}px;padding:0 10px;border:0;text-align:left;background:{"var(--l2)" if on else "none"};{"font-weight:600;box-shadow:inset 2px 0 0 var(--ink)" if on else ""}"><span style="color:{"var(--ink)" if on or not h else "var(--ink3)"}">{ic(i)}</span><span style="flex:1">{n}</span><span style="font-size:11px;color:var(--ink3)">{b}</span></button>'
    return o+'</nav>'
def top(t,chip=''): return f'<header style="flex:0 0 54px;display:flex;align-items:center;gap:12px;padding:0 18px 0 24px;border-bottom:1px solid var(--line)"><h1 style="margin:0;font-size:20px;line-height:24px;font-weight:600">{t}</h1><span style="margin-left:auto"></span>{chip}<span style="display:flex;align-items:center;gap:7px;font-size:12px;color:var(--ink3)">{sq("border:1px solid var(--ink);background:var(--ink)",7)}slyším na „KC“</span></header>'
def tabs(cur):
    o='<nav aria-label="Hlavní navigace" style="flex:none;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));border-top:1px solid var(--line)">'
    for i,n in [('chat','Chat'),('cal','Kalendář'),('tick2','Úkoly'),('book','Deník'),('more','Víc')]:
        on=n==cur
        o+=f'<button type="button" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;height:54px;background:none;border:0;border-top:2px solid {"var(--ink)" if on else "transparent"};font-size:11px;line-height:14px;color:{"var(--ink)" if on else "var(--ink3)"};{"font-weight:600" if on else ""}">{ic(i)}<span>{n}</span></button>'
    return o+'</nav>'
def phead(t,back=True,chip=''): return f'<header style="flex:0 0 48px;display:flex;align-items:center;gap:4px;padding:0 14px 0 {"2px" if back else "14px"}">'+(f'<button type="button" aria-label="Zpět" style="display:grid;place-items:center;width:44px;height:44px;background:none;border:0">{ic("back")}</button>' if back else '')+f'<h1 style="margin:0;font-size:20px;line-height:24px;font-weight:600">{t}</h1><span style="margin-left:auto"></span>{chip}</header>'
def win(t,body,foot): return f'<div role="dialog" aria-label="{t}" style="border:2px solid var(--ink);background:var(--bg)"><div style="display:flex;align-items:center;min-height:32px;padding-left:12px;background:var(--acc);border-bottom:2px solid var(--ink)"><h2 class="pix" style="margin:0;font-size:18px;line-height:30px;text-transform:uppercase">{t}</h2><button type="button" aria-label="Zavřít" style="display:grid;place-items:center;width:44px;height:30px;margin-left:auto;background:none;border:0">{ic("x")}</button></div><div style="padding:14px">{body}</div><div style="display:flex;flex-wrap:wrap;gap:8px;padding:0 14px 14px">{foot}</div></div>'
web=lambda body,cur,t,chip='':f'<div class="{{{{ tema }}}}" style="display:flex;width:100%;min-height:980px">{nav(cur)}<div style="flex:1;min-width:0;display:flex;flex-direction:column">{top(t,chip)}{body}</div></div>'
