# Jak přesný je řešič

Srovnávám se dvěma jinými programy (AeroSandbox 4.2.10 a XFLR5) a s teorií. Se skutečným letem zatím srovnání není.

Tabulky jsou ve [validation-vlm.md](validation-vlm.md), skutečné letadlo proti XFLR5 ve [validation-xflr5.md](validation-xflr5.md), pohyby letadla ve [validation-modes.md](validation-modes.md) a srovnání letu s editorem ve [validation-flight.md](validation-flight.md). Vlastní výpočet profilů je proti XFOILu ve [validation-airfoil.md](validation-airfoil.md) a proti NeuralFoilu ve [validation-neuralfoil.md](validation-neuralfoil.md). Zapisuje je test, ne ruka.

## S čím se srovnává

SPEC.md má referenční tabulku z AeroSandboxu. Skript `scripts/build-vlm-reference.py` ji zopakuje na poslední číslici, ale má dvě vady:

1. **Síť není doběhlá.** S 12 panely po rozpětí se hodnoty ještě mění o jednotky procent a chyba klesá jen jako 1/n. Testy proto srovnávají s hodnotami odhadnutými z 20 a 40 panelů pro nekonečně jemnou síť, `2·x(40) - x(20)`.
2. **Otáčí letadlo kolem počátku souřadnic,** ne kolem těžiště.

Doběhlé hodnoty platí pro letadlo bez nastavení křídla. AeroSandbox totiž naklání panely, ale ne volné víry. Na jemné síti se od sebe odlepí a řešení se rozsype.

## Proč se výpočty lišily v CLq o čtvrtinu

Kvůli středu otáčení. Otáčení kolem počátku je otáčení kolem těžiště plus svislý pohyb těžiště, a ten se chová jako přidaný úhel náběhu `q·x_cg/V`. Po zbezrozměrnění:

```
CLq(počátek) = CLq(těžiště) + CLα · 2 x_cg / c
```

AeroSandbox dá kolem počátku 11,67 a kolem těžiště 8,78, rozdíl 2,89 je přesně `4,817 · 0,6`. Stejná oprava platí pro Cmq, Clr a Cnr, jen je menší. Proto se schovala do tolerancí 10 a 15 %.

Správně je otáčení kolem těžiště, volně letící letadlo se jinak neotáčí.

## Skutečné letadlo proti XFLR5

- Neutrální bod se liší o 0,1 mm, sklon vztlaku o 2,5 %, moment o stálých 0,01.
- Metoda XFLR5 napsaná znovu dá na jeho síti jeho čísla. S doběhlou sítí a víry po ploše se přesune k Wingmeshi, takže rozdíl je v XFLR5. Postup je v [notes.md](notes.md).
- Účinek kormidel má XFLR5 o 10 až 15 % větší, protože mu víry odcházejí mimo vychýlenou klapku.
- Chybí boční derivace a pohyby, projekt nemá stabilitní analýzu.

## Co hlídají testy

- Jedna podkova dá sklon vztlakové čáry odvozený ručně, `2π AR / (1 + √(1 + AR²))`.
- Obdélníkové křídlo se štíhlostí 6 dá 4,21. SPEC.md uvádí „kolem 4,28“, to odpovídá nedoběhlé síti.
- Velmi štíhlé křídlo se blíží 2π.
- Prohnutí odpovídá teorii tenkého profilu pro NACA 2412: nulový vztlak při -2,08°, moment -0,053. Platí to na každé síti od dvou panelů po hloubce, stejně tak vztlak a moment klapky.
- Interpolovaná polára se mezi body tabulky liší od NeuralFoil v cl nejvýš o 0,05, obvykle o 0,002.
- Indukovaný odpor rovinného křídla nikdy nevyjde pod teoretické minimum, ani na hrubé síti.
- Jedenáct derivací proti doběhlému AeroSandboxu, šípové křídlo pod zatížením ve vybočení a klonění.
- Rychlost vzduchu v devíti bodech kolem šípového křídla proti AeroSandboxu, rozdíl do 0,1 % rychlosti letu. V bodě půl panelu od víru je to 1,2 %.
- Štíhlé eliptické křídlo má eliptické rozložení vztlaku a za sebou sešikmení `2 CL / (π AR)`.
- Křídlo a ocas všech šablon nesou dohromady jejich tíhu (do 2 %).
- Zrcadlové letadlo dá zrcadlové výsledky a jemnější síť výsledek znatelně nezmění.

## Profily

- Bez tření: Žukovského profil proti přesnému řešení, vztlak do 0,5 %.
- Mezní vrstva na desce proti Blasiovu řešení, do 1 %. Přechod na desce vychází při Re 4,0 milionu, naměřené je 2,8 až 3,9.
- XFOIL, NACA 0012 a 4412 při Re 104 000: pod odtržením cl do 0,002 a cd do 0,2 %, za ním do 0,05 a 10 %.
- NeuralFoil, 15 profilů: střední rozdíl cl do 0,006 a cd do 1 %. Slabá místa jsou vypsaná v tabulce.
- Generátor NACA: výšky 4412 proti tabulce NACA do 0,02 % hloubky, střední čára a tloušťka proti XFLR5 do 0,002 %.
- Dvakrát jemnější panely změní cl do 1 %, kromě Clark Y při 0° (1,5 %).

## Pohyby letadla

