// ============================================================
// A PÁGINA DO CLIENTE DE CADA CARRO (v135) — /c/<código>
//
// Abre sem conta, pelo QR ou pelo link que a oficina deu. É um módulo à parte da aplicação: quem a abre é o cliente,
// no telemóvel e com dados móveis, e não tem de descarregar a aplicação da oficina para ver o carro dele.
// Mostra: em que passo está o carro (se estiver na oficina), o próximo serviço, o que ficou por fazer, as visitas e
// a garantia. Não mostra o nome nem o telefone do cliente, nem preços: quem tiver o link vê a página.
// ============================================================
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/barlow/latin-400.css'
import '@fontsource/barlow/latin-500.css'
import '@fontsource/barlow/latin-600.css'
import '@fontsource/barlow-condensed/latin-600.css'
import '@fontsource/barlow-condensed/latin-700.css'
import './carro-publico.css'

const BASE = (import.meta as any).env?.VITE_API_URL || ''
const dia = (d: any) => d ? new Date(String(d).slice(0, 10) + 'T12:00:00').toLocaleDateString('pt-PT', { day: 'numeric', month: 'long', year: 'numeric' }) : ''
// Uma data perto de hoje diz-se sem o ano quando é deste ano («30 de dezembro»): cabe numa linha no telemóvel.
const diaCurto = (d: any, hoje: any) => !d ? '' : String(d).slice(0, 4) === String(hoje || '').slice(0, 4)
  ? new Date(String(d).slice(0, 10) + 'T12:00:00').toLocaleDateString('pt-PT', { day: 'numeric', month: 'long' }) : dia(d)
