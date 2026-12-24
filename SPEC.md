# Maiden: navrhni letadlo, zaleť si s ním a zjisti, co ho může shodit (pracovní název)

Webová aplikace pro návrh RC letadel, bez instalace a bez účtu. Tři kroky:

1. **Navrhni:** upravuješ křídlo, ocas a rozložení hmoty ve 3D a hned vidíš stabilitu, těžiště a rychlosti.
2. **Zaleť si:** letíš s přesně tím letadlem, které jsi nakreslil. Letový model vychází z jeho geometrie, ne z přednastavených vlastností.
3. **Prověř první start:** aplikace odsimuluje stovky hodů s chybami, jaké vznikají při stavbě (těžký ocas, zkroucené křídlo, posunuté těžiště, poryv), a ukáže, na co si dát největší pozor.

**Čím se liší:** návrh s výpočtem v prohlížeči už umí víc nástrojů. Hlavní je tady třetí krok a doložená přesnost. Když se budeš rozhodovat, co udělat pořádně, je to tohle.

## Jak se mnou pracuj

- Mluv česky, stručně a neformálně. V českých textech nepoužívej dlouhé pomlčky. Kód, komentáře, commity a texty v aplikaci piš anglicky.
- Umím Python, trochu C++, základy HTML/JS a dobře znám XFLR5. TypeScript a Three.js se na tom chci naučit.
- **Fyzice a matice chci rozumět, tohle nesmí být black box.** Před každou výpočetní částí mi vysvětli princip a rovnice a řekni, z čeho vycházíš. Jádro řešiče napíšeme bez hotové aerodynamické knihovny.
- Jdi po fázích. Na konci fáze se zastav, řekni mi, jak si to mám sám ověřit, a počkej na moje OK.
- Drž rozsah. Nápady navíc piš do `docs/ideas.md`. Než přidáš závislost mimo seznam, zeptej se.
- **Když test proti referenci nevychází, hledej chybu. Nikdy neuprav referenci, toleranci ani výsledek jen proto, aby test prošel.**
- Po každé funkční části commit. Nic nenasazuj ani nepushuj bez mého souhlasu.
- Veď `docs/notes.md`: rozhodnutí, odvození, co nefungovalo. Budu z toho psát článek do portfolia.
- Když je v zadání chyba nebo znáš jednodušší cestu, řekni to rovnou.

**Začni takhle:** přečti celé zadání, založ `CLAUDE.md` se zásadami výše a s příkazy projektu, ukaž mi krátký plán fáze 0 a 1 a svoje otázky. Kód piš až po mém OK.

## Technologie

- TypeScript (strict), Vite, Three.js, Vitest. Grafy uPlot. UI v obyčejném DOM, bez Reactu.
- Výpočty ve Web Workerech, aby se rozhraní nezasekávalo.
- Rust/WASM nebo WebGPU jen tehdy, když změříme, že TypeScript nestačí. Nejdřív měření, pak návrh.
- Všechno běží v prohlížeči, žádný server. Návrh se ukládá lokálně, do JSON souboru a do odkazu.
- Použij aktuální stabilní verze a API si ověř v dokumentaci, ne z paměti.

```
src/core/     geometrie, řešič, hmotnosti, letový model: žádný DOM ani Three.js
src/workers/  spouštění výpočtů
src/view/     3D editor, let, vizualizace proudění
src/ui/       panely, grafy
scripts/      příprava polár a referencí v Pythonu
docs/         notes.md, ideas.md, validation.md
```

## Souřadnice a jednotky

- Geometrie: x dozadu, y doprava, z nahoru. Uvnitř všude SI a radiány, v rozhraní mm, g a stupně.
- Pozor na znaménka: v letové mechanice je běžně x dopředu a z dolů. Převod p, q, r a momentů napiš na jedno místo a otestuj. Je to nejčastější zdroj chyb.
- Bezrozměrné úhlové rychlosti: `pb/2V`, `qc/2V`, `rb/2V`.

