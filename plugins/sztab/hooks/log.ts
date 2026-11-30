import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, TurnCompleteInput } from 'claude-code'

import type { WpisLogu } from '../types'
import { skladniki } from './cennik'

// Globalny, międzyprojektowy log promptów: jedna linia JSON na turę głównej sesji.
// Z niego skill liczy szacunki pracy w tokenach i USD (skills/sztab/szacuj.mjs) zamiast godzin.
// Plik na miesiąc, żeby żaden nie dobił do limitu 4 MiB odczytu `$.fs.read`.
const KATALOG = '.claude/pawers'
const PROMPT_MAX = 160
// Nieśledzone pliki liczymy po liniach; większych i dalszych nie czytamy.
const NOWE_MAX = 40
const NOWY_BAJTY = 512 * 1024

type Stan = Record<string, [number, number]>


const start = atom({ plugin: 'sztab', key: 'logStart' } as const, null)
// Koszt sesji przy ostatnim wpisie. Workflow i agenci w tle wydają też między turami: liczymy od
// ostatniego wpisu, nie od startu tury, żeby nic nie przepadło (trafia do następnego promptu).
const ostatniUsd = atom({ plugin: 'sztab', key: 'logUsd' } as const, null)
// Subagenci z pętli głównej od ostatniego wpisu: liczba i szacunek kosztu (jak `ostatniUsd`, liczone od wpisu do wpisu).
const logAgenci = atom({ plugin: 'sztab', key: 'logAgenci' } as const, { liczba: 0, usd: 0 })
// Zaplanowany prompt czeka na swoją turę (prompt.submit i session.receive niosą origin, turn.start nie).
const logOrigin = atom({ plugin: 'sztab', key: 'logOrigin' } as const, false)
// Koszt pętli głównej w sesji po składnikach; czyta je przypomnienie (hooks/przypomnienie.ts).
const sesjaSkl = atom({ plugin: 'sztab', key: 'sesjaSkl' } as const, { we: 0, zapis: 0, odczyt: 0, wy: 0 })
// Szczyt kontekstu i liczba kroków (żądań do modelu) po id agenta od ostatniego odczytu; klucz '' to pętla główna.
const ctxMaxTury = atom({ plugin: 'sztab', key: 'logCtxMax' } as const, {})

export async function policzAgenta($: EngineInterface): Promise<void> {
  await update($, logAgenci, a => ({ ...a, liczba: a.liczba + 1 }))
}

export async function kosztAgenta($: EngineInterface, usd: number): Promise<void> {
  await update($, logAgenci, a => ({ ...a, usd: a.usd + usd }))
}

// Wołane z hooków prompt.submit (repo.tsx ma jedyny bez matchera) i session.receive.
export async function zapamietajOrigin($: EngineInterface, kind: string | undefined): Promise<void> {
  if (kind === 'scheduled-trigger') await update($, logOrigin, () => true)
}

async function git($: EngineInterface, argv: string[]): Promise<string | null> {
  try {
    const r = await $.process.run(['git', ...argv], { timeoutMs: 10000 })
    return r.exitCode === 0 ? r.stdout : null
  } catch {
    return null
  }
}

function linie(text: string): number {
  if (!text) return 0
  const n = text.split('\n').length
  return text.endsWith('\n') ? n - 1 : n
}

// Dodane/usunięte linie każdego pliku względem commita `base`, razem z nieśledzonymi (jako dodane).
export async function stanRepo($: EngineInterface, base: string): Promise<Stan | undefined> {
  const out = await git($, ['diff', '--numstat', base])
  if (out === null) return undefined
  const stan: Stan = {}
  for (const row of out.split('\n')) {
    const [a, d, ...p] = row.split('\t')
    if (!p.length) continue
    // Pliki binarne mają "-": liczymy je jako zmianę bez linii.
    stan[p.join('\t')] = [Number(a) || 0, Number(d) || 0]
  }
  const nowe = (await git($, ['ls-files', '--others', '--exclude-standard'])) ?? ''
  for (const path of nowe.split('\n').filter(Boolean).slice(0, NOWE_MAX)) {
    try {
      const s = await $.fs.stat(path)
      stan[path] = [s.size > NOWY_BAJTY ? 0 : linie(await $.fs.read(path)), 0]
    } catch {
      stan[path] = [0, 0]
    }
  }
  return stan
}