- Rovnice a vlastní čísla: Boeing 747 z učebnice Etkina a Reida, shoda do 1 %.
- Derivace a tíha dohromady: ruční odhady a součet tlumení, u všech šablon do 1 %.
- Srovnání s jiným programem pro malé letadlo chybí. Projekty z XFLR5 stabilitní analýzu nemají.

## Let

- Pásy proti VLM na stejné síti: vztlak, boční síla a klonění do 1 %, indukovaný odpor do 3 %, u všech šablon.
- Derivace a pohyby proti editoru: [validation-flight.md](validation-flight.md). Největší rozdíl, 17 %, má směrovka Aerobatu.
- Odtržený profil: AERODAS proti tabulce z reportu NASA, odpor o 1,35 % větší (report si v tom sám odporuje).
- Účinek kormidel při velké výchylce proti profilům ohnutým v NeuralFoil, do 3,5 %.
- Vítr: velikost a spektrum poryvů proti normě, nulová divergence.
- Poloviční časový krok změní pětisekundový let s hlubokým přetažením asi o centimetr a nejvýš o 0,4°.
- Skutečný let s čím srovnat zatím není. Hlavně průběh přetažení a vývrtky ber jako věrohodný, ne jako změřený.

## První start

- Chyba nastavení ocasu a zkroucení křídla dají totéž co letadlo, které je tak nakreslené (do 3 %).
- Křídlo zkroucené proti sobě tlačí stejně jako ustálené klopení s `pb/2V` rovným zkroucení, což plyne z teorie.
- Pilot: fázová zásoba změřená na trenérovi, 45° v obou osách.
- Intervaly: příklady z článku Newcombe (1998) a pokus, kde pravou hodnotu obsahuje 19 z 20 intervalů.
- Skutečné první starty s čím srovnat nejsou. Procenta proto slouží jen k porovnání návrhů.

## Co model neumí

Nejdřív editor, let má vlastní seznam na konci.

- **Trup.** Není v řešiči vůbec, ve skutečnosti posouvá neutrální bod dopředu. Skutečná zásoba stability bude tedy menší, než vychází.
- **Tření a odtržení.** Sklon vztlakové čáry je při nízkých Reynoldsových číslech ve skutečnosti menší a přetažení v modelu není.
- **Stopa** je rovná a neohýbá se s proudem. Proudnice daleko za křídlem jsou proto jen orientační, skutečný úplav se svine do dvou vírů.
- **Proudnice** ukazují ideální proudění. Neodtrhne se nikdy, ani když je číslo pádové rychlosti dávno překročené.
- **Cnp** se od reference liší o víc než ostatní derivace. Může za to vyhlazení stopy křídla v místě ocasu, bez něj by rozdíl byl 1 %. Vyhlazení tam nechávám, protože bez něj skáče neutrální bod, když ocas prochází stopou.
- **Pádová rychlost** je odhad z prvního přetaženého pásu a z `cl_max` podle NeuralFoil. Průběh za přetažením model nezná. Vychýlené elevony samokřídla `cl_max` svých pásů mění, s tím se nepočítá.
- **Ocas** má v modelu ideální profil. V klidném vzduchu při nízkých Reynoldsových číslech drží kolem nuly méně.
- **Spirála** je malý rozdíl dvou skoro stejných čísel a trup mění obě. Čas ber jen jako řád, a když vyjde dlouhý, není jisté ani to, jestli roste, nebo mizí.
- **Fugoida** má tlumení podle odhadnutého odporu a konstantního tahu. Podvozek ji tlumí víc, vrtule taky.
- **Krátká kývavá** nepočítá se zpožděním, s jakým úplav křídla dorazí k ocasu. Ve skutečnosti je tlumená o něco víc.
- **Kormidla.** Skutečné klapky mají při malých Reynoldsových číslech účinek menší. Křidélka jsou i bez tření asi o 6 % silnější, než mají být: model nevidí mezeru na konci vychýleného křidélka.

### Let

- **Proud vrtule** na ocas a křídlo chybí, stejně tak její kroutivý moment a gyroskopický účinek. Skutečné letadlo táhne při plném plynu do strany a při pomalém letu reaguje na výškovku líp.
- **Kormidla** mají při malé výchylce ideální účinek. Skutečná mají při Re 250 000 asi o 10 % menší, při Re 100 000 asi o 40 %.
- **Úplav za přetaženým křídlem** je stejný jako před přetažením, jen slabší. Ocas ve skutečném úplavu třese a ztrácí účinek.
- **Zdánlivá hmotnost vzduchu** chybí, lehká letadla by reagovala o něco pomaleji.
- **Křídlo se neohýbá** a nedá se zlomit, ani při velkém přetížení.
- **Plyn** znamená otáčky. U skutečného motoru otáčky pod zátěží klesnou, takže se poloha páky na vodorovný let může lišit.
- **Tvrdost nárazu a tření** o trávu jsou odhady.

### První start

- **Pilot** je naladěný na trenéra a nepřizpůsobí se. Akrobat (a taky malé letadlo z XFLR5) klopí čtyřikrát až pětkrát rychleji, takže ho rozhoupe a pokaždé spadne. Člověk by zmenšil výchylky.
- **Pilot vidí přesně** náklon i sklon a neplete si strany. Skutečný začátečník ano.
- **Velikost chyb** je odhad ze zadání. Pořadí příčin na ní přímo závisí, proto se dá měnit.
- **Chyby jsou nezávislé** a mají normální rozdělení. Kdo staví ocas nakřivo, možná křiví i křídlo.
- **Zkroucení** roste od kořene ke konci rovnoměrně. Rozdílná hmotnost půlek křídla chybí.
