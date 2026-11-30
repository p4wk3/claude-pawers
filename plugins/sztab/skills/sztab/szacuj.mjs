#!/usr/bin/env node
// Metryka pracy z globalnych logów Sztabu (~/.claude/pawers/log-RRRR-MM.jsonl: tury głównej sesji,
// agenci-RRRR-MM.jsonl: tury subagentów): ile tokenów pracy kosztuje prompt, zadanie i agent oraz jak
// rośnie kontekst sesji. Miarą są tokeny nowej pracy (wejście + zapis cache + wyjście, bez odczytów
// cache) i rozmiar kontekstu; USD jest drugorzędne, linie kodu najmniej ważne.
//
//   node szacuj.mjs                      podsumowanie: wszystkie projekty i podział na projekty
//   node szacuj.mjs --sesje              sesje: kontekst na początku i końcu, próg 150 tys., tokeny, agenci
//   node szacuj.mjs --agenci             ile pracy mieści się w jednym agencie (per typ i model)
//   node szacuj.mjs --tok 800000         szacunek w tokenach nowej pracy (z kalibracją, gdy jest)
//   node szacuj.mjs --prompty 12         szacunek pracy na ~12 promptów (mniej ważne)
//   node szacuj.mjs --linie 400          szacunek zmiany o ~400 linii (mało wiarygodne)
//   node szacuj.mjs --projekt mnghub     tylko jeden projekt (też razem z pozostałymi flagami)
//   node szacuj.mjs --dni 30             tylko ostatnie 30 dni
//   node szacuj.mjs --json               to samo jako JSON
//   node szacuj.mjs --tok 800000 --zapisz MNG-140   szacunek zapisany przy zadaniu (szacunki.jsonl)
//   node szacuj.mjs --zadanie MNG-140    faktyczne tokeny zadania (orkiestrator + agenci) wobec szacunku
//   node szacuj.mjs --zadania            zadania z tokenami z logów, szacunkiem i odchyleniem
//   node szacuj.mjs --zamknij MNG-140    zadanie skończone: zapisuje jego faktyczne tokeny do kalibracji
//
// PAWERS_DIR zmienia katalog z logami (domyślnie ~/.claude/pawers), np. do testów na próbkach.
//
// Kalibracja: przy co najmniej 3 zamkniętych zadaniach z szacunkiem w tokenach każdy nowy szacunek
// dostaje wersję skorygowaną o medianę (faktyczne / szacowane tokeny) z tych zadań. USD służy do
// kalibracji tylko wtedy, gdy zadań z tokenami jest za mało.
import { appendFileSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const DIR = process.env.PAWERS_DIR || join(homedir(), '.claude', 'pawers')
const PROG_CTX = 150000

const args = process.argv.slice(2)
// Flaga z wartością: brak wartości albo kolejna flaga zamiast niej = błąd, nie cichy zapis pod złym id.
const opt = name => {
  const i = args.indexOf(`--${name}`)
  if (i === -1) return undefined
  const v = args[i + 1]
  if (v === undefined || v.startsWith('--')) {
    console.error(`--${name} wymaga wartości.`)
    process.exit(1)
  }
  return v
}
const projekt = opt('projekt')
const tokCel = Number(opt('tok')) || undefined
const linieCel = Number(opt('linie')) || undefined
const promptyCel = Number(opt('prompty')) || undefined
const dni = Number(opt('dni')) || undefined
const jakoJson = args.includes('--json')
const zapisz = opt('zapisz')
const zadanieId = opt('zadanie')
const listaZadan = args.includes('--zadania')
const listaSesji = args.includes('--sesje')
const listaAgentow = args.includes('--agenci')
const zamknij = opt('zamknij')
const SZACUNKI = join(DIR, 'szacunki.jsonl')

function czytajJsonl(path) {
  try {
    return readFileSync(path, 'utf8').split('\n').filter(l => l.trim()).flatMap(l => {
      try {
        return [JSON.parse(l)]
      } catch {
        return [] // ucięta linia: pomijamy
      }
    })
  } catch {
    return [] // brak pliku: brak danych
  }
}

function wczytaj(wzor) {
  let pliki = []
  try {
    pliki = readdirSync(DIR).filter(f => wzor.test(f)).sort()
  } catch {
    // brak katalogu: brak danych
  }
  return pliki.flatMap(f => czytajJsonl(join(DIR, f)))
}

let wpisy = wczytaj(/^log-\d{4}-\d{2}\.jsonl$/)
let agenciLog = wczytaj(/^agenci-\d{4}-\d{2}\.jsonl$/)
// Tokeny zadań liczymy z całego logu (bez filtra --dni); z --projekt tylko z tego projektu, żeby
// zadania o tym samym id w różnych repo się nie mieszały.
const calyLog = projekt ? wpisy.filter(w => w.projekt === projekt) : wpisy
const calyAgenci = projekt ? agenciLog.filter(a => a.projekt === projekt) : agenciLog
if (dni) {
  const od = Date.now() - dni * 86400000
  wpisy = wpisy.filter(w => Date.parse(w.t) >= od)
  agenciLog = agenciLog.filter(a => Date.parse(a.t) >= od)
}
if (projekt) {
  wpisy = wpisy.filter(w => w.projekt === projekt)
  agenciLog = agenciLog.filter(a => a.projekt === projekt)
}

// Wejście tury: od v2 `tokWe` to samo zwykłe wejście, cache jest osobno; starsze wpisy mają w `tokWe` całe wejście.
const we = w => (w.v >= 2 ? (w.tokWe ?? 0) + (w.tokZapis ?? 0) + (w.tokOdczyt ?? 0) : (w.tokWe ?? 0))
// Tokeny razem z odczytami cache (tylko tam, gdzie opis mówi „z cache”).
const tok = w => we(w) + (w.tokWy ?? 0)
// Tokeny nowej pracy: wejście + zapis cache + wyjście, bez odczytów cache (te tylko czytają ten sam kontekst).
// Wpisy sprzed v2 nie rozdzielają cache, więc ich pracy nie znamy.
const praca = w => (w.v >= 2 ? (w.tokWe ?? 0) + (w.tokZapis ?? 0) + (w.tokWy ?? 0) : undefined)
const pracaAgenta = a => (a.tokWe ?? 0) + (a.tokZapis ?? 0) + (a.tokWy ?? 0)
const sumaPracy = ws => ws.reduce((a, w) => a + (praca(w) ?? 0), 0)
const bezV2 = ws => ws.filter(w => praca(w) === undefined).length
const lin = w => (w.plus ?? 0) + (w.minus ?? 0)
// Rozmiar kontekstu tury: szczyt w turze, a w starszych wpisach koniec tury.
const kontekst = w => Math.max(w.ctxMax ?? 0, w.ctx ?? 0) || undefined
const maks = xs => (xs.length ? Math.max(...xs) : undefined)
const sumuj = (ws, f) => ws.reduce((a, w) => a + (f(w) ?? 0), 0)

function kwantyl(xs, q) {
  if (!xs.length) return undefined
  const s = [...xs].sort((a, b) => a - b)
  const i = (s.length - 1) * q
  const lo = Math.floor(i)
  return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo)
}