// Różnica dwóch stanów: ile linii przybyło i ubyło w tej turze, w ilu plikach.
export function roznica(przed: Stan, po: Stan): { pliki: number; plus: number; minus: number } {
  let pliki = 0
  let plus = 0
  let minus = 0
  for (const path of new Set([...Object.keys(przed), ...Object.keys(po)])) {
    const [a0, d0] = przed[path] ?? [0, 0]
    const [a1, d1] = po[path] ?? [0, 0]
    if (a0 === a1 && d0 === d1 && (path in przed) === (path in po)) continue
    pliki += 1
    // Cofnięcie dodanej linii to „ubyło”, cofnięcie usuniętej to „przybyło”.
    const da = a1 - a0
    const dd = d1 - d0
    plus += Math.max(0, da) + Math.max(0, -dd)
    minus += Math.max(0, dd) + Math.max(0, -da)
  }
  return { pliki, plus, minus }
}

function krotko(text: string): string {
  const t = text.replace(SEKRET_RE, '[sekret]').replace(/\s+/g, ' ').trim()
  return t.length > PROMPT_MAX ? `${t.slice(0, PROMPT_MAX)}…` : t
}

async function kosztSesji($: EngineInterface): Promise<number | undefined> {
  try {
    return (await $.session.usage()).cost?.usd
  } catch {
    return undefined
  }
}

async function kontekstSesji($: EngineInterface): Promise<number | undefined> {
  try {
    return (await $.session.usage()).context?.tokens
  } catch {
    return undefined
  }
}

async function katalogDomowy($: EngineInterface): Promise<string | undefined> {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
  return home ? home.replace(/\\/g, '/') : undefined
}

// Plik miesiąca z danym przedrostkiem: `log` (tury głównej sesji) albo `agenci` (tury subagentów).
async function plikLogu($: EngineInterface, t: number, przedrostek = 'log'): Promise<string | undefined> {
  const home = await katalogDomowy($)
  if (!home) return undefined
  const d = new Date(t)
  const mies = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  return `${home}/${KATALOG}/${przedrostek}-${mies}.jsonl`
}

// Id i nazwa bieżącej sesji. Id zmienia się po /clear, więc czytamy go przy każdym wpisie. Nazwę nadaje
// właściciel (`name` w `~/.claude/sessions/<pid>.json`); bez niej bierzemy katalog sesji. Nigdy nie rzuca.
export async function infoSesji($: EngineInterface): Promise<{ id: string; nazwa: string }> {
  const id = await $.session.id().catch(() => '')
  let nazwa = ''
  try {
    const home = await katalogDomowy($)
    if (home && id) {
      const dir = `${home}/.claude/sessions`
      for (const f of await $.fs.list(dir)) {
        if (f.kind !== 'file' || !f.name.endsWith('.json')) continue
        try {
          const j = JSON.parse(await $.fs.read(`${dir}/${f.name}`)) as { sessionId?: unknown; name?: unknown }
          if (j.sessionId !== id) continue
          if (typeof j.name === 'string') nazwa = j.name.trim()
          break
        } catch {
          // następny plik
        }
      }
    }
  } catch {
    // brak katalogu sesji: nazwa z katalogu roboczego
  }
  if (!nazwa) nazwa = nazwaProjektu((await $.session.cwd().catch(() => '')).replace(/\\/g, '/').replace(/\/+$/, ''))
  return { id, nazwa }
}

// „«nazwa» (pierwsze 6 znaków id)”: po tym właściciel rozpoznaje sesję w toaście i w logu.
export function podpisSesji(i: { id: string; nazwa: string }): string {
  return [i.nazwa ? `«${i.nazwa}»` : '', i.id ? `(${i.id.slice(0, 6)})` : ''].filter(Boolean).join(' ')
}

