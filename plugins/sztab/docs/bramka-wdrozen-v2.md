# Bramka wdrożeń v2 — specyfikacja do wprowadzenia przez właściciela

Stan 27.11.2026. Zatwierdzone przez właściciela („twoje propozycje co do bramki są super”).
Kod bramki pilnuje agenta, więc agent go nie luzuje — zmiany wprowadza właściciel (albo
zatwierdza je sam, poza sesją agenta). Wszystko niżej dotyczy `hooks/repo.tsx`.

## Problemy dziś

1. Zgoda tylko, gdy prompt **zaczyna się** od „wdrażaj” (`CONSENT_DEPLOY`, linia ~35). Komunikat
   Auto-fix doklejany przez aplikację przed treścią właściciela kasuje zgodę.
2. Jedna zgoda = jedno polecenie, także nieudane (`judge`, linie ~1002–1010). Wydanie z ponowną
   próbą albo kilka aplikacji = kilka wiadomości właściciela.
3. Fałszywe alarmy: `analyzeFed` (linie ~522–533) bada pierwszy wyraz **każdej linii** kodu
   interpretera (heredoc do `python -`), więc linia `rep('apps/otwaro/wdroz.conf', …)` liczy się
   jako wdrożenie. To samo dla nazw plików w argumentach.
4. Cofnięcie (`wdroz-app … --cofnij`, `wdroz.sh --cofnij`) wymaga zgody, choć wraca do znanej,
   działającej wersji.

## Zmiany

### 1. Zgoda na wydanie (okno do końca odpowiedzi)

- `CONSENT_DEPLOY`: fraza w dowolnym miejscu promptu, nie tylko na początku:
  `/(?<![\p{L}\p{N}_])(wdra[zż]aj|wydaj|wdr[oó][zż]|deploy\s+now)(?![\p{L}\p{N}_])/iu`,
  z wykluczeniem przeczenia tuż przed: `nie\s+(wdra[zż]aj|wydawaj|wdra[zż]aj\s+jeszcze)` oraz
  „jeszcze nie” w tym samym zdaniu → brak zgody.
- `zgoda.wdrazaj` trwa do końca tury agenta (zerować w zdarzeniu końca tury / przy następnym
  `prompt.submit`), a nie po pierwszym poleceniu. W `judge` usunąć zerowanie `wdrazaj` po
  `a.deploy`.
- Zgoda nadal tylko z promptu człowieka (`HUMAN`) — wiadomości innych sesji, harmonogramy
  i treści narzędzi zgody nie dają.

### 2. Cofnięcie zawsze dozwolone

- W `analyze`: polecenie wdrożenia z argumentem `--cofnij` (albo `--rollback`) i bez innych
  poleceń wdrożenia w tym samym wywołaniu → `deploy: false`, ale wpis do dziennika (pkt 5).

### 3. Lista bez zgody w ustawieniach projektu

- Plik `.claude/sztab.json` w repo projektu (pod kontrolą właściciela, w `.gitignore` lub
  w repo — decyzja właściciela), np.:
  ```json
  { "wdrozeniaBezZgody": ["otwaro", "strony-demo"] }
  ```
- Bramka rozpoznaje cel wdrożenia: pierwszy argument `wdroz-app <nazwa>`, ostatnie argumenty
  `wdroz.sh sha-X <aplikacje…>`, `strona-nowa <slug> --demo`. Gdy **wszystkie** cele są na
  liście → bez zgody. Cel nieznany albo spoza listy → jak dziś.
- Panel, fryzapp, konsola, ekrany (dane klientów, baza) **nie** trafiają na listę.
- Plik czytany tylko z dysku przy każdym sprawdzeniu; agent nie może go zmieniać (bramka
  odrzuca zapis do `.claude/sztab.json` narzędziem Edit/Write/Bash, jak dziś pilnuje zgód).

### 4. Wykrywanie po uruchamianym skrypcie

- `analyzeFed` dla interpretera (python, node): nie badać linii kodu; wdrożenie tylko gdy kod
  uruchamia proces z nazwą wdrożenia (`subprocess`, `os.system`, `execSync`, `spawn` z literałem
  zaczynającym się od `wdroz`/`deploy`).
- `DEPLOY_NAME` sprawdzać na nazwie **wykonywanego** programu (głowa polecenia, także po `ssh
  host '…'`, `bash skrypt`, `sh -c`), nigdy na argumentach typu ścieżka pliku `.conf`/`.md`.
