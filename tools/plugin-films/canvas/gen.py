# Builds the canvas: python gen.py [local]   (local = pictures from the disk, for looking here)
import os,sys,json
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'base.py'),encoding='utf-8').read().replace("HERE=os.path.dirname(os.path.abspath(__file__))","HERE=os.path.dirname(os.path.abspath(__file__))"))
from data import P,CAT,ORDER,ON
LOCAL=len(sys.argv)>1; STORE=os.path.join(HERE,'..','out')
URL=json.load(open(HERE+'/urls.json')) if os.path.exists(HERE+'/urls.json') else {}
def src(i,th,kind):
    f=f'{i}-{th}.webp' if kind=='film' else f'{i}-{th}-poster.png'
    if not LOCAL: return URL[f]
    return '../../out/'+(f if os.path.exists(os.path.join(STORE,f)) else f'tasks-{th}-poster.png')
IC['plus']=IC.get('plus','M0,-6 L0,6 M-6,0 L6,0'); IC['find']='M-6,-6 L2,-6 L2,2 L-6,2 Z M2,2 L7,7'
IC['up']='M0,6 L0,-6 M-5,-1 L0,-6 L5,-1'; IC['leaf']='M-6,6 L-6,0 L0,0 L0,-6 L6,-6 L6,0 L0,6 Z M-6,6 L3,-3'
N1=lambda i:P[i][0]
ITEMS=[dict(id=i,n=P[i][0],l=P[i][1],c=P[i][2],d=P[i][3],needs=P[i][4],may=P[i][5],v=P[i][6],
  day=[src(i,'day','poster'),src(i,'day','film')],eve=[src(i,'evening','poster'),src(i,'evening','film')]) for i in ORDER]
