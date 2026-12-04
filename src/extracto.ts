// ============================================================
// Leitor de extractos (v118) — corre no aparelho de quem carrega o ficheiro
//
// Transforma um extracto de banco ou de carteira (Excel, CSV ou PDF de
// texto) em linhas normalizadas: data, descrição, valor com sinal
// (+ entrou, − saiu), saldo e referência. Ao servidor só chegam essas
// linhas: o ficheiro nunca sai do aparelho.
//
// Como cada banco exporta à sua maneira, o leitor não conhece bancos:
//   1. lê o ficheiro para uma TABELA (linhas de células);
//   2. DETECTA qual é a linha dos títulos e o que é cada coluna, pelos
//      títulos («Data», «Descrição», «Débito», «Crédito», «Saldo»…) ou,
//      sem títulos, pelo conteúdo;
//   3. APLICA esse mapa e confere com o saldo, se o extracto o trouxer:
//      se o saldo bate linha a linha, o ficheiro foi bem lido.
// O dono pode corrigir o mapa à mão; fica guardado na conta para o
// extracto seguinte do mesmo banco sair sozinho.
//
// Este módulo não toca no ecrã nem na rede. As bibliotecas pesadas
// (Excel e PDF) são entregues por quem o chama, para só serem carregadas
// quando fazem falta.
// ============================================================

export type Celula = string | number | null
export type Tabela = { nome: string; linhas: Celula[][] }
export type Papel = 'date' | 'description' | 'debit' | 'credit' | 'amount' | 'balance' | 'reference' | 'fee' | 'sign' | 'ignore'
// 'sign' = uma coluna à parte que diz se o valor é débito ou crédito («D»/«C», «Débito»/«Crédito»)
export type Mapa = {
  headerRow: number            // linha dos títulos (−1 = o ficheiro não tem títulos)
  cols: Papel[]                // o que é cada coluna
  dateFmt: 'dmy' | 'mdy' | 'ymd'
  invert: boolean              // numa coluna única de valor: os positivos são saídas
  porTitulos: boolean          // as colunas foram reconhecidas pelos títulos (true) ou adivinhadas pelo conteúdo (false)
}
export type Linha = { date: string; description: string; amount: number; balance: number | null; reference: string | null }
export type Leitura = {
  linhas: Linha[]
  saltadas: number                     // linhas do ficheiro sem data ou sem valor (títulos, saldos, totais)
  saldo: 'bate' | 'nao-bate' | 'sem-saldo'
  sinalPeloSaldo: boolean              // o sentido de cada valor foi tirado da variação do saldo
  de: string | null; ate: string | null
  entradas: number; saidas: number     // totais, para o dono conferir com o resumo do extracto
}
export type Bibliotecas = {
  xlsx: () => Promise<any>                     // SheetJS
  pdf: () => Promise<any>                      // pdf.js (getDocument)
  // Na aplicação o Excel é lido à parte (num worker, com tempo limite), para a biblioteca que o abre ficar
  // isolada do resto. Quem der esta função não precisa de dar `xlsx`.
  excel?: (bytes: Uint8Array) => Promise<Tabela[]>
}
export class ErroLeitura extends Error {
  constructor(public codigo: 'vazio' | 'grande' | 'digitalizado' | 'senha' | 'formato' | 'sem-tabela', msg: string) { super(msg) }
}

// ── texto ────────────────────────────────────────────────────
const semAcentos = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const chave = (v: Celula) => semAcentos(String(v ?? '')).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const texto = (v: Celula) => v == null ? '' : String(v).replace(/\s+/g, ' ').trim()

