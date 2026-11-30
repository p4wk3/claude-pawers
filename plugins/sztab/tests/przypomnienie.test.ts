import { expect, test } from 'claude-code/testing'

import { gitZapis } from '../hooks/repo'

// Czekanie na toast, który hook wysyła bez await.
const settle = () => new Promise(r => (globalThis as unknown as { setTimeout: (f: () => void, ms: number) => void }).setTimeout(() => r(undefined), 50))

type Opcje = { usd?: number; ctx?: number; files?: Record<string, string>; result?: Record<string, unknown> }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function setup(on: any, opcje: Opcje = {}) {
  const stan = { usd: opcje.usd ?? 4.2, ctx: opcje.ctx ?? 1000, now: 100 * 60 * 1000 }
  const files = opcje.files ?? {}
  const toasty: { text: string; timeoutMs?: number }[] = []
  on('ui.toast', ($: unknown, e: { text: string; timeoutMs?: number }) => {
    toasty.push({ text: e.text, timeoutMs: e.timeoutMs })
    return { value: undefined } as never
  })
  on('session.repo', () => ({ value: { root: '/repo', origin: null } }) as never)
  on('store.get', () => ({ value: undefined }) as never)
  on('store.set', () => ({ value: undefined }) as never)
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: stan.ctx, window: 1000000, percent: 1 }, rateLimits: [], cost: { usd: stan.usd } } }) as never)
  on('agent.list', () => ({ value: [] }) as never)
  on('command.register', () => ({ value: {} }) as never)
  on('session.start', ($: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('ui.open', () => ({ value: {} }) as never)
  on('clock.now', () => ({ value: stan.now }) as never)
  on('clock.every', () => ({ value: undefined }) as never)
  on('fs.read', ($: unknown, e: { path: string }) => {
    const hit = Object.entries(files).find(([name]) => e.path.replace(/\\/g, '/').endsWith(name))
    if (hit) return { value: hit[1] } as never
    throw new Error(`ENOENT ${e.path}`)
  })
  on('fs.write', () => ({ value: undefined }) as never)
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '' } }) as never)
  on('env.get', ($: unknown, e: { name: string }) => ({ value: e.name === 'USERPROFILE' ? 'C:\\Users\\u' : undefined }) as never)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'r1' }) as never)
  on('session.cwd', () => ({ value: '/x' }) as never)
  on('session.id', () => ({ value: 'abcdef123456' }) as never)
  // Pliki sesji (`~/.claude/sessions/<pid>.json`) z mapy `files`, klucze `.claude/sessions/<plik>`.
  on('fs.list', () => ({
    value: Object.keys(files)
      .filter(k => k.startsWith('.claude/sessions/'))
      .map(k => ({ name: k.split('/').pop(), kind: 'file', size: 1, mtimeMs: 0, isLink: false })),
  }) as never)
  on('turn.start', ($: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', ($: unknown, e: { answer: string }) => ({ text: e.answer }))
  on('tool.call', () => ({ result: { stdout: 'ok' }, text: 'ok', ...opcje.result }) as never)
  on('prompt.submit', ($: unknown, e: { text: string }) => ({ text: e.text }))
  return { stan, toasty }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function bash($: any, command: string, extra: Record<string, unknown> = {}) {
  const r = await $.tool.call({ tool: 'Bash', command, ...extra } as never)
  await settle()
  return r
}

const START = { cwd: '/x', surface: 'desktop', isInteractive: true } as const

test('commit: pierwszy poniżej progu kosztu nie pokazuje toastu', async ($, on) => {
  const { toasty } = setup(on, { usd: 0.4 })
  await $.session.start(START)
  await bash($, 'git commit -m x')
  expect(toasty.length).toBe(0)
})

test('push: toast z kosztem i udziałami, bez tekstu dla modelu', async ($, on) => {
  const { toasty } = setup(on)
  await $.session.start(START)
  // Opus 5 ($4 wejście, $20 wyjście, $0,2 odczyt): 1 mln zapisu, 1 mln odczytu, 100 tys. wyjścia.
  await $.turn.start({ text: 'x', turnId: 't1' })
  await $.turn.complete({
    answer: '',
    durationMs: 1,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
    usage: { input_tokens: 0, cache_creation_input_tokens: 1000000, cache_read_input_tokens: 1000000, output_tokens: 100000, model: 'claude-opus-5-5' },
  } as never)
  await settle()
  const r = await bash($, 'git push origin dev')
  expect(toasty.length).toBe(1)
  const t = toasty[0]!
  // Bez nazwy nadanej przez właściciela: nazwa katalogu sesji i początek id.
  expect(t.text).toContain('Sesja «x» (abcdef) w x: $4.20 ≈ 15,54 zł')
  // Zapis $5.00, odczyt $0.20, wyjście $2.00: razem $7.20.
  expect(t.text).toContain('zapis 69%')
  expect(t.text).toContain('odczyt 3%')
  expect(t.text).toContain('wyjście 28% (pętla główna)')
  expect(t.text).toContain('kontekst 1 tys. tokenów')
  expect(t.timeoutMs).toBe(20000)
  expect(r.text).toBe('ok')
  expect(r.context).toBeUndefined()
})

test('push: toast nazywa sesję nazwą nadaną przez właściciela', async ($, on) => {
  const { toasty } = setup(on, {
    files: {
      '.claude/sessions/10.json': JSON.stringify({ pid: 10, sessionId: 'inna', name: 'Cudza' }),
      '.claude/sessions/11.json': JSON.stringify({ pid: 11, sessionId: 'abcdef123456', name: 'Plan tokenów' }),
    },
  })
  await $.session.start(START)
  await bash($, 'git push origin dev')
  expect(toasty[0]?.text).toContain('Sesja «Plan tokenów» (abcdef) w x: $4.20')
})

test('wynik z błędem: bez toastu', async ($, on) => {
  const { toasty } = setup(on, { result: { isError: true } })
  await $.session.start(START)
  await bash($, 'git push origin dev')
  expect(toasty.length).toBe(0)
})

test('kontekst ponad 150 tys. tokenów: podpowiedź /clear', async ($, on) => {
  const { toasty } = setup(on, { ctx: 182000 })
  await $.session.start(START)
  await bash($, 'git push origin dev')
  expect(toasty[0]?.text).toContain('kontekst 182 tys. tokenów')
  expect(toasty[0]?.text).toContain('/clear')
})

test('dwa pushe w minucie: pokazuje się tylko pierwszy', async ($, on) => {
  const { stan, toasty } = setup(on)
  await $.session.start(START)
  await bash($, 'git push origin dev')
  stan.now += 60 * 1000
  await bash($, 'git push origin dev')
  expect(toasty.length).toBe(1)
})

test('łańcuch cd && add && commit && push to push, a commit w nim domyka podpowiedź nowej sesji', async ($, on) => {
  const { toasty } = setup(on)
  await $.session.start(START)
  await bash($, 'cd x && git add . && git commit -m y && git push origin dev')
  expect(toasty.length).toBe(1)
  expect(toasty[0]?.text).toContain('/sztab:handoff')
})

test('polecenie subagenta: bez toastu', async ($, on) => {
  const { toasty } = setup(on)
  await $.session.start(START)
  await bash($, 'git push origin dev', { agentId: 'r1' })
  expect(toasty.length).toBe(0)
})

test('przypomnienia: false w .claude/sztab.json: bez toastu', async ($, on) => {
  const off = setup(on, { files: { '.claude/sztab.json': JSON.stringify({ przypomnienia: false }) } })
  await $.session.start(START)
  await bash($, 'git push origin dev')
  expect(off.toasty.length).toBe(0)
})

test('kursPln z .claude/sztab.json', async ($, on) => {
  const { toasty } = setup(on, { files: { '.claude/sztab.json': JSON.stringify({ kursPln: 4 }) } })
  await $.session.start(START)
  await bash($, 'git push origin dev')
  expect(toasty[0]?.text).toContain('≈ 16,80 zł')
})

test('push zablokowany przez bramkę: bez toastu', async ($, on) => {
  const { toasty } = setup(on, { files: { '.claude/sztab.json': JSON.stringify({ bramka: { main: true } }) } })
  await $.session.start(START)
  const r = await bash($, 'git push origin HEAD:main')
  expect(r.deny ?? r.text).toContain('sztab:recenzent')
  expect(toasty.length).toBe(0)
})

test('gitZapis: commit, push, amend, cudzysłowy i łańcuchy PowerShella', () => {
  expect(gitZapis('git status', false)).toBeUndefined()
  expect(gitZapis('git commit -m x', false)).toBe('commit')
  expect(gitZapis('git commit --amend --no-edit', false)).toBe('commit')
  expect(gitZapis('git push origin dev', false)).toBe('push')
  expect(gitZapis('git commit -m x && git push', false)).toBe('push')
  expect(gitZapis('echo "git push"', false)).toBeUndefined()
  expect(gitZapis("git commit -m 'git push'", false)).toBe('commit')
  expect(gitZapis('git add .; git commit -m x', true)).toBe('commit')
  expect(gitZapis('Set-Location x; git commit -m x; git push origin dev', true)).toBe('push')
  expect(gitZapis('git -c core.x=1 push', false)).toBeUndefined()
})
