import { atom, read, update } from 'claude-code'
import type { Elements, EngineInterface, Register } from 'claude-code'

import type { RepoCommit, RepoSnap, Werdykt } from '../types'
import { zapamietajOrigin } from './log'
import { przypomnij } from './przypomnienie'

// Sekcja „Repo” panelu (jak Source Control w VS Code), werdykty recenzenta i bramka
// na merge/push do main oraz wdrożenia.

const repo = atom({ plugin: 'sztab', key: 'repo' } as const, null)
const przeglady = atom({ plugin: 'sztab', key: 'przeglady' } as const, {})
const zgoda = atom({ plugin: 'sztab', key: 'zgoda' } as const, { bezPrzegladu: false, wdrazaj: false })
const agentCwd = atom({ plugin: 'sztab', key: 'agentCwd' } as const, {})
// Bramka przeglądu przed main jest opcjonalna (recenzent kosztuje dużo tokenów): repo, które jej chce,
// włącza ją w .claude/sztab.json: { "bramka": { "main": true } }. Bramka wdrożeń działa zawsze.
const bramkaMain = atom({ plugin: 'sztab', key: 'bramkaMain' } as const, false)

async function loadBramka($: EngineInterface): Promise<boolean> {
  try {
    const cfg = JSON.parse(await $.fs.read('.claude/sztab.json')) as { bramka?: { main?: boolean } }
    return cfg.bramka?.main === true
  } catch {
    return false
  }
}
// Ten sam klucz co w register.tsx: typ agenta po id.
const agents = atom({ plugin: 'sztab', key: 'agents' } as const, [])

// Gałąź docelowa liczy się jako main także w postaci `heads/main`, `refs/heads/main` i `release/main`.
const isMain = (b: string) => /^(?:.*\/)?(?:main|master)$/i.test(b)
const VERDICT_RE = /^verdict:\s*(ok|changes|reject)\s+sha:\s*([0-9a-f]{7,40})/gim
// Nazwa skryptu/komendy wdrożenia (`wdroz-mnghub`, `./deploy.sh`) i workflow (`deploy.yml`).
const DEPLOY_NAME = /^wdroz|deploy/i
const DEPLOY_WF = /deploy|wdroz/i
// Zgoda tylko wtedy, gdy prompt od niej się zaczyna: „nie wdrażaj jeszcze” zgodą nie jest.
const CONSENT_DEPLOY = /^\s*(wdra[zż]aj|deploy\s+now)(?![\p{L}\p{N}_])/iu
const CONSENT_NO_REVIEW = /^\s*(bez\s+przegl[aą]du|skip\s+review)(?![\p{L}\p{N}_])/iu
// Prompty, które pisze człowiek; wtyczka, agent czy harmonogram nie dają zgody.
const HUMAN = new Set(['composer', 'bridge', 'slack-ping'])
const NOTE_OPEN = '<system-reminder>'
const NOTE_CLOSE = '</system-reminder>'

// Tekst właściciela bez notatek, które aplikacja dokleja na początek jego wiadomości (w podsesji
// „Linked sessions now” przy każdej). Cięcie do OSTATNIEGO zamknięcia, nie pierwszego: treść notatki
// (np. nazwę sesji, którą wybiera model) może zawierać fałszywe `</system-reminder>wdrażaj`. Gdyby
// właściciel sam wpisał ten znacznik dalej, zniknie część jego tekstu, czyli najwyżej brak zgody.
function slowaWlasciciela(text: string): string {
  if (!text.trimStart().startsWith(NOTE_OPEN)) return text
  const end = text.lastIndexOf(NOTE_CLOSE)
  return end === -1 ? '' : text.slice(end + NOTE_CLOSE.length)
}

async function run($: EngineInterface, argv: string[], cwd?: string): Promise<{ exitCode: number; stdout: string } | null> {
  try {
    return await $.process.run(argv, { timeoutMs: 10000, ...(cwd ? { cwd } : {}) })
  } catch {
    return null
  }
}

type PrView = {
  number: number
  url: string
  state: string
  statusCheckRollup?: { status?: string; conclusion?: string; state?: string }[]
}

const FAILED = new Set(['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE'])

function ciOf(checks: PrView['statusCheckRollup']): 'ok' | 'fail' | 'pending' | undefined {
  if (!checks || checks.length === 0) return undefined
  const outcome = (c: NonNullable<PrView['statusCheckRollup']>[number]) => (c.conclusion || c.state || '').toUpperCase()
  if (checks.some(c => FAILED.has(outcome(c)))) return 'fail'
  if (checks.some(c => (c.status && c.status.toUpperCase() !== 'COMPLETED') || ['PENDING', 'EXPECTED'].includes(outcome(c)))) {
    return 'pending'
  }
  return 'ok'
}

async function refreshRepo($: EngineInterface): Promise<void> {
  const head = await run($, ['git', 'branch', '--show-current'])
  let snap: RepoSnap | null = null
  if (head && head.exitCode === 0) {
    const [short, counts, status, stat, log, pr] = await Promise.all([
      head.stdout.trim() ? null : run($, ['git', 'rev-parse', '--short', 'HEAD']),
      run($, ['git', 'rev-list', '--left-right', '--count', '@{u}...HEAD']),
      run($, ['git', 'status', '--porcelain']),
      run($, ['git', 'diff', '--shortstat', 'HEAD']),
      run($, ['git', 'log', '-3', '--format=%H%x09%s%x09%cr']),
      run($, ['gh', 'pr', 'view', '--json', 'number,url,state,statusCheckRollup']),
    ])
    const lr = counts?.exitCode === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : []
    const hasUpstream = lr.length === 2 && lr.every(n => Number.isFinite(n))
    const ahead = hasUpstream ? lr[1] ?? 0 : undefined
    const st = stat?.exitCode === 0 ? stat.stdout : ''
    const commits: RepoCommit[] = (log?.exitCode === 0 ? log.stdout : '')
      .split('\n')
      .filter(Boolean)
      .map((line, i) => {
        const [sha = '', subject = '', when = ''] = line.split('\t')
        return { sha, subject, when, pushed: hasUpstream ? i >= (ahead ?? 0) : false }
      })
    let prSnap: RepoSnap['pr']
    if (pr?.exitCode === 0) {
      try {
        const v = JSON.parse(pr.stdout) as PrView
        if (v.state === 'OPEN') prSnap = { number: v.number, url: v.url, ci: ciOf(v.statusCheckRollup) }
      } catch {
        // gh bez JSON-a: bez linii PR
      }
    }
    snap = {
      branch: head.stdout.trim() || (short?.exitCode === 0 ? short.stdout.trim() : 'HEAD'),
      ahead,
      behind: hasUpstream ? lr[0] : undefined,
      files: status?.exitCode === 0 ? status.stdout.split('\n').filter(Boolean).length : 0,
      added: Number(st.match(/(\d+) insertion/)?.[1] ?? 0),
      removed: Number(st.match(/(\d+) deletion/)?.[1] ?? 0),
      commits,
      pr: prSnap,
    }
  }
  await update($, repo, prev => (JSON.stringify(prev) === JSON.stringify(snap) ? prev : snap))
}

function verdictFor(sha: string, all: Record<string, Werdykt>): Werdykt | undefined {
  const s = sha.toLowerCase()
  // Kilka wpisów pasuje (skrót i pełny sha, różne klucze): wygrywa najsurowszy werdykt.
  const hits = Object.keys(all)
    .filter(k => s.startsWith(k.toLowerCase()) || k.toLowerCase().startsWith(s))
    .map(k => all[k])
  return hits.find(v => v === 'reject') ?? hits.find(v => v === 'changes') ?? hits.find(v => v === 'ok')
}

// Sklejenie werdyktów z kilku źródeł: ten sam sha z różnymi werdyktami = wygrywa każdy inny niż ok.
function mergeVerdicts(...sources: Record<string, Werdykt>[]): Record<string, Werdykt> {
  const rank = { ok: 0, changes: 1, reject: 2 } as const
  const out: Record<string, Werdykt> = {}
  for (const src of sources) {
    for (const [sha, v] of Object.entries(src)) {
      const k = sha.toLowerCase()
      const prev = out[k]
      if (prev === undefined || rank[v] > rank[prev]) out[k] = v
    }
  }
  return out
}

