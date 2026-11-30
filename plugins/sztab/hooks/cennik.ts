// Cennik API w USD za milion tokenów: [wejście, wyjście, odczyt cache]. Zapis do cache = WSP_ZAPISU × wejście.
// Stan z 2026-10; nieznany model liczy się jak Sonnet.
const PRICES: [RegExp, number, number, number][] = [
  [/fable|mythos/, 10, 50, 0.25],
  [/opus-5-5/, 4, 20, 0.2],
  [/opus/, 5, 25, 0.5],
  [/sonnet-5/, 2, 10, 0.2],
  [/sonnet/, 3, 15, 0.3],
  [/haiku-5/, 0.1, 0.5, 0.01],
  [/haiku/, 1, 5, 0.1],
]

// Zapis do cache z TTL 5 min kosztuje 1,25 × wejście, z TTL 1 h 2 ×. Wtyczka nie widzi TTL
// (usage ma tylko sumę `cache_creation_input_tokens`), więc to szacunek; koszt sesji z hosta jest dokładny.
const WSP_ZAPISU = 1.25

export type Usage = {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
  model?: string
}

// Koszt w USD rozbity na składniki: zwykłe wejście, zapis cache, odczyt cache, wyjście.
export function skladniki(u: Usage, fallbackModel: string): { we: number; zapis: number; odczyt: number; wy: number } {
  const id = (u.model ?? fallbackModel).toLowerCase()
  const [, inp, out, read] = PRICES.find(([re]) => re.test(id)) ?? [/./, 2, 10, 0.2]
  return {
    we: (u.input_tokens * inp) / 1e6,
    zapis: (u.cache_creation_input_tokens * inp * WSP_ZAPISU) / 1e6,
    odczyt: (u.cache_read_input_tokens * read) / 1e6,
    wy: (u.output_tokens * out) / 1e6,
  }
}

export function costOf(u: Usage, fallbackModel: string): number {
  const s = skladniki(u, fallbackModel)
  return s.we + s.zapis + s.odczyt + s.wy
}