## Výpočetní jádro

### A. Vortex lattice (VLM) pro analýzu
- Podkovové víry: vázaný vír ve 1/4 panelu, kontrolní bod ve 3/4, volné víry dozadu podél x. Křídlo, vodorovný i svislý ocas v jedné soustavě, takže ocas cítí sešikmení proudu od křídla.
- Rozpětí děl hustěji ke koncům. Přímé řešení soustavy (LU). Matici rozlož jednou a použij pro všechny případy.
- Síly z Kutta-Žukovského, včetně rychlosti od rotace letadla.
- Derivace podle α, β, p, q, r a kormidel centrální diferencí. Neutrální bod z `Cmα / CLα`.
- **Indukovaný odpor počítej v Trefftzově rovině.** Při zkoušce vyšel ze sil na panelech pro obdélníkové křídlo nižší, než je teoretické minimum, což je nesmysl.
- Trup v první verzi jen jako odpor a hmota. V rozhraní to přiznej, trup posouvá neutrální bod dopředu.

### B. Pásový model pro let
Lineární derivace neumí přetažení, proto má let vlastní model ze stejné geometrie:

- Letadlo je rozdělené asi na 40 pásů (28 křídlo, 10 vodorovný, 5 svislý ocas). Každý má svou rychlost včetně rotace letadla a poryvu.
- Indukovaná rychlost je předpočítaná matice krát cirkulace pásů.
- Z místního úhlu náběhu přečte cl a cd z poláry a spočítá novou cirkulaci. Ta se nepřepíše hned, ale dobíhá s malým zpožděním: `Γ += min(0.25, dt*V/c) * (Γ_nová - Γ)`. Bez toho výpočet kmitá.
- Poláry musí platit pro všechny úhly. Za přetažením plynule přejdi na rovnou desku.
- Klapky a kormidla posouvají úhel nulového vztlaku.
- 6 stupňů volnosti, orientace kvaternionem. **Krok aspoň 480 Hz** nezávisle na snímkové frekvenci. Při 240 Hz s Eulerovou metodou vycházely starty u málo stabilního letadla viditelně jinak. Přidej test, že poloviční krok výsledek nezmění.
- Tah: `T = T0 * (1 - V/Vmax)`. Reakční moment motoru a proud od vrtule až později.

### Poláry
- Skript `scripts/build-polars.py` je předpočítá přes **NeuralFoil** (MIT) pro asi 15 běžných profilů a Re 30 000 až 500 000. V prohlížeči se jen interpoluje.
- Pod Re zhruba 60 000 ukazuj varování, předpověď je tam nejistá.

### Hmotnosti
- Seznam součástek s hmotou, polohou a rozměrem (baterie, motor, serva, křídlo, ocas, trup). Z toho hmotnost, těžiště a momenty setrvačnosti.
- Baterii jde ve 3D posouvat a těžiště se hned přepočítá.

## Referenční letadlo pro testy

| Část | Rozměry |
|---|---|
| Křídlo | rozpětí 1,2 m (promítnuté), hloubka 0,2 m, vzepětí 4°, nastavení 2°, náběžka v x = 0 |
| Vodorovný ocas | rozpětí 0,44 m, hloubka 0,11 m, náběžka x = 0,62 m, z = 0,03 m, nastavení 0° |
| Svislý ocas | výška 0,15 m, hloubka 0,13 m dole a 0,09 m nahoře, náběžka dole x = 0,60 m, šíp 15°, od z = 0,03 m |
| Vztažné hodnoty | S = 0,24 m², c = 0,2 m, b = 1,2 m, těžiště x = 0,06 m |

Symetrické profily, α = 0. Referenci spočítal AeroSandbox 4.2.10 (VLM), druhý sloupec je můj nezávislý prototyp s 330 panely:

| Veličina | AeroSandbox | Prototyp | Povolená odchylka |
|---|---|---|---|
| CL | 0,1406 | 0,1399 | 3 % |
| Cm | 0,0388 | 0,0394 | 5 % |
| CLα (1/rad) | 4,82 | 4,81 | 3 % |
| Cmα | -1,089 | -1,073 | 3 % |
| Neutrální bod (m) | 0,1052 | 0,1046 | 2 % |
| CYβ | -0,205 | -0,205 | 3 % |
| Clβ | -0,0609 | -0,0596 | 5 % |
| Cnβ | 0,0918 | 0,0915 | 3 % |
| Clp | -0,482 | -0,470 | 5 % |
| Cnp | -0,0228 | -0,0215 | 15 % |
| Cmq | -14,5 | -13,9 | 10 % |
| Clr | 0,0611 | 0,0537 | 15 % |
| Cnr | -0,113 | -0,103 | 15 % |

CLq v tabulce schválně není, oba výpočty se v něm lišily o čtvrtinu. Zjisti proč a napiš to do `validation.md`.

Další testy: samotné obdélníkové křídlo se štíhlostí 6 má mít CLα kolem 4,28, při obrovské štíhlosti se musí blížit 2π. Zrcadlové letadlo musí dát zrcadlové výsledky. Jemnější síť nesmí výsledek znatelně měnit.

**Orientační pohyby** pásového modelu (hmotnost 0,9 kg, Ix 0,025, Iy 0,035, Iz 0,055 kg·m², těžiště x = 0,084 m, V = 13 m/s, nulový vztlak křídla při -3°):

- krátká kývavá: perioda asi 0,7 s, silně tlumená
- fugoida: asi 10 s, slabě tlumená (0,2)
- holandský krok: asi 0,9 s, tlumení 0,2
- klonění: polovina za asi 0,02 s
- spirála: mírně nestabilní, zdvojnásobení asi za 25 s

Berou se jako kontrola řádu, ne jako přesná reference.

## Fáze

### Fáze 0: základ
Projekt, testy, prázdná stránka.

### Fáze 1: VLM bez grafiky (nejdůležitější základ)
- Geometrie, řešič, derivace, hmotnosti, všechny testy výše.
- **Hotovo, když:** testy procházejí a já umím na papíře vysvětlit, jak z panelů vznikne neutrální bod.

### Fáze 2: editor
- 3D letadlo, které jde měnit táhly i čísly. Zpět a znovu. Šablony: trenér, větroň, akrobat, samokřídlo.
- Vedle živě: hmotnost, těžiště, neutrální bod, statická zásoba, pádová rychlost, plošné zatížení, rychlost vyváženého letu.
- Výsledky lidsky: „Tail too heavy. Move battery 18 mm forward.“ Vedle vždy číslo, ze kterého to plyne.
- Rozložení vztlaku po rozpětí a proudnice kolem letadla spočítané z VLM. Popisek, že je to ideální proudění bez odtržení.
- **Hotovo, když:** se výsledky při tažení mění plynule, cíl do 50 ms.

### Fáze 3: stabilita za letu
- Vyvážený let, linearizace, vlastní čísla. Pět pohybů s periodou a tlumením.
- U každého animace na 3D modelu a jedna věta, jak to pilot pozná.

### Fáze 4: let (tady se zastav, budu ladit)
- Pásový model, přetížení, přetažení, vítr a poryvy. Ovládání klávesnicí a gamepadem.
- Pohled pilota ze země i zezadu. Hod z ruky, jednoduché letiště, pauza, okamžitý restart.
- Tlačítko „uprav a hned leť znovu“ do dvou sekund.
- Vybarvi pásy křídla, které jsou přetažené, ať je vidět proč letadlo padá.
- **Hotovo, když:** šablona trenéra letí klidně, letadlo s těžištěm vzadu je vidět, že je divoké, a pohyby odpovídají fázi 3.

