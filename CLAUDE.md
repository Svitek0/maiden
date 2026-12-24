# Wingmesh

Webová aplikace pro návrh RC letadel: navrhni, zaleť si, prověř první start. Celé zadání je v [SPEC.md](SPEC.md) a platí. Tohle je jen výtah zásad a příkazů. Když se rozejdou, platí SPEC.md.

**Stav:** všechny fáze 0 až 8 jsou hotové, verze 1.0 vyšla 2026-12-23. Aplikace se původně jmenovala Maiden, od stejného dne je to Wingmesh a běží na https://wingmesh.app/. Vyzkoušená je i na skutečném telefonu. Teď se dělá verze 2 (na konci SPEC.md): fáze 9, vlastní výpočet profilů a dílna na ně, je hotová a schválená 2026-12-24. Fáze 10, větrný tunel: 2D verze běží v aplikaci a Martin ji schválil 2026-12-24 (docs/notes.md na konci). Profil se v tunelu neupravuje, na to je Airfoils. Zbývá rozhodnout 3D. Verze 1.1 (dílna na profily a 2D tunel) je připravená 2026-12-24, vyjde pushem do main. Domluvená rozhodnutí jsou v [docs/notes.md](docs/notes.md). (Aktualizuj na konci každé fáze.)

**Domluvené odchylky od SPEC.md:** derivace se testují proti doběhlým hodnotám z AeroSandboxu (tolerance 1 %, Cnp 15 %), ne proti tabulce ve SPEC.md. Důvod je v [docs/validation.md](docs/validation.md). Import z XFLR5 čte přímo projekt `.xfl`, ne XML. Přibyla fáze 8, výstupy: grafy jako obrázek a CSV, model ploch do STEP a STL, list návrhu na A4. SPEC.md má STL a výkresy až v „později“.

## Spolupráce

- Mluv česky, stručně a neformálně. V českých textech žádné dlouhé pomlčky.
- Kód, komentáře, commity a texty v aplikaci anglicky.
- Martin umí Python, trochu C++, základy HTML/JS a dobře zná XFLR5. TypeScript a Three.js se tu učí, takže nové konstrukce krátce vysvětli.
- **Fyzika nesmí být black box.** Před každou výpočetní částí nejdřív princip, rovnice a zdroj, teprve potom kód.
- Jdi po fázích. Na konci fáze se zastav, řekni, jak si to má Martin sám ověřit, a počkej na OK.
- Chybu v zadání nebo jednodušší cestu řekni rovnou.
- Nápady navíc patří do `docs/ideas.md`, ne do kódu.

## Pevná pravidla

- **Když test proti referenci nevychází, hledej chybu. Nikdy neuprav referenci, toleranci ani výsledek jen proto, aby test prošel.**
- Jádro řešiče bez hotové aerodynamické knihovny. AeroSandbox a NeuralFoil jen ve `scripts/`.
- Závislost mimo seznam níže jen po dotazu.
- Commit po každé funkční části, bez řádku Co-Authored-By. Push a nasazení jen se souhlasem. Push do `main` veřejného repa rovnou vydává novou verzi (`.github/workflows/publish.yml`).
- Rozhodnutí, odvození a slepé uličky průběžně do `docs/notes.md` (podklad pro článek do portfolia).
- Nepiš „validated“, dokud neexistuje srovnání, na které se dá odkázat. Mimo platnost modelu dej varování přímo k číslu.

## Technologie

- TypeScript (strict), Vite, Three.js, Vitest, uPlot. UI v obyčejném DOM, bez Reactu.
- Výpočty ve Web Workerech. Rust/WASM nebo WebGPU až po změření, že TypeScript nestačí.
- Žádný server, všechno běží v prohlížeči.
- Aktuální stabilní verze, API ověřuj v dokumentaci, ne z paměti.

```
src/core/     geometrie, řešič, hmotnosti, letový model: žádný DOM ani Three.js
src/workers/  spouštění výpočtů
src/view/     3D editor, let, vizualizace proudění
src/ui/       panely, grafy
scripts/      příprava polár a referencí v Pythonu
docs/         notes.md, ideas.md, validation.md
```

## Souřadnice a jednotky

- Geometrie: x dozadu, y doprava, z nahoru.
- Letová mechanika: x dopředu, y doprava, z dolů. Převod p, q, r a momentů je na jediném místě a má testy.
- Uvnitř SI a radiány. V rozhraní mm, g a stupně.
- Bezrozměrné rychlosti: `pb/2V`, `qc/2V`, `rb/2V`.

## Příkazy

```bash
npm run dev         # vývojový server
npm test            # testy jednorázově
npm test -- -u      # totéž a obnoví tabulky docs/validation-*.md, když se výsledky změnily záměrně
npm run test:watch  # testy při každé změně
npm run typecheck   # typy celé aplikace a zvlášť src/core bez DOM
npm run build       # typecheck a produkční build do dist/
npm run preview     # náhled produkčního buildu
```

Reference z AeroSandboxu: `uv run scripts/build-vlm-reference.py`. Profily a poláry: `uv run scripts/build-polars.py`. Letadla z projektu XFLR5 do testů: `node scripts/extract-xflr5.ts projekt.xfl cil.json`.