DATA=json.dumps(ITEMS,ensure_ascii=False)
CSS='''<style>
.k textarea{display:block;font:inherit;color:inherit;border-radius:0}
.k .plant{height:200px;aspect-ratio:auto!important}
.k .tile{position:relative;display:block;width:100%;padding:0;border:0;background:var(--bg);text-align:left}
.k .tile img,.k .film{display:block;width:100%;aspect-ratio:1/1;background:var(--bg)}
.k .grid{background:var(--bg)}.k .grid>.tile,.k .grid>div{box-shadow:0 0 0 2px var(--line2)}
.k .tile[aria-pressed="true"]{outline:3px solid var(--ink);outline-offset:-1px;z-index:1}
.k .foot{display:flex;align-items:center;gap:8px;width:100%;min-height:34px;padding:0 10px;font-size:12px;font-weight:600;border-top:1px solid var(--line2)}
.k .on{width:9px;height:9px;background:var(--ink);flex:none}.k .off{width:9px;height:9px;border:1.6px solid var(--ink3);flex:none}
.k .big{min-height:44px;padding:0 20px;font-size:14px}
.k ul{margin:0;padding:0;list-style:none}
.k .ar{background:var(--acc)}
.k .tog{min-height:36px;padding:0 12px;font-size:12px;font-weight:600;white-space:nowrap;background:none;border:1px solid var(--line2)}
.k .tog[aria-pressed="true"]{background:var(--acc);border-color:var(--ink)}
@media (max-width:900px){.k .side{display:none}}
</style>'''
LOGIC='''class Component extends DCLogic {
  constructor(p) { super(p); this.state = { sel: p.sel || 'night-and-morning', on: %s, cat: 'vse', q: '', mode: p.mode || 'shop', wish: '', added: p.mode === 'hotovo', still: false }; }
  componentDidMount() { const m = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)'); if (!m) return; this.m = m; this.f = () => this.setState({ still: m.matches }); m.addEventListener('change', this.f); this.f(); }
  componentWillUnmount() { if (this.m) this.m.removeEventListener('change', this.f); }
  renderVals() {
    const s = this.state, eve = !!this.props.vecer, all = %s;
    const by = {}; all.forEach((x) => { by[x.id] = x; });
    const base = (id) => id === 'calendar';
    const isOn = (id) => base(id) || s.on.includes(id);
    const pic = (x, film) => (eve ? x.eve : x.day)[film && !s.still ? 1 : 0];
    const q = s.q.trim().toLowerCase();
    const show = all.filter((x) => (s.cat === 'vse' || (s.cat === 'on' ? isOn(x.id) : x.c === s.cat)) && (!q || (x.n + ' ' + x.l + ' ' + x.d.join(' ')).toLowerCase().includes(q)));
    const pick = (id) => () => this.setState({ sel: id, mode: s.phone ? 'detail' : 'shop' });
    const x = by[s.sel], miss = x.needs.filter((n) => !isOn(n));
    const users = all.filter((y) => isOn(y.id) && y.needs.includes(x.id)).map((y) => y.n);
    const cats = [['vse', 'Vše'], ['on', 'Zapnuté'], ['den', 'Denní věci'], ['dum', 'Noc a domov'], ['soubory', 'Soubory a zprávy'], ['kacey', 'Kacey sama']];
    const go = (mode) => () => this.setState({ mode });
    return {
      tema: eve ? 'k vecer' : 'k',
      tiles: show.map((t) => ({ id: t.id, n: t.n, src: pic(t, s.hov === t.id), enter: () => this.setState({ hov: t.id }), leave: () => this.setState({ hov: '' }), sel: s.mode !== 'import' && s.mode !== 'kontrola' && s.mode !== 'hotovo' && s.sel === t.id, isOn: isOn(t.id), isOff: !isOn(t.id), pick: pick(t.id), open: () => this.setState({ sel: t.id, mode: 'detail' }), label: t.n + (isOn(t.id) ? ', zapnuto' : ', vypnuto') })),
      none: show.length === 0, count: all.filter((t) => isOn(t.id)).length + (s.added ? 1 : 0), total: all.length + (s.added ? 1 : 0),
      cats: cats.map(([id, n]) => ({ n, on: s.cat === id, pick: () => this.setState({ cat: id }) })),
      q: s.q, setQ: (e) => this.setState({ q: e.target.value }), clear: () => this.setState({ q: '', cat: 'vse' }),
      sel: { n: x.n, l: x.l, v: x.v, film: pic(x, true), d: x.d, may: x.may.join(', ') },
      isBase: base(x.id), canOn: !isOn(x.id), canOff: isOn(x.id) && !base(x.id),
      miss: miss.length > 0, missT: miss.map((n) => by[n].n).join(', '), used: users.length > 0 && isOn(x.id) && !base(x.id), usedT: users.join(', '),
      turnOn: () => this.setState({ on: s.on.concat(miss, [x.id]) }), turnOff: () => this.setState({ on: s.on.filter((i) => i !== x.id) }),
      shop: s.mode === 'shop', detail: s.mode === 'detail', list: s.mode !== 'detail', panel: s.mode === 'shop' || s.mode === 'detail', imp: s.mode === 'import', rev: s.mode === 'kontrola', done: s.mode === 'hotovo', added: s.added,
      goShop: go('shop'), goImport: go('import'), goReview: go('kontrola'), allow: () => this.setState({ mode: 'hotovo', added: true }),
      wish: s.wish, setWish: (e) => this.setState({ wish: e.target.value }), dropping: s.mode === 'import'
    };
  }
}''' % (json.dumps(ON),DATA)
FILM='<img class="film" src="{{ sel.film }}" alt="Ukázka pluginu {{ sel.n }}">'
FACTS='''<ul style="margin:12px 0 0"><sc-for list="{{ sel.d }}" as="d" hint-placeholder-count="3"><li style="display:flex;gap:10px;padding:5px 0;font-size:%s">'''+sq('margin-top:6px;background:var(--ink)',6)+'''<span>{{ d }}</span></li></sc-for></ul>'''
BTN='''<sc-if value="{{ canOn }}" hint-placeholder-val="{{ true }}"><button type="button" class="btn pri big" onClick="{{ turnOn }}">Zapnout</button></sc-if><sc-if value="{{ canOff }}" hint-placeholder-val="{{ false }}"><button type="button" class="btn big">Otevřít</button><button type="button" class="btn big" onClick="{{ turnOff }}">Vypnout</button></sc-if><sc-if value="{{ isBase }}" hint-placeholder-val="{{ false }}"><button type="button" class="btn big">Otevřít</button></sc-if>'''
MISS='''<sc-if value="{{ miss }}" hint-placeholder-val="{{ true }}"><p style="margin:0;font-size:12px">Zapne se s ním i: {{ missT }}</p></sc-if><sc-if value="{{ used }}" hint-placeholder-val="{{ false }}"><p style="margin:0;font-size:12px">Potřebuje ho: {{ usedT }}</p></sc-if><sc-if value="{{ isBase }}" hint-placeholder-val="{{ false }}"><p style="margin:0;font-size:12px">Patří k základu, vypnout nejde.</p></sc-if>'''
MAY='<p style="margin:0;font-size:12px;line-height:17px;color:var(--ink3)">Smí {{ sel.may }}. Verze {{ sel.v }}.</p>'
SIDE=f'''<sc-if value="{{{{ panel }}}}" hint-placeholder-val="{{{{ true }}}}"><div style="border:2px solid var(--ink)">{FILM}</div><h2 style="margin:16px 0 0;font-size:24px;line-height:28px;font-weight:600">{{{{ sel.n }}}}</h2><p style="margin:3px 0 0;font-size:14px;color:var(--ink3)">{{{{ sel.l }}}}</p>{FACTS%'13px'}<div style="display:flex;gap:8px;margin:14px 0 10px">{BTN}</div>{MISS}<div style="height:8px"></div>{MAY}</sc-if>'''
def empty(inner): return f'<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;width:100%;aspect-ratio:1/1;border:2px dashed var(--ink);text-align:center;padding:24px">{inner}</div>'
IMPORT=f'''<sc-if value="{{{{ imp }}}}" hint-placeholder-val="{{{{ false }}}}">{empty(ic("up",44)+'<h2 style="margin:0;font-size:20px;font-weight:600">Pusť sem soubor pluginu</h2><p style="margin:0;font-size:12px;color:var(--ink3)">Končí na .kpz. Nic se nespustí, dokud to nepovolíš.</p><button type="button" class="btn pri big" onClick="{{ goReview }}">Vybrat soubor</button>')}<h3 style="margin:22px 0 8px;font-size:14px;font-weight:600">Nebo ho nech postavit Kacey</h3><label class="cap">Co má plugin umět<textarea class="in" rows="3" value="{{{{ wish }}}}" onChange="{{{{ setWish }}}}" placeholder="Třeba: hlídej, kdy zalít kytky" style="resize:none"></textarea></label><div style="display:flex;gap:8px;margin-top:10px"><button type="button" class="btn big">Postavit</button><button type="button" class="btn big" onClick="{{{{ goShop }}}}">Zrušit</button></div></sc-if>'''
def perm(t,m): return f'<li style="display:flex;gap:10px;align-items:baseline;padding:8px 0;border-bottom:1px solid var(--line);font-size:13px"><b style="flex:0 0 124px;font-weight:600">{t}</b><span style="color:var(--ink3)">{m}</span></li>'
PLANT=f'<div role="img" aria-label="Zalévání, plugin bez ukázky" style="display:grid;place-items:center;width:100%;aspect-ratio:1/1;background:var(--acc);color:var(--ink)">{ic("leaf",120).replace("stroke-width:1.6","stroke-width:1")}</div>'
REVIEW=f'''<sc-if value="{{{{ rev }}}}" hint-placeholder-val="{{{{ false }}}}"><div style="border:2px solid var(--ink)">{PLANT.replace('<div role','<div class="plant" role')}</div><h2 style="margin:16px 0 0;font-size:24px;line-height:28px;font-weight:600">Zalévání</h2><p style="margin:3px 0 0;font-size:14px;color:var(--ink3)">Připomene, kterou kytku dnes zalít</p><h3 style="margin:18px 0 2px;font-size:14px;font-weight:600">Co bude smět</h3><ul>{perm("Ukládat data","jen svoje, k tvým nemůže")}{perm("Upozornit tě","i na telefonu")}{perm("Spustit se samo","každý den v 8:00")}</ul><p style="margin:12px 0 0;font-size:12px;line-height:17px;color:var(--ink3)">Na internet nemůže a nic neposílá ven. Soubor zalevani.kpz, 84 kB, 9 souborů.</p><div style="display:flex;gap:8px;margin-top:16px"><button type="button" class="btn pri big" onClick="{{{{ allow }}}}">Povolit a zapnout</button><button type="button" class="btn big" onClick="{{{{ goShop }}}}">Zahodit</button></div></sc-if>'''
DONE=f'''<sc-if value="{{{{ done }}}}" hint-placeholder-val="{{{{ false }}}}"><div style="border:2px solid var(--ink)">{PLANT}</div><h2 style="margin:16px 0 0;font-size:24px;line-height:28px;font-weight:600">Zalévání</h2><p style="margin:3px 0 14px;font-size:14px;color:var(--ink3)">Zapnuto. Najdeš ho v menu ve skupině Doma a venku.</p><button type="button" class="btn pri big">Otevřít</button><p style="margin:16px 0 0;font-size:12px;line-height:17px;color:var(--ink3)">Ukázku nemá, tak na dlaždici stojí jeho značka. Kacey ti ji může natočit.</p><button type="button" class="lnk" style="min-height:44px">Natočit ukázku</button></sc-if>'''
FOOT='<span class="foot"><sc-if value="{{ t.isOn }}" hint-placeholder-val="{{ true }}"><span class="on"></span></sc-if><sc-if value="{{ t.isOff }}" hint-placeholder-val="{{ false }}"><span class="off"></span></sc-if><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{ t.n }}</span></span>'
def tile(ev): return f'<button type="button" class="tile" aria-pressed="{{{{ t.sel }}}}" aria-label="{{{{ t.label }}}}" onClick="{{{{ {ev} }}}}" onMouseEnter="{{{{ t.enter }}}}" onMouseLeave="{{{{ t.leave }}}}"><img src="{{{{ t.src }}}}" alt="">{FOOT}</button>'
ADD=lambda extra='':f'<button type="button" class="tile" onClick="{{{{ goImport }}}}" style="display:flex;flex-direction:column;{extra}"><span style="flex:1;display:grid;place-items:center;width:100%;aspect-ratio:1/1">{ic("plus",48)}</span><span class="foot">Přidat vlastní</span></button>'
MYTILE=f'<sc-if value="{{{{ added }}}}" hint-placeholder-val="{{{{ false }}}}"><button type="button" class="tile" aria-pressed="{{{{ done }}}}">{PLANT.replace("width:100%;aspect","width:100%;aspect").replace(chr(34)+"120"+chr(34),chr(34)+"72"+chr(34))}<span class="foot"><span class="on"></span>Zalévání</span></button></sc-if>'
NONE='<sc-if value="{{ none }}" hint-placeholder-val="{{ false }}"><div style="grid-column:1/-1;padding:28px;background:var(--bg)"><p style="margin:0 0 12px;font-size:14px">Takový plugin tu není. Kacey ho může postavit.</p><button type="button" class="btn" onClick="{{ goImport }}">Postavit nový</button> <button type="button" class="btn" onClick="{{ clear }}">Ukázat všechny</button></div></sc-if>'
SEARCH='<label style="display:flex;align-items:center;gap:8px;flex:%s;min-height:%spx;padding:0 10px;background:var(--l2);border:1px solid var(--line2)">'+ic('find',16)+'<input type="search" aria-label="Hledat plugin" placeholder="Hledat" value="{{ q }}" onChange="{{ setQ }}" style="flex:1;min-width:0;width:100%%;height:34px;background:none;border:0;outline-offset:4px"></label>'
CATS='<sc-for list="{{ cats }}" as="c" hint-placeholder-count="6"><button type="button" class="tog" aria-pressed="{{ c.on }}" onClick="{{ c.pick }}"%s>{{ c.n }}</button></sc-for>'
PROPS={'vecer':{'editor':'boolean','default':False},'mode':{'editor':'enum','options':['shop','import','kontrola','hotovo'],'default':'shop'},'sel':{'editor':None}}
WEB=f'''<main style="flex:1;display:flex;flex-wrap:wrap;gap:24px;padding:18px 24px 28px;min-height:0"><section aria-label="Vybraný plugin" style="flex:1 1 340px;min-width:0;max-width:400px">{SIDE}{IMPORT}{REVIEW}{DONE}</section><section aria-label="Pluginy" style="flex:999 1 480px;min-width:0"><div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:14px">{CATS%''}<span style="flex:1"></span>{SEARCH%('0 1 170px',36)}</div><div class="grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(138px,1fr));gap:2px;padding:2px">{{{{ADDX}}}}<sc-for list="{{{{ tiles }}}}" as="t" hint-placeholder-count="19">{tile('t.pick')}</sc-for>{MYTILE}{ADD()}{NONE}</div><p style="display:flex;flex-wrap:wrap;gap:6px 18px;margin:12px 0 0;font-size:12px;color:var(--ink3)"><span>{{{{ count }}}} z {{{{ total }}}} zapnuto</span><span>Základ běží vždy: chat, paměť, kalendář, nastavení</span></p></section></main>'''.replace('{{ADDX}}','')
page('Main','Pluginy, web',web(WEB,'Pluginy','Pluginy'),1440,980,LOGIC,PROPS)
# helmet style goes into the head
def fixcss(n):
    p=os.path.join(OUT,n+'.dc.html'); s=open(p,encoding='utf-8').read()
    s=s.replace(CSS,'').replace('</style>\n</helmet>',CSS.replace('<style>\n','').replace('</style>','')+'</style>\n</helmet>'); open(p,'w',encoding='utf-8',newline='\n').write(s)