// Werdykty trzyma magazyn wtyczki (poza drzewem roboczym, więc nie da się ich podrzucić plikiem
// w repo), pod kluczem repozytorium: główny katalog repo (wspólny dla jego worktree) albo cwd.
async function przegladyKey($: EngineInterface): Promise<string> {
  let root: string | undefined
  try {
    root = (await $.session.repo())?.root
  } catch {
    root = undefined
  }
  return `przeglady:${(root ?? (await $.session.cwd())).replace(/\\/g, '/').toLowerCase()}`
}

// Werdykt dotyczy sha, więc ten sam wpis trafia też pod klucz wspólny: bramka sprawdza commit
// z repozytorium docelowego (`git -C inne-repo push`), a recenzję mogła zrobić sesja w innym repo.
// Tylko pełne sha (40 znaków): skrót pasowałby do commitów z innych repozytoriów.
const PRZEGLADY_ALL = 'przeglady:*'
const FULL_SHA = /^[0-9a-f]{40}$/i

async function loadKey($: EngineInterface, key: string): Promise<Record<string, Werdykt>> {
  try {
    const raw = await $.store.get(key)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    return Object.fromEntries(
      Object.entries(raw as Record<string, unknown>).filter(
        ([sha, v]) => /^[0-9a-f]{7,40}$/i.test(sha) && (v === 'ok' || v === 'changes' || v === 'reject'),
      ),
    ) as Record<string, Werdykt>
  } catch {
    return {}
  }
}

async function loadPrzeglady($: EngineInterface): Promise<Record<string, Werdykt>> {
  try {
    const shared = Object.fromEntries(Object.entries(await loadKey($, PRZEGLADY_ALL)).filter(([sha]) => FULL_SHA.test(sha)))
    return mergeVerdicts(shared, await loadKey($, await przegladyKey($)))
  } catch {
    return {}
  }
}

async function savePrzeglad($: EngineInterface, sha: string, verdict: Werdykt): Promise<void> {
  await update($, przeglady, prev => ({ ...prev, [sha]: verdict }))
  try {
    const key = await przegladyKey($)
    await $.store.set(key, { ...(await loadKey($, key)), [sha]: verdict })
    if (FULL_SHA.test(sha)) await $.store.set(PRZEGLADY_ALL, { ...(await loadKey($, PRZEGLADY_ALL)), [sha]: verdict })
  } catch {
    // brak zapisu: werdykt zostaje w stanie sesji
  }
}

// --- Rozbiór polecenia powłoki ---

// Kawałek polecenia: słowa bez cudzysłowów; `bare` to tylko słowa spoza cudzysłowów (do ostatniej deski);
// `sep` to separator, który go zakończył (`|` = wyjście idzie do następnego kawałka).
type Seg = { words: string[]; bare: string[]; sep: string }
// Tekst podany poleceniu na wejście (ciało heredoca): `target` to polecenie, które go wykona.
type Fed = { target: string; text: string }

// Polecenia, które wykonują tekst z wejścia.
const FEEDABLE = new Set(['bash', 'sh', 'zsh', 'dash', 'pwsh', 'powershell', 'ssh', 'python', 'python3', 'py', 'node', 'deno', 'bun', 'ruby', 'perl'])

// Kto dostaje ciało heredoca zaczętego w `pos`: pierwszy FEEDABLE z etapów potoku od tego miejsca
// do końca linii (`bash <<EOF`, `cat <<EOF | sh`).
function feedTarget(text: string, pos: number): string | undefined {
  const start = Math.max(...[';', '&', '\n', '('].map(c => text.lastIndexOf(c, pos))) + 1
  const nl = text.indexOf('\n', pos)
  const line = text.slice(start, nl < 0 ? text.length : nl)
  for (const s of line.split('|')) {
    const words = s.trim().split(/\s+/)
    const name = baseName(words[headIndex(words)] ?? '')
    if (FEEDABLE.has(name)) return name
  }
  return undefined
}