const r = (n, d = 2) => (n === undefined ? undefined : Math.round(n * 10 ** d) / 10 ** d)
const mnoz = (n, k, d = 2) => (n === undefined ? undefined : r(n * k, d))

function statystyki(ws) {
  // Powiadomienia systemowe nie są promptami człowieka: nie liczą się do promptów i median na prompt,
  // ale wchodzą do sum (tokeny, USD).
  const ludzkie = ws.filter(w => !w.powiadomienie)
  const zPraca = ludzkie.filter(w => praca(w) !== undefined)
  const zKosztem = ludzkie.filter(w => w.usd !== undefined)
  // Odstępstwa pomiarowe (ponad 50 commitów albo 20000 linii w turze) wypadają z każdej statystyki linii i commitów.
  const liniowe = ws.filter(w => !w.odstep)
  const kodowe = liniowe.filter(w => w.usd !== undefined && lin(w) > 0)
  const kodoweTok = kodowe.filter(w => praca(w) !== undefined)
  const sumUsdKod = sumuj(kodowe, w => w.usd)
  const sumLin = sumuj(kodowe, lin)
  const sumLinTok = sumuj(kodoweTok, lin)
  const naLinie = kodowe.map(w => w.usd / lin(w))
  const tokNaLinie = kodoweTok.map(w => praca(w) / lin(w))
  return {
    prompty: ludzkie.length,
    powiadomienia: ws.length - ludzkie.length,
    pominiete: bezV2(ws),
    tokPracy: sumaPracy(ws),
    tokNaPrompt: { p25: r(kwantyl(zPraca.map(praca), 0.25), 0), mediana: r(kwantyl(zPraca.map(praca), 0.5), 0), p75: r(kwantyl(zPraca.map(praca), 0.75), 0) },
    tokZCache: ws.reduce((a, w) => a + tok(w), 0),
    kontekst: { ctxMediana: r(kwantyl(ludzkie.map(w => w.ctx).filter(x => x !== undefined), 0.5), 0), ctxMax: maks(ws.map(kontekst).filter(x => x !== undefined)) },
    usd: r(sumuj(ws, w => w.usd)),
    usdNaPrompt: { p25: r(kwantyl(zKosztem.map(w => w.usd), 0.25), 3), mediana: r(kwantyl(zKosztem.map(w => w.usd), 0.5), 3), p75: r(kwantyl(zKosztem.map(w => w.usd), 0.75), 3) },
    // Najmniej ważne i mało wiarygodne: tokeny i koszt nie rosną z liczbą linii.
    liniowa: {
      promptyKodowe: kodowe.length,
      pominieteOdstepy: ws.length - liniowe.length,
      linie: { plus: sumuj(liniowe, w => w.plus), minus: sumuj(liniowe, w => w.minus) },
      commity: sumuj(liniowe, w => w.commity),
      // Średnia ważona (suma / suma linii) jest stabilniejsza niż mediana ilorazów przy małych diffach.
      usdNa100Linii: sumLin ? r((sumUsdKod / sumLin) * 100, 3) : undefined,
      usdNa100LiniiP25P75: [mnoz(kwantyl(naLinie, 0.25), 100, 3), mnoz(kwantyl(naLinie, 0.75), 100, 3)],
      tokNa100Linii: sumLinTok ? r((sumuj(kodoweTok, praca) / sumLinTok) * 100, 0) : undefined,
      tokNa100LiniiP25P75: [mnoz(kwantyl(tokNaLinie, 0.25), 100, 0), mnoz(kwantyl(tokNaLinie, 0.75), 100, 0)],
      liniiNaPrompt: r(kwantyl(kodowe.map(lin), 0.5), 0),
    },
  }
}