// Szczyt kontekstu i kroki jednej pętli od ostatniego odczytu; bez zerowania (do podglądu w panelu).
export async function ctxPetli($: EngineInterface, klucz: string): Promise<{ ctx: number; kroki: number } | undefined> {
  return (await read($, ctxMaxTury))[klucz]
}

// To samo, ale zeruje: następna tura (albo następne wznowienie agenta) liczy szczyt od nowa.
async function zabierzCtx($: EngineInterface, klucz: string): Promise<{ ctx: number; kroki: number } | undefined> {
  const dotad = (await read($, ctxMaxTury))[klucz]
  if (dotad) {
    await update($, ctxMaxTury, a => {
      const reszta = { ...a }
      delete reszta[klucz]
      return reszta
    })
  }
  return dotad
}

// Katalog repo (dla worktree `.claude/worktrees/x`: katalog nad wspólnym `.git`) albo katalog sesji.
async function katalogRepo($: EngineInterface): Promise<string> {
  const common = (await git($, ['rev-parse', '--path-format=absolute', '--git-common-dir']))?.trim().replace(/\\/g, '/')
  const repo = common?.endsWith('/.git') ? common.slice(0, -5) : undefined
  const top = repo || (await git($, ['rev-parse', '--show-toplevel']))?.trim()
  return (top || (await $.session.cwd())).replace(/\\/g, '/').replace(/\/+$/, '')
}

function nazwaProjektu(dir: string): string {
  return dir.split('/').pop() || dir
}

// Id zadania w stylu trackera (MNG-140), jak w opisach agentów.
const ID_RE = /(?<![A-Za-z0-9])([A-Z][A-Z0-9]*-\d+)(?![A-Za-z0-9])/g

type Zadanie = { id: string; stan: string }

// Zadania z pliku panelu: najpierw katalog sesji (worktree może mieć własny), potem katalog repo.
async function wczytajZadania($: EngineInterface, repo: string): Promise<Zadanie[]> {
  for (const path of ['zadania/zadania.json', '.claude/zadania.json', `${repo}/zadania/zadania.json`, `${repo}/.claude/zadania.json`]) {
    try {
      return (JSON.parse(await $.fs.read(path)) as { zadania?: Zadanie[] }).zadania ?? []
    } catch {
      // następny kandydat
    }
  }
  return []
}

// Do którego zadania należy tura: id z promptu znane z pliku zadań albo z prefiksem trackera z tego
// pliku (MNG-200 przy zadaniach MNG-…), inaczej jedyne zadanie w toku; kilka w toku = lista.
// Id spoza pliku z obcym prefiksem (UTF-8, ISO-8601, SHA-256) nigdy nie są zadaniem.
export function zadanieTury(ids: string[], zadania: Zadanie[]): Pick<WpisLogu, 'zadanie' | 'zadania'> {
  const znane = new Set(zadania.map(z => z.id))
  const prefiksy = new Set(zadania.map(z => z.id.replace(/-\d+$/, '')))
  const zPromptu = ids.filter(id => znane.has(id))
  if (zPromptu.length === 1) return { zadanie: zPromptu[0] }
  const zPrefiksem = ids.filter(id => prefiksy.has(id.replace(/-\d+$/, '')))
  if (zPromptu.length === 0 && zPrefiksem.length === 1) return { zadanie: zPrefiksem[0] }
  const wToku = zadania.filter(z => z.stan === 'w-toku').map(z => z.id)
  if (wToku.length === 1) return { zadanie: wToku[0] }
  if (wToku.length > 1) return { zadania: wToku }
  return {}
}

// Wklejony klucz nie powinien trafić do logu otwartym tekstem.
const SEKRET_RE = /\b(sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abp]-[A-Za-z0-9-]{10,}|AKIA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]+)/g

async function dopisz($: EngineInterface, wpis: WpisLogu): Promise<void> {
  await dopiszDo($, await plikLogu($, Date.parse(wpis.t)), wpis)
}