### Fáze 5: simulace prvního startu (hlavní věc)
- Stovky hodů po 10 s. Každý má náhodné chyby s nastavitelným rozptylem. Výchozí hodnoty:

  | Zdroj | Směrodatná odchylka |
  |---|---|
  | poloha těžiště | 4 mm |
  | nastavení ocasu | 0,7° |
  | zkroucení křídla | 0,7° |
  | hmotnost | 5 % |
  | rychlost hodu | 1 m/s |
  | sklon a náklon hodu | 5° a 6° |
  | poryvy | 0,8 m/s |

- Simulovaný pilot: řídí podle náklonu a sklonu se zpožděním. Úrovně začátečník, pokročilý a bez zásahu.
- Výsledek: mrak trajektorií, podíl startů, které skončily ve vzduchu, a hlavně **pořadí příčin**: co se při stavbě nejvíc vyplatí hlídat. Zapni zdroje chyb i po jednom.
- Přidej otázku „co když“: třeba ocas o 20 g těžší. U referenčního letadla to posune těžiště asi o 12 mm a sebere 6 % statické zásoby.
- Ve workerech, průběžně zobrazovat výsledky.

**Pozor, důležité zjištění z prototypu:** procenta závisí hlavně na pilotovi. Podíl úspěšných startů, 200 hodů na políčko:

| Statická zásoba | zpoždění 0,3 s | zpoždění 0,5 s |
|---|---|---|
| 15 % | 100 % | 61 % |
| 10 % | 100 % | 64 % |
| 5 % | 100 % | 55 % |
| 0 % | 94 % | 20 % |
| -5 % | 92 % | 6 % |

Při zpoždění 0,7 s spadlo se stejným pilotem všechno. Proto:
- Pilota nalaď na šabloně trenéra a pak ho nech pro všechna letadla stejného.
- Neukazuj „pravděpodobnost, že tvoje letadlo poletí“. Ukazuj **porovnání**: tenhle návrh proti referenci, a co se zlepší po změně.
- Vždy uveď počet pokusů a interval nejistoty.

Výkon: v C na jednom jádře zabralo 300 startů při 480 Hz zhruba 6 s. V TypeScriptu to změř a podle toho rozhodni o WASM.

### Fáze 6: důkaz přesnosti
- Import letadla z XFLR5 (export do XML). Formát ověř na mém skutečném souboru, dodám ho.
- Stránka Validation: moje letadlo v XFLR5 a tady vedle sebe, odchylky, co model neumí. Čísla se generují z testů, nepíšou ručně.

### Fáze 7: vydání
- Vzhled: navrhni 2 až 3 směry a nech mě vybrat. Spíš technický výkres než startupový web.
- Mobil: prohlížení a let ano, plný editor nemusí.
- Odkaz na konkrétní návrh, krátká ukázka pro nového člověka, nasazení na statický hosting.

### Později, teď nedělat
Vlastní CFD, výkresy pro stavbu, STL, optimalizace, AI asistent, účty, platby, trup ve VLM, vliv vrtule. (Psáno pro verzi 1. Část z toho je teď ve verzi 2 níže.)

## Verze 2: laboratoř (fáze 9 a 10 schválené 2026-12-24, ostatní možná později)

Verze 1 odpovídá na otázku „poletí to?“. Verze 2 má odpovědět na „proč to tak je a jak to udělat líp?“. V aplikaci přibude **Lab**: profily, větrný tunel a automatický návrh.

Pořád platí všechno výše: počítá se v prohlížeči u uživatele, řešič je vlastní, před kódem je princip a zdroj a každé číslo má srovnání nebo varování. Přesné tolerance se domluví na začátku fáze, než existuje první výsledek.

