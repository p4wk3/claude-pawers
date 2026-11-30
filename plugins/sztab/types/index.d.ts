export type AgentRow = {
  id: string
  description: string
  type: string
  model: string
  startedAt: number
  endedAt?: number
  status: string
  // Wejście + cache + wyjście ze wszystkich tur agenta.
  tokens: number
  // Ostatnia czynność z tool.call, po polsku ("czyta register.tsx").
  activity?: string
  // Początek odpowiedzi z turn.complete, do rozwinięcia pod wierszem.
  answer?: string
  // Szacunek kosztu w USD z cennika API (subskrypcja płaci inaczej; to miara skali).
  costUsd?: number
  // Szczyt kontekstu (tokeny) w którymkolwiek kroku agenta, z `turn.step` (hooks/log.ts).
  ctxMax?: number
  // Czas ostatniej czynności (tool.call); brak = od startu.
  lastActivityAt?: number
  // Toast o postoju już poszedł; kasuje go następna czynność.
  stallAlerted?: boolean
}

// Sumy na zadanie, zapisywane do .claude/sztab-koszty.json (narastająco między sesjami).
export type KosztZadania = { agenci: number; tokeny: number; kosztUsd: number; minuty: number }

export type CtxCategory = { name: string; tokens: number }

export type CtxSnap = {
  percent?: number
  tokens?: number
  window: number
  costUsd?: number
  categories: CtxCategory[]
  breakdownTotal?: number
  breakdownMax?: number
  compactAt?: number
  error?: string
}

export type ZadanieW = { id: string; tytul: string }

// Zadanie MVP do zrobienia, w kolejności pilności (w toku, potem priorytet).
export type ZadanieMvp = { id: string; tytul: string; stan: string; priorytet?: number }

// Cel z pola `cel` pliku zadań: postęp MVP i to, co go blokuje.
export type CelSnap = {
  nazwa: string
  termin?: string
  zrobione: number
  wszystkie: number
  pilne: ZadanieMvp[]
  // Zmiany scalone, a jeszcze niewdrożone (commity `wdrozenie.na..wdrozenie.z`); brak pola = nie liczymy.
  czeka?: number
}

// Wyciąg z pliku zadań bieżącego katalogu (format w README).
export type ZadaniaSnap = {
  wToku: ZadanieW[]
  tytuly: Record<string, string>
  doZrobienia: number
  doSprawdzenia: number
  zrobione: number
  cel: CelSnap | null
}

// Werdykt recenzenta z ostatniej linii `verdict: ok sha: <sha>`.
export type Werdykt = 'ok' | 'changes' | 'reject'

// pushed = jest już na upstreamie (pierwsze `ahead` commitów nie są).
export type RepoCommit = { sha: string; subject: string; when: string; pushed: boolean }

// Stan repo do sekcji „Repo”; null poza repozytorium gita.
export type RepoSnap = {
  branch: string
  // Brak = gałąź bez upstreamu.
  ahead?: number
  behind?: number
  files: number
  added: number
  removed: number
  commits: RepoCommit[]
  // Otwarty PR bieżącej gałęzi; ci brak = PR bez checków.
  pr?: { number: number; url: string; ci?: 'ok' | 'fail' | 'pending' }
}