// ── datas ────────────────────────────────────────────────────
const MESES: Record<string, number> = { jan: 1, fev: 2, feb: 2, mar: 3, abr: 4, apr: 4, mai: 5, may: 5, jun: 6, jul: 7, ago: 8, aug: 8, set: 9, sep: 9, out: 10, oct: 10, nov: 11, dez: 12, dec: 12 }
const iso = (y: number, m: number, d: number): string | null => {
  if (y < 100) y += 2000
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}
// As partes numéricas de uma data escrita com números («03/11/2026» → [3, 11, 2026]); null se não é uma data assim.
function partes(s: string): { a: number; b: number; c: number; ymd: boolean } | null {
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/)
  if (m) return { a: +m[1], b: +m[2], c: +m[3], ymd: true }
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/)
  if (m) return { a: +m[1], b: +m[2], c: +m[3], ymd: false }
  return null
}
export function lerData(v: Celula, fmt: Mapa['dateFmt'] = 'dmy'): string | null {
  if (v == null || typeof v === 'number') return null
  const s = String(v).trim()
  const p = partes(s)
  if (p) return p.ymd ? iso(p.a, p.b, p.c) : fmt === 'mdy' ? iso(p.c, p.a, p.b) : iso(p.c, p.b, p.a)
  // «3 Nov 2026», «03-nov-26», «3 de Novembro de 2026»
  const m = semAcentos(s).toLowerCase().match(/^(\d{1,2})[\s\-/.]+(?:de\s+)?([a-z]{3,9})\.?[\s\-/.,]+(?:de\s+)?(\d{4}|\d{2})(?!\d)/)
  if (m && MESES[m[2].slice(0, 3)]) return iso(+m[3], MESES[m[2].slice(0, 3)], +m[1])
  return null
}
// Uma coluna de datas escritas com números é dia/mês ou mês/dia? Decide pelo que não pode ser mês.
function formatoDasDatas(vals: Celula[]): Mapa['dateFmt'] {
  let ymd = 0, primeiroGrande = 0, segundoGrande = 0, n = 0
  for (const v of vals) {
    if (typeof v !== 'string') continue
    const p = partes(v.trim()); if (!p) continue
    n++
    if (p.ymd) { ymd++; continue }
    if (p.a > 12) primeiroGrande++
    if (p.b > 12) segundoGrande++
  }
  if (n && ymd === n) return 'ymd'
  return segundoGrande > primeiroGrande ? 'mdy' : 'dmy'
}

