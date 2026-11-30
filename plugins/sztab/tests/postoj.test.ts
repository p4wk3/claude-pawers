import { expect, test } from 'claude-code/testing'

const settle = () => new Promise(r => (globalThis as unknown as { setTimeout: (f: () => void, ms: number) => void }).setTimeout(() => r(undefined), 50))

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function setup(on: any, files: Record<string, string> = {}) {
  const stan = { now: 1000 }
  const toasty: string[] = []
  on('ui.toast', ($: unknown, e: { text: string }) => {
    toasty.push(e.text)
    return { value: undefined } as never
  })
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 1000, window: 1000000, percent: 1 }, rateLimits: [] } }) as never)
  on('agent.list', () => ({ value: [] }) as never)
  on('command.register', () => ({ value: {} }) as never)
  on('session.start', ($: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('ui.open', () => ({ value: {} }) as never)
  on('clock.now', () => ({ value: stan.now }) as never)
  // Zegar wtyczki rusza tylko na tick(): każdy okres czeka na zwolnienie.
  const gates: ((v: unknown) => void)[] = []
  on('clock.every', () => new Promise(r => gates.push(r)) as never)
  const tick = async () => {
    for (const g of gates.splice(0)) g({ value: undefined })
    await settle()
  }
  on('fs.read', ($: unknown, e: { path: string }) => {
    const hit = Object.entries(files).find(([name]) => e.path.replace(/\\/g, '/').endsWith(name))
    if (hit) return { value: hit[1] } as never
    throw new Error(`ENOENT ${e.path}`)
  })
  on('fs.write', () => ({ value: undefined }) as never)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'b1' }) as never)
  on('session.id', () => ({ value: 'abcdef123456' }) as never)
  on('session.cwd', () => ({ value: '/x' }) as never)
  on('turn.complete', ($: unknown, e: { answer: string }) => ({ text: e.answer }))
  return { stan, toasty, tick }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function pane($: any) {
  const ui = await $.ui.mount({
    plugin: 'sztab',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'sztab',
    props: { title: 'Sztab', isFocused: false, bodyColumns: 60 } as never,
  })
  const drawn = JSON.stringify(await ui.drawn())
  await ui.unmount()
  return drawn
}

test('agent bez ruchu 5 min: jeden toast i ostrzeżenie w panelu', async ($, on) => {
  const { stan, toasty, tick } = setup(on)
  await $.session.start({ cwd: '/x', surface: 'desktop', isInteractive: true })
  await $.agent.spawn({ prompt: 'x', description: 'APP-3 Przegląd bibliotek', subagentType: 'sztab:badacz' } as never)
  stan.now = 1000 + 4 * 60 * 1000
  await tick()
  expect(toasty.length).toBe(0)
  stan.now = 1000 + 6 * 60 * 1000
  await tick()
  expect(toasty.length).toBe(1)
  expect(toasty[0]).toContain('Sesja «x» (abcdef): ')
  expect(toasty[0]).toContain('bez ruchu od 6 min')
  expect(toasty[0]).toContain('Przegląd bibliotek')
  await tick()
  expect(toasty.length).toBe(1)
  expect(await pane($)).toContain('bez ruchu 6 min')
})

test('postój: przypomnienia:false wyłącza toast', async ($, on) => {
  const { stan, toasty, tick } = setup(on, { '.claude/sztab.json': '{"przypomnienia": false}' })
  await $.session.start({ cwd: '/x', surface: 'desktop', isInteractive: true })
  await $.agent.spawn({ prompt: 'x', description: 'Coś długiego', subagentType: 'sztab:badacz' } as never)
  stan.now = 1000 + 10 * 60 * 1000
  await tick()
  expect(toasty.length).toBe(0)
})

test('koszt agenta w wierszu po zakończeniu', async ($, on) => {
  setup(on)
  await $.session.start({ cwd: '/x', surface: 'desktop', isInteractive: true })
  await $.agent.spawn({ prompt: 'x', description: 'Szukanie', subagentType: 'sztab:zwiadowca' } as never)
  await $.turn.complete({
    answer: 'OK', durationMs: 1, isAborted: false, turnId: 't1', agentId: 'b1', reason: 'answer',
    usage: { input_tokens: 1000, cache_read_input_tokens: 0, cache_creation_input_tokens: 100000, output_tokens: 5000 },
  } as never)
  await settle()
  const drawn = await pane($)
  expect(drawn).toContain('tokenów · ≈$')
  expect(drawn).not.toContain('bez ruchu')
})