// Agent może mieć kilka linii w logu (kilka tur): sumujemy je po `agent`.
function grupujAgentow(ls) {
  const m = new Map()
  for (const a of ls) {
    const k = a.agent ?? a.t
    const g = m.get(k) ?? { agent: k, typ: a.typ, model: a.model, sesja: a.sesja, zadanie: a.zadanie, projekt: a.projekt, tok: 0, usd: 0, min: 0, kroki: 0, ctxMax: undefined, t: a.t }
    g.tok += pracaAgenta(a)
    g.usd += a.usd ?? 0
    g.min += a.min ?? 0
    g.kroki += a.kroki ?? 0
    g.ctxMax = maks([g.ctxMax, a.ctxMax].filter(x => x !== undefined))
    g.typ ??= a.typ
    g.model ??= a.model
    if (a.t > g.t) g.t = a.t
    m.set(k, g)
  }
  return [...m.values()]
}

// Ostatni szacunek każdego zadania i zadania zamknięte (`--zamknij`).
const zapisy = czytajJsonl(SZACUNKI).filter(x => !projekt || !x.projekt || x.projekt === projekt)
const szacunki = new Map(zapisy.filter(x => !x.zamkniete).map(x => [x.zadanie, x]))
const zamknieteZapisy = new Map(zapisy.filter(x => x.zamkniete).map(x => [x.zadanie, x]))

