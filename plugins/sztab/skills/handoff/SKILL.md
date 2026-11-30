---
name: handoff
description: Przekazanie pracy do nowej sesji — zapisuje krótką notatkę (cel, stan, powody decyzji, odnośniki, następny krok) i startuje świeżą sesję. Uruchamiana komendą /sztab:handoff; sam wywołaj ją dopiero po zgodzie właściciela.
argument-hint: "Do czego posłuży następna sesja?"
---

# Przekazanie do nowej sesji

Właściciel chce kontynuować pracę w świeżej sesji, bez wleczenia całej rozmowy. Notatka ma wystarczyć
sama, ale krótko: odnośniki zamiast kopii.

## 1. Notatka

Zapisz `.claude/handoff/RRRR-MM-DD-<krotki-temat>.md` w bieżącym repo (utwórz katalog). Najwyżej ok. 60 linii:

- **Cel następnej sesji** — z argumentu skilla, jeśli jest.
- **Stan** — co zrobione, co nie, co niesprawdzone. Twierdzenia, których nie sprawdziłeś, oznacz
  `niesprawdzone`.
- **Dlaczego** — decyzje i ich powody (co odrzucono i czemu). Bez tego następna sesja powtórzy dyskusję.
- **Odnośniki** — id zadań (`INF-n`), sha commitów, ścieżki plików, PR-y, adresy. Nie przepisuj treści
  zadań, planów ani diffów.
- **Następny krok** — jeden, konkretny.
- **Sugerowane skille i agenci**.

Bez sekretów i danych osobowych.

## 2. `.gitignore`

Dopisz `.claude/handoff/`, jeśli brakuje — notatki są w drodze, nie są historią.

## 3. Nowa sesja

- W aplikacji desktopowej Claude: `mcp__ccd_session__start_session` (jeśli narzędzie jest odroczone,
  wczytaj je przez ToolSearch), z `initiation: "user_asked"`, `context: "fresh"`, tytułem i promptem, który
  mówi tylko: przeczytaj ten plik i kontynuuj. Nigdy nie wklejaj notatki do promptu.
- Poza aplikacją desktopową powiedz właścicielowi: wpisz `/clear`, a potem „przeczytaj
  `.claude/handoff/<plik>` i kontynuuj”.

Po starcie jednym zdaniem powiedz, że tę sesję można zamknąć albo zarchiwizować.
