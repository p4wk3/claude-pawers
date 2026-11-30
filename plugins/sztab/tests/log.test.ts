import { expect, test } from 'claude-code/testing'

import { infoSesji, podpisSesji, roznica, zadanieTury } from '../hooks/log'

const settle = () => new Promise(r => (globalThis as unknown as { setTimeout: (f: () => void, ms: number) => void }).setTimeout(() => r(undefined), 50))

test('różnica stanów: nowe, zmienione i cofnięte linie', () => {
  const przed = { 'a.ts': [10, 2], 'b.ts': [5, 0], 'c.ts': [1, 1] } as Record<string, [number, number]>
  const po = { 'a.ts': [30, 2], 'c.ts': [1, 1], 'd.ts': [7, 0] } as Record<string, [number, number]>
  // a: +20; b: cofnięte 5 dodanych = −5; c: bez zmian; d: nowy +7.
  expect(roznica(przed, po)).toEqual({ pliki: 3, plus: 27, minus: 5 })
})

test('tura głównej sesji dopisuje linię do globalnego logu; tura subagenta nie', async ($, on) => {
  let usd = 1
  let diff = '3\t1\ta.ts\n'
  let head = 'aaa'
  on('process.run', ($: unknown, e: { argv: readonly string[] }) => {
    const cmd = e.argv.join(' ')
    let stdout = ''
    if (cmd === 'git rev-parse HEAD') stdout = `${head}\n`
    // Sesja w worktree: wpis ma iść pod nazwą repo, nie katalogu worktree.
    else if (cmd === 'git rev-parse --path-format=absolute --git-common-dir') stdout = 'C:/Users/u/projects/mnghub/.git\n'
    else if (cmd === 'git rev-parse --show-toplevel') stdout = 'C:/Users/u/projects/mnghub/.claude/worktrees/x\n'
    else if (cmd.startsWith('git diff --numstat')) stdout = diff
    else if (cmd.startsWith('git rev-list --count')) stdout = '2\n'
    else if (cmd.startsWith('git ls-files --others')) stdout = 'nowy.ts\n'
    return { value: { exitCode: 0, stdout, stderr: '' } } as never
  })
  on('fs.stat', () => ({ value: { kind: 'file', size: 20, mtimeMs: 0, isLink: false } }) as never)
  on('fs.exists', ($: unknown, e: { path: string }) => ({ value: e.path.replace(/\\/g, '/') in files }) as never)
  const files: Record<string, string> = {
    'nowy.ts': 'a\nb\n',
    // Plik zadań w katalogu repo (sesja w worktree nie ma własnego).
    'C:/Users/u/projects/mnghub/.claude/zadania.json': JSON.stringify({
      zadania: [
        { id: 'VIN-7', tytul: 'a', stan: 'w-toku' },
        { id: 'VIN-8', tytul: 'b', stan: 'do-zrobienia' },
      ],
    }),
  }
  on('fs.read', ($: unknown, e: { path: string }) => {
    const p = e.path.replace(/\\/g, '/')
    if (p in files) return { value: files[p] } as never
    throw new Error(`ENOENT ${e.path}`)
  })
  on('fs.write', ($: unknown, e: { path: string; text: string }) => {
    files[e.path.replace(/\\/g, '/')] = e.text
    return { value: undefined } as never
  })
  on('env.get', ($: unknown, e: { name: string }) => ({ value: e.name === 'USERPROFILE' ? 'C:\\Users\\u' : undefined }) as never)
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 1, window: 10, percent: 1 }, rateLimits: [], cost: { usd } } }) as never)
  on('session.cwd', () => ({ value: 'C:/Users/u/projects/mnghub' }) as never)
  on('session.id', () => ({ value: 'abcdef0123' }) as never)
  on('fs.list', () => ({
    value: [
      { name: '100.json', kind: 'file', size: 1, mtimeMs: 0, isLink: false },
      { name: '101.json', kind: 'file', size: 1, mtimeMs: 0, isLink: false },
    ],
  }) as never)
  files['C:/Users/u/.claude/sessions/100.json'] = JSON.stringify({ pid: 100, sessionId: 'inna', name: 'Cudza' })
  files['C:/Users/u/.claude/sessions/101.json'] = JSON.stringify({ pid: 101, sessionId: 'abcdef0123', name: 'Plan tokenów' })
  on('clock.now', () => ({ value: Date.UTC(2026, 10, 28, 9, 0) }) as never)
  on('turn.start', ($: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', ($: unknown, e: { answer: string }) => ({ text: e.answer }))

  await $.turn.start({ text: 'dodaj   listę\nwizyt', turnId: 't1' })
  usd = 1.45
  diff = '13\t4\ta.ts\n'
  head = 'bbb'
  await $.turn.complete({
    answer: 'ok',
    durationMs: 1000,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
    usage: { input_tokens: 100, cache_creation_input_tokens: 300, cache_read_input_tokens: 900, output_tokens: 50, model: 'claude-opus-5-5' },
  } as never)
  await settle()
  // Subagent nie pisze do logu.
  await $.turn.start({ text: 'x', turnId: 't2', agentId: 'a1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't2', agentId: 'a1', reason: 'answer' } as never)
  await settle()
  // Workflow w tle wydał $0.30 między turami: trafia do następnego wpisu, nie przepada.
  usd = 1.75
  await $.turn.start({ text: 'teraz VIN-8, klucz sk-abcdefghijklmnopqrstuv', turnId: 't3' })
  usd = 1.8
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't3', reason: 'answer' } as never)
  await settle()

  const log = files['C:/Users/u/.claude/pawers/log-2026-11.jsonl']
  expect(log).toBeDefined()
  const lines = log.trim().split('\n')
  expect(lines.length).toBe(2)
  const drugi = JSON.parse(lines[1])
  expect(drugi.usd).toBe(0.35)
  // Id z promptu wygrywa z zadaniem w toku; klucz nie trafia do logu.
  expect(drugi.zadanie).toBe('VIN-8')
  expect(drugi.prompt).toBe('teraz VIN-8, klucz [sekret]')
  expect(JSON.parse(lines[0])).toEqual({
    t: '2026-11-28T09:00:00.000Z',
    projekt: 'mnghub',
    prompt: 'dodaj listę wizyt',
    koniec: 'answer',
    min: 0,
    usd: 0.45,
    v: 2,
    tokWe: 100,
    tokZapis: 300,
    tokOdczyt: 900,
    tokWy: 50,
    ctx: 1,
    sesja: 'abcdef0123',
    nazwa: 'Plan tokenów',
    model: 'claude-opus-5-5',
    pliki: 1,
    plus: 10,
    minus: 3,
    commity: 2,
    zadanie: 'VIN-7',
  })
})