// Ciała heredoców (`<<'EOF' … EOF`, także w `$(cat <<EOF …)`) i here-stringów PowerShella
// (`@' … '@`) to tekst, nie polecenia: wycinamy je przed podziałem. Ciało podane powłoce, ssh
// czy interpreterowi wraca w `fed` do osobnego rozbioru.
function stripBodies(cmd: string): { text: string; fed: Fed[] } {
  const fed: Fed[] = []
  let out = cmd.replace(/@(['"])\r?\n[\s\S]*?\r?\n\1@/g, "''")
  const re = /(?<!<)<<(?!<)-?[ \t]*(['"]?)([A-Za-z_][\w.-]*)\1/g
  let m: RegExpExecArray | null
  while ((m = re.exec(out)) !== null) {
    const delim = m[2] ?? ''
    const nl = out.indexOf('\n', m.index + m[0].length)
    if (nl < 0) break
    const lines = out.slice(nl + 1).split('\n')
    const end = lines.findIndex(l => {
      const t = l.replace(/\r$/, '').trim()
      return t === delim || (t.startsWith(delim) && /^[)"'`;&|\s]/.test(t.slice(delim.length)))
    })
    if (end < 0) continue
    const target = feedTarget(out, m.index)
    if (target) fed.push({ target, text: lines.slice(0, end).join('\n') })
    const rest = (lines[end] ?? '').trim().slice(delim.length)
    out = `${out.slice(0, nl + 1)}${rest}\n${lines.slice(end + 1).join('\n')}`
    re.lastIndex = m.index + m[0].length
  }
  return { text: out, fed }
}

// Polecenie na kawałki po `&&`, `||`, `;`, `|`, `&`, nowej linii, `(`, `)` (i backticku w bashu);
// separatory w cudzysłowach nie dzielą. Kontynuacje linii (`\` albo PowerShellowy backtick) łączone.
function lex(cmd: string, ps: boolean): { segs: Seg[]; fed: Fed[] } {
  const { text: src, fed } = stripBodies(cmd.replace(/\\\r?\n/g, ' ').replace(/`\r?\n/g, ' '))
  const esc = ps ? '`' : '\\'
  const segs: Seg[] = []
  let words: string[] = []
  let bare: string[] = []
  let w = ''
  let has = false
  let quoted = false
  const endWord = () => {
    if (has) {
      words.push(w)
      if (!quoted) bare.push(w)
    }
    w = ''
    has = false
    quoted = false
  }
  const endSeg = (sep: string) => {
    endWord()
    if (words.length > 0) segs.push({ words, bare, sep })
    words = []
    bare = []
  }
  for (let i = 0; i < src.length; i++) {
    const c = src[i] ?? ''
    if (c === esc && i + 1 < src.length) {
      w += src[++i]
      has = true
    } else if (c === "'") {
      const j = src.indexOf("'", i + 1)
      const end = j < 0 ? src.length : j
      w += src.slice(i + 1, end)
      i = end
      has = quoted = true
    } else if (c === '"') {
      let j = i + 1
      for (; j < src.length && src[j] !== '"'; j++) {
        if (src[j] === esc && j + 1 < src.length && (ps || '$`"\\'.includes(src[j + 1] ?? ''))) j++
        w += src[j]
      }
      i = j
      has = quoted = true
    } else if (c === '#' && !has) {
      const j = src.indexOf('\n', i)
      i = (j < 0 ? src.length : j) - 1
    } else if (c === ' ' || c === '\t' || c === '\r') {
      endWord()
    } else if ((c === '|' || c === '&') && src[i + 1] === c) {
      endSeg(c + c)
      i++
    } else if ('\n;&|()'.includes(c) || (!ps && c === '`')) {
      endSeg(c)
    } else {
      w += c
      has = true
    }
  }
  endSeg('')
  return { segs, fed }
}

const isExe = (w: string | undefined, name: string) =>
  w !== undefined && (w.split(/[\\/]/).pop() ?? '').toLowerCase().replace(/\.exe$/, '') === name

// Katalog domowy na początku ścieżki z `cd`/`git -C`: `~`, `$HOME`, `${HOME}`, `$env:USERPROFILE`, `%USERPROFILE%`.
const HOME_RE = /^(~|\$HOME|\$\{HOME\}|\$env:(?:USERPROFILE|HOME)|%USERPROFILE%|%HOME%)(?=[\\/]|$)/i
// Po rozwinięciu nadal zmienna, podstawienie albo `~user`: katalogu nie da się ustalić.
const UNRESOLVED = /\$|%\w+%|`|^~/

const isAbs = (d: string) => /^([\\/]|~|[A-Za-z]:)/.test(d) || HOME_RE.test(d)
const joinDir = (base: string | undefined, d: string) => (!base || isAbs(d) ? d : `${base}/${d}`)

type Home = { home?: string; profile?: string }

async function homeDirs($: EngineInterface): Promise<Home> {
  const get = async (p: () => Promise<string | undefined>) => {
    try {
      return (await p()) || undefined
    } catch {
      return undefined
    }
  }
  return { home: await get(() => $.env.get('HOME')), profile: await get(() => $.env.get('USERPROFILE')) }
}

// Git Bash (`/c/Users/x`, `/cygdrive/c/x`) -> ścieżka Windows, bo `process.run` tego nie rozumie.
// Tylko na Windowsie (jest USERPROFILE z dyskiem); gdzie indziej `/c/x` to zwykły katalog.
const toNative = (d: string, h: Home) =>
  /^[A-Za-z]:/.test(h.profile ?? '') ? d.replace(/^\/(?:cygdrive\/)?([A-Za-z])(?=\/|$)/, (_, l: string) => `${l.toUpperCase()}:`) : d

const expandHome = (d: string, h: Home) =>
  d.replace(HOME_RE, m => (/userprofile/i.test(m) ? (h.profile ?? h.home) : (h.home ?? h.profile)) ?? m)

// Słowa po podkomendzie gita (`git -C x push ...` -> ['push', ...]) i katalog z `-C`.
function gitArgs(words: string[]): { args: string[]; dir?: string; cfg: string[] } | undefined {
  const i = words.findIndex(w => isExe(w, 'git'))
  if (i < 0) return undefined
  let dir: string | undefined
  const cfg: string[] = []
  let j = i + 1
  while (j < words.length && (words[j] ?? '').startsWith('-')) {
    const w = words[j] ?? ''
    if (w === '-C') dir = joinDir(dir, words[j + 1] ?? '')
    if (w === '-c') cfg.push(words[j + 1] ?? '')
    else if (/^-c./.test(w) || w.startsWith('--config-env')) cfg.push(w)
    j += ['-C', '-c'].includes(w) ? 2 : 1
  }
  return { args: words.slice(j), dir, cfg }
}

const CD_WORDS = ['cd', 'set-location', 'sl']
// Prawdziwe `cd`: w bashu tylko `cd` (małymi), w PowerShellu aliasy bez względu na wielkość liter.
const isCd = (w: string | undefined, ps: boolean) => (ps ? CD_WORDS.includes((w ?? '').toLowerCase()) : w === 'cd')
// Katalog po `cd`, którego skutku nie da się ustalić; zawiera `$`, więc bramka traktuje go jak nierozwiązany.
const CONDITIONAL_CD = '$CONDITIONAL_CD'

const SHELLS = ['bash', 'sh', 'zsh', 'dash']

// `bash -c "<cmd>"`, `pwsh -Command "<cmd>"`, `eval "<cmd>"`: polecenie w środku.
function nestedOf(words: string[], ps: boolean): { cmd: string; ps: boolean } | undefined {
  for (let i = 0; i < words.length; i++) {
    const w = words[i] ?? ''
    if (SHELLS.some(n => isExe(w, n))) {
      for (let k = i + 1; k < words.length; k++) {
        if (/^-[a-z]*c[a-z]*$/i.test(words[k] ?? '')) return { cmd: words[k + 1] ?? '', ps: false }
      }
    } else if (isExe(w, 'pwsh') || isExe(w, 'powershell')) {
      for (let k = i + 1; k < words.length; k++) {
        const f = (words[k] ?? '').toLowerCase()
        if (f === '-c' || (f.length >= 3 && '-command'.startsWith(f))) return { cmd: words.slice(k + 1).join(' '), ps: true }
      }
    } else if (w === 'eval' || /^(iex|invoke-expression)$/i.test(w)) {
      return { cmd: words.slice(i + 1).join(' '), ps }
    }
  }
  return undefined
}

// Co trafia do gałęzi: `src` to ref do rozwiązania (null = nie da się: kasowanie, --all),
// `dst` gałąź docelowa (null = bieżąca gałąź).
// `implicit`: push bez refspecu, czyli według push.default i remote.*.push.
type Target = { src: string | null; dst: string | null; implicit?: boolean }
// `mutates`: przed push stoi `git commit` z tego samego polecenia.
type Gate = { kind: 'git'; targets: Target[]; cwd?: string; mutates?: boolean } | { kind: 'pr'; args: string[]; cwd?: string }

const VALUE_FLAGS = new Set(['-o', '--push-option', '--receive-pack', '--exec', '--repo'])
const MERGE_VALUE_FLAGS = new Set(['-m', '--message', '-F', '--file', '-s', '--strategy', '-X', '--strategy-option', '--into-name'])

// Kawałek z git push / git merge / gh pr merge: jego bramka. `seen`: rozbiór rozpoznał git/gh z push/merge.
function gateOf(words: string[], cwd: string | undefined): { gate?: Gate; seen: boolean } {
  const g = gitArgs(words)
  const dir = g?.dir ? joinDir(cwd, g.dir) : cwd
  const a = g?.args ?? []
  if (a[0] === 'push') {
    const pos: string[] = []
    let all = false
    let del = false
    for (let k = 1; k < a.length; k++) {
      const w = a[k] ?? ''
      if (VALUE_FLAGS.has(w)) k++
      else if (w === '--all' || w === '--mirror' || w === '--branches') all = true
      else if (w === '-d' || w === '--delete') del = true
      else if (!w.startsWith('-')) pos.push(w)
    }
    // `-c push.default=…`, `-c remote.x.push=…`: konfiguracja z linii poleceń może skierować push na main.
    const cfgPush = (g?.cfg ?? []).some(c => /push/i.test(c))
    if (all || cfgPush) return { seen: true, gate: { kind: 'git', targets: [{ src: null, dst: 'main' }], cwd: dir } }
    const specs = pos.slice(1)
    if (specs.length === 0) return { seen: true, gate: { kind: 'git', targets: [{ src: 'HEAD', dst: null, implicit: true }], cwd: dir } }
    const targets = specs.map((spec): Target => {
      const r = spec.replace(/^\+/, '')
      const c = r.indexOf(':')
      const src = c < 0 ? r : r.slice(0, c)
      const dst = c < 0 ? r : r.slice(c + 1)
      const to = dst === 'HEAD' || dst === '@' ? null : dst.replace(/^(?:refs\/)?heads\//, '')
      // Wzorzec (`refs/heads/*:refs/heads/*`) obejmuje też main.
      if (to !== null && to.includes('*')) return { src: null, dst: 'main' }
      // Bez dwukropka cel wskazuje remote.*.push (może go przemapować), więc konfigurację czytamy też wtedy.
      return { src: del || src === '' ? null : src, dst: to, ...(c < 0 ? { implicit: true } : {}) }
    })
    return { seen: true, gate: { kind: 'git', targets, cwd: dir } }
  }
  if (a[0] === 'merge') {
    if (a.includes('--abort') || a.includes('--quit')) return { seen: true }
    const pos: string[] = []
    for (let k = 1; k < a.length; k++) {
      const w = a[k] ?? ''
      if (MERGE_VALUE_FLAGS.has(w)) k++
      else if (!w.startsWith('-')) pos.push(w)
    }
    const src = a.includes('--continue') ? 'MERGE_HEAD' : (pos[pos.length - 1] ?? '@{u}')
    return { seen: true, gate: { kind: 'git', targets: [{ src, dst: null }], cwd: dir } }
  }
  if (g && a.some(w => w === 'push' || w === 'merge')) return { seen: true }
  const i = words.findIndex(w => isExe(w, 'gh'))
  if (i >= 0 && words[i + 1] === 'pr' && words[i + 2] === 'merge') {
    return { seen: true, gate: { kind: 'pr', args: words.slice(i + 3), cwd } }
  }
  return { seen: false }
}

// --- Wdrożenie: pierwsze słowo kawałka to skrypt albo komenda wdrożenia ---

// Słowa przed właściwym poleceniem i ich flagi z wartością (`sudo -u root x`, `timeout 30 x`).
const PREFIX: Record<string, Set<string>> = {
  sudo: new Set(['-u', '-g', '-C', '-h', '-p', '-U', '-r', '-t', '-D', '--user', '--group']),
  env: new Set(['-u', '-C', '-S', '--unset', '--chdir']),
  nice: new Set(['-n', '--adjustment']),
  timeout: new Set(['-s', '-k', '--signal', '--kill-after']),
  time: new Set(['-f', '-o']),
  nohup: new Set(),
  exec: new Set(['-a']),
  command: new Set(),
  '.': new Set(),
  source: new Set(),
  call: new Set(),
}

// Indeks właściwego polecenia: po przypisaniach `FOO=1` i prefiksach z ich flagami.
function headIndex(words: string[]): number {
  let i = 0
  while (i < words.length) {
    const w = words[i] ?? ''
    if (/^[A-Za-z_]\w*=/.test(w)) {
      i++
      continue
    }
    const flags = Object.hasOwn(PREFIX, w) ? PREFIX[w] : undefined
    if (!flags) break
    i++
    while (i < words.length && ((words[i] ?? '').startsWith('-') || /^[A-Za-z_]\w*=/.test(words[i] ?? ''))) i += flags.has(words[i] ?? '') ? 2 : 1
    if (w === 'timeout' && /^\d/.test(words[i] ?? '')) i++
  }
  return i
}
const INTERP = new Set(['node', 'python', 'python3', 'py', 'bash', 'sh', 'zsh', 'pwsh', 'powershell', 'deno', 'bun', 'tsx', 'ruby', 'perl'])
const RUNNERS = new Set(['npm', 'pnpm', 'yarn', 'make', 'just'])
const RUNNER_VALUE_FLAGS = new Set(['--filter', '-F', '-C', '--dir', '--prefix', '-w', '--workspace', '-f', '--file'])
const GH_WF_VALUE_FLAGS = new Set(['-R', '--repo', '-r', '--ref', '-f', '--raw-field', '-F', '--field'])
const SSH_VALUE_FLAGS = new Set(['-p', '-i', '-o', '-l', '-F', '-J', '-L', '-R', '-D', '-b', '-c', '-E', '-e', '-m', '-O', '-Q', '-S', '-W', '-w', '-B', '-I'])
const NONE = new Set<string>()

const baseName = (w: string) => (w.split(/[\\/]/).pop() ?? '').toLowerCase().replace(/\.exe$/, '')

function positional(words: string[], from: number, valueFlags: Set<string>, skip: string[] = []): { word: string; at: number } | undefined {
  for (let k = from; k < words.length; k++) {
    const w = words[k] ?? ''
    if (valueFlags.has(w)) k++
    else if (!w.startsWith('-') && !skip.includes(w)) return { word: w, at: k }
  }
  return undefined
}

function isDeploy(words: string[], ps: boolean, depth: number): boolean {
  const i = headIndex(words)
  const head = words[i]
  if (head === undefined) return false
  const name = baseName(head)
  const rest = words.slice(i + 1)
  if (name === 'git') return false
  if (name === 'gh') return rest[0] === 'workflow' && rest[1] === 'run' && DEPLOY_WF.test(positional(rest, 2, GH_WF_VALUE_FLAGS)?.word ?? '')
  if (name === 'supabase') return rest.some((w, k) => w === 'db' && rest[k + 1] === 'push')
  if (name === 'vercel') return rest.some(w => w === '--prod' || w === '--prod=true')
  if (name === 'fly' || name === 'flyctl') return rest[0] === 'deploy'
  if (name === 'ssh') {
    const host = positional(rest, 0, SSH_VALUE_FLAGS)
    const remote = host ? rest.slice(host.at + 1).join(' ') : ''
    return depth < 3 && remote !== '' && analyze(remote, false, depth + 1).deploy
  }
  // `bash -c`, `pwsh -Command`: to rozbiera analyze() rekurencyjnie.
  if (INTERP.has(name)) return !nestedOf(words.slice(i), ps) && DEPLOY_NAME.test(baseName(positional(rest, 0, NONE)?.word ?? ''))
  if (RUNNERS.has(name)) return DEPLOY_NAME.test(positional(rest, 0, RUNNER_VALUE_FLAGS, ['run', 'run-script'])?.word ?? '')
  return DEPLOY_NAME.test(name)
}

// `cwd`: katalog po ostatnim `cd` w poleceniu (jeśli był).
type Analysis = { gates: Gate[]; deploy: boolean; unparsed: boolean; cwd?: string }

// Tekst wykonany przez powłokę/ssh/interpreter z wejścia (heredoc, `echo … | sh`).
function analyzeFed(f: Fed, depth: number): Analysis {
  if (depth >= 3) return { gates: [], deploy: false, unparsed: true }
  if (f.target === 'ssh') return { gates: [], deploy: analyze(f.text, false, depth + 1).deploy, unparsed: false }
  if (SHELLS.includes(f.target)) return analyze(f.text, false, depth + 1)
  if (f.target === 'pwsh' || f.target === 'powershell') return analyze(f.text, true, depth + 1)
  // Kod interpretera: nie rozbieramy go, ale git push/merge albo skrypt wdrożenia w nim blokują.
  const lines = f.text.split('\n').map(l => l.trim().split(/\s+/))
  return {
    gates: [],
    deploy: lines.some(l => DEPLOY_NAME.test(baseName(l[headIndex(l)] ?? ''))),
    unparsed: /\bgit\b[^\n]*\b(push|merge)(?![\w-])/.test(f.text),
  }
}

// Co `echo`/`printf` wypisuje do potoku; undefined, gdy tego nie widać (np. `cat plik`).
function echoed(words: string[]): string | undefined {
  const i = headIndex(words)
  const name = baseName(words[i] ?? '')
  if (name === 'echo' || name === 'write-output') return words.slice(i + 1).filter(w => !/^-[neE]+$/.test(w)).join(' ')
  if (name === 'printf') return (words[i + 1] ?? '').replace(/\\n/g, '\n')
  return undefined
}

// --- Model, w którym katalog i zmienne są rozstrzygane statycznie ---

// Słowa, które zmieniają katalog albo zmienne w sposób, którego model nie śledzi (gdziekolwiek w poleceniu).
const OUTSIDE_WORDS = new Set([
  'for', 'while', 'until', 'case', 'select', 'function', 'if', 'then', 'elif', 'else', 'do', 'done', 'fi', 'esac', 'coproc', '{', '}',
  'time', '!', 'eval', 'source', 'command', 'builtin', 'exec', 'declare', 'typeset', 'local', 'read', 'readonly', 'unset', 'let', 'mapfile',
  'readarray', 'getopts', 'alias', 'unalias', 'trap', 'chdir', 'pushd', 'popd', 'push-location', 'pop-location',
  'set-variable', 'new-variable', 'remove-variable', 'clear-variable', 'sv', 'nv', 'invoke-expression', 'iex', '+=', '-=',
])
// Przypisania, które zmieniają działanie `cd`/`git` albo repozytorium (też jako przedrostek polecenia).
const OUTSIDE_ASSIGN = /^(?:HOME|PWD|OLDPWD|CDPATH|GIT_[A-Z_]+)=/i
const OUTSIDE_GIT = /^(?:--git-dir|--work-tree|--namespace)|core\.(?:worktree|bare)/i
const REBIND = /^(?:[A-Za-z_]\w*|\$\w+)(?:\[[^\]]*\])?\+=|^[A-Za-z_]\w*\[[^\]]*\]=/
const PREFIX_DIR_FLAG = /^(?:-C|-D|-S|--chdir|--split-string)/

// Przypisanie zmiennej w całym kawałku: `NAME=v` (też `export NAME=v`), PowerShell `$name = v` i `$name=v`.
function assignOf(words: string[], ps: boolean): { name: string; value: string }[] | undefined {
  const list = (words[0] === 'export' ? words.slice(1) : words).map(w => /^([A-Za-z_]\w*)=([\s\S]*)$/.exec(w))
  if (list.length > 0 && list.every(m => m !== null)) return list.map(m => ({ name: m?.[1] ?? '', value: m?.[2] ?? '' }))
  if (!ps) return undefined
  const spaced = /^\$(\w+)$/.exec(words[0] ?? '')
  if (spaced && words[1] === '=' && words.length === 3) return [{ name: spaced[1] ?? '', value: words[2] ?? '' }]
  const glued = words.length === 1 ? /^\$(\w+)=([\s\S]*)$/.exec(words[0] ?? '') : null
  return glued ? [{ name: glued[1] ?? '', value: glued[2] ?? '' }] : undefined
}

// Tekst polecenia bez cudzysłowów, ciał heredoców i znaków wyjściowych; undefined, gdy cudzysłowy się nie domykają
// albo w cudzysłowie siedzi coś, co wykonuje się w bieżącej powłoce (backtick, `$((`, w PowerShellu `$(`).
function skeletonOf(cmd: string, ps: boolean): string | undefined {
  const t = stripBodies(cmd.replace(/\\\r?\n/g, ' ').replace(/`\r?\n/g, ' ')).text
  const esc = ps ? '`' : '\\'
  const single = (i: number) => {
    const j = t.indexOf("'", i + 1)
    return j < 0 ? -1 : j + 1
  }
  const sub = (from: number): number => {
    let depth = 1
    let i = from
    while (i < t.length) {
      const c = t[i]
      if (c === esc) i += 2
      else if (c === "'") i = single(i)
      else if (c === '"') i = dq(i)
      else if (c === '(') {
        depth++
        i++
      } else if (c === ')') {
        depth--
        i++
        if (depth === 0) return i
      } else i++
      if (i < 0) return -1
    }
    return -1
  }
  const dq = (from: number): number => {
    let i = from + 1
    while (i < t.length) {
      const c = t[i]
      if (c === esc) i += 2
      else if (c === '"') return i + 1
      else if (c === '`' && !ps) return -1
      else if (c === '$' && t[i + 1] === '(') {
        if (ps || t[i + 2] === '(') return -1
        i = sub(i + 2)
        if (i < 0) return -1
      } else i++
    }
    return -1
  }
  let out = ''
  let i = 0
  while (i < t.length) {
    const c = t[i]
    if (c === esc) {
      out += '_'
      i += 2
    } else if (c === "'" || c === '"') {
      i = c === "'" ? single(i) : dq(i)
      if (i < 0) return undefined
      out += '""'
    } else {
      out += c
      i++
    }
  }
  return out
}

const refsOf = (w: string, ps: boolean) => [...w.matchAll(/\$\{?[#!]?(\w+)/g)].map(m => (ps ? (m[1] ?? '').toLowerCase() : (m[1] ?? '')))

const READ_ONLY_GIT = new Set(['status', 'log', 'diff', 'show', 'rev-parse'])

// Git bez `-c`/`--config-env` (konfiguracja z linii poleceń potrafi uruchomić program, np. core.fsmonitor):
// podkomenda i jej argumenty albo undefined.
function plainGit(w: string[]): string[] | undefined {
  const head = headIndex(w)
  if (!isExe(w[head], 'git')) return undefined
  const g = gitArgs(w.slice(head))
  return g && g.cfg.length === 0 ? g.args : undefined
}

// Git, który niczego nie zmienia w gałęziach ani w HEAD i niczego nie zapisuje do pliku (`--output`).
function readOnlyGit(w: string[]): boolean {
  const a = plainGit(w)
  if (!a || w.some(x => x.startsWith('--output'))) return false
  return READ_ONLY_GIT.has(a[0] ?? '') || (a[0] === 'branch' && a.length === 2 && a[1] === '--show-current') || (a[0] === 'remote' && a.length === 2 && a[1] === '-v')
}

// `git add` i `git commit` (bez `--amend`): przed push bez nazwanego celu (patrz `modelOf`).
function stagingGit(w: string[]): 'add' | 'commit' | undefined {
  const a = plainGit(w)
  const sub = a?.[0]
  return (sub === 'add' || sub === 'commit') && !w.includes('--amend') ? sub : undefined
}

// Commity i pushe w poleceniu (też w łańcuchu `cd x && git commit && git push`), z tego samego rozbioru co bramka;
// `git commit --amend` też się liczy. `push` wygrywa z `commit`.
export function gitZapis(cmd: string, ps: boolean): 'commit' | 'push' | undefined {
  const sub = lex(cmd, ps).segs.map(s => plainGit(s.words)?.[0])
  return sub.includes('push') ? 'push' : sub.includes('commit') ? 'commit' : undefined
}

// Kawałek z git push/merge albo gh pr merge: ten, który bramka sprawdza.
function isGateSeg(w: string[]): boolean {
  const head = headIndex(w)
  if (isExe(w[head], 'gh')) return w[head + 1] === 'pr' && w[head + 2] === 'merge'
  if (!isExe(w[head], 'git')) return false
  const sub = gitArgs(w.slice(head))?.args[0]
  return sub === 'push' || sub === 'merge'
}

// Whitelist: model to kawałki rozdzielone `;`, nową linią i `&&`, z których każdy to (a) przypisanie zmiennej,
// (b) `cd|Set-Location|sl <ścieżka>`, (c) polecenie git/gh, (d) inne polecenie bez słów zmieniających katalog
// czy zmienne. Cokolwiek innego w poleceniu (pętle, `if`, `{`, `(`, `|`, `||`, `&`, `eval`, `pushd`, `declare`,
// `--git-dir`, `env -C`…) = `outside`: katalog docelowy jest nierozwiązany.
// `assignedOnce`: nazwy przypisane dokładnie raz formą (a); `tainted`: nazwy wspomniane gdziekolwiek poza
// ścieżką `cd`/`git -C` (taka nazwa mogła zostać przepisana: `${R:=x}`), nie są rozwijane.
function modelOf(cmd: string, segs: Seg[], ps: boolean): { outside: boolean; mutates: boolean; assignedOnce: Set<string>; tainted: Set<string> } {
  const assignedOnce = new Set<string>()
  const tainted = new Set<string>()
  const skeleton = skeletonOf(cmd, ps)
  let outside =
    skeleton === undefined ||
    /[()`|]/.test(skeleton) ||
    /&/.test(skeleton.replace(/&&/g, '').replace(/[0-9]*[<>]&[0-9-]*|&>>?/g, ''))
  const counts = new Map<string, number>()
  const key = (n: string) => (ps ? n.toLowerCase() : n)
  // Bramka sprawdza gałąź i sha przed poleceniem, więc wszystko, co stoi przed push/merge i mogłoby je zmienić
  // (commit, checkout, reset…), wyprowadza polecenie poza model. Przed nim wolno: `cd`, przypisanie, git tylko do odczytu.
  const lastGate = segs.map(s => isGateSeg(s.words)).lastIndexOf(true)
  // `git add`/`git commit` przed push na bieżącą gałąź (cel bez nazwy) albo na nazwaną gałąź inną niż main: gałąź się
  // nie zmienia, a commit z tego samego polecenia bramka widzi dopiero po fakcie, więc push na bieżącą gałąź będącą
  // main jest odmową (`mutates`).
  const lastSub = lastGate >= 0 ? gitArgs(segs[lastGate]?.words ?? [])?.args[0] : undefined
  const lastGateOf = lastGate >= 0 ? gateOf(segs[lastGate]?.words ?? [], undefined).gate : undefined
  const stagingOk = lastSub === 'push' && lastGateOf?.kind === 'git' && lastGateOf.targets.every(t => t.dst === null || (!isMain(t.dst) && !t.dst.includes('*')))
  const hasCurrent = lastGateOf?.kind === 'git' && lastGateOf.targets.some(t => t.dst === null)
  let mutates = false
  for (const [k, s] of segs.entries()) {
    const w = s.words
    const head = headIndex(w)
    const assigned = assignOf(w, ps)
    const staging = stagingGit(w)
    if (k < lastGate && staging === 'commit' && stagingOk && hasCurrent) mutates = true
    if (k < lastGate && !assigned && !isCd(w[0], ps) && !readOnlyGit(w) && !(staging && stagingOk)) outside = true
    // `cd` w środku kawałka (`X=1 cd d`, `$x = cd d`, `$null = Set-Location d`) działa w innym kontekście.
    if (w.slice(1).some(x => CD_WORDS.includes(x.toLowerCase()))) outside = true
    if (w.some(x => OUTSIDE_WORDS.has(x.toLowerCase()) || OUTSIDE_ASSIGN.test(x) || OUTSIDE_GIT.test(x))) outside = true
    if (w.some(x => REBIND.test(x))) outside = true
    if (ps && w.some((x, i) => /^\$env:\w+$/i.test(x) && w[i + 1] === '=')) outside = true
    const h = baseName(w[head] ?? '')
    if (w[head] === '.' || (h === 'printf' && w.includes('-v'))) outside = true
    // Przedrostek (`env -C d`, `sudo -D d`) zmienia katalog polecenia; git/gh musi stać na początku.
    if (w.slice(0, head).some(x => PREFIX_DIR_FLAG.test(x))) outside = true
    if (assigned) {
      for (const x of assigned) {
        const k = key(x.name)
        counts.set(k, (counts.get(k) ?? 0) + 1)
        for (const r of refsOf(x.value, ps)) tainted.add(r)
      }
      continue
    }
    // `CD`, `sl` w bashu to nieznane polecenie, ale przy `cd` w innej wielkości liter nie zgadujemy.
    if (!ps && CD_WORDS.includes((w[0] ?? '').toLowerCase()) && w[0] !== 'cd') outside = true
    const cd = isCd(w[0], ps)
    if (cd) {
      if (w.length > 2 || (w[1] ?? '').startsWith('-')) outside = true
      continue
    }
    // Ścieżka z `git -C <ścieżka>` może zawierać zmienne; reszta kawałka je tylko wspomina.
    const gitAt = w.findIndex(x => isExe(x, 'git'))
    const pathAt = new Set<number>()
    if (gitAt >= 0) {
      for (let j = gitAt + 1; j < w.length && (w[j] ?? '').startsWith('-'); j += ['-C', '-c'].includes(w[j] ?? '') ? 2 : 1) {
        if (w[j] === '-C') pathAt.add(j + 1)
      }
    }
    w.forEach((x, i) => {
      if (pathAt.has(i)) return
      if ((isExe(x, 'git') || isExe(x, 'gh')) && i !== head) outside = true
      for (const r of refsOf(x, ps)) tainted.add(r)
    })
  }
  for (const [k, n] of counts) if (n === 1) assignedOnce.add(k)
  return { outside, mutates, assignedOnce, tainted }
}

function analyze(cmd: string, ps: boolean, depth = 0): Analysis {
  const res: Analysis = { gates: [], deploy: false, unparsed: false }
  const { segs, fed } = lex(cmd, ps)
  const merge = (inner: Analysis, cwd?: string) => {
    res.gates.push(...inner.gates.map(g => ({ ...g, cwd: g.cwd ? joinDir(cwd, g.cwd) : cwd })))
    res.deploy ||= inner.deploy
    res.unparsed ||= inner.unparsed
  }
  for (const f of fed) merge(analyzeFed(f, depth))
  let cwd: string | undefined
  let seen = false
  // Katalog i zmienne rozstrzygamy tylko w wąskim modelu (patrz `modelOf`); poza nim katalog docelowy
  // jest nierozwiązany i bramka odmawia dla push/merge do main.
  const model = modelOf(cmd, segs, ps)
  const nameKey = (n: string) => (ps ? n.toLowerCase() : n)
  const vars: Record<string, string> = {}
  const expand = (w: string) =>
    w.replace(/\$(?:\{(\w+)\}|(\w+))/g, (m, a?: string, b?: string) => {
      const key = nameKey(a ?? b ?? '')
      return Object.hasOwn(vars, key) ? (vars[key] ?? m) : m
    })
  // Łańcuch `a && b && c` wykonuje się do pierwszej porażki; `skippable[k]` = segment k może zostać pominięty.
  const skippable: boolean[] = []
  let chainCds = 0
  for (const [k, s] of segs.entries()) {
    // `echo '<polecenie>' | sh`: wypisany tekst wykona następny kawałek.
    const next = segs[k + 1]
    const target = s.sep === '|' && next ? baseName(next.words[headIndex(next.words)] ?? '') : ''
    if (FEEDABLE.has(target)) {
      const text = echoed(s.words)
      if (text !== undefined) merge(analyzeFed({ target, text }, depth), cwd)
    }
    const prev = segs[k - 1]
    if (prev && prev.sep !== '&&') {
      // Nowy łańcuch. Dwa `cd` w poprzednim (`cd a && cd b; git push`): pierwszy mógł zawieść (a nie jest
      // sprawdzany przez bramkę), więc katalog to a, b albo dotychczasowy. Jeden `cd` bramka sprawdza sama:
      // git uruchomiony w jego katalogu, więc `cd` do niego się powiedzie.
      if (chainCds >= 2) cwd = CONDITIONAL_CD
      chainCds = 0
    }
    const prevStable = prev !== undefined && (isCd(prev.words[0], ps) || assignOf(prev.words, ps) !== undefined)
    skippable[k] = prev !== undefined && prev.sep === '&&' && (skippable[k - 1] === true || !prevStable)
    const assigned = assignOf(s.words, ps)
    if (assigned) {
      for (const x of assigned) {
        const key = nameKey(x.name)
        if (!skippable[k] && model.assignedOnce.has(key) && !model.tainted.has(key)) vars[key] = expand(x.value)
      }
      continue
    }
    const words = s.words.map(expand)
    if (isCd(words[0], ps)) {
      chainCds++
      cwd = skippable[k] ? CONDITIONAL_CD : joinDir(cwd, words[1] ?? '~')
      continue
    }
    const nested = depth < 3 ? nestedOf(s.words, ps) : undefined
    if (nested) {
      merge(analyze(nested.cmd, nested.ps, depth + 1), cwd)
      continue
    }
    const g = gateOf(words, cwd)
    if (g.gate) res.gates.push(g.gate)
    seen ||= g.seen
    if (isDeploy(s.words, ps, depth)) res.deploy = true
    // `gh api …/pulls/12/merge` albo `…/merges` scala bez `gh pr merge`.
    if (s.words.some(w => isExe(w, 'gh')) && s.words.includes('api') && s.words.some(w => /\/merges?(?:[/?]|$)/.test(w))) {
      res.unparsed = true
    }
  }
  // Ostatnia deska: git z push/merge albo gh z pr merge poza cudzysłowami, a rozbiór ich nie rozpoznał.
  if (!seen) {
    const bare = segs.flatMap(s => s.bare)
    const git = bare.some(w => isExe(w, 'git')) && bare.some(w => w === 'push' || w === 'merge')
    const gh = bare.some(w => isExe(w, 'gh')) && bare.includes('pr') && bare.includes('merge')
    if (git || gh) res.unparsed = true
  }
  if (model.mutates) res.gates = res.gates.map(g => (g.kind === 'git' ? { ...g, mutates: true } : g))
  if (model.outside) res.gates = res.gates.map(g => ({ ...g, cwd: CONDITIONAL_CD }))
  res.cwd = model.outside ? CONDITIONAL_CD : cwd
  return res
}

// Bez odczytu repo: czy push/merge może iść do main (gałąź nieznana = może).
function mayHitMain(g: Gate): boolean {
  return g.kind === 'pr' || g.targets.some(t => t.dst === null || t.implicit === true || isMain(t.dst))
}

const PR_VALUE_FLAGS = new Set(['-R', '--repo', '-t', '--subject', '-b', '--body', '-F', '--body-file', '-A', '--author-email', '--match-head-commit'])

// Głowa i baza PR-a z `gh pr view`, z tym samym repo i PR-em co `gh pr merge`.
function prView(args: string[]): { argv: string[]; target?: string } {
  const argv = ['gh', 'pr', 'view']
  let target: string | undefined
  for (let k = 0; k < args.length; k++) {
    const w = args[k] ?? ''
    if (w === '-R' || w === '--repo') argv.push('--repo', args[++k] ?? '')
    else if (w.startsWith('--repo=')) argv.push(w)
    else if (/^-R./.test(w)) argv.push('--repo', w.slice(2))
    else if (PR_VALUE_FLAGS.has(w)) k++
    else if (!w.startsWith('-') && target === undefined) target = w
  }
  if (target !== undefined) argv.push(target)
  return { argv, target }
}

async function prInfo($: EngineInterface, args: string[], cwd?: string): Promise<{ head: string; base: string } | undefined> {
  const { argv } = prView(args)
  const out = await run($, [...argv, '--json', 'headRefOid,baseRefName'], cwd)
  if (out?.exitCode !== 0) return undefined
  try {
    const v = JSON.parse(out.stdout) as { headRefOid?: unknown; baseRefName?: unknown }
    return typeof v.headRefOid === 'string' && typeof v.baseRefName === 'string' ? { head: v.headRefOid, base: v.baseRefName } : undefined
  } catch {
    return undefined
  }
}

// `git push` bez refspecu idzie według push.default i remote.*.push, które mogą wskazywać main bez względu
// na bieżącą gałąź. Błąd odczytu konfiguracji = ryzyko.
async function pushConfigRisky($: EngineInterface, cwd?: string): Promise<boolean> {
  const readable = (o: { exitCode: number } | null) => o !== null && (o.exitCode === 0 || o.exitCode === 1)
  const rp = await run($, ['git', 'config', '--get-regexp', '^remote\\..*\\.push$'], cwd)
  if (!rp || !readable(rp)) return true
  if (rp.exitCode === 0 && rp.stdout.trim() !== '') return true
  const pd = await run($, ['git', 'config', '--get', 'push.default'], cwd)
  if (!pd || !readable(pd)) return true
  return /^(matching|upstream|tracking)$/i.test(pd.stdout.trim())
}

async function revParse($: EngineInterface, ref: string, cwd?: string): Promise<string | undefined> {
  const out = await run($, ['git', 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`], cwd)
  return out?.exitCode === 0 ? out.stdout.trim() || undefined : undefined
}

function commandOf(e: unknown): { cmd: string; ps: boolean } | undefined {
  const x = e as { tool?: unknown; command?: unknown }
  return (x.tool === 'Bash' || x.tool === 'PowerShell') && typeof x.command === 'string'
    ? { cmd: x.command, ps: x.tool === 'PowerShell' }
    : undefined
}

const UNBLOCK_OWNER = ' Or the owner starts their prompt with "bez przeglądu" (or "skip review"); that allows the next such command once.'

const DENY_REVIEW = (cmd: string, ref: string, sha: string | undefined, verdict: Werdykt | undefined, dir?: string) =>
  `sztab: blocked \`${cmd.slice(0, 80)}\`. Merging or pushing into main/master needs a passed review, and ` +
  (sha
    ? `commit ${sha.slice(0, 12)} (${ref}) has ${verdict ? `verdict "${verdict}"` : 'no review verdict'}.`
    : `the commit to be merged (${ref}) could not be resolved in ${dir ? `repository ${dir}` : 'the session repository'}.` +
      (dir && UNRESOLVED.test(dir)
        ? ' The command has steps before the push/merge or constructs the gate cannot follow; run the push/merge as its own command (`git -C <literal path> push …`).'
        : '')) +
  ` To unblock: spawn sztab:recenzent on ${sha ? `commit ${sha}` : 'this diff'}; its last line \`verdict: ok sha: ${sha ?? '<sha>'}\` unblocks it.` +
  UNBLOCK_OWNER

const DENY_PUSHCFG = (cmd: string, dir?: string) =>
  `sztab: blocked \`${cmd.slice(0, 80)}\`. A push without a refspec follows push.default and remote.*.push in ${dir ?? 'the session repository'}, ` +
  'which may reach main/master (or the config could not be read). Name the branch: `git push origin <branch>`.' +
  UNBLOCK_OWNER

const DENY_MUTATES = (cmd: string, branch: string) =>
  `sztab: blocked \`${cmd.slice(0, 80)}\`. The command commits and pushes to ${branch === '' ? 'an unknown branch' : branch} in one go, ` +
  'so the gate cannot see the commit that goes out. Commit first, get the review, then run the push as its own command.' +
  UNBLOCK_OWNER

const DENY_PR = (cmd: string) =>
  `sztab: blocked \`${cmd.slice(0, 80)}\`. \`gh pr view\` could not read the PR's base and head, so the gate cannot tell ` +
  'whether it merges into main/master. Check gh auth and the PR number/repo, then retry.' +
  UNBLOCK_OWNER

const DENY_UNPARSED = (cmd: string) =>
  `sztab: blocked \`${cmd.slice(0, 80)}\`. It looks like a push or merge (git push/merge, gh pr merge, gh api …/merge) ` +
  'that the gate could not parse, so it may go into main/master and needs a review. Run it as a plain command ' +
  '(e.g. `git push origin <branch>`, `gh pr merge <n>`) so the gate can check the target.' +
  UNBLOCK_OWNER


const DENY_DEPLOY = (cmd: string) =>
  `sztab: blocked \`${cmd.slice(0, 80)}\`. Deploys need the owner's explicit go-ahead. ` +
  'Ask the owner to start their prompt with "wdrażaj" (or "deploy now"); it allows the next deploy command once.'


async function judge($: EngineInterface, cmd: string, ps: boolean, agentId?: string): Promise<string | undefined> {
  const a = analyze(cmd, ps)
  // Subagent: katalog z agent.spawn (`cwd`), inaczej katalog sesji, jak dla samego Basha.
  // `cd` w poleceniu liczy się tylko dla tego polecenia (powłoka agenta wraca do swojego katalogu).
  const base = agentId ? (await read($, agentCwd))[agentId] : undefined
  const mainGate = await read($, bramkaMain)
  const joined = mainGate ? a.gates.filter(mayHitMain).map(g => ({ ...g, cwd: g.cwd ? joinDir(base, g.cwd) : base })) : []
  const home = joined.some(g => g.cwd !== undefined) ? await homeDirs($) : {}
  const gates = joined.map(g => ({ ...g, cwd: g.cwd === undefined ? undefined : toNative(expandHome(g.cwd, home), home) }))
  const unparsed = mainGate && a.unparsed
  if (gates.length === 0 && !a.deploy && !unparsed) return undefined

  const z = await read($, zgoda)
  let reviewDenied = unparsed ? DENY_UNPARSED(cmd) : undefined
  if (!reviewDenied && gates.length > 0) {
    // Werdykty z magazynu (też z innych sesji) razem ze stanem sesji.
    const all = mergeVerdicts(await read($, przeglady), await loadPrzeglady($))
    // Gałąź nieznana (błąd, odłączony HEAD) = może być main.
    const branches = new Map<string, string>()
    const branchOf = async (cwd?: string) => {
      const key = cwd ?? ''
      if (!branches.has(key)) {
        const out = await run($, ['git', 'branch', '--show-current'], cwd)
        branches.set(key, out?.exitCode === 0 ? out.stdout.trim() : '')
      }
      return branches.get(key) ?? ''
    }
    const check = (ref: string, sha: string | undefined, dir?: string) => {
      const verdict = sha ? verdictFor(sha, all) : undefined
      return verdict === 'ok' ? undefined : DENY_REVIEW(cmd, ref, sha, verdict, dir)
    }
    for (const g of gates) {
      if (g.kind === 'pr') {
        const pr = await prInfo($, g.args, g.cwd)
        if (!pr) reviewDenied = DENY_PR(cmd)
        else if (isMain(pr.base)) reviewDenied = check('PR head', pr.head, g.cwd)
      } else {
        for (const t of g.targets) {
          const mainCapable = t.dst === null || isMain(t.dst)
          if (!mainCapable && !t.implicit) continue
          // Katalogu z `cd`/`-C` nie da się ustalić (nieznana zmienna): nie wiadomo, które repo ani jaka gałąź = odmowa.
          const dir = g.cwd
          if (dir !== undefined && UNRESOLVED.test(dir)) {
            reviewDenied = check(t.src ?? 'all/deleted refs', undefined, dir)
            break
          }
          // Cel bez dwukropka albo bez refspecu może przemapować konfiguracja (push.default, remote.*.push).
          const cfgRisky = async () => t.implicit === true && (await pushConfigRisky($, dir))
          if (!mainCapable) {
            if (await cfgRisky()) reviewDenied = DENY_PUSHCFG(cmd, dir)
            if (reviewDenied) break
            continue
          }
          if (t.dst === null) {
            const b = await branchOf(dir)
            if (b !== '' && !isMain(b)) {
              if (await cfgRisky()) reviewDenied = DENY_PUSHCFG(cmd, dir)
              if (reviewDenied) break
              continue
            }
            if (g.mutates) {
              reviewDenied = DENY_MUTATES(cmd, b)
              break
            }
          }
          reviewDenied = check(t.src ?? 'all/deleted refs', t.src === null ? undefined : await revParse($, t.src, dir), dir)
          if (!reviewDenied && (await cfgRisky())) reviewDenied = DENY_PUSHCFG(cmd, dir)
          if (reviewDenied) break
        }
      }
      if (reviewDenied) break
    }
  }
  if (reviewDenied && !z.bezPrzegladu) return reviewDenied
  if (a.deploy && !z.wdrazaj) return DENY_DEPLOY(cmd)
  // Zgoda właściciela działa na jedno polecenie.
  if (reviewDenied || a.deploy) {
    await update($, zgoda, prev => ({
      bezPrzegladu: reviewDenied ? false : prev.bezPrzegladu,
      wdrazaj: a.deploy ? false : prev.wdrazaj,
    }))
  }
  return undefined
}

type RepoView = { sync: string; changes: string; ci: string; marks: (c: RepoCommit) => { mark: string; color?: string; label: string } }

function viewOf(snap: RepoSnap, all: Record<string, Werdykt>): RepoView {
  return {
    sync: snap.ahead === undefined ? 'brak upstreamu' : `↑${snap.ahead} ↓${snap.behind ?? 0}`,
    changes: snap.files === 0 ? 'bez zmian' : `${snap.files} ${pliki(snap.files)} · +${snap.added} −${snap.removed}`,
    ci: snap.pr?.ci === 'ok' ? ' · CI ✓' : snap.pr?.ci === 'fail' ? ' · CI ✗' : snap.pr?.ci === 'pending' ? ' · CI …' : '',
    marks: c => {
      const v = verdictFor(c.sha, all)
      return v === 'ok'
        ? { mark: '✓', color: 'success', label: 'przejrzany' }
        : v === 'changes'
          ? { mark: '⚠', color: 'warning', label: 'uwagi' }
          : v === 'reject'
            ? { mark: '✗', color: 'error', label: 'odrzucony' }
            : { mark: '○', label: 'nieprzejrzany' }
    },
  }
}

// Sekcja „Repo” panelu; register.tsx podaje elementy i stan (bez $: ten nie przechodzi przez import).
export function repoDesktop(ui: Pick<Elements['desktop'], 'Box' | 'Text'>, snap: RepoSnap | null, all: Record<string, Werdykt>) {
  if (!snap) return null
  const { Box, Text } = ui
  const v = viewOf(snap, all)
  return (
    <Box flexDirection="column">
      <Box flexDirection="row" justifyContent="space-between">
        <Text dimColor>Repo</Text>
        <Text dimColor>{v.changes}</Text>
      </Box>
      <Text wrap="truncate-end">
        <Text bold>{snap.branch}</Text>
        <Text dimColor>{` · ${v.sync}`}</Text>
      </Text>
      {snap.commits.map(c => {
        const m = v.marks(c)
        return (
          <Text key={`commit-${c.sha}`} wrap="truncate-end">
            <Text color={m.color} dimColor={!m.color}>{`${m.mark} `}</Text>
            <Text dimColor>{`${c.sha.slice(0, 7)} `}</Text>
            {c.subject}
            <Text dimColor>{`  ${c.pushed ? '' : '↑ '}${c.when} · ${m.label}`}</Text>
          </Text>
        )
      })}
      {snap.pr && <Text dimColor wrap="truncate-end">{`PR #${snap.pr.number}${v.ci}`}</Text>}
    </Box>
  )
}

export function repoTerminal(ui: Pick<Elements['terminal'], 'Box' | 'Text'>, snap: RepoSnap | null, all: Record<string, Werdykt>) {
  if (!snap) return null
  const { Box, Text } = ui
  const v = viewOf(snap, all)
  return (
    <Box flexDirection="column" marginTop={1}>
      <Text bold wrap="truncate-end">{`Repo — ${snap.branch} · ${v.sync}`}</Text>
      <Text dimColor wrap="truncate-end">{v.changes}</Text>
      {snap.commits.map(c => {
        const m = v.marks(c)
        return (
          <Text key={`commit-${c.sha}`} wrap="truncate-end">
            <Text color={m.color} dimColor={!m.color}>{m.mark}</Text>
            {` ${c.sha.slice(0, 7)} ${c.subject}`}
            <Text dimColor>{`  ${c.pushed ? '' : '↑ '}${c.when} · ${m.label}`}</Text>
          </Text>
        )
      })}
      {snap.pr && <Text dimColor wrap="truncate-end">{`PR #${snap.pr.number}${v.ci}`}</Text>}
    </Box>
  )
}

function pliki(n: number): string {
  if (n === 1) return 'plik'
  const d = n % 10
  const dd = n % 100
  return d >= 2 && d <= 4 && (dd < 12 || dd > 14) ? 'pliki' : 'plików'
}

export function registerRepo(on: Parameters<Register>[0]): void {
  // register.tsx trzyma hooki session.start i turn.complete bez matchera, a drugi taki sam
  // silnik odrzuca; matcher łapiący wszystko daje własny hook (a $ nie przechodzi przez import).
  on('session.start', { cwd: /./ }, async ($, e, next) => {
    const result = await next(e)
    const saved = await loadPrzeglady($)
    await update($, przeglady, prev => ({ ...saved, ...prev }))
    const main = await loadBramka($)
    await update($, bramkaMain, () => main)
    $.clock.every(15000, () => void refreshRepo($))
    void refreshRepo($)
    return result
  })

  // Po turze głównej: odświeżenie repo. Po turze recenzenta: werdykt z ostatniej linii.
  on('turn.complete', { turnId: /./ }, async ($, e, next) => {
    const result = await next(e)
    if (!e.agentId) {
      void refreshRepo($)
      return result
    }
    const row = (await read($, agents)).find(r => r.id === e.agentId)
    if (row?.type.endsWith('recenzent')) {
      const found = [...e.answer.matchAll(VERDICT_RE)].pop()
      if (found?.[1] && found[2]) await savePrzeglad($, found[2].toLowerCase(), found[1].toLowerCase() as Werdykt)
    }
    return result
  })

  // Ostatni prompt właściciela: zgoda na jedno polecenie bez przeglądu albo jedno wdrożenie,
  // tylko gdy prompt zaczyna się od tej frazy.
  on('prompt.submit', async ($, e, next) => {
    await zapamietajOrigin($, e.origin?.kind)
    // Pochodzenie decyduje, czy to człowiek; tekst tylko, czy to zgoda.
    if (HUMAN.has(e.origin?.kind)) {
      const text = slowaWlasciciela(e.text)
      await update($, zgoda, () => ({
        bezPrzegladu: CONSENT_NO_REVIEW.test(text),
        wdrazaj: CONSENT_DEPLOY.test(text),
      }))
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // Katalog subagenta, gdy wywołanie Agent go podało; bez niego agent pracuje w katalogu sesji.
  on('agent.spawn', { subagentType: /./ }, async ($, e, next) => {
    const result = await next(e)
    const id = result.agentId
    const dir = e.cwd
    if (id && dir) await update($, agentCwd, prev => ({ ...prev, [id]: dir }))
    return result
  }).catch(($, e, next) => next(e))

  // Bramka: merge/push do main po werdykcie recenzenta, wdrożenie po „wdrażaj”.
  // Z matcherem, bo hook czynności w register.tsx zajmuje tool.call bez matchera.
  on('tool.call', { tool: ['Bash', 'PowerShell'] }, async ($, e, next) => {
    const c = commandOf(e)
    if (c === undefined) return next(e)
    const deny = await judge($, c.cmd, c.ps, e.agentId)
    if (deny) return { deny }
    const r = await next(e)
    // Przypomnienie o koszcie: tylko po udanym poleceniu głównej sesji, bez czekania i bez wpływu na wynik.
    try {
      const x = r as { deny?: string; isError?: boolean; result?: { interrupted?: boolean } }
      const z = x.deny === undefined && !x.isError && !x.result?.interrupted && e.agentId === undefined ? gitZapis(c.cmd, c.ps) : undefined
      if (z) void przypomnij($, z, lex(c.cmd, c.ps).segs.some(s => plainGit(s.words)?.[0] === 'commit'))
    } catch {
      // przypomnienie nie może zmienić wyniku polecenia
    }
    return r
  }).catch(($, e, next) => {
    if (next.called) return next(e)
    const c = commandOf(e)
    if (c === undefined) return next(e)
    const a = analyze(c.cmd, c.ps)
    const risky = a.deploy || a.unparsed || a.gates.some(mayHitMain)
    return risky ? { deny: 'sztab: the merge/deploy gate could not check this command, so it is blocked. Retry it.' } : next(e)
  })
}
