---
name: handoff
description: Przekazanie pracy do nowej sesji — zapisuje krótką notatkę (cel, stan, powody decyzji, odnośniki, następny krok) i pyta, czy dalej pracuje podsesja, czy nowa sesja; daje gotowy prompt startowy. Uruchamiana komendą /sztab:handoff; sam wywołaj ją dopiero po zgodzie właściciela.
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

## 3. Pytanie i prompt startowy

Zakończ odpowiedź tak:

1. Jedno zdanie, gdzie leży notatka.
2. Pytanie: **„Uruchamiamy w podsesji czy w nowej sesji?”** (w aplikacji desktopowej przez `wrap_up`
   z dwoma przyciskami: „Podsesja” i „Nowa sesja”).
   - **Podsesja** — praca idzie obok, ta sesja zostaje przy temacie i dostaje raport, gdy podsesja skończy.
   - **Nowa sesja** — ta sesja się kończy, właściciel otwiera nową (albo `/clear` tutaj) i wkleja prompt.
3. Prompt startowy w bloku kodu — krótki, po polsku, ze ścieżką do notatki, gotowy do wklejenia:

   ```
   Przeczytaj .claude/handoff/2026-12-01-ekran-zadan.md i kontynuuj od „Następny krok”.
   ```

   Ścieżka względna od katalogu repo; gdy nowa sesja może wystartować gdzie indziej — pełna ścieżka.
   Nigdy nie wklejaj treści notatki do promptu.

Nic nie uruchamiasz, zanim właściciel nie odpowie.

## 4. Po odpowiedzi

- **Podsesja:** w aplikacji desktopowej `mcp__ccd_session__start_session` (jeśli narzędzie jest odroczone,
  wczytaj je przez ToolSearch) z `initiation: "user_asked"`, `context: "fresh"`, krótkim tytułem i
  **tym samym promptem** co w bloku kodu. Poza aplikacją: subagent w tle (sonnet) z tym promptem jako
  zleceniem. Ta sesja zostaje przy temacie.
- **Nowa sesja:** nic nie uruchamiasz. Powiedz jednym zdaniem: otwórz nową sesję (albo `/clear` tutaj)
  i wklej prompt z bloku; tę sesję można potem zamknąć albo zarchiwizować.