// Faktyczna praca zadania: tury orkiestratora przypisane do niego w logu (`zadanie`) i linie agentów
// z tym samym id. Tury z kilkoma zadaniami w toku (`zadania`) pokazujemy osobno jako niepewne, nie dzielimy ich.
function faktyczny(id) {
  const ws = calyLog.filter(w => w.zadanie === id)
  const niepewne = calyLog.filter(w => !w.zadanie && (w.zadania ?? []).includes(id))
  const ludzkie = ws.filter(w => !w.powiadomienie)
  const liniowe = ws.filter(w => !w.odstep)
  const agenty = grupujAgentow(calyAgenci.filter(a => a.zadanie === id))
  const wgTypu = {}
  for (const a of agenty) {
    const x = (wgTypu[a.typ ?? '?'] ??= { agentow: 0, tok: 0 })
    x.agentow++
    x.tok += a.tok
  }
  const tokOrk = sumaPracy(ws)
  const tokAg = agenty.reduce((a, g) => a + g.tok, 0)
  const pominiete = bezV2(ws)
  const t = ws.map(w => w.t).sort()
  return {
    zadanie: id,
    prompty: ludzkie.length,
    powiadomienia: ws.length - ludzkie.length,
    // Bez żadnej tury v2 i bez agentów tokenów nie znamy.
    tok: ws.length - pominiete > 0 || agenty.length ? tokOrk + tokAg : undefined,
    orkiestrator: { tury: ws.length, tok: tokOrk, pominiete, ctxMax: maks(ws.map(kontekst).filter(x => x !== undefined)) },
    agenci: { liczba: agenty.length, tok: tokAg, ctxMax: maks(agenty.map(g => g.ctxMax).filter(x => x !== undefined)), usd: r(agenty.reduce((a, g) => a + g.usd, 0)), wgTypu },
    // `usd` tury obejmuje już subagentów; `agenci.usd` to ta ich część, którą widać w logu agentów.
    usd: r(sumuj(ws, w => w.usd)),
    linie: sumuj(liniowe, lin),
    commity: sumuj(liniowe, w => w.commity),
    od: t[0],
    do: t[t.length - 1],
    niepewne: { prompty: niepewne.length, usd: r(sumuj(niepewne, w => w.usd)) },
  }
}

function porownanie(id) {
  const f = faktyczny(id)
  const sz = szacunki.get(id)
  const zm = zamknieteZapisy.get(id)
  // Zamknięte zadanie ma zapisane faktyczne tokeny; w toku liczymy na żywo z logu.
  const tokF = zm?.faktycznyTok ?? f.tok
  return {
    ...f,
    zamkniete: zamknieteZapisy.has(id),
    szacunek: sz,
    odchylenieTok: sz?.tok && tokF ? r(tokF / sz.tok) : undefined,
    odchylenie: sz?.usd && f.usd ? r(f.usd / sz.usd) : undefined,
  }
}

const zadaniaZLogu = [...new Set([...calyLog, ...calyAgenci].map(w => w.zadanie).filter(Boolean))]
const porownania = [...new Set([...zadaniaZLogu, ...szacunki.keys()])].map(porownanie)
// Zadanie w toku ma jeszcze niepełny koszt: do kalibracji tylko zamknięte.
const ilorazyTok = porownania.filter(p => p.zamkniete && p.odchylenieTok !== undefined).map(p => p.odchylenieTok)
const ilorazyUsd = porownania.filter(p => p.zamkniete && p.odchylenie !== undefined).map(p => p.odchylenie)
const kalibracja =
  ilorazyTok.length >= 3
    ? { jednostka: 'tok', mnoznik: r(kwantyl(ilorazyTok, 0.5)), zadan: ilorazyTok.length }
    : ilorazyUsd.length >= 3
      ? { jednostka: 'usd', mnoznik: r(kwantyl(ilorazyUsd, 0.5)), zadan: ilorazyUsd.length }
      : undefined

const wszystko = statystyki(wpisy)
const naProjekt = {}
for (const p of [...new Set(wpisy.map(w => w.projekt))].sort()) naProjekt[p] = statystyki(wpisy.filter(w => w.projekt === p))