- Testy w `tests/`: heredoc z `wdroz.conf` w treści → brak blokady; `bash scripts/wdroz-app x`
  → wdrożenie; `ssh apps '/srv/zrodla/wdroz.sh sha-1 panel'` → wdrożenie;
  `wdroz-app otwaro --cofnij` → bez zgody.

### 5. Dziennik wdrożeń

- Każde dopuszczone polecenie wdrożenia (ze zgodą, z listy, cofnięcie) → wiersz JSON w
  `~/.claude/sztab-wdrozenia.jsonl`: czas, sesja, repo, polecenie (pierwsze 200 znaków), podstawa
  (`zgoda` / `lista` / `cofniecie`), cel(e).
- Panel Sztab (`/sztab`) pokazuje ostatnie wpisy.

### 6. Zgoda trwa przez całe wdrożenie (decyzja właściciela 28.11.2026)

Właściciel: „wdrażaj powinno iść na całe wdrożenie, nie tylko na jedną wiadomość”; „bez przeglądu”
ma być luźniejsze tak samo. Rozszerza pkt 1:

- `zgoda.wdrazaj` i `zgoda.bezPrzegladu` trwają od promptu właściciela z frazą do **następnego promptu
  właściciela bez frazy** (`prompt.submit` z `HUMAN`). Tury bez promptu człowieka (powiadomienia
  o zadaniach w tle, wyniki workflow, zdarzenia innych sesji, Auto-fix) zgody **nie** kasują — dzięki
  temu wdrożenie rozłożone na kilka tur (ponowna próba, kilka aplikacji, czekanie na CI) idzie na
  jednej zgodzie.
- Bezpiecznik czasowy: zgoda wygasa po 2 h od promptu (zapisz `zgodaOd` w atomie `zgoda`).
- W `judge` (linie ~1001–1010) usunąć zerowanie `bezPrzegladu` i `wdrazaj` po użyciu.
- Panel Sztab pokazuje aktywną zgodę („wdrażaj — ważne do następnej wiadomości”), żeby było widać,
  że jest otwarta.

### 7. Wady wykryte przy analizie Workflow (28.11.2026) — zaostrzenia

- **Push z worktree sprawdza zły katalog.** Agent w worktree (Agent z `isolation`, agent workflow)
  pushuje `HEAD` na `main`; `tool.call` nie ma `cwd`, `agentCwd` jest puste, więc `judge` sprawdza
  HEAD **katalogu sesji** — gdy ten ma werdykt `ok`, nieprzejrzany commit z worktree przejdzie.
  Poprawka: gdy `agentId` jest ustawione, a katalogu agenta nie znamy, push/merge na `main` → odmowa
  z komunikatem „oddaj push do sesji głównej albo użyj `git -C <worktree>`”. Agenci workflow
  (`e.workflow` w `agent.spawn`) nigdy nie pushują na `main`.
- **Zgoda dla agentów w tle.** Po pkt 6 zgoda trwa dłużej, więc zawęzić jej zakres: działa dla sesji
  głównej i jej subagentów, nie dla agentów workflow (wdrożenie robi sesja główna po powrocie
  workflow — skill, sekcja 7).
- **Kilku recenzentów na jeden sha: wygrywa ostatni.** `savePrzeglad` nadpisuje werdykt; późne `ok`
  zastępuje `reject`. Poprawka: w obrębie sesji trzymaj surowszy werdykt (`reject` > `changes` > `ok`);
  zdjąć go może tylko nowy commit albo recenzent uruchomiony po zapisaniu surowszego.

### Bez zmian

- Bramka recenzji przed `main`/`master` (`verdict: ok sha:`); poluzowanie „bez przeglądu” — pkt 6.

## Sprawdzenie po wprowadzeniu

1. `tests/` zielone, nowe przypadki z pkt 4.
2. Prompt „super, wdrażaj” → dwa polecenia wdrożenia w jednej odpowiedzi przechodzą; w następnej
   odpowiedzi bez frazy — blokada.
3. Prompt „nie wdrażaj jeszcze” → blokada.
4. Wiadomość innej sesji z „wdrażaj” → blokada.
5. `wdroz-app otwaro --cofnij` bez zgody → przechodzi, wpis w dzienniku.
6. Prompt „wdrażaj” → wdrożenie w tej turze i w turze po powiadomieniu o zadaniu w tle przechodzi;
   po następnym prompcie właściciela bez frazy — blokada; po 2 h — blokada.
7. Agent w worktree pushuje swój commit na `main` bez werdyktu dla niego → odmowa, nawet gdy HEAD
   sesji ma `ok`.