declare module 'claude-code' {
  interface PluginState {
    sztab: {
      agents: AgentRow[]
      ctx: CtxSnap | null
      now: number
      zadania: ZadaniaSnap | null
      // Id gotowych agentów z rozwiniętym podglądem wyniku.
      open: string[]
      // Dzień (liczba dni od epoki, czas lokalny) do odliczania terminu celu.
      dzis: number
      // Zasady rozmowy w prompcie (.claude/sztab.json `rozmowa`); null = jeszcze nie czytane.
      rozmowa: boolean | null
      repo: RepoSnap | null
      // Werdykty recenzenta po sha (trwale w $.store wtyczki, pod kluczem repo).
      przeglady: Record<string, Werdykt>
      // Zgoda z ostatniego promptu właściciela, na jedno polecenie.
      zgoda: { bezPrzegladu: boolean; wdrazaj: boolean }
      // Katalog roboczy subagenta po id (z agent.spawn albo z `cd <ścieżka absolutna>` w jego poleceniach).
      // Bramka przeglądu przed main (.claude/sztab.json `bramka.main`, domyślnie włączona).
      bramkaMain: boolean
      // Początek bieżącej tury głównej sesji do globalnego logu (hooks/log.ts).
      logStart: LogStart | null
      // Koszt sesji (USD) przy ostatnim wpisie logu; null = jeszcze żadnego.
      logUsd: number | null
      // Subagenci zlecani z pętli głównej od ostatniego wpisu logu i ich szacunkowy koszt (USD).
      logAgenci: { liczba: number; usd: number }
      // Czy najbliższa tura wynika z zaplanowanego zadania (prompt.submit / session.receive).
      logOrigin: boolean
      // Przypomnienie przy commicie/pushu: czas i koszt sesji przy ostatnim, czy był commit w tej sesji.
      przyp: { t: number; usd: number; commit: boolean }
      // Koszt pętli głównej w tej sesji (USD) po składnikach, do udziałów w przypomnieniu.
      sesjaSkl: { we: number; zapis: number; odczyt: number; wy: number }
      // Szczyt kontekstu i liczba kroków (żądań do modelu) od ostatniego odczytu, po id agenta;
      // klucz '' to pętla główna (hooks/log.ts, hook `turn.step`).
      logCtxMax: Record<string, { ctx: number; kroki: number }>
      agentCwd: Record<string, string>
      // Id przebiegów workflow, dla których panel już otwarto (ostatnie 20).
      workflowRuns: string[]
    }
  }
}

// Linia globalnego logu ~/.claude/pawers/log-RRRR-MM.jsonl: jedna tura głównej sesji.
export type WpisLogu = {
  t: string
  projekt: string
  // Pierwsze 160 znaków promptu ("" = kontynuacja bez wpisanego tekstu).
  prompt: string
  koniec: string
  min: number
  // Przyrost kosztu sesji w tej turze (z subagentami), USD według cennika API.
  usd?: number
  // Wersja formatu: 2 = wejście rozbite na `tokWe`, `tokZapis`, `tokOdczyt`. Wpisy bez `v` mają w `tokWe`
  // całe wejście (zwykłe + cache).
  v?: 2
  // Tokeny samej pętli głównej. Od v2 `tokWe` to zwykłe wejście bez cache.
  tokWe?: number
  tokZapis?: number
  tokOdczyt?: number
  tokWy?: number
  // Rozmiar kontekstu (tokeny) na końcu tury.
  ctx?: number
  // Id i nazwa sesji (nazwa nadana przez właściciela, inaczej katalog sesji); id zmienia się po /clear.
  sesja?: string
  nazwa?: string
  // Szczyt kontekstu (tokeny) w którymś kroku tej tury i liczba kroków (żądań do modelu).
  ctxMax?: number
  kroki?: number
  // Prompt to powiadomienie systemowe (`<system-reminder>`, `<task-notification>`,
  // `<cross-session-message>`, `<command-message>`), nie tekst właściciela.
  powiadomienie?: true
  // Tura z dużym przyrostem w repo: ponad 50 commitów albo ponad 20000 zmienionych linii.
  odstep?: true
  // Subagenci zlecani z pętli głównej od poprzedniego wpisu i ich szacunkowy koszt (USD, cennik API).
  agenci?: number
  agenciUsd?: number
  // Tura z zaplanowanego zadania (harmonogram, /loop), nie z promptu właściciela.
  zaplanowana?: true
  model?: string
  // Zmiana w repo w tej turze, względem HEAD z jej początku (z nieśledzonymi plikami).
  pliki?: number
  plus?: number
  minus?: number
  commity?: number
  // Zadanie tej tury: id z promptu albo jedyne w toku; kilka w toku bez wskazania = lista.
  zadanie?: string
  zadania?: string[]
}

// Stan repo i kosztu z początku tury: plik -> [dodane, usunięte] względem `base`.
export type LogStart = {
  turnId: string
  prompt: string
  t: number
  usd?: number
  zaplanowana?: boolean
  base?: string
  stan?: Record<string, [number, number]>
  // Id zadań (MNG-140) wypisane w pełnym prompcie.
  ids?: string[]
}