test('zadanie tury: id z promptu, jedyne w toku, kilka w toku = lista', () => {
  const z = [
    { id: 'A-1', stan: 'w-toku' },
    { id: 'A-2', stan: 'w-toku' },
    { id: 'A-3', stan: 'zrobione' },
  ]
  expect(zadanieTury(['A-3'], z)).toEqual({ zadanie: 'A-3' })
  // Id spoza pliku z prefiksem trackera z pliku: nowe zadanie tego projektu.
  expect(zadanieTury(['A-9'], z)).toEqual({ zadanie: 'A-9' })
  // Obcy prefiks to nie zadanie: zostaje zadanie w toku (tu jedno).
  const jedno = [{ id: 'MNG-140', stan: 'w-toku' }]
  for (const obce of ['UTF-8', 'ISO-8601', 'COVID-19', 'SHA-256', 'B-9']) {
    expect(zadanieTury([obce], jedno)).toEqual({ zadanie: 'MNG-140' })
  }
  // Bez pliku zadań id z promptu nie wystarcza.
  expect(zadanieTury(['UTF-8'], [])).toEqual({})
  // Znane id wygrywa z obcym w tej samej treści.
  expect(zadanieTury(['UTF-8', 'A-1'], z)).toEqual({ zadanie: 'A-1' })
  expect(zadanieTury([], z)).toEqual({ zadania: ['A-1', 'A-2'] })
  expect(zadanieTury([], [{ id: 'A-1', stan: 'w-toku' }])).toEqual({ zadanie: 'A-1' })
  expect(zadanieTury([], [])).toEqual({})
})

