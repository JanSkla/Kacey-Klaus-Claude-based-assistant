# Přirozený hlasový rozhovor: proč to nešlo a co navrhuju

Návrh z 23. 12. 2026. Nic z toho není postavené, čeká na rozhodnutí.

## Co má umět

- Slova se objevují, zatímco mluvíš, a čeština se rozpozná dobře.
- Kacey pozná, kdy začínáš a kdy jsi domluvil.
- Můžeš jí kdykoli skočit do řeči a ona zareaguje na to, co říkáš.
- Odpověď nahlas začne rychle a neseká se.

## Proč to dosud nefungovalo

Změřeno v záznamech na kaceybody, bez zásahu do něj.

| Co | Zjištění |
|---|---|
| Hlas Kacey (XTTS) | Vteřina řeči se vyrábí 2,3 až 2,6 vteřiny, stejně každý den od 8. do 23. prosince. Běžná věta se proto vyrábí 6 až 24 vteřin a mezi větami jsou mezery. Grafika GeForce 940MX (2 GB) víc nedá. Noční brief to nevadí, ten se vyrobí předem. |
| Rozpoznání (Parakeet) | Rozehřáté trvá 1 až 2 vteřiny. Po delší nečinnosti ale 15, 22, 66 a naposledy 134 vteřin. Paměť je plná a část modelu leží odložená na disku, nejspíš proto. Dne 23. 12. v 1:46 kvůli tomu třikrát za sebou nic nepřišlo. |
| Konec věty | Pozná se podle hlasitosti a 1,2 vteřiny ticha. Pauza na rozmyšlenou větu utne, hluk v místnosti ji naopak neukončí. |
| Skákání do řeči | Mikrofon je při odpovědi záměrně zavřený. Poslouchá jen pevný seznam slov („ticho“, „počkej“), a to přes rozpoznávání v prohlížeči. Displej u postele ho nemá, tam ji přerušit hlasem nejde vůbec. |

Dřívější pokusy měnily model (Whisper small, large v3, turbo, Parakeet), ale tyhle čtyři věci zůstaly.

## Návrh

Claude zůstane mozkem Kacey, s pamětí, nástroji i pluginy. Vymění se jen uši a pusa:

1. **Jeden otevřený rozhovor.** Po „KC“ nebo klepnutí na mikrofon se zvuk posílá průběžně přes server Kacey, ne po celých větách.
2. **Rozpoznání po slovech** ze služby, která konec promluvy pozná podle smyslu a intonace, ne jen podle ticha.
3. **Hlas po kouskách.** Kacey začne mluvit, jakmile má Claude první větu.
4. **Mikrofon zůstává otevřený i při odpovědi.** Když promluvíš, Kacey ztichne, přestane psát a vezme to jako další větu. Vlastní hlas z reproduktorů pozná podle toho, co zrovna říká, k tomu potlačení ozvěny v prohlížeči.
5. **Záloha.** Bez internetu nebo služby zůstane dnešní způsob.

Slovo „KC“ se dál poznává doma. Ven jde zvuk jen během rozhovoru.

## Která služba

| Možnost | Čeština | Cena | Verdikt |
|---|---|---|---|
| **Soniox** (rozpoznání i hlas) | ano, obojí | 0,12 $ za hodinu poslechu, 0,70 $ za hodinu řeči | **Doporučuju vyzkoušet první.** Konec promluvy podle smyslu, jde nastavit. Zvuk podle nich neukládají a neučí se z něj, evropská oblast na požádání. |
| ElevenLabs | hlas ano, živé rozpoznání podle jiných zdrojů ano | 0,22 $ za hodinu poslechu, 0,04 $ za tisíc znaků řeči | Náhradní volba, kdyby hlas Soniox zněl špatně. |
| Všechno doma na kaceybody | ano | nic | Na téhle grafice a s 8 GB paměti to plynulé nebude. |
| LiveKit Agents, Pipecat | rozpoznání konce řeči češtinu neuvádí | podle služeb pod nimi | Další server navíc, který Kacey pro jednoho člověka nepotřebuje. |
| Wispr Flow | neověřeno | od 12 $ měsíčně | Je to diktování do počítače, ne rozhovor. |
| Hlasové modely, které samy odpovídají | různě | různě | Nahradily by Clauda, a tím i paměť a nástroje Kacey. |

Odhad pro Soniox při půl hodině rozhovoru denně, z toho deset minut mluví Kacey: asi 5 $ měsíčně.

Údaje o přesnosti češtiny jsou jen od výrobců. Rozhodne až vlastní zkouška.

## Postup

1. **Zkouška mimo Kacey:** dvacet tvých českých vět, změřená přesnost, rychlost a poslech hlasu. Teprve podle ní se rozhodne.
2. **Měření Clauda:** jak dlouho trvá první věta odpovědi. To zatím nevím a hlas to sám nezrychlí.
3. **Rozhovor v prohlížeči na počítači,** pak v telefonu a nakonec u postele.
4. **Zkouška na zařízeních,** hlavně skákání do řeči přes reproduktory.

## Co je potřeba rozhodnout

- Smí zvuk během rozhovoru ven na placenou službu?
- Založit účet u Soniox. Klíč pak patří do nastavení na serveru, ne do chatu.
- Zůstane XTTS „Nova Hogarth“ pro ranní brief, nebo má všude znít stejný hlas?

## Na co dát pozor na kaceybody

Od aktualizace 5. prosince nesedí verze ovladače grafiky s tím, co běží v jádře. XTTS funguje, protože běží od 20. listopadu. Kdyby se restartovala služba `xtts.service`, nejspíš se bez restartu celého počítače nerozjede. Restart Kacey se jí nedotkne.

## Zdroje

[Soniox čeština](https://soniox.com/speech-to-text/czech), [hlas](https://soniox.com/text-to-speech/czech), [konec promluvy](https://docs.soniox.com/stt/rt/endpoint-detection), [ceny](https://soniox.com/pricing), [Evropa](https://soniox.com/europe) ·
[ElevenLabs modely](https://elevenlabs.io/docs/models), [ceny](https://elevenlabs.io/pricing/api) ·
[LiveKit](https://docs.livekit.io/agents/logic/turns/turn-detector) ·
[Pipecat Smart Turn](https://github.com/pipecat-ai/smart-turn) ·
[Wispr Flow](https://wisprflow.ai/pricing)
