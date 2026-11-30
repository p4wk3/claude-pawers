---
name: szacuj
description: Szacunek planowanej implementacji w tokenach nowej pracy (z kontekstem, agentami, promptami i USD) z metryk globalnych logów Sztabu. Uruchamiany komendą /szacuj albo gdy właściciel pyta, ile coś będzie kosztować; to też skill do wczytania, gdy właściciel przyjmie zaproponowane sprawdzenie kosztu względem metryk.
---

# Szacunek kosztu implementacji

Właściciel planuje pracę i chce wiedzieć, ile będzie kosztować i jak ją podzielić między sesje i agentów —
według prawdziwych metryk z logów, nie z wyczucia. Miarą są **tokeny nowej pracy** (zwykłe wejście + zapis
cache + wyjście, bez odczytów cache) i **rozmiar kontekstu**; USD jest drugorzędne, linie kodu najmniej
ważne. Wynik ma **mieścić się na jednym ekranie telefonu**. Niczego nie zmieniaj w repo.

## 1. Zakres

Z planu albo zadania (z rozmowy; brak planu — zapytaj o cel jednym zdaniem) wypisz zmiany per plik
i oszacuj liczbę promptów pracy głównej sesji oraz agentów (jakiego typu, ilu). Podaj **przedział**,
nie jedną liczbę. Linie zmiany (dodane + usunięte) tylko, gdy nie umiesz ocenić inaczej.

## 2. Metryki

Skrypt leży w skillu `sztab` (obok tego skilla), uruchom go z katalogu repo:

```bash
node <katalog tego skilla>/../sztab/szacuj.mjs --prompty N --projekt <nazwa repo>
node <katalog tego skilla>/../sztab/szacuj.mjs --prompty N      # cały log, wszystkie projekty
node <katalog tego skilla>/../sztab/szacuj.mjs --agenci         # ile pracy mieści się w jednym agencie
node <katalog tego skilla>/../sztab/szacuj.mjs --sesje          # kiedy sesje przekraczały 150 tys. kontekstu
```

- `--tok N`, gdy sam umiesz ocenić tokeny (np. z poprzedniego podobnego zadania z `--zadania`);
  `--linie N` zamiast `--prompty`, gdy łatwiej ocenić rozmiar w liniach (najmniej wiarygodne);
  `--json`, gdy trzeba przeliczyć albo porównać warianty.
- Projekt ma mniej niż ~20 wpisów w logu — użyj całego logu i powiedz to wprost.
- Plan z wariantami — policz każdy wariant osobno.
- Zadanie ma id w trackerze (`MNG-140`) — zapisz wybrany wariant przy nim, dopisując
  `--zapisz MNG-140` (razem z `--projekt <nazwa repo>`, żeby id z innych repo się nie mieszały). Przy
  domknięciu orkiestrator porówna go z faktycznymi tokenami (`--zamknij`).
- Wynik ma linię „Po kalibracji” (gdy są co najmniej 3 zamknięte zadania z szacunkiem w tokenach) —
  podawaj ją jako główną liczbę: to szacunek poprawiony o to, ile dotąd faktycznie kosztowały zadania
  wobec szacunków.
- Wpisy sprzed v2 nie rozdzielają cache, więc skrypt je pomija i pisze, ile (`N wpisów sprzed v2 …`).

## 3. Odpowiedź

Prosty język, krótkie zdania. Dla planu (albo każdego wariantu):

1. **Tokeny:** `~800 tys. tok. pracy` (zakres; po kalibracji, jeśli jest) · `~5 promptów`.
2. **Podział:** co w głównej sesji, co w agentach (typ × liczba), czy sesja zmieści się poniżej 150 tys.
   kontekstu, czy w połowie zaproponować handoff albo podsesję.
3. **Podstawa:** z ilu wpisów logu (i którego projektu albo całego logu), czy z kalibracją.
4. **Koszt:** `≈$3–4` (cennik API) — drugorzędnie.
5. **Największe ryzyko:** np. testy w przeglądarce, przegląd Opusem, workflow.
6. Warianty: jedna linia porównania, który tańszy i o ile.

## 4. Zasady

- **Nigdy godziny, dni ani tygodnie.** Miarą są tokeny, kontekst i prompty, USD obok.
- Wynik `--prompty` dotyczy pracy głównej sesji. Pracę agentów weź z `--agenci` (mediana i p75 tokenów
  na agenta danego typu) i dodaj osobno; planowany **workflow** mnóż przez liczbę agentów.
- Pusty log — podaj rozmiar w promptach i agentach **bez liczb tokenów i kwot** i napisz, że log
  zapełnia się sam z każdym promptem.