test('nieczytelny istniejący log nie jest nadpisywany', async ($, on) => {
  const writes: string[] = []
  on('process.run', () => ({ value: { exitCode: 128, stdout: '', stderr: '' } }) as never)
  on('fs.read', () => {
    throw new Error('EBUSY')
  })
  on('fs.exists', () => ({ value: true }) as never)
  on('fs.write', ($: unknown, e: { path: string }) => {
    writes.push(e.path)
    return { value: undefined } as never
  })
  on('env.get', ($: unknown, e: { name: string }) => ({ value: e.name === 'HOME' ? '/home/u' : undefined }) as never)
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 1, window: 10, percent: 1 }, rateLimits: [], cost: { usd: 1 } } }) as never)
  on('session.cwd', () => ({ value: '/x/proj' }) as never)
  on('clock.now', () => ({ value: Date.UTC(2026, 10, 28) }) as never)
  on('turn.start', ($: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', ($: unknown, e: { answer: string }) => ({ text: e.answer }))
  await $.turn.start({ text: 'x', turnId: 't1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  await settle()
  expect(writes.filter(p => p.includes('pawers'))).toEqual([])
})

// Wspólne mocki: sesja bez gita, log w pamięci.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function setupLog(on: any, ctxTokens = 182000, git?: (cmd: string) => string) {
  const files: Record<string, string> = {}
  let n = 0
  // `git` podaje wynik polecenia gita; bez niego sesja jest poza repozytorium (exit 128).
  on('process.run', ($: unknown, e: { argv: readonly string[] }) => {
    const stdout = git?.(e.argv.join(' '))
    return { value: stdout === undefined ? { exitCode: 128, stdout: '', stderr: '' } : { exitCode: 0, stdout, stderr: '' } } as never
  })
  on('fs.read', ($: unknown, e: { path: string }) => {
    const p = e.path.replace(/\\/g, '/')
    if (p in files) return { value: files[p] } as never
    throw new Error(`ENOENT ${e.path}`)
  })
  on('fs.exists', ($: unknown, e: { path: string }) => ({ value: e.path.replace(/\\/g, '/') in files }) as never)
  on('fs.write', ($: unknown, e: { path: string; text: string }) => {
    files[e.path.replace(/\\/g, '/')] = e.text
    return { value: undefined } as never
  })
  on('env.get', ($: unknown, e: { name: string }) => ({ value: e.name === 'USERPROFILE' ? 'C:\\Users\\u' : undefined }) as never)
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: ctxTokens, window: 1000000, percent: 1 }, rateLimits: [], cost: { usd: 1 } } }) as never)
  on('session.cwd', () => ({ value: 'C:/Users/u/projects/x' }) as never)
  on('session.id', () => ({ value: 'abcdef0123' }) as never)
  on('clock.now', () => ({ value: Date.UTC(2026, 10, 28, 9, 0) }) as never)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: `a${++n}` }) as never)
  on('turn.start', ($: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', ($: unknown, e: { answer: string }) => ({ text: e.answer }))
  on('prompt.submit', ($: unknown, e: { text: string }) => ({ text: e.text }))
  on('ui.open', () => ({ value: {} }) as never)
  const czytaj = (plik: string) => () =>
    (files[`C:/Users/u/.claude/pawers/${plik}-2026-11.jsonl`] ?? '')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(l => JSON.parse(l))
  // Domyślnie log głównej sesji; `.agenci()` to log tur subagentów.
  return Object.assign(czytaj('log'), { agenci: czytaj('agenci'), files })
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function tura($: any, id: string) {
  await $.turn.start({ text: 'x', turnId: id })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: id, reason: 'answer' } as never)
  await settle()
}

test('log: subagenci z pętli głównej liczą się raz, zagnieżdżeni nie; następny wpis zaczyna od zera', async ($, on) => {
  const log = setupLog(on)
  await $.agent.spawn({ prompt: 'x', description: 'A', subagentType: 'sztab:zwiadowca' } as never)
  await $.agent.spawn({ prompt: 'x', description: 'B', subagentType: 'sztab:zwiadowca' } as never)
  await $.agent.spawn({ prompt: 'x', description: 'C', subagentType: 'sztab:zwiadowca', agentId: 'a1' } as never)
  // Sonnet 5: 1 mln wejścia po $2 = $2.
  await $.turn.complete({
    answer: 'ok',
    durationMs: 1,
    isAborted: false,
    turnId: 'ta',
    agentId: 'a1',
    reason: 'answer',
    usage: { input_tokens: 1000000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0, model: 'claude-sonnet-5-5' },
  } as never)
  await tura($, 't1')
  await tura($, 't2')
  const [pierwszy, drugi] = log()
  expect(pierwszy.agenci).toBe(2)
  expect(pierwszy.agenciUsd).toBe(2)
  expect(pierwszy.ctx).toBe(182000)
  expect(drugi.agenci).toBeUndefined()
  expect(drugi.agenciUsd).toBeUndefined()
})

