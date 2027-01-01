<img src="htdocs/wwwroot/logo.svg" width="96" alt="Logo van de SVG-editor">

# SVG-editor

Een eenvoudige editor om SVG-paden te tekenen en te bewerken, commando voor commando. Hij draait volledig in de browser: tekeningen worden lokaal bewaard en er gaat niets naar een server.

**Online gebruiken:** https://vd-meer-net.github.io/svg_webedit/

## Mogelijkheden

- Alle path-commando's (`M L V H C S Q T A Z`) invoegen met een toets of het contextmenu, en punten en curve-handles met de muis verslepen.
- Mappen en submappen, elk met een eigen pad, vulling, lijnkleur en lijndikte.
- Segmenten splitsen, en een nieuw pad samenstellen door punten van bestaande segmenten aan te klikken.
- Meerdere segmenten selecteren en samen verplaatsen, van grootte veranderen, draaien of naar een andere map verhuizen (contextmenu).
- De tekenrichting van aansluitende segmenten omkeren, bijvoorbeeld om een gat wel of niet in te kleuren.
- Een reeks path-commando's of SVG-code in één keer plakken.
- Een hulpkader en een achtergrondafbeelding om over te trekken. Deze worden niet geëxporteerd.
- SVG-bestanden openen en opslaan, raster met snap, en ongedaan maken.

Bij het openen worden alleen paden en groepen gelezen. Een `transform`-attribuut wordt in de coördinaten verwerkt. Andere vormen en verlopen worden niet ondersteund.

## Bediening

| Toets | Actie |
|---|---|
| `M L V H C S Q T A Z` | Commando invoegen na de geselecteerde regel |
| Klik | Eindpunt plaatsen |
| `Esc` | Lopende actie annuleren |
| `K` | Geselecteerd segment splitsen |
| `R` | Richting omkeren van het hele aansluitende stuk (of meerdere stukken) |
| `Delete` | Geselecteerde commando's verwijderen |
| `↑` / `↓` | Vorig of volgend commando selecteren |
| `Ctrl`+klik | Segment aan de selectie toevoegen of eruit halen (tekenvel en lijst) |
| `Shift`+klik | Reeks regels selecteren (lijst) |
| Dubbelklik op een segment | Het hele aansluitende stuk selecteren, van `M` tot de volgende `M` of `Z` |
| `Shift` tijdens slepen | Selectie: vrij schalen, of draaien per 15° |
| `Ctrl+C` | Geselecteerde segmenten kopiëren als path-commando's, zonder stijl |
| `Ctrl+V` | Path-commando's plakken |
| `Ctrl+Z` / `Ctrl+Y` | Ongedaan maken / opnieuw |
| `Ctrl+O` / `Ctrl+S` | SVG openen / opslaan |
| Scrollwiel | Zoomen |
| Achtergrond slepen | Tekenvel verschuiven |

## Zelf draaien

Nodig: [Node.js](https://nodejs.org/) en voor `npm start` ook PHP, dat alleen als lokale webserver dient.

```bash
npm install
npm start        # compileert en start http://localhost:8080
```

Een andere webserver kan ook: voer `npm run build` uit en gebruik `htdocs/wwwroot` als webmap. Het bestand `index.html` rechtstreeks openen werkt niet, omdat browsers JavaScript-modules alleen via een webserver laden.

De TypeScript-broncode staat in `src/` en wordt gecompileerd naar `htdocs/wwwroot/js/`. Met `npm run watch` gebeurt dat automatisch bij iedere wijziging.

## Inspiratie

Dit project is geïnspireerd op [SVG Path Editor](https://yqnn.github.io/svg-path-editor/) van Yqnn ([broncode](https://github.com/Yqnn/svg-path-editor)).

## Licentie

Copyright (C) 2026 Jeroen van der Meer

Dit programma is vrije software: je mag het verspreiden en/of wijzigen onder de voorwaarden van de GNU Affero General Public License, zoals gepubliceerd door de Free Software Foundation, versie 3 of (naar keuze) een latere versie.

Dit programma wordt verspreid in de hoop dat het nuttig is, maar **zonder enige garantie**; zelfs zonder de impliciete garantie van verkoopbaarheid of geschiktheid voor een bepaald doel. Zie [LICENSE](LICENSE) voor de volledige tekst.