async function dopiszDo($: EngineInterface, path: string | undefined, wpis: object): Promise<void> {
  if (!path) return
  let dotad = ''
  try {
    dotad = await $.fs.read(path)
  } catch {
    // Plik jest, ale nie da się go przeczytać (blokada, limit 4 MiB): nie nadpisujemy go jedną linią.
    if (await $.fs.exists(path).catch(() => true)) return
  }
  try {
    await $.fs.write(path, `${dotad}${JSON.stringify(wpis)}\n`)
  } catch {
    // brak zapisu w katalogu domowym: wpis przepada, sesja działa dalej
  }
}

export const registerLog: Register = on => {
  on('turn.start', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId !== undefined) return result
    const [t, usd, head] = await Promise.all([$.clock.now(), kosztSesji($), git($, ['rev-parse', 'HEAD'])])
    const base = head?.trim() || undefined
    const stan = base ? await stanRepo($, base) : undefined
    const ids = [...new Set([...e.text.matchAll(ID_RE)].map(m => m[1]!))].slice(0, 5)
    const zaplanowana = await read($, logOrigin)
    if (zaplanowana) await update($, logOrigin, () => false)
    await update($, start, () => ({ turnId: e.turnId, prompt: krotko(e.text), t, usd, base, stan, ids, zaplanowana }))
    return result
  }).catch(($, e, next) => next(e))

  // Zapas dla zadań, które omijają prompt.submit.
  on('session.receive', async ($, e, next) => {
    await zapamietajOrigin($, e.origin.kind)
    return next(e)
  }).catch(($, e, next) => next(e))

  // Kontekst w kroku = wszystko, co poszło do modelu w jednym żądaniu (wejście + cache). Zapisujemy szczyt
  // i liczbę kroków osobno dla pętli głównej ('') i każdego subagenta; czyta je turn.complete.
  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    const u = result.usage
    if (u) {
      const ctx = u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens
      const klucz = e.agentId ?? ''
      await update($, ctxMaxTury, a => ({ ...a, [klucz]: { ctx: Math.max(a[klucz]?.ctx ?? 0, ctx), kroki: (a[klucz]?.kroki ?? 0) + 1 } }))
    }
    return result
  }).catch(async function* ($, e, next) {
    return yield* next(e)
  })
}

// Prompt z powiadomienia systemowego (nie od właściciela).
const POWIADOMIENIE_RE = /^<(system-reminder|task-notification|cross-session-message|command-message)>/
// Tura z takim przyrostem w repo zwykle nie jest zwykłą pracą (import, generowanie, scalenie).
const ODSTEP_COMMITY = 50
const ODSTEP_LINIE = 20000

