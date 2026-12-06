# Audyt UX i dostępności frontendu Unimaps (opus)

Zakres: strona mapy (TopBar, wyszukiwarka, przyciski pływające, arkusze StopView / TripView / NearbyView / LineView / JourneyView, ConnectionsDialog), wybór miasta, /brygady, /archiwum, /status, 404. Dowody to linie przeczytane w tym checkoutcie (`demo/ux-opus`, przed zmianami demo, chyba że zaznaczono inaczej). Bez przeglądarki: nic tu nie jest zmierzone na ekranie, kontrasty policzone z tokenów, zachowanie czytników ekranu wywnioskowane z markupu.

Ogólna ocena: baza jest dobra. Tokeny mają przemyślany kontrast (`--color-text-faint` #9691a6 na `--color-surface` #17161f to ok. 6:1, `app/globals.css:36`), globalny pierścień fokusu (`app/globals.css:765`), cele dotyku zwykle 40 do 44 px (`components/ui.ts:4`), reduced motion pokryte. Największe braki są w odkrywalności (rzeczy są, ale schowane) i w tym, co czytnik ekranu dostaje z widoków rysowanych "na oko" (oś kursu, mapa na canvasie).

Legenda: kto cierpi = SR (czytnik ekranu), KB (klawiatura), LV (słabowidzący), MOT (motoryka), 1H (telefon jedną ręką), NEW (pierwszy raz), RUSH (pasażer w biegu). Wysiłek S/M/L, priorytet P0 do P2.

## A. Dostępność (WCAG 2.2 AA)

### A1. Pole wyszukiwania nie pokazuje fokusu klawiatury. P0, S, KB/LV (zrobione w demo)
`components/TopBarSearch.svelte` input ma `no-focus-ring` i `focus:outline-none` (linia z `class="no-focus-ring h-full ...`), a pigułka w `components/TopBar.svelte:182` (przed zmianą) nie miała żadnego `focus-within`. Po Tab jedyną oznaką jest kursor tekstowy. WCAG 2.4.7 / 2.4.11. Dla porównania ConnectionsDialog robi to dobrze (`components/connections/ConnectionsDialog.svelte:844`, `focus-within:ring-1`).
Poprawka: pigułka dostaje globalny pierścień, gdy input ma `:focus-visible` (`has-[input:focus-visible]:outline-*`).

### A2. Wyniki wyszukiwania nie są ogłaszane. P1, S, SR (zrobione w demo)
Combobox ma poprawne `role="combobox"`, `aria-activedescendant`, `role="listbox"` (`components/TopBarSearch.svelte:777-783`, `:837-852` przed zmianą), ale ani liczba wyników, ani "Brak wyników dla ..." (`:834`) nie trafia do żadnego live regionu. Użytkownik czytnika pisze i nie wie, czy coś się znalazło. WCAG 4.1.3.
Poprawka: stały `role="status"` (sr-only) poza `{#if}` z "N wyników" / "Brak wyników".

### A3. Oś kursu (TripView) przekazuje stan tylko wzrokiem. P0, S, SR (zrobione w demo)
`components/TripView.svelte:794` (szyna, ikona pojazdu: `aria-hidden="true"`), stany wierszy to tylko kolor i grubość (`:836-846`: minięty = `text-text-faint`, bieżący = `font-semibold`). Czytnik czyta "12:30 Plac ..." bez informacji, które przystanki są za pojazdem, gdzie jest pojazd i który przystanek wybrał użytkownik. Przekreślony plan (`<s>`, `:787`) większość czytników czyta jako zwykłą godzinę, więc słychać dwie godziny bez kontekstu. WCAG 1.3.1, 1.4.1.
Poprawka: sr-only ", minięty", ", tu jest pojazd", ", wybrany przystanek" przy nazwie (ten sam warunek co ikona pojazdu) i "planowo" przed przekreśloną godziną.

### A4. Mapa nie ma nagłówka ani landmarków. P1, S, SR
Strona mapy nie ma `<h1>`, `<main>`, `role="search"` (grep po `components/*.svelte`: h1 tylko w ArchiveApp, BrigadesApp, MapShell (wybór miasta), StatusApp). Korzeń to `div` (`components/MapApp.svelte:1844`). Nawigacja nagłówkami/landmarkami nic nie daje.
Poprawka: sr-only `<h1>` z nazwą miasta ("Unimaps: Bielsko-Biała, mapa na żywo"), `role="search"` na pigułce TopBar, `aria-label="Mapa"` na kontenerze mapy, arkusze już mają `role="dialog"` z etykietą.

### A5. Blokada zoomu przeglądarki na stronie mapy. P1, M, LV
`app/head.ts:100`: `maximum-scale=1, user-scalable=no` na `/`. Komentarz tłumaczy to Leafletem, ale blokada obejmuje też arkusze z tekstem 11.5 do 13.5 px (rozkłady, oś kursu). WCAG 1.4.4. iOS ignoruje tę blokadę, Android nie.
Poprawka: albo zdjąć `user-scalable=no` i zostawić `touch-action` Leafletowi (sprawdzić w sandboksie, czy pinch na mapie nie zoomuje strony), albo dodać w menu "Większy tekst" skalujący `font-size` korzenia arkuszy. Najpierw test pierwszej opcji.

### A6. Pojazdy i przystanki na mapie są poza zasięgiem klawiatury i czytnika. P1, L, SR/KB
Canvasowe warstwy (`lib/client/stopsCanvas.ts`, `lib/client/vehicleCanvas.ts`, trafienia w `lib/client/canvasHit.ts`) nie mają odpowiednika w drzewie dostępności. Zamiennikiem jest wyszukiwarka i "W pobliżu", ale nikt o tym nie mówi.
Poprawka: tańsza droga zamiast kluczy na canvasie: link "Pomiń mapę: lista odjazdów w pobliżu" jako pierwszy element strony (widoczny przy fokusie) i start-lista wyszukiwarki (demo) jako jawny punkt wejścia. Pełna nawigacja strzałkami po markerach to L i wątpliwy zysk.

### A7. Toast jako live region montowany razem z treścią. P1, S, SR
`components/Toast.svelte:36`: `role="status" aria-live="polite"` na elemencie, który `{#if toast}` w MapApp (`components/MapApp.svelte:1979`) wstawia już z tekstem. Region dodany razem z treścią wiele czytników pomija, więc "Jesteś w okolicy: ..." i komunikat o awarii mogą przepaść.
Poprawka: jeden stały pusty `role="status"` w MapApp, do którego Toast wpisuje tekst (albo Toast zawsze zamontowany, ukryty bez treści).

### A8. ETA w nagłówku kursu jest `aria-live` i zmienia się co minutę. P2, S, SR
`components/TripView.svelte:732` (`aria-live="polite"`), tekst z `computeEta` (`lib/client/format.ts:595`, "· za N min") przeliczany z zegara 1 s (`TripView.svelte:143`, `:256`). Podczas czytania osi czytnik będzie przerywany co minutę i przy każdej zmianie przystanku.
Poprawka: ogłaszać tylko zmianę przystanku (osobny sr-only region z nazwą następnego przystanku), minuty bez live.

### A9. Pola "Skąd / Dokąd" bez nazwy i bez semantyki listy podpowiedzi. P1, M, SR/KB
`components/connections/ConnectionsDialog.svelte:850` i `:905`: nazwą jest tylko placeholder, podpowiedzi to zwykłe `<ul>` przycisków (`:1325`), Enter bierze pierwszą (`:863`), strzałek brak. Wynik wyszukiwania połączeń: szkielet `aria-hidden` (`:1403`) i nic nie ogłasza "Szukam" ani "Znaleziono 5 połączeń".
Poprawka: `aria-label` na obu polach, wzorzec combobox jak w TopBarSearch (już jest w kodzie do skopiowania), stały status "Szukam połączeń…" / "N połączeń" / komunikat błędu.

### A10. Zakładki przystanku bez paneli. P2, S, SR
`components/StopView.svelte:945`: `role="tablist"` i `role="tab"` z `aria-selected`, ale bez `aria-controls` i bez `role="tabpanel"` na liście. Czytnik ogłasza zakładkę bez związku z treścią.
Poprawka: `id` na kontenerze listy (`StopView.svelte:983`), `role="tabpanel"` + `aria-labelledby`.

### A11. Przycisk menu nazywa się "Ustawienia mapy", a zawiera miasto, aplikację, linki. P2, S, SR/NEW
`components/TopBar.svelte:240` oraz zawartość od `:265` (miasto) do linków /brygady, /archiwum, instalacji, wsparcia. Nazwa nie mówi, że tu jest zmiana miasta.
Poprawka: "Menu" (aria-label "Menu: miasto, mapa, ustawienia"), patrz B3.

### A12. Rozmiary celów: brak problemów P0/P1. P2, S, MOT
Najmniejszy element to chip filtru przewoźnika `h-7` (28 px, `components/TopBar.svelte:212`), czyli powyżej 24 px z WCAG 2.5.8. Wartość domyślna projektu (40 do 44 px) jest dobra; zostawić.

## B. UX i intuicyjność

### B1. Pusta wyszukiwarka nic nie proponuje, ulubione są niewidoczne. P0, M, RUSH/NEW (zrobione w demo)
`components/TopBarSearch.svelte:329` (przed zmianą): `showDropdown = isFocused && query.trim().length > 0`, a `sections` zwraca `[]` dla pustego zapytania. Gwiazdka w StopView (`components/StopView.svelte:928`) zapisuje ulubiony przystanek, ale jedyny efekt to wyższa pozycja przy wpisywaniu (`TopBarSearch.svelte:580`). Komentarz w `StopView.svelte:227` wspomina "the palette's favorites section", której już nie ma. Codzienny pasażer musi za każdym razem pisać nazwę swojego przystanku. ConnectionsDialog robi to dobrze ("Zapisane trasy", "Ostatnie wyszukiwania", `ConnectionsDialog.svelte:1318`).
Poprawka (demo): dotknięcie pustego pola, `/`, Ctrl+K lub strzałka w dół otwiera listę startową: "Ulubione przystanki" (najnowsze, a po ustaleniu lokalizacji najbliższe) i "Na skróty" (Odjazdy w pobliżu, Wyznacz trasę, Moja lokalizacja). Bez ulubionych lista uczy: "Dodaj przystanek do ulubionych gwiazdką w jego panelu, a pojawi się tutaj." Fokus przywrócony programowo (zamknięcie arkusza) listy nie otwiera.
Dalej: "Ostatnio otwierane" (przystanki i linie, limit 5, localStorage), wspólne z ConnectionsDialog.

### B2. Przyciski pływające są poza zasięgiem kciuka. P1, M, 1H
`components/MapApp.svelte:1953`: na telefonie kolumna Lokalizacja / Połączenie / W pobliżu stoi w prawym górnym rogu pod paskiem (`top-[calc(4.5rem+...)]`), na desktopie na dole. Na 6,5" telefonie górne 20% ekranu jest najtrudniejsze dla prawego kciuka, a to są trzy najczęstsze akcje. Do tego Toast musi się od nich odsuwać (`components/Toast.svelte:31`, komentarz o 80 px).
Poprawka: na telefonie, bez otwartego arkusza, kolumna w prawym dolnym rogu nad bezpiecznym marginesem; z otwartym arkuszem przyciski chowają się (jak już robi NearbyButton, `MapApp.svelte:1957`) albo jadą nad krawędzią arkusza w peek. Wymaga sprawdzenia w sandboksie z każdym snapem arkusza, dlatego nie w demo.

### B3. Zmiana miasta schowana w menu z ikoną suwaków. P1, S, NEW
`components/TopBar.svelte:265`: miasto to pierwszy wiersz menu "Ustawienia mapy" z ikoną `SlidersHorizontal`. Na mapie nigdzie nie widać, które miasto jest otwarte (nazwa tylko w tytule karty, `components/MapShell.svelte:61`). Turysta z Katowic po otwarciu linku do BB nie wie, gdzie jest i jak wrócić.
Poprawka: nazwa miasta (skrót) jako placeholder wyszukiwarki ("Szukaj w Bielsku-Białej…") albo mały chip w pigułce otwierający od razu listę miast; ikona menu zmieniona na "więcej" z etykietą "Menu".

### B4. Placeholder wyszukiwarki pomija adresy. P2, S, NEW
`components/TopBarSearch.svelte:783` (przed zmianą): "Przystanek, linia, pojazd…", a wyszukiwarka zwraca też "Adresy i miejsca" (geokoder, `:630`). Ludzie nie wpiszą ulicy, skoro pole o niej nie mówi.
Poprawka: "Przystanek, linia, adres…" (pojazd jest dla zaawansowanych; i tak działa po numerze).

### B5. Brak wyników to ślepa uliczka. P2, S, NEW
`components/TopBarSearch.svelte:834`: tylko "Brak wyników dla „...”". Brak podpowiedzi (literówka, inne miasto, wyszukaj połączenie do adresu).
Poprawka: pod komunikatem podpowiedź "Spróbuj nazwy ulicy lub numeru linii" i akcja "Wyznacz trasę"; "Szukaj w innym mieście" dopiero, gdy będzie źródło przystanków innych miast (nie sprawdzałem, czy serwer je wystawia).

### B6. Wynik połączeń: stan ładowania niemy, błąd lokalizacji bez akcji. P1, S, RUSH
`components/connections/ConnectionsDialog.svelte:1393-1399`: "Brak lokalizacji" + "Zezwól na lokalizację w przeglądarce albo wybierz przystanek początkowy." bez przycisku, który przeniesie fokus do pola "Skąd".
Poprawka: przycisk "Wybierz przystanek początkowy" (focus `fromInput`).

### B7. Pierwszy kontakt: nic nie mówi, że pojazd i przystanek da się dotknąć. P2, S, NEW
Po wyborze miasta mapa startuje bez żadnej wskazówki; przystanki są dopiero od zoomu 15 (`STOP_MIN_ZOOM`, CLAUDE.md), więc na starcie widać tylko kropki pojazdów.
Poprawka: jednorazowy Toast przy pierwszym uruchomieniu ("Dotknij pojazdu, by zobaczyć jego kurs, albo przybliż mapę, by zobaczyć przystanki"), zapamiętany w `kb:hintMap`.

### B8. Strony poboczne: powrót do mapy gubi kontekst. P2, S, RUSH
`components/BrigadesApp.svelte:431` i `components/StatusApp.svelte:127`: "Wróć do mapy" to zawsze `/`. Działa dzięki zapamiętanemu miastu, ale gubi np. otwarty przystanek, z którego ktoś przeszedł do brygad. 404 (`app/404.html`) jest poprawne i krótkie.
Poprawka: `history.back()` gdy `document.referrer` jest z tej samej domeny i ścieżki `/`, inaczej `/`.

## C. Kierunek układu

Mapa zostaje bohaterem, ale wszystko, co robi się codziennie, schodzi pod kciuk:

1. Góra ekranu: tylko pigułka wyszukiwania (z nazwą miasta w placeholderze) i przycisk "Menu". Licznik pojazdów może zostać, bo jest informacją, nie akcją.
2. Dół ekranu na telefonie, bez arkusza: kolumna Lokalizacja / W pobliżu / Połączenie w prawym dolnym rogu (B2). Z arkuszem: przyciski znikają, arkusz ma własne akcje w nagłówku.
3. Wyszukiwarka jako start: dotknięcie pustego pola pokazuje ulubione, ostatnie i trzy skróty (demo B1). To zastępuje potrzebę osobnego ekranu "Ulubione" i daje użytkownikom czytników i klawiatury jawny punkt wejścia zamiast canvasu (A6).
4. Arkusze bez zmian w mechanice (snapy, Escape, fokus są dobre), dostają semantykę stanu (A3, A10) i spokojniejsze live regiony (A8).

## D. Demo w tym checkoutcie

- `components/TopBarSearch.svelte`: lista startowa (B1), stały live region z liczbą wyników (A2).
- `components/TopBar.svelte`: pierścień fokusu na pigułce (A1).
- `components/TripView.svelte`: stan wiersza osi dla czytnika i "planowo" przy przekreślonym czasie (A3).
- `lib/client/format.ts`: `wynikPlural`.

Koszt: lista startowa przelicza się tylko przy otwartej liście (jeden przebieg po `stops` + `railStops` z wyszukaniem w `Set`, kilka tysięcy elementów, bez nowych żądań, bez timerów). Live region to jeden `<span>`. TripView dodaje do 3 sr-only spanów na wiersz.