// Jedna linia na sesję (z tur głównej sesji): kiedy kontekst przekroczył próg, ile pracy i ilu agentów.
function sesje(ws, ag) {
  const grupy = new Map()
  for (const w of ws) {
    if (!w.sesja) continue
    if (!grupy.has(w.sesja)) grupy.set(w.sesja, [])
    grupy.get(w.sesja).push(w)
  }
  const agenty = grupujAgentow(ag).filter(a => a.sesja)
  return [...grupy]
    .map(([id, ts]) => {
      ts.sort((a, b) => a.t.localeCompare(b.t))
      const ctxy = ts.map(w => w.ctx).filter(x => x !== undefined)
      const idx = ts.findIndex(w => (w.ctx ?? 0) > PROG_CTX)
      const moi = agenty.filter(a => a.sesja === id)
      return {
        sesja: id,
        nazwa: [...ts].reverse().find(w => w.nazwa)?.nazwa ?? id.slice(0, 6),
        projekt: ts[ts.length - 1].projekt,
        tury: ts.length,
        ctxPierwszy: ctxy[0],
        ctxOstatni: ctxy[ctxy.length - 1],
        ctxMax: maks(ts.map(kontekst).filter(x => x !== undefined)),
        turaPowyzejProgu: idx >= 0 ? idx + 1 : undefined,
        tokPracy: sumaPracy(ts),
        pominiete: bezV2(ts),
        agenci: { liczba: moi.length, tok: moi.reduce((a, g) => a + g.tok, 0) },
        ostatnio: ts[ts.length - 1].t,
      }
    })
    .sort((a, b) => b.ostatnio.localeCompare(a.ostatnio))
}

// Ile pracy mieści się w jednym agencie: rozkład tokenów (suma po liniach agenta), kontekstu i minut per typ i model.
function agenci(ls) {
  const grupy = new Map()
  for (const g of grupujAgentow(ls)) {
    const k = `${g.typ ?? '?'}|${g.model ?? '?'}`
    if (!grupy.has(k)) grupy.set(k, [])
    grupy.get(k).push(g)
  }
  return [...grupy]
    .map(([k, gs]) => {
      const [typ, model] = k.split('|')
      const ctx = gs.map(g => g.ctxMax).filter(x => x !== undefined)
      return {
        typ,
        model,
        agentow: gs.length,
        tokMediana: r(kwantyl(gs.map(g => g.tok), 0.5), 0),
        tokP75: r(kwantyl(gs.map(g => g.tok), 0.75), 0),
        ctxMaxMediana: r(kwantyl(ctx, 0.5), 0),
        ctxMax: maks(ctx),
        minMediana: r(kwantyl(gs.map(g => g.min), 0.5), 1),
      }
    })
    .sort((a, b) => b.agentow - a.agentow)
}

const sesjeWynik = sesje(wpisy, agenciLog)
const agenciWynik = agenci(agenciLog)

let szacunek
const L = wszystko.liniowa
if (tokCel) {
  szacunek = { tok: tokCel }
} else if (linieCel && L.usdNa100Linii !== undefined) {
  // Zakres z kwartyli ilorazów, rozciągnięty tak, by obejmował średnią ważoną.
  const c = L.usdNa100Linii
  const lo = Math.min(L.usdNa100LiniiP25P75[0] ?? c, c)
  const hi = Math.max(L.usdNa100LiniiP25P75[1] ?? c, c)
  const ct = L.tokNa100Linii
  const lot = ct === undefined ? undefined : Math.min(L.tokNa100LiniiP25P75[0] ?? ct, ct)
  const hit = ct === undefined ? undefined : Math.max(L.tokNa100LiniiP25P75[1] ?? ct, ct)
  szacunek = {
    linie: linieCel,
    tok: mnoz(ct, linieCel / 100, 0),
    tokZakres: ct === undefined ? undefined : [mnoz(lot, linieCel / 100, 0), mnoz(hit, linieCel / 100, 0)],
    usd: r((c * linieCel) / 100),
    usdZakres: [r((lo * linieCel) / 100), r((hi * linieCel) / 100)],
    prompty: L.liniiNaPrompt ? Math.max(1, Math.round(linieCel / L.liniiNaPrompt)) : undefined,
  }
} else if (promptyCel && (wszystko.usdNaPrompt.mediana !== undefined || wszystko.tokNaPrompt.mediana !== undefined)) {
  const tp = wszystko.tokNaPrompt
  const up = wszystko.usdNaPrompt
  szacunek = {
    prompty: promptyCel,
    tok: mnoz(tp.mediana, promptyCel, 0),
    tokZakres: tp.mediana === undefined ? undefined : [mnoz(tp.p25, promptyCel, 0), mnoz(tp.p75, promptyCel, 0)],
    usd: mnoz(up.mediana, promptyCel),
    usdZakres: up.mediana === undefined ? undefined : [mnoz(up.p25, promptyCel), mnoz(up.p75, promptyCel)],
  }
}

