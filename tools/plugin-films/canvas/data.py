# id: name, one line, (category), three things it does, needs (ids), may (plain words), extra note, icon
CAT=[('den','Denní věci'),('dum','Noc a domov'),('soubory','Soubory a zprávy'),('kacey','Kacey sama')]
P={
'tasks':('Úkoly','Řekneš to a je z toho úkol','den',['Úkol s termínem a štítkem, hlasem i rukou','Seznam u úkolu, třeba na nákup','Focus: jeden úkol přes celou obrazovku'],[],['ukládat si vlastní data'],'1.0.7'),
'calendar':('Kalendář','Všechny kalendáře v jednom dni','den',['Google i TimeTree vedle sebe','Měsíc, týden i den s rutinou a úkoly','Přesuny a místa, které vidíš jen ty'],[],['číst a měnit tvůj kalendář','spouštět synchronizaci'],'1.1.0'),
'routine':('Rutina','Natřeš si, jak vypadá týden','den',['Běžný týden po čtvrthodinách','Změna jen pro jeden den','Dny nemoci a co se opravdu stalo'],[],['ukládat si vlastní data','spustit se v určený čas'],'1.0.5'),
'journal':('Deník','Mluvíš a zápis se píše sám','den',['Diktování, které skončí slovem „konec“','Všechny zápisy s hledáním a štítky','Otázka na Kacey k tomu, co jsi napsal'],[],['ukládat si vlastní data'],'1.0.7'),
'timers':('Časovače','Několik odpočtů najednou','den',['Rychlé délky jedním klepnutím','Vlastní časovače se jménem','Po doběhnutí cinknou a ohlásí se'],[],['ukládat si vlastní data'],'1.0.6'),
'stickies':('Lístečky','Poznámky, které zůstanou na očích','den',['Visí přes všechny stránky','Kacey je napíše i přepíše','Jen na počítači'],[],['ukládat si vlastní data'],'1.0.3'),
'night-and-morning':('Noc a ráno','Usneš a Kacey připraví ráno','dum',['V noci naplánuje další den','Ráno rozsvítí a přečte přehled','Ukáže, co bylo v noci'],['tasks','calendar','routine'],['mluvit nahlas','rozsvítit displej','spustit se v určený čas'],'1.0.8'),
'weather':('Počasí','Den v pár slovech','dum',['Předpověď česky, bez tabulek','Je v ranním přehledu i na ploše','Zdroj Open-Meteo, bez účtu'],[],['stahovat z internetu'],'1.0.3'),
'lights':('Světla','Pokoj, který se rozední','dum',['Světla v místnosti jedním klepnutím','Tlačítko Spát','Pomalé svítání před budíkem'],[],['ovládat světla','spustit se v určený čas'],'1.0.6'),
'music':('Hudba','Vinyl přes celou obrazovku','dum',['Co právě hraje, i v hlavičce','Vinyl na displeji u postele','Ztiší se, když Kacey mluví'],[],['ovládat přehrávač','rozsvítit displej'],'1.0.9'),
'bedside-kiosk':('Obrazovka u postele','Hodiny na noc, monitor na den','dum',['Velké hodiny vedle postele','Zámek, aby displej v noci nezhasl','Druhý monitor pro počítač'],[],['ovládat displej','spouštět programy'],'1.0.4'),
'location':('Lokace a přesuny','Kacey ví, kdy vyrazit a kdy jsi dorazil','dum',['Známá místa na mapě','Přesuny v kalendáři, plán i skutečnost','Připomínka při odchodu nebo příchodu'],[],['přijímat polohu telefonu','stahovat mapu z internetu'],'0.3.1'),
'gallery':('Galerie','Najdeš fotku podle toho, co na ní je','soubory',['Kacey fotku pojmenuje a popíše','Hledání podle významu','Vyfotit, nahrát, uložit z chatu'],[],['ukládat soubory','poslat fotku modelu k popisu'],'1.0.8'),
'storage':('Úložiště','Soubor z počítače rovnou v telefonu','soubory',['Až 4 GB na soubor','Náhled obrázků, videa a PDF','Smazané jde den vrátit'],[],['ukládat soubory'],'1.0.8'),
'whiteboards':('Whiteboardy','Myšlenky roztříděné na ploše','soubory',['Karty, obrázky a šipky','Kacey na tabuli píše s tebou','Kolik ploch chceš'],[],['ukládat soubory'],'1.0.8'),
'notifications':('Oznámení z telefonu','Z desítek zpráv ta jedna důležitá','soubory',['Hlídač: ozve se, až napíše vybraný člověk','Shrnutí toho, co přišlo','Přihlašovací kódy zůstanou doma'],[],['číst oznámení z telefonu'],'1.1.4'),
'voice':('Hlas','Řekneš „KC“ a mluvíte spolu','kacey',['Budicí slovo','Skočíš jí do řeči','Diktování všude, kde se píše'],[],['používat mikrofon','mluvit nahlas'],'1.0.5'),
'web-search':('Internet','Přečte weby a vrátí jednu odpověď','kacey',['Hledá a čte stránky za tebe','Zdroje na kartě pod odpovědí','Adresy nečte nahlas'],[],['číst internet'],'1.0.3'),
'self-build':('Vylepšování','Řekneš si o plugin a Kacey ho postaví','kacey',['Nový plugin z jedné věty v chatu','Stará a nová verze vedle sebe','Platí, až když ji přijmeš'],[],['psát kód pluginů','restartovat Kacey'],'1.1.7'),
}
ORDER=['tasks','voice','night-and-morning','location','calendar','music','gallery','lights','notifications','routine','whiteboards','weather','journal','storage','web-search','stickies','timers','bedside-kiosk','self-build']
ON=['tasks','calendar','voice','journal','weather','music','lights','notifications','web-search','storage','self-build']
