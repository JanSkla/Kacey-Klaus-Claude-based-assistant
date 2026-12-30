# Local stand-in for the canvas runtime (holes, sc-if, sc-for, dc-import with props), only to look at artboards here.
import re,os,json
H=os.path.dirname(os.path.abspath(__file__)); P=H+'/project/'; O=H+'/look/'
JS=r'''
class DCLogic{constructor(p){this.props=p;this.state={}}setState(u){const n=typeof u==='function'?u(this.state):u;this.state={...this.state,...n};this.draw()}}
function run(root,src,props){const C=eval('('+src.trim()+')');const tpl=root.innerHTML;const c=new C(props);
 const get=(v,p)=>p==='true'?true:p==='false'?false:p.split('.').reduce((a,k)=>a==null?a:a[k],v);
 const fill=(s,v)=>s.replace(/\{\{\s*([^}]+?)\s*\}\}/g,(_,p)=>get(v,p)??'');
 const kids=(n,v)=>{[...n.childNodes].forEach(x=>node(x,v))};
 const node=(e,v)=>{if(e.nodeType===3){e.data=fill(e.data,v);return}if(e.nodeType!==1)return;const tag=e.tagName.toLowerCase();
  if(tag==='sc-if'||tag==='sc-for'){const key=e.getAttribute(tag==='sc-if'?'value':'list').replace(/[{}\s]/g,'');const x=get(v,key);const par=e.parentNode;
   const list=tag==='sc-if'?(x?[v]:[]):(x||[]).map((it,i)=>Object.assign(Object.create(v),{[e.getAttribute('as')]:it,$index:i}));
   list.forEach(sc=>[...e.childNodes].forEach(k=>{const q=k.cloneNode(true);par.insertBefore(q,e);node(q,sc)}));e.remove();return}
  [...e.attributes].forEach(a=>{const m=/^\{\{\s*([^}]+?)\s*\}\}$/.exec(a.value);if(m){const x=get(v,m[1]);if(/^on/i.test(a.name)){e.removeAttribute(a.name);let ev=a.name.slice(2).toLowerCase();if(ev==='change')ev='input';if(typeof x==='function')e.addEventListener(ev,x)}
    else if(typeof x==='boolean'&&!a.name.startsWith('aria')){e.removeAttribute(a.name);if(x)e.setAttribute(a.name,'')}else e.setAttribute(a.name,x)}else if(a.value.includes('{{'))e.setAttribute(a.name,fill(a.value,v))});
  kids(e,v)};
 c.draw=()=>{root.innerHTML=tpl;kids(root,c.renderVals())};c.draw();window.C=c}
'''
def parts(n):
    s=open(P+n,encoding='utf-8').read(); m=re.search(r'<x-dc>(.*?)</x-dc>\s*<script[^>]*>(.*?)</script>',s,re.S); h=re.search(r'<helmet>(.*?)</helmet>',m[1],re.S)[1]
    return h,re.sub(r'<helmet>.*?</helmet>','',m[1],flags=re.S),m[2]
FONTS='<style>@font-face{font-family:"Instrument Sans";src:url(fonts/InstrumentSans.ttf);font-weight:400 700}@font-face{font-family:Handjet;src:url(fonts/Handjet.ttf);font-weight:100 900}</style>'
for f in os.listdir(P):
    if not f.endswith('.html'): continue
    h,b,l=parts(f); pr={}
    i=re.search(r'<dc-import name="([^"]+)"([^>]*)>',b)
    if i:
        for k,v in re.findall(r'(\w+)="([^"]*)"',i[2]): pr[k]=True if 'true' in v else v
        h,b,l=parts(i[1]+'.dc.html')
    h=re.sub(r'<link[^>]*>','',h)
    open(O+f.replace('.dc',''),'w',encoding='utf-8').write(f'<!doctype html><meta charset=utf-8>{FONTS}{h}<div id=r>{b}</div><script>{JS}\nrun(document.getElementById("r"),{json.dumps(l).replace("</","<\\/")},{json.dumps(pr)})</script>')