def wrap(n,t,imp,w,h,attrs): page(n,t,f'<dc-import name="{imp}" {attrs} hint-size="100%,{h}px"></dc-import>',w,h)
wrap('Web-import','Přidat vlastní, web','Main',1440,980,'mode="import"'); wrap('Web-kontrola','Kontrola před zapnutím, web','Main',1440,980,'mode="kontrola"')
wrap('Web-hotovo','Nový plugin na místě, web','Main',1440,1180,'mode="hotovo"'); wrap('Web-vecer','Pluginy večer, web','Main',1440,980,'vecer="{{ true }}" sel="lights"')
# ---------------------------------------------------------------- phone
PH=f'''<div class="{{{{ tema }}}}" style="position:relative;display:flex;flex-direction:column;width:390px;height:844px;overflow:hidden">
<sc-if value="{{{{ shop }}}}" hint-placeholder-val="{{{{ true }}}}">{phead('Pluginy',True,'<span style="font-size:12px;color:var(--ink3)">{{ count }} z {{ total }} zapnuto</span>')}<div style="flex:none;padding:0 14px 10px">{SEARCH%('1',44)}</div><div style="flex:none;display:flex;gap:6px;padding:0 14px 12px;overflow-x:auto">{CATS%' style="min-height:44px"'}</div><div style="flex:1;min-height:0;overflow-y:auto"><div class="grid" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2px;padding:2px 0"><sc-for list="{{{{ tiles }}}}" as="t" hint-placeholder-count="19">{tile('t.open').replace(' aria-pressed="{{ t.sel }}"','')}</sc-for>{MYTILE}{ADD()}{NONE}</div></div></sc-if>
<sc-if value="{{{{ detail }}}}" hint-placeholder-val="{{{{ false }}}}">{phead('{{ sel.n }}',True,'').replace('aria-label="Zpět"','aria-label="Zpět na pluginy" onClick="{{ goShop }}"')}<div style="flex:1;min-height:0;overflow-y:auto">{FILM}<div style="padding:14px 14px 18px"><p style="margin:0;font-size:18px;line-height:23px;font-weight:600">{{{{ sel.l }}}}</p>{FACTS%'14px'}<div style="margin:10px 0 8px">{MISS}</div>{MAY}</div></div><div style="flex:none;display:flex;gap:8px;padding:10px 14px;border-top:1px solid var(--line)">{BTN.replace('class="btn pri big"','class="btn pri big" style="flex:1"').replace('class="btn big"','class="btn big" style="flex:1"')}</div></sc-if>
<sc-if value="{{{{ imp }}}}" hint-placeholder-val="{{{{ false }}}}">{phead('Přidat vlastní').replace('aria-label="Zpět"','aria-label="Zpět na pluginy" onClick="{{ goShop }}"')}<div style="flex:1;padding:8px 14px">{IMPORT.replace('Pusť sem soubor pluginu','Vyber soubor pluginu').replace('aspect-ratio:1/1;border:2px dashed','min-height:250px;border:2px dashed')}</div></sc-if>
<sc-if value="{{{{ rev }}}}" hint-placeholder-val="{{{{ false }}}}">{phead('Než ho zapneš').replace('aria-label="Zpět"','aria-label="Zpět na pluginy" onClick="{{ goShop }}"')}<div style="flex:1;padding:8px 14px">{REVIEW}</div></sc-if>
<sc-if value="{{{{ done }}}}" hint-placeholder-val="{{{{ false }}}}">{phead('Hotovo').replace('aria-label="Zpět"','aria-label="Zpět na pluginy" onClick="{{ goShop }}"')}<div style="flex:1;padding:8px 14px">{DONE}</div></sc-if>
{tabs('Víc')}</div>'''
page('Telefon-obchod','Pluginy, telefon',PH,390,844,LOGIC.replace("s.phone ? 'detail' : 'shop'","'detail'"),PROPS)
for n,t,a in [('Telefon-detail','Ukázka pluginu, telefon','mode="detail" sel="night-and-morning"'),('Telefon-zapnuty','Zapnutý plugin, telefon','mode="detail" sel="tasks"'),('Telefon-import','Přidat vlastní, telefon','mode="import"'),('Telefon-kontrola','Kontrola před zapnutím, telefon','mode="kontrola"'),('Telefon-vecer','Pluginy večer, telefon','vecer="{{ true }}"')]:
    wrap(n,t,'Telefon-obchod',390,844,a)