### Fáze 9: profily (vlastní obdoba XFOILu)
- **Proč:** teď je v aplikaci 15 profilů s předpočítanou polárou z NeuralFoilu. Jiný profil spočítat nejde a není vidět, co se na něm děje.
- Proudění bez tření z panelů s vířivostí na obrysu. K tomu mezní vrstva: laminární část, přechod, odtržení a znovu přilnutí (laminární bublina, na malých modelech hlavní zdroj odporu). Obě části se řeší naráz.
- Vlastní profil ze souboru `.dat` nebo úpravou tvaru. Rozložení tlaku, místo přechodu a odtržení, poláry pro víc Reynoldsových čísel.
- Spočítaný profil jde rovnou na křídlo, takže celé letadlo počítá s vlastní polárou.
- **Zdroje:** Drela (XFOIL, 1989) a Fidkowski (mfoil, 2022). Oba kódy jen jako reference, XFOIL je GPL a nic se z něj nepřebírá.
- **Kontrola:** přesné řešení bez tření (Žukovského profil), Blasiova deska, poláry z XFOILu uložené v `letadlo.xfl` a současné poláry z NeuralFoilu.
- **Hotovo, když:** profil z Martinova letadla dá v XFLR5 a tady stejnou poláru v domluvené toleranci a je vidět, kde se liší.

### Fáze 10: větrný tunel (CFD na grafické kartě)
- Živé proudění kolem profilu mřížkovou Boltzmannovou metodou přes WebGPU. Úhel náběhu jde měnit za běhu a je vidět odtržení, víry a úplav.
- Potom totéž ve 3D kolem celého letadla v hrubé mřížce: koncové víry, úplav na ocase.
- **Poctivě:** je to obrázek, ne měření. Mřížka, která se vejde do prohlížeče, nerozliší mezní vrstvu při Re 100 000. Tunel proto poběží při menším Re a napíše ho. Odpor a vztlak pro návrh dál dává fáze 9 a VLM.
- **Kontrola:** válec při Re 100, známý odpor a frekvence odtrhávání vírů.
- Bez WebGPU se tunel nenabídne, zbytek aplikace funguje dál.

### Fáze 11: automatický návrh
- Zadáš, co letadlo ponese (baterie, motor, vybavení), největší rozpětí, pádovou rychlost a k čemu má být. Program hledá rozměry křídla, ocasu a polohu baterie.
- Nehledá jen nejlepší klouzavost. **Nejlepší kandidáty nahází s chybami ze stavby** a vybere ten, který odpustí nejvíc. Tohle je hlavní myšlenka verze 2.
- Výsledkem je několik návrhů vedle sebe (klidný, úsporný, malý) a u každého věta, co se za to platí.
- **Kontrola:** úloha se známým výsledkem (eliptické rozložení vztlaku má nejmenší indukovaný odpor) a opakované hledání z různých začátků musí dojít ke stejnému letadlu.

### Fáze 12: pohon
- Motor, vrtule a baterie místo dvou čísel pro tah: tah podle rychlosti, proud, doba letu, nejlepší rychlost.
- **Kontrola:** naměřené vrtule z databáze UIUC. Bylo by to první srovnání se skutečným měřením.

### Fáze 13: stavba
- Žebra jako DXF a SVG v měřítku 1:1, s otvory na nosník.
- Ohyb křídla v obratu z rozložení vztlaku a jestli to nosník vydrží.

### Fáze 14: proti skutečnosti
- Zadání nebo import naměřeného letu (těžiště, pádová rychlost, klesání) a srovnání s výpočtem.
- **Potřebuje skutečné letadlo**, buď Martinovo, nebo od někoho, kdo se ozve.

### Menší věci, dají se vložit kamkoliv
- **Trup a jeho vliv na neutrální bod.** Je to největší známá chyba současného modelu.
- Křídlo z více částí (větroně, lomené vzepětí).
- Přehrát nejhorší hod jako let.

### Pořadí
Cíl je 9 a 10. Zbytek až po nové domluvě. Fáze 11 potřebuje poláry z fáze 9, jinak vybírá jen z 15 profilů.

## Poctivost výsledků

- Každé číslo je odhad pro předběžný návrh. Před skutečným letem se těžiště a kormidla kontrolují na zemi, aplikace to nesmí nahrazovat.
- Když je návrh mimo oblast, kde model platí (nízké Re, velký šíp, velké úhly), řekni to přímo u čísla.
- Nepiš „validated“, dokud neexistuje srovnání, na které se dá odkázat.