test('log: tura po zaplanowanym prompcie ma zaplanowana, po zwykłym nie', async ($, on) => {
  const log = setupLog(on)
  await $.prompt.submit({ text: 'cron', origin: { kind: 'scheduled-trigger' } } as never)
  await tura($, 't1')
  await $.prompt.submit({ text: 'ja', origin: { kind: 'composer' } } as never)
  await tura($, 't2')
  const [a, b] = log()
  expect(a.zaplanowana).toBe(true)
  expect(b.zaplanowana).toBeUndefined()
})

test('infoSesji: nazwa z pliku sesji, inaczej katalog sesji; podpisSesji', async () => {
  let id = 'abcdef0123'
  let listaPada = false
  let idPada = false
  const files: Record<string, string> = {
    'C:/Users/u/.claude/sessions/1.json': JSON.stringify({ pid: 1, sessionId: 'inna', name: 'Cudza' }),
    'C:/Users/u/.claude/sessions/2.json': JSON.stringify({ pid: 2, sessionId: 'abcdef0123', name: ' Plan tokenów ' }),
    'C:/Users/u/.claude/sessions/3.json': JSON.stringify({ pid: 3, sessionId: 'bez-nazwy' }),
    'C:/Users/u/.claude/sessions/4.json': 'nie json',
  }
  // Testowy `$` to silnik (zdarzenia), a `infoSesji` woła efekty `$`: dajemy jej ręcznie zrobiony.
  const $ = {
    env: { get: async (name: string) => (name === 'USERPROFILE' ? 'C:\\Users\\u' : undefined) },
    session: {
      id: async () => {
        if (idPada) throw new Error('brak id')
        return id
      },
      cwd: async () => 'C:/Users/u/projects/x/',
    },
    fs: {
      list: async () => {
        if (listaPada) throw new Error('EACCES')
        return Object.keys(files).map(k => ({ name: k.split('/').pop(), kind: 'file', size: 1, mtimeMs: 0, isLink: false }))
      },
      read: async (path: string) => {
        const p = path.replace(/\\/g, '/')
        if (p in files) return files[p]
        throw new Error(`ENOENT ${path}`)
      },
    },
  }
  expect(await infoSesji($ as never)).toEqual({ id: 'abcdef0123', nazwa: 'Plan tokenów' })
  // Sesja nieznana albo bez nazwy: katalog sesji.
  id = 'nieznana'
  expect(await infoSesji($ as never)).toEqual({ id: 'nieznana', nazwa: 'x' })
  id = 'bez-nazwy'
  expect(await infoSesji($ as never)).toEqual({ id: 'bez-nazwy', nazwa: 'x' })
  // Brak katalogu sesji albo id: nie rzuca.
  id = 'abcdef0123'
  listaPada = true
  expect(await infoSesji($ as never)).toEqual({ id: 'abcdef0123', nazwa: 'x' })
  idPada = true
  expect(await infoSesji($ as never)).toEqual({ id: '', nazwa: 'x' })

  expect(podpisSesji({ id: 'abcdef0123', nazwa: 'Plan tokenów' })).toBe('«Plan tokenów» (abcdef)')
  expect(podpisSesji({ id: '', nazwa: 'x' })).toBe('«x»')
})

// Krok modelu z podanym zużyciem: dolna warstwa `turn.step` zwraca je w wyniku.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function krokiZ(on: any) {
  const u = { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 10, model: 'claude-opus-5-5' }
  on('turn.step', async function* ($: unknown, e: { turnId: string; index: number }) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: { ...u } } as never
  })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return async ($: any, turnId: string, ctx: number, agentId?: string) => {
    u.input_tokens = 1
    u.cache_read_input_tokens = ctx - 1
    for await (const chunk of $.turn.step({ turnId, index: 0, model: 'claude-opus-5-5', messageCount: 1, agentId })) void chunk
  }
}