# ---------------------------------------------------------------- first choice
FL='''class Component extends DCLogic { state = { on: ['tasks','voice','weather','music'] }; renderVals() { const s = this.state, all = %s; const has = (i) => s.on.includes(i); const n = s.on.length;
return { tiles: all.map((t) => ({ n: t.n, src: t.day[0], sel: has(t.id), un: !has(t.id), pick: () => this.setState({ on: has(t.id) ? s.on.filter((i) => i !== t.id) : s.on.concat([t.id]) }) })), btn: n ? 'Zapnout vybrané (' + n + ')' : 'Pokračovat jen se základem' }; } }'''%json.dumps([dict(id=x['id'],n=x['n'],day=x['day']) for x in ITEMS if x['id'] not in('calendar','self-build')],ensure_ascii=False)
page('Telefon-prvni','První výběr, telefon',f'''<div class="k" style="display:flex;flex-direction:column;width:390px;height:844px;overflow:hidden"><header style="flex:none;padding:22px 14px 14px"><h1 style="margin:0;font-size:24px;line-height:29px;font-weight:600">Co má Kacey umět?</h1><p style="margin:6px 0 0;font-size:14px;line-height:19px;color:var(--ink3)">Chat, paměť, kalendář a nastavení už máš. Zbytek jde kdykoli změnit.</p></header><div style="flex:1;min-height:0;overflow-y:auto"><div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:2px;padding:2px 0;background:var(--line2)"><sc-for list="{{{{ tiles }}}}" as="t" hint-placeholder-count="17"><button type="button" class="tile" aria-pressed="{{{{ t.sel }}}}" onClick="{{{{ t.pick }}}}" style="outline:0"><img src="{{{{ t.src }}}}" alt=""><sc-if value="{{{{ t.sel }}}}" hint-placeholder-val="{{{{ false }}}}"><span class="foot" style="background:var(--ink);color:var(--bg);min-height:38px;padding:0 6px;gap:5px">{ic('tick' if 'tick' in IC else 'tick2',14)}<span>{{{{ t.n }}}}</span></span></sc-if><sc-if value="{{{{ t.un }}}}" hint-placeholder-val="{{{{ true }}}}"><span class="foot" style="min-height:38px;padding:0 6px"><span>{{{{ t.n }}}}</span></span></sc-if></button></sc-for></div></div><div style="flex:none;padding:12px 14px 16px;border-top:1px solid var(--line)"><button type="button" class="btn pri big" style="width:100%">{{{{ btn }}}}</button></div></div>''',390,844,FL)
# ---------------------------------------------------------------- all films
def wall(th,sty):
    c=''.join(f'<figure style="margin:0"><img src="{{{{ {i.replace("-","")} }}}}" alt="Ukázka pluginu {P[i][0]}" style="display:block;width:100%;aspect-ratio:1/1"><figcaption style="padding:10px 12px 14px;border-top:1px solid var(--line2);background:var(--bg);min-height:62px"><b style="display:block;font-size:15px;font-weight:600">{P[i][0]}</b><span style="font-size:12px;color:var(--ink3)">{P[i][1]}</span></figcaption></figure>' for i in ORDER)
    return f'<div class="k{sty}" style="width:1600px;height:1540px;padding:2px;background:var(--line2);display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:2px;align-content:start">{c}<div style="display:grid;place-items:center;background:var(--bg)">{ic("plus",90)}</div></div>'
