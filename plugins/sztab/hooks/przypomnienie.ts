import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { infoSesji, podpisSesji } from './log'

// Przypomnienie o koszcie sesji po commicie i pushu: tylko toast dla właściciela, bez notify
// i bez tekstu dla modelu (zero tokenów). Wołane z hooka tool.call w repo.tsx.
const USTAWIENIA = '.claude/sztab.json'
const KURS_PLN = 3.7
const TOAST_MS = 20000
const KONTEKST_DUZY = 150_000
const MIN_MS = 10 * 60 * 1000
const PUSH_USD = 0.5
const COMMIT_USD = 1

const przyp = atom({ plugin: 'sztab', key: 'przyp' } as const, { t: 0, usd: 0, commit: false })
const sesjaSkl = atom({ plugin: 'sztab', key: 'sesjaSkl' } as const, { we: 0, zapis: 0, odczyt: 0, wy: 0 })

export async function ustawienia($: EngineInterface): Promise<{ wlaczone: boolean; kurs: number }> {
  try {
    const cfg = JSON.parse(await $.fs.read(USTAWIENIA)) as { przypomnienia?: unknown; kursPln?: unknown }
    const kurs = typeof cfg.kursPln === 'number' && Number.isFinite(cfg.kursPln) && cfg.kursPln > 0 ? cfg.kursPln : KURS_PLN
    return { wlaczone: cfg.przypomnienia !== false, kurs }
  } catch {
    // brak pliku albo zły JSON = domyślnie włączone
    return { wlaczone: true, kurs: KURS_PLN }
  }
}

export function tekstPrzypomnienia(usd: number, kurs: number, skl: { we: number; zapis: number; odczyt: number; wy: number }, ctx: number | undefined, nowaSesja: boolean, projekt?: string, sesja?: string): string {
  const suma = skl.we + skl.zapis + skl.odczyt + skl.wy
  const proc = (x: number) => `${Math.round((x / suma) * 100)}%`
  const pln = (usd * kurs).toFixed(2).replace('.', ',')
  const czesci = [`Sesja${sesja ? ` ${sesja}` : ''}${projekt ? ` w ${projekt}` : ''}: $${usd.toFixed(2)} ≈ ${pln} zł`]
  if (suma > 0) czesci.push(`zapis ${proc(skl.zapis)}`, `odczyt ${proc(skl.odczyt)}`, `wyjście ${proc(skl.wy)} (pętla główna)`)
  if (ctx !== undefined) czesci.push(`kontekst ${Math.round(ctx / 1000)} tys. tokenów`)
  return `${czesci.join(' · ')}.${nowaSesja ? ' Zacznij nową sesję (/clear) albo /sztab:handoff.' : ''}`
}

// Nigdy nie rzuca: błąd przypomnienia nie może zablokować ani cofnąć polecenia gita.
export async function przypomnij($: EngineInterface, rodzaj: 'commit' | 'push', commitWPoleceniu: boolean): Promise<void> {
  try {
    const p = await read($, przyp)
    const bylCommit = p.commit || rodzaj === 'commit' || commitWPoleceniu
    if (bylCommit && !p.commit) await update($, przyp, a => ({ ...a, commit: true }))
    const { wlaczone, kurs } = await ustawienia($)
    if (!wlaczone) return
    const [t, u] = await Promise.all([$.clock.now(), $.session.usage()])
    const usd = u.cost?.usd
    if (usd === undefined) return
    // Licznik sesji mógł się wyzerować: wtedy liczymy od zera.
    const od = usd >= p.usd ? usd - p.usd : usd
    const minelo = t - p.t >= MIN_MS
    if (!(rodzaj === 'push' ? od >= PUSH_USD || minelo : od >= COMMIT_USD && minelo)) return
    await update($, przyp, () => ({ t, usd, commit: bylCommit }))
    const ctx = u.context?.tokens
    const nowaSesja = (ctx !== undefined && ctx > KONTEKST_DUZY) || (rodzaj === 'push' && bylCommit)
    // Nazwa katalogu sesji: toast widać w całej aplikacji, więc mówi, której sesji dotyczy.
    const cwd = await $.session.cwd().catch(() => '')
    const projekt = cwd.replace(/\\/g, '/').split('/').filter(Boolean).pop()
    const podpis = podpisSesji(await infoSesji($))
    $.ui.toast(tekstPrzypomnienia(usd, kurs, await read($, sesjaSkl), ctx, nowaSesja, projekt, podpis), { timeoutMs: TOAST_MS })
  } catch {
    // przypomnienie jest dodatkiem
  }
}