test('log: szczyt kontekstu i liczba kroków tury; następna tura liczy od zera, subagent osobno', async ($, on) => {
  const log = setupLog(on)
  const krok = krokiZ(on)
  await $.turn.start({ text: 'x', turnId: 't1' })
  await krok($, 't1', 50000)
  await krok($, 't1', 80000)
  await krok($, 't1', 60000)
  // Krok subagenta nie wchodzi do wpisu pętli głównej.
  await krok($, 't1', 120000, 'a1')
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  await settle()
  await tura($, 't2')
  const [pierwszy, drugi] = log()
  expect(pierwszy.ctxMax).toBe(80000)
  expect(pierwszy.kroki).toBe(3)
  expect(drugi.ctxMax).toBeUndefined()
  expect(drugi.kroki).toBeUndefined()
})

test('log: powiadomienie systemowe w prompcie oznacza turę, zwykły prompt nie', async ($, on) => {
  const log = setupLog(on)
  for (const [i, text] of ['<task-notification>agent skończył</task-notification>', '<system-reminder>x</system-reminder>', '<cross-session-message>a</cross-session-message>', '<command-message>b</command-message>', 'a <system-reminder> w środku'].entries()) {
    await $.turn.start({ text, turnId: `t${i}` })
    await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: `t${i}`, reason: 'answer' } as never)
    await settle()
  }
  expect(log().map(w => w.powiadomienie)).toEqual([true, true, true, true, undefined])
})

test('log: odstęp przy ponad 50 commitach albo ponad 20000 liniach', async ($, on) => {
  let head = 'aaa'
  let diff = ''
  let ile = '0'
  const log = setupLog(on, 1000, cmd => {
    if (cmd === 'git rev-parse HEAD') return `${head}\n`
    if (cmd.startsWith('git diff --numstat')) return diff
    if (cmd.startsWith('git rev-list --count')) return `${ile}\n`
    if (cmd.startsWith('git ls-files --others')) return ''
    return undefined as never
  })
  const turaGita = async (id: string, zmiana: () => void) => {
    await $.turn.start({ text: 'x', turnId: id })
    zmiana()
    await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: id, reason: 'answer' } as never)
    await settle()
  }
  await turaGita('t1', () => {
    head = 'bbb'
    ile = '51'
  })
  diff = ''
  await turaGita('t2', () => {
    diff = '15000\t6000\ta.ts\n'
  })
  diff = ''
  await turaGita('t3', () => {
    head = 'ccc'
    ile = '50'
    diff = '10000\t10000\ta.ts\n'
  })
  const [a, b, c] = log()
  expect(a.commity).toBe(51)
  expect(a.odstep).toBe(true)
  expect(b.plus).toBe(15000)
  expect(b.minus).toBe(6000)
  expect(b.odstep).toBe(true)
  // Dokładnie 50 commitów i 20000 linii to jeszcze nie odstęp.
  expect(c.commity).toBe(50)
  expect(c.plus + c.minus).toBe(20000)
  expect(c.odstep).toBeUndefined()
})

test('log agentów: linia na turę subagenta, z szczytem kontekstu, bez zużycia nic', async ($, on) => {
  const log = setupLog(on)
  const krok = krokiZ(on)
  await $.agent.spawn({ prompt: 'x', description: 'VIN-148 Poprawki ściągi', subagentType: 'sztab:zwiadowca' } as never)
  await krok($, 'ta', 30000, 'a1')
  await krok($, 'ta', 90000, 'a1')
  await $.turn.complete({
    answer: 'ok',
    durationMs: 1,
    isAborted: false,
    turnId: 'ta',
    agentId: 'a1',
    reason: 'answer',
    usage: { input_tokens: 1000000, cache_creation_input_tokens: 200, cache_read_input_tokens: 300, output_tokens: 40, model: 'claude-sonnet-5-5' },
  } as never)
  await settle()
  // Tura bez zużycia nie zostawia wpisu.
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 'tb', agentId: 'a1', reason: 'answer' } as never)
  await settle()
  expect(log.agenci()).toEqual([
    {
      t: '2026-11-28T09:00:00.000Z',
      agent: 'a1',
      sesja: 'abcdef0123',
      nazwa: 'x',
      projekt: 'x',
      zadanie: 'VIN-148',
      typ: 'sztab:zwiadowca',
      model: 'sonnet 5.5',
      opis: 'Poprawki ściągi',
      status: 'completed',
      min: 0,
      tokWe: 1000000,
      tokZapis: 200,
      tokOdczyt: 300,
      tokWy: 40,
      ctxMax: 90000,
      kroki: 2,
      usd: 2.001,
    },
  ])
  // Log pętli głównej zostaje bez wpisów subagenta.
  expect(log()).toEqual([])
})