page('Ukazky','Všechny ukázky',wall('day',''),1600,1540,'''class Component extends DCLogic { state = { still: false };
  componentDidMount() { const m = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)'); if (!m) return; this.m = m; this.f = () => this.setState({ still: m.matches }); m.addEventListener('change', this.f); this.f(); }
  componentWillUnmount() { if (this.m) this.m.removeEventListener('change', this.f); }
  renderVals() { const all = %s, o = {}; Object.keys(all).forEach((k) => { o[k] = all[k][this.state.still ? 0 : 1]; }); return o; } }'''%json.dumps({i.replace('-',''):[src(i,'day','poster'),src(i,'day','film')] for i in ORDER})); 
# ---------------------------------------------------------------- tile states
def st(i,foot,head,m,over='',img=''):
    im=img or f'<img src="{src(i,"day","poster")}" alt="" style="display:block;width:100%;aspect-ratio:1/1">'
    return f'<div style="width:176px"><div style="position:relative;border:1px solid var(--line2)">{im}{over}<span class="foot">{foot}</span></div><h2 style="margin:10px 0 0;font-size:13px;font-weight:600">{head}</h2><p style="margin:2px 0 0;font-size:12px;line-height:17px;color:var(--ink3)">{m}</p></div>'
on,off='<span class="on"></span>','<span class="off"></span>'
bar=lambda t,s:f'<span style="position:absolute;left:0;right:0;top:0;display:flex;align-items:center;min-height:28px;padding:0 10px;font-size:12px;font-weight:600;{s}">{t}</span>'
ST=''.join([st('music',on+'Hudba','Zapnutý','Plný čtvereček. Najetí i klepnutí pustí film.'),st('timers',off+'Časovače','Vypnutý','Prázdný čtvereček. Dlaždice nezešedne, ať pořád láká.'),
 st('voice',on+'Hlas','Nová verze','Klepneš a uvidíš, co se změnilo.',bar('Nová verze','background:var(--acc);border-bottom:2px solid var(--ink)')),
 st('weather',on+'Počasí','Nejede','Detail řekne proč a nabídne Zkusit znovu.',bar('Nejede','background:var(--bg);color:var(--err);border-bottom:2px solid var(--err)')),
 st('',off+'Zalévání','Bez ukázky','Cizí plugin bez videa má svoji značku.','',PLANT.replace('"120"','"72"')),
 st('','<span style="flex:1">Tahák na slovíčka</span>','Kacey ho staví','Místo je rezervované. Hotový se ozve ke zkoušce.','',f'<div style="display:grid;place-items:center;width:100%;aspect-ratio:1/1;outline:2px dashed var(--line2);outline-offset:-10px"><span class="pix" style="font-size:34px;line-height:36px;text-align:center">STAVÍ<br>SE</span></div>')])
