# Poznámky

Rozhodnutí, odvození a co nefungovalo. Podklad pro článek.

## 2026-12-22: před fází 0

### Referenční tabulka a střed otáčení

AeroSandbox 4.2.10 počítá rychlost od rotace letadla kolem počátku souřadnic (x = 0), ne kolem momentového bodu `xyz_ref`. Je to vidět v `OperatingPoint.compute_rotation_velocity_geometry_axes` ([zdroják](https://github.com/peterdsharpe/AeroSandbox/blob/v4.2.10/aerosandbox/performance/operating_point.py)): násobí `ω × r` přímo souřadnicí bodu.

Otáčení kolem počátku je totéž co otáčení kolem těžiště plus posuvná rychlost těžiště. Ta se chová jako přídavný úhel náběhu nebo vybočení:

- klopení: `Δα = q̂ · 2x/c`, tedy `ΔCmq = Cmα · 2x/c` a `ΔCLq = CLα · 2x/c`
- zatáčení: `Δβ = -r̂ · 2x/b`, tedy `ΔClr = -Clβ · 2x/b` a `ΔCnr = -Cnβ · 2x/b`

Pro těžiště x = 0,06 m, c = 0,2 m, b = 1,2 m a derivace z prototypu:

| | Prototyp | Oprava | Součet | AeroSandbox | Zbylý rozdíl |
|---|---|---|---|---|---|
| Cmq | -13,9 | -0,644 | -14,54 | -14,5 | 0,3 % |
| Clr | 0,0537 | +0,0060 | 0,0597 | 0,0611 | 2,4 % |
| Cnr | -0,103 | -0,0092 | -0,1121 | -0,113 | 0,8 % |

Předpoklad: prototyp otáčí kolem těžiště. Kód prototypu jsem neviděl, plyne to jen z toho, že čísla sedí.

Oprava CLq vychází 2,9. Nejspíš je to ta čtvrtina, o kterou se výpočty lišily. Potvrdit ve fázi 1.

### Rozhodnutí pro fázi 1

- Tabulka ze SPEC.md se nemění. Srovnává se při otáčení kolem x = 0, stejně jako v AeroSandboxu. Tolerance pro Cmq, Clr a Cnr se zpřísňuje z 10 a 15 % na 5 %.
- Přibude druhá reference s otáčením kolem těžiště (stejné letadlo posunuté o 60 mm dopředu).
- AeroSandbox 4.2.10 se smí používat ve `scripts/`, do aplikace se nedostane.
- Kormidla referenčního letadla: výškovka a směrovka 30 % hloubky, křidélka 25 % hloubky na vnějších 40 % polorozpětí. Kontrola proti teorii tenkého profilu.
- Prohnutí profilů bude v řešiči už od fáze 1, jinak by chyběl klopivý moment profilu.
- Poláry se udělají na začátku fáze 2, protože je potřebuje pádová rychlost.
- Volné víry míří pevně podél x, takže cirkulace je lineární v rychlostech a rotacích. Stačí 6 základních řešení plus jedno na každé kormidlo, zbytek je superpozice.
- Předpoklady o geometrii: šíp svislého ocasu je na náběžce (odtokovka pak vyjde rovná, x = 0,730 m), nastavení křídla se otáčí kolem náběžky, momenty jsou k bodu (0,06; 0; 0).

### Na fázi 4

Strop 0,25 v `Γ += min(0.25, dt*V/c) * (Γ_nová - Γ)` závisí na kroku. Ocas s hloubkou 0,11 m na něj při 480 Hz narazí od 13,2 m/s a s polovičním krokem pak vyjde jiné zpoždění. Návrh: `1 - exp(-dt*V/c)`.

## 2026-12-22: fáze 0

- Vite 8.4, TypeScript 7.1, Vitest 5.1. Konfigurace podle oficiální šablony `vanilla-ts`, bez ukázkového kódu. Vite ani Vitest vlastní konfigurační soubor zatím nepotřebují.
- `src/core` má vlastní `tsconfig.json` bez DOM typů. Použití `window` nebo `document` v jádře je chyba překladu (vyzkoušeno).
- Three.js a uPlot se nainstalují, až budou potřeba ve fázi 2.

## 2026-12-22: fáze 1, příprava

### Reference z AeroSandboxu

- `scripts/build-vlm-reference.py` zopakuje celou tabulku ze SPEC.md na poslední číslici. Síť: 12 panelů po rozpětí na každou polovinu (svislý ocas 12), 8 po hloubce, obojí s kosinovým dělením.
- **CLq je vyřešené.** Při otáčení kolem počátku vychází 11,67, kolem těžiště 8,78, tedy o 25 % méně. Rozdíl 2,89 je přesně `CLα · 2x/c`.
- Sloupec s otáčením kolem těžiště sedí na prototyp: Cmq -13,89 (prototyp -13,9), Cnr -0,103 (-0,103), Clr 0,0550 (0,0537). Prototyp tedy opravdu otáčel kolem těžiště.
- Referenční síť není úplně doběhlá. Z 12 na 20 panelů po rozpětí klesne CLα ze 4,817 na 4,768 a Clβ z -0,0609 na -0,0599. Hustá síť našeho řešiče tak může poctivě vyjít o 1 až 2 % níž než tabulka.

### Geometrie, osy, hmotnosti

- Dělení po rozpětí je `s = sin(πu/2)` u křídla se zrcadlovou polovinou a `s = (1 - cos(πu))/2` u ploch s oběma konci volnými. Hrany panelů vždy padnou na zadané řezy.
- Nastavení se otáčí kolem místního směru rozpětí. U křídla se vzepětím 4° a nastavením 2° se tím odtokovka na konci posune ven o `c · sin 2° · sin 4°` = 0,49 mm. Všiml jsem si toho, protože plocha nevyšla přesně 0,24 m². V kořeni se osa zprůměruje s druhou polovinou, takže tam nevznikne mezera.
- Převod os je otočení o 180° kolem y, ne zrcadlení. Proto platí stejné pravidlo pro síly, momenty i úhlové rychlosti.
- Testy jsem zkoušel schválnými chybami ve znaménkách. Prohozené osy ve Steinerově větě původně prošly, takže přibyly dva testy.

### Řešič: princip a rovnice

Vycházím z knih Katz a Plotkin: Low-Speed Aerodynamics a Drela: Flight Vehicle Aerodynamics. Model je proudění bez tření a bez odtržení.

**1. Vír místo křídla.** Plocha, která nese vztlak, má na horní straně rychlejší proud než na spodní. Tenhle skok nahradí vír s cirkulací Γ. Kutta-Žukovskij: na úsek víru `l` působí síla `F = ρ Γ V × l`.

**2. Vír nemůže skončit v tekutině** (Helmholtz). Z obou konců vázaného víru proto pokračují volné víry dozadu do nekonečna. Vznikne podkova. Volné víry za křídlem tlačí vzduch dolů, a proto má konečné křídlo menší sklon vztlakové čáry než profil.

**3. Proč 1/4 a 3/4.** Rovná deska má podle teorie tenkého profilu `cl = 2πα`, takže `Γ = π c V α`. Jeden přímý vír dělá ve vzdálenosti d rychlost `Γ / (2πd)`. Aby proud neprocházel deskou, musí platit `Γ / (2πd) = V α`, a z toho `d = c/2`. Vír ve čtvrtině tedy potřebuje kontrolní bod ve třech čtvrtinách a vztlak pak vyjde přesně.

**4. Rychlost od podkovy** (Biot-Savart). Pro bod P, konce víru A a B, `a = P - A`, `b = P - B` a směr volných vírů `x̂`:

```
v = Γ/4π · [  (a × b) / (|a||b| + a·b) · (1/|a| + 1/|b|)     vázaný vír
            + (a × x̂) / (|a| - a·x̂) · 1/|a|                   volný vír z A
            - (b × x̂) / (|b| - b·x̂) · 1/|b|  ]                volný vír z B
```

**5. Okrajová podmínka.** V každém kontrolním bodě i nesmí vzduch téct skrz panel:

```
Σⱼ Γⱼ (vᵢⱼ · nᵢ) = -Vᵢ · nᵢ        tedy   A Γ = b
Vᵢ = V∞ - ω × (rᵢ - r₀)
```

`vᵢⱼ` je rychlost v bodě i od podkovy j s jednotkovou cirkulací. A závisí jen na geometrii. Křídlo i ocasy jsou v jedné matici, takže ocas sešikmení proudu od křídla cítí sám od sebe.

**6. Jeden rozklad, šest řešení.** Pravá strana je lineární v šesti číslech: složky u, v, w a rotace p, q, r. Matici rozložím jednou (LU), vyřeším šest jednotkových případů a každý letový stav je jejich součet.

**7. Síly.** Na střed každého vázaného víru působí `F = ρ Γ V × l`, kde V je součet proudu, rotace a rychlosti od všech podkov. Síly na volné víry nad křídlem se zanedbají, stejně jako v AeroSandboxu.

**8. Indukovaný odpor** se počítá daleko za letadlem (Trefftzova rovina), kde zbyly jen volné víry:

```
Dᵢ = -ρ/2 · Σₖ Γₖ wₖ Δsₖ
```

Γₖ je součet cirkulací pásu, wₖ rychlost kolmo ke stopě a Δsₖ šířka pásu. Je to energie, kterou letadlo nechává v úplavu. U rovinného křídla nemůže vyjít pod `CL²/(πAR)`. Ze sil na panelech je odpor malý rozdíl velkých čísel, takže chyba sítě tam snadno překryje výsledek.

**Kontrola na papíře.** Obdélníkové křídlo jako jediná podkova: vír ve čtvrtině, kontrolní bod o `d = c/2` za ním, `s = b/2`. Sečtením tří členů vyjde

```
w = Γ/2π · (√(s² + d²) + d) / (s d)
CLα = 2π · AR / (1 + √(1 + AR²))
```

Pro štíhlost 6 je to 5,32 a pro nekonečnou přesně 2π. Správně má být kolem 4,28: jedna podkova má po celém rozpětí stejnou cirkulaci, jenže na koncích musí vztlak klesnout k nule. Proto je potřeba víc panelů po rozpětí. Tenhle vzorec bude první test řešiče.

**Co model neumí:** odtržení, tření, tloušťku profilu a trup. Volné víry jsou rovné, neohýbají se s proudem.

## 2026-12-22: řešič

### Co se ukázalo cestou

**Referenční tabulka není doběhlá.** První verze řešiče měla kontrolní body uprostřed šířky panelu jako AeroSandbox a trefila tabulku na 2 % (Cnp na 7 %). S jemnější sítí ale Cmα od tabulky utíkalo. AeroSandbox dělá totéž: Cmα je -1,089 s 12 panely, -1,061 s 30 a -1,048 se 40. Chyba klesá jen jako 1/n, takže z 20 a 40 panelů jde odhadnout výsledek pro nekonečně jemnou síť.

**Kontrolní bod patří doprostřed úhlu, ne šířky.** Panely se ke koncům zužují podle `y = (1 - cos θ)/2`. S bodem uprostřed θ dobíhá výsledek skoro hned. Obdélníkové křídlo se štíhlostí 6:

| Panelů na polovinu | CLα, bod uprostřed šířky | CLα, bod uprostřed úhlu |
|---|---|---|
| 4 | 4,492 | 4,208 |
| 12 | 4,315 | 4,212 |
| 40 | 4,244 | 4,212 |

Odhad z AeroSandboxu pro nekonečně jemnou síť je 4,213. Hodnota „kolem 4,28“ ze SPEC.md odpovídá síti s asi 20 panely.

**Odpor pod teoretickým minimem.** S bodem uprostřed šířky vychází i v Trefftzově rovině e = 1,11 (4 panely) až 1,03 (12 panelů), tedy odpor nižší, než je možné. Trefftzova rovina to sama nevyřeší, spraví to až správně umístěné body. Pak vychází e = 0,983 na každé síti.

**Nastavení patří do normály.** Když se panely opravdu nakloní o 2°, volné víry podél x se od nich odlepí. Na jemné síti se pak řešení rozsype (e = 0,29 při 60 panelech, AeroSandbox se 80 panely taky). Panely proto zůstávají rovné podél x a nastavení i prohnutí jen naklápějí normály, stejně jako v AVL. Osa otáčení nastavení a posun odtokovky z předchozích poznámek tím odpadly.

**Ocas ve stopě křídla.** Stopa je v modelu řada tenkých vírů. Když některý projde těsně kolem kontrolního bodu ocasu, posune neutrální bod až o 20 mm. Volné víry proto mají při působení na jinou plochu jádro o poloměru čtvrtiny nejširšího pásu. Neutrální bod rovného křídla s ocasem podle výšky ocasu nad stopou (12 panelů, mm):

| Výška | 0 mm | 2 mm | 5 mm | 10 mm | 30 mm |
|---|---|---|---|---|---|
| bez jádra | 109,2 | 106,4 | 103,9 | 103,2 | 103,7 |
| s jádrem | 103,3 | 103,3 | 103,3 | 103,4 | 103,9 |

Cena je posun Cmα referenčního letadla o 0,8 %.

### Srovnání s doběhlým AeroSandboxem

Letadlo ze SPEC.md bez nastavení křídla, otáčení kolem těžiště, naše síť 12 × 4:

| | AeroSandbox, odhad pro ∞ | Náš řešič | Rozdíl |
|---|---|---|---|
| CLα | 4,669 | 4,671 | 0,0 % |
| Cmα | -1,010 | -1,017 | 0,6 % |
| CYβ | -0,2028 | -0,2022 | -0,3 % |
| Clβ | -0,0573 | -0,0574 | 0,2 % |
| Cnβ | 0,0919 | 0,0918 | -0,1 % |
| Clp | -0,4477 | -0,4481 | 0,1 % |
| CLq | 8,561 | 8,567 | 0,1 % |
| Cmq | -13,36 | -13,39 | 0,2 % |
| Clr | 0,0167 | 0,0167 | 0,2 % |
| Cnr | -0,1026 | -0,1023 | -0,3 % |

### Proti původní tabulce

Protože tabulka není doběhlá, přesnější řešič ji v některých hodnotách mine o víc, než dovoluje SPEC.md. Mimo jsou Cmα (-6,3 %, limit 3 %), Clβ (-5,9 %, limit 5 %), Clp (-7,0 %, limit 5 %) a Clr (-6,4 %, zpřísněný limit 5 %). CLα je na hraně (-3,0 %, limit 3 %). Jak s tím naložit, rozhodne Martin.

### Rychlost

Node na tomhle počítači: 240 panelů 6 ms, 360 panelů 17 ms, 480 panelů 35 ms. Jeden letový stav navíc stojí 0,04 ms. Na cíl 50 ms stačí TypeScript.

### Slabá místa testů

Do řešiče jsem zkusmo dával chyby. Vynechaná příčná složka indukované rychlosti projde, protože mění výsledky nejvýš o 0,3 %. Ostatní testy chytily.

### Derivace a neutrální bod: princip

**Derivace** říká, o kolik se změní koeficient, když se trochu změní jedna veličina. Počítá se centrální diferencí:

```
CLα ≈ (CL(α + h) - CL(α - h)) / 2h
```

Dopředná diference má chybu úměrnou h, centrální h², protože se liché členy odečtou. Díky šesti základním řešením stojí každý stav jen součet, ne nové řešení soustavy.

**Neutrální bod.** Když se α zvětší o Δα, přibude na křídle vztlak `a_w Δα` v bodě x_w a na ocase `a_t Δα` v bodě x_t. Celý přírůstek působí v jejich váženém průměru:

```
x_np = (a_w x_w + a_t x_t) / (a_w + a_t)
```

a jsou sklony vztlakových čar vztažené ke stejné ploše S. Kolem tohoto bodu se moment s α nemění. Moment k těžišti je proto

```
Cmα = -CLα (x_np - x_cg) / c        tedy   x_np = x_cg - c · Cmα / CLα
```

Těžiště před neutrálním bodem dá Cmα < 0: poryv zvedne nos, přírůstek vztlaku působí za těžištěm a nos zase skloní. `(x_np - x_cg)/c` je statická zásoba.

**Ocas za křídlem ztrácí účinek.** Samotný má podle řešiče sklon 0,728 (vztaženo na S), za křídlem jen 0,434, tedy 60 %. Křídlo stáčí proud dolů, a když α roste, roste i sešikmení: `1 - dε/dα = 0,60`. Ocas zároveň trochu ovlivní křídlo před sebou, jeho sklon stoupne z 4,209 na 4,238.

**Na papíře** pro referenční letadlo, sklony a působiště jednotlivých ploch z řešiče (síť 12 × 4): křídlo a_w = 4,238 v x_w = 0,0480 m (čtvrtina hloubky je 0,05), ocas a_t = 0,434 v x_t = 0,6459 m (čtvrtina jeho hloubky je 0,6475).

```
x_np = (4,238 · 0,0480 + 0,434 · 0,6459) / 4,672 = 0,1035 m
```

Řešič dá z momentů 0,1036 m.

## 2026-12-22: kormidla, derivace a konec fáze 1

- **Rozhodnutí (Martin):** derivace se testují proti doběhlým hodnotám z AeroSandboxu, tolerance 1 %, Cnp 15 %. Tabulka ze SPEC.md zůstává jen pro srovnání ve `validation-vlm.md`.
- **Kormidlo** naklání normály panelů za závěsem. Matice se nemění, přibude jedno řešení na kormidlo.
- **Klapka na hrubé síti ztrácí 5 až 20 % vztlaku,** protože ji vidí jen jeden nebo dva kontrolní body. Chybějící část je známá z Glauertovy teorie, `τ = 1 - (θ_h - sin θ_h)/π`, kde `θ_h = arccos(1 - 2x_h)`. Přidává se jako malé natočení celého pásu, které nemění moment ke čtvrtině hloubky. Klapka 30 % hloubky má τ = 0,66.
- **Vzorec pro neutrální bod zanedbává odpor.** Dělí se vztlakem místo síly kolmé k letadlu. Když posunu těžiště o 130 mm, změní se vypočtený neutrální bod o 0,03 mm. Všiml jsem si toho, protože test čekal přesnou shodu.
- **Cnp** má proti referenci 10,6 %. S vypnutým jádrem volných vírů je to 1 %, takže je to cena za plynulé chování ocasu ve stopě.
- **Tabulky ve `validation-vlm.md` zapisuje test.** Když se změní výsledek, test spadne, dokud se soubor neobnoví přes `npm test -- -u`.
- **Otevřené:** směrovky na dvojitém svislém ocasu (zrcadlená plocha) by se teď vychýlily proti sobě. Vyřešit, až takovou šablonu budeme chtít.

## 2026-12-22: fáze 2, poláry a střední čára

- **Domluveno:** `@types/three` jen pro vývoj, hmotnost ploch v g/dm², rady míří na statickou zásobu 15 % (dobré je 10 až 20 %), ukládání v prohlížeči a do JSON patří do fáze 2, odkaz do fáze 7.
- **Profily se musí srovnat na tětivu.** AG35 leží v databázi na rovné spodní straně, o 1,56° pootočený. Prozradilo ho podezřele velké prohnutí 4,4 %, po srovnání má 2,4 %.
- **Tabulka** má 15 profilů, 41 úhlů a 10 Reynoldsových čísel. V gzipu má 50 kB. Mezi Re se interpoluje v logaritmu. Chyba uprostřed mezi body je v cl obvykle 0,002, nejhůř 0,049 (MH45, Re 89 000, -1,5°).
- **Ukazatel jistoty z NeuralFoil** je kolem 97 % skoro všude, i při Re 30 000. Jako varování se nehodí, platí hranice Re 60 000.

### Střední čára na hrubé síti

Z teorie tenkého profilu, s `s = dz/dx` a `x = (1 - cos θ)/2`:

```
α₀ = 1/π · ∫ s (1 - cos θ) dθ
cm = -1/2 · ∫ s (cos θ - cos 2θ) dθ
```

Čtyři panely se sklonem odečteným v kontrolních bodech trefí u parabolického oblouku vztlak přesně, ale moment jen na `1 - 1/n²`. U skutečných profilů je to horší: MH45 vyšel moment -0,007 místo +0,006 a úhel nulového vztlaku o 0,6° jinak.

Řešení: průměrný sklon panelu plus malé natočení a malý oblouk, aby α₀ i cm seděly s integrály. Klapka je střední čára zalomená v závěsu, takže stejný výpočet nahradil dřívější opravu kormidel. Moment úzké klapky (20 % hloubky) byl o 20 % mimo, teď sedí.

### Střední čára proti poláře

| Profil | moment ze střední čáry | polára, Re 100 000 | Re 200 000 | Re 500 000 |
|---|---|---|---|---|
| Clark Y | -0,084 | -0,072 | -0,090 | -0,086 |
| MH45 | +0,006 | -0,034 | -0,014 | -0,002 |
| E186 | +0,054 | -0,012 | 0,005 | 0,023 |

Všechno při nulovém vztlaku. Mezní vrstva ubírá účinek zvednuté odtokovky, a to tím víc, čím menší je Re. Pro samokřídlo je to rozdíl mezi „letí samo“ a „padá na nos“.

## 2026-12-22: návrh jako data

- Počátek je náběžka kořene křídla. Vztažná hloubka je střední aerodynamická, `2/S · ∫ c² dy`.
- Hmotnost ploch se počítá z plošné hmotnosti po 10 proužcích na polovinu. Těžiště proužku leží v těžišti tloušťky profilu (39 až 42 % hloubky), jako u plného pěnového křídla. Žebrové křídlo s nosníkem ho bude mít víc vpředu.
- Uložený soubor je JSON v SI jednotkách s číslem verze. Při načtení se kontroluje každé číslo proti stejným mezím, jaké bude mít editor.
- Letadlo bez vodorovného ocasu používá křidélka i jako výškovku.
- Schválné chyby: interpolace bez logaritmu a špatná tloušťka proužku nejdřív prošly, takže přibyly testy.

## Výsledky návrhu: princip

**Pádová rychlost, metoda kritického řezu.** Každý pás křídla má `cl = 2Γ/(V c)` a ve VLM roste s α po přímce. Pro každý pás se spočítá α, při kterém dosáhne `cl_max(Re)` svého profilu. Nejmenší z nich rozhoduje. Výškovka přitom drží `Cm = 0`. Z CL v tu chvíli je `V = √(2mg / (ρ S CL))`, z V nové Re a opakuje se to do ustálení. `cl_max` je první vrchol poláry: u NACA 0009 vztlak po odtržení znovu roste a maximum celé tabulky by bylo falešné.

**Vyvážený let.** Hledá se α, kde `Cm = 0`. Střední čára nezná mezní vrstvu, proto se každému pásu podle jeho cl a Re posune úhel nulového vztlaku a moment tak, aby souhlasil s polárou:

```
Δα₀ = α_polára(cl, Re) - (α₀ + cl/2π)
Δcm = cm_polára(cl, Re) - cm
```

Zapíše se to do sklonů panelů stejným natočením a obloukem jako u střední čáry a soustava se vyřeší znovu. Je to postup, kterému se říká decambering (Mukherjee a Gopalarathnam, disertace na NCSU 2004).

Zkouška na nečisto, s jednou opravou pro celé křídlo:

| Šablona | jen střední čára | s polárou |
|---|---|---|
| Trenér | 9,4 m/s | 9,1 m/s |
| Větroň | 7,6 m/s | 7,9 m/s |
| Akrobat | 14,7 m/s | 11,6 m/s |
| Samokřídlo | 13,8 m/s | 22,1 m/s |
| Samokřídlo, elevony 4° nahoru | 8,4 m/s | 10,6 m/s |

**Rady.** Cílové těžiště je `x_np - 0,15 c` a baterie se posune o `Δx = (x_cíl - x_cg) · m / m_baterie`.

**Výška těžiště mění neutrální bod.** Trenér má těžiště asi 3 cm pod křídlem a neutrální bod mu vyjde o 1 mm dál vzadu, než kdyby bylo ve výšce křídla. Vztlak se s α naklání dopředu a na svislém rameni dělá moment. Počítat se proto musí vždy se skutečným těžištěm, včetně výšky. S rostoucím vztlakem je to víc (při 4° asi 4 mm). Editor ho proto počítá vždy při CL = 0,4. Ve vyváženém letu by cíl uhýbal, jak se posouvá baterie, a rada by nesedla.

## 2026-12-22: výsledky a rady

- **Rozhodnutí (Martin):** oprava podle poláry, neutrální poloha výškovky v návrhu, samokřídla míří na zásobu 10 % (dobré je 5 až 15 %). Oporou pro samokřídla je jen diskuse na fóru ArduPilot.
- **Oprava podle poláry běží obráceně, než bylo v návrhu.** Hledat k danému cl úhel nejde jednoznačně, NACA 0012 má při Re 40 000 až 50 000 kolem nuly obrácený sklon. Z řešení se proto vezme skutečný úhel pásu `α_e = α₀ + Δα₀ + cl/2π` a cl a cm se přečtou z poláry k němu. Ustálí se to na stejném výsledku.
- **Opravuje se jen křídlo.** Ocas s NACA 0009 má podle poláry pod Re 100 000 mrtvou zónu: při Re 80 000 a 2° dává cl 0,17 místo 0,22. S ní rychlost větroně skočila o 0,5 m/s po milimetru baterie. NeuralFoil ale počítá s klidným vzduchem (`n_crit` 9). S rozrušeným proudem (`n_crit` 4 až 5) zóna z velké části zmizí a cl je 0,29. Ocas letí ve stopě křídla a trupu, takže zůstává ideální, stejně jako ve statické zásobě. U Re ocasu pod 60 000 je u čísla upozornění.
- **Přetažení se pozná podle úhlu pásů,** ne podle CL. Polára vztlak zastropuje, takže přetažené letadlo jinak vypadá, že letí pomalu. První pokus poznat to z ideálního proudění selhal u E186.
- **Chyba, kterou našel test:** Clark Y má při Re 30 000 a 40 000 v nule cl -0,01 a hledání `cl_max` tam skončilo s nulou.
- **Rozložení vztlaku obdélníkového křídla:** poměr CL k největšímu cl je 0,846 na každé síti. Leží mezi eliptickým rozložením (0,785) a nosnou čarou (0,877).
- **Stáčivá stabilita samokřídla klesá se vztlakem** z 0,060 na 0,031 při 6°. Návětrná půlka má víc vztlaku a ten je nakloněný dopředu, takže stáčí nos od větru. Na jemnější síti to vychází stejně.
- **Rychlost:** celý výpočet 10 až 15 ms. Ustálení zrychlilo to, že si každý pás zvětšuje krok, dokud jeho chyba nezmění znaménko (z 25 kroků na 12).

| Šablona | Pád | Vyvážený let | Statická zásoba |
|---|---|---|---|
| Trenér | 5,9 m/s | 9,1 m/s | 18 % |
| Větroň | 5,4 m/s | 7,6 m/s | 13 % |
| Akrobat | 7,5 m/s | 12,1 m/s | 14 % |
| Samokřídlo, elevony 4° nahoru | 5,9 m/s | 11,2 m/s | 13 % |

## 2026-12-22: editor

- **Jeden zdroj pravdy:** celý návrh drží `DesignStore`. Táhla i políčka jen vytvoří změněnou kopii a pošlou ji tam. Kopie se zároveň hodí jako historie pro Undo a Redo. Tažení se do historie zapíše až po puštění.
- **Souřadnice ve 3D jsou stejné jako v jádře** (x dozadu, y doprava, z nahoru), jen se kameře řekne, že nahoru je z. Nic se tak nepřevádí.
- **Tažení:** z kamery vede paprsek přes kurzor. Konec křídla se posouvá po vodorovné rovině, kterou paprsek protne. Hloubky, ocas a baterie jdou jen po ose x, takže se vezme bod osy, který je paprsku nejblíž.
- **Výpočet běží ve vlastním vlákně** a počítá vždy jen poslední návrh, starší přeskočí. Od změny k výsledku je to typicky 25 ms, 95 % do 33 ms a nejvíc 39 ms (240 změn po sobě v každém snímku, 60 snímků za sekundu). Cíl byl 50 ms. Měří se v prohlížeči přes `performance.measure('edit to results')`.
- **Trup je jen na obrázku.** Řešič ho nezná a aplikace to píše pod výsledky.

### Plochy blízko u sebe

Našly to náhodně změněné návrhy: pádové CL vycházelo od -18 do 10 000.

- **Slepá ulička:** nejdřív jsem podezíral výškovku bez páky a omezil její výchylku. Test nevyšel. Teprve srovnání tří sítí ukázalo, že výsledek závisí na síti, a ne na letadle.
- **Ocas zaříznutý do křídla.** Vír jedné plochy leží skoro na kontrolním bodě druhé a rychlost u víru roste jako 1/r. Od mezery 15 % hloubky křídla se tři sítě shodnou, blíž ne. Blíž proto aplikace nic nepočítá a řekne důvod.
- **Svislé plochy na koncích křídla, které sahají i pod křídlo.** Neutrální bod skočil při 6 mm pod křídlem o 189 mm. Příčina je stejná, řešení jiné: v místě styku musí být hrana pásu na obou plochách, pak je kontrolní bod vždy půl pásu od víru. Svislá plocha má proto ve výšce křídla řez navíc. Neutrální bod teď zůstává mezi 181 a 190 mm a dvakrát jemnější síť se liší nejvýš o 2 mm.
- **Zbytek:** v okamžiku, kdy plocha začne sahat pod křídlo, se neutrální bod posune o pár mm najednou. Je to vlastnost hrubé sítě, na zásobě zhruba 1 až 2 %.
- **Doraz výškovky zůstal** (30° na obě strany). Když nestačí ani ten, počítá se pád s výškovkou na dorazu.
- Ocas, který letí jen v úplavu křídla, problém nemá. Volné víry už konečné jádro mají a neutrální bod je při tažení hladký na 0,03 mm.
- Po opravě: 3 300 náhodných návrhů, žádný pád programu, 99 % výpočtů do 47 ms. Divná čísla dávají jen nesmysly, třeba ocas větší než křídlo tři metry nad ním.

## Rozložení vztlaku a proudnice: princip

Nic nového se neřeší. Obojí plyne z cirkulací, které VLM už má.

**Rozložení vztlaku** (Kuttova-Žukovského věta). Γ je součet cirkulací panelů jednoho pásu:

```
L'(y) = ρ · V · Γ(y)
```

Pro srovnání je v grafu elipsa se stejným vztlakem a rozpětím, `L'(y) = 4L/(πb) · √(1 - (2y/b)²)`. Podle Prandtlovy teorie nosné čáry má nejmenší indukovaný odpor. Jednotka je g/cm, takže plocha pod křivkami křídla a ocasu je hmotnost letadla.

**Rychlost v libovolném bodě** je proud před letadlem plus příspěvky všech podkov podle Biotova-Savartova zákona (Katz a Plotkin, Low-Speed Aerodynamics):

```
v(x) = V∞ + Σ Γⱼ · vⱼ(x)
```

**Proudnice** jde všude ve směru rychlosti, `dx/ds = v/|v|`. Integruje se Bogackého-Shampinovou metodou 3(2): stejný krok se spočítá se třetím a druhým řádem a rozdíl určí délku dalšího.

## 2026-12-22: rozložení vztlaku, proudnice a konec fáze 2

- **Letový stav:** vyvážený let s puštěnou páčkou. Když letadlo samo neletí, tak let při CL 0,4, a popisek to řekne.
- **Kontrola proti AeroSandboxu:** rychlost v devíti bodech kolem šípového křídla sedí na 0,1 % rychlosti letu už na síti editoru. Desátý bod je 21 mm nad křídlem, půl panelu od víru. Tam je chyba 1,2 % a na dvakrát jemnější síti 0,4 %. Proudnice proto vedou 15 % hloubky od křídla.
- **Kontrola proti teorii:** štíhlé eliptické křídlo má eliptické rozložení na 1 % (kromě posledních 10 % rozpětí) a daleko za ním je sešikmení `2 CL / (π AR)` na 3 %. Asi 2 % z toho ubírá jádro volných vírů.
- **Slepá ulička v testech:** sešikmení jsem nejdřív měřil v náhodném bodě a vyšlo o 19 % vedle. Úplav je v modelu řada vírů a mezi nimi se rychlost vlní. Hladké vrstvě odpovídá jen uprostřed pásů.
- **Začátky proudnic** jsou nad středem hloubky a čára se sleduje dozadu i dopředu. Kdyby začínaly daleko před letadlem, některé by narazily do křídla. Stačí spočítat pravou polovinu, let je souměrný.
- **Co je z toho vidět:** samokřídlo má vztlak nahrnutý ke středu, protože zvednuté elevony a zkroucení odlehčují konce. Za to platí větším indukovaným odporem.
- **Rychlost v prohlížeči** od změny k přepsání čísel (130 změn po sobě, jedna v každém snímku). K tomu se přičte čekání na vykreslení snímku, nejvýš 17 ms. Cíl ze SPEC.md je 50 ms.

| Šablona | medián | 95 % | nejvíc | medián s proudnicemi | nejvíc |
|---|---|---|---|---|---|
| Trenér | 26 ms | 34 ms | 41 ms | 29 ms | 45 ms |
| Větroň | 27 ms | 35 ms | 40 ms | 31 ms | 48 ms |
| Akrobat | 27 ms | 35 ms | 43 ms | 31 ms | 46 ms |
| Samokřídlo | 14 ms | 15 ms | 36 ms | 17 ms | 38 ms |

- Letadlo na obrazovce se hýbe hned, na výpočet nečeká. Proudnice se počítají, jen když jsou zapnuté.

## 2026-12-22: posuvníky pro úhel náběhu a kormidla

Přání po fázi 2: nastavit úhel náběhu a hýbat kormidly, když je zapnuté proudění.

**Princip.** Vychýlené kormidlo je střední čára zlomená v ose otáčení. Panely za osou se natočí o výchylku δ a v podmínce nulového průtoku přibude jen jeden člen:

```
Σⱼ Aᵢⱼ Γⱼ = -V∞ · nᵢ - V · sin δ · (podíl panelu i za osou)
```

Matice A zůstává, takže není potřeba nový výpočet od začátku. V XFLR5 se na totéž připravuje zvláštní profil pro každou výchylku. Teorie tenkého profilu (Glauert) pro klapku 25 % hloubky dává 61 % účinku, jaký by mělo natočení celého profilu.

- **Letadlo je držené jako v aerodynamickém tunelu.** Rychlost zůstává z vyváženého letu, takže vztlak nemusí být roven tíze a momenty ukazují, kam by se letadlo po puštění otočilo. Úhel náběhu se měří k trupu, křídlo má navíc své nastavení.
- **Pod posuvníky je vztlak jako násobek tíhy**, klopivý a klonivý moment. V grafu je čárkovaně křídlo ve vyváženém letu, takže je rozdíl hned vidět.
- **Reference pro kormidla.** AeroSandbox ve VLM kormidla potichu ignoruje a vrací nuly. Dostal proto profil ohnutý v ose otáčení. S kosinovým dělením hloubky se jeho výsledek ustaluje pomalu, protože osa otáčení nepadne na hranu panelu. S rovnoměrným dělením na násobek čtyř ano a chyba klesá jako 1/n. Po extrapolaci sedí vztlak klapky na 0,7 %, moment na 0,8 % a křidélka na 0,2 %.
- **S křidélky není proudění souměrné**, proudnice se proto sledují na obou polovinách.
- **Meze.** Polára patří profilu bez výchylky. Skutečná klapka dolů zvedne nejvyšší vztlak profilu a zmenší úhel, při kterém se proud odtrhne. Model obojí vynechává, takže podíl přetaženého křídla je s velkou výchylkou jen hrubý. Od zhruba 15° se proud odtrhává i na samotném kormidle a skutečný účinek je menší. Aplikace to píše přímo pod posuvníky.
- **Rychlost:** 61 změn každého posuvníku na každé šabloně, medián 22 až 35 ms, 95 % do 43 ms, ojediněle až 57 ms. Nejpomalejší jsou křidélka, protože se sleduje dvakrát víc proudnic.

## Stabilita za letu: princip

Podklad pro fázi 3. Vychází z knihy Etkin a Reid, Dynamics of Flight. Stejný postup má i XFLR5.

**1. Vyvážený let.** Úhel náběhu a výškovka, při kterých je vztlak roven tíze a klopivý moment nula. To už umí editor.

**2. Pohybové rovnice.** Letadlo je tuhé těleso, osy jsou spojené s letadlem (x dopředu, z dolů) a gravitace se rozkládá podle sklonu θ a náklonu φ:

```
m(u̇ + qw - rv) = X - mg sinθ
m(v̇ + ru - pw) = Y + mg cosθ sinφ
m(ẇ + pv - qu) = Z + mg cosθ cosφ
Ixx ṗ - Ixz ṙ + (Izz - Iyy) qr - Ixz pq        = L
Iyy q̇ + (Ixx - Izz) pr + Ixz (p² - r²)         = M
Izz ṙ - Ixz ṗ + (Iyy - Ixx) pq + Ixz qr        = N
φ̇ = p + tanθ (q sinφ + r cosφ)
θ̇ = q cosφ - r sinφ
```

Síly a momenty dává VLM přes derivace podle α, β, p, q a r. Tah je konstantní a v ustáleném letu roven odporu.

**3. Linearizace.** Pro malou odchylku x od vyváženého letu stačí první derivace pravé strany: `ẋ = A x`. U souměrného letadla se A rozpadne na dvě nezávislé matice 4 × 4: podélnou (u, w, q, θ) a stranovou (v, p, r, φ).

**4. Vlastní čísla.** Řešení má tvar `x = v · e^(λt)`. Po dosazení `A v = λ v`, takže λ jsou kořeny `det(A - λI) = 0`, tedy polynomu čtvrtého stupně. Každý kořen nebo dvojice komplexně sdružených kořenů je jeden pohyb. Pro λ = σ ± iω:

```
perioda = 2π/ω     tlumení ζ = -σ/|λ|     polovina (dvojnásobek) za ln2/|σ|
```

Vlastní vektor v říká, v jakém poměru a pořadí se mění rychlost, úhly a otáčení. Přímo z něj bude animace.

**5. Ruční odhady pro kontrolu:**

| Pohyb | Co ho řídí | Odhad |
|---|---|---|
| Krátká kývavá | zásoba stability je pružina, tlumí ocas a křídlo | ω² ≈ -(Mα + Mq·Zα/V) |
| Fugoida | výměna rychlosti za výšku | perioda ≈ π√2·V/g, ζ ≈ 1/(√2·L/D) |
| Klonění | křídlo brzdí samo sebe | λ ≈ Lp |
| Holandský krok | svislá plocha je korouhev | ω² ≈ Nβ |
| Spirála | vzepětí proti svislé ploše | stabilní, když Clβ·Cnr > Clr·Cnβ |

### Zkouška na prototypu

Letadlo ze SPEC.md, V = 13 m/s, součinitel odporu bez indukované části odhadnutý na 0,035:

| Pohyb | SPEC.md (pásový model) | prototyp z derivací VLM |
|---|---|---|
| Krátká kývavá | 0,7 s, silně tlumená | 0,85 s, tlumení 0,84 |
| Fugoida | 10 s, tlumení 0,2 | 10,2 s, tlumení 0,14 |
| Holandský krok | 0,9 s, tlumení 0,2 | 0,89 s, tlumení 0,20 |
| Klonění | polovina za 0,02 s | polovina za 0,028 s |
| Spirála | dvojnásobek za 25 s | dvojnásobek za 15 s |

- **Slepá ulička:** nejdřív jsem nechal výškovku na nule a letadlo nebylo vyvážené (Cm = 0,14). Fugoida pak vyšla 4,5 s místo 10 s. Nenulový moment totiž roste s rychlostí a chová se jako další pružina. Vyvážení je podmínka, ne formalita.
- **Fugoida je delší než učebnicových 5,9 s.** Lanchesterův odhad předpokládá, že se úhel náběhu nemění. Malé letadlo s malou zásobou stability ho mění. Vychází to z poměru zásoby stability a zásoby při manévru, `T ≈ π√2·V/g · √((SM + D)/SM)`, kde `D = -Cmq·ρSc/(4m)`.
- **Tlumení fugoidy závisí na odporu a tahu.** S odporem 0,02 je 0,09, s 0,05 je 0,19. S tahem, který klesá s rychlostí, 0,21 místo 0,14. Odpor trupu zatím v modelu není, pro fázi 3 je potřeba aspoň odhad.
- **Spirála je nejméně jistá.** Je to malý rozdíl dvou skoro stejných čísel a trup, který v modelu není, mění obě.
- **Vynechané zpoždění úplavu:** ocas cítí změnu sešikmení od křídla až za čas l/V. Model ho má okamžitě. U trenéra by zpoždění zvedlo tlumení krátké kývavé z 0,84 zhruba na 1. Pilot to nepozná, polovina výchylky zmizí tak jako tak do desetiny sekundy.

## 2026-12-22: pohyby letadla a konec fáze 3

Linearizace je číselná (střední diference plných pohybových rovnic), takže nikde není ručně opsaná matice s derivacemi. Stejné rovnice použije let ve fázi 4. Vlastní čísla počítá vlastní kód: charakteristický polynom (Faddějev a Leverrier), kořeny (Durand a Kerner) a vlastní vektory. Celé to trvá asi 0,3 ms.

**Odpor.** Bez něj by fugoida neměla tlumení. Skládá se ze tří částí:

- indukovaný z VLM,
- profilový z polár, pás po pásu,
- trup: tření turbulentní desky (Prandtl a Schlichting) krát tvarový součinitel podle Raymera.

Podvozek a drobnosti v něm nejsou, klouzavost je tedy spíš horní mez. Aplikace to píše jako odhad.

| Šablona | Rychlost | Klouzavost | Krátká kývavá | Fugoida | Klonění | Holandský krok | Spirála |
|---|---|---|---|---|---|---|---|
| Trainer | 9,1 m/s | 14 | 1,05 s, ζ 0,84 | 6,9 s, ζ 0,07 | ½ za 0,03 s | 1,27 s, ζ 0,27 | 2× za 5 s |
| Glider | 7,6 m/s | 18 | 1,63 s, ζ 0,92 | 7,3 s, ζ 0,09 | ½ za 0,03 s | 1,78 s, ζ 0,29 | 2× za 5 s |
| Aerobat | 12,1 m/s | 11 | 0,98 s, ζ 0,82 | 8,8 s, ζ 0,07 | ½ za 0,03 s | 0,86 s, ζ 0,28 | 2× za 5 s |
| Flying wing | 11,2 m/s | 14 | 0,43 s, ζ 0,61 | 5,8 s, ζ 0,03 | ½ za 0,03 s | 1,04 s, ζ 0,15 | 2× za 16 s |

**Letadla, která nemají pět učebnicových pohybů.** Kořeny se pojmenovávají podle toho, co dělají, ne podle pořadí:

- s těžištěm moc vzadu zmizí krátká kývavá i fugoida a objeví se utíkání nosu (Pitch divergence),
- se svislou plochou před těžištěm, nebo bez ní a bez vzepětí, se trenér otočí ocasem dopředu (Yaw divergence). Se vzepětím 4° a bez svislé plochy se jen čím dál víc houpe, trup totiž v modelu není,
- klonění a spirála se můžou spojit do pomalého houpání (Roll swing).

Zkoušel jsem to asi na 2 900 náhodných návrzích.

**Animace.** Pohyb nemá vlastní velikost, ta záleží na poryvu. Výchylka je proto zvolená tak, aby byla vidět, a rychlost přehrávání je vždycky napsaná: klonění běží 30× pomaleji, fugoida 3× rychleji. Dráha je zmenšená, trenér by při fugoidě s výchylkou 12° nastoupal a klesl o dva metry.

### Kontrola

- Boeing 747 z učebnice, viz [validation-modes.md](validation-modes.md). Shoda zhruba do půl procenta, víc nejde, protože derivace jsou v knize zaokrouhlené. Všech pět vlastních čísel jsem ověřil i v [podkladech k přednáškám SDSU](https://marien.sdsu.edu/Class_Materials/stability-and-control-dimen.pdf).
- Ruční odhady z tabulky výš a přímá simulace stejných rovnic, která o vlastních číslech nic neví.
- Součet vlastních čísel je součet diagonály matice A. Ten jde napsat z derivací na dva řádky a u všech šablon sedí zhruba do 0,5 %.

**Slepá ulička:** testy procházely a přesto měly díry. Do kopie kódu jsem schválně vložil devět chyb a čtyři nikdo nechytil. Tři dostaly nový test (vynechané tření, záměna rozpětí za hloubku v zatáčivém momentu, znaménko v rovnici pro náklon). Čtvrtá, vynechaný tah, nebyla chyba: konstantní síla z linearizace vypadne, takže ty řádky byly v kódu zbytečné a jsou pryč.

## Letový model: princip

Podklad pro fázi 4. Derivace z fáze 3 platí jen pro malé výchylky a neumí přetažení. Let má proto vlastní model ze stejné geometrie: letadlo rozřezané na pásy (28 křídlo, 10 vodorovný ocas, 5 svislý) a každý pás si hlídá vlastní úhel náběhu.

**1. Kudy fouká na pás.** Letadlo letí, otáčí se a vítr je na každém místě jiný. Vzduch vůči bodu `r` na letadle:

```
V(r) = vítr(r) - v - ω × (r - r_těžiště)
```

Klonění dolů tedy samo zvětší úhel náběhu klesajícího křídla. Tlumení se nikde nezadává, vyjde.

**2. Co udělají víry.** Každý pás má jednu podkovu s cirkulací Γ, stejně jako ve VLM, jen s jedním panelem po hloubce. Matice N říká, jakou rychlost kolmo na pás k vyrobí pás j:

```
w_k = V · n_k + Σ N_kj Γ_j + Γ_k / (π c_k)
α_k = atan2(w_k, V · t_k)
```

Poslední člen je hlavní trik. Kontrolní bod leží ve 3/4 hloubky a vlastní vázaný vír pásu tam vyrobí právě `-Γ/(πc)`. Když se odečte, zbyde úhel, pod kterým by stejný profil letěl v tunelu, a na ten se dá zeptat poláry. Stejně se už ve fázi 2 porovnává VLM s polárou.

**3. Poláry na všechny úhly.** Do přetažení NeuralFoil, dál model AERODAS (Spera, [NASA/CR-2008-215434](https://ntrs.nasa.gov/api/citations/20090001311/downloads/20090001311.pdf)), který vychází z měření v tunelu při Re 250 000 a štíhlosti 6 až nekonečno, tedy přesně u modelů. Působiště na odtrženém profilu podle Rayleighovy desky: `x = 1/2 - (3/4) cosα / (4 + π sinα)`.

**4. Nová cirkulace** z Kutta a Žukovského, `Γ = V c cl / 2`. Vztlak se ale nezmění hned, vzduch musí profil obtéct:

```
dΓ/dt = (V/c) (Γ_ustálené - Γ)
```

**5. Kormidla.** Vychýlená klapka posune úhel nulového vztlaku o `τδ` (teorie tenkého profilu, stejně jako ve VLM). Skutečná klapka má dvě chyby, které teorie nezná. Změřil jsem je NeuralFoilem na čtyřech profilech s opravdu ohnutou střední čárou. Průměr při Re 250 000:

| Výchylka | 5° | 10° | 15° | 25° |
|---|---|---|---|---|
| Účinek proti 5° | 1 | 0,94 | 0,87 | 0,74 |

Na úbytek s výchylkou sedí `1 / (1 + (δ/46,5°)^1,5)`, na 0,006. (Nejdřív tam byl kvadrát se 42°. Míjel měření o 0,03 a přišel na to až test.) Proti teorii je ale skutečná klapka slabší i při malé výchylce: při Re 250 000 asi o 10 %, při Re 100 000 o 40 %. To model **nemá**. Fáze 3 počítá kormidla ideálně a let má odpovídat jí, takže skutečné malé letadlo bude na páky reagovat líněji. Maximální vztlak se zvedne jen asi o 40 % toho, co slibuje posun, takže zbylých 60 % posune pás blíž k přetažení. Křidélko dolů u pomalého letadla proto opravdu může přetáhnout konec křídla.

**6. Síly.** Vztlak je `ρ Γ × V` se skloněním od indukované rychlosti, z toho vznikne indukovaný odpor. K tomu odpor profilu z poláry, odpor trupu a tah `T = T0 (t² - t V/Vmax)`, kde `t` je plyn (odvození v části Tah podle plynu).

**7. Pohyb.** Plné Newtonovy a Eulerovy rovnice z fáze 3, jen gravitaci místo úhlů otáčí kvaternion. Úhly mají ve svislém letu dělení nulou, kvaternion ne.

**8. Vítr.** Střední vítr roste s výškou logaritmicky, poryvy mají velikost a délku vln podle MIL-F-8785C pro malé výšky ([popis u MathWorks](https://www.mathworks.com/help/aeroblks/drydenwindturbulencemodelcontinuous.html)):

```
σw = 0,1 W20     σu = σv = σw / (0,177 + 0,000823 h)^0,4
Lw = h           Lu = Lv = h / (0,177 + 0,000823 h)^1,2      (h ve stopách)
```

**Co model nemá:** vliv vrtule na ocas, zpoždění úplavu k ocasu, zdánlivou hmotnost vzduchu (u trenéra asi 7 % hmotnosti) a pružnost křídla.

### Chyba, kterou pásový model našel ve VLM

Pásy vyšly s jiným indukovaným odporem než VLM z fáze 1: větroň o 23 %, Aerobat o -18 %, samokřídlo o 57 %. Cirkulace přitom seděly pás po pásu. Chyby byly dvě, každá jinde:

- **VLM: ocas v úplavu křídla.** Daleko za letadlem jsou z úplavu tenké víry. Když ocas leží v rovině křídla, náhodou se strefují do výpočtových bodů ocasu. Odpor Aerobatu pak skákal podle počtu panelů od -0,28 do 0,034, větroň o 20 %. Trenér má ocas níž a testovací letadlo taky, proto to testy nechytily. Teď mají víry cizí plochy jádro velké půl pásu a výsledek se mezi sítěmi mění do 1 %. Výjimka je směrovka na konci křídla: tam úplav pokračuje jako jeden list a jádro by ho roztrhlo.
- **Pásy: šípové křídlo.** Jeden vír po hloubce počítá sešikmení na šípovém křídle špatně. Munkova věta ale říká, že se celkový odpor nezmění, když se pásy posunou ve směru letu. Každý pás proto dostane polovinu sešikmení z dálky, kde na šípu nezáleží. Rozdíl proti VLM je teď do 3 %.

V aplikaci se tím klouzavost změnila jen málo, větroň z 18,3 na 18,5 a Aerobat z 11,3 na 11,7. To bylo štěstí na síť, kterou editor používá.

## 2026-12-22: let

Jádro letu je v `src/core`: `fullPolar.ts` (poláry na všechny úhly), `strips.ts` (pásy a víry), `wind.ts`, `ground.ts` a `flight.ts`, které to skládá do pohybu.

### Pila v přetažení

Každý pás si po přetažení vybral jiné řešení: jeden přetažený, soused ne, další zase ano. Není to chyba programu. Za maximem vztlaku mají rovnice pásů opravdu víc řešení a „pila“ je jedno z nich. Skutečný vzduch to neumí, odtržení se nestřídá po deseti centimetrech.

O přetažení proto rozhoduje úhel průměrovaný přes půl hloubky křídla do stran. Rozdíl pásu od průměru se bere podle ideálního proudění, takže pod přetažením se nemění nic. Řešení je teď jediné, ať se k němu jde odkudkoli. Trenér přetahuje od kořene, větroň uprostřed poloviny.

### Další slepé uličky

- **Let pozpátku.** AERODAS má u 180° skok vztlaku a u 90° taky. Vzorec je určený pro odtrženou desku, ne pro hranu proti proudu. K nule teď klesá plynule.
- **Report NASA si odporuje.** Rovnice 10b dává o 1,35 % větší odpor než tabulka ve stejném reportu (tabulce odpovídá exponent 0,86, v rovnici je 0,90). Nechal jsem rovnici.
- **Tah podle rychlosti vůči zemi.** Proti větru by letadlo zrychlovalo zadarmo. Vrtule zná jen rychlost vzduchu.
- **Vítr zmrzlý v osách letadla.** Během jednoho kroku se točil s letadlem. Vzorky se teď berou v osách země.
- **Aerobat a tlumení kývání.** Fugoida mu i při stejné rychlosti vyšla o 14 % pomalejší než v editoru. S ideálním profilem je rozdíl do 4 %, zbytek je skutečný sklon poláry. Editor ho nemá.

### Vítr

Poryvy jsou součet 48 vln, které stojí ve vzduchu a vítr je nese přes letiště. Letadlo tak potká poryv tím dřív, čím rychleji letí proti němu, a obě poloviny křídla potkají každá jiný. Vlny jsou dvojí: víry kolem svislé osy a stoupavé proudy, do kterých se dole vzduch sbíhá. Díky tomu se vzduch nikde nehromadí (nulová divergence) a letadlo přitom naměří přesně spektra podle normy, odvozená z Drydenova `E(k) = 8σ²L/π · a⁴/(1 + a²)³`, `a = kL`.

Zem poryvy zastaví: ke každému stoupavému proudu se přičte proudění, které ho na zemi vyruší a s výškou slábne jako `exp(-kh)` (Hunt a Graham, 1978).

Dvě zjednodušení. Velikost a délka poryvů platí pro 15 m, takže těsně nad zemí jsou jemnější než podle normy. A skoro polovina energie je ve vlnách přes 300 m, takže „5 m/s“ znamená v krátkém letu třeba 4,4 nebo 5,6.

### Zem

Letadlo se země dotýká patnácti body (příď, břicho, konce křídla a ocasu). Každý je pružina s tlumičem a třením:

```
N = k d + c d'                             k: letadlo na třech bodech klesne o 7 mm
F = -c v / √(1 + (c v / μN)²)              rychle μN (Coulomb), pomalu c v, bez skoku
```

Tlumič na konci křídla musí být slabší, protože tam za bodem stojí jen zlomek hmotnosti. Jinak by výpočet při 480 krocích za sekundu vybuchl. Tření 0,45 je odhad pro trávu.

Náraz přes 5 m/s je havárie, to je pád asi z 1,3 m. Taky odhad.

### Hod

Z 1,8 m, 10° nahoru, rychlostí 1,3násobku pádové nebo skoro rychlostí vodorovného letu, nejvýš 11 m/s. Víc člověk nehodí. Plyn začíná tam, kde letadlo samo stoupá pod úhlem 4° (u šablon 65 až 72 %).

### Kontrola

- [validation-flight.md](validation-flight.md): stejné letadlo spočítané editorem a letem. Na stejné síti se vztlak, boční síla a klonění liší do 1 %, indukovaný odpor do 3 %. Rychlost volného letu se liší o 0,1 až 0,3° výškovky.
- Poloviční krok změní po pěti sekundách s hlubokým přetažením polohu asi o centimetr a natočení nejvýš o 0,4°. S dalším půlením chyba klesá, u natočení asi čtyřikrát.
- Do kopie projektu jsem schválně nasadil 30 chyb (znaménka, chybějící členy, špatné konstanty). Devět jich napoprvé prošlo, testy k nim jsem dopsal.
- Tolerance u účinku kormidel jednou málem povolila (z 0,035 na 0,05), protože test nevycházel. Chyba byla v modelu, viz bod 5 výše.

## 2026-12-22: ovládání, scéna a konec fáze 4

Jádro letu a propojení jsem psal sám. Vítr, zem, ovládání s ukazateli a scénu psali souběžně čtyři agenti proti předem domluveným rozhraním. Jádro proto nic neví o scéně a scéna nic nepočítá.

- **Smyčka běží v hlavním vlákně, ne ve workeru.** Let jde pevným krokem 1/480 s a obrazovka si vezme tolik kroků, kolik uteklo času, nejvýš 0,1 s najednou. Celý snímek i s kreslením stojí asi 4 ms z 16,7. Worker by jen přidal zpoždění pák.
- **Hod do 0,1 s.** Let se staví znovu z návrhu: geometrie, pásy, hmotnosti a scéna dohromady asi 55 ms po prvním spuštění. Limit ve SPEC.md jsou dvě sekundy.
- **Červené pásy** ukazují odtržení pás po pásu, 0 až 1. Na zemi se nekreslí, tam by letadlo leželo celé červené a nic by to neznamenalo. Vrak si nechá barvy z pádu.
- **Pilot stojí na zemi** 5 m vlevo za hodem a pohled se přibližuje s odmocninou vzdálenosti. Bez toho je trenér ve 100 m tečka, s úplným přiblížením by zase nebylo vidět, že odlétá.
- **Pohled zezadu** letí za dráhou, ne za přídí. V přetažení je proto vidět, že nos míří jinam, než kam letadlo padá.
- **Ovladač přebírá řízení, až když se páka pohne.** Vysílač ležící s plynem dole by jinak hned zhasl motor. Skutečný gamepad ani vysílač jsem nezkoušel, jen napodobené. U vysílače si nejsem jistý směrem výškovky, opraví ho jedno znaménko v `transmitterSticks`.
- **Změna počasí za letu** trvá dvě sekundy, skok by letadlo praštil jako zeď.

Zkouška s rukama pryč, plyn jako při hodu, šest různých poryvů, 15 s (přepočítáno po opravě tahu):

| Letadlo | Bez větru | Vítr 2 m/s | Vítr 6 m/s |
|---|---|---|---|
| Trenér (zásoba 18 %) | mírně stoupá | vždy letí, náklon do 33° | čtyřikrát letí, jednou přistane, jednou spadne |
| Trenér, baterka o 12 cm vzad (5 %) | letí | vždy přetáhne a skončí těsně u země | vždy spadne |
| Trenér, baterka o 20 cm vzad (-4 %) | do 8 s spadne | pětkrát spadne, jednou dosedne | do 4 s spadne |

Náklon trenéra ve větru dělá spirála, která se i podle editoru zdvojnásobí za 5 s. Skutečný trenér by na tom byl podobně, bez zásahu taky nevydrží rovně.

## 2026-12-22: tah podle plynu

Martin při ladění: každé letadlo samo stoupá a rovně letí, jen když ho tlačí dolů.

Z části je to správně. Stabilní letadlo drží rychlost, ne výšku, takže se přebytek tahu změní na stoupání, `V · (T - D) / W`. Jenže na vodorovný let stačilo 11 až 17 % plynu a hod začínal na 50 %. SPEC.md říká `T = T0 (1 - V/Vmax)`, to je plný plyn. Menší plyn jsem bral přímo úměrně a to vrtule nedělá.

Tah vrtule s průměrem D při n otáčkách za sekundu je `T = C_T ρ n² D⁴`. Součinitel `C_T` klesá skoro rovně s postupem `J = V / (nD)` a na nule je při `J0`. Když `t` je podíl plných otáček:

```
T = C_T0 ρ n² D⁴ (1 - J/J0)  =  T0 · t² · (1 - V / (t Vmax))  =  T0 (t² - t V/Vmax)
```

Na plný plyn je to vzorec ze SPEC.md. Na poloviční plyn zbyde ve stoje čtvrtina tahu a vrtule přestane táhnout už při poloviční rychlosti. Pod `t = V/Vmax` by brzdila, tah tam zůstává na nule: skutečná vrtule se buď volně točí, nebo sklopí, a to je jiný výpočet.

Plyn na vodorovný let je kladný kořen té rovnice, `t = (r + √(r² + 4 T/T0)) / 2`, `r = V/Vmax`. Šablonám vychází 54 až 62 %, tedy zhruba půl páky jako u skutečných modelů.

Zjednodušení: otáčky beru jako úměrné páce. U elektromotoru to platí jen přibližně, pod zátěží otáčky klesnou.

Trim za letu nebude. SPEC.md ho nechce a Martin rozhodl, že by uživatele spíš mátl, než mu pomohl. Tím je fáze 4 schválená.

## Simulace prvního startu: princip

Podklad pro fázi 5. Skutečný první let má jen jeden pokus a nikdo neví, o kolik je postavené letadlo jiné než výkres. Simulace proto hází stejný návrh stokrát, pokaždé s jinými náhodnými chybami (metoda Monte Carlo). Letí přesně ten letový model, se kterým se létá ve fázi 4.

**1. Chyby.** Každá je náhodné číslo s normálním rozdělením kolem nuly:

| Zdroj | Směrodatná odchylka | Co udělá v modelu |
|---|---|---|
| Poloha těžiště | 4 mm | posune těžiště dopředu nebo dozadu |
| Nastavení ocasu | 0,7° | přičte se k úhlu náběhu všech pásů ocasu, u samokřídla k neutrální poloze elevonů |
| Zkroucení křídla | 0,7° | každá polovina zvlášť, od nuly u kořene po celou chybu na konci |
| Hmotnost | 5 % | vynásobí hmotnost i momenty setrvačnosti |
| Rychlost hodu | 1 m/s | |
| Sklon a náklon hodu | 5° a 6° | |
| Poryvy | 0,8 m/s | pole poryvů z fáze 4 s touto vodorovnou odchylkou, tedy vítr kolem 4 m/s |

Zkroucení má každá polovina vlastní, protože se staví zvlášť. Stejná část změní vztlak, rozdílná letadlo naklání.

**2. Pilot.** Člověk s letadlem dohromady se chová skoro pořád stejně, ať řídí cokoli (McRuer, [crossover model](https://www.mathworks.com/help/aeroblks/crossoverpilotmodel.html)). Otevřená smyčka je kolem své mezní frekvence

```
Y(s) = ω e^(-τs) / s
```

Letadlo na páku odpovídá rychlostí otáčení, samo je tedy skoro `K/s`. Pilotovi stačí tlačit páku úměrně chybě, kterou viděl před chvílí:

```
páka = k (cíl - úhel(t - τ))        ω = k K
```

Fázová zásoba je `90° - ω τ` (v radiánech převedených na stupně), u skutečného letadla ještě o jeho vlastní zpoždění menší. Když ji zpoždění sní, pilot letadlo rozhoupe sám. To je důvod, proč procenta závisí hlavně na pilotovi.

Řídí náklon k nule a příď mírně nad obzor. Zesílení k se naladí jednou na trenérovi a pro všechna letadla zůstává stejné. Skutečný pilot by se citlivému letadlu přizpůsobil, tenhle ne. Úrovně se liší jen zpožděním.

**3. Co je úspěch.** Letadlo je po 10 s ve vzduchu a ani jednou se nedotklo země.

**4. Nejistota.** Z n hodů, kde uspěl podíl p, je interval podle [Wilsona](https://doi.org/10.1214/SS/1009213286), který se chová slušně i u 0 a 100 %:

```
(p + z²/2n ± z √(p(1-p)/n + z²/4n²)) / (1 + z²/n)        z = 1,96 pro 95 %
```

**5. Porovnání.** Dva návrhy hází stejný pilot se stejnými chybami, hod po hodu (společná náhodná čísla). Rozdíl pak nedělá štěstí. Rozhodují jen hody, které dopadly různě: b přežil jen první návrh, c jen druhý. Rozdíl podílů je `(b - c)/n` a jeho rozptyl `(b + c - (b - c)²/n)/n²`. Ke každé ze čtyř možností se přičte půl hodu, jinak by interval u malých počtů lhal (Agresti a Min, 2005).

**6. Pořadí příčin.** Každý zdroj chyb se zapne sám, ostatní jsou nula. Ukáže se, kolik hodů pokazí on jediný.

## 2026-12-22: první start

**Zesílení pilota vyšlo 1**, tedy plná páka na radián chyby, v náklonu i v podélném sklonu. Změřil jsem odezvu trenéra na malou sinusovku na páce a hledal zesílení, které se zpožděním 0,3 s nechá fázovou zásobu 45°. Mezní frekvence je pak 2,1 rad/s. Se zpožděním 0,5 s zbývá asi 21° a s 0,7 s skoro nic.

**Slepá ulička.** Napoprvé vyšlo v náklonu zesílení poloviční. Do sinusovky se totiž míchala spirála, která u trenéra zvolna roste, a čím déle jsem čekal, tím víc výsledek zkreslila. Pomohlo proložit sinusovku spolu s pomalou křivkou třetího stupně a brát menší výchylku.

**Srovnání s prototypem.** Trenér s baterkou posunutou dozadu, 200 hodů na políčko, v závorce čísla ze SPEC.md:

| Statická zásoba | 0,3 s | 0,5 s | 0,7 s |
|---|---|---|---|
| 15 % | 99 (100) | 96 (61) | 92 (0) |
| 10 % | 99 (100) | 97 (64) | 93 (0) |
| 5 % | 100 (100) | 98 (55) | 96 (0) |
| 0 % | 99 (94) | 96 (20) | 67 (0) |
| -5 % | 98 (92) | 83 (6) | 41 (0) |

Směr je stejný: škodí zpoždění a škodí zásoba kolem nuly a pod ní. S pomalejším pilotem jsou ale moje čísla o hodně vyšší. Nejspíš měl pilot v prototypu větší zesílení, ověřit to nemůžu. Na jeho čísla jsem svého pilota neladil, byl by to jen opis. Je to další důvod, proč se nedá věřit samotnému procentu, jen rozdílu mezi návrhy.

**Akrobat s pilotem spadne pokaždé.** Klopí čtyřikrát rychleji než trenér, takže stejné zesílení ho rozkmitá. S polovičními výchylkami ho tentýž pilot srovná do dvou vteřin. SPEC.md chce pro všechna letadla stejného pilota, proto to tak zůstává a aplikace to říká.

**Co z toho plyne pro trenéra.** Bez zásahu pilota sám o sobě srazí zkroucení křídla asi 70 % startů, poryvy 27 % a nastavení ocasu 15 %. Těžiště v rozmezí 4 mm, hmotnost a hod skoro nevadí. S pilotem, i pomalým, nevadí nic. Trenér tedy odpouští, ale rovné křídlo je to první, co se vyplatí zkontrolovat.

**Výkon.** WASM není potřeba:

| | Jeden hod (10 s letu) | 300 hodů |
|---|---|---|
| C, jedno jádro (SPEC.md) | 20 ms | 6 s |
| TypeScript, jedno jádro | 89 ms | 27 s |
| TypeScript, 8 vláken v prohlížeči | 22 ms | 7 s |

Co pomohlo:
- Násobit matici po čtyřech řádcích najednou, skoro dvakrát rychlejší. Úspornější zápis `let [a, b] = [0, 0]` naopak stejnou smyčku zpomalil čtyřikrát.
- Nebrat si v každém kroku nová pole. Všechna vlákna prohlížeče si je berou z jednoho místa a čekala tam na sebe, osm vláken tak bylo pomalejších než čtyři. V Node se to neprojevilo, takže bez měření v prohlížeči bych na to nepřišel.

**Test, který lhal.** Při zkoušce testů zanesenými chybami vypadalo všechno jako chycené. Jenže jeden pomalý test padal na časový limit i na nezměněném kódu a dvě chyby tím zakryl. Zkouška proto teď začíná nezměněnou kopií.

## 2026-12-22: mapa bez konce

Martin si všiml, že střechy domů mají trojúhelník otočený na stranu, a ptal se na hranice mapy. Mapu přepracoval samostatný agent, zatímco vznikala simulace prvního startu.

- **Střechy** měly o jedno otočení navíc. Test teď hlídá, že hřeben je nahoře a okap na zdi, u každého domu.
- **Hranice dřív:** tráva končila 1700 m od středu a kopce byly ploché stěny ve vzdálenosti 1150 a 1600 m, kterými se dalo proletět.
- **Hranice teď nejsou.** Čtverec krajiny 2040 × 2040 m se opakuje do všech stran a posouvá se s kamerou po celých čtvercích, takže to není vidět. Kopce zůstávají pořád asi 2,4 km daleko a od 2600 m všechno schová opar.
- **Letiště je jen jedno.** Kdo odletí o 2 km dál, najde na jeho místě prázdnou louku.
- Fyzika zůstala stejná: rovná zem ve výšce 0, bez nárazů do stromů a domů.

## 2026-12-22: konec fáze 5

Martin fázi 5 schválil. Z jeho připomínek:

- **Počet hodů** je teď na jeden pruh. „Throw 200 more“ a průběh „2852 of 4400“ mátly, protože pruhů je jedenáct.
- **Problikávání drah.** Bílé a červené čáry jsou průhledné a Three.js je řadí podle vzdálenosti jejich středů od kamery. Při otáčení se pořadí prohodilo. Teď je pevné a navrchu je menší skupina.
- **Přepínač drah:** obojí, jen letící, jen spadlé, s počty.
- **Vysvětlení pilotů** přímo v aplikaci a u začátečníka rozdíl proti pokročilému. Liší se jen zpožděním, zbytek plyne z fázové zásoby.

O kolik je začátečník horší, záleží na letadle (200 hodů, stejné chyby):

| | Pokročilý | Začátečník | Rozdíl (95% interval) |
|---|---|---|---|
| Trenér | 99 % | 98 % | -1 (-2 až 1) |
| Větroň | 98 % | 96 % | -2 (-3 až 0) |
| Samokřídlo | 91 % | 55 % | -36 (-42 až -29) |

Akrobata neudrží ani jeden.

## 2026-12-22: Martinovo letadlo z XFLR5, první pohled

Martin dodal tři projekty XFLR5 (`.xfl`) a [zprávu](https://martinsvitek.com/projects/rc-plane/) ke skutečnému letadlu.

**Který soubor platí.** `Letadlo.xfl`: 632 g, těžiště 41 mm, 12 m/s, VLM1 bez tření. V 2° dává CL 0,4065, CL/CD 34,78 a neutrální bod 50,9 mm, přesně jako tabulka 2.2 ve zprávě. `pokus rela mby.xfl` má stejná křídla, ale jednotlivé hmotnosti (jen 392 g). `pokus 2.xfl` je starší, menší letadlo se sedmi variantami klapek a těžištěm 40 % za neutrálním bodem.

**Formát.** `.xfl` je binární výpis z Qt (`QDataStream`, big endian, texty UTF-16, `float` uložený jako osm bajtů). Pořadí polí je ve zdrojáku XFLR5, kód odtud nepřebírám (GPL). Proti XML má navíc výsledky, nastavení analýz, profily i poláry z XFOIL. Zkušební čtečka přečte všechny tři soubory a u každého zbude stejných 908 bajtů na konci (kreslicí profil a rezerva).

**První srovnání**, naše VLM bez tření proti uloženým výsledkům, bez jakéhokoliv ladění:

| | CL v 2° | CDi v 2° | Neutrální bod |
|---|---|---|---|
| Letadlo, XFLR5 | 0,4065 | 0,01169 | 50,9 mm |
| Letadlo, Maiden | 0,4089 | 0,01199 | 50,5 mm |
| pokus 2 bez klapek, XFLR5 | 0,4320 | 0,01240 | 44,4 mm |
| pokus 2 bez klapek, Maiden | 0,4226 | 0,01183 | 43,1 mm |

**Proč měl moment Letadla stálý posun 0,0095 a `pokus 2` ne.** Profily jsou v obou souborech stejné, liší se síť: 13 panelů po hloubce proti 50. XFLR5 klade panely na prohnutou střednici a hrubá síť prohnutí podcení. Ve 2D má NACA 4412 nulový vztlak při -4,15°, s 13 panely vyjde -3,84° a s 50 panely -4,07°. Když tenhle posun dostane i naše křídlo, rozdíl momentu klesne z 0,0095 na 0,0011. My prohnutí počítáme z teorie tenkého profilu, takže sedí na každé síti.

**Zatím nevysvětlené:** sklon vztlakové čáry máme u obou letadel asi o 2 % menší. (Vysvětlené o den později, viz fáze 6.)

**Co z dat plyne pro let:**

- Moment je záporný všude, kde je vztlak kladný. S výškovkou v neutrálu tedy letadlo nemá rovnovážný let a pilot musí trochu přitahovat. Maiden to hlásí taky a chce asi 2,5° výškovky nahoru.
- Uložené výsledky jsou bez tření, takže se z nich nedá číst klouzavost.

**Co v souborech chybí:** stabilitní analýza (T7). V `pokus 2` je založená, ale prázdná. Boční derivace a kmitání proto zatím s XFLR5 srovnat nejde.

## 2026-12-23: fáze 6, důkaz přesnosti

**Import čte přímo `.xfl`**, ne XML ze SPEC.md. Je to soubor, který XFLR5 ukládá tak jako tak, a jsou v něm i výsledky. `src/core/xflr5.ts` čte, `src/core/xflr5Design.ts` převádí a vrací seznam vět o tom, co se změnilo nebo odhadlo. Trup neumí a řekne to.

**Převod na jedno rovné křídlo.** Lomené křídlo se nahradí jedním lichoběžníkem se stejným rozpětím, hloubkou u kořene, plochou a střední polohou čtvrtinové čáry. Neutrální bod tím zůstane, vztlak ne úplně: u křídla se zúženým koncem ubyde 1,4 %. Prandtlova nosná čára (Glauertova řada) dává 1,34 %, takže je to vlastnost tvaru, ne chyba převodu.

**Odkud jsou 2,5 % ve sklonu vztlaku.** Metodu VLM1 jsem napsal znovu (`testdata/horseshoes.ts`). Na síti z projektu dá uložené CL, CDi i Cm na čtyři místa, takže je jisté, co XFLR5 počítá. Pak se dá měnit jedna věc po druhé:

| | Sklon na stupeň |
|---|---|
| XFLR5 | 0,07166 |
| hustší síť s lícujícími pásy, extrapolovaná | 0,07065 |
| navíc víry vedené po prohnutém křídle | 0,06982 |
| Maiden | 0,06983 |

Zhruba půlka je hrubá síť po rozpětí, půlka víry, které v XFLR5 odcházejí z prohnuté plochy rovně dozadu. Indukovaný odpor XFLR5 je nad 5° dokonce pod teoretickým minimem `CL² / (π AR)`.

**Slepá ulička: síť bez lícujících pásů.** Výškovka leží přesně v úplavu křídla. Víry pak míjejí její výpočtové body v náhodné vzdálenosti a neutrální bod skákal mezi 46 a 57 mm. Totéž u nás řeší jádro vírů, a tady se potvrdilo: bez něj sklon kolísá od 0,0704 do 0,0732, s ním je na všech sítích 0,0721 až 0,0722.

**Chyba nalezená u nás: tangens místo sinu.** Vychýlené kormidlo a nastavení plochy vstupovaly do podmínky nulového průtoku jako `tan δ`. Víry ale zůstávají v rovině, takže vadí jen složka větru napříč plochou, `V sin δ`. Při 20° to dělalo 6 % vztlaku klapky, u malých úhlů nic, a proto to derivace neodhalily. Dva nové testy: na cirkulaci nezáleží, jestli se natočí křídlo, kormidlo nebo vítr (na 1e-9), a klapka na 20° sedí na opravdu ohnutou desku do 1 %.

**Kormidla proti XFLR5** máme o 10 až 15 % slabší. První vysvětlení, že XFLR5 klapku opravdu ohýbá, bylo špatně: ohnutí samo vztlak o 1,5 % zmenší. Ve skutečnosti víry z přední části plochy neběží po klapce, ale rovně dozadu mimo ni, a to účinek zvedne o 15 %. S víry po ploše sedí samotná výškovka na 0,2 %. Křidélka máme o 6 % silnější, protože lineární model nevidí mezeru, která se otevře na konci vychýleného křidélka.

**Letadlo bez motoru.** `Letadlo.xfl` má celou hmotnost v jednom bodě. První verze importu z něj udělala letadlo bez vrtule, takže každý hod skončil na zemi. Testy to nechytily, kontrolovaly jen, že let nespadne na chybě. Teď se z bodu vyčlení plochy a motor na přídi, těžiště zůstane, a test chce, aby letadlo deset sekund letělo.

**První start tohohle letadla nic neříká.** Klopí na stejnou výchylku pětkrát rychleji než trenér a pilot naladěný na trenéra ho rozkmitá, stejně jako akrobata. S menšími křidélky vyskočí zkušený pilot z 0 na 53 %. Skutečné letadlo létalo.

**Co srovnat nejde:** boční derivace a kmitání, v projektech chybí stabilitní analýza.

**Ohlas:** fáze schválená. S výškovkou 6° nahoru se dá s importovaným letadlem létat docela dobře i rukama Martina, takže nulová procenta v prvním startu jsou opravdu věc pilota, ne letadla.

## 2026-12-23: fáze 7, vydání

**Tři směry vzhledu k výběru**, přepínají se v aplikaci přes `?look=`:

- **Drawing:** bílý list s rámem, dvě tloušťky čar, kóty a rohové razítko.
- **Blueprint:** modrák, bílé čáry a průhledné letadlo, takže jsou vidět serva a baterka uvnitř.
- **Report:** zpráva ve stylu NACA, patkové písmo, tabulky s vodicími tečkami a číslované obrázky.

Barvy, písma a tloušťky čar jsou v CSS proměnných a 3D editor i grafy si je čtou odtamtud (`src/look.ts`). Krajina v letu barvy vzhledu nemá, má vypadat jako venku. Barvy v grafech a proudnicích prošly kontrolou kontrastu a barvosleposti pro každý podklad zvlášť.

**Ohlas:** nejlepší je zatím dosavadní vzhled (Now). Přibyla k němu tmavá verze, `?look=dark`, stejná až na barvy. Letadlo v ní má světlé čáry na tmavém potahu, protože tmavé obrysy by na tmavém podkladu zmizely. Ostatní směry zůstávají na liště, dokud se nerozhodne.

**Rozhodnutí:** zůstává dosavadní vzhled ve světlé a tmavé verzi, ostatní směry jsou pryč. Barvy jsou jen ve `style.css`, zvlášť pro světlý a tmavý režim. `src/theme.ts` vybere režim podle systému, dokud si ho člověk nepřepne sám. Když přepne zpátky na to, co má systém, volba se smaže a aplikace zase poslouchá systém. 3D editor a grafy styly samy nesledují, takže se při změně přebarví.

**Odkaz na návrh:** celý návrh je zabalený v adrese (JSON, deflate, base64url), 800 až 1000 znaků. Je až za `#`, a tu část prohlížeč na server neposílá. Bez serveru to jde jen takhle, zato odkaz nemůže vypršet.

- Odkaz může napsat kdokoliv, takže návrh z něj prochází stejnou kontrolou jako soubor. Krátký odkaz by šel rozbalit na gigabajty, proto má rozbalená data strop.
- Otevření je krok v historii: Undo vrátí vlastní letadlo. Jinak by cizí odkaz přepsal rozdělanou práci.
- Po otevření adresa zmizí, jinak by obnovení stránky zahodilo další úpravy.

**Let na telefonu:** dvě páky, mód 2, stejně jako na vysílači.

- Páka nemá pevné místo, objeví se pod prstem. Na skle není hrana, podle které by se palec vrátil na střed, takže pevnou páku člověk po chvíli mine.
- Plyn drží polohu i po zvednutí prstu, ostatní se vrátí na střed. Směrovka má uprostřed mrtvou zónu, jinak by ji každé přidání plynu vychýlilo.
- Hod i pokračování po pauze čekají, až se prst dotkne páky. Tlačítko a páky naráz držet nejde a letadlo by první vteřinu letělo samo.
- Řídí to zařízení, které se pohnulo naposled: prst, klávesnice nebo gamepad. Při předání plyn neskočí.

**Návrh na telefonu:** výsledky jsou hned pod letadlem a rozměry až za nimi. Úchyty ve 3D tam nejsou, prst by je chytal omylem při otáčení. Rozměry jdou měnit v panelu.

**Ukázka pro nového člověka:** trenér s baterkou o 170 mm vzadu. Spadne, baterka se posune dopředu a stejné letadlo letí. Dál se jde tím, co člověk udělá, ne tlačítkem „další“. Nabídne se jen tomu, kdo nemá vlastní rozdělaný návrh, jinak je pod tlačítkem Tour.

Těch 170 mm je z výpočtu. Doba letu bez zásahu do pák, bezvětří a pět různých větrů 2 m/s:

| Baterka vzad | Statická zásoba | Bezvětří | Vítr |
|---|---|---|---|
| 0 mm | 18,1 % | přes 15 s | přes 15 s |
| 150 mm | 1,2 % | přes 15 s | 3,4 až 4,0 s |
| 170 mm | -1,0 % | 7,2 s | 3,1 až 3,3 s |
| 190 mm | -3,3 % | 3,4 s | 3,0 až 3,4 s |

Při 170 mm je letadlo opravdu nestabilní a jediná rada je posunout baterku. Že první spadne a opravené letí ve stejném větru dál, hlídá test, aby ukázka netvrdila něco, co model nedělá.

**Build** má relativní cesty (`--base=./`), takže běží z libovolné složky webu. Vyzkoušeno z `projects/maiden/`.

## 2026-12-23: fáze 8, výstupy

Domluveno nad rámec SPEC.md. Důvod: ruční hledání `.dat` souborů a skládání křídla v CADu zabere hodně času a s výsledkem se špatně pracuje.

**Křivky podle úhlu náběhu.** Letadlo se drží v jednom úhlu za druhým jako v tunelu, výškovka v neutrálu, rychlost ustáleného letu. Vztlak a moment jsou z řešiče srovnaného s polárou profilu, `CD = CDi + tření`, kde `CDi` je z Trefftzovy roviny a tření z polár po pásech plus trup jako deska. Křivka končí tam, kde se odtrhne první pás, dál by model hádal.

**Chyba nalezená srovnáním dvou modelů:** tření v editoru se četlo z poláry v úhlu ideálního profilu, bez posunu, o který se řešič srovnal se skutečným. Při -6° měl trenér `CD` 0,0639 proti 0,0430 v letovém modelu. Teď mají oba 0,0430. Klouzavost v editoru se hnula málo, nejvíc u akrobata z 11,65 na 11,82.

**Tělesa místo trojúhelníků.** Profil je kubická B-spline přes body (dostředivé parametry, průměrované uzly, Piegl a Tiller, The NURBS Book, kap. 9). Kořen a konec spojuje přímková plocha, přesně jako v řešiči. NACA 0009 a 0012 sedí na rovnici z TR 460 do 0,0001 hloubky. Těleso je hraniční: stěny sdílejí hrany a každá hrana patří právě dvěma stěnám, jinak se zápis zastaví.

- **STEP je hlavní**, protože nese skutečné plochy a hrany, které jde v CADu vybrat a upravit. STL jsou jen trojúhelníky pro tisk. Zkroucenou plochu trochu zjednoduší, u 5° nejvýš asi o 0,1 mm.
- **Kormidla jsou vlastní tělesa** v jednom souboru. Křídlo bez křidélek je pak jen skryté těleso.
- **Mezera** je stálá část hloubky, aby zůstala rovná i na zúženém křídle, takže zadané číslo je její nejmenší šířka.
- **Odtoková hrana** má nejmenší tloušťku, ostrá se nedá vytisknout. Tloušťka přibývá plynule od nosu, takže profil nemá zlom.
- Trup v exportu není, v aplikaci je to jen hrubý tvar pro oko.

**Kontrola:** STEP čte v testech druhý program napsaný jen podle popisu formátu. Hlídá, že hrany leží na obou sousedních stěnách, navazují a stěny míří ven. STL prošlo Blenderem: správný počet dílů, žádná otevřená hrana, objem stejný na setinu cm³. Skutečný CAD STEP otevřel taky (vyzkoušel Martin): plochy jsou hladké a kormidla samostatná.

**List návrhu** je obyčejná stránka v milimetrech a PDF z ní udělá tisk v prohlížeči, takže není potřeba knihovna. Měřítko se bere z běžné řady (1:10, 1:12,5, 1:20), aby šlo na papíře měřit pravítkem. Všechny čtyři šablony vyšly z Chromu na jednu A4. S hodně díly přeteče na druhou, radši než aby něco zmizelo.

**Ohlas:** export i list fungují, menu exportu ale bylo matoucí a text pod listem moc poučoval.

- Vedle voleb je teď živý náhled. Kreslí přímo trojúhelníky, které jdou do souboru, ne kopii návrhu, takže nemůže ukazovat něco jiného, než se uloží. Kormidla mají vlastní barvu. Přepočet trvá asi 4 ms, takže běží při každé změně.
- Milimetrová mezera není na celém křídle vidět. Když se její číslo upravuje, náhled zajede k vnějšímu konci křidélka, u odtokové hrany ke konci křídla.
- Pod listem zůstaly rady k návrhu bez zdůvodnění a jedna řádka, při jaké rychlosti grafy platí a že trup v modelu není.

## 2026-12-23: příprava na vydání

- **Model:** zdarma, open source, bez účtů a bez placených funkcí. Paywall v aplikaci, která celá běží v prohlížeči, jde obejít, a účty by chtěly server.
- **Licence AGPL-3.0:** kdo zveřejní upravenou verzi, i jen jako web, musí zveřejnit i její kód. Proto je v aplikaci odkaz na zdrojový kód.
- **Cizí části:** Three.js a uPlot (MIT) chtějí svůj text licence u každé kopie, build ho zapisuje do `third-party-licenses.md`. Souřadnice profilů jsou z databáze UIUC, ta u nich žádnou licenci neuvádí, takže je uvedený zdroj. Z XFLR5 je převzatý jen popis formátu, ne kód.
- **Nasazení:** GitHub po každém nahrání do `main` pustí testy a build a na stránky pošle jen verzi, která prošla. V soukromém repu se stránky přeskočí.
- **Prohlížeče:** jeden zkušební průchod celou aplikací (výpočet, proudění, grafy, export, list, let, první start, odkaz) běží bez chyby v Chromu 159 i Safari 26.6. Firefox a skutečný telefon zatím ne.
- **První nasazení spadlo na čase, ne na výsledku:** test s 24 zkušebními hody trval na GitHubu jednou 4,7 s a podruhé 6,2 s, výchozí limit Vitestu je 5 s. Limit je teď 30 s a hlídá jen zaseknutý test.

## 2026-12-23: verze 1.0 je venku

Aplikace běží na https://svitek0.github.io/maiden/. Stejný zkušební průchod jako před vydáním prošel na živé adrese v Chromu bez chyby, navíc kopírování odkazu přes https a let prstem v mobilní šířce 390 px. Martin vyzkoušel Firefox a dotyk na tabletu, obojí v pořádku. Skutečný telefon zatím nikdo nezkusil.

Podpora jde přes Buy Me a Coffee, odkaz je v aplikaci dole v levém panelu. Jsou to dary, nic se za ně neodemyká.

## 2026-12-23: z Maiden je Wingmesh

Název Maiden má u letadel skoro každý druhý a volné domény s ním byly drahé nebo dlouhé. Wingmesh se snadno říká, nemá druhý význam a síť na křídle je přesně to, z čeho řešič počítá. Ochranné známky nikdo neprověřoval.

- Starší zápisy v tomhle souboru nechávají původní název, jsou to záznamy z té doby. SPEC.md taky, Maiden je v něm uvedený jako pracovní název.
- Soubory a odkazy uložené jako `maiden-design` se otevřou dál. Nové se ukládají jako `wingmesh-design`, stará verze aplikace je tedy neotevře.
- Tabulky v `docs/validation-*.md` a data pro obrazovku Validation se vygenerovaly znovu a liší se jen názvem, čísla zůstala.
- **Logo:** kruh rozdělený profilem, dole země, nahoře obloha, skoro jako umělý horizont. Tvar profilu i čára, která kruh dělí, jsou spočítané: ideální proudění kolem Kármánova-Trefftzova profilu a proudnice, která končí na náběžné hraně. Opačné barvy (oranžová nahoře) připomínaly Pepsi. Podobné logo hledání na webu nenašlo, podle obrázku se ale nehledalo.
- **Kde logo je:** `src/logo.svg` používá lišta i ikonka v prohlížeči. Kdo ho bude měnit, ať předělá i `public/icon.png` (plocha telefonu), `docs/images/logo.png`, `public/share.jpg` a obrázky do README. Ve finále byla i žebra křídla za sebou a křídlo se sítí, logo tedy není navždy.

**Doména:** wingmesh.app je koupená u Cloudflare, stránky zůstávají na GitHubu. DNS má dva záznamy CNAME na `svitek0.github.io`, pro kořen a pro `www`, oba bez proxy od Cloudflare, aby si GitHub mohl vydat vlastní certifikát. Koncovka `.app` funguje v prohlížečích jen přes HTTPS, takže bez certifikátu se web neotevře. Stará adresa na `svitek0.github.io/wingmesh` přesměrovává.

**Skutečný telefon:** Martin appku na `wingmesh.app` vyzkoušel, funguje dobře a ovládá se intuitivně.

## Výpočet profilu: princip

Fáze 9. Zdroje: M. Drela, *XFOIL: An Analysis and Design System for Low Reynolds Number Airfoils* (1989) a K. Fidkowski, *A Coupled Inviscid-Viscous Airfoil Analysis Solver, Revisited* ([mfoil](https://websites.umich.edu/~kfid/codes.html)). Rovnice jsou z článků, kód je vlastní.

**Myšlenka.** Vzduch se dělí na dvě části. Daleko od povrchu tření nehraje roli a stačí víry a zdroje na obrysu. U povrchu je tenká zabržděná vrstva. Ta vnější proud kousek odtlačí, profil se tedy pro vnější proud tváří tlustší. A vnější proud naopak určuje, jestli vrstva zrychluje, nebo se zastaví a odtrhne. Jedno závisí na druhém, proto se obojí řeší naráz.

**1. Vnější proud.** Obrys je z rovných panelů, v uzlech je vířivost γ, mezi nimi lineární. Pod povrchem vzduch stojí, takže γ je přímo rychlost na povrchu. Neznámé γ určí podmínka, že panelem nic neteče:

```
Σ_j γ_j · (tok od víru j panelem i) + Σ_k σ_k · (tok od zdroje k panelem i) + (tok od volného proudu panelem i) = 0
γ_1 + γ_N = 0                                     Kuttova podmínka na odtokové hraně
```

XFOIL píše místo toku proudovou funkci ψ, stejnou ve všech uzlech. Tok panelem je rozdíl ψ na jeho koncích, je to tedy totéž, jen odpadne neznámá konstanta a potíž se skokem ψ za zdrojem.

**2. Vrstva u povrchu.** Neřeší se její profil, jen tři čísla v každém místě: tloušťka ztráty hybnosti θ, pošinovací tloušťka δ* (o kolik se odtlačí vnější proud) a míra turbulence. Tvar popisuje H = δ*/θ. Kolem 2,6 je klidná laminární vrstva na desce, 1,4 zdravá turbulentní, nad 4 laminární odtržená.

```
hybnost:     dθ/dξ = cf/2 - (2 + H) θ/u · du/dξ
energie:     θ dH*/dξ = 2 cD - H* cf/2 - H* (1 - H) θ/u · du/dξ
laminární:   dn/dξ = f(H, Re_θ)/θ                  zesílení vln, v n = Ncrit přechod do turbulence
turbulentní: δ/√cτ · d√cτ/dξ ~ √cτ,eq - √cτ          turbulence se přizpůsobuje se zpožděním
```

Tření cf, disipace cD a energie H* jsou funkce H a Re_θ, změřené a sepsané v obou článcích. Právě tahle zpožděná turbulence a zesílení vln dovolují spočítat laminární bublinu: vrstva se odtrhne, přejde do turbulence a znovu přilne.

**3. Spojení.** Odtlačení je zdroj na povrchu, σ = d(u δ*)/dξ. Rychlost v každém místě pak závisí na vrstvě všude jinde:

```
u_i = u_i(bez tření) + Σ_j D_ij · (u_j δ*_j)
```

Rovnice vrstvy a tahle se řeší naráz Newtonovou metodou. Samotná vrstva s danou rychlostí by v místě odtržení řešení neměla (Goldsteinova singularita), spolu s vnějším proudem ho má.

**4. Odpor** se čte z úplavu, ne z povrchu, protože součet velkých tlaků dopředu a dozadu by byl nepřesný. Squire a Young: `cd = 2 θ_konec · u_konec^((5 + H)/2)`.

**Nestlačitelně.** RC modely létají pod Mach 0,1, rozdíl je menší než půl procenta. XFOIL v projektu počítal s Mach 0,03.

### Tolerance

Napsané 2026-12-24 dřív, než existoval první výsledek.

| Kontrola | Dovolený rozdíl |
|---|---|
| Žukovského profil bez tření, přesné řešení | vztlak 0,5 %, tlak 0,02 mimo odtokovou hranu |
| Blasiova deska: θ, H, cf | 1 % |
| XFOIL z `letadlo.xfl`, NACA 0012 a 4412, Re 104 000, Ncrit 5, úhly -4 až 8° | cl 0,02, cd 5 %, cm 0,005, přechod 0,02 hloubky |
| totéž od 9° do posledního bodu | cl 0,05, cd 10 % |
| NeuralFoil, 15 profilů, Re 100 000 až 500 000, úhly -2 až 6° | medián cl 0,03 a cd 5 % |
| dvakrát jemnější panely | cl 1 %, cd 2 % |

NeuralFoil je neuronová síť naučená na XFOILu, takže proti němu stačí medián. Když některý bod nevyjde, patří do seznamu slabých míst, tolerance se nemění.

## 2026-12-24: fáze 9, vlastní výpočet profilů

**Co vyšlo.** Proti XFOILu z projektu `letadlo.xfl` se pod odtržením liší cl nejvýš o 0,002 a cd o 0,2 %. Za odtržením o 0,042 a 9,7 %, obojí těsně v toleranci. Tabulky: [validation-airfoil.md](validation-airfoil.md) a [validation-neuralfoil.md](validation-neuralfoil.md). Žádná tolerance se neměnila.

### Slepé uličky

- **Newton skákal kolem přechodu.** Asi 8 % úhlů nemělo řešení. Zkoušel jsem tlumit krok, nepomohlo. Příčina: velikost vln v místě přechodu má jako funkce polohy tvar pily, jeden zub na panel. Newton skákal mezi dvěma zuby pořád dokola. Teď se v takovém případě přechod podrží na místě (pak Newton doběhne asi ve 4 krocích) a jeho poloha se hledá půlením.
- **Skok na jiný úhel.** U odtržení skok ze 4° na 15° často řešení nenašel, i když existuje, a hledání trvalo přes 3 s. Po stupních to trvá půl sekundy a vyjde totéž co v poláře.
- **Ostrá odtoková hrana.** Na ní se obě strany potkají a jedna rovnice tam chybí. Rychlost dopočítaná ze sousedních panelů dala skoro singulární soustavu a hodně profilů nemělo řešení. Pomohla podmínka XFOILu: těsně uvnitř hrany vzduch stojí. Zdroje z mezní vrstvy se do ní musí započítat taky. Po obou opravách vyšlo 1371 z 1380 úhlů.
- **Rychlejší soustava rovnic.** LU rozklad po čtyřech sloupcích naráz je 1,8krát rychlejší. První verze při prohazování řádků míchala hotové a rozdělané řádky a dávala špatné výsledky. Nová se od původní liší o 1e-13.

### Slabá místa

- **Deska.** Schubauer a Skramstad naměřili přechod v klidném vzduchu při Re 2,8 až 3,9 milionu. Přesná Blasiova vrstva s naší rovnicí vln to splní, celý řešič dá 4,0. Vzorec pro tření je totiž u desky o 3 % níž než přesná hodnota. Vzorec je z článku, tak zůstal.
- **Clark Y při 0° a Re 100 000.** S dvakrát jemnějšími panely se cl změní o 1,5 %, dovolené je 1 %. Vrstva se tam odtrhne a přilne až těsně před hranou.
- **Časný přechod při 6° a Re 500 000** (E387, E186). Odpor je až o polovinu větší než v NeuralFoilu. XFOIL na tyhle body nemáme, nevím tedy, kdo je blíž.
- **Za odtržením** je to jen odhad, stejně jako v XFOILu. Obrazovka to píše přímo u čísel.

### Vlastní profil na letadle

- Uloží se jako 41 bodů na každé straně a tabulka cl, cd, cm pro 10 Reynoldsových čísel a 41 úhlů, stejná jako u profilů z NeuralFoilu. Zbytek aplikace tedy nepozná rozdíl. Návrh povyroste asi o 10 kB a odkaz na 5 600 znaků. Staré soubory a odkazy se čtou dál.
- Díry v tabulce se doplní ze sousedních úhlů. Za posledním řešením se polára během 6° přelije do modelu AERODAS, který drží let po odtržení.
- Celá tabulka trvá 6 až 8 s, počítá se v několika vláknech od Reynoldsova čísla, na kterém křídlo letí.
- **Změna tvaru:** profil se rozloží na střední čáru a tloušťku. Každá se natáhne na výšku a posune po hloubce zvlášť, takže zůstane povaha původního profilu.
- **Úhel odtržení** se od NeuralFoilu liší nejvýš o stupeň (NACA 2412, Clark Y a MH45, Re 100 000).

### Profily podruhé: dílna místo kalkulačky

První verze obrazovky uměla upravit jeden profil a poslat ho na křídlo. Martin čekal seznam jako v XFLR5: udělám profil, zůstane mi, vyberu si ho kdekoliv. Přestavěno ještě tentýž den.

- **Seznam vlastních profilů** je v prohlížeči (`src/ui/foilLibrary.ts`) a ukládá se sám po každé změně. Hotové profily se nemění, první úprava udělá kopii. Poláry se dopočítají na pozadí a letadlo, které profil používá, si novou verzi vezme samo. Návrh dál nese celý profil v sobě, takže soubor i odkaz fungují i na cizím počítači.
- **Body na povrchu.** Tažení přičte k jedné straně hladký hrbol, kubický B-spline přes `s = √x`:

```
z(x) = z_před(x) + Δ · B(n s - k) / B(0)        n = počet bodů + 1, k = číslo bodu
```

  Povrch tak nemá zlom ani ve sklonu, ani v křivosti, a dál než dva body se nic nemění. Odmocnina drží kulatý nos: u něj roste výška jako √x. Převrácené hrboly za oběma konci drží nos a odtokovou hranu na místě. Klasické řídicí body mimo povrch (jako XFLR5) by hotový profil musely nejdřív nahradit přibližnou křivkou a už to by ho změnilo.
- **NACA se čtyřmi a pěti číslicemi** ze vzorců v NASA TM X-3284. Kontrola: střední čára a tloušťka proti XFLR5 na 0,002 % hloubky, výšky 4412 proti tabulce v Abbott a von Doenhoff na 0,02 %, návrhový vztlak pěticiferných z teorie tenkého profilu.
- **XFOIL a XFLR5 mají NACA 4412 trochu jinou než NACA.** Přidávají tloušťku kolmo k tětivě, předloha kolmo ke střední čáře. Obrysy se liší až o 0,2 % hloubky, nejvíc u nosu. My se držíme předlohy.
- **Profily ze seznamu jsou pootočené.** AeroSandbox vede tětivu z nejpřednějšího bodu, NACA od začátku střední čáry. U 4412 je to 0,16° a 0,017 v cl při stejném úhlu. Není to chyba, jen jiná nula úhlu.
- **Oprava:** profil s nosem víc než 0,4 % nad osou se při čtení souboru zbytečně natočil. NACA 23012 pak měla prohnutí 1,5 % místo 1,84 %. Hranice je teď 1 %.
- **Zkroucený profil** nemusí mít při malém Reynoldsově čísle žádné ustálené řešení. Půjčí si poláru sousedního Re a obrazovka to řekne. Přesná pravidla jsou o kapitolu níž.
- Letadlo létá vždycky s polárami pro klidný vzduch (Ncrit 9), stejně jako u profilů z tabulky. Jiný vzduch je na obrazovce jen na prohlížení.

### Profily potřetí: proč nešly na letadlo a tlačítko Save

Martin vytáhl bod tak vysoko, že zmizel z kresby a nešel vrátit. A některé profily se nedaly dát na křídlo, aniž by aplikace řekla proč. Oboje byla chyba aplikace, ne jen divoký tvar.

**Většina odmítnutí byla slabost mého řešiče.** NACA 4412 s jedním bodem posunutým o 2 až 4 % hloubky často neměla řešení na žádném úhlu, i když NeuralFoil si byl jistý. Newtonova metoda potřebuje dobrý začátek. Můj první odhad byla vrstva laminární tak dlouho, jak to jde. Za hrbolem se taková vrstva odtrhne a Newton se ztratí. Přibyly tři záchrany, zkouší se v tomhle pořadí:

1. **Přechod u nosu.** Turbulentní vrstva drží na povrchu líp. Přechod se dá na 5 % cesty od bodu, kde vzduch stojí, a hledání ho posune na správné místo.
2. **Rozjezd.** Spočítá se let poloviční rychlostí a v osmi krocích se zrychlí. V pomalém vzduchu se vrstva tlustého profilu odtrhne a nevrátí, a to se najde snadno. Někde cestou se zavře do bubliny a tam bez skoro stejného předchozího řešení nejde najít nic. Tohle chybělo i obyčejným NACA 6418, 6421, 6424 nebo 9412 při Re 80 000.
3. **Ohýbání.** Začne se hladkým příbuzným profilu (první čtyři vlny sinusové řady přes úhel na kružnici) a po krocích se ohne do skutečného tvaru.

| Kolik se našlo od nuly | dřív | teď |
| --- | --- | --- |
| 768 případů, 192 posunutých tvarů, jen záchrana 1 | 375 | 581 |
| z toho kde si je NeuralFoil jistý (570) | 349 | 506 |
| 106 případů, tlusté NACA a posunutá 4412, Re 80 až 200 tisíc | 41 (jen 1) | 84 (všechny tři) |

Když řešení najdou dvě cesty, je to totéž řešení, cl se liší nejvýš o tisíciny. Srovnání s XFOILem se nezměnilo ani o číslici.

**Kde řešení opravdu není.** U tlustých profilů kolem Re 80 000 zůstávají díry po jednom úhlu. Bublina má dva stavy a při posunu přechodu mezi nimi přeskočí. Mezi nimi nic ustáleného není. Hledání se k přeskoku blížilo po miliontinách a trvalo to věčnost. Úspěšné hledání selže cestou nejvýš třikrát, takže po šesti marných pokusech se teď vzdá.

**Slepé uličky.** Vzdát se hned při přeskoku: o třetinu rychlejší, ale ve 3 z 12 polár zmizel jeden úhel. Zahozeno. Vracet se k nosu čtyřikrát (5, 10, 20, 40 %) najde totéž co jednou.

**Kdy profil smí na letadlo.** Dřív stačilo pět úhlů kdekoliv na jediném Reynoldsově čísle a zbytek se z nich okopíroval. Uložila se tak i bouda s odporem 0,17, spočítaná jen při Re 100 000. Teď musí mít poláru aspoň polovina z deseti Reynoldsových čísel a na každé aspoň 5 ze 13 úhlů mezi -4 a 8°. Obyčejné profily v testech mají aspoň 8. Chybějící číslo uprostřed se dopočítá mezi sousedy, na krajích se půjčí poslední známé a obrazovka to napíše. Když je i nejmenší odpor při Re 100 000 nad 0,05, vzduch je odtržený na všech úhlech a obrazovka řekne, že čísla jsou jen hrubá. NACA 2424 tam má 0,025.

**Kde vzduch opouští povrch, když řešení není.** Odhad, ale odpoví vždycky. Tlak se vezme z obtékání bez tření a turbulentní vrstva se po něm sleduje Headovou metodou (M. R. Head, 1958):

```
hybnost:    dθ/ds = cf/2 - (H + 2) θ/u · du/ds
nabírání:   d(u θ H1)/ds = u · 0.0306 (H1 - 3)^-0.6169
```

`H1` říká, kolik vzduchu vrstva nabrala, a je to funkce tvaru `H`. Když vnější proud zpomaluje, `H` roste a při 2,4 se vrstva odtrhne. Bere se Re 500 000 a turbulence od začátku, tedy nejlepší možnost. Když se odtrhne i tak, tvar za to může.

- Proti celému řešiči na NACA 4412 při 12, 14 a 16° se místo liší o méně než 0,1 hloubky. Rovnice řešiče samotné, puštěné po stejném tlaku, se odtrhnou při nárůstu tlaku lišícím se nejvýš o 0,05.
- První verze testu čekala shodu se Stratfordovým kritériem (1959) na 0,1 rychlosti a nevyšla. Tolerance se neposunula, předpoklad byl špatně. Stratford sám píše, že jeho nárůst tlaku vychází spíš nízký. Test teď hlídá jen to, že naše metoda se odtrhne až po něm.

**Kresba.** Obyčejný profil má pořád stejné místo a velikost. Když by z ní něco vyčnívalo, posune se a zmenší. Test zkouší nejhorší tvary na šesti úhlech a třech šířkách. Při tažení se ukazatel čte v měřítku ze začátku tahu, jinak by bod ujížděl. Bod jde nejdál na 25 % hloubky.

**Save.** Kreslení se dál ukládá samo, takže se nic neztratí. Letadlo ale dostane až uloženou verzi a uložit jde jen to, co má poláry. Když nemá, okno řekne proč a kde, kresba zůstane a křídlo letí s posledním uloženým tvarem. „Use on the wing“ uloží a použije. Při odchodu s neuloženou změnou se aplikace zeptá.

**Další nalezené mouchy.** Srovnání zůstávalo na profilu, který už v seznamu nebyl. Po přepnutí profilu kolem něj chvíli viselo proudění toho předchozího. Kopie kopie se jmenovala „3 2 2“. Profily nakonec prošly přes 200 náhodných akcí (tahy, úhly, Undo, Save, mazání, odchody) bez chyby a bez bodu mimo kresbu. Nezkoušené zůstává Safari a tažení prstem na skutečném telefonu.

## Větrný tunel: princip a plán (fáze 10)

Naplánováno a kroky 1 až 3 hotové 2026-12-24. Co při tom vyšlo, je na konci v části „Jak to dopadlo“.

### Co to má ukázat

Fáze 9 řekne, kde se vzduch odtrhne, a za odtržením už jen odhaduje. Tunel ukáže, co se děje potom: víry, které se od profilu trhají, a proč vztlak při přetažení kolísá. Profil z dílny půjde do tunelu jedním tlačítkem a úhel i tvar půjde měnit za běhu.

### Princip

Mřížková Boltzmannova metoda nesleduje rychlost a tlak, ale kolik vzduchu letí kterým směrem. Ve 2D má každá buňka 9 čísel `f_i`: stojí na místě, nebo letí do jednoho z 8 sousedů. V každém kroku se dějí dvě věci:

```
srážka:   f_i* = f_i - (f_i - f_i^eq) / τ
posun:    f_i(x + c_i, t + 1) = f_i*(x, t)

hustota a rychlost:   ρ = Σ f_i        ρu = Σ f_i c_i
rovnováha:            f_i^eq = w_i ρ (1 + 3 c_i·u + 9/2 (c_i·u)² - 3/2 u²)
vazkost:              ν = (τ - 1/2) / 3        tlak: p = ρ / 3
```

Z toho při malé rychlosti vyjdou Navierovy-Stokesovy rovnice. Každá buňka potřebuje jen své sousedy, a proto se to hodí na grafickou kartu.

- **Srážka** se dvěma časy místo jednoho (TRT). S jedním časem se poloha stěny posouvá podle vazkosti.
- **Povrch profilu** neprochází středy buněk. Odraz se proto počítá podle skutečné vzdálenosti stěny (Bouzidi), jinak by byl profil ze schodů.
- **Vztlak a odpor** z hybnosti, kterou vzduch při odrazu předá stěně.

Zdroje: Krüger a kol., The Lattice Boltzmann Method (2017); Bouzidi, Firdaouss a Lallemand, Physics of Fluids 13 (2001) pro stěnu; Ladd, JFM 271 (1994) pro síly.

### Proč ne Re 100 000

Laminární vrstva má na konci profilu tloušťku asi `5c / √Re`. S 256 buňkami na hloubku:

| Re | tloušťka vrstvy | buněk ve vrstvě |
| --- | --- | --- |
| 1 000 | 16 % hloubky | 40 |
| 10 000 | 5 % | 13 |
| 100 000 | 1,6 % | 4 |

Čtyři buňky nestačí a turbulentní vrstva je u stěny ještě mnohem tenčí. Tunel tedy poběží při Re 1 000 až 10 000 a napíše to přímo k obrazu. Navíc je 2D: skutečné víry se za odtržením rozpadají do třetího rozměru, tady zůstanou velké a pravidelné, takže síly po přetažení vyjdou přehnané.

### Kontrola

Tolerance navržené dřív, než existuje první výsledek. Čekají na Martinovo OK.

| Co | Proti čemu | Tolerance |
| --- | --- | --- |
| Proudění mezi dvěma deskami | přesné řešení (parabola) | 0,5 % |
| Válec v kanálu, Re 100 | [DFG 2D-2](https://wwwold.mathematik.tu-dortmund.de/~featflow/en/benchmarks/cfdbenchmarking/flow/dfg_benchmark2_re100.html): největší cd 3,220, největší cl 0,986, Strouhalovo číslo 0,302 | 3 %, 5 %, 2 % |
| NACA 0012, 0°, Re 1 000 | [článek o NACA 0012 stejnou metodou](https://arxiv.org/pdf/2006.10487), tabulka 1: cd 0,119, XFOIL totéž | 5 % |
| NACA 0012, 0°, Re 5 000 | tamtéž: 0,052, XFOIL 0,054 | 10 % |
| Grafická karta proti TypeScriptu | stejný stav po 1 000 krocích | 1e-4 |

Válec je v kanálu schválně. U volného válce se cd v literatuře liší i o několik procent podle velikosti oblasti, DFG má kanál předepsaný přesně. Stránka DFG odkazuje i na novější přesnější data. Před psaním testu se má použít to nejlepší z nich.

Vitest běží bez grafické karty. Řešič proto bude dvakrát: jednoduchá verze v `src/core/tunnel/`, kterou hlídají testy, a stejné rovnice ve WGSL (jazyk pro grafickou kartu), které se s ní porovnají v prohlížeči.

### Kroky

1. **Řešič v TypeScriptu** a první kontroly na malé mřížce.
2. **Totéž ve WGSL**, srovnání s verzí 1 a změření rychlosti. Podle ní se zvolí mřížka. Odhad je asi 1280 × 640 buněk, 60 MB.
3. **Obrazovka:** obarvené víry, kouř, tlak, úhel za běhu, živý graf vztlaku a odporu. Tady se zastavit a nechat to Martina zkusit.
4. **Napojení na dílnu:** tlačítko u profilu. Tažení bodů přímo v tunelu Martin zrušil, viz níže.
5. **3D** až po Martinově OK.

WebGPU mají Chrome a Edge od verze 113 a Safari od 26, i na iPhonu. Firefox na Windows a na Macu s Apple čipem, na Androidu podle zdroje z konce roku 2025 ještě ne ([web.dev](https://web.dev/blog/webgpu-supported-major-browsers)). Kde není, tlačítko řekne proč.

### 3D: návrh jiné cesty než ve SPEC.md

Celé letadlo v mřížce by mělo na hloubku křídla asi 20 buněk a na jeho tloušťku 2 až 3. Vztlak by vyšel špatně a s ním i víry. Lepší je křídlo do mřížky vůbec nekreslit a místo něj vložit síly, které už zná VLM (metoda actuator line, Sørensen a Shen, 2002). Vzduch pak dostane správný vztlak a koncové víry i úplav na ocase z něj vyjdou samy. Rozhodne se po kroku 4.

### Jak to dopadlo (kroky 1 až 3)

Řešič je dvakrát: `src/core/tunnel/tunnel.ts` pro testy a `src/view/tunnel/step.wgsl` pro grafickou kartu. Po 1 000 krocích se liší nejvýš o 4e-6 (domluveno 1e-4). Na M5 karta zvládne 1,5 miliardy buněk za vteřinu, TypeScript asi 50 milionů.

| Co | Vyšlo | Má být | Tolerance |
| --- | --- | --- | --- |
| Mezi deskami, tvar a pokles tlaku | do 0,1 % | přesné řešení | 0,5 % |
| Válec, Re 20 (navíc) | 5,623 / 5,594 / 5,586 pro 20 / 40 / 80 buněk | 5,5795 | 2 % |
| Válec, Re 100, 40 buněk | cd 3,214, cl 0,964, St 0,302 | 3,220, 0,986, 0,302 | 3, 5, 2 % |
| NACA 0012, Re 1 000 | 0,120 až 0,123 | 0,119 | 5 % |
| NACA 0012, Re 5 000 | 0,052 až 0,053 | 0,052, XFOIL 0,054 | 10 % |

Řešič z fáze 9 dává pro stejný profil 0,120 a 0,054. Tunel v aplikaci je menší než ten v kontrole (stěny 1,25 hloubky nad a pod profilem, vstup 1,25 před ním), proto má odpor asi o 7 % větší.

**Slepé uličky.**

- **Tlumení podle učebnice se rozpadlo.** TRT drží stěnu přesně v půlce mezi buňkami, když se liché součty tlumí podle vazkosti. Spolu s vlastním tlumením stlačení ale nejkratší vlny rostly o 4 až 17 % za krok, i bez profilu. Našla to až lineární analýza stability: vlastní čísla matice 9 × 9 pro každou vlnovou délku a směr. Pevné hodnoty 1,2 (stlačení) a 1,9 (liché) jsou skoro optimum a drží do rychlosti 0,2 buňky za krok. Stěnu stejně měří Bouzidi, takže se o nic nepřijde.
- **Prudký start je rána.** Zvuk se pak odráží mezi konci a odpor kmitá. Vítr se proto rozjíždí plynule a jeden konec zvuk pouští ven.
- **Oba konce otevřené** nedrží rychlost: vzduch v tunelu je závaží na pružině. Z rovnice oscilátoru vychází tah na vstupu `c/(4W)`, nejsilnější, se kterým se to ještě nehoupe.
- **Rozpad po 11 hloubkách při 20° a Re 10 000.** Silný vír na výstupu táhl vzduch zpátky dovnitř. Posledních 0,6 hloubky má proto vzduch až 60× hustší (vazkostí), víry se tam uklidní. Vítr je 0,06 buňky za krok, protože kolem odtrženého profilu je vzduch skoro čtyřikrát rychlejší. Potom 60 hloubek vzduchu bez rozpadu na mřížkách 96 a 128, na 192 vyzkoušeno 30.

**Kouř** je 48 tisíc bodů, které nese proud, ve 44 čarách. Barvení mřížky by se rozmazalo.

**V tunelu se profil neupravuje** (Martin, 2026-12-24). Nebylo by jasné, jestli se změna uloží místo jeho profilu, nebo je jen na zkoušku. Airfoils je na tvorbu, tunel na testování. Tím je 2D hotové, tlačítko z dílny už existuje.

**Zbývá:** rozhodnutí o 3D. Nevyzkoušené: Safari, skutečný telefon, slabší grafická karta (má si sama vzít hrubší mřížku).