if (szacunek && kalibracja) {
  const m = kalibracja.mnoznik
  if (kalibracja.jednostka === 'tok' && szacunek.tok !== undefined) {
    szacunek.skorygowany = { tok: mnoz(szacunek.tok, m, 0), tokZakres: szacunek.tokZakres?.map(x => mnoz(x, m, 0)), ...kalibracja }
  } else if (kalibracja.jednostka === 'usd' && szacunek.usd !== undefined) {
    szacunek.skorygowany = { usd: mnoz(szacunek.usd, m), usdZakres: szacunek.usdZakres?.map(x => mnoz(x, m)), ...kalibracja }
  }
}
if (szacunek && !tokCel) szacunek.wpisow = wpisy.length

const tys = n => (n === undefined ? '—' : n >= 1e6 ? `${(n / 1e6).toFixed(1)} mln` : n >= 1e3 ? `${Math.round(n / 1e3)} tys.` : String(n))
const usd = n => (n === undefined ? '—' : `$${n}`)

if (zamknij) {
  const f = porownanie(zamknij)
  mkdirSync(DIR, { recursive: true })
  appendFileSync(SZACUNKI, `${JSON.stringify({ t: new Date().toISOString(), zadanie: zamknij, projekt, zamkniete: true, faktycznyTok: f.tok, faktyczny: f.usd, prompty: f.prompty })}\n`)
  console.log(
    `Zamknięto ${zamknij}: ${f.prompty} promptów, ` +
      (f.tok === undefined ? 'tokeny bez rozbicia (wpisy sprzed v2)' : `${tys(f.tok)} tok. pracy (orkiestrator ${tys(f.orkiestrator.tok)} + agenci ${tys(f.agenci.tok)})`) +
      `, ${usd(f.usd ?? 0)}` +
      (f.szacunek
        ? ` wobec szacunku ${f.szacunek.tok ? `${tys(f.szacunek.tok)} tok.` : usd(f.szacunek.usd)} (×${f.odchylenieTok ?? f.odchylenie ?? '—'}).`
        : ', bez szacunku.'),
  )
  process.exit(0)
}

if (zapisz) {
  if (!szacunek) {
    console.error('--zapisz wymaga --tok albo (z danymi w logu) --linie / --prompty.')
    process.exit(1)
  }
  mkdirSync(DIR, { recursive: true })
  appendFileSync(SZACUNKI, `${JSON.stringify({ t: new Date().toISOString(), zadanie: zapisz, projekt, ...szacunek })}\n`)
}

if (jakoJson) {
  const extra = zadanieId ? { zadanie: porownanie(zadanieId) } : listaZadan ? { zadania: porownania } : {}
  console.log(JSON.stringify({ katalog: DIR, filtr: { projekt, dni }, wszystko, naProjekt, szacunek, kalibracja, sesje: sesjeWynik, agenci: agenciWynik, ...extra }, null, 2))
  process.exit(0)
}

const pominieteInfo = n => (n ? `${n} wpisów sprzed v2 bez rozbicia tokenów pominięto` : undefined)

