# Pułapki — wspólna wiedza Sztabu

Sprawdzone pułapki techniczne ze wszystkich projektów: błędy z mylącym komunikatem, pułapki wersji,
nieudokumentowane zachowania. Orkiestrator Sztabu czyta stąd tylko to, co dotyczy bieżącego zadania,
i wkleja to do zleceń agentów. Folder jest w repo pluginu, więc synchronizuje się przez git (Mac i
Windows) i nie wychodzi do żadnej zewnętrznej usługi.

## Układ

- `INDEX.md` — jedna linia na wpis: `id | plik | tagi | tytuł`. Orkiestrator grepuje go po technologii.
- `<temat>.md` — wpisy jednego tematu (supabase, windows, caddy-dns-tls, docker-ci, rust-cargo,
  agenci-narzedzia, linux-serwery, wideo, blender). Plik powyżej ok. 150 linii dzielimy na podtematy.

## Format wpisu (po angielsku, najwyżej 6 linii)

```
## <prefiks>-<n> — <one-line title>
Symptom: <error text verbatim / what you see>
Cause: <why> (optional)
Fix: <what to do>
Tags: <tech>, <tech>, … · verified: RRRR-MM
```

Bez nazw projektów, klientów, hostów, adresów, ścieżek z nazwą użytkownika i sekretów.

## Zasady

- Nowy wpis tylko za zgodą właściciela, po sprawdzeniu `grep` w `INDEX.md`, czy podobny już jest.
- Po dodaniu wpisu dopisz linię w `INDEX.md` (ten sam `id`, plik, tagi, tytuł).
- Wpis, który okazał się błędny albo nieaktualny (np. naprawiony nową wersją narzędzia) — usuń albo
  popraw i zaktualizuj `verified`.
- Zmiany commituje i wypycha orkiestrator w repo `claude-pawers`.