// Wołane z jedynego hooka `turn.complete` w register.tsx (host nie przyjmuje drugiego bez matchera).
export async function logTurnComplete($: EngineInterface, e: TurnCompleteInput): Promise<void> {
  if (e.agentId !== undefined) return
  // Szczyt kontekstu tej tury; zerujemy też wtedy, gdy wpisu nie będzie, żeby nie przechodził na następną turę.
  const ck = await zabierzCtx($, '')
  const s = await read($, start)
  if (!s || s.turnId !== e.turnId) return
  await update($, start, () => null)
  if (e.usage) {
    const skl = skladniki(e.usage, '')
    await update($, sesjaSkl, a => ({ we: a.we + skl.we, zapis: a.zapis + skl.zapis, odczyt: a.odczyt + skl.odczyt, wy: a.wy + skl.wy }))
  }
  void (async () => {
    const [t, usd, repo, ctx, sesja] = await Promise.all([$.clock.now(), kosztSesji($), katalogRepo($), kontekstSesji($), infoSesji($)])
    const u = e.usage
    const wpis: WpisLogu = {
      t: new Date(s.t).toISOString(),
      projekt: nazwaProjektu(repo),
      prompt: s.prompt,
      koniec: e.reason,
      min: Math.round(((t - s.t) / 60000) * 10) / 10,
    }
    // Koszt sesji z hosta liczy też subagentów i workflow; bez niego nie zgadujemy.
    const od = (await read($, ostatniUsd)) ?? s.usd
    // Licznik sesji mógł się wyzerować (nowa sesja w tym samym procesie): wtedy liczymy od zera.
    if (usd !== undefined && od !== undefined) wpis.usd = Math.round((usd >= od ? usd - od : usd) * 10000) / 10000
    if (usd !== undefined) await update($, ostatniUsd, () => usd)
    if (u) {
      wpis.v = 2
      wpis.tokWe = u.input_tokens
      wpis.tokZapis = u.cache_creation_input_tokens
      wpis.tokOdczyt = u.cache_read_input_tokens
      wpis.tokWy = u.output_tokens
      wpis.model = u.model
    }
    if (ctx !== undefined) wpis.ctx = ctx
    if (sesja.id) wpis.sesja = sesja.id
    if (sesja.nazwa) wpis.nazwa = sesja.nazwa
    if (ck) {
      wpis.ctxMax = ck.ctx
      wpis.kroki = ck.kroki
    }
    if (POWIADOMIENIE_RE.test(s.prompt)) wpis.powiadomienie = true
    // Agenci od poprzedniego wpisu (też ci, którzy skończyli między turami); zerujemy po odczycie.
    const ag = await read($, logAgenci)
    if (ag.liczba > 0) {
      await update($, logAgenci, () => ({ liczba: 0, usd: 0 }))
      wpis.agenci = ag.liczba
      wpis.agenciUsd = Math.round(ag.usd * 10000) / 10000
    }
    if (s.zaplanowana) wpis.zaplanowana = true
    if (s.base && s.stan) {
      const po = await stanRepo($, s.base)
      if (po) Object.assign(wpis, roznica(s.stan, po))
      const head = (await git($, ['rev-parse', 'HEAD']))?.trim()
      if (head && head !== s.base) {
        const n = Number((await git($, ['rev-list', '--count', `${s.base}..${head}`]))?.trim())
        if (n > 0) wpis.commity = n
      }
    }
    if ((wpis.commity ?? 0) > ODSTEP_COMMITY || (wpis.plus ?? 0) + (wpis.minus ?? 0) > ODSTEP_LINIE) wpis.odstep = true
    Object.assign(wpis, zadanieTury(s.ids ?? [], await wczytajZadania($, repo)))
    await dopisz($, wpis)
  })().catch(() => undefined)
}

// Osobny log tur subagentów ~/.claude/pawers/agenci-RRRR-MM.jsonl: jedna linia na `turn.complete` agenta.
// Wołane z hooka `turn.complete` w register.tsx; bez `e.usage` nic nie zapisuje. Nazwy pól czyta skrypt szacuj.mjs.
export async function logAgentTurn(
  $: EngineInterface,
  e: TurnCompleteInput,
  meta: { opis: string; typ: string; model: string; zadanie?: string; minuty: number; status: string; usd: number },
): Promise<void> {
  if (!e.agentId) return
  // Zerujemy szczyt też wtedy, gdy wpisu nie będzie, żeby nie przechodził na następne wznowienie agenta.
  const ck = await zabierzCtx($, e.agentId)
  const u = e.usage
  if (!u) return
  const [t, repo, sesja] = await Promise.all([$.clock.now(), katalogRepo($), infoSesji($)])
  const linia: Record<string, unknown> = {
    t: new Date(t).toISOString(),
    agent: e.agentId,
    sesja: sesja.id,
    nazwa: sesja.nazwa,
    projekt: nazwaProjektu(repo),
  }
  if (meta.zadanie) linia.zadanie = meta.zadanie
  Object.assign(linia, {
    typ: meta.typ,
    model: meta.model,
    opis: meta.opis.slice(0, 80),
    status: meta.status,
    min: Math.round(meta.minuty * 10) / 10,
    tokWe: u.input_tokens,
    tokZapis: u.cache_creation_input_tokens,
    tokOdczyt: u.cache_read_input_tokens,
    tokWy: u.output_tokens,
    ctxMax: ck?.ctx ?? 0,
    kroki: ck?.kroki ?? 0,
    usd: Math.round(meta.usd * 10000) / 10000,
  })
  await dopiszDo($, await plikLogu($, t, 'agenci'), linia)
}