// ── números ──────────────────────────────────────────────────
// Devolve o valor (sempre positivo, salvo se vier já como número) e, se o texto trazia uma marca de sentido, qual:
// um sinal (menos, mais, parênteses) ou uma letra (D/DB/DR = débito, C/CR = crédito; letra = true).
export function lerNumero(v: Celula): { n: number; marca: -1 | 0 | 1; letra?: boolean } | null {
  if (v == null || v === '') return null
  if (typeof v === 'number') return isFinite(v) ? { n: v, marca: 0 } : null
  let s = String(v).trim()
  if (!s || !/\d/.test(s)) return null
  let marca: -1 | 0 | 1 = 0, letra = false
  s = s.replace(/\u2212|\u2013/g, '-')
  if (/^\(.*\)$/.test(s)) { marca = -1; s = s.slice(1, -1) }
  const dc = s.match(/(?:^|[\s\d])(dr?|db|deb|cr?|cred)\.?$/i)
  if (dc) { marca = /^c/i.test(dc[1]) ? 1 : -1; letra = true; s = s.slice(0, s.length - dc[1].length).trim() }
  s = s.replace(/mzn|mtn?|meticais|usd|zar|eur|\$|€/gi, '').trim()
  if (/^-/.test(s) || /-$/.test(s)) { if (!letra) marca = -1; s = s.replace(/^-|-$/g, '') }
  else if (/^\+/.test(s)) { if (!letra) marca = 1; s = s.slice(1) }
  s = s.replace(/[\s\u00a0']/g, '')
  if (!/^\d[\d.,]*$/.test(s) && !/^[.,]\d+$/.test(s)) return null
  const ultP = s.lastIndexOf('.'), ultV = s.lastIndexOf(',')
  let dec = -1
  if (ultP >= 0 && ultV >= 0) dec = Math.max(ultP, ultV)                    // os dois: o último é o decimal
  else {
    const sep = ultP >= 0 ? '.' : ultV >= 0 ? ',' : ''
    if (sep) {
      const vezes = s.split(sep).length - 1, depois = s.length - 1 - s.lastIndexOf(sep)
      // um só separador seguido de 1 ou 2 algarismos é decimal; seguido de 3 (ou repetido) é de milhares
      if (vezes === 1 && depois !== 3) dec = s.lastIndexOf(sep)
    }
  }
  const inteiro = (dec >= 0 ? s.slice(0, dec) : s).replace(/[.,]/g, '')
  const frac = dec >= 0 ? s.slice(dec + 1) : ''
  if (!/^\d*$/.test(inteiro) || !/^\d*$/.test(frac)) return null
  const n = Number((inteiro || '0') + (frac ? '.' + frac : ''))
  return isFinite(n) ? { n, marca, ...(letra ? { letra } : {}) } : null
}
const cent = (x: number) => Math.round(x * 100)
const n2 = (x: number) => Math.round(x * 100) / 100

// ── o que é cada coluna, pelo título ─────────────────────────
// A ordem importa: «Data valor» é uma data (não um valor); «Data movimento» é uma data (não a descrição).
function papelDoTitulo(t: string): Papel | 'date2' | null {
  if (!t) return null
  const tem = (...ps: string[]) => ps.some(p => new RegExp(`(^| )${p}( |$)`).test(t) || (p.length > 4 && t.includes(p)))
  if (/^data valor|^value date|^dt valor|^data val\b/.test(t)) return 'date2'
  if (/^data|^date|^dt\b|^dia$|completion time|^quando|data hora|^hora$/.test(t) && !/^hora$/.test(t)) return 'date'
  if (tem('status', 'estado', 'situacao')) return null
  if (tem('saldo', 'balance')) return 'balance'
  if (/^(d c|dc|deb cred|debito credito|natureza|sinal|dr cr|tipo de movimento|tipo mov|d ou c)$/.test(t)) return 'sign'
  if (tem('debito', 'debitos', 'debit', 'saida', 'saidas', 'withdrawn', 'withdrawal', 'levantamentos', 'paid out', 'money out', 'pagamentos')) return 'debit'
  if (tem('credito', 'creditos', 'credit', 'entrada', 'entradas', 'paid in', 'deposito', 'depositos', 'recebido', 'recebimentos', 'money in')) return 'credit'
  if (tem('taxa', 'taxas', 'fee', 'fees', 'encargo', 'encargos', 'charge', 'charges')) return 'fee'
  if (tem('montante', 'valor', 'amount', 'importancia', 'quantia')) return 'amount'
  if (tem('descricao', 'descritivo', 'historico', 'detalhe', 'detalhes', 'details', 'designacao', 'movimento', 'narrativa', 'narrative', 'particulars',
          'operacao', 'observacoes', 'observacao', 'description', 'memo', 'transaccao', 'transacao', 'transaction')) {
    // «ID da transacção», «N.º da operação» são referências, não a descrição
    if (/^(id|n|no|num|numero|ref|referencia|receipt|recibo)\b/.test(t)) return 'reference'
    return 'description'
  }
  if (tem('referencia', 'reference', 'ref', 'documento', 'doc', 'receipt', 'recibo', 'cheque', 'id', 'num', 'numero')) return 'reference'
  // com quem foi e de que tipo: juntam-se à descrição
  if (tem('tipo', 'type', 'para de', 'de para', 'destinatario', 'beneficiario', 'ordenante', 'contraparte', 'counterparty', 'entidade', 'nome', 'participante', 'from to')) return 'description'
  return null
}

// ── detectar ─────────────────────────────────────────────────
function largura(t: Tabela) { return t.linhas.reduce((a, l) => Math.max(a, l.length), 0) }
// Proporção das células preenchidas de uma coluna (a partir de uma linha) que são datas / números.
function perfil(t: Tabela, desde: number, col: number) {
  let cheias = 0, datas = 0, nums = 0, letras = 0, compr = 0
  for (let i = desde; i < t.linhas.length; i++) {
    const v = t.linhas[i][col]
    if (v == null || texto(v) === '') continue
    cheias++
    if (typeof v === 'string' && lerData(v, 'dmy') || (typeof v === 'string' && lerData(v, 'mdy'))) { datas++; continue }
    if (lerNumero(v)) nums++; else { letras++; compr += texto(v).length }
  }
  return { cheias, datas, nums, letras, comprMedio: letras ? compr / letras : 0 }
}

export function detectar(t: Tabela): Mapa | null {
  const larg = largura(t)
  if (!t.linhas.length || larg < 2) return null
  // 1) a linha dos títulos: a que tem mais títulos conhecidos, com uma data e pelo menos mais um papel
  let melhor = -1, pts = 0, papeis: (Papel | 'date2' | null)[] = []
  for (let i = 0; i < Math.min(t.linhas.length, 60); i++) {
    const ps = Array.from({ length: larg }, (_, c) => typeof t.linhas[i][c] === 'number' ? null : papelDoTitulo(chave(t.linhas[i][c])))
    const distintos = new Set(ps.filter(Boolean))
    const temData = distintos.has('date') || distintos.has('date2')
    const temValor = distintos.has('amount') || distintos.has('debit') || distintos.has('credit')
    const p = distintos.size + (temData ? 1 : 0) + (temValor ? 1 : 0)
    if (temData && temValor && p > pts) { melhor = i; pts = p; papeis = ps }
  }
  if (melhor >= 0) {
    const cols: Papel[] = papeis.map(p => p === 'date2' ? 'ignore' : (p || 'ignore'))
    // só há «data valor»? então é essa a data
    if (!cols.includes('date')) { const k = papeis.indexOf('date2'); if (k >= 0) cols[k] = 'date' }
    // um papel só vale numa coluna (a primeira); excepto a descrição, que pode juntar várias
    for (const unico of ['date', 'debit', 'credit', 'amount', 'balance', 'reference', 'fee', 'sign'] as Papel[]) {
      let visto = false
      cols.forEach((c, k) => { if (c === unico) { if (visto) cols[k] = 'ignore'; visto = true } })
    }
    // com débito e crédito, uma coluna «valor» a mais não entra
    if (cols.includes('debit') || cols.includes('credit')) cols.forEach((c, k) => { if (c === 'amount') cols[k] = 'ignore' })
    // sem coluna de descrição com título conhecido: a coluna de texto mais comprida
    if (!cols.includes('description')) {
      let k = -1, m = 0
      for (let c = 0; c < larg; c++) { if (cols[c] !== 'ignore') continue; const pf = perfil(t, melhor + 1, c); if (pf.letras > 0 && pf.comprMedio > m) { m = pf.comprMedio; k = c } }
      if (k >= 0) cols[k] = 'description'
    }
    const kData = cols.indexOf('date')
    return { headerRow: melhor, cols, dateFmt: formatoDasDatas(t.linhas.slice(melhor + 1).map(l => l[kData])), invert: false, porTitulos: true }
  }
  // 2) sem títulos: pelo conteúdo. A coluna com mais datas, as colunas de números, e o texto mais comprido.
  const pf = Array.from({ length: larg }, (_, c) => perfil(t, 0, c))
  const total = Math.max(...pf.map(p => p.cheias), 1)
  let kData = -1, md = 0
  pf.forEach((p, c) => { if (p.datas >= Math.max(3, total * 0.5) && p.datas > md) { md = p.datas; kData = c } })
  if (kData < 0) return null
  const numericas = pf.map((p, c) => ({ c, p })).filter(x => x.c !== kData && x.p.nums >= Math.max(2, x.p.cheias * 0.7) && x.p.datas < x.p.cheias * 0.3).map(x => x.c)
  if (!numericas.length) return null
  const cols: Papel[] = Array.from({ length: larg }, () => 'ignore' as Papel)
  cols[kData] = 'date'
  let kDesc = -1, mc = 3
  pf.forEach((p, c) => { if (c !== kData && !numericas.includes(c) && p.letras >= total * 0.3 && p.comprMedio > mc) { mc = p.comprMedio; kDesc = c } })
  if (kDesc >= 0) cols[kDesc] = 'description'
  // a última coluna de números que anda como um saldo é o saldo; das outras: uma = valor; duas = saiu, entrou
  const mapaBase: Mapa = { headerRow: -1, cols, dateFmt: formatoDasDatas(t.linhas.map(l => l[kData])), invert: false, porTitulos: false }
  const tenta = (valores: number[], saldo: number | null): Mapa => {
    const c2 = [...cols]
    if (valores.length === 1) c2[valores[0]] = 'amount'
    else { c2[valores[0]] = 'debit'; c2[valores[1]] = 'credit' }
    if (saldo != null) c2[saldo] = 'balance'
    return { ...mapaBase, cols: c2 }
  }
  if (numericas.length >= 2) {
    const ult = numericas[numericas.length - 1], resto = numericas.slice(0, -1).slice(-2)
    const comSaldo = tenta(resto, ult)
    if (aplicar(t, comSaldo).saldo === 'bate') return comSaldo
    return tenta(numericas.slice(0, 2), null)
  }
  return tenta(numericas, null)
}

// ── aplicar ──────────────────────────────────────────────────
export function aplicar(t: Tabela, m: Mapa): Leitura {
  const k = (p: Papel) => m.cols.indexOf(p)
  const kData = k('date'), kDeb = k('debit'), kCre = k('credit'), kVal = k('amount'), kSal = k('balance'), kRef = k('reference'), kTaxa = k('fee'), kSinal = k('sign')
  const kDescs = m.cols.map((c, i) => c === 'description' ? i : -1).filter(i => i >= 0)
  type Bruta = Linha & { semSinal: boolean }
  const brutas: Bruta[] = []
  let saltadas = 0
  for (let i = m.headerRow + 1; i < t.linhas.length; i++) {
    const l = t.linhas[i]
    if (!l || l.every(v => v == null || texto(v) === '')) continue
    const date = kData >= 0 ? lerData(l[kData], m.dateFmt) : null
    const desc = kDescs.map(c => texto(l[c])).filter(Boolean).join(' · ')
    let amount: number | null = null, semSinal = false
    if (kDeb >= 0 || kCre >= 0) {
      const d = kDeb >= 0 ? lerNumero(l[kDeb]) : null, c = kCre >= 0 ? lerNumero(l[kCre]) : null
      const dv = d ? Math.abs(d.n) : 0, cv = c ? Math.abs(c.n) : 0
      if (dv > 0 || cv > 0) amount = n2(cv - dv)
    } else if (kVal >= 0) {
      const v = lerNumero(l[kVal])
      if (v && v.n !== 0) {
        // o sentido vem, por esta ordem: de uma coluna «D/C», de uma marca no próprio valor, ou do sinal do número
        const dc = kSinal >= 0 ? chave(l[kSinal]) : ''
        const daColuna: -1 | 0 | 1 = /^(d|db|dr|deb|debito|debit|saida|out)\b/.test(dc) ? -1 : /^(c|cr|cred|credito|credit|entrada|in)\b/.test(dc) ? 1 : 0
        if (daColuna !== 0) amount = n2(Math.abs(v.n) * daColuna)
        else if (v.letra) amount = n2(Math.abs(v.n) * v.marca)
        else {
          // um sinal (menos, parênteses) é só um sinal: «os positivos são saídas» troca-o, como troca o resto
          const comSinal = v.marca === -1 ? -Math.abs(v.n) : v.n
          amount = n2(m.invert ? -comSinal : comSinal); semSinal = v.marca === 0 && v.n > 0
        }
      }
    }
    if (!date || amount == null || amount === 0) {
      // uma linha só com texto, logo a seguir a um movimento, é a continuação da descrição dele
      if (!date && amount == null && desc && brutas.length && kDescs.length && l.filter(v => texto(v) !== '').length <= kDescs.length) {
        const ant = brutas[brutas.length - 1]
        if (ant.description.length + desc.length < 380) ant.description = (ant.description + ' ' + desc).trim()
        continue
      }
      saltadas++
      continue
    }
    const sal = kSal >= 0 ? lerNumero(l[kSal]) : null
    const ref = kRef >= 0 ? texto(l[kRef]) : ''
    brutas.push({ date, description: desc, amount, balance: sal ? n2(sal.n * (sal.marca || 1)) : null, reference: ref || null, semSinal })
    // uma taxa na mesma linha é outro movimento: saiu dinheiro
    const taxa = kTaxa >= 0 ? lerNumero(l[kTaxa]) : null
    if (taxa && Math.abs(taxa.n) > 0) brutas.push({ date, description: ('Taxa · ' + desc).trim(), amount: -n2(Math.abs(taxa.n)), balance: null, reference: ref || null, semSinal: false })
  }

  // Conferir com o saldo. O extracto pode vir do mais antigo para o mais recente, ou ao contrário.
  let saldo: Leitura['saldo'] = 'sem-saldo', sinalPeloSaldo = false
  const comSaldo = brutas.map((b, i) => ({ b, i })).filter(x => x.b.balance != null)
  if (comSaldo.length >= 3 && kTaxa < 0) {
    const pares = comSaldo.length - 1
    let sobe = 0, desce = 0, sobeAbs = 0, desceAbs = 0
    for (let j = 1; j < comSaldo.length; j++) {
      const a = comSaldo[j - 1].b, b = comSaldo[j].b
      if (comSaldo[j].i !== comSaldo[j - 1].i + 1) continue
      const delta = cent(b.balance!) - cent(a.balance!)
      if (delta === cent(b.amount)) sobe++                       // do mais antigo para o mais recente
      if (-delta === cent(a.amount)) desce++                     // do mais recente para o mais antigo
      if (Math.abs(delta) === Math.abs(cent(b.amount))) sobeAbs++
      if (Math.abs(delta) === Math.abs(cent(a.amount))) desceAbs++
    }
    const chega = (x: number) => x >= Math.max(2, Math.floor(pares * 0.9))
    if (chega(sobe) || chega(desce)) saldo = 'bate'
    else if (brutas.every(b => b.semSinal) && (chega(sobeAbs) || chega(desceAbs))) {
      // uma coluna única de valores sem sinal: o sentido de cada um vem da variação do saldo
      const crescente = sobeAbs >= desceAbs
      for (let j = 0; j < comSaldo.length; j++) {
        const cur = comSaldo[j].b
        const viz = crescente ? comSaldo[j - 1]?.b : comSaldo[j + 1]?.b
        if (!viz) continue
        const delta = cent(cur.balance!) - cent(viz.balance!)
        if (Math.abs(delta) === Math.abs(cent(cur.amount))) cur.amount = n2(delta / 100)
      }
      // a primeira (sem vizinha para comparar) fica como a maioria das outras do mesmo valor absoluto… ou como veio
      saldo = 'bate'; sinalPeloSaldo = true
    } else saldo = 'nao-bate'
  }
  const linhas: Linha[] = brutas.map(({ semSinal: _s, ...l }) => l)
  const datas = linhas.map(l => l.date).sort()
  return { linhas, saltadas, saldo, sinalPeloSaldo, de: datas[0] || null, ate: datas[datas.length - 1] || null,
    entradas: n2(linhas.filter(l => l.amount > 0).reduce((a, l) => a + l.amount, 0)),
    saidas: n2(linhas.filter(l => l.amount < 0).reduce((a, l) => a - l.amount, 0)) }
}

// A «impressão digital» dos títulos de um ficheiro: se for igual à do extracto anterior da mesma conta, serve o mesmo mapa.
export function assinatura(t: Tabela, headerRow: number): string {
  if (headerRow < 0 || !t.linhas[headerRow]) return `sem-titulos:${largura(t)}`
  return t.linhas[headerRow].map(chave).join('|')
}

// ── ler o ficheiro para tabelas ──────────────────────────────
const MAX_BYTES = 15 * 1024 * 1024

// CSV / texto: descobre a codificação e o separador.
export function lerTexto(bytes: Uint8Array): Tabela {
  let s: string
  if (bytes[0] === 0xff && bytes[1] === 0xfe) s = new TextDecoder('utf-16le').decode(bytes)
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) s = new TextDecoder('utf-16be').decode(bytes)
  else { try { s = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { s = new TextDecoder('windows-1252').decode(bytes) } }
  s = s.replace(/^\ufeff/, '')
  const amostra = s.split(/\r?\n/).filter(l => l.trim()).slice(0, 40)
  // o separador é o que aparece mais vezes, de forma parecida de linha para linha (fora de aspas)
  let sep = ',', melhor = 0
  for (const c of [';', '\t', ',', '|']) {
    const cont = amostra.map(l => { let n = 0, q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === c && !q) n++ } return n })
    const comSep = cont.filter(n => n > 0)
    if (comSep.length < Math.max(1, amostra.length * 0.5)) continue
    const moda = [...comSep].sort((a, b) => comSep.filter(x => x === b).length - comSep.filter(x => x === a).length)[0]
    const regular = comSep.filter(n => n === moda).length / amostra.length
    const pts = regular * 100 + Math.min(moda, 20) + (c === ';' ? 0.5 : 0)
    if (pts > melhor) { melhor = pts; sep = c }
  }
  const linhas: Celula[][] = []
  let cel = '', linha: Celula[] = [], q = false
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { cel += '"'; i++ } else q = false } else cel += ch; continue }
    if (ch === '"' && cel.trim() === '') { q = true; cel = ''; continue }
    if (ch === sep) { linha.push(cel.trim() === '' ? null : cel.trim()); cel = ''; continue }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++
      linha.push(cel.trim() === '' ? null : cel.trim()); cel = ''
      if (linha.some(v => v != null)) linhas.push(linha)
      linha = []; continue
    }
    cel += ch
  }
  linha.push(cel.trim() === '' ? null : cel.trim()); if (linha.some(v => v != null)) linhas.push(linha)
  return { nome: 'Texto', linhas }
}

