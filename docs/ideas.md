# Nápady navíc

Věci mimo rozsah SPEC.md. Nedělat bez domluvy.

- Křídlo z více lichoběžníků na polovinu (lomené vzepětí, větroně). Řešič to umí, chybí jen v datech návrhu. Bude se hodit pro import z XFLR5 ve fázi 6.
- Směrovky na koncích křídla. V řešiči by se teď vychylovaly proti sobě.
- Graf součinitele vztlaku po rozpětí těsně před pádem spolu s mezí profilu. Bylo by vidět, kde a proč křídlo přetáhne nejdřív. Teď je u pádové rychlosti jen číslo.
- Kóty rozpětí a délky ve 3D pohledu a průhledné letadlo jako na modráku. Bylo to ve zkušebních vzhledech ve fázi 7.

## Let

- Proud vrtule přes ocas, její kroutivý moment a gyroskopický účinek.
- Zpoždění, se kterým úplav křídla dorazí k ocasu, a zdánlivá hmotnost vzduchu.
- Slabší kormidla při malých Reynoldsových číslech, v editoru i v letu najednou, aby se nerozešly.
- Výchylky a expo nastavitelné u návrhu. (Trim ne, viz notes.md.) Pomohlo by to i prvnímu startu: akrobata pilot naladěný na trenéra jinak neudrží.
- Vzlet a přistání na podvozku.
- Vzdálenost a směr zpátky k pilotovi. Na mapě bez konce se dá ztratit.
- Nárazy do stromů a domů.

## První start

- Kolik chyby letadlo snese: pro každý zdroj největší velikost, při které ještě devět z deseti startů vyjde.
- Pilot, který si výchylky zmenší podle toho, jak rychle letadlo klopí. Bez toho procenta u malých a obratných letadel nic neříkají.
- Přehrát si jeden vybraný hod jako let, třeba ten nejhorší.
- Porovnat dva vlastní návrhy mezi sebou, ne jen s trenérem.

## Výstupy

Grafy, model ploch a list návrhu jsou hotové ve fázi 8.

- Obrysy žeber do DXF nebo SVG pro laser nebo tisk na papír.
- Zkosená přední hrana kormidla, aby se mělo kam vychýlit, a otvory na nosník a závěsy. Teď jsou to plná tělesa a úpravy zbývají na CAD.
- Graf jako SVG, ne jen PNG.

## XFLR5 a Validation

- Import trupu z XFLR5, aspoň jako délka, šířka a výška.
- Otevřít letadlo ze stránky Validation rovnou v editoru.
- Vlastní adresa stránky (`#validation`), aby se na ni dalo odkázat z článku.
- Srovnání bočních derivací a kmitání, až bude projekt se stabilitní analýzou (T7).

## Profily

- Míchání dvou profilů v poměru (v XFLR5 Interpolate foils).
- Graf křivosti povrchu, na kterém jsou vidět hrboly dřív než na tvaru.
- Přenos celého seznamu vlastních profilů do jiného prohlížeče jedním souborem.
- Import z XFLR5 vezme přesný tvar profilu ze souboru místo nejbližšího z tabulky.
- Turbulátor: přechod vynucený na zvoleném místě.
- Klapka na profilu a její vliv na odtržení.
- Obrácená úloha: zadat rozložení tlaku a dostat tvar.
- Tlačítko Smooth: vyhladí profil, na kterém se vzduch odtrhne, a ukáže rozdíl.
- Dovolit let i s profilem bez polár jako s věčně odtrženým (deska z modelu AERODAS).