function wierszZadania(p) {
  const o = p.orkiestrator
  const a = p.agenci
  const typy = Object.entries(a.wgTypu)
    .map(([t, x]) => `${t} ${x.agentow}× ${tys(x.tok)}`)
    .join(', ')
  const tokTxt = p.tok === undefined ? 'tokeny bez rozbicia (wpisy sprzed v2)' : `${tys(p.tok)} tok. pracy`
  const podzial = `orkiestrator ${tys(o.tok)}` + (a.liczba ? ` + ${a.liczba} agentów ${tys(a.tok)} (${typy})` : '')
  const ctx = `kontekst max ${tys(o.ctxMax)}` + (a.liczba ? `, agent max ${tys(a.ctxMax)}` : '')
  const koszt = `${usd(p.usd)}` + (a.liczba ? ` (w tym agenci ${usd(a.usd)})` : '')
  const sz =
    (p.zamkniete ? 'zamknięte, ' : 'w toku, ') +
    (p.szacunek
      ? `szacunek ${p.szacunek.tok ? `${tys(p.szacunek.tok)} tok.` : usd(p.szacunek.usd)}` +
        (p.odchylenieTok ? `, faktycznie ×${p.odchylenieTok}` : !p.szacunek.tok && p.odchylenie ? `, faktycznie ×${p.odchylenie}` : '')
      : 'bez szacunku')
  const dod =
    (p.powiadomienia ? ` (+${p.powiadomienia} powiadomień)` : '') +
    (o.pominiete ? ` (${o.pominiete} tur sprzed v2 bez rozbicia pominięto)` : '') +
    (p.niepewne.prompty ? ` (+${p.niepewne.prompty} promptów wspólnych z innymi zadaniami, ${usd(p.niepewne.usd)})` : '')
  return `${p.zadanie}: ${p.prompty} promptów, ${tokTxt} [${podzial}], ${ctx}, ${koszt}, ${p.linie} linii, ${p.commity} commitów | ${sz}${dod}`
}
if (zadanieId) {
  console.log(wierszZadania(porownanie(zadanieId)))
  process.exit(0)
}
if (listaZadan) {
  if (!porownania.length) console.log('Brak zadań w logu: wpisy dostają id zadania z promptu albo z jedynego zadania w toku.')
  for (const p of porownania.sort((a, b) => (b.tok ?? 0) - (a.tok ?? 0) || (b.usd ?? 0) - (a.usd ?? 0))) console.log(wierszZadania(p))
  const brak = pominieteInfo(porownania.reduce((a, p) => a + p.orkiestrator.pominiete, 0))
  if (brak) console.log(brak)
  if (kalibracja) console.log(`Kalibracja: faktyczne ${kalibracja.jednostka === 'tok' ? 'tokeny' : 'USD'} = ×${kalibracja.mnoznik} szacunku (mediana z ${kalibracja.zadan} zadań).`)
  process.exit(0)
}

const dzien = t => (t ?? '').slice(0, 10)
if (listaSesji) {
  if (!sesjeWynik.length) console.log(`Brak sesji w logu${wpisy.length ? ' (wpisy bez id sesji, starsze niż 0.20.0)' : ''}.`)
  else console.log(`Sesje (${sesjeWynik.length}), od ostatnio aktywnej; próg kontekstu ${tys(PROG_CTX)}:`)
  for (const s of sesjeWynik) {
    console.log(
      `${s.nazwa}${projekt ? '' : ` [${s.projekt}]`}: ${s.tury} tur, ctx ${tys(s.ctxPierwszy)} → ${tys(s.ctxOstatni)} (max ${tys(s.ctxMax)}), ` +
        `próg ${tys(PROG_CTX)}: ${s.turaPowyzejProgu ? `tura ${s.turaPowyzejProgu}` : '-'}, ${tys(s.tokPracy)} tok. pracy, ` +
        `${s.agenci.liczba} agentów ${tys(s.agenci.tok)} tok., ostatnio ${dzien(s.ostatnio)}`,
    )
  }
  const brak = pominieteInfo(sesjeWynik.reduce((a, s) => a + s.pominiete, 0))
  if (brak) console.log(brak)
  process.exit(0)
}
if (listaAgentow) {
  if (!agenciWynik.length) console.log('Brak agentów w logu (agenci-RRRR-MM.jsonl powstaje od wersji 0.20.0).')
  else console.log('Agenci wg typu i modelu (tokeny pracy = suma po liniach agenta):')
  for (const g of agenciWynik) {
    console.log(
      `${g.typ} (${g.model}): ${g.agentow} agentów, tokeny mediana ${tys(g.tokMediana)} (p75 ${tys(g.tokP75)}), ` +
        `kontekst mediana ${tys(g.ctxMaxMediana)} (max ${tys(g.ctxMax)}), mediana ${g.minMediana ?? '—'} min`,
    )
  }
  process.exit(0)
}