// Excel (xlsx, xls, e HTML disfarçado de xls): célula a célula, para as datas não dependerem do fuso do aparelho.
// Um formato de célula do Excel é de data? («dd/mm/yyyy», «d-mmm-yy», «yyyy-mm-dd hh:mm»; não «General», «0.00», «#,##0»)
function formatoDeData(z: any): boolean {
  if (typeof z === 'number') return (z >= 14 && z <= 22) || (z >= 27 && z <= 36) || (z >= 45 && z <= 47) || (z >= 50 && z <= 58)
  const f = String(z || '').replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '').toLowerCase()
  if (!f || f === 'general') return false
  return /y/.test(f) || /d/.test(f) || (/m/.test(f) && /[hs]/.test(f))
}
export function lerExcel(lib: any, bytes: Uint8Array): Tabela[] {
  // a biblioteca chega de maneiras diferentes consoante quem a carrega (módulo ES ou CommonJS)
  const XLSX = lib?.read ? lib : lib?.default
  // raw: num ficheiro de texto ou HTML gravado como Excel, as células ficam como texto (senão «02/11/2026» era lido à americana)
  const wb = XLSX.read(bytes, { type: 'array', cellDates: false, cellNF: true, cellText: true, raw: true })
  const out: Tabela[] = []
  for (const nome of wb.SheetNames) {
    const ws = wb.Sheets[nome]
    if (!ws || !ws['!ref']) continue
    const r = XLSX.utils.decode_range(ws['!ref'])
    const linhas: Celula[][] = []
    for (let R = r.s.r; R <= Math.min(r.e.r, r.s.r + 20000); R++) {
      const l: Celula[] = []
      for (let C = r.s.c; C <= Math.min(r.e.c, r.s.c + 60); C++) {
        const c = ws[XLSX.utils.encode_cell({ r: R, c: C })]
        if (!c || c.v == null || c.v === '') { l.push(null); continue }
        if (c.t === 'n') {
          // um número com formato de data é um dia: converte-se pelas contas do Excel, sem passar por fusos
          if (c.z != null && formatoDeData(c.z) && c.v > 20000 && c.v < 80000) {
            const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(c.v) * 86400000)
            l.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`)
          } else l.push(c.v)
        } else if (c.t === 'd' && c.v instanceof Date) l.push(c.v.toISOString().slice(0, 10))
        else l.push(String(c.w ?? c.v).trim() || null)
      }
      if (l.some(v => v != null)) linhas.push(l)
    }
    if (linhas.length) out.push({ nome, linhas })
  }
  return out
}

// PDF de texto: junta os bocados de texto em linhas (pela altura) e em colunas (pelas faixas em branco que
// atravessam as linhas com data e valor).
async function lerPdf(pdfjs: any, bytes: Uint8Array, pedirSenha?: () => Promise<string | null>): Promise<Tabela[]> {
  const abrir = async (password?: string): Promise<any> => {
    try { return await pdfjs.getDocument({ data: bytes.slice(), password, useSystemFonts: true, isEvalSupported: false }).promise }
    catch (e: any) {
      if (e?.name === 'PasswordException') {
        const s = pedirSenha ? await pedirSenha() : null
        if (!s) throw new ErroLeitura('senha', 'Este PDF tem senha.')
        return abrir(s)
      }
      throw new ErroLeitura('formato', 'Não foi possível abrir este PDF.')
    }
  }
  const doc = await abrir()
  type Item = { x: number; x2: number; y: number; s: string }
  const linhasTodas: Item[][] = []
  let nItens = 0
  for (let p = 1; p <= Math.min(doc.numPages, 80); p++) {
    const pg = await doc.getPage(p)
    const tc = await pg.getTextContent()
    const itens: Item[] = []
    for (const it of tc.items as any[]) {
      const s = String(it.str || '')
      if (!s.trim()) continue
      const x = it.transform[4], y = it.transform[5]
      itens.push({ x, x2: x + (it.width || s.length * 4), y, s: s.trim() })
    }
    nItens += itens.length
    itens.sort((a, b) => b.y - a.y || a.x - b.x)
    let cur: Item[] = [], yRef = NaN
    for (const it of itens) {
      if (cur.length && Math.abs(it.y - yRef) > 2.6) { linhasTodas.push(cur.sort((a, b) => a.x - b.x)); cur = [] }
      if (!cur.length) yRef = it.y
      cur.push(it)
    }
    if (cur.length) linhasTodas.push(cur.sort((a, b) => a.x - b.x))
  }
  try { await doc.destroy?.() } catch { /* nada */ }
  if (nItens < 5) throw new ErroLeitura('digitalizado', 'Este PDF é uma imagem (digitalização): não tem texto para ler.')
  // as linhas de movimento: têm uma data e um número
  const eData = (s: string) => !!(lerData(s, 'dmy') || lerData(s, 'mdy'))
  const mov = linhasTodas.filter(l => l.some(i => eData(i.s)) && l.some(i => !eData(i.s) && /\d[.,]\d{2}\b/.test(i.s) && lerNumero(i.s)))
  if (mov.length < 2) throw new ErroLeitura('sem-tabela', 'Não encontrei linhas com data e valor neste PDF.')
  // faixas ocupadas: onde há texto em alguma linha de movimento
  const xmin = Math.floor(Math.min(...mov.flat().map(i => i.x))), xmax = Math.ceil(Math.max(...mov.flat().map(i => i.x2)))
  const ocup = new Uint16Array(xmax - xmin + 2)
  for (const l of mov) for (const i of l) for (let x = Math.floor(i.x) - xmin; x <= Math.ceil(i.x2) - xmin; x++) ocup[x]++
  const tolerado = Math.floor(mov.length * 0.02)
  const faixas: [number, number][] = []
  let ini = -1, vazio = 0
  for (let x = 0; x < ocup.length; x++) {
    if (ocup[x] > tolerado) { if (ini < 0) ini = x; vazio = 0 }
    else if (ini >= 0) { vazio++; if (vazio >= 5) { faixas.push([ini + xmin, x - vazio + xmin]); ini = -1; vazio = 0 } }
  }
  if (ini >= 0) faixas.push([ini + xmin, ocup.length - 1 + xmin])
  if (faixas.length < 2) throw new ErroLeitura('sem-tabela', 'Não consegui separar as colunas deste PDF.')
  const colDe = (i: Item) => {
    const meio = (i.x + i.x2) / 2
    let k = faixas.findIndex(f => meio >= f[0] - 2 && meio <= f[1] + 2)
    if (k < 0) { let d = Infinity; faixas.forEach((f, j) => { const dd = Math.min(Math.abs(meio - f[0]), Math.abs(meio - f[1])); if (dd < d) { d = dd; k = j } }) }
    return k
  }
  const linhas: Celula[][] = linhasTodas.map(l => {
    const cel: string[] = faixas.map(() => '')
    for (const i of l) { const k = colDe(i); cel[k] = cel[k] ? cel[k] + ' ' + i.s : i.s }
    return cel.map(c => c || null)
  })
  return [{ nome: 'PDF', linhas }]
}

export type Ficheiro = { nome: string; bytes: Uint8Array }
export async function lerFicheiro(f: Ficheiro, libs: Bibliotecas, pedirSenha?: () => Promise<string | null>): Promise<{ tipo: 'excel' | 'texto' | 'pdf'; tabelas: Tabela[] }> {
  const b = f.bytes
  if (!b.length) throw new ErroLeitura('vazio', 'O ficheiro está vazio.')
  if (b.length > MAX_BYTES) throw new ErroLeitura('grande', 'O ficheiro é grande de mais (mais de 15 MB).')
  const cab = (n: number) => String.fromCharCode(...b.slice(0, n))
  const ePdf = cab(5) === '%PDF-'
  const eZip = b[0] === 0x50 && b[1] === 0x4b            // xlsx
  const eOle = b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0   // xls
  const inicio = new TextDecoder('windows-1252').decode(b.slice(0, 600)).toLowerCase()
  const eHtml = /<html|<table|<!doctype html|<\?xml/.test(inicio)
  let tabelas: Tabela[], tipo: 'excel' | 'texto' | 'pdf'
  if (ePdf) { tipo = 'pdf'; tabelas = await lerPdf(await libs.pdf(), b, pedirSenha) }
  else if (eZip || eOle || eHtml) {
    tipo = 'excel'
    try { tabelas = libs.excel ? await libs.excel(b) : lerExcel(await libs.xlsx(), b) } catch { throw new ErroLeitura('formato', 'Não foi possível abrir este ficheiro de Excel.') }
  } else { tipo = 'texto'; tabelas = [lerTexto(b)] }
  tabelas = tabelas.filter(t => t.linhas.length > 0)
  if (!tabelas.length) throw new ErroLeitura('vazio', 'Não encontrei linhas neste ficheiro.')
  return { tipo, tabelas }
}

// De todas as folhas de um ficheiro, a que tem um extracto dentro (a que dá mais linhas lidas).
export function escolherTabela(tabelas: Tabela[]): { tabela: Tabela; mapa: Mapa | null; leitura: Leitura | null } {
  let melhor: { tabela: Tabela; mapa: Mapa | null; leitura: Leitura | null } = { tabela: tabelas[0], mapa: null, leitura: null }
  for (const t of tabelas) {
    const m = detectar(t)
    if (!m) continue
    const l = aplicar(t, m)
    if (!melhor.leitura || l.linhas.length > melhor.leitura.linhas.length) melhor = { tabela: t, mapa: m, leitura: l }
  }
  return melhor
}