page('Stavy','Stavy dlaždice',f'<div class="k" style="width:1240px;min-height:360px;padding:32px;display:flex;gap:24px">{ST}</div>',1240,360)
for n in ('Main','Telefon-obchod','Telefon-prvni','Stavy'): fixcss(n)
# ---------------------------------------------------------------- index
B={};O=[];N={}
def put(n,x,y,w,h,t,**k): B[n+'.dc.html']=dict(x=x,y=y,w=w,h=h,title=t,**k); O.append(n+'.dc.html')
Y=0
N['t1']=dict(x=0,y=-260,text='Obchod s pluginy',kind='title1',maxW=1910)
put('Main',0,0,1440,980,'Pluginy, web, klikni na Play',is_interactive=True,expand='fill'); put('Telefon-obchod',1520,0,390,844,'Pluginy, telefon, klikni na Play',is_interactive=True)
put('Telefon-detail',1990,0,390,844,'Ukázka pluginu',is_interactive=True); put('Telefon-zapnuty',2460,0,390,844,'Zapnutý plugin',is_interactive=True); put('Telefon-prvni',2930,0,390,844,'První výběr',is_interactive=True)
N['t2']=dict(x=0,y=1160,text='Ukázka každého pluginu',kind='title1',maxW=1600); put('Ukazky',0,1420,1600,1540,'Všechny ukázky, přehrávají se samy'); put('Stavy',1680,1420,1240,360,'Stavy dlaždice')
N['t3']=dict(x=0,y=3244,text='Přidat vlastní plugin',kind='title1',maxW=2960)
put('Web-import',0,3504,1440,980,'1. Pustit soubor, nebo nechat postavit',is_interactive=True,expand='fill'); put('Web-kontrola',1520,3504,1440,980,'2. Co bude smět',is_interactive=True,expand='fill'); put('Web-hotovo',3040,3504,1440,1180,'3. Hotovo',is_interactive=True,expand='fill')
put('Telefon-import',4560,3504,390,844,'1. na telefonu',is_interactive=True); put('Telefon-kontrola',5030,3504,390,844,'2. na telefonu',is_interactive=True)
N['t4']=dict(x=0,y=4804,text='Večer',kind='title1',maxW=1910); put('Web-vecer',0,5064,1440,980,'Pluginy večer, web',is_interactive=True,expand='fill'); put('Telefon-vecer',1520,5064,390,844,'Pluginy večer, telefon',is_interactive=True)
json.dump({'v':3,'createdOnFiles':{'v':1,'at':'2026-12-30T15:00:00Z'},'title':'Kacey, obchod s pluginy','launch':{'view':'canvas'},'pages':[],'boards':B,'order':O,'notes':N,'designSystems':[]},open(OUT+'/canvas.json','w',encoding='utf-8'),ensure_ascii=False,indent=1)
print(len(O),{f:os.path.getsize(OUT+'/'+f) for f in sorted(os.listdir(OUT))})