const km = (n: any) => new Intl.NumberFormat('de-DE').format(Number(n)) + ' km'
// (v137) A próxima revisão é um LEMBRETE, não uma data marcada: a conta é uma média e pode variar. Diz-se perto de
// quantos quilómetros é, pede-se ao cliente que veja os do carro, e o mês só entra como apoio («por volta de abril de 2027»).
const diasAte = (d: any, hoje: any) => Math.round((Date.parse(String(d).slice(0, 10) + 'T12:00:00Z') - Date.parse(String(hoje).slice(0, 10) + 'T12:00:00Z')) / 86400000)
const mesDe = (d: any) => new Date(String(d).slice(0, 10) + 'T12:00:00').toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' })
// quando o carro lá deve chegar, dito sem dia: «por estes dias» (até três semanas) ou «por volta de abril de 2027»
const porVoltaDe = (d: any, falta: number) => falta <= 21 ? 'por estes dias' : `por volta de ${mesDe(d)}`
// O bloco com a cor da oficina tem de se ler sempre (contraste de 4,5 para cima). Com uma cor clara, o texto vai a
// escuro; com uma cor a meio caminho, em que nem o branco nem o escuro chegam, o fundo escurece um pouco até o
// branco se ler. A faixa do topo e a pista dos passos ficam com a cor da oficina tal como ela é.
const ESCURO = '#14181B'
const rgbDe = (hex: string): number[] => { const n = parseInt(hex.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255] }
const lum = (c: number[]) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]) }
function tintaDoBloco(hex: string): { fundo: string; texto: string; inv: string } {
  let c = rgbDe(hex)
  if ((lum(c) + 0.05) / (lum(rgbDe(ESCURO)) + 0.05) >= 4.6) return { fundo: hex, texto: ESCURO, inv: '#fff' }
  for (let i = 0; i < 30 && 1.05 / (lum(c) + 0.05) < 4.6; i++) c = c.map(v => v * 0.94)
  return { fundo: '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join(''), texto: '#fff', inv: ESCURO }
}

// Os passos de um carro na oficina, pela ordem em que acontecem.
const PASSOS: { k: string; nome: string; frase: string }[] = [
  { k: 'diagnosis', nome: 'Diagnóstico', frase: 'Estamos a ver o que o carro tem.' },
  { k: 'quote', nome: 'Orçamento', frase: 'Estamos a preparar o orçamento.' },
  { k: 'working', nome: 'Reparação', frase: 'O trabalho no seu carro está a decorrer.' },
  { k: 'qc', nome: 'Controlo de qualidade', frase: 'O trabalho está feito. Estamos a verificar tudo antes de lhe entregar o carro.' },
  { k: 'ready', nome: 'Pronto para levantar', frase: 'Pode vir buscar o seu carro.' },
]

type Estado = 'a-abrir' | 'ok' | 'nao-ha' | 'falhou' | 'muitos'

function Pagina({ codigo }: { codigo: string }) {
  const [estado, setEstado] = useState<Estado>('a-abrir')
  const [d, setD] = useState<any>(null)
  const [pedido, setPedido] = useState<'fechado' | 'aberto' | 'a-enviar' | 'enviado'>('fechado')
  const [deExemplo, setDeExemplo] = useState(false)      // o pedido foi feito na página de exemplo do site: não foi para ninguém
  const [form, setForm] = useState({ name: '', phone: '', note: '' })
  const [erro, setErro] = useState<string | null>(null)
  const jaAbriu = useRef(false)

  const abrir = () => fetch(`${BASE}/api/v1/public/car/${codigo}`)
    .then(async r => {
      if (r.status === 404) { setEstado('nao-ha'); return }
      if (r.status === 429) { if (!jaAbriu.current) setEstado('muitos'); return }
      if (!r.ok) { if (!jaAbriu.current) setEstado('falhou'); return }
      const x = await r.json()
      jaAbriu.current = true; setD(x); setEstado('ok')
      setPedido(p => (p === 'fechado' && x.bookingRequestedAt ? 'enviado' : p))
      document.title = `${x.vehicle?.plate || 'O seu carro'} — ${x.tenant?.name || 'Oficina'}`
    })
    .catch(() => { if (!jaAbriu.current) setEstado('falhou') })

  useEffect(() => {
    // esta página é de um carro e de um cliente: não é para aparecer em pesquisas
    const m = document.createElement('meta'); m.name = 'robots'; m.content = 'noindex, nofollow'; document.head.appendChild(m)
    abrir()
    // com o carro na oficina, a página acompanha: volta a perguntar quando a pessoa regressa a ela, e de 2 em 2 minutos
    const aoVoltar = () => { if (!document.hidden && jaAbriu.current) abrir() }
    document.addEventListener('visibilitychange', aoVoltar)
    const iv = setInterval(() => { if (!document.hidden && jaAbriu.current) abrir() }, 120000)
    return () => { document.removeEventListener('visibilitychange', aoVoltar); clearInterval(iv); m.remove() }
  }, [codigo])

  if (estado === 'a-abrir') return <div className="cp"><div className="cp-aviso"><p>A abrir a página do seu carro…</p></div></div>
  if (estado === 'nao-ha') return (
    <div className="cp"><div className="cp-aviso">
      <h1>Esta página já não está disponível</h1>
      <p>O link pode estar incompleto, ou a oficina pode tê-lo trocado. Peça o link novo à oficina onde deixa o carro.</p>
    </div></div>
  )
  if (estado === 'muitos') return (
    <div className="cp"><div className="cp-aviso">
      <h1>Muitos pedidos seguidos</h1>
      <p>Espere um minuto e abra a página outra vez.</p>
      <button className="cp-btn" onClick={() => { setEstado('a-abrir'); abrir() }}>Tentar outra vez</button>
    </div></div>
  )
  if (estado === 'falhou' || !d) return (
    <div className="cp"><div className="cp-aviso">
      <h1>Não foi possível abrir a página</h1>
      <p>Verifique a ligação à internet e tente outra vez.</p>
      <button className="cp-btn" onClick={() => { setEstado('a-abrir'); abrir() }}>Tentar outra vez</button>
    </div></div>
  )

  const of = d.tenant || {}, v = d.vehicle || {}
  const cor = /^#[0-9a-f]{6}$/i.test(of.color || '') ? of.color : '#1E8E4E'
  const tinta = tintaDoBloco(cor)
  const oficina = of.name || 'a oficina'
  const tel = of.phone ? String(of.phone).replace(/[^\d+]/g, '') : ''
  const agora = d.now
  const iPasso = agora ? Math.max(0, PASSOS.findIndex(p => p.k === agora.step)) : -1
  const passo = iPasso >= 0 ? PASSOS[iPasso] : null
  const frasePasso = !passo ? '' : passo.k === 'quote' && agora.waitingForYou ? 'Enviámos-lhe o orçamento. O trabalho começa quando o aprovar.' : passo.frase
  const prox = d.nextService
  const proxPassou = !!(prox?.date && d.today && prox.date < d.today)
  // (v136) a média pela história do carro: só vem quando a oficina não escreveu o próximo serviço. (v137) Mostra-se como lembrete.
  const prev = !prox && d.forecast?.date && d.today ? d.forecast : null
  const prevFalta = prev ? diasAte(prev.date, d.today) : 0
  const prevDe = prev ? (prev.revisions > 3 ? 'das últimas revisões' : `das últimas ${prev.revisions === 2 ? 'duas' : 'três'} revisões`) : ''
  // … e, quando a oficina escreveu só os quilómetros, o dia em que o carro lá deve chegar
  const proxChega = prox?.estimatedDate && d.today ? diasAte(prox.estimatedDate, d.today) : null
  const falta: any[] = d.pending || []
  const visitas: any[] = d.visits || []
  const vazia = !agora && !prox && !prev && !falta.length && !visitas.length

  const pedir = async () => {
    if (form.name.trim().length < 2 || form.phone.replace(/\D/g, '').length < 6) { setErro('Escreva o seu nome e um telefone para a oficina lhe ligar.'); return }
    setPedido('a-enviar'); setErro(null)
    try {
      const r = await fetch(`${BASE}/api/v1/public/car/${codigo}/booking`, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: form.name.trim(), phone: form.phone.trim(), note: form.note.trim() || null }) })
      if (r.ok) { const y = await r.json().catch(() => ({})); setDeExemplo(y?.demo === true); setPedido('enviado'); return }
      const x = await r.json().catch(() => ({}))
      setErro(r.status === 429 ? `Já recebemos vários pedidos seguidos. Tente daqui a uns minutos${tel ? ', ou ligue para a oficina' : ''}.`
        : r.status === 404 ? 'Esta página já não está disponível. Peça o link novo à oficina.'
        : x?.error || 'Não foi possível enviar o pedido. Tente outra vez.')
      setPedido('aberto')
    } catch { setErro('Não foi possível enviar o pedido. Verifique a ligação à internet e tente outra vez.'); setPedido('aberto') }
  }

  return (
    <div className="cp" style={{ ['--cp-brand' as any]: cor, ['--cp-bloco' as any]: tinta.fundo, ['--cp-sobre' as any]: tinta.texto, ['--cp-sobre-inv' as any]: tinta.inv }}>
      {d.demo && <p className="cp-exemplo" role="note">Exemplo com dados inventados. É assim que o cliente de uma oficina vê o carro dele.</p>}
      <div className="cp-folha">
        <header className="cp-cab">
          <div className="cp-oficina">{of.logoUrl && <img src={of.logoUrl} alt="" />}<span>{of.name || 'Oficina'}</span></div>
          <div className="cp-doc">A página do seu carro</div>
        </header>

        <section className="cp-ident">
          <span className="cp-chapa">{v.plate}</span>
          <h1>{[v.brand, v.model].filter(Boolean).join(' ') || 'O seu carro'}</h1>
          {d.lastKm != null && <p className="cp-sub">{km(d.lastKm)} {agora ? 'à entrada na oficina' : 'na última visita'}{v.year ? ` · ${v.year}` : ''}</p>}
        </section>

        {passo && (
          <section className="cp-agora" aria-labelledby="cp-agora-t">
            <p className="cp-rotulo" id="cp-agora-t">Agora na oficina</p>
            <ol className="cp-pista" aria-label={`Passo ${iPasso + 1} de ${PASSOS.length}: ${passo.nome}`}>
              {PASSOS.map((p, i) => <li key={p.k} className={i < iPasso ? 'feito' : i === iPasso ? 'aqui' : ''}><span>{p.nome}</span></li>)}
            </ol>
            <p className="cp-passo-n">Passo {iPasso + 1} de {PASSOS.length}</p>
            <h2>{passo.nome}</h2>
            <p className="cp-passo-f">{frasePasso}</p>
            <dl className="cp-datas">
              {agora.since && <div><dt>Entrou</dt><dd>{diaCurto(agora.since, d.today)}</dd></div>}
              {agora.expected && passo.k !== 'ready' && <div><dt>Entrega prevista</dt><dd>{diaCurto(agora.expected, d.today)}</dd></div>}
              {iPasso < PASSOS.length - 1 && <div><dt>A seguir</dt><dd>{PASSOS[iPasso + 1].nome}</dd></div>}
            </dl>
            {tel && (passo.k === 'ready' || agora.waitingForYou) && <a className="cp-btn linha" href={`tel:${tel}`}>Ligar para a oficina</a>}
          </section>
        )}

        {prox && (
          <section className="cp-bloco cp-prox" aria-labelledby="cp-prox-t">
            <p className="cp-rotulo" id="cp-prox-t">Próximo serviço</p>
            <h2>{[prox.date ? dia(prox.date) : '', prox.km != null ? `${prox.date ? 'ou aos' : 'Aos'} ${km(prox.km)}` : ''].filter(Boolean).join(' ') || prox.note}</h2>
            {prox.note && (prox.date || prox.km != null) && <p>{prox.note}</p>}
            {prox.date && prox.km != null && <p className="cp-nota">O que chegar primeiro.</p>}
            {proxPassou && <p className="cp-alerta">Esta data já passou. Marque a ida à oficina quando puder.</p>}
            {proxChega != null && (proxChega <= 0
              ? <p className="cp-alerta">Pelo que o carro costuma andar, já deve ter chegado a estes quilómetros. Veja os quilómetros do carro e marque a ida à oficina quando puder.</p>
              : <p className="cp-nota cp-prev-nota">Pelo que o carro costuma andar, deve lá chegar {porVoltaDe(prox.estimatedDate, proxChega)}. É uma média: veja os quilómetros do carro.</p>)}
          </section>
        )}

        {prev && (
          <section className="cp-bloco cp-prox cp-prev" aria-labelledby="cp-prev-t">
            <p className="cp-rotulo" id="cp-prev-t">Próxima revisão</p>
            {prevFalta < 0
              ? <h2>Veja se já não está na altura da revisão</h2>
              : <h2>{prev.km != null ? `Perto dos ${km(prev.km)}` : `${porVoltaDe(prev.date, prevFalta).replace(/^./, (c: string) => c.toUpperCase())}`}</h2>}
            {prevFalta < 0
              ? <p className="cp-alerta">{prev.km != null
                  ? `A próxima revisão é perto dos ${km(prev.km)} e, pelo que o carro costuma andar, já lá deve ter chegado. Veja os quilómetros do carro e marque a ida à oficina quando puder.`
                  : 'Pelo tempo que costuma passar entre as revisões deste carro, a próxima já deve estar na altura. Marque a ida à oficina quando puder.'}</p>
              : <p className="cp-lembrete">{prev.km != null
                  ? 'Veja os quilómetros do seu carro: quando estiver perto, está na altura de marcar a revisão.'
                  : 'É o tempo que costuma passar entre as revisões deste carro. Veja se já não está na altura de a marcar.'}</p>}
            <p className="cp-nota cp-prev-nota">{prevFalta >= 0 && prev.km != null
              ? `Pelo que o carro costuma andar${prev.kmPerMonth ? ` (cerca de ${km(prev.kmPerMonth)} por mês)` : ''}, deve lá chegar ${porVoltaDe(prev.date, prevFalta)}. `
              : ''}É uma média {prevDe}: pode variar.</p>
          </section>
        )}

        {falta.length > 0 && (
          <section className="cp-bloco cp-falta" aria-labelledby="cp-falta-t">
            <p className="cp-rotulo" id="cp-falta-t">O que ficou por fazer</p>
            <ul>
              {falta.map((f, i) => <li key={i}><strong>{f.text}</strong>{f.since && <span>Recomendado a {dia(f.since)}</span>}</li>)}
            </ul>
          </section>
        )}

        {vazia && (
          <section className="cp-bloco">
            <h2>Ainda não há nada para mostrar</h2>
            <p>Quando o carro for entregue, aparece aqui o que foi feito, o que ficou por fazer e quando é o próximo serviço.</p>
          </section>
        )}

        <section className="cp-marcar" aria-live="polite">
          {pedido === 'enviado' && deExemplo ? (
            <>
              <h2>Isto é um exemplo</h2>
              <p>O pedido não foi enviado a ninguém, e o que escreveu não ficou guardado. Numa oficina a sério, chegava agora às marcações dela.</p>
            </>
          ) : pedido === 'enviado' ? (
            <>
              <h2>Pedido enviado</h2>
              <p>A {oficina} vai ligar-lhe para combinar o dia.</p>
              <button className="cp-lig" onClick={() => setPedido('aberto')}>Corrigir o contacto que deixei</button>
            </>
          ) : (
            <>
              <h2>Quer marcar uma ida à oficina?</h2>
              <p>Deixe o seu contacto e a {oficina} liga-lhe para combinar o dia.</p>
              {pedido === 'fechado' ? (
                <button className="cp-btn" onClick={() => setPedido('aberto')}>Pedir marcação</button>
              ) : (
                <div className="cp-form">
                  <label className="cp-campo"><span>O seu nome</span>
                    <input value={form.name} onChange={e => { setForm({ ...form, name: e.target.value }); setErro(null) }} autoComplete="name" maxLength={120} /></label>
                  <label className="cp-campo"><span>Telefone</span>
                    <input value={form.phone} onChange={e => { setForm({ ...form, phone: e.target.value }); setErro(null) }} inputMode="tel" autoComplete="tel" maxLength={30} /></label>
                  <label className="cp-campo"><span>Quer acrescentar alguma coisa? (opcional)</span>
                    <textarea rows={2} value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} maxLength={500} /></label>
                  {erro && <p className="cp-erro" role="alert">{erro}</p>}
                  <button className="cp-btn" disabled={pedido === 'a-enviar'} onClick={pedir}>{pedido === 'a-enviar' ? 'A enviar…' : 'Pedir marcação'}</button>
                </div>
              )}
            </>
          )}
        </section>

        {visitas.length > 0 && (
          <section className="cp-bloco cp-visitas" aria-labelledby="cp-vis-t">
            <p className="cp-rotulo" id="cp-vis-t">{visitas.length === 1 ? 'A última visita' : `As ${visitas.length} visitas`}</p>
            <ol>
              {visitas.map((x, i) => {
                const g = x.warranty
                return (
                  <li key={i}>
                    <h3>{dia(x.date)}</h3>
                    {x.km != null && <p className="cp-vis-km">{km(x.km)}</p>}
                    {x.services?.length > 0 && <ul className="cp-feito">{x.services.map((s: string, k: number) => <li key={k}>{s}</li>)}</ul>}
                    {x.summary && <p className="cp-resumo">{x.summary}</p>}
                    {g && (
                      <p className="cp-garantia"><strong>Garantia em vigor.</strong>{' '}
                        {g.laborUntil && <>Mão-de-obra até {dia(g.laborUntil)}{g.laborKm != null ? ` ou aos ${km(g.laborKm)}, o que chegar primeiro` : ''}. </>}
                        {g.partsUntil && <>Peças novas até {dia(g.partsUntil)}.</>}
                      </p>
                    )}
                  </li>
                )
              })}
            </ol>
          </section>
        )}

        <footer className="cp-rodape">
          <p>Esta é a página do carro {v.plate} na <strong>{of.name}</strong>{of.address ? `, ${of.address}` : ''}.{tel && <> Telefone: <a href={`tel:${tel}`}>{of.phone}</a>.</>}</p>
          <p>Quem tiver este link consegue ver a página. Não mostra o seu nome, o seu telefone nem preços. Se o link foi parar a quem não devia, peça à oficina para o trocar.</p>
          <p className="cp-promo">Página feita com o OficinaHub, a plataforma de gestão de oficinas.</p>
        </footer>
      </div>
    </div>
  )
}

export function montar(codigo: string) {
  createRoot(document.getElementById('root')!).render(<Pagina codigo={codigo} />)
}