if (!wpisy.length) {
  console.log(`Brak danych w ${DIR}. Log zapełnia mod Sztabu: jedna linia na każdy prompt głównej sesji.`)
  process.exit(0)
}

function wiersz(nazwa, s) {
  return (
    `${nazwa}: ${s.prompty} promptów${s.powiadomienia ? ` (+${s.powiadomienia} powiadomień)` : ''}, ${tys(s.tokPracy)} tok. pracy ` +
    `(z odczytami cache ${tys(s.tokZCache)}) | prompt: mediana ${tys(s.tokNaPrompt.mediana)} tok. ` +
    `(${tys(s.tokNaPrompt.p25)}–${tys(s.tokNaPrompt.p75)}) | kontekst: mediana ${tys(s.kontekst.ctxMediana)}, max ${tys(s.kontekst.ctxMax)} | ` +
    `${usd(s.usd)}, prompt mediana ${usd(s.usdNaPrompt.mediana)}`
  )
}
console.log(wiersz(projekt ?? 'Wszystkie projekty', wszystko))
if (!projekt) for (const [p, s] of Object.entries(naProjekt)) console.log(`  ${wiersz(p, s)}`)
const brak = pominieteInfo(wszystko.pominiete)
if (brak) console.log(brak)
if (szacunek) {
  const zakres = (x, f) => (x ? ` (zakres ${f(x[0])}–${f(x[1])})` : '')
  const czesci = [
    szacunek.tok ? `~${tys(szacunek.tok)} tok. pracy${zakres(szacunek.tokZakres, tys)}` : undefined,
    szacunek.linie ? `~${szacunek.linie} linii` : undefined,
    szacunek.prompty ? `~${szacunek.prompty} promptów` : undefined,
    szacunek.usd !== undefined ? `${usd(szacunek.usd)}${zakres(szacunek.usdZakres, usd)}` : undefined,
  ].filter(Boolean)
  console.log(`Szacunek: ${czesci.join(', ')}` + (szacunek.wpisow !== undefined ? ` [z ${szacunek.wpisow} wpisów]` : ''))
  if (szacunek.skorygowany) {
    const s = szacunek.skorygowany
    console.log(
      `Po kalibracji (×${kalibracja.mnoznik}, ${kalibracja.zadan} zadań): ` +
        (s.tok !== undefined ? `~${tys(s.tok)} tok. pracy${zakres(s.tokZakres, tys)}` : `${usd(s.usd)}${zakres(s.usdZakres, usd)}`),
    )
  }
  if (zapisz) console.log(`Zapisano szacunek przy ${zapisz}.`)
}
// Najmniej ważne: linie kodu. Tokeny i koszt tylko słabo zależą od liczby linii.
const wierszLinii = (nazwa, s) =>
  `  ${nazwa}: ${s.liniowa.promptyKodowe} promptów zmieniało kod, +${s.liniowa.linie.plus} −${s.liniowa.linie.minus} linii, ${s.liniowa.commity} commitów | ` +
  `100 linii: ${tys(s.liniowa.tokNa100Linii)} tok. pracy, ${usd(s.liniowa.usdNa100Linii)}` +
  (s.liniowa.pominieteOdstepy ? ` (pominięto ${s.liniowa.pominieteOdstepy} tur-odstępstw)` : '')
console.log('Linie kodu — mało wiarygodne:')
console.log(wierszLinii(projekt ?? 'Wszystkie projekty', wszystko))
if (!projekt) for (const [p, s] of Object.entries(naProjekt)) console.log(wierszLinii(p, s))
