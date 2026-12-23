// ============================================================
// OFICINAHUB — App principal
// Login = marca OficinaHub · Após login = marca do tenant
// Recepção blindada: câmara real, GPS real, assinatura, offline
// ============================================================
import { useState, useEffect, useRef, useCallback, Fragment } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { useSession } from './session'
import { api, offline, uploadPhoto, startAutoSync, API, API_EM_FALTA, lerServidor, servidorParaTras, eRecusa, recusaPorRelato, comRelatoDosServicos, semRelato } from './api'
import { registerSW } from 'virtual:pwa-register'
import '@fontsource-variable/inter'
import '@fontsource-variable/space-grotesk'
// Tipos de letra só do relatório do cliente (PPI): Barlow nasceu das matrículas e da sinalética de estrada.
import '@fontsource/barlow/latin-400.css'
import '@fontsource/barlow/latin-500.css'
import '@fontsource/barlow/latin-600.css'
import '@fontsource/barlow-condensed/latin-600.css'
import '@fontsource/barlow-condensed/latin-700.css'
import '@tabler/icons-webfont/dist/tabler-icons-outline.min.css'
import './styles.css'

// ── Actualização da aplicação ────────────────────────────────
// Sem isto o service worker nunca é registado nem verificado: quem
// deixa o separador aberto (toda a gente, no telemóvel) fica preso a
// uma versão antiga para sempre — a testar código que já não existe.
// Verifica-se a cada 20 minutos e sempre que a app volta à frente.
let aplicarUpdate: ((recarregar?: boolean) => void) | null = null
const updateSW = registerSW({
  immediate: true,
  onRegisteredSW(_url, r) {
    if (!r) return
    const verificar = () => { if (navigator.onLine) r.update().catch(() => {}) }
    setInterval(verificar, 20 * 60 * 1000)
    document.addEventListener('visibilitychange', () => { if (!document.hidden) verificar() })
  },
  onNeedRefresh() {
    aplicarUpdate = updateSW
    window.dispatchEvent(new CustomEvent('oh:update-pronto'))
  },
})

// ────────────────────────────────────────────────────────────
// LOGIN — marca OficinaHub (neutra); tenant branding vem depois
// ────────────────────────────────────────────────────────────
function Login() {
  const setSession = useSession(s => s.setSession)
  const lockedByTimeout = useSession(s => s.lockedByTimeout)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr('')
    try {
      if (API_EM_FALTA) throw new Error('Configuração em falta: VITE_API_URL não foi definida no build. Avisa quem faz o deploy — não é problema da tua senha.')
      const res = await fetch(`${API}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Falha no login')
      setSession(data)
    } catch (e: any) { setErr(e.message) }
    finally { setBusy(false) }
  }

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="gh-logo">
          <div className="gh-mark">
            <svg width="30" height="30" viewBox="0 0 88 88" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              <circle cx="44" cy="44" r="40" fill="none" stroke="#fff" strokeWidth="9"/>
              <line x1="30" y1="30" x2="30" y2="58" stroke="#fff" strokeWidth="9" strokeLinecap="round"/>
              <line x1="58" y1="30" x2="58" y2="58" stroke="#fff" strokeWidth="9" strokeLinecap="round"/>
              <line x1="30" y1="44" x2="58" y2="44" stroke="#fff" strokeWidth="9" strokeLinecap="round"/>
            </svg>
          </div>
          <div>
            <div className="gh-name">OficinaHub</div>
            <div className="gh-sub">Gestão de oficinas</div>
          </div>
        </div>
        <form onSubmit={submit}>
          <label className="fl">Email</label>
          <input type="email" value={email} onChange={e => setEmail(e.target.value)}
            placeholder="nome@oficina.com" autoComplete="email" required />
          <label className="fl" style={{ marginTop: 16 }}>Password</label>
          <input type="password" value={password} onChange={e => setPassword(e.target.value)}
            placeholder="••••••••" autoComplete="current-password" required />
          {lockedByTimeout && !err && <div className="info-lock"><i className="ti ti-lock" aria-hidden="true"></i> A sessão foi bloqueada por inatividade. Entra outra vez para continuar.</div>}
          {err && <div className="err-box">{err}</div>}
          <button className="btn-primary" disabled={busy} style={{ marginTop: 22, width: '100%', justifyContent: 'center' }}>
            {busy ? 'A entrar…' : 'Entrar'}
          </button>
        </form>
      </div>
      <div className="login-footer">OficinaHub · gestão modular para oficinas</div>
    </div>
  )
}

type ListFilter = 'all' | 'draft' | 'diagnosis' | 'quote' | 'working' | 'qc' | 'ready' | 'delivered' | 'stale' | 'outside'

// ── HOJE — o ecrã de entrada ─────────────────────────────────
// Responde a «o que está à minha espera?». Os blocos vêm do servidor
// já filtrados pelas permissões de quem está a ver.
const NEED_TXT: Record<string, { um: string; varios: string; tom: string; sub?: string }> = {
  price:     { um: 'Orçamento por dar preço', varios: 'Orçamentos por dar preço', tom: 'amber' },
  authorize: { um: 'Diagnóstico por autorizar', varios: 'Diagnósticos por autorizar', tom: 'amber' },
  qc:        { um: 'Carro para controlo de qualidade', varios: 'Carros para controlo de qualidade', tom: 'violet' },
  collect:   { um: 'Carro pronto por cobrar', varios: 'Carros prontos por cobrar', tom: 'blue' },
  ledger:    { um: 'Lançamento por confirmar', varios: 'Lançamentos por confirmar', tom: 'grey', sub: 'Lançados pela equipa' },
  bookings:  { um: 'Marcação para hoje', varios: 'Marcações para hoje', tom: 'grey', sub: 'De hoje ou em atraso' },
  drafts:    { um: 'Entrada por acabar', varios: 'Entradas por acabar', tom: 'grey', sub: 'Ficaram a meio' },
  mine:      { um: 'Carro com trabalho teu', varios: 'Carros com trabalho teu', tom: 'green' },
  stock:     { um: 'Alerta do stock', varios: 'Alertas do stock', tom: 'amber', sub: 'Peças por cobrar ou quantidades negativas' },
  // (v129) carros que estão num fornecedor, e levantamentos em que alguma coisa não bateu (estes só o dono)
  outside:   { um: 'Carro num fornecedor', varios: 'Carros em fornecedores', tom: 'blue', sub: 'Fora da oficina' },
  handover_problems: { um: 'Levantamento com problemas', varios: 'Levantamentos com problemas', tom: 'amber', sub: 'Voltaram de um fornecedor com alguma coisa por resolver' },
  // (v133) encomendas da loja online por preparar, peças a voltar, e prontas há uma semana ou mais sem ninguém as vir buscar
  shop_orders: { um: 'Encomenda da loja para tratar', varios: 'Encomendas da loja para tratar', tom: 'blue', sub: 'Por preparar ou a voltar' },
}
const nomeCarro = (c: any) => [c.brand, c.model].filter(Boolean).join(' ') || c.plate || 'Carro'
const MOTIVOS_PARADO = ['À espera de peça', 'À espera do cliente', 'À espera de pagamento', 'Trabalho demorado', 'Outro']
function Hoje({ data, nome, oficina, onOpenCar, onList, onGo, onReload, aviso }: { data: any; nome: string; oficina: string; onOpenCar: (id: string) => void; onList: (f: string) => void; onGo: (v: string) => void; onReload: () => void; aviso?: any }) {
  const [just, setJust] = useState<any>(null)   // pendente a justificar: { item, reason, note, days }
  const [justErr, setJustErr] = useState<string | null>(null)
  const [justBusy, setJustBusy] = useState(false)
  const porTratar: any[] = data?.stale?.untreated || [], tratados: any[] = data?.stale?.treated || []
  const tipoParado = (c: any) => c.kind === 'booking' || c.kind === 'lead' ? 'Marcação que já passou' : c.kind === 'draft' ? 'Entrada por acabar' : (STATUS_LABEL[c.status] || c.status)
  const abrirParado = (c: any) => c.kind === 'booking' || c.kind === 'lead' ? onGo('bookings') : c.kind === 'draft' ? onList('draft') : onOpenCar(c.id)
  const justificar = async () => {
    if (!just?.reason) { setJustErr('Escolhe o motivo.'); return }
    if (just.reason === 'Outro' && (just.note || '').trim().length < 3) { setJustErr('Explica em poucas palavras.'); return }
    setJustBusy(true); setJustErr(null)
    try {
      await api(`/api/v1/stale/${just.item.id}/ack`, { method: 'POST', body: JSON.stringify({ reason: just.reason, note: just.note || null, days: just.days }) })
      setJust(null); onReload()
    } catch (e: any) { setJustErr(e?.message || 'Não foi possível guardar.') }
    finally { setJustBusy(false) }
  }
  const h = new Date().getHours()
  const saud = h < 12 ? 'Bom dia' : h < 19 ? 'Boa tarde' : 'Boa noite'
  const needs: any[] = (data?.needs || []).filter((n: any) => NEED_TXT[n.key])      // um aviso que esta versão ainda não conhece não aparece em branco
  const total = needs.reduce((a, n) => a + n.count, 0)
  const abrir = (n: any) => {
    const um = n.count === 1 && n.cars?.[0]?.id
    if (n.key === 'price') return um ? onOpenCar(um) : onList('quote')
    if (n.key === 'authorize') return onGo('authorizations')
    if (n.key === 'qc') return um ? onOpenCar(um) : onList('qc')
    if (n.key === 'collect') return um ? onOpenCar(um) : onList('ready')
    if (n.key === 'ledger') return onGo('lancar')
    if (n.key === 'stock') return onGo('stock')
    if (n.key === 'shop_orders') return onGo('stock-orders')
    if (n.key === 'bookings') return onGo('bookings')
    if (n.key === 'drafts') return onList('draft')
    if (n.key === 'mine') return um ? onOpenCar(um) : onList('working')
    if (n.key === 'outside') return um ? onOpenCar(um) : onList('outside')
    if (n.key === 'handover_problems') return n.cars?.[0]?.id ? onOpenCar(n.cars[0].id) : undefined
  }
  const sub = (n: any) => {
    const t = NEED_TXT[n.key]
    if (n.key === 'shop_orders') return [n.toShip ? `${n.toShip} por preparar` : '', n.returning ? `${n.returning} a voltar` : '', n.late ? `${n.late} há ${n.staleDays || 7} dias ou mais` : ''].filter(Boolean).join(' · ') || t?.sub || ''
    const nomes = (n.cars || []).map((c: any) => nomeCarro(c) + (c.provider ? ` (${c.provider})` : '')).join(' · ')
    const mais = n.count > (n.cars || []).length && (n.cars || []).length ? ` e mais ${n.count - n.cars.length}` : ''
    const valor = n.key === 'collect' && n.total ? fmtMT(n.total) : ''
    return [nomes + mais, valor].filter(Boolean).join(' · ') || t?.sub || ''
  }
  const FASES: [string, string][] = [['diagnosis', 'Diagnóstico'], ['quote', 'Orçamento'], ['working', 'Em trabalho'], ['qc', 'No QC'], ['ready', 'Prontos']]
  const carros: any[] = data?.cars || []
  const marc: any[] | null = data ? (data.bookings ?? null) : null
  const MAX_COL = 8
  const [abertas, setAbertas] = useState<Record<string, boolean>>({})
  const [marcTodas, setMarcTodas] = useState(false)
  // «Atrasada 3 dias», «Hoje», «Amanhã», «Sex 04/12» — pela data local de quem vê.
  const quandoMarc = (d: any): { txt: string; tom: string; hora: string } => {
    if (!d) return { txt: 'Sem data', tom: 'grey', hora: '' }
    const dt = new Date(d), hoje0 = new Date(); hoje0.setHours(0, 0, 0, 0)
    const dia0 = new Date(dt); dia0.setHours(0, 0, 0, 0)
    const dif = Math.round((dia0.getTime() - hoje0.getTime()) / 86400000)
    const hora = dt.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' })
    if (dif < 0) return { txt: dif === -1 ? 'Ontem' : `Há ${-dif} dias`, tom: 'atraso', hora }
    if (dif === 0) return { txt: 'Hoje', tom: 'hoje', hora }
    if (dif === 1) return { txt: 'Amanhã', tom: 'grey', hora }
    const txt = dt.toLocaleDateString('pt-PT', { weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', '').replace(',', '')
    return { txt: txt.charAt(0).toUpperCase() + txt.slice(1), tom: 'grey', hora }
  }
  return (
    <main className="hoje">
      <header className="hoje-head">
        <div className="hoje-oficina">{oficina}</div>
        <h1>{saud}{nome ? `, ${nome}` : ''}</h1>
        <p>{!data ? 'A carregar…'
          : `${data.inShop} ${data.inShop === 1 ? 'carro' : 'carros'} na oficina · ${total === 0 ? 'nada à tua espera' : total === 1 ? '1 coisa à tua espera' : `${total} coisas à tua espera`}`}</p>
      </header>

      <div className="hoje-body">
        {aviso}
        {needs.length > 0 && (
          <section>
            <h2 className="sec-title">Precisa de ti</h2>
            <div className="need-chips">
              {needs.map(n => (
                <button key={n.key} className="need-chip" onClick={() => abrir(n)} title={sub(n) || undefined}>
                  <span className={`need-num t-${(n.key === 'outside' || n.key === 'shop_orders') && n.late ? 'amber' : NEED_TXT[n.key]?.tom || 'grey'}`}>{n.count}</span>
                  <span className="need-chip-txt">{n.count === 1 ? NEED_TXT[n.key]?.um : NEED_TXT[n.key]?.varios}{n.key === 'collect' && n.total ? <em> · {fmtMT(n.total)}</em> : null}
                    {n.key === 'outside' && n.count === 1 && foraDias(n.cars?.[0]?.since) >= 1 ? <em> · {foraDias(n.cars[0].since) === 1 ? 'desde ontem' : foraHa(foraDias(n.cars[0].since))}</em> : null}
                    {n.key === 'outside' && n.count > 1 && n.late ? <em> · {n.late} há {data?.stale?.days || 3} dias ou mais</em> : null}
                    {n.key === 'shop_orders' && n.late ? <em> · {n.late === 1 ? '1 parada' : `${n.late} paradas`} há {n.staleDays || 7} dias ou mais</em> : null}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        <section>
          <div className="parque-head">
            <h2 className="sec-title">No parque{data ? ` · ${data.inShop}` : ''}</h2>
            <button className="link-btn" onClick={() => onList('all')}>Ver lista completa</button>
          </div>
          {data && carros.length === 0 && (
            <div className="hoje-vazio"><i className="ti ti-car" aria-hidden="true"></i> Não há carros na oficina neste momento.</div>
          )}
          {carros.length > 0 && (
            <div className="parque">
              {FASES.map(([k, l]) => {
                const lista = carros.filter(c => c.phase === k)
                const aberta = abertas[k]
                const mostra = aberta ? lista : lista.slice(0, MAX_COL)
                return (
                  <div key={k} className={`parque-col f-${k} ${lista.length === 0 ? 'vazia' : ''}`}>
                    <div className="parque-col-head"><span>{l}</span><span className="parque-n">{lista.length}</span></div>
                    {lista.length === 0 && <div className="parque-nada">—</div>}
                    {mostra.map(c => (
                      <button key={c.id} className={`pq-card ${c.mine ? 'meu' : ''}`} onClick={() => onOpenCar(c.id)}>
                        <span className="pq-top"><strong>{c.plate || 'Sem matrícula'}</strong>{c.stale && <span className="pq-parado" title="Sem movimento">{c.days} d</span>}</span>
                        <span className="pq-carro">{[c.brand, c.model].filter(Boolean).join(' ') || 'Carro'}</span>
                        {c.customer && <span className="pq-cli">{c.customer}</span>}
                        <span className="pq-estado">{c.mine ? 'Trabalho teu · ' : ''}{STATUS_LABEL[c.status] || c.status}</span>
                      </button>
                    ))}
                    {lista.length > MAX_COL && (
                      <button className="pq-mais" onClick={() => setAbertas({ ...abertas, [k]: !aberta })}>{aberta ? 'Mostrar menos' : `Mostrar mais ${lista.length - MAX_COL}`}</button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {marc && (
          <section>
            <div className="parque-head">
              <h2 className="sec-title">Marcações</h2>
              <button className="link-btn" onClick={() => onGo('bookings')}>{marc.length ? 'Ver todas' : 'Nova marcação'}</button>
            </div>
            {marc.length === 0 && (
              <div className="hoje-vazio"><i className="ti ti-calendar-event" aria-hidden="true"></i> Sem marcações por tratar nem para os próximos dias.</div>
            )}
            {marc.length > 0 && (
              <div className="need-list">
                {marc.slice(0, marcTodas ? 999 : 6).map(m => {
                  const q = quandoMarc(m.booking_date)
                  return (
                    <button key={(m.simple ? 's' : 'f') + m.id} className="need-row marc-row" onClick={() => onGo('bookings')}>
                      <span className={`marc-quando q-${q.tom}`}>{q.txt}</span>
                      <span className="need-txt">
                        <strong>{m.customer || m.phone || 'Cliente por identificar'}</strong>
                        <span>{[[m.brand, m.model].filter(Boolean).join(' '), m.plate, q.hora].filter(Boolean).join(' · ') || 'Carro por identificar'}</span>
                      </span>
                      <i className="ti ti-chevron-right" aria-hidden="true"></i>
                    </button>
                  )
                })}
                {marc.length > 6 && <button className="need-row pq-mais-row" onClick={() => setMarcTodas(!marcTodas)}>{marcTodas ? 'Mostrar menos' : `Mostrar mais ${marc.length - 6}`}</button>}
              </div>
            )}
          </section>
        )}

        {data?.stale && (porTratar.length > 0 || tratados.length > 0) && (
          <section>
            <h2 className="sec-title">Parados há {data.stale.days} {data.stale.days === 1 ? 'dia' : 'dias'} ou mais</h2>
            {porTratar.length > 0 && (
              <>
                <div className="parado-aviso" role="status">
                  <i className="ti ti-alert-triangle" aria-hidden="true"></i>
                  <span><strong>{porTratar.length} sem tratamento.</strong> Cada um precisa de avançar ou de uma justificação.</span>
                </div>
                <div className="need-list">
                  {porTratar.map((c: any) => (
                    <div key={c.kind + c.id} className="parado-row">
                      <button className="parado-main" onClick={() => abrirParado(c)}>
                        <strong>{nomeCarro(c)}{c.plate ? ` · ${c.plate}` : ''}</strong>
                        <span>{[tipoParado(c), c.customer].filter(Boolean).join(' · ')}</span>
                      </button>
                      <span className="stalled-days">{c.days} dias</span>
                      {c.kind === 'lead'
                        ? <button className="btn-just" onClick={() => onGo('bookings')}>Tratar</button>
                        : <button className="btn-just" onClick={() => { setJustErr(null); setJust({ item: c, reason: '', note: '', days: 3 }) }}>Justificar</button>}
                    </div>
                  ))}
                </div>
              </>
            )}
            {tratados.length > 0 && (
              <>
                <div className="sub-title">Justificados · {tratados.length}</div>
                <div className="need-list">
                  {tratados.map((c: any) => (
                    <button key={c.id} className="need-row" onClick={() => abrirParado(c)}>
                      <span className="need-txt">
                        <strong>{nomeCarro(c)}{c.plate ? ` · ${c.plate}` : ''}</strong>
                        <span>{[c.reason, c.note, c.by, `até ${new Date(c.until).toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit' })}`].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span className="stalled-days ok">{c.days} dias</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </section>
        )}

        {just && (
          <div className="modal-scrim" onClick={() => setJust(null)}>
            <div className="modal-card" onClick={e => e.stopPropagation()}>
              <div className="modal-title">Porque está parado?</div>
              <p className="modal-detail">{nomeCarro(just.item)}{just.item.plate ? ` · ${just.item.plate}` : ''} · {just.item.days} dias sem movimento. O dono vê esta justificação.</p>
              <div className="chips" style={{ marginTop: 12 }}>
                {MOTIVOS_PARADO.map(m => <button key={m} className={`chip ${just.reason === m ? 'on' : ''}`} aria-pressed={just.reason === m} onClick={() => setJust({ ...just, reason: m })}>{m}</button>)}
              </div>
              <label className="fl" htmlFor="just-nota" style={{ marginTop: 12 }}>Nota {just.reason === 'Outro' ? '' : '(opcional)'}</label>
              <input id="just-nota" value={just.note} onChange={e => setJust({ ...just, note: e.target.value })} placeholder="ex.: peça chega na sexta" />
              <div className="fl" style={{ marginTop: 12 }}>Voltar a lembrar daqui a</div>
              <div className="chips">
                {[1, 3, 7].map(n => <button key={n} className={`chip ${just.days === n ? 'on' : ''}`} aria-pressed={just.days === n} onClick={() => setJust({ ...just, days: n })}>{n} {n === 1 ? 'dia' : 'dias'}</button>)}
              </div>
              {justErr && <div className="field-warn" style={{ marginTop: 10 }}>{justErr}</div>}
              <div className="rec-nav" style={{ marginTop: 16 }}>
                <button className="btn-ghost" onClick={() => setJust(null)}>Cancelar</button>
                <button className="btn-primary" disabled={justBusy} onClick={justificar}>{justBusy ? 'A guardar…' : 'Guardar justificação'}</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  )
}

function Shell() {
  const { tenant, user, logout } = useSession()
  const canDo = useSession(s => s.can)
  const mustChange = useSession(s => s.mustChangePassword)
  const [novidades, setNovidades] = useState<any[] | null>(null)
  const [novPrimeira, setNovPrimeira] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  const [pending, setPending] = useState(0)
  const [temUpdate, setTemUpdate] = useState(false)   // há versão nova à espera
  // (v125) Que pacote corre o servidor: se ficou para trás num deploy, o dono é avisado e a fila sabe porquê recusa.
  const [srv, setSrv] = useState<{ pacote: string | null; visto: boolean }>({ pacote: null, visto: false })
  useEffect(() => {
    const ler = () => { lerServidor().then(setSrv) }
    ler(); const t = setInterval(ler, 5 * 60_000)
    return () => clearInterval(t)
  }, [])
  const [view, setView] = useState<'home' | 'reception' | 'list' | 'tasks' | 'detail' | 'bookings' | 'os' | 'authorizations' | 'errorlogs' | 'sign' | 'password' | 'complete' | 'queue' | 'servicetypes' | 'ppi' | 'ppi-list' | 'updates' | 'ppi-model' | 'suppliers' | 'qcqueue' | 'admin' | 'quickbooking' | 'leads' | 'lancar' | 'gestao' | 'extractos' | 'salarios' | 'ano' | 'team' | 'settings' | 'stock'>('home')
  const [resumeDraftId, setResumeDraftId] = useState<string | undefined>(undefined)
  const [leadPrefill, setLeadPrefill] = useState<any>(undefined)   // dados da marcação rápida + modo
  const [listFilter, setListFilter] = useState<ListFilter>('all')
  const [detailId, setDetailId] = useState<string | undefined>(undefined)
  const [osId, setOsId] = useState<string | undefined>(undefined)
  const [ppiJoId, setPpiJoId] = useState<string | null>(null)
  const [ppiReturnTo, setPpiReturnTo] = useState<'list' | 'ppi-list'>('list')
  const [osReturnTo, setOsReturnTo] = useState<'list' | 'authorizations' | 'detail' | 'qcqueue' | 'gestao' | 'home' | 'stock'>('list')
  const [ledgerEdit, setLedgerEdit] = useState<any>(undefined)   // lançamento aberto a partir do painel
  const [ledgerAnual, setLedgerAnual] = useState(false)          // Lançar aberto para uma conta anual (vindo dos custos fixos)
  const [ledgerBack, setLedgerBack] = useState<'home' | 'gestao'>('home')
  const [signId, setSignId] = useState<string | undefined>(undefined)
  const [completeId, setCompleteId] = useState<string | undefined>(undefined)
  const [bookingCount, setBookingCount] = useState(0)
  const [leadCount, setLeadCount] = useState(0)
  const [authCount, setAuthCount] = useState(0)
  const [qcCount, setQcCount] = useState(0)
  const isOwner = canDo('jobdelete:any')

  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    startAutoSync(() => offline.pendingCount().then(setPending))
    const t = setInterval(() => offline.pendingCount().then(setPending), 5000)
    // Versão nova disponível.
    const up = () => setTemUpdate(true)
    window.addEventListener('oh:update-pronto', up)
    return () => {
      window.removeEventListener('online', on); window.removeEventListener('offline', off)
      window.removeEventListener('oh:update-pronto', up); clearInterval(t)
    }
  }, [])

  const [summary, setSummary] = useState<any>(null)
  const [today, setToday] = useState<any>(null)
  const [nagVisto, setNagVisto] = useState(false)
  const [navOpen, setNavOpen] = useState(false)  // menu no telemóvel

  // Ecrãs onde recarregar destrói trabalho não enviado (fotos e assinatura
  // vivem só na memória até subirem). Em qualquer outro, actualiza-se sozinho.
  const ECRAS_ARRISCADOS = ['reception', 'complete', 'sign']
  useEffect(() => {
    if (!temUpdate) return
    if (ECRAS_ARRISCADOS.includes(view)) return    // espera que ele saia daqui
    // Fora de perigo: aplica agora, sem perguntar. Um segundo de espera
    // vale mais do que alguém a trabalhar semanas com código velho.
    const t = setTimeout(() => window.location.reload(), 1200)
    return () => clearTimeout(t)
  }, [temUpdate, view])

  // Contadores e resumo do painel — actualiza ao voltar ao início
  // Novidades por ver desde a última visita → popup.
  useEffect(() => {
    api('/api/v1/updates/unseen')
      .then(r => { if ((r.updates || []).length) { setNovidades(r.updates); setNovPrimeira(!!r.primeiraVez) } })
      .catch(e => { console.warn('Não foi possível carregar as novidades:', e?.message || e) })
  }, [])

  useEffect(() => {
    if (view === 'home') {
      api('/api/v1/bookings/leads/count').then(r => setLeadCount(r.count || 0)).catch(() => {})
      api('/api/v1/bookings').then(r => {
        const now = new Date(); now.setHours(23, 59, 59, 999)
        const relevant = (r.data || []).filter((b: any) => new Date(b.booking_date) <= now)
        // + as marcações simples de hoje, em atraso ou ainda sem data
        api('/api/v1/bookings/leads').then(l => {
          const simples = (l.data || []).filter((b: any) => !b.booking_date || new Date(b.booking_date) <= now)
          setBookingCount(relevant.length + simples.length)
        }).catch(() => setBookingCount(relevant.length))
      }).catch(() => {})
      api('/api/v1/os/awaiting-authorization').then(r => setAuthCount((r.data || []).length)).catch(() => {})
      api('/api/v1/os/awaiting-qc').then(r => setQcCount((r.data || []).length)).catch(() => {})
      api('/api/v1/dashboard/summary').then(setSummary).catch(() => {})
    }
  }, [view])
  // «Hoje» e os pendentes parados: recarrega em qualquer ecrã de topo, para o
  // aviso acompanhar quem gere por toda a app.
  const loadToday = () => api('/api/v1/today').then(setToday).catch(() => {})
  useEffect(() => { if (!['reception', 'sign', 'complete', 'ppi'].includes(view)) loadToday() }, [view])

  const canLedger = canDo('pricing:manage') || canDo('ledger:own')
  // A app insiste com quem gere o dia-a-dia (não com o dono) enquanto houver
  // pendentes parados sem tratamento: aviso ao abrir e faixa em todos os ecrãs.
  const nParados = (today?.stale?.untreated || []).length
  const insistir = nParados > 0 && canDo('os:manage') && !canDo('pricing:manage')
  const nagAberto = insistir && !nagVisto && !novidades && !['reception', 'sign', 'complete', 'ppi', 'os'].includes(view)
  const pendLedger = (today?.needs || []).find((n: any) => n.key === 'ledger')?.count || 0
  const encPorTratar = (today?.needs || []).find((n: any) => n.key === 'shop_orders')?.count || 0      // (v133) encomendas da loja por tratar
  const nav = (v: string, label: string, icon: string, count?: number, badge = false) => ({
    v, label, icon, count, badge,
  })
  // Menu por grupos: o que se usa todos os dias em cima, o resto arrumado.
  const navGroups = [
    { title: 'Dia-a-dia', items: [
      nav('home', 'Hoje', 'ti-home'),
      canDo('reception:read') && nav('list', 'Carros', 'ti-car', summary?.inShop),
      authCount > 0 && canDo('os:manage') && nav('authorizations', 'Autorizações', 'ti-clipboard-check', authCount, true),
      qcCount > 0 && canDo('qc:approve') && nav('qcqueue', 'Controlo de qualidade', 'ti-shield-check', qcCount, true),
      canDo('reception:create') && nav('bookings', 'Marcações', 'ti-calendar-event', bookingCount || undefined, bookingCount > 0),
      nav('tasks', 'Tarefas', 'ti-checklist'),
      canDo('stock:read') && nav('stock', 'Stock', 'ti-packages', encPorTratar || undefined, encPorTratar > 0),
      canDo('reception:read') && nav('ppi-list', 'Inspeções PPI', 'ti-clipboard-list'),
    ] },
    { title: 'Dinheiro', items: [
      canLedger && nav('lancar', 'Lançamentos', 'ti-receipt', pendLedger || undefined, true),
      canDo('pricing:manage') && nav('gestao', 'Contas do mês', 'ti-report-money'),
      canDo('pricing:manage') && nav('ano', 'Saúde da empresa', 'ti-heart-rate-monitor'),
      canDo('pricing:manage') && nav('extractos', 'Extractos', 'ti-file-import'),
      canDo('pricing:manage') && nav('salarios', 'Salários', 'ti-users-group'),
      canDo('config:manage') && nav('servicetypes', 'Serviços e preços', 'ti-tool'),
    ] },
    { title: 'A oficina', items: [
      canDo('config:manage') && nav('suppliers', 'Fornecedores', 'ti-building-store'),
      canDo('config:manage') && nav('ppi-model', 'Modelo de inspeção', 'ti-adjustments'),
      user?.platformAdmin && nav('admin', 'Oficinas (admin)', 'ti-building-skyscraper'),
      isOwner && nav('team', 'Equipa', 'ti-users'),
      canDo('config:manage') && nav('settings', 'Definições', 'ti-settings'),
      isOwner && nav('errorlogs', 'Registo de erros', 'ti-bug'),
      nav('updates', 'Novidades', 'ti-bell'),
      nav('password', 'A minha senha', 'ti-key'),
    ] },
  ].map(g => ({ ...g, items: g.items.filter(Boolean) as any[] })).filter(g => g.items.length > 0)

  // Onde se estava nas Contas do mês (mês, separador, lista): ao voltar de corrigir um lançamento ou de ver um carro,
  // abre-se no mesmo sítio. Entrar pelo menu começa de novo no Resumo do mês que corre.
  const contasVista = useRef<{ mes?: string; aba?: string; vista?: string }>({})
  // (v127) Onde se estava no Stock (procura, artigo aberto, lista do que saiu), para voltar ao mesmo sítio depois de ver um carro.
  const stockVista = useRef<any>({})
  const go = (v: string) => {
    if (v === 'lancar') { setLedgerEdit(undefined); setLedgerAnual(false); setLedgerBack('home') }
    if (v === 'gestao') contasVista.current = {}
    if (v === 'stock') stockVista.current = {}
    if (v === 'stock-orders') { stockVista.current = { modo: 'encomendas' }; v = 'stock' }      // (v133) do «Hoje» directo às encomendas da loja
    setView(v as any); setNavOpen(false); window.scrollTo(0, 0)
  }
  const novaEntrada = () => { setResumeDraftId(undefined); setLeadPrefill(undefined); setView('reception'); setNavOpen(false) }
  // Ecrãs "de topo": têm a barra de baixo no telemóvel. Os outros (carro,
  // entrada, assinatura…) são tarefas — têm o seu próprio "voltar".
  const TOPO = ['home', 'list', 'tasks', 'lancar', 'gestao', 'ano', 'extractos', 'salarios', 'bookings', 'ppi-list', 'authorizations', 'qcqueue', 'updates',
    'suppliers', 'servicetypes', 'ppi-model', 'admin', 'errorlogs', 'password', 'team', 'settings', 'stock']
  const eTopo = TOPO.includes(view)

  // Senha provisória: antes de mais nada, a pessoa escolhe a sua.
  if (mustChange) return <div className="app-shell"><div className="content-area"><ChangePassword forcado onBack={() => {}} /></div></div>

  return (
    <div className="app-shell">
      {temUpdate && (
        <div className="update-bar" role="status">
          <i className="ti ti-refresh" aria-hidden="true"></i>
          <span>{ECRAS_ARRISCADOS.includes(view)
            ? 'Há uma versão nova. Termina o que estás a fazer — actualiza sozinha quando saíres deste ecrã.'
            : 'A actualizar para a versão nova…'}</span>
          {ECRAS_ARRISCADOS.includes(view) && (
            <button onClick={() => { if (confirm('Actualizar agora? Perdes o que ainda não foi enviado.')) window.location.reload() }}>
              Actualizar já
            </button>
          )}
        </div>
      )}
      {/* Sidebar (PC/tablet fixa; telemóvel abre por cima) */}
      {navOpen && <div className="nav-scrim" onClick={() => setNavOpen(false)} />}
      <aside className={`sidebar ${navOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          {tenant?.logoUrl
            ? <img src={tenant.logoUrl} alt="" className="sidebar-logo" />
            : <div className="tenant-logo-fallback">{tenant?.name?.[0]}</div>}
          <div className="sidebar-brand-text">
            <div className="tenant-name">{tenant?.name}</div>
            <div className="tenant-powered">OficinaHub</div>
          </div>
        </div>

        <nav className="sidebar-nav">
          {canDo('reception:create') && (
            <button className="sidebar-new" onClick={novaEntrada}>
              <i className="ti ti-plus" aria-hidden="true"></i> Nova entrada
            </button>
          )}
          {navGroups.map(g => (
            <div key={g.title} className="nav-group">
              <div className="nav-group-title">{g.title}</div>
              {g.items.map((it: any) => (
                <button key={it.v} className={`nav-item ${view === it.v ? 'active' : ''}`} onClick={() => go(it.v)}>
                  <i className={`ti ${it.icon}`} aria-hidden="true"></i>
                  <span className="nav-label">{it.label}</span>
                  {it.count != null && it.count > 0 && <span className={`nav-count ${it.badge ? 'badge' : ''}`}>{it.count}</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div className="sidebar-ver" title="Versão desta aplicação"><strong>{__APP_PACKAGE__}</strong> · {__APP_VERSION__}</div>
          {srv.visto && <div className={`sidebar-ver srv ${servidorParaTras(srv) ? 'atras' : ''}`} title="Versão do servidor">servidor: {srv.pacote || 'anterior ao v125'}</div>}
          <div className="sidebar-user">
            <div className="sidebar-user-info">
              <div className="sidebar-user-name">{user?.name}</div>
              {!online && <span className="offline-pill">Offline{pending > 0 ? ` · ${pending}` : ''}</span>}
              {online && pending > 0 && <button className="sync-pill" onClick={() => { setView('queue'); setNavOpen(false); window.scrollTo(0, 0) }} title="Ver o que está por sincronizar">A sincronizar {pending}…</button>}
            </div>
            <button className="btn-ghost btn-sm" onClick={logout} title="Sair" aria-label="Sair"><i className="ti ti-logout" aria-hidden="true"></i></button>
          </div>
        </div>
      </aside>

      {nagAberto && (
        <div className="modal-scrim">
          <div className="modal-card">
            <div className="modal-title">{nParados === 1 ? 'Há 1 pendente parado' : `Há ${nParados} pendentes parados`}</div>
            <p className="modal-detail">Estão sem movimento há {today?.stale?.days} dias ou mais e ainda não tiveram tratamento. Cada um precisa de avançar ou de uma justificação.</p>
            <div className="rec-nav" style={{ marginTop: 18 }}>
              <button className="btn-ghost" onClick={() => setNagVisto(true)}>Agora não</button>
              <button className="btn-primary" onClick={() => { setNagVisto(true); go('home') }}>Tratar agora</button>
            </div>
          </div>
        </div>
      )}
      {/* Área de conteúdo */}
      <div className={`content-area ${eTopo ? 'has-bottom-bar' : ''}`}>
        {insistir && eTopo && view !== 'home' && (
          <button className="nag-bar" onClick={() => go('home')}>
            <i className="ti ti-alert-triangle" aria-hidden="true"></i>
            <span><strong>{nParados} {nParados === 1 ? 'pendente parado' : 'pendentes parados'}</strong> sem tratamento</span>
            <span className="nag-go">Tratar</span>
          </button>
        )}
        {!eTopo && view !== 'os' && (
          <header className="mobile-topbar">
            <button className="btn-ghost btn-sm" onClick={() => setNavOpen(true)} aria-label="Abrir menu"><i className="ti ti-menu-2" aria-hidden="true"></i></button>
            <div className="tenant-name">{tenant?.name}</div>
            <span style={{ width: 32 }} />
          </header>
        )}

      {view === 'home' && (
        <Hoje data={today} nome={user?.name?.split(' ')[0] || ''} oficina={tenant?.name || ''}
          aviso={servidorParaTras(srv) && canDo('pricing:manage') ? (
            <div className="banner err srv-atras" role="status"><i className="ti ti-cloud-off" aria-hidden="true"></i>
              <span><strong>O servidor ainda não foi actualizado.</strong> Esta aplicação é a {__APP_PACKAGE__} e o servidor está {srv.pacote ? `na ${srv.pacote}` : 'numa versão anterior'}. O que é novo pode falhar até ele actualizar: vê no Railway se o último deploy ficou activo.</span></div>
          ) : null}
          onOpenCar={(id: string) => { setOsId(id); setOsReturnTo('home'); setView('os') }}
          onList={(f: any) => { setListFilter(f); setView('list') }}
          onGo={go} onReload={loadToday} />
      )}
      {view === 'reception' && <Reception key={resumeDraftId || (leadPrefill?.id ? 'lead-' + leadPrefill.id : 'new')} resumeDraftId={resumeDraftId} leadPrefill={leadPrefill} onDone={() => { setResumeDraftId(undefined); setLeadPrefill(undefined); setView('list') }} onBack={() => { setResumeDraftId(undefined); setLeadPrefill(undefined); setView('home') }} onStartPPI={(joId: string) => { setResumeDraftId(undefined); setLeadPrefill(undefined); setPpiJoId(joId); setPpiReturnTo('list'); setView('ppi') }} />}
      {view === 'ppi' && ppiJoId && <PPICircuit joId={ppiJoId} onBack={() => setView(ppiReturnTo)} />}
      {novidades && novidades.length > 0 && (
        <UpdatesPopup updates={novidades} primeiraVez={novPrimeira}
          onClose={() => { setNovidades(null); api('/api/v1/updates/seen', { method: 'POST' }).catch(() => {}) }} />
      )}
      {view === 'updates' && <UpdatesPage onBack={() => setView('home')} />}
      {view === 'ppi-model' && <PPIModel onBack={() => setView('home')} />}
      {view === 'suppliers' && <SuppliersPage onBack={() => setView('home')} />}
      {view === 'qcqueue' && <QCQueue onBack={() => setView('home')} onOpen={(id) => { setOsId(id); setOsReturnTo('qcqueue'); setView('os') }} />}
      {view === 'admin' && <AdminWorkshops onBack={() => setView('home')} />}
      {view === 'quickbooking' && <QuickBooking onBack={() => setView('home')} onDone={() => setView('leads')} />}
      {view === 'leads' && <LeadsList onBack={() => setView('home')} onStart={(lead: any, mode: string) => { setResumeDraftId(undefined); setLeadPrefill({ ...lead, mode }); setView('reception') }} />}
      {view === 'ppi-list' && <PPIList onBack={() => setView('home')} onOpen={(joId: string) => { setPpiJoId(joId); setPpiReturnTo('ppi-list'); setView('ppi') }} />}
      {view === 'list' && <ReceptionList staleDays={today?.stale?.days || 3} initialFilter={listFilter} onBack={() => setView('home')} onResume={(id: string) => { setResumeDraftId(id); setView('reception') }} onOpen={(id: string) => { setDetailId(id); setView('detail') }} isOwner={isOwner} onOpenOS={(id: string) => { setOsId(id); setOsReturnTo('list'); setView('os') }}
        onOpenPPI={(id: string) => { setPpiJoId(id); setPpiReturnTo('list'); setView('ppi') }}
        onSign={(id: string) => { setSignId(id); setView('sign') }}
        onComplete={(id: string) => { setCompleteId(id); setView('complete') }} />}
      {view === 'detail' && detailId && <ReceptionDetail joId={detailId} onBack={() => setView('list')}
        onResume={(id: string) => { setResumeDraftId(id); setView('reception') }} isOwner={isOwner}
        onOpenOther={(id: string) => setDetailId(id)}
        onOpenOS={(id: string) => { setOsId(id); setOsReturnTo('detail'); setView('os') }} />}
      {view === 'bookings' && <Bookings onResume={(id: string) => { setLeadPrefill(undefined); setResumeDraftId(id); setView('reception') }}
        onStart={(lead: any, mode: string) => { setResumeDraftId(undefined); setLeadPrefill({ ...lead, mode }); setView('reception') }} />}
      {view === 'os' && osId && <OrderService joId={osId} onBack={() => setView(osReturnTo)} myId={user?.id || ''} isOwner={isOwner}
        onOpenEntry={(id: string) => { setDetailId(id); setView('detail') }} />}
      {view === 'authorizations' && <Authorizations onBack={() => setView('home')} onOpen={(id: string) => { setOsId(id); setOsReturnTo('authorizations'); setView('os') }} />}
      {view === 'sign' && signId && <CompleteSignature joId={signId} onBack={() => setView('list')} onDone={() => { setSignId(undefined); setView('list') }} />}
      {view === 'complete' && completeId && <CompleteEntry joId={completeId} onBack={() => setView('list')} onDone={() => { setCompleteId(undefined); setView('list') }} />}
      {view === 'queue' && <SyncQueue onBack={() => setView('home')} srv={srv} />}
      {view === 'servicetypes' && <ServiceTypes onBack={() => setView('home')} />}
      {view === 'password' && <ChangePassword onBack={() => setView('home')} />}
      {view === 'gestao' && canDo('pricing:manage') && <ContasMes
        vista0={contasVista.current} onVista={(v: any) => { contasVista.current = v }}
        onLancar={() => { setLedgerEdit(undefined); setLedgerAnual(false); setLedgerBack('gestao'); setView('lancar') }}
        onLancarAnual={() => { setLedgerEdit(undefined); setLedgerAnual(true); setLedgerBack('gestao'); setView('lancar') }}
        onExtractos={() => go('extractos')} onSalarios={() => go('salarios')}
        onEdit={(e: any) => { setLedgerEdit(e); setLedgerAnual(false); setLedgerBack('gestao'); setView('lancar') }}
        onOpenOS={(id: string) => { setOsId(id); setOsReturnTo('gestao'); setView('os') }} />}
      {view === 'extractos' && canDo('pricing:manage') && <Extractos />}
      {view === 'stock' && canDo('stock:read') && <StockPage vista0={stockVista.current} onVista={(v: any) => { stockVista.current = v }}
        onOpenCar={(id: string) => { setOsId(id); setOsReturnTo('stock'); setView('os') }} />}
      {view === 'ano' && canDo('pricing:manage') && <SaudeAno onContas={() => go('gestao')} />}
      {view === 'salarios' && canDo('pricing:manage') && <Salarios onContas={() => go('gestao')} />}
      {view === 'lancar' && <Lancar editEntry={ledgerEdit} anual={ledgerAnual} backLabel={ledgerBack === 'gestao' ? 'Contas do mês' : undefined}
        onBack={() => { setLedgerEdit(undefined); setLedgerAnual(false); setView(ledgerBack) }}
        onEditDone={() => { setLedgerEdit(undefined); setLedgerAnual(false); setView(ledgerBack) }} />}
      {view === 'errorlogs' && <ErrorLogs onBack={() => setView('home')} />}
      {view === 'team' && isOwner && <Equipa />}
      {view === 'settings' && canDo('config:manage') && <Definicoes />}
      {view === 'tasks' && <Tasks onBack={() => setView('home')} isOwner={isOwner} myId={user?.id || ''} />}

      {/* Barra de baixo — o essencial sempre à mão no telemóvel */}
      {eTopo && (
        <nav className="bottom-bar" aria-label="Navegação principal">
          <button className={view === 'home' ? 'on' : ''} onClick={() => go('home')}><i className="ti ti-home" aria-hidden="true"></i>Hoje{insistir && <span className="bb-dot" aria-label={`${nParados} pendentes parados`}></span>}</button>
          {canDo('reception:read') && <button className={view === 'list' ? 'on' : ''} onClick={() => { setListFilter('all'); go('list') }}><i className="ti ti-car" aria-hidden="true"></i>Carros</button>}
          {canDo('reception:create') && (
            <button className="bb-new" onClick={novaEntrada} aria-label="Nova entrada de carro"><i className="ti ti-plus" aria-hidden="true"></i></button>
          )}
          {canLedger
            ? <button className={view === 'lancar' ? 'on' : ''} onClick={() => go('lancar')}><i className="ti ti-receipt" aria-hidden="true"></i>Lançar{pendLedger > 0 && <span className="bb-dot" aria-label={`${pendLedger} por validar`}></span>}</button>
            : <button className={view === 'tasks' ? 'on' : ''} onClick={() => go('tasks')}><i className="ti ti-checklist" aria-hidden="true"></i>Tarefas</button>}
          <button onClick={() => setNavOpen(true)}><i className="ti ti-menu-2" aria-hidden="true"></i>Mais</button>
        </nav>
      )}
      </div>
    </div>
  )
}

const REQ_ZONES = [
  { key: 'front', label: 'Frente' }, { key: 'rear', label: 'Traseira' },
  { key: 'left', label: 'Lado esq.' }, { key: 'right', label: 'Lado dir.' },
  { key: 'roof', label: 'Tecto' }, { key: 'interior', label: 'Interior' },
]
// Rodas — obrigatórias, porcas em detalhe (prova contra reclamações).
const WHEEL_ZONES = [
  { key: 'wheel_fl', label: 'Roda frente esq.', hint: 'Porcas em detalhe' },
  { key: 'wheel_fr', label: 'Roda frente dir.', hint: 'Porcas em detalhe' },
  { key: 'wheel_rl', label: 'Roda trás esq.', hint: 'Porcas em detalhe' },
  { key: 'wheel_rr', label: 'Roda trás dir.', hint: 'Porcas em detalhe' },
]
// Bateria — obrigatória, com a referência registada.
const BATTERY_ZONE = { key: 'battery', label: 'Bateria', hint: 'Mostra a marca/referência' }
// Fotos do painel — obrigatórias. Documentam o estado eléctrico à entrada.
const DASH_ZONES = [
  { key: 'dash_ign', label: 'Painel: ignição ON, motor OFF', hint: 'Mostra as luzes de aviso acesas' },
  { key: 'dash_run', label: 'Painel: motor ON', hint: 'O que fica aceso a trabalhar' },
  { key: 'km', label: 'Conta-km em foco', hint: 'Leitura clara dos quilómetros' },
]
// Todas as zonas obrigatórias, por ordem — serve o formulário e a vista de
// detalhe. Construído das listas acima, para nunca ficar desactualizado.
const ALL_ZONES = [...REQ_ZONES, ...WHEEL_ZONES, BATTERY_ZONE, ...DASH_ZONES]
const ZONE_LABEL: Record<string, string> = Object.fromEntries(ALL_ZONES.map(z => [z.key, z.label]))
const zoneName = (zona: string) =>
  ZONE_LABEL[zona] || (zona?.startsWith('damage-') ? 'Dano registado' : zona)
const REQ_TOTAL = REQ_ZONES.length + WHEEL_ZONES.length + 1 + DASH_ZONES.length   // 14 fotos obrigatórias

// Sistemas verificados à entrada (estado como chegou)
const SYSTEM_CHECKS = [
  'Ar condicionado', 'Aquecimento', 'Piscas', 'Médios / Máximos', 'Luzes de travão',
  'Buzina', 'Vidros eléctricos', 'Som / Rádio', 'Limpa-vidros', 'Fechos / Alarme',
]
const CHECKLIST = ['Chaves entregues','Triângulo + colete',
  'Pneu suplente + macaco','Rádio com código','Tapetes originais','Resguardo do motor (plástico)']

// Zonas de dano por categoria (mapa de cima + zonas que não se veem de cima)
const DMG_GROUPS: { group: string; icon: string; zones: string[] }[] = [
  { group: 'Carroçaria', icon: 'ti-car', zones: ['Frente','Traseira','Lado esq.','Lado dir.','Tejadilho','Capô','Porta-bagagens'] },
  { group: 'Vidros', icon: 'ti-windmill', zones: ['Pára-brisas','Vidro traseiro','Vidro esq.','Vidro dir.','Espelhos'] },
  { group: 'Jantes/Pneus', icon: 'ti-brand-tabler', zones: ['Jante diant. esq.','Jante diant. dir.','Jante tras. esq.','Jante tras. dir.'] },
  { group: 'Faróis', icon: 'ti-bulb', zones: ['Farol esq.','Farol dir.','Farolim esq.','Farolim dir.'] },
  { group: 'Interior', icon: 'ti-armchair', zones: ['Bancos','Tablier','Volante','Tecto interior','Forra das portas'] },
  { group: 'Mecânica', icon: 'ti-engine', zones: ['Motor','Escape','Suspensão','Fugas'] },
]

interface Damage { id: string; area: string; note: string; photo: Blob | null }

// Formata número no estilo local (1000 → 1.000)
const MZmt = (n: number): string => new Intl.NumberFormat('pt-PT').format(n)

// ── Garantia (v114) ──────────────────────────────────────────
// Uma data «só dia» (AAAA-MM-DD ou ISO) escrita por extenso curto, sem saltar de dia com o fuso.
const dataPt = (d: any): string => d ? new Date(String(d).slice(0, 10) + 'T12:00:00').toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit', year: 'numeric' }) : ''
const kmPt = (n: any): string => new Intl.NumberFormat('de-DE').format(Number(n)) + ' km'
const somarDias = (dia: string, n: number): string => { const d = new Date(dia + 'T12:00:00'); d.setDate(d.getDate() + n); return dataLocal(d) }
const somarMeses = (dia: string, n: number): string => {
  const [y, m, dd] = dia.split('-').map(Number); const alvo = new Date(y, m - 1 + n, 1, 12)
  const ultimo = new Date(alvo.getFullYear(), alvo.getMonth() + 1, 0).getDate()
  return dataLocal(new Date(alvo.getFullYear(), alvo.getMonth(), Math.min(dd, ultimo), 12))
}
// A garantia de mão-de-obra de uma entrega, vista no dia `ref` (por defeito hoje) com `kmAgora`
// quilómetros: ainda vale, ou terminou — pela data ou pelos quilómetros, o que vier primeiro.
function garantiaEstado(until: any, kmUntil: any, ref?: any, kmAgora?: any): { activa: boolean; txt: string } | null {
  if (!until) return null
  const fim = String(until).slice(0, 10)
  const dia = ref ? dataLocal(new Date(ref)) : dataLocal()
  const km = kmAgora != null && kmAgora !== '' && !isNaN(Number(kmAgora)) ? Number(kmAgora) : null
  if (dia > fim) return { activa: false, txt: `A garantia de mão-de-obra terminou a ${dataPt(fim)}.` }
  if (kmUntil != null && km != null && km > Number(kmUntil)) return { activa: false, txt: `A garantia de mão-de-obra terminou aos ${kmPt(kmUntil)} (o carro tem agora ${kmPt(km)}).` }
  return { activa: true, txt: `Está dentro da garantia de mão-de-obra: até ${dataPt(fim)}${kmUntil != null ? ` ou aos ${kmPt(kmUntil)}` : ''}.` }
}
// Os prazos que a oficina dá, por extenso: «30 dias ou 5.000 km, o que vier primeiro».
const garantiaPrazo = (g: any): string => !g?.laborDays ? '' : `${g.laborDays} ${g.laborDays === 1 ? 'dia' : 'dias'}${g.laborKm ? ` ou ${kmPt(g.laborKm)}, o que vier primeiro` : ''}`

// Converte um Blob para base64 (sem prefixo data-url)
const blobToBase64 = (b: Blob): Promise<string> => new Promise((res, rej) => {
  const r = new FileReader()
  r.onload = () => res(String(r.result).split(',')[1])
  r.onerror = rej
  r.readAsDataURL(b)
})

// Comprime uma foto antes de enviar: redimensiona para no máx. 1600px no lado
// maior e recomprime a JPEG 78%. Reduz ~90% do tamanho mantendo legível a
// matrícula, as porcas e a referência da bateria. Se falhar, devolve o original.
// Comprime uma foto antes de enviar. Como a lentidão da finalização foi resolvida
// (o PDF deixou de ser gerado nesse momento), já não precisamos de comprimir de
// forma agressiva. Privilegiamos a QUALIDADE: 2000px no lado maior e JPEG 88%.
// Reduz bastante um ficheiro grande (8MB → ~1.5MB) mantendo nítidas a matrícula,
// as porcas e a referência da bateria. Se falhar, devolve o original.
const compressImage = (blob: Blob, maxSide = 2000, quality = 0.88): Promise<Blob> =>
  new Promise((resolve) => {
    try {
      const img = new Image()
      const url = URL.createObjectURL(blob)
      img.onload = () => {
        URL.revokeObjectURL(url)
        let { width, height } = img
        if (width > maxSide || height > maxSide) {
          if (width >= height) { height = Math.round(height * maxSide / width); width = maxSide }
          else { width = Math.round(width * maxSide / height); height = maxSide }
        }
        const canvas = document.createElement('canvas')
        canvas.width = width; canvas.height = height
        const ctx = canvas.getContext('2d')
        if (!ctx) return resolve(blob)
        ctx.drawImage(img, 0, 0, width, height)
        canvas.toBlob(
          (out) => resolve(out && out.size < blob.size ? out : blob),
          'image/jpeg', quality
        )
      }
      img.onerror = () => { URL.revokeObjectURL(url); resolve(blob) }
      img.src = url
    } catch { resolve(blob) }
  })

// ── Validações refinadas (premium: ajudam, não bloqueiam à toa) ──
// ── O que o servidor não aceitou numa entrada (v125) ─────────
// O servidor a partir do v125 diz os campos em `fields` e escreve o motivo por extenso; um anterior manda só
// «Dados incompletos» e os campos dentro de `details`. Lê-se dos dois, para a pessoa saber sempre o que é.
const camposRecusados = (e: any): string[] | null =>
  Array.isArray(e?.data?.fields) ? e.data.fields
    : e?.data?.details?.fieldErrors ? Object.keys(e.data.details.fieldErrors) : null
const NOME_DO_CAMPO: Record<string, string> = {
  customer: 'o cliente (nome e telemóvel)', vehicle: 'a viatura (matrícula, ano)', kmEntry: 'os quilómetros (um número inteiro, sem pontos nem vírgulas)',
  entryPendingReason: 'o motivo de o km ficar por registar', fuelLevel: 'o combustível', declaredValuables: 'os objectos declarados pelo cliente',
  checklist: 'os itens entregues', systemsCheck: 'a verificação de sistemas', docsStatus: 'os documentos do carro', damageZones: 'os danos',
  intentions: 'o que o cliente relatou', services: 'os serviços escolhidos', clientPresence: 'se o cliente espera ou deixa o carro',
  wantsOldParts: 'as peças antigas', batteryReference: 'a referência da bateria', bookingDate: 'a data da marcação', businessUnitId: 'a unidade da oficina',
}
const textoDaRecusa = (e: any, payload?: any): string => {
  const msg = String(e?.message || '').trim(), campos = camposRecusados(e)
  if (/^Dados incompletos\s*$/.test(msg) && campos?.length) {
    // Um servidor anterior ao v125 não aceita um serviço sugerido (vai sem tipo): diz-se como dar a volta.
    const sugeridos = campos.includes('services') ? (payload?.services || []).filter((x: any) => !x?.serviceTypeId).map((x: any) => x?.typeName).filter(Boolean) : []
    return `Dados incompletos: ${campos.map(c => NOME_DO_CAMPO[c] || c).join('; ')}.`
      + (sugeridos.length ? ` Desmarca ${sugeridos.length === 1 ? 'o serviço sugerido' : 'os serviços sugeridos'} (${sugeridos.join(', ')}) e acrescenta-${sugeridos.length === 1 ? 'o' : 'os'} depois, já no carro.` : '')
  }
  return msg || 'O servidor não aceitou esta entrada.'
}

// Só dígitos: num campo «número» o telemóvel deixava escrever «129.500», que o programa lia como 129,5 —
// e o servidor recusava a entrada inteira por os quilómetros não serem um número inteiro (v125).
// (v126) A matrícula como o servidor a compara: só letras e números, em maiúsculas. «abc 123 mc» = «ABC-123-MC».
const normPlaca = (p: any) => String(p ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
// Divide um valor por N partes ao cêntimo (a última leva o acerto).
const emPartesIguais = (total: number, n: number): number[] => {
  if (!(n > 0) || !(total > 0)) return Array(Math.max(0, n)).fill(0)
  const c = Math.round(total * 100), base = Math.floor(c / n)
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? c - base * (n - 1) : base) / 100)
}
const soDigitos = (v: string, max = 9) => String(v || '').replace(/[^0-9]/g, '').slice(0, max)
const V = {
  // Telemóvel internacional: aceita qualquer país. Só exige dígitos suficientes.
  // (7 a 15 dígitos — norma E.164 — com + / espaços / hífens / parênteses opcionais)
  phone: (v: string) => {
    const digits = v.replace(/[^\d]/g, '')
    return digits.length >= 7 && digits.length <= 15
  },
  // Matrícula: aceita qualquer formato do mundo. Só exige um mínimo.
  plate: (v: string) => v.trim().replace(/\s/g, '').length >= 3,
  // A mesma regra do servidor (v125): com uma mais larga aqui, um email como «joão@gmail.com» ou «ana@gmail.c»
  // passava no assistente e fazia o servidor recusar a entrada inteira.
  email: (v: string) => { const t = v.trim(); return t === '' || /^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-\.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9\-]*\.)+[A-Z]{2,}$/i.test(t) },
  year: (v: string) => { const y = Number(v); return !v || (y >= 1950 && y <= new Date().getFullYear() + 1) },
  km: (v: string) => { const k = Number(v); return k >= 0 && k < 2_000_000 },
}


function Reception({ onDone, onBack, resumeDraftId, leadPrefill, onStartPPI }: { onDone: () => void; onBack: () => void; resumeDraftId?: string; leadPrefill?: any; onStartPPI?: (joId: string) => void }) {
  const tenant = useSession(s => s.tenant)
  const dono = useSession(s => s.can)('pricing:manage')      // o dono não leva com os avisos nem com as travas feitas para a equipa (v123)
  const [step, setStep] = useState(0)
  // O modo de entrada decide-se DEPOIS dos serviços (não à partida):
  //  - se algum serviço escolhido não permite rápida → obrigatoriamente completa
  //  - se todos permitem → o Yury escolhe (rápida ou completa, o lado seguro)
  // 'quick' é o modo efectivo; null = ainda não decidido.
  const [entryMode, setEntryMode] = useState<'quick' | 'full' | null>(null)
  const quick = entryMode === 'quick'
  const STEPS = quick ? [0, 1, 2, 6] : [0, 1, 2, 3, 4, 5, 6]
  const goNext = () => {
    // (v125) O que ficou escrito no campo do relato sem tocar em «+» entra na mesma: desde que o relato é
    // opcional (v123), perdia-se sem aviso ao avançar.
    if (step === 2 && intentInput.trim()) addIntention(intentInput)
    const i = STEPS.indexOf(step); if (i < STEPS.length - 1) setStep(STEPS[i + 1])
  }
  const goBack = () => { const i = STEPS.indexOf(step); if (i > 0) setStep(STEPS[i - 1]) }
  const [units, setUnits] = useState<any[]>([])
  const [terms, setTerms] = useState<any>(null)
  const [gps, setGps] = useState<{ lat: number; lng: number } | null>(null)
  const [draftId, setDraftId] = useState<string | null>(resumeDraftId || null)
  const [draftLoadError, setDraftLoadError] = useState<string | null>(null)
  const [savingDraft, setSavingDraft] = useState(false)
  const [bookingDate, setBookingDate] = useState('')     // marcação do cliente (opcional)

  const [custSearch, setCustSearch] = useState('')
  const [custResults, setCustResults] = useState<any[]>([])
  const [searching, setSearching] = useState(false)
  const [existingCust, setExistingCust] = useState<any>(null)
  const [newCust, setNewCust] = useState(false)
  const [custName, setCustName] = useState(''); const [custPhone, setCustPhone] = useState('')
  const [custEmail, setCustEmail] = useState('')

  const [custVehicles, setCustVehicles] = useState<any[]>([])
  const [existingVeh, setExistingVeh] = useState<any>(null)
  const [newVeh, setNewVeh] = useState(false)
  const [plate, setPlate] = useState(''); const [brand, setBrand] = useState('')
  const [model, setModel] = useState(''); const [vyear, setVyear] = useState('')
  const [vin, setVin] = useState('')                                        // identidade permanente do carro
  const [isNonRunner, setIsNonRunner] = useState(false)                     // entrou sem funcionar
  const [entryPending, setEntryPending] = useState(false)                   // KM e painel ficam para depois
  const [erroFinal, setErroFinal] = useState<{ joId: string; numero: string; msg: string } | null>(null)
  // (v125) o servidor não aceitou os dados desta entrada (não foi a rede): o que disse, e a entrada tal como foi enviada
  const [recusa, setRecusa] = useState<{ msg: string; campos: string[] | null; payload: any } | null>(null)
  const [pendingReason, setPendingReason] = useState('')                    // porquê — escrito à mão, de propósito
  const [nonRunnerTerms, setNonRunnerTerms] = useState<any>(null)           // texto dos T&C do non-runner
  const [nonRunnerAccepted, setNonRunnerAccepted] = useState(false)

  const [intentions, setIntentions] = useState<string[]>([])   // intenções múltiplas do cliente
  const [intentInput, setIntentInput] = useState('')
  const [svcDesc, setSvcDesc] = useState('')
  const [unitId, setUnitId] = useState('')
  const [serviceTypes, setServiceTypes] = useState<any[]>([])      // catálogo de tipos da oficina
  const [chosenServices, setChosenServices] = useState<any[]>([])  // serviços escolhidos p/ este carro
  const [accompSug, setAccompSug] = useState<Record<string, any[]>>({})   // typeId -> acompanhamentos sugeridos
  const [accompOn, setAccompOn] = useState<Record<string, boolean>>({})   // "typeId:label" -> aceite?
  // Rápida só é possível se TODOS os serviços a permitirem. Basta um
  // que não permita para o carro ir obrigatoriamente por completa.
  // (v123) O dono escolhe sempre: a entrada completa obrigatória é uma regra para a equipa.
  const podeRapida = chosenServices.length > 0 && (dono || chosenServices.every(x => x.allowsQuickEntry))
  const obrigaCompleta = !dono && chosenServices.length > 0 && chosenServices.some(x => !x.allowsQuickEntry)
  // Serviços directos (v123): se o carro vem só para serviços que não passam pelo diagnóstico, vai da entrada
  // direito ao orçamento. Vê-se pelo catálogo, para valer também num rascunho retomado.
  // um serviço sugerido que fica assinalado entra no carro sem tipo: com ele, o carro já passa pelo diagnóstico (v125)
  const temSugeridoAceite = chosenServices.some(cs => (accompSug[cs.serviceTypeId] || []).some((it: any) => it.kind === 'service' && accompOn[`${cs.serviceTypeId}:${it.label}`]))
  const todosDirectos = chosenServices.length > 0 && !temSugeridoAceite && chosenServices.every(x => !!serviceTypes.find(t => t.id === x.serviceTypeId)?.skips_diagnosis)
  // Se os serviços obrigam a completa, fixa o modo em 'full'. Se a escolha
  // deixa de fazer sentido (sem serviços), limpa para reescolher.
  useEffect(() => {
    if (obrigaCompleta && entryMode !== 'full') setEntryMode('full')
    // o dono pode sempre escolher; vem já como a equipa a faria, para não ser mais uma pergunta
    if (dono && entryMode === null && chosenServices.some(x => !x.allowsQuickEntry)) setEntryMode('full')
    if (chosenServices.length === 0 && entryMode) setEntryMode(null)
  }, [obrigaCompleta, chosenServices.length])
  const [presence, setPresence] = useState<'waits' | 'leaves' | null>(null)  // decidido à entrada
  const [presenceTouched, setPresenceTouched] = useState(false)   // o Yury já mexeu à mão?

  const [km, setKm] = useState(''); const [fuel, setFuel] = useState(2)
  const [checklist, setChecklist] = useState<Record<string, boolean>>({})
  const [valuables, setValuables] = useState('')
  const [batteryRef, setBatteryRef] = useState('')                           // referência da bateria
  const [systemsCheck, setSystemsCheck] = useState<Record<string, string>>({})  // sistema → ok/fail/untested
  const [wantsOldParts, setWantsOldParts] = useState<boolean | null>(null)   // quer as peças antigas
  const [docsStatus, setDocsStatus] = useState<'kept' | 'client' | 'none' | null>(null)   // documentos do carro
  const [showDiagNotice, setShowDiagNotice] = useState(false)                // pop-up do dever de diagnóstico
  const [remapAccepted, setRemapAccepted] = useState(false)                  // cliente aceitou o aviso de remap/dyno
  const [signerIsOwner, setSignerIsOwner] = useState(true)                   // quem assina é o dono?
  const [signerName, setSignerName] = useState('')                          // nome de quem entregou (se não é o dono)
  const [biNumber, setBiNumber] = useState('')                              // nº do BI de quem assina
  const [biKnown, setBiKnown] = useState<null | { name: string }>(null)     // já temos este BI na base?
  const [biChecking, setBiChecking] = useState(false)

  const [damages, setDamages] = useState<Damage[]>([])
  const [dmgGroup, setDmgGroup] = useState(0)

  const [photos, setPhotos] = useState<Record<string, Blob>>({})          // por enviar (novas ou substituídas)
  const [serverPhotos, setServerPhotos] = useState<Record<string, { id: string; url: string }>>({})  // já no servidor
  const [idDoc, setIdDoc] = useState<Blob | null>(null)   // foto do documento de identificação

  const [handedOff, setHandedOff] = useState(false)       // colaborador entregou o tablet ao cliente
  const [reviewed, setReviewed] = useState(false)         // cliente reviu o resumo
  const [tc, setTc] = useState([false, false, false])
  const [garOk, setGarOk] = useState(false)               // cliente tomou conhecimento da garantia (se a oficina a indica)
  const [sigData, setSigData] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)  // barra de envio
  const [compsize, setCompsize] = useState<{ before: number; after: number } | null>(null)  // diagnóstico de compressão
  const [result, setResult] = useState<{ number: string; offline: boolean; joId?: string; draft?: boolean; hasPpi?: boolean; recusada?: string; erroDoServidor?: string } | null>(null)

  const fileRef = useRef<HTMLInputElement>(null)
  const pendingZone = useRef<string>('')

  useEffect(() => {
    api('/api/v1/business-units').then(r => { setUnits(r.data); if (r.data[0]) setUnitId(r.data[0].id) }).catch(() => {})
    api('/api/v1/terms/active').then(setTerms).catch(() => {})
    api('/api/v1/service-types').then(r => setServiceTypes(r.data || [])).catch(() => {})
    api('/api/v1/terms/non_runner').then(setNonRunnerTerms).catch(() => {})
    // Pop-up do dever de diagnóstico (se ligado) — só numa entrada nova, não ao retomar rascunho
    if (!resumeDraftId) {
      if (!quick && !dono) api("/api/v1/reception-config").then(r => { if (r.diagnosisNoticeOn) setShowDiagNotice(true) }).catch(() => {})
    }
    navigator.geolocation?.getCurrentPosition(
      p => setGps({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => {}, { enableHighAccuracy: true, timeout: 8000 })
  }, [])

  // Retomar rascunho: carrega e preenche os campos
  useEffect(() => {
    if (!resumeDraftId) return
    api(`/api/v1/receptions/${resumeDraftId}/draft`).then(({ data: d, photos: ps, servicos }) => {
      if (servicos?.length) setChosenServices(servicos.map((sv: any) => ({
        serviceTypeId: sv.service_type_id, typeName: sv.type_name, notes: sv.notes || undefined,
      })))
      // Fotos já enviadas neste rascunho — não se voltam a tirar nem a enviar.
      const jaLa: Record<string, { id: string; url: string }> = {}
      for (const p of (ps || [])) if (p.url) jaLa[p.zone] = { id: p.id, url: p.url }
      setServerPhotos(jaLa)
      setExistingCust({ id: d.customer_id, full_name: d.customer_name, phone: d.customer_phone })
      // Carregar as viaturas do cliente — senão o passo da viatura fica vazio
      // e a viatura do rascunho não aparece (parece um registo novo).
      if (d.customer_id) {
        api(`/api/v1/customers/${d.customer_id}/vehicles`).then(r => setCustVehicles(r.data || [])).catch(() => {})
      }
      setExistingVeh({ id: d.vehicle_id, plate: d.plate, brand: d.brand, model: d.model, year: d.year })
      setKm(d.km_entry != null ? String(d.km_entry) : '')
      setFuel(d.fuel_level ?? 2)
      setIsNonRunner(!!d.is_non_runner)
      if (d.client_presence) { setPresence(d.client_presence); setPresenceTouched(true) }
      if (d.entry_type === 'quick' || d.entry_type === 'full') setEntryMode(d.entry_type)
      if (d.entry_pending_reason) { setEntryPending(true); setPendingReason(d.entry_pending_reason) }
      setValuables(d.declared_valuables || '')
      setChecklist(typeof d.checklist === 'string' ? JSON.parse(d.checklist) : (d.checklist || {}))
      setBatteryRef(d.battery_reference || '')
      setSystemsCheck(typeof d.systems_check === 'string' ? JSON.parse(d.systems_check) : (d.systems_check || {}))
      if (d.wants_old_parts != null) setWantsOldParts(d.wants_old_parts)
      if (d.docs_status) setDocsStatus(d.docs_status)
      const dz = typeof d.damage_zones === 'string' ? JSON.parse(d.damage_zones) : (d.damage_zones || [])
      setDamages(dz.map((x: any) => ({ ...x, photo: null })))
      const ints = typeof d.intentions === 'string' ? JSON.parse(d.intentions) : (d.intentions || [])
      setIntentions(ints)
      setSvcDesc(d.service_description || '')
      if (d.booking_date) setBookingDate(String(d.booking_date).slice(0, 16))
    }).catch((e: any) => {
      // Não cair para uma entrada em branco em silêncio: se o rascunho não
      // carrega, o Yury tem de saber, senão parece uma entrada nova e ele
      // recomeça do zero (e cria um duplicado).
      setDraftLoadError(e?.message || 'Não foi possível carregar este rascunho. Verifica a ligação e tenta outra vez.')
    })
  }, [resumeDraftId])

  // Pré-preencher a partir de uma marcação rápida (o Yury escolheu continuar).
  useEffect(() => {
    if (!leadPrefill) return
    if (leadPrefill.customer_name) setCustName(leadPrefill.customer_name)
    if (leadPrefill.customer_phone) setCustPhone(leadPrefill.customer_phone)
    if (leadPrefill.make) setBrand(leadPrefill.make)
    if (leadPrefill.model) setModel(leadPrefill.model)
    if (leadPrefill.plate) setPlate(leadPrefill.plate)
    // procura logo o cliente (pode já cá ter vindo): pelo contacto, senão pelo nome
    const q = (leadPrefill.customer_phone || leadPrefill.customer_name || '').trim()
    if (q.length >= 2) setCustSearch(q)
    if (leadPrefill.note) setSvcDesc(leadPrefill.note)
    if (leadPrefill.booking_date) setBookingDate(String(leadPrefill.booking_date).slice(0, 16))
    // o modo escolhido no LeadsList
    if (leadPrefill.mode === 'quick') setEntryMode('quick')
    else if (leadPrefill.mode === 'full') setEntryMode('full')
  }, [leadPrefill])

  // Guardar rascunho (precisa de cliente + viatura)
  const canSaveDraft = (!!existingCust || (newCust && custName.trim().length >= 2 && V.phone(custPhone)))
    && (!!existingVeh || V.plate(plate))
  // A unidade da oficina carrega-se ao abrir o assistente. Se esse pedido falhou (rede fraca), volta a pedir-se na
  // hora de enviar; se ainda assim não vier, vai sem ela e o servidor resolve quando a oficina só tem uma (v125).
  // Antes seguia vazia e o servidor recusava a entrada inteira.
  const unidadeActual = async (): Promise<string | undefined> => {
    if (unitId) return unitId
    try { const r = await api('/api/v1/business-units'); const u = r.data?.[0]?.id; if (u) { setUnits(r.data); setUnitId(u); return u } } catch {}
    return undefined
  }

  const saveDraft = async () => {
    setSavingDraft(true)
    const payload: any = {
      draftId: draftId || undefined,
      businessUnitId: await unidadeActual(),
      customer: existingCust ? { id: existingCust.id } : { fullName: custName, phone: custPhone, email: custEmail.trim() || undefined },
      vehicle: existingVeh ? { id: existingVeh.id, plate: existingVeh.plate }
        : { plate: plate.toUpperCase(), brand, model, year: vyear ? parseInt(vyear, 10) : undefined, vin: vin.trim() || undefined },
      kmEntry: km ? parseInt(km, 10) : undefined, fuelLevel: fuel,
      declaredValuables: valuables || undefined,
      checklist, damageZones: damages.map(d => ({ id: d.id, area: d.area, note: d.note })),
      batteryReference: batteryRef || undefined, systemsCheck,
      wantsOldParts: wantsOldParts ?? undefined, docsStatus: docsStatus ?? undefined,
      isNonRunner,
      clientPresence: presence || undefined,
      entryType: quick ? 'quick' : 'full',
      entryPendingReason: entryPending ? pendingReason.trim() : undefined,
      intentions: relatosActuais(),      // só o que o cliente disse: o nome do serviço já não entra aqui (virava queixa no diagnóstico) (v123)
      services: expandirServicos(), serviceDescription: svcDesc || undefined,
      bookingDate: bookingDate || undefined,
    }
    try {
      const r = await api('/api/v1/receptions/draft', { method: 'POST', body: JSON.stringify(payload) })
      setDraftId(r.id)

      // Enviar as fotos que ainda não subiram. Sem isto, as fotos vivem só na
      // memória do telemóvel e perdem-se ao sair do ecrã — o trabalho todo.
      // Só sobem as novas: as que já lá estão não se reenviam.
      const porEnviar = Object.entries(photos)
      const dmgPorEnviar = damages.filter(d => d.photo)
      const total = porEnviar.length + dmgPorEnviar.length
      if (total > 0) {
        let done = 0
        setProgress({ done: 0, total })
        const subidas: Record<string, { id: string; url: string }> = {}
        for (const [zone, blob] of porEnviar) {
          const img = await compressImage(blob)
          await uploadPhoto(r.id, zone, img, { isRequired: true })
          subidas[zone] = { id: '', url: URL.createObjectURL(img) }
          setProgress({ done: ++done, total })
        }
        for (const d of dmgPorEnviar) {
          const img = await compressImage(d.photo!)
          await uploadPhoto(r.id, `damage-${d.id}`, img)
          subidas[`damage-${d.id}`] = { id: '', url: URL.createObjectURL(img) }
          setProgress({ done: ++done, total })
        }
        // O que subiu deixa de estar "por enviar" — nem no finalizar, nem
        // no próximo guardar. Uma foto sobe uma vez.
        setServerPhotos(sp => ({ ...sp, ...subidas }))
        setPhotos({})
        setDamages(ds => ds.map(d => d.photo ? { ...d, photo: null } : d))
        setProgress(null)
      }
      setResult({ number: r.number, offline: false, draft: true })
    } catch (e: any) {
      setProgress(null)
      alert(e?.message || 'Não foi possível guardar o rascunho.')
    }
    finally { setSavingDraft(false) }
  }


  useEffect(() => {
    if (existingCust || newCust) return
    const q = custSearch.trim()
    if (q.length < 2) { setCustResults([]); return }
    setSearching(true)
    const t = setTimeout(async () => {
      try { const r = await api(`/api/v1/customers/search?q=${encodeURIComponent(q)}`); setCustResults(r.data) }
      catch { setCustResults([]) } finally { setSearching(false) }
    }, 300)
    return () => clearTimeout(t)
  }, [custSearch, existingCust, newCust])

  const pickCustomer = async (c: any) => {
    setExistingCust(c); setCustResults([]); setCustSearch('')
    try { const r = await api(`/api/v1/customers/${c.id}/vehicles`); setCustVehicles(r.data) }
    catch { setCustVehicles([]) }
  }

  const takePhoto = (zone: string) => { pendingZone.current = zone; fileRef.current?.click() }
  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; if (!f) return
    const z = pendingZone.current
    if (z.startsWith('__dmg__')) {
      const id = z.replace('__dmg__', '')
      setDamages(ds => ds.map(d => d.id === id ? { ...d, photo: f } : d))
    }
    else if (z === '__iddoc__') setIdDoc(f)
    else setPhotos(p => ({ ...p, [z]: f }))   // zonas 360° e painel juntos
    e.target.value = ''
  }

  const toggleService = (t: any) => {
    const ehPPI = /ppi/i.test(t.name)
    // Ao escolher (não PPI), buscar os acompanhamentos sugeridos.
    if (!ehPPI && !accompSug[t.id]) {
      api(`/api/v1/service-types/${t.id}/accompaniments`)
        .then(r => {
          const items = r.data || []
          if (items.length) {
            setAccompSug(s => ({ ...s, [t.id]: items }))
            // por defeito, vêm marcados os que auto_suggest
            setAccompOn(o => { const n = { ...o }; items.forEach((it: any) => { if (it.auto_suggest) n[`${t.id}:${it.label}`] = true }); return n })
          }
        }).catch(() => {})
    }
    setChosenServices(cur => {
      const ja = cur.find(x => x.serviceTypeId === t.id)
      if (ja) {
        // desmarcar
        const novo = cur.filter(x => x.serviceTypeId !== t.id)
        if (!presenceTouched) setPresence(novo.some(x => x.clientPresence === 'leaves') ? 'leaves' : novo.length ? 'waits' : null)
        return novo
      }
      // PPI é serviço único: escolher um PPI limpa o resto, e escolher outro
      // serviço quando há um PPI substitui-o. Não se combina inspeção de
      // compra com reparações — o que o PPI revelar vira uma OS depois.
      const jaTemPPI = cur.some(x => /ppi/i.test(x.typeName))
      let novo
      if (ehPPI) novo = [{ serviceTypeId: t.id, typeName: t.name, clientPresence: t.client_presence, allowsQuickEntry: t.allows_quick_entry }]
      else if (jaTemPPI) novo = [{ serviceTypeId: t.id, typeName: t.name, clientPresence: t.client_presence, allowsQuickEntry: t.allows_quick_entry }]
      else novo = [...cur, { serviceTypeId: t.id, typeName: t.name, clientPresence: t.client_presence, allowsQuickEntry: t.allows_quick_entry }]
      if (!presenceTouched) setPresence(novo.some(x => x.clientPresence === 'leaves') ? 'leaves' : novo.length ? 'waits' : null)
      return novo
    })
  }

  // Expande os serviços escolhidos com os acompanhamentos aceites:
  // os do tipo "serviço" viram serviços próprios; materiais e
  // consumíveis aceites vão como nota no serviço-mãe (entram no
  // orçamento na Fase 5).
  const expandirServicos = () => {
    const base = chosenServices.map(({ serviceTypeId, typeName, notes }) => ({ serviceTypeId, typeName, notes }))
    const extraServicos: any[] = []
    for (const cs of chosenServices) {
      const sug = accompSug[cs.serviceTypeId] || []
      const matNotes: string[] = []
      for (const it of sug) {
        if (!accompOn[`${cs.serviceTypeId}:${it.label}`]) continue
        if (it.kind === 'service') extraServicos.push({ serviceTypeId: null, typeName: it.label, notes: `(de ${cs.typeName})` })
        else matNotes.push(it.label + (it.default_qty ? ` ${it.default_qty}${it.unit ? it.unit : ''}` : ''))
      }
      if (matNotes.length) {
        const alvo = base.find(b => b.typeName === cs.typeName)
        if (alvo) alvo.notes = [alvo.notes, 'Inclui: ' + matNotes.join(', ')].filter(Boolean).join(' · ')
      }
    }
    return [...base, ...extraServicos]
  }

  // O relato como vai para o servidor: o que foi acrescentado, mais o que ainda estiver escrito no campo (v125).
  const relatosActuais = () => { const p = intentInput.trim(); return p && !intentions.includes(p) ? [...intentions, p] : intentions }
  const removeIntention = (v: string) => setIntentions(xs => xs.filter(x => x !== v))
  const addIntention = (v: string) => {
    const t = v.trim()
    if (t && !intentions.includes(t)) setIntentions(xs => [...xs, t])
    setIntentInput('')
  }

  const addDamage = (area: string) =>
    setDamages(ds => [...ds, { id: crypto.randomUUID().slice(0, 8), area, note: '', photo: null }])
  const removeDamage = (id: string) => setDamages(ds => ds.filter(d => d.id !== id))
  const setDmgNote = (id: string, note: string) =>
    setDamages(ds => ds.map(d => d.id === id ? { ...d, note } : d))

  // Uma zona conta como feita se tem foto nova por enviar OU já enviada.
  const hasShot = (k: string) => !!photos[k] || !!serverPhotos[k]
  const shotUrl = (k: string) => photos[k] ? URL.createObjectURL(photos[k]) : (serverPhotos[k]?.url || null)
  const reqCount = REQ_ZONES.filter(z => hasShot(z.key)).length
  const wheelCount = WHEEL_ZONES.filter(z => hasShot(z.key)).length
  const batteryCount = hasShot(BATTERY_ZONE.key) ? 1 : 0
  const dashCount = DASH_ZONES.filter(z => hasShot(z.key)).length
  const totalReq = reqCount + wheelCount + batteryCount + dashCount
  const allTc = tc.every(Boolean)
  // Detecta se o serviço envolve remap ou dyno (para o aviso específico)
  // Rede de segurança: detecção por palavras-chave é frágil (um termo que não
  // esteja aqui escapa ao aviso). Solução definitiva = tipo de serviço explícito
  // e configurável por oficina. Até lá, alargámos a lista.
  // Já não se adivinha por palavras: o tipo é escolhido. Um serviço cujo
  // nome sugira remap/dyno/unichip liga o aviso e os T&C próprios.
  const isRemapDyno = chosenServices.some(sv => /remap|reprogram|dyno|tune|stage|unichip|chip|ecu|centralina|pops|bangs|launch|adblue|dpf|egr/i.test(sv.typeName || ''))

  const canNext = (): boolean => {
    switch (step) {
      case 0: return !!existingCust || (newCust && custName.trim().length >= 2 && V.phone(custPhone) && V.email(custEmail))
      case 1: return !!existingVeh || (V.plate(plate) && V.year(vyear))  // ano opcional (V.year aceita vazio)
      // (v123) o que o cliente relatou deixou de ser obrigatório: o serviço escolhido já diz ao que o carro vem
      case 2: return chosenServices.length >= 1 && !!presence && entryMode !== null && (quick ? V.km(km) : true)
      case 3: return valuables.trim().length > 0 && (entryPending ? pendingReason.trim().length >= 3 : V.km(km)) && wantsOldParts !== null && docsStatus !== null
      case 4: return true                       // danos são opcionais
      case 5: {
        // Com a entrada pendente, dispensam-se só as 3 do painel (exigem ignição).
        // Exterior, rodas e bateria continuam obrigatórios: são a defesa contra
        // "faltava-me uma peça", e essas tiram-se com o carro morto.
        const exigidas = entryPending ? REQ_TOTAL - DASH_ZONES.length : REQ_TOTAL
        const tiradas = entryPending ? reqCount + wheelCount + batteryCount : totalReq
        return tiradas >= exigidas && batteryRef.trim().length > 0
      }
      case 6: {
        if (!allTc || !sigData) return false
        if (terms?.warranty?.laborDays && !garOk) return false
        if (isRemapDyno && !remapAccepted) return false
        if (isNonRunner && !nonRunnerAccepted) return false
        if (!signerIsOwner && signerName.trim().length < 2) return false
        // identidade: precisa se é portador, ou se é dono mas cliente novo
        const needsId = !signerIsOwner || (newCust && !existingCust)
        if (needsId) {
          if (biNumber.trim().length < 4) return false
          // ou já temos o BI na base, ou temos foto nova
          if (!biKnown && !idDoc) return false
        }
        return true
      }
      default: return true
    }
  }

  // Guarda a entrada neste aparelho, com as fotos. recusa: quando foi o servidor a não aceitar os dados.
  const guardarNoAparelho = async (payload: any, recusa?: { erro: string; campos?: string[] | null }, erroDoServidor?: string) => {
    const offlineId = await offline.enqueueReception(payload, recusa)
    // As fotos guardam-se já reduzidas, como no envio directo (v125): iam inteiras, e 14 fotos do telemóvel são
    // dezenas de megas para subir depois em dados móveis.
    for (const z of ALL_ZONES)
      if (photos[z.key]) await offline.savePhotoBlob(offlineId, z.key, await compressImage(photos[z.key]), { isRequired: true, latitude: gps?.lat, longitude: gps?.lng })
    for (const d of damages)
      if (d.photo) await offline.savePhotoBlob(offlineId, `damage-${d.id}`, await compressImage(d.photo), {})
    if (idDoc) await offline.savePhotoBlob(offlineId, 'id-document', await compressImage(idDoc), {})
    setProgress(null)
    setResult(recusa ? { number: 'Guardada, mas não subiu', offline: true, recusada: recusa.erro }
      : erroDoServidor ? { number: 'Guardada neste aparelho', offline: true, erroDoServidor }
      : { number: 'Pendente (offline)', offline: true })
  }

  const submit = async () => {
    setBusy(true)
    let payload: any = {
      // Um identificador desta entrada, igual no envio directo e na fila do aparelho: se o servidor a criar e a
      // resposta se perder pelo caminho, a tentativa seguinte recebe o mesmo carro em vez de criar outro (v125).
      offlineId: crypto.randomUUID(),
      draftId: draftId || undefined,
      businessUnitId: await unidadeActual(), source: 'walkin',
      customer: existingCust ? { id: existingCust.id }
        : { fullName: custName, phone: custPhone, email: custEmail.trim() || undefined },
      vehicle: existingVeh ? { id: existingVeh.id, plate: existingVeh.plate }
        : { plate: plate.toUpperCase(), brand, model, year: vyear ? parseInt(vyear, 10) : undefined, vin: vin.trim() || undefined },
      kmEntry: km ? parseInt(km, 10) : undefined, fuelLevel: fuel,
      declaredValuables: valuables || 'Nenhum objecto declarado',
      checklist,
      damageZones: damages.map(d => ({ id: d.id, area: d.area, note: d.note })),
      batteryReference: batteryRef || undefined, systemsCheck,
      wantsOldParts: wantsOldParts ?? undefined, docsStatus: docsStatus ?? undefined,
      isNonRunner,
      clientPresence: presence || undefined,
      entryType: quick ? 'quick' : 'full',
      entryPendingReason: entryPending ? pendingReason.trim() : undefined,
      intentions: relatosActuais(),      // só o que o cliente disse: o nome do serviço já não entra aqui (virava queixa no diagnóstico) (v123)
      services: expandirServicos(), serviceDescription: svcDesc || undefined,
      bookingDate: bookingDate || undefined,
      termsVersion: terms?.version || '1.0',
      termsAcceptedAt: new Date().toISOString(),
    }
    const allReq = ALL_ZONES   // as 14 obrigatórias
    // Só sobem as que ainda não estão no servidor. Um rascunho retomado já
    // tem as suas lá — reenviá-las seria pagar duas vezes a mesma factura em 3G.
    const reqPhotos = allReq.filter(z => photos[z.key])
    const damagePhotos = damages.filter(d => d.photo)
    const totalUploads = reqPhotos.length + damagePhotos.length + (idDoc ? 1 : 0)
    let joCriada: any = null
    try {
      if (!navigator.onLine) throw new Error('OFFLINE')
      let jo: any
      try { jo = await api('/api/v1/receptions', { method: 'POST', body: JSON.stringify(payload) }) }
      catch (e1: any) {
        // (v125) Um servidor anterior ao v123 exige o relato do cliente, que esta aplicação deixa em branco quando
        // o carro vem só para um serviço. Acontece enquanto o servidor não actualiza (o frontend e o backend
        // sobem em sítios diferentes). Repete-se uma vez com o nome dos serviços no lugar do relato, como antes.
        if (e1?.status === 400 && semRelato(payload) && recusaPorRelato(camposRecusados(e1), e1?.message)) {
          payload = comRelatoDosServicos(payload)
          jo = await api('/api/v1/receptions', { method: 'POST', body: JSON.stringify(payload) })
        } else throw e1
      }
      joCriada = jo                       // a partir daqui já existe no servidor
      let done = 0
      let totalBefore = 0, totalAfter = 0
      setProgress({ done: 0, total: totalUploads })
      for (const z of reqPhotos) {
        const img = await compressImage(photos[z.key])
        totalBefore += photos[z.key].size; totalAfter += img.size
        setCompsize({ before: totalBefore, after: totalAfter })
        await uploadPhoto(jo.id, z.key, img, { isRequired: true, latitude: gps?.lat, longitude: gps?.lng })
        setProgress({ done: ++done, total: totalUploads })
      }
      for (const d of damagePhotos) {
        const img = await compressImage(d.photo!)
        await uploadPhoto(jo.id, `damage-${d.id}`, img, { latitude: gps?.lat, longitude: gps?.lng })
        setProgress({ done: ++done, total: totalUploads })
      }
      if (idDoc) {
        const img = await compressImage(idDoc)
        const b64 = await blobToBase64(img)
        await api(`/api/v1/receptions/${jo.id}/id-document`, {
          method: 'POST', body: JSON.stringify({
            imageBase64: b64,
            biNumber: biNumber.trim() || undefined,
            fullName: (signerIsOwner ? custName : signerName).trim() || undefined,
          }),
        })
        setProgress({ done: ++done, total: totalUploads })
      }
      if (sigData) await api(`/api/v1/receptions/${jo.id}/sign`, {
        method: 'POST', body: JSON.stringify({
          signatureBase64: sigData.split(',')[1],
          signerIsOwner, signerName: signerIsOwner ? undefined : (signerName || undefined),
          signerBiNumber: biNumber || undefined,
        }),
      })
      setProgress(null)
      // Se esta recepção veio de uma marcação rápida, marca-a como tratada.
      if (leadPrefill?.id) { try { await api(`/api/v1/bookings/leads/${leadPrefill.id}/done`, { method: 'POST' }) } catch {} }
      setResult({ number: jo.number, offline: false, joId: jo.id, hasPpi: chosenServices.some(x => /ppi/i.test(x.typeName)) })
    } catch (e: any) {
      // A fila offline só serve para o que NUNCA chegou ao servidor. Se a JO
      // já foi criada, enfileirá-la outra vez criaria uma segunda entrada do
      // mesmo carro — e dizer "guardada offline" seria mentira: metade está lá.
      if (joCriada) {
        setProgress(null)
        setErroFinal({
          joId: joCriada.id, numero: joCriada.number,
          msg: e?.message || 'A ligação falhou a meio do envio.',
        })
        return
      }
      // (v125) Recusada pelo servidor não é o mesmo que sem rede. Antes ia tudo para a fila como «offline»: a pessoa
      // ficava a pensar que a entrada subia sozinha, e ela nunca subia. Agora diz-se o que o servidor não aceitou,
      // para se corrigir ali mesmo; quem não conseguir corrigir pode guardá-la no aparelho, com o motivo.
      if (eRecusa(e?.status)) {
        setProgress(null)
        setRecusa({ msg: textoDaRecusa(e, payload), campos: camposRecusados(e), payload })
        return
      }
      // Sem resposta nenhuma = sem rede. Com resposta de erro (500, 502…) o servidor está lá mas falhou: guarda-se
      // na mesma e a aplicação volta a tentar, mas não se diz que foi falta de rede.
      await guardarNoAparelho(payload, undefined, e?.status ? `${e?.message && e.message !== 'Erro' ? e.message : 'erro'} (${e.status})` : undefined)
    } finally { setBusy(false) }
  }

  if (draftLoadError) return (
    <main className="reception">
      <div className="rec-top" style={{ marginBottom: 16 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Voltar</button>
        <h2 style={{ margin: 0, fontSize: 18 }}>Rascunho</h2><span />
      </div>
      <div className="pending-box">
        <div className="pending-head" style={{ color: 'var(--danger)' }}><i className="ti ti-alert-triangle" aria-hidden="true"></i> Não foi possível abrir o rascunho</div>
        <p>{draftLoadError}</p>
        <p><strong>Não recomeces a entrada por aqui</strong> — o rascunho não se perdeu, está guardado. Volta à lista e tenta abri-lo outra vez daqui a um momento.</p>
      </div>
      <button className="btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 16 }} onClick={onBack}>
        Voltar à lista
      </button>
    </main>
  )

  if (erroFinal) return (
    <main className="reception">
      <div className="success-box">
        <div className="success-ic" style={{ background: 'var(--danger-bg)', color: 'var(--danger)' }}>
          <i className="ti ti-alert-triangle" aria-hidden="true"></i>
        </div>
        <div className="success-number">{erroFinal.numero}</div>
        <p><strong>A entrada foi criada, mas o envio falhou a meio.</strong></p>
        <p style={{ marginTop: 8 }}>{erroFinal.msg}</p>
        <p style={{ marginTop: 8 }}>
          Parte das fotos já está no servidor. Abre esta entrada na lista de recepções
          e usa <strong>“Completar entrada”</strong> para acrescentar o que faltou.
          Não voltes a lançar o carro — ficarias com duas entradas do mesmo.
        </p>
        <div className="success-actions">
          <button className="btn-primary" style={{ justifyContent: 'center' }} onClick={onDone}>Ver recepções</button>
        </div>
      </div>
    </main>
  )

  if (recusa && !result) {
    // a que passo voltar para corrigir o primeiro campo que o servidor apontou
    const PASSO_DO_CAMPO: Record<string, number> = { customer: 0, vehicle: 1, services: 2, intentions: 2, clientPresence: 2, entryType: 2, bookingDate: 2,
      kmEntry: quick ? 2 : 3, entryPendingReason: 3, fuelLevel: 3, declaredValuables: 3, checklist: 3, systemsCheck: 3, docsStatus: 3, wantsOldParts: 3,
      damageZones: 4, batteryReference: 5 }
    const alvo = (recusa.campos || []).map(c => PASSO_DO_CAMPO[c]).find(x => x != null && STEPS.includes(x))
    return (
      <main className="reception">
        <div className="success-box recusa-box">
          <div className="success-ic" style={{ background: 'var(--danger-bg)', color: 'var(--danger)' }}>
            <i className="ti ti-alert-triangle" aria-hidden="true"></i>
          </div>
          <div className="success-number">A entrada não subiu</div>
          <p><strong>O servidor não aceitou os dados.</strong> Não é falta de rede.</p>
          <p className="recusa-motivo" style={{ marginTop: 8 }}>{recusa.msg}</p>
          <p style={{ marginTop: 8 }}>Nada se perdeu: os dados e as fotos continuam aqui. Volta atrás, corrige e conclui outra vez.</p>
          <div className="success-actions">
            <button className="btn-primary recusa-corrigir" style={{ justifyContent: 'center' }} disabled={busy}
              onClick={() => { setRecusa(null); if (alvo != null) setStep(alvo) }}>
              <i className="ti ti-arrow-back-up" aria-hidden="true"></i> Voltar e corrigir
            </button>
            <button className="btn-ghost recusa-guardar" style={{ justifyContent: 'center' }} disabled={busy}
              onClick={async () => { setBusy(true); try { await guardarNoAparelho(recusa.payload, { erro: recusa.msg, campos: recusa.campos }) } finally { setBusy(false) } }}>
              Não consigo corrigir: guardar neste aparelho
            </button>
          </div>
        </div>
      </main>
    )
  }

  if (result) return (
    <main className="reception">
      <div className={`success-box ${result.recusada || result.erroDoServidor ? 'nao-subiu' : ''}`}>
        <div className="success-ic" style={result.recusada ? { background: 'var(--danger-bg)', color: 'var(--danger)' } : result.erroDoServidor ? { background: '#FEF9E7', color: '#B45309' } : undefined}><i className={`ti ${result.recusada ? 'ti-alert-triangle' : result.erroDoServidor ? 'ti-cloud-off' : result.draft ? 'ti-device-floppy' : 'ti-check'}`} aria-hidden="true"></i></div>
        <div className="success-number">{result.number}</div>
        <p>{result.draft
          ? 'Rascunho guardado. Podes continuar este lançamento mais tarde a partir da lista de recepções.'
          : result.recusada
          ? `Ficou guardada neste aparelho, com as fotos, mas o servidor não a aceitou: ${result.recusada} Não vai subir sozinha. Avisa o dono; está em «A sincronizar», no menu.`
          : result.erroDoServidor
          ? `O servidor respondeu com um erro: ${result.erroDoServidor}. A entrada e as fotos ficaram guardadas neste aparelho e a aplicação volta a tentar sozinha. Vê em «A sincronizar», no menu.`
          : result.offline
          ? 'Recepção guardada no tablet. Sincroniza automaticamente quando houver internet.'
          : 'Ordem de trabalho criada, fotos carregadas e documento assinado arquivado.'}</p>
        <div className="success-actions">
          {!result.offline && !result.draft && result.joId && result.hasPpi && onStartPPI && (
            <button className="btn-primary" style={{ justifyContent: 'center' }} onClick={() => result.joId && onStartPPI(result.joId)}>
              <i className="ti ti-clipboard-list" aria-hidden="true"></i> Iniciar inspeção PPI
            </button>
          )}
          {!result.offline && !result.draft && result.joId && (
            <button className={result.hasPpi ? 'btn-ghost' : 'btn-primary'} style={{ justifyContent: 'center' }}
              onClick={async () => {
                try { const r = await api(`/api/v1/receptions/${result.joId}/pdf`); if (r.url) window.open(r.url, '_blank') }
                catch { alert('Não foi possível abrir o PDF agora.') }
              }}>
              <i className="ti ti-printer" aria-hidden="true"></i> Imprimir documento
            </button>
          )}
          <button className={(result.offline || result.draft) ? 'btn-primary' : 'btn-ghost'} onClick={onDone} style={{ justifyContent: 'center' }}>Ver recepções</button>
        </div>
      </div>
    </main>
  )

  const steps = ['Cliente', 'Viatura', 'Intenção', 'Estado', 'Danos', 'Fotos', 'Assinatura']

  return (
    <main className="reception">
      <input ref={fileRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={onFile} />

      {showDiagNotice && (
        <div className="notice-overlay">
          <div className="notice-card">
            <div className="notice-ic"><i className="ti ti-stethoscope" aria-hidden="true"></i></div>
            <h2>Antes de começar</h2>
            <p>A nossa responsabilidade não termina na queixa do cliente. Verifica o básico e observa o carro com atenção — se notares falhas, ruídos ou comportamentos estranhos, regista-os. O cliente decide se quer ver, mas é nosso dever reportar.</p>
            <p><strong>O diagnóstico electrónico é obrigatório em todos os casos</strong>, com evidências fotográficas. É da tua responsabilidade.</p>
            <button className="btn-primary" style={{ justifyContent: 'center' }} onClick={() => setShowDiagNotice(false)}>Entendido, vou verificar</button>
          </div>
        </div>
      )}

      <div className="rec-top">
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Sair</button>
        <span className="rec-stepname">{step + 1} de {steps.length} · {steps[step]}</span>
        {canSaveDraft
          ? <button className="btn-ghost btn-sm" disabled={savingDraft} onClick={saveDraft} title="Guardar rascunho">
              <i className={`ti ${savingDraft ? 'ti-loader' : 'ti-device-floppy'}`} aria-hidden="true"></i> Rascunho
            </button>
          : (gps ? <span className="gps-ok"><i className="ti ti-map-pin" aria-hidden="true"></i> GPS</span> : <span />)}
      </div>
      <div className="rec-progress">
        {steps.map((_, i) => <div key={i} className={`rp-seg ${i < step ? 'done' : i === step ? 'cur' : ''}`} />)}
      </div>

      {leadPrefill && (
        <div className="marc-origem">
          <i className="ti ti-calendar-event" aria-hidden="true"></i>
          <div>
            <strong>Da marcação</strong>
            <span>{[leadPrefill.customer_name, leadPrefill.customer_phone, [leadPrefill.make, leadPrefill.model].filter(Boolean).join(' '), leadPrefill.plate].filter(Boolean).join(' · ') || 'Sem dados do cliente'}</span>
            {leadPrefill.note && <span>«{leadPrefill.note}»</span>}
          </div>
        </div>
      )}

      {/* 1 — CLIENTE */}
      {step === 0 && (
        <section>
          <h2>Cliente</h2>
          <p className="lead">Procura um cliente que já cá veio, ou regista um novo.</p>
          {!existingCust && !newCust && (
            <>
              <label className="fl">Pesquisar por nome ou telemóvel</label>
              <input autoFocus value={custSearch} onChange={e => setCustSearch(e.target.value)} placeholder="Escreve o nome ou número…" />
              {searching && <div className="hint">A procurar…</div>}
              {custResults.length > 0 && (
                <div className="cust-results">
                  {custResults.map(c => (
                    <button key={c.id} className="cust-row" onClick={() => pickCustomer(c)}>
                      <div className="cust-av">{c.full_name[0]}</div>
                      <div style={{ flex: 1, textAlign: 'left' }}>
                        <div className="cust-name">{c.full_name}</div>
                        <div className="cust-sub">{c.phone} · {c.visits} visita{c.visits === '1' ? '' : 's'}</div>
                      </div>
                      <span className="badge-recur">Recorrente</span>
                    </button>
                  ))}
                </div>
              )}
              {custSearch.trim().length >= 2 && !searching && custResults.length === 0 &&
                <div className="hint">Nenhum cliente encontrado.</div>}
              <button className="btn-outline" style={{ marginTop: 14, width: '100%' }} onClick={() => setNewCust(true)}>
                <i className="ti ti-plus" aria-hidden="true"></i> {leadPrefill && (leadPrefill.customer_name || leadPrefill.customer_phone) ? 'Novo cliente, com os dados da marcação' : 'Novo cliente'}
              </button>
            </>
          )}
          {existingCust && (
            <div className="picked">
              <div className="picked-head">
                <span className="badge-recur">Cliente recorrente</span>
                <button className="btn-ghost btn-sm" onClick={() => { setExistingCust(null); setCustVehicles([]); setExistingVeh(null) }}>Trocar</button>
              </div>
              <div className="picked-name">{existingCust.full_name}</div>
              <div className="picked-sub">{existingCust.phone}</div>
            </div>
          )}
          {newCust && (
            <>
              <div className="picked-head" style={{ marginBottom: 12 }}>
                <span className="badge-new">Novo cliente</span>
                <button className="btn-ghost btn-sm" onClick={() => setNewCust(false)}><i className="ti ti-arrow-left" aria-hidden="true"></i> Voltar</button>
              </div>
              <div className="grid2">
                <div><label className="fl">Nome completo <span className="req">*</span></label>
                  <input autoFocus value={custName} onChange={e => setCustName(e.target.value)} placeholder="Nome do cliente" /></div>
                <div><label className="fl">Telemóvel <span className="req">*</span></label>
                  <input type="tel" value={custPhone} onChange={e => setCustPhone(e.target.value)} placeholder="+258 84 000 0000" />
                  {custPhone.length >= 6 && !V.phone(custPhone) && <div className="field-warn">Número de telefone inválido.</div>}</div>
              </div>
              <div style={{ marginTop: 14 }}><label className="fl">Email (opcional)</label>
                <input type="email" value={custEmail} onChange={e => setCustEmail(e.target.value)} placeholder="email@exemplo.com" />
                {!V.email(custEmail) && <div className="field-warn">Email com formato inválido.</div>}</div>
            </>
          )}
          <div className="rec-nav"><span />
            <button className="btn-primary" disabled={!canNext()} onClick={goNext}>Próximo <i className="ti ti-arrow-right" aria-hidden="true"></i></button>
          </div>
        </section>
      )}

      {/* 2 — VIATURA */}
      {step === 1 && (
        <section>
          <h2>Viatura</h2>
          <p className="lead">{existingCust && custVehicles.length > 0 ? 'Escolhe um carro do cliente ou regista outro.' : 'Regista os dados da viatura.'}</p>
          {existingCust && custVehicles.length > 0 && !newVeh && (
            <>
              <div className="veh-list">
                {custVehicles.map(v => (
                  <button key={v.id} className={`veh-row ${existingVeh?.id === v.id ? 'on' : ''}`} onClick={() => setExistingVeh(v)}>
                    <span className="veh-plate">{v.plate}</span>
                    <div style={{ flex: 1, textAlign: 'left' }}>
                      <div className="veh-name">{v.brand} {v.model} {v.year ? `· ${v.year}` : ''}</div>
                      <div className="veh-sub">{v.last_delivered_at
                        ? `Saiu a ${dataPt(dataLocal(new Date(v.last_delivered_at)))}${v.warranty_until ? (garantiaEstado(v.warranty_until, v.warranty_km_until)?.activa ? ` · garantia até ${dataPt(v.warranty_until)}` : ` · garantia terminou a ${dataPt(v.warranty_until)}`) : ''}`
                        : v.last_visit ? 'Já cá esteve' : 'Sem histórico'}</div>
                    </div>
                    {existingVeh?.id === v.id && <span className="veh-check"><i className="ti ti-check" aria-hidden="true"></i></span>}
                  </button>
                ))}
              </div>
              {existingVeh?.warranty_until && garantiaEstado(existingVeh.warranty_until, existingVeh.warranty_km_until)?.activa && (
                <div className="gar-aviso" role="status">
                  <i className="ti ti-shield-check" aria-hidden="true"></i>
                  <div>
                    <strong>Este carro saiu daqui a {dataPt(dataLocal(new Date(existingVeh.last_delivered_at)))}{existingVeh.last_number ? ` (${existingVeh.last_number})` : ''}.</strong>
                    <p>{garantiaEstado(existingVeh.warranty_until, existingVeh.warranty_km_until)!.txt} Pergunta ao cliente se o que o traz tem a ver com esse trabalho e escreve-o na queixa.</p>
                  </div>
                </div>
              )}
              <button className="btn-outline" style={{ marginTop: 12, width: '100%' }} onClick={() => { setNewVeh(true); setExistingVeh(null) }}>
                <i className="ti ti-plus" aria-hidden="true"></i> Outro carro
              </button>
            </>
          )}
          {(newVeh || !existingCust || (existingCust && custVehicles.length === 0)) && (
            <>
              {existingCust && custVehicles.length > 0 &&
                <button className="btn-ghost btn-sm" style={{ marginBottom: 10 }} onClick={() => setNewVeh(false)}><i className="ti ti-arrow-left" aria-hidden="true"></i> Ver carros do cliente</button>}
              <div className="grid3">
                <div><label className="fl">Matrícula <span className="req">*</span></label>
                  <input value={plate} onChange={e => setPlate(e.target.value)} placeholder="Matrícula da viatura" style={{ textTransform: 'uppercase', fontWeight: 500 }} /></div>
                <div><label className="fl">Marca</label><input value={brand} onChange={e => setBrand(e.target.value)} placeholder="ex: Subaru" /></div>
                <div><label className="fl">Modelo</label><input value={model} onChange={e => setModel(e.target.value)} placeholder="ex: Impreza" /></div>
              </div>
              <div style={{ marginTop: 14, maxWidth: 160 }}><label className="fl">Ano (opcional)</label>
                <input inputMode="numeric" pattern="[0-9]*" aria-label="Ano da viatura" value={vyear} onChange={e => setVyear(soDigitos(e.target.value, 4))} placeholder="2020" />
                {!V.year(vyear) && <div className="field-warn">Ano inválido.</div>}</div>
              <div style={{ marginTop: 14 }}><label className="fl">VIN / Nº de chassi (opcional)</label>
                <input value={vin} onChange={e => setVin(e.target.value.toUpperCase())} placeholder="Ex: WVWZZZ1KZ8W123456" maxLength={20} />
                <p className="hint" style={{ marginTop: 6 }}>Identifica o carro de forma permanente — não muda quando a matrícula muda. Se souberes, regista; fica guardado para sempre.</p></div>
            </>
          )}

          <label className="chk-inline" style={{ marginTop: 18 }}>
            <input type="checkbox" checked={isNonRunner} onChange={e => setIsNonRunner(e.target.checked)} />
            <span>O carro entrou <strong>sem funcionar</strong> (não arranca / não anda pelos próprios meios)</span>
          </label>
          {isNonRunner && (
            <div className="nonrunner-box">
              <div className="nonrunner-head"><i className="ti ti-alert-triangle" aria-hidden="true"></i> Condições especiais</div>
              <p>Um carro que não funciona não pode ser testado — travagem, arrefecimento, transmissão, electrónica e outros sistemas ficam por verificar. Aplicam-se termos próprios, que o cliente terá de aceitar antes de assinar.</p>
            </div>
          )}

          <div className="rec-nav">
            <button className="btn-ghost" onClick={goBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Anterior</button>
            <button className="btn-primary" disabled={!canNext()} onClick={goNext}>Próximo <i className="ti ti-arrow-right" aria-hidden="true"></i></button>
          </div>
        </section>
      )}

      {/* 3 — INTENÇÃO DO CLIENTE (fluida, múltipla) */}
      {step === 2 && (
        <section>
          <h2>O que traz o cliente</h2>
          <p className="lead">Escolhe o tipo (ou tipos) de serviço, e escreve o que o cliente pediu por palavras dele.</p>

          {serviceTypes.length > 0 && (
            <>
              <label className="fl">Tipo de serviço <span className="req">*</span></label>
              <p className="hint" style={{ marginBottom: 8 }}>Um carro pode trazer mais que um. Toca para escolher.{chosenServices.some(x => /ppi/i.test(x.typeName)) && ' O PPI é uma inspeção à parte — não se combina com outros serviços.'}</p>
              <div className="svc-type-grid">
                {serviceTypes.map(t => {
                  const on = chosenServices.some(x => x.serviceTypeId === t.id)
                  return (
                    <button key={t.id} className={`svc-type ${on ? 'on' : ''}`} onClick={() => toggleService(t)}>
                      <span className="svc-type-check">{on && <i className="ti ti-check" aria-hidden="true"></i>}</span>
                      <span className="svc-type-name">{t.name}</span>
                      <span className="svc-type-pres">{t.client_presence === 'waits' ? 'cliente espera' : 'deixa o carro'}</span>
                    </button>
                  )
                })}
              </div>

              {chosenServices.length > 0 && (
                <div style={{ marginTop: 16 }}>
                  <label className="fl">O cliente vai…</label>
                  <div className="seg-row">
                    <button className={`seg ${presence === 'waits' ? 'on' : ''}`}
                      onClick={() => { setPresence('waits'); setPresenceTouched(true) }}>
                      <i className="ti ti-clock" aria-hidden="true"></i> Esperar pelo carro
                    </button>
                    <button className={`seg ${presence === 'leaves' ? 'on' : ''}`}
                      onClick={() => { setPresence('leaves'); setPresenceTouched(true) }}>
                      <i className="ti ti-home-move" aria-hidden="true"></i> Deixar o carro
                    </button>
                  </div>
                  <p className="hint" style={{ marginTop: 6 }}>Já vem escolhido pelo tipo de serviço — muda se este cliente for exceção.</p>
                </div>
              )}

              {/* Sugestões: o que costuma vir com cada serviço escolhido */}
              {chosenServices.filter(cs => (accompSug[cs.serviceTypeId] || []).length > 0).map(cs => (
                <div key={cs.serviceTypeId} className="accomp-sug">
                  <div className="accomp-sug-head">
                    <i className="ti ti-bulb" aria-hidden="true"></i>
                    "{cs.typeName}" costuma levar — confirma o que se aplica:
                  </div>
                  {(accompSug[cs.serviceTypeId] || []).map((it: any) => {
                    const key = `${cs.serviceTypeId}:${it.label}`
                    return (
                      <button key={key} className={`accomp-sug-item ${accompOn[key] ? 'on' : ''}`}
                        onClick={() => setAccompOn(o => ({ ...o, [key]: !o[key] }))}>
                        <span className="chk-box">{accompOn[key] && <i className="ti ti-check" aria-hidden="true"></i>}</span>
                        <span>{it.label}{it.default_qty ? ` (${it.default_qty}${it.unit ? ' ' + it.unit : ''})` : ''}
                          <span className="accomp-sug-kind">{it.kind === 'service' ? 'serviço' : it.kind === 'material' ? 'material' : 'consumível'}</span>
                        </span>
                      </button>
                    )
                  })}
                </div>
              ))}
            </>
          )}

          {/* Modo de entrada: escolha quando permitido, automático quando obrigatório */}
          {chosenServices.length > 0 && (
            obrigaCompleta ? (
              <div className="info-box" style={{ marginTop: 16 }}>
                <div className="info-box-head"><i className="ti ti-clipboard-list" aria-hidden="true"></i> Entrada completa</div>
                <p>{chosenServices.filter(x => !x.allowsQuickEntry).map(x => x.typeName).join(', ')} exige registo completo (fotos e checklist), por isso este carro faz entrada completa.</p>
              </div>
            ) : podeRapida ? (
              <div style={{ marginTop: 16 }}>
                <label className="fl">Tipo de entrada</label>
                <div className="seg-row">
                  <button className={`seg ${entryMode === 'quick' ? 'on' : ''}`} onClick={() => setEntryMode('quick')}>
                    <i className="ti ti-bolt" aria-hidden="true"></i> Rápida
                  </button>
                  <button className={`seg ${entryMode === 'full' ? 'on' : ''}`} onClick={() => setEntryMode('full')}>
                    <i className="ti ti-clipboard-list" aria-hidden="true"></i> Completa
                  </button>
                </div>
                <p className="hint" style={{ marginTop: 6 }}>{chosenServices.every(x => x.allowsQuickEntry) ? 'Estes serviços permitem entrada rápida. Escolhe completa se preferires registar tudo com fotos.' : 'Como dono, podes fazer entrada rápida em qualquer serviço. A equipa faz a completa.'}</p>
              </div>
            ) : null
          )}

          {quick && (
            <>
              <label className="fl" style={{ marginTop: 18 }}>Quilómetros à entrada <span className="req">*</span></label>
              <input inputMode="numeric" pattern="[0-9]*" aria-label="Quilómetros actuais" value={km} onChange={e => setKm(soDigitos(e.target.value))} placeholder="ex: 87340" />
              {km.length > 0 && !V.km(km) && <div className="field-warn">Km inválidos.</div>}
            </>
          )}

          {todosDirectos && (
            <div className="info-box rec-directo" style={{ marginTop: 16 }}>
              <div className="info-box-head"><i className="ti ti-arrow-big-right-lines" aria-hidden="true"></i> Serviço directo</div>
              <p>{chosenServices.length === 1 ? `«${chosenServices[0].typeName}» não passa` : 'Estes serviços não passam'} pelo diagnóstico: acabada a entrada, o carro vai direito ao orçamento.{intentions.length > 0 ? ' Se o cliente se queixa de uma avaria, junta também um serviço que passe pelo diagnóstico.' : ''}</p>
            </div>
          )}

          <label className="fl" style={{ marginTop: 18 }}>{todosDirectos ? 'Pedido do cliente (opcional)' : 'Queixas do cliente (opcional)'}</label>
          <div className="intent-input-row">
            <input value={intentInput}
              onChange={e => setIntentInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addIntention(intentInput) } }}
              placeholder={todosDirectos ? 'ex: quer Stage 2, sem cortar o limitador…' : 'ex: barulho na frente, luz do motor acesa…'} aria-label={todosDirectos ? 'Pedido do cliente' : 'Queixas do cliente'} />
            <button className="btn-primary" disabled={!intentInput.trim()} onClick={() => addIntention(intentInput)} style={{ padding: '12px 16px' }} aria-label="Acrescentar">
              <i className="ti ti-plus" aria-hidden="true"></i>
            </button>
          </div>
          <p className="hint" style={{ marginTop: 6 }}>{todosDirectos ? 'O que ele pediu a mais, por palavras dele. Deixa vazio se veio só para o serviço.' : 'Só o que ele se queixa ou notou no carro, por palavras dele: cada queixa vai ser diagnosticada. Deixa vazio se veio só para o serviço.'}</p>



          {intentions.length > 0 && (
            <div className="intent-list">
              {intentions.map(it => (
                <span key={it} className="intent-chip">
                  {it}
                  <button className="intent-x" onClick={() => removeIntention(it)} aria-label="Remover"><i className="ti ti-x" aria-hidden="true"></i></button>
                </span>
              ))}
            </div>
          )}

          <label className="fl" style={{ marginTop: 18 }}>Notas adicionais (opcional)</label>
          <textarea value={svcDesc} onChange={e => setSvcDesc(e.target.value)} rows={2} placeholder={todosDirectos ? 'Qualquer detalhe extra que ajude quem vai fazer o trabalho…' : 'Qualquer detalhe extra que ajude o diagnóstico…'} />
          <label className="fl" style={{ marginTop: 18 }}>Data de marcação do cliente (opcional)</label>
          <input type="datetime-local" value={bookingDate} onChange={e => setBookingDate(e.target.value)} />
          <p className="hint" style={{ marginTop: 6 }}>Quando o cliente marcou ou vai trazer o carro. Serve para lembretes futuros.</p>
          <div className="rec-nav">
            <button className="btn-ghost" onClick={goBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Anterior</button>
            <button className="btn-primary" disabled={!canNext()} onClick={goNext}>Próximo <i className="ti ti-arrow-right" aria-hidden="true"></i></button>
          </div>
        </section>
      )}

      {/* 4 — ESTADO */}
      {step === 3 && (
        <section>
          <h2>Estado à entrada</h2>
          <p className="lead">Quilometragem, combustível e o que vem com o carro.</p>
          <div className="grid2">
            <div><label className="fl">Km actuais {!entryPending && <span className="req">*</span>}</label>
              <input inputMode="numeric" pattern="[0-9]*" aria-label="Quilómetros actuais" value={km} onChange={e => setKm(soDigitos(e.target.value))}
                placeholder="ex: 87340" disabled={entryPending} /></div>
            <div><label className="fl">Combustível — {Math.round(fuel / 8 * 100)}%</label>
              <div className="fuel-segs">
                {Array.from({ length: 8 }).map((_, i) => <button key={i} className={`fs ${i < fuel ? 'on' : ''}`} onClick={() => setFuel(i + 1)} />)}
              </div></div>
          </div>

          <label className="chk-inline" style={{ marginTop: 12 }}>
            <input type="checkbox" checked={entryPending} onChange={e => { setEntryPending(e.target.checked); if (e.target.checked) setKm('') }} />
            Não consigo ligar o carro para ver o km
          </label>
          {entryPending && (
            <div className="pending-box">
              <div className="pending-head"><i className="ti ti-battery-off" aria-hidden="true"></i> Entrada fica incompleta</div>
              <p>O km e as três fotos do painel ficam por registar. Podes fechar a entrada e assinar com o cliente agora — o resto completa-se quando o carro ligar.</p>
              <p><strong>A OS não arranca enquanto isto não estiver completo.</strong> O carro fica na oficina, portanto não custa nada acabar depois.</p>
              <label className="fl" style={{ marginTop: 10 }}>Porquê? <span className="req">*</span></label>
              <input value={pendingReason} onChange={e => setPendingReason(e.target.value)}
                placeholder="ex: bateria descarregada, carro não liga" />
              {pendingReason.trim().length > 0 && pendingReason.trim().length < 3 && <div className="field-warn">Escreve o motivo.</div>}
            </div>
          )}
          <label className="fl" style={{ marginTop: 18 }}>Documentos do carro <span className="req">*</span></label>
          <p className="hint" style={{ marginTop: 0, marginBottom: 10 }}>Onde ficam o livrete e os outros documentos? Fica escrito na ficha que o cliente assina.</p>
          <div className="seg seg-docs" role="group" aria-label="Documentos do carro">
            <button className={docsStatus === 'kept' ? 'on' : ''} aria-pressed={docsStatus === 'kept'} onClick={() => setDocsStatus('kept')}>Ficam connosco</button>
            <button className={docsStatus === 'client' ? 'on' : ''} aria-pressed={docsStatus === 'client'} onClick={() => setDocsStatus('client')}>O cliente levou</button>
            <button className={docsStatus === 'none' ? 'on' : ''} aria-pressed={docsStatus === 'none'} onClick={() => setDocsStatus('none')}>Não tem</button>
          </div>
          {docsStatus === 'kept' && <div className="lanc-nature">Na entrega, a app vai exigir a confirmação de que foram devolvidos.</div>}

          <label className="fl" style={{ marginTop: 18 }}>Itens entregues</label>
          <div className="chk-grid">
            {CHECKLIST.map(c => (
              <button key={c} className={`chk ${checklist[c] ? 'on' : ''}`} onClick={() => setChecklist(p => ({ ...p, [c]: !p[c] }))}>
                <span className="chk-box">{checklist[c] && <i className="ti ti-check" aria-hidden="true"></i>}</span>{c}
              </button>
            ))}
          </div>
          <label className="fl" style={{ marginTop: 18 }}>Objectos declarados pelo cliente <span className="req">*</span></label>
          <textarea value={valuables} onChange={e => setValuables(e.target.value)} placeholder="Objectos deixados na viatura…" rows={2} />
          <button className="btn-ghost btn-sm" style={{ marginTop: 8 }} onClick={() => setValuables('Nenhum objecto de valor declarado pelo cliente.')}>Nenhum objecto</button>

          <label className="fl" style={{ marginTop: 22 }}>Verificação de sistemas à entrada</label>
          <p className="hint" style={{ marginTop: 0, marginBottom: 10 }}>Regista como o carro chegou — protege-te de reclamações sobre coisas que já vinham avariadas.</p>
          <div className="sys-list">
            {SYSTEM_CHECKS.map(s => (
              <div key={s} className="sys-row">
                <span className="sys-name">{s}</span>
                <div className="sys-opts">
                  {[['ok', 'OK', 'ti-check'], ['fail', 'Falha', 'ti-x'], ['untested', 'N/T', 'ti-minus']].map(([val, lbl, ic]) => (
                    <button key={val} className={`sys-opt ${systemsCheck[s] === val ? `on ${val}` : ''}`}
                      onClick={() => setSystemsCheck(p => ({ ...p, [s]: val }))} title={lbl}>
                      <i className={`ti ${ic}`} aria-hidden="true"></i>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <label className="fl" style={{ marginTop: 22 }}>Peças antigas <span className="req">*</span></label>
          <p className="hint" style={{ marginTop: 0, marginBottom: 10 }}>O cliente quer ficar com as peças que forem substituídas? (obrigatório — tem efeito legal)</p>
          <div className="seg">
            <button className={wantsOldParts === true ? 'on' : ''} onClick={() => setWantsOldParts(true)}>Sim, quer as peças</button>
            <button className={wantsOldParts === false ? 'on' : ''} onClick={() => setWantsOldParts(false)}>Não quer</button>
          </div>

          <div className="rec-nav">
            <button className="btn-ghost" onClick={goBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Anterior</button>
            <button className="btn-primary" disabled={!canNext()} onClick={goNext}>Próximo <i className="ti ti-arrow-right" aria-hidden="true"></i></button>
          </div>
        </section>
      )}

      {/* 5 — DANOS */}
      {step === 4 && (
        <section>
          <h2>Danos encontrados</h2>
          <p className="lead">Marca riscos, amolgadelas ou danos em qualquer zona. Cada um leva foto e nota. Opcional, mas protege-te de disputas.</p>
          <div className="dmg-tabs">
            {DMG_GROUPS.map((g, i) => (
              <button key={g.group} className={`dmg-tab ${dmgGroup === i ? 'on' : ''}`} onClick={() => setDmgGroup(i)}>
                <i className={`ti ${g.icon}`} style={{ fontSize: 14 }} aria-hidden="true"></i>{g.group}
              </button>
            ))}
          </div>
          <div className="carmap">
            <div className="carmap-label">Toca na zona do dano — {DMG_GROUPS[dmgGroup].group}</div>
            <div className="zone-btns">
              {DMG_GROUPS[dmgGroup].zones.map(z => (
                <button key={z} className="zone-btn" onClick={() => addDamage(z)}>
                  <i className="ti ti-plus" aria-hidden="true"></i>{z}
                </button>
              ))}
            </div>
          </div>
          {damages.length > 0 && (
            <div className="dmg-list">
              {damages.map((d, i) => (
                <div key={d.id} className="dmg-card">
                  <div className="dmg-num">{i + 1}</div>
                  <div className="dmg-body">
                    <div className="dmg-zone">{d.area}</div>
                    <textarea className="dmg-note" rows={1} value={d.note} onChange={e => setDmgNote(d.id, e.target.value)}
                      placeholder="Descreve o dano — ex: risco de 10cm, amolgadela funda…" />
                  </div>
                  <button className={`dmg-photo ${d.photo || serverPhotos[`damage-${d.id}`] ? 'filled' : ''}`} onClick={() => takePhoto(`__dmg__${d.id}`)}>
                    {d.photo ? <img src={URL.createObjectURL(d.photo)} alt="" />
                      : serverPhotos[`damage-${d.id}`] ? <img src={serverPhotos[`damage-${d.id}`].url} alt="" />
                      : <><i className="ti ti-camera" style={{ fontSize: 16 }} aria-hidden="true"></i>Foto</>}
                  </button>
                  <span className="dmg-x" onClick={() => removeDamage(d.id)}><i className="ti ti-x" aria-hidden="true"></i></span>
                </div>
              ))}
            </div>
          )}
          <div className="rec-nav">
            <button className="btn-ghost" onClick={goBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Anterior</button>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              <span className="dmg-count">{damages.length === 0 ? 'Sem danos' : `${damages.length} dano${damages.length === 1 ? '' : 's'}`}</span>
              <button className="btn-primary" onClick={goNext}>{damages.length === 0 ? 'Sem danos, continuar' : 'Continuar'} <i className="ti ti-arrow-right" aria-hidden="true"></i></button>
            </div>
          </div>
        </section>
      )}

      {/* 6 — FOTOS (6 zonas 360° + 3 do painel, todas obrigatórias) */}
      {step === 5 && (
        <section>
          <h2>Fotos obrigatórias <span className="req">— {REQ_TOTAL} no total</span></h2>
          <p className="lead">Cada foto guarda data, hora e GPS — prova do estado à entrada. Não é possível avançar sem todas.</p>

          <label className="fl">Volta ao carro — 360°</label>
          <div className="photo-grid">
            {REQ_ZONES.map(z => (
              <button key={z.key} className={`photo-slot ${hasShot(z.key) ? 'done' : ''}`} onClick={() => takePhoto(z.key)}>
                {hasShot(z.key) ? <img src={shotUrl(z.key)!} alt={z.label} /> : <span className="photo-icon"><i className="ti ti-camera" aria-hidden="true"></i></span>}
                <span>{z.label}</span>
              </button>
            ))}
          </div>

          <label className="fl" style={{ marginTop: 18 }}>Rodas — porcas em detalhe</label>
          <div className="photo-grid">
            {WHEEL_ZONES.map(z => (
              <button key={z.key} className={`photo-slot ${hasShot(z.key) ? 'done' : ''}`} onClick={() => takePhoto(z.key)}>
                {hasShot(z.key) ? <img src={shotUrl(z.key)!} alt={z.label} /> : <span className="photo-icon"><i className="ti ti-camera" aria-hidden="true"></i></span>}
                <span>{z.label}</span>
              </button>
            ))}
          </div>

          <label className="fl" style={{ marginTop: 18 }}>Bateria</label>
          <div className="grid2" style={{ alignItems: 'start' }}>
            <button className={`photo-slot ${hasShot(BATTERY_ZONE.key) ? 'done' : ''}`} onClick={() => takePhoto(BATTERY_ZONE.key)}>
              {hasShot(BATTERY_ZONE.key) ? <img src={shotUrl(BATTERY_ZONE.key)!} alt="bateria" /> : <span className="photo-icon"><i className="ti ti-battery" aria-hidden="true"></i></span>}
              <span>{BATTERY_ZONE.label}</span>
            </button>
            <div>
              <label className="fl">Referência / marca <span className="req">*</span></label>
              <input value={batteryRef} onChange={e => setBatteryRef(e.target.value)} placeholder="ex: Bosch S4 60Ah" />
              <p className="hint" style={{ marginTop: 6 }}>Protege contra troca de bateria.</p>
            </div>
          </div>

          <label className="fl" style={{ marginTop: 18 }}>Painel e conta-km {entryPending && <span className="pending-tag">fica para depois</span>}</label>
          {entryPending && (
            <p className="hint" style={{ marginBottom: 8 }}>
              Marcaste que o carro não liga ({pendingReason || 'sem motivo'}). Estas três não são exigidas agora — mas a OS não arranca sem elas.
            </p>
          )}
          <div className={`dash-grid ${entryPending ? 'deferred' : ''}`}>
            {DASH_ZONES.map(z => (
              <button key={z.key} className={`photo-slot dash ${hasShot(z.key) ? 'done' : ''}`} onClick={() => takePhoto(z.key)}>
                {hasShot(z.key) ? <img src={shotUrl(z.key)!} alt={z.label} /> : <span className="photo-icon"><i className="ti ti-camera" aria-hidden="true"></i></span>}
                <span className="dash-label">{z.label}</span>
                {!hasShot(z.key) && <span className="dash-hint">{z.hint}</span>}
              </button>
            ))}
          </div>

          <div className={`count-bar ${totalReq >= REQ_TOTAL ? 'ok' : 'bad'}`}>
            <i className={`ti ${totalReq >= REQ_TOTAL ? 'ti-circle-check' : 'ti-alert-triangle'}`} aria-hidden="true"></i>
            {totalReq} de {REQ_TOTAL} fotos {totalReq >= REQ_TOTAL ? '— completo' : `— faltam ${REQ_TOTAL - totalReq}`}
          </div>
          <div className="rec-nav">
            <button className="btn-ghost" onClick={goBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Anterior</button>
            <button className="btn-primary" disabled={!canNext()} onClick={goNext}>Próximo <i className="ti ti-arrow-right" aria-hidden="true"></i></button>
          </div>
        </section>
      )}

      {/* 7 — ENTREGA AO CLIENTE + TERMOS + ASSINATURA */}
      {step === 6 && !handedOff && (
        <section className="handoff">
          <div className="handoff-ic"><i className="ti ti-device-tablet" aria-hidden="true"></i></div>
          <h2>Entregue o tablet ao cliente</h2>
          <p className="handoff-text">
            A seguir, o cliente vai <strong>rever o que foi registado</strong> e depois ler e assinar
            os <strong>Termos e Condições</strong> da {tenant?.name || 'oficina'}.
          </p>
          <p className="handoff-sub">Quando o cliente estiver com o tablet, toque em continuar.</p>
          <button className="btn-primary handoff-btn" onClick={() => setHandedOff(true)}>
            Continuar <i className="ti ti-arrow-right" aria-hidden="true"></i>
          </button>
          <button className="btn-ghost" style={{ marginTop: 10 }} onClick={goBack}>
            <i className="ti ti-arrow-left" aria-hidden="true"></i> Voltar
          </button>
        </section>
      )}

      {/* Resumo para o CLIENTE rever com os próprios olhos */}
      {step === 6 && handedOff && !reviewed && (
        <section>
          <h2>Confirme os seus dados</h2>
          <p className="lead">Verifique se está tudo correcto antes de assinar. Se algo estiver errado, avise o nosso colaborador.</p>

          <div className="review-card">
            <div className="review-row"><span>Cliente</span><strong>{existingCust ? existingCust.full_name : custName}</strong></div>
            <div className="review-row"><span>Viatura</span><strong>{existingVeh ? `${existingVeh.brand || ''} ${existingVeh.model || ''}`.trim() : `${brand} ${model}`.trim() || '—'}</strong></div>
            <div className="review-row"><span>Matrícula</span><strong>{(existingVeh ? existingVeh.plate : plate).toUpperCase()}</strong></div>
            <div className="review-row"><span>Quilometragem</span><strong>{km ? `${MZmt(Number(km))} km` : '—'}</strong></div>
            <div className="review-row"><span>Combustível</span><strong>{Math.round(fuel / 8 * 100)}%</strong></div>
            <div className="review-row"><span>Objectos declarados</span><strong>{valuables}</strong></div>
            {batteryRef && <div className="review-row"><span>Bateria</span><strong>{batteryRef}</strong></div>}
            {docsStatus && <div className="review-row"><span>Documentos do carro</span><strong>{docsStatus === 'kept' ? 'Ficam na oficina' : docsStatus === 'client' ? 'O cliente levou' : 'O carro não tem'}</strong></div>}
            {wantsOldParts != null && <div className="review-row"><span>Peças antigas</span><strong>{wantsOldParts ? 'Quero ficar com elas' : 'Não quero'}</strong></div>}
          </div>

          <div className="review-block">
            <div className="review-block-title">O que pediu</div>
            <div className="review-chips">
              {/* tudo o que vai ficar no carro: os serviços escolhidos e os sugeridos que ficaram assinalados (v125) */}
              {expandirServicos().map((sv, i) => <span key={`${sv.typeName}-${i}`} className="review-chip">{sv.typeName}</span>)}
              {intentions.map(it => <span key={it} className="review-chip">{it}</span>)}
            </div>
          </div>

          {Object.keys(systemsCheck).length > 0 && (
            <div className="review-block">
              <div className="review-block-title">Verificação de sistemas à entrada</div>
              <div className="review-sys">
                {Object.entries(systemsCheck).map(([k, v]) => (
                  <span key={k} className={`review-sys-item ${v}`}>{k}: {v === 'ok' ? 'OK' : v === 'fail' ? 'Falha' : 'N/T'}</span>
                ))}
              </div>
            </div>
          )}

          {damages.length > 0 && (
            <div className="review-block">
              <div className="review-block-title">Danos registados à entrada</div>
              {damages.map((d, i) => (
                <div key={d.id} className="review-damage">
                  <span className="review-damage-n">{i + 1}</span>
                  <span>{d.area}{d.note ? ` — ${d.note}` : ''}</span>
                </div>
              ))}
            </div>
          )}

          <div className="review-block">
            <div className="review-block-title">Fotos tiradas ({[...REQ_ZONES, ...WHEEL_ZONES, BATTERY_ZONE, ...DASH_ZONES].filter(z => photos[z.key]).length})</div>
            <div className="review-photos">
              {[...REQ_ZONES, ...WHEEL_ZONES, BATTERY_ZONE, ...DASH_ZONES].map(z => photos[z.key] && (
                <div key={z.key} className="review-photo">
                  <img src={URL.createObjectURL(photos[z.key])} alt={z.label} />
                </div>
              ))}
            </div>
          </div>

          <div className="rec-nav">
            <button className="btn-ghost" onClick={() => setHandedOff(false)}><i className="ti ti-arrow-left" aria-hidden="true"></i> Voltar</button>
            <button className="btn-primary" onClick={() => setReviewed(true)}>Está tudo correcto <i className="ti ti-arrow-right" aria-hidden="true"></i></button>
          </div>
        </section>
      )}

      {step === 6 && handedOff && reviewed && (
        <section>
          <h2>Termos e Condições</h2>
          <p className="lead">Leia, aceite e assine para concluir a entrada da viatura.</p>
          <div className="tc-scroll">{terms?.content || 'A carregar termos…'}</div>
          {[
            'Li e aceito os Termos e Condições, incluindo o registo fotográfico como prova do estado da viatura.',
            `Aceito a política de parqueamento — ${MZmt(terms?.parking_fee ?? 1000)} MZN/dia após ${terms?.parking_grace_days ?? 7} dias do aviso de conclusão.`,
            'Autorizo o diagnóstico e o tratamento dos meus dados, incluindo o documento de identificação, para gestão do serviço.',
          ].map((label, i) => (
            <button key={i} className={`chk tc ${tc[i] ? 'on' : ''}`} onClick={() => setTc(t => t.map((v, j) => j === i ? !v : v))}>
              <span className="chk-box">{tc[i] && <i className="ti ti-check" aria-hidden="true"></i>}</span>{label}
            </button>
          ))}
          {terms?.warranty?.laborDays > 0 && (
            <button className={`chk tc ${garOk ? 'on' : ''}`} onClick={() => setGarOk(v => !v)}>
              <span className="chk-box">{garOk && <i className="ti ti-check" aria-hidden="true"></i>}</span>
              Tomei conhecimento da garantia: mão-de-obra com {garantiaPrazo(terms.warranty)}, a contar da entrega da viatura{terms.warranty.partsMonths ? `; peças novas com ${terms.warranty.partsMonths} ${terms.warranty.partsMonths === 1 ? 'mês' : 'meses'} contra defeito de fabrico` : ''}. As condições e exclusões estão nos Termos.
            </button>
          )}

          {isRemapDyno && (
            <div className="remap-warning">
              <div className="remap-warning-head"><i className="ti ti-alert-triangle" aria-hidden="true"></i> Aviso importante — Reprogramação / Dyno</div>
              <p>A oficina responde pela correcta execução do serviço de reprogramação. Não é prestada garantia sobre componentes mecânicos do veículo (motor, caixa, embraiagem, turbo, entre outros), que não são objecto deste serviço e cujo estado interno e desgaste preexistente não são determináveis por diagnóstico.</p>
              <p>A reprogramação aumenta a solicitação mecânica e pode expor fragilidades já existentes. Esta é a prática corrente no sector de tuning a nível internacional.</p>
              <button className={`chk tc ${remapAccepted ? 'on' : ''}`} onClick={() => setRemapAccepted(v => !v)}>
                <span className="chk-box">{remapAccepted && <i className="ti ti-check" aria-hidden="true"></i>}</span>
                Li e aceito este aviso, e autorizo o serviço de reprogramação nestas condições.
              </button>
            </div>
          )}

          {isNonRunner && (
            <div className="remap-warning nonrunner">
              <div className="remap-warning-head"><i className="ti ti-engine-off" aria-hidden="true"></i> Aviso importante — Veículo entrou sem funcionar</div>
              {nonRunnerTerms?.content
                ? <pre className="terms-text">{nonRunnerTerms.content}</pre>
                : <p>Um veículo que não funciona não pode ser testado. O registo de entrada reflecte apenas o que foi possível observar, e não substitui uma avaliação do estado geral do veículo. Podem existir avarias que só se revelem quando o veículo voltar a funcionar.</p>}
              <button className={`chk tc ${nonRunnerAccepted ? 'on' : ''}`} onClick={() => setNonRunnerAccepted(v => !v)}>
                <span className="chk-box">{nonRunnerAccepted && <i className="ti ti-check" aria-hidden="true"></i>}</span>
                Li e aceito os termos aplicáveis a veículo que entra sem funcionar.
              </button>
            </div>
          )}

          <label className="chk-inline" style={{ marginTop: 14 }}>
            <input type="checkbox" checked={!signerIsOwner} onChange={e => { setSignerIsOwner(!e.target.checked); setBiNumber(''); setBiKnown(null); setIdDoc(null) }} />
            Quem assina não é o dono (trouxe o carro em nome dele)
          </label>
          {!signerIsOwner && (
            <>
              <label className="fl" style={{ marginTop: 10 }}>Nome de quem entrega o carro <span className="req">*</span></label>
              <input value={signerName} onChange={e => setSignerName(e.target.value)} placeholder="Nome e apelido de quem trouxe o veículo" />
              <p className="hint" style={{ marginTop: 6 }}>Esta pessoa verifica o registo consigo e assina, confirmando o estado de entrada em nome do dono.</p>
            </>
          )}

          {/* Documento de identificação de quem assina — só se for preciso */}
          {(!signerIsOwner || (newCust && !existingCust)) && (
            <>
              <label className="fl" style={{ marginTop: 14 }}>Nº do documento de {signerIsOwner ? 'identificação' : 'quem entrega'} <span className="req">*</span></label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input value={biNumber} style={{ flex: 1 }}
                  onChange={e => { setBiNumber(e.target.value); setBiKnown(null) }}
                  onBlur={async () => {
                    const n = biNumber.trim()
                    if (n.length < 4) return
                    setBiChecking(true)
                    try {
                      const r = await api(`/api/v1/identity/${encodeURIComponent(n)}`)
                      if (r.found && r.hasPhoto) { setBiKnown({ name: r.fullName }); setIdDoc(null) }
                      else setBiKnown(null)
                    } catch { setBiKnown(null) }
                    finally { setBiChecking(false) }
                  }}
                  placeholder="Número do BI / passaporte" />
              </div>
              {biChecking && <p className="hint" style={{ marginTop: 6 }}>A verificar…</p>}
              {biKnown ? (
                <div className="bi-known"><i className="ti ti-circle-check" aria-hidden="true"></i> Já temos este documento{biKnown.name ? ` (${biKnown.name})` : ''} — não é preciso fotografar outra vez.</div>
              ) : biNumber.trim().length >= 4 && (
                <>
                  <p className="hint" style={{ marginTop: 8, marginBottom: 8 }}>Documento novo — tire uma foto para o registarmos (só desta vez).</p>
                  <button className={`photo-slot km ${idDoc ? 'done' : ''}`} onClick={() => takePhoto('__iddoc__')}>
                    {idDoc ? <img src={URL.createObjectURL(idDoc)} alt="documento" /> : <span className="photo-icon"><i className="ti ti-id" aria-hidden="true"></i></span>}
                    <span>Documento</span>
                  </button>
                </>
              )}
            </>
          )}

          <label className="fl" style={{ marginTop: 14 }}>Assinatura {signerIsOwner ? 'do cliente' : 'de quem entrega'} <span className="req">*</span></label>
          <SignaturePad onChange={setSigData} />
          <div className="rec-nav">
            <button className="btn-ghost" onClick={() => setReviewed(false)} disabled={busy}><i className="ti ti-arrow-left" aria-hidden="true"></i> Anterior</button>
            <button className="btn-primary" disabled={!canNext() || busy} onClick={submit}>
              {busy
                ? (progress ? `A enviar ${progress.done}/${progress.total}…` : 'A preparar…')
                : <>Finalizar <i className="ti ti-check" aria-hidden="true"></i></>}
            </button>
          </div>
          {busy && progress && progress.total > 0 && (
            <div className="upload-bar">
              <div className="upload-bar-fill" style={{ width: `${Math.round(progress.done / progress.total * 100)}%` }} />
            </div>
          )}
          {busy && progress && (
            <p className="upload-hint">A enviar fotografias… não feches a aplicação. {progress.done} de {progress.total}.
            {compsize && compsize.before > 0 && ` · Compressão: ${(compsize.before/1048576).toFixed(1)}MB → ${(compsize.after/1048576).toFixed(1)}MB (${Math.round((1-compsize.after/compsize.before)*100)}% menor)`}</p>
          )}
        </section>
      )}
    </main>
  )
}

function SignaturePad({ onChange }: { onChange: (dataUrl: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const drawn = useRef(false)

  useEffect(() => {
    const c = ref.current!
    const dpr = window.devicePixelRatio || 1
    const r = c.getBoundingClientRect()
    c.width = r.width * dpr; c.height = r.height * dpr
    const ctx = c.getContext('2d')!
    ctx.scale(dpr, dpr)
    ctx.strokeStyle = '#1A1A18'; ctx.lineWidth = 2.5
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'

    const pos = (e: PointerEvent) => {
      const rect = c.getBoundingClientRect()
      return { x: e.clientX - rect.left, y: e.clientY - rect.top }
    }
    const down = (e: PointerEvent) => {
      drawing.current = true; drawn.current = true
      const p = pos(e); ctx.beginPath(); ctx.moveTo(p.x, p.y)
      c.setPointerCapture(e.pointerId)
    }
    const move = (e: PointerEvent) => {
      if (!drawing.current) return
      const p = pos(e); ctx.lineTo(p.x, p.y); ctx.stroke()
    }
    const up = () => {
      drawing.current = false
      if (drawn.current) onChange(c.toDataURL('image/png'))
    }
    c.addEventListener('pointerdown', down)
    c.addEventListener('pointermove', move)
    c.addEventListener('pointerup', up)
    return () => {
      c.removeEventListener('pointerdown', down)
      c.removeEventListener('pointermove', move)
      c.removeEventListener('pointerup', up)
    }
  }, [onChange])

  const clear = () => {
    const c = ref.current!
    c.getContext('2d')!.clearRect(0, 0, c.width, c.height)
    drawn.current = false
    onChange(null)
  }

  return (
    <div>
      <canvas ref={ref} className="sig-canvas" style={{ touchAction: 'none' }} />
      <button className="btn-ghost btn-sm" onClick={clear}>Limpar assinatura</button>
    </div>
  )
}

// ── Lista de recepções ───────────────────────────────────────
const PRIO_LABEL: Record<string, string> = { urgent: 'Urgente', high: 'Alta', normal: 'Normal', low: 'Baixa' }
const STATUS_LABEL: Record<string, string> = {
  draft: 'Rascunho',
  reception: 'Em recepção',
  awaiting_diagnosis: 'Aguarda diagnóstico',
  in_diagnosis: 'Em diagnóstico',
  diagnosis_review: 'Aguarda autorização',
  awaiting_quote: 'Aguarda orçamento',
  quote_sent: 'Orçamento enviado',
  approved: 'Aprovado',
  in_progress: 'Em execução',
  quality_check: 'Controlo de qualidade',
  ready: 'Pronto para levantar',
  delivered: 'Entregue',
  cancelled: 'Cancelado',
}

function ReceptionList({ onBack, onResume, onOpen, isOwner, onOpenOS, onSign, onComplete, onOpenPPI, initialFilter, staleDays }: { onBack: () => void; onResume: (id: string) => void; onOpen: (id: string) => void; isOwner: boolean; onOpenOS?: (id: string) => void; onSign?: (id: string) => void; onComplete?: (id: string) => void; onOpenPPI?: (id: string) => void; initialFilter?: ListFilter; staleDays?: number }) {
  const prazo = staleDays || 3
  const [selModo, setSelModo] = useState(false)          // seleccionar vários (só dono)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const podePreco = useSession(s => s.can('pricing:manage'))
  const podeQC = useSession(s => s.can('qc:approve'))
  const podePagar = useSession(s => s.can('payment:register'))
  const [menu, setMenu] = useState<string | null>(null)
  const canDelete = useSession(s => s.can('jobdelete:any'))
  const canStatus = useSession(s => s.can('jobdelete:any'))   // mudar estado: só dono, nesta fase
  const [rows, setRows] = useState<any[]>([])
  const [pdfBusy, setPdfBusy] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<ListFilter>(initialFilter || 'all')
  const [loading, setLoading] = useState(true)

  const load = (q = '') => {
    setLoading(true)
    api(`/api/v1/receptions?limit=100${q ? `&search=${encodeURIComponent(q)}` : ''}`)
      .then(r => setRows(r.data)).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])
  useEffect(() => {
    const t = setTimeout(() => load(search.trim()), 300)
    return () => clearTimeout(t)
  }, [search])

  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string } | null>(null)
  const [ask, setAsk] = useState<any>(null)
  const [estadoDe, setEstadoDe] = useState<any>(null)   // carro cujo estado o dono está a mudar
  const erro = (text: string) => setMsg({ kind: 'err', text })

  const exportPdf = async (joId: string) => {
    setPdfBusy(joId)
    try {
      const r = await api(`/api/v1/receptions/${joId}/pdf`)
      if (r.url) window.open(r.url, '_blank')
    } catch { erro('Não foi possível gerar o PDF agora.') }
    finally { setPdfBusy(null) }
  }

  const remove = (jo: any) => setAsk({
    text: `Apagar definitivamente a entrada ${jo.number}?`,
    detail: `${jo.plate || ''} · ${jo.customer_name || ''}. Apaga também as fotografias. Não dá para desfazer.`,
    yes: 'Apagar de vez', danger: true,
    run: async () => {
      try {
        await api(`/api/v1/receptions/${jo.id}?hard=true`, { method: 'DELETE' })
        setRows(rs => rs.filter(r => r.id !== jo.id))
      } catch { erro('Não foi possível apagar.') }
    },
  })

  const STATUS_FLOW = ['awaiting_diagnosis','awaiting_quote','quote_sent','approved','in_progress','quality_check','ready','delivered']
  const changeStatus = (jo: any) => setEstadoDe(jo)
  const aplicarEstado = async (status: string) => {
    const jo = estadoDe; setEstadoDe(null)
    if (!jo || status === jo.status) return
    try {
      const resp = await api(`/api/v1/receptions/${jo.id}/status`, { method: 'POST', body: JSON.stringify({ status }) })
      setRows(rs => rs.map(r => r.id === jo.id ? { ...r, status: resp?.status || status, ...(resp?.qcReopened ? { qc_status: 'open' } : {}) } : r))
    } catch (e: any) { erro(e?.message || 'Não foi possível mudar o estado.') }
  }

  // Atalho (só dono): fechar um carro que já saiu, sem passar por todas as fases.
  const markDelivered = (jo: any) => setAsk({
    text: `Marcar ${jo.number} como finalizada/entregue?`,
    detail: 'Usa isto para fechar carros já tratados. Ignora o controlo de qualidade.',
    yes: 'Finalizar',
    run: async () => {
      try {
        await api(`/api/v1/receptions/${jo.id}/status`, { method: 'POST', body: JSON.stringify({ status: 'delivered', force: true }) })
        setRows(rs => rs.map(r => r.id === jo.id ? { ...r, status: 'delivered' } : r))
      } catch { erro('Não foi possível finalizar.') }
    },
  })

  // Fase "humana" de um carro — a mesma leitura do ecrã Hoje.
  const faseDe = (r: any): ListFilter =>
    r.status === 'draft' ? 'draft' : r.status === 'delivered' ? 'delivered'
    : ['awaiting_diagnosis', 'in_diagnosis', 'diagnosis_review', 'reception'].includes(r.status) ? 'diagnosis'
    : ['awaiting_quote', 'quote_sent'].includes(r.status) ? 'quote'
    : ['approved', 'in_progress'].includes(r.status) ? 'working'
    : r.status === 'quality_check' || (r.status === 'ready' && r.qc_status !== 'approved') ? 'qc'
    : 'ready'
  const naOficina = rows.filter(r => r.status !== 'delivered' && r.status !== 'cancelled')
  const parado = (r: any) => r.status !== 'delivered' && r.status !== 'cancelled' && Number(r.idle_days || 0) >= prazo
  const laFora = (r: any) => !!r.out_provider && r.status !== 'delivered' && r.status !== 'cancelled'      // (v129) está num fornecedor
  const passa = (r: any, f: ListFilter) => f === 'all' ? (r.status !== 'delivered' && r.status !== 'cancelled') : f === 'stale' ? parado(r) : f === 'outside' ? laFora(r) : faseDe(r) === f
  const conta = (f: ListFilter) => rows.filter(r => passa(r, f)).length
  const visiveis = rows.filter(r => passa(r, filter))
  const alternar = (id: string) => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  const sairSel = () => { setSelModo(false); setSel(new Set()) }
  const emMassa = (action: 'deliver' | 'archive') => {
    const ids = [...sel]; if (!ids.length) return
    const rascunhos = rows.filter(r => sel.has(r.id) && r.status === 'draft').length
    setAsk(action === 'deliver' ? {
      text: `Marcar ${ids.length} ${ids.length === 1 ? 'carro' : 'carros'} como entregues?`,
      detail: `Fecha os serviços e os problemas em aberto de cada um e ignora o controlo de qualidade. Fica registado que foste tu.${rascunhos ? ` ${rascunhos} ${rascunhos === 1 ? 'é uma entrada por acabar e fica de fora' : 'são entradas por acabar e ficam de fora'} — essas só se arquivam.` : ''}`,
      yes: 'Marcar como entregues',
      run: () => correrMassa(ids, action),
    } : {
      text: `Arquivar ${ids.length} ${ids.length === 1 ? 'registo' : 'registos'}?`,
      detail: 'Para o que nunca chegou a ser feito ou já nem está na oficina. Sai das listas mas não é apagado: fica no histórico.',
      yes: 'Arquivar', danger: true,
      run: () => correrMassa(ids, action),
    })
  }
  const correrMassa = async (ids: string[], action: string) => {
    try {
      let feitos = 0
      for (let i = 0; i < ids.length; i += 100) {
        const r = await api('/api/v1/receptions/bulk', { method: 'POST', body: JSON.stringify({ ids: ids.slice(i, i + 100), action }) })
        feitos += r.done || 0
      }
      setMsg({ kind: 'ok', text: `${feitos} ${feitos === 1 ? 'tratado' : 'tratados'}${feitos < ids.length ? ` · ${ids.length - feitos} ficaram de fora` : ''}.` })
      sairSel(); load(search.trim())
    } catch (e: any) { erro(e?.message || 'Não foi possível concluir.') }
  }
  const CHIPS: [ListFilter, string][] = [['all', 'Todos'], ['stale', 'Parados'], ['outside', 'Em fornecedores'], ['draft', 'Por acabar'], ['diagnosis', 'Diagnóstico'], ['quote', 'Orçamento'],
    ['working', 'Em trabalho'], ['qc', 'QC'], ['ready', 'Prontos'], ['delivered', 'Entregues']]

  return (
    <main className="reception carros">
      <div className="page-head">
        <h1>Carros</h1>
        {canStatus && !selModo
          ? <button className="btn-ghost btn-sm" onClick={() => setSelModo(true)}><i className="ti ti-checkbox" aria-hidden="true"></i> Seleccionar</button>
          : <span className="page-head-sub">{naOficina.length} na oficina</span>}
      </div>

      <div className="search-box">
        <i className="ti ti-search" aria-hidden="true"></i>
        <input value={search} onChange={e => setSearch(e.target.value)} aria-label="Procurar carro"
          placeholder="Matrícula, cliente ou nº da ordem" />
        {search && <button className="search-clear" onClick={() => setSearch('')} aria-label="Limpar pesquisa"><i className="ti ti-x" aria-hidden="true"></i></button>}
      </div>

      <div className="list-filters">
        {CHIPS.filter(([v]) => v === 'all' || v === filter || v === 'delivered' || conta(v) > 0).map(([v, l]) => (
          <button key={v} className={`filter-chip ${filter === v ? 'on' : ''} ${v === 'stale' ? 'aviso' : ''}`} onClick={() => setFilter(v)}>
            {l}{v !== 'delivered' && <span className="chip-n">{conta(v)}</span>}
          </button>
        ))}
      </div>

      <Banner msg={msg} onClose={() => setMsg(null)} />
      <ConfirmBox ask={ask} onNo={() => setAsk(null)} onYes={() => { const r = ask?.run; setAsk(null); r?.() }} />
      {estadoDe && (
        <div className="modal-scrim" onClick={() => setEstadoDe(null)}>
          <div className="modal-card" onClick={e => e.stopPropagation()}>
            <div className="modal-title">Mudar o estado de {estadoDe.plate || estadoDe.number}</div>
            <p className="modal-detail">Agora: {STATUS_LABEL[estadoDe.status] || estadoDe.status}</p>
            <div className="estado-lista">
              {STATUS_FLOW.map(st => (
                <button key={st} className={st === estadoDe.status ? 'on' : ''} onClick={() => aplicarEstado(st)}>{STATUS_LABEL[st]}</button>
              ))}
            </div>
            <div className="rec-nav" style={{ marginTop: 14 }}><button className="btn-ghost" onClick={() => setEstadoDe(null)}>Cancelar</button><span /></div>
          </div>
        </div>
      )}
      {menu && <div className="pop-scrim" onClick={() => setMenu(null)} />}
      <div className="car-list">
        {(() => {
          const visible = visiveis
          return <>
          {visible.map(r => {
          const isDraft = r.status === 'draft'
          // Faltam fotos obrigatórias? 14 normalmente, 11 se a entrada ficou
          // pendente (as 3 do painel exigem ignição). Entrada rápida não tem
          // fotos por desenho — nunca é "incompleta" por isso.
          const minFotos = r.entry_pending_reason ? 11 : 14
          const isQuick = r.entry_type === 'quick'
          const fotosEmFalta = !isDraft && !isQuick && Number(r.req_photos ?? minFotos) < minFotos
          const incompleta = !isDraft && !isQuick && !r.entry_completed_at && (!!r.entry_pending_reason || fotosEmFalta)
          const fase = faseDe(r)
          const temOS = !isDraft && r.signed_at && !incompleta && !r.has_ppi && !!onOpenOS
          const abrirOS = () => onOpenOS && onOpenOS(r.id)

          // O PRÓXIMO PASSO: uma frase e, quando há algo a fazer aqui, um só botão.
          let passo: { txt: string; btn?: string; run?: () => void; alerta?: boolean } = { txt: '' }
          if (isDraft) passo = { txt: 'Entrada por acabar', btn: 'Continuar', run: () => onResume(r.id), alerta: true }
          else if (r.deletion_status === 'pending') passo = { txt: 'Pedido de eliminação pendente', alerta: true }
          else if (incompleta && onComplete) passo = { txt: r.entry_pending_reason ? 'Falta o km e as fotos do painel' : `Faltam ${minFotos - Number(r.req_photos ?? 0)} fotos obrigatórias`, btn: 'Completar entrada', run: () => onComplete(r.id), alerta: true }
          else if (!r.signed_at && r.status !== 'delivered' && onSign) passo = { txt: 'Falta a assinatura do cliente', btn: 'Assinar', run: () => onSign(r.id), alerta: true }
          else if (r.has_ppi && onOpenPPI) passo = r.ppi_status === 'done'
            ? { txt: 'Inspeção PPI concluída', btn: 'Ver PPI', run: () => onOpenPPI(r.id) }
            : { txt: 'Inspeção PPI por fazer', btn: r.ppi_id ? 'Continuar PPI' : 'Abrir PPI', run: () => onOpenPPI(r.id) }
          else if (fase === 'delivered') passo = { txt: r.payment_status === 'paid' ? 'Entregue · pago' : 'Entregue' }
          else if (!temOS) passo = { txt: STATUS_LABEL[r.status] || r.status }
          else if (r.status === 'diagnosis_review') passo = { txt: 'Diagnóstico à espera de autorização', btn: 'Abrir', run: abrirOS }
          else if (fase === 'diagnosis') passo = r.scan_status === 'pending'
            ? { txt: 'Falta o diagnóstico electrónico (scan)', btn: 'Fazer scan', run: abrirOS, alerta: true }
            : { txt: 'Falta fazer o diagnóstico', btn: r.os_opened_at ? 'Abrir' : 'Iniciar', run: abrirOS }
          else if (r.status === 'awaiting_quote') passo = podePreco
            ? { txt: 'Falta preparar o orçamento', btn: 'Orçamento', run: abrirOS, alerta: true }
            : { txt: 'À espera do preço', btn: 'Abrir', run: abrirOS }
          else if (r.status === 'quote_sent') passo = { txt: 'À espera da resposta do cliente', btn: 'Abrir', run: abrirOS }
          else if (fase === 'working') passo = { txt: r.status === 'approved' ? 'Aprovado · por começar' : 'Trabalho a decorrer', btn: 'Abrir', run: abrirOS }
          else if (fase === 'qc') passo = podeQC
            ? { txt: 'Falta o controlo de qualidade', btn: 'Fazer QC', run: abrirOS, alerta: true }
            : { txt: 'No controlo de qualidade', btn: 'Abrir', run: abrirOS }
          else if (r.payment_status !== 'paid' && r.unpaid_delivery_ok) passo = { txt: 'Pronto · saída sem pagamento autorizada', btn: 'Entregar', run: abrirOS }
          else if (r.payment_status !== 'paid') passo = podePagar
            ? { txt: 'Pronto · por cobrar', btn: 'Confirmar pagamento', run: abrirOS, alerta: true }
            : { txt: 'Pronto · por cobrar', btn: 'Abrir', run: abrirOS }
          else passo = { txt: 'Pago · pronto a entregar', btn: 'Entregar', run: abrirOS }

          const rotulo = isDraft ? 'Rascunho' : fase === 'qc' && r.status === 'ready' ? 'Falta o QC' : (STATUS_LABEL[r.status] || r.status)
          return (
            <div key={r.id} className={`car-card ${isDraft ? 'is-draft' : ''} ${selModo && sel.has(r.id) ? 'sel' : ''}`}>
              <button className="car-main" aria-pressed={selModo ? sel.has(r.id) : undefined} onClick={() => (selModo ? alternar(r.id) : passo.run ? passo.run() : onOpen(r.id))}>
                {selModo && <i className={`ti ${sel.has(r.id) ? 'ti-square-check' : 'ti-square'} car-check`} aria-hidden="true"></i>}
                <span className="car-id">
                  <span className="car-plate">{r.plate || '—'}</span>
                  <span className="car-sub">{[[r.brand, r.model].filter(Boolean).join(' '), r.customer_name].filter(Boolean).join(' · ')}</span>
                </span>
                <span className={`pill ph-${fase}`}>{rotulo}</span>
              </button>
              {(r.priority_level === 'urgent' || r.priority_level === 'high' || r.is_non_runner || laFora(r)) && (
                <div className="car-tags">
                  {laFora(r) && <span className="badge-fora"><i className="ti ti-building-store" aria-hidden="true"></i> Em {r.out_provider} · {foraHa(foraDias(r.out_since))}</span>}
                  {(r.priority_level === 'urgent' || r.priority_level === 'high') && <span className={`list-prio p-${r.priority_level}`}>{r.priority_level === 'urgent' ? 'URGENTE' : 'PRIORIDADE ALTA'}</span>}
                  {r.is_non_runner && <span className="badge-nr"><i className="ti ti-engine-off" aria-hidden="true"></i> Não funciona</span>}
                </div>
              )}
              <div className="car-foot">
                <span className={`car-next ${passo.alerta ? 'alerta' : ''}`}>{passo.txt}<span className="car-num">{r.number}</span>{parado(r) && <span className="car-idle">parado há {r.idle_days} dias</span>}</span>
                <div className="car-acts" style={selModo ? { display: 'none' } : undefined}>
                  {passo.btn && <button className="btn-primary btn-sm" onClick={passo.run}>{passo.btn}</button>}
                  <button className="btn-icon" aria-label={`Mais opções para ${r.plate || r.number}`} aria-expanded={menu === r.id} onClick={() => setMenu(menu === r.id ? null : r.id)}>
                    <i className={`ti ${pdfBusy === r.id ? 'ti-loader' : 'ti-dots-vertical'}`} aria-hidden="true"></i>
                  </button>
                  {menu === r.id && (
                    <div className="pop-menu" role="menu">
                      <button role="menuitem" onClick={() => { setMenu(null); onOpen(r.id) }}><i className="ti ti-file-text" aria-hidden="true"></i> Ver ficha de entrada</button>
                      {temOS && <button role="menuitem" onClick={() => { setMenu(null); abrirOS() }}><i className="ti ti-tools" aria-hidden="true"></i> Abrir o trabalho</button>}
                      {!isDraft && r.signed_at && <button role="menuitem" onClick={() => { setMenu(null); exportPdf(r.id) }}><i className="ti ti-file-type-pdf" aria-hidden="true"></i> PDF da entrada</button>}
                      {!isDraft && canStatus && <button role="menuitem" onClick={() => { setMenu(null); changeStatus(r) }}><i className="ti ti-adjustments" aria-hidden="true"></i> Mudar estado</button>}
                      {!isDraft && canStatus && r.status !== 'delivered' && <button role="menuitem" onClick={() => { setMenu(null); markDelivered(r) }}><i className="ti ti-checkbox" aria-hidden="true"></i> Marcar como finalizada</button>}
                      {canDelete && <button role="menuitem" className="danger" onClick={() => { setMenu(null); remove(r) }}><i className="ti ti-trash" aria-hidden="true"></i> Apagar entrada</button>}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )
        })}
        {!loading && visible.length === 0 && <p className="empty">{search ? 'Nada encontrado para essa pesquisa.' : rows.length === 0 ? 'Ainda sem carros.' : 'Nenhum carro neste filtro.'}</p>}
          </>
        })()}
      </div>
      {selModo && (
        <div className="sel-bar">
          <div className="sel-bar-top">
            <strong>{sel.size} {sel.size === 1 ? 'seleccionado' : 'seleccionados'}</strong>
            <button className="btn-ghost btn-sm" onClick={() => setSel(new Set(visiveis.map(r => r.id)))}>Todos deste filtro ({visiveis.length})</button>
            <button className="btn-ghost btn-sm" onClick={sairSel}>Sair</button>
          </div>
          <div className="sel-bar-acts">
            <button className="btn-next fraco" disabled={sel.size === 0} onClick={() => emMassa('archive')}>Arquivar</button>
            <button className="btn-next" disabled={sel.size === 0} onClick={() => emMassa('deliver')}>Marcar como entregues</button>
          </div>
        </div>
      )}
    </main>
  )
}

// ── DETALHE DA RECEPÇÃO (ver informação registada) ───────────
function ReceptionDetail({ joId, onBack, onResume, isOwner, onOpenOther, onOpenOS }: { joId: string; onBack: () => void; onResume: (id: string) => void; isOwner: boolean; onOpenOther?: (id: string) => void; onOpenOS?: (id: string) => void }) {
  const [jo, setJo] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [photo, setPhoto] = useState<string | null>(null)  // foto ampliada
  const [delReason, setDelReason] = useState('')
  const [showDelForm, setShowDelForm] = useState(false)
  const [criteria, setCriteria] = useState<any[]>([])
  const [showPrioForm, setShowPrioForm] = useState(false)
  const [prioLevel, setPrioLevel] = useState('normal')
  const [prioReason, setPrioReason] = useState('')
  const [prioNote, setPrioNote] = useState('')

  useEffect(() => {
    api(`/api/v1/receptions/${joId}`).then((d) => {
      setJo(d)
      if (d.priority_level) setPrioLevel(d.priority_level)
      if (d.priority_reason) setPrioReason(d.priority_reason)
      if (d.priority_reason_note) setPrioNote(d.priority_reason_note)
    }).catch(() => {}).finally(() => setLoading(false))
    api('/api/v1/reception-config').then(r => setCriteria(r.priorityCriteria || [])).catch(() => {})
  }, [joId])

  if (loading) return <main className="reception"><p className="empty">A carregar…</p></main>
  if (!jo) return <main className="reception"><p className="empty">Não foi possível carregar.</p></main>

  const isDraft = jo.status === 'draft'
  const asArr = (v: any) => typeof v === 'string' ? (() => { try { return JSON.parse(v) } catch { return [] } })() : (v || [])
  const asObj = (v: any) => typeof v === 'string' ? (() => { try { return JSON.parse(v) } catch { return {} } })() : (v || {})
  const intentions: string[] = asArr(jo.intentions)
  const damages: any[] = asArr(jo.damage_zones)
  // Sistemas verificados à entrada — só mostra os que foram mesmo avaliados.
  const sysRaw = typeof jo.systems_check === 'string' ? JSON.parse(jo.systems_check || '{}') : (jo.systems_check || {})
  const sysEntries: [string, string][] = Object.entries(sysRaw).filter(([, v]) => !!v) as [string, string][]
  // Fotos por zona, para se poder mostrar cada uma com o seu nome e ver
  // quais faltam. As que não são de zona conhecida (danos, extras) vão à parte.
  const porZona: Record<string, any> = {}
  for (const p of (jo?.photos || [])) if (p.url) porZona[p.zone] = p
  const emFalta = ALL_ZONES.filter(z => !porZona[z.key])
  const outras = (jo?.photos || []).filter((p: any) => p.url && !ZONE_LABEL[p.zone])
  const checklist = asObj(jo.checklist)
  const items = Object.keys(checklist).filter(k => checklist[k])
  const fmt = (s?: string) => s ? new Date(s).toLocaleString('pt-PT') : '—'
  const fuel = jo.fuel_level != null ? `${Math.round(jo.fuel_level / 8 * 100)}%` : '—'

  const Row = ({ label, value }: { label: string; value: any }) => (
    <div className="det-row"><span>{label}</span><strong>{value || '—'}</strong></div>
  )

  return (
    <main className="reception">
      {photo && (
        <div className="photo-viewer" onClick={() => setPhoto(null)}>
          <img src={photo} alt="foto" />
          <button className="photo-viewer-close"><i className="ti ti-x" aria-hidden="true"></i></button>
        </div>
      )}

      <div className="rec-top" style={{ marginBottom: 16 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Recepções</button>
        <h2 style={{ margin: 0, fontSize: 18 }}>{jo.number}</h2>
        {isDraft
          ? <button className="btn-primary btn-sm" onClick={() => onResume(joId)}>Continuar <i className="ti ti-arrow-right" aria-hidden="true"></i></button>
          : <span />}
      </div>

      {isDraft && <div className="det-banner"><i className="ti ti-device-floppy" aria-hidden="true"></i> Rascunho — lançamento por concluir</div>}

      <div className="det-section">
        <div className="det-section-title">Estado</div>
        <Row label="Situação" value={STATUS_LABEL[jo.status] || jo.status} />
        {jo.os_opened_at && onOpenOS && (
          <button className="det-link" onClick={() => onOpenOS(joId)}>
            <i className="ti ti-clipboard-list" aria-hidden="true"></i>
            <span>Ver a Ordem de Serviço deste carro</span>
            <i className="ti ti-chevron-right" aria-hidden="true"></i>
          </button>
        )}
        {jo.booking_date && <Row label="Marcação" value={fmt(jo.booking_date)} />}
        {jo.received_at && !isDraft && <Row label="Entrada" value={fmt(jo.received_at)} />}
        {jo.signer_is_owner === false && jo.signer_name && <Row label="Entregue por" value={`${jo.signer_name} (não é o dono)`} />}
        {jo.received_by_name && <Row label="Finalizada por" value={jo.received_by_name} />}
        {jo.draft_created_by_name && jo.draft_created_by_name !== jo.received_by_name && (
          <Row label="Iniciada por" value={jo.draft_created_by_name} />
        )}
      </div>

      {!isDraft && (
        <div className="det-section">
          <div className="det-section-title">Prioridade</div>
          {jo.priority_level ? (
            <>
              <div className="prio-current">
                <span className={`prio-badge p-${jo.priority_level}`}>{PRIO_LABEL[jo.priority_level]}</span>
                <span className="prio-reason">{jo.priority_reason}{jo.priority_reason_note ? ` — ${jo.priority_reason_note}` : ''}</span>
              </div>
              {jo.priority_corrected_at && <p className="det-notes">Prioridade corrigida pela Direcção.</p>}
            </>
          ) : <p className="det-empty">Sem prioridade definida.</p>}

          {!showPrioForm ? (
            <button className="btn-ghost btn-sm" style={{ marginTop: 10 }} onClick={() => setShowPrioForm(true)}>
              <i className="ti ti-flag" aria-hidden="true"></i> {jo.priority_level ? 'Alterar prioridade' : 'Definir prioridade'}
            </button>
          ) : (
            <div className="prio-form">
              <label className="fl">Nível</label>
              <div className="prio-levels">
                {[['urgent', 'Urgente'], ['high', 'Alta'], ['normal', 'Normal'], ['low', 'Baixa']].map(([v, l]) => (
                  <button key={v} className={`prio-lvl p-${v} ${prioLevel === v ? 'on' : ''}`} onClick={() => setPrioLevel(v)}>{l}</button>
                ))}
              </div>
              <label className="fl" style={{ marginTop: 12 }}>Razão <span className="req">*</span></label>
              <select value={prioReason} onChange={e => setPrioReason(e.target.value)}>
                <option value="">Escolher critério…</option>
                {criteria.map(c => <option key={c.id} value={c.label}>{c.label}</option>)}
                <option value="__outro__">Outro (especificar)</option>
              </select>
              {prioReason === '__outro__' && (
                <input style={{ marginTop: 8 }} value={prioNote} onChange={e => setPrioNote(e.target.value)} placeholder="Qual a razão?" />
              )}
              {prioReason && prioReason !== '__outro__' && (
                <input style={{ marginTop: 8 }} value={prioNote} onChange={e => setPrioNote(e.target.value)} placeholder="Nota (opcional)" />
              )}
              <div className="rec-nav">
                <button className="btn-ghost" onClick={() => setShowPrioForm(false)}>Voltar</button>
                <button className="btn-primary" disabled={!prioReason || (prioReason === '__outro__' && !prioNote.trim())} onClick={async () => {
                  try {
                    const reason = prioReason === '__outro__' ? 'Outro' : prioReason
                    await api(`/api/v1/receptions/${joId}/priority`, { method: 'POST', body: JSON.stringify({ level: prioLevel, reason, note: prioNote || undefined }) })
                    setShowPrioForm(false)
                    api(`/api/v1/receptions/${joId}`).then(setJo).catch(() => {})
                  } catch { alert('Não foi possível definir a prioridade.') }
                }}>Guardar</button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="det-section">
        <div className="det-section-title">Cliente</div>
        <Row label="Nome" value={jo.customer_name} />
        <Row label="Contacto" value={jo.customer_phone} />
      </div>

      <div className="det-section">
        <div className="det-section-title">Viatura</div>
        <Row label="Marca / Modelo" value={`${jo.brand || ''} ${jo.model || ''}`.trim()} />
        <Row label="Matrícula" value={jo.plate} />
        {jo.year && <Row label="Ano" value={jo.year} />}
        {jo.color && <Row label="Cor" value={jo.color} />}
        {jo.vin && <Row label="VIN / Chassi" value={jo.vin} />}
        <Row label="Quilometragem" value={
          jo.km_entry != null ? `${MZmt(jo.km_entry)} km`
            : jo.entry_pending_reason ? 'Por registar' : '—'} />
        <Row label="Combustível" value={fuel} />
        {jo.battery_reference && <Row label="Referência da bateria" value={jo.battery_reference} />}
        {jo.is_non_runner && <Row label="Entrou a funcionar?" value="Não — entrou sem funcionar" />}
      </div>

      {jo.servicos?.length > 0 && (
        <div className="det-section">
          <div className="det-section-title">Serviços</div>
          <div className="det-chips">
            {jo.servicos.map((sv: any) => (
              <span key={sv.id} className="svc-chip">
                <i className="ti ti-tool" aria-hidden="true"></i> {sv.type_name}
              </span>
            ))}
          </div>
          {jo.client_presence && (
            <Row label="Cliente" value={jo.client_presence === 'waits' ? 'Esperou pelo carro' : 'Deixou o carro'} />
          )}
        </div>
      )}

      <div className="det-section">
        <div className="det-section-title">O que o cliente relatou</div>
        {intentions.length
          ? <div className="det-chips">{intentions.map((it, i) => <span key={i} className="review-chip">{it}</span>)}</div>
          : <p className="det-empty">{isDraft ? '—' : 'Nada de especial: veio para o serviço pedido.'}</p>}
        {jo.service_description && <p className="det-notes">{jo.service_description}</p>}
      </div>

      <div className="det-section">
        <div className="det-section-title">Estado e itens declarados</div>
        <Row label="Itens presentes" value={items.length ? items.join(', ') : 'Nenhum'} />
        <Row label="Objectos declarados" value={jo.declared_valuables} />
        {jo.docs_status && <Row label="Documentos do carro" value={jo.docs_status === 'kept' ? 'Ficaram na oficina — a devolver na entrega' : jo.docs_status === 'client' ? 'O cliente levou' : 'O carro não tem'} />}
        {jo.wants_old_parts != null && (
          <Row label="Quer as peças antigas?" value={jo.wants_old_parts ? 'Sim — guardar e devolver' : 'Não'} />
        )}
      </div>

      {/* Verificação de sistemas à entrada — é isto que responde a
          "o ar condicionado já não funcionava quando o carro chegou". */}
      {sysEntries.length > 0 && (
        <div className="det-section">
          <div className="det-section-title">Sistemas verificados à entrada</div>
          <div className="sys-det">
            {sysEntries.map(([nome, estado]) => (
              <div key={nome} className={`sys-det-row v-${estado}`}>
                <span className="sys-det-name">{nome}</span>
                <span className="sys-det-val">
                  <i className={`ti ${estado === 'ok' ? 'ti-check' : estado === 'fail' ? 'ti-x' : 'ti-minus'}`} aria-hidden="true"></i>
                  {estado === 'ok' ? 'Funciona' : estado === 'fail' ? 'Não funciona' : 'Não testado'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {jo.entry_pending_reason && (
        <div className="det-section">
          <div className="det-section-title">Entrada incompleta</div>
          <Row label="Motivo" value={jo.entry_pending_reason} />
          <Row label="Completada" value={jo.entry_completed_at ? fmt(jo.entry_completed_at) : 'Ainda não'} />
          {jo.entry_completed_by_name && <Row label="Por" value={jo.entry_completed_by_name} />}
        </div>
      )}

      {damages.length > 0 && (
        <div className="det-section">
          <div className="det-section-title">Danos registados</div>
          {damages.map((d, i) => (
            <div key={i} className="review-damage">
              <span className="review-damage-n">{i + 1}</span>
              <span>{d.area}{d.note ? ` — ${d.note}` : ''}</span>
            </div>
          ))}
        </div>
      )}

      {jo.photos && jo.photos.length > 0 && (
        <div className="det-section">
          <div className="det-section-title">
            Fotos da entrada ({jo.photos.length})
            {emFalta.length > 0 && <span className="fotos-falta">{emFalta.length} em falta</span>}
          </div>

          {/* Obrigatórias, pela ordem em que se tiram, com o nome à vista.
              Sem legenda ninguém sabe qual é a bateria no meio de 14 miniaturas
              — nem repara se falta alguma. */}
          <div className="foto-grid">
            {ALL_ZONES.map(z => {
              const p = porZona[z.key]
              return p?.url ? (
                <button key={z.key} className="foto-card" onClick={() => setPhoto(p.url)}>
                  <img src={p.url} alt={z.label} />
                  <span className="foto-nome">{z.label}</span>
                </button>
              ) : (
                <div key={z.key} className="foto-card vazio">
                  <span className="foto-icon"><i className="ti ti-camera-off" aria-hidden="true"></i></span>
                  <span className="foto-nome">{z.label}</span>
                </div>
              )
            })}
          </div>

          {outras.length > 0 && (
            <>
              <div className="foto-sub">Outras fotos ({outras.length})</div>
              <div className="foto-grid">
                {outras.map((p: any) => (
                  <button key={p.id} className="foto-card" onClick={() => setPhoto(p.url)}>
                    <img src={p.url} alt={zoneName(p.zone)} />
                    <span className="foto-nome">{zoneName(p.zone)}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {(jo.historico?.length > 0) && (
        <div className="det-section">
          <div className="det-section-title">Outras visitas deste carro ({jo.historico.length})</div>
          <div className="hist-list">
            {jo.historico.map((h: any) => {
              const its = asArr(h.intentions)
              return (
                <button key={h.id} className="hist-row" onClick={() => onOpenOther?.(h.id)}>
                  <div className="hist-main">
                    <div className="hist-top">
                      <span className="hist-num">{h.number}</span>
                      <span className={`status s-${h.status}`}>{STATUS_LABEL[h.status] || h.status}</span>
                    </div>
                    <div className="hist-sub">
                      {h.received_at ? fmt(h.received_at) : 'Sem data'}
                      {h.km_entry != null ? ` · ${MZmt(h.km_entry)} km` : ''}
                    </div>
                    {h.delivered_at && (
                      <div className="hist-sub">
                        Entregue a {dataPt(dataLocal(new Date(h.delivered_at)))}
                        {h.warranty_until ? ` · garantia de mão-de-obra até ${dataPt(h.warranty_until)}${h.warranty_km_until != null ? ` ou ${kmPt(h.warranty_km_until)}` : ''}` : ''}
                      </div>
                    )}
                    {its.length > 0 && <div className="hist-what">{its.join(' · ')}</div>}
                  </div>
                  <i className="ti ti-chevron-right" aria-hidden="true"></i>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {(jo.idDocViewUrl || jo.signer_bi_number) && (
        <div className="det-section">
          <div className="det-section-title">Documento de identificação</div>
          {jo.signer_bi_number && <Row label="Número" value={jo.signer_bi_number} />}
          {jo.idDocViewUrl && (
            <button className="det-iddoc" onClick={() => setPhoto(jo.idDocViewUrl)} title="Ver documento">
              <img src={jo.idDocViewUrl} alt="Documento de identificação" />
            </button>
          )}
        </div>
      )}

      {(jo.terms_accepted_at || jo.non_runner_accepted_at) && (
        <div className="det-section">
          <div className="det-section-title">Termos aceites</div>
          {jo.terms_accepted_at && (
            <Row label={`Termos gerais${jo.terms_version ? ` (v${jo.terms_version})` : ''}`} value={fmt(jo.terms_accepted_at)} />
          )}
          {jo.non_runner_accepted_at && (
            <Row label="Termos de veículo sem funcionar" value={fmt(jo.non_runner_accepted_at)} />
          )}
        </div>
      )}

      {jo.signatureViewUrl && (
        <div className="det-section">
          <div className="det-section-title">Assinatura do cliente</div>
          <img src={jo.signatureViewUrl} alt="assinatura" className="det-signature" />
          {jo.terms_version && <p className="det-notes">Termos v{jo.terms_version} · aceites em {fmt(jo.terms_accepted_at)}</p>}
        </div>
      )}

      {!isDraft && jo.signed_at && (
        <button className="btn-ghost" style={{ width: '100%', justifyContent: 'center', marginTop: 8 }}
          onClick={async () => { try { const r = await api(`/api/v1/receptions/${joId}/pdf`); if (r.url) window.open(r.url, '_blank') } catch { alert('Não foi possível abrir o PDF.') } }}>
          <i className="ti ti-file-type-pdf" aria-hidden="true"></i> Ver documento de entrada (PDF)
        </button>
      )}

      {/* Eliminação */}
      {jo.deletion_status === 'pending' ? (
        <div className="del-pending">
          <div className="del-pending-head"><i className="ti ti-clock-exclamation" aria-hidden="true"></i> Eliminação pendente de aprovação</div>
          <p className="det-notes">Motivo: {jo.deletion_reason}{jo.deletion_requested_by_name ? ` · pedido por ${jo.deletion_requested_by_name}` : ''}</p>
          {isOwner && (
            <div className="rec-nav">
              <button className="btn-ghost danger" onClick={async () => { if (confirm('Recusar o pedido de eliminação?')) { try { await api(`/api/v1/receptions/${joId}/decide-deletion`, { method: 'POST', body: JSON.stringify({ approve: false }) }); onBack() } catch { alert('Erro.') } } }}>Recusar</button>
              <button className="btn-primary" onClick={async () => { if (confirm('Aprovar a eliminação? A entrada será cancelada.')) { try { await api(`/api/v1/receptions/${joId}/decide-deletion`, { method: 'POST', body: JSON.stringify({ approve: true }) }); onBack() } catch { alert('Erro.') } } }}>Aprovar eliminação</button>
            </div>
          )}
        </div>
      ) : showDelForm ? (
        <div className="del-form">
          <label className="fl">Motivo da eliminação <span className="req">*</span></label>
          <input value={delReason} onChange={e => setDelReason(e.target.value)} placeholder="ex: entrada duplicada, dados errados…" />
          <div className="rec-nav">
            <button className="btn-ghost" onClick={() => setShowDelForm(false)}>Voltar</button>
            <button className="btn-primary" disabled={!delReason.trim()} onClick={async () => {
              try {
                await api(`/api/v1/receptions/${joId}/request-deletion`, { method: 'POST', body: JSON.stringify({ reason: delReason }) })
                alert(isOwner ? 'Pedido registado. Como dono, podes aprová-lo já.' : 'Pedido de eliminação enviado para aprovação.')
                setShowDelForm(false); setDelReason('')
                api(`/api/v1/receptions/${joId}`).then(setJo).catch(() => {})
              } catch (e: any) { alert(e?.message || 'Não foi possível pedir a eliminação.') }
            }}>Pedir eliminação</button>
          </div>
        </div>
      ) : (
        <button className="btn-ghost danger" style={{ width: '100%', justifyContent: 'center', marginTop: 8 }} onClick={() => setShowDelForm(true)}>
          <i className="ti ti-trash" aria-hidden="true"></i> {isOwner ? 'Eliminar entrada' : 'Pedir eliminação'}
        </button>
      )}
    </main>
  )
}

// ── COMPLETAR ENTRADA (km + painel que ficaram pendentes) ────
// A entrada fechou e assinou sem o km porque o carro não ligava.
// O cliente já foi — o carro está cá. Aqui acaba-se o que faltava.
function CompleteEntry({ joId, onBack, onDone }: { joId: string; onBack: () => void; onDone: () => void }) {
  const [jo, setJo] = useState<any>(null)
  const [km, setKm] = useState('')
  const [shots, setShots] = useState<Record<string, Blob>>({})
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const pendingZone = useRef<string | null>(null)

  const load = () => api(`/api/v1/receptions/${joId}`).then(setJo).catch(() => {})
  useEffect(() => { load() }, [joId])

  // Que fotos do painel já lá estão (podem ter sido tiradas noutra sessão)
  const already = new Set<string>((jo?.photos || []).map((p: any) => p.zone))
  const missing = DASH_ZONES.filter(z => !already.has(z.key) && !shots[z.key])
  const kmJaLa = jo?.km_entry != null            // pode já ter sido registado
  const canSave = missing.length === 0 && (kmJaLa || (V.km(km) && km.trim().length > 0))

  const takePhoto = (zone: string) => { pendingZone.current = zone; fileRef.current?.click() }
  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; const zone = pendingZone.current
    if (!f || !zone) return
    const img = await compressImage(f)
    setShots(s => ({ ...s, [zone]: img }))
    e.target.value = ''
  }

  const save = async () => {
    if (!canSave || busy) return
    setBusy(true); setErr(null)
    try {
      for (const [zone, blob] of Object.entries(shots)) {
        if (already.has(zone)) continue
        await uploadPhoto(joId, zone, blob, { isRequired: true })
      }
      await api(`/api/v1/receptions/${joId}/complete-entry`, {
        method: 'POST', body: JSON.stringify({ kmEntry: km ? parseInt(km, 10) : undefined }),
      })
      onDone()
    } catch (e: any) { setErr(e?.message || 'Não foi possível completar.') }
    finally { setBusy(false) }
  }

  if (!jo) return <main className="reception"><p className="empty">A carregar…</p></main>

  return (
    <main className="reception">
      <input ref={fileRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={onFile} />
      <div className="rec-top" style={{ marginBottom: 16 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Recepções</button>
        <h2 style={{ margin: 0, fontSize: 18 }}>Completar entrada</h2><span />
      </div>

      <div className="pending-box">
        <div className="pending-head"><i className="ti ti-camera-off" aria-hidden="true"></i> Ficou por registar à entrada</div>
        {jo.entry_pending_reason
          ? <p>Motivo: <strong>{jo.entry_pending_reason}</strong></p>
          : <p>Esta entrada foi selada sem todas as fotos obrigatórias.</p>}
        <p>Falta{missing.length === 1 ? '' : 'm'} {missing.length} foto{missing.length === 1 ? '' : 's'} do painel{kmJaLa ? '' : ' e o km'}. Assim que estiver{missing.length === 1 ? '' : 'em'}, a OS pode arrancar.</p>
      </div>

      <div className="sign-summary">
        <div><strong>{jo.number}</strong> · {jo.plate} · {jo.brand} {jo.model}</div>
        <div className="hint">Entrou em {jo.received_at ? new Date(jo.received_at).toLocaleDateString('pt-PT') : '—'}</div>
      </div>

      {kmJaLa ? (
        <div className="sign-summary" style={{ marginTop: 16 }}>
          <div>Km já registados: <strong>{MZmt(jo.km_entry)} km</strong></div>
        </div>
      ) : (
        <>
          <label className="fl" style={{ marginTop: 16 }}>Km actuais <span className="req">*</span></label>
          <input inputMode="numeric" pattern="[0-9]*" aria-label="Quilómetros actuais" value={km} onChange={e => setKm(soDigitos(e.target.value))} placeholder="ex: 87340" />
          {km.length > 0 && !V.km(km) && <div className="field-warn">Km inválidos.</div>}
        </>
      )}

      <label className="fl" style={{ marginTop: 16 }}>Painel e conta-km <span className="req">*</span></label>
      <div className="dash-grid">
        {DASH_ZONES.map(z => {
          const have = already.has(z.key) || !!shots[z.key]
          return (
            <button key={z.key} className={`photo-slot dash ${have ? 'done' : ''}`} onClick={() => takePhoto(z.key)}>
              {shots[z.key] ? <img src={URL.createObjectURL(shots[z.key])} alt="" />
                : have ? <span className="photo-icon"><i className="ti ti-check" aria-hidden="true"></i></span>
                : <span className="photo-icon"><i className="ti ti-camera" aria-hidden="true"></i></span>}
              <span>{z.label}</span>
              {z.hint && <em>{z.hint}</em>}
            </button>
          )
        })}
      </div>

      {err && <div className="field-warn" style={{ marginTop: 12 }}>{err}</div>}

      <button className="btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 18 }}
        disabled={!canSave || busy} onClick={save}>
        {busy ? 'A guardar…' : <>Completar entrada <i className="ti ti-check" aria-hidden="true"></i></>}
      </button>
    </main>
  )
}

// ── MUDAR A MINHA SENHA ──────────────────────────────────────
// Tira à Direcção o trabalho de repor senhas por SQL. Essencial
// antes de qualquer oficina externa entrar.
// ── FILA DE SINCRONIZAÇÃO (o que está preso, e porquê) ───────
// Antes, uma entrada presa na fila era invisível: um contador dizia
// "a sincronizar 1…" para sempre, sem dizer o quê nem porquê. Isto
// abre a caixa — mostra o que falta subir, o erro, e deixa forçar
// o envio ou descartar o que é irrecuperável.
// ── GESTÃO DE TIPOS DE SERVIÇO (só dono) ─────────────────────
// Primeira peça do painel de gestão: a oficina cria, edita e
// desactiva os seus tipos de serviço. Vem com base semeada, mas
// nada fixo. Desactivar não apaga — o histórico mantém-se.
// ── Acompanhamentos de um tipo de serviço ────────────────────
// O que costuma vir com o serviço: relacionados, materiais,
// consumíveis. Só o dono (pricing:manage) põe preço; o custo e o
// resto qualquer um com config gere. É sempre sugestão no uso.
const KIND_LBL: any = { service: 'Serviço relacionado', material: 'Material', consumable: 'Consumível' }
const KIND_ICON: any = { service: 'ti-tool', material: 'ti-droplet', consumable: 'ti-spray' }

function Accompaniments({ typeId, typeName, say }: { typeId: string; typeName: string; say: (k: 'err' | 'ok', t: string) => void }) {
  const [rows, setRows] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [novo, setNovo] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const podePreco = useSession(s => s.can)('pricing:manage')

  const load = () => {
    setLoading(true)
    api(`/api/v1/service-types/${typeId}/accompaniments`).then(r => setRows(r.data || [])).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(load, [typeId])

  const criar = async () => {
    if (!novo || novo.label.trim().length < 1) return
    setBusy(true)
    try {
      await api(`/api/v1/service-types/${typeId}/accompaniments`, { method: 'POST', body: JSON.stringify({
        kind: novo.kind, label: novo.label.trim(),
        defaultQty: novo.defaultQty ? parseFloat(novo.defaultQty) : null,
        unit: novo.unit || null,
        defaultPrice: novo.defaultPrice ? parseFloat(novo.defaultPrice) : null,
      }) })
      setNovo(null); load()
    } catch (e: any) { say('err', e?.message || 'Não foi possível guardar.') }
    finally { setBusy(false) }
  }
  const remover = async (aid: string) => {
    try { await api(`/api/v1/service-types/accompaniments/${aid}`, { method: 'PATCH', body: JSON.stringify({ active: false }) }); load() }
    catch { say('err', 'Não foi possível remover.') }
  }

  return (
    <div className="accomp">
      <div className="accomp-head">O que costuma vir com “{typeName}”</div>
      <p className="accomp-hint">Isto é lembrado quando se adiciona o serviço a um carro — sempre por confirmação.</p>

      {loading && <p className="hint">A carregar…</p>}
      {!loading && rows.length === 0 && !novo && <p className="hint">Ainda nada. Acrescenta o que costuma acompanhar este serviço.</p>}

      {rows.map((r: any) => (
        <div key={r.id} className="accomp-row">
          <i className={`ti ${KIND_ICON[r.kind]}`} aria-hidden="true"></i>
          <div className="accomp-info">
            <div className="accomp-label">{r.label}
              {r.default_qty && <span className="accomp-qty">{r.default_qty}{r.unit ? ` ${r.unit}` : ''}</span>}
            </div>
            <div className="accomp-meta">{KIND_LBL[r.kind]}{r.default_price != null ? ` · ${r.default_price} MT` : ''}</div>
          </div>
          <button className="mdl-edit" onClick={() => remover(r.id)} title="Remover"><i className="ti ti-x" aria-hidden="true"></i></button>
        </div>
      ))}

      {novo ? (
        <div className="accomp-form">
          <div className="seg-row" style={{ marginBottom: 8 }}>
            {['service', 'material', 'consumable'].map(k => (
              <button key={k} className={`seg ${novo.kind === k ? 'on' : ''}`} onClick={() => setNovo({ ...novo, kind: k })}>{KIND_LBL[k]}</button>
            ))}
          </div>
          <input placeholder={novo.kind === 'consumable' ? 'ex: Consumíveis diversos' : novo.kind === 'material' ? 'ex: Líquido de refrigeração' : 'ex: Mudança de óleo'}
            value={novo.label} onChange={e => setNovo({ ...novo, label: e.target.value })} autoFocus />
          {novo.kind === 'material' && (
            <div className="accomp-form-row">
              <input type="number" inputMode="decimal" placeholder="qtd" value={novo.defaultQty || ''} onChange={e => setNovo({ ...novo, defaultQty: e.target.value })} style={{ flex: 1 }} />
              <input placeholder="unidade (L, un)" value={novo.unit || ''} onChange={e => setNovo({ ...novo, unit: e.target.value })} style={{ flex: 1 }} />
            </div>
          )}
          {podePreco && (
            <MoneyInput placeholder="preço ao cliente — opcional" value={novo.defaultPrice || ''} onChange={v => setNovo({ ...novo, defaultPrice: v })} style={{ marginTop: 8 }} />
          )}
          <div className="wf-nav" style={{ marginTop: 10 }}>
            <button className="btn-ghost btn-sm" onClick={() => setNovo(null)}>Cancelar</button>
            <button className="btn-primary btn-sm" disabled={busy || novo.label.trim().length < 1} onClick={criar}>Acrescentar</button>
          </div>
        </div>
      ) : (
        <button className="accomp-add" onClick={() => setNovo({ kind: 'material', label: '', defaultQty: '', unit: '', defaultPrice: '' })}>
          <i className="ti ti-plus" aria-hidden="true"></i> Acrescentar
        </button>
      )}
    </div>
  )
}

function ServiceTypes({ onBack }: { onBack: () => void }) {
  const [types, setTypes] = useState<any[]>([])
  const [editing, setEditing] = useState<any>(null)   // tipo a editar, ou {} para novo
  const [name, setName] = useState('')
  const [presence, setPresence] = useState('leaves')
  const [allowQuick, setAllowQuick] = useState(false)
  const [directo, setDirecto] = useState(false)      // serviço directo: não passa pelo diagnóstico (v123)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string } | null>(null)
  const [accompFor, setAccompFor] = useState<string | null>(null)

  const load = () => api('/api/v1/service-types?all=1').then(r => setTypes(r.data || [])).catch(() => {})
  useEffect(() => { load() }, [])

  const openNew = () => { setEditing({}); setName(''); setPresence('leaves'); setAllowQuick(false); setDirecto(false) }
  const openEdit = (t: any) => { setEditing(t); setName(t.name); setPresence(t.client_presence); setAllowQuick(!!t.allows_quick_entry); setDirecto(!!t.skips_diagnosis) }
  const close = () => { setEditing(null); setName(''); setPresence('leaves'); setAllowQuick(false); setDirecto(false) }

  const save = async () => {
    if (name.trim().length < 2) return
    setBusy(true); setMsg(null)
    try {
      if (editing.id) await api(`/api/v1/service-types/${editing.id}`, { method: 'PATCH', body: JSON.stringify({ name, clientPresence: presence, allowsQuickEntry: allowQuick, skipsDiagnosis: directo }) })
      else await api('/api/v1/service-types', { method: 'POST', body: JSON.stringify({ name, clientPresence: presence, allowsQuickEntry: allowQuick, skipsDiagnosis: directo }) })
      close(); await load()
    } catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não foi possível guardar.' }) }
    finally { setBusy(false) }
  }

  const toggleActive = async (t: any) => {
    try { await api(`/api/v1/service-types/${t.id}`, { method: 'PATCH', body: JSON.stringify({ active: !t.active }) }); await load() }
    catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Erro.' }) }
  }

  return (
    <main className="reception">
      <div className="rec-top" style={{ marginBottom: 16 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Início</button>
        <h2 style={{ margin: 0, fontSize: 18 }}>Tipos de serviço</h2><span />
      </div>

      {msg && <Banner msg={msg} onClose={() => setMsg(null)} />}

      {editing ? (
        <div className="task-form">
          <div className="form-mode"><i className="ti ti-tool" aria-hidden="true"></i> {editing.id ? 'Editar tipo' : 'Novo tipo de serviço'}</div>
          <label className="fl">Nome <span className="req">*</span></label>
          <input value={name} onChange={e => setName(e.target.value)} placeholder="ex: Reprogramação / Remap" />

          <label className="fl" style={{ marginTop: 14 }}>Por omissão, o cliente…</label>
          <div className="seg-row">
            <button className={`seg ${presence === 'waits' ? 'on' : ''}`} onClick={() => setPresence('waits')}>Espera pelo carro</button>
            <button className={`seg ${presence === 'leaves' ? 'on' : ''}`} onClick={() => setPresence('leaves')}>Deixa o carro</button>
          </div>

          <label className="fl" style={{ marginTop: 14 }}>Modo de entrada</label>
          <button className={`chk ${allowQuick ? 'on' : ''}`} style={{ width: '100%', justifyContent: 'flex-start' }} onClick={() => setAllowQuick(!allowQuick)}>
            <span className="chk-box">{allowQuick && <i className="ti ti-check" aria-hidden="true"></i>}</span>
            Permite entrada rápida
          </button>
          <p className="hint" style={{ marginTop: 6 }}>Por omissão, todos os serviços fazem entrada completa (14 fotos e checklist). Liga isto só para serviços rápidos onde a ficha completa é dispensável. Basta um serviço não permitir rápida para o carro todo ir pela completa.</p>

          <label className="fl" style={{ marginTop: 14 }}>Diagnóstico</label>
          <button className={`chk st-directo ${directo ? 'on' : ''}`} role="switch" aria-checked={directo} style={{ width: '100%', justifyContent: 'flex-start' }} onClick={() => setDirecto(!directo)}>
            <span className="chk-box">{directo && <i className="ti ti-check" aria-hidden="true"></i>}</span>
            Serviço directo, sem diagnóstico
          </button>
          <p className="hint" style={{ marginTop: 6 }}>Para o que o cliente pede e não tem nada a diagnosticar (um remap, por exemplo). Um carro que venha só para serviços directos vai da entrada direito ao orçamento: sem scan obrigatório, sem queixas e sem causas. Se vier também para um serviço que passa pelo diagnóstico, faz o diagnóstico.</p>

          <div className="rec-nav">
            <button className="btn-ghost" onClick={close}>Cancelar</button>
            <button className="btn-primary" disabled={busy || name.trim().length < 2} onClick={save}>
              {busy ? 'A guardar…' : editing.id ? 'Guardar' : 'Criar tipo'}
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="hint" style={{ marginBottom: 14 }}>
            Estes são os serviços que a oficina oferece. Aparecem à entrada, para o Yury escolher.
            Desactivar um tipo tira-o da lista de escolha, mas mantém o histórico dos carros que já o usaram.
          </p>
          <button className="btn-primary" style={{ width: '100%', justifyContent: 'center', marginBottom: 16 }} onClick={openNew}>
            <i className="ti ti-plus" aria-hidden="true"></i> Novo tipo de serviço
          </button>

          <div className="stype-list">
            {types.map(t => (
              <div key={t.id} className={`stype-row-wrap ${!t.active ? 'off' : ''}`}>
                <div className="stype-row">
                <div className="stype-main" onClick={() => openEdit(t)}>
                  <div className="stype-name">{t.name}{!t.active && <span className="stype-off-tag">desactivado</span>}</div>
                  <div className="stype-sub">Por omissão: {t.client_presence === 'waits' ? 'cliente espera' : 'deixa o carro'}{t.allows_quick_entry ? ' · permite rápida' : ' · entrada completa'}{t.skips_diagnosis ? ' · directo, sem diagnóstico' : ''}</div>
                </div>
                <button className="btn-ghost btn-sm" onClick={() => setAccompFor(accompFor === t.id ? null : t.id)} title="O que costuma vir com este serviço">
                  <i className="ti ti-list-details" aria-hidden="true"></i>
                </button>
                <button className="btn-ghost btn-sm" onClick={() => toggleActive(t)} title={t.active ? 'Desactivar' : 'Reactivar'}>
                  <i className={`ti ${t.active ? 'ti-eye-off' : 'ti-eye'}`} aria-hidden="true"></i>
                </button>
                </div>
              {accompFor === t.id && <Accompaniments typeId={t.id} typeName={t.name} say={(k, tx) => setMsg({ kind: k, text: tx })} />}
            </div>
          ))}
          </div>
        </>
      )}
    </main>
  )
}

// ── GESTÃO DE TIPOS DE SERVIÇO acaba aqui ────────────────────
// ── CIRCUITO PPI — inspeção com autosave (nada se perde) ─────
// Cada campo guarda-se assim que perde o foco ou muda. Se o
// telemóvel morre a meio, o que já foi metido está no servidor.
// ── MENU DE PPIs — lista de todas as inspeções ───────────────
function PPIList({ onBack, onOpen }: { onBack: () => void; onOpen: (joId: string) => void }) {
  const [rows, setRows] = useState<any[]>([])
  const [filtro, setFiltro] = useState<'' | 'in_progress' | 'done'>('')
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)

  const carregar = () => {
    setLoading(true)
    api(`/api/v1/ppi${filtro ? `?status=${filtro}` : ''}`)
      .then(r => { setRows(r.inspections || []); setErr(null) })
      .catch(e => setErr(e?.message || 'Não foi possível carregar as inspeções.'))
      .finally(() => setLoading(false))
  }
  useEffect(carregar, [filtro])

  const nivelLabel = (l: string) => l === 'basic' ? 'Básico' : l === 'standard' ? 'Standard' : 'Premium'
  const fmtData = (s: string) => { try { return new Date(s).toLocaleDateString('pt-PT', { day: '2-digit', month: 'short' }) } catch { return '' } }

  return (
    <main className="reception">
      <div className="rec-top" style={{ marginBottom: 14 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Voltar</button>
        <h2 style={{ margin: 0, fontSize: 18 }}>Inspeções PPI</h2><span />
      </div>

      <div className="ppi-filter">
        <button className={`ppi-filter-btn ${filtro === '' ? 'on' : ''}`} onClick={() => setFiltro('')}>Todas</button>
        <button className={`ppi-filter-btn ${filtro === 'in_progress' ? 'on' : ''}`} onClick={() => setFiltro('in_progress')}>Em curso</button>
        <button className={`ppi-filter-btn ${filtro === 'done' ? 'on' : ''}`} onClick={() => setFiltro('done')}>Concluídas</button>
      </div>

      {loading && <p className="hint" style={{ marginTop: 20 }}>A carregar…</p>}
      {err && <div className="pending-box"><p style={{ color: 'var(--danger)' }}>{err}</p></div>}
      {!loading && !err && rows.length === 0 && (
        <div className="empty-state" style={{ marginTop: 30 }}>
          <i className="ti ti-clipboard-list" aria-hidden="true" style={{ fontSize: 32, color: 'var(--ink-3)' }}></i>
          <p className="hint">Ainda não há inspeções {filtro === 'done' ? 'concluídas' : filtro === 'in_progress' ? 'em curso' : ''}.</p>
        </div>
      )}

      {!loading && rows.map(r => (
        <button key={r.id} className="ppi-row" onClick={() => onOpen(r.job_order_id || r.jo_id)}>
          <div className="ppi-row-main">
            <div className="ppi-row-veh">{r.plate} · {r.brand} {r.model}</div>
            <div className="ppi-row-sub">{r.customer_name} · {r.jo_number}</div>
          </div>
          <div className="ppi-row-side">
            <span className={`ppi-badge ${r.status === 'done' ? 'done' : 'prog'}`}>
              {r.status === 'done' ? 'Concluída' : 'Em curso'}
            </span>
            <span className="ppi-row-lvl">{nivelLabel(r.level)}</span>
            <span className="ppi-row-date">{fmtData(r.done_at || r.started_at)}</span>
          </div>
        </button>
      ))}
    </main>
  )
}

// ── Passo 1 do workflow PPI: caracterização do veículo ───────
// Condiciona o resto do circuito (nos pacotes seguintes). Um ecrã,
// guiado, otimizado para telemóvel — o padrão do novo workflow.
// ── Novidades: página completa ───────────────────────────────
function UpdatesPage({ onBack }: { onBack: () => void }) {
  const [rows, setRows] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    api('/api/v1/updates').then(r => setRows(r.updates || [])).catch(() => {}).finally(() => setLoading(false))
  }, [])
  const data = (s: string) => { try { return new Date(s).toLocaleDateString('pt-PT', { day: '2-digit', month: 'long', year: 'numeric' }) } catch { return '' } }
  return (
    <main className="reception">
      <div className="rec-top" style={{ marginBottom: 14 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Voltar</button>
        <h2 style={{ margin: 0, fontSize: 18 }}>Novidades</h2><span />
      </div>
      {loading && <p className="hint">A carregar…</p>}
      {!loading && rows.length === 0 && <p className="hint">Ainda não há novidades registadas.</p>}
      {rows.map((u, i) => (
        <div key={i} className="upd-card">
          <div className="upd-head">
            <span className="upd-title">{u.title}</span>
            <span className="upd-meta">{u.version} · {data(u.released_at)}</span>
          </div>
          <ul className="upd-items">
            {(u.items || []).map((it: string, j: number) => <li key={j}>{it}</li>)}
          </ul>
        </div>
      ))}
    </main>
  )
}

// ── Novidades: popup do que mudou desde a última visita ──────
function UpdatesPopup({ updates, primeiraVez, onClose }: { updates: any[]; primeiraVez: boolean; onClose: () => void }) {
  return (
    <div className="upd-overlay" onClick={onClose}>
      <div className="upd-modal" onClick={e => e.stopPropagation()}>
        <div className="upd-modal-head">
          <i className="ti ti-sparkles" aria-hidden="true"></i>
          <h3>{primeiraVez ? 'O que há de novo' : `Novidades desde a tua última visita`}</h3>
        </div>
        <p className="upd-modal-sub">
          {updates.length === 1 ? '1 atualização' : `${updates.length} atualizações`} — em resumo:
        </p>
        <div className="upd-modal-body">
          {updates.map((u, i) => (
            <div key={i} className="upd-modal-item">
              <div className="upd-modal-title">{u.title}</div>
              <ul>{(u.items || []).slice(0, 3).map((it: string, j: number) => <li key={j}>{it}</li>)}</ul>
            </div>
          ))}
        </div>
        <button className="btn-primary" style={{ width: '100%', justifyContent: 'center' }} onClick={onClose}>
          Percebi
        </button>
      </div>
    </div>
  )
}

// Parâmetros do template: nível + caracterização (o que não se
// aplica ao carro nem chega a aparecer no circuito).
function paramsTemplate(insp: any) {
  const p = new URLSearchParams()
  p.set('level', insp.level || 'standard')
  if (insp.fuel_type) p.set('fuel', insp.fuel_type)
  if (insp.drivetrain) p.set('drivetrain', insp.drivetrain)
  return p.toString()
}

// ── Gestão do modelo de PPI (secções → pontos → campos) ──────
// Só o dono. Permite editar tudo sem migrations: nomes, dicas,
// níveis, obrigatórios e a que carros cada ponto se aplica.
// Nada se apaga — desativa-se, para não órfãos nas inspeções.
const NIVEIS_LBL: any = { basic: 'Básico', standard: 'Standard', premium: 'Premium' }
const TIPOS_LBL: any = { state: 'Estado', number: 'Número', text: 'Texto', photo: 'Foto', file: 'Ficheiro' }
const FUEL_OPS = [['gasolina', 'Gasolina'], ['diesel', 'Diesel'], ['hibrido', 'Híbrido'], ['eletrico', 'Elétrico']]
const DRIVE_OPS = [['2wd', '2WD'], ['4x4_desligavel', '4x4 desligável'], ['4x4_permanente', '4x4 permanente']]

function PPIModel({ onBack }: { onBack: () => void }) {
  const [tree, setTree] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string } | null>(null)
  const [aberta, setAberta] = useState<string | null>(null)
  const [edit, setEdit] = useState<any>(null)   // { tipo, id?, dados }
  const [busy, setBusy] = useState(false)

  const carregar = () => {
    setLoading(true)
    api('/api/v1/ppi/model')
      .then(r => setTree(r.sections || []))
      .catch(e => setMsg({ kind: 'err', text: e?.message || 'Não foi possível carregar o modelo.' }))
      .finally(() => setLoading(false))
  }
  useEffect(carregar, [])

  const gravar = async () => {
    if (!edit) return
    setBusy(true)
    const { tipo, id, dados } = edit
    try {
      const base = '/api/v1/ppi/model'
      if (tipo === 'section') {
        if (id) await api(`${base}/section/${id}`, { method: 'PATCH', body: JSON.stringify(dados) })
        else await api(`${base}/section`, { method: 'POST', body: JSON.stringify(dados) })
      } else if (tipo === 'point') {
        if (id) await api(`${base}/point/${id}`, { method: 'PATCH', body: JSON.stringify(dados) })
        else await api(`${base}/point`, { method: 'POST', body: JSON.stringify(dados) })
      } else {
        if (id) await api(`${base}/field/${id}`, { method: 'PATCH', body: JSON.stringify(dados) })
        else await api(`${base}/field`, { method: 'POST', body: JSON.stringify(dados) })
      }
      setEdit(null); carregar()
      setMsg({ kind: 'ok', text: 'Guardado.' })
    } catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não foi possível guardar.' }) }
    finally { setBusy(false) }
  }

  const campo = (label: string, node: any) => (
    <div className="mdl-f"><label className="fl">{label}</label>{node}</div>
  )

  const formEdit = () => {
    if (!edit) return null
    const d = edit.dados
    const set = (k: string, v: any) => setEdit({ ...edit, dados: { ...d, [k]: v } })
    const toggleLista = (k: string, val: string) => {
      const atual: string[] = d[k] || []
      set(k, atual.includes(val) ? atual.filter(x => x !== val) : [...atual, val])
    }
    return (
      <div className="mdl-form">
        <div className="mdl-form-head">
          {edit.id ? 'Editar' : 'Novo'} {edit.tipo === 'section' ? 'secção' : edit.tipo === 'point' ? 'ponto' : 'campo'}
        </div>

        {edit.tipo === 'field'
          ? campo('Nome do campo', <input value={d.label || ''} onChange={e => set('label', e.target.value)} placeholder="ex: Profundidade do piso" />)
          : campo('Nome', <input value={d.name || ''} onChange={e => set('name', e.target.value)} placeholder={edit.tipo === 'section' ? 'ex: Travões' : 'ex: Travão de mão'} />)}

        {edit.tipo === 'field' && (
          <>
            {campo('Tipo', (
              <div className="seg-row">
                {Object.keys(TIPOS_LBL).map(t => (
                  <button key={t} className={`seg ${d.fieldType === t ? 'on' : ''}`} onClick={() => set('fieldType', t)}>{TIPOS_LBL[t]}</button>
                ))}
              </div>
            ))}
            {d.fieldType === 'number' && campo('Unidade', <input value={d.unit || ''} onChange={e => set('unit', e.target.value)} placeholder="mm, V, bar, cv" />)}
            <button className={`chk ${d.required ? 'on' : ''}`} style={{ width: '100%', justifyContent: 'flex-start', marginTop: 8 }}
              onClick={() => set('required', !d.required)}>
              <span className="chk-box">{d.required && <i className="ti ti-check" aria-hidden="true"></i>}</span>
              Obrigatório — a inspeção não fecha sem isto
            </button>
          </>
        )}

        {edit.tipo !== 'field' && campo('A partir de que nível aparece', (
          <div className="seg-row">
            {Object.keys(NIVEIS_LBL).map(n => (
              <button key={n} className={`seg ${d.minLevel === n ? 'on' : ''}`} onClick={() => set('minLevel', n)}>{NIVEIS_LBL[n]}</button>
            ))}
          </div>
        ))}

        {edit.tipo === 'point' && (
          <>
            {campo('Dica de inspeção (como e onde testar)', (
              <textarea rows={4} value={d.hint || ''} onChange={e => set('hint', e.target.value)}
                placeholder="ex: Mede nas portas, capô e tejadilho, e sobretudo nas junções com os para-choques..." />
            ))}
            {campo('Só se aplica a estes combustíveis', (
              <div className="mdl-chips">
                {FUEL_OPS.map(([v, l]) => (
                  <button key={v} className={`mdl-chip ${(d.appliesFuel || []).includes(v) ? 'on' : ''}`} onClick={() => toggleLista('appliesFuel', v)}>{l}</button>
                ))}
              </div>
            ))}
            {campo('Só se aplica a estas trações', (
              <div className="mdl-chips">
                {DRIVE_OPS.map(([v, l]) => (
                  <button key={v} className={`mdl-chip ${(d.appliesDrivetrain || []).includes(v) ? 'on' : ''}`} onClick={() => toggleLista('appliesDrivetrain', v)}>{l}</button>
                ))}
              </div>
            ))}
            <p className="hint">Nada escolhido = aplica-se a todos os carros.</p>
          </>
        )}

        {campo('Ordem', <input type="number" value={d.sortOrder ?? 0} onChange={e => set('sortOrder', parseInt(e.target.value || '0', 10))} />)}

        {edit.id && (
          <button className={`chk ${d.active === false ? '' : 'on'}`} style={{ width: '100%', justifyContent: 'flex-start', marginTop: 8 }}
            onClick={() => set('active', d.active === false ? true : false)}>
            <span className="chk-box">{d.active !== false && <i className="ti ti-check" aria-hidden="true"></i>}</span>
            Ativo {d.active === false && '— desativado, deixa de aparecer nas inspeções novas'}
          </button>
        )}

        <div className="wf-nav" style={{ marginTop: 12 }}>
          <button className="btn-ghost" onClick={() => setEdit(null)}>Cancelar</button>
          <button className="btn-primary" disabled={busy} onClick={gravar}>{busy ? 'A guardar…' : 'Guardar'}</button>
        </div>
      </div>
    )
  }

  return (
    <main className="reception">
      <div className="rec-top" style={{ marginBottom: 10 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Voltar</button>
        <h2 style={{ margin: 0, fontSize: 18 }}>Modelo de inspeção</h2><span />
      </div>
      {msg && <Banner msg={msg} onClose={() => setMsg(null)} />}
      <p className="hint" style={{ marginBottom: 12 }}>
        O que aqui mudares aplica-se às inspeções novas. As já feitas ficam como estavam.
      </p>

      {loading && <p className="hint">A carregar…</p>}

      {!loading && edit && edit.tipo === 'section' && !edit.id && formEdit()}

      {!loading && tree.map((s: any) => (
        <div key={s.id} className={`mdl-sec ${s.active ? '' : 'off'}`}>
          <button className="mdl-sec-head" onClick={() => setAberta(aberta === s.id ? null : s.id)}>
            <span className="mdl-sec-name">{s.name}</span>
            <span className="mdl-badge">{NIVEIS_LBL[s.min_level]}</span>
            {!s.active && <span className="mdl-off">desativada</span>}
            <span className="mdl-count">{s.points.filter((p: any) => p.active).length}</span>
            <i className={`ti ti-chevron-${aberta === s.id ? 'up' : 'down'}`} aria-hidden="true"></i>
          </button>

          {aberta === s.id && (
            <div className="mdl-sec-body">
              <div className="mdl-actions">
                <button className="btn-ghost btn-sm" onClick={() => setEdit({ tipo: 'section', id: s.id, dados: { name: s.name, minLevel: s.min_level, sortOrder: s.sort_order, active: s.active } })}>
                  <i className="ti ti-pencil" aria-hidden="true"></i> Editar secção
                </button>
                <button className="btn-ghost btn-sm" onClick={() => setEdit({ tipo: 'point', dados: { sectionId: s.id, name: '', minLevel: s.min_level, sortOrder: (s.points.length + 1) * 10, hint: '' } })}>
                  <i className="ti ti-plus" aria-hidden="true"></i> Novo ponto
                </button>
              </div>
              {edit && edit.tipo === 'section' && edit.id === s.id && formEdit()}
              {edit && edit.tipo === 'point' && !edit.id && edit.dados.sectionId === s.id && formEdit()}

              {s.points.map((p: any) => (
                <div key={p.id} className={`mdl-pt ${p.active ? '' : 'off'}`}>
                  <div className="mdl-pt-head">
                    <span className="mdl-pt-name">{p.name}</span>
                    <span className="mdl-badge">{NIVEIS_LBL[p.min_level]}</span>
                    {!p.active && <span className="mdl-off">desativado</span>}
                    <button className="mdl-edit" onClick={() => setEdit({ tipo: 'point', id: p.id, dados: { name: p.name, minLevel: p.min_level, sortOrder: p.sort_order, active: p.active, hint: p.hint || '', appliesFuel: p.applies_fuel || [], appliesDrivetrain: p.applies_drivetrain || [] } })}>
                      <i className="ti ti-pencil" aria-hidden="true"></i>
                    </button>
                  </div>
                  {(p.applies_fuel || p.applies_drivetrain) && (
                    <div className="mdl-aplica">
                      só: {[...(p.applies_fuel || []), ...(p.applies_drivetrain || [])].join(', ')}
                    </div>
                  )}
                  {p.hint && <div className="mdl-hint">{p.hint.length > 120 ? p.hint.slice(0, 120) + '…' : p.hint}</div>}
                  <div className="mdl-fields">
                    {p.fields.map((f: any) => (
                      <button key={f.id} className={`mdl-fld ${f.active ? '' : 'off'}`}
                        onClick={() => setEdit({ tipo: 'field', id: f.id, dados: { label: f.label, fieldType: f.field_type, unit: f.unit || '', required: f.required, sortOrder: f.sort_order, active: f.active, hint: f.hint || '' } })}>
                        {f.label}
                        <span className="mdl-fld-t">{TIPOS_LBL[f.field_type]}</span>
                        {f.required && <span className="mdl-fld-r">obrig.</span>}
                      </button>
                    ))}
                    <button className="mdl-fld add" onClick={() => setEdit({ tipo: 'field', dados: { pointId: p.id, label: '', fieldType: 'state', required: false, sortOrder: (p.fields.length + 1) * 10 } })}>
                      <i className="ti ti-plus" aria-hidden="true"></i> campo
                    </button>
                  </div>
                  {edit && edit.tipo === 'point' && edit.id === p.id && formEdit()}
                  {edit && edit.tipo === 'field' && (edit.id ? p.fields.some((f: any) => f.id === edit.id) : edit.dados.pointId === p.id) && formEdit()}
                </div>
              ))}
            </div>
          )}
        </div>
      ))}

      {!loading && (
        <button className="btn-ghost" style={{ width: '100%', justifyContent: 'center', marginTop: 12 }}
          onClick={() => setEdit({ tipo: 'section', dados: { name: '', minLevel: 'basic', sortOrder: (tree.length + 1) * 10 } })}>
          <i className="ti ti-plus" aria-hidden="true"></i> Nova secção
        </button>
      )}
    </main>
  )
}

// ── Fornecedores (lista simples, só dono) ────────────────────
// ── Tabela de preços de um fornecedor ────────────────────────
function SupplierPrices({ supplierId, say }: { supplierId: string; say: (k: 'err' | 'ok', t: string) => void }) {
  const [rows, setRows] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [novo, setNovo] = useState<{ label: string; price: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = () => { setLoading(true); api(`/api/v1/suppliers/${supplierId}/prices`).then(r => setRows(r.prices || [])).catch(() => {}).finally(() => setLoading(false)) }
  useEffect(load, [supplierId])

  const criar = async () => {
    if (!novo || novo.label.trim().length < 1 || !novo.price) return
    setBusy(true)
    try { await api(`/api/v1/suppliers/${supplierId}/prices`, { method: 'POST', body: JSON.stringify({ label: novo.label.trim(), price: parseFloat(novo.price) }) }); setNovo(null); load() }
    catch (e: any) { say('err', e?.message || 'Não foi possível guardar.') }
    finally { setBusy(false) }
  }
  const remover = async (pid: string) => {
    try { await api(`/api/v1/suppliers/prices/${pid}`, { method: 'PATCH', body: JSON.stringify({ active: false }) }); load() }
    catch { say('err', 'Não foi possível remover.') }
  }

  return (
    <div className="supp-prices">
      <div className="supp-prices-head">Preços habituais</div>
      {loading ? <p className="hint">A carregar…</p> : rows.length === 0 && !novo ? (
        <p className="hint">Sem preços definidos. Acrescenta o que este fornecedor costuma cobrar.</p>
      ) : rows.map((p: any) => (
        <div key={p.id} className="supp-price-row">
          <span className="supp-price-label">{p.label}</span>
          <span className="supp-price-val">{p.price} MT</span>
          <button className="mdl-edit" onClick={() => remover(p.id)} title="Remover"><i className="ti ti-x" aria-hidden="true"></i></button>
        </div>
      ))}
      {novo ? (
        <div className="supp-price-form">
          <input placeholder="trabalho (ex: Skim de discos)" value={novo.label} onChange={e => setNovo({ ...novo, label: e.target.value })} autoFocus />
          <MoneyInput placeholder="preço" value={novo.price} onChange={v => setNovo({ ...novo, price: v })} />
          <div className="wf-nav" style={{ marginTop: 8 }}>
            <button className="btn-ghost btn-sm" onClick={() => setNovo(null)}>Cancelar</button>
            <button className="btn-primary btn-sm" disabled={busy || !novo.label.trim() || !novo.price} onClick={criar}>Guardar</button>
          </div>
        </div>
      ) : (
        <button className="accomp-add" onClick={() => setNovo({ label: '', price: '' })}><i className="ti ti-plus" aria-hidden="true"></i> Acrescentar preço</button>
      )}
    </div>
  )
}

function SuppliersPage({ onBack }: { onBack: () => void }) {
  const [rows, setRows] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string } | null>(null)
  const [novo, setNovo] = useState<{ name: string; contact: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [pricesFor, setPricesFor] = useState<string | null>(null)

  const carregar = () => {
    setLoading(true)
    api('/api/v1/suppliers').then(r => setRows(r.suppliers || [])).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(carregar, [])

  const criar = async () => {
    if (!novo || novo.name.trim().length < 1) return
    setBusy(true)
    try {
      await api('/api/v1/suppliers', { method: 'POST', body: JSON.stringify({ name: novo.name.trim(), contact: novo.contact || null }) })
      setNovo(null); carregar(); setMsg({ kind: 'ok', text: 'Fornecedor criado.' })
    } catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não foi possível criar.' }) }
    finally { setBusy(false) }
  }
  const desativar = async (id: string) => {
    try { await api(`/api/v1/suppliers/${id}`, { method: 'PATCH', body: JSON.stringify({ active: false }) }); carregar() }
    catch { setMsg({ kind: 'err', text: 'Não foi possível remover.' }) }
  }

  return (
    <main className="reception">
      <div className="rec-top" style={{ marginBottom: 12 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Voltar</button>
        <h2 style={{ margin: 0, fontSize: 18 }}>Fornecedores</h2><span />
      </div>
      {msg && <Banner msg={msg} onClose={() => setMsg(null)} />}
      <p className="hint" style={{ marginBottom: 12 }}>Os sítios para onde envias serviços terceirizados (como o skim dos discos) e onde deixas carros.</p>

      {loading && <p className="hint">A carregar…</p>}
      {!loading && rows.length === 0 && !novo && <p className="hint">Ainda não há fornecedores.</p>}

      {rows.map((s: any) => (
        <div key={s.id} className="supp-row-wrap">
          <div className="supp-row">
            <div><div className="supp-name">{s.name}</div>{s.contact && <div className="supp-contact">{s.contact}</div>}</div>
            <button className="btn-ghost btn-sm" onClick={() => setPricesFor(pricesFor === s.id ? null : s.id)} title="Tabela de preços">
              <i className="ti ti-currency-dollar" aria-hidden="true"></i>
            </button>
            <button className="mdl-edit" onClick={() => desativar(s.id)} title="Remover"><i className="ti ti-trash" aria-hidden="true"></i></button>
          </div>
          {pricesFor === s.id && <SupplierPrices supplierId={s.id} say={(k, tx) => setMsg({ kind: k, text: tx })} />}
        </div>
      ))}

      {novo ? (
        <div className="mdl-form">
          <div className="mdl-form-head">Novo fornecedor</div>
          <div className="mdl-f"><label className="fl">Nome</label><input value={novo.name} onChange={e => setNovo({ ...novo, name: e.target.value })} placeholder="ex: Retífica Central" autoFocus /></div>
          <div className="mdl-f"><label className="fl">Contacto (opcional)</label><input value={novo.contact} onChange={e => setNovo({ ...novo, contact: e.target.value })} placeholder="telefone, WhatsApp" /></div>
          <div className="wf-nav">
            <button className="btn-ghost" onClick={() => setNovo(null)}>Cancelar</button>
            <button className="btn-primary" disabled={busy || novo.name.trim().length < 1} onClick={criar}>Guardar</button>
          </div>
        </div>
      ) : (
        <button className="btn-ghost" style={{ width: '100%', justifyContent: 'center', marginTop: 12 }} onClick={() => setNovo({ name: '', contact: '' })}>
          <i className="ti ti-plus" aria-hidden="true"></i> Novo fornecedor
        </button>
      )}

      <ForaListaConferir say={(k, t) => setMsg({ kind: k, text: t })} />
    </main>
  )
}

function PPICharacterise({ insp, busy, onBack, onSave }: {
  insp: any; busy: boolean; onBack: () => void
  onSave: (fuel: string | null, drive: string | null, gear: string | null) => void
}) {
  const [fuel, setFuel] = useState<string | null>(insp.fuel_type || null)
  const [drive, setDrive] = useState<string | null>(insp.drivetrain || null)
  const [gear, setGear] = useState<string | null>(insp.gearbox || null)

  const Opt = ({ val, cur, set, label, icon }: any) => (
    <button className={`char-opt ${cur === val ? 'on' : ''}`} onClick={() => set(cur === val ? null : val)}>
      {icon && <i className={`ti ${icon}`} aria-hidden="true"></i>}
      <span>{label}</span>
    </button>
  )

  return (
    <main className="reception">
      <div className="rec-top" style={{ marginBottom: 12 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Voltar</button>
        <h2 style={{ margin: 0, fontSize: 18 }}>Caracterização</h2><span />
      </div>

      <div className="char-veh">{insp.plate} · {insp.brand} {insp.model}</div>
      <div className="wf-step"><span className="wf-step-num">Passo 1</span> de que carro estamos a falar?</div>

      <div className="char-group">
        <label className="fl">Combustível</label>
        <div className="char-opts">
          <Opt val="gasolina" cur={fuel} set={setFuel} label="Gasolina" icon="ti-gas-station" />
          <Opt val="diesel" cur={fuel} set={setFuel} label="Diesel" icon="ti-gas-station" />
          <Opt val="hibrido" cur={fuel} set={setFuel} label="Híbrido" icon="ti-battery-charging" />
          <Opt val="eletrico" cur={fuel} set={setFuel} label="Elétrico" icon="ti-bolt" />
        </div>
      </div>

      <div className="char-group">
        <label className="fl">Tração</label>
        <div className="char-opts char-opts-1">
          <Opt val="2wd" cur={drive} set={setDrive} label="2 rodas motrizes (2WD)" icon="ti-car" />
          <Opt val="4x4_desligavel" cur={drive} set={setDrive} label="4x4 desligável (part-time)" icon="ti-car-4wd" />
          <Opt val="4x4_permanente" cur={drive} set={setDrive} label="4x4 permanente (full-time)" icon="ti-car-4wd" />
        </div>
        {drive === '4x4_desligavel' && <p className="hint" style={{ marginTop: 6 }}>Dá para dyno: desengata-se a tração e testa-se como 2WD.</p>}
        {drive === '4x4_permanente' && <p className="hint" style={{ marginTop: 6 }}>Não vai ao dyno 2WD — a potência avalia-se por outros meios.</p>}
        {drive === '4x4' && <p className="hint" style={{ marginTop: 6 }}>Registo antigo sem detalhe — escolhe se é desligável ou permanente.</p>}
      </div>

      <div className="char-group">
        <label className="fl">Caixa <span className="opt-tag">opcional</span></label>
        <div className="char-opts">
          <Opt val="manual" cur={gear} set={setGear} label="Manual" />
          <Opt val="automatica" cur={gear} set={setGear} label="Automática" />
        </div>
      </div>

      <button className="btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 20 }}
        disabled={busy || !fuel || !drive}
        onClick={() => onSave(fuel, drive, gear)}>
        {busy ? 'A guardar…' : 'Continuar para a inspeção'} <i className="ti ti-arrow-right" aria-hidden="true"></i>
      </button>
      {(!fuel || !drive) && <p className="hint" style={{ marginTop: 8, textAlign: 'center' }}>Escolhe pelo menos o combustível e a tração.</p>}
    </main>
  )
}

// ── Circuito da inspeção PPI (v112) ───────────────────────────
// Um ponto de cada vez: responde-se e a app passa sozinha ao seguinte.
// Tudo o que a oficina exige tem de ter resposta para fechar; um problema
// pede foto ou nota. O que não chegar ao servidor fica guardado no
// telemóvel e volta a ser enviado sozinho.
function PPICircuit({ joId, onBack }: { joId: string; onBack: () => void }) {
  const [insp, setInsp] = useState<any>(null)
  const [tree, setTree] = useState<any[]>([])
  const [answers, setAnswers] = useState<Record<string, any>>({})
  const [saving, setSaving] = useState<Record<string, boolean>>({})
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string } | null>(null)
  const [stepIdx, setStepIdx] = useState(0)          // secção actual; tree.length = rever e concluir
  const [openPt, setOpenPt] = useState<string | null>(null)   // ponto aberto
  const [extras, setExtras] = useState<Record<string, any[]>>({})   // fotos adicionais por campo
  const [pend, setPend] = useState<Record<string, any>>({})   // respostas por enviar (rede falhou)
  const [fotosPend, setFotosPend] = useState(0)      // fotos por enviar
  const [shareBusy, setShareBusy] = useState(false)
  const [charBusy, setCharBusy] = useState(false)
  const [showChar, setShowChar] = useState(false)
  const [ask, setAsk] = useState<any>(null)
  const [fechando, setFechando] = useState(false)
  const [resumoCli, setResumoCli] = useState('')     // resumo para o cliente (topo do relatório)
  const [resumoGuardado, setResumoGuardado] = useState<'' | 'a-guardar' | 'ok' | 'erro'>('')
  const canShare = useSession(s => s.can)('config:manage')   // só o dono
  const ansRef = useRef<Record<string, any>>({}); ansRef.current = answers
  const pendRef = useRef<Record<string, any>>({}); pendRef.current = pend
  const filaFotos = useRef<{ fieldId: string; pointId: string; file: File }[]>([])
  const aEnviar = useRef(false)
  const chavePend = (id: string) => `ppi-pend-${id}`

  const guardaPend = (id: string, p: Record<string, any>) => {
    setPend(p)
    try { Object.keys(p).length ? localStorage.setItem(chavePend(id), JSON.stringify(p)) : localStorage.removeItem(chavePend(id)) } catch { /* sem armazenamento: fica só em memória */ }
  }

  // ── Estado de cada ponto: o que falta para contar como respondido ──
  const regras = insp?.rules || { requireStates: true, evidence: 'bad_fair' }
  const exigeProva: string[] = regras.evidence === 'bad' ? ['mau'] : regras.evidence === 'bad_fair' ? ['mau', 'aceitavel'] : []
  const cheio = (f: any, A = answers, X = extras) => { const a = A[f.id]; return !!(a && (a.state || (a.number != null && a.number !== '') || (a.text || '').trim() || a.url || a.path)) || (X[f.id] || []).length > 0 }
  const faltaDoPonto = (p: any, A = answers, X = extras): { kind: 'required' | 'state' | 'evidence'; txt: string } | null => {
    for (const f of p.fields) {
      if (f.required && !cheio(f, A, X)) return { kind: 'required', txt: f.field_type === 'photo' ? 'Falta a foto' : `Falta: ${f.label}` }
      if (regras.requireStates && f.field_type === 'state' && !A[f.id]?.state) return { kind: 'state', txt: 'Por responder' }
    }
    const problema = p.fields.some((f: any) => f.field_type === 'state' && exigeProva.includes(A[f.id]?.state))
    const deProva = p.fields.filter((f: any) => ['photo', 'file', 'text'].includes(f.field_type))
    if (problema && deProva.length && !deProva.some((f: any) => cheio(f, A, X))) return { kind: 'evidence', txt: 'Falta foto ou nota do problema' }
    return null
  }
  const temObrigacao = (p: any) => p.fields.some((f: any) => f.required || (regras.requireStates && f.field_type === 'state'))
  const faltasDaSeccao = (s: any, A = answers, X = extras) => s.points.filter((p: any) => faltaDoPonto(p, A, X))
  const primeiraSeccaoComFalta = (t: any[], A: Record<string, any>, X: Record<string, any[]>) => { const i = t.findIndex(s => faltasDaSeccao(s, A, X).length > 0); return i < 0 ? t.length : i }

  const irPara = (si: number, pid?: string | null) => {
    setStepIdx(si)
    const sec = tree[si]
    const alvo = pid !== undefined ? pid : sec ? (faltasDaSeccao(sec)[0]?.id ?? null) : null
    setOpenPt(alvo)
    setTimeout(() => {
      const el = alvo ? document.getElementById(`ppi-pt-${alvo}`) : null
      if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); else window.scrollTo(0, 0)
      document.querySelector('.ppi-sec.on')?.scrollIntoView({ inline: 'center', block: 'nearest' })
    }, 60)
  }

  // ── Carregar ────────────────────────────────────────────────
  useEffect(() => {
    api('/api/v1/ppi/start', { method: 'POST', body: JSON.stringify({ jobOrderId: joId, level: 'standard' }) })
      .then(async (i) => {
        // A inspeção primeiro: é dela que vem a caracterização, e é a
        // caracterização que decide o que o modelo mostra.
        const full = await api(`/api/v1/ppi/${i.id}`)
        const tpl = await api(`/api/v1/ppi/template?${paramsTemplate(full)}`)
        const map: Record<string, any> = {}
        for (const a of (full.answers || [])) if (a.field_id) map[a.field_id] = { state: a.value_state, number: a.value_number, text: a.value_text, url: a.value_url, path: a.value_path }
        // O que ficou por enviar da última vez (rede falhou): repõe no ecrã e volta a enviar.
        let p: Record<string, any> = {}
        try { p = JSON.parse(localStorage.getItem(chavePend(full.id)) || '{}') || {} } catch { p = {} }
        for (const [fid, b] of Object.entries<any>(p)) map[fid] = { ...map[fid], state: b.valueState, number: b.valueNumber, text: b.valueText }
        const ex: Record<string, any[]> = {}
        for (const at of (full.attachments || [])) if (at.field_id) (ex[at.field_id] ||= []).push({ id: at.id, url: at.url })
        const t = tpl.sections || []
        setInsp(full); setTree(t); setAnswers(map); setExtras(ex); setPend(p); setResumoCli(full.summary_note || '')
        if (!full.characterised_at && full.status !== 'done') setShowChar(true)
        // Retoma onde ficou: a primeira secção com alguma coisa por responder.
        const R = full.rules || { requireStates: true, evidence: 'bad_fair' }
        const falta = (s: any) => s.points.some((pt: any) => pt.fields.some((f: any) => {
          const a = map[f.id], ok = !!(a && (a.state || a.number != null || (a.text || '').trim() || a.url || a.path)) || (ex[f.id] || []).length > 0
          return (f.required && !ok) || (R.requireStates && f.field_type === 'state' && !a?.state)
        }))
        const si = full.status === 'done' ? t.length : (() => { const k = t.findIndex(falta); return k < 0 ? t.length : k })()
        setStepIdx(si)
        const sec = t[si]
        if (sec) setOpenPt((sec.points.find((pt: any) => pt.fields.some((f: any) => { const a = map[f.id]; return (f.required && !(a && (a.url || a.path || a.state || a.number != null || (a.text || '').trim())) && !(ex[f.id] || []).length) || (R.requireStates && f.field_type === 'state' && !a?.state) })) || sec.points[0])?.id ?? null)
      })
      .catch(e => setMsg({ kind: 'err', text: e?.message || 'Não foi possível abrir a inspeção.' }))
  }, [joId])

  // ── Guardar uma resposta (com reenvio automático) ───────────
  const enviar = async (fieldId: string, body: any): Promise<boolean> => {
    try {
      await api(`/api/v1/ppi/${insp.id}/answer`, { method: 'PUT', body: JSON.stringify(body) })
      if (pendRef.current[fieldId]) { const p = { ...pendRef.current }; delete p[fieldId]; pendRef.current = p; guardaPend(insp.id, p) }
      return true
    } catch (e: any) {
      // Erro do servidor que repetir não resolve: avisa e não insiste.
      if (e?.status && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status)) {
        if (pendRef.current[fieldId]) { const p = { ...pendRef.current }; delete p[fieldId]; pendRef.current = p; guardaPend(insp.id, p) }
        setMsg({ kind: 'err', text: e?.message || 'Uma resposta não foi aceite.' })
        return false
      }
      const p = { ...pendRef.current, [fieldId]: body }; pendRef.current = p; guardaPend(insp.id, p)
      return false
    }
  }

  const saveField = async (fieldId: string, pointId: string, patch: any) => {
    const cur = { ...(ansRef.current[fieldId] || {}), ...patch }
    const novo = { ...ansRef.current, [fieldId]: cur }
    ansRef.current = novo; setAnswers(novo)
    setSaving(s => ({ ...s, [fieldId]: true }))
    await enviar(fieldId, {
      fieldId, pointId,
      valueState: cur.state ?? null,
      valueNumber: cur.number != null && cur.number !== '' && !isNaN(Number(cur.number)) ? Number(cur.number) : null,
      valueText: cur.text ?? null,
    })
    setSaving(s => ({ ...s, [fieldId]: false }))
  }

  // Depois de responder: se o ponto ficou completo, passa ao seguinte por responder.
  const avancaSeCompleto = (pt: any) => {
    const sec = tree[stepIdx]; if (!sec) return
    if (faltaDoPonto(pt, ansRef.current, extrasRef.current)) return
    const i = sec.points.findIndex((p: any) => p.id === pt.id)
    const resto = [...sec.points.slice(i + 1), ...sec.points.slice(0, i)]
    const prox = resto.find((p: any) => faltaDoPonto(p, ansRef.current, extrasRef.current))
    setTimeout(() => {
      setOpenPt(prox ? prox.id : null)
      if (prox) setTimeout(() => document.getElementById(`ppi-pt-${prox.id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60)
    }, 320)
  }
  const extrasRef = useRef<Record<string, any[]>>({}); extrasRef.current = extras

  // ── Fotos: mais leves, e voltam a tentar se a rede falhar ───
  const subirFoto = async (fieldId: string, pointId: string, file: File): Promise<boolean> => {
    try {
      const corpo: Blob = file.type.startsWith('image/') ? await compressImage(file) : file
      const tipo = corpo.type || file.type || 'application/octet-stream'
      const pre = await api(`/api/v1/ppi/${insp.id}/attach/presign`, { method: 'POST', body: JSON.stringify({ fieldId, contentType: tipo }) })
      const up = await fetch(pre.uploadUrl, { method: 'PUT', headers: { 'Content-Type': tipo }, body: corpo })
      if (!up.ok) throw new Error('upload')
      if (!ansRef.current[fieldId]?.url && !ansRef.current[fieldId]?.path) {
        // Primeira foto do campo: fica como principal.
        await api(`/api/v1/ppi/${insp.id}/answer`, { method: 'PUT', body: JSON.stringify({
          fieldId, pointId, valuePath: pre.path,
          valueState: ansRef.current[fieldId]?.state ?? null, valueText: ansRef.current[fieldId]?.text ?? null,
          valueNumber: ansRef.current[fieldId]?.number != null && ansRef.current[fieldId]?.number !== '' ? Number(ansRef.current[fieldId].number) : null }) })
        const full = await api(`/api/v1/ppi/${insp.id}`)
        const a = (full.answers || []).find((x: any) => x.field_id === fieldId)
        const novo = { ...ansRef.current, [fieldId]: { ...ansRef.current[fieldId], url: a?.value_url || URL.createObjectURL(corpo), path: pre.path } }
        ansRef.current = novo; setAnswers(novo)
      } else {
        const att = await api(`/api/v1/ppi/${insp.id}/attachments`, { method: 'POST', body: JSON.stringify({ fieldId, pointId, path: pre.path }) })
        const nx = { ...extrasRef.current, [fieldId]: [...(extrasRef.current[fieldId] || []), { id: att.id, url: att.url }] }
        extrasRef.current = nx; setExtras(nx)
      }
      return true
    } catch { return false }
  }
  const attach = async (pt: any, fieldId: string, file: File) => {
    setSaving(s => ({ ...s, [fieldId]: true }))
    const ok = await subirFoto(fieldId, pt.id, file)
    setSaving(s => ({ ...s, [fieldId]: false }))
    if (ok) { if (!pt.fields.some((f: any) => f.field_type === 'state')) avancaSeCompleto(pt) }
    else { filaFotos.current.push({ fieldId, pointId: pt.id, file }); setFotosPend(filaFotos.current.length) }
  }

  const reenviar = async () => {
    if (aEnviar.current || !insp) return
    aEnviar.current = true
    try {
      for (const [fid, body] of Object.entries<any>({ ...pendRef.current })) { if (!(await enviar(fid, body))) break }
      while (filaFotos.current.length) {
        const f = filaFotos.current[0]
        if (!(await subirFoto(f.fieldId, f.pointId, f.file))) break
        filaFotos.current.shift(); setFotosPend(filaFotos.current.length)
      }
    } finally { aEnviar.current = false }
  }
  const porEnviar = Object.keys(pend).length + fotosPend
  useEffect(() => {
    if (!insp || porEnviar === 0) return
    const t = setInterval(reenviar, 8000)
    window.addEventListener('online', reenviar)
    return () => { clearInterval(t); window.removeEventListener('online', reenviar) }
  }, [insp?.id, porEnviar])
  useEffect(() => { if (insp && Object.keys(pendRef.current).length) reenviar() }, [insp?.id])

  const removerExtra = async (fieldId: string, attId: string) => {
    try {
      await api(`/api/v1/ppi/${insp.id}/attachments/${attId}`, { method: 'DELETE' })
      setExtras(prev => ({ ...prev, [fieldId]: (prev[fieldId] || []).filter((x: any) => x.id !== attId) }))
    } catch { setMsg({ kind: 'err', text: 'Não foi possível remover a foto.' }) }
  }

  const guardarCaracterizacao = async (fuel: string | null, drive: string | null, gear: string | null) => {
    setCharBusy(true)
    try {
      await api(`/api/v1/ppi/${insp.id}/characterise`, { method: 'PUT', body: JSON.stringify({ fuelType: fuel, drivetrain: drive, gearbox: gear }) })
      const atualizado = { ...insp, fuel_type: fuel, drivetrain: drive, gearbox: gear, characterised_at: new Date().toISOString() }
      setInsp(atualizado)
      // A caracterização muda o que se aplica: recarregar o circuito.
      try {
        const tpl = await api(`/api/v1/ppi/template?${paramsTemplate(atualizado)}`)
        const t = tpl.sections || []
        setTree(t)
        const si = primeiraSeccaoComFalta(t, ansRef.current, extrasRef.current)
        setStepIdx(si); setOpenPt(t[si] ? (faltasDaSeccao(t[si])[0]?.id ?? t[si].points[0]?.id ?? null) : null)
      } catch { /* mantém o circuito actual se falhar */ }
      setShowChar(false); window.scrollTo(0, 0)
    } catch { setMsg({ kind: 'err', text: 'Não foi possível guardar a caracterização.' }) }
    finally { setCharBusy(false) }
  }

  const guardarResumo = async () => {
    if ((insp.summary_note || '') === resumoCli.trim()) return
    setResumoGuardado('a-guardar')
    try {
      await api(`/api/v1/ppi/${insp.id}/summary`, { method: 'PUT', body: JSON.stringify({ text: resumoCli.trim() || null }) })
      setInsp({ ...insp, summary_note: resumoCli.trim() || null }); setResumoGuardado('ok')
    } catch { setResumoGuardado('erro') }
  }

  const linkActivo = !!(insp?.share_token && insp?.share_expires_at && new Date(insp.share_expires_at) > new Date())
  const copiarLink = () => {
    const url = `${window.location.origin}/r/${insp.share_token}`
    navigator.clipboard?.writeText(url).then(() => setMsg({ kind: 'ok', text: 'Link copiado.' })).catch(() => setMsg({ kind: 'ok', text: url }))
  }
  const criarLink = async (days: number) => {
    setShareBusy(true)
    try {
      const r = await api(`/api/v1/ppi/${insp.id}/share`, { method: 'POST', body: JSON.stringify({ days }) })
      const url = `${window.location.origin}/r/${r.token}`
      setInsp({ ...insp, share_token: r.token, share_expires_at: r.expiresAt })
      try { await navigator.clipboard.writeText(url); setMsg({ kind: 'ok', text: `Link copiado. Válido ${days} dias.` }) }
      catch { setMsg({ kind: 'ok', text: url }) }
    } catch { setMsg({ kind: 'err', text: 'Não foi possível criar o link.' }) }
    finally { setShareBusy(false) }
  }
  const revogar = async () => {
    setAsk(null); setShareBusy(true)
    try {
      await api(`/api/v1/ppi/${insp.id}/share`, { method: 'DELETE' })
      setInsp({ ...insp, share_token: null, share_expires_at: null })
      setMsg({ kind: 'ok', text: 'Link revogado.' })
    } catch { setMsg({ kind: 'err', text: 'Não foi possível revogar.' }) }
    finally { setShareBusy(false) }
  }

  const concluir = async () => {
    setFechando(true)
    try {
      await api(`/api/v1/ppi/${insp.id}/done`, { method: 'POST' })
      setInsp({ ...insp, status: 'done' })
      setMsg({ kind: 'ok', text: 'Inspeção concluída. Está tudo guardado.' }); window.scrollTo(0, 0)
    } catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Ainda faltam itens para fechar a inspeção.' }) }
    finally { setFechando(false) }
  }

  const STATES = [
    { v: 'bom', label: 'Bom', cls: 'bom' }, { v: 'aceitavel', label: 'Aceitável', cls: 'acc' },
    { v: 'mau', label: 'Mau', cls: 'mau' }, { v: 'na', label: 'N.A.', cls: 'na' },
  ]

  if (!insp) return (
    <main className="reception"><div className="rec-top"><button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Voltar</button><h2 style={{ margin: 0, fontSize: 18 }}>Inspeção PPI</h2><span /></div>
      {msg ? <Banner msg={msg} onClose={() => setMsg(null)} /> : <p className="hint" style={{ marginTop: 20 }}>A abrir a inspeção…</p>}</main>
  )

  // Passo 1: caracterização do veículo.
  if (showChar) return <PPICharacterise insp={insp} busy={charBusy} onBack={onBack} onSave={guardarCaracterizacao} />

  const obrigados = tree.flatMap((s: any) => s.points.filter(temObrigacao))
  const feitos = obrigados.filter((p: any) => !faltaDoPonto(p)).length
  const todasFaltas = tree.flatMap((s: any, si: number) => faltasDaSeccao(s).map((p: any) => ({ si, sec: s.name, p, f: faltaDoPonto(p)! })))
  const sec = tree[stepIdx]
  const faltasSec = sec ? faltasDaSeccao(sec) : []
  const concluida = insp.status === 'done'

  // Resumo de um ponto fechado: o estado dado, a foto, ou o que falta.
  const resumo = (p: any): { txt: string; cls: string } => {
    const falta = faltaDoPonto(p)
    const st = p.fields.map((f: any) => f.field_type === 'state' ? answers[f.id]?.state : null).filter(Boolean)
    const pior = ['mau', 'aceitavel', 'bom', 'na'].find(v => st.includes(v))
    if (falta && falta.kind !== 'evidence') return { txt: falta.txt, cls: 'falta' }
    if (falta) return { txt: falta.txt, cls: 'prova' }
    if (pior) return { txt: STATES.find(s => s.v === pior)!.label, cls: STATES.find(s => s.v === pior)!.cls }
    if (p.fields.some((f: any) => cheio(f))) return { txt: 'Preenchido', cls: 'bom' }
    return { txt: 'Opcional', cls: 'opc' }
  }

  return (
    <main className="reception ppi-circ">
      <div className="rec-top" style={{ marginBottom: 12 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Voltar</button>
        <h2 style={{ margin: 0, fontSize: 18 }}>Inspeção PPI</h2><span />
      </div>
      {msg && <Banner msg={msg} onClose={() => setMsg(null)} />}

      <div className="ppi-head">
        <div>
          <div className="ppi-veh">{insp.plate} · {insp.brand} {insp.model}</div>
          <div className="ppi-cust">{insp.customer_name} · {insp.jo_number}</div>
        </div>
        <div className="ppi-level">
          {/* O nível fixa-se na entrada — é uma decisão comercial (o cliente pagou um nível). */}
          <span className="ppi-level-fixed">{insp.level === 'basic' ? 'PPI Básico' : insp.level === 'standard' ? 'PPI Standard' : 'PPI Premium'}</span>
        </div>
      </div>
      {insp.characterised_at && (insp.fuel_type || insp.drivetrain) && (
        <div className="char-summary">
          {insp.fuel_type && <span className="char-chip">{insp.fuel_type === 'gasolina' ? 'Gasolina' : insp.fuel_type === 'diesel' ? 'Diesel' : insp.fuel_type === 'hibrido' ? 'Híbrido' : 'Elétrico'}</span>}
          {insp.drivetrain && <span className="char-chip">{insp.drivetrain === '2wd' ? '2WD' : insp.drivetrain === '4x4_desligavel' ? '4x4 desligável' : insp.drivetrain === '4x4_permanente' ? '4x4 permanente' : '4x4'}</span>}
          {insp.gearbox && <span className="char-chip">{insp.gearbox === 'manual' ? 'Manual' : 'Automática'}</span>}
          {!concluida && <button className="char-edit" onClick={() => setShowChar(true)}>Editar</button>}
        </div>
      )}
      <div className="ppi-progress"><div className="ppi-progress-bar" style={{ width: obrigados.length ? `${Math.round(feitos / obrigados.length * 100)}%` : '0%' }} /></div>
      <p className="hint ppi-prog-txt">{feitos} de {obrigados.length} pontos respondidos · guarda-se sozinho</p>

      {porEnviar > 0 && (
        <div className="ppi-pend" role="status">
          <i className="ti ti-cloud-off" aria-hidden="true"></i>
          <span>{porEnviar === 1 ? '1 resposta por enviar' : `${porEnviar} respostas por enviar`} — sem rede. Fica guardado neste telemóvel e a app volta a tentar sozinha.</span>
          <button className="link-btn" onClick={reenviar}>Tentar agora</button>
        </div>
      )}

      {concluida && (
        <div className="ppi-done-bar">
          <div className="ppi-done-label"><i className="ti ti-circle-check" aria-hidden="true"></i> Inspeção concluída</div>
          <div className="ppi-done-actions">
            {canShare && linkActivo && <button className="btn-ghost btn-sm" onClick={copiarLink}><i className="ti ti-copy" aria-hidden="true"></i> Copiar link</button>}
            {canShare && !linkActivo && <button className="btn-primary btn-sm" onClick={() => criarLink(30)} disabled={shareBusy}><i className="ti ti-link" aria-hidden="true"></i> Criar link</button>}
          </div>
        </div>
      )}

      {/* Secções: toca para saltar para qualquer uma */}
      <div className="ppi-secs" role="tablist" aria-label="Secções da inspeção">
        {tree.map((s: any, i: number) => {
          const n = faltasDaSeccao(s).length
          return (
            <button key={s.id} role="tab" aria-selected={i === stepIdx} className={`ppi-sec ${i === stepIdx ? 'on' : ''} ${n === 0 ? 'ok' : ''}`} onClick={() => irPara(i)}>
              {n === 0 ? <i className="ti ti-check" aria-hidden="true"></i> : <span className="ppi-sec-n">{n}</span>}
              {s.name}
            </button>
          )
        })}
        <button role="tab" aria-selected={stepIdx >= tree.length} className={`ppi-sec fim ${stepIdx >= tree.length ? 'on' : ''}`} onClick={() => irPara(tree.length, null)}>
          <i className="ti ti-flag" aria-hidden="true"></i> Concluir
        </button>
      </div>

      {sec ? (
        <>
          <div className="ppi-sec-head">
            <h3>{sec.name}</h3>
            <span>Secção {stepIdx + 1} de {tree.length}</span>
          </div>

          <div className="ppi-pts">
            {sec.points.map((pt: any) => {
              const aberto = openPt === pt.id
              const r = resumo(pt)
              const falta = faltaDoPonto(pt)
              return (
                <div key={pt.id} id={`ppi-pt-${pt.id}`} className={`ppi-pt ${aberto ? 'aberto' : ''} r-${r.cls}`}>
                  <button className="ppi-pt-head" aria-expanded={aberto} onClick={() => setOpenPt(aberto ? null : pt.id)}>
                    <span className="ppi-pt-name">{pt.name}</span>
                    <span className={`ppi-pt-chip c-${r.cls}`}>{r.txt}</span>
                    <i className={`ti ${aberto ? 'ti-chevron-up' : 'ti-chevron-down'}`} aria-hidden="true"></i>
                  </button>
                  {aberto && (
                    <div className="ppi-pt-body">
                      {pt.hint && <div className="ppi-hint"><i className="ti ti-bulb" aria-hidden="true"></i><span>{pt.hint}</span></div>}
                      {pt.fields.map((f: any) => {
                        const a = answers[f.id] || {}
                        const busy = saving[f.id]
                        return (
                          <div key={f.id} className="ppi-field">
                            <label className="ppi-field-label">{f.label}{f.unit ? ` (${f.unit})` : ''}
                              {f.required && <span className="ppi-req">obrigatória</span>}
                              {busy && <span className="ppi-saving">{f.field_type === 'photo' || f.field_type === 'file' ? 'a enviar…' : 'a guardar…'}</span>}
                              {!busy && pend[f.id] && <span className="ppi-saving off">por enviar</span>}</label>
                            {f.hint && <div className="ppi-field-hint">{f.hint}</div>}
                            {f.field_type === 'state' && (
                              <div className="ppi-states">
                                {STATES.map(st => (
                                  <button key={st.v} className={`ppi-state ${st.cls} ${a.state === st.v ? 'on' : ''}`} aria-pressed={a.state === st.v}
                                    onClick={() => { saveField(f.id, pt.id, { state: st.v }); avancaSeCompleto(pt) }}>{st.label}</button>
                                ))}
                              </div>
                            )}
                            {f.field_type === 'number' && (
                              <input type="number" inputMode="decimal" defaultValue={a.number ?? ''} placeholder={f.unit || 'valor'}
                                onBlur={e => { if (String(a.number ?? '') !== e.target.value) saveField(f.id, pt.id, { number: e.target.value }) }} />
                            )}
                            {f.field_type === 'text' && (
                              <textarea rows={2} defaultValue={a.text ?? ''} placeholder="Escreve aqui…"
                                onBlur={e => { if ((a.text ?? '') !== e.target.value) saveField(f.id, pt.id, { text: e.target.value }) }} />
                            )}
                            {(f.field_type === 'photo' || f.field_type === 'file') && (
                              <div className="ppi-attach">
                                <div className="ppi-gallery">
                                  {a.url && (
                                    <div className="ppi-thumb">
                                      <a href={a.url} target="_blank" rel="noreferrer">
                                        {f.field_type === 'photo' ? <img src={a.url} alt="" /> : <span className="ppi-thumb-file"><i className="ti ti-file" aria-hidden="true"></i></span>}
                                      </a>
                                    </div>
                                  )}
                                  {(extras[f.id] || []).map((ex: any) => (
                                    <div key={ex.id} className="ppi-thumb">
                                      <a href={ex.url} target="_blank" rel="noreferrer">
                                        {f.field_type === 'photo' ? <img src={ex.url} alt="" /> : <span className="ppi-thumb-file"><i className="ti ti-file" aria-hidden="true"></i></span>}
                                      </a>
                                      <button className="ppi-thumb-x" aria-label="Remover foto" onClick={() => removerExtra(f.id, ex.id)}><i className="ti ti-x" aria-hidden="true"></i></button>
                                    </div>
                                  ))}
                                  <label className="ppi-add-photo">
                                    <i className={`ti ${f.field_type === 'photo' ? 'ti-camera-plus' : 'ti-file-upload'}`} aria-hidden="true"></i>
                                    <span>{(a.url || (extras[f.id] || []).length) ? 'Mais' : (f.field_type === 'photo' ? 'Foto' : 'Ficheiro')}</span>
                                    <input type="file" accept={f.field_type === 'photo' ? 'image/*' : 'application/pdf,image/*'} {...(f.field_type === 'photo' ? { capture: 'environment' } : {})} style={{ display: 'none' }}
                                      onChange={e => { const file = e.target.files?.[0]; if (file) attach(pt, f.id, file); e.target.value = '' }} />
                                  </label>
                                </div>
                              </div>
                            )}
                          </div>
                        )
                      })}
                      {falta?.kind === 'evidence' && (
                        <div className="ppi-prova" role="status"><i className="ti ti-camera" aria-hidden="true"></i> Marcaste um problema: junta uma foto ou escreve uma nota. É o que o cliente vê no relatório.</div>
                      )}
                      <button className="btn-ghost ppi-pt-next" onClick={() => {
                        const i = sec.points.findIndex((p: any) => p.id === pt.id), prox = sec.points[i + 1]
                        setOpenPt(prox ? prox.id : null)
                        if (prox) setTimeout(() => document.getElementById(`ppi-pt-${prox.id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60)
                      }}>{sec.points[sec.points.length - 1].id === pt.id ? 'Fechar ponto' : 'Ponto seguinte'} <i className="ti ti-arrow-down" aria-hidden="true"></i></button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          <div className="next-bar ppi-bar">
            <div className="ppi-bar-in">
              <button className="btn-next fraco ppi-bar-back" aria-label="Secção anterior" disabled={stepIdx === 0} onClick={() => irPara(stepIdx - 1)}><i className="ti ti-arrow-left" aria-hidden="true"></i></button>
              <div className="next-txt">
                <small>{sec.name}</small>
                {faltasSec.length === 0 ? 'Secção completa' : faltasSec.length === 1 ? 'Falta 1 ponto' : `Faltam ${faltasSec.length} pontos`}
              </div>
              {faltasSec.length > 0 && openPt !== faltasSec[0].id
                ? <button className="btn-next" onClick={() => irPara(stepIdx, faltasSec[0].id)}>Ir ao que falta</button>
                : <button className={`btn-next ${faltasSec.length > 0 ? 'fraco' : ''}`} onClick={() => irPara(stepIdx + 1)}>{stepIdx === tree.length - 1 ? 'Concluir' : 'Seguinte'} <i className="ti ti-arrow-right" aria-hidden="true"></i></button>}
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="ppi-sec-head"><h3>Rever e concluir</h3><span>Último passo</span></div>

          {todasFaltas.length > 0 && !concluida && (
            <div className="warn-box" style={{ marginBottom: 12 }}>
              <div className="warn-box-head"><i className="ti ti-alert-triangle" aria-hidden="true"></i> {todasFaltas.length === 1 ? 'Falta 1 ponto' : `Faltam ${todasFaltas.length} pontos`} para fechar a inspeção</div>
              <div className="falta-list">
                {todasFaltas.slice(0, 8).map((x: any) => (
                  <button key={x.p.id} className="falta-item" onClick={() => irPara(x.si, x.p.id)}>
                    <i className={`ti ${x.f.kind === 'state' ? 'ti-circle-dashed' : 'ti-camera'}`} aria-hidden="true"></i> {x.p.name}
                    <span className="falta-sec">{x.f.kind === 'evidence' ? 'foto ou nota' : x.sec}</span>
                  </button>
                ))}
              </div>
              {todasFaltas.length > 8 && <p style={{ marginTop: 8 }}>…e mais {todasFaltas.length - 8}. Toca numa secção abaixo para continuar.</p>}
            </div>
          )}

          <div className="ppi-rev">
            {tree.map((s: any, i: number) => {
              const n = faltasDaSeccao(s).length
              const prob = s.points.filter((p: any) => p.fields.some((f: any) => f.field_type === 'state' && answers[f.id]?.state === 'mau')).length
              return (
                <button key={s.id} className="ppi-rev-row" onClick={() => irPara(i)}>
                  <i className={`ti ${n === 0 ? 'ti-circle-check' : 'ti-circle-dashed'} ${n === 0 ? 'ok' : 'falta'}`} aria-hidden="true"></i>
                  <span className="ppi-rev-name">{s.name}</span>
                  {prob > 0 && <span className="ppi-pt-chip c-mau">{prob} mau{prob > 1 ? 's' : ''}</span>}
                  <span className="ppi-rev-n">{n === 0 ? 'Completa' : n === 1 ? 'Falta 1' : `Faltam ${n}`}</span>
                </button>
              )
            })}
          </div>

          <div className="ppi-resumo">
            <label className="sec-title" htmlFor="ppi-resumo-txt">Resumo para o cliente <span className="opt-tag">opcional</span></label>
            <p className="hint">Aparece no topo do relatório. Diz em duas ou três frases o que encontraste e o que recomendas.</p>
            <textarea id="ppi-resumo-txt" rows={4} maxLength={1500} value={resumoCli} placeholder="Ex.: Carro bem mantido. Precisa de discos e pastilhas à frente antes de fazer estrada."
              onChange={e => { setResumoCli(e.target.value); setResumoGuardado('') }} onBlur={guardarResumo} />
            {resumoGuardado && <span className={`ppi-resumo-est ${resumoGuardado}`} role="status">{resumoGuardado === 'a-guardar' ? 'A guardar…' : resumoGuardado === 'ok' ? 'Resumo guardado.' : 'O resumo não guardou. Toca fora da caixa para tentar outra vez.'}</span>}
          </div>

          {insp.repair_requested_at && (
            <div className="ppi-pedido" role="status">
              <i className="ti ti-tool" aria-hidden="true"></i>
              <span>O cliente pediu contacto para reparar na oficina, a {new Date(insp.repair_requested_at).toLocaleDateString('pt-PT', { day: 'numeric', month: 'long' })}. O pedido está nas Marcações.</span>
            </div>
          )}

          {!concluida && (
            <button className="btn-primary ppi-concluir" disabled={fechando || todasFaltas.length > 0 || porEnviar > 0} onClick={concluir}>
              {fechando ? 'A concluir…' : porEnviar > 0 ? 'À espera de rede para enviar tudo' : todasFaltas.length > 0 ? 'Ainda faltam pontos' : 'Concluir inspeção'} <i className="ti ti-circle-check" aria-hidden="true"></i>
            </button>
          )}

          {/* Partilha — só o dono. Criar, estender, reabrir, revogar. */}
          {canShare && (
            <div className="share-box">
              <div className="share-head"><i className="ti ti-link" aria-hidden="true"></i> Link do relatório para o cliente</div>
              {linkActivo ? (
                <>
                  <p className="share-status ok">Activo · expira a {new Date(insp.share_expires_at).toLocaleDateString('pt-PT')}</p>
                  <div className="share-actions">
                    <button className="btn-primary btn-sm" onClick={() => window.open(`/r/${insp.share_token}`, '_blank')}><i className="ti ti-eye" aria-hidden="true"></i> Ver relatório</button>
                    <button className="btn-ghost btn-sm" onClick={copiarLink}><i className="ti ti-copy" aria-hidden="true"></i> Copiar</button>
                    <button className="btn-ghost btn-sm" onClick={() => criarLink(30)} disabled={shareBusy}><i className="ti ti-clock-plus" aria-hidden="true"></i> Mais 30 dias</button>
                    <button className="btn-ghost btn-sm danger" onClick={() => setAsk({ text: 'Revogar o link?', detail: 'Quem o tiver deixa de conseguir abrir o relatório.', yes: 'Revogar', danger: true })} disabled={shareBusy}><i className="ti ti-link-off" aria-hidden="true"></i> Revogar</button>
                  </div>
                </>
              ) : insp.share_token ? (
                <>
                  <p className="share-status exp">Expirou {insp.share_expires_at ? `a ${new Date(insp.share_expires_at).toLocaleDateString('pt-PT')}` : ''}</p>
                  <div className="share-actions">
                    <button className="btn-primary btn-sm" onClick={() => criarLink(30)} disabled={shareBusy}><i className="ti ti-refresh" aria-hidden="true"></i> Reabrir por 30 dias</button>
                    <button className="btn-ghost btn-sm" onClick={() => criarLink(7)} disabled={shareBusy}>7 dias</button>
                    <button className="btn-ghost btn-sm" onClick={() => criarLink(90)} disabled={shareBusy}>90 dias</button>
                  </div>
                </>
              ) : (
                <>
                  <p className="share-status">{concluida ? 'Ainda sem link. Cria um para enviar ao cliente.' : 'Podes criar o link quando a inspeção estiver concluída.'}</p>
                  {concluida && (
                    <div className="share-actions">
                      <button className="btn-primary btn-sm" onClick={() => criarLink(30)} disabled={shareBusy}><i className="ti ti-link" aria-hidden="true"></i> {shareBusy ? 'A criar…' : 'Criar link (30 dias)'}</button>
                      <button className="btn-ghost btn-sm" onClick={() => criarLink(7)} disabled={shareBusy}>7 dias</button>
                      <button className="btn-ghost btn-sm" onClick={() => criarLink(90)} disabled={shareBusy}>90 dias</button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}
      <ConfirmBox ask={ask} onYes={revogar} onNo={() => setAsk(null)} />
    </main>
  )
}


function SyncQueue({ onBack, srv }: { onBack: () => void; srv?: { pacote: string | null; visto: boolean } }) {
  const [items, setItems] = useState<any[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [kmEd, setKmEd] = useState<Record<string, string>>({})      // quilómetros a corrigir, por entrada
  const load = () => offline.listQueue().then(setItems)
  useEffect(() => { load() }, [])

  const forcar = async () => {
    setBusy(true); setMsg(null)
    try {
      await lerServidor()
      const r = await offline.syncAll({ manual: true })
      setMsg(r.failed > 0 ? { kind: 'err', text: `${r.ok > 0 ? `${r.ok} enviada(s). ` : ''}O servidor continua a não aceitar ${r.failed === 1 ? 'uma entrada' : `${r.failed} entradas`}: o motivo está escrito em cada uma.` }
        : r.ok > 0 ? { kind: 'ok', text: `${r.ok} enviada(s).` } : { kind: 'ok', text: 'Nada para enviar.' })
      await load()
    } catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não foi possível sincronizar.' }) }
    finally { setBusy(false) }
  }

  const descartar = async (offlineId: string) => {
    if (!confirm('Descartar esta entrada presa? As fotos guardadas por enviar também são apagadas. Não há forma de recuperar depois.')) return
    await offline.discardQueued(offlineId)
    await load()
  }
  const corrigirKm = async (offlineId: string) => {
    const n = parseInt(kmEd[offlineId] || '', 10)
    if (!(n >= 0)) return
    await offline.fixKm(offlineId, n)
    setKmEd(k => ({ ...k, [offlineId]: '' }))
    await forcar()
  }
  const atras = !!srv && servidorParaTras(srv)

  return (
    <main className="reception">
      <div className="rec-top" style={{ marginBottom: 16 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Início</button>
        <h2 style={{ margin: 0, fontSize: 18 }}>Por sincronizar</h2><span />
      </div>

      {items.length === 0 ? (
        <div className="bi-known" style={{ marginTop: 20 }}>
          <i className="ti ti-circle-check" aria-hidden="true"></i> Está tudo sincronizado. Nada preso.
        </div>
      ) : (
        <>
          <p className="hint" style={{ marginBottom: 14 }}>
            Estas entradas ainda não subiram ao servidor. Estão guardadas neste aparelho, com as fotos.
            Em cada uma está escrito porque não subiu.
          </p>
          {atras && (
            <div className="banner err queue-srv" style={{ marginBottom: 14 }}><i className="ti ti-cloud-off" aria-hidden="true"></i>
              <span>O servidor está numa versão anterior à desta aplicação ({srv?.pacote || 'anterior ao v125'}; a aplicação é a {__APP_PACKAGE__}). Até ele actualizar, pode recusar entradas feitas com o que é novo. Quando actualizar, a aplicação volta a tentar sozinha.</span></div>
          )}
          {msg && <div className={`banner ${msg.kind}`} style={{ marginBottom: 14 }}><i className={`ti ${msg.kind === 'err' ? 'ti-alert-circle' : 'ti-info-circle'}`} aria-hidden="true"></i><span>{msg.text}</span></div>}
          <button className="btn-primary" style={{ width: '100%', justifyContent: 'center', marginBottom: 16 }} disabled={busy} onClick={forcar}>
            {busy ? 'A enviar…' : <>Tentar enviar tudo agora <i className="ti ti-cloud-upload" aria-hidden="true"></i></>}
          </button>

          <div className="queue-list">
            {items.map(it => (
              <div key={it.offlineId} className={`queue-card ${it.refused ? 'recusada' : ''}`}>
                <div className="queue-main">
                  <div className="queue-title">{it.cliente} · {it.matricula}</div>
                  <div className="queue-sub">
                    {it.createdAt ? new Date(it.createdAt).toLocaleString('pt-PT') : '—'}
                    {it.fotos > 0 ? ` · ${it.fotos} foto(s)` : ''}
                    {it.attempts > 0 ? ` · ${it.attempts} tentativa(s)` : ''}
                  </div>
                  {it.lastError && <div className="queue-err"><i className="ti ti-alert-triangle" aria-hidden="true"></i> {it.lastError}</div>}
                  {it.refused && <div className="queue-nota">O servidor recebeu esta entrada e não aceitou os dados. Não é falta de rede, por isso deixou de ser tentada sozinha.</div>}
                  {it.refused && (it.fields || []).includes('kmEntry') && (
                    <div className="queue-km">
                      <label className="fl" htmlFor={`fila-km-${it.offlineId}`}>Quilómetros certos{it.kmEntry != null ? ` (está ${String(it.kmEntry).replace('.', ',')})` : ''}</label>
                      <div className="queue-km-linha">
                        <input id={`fila-km-${it.offlineId}`} inputMode="numeric" pattern="[0-9]*" value={kmEd[it.offlineId] || ''} placeholder="ex: 87340"
                          onChange={e => setKmEd(k => ({ ...k, [it.offlineId]: soDigitos(e.target.value) }))} />
                        <button className="btn-primary btn-sm" disabled={busy || !(kmEd[it.offlineId] || '').length} onClick={() => corrigirKm(it.offlineId)}>Corrigir e enviar</button>
                      </div>
                    </div>
                  )}
                </div>
                <button className="btn-ghost btn-sm danger" onClick={() => descartar(it.offlineId)} title="Descartar" aria-label="Descartar esta entrada">
                  <i className="ti ti-trash" aria-hidden="true"></i>
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </main>
  )
}

// ── FILA DE SINCRONIZAÇÃO acaba aqui ─────────────────────────
function ChangePassword({ onBack, forcado }: { onBack: () => void; forcado?: boolean }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  const tooShort = next.length > 0 && next.length < 8
  const mismatch = confirm.length > 0 && next !== confirm
  const canSave = current.length > 0 && next.length >= 8 && next === confirm

  const submit = async () => {
    if (!canSave) return
    setBusy(true); setErr(null)
    try {
      await api('/auth/change-password', { method: 'POST', body: JSON.stringify({ current, next }) })
      setDone(true)
      useSession.getState().setSession({ mustChangePassword: false })
    } catch (e: any) { setErr(e?.message || 'Não foi possível mudar a senha.') }
    finally { setBusy(false) }
  }

  if (done) return (
    <main className="reception">
      <div className="rec-top" style={{ marginBottom: 16 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Início</button>
        <h2 style={{ margin: 0, fontSize: 18 }}>Senha</h2><span />
      </div>
      <div className="bi-known" style={{ marginTop: 20 }}>
        <i className="ti ti-circle-check" aria-hidden="true"></i> Senha alterada. Use a nova da próxima vez que entrar.
      </div>
    </main>
  )

  return (
    <main className="reception">
      <div className="rec-top" style={{ marginBottom: 16 }}>
        {forcado ? <span /> : <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Início</button>}
        <h2 style={{ margin: 0, fontSize: 18 }}>{forcado ? 'Escolhe a tua senha' : 'Mudar a minha senha'}</h2><span />
      </div>
      <p className="hint" style={{ marginBottom: 14 }}>{forcado ? 'A senha que te deram é provisória. Escolhe uma só tua para continuar.' : 'A senha é sua e ninguém a vê. Se a esquecer, o dono da oficina pode dar-lhe uma nova.'}</p>

      <label className="fl">{forcado ? 'Senha provisória' : 'Senha actual'} <span className="req">*</span></label>
      <input type="password" value={current} onChange={e => setCurrent(e.target.value)} autoComplete="current-password" />

      <label className="fl" style={{ marginTop: 14 }}>Nova senha <span className="req">*</span></label>
      <input type="password" value={next} onChange={e => setNext(e.target.value)} autoComplete="new-password" placeholder="Mínimo 8 caracteres" />
      {tooShort && <div className="field-warn">Mínimo 8 caracteres.</div>}

      <label className="fl" style={{ marginTop: 14 }}>Repetir a nova senha <span className="req">*</span></label>
      <input type="password" value={confirm} onChange={e => setConfirm(e.target.value)} autoComplete="new-password" />
      {mismatch && <div className="field-warn">As senhas não coincidem.</div>}

      {err && <div className="field-warn" style={{ marginTop: 12 }}>{err}</div>}

      <button className="btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 18 }}
        disabled={!canSave || busy} onClick={submit}>
        {busy ? 'A guardar…' : <>Guardar nova senha <i className="ti ti-check" aria-hidden="true"></i></>}
      </button>
    </main>
  )
}

// ── ASSINAR AGORA (recuperar entrada por assinar) ────────────
// Uma finalização interrompida pode deixar a entrada criada mas sem
// assinatura selada — nem rascunho, nem assinada. Este ecrã completa
// a assinatura sem refazer a recepção: as fotos já lá estão.
// A assinatura é REAL, feita agora, e fica registada com a hora de agora.
function CompleteSignature({ joId, onBack, onDone }: { joId: string; onBack: () => void; onDone: () => void }) {
  const [jo, setJo] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [sigData, setSigData] = useState<string | null>(null)
  const [signerIsOwner, setSignerIsOwner] = useState(true)
  const [signerName, setSignerName] = useState('')
  const [biNumber, setBiNumber] = useState('')
  const [accepted, setAccepted] = useState(false)

  useEffect(() => {
    api(`/api/v1/receptions/${joId}`).then(setJo).catch((e: any) => setErr(e?.message || 'Erro'))
      .finally(() => setLoading(false))
  }, [joId])

  const canSign = accepted && !!sigData && (signerIsOwner || signerName.trim().length >= 2)

  const submit = async () => {
    if (!canSign) return
    setBusy(true); setErr(null)
    try {
      await api(`/api/v1/receptions/${joId}/sign`, {
        method: 'POST', body: JSON.stringify({
          signatureBase64: sigData!.split(',')[1],
          signerIsOwner,
          signerName: signerIsOwner ? undefined : (signerName || undefined),
          signerBiNumber: biNumber.trim() || undefined,
        }),
      })
      onDone()
    } catch (e: any) { setErr(e?.message || 'Não foi possível selar a assinatura.') }
    finally { setBusy(false) }
  }

  if (loading) return <main className="reception"><p className="empty">A carregar…</p></main>

  return (
    <main className="reception">
      <div className="rec-top" style={{ marginBottom: 16 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Recepções</button>
        <h2 style={{ margin: 0, fontSize: 18 }}>Assinar agora</h2><span />
      </div>

      <div className="remap-warning nonrunner">
        <div className="remap-warning-head"><i className="ti ti-writing-off" aria-hidden="true"></i> Esta entrada ficou por assinar</div>
        <p>A finalização não chegou a selar a assinatura — pode ter falhado a rede ou a aplicação ter sido fechada. As fotos e os dados estão todos registados; falta apenas a assinatura.</p>
        <p><strong>A assinatura é feita agora, de verdade.</strong> Fica registada com a data e hora de hoje, que é o que realmente acontece. A entrada continua a mostrar a data em que o carro deu entrada.</p>
      </div>

      {jo && (
        <div className="sign-summary">
          <div><strong>{jo.number}</strong> · {jo.plate} · {jo.brand} {jo.model}</div>
          <div className="hint">Cliente: {jo.customer_name} · Entrou em {jo.received_at ? new Date(jo.received_at).toLocaleDateString('pt-PT') : '—'}</div>
        </div>
      )}

      <label className="chk-inline" style={{ marginTop: 16 }}>
        <input type="checkbox" checked={!signerIsOwner} onChange={e => setSignerIsOwner(!e.target.checked)} />
        Quem assina não é o dono do carro
      </label>
      {!signerIsOwner && (
        <>
          <label className="fl" style={{ marginTop: 10 }}>Nome de quem assina <span className="req">*</span></label>
          <input value={signerName} onChange={e => setSignerName(e.target.value)} placeholder="Nome e apelido" />
        </>
      )}

      <label className="fl" style={{ marginTop: 14 }}>Nº do documento (opcional)</label>
      <input value={biNumber} onChange={e => setBiNumber(e.target.value)} placeholder="Número do BI / passaporte" />

      <button className={`chk tc ${accepted ? 'on' : ''}`} style={{ marginTop: 16 }} onClick={() => setAccepted(v => !v)}>
        <span className="chk-box">{accepted && <i className="ti ti-check" aria-hidden="true"></i>}</span>
        Confirmo o registo de entrada deste veículo e aceito os termos e condições.
      </button>

      <label className="fl" style={{ marginTop: 14 }}>Assinatura <span className="req">*</span></label>
      <SignaturePad onChange={setSigData} />

      {err && <div className="field-warn" style={{ marginTop: 12 }}>{err}</div>}

      <button className="btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 16 }}
        disabled={!canSign || busy} onClick={submit}>
        {busy ? 'A selar…' : <>Selar assinatura <i className="ti ti-check" aria-hidden="true"></i></>}
      </button>
    </main>
  )
}

// ── LOGS DE ERRO (diagnóstico — só dono) ─────────────────────
function ErrorLogs({ onBack }: { onBack: () => void }) {
  const [list, setList] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const load = () => { setLoading(true); api('/api/v1/error-logs').then(r => setList(r.data || [])).catch(() => {}).finally(() => setLoading(false)) }
  useEffect(() => { load() }, [])
  const fmt = (s: string) => new Date(s).toLocaleString('pt-PT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })

  return (
    <main className="reception">
      <div className="rec-top" style={{ marginBottom: 16 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Início</button>
        <h2 style={{ margin: 0, fontSize: 20 }}>Diagnóstico</h2>
        <button className="btn-ghost btn-sm" onClick={load} title="Actualizar"><i className="ti ti-refresh" aria-hidden="true"></i></button>
      </div>
      <p className="hint" style={{ marginBottom: 14 }}>Erros técnicos recentes do sistema. Útil para diagnóstico. Guardam-se por tempo limitado e não contêm dados de clientes.</p>
      {loading ? <p className="empty">A carregar…</p> : list.length === 0 ? (
        <p className="empty">Sem erros registados. 🎉</p>
      ) : (
        <div className="log-list">
          {list.map(e => (
            <div key={e.id} className="log-row">
              <div className="log-top">
                <span className={`log-status s${Math.floor(e.status_code / 100)}`}>{e.status_code}</span>
                <span className="log-route">{e.method} {e.route}</span>
                <span className="log-time">{fmt(e.created_at)}</span>
              </div>
              <div className="log-msg">{e.message}</div>
              {e.error_code && <div className="log-code">{e.error_code}</div>}
            </div>
          ))}
        </div>
      )}
    </main>
  )
}

// ── AUTORIZAÇÕES (cartão do autorizador — ex: Edgar) ─────────
function Authorizations({ onBack, onOpen }: { onBack: () => void; onOpen: (id: string) => void }) {
  const [list, setList] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    api('/api/v1/os/awaiting-authorization').then(r => setList(r.data || [])).catch(() => {}).finally(() => setLoading(false))
  }, [])
  const fmt = (s: string) => s ? new Date(s).toLocaleString('pt-PT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''

  return (
    <main className="reception">
      <div className="rec-top" style={{ marginBottom: 16 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Início</button>
        <h2 style={{ margin: 0, fontSize: 20 }}>Autorizações</h2><span />
      </div>
      <p className="hint" style={{ marginBottom: 14 }}>Diagnósticos submetidos que aguardam a sua autorização. Ao autorizar, assume a responsabilidade técnica partilhada.</p>
      {loading ? <p className="empty">A carregar…</p> : list.length === 0 ? (
        <p className="empty">Nenhum diagnóstico à espera de si.</p>
      ) : (
        <div className="prob-list">
          {list.map(o => (
            <button key={o.id} className="auth-row" onClick={() => onOpen(o.id)}>
              <div className="auth-main">
                <div className="auth-veh">{o.brand} {o.model} · {o.plate}</div>
                <div className="auth-sub">{o.customer_name} · OS {o.number}</div>
                <div className="auth-meta">Submetido por {o.submitted_by_name}{o.diag_submitted_at ? ` · ${fmt(o.diag_submitted_at)}` : ''}</div>
              </div>
              <i className="ti ti-arrow-right auth-arrow" aria-hidden="true"></i>
            </button>
          ))}
        </div>
      )}
    </main>
  )
}

// ── FILA DE QC (carros prontos à espera de controlo de qualidade) ─
function QCQueue({ onBack, onOpen }: { onBack: () => void; onOpen: (id: string) => void }) {
  const [list, setList] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    api('/api/v1/os/awaiting-qc').then(r => setList(r.data || [])).catch(() => {}).finally(() => setLoading(false))
  }, [])
  const fmt = (s: string) => s ? new Date(s).toLocaleString('pt-PT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''

  return (
    <main className="reception">
      <div className="rec-top" style={{ marginBottom: 16 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Início</button>
        <h2 style={{ margin: 0, fontSize: 20 }}>Controlo de qualidade</h2><span />
      </div>
      <p className="hint" style={{ marginBottom: 14 }}>Carros prontos à espera do controlo de qualidade de saída. Nenhum pode ser entregue sem o QC aprovado.</p>
      {loading ? <p className="empty">A carregar…</p> : list.length === 0 ? (
        <p className="empty">Nenhum carro à espera de QC.</p>
      ) : (
        <div className="prob-list">
          {list.map(o => (
            <button key={o.id} className="auth-row" onClick={() => onOpen(o.id)}>
              <div className="auth-main">
                <div className="auth-veh">{o.brand} {o.model} · {o.plate}</div>
                <div className="auth-sub">{o.customer_name} · OS {o.number}</div>
                <div className="auth-meta">Pronto {o.updated_at ? `desde ${fmt(o.updated_at)}` : ''}{o.qc_status === 'rejected' ? ' · QC reprovado, a corrigir' : ''}</div>
              </div>
              <i className="ti ti-shield auth-arrow" aria-hidden="true"></i>
            </button>
          ))}
        </div>
      )}
    </main>
  )
}

// ── MARCAÇÕES ────────────────────────────────────────────────
const CANCEL_REASONS = [
  'O cliente adiou (sem data definida)',
  'O cliente desistiu do serviço',
  'O preço',
  'O prazo de entrega',
  'Foi a outra oficina',
  'Não conseguimos contacto',
  'O veículo ficou indisponível',
  'Erro de marcação / duplicado',
  'Outro',
]

function Bookings({ onResume, onStart }: { onBack?: () => void; onResume: (id: string) => void; onStart: (lead: any, mode: string) => void }) {
  // Marcações num só sítio: as que já têm ficha começada (com cliente e carro
  // completos) e as simples — registadas com o que houver, sem nada obrigatório.
  // Quando o carro chega, «Chegou» abre a entrada já preenchida.
  const podeCriar = useSession(s => s.can('reception:create'))
  const [fichas, setFichas] = useState<any[]>([])
  const [simples, setSimples] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string } | null>(null)
  const VAZIO = { customerName: '', customerPhone: '', plate: '', make: '', model: '', note: '', bookingDate: '' }
  const [form, setForm] = useState<any>(null)            // nova ou a editar (form.id)
  const [busy, setBusy] = useState(false)
  const [menu, setMenu] = useState<string | null>(null)
  const [chegou, setChegou] = useState<any>(null)        // marcação simples cujo carro chegou
  const [cancelar, setCancelar] = useState<any>(null)
  const [remarcar, setRemarcar] = useState<any>(null)
  const [prazo, setPrazo] = useState<number | null>(null)      // ao fim de quantos dias por tratar uma marcação sai da lista
  const [cancelReason, setCancelReason] = useState(''); const [cancelNote, setCancelNote] = useState('')
  const [newDate, setNewDate] = useState('')
  const falha = (e: any, t: string) => setMsg({ kind: 'err', text: e?.message || t })

  const load = () => {
    setLoading(true)
    Promise.all([
      api('/api/v1/bookings').then(r => { setPrazo(r.expiryDays || null); return r.data || [] }).catch(() => []),
      api('/api/v1/bookings/leads').then(r => r.data || []).catch(() => []),
    ]).then(([a, b]) => { setFichas(a); setSimples(b) }).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])

  const itens = [
    ...fichas.map((b: any) => ({ key: 'f' + b.id, id: b.id, simples: false, when: b.booking_date, who: b.customer_name, phone: b.customer_phone,
      car: [b.brand, b.model].filter(Boolean).join(' '), plate: b.plate, note: b.service_description, raw: b })),
    ...simples.map((l: any) => ({ key: 's' + l.id, id: l.id, simples: true, when: l.booking_date, who: l.customer_name, phone: l.customer_phone,
      car: [l.make, l.model].filter(Boolean).join(' '), plate: l.plate, note: l.note, raw: l })),
  ]
  const ini = new Date(); ini.setHours(0, 0, 0, 0); const fim = new Date(); fim.setHours(23, 59, 59, 999)
  const grupo = (i: any) => !i.when ? 'semdata' : new Date(i.when) < ini ? 'atraso' : new Date(i.when) <= fim ? 'hoje' : 'futuras'
  const ord = (a: any, b: any) => new Date(a.when || 0).getTime() - new Date(b.when || 0).getTime()
  const G: [string, string, string][] = [['atraso', 'Em atraso', 'late'], ['hoje', 'Hoje', 'today'], ['futuras', 'Próximas', ''], ['semdata', 'Sem data marcada', '']]
  const fmt = (s: string) => new Date(s).toLocaleString('pt-PT', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
  // O dia em que uma marcação por tratar sai da lista — só se mostra nas que já estão em atraso ou sem data.
  const saiA = (i: any) => {
    if (prazo == null) return null
    const de = i.when || i.raw?.updated_at || i.raw?.created_at
    if (!de || (i.when && new Date(i.when) >= ini)) return null
    return new Date(new Date(de).getTime() + prazo * 86400000).toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit' })
  }
  const local = (s: string) => { const d = new Date(s); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16) }

  const guardar = async () => {
    if (busy) return
    if (![form.customerName, form.customerPhone, form.plate, form.make, form.model, form.note].some((x: string) => (x || '').trim())) {
      setMsg({ kind: 'err', text: 'Escreve pelo menos uma coisa: um nome, um contacto, o carro ou o que precisa.' }); return
    }
    setBusy(true); setMsg(null)
    try {
      const body = JSON.stringify({ customerName: form.customerName || null, customerPhone: form.customerPhone || null, plate: form.plate || null,
        make: form.make || null, model: form.model || null, note: form.note || null, bookingDate: form.bookingDate ? new Date(form.bookingDate).toISOString() : null })
      await api(form.id ? `/api/v1/bookings/leads/${form.id}/update` : '/api/v1/bookings/quick', { method: 'POST', body })
      setMsg({ kind: 'ok', text: form.id ? 'Marcação alterada.' : 'Marcação registada.' }); setForm(null); load()
    } catch (e: any) { falha(e, 'Não foi possível guardar a marcação.') }
    finally { setBusy(false) }
  }
  const doCancel = async () => {
    const i = cancelar; if (!i || !cancelReason) return
    try {
      if (i.simples) await api(`/api/v1/bookings/leads/${i.id}/cancel`, { method: 'POST', body: JSON.stringify({ reason: [cancelReason, cancelNote].filter(Boolean).join(' — ') }) })
      else await api(`/api/v1/bookings/${i.id}/cancel`, { method: 'POST', body: JSON.stringify({ reason: cancelReason, note: cancelNote || undefined }) })
      setCancelar(null); setCancelReason(''); setCancelNote(''); setMsg({ kind: 'ok', text: 'Marcação cancelada.' }); load()
    } catch (e: any) { setCancelar(null); falha(e, 'Não foi possível cancelar.') }
  }
  const doRemarcar = async () => {
    const i = remarcar; if (!i || !newDate) return
    try {
      const iso = new Date(newDate).toISOString()
      if (i.simples) await api(`/api/v1/bookings/leads/${i.id}/update`, { method: 'POST', body: JSON.stringify({ bookingDate: iso }) })
      else await api(`/api/v1/bookings/${i.id}/reschedule`, { method: 'POST', body: JSON.stringify({ bookingDate: iso }) })
      setRemarcar(null); setNewDate(''); setMsg({ kind: 'ok', text: 'Marcação remarcada.' }); load()
    } catch (e: any) { setRemarcar(null); falha(e, 'Não foi possível remarcar.') }
  }
  const editar = (i: any) => setForm({ id: i.id, customerName: i.raw.customer_name || '', customerPhone: i.raw.customer_phone || '', plate: i.raw.plate || '',
    make: i.raw.make || '', model: i.raw.model || '', note: i.raw.note || '', bookingDate: i.when ? local(i.when) : '' })

  const cartao = (i: any, tom: string) => (
    <div key={i.key} className={`car-card marc ${tom}`}>
      <div className="marc-main">
        <div className="marc-when">{i.when ? fmt(i.when) : 'Sem data'}{i.simples && <span className="marc-tag">Por completar</span>}{saiA(i) && <span className="marc-tag marc-sai">sai da lista a {saiA(i)}</span>}</div>
        <strong>{i.who || i.phone || 'Cliente por identificar'}{i.who && i.phone ? <span className="marc-tel"> · {i.phone}</span> : null}</strong>
        {(i.car || i.plate) && <span>{[i.car, i.plate].filter(Boolean).join(' · ')}</span>}
        {i.note && <p>{i.note}</p>}
      </div>
      <div className="car-foot">
        <span className="car-next">{i.simples ? 'Quando o carro chegar, completa-se a entrada.' : 'Ficha já começada.'}</span>
        <div className="car-acts">
          {podeCriar && <button className="btn-primary btn-sm" onClick={() => (i.simples ? setChegou(i) : onResume(i.id))}>Chegou</button>}
          {podeCriar && (
            <button className="btn-icon" aria-label="Mais opções" aria-expanded={menu === i.key} onClick={() => setMenu(menu === i.key ? null : i.key)}><i className="ti ti-dots-vertical" aria-hidden="true"></i></button>
          )}
          {menu === i.key && (
            <div className="pop-menu" role="menu">
              {i.simples && <button role="menuitem" onClick={() => { setMenu(null); editar(i) }}><i className="ti ti-pencil" aria-hidden="true"></i> Editar</button>}
              <button role="menuitem" onClick={() => { setMenu(null); setNewDate(i.when ? local(i.when) : ''); setRemarcar(i) }}><i className="ti ti-calendar-plus" aria-hidden="true"></i> {i.when ? 'Remarcar' : 'Marcar data'}</button>
              <button role="menuitem" className="danger" onClick={() => { setMenu(null); setCancelReason(''); setCancelNote(''); setCancelar(i) }}><i className="ti ti-x" aria-hidden="true"></i> Cancelar marcação</button>
            </div>
          )}
        </div>
      </div>
    </div>
  )

  return (
    <main className="reception carros marcacoes">
      <div className="page-head">
        <h1>Marcações</h1>
        <span className="page-head-sub">{itens.length} {itens.length === 1 ? 'activa' : 'activas'}</span>
      </div>
      <Banner msg={msg} onClose={() => setMsg(null)} />
      {menu && <div className="pop-scrim" onClick={() => setMenu(null)} />}

      {podeCriar && !form && (
        <button className="btn-primary" style={{ width: '100%', justifyContent: 'center', marginBottom: 16 }} onClick={() => { setMsg(null); setForm({ ...VAZIO }) }}>
          <i className="ti ti-calendar-plus" aria-hidden="true"></i> Nova marcação
        </button>
      )}
      {form && (
        <div className="lanc-card" style={{ marginBottom: 16 }}>
          <h2 className="sec-title">{form.id ? 'Editar marcação' : 'Nova marcação'}</h2>
          <p className="hint" style={{ margin: '0 0 10px' }}>Nada é obrigatório — escreve o que souberes. O resto completa-se quando o carro chegar.</p>
          <div className="lanc-row2" style={{ marginTop: 0 }}>
            <div><label className="fl" htmlFor="mc-nome">Nome</label><input id="mc-nome" value={form.customerName} onChange={e => setForm({ ...form, customerName: e.target.value })} autoComplete="off" /></div>
            <div><label className="fl" htmlFor="mc-tel">Contacto</label><input id="mc-tel" inputMode="tel" value={form.customerPhone} onChange={e => setForm({ ...form, customerPhone: e.target.value })} autoComplete="off" /></div>
          </div>
          <div className="lanc-row2">
            <div><label className="fl" htmlFor="mc-marca">Marca</label><input id="mc-marca" value={form.make} onChange={e => setForm({ ...form, make: e.target.value })} /></div>
            <div><label className="fl" htmlFor="mc-modelo">Modelo</label><input id="mc-modelo" value={form.model} onChange={e => setForm({ ...form, model: e.target.value })} /></div>
          </div>
          <label className="fl" htmlFor="mc-mat" style={{ marginTop: 10 }}>Matrícula</label>
          <input id="mc-mat" value={form.plate} onChange={e => setForm({ ...form, plate: e.target.value.toUpperCase() })} autoCapitalize="characters" />
          <label className="fl" htmlFor="mc-nota" style={{ marginTop: 10 }}>O que o cliente precisa</label>
          <textarea id="mc-nota" rows={2} value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} placeholder="ex.: luz do motor acesa, quer revisão" />
          <label className="fl" htmlFor="mc-data" style={{ marginTop: 10 }}>Data e hora (se já estiver combinada)</label>
          <input id="mc-data" type="datetime-local" value={form.bookingDate} onChange={e => setForm({ ...form, bookingDate: e.target.value })} />
          <div className="lanc-acoes">
            <button className="btn-factura" onClick={() => setForm(null)}>Cancelar</button>
            <button className="btn-primary lanc-guardar" disabled={busy} onClick={guardar}>{busy ? 'A guardar…' : form.id ? 'Guardar alterações' : 'Guardar marcação'}</button>
          </div>
        </div>
      )}

      {chegou && (
        <div className="modal-scrim" onClick={() => setChegou(null)}>
          <div className="modal-card" onClick={e => e.stopPropagation()}>
            <div className="modal-title">O carro chegou</div>
            <p className="modal-detail">A entrada abre já com os dados desta marcação. Completa o que faltar e a ficha fica criada.</p>
            <div className="estado-lista">
              <button onClick={() => { const l = chegou.raw; setChegou(null); onStart(l, 'full') }}><strong>Entrada completa</strong> — fotos, km, assinatura</button>
              <button onClick={() => { const l = chegou.raw; setChegou(null); onStart(l, 'quick') }}><strong>Entrada rápida</strong> — serviço rápido, o cliente espera</button>
            </div>
            <div className="rec-nav" style={{ marginTop: 14 }}><button className="btn-ghost" onClick={() => setChegou(null)}>Cancelar</button><span /></div>
          </div>
        </div>
      )}

      {cancelar && (
        <div className="modal-scrim" onClick={() => setCancelar(null)}>
          <div className="modal-card" onClick={e => e.stopPropagation()}>
            <div className="modal-title">Cancelar marcação</div>
            <label className="fl" htmlFor="mc-motivo" style={{ marginTop: 12 }}>Motivo</label>
            <select id="mc-motivo" value={cancelReason} onChange={e => setCancelReason(e.target.value)}>
              <option value="">Escolher…</option>
              {CANCEL_REASONS.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
            <label className="fl" htmlFor="mc-det" style={{ marginTop: 10 }}>Detalhe {cancelReason === 'Outro' ? '' : '(opcional)'}</label>
            <input id="mc-det" value={cancelNote} onChange={e => setCancelNote(e.target.value)} />
            <div className="rec-nav" style={{ marginTop: 16 }}>
              <button className="btn-ghost" onClick={() => setCancelar(null)}>Voltar</button>
              <button className="btn-primary" disabled={!cancelReason || (cancelReason === 'Outro' && !cancelNote.trim())} onClick={doCancel}>Cancelar marcação</button>
            </div>
          </div>
        </div>
      )}

      {remarcar && (
        <div className="modal-scrim" onClick={() => setRemarcar(null)}>
          <div className="modal-card" onClick={e => e.stopPropagation()}>
            <div className="modal-title">{remarcar.when ? 'Remarcar' : 'Marcar data'}</div>
            <label className="fl" htmlFor="mc-nova" style={{ marginTop: 12 }}>Nova data e hora</label>
            <input id="mc-nova" type="datetime-local" value={newDate} onChange={e => setNewDate(e.target.value)} />
            <div className="rec-nav" style={{ marginTop: 16 }}>
              <button className="btn-ghost" onClick={() => setRemarcar(null)}>Voltar</button>
              <button className="btn-primary" disabled={!newDate} onClick={doRemarcar}>Guardar</button>
            </div>
          </div>
        </div>
      )}

      {loading ? <p className="empty">A carregar…</p> : itens.length === 0 ? (
        <p className="empty">Sem marcações activas.</p>
      ) : G.map(([k, titulo, tom]) => {
        const lista = itens.filter(i => grupo(i) === k).sort(ord)
        if (!lista.length) return null
        return (
          <section key={k} style={{ marginBottom: 20 }}>
            <h2 className={`sec-title ${tom === 'late' ? 'tom-aviso' : ''}`}>{titulo} · {lista.length}</h2>
            <div className="car-list">{lista.map(i => cartao(i, tom))}</div>
          </section>
        )
      })}
      {!loading && prazo != null && <p className="hint mc-prazo">Uma marcação que fique {prazo === 1 ? '1 dia' : `${prazo} dias`} por tratar depois da data marcada sai sozinha desta lista (sem data, conta de quando alguém lhe mexeu). Remarcar dá-lhe novo prazo.</p>}
    </main>
  )
}

// ── AVISOS DENTRO DA APLICAÇÃO ───────────────────────────────
// Os diálogos do navegador (alert/confirm) são uma armadilha em
// telemóvel: depois de alguns, o browser oferece "impedir esta página
// de criar mais diálogos". Se o utilizador aceitar, o alert deixa de
// aparecer E o confirm passa a devolver FALSO em silêncio — a app fica
// muda e os botões deixam de responder, sem explicação nenhuma.
// Por isso: mensagens e confirmações vivem dentro da aplicação.
function Banner({ msg, onClose }: { msg: { kind: 'err' | 'ok'; text: string; acao?: { rotulo: string; fazer: () => void } } | null; onClose: () => void }) {
  if (!msg) return null
  return (
    <div className={`banner ${msg.kind}`} role="status">
      <i className={`ti ${msg.kind === 'err' ? 'ti-alert-circle' : 'ti-circle-check'}`} aria-hidden="true"></i>
      <span>{msg.text}{msg.acao && <> <button type="button" className="banner-acao" onClick={msg.acao.fazer}>{msg.acao.rotulo}</button></>}</span>
      <button className="banner-x" onClick={onClose} aria-label="Fechar"><i className="ti ti-x" aria-hidden="true"></i></button>
    </div>
  )
}

function ConfirmBox({ ask, onYes, onNo }: { ask: any | null; onYes: (reason?: string) => void; onNo: () => void }) {
  const [reason, setReason] = useState('')
  useEffect(() => { setReason('') }, [ask])
  if (!ask) return null
  const precisaMotivo = !!ask.needsReason
  return (
    <div className="modal-scrim" onClick={onNo}>
      <div className="modal-card" onClick={e => e.stopPropagation()}>
        <div className="modal-title">{ask.text}</div>
        {ask.detail && <p className="modal-detail">{ask.detail}</p>}
        {precisaMotivo && (
          <textarea className="modal-reason" rows={2} value={reason} onChange={e => setReason(e.target.value)}
            placeholder={ask.reasonPlaceholder || 'motivo…'} autoFocus />
        )}
        <div className="rec-nav" style={{ marginTop: 18 }}>
          <button className="btn-ghost" onClick={onNo}>Cancelar</button>
          <button className={ask.danger ? 'btn-ghost danger' : 'btn-primary'}
            disabled={precisaMotivo && reason.trim().length < 2}
            onClick={() => onYes(precisaMotivo ? reason.trim() : undefined)}>{ask.yes || 'Confirmar'}</button>
        </div>
      </div>
    </div>
  )
}

// ── ORDEM DE SERVIÇO — Fatia 1: Diagnóstico ──────────────────
// ── Estado de um serviço, com mudança e histórico ────────────
// Login = assinatura: quem muda fica no registo, sem assinar.
// Qualquer transição é possível (inclui recuar); só se pede
// motivo quando faz sentido (recuo, "não feito", pausa).
const SVC_STATES: [string, string, string][] = [
  ['awaiting_diagnosis', 'Aguarda diagnóstico', 'ti-search'],
  ['pending', 'Por começar', 'ti-clock'],
  ['in_progress', 'Em execução', 'ti-tool'],
  ['awaiting_approval', 'Aguarda aprovação', 'ti-user-question'],
  ['awaiting_part', 'Aguarda peça', 'ti-package'],
  ['on_hold', 'Em pausa', 'ti-player-pause'],
  ['done', 'Concluído', 'ti-check'],
  ['not_done', 'Não feito', 'ti-x'],
]
const svcLabel = (s: string) => (SVC_STATES.find(x => x[0] === s) || ['', s, ''])[1]
const svcIcon = (s: string) => (SVC_STATES.find(x => x[0] === s) || ['', '', 'ti-point'])[2]
const svcClass = (s: string) =>
  s === 'done' ? 'ok' : s === 'not_done' ? 'no' :
  s === 'in_progress' ? 'go' : (s === 'awaiting_part' || s === 'awaiting_approval' || s === 'on_hold') ? 'wait' : 'idle'
// Estados que, por serem recuo ou decisão, pedem um motivo.
const PEDE_MOTIVO = ['awaiting_part', 'on_hold', 'not_done', 'awaiting_diagnosis']
const ORDEM: Record<string, number> = { awaiting_diagnosis: 0, pending: 1, in_progress: 2, awaiting_approval: 3, awaiting_part: 3, on_hold: 3, done: 4, not_done: 4 }

// ── QC de saída — checklist antes da entrega ─────────────────
// Fecha o buraco que deixou um carro sair sem controlo. Não se
// entrega sem QC aprovado (imposto também no backend).
function QCPanel({ joId, say, onDelivered, onChanged, trava }: { joId: string; say: (k: 'err' | 'ok', t: string) => void; onDelivered: () => void; onChanged?: () => void; trava?: string | null }) {
  const [data, setData] = useState<any>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [rejReason, setRejReason] = useState('')
  const [respOk, setRespOk] = useState(false)
  const dono = useSession(s => s.can)('pricing:manage')
  const [semLista, setSemLista] = useState(false)      // o dono a aprovar sem percorrer a lista (v123)

  const load = () => api(`/api/v1/os/${joId}/qc`).then(d => { setData(d); return d }).catch(() => null)
  // Carrega logo ao abrir o separador: o estado no cabeçalho tem de ser o verdadeiro mesmo com o painel fechado
  // (antes dizia «Por fazer» até alguém o abrir). Com o QC já aprovado abre-se sozinho, para o botão de entregar —
  // e o que o trava — ficarem à vista. (v122)
  useEffect(() => { load().then(d => { if (d?.check?.status === 'approved') setOpen(true) }) }, [joId])
  useEffect(() => { if (open && !data) load() }, [open])

  const aprovado = data?.check?.status === 'approved'
  const reprovado = data?.check?.status === 'rejected'
  const tecnicos = (data?.items || []).filter((i: any) => i.section === 'technical')
  const cliente = (data?.items || []).filter((i: any) => i.section === 'with_client')
  const obrigFaltam = (data?.items || []).filter((i: any) => i.required && !i.answer?.checked).length

  const marcar = async (itemId: string, checked: boolean) => {
    // otimista
    setData((d: any) => ({ ...d, items: d.items.map((i: any) => i.id === itemId ? { ...i, answer: { ...i.answer, checked } } : i) }))
    try { await api(`/api/v1/os/${joId}/qc/item`, { method: 'POST', body: JSON.stringify({ itemId, checked }) }) }
    catch (e: any) { say('err', 'Não guardou; tente de novo.'); load() }
  }
  // tudo = o dono aprova sem percorrer a lista (v123): o servidor dá os obrigatórios como verificados por ele
  const aprovar = async (tudo = false) => {
    setBusy(true)
    try { await api(`/api/v1/os/${joId}/qc/approve`, { method: 'POST', body: JSON.stringify(tudo ? { all: true } : {}) }); setSemLista(false); await load(); onChanged?.(); say('ok', trava ? 'QC aprovado. Falta confirmar o pagamento do cliente antes de entregar.' : 'QC aprovado. O carro pode ser entregue.') }
    catch (e: any) { say('err', e?.message || 'Faltam verificações obrigatórias.') }
    finally { setBusy(false) }
  }
  const reprovar = async () => {
    setBusy(true)
    try { await api(`/api/v1/os/${joId}/qc/reject`, { method: 'POST', body: JSON.stringify({ reason: rejReason }) }); setRejecting(false); setRejReason(''); await load(); onChanged?.(); say('ok', 'QC reprovado — volta para correção.') }
    catch (e: any) { say('err', e?.message || 'Erro.') }
    finally { setBusy(false) }
  }
  const [delivering, setDelivering] = useState(false)
  const [sigData, setSigData] = useState<string | null>(null)
  const [receiver, setReceiver] = useState('')
  const [kmSaida, setKmSaida] = useState('')

  // A garantia conta do dia e dos quilómetros de saída. Se os km ficarem vazios, contam os da entrada.
  const hojeLocal = dataLocal()
  const gar = data?.warranty
  const kmEntrada: number | null = data?.kmEntry ?? null
  const kmSaidaN = /^\d+$/.test(kmSaida.trim()) ? parseInt(kmSaida.trim(), 10) : null
  const kmBase = kmSaidaN ?? kmEntrada
  const garAte = gar?.laborDays ? somarDias(hojeLocal, gar.laborDays) : null
  const garKm = gar?.laborDays && gar?.laborKm && kmBase != null ? kmBase + gar.laborKm : null
  const pecasAte = gar?.partsMonths ? somarMeses(hojeLocal, gar.partsMonths) : null
  const kmAviso = kmSaidaN != null && kmEntrada != null
    ? (kmSaidaN < kmEntrada ? `Menos do que à entrada (${kmPt(kmEntrada)}). Confirma no painel do carro.`
      : kmSaidaN - kmEntrada > 1000 ? `São mais ${kmPt(kmSaidaN - kmEntrada)} do que à entrada (${kmPt(kmEntrada)}). Confirma no painel do carro.` : null)
    : null
  const abrirEntrega = () => { setKmSaida(kmEntrada != null ? String(kmEntrada) : ''); setDelivering(true) }

  const entregar = async () => {
    if (kmSaida.trim() && kmSaidaN == null) { say('err', 'Os quilómetros à saída levam só números.'); return }
    setBusy(true)
    try {
      await api(`/api/v1/receptions/${joId}/deliver`, { method: 'POST', body: JSON.stringify({
        signatureBase64: sigData || null,
        receiverName: receiver.trim() || null,
        kmExit: kmSaidaN, today: hojeLocal,
      }) })
      say('ok', garAte ? `Carro entregue. Garantia de mão-de-obra até ${dataPt(garAte)}${garKm != null ? ` ou aos ${kmPt(garKm)}` : ''}.` : 'Carro entregue.'); onDelivered()
    }
    catch (e: any) { say('err', e?.message || 'Não foi possível entregar.') }
    finally { setBusy(false) }
  }

  const Item = ({ it }: { it: any }) => (
    <button className={`qc-item ${it.answer?.checked ? 'on' : ''}`} onClick={() => marcar(it.id, !it.answer?.checked)} disabled={aprovado}>
      <span className="qc-box">{it.answer?.checked && <i className="ti ti-check" aria-hidden="true"></i>}</span>
      <span className="qc-label">{it.label}{it.required && <span className="qc-req">obrig.</span>}{it.conditional_old_parts && it.required && <span className="qc-cond">cliente pediu</span>}</span>
    </button>
  )

  return (
    <div className={`qc-panel ${aprovado ? 'ok' : ''}`}>
      <button className="qc-toggle" onClick={() => setOpen(!open)}>
        <i className={`ti ${aprovado ? 'ti-shield-check' : 'ti-shield'}`} aria-hidden="true"></i>
        <span>Controlo de qualidade de saída</span>
        {aprovado ? <span className="qc-badge ok">Aprovado</span>
          : reprovado ? <span className="qc-badge no">Reprovado</span>
          : <span className="qc-badge pend">Por fazer</span>}
        <i className={`ti ti-chevron-${open ? 'up' : 'down'}`} aria-hidden="true"></i>
      </button>

      {open && data && (
        <div className="qc-body">
          {aprovado && (
            <div className="qc-approved-note">
              <i className="ti ti-circle-check" aria-hidden="true"></i>
              Aprovado por {data.check.approved_by_name || '—'}{data.check.approved_at ? ` · ${new Date(data.check.approved_at).toLocaleString('pt-PT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}{data.check.bulk_approved ? ' · sem percorrer a lista' : ''}
            </div>
          )}
          {/* (v123) O dono não tem de marcar item a item: aprova de uma vez, e fica escrito que foi assim. */}
          {!aprovado && dono && !rejecting && (
            <div className="qc-dono">
              {!semLista ? (
                <button className="btn-ghost qc-dono-abrir" disabled={busy} onClick={() => setSemLista(true)}><i className="ti ti-bolt" aria-hidden="true"></i> Aprovar sem percorrer a lista</button>
              ) : (
                <>
                  <p>Aprovas o controlo de qualidade deste carro sem marcar item a item. Os itens obrigatórios ficam dados como verificados por ti, e fica escrito que foi assim.</p>
                  <div className="rec-nav" style={{ marginTop: 10 }}>
                    <button className="btn-ghost" onClick={() => setSemLista(false)}>Voltar</button>
                    <button className="btn-primary qc-dono-ok" disabled={busy} onClick={() => aprovar(true)}>Aprovar QC</button>
                  </div>
                </>
              )}
            </div>
          )}
          {reprovado && data.check.reject_reason && (
            <div className="qc-reject-note"><i className="ti ti-alert-triangle" aria-hidden="true"></i> Reprovado: {data.check.reject_reason}</div>
          )}

          {/* Com o QC aprovado, entregar é o passo que falta: fica em cima, antes da lista do que já foi verificado (v122) */}
          {aprovado && !delivering && (
            <button className="btn-primary qc-entregar" style={{ width: '100%', justifyContent: 'center', marginTop: 12 }} disabled={!!trava} onClick={abrirEntrega}>
              <i className="ti ti-key" aria-hidden="true"></i> Entregar ao cliente
            </button>
          )}
          {aprovado && !delivering && trava && <p className="qc-trava" role="note"><i className="ti ti-lock" aria-hidden="true"></i> {trava}</p>}
          {aprovado && delivering && (
            <div className="qc-deliver">
              <div className="qc-sec-title" style={{ marginTop: 4 }}>Entrega</div>
              <label className="fl" htmlFor={`qc-km-${joId}`}>Quilómetros à saída</label>
              <input id={`qc-km-${joId}`} inputMode="numeric" value={kmSaida} onChange={e => setKmSaida(e.target.value.replace(/[^0-9]/g, ''))} placeholder="o que marca o painel agora" aria-describedby={kmAviso ? `qc-km-av-${joId}` : undefined} />
              {kmAviso && <p className="gar-km-aviso" id={`qc-km-av-${joId}`}><i className="ti ti-alert-triangle" aria-hidden="true"></i> {kmAviso}</p>}
              {(garAte || pecasAte) && (
                <div className="gar-box">
                  <div className="gar-box-t"><i className="ti ti-shield-check" aria-hidden="true"></i> Garantia que fica escrita neste carro</div>
                  {garAte && <p><strong>Mão-de-obra:</strong> {garantiaPrazo(gar)}. Vale até {dataPt(garAte)}{garKm != null ? ` ou até aos ${kmPt(garKm)}` : ''}.</p>}
                  {pecasAte && <p><strong>Peças novas:</strong> {gar.partsMonths} {gar.partsMonths === 1 ? 'mês' : 'meses'} contra defeito de fabrico, até {dataPt(pecasAte)}.</p>}
                  <p className="gar-box-nota">Diz estes prazos ao cliente. As condições e exclusões são as dos Termos que ele assinou à entrada.</p>
                </div>
              )}
              <label className="fl" style={{ marginTop: 12 }}>Quem levanta o carro (se não for o cliente)</label>
              <input value={receiver} onChange={e => setReceiver(e.target.value)} placeholder="opcional — nome de quem recebe" />
              <label className="fl" style={{ marginTop: 12 }}>Assinatura do cliente <span className="opt-tag">opcional</span></label>
              <p className="hint" style={{ marginTop: 2, marginBottom: 8 }}>Se o cliente estiver presente, pode assinar a confirmar que recebeu o carro conforme{garAte ? ' e que ficou a saber a garantia' : ''}. Se não, entrega-se na mesma.</p>
              <SignaturePad onChange={setSigData} />
              <div className="wf-nav" style={{ marginTop: 12 }}>
                <button className="btn-ghost" onClick={() => { setDelivering(false); setSigData(null); setReceiver(''); setKmSaida('') }}>Voltar</button>
                <button className="btn-primary" disabled={busy} onClick={entregar}>
                  {sigData ? 'Entregar com assinatura' : 'Entregar sem assinatura'}
                </button>
              </div>
            </div>
          )}

          <div className="qc-sec-title">Verificações técnicas</div>
          {tecnicos.map((it: any) => <Item key={it.id} it={it} />)}

          <div className="qc-sec-title">À frente do cliente</div>
          {cliente.map((it: any) => <Item key={it.id} it={it} />)}

          {!aprovado && (
            <>
              {obrigFaltam > 0 && <p className="qc-warn">Faltam {obrigFaltam} {obrigFaltam === 1 ? 'verificação obrigatória' : 'verificações obrigatórias'} para aprovar.</p>}
              {!rejecting && (
                <div className="qc-responsibility">
                  <div className="qc-resp-title"><i className="ti ti-alert-triangle" aria-hidden="true"></i> Responsabilidade sobre o trabalho</div>
                  <p>Este é o último ponto de verificação antes de o carro chegar ao cliente. Ao aprovar, confirmo que verifiquei o trabalho realizado, que o problema do cliente foi resolvido, que não há riscos de segurança evidentes, e que o carro está em condições de ser entregue. Assumo, no âmbito das minhas funções, a responsabilidade por esta verificação. Fica registado que fui eu a aprovar, com a data e a hora.</p>
                  <button className={`chk ${respOk ? 'on' : ''}`} onClick={() => setRespOk(!respOk)}>
                    <span className="chk-box">{respOk && <i className="ti ti-check" aria-hidden="true"></i>}</span>
                    Li e assumo esta responsabilidade
                  </button>
                </div>
              )}
              <div className="qc-actions">
                {!rejecting ? (
                  <>
                    <button className="btn-ghost btn-sm" onClick={() => setRejecting(true)}>Reprovar</button>
                    <button className="btn-primary" disabled={busy || obrigFaltam > 0 || !respOk} onClick={() => aprovar()}>Aprovar QC</button>
                  </>
                ) : (
                  <div style={{ width: '100%' }}>
                    <label className="fl">Motivo da reprovação</label>
                    <textarea rows={2} value={rejReason} onChange={e => setRejReason(e.target.value)} placeholder="o que está mal e volta para corrigir" />
                    <div className="wf-nav" style={{ marginTop: 8 }}>
                      <button className="btn-ghost btn-sm" onClick={() => setRejecting(false)}>Cancelar</button>
                      <button className="btn-primary btn-sm" disabled={busy || rejReason.trim().length < 2} onClick={reprovar}>Confirmar reprovação</button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

// ── Peças a comprar — lista genérica do carro inteiro ────────
// Agrega as peças (items) de todos os serviços numa lista só, tipo
// lista de compras. Mesma informação que está dentro de cada serviço,
// vista de forma agregada — prática para quem vai comprar.
function PartsToBuy({ services }: { services: any[] }) {
  const parts: any[] = []
  for (const s of services) {
    if (s.status === 'not_done') continue
    for (const it of (s.items || [])) if (!it.stock_item_id) parts.push({ ...it, serviceName: s.type_name })      // (v127) as do stock já cá estão
  }
  if (parts.length === 0) return <p className="hint">Sem peças a comprar. As peças que não há em stock e que juntares a um serviço aparecem aqui, todas juntas.</p>
  return (
    <div className="parts-buy">
      {parts.map((p: any, i: number) => (
        <div key={i} className="parts-buy-row">
          <div className="parts-buy-main">
            <span className="parts-buy-label">{p.label}</span>
            <span className="parts-buy-svc">para {p.serviceName}</span>
          </div>
          <div className="parts-buy-qty">{p.qty != null ? `${fmtQtd(p.qty)}${p.unit ? ' ' + p.unit : ''}` : ''}</div>
        </div>
      ))}
    </div>
  )
}

// ── Pagamento — marcar um carro como pago (dona ou Yury) ─────
const METODOS: Record<string, string> = { mpesa: 'M-Pesa', emola: 'e-Mola', transfer: 'Transferência', cash: 'Dinheiro', pos: 'POS' }
function PaymentPanel({ joId, say, isOwner, onChanged, onEstado }: { joId: string; say: (k: 'err' | 'ok', t: string) => void; isOwner: boolean; onChanged: () => void; onEstado?: (info: any) => void }) {
  const [info, setInfo] = useState<any>(null)
  const [open, setOpen] = useState(false)
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState('')
  const [busy, setBusy] = useState(false)
  // O dia em que o cliente pagou decide em que mês o dinheiro conta. Por defeito, hoje (no relógio de quem regista).
  const hoje = dataLocal()
  const [paidOn, setPaidOn] = useState(hoje)
  const [comIva, setComIva] = useState(true)

  const [aut, setAut] = useState<{ note: string } | null>(null)      // o dono a autorizar a entrega sem pagamento
  const load = async () => {
    // por omissão, o valor a confirmar é o que falta pagar (o total menos os recebimentos já lançados para o carro)
    // (v123) se o trabalho leva IVA vem do orçamento; só o dono o pode ainda mudar aqui
    try { const r = await api(`/api/v1/os/${joId}/total`); setInfo(r); setComIva(!!r.chargeVat); onEstado?.(r); if (!amount) { const v = r.missing > 0 ? r.missing : r.total; if (v) setAmount(String(v)) } } catch {}
  }
  useEffect(() => { load() }, [joId])
  // O dono muda o IVA ao confirmar o pagamento: o valor a pagar acompanha (o que falta, com ou sem IVA).
  const mudarIva = (v: boolean) => {
    setComIva(v)
    if (!info) return
    const total = v ? Math.round(Number(info.net) * (1 + Number(info.workshopVatRate) / 100) * 100) / 100 : Number(info.net)
    const falta = Math.round(Math.max(0, total - (Number(info.received) || 0)) * 100) / 100
    if (falta > 0) setAmount(String(falta))
  }
  const autorizar = async (allow: boolean) => {
    setBusy(true)
    try {
      await api(`/api/v1/os/${joId}/unpaid-delivery`, { method: 'POST', body: JSON.stringify({ allow, note: allow ? (aut?.note.trim() || null) : null }) })
      say('ok', allow ? 'Entrega sem pagamento autorizada. O carro continua nos pendentes «a receber».' : 'Autorização retirada.'); setAut(null); await load(); onChanged()
    } catch (e: any) { say('err', e?.message || 'Não guardou.') }
    finally { setBusy(false) }
  }

  const pagar = async () => {
    const val = parseFloat(amount)
    if (isNaN(val) || val < 0) { say('err', 'Escreve o valor pago.'); return }
    if (!paidOn || paidOn > hoje) { say('err', 'Confirma o dia em que o cliente pagou.'); return }
    setBusy(true)
    try {
      await api(`/api/v1/os/${joId}/pay`, { method: 'POST', body: JSON.stringify({ amount: val, method: method || null, paidOn, ...(isOwner && info?.workshopVatRate > 0 ? { vatIncluded: comIva } : {}) }) })
      say('ok', isOwner ? 'Pagamento confirmado.' : 'Pagamento confirmado. Fica nas contas à espera da confirmação do dono.'); setOpen(false); await load(); onChanged()
    } catch (e: any) { say('err', e?.message || 'Não guardou.') }
    finally { setBusy(false) }
  }
  const valPago = parseFloat(amount)
  const taxaOf = Number(info?.workshopVatRate) || 0
  const ivaPago = taxaOf > 0 && comIva && valPago > 0 ? Math.round(valPago * taxaOf / (100 + taxaOf) * 100) / 100 : 0

  const desmarcar = async () => {
    setBusy(true)
    try { await api(`/api/v1/os/${joId}/unpay`, { method: 'POST' }); say('ok', 'Pagamento desmarcado.'); await load(); onChanged() }
    catch (e: any) { say('err', e?.message || 'Não deu.') }
    finally { setBusy(false) }
  }

  if (!info) return null
  const pago = info.paymentStatus === 'paid'
  // «quitado»: o pagamento foi confirmado aqui, ou os recebimentos lançados para o carro já cobrem o total
  const quitado = pago || !!info.settled
  const entregue = info.status === 'delivered'

  return (
    <div className={`pay-panel ${quitado ? 'paid' : 'unpaid'}`}>
      <div className="pay-head">
        <div className="pay-head-l">
          <i className={`ti ${quitado ? 'ti-circle-check' : 'ti-cash'}`} aria-hidden="true"></i>
          <div>
            <div className="pay-title">{quitado ? 'Pago' : 'Pagamento'}</div>
            <div className="pay-sub">
              {pago
                ? <>{info.paidAmount != null ? fmtMT(info.paidAmount) : ''}{info.paidMethod ? ` · ${METODOS[info.paidMethod] || info.paidMethod}` : ''}{info.paidAt ? ` · ${new Date(info.paidAt).toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit', year: 'numeric' })}` : ''}</>
                : quitado ? `Os recebimentos lançados para este carro já cobrem o total (${fmtMT(info.total)})`
                : info.total > 0
                  ? (info.received > 0 ? `Falta pagar: ${fmtMT(info.missing)} · já recebido ${fmtMT(info.received)} de ${fmtMT(info.total)}`
                    : `Total a pagar: ${fmtMT(info.total)}${info.totalFrom !== 'ledger' && Number(info.workshopVatRate) > 0 && !info.chargeVat ? ' (sem IVA)' : ''}`)
                  : 'Sem valor no orçamento ainda'}
            </div>
          </div>
        </div>
        {!quitado && !open && <button className="btn-primary btn-sm pay-abrir" onClick={() => { setOpen(true); setAut(null) }}>Confirmar pagamento</button>}
        {pago && isOwner && <button className="btn-ghost btn-sm" onClick={desmarcar} disabled={busy}>Desmarcar</button>}
      </div>
      {/* (v126) O que já está lançado para este carro em Lançamentos: é a mesma dívida, não se pede outra vez */}
      {!quitado && Number(info.pendingLaunched) > 0 && (
        <div className="pay-lancado" role="note">
          <i className="ti ti-receipt" aria-hidden="true"></i>
          <span>{info.totalFrom === 'ledger' ? 'O valor vem do que está lançado para este carro em Lançamentos' : `Já estão lançados ${fmtMT(info.pendingLaunched)} para este carro em Lançamentos`}
            {' '}como <strong>por receber</strong>{info.pendingSince ? ` (desde ${new Date(info.pendingSince + 'T12:00:00').toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit' })})` : ''}.
            {' '}Ao confirmar o pagamento, {Number(info.pendingCount) > 1 ? 'esses lançamentos ficam recebidos' : 'esse lançamento fica recebido'}: não se lança outra vez.</span>
        </div>
      )}
      {/* Sem pagamento, o carro só sai com autorização do dono (v122) */}
      {!quitado && info.unpaidOk && (
        <div className="pay-aut on" role="status">
          <i className="ti ti-key" aria-hidden="true"></i>
          <span><strong>Entrega sem pagamento autorizada</strong>{info.unpaidBy ? ` por ${info.unpaidBy}` : ''}{info.unpaidAt ? `, a ${new Date(info.unpaidAt).toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit' })}` : ''}{info.unpaidNote ? `: «${String(info.unpaidNote).trim().replace(/[.\s]+$/, '')}».` : '.'}{entregue ? '' : ' O carro pode sair; o valor fica por receber.'}
            {isOwner && !entregue && <> <button type="button" className="pay-aut-b pay-aut-tirar" disabled={busy} onClick={() => autorizar(false)}>Retirar autorização</button></>}</span>
        </div>
      )}
      {!quitado && !info.unpaidOk && info.payBeforeDelivery && !entregue && (
        <div className="pay-aut" role="note">
          <i className="ti ti-lock" aria-hidden="true"></i>
          <span>Sem o pagamento confirmado, o carro só sai com autorização do dono.
            {isOwner && !aut && <> <button type="button" className="pay-aut-b pay-aut-abrir" onClick={() => { setAut({ note: '' }); setOpen(false) }}>Autorizar entrega sem pagamento</button></>}</span>
        </div>
      )}
      {aut && isOwner && !quitado && !info.unpaidOk && (
        <div className="pay-form pay-aut-form">
          <label className="fl" htmlFor={`pay-aut-${joId}`}>Porquê, ou até quando paga <span className="opt-tag">opcional</span></label>
          <input id={`pay-aut-${joId}`} value={aut.note} maxLength={300} placeholder="Cliente da casa, paga na sexta" onChange={e => setAut({ note: e.target.value })} />
          <p className="hint" style={{ margin: '8px 0 0' }}>Fica registado que foste tu, com a data. O carro pode ser entregue e o valor continua nos pendentes «a receber».</p>
          <div className="wf-nav" style={{ marginTop: 10 }}>
            <button className="btn-ghost btn-sm" onClick={() => setAut(null)}>Cancelar</button>
            <button className="btn-primary btn-sm pay-aut-ok" disabled={busy} onClick={() => autorizar(true)}>Autorizar a entrega</button>
          </div>
        </div>
      )}
      {open && !quitado && (
        <div className="pay-form">
          <div className="pay-row">
            <div style={{ flex: 1 }}>
              <label className="fl">Valor pago (MT)</label>
              <MoneyInput value={amount} onChange={setAmount} />
            </div>
            <div style={{ flex: 1 }}>
              <label className="fl">Meio</label>
              <select value={method} onChange={e => setMethod(e.target.value)}>
                <option value="">—</option>
                {Object.entries(METODOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
          </div>
          <div className="pay-row pay-row-2">
            <div>
              <label className="fl" htmlFor={`pay-dia-${joId}`}>Pago a</label>
              <input id={`pay-dia-${joId}`} type="date" max={hoje} value={paidOn} onChange={e => setPaidOn(e.target.value)} />
            </div>
            {taxaOf > 0 && isOwner && (
              <button type="button" role="checkbox" aria-checked={comIva} className={`chk pay-iva ${comIva ? 'on' : ''}`} onClick={() => mudarIva(!comIva)}>
                <span className="chk-box">{comIva && <i className="ti ti-check" aria-hidden="true"></i>}</span>
                <span className="lanc-iva-txt"><strong>IVA incluído</strong><small>{comIva ? (ivaPago > 0 ? `${fmtMT(ivaPago)} são IVA` : `o valor já tem o IVA`) : 'pago sem IVA'}</small></span>
              </button>
            )}
            {taxaOf > 0 && !isOwner && (
              <div className="pay-iva-ro"><strong>{comIva ? `Com IVA (${taxaOf}%)` : 'Sem IVA'}</strong><small>como está no orçamento</small></div>
            )}
          </div>
          {paidOn && paidOn < hoje && paidOn.slice(0, 7) !== hoje.slice(0, 7) && (
            <p className="hint" style={{ margin: '8px 0 0' }}>Fica registado como pago em {mesNome(paidOn.slice(0, 7)).toLowerCase()}, não neste mês.</p>
          )}
          <div className="wf-nav" style={{ marginTop: 10 }}>
            <button className="btn-ghost btn-sm" onClick={() => setOpen(false)}>Cancelar</button>
            <button className="btn-primary btn-sm" disabled={busy} onClick={pagar}>Confirmar pagamento</button>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Acrescentar um serviço a fazer (avulso, não vindo de problema) ─
function AddService({ joId, serviceTypes, onAdded, say, causeId, rotulo }: { joId: string; serviceTypes: any[]; onAdded: () => void; say: (k: 'err' | 'ok', t: string) => void; causeId?: string; rotulo?: string }) {
  const [open, setOpen] = useState(false)
  const [nome, setNome] = useState('')
  const [typeId, setTypeId] = useState('')
  const [busy, setBusy] = useState(false)

  const criar = async () => {
    if (!nome.trim()) return
    setBusy(true)
    try {
      await api(`/api/v1/os/${joId}/services`, { method: 'POST', body: JSON.stringify({ typeName: nome.trim(), serviceTypeId: typeId || null, causeId: causeId || null }) })
      setNome(''); setTypeId(''); setOpen(false); onAdded()
    } catch (e: any) { say('err', e?.message || 'Não guardou.') }
    finally { setBusy(false) }
  }

  if (!open) return <button className="accomp-add" onClick={() => setOpen(true)}><i className="ti ti-plus" aria-hidden="true"></i> {rotulo || 'Acrescentar serviço'}</button>
  return (
    <div className="svc-cost-form" style={{ marginTop: 8 }}>
      {serviceTypes.length > 0 && (
        <select value={typeId} onChange={e => { setTypeId(e.target.value); const t = serviceTypes.find((s: any) => s.id === e.target.value); if (t) setNome(t.name) }}>
          <option value="">— escolher da lista, ou escrever abaixo —</option>
          {serviceTypes.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      )}
      <input placeholder="nome do serviço (ex: DPF delete, remap, revisão)" value={nome} onChange={e => setNome(e.target.value)} autoFocus />
      <div className="wf-nav" style={{ marginTop: 8 }}>
        <button className="btn-ghost btn-sm" onClick={() => { setOpen(false); setNome(''); setTypeId('') }}>Cancelar</button>
        <button className="btn-primary btn-sm" disabled={busy || !nome.trim()} onClick={criar}>Acrescentar</button>
      </div>
    </div>
  )
}

function ServiceRow({ svc, onChanged, say, team, responsibleId, onDelete, pecasFechadas }: { svc: any; onChanged: () => void; say: (k: 'err' | 'ok', t: string) => void; team: any[]; responsibleId?: string | null; onDelete?: () => void; pecasFechadas?: string | null }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [hist, setHist] = useState<any[] | null>(null)
  const [pend, setPend] = useState<string | null>(null)   // estado à espera de motivo
  const [motivo, setMotivo] = useState('')
  const [outOpen, setOutOpen] = useState(false)
  const [suppliers, setSuppliers] = useState<any[]>([])
  const [showWorkers, setShowWorkers] = useState(false)
  const podePreco = useSession(s => s.can)('pricing:manage')
  const podeGerir = useSession(s => s.can)('os:manage')
  const [depts, setDepts] = useState<any[]>([])
  useEffect(() => { if (podePreco) api('/api/v1/departments').then(r => setDepts(r.data || [])).catch(() => {}) }, [podePreco])
  const [precoEdit, setPrecoEdit] = useState<string>(svc.price != null ? String(svc.price) : '')
  const [deptEdit, setDeptEdit] = useState<string>(svc.department_id || '')
  useEffect(() => { setPrecoEdit(svc.price != null ? String(svc.price) : ''); setDeptEdit(svc.department_id || '') }, [svc.price, svc.department_id])

  const OUT_LBL: any = { none: '', sent: 'Enviado ao fornecedor', at_supplier: 'No fornecedor', returned: 'Voltou do fornecedor' }
  const workers: any[] = svc.workers || []
  const temResponsavel = workers.some((w: any) => w.userId === responsibleId)

  const addWorker = async (userId: string, isHelper: boolean) => {
    try { await api(`/api/v1/os/services/${svc.id}/workers`, { method: 'POST', body: JSON.stringify({ userId, isHelper }) }); onChanged() }
    catch (e: any) { say('err', e?.message || 'Não foi possível registar.') }
  }
  const removeWorker = async (userId: string) => {
    try { await api(`/api/v1/os/services/${svc.id}/workers/${userId}`, { method: 'DELETE' }); onChanged() }
    catch { say('err', 'Não foi possível remover.') }
  }

  const abrirOut = async () => {
    setOutOpen(!outOpen)
    if (!outOpen && suppliers.length === 0) {
      try { const r = await api('/api/v1/suppliers'); setSuppliers(r.suppliers || []) } catch {}
    }
  }
  const gravarOut = async (patch: any) => {
    setBusy(true)
    try {
      await api(`/api/v1/os/services/${svc.id}/outsource`, { method: 'POST', body: JSON.stringify(patch) })
      onChanged()
    } catch (e: any) { say('err', e?.message || 'Não foi possível guardar.') }
    finally { setBusy(false) }
  }

  const gravarPreco = async (patch: any) => {
    try {
      await api(`/api/v1/os/services/${svc.id}/pricing`, { method: 'POST', body: JSON.stringify(patch) })
      onChanged()
    } catch (e: any) { say('err', e?.message || 'Não foi possível guardar o preço.') }
  }

  const mudar = async (novo: string, reason?: string) => {
    setBusy(true)
    try {
      await api(`/api/v1/os/services/${svc.id}/status`, { method: 'POST',
        body: JSON.stringify({ status: novo, reason: reason || null }) })
      setOpen(false); setPend(null); setMotivo('')
      // Ao concluir, pergunta quem trabalhou. Se ainda não há ninguém
      // e há um responsável do carro, entra ele por defeito.
      if (novo === 'done') {
        if ((svc.workers || []).length === 0 && responsibleId) {
          await api(`/api/v1/os/services/${svc.id}/workers`, { method: 'POST', body: JSON.stringify({ userId: responsibleId, isHelper: false }) })
        }
        setShowWorkers(true)
      }
      onChanged()
    } catch (e: any) { say('err', e?.message || 'Não foi possível mudar o estado.') }
    finally { setBusy(false) }
  }

  const escolher = (novo: string) => {
    if (novo === svc.status) { setOpen(false); return }
    const recuo = (ORDEM[novo] ?? 9) < (ORDEM[svc.status] ?? 0)
    if (PEDE_MOTIVO.includes(novo) || recuo) { setPend(novo); return }  // pede motivo
    mudar(novo)
  }

  const verHist = async () => {
    if (hist) { setHist(null); return }
    try { const r = await api(`/api/v1/os/services/${svc.id}/history`); setHist(r.history || []) }
    catch { say('err', 'Não foi possível carregar o histórico.') }
  }

  return (
    <div className="svc-row">
      <div className="svc-main">
        <div className="svc-name">{svc.type_name}
          {svc.source === 'diagnosis' && <span className="svc-src">do diagnóstico</span>}
          {svc.source === 'added' && <span className="svc-src">a fazer</span>}
          {onDelete && svc.status === 'pending' && <button className="svc-del" onClick={onDelete} title="Remover serviço"><i className="ti ti-x" aria-hidden="true"></i></button>}
        </div>
        <button className={`svc-state ${svcClass(svc.status)}`} onClick={() => setOpen(!open)} disabled={busy}>
          <i className={`ti ${svcIcon(svc.status)}`} aria-hidden="true"></i> {svcLabel(svc.status)}
          <i className="ti ti-chevron-down" aria-hidden="true"></i>
        </button>
      </div>
      {svc.status_note && <div className="svc-note">{svc.status_note}</div>}
      {svc.assigned_name && <div className="svc-assigned">com {svc.assigned_name}</div>}

      {open && !pend && (
        <div className="svc-picker">
          {SVC_STATES.map(([v, l, ic]) => (
            <button key={v} className={`svc-opt ${v === svc.status ? 'on' : ''}`} onClick={() => escolher(v)} disabled={busy}>
              <i className={`ti ${ic}`} aria-hidden="true"></i> {l}
            </button>
          ))}
        </div>
      )}

      {pend && (
        <div className="svc-motivo">
          <label className="fl">Porquê passa a "{svcLabel(pend)}"?</label>
          <textarea rows={2} value={motivo} onChange={e => setMotivo(e.target.value)}
            placeholder={pend === 'not_done' ? 'ex: cliente recusou / não era necessário' : pend === 'awaiting_part' ? 'ex: à espera do disco de travão' : 'motivo…'} />
          <div className="wf-nav" style={{ marginTop: 8 }}>
            <button className="btn-ghost btn-sm" onClick={() => { setPend(null); setMotivo('') }}>Cancelar</button>
            <button className="btn-primary btn-sm" disabled={busy || motivo.trim().length < 2} onClick={() => mudar(pend, motivo)}>Guardar</button>
          </div>
        </div>
      )}

      {/* (v127) as peças deste serviço: do stock (saem de lá nesse momento) ou escritas à mão (para comprar) */}
      <PecasDoServico svc={svc} podeMexer={podeGerir} fechado={pecasFechadas ?? null} onChanged={onChanged} say={say} />

      {svc.outsourced && (
        <div className="svc-out-badge">
          <i className="ti ti-external-link" aria-hidden="true"></i>
          {svc.supplier_name || 'Fornecedor'} · {OUT_LBL[svc.outsource_status] || 'terceirizado'}
        </div>
      )}

      {podeGerir && <button className="svc-out-toggle" onClick={abrirOut}>
        <i className="ti ti-building-store" aria-hidden="true"></i> {svc.outsourced ? 'Gerir terceirização' : 'Terceirizar este serviço'}
      </button>}
      {outOpen && (
        <div className="svc-out-panel">
          <button className={`chk ${svc.outsourced ? 'on' : ''}`} style={{ width: '100%', justifyContent: 'flex-start' }}
            onClick={() => gravarOut({ outsourced: !svc.outsourced })} disabled={busy}>
            <span className="chk-box">{svc.outsourced && <i className="ti ti-check" aria-hidden="true"></i>}</span>
            É feito por um fornecedor externo
          </button>

          {svc.outsourced && (
            <>
              <label className="fl" style={{ marginTop: 10 }}>Fornecedor</label>
              <select value={svc.supplier_id || ''} onChange={e => gravarOut({ outsourced: true, supplierId: e.target.value || null })} disabled={busy}>
                <option value="">— escolher —</option>
                {suppliers.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>

              <label className="fl" style={{ marginTop: 10 }}>Estado</label>
              <div className="seg-row">
                {['sent', 'at_supplier', 'returned'].map(st => (
                  <button key={st} className={`seg ${svc.outsource_status === st ? 'on' : ''}`}
                    onClick={() => gravarOut({ outsourced: true, status: st })} disabled={busy}>
                    {st === 'sent' ? 'Enviado' : st === 'at_supplier' ? 'No fornecedor' : 'Voltou'}
                  </button>
                ))}
              </div>

              {/* v124: o que o fornecedor cobra não se escreve no carro — lança-se no Lançar, como qualquer gasto. */}
            </>
          )}
        </div>
      )}

      {(svc.status === 'done' && workers.length > 0 && !showWorkers) && (
        <div className="svc-workers-sum">
          <i className="ti ti-users" aria-hidden="true"></i>
          {workers.map((w: any) => w.name + (w.isHelper ? ' (ajuda)' : '')).join(', ')}
          <button className="svc-workers-edit" onClick={() => setShowWorkers(true)}>alterar</button>
        </div>
      )}

      {showWorkers && (
        <div className="svc-workers-panel">
          <div className="swp-title">Quem trabalhou neste serviço?</div>
          {workers.length > 0 && (
            <div className="swp-chips">
              {workers.map((w: any) => (
                <span key={w.userId} className={`swp-chip ${w.isHelper ? 'help' : ''}`}>
                  {w.name}{w.isHelper && ' · ajuda'}
                  <button onClick={() => removeWorker(w.userId)}><i className="ti ti-x" aria-hidden="true"></i></button>
                </span>
              ))}
            </div>
          )}
          <div className="swp-add">
            <span className="swp-add-label">Acrescentar quem ajudou:</span>
            <div className="swp-add-list">
              {team.filter((m: any) => !workers.some((w: any) => w.userId === m.id)).map((m: any) => (
                <button key={m.id} className="swp-add-btn" onClick={() => addWorker(m.id, true)}>
                  <i className="ti ti-plus" aria-hidden="true"></i> {m.full_name}
                </button>
              ))}
            </div>
          </div>
          <button className="btn-primary btn-sm" style={{ marginTop: 10 }} onClick={() => setShowWorkers(false)}>Pronto</button>
        </div>
      )}

      <button className="svc-hist-toggle" onClick={verHist}>
        <i className="ti ti-history" aria-hidden="true"></i> {hist ? 'Esconder histórico' : 'Histórico'}
      </button>
      {hist && (
        <div className="svc-hist">
          {hist.length === 0 && <div className="svc-hist-empty">Sem transições.</div>}
          {hist.map((h: any, i: number) => (
            <div key={i} className="svc-hist-row">
              <span className="svc-hist-arrow">{h.from_status ? `${svcLabel(h.from_status)} → ` : ''}{svcLabel(h.to_status)}</span>
              <span className="svc-hist-meta">{h.by_name || '—'} · {new Date(h.changed_at).toLocaleString('pt-PT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
              {h.reason && <span className="svc-hist-reason">{h.reason}</span>}
            </div>
          ))}
        </div>
      )}

      {podePreco && (
        <div className="svc-pricing">
          <div className="svc-pricing-title"><i className="ti ti-currency-dollar" aria-hidden="true"></i> Orçamento <span className="opt-tag">só gestão</span></div>
          <div className="svc-pricing-row">
            <div style={{ flex: 1 }}>
              <label className="fl">Preço ao cliente (sem IVA)</label>
              <MoneyInput value={precoEdit} onChange={setPrecoEdit} />
            </div>
            <div style={{ flex: 1 }}>
              <label className="fl">Departamento</label>
              <select value={deptEdit} onChange={e => setDeptEdit(e.target.value)}>
                <option value="">— escolher —</option>
                {depts.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </div>
          </div>
          {((precoEdit === '' ? null : Number(precoEdit)) !== (svc.price != null ? Number(svc.price) : null) || deptEdit !== (svc.department_id || '')) && (
            <div className="wf-nav" style={{ marginTop: 8 }}>
              <button className="btn-ghost btn-sm" onClick={() => { setPrecoEdit(svc.price != null ? String(svc.price) : ''); setDeptEdit(svc.department_id || '') }}>Repor</button>
              <button className="btn-primary btn-sm" onClick={() => gravarPreco({ price: precoEdit === '' ? null : parseFloat(precoEdit), departmentId: deptEdit || null })}>Guardar orçamento</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── MARCAÇÃO RÁPIDA — a dona lança o mínimo (do WhatsApp) ─────
function QuickBooking({ onBack, onDone }: { onBack: () => void; onDone: () => void }) {
  const [f, setF] = useState<any>({ customerPhone: '', customerName: '', make: '', model: '', note: '', bookingDate: '' })
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string } | null>(null)

  const submeter = async () => {
    if (!f.customerPhone.trim() && !f.customerName.trim() && !f.note.trim() && !f.make.trim()) {
      setMsg({ kind: 'err', text: 'Escreve pelo menos alguma coisa (contacto, nome ou a queixa).' }); return
    }
    setBusy(true); setMsg(null)
    try {
      await api('/api/v1/bookings/quick', { method: 'POST', body: JSON.stringify({
        customerPhone: f.customerPhone || null, customerName: f.customerName || null,
        make: f.make || null, model: f.model || null,
        note: f.note.trim() || null, bookingDate: f.bookingDate || null,
      }) })
      setMsg({ kind: 'ok', text: 'Marcação lançada. O supervisor vê-a em "Marcações a tratar".' })
      setF({ customerPhone: '', customerName: '', make: '', model: '', note: '', bookingDate: '' })
      setTimeout(onDone, 900)
    } catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não guardou.' }) }
    finally { setBusy(false) }
  }

  return (
    <main className="reception">
      <div className="rec-top" style={{ marginBottom: 16 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Início</button>
        <h2 style={{ margin: 0, fontSize: 20 }}>Marcação rápida</h2><span />
      </div>

      <div className="banner i" style={{ marginBottom: 14 }}>
        <span style={{ fontWeight: 700, display: 'block', marginBottom: 3 }}>Só o essencial</span>
        Lança o mínimo do que o cliente disse no WhatsApp. O supervisor recolhe o resto e agenda.
      </div>

      {msg && <div className={`banner ${msg.kind === 'ok' ? 'ok' : 'err'}`} style={{ marginBottom: 12 }}>{msg.text}</div>}

      <div className="card">
        <label className="fl">Contacto (WhatsApp / telefone)</label>
        <input value={f.customerPhone} onChange={e => setF({ ...f, customerPhone: e.target.value })} placeholder="número do cliente" autoFocus />
        <label className="fl" style={{ marginTop: 10 }}>Nome do cliente (se souberes)</label>
        <input value={f.customerName} onChange={e => setF({ ...f, customerName: e.target.value })} placeholder="opcional" />
        <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
          <div style={{ flex: 1 }}>
            <label className="fl">Marca</label>
            <input value={f.make} onChange={e => setF({ ...f, make: e.target.value })} placeholder="ex: Toyota" />
          </div>
          <div style={{ flex: 1 }}>
            <label className="fl">Modelo</label>
            <input value={f.model} onChange={e => setF({ ...f, model: e.target.value })} placeholder="ex: Hilux" />
          </div>
        </div>
        <label className="fl" style={{ marginTop: 10 }}>O que precisa? (a queixa)</label>
        <textarea value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder="ex: barulho na frente, quer remap, revisão…" rows={3} style={{ width: '100%', boxSizing: 'border-box' }} />
        <label className="fl" style={{ marginTop: 10 }}>Quando, se souberes (opcional)</label>
        <input type="datetime-local" value={f.bookingDate} onChange={e => setF({ ...f, bookingDate: e.target.value })} />
        <button className="btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 16 }} disabled={busy} onClick={submeter}>
          {busy ? 'A lançar…' : 'Lançar marcação'}
        </button>
      </div>
    </main>
  )
}

// ── MARCAÇÕES A TRATAR — o Yury vê e completa ────────────────
function LeadsList({ onBack, onStart }: { onBack: () => void; onStart: (lead: any, mode: string) => void }) {
  const [list, setList] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [aberta, setAberta] = useState<string | null>(null)
  useEffect(() => { api('/api/v1/bookings/leads').then(r => setList(r.data || [])).catch(() => {}).finally(() => setLoading(false)) }, [])

  const quando = (d: string) => d ? new Date(d).toLocaleString('pt-PT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : null

  const tratada = async (id: string) => {
    try { await api(`/api/v1/bookings/leads/${id}/done`, { method: 'POST' }); setList(ls => ls.filter(l => l.id !== id)) } catch {}
  }

  return (
    <main className="reception">
      <div className="rec-top" style={{ marginBottom: 16 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Início</button>
        <h2 style={{ margin: 0, fontSize: 20 }}>Marcações a tratar</h2><span />
      </div>

      {loading ? <p className="empty">A carregar…</p> : list.length === 0 ? (
        <div className="banner ok">Não há marcações à espera. Tudo tratado.</div>
      ) : (
        <>
          <p className="hint" style={{ margin: '0 4px 12px' }}>Toca numa marcação para ver os detalhes. Depois recolhe o resto do cliente e inicia a recepção.</p>
          <div className="prob-list">
            {list.map((l: any) => (
              <div key={l.id} className="card lead-card" style={{ marginBottom: 8 }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }} onClick={() => setAberta(aberta === l.id ? null : l.id)}>
                  <div className="avatar" style={{ flexShrink: 0 }}><i className="ti ti-user" aria-hidden="true"></i></div>
                  <div style={{ flex: 1 }}>
                    <div className="h">{l.customer_name || l.customer_phone || 'Cliente'}{l.customer_name && l.customer_phone && <span className="sub" style={{ display: 'inline', marginLeft: 6 }}>· {l.customer_phone}</span>}</div>
                    {(l.make || l.model) && <div className="sub" style={{ marginTop: 1 }}><i className="ti ti-car" aria-hidden="true"></i> {[l.make, l.model].filter(Boolean).join(' ')}</div>}
                    {l.note && <div style={{ fontSize: 13.5, color: 'var(--ink-2)', margin: '4px 0' }}>{l.note}</div>}
                    <div className="sub">
                      {quando(l.booking_date) ? <span className="lead-when"><i className="ti ti-calendar-event" aria-hidden="true"></i> {quando(l.booking_date)}</span> : <span style={{ color: 'var(--ink-3)' }}>sem data</span>}
                      {l.created_by_name && <span> · lançou {l.created_by_name}</span>}
                    </div>
                  </div>
                  <i className={`ti ti-chevron-${aberta === l.id ? 'up' : 'down'}`} aria-hidden="true" style={{ color: 'var(--ink-3)', flexShrink: 0 }}></i>
                </div>
                {aberta === l.id && (
                  <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
                    <p className="hint" style={{ margin: '0 0 8px' }}>O que queres fazer com esta marcação? Os dados já vão preenchidos.</p>
                    <div className="lead-actions">
                      <button className="lead-act" onClick={() => onStart(l, 'schedule')}>
                        <i className="ti ti-calendar-plus" aria-hidden="true"></i>
                        <span><strong>Completar marcação</strong><small>agendar com mais detalhes</small></span>
                      </button>
                      <button className="lead-act" onClick={() => onStart(l, 'full')}>
                        <i className="ti ti-clipboard-check" aria-hidden="true"></i>
                        <span><strong>Receber — entrada completa</strong><small>o carro chegou, registar tudo</small></span>
                      </button>
                      <button className="lead-act" onClick={() => onStart(l, 'quick')}>
                        <i className="ti ti-bolt" aria-hidden="true"></i>
                        <span><strong>Receber — entrada rápida</strong><small>serviço rápido, o cliente espera</small></span>
                      </button>
                      <button className="lead-act subtle" onClick={() => tratada(l.id)}>
                        <i className="ti ti-check" aria-hidden="true"></i>
                        <span><strong>Marcar tratada</strong><small>sem abrir recepção</small></span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </main>
  )
}

// ── Campo de montante (MT) ───────────────────────────────────
// Milhares separados enquanto se escreve (12.500), vírgula decimal,
// máx. 2 casas, completa ",00" ao sair. Um ponto escrito no fim vira
// vírgula (teclados de telemóvel). Aceita colar "12,500.50" ou
// "12.500,50". Entrega ao pai sempre o valor canónico ("12500.5" ou "").
function parseMoneyText(raw: string): { int: string; dec: string | null } {
  const s = (raw || '').replace(/[^\d.,]/g, '')
  const last = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'))
  let intPart = s, dec: string | null = null
  if (last >= 0) {
    const after = s.slice(last + 1)
    if (after.length <= 2) { intPart = s.slice(0, last); dec = after }
  }
  intPart = intPart.replace(/[.,]/g, '').replace(/^0+(?=\d)/, '')
  return { int: intPart, dec }
}
const groupThousands = (i: string) => i.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
function moneyDisplay(p: { int: string; dec: string | null }, pad: boolean): string {
  if (!p.int && p.dec === null) return ''
  const i = groupThousands(p.int || '0')
  if (p.dec === null) return pad ? i + ',00' : i
  return i + ',' + (pad ? p.dec.padEnd(2, '0') : p.dec)
}
function moneyCanonical(p: { int: string; dec: string | null }): string {
  if (!p.int && !p.dec) return ''
  const n = Number((p.int || '0') + (p.dec ? '.' + p.dec : ''))
  return isFinite(n) ? String(n) : ''
}
function moneyFromValue(v: any): string {
  if (v === '' || v == null || isNaN(Number(v))) return ''
  const [i, d] = Number(v).toFixed(2).split('.')
  return groupThousands(i) + ',' + d
}
// Formatar um valor para mostrar (listas, totais): 12.500,00 MT
function fmtMT(v: any): string { return (moneyFromValue(v) || '0,00') + ' MT' }

function MoneyInput({ value, onChange, placeholder, autoFocus, style, id, selectOnFocus }: {
  value: any; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean; style?: any; id?: string
  selectOnFocus?: boolean      // campo que já vem preenchido e que se costuma trocar por inteiro: ao tocar, fica tudo seleccionado
}) {
  const [text, setText] = useState(() => moneyFromValue(value))
  useEffect(() => {
    const atual = moneyCanonical(parseMoneyText(text))
    const vindo = value === '' || value == null || isNaN(Number(value)) ? '' : String(Number(value))
    if (atual !== vindo) setText(moneyFromValue(value))
  }, [value])
  const mudar = (raw: string) => {
    const antes = parseMoneyText(text)
    if (antes.dec !== null && raw.length > text.length && raw.startsWith(text)) {
      const novo = raw.slice(text.length)
      if (/[.,]/.test(novo) || antes.dec.length >= 2) return   // já tem decimal / já tem 2 casas
    }
    const p = parseMoneyText(raw)
    if (p.dec !== null && p.dec.length > 2) p.dec = p.dec.slice(0, 2)
    setText(moneyDisplay(p, false))
    onChange(moneyCanonical(p))
  }
  return (
    <div className="money-input" style={style}>
      <input id={id} type="text" inputMode="decimal" autoComplete="off" value={text}
        placeholder={placeholder ?? '0,00'} autoFocus={autoFocus}
        onChange={e => mudar(e.target.value)}
        onFocus={e => {
          const el = e.currentTarget
          const p = parseMoneyText(text)
          if (p.dec === '00') {
            const semZeros = moneyDisplay({ int: p.int, dec: null }, false)
            // com selectOnFocus o texto muda já (e não daqui a nada), para a selecção ser feita sobre o texto final
            if (selectOnFocus) flushSync(() => setText(semZeros)); else setText(semZeros)
          }
          if (selectOnFocus) {
            const tudo = () => { try { if (document.activeElement === el) el.setSelectionRange(0, el.value.length) } catch { /* sem selecção neste browser */ } }
            tudo(); setTimeout(tudo, 0)      // já, e outra vez depois de o toque pôr o cursor
          }
        }}
        onBlur={() => setText(moneyDisplay(parseMoneyText(text), true))} />
      <span className="money-suffix">MT</span>
    </div>
  )
}

// ── LANÇAR — registar um movimento no dia-a-dia ──────────────
// Despesa, receita ou movimento interno (não conta no resultado).
// Categoria agrupada (plano configurável por oficina), departamento
// (ou transversal), meio de pagamento, e o carro quando o departamento
// trabalha em carros. É a Ponta A da conciliação.
const LANC_METHODS: [string, string][] = [['bank', 'Banco'], ['cash', 'Caixa (dinheiro)'], ['mpesa', 'M-Pesa'], ['emola', 'e-Mola'], ['card', 'Cartão']]
const LANC_METHOD_LABEL: Record<string, string> = Object.fromEntries(LANC_METHODS)
// A categoria de um lançamento como se lê nas listas: a principal e, nos recebimentos com várias, as outras a seguir.
const catNomes = (r: any): string => [r?.category_name || r?.category, ...(Array.isArray(r?.extra_categories) ? r.extra_categories : [])].filter(Boolean).join(' + ')
const LANC_MAX_CATS = 6      // a principal e mais cinco, como no servidor
// ── Memória do Lançar ────────────────────────────────────────
// Quem lança vários seguidos não tem de escolher o mesmo carro (ou o mesmo
// departamento, a mesma data, o mesmo meio) de cada vez — nem depois de sair
// do ecrã e voltar. Fica só neste aparelho, por utilizador, e vale
// LANC_MEMORIA_MIN minutos depois da última vez que se lançou ou se mudou o
// destino. Passado esse tempo o Lançar volta a abrir limpo, para um gasto
// solto não ir parar ao carro de há horas. O valor, a categoria e a
// descrição nunca ficam: são de cada lançamento.
const LANC_MEMORIA_MIN = 30
const LANC_CTX = ['flow', 'neutralDir', 'alvo', 'departmentId', 'isTransversal', 'jobOrderId', 'carLabel', 'plate', 'make', 'model', 'engine', 'paymentMethod', 'entryDate', 'vatIncluded'] as const
const lancMemChave = (quem: string) => `oh_lancar_${quem}`
function lerMemoriaLancar(quem: string, hoje: string): any | null {
  try {
    const m = JSON.parse(localStorage.getItem(lancMemChave(quem)) || 'null')
    const idade = m ? Date.now() - Number(m.ts) : NaN
    if (!m || typeof m.ctx !== 'object' || !m.ctx || !(idade >= 0) || idade > LANC_MEMORIA_MIN * 60000) return null
    if (!['cost', 'revenue', 'neutral'].includes(m.ctx.flow) || !['car', 'shop'].includes(m.ctx.alvo)) return null
    const ctx: any = {}
    for (const k of LANC_CTX) if (m.ctx[k] !== undefined) ctx[k] = m.ctx[k]
    // se passou a meia-noite, «hoje» continua a ser hoje; uma data escolhida de propósito mantém-se
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ctx.entryDate || '')) || (m.dia !== hoje && ctx.entryDate === m.dia)) ctx.entryDate = hoje
    return { ctx, manual: !!m.manual }
  } catch { return null }
}
// forcar = acabou de lançar: renova o prazo. Sem forcar, só escreve (e renova) se o destino mudou.
function guardarMemoriaLancar(quem: string, f: any, manual: boolean, hoje: string, forcar: boolean) {
  try {
    const ctx: any = {}
    for (const k of LANC_CTX) ctx[k] = f[k]
    if (!forcar) {
      const antes = JSON.parse(localStorage.getItem(lancMemChave(quem)) || 'null')
      if (antes && JSON.stringify(antes.ctx) === JSON.stringify(ctx) && !!antes.manual === manual && Date.now() - Number(antes.ts) <= LANC_MEMORIA_MIN * 60000) return
    }
    localStorage.setItem(lancMemChave(quem), JSON.stringify({ ts: Date.now(), dia: hoje, ctx, manual }))
  } catch { /* sem armazenamento (modo privado): fica só enquanto o ecrã estiver aberto */ }
}
function Lancar({ onBack, editEntry, onEditDone, backLabel, anual, linha }: { onBack: () => void; editEntry?: any; onEditDone?: () => void; backLabel?: string
  anual?: boolean      // aberto a partir dos custos fixos para lançar uma conta anual: gasto de toda a oficina, repartido por 12 meses
  // aberto a partir de uma linha do extracto (só o dono): o sentido, o valor que falta lançar, a data e o meio vêm da
  // linha; ao guardar, o lançamento fica ligado a ela. Não usa nem mexe na memória do Lançar.
  linha?: { id: string; date: string; valor: number; description: string; method: string; sug?: any; topo?: any
    onSaved: (r: { id: string; valor: number; aviso: string; texto: string }) => void }
}) {
  // O dono lança tudo e valida. Quem tem só "ledger:own" lança gastos e
  // recebimentos, vê apenas os seus e fica à espera da validação.
  const dono = useSession(s => s.can('pricing:manage'))
  const meuId = useSession(s => s.user?.id)
  const memId = `${useSession(st => st.tenant?.id) || 't'}_${meuId || 'u'}`     // a memória é de cada pessoa, em cada oficina
  const hoje = dataLocal()
  const vazio = { entryDate: hoje, flow: 'cost', neutralDir: 'out', categoryId: '', extraCategoryIds: [] as string[], departmentId: '', isTransversal: !dono, alvo: 'shop',
    paymentMethod: dono ? 'bank' : 'cash', amount: '', description: '', counterparty: '', plate: '', make: '', model: '', engine: '',
    jobOrderId: '', carLabel: '', isOpen: false, dueDate: '', vatIncluded: false, spreadMonths: '',
    split: false, parts: {} as Record<string, string> }      // (v126) «Os dois»: o valor dividido pelos departamentos do carro
  const rotuloCarro = (c: any) => [c.plate, [c.brand, c.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ') || c.number || 'Carro'
  // Ponto de partida: o que ficou na memória (se ainda vale). A corrigir um lançamento ou vindo de um carro, não.
  const deMemoria = (): { f: any; manual: boolean } => {
    const m = editEntry ? null : lerMemoriaLancar(memId, hoje)
    if (!m) return { f: vazio, manual: false }
    if (!dono && m.ctx.flow === 'neutral') m.ctx.flow = 'cost'
    return { f: { ...vazio, ...m.ctx }, manual: m.manual }
  }
  // Conta anual: começa num gasto de toda a oficina, repartido por 12 meses, com os detalhes abertos (a data do
  // pagamento e os meses estão lá). Não usa nem mexe na memória: a data de um pagamento antigo não deve seguir para outros lançamentos.
  const paraAnual = { ...vazio, flow: 'cost', alvo: 'shop', isTransversal: true, departmentId: '', spreadMonths: '12' }
  // Linha do extracto: o que a linha já diz fica preenchido; a categoria e o departamento vêm da sugestão, se houver.
  const daLinha = () => {
    const sai = linha!.valor < 0, s = linha!.sug
    const flow = s?.flow === 'neutral' ? 'neutral' : sai ? 'cost' : 'revenue'
    const serve = !!s && s.flow === flow
    return { ...vazio, flow, neutralDir: sai ? 'out' : 'in', entryDate: linha!.date, paymentMethod: linha!.method || 'bank',
      amount: String(Math.abs(linha!.valor)), description: String(linha!.description || '').slice(0, 120),
      categoryId: serve ? (s.categoryId || '') : '', isTransversal: serve ? !!s.isTransversal : false,
      departmentId: serve && !s.isTransversal ? (s.departmentId || '') : '', vatIncluded: serve && flow !== 'neutral' ? !!s.vatIncluded : false,
      counterparty: serve ? (s.counterparty || '') : '' }
  }
  const [manual, setManual] = useState(() => anual || linha ? false : deMemoria().manual)
  const [carQ, setCarQ] = useState('')
  const [cars, setCars] = useState<any[]>([])
  const [f, setF] = useState<any>(() => linha ? daLinha() : anual && dono && !editEntry ? paraAnual : deMemoria().f)
  const [depts, setDepts] = useState<any[]>([])
  const [cats, setCats] = useState<any[]>([])
  const [busy, setBusy] = useState(false)
  // junto = erro mostrado ao pé do botão Guardar (que está sempre à vista), em vez de no cimo da página
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string; junto?: boolean } | null>(null)
  const [todos, setTodos] = useState<any[]>([])
  const [mais, setMais] = useState(!!anual && !editEntry)
  const [foto, setFoto] = useState<Blob | null>(null)
  const [temFactura, setTemFactura] = useState(false)
  const [soPend, setSoPend] = useState(false)
  const [todasCats, setTodasCats] = useState(false)
  const [ultimasCats, setUltimasCats] = useState<string[]>([])   // as categorias do último lançamento: ficam à mão para o seguinte
  const [quem, setQuem] = useState<string[]>([])     // fornecedores e nomes já usados (sugestões)
  const [taxaIva, setTaxaIva] = useState(0)          // taxa de IVA da oficina (0 = não cobra IVA)
  const [taxaEdit, setTaxaEdit] = useState<number | null>(null)   // a taxa com que nasceu o lançamento que estou a corrigir
  const fotoRef = useRef<HTMLInputElement>(null)

  const loadRecentes = () => api('/api/v1/ledger').then(r => setTodos(r.entries || [])).catch(() => {})
  const [editId, setEditId] = useState<string | null>(null)
  const [editSource, setEditSource] = useState<string | null>(null)
  const limpar = () => { setEditId(null); setEditSource(null); setFoto(null); setTemFactura(false); setManual(false); setTaxaEdit(null) }
  // Depois de corrigir, cancelar ou apagar: o formulário volta ao destino que estava lembrado (o carro em que se ia), não a zero.
  const repor = () => { const m = deMemoria(); limpar(); setF(m.f); setManual(m.manual) }
  const aoTopo = () => window.scrollTo({ top: 0, behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  const carregar = (r: any) => {
    if (!dono && !r.pending_review) { setMsg({ kind: 'err', text: 'Este lançamento já foi confirmado. Só o dono o pode alterar.' }); window.scrollTo({ top: 0, behavior: 'smooth' }); return }
    const entra = Number(r.revenue) > 0
    const temC = !!(r.job_order_id || r.plate || r.make || r.model)
    setF({
      entryDate: String(r.entry_date || hoje).slice(0, 10),
      flow: r.flow || (entra ? 'revenue' : 'cost'), neutralDir: entra ? 'in' : 'out',
      categoryId: r.category_id || '', extraCategoryIds: Array.isArray(r.extra_category_ids) ? r.extra_category_ids : [],
      departmentId: r.department_id || '', isTransversal: !!r.is_transversal, alvo: temC ? 'car' : 'shop',
      paymentMethod: r.payment_method || 'bank', amount: String(Number(entra ? r.revenue : r.cost)),
      description: r.description || '', counterparty: r.counterparty || '',
      plate: r.plate || '', make: r.make || '', model: r.model || '', engine: r.engine || '',
      jobOrderId: r.job_order_id || '', carLabel: r.job_order_id ? rotuloCarro({ plate: r.plate, brand: r.make, model: r.model }) : '',
      isOpen: !!r.is_open, dueDate: r.due_date ? String(r.due_date).slice(0, 10) : '',
      vatIncluded: !!r.vat_included, spreadMonths: r.spread_months ? String(r.spread_months) : '',
    })
    setManual(!r.job_order_id && temC); setTaxaEdit(r.vat_included && r.vat_rate != null ? Number(r.vat_rate) : null)
    setEditId(r.id); setEditSource(r.source || null); setMsg(null); setFoto(null); setTemFactura(!!r.has_receipt); setMais(true)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  useEffect(() => { if (editEntry) carregar(editEntry) }, [editEntry])
  const cancelarEdicao = () => { repor(); if (editEntry) onEditDone?.() }
  const apagar = async () => {
    if (!editId || !confirm('Apagar este lançamento?')) return
    try { await api(`/api/v1/ledger/${editId}`, { method: 'DELETE' }); setMsg({ kind: 'ok', text: 'Apagado.' }); repor(); loadRecentes(); aoTopo(); if (editEntry) onEditDone?.() }
    catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não apagou.', junto: true }) }
  }
  useEffect(() => { if (!editEntry) window.scrollTo(0, 0) }, [])     // abre sempre no cimo, onde está o valor
  useEffect(() => {
    api('/api/v1/ledger/departments').then(r => setDepts(r.departments || [])).catch(() => {})
    api('/api/v1/ledger/categories').then(r => { setCats(r.categories || []); setTaxaIva(Number(r.vatRate) || 0) }).catch(() => {})
    api('/api/v1/ledger/counterparties').then(r => setQuem(r.names || [])).catch(() => {})
    loadRecentes()
  }, [])

  const catsDoSentido = cats.filter((c: any) => c.flow === f.flow)
  const grupos: [string, any[]][] = []
  for (const c of catsDoSentido) {
    const g = grupos.find(x => x[0] === c.group_name)
    if (g) g[1].push(c); else grupos.push([c.group_name, [c]])
  }
  const catSel = cats.find((c: any) => c.id === f.categoryId)
  // Num recebimento pode marcar-se mais de uma categoria (um carro costuma ter peças, mão de obra e o resto).
  // A primeira escolhida é a principal; as outras são etiquetas. Num gasto escolhe-se uma só, porque é ela
  // que diz se o custo é fixo ou variável.
  const variasCats = f.flow === 'revenue'
  const catsEscolhidas: string[] = f.categoryId ? [f.categoryId, ...(variasCats ? (f.extraCategoryIds || []) : [])] : []
  const tocarCat = (id: string) => setF((p: any) => {
    if (p.flow !== 'revenue') return { ...p, categoryId: id, extraCategoryIds: [] }
    const todas: string[] = p.categoryId ? [p.categoryId, ...(p.extraCategoryIds || [])] : []
    const novas = todas.includes(id) ? todas.filter(x => x !== id) : [...todas, id]
    if (novas.length > LANC_MAX_CATS) return p
    return { ...p, categoryId: novas[0] || '', extraCategoryIds: novas.slice(1) }
  })
  const nomesEscolhidas = catsEscolhidas.map(id => cats.find((c: any) => c.id === id)?.name).filter(Boolean) as string[]
  const deptsCarro = depts.filter((d: any) => d.tracks_vehicles)
  const neutral = f.flow === 'neutral'
  const temCarro = !neutral && f.alvo === 'car'
  // O que fica à vista por cima do valor: para que carro se está a lançar e, se não for hoje, com que data.
  const carroTxt = !temCarro ? '' : f.jobOrderId ? (f.carLabel || 'Carro escolhido') : manual ? [f.plate, [f.make, f.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ') : ''
  // (v126) «Os dois»: um lançamento de um carro dividido pelos departamentos que trabalham em carros. Cada parte
  // pode levar o seu valor; as que ficarem por escrever repartem por igual o que sobra (sem escrever nada: metade a
  // cada um). «0» tira um departamento da divisão. Só ao lançar: depois, cada parte é um lançamento e corrige-se por si.
  const dividir = temCarro && !editId && deptsCarro.length > 1 && !!f.split
  const numero = (t: any) => { const x = parseFloat(String(t ?? '').replace(/\s/g, '').replace(',', '.')); return isNaN(x) ? null : x }
  const valorTotal = numero(f.amount) || 0
  const partes: { id: string; name: string; escrito: boolean; valor: number }[] = (() => {
    if (!dividir) return []
    const escritas = deptsCarro.map((d: any) => ({ d, v: numero((f.parts || {})[d.id]) }))
    const soma = escritas.reduce((a: number, x: any) => a + (x.v ?? 0), 0)
    const livres = escritas.filter((x: any) => x.v == null)
    const resto = emPartesIguais(Math.max(0, Math.round((valorTotal - soma) * 100) / 100), livres.length)
    let k = 0
    return escritas.map((x: any) => ({ id: x.d.id, name: x.d.name, escrito: x.v != null, valor: x.v != null ? x.v : (resto[k++] || 0) }))
  })()
  const somaPartes = Math.round(partes.reduce((a, x) => a + x.valor, 0) * 100) / 100
  const partesBoas = partes.filter(x => x.valor > 0.004)
  const difPartes = Math.round((valorTotal - somaPartes) * 100) / 100
  const deptTxt = dividir ? partesBoas.map(x => x.name).join(' + ')
    : temCarro && deptsCarro.length > 1 ? (deptsCarro.find((d: any) => d.id === f.departmentId)?.name || '') : ''
  const outroDia = f.entryDate !== hoje
  // (v126) Matrícula escrita à mão: se já há um carro com ela no sistema (escrita de que maneira for), diz-se qual é
  // antes de guardar — o servidor liga o lançamento a esse carro.
  const [carroDaPlaca, setCarroDaPlaca] = useState<any>(null)
  useEffect(() => {
    setCarroDaPlaca(null)
    if (!temCarro || f.jobOrderId || !manual || normPlaca(f.plate).length < 4) return
    let vivo = true
    const t = setTimeout(() => {
      api(`/api/v1/ledger/car-by-plate?plate=${encodeURIComponent(f.plate)}&date=${encodeURIComponent(f.entryDate || '')}`)
        .then(r => { if (vivo) setCarroDaPlaca(r?.car || null) }).catch(() => {})
    }, 350)
    return () => { vivo = false; clearTimeout(t) }
  }, [f.plate, f.entryDate, manual, temCarro, f.jobOrderId])

  const paraCarro = (extra: any = {}) => setF((p: any) => {
    const actual = deptsCarro.find((d: any) => d.id === p.departmentId)
    return { ...p, alvo: 'car', isTransversal: false, departmentId: actual ? actual.id : (deptsCarro[0]?.id || ''), ...extra }
  })
  const paraOficina = () => setF((p: any) => ({ ...p, alvo: 'shop', isTransversal: !dono, departmentId: '', jobOrderId: '', carLabel: '', plate: '', make: '', model: '', engine: '' }))

  useEffect(() => {
    if (!temCarro || f.jobOrderId || manual) return
    const t = setTimeout(() => { api(`/api/v1/ledger/cars?q=${encodeURIComponent(carQ)}`).then(r => setCars(r.cars || [])).catch(() => {}) }, 250)
    return () => clearTimeout(t)
  }, [carQ, temCarro, f.jobOrderId, manual])

  // A memória acompanha o destino: escreve-se quando ele muda (e ao lançar), nunca a meio de uma correcção.
  useEffect(() => {
    if (editId || editEntry || anual || linha) return
    guardarMemoriaLancar(memId, f, manual, hoje, false)
  }, [editId, manual, ...LANC_CTX.map(k => f[k])])
  useEffect(() => { setMsg(m => (m?.junto ? null : m)) }, [f, foto])   // o erro ao pé do Guardar sai assim que se mexe no formulário
  useEffect(() => {                                        // o departamento lembrado pode ter sido apagado entretanto
    if (!depts.length || editId) return
    setF((p: any) => !p.departmentId || depts.some((d: any) => d.id === p.departmentId) ? p : { ...p, departmentId: '' })
  }, [depts])

  // Os últimos carros com lançamentos (dos que esta pessoa pode ver: o dono vê todos, a equipa só os seus):
  // voltar a um deles é um toque, sem procurar.
  const recentes: any[] = []
  for (const r of todos) {
    if (!(r.job_order_id || r.plate || r.make || r.model)) continue
    const k = r.job_order_id || (normPlaca(r.plate) ? `p:${normPlaca(r.plate)}` : [r.make, r.model].map((x: any) => String(x || '').trim().toLowerCase()).join('|'))
    if (recentes.some(x => x.k === k)) continue
    recentes.push({ k, jobOrderId: r.job_order_id || '', plate: r.plate || '', make: r.make || '', model: r.model || '', engine: r.engine || '', departmentId: r.department_id || '' })
    if (recentes.length >= 4) break
  }
  const escolherRecente = (c: any) => {
    const dep = deptsCarro.find((d: any) => d.id === c.departmentId)
    const doDep = dep ? { departmentId: dep.id, isTransversal: false } : {}
    setManual(!c.jobOrderId)
    setF((p: any) => c.jobOrderId
      ? { ...p, ...doDep, jobOrderId: c.jobOrderId, carLabel: rotuloCarro({ plate: c.plate, brand: c.make, model: c.model }), plate: c.plate, make: c.make, model: c.model, engine: '' }
      : { ...p, ...doDep, jobOrderId: '', carLabel: '', plate: c.plate, make: c.make, model: c.model, engine: c.engine })
  }

  // Ao trocar entre gasto e recebimento o visto do IVA volta a desligado: não se arrasta de um tipo para o outro.
  const mudarSentido = (flow: string) => { setTodasCats(false); setF({ ...f, flow, categoryId: '', extraCategoryIds: [], vatIncluded: false }) }
  // «IVA incluído»: quanto do valor escrito é IVA, à taxa do lançamento (ou à da oficina, se é novo).
  const taxaDoForm = taxaEdit ?? taxaIva
  const valForm = parseFloat(String(f.amount).replace(',', '.'))
  const ivaForm = f.vatIncluded && taxaDoForm > 0 && valForm > 0 ? Math.round(valForm * taxaDoForm / (100 + taxaDoForm) * 100) / 100 : 0
  // Plano de categorias comprido: mostra primeiro as que mais se usam.
  const uso = new Map<string, number>()
  for (const r of todos) for (const id of [r.category_id, ...(Array.isArray(r.extra_category_ids) ? r.extra_category_ids : [])]) if (id) uso.set(id, (uso.get(id) || 0) + 1)
  const frequentes = catsDoSentido.length > 8
    ? catsDoSentido.filter((c: any) => uso.has(c.id)).sort((a: any, b: any) => (uso.get(b.id) || 0) - (uso.get(a.id) || 0)).slice(0, 6) : []
  const resumido = !todasCats && frequentes.length >= 3
  // à lista curta juntam-se as categorias escolhidas e as do último lançamento, se não estiverem lá
  const aMais = [...catsEscolhidas, ...ultimasCats].map(id => cats.find((c: any) => c.id === id))
    .filter((c: any, i: number, arr: any[]) => c && c.flow === f.flow && !frequentes.some((x: any) => x.id === c.id) && arr.findIndex((y: any) => y?.id === c.id) === i)
  const curtas = resumido ? [...frequentes, ...aMais] : []

  const enviarFactura = async (id: string, blob: Blob) => {
    const img = await compressImage(blob, 1400, 0.7)
    const b64 = await new Promise<string>((res, rej) => {
      const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.onerror = () => rej(new Error('leitura')); fr.readAsDataURL(img)
    })
    await api(`/api/v1/ledger/${id}/receipt`, { method: 'POST', body: JSON.stringify({ imageBase64: b64 }) })
  }
  const verFactura = async () => {
    if (!editId) return
    try { const r = await api(`/api/v1/ledger/${editId}/receipt`); if (r.url) window.open(r.url, '_blank') }
    catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não foi possível abrir a factura.', junto: true }) }
  }

  const lancar = async () => {
    const val = parseFloat(String(f.amount).replace(',', '.'))
    if (isNaN(val) || val <= 0) { setMsg({ kind: 'err', text: 'Escreve o valor.', junto: true }); return }
    if (!f.categoryId) { setMsg({ kind: 'err', text: 'Escolhe a categoria.', junto: true }); return }
    if (temCarro && !f.jobOrderId && !(manual && (f.plate || f.make || f.model))) { setMsg({ kind: 'err', text: 'Escolhe o carro (ou muda para "A oficina").', junto: true }); return }
    if (dividir) {
      if (partesBoas.length < 2) { setMsg({ kind: 'err', text: 'Para dividir, pelo menos dois departamentos têm de ficar com uma parte.', junto: true }); return }
      if (Math.abs(difPartes) > 0.009) { setMsg({ kind: 'err', text: difPartes > 0 ? `As partes somam ${fmtMT(somaPartes)}: faltam ${fmtMT(difPartes)} para os ${fmtMT(val)}.` : `As partes somam ${fmtMT(somaPartes)}: passam ${fmtMT(-difPartes)} dos ${fmtMT(val)}.`, junto: true }); return }
    } else if (!neutral && !f.isTransversal && !f.departmentId) { setMsg({ kind: 'err', text: temCarro ? 'Escolhe o departamento do carro.' : 'Escolhe o departamento (ou "Toda a oficina").', junto: true }); return }
    const entra = f.flow === 'revenue' || (neutral && f.neutralDir === 'in')
    setBusy(true); setMsg(null)
    try {
      const r = await api(editId ? `/api/v1/ledger/${editId}` : '/api/v1/ledger', { method: editId ? 'PATCH' : 'POST', body: JSON.stringify({
        entryDate: f.entryDate, categoryId: f.categoryId, extraCategoryIds: variasCats ? (f.extraCategoryIds || []) : [],
        departmentId: neutral || f.isTransversal ? null : dividir ? partesBoas[0].id : f.departmentId, isTransversal: !neutral && f.isTransversal,
        ...(dividir ? { split: partesBoas.map(x => ({ departmentId: x.id, amount: x.valor })) } : {}),
        paymentMethod: f.paymentMethod || null,
        description: f.description || null, counterparty: f.counterparty || null,
        jobOrderId: temCarro && f.jobOrderId ? f.jobOrderId : null,
        plate: temCarro ? (f.plate || null) : null, make: temCarro ? (f.make || null) : null,
        model: temCarro ? (f.model || null) : null, engine: temCarro ? (f.engine || null) : null,
        cost: entra ? 0 : val, revenue: entra ? val : 0,
        isOpen: !neutral && !!f.isOpen, dueDate: !neutral && f.isOpen && f.dueDate ? f.dueDate : null,
        vatIncluded: !neutral && !!f.vatIncluded,
        ...(dono ? { spreadMonths: f.flow === 'cost' ? (parseInt(String(f.spreadMonths), 10) || 0) : 0 } : {}),
        ...(linha && !editId ? { statementLineId: linha.id } : {}),
      }) })
      const id = editId || r?.id
      let avisoFactura = ''
      if (foto && id) {
        try { await enviarFactura(id, foto) }
        catch { avisoFactura = ' A fotografia da factura não subiu — abre o lançamento e tenta de novo.' }
      }
      const kind = avisoFactura ? 'err' : 'ok'
      if (linha && !editId) {      // quem abriu a linha decide o que vem a seguir (a linha seguinte, ou o resto desta)
        linha.onSaved({ id, valor: entra ? val : -val, aviso: avisoFactura, texto: `Lançado: ${nomesEscolhidas.length ? nomesEscolhidas.join(' + ') + ', ' : ''}${fmtMT(val)}.` })
        return
      }
      // (v126) o servidor ligou o lançamento a um carro pela matrícula: diz-se a qual
      const ligadoTxt = r?.linkedTo ? ` Ficou ligado ao carro ${r.linkedTo.plate || ''}${r.linkedTo.number ? ` (${r.linkedTo.number})` : ''}.` : ''
      if (editId) {
        setMsg({ kind, text: 'Alterado.' + ligadoTxt + avisoFactura }); repor(); loadRecentes(); aoTopo()
        if (editEntry && !avisoFactura) onEditDone?.()
        return
      }
      const divididoTxt = dividir ? ` Dividido: ${partesBoas.map(x => `${x.name} ${fmtMT(x.valor)}`).join(' + ')}.` : ''
      setMsg({ kind, text: `Lançado: ${nomesEscolhidas.length ? nomesEscolhidas.join(' + ') + ', ' : ''}${fmtMT(val)}.` + divididoTxt + ligadoTxt
        + (f.isOpen && !neutral ? ` Fica nos pendentes até ser ${entra ? 'recebido' : 'pago'}.` : dono ? '' : ' Fica por confirmar pelo dono.') + avisoFactura })
      // Lançar vários seguidos: o sentido, a data, o destino (carro ou oficina), o meio e o visto do IVA ficam.
      // Limpa-se só o que é de cada lançamento: valor, categoria, descrição, a quem, prazo, factura.
      const seguinte = { ...vazio, flow: f.flow, neutralDir: f.neutralDir, entryDate: f.entryDate, departmentId: f.departmentId,
        isTransversal: f.isTransversal, alvo: f.alvo, paymentMethod: f.paymentMethod, isOpen: false, dueDate: '', vatIncluded: !neutral && !!f.vatIncluded,
        split: !!f.split && f.alvo === 'car', parts: {},            // continua dividido para o mesmo carro; os valores de cada parte são de cada lançamento
        // o carro ligado pela matrícula passa a ser o carro escolhido, para os lançamentos seguintes
        ...(f.alvo === 'car' ? (r?.linkedTo ? { jobOrderId: r.linkedTo.id, carLabel: rotuloCarro(r.linkedTo), plate: r.linkedTo.plate || f.plate, make: r.linkedTo.brand || f.make, model: r.linkedTo.model || f.model, engine: '' }
          : { jobOrderId: f.jobOrderId, carLabel: f.carLabel, plate: f.plate, make: f.make, model: f.model, engine: f.engine }) : {}),
        ...(anual && f.flow === 'cost' ? { spreadMonths: f.spreadMonths } : {}) }       // a lançar contas anuais seguidas, os meses ficam
      setF(seguinte); setUltimasCats(catsEscolhidas)
      if (r?.linkedTo) setManual(false)            // a matrícula escrita à mão era de um carro do sistema: passa a ser o carro escolhido
      if (!anual) guardarMemoriaLancar(memId, seguinte, r?.linkedTo ? false : manual, hoje, true)
      setFoto(null); setTemFactura(false)
      loadRecentes()
      // volta ao cimo, onde estão a confirmação e o valor do próximo; com teclado físico, o cursor já fica no valor
      aoTopo()
      if (window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) setTimeout(() => document.getElementById('lanc-valor')?.focus({ preventScroll: true }), 60)
    } catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não guardou.', junto: true }) }
    finally { setBusy(false) }
  }

  const validar = async (id: string) => {
    try { await api(`/api/v1/ledger/${id}/confirm`, { method: 'POST', body: JSON.stringify({ confirmed: true }) }); loadRecentes() }
    catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não foi possível confirmar.' }); aoTopo() }
  }

  const sinal = (r: any) => Number(r.revenue) > 0 ? 'in' : 'out'
  const pendentes = todos.filter((r: any) => r.pending_review)
  const lista = (dono && soPend ? pendentes : todos).slice(0, dono ? 60 : 60)

  return (
    <main className="reception lancar">
      <div className="page-head">
        <h1>{editId ? 'Corrigir lançamento' : linha ? 'Lançar do extracto' : 'Lançar'}</h1>
        {backLabel && <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> {backLabel}</button>}
      </div>
      {linha?.topo}

      {msg && !msg.junto && <div className={`banner ${msg.kind === 'ok' ? 'ok' : 'err'}`} style={{ marginBottom: 12 }} role="status">{msg.text}</div>}

      {editId && editSource === 'os' && (
        <div className="banner i" style={{ marginBottom: 12 }}>
          Este veio do pagamento de um carro — se o pagamento for desmarcado ou refeito, é recriado automaticamente.
        </div>
      )}
      <div className="card lanc-card">
        <div className="seg" role="tablist" aria-label="Tipo de lançamento">
          {!(linha && linha.valor > 0) && <button role="tab" aria-selected={f.flow === 'cost'} className={f.flow === 'cost' ? 'on' : ''} onClick={() => mudarSentido('cost')}>Gasto</button>}
          {!(linha && linha.valor < 0) && <button role="tab" aria-selected={f.flow === 'revenue'} className={f.flow === 'revenue' ? 'on' : ''} onClick={() => mudarSentido('revenue')}>Recebimento</button>}
          {dono && <button role="tab" aria-selected={neutral} className={neutral ? 'on' : ''} onClick={() => mudarSentido('neutral')}>Interno</button>}
        </div>
        {neutral && (
          <div className="lanc-neutral-note">
            Transferências, reforços de caixa, adiantamentos. Ficam registados mas <strong>não contam</strong> como receita nem despesa.
            {!linha && <div className="lanc-dir">
              <button className={f.neutralDir === 'in' ? 'on' : ''} onClick={() => setF({ ...f, neutralDir: 'in' })}>Entrou dinheiro</button>
              <button className={f.neutralDir === 'out' ? 'on' : ''} onClick={() => setF({ ...f, neutralDir: 'out' })}>Saiu dinheiro</button>
            </div>}
          </div>
        )}

        {anual && dono && !editId && f.flow === 'cost' && (
          <div className="lanc-neutral-note lanc-anual-nota">Conta de vários meses (licença, seguro): escreve o <strong>valor inteiro</strong> que pagaste e, em baixo, a <strong>data do pagamento</strong> (pode ser de há meses) e por quantos meses se reparte: 3, 6, 12 ou os que forem. Nas contas pesa uma parte em cada mês, desde o mês do pagamento; o dinheiro só conta no mês em que saiu.</div>
        )}
        {!editId && (carroTxt || (outroDia && !linha)) && (
          <div className="lanc-ctx">
            {carroTxt && (
              <div className="lanc-ctx-l">
                <i className="ti ti-car" aria-hidden="true"></i>
                <span>Para <strong>{carroTxt}</strong>{deptTxt ? ` · ${deptTxt}` : ''}</span>
                <button type="button" className="lanc-ctx-b" onClick={() => document.getElementById('lanc-para')?.scrollIntoView({ block: 'center', behavior: 'smooth' })}>Mudar</button>
              </div>
            )}
            {outroDia && !linha && (
              <div className="lanc-ctx-l">
                <i className="ti ti-calendar" aria-hidden="true"></i>
                <span>Com data de <strong>{dataPt(f.entryDate)}</strong></span>
                <button type="button" className="lanc-ctx-b" onClick={() => setF({ ...f, entryDate: hoje })}>Pôr hoje</button>
              </div>
            )}
          </div>
        )}

        <div className="lanc-bloco">
          <label className="sec-title" htmlFor="lanc-valor">Valor</label>
          <div className="money-big">
            <MoneyInput id="lanc-valor" value={f.amount} onChange={v => setF({ ...f, amount: v })} placeholder="0,00" selectOnFocus={!!linha} />
            <span>MT</span>
          </div>
          {linha && !editId && <div className="lanc-nature lanc-da-linha">Faltam lançar {fmtMT(Math.abs(linha.valor))} desta linha. Se ela juntar várias coisas, põe aqui só uma e lança o resto a seguir.</div>}
          {!neutral && taxaDoForm > 0 && (
            <button type="button" role="checkbox" aria-checked={!!f.vatIncluded} className={`chk lanc-iva ${f.vatIncluded ? 'on' : ''}`} onClick={() => setF({ ...f, vatIncluded: !f.vatIncluded })}>
              <span className="chk-box">{f.vatIncluded && <i className="ti ti-check" aria-hidden="true"></i>}</span>
              <span className="lanc-iva-txt">
                <strong>IVA incluído</strong>
                <small>{f.vatIncluded
                  ? (ivaForm > 0 ? `${fmtMT(ivaForm)} são IVA (${String(taxaDoForm).replace('.', ',')}%). Sem IVA: ${fmtMT(valForm - ivaForm)}.` : `O valor já tem o IVA de ${String(taxaDoForm).replace('.', ',')}% lá dentro.`)
                  : `Marca se a factura tem IVA. Sem o visto, o valor conta por inteiro e fica fora do IVA.`}</small>
              </span>
            </button>
          )}
        </div>

        <div className="lanc-bloco">
          <div className="sec-title">Categoria</div>
          {catsDoSentido.length === 0 && <div className="lanc-nature">Sem categorias para este tipo.</div>}
          {variasCats && catsDoSentido.length > 1 && (
            <div className="lanc-varias" role="status">{catsEscolhidas.length > 1
              ? `${catsEscolhidas.length} categorias neste recebimento. O valor fica inteiro, sem repartir entre elas.`
              : 'Podes marcar mais de uma: peças e mão de obra, por exemplo.'}</div>
          )}
          {resumido && (
            <div className="chips">
              {curtas.map((c: any) => (
                <button key={c.id} className={`chip ${catsEscolhidas.includes(c.id) ? 'on' : ''}`} aria-pressed={catsEscolhidas.includes(c.id)} onClick={() => tocarCat(c.id)}>{c.name}</button>
              ))}
              <button className="chip chip-mais" onClick={() => setTodasCats(true)}>Todas as categorias…</button>
            </div>
          )}
          {!resumido && grupos.map(([g, listaCats]) => (
            <div key={g || 'x'} className="chip-group">
              {grupos.length > 1 && g && <div className="chip-group-t">{g}</div>}
              <div className="chips">
                {listaCats.map((c: any) => (
                  <button key={c.id} className={`chip ${catsEscolhidas.includes(c.id) ? 'on' : ''}`} aria-pressed={catsEscolhidas.includes(c.id)} onClick={() => tocarCat(c.id)}>{c.name}</button>
                ))}
              </div>
            </div>
          ))}
          {dono && catSel?.nature && <div className="lanc-nature">{catSel.nature === 'fixed' ? 'Custo fixo — repete-se todos os meses' : 'Custo variável'}</div>}
          {dono && catSel?.staff_cost && <div className="lanc-nature lanc-pessoal">Salários e bónus não entram na conta da comissão. Escolhe o departamento da pessoa; em «Toda a oficina», reparte-se por todos.</div>}

        </div>

        {!neutral && (
          <div className="lanc-bloco" id="lanc-para">
            <div className="sec-title">É para</div>
            <div className="alvo">
              {deptsCarro.length > 0 && (
                <button className={f.alvo === 'car' ? 'on' : ''} aria-pressed={f.alvo === 'car'} onClick={() => paraCarro()}>
                  <small>Um carro</small><strong>{f.alvo === 'car' && (f.carLabel || f.plate) ? (f.carLabel || f.plate) : 'Escolher'}</strong>
                </button>
              )}
              <button className={f.alvo === 'shop' ? 'on' : ''} aria-pressed={f.alvo === 'shop'} onClick={paraOficina}>
                <small>A oficina</small><strong>No geral</strong>
              </button>
            </div>

            {temCarro && deptsCarro.length > 1 && (
              <div className="chips" style={{ marginTop: 10 }} role="group" aria-label="Departamento">
                {deptsCarro.map((d: any) => (
                  <button key={d.id} className={`chip ${!dividir && f.departmentId === d.id ? 'on' : ''}`} aria-pressed={!dividir && f.departmentId === d.id} onClick={() => setF({ ...f, departmentId: d.id, isTransversal: false, split: false, parts: {} })}>{d.name}</button>
                ))}
                {!editId && <button className={`chip lanc-chip-dividir ${dividir ? 'on' : ''}`} aria-pressed={dividir} onClick={() => setF({ ...f, split: true, isTransversal: false, parts: {} })}>{deptsCarro.length === 2 ? 'Os dois' : 'Dividir'}</button>}
              </div>
            )}
            {dividir && (
              <div className="lanc-split" role="group" aria-label="Valor de cada departamento">
                <div className="lanc-nature">Quanto é de cada um. Sem escrever nada, {partes.length === 2 ? 'fica metade a cada um' : 'reparte-se por igual'}{partes.length > 2 ? '; «0» deixa um departamento de fora' : ''}.</div>
                {partes.map(x => (
                  <div key={x.id} className="lanc-split-linha">
                    <label htmlFor={`lanc-parte-${x.id}`}>{x.name}</label>
                    <div className="lanc-split-campo">
                      <input id={`lanc-parte-${x.id}`} inputMode="decimal" value={(f.parts || {})[x.id] ?? ''} placeholder={valorTotal > 0 ? moneyFromValue(x.valor) : (partes.length === 2 ? 'metade' : 'a sua parte')}
                        onChange={e => setF({ ...f, parts: { ...(f.parts || {}), [x.id]: e.target.value.replace(/[^0-9.,]/g, '') } })} />
                      <span aria-hidden="true">MT</span>
                    </div>
                  </div>
                ))}
                {valorTotal > 0
                  ? <div className={`lanc-split-soma ${Math.abs(difPartes) > 0.009 || partesBoas.length < 2 ? 'mal' : 'bem'}`} role="status">
                      {partesBoas.length < 2 ? 'Pelo menos dois departamentos têm de ficar com uma parte.'
                        : Math.abs(difPartes) <= 0.009 ? `${partesBoas.map(x => `${x.name} ${fmtMT(x.valor)}`).join(' + ')} = ${fmtMT(valorTotal)}`
                        : difPartes > 0 ? `Faltam ${fmtMT(difPartes)} para os ${fmtMT(valorTotal)}.` : `Passam ${fmtMT(-difPartes)} dos ${fmtMT(valorTotal)}.`}
                    </div>
                  : <div className="lanc-split-soma" role="status">Escreve o valor em cima; divide-se aqui.</div>}
              </div>
            )}
            {f.alvo === 'shop' && dono && (
              <div className="chips" style={{ marginTop: 10 }}>
                {depts.map((d: any) => (
                  <button key={d.id} className={`chip ${!f.isTransversal && f.departmentId === d.id ? 'on' : ''}`} aria-pressed={!f.isTransversal && f.departmentId === d.id}
                    onClick={() => setF({ ...f, departmentId: d.id, isTransversal: false })}>{d.name}</button>
                ))}
                <button className={`chip ${f.isTransversal ? 'on' : ''}`} aria-pressed={f.isTransversal} onClick={() => setF({ ...f, isTransversal: true, departmentId: '' })}>Toda a oficina</button>
              </div>
            )}

            {temCarro && (
              <div className="lanc-carro">
                {f.jobOrderId ? (
                  <div className="lanc-car-sel">
                    <span>{f.carLabel || 'Carro escolhido'}</span>
                    <button className="btn-ghost btn-sm" onClick={() => setF({ ...f, jobOrderId: '', carLabel: '', plate: '', make: '', model: '' })}>Trocar</button>
                  </div>
                ) : manual ? (
                  <>
                    <div className="lanc-row2">
                      <div><label className="fl">Matrícula</label><input value={f.plate} onChange={e => setF({ ...f, plate: e.target.value })} placeholder="ABC-123-MC" /></div>
                      <div><label className="fl">Motor</label><input value={f.engine} onChange={e => setF({ ...f, engine: e.target.value })} placeholder="2.0 Turbo" /></div>
                    </div>
                    <div className="lanc-row2" style={{ marginTop: 8 }}>
                      <div><label className="fl">Marca</label><input value={f.make} onChange={e => setF({ ...f, make: e.target.value })} placeholder="BMW" /></div>
                      <div><label className="fl">Modelo</label><input value={f.model} onChange={e => setF({ ...f, model: e.target.value })} placeholder="120i" /></div>
                    </div>
                    {carroDaPlaca && (
                      <div className="lanc-placa-achada" role="status">
                        <i className="ti ti-link" aria-hidden="true"></i>
                        <span>Este carro já está no sistema: <strong>{[carroDaPlaca.plate, [carroDaPlaca.brand, carroDaPlaca.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}</strong>
                          {carroDaPlaca.customer ? ` · ${carroDaPlaca.customer}` : ''} · {carroDaPlaca.number}{carroDaPlaca.status === 'delivered' ? ' (já entregue)' : ''}. O lançamento fica ligado a ele.</span>
                      </div>
                    )}
                    <button className="lanc-link" onClick={() => { setManual(false); setF({ ...f, plate: '', make: '', model: '', engine: '' }) }}>Escolher um carro da oficina</button>
                  </>
                ) : (
                  <>
                    {recentes.length > 0 && (
                      <div className="lanc-recentes">
                        <span className="fl" id="lanc-rec-t">Últimos carros com lançamentos</span>
                        <div className="chips" role="group" aria-labelledby="lanc-rec-t">
                          {recentes.map(c => (
                            <button key={c.k} type="button" className="chip" title={[c.plate, c.make, c.model].filter(Boolean).join(' ')} onClick={() => escolherRecente(c)}>
                              {c.plate || [c.make, c.model].filter(Boolean).join(' ') || 'Carro'}{!c.jobOrderId && <small> fora do sistema</small>}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    <input value={carQ} onChange={e => setCarQ(e.target.value)} aria-label="Procurar carro" placeholder="Procurar matrícula, nº ou cliente" />
                    <div className="lanc-car-list">
                      {cars.length === 0 && <div className="lanc-nature">Nenhum carro encontrado.</div>}
                      {cars.map((c: any) => (
                        <button key={c.id} onClick={() => setF({ ...f, jobOrderId: c.id, carLabel: rotuloCarro(c), plate: c.plate || '', make: c.brand || '', model: c.model || '' })}>
                          <strong>{c.plate || c.number}</strong>
                          <span>{[[c.brand, c.model].filter(Boolean).join(' '), c.customer, c.number].filter(Boolean).join(' · ')}{c.status === 'delivered' ? ' · entregue' : ''}</span>
                        </button>
                      ))}
                    </div>
                    {dono && <button className="lanc-link" onClick={() => setManual(true)}>Carro que não está no sistema</button>}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {!neutral && !linha && (
          <div className="lanc-bloco">
            <div className="sec-title" id="lanc-pago-t">{f.flow === 'revenue' ? 'Já recebeste?' : 'Já está pago?'}</div>
            <div className="seg" role="group" aria-labelledby="lanc-pago-t">
              <button aria-pressed={!f.isOpen} className={!f.isOpen ? 'on' : ''} onClick={() => setF({ ...f, isOpen: false })}>{f.flow === 'revenue' ? 'Sim, recebido' : 'Sim, pago'}</button>
              <button aria-pressed={!!f.isOpen} className={f.isOpen ? 'on' : ''} onClick={() => setF({ ...f, isOpen: true })}>{f.flow === 'revenue' ? 'Ainda por receber' : 'Ainda por pagar'}</button>
            </div>
            {f.isOpen && (
              <div className="lanc-aberto">
                <div className="lanc-nature">Fica nos pendentes. Só entra nas contas no mês em que for {f.flow === 'revenue' ? 'recebido' : 'pago'}.</div>
                <div className="lanc-row2" style={{ marginTop: 8 }}>
                  <div>
                    <label className="fl" htmlFor="lanc-quem-in">{f.flow === 'revenue' ? 'Quem deve' : 'A quem se deve'}</label>
                    <input id="lanc-quem-in" list="lanc-quem" value={f.counterparty} onChange={e => setF({ ...f, counterparty: e.target.value })} placeholder={f.flow === 'revenue' ? 'Cliente' : 'Fornecedor'} />
                  </div>
                  <div>
                    <label className="fl" htmlFor="lanc-ate">{f.flow === 'revenue' ? 'Receber até' : 'Pagar até'} <span className="opt-tag">opcional</span></label>
                    <input id="lanc-ate" type="date" value={f.dueDate} onChange={e => setF({ ...f, dueDate: e.target.value })} />
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
        <datalist id="lanc-quem">{quem.map(n => <option key={n} value={n} />)}</datalist>

        <div className="lanc-bloco">
          <label className="sec-title" htmlFor="lanc-desc">O que foi <span className="opt-tag">opcional</span></label>
          <input id="lanc-desc" value={f.description} onChange={e => setF({ ...f, description: e.target.value })} placeholder="Em poucas palavras" />
          {!editId && f.flow === 'revenue' && temCarro && (
            <div className="lanc-nature">Os pagamentos marcados no carro já entram sozinhos — não os lances outra vez aqui.</div>
          )}
        </div>

        <button className="lanc-mais" aria-expanded={mais} onClick={() => setMais(!mais)}>
          <i className={`ti ${mais ? 'ti-chevron-up' : 'ti-chevron-down'}`} aria-hidden="true"></i>
          {mais ? 'Menos detalhes' : `Mais detalhes · ${new Date(f.entryDate).toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit' })} · ${LANC_METHOD_LABEL[f.paymentMethod] || '—'}`}
        </button>
        {mais && (
          <div className="lanc-detalhes">
            <div className="lanc-row2">
              <div><label className="fl">Data</label><input type="date" value={f.entryDate} onChange={e => setF({ ...f, entryDate: e.target.value })} /></div>
              <div>
                <label className="fl">Pago / recebido por</label>
                <select value={f.paymentMethod} onChange={e => setF({ ...f, paymentMethod: e.target.value })}>
                  {LANC_METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </div>
            </div>
            {dono && f.flow === 'cost' && (
              <div className="lanc-repartir">
                <label className="fl" htmlFor="lanc-rep">Repartir por meses <span className="opt-tag">licenças, seguros</span></label>
                <div className="lanc-rep-linha">
                  <div className="dias-in"><input id="lanc-rep" type="number" min={0} max={120} inputMode="numeric" value={f.spreadMonths} onChange={e => setF({ ...f, spreadMonths: e.target.value })} placeholder="—" /><span>meses</span></div>
                  <div className="lanc-rep-atalhos" role="group" aria-label="Meses mais usados">
                    {[3, 6, 12].map(n => <button type="button" key={n} className={`chip ${String(f.spreadMonths) === String(n) ? 'on' : ''}`} aria-pressed={String(f.spreadMonths) === String(n)} onClick={() => setF({ ...f, spreadMonths: String(f.spreadMonths) === String(n) ? '' : String(n) })}>{n}</button>)}
                  </div>
                </div>
                <div className="lanc-nature">{(() => {
                  const n = parseInt(String(f.spreadMonths), 10) || 0
                  if (n < 2) return 'Para o que se paga de uma vez e serve vários meses (licenças, seguros): o dinheiro sai agora, mas nas contas pesa uma parte em cada mês.'
                  const liq = valForm > 0 ? valForm - ivaForm : 0
                  return liq > 0 ? `Pesa ${fmtMT(Math.round(liq / n * 100) / 100)} em cada mês, durante ${n} meses, a começar no mês do pagamento${ivaForm > 0 ? ' (sem IVA)' : ''}.` : `Pesa uma parte igual em cada um dos ${n} meses, a começar no mês do pagamento.`
                })()}</div>
              </div>
            )}
            {!(f.isOpen && !neutral) && (
              <>
                <label className="fl" style={{ marginTop: 10 }} htmlFor="lanc-contra">{f.flow === 'revenue' ? 'Cliente' : f.flow === 'cost' ? 'Fornecedor / a quem' : 'Origem / destino'}</label>
                <input id="lanc-contra" list="lanc-quem" value={f.counterparty} onChange={e => setF({ ...f, counterparty: e.target.value })} />
              </>
            )}
          </div>
        )}

        <input ref={fotoRef} type="file" accept="image/*" capture="environment" hidden
          onChange={e => { const b = e.target.files?.[0]; if (b) setFoto(b); e.target.value = '' }} />
        <div className="lanc-acoes lanc-acoes-fixa">
          {msg?.kind === 'err' && msg.junto && <div className="banner err lanc-erro" role="alert">{msg.text}</div>}
          <button className={`btn-factura ${foto || temFactura ? 'tem' : ''}`} onClick={() => fotoRef.current?.click()}>
            <i className={`ti ${foto || temFactura ? 'ti-check' : 'ti-camera'}`} aria-hidden="true"></i>
            {foto ? 'Factura pronta' : temFactura ? 'Trocar factura' : 'Factura'}
          </button>
          <button className="btn-primary lanc-guardar" disabled={busy} onClick={lancar}>{busy ? 'A guardar…' : editId ? 'Guardar alterações' : 'Guardar'}</button>
        </div>
        {editId && (
          <div className="lanc-edit-actions">
            {temFactura && <button className="btn-ghost" onClick={verFactura}><i className="ti ti-file-invoice" aria-hidden="true"></i> Ver factura</button>}
            <button className="btn-ghost" onClick={cancelarEdicao}>Cancelar</button>
            <button className="btn-ghost lanc-del" onClick={apagar}><i className="ti ti-trash" aria-hidden="true"></i> Apagar</button>
          </div>
        )}
      </div>

      {todos.length > 0 && !linha && (
        <>
          <div className="lanc-lista-head">
            <h2 className="sec-title">{dono ? 'Lançamentos' : 'Os meus lançamentos'}</h2>
            {dono && pendentes.length > 0 && (
              <div className="seg seg-sm">
                <button className={!soPend ? 'on' : ''} onClick={() => setSoPend(false)}>Todos</button>
                <button className={soPend ? 'on' : ''} onClick={() => setSoPend(true)}>Da equipa, por confirmar · {pendentes.length}</button>
              </div>
            )}
          </div>
          <div className="lanc-recent">
            {lista.map((r: any) => (
              <div key={r.id} className={`lanc-recent-row ${r.counts_in_result === false ? 'neutral' : ''} ${editId === r.id ? 'editing' : ''}`}>
                <button className="lanc-recent-main" onClick={() => carregar(r)}>
                  <span className="lanc-recent-desc">{catNomes(r) || '—'}{r.plate ? ` · ${r.plate}` : r.is_transversal ? ' · Oficina' : ''}</span>
                  <span className="sub">
                    {[r.description,
                      dono ? (r.department || (r.is_transversal ? 'Toda a oficina' : null)) : null,
                      r.entry_date ? new Date(r.entry_date).toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit' }) : null,
                      r.is_open && r.counterparty ? r.counterparty : null,
                      r.is_open && r.due_date ? `até ${new Date(r.due_date).toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit' })}` : null,
                      r.has_receipt ? 'com factura' : 'sem factura',
                      r.vat_included ? 'IVA incluído' : null,
                      r.spread_months ? `repartido por ${r.spread_months} meses` : null,
                      dono && r.created_by && r.created_by !== meuId ? r.created_by_name : null,
                    ].filter(Boolean).join(' · ')}
                  </span>
                </button>
                <div className="lanc-recent-fim">
                  <span className={`lanc-recent-val ${r.counts_in_result === false ? 'neu' : sinal(r) === 'in' ? 'rev' : 'cost'}`}>
                    {sinal(r) === 'in' ? '+' : '−'}{fmtMT(Number(r.revenue) > 0 ? r.revenue : r.cost)}
                  </span>
                  {r.is_open
                    ? <span className="pill ph-quote">{sinal(r) === 'in' ? 'Por receber' : 'Por pagar'}</span>
                    : r.pending_review
                      ? (dono
                          ? <button className="btn-validar" onClick={() => validar(r.id)}>Confirmar</button>
                          : <span className="pill ph-quote">Por confirmar</span>)
                      : (!dono && <span className="pill ph-working">Confirmado</span>)}
                </div>
              </div>
            ))}
          </div>
          {dono && soPend && pendentes.length === 0 && <p className="empty">Nada da equipa por confirmar.</p>}
        </>
      )}
    </main>
  )
}

// ── EXTRACTOS — conferir o banco com as contas (v118, só o dono) ──
// O dono carrega o extracto do banco ou da carteira (Excel, CSV ou PDF de texto). O ficheiro é lido aqui, no
// aparelho: ao servidor só chegam as linhas. A app mostra as que já estão lançadas (reconhecidas pelo valor e
// pela data) e as que faltam; cada uma lança-se a partir da própria linha, com o Lançar de sempre já preenchido.
// Uma linha não é receita nem despesa: o que conta nas contas continua a ser o lançamento.
const EX_METODOS: [string, string][] = [['bank', 'Banco'], ['mpesa', 'M-Pesa'], ['emola', 'e-Mola'], ['card', 'Cartão']]
const EX_PAPEIS: [string, string][] = [['ignore', 'Não usar'], ['date', 'Data'], ['description', 'Descrição'], ['debit', 'Saiu'], ['credit', 'Entrou'],
  ['amount', 'Valor (+ ou −)'], ['balance', 'Saldo'], ['reference', 'Referência'], ['fee', 'Taxa'], ['sign', 'Débito ou crédito']]
const EX_ERROS: Record<string, string> = {
  vazio: 'Não encontrei movimentos neste ficheiro.',
  grande: 'O ficheiro tem mais de 15 MB. Tira o extracto de um período mais curto.',
  digitalizado: 'Este PDF é uma digitalização (uma imagem), sem texto para ler. Tira o extracto no site ou na app do banco, em PDF, Excel ou CSV.',
  senha: 'Este PDF tem senha e ficou por abrir.',
  formato: 'Não consegui abrir este ficheiro. Experimenta tirar o extracto em Excel ou CSV.',
  'sem-tabela': 'Não encontrei uma tabela de movimentos neste ficheiro.',
}
const EX_MAX = 3000      // como no servidor
// O Excel é lido à parte (num worker), com tempo limite: a biblioteca que o abre fica isolada do resto da aplicação.
function exLerExcel(bytes: Uint8Array): Promise<any[]> {
  return new Promise((res, rej) => {
    let w: Worker
    try { w = new Worker(new URL('./extracto-excel.worker.ts', import.meta.url), { type: 'module' }) } catch { rej(new Error('worker')); return }
    const fim = setTimeout(() => { w.terminate(); rej(new Error('tempo')) }, 45000)
    w.onmessage = ev => { clearTimeout(fim); w.terminate(); if (ev.data?.ok) res(ev.data.tabelas); else rej(new Error('formato')) }
    w.onerror = () => { clearTimeout(fim); w.terminate(); rej(new Error('formato')) }
    const copia = bytes.slice()
    w.postMessage(copia.buffer, [copia.buffer])
  })
}
const exBibliotecas = () => ({
  xlsx: async () => { throw new Error('o Excel lê-se no worker') },
  excel: exLerExcel,
  pdf: async () => {
    const lib: any = await import('pdfjs-dist/legacy/build/pdf.mjs')
    lib.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default
    return lib
  },
})
const exPeriodo = (de?: string | null, ate?: string | null) => !de || !ate ? '' : de === ate ? dataPt(de) : `${diaCurto(de)} a ${dataPt(ate)}`
const exValor = (v: number) => (v < 0 ? '−' : '+') + fmtMT(Math.abs(v))

// Carregar um extracto: de que conta é, o ficheiro, conferir o que se leu, e mandar as linhas.
function ExtractoCarregar({ contas, onFeito, onCancelar, onContas }: { contas: any[]; onFeito: (r: any, conta: any) => void; onCancelar: () => void; onContas: () => Promise<any[]> }) {
  const activas = contas.filter((c: any) => c.active)
  const [contaId, setContaId] = useState<string>(activas.length === 1 ? activas[0].id : '')
  const [nova, setNova] = useState<{ name: string; paymentMethod: string } | null>(activas.length ? null : { name: '', paymentMethod: 'bank' })
  const [fich, setFich] = useState<any>(null)       // { nome, tabelas, tabela, mapa, leitura, guardado }
  const [aLer, setALer] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [senha, setSenha] = useState<{ dar: (s: string | null) => void; vez: number } | null>(null)
  const [senhaTxt, setSenhaTxt] = useState('')
  const [verMapa, setVerMapa] = useState(false)
  const [busy, setBusy] = useState(false)
  const ex = useRef<any>(null)                      // o módulo do leitor, depois de carregado
  const fileRef = useRef<HTMLInputElement>(null)
  const conta = contas.find((c: any) => c.id === contaId)

  const criarConta = async () => {
    if (!nova || busy) return
    if (nova.name.trim().length < 2) { setErro('Escreve o nome da conta (por exemplo, «BIM empresa»).'); return }
    setBusy(true); setErro(null)
    try {
      const r = await api('/api/v1/statements/accounts', { method: 'POST', body: JSON.stringify({ name: nova.name.trim(), paymentMethod: nova.paymentMethod }) })
      await onContas(); setContaId(r.id); setNova(null)
    } catch (e: any) { setErro(e?.message || 'Não foi possível criar a conta.') }
    finally { setBusy(false) }
  }

  const ler = async (file: File) => {
    setErro(null); setFich(null); setVerMapa(false); setALer(true)
    try {
      if (!ex.current) ex.current = await import('./extracto')
      const E = ex.current
      const bytes = new Uint8Array(await file.arrayBuffer())
      let vez = 0
      const r = await E.lerFicheiro({ nome: file.name, bytes }, exBibliotecas(), () => new Promise<string | null>(res => { setSenhaTxt(''); setSenha({ dar: res, vez: vez++ }) }))
      setSenha(null)
      let { tabela, mapa, leitura } = E.escolherTabela(r.tabelas)
      // Se os títulos são os do último extracto desta conta, serve o mapa que ficou guardado (pode ter sido acertado à mão).
      let guardado = false
      const g = conta?.mapping
      if (g && typeof g.assinatura === 'string' && g.mapa && Array.isArray(g.mapa.cols)) {
        for (const t of r.tabelas) {
          if (E.assinatura(t, g.mapa.headerRow) !== g.assinatura) continue
          const l = E.aplicar(t, g.mapa)
          if (l.linhas.length && (!leitura || l.linhas.length >= leitura.linhas.length || !mapa?.porTitulos)) { tabela = t; mapa = g.mapa; leitura = l; guardado = true }
          break
        }
      }
      setFich({ nome: file.name, tipo: r.tipo, tabelas: r.tabelas, tabela, mapa, leitura, guardado })
      if (!mapa || !leitura || !leitura.linhas.length) setVerMapa(true)
    } catch (e: any) {
      setSenha(null)
      setErro(EX_ERROS[e?.codigo] || 'Não consegui ler este ficheiro. Experimenta tirar o extracto em Excel ou CSV.')
    } finally { setALer(false) }
  }

  // Acertar o mapa à mão: volta a ler as linhas logo, para se ver o efeito.
  const mapaBase = (): any => fich?.mapa || { headerRow: -1, cols: [], dateFmt: 'dmy', invert: false, porTitulos: false }
  const mudarMapa = (m: any, tabela?: any) => {
    const t = tabela || fich.tabela
    let leitura: any = null
    try { leitura = ex.current.aplicar(t, m) } catch { leitura = null }
    setFich({ ...fich, tabela: t, mapa: m, leitura, guardado: false })
  }
  const mudarCol = (i: number, papel: string) => {
    const m = mapaBase(); const cols = [...(m.cols || [])]
    while (cols.length <= i) cols.push('ignore')
    // os papéis que só podem estar numa coluna saem da outra onde estavam
    if (!['ignore', 'description'].includes(papel)) for (let k = 0; k < cols.length; k++) if (cols[k] === papel) cols[k] = 'ignore'
    cols[i] = papel
    mudarMapa({ ...m, cols, porTitulos: false })
  }

  const L = fich?.leitura
  const nLinhas = L?.linhas?.length || 0
  const largura = fich ? Math.min(12, fich.tabela.linhas.reduce((a: number, l: any[]) => Math.max(a, l.length), 0)) : 0
  const cab = fich?.mapa ? fich.mapa.headerRow : -1
  const amostra: any[][] = fich ? fich.tabela.linhas.slice(Math.max(0, cab), Math.max(0, cab) + 7) : []
  const umValor = !!fich?.mapa && (fich.mapa.cols || []).includes('amount') && !(fich.mapa.cols || []).includes('sign')

  const enviar = async () => {
    if (!conta || !nLinhas || busy) return
    setBusy(true); setErro(null)
    try {
      const E = ex.current
      const r = await api('/api/v1/statements/import', { method: 'POST', body: JSON.stringify({
        accountId: conta.id, filename: fich.nome, lines: L.linhas,
        mapping: fich.mapa ? { assinatura: E.assinatura(fich.tabela, fich.mapa.headerRow), mapa: fich.mapa } : null }) })
      onFeito(r, conta)
    } catch (e: any) { setErro(e?.message || 'Não foi possível carregar o extracto.') }
    finally { setBusy(false) }
  }

  return (
    <main className="reception extractos">
      <div className="page-head">
        <h1>Carregar extracto</h1>
        <button className="btn-ghost btn-sm" onClick={onCancelar}><i className="ti ti-arrow-left" aria-hidden="true"></i> Extractos</button>
      </div>
      <div className="card lanc-card ex-carregar">
        <div className="lanc-bloco">
          <div className="sec-title" id="ex-conta-t">De que conta é</div>
          {activas.length > 0 && (
            <div className="chips" role="group" aria-labelledby="ex-conta-t">
              {activas.map((c: any) => (
                <button key={c.id} className={`chip ${contaId === c.id && !nova ? 'on' : ''}`} aria-pressed={contaId === c.id && !nova}
                  onClick={() => { setContaId(c.id); setNova(null); setFich(null); setErro(null) }}>{c.name}</button>
              ))}
              {!nova && <button className="chip chip-mais" onClick={() => { setNova({ name: '', paymentMethod: 'bank' }); setFich(null) }}><i className="ti ti-plus" aria-hidden="true"></i> Outra conta</button>}
            </div>
          )}
          {nova && (
            <div className="ex-nova">
              <label className="fl" htmlFor="ex-nova-nome">Nome da conta</label>
              <input id="ex-nova-nome" value={nova.name} maxLength={60} onChange={e => setNova({ ...nova, name: e.target.value })} placeholder="BIM empresa, M-Pesa da oficina…" />
              <div className="fl" id="ex-nova-tipo" style={{ marginTop: 10 }}>O que é</div>
              <div className="chips" role="group" aria-labelledby="ex-nova-tipo">
                {EX_METODOS.map(([k, l]) => <button key={k} className={`chip ${nova.paymentMethod === k ? 'on' : ''}`} aria-pressed={nova.paymentMethod === k} onClick={() => setNova({ ...nova, paymentMethod: k })}>{l}</button>)}
              </div>
              <div className="lanc-nature">Os lançamentos feitos a partir deste extracto ficam com este meio de pagamento.</div>
              <div className="wf-nav" style={{ marginTop: 12 }}>
                {activas.length > 0 && <button className="btn-ghost btn-sm" onClick={() => setNova(null)}>Cancelar</button>}
                <button className="btn-primary btn-sm" disabled={busy} onClick={criarConta}>Criar conta</button>
              </div>
            </div>
          )}
        </div>

        {conta && !nova && (
          <div className="lanc-bloco">
            <div className="sec-title">O ficheiro</div>
            <input ref={fileRef} type="file" hidden accept=".csv,.txt,.tsv,.xls,.xlsx,.pdf,text/csv,text/plain,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) ler(f) }} />
            <button className="ex-ficheiro" disabled={aLer} onClick={() => fileRef.current?.click()}>
              <i className={`ti ${fich ? 'ti-file-check' : 'ti-file-upload'}`} aria-hidden="true"></i>
              <span>{aLer ? 'A ler o ficheiro…' : fich ? fich.nome : 'Escolher o ficheiro'}</span>
              {fich && !aLer && <small>Trocar</small>}
            </button>
            {!fich && !aLer && <div className="lanc-nature">Excel, CSV ou PDF, tal como o banco o dá. O ficheiro é lido neste aparelho: só os movimentos seguem para a app.</div>}
            {senha && (
              <div className="ex-senha">
                <label className="fl" htmlFor="ex-senha-in">{senha.vez > 0 ? 'Essa senha não abriu o PDF. Tenta outra vez.' : 'Este PDF tem senha. Escreve-a para o abrir.'}</label>
                <div className="ex-senha-l">
                  <input id="ex-senha-in" type="password" autoComplete="off" value={senhaTxt} onChange={e => setSenhaTxt(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && senhaTxt) senha.dar(senhaTxt) }} />
                  <button className="btn-primary btn-sm" disabled={!senhaTxt} onClick={() => senha.dar(senhaTxt)}>Abrir</button>
                  <button className="btn-ghost btn-sm" onClick={() => senha.dar(null)}>Cancelar</button>
                </div>
                <div className="lanc-nature">A senha serve só para ler o ficheiro aqui. Não é guardada nem enviada.</div>
              </div>
            )}
          </div>
        )}

        {erro && <div className="banner err" role="alert" style={{ marginTop: 12 }}>{erro}</div>}

        {fich && !aLer && (
          <div className="lanc-bloco ex-lido">
            <div className="sec-title">O que foi lido</div>
            {nLinhas > 0 ? (
              <>
                <div className="ex-resumo">
                  <div><small>Movimentos</small><strong>{nLinhas}</strong></div>
                  <div><small>Entrou</small><strong className="lanc-recent-val rev">{fmtMT(L.entradas)}</strong></div>
                  <div><small>Saiu</small><strong className="lanc-recent-val cost">{fmtMT(L.saidas)}</strong></div>
                </div>
                <div className="lanc-nature">{exPeriodo(L.de, L.ate)}{fich.guardado ? ' · lido como o último extracto desta conta' : ''}</div>
                {L.saldo === 'bate' && <div className="ex-saldo ok"><i className="ti ti-circle-check" aria-hidden="true"></i> O saldo do extracto bate linha a linha: os valores foram bem lidos.</div>}
                {L.saldo === 'nao-bate' && <div className="ex-saldo aviso"><i className="ti ti-alert-triangle" aria-hidden="true"></i> O saldo do extracto não bate com os valores lidos. Confirma as colunas antes de carregar.</div>}
                {L.saldo === 'sem-saldo' && <div className="ex-saldo"><i className="ti ti-info-circle" aria-hidden="true"></i> Este extracto não traz saldo: confere os totais com os do banco.</div>}
                {L.sinalPeloSaldo && <div className="lanc-nature">O ficheiro não diz o que entrou e o que saiu: o sentido de cada valor foi tirado da variação do saldo.</div>}
                <div className="ex-amostra" role="table" aria-label="Primeiros movimentos lidos">
                  {L.linhas.slice(0, 5).map((l: any, i: number) => (
                    <div key={i} role="row" className="ex-amostra-l">
                      <span role="cell">{diaCurto(l.date)}</span>
                      <span role="cell" className="ex-amostra-d">{l.description || 'Sem descrição'}</span>
                      <span role="cell" className={`lanc-recent-val ${l.amount < 0 ? 'cost' : 'rev'}`}>{exValor(l.amount)}</span>
                    </div>
                  ))}
                  {nLinhas > 5 && <div className="ex-amostra-mais">e mais {nLinhas - 5}</div>}
                </div>
                {nLinhas > EX_MAX && <div className="banner err" role="alert" style={{ marginTop: 10 }}>São {nLinhas} movimentos e só cabem {EX_MAX} de cada vez. Tira o extracto de um período mais curto (um mês de cada vez).</div>}
              </>
            ) : (
              <div className="ex-saldo aviso"><i className="ti ti-alert-triangle" aria-hidden="true"></i> Não reconheci as colunas deste ficheiro. Diz-me em baixo qual é a data, a descrição e o valor.</div>
            )}

            <button className="lanc-mais" aria-expanded={verMapa} onClick={() => setVerMapa(!verMapa)}>
              <i className={`ti ${verMapa ? 'ti-chevron-up' : 'ti-chevron-down'}`} aria-hidden="true"></i>
              {verMapa ? 'Fechar as colunas' : 'As colunas não estão certas?'}
            </button>
            {verMapa && (
              <div className="ex-mapa">
                <p className="hint" style={{ margin: '0 0 10px' }}>Por cima de cada coluna, escolhe o que ela é. O resultado em cima muda logo.</p>
                {fich.tabelas.length > 1 && (
                  <div className="ex-mapa-op">
                    <label className="fl" htmlFor="ex-folha">Folha</label>
                    <select id="ex-folha" value={fich.tabelas.indexOf(fich.tabela)} onChange={e => { const t = fich.tabelas[Number(e.target.value)]; mudarMapa(ex.current.detectar(t) || { ...mapaBase(), cols: [], headerRow: -1 }, t) }}>
                      {fich.tabelas.map((t: any, i: number) => <option key={i} value={i}>{t.nome || `Folha ${i + 1}`}</option>)}
                    </select>
                  </div>
                )}
                <div className="ex-mapa-ops">
                  <div className="ex-mapa-op">
                    <label className="fl" htmlFor="ex-cab">Linha dos títulos</label>
                    <select id="ex-cab" value={cab} onChange={e => mudarMapa({ ...mapaBase(), headerRow: Number(e.target.value), porTitulos: false })}>
                      <option value={-1}>Não tem títulos</option>
                      {fich.tabela.linhas.slice(0, 30).map((l: any[], i: number) => <option key={i} value={i}>{i + 1}: {l.filter((v: any) => v != null).slice(0, 3).join(' · ').slice(0, 40)}</option>)}
                    </select>
                  </div>
                  <div className="ex-mapa-op">
                    <label className="fl" htmlFor="ex-datas">Datas</label>
                    <select id="ex-datas" value={mapaBase().dateFmt} onChange={e => mudarMapa({ ...mapaBase(), dateFmt: e.target.value })}>
                      <option value="dmy">dia / mês / ano</option><option value="mdy">mês / dia / ano</option><option value="ymd">ano - mês - dia</option>
                    </select>
                  </div>
                </div>
                <div className="ex-tabela-w" tabIndex={0} role="group" aria-label="As colunas do ficheiro">
                  <table className="ex-tabela">
                    <thead>
                      <tr>{Array.from({ length: largura }).map((_, i) => (
                        <th key={i}>
                          <select aria-label={`Coluna ${i + 1}`} value={(mapaBase().cols || [])[i] || 'ignore'} onChange={e => mudarCol(i, e.target.value)}>
                            {EX_PAPEIS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                          </select>
                        </th>
                      ))}</tr>
                    </thead>
                    <tbody>
                      {amostra.map((l, r) => (
                        <tr key={r} className={cab >= 0 && r === 0 ? 'cab' : ''}>
                          {Array.from({ length: largura }).map((_, i) => <td key={i}>{l[i] == null ? '' : String(l[i]).slice(0, 40)}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {umValor && (
                  <button type="button" role="checkbox" aria-checked={!!mapaBase().invert} className={`chk ${mapaBase().invert ? 'on' : ''}`} style={{ marginTop: 10 }} onClick={() => mudarMapa({ ...mapaBase(), invert: !mapaBase().invert })}>
                    <span className="chk-box">{mapaBase().invert && <i className="ti ti-check" aria-hidden="true"></i>}</span>
                    <span className="lanc-iva-txt"><strong>Os valores positivos são saídas</strong><small>Para extractos que escrevem as despesas sem o sinal de menos.</small></span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {fich && !aLer && (
          <div className="lanc-acoes lanc-acoes-fixa">
            <button className="btn-primary lanc-guardar" disabled={busy || !nLinhas || nLinhas > EX_MAX} onClick={enviar}>
              {busy ? 'A carregar…' : nLinhas ? `Carregar ${nLinhas === 1 ? '1 movimento' : `${nLinhas} movimentos`}` : 'Carregar'}
            </button>
          </div>
        )}
      </div>
    </main>
  )
}

function Extractos() {
  const [d, setD] = useState<any>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string; acao?: { rotulo: string; fazer: () => void } } | null>(null)
  const [modo, setModo] = useState<'inicio' | 'carregar' | 'rever'>('inicio')
  const [imp, setImp] = useState<string | null>(null)             // o extracto aberto
  const [L, setL] = useState<any>(null)                           // as linhas dele: { lines, counts }
  const [filtro, setFiltro] = useState<'open' | 'done' | 'ignored'>('open')
  const [emLinha, setEmLinha] = useState<string | null>(null)     // a linha aberta no Lançar
  const [ultimo, setUltimo] = useState<string | null>(null)       // o que ficou lançado na linha anterior
  const [escolher, setEscolher] = useState<{ id: string; entries: any[] | null; sel: string[] } | null>(null)   // «já está lançado»: escolher à mão
  const [conta, setConta] = useState<{ id: string; name: string; paymentMethod: string } | null>(null)           // conta a mudar de nome ou de tipo
  const [ask, setAsk] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const aoTopo = () => window.scrollTo(0, 0)

  const carregar = async () => {
    setErro(null)
    try { const r = await api('/api/v1/statements'); setD(r); return r }
    catch (e: any) { setErro(e?.message || 'Não foi possível carregar os extractos.'); return null }
  }
  const carregarLinhas = async (id: string) => { const r = await api(`/api/v1/statements/lines?importId=${id}`); setL(r); return r }
  useEffect(() => { carregar() }, [])
  const falha = (e: any, t: string) => setMsg({ kind: 'err', text: e?.message || t })
  const abrir = async (id: string) => {
    setImp(id); setL(null); setFiltro('open'); setEscolher(null); setEmLinha(null); setUltimo(null); setModo('rever'); aoTopo()
    try { const r = await carregarLinhas(id); if (!(r.counts.open + r.counts.partial)) setFiltro('done') }
    catch (e: any) { falha(e, 'Não foi possível abrir o extracto.'); setModo('inicio') }
  }
  const voltar = () => { setModo('inicio'); setImp(null); setL(null); setEmLinha(null); setUltimo(null); setEscolher(null); carregar(); aoTopo() }
  // Uma acção sobre uma linha: faz, volta a ler as linhas e diz o que ficou.
  const agir = async (fn: () => Promise<any>, okTxt?: string | ((r: any) => string)) => {
    if (busy) return
    setBusy(true)
    try { const r = await fn(); if (imp) await carregarLinhas(imp); if (okTxt) setMsg({ kind: 'ok', text: typeof okTxt === 'string' ? okTxt : okTxt(r) }) }
    catch (e: any) { falha(e, 'Não foi possível guardar.') }
    finally { setBusy(false) }
  }
  const post = (caminho: string, corpo: any = {}) => api(`/api/v1/statements/${caminho}`, { method: 'POST', body: JSON.stringify(corpo) })

  const aberta = (l: any) => l.state === 'open' || l.state === 'partial'
  const linhas: any[] = L?.lines || []
  const porTratar = linhas.filter(aberta)
  const info = d?.imports?.find((i: any) => i.id === imp)

  // ── Carregar ──
  if (modo === 'carregar') return (
    <ExtractoCarregar contas={d?.accounts || []} onCancelar={() => { setModo('inicio'); aoTopo() }}
      onContas={async () => (await carregar())?.accounts || []}
      onFeito={async (r, c) => {
        await carregar()
        if (!r.importId) { setModo('inicio'); setMsg({ kind: 'ok', text: `Esse extracto já estava carregado: os ${r.read} movimentos já cá estavam.` }); aoTopo(); return }
        const partes = [`${r.added === 1 ? '1 movimento carregado' : `${r.added} movimentos carregados`} em ${c.name}.`,
          r.recognised > 0 ? (r.recognised === 1 ? '1 já estava lançado e ficou reconhecido.' : `${r.recognised} já estavam lançados e ficaram reconhecidos.`) : '',
          r.duplicates > 0 ? (r.duplicates === 1 ? '1 já cá estava, de outro extracto.' : `${r.duplicates} já cá estavam, de outro extracto.`) : '']
        setMsg({ kind: 'ok', text: partes.filter(Boolean).join(' ') })
        await abrir(r.importId)
      }} />
  )

  // ── Lançar uma linha (o Lançar de sempre, já preenchido) ──
  const linhaAberta = modo === 'rever' && emLinha ? linhas.find(l => l.id === emLinha && aberta(l)) : null
  if (linhaAberta) {
    const l = linhaAberta
    const pos = porTratar.findIndex(x => x.id === l.id)
    const seguinteDe = (lista: any[], id: string) => { const i = lista.findIndex(x => x.id === id); return lista.slice(i + 1).find(aberta) || lista.find(x => aberta(x) && x.id !== id) || null }
    const passar = () => { const s = seguinteDe(linhas, l.id); if (s) { setEmLinha(s.id); setUltimo(null); aoTopo() } }
    const topo = (
      <div className="ex-topo">
        {ultimo && <div className="banner ok" role="status"><i className="ti ti-circle-check" aria-hidden="true"></i><span>{ultimo}</span></div>}
        <div className="ex-topo-linha">
          <div className="ex-topo-cab"><span>{l.accountName} · {dataPt(l.date)}</span><span>{pos + 1} de {porTratar.length} por tratar</span></div>
          <strong className="ex-topo-desc">{l.description || 'Sem descrição'}</strong>
          <div className={`ex-topo-val lanc-recent-val ${l.amount < 0 ? 'cost' : 'rev'}`}>{exValor(l.amount)}{l.state === 'partial' && <small> · já lançados {fmtMT(Math.abs(l.allocated))}</small>}</div>
          {l.candidates.map((c: any, i: number) => (
            <div key={i} className="ex-cand">
              <span>{c.open ? (l.amount < 0 ? 'Estava por pagar' : 'Estava por receber') : 'Já há um lançamento com este valor'}: <strong>{[c.category, c.plate, c.description || c.counterparty].filter(Boolean).join(' · ') || 'sem categoria'}</strong>{!c.open && ` · ${diaCurto(c.date)}`}</span>
              <button className="btn-validar" disabled={busy} onClick={() => agir(async () => { await post(`lines/${l.id}/link`, { entryIds: c.ids }); const s = seguinteDe(linhas, l.id); setEmLinha(s ? s.id : null); setUltimo(null); aoTopo() }, 'Ligado ao lançamento que já existia.')}>É este</button>
            </div>
          ))}
          <div className="ex-topo-acoes">
            {porTratar.length > 1 && <button className="chip" onClick={passar}>Saltar</button>}
            {l.state === 'open' && <button className="chip" disabled={busy} onClick={() => agir(async () => { await post(`lines/${l.id}/ignore`, {}); const s = seguinteDe(linhas, l.id); setEmLinha(s ? s.id : null); setUltimo(null); aoTopo() })}>Pôr de lado</button>}
          </div>
        </div>
      </div>
    )
    return (
      <Lancar key={`${l.id}:${l.remaining}`} backLabel="Extracto" onBack={() => { setEmLinha(null); setUltimo(null); aoTopo() }}
        linha={{ id: l.id, date: l.date, valor: l.remaining, description: l.description, method: l.paymentMethod, sug: l.sug, topo,
          onSaved: async (r) => {
            const aviso = r.aviso ? ' ' + r.aviso.trim() : ''
            let novo: any
            try { novo = await carregarLinhas(imp!) } catch { setEmLinha(null); setUltimo(null); setMsg({ kind: 'ok', text: r.texto + aviso }); return }
            const mesma = novo.lines.find((x: any) => x.id === l.id && aberta(x))
            if (mesma) { setUltimo(`${r.texto} Faltam ${fmtMT(Math.abs(mesma.remaining))} desta linha.${aviso}`); aoTopo(); return }
            const s = seguinteDe(novo.lines, l.id)
            if (s) { setEmLinha(s.id); setUltimo(r.texto + aviso); aoTopo(); return }
            setEmLinha(null); setUltimo(null); setFiltro('done'); setMsg({ kind: 'ok', text: `${r.texto} Este extracto ficou todo tratado.${aviso}` }); aoTopo()
          } }} />
    )
  }

  // ── Rever um extracto ──
  if (modo === 'rever') {
    const nAbertas = L ? L.counts.open + L.counts.partial : 0
    const lista = linhas.filter(l => filtro === 'open' ? aberta(l) : l.state === filtro)
    const abrirEscolha = async (l: any) => {
      if (escolher?.id === l.id) { setEscolher(null); return }
      setEscolher({ id: l.id, entries: null, sel: [] })
      try { const r = await api(`/api/v1/statements/lines/${l.id}/entries`); setEscolher({ id: l.id, entries: r.entries || [], sel: [] }) }
      catch (e: any) { setEscolher(null); falha(e, 'Não foi possível procurar os lançamentos.') }
    }
    const usarData = (l: any) => {
      const outros = l.linked.filter((e: any) => e.date !== l.date)
      const meses = [...new Set(outros.map((e: any) => String(e.date).slice(0, 7)).filter((m: string) => m !== l.date.slice(0, 7)))] as string[]
      setAsk({
        text: `Pôr ${outros.length === 1 ? 'o lançamento' : `os ${outros.length} lançamentos`} com a data do extracto, ${dataPt(l.date)}?`,
        detail: meses.length ? `${outros.length === 1 ? 'Sai' : 'Saem'} das contas de ${meses.map(m => mesNome(m).toLowerCase()).join(' e ')} e ${outros.length === 1 ? 'passa' : 'passam'} a contar nas de ${mesNome(l.date.slice(0, 7)).toLowerCase()}. O valor não muda.` : 'Continua nas contas do mesmo mês. O valor não muda.',
        yes: 'Usar a data do extracto',
        run: () => agir(() => post(`lines/${l.id}/use-date`), 'Data acertada pelo extracto.'),
      })
    }
    return (
      <main className="reception extractos">
        <div className="page-head">
          <h1>{info?.accountName || 'Extracto'}</h1>
          <button className="btn-ghost btn-sm" onClick={voltar}><i className="ti ti-arrow-left" aria-hidden="true"></i> Extractos</button>
        </div>
        {info && <p className="ex-sub">{[exPeriodo(info.periodFrom, info.periodTo), info.filename].filter(Boolean).join(' · ')}</p>}
        {msg && <Banner msg={msg} onClose={() => setMsg(null)} />}
        {!L && <p className="empty">A carregar…</p>}
        {L && (
          <>
            <div className="seg ex-filtro" role="tablist" aria-label="Estado dos movimentos">
              {([['open', 'Por tratar', nAbertas], ['done', 'Tratados', L.counts.done], ['ignored', 'De lado', L.counts.ignored]] as const).map(([k, t, n]) => (
                <button key={k} role="tab" aria-selected={filtro === k} className={filtro === k ? 'on' : ''} onClick={() => { setFiltro(k); setEscolher(null) }}>{t} · {n}</button>
              ))}
            </div>
            {filtro === 'open' && nAbertas > 0 && <p className="hint" style={{ margin: '0 0 10px' }}>Com a factura na mão, lança cada movimento. Só o que lançares entra nas contas.</p>}
            {lista.length === 0 ? (
              <div className="hoje-vazio"><i className="ti ti-circle-check" aria-hidden="true"></i> {filtro === 'open' ? 'Este extracto está todo tratado.' : filtro === 'done' ? 'Ainda nenhum movimento tratado.' : 'Nenhum movimento posto de lado.'}</div>
            ) : (
              <div className="ex-lista">
                {lista.map((l: any) => (
                  <div key={l.id} className={`ex-l ${l.state}`}>
                    <div className="ex-l-cab">
                      <span className="ex-l-data">{diaCurto(l.date)}</span>
                      <span className="ex-l-desc">{l.description || 'Sem descrição'}</span>
                      <span className={`lanc-recent-val ${l.amount < 0 ? 'cost' : 'rev'}`}>{exValor(l.amount)}</span>
                    </div>
                    {(l.reference || l.state === 'partial' || (aberta(l) && l.sug?.categoryName && !l.candidates.length)) && (
                      <div className="ex-l-sub">{[l.reference ? `ref. ${l.reference}` : null,
                        l.state === 'partial' ? `lançados ${fmtMT(Math.abs(l.allocated))}, faltam ${fmtMT(Math.abs(l.remaining))}` : null,
                        aberta(l) && l.sug?.categoryName && !l.candidates.length ? `sugestão: ${l.sug.categoryName}` : null].filter(Boolean).join(' · ')}</div>
                    )}
                    {l.linked.map((e: any) => (
                      <div key={e.id} className="ex-lig">
                        <i className="ti ti-link" aria-hidden="true"></i>
                        <span className="ex-lig-t">
                          <strong>{[e.category, e.plate].filter(Boolean).join(' · ') || 'Lançamento'}</strong>
                          <small>{[e.department, l.linked.length > 1 ? fmtMT(Math.abs(e.valor)) : null, e.date !== l.date ? `com data de ${diaCurto(e.date)}` : null,
                            e.source === 'os' ? 'pagamento do carro' : e.source === 'shop' ? 'encomenda da loja' : null, e.hasReceipt ? 'com factura' : 'sem factura',
                            e.pendingReview ? `lançado por ${e.createdByName || 'equipa'}, ainda fora das contas` : !e.validated ? 'por confirmar' : null].filter(Boolean).join(' · ')}</small>
                        </span>
                        <span className="ex-lig-a">
                          {!e.validated && <button className="btn-validar" disabled={busy} onClick={() => agir(() => api(`/api/v1/ledger/${e.id}/confirm`, { method: 'POST', body: JSON.stringify({ confirmed: true }) }))}>Confirmar</button>}
                          <button className="lanc-ctx-b" disabled={busy} onClick={() => agir(() => post(`lines/${l.id}/unlink`, { entryId: e.id }), 'Desligado. O lançamento continua nas contas, como estava.')}>Desligar</button>
                        </span>
                      </div>
                    ))}
                    {l.linked.some((e: any) => e.date !== l.date) && <button className="lanc-link ex-usar-data" disabled={busy} onClick={() => usarData(l)}>Usar a data do extracto ({diaCurto(l.date)})</button>}
                    {aberta(l) && l.candidates.map((c: any, i: number) => (
                      <div key={i} className={`ex-cand ${c.strong || c.open ? '' : 'fraco'}`}>
                        <span>{c.open ? (l.amount < 0 ? 'Estava por pagar' : 'Estava por receber') : c.strong ? 'Parece ser este' : 'Pode ser este'}: <strong>{[c.category, c.plate, c.description || c.counterparty].filter(Boolean).join(' · ') || 'sem categoria'}</strong>
                          {[c.open ? null : `com data de ${diaCurto(c.date)}`, c.carPayment ? 'pagamento do carro' : null, c.team ? `lançado por ${c.createdByName || 'equipa'}` : null].filter(Boolean).map(t => ` · ${t}`).join('')}</span>
                        <button className="btn-validar" disabled={busy} onClick={() => agir(() => post(`lines/${l.id}/link`, { entryIds: c.ids }), c.open ? `Marcado como ${l.amount < 0 ? 'pago' : 'recebido'} a ${dataPt(l.date)}.` : 'Ligado ao lançamento que já existia.')}>{c.open ? (l.amount < 0 ? 'Foi este pagamento' : 'Foi este recebimento') : 'É este'}</button>
                      </div>
                    ))}
                    {aberta(l) && (
                      <div className="ex-l-acoes">
                        {/* com um lançamento que parece ser este, o primeiro passo é «É este»: o Lançar fica discreto, para não duplicar */}
                        <button className={`ex-lancar ${l.candidates.length ? 'btn-ghost btn-sm' : 'btn-validar'}`} onClick={() => { setEscolher(null); setEmLinha(l.id); setUltimo(null); setMsg(null); aoTopo() }}>{l.state === 'partial' ? 'Lançar o resto' : 'Lançar'}</button>
                        <button className="btn-ghost btn-sm" aria-expanded={escolher?.id === l.id} onClick={() => abrirEscolha(l)}>Já está lançado</button>
                        {l.state === 'open' && <button className="btn-ghost btn-sm" disabled={busy} onClick={() => agir(() => post(`lines/${l.id}/ignore`, {}), 'Posto de lado. Não entra nas contas.')}>Pôr de lado</button>}
                      </div>
                    )}
                    {escolher?.id === l.id && (
                      <div className="ex-escolher">
                        {!escolher!.entries ? <div className="lanc-nature">A procurar…</div> : escolher!.entries.length === 0 ? (
                          <div className="lanc-nature">Não há lançamentos por ligar que caibam neste movimento ({l.amount < 0 ? 'gastos' : 'recebimentos'} até {fmtMT(Math.abs(l.remaining))}, nos dois meses à volta).</div>
                        ) : (
                          <>
                            <div className="lanc-nature" style={{ marginTop: 0, marginBottom: 6 }}>Escolhe o lançamento, ou os lançamentos, que este movimento pagou.</div>
                            {escolher!.entries.map((e: any) => {
                              const on = escolher!.sel.includes(e.id)
                              return (
                                <button key={e.id} role="checkbox" aria-checked={on} className={`ex-esc-l ${on ? 'on' : ''}`} onClick={() => setEscolher({ ...escolher!, sel: on ? escolher!.sel.filter(x => x !== e.id) : [...escolher!.sel, e.id] })}>
                                  <span className={`ct-visto ${on ? 'on' : ''}`} aria-hidden="true">{on && <i className="ti ti-check"></i>}</span>
                                  <span className="ex-esc-t"><strong>{[e.category, e.plate].filter(Boolean).join(' · ') || 'Lançamento'}</strong>
                                    <small>{[e.description || e.counterparty, e.open ? (l.amount < 0 ? 'por pagar' : 'por receber') : diaCurto(e.date), e.carPayment ? 'pagamento do carro' : null].filter(Boolean).join(' · ')}</small></span>
                                  <span className="lanc-recent-val">{fmtMT(Math.abs(e.valor))}</span>
                                </button>
                              )
                            })}
                            <div className="wf-nav" style={{ marginTop: 10 }}>
                              <button className="btn-ghost btn-sm" onClick={() => setEscolher(null)}>Cancelar</button>
                              <button className="btn-primary btn-sm" disabled={busy || !escolher!.sel.length} onClick={() => { const ids = escolher!.sel; agir(async () => { await post(`lines/${l.id}/link`, { entryIds: ids }); setEscolher(null) }, ids.length === 1 ? 'Ligado ao lançamento.' : `Ligado a ${ids.length} lançamentos.`) }}>
                                Ligar{escolher!.sel.length ? ` (${fmtMT(escolher!.entries.filter((e: any) => escolher!.sel.includes(e.id)).reduce((a: number, e: any) => a + Math.abs(e.valor), 0))})` : ''}
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    )}
                    {l.state === 'ignored' && (
                      <div className="ex-l-acoes"><button className="btn-ghost btn-sm" disabled={busy} onClick={() => agir(() => post(`lines/${l.id}/ignore`, { ignored: false }), 'Reposto: volta a estar por tratar.')}>Repor</button></div>
                    )}
                  </div>
                ))}
              </div>
            )}
            <button className="lanc-link ex-apagar" onClick={() => setAsk({
              text: 'Apagar este extracto?',
              detail: `Saem os ${L.total} movimentos carregados deste ficheiro. Os lançamentos que fizeste a partir dele ficam nas contas, como estão; só deixam de estar ligados ao extracto.`,
              yes: 'Apagar o extracto', danger: true,
              run: async () => {
                try { const r = await api(`/api/v1/statements/imports/${imp}`, { method: 'DELETE' }); setMsg({ kind: 'ok', text: `Extracto apagado.${r.entriesKept ? ` ${r.entriesKept === 1 ? 'Ficou 1 lançamento' : `Ficaram ${r.entriesKept} lançamentos`} nas contas.` : ''}` }); voltar() }
                catch (e: any) { falha(e, 'Não foi possível apagar.') }
              } })}><i className="ti ti-trash" aria-hidden="true"></i> Apagar este extracto</button>
          </>
        )}
        <ConfirmBox ask={ask} onYes={() => { const a = ask; setAsk(null); a?.run?.() }} onNo={() => setAsk(null)} />
      </main>
    )
  }

  // ── Entrada: os extractos carregados e as contas ──
  const guardarConta = async () => {
    if (!conta || busy) return
    setBusy(true)
    try { await api(`/api/v1/statements/accounts/${conta.id}`, { method: 'PATCH', body: JSON.stringify({ name: conta.name.trim(), paymentMethod: conta.paymentMethod }) }); setConta(null); await carregar() }
    catch (e: any) { falha(e, 'Não foi possível guardar a conta.') }
    finally { setBusy(false) }
  }
  return (
    <main className="reception extractos">
      <div className="page-head">
        <h1>Extractos</h1>
        {d && d.imports.length > 0 && <button className="btn-primary btn-sm" onClick={() => { setMsg(null); setModo('carregar'); aoTopo() }}><i className="ti ti-upload" aria-hidden="true"></i> Carregar</button>}
      </div>
      {msg && <Banner msg={msg} onClose={() => setMsg(null)} />}
      {erro && <div className="banner err" style={{ marginBottom: 12 }}>{erro}</div>}
      {!d && !erro && <p className="empty">A carregar…</p>}
      {d && d.imports.length === 0 && (
        <section className="lanc-card ex-vazio">
          <h2>Confere o banco com as tuas contas</h2>
          <ol className="ex-passos">
            <li><strong>Carrega o extracto</strong> do banco ou da carteira, em Excel, CSV ou PDF.</li>
            <li><strong>A app separa os movimentos</strong> e reconhece os que já estão lançados.</li>
            <li><strong>Lanças os que faltam</strong>, com a factura na mão. Só o que lançares entra nas contas.</li>
          </ol>
          <button className="btn-primary" onClick={() => { setMsg(null); setModo('carregar'); aoTopo() }}><i className="ti ti-upload" aria-hidden="true"></i> Carregar um extracto</button>
        </section>
      )}
      {d && d.imports.length > 0 && (
        <>
          <h2 className="sec-title">{d.open > 0 ? `Por tratar · ${d.open}` : 'Extractos carregados'}</h2>
          <div className="ex-imps">
            {d.imports.map((i: any) => {
              const falta = i.open + i.partial, feito = i.total - falta
              return (
                <button key={i.id} className="ex-imp" onClick={() => abrir(i.id)}>
                  <span className="ex-imp-t"><strong>{i.accountName}</strong><span>{exPeriodo(i.periodFrom, i.periodTo)}</span></span>
                  <span className="os-progress-bar" aria-hidden="true"><span className="os-progress-fill" style={{ display: 'block', width: `${i.total ? Math.round(feito / i.total * 100) : 100}%` }}></span></span>
                  <span className="ex-imp-s">{falta === 0 ? 'Tudo tratado' : falta === 1 ? '1 movimento por tratar' : `${falta} movimentos por tratar`} · {i.total} no total{i.filename ? ` · ${i.filename}` : ''}</span>
                </button>
              )
            })}
          </div>
        </>
      )}
      {d && d.accounts.length > 0 && (
        <>
          <h2 className="sec-title" style={{ marginTop: 22 }}>Contas</h2>
          <div className="ex-contas">
            {d.accounts.filter((c: any) => c.active).map((c: any) => conta?.id === c.id ? (
              <div key={c.id} className="ex-conta editar">
                <label className="fl" htmlFor="ex-conta-nome">Nome</label>
                <input id="ex-conta-nome" value={conta!.name} maxLength={60} onChange={e => setConta({ ...conta!, name: e.target.value })} />
                <div className="chips" role="group" aria-label="O que é" style={{ marginTop: 8 }}>
                  {EX_METODOS.map(([k, l]) => <button key={k} className={`chip ${conta!.paymentMethod === k ? 'on' : ''}`} aria-pressed={conta!.paymentMethod === k} onClick={() => setConta({ ...conta!, paymentMethod: k })}>{l}</button>)}
                </div>
                <div className="wf-nav" style={{ marginTop: 10 }}>
                  <button className="btn-ghost btn-sm" onClick={() => setConta(null)}>Cancelar</button>
                  <button className="btn-primary btn-sm" disabled={busy || conta!.name.trim().length < 2} onClick={guardarConta}>Guardar</button>
                </div>
              </div>
            ) : (
              <div key={c.id} className="ex-conta">
                <span className="ex-conta-t"><strong>{c.name}</strong><small>{LANC_METHOD_LABEL[c.paymentMethod] || c.paymentMethod}{c.lastLine ? ` · movimentos até ${dataPt(c.lastLine)}` : ' · sem extractos'}</small></span>
                <button className="lanc-ctx-b" onClick={() => setConta({ id: c.id, name: c.name, paymentMethod: c.paymentMethod })}>Mudar</button>
              </div>
            ))}
          </div>
        </>
      )}
    </main>
  )
}

// ── SALÁRIOS — pessoas, regras e a folha de cada mês (v119, só o dono) ──
// A folha de um mês calcula-se na hora: o salário de cada pessoa, menos as faltas e as horas em falta (se passarem
// a tolerância), mais a comissão que vem das Contas do mês, os fixos e os bónus, menos os descontos (até um terço
// do que ganhou) e os adiantamentos. O dono pode sempre escrever o valor à mão. Fechar a folha lança os salários
// nas contas (já pagos, por pagar, ou nada se já foram lançados à mão); reabrir apaga esses lançamentos.
const SAL_DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']
const SAL_ORDEM = ['1', '2', '3', '4', '5', '6', '0']       // a semana começa à segunda
const SAL_ACERTOS: [string, string][] = [['bonus', 'Bónus'], ['deduction', 'Desconto'], ['advance', 'Adiantamento (só este mês)']]
const SAL_MODOS: [string, string][] = [['paid', 'Já paguei'], ['open', 'Ainda não paguei'], ['none', 'Já estão lançados']]
const salNum = (v: any) => String(Math.round(Number(v) * 100) / 100).replace('.', ',')
const salHoras = (v: any) => `${salNum(v)} h`
const salDia = (d: string) => { const t = new Date(d + 'T12:00:00').toLocaleDateString('pt-PT', { weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', ''); return t.charAt(0).toUpperCase() + t.slice(1) }
const salParaNumero = (s: any) => { const t = String(s ?? '').replace(/\s/g, '').replace(',', '.'); const n = /^\d+(\.\d+)?$/.test(t) ? parseFloat(t) : NaN; return isFinite(n) ? n : NaN }
function Interruptor({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`sw ${on ? 'on' : ''}`} onClick={() => onChange(!on)}><span /></button>
}
type SalDizer = (k: 'err' | 'ok', t: string, a?: { rotulo: string; fazer: () => void }) => void

function Salarios({ onContas }: { onContas?: () => void }) {
  const [aba, setAba] = useState<'folha' | 'pessoas' | 'regras'>('folha')
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string; acao?: { rotulo: string; fazer: () => void } } | null>(null)
  const say: SalDizer = (kind, text, acao) => { setMsg({ kind, text, ...(acao ? { acao } : {}) }); window.scrollTo(0, 0) }
  const ir = (a: 'folha' | 'pessoas' | 'regras') => { setAba(a); setMsg(null); window.scrollTo(0, 0) }
  return (
    <main className="reception salarios">
      <div className="page-head"><h1>Salários</h1></div>
      <div className="ct-abas" role="tablist" aria-label="Partes dos salários">
        {([['folha', 'Folha do mês'], ['pessoas', 'Pessoas'], ['regras', 'Regras']] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={aba === k} className={aba === k ? 'on' : ''} onClick={() => ir(k)}>{l}</button>
        ))}
      </div>
      {msg && <Banner msg={msg} onClose={() => setMsg(null)} />}
      {aba === 'folha' && <SalFolha say={say} limpar={() => setMsg(null)} irPara={ir} onContas={onContas} />}
      {aba === 'pessoas' && <SalPessoas say={say} />}
      {aba === 'regras' && <SalRegras say={say} />}
    </main>
  )
}

// ── A folha do mês ──
// (v131) COMISSÕES SÓ COM O QUE SOBRA DO MÊS — a conta, linha a linha, por cima da lista das pessoas.
// A comissão de uma pessoa foi cortada pela regra? (calculada = o que a percentagem dá; valor = o que se paga)
const salCortada = (p: any) => !!p?.comissao && p.comissao.calculada != null && p.comissao.calculada > p.comissao.valor + 0.004
const salComSinal = (v: number) => (v < 0 ? '−' : '') + fmtMT(Math.abs(v))
function SalSobra({ r, mes, fechada, irRegras }: { r: any; mes: string; fechada: boolean; irRegras: () => void }) {
  const m = mesNome(mes).toLowerCase()
  const corta = r.cortado > 0.004, nada = corta && !(r.paga > 0.004)
  const corre = !fechada && mes >= dataLocal().slice(0, 7)      // o mês ainda não acabou: «faltam»; já acabou: «faltaram»
  return (
    <section className={`sal-sobra ${corta ? 'corta' : ''}`} aria-label="O que sobra do mês para comissões">
      <h3>O que sobra do mês para comissões</h3>
      <dl className="ct-conta pf-conta dc-conta sal-conta">
        <div><dt>O que a oficina fez em {m}<small>antes de pagar ao pessoal: a linha «antes dos salários» das Contas do mês{r.ajuste > 0.004 ? `, sem ${fmtMT(r.ajuste)} de pessoal que lá estão fora das categorias de pessoal` : ''}</small></dt><dd>{salComSinal(r.antes)}</dd></div>
        <div className="sal-menos"><dt>O resto desta folha<small>salários, fixos e o que é pago à parte, sem as comissões</small></dt><dd>−{fmtMT(r.resto)}</dd></div>
        {r.reserva > 0 && <div className="sal-menos"><dt>Reserva da oficina<small>fica guardada antes de se pagarem comissões</small></dt><dd>−{fmtMT(r.reserva)}</dd></div>}
        <div className="tot"><dt>Sobra para comissões</dt><dd>{salComSinal(r.sobra)}</dd></div>
      </dl>
      <p className="sal-sobra-fim">
        <i className={`ti ${corta ? 'ti-alert-triangle' : 'ti-circle-check'}`} aria-hidden="true"></i>
        <span>{!corta ? <>Chega: as comissões deste mês (<strong>{fmtMT(r.comissoes)}</strong>) {fechada ? 'pagaram-se' : 'pagam-se'} por inteiro.</>
          : nada && r.sobra > 0.004 ? <>Não chega para as comissões deste mês (<strong>{fmtMT(r.comissoes)}</strong>): {corre ? 'faltam' : 'faltaram'} {fmtMT(r.comissoes - r.sobra)}. {fechada ? 'Não se pagou nenhuma.' : 'Não se paga nenhuma.'}</>
          : nada ? <>Não sobra nada: as comissões deste mês (<strong>{fmtMT(r.comissoes)}</strong>) {fechada ? 'não se pagaram' : 'não se pagam'}.{r.sobra < -0.004 ? ` ${corre ? 'Faltam' : 'Faltaram'} ${fmtMT(-r.sobra)} para o mês chegar ${r.reserva > 0 ? 'à reserva' : 'a zero'}.` : ''}</>
          : <>Não chega para todas: das comissões calculadas (<strong>{fmtMT(r.comissoes)}</strong>) {fechada ? 'pagaram-se' : 'pagam-se'} <strong>{fmtMT(r.paga)}</strong>. Os outros {fmtMT(r.cortado)} não passam para o mês seguinte.</>}</span>
      </p>
      <p className="hint">O salário e o que é pago à parte não mexem. {fechada ? 'Ficou como estava quando a folha fechou.' : 'Podes sempre escrever o valor de uma pessoa à mão.'}</p>
      {!fechada && <button type="button" className="sal-ir sal-sobra-ir" onClick={irRegras}>Mudar a regra</button>}
    </section>
  )
}

function SalFolha({ say, limpar, irPara, onContas }: { say: SalDizer; limpar: () => void; irPara: (a: 'pessoas' | 'regras') => void; onContas?: () => void }) {
  const hoje = dataLocal()
  // até meio do mês, o que se costuma estar a fechar é o mês anterior
  const [mes, setMes] = useState(() => Number(hoje.slice(8, 10)) <= 15 ? mesSomar(hoje.slice(0, 7), -1) : hoje.slice(0, 7))
  const [d, setD] = useState<any>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [aberta, setAberta] = useState<string | null>(null)
  const [ed, setEd] = useState<any>(null)            // o que se está a escrever para a pessoa aberta
  const [fechar, setFechar] = useState<{ mode: string; date: string; method: string } | null>(null)
  const { payees, recarregar: recarregarPayees } = usePayees(true)
  const [ask, setAsk] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const carregar = async () => {
    setErro(null)
    try { const r = await api(`/api/v1/payroll/month?month=${mes}`); setD(r); return r }
    catch (e: any) { setErro(e?.message || 'Não foi possível carregar a folha.'); return null }
  }
  useEffect(() => { setD(null); setAberta(null); setEd(null); setFechar(null); carregar() }, [mes])
  const rascunho = d?.status === 'draft'
  const paraForm = (p: any) => { const e = p?.entradas; return ({ adv: Object.fromEntries((p?.conta || []).map((x: any) => [x.id, String(x.pedido)])), absences: [...(e?.absences || [])], granted: [...(e?.granted || [])], deficit: e?.deficit_hours ? salNum(e.deficit_hours) : '',
    items: (e?.items || []).map((i: any) => ({ kind: i.kind, label: i.label, amount: String(i.amount), ...(i.from ? { from: i.from } : {}) })),
    over: e?.override_net == null ? '' : String(e.override_net), comOver: e?.override_net != null, note: e?.note || '', novaFalta: '', novoDado: '' }) }
  const mudou = (p: any) => !!p && !!ed && JSON.stringify({ ...ed, novaFalta: '', novoDado: '' }) !== JSON.stringify(paraForm(p))
  const pessoaAberta = d?.people?.find((x: any) => x.staffId === aberta)
  const porGuardar = rascunho && mudou(pessoaAberta)
  // Antes de sair de uma pessoa com alterações por guardar, pergunta.
  const seguro = (fazer: () => void) => {
    if (!porGuardar) { fazer(); return }
    setAsk({ text: `Sair sem guardar o que mudaste em ${pessoaAberta.name}?`, detail: 'As faltas e os acertos que escreveste perdem-se.', yes: 'Sair sem guardar', danger: true, run: fazer })
  }
  const abrir = (p: any) => seguro(() => {
    if (aberta === p.staffId) { setAberta(null); setEd(null); return }
    setAberta(p.staffId); setEd(rascunho ? paraForm(p) : null)
  })
  const guardar = async (p: any) => {
    if (busy || !ed) return
    const horas = ed.deficit.trim() === '' ? 0 : salParaNumero(ed.deficit)
    if (isNaN(horas) || horas < 0) { say('err', 'As horas em falta são um número (por exemplo, 6,5).'); return }
    const itens = ed.items.filter((i: any) => String(i.label).trim() || String(i.amount).trim())
    if (itens.some((i: any) => !String(i.label).trim() || !(parseFloat(i.amount) > 0))) { say('err', 'Cada acerto precisa de uma descrição e de um valor.'); return }
    const over = ed.comOver ? parseFloat(ed.over) : null
    if (ed.comOver && !(over! >= 0)) { say('err', 'Escreve o valor a pagar (ou desliga «Escrever o valor à mão»).'); return }
    setBusy(true)
    try {
      await api(`/api/v1/payroll/month/${mes}/staff/${p.staffId}`, { method: 'PUT', body: JSON.stringify({
        absences: ed.absences, granted: ed.granted, deficitHours: horas,
        items: itens.map((i: any) => ({ kind: i.kind, label: String(i.label).trim(), amount: parseFloat(i.amount), ...(i.from ? { from: i.from } : {}) })),
        overrideNet: over, note: ed.note.trim() || null,
        advanceAmounts: Object.fromEntries(Object.entries(ed.adv || {}).map(([k, v]: any) => [k, parseFloat(v) || 0])) }) })
      const r = await carregar()
      const novo = r?.people?.find((x: any) => x.staffId === p.staffId)
      if (novo) setEd(paraForm(novo))
      limpar()
    } catch (e: any) { say('err', e?.message || 'Não guardou.') }
    finally { setBusy(false) }
  }
  const juntarDia = (campo: 'absences' | 'granted', dia: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || dia.slice(0, 7) !== mes) return
    const outro = campo === 'absences' ? 'granted' : 'absences'
    setEd((e: any) => ({ ...e, [campo]: [...new Set([...e[campo], dia])].sort(), [outro]: e[outro].filter((x: string) => x !== dia), novaFalta: '', novoDado: '' }))
  }
  const fecharFolha = async () => {
    if (!fechar || busy) return
    setBusy(true)
    try {
      const r = await api(`/api/v1/payroll/month/${mes}/close`, { method: 'POST', body: JSON.stringify(fechar.mode === 'paid' ? { mode: 'paid', date: fechar.date, method: fechar.method } : { mode: fechar.mode }) })
      const modo = fechar.mode
      setFechar(null); setAberta(null); setEd(null); await carregar()
      const feitos = r.entries === 1 ? '1 lançamento feito' : `${r.entries} lançamentos feitos`
      say('ok', modo === 'none' ? `Folha de ${mesNome(mes).toLowerCase()} fechada, sem lançar nada nas contas.`
        : `Folha de ${mesNome(mes).toLowerCase()} fechada: ${feitos} nas contas, ${fmtMT(r.total)} no total.${modo === 'open' ? ' Ficam por pagar: marca cada um como pago em Contas do mês, nos Pendentes.' : ''}`,
        modo !== 'none' && onContas ? { rotulo: 'Ver nas Contas do mês', fazer: onContas } : undefined)
    } catch (e: any) { say('err', e?.message || 'Não foi possível fechar a folha.') }
    finally { setBusy(false) }
  }
  const reabrir = () => setAsk({
    text: `Reabrir a folha de ${mesNome(mes).toLowerCase()}?`,
    detail: `${!d.entries?.length ? 'A folha volta a poder ser mudada.' : d.entries.length === 1 ? 'O lançamento que esta folha fez é apagado das contas, e a folha volta a poder ser mudada.' : `Os ${d.entries.length} lançamentos que esta folha fez são apagados das contas, e a folha volta a poder ser mudada.`} Ao fechá-la outra vez, fica tudo lançado de novo.`,
    yes: 'Reabrir a folha', danger: true,
    run: async () => {
      setBusy(true)
      try { const r = await api(`/api/v1/payroll/month/${mes}/reopen`, { method: 'POST', body: '{}' }); await carregar(); say('ok', r.removed ? 'Folha reaberta. Os lançamentos que ela tinha feito saíram das contas.' : 'Folha reaberta.') }
      catch (e: any) { say('err', e?.message || 'Não foi possível reabrir.') }
      finally { setBusy(false) }
    } })
  const desligarFixo = async (f: any) => {
    if (busy) return
    setBusy(true)
    try { await api(`/api/v1/ledger/fixed/${f.id}`, { method: 'PATCH', body: JSON.stringify({ active: false }) }); await carregar(); say('ok', `«${f.name}» saiu dos custos fixos de todos os meses. Os salários passam a entrar nas contas pela folha.`) }
    catch (e: any) { say('err', e?.message || 'Não foi possível desligar.') }
    finally { setBusy(false) }
  }

  const diasMes = (() => { const [y, m] = mes.split('-').map(Number); return new Date(y, m, 0).getDate() })()
  const minDia = `${mes}-01`, maxDia = `${mes}-${String(diasMes).padStart(2, '0')}`
  const mesSeg = mesNome(mesSomar(mes, 1)).toLowerCase()
  // A conta de uma pessoa, linha a linha (a mesma no rascunho e na folha fechada).
  const conta = (p: any) => {
    const des = p.descontos, def = p.defice
    return (
      <dl className="ct-conta pf-conta dc-conta sal-conta">
        <div><dt>Salário{p.proporcional && <small>proporcional: esteve cá de {diaCurto(p.periodo?.de)} a {diaCurto(p.periodo?.ate)}; o salário inteiro é {fmtMT(p.base)}</small>}</dt><dd>{fmtMT(p.baseMes)}</dd></div>
        {p.faltas.horas > 0 && <div className="sal-menos"><dt>{p.faltas.dias.length === 1 ? '1 falta' : `${p.faltas.dias.length} faltas`}<small>{p.faltas.dias.map((x: string) => diaCurto(x)).join(', ')} · {salHoras(p.faltas.horas)} de {salHoras(p.horasPrevistas)} previstas</small></dt><dd>−{fmtMT(p.faltas.valor)}</dd></div>}
        {p.dados.dias.length > 0 && <div><dt>{p.dados.dias.length === 1 ? '1 dia dado pela oficina' : `${p.dados.dias.length} dias dados pela oficina`}<small>{p.dados.dias.map((x: string) => diaCurto(x)).join(', ')} · não é falta e sai das horas previstas</small></dt><dd>—</dd></div>}
        {def.horas > 0 && <div className={def.aplica ? 'sal-menos' : ''}><dt>Horas em falta: {salHoras(def.horas)}<small>{def.aplica ? `passa a tolerância de ${salNum(def.tolerancia)}% (${salHoras(def.limite)}): descontam todas` : `dentro da tolerância de ${salNum(def.tolerancia)}% (${salHoras(def.limite)}): não desconta`}</small></dt><dd>{def.aplica ? `−${fmtMT(def.valor)}` : fmtMT(0)}</dd></div>}
        {p.comissao && <div className={salCortada(p) ? 'sal-cortada' : ''}><dt>Comissão<small>{p.comissao.share < 100 ? `${salNum(p.comissao.share)}% da comissão de ${p.comissao.departmentName}: ` : ''}{salNum(p.comissao.percent)}% de {fmtMT(Math.max(0, p.comissao.base))}, {p.comissao.departmentName} antes dos salários</small>
          {/* (v131) comissões só com o que sobra do mês: quando a sobra não chega, diz-se quanto era e porque é menos */}
          {salCortada(p) && <small className="sal-cortada-n">Pela percentagem eram {fmtMT(p.comissao.calculada)}. {p.comissao.valor > 0 ? 'O que sobra do mês só chega para esta parte.' : 'O que sobra do mês não chega para a pagar.'}</small>}</dt><dd>+{fmtMT(p.comissao.valor)}</dd></div>}
        {p.extrasRecibo.map((x: any, i: number) => <div key={'f' + i}><dt>{x.name}<small>todos os meses</small></dt><dd>+{fmtMT(x.amount)}</dd></div>)}
        {p.bonus.map((x: any, i: number) => <div key={'b' + i}><dt>{x.label}<small>bónus</small></dt><dd>+{fmtMT(x.amount)}</dd></div>)}
        {(des.total > 0 || p.adiantado > 0 || (p.conta || []).length > 0) && <div className="sal-sub"><dt>Ganhou no mês</dt><dd>{fmtMT(p.bruto)}</dd></div>}
        {des.pedidos.map((x: any, i: number) => des.porDescontar > 0
          ? <div key={'d' + i}><dt>{x.label}<small>desconto pedido</small></dt><dd>{fmtMT(x.amount)}</dd></div>
          : <div key={'d' + i} className="sal-menos"><dt>{x.label}<small>desconto</small></dt><dd>−{fmtMT(x.amount)}</dd></div>)}
        {des.porDescontar > 0 && <div className="sal-menos sal-descontado"><dt>Descontado este mês</dt><dd>−{fmtMT(des.aplicado)}</dd></div>}
        {des.porDescontar > 0 && <div className="sal-nota"><dt>Os descontos não passam de um terço do que ganhou. Os outros {fmtMT(des.porDescontar)} {rascunho ? `seguem para ${mesSeg} ao fechar a folha` : `seguiram para ${mesSeg}`}.</dt></div>}
        {p.adiantamentos.map((x: any, i: number) => <div key={'a' + i} className="sal-menos"><dt>{x.label}<small>adiantamento, já entregue</small></dt><dd>−{fmtMT(x.amount)}</dd></div>)}
        {(p.conta || []).map((x: any) => <div key={'c' + x.id} className={x.aplicado > 0 ? 'sal-menos sal-cc' : 'sal-cc'}><dt>{x.label}<small>{x.aplicado < x.pedido ? `queriam abater-se ${fmtMT(x.pedido)}, mas ${x.kind === 'loan' ? 'os descontos não passam de um terço do que ganhou' : 'não há salário que chegue'} · ` : ''}devia {fmtMT(x.saldo)}, {x.fica > 0 ? `fica a dever ${fmtMT(x.fica)}` : 'fica pago'}</small></dt><dd>{x.aplicado > 0 ? `−${fmtMT(x.aplicado)}` : fmtMT(0)}</dd></div>)}
        <div className="tot final pos"><dt>A pagar</dt><dd>{fmtMT(p.aPagar)}</dd></div>
        {p.overrideNet != null && <div className="sal-nota"><dt>Valor escrito à mão. Pela conta, eram {fmtMT(p.liquido)}.</dt></div>}
        {p.extrasAParte.map((x: any, i: number) => <div key={'p' + i} className="sal-aparte"><dt>{x.name}<small>pago à parte, fora do recibo</small></dt><dd>{fmtMT(x.amount)}</dd></div>)}
        {p.aParte > 0 && <div className="tot sal-total"><dt>Total a entregar<small>o recibo, mais o que é pago à parte</small></dt><dd>{fmtMT(p.aPagar + p.aParte)}</dd></div>}
      </dl>
    )
  }
  const resumo = (p: any) => [p.faltas.dias.length ? (p.faltas.dias.length === 1 ? '1 falta' : `${p.faltas.dias.length} faltas`) : null,
    p.defice.aplica ? `${salHoras(p.defice.horas)} em falta` : null, salCortada(p) ? (p.comissao.valor > 0 ? 'comissão reduzida' : 'comissão cortada') : p.comissao?.valor > 0 ? 'com comissão' : null,
    p.descontos.aplicado > 0 ? 'com desconto' : null, (p.adiantado > 0 || p.contaAbatido > 0) ? 'abate adiantamento' : null, p.overrideNet != null ? 'valor à mão' : null,
    p.aParte > 0 ? `${fmtMT(p.aParte)} à parte` : null].filter(Boolean).join(' · ')
  const pagamentos = (p: any) => (d.entries || []).filter((e: any) => e.staffId === p.staffId)

  return (
    <>
      <div className="g-mes">
        <button className="btn-ghost btn-sm" onClick={() => seguro(() => setMes(mesSomar(mes, -1)))} aria-label="Mês anterior"><i className="ti ti-chevron-left" aria-hidden="true"></i></button>
        <span>{mesNome(mes)}</span>
        <button className="btn-ghost btn-sm" onClick={() => seguro(() => setMes(mesSomar(mes, 1)))} disabled={mes >= hoje.slice(0, 7)} aria-label="Mês seguinte"><i className="ti ti-chevron-right" aria-hidden="true"></i></button>
      </div>
      {erro && <div className="banner err" style={{ marginBottom: 12 }}><i className="ti ti-alert-circle" aria-hidden="true"></i><span>{erro}</span></div>}
      {!d && !erro && <p className="empty">A carregar…</p>}
      {d && d.people.length === 0 && (
        <section className="lanc-card sal-vazio">
          <h2>Ainda não há pessoas nesta folha</h2>
          <p>Junta as pessoas a quem a oficina paga e o que cada uma ganha. A folha de cada mês faz a conta do que há a pagar.</p>
          <button className="btn-primary" onClick={() => irPara('pessoas')}><i className="ti ti-user-plus" aria-hidden="true"></i> Juntar pessoas</button>
        </section>
      )}
      {d && d.people.length > 0 && (
        <>
          {d.status === 'closed' ? (
            <div className="sal-estado" role="status">
              <i className="ti ti-lock" aria-hidden="true"></i>
              <span><strong>Folha fechada</strong> a {dataPt(d.closed.at)}{d.closed.by ? ` por ${d.closed.by}` : ''}.{' '}
                {d.closed.mode === 'none' ? 'Não lançou nada nas contas: os salários deste mês foram lançados à mão.'
                  : d.porPagar > 0 ? `Há ${fmtMT(d.porPagar)} por pagar: marca cada pagamento em Contas do mês, nos Pendentes.`
                  : d.pago > 0 ? `Paga: ${fmtMT(d.pago)}.` : ''}</span>
            </div>
          ) : (
            <p className="hint sal-intro">{salHoras(d.horasMes)} de trabalho previstas em {mesNome(mes).toLowerCase()}{d.fechados.length ? `, com ${d.fechados.length === 1 ? '1 dia fechado' : `${d.fechados.length} dias fechados`} (${d.fechados.map((f: any) => diaCurto(f.day)).join(', ')})` : ''}. Toca numa pessoa para escrever as faltas ou acertar o valor.</p>
          )}
          {(d.mudou || []).map((m: any, i: number) => (
            <div key={'m' + i} className="sal-aviso"><i className="ti ti-alert-triangle" aria-hidden="true"></i><span>As contas de {mesNome(mes).toLowerCase()} mudaram depois de a folha fechar: a comissão de {m.departmentName} seria agora {fmtMT(m.agora)}, e na folha está {fmtMT(m.naFolha)}. Para acertar, reabre a folha.</span></div>
          ))}
          {d.sobraMudou && (
            <div className="sal-aviso"><i className="ti ti-alert-triangle" aria-hidden="true"></i><span>As contas de {mesNome(mes).toLowerCase()} mudaram depois de a folha fechar: com o que sobra agora, pagavam-se {fmtMT(d.sobraMudou.agora)} de comissões, e na folha estão {fmtMT(d.sobraMudou.naFolha)}. Para acertar, reabre a folha.</span></div>
          )}
          {(d.avisos || []).map((a: string, i: number) => (
            <div key={i} className="sal-aviso"><i className="ti ti-info-circle" aria-hidden="true"></i><span>{a}{a.includes('Regras') && <> <button type="button" className="sal-ir" onClick={() => irPara('regras')}>Ir às regras</button></>}{a.includes('Pessoas') && <> <button type="button" className="sal-ir" onClick={() => irPara('pessoas')}>Ir às pessoas</button></>}</span></div>
          ))}
          {rascunho && (d.fixosDePessoal || []).map((f: any) => (
            <div key={f.id} className="sal-aviso sal-fixo"><i className="ti ti-info-circle" aria-hidden="true"></i>
              <span>Nos custos fixos de todos os meses tens «{f.name}» ({fmtMT(f.amount)}). Com a folha a lançar os salários, esse custo fixo fica a contar a dobrar no que há para pagar no mês. <button type="button" className="sal-ir" disabled={busy} onClick={() => desligarFixo(f)}>Desligar esse custo fixo</button></span></div>
          ))}
          {d.regra?.on && d.regra.comissoes > 0 && <SalSobra r={d.regra} mes={mes} fechada={d.status === 'closed'} irRegras={() => seguro(() => irPara('regras'))} />}
          <div className="pessoa-lista sal-lista">
            {d.people.map((p: any) => {
              const ab = aberta === p.staffId, pg = d.status === 'closed' ? pagamentos(p) : []
              return (
                <div key={p.staffId} className={`pessoa sal-p ${ab ? 'aberta' : ''}`}>
                  <button className="pessoa-main" aria-expanded={ab} onClick={() => abrir(p)}>
                    <span className="pessoa-av" aria-hidden="true">{(p.name || '?').trim()[0]?.toUpperCase()}</span>
                    <span className="pessoa-txt"><strong>{p.name}</strong><span>{[p.roleTitle, resumo(p)].filter(Boolean).join(' · ') || (p.department || 'Toda a oficina')}</span></span>
                    <span className="sal-p-val"><small>{p.aParte > 0 ? 'Total a entregar' : 'A pagar'}</small><strong>{fmtMT(p.aPagar + p.aParte)}</strong></span>
                  </button>
                  {ab && (
                    <div className="pessoa-det sal-det">
                      {conta(p)}
                      {p.avisos.map((a: string, i: number) => <div key={i} className="sal-aviso"><i className="ti ti-alert-triangle" aria-hidden="true"></i><span>{a}</span></div>)}
                      {p.note && !ed && <p className="hint" style={{ margin: '8px 0 0' }}>Nota: {p.note}</p>}
                      <div className="sal-pg"><DadosPagamento nome={p.name} payee={payees[chaveNome(p.name)]} onChanged={recarregarPayees} say={say} /></div>
                      {pg.length > 0 && (
                        <div className="sal-pagos" role="group" aria-label="Como ficou nas contas">
                          {pg.map((e: any) => <div key={e.id}><span>{e.description || e.category}<small>{e.category}</small></span><span>{fmtMT(e.valor)}<small>{e.open ? 'por pagar' : `pago a ${diaCurto(e.date)}${e.method ? `, ${(LANC_METHOD_LABEL[e.method] || '').toLowerCase()}` : ''}`}{e.inStatement ? ' · no extracto' : ''}</small></span></div>)}
                        </div>
                      )}
                      {ed && rascunho && (
                        <div className="sal-ed">
                          {p.attendanceApplies ? (
                            <>
                              {([['absences', 'Faltas', 'novaFalta', 'Juntar falta', 'Dias inteiros em que não veio. Descontam sempre.'],
                                 ['granted', 'Dias dados pela oficina', 'novoDado', 'Juntar dia', 'Dias em que a oficina o dispensou. Não descontam.']] as const).map(([campo, titulo, novo, botao, dica]) => (
                                <div key={campo} className="sal-campo">
                                  <label className="fl" htmlFor={`sal-${campo}-${p.staffId}`}>{titulo}</label>
                                  {ed[campo].length > 0 && (
                                    <div className="chips sal-dias">
                                      {ed[campo].map((x: string) => (
                                        <button key={x} type="button" className="chip on" aria-label={`Tirar ${salDia(x)}`} onClick={() => setEd({ ...ed, [campo]: ed[campo].filter((y: string) => y !== x) })}>{salDia(x)} <i className="ti ti-x" aria-hidden="true"></i></button>
                                      ))}
                                    </div>
                                  )}
                                  <div className="sal-junta">
                                    <input id={`sal-${campo}-${p.staffId}`} type="date" min={minDia} max={maxDia} value={ed[novo]} onChange={e => setEd({ ...ed, [novo]: e.target.value })} />
                                    <button type="button" className="btn-validar" disabled={!ed[novo]} onClick={() => juntarDia(campo, ed[novo])}>{botao}</button>
                                  </div>
                                  <div className="lanc-nature">{dica}</div>
                                </div>
                              ))}
                              <div className="sal-campo">
                                <label className="fl" htmlFor={`sal-horas-${p.staffId}`}>Horas em falta no mês</label>
                                <div className="dias-in"><input id={`sal-horas-${p.staffId}`} type="text" inputMode="decimal" value={ed.deficit} onChange={e => setEd({ ...ed, deficit: e.target.value })} placeholder="0" /><span>horas</span></div>
                                <div className="lanc-nature">A soma dos atrasos e das saídas antes da hora. Só desconta se passar {salNum(d.tolerancia)}% das horas previstas ({salHoras(p.defice.limite)}); aí descontam todas.</div>
                              </div>
                            </>
                          ) : <div className="lanc-nature sal-gerencia">Sem controlo de horas: não desconta faltas nem horas em falta. Muda-se em Pessoas.</div>}
                          <div className="sal-campo">
                            <div className="fl">Acertos deste mês</div>
                            {ed.items.map((it: any, i: number) => (
                              <div key={i} className="sal-acerto">
                                <select aria-label="Tipo de acerto" value={it.kind} onChange={e => setEd({ ...ed, items: ed.items.map((x: any, k: number) => k === i ? { ...x, kind: e.target.value } : x) })}>
                                  {SAL_ACERTOS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                                </select>
                                <input aria-label="O que é" value={it.label} maxLength={80} placeholder="O que é" onChange={e => setEd({ ...ed, items: ed.items.map((x: any, k: number) => k === i ? { ...x, label: e.target.value } : x) })} />
                                <MoneyInput value={it.amount} onChange={v => setEd((cur: any) => ({ ...cur, items: cur.items.map((x: any, k: number) => k === i ? { ...x, amount: v } : x) }))} />
                                <button type="button" className="sal-tirar" aria-label="Tirar este acerto" onClick={() => setEd({ ...ed, items: ed.items.filter((_: any, k: number) => k !== i) })}><i className="ti ti-x" aria-hidden="true"></i></button>
                              </div>
                            ))}
                            <button type="button" className="chip chip-mais sal-mais-acerto" onClick={() => setEd({ ...ed, items: [...ed.items, { kind: 'bonus', label: '', amount: '' }] })}><i className="ti ti-plus" aria-hidden="true"></i> Juntar acerto</button>
                            <div className="lanc-nature">Bónus soma. Desconto (um dano, uma dívida) abate até um terço do que a pessoa ganhou no mês. Para adiantamentos e empréstimos, regista-os na ficha da pessoa (Pessoas): a folha abate-os sozinha.</div>
                          </div>
                          {(p.conta || []).length > 0 && (
                            <div className="sal-campo sal-cc-ed">
                              <div className="fl">Adiantamentos e empréstimos: quanto abater este mês</div>
                              {p.conta.map((x: any) => (
                                <div key={x.id} className="sal-cc-l">
                                  <span>{x.label}<small>deve {fmtMT(x.saldo)}</small></span>
                                  <MoneyInput value={ed.adv?.[x.id] ?? ''} onChange={v => setEd((cur: any) => ({ ...cur, adv: { ...cur.adv, [x.id]: v } }))} selectOnFocus />
                                </div>
                              ))}
                              <div className="lanc-nature">Vem da ficha da pessoa. O adiantamento abate todo; o empréstimo abate a prestação, dentro do terço dos descontos. Põe 0 para não abater este mês. O que não abater fica para a folha seguinte.</div>
                            </div>
                          )}
                          <div className="sal-campo sal-mao">
                            <div className="sal-mao-l">
                              <span><strong>Escrever o valor à mão</strong><small>Em vez da conta, paga-se o que escreveres.</small></span>
                              <Interruptor on={ed.comOver} label="Escrever o valor a pagar à mão" onChange={v => setEd({ ...ed, comOver: v, over: v ? (ed.over || String(p.liquido)) : ed.over })} />
                            </div>
                            {ed.comOver && <MoneyInput id={`sal-over-${p.staffId}`} value={ed.over} onChange={v => setEd((cur: any) => ({ ...cur, over: v }))} selectOnFocus />}
                          </div>
                          <div className="sal-campo">
                            <label className="fl" htmlFor={`sal-nota-${p.staffId}`}>Nota <span className="opt-tag">opcional</span></label>
                            <input id={`sal-nota-${p.staffId}`} value={ed.note} maxLength={300} onChange={e => setEd({ ...ed, note: e.target.value })} placeholder="Para te lembrares do porquê" />
                          </div>
                          <div className="wf-nav">
                            <button className="btn-ghost" disabled={busy || !mudou(p)} onClick={() => setEd(paraForm(p))}>Desfazer</button>
                            <button className="btn-primary sal-guardar" disabled={busy || !mudou(p)} onClick={() => guardar(p)}>{busy ? 'A guardar…' : 'Guardar e refazer a conta'}</button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          <section className="lanc-card sal-fecho">
            <dl className="ct-conta pf-conta dc-conta">
              <div><dt>Nos recibos</dt><dd>{fmtMT(d.totals.aPagar)}</dd></div>
              {d.totals.aParte > 0 && <div><dt>Pagos à parte</dt><dd>{fmtMT(d.totals.aParte)}</dd></div>}
              <div className="tot final pos"><dt>Total de {mesNome(mes).toLowerCase()}</dt><dd>{fmtMT(d.totals.total)}</dd></div>
            </dl>
            {rascunho && !fechar && (
              <>
                <button className="btn-primary sal-fechar-b" disabled={porGuardar || !(d.totals.total > 0)} onClick={() => { setFechar({ mode: 'paid', date: hoje, method: 'bank' }); limpar() }}>
                  <i className="ti ti-lock" aria-hidden="true"></i> Fechar a folha
                </button>
                {porGuardar && <div className="lanc-nature">Guarda primeiro o que mudaste em {pessoaAberta.name}.</div>}
              </>
            )}
            {rascunho && fechar && (
              <div className="sal-fechar">
                <div className="sec-title" id="sal-pago-t">Como ficam nas contas?</div>
                <div className="seg seg-docs" role="group" aria-labelledby="sal-pago-t">
                  {SAL_MODOS.map(([k, l]) => <button key={k} aria-pressed={fechar.mode === k} className={fechar.mode === k ? 'on' : ''} onClick={() => setFechar({ ...fechar, mode: k })}>{l}</button>)}
                </div>
                {fechar.mode === 'paid' && (
                  <div className="lanc-row2" style={{ marginTop: 10 }}>
                    <div><label className="fl" htmlFor="sal-pago-dia">Pagos a</label><input id="sal-pago-dia" type="date" max={hoje} value={fechar.date} onChange={e => setFechar({ ...fechar, date: e.target.value })} /></div>
                    <div><label className="fl" htmlFor="sal-pago-meio">Por</label>
                      <select id="sal-pago-meio" value={fechar.method} onChange={e => setFechar({ ...fechar, method: e.target.value })}>{LANC_METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
                  </div>
                )}
                <div className="lanc-nature sal-modo-nota">{fechar.mode === 'paid'
                  ? 'Ficam lançados nas contas com esse dia: contam no mês em que o dinheiro saiu. Cada pessoa no seu departamento; a comissão e os bónus à parte dos salários.'
                  : fechar.mode === 'open' ? 'Ficam nos pendentes, «por pagar». Só entram nas contas quando marcares cada um como pago, com o dia em que o dinheiro saiu.'
                  : 'A folha fica guardada como está e não se lança nada. É para quando já lançaste estes salários à mão.'} Depois de fechada, a folha só muda se a reabrires.</div>
                {fechar.mode !== 'none' && d.manuais?.n > 0 && (
                  <div className="sal-aviso sal-manuais"><i className="ti ti-alert-triangle" aria-hidden="true"></i><span>Desde {diaCurto(d.manuais.desde)} há {d.manuais.n === 1 ? '1 lançamento' : `${d.manuais.n} lançamentos`} de salários e bónus {d.manuais.n === 1 ? 'feito' : 'feitos'} à mão ({fmtMT(d.manuais.valor)}). Se {d.manuais.n === 1 ? 'for' : 'forem'} desta folha, escolhe «Já estão lançados»: senão ficam a dobrar.</span></div>
                )}
                <div className="wf-nav">
                  <button className="btn-ghost" onClick={() => setFechar(null)}>Cancelar</button>
                  <button className="btn-primary sal-confirmar" disabled={busy || (fechar.mode === 'paid' && !fechar.date)} onClick={fecharFolha}>{busy ? 'A fechar…' : fechar.mode === 'none' ? 'Fechar sem lançar' : 'Fechar e lançar nas contas'}</button>
                </div>
              </div>
            )}
            {d.status === 'closed' && <button className="lanc-link sal-reabrir" disabled={busy} onClick={reabrir}><i className="ti ti-lock-open" aria-hidden="true"></i> Reabrir a folha</button>}
          </section>
        </>
      )}
      <ConfirmBox ask={ask} onYes={() => { const a = ask; setAsk(null); a?.run?.() }} onNo={() => setAsk(null)} />
    </>
  )
}

// ── As pessoas e o que cada uma ganha ──
function SalPessoas({ say }: { say: SalDizer }) {
  const [d, setD] = useState<any>(null)
  const [f, setF] = useState<any>(null)       // a pessoa que se está a escrever (id vazio = nova)
  const [busy, setBusy] = useState(false)
  const carregar = () => api('/api/v1/payroll/staff').then(setD).catch((e: any) => say('err', e?.message || 'Não foi possível carregar as pessoas.'))
  useEffect(() => { carregar() }, [])
  const vazia = { id: '', name: '', roleTitle: '', departmentId: '', baseSalary: '', attendanceApplies: true, commissionDepartmentId: '', commissionShare: '100', startedOn: '', endedOn: '', active: true, extras: [] as any[], datas: false }
  const editar = (p: any) => { setF({ id: p.id, name: p.name, roleTitle: p.roleTitle || '', departmentId: p.departmentId || '', baseSalary: p.baseSalary ? String(p.baseSalary) : '',
    attendanceApplies: p.attendanceApplies, commissionDepartmentId: p.commissionDepartmentId || '', commissionShare: salNum(p.commissionShare ?? 100), startedOn: p.startedOn || '', endedOn: p.endedOn || '',
    active: p.active, extras: p.extras.map((x: any) => ({ name: x.name, amount: String(x.amount), onPayslip: x.onPayslip, categoryId: x.categoryId || '' })), datas: !!(p.startedOn || p.endedOn) }); window.scrollTo(0, 0) }
  const guardar = async () => {
    if (!f || busy) return
    if (f.name.trim().length < 2) { say('err', 'Escreve o nome da pessoa.'); return }
    const parte = salParaNumero(f.commissionShare)
    if (f.commissionDepartmentId && !(parte > 0 && parte <= 100)) { say('err', 'A parte da comissão vai de 1 a 100%.'); return }
    const extras = f.extras.filter((x: any) => String(x.name).trim() || String(x.amount).trim())
    if (extras.some((x: any) => String(x.name).trim().length < 2 || !(parseFloat(x.amount) > 0))) { say('err', 'Cada pagamento fixo precisa de um nome e de um valor.'); return }
    const corpo = { name: f.name.trim(), roleTitle: f.roleTitle.trim() || null, departmentId: f.departmentId || null, baseSalary: parseFloat(f.baseSalary) || 0,
      attendanceApplies: !!f.attendanceApplies, commissionDepartmentId: f.commissionDepartmentId || null, commissionShare: f.commissionDepartmentId ? parte : null,
      startedOn: f.startedOn || null, endedOn: f.endedOn || null, active: !!f.active,
      extras: extras.map((x: any) => ({ name: String(x.name).trim(), amount: parseFloat(x.amount), onPayslip: !!x.onPayslip, categoryId: x.onPayslip ? null : (x.categoryId || null) })) }
    setBusy(true)
    try {
      await api(f.id ? `/api/v1/payroll/staff/${f.id}` : '/api/v1/payroll/staff', { method: f.id ? 'PATCH' : 'POST', body: JSON.stringify(corpo) })
      say('ok', f.id ? 'Guardado. As folhas por fechar já usam estes valores.' : `${corpo.name} entrou na folha.`); setF(null); setCc(null); carregar()
    } catch (e: any) { say('err', e?.message || 'Não guardou.') }
    finally { setBusy(false) }
  }
  const deps: any[] = d?.departments || [], cats: any[] = d?.categories || []
  const comDep = deps.find((x: any) => x.id === f?.commissionDepartmentId)
  const { payees, recarregar: recarregarPayees } = usePayees(true)
  const ccVazio = { kind: 'advance', amount: '', date: dataLocal(), method: 'cash', installment: '', note: '', launch: true }
  const [cc, setCc] = useState<any>(null)        // o adiantamento ou empréstimo que se está a registar
  const [ask, setAsk] = useState<any>(null)
  const pessoaF = d?.staff?.find((x: any) => x.id === f?.id)
  const registar = async () => {
    if (!cc || busy) return
    const valor = parseFloat(cc.amount), prest = cc.installment === '' ? null : parseFloat(cc.installment)
    if (!(valor > 0)) { say('err', 'Escreve o valor que entregaste.'); return }
    if (cc.kind === 'loan' && prest != null && !(prest > 0 && prest <= valor)) { say('err', 'A prestação tem de ser maior do que zero e não passar do empréstimo.'); return }
    setBusy(true)
    try {
      await api('/api/v1/payroll/advances', { method: 'POST', body: JSON.stringify({ staffId: f.id, kind: cc.kind, amount: valor, date: cc.date, launch: !!cc.launch,
        ...(cc.launch ? { method: cc.method } : {}), installment: cc.kind === 'loan' ? prest : null, note: cc.note.trim() || null }) })
      setCc(null); await carregar(); say('ok', `${cc.kind === 'loan' ? 'Empréstimo registado' : 'Adiantamento registado'}${cc.launch ? ' e lançado nas contas' : ''}. A folha passa a abatê-lo sozinha.`)
    } catch (e: any) { say('err', e?.message || 'Não registou.') }
    finally { setBusy(false) }
  }
  const apagarCc = (a: any) => setAsk({ text: `Apagar este ${a.kind === 'loan' ? 'empréstimo' : 'adiantamento'} de ${fmtMT(a.amount)}?`, detail: a.launched ? 'O lançamento que ele fez nas contas também é apagado.' : 'Nas contas não muda nada: não tinha sido lançado por aqui.', yes: 'Apagar', danger: true,
    run: async () => { try { await api(`/api/v1/payroll/advances/${a.id}`, { method: 'DELETE' }); await carregar(); say('ok', 'Apagado.') } catch (e: any) { say('err', e?.message || 'Não apagou.') } } })
  const mudaExtra = (i: number, m: any) => setF((c: any) => ({ ...c, extras: c.extras.map((y: any, k: number) => k === i ? { ...y, ...m } : y) }))
  if (!d) return <p className="empty">A carregar…</p>
  if (f) return (
    <div className="lanc-card sal-form">
      <h2 className="sal-form-t">{f.id ? f.name : 'Nova pessoa'}</h2>
      <div className="sal-campo">
        <label className="fl" htmlFor="sal-nome">Nome</label>
        <input id="sal-nome" value={f.name} maxLength={80} onChange={e => setF({ ...f, name: e.target.value })} />
        <label className="fl" htmlFor="sal-funcao" style={{ marginTop: 10 }}>Função <span className="opt-tag">opcional</span></label>
        <input id="sal-funcao" value={f.roleTitle} maxLength={80} onChange={e => setF({ ...f, roleTitle: e.target.value })} placeholder="Mecânico, supervisor, estagiária…" />
      </div>
      <div className="lanc-bloco">
        <div className="sec-title" id="sal-dep-t">De que departamento é</div>
        <div className="chips" role="group" aria-labelledby="sal-dep-t">
          {deps.map((x: any) => <button key={x.id} className={`chip ${f.departmentId === x.id ? 'on' : ''}`} aria-pressed={f.departmentId === x.id} onClick={() => setF({ ...f, departmentId: x.id })}>{x.name}</button>)}
          <button className={`chip ${!f.departmentId ? 'on' : ''}`} aria-pressed={!f.departmentId} onClick={() => setF({ ...f, departmentId: '' })}>Toda a oficina</button>
        </div>
        <div className="lanc-nature">É onde o salário pesa nas Contas do mês. Em «Toda a oficina», reparte-se pelos departamentos. Os salários nunca entram na conta da comissão.</div>
      </div>
      <div className="lanc-bloco">
        <label className="sec-title" htmlFor="sal-base">Salário de cada mês</label>
        <MoneyInput id="sal-base" value={f.baseSalary} onChange={v => setF((c: any) => ({ ...c, baseSalary: v }))} />
        <div className="sal-mao-l" style={{ marginTop: 12 }}>
          <span><strong>Conta faltas e horas em falta</strong><small>Desliga para quem está em regime de gerência, sem controlo de horas.</small></span>
          <Interruptor on={f.attendanceApplies} label="Conta faltas e horas em falta" onChange={v => setF({ ...f, attendanceApplies: v })} />
        </div>
      </div>
      <div className="lanc-bloco">
        <label className="sec-title" htmlFor="sal-com">Comissão</label>
        <select id="sal-com" value={f.commissionDepartmentId} onChange={e => setF({ ...f, commissionDepartmentId: e.target.value })}>
          <option value="">Não recebe comissão</option>
          {deps.map((x: any) => <option key={x.id} value={x.id}>{x.name}{x.commissionPercent ? ` (${salNum(x.commissionPercent)}% antes dos salários)` : ' (sem percentagem definida)'}</option>)}
        </select>
        {f.commissionDepartmentId && (
          <>
            <label className="fl" htmlFor="sal-parte" style={{ marginTop: 10 }}>Que parte dessa comissão recebe</label>
            <div className="dias-in"><input id="sal-parte" type="text" inputMode="decimal" value={f.commissionShare} onChange={e => setF({ ...f, commissionShare: e.target.value })} /><span>%</span></div>
            <div className="lanc-nature">{comDep?.commissionPercent
              ? `A comissão de ${comDep.name} é ${salNum(comDep.commissionPercent)}% da linha «antes dos salários» das Contas do mês. Com 100%, fica toda para esta pessoa; se a repartires por várias, escreve a parte de cada uma.`
              : `${comDep?.name || 'Este departamento'} ainda não tem percentagem de comissão: escreve-a em Definições → Departamentos.`}</div>
          </>
        )}
      </div>
      <div className="lanc-bloco">
        <div className="sec-title">Recebe mais alguma coisa todos os meses?</div>
        {f.extras.map((x: any, i: number) => {
          const cat = cats.find((c: any) => c.id === x.categoryId)
          return (
            <div key={i} className="sal-extra">
              <div className="sal-extra-l">
                <input aria-label="O que é" value={x.name} maxLength={60} placeholder="Aluguer da viatura, subsídio…" onChange={e => mudaExtra(i, { name: e.target.value })} />
                <button type="button" className="sal-tirar" aria-label="Tirar este pagamento" onClick={() => setF({ ...f, extras: f.extras.filter((_: any, k: number) => k !== i) })}><i className="ti ti-x" aria-hidden="true"></i></button>
              </div>
              <MoneyInput value={x.amount} onChange={v => mudaExtra(i, { amount: v })} />
              <div className="seg seg-sm" role="group" aria-label="Onde se paga">
                <button aria-pressed={!x.onPayslip} className={!x.onPayslip ? 'on' : ''} onClick={() => mudaExtra(i, { onPayslip: false })}>À parte</button>
                <button aria-pressed={!!x.onPayslip} className={x.onPayslip ? 'on' : ''} onClick={() => mudaExtra(i, { onPayslip: true })}>No recibo</button>
              </div>
              {!x.onPayslip && (
                <select aria-label="Categoria nas contas" value={x.categoryId} onChange={e => mudaExtra(i, { categoryId: e.target.value })}>
                  <option value="">Nas contas: Salários</option>
                  {cats.map((c: any) => <option key={c.id} value={c.id}>Nas contas: {c.name}</option>)}
                </select>
              )}
              {!x.onPayslip && cat && !cat.staffCost && <div className="lanc-nature">«{cat.name}» não é de salários: este valor entra nos custos do departamento e baixa a comissão do mês em que for pago.</div>}
            </div>
          )
        })}
        <button type="button" className="chip chip-mais sal-mais-extra" onClick={() => setF({ ...f, extras: [...f.extras, { name: '', amount: '', onPayslip: false, categoryId: '' }] })}><i className="ti ti-plus" aria-hidden="true"></i> Juntar pagamento fixo</button>
        <div className="lanc-nature">«À parte» é o que se paga com documento próprio, fora do recibo (o aluguer de uma viatura). «No recibo» soma ao salário.</div>
      </div>
      <button className="lanc-mais" aria-expanded={f.datas} onClick={() => setF({ ...f, datas: !f.datas })}>
        <i className={`ti ${f.datas ? 'ti-chevron-up' : 'ti-chevron-down'}`} aria-hidden="true"></i> Entrou ou saiu a meio de um mês?
      </button>
      {f.datas && (
        <div className="lanc-detalhes">
          <div className="lanc-row2">
            <div><label className="fl" htmlFor="sal-de">Entrou a</label><input id="sal-de" type="date" value={f.startedOn} onChange={e => setF({ ...f, startedOn: e.target.value })} /></div>
            <div><label className="fl" htmlFor="sal-ate">Saiu a</label><input id="sal-ate" type="date" value={f.endedOn} onChange={e => setF({ ...f, endedOn: e.target.value })} /></div>
          </div>
          <div className="lanc-nature">No mês em que entra ou sai, o salário é na proporção das horas desse período. Depois da data de saída deixa de aparecer na folha.</div>
        </div>
      )}
      {f.id && pessoaF && (
        <div className="lanc-bloco sal-pg-bloco">
          <div className="sec-title">Como se lhe paga</div>
          <DadosPagamento nome={pessoaF.name} payee={payees[chaveNome(pessoaF.name)]} onChanged={recarregarPayees} say={say} />
        </div>
      )}
      {f.id && pessoaF && (
        <div className="lanc-bloco sal-cc-bloco">
          <div className="sec-title">Adiantamentos e empréstimos</div>
          {pessoaF.advances.length === 0 && !cc && <div className="lanc-nature" style={{ marginTop: 0 }}>Nada registado. Quando lhe entregares dinheiro por conta do salário, ou um empréstimo, regista aqui: a folha abate-o sozinha.</div>}
          {pessoaF.owes > 0 && <div className="sal-deve">Deve <strong>{fmtMT(pessoaF.owes)}</strong></div>}
          {pessoaF.advances.map((a: any) => (
            <div key={a.id} className={`sal-cc-i ${a.balance > 0 ? '' : 'pago'}`}>
              <span><strong>{a.kind === 'loan' ? 'Empréstimo' : 'Adiantamento'} de {fmtMT(a.amount)}</strong>
                <small>{dataPt(a.givenOn)}{a.note ? ` · ${a.note}` : ''}{a.kind === 'loan' ? ` · ${a.installment ? `${fmtMT(a.installment)} por mês` : 'abate o que couber em cada mês'}` : ''}{a.launched ? '' : ' · não lançado por aqui'}</small>
                <small>{a.balance > 0 ? (a.repaid > 0 ? `já abateu ${fmtMT(a.repaid)}, faltam ${fmtMT(a.balance)}` : `por abater: ${fmtMT(a.balance)}`) : 'pago'}</small></span>
              {a.repaid === 0 && <button type="button" className="sal-tirar" aria-label={`Apagar ${a.kind === 'loan' ? 'empréstimo' : 'adiantamento'} de ${fmtMT(a.amount)}`} onClick={() => apagarCc(a)}><i className="ti ti-trash" aria-hidden="true"></i></button>}
            </div>
          ))}
          {!cc && <button type="button" className="chip chip-mais sal-cc-novo" style={{ marginTop: 10 }} onClick={() => setCc({ ...ccVazio })}><i className="ti ti-plus" aria-hidden="true"></i> Registar adiantamento ou empréstimo</button>}
          {cc && (
            <div className="sal-extra sal-cc-form">
              <div className="seg seg-sm" role="group" aria-label="O que é">
                <button aria-pressed={cc.kind === 'advance'} className={cc.kind === 'advance' ? 'on' : ''} onClick={() => setCc({ ...cc, kind: 'advance' })}>Adiantamento</button>
                <button aria-pressed={cc.kind === 'loan'} className={cc.kind === 'loan' ? 'on' : ''} onClick={() => setCc({ ...cc, kind: 'loan' })}>Empréstimo</button>
              </div>
              <div className="lanc-nature" style={{ marginTop: 0 }}>{cc.kind === 'advance' ? 'Dinheiro por conta do salário: abate todo na folha seguinte.' : 'Abate às prestações, e nunca mais de um terço do que a pessoa ganhou no mês (com os outros descontos).'}</div>
              <div><label className="fl" htmlFor="sal-cc-valor">Valor entregue</label><MoneyInput id="sal-cc-valor" value={cc.amount} onChange={v => setCc((c: any) => ({ ...c, amount: v }))} /></div>
              {cc.kind === 'loan' && <div><label className="fl" htmlFor="sal-cc-prest">Prestação por mês <span className="opt-tag">opcional</span></label><MoneyInput id="sal-cc-prest" value={cc.installment} onChange={v => setCc((c: any) => ({ ...c, installment: v }))} /><div className="lanc-nature">Sem prestação, abate em cada mês o que couber no terço.</div></div>}
              <div><label className="fl" htmlFor="sal-cc-dia">Entregue a</label><input id="sal-cc-dia" type="date" max={dataLocal()} value={cc.date} onChange={e => setCc({ ...cc, date: e.target.value })} /></div>
              <div><label className="fl" htmlFor="sal-cc-nota">Nota <span className="opt-tag">opcional</span></label><input id="sal-cc-nota" value={cc.note} maxLength={120} onChange={e => setCc({ ...cc, note: e.target.value })} /></div>
              <div className="sal-mao-l">
                <span><strong>Lançar já nas contas</strong><small>Em Salários, no dia da entrega. Desliga se já o lançaste à mão.</small></span>
                <Interruptor on={cc.launch} label="Lançar já nas contas" onChange={v => setCc({ ...cc, launch: v })} />
              </div>
              {cc.launch && <div><label className="fl" htmlFor="sal-cc-meio">Por onde saiu</label><select id="sal-cc-meio" value={cc.method} onChange={e => setCc({ ...cc, method: e.target.value })}>{LANC_METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>}
              <div className="wf-nav" style={{ marginTop: 4 }}>
                <button className="btn-ghost" onClick={() => setCc(null)}>Cancelar</button>
                <button className="btn-primary sal-cc-guardar" disabled={busy} onClick={registar}>Registar</button>
              </div>
            </div>
          )}
        </div>
      )}
      {f.id && (
        <div className="sal-mao-l sal-activa" style={{ marginTop: 14 }}>
          <span><strong>Está nas folhas</strong><small>Desliga para a tirar das folhas novas. As que já estão fechadas não mudam.</small></span>
          <Interruptor on={f.active} label="Está nas folhas" onChange={v => setF({ ...f, active: v })} />
        </div>
      )}
      <div className="wf-nav" style={{ marginTop: 16 }}>
        <button className="btn-ghost" onClick={() => setF(null)}>Cancelar</button>
        <button className="btn-primary sal-guardar-p" disabled={busy} onClick={guardar}>{busy ? 'A guardar…' : f.id ? 'Guardar' : 'Juntar à folha'}</button>
      </div>
      <ConfirmBox ask={ask} onYes={() => { const a = ask; setAsk(null); a?.run?.() }} onNo={() => setAsk(null)} />
    </div>
  )
  const activas = d.staff.filter((p: any) => p.active), fora = d.staff.filter((p: any) => !p.active)
  const linha = (p: any) => (
    <div key={p.id} className={`pessoa sal-pessoa ${p.active ? '' : 'inactiva'}`}>
      <button className="pessoa-main" onClick={() => editar(p)}>
        <span className="pessoa-av" aria-hidden="true">{(p.name || '?').trim()[0]?.toUpperCase()}</span>
        <span className="pessoa-txt"><strong>{p.name}</strong><span>{[p.roleTitle, p.department || 'Toda a oficina', p.attendanceApplies ? null : 'sem controlo de horas',
          p.commissionDepartmentId ? 'com comissão' : null, p.extras.length ? (p.extras.length === 1 ? p.extras[0].name : `${p.extras.length} pagamentos fixos`) : null, p.owes > 0 ? `deve ${fmtMT(p.owes)}` : null].filter(Boolean).join(' · ')}</span></span>
        <span className="sal-p-val"><small>{p.active ? 'Salário' : 'Fora da folha'}</small><strong>{fmtMT(p.baseSalary)}</strong></span>
      </button>
    </div>
  )
  return (
    <>
      {d.staff.length === 0 ? (
        <section className="lanc-card sal-vazio">
          <h2>As pessoas a quem a oficina paga</h2>
          <p>Escreve o nome, o salário e, se for o caso, a comissão e o que recebe à parte. Só o dono vê esta lista.</p>
          <button className="btn-primary sal-nova" onClick={() => setF(vazia)}><i className="ti ti-user-plus" aria-hidden="true"></i> Juntar a primeira pessoa</button>
        </section>
      ) : (
        <>
          <div className="pessoa-lista">{activas.map(linha)}</div>
          <button className="chip chip-mais sal-nova" style={{ marginTop: 12 }} onClick={() => setF(vazia)}><i className="ti ti-plus" aria-hidden="true"></i> Juntar pessoa</button>
          {fora.length > 0 && (<><h2 className="sec-title" style={{ marginTop: 22 }}>Fora da folha</h2><div className="pessoa-lista">{fora.map(linha)}</div></>)}
        </>
      )}
    </>
  )
}

// ── O horário, a tolerância e os dias fechados ──
function SalRegras({ say }: { say: SalDizer }) {
  const [d, setD] = useState<any>(null)
  const [w, setW] = useState<any>(null)            // o horário que se está a escrever
  const [tol, setTol] = useState('10')
  const [novo, setNovo] = useState({ day: '', name: '' })
  const [busy, setBusy] = useState(false)
  // (v131) comissões só com o que sobra do mês: o que se está a escrever (um servidor de antes do v131 não manda bonusGate: o cartão não aparece)
  // (v132) mode: o que acontece quando a sobra não chega — 'all' não se paga nenhuma (de origem), 'upto' paga-se o que houver
  const [gate, setGate] = useState<{ on: boolean; reserve: string; mode: 'all' | 'upto' } | null>(null)
  const ano = new Date().getFullYear()
  const paraForm = (r: any) => Object.fromEntries(SAL_ORDEM.map(k => [k, r.week[k] ? { on: true, in: r.week[k].in, out: r.week[k].out, hours: salNum(r.week[k].hours) } : { on: false, in: '08:00', out: '17:00', hours: '8' }]))
  const carregar = async (comHorario = true) => {
    try { const r = await api('/api/v1/payroll/rules'); setD(r); if (comHorario) { setW(paraForm(r.rules)); setTol(salNum(r.rules.deficitTolerance)); setGate(r.rules.bonusGate ? { on: !!r.rules.bonusGate.on, reserve: r.rules.bonusGate.reserve ? String(r.rules.bonusGate.reserve) : '', mode: r.rules.bonusGate.mode === 'upto' ? 'upto' : 'all' } : null) } }
    catch (e: any) { say('err', e?.message || 'Não foi possível carregar as regras.') }
  }
  const guardarGate = async () => {
    if (busy || !gate) return
    const res = gate.reserve.trim() === '' ? 0 : parseFloat(gate.reserve)
    if (!(res >= 0)) { say('err', 'Escreve a reserva em meticais (ou deixa vazio, se não quiseres reserva).'); return }
    setBusy(true)
    try {
      await api('/api/v1/payroll/bonus-rule', { method: 'PUT', body: JSON.stringify({ on: gate.on, reserve: res, mode: gate.mode }) })
      say('ok', gate.on ? 'Regra ligada. As folhas por fechar já a usam; as fechadas ficam como estão.' : 'Regra desligada. As comissões voltam a pagar-se por inteiro nas folhas por fechar.')
      await carregar(false); setGate({ on: gate.on, reserve: res ? String(res) : '', mode: gate.mode })
    } catch (e: any) { say('err', e?.status === 404 ? 'O servidor ainda não foi actualizado para este pacote. A regra fica disponível quando for.' : (e?.message || 'Não guardou.')) }
    finally { setBusy(false) }
  }
  const gateGuardado = d?.rules?.bonusGate ? { on: !!d.rules.bonusGate.on, reserve: Number(d.rules.bonusGate.reserve) || 0, mode: d.rules.bonusGate.mode === 'upto' ? 'upto' : 'all' } : null
  const gateMudou = !!gate && !!gateGuardado && (gate.on !== gateGuardado.on || gate.mode !== gateGuardado.mode || (gate.reserve.trim() === '' ? 0 : parseFloat(gate.reserve)) !== gateGuardado.reserve)
  useEffect(() => { carregar() }, [])
  const guardar = async () => {
    if (busy) return
    const week: any = {}
    for (const k of ['0', '1', '2', '3', '4', '5', '6']) {
      const x = w[k]
      if (!x.on) { week[k] = null; continue }
      const h = salParaNumero(x.hours)
      if (!(h > 0 && h <= 24)) { say('err', `Escreve as horas de trabalho de ${SAL_DIAS[Number(k)].toLowerCase()}.`); return }
      week[k] = { in: x.in, out: x.out, hours: h }
    }
    const t = salParaNumero(tol)
    if (!(t >= 0 && t <= 100)) { say('err', 'A tolerância vai de 0 a 100%.'); return }
    setBusy(true)
    try { await api('/api/v1/payroll/rules', { method: 'PUT', body: JSON.stringify({ week, deficitTolerance: t }) }); say('ok', 'Regras guardadas. As folhas por fechar já as usam.'); await carregar() }
    catch (e: any) { say('err', e?.message || 'Não guardou.') }
    finally { setBusy(false) }
  }
  // os dias fechados guardam-se logo; o horário que se está a escrever fica como está
  const juntarDia = async () => {
    if (!novo.day || busy) return
    setBusy(true)
    try { await api('/api/v1/payroll/closed-days', { method: 'POST', body: JSON.stringify({ day: novo.day, name: novo.name.trim() || null }) }); setNovo({ day: '', name: '' }); await carregar(false) }
    catch (e: any) { say('err', e?.message || 'Não juntou.') }
    finally { setBusy(false) }
  }
  const feriados = async (y: number) => {
    if (busy) return
    setBusy(true)
    try { const r = await api('/api/v1/payroll/closed-days', { method: 'POST', body: JSON.stringify({ year: y }) }); say('ok', r.added ? `${r.added === 1 ? '1 dia juntado' : `${r.added} dias juntados`}: os feriados nacionais de ${y}.` : `Os feriados nacionais de ${y} já lá estavam.`); await carregar(false) }
    catch (e: any) { say('err', e?.message || 'Não juntou.') }
    finally { setBusy(false) }
  }
  const tirar = async (id: string) => {
    try { await api(`/api/v1/payroll/closed-days/${id}`, { method: 'DELETE' }); await carregar(false) }
    catch (e: any) { say('err', e?.message || 'Não tirou.') }
  }
  if (!d || !w) return <p className="empty">A carregar…</p>
  const porAno = (y: number) => d.closedDays.filter((x: any) => x.day.startsWith(String(y)))
  const semana = SAL_ORDEM.reduce((a, k) => a + (w[k].on ? (salParaNumero(w[k].hours) || 0) : 0), 0)
  return (
    <>
      <section className="lanc-card sal-regras">
        <h2 className="sec-title">Horário da oficina</h2>
        <p className="hint" style={{ margin: '0 0 10px' }}>As horas de trabalho de cada dia. É com elas que se faz o valor da hora e se descontam as faltas.</p>
        <div className="sal-semana">
          {SAL_ORDEM.map(k => {
            const x = w[k], nome = SAL_DIAS[Number(k)]
            return (
              <div key={k} className={`sal-dia ${x.on ? '' : 'off'}`}>
                <div className="sal-dia-n"><Interruptor on={x.on} label={`${nome}: a oficina trabalha`} onChange={v => setW({ ...w, [k]: { ...x, on: v } })} /><strong>{nome}</strong>{!x.on && <span>fechada</span>}</div>
                {x.on && (
                  <div className="sal-dia-h">
                    <label><span>Entrada</span><input type="time" value={x.in} onChange={e => setW({ ...w, [k]: { ...x, in: e.target.value } })} /></label>
                    <label><span>Saída</span><input type="time" value={x.out} onChange={e => setW({ ...w, [k]: { ...x, out: e.target.value } })} /></label>
                    <label><span>Horas</span><input type="text" inputMode="decimal" aria-label={`Horas de trabalho de ${nome.toLowerCase()}`} value={x.hours} onChange={e => setW({ ...w, [k]: { ...x, hours: e.target.value } })} /></label>
                  </div>
                )}
              </div>
            )
          })}
        </div>
        <div className="lanc-nature">{salHoras(semana)} por semana. As horas de trabalho podem ser menos do que o tempo entre a entrada e a saída (a hora de almoço não conta).</div>
        <div className="sal-campo" style={{ marginTop: 14 }}>
          <label className="fl" htmlFor="sal-tol">Tolerância das horas em falta</label>
          <div className="dias-in"><input id="sal-tol" type="text" inputMode="decimal" value={tol} onChange={e => setTol(e.target.value)} /><span>%</span></div>
          <div className="lanc-nature">Os atrasos e as saídas antes da hora só descontam se, somados no mês, passarem esta parte das horas previstas. Passando, descontam todos. As faltas de dia inteiro descontam sempre.</div>
        </div>
        <button className="btn-primary sal-guardar-r" style={{ marginTop: 14 }} disabled={busy} onClick={guardar}>Guardar o horário</button>
      </section>

      {gate && (
        <section className="lanc-card sal-regras sal-gate" style={{ marginTop: 16 }}>
          <h2 className="sec-title">Comissões</h2>
          <div className="sal-gate-l">
            <Interruptor on={gate.on} label="Pagar comissões só com o que sobra do mês" onChange={v => setGate({ ...gate, on: v })} />
            <div><strong>Pagar comissões só com o que sobra do mês</strong>
              <span>{gateGuardado?.on ? 'Ligada' : 'Desligada'}{gateMudou ? ' · por guardar' : ''}</span></div>
          </div>
          <p className="hint" style={{ margin: '10px 0 0' }}>A comissão calcula-se sobre o departamento, que não vê a oficina toda: pode dar comissão num mês em que a oficina fica a perder. Com isto ligado, as comissões só se pagam com o que a oficina fez no mês, depois de tirado o resto da folha (salários, fixos e o que é pago à parte) e a reserva. O que não se pagar não passa para o mês seguinte. O salário nunca mexe.</p>
          {gate.on && (
            <>
              <div className="sal-campo">
                <span className="fl" id="sal-modo-l">Se o que sobra não chegar para as comissões todas</span>
                <div className="chips sal-modo" role="group" aria-labelledby="sal-modo-l">
                  {([['all', 'Não se paga nenhuma'], ['upto', 'Paga-se o que houver']] as const).map(([k, l]) => (
                    <button key={k} type="button" className={`chip ${gate.mode === k ? 'on' : ''}`} aria-pressed={gate.mode === k} onClick={() => setGate({ ...gate, mode: k })}>{l}</button>
                  ))}
                </div>
                <div className="lanc-nature">{gate.mode === 'all' ? 'Basta faltar um metical para a comissão inteira: nesse mês ninguém recebe comissão.' : 'A comissão paga-se até onde a sobra chegar. Havendo várias pessoas, cada uma recebe a mesma parte da sua.'}</div>
              </div>
              <div className="sal-campo">
                <label className="fl" htmlFor="sal-reserva">Reserva da oficina</label>
                <div className="sal-reserva"><MoneyInput id="sal-reserva" placeholder="0,00" value={gate.reserve} onChange={(v: string) => setGate({ ...gate, reserve: v })} /></div>
                <div className="lanc-nature">O que a oficina guarda do resultado do mês antes de pagar comissões. Sem reserva, basta o mês não ficar negativo depois de as pagar.</div>
              </div>
            </>
          )}
          <button className="btn-primary sal-guardar-g" style={{ marginTop: 14 }} disabled={busy || !gateMudou} onClick={guardarGate}>Guardar</button>
        </section>
      )}

      <section className="lanc-card sal-regras" style={{ marginTop: 16 }}>
        <h2 className="sec-title">Dias em que a oficina fecha</h2>
        <p className="hint" style={{ margin: '0 0 10px' }}>Feriados e pontes. Saem das horas previstas do mês: ninguém tem falta nesses dias.</p>
        {[ano, ano + 1].map(y => (
          <div key={y} className="sal-ano">
            <div className="sal-ano-t"><strong>{y}</strong><button type="button" className="lanc-ctx-b" disabled={busy} onClick={() => feriados(y)}>Juntar os feriados nacionais</button></div>
            {porAno(y).length === 0 ? <div className="lanc-nature">Nenhum dia fechado em {y}.</div> : (
              <div className="sal-fechados">
                {porAno(y).map((x: any) => (
                  <div key={x.id} className="sal-fechado"><span><strong>{salDia(x.day)}</strong>{x.name ? ` · ${x.name}` : ''}</span>
                    <button type="button" className="sal-tirar" aria-label={`Tirar ${salDia(x.day)}`} onClick={() => tirar(x.id)}><i className="ti ti-x" aria-hidden="true"></i></button></div>
                ))}
              </div>
            )}
          </div>
        ))}
        <div className="sal-campo" style={{ marginTop: 12 }}>
          <label className="fl" htmlFor="sal-fd">Juntar outro dia</label>
          <div className="sal-junta sal-junta-f">
            <input id="sal-fd" type="date" value={novo.day} onChange={e => setNovo({ ...novo, day: e.target.value })} />
            <input aria-label="Porquê" value={novo.name} maxLength={80} placeholder="Ponte, dia da cidade…" onChange={e => setNovo({ ...novo, name: e.target.value })} />
            <button type="button" className="btn-validar" disabled={!novo.day || busy} onClick={juntarDia}>Juntar</button>
          </div>
        </div>
      </section>
    </>
  )
}

// ── DADOS DE PAGAMENTO de uma pessoa ou fornecedor (v122, só o dono) ──
// O meio preferido, o número para pagar (NIB ou conta, ou o contacto do M-Pesa / e-Mola) e notas. Encontram-se pelo
// nome. «Copiar» leva o número para a área de transferência, pronto a colar na app do banco ou da carteira.
const PG_METODOS: [string, string][] = [['bank', 'Banco'], ['mpesa', 'M-Pesa'], ['emola', 'e-Mola'], ['cash', 'Dinheiro']]
const PG_ROTULO: Record<string, string> = Object.fromEntries(PG_METODOS)
const chaveNome = (nome: string) => String(nome || '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()
// Um número cola-se sem espaços, pontos nem traços (é assim que as apps o pedem); outra coisa vai como está.
const paraColar = (n: string) => /^[\d\s.\-+]+$/.test(n) ? n.replace(/[\s.\-]/g, '') : n.trim()
async function copiarTexto(t: string): Promise<boolean> {
  try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(t); return true } } catch {}
  try {
    const ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0'
    document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); document.body.removeChild(ta); return ok
  } catch { return false }
}
function usePayees(activo: boolean) {
  const [payees, setPayees] = useState<Record<string, any>>({})
  const recarregar = () => api('/api/v1/ledger/payees').then(r => setPayees(Object.fromEntries((r.payees || []).map((x: any) => [x.key, x])))).catch(() => {})
  useEffect(() => { if (activo) recarregar() }, [activo])
  return { payees, recarregar }
}
function DadosPagamento({ nome, payee, onChanged, say }: { nome: string; payee: any; onChanged: () => void; say: (k: 'err' | 'ok', t: string) => void }) {
  const [ed, setEd] = useState<{ method: string; number: string; details: string } | null>(null)
  const [copiado, setCopiado] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setEd(null); setCopiado(false) }, [nome])
  const copiar = async () => {
    if (await copiarTexto(paraColar(payee.number))) { setCopiado(true); setTimeout(() => setCopiado(false), 1800) }
    else say('err', 'Não foi possível copiar. Carrega no número durante um instante e copia à mão.')
  }
  const guardar = async () => {
    if (!ed || busy) return
    setBusy(true)
    try {
      await api('/api/v1/ledger/payees', { method: 'PUT', body: JSON.stringify({ name: nome, method: ed.method || null, number: ed.number.trim() || null, details: ed.details.trim() || null }) })
      setEd(null); onChanged()
    } catch (e: any) { say('err', e?.message || 'Não guardou.') }
    finally { setBusy(false) }
  }
  if (ed) return (
    <div className="dp-ed" role="group" aria-label={`Como se paga a ${nome}`}>
      <div className="chips" role="group" aria-label="Meio de pagamento preferido">
        {PG_METODOS.map(([k, l]) => <button key={k} type="button" className={`chip ${ed.method === k ? 'on' : ''}`} aria-pressed={ed.method === k} onClick={() => setEd({ ...ed, method: ed.method === k ? '' : k })}>{l}</button>)}
      </div>
      <input aria-label="Número para pagar" value={ed.number} maxLength={60} inputMode="text" autoComplete="off"
        placeholder={ed.method === 'bank' ? 'NIB ou número da conta' : ed.method === 'mpesa' || ed.method === 'emola' ? 'Número do telemóvel' : 'NIB, conta ou número do telemóvel'} onChange={e => setEd({ ...ed, number: e.target.value })} />
      <input aria-label="Notas do pagamento" value={ed.details} maxLength={300} placeholder="Banco, titular da conta… (opcional)" onChange={e => setEd({ ...ed, details: e.target.value })} />
      <div className="lanc-nature">É o número que o botão «Copiar» leva, sem espaços, pronto a colar na app do banco ou da carteira. Para apagar, deixa tudo vazio.</div>
      <div className="wf-nav">
        <button type="button" className="btn-ghost btn-sm" onClick={() => setEd(null)}>Cancelar</button>
        <button type="button" className="btn-primary btn-sm dp-guardar" disabled={busy} onClick={guardar}>{busy ? 'A guardar…' : 'Guardar'}</button>
      </div>
    </div>
  )
  if (!payee) return <button type="button" className="lanc-ctx-b dp-juntar" onClick={() => setEd({ method: '', number: '', details: '' })}><i className="ti ti-plus" aria-hidden="true"></i> Juntar dados de pagamento</button>
  return (
    <div className="dp">
      <div className="dp-info">
        <span className="dp-meio">{payee.method ? `Paga-se por ${PG_ROTULO[payee.method] === 'Dinheiro' ? 'dinheiro' : PG_ROTULO[payee.method]}` : 'Dados de pagamento'}</span>
        {payee.number && <strong className="dp-num">{payee.number}</strong>}
        {payee.details && <small>{payee.details}</small>}
      </div>
      <div className="dp-acoes">
        {payee.number && <button type="button" className={`btn-validar dp-copiar ${copiado ? 'feito' : ''}`} aria-live="polite" onClick={copiar}><i className={`ti ${copiado ? 'ti-check' : 'ti-copy'}`} aria-hidden="true"></i> {copiado ? 'Copiado' : 'Copiar'}</button>}
        <button type="button" className="lanc-ctx-b dp-mudar" onClick={() => setEd({ method: payee.method || '', number: payee.number || '', details: payee.details || '' })}>Mudar</button>
      </div>
    </div>
  )
}

// ── SAÚDE DA EMPRESA — o ano, mês a mês e acumulado (v121, só o dono) ──
// Os números de cada mês são os das Contas do mês: dinheiro que entrou e saiu nesse mês, sem IVA.
function SaudeAno({ onContas }: { onContas?: () => void }) {
  const [ano, setAno] = useState(new Date().getFullYear())
  const [d, setD] = useState<any>(null)
  const [erro, setErro] = useState<string | null>(null)
  useEffect(() => { setD(null); setErro(null); api(`/api/v1/ledger/year?year=${ano}`).then(setD).catch((e: any) => setErro(e?.message || 'Não foi possível carregar o ano.')) }, [ano])
  const sinal = (v: number) => (v < 0 ? '−' : '') + fmtMT(Math.abs(v))
  const curto = (m: string) => new Date(m + '-15T12:00:00').toLocaleDateString('pt-PT', { month: 'short' }).replace('.', '')
  const T = d?.totals, ms: any[] = (d?.months || []).filter((m: any) => !m.futuro)
  const comDados = ms.filter(m => m.temDados)
  const maior = Math.max(1, ...ms.map(m => Math.abs(m.lucroLiquido)))
  const temNeg = ms.some(m => m.lucroLiquido < 0), temPos = ms.some(m => m.lucroLiquido > 0)
  const fechados = comDados.filter(m => !m.aCorrer)
  const melhor = fechados.length ? fechados.reduce((a, m) => m.lucroLiquido > a.lucroLiquido ? m : a) : null
  const pior = fechados.length > 1 ? fechados.reduce((a, m) => m.lucroLiquido < a.lucroLiquido ? m : a) : null
  const prejuizos = fechados.filter(m => m.lucroLiquido < 0).length
  const media = fechados.length ? fechados.reduce((a, m) => a + m.lucroLiquido, 0) / fechados.length : null
  const ultimo = ms.length ? ms[ms.length - 1] : null
  const P = d?.pendentes
  return (
    <main className="reception contas saude-ano">
      <div className="page-head"><h1>Saúde da empresa</h1></div>
      <div className="g-mes">
        <button className="btn-ghost btn-sm" onClick={() => setAno(ano - 1)} disabled={!d || ano <= d.firstYear} aria-label="Ano anterior"><i className="ti ti-chevron-left" aria-hidden="true"></i></button>
        <span>{ano}</span>
        <button className="btn-ghost btn-sm" onClick={() => setAno(ano + 1)} disabled={!d || ano >= d.thisYear} aria-label="Ano seguinte"><i className="ti ti-chevron-right" aria-hidden="true"></i></button>
      </div>
      {erro && <div className="banner err"><i className="ti ti-alert-circle" aria-hidden="true"></i><span>{erro}</span></div>}
      {!d && !erro && <p className="empty">A carregar…</p>}
      {d && comDados.length === 0 && <section className="lanc-card sal-vazio"><h2>Ainda não há contas em {ano}</h2><p>Este ecrã junta os meses das Contas do mês. Quando houver recebimentos e gastos lançados, aparecem aqui mês a mês e somados.</p></section>}
      {d && comDados.length > 0 && (
        <>
          <section className="ct-res sa-heroi">
            <span className="sa-rot">{T.lucroLiquido < 0 ? 'Prejuízo' : 'Lucro líquido'} de {ano}{ultimo && ano === d.thisYear ? `, até ${mesNome(ultimo.month).split(' ')[0].toLowerCase()}` : ''}</span>
            <strong className={`pf-num ${T.lucroLiquido < 0 ? 'sa-neg' : ''} ${sinal(T.lucroLiquido).length >= 15 ? 'longo' : ''}`}>{sinal(T.lucroLiquido)}</strong>
            <p className="sa-sub">Depois de tudo pago, salários incluídos.{T.margem != null ? ` De cada 100 MT recebidos, ${T.lucroLiquido >= 0 ? 'ficaram' : 'perderam-se'} ${String(Math.abs(T.margem)).replace('.', ',')}.` : ''}</p>
            <dl className="ct-conta pf-conta dc-conta">
              <div><dt>Recebido<small>{T.mesesAntes > 0 ? `em ${T.mesesComDados === 1 ? '1 mês' : `${T.mesesComDados} meses`}, ${T.mesesAntes} do registo de antes da app` : `sem IVA, em ${T.mesesComDados === 1 ? '1 mês' : `${T.mesesComDados} meses`}`}</small></dt><dd>{fmtMT(T.receita)}</dd></div>
              {T.custosCarros !== 0 && <div><dt>Custos dos carros</dt><dd>{sinal(-T.custosCarros)}</dd></div>}
              {(T.despesas !== 0 || !(T.custosAntes > 0)) && <div><dt>Despesas da oficina, sem salários</dt><dd>{sinal(-T.despesas)}</dd></div>}
              {T.custosAntes > 0 && <div><dt>Custos dos meses de antes da app<small>sem salários</small></dt><dd>{sinal(-T.custosAntes)}</dd></div>}
              <div className="tot"><dt>Antes dos salários</dt><dd>{sinal(T.antesSalarios)}</dd></div>
              <div><dt>Salários e bónus</dt><dd>{sinal(-T.pessoal)}</dd></div>
              <div className={`tot final ${T.lucroLiquido < 0 ? 'neg' : 'pos'}`}><dt>{T.lucroLiquido < 0 ? 'Prejuízo' : 'Lucro líquido'}</dt><dd>{sinal(T.lucroLiquido)}</dd></div>
            </dl>
          </section>

          <section className="ct-res sa-meses">
            <h2 className="sec-title">Lucro líquido de cada mês</h2>
            <div className={`sa-barras ${temNeg ? 'com-neg' : ''} ${temPos ? '' : 'so-neg'}`} role="img" aria-label={`Lucro líquido de cada mês de ${ano}: ${ms.map(m => `${curto(m.month)} ${sinal(m.lucroLiquido)}`).join('; ')}`}>
              {d.months.map((m: any) => (
                <div key={m.month} className={`sa-col ${m.futuro ? 'futuro' : ''} ${m.aCorrer ? 'a-correr' : ''}`} title={m.futuro ? '' : `${mesNome(m.month)}: ${sinal(m.lucroLiquido)}`}>
                  <div className="sa-cima">{!m.futuro && m.lucroLiquido > 0 && <span className="sa-b pos" style={{ height: `${Math.max(3, m.lucroLiquido / maior * 100)}%` }} />}</div>
                  {temNeg && <div className="sa-baixo">{!m.futuro && m.lucroLiquido < 0 && <span className="sa-b neg" style={{ height: `${Math.max(3, -m.lucroLiquido / maior * 100)}%` }} />}</div>}
                  <span className="sa-mes">{curto(m.month)}</span>
                </div>
              ))}
            </div>
            <div className="sa-factos">
              {media != null && <div><span>Média por mês fechado</span><strong>{sinal(media)}</strong></div>}
              {melhor && <div><span>Melhor mês</span><strong>{mesNome(melhor.month).split(' ')[0]}<small>{sinal(melhor.lucroLiquido)}</small></strong></div>}
              {pior && pior.month !== melhor?.month && <div><span>Pior mês</span><strong>{mesNome(pior.month).split(' ')[0]}<small>{sinal(pior.lucroLiquido)}</small></strong></div>}
              {fechados.length > 0 && <div><span>Meses com prejuízo</span><strong>{prejuizos === 0 ? 'Nenhum' : `${prejuizos} de ${fechados.length}`}</strong></div>}
            </div>
            <div className="sa-rolo">
              <table className="pf-tabela sa-tabela">
                <thead><tr><th scope="col">Mês</th><th scope="col">Lucro líquido</th><th scope="col">Acumulado</th><th scope="col">Recebido</th><th scope="col">Antes dos salários</th><th scope="col">Salários</th></tr></thead>
                <tbody>
                  {ms.filter((m: any) => !comDados.length || m.month >= comDados[0].month).map((m: any) => (
                    <tr key={m.month} className={m.temDados ? '' : 'vazio'}>
                      <th scope="row">{mesNome(m.month).split(' ')[0]}{m.aCorrer && <small>a correr</small>}{m.antes && <small className="sa-de-antes">{m.daApp ? 'app + registo anterior' : 'registo anterior'}</small>}</th>
                      <td className={m.lucroLiquido < 0 ? 'sa-neg' : ''}>{sinal(m.lucroLiquido)}</td><td className={m.acumulado < 0 ? 'sa-neg' : ''}><strong>{sinal(m.acumulado)}</strong></td>
                      <td>{fmtMT(m.receita)}</td><td>{sinal(m.antesSalarios)}</td><td>{fmtMT(m.pessoal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="hint">Conta o dinheiro que entrou e saiu em cada mês, sem IVA: são os números das Contas do mês, somados.{T.mesesAntes > 0 && ' Os meses marcados «registo anterior» são os totais que juntaste de antes da app.'}{onContas && <> <button type="button" className="ct-ir-extractos sa-ir" onClick={onContas}>Ver as Contas do mês</button></>}</p>
          </section>

          {/* (v130) Ticket médio do ano: quanto deixou, em média, cada carro entregue. Um servidor de antes do v130 não o manda: o bloco não aparece. */}
          {T.ticket !== undefined && (() => {
            const p1 = ms.find((x: any) => x.temDados || x.carros > 0), lista = p1 ? ms.filter((x: any) => x.month >= p1.month) : []
            return (
              <section className="ct-res tk sa-tk">
                <h2 className="sec-title">Ticket médio de {ano}</h2>
                <strong className="tk-num">{T.ticket != null ? fmtMT(T.ticket) : '—'}</strong>
                <p className="pf-sub">
                  {T.ticket != null
                    ? <>É quanto deixou, em média, cada carro entregue em {ano}, sem IVA: {fmtMT(T.facturadoCarros)} de trabalho em {T.carros === 1 ? '1 carro' : `${T.carros} carros`}.</>
                    : `Em ${ano} ainda não saiu nenhum carro com valor.`}
                </p>
                {lista.some((t: any) => t.ticket != null) && <TicketMeses meses={lista} este={ultimo?.aCorrer ? ultimo.month : undefined} rotulo={`Ticket médio de cada mês de ${ano}`} />}
                <p className="hint">O trabalho dos carros entregues a dividir pelos carros entregues com valor. O do ano é o de todos os carros do ano juntos, não a média dos meses.</p>
              </section>
            )
          })()}

          {ano === d.thisYear && (
            <section className="ct-res sa-pend">
              <h2 className="sec-title">O que está por acertar, hoje</h2>
              <dl className="ct-conta pf-conta dc-conta">
                <div><dt>Por receber<small>carros por pagar e o que lançaste como «por receber»</small></dt><dd>{fmtMT(P.aReceber)}</dd></div>
                <div><dt>Por pagar<small>o que a oficina deve</small></dt><dd>{sinal(-P.aPagar)}</dd></div>
                {P.pessoalDeve > 0 && <div><dt>Adiantamentos e empréstimos ao pessoal<small>ainda por abater nos salários</small></dt><dd>{fmtMT(P.pessoalDeve)}</dd></div>}
                <div className="tot final pos"><dt>Se tudo fosse acertado</dt><dd>{sinal(T.lucroLiquido + P.aReceber - P.aPagar)}</dd></div>
              </dl>
              <p className="hint">É o lucro do ano, mais o que há a receber, menos o que há a pagar.</p>
            </section>
          )}
        </>
      )}
      {d && <MesesDeAntes ano={ano} d={d} onGravado={setD} onAno={setAno} />}
    </main>
  )
}

// ── MESES DE ANTES DA APP (v126, só o dono) ──────────────────
// Quem já tinha as contas noutro sítio (um Excel) junta o total de cada mês: o que se recebeu, os custos sem salários e
// os salários. Não são lançamentos: só a Saúde da empresa os soma, ao que a app tiver nesse mês.
const SA_MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
type LinhaAntes = { revenue: string; costs: string; staff: string }
// Lê o que se colou de uma folha de cálculo: uma linha por mês, com mês, recebido, custos e salários (separados por
// tabulação, ponto e vírgula ou espaços). Devolve os meses que percebeu e, linha a linha, o que não percebeu.
function lerMesesColados(texto: string, ano: number, ultimoMes: number): { linhas: Record<number, LinhaAntes>; erros: string[] } {
  const linhas: Record<number, LinhaAntes> = {}, erros: string[] = []
  const limpo = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\u00a0/g, ' ').trim()
  const lerMes = (t: string): number | null => {
    const x = limpo(t)
    let m = x.match(/^(\d{4})[-/.](\d{1,2})$/); if (m) return Number(m[1]) === ano ? Number(m[2]) : -1
    m = x.match(/^(\d{1,2})[-/.](\d{4})$/); if (m) return Number(m[2]) === ano ? Number(m[1]) : -1
    if (/^\d{1,2}$/.test(x)) return Number(x)
    if (x.replace(/[^a-z]/g, '').length < 3) return null            // sem nome de mês (um número solto não é um mês)
    const escrito = x.match(/(\d{4})$/)
    if (escrito && Number(escrito[1]) !== ano) return -1
    const nome = x.replace(/(\s+de)?[\s/.-]*\d{2,4}$/, '').replace(/[^a-z]/g, '')
    if (nome.length < 3) return null
    const i = SA_MESES.findIndex(n => limpo(n).startsWith(nome))
    return i >= 0 ? i + 1 : null
  }
  const lerNum = (t: string | undefined): number | null | 'neg' => {
    const x = (t || '').replace(/\u00a0/g, ' ').trim().replace(/\s*(mt|mzn|meticais)\.?$/i, '').trim()
    if (x === '' || x === '-' || x === '—') return 0
    if (/^[-−(]/.test(x)) return 'neg'
    if (!/^[\d.,\s]+$/.test(x)) return null
    const c = moneyCanonical(parseMoneyText(x)); return c === '' ? 0 : Number(c)
  }
  const partir = (l: string) => (l.includes('\t') ? l.split('\t') : l.includes(';') ? l.split(';') : l.trim().split(/\s+(?=[\d(−-])/)).map(c => c.trim())
  let vistas = 0
  texto.split(/\r?\n/).forEach((bruta, i) => {
    if (!bruta.trim()) return
    vistas++
    const c = partir(bruta), n = i + 1
    const mes = lerMes(c[0] || '')
    if (mes == null) {
      if (vistas === 1 && !c.slice(1).some(v => /\d/.test(v))) return      // a linha dos títulos das colunas
      erros.push(`Linha ${n}: não percebi o mês «${(c[0] || '').slice(0, 24)}».`); return
    }
    if (mes === -1) { erros.push(`Linha ${n}: é de outro ano (aqui é ${ano}).`); return }
    if (mes < 1 || mes > 12) { erros.push(`Linha ${n}: não há mês ${mes}.`); return }
    if (mes > ultimoMes) { erros.push(`Linha ${n}: ${SA_MESES[mes - 1]} ainda não chegou.`); return }
    if (c.length < 3) { erros.push(`Linha ${n}: faltam valores. São quatro colunas: mês, recebido, custos, salários.`); return }
    const r = lerNum(c[1]), cu = lerNum(c[2]), sa = lerNum(c[3])
    if (r === 'neg' || cu === 'neg' || sa === 'neg') { erros.push(`Linha ${n}: tem um valor negativo. Os custos e os salários escrevem-se sem sinal de menos.`); return }
    if (r == null || cu == null || sa == null) { erros.push(`Linha ${n}: tem um valor que não é um número.`); return }
    if (linhas[mes]) { erros.push(`Linha ${n}: ${SA_MESES[mes - 1]} aparece duas vezes.`); return }
    linhas[mes] = { revenue: r ? String(r) : '', costs: cu ? String(cu) : '', staff: sa ? String(sa) : '' }
  })
  return { linhas, erros }
}
function MesesDeAntes({ ano, d, onGravado, onAno }: { ano: number; d: any; onGravado: (novo: any) => void; onAno: (a: number) => void }) {
  const [ed, setEd] = useState<Record<number, LinhaAntes> | null>(null)
  const [colado, setColado] = useState('')
  const [avisos, setAvisos] = useState<string[]>([])
  const [nota, setNota] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  useEffect(() => { setEd(null); setColado(''); setAvisos([]); setNota(null); setErro(null) }, [ano])
  const meses: any[] = (d?.months || []).filter((m: any) => !m.futuro)
  const comAntes = meses.filter(m => m.antes)
  const sinal = (v: number) => (v < 0 ? '−' : '') + fmtMT(Math.abs(v))
  const num = (v: string) => Number(v || 0) || 0
  const vazia: LinhaAntes = { revenue: '', costs: '', staff: '' }
  const abrir = () => {
    const e: Record<number, LinhaAntes> = {}
    meses.forEach((m, i) => { const a = m.antes; e[i + 1] = a ? { revenue: a.receita ? String(a.receita) : '', costs: a.custos ? String(a.custos) : '', staff: a.pessoal ? String(a.pessoal) : '' } : { ...vazia } })
    setEd(e); setNota(null); setErro(null); setAvisos([]); setColado('')
  }
  const por = (k: number, campo: keyof LinhaAntes, v: string) => setEd(cur => ({ ...(cur || {}), [k]: { ...((cur || {})[k] || vazia), [campo]: v } }))
  const preencher = () => {
    const r = lerMesesColados(colado, ano, meses.length), n = Object.keys(r.linhas).length
    // Nada lido e nada para apontar (só texto solto, ou só a linha dos títulos): diz-se na mesma, para o botão não parecer morto.
    setAvisos(n === 0 && r.erros.length === 0 ? ['Não encontrei nenhum mês no que colaste. Cada linha leva o mês, o recebido, os custos e os salários.'] : r.erros)
    if (n) { setEd(cur => ({ ...(cur || {}), ...r.linhas })); setNota(`${n === 1 ? '1 mês preenchido' : `${n} meses preenchidos`}. Confere os valores e carrega em Guardar.`) }
    else setNota(null)
  }
  const guardar = async () => {
    if (!ed) return
    setBusy(true); setErro(null)
    try {
      const months = Object.entries(ed).map(([k, v]) => ({ month: Number(k), revenue: num(v.revenue), costs: num(v.costs), staff: num(v.staff) }))
      await api('/api/v1/ledger/prior-months', { method: 'PUT', body: JSON.stringify({ year: ano, months }) })
      const novo = await api(`/api/v1/ledger/year?year=${ano}`)
      const n = months.filter(m => m.revenue || m.costs || m.staff).length
      onGravado(novo); setEd(null); setColado(''); setAvisos([])
      setNota(n ? `Guardado: ${n === 1 ? '1 mês' : `${n} meses`} de ${ano}.` : `Guardado: ${ano} ficou sem meses de antes da app.`)
    } catch (e: any) { setErro(e?.message || 'Não foi possível guardar. Tenta outra vez.') }
    finally { setBusy(false) }
  }
  const totalGravado = comAntes.reduce((a, m) => a + m.antes.lucro, 0)
  const totalEd = ed ? Object.values(ed).reduce((a, v) => a + num(v.revenue) - num(v.costs) - num(v.staff), 0) : 0
  return (
    <section className="ct-res sa-antes">
      <h2 className="sec-title">Meses de antes da app</h2>
      {!ed && (
        <>
          <p className="hint">{comAntes.length === 0
            ? `Se a oficina já tinha as contas de ${ano} noutro sítio (num Excel, por exemplo), junta aqui o total de cada mês. O ano fica completo sem lançar tudo outra vez.`
            : `${comAntes.length === 1 ? '1 mês' : `${comAntes.length} meses`} de ${ano} ${comAntes.length === 1 ? 'vem' : 'vêm'} do registo de antes da app: ${sinal(totalGravado)} de resultado ao todo.`}</p>
          {nota && <p className="sa-antes-ok" role="status">{nota}</p>}
          <div className="sa-antes-acoes">
            <button type="button" className="btn-ghost sa-antes-abrir" onClick={abrir}>{comAntes.length ? 'Ver ou corrigir' : `Juntar meses de ${ano}`}</button>
            {ano === d.firstYear && <button type="button" className="btn-ghost sa-antes-recuar" onClick={() => onAno(ano - 1)}>Tenho contas de {ano - 1}</button>}
          </div>
        </>
      )}
      {ed && (
        <div className="sa-ed">
          <p className="hint">Para cada mês: o que a oficina recebeu, os custos (sem salários) e os salários, como estão no teu registo. Um mês que fique vazio não conta.</p>
          <details className="sa-colar">
            <summary>Colar de uma folha de cálculo</summary>
            <p className="hint">Uma linha por mês, com quatro colunas: mês, recebido, custos sem salários e salários. Podes copiar as células do Excel e colar aqui.</p>
            <textarea id="sa-colar-txt" rows={6} value={colado} onChange={e => setColado(e.target.value)} aria-label="Linhas copiadas da folha de cálculo"
              placeholder={'Janeiro;150000;90000;40000\nFevereiro;120000;70000;40000'} spellCheck={false} autoCapitalize="off" autoCorrect="off" />
            <button type="button" className="btn-ghost sa-colar-usar" onClick={preencher} disabled={!colado.trim()}>Preencher os meses</button>
            {avisos.length > 0 && <ul className="sa-colar-avisos" role="alert">{avisos.slice(0, 6).map((a, i) => <li key={i}>{a}</li>)}{avisos.length > 6 && <li>E mais {avisos.length - 6} {avisos.length - 6 === 1 ? 'linha' : 'linhas'} por ler.</li>}</ul>}
          </details>
          {nota && <p className="sa-antes-ok" role="status">{nota}</p>}
          {meses.map((m, i) => {
            const k = i + 1, v = ed[k] || vazia, tem = !!(v.revenue || v.costs || v.staff), res = num(v.revenue) - num(v.costs) - num(v.staff)
            return (
              <fieldset key={k} className="sa-ed-mes">
                <legend>{SA_MESES[i]}</legend>
                <div className="sa-ed-campos">
                  <div><label htmlFor={`sa-r-${k}`}>Recebido</label><MoneyInput id={`sa-r-${k}`} value={v.revenue} onChange={x => por(k, 'revenue', x)} /></div>
                  <div><label htmlFor={`sa-c-${k}`}>Custos, sem salários</label><MoneyInput id={`sa-c-${k}`} value={v.costs} onChange={x => por(k, 'costs', x)} /></div>
                  <div><label htmlFor={`sa-s-${k}`}>Salários</label><MoneyInput id={`sa-s-${k}`} value={v.staff} onChange={x => por(k, 'staff', x)} /></div>
                  <div className="sa-ed-res"><span>Resultado</span><strong className={res < 0 ? 'sa-neg' : ''}>{tem ? sinal(res) : '—'}</strong></div>
                </div>
                {m.daApp && tem && <p className="sa-ed-nota">Este mês também tem contas lançadas na app: as duas somam-se.</p>}
              </fieldset>
            )
          })}
          <div className="sa-ed-total"><span>Resultado destes meses</span><strong className={totalEd < 0 ? 'sa-neg' : ''}>{sinal(totalEd)}</strong></div>
          {erro && <div className="banner err" role="alert"><i className="ti ti-alert-circle" aria-hidden="true"></i><span>{erro}</span></div>}
          <div className="sa-ed-acoes">
            <button type="button" className="btn-primary sa-ed-guardar" onClick={guardar} disabled={busy}>{busy ? 'A guardar…' : 'Guardar'}</button>
            <button type="button" className="btn-ghost" onClick={() => { setEd(null); setAvisos([]); setNota(null); setErro(null); setColado('') }} disabled={busy}>Cancelar</button>
          </div>
        </div>
      )}
    </section>
  )
}

// ── CONTAS DO MÊS — só o dono (v113, v114) ───────────────────
// O fecho do mês num ecrã: o dinheiro que entrou e o resultado (só com o que
// foi pago ou recebido no mês), a conta do IVA (só dos lançamentos com o
// visto «IVA incluído»), o resultado por departamento, o que falta confirmar
// com a factura ou o extracto, por onde passou o dinheiro, e o que está
// pendente a receber e a pagar — que não entra nas contas e passa de mês até
// ser saldado.
// «A, B e C»
const listaE = (nomes: string[]) => nomes.length <= 1 ? (nomes[0] || '') : nomes.slice(0, -1).join(', ') + ' e ' + nomes[nomes.length - 1]
const fmtSinal = (v: number) => (v < 0 ? '−' : v > 0 ? '+' : '') + fmtMT(Math.abs(v))
// O dia de hoje no relógio de quem usa (não em UTC): AAAA-MM-DD.
function dataLocal(d: Date = new Date()): string { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const mesNome = (m: string) => { const [y, mm] = m.split('-').map(Number); const t = new Date(y, mm - 1, 1).toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' }); return t.charAt(0).toUpperCase() + t.slice(1) }
const mesSomar = (m: string, n: number) => { const [y, mm] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mm - 1 + n, 1)); return d.toISOString().slice(0, 7) }
const diaCurto = (d: any) => d ? new Date(String(d).slice(0, 10) + 'T12:00:00').toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit' }) : ''

// ── Últimos meses: o que foi nosso e o que ficou (v115) ───────
// Colunas agrupadas, uma escala só. «É nosso» fica em cinzento (contexto) e o lucro líquido na cor
// dele. Cada mês responde ao toque, ao rato e ao teclado; os mesmos números estão na tabela.
function TrendChart({ data }: { data: any[] }) {
  const [sel, setSel] = useState<number | null>(null)
  const [tabela, setTabela] = useState(false)
  // Desenha-se à largura que tem (1 unidade = 1 píxel): as letras ficam do mesmo tamanho no telemóvel e no computador.
  const area = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(328)
  useEffect(() => {
    const el = area.current
    if (!el) return
    const medir = () => setW(Math.max(240, Math.round(el.clientWidth)))
    medir()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(medir); ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const H = 184, mL = 46, mR = 6, mT = 10, mB = 24
  const maxV = Math.max(1, ...data.map(x => Math.max(x.receita, x.lucroLiquido, 0)))
  const minV = Math.min(0, ...data.map(x => x.lucroLiquido))
  const passo = (() => { const bruto = (maxV - minV) / 3; const p = Math.pow(10, Math.floor(Math.log10(bruto))); const m = bruto / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p })()
  const topo = Math.ceil(maxV / passo) * passo
  const fundo = minV < 0 ? Math.max(Math.floor(minV / passo) * passo, minV * 1.25) : 0   // por baixo do zero, só o espaço que o prejuízo pede
  const y = (v: number) => mT + (topo - v) / (topo - fundo) * (H - mT - mB)
  const banda = (W - mL - mR) / data.length
  const bw = Math.max(6, Math.min(20, (banda - 12) / 2))
  const marcas: number[] = []; for (let v = Math.ceil(fundo / passo) * passo; v <= topo + passo / 1000; v += passo) marcas.push(v)
  const curto = (v: number) => Math.abs(v) >= 1e6 ? (v / 1e6).toLocaleString('pt-PT', { maximumFractionDigits: 1 }) + ' M' : Math.abs(v) >= 1e3 ? Math.round(v / 1e3) + ' mil' : String(Math.round(v))
  const mesCurto = (m: string) => new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1).toLocaleDateString('pt-PT', { month: 'short' }).replace('.', '')
  // coluna com a ponta arredondada (4px) e a base direita, a crescer da linha do zero
  const coluna = (x: number, v: number, cls: string) => {
    const y0 = y(0), y1 = y(v), h = Math.abs(y1 - y0)
    if (h < 0.5) return null
    const r = Math.min(4, h, bw / 2), s = v >= 0 ? 1 : -1
    return <path className={cls} d={`M${x},${y0} V${y1 + s * r} Q${x},${y1} ${x + r},${y1} H${x + bw - r} Q${x + bw},${y1} ${x + bw},${y1 + s * r} V${y0} Z`} />
  }
  const sinal = (v: number) => (v < 0 ? '−' : '') + fmtMT(Math.abs(v))
  return (
    <div className="pf-graf">
      <div className="pf-leg" aria-hidden="true">
        <span><i className="pf-sw mudo"></i>É nosso (sem IVA)</span>
        <span><i className="pf-sw v3"></i>Lucro líquido</span>
      </div>
      <div className="pf-graf-area" ref={area} onPointerLeave={() => setSel(null)}>
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="group" aria-label="O que foi nosso e o lucro líquido de cada um dos últimos 6 meses">
          {marcas.map(v => (
            <g key={v}>
              <line x1={mL} x2={W - mR} y1={y(v)} y2={y(v)} className={v === 0 ? 'pf-eixo' : 'pf-grelha'} />
              <text x={mL - 7} y={y(v) + 4} textAnchor="end" className="pf-tick">{curto(v)}</text>
            </g>
          ))}
          {data.map((x, i) => {
            const cx = mL + banda * i + banda / 2
            return (
              <g key={x.month} className={sel === i ? 'sel' : ''}>
                {coluna(cx - bw - 1, x.receita, 'pf-col mudo')}
                {coluna(cx + 1, x.lucroLiquido, 'pf-col v3')}
                <text x={cx} y={H - 7} textAnchor="middle" className="pf-tick">{mesCurto(x.month)}</text>
                <rect x={mL + banda * i} y={mT} width={banda} height={H - mT - mB} className="pf-alvo" tabIndex={0} role="button"
                  aria-label={`${mesNome(x.month)}: é nosso ${sinal(x.receita)}, lucro líquido ${sinal(x.lucroLiquido)}`}
                  onPointerEnter={() => setSel(i)} onFocus={() => setSel(i)} onBlur={() => setSel(null)} onClick={() => setSel(i)} />
              </g>
            )
          })}
        </svg>
        {sel != null && (
          <div className="pf-dica" role="status" style={
            // perto das pontas a etiqueta encosta ao lado do gráfico, para nunca sair do ecrã; a coluna realçada diz de que mês é
            sel < 2 ? { left: mL, transform: 'none' } : sel >= data.length - 2 ? { right: mR, transform: 'none' } : { left: mL + banda * sel + banda / 2 }}>
            <small>{mesNome(data[sel].month)}</small>
            <span><i className="pf-traco mudo"></i><strong>{sinal(data[sel].receita)}</strong> é nosso</span>
            <span><i className="pf-traco v3"></i><strong>{sinal(data[sel].lucroLiquido)}</strong> lucro líquido</span>
          </div>
        )}
      </div>
      <button className="lanc-link pf-tab-btn" aria-expanded={tabela} onClick={() => setTabela(!tabela)}>{tabela ? 'Esconder a tabela' : 'Ver em tabela'}</button>
      {tabela && (
        <table className="pf-tabela">
          <thead><tr><th scope="col">Mês</th><th scope="col">É nosso</th><th scope="col">Lucro líquido</th></tr></thead>
          <tbody>{data.map(x => <tr key={x.month}><th scope="row">{mesNome(x.month)}</th><td>{x.temDados ? sinal(x.receita) : '—'}</td><td>{x.temDados ? sinal(x.lucroLiquido) : '—'}</td></tr>)}</tbody>
        </table>
      )}
    </div>
  )
}

// ── Custos fixos do mês (v115) ───────────────────────────────
// O que a oficina paga todos os meses: lança-se daqui com um toque (o valor pode mudar, como nos
// salários), e o que falta lançar entra na previsão. Em baixo, as contas pagas de uma vez e repartidas pelos meses.
function FixosMes({ d, mes, hoje, onChanged, say, onLancarAnual, onSalarios }: { d: any; mes: string; hoje: string; onChanged: () => Promise<void> | void; say: (k: 'err' | 'ok', t: string) => void; onLancarAnual?: () => void; onSalarios?: () => void }) {
  const mesMais = (ym: string, n: number) => { const [y, m] = ym.split('-').map(Number); const i = y * 12 + (m - 1) + n; return `${Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}` }
  const F = d.fixos || { modelos: [], repartidos: [], contados: 0, porContar: 0, total: 0 }
  const [valores, setValores] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState<any>(null)          // novo custo fixo ou o que está a ser mudado
  const [cats, setCats] = useState<any[]>([])
  const [depts, setDepts] = useState<any[]>([])
  const [ask, setAsk] = useState<any>(null)
  useEffect(() => {
    api('/api/v1/ledger/categories').then(r => setCats((r.categories || []).filter((c: any) => c.flow === 'cost'))).catch(() => {})
    api('/api/v1/ledger/departments').then(r => setDepts(r.departments || [])).catch(() => {})
  }, [])
  const numero = (t: any) => parseFloat(String(t ?? '').replace(',', '.'))   // o MoneyInput devolve o número com ponto decimal
  // o dia do lançamento: hoje, se é o mês que corre; o último dia, se é um mês que já passou
  const mesFuturo = mes > hoje.slice(0, 7)
  const diaLanc = mes === hoje.slice(0, 7) ? hoje : dataLocal(new Date(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0))
  const lancar = async (m: any) => {
    const v = valores[m.id] != null ? numero(valores[m.id]) : m.amount
    if (isNaN(v) || v <= 0) { say('err', `Escreve o valor de ${m.name} neste mês.`); return }
    setBusy(true)
    try {
      await api('/api/v1/ledger', { method: 'POST', body: JSON.stringify({
        entryDate: diaLanc, categoryId: m.categoryId, departmentId: m.departmentId || null, isTransversal: !m.departmentId,
        paymentMethod: m.paymentMethod || 'bank', description: m.name, cost: v, revenue: 0, vatIncluded: !!m.vatIncluded, fixedCostId: m.id }) })
      say('ok', `${m.name} lançado em ${mesNome(mes).toLowerCase()}: ${fmtMT(v)}.`); await onChanged()
    } catch (e: any) { say('err', e?.message || 'Não foi possível lançar.') }
    finally { setBusy(false) }
  }
  const guardar = async () => {
    const v = numero(form.amountTxt)
    if ((form.name || '').trim().length < 2) { say('err', 'Escreve o nome do custo fixo.'); return }
    if (!form.categoryId) { say('err', 'Escolhe a categoria.'); return }
    if (isNaN(v) || v <= 0) { say('err', 'Escreve o valor de um mês.'); return }
    setBusy(true)
    try {
      const body = JSON.stringify({ name: form.name.trim(), categoryId: form.categoryId, departmentId: form.departmentId || null, amount: v, vatIncluded: !!form.vatIncluded })
      await api(form.id ? `/api/v1/ledger/fixed/${form.id}` : '/api/v1/ledger/fixed', { method: form.id ? 'PATCH' : 'POST', body })
      say('ok', form.id ? 'Custo fixo alterado.' : 'Custo fixo criado. Já aparece para lançar neste mês.'); setForm(null); await onChanged()
    } catch (e: any) { say('err', e?.message || 'Não foi possível guardar.') }
    finally { setBusy(false) }
  }
  const parar = async (m: any) => {
    setAsk(null)
    try { await api(`/api/v1/ledger/fixed/${m.id}`, { method: 'PATCH', body: JSON.stringify({ active: false }) }); say('ok', `${m.name} deixou de ser custo fixo. O que já foi lançado fica.`); await onChanged() }
    catch (e: any) { say('err', e?.message || 'Não foi possível parar.') }
  }
  const porLancar = F.modelos.filter((m: any) => !m.lancado)
  // (v123) O pessoal é um custo de todos os meses: o que já conta, a folha fechada por pagar e — enquanto nenhum
  // salário caiu neste mês — a previsão da folha que ainda está em rascunho, com os bónus como estão hoje.
  const P = F.pessoal || { contado: 0, porPagar: 0, previsto: null }
  const pessoalTotal = (Number(P.contado) || 0) + (Number(P.porPagar) || 0) + (Number(P.previsto?.total) || 0)
  return (
    <section className="ct-sec-fixos">
      <div className="pf-fixos-topo">
        <div><span>Custos fixos de {mesNome(mes).toLowerCase()}</span><strong>{fmtMT(F.total)}</strong></div>
        <small>{[F.contados > 0 ? `${fmtMT(F.contados)} já contam` : null, F.porContar > 0 ? `${fmtMT(F.porContar)} por lançar ou pagar` : null].filter(Boolean).join(' · ') || 'Ainda não há custos fixos definidos.'}</small>
      </div>
      <p className="hint" style={{ margin: '8px 0 12px' }}>O que a oficina paga todos os meses. Lança cada um quando o pagares; nos que variam, acerta o valor antes de lançar. Os salários e os bónus vêm da folha. Valores como se pagam (com IVA, se tiverem).</p>

      {pessoalTotal > 0 && (
        <div className="lanc-recent pf-pessoal">
          <div className="lanc-recent-row com-acoes pf-fixo">
            <button className="lanc-recent-main" disabled={!onSalarios} onClick={() => onSalarios?.()}>
              <span className="lanc-recent-desc">Salários e bónus</span>
              <span className="sub">{P.previsto
                ? `Folha de ${mesNome(P.previsto.mes).toLowerCase()}, ainda por lançar · ${P.previsto.pessoas === 1 ? '1 pessoa' : `${P.previsto.pessoas} pessoas`} · como está hoje, com os bónus de hoje`
                : P.porPagar > 0 ? `Folha fechada${P.contado > 0 ? `: ${fmtMT(P.contado)} já pagos, ${fmtMT(P.porPagar)} por pagar` : ', por pagar'}`
                : 'Pagos neste mês'}</span>
            </button>
            <div className="lanc-recent-fim">
              <span className="lanc-recent-val">{fmtMT(pessoalTotal)}</span>
              <span className={`pill ${P.previsto || P.porPagar > 0 ? 'ph-quote' : 'ph-working'}`}>{P.previsto ? 'Previsão' : P.porPagar > 0 ? 'Por pagar' : 'Lançado'}</span>
            </div>
          </div>
        </div>
      )}

      {F.modelos.length > 0 && (
        <div className="lanc-recent">
          {F.modelos.map((m: any) => (
            <div key={m.id} className="lanc-recent-row com-acoes pf-fixo">
              <button className="lanc-recent-main" onClick={() => setForm({ id: m.id, name: m.name, categoryId: m.categoryId, departmentId: m.departmentId || '', amountTxt: String(m.amount), vatIncluded: m.vatIncluded })}>
                <span className="lanc-recent-desc">{m.name}</span>
                <span className="sub">{[m.categoryName, m.department || 'Toda a oficina', `habitual ${fmtMT(m.amount)}`, m.vatIncluded ? 'IVA incluído' : null].filter(Boolean).join(' · ')}</span>
              </button>
              <div className="lanc-recent-fim">
                {m.lancado ? (
                  <>
                    <span className="lanc-recent-val">{fmtMT(m.lancado.valor)}</span>
                    <span className={`pill ${m.lancado.porPagar || m.lancado.porConfirmar ? 'ph-quote' : 'ph-working'}`}>{m.lancado.porPagar ? 'Lançado, por pagar' : m.lancado.porConfirmar ? 'Por confirmar' : 'Lançado'}</span>
                  </>
                ) : mesFuturo ? <span className="pill">Ainda não é o mês</span> : (
                  <>
                    <span className="pf-fixo-valor"><MoneyInput selectOnFocus value={valores[m.id] ?? String(m.amount)} onChange={v => setValores(x => ({ ...x, [m.id]: v }))} /></span>
                    <button className="btn-validar" disabled={busy} onClick={() => lancar(m)}>Lançar</button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {porLancar.length === 0 && F.modelos.length > 0 && <div className="hoje-vazio" style={{ marginTop: 10 }}><i className="ti ti-circle-check" aria-hidden="true"></i> Os custos fixos deste mês estão todos lançados.</div>}

      {!form ? (
        <button className="chip chip-mais" style={{ marginTop: 12 }} onClick={() => setForm({ name: '', categoryId: '', departmentId: '', amountTxt: '', vatIncluded: false })}><i className="ti ti-plus" aria-hidden="true"></i> Novo custo fixo</button>
      ) : (
        <div className="lanc-card pf-fixo-form">
          <h2 className="sec-title">{form.id ? 'Mudar custo fixo' : 'Novo custo fixo'}</h2>
          <label className="fl" htmlFor="fx-nome">Nome</label>
          <input id="fx-nome" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="ex.: Renda, Contabilidade, Salários" />
          <div className="lanc-row2" style={{ marginTop: 10 }}>
            <div><label className="fl" htmlFor="fx-valor">Valor de um mês (MT)</label><MoneyInput id="fx-valor" selectOnFocus value={form.amountTxt} onChange={v => setForm({ ...form, amountTxt: v })} placeholder="0,00" /></div>
            <div><label className="fl" htmlFor="fx-cat">Categoria</label>
              <select id="fx-cat" value={form.categoryId} onChange={e => setForm({ ...form, categoryId: e.target.value })}>
                <option value="">Escolher…</option>
                {cats.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select></div>
          </div>
          <label className="fl" htmlFor="fx-dep" style={{ marginTop: 10 }}>É de</label>
          <select id="fx-dep" value={form.departmentId} onChange={e => setForm({ ...form, departmentId: e.target.value })}>
            <option value="">Toda a oficina</option>
            {depts.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          {d.vatRate > 0 && (
            <label className="chk-inline"><input type="checkbox" checked={!!form.vatIncluded} onChange={e => setForm({ ...form, vatIncluded: e.target.checked })} /> O valor inclui IVA</label>
          )}
          <div className="lanc-acoes">
            <button className="btn-factura" onClick={() => setForm(null)}>Cancelar</button>
            <button className="btn-primary lanc-guardar" disabled={busy} onClick={guardar}>{form.id ? 'Guardar' : 'Criar custo fixo'}</button>
          </div>
          {form.id && <button className="btn-ghost btn-sm lanc-del termo-apagar" onClick={() => setAsk({ text: `Parar o custo fixo «${form.name}»?`, detail: 'Deixa de aparecer para lançar nos meses seguintes. O que já foi lançado não muda.', danger: true, yes: 'Parar', run: () => { const m = form; setForm(null); parar(m) } })}><i className="ti ti-player-stop" aria-hidden="true"></i> Já não se paga</button>}
        </div>
      )}

      <h2 className="sec-title" style={{ marginTop: 26 }}>Contas repartidas pelos meses</h2>
      <p className="hint" style={{ margin: '0 0 10px' }}>Para o que se paga de uma vez e serve vários meses: 3, 6, 12 ou os que forem (licenças, seguros). Lança o pagamento com a data em que foi feito, mesmo que tenha sido há meses: nas contas pesa uma parte em cada mês, e o dinheiro só conta no mês em que saiu.</p>
      {onLancarAnual && <button className="chip chip-mais pf-anual" style={{ marginBottom: 12 }} onClick={onLancarAnual}><i className="ti ti-plus" aria-hidden="true"></i> Lançar conta de vários meses</button>}
      {F.repartidos.length === 0 ? null : (
        <>
          <div className="lanc-recent">
            {F.repartidos.map((r: any) => (
              <div key={r.id} className="lanc-recent-row">
                <div className="lanc-recent-main" style={{ cursor: 'default' }}>
                  <span className="lanc-recent-desc">{r.nome}</span>
                  <span className="sub">{[r.categoria && r.categoria !== r.nome ? r.categoria : null, `${fmtMT(r.total)} por ${r.meses} meses, de ${mesNome(r.desde).toLowerCase()} a ${mesNome(mesMais(r.desde, r.meses - 1)).toLowerCase()}`, r.mesesFaltam > 0 ? (r.mesesFaltam === 1 ? 'falta 1 mês' : `faltam ${r.mesesFaltam} meses`) : 'último mês: a seguir é para renovar'].filter(Boolean).join(' · ')}</span>
                </div>
                <div className="lanc-recent-fim"><span className="lanc-recent-val">{fmtMT(r.porMes)}</span><span className="pill">neste mês</span></div>
              </div>
            ))}
          </div>
          <p className="hint" style={{ marginTop: 8 }}>Valores sem IVA. Já estão dentro dos custos fixos do mês.</p>
        </>
      )}
      <ConfirmBox ask={ask} onYes={() => ask?.run?.()} onNo={() => setAsk(null)} />
    </section>
  )
}

// ── EXPORTAR O MÊS (v130, só o dono) ─────────────────────────
// O resumo das Contas do mês para fora da aplicação: em PDF, para imprimir e arquivar (é o servidor que o faz),
// ou em Excel, para trabalhar os números (as folhas chegam do servidor já arrumadas e escrevem-se aqui).
// Os números são os do ecrã: saem da mesma conta. A aplicação não guarda cópia do que se exporta.
const b64ParaBlob = (b64: string, mime: string): Blob => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type: mime }) }
// o relógio de quem exporta, para o relatório dizer quando foi tirado (o servidor não sabe o fuso da oficina)
const agoraLocal = (): string => { const d = new Date(), p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}` }

// Cada folha traz o título, as colunas (com o tipo de cada uma) e as linhas. Os valores vão como números e as datas
// como datas, para se poderem somar e ordenar no Excel.
async function excelDoRelatorio(rel: any): Promise<Blob> {
  const M: any = await import('xlsx'); const XLSX = M.utils ? M : M.default
  const wb = XLSX.utils.book_new()
  // dia do calendário → número de série do Excel (sem passar por fusos horários)
  const serie = (d: string) => Math.round((Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86400000)
  const cel = (v: any, tipo: string): any => {
    if (v == null || v === '') return null
    if (typeof v === 'number') return tipo === 'pct' ? { t: 'n', v: Number((v / 100).toFixed(5)), z: '0.0%' } : { t: 'n', v, z: tipo === 'int' ? '0' : '#,##0.00' }
    if (tipo === 'data' && /^\d{4}-\d{2}-\d{2}/.test(String(v))) return { t: 'n', v: serie(String(v)), z: 'dd/mm/yyyy' }
    return { t: 's', v: String(v) }
  }
  for (const f of rel.folhas || []) {
    const ws: any = {}; let r = 0
    const poe = (c: number, x: any) => { if (x) ws[XLSX.utils.encode_cell({ r, c })] = x }
    poe(0, { t: 's', v: `${f.titulo} — ${rel.meta.workshop.name}` }); r++
    poe(0, { t: 's', v: `Tirado a ${rel.meta.at} por ${rel.meta.by}. ${rel.meta.aviso}` }); r += 2
    f.cols.forEach((c: any, i: number) => poe(i, { t: 's', v: c.t })); r++
    for (const linha of f.rows || []) { (linha || []).forEach((v: any, i: number) => poe(i, cel(v, f.cols[i]?.tipo || 'texto'))); r++ }
    if (f.total) { f.total.forEach((v: any, i: number) => poe(i, cel(v, f.cols[i]?.tipo || 'texto'))); r++ }
    if (f.notas?.length) { r++; for (const n of f.notas) { poe(0, { t: 's', v: n }); r++ } }
    ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(0, r - 1), c: Math.max(0, f.cols.length - 1) } })
    ws['!cols'] = f.cols.map((c: any) => ({ wch: c.x || 14 }))
    XLSX.utils.book_append_sheet(wb, ws, String(f.nome).slice(0, 31))
  }
  const bytes = XLSX.write(wb, { bookType: 'xlsx', type: 'array', compression: true })
  return new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

// (v130) O ticket médio mês a mês: o mês, uma barra à escala do maior, o valor e os carros que o fizeram.
// Serve as Contas do mês (os seis meses) e a Saúde da empresa (os meses do ano).
function TicketMeses({ meses, este, rotulo }: { meses: { month: string; ticket: number | null; carros: number }[]; este?: string; rotulo: string }) {
  const maior = Math.max(1, ...meses.map(t => t.ticket || 0))
  return (
    <div className="tk-meses" role="table" aria-label={rotulo}>
      {meses.map(t => (
        <div key={t.month} role="row" className={t.month === este ? 'este' : ''}>
          <span role="rowheader" className="tk-m">{mesNome(t.month).split(' ')[0].slice(0, 3)}</span>
          <span role="presentation" className="tk-barra">{t.ticket != null && <i style={{ width: `${Math.max(3, t.ticket / maior * 100)}%` }} />}</span>
          <span role="cell" className="tk-v">{t.ticket != null ? fmtMT(t.ticket) : '—'}</span>
          <span role="cell" className="tk-n">{t.carros ? (t.carros === 1 ? '1 carro' : `${t.carros} carros`) : ''}</span>
        </div>
      ))}
    </div>
  )
}

function ExportarMes({ mes, d, hoje, onClose }: { mes: string; d: any; hoje: string; onClose: () => void }) {
  const [listas, setListas] = useState(true)
  const [aFazer, setAFazer] = useState<'pdf' | 'excel' | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [fich, setFich] = useState<{ nome: string; url: string; file: File; tipo: 'pdf' | 'excel'; paginas?: number } | null>(null)
  const urlRef = useRef<string | null>(null), prontoRef = useRef<HTMLDivElement>(null)
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current) }, [])
  // o ficheiro pronto aparece no fim da janela: num ecrã pequeno, leva-se a vista até ele
  useEffect(() => { if (fich) prontoRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [fich])
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [])
  const pronto = (blob: Blob, nome: string, tipo: 'pdf' | 'excel', paginas?: number) => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    const url = URL.createObjectURL(blob); urlRef.current = url
    setFich({ nome, url, file: new File([blob], nome, { type: blob.type }), tipo, paginas })
  }
  const fazer = async (tipo: 'pdf' | 'excel') => {
    if (aFazer) return
    setAFazer(tipo); setErro(null); setFich(null)
    try {
      const r = await api(`/api/v1/ledger/month/report?month=${mes}&format=${tipo}${tipo === 'pdf' && !listas ? '&lists=0' : ''}&at=${agoraLocal()}`)
      if (tipo === 'pdf') pronto(b64ParaBlob(r.base64, 'application/pdf'), r.filename, 'pdf', r.pages)
      else {
        // os números já chegaram; o que pode falhar aqui é o próprio browser a escrever o ficheiro (a parte da aplicação
        // que escreve Excel carrega-se só nesta altura: se a aplicação aberta for de antes de uma actualização, não a encontra)
        let folha: Blob
        try { folha = await excelDoRelatorio(r) }
        catch { throw Object.assign(new Error('Não foi possível escrever o Excel neste aparelho. Fecha a aplicação, volta a abrir e tenta outra vez; o PDF não depende disto.'), { status: -1 }) }
        pronto(folha, `${r.meta.fileBase}.xlsx`, 'excel')
      }
    } catch (e: any) {
      setErro(e?.status === 404 ? 'O servidor ainda não foi actualizado para este pacote. O relatório fica disponível quando for.'
        : e?.status ? (e.message || 'Não foi possível fazer o relatório.')
        : 'Não foi possível fazer o relatório. Parece não haver ligação à internet: tenta outra vez.')
    } finally { setAFazer(null) }
  }
  const podePartilhar = (() => { try { return !!fich && !!(navigator as any).canShare && (navigator as any).canShare({ files: [fich.file] }) } catch { return false } })()
  const partilhar = async () => { try { await (navigator as any).share({ files: [fich!.file], title: fich!.nome }) } catch { /* fechou sem partilhar */ } }
  const nome = mesNome(mes), n = (d.entries || []).length
  const avisos = [
    mes >= hoje.slice(0, 7) ? `${nome.split(' ')[0]} ainda está a correr: os números mudam até ao fim do mês.` : null,
    d.porConfirmar > 0 ? `${d.porConfirmar === 1 ? 'Há 1 lançamento' : `Há ${d.porConfirmar} lançamentos`} por confirmar neste mês.` : null,
  ].filter(Boolean) as string[]
  return (
    <div className="modal-scrim" onClick={onClose}>
      <div className="modal-card exp-card" role="dialog" aria-modal="true" aria-label={`Exportar ${nome.toLowerCase()}`} onClick={e => e.stopPropagation()}>
        <div className="modal-title">Exportar {nome.toLowerCase()}</div>
        <p className="modal-detail">O resumo do mês, com os mesmos números do ecrã. O ficheiro diz o dia e a hora em que foi tirado.</p>
        {avisos.length > 0 && <div className="exp-avisos" role="note">{avisos.map(a => <p key={a}><i className="ti ti-info-circle" aria-hidden="true"></i>{a}</p>)}<p className="exp-avisos-fim">O relatório sai com este aviso escrito.</p></div>}

        <div className="exp-op">
          <div className="exp-op-txt"><strong>PDF</strong><span>Para imprimir e arquivar.</span></div>
          <button type="button" className={`chk exp-listas ${listas ? 'on' : ''}`} aria-pressed={listas} onClick={() => setListas(!listas)}>
            <span className="chk-box">{listas && <i className="ti ti-check" aria-hidden="true"></i>}</span>
            <span>Juntar as listas atrás: {n === 1 ? 'o lançamento do mês' : `os ${n} lançamentos do mês`}, os custos fixos e o que está por receber e por pagar</span>
          </button>
          <button type="button" className="btn-primary exp-fazer" data-formato="pdf" disabled={!!aFazer} onClick={() => fazer('pdf')}>{aFazer === 'pdf' ? 'A fazer o PDF…' : 'Fazer o PDF'}</button>
        </div>
        <div className="exp-op">
          <div className="exp-op-txt"><strong>Excel</strong><span>Para trabalhar os números ou mandar ao contabilista. Os mesmos valores, com as listas em folhas separadas.</span></div>
          <button type="button" className="btn-ghost exp-fazer" data-formato="excel" disabled={!!aFazer} onClick={() => fazer('excel')}>{aFazer === 'excel' ? 'A fazer o Excel…' : 'Fazer o Excel'}</button>
        </div>

        {erro && <div className="banner err exp-erro" role="alert">{erro}</div>}
        {fich && (
          <div className="exp-pronto" role="status" ref={prontoRef}>
            <i className={`ti ${fich.tipo === 'pdf' ? 'ti-file-type-pdf' : 'ti-file-spreadsheet'}`} aria-hidden="true"></i>
            <div className="exp-pronto-txt"><strong>{fich.nome}</strong><span>{fich.tipo === 'pdf' ? (fich.paginas === 1 ? '1 página' : `${fich.paginas} páginas`) : 'Folha de cálculo'} · pronto</span></div>
            <div className="exp-pronto-acts">
              <a className="btn-primary btn-sm" href={fich.url} download={fich.nome}>Descarregar</a>
              {podePartilhar && <button type="button" className="btn-ghost btn-sm" onClick={partilhar}>Partilhar</button>}
            </div>
          </div>
        )}
        <p className="hint exp-nota">As listas trazem os salários um a um, como no ecrã: atenção a quem entregas o ficheiro. A aplicação não guarda cópia do que exportas.</p>
        <div className="rec-nav" style={{ marginTop: 14 }}><button type="button" className="btn-ghost" onClick={onClose}>Fechar</button></div>
      </div>
    </div>
  )
}

function ContasMes({ onLancar, onLancarAnual, onEdit, onOpenOS, vista0, onVista, onExtractos, onSalarios }: { onLancar: () => void; onLancarAnual?: () => void; onEdit: (e: any) => void; onOpenOS: (id: string) => void; onExtractos?: () => void; onSalarios?: () => void
  vista0?: { mes?: string; aba?: string; vista?: string }; onVista?: (v: { mes: string; aba: string; vista: string }) => void }) {
  // O dia de hoje no relógio de quem vê (não em UTC): o mês muda à meia-noite da oficina.
  const agora = new Date()
  const hoje = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}-${String(agora.getDate()).padStart(2, '0')}`
  const [mes, setMes] = useState(() => /^\d{4}-\d{2}$/.test(vista0?.mes || '') ? vista0!.mes! : hoje.slice(0, 7))
  const [d, setD] = useState<any>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [aba, setAba] = useState<'resumo' | 'confirmar' | 'pendentes' | 'fixos'>(() => (['resumo', 'confirmar', 'pendentes', 'fixos'].includes(vista0?.aba || '') ? vista0!.aba : 'resumo') as any)
  const [vista, setVista] = useState<'confirmar' | 'todos'>(() => vista0?.vista === 'todos' ? 'todos' : 'confirmar')
  useEffect(() => { onVista?.({ mes, aba, vista }) }, [mes, aba, vista])
  const [meio, setMeio] = useState('')                 // '', um meio de pagamento, ou 'semfactura'
  const [saldar, setSaldar] = useState<{ id: string; date: string; method: string } | null>(null)
  const [varios, setVarios] = useState<{ ids: Set<string>; date: string; method: string } | null>(null)   // marcar vários «a pagar» como pagos de uma vez
  const [ask, setAsk] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const [exportar, setExportar] = useState(false)     // (v130) a janela de exportar o mês está aberta
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string; acao?: { rotulo: string; fazer: () => void } } | null>(null)
  // Escolher vários lançamentos para os confirmar ou mudar de data de uma vez. null = não se está a escolher.
  const [sel, setSel] = useState<Set<string> | null>(null)
  const [dataMassa, setDataMassa] = useState<string | null>(null)     // a nova data; null = o campo está fechado
  useEffect(() => { setSel(null); setDataMassa(null); setVarios(null); setSaldar(null) }, [mes, aba, vista])
  const { payees, recarregar: recarregarPayees } = usePayees(aba === 'pendentes')

  const carregar = async () => {
    setErro(null)
    try { setD(await api(`/api/v1/ledger/month?month=${mes}`)) }
    catch (e: any) { setErro(e?.message || 'Não foi possível carregar as contas.') }
  }
  useEffect(() => { setD(null); setSaldar(null); setMeio(''); carregar() }, [mes])

  const confirmar = async (r: any, v: boolean) => {
    try { await api(`/api/v1/ledger/${r.id}/confirm`, { method: 'POST', body: JSON.stringify({ confirmed: v }) }); await carregar() }
    catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não foi possível confirmar.' }) }
  }
  // O visto «IVA incluído», mudado na própria linha (com a factura na mão).
  const mudarIva = async (r: any) => {
    try { await api(`/api/v1/ledger/${r.id}`, { method: 'PATCH', body: JSON.stringify({ vatIncluded: !r.vat_included }) }); await carregar() }
    catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não foi possível mudar o IVA.' }) }
  }
  const aoCimo = () => window.scrollTo({ top: 0, behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  const confirmarVarios = async (ids: string[]) => {
    setAsk(null); setBusy(true)
    try {
      const x = await api('/api/v1/ledger/confirm-many', { method: 'POST', body: JSON.stringify({ ids }) })
      setMsg({ kind: 'ok', text: x.confirmed === 1 ? '1 lançamento confirmado.' : `${x.confirmed} lançamentos confirmados.` }); setSel(null); setDataMassa(null); await carregar(); aoCimo()
    } catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não foi possível confirmar.' }); aoCimo() }
    finally { setBusy(false) }
  }
  // Mudar a data de vários de uma vez (para quando se lançou um mês inteiro com a data de hoje).
  const mudarDatas = async (ids: string[], date: string) => {
    setAsk(null); setBusy(true)
    try {
      const x = await api('/api/v1/ledger/date-many', { method: 'POST', body: JSON.stringify({ ids, date }) })
      const outroMes = date.slice(0, 7) !== mes ? date.slice(0, 7) : ''
      setMsg({ kind: 'ok', text: (x.changed === 1 ? '1 lançamento passou' : `${x.changed} lançamentos passaram`) + ` para ${dataPt(date)}.` + (outroMes ? ` Contam agora nas contas de ${mesNome(outroMes).toLowerCase()}.` : ''),
        ...(outroMes ? { acao: { rotulo: `Ver ${mesNome(outroMes).toLowerCase()}`, fazer: () => { setMsg(null); setMes(outroMes) } } } : {}) })
      setSel(null); setDataMassa(null); await carregar(); aoCimo()
    } catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não foi possível mudar as datas.' }); aoCimo() }
    finally { setBusy(false) }
  }
  const marcarSaldado = async (entra: boolean) => {
    if (!saldar) return
    setBusy(true)
    try {
      await api(`/api/v1/ledger/${saldar.id}/settle`, { method: 'POST', body: JSON.stringify({ date: saldar.date, paymentMethod: saldar.method || null }) })
      setSaldar(null); setMsg({ kind: 'ok', text: `Marcado como ${entra ? 'recebido' : 'pago'}. Entra nas contas de ${mesNome(saldar.date.slice(0, 7)).toLowerCase()}.` }); await carregar()
    } catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não guardou.' }) }
    finally { setBusy(false) }
  }
  // Marcar vários «a pagar» como pagos de uma vez: o mesmo dia e o mesmo meio para todos.
  const pagarVarios = async () => {
    if (!varios || varios.ids.size === 0 || busy) return
    setBusy(true)
    try {
      const r = await api('/api/v1/ledger/settle-many', { method: 'POST', body: JSON.stringify({ ids: [...varios.ids], date: varios.date, paymentMethod: varios.method || null }) })
      const mesPago = mesNome(varios.date.slice(0, 7)).toLowerCase()
      setVarios(null)
      setMsg({ kind: 'ok', text: `${r.settled === 1 ? '1 marcado como pago' : `${r.settled} marcados como pagos`}, ${fmtMT(r.total)}. ${r.settled === 1 ? 'Entra' : 'Entram'} nas contas de ${mesPago}.${r.skipped > 0 ? ` ${r.skipped === 1 ? 'Um já não estava' : `${r.skipped} já não estavam`} por pagar.` : ''}` })
      await carregar(); aoCimo()
    } catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não guardou.' }) }
    finally { setBusy(false) }
  }
  const verFactura = async (id: string) => {
    try { const r = await api(`/api/v1/ledger/${id}/receipt`); if (r.url) window.open(r.url, '_blank') }
    catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não foi possível abrir a factura.' }) }
  }

  // Se o servidor ainda for o da versão anterior (o frontend chegou primeiro), faltam campos: o ecrã abre na mesma.
  const R = d?.results ? { ...d.results, entrou: d.results.entrou ?? d.results.receita } : null
  const I = d?.iva || { cobrado: 0, suportado: 0, saldo: 0, entregue: 0, lancamentos: 0 }
  const deptos: any[] = d?.departamentos || []
  const geral = d?.geral || { receita: 0, custos: 0, lucro: 0 }
  const temIva = !!d && d.vatRate > 0 && !!d.iva
  const S = d?.saude || { fixosMes: 0, margem: null, base: 'mes', pontoEquilibrio: null, cobre: null, previsto: 0 }
  const F = d?.fixos || { modelos: [], repartidos: [], contados: 0, porContar: 0, total: 0 }
  const fixosPorLancar = F.modelos.filter((x: any) => !x.lancado).length
  const mtInteiro = (v: number) => (v < 0 ? '−' : '') + new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 }).format(Math.abs(v)) + ' MT'
  const parte = (v: number) => R && R.receita > 0 ? Math.round(v / R.receita * 100) + '%' : ''
  // comparação com o mês anterior, quando ele tem recebimentos
  const delta = (() => { const t = d?.trend; if (!t || t.length < 2) return null; const ant = t[t.length - 2]; return ant.receita > 0 && R ? Math.round((R.receita - ant.receita) / ant.receita * 100) : null })()
  const emAtraso = (d?.aPagar?.entries || []).filter((r: any) => !!r.due_date && String(r.due_date).slice(0, 10) < hoje).length
  const semSinal = (v: number) => (v < 0 ? '−' : '') + fmtMT(Math.abs(v))
  const semMT = (v: number) => v ? (v < 0 ? '−' : '') + (moneyFromValue(Math.abs(v)) || '0,00') : '—'
  const pct = (t: any) => String(Number(t)).replace('.', ',') + '%'
  // A conta completa por departamento: quando as despesas de toda a oficina se repartem, ou quando há salários e bónus no mês.
  const contaCompleta = !!d?.overheads?.split || deptos.some((x: any) => Math.abs(x.pessoal?.total || 0) > 0.004) || Math.abs(geral.pessoal || 0) > 0.004
  const base: any[] = d ? (vista === 'confirmar' ? d.entries.filter((r: any) => !r.validated) : d.entries) : []
  const meiosNaLista = LANC_METHODS.filter(([k]) => base.some((r: any) => r.payment_method === k))
  const semFactura = base.filter((r: any) => !r.has_receipt).length
  const lista = base.filter((r: any) => !meio || (meio === 'semfactura' ? !r.has_receipt : r.payment_method === meio))
  const porConfirmarVisiveis = lista.filter((r: any) => !r.validated)
  // os escolhidos contam só enquanto estão à vista (mudar o filtro não leva atrás o que deixou de se ver)
  const escolhidos = sel ? lista.filter((r: any) => sel.has(r.id)) : []
  const escolhidosPorConf = escolhidos.filter((r: any) => !r.validated)
  const tocarSel = (id: string) => setSel(s0 => { const n = new Set(s0 || []); if (n.has(id)) n.delete(id); else n.add(id); return n })
  // por omissão, a nova data é o último dia do mês anterior ao que se está a ver: é o caso de quem fecha o mês
  const fimMesAnterior = (() => { const [y, m] = mes.split('-').map(Number); return new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10) })()
  // A pagar, agrupado por quem se deve.
  const grupos: { nome: string; total: number; linhas: any[] }[] = []
  for (const r of (d?.aPagar?.entries || [])) {
    const nome = (r.counterparty || '').trim() || 'Sem fornecedor indicado'
    let g = grupos.find(x => x.nome === nome); if (!g) { g = { nome, total: 0, linhas: [] }; grupos.push(g) }
    g.total += r.cost; g.linhas.push(r)
  }
  grupos.sort((a, b) => b.total - a.total)
  const vencido = (r: any) => !!r.due_date && String(r.due_date).slice(0, 10) < hoje
  const aPagarTodos: any[] = d?.aPagar?.entries || []
  const escolhidosPagar = varios ? aPagarTodos.filter((r: any) => varios.ids.has(r.id)) : []
  const totalEscolhido = escolhidosPagar.reduce((a: number, r: any) => a + r.cost, 0)
  const tocarVarios = (ids: string[], por: boolean) => setVarios(v => { if (!v) return v; const n = new Set(v.ids); for (const i of ids) { if (por) n.add(i); else n.delete(i) } return { ...v, ids: n } })
  // o meio com que se costuma pagar a esta pessoa: o que está nos dados de pagamento; senão, o que o lançamento traz
  const meioDe = (nome: string, linhas: any[]) => payees[chaveNome(nome)]?.method || linhas.find((r: any) => r.payment_method)?.payment_method || 'bank'

  const formSaldar = (r: any, entra: boolean) => saldar?.id === r.id && (
    <div className="ct-saldar">
      <div className="lanc-row2">
        <div><label className="fl" htmlFor={`ct-d-${r.id}`}>{entra ? 'Recebido a' : 'Pago a'}</label>
          <input id={`ct-d-${r.id}`} type="date" max={hoje} value={saldar!.date} onChange={e => setSaldar({ ...saldar!, date: e.target.value })} /></div>
        <div><label className="fl" htmlFor={`ct-m-${r.id}`}>Por onde</label>
          <select id={`ct-m-${r.id}`} value={saldar!.method} onChange={e => setSaldar({ ...saldar!, method: e.target.value })}>
            {LANC_METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select></div>
      </div>
      <div className="wf-nav" style={{ marginTop: 10 }}>
        <button className="btn-ghost btn-sm" onClick={() => setSaldar(null)}>Cancelar</button>
        <button className="btn-primary btn-sm" disabled={busy || !saldar!.date} onClick={() => marcarSaldado(entra)}>{entra ? 'Marcar como recebido' : 'Marcar como pago'}</button>
      </div>
    </div>
  )
  const linhaPendente = (r: any, entra: boolean) => { const aEsc = !!varios && !entra, esc = aEsc && varios!.ids.has(r.id); return (
    <div key={r.id} className="ct-pend">
      <div className={`lanc-recent-row com-acoes ${aEsc ? 'a-escolher' : ''} ${esc ? 'escolhido' : ''}`}>
        <button className="lanc-recent-main" role={aEsc ? 'checkbox' : undefined} aria-checked={aEsc ? esc : undefined} onClick={() => aEsc ? tocarVarios([r.id], !esc) : onEdit(r)}>
          {aEsc && <span className={`ct-visto ${esc ? 'on' : ''}`} aria-hidden="true">{esc && <i className="ti ti-check"></i>}</span>}
          <span className="lanc-recent-desc">{r.description || catNomes(r) || '—'}{r.plate ? ` · ${r.plate}` : ''}</span>
          <span className="sub">
            {[entra ? r.counterparty : null, catNomes(r) && r.description ? catNomes(r) : null, `lançado a ${diaCurto(r.entry_date)}`,
              r.has_receipt ? 'com factura' : 'sem factura', r.vat > 0 ? `inclui ${fmtMT(r.vat)} de IVA` : null,
              r.pending_review ? `por ${r.created_by_name || 'equipa'}` : null].filter(Boolean).join(' · ')}
            {r.due_date && <span className={`ct-ate ${vencido(r) ? 'venc' : ''}`}>{vencido(r) ? ' · devia ter sido até ' : ' · até '}{diaCurto(r.due_date)}</span>}
          </span>
        </button>
        <div className="lanc-recent-fim">
          <span className="lanc-recent-val">{fmtMT(entra ? r.revenue : r.cost)}</span>
          {saldar?.id !== r.id && !aEsc && <button className="btn-validar" onClick={() => setSaldar({ id: r.id, date: hoje, method: entra ? (r.payment_method || 'bank') : meioDe(r.counterparty || '', [r]) })}>{entra ? 'Recebi' : 'Paguei'}</button>}
        </div>
      </div>
      {!aEsc && formSaldar(r, entra)}
    </div>
  ) }

  return (
    <main className="reception contas">
      <div className="page-head">
        <h1>Contas do mês</h1>
        <button className="btn-primary btn-sm" onClick={onLancar}><i className="ti ti-plus" aria-hidden="true"></i> Lançar</button>
      </div>

      <div className="ct-mes-linha">
        <div className="g-mes">
          <button className="btn-ghost btn-sm" onClick={() => setMes(mesSomar(mes, -1))} aria-label="Mês anterior"><i className="ti ti-chevron-left" aria-hidden="true"></i></button>
          <span>{mesNome(mes)}</span>
          <button className="btn-ghost btn-sm" onClick={() => setMes(mesSomar(mes, 1))} disabled={mes >= hoje.slice(0, 7)} aria-label="Mês seguinte"><i className="ti ti-chevron-right" aria-hidden="true"></i></button>
        </div>
        {/* (v130) o resumo deste mês em PDF (para imprimir e arquivar) ou em Excel */}
        <button className="btn-ghost ct-exportar" disabled={!d || (!!d.month && d.month !== mes)} onClick={() => setExportar(true)} aria-label={`Exportar ${mesNome(mes).toLowerCase()}: PDF ou Excel`} title="Exportar este mês: PDF ou Excel">
          <i className="ti ti-file-export" aria-hidden="true"></i><span>Exportar</span>
        </button>
      </div>
      {exportar && d && (!d.month || d.month === mes) && <ExportarMes mes={mes} d={d} hoje={hoje} onClose={() => setExportar(false)} />}

      {msg && <Banner msg={msg} onClose={() => setMsg(null)} />}
      {erro && <div className="banner err" style={{ marginBottom: 12 }}>{erro}</div>}
      {!d && !erro && <p className="empty">A carregar…</p>}
      {d && R && (
        <>
          <div className="ct-abas" role="tablist" aria-label="Partes das contas do mês">
            {([['resumo', 'Resumo', 0], ['confirmar', 'Por confirmar', d.porConfirmar], ['pendentes', 'Pendentes', 0], ['fixos', 'Fixos', fixosPorLancar]] as const).map(([k, l, n]) => (
              <button key={k} role="tab" aria-selected={aba === k} className={aba === k ? 'on' : ''} onClick={() => setAba(k)}>{l}{n > 0 && <span className="tab-n">{n}</span>}</button>
            ))}
          </div>

          {/* ── Resumo: o que é nosso, para onde foi, o que ficou ── */}
          {aba === 'resumo' && (
            <>
              <section className="ct-res pf-heroi">
                <div className="pf-heroi-cab">
                  <span className="pf-rot">É nosso este mês</span>
                  {delta != null && (
                    <span className={`pf-delta ${delta >= 0 ? 'sobe' : 'desce'}`}>
                      <i className={`ti ${delta >= 0 ? 'ti-trending-up' : 'ti-trending-down'}`} aria-hidden="true"></i>
                      {delta >= 0 ? '+' : '−'}{Math.abs(delta)}% face a {mesNome(d.trend[d.trend.length - 2].month).split(' ')[0].toLowerCase()}
                    </span>
                  )}
                </div>
                <strong className="pf-num">{mtInteiro(R.receita)}</strong>
                <p className="pf-sub">
                  {I.cobrado > 0
                    ? <>Entraram {fmtMT(R.entrou)}. Desses, {fmtMT(I.cobrado)} são IVA, que é do Estado.</>
                    : <>É o dinheiro que a oficina recebeu neste mês{temIva ? ' (nenhum recebimento tem IVA marcado)' : ''}.</>}
                </p>
                <p className="pf-fact">Trabalho entregue no mês{temIva ? ', sem IVA' : ''}: <b>{fmtMT(R.facturacaoSemIva ?? R.facturacao)}</b> ({R.carrosEntregues > 0 ? `${R.carrosEntregues === 1 ? '1 carro entregue' : `${R.carrosEntregues} carros entregues`} e outras vendas` : 'nenhum carro entregue, só outras vendas'}; já pago ou ainda por receber).</p>
                {R.receita > 0 && (
                  <div className="pf-seg" role="img" aria-label={`Do que é nosso: custos dos carros ${parte(R.custosCarros)}, despesas da oficina ${parte(R.despesasOficina)}, ${R.lucroLiquido >= 0 ? `fica ${parte(R.lucroLiquido)}` : 'não chegou para as despesas'}`}>
                    {R.custosCarros > 0 && <span className="v1" style={{ flexGrow: R.custosCarros }} />}
                    {R.despesasOficina > 0 && <span className="v2" style={{ flexGrow: R.despesasOficina }} />}
                    {R.lucroLiquido > 0 && <span className="v3" style={{ flexGrow: R.lucroLiquido }} />}
                  </div>
                )}
                <dl className="ct-conta pf-conta">
                  <div><dt><i className="pf-sw v1" aria-hidden="true"></i>Custos dos carros<small>peças e serviços lançados para carros</small></dt><dd>−{fmtMT(R.custosCarros)}<small>{parte(R.custosCarros)}</small></dd></div>
                  <div className="tot"><dt>Lucro dos trabalhos</dt><dd>{semSinal(R.lucro)}<small>{parte(R.lucro)}</small></dd></div>
                  {!(R.pessoal > 0) && <div><dt><i className="pf-sw v2" aria-hidden="true"></i>Despesas da oficina<small>{R.despesasFixas > 0 ? `${fmtMT(R.despesasFixas)} são custos fixos` : 'salários, renda, consumíveis, combustível…'}{R.amortizado > 0 ? `; inclui ${fmtMT(R.amortizado)} de contas repartidas pelos meses` : ''}</small></dt><dd>−{fmtMT(R.despesasOficina)}<small>{parte(R.despesasOficina)}</small></dd></div>}
                  {R.pessoal > 0 && <>
                    <div className="ct-sem-pessoal"><dt><i className="pf-sw v2" aria-hidden="true"></i>Despesas da oficina, sem salários<small>renda, consumíveis, combustível…{R.amortizado > 0 ? `; inclui ${fmtMT(R.amortizado)} de contas repartidas pelos meses` : ''}</small></dt><dd>−{fmtMT(R.despesasOficina - R.pessoal)}<small>{parte(R.despesasOficina - R.pessoal)}</small></dd></div>
                    <div className="tot ct-antes-sal"><dt>Antes dos salários</dt><dd>{semSinal(R.antesSalarios)}<small>{R.antesSalarios >= 0 ? parte(R.antesSalarios) : ''}</small></dd></div>
                    <div className="ct-pessoal"><dt><i className="pf-sw v2" aria-hidden="true"></i>Salários e bónus<small>o que se pagou ao pessoal neste mês</small></dt><dd>−{fmtMT(R.pessoal)}<small>{parte(R.pessoal)}</small></dd></div>
                  </>}
                  <div className={`tot final ${R.lucroLiquido < 0 ? 'neg' : 'pos'}`}><dt><i className="pf-sw v3" aria-hidden="true"></i>{R.lucroLiquido < 0 ? 'Prejuízo do mês' : 'Fica: lucro líquido'}</dt><dd>{semSinal(R.lucroLiquido)}<small>{R.lucroLiquido >= 0 ? parte(R.lucroLiquido) : ''}</small></dd></div>
                </dl>
                <p className="hint">
                  Conta o que foi pago ou recebido neste mês, sem IVA. O que está pendente fica de fora até ser saldado.
                  {R.pagoRepartir > 0 ? ` Pagaste ${fmtMT(R.pagoRepartir)} de contas que se repartem por vários meses: aqui só pesa a parte deste mês.` : ''}
                  {R.internos > 0 ? ` Movimentos internos (${fmtMT(R.internos)}) não contam.` : ''}
                </p>
                {d.equipa.n > 0 && (
                  <div className="banner i" style={{ marginTop: 10 }}>
                    {d.equipa.n === 1 ? '1 lançamento da equipa' : `${d.equipa.n} lançamentos da equipa`} ({fmtMT(d.equipa.valor)}) ainda {d.equipa.n === 1 ? 'não conta: está' : 'não contam: estão'} por confirmar.
                  </div>
                )}
              </section>

              <div className="pf-mosaicos">
                {temIva && (
                  <button className="pf-mos" onClick={() => document.querySelector('.ct-sec-iva')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
                    <span>{I.saldo < 0 ? 'IVA a recuperar' : 'IVA a entregar ao Estado'}</span>
                    <strong>{fmtMT(Math.abs(I.saldo))}</strong>
                    <small>cobrado {fmtMT(I.cobrado)}, compras {fmtMT(I.suportado)}</small>
                  </button>
                )}
                <button className="pf-mos" onClick={() => setAba('fixos')}>
                  <span>Custos fixos do mês</span>
                  <strong>{fmtMT(S.fixosMes)}</strong>
                  <small>{F.porContar > 0 ? `faltam lançar ou pagar ${fmtMT(F.porContar)}` : S.fixosMes > 0 ? 'tudo lançado e pago' : 'nenhum definido'}</small>
                </button>
                <button className="pf-mos" onClick={() => setAba('pendentes')}>
                  <span>A receber</span>
                  <strong>{fmtMT(d.aReceber.total)}</strong>
                  <small>{[d.aReceber.carros.length ? (d.aReceber.carros.length === 1 ? '1 carro' : `${d.aReceber.carros.length} carros`) : null, d.aReceber.outros.length ? (d.aReceber.outros.length === 1 ? '1 venda' : `${d.aReceber.outros.length} vendas`) : null].filter(Boolean).join(' e ') || 'ninguém deve nada'}</small>
                </button>
                <button className="pf-mos" onClick={() => setAba('pendentes')}>
                  <span>A pagar</span>
                  <strong>{fmtMT(d.aPagar.total)}</strong>
                  <small className={emAtraso > 0 ? 'alerta' : ''}>{emAtraso > 0 && <i className="ti ti-alert-triangle" aria-hidden="true"></i>}{emAtraso > 0 ? (emAtraso === 1 ? '1 em atraso' : `${emAtraso} em atraso`) : d.aPagar.entries.length ? 'nada em atraso' : 'a oficina não deve nada'}</small>
                </button>
              </div>

              {/* (v130) Ticket médio: quanto deixa, em média, cada carro entregue. Um servidor de antes do v130 não o manda: o bloco não aparece. */}
              {R.ticketMedio !== undefined && (() => {
                const tr: any[] = d.trend || [], ant = tr.length >= 2 ? tr[tr.length - 2] : null
                const sobe = R.ticketMedio != null && ant?.ticket > 0 ? Math.round((R.ticketMedio - ant.ticket) / ant.ticket * 100) : null
                const nC = (n: number) => (n === 1 ? '1 carro' : `${n} carros`)
                return (
                  <section className="ct-res tk">
                    <div className="pf-heroi-cab">
                      <h2 className="sec-title">Ticket médio</h2>
                      {sobe != null && (
                        <span className={`pf-delta ${sobe >= 0 ? 'sobe' : 'desce'}`}>
                          <i className={`ti ${sobe >= 0 ? 'ti-trending-up' : 'ti-trending-down'}`} aria-hidden="true"></i>
                          {sobe >= 0 ? '+' : '−'}{Math.abs(sobe)}% face a {mesNome(ant.month).split(' ')[0].toLowerCase()}
                        </span>
                      )}
                    </div>
                    <strong className="tk-num">{R.ticketMedio != null ? fmtMT(R.ticketMedio) : '—'}</strong>
                    <p className="pf-sub">
                      {R.ticketMedio != null
                        ? <>É quanto deixou, em média, cada carro entregue neste mês{temIva ? ', sem IVA' : ''}: {fmtMT(R.facturadoCarrosSemIva)} de trabalho em {nC(R.carrosFacturados)}.</>
                        : R.carrosSemValor > 0 ? 'Neste mês só saíram carros sem valor: não há ticket médio.' : 'Neste mês ainda não saiu nenhum carro com valor.'}
                      {R.ticketMedio != null && R.carrosSemValor > 0 && <> {R.carrosSemValor === 1 ? '1 carro saiu sem valor' : `${R.carrosSemValor} carros saíram sem valor`} (uma garantia, por exemplo) e não {R.carrosSemValor === 1 ? 'entra' : 'entram'} na média.</>}
                    </p>
                    {tr.some(t => t.ticket != null) && <TicketMeses meses={tr} este={mes} rotulo="Ticket médio dos últimos seis meses" />}
                    <p className="hint">O trabalho dos carros entregues no mês a dividir pelos carros entregues com valor. Conta pelo orçamento de cada carro, pago ou ainda por receber.</p>
                  </section>
                )
              })()}

              {S.fixosMes > 0 && (
                <section className="pf-saude">
                  <h2 className="sec-title">Para pagar o mês</h2>
                  {S.pontoEquilibrio ? (
                    <>
                      <p className="pf-saude-txt">
                        Os custos fixos deste mês são <strong>{fmtMT(S.fixosMes)}</strong>. Com a margem {S.base === 'media' ? 'dos últimos meses' : 'deste mês'} ({pct(S.margem)}), a oficina precisa de receber <strong>{mtInteiro(S.pontoEquilibrio)}</strong> para os pagar.
                      </p>
                      <div className="pf-metro" role="img" aria-label={`Já entrou ${S.cobre}% do que é preciso para pagar os custos fixos`}><span style={{ width: `${Math.min(100, Math.max(0, S.cobre))}%` }} /></div>
                      <p className="pf-saude-est">
                        {S.cobre >= 100
                          ? <><i className="ti ti-circle-check" aria-hidden="true"></i> Os fixos deste mês estão pagos. O que entrar a partir daqui, tirando o custo de cada trabalho, é lucro.</>
                          : <>Já entraram {mtInteiro(R.receita)}: {S.cobre}% do que é preciso. Faltam {mtInteiro(S.pontoEquilibrio - R.receita)}.</>}
                      </p>
                    </>
                  ) : (
                    <p className="pf-saude-txt">Os custos fixos deste mês são <strong>{fmtMT(S.fixosMes)}</strong>. Ainda não há recebimentos suficientes para calcular a margem e dizer quanto é preciso receber para os pagar.</p>
                  )}
                  {F.porContar > 0 && <p className="hint pf-falta" style={{ margin: '8px 0 0' }}>Faltam lançar ou pagar {fmtMT(F.porContar)} de custos fixos{F.pessoal?.previsto ? ` (${fmtMT(F.pessoal.previsto.total)} são a folha de ${mesNome(F.pessoal.previsto.mes).toLowerCase()}, como está hoje)` : ''}. Com eles, o mês fica em {semSinal(S.previsto)}.</p>}
                </section>
              )}

              {d.trend && d.trend.some((x: any) => x.temDados) && (
                <section className="pf-evol">
                  <h2 className="sec-title">Últimos 6 meses</h2>
                  <TrendChart data={d.trend} />
                </section>
              )}
            </>
          )}

          {/* ── IVA do mês ── */}
          {aba === 'resumo' && temIva && (
            <section className="ct-sec-iva">
              <h2 className="sec-title">IVA do mês</h2>
              <div className="ct-iva-box">
                <dl className="ct-conta">
                  <div><dt>IVA cobrado aos clientes<small>dentro do que entrou</small></dt><dd>{fmtMT(I.cobrado)}</dd></div>
                  <div><dt>IVA das compras<small>dentro do que se pagou; recupera-se</small></dt><dd>−{fmtMT(I.suportado)}</dd></div>
                  <div className="tot ct-iva-saldo"><dt>{I.saldo < 0 ? 'A recuperar do Estado' : 'A entregar ao Estado'}</dt><dd>{fmtMT(Math.abs(I.saldo))}</dd></div>
                  {I.entregue !== 0 && <div><dt>Entregue ao Estado neste mês<small>pagamentos de IVA lançados</small></dt><dd>{fmtMT(I.entregue)}</dd></div>}
                </dl>
                <p className="hint">
                  {I.lancamentos === 0
                    ? 'Nenhum lançamento deste mês tem o visto «IVA incluído». Marca-o nos que tinham IVA: toca em «IVA» na linha do lançamento, em baixo.'
                    : `Só ${I.lancamentos === 1 ? 'entra o lançamento' : `entram os ${I.lancamentos} lançamentos`} com o visto «IVA incluído». Os outros contam por inteiro na receita e nos custos.`}
                  {' '}Quando pagares o IVA, lança-o como movimento interno, na categoria «Entrega de IVA ao Estado», para não contar como despesa.
                  {' '}É uma conta de gestão, pelo dinheiro que entrou e saiu; a declaração oficial faz-se pelas facturas, com o contabilista.
                </p>
              </div>
            </section>
          )}

          {/* ── Por departamento ── */}
          {/* A conta completa de cada departamento (v117): quando a oficina reparte as despesas de toda a oficina, ou há salários e bónus no mês. */}
          {aba === 'resumo' && deptos.length > 1 && contaCompleta && (
            <section className="ct-sec-dept ct-sec-conta">
              <h2 className="sec-title">Por departamento</h2>
              <div className="dc-grelha">
                {deptos.map((x: any) => {
                  const pes = x.pessoal || { proprio: 0, parte: 0, total: 0 }
                  const temPessoal = Math.abs(pes.total) > 0.004
                  const antes = x.antes ?? x.lucro
                  const resultado = x.resultado ?? x.lucro
                  return (
                    <div key={x.id} className="ct-res dc" role="group" aria-label={`Conta de ${x.name}`}>
                      <h3 className="dc-nome">{x.name}{x.desligado && <span className="pill">desligado</span>}</h3>
                      <dl className="ct-conta pf-conta dc-conta">
                        <div><dt>Recebido</dt><dd>{semSinal(x.receita)}</dd></div>
                        {x.custos !== 0 && <div><dt>Custos do departamento</dt><dd>{semSinal(-x.custos)}</dd></div>}
                        {!!x.gerais && <div className="dc-gerais"><dt>Parte das despesas de toda a oficina{x.quota != null && <small>{pct(x.quota)} do total</small>}</dt><dd>{semSinal(-x.gerais)}</dd></div>}
                        {(x.recebe || []).map((r: any) => (
                          <div key={r.from} className="dc-recebe"><dt>Recebe {pct(r.percent)} {r.base === 'revenue' ? 'da receita' : 'do lucro'} de {r.fromName}</dt><dd>+{fmtMT(r.valor)}</dd></div>
                        ))}
                        {x.passa?.valor > 0 && <div className="dc-passa"><dt>Passa {pct(x.passa.percent)} {x.passa.base === 'revenue' ? 'da receita' : 'do lucro'} a {x.passa.toName}</dt><dd>−{fmtMT(x.passa.valor)}</dd></div>}
                        {(temPessoal || x.comissao) && <div className="tot dc-antes"><dt>Antes dos salários</dt><dd>{semSinal(antes)}</dd></div>}
                        {temPessoal && (
                          <div className="dc-pessoal"><dt>Salários e bónus{pes.parte !== 0 && pes.proprio !== 0 && <small>{fmtMT(pes.proprio)} do departamento e {fmtMT(pes.parte)} da parte de toda a oficina</small>}{pes.parte !== 0 && pes.proprio === 0 && <small>parte dos de toda a oficina</small>}</dt><dd>{semSinal(-pes.total)}</dd></div>
                        )}
                        <div className={`tot final ${resultado < 0 ? 'neg' : 'pos'}`}><dt>{resultado < 0 ? 'Prejuízo' : 'Resultado'}</dt><dd>{semSinal(resultado)}</dd></div>
                      </dl>
                      {x.comissao && (
                        <div className="ct-comissao">
                          <span>Comissão de {pct(x.comissao.percent)} · {x.name}
                            <small>{antes > 0 ? `sobre ${fmtMT(antes)}, antes dos salários` : 'sem lucro antes dos salários neste mês'}</small>
                            {d.comissaoSoComSobra && x.comissao.valor > 0 && <small className="ct-comissao-regra">É a calculada: o que se paga depende do que sobra do mês (a conta está na folha de salários).</small>}</span>
                          <strong>{fmtMT(x.comissao.valor)}</strong>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
              {!d.overheads?.split && (geral.receita !== 0 || geral.custos !== 0) && (
                <div className="ct-res dc dc-geral">
                  <h3 className="dc-nome">Toda a oficina<small>despesas gerais, sem repartir</small></h3>
                  <dl className="ct-conta pf-conta dc-conta">
                    {geral.receita !== 0 && <div><dt>Recebido</dt><dd>{semSinal(geral.receita)}</dd></div>}
                    <div><dt>Despesas</dt><dd>{semSinal(-geral.custos)}</dd></div>
                  </dl>
                </div>
              )}
              <div className="dc-total"><span>Lucro líquido<small>a soma dos departamentos</small></span><strong>{semSinal(R.lucroLiquido)}</strong></div>
              <p className="hint" style={{ marginTop: 8 }}>
                {d.overheads?.split
                  ? <>As despesas de toda a oficina ({fmtMT(geral.custos - (geral.pessoal || 0) - geral.receita)}{geral.pessoal ? `, mais ${fmtMT(geral.pessoal)} de salários e bónus` : ''}) estão repartidas {d.overheads.mode === 'custom' ? `assim: ${d.overheads.shares.map((q: any) => `${q.name} ${pct(q.percent)}`).join(', ')}` : d.overheads.shares.length > 1 ? `por igual entre ${listaE(d.overheads.shares.map((q: any) => q.name))}` : `por ${d.overheads.shares[0]?.name || 'um departamento'}`}. </>
                  : 'As despesas de toda a oficina ficam à parte, sem repartir. '}
                «Antes dos salários» tem todos os custos menos os salários e os bónus: é sobre essa linha que se calculam a comissão e o que um departamento passa a outro. Contas pelo dinheiro que entrou e saiu no mês{temIva ? ', sem IVA' : ''}. Muda-se em Definições, em Departamentos.
              </p>
            </section>
          )}
          {aba === 'resumo' && deptos.length > 1 && !contaCompleta && (
            <section className="ct-sec-dept">
              <h2 className="sec-title">Por departamento</h2>
              <div className="ct-meios ct-dept" role="table" aria-label="Receita, custos e lucro por departamento">
                <div className="ct-meios-cab" role="row"><span role="columnheader">Valores em MT{temIva ? ', sem IVA' : ''}</span><span role="columnheader">Receita</span><span role="columnheader">Custos</span><span role="columnheader">Lucro</span></div>
                {deptos.map((x: any) => {
                  const notas = [
                    ...(x.recebe || []).map((r: any) => `Inclui ${pct(r.percent)} ${r.base === 'revenue' ? 'da receita' : 'do lucro'} de ${r.fromName}: +${moneyFromValue(r.valor)}`),
                    ...(x.passa?.valor > 0 ? [`Passa ${pct(x.passa.percent)} ${x.passa.base === 'revenue' ? 'da receita' : 'do lucro'} a ${x.passa.toName}: −${moneyFromValue(x.passa.valor)}`] : []),
                  ]
                  return (
                    <Fragment key={x.id}>
                      <div role="row" className={notas.length ? 'ct-dept-com-nota' : ''}>
                        <span role="cell">{x.name}</span>
                        <span role="cell">{semMT(x.receita)}</span>
                        <span role="cell">{semMT(x.custos)}</span>
                        <span role="cell" className={x.lucro < 0 ? 'cost' : x.lucro > 0 ? 'rev' : ''}>{semMT(x.lucro)}</span>
                      </div>
                      {notas.length > 0 && <div role="row" className="ct-dept-sub"><span role="cell">{notas.join(' · ')}</span></div>}
                    </Fragment>
                  )
                })}
                {(geral.receita !== 0 || geral.custos !== 0) && (
                  <div role="row">
                    <span role="cell">Toda a oficina<small className="ct-dept-nota">despesas gerais</small></span>
                    <span role="cell">{semMT(geral.receita)}</span>
                    <span role="cell">{semMT(geral.custos)}</span>
                    <span role="cell" className={geral.lucro < 0 ? 'cost' : geral.lucro > 0 ? 'rev' : ''}>{semMT(geral.lucro)}</span>
                  </div>
                )}
                <div role="row" className="ct-dept-tot">
                  <span role="cell">Lucro líquido</span><span role="cell"></span><span role="cell"></span>
                  <span role="cell">{semMT(R.lucroLiquido)}</span>
                </div>
              </div>
              {deptos.filter((x: any) => x.comissao).map((x: any) => (
                <div key={x.id} className="ct-comissao">
                  <span>Comissão de {pct(x.comissao.percent)} · {x.name}
                    <small>{x.lucro > 0 ? `sobre o lucro de ${fmtMT(x.lucro)}${(x.recebe || []).length ? ', já com o que recebe de outros departamentos' : ''}` : 'sem lucro neste mês'}</small>
                    {d.comissaoSoComSobra && x.comissao.valor > 0 && <small className="ct-comissao-regra">É a calculada: o que se paga depende do que sobra do mês (a conta está na folha de salários).</small>}</span>
                  <strong>{fmtMT(x.comissao.valor)}</strong>
                </div>
              ))}
              <p className="hint" style={{ marginTop: 6 }}>A receita e os custos directos de cada departamento, pelo dinheiro que entrou e saiu no mês. As despesas de toda a oficina ficam à parte, sem repartir.{deptos.some((x: any) => x.passa?.valor > 0) ? ' O lucro já tem em conta o que um departamento passa a outro.' : ''} As regras mudam-se em Definições, em Departamentos.</p>
            </section>
          )}

          {/* ── Por confirmar ── */}
          {aba === 'confirmar' && <section className="ct-sec-confirmar">
            <div className="parque-head">
              <h2 className="sec-title">{vista === 'confirmar' ? `Por confirmar · ${d.porConfirmar}` : `Lançamentos do mês · ${d.entries.length}`}</h2>
              <div className="seg seg-sm">
                <button className={vista === 'confirmar' ? 'on' : ''} aria-pressed={vista === 'confirmar'} onClick={() => { setVista('confirmar'); setMeio('') }}>Por confirmar</button>
                <button className={vista === 'todos' ? 'on' : ''} aria-pressed={vista === 'todos'} onClick={() => { setVista('todos'); setMeio('') }}>Todos</button>
              </div>
            </div>
            <p className="hint" style={{ margin: '0 0 10px' }}>Confirma cada lançamento quando o conferires com a factura ou com o extracto. Toca num lançamento para o corrigir ou juntar a factura.{onExtractos && <> <button type="button" className="ct-ir-extractos" onClick={onExtractos}>Conferir com o extracto</button></>}</p>
            {base.length > 0 && (meiosNaLista.length > 1 || semFactura > 0) && (
              <div className="chips ct-filtros" role="group" aria-label="Filtrar">
                <button className={`chip ${meio === '' ? 'on' : ''}`} aria-pressed={meio === ''} onClick={() => setMeio('')}>Todos · {base.length}</button>
                {meiosNaLista.map(([k, l]) => (
                  <button key={k} className={`chip ${meio === k ? 'on' : ''}`} aria-pressed={meio === k} onClick={() => setMeio(k)}>{l} · {base.filter((r: any) => r.payment_method === k).length}</button>
                ))}
                {semFactura > 0 && <button className={`chip ${meio === 'semfactura' ? 'on' : ''}`} aria-pressed={meio === 'semfactura'} onClick={() => setMeio('semfactura')}>Sem factura · {semFactura}</button>}
              </div>
            )}
            {lista.length > 0 && !sel && (
              <div className="ct-massa">
                <button className="chip chip-mais" onClick={() => { setSel(new Set()); setDataMassa(null) }}><i className="ti ti-list-check" aria-hidden="true"></i> Escolher vários</button>
                {porConfirmarVisiveis.length > 1 && (
                  <button className="chip chip-mais ct-conf-todos" disabled={busy} onClick={() => setAsk({
                    text: `Confirmar ${porConfirmarVisiveis.length} lançamentos?`,
                    detail: 'Ficam todos como conferidos com as facturas ou com o extracto. Podes desfazer um a um.',
                    yes: 'Confirmar todos', ids: porConfirmarVisiveis.map((r: any) => r.id) })}>
                    <i className="ti ti-checks" aria-hidden="true"></i> Confirmar os {porConfirmarVisiveis.length} à vista
                  </button>
                )}
              </div>
            )}
            {lista.length === 0 ? (
              <div className="hoje-vazio"><i className="ti ti-circle-check" aria-hidden="true"></i> {vista === 'confirmar' ? (d.entries.length ? 'Está tudo confirmado neste mês.' : 'Sem lançamentos neste mês.') : 'Sem lançamentos neste mês.'}</div>
            ) : (
              <div className="lanc-recent">
                {lista.map((r: any) => {
                  const entra = r.revenue > 0
                  return (
                    <div key={r.id} className={`lanc-recent-row com-acoes ${r.counts_in_result === false ? 'neutral' : ''} ${sel ? 'a-escolher' : ''} ${sel?.has(r.id) ? 'escolhido' : ''}`}>
                      <button className="lanc-recent-main" role={sel ? 'checkbox' : undefined} aria-checked={sel ? sel.has(r.id) : undefined} onClick={() => sel ? tocarSel(r.id) : onEdit(r)}>
                        {sel && <span className={`ct-visto ${sel.has(r.id) ? 'on' : ''}`} aria-hidden="true">{sel.has(r.id) && <i className="ti ti-check"></i>}</span>}
                        <span className="lanc-recent-desc">{catNomes(r) || '—'}{r.plate ? ` · ${r.plate}` : ''}{r.source === 'os' && <span className="g-tag">pagamento do carro</span>}{r.source === 'shop' && <span className="g-tag">encomenda da loja</span>}{r.source === 'payroll' && <span className="g-tag g-folha">da folha</span>}{r.source === 'advance' && <span className="g-tag g-folha">adiantamento</span>}{r.statement_line_id && <span className="g-tag g-extracto">no extracto</span>}</span>
                        <span className="sub">{[r.description, r.counterparty, diaCurto(r.acct_date), r.payment_method ? LANC_METHOD_LABEL[r.payment_method] : null,
                          r.has_receipt ? 'com factura' : 'sem factura', r.vat > 0 ? `inclui ${fmtMT(r.vat)} de IVA` : null,
                          r.pending_review ? `lançado por ${r.created_by_name || 'equipa'}, ainda fora das contas` : null].filter(Boolean).join(' · ')}</span>
                      </button>
                      <div className="lanc-recent-fim">
                        <span className={`lanc-recent-val ${r.counts_in_result === false ? 'neu' : entra ? 'rev' : 'cost'}`}>{entra ? '+' : '−'}{fmtMT(entra ? r.revenue : r.cost)}</span>
                        <span className="ct-acoes">
                          {r.has_receipt && <button className="ct-ver" onClick={() => verFactura(r.id)} aria-label="Ver factura" title="Ver factura"><i className="ti ti-file-invoice" aria-hidden="true"></i></button>}
                          {r.counts_in_result !== false && (temIva || r.vat_included) && (
                            <button className={`ct-ivab ${r.vat_included ? 'on' : ''}`} aria-pressed={!!r.vat_included} onClick={() => mudarIva(r)}
                              title={r.vat_included ? 'O valor inclui IVA. Tocar para tirar o visto.' : 'Marcar que o valor inclui IVA'}>
                              {r.vat_included && <i className="ti ti-check" aria-hidden="true"></i>}IVA<span className="sr-only">{r.vat_included ? ' incluído' : ' não incluído'}</span>
                            </button>
                          )}
                          {r.validated
                            ? <button className="ct-conf on" onClick={() => confirmar(r, false)} title="Tocar para desfazer"><i className="ti ti-check" aria-hidden="true"></i> Confirmado</button>
                            : <button className="btn-validar" onClick={() => confirmar(r, true)}>Confirmar</button>}
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
            {lista.length > 0 && sel && (
              <div className="ct-massa-barra" role="group" aria-label="Lançamentos escolhidos">
                <div className="ct-massa-l">
                  <strong aria-live="polite">{escolhidos.length === 0 ? 'Toca nos lançamentos que queres mudar' : escolhidos.length === 1 ? '1 escolhido' : `${escolhidos.length} escolhidos`}</strong>
                  <span className="ct-massa-atalhos">
                    {escolhidos.length < lista.length && <button type="button" className="lanc-ctx-b" onClick={() => setSel(new Set(lista.map((r: any) => r.id)))}>Todos os {lista.length}</button>}
                    {escolhidos.length > 0 && <button type="button" className="lanc-ctx-b" onClick={() => setSel(new Set())}>Nenhum</button>}
                    <button type="button" className="lanc-ctx-b" onClick={() => { setSel(null); setDataMassa(null) }}>Fechar</button>
                  </span>
                </div>
                <div className="ct-massa-l">
                  <button className="btn-validar" disabled={busy || escolhidosPorConf.length === 0} onClick={() => setAsk({
                    text: escolhidosPorConf.length === 1 ? 'Confirmar 1 lançamento?' : `Confirmar ${escolhidosPorConf.length} lançamentos?`,
                    detail: 'Ficam como conferidos com as facturas ou com o extracto. Podes desfazer um a um.',
                    yes: 'Confirmar', ids: escolhidosPorConf.map((r: any) => r.id) })}>
                    <i className="ti ti-checks" aria-hidden="true"></i> Confirmar{escolhidosPorConf.length > 0 ? ` (${escolhidosPorConf.length})` : ''}
                  </button>
                  <button className="btn-validar ct-massa-data-b" aria-expanded={dataMassa !== null} disabled={busy || escolhidos.length === 0} onClick={() => setDataMassa(dataMassa === null ? fimMesAnterior : null)}>
                    <i className="ti ti-calendar" aria-hidden="true"></i> Mudar a data
                  </button>
                </div>
                {dataMassa !== null && escolhidos.length > 0 && (
                  <div className="ct-massa-l ct-massa-data">
                    <label htmlFor="ct-nova-data">Nova data</label>
                    <input id="ct-nova-data" type="date" value={dataMassa} max={hoje} onChange={e => setDataMassa(e.target.value)} />
                    <button className="btn-primary btn-sm" disabled={busy || !/^\d{4}-\d{2}-\d{2}$/.test(dataMassa)} onClick={() => setAsk({
                      text: `Mudar a data de ${escolhidos.length === 1 ? '1 lançamento' : `${escolhidos.length} lançamentos`} para ${dataPt(dataMassa)}?`,
                      detail: dataMassa.slice(0, 7) !== mes
                        ? `Saem das contas de ${mesNome(mes).toLowerCase()} e passam a contar nas de ${mesNome(dataMassa.slice(0, 7)).toLowerCase()}. Os valores não mudam.`
                        : 'Continuam nas contas deste mês. Os valores não mudam.',
                      yes: 'Mudar a data', datas: { ids: escolhidos.map((r: any) => r.id), date: dataMassa } })}>
                      Mudar {escolhidos.length === 1 ? '1 lançamento' : `os ${escolhidos.length}`}
                    </button>
                  </div>
                )}
              </div>
            )}
            {d.anteriores.length > 0 && (
              <button className="ct-antigos" onClick={() => { setVista('confirmar'); setMes(d.anteriores[0].month) }}>
                <i className="ti ti-alert-triangle" aria-hidden="true"></i>
                <span>Ficou por confirmar de meses anteriores: {d.anteriores.map((a: any) => `${mesNome(a.month).toLowerCase()} (${a.n})`).join(', ')}.</span>
                <strong>Ver</strong>
              </button>
            )}
          </section>}

          {/* ── Por onde passou o dinheiro ── */}
          {aba === 'confirmar' && d.meios.length > 0 && (
            <section className="ct-sec-meios">
              <h2 className="sec-title">Por onde passou o dinheiro</h2>
              <div className="ct-meios" role="table" aria-label="Entradas e saídas por meio de pagamento">
                <div className="ct-meios-cab" role="row"><span role="columnheader">Meio</span><span role="columnheader">Entrou</span><span role="columnheader">Saiu</span></div>
                {d.meios.slice().sort((a: any, b: any) => (b.entrou + b.saiu) - (a.entrou + a.saiu)).map((m: any) => (
                  <div key={m.method} role="row">
                    <span role="cell">{LANC_METHOD_LABEL[m.method] || 'Sem meio indicado'}{m.porConfirmar > 0 && <small>{m.porConfirmar} por confirmar</small>}</span>
                    <span role="cell" className="rev">{m.entrou ? fmtMT(m.entrou) : '—'}</span>
                    <span role="cell" className="cost">{m.saiu ? fmtMT(m.saiu) : '—'}</span>
                  </div>
                ))}
              </div>
              <p className="hint" style={{ marginTop: 6 }}>Para conferir com o extracto do banco e com a caixa.</p>
            </section>
          )}

          {/* ── Pendentes ── */}
          {aba === 'pendentes' && <section className="ct-sec-receber">
            <div className="parque-head">
              <h2 className="sec-title">A receber · {fmtMT(d.aReceber.total)}</h2>
            </div>
            {d.aReceber.carros.length === 0 && d.aReceber.outros.length === 0
              ? <div className="hoje-vazio"><i className="ti ti-circle-check" aria-hidden="true"></i> Ninguém deve nada à oficina neste momento.</div>
              : (
                <div className="lanc-recent">
                  {d.aReceber.carros.map((c: any) => (
                    <div key={c.id} className="lanc-recent-row">
                      <button className="lanc-recent-main" onClick={() => onOpenOS(c.id)}>
                        <span className="lanc-recent-desc">{c.plate || c.number}{c.customer ? ` · ${c.customer}` : ''}</span>
                        <span className="sub">{[[c.brand, c.model].filter(Boolean).join(' '), c.status === 'delivered' ? (c.deliveredAt ? `entregue a ${diaCurto(c.deliveredAt)}` : 'entregue') : 'pronto, por levantar', c.unpaidOk ? 'saída sem pagamento autorizada' : null,
                          c.recebido > 0 ? `já recebido ${fmtMT(c.recebido)} de ${fmtMT(c.total)}` : null,
                          c.lancado > 0 ? `mais ${fmtMT(c.lancado)} já lançados por receber (abaixo)` : null].filter(Boolean).join(' · ')}</span>
                      </button>
                      <div className="lanc-recent-fim"><span className="lanc-recent-val">{fmtMT(c.falta)}</span></div>
                    </div>
                  ))}
                  {d.aReceber.outros.map((r: any) => linhaPendente(r, true))}
                </div>
              )}
            {d.aReceber.semRegisto.length > 0 && (
              <div className="ct-semreg">
                <p>{d.aReceber.semRegisto.length === 1 ? 'Há 1 carro fechado' : `Há ${d.aReceber.semRegisto.length} carros fechados`} em massa, sem registo de entrega, com valor por pagar
                  ({fmtMT(d.aReceber.semRegisto.reduce((a: number, c: any) => a + c.falta, 0))}). Não {d.aReceber.semRegisto.length === 1 ? 'conta' : 'contam'} aqui. Se for dívida a sério, abre o carro e regista o pagamento quando ele chegar.</p>
                <div className="chips">
                  {d.aReceber.semRegisto.slice(0, 12).map((c: any) => <button key={c.id} className="chip" onClick={() => onOpenOS(c.id)}>{c.plate || c.number}</button>)}
                </div>
              </div>
            )}
          </section>}

          {aba === 'pendentes' && <section className="ct-sec-pagar">
            <div className="parque-head">
              <h2 className="sec-title">A pagar · {fmtMT(d.aPagar.total)}</h2>
              {!varios && aPagarTodos.length >= 2 && <button className="chip chip-mais ct-varios-abrir" onClick={() => { setSaldar(null); setVarios({ ids: new Set(), date: hoje, method: 'bank' }) }}><i className="ti ti-list-check" aria-hidden="true"></i> Escolher vários</button>}
            </div>
            {grupos.length === 0
              ? <div className="hoje-vazio"><i className="ti ti-circle-check" aria-hidden="true"></i> A oficina não deve nada neste momento.</div>
              : grupos.map(g => {
                const semNome = g.nome === 'Sem fornecedor indicado', idsG = g.linhas.map((r: any) => r.id)
                const todosG = !!varios && idsG.every(i => varios.ids.has(i))
                return (
                  <div key={g.nome} className="ct-grupo">
                    <div className="ct-grupo-cab"><span>{g.nome}</span><strong>{fmtMT(g.total)}</strong></div>
                    {!semNome && <DadosPagamento nome={g.nome} payee={payees[chaveNome(g.nome)]} onChanged={recarregarPayees} say={(k, t) => setMsg({ kind: k, text: t })} />}
                    {!varios && g.linhas.length >= 2 && (
                      <button className="btn-validar ct-pagar-tudo" onClick={() => { setSaldar(null); setVarios({ ids: new Set(idsG), date: hoje, method: meioDe(g.nome, g.linhas) }) }}>
                        <i className="ti ti-checks" aria-hidden="true"></i> Pagar tudo ({g.linhas.length})
                      </button>
                    )}
                    {varios && g.linhas.length >= 2 && <button type="button" className="lanc-ctx-b ct-grupo-todos" onClick={() => tocarVarios(idsG, !todosG)}>{todosG ? `Tirar os ${g.linhas.length}` : `Escolher os ${g.linhas.length}`}</button>}
                    <div className="lanc-recent">{g.linhas.map(r => linhaPendente(r, false))}</div>
                  </div>
                )
              })}
            <p className="hint" style={{ marginTop: 8 }}>Os pendentes não entram nas contas de nenhum mês. Quando marcas «Paguei» ou «Recebi», passam a contar no mês desse dia.</p>
            {varios && (
              <div className="ct-massa-barra ct-varios-barra" role="group" aria-label="Pendentes escolhidos para pagar">
                <div className="ct-massa-l">
                  <strong aria-live="polite">{escolhidosPagar.length === 0 ? 'Toca nos que queres marcar como pagos' : `${escolhidosPagar.length === 1 ? '1 escolhido' : `${escolhidosPagar.length} escolhidos`} · ${fmtMT(totalEscolhido)}`}</strong>
                  <span className="ct-massa-atalhos">
                    {escolhidosPagar.length < aPagarTodos.length && <button type="button" className="lanc-ctx-b" onClick={() => tocarVarios(aPagarTodos.map((r: any) => r.id), true)}>Todos os {aPagarTodos.length}</button>}
                    {escolhidosPagar.length > 0 && <button type="button" className="lanc-ctx-b" onClick={() => tocarVarios(aPagarTodos.map((r: any) => r.id), false)}>Nenhum</button>}
                    <button type="button" className="lanc-ctx-b" onClick={() => setVarios(null)}>Fechar</button>
                  </span>
                </div>
                <div className="lanc-row2 ct-varios-campos">
                  <div><label className="fl" htmlFor="ct-v-dia">Pagos a</label><input id="ct-v-dia" type="date" max={hoje} value={varios.date} onChange={e => setVarios({ ...varios, date: e.target.value })} /></div>
                  <div><label className="fl" htmlFor="ct-v-meio">Por onde</label>
                    <select id="ct-v-meio" value={varios.method} onChange={e => setVarios({ ...varios, method: e.target.value })}>{LANC_METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
                </div>
                <button className="btn-primary ct-varios-ok" disabled={busy || escolhidosPagar.length === 0 || !varios.date || varios.date > hoje} onClick={pagarVarios}>
                  {busy ? 'A guardar…' : escolhidosPagar.length <= 1 ? 'Marcar como pago' : `Marcar os ${escolhidosPagar.length} como pagos`}
                </button>
              </div>
            )}
          </section>}

          {/* ── Custos fixos ── */}
          {aba === 'fixos' && <FixosMes d={d} mes={mes} hoje={hoje} onChanged={carregar} say={(k, t) => setMsg({ kind: k, text: t })} onLancarAnual={onLancarAnual} onSalarios={onSalarios} />}
        </>
      )}
      <ConfirmBox ask={ask} onYes={() => ask?.datas ? mudarDatas(ask.datas.ids, ask.datas.date) : ask?.ids && confirmarVarios(ask.ids)} onNo={() => setAsk(null)} />
    </main>
  )
}

// ── PAINEL DO SUPER-ADMIN — criar e gerir oficinas ───────────
function AdminWorkshops({ onBack }: { onBack: () => void }) {
  const [list, setList] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [criar, setCriar] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string } | null>(null)
  const [f, setF] = useState<any>({ name: '', slug: '', vatRate: '16', brandColor: '#4F46E5', nuit: '', phone: '', ownerName: '', ownerEmail: '', ownerPassword: '' })

  const load = () => { setLoading(true); api('/api/v1/admin/workshops').then(r => setList(r.data || [])).catch(() => {}).finally(() => setLoading(false)) }
  useEffect(load, [])

  const slugify = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

  const submeter = async () => {
    if (!f.name.trim() || !f.slug.trim() || !f.ownerName.trim() || !f.ownerEmail.trim() || f.ownerPassword.length < 6) {
      setMsg({ kind: 'err', text: 'Preenche todos os campos (password com 6+ caracteres).' }); return
    }
    setBusy(true); setMsg(null)
    try {
      await api('/api/v1/admin/workshops', { method: 'POST', body: JSON.stringify({
        name: f.name.trim(), slug: f.slug.trim(), vatRate: parseFloat(f.vatRate) || 16,
        brandColor: f.brandColor, nuit: f.nuit || null, phone: f.phone || null,
        ownerName: f.ownerName.trim(), ownerEmail: f.ownerEmail.trim(), ownerPassword: f.ownerPassword,
      }) })
      setMsg({ kind: 'ok', text: `Oficina "${f.name}" criada. O dono já pode entrar com o email e password.` })
      setCriar(false); setF({ name: '', slug: '', vatRate: '16', brandColor: '#4F46E5', nuit: '', phone: '', ownerName: '', ownerEmail: '', ownerPassword: '' })
      load()
    } catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não foi possível criar a oficina.' }) }
    finally { setBusy(false) }
  }

  return (
    <main className="reception">
      <div className="rec-top" style={{ marginBottom: 16 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Início</button>
        <h2 style={{ margin: 0, fontSize: 20 }}>Oficinas</h2><span />
      </div>

      {msg && <div className={`banner ${msg.kind === 'ok' ? 'ok' : 'err'}`} style={{ marginBottom: 12 }}>{msg.text}</div>}

      {!criar && (
        <button className="btn-primary" style={{ width: '100%', justifyContent: 'center', marginBottom: 16 }} onClick={() => { setCriar(true); setMsg(null) }}>
          <i className="ti ti-plus" aria-hidden="true"></i> Criar oficina nova
        </button>
      )}

      {criar && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="det-section-title" style={{ marginTop: 0 }}>Nova oficina</div>
          <label className="fl">Nome da oficina</label>
          <input value={f.name} onChange={e => setF({ ...f, name: e.target.value, slug: f.slug || slugify(e.target.value) })} placeholder="ex: Auto Reparações Silva" />
          <label className="fl" style={{ marginTop: 10 }}>Endereço no sistema (slug)</label>
          <input value={f.slug} onChange={e => setF({ ...f, slug: slugify(e.target.value) })} placeholder="auto-reparacoes-silva" />
          <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
            <div style={{ flex: 1 }}>
              <label className="fl">IVA (%)</label>
              <input type="number" value={f.vatRate} onChange={e => setF({ ...f, vatRate: e.target.value })} />
            </div>
            <div style={{ flex: 1 }}>
              <label className="fl">Cor da marca</label>
              <input type="color" value={f.brandColor} onChange={e => setF({ ...f, brandColor: e.target.value })} style={{ height: 42, padding: 4 }} />
            </div>
          </div>
          <label className="fl" style={{ marginTop: 10 }}>NUIT (opcional)</label>
          <input value={f.nuit} onChange={e => setF({ ...f, nuit: e.target.value })} placeholder="número de contribuinte" />

          <div className="det-section-title">Dono da oficina</div>
          <label className="fl">Nome</label>
          <input value={f.ownerName} onChange={e => setF({ ...f, ownerName: e.target.value })} placeholder="nome do dono" />
          <label className="fl" style={{ marginTop: 10 }}>Email (para entrar)</label>
          <input type="email" value={f.ownerEmail} onChange={e => setF({ ...f, ownerEmail: e.target.value })} placeholder="dono@oficina.co.mz" />
          <label className="fl" style={{ marginTop: 10 }}>Password inicial</label>
          <input type="text" value={f.ownerPassword} onChange={e => setF({ ...f, ownerPassword: e.target.value })} placeholder="mínimo 6 caracteres — o dono muda depois" />
          <p className="hint" style={{ marginTop: 4 }}>Combina a password com o dono; ele pode alterá-la depois de entrar.</p>

          <div className="wf-nav" style={{ marginTop: 14 }}>
            <button className="btn-ghost" onClick={() => { setCriar(false); setMsg(null) }}>Cancelar</button>
            <button className="btn-primary" disabled={busy} onClick={submeter}>{busy ? 'A criar…' : 'Criar oficina'}</button>
          </div>
        </div>
      )}

      <div className="sec-label" style={{ margin: '4px 4px 8px', fontSize: 11, fontWeight: 700, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '.5px' }}>Oficinas no sistema</div>
      {loading ? <p className="empty">A carregar…</p> : list.length === 0 ? <p className="empty">Ainda não há oficinas.</p> : (
        <div className="prob-list">
          {list.map((w: any) => (
            <div key={w.id} className="card" style={{ marginBottom: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{ flex: 1 }}>
                  <div className="h">{w.name}{!w.active && <span className="stype-off-tag"> inativa</span>}</div>
                  <div className="sub">{w.slug} · {w.users} utilizador{w.users === '1' ? '' : 'es'}{w.owner_name ? ` · ${w.owner_name}` : ''}</div>
                </div>
                <span className="pill i">{w.currency}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </main>
  )
}

// ── Guia de workflow: em que etapa está o carro e qual o próximo passo ──
// Camada de orientação por cima do fluxo existente. Não muda a lógica —
// só torna visível onde o carro está e o que vem a seguir.
const WORKFLOW_STEPS: { key: string; label: string; statuses: string[] }[] = [
  { key: 'entrada', label: 'Entrada', statuses: ['draft', 'reception'] },
  { key: 'diagnostico', label: 'Diagnóstico', statuses: ['awaiting_diagnosis', 'in_diagnosis'] },
  { key: 'autorizacao', label: 'Autorização', statuses: ['diagnosis_review'] },
  { key: 'orcamento', label: 'Orçamento', statuses: ['awaiting_quote', 'quote_sent'] },
  { key: 'aprovacao', label: 'Aprovação', statuses: ['approved'] },
  { key: 'execucao', label: 'Execução', statuses: ['in_progress'] },
  { key: 'qc', label: 'QC de saída', statuses: ['quality_check'] },
  { key: 'entrega', label: 'Entrega', statuses: ['ready', 'delivered'] },
]
const NEXT_STEP_HINT: Record<string, string> = {
  awaiting_diagnosis: 'Próximo passo: o mecânico regista os problemas, serviços a fazer e peças a comprar, e submete para autorização.',
  in_diagnosis: 'Próximo passo: terminar o diagnóstico (problemas, serviços, peças) e submeter para autorização.',
  diagnosis_review: 'Próximo passo: rever o diagnóstico e autorizar (ou devolver).',
  awaiting_quote: 'Próximo passo: a gestão põe o preço ao cliente em cada serviço e monta o orçamento.',
  quote_sent: 'Próximo passo: aguardar a aprovação do cliente ao orçamento.',
  approved: 'Próximo passo: iniciar a execução do trabalho aprovado.',
  in_progress: 'Próximo passo: terminar os serviços; quando tudo estiver feito, iniciar o QC de saída.',
  quality_check: 'Próximo passo: fazer o QC de saída. Nada sai sem o QC aprovado e assinado.',
  ready: 'Próximo passo: receber o pagamento e entregar o carro ao cliente.',
  delivered: 'Ciclo concluído. O carro foi entregue.',
}
function WorkflowGuide({ status }: { status: string }) {
  if (status === 'cancelled') return null
  const currentIdx = WORKFLOW_STEPS.findIndex(s => s.statuses.includes(status))
  const hint = NEXT_STEP_HINT[status]
  return (
    <div className="wfg">
      <div className="wfg-track">
        {WORKFLOW_STEPS.map((s, i) => {
          const state = i < currentIdx ? 'done' : i === currentIdx ? 'now' : 'todo'
          return (
            <div key={s.key} className={`wfg-step ${state}`}>
              <div className="wfg-dot">{state === 'done' ? <i className="ti ti-check" aria-hidden="true"></i> : i + 1}</div>
              <div className="wfg-lbl">{s.label}</div>
            </div>
          )
        })}
      </div>
      {hint && <div className="wfg-hint"><i className="ti ti-arrow-right" aria-hidden="true"></i> {hint}</div>}
    </div>
  )
}

function OrderService({ joId, onBack, myId, isOwner, onOpenEntry }: { joId: string; onBack: () => void; myId: string; isOwner: boolean; onOpenEntry?: (id: string) => void }) {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [starting, setStarting] = useState(false)
  const [newProblem, setNewProblem] = useState('')
  const [notes, setNotes] = useState('')
  const [showAuth, setShowAuth] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [rejectNote, setRejectNote] = useState('')
  const [photoView, setPhotoView] = useState<string | null>(null)
  const [tab, setTab] = useState<string | null>(null)
  const [menu, setMenu] = useState(false)
  const [pagInfo, setPagInfo] = useState<any>(null)   // o pagamento deste carro, como o painel da entrega o vê
  const [mudarFase, setMudarFase] = useState(false)   // o dono a passar o carro para outra fase (v123)
  const canDo = useSession(s => s.can)
  const podeGerirOS = canDo('os:manage'), podeQC = canDo('qc:approve'), podePagar = canDo('payment:register')
  const podePreco = useSession(s => s.can)('pricing:manage')

  const [loadError, setLoadError] = useState<string | null>(null)
  const load = () => {
    setLoading(true); setLoadError(null)
    api(`/api/v1/os/${joId}`).then(r => {
      if (r.error) { setLoadError(r.error); return }
      setData(r)
      if (r.jo?.diagnosis_notes) setNotes(r.jo.diagnosis_notes)
    }).catch((e: any) => setLoadError(e?.message || 'Erro de ligação')).finally(() => setLoading(false))
  }
  // (v129) as idas deste carro a fornecedores. Um servidor de antes do v129 não tem a rota: o bloco não aparece.
  const [fora, setFora] = useState<any>(null)
  const [foraModo, setForaModo] = useState<string | null>(null)
  const loadFora = () => api(`/api/v1/os/${joId}/handovers`).then(r => { setFora(r); return r }).catch(() => { setFora(null); return null })
  useEffect(() => { load(); setFora(null); setForaModo(null); loadFora() }, [joId])

  const startOS = async () => {
    setStarting(true)
    try { await api(`/api/v1/os/start/${joId}`, { method: 'POST' }); load() }
    catch (e: any) { say('err', e?.message || 'Não foi possível iniciar a OS.') }
    finally { setStarting(false) }
  }

  // (v123) Atalhos do dono. As travas do fluxo existem para a equipa; quem manda na oficina passa por cima
  // delas quando entender, e fica registado que foi ele.
  const saltarDiag = () => setAsk({
    text: 'Saltar o diagnóstico deste carro?',
    detail: 'Segue para o orçamento sem scan, sem causas e sem autorização. As queixas ficam como estão, à vista no separador do diagnóstico. Fica registado que foste tu.',
    yes: 'Saltar o diagnóstico',
    run: async () => {
      try { await api(`/api/v1/os/${joId}/skip-diagnosis`, { method: 'POST', body: '{}' }); await load(); setTab('orc'); say('ok', 'Diagnóstico saltado. O carro está no orçamento.') }
      catch (e: any) { say('err', e?.message || 'Não foi possível saltar o diagnóstico.') }
    },
  })
  const FASES_DONO: { st: string; l: string; d: string }[] = [
    { st: 'awaiting_diagnosis', l: 'Diagnóstico', d: 'Volta a diagnosticar: as queixas e as causas ficam editáveis.' },
    { st: 'awaiting_quote', l: 'Orçamento', d: 'Por preparar e enviar ao cliente.' },
    { st: 'approved', l: 'Trabalho', d: 'Como se o cliente já tivesse aprovado.' },
    { st: 'quality_check', l: 'Entrega', d: 'Falta o controlo de qualidade de saída e o pagamento.' },
  ]
  const passarParaFase = async (f: { st: string; l: string }) => {
    setMudarFase(false)
    try {
      const r = await api(`/api/v1/receptions/${joId}/status`, { method: 'POST', body: JSON.stringify({ status: f.st }) })
      setTab(null); await load(); say('ok', `Carro passado para «${f.l}».${r?.qcReopened ? ' O QC que tinha deixou de contar: aprova-se de novo na entrega.' : ''}`)
    }
    catch (e: any) { say('err', e?.message || 'Não foi possível mudar de fase.') }
  }

  const jo = data?.jo
  const problems = data?.problems || []
  const isDiag = jo?.status === 'in_diagnosis'
  // Resumo do progresso dos serviços — informa a fase do carro sem a
  // controlar. Só conta o que não foi dispensado ("não feito").
  const svcs = (data?.services || []).filter((s: any) => s.status !== 'not_done')
  const svcDone = svcs.filter((s: any) => s.status === 'done').length
  const svcWaiting = svcs.filter((s: any) => ['awaiting_part', 'awaiting_approval', 'on_hold'].includes(s.status)).length
  const todosProntos = svcs.length > 0 && svcDone === svcs.length
  const jaMarcadoPronto = ['ready', 'delivered'].includes(jo?.status)
  const [acting, setActing] = useState(false)      // trava toques repetidos em 3G
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string } | null>(null)
  const [ask, setAsk] = useState<{ text: string; detail?: string; danger?: boolean; yes?: string; needsReason?: boolean; reasonPlaceholder?: string; run: (reason?: string) => void } | null>(null)
  const msgRelogio = useRef<any>(null)
  // cada mensagem tem o seu tempo: o relógio da anterior não pode apagar a que veio depois
  const say = (kind: 'err' | 'ok', text: string) => {
    if (msgRelogio.current) clearTimeout(msgRelogio.current)
    setMsg({ kind, text }); msgRelogio.current = kind === 'ok' ? setTimeout(() => setMsg(null), 4000) : null
  }
  useEffect(() => () => { if (msgRelogio.current) clearTimeout(msgRelogio.current) }, [])
  const isReview = jo?.status === 'diagnosis_review'
  const authOn = data?.diagAuthorizationOn
  const iSubmitted = jo?.diag_submitted_by === myId

  const errorScreen = (msg: string) => (
    <main className="reception">
      <div className="rec-top" style={{ marginBottom: 16 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Voltar</button>
        <h2 style={{ margin: 0, fontSize: 18 }}>Carro</h2><span />
      </div>
      <p className="empty">{msg}</p>
      <button className="btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 8 }} onClick={load}>
        <i className="ti ti-refresh" aria-hidden="true"></i> Tentar de novo
      </button>
    </main>
  )

  // não iniciada ainda
  // Só mostra «A carregar…» na primeira vez. Depois actualiza por trás, sem
  // apagar o ecrã (os painéis abertos e o que se está a escrever mantêm-se).
  if (loading && !data) return <main className="reception"><p className="empty">A carregar…</p></main>
  if (loadError && !data) return errorScreen(`Não foi possível carregar: ${loadError}`)
  if (!jo) return errorScreen('Não foi possível carregar a Ordem de Serviço.')

  if (!jo.os_opened_at) {
    return (
      <main className="reception">
        <div className="rec-top" style={{ marginBottom: 16 }}>
          <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Voltar</button>
          <h2 style={{ margin: 0, fontSize: 18 }}>{jo.plate || jo.number}</h2><span />
        </div>
        <Banner msg={msg} onClose={() => setMsg(null)} />
        <ConfirmBox ask={ask} onNo={() => setAsk(null)} onYes={(reason?: string) => { const r = ask?.run; setAsk(null); r?.(reason) }} />
        <div className="os-start-card">
          <div className="os-start-ic"><i className={`ti ${data.directo ? 'ti-arrow-big-right-lines' : 'ti-tools'}`} aria-hidden="true"></i></div>
          <h2>{data.directo ? 'Este carro vem para um serviço directo' : 'Começar o trabalho neste carro'}</h2>
          <p>{data.directo
            ? `${[jo.brand, jo.model].filter(Boolean).join(' ')} · ${jo.plate}. Não passa pelo diagnóstico: ao começar, vai direito ao orçamento.`
            : `Ao iniciar, começa o registo do trabalho neste carro (${jo.brand} ${jo.model} · ${jo.plate}). As queixas do cliente entram automaticamente na lista de problemas para diagnóstico.`}</p>
          <button className="btn-primary" style={{ justifyContent: 'center' }} disabled={starting} onClick={startOS}>
            {starting ? 'A iniciar…' : data.directo ? 'Começar' : 'Começar o diagnóstico'}
          </button>
          {podePreco && !data.directo && <button className="btn-ghost os-saltar" style={{ justifyContent: 'center', marginTop: 8 }} onClick={saltarDiag}>Saltar o diagnóstico</button>}
        </div>
        {/* O scan pode fazer-se logo à chegada, antes de alguém começar o diagnóstico */}
        <div style={{ maxWidth: 520, margin: '16px auto 0' }}><ScanBox joId={joId} onChanged={load} /></div>
      </main>
    )
  }

  const addProblem = async () => {
    if (newProblem.trim().length < 2 || acting) return
    setActing(true)
    setMsg(null)
    try { await api(`/api/v1/os/${joId}/problems`, { method: 'POST', body: JSON.stringify({ description: newProblem, origin: 'team' }) }); setNewProblem(''); await load() }
    catch (e: any) { say('err', e?.message || 'Não foi possível adicionar o problema. Verifica a ligação e tenta outra vez.') }
    finally { setActing(false) }
  }
  const updateProblem = async (pid: string, fields: any) => {
    try { await api(`/api/v1/os/problems/${pid}`, { method: 'POST', body: JSON.stringify(fields) }); load() }
    catch (e: any) { say('err', e?.message || 'Não foi possível guardar a alteração.') }
  }
  const toService = async (p: any) => {
    if (acting) return
    setActing(true)
    try {
      await api(`/api/v1/os/problems/${p.id}/to-service`, { method: 'POST', body: JSON.stringify({}) })
      say('ok', 'Passou para a lista de serviços a fazer.')
      await load()
    } catch (e: any) { say('err', e?.message || 'Não foi possível criar o serviço.') }
    finally { setActing(false) }
  }
  const dismissProblem = (pid: string) => {
    setAsk({
      text: 'Porque é que não se faz?', danger: false, yes: 'Dispensar',
      needsReason: true, reasonPlaceholder: 'ex: cliente não quer / não é necessário / adiado',
      run: async (reason?: string) => {
        setActing(true)
        try { await api(`/api/v1/os/problems/${pid}/dismiss`, { method: 'POST', body: JSON.stringify({ reason }) }); await load() }
        catch (e: any) { say('err', e?.message || 'Não foi possível dispensar.') }
        finally { setActing(false) }
      },
    })
  }
  const reopenProblem = async (pid: string) => {
    try { await api(`/api/v1/os/problems/${pid}/reopen`, { method: 'POST' }); await load() }
    catch (e: any) { say('err', e?.message || 'Não foi possível reabrir.') }
  }
  const deleteProblem = (pid: string) => {
    if (acting) return
    setAsk({
      text: 'Apagar este problema?', danger: true, yes: 'Apagar',
      run: async () => {
        setActing(true)
        try { await api(`/api/v1/os/problems/${pid}`, { method: 'DELETE' }); await load() }
        catch (e: any) { say('err', e?.message || 'Não foi possível apagar.') }
        finally { setActing(false) }
      },
    })
  }
  const addPhoto = async (pid: string) => {
    const input = document.createElement('input')
    input.type = 'file'; input.accept = 'image/*'; (input as any).capture = 'environment'
    input.onchange = async () => {
      const f = input.files?.[0]; if (!f) return
      const ext = (f.name.split('.').pop() || 'jpg')
      try {
        const r = await api(`/api/v1/os/problems/${pid}/photo-url`, { method: 'POST', body: JSON.stringify({ ext }) })
        await fetch(r.uploadUrl, { method: 'PUT', body: f, headers: { 'Content-Type': f.type } })
        load()
      } catch (e: any) { say('err', e?.message || 'Não foi possível anexar a foto.') }
    }
    input.click()
  }
  // Porta de sentido único: tranca a lista de problemas e passa a depender
  // de outra pessoa. Não pode ir a um toque distraído — daí a confirmação.
  const submitDiagnosis = () => {
    if (acting) return
    setAsk({
      text: problems.length === 0 ? 'Concluir o diagnóstico sem queixas?' : `Submeter o diagnóstico de ${problems.length} problema${problems.length > 1 ? 's' : ''}?`,
      detail: authOn && !podePreco
        ? 'A lista fica trancada à espera de autorização. Se te enganares, podes retirar a submissão enquanto ninguém a autorizar.'
        : 'O diagnóstico fica concluído e a OS segue para orçamento.',
      yes: authOn && !podePreco ? 'Submeter' : 'Concluir',
      run: async () => {
        setActing(true); setMsg(null)
        try {
          const r = await api(`/api/v1/os/${joId}/submit-diagnosis`, { method: 'POST', body: JSON.stringify({ notes: notes || undefined }) })
          say('ok', r.status === 'diagnosis_review' ? 'Diagnóstico submetido para autorização.' : 'Diagnóstico concluído. OS pronta para orçamento.')
          await load()
        } catch (e: any) { say('err', e?.message || 'Não foi possível submeter. Verifica a ligação e tenta outra vez.') }
        finally { setActing(false) }
      },
    })
  }

  // Retirar a submissão — a saída para quem submeteu por engano.
  const withdrawDiagnosis = () => {
    if (acting) return
    setAsk({
      text: 'Retirar a submissão?',
      detail: 'O diagnóstico volta a ficar editável para corrigires. Depois submetes outra vez.',
      yes: 'Retirar',
      run: async () => {
        setActing(true)
        try { await api(`/api/v1/os/${joId}/withdraw-diagnosis`, { method: 'POST' }); await load(); say('ok', 'Submissão retirada. Podes corrigir e submeter outra vez.') }
        catch (e: any) { say('err', e?.message || 'Não foi possível retirar.') }
        finally { setActing(false) }
      },
    })
  }
  const authorize = async () => {
    try { await api(`/api/v1/os/${joId}/authorize-diagnosis`, { method: 'POST', body: JSON.stringify({ approve: true }) }); setShowAuth(false); load(); say('ok', 'Diagnóstico autorizado.') }
    catch (e: any) { say('err', e?.message || 'Não foi possível autorizar.') }
  }
  const reject = async () => {
    if (!rejectNote.trim()) return
    try { await api(`/api/v1/os/${joId}/authorize-diagnosis`, { method: 'POST', body: JSON.stringify({ approve: false, note: rejectNote }) }); setRejecting(false); setRejectNote(''); load(); say('ok', 'Diagnóstico recusado e devolvido.') }
    catch (e: any) { say('err', e?.message || 'Não foi possível recusar.') }
  }

  // ── Ecrã do carro (v106): cabeçalho com a fase, separadores e o
  //    próximo passo sempre fixo em baixo. A lógica é a mesma — só
  //    mudou onde cada coisa está.
  const FASES6 = [
    { l: 'Entrada', st: ['draft', 'reception'] },
    { l: 'Diagnóstico', st: ['awaiting_diagnosis', 'in_diagnosis', 'diagnosis_review'] },
    { l: 'Orçamento', st: ['awaiting_quote', 'quote_sent'] },
    { l: 'Trabalho', st: ['approved', 'in_progress'] },
    { l: 'Controlo de qualidade', st: ['quality_check'] },
    { l: 'Entrega', st: ['ready', 'delivered'] },
  ]
  const qcOk = jo.qc_status === 'approved'
  const faltaQC = jo.status === 'quality_check' || (jo.status === 'ready' && !qcOk)
  const faseIdx = faltaQC ? 4 : Math.max(0, FASES6.findIndex(x => x.st.includes(jo.status)))
  const entregue = jo.status === 'delivered'
  // (v127) Com o orçamento nas mãos do cliente, ou com o carro fechado, as peças não se mexem (o servidor recusa pelo mesmo motivo).
  const pecasFechadas = jo.status === 'quote_sent' ? 'O orçamento está com o cliente: as peças não se mexem até ele responder.'
    : jo.status === 'delivered' ? 'O carro já foi entregue: as peças já não se mexem.' : jo.status === 'cancelled' ? 'O carro foi arquivado.' : null
  const naEntrega = ['ready', 'quality_check', 'delivered'].includes(jo.status)
  // O carro já cá esteve: ainda dentro da garantia da última entrega, ou terminada há menos de um ano
  // (para lá disso já não ajuda ninguém). Vê-se no dia em que voltou, com os km com que entrou.
  const garAnt = (() => {
    const v = data?.visitaAnterior
    if (!v || entregue || jo.status === 'cancelled') return null
    const e = garantiaEstado(v.warranty_until, v.warranty_km_until, jo.received_at || jo.created_at, jo.km_entry)
    if (!e) return null
    const haUmAno = Date.now() - new Date(v.delivered_at).getTime() > 365 * 86400000
    return !e.activa && haUmAno ? null : e
  })()
  const temOrc = podePreco || podeGerirOS
  const abaInicial = faseIdx <= 1 ? 'diag' : naEntrega ? 'entrega' : (faseIdx === 2 && temOrc) ? 'orc' : 'trabalho'
  const aba = tab || abaInicial
  const ligadas = new Set<string>((data?.causes || []).flatMap((c: any) => c.problemIds || []))
  const semCausaN = problems.filter((p: any) => p.status !== 'converted' && p.status !== 'dismissed' && p.kind !== 'request' && !p.no_cause_reason && !ligadas.has(p.id)).length
  const porDecidir = isDiag ? semCausaN : 0
  const ABAS: [string, string, string?][] = [
    ['diag', 'Diagnóstico', porDecidir > 0 ? String(porDecidir) : undefined],
    ['trabalho', 'Trabalho', svcs.length > 0 ? `${svcDone}/${svcs.length}` : undefined],
    ...(temOrc ? [['orc', 'Orçamento'] as [string, string]] : []),
    ['entrega', 'Entrega'],
  ]      // v124: o carro é só trabalho. Os gastos e os recebimentos lançam-se no Lançar (escolhendo «Um carro»).
  const iniciarQC = () => {
    const run = async () => {
      try { const r = await api(`/api/v1/os/${jo.id}/start-qc`, { method: 'POST' }); await load(); setTab('entrega'); say('ok', r?.qcReopened ? 'Controlo de qualidade iniciado. O QC anterior deixou de contar: aprova-se de novo.' : 'Controlo de qualidade iniciado.') }
      catch (e: any) { say('err', e?.message || 'Não foi possível iniciar o QC.') }
    }
    if (todosProntos) return run()
    setAsk({ text: `Este carro está em "${STATUS_LABEL[jo.status] || jo.status}". Iniciar o controlo de qualidade de saída na mesma?`,
      detail: svcs.length > svcDone ? `Ainda há ${svcs.length - svcDone} ${svcs.length - svcDone === 1 ? 'serviço por concluir' : 'serviços por concluir'}.` : undefined,
      yes: 'Iniciar QC', run })
  }
  const finalizar = () => setAsk({
    text: `Marcar ${jo.number} como finalizada/entregue?`,
    detail: 'Atalho para fechar carros já tratados. Ignora o controlo de qualidade — usar só em testes.',
    yes: 'Finalizar', danger: true,
    run: async () => {
      try { await api(`/api/v1/receptions/${joId}/status`, { method: 'POST', body: JSON.stringify({ status: 'delivered', force: true }) }); load() }
      catch (e: any) { say('err', e?.message || 'Não foi possível finalizar.') }
    },
  })

  // O PRÓXIMO PASSO — uma frase e, se for a vez de quem está a ver, um botão.
  let passo: { txt: string; btn?: string; run?: () => void; fraco?: boolean; alt?: { btn: string; run: () => void } } | null = null
  const faltaScan = (data?.scanRequired ?? true) && jo.scan_status === 'pending'
  if (isDiag && faltaScan) passo = { txt: 'Falta o diagnóstico electrónico (scan): junta o relatório da máquina.', btn: aba === 'diag' ? undefined : 'Ir ao diagnóstico', run: () => setTab('diag') }
  else if (isDiag && problems.length > 0 && semCausaN > 0) passo = { txt: semCausaN === 1 ? 'Há 1 queixa ainda sem causa.' : `Há ${semCausaN} queixas ainda sem causa.`, btn: aba === 'diag' ? undefined : 'Ir ao diagnóstico', run: () => setTab('diag') }
  // (v123) um carro sem queixas também se fecha: veio para um serviço pedido e a equipa não encontrou mais nada
  else if (isDiag) passo = problems.length === 0 && svcs.length === 0
    ? { txt: 'Regista as queixas e o que se observou no carro.', btn: aba === 'diag' ? undefined : 'Ir ao diagnóstico', run: () => setTab('diag') }
    : { txt: problems.some((p: any) => p.kind !== 'request') ? 'Todas as queixas têm causa. Quando estiver completo, submete.' : 'Sem queixas por diagnosticar. Se não há mais nada a registar, conclui.',
        btn: authOn && !podePreco ? 'Submeter diagnóstico' : 'Concluir diagnóstico', run: submitDiagnosis }
  else if (isReview) passo = iSubmitted && !podePreco
    ? { txt: 'Submetido. À espera de autorização.', btn: 'Retirar submissão', run: withdrawDiagnosis, fraco: true }
    : podeGerirOS
      ? { txt: `Diagnóstico de ${jo.diag_submitted_by_name || 'um colega'} à espera da tua autorização.`, btn: aba === 'diag' ? undefined : 'Rever e autorizar', run: () => setTab('diag') }
      : { txt: 'Diagnóstico à espera de autorização da gestão.' }
  else if (jo.status === 'awaiting_quote') passo = podePreco
    ? { txt: 'Falta preparar o orçamento e enviá-lo ao cliente.', btn: aba === 'orc' ? undefined : 'Preparar orçamento', run: () => setTab('orc') }
    : { txt: 'O orçamento está a ser preparado pelo dono.' }
  else if (jo.status === 'quote_sent') passo = { txt: 'Orçamento enviado. À espera da resposta do cliente.', ...(temOrc && aba !== 'orc' ? { btn: 'Registar resposta', run: () => setTab('orc') } : {}) }
  else if (['approved', 'in_progress'].includes(jo.status)) passo = {
    txt: svcs.length === 0 ? 'Ainda não há serviços neste carro.' : todosProntos ? 'Todos os serviços estão feitos.' : `${svcDone} de ${svcs.length} serviços feitos${svcWaiting > 0 ? ` · ${svcWaiting} à espera` : ''}.`,
    ...(podeQC ? { btn: 'Iniciar QC de saída', run: iniciarQC, fraco: !todosProntos } : {}) }
  else if (['quality_check', 'ready'].includes(jo.status)) passo = {
    txt: faltaQC ? (podeQC ? 'Falta o controlo de qualidade de saída. Nada sai sem QC.' : 'No controlo de qualidade, a cargo da gestão.')
      : (jo.payment_status === 'paid' || pagInfo?.settled) ? 'QC aprovado e pago. Pronto a entregar ao cliente.'
      : jo.unpaid_delivery_ok ? 'QC aprovado. O dono autorizou a entrega sem pagamento.'
      : data?.payBeforeDelivery ? 'QC aprovado. Falta confirmar o pagamento do cliente.' : 'QC aprovado. Falta registar o pagamento.',
    btn: aba === 'entrega' ? undefined : 'Ir à entrega', run: () => setTab('entrega') }

  // o dono salta o diagnóstico de onde estiver, enquanto o carro lá estiver
  if (passo && podePreco && (isDiag || isReview)) passo.alt = { btn: 'Saltar o diagnóstico', run: saltarDiag }

  // (v129) o carro e os fornecedores: onde está, e o atalho no menu do carro para quem o gere
  const foraLa = (fora?.handovers || []).find((h: any) => h.status === 'out'), foraMeio = !foraLa && (fora?.handovers || []).find((h: any) => h.status === 'draft')
  const irFora = (m: string) => { setTab('trabalho'); setForaModo(m); setTimeout(() => document.getElementById('fora-bloco')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 80) }
  const foraMenu: { modo: string; txt: string } | null = !fora?.canManage ? null
    : foraLa ? { modo: 'levantar', txt: 'Levantar do fornecedor' }
    : foraMeio ? { modo: 'entrega', txt: 'Continuar a entrega ao fornecedor' }
    : fora.carOpen ? { modo: 'novo', txt: 'Deixar num fornecedor' } : null

  return (
    <main className="carro">
      {mudarFase && (
        <div className="modal-scrim" onClick={() => setMudarFase(false)}>
          <div className="modal-card" onClick={e => e.stopPropagation()}>
            <div className="modal-title">Passar {jo.plate || jo.number} para outra fase</div>
            <p className="modal-detail">Agora: {FASES6[faseIdx].l}. O carro passa sem cumprir os passos do meio, e fica registado que foste tu.</p>
            <div className="estado-lista fase-lista">
              {FASES_DONO.map(f => {
                const aqui = FASES6[faseIdx].l === f.l || (f.l === 'Entrega' && faseIdx >= 4)
                return <button key={f.st} className={aqui ? 'on' : ''} disabled={aqui} onClick={() => passarParaFase(f)}><strong>{f.l}</strong><small>{aqui ? 'É onde o carro está.' : f.d}</small></button>
              })}
            </div>
            <div className="rec-nav" style={{ marginTop: 14 }}><button className="btn-ghost" onClick={() => setMudarFase(false)}>Cancelar</button><span /></div>
          </div>
        </div>
      )}
      {photoView && (
        <div className="photo-viewer" onClick={() => setPhotoView(null)}>
          <img src={photoView} alt="evidência" />
          <button className="photo-viewer-close" aria-label="Fechar"><i className="ti ti-x" aria-hidden="true"></i></button>
        </div>
      )}
      <ConfirmBox ask={ask} onNo={() => setAsk(null)} onYes={(reason?: string) => { const r = ask?.run; setAsk(null); r?.(reason) }} />

      <header className="carro-head">
        <div className="carro-head-top">
          <button className="carro-ic" onClick={onBack} aria-label="Voltar"><i className="ti ti-arrow-left" aria-hidden="true"></i></button>
          <span className="carro-estado">{jo.status === 'ready' && faltaQC ? 'Falta o QC' : (STATUS_LABEL[jo.status] || jo.status)}</span>
          <div style={{ position: 'relative' }}>
            <button className="carro-ic" aria-label="Mais opções" aria-expanded={menu} onClick={() => setMenu(!menu)}><i className="ti ti-dots-vertical" aria-hidden="true"></i></button>
            {menu && <div className="pop-scrim" onClick={() => setMenu(false)} />}
            {menu && (
              <div className="pop-menu" role="menu">
                {onOpenEntry && <button role="menuitem" onClick={() => { setMenu(false); onOpenEntry(joId) }}><i className="ti ti-file-text" aria-hidden="true"></i> Ver ficha de entrada</button>}
                {foraMenu && <button role="menuitem" onClick={() => { setMenu(false); irFora(foraMenu.modo) }}><i className="ti ti-building-store" aria-hidden="true"></i> {foraMenu.txt}</button>}
                {isOwner && !entregue && canDo('jobdelete:any') && <button role="menuitem" onClick={() => { setMenu(false); setMudarFase(true) }}><i className="ti ti-arrows-exchange" aria-hidden="true"></i> Mudar de fase</button>}
                {isOwner && !entregue && <button role="menuitem" onClick={() => { setMenu(false); finalizar() }}><i className="ti ti-checkbox" aria-hidden="true"></i> Marcar como finalizada</button>}
              </div>
            )}
          </div>
        </div>
        <h1>{jo.plate || jo.number}</h1>
        <p>{[[jo.brand, jo.model].filter(Boolean).join(' '), jo.customer_name, jo.number].filter(Boolean).join(' · ')}</p>
        <div className="carro-prog" role="img" aria-label={`Passo ${faseIdx + 1} de 6: ${FASES6[faseIdx].l}`}>
          {FASES6.map((x, i) => <span key={x.l} className={entregue || i < faseIdx ? 'feito' : i === faseIdx ? 'agora' : ''} />)}
        </div>
        <div className="carro-prog-txt">
          <span>{entregue ? 'Entregue' : `Passo ${faseIdx + 1} de 6 · ${FASES6[faseIdx].l}`}</span>
          {!entregue && faseIdx < 5 && <span>A seguir: {FASES6[faseIdx + 1].l}</span>}
        </div>
      </header>

      {garAnt && (
        <div className={`gar-aviso ${garAnt.activa ? '' : 'fim'}`} role="status">
          <i className={`ti ${garAnt.activa ? 'ti-shield-check' : 'ti-shield-off'}`} aria-hidden="true"></i>
          <div>
            <strong>Este carro saiu daqui a {dataPt(dataLocal(new Date(data.visitaAnterior.delivered_at)))} ({data.visitaAnterior.number}).</strong>
            <p>{garAnt.txt}{garAnt.activa ? ' Antes de orçamentar, confirma se a queixa de agora tem a ver com esse trabalho.' : ''}</p>
          </div>
          {onOpenEntry && <button className="btn-ghost btn-sm" onClick={() => onOpenEntry(data.visitaAnterior.id)}>Ver essa visita</button>}
        </div>
      )}

      {(() => {
        // (v129) o carro está num fornecedor (ou há uma entrega a meio): diz-se em qualquer separador
        const la = foraLa, meio = foraMeio, ir = irFora
        if (la) return (
          <div className="gar-aviso fora-aviso" role="status">
            <i className="ti ti-building-store" aria-hidden="true"></i>
            <div><strong>Este carro está em {la.providerName}.</strong><p>Deixado a {diaPt(la.out.at)} ({foraHa(foraDias(la.out.at))}).</p></div>
            {fora.canManage && !(aba === 'trabalho' && foraModo === 'levantar') && <button className="btn-ghost btn-sm" onClick={() => ir('levantar')}>Levantar</button>}
          </div>
        )
        if (meio && fora.canManage && !(aba === 'trabalho' && foraModo === 'entrega')) return (
          <div className="gar-aviso fim fora-aviso" role="status">
            <i className="ti ti-pencil" aria-hidden="true"></i>
            <div><strong>Há uma entrega a {meio.providerName} por concluir.</strong><p>O carro só conta como estando no fornecedor depois de concluída.</p></div>
            <button className="btn-ghost btn-sm" onClick={() => ir('entrega')}>Continuar</button>
          </div>
        )
        return null
      })()}

      <div className="carro-tabs" role="tablist">
        {ABAS.map(([k, l, n]) => (
          <button key={k} role="tab" aria-selected={aba === k} className={aba === k ? 'on' : ''} onClick={() => setTab(k)}>
            {l}{n && <span className="tab-n">{n}</span>}
          </button>
        ))}
      </div>

      <div className="carro-body">
        <Banner msg={msg} onClose={() => setMsg(null)} />

        {/* ── DIAGNÓSTICO ─────────────────────────────────── */}
        {aba === 'diag' && (
          <>
            {jo.diag_rejected_note && isDiag && (
              <div className="os-reject-note"><i className="ti ti-alert-triangle" aria-hidden="true"></i> Diagnóstico devolvido: {jo.diag_rejected_note}</div>
            )}
            {(faseIdx <= 1 || jo.scan_status !== 'exempt' || jo.scan_exempt_reason !== 'Entrou antes desta regra') && <ScanBox joId={joId} onChanged={load} />}
            <DiagBoard joId={joId} data={data} edit={isDiag} load={load} say={say} onPhoto={setPhotoView} onDeleteProblem={deleteProblem}
              legacy={{ toService, dismiss: dismissProblem, reopen: reopenProblem }} />

            {isDiag && (
              <>
                <label className="fl" style={{ marginTop: 16 }}>Notas gerais do diagnóstico (opcional)</label>
                <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2} placeholder="Observações gerais…" />
              </>
            )}

            {isReview && (
              <div className="os-review-box">
                <div className="os-review-head"><i className="ti ti-clipboard-check" aria-hidden="true"></i> Diagnóstico aguarda autorização</div>
                <p className="det-notes">Submetido por {jo.diag_submitted_by_name}. {authOn && 'A autorização assume a responsabilidade técnica partilhada pelo diagnóstico.'}</p>
                {iSubmitted && !podePreco ? (
                  <p className="det-empty">Não podes autorizar o teu próprio diagnóstico. Se te enganaste, podes retirar a submissão enquanto ninguém a autorizar.</p>
                ) : !podeGerirOS ? (
                  <p className="det-empty">A autorização é feita pela gestão.</p>
                ) : !showAuth && !rejecting ? (
                  <div className="rec-nav">
                    <button className="btn-ghost danger" onClick={() => setRejecting(true)}>Recusar</button>
                    <button className="btn-primary" onClick={() => setShowAuth(true)}>Autorizar</button>
                  </div>
                ) : rejecting ? (
                  <div style={{ marginTop: 12 }}>
                    <label className="fl">Motivo da recusa <span className="req">*</span></label>
                    <input value={rejectNote} onChange={e => setRejectNote(e.target.value)} placeholder="ex: faltou verificar o turbo" />
                    <div className="rec-nav">
                      <button className="btn-ghost" onClick={() => setRejecting(false)}>Voltar</button>
                      <button className="btn-primary" disabled={!rejectNote.trim()} onClick={reject}>Devolver ao diagnóstico</button>
                    </div>
                  </div>
                ) : (
                  <div style={{ marginTop: 12 }}>
                    <div className="os-auth-notice">
                      Ao autorizar, assumo a responsabilidade técnica partilhada por este diagnóstico, nos termos das minhas funções. Fica registado que foi você, com a data e a hora.
                    </div>
                    <div className="rec-nav" style={{ marginTop: 14 }}>
                      <button className="btn-ghost" onClick={() => setShowAuth(false)}>Voltar</button>
                      <button className="btn-primary" onClick={authorize}>Autorizar diagnóstico</button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {faseIdx >= 2 && (
              <div className="os-done-box">
                <i className="ti ti-circle-check-filled" aria-hidden="true"></i>
                <div><strong>Diagnóstico concluído.</strong>{jo.diag_authorized_by_name ? <p>Autorizado por {jo.diag_authorized_by_name}.</p> : null}</div>
              </div>
            )}
          </>
        )}

        {/* ── TRABALHO ────────────────────────────────────── */}
        {aba === 'trabalho' && (
          <>
            {svcs.length > 0 && (
              <div className="os-progress">
                <div className="os-progress-bar">
                  <div className="os-progress-fill" style={{ width: `${Math.round((svcDone / svcs.length) * 100)}%` }} />
                </div>
                <div className="os-progress-txt">
                  <strong>{svcDone} de {svcs.length}</strong> {svcs.length === 1 ? 'serviço concluído' : 'serviços concluídos'}
                  {svcWaiting > 0 && <span className="os-progress-wait"> · {svcWaiting} à espera</span>}
                </div>
              </div>
            )}
            <div className="os-responsible">
              <i className="ti ti-user-star" aria-hidden="true"></i>
              <label className="os-resp-label" htmlFor="os-resp">Responsável:</label>
              <select id="os-resp" value={jo.responsible_id || ''} disabled={!podeGerirOS} onChange={async e => {
                try { await api(`/api/v1/os/${jo.id}/responsible`, { method: 'POST', body: JSON.stringify({ userId: e.target.value || null }) }); load() }
                catch { say('err', 'Não foi possível definir o responsável.') }
              }}>
                <option value="">— ninguém —</option>
                {(data?.team || []).map((m: any) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
              </select>
            </div>

            <h2 className="sec-title" style={{ marginTop: 18 }}>Serviços a fazer</h2>
            <div className="svc-list">
              {(data?.services || []).length === 0 && <p className="hint">Ainda não há serviços. {podeGerirOS ? 'Acrescenta o que é preciso fazer (ex.: DPF delete, revisão, remap) ou passa um problema a serviço no Diagnóstico.' : ''}</p>}
              {(data?.services || []).map((s: any) => (
                <ServiceRow key={s.id} svc={s} onChanged={load} say={say} team={data?.team || []} responsibleId={jo.responsible_id} pecasFechadas={pecasFechadas} onDelete={!podeGerirOS ? undefined : async () => { try { await api(`/api/v1/os/services/${s.id}`, { method: 'DELETE' }); load() } catch (e: any) { say('err', e?.message || 'Não removeu.') } }} />
              ))}
            </div>
            {podeGerirOS && <AddService joId={joId} serviceTypes={data?.serviceTypes || []} onAdded={load} say={say} />}

            <h2 className="sec-title" style={{ marginTop: 22 }}>Peças a comprar</h2>
            <PartsToBuy services={data?.services || []} />

            {/* (v129) quando o carro vai para outra oficina: como foi deixado e como voltou */}
            <ForaDaOficina joId={joId} dados={fora} recarregar={loadFora} aoMudar={load} say={say} verFoto={setPhotoView} modo={foraModo} setModo={setForaModo} />
          </>
        )}

        {/* ── ORÇAMENTO ───────────────────────────────────── */}
        {aba === 'orc' && temOrc && <QuoteTab joId={joId} say={say} onChanged={() => { setTab('orc'); load() }} />}

        {/* ── ENTREGA ─────────────────────────────────────── */}
        {aba === 'entrega' && (
          <>
            {entregue && (
              <div className="os-done-box">
                <i className="ti ti-flag-check" aria-hidden="true"></i>
                <div>
                  <strong>Finalizada / entregue.</strong>
                  {jo.delivered_at && <p>Entregue a {dataPt(dataLocal(new Date(jo.delivered_at)))}{jo.km_exit != null ? `, com ${kmPt(jo.km_exit)}` : ''}.</p>}
                  {jo.warranty_until && <p>Garantia de mão-de-obra até {dataPt(jo.warranty_until)}{jo.warranty_km_until != null ? ` ou aos ${kmPt(jo.warranty_km_until)}` : ''}, o que vier primeiro.</p>}
                  {jo.warranty_parts_until && <p>Garantia das peças novas até {dataPt(jo.warranty_parts_until)}.</p>}
                </div>
              </div>
            )}
            {!naEntrega && (
              <div className="start-qc-box">
                <div className="start-qc-txt">
                  <i className="ti ti-shield-check" aria-hidden="true"></i>
                  <span>Este carro ainda não está no controlo de qualidade. {podeQC ? 'Quando o trabalho estiver feito, inicia o QC de saída — podes fazê-lo em qualquer fase. Nada sai sem QC.' : 'O QC de saída e a entrega são feitos pela gestão.'}</span>
                </div>
                {podeQC && !['cancelled', 'draft', 'reception'].includes(jo.status) && (
                  <button className="btn-primary btn-sm" onClick={iniciarQC}><i className="ti ti-shield-check" aria-hidden="true"></i> Iniciar QC de saída</button>
                )}
              </div>
            )}
            {podePagar && naEntrega && <PaymentPanel joId={jo.id} say={say} isOwner={isOwner} onChanged={load} onEstado={setPagInfo} />}
            {['ready', 'quality_check'].includes(jo.status) && (podeQC
              ? <QCPanel joId={jo.id} say={say} onDelivered={load} onChanged={load}
                  trava={pagInfo && pagInfo.payBeforeDelivery && !pagInfo.canLeave ? 'Falta confirmar o pagamento do cliente. Sem pagamento, o carro só sai com autorização do dono.' : null} />
              : <div className="banner i" style={{ marginTop: 14 }}>Este carro está no controlo de qualidade, a cargo da gestão.</div>
            )}
          </>
        )}

      </div>

      {passo && !(aba === 'trabalho' && fora && (foraModo === 'entrega' || foraModo === 'levantar' || foraModo === 'novo')) && (
        <div className="next-bar">
          <div className="next-bar-in">
            <div className="next-txt"><small>Próximo passo</small>{passo.txt}</div>
            {passo.btn && <button className={passo.fraco ? 'btn-next fraco' : 'btn-next'} disabled={acting} onClick={passo.run}>{passo.btn}</button>}
            {passo.alt && <button className="btn-next fraco next-alt" disabled={acting} onClick={passo.alt.run}>{passo.alt.btn}</button>}
          </div>
        </div>
      )}
    </main>
  )
}

// ── EQUIPA — quem entra na app e com que papel (só o dono) ───
const PAPEL_DESC: Record<string, string> = {
  owner: 'Vê e faz tudo: dinheiro, preços, equipa e definições.',
  manager: 'Gere os carros, o controlo de qualidade e as entregas. Lança gastos, que ficam por confirmar.',
  reception: 'Dá entrada aos carros, trata das marcações e regista pagamentos.',
  technician: 'Vê os carros e trabalha nos serviços que lhe são atribuídos.',
  store_seller: 'Trabalha na loja: vendas e stock.',
}
const senhaProvisoria = () => {
  const a = 'abcdefghjkmnpqrstuvwxyz', n = '23456789'
  const r = (s: string) => s[Math.floor(Math.random() * s.length)]
  return Array.from({ length: 5 }, () => r(a)).join('') + '-' + Array.from({ length: 4 }, () => r(n)).join('')
}
function Equipa() {
  const [d, setD] = useState<any>(null)
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string } | null>(null)
  const [ask, setAsk] = useState<any>(null)
  const [novo, setNovo] = useState<any>(null)        // formulário de nova pessoa
  const [aberto, setAberto] = useState<string | null>(null)
  const [senhaDe, setSenhaDe] = useState<any>(null)  // { user, password } — senha nova a entregar
  const [busy, setBusy] = useState(false)
  const load = () => api('/api/v1/team').then(setD).catch((e: any) => setMsg({ kind: 'err', text: e?.message || 'Não foi possível carregar a equipa.' }))
  useEffect(() => { load() }, [])
  const papel = (id: string) => (d?.roles || []).find((r: any) => r.id === id)
  const falha = (e: any, t: string) => setMsg({ kind: 'err', text: e?.message || t })

  const criar = async () => {
    if (busy) return
    setBusy(true); setMsg(null)
    try {
      await api('/api/v1/team', { method: 'POST', body: JSON.stringify({ fullName: novo.fullName, email: novo.email, phone: novo.phone || null, roleId: novo.roleId, password: novo.password }) })
      setSenhaDe({ nome: novo.fullName, email: novo.email, password: novo.password, nova: true }); setNovo(null); load()
    } catch (e: any) { falha(e, 'Não foi possível criar o acesso.') }
    finally { setBusy(false) }
  }
  const mudar = async (u: any, body: any, okTxt: string) => {
    try { await api(`/api/v1/team/${u.id}`, { method: 'PATCH', body: JSON.stringify(body) }); setMsg({ kind: 'ok', text: okTxt }); load() }
    catch (e: any) { falha(e, 'Não foi possível guardar.') }
  }
  const novaSenha = (u: any) => setAsk({
    text: `Definir uma senha nova para ${u.full_name}?`,
    detail: 'A senha actual deixa de funcionar e a pessoa sai da app onde estiver. Ao entrar com a senha nova, escolhe a sua.',
    yes: 'Criar senha nova',
    run: async () => {
      const password = senhaProvisoria()
      try { await api(`/api/v1/team/${u.id}/password`, { method: 'POST', body: JSON.stringify({ password }) }); setSenhaDe({ nome: u.full_name, email: u.email, password }); load() }
      catch (e: any) { falha(e, 'Não foi possível definir a senha.') }
    },
  })
  const desactivar = (u: any) => setAsk({
    text: `Desactivar o acesso de ${u.full_name}?`,
    detail: 'Deixa de conseguir entrar e sai da app onde estiver. O que fez fica registado. Podes reactivar quando quiseres.',
    yes: 'Desactivar', danger: true,
    run: () => mudar(u, { active: false }, 'Acesso desactivado.'),
  })

  const activos = (d?.users || []).filter((u: any) => u.active), inactivos = (d?.users || []).filter((u: any) => !u.active)
  const linha = (u: any) => {
    const r = papel(u.role_id), eu = u.id === d.me, ab = aberto === u.id
    return (
      <div key={u.id} className={`pessoa ${ab ? 'aberta' : ''} ${u.active ? '' : 'inactiva'}`}>
        <button className="pessoa-main" aria-expanded={ab} onClick={() => setAberto(ab ? null : u.id)}>
          <span className="pessoa-av" aria-hidden="true">{(u.full_name || '?').trim()[0]?.toUpperCase()}</span>
          <span className="pessoa-txt">
            <strong>{u.full_name}{eu ? ' (tu)' : ''}</strong>
            <span>{u.email}</span>
          </span>
          <span className={`pill ${r?.is_owner ? 'ph-ready' : ''}`}>{u.active ? (r?.name || 'Sem papel') : 'Desactivado'}</span>
        </button>
        {ab && (
          <div className="pessoa-det">
            <div className="pessoa-meta">
              {u.last_login_at ? `Última entrada: ${new Date(u.last_login_at).toLocaleDateString('pt-PT', { day: '2-digit', month: 'long', hour: '2-digit', minute: '2-digit' })}` : 'Ainda não entrou na app.'}
              {u.must_change_password ? ' · Com senha provisória.' : ''}
            </div>
            {eu ? <p className="hint" style={{ margin: 0 }}>Este és tu. Para mudares a tua senha usa "A minha senha" no menu.</p> : u.active ? (
              <>
                <label className="fl" htmlFor={`papel-${u.id}`}>Papel</label>
                <select id={`papel-${u.id}`} value={u.role_id || ''} onChange={e => mudar(u, { roleId: e.target.value }, 'Papel alterado. A pessoa apanha as permissões novas em menos de um minuto.')}>
                  {!u.role_id && <option value="">— escolher —</option>}
                  {d.roles.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
                {r && PAPEL_DESC[r.code] && <div className="lanc-nature">{PAPEL_DESC[r.code]}</div>}
                <div className="pessoa-acts">
                  <button className="btn-ghost" onClick={() => novaSenha(u)}><i className="ti ti-key" aria-hidden="true"></i> Senha nova</button>
                  <button className="btn-ghost danger" onClick={() => desactivar(u)}><i className="ti ti-user-off" aria-hidden="true"></i> Desactivar</button>
                </div>
              </>
            ) : (
              <div className="pessoa-acts">
                <button className="btn-primary btn-sm" onClick={() => mudar(u, { active: true }, 'Acesso reactivado.')}>Reactivar acesso</button>
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <main className="reception equipa">
      <div className="page-head">
        <h1>Equipa</h1>
        {d && <span className="page-head-sub">{activos.length} {activos.length === 1 ? 'pessoa com acesso' : 'pessoas com acesso'}</span>}
      </div>
      <Banner msg={msg} onClose={() => setMsg(null)} />
      <ConfirmBox ask={ask} onNo={() => setAsk(null)} onYes={() => { const r = ask?.run; setAsk(null); r?.() }} />

      {senhaDe && (
        <div className="modal-scrim">
          <div className="modal-card">
            <div className="modal-title">{senhaDe.nova ? 'Acesso criado' : 'Senha nova criada'}</div>
            <p className="modal-detail">Entrega estes dados a {senhaDe.nome}. A senha é provisória: ao entrar, a app pede-lhe para escolher a sua. <strong>Não volta a aparecer</strong> — copia-a agora.</p>
            <div className="senha-box"><span>Email</span><strong>{senhaDe.email}</strong><span>Senha provisória</span><strong className="senha-val">{senhaDe.password}</strong></div>
            <div className="rec-nav" style={{ marginTop: 16 }}>
              <button className="btn-ghost" onClick={() => { navigator.clipboard?.writeText(`OficinaHub\nEmail: ${senhaDe.email}\nSenha provisória: ${senhaDe.password}`).then(() => setMsg({ kind: 'ok', text: 'Copiado.' })).catch(() => {}) }}><i className="ti ti-copy" aria-hidden="true"></i> Copiar</button>
              <button className="btn-primary" onClick={() => setSenhaDe(null)}>Já entreguei</button>
            </div>
          </div>
        </div>
      )}

      {!novo ? (
        <button className="btn-primary" style={{ width: '100%', justifyContent: 'center', marginBottom: 16 }}
          onClick={() => setNovo({ fullName: '', email: '', phone: '', roleId: (d?.roles || []).find((r: any) => r.code === 'technician')?.id || '', password: senhaProvisoria() })} disabled={!d}>
          <i className="ti ti-user-plus" aria-hidden="true"></i> Adicionar pessoa
        </button>
      ) : (
        <div className="lanc-card" style={{ marginBottom: 16 }}>
          <h2 className="sec-title">Nova pessoa</h2>
          <label className="fl" htmlFor="np-nome">Nome</label>
          <input id="np-nome" value={novo.fullName} onChange={e => setNovo({ ...novo, fullName: e.target.value })} autoComplete="off" />
          <label className="fl" htmlFor="np-email" style={{ marginTop: 10 }}>Email (é com ele que entra)</label>
          <input id="np-email" type="email" value={novo.email} onChange={e => setNovo({ ...novo, email: e.target.value })} autoComplete="off" autoCapitalize="none" />
          <label className="fl" htmlFor="np-papel" style={{ marginTop: 10 }}>Papel</label>
          <select id="np-papel" value={novo.roleId} onChange={e => setNovo({ ...novo, roleId: e.target.value })}>
            <option value="">— escolher —</option>
            {(d?.roles || []).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          {papel(novo.roleId) && PAPEL_DESC[papel(novo.roleId).code] && <div className="lanc-nature">{PAPEL_DESC[papel(novo.roleId).code]}</div>}
          <label className="fl" htmlFor="np-senha" style={{ marginTop: 10 }}>Senha provisória</label>
          <input id="np-senha" value={novo.password} onChange={e => setNovo({ ...novo, password: e.target.value })} autoComplete="off" />
          <div className="lanc-nature">A pessoa escolhe a sua senha quando entrar pela primeira vez.</div>
          <div className="lanc-acoes">
            <button className="btn-factura" onClick={() => setNovo(null)}>Cancelar</button>
            <button className="btn-primary lanc-guardar" disabled={busy || novo.fullName.trim().length < 2 || !/.+@.+\..+/.test(novo.email) || !novo.roleId || novo.password.length < 8} onClick={criar}>{busy ? 'A criar…' : 'Criar acesso'}</button>
          </div>
        </div>
      )}

      {!d && <p className="empty">A carregar…</p>}
      {d && <div className="pessoa-lista">{activos.map(linha)}</div>}
      {inactivos.length > 0 && (
        <>
          <h2 className="sec-title" style={{ marginTop: 22 }}>Sem acesso</h2>
          <div className="pessoa-lista">{inactivos.map(linha)}</div>
        </>
      )}
    </main>
  )
}

// ── DEFINIÇÕES — a oficina, as regras e as categorias ────────
function Definicoes() {
  const podeCats = useSession(s => s.can('pricing:manage'))
  const [w, setW] = useState<any>(null)
  const [cats, setCats] = useState<any[]>([])
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [nova, setNova] = useState<any>(null)
  const [verInactivas, setVerInactivas] = useState(false)
  // Termos e condições: versões por tipo de texto, com um rascunho de cada vez.
  const [termos, setTermos] = useState<any[]>([])
  const [rasc, setRasc] = useState<Record<string, { id?: string; version: string; content: string } | null>>({})
  const [verTexto, setVerTexto] = useState<Record<string, boolean>>({})
  const [ask, setAsk] = useState<any>(null)
  // Departamentos: o que cada um passa a outro e a comissão sobre o lucro (para as Contas do mês).
  const [deps, setDeps] = useState<any[]>([])
  const [depsOff, setDepsOff] = useState<any[]>([])     // departamentos desligados (para os voltar a ligar)
  const [repartir, setRepartir] = useState(true)        // as despesas de toda a oficina repartem-se pelos departamentos
  const [modoGerais, setModoGerais] = useState<'equal' | 'custom'>('equal')   // por igual, ou com as percentagens escritas
  const [novoDep, setNovoDep] = useState<{ name: string; tracksVehicles: boolean } | null>(null)
  const [maisPessoal, setMaisPessoal] = useState(false) // mostrar todas as categorias de gasto para marcar como pessoal
  const [donoConf, setDonoConf] = useState(true)        // os lançamentos do dono ficam logo confirmados
  const falha = (e: any, t: string) => setMsg({ kind: 'err', text: e?.message || t })
  const loadCats = () => { if (podeCats) api('/api/v1/settings/categories').then(r => setCats(r.categories || [])).catch(() => {}) }
  const loadDeps = () => { if (podeCats) api('/api/v1/settings/departments').then(r => {
    setDonoConf(r.ownerEntriesConfirmed !== false); setRepartir(r.splitOverheads !== false); setModoGerais(r.overheadMode === 'custom' ? 'custom' : 'equal'); setDepsOff(r.inactive || [])
    const txt = (v: any) => v == null ? '' : String(v).replace('.', ',')
    setDeps((r.departments || []).map((d: any) => ({ ...d, shareOutBase: d.shareOutBase === 'revenue' ? 'revenue' : 'profit', pctTxt: txt(d.shareOutPercent), comTxt: txt(d.commissionPercent),
      parteTxt: r.overheadMode === 'custom' ? txt(d.overheadShare) : '' })))
  }).catch(() => {}) }
  const numPct = (t: string): number | null | undefined => { const x = String(t || '').trim().replace(',', '.'); if (!x) return null; const n = Number(x); return isNaN(n) || n < 0 || n > 100 ? undefined : n }
  const guardarDeps = async () => {
    const corpo: any[] = []
    for (const d of deps) {
      const p1 = numPct(d.pctTxt), c1 = numPct(d.comTxt)
      if (p1 === undefined || c1 === undefined) { setMsg({ kind: 'err', text: `Em ${d.name}, as percentagens vão de 0 a 100.` }); return }
      if (p1 && !d.shareOutTo) { setMsg({ kind: 'err', text: `Escolhe o departamento que recebe a parte de ${d.name}.` }); return }
      corpo.push({ id: d.id, shareOutPercent: p1 || null, shareOutTo: p1 ? d.shareOutTo : null, shareOutBase: d.shareOutBase === 'revenue' ? 'revenue' : 'profit', commissionPercent: c1 || null })
    }
    // A divisão das despesas de toda a oficina: por igual (vai vazia em todos) ou as percentagens escritas, que têm de somar 100.
    if (repartir && deps.length > 1) {
      if (modoGerais === 'custom') {
        const partes = deps.map((d: any) => numPct(d.parteTxt))
        if (partes.some(x => x === undefined || x === null)) { setMsg({ kind: 'err', text: 'Escreve a parte de cada departamento nas despesas de toda a oficina (pode ser 0), ou escolhe «Por igual».' }); return }
        const soma = Math.round((partes as number[]).reduce((a, x) => a + x, 0) * 100) / 100
        if (Math.abs(soma - 100) > 0.01) { setMsg({ kind: 'err', text: `As partes das despesas de toda a oficina têm de somar 100% (estão a somar ${String(soma).replace('.', ',')}%).` }); return }
        corpo.forEach((c, i) => { c.overheadShare = partes[i] })
      } else corpo.forEach(c => { c.overheadShare = null })
    }
    setBusy(true); setMsg(null)
    try { await api('/api/v1/settings/departments', { method: 'PUT', body: JSON.stringify({ departments: corpo }) }); setMsg({ kind: 'ok', text: 'Departamentos guardados. Já contam nas Contas do mês.' }); loadDeps() }
    catch (e: any) { falha(e, 'Não foi possível guardar os departamentos.') }
    finally { setBusy(false) }
  }
  // Repartir (ou não) as despesas de toda a oficina pelos departamentos. Guarda-se ao tocar no interruptor.
  const mudarRepartir = async (v: boolean) => {
    setRepartir(v)
    try {
      await api('/api/v1/settings/ledger-options', { method: 'PUT', body: JSON.stringify({ splitOverheads: v }) })
      setMsg({ kind: 'ok', text: v ? 'As despesas de toda a oficina passam a repartir-se pelos departamentos.' : 'As despesas de toda a oficina passam a ficar numa linha à parte, sem repartir.' })
    } catch (e: any) { setRepartir(!v); falha(e, 'Não foi possível guardar.') }
  }
  // Ligar ou desligar um departamento. A divisão das despesas volta a ser por igual (as percentagens eram para os que estavam).
  const ligarDep = async (dep: any, active: boolean) => {
    setAsk(null); setBusy(true); setMsg(null)
    try {
      await api(`/api/v1/settings/departments/${dep.id}`, { method: 'PATCH', body: JSON.stringify({ active }) })
      setMsg({ kind: 'ok', text: active ? `${dep.name} está ligado. As despesas de toda a oficina voltam a dividir-se por igual: acerta em baixo, se quiseres outra divisão.`
        : `${dep.name} está desligado. Sai da divisão das despesas de toda a oficina; o que lá foi lançado não se perde.` })
      loadDeps()
    } catch (e: any) { falha(e, 'Não foi possível guardar o departamento.') }
    finally { setBusy(false) }
  }
  const criarDep = async () => {
    if (!novoDep || novoDep.name.trim().length < 2) return
    setBusy(true); setMsg(null)
    try {
      await api('/api/v1/settings/departments', { method: 'POST', body: JSON.stringify({ name: novoDep.name.trim(), tracksVehicles: novoDep.tracksVehicles }) })
      setMsg({ kind: 'ok', text: `${novoDep.name.trim()} criado. Já aparece para lançar e entra na divisão das despesas de toda a oficina, por igual.` }); setNovoDep(null); loadDeps()
    } catch (e: any) { falha(e, 'Não foi possível criar o departamento.') }
    finally { setBusy(false) }
  }
  // Os lançamentos do dono ficam logo confirmados? Guarda-se ao tocar no interruptor.
  const mudarDonoConf = async (v: boolean) => {
    setDonoConf(v)
    try {
      await api('/api/v1/settings/ledger-options', { method: 'PUT', body: JSON.stringify({ ownerEntriesConfirmed: v }) })
      setMsg({ kind: 'ok', text: v ? 'Os teus lançamentos passam a ficar logo confirmados.' : 'Os teus lançamentos passam a ficar na lista «Por confirmar».' })
    } catch (e: any) { setDonoConf(!v); falha(e, 'Não foi possível guardar.') }
  }
  const loadTermos = async () => {
    try {
      const r = await api('/api/v1/settings/terms')
      setTermos(r.kinds || [])
      setRasc(Object.fromEntries((r.kinds || []).map((k: any) => [k.kind, k.draft ? { id: k.draft.id, version: k.draft.version, content: k.draft.content } : null])))
    } catch { /* sem permissão ou sem rede: a secção não aparece */ }
  }
  useEffect(() => {
    api('/api/v1/settings/workshop').then(r => setW({ ...r.workshop, brand_primary_color: r.workshop?.brand_primary_color || '#5B6470' })).catch((e: any) => falha(e, 'Não foi possível carregar as definições.'))
    loadCats(); loadTermos(); loadDeps()
  }, [])

  // «1.1» → «1.2». Sem versão em vigor, começa em 1.0.
  const proxVersao = (v?: string) => { if (!v) return '1.0'; const p = v.split('.'); const u = parseInt(p[p.length - 1], 10); p[p.length - 1] = String((isNaN(u) ? 0 : u) + 1); return p.join('.') }
  const prepararVersao = (k: any) => setRasc(r => ({ ...r, [k.kind]: { version: proxVersao(k.active?.version), content: k.active?.content || '' } }))
  const guardarRasc = async (k: any, silencioso = false): Promise<string | null> => {
    const r = rasc[k.kind]; if (!r) return null
    if (!/^\d{1,3}(\.\d{1,3}){0,2}$/.test(r.version.trim())) { setMsg({ kind: 'err', text: 'O número da versão é do género 1.2.' }); return null }
    if (r.content.trim().length < 40) { setMsg({ kind: 'err', text: 'Escreve o texto dos termos.' }); return null }
    setBusy(true)
    try {
      const body = JSON.stringify({ kind: k.kind, version: r.version.trim(), content: r.content })
      const x = r.id ? await api(`/api/v1/settings/terms/${r.id}`, { method: 'PATCH', body }) : await api('/api/v1/settings/terms', { method: 'POST', body })
      const id = r.id || x?.id
      if (!silencioso) { setMsg({ kind: 'ok', text: 'Rascunho guardado. Ainda não está em vigor.' }); await loadTermos() }
      return id || null
    } catch (e: any) { falha(e, 'Não foi possível guardar o rascunho.'); return null }
    finally { setBusy(false) }
  }
  const activarRasc = async (k: any) => {
    setAsk(null)
    const id = await guardarRasc(k, true)      // activa-se o que está escrito no ecrã
    if (!id) return
    setBusy(true)
    try {
      await api(`/api/v1/settings/terms/${id}/activate`, { method: 'POST' })
      setMsg({ kind: 'ok', text: `Versão ${rasc[k.kind]?.version} em vigor. É a que os clientes assinam a partir de agora.` }); await loadTermos()
    } catch (e: any) { falha(e, 'Não foi possível activar.'); await loadTermos() }
    finally { setBusy(false) }
  }
  const apagarRasc = async (k: any) => {
    setAsk(null)
    const r = rasc[k.kind]
    if (r?.id) { try { await api(`/api/v1/settings/terms/${r.id}`, { method: 'DELETE' }) } catch (e: any) { falha(e, 'Não foi possível apagar o rascunho.'); return } }
    setMsg({ kind: 'ok', text: 'Rascunho apagado.' }); await loadTermos()
  }
  const prazo = (v: any) => { const n = parseInt(String(v ?? ''), 10); return isNaN(n) || n <= 0 ? null : n }

  const guardar = async () => {
    setBusy(true); setMsg(null)
    try {
      await api('/api/v1/settings/workshop', { method: 'PUT', body: JSON.stringify({
        name: w.name, nuit: w.nuit || null, phone: w.phone || null, email: w.email || null, address: w.address || null,
        brandColor: w.brand_primary_color, diagAuthorizationOn: !!w.diag_authorization_on, allowThirdPartySigner: !!w.allow_third_party_signer,
        scanRequired: w.scan_required !== false, payBeforeDelivery: w.pay_before_delivery !== false, quoteVatDefault: w.quote_vat_default !== false,
        laborRate: Math.max(0, parseFloat(String(w.labor_rate ?? 0)) || 0),
        vatRate: Math.min(50, Math.max(0, parseFloat(String(w.vat_rate ?? 0)) || 0)),
        ppiRequireStates: w.ppi_require_states !== false, ppiEvidence: w.ppi_evidence || 'bad_fair',
        warrantyLaborDays: prazo(w.warranty_labor_days), warrantyLaborKm: prazo(w.warranty_labor_days) ? prazo(w.warranty_labor_km) : null,
        warrantyPartsMonths: prazo(w.warranty_parts_months),
        quoteReminders: (w.quote_reminders_txt ?? (w.quote_reminders || []).join('\n')).split('\n').map((x: string) => x.trim()).filter((x: string) => x.length >= 2).slice(0, 12),
        staleDays: Math.min(60, Math.max(1, parseInt(String(w.stale_days ?? 3), 10) || 3)),
        bookingExpiryDays: Math.min(365, Math.max(1, parseInt(String(w.booking_expiry_days ?? 14), 10) || 14)) }) })
      // aplica já o nome e a cor a esta sessão (os outros apanham na próxima entrada)
      const s = useSession.getState()
      if (s.tenant) s.setSession({ tenant: { ...s.tenant, name: w.name, brandPrimary: w.brand_primary_color } })
      setMsg({ kind: 'ok', text: 'Definições guardadas.' })
    } catch (e: any) { falha(e, 'Não foi possível guardar.') }
    finally { setBusy(false) }
  }
  const mudarCat = async (c: any, body: any) => {
    setCats(cs => cs.map(x => x.id === c.id ? { ...x, ...(body.teamVisible !== undefined ? { team_visible: body.teamVisible } : {}), ...(body.active !== undefined ? { active: body.active } : {}),
      ...(body.staffCost !== undefined ? { staff_cost: body.staffCost } : {}) } : x))
    try { await api(`/api/v1/settings/categories/${c.id}`, { method: 'PATCH', body: JSON.stringify(body) }) }
    catch (e: any) { falha(e, 'Não foi possível guardar a categoria.'); loadCats() }
  }
  const criarCat = async () => {
    try {
      await api('/api/v1/settings/categories', { method: 'POST', body: JSON.stringify({ flow: nova.flow, groupName: nova.groupName, name: nova.name, nature: nova.flow === 'cost' ? nova.nature : null, teamVisible: nova.teamVisible }) })
      setNova(null); loadCats(); setMsg({ kind: 'ok', text: 'Categoria criada.' })
    } catch (e: any) { falha(e, 'Não foi possível criar a categoria.') }
  }
  const gruposDe = (flow: string) => {
    const out: [string, any[]][] = []
    for (const c of cats.filter(c => c.flow === flow && (verInactivas || c.active))) {
      const g = out.find(x => x[0] === c.group_name); if (g) g[1].push(c); else out.push([c.group_name, [c]])
    }
    return out
  }
  const nomesGrupo = [...new Set(cats.filter(c => c.flow === (nova?.flow || 'cost')).map(c => c.group_name))]
  const Sw = ({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) => (
    <button role="switch" aria-checked={on} aria-label={label} className={`sw ${on ? 'on' : ''}`} onClick={() => onChange(!on)}><span /></button>
  )

  return (
    <main className="reception definicoes">
      <div className="page-head"><h1>Definições</h1></div>
      <Banner msg={msg} onClose={() => setMsg(null)} />
      {!w && <p className="empty">A carregar…</p>}
      {w && (
        <>
          <div className="lanc-card">
            <h2 className="sec-title">A oficina</h2>
            <label className="fl" htmlFor="df-nome">Nome</label>
            <input id="df-nome" value={w.name || ''} onChange={e => setW({ ...w, name: e.target.value })} />
            <div className="lanc-row2">
              <div><label className="fl" htmlFor="df-nuit">NUIT</label><input id="df-nuit" value={w.nuit || ''} onChange={e => setW({ ...w, nuit: e.target.value })} /></div>
              <div><label className="fl" htmlFor="df-tel">Telefone</label><input id="df-tel" value={w.phone || ''} onChange={e => setW({ ...w, phone: e.target.value })} /></div>
            </div>
            <label className="fl" htmlFor="df-email" style={{ marginTop: 10 }}>Email</label>
            <input id="df-email" value={w.email || ''} onChange={e => setW({ ...w, email: e.target.value })} />
            <label className="fl" htmlFor="df-morada" style={{ marginTop: 10 }}>Morada</label>
            <input id="df-morada" value={w.address || ''} onChange={e => setW({ ...w, address: e.target.value })} />

            <div className="lanc-bloco">
              <h2 className="sec-title">Cor da oficina</h2>
              <div className="cor-linha">
                <input type="color" aria-label="Cor da oficina" value={w.brand_primary_color} onChange={e => setW({ ...w, brand_primary_color: e.target.value })} />
                <div className="cor-amostras">
                  {['#4E6B1C', '#1E429F', '#9A3412', '#7C2D8A', '#0F766E', '#B42318', '#14181F'].map(c => (
                    <button key={c} aria-label={`Cor ${c}`} className={w.brand_primary_color?.toLowerCase() === c.toLowerCase() ? 'on' : ''} style={{ background: c }} onClick={() => setW({ ...w, brand_primary_color: c })} />
                  ))}
                </div>
                <span className="cor-previa" style={{ background: w.brand_primary_color }}>Botão</span>
              </div>
              <div className="lanc-nature">Usada nos botões principais. Escolhe uma cor escura o suficiente para o texto branco se ler bem.</div>
            </div>

            <div className="lanc-bloco">
              <h2 className="sec-title">Regras</h2>
              <div className="regra">
                <div><strong>Diagnóstico precisa de autorização</strong><span>Depois de submetido, a gestão tem de o autorizar antes de seguir para orçamento.</span></div>
                <Sw on={!!w.diag_authorization_on} onChange={v => setW({ ...w, diag_authorization_on: v })} label="Diagnóstico precisa de autorização" />
              </div>
              <div className="regra">
                <div><strong>Mão-de-obra por hora</strong><span>Valor usado no orçamento quando um serviço é cobrado por horas. Mudar aqui não altera orçamentos já feitos.</span></div>
                <div className="dias-in"><input type="number" min={0} step={50} aria-label="Mão-de-obra por hora, em meticais" style={{ width: 96 }} value={w.labor_rate ?? ''} onChange={e => setW({ ...w, labor_rate: e.target.value })} /><span>MT</span></div>
              </div>
              <div className="regra">
                <div><strong>IVA</strong><span>Os preços do orçamento dão-se sem IVA; quando o orçamento leva IVA, a app soma-o no fim, no ecrã e no PDF. Põe 0 se a oficina nunca cobra IVA.</span></div>
                <div className="dias-in"><input type="number" min={0} max={50} step={0.5} aria-label="Taxa de IVA, em percentagem" style={{ width: 72 }} value={w.vat_rate ?? ''} onChange={e => setW({ ...w, vat_rate: e.target.value })} /><span>%</span></div>
              </div>
              {Number(w.vat_rate) > 0 && (
                <div className="regra">
                  <div><strong>Os orçamentos começam com IVA</strong><span>Cada orçamento tem o seu interruptor; isto é só como ele vem à partida. Desliga se a maior parte do trabalho é cobrada sem IVA.</span></div>
                  <Sw on={w.quote_vat_default !== false} onChange={v => setW({ ...w, quote_vat_default: v })} label="Os orçamentos começam com IVA" />
                </div>
              )}
              <div className="regra" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 6 }}>
                <div><strong>Linhas que não podem faltar no orçamento</strong><span>Além da mão-de-obra e das peças. Em cada orçamento, cada uma leva um valor ou "não se aplica". Uma por linha.</span></div>
                <textarea aria-label="Linhas que não podem faltar no orçamento" rows={3} style={{ width: '100%' }} value={w.quote_reminders_txt ?? (w.quote_reminders || []).join('\n')} onChange={e => setW({ ...w, quote_reminders_txt: e.target.value })} />
              </div>
              <div className="regra">
                <div><strong>Diagnóstico electrónico (scan) obrigatório</strong><span>Todos os carros têm de ter o relatório do scan (PDF ou fotos), ou uma excepção justificada pela gestão, antes de o diagnóstico ser fechado.</span></div>
                <Sw on={w.scan_required !== false} onChange={v => setW({ ...w, scan_required: v })} label="Diagnóstico electrónico obrigatório" />
              </div>
              <div className="regra">
                <div><strong>Só entregar com o pagamento confirmado</strong><span>O carro só sai depois de quem entrega confirmar que o cliente pagou. Sem pagamento, só com a autorização do dono, carro a carro.</span></div>
                <Sw on={w.pay_before_delivery !== false} onChange={v => setW({ ...w, pay_before_delivery: v })} label="Só entregar com o pagamento confirmado" />
              </div>
              <div className="regra">
                <div><strong>Inspeção PPI: todos os pontos com resposta</strong><span>A inspeção só fecha quando todos os pontos com «Estado» estão respondidos. «N.A.» conta como resposta.</span></div>
                <Sw on={w.ppi_require_states !== false} onChange={v => setW({ ...w, ppi_require_states: v })} label="Inspeção PPI: todos os pontos com resposta" />
              </div>
              <div className="regra">
                <div><strong>Inspeção PPI: prova dos problemas</strong><span>Quando um ponto tem problema, a inspeção pede uma foto ou uma nota — é o que o cliente vê no relatório.</span></div>
                <select aria-label="Inspeção PPI: prova dos problemas" style={{ width: 'auto', minWidth: 170 }} value={w.ppi_evidence || 'bad_fair'} onChange={e => setW({ ...w, ppi_evidence: e.target.value })}>
                  <option value="bad_fair">No «Mau» e no «Aceitável»</option>
                  <option value="bad">Só no «Mau»</option>
                  <option value="none">Não pedir</option>
                </select>
              </div>
              <div className="regra" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 8 }}>
                <div><strong>Garantia da mão-de-obra</strong><span>Dias ou quilómetros depois da entrega, o que vier primeiro. Fica escrita em cada entrega, a contar do dia e dos quilómetros de saída, e o cliente toma conhecimento dela ao assinar a entrada. Os quilómetros são opcionais. Deixa os dias vazios se a oficina não indica garantia.</span></div>
                <div className="dias-in">
                  <input type="number" min={0} max={3650} inputMode="numeric" aria-label="Garantia da mão-de-obra, em dias" value={w.warranty_labor_days ?? ''} onChange={e => setW({ ...w, warranty_labor_days: e.target.value })} /><span>dias ou</span>
                  <input type="number" min={0} step={500} inputMode="numeric" aria-label="Garantia da mão-de-obra, em quilómetros" style={{ width: 92 }} value={w.warranty_labor_km ?? ''} onChange={e => setW({ ...w, warranty_labor_km: e.target.value })} /><span>km</span>
                </div>
              </div>
              <div className="regra">
                <div><strong>Garantia das peças novas</strong><span>Contra defeito de fabrico. Se mudares estes prazos, actualiza também a cláusula de garantia nos Termos, mais abaixo.</span></div>
                <div className="dias-in"><input type="number" min={0} max={240} inputMode="numeric" aria-label="Garantia das peças novas, em meses" value={w.warranty_parts_months ?? ''} onChange={e => setW({ ...w, warranty_parts_months: e.target.value })} /><span>meses</span></div>
              </div>
              <div className="regra">
                <div><strong>Prazo dos pendentes parados</strong><span>Ao fim de quantos dias sem movimento a app começa a insistir com a gestão (carros, marcações e entradas por acabar).</span></div>
                <div className="dias-in"><input type="number" min={1} max={60} aria-label="Dias até um pendente contar como parado" value={w.stale_days ?? 3} onChange={e => setW({ ...w, stale_days: e.target.value })} /><span>dias</span></div>
              </div>
              <div className="regra">
                <div><strong>Prazo das marcações por tratar</strong><span>Uma marcação que passe estes dias da data marcada sem ser tratada sai sozinha da lista (sem data, conta de quando alguém lhe mexeu). Não se apaga: fica guardada como expirada.</span></div>
                <div className="dias-in"><input type="number" min={1} max={365} inputMode="numeric" aria-label="Dias até uma marcação por tratar sair da lista" value={w.booking_expiry_days ?? 14} onChange={e => setW({ ...w, booking_expiry_days: e.target.value })} /><span>dias</span></div>
              </div>
              <div className="regra">
                <div><strong>Outra pessoa pode assinar pelo cliente</strong><span>Na entrada do carro, permite que assine quem o veio entregar, com nome e documento.</span></div>
                <Sw on={!!w.allow_third_party_signer} onChange={v => setW({ ...w, allow_third_party_signer: v })} label="Outra pessoa pode assinar pelo cliente" />
              </div>
            </div>
            <div className="lanc-acoes"><button className="btn-primary lanc-guardar" disabled={busy || !(w.name || '').trim()} onClick={guardar}>{busy ? 'A guardar…' : 'Guardar definições'}</button></div>
          </div>

          {termos.length > 0 && (
            <div className="lanc-card termos-card" style={{ marginTop: 16 }}>
              <h2 className="sec-title">Termos e condições</h2>
              <p className="hint" style={{ margin: '0 0 4px' }}>O texto que o cliente lê e assina na entrada do carro. Uma versão nova fica em rascunho até a activares. As entradas já assinadas mantêm a versão que assinaram.</p>
              {termos.map((k: any) => {
                const r = rasc[k.kind]
                return (
                  <div key={k.kind} className="termo">
                    <div className="termo-cab">
                      <strong>{k.label}</strong>
                      <span>{k.active ? `Em vigor: versão ${k.active.version}${k.active.activated_at ? `, desde ${dataPt(dataLocal(new Date(k.active.activated_at)))}` : ''}` : 'Sem texto em vigor'}</span>
                    </div>
                    {k.active && (
                      <button className="btn-ghost btn-sm" aria-expanded={!!verTexto[k.kind]} onClick={() => setVerTexto(v => ({ ...v, [k.kind]: !v[k.kind] }))}>
                        <i className={`ti ${verTexto[k.kind] ? 'ti-chevron-up' : 'ti-chevron-down'}`} aria-hidden="true"></i> {verTexto[k.kind] ? 'Esconder o texto em vigor' : 'Ver o texto em vigor'}
                      </button>
                    )}
                    {k.active && verTexto[k.kind] && <div className="tc-scroll termo-texto">{k.active.content}</div>}
                    {r ? (
                      <div className="termo-rasc">
                        <div className="termo-aviso"><i className="ti ti-pencil" aria-hidden="true"></i>
                          <span><strong>Rascunho. Ainda não está em vigor.</strong> {k.active ? `Os clientes continuam a assinar a versão ${k.active.version} até activares esta.` : 'Só passa a ser assinado pelos clientes depois de o activares.'}</span>
                        </div>
                        <label className="fl" htmlFor={`tv-${k.kind}`}>Versão</label>
                        <input id={`tv-${k.kind}`} style={{ width: 110 }} value={r.version} onChange={e => setRasc(x => ({ ...x, [k.kind]: { ...r, version: e.target.value } }))} placeholder="1.2" />
                        <label className="fl" htmlFor={`tt-${k.kind}`} style={{ marginTop: 10 }}>Texto</label>
                        <textarea id={`tt-${k.kind}`} className="termo-edit" rows={16} value={r.content} onChange={e => setRasc(x => ({ ...x, [k.kind]: { ...r, content: e.target.value } }))} />
                        <div className="termo-acoes">
                          <button className="btn-factura" disabled={busy} onClick={() => guardarRasc(k)}>Guardar rascunho</button>
                          <button className="btn-primary" disabled={busy} onClick={() => setAsk({
                            text: `Pôr a versão ${r.version} em vigor?`,
                            detail: 'A partir de agora é este o texto que os clientes lêem e assinam na entrada. As entradas já assinadas mantêm a versão que assinaram. Depois de activada, esta versão deixa de poder ser editada.',
                            yes: 'Pôr em vigor', run: () => activarRasc(k) })}>Activar</button>
                        </div>
                        <button className="btn-ghost btn-sm lanc-del termo-apagar" disabled={busy} onClick={() => setAsk({ text: 'Apagar este rascunho?', detail: 'O texto em vigor não muda.', danger: true, yes: 'Apagar rascunho', run: () => apagarRasc(k) })}><i className="ti ti-trash" aria-hidden="true"></i> Apagar rascunho</button>
                      </div>
                    ) : (
                      <button className="chip chip-mais" style={{ marginTop: 10 }} onClick={() => prepararVersao(k)}><i className="ti ti-plus" aria-hidden="true"></i> {k.active ? 'Preparar versão nova' : 'Escrever os termos'}</button>
                    )}
                    {k.history?.length > 0 && <p className="lanc-nature" style={{ marginTop: 8 }}>Versões anteriores: {k.history.map((h: any) => `${h.version}${h.uses ? ` (${h.uses} ${h.uses === 1 ? 'entrada assinada' : 'entradas assinadas'})` : ''}`).join(', ')}.</p>}
                  </div>
                )
              })}
            </div>
          )}

          {podeCats && (
            <div className="lanc-card contas-opcoes" style={{ marginTop: 16 }}>
              <h2 className="sec-title">Contas do mês</h2>
              <div className="regra">
                <div><strong>Os meus lançamentos ficam logo confirmados</strong><span>O que tu lanças (e os pagamentos de carros que tu registas) entra já como conferido. Os da equipa continuam à espera da tua confirmação. Desligado, também os teus ficam na lista «Por confirmar», para os conferires com o extracto.</span></div>
                <Sw on={donoConf} onChange={mudarDonoConf} label="Os meus lançamentos ficam logo confirmados" />
              </div>
            </div>
          )}

          {podeCats && deps.length > 0 && (
            <div className="lanc-card deps-card" style={{ marginTop: 16 }}>
              <h2 className="sec-title">Departamentos</h2>
              <p className="hint" style={{ margin: '0 0 4px' }}>Quais estão a funcionar e as regras para ler as Contas do mês por departamento. Não mexem nos lançamentos e só tu as vês.</p>

              <div className="regra dep-repartir">
                <div><strong>Repartir as despesas de toda a oficina</strong><span>O que lanças em «Toda a oficina» (renda, luz, contabilidade) é de todos: cada departamento ligado fica com a sua parte. Desligado, essas despesas ficam numa linha à parte.</span></div>
                <Sw on={repartir} onChange={mudarRepartir} label="Repartir as despesas de toda a oficina pelos departamentos" />
              </div>
              {repartir && deps.length > 1 && (
                <div className="dep-gerais">
                  <div className="seg seg-sm" role="group" aria-label="Como se repartem as despesas de toda a oficina">
                    <button aria-pressed={modoGerais === 'equal'} className={modoGerais === 'equal' ? 'on' : ''} onClick={() => setModoGerais('equal')}>Por igual</button>
                    <button aria-pressed={modoGerais === 'custom'} className={modoGerais === 'custom' ? 'on' : ''} onClick={() => { setModoGerais('custom'); setDeps(ds => ds.some((x: any) => x.parteTxt) ? ds : ds.map((x: any, i: number) => ({ ...x, parteTxt: String(i === ds.length - 1 ? Math.round((100 - Math.floor(100 / ds.length * 100) / 100 * (ds.length - 1)) * 100) / 100 : Math.floor(100 / ds.length * 100) / 100).replace('.', ',') }))) }}>Percentagens</button>
                  </div>
                  {modoGerais === 'equal'
                    ? <p className="lanc-nature">Cada um dos {deps.length} departamentos ligados fica com {String(Math.round(10000 / deps.length) / 100).replace('.', ',')}% dessas despesas.</p>
                    : (() => {
                        const soma = Math.round(deps.reduce((a: number, x: any) => a + (numPct(x.parteTxt) || 0), 0) * 100) / 100
                        return (
                          <>
                            {deps.map((x: any, i: number) => (
                              <div key={x.id} className="dep-linha">
                                <label htmlFor={`dep-g-${x.id}`}>{x.name}</label>
                                <div className="dias-in"><input id={`dep-g-${x.id}`} className="dep-parte" inputMode="decimal" aria-label={`Parte de ${x.name} nas despesas de toda a oficina, em percentagem`} value={x.parteTxt}
                                  onChange={e => setDeps(ds => ds.map((y: any, j: number) => j === i ? { ...y, parteTxt: e.target.value.replace(/[^0-9.,]/g, '') } : y))} placeholder="0" /><span>%</span></div>
                              </div>
                            ))}
                            <p className={`lanc-nature dep-soma ${Math.abs(soma - 100) > 0.01 ? 'mal' : ''}`} role="status">Soma: {String(soma).replace('.', ',')}%{Math.abs(soma - 100) > 0.01 ? ' (tem de dar 100%)' : ''}</p>
                          </>
                        )
                      })()}
                </div>
              )}

              {deps.map((d: any, i: number) => {
                const muda = (x: any) => setDeps(ds => ds.map((y, j) => j === i ? { ...y, ...x } : y))
                const outros = deps.filter((o: any) => o.id !== d.id)
                return (
                  <div key={d.id} className="dep-regra">
                    <div className="dep-cab">
                      <strong>{d.name}</strong>
                      {deps.length > 1 && (
                        <button className="btn-ghost btn-sm dep-desligar" disabled={busy} onClick={() => setAsk({
                          text: `Desligar ${d.name}?`,
                          detail: 'Deixa de aparecer para lançar e sai da divisão das despesas de toda a oficina, que volta a ser por igual entre os que ficam. O que já lá foi lançado não se perde, e podes voltar a ligá-lo.',
                          yes: 'Desligar', run: () => ligarDep(d, false) })}>Desligar</button>
                      )}
                    </div>
                    {outros.length > 0 && (
                      <div className="dep-linha">
                        <label htmlFor={`dep-p-${d.id}`}>Passa</label>
                        <div className="dias-in">
                          <input id={`dep-p-${d.id}`} inputMode="decimal" aria-label={`Percentagem que ${d.name} passa a outro departamento`} value={d.pctTxt} onChange={e => muda({ pctTxt: e.target.value.replace(/[^0-9.,]/g, '') })} placeholder="0" /><span>%</span>
                          <select className="dep-base" aria-label={`A percentagem que ${d.name} passa é sobre o lucro ou sobre a receita`} value={d.shareOutBase || 'profit'} onChange={e => muda({ shareOutBase: e.target.value })}>
                            <option value="profit">do lucro</option>
                            <option value="revenue">da receita</option>
                          </select>
                          <span>a</span>
                          <select className="dep-para" aria-label={`Departamento que recebe a parte de ${d.name}`} value={d.shareOutTo || ''} onChange={e => muda({ shareOutTo: e.target.value || null })}>
                            <option value="">—</option>
                            {outros.map((o: any) => <option key={o.id} value={o.id}>{o.name}</option>)}
                          </select>
                        </div>
                      </div>
                    )}
                    <div className="dep-linha">
                      <label htmlFor={`dep-c-${d.id}`}>Comissão sobre o lucro</label>
                      <div className="dias-in"><input id={`dep-c-${d.id}`} inputMode="decimal" aria-label={`Comissão sobre o lucro de ${d.name}, em percentagem`} value={d.comTxt} onChange={e => muda({ comTxt: e.target.value.replace(/[^0-9.,]/g, '') })} placeholder="0" /><span>%</span></div>
                    </div>
                  </div>
                )
              })}
              <div className="lanc-acoes"><button className="btn-primary lanc-guardar" disabled={busy} onClick={guardarDeps}>{busy ? 'A guardar…' : 'Guardar departamentos'}</button></div>

              {depsOff.length > 0 && (
                <div className="dep-off">
                  <div className="chip-group-t">Desligados</div>
                  {depsOff.map((x: any) => (
                    <div key={x.id} className="cat-linha off">
                      <span className="cat-nome">{x.name}</span>
                      <button className="btn-ghost btn-sm" disabled={busy} onClick={() => ligarDep(x, true)}>Ligar</button>
                    </div>
                  ))}
                </div>
              )}
              {!novoDep ? (
                <button className="chip chip-mais dep-novo" style={{ marginTop: 12 }} onClick={() => setNovoDep({ name: '', tracksVehicles: true })}><i className="ti ti-plus" aria-hidden="true"></i> Novo departamento</button>
              ) : (
                <div className="lanc-bloco dep-novo-form">
                  <h2 className="sec-title">Novo departamento</h2>
                  <label className="fl" htmlFor="nd-nome">Nome</label>
                  <input id="nd-nome" value={novoDep.name} maxLength={40} onChange={e => setNovoDep({ ...novoDep, name: e.target.value })} placeholder="ex.: Chapa e pintura" />
                  <div className="regra" style={{ marginTop: 8 }}>
                    <div><strong>Trabalha em carros</strong><span>Os lançamentos deste departamento podem ser ligados a um carro.</span></div>
                    <Sw on={novoDep.tracksVehicles} onChange={v => setNovoDep({ ...novoDep, tracksVehicles: v })} label="Este departamento trabalha em carros" />
                  </div>
                  <div className="lanc-acoes">
                    <button className="btn-factura" onClick={() => setNovoDep(null)}>Cancelar</button>
                    <button className="btn-primary lanc-guardar" disabled={busy || novoDep.name.trim().length < 2} onClick={criarDep}>Criar departamento</button>
                  </div>
                </div>
              )}

              <div className="dep-pessoal">
                <div className="chip-group-t" id="dep-pes-t">Salários e bónus</div>
                <p className="hint" style={{ margin: '0 0 8px' }}>As categorias marcadas ficam fora da linha «Antes dos salários» das Contas do mês. É sobre essa linha que se calculam a comissão e o que um departamento passa a outro.</p>
                <div className="chips" role="group" aria-labelledby="dep-pes-t">
                  {cats.filter((c: any) => c.flow === 'cost' && c.active && (maisPessoal || c.staff_cost || c.group_name === 'Pessoal')).map((c: any) => (
                    <button key={c.id} className={`chip ${c.staff_cost ? 'on' : ''}`} aria-pressed={!!c.staff_cost} onClick={() => mudarCat(c, { staffCost: !c.staff_cost })}>{c.name}</button>
                  ))}
                  {!maisPessoal && cats.some((c: any) => c.flow === 'cost' && c.active && !c.staff_cost && c.group_name !== 'Pessoal') && (
                    <button className="chip chip-mais" onClick={() => setMaisPessoal(true)}>Outras categorias…</button>
                  )}
                </div>
              </div>
              <p className="hint" style={{ margin: '12px 0 0' }}>«Passa» serve para quando a equipa de um departamento trabalha para outro: a parte indicada, do lucro desse departamento ou da receita, sai da conta de um e entra na do outro. Sem lucro, não passa nada. O lucro de um departamento, para a passagem e para a comissão, é o que ele recebeu menos os custos dele e menos a parte dele nas despesas de toda a oficina, antes dos salários e dos bónus, pelo dinheiro que entrou no mês. Deixa vazio o que não se aplica.</p>
            </div>
          )}

          {podeCats && (
            <div className="lanc-card" style={{ marginTop: 16 }}>
              <div className="lanc-lista-head" style={{ margin: '0 0 4px' }}>
                <h2 className="sec-title">Categorias de lançamento</h2>
                <button className="btn-ghost btn-sm" onClick={() => setVerInactivas(!verInactivas)}>{verInactivas ? 'Esconder desactivadas' : 'Ver desactivadas'}</button>
              </div>
              <p className="hint" style={{ margin: '0 0 12px' }}>O interruptor decide se a <strong>equipa</strong> pode lançar nessa categoria. Tu podes sempre usar todas.</p>
              {([['cost', 'Gastos'], ['revenue', 'Recebimentos']] as const).map(([flow, tit]) => (
                <div key={flow} className="cat-flow">
                  <div className="cat-flow-t">{tit}</div>
                  {gruposDe(flow).map(([g, lista]) => (
                    <div key={g} className="cat-grupo">
                      <div className="chip-group-t">{g}</div>
                      {lista.map((c: any) => (
                        <div key={c.id} className={`cat-linha ${c.active ? '' : 'off'}`}>
                          <span className="cat-nome">{c.name}{!c.active && <em> · desactivada</em>}</span>
                          {c.active
                            ? <><span className="cat-eq">{c.team_visible ? 'Equipa pode' : 'Só tu'}</span><Sw on={!!c.team_visible} onChange={v => mudarCat(c, { teamVisible: v })} label={`A equipa pode lançar em ${c.name}`} />
                                <button className="btn-icon" aria-label={`Desactivar ${c.name}`} title="Desactivar" onClick={() => mudarCat(c, { active: false })}><i className="ti ti-eye-off" aria-hidden="true"></i></button></>
                            : <button className="btn-ghost btn-sm" onClick={() => mudarCat(c, { active: true })}>Reactivar</button>}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              ))}
              {!nova ? (
                <button className="chip chip-mais" style={{ marginTop: 12 }} onClick={() => setNova({ flow: 'cost', groupName: '', name: '', nature: 'variable', teamVisible: false })}><i className="ti ti-plus" aria-hidden="true"></i> Nova categoria</button>
              ) : (
                <div className="lanc-bloco">
                  <h2 className="sec-title">Nova categoria</h2>
                  <div className="seg" style={{ marginBottom: 10 }}>
                    <button className={nova.flow === 'cost' ? 'on' : ''} onClick={() => setNova({ ...nova, flow: 'cost' })}>Gasto</button>
                    <button className={nova.flow === 'revenue' ? 'on' : ''} onClick={() => setNova({ ...nova, flow: 'revenue' })}>Recebimento</button>
                  </div>
                  <label className="fl" htmlFor="nc-nome">Nome</label>
                  <input id="nc-nome" value={nova.name} onChange={e => setNova({ ...nova, name: e.target.value })} placeholder="ex.: Lavagem" />
                  <label className="fl" htmlFor="nc-grupo" style={{ marginTop: 10 }}>Grupo</label>
                  <input id="nc-grupo" list="nc-grupos" value={nova.groupName} onChange={e => setNova({ ...nova, groupName: e.target.value })} placeholder="ex.: Operação" />
                  <datalist id="nc-grupos">{nomesGrupo.map(g => <option key={g} value={g} />)}</datalist>
                  {nova.flow === 'cost' && (
                    <div className="chips" style={{ marginTop: 10 }}>
                      <button className={`chip ${nova.nature === 'variable' ? 'on' : ''}`} onClick={() => setNova({ ...nova, nature: 'variable' })}>Custo variável</button>
                      <button className={`chip ${nova.nature === 'fixed' ? 'on' : ''}`} onClick={() => setNova({ ...nova, nature: 'fixed' })}>Custo fixo (todos os meses)</button>
                    </div>
                  )}
                  <div className="regra" style={{ marginTop: 12 }}>
                    <div><strong>A equipa pode lançar nesta categoria</strong></div>
                    <Sw on={!!nova.teamVisible} onChange={v => setNova({ ...nova, teamVisible: v })} label="A equipa pode lançar nesta categoria" />
                  </div>
                  <div className="lanc-acoes">
                    <button className="btn-factura" onClick={() => setNova(null)}>Cancelar</button>
                    <button className="btn-primary lanc-guardar" disabled={nova.name.trim().length < 2 || nova.groupName.trim().length < 2} onClick={criarCat}>Criar categoria</button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
      <ConfirmBox ask={ask} onYes={() => ask?.run?.()} onNo={() => setAsk(null)} />
    </main>
  )
}

// ── DIAGNÓSTICO: QUEIXAS → VERIFICAÇÕES → CAUSAS (v109) ──────
// Queixa = o que o cliente reclama ou a equipa viu. Verificação = o
// que se foi ver, com resultado, notas e fotos. Causa = o que está
// realmente avariado; marca as queixas que explica e é dela que sai
// o que há a fazer.
function DiagBoard({ joId, data, edit, load, say, onPhoto, onDeleteProblem, legacy }: {
  joId: string; data: any; edit: boolean; load: () => Promise<any> | void; say: (k: 'err' | 'ok', t: string) => void
  onPhoto: (url: string) => void; onDeleteProblem: (pid: string) => void
  legacy: { toService: (p: any) => void; dismiss: (pid: string) => void; reopen: (pid: string) => void }
}) {
  const podeGerir = useSession(s => s.can('os:manage'))
  const problems: any[] = data?.problems || [], checks: any[] = data?.checks || [], causes: any[] = data?.causes || [], services: any[] = data?.services || []
  const [novaQ, setNovaQ] = useState(''); const [origem, setOrigem] = useState<'team' | 'customer'>('team')
  const [novaV, setNovaV] = useState<Record<string, string>>({})
  const [causa, setCausa] = useState<any>(null)        // { id?, description, note, problemIds: string[] }
  const [semCausa, setSemCausa] = useState<any>(null)  // { pid, reason }
  const [busy, setBusy] = useState(false)
  const fotoRef = useRef<HTMLInputElement>(null); const fotoPara = useRef<string | null>(null)

  const chamar = async (url: string, body?: any, method = 'POST') => {
    if (busy) return false
    setBusy(true)
    try { await api(url, { method, body: body !== undefined ? JSON.stringify(body) : undefined }); await load(); return true }
    catch (e: any) { say('err', e?.message || 'Não foi possível guardar.'); return false }
    finally { setBusy(false) }
  }
  const causasDe = (pid: string) => causes.filter(c => (c.problemIds || []).includes(pid))
  const antiga = (p: any) => p.status === 'converted' || p.status === 'dismissed'
  // (v123) o que o cliente PEDE não é uma avaria: um pedido não precisa de causa
  const pedido = (p: any) => p.kind === 'request'
  const resolvida = (p: any) => antiga(p) || pedido(p) || causasDe(p.id).length > 0 || !!p.no_cause_reason
  const porResolver = problems.filter(p => !resolvida(p)).length
  const curto = (t: string) => (t || '').length > 34 ? t.slice(0, 32).trim() + '…' : t

  const addQueixa = async () => {
    if (novaQ.trim().length < 2) return
    if (await chamar(`/api/v1/os/${joId}/problems`, { description: novaQ.trim(), origin: origem })) setNovaQ('')
  }
  const addVerif = async (pid: string) => {
    const t = (novaV[pid] || '').trim(); if (t.length < 2) return
    if (await chamar(`/api/v1/os/problems/${pid}/checks`, { title: t })) setNovaV(v => ({ ...v, [pid]: '' }))
  }
  const enviarFoto = async (f: File | undefined) => {
    const cid = fotoPara.current; if (!f || !cid) return
    try {
      const img = await compressImage(f, 1600, 0.75)
      const b64 = await new Promise<string>((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.onerror = () => rej(new Error('leitura')); fr.readAsDataURL(img) })
      await chamar(`/api/v1/os/checks/${cid}/photos`, { imageBase64: b64 })
    } catch { say('err', 'Não foi possível juntar a fotografia.') }
  }
  const guardarCausa = async () => {
    if (!causa || causa.description.trim().length < 2) return
    const body = { description: causa.description.trim(), note: causa.note?.trim() || null, problemIds: causa.problemIds }
    if (await chamar(causa.id ? `/api/v1/os/causes/${causa.id}` : `/api/v1/os/${joId}/causes`, body)) setCausa(null)
  }
  const alternarQ = (pid: string) => setCausa((c: any) => ({ ...c, problemIds: c.problemIds.includes(pid) ? c.problemIds.filter((x: string) => x !== pid) : [...c.problemIds, pid] }))

  return (
    <div className="diag">
      <input ref={fotoRef} type="file" accept="image/*" capture="environment" hidden onChange={e => { enviarFoto(e.target.files?.[0]); e.target.value = '' }} />

      {/* ── QUEIXAS ─────────────────────────────────────────── */}
      <div className="diag-head">
        <h2 className="sec-title">1 · Queixas e observações</h2>
        {edit && porResolver > 0 && <span className="pill ph-quote">{porResolver} sem causa</span>}
      </div>
      <div className="prob-list">
        {problems.length === 0 && <p className="empty">Sem queixas registadas.</p>}
        {problems.map((p: any) => {
          const vs = checks.filter(c => c.problem_id === p.id), cs = causasDe(p.id)
          return (
            <div key={p.id} className={`prob-card queixa ${edit && !resolvida(p) ? 'aberta' : ''}`}>
              <div className="prob-head">
                <span className={`prob-origin ${pedido(p) ? 'o-request' : `o-${p.origin}`}`}>{pedido(p) ? 'Pedido' : p.origin === 'customer' ? 'Cliente' : 'Equipa'}</span>
                <span className="prob-desc">{p.description}</span>
                {edit && podeGerir && <button className="prob-x" aria-label={pedido(p) ? 'Apagar pedido' : 'Apagar queixa'} onClick={() => onDeleteProblem(p.id)}><i className="ti ti-x" aria-hidden="true"></i></button>}
              </div>
              {p.diagnosis && <div className="prob-diag-view">{p.diagnosis}</div>}
              {(p.photos || []).length > 0 && (
                <div className="prob-photos">{p.photos.map((ph: any) => ph.url && <div key={ph.id} className="prob-photo" onClick={() => onPhoto(ph.url)}><img src={ph.url} alt="evidência" /></div>)}</div>
              )}

              {(vs.length > 0 || (edit && !pedido(p))) && <div className="verif-t0">O que se verificou</div>}
              {vs.map((v: any) => (
                <div key={v.id} className={`verif ${v.done ? 'feita' : ''}`}>
                  <button className="verif-ck" role="checkbox" aria-checked={v.done} aria-label={`${v.title}: ${v.done ? 'feita' : 'por fazer'}`} disabled={!edit}
                    onClick={() => chamar(`/api/v1/os/checks/${v.id}`, { done: !v.done })}>{v.done && <i className="ti ti-check" aria-hidden="true"></i>}</button>
                  <div className="verif-body">
                    <span className="verif-nome">{v.title}</span>
                    {edit
                      ? <input className="verif-res" aria-label={`Resultado de ${v.title}`} defaultValue={v.result || ''} placeholder="Resultado e notas…"
                          onBlur={e => { if (e.target.value.trim() !== (v.result || '')) chamar(`/api/v1/os/checks/${v.id}`, { result: e.target.value.trim() || null }) }} />
                      : v.result ? <span className="verif-res-ro">{v.result}</span> : null}
                    {(v.photos.length > 0 || edit) && (
                      <div className="verif-fotos">
                        {v.photos.map((ph: any) => <button key={ph.id} className="verif-foto" aria-label="Ver fotografia" onClick={() => onPhoto(ph.url)}><img src={ph.url} alt="" /></button>)}
                        {edit && <button className="verif-foto add" aria-label={`Juntar fotografia a ${v.title}`} onClick={() => { fotoPara.current = v.id; fotoRef.current?.click() }}><i className="ti ti-camera" aria-hidden="true"></i></button>}
                      </div>
                    )}
                    {v.done && v.done_by_name && <span className="verif-quem">Feita por {v.done_by_name}</span>}
                  </div>
                  {edit && <button className="prob-x" aria-label={`Apagar verificação ${v.title}`} onClick={() => chamar(`/api/v1/os/checks/${v.id}`, undefined, 'DELETE')}><i className="ti ti-x" aria-hidden="true"></i></button>}
                </div>
              ))}
              {edit && !pedido(p) && (
                <div className="verif-add">
                  <input value={novaV[p.id] || ''} onChange={e => setNovaV(v => ({ ...v, [p.id]: e.target.value }))} aria-label="Nova verificação" placeholder="Acrescentar verificação…"
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addVerif(p.id) } }} />
                  <button className="btn-icon" aria-label="Acrescentar verificação" disabled={busy || (novaV[p.id] || '').trim().length < 2} onClick={() => addVerif(p.id)}><i className="ti ti-plus" aria-hidden="true"></i></button>
                </div>
              )}

              {/* Conclusão desta queixa */}
              <div className="queixa-fim">
                {cs.map((c: any) => <div key={c.id} className="queixa-causa"><i className="ti ti-arrow-right" aria-hidden="true"></i><span><small>Causa</small>{c.description}</span></div>)}
                {p.no_cause_reason && (
                  <div className="queixa-causa sem"><i className="ti ti-help-circle" aria-hidden="true"></i><span><small>Sem causa encontrada</small>{p.no_cause_reason}</span>
                    {edit && <button className="prob-undo" onClick={() => chamar(`/api/v1/os/problems/${p.id}/no-cause`, { reason: '' })}>Anular</button>}</div>
                )}
                {pedido(p) && !antiga(p) && (
                  <div className="queixa-causa pedido"><i className="ti ti-message-2" aria-hidden="true"></i><span><small>Pedido do cliente</small>Não é uma avaria: não precisa de causa.</span>
                    {edit && <button className="prob-undo" onClick={() => chamar(`/api/v1/os/problems/${p.id}/kind`, { kind: 'complaint' })}>É uma queixa</button>}</div>
                )}
                {p.status === 'converted' && <div className="prob-decided ok"><i className="ti ti-arrow-right" aria-hidden="true"></i> Virou serviço: {p.service_name}</div>}
                {p.status === 'dismissed' && (
                  <div className="prob-decided no"><div><i className="ti ti-ban" aria-hidden="true"></i> Dispensado: {p.dismiss_reason}</div>
                    {podeGerir && <button className="prob-undo" onClick={() => legacy.reopen(p.id)}>Reabrir</button>}</div>
                )}
                {edit && !resolvida(p) && semCausa?.pid !== p.id && (
                  <div className="queixa-acts">
                    <span className="queixa-falta"><i className="ti ti-alert-triangle" aria-hidden="true"></i> Falta a causa</span>
                    <button className="btn-ghost btn-sm" onClick={() => setSemCausa({ pid: p.id, reason: '' })}>Sem causa encontrada</button>
                    <button className="btn-primary btn-sm" onClick={() => setCausa({ description: '', note: '', problemIds: [p.id] })}>Registar a causa</button>
                  </div>
                )}
                {edit && !resolvida(p) && semCausa?.pid !== p.id && cs.length === 0 && (
                  <button className="queixa-pedido" disabled={busy} onClick={() => chamar(`/api/v1/os/problems/${p.id}/kind`, { kind: 'request' })}>Não é uma avaria? É um pedido do cliente</button>
                )}
                {edit && semCausa?.pid === p.id && (
                  <div className="queixa-sem">
                    <label className="fl" htmlFor={`sc-${p.id}`}>O que se verificou e porque não se encontrou causa</label>
                    <input id={`sc-${p.id}`} value={semCausa.reason} onChange={e => setSemCausa({ ...semCausa, reason: e.target.value })} placeholder="ex.: testado em estrada, não se reproduz" />
                    <div className="rec-nav" style={{ marginTop: 8 }}>
                      <button className="btn-ghost" onClick={() => setSemCausa(null)}>Voltar</button>
                      <button className="btn-primary" disabled={busy || semCausa.reason.trim().length < 3} onClick={async () => { if (await chamar(`/api/v1/os/problems/${p.id}/no-cause`, { reason: semCausa.reason.trim() })) setSemCausa(null) }}>Guardar</button>
                    </div>
                  </div>
                )}
                {/* carros de antes do novo diagnóstico: decisão directa, como era */}
                {!edit && podeGerir && !resolvida(p) && (
                  <div className="prob-decide">
                    <button className="btn-ghost btn-sm" onClick={() => legacy.dismiss(p.id)}>Não fazer</button>
                    <button className="btn-primary btn-sm" onClick={() => legacy.toService(p)}><i className="ti ti-tool" aria-hidden="true"></i> Passar a serviço</button>
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
      {edit && (
        <div className="queixa-nova">
          <div className="seg seg-sm" role="group" aria-label="Origem">
            <button className={origem === 'team' ? 'on' : ''} aria-pressed={origem === 'team'} onClick={() => setOrigem('team')}>A equipa observou</button>
            <button className={origem === 'customer' ? 'on' : ''} aria-pressed={origem === 'customer'} onClick={() => setOrigem('customer')}>O cliente disse</button>
          </div>
          <div className="prob-add">
            <input value={novaQ} onChange={e => setNovaQ(e.target.value)} placeholder="Acrescentar queixa ou observação…" aria-label="Nova queixa" disabled={busy}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addQueixa() } }} />
            <button className="btn-primary" aria-label="Acrescentar queixa" onClick={addQueixa} disabled={busy || novaQ.trim().length < 2}><i className="ti ti-plus" aria-hidden="true"></i></button>
          </div>
        </div>
      )}

      {/* ── CAUSAS ──────────────────────────────────────────── */}
      {(edit || causes.length > 0) && (
        <>
          <div className="diag-head" style={{ marginTop: 26 }}>
            <h2 className="sec-title">2 · Causas encontradas</h2>
          </div>
          {causes.length === 0 && !causa && <p className="hint" style={{ margin: '0 0 10px' }}>Ainda sem causas. Uma causa pode explicar várias queixas ao mesmo tempo.</p>}
          <div className="prob-list">
            {causes.map((c: any) => {
              const svs = services.filter(s => s.cause_id === c.id), qs = problems.filter(p => (c.problemIds || []).includes(p.id))
              if (causa?.id === c.id) return null
              return (
                <div key={c.id} className="prob-card causa">
                  <div className="prob-head">
                    <span className="causa-ic" aria-hidden="true"><i className="ti ti-bulb"></i></span>
                    <span className="prob-desc">{c.description}</span>
                    {edit && <button className="prob-x" aria-label="Editar causa" onClick={() => setCausa({ id: c.id, description: c.description, note: c.note || '', problemIds: [...(c.problemIds || [])] })}><i className="ti ti-pencil" aria-hidden="true"></i></button>}
                    {edit && podeGerir && <button className="prob-x" aria-label="Apagar causa" onClick={() => chamar(`/api/v1/os/causes/${c.id}`, undefined, 'DELETE')}><i className="ti ti-x" aria-hidden="true"></i></button>}
                  </div>
                  {c.note && <div className="prob-diag-view">{c.note}</div>}
                  <div className="causa-linha"><small>Explica</small>
                    {qs.length === 0 ? <span className="causa-vazio">Nenhuma queixa ligada</span> : <div className="chips">{qs.map(q => <span key={q.id} className="chip-ro">{curto(q.description)}</span>)}</div>}
                  </div>
                  <div className="causa-linha"><small>O que há a fazer</small>
                    {svs.length === 0 ? <span className="causa-vazio">{podeGerir && edit ? 'Ainda nada. Acrescenta os serviços que resolvem esta causa.' : 'Ainda sem serviços definidos.'}</span>
                      : <div className="causa-svs">{svs.map(s => <span key={s.id}><i className="ti ti-tool" aria-hidden="true"></i> {s.type_name}</span>)}</div>}
                  </div>
                  {edit && podeGerir && <AddService joId={joId} causeId={c.id} rotulo="Acrescentar serviço para esta causa" serviceTypes={data?.serviceTypes || []} onAdded={() => load()} say={say} />}
                </div>
              )
            })}
          </div>
          {edit && causa && (
            <div className="lanc-card causa-form">
              <h2 className="sec-title">{causa.id ? 'Editar causa' : 'Nova causa'}</h2>
              <label className="fl" htmlFor="ca-desc">O que está realmente avariado</label>
              <input id="ca-desc" value={causa.description} onChange={e => setCausa({ ...causa, description: e.target.value })} placeholder="ex.: bomba de alta pressão com fuga" autoFocus />
              <label className="fl" htmlFor="ca-nota" style={{ marginTop: 10 }}>Notas (opcional)</label>
              <textarea id="ca-nota" rows={2} value={causa.note} onChange={e => setCausa({ ...causa, note: e.target.value })} />
              <div className="fl" style={{ marginTop: 10 }}>Que queixas explica?</div>
              <div className="chips">
                {problems.filter(p => !antiga(p)).map(p => (
                  <button key={p.id} className={`chip ${causa.problemIds.includes(p.id) ? 'on' : ''}`} aria-pressed={causa.problemIds.includes(p.id)} onClick={() => alternarQ(p.id)}>{curto(p.description)}</button>
                ))}
              </div>
              <div className="lanc-acoes">
                <button className="btn-factura" onClick={() => setCausa(null)}>Cancelar</button>
                <button className="btn-primary lanc-guardar" disabled={busy || causa.description.trim().length < 2} onClick={guardarCausa}>{causa.id ? 'Guardar alterações' : 'Guardar causa'}</button>
              </div>
            </div>
          )}
          {edit && !causa && <button className="chip chip-mais" onClick={() => setCausa({ description: '', note: '', problemIds: [] })}><i className="ti ti-plus" aria-hidden="true"></i> Nova causa</button>}
        </>
      )}
    </div>
  )
}

// ── ORÇAMENTO (v110) ─────────────────────────────────────────
// O dono prepara: mão-de-obra por horas (ou preço fixo), peças e
// outras linhas. A app não deixa enviar com coisas esquecidas.
// Enviar grava a versão; o cliente aprova tudo ou pede alterações.
// A gestão vê o estado e regista a resposta — sem ver valores.
const lerValor = (v: any): number | null => { const s = String(v ?? '').trim().replace(/\s/g, '').replace(',', '.'); if (s === '') return null; const n = parseFloat(s); return isNaN(n) ? null : n }
function QuoteTab({ joId, say, onChanged }: { joId: string; say: (k: 'err' | 'ok', t: string) => void; onChanged: () => void }) {
  const podeGerir = useSession(s => s.can('os:manage'))
  const [q, setQ] = useState<any>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [ed, setEd] = useState<Record<string, string>>({})          // valores a meio de escrever
  const [modo, setModo] = useState<Record<string, 'horas' | 'fixo'>>({})
  const [nova, setNova] = useState<{ label: string; amount: string } | null>(null)
  const [resp, setResp] = useState<any>(null)                        // { tipo: 'ok' | 'alt', via, note }
  const [verAntigas, setVerAntigas] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const load = () => api(`/api/v1/os/${joId}/quote`).then(r => { setQ(r); setEd({}) }).catch((e: any) => setErro(e?.message || 'Não foi possível carregar o orçamento.'))
  useEffect(() => { load() }, [joId])

  const chamar = async (url: string, body?: any, method = 'POST', depois?: () => void) => {
    setBusy(true)
    try { const r = await api(url, { method, body: body !== undefined ? JSON.stringify(body) : undefined }); await load(); depois?.(); return r }
    catch (e: any) { say('err', e?.message || 'Não foi possível guardar.'); await load(); return null }
    finally { setBusy(false) }
  }
  const pdf = async (version?: number) => {
    try { const r = await api(`/api/v1/os/${joId}/quote/pdf${version ? `?version=${version}` : ''}`); if (r.url) window.open(r.url, '_blank') }
    catch (e: any) { say('err', e?.message || 'Não foi possível gerar o PDF.') }
  }
  const enviarFicheiros = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy(true)
    for (const f of Array.from(files)) {
      try {
        const ePdf = f.type === 'application/pdf'
        if (!ePdf && !f.type.startsWith('image/')) continue
        const blob = ePdf ? f : await compressImage(f, 1800, 0.8)
        const b64 = await new Promise<string>((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.onerror = () => rej(new Error('leitura')); fr.readAsDataURL(blob) })
        await api(`/api/v1/os/${joId}/quote/files`, { method: 'POST', body: JSON.stringify({ fileBase64: b64, fileName: f.name, contentType: ePdf ? 'application/pdf' : 'image/jpeg' }) })
      } catch (e: any) { say('err', e?.message || `"${f.name}" não subiu.`) }
    }
    setBusy(false); load()
  }

  if (erro && !q) return <div className="banner err">{erro}</div>
  if (!q) return <p className="empty">A carregar…</p>
  const d = q.draft, ultima = q.versions[0], enviada = q.status === 'quote_sent'
  const fase = q.status === 'awaiting_quote' ? 'preparar' : enviada ? 'enviado' : ['approved', 'in_progress', 'quality_check', 'ready', 'delivered'].includes(q.status) ? 'depois' : 'antes'
  const dataPt = (s: string) => new Date(s).toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
  const v = (k: string, actual: any) => ed[k] !== undefined ? ed[k] : (actual != null ? String(Number(actual)) : '')
  const mudou = (k: string, actual: any) => ed[k] !== undefined && lerValor(ed[k]) !== (actual != null ? Number(actual) : null)
  const modoDe = (s: any): 'horas' | 'fixo' => modo[s.id] || (s.labor_hours != null ? 'horas' : s.price != null ? 'fixo' : 'horas')

  // (v127) Uma peça no orçamento: o preço escreve-se POR UNIDADE e a linha vale quantidade × preço unitário.
  // Com uma unidade só, a linha fica como era (um campo). Uma linha antiga sem preço unitário mostra o preço ÷ quantidade.
  const linhaPeca = (i: any, parado = false) => {
    const k = 'i' + i.id, qn = Number(i.qty) > 0 ? Number(i.qty) : 1
    const unActual = i.unit_price != null ? Number(i.unit_price) : i.price != null ? Math.round(Number(i.price) / qn * 100) / 100 : null
    const un = lerValor(v(k, unActual))
    const total = ed[k] !== undefined ? (un != null ? Math.round(qn * un * 100) / 100 : null) : (i.price != null ? Number(i.price) : null)
    return (
      <div key={i.id} className={`orc-linha ${qn !== 1 ? 'orc-peca' : ''} ${i.price == null ? 'falta' : ''}`} onBlur={() => { if (!parado && mudou(k, unActual)) chamar(`/api/v1/os/items/${i.id}/price`, { unitPrice: lerValor(ed[k]) }) }}>
        <span>{i.label}{i.stock_item_id ? <em> · do stock</em> : null}{qn === 1 && i.qty && i.unit ? <em> · {fmtQtd(i.qty)} {i.unit}</em> : null}</span>
        {qn !== 1 && <span className="orc-peca-q">{fmtQtd(qn)}{i.unit ? ' ' + i.unit : ''} ×</span>}
        <div className="orc-val">{parado ? <strong>{unActual != null ? fmtMT(unActual) : '—'}</strong> : <MoneyInput value={v(k, unActual)} onChange={x => setEd(e => ({ ...e, [k]: x }))} placeholder={qn !== 1 ? 'Preço un.' : 'Preço'} />}</div>
        {qn !== 1 && <strong className="orc-peca-t">{total != null ? fmtMT(total) : '—'}</strong>}
      </div>
    )
  }

  const resumoVersao = (ver: any) => {
    const s = typeof ver.snapshot === 'string' ? JSON.parse(ver.snapshot) : ver.snapshot
    if (!s) return null
    return (
      <div className="orc-ro">
        {(s.services || []).map((sv: any) => {
          const its = (s.items || []).filter((i: any) => i.job_service_id === sv.id)
          return (
            <div key={sv.id} className="orc-ro-svc">
              <div className="orc-ro-l t"><span>{sv.type_name}</span><strong>{fmtMT((Number(sv.price) || 0) + its.reduce((a: number, i: any) => a + (Number(i.price) || 0), 0))}</strong></div>
              <div className="orc-ro-l"><span>Mão-de-obra{sv.labor_hours != null ? ` (${Number(sv.labor_hours)} h)` : ''}</span><span>{fmtMT(sv.price)}</span></div>
              {its.map((i: any) => <div key={i.id} className="orc-ro-l"><span>{i.label}{i.qty ? ` — ${fmtQtd(i.qty)}${i.unit ? ' ' + i.unit : ''}` : ''}{i.unit_price != null && Number(i.qty) > 0 && Number(i.qty) !== 1 ? ` × ${fmtMT(i.unit_price)}` : ''}</span><span>{fmtMT(i.price)}</span></div>)}
            </div>
          )
        })}
        {(s.lines || []).filter((l: any) => !l.skipped && l.amount != null).map((l: any) => <div key={l.id} className="orc-ro-l t"><span>{l.label}</span><strong>{fmtMT(l.amount)}</strong></div>)}
        {s.vatRate ? (<>
          <div className="orc-ro-l t"><span>Subtotal (sem IVA)</span><strong>{fmtMT(s.subtotal)}</strong></div>
          <div className="orc-ro-l t"><span>IVA ({Number(s.vatRate)}%)</span><strong>{fmtMT(s.vat)}</strong></div>
        </>) : null}
        <div className="orc-total"><span>{s.vatRate ? 'Total com IVA' : Number(s.workshopVatRate) > 0 ? 'Total (sem IVA)' : 'Total'}</span><strong>{fmtMT(ver.total)}</strong></div>
      </div>
    )
  }
  const estadoVersao = (ver: any) => ver.status === 'approved' ? `Aprovado${ver.decided_via ? ' por ' + ver.decided_via : ''} · ${dataPt(ver.decided_at)}${ver.decided_by_name ? ' · registado por ' + ver.decided_by_name : ''}`
    : ver.status === 'changes_requested' ? `O cliente pediu alterações · ${dataPt(ver.decided_at)}` : `Enviado em ${dataPt(ver.sent_at)}${ver.sent_by_name ? ' por ' + ver.sent_by_name : ''} · à espera de resposta`

  return (
    <div className="orc">
      {/* Estado */}
      <div className={`orc-estado e-${fase}`}>
        <i className={`ti ${fase === 'depois' ? 'ti-circle-check' : fase === 'enviado' ? 'ti-send' : 'ti-pencil'}`} aria-hidden="true"></i>
        <div>
          <strong>{fase === 'antes' ? 'O diagnóstico ainda não foi fechado' : fase === 'preparar' ? (ultima ? `A preparar a versão ${ultima.version + 1}` : 'Orçamento por preparar') : fase === 'enviado' ? `Versão ${ultima?.version} enviada ao cliente` : ultima ? `Versão ${ultima.version} aprovada` : 'Sem orçamento registado'}</strong>
          <span>{fase === 'antes' ? (q.canPrice ? 'Já podes ir pondo preços; só se envia depois de o diagnóstico estar fechado.' : 'O orçamento é preparado pelo dono depois do diagnóstico.')
            : fase === 'preparar' ? (ultima?.status === 'changes_requested' ? `O cliente pediu: «${ultima.decided_note}»` : q.canPrice ? 'Preenche os valores e dá-o como enviado quando o mandares ao cliente.' : 'O dono está a preparar o orçamento.')
            : ultima ? estadoVersao(ultima) : 'Este carro avançou sem orçamento registado na app.'}</span>
        </div>
      </div>

      {/* Resposta do cliente */}
      {enviada && podeGerir && !resp && (
        <div className="orc-resp">
          <button className="btn-next fraco" onClick={() => setResp({ tipo: 'alt', via: '', note: '' })}>O cliente pediu alterações</button>
          <button className="btn-next" onClick={() => setResp({ tipo: 'ok', via: '', note: '' })}>O cliente aprovou</button>
        </div>
      )}
      {enviada && resp && (
        <div className="lanc-card orc-resp-form">
          <h2 className="sec-title">{resp.tipo === 'ok' ? 'O cliente aprovou o orçamento inteiro' : 'O que o cliente quer alterar?'}</h2>
          {resp.tipo === 'ok' && (
            <>
              <div className="fl">Por que via?</div>
              <div className="chips">{(q.vias || []).map((x: string) => <button key={x} className={`chip ${resp.via === x ? 'on' : ''}`} aria-pressed={resp.via === x} onClick={() => setResp({ ...resp, via: x })}>{x}</button>)}</div>
            </>
          )}
          <label className="fl" htmlFor="orc-nota" style={{ marginTop: 10 }}>{resp.tipo === 'ok' ? 'Nota (opcional)' : 'Escreve o pedido do cliente'}</label>
          <textarea id="orc-nota" rows={2} value={resp.note} onChange={e => setResp({ ...resp, note: e.target.value })} placeholder={resp.tipo === 'ok' ? '' : 'ex.: tirar a limpeza do EGR, ver alternativa mais barata para os discos'} />
          {resp.tipo === 'alt' && <div className="lanc-nature">O orçamento volta ao dono, que prepara uma versão nova. A actual fica no histórico.</div>}
          <div className="lanc-acoes">
            <button className="btn-factura" onClick={() => setResp(null)}>Voltar</button>
            <button className="btn-primary lanc-guardar" disabled={busy || (resp.tipo === 'ok' ? !resp.via : resp.note.trim().length < 3)}
              onClick={async () => { const r = await chamar(`/api/v1/os/${joId}/quote/${resp.tipo === 'ok' ? 'approve' : 'changes'}`, { via: resp.via || undefined, note: resp.note.trim() || null }); if (r) { setResp(null); onChanged(); say('ok', resp.tipo === 'ok' ? 'Aprovação registada. O carro passa para o trabalho.' : 'Pedido registado. O orçamento voltou ao dono.') } }}>
              {resp.tipo === 'ok' ? 'Registar aprovação' : 'Registar pedido'}
            </button>
          </div>
        </div>
      )}

      {/* Versão enviada / aprovada (só o dono vê valores) */}
      {q.canPrice && (fase === 'enviado' || fase === 'depois') && ultima && (
        <>
          <div className="diag-head" style={{ marginTop: 18 }}><h2 className="sec-title">Versão {ultima.version}</h2>
            <button className="btn-ghost btn-sm" onClick={() => pdf(ultima.version)}><i className="ti ti-file-type-pdf" aria-hidden="true"></i> PDF</button></div>
          {resumoVersao(ultima)}
          {/* (v127) Peças juntas depois de o cliente aprovar: não estavam no que ele viu, e entram no total a pagar. */}
          {fase === 'depois' && ultima.status === 'approved' && d && (() => {
            const snap = typeof ultima.snapshot === 'string' ? JSON.parse(ultima.snapshot) : ultima.snapshot
            const vistas = new Set((snap?.items || []).map((x: any) => x.id))
            const extras = (d.items || []).filter((x: any) => !vistas.has(x.id))
            if (!extras.length) return null
            const soma = extras.reduce((a: number, x: any) => a + (Number(x.price) || 0), 0), parado = q.status === 'delivered'
            return (
              <div className="orc-extras">
                <div className="diag-head" style={{ marginTop: 18 }}><h2 className="sec-title">Peças juntas depois da aprovação</h2></div>
                <p className="hint">Não estavam no orçamento que o cliente aprovou. {parado ? 'O carro já saiu: ficam como estão.' : 'Entram no total a pagar: confirma os preços e avisa o cliente.'}</p>
                <div className="orc-svc">{extras.map((x: any) => linhaPeca(x, parado))}</div>
                <div className="orc-total"><span>A mais do que o aprovado{d.vatRate ? ', sem IVA' : ''}</span><strong>{fmtMT(soma)}</strong></div>
              </div>
            )
          })()}
        </>
      )}

      {/* Editor (dono) */}
      {q.canPrice && d && (fase === 'preparar' || fase === 'antes') && (
        <>
          <div className="diag-head" style={{ marginTop: 18 }}><h2 className="sec-title">Serviços e peças</h2><span className="page-head-sub">{fmtMT(d.laborRate)} / hora</span></div>
          {d.services.length === 0 && <p className="hint" style={{ margin: 0 }}>Ainda não há serviços. Criam-se no Diagnóstico, a partir das causas.</p>}
          {d.services.map((s: any) => {
            const m = modoDe(s), its = d.items.filter((i: any) => i.job_service_id === s.id), kh = 'h' + s.id, kf = 'f' + s.id
            const horas = lerValor(v(kh, s.labor_hours))
            return (
              <div key={s.id} className={`orc-svc ${s.price == null ? 'falta' : ''}`}>
                <div className="orc-svc-t">{s.type_name}</div>
                <div className="orc-mo">
                  <span className="orc-mo-l">Mão-de-obra</span>
                  <div className="seg seg-sm" role="group" aria-label={`Como se cobra ${s.type_name}`}>
                    <button className={m === 'horas' ? 'on' : ''} aria-pressed={m === 'horas'} onClick={() => setModo(x => ({ ...x, [s.id]: 'horas' }))}>Por horas</button>
                    <button className={m === 'fixo' ? 'on' : ''} aria-pressed={m === 'fixo'} onClick={() => setModo(x => ({ ...x, [s.id]: 'fixo' }))}>Preço fixo</button>
                  </div>
                </div>
                {m === 'horas' ? (
                  <div className="orc-horas" onBlur={() => { if (mudou(kh, s.labor_hours) || (ed[kh] !== undefined && s.labor_hours == null && horas != null)) chamar(`/api/v1/os/services/${s.id}/labor`, { hours: horas }) }}>
                    <input type="text" inputMode="decimal" aria-label={`Horas de ${s.type_name}`} value={v(kh, s.labor_hours)} placeholder="0" onChange={e => setEd(x => ({ ...x, [kh]: e.target.value.replace(/[^0-9.,]/g, '') }))} />
                    <span>h × {fmtMT(d.laborRate)}</span>
                    <strong>{horas != null ? fmtMT(horas * d.laborRate) : '—'}</strong>
                  </div>
                ) : (
                  <div className="orc-linha" onBlur={() => { if (mudou(kf, s.price) || s.labor_hours != null) chamar(`/api/v1/os/services/${s.id}/labor`, { fixedPrice: lerValor(v(kf, s.price)) }) }}>
                    <span>Preço da mão-de-obra</span>
                    <div className="orc-val"><MoneyInput value={v(kf, s.price)} onChange={x => setEd(e => ({ ...e, [kf]: x }))} placeholder="0,00" /></div>
                  </div>
                )}
                {its.map((i: any) => linhaPeca(i))}
                {its.length === 0 && <div className="orc-sem">Sem peças. Juntam-se no separador Trabalho.</div>}
              </div>
            )
          })}

          <div className="diag-head" style={{ marginTop: 20 }}><h2 className="sec-title">Outras linhas</h2></div>
          <div className="orc-svc">
            {[...d.reminders.map((r: string) => ({ label: r, lembrete: true, l: d.lines.find((x: any) => x.label.toLowerCase() === r.toLowerCase()) })),
              ...d.lines.filter((x: any) => !d.reminders.some((r: string) => r.toLowerCase() === x.label.toLowerCase())).map((x: any) => ({ label: x.label, lembrete: false, l: x }))].map((o: any) => {
              const k = 'l' + o.label, falta = o.lembrete && (!o.l || (!o.l.skipped && o.l.amount == null))
              return (
                <div key={o.label} className={`orc-linha ${falta ? 'falta' : ''} ${o.l?.skipped ? 'na' : ''}`} onBlur={() => { if (!o.l?.skipped && mudou(k, o.l?.amount)) chamar(`/api/v1/os/${joId}/quote/lines`, { label: o.label, amount: lerValor(ed[k]) }) }}>
                  <span>{o.label}{o.l?.skipped && <em> · não se aplica</em>}</span>
                  {!o.l?.skipped && <div className="orc-val"><MoneyInput value={v(k, o.l?.amount)} onChange={x => setEd(e => ({ ...e, [k]: x }))} placeholder="Valor" /></div>}
                  {o.lembrete
                    ? <button className="orc-na" aria-pressed={!!o.l?.skipped} onClick={() => chamar(`/api/v1/os/${joId}/quote/lines`, { label: o.label, skipped: !o.l?.skipped, amount: null })}>{o.l?.skipped ? 'Afinal aplica-se' : 'Não se aplica'}</button>
                    : <button className="btn-icon" aria-label={`Tirar a linha ${o.label}`} onClick={() => chamar(`/api/v1/os/quote/lines/${o.l.id}`, undefined, 'DELETE')}><i className="ti ti-x" aria-hidden="true"></i></button>}
                </div>
              )
            })}
            {nova ? (
              <div className="orc-nova">
                <input aria-label="Nome da linha" value={nova.label} onChange={e => setNova({ ...nova, label: e.target.value })} placeholder="ex.: Transporte de peças" autoFocus />
                <div className="orc-val"><MoneyInput value={nova.amount} onChange={x => setNova({ ...nova, amount: x })} placeholder="Valor" /></div>
                <button className="btn-primary btn-sm" disabled={busy || nova.label.trim().length < 2 || lerValor(nova.amount) == null} onClick={() => chamar(`/api/v1/os/${joId}/quote/lines`, { label: nova.label.trim(), amount: lerValor(nova.amount) }, 'POST', () => setNova(null))}>Juntar</button>
                <button className="btn-icon" aria-label="Cancelar" onClick={() => setNova(null)}><i className="ti ti-x" aria-hidden="true"></i></button>
              </div>
            ) : <button className="lanc-link" onClick={() => setNova({ label: '', amount: '' })}>+ Outra linha</button>}
          </div>

          {/* (v123) Nem todo o trabalho é cobrado com IVA: cada orçamento diz se leva. */}
          {Number(d.workshopVatRate) > 0 && (
            <div className="orc-iva-sw">
              <div><strong>Este orçamento leva IVA</strong><span>{d.chargeVat ? `Somam-se ${Number(d.workshopVatRate)}% ao total.` : 'O cliente paga o valor sem IVA.'}</span></div>
              <Interruptor on={!!d.chargeVat} disabled={busy} label="Este orçamento leva IVA"
                onChange={async (v) => { const r = await chamar(`/api/v1/os/${joId}/quote/vat`, { charge: v }); if (r) { onChanged(); say('ok', v ? 'Orçamento com IVA.' : 'Orçamento sem IVA.') } }} />
            </div>
          )}
          {d.vatRate ? (
            <div className="orc-iva">
              <div><span>Subtotal (sem IVA)</span><strong>{fmtMT(d.subtotal)}</strong></div>
              <div><span>IVA ({Number(d.vatRate)}%)</span><strong>{fmtMT(d.vat)}</strong></div>
            </div>
          ) : null}
          <div className="orc-total grande"><span>{d.vatRate ? 'Total com IVA' : Number(d.workshopVatRate) > 0 ? 'Total (sem IVA)' : 'Total do orçamento'}</span><strong>{fmtMT(d.total)}</strong></div>
          {d.pending.length > 0 && fase === 'preparar' && (
            <div className="orc-pend" role="status">
              <strong><i className="ti ti-alert-triangle" aria-hidden="true"></i> Falta antes de enviar</strong>
              <ul>{d.pending.map((p: string) => <li key={p}>{p}</li>)}</ul>
            </div>
          )}
          <div className="orc-resp">
            <button className="btn-next fraco" disabled={busy} onClick={() => pdf()}><i className="ti ti-file-type-pdf" aria-hidden="true"></i> Ver PDF</button>
            {fase === 'preparar' && <button className="btn-next" disabled={busy || d.pending.length > 0}
              onClick={async () => { const r = await chamar(`/api/v1/os/${joId}/quote/send`, {}); if (r) { onChanged(); say('ok', `Versão ${r.version} gravada como enviada. Envia o PDF ao cliente.`) } }}>Dar como enviado ao cliente</button>}
          </div>
          {fase === 'preparar' && <p className="hint" style={{ margin: '8px 0 0' }}>A app não envia nada ao cliente: grava esta versão e tu mandas o PDF.</p>}
          {/* (v123) O cliente disse que sim ali mesmo: grava a versão já aprovada, sem «enviar» primeiro. */}
          {fase === 'preparar' && !resp && (
            <button className="btn-next fraco orc-ja" disabled={busy || d.pending.length > 0} onClick={() => setResp({ tipo: 'ja', via: 'Presencial', note: '' })}><i className="ti ti-circle-check" aria-hidden="true"></i> O cliente já aprovou: passar ao trabalho</button>
          )}
          {fase === 'preparar' && resp?.tipo === 'ja' && (
            <div className="lanc-card orc-resp-form orc-ja-form">
              <h2 className="sec-title">O cliente já aprovou este orçamento</h2>
              <div className="fl">Por que via?</div>
              <div className="chips">{(q.vias || []).map((x: string) => <button key={x} className={`chip ${resp.via === x ? 'on' : ''}`} aria-pressed={resp.via === x} onClick={() => setResp({ ...resp, via: x })}>{x}</button>)}</div>
              <div className="lanc-nature">Fica gravada a versão {(ultima?.version || 0) + 1}, já aprovada, e o carro passa ao trabalho.</div>
              <div className="lanc-acoes">
                <button className="btn-factura" onClick={() => setResp(null)}>Voltar</button>
                <button className="btn-primary lanc-guardar" disabled={busy || !resp.via}
                  onClick={async () => { const r = await chamar(`/api/v1/os/${joId}/quote/send`, { approved: true, via: resp.via }); if (r) { setResp(null); onChanged(); say('ok', `Versão ${r.version} aprovada. O carro passou ao trabalho.`) } }}>Registar aprovação</button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Histórico */}
      {q.versions.length > (fase === 'preparar' || fase === 'antes' ? 0 : 1) && (
        <>
          <div className="diag-head" style={{ marginTop: 22 }}><h2 className="sec-title">Versões anteriores</h2>
            <button className="btn-ghost btn-sm" aria-expanded={verAntigas} onClick={() => setVerAntigas(!verAntigas)}>{verAntigas ? 'Esconder' : 'Ver'}</button></div>
          {verAntigas && q.versions.slice(fase === 'preparar' || fase === 'antes' ? 0 : 1).map((ver: any) => (
            <div key={ver.id} className="orc-hist">
              <div className="orc-hist-t"><strong>Versão {ver.version}{q.canPrice && ver.total != null ? ` · ${fmtMT(ver.total)}` : ''}</strong>
                {q.canPrice && <button className="btn-ghost btn-sm" onClick={() => pdf(ver.version)}>PDF</button>}</div>
              <span>{estadoVersao(ver)}</span>
              {ver.decided_note && <span>«{ver.decided_note}»</span>}
            </div>
          ))}
        </>
      )}

      {/* Cotações de fornecedores */}
      <div className="diag-head" style={{ marginTop: 22 }}><h2 className="sec-title">Cotações de fornecedores</h2></div>
      <input ref={fileRef} type="file" accept="image/*,application/pdf" multiple hidden onChange={e => { enviarFicheiros(e.target.files); e.target.value = '' }} />
      {q.files.length === 0 && <p className="hint" style={{ margin: '0 0 8px' }}>Guarda aqui os PDF ou as fotos das cotações que recebeste, para ficarem junto do carro.</p>}
      {q.files.length > 0 && (
        <div className="scan-files" style={{ marginBottom: 10 }}>
          {q.files.map((f: any) => (
            <div key={f.id} className="scan-file">
              <a href={f.url || '#'} target="_blank" rel="noreferrer" aria-label={`Abrir ${f.name || 'cotação'}`}>
                {f.type === 'application/pdf' ? <span className="scan-pdf"><i className="ti ti-file-type-pdf" aria-hidden="true"></i></span> : <img src={f.url || ''} alt={f.name || 'Cotação'} />}
              </a>
              <span className="scan-file-n">{f.name || (f.type === 'application/pdf' ? 'PDF' : 'Foto')}</span>
              {(f.mine || q.canPrice) && <button className="scan-file-x" aria-label={`Tirar ${f.name || 'ficheiro'}`} onClick={() => chamar(`/api/v1/os/quote/files/${f.id}`, undefined, 'DELETE')}><i className="ti ti-x" aria-hidden="true"></i></button>}
            </div>
          ))}
        </div>
      )}
      <button className="btn-factura" disabled={busy} onClick={() => fileRef.current?.click()}><i className="ti ti-paperclip" aria-hidden="true"></i> Juntar cotação</button>
    </div>
  )
}

// ── DIAGNÓSTICO ELECTRÓNICO (scan) ───────────────────────────
// Obrigatório em todos os carros (cada oficina pode desligar): PDF
// ou várias fotos. Sem ele — ou sem uma excepção justificada pela
// gestão — o diagnóstico não pode ser submetido.
function ScanBox({ joId, onChanged }: { joId: string; onChanged?: () => void }) {
  const podeGerir = useSession(s => s.can('os:manage'))
  const [d, setD] = useState<any>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [nota, setNota] = useState('')
  const [exc, setExc] = useState<any>(null)             // { reason, note }
  const fotosRef = useRef<HTMLInputElement>(null), pdfRef = useRef<HTMLInputElement>(null)
  const load = () => api(`/api/v1/os/${joId}/scan`).then(r => { setD(r); setNota(n => n || r.note || '') }).catch((e: any) => setErr(e?.message || 'Não foi possível carregar o scan.'))
  useEffect(() => { load() }, [joId])

  const b64 = (blob: Blob) => new Promise<string>((res, rej) => {
    const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.onerror = () => rej(new Error('Não foi possível ler o ficheiro.')); fr.readAsDataURL(blob)
  })
  const enviar = async (files: FileList | null) => {
    if (!files || !files.length) return
    setErr(null)
    const lista = Array.from(files); let falhas = 0
    for (let i = 0; i < lista.length; i++) {
      const f = lista[i]
      setBusy(`A enviar ${i + 1} de ${lista.length}…`)
      try {
        const ePdf = f.type === 'application/pdf'
        if (!ePdf && !f.type.startsWith('image/')) { falhas++; continue }
        if (ePdf && f.size > 10 * 1024 * 1024) { setErr(`"${f.name}" tem mais de 10 MB.`); falhas++; continue }
        const blob = ePdf ? f : await compressImage(f, 1800, 0.8)
        await api(`/api/v1/os/${joId}/scan/files`, { method: 'POST', body: JSON.stringify({ fileBase64: await b64(blob), fileName: f.name, contentType: ePdf ? 'application/pdf' : 'image/jpeg' }) })
      } catch (e: any) { falhas++; setErr(e?.message || 'Um ficheiro não subiu.') }
    }
    setBusy(null)
    if (falhas && !err) setErr(falhas === 1 ? 'Um ficheiro não subiu. Tenta de novo.' : `${falhas} ficheiros não subiram. Tenta de novo.`)
    load()
  }
  const acao = async (url: string, body: any, okFn?: () => void) => {
    setErr(null); setBusy('A guardar…')
    try { await api(url, { method: 'POST', body: JSON.stringify(body || {}) }); okFn?.(); await load(); onChanged?.() }
    catch (e: any) { setErr(e?.message || 'Não foi possível guardar.') }
    finally { setBusy(null) }
  }
  const tirar = async (fid: string) => {
    try { await api(`/api/v1/os/${joId}/scan/files/${fid}`, { method: 'DELETE' }); load() } catch (e: any) { setErr(e?.message || 'Não foi possível tirar o ficheiro.') }
  }

  if (!d) return <div className="scan-box"><div className="scan-head"><strong>Diagnóstico electrónico</strong></div>{err ? <div className="field-warn">{err}</div> : <p className="hint" style={{ margin: 0 }}>A carregar…</p>}</div>
  const feito = d.status === 'done', dispensado = d.status === 'exempt', aberto = d.status === 'pending'
  const quando = d.at ? new Date(d.at).toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''
  return (
    <div className={`scan-box ${feito ? 'ok' : dispensado ? 'exc' : d.required ? 'falta' : ''}`}>
      <div className="scan-head">
        <i className={`ti ${feito ? 'ti-circle-check' : dispensado ? 'ti-info-circle' : 'ti-plug-connected'}`} aria-hidden="true"></i>
        <strong>Diagnóstico electrónico (scan)</strong>
        <span className={`pill ${feito ? 'ph-working' : dispensado ? '' : d.required ? 'ph-quote' : ''}`}>{feito ? 'Feito' : dispensado ? 'Dispensado' : d.required ? 'Por fazer' : 'Opcional'}</span>
      </div>
      {aberto && <p className="scan-txt">{d.required ? 'Obrigatório antes de fechar o diagnóstico. ' : ''}Junta o relatório da máquina: um PDF ou as fotos do ecrã, as que forem precisas.</p>}
      {feito && <p className="scan-txt">Concluído{d.by ? ` por ${d.by}` : ''}{quando ? ` · ${quando}` : ''}.{d.note ? ` ${d.note}` : ''}</p>}
      {dispensado && <p className="scan-txt">Sem scan: <strong>{d.exemptReason}</strong>{d.note ? ` — ${d.note}` : ''}{d.by ? ` · ${d.by}` : ''}{quando ? ` · ${quando}` : ''}</p>}

      {d.files.length > 0 && (
        <div className="scan-files">
          {d.files.map((f: any) => (
            <div key={f.id} className="scan-file">
              <a href={f.url || '#'} target="_blank" rel="noreferrer" aria-label={`Abrir ${f.name || 'ficheiro'}`}>
                {f.type === 'application/pdf' ? <span className="scan-pdf"><i className="ti ti-file-type-pdf" aria-hidden="true"></i></span> : <img src={f.url || ''} alt={f.name || 'Fotografia do scan'} />}
              </a>
              <span className="scan-file-n">{f.type === 'application/pdf' ? (f.name || 'PDF') : 'Foto'}</span>
              {(aberto || podeGerir) && (f.mine || podeGerir) && <button className="scan-file-x" aria-label={`Tirar ${f.name || 'ficheiro'}`} onClick={() => tirar(f.id)}><i className="ti ti-x" aria-hidden="true"></i></button>}
            </div>
          ))}
        </div>
      )}
      {err && <div className="field-warn" style={{ marginTop: 8 }}>{err}</div>}
      {busy && <div className="scan-busy" role="status"><i className="ti ti-loader-2 spin" aria-hidden="true"></i> {busy}</div>}

      <input ref={fotosRef} type="file" accept="image/*" multiple hidden onChange={e => { enviar(e.target.files); e.target.value = '' }} />
      <input ref={pdfRef} type="file" accept="application/pdf" multiple hidden onChange={e => { enviar(e.target.files); e.target.value = '' }} />
      {aberto && (
        <>
          <div className="scan-acts">
            <button className="btn-factura" disabled={!!busy} onClick={() => fotosRef.current?.click()}><i className="ti ti-camera" aria-hidden="true"></i> Juntar fotos</button>
            <button className="btn-factura" disabled={!!busy} onClick={() => pdfRef.current?.click()}><i className="ti ti-file-type-pdf" aria-hidden="true"></i> Juntar PDF</button>
          </div>
          {d.files.length > 0 && (
            <>
              <label className="fl" htmlFor={`scan-nota-${joId}`} style={{ marginTop: 10 }}>Resumo do que apareceu (opcional)</label>
              <input id={`scan-nota-${joId}`} value={nota} onChange={e => setNota(e.target.value)} placeholder="ex.: 3 erros no motor, 1 na caixa" />
              <button className="btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 10 }} disabled={!!busy} onClick={() => acao(`/api/v1/os/${joId}/scan/done`, { note: nota })}>Concluir scan</button>
            </>
          )}
          {podeGerir && !exc && <button className="lanc-link" onClick={() => setExc({ reason: '', note: '' })}>Não é possível fazer o scan neste carro</button>}
          {!podeGerir && d.required && <p className="hint" style={{ margin: '10px 0 0' }}>Se não for possível fazer o scan, a gestão tem de justificar a excepção.</p>}
          {exc && (
            <div className="scan-exc">
              <div className="fl">Porque não se faz o scan?</div>
              <div className="chips">
                {(d.exemptReasons || []).map((m: string) => <button key={m} className={`chip ${exc.reason === m ? 'on' : ''}`} aria-pressed={exc.reason === m} onClick={() => setExc({ ...exc, reason: m })}>{m}</button>)}
              </div>
              <input style={{ marginTop: 8 }} aria-label="Nota da excepção" value={exc.note} onChange={e => setExc({ ...exc, note: e.target.value })} placeholder={exc.reason === 'Outro' ? 'Explica em poucas palavras' : 'Nota (opcional)'} />
              <div className="rec-nav" style={{ marginTop: 10 }}>
                <button className="btn-ghost" onClick={() => setExc(null)}>Voltar</button>
                <button className="btn-primary" disabled={!exc.reason || (exc.reason === 'Outro' && exc.note.trim().length < 3) || !!busy} onClick={() => acao(`/api/v1/os/${joId}/scan/exempt`, { reason: exc.reason, note: exc.note || null }, () => setExc(null))}>Registar excepção</button>
              </div>
            </div>
          )}
        </>
      )}
      {!aberto && podeGerir && <button className="lanc-link" onClick={() => acao(`/api/v1/os/${joId}/scan/reopen`, {})}>{feito ? 'Reabrir para juntar mais ficheiros' : 'Afinal dá para fazer o scan'}</button>}
    </div>
  )
}

// ── TAREFAS (to-do list hierárquica) ─────────────────────────
function Tasks({ onBack, isOwner, myId }: { onBack: () => void; isOwner: boolean; myId: string }) {
  const [mine, setMine] = useState<any[]>([])
  const [assigned, setAssigned] = useState<any[]>([])
  const [assignable, setAssignable] = useState<any[]>([])
  const [tab, setTab] = useState<'mine' | 'assigned'>('mine')
  const [showNew, setShowNew] = useState(false)
  const [showNotice, setShowNotice] = useState(false)
  const [showReport, setShowReport] = useState(false)
  const [report, setReport] = useState<any>(null)

  // formulário nova tarefa
  const [title, setTitle] = useState('')
  const [desc, setDesc] = useState('')
  const [assignTo, setAssignTo] = useState('')
  const [due, setDue] = useState('')
  const [priority, setPriority] = useState<'normal' | 'high'>('normal')
  const [weight, setWeight] = useState<'normal' | 'important' | 'critical'>('normal')
  const [recurrence, setRecurrence] = useState('')
  const [reqConfirm, setReqConfirm] = useState(false)
  const [reqAttach, setReqAttach] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = () => {
    api('/api/v1/tasks').then(r => { setMine(r.mine); setAssigned(r.assigned) }).catch(() => {})
    api('/api/v1/tasks/assignable').then(r => setAssignable(r.data)).catch(() => {})
  }
  useEffect(() => {
    load()
    api('/api/v1/tasks/perf-notice').then(r => { if (!r.seen) setShowNotice(true) }).catch(() => {})
  }, [])

  const openReport = async () => {
    try { const r = await api('/api/v1/tasks/weekly-report'); setReport(r); setShowReport(true) } catch { alert('Não foi possível carregar o relatório.') }
  }

  const [editId, setEditId] = useState<string | null>(null)   // tarefa a editar (null = criar)

  // Abre o formulário já preenchido com a tarefa a editar.
  const startEdit = (t: any) => {
    setEditId(t.id)
    setTitle(t.title || ''); setDesc(t.description || '')
    setAssignTo(t.assigned_to || ''); setDue(t.due_date ? String(t.due_date).slice(0, 10) : '')
    setPriority(t.priority || 'normal'); setWeight(t.weight || 'normal')
    setRecurrence(t.recurrence || ''); setReqConfirm(!!t.requires_confirmation)
    setReqAttach(!!t.requires_attachment)
    setShowNew(true)
  }

  const closeForm = () => {
    setEditId(null); setShowNew(false)
    setTitle(''); setDesc(''); setAssignTo(''); setDue(''); setPriority('normal')
    setWeight('normal'); setRecurrence(''); setReqConfirm(false); setReqAttach(false)
  }

  const dismissNotice = async () => {
    setShowNotice(false)
    try { await api('/api/v1/tasks/perf-notice/seen', { method: 'POST' }) } catch {}
  }

  const create = async () => {
    if (title.trim().length < 2 || !assignTo) return
    setBusy(true)
    try {
      const payload = {
        title, description: desc || undefined, assignedTo: assignTo,
        dueDate: due || undefined, priority,
        weight: isOwner ? weight : undefined,
        isPersonal: assignTo === myId,
        requiresConfirmation: reqConfirm || undefined,
        requiresAttachment: reqAttach || undefined,
        recurrence: recurrence || undefined,
      }
      if (editId) await api(`/api/v1/tasks/${editId}`, { method: 'PATCH', body: JSON.stringify(payload) })
      else await api('/api/v1/tasks', { method: 'POST', body: JSON.stringify(payload) })
      closeForm()
      load()
    } catch (e: any) { alert(e?.message || (editId ? 'Não foi possível guardar.' : 'Não foi possível criar a tarefa.')) }
    finally { setBusy(false) }
  }

  const setStatus = async (t: any, status: string) => {
    // Se a tarefa exige anexo e vai ser concluída, pede o ficheiro primeiro
    if (status === 'done' && t.requires_attachment && !t.attachment_path) {
      const input = document.createElement('input')
      input.type = 'file'; input.accept = 'image/*,application/pdf'
      input.onchange = async () => {
        const f = input.files?.[0]; if (!f) return
        const ext = f.name.split('.').pop() || 'jpg'
        try {
          const r = await api(`/api/v1/tasks/${t.id}/attachment-url`, { method: 'POST', body: JSON.stringify({ ext }) })
          await fetch(r.uploadUrl, { method: 'PUT', body: f, headers: { 'Content-Type': f.type } })
          await api(`/api/v1/tasks/${t.id}/status`, { method: 'POST', body: JSON.stringify({ status: 'done' }) })
          load()
        } catch { alert('Não foi possível anexar o ficheiro.') }
      }
      input.click()
      return
    }
    try {
      await api(`/api/v1/tasks/${t.id}/status`, { method: 'POST', body: JSON.stringify({ status }) })
      load()
    } catch (e: any) { alert(e?.message || 'Não foi possível actualizar.') }
  }
  const removeTask = async (t: any) => {
    if (!confirm(`Apagar a tarefa "${t.title}"?`)) return
    try { await api(`/api/v1/tasks/${t.id}`, { method: 'DELETE' }); load() } catch { alert('Não foi possível apagar.') }
  }

  // classificação de urgência para as MINHAS tarefas
  const urgency = (t: any): 'overdue' | 'soon' | 'none' => {
    if (t.status === 'done' || !t.due_date) return 'none'
    const now = Date.now(), d = new Date(t.due_date).getTime()
    if (d < now) return 'overdue'
    if (d - now < 48 * 3600 * 1000) return 'soon'
    return 'none'
  }
  const fmtDate = (s?: string) => s ? new Date(s).toLocaleString('pt-PT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''

  // ordena: atrasadas primeiro, depois a expirar, depois normais, feitas no fim
  const sortedMine = [...mine].sort((a, b) => {
    const rank = (t: any) => t.status === 'done' ? 3 : urgency(t) === 'overdue' ? 0 : urgency(t) === 'soon' ? 1 : 2
    return rank(a) - rank(b)
  })

  const list = tab === 'mine' ? sortedMine : assigned
  const STATUS_NEXT: Record<string, { label: string; to: string; icon: string }> = {
    pending: { label: 'Começar', to: 'in_progress', icon: 'ti-player-play' },
    in_progress: { label: 'Concluir', to: 'done', icon: 'ti-check' },
  }

  return (
    <main className="reception">
      {showNotice && (
        <div className="notice-overlay">
          <div className="notice-card">
            <div className="notice-ic"><i className="ti ti-target-arrow" aria-hidden="true"></i></div>
            <h2>As tuas tarefas contam</h2>
            <p>Aqui vês o que te foi atribuído e os prazos. O teu desempenho — tarefas concluídas e prazos cumpridos — é acompanhado e faz parte da tua avaliação.</p>
            <p>É também a base para reconhecer o bom trabalho, em progressões e bónus. Contamos contigo.</p>
            <button className="btn-primary" style={{ justifyContent: 'center' }} onClick={dismissNotice}>Entendi</button>
          </div>
        </div>
      )}

      {showReport && report && (
        <div className="notice-overlay" onClick={() => setShowReport(false)}>
          <div className="notice-card" style={{ textAlign: 'left', maxWidth: 460, maxHeight: '80vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
            <h2 style={{ textAlign: 'center' }}>Relatório semanal</h2>
            <div className="report-sec">
              <div className="report-sec-title">Concluídas ({report.completed.length})</div>
              {report.completed.length === 0 ? <p className="det-empty">Nenhuma.</p> : report.completed.map((r: any, i: number) => (
                <div key={i} className="report-item"><span>{r.title} · {r.who}</span>{r.was_on_time === false && <span className="task-late">fora do prazo</span>}</div>
              ))}
            </div>
            <div className="report-sec">
              <div className="report-sec-title warn">Aguardam a tua confirmação ({report.awaiting.length})</div>
              {report.awaiting.length === 0 ? <p className="det-empty">Nenhuma.</p> : report.awaiting.map((r: any, i: number) => (
                <div key={i} className="report-item"><span>{r.title} · {r.who}</span></div>
              ))}
            </div>
            <div className="report-sec">
              <div className="report-sec-title danger">Atrasadas ({report.late.length})</div>
              {report.late.length === 0 ? <p className="det-empty">Nenhuma.</p> : report.late.map((r: any, i: number) => (
                <div key={i} className="report-item"><span>{r.title} · {r.who}</span></div>
              ))}
            </div>
            <button className="btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 12 }} onClick={() => setShowReport(false)}>Fechar</button>
          </div>
        </div>
      )}

      <div className="rec-top" style={{ marginBottom: 16 }}>
        <button className="btn-ghost btn-sm" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Início</button>
        <h2 style={{ margin: 0, fontSize: 20 }}>Tarefas</h2>
        <div style={{ display: 'flex', gap: 6 }}>
          {isOwner && <button className="btn-ghost btn-sm" onClick={openReport} title="Relatório semanal"><i className="ti ti-report" aria-hidden="true"></i></button>}
          <button className="btn-primary btn-sm" onClick={() => { setEditId(null); setShowNew(true) }}><i className="ti ti-plus" aria-hidden="true"></i> Nova</button>
        </div>
      </div>

      <div className="task-tabs">
        <button className={tab === 'mine' ? 'on' : ''} onClick={() => setTab('mine')}>As minhas ({mine.filter(t => t.status !== 'done').length})</button>
        {(assignable.length > 0 || assigned.length > 0) && <button className={tab === 'assigned' ? 'on' : ''} onClick={() => setTab('assigned')}>Que atribuí ({assigned.filter(t => t.status !== 'done').length})</button>}
      </div>

      {showNew && (
        <div className="task-form">
          {editId && <div className="form-mode"><i className="ti ti-pencil" aria-hidden="true"></i> A editar uma tarefa existente</div>}
          <label className="fl">Tarefa <span className="req">*</span></label>
          <input value={title} onChange={e => setTitle(e.target.value)} placeholder="O que precisa de ser feito" />
          <label className="fl" style={{ marginTop: 12 }}>Detalhes (opcional)</label>
          <textarea value={desc} onChange={e => setDesc(e.target.value)} rows={2} placeholder="Notas ou contexto" />
          <label className="fl" style={{ marginTop: 12 }}>Responsável <span className="req">*</span></label>
          <select value={assignTo} onChange={e => setAssignTo(e.target.value)}>
            <option value="">Escolher…</option>
            <option value={myId}>Para mim (lembrete pessoal)</option>
            {assignable.map(u => <option key={u.id} value={u.id}>{u.full_name} — {u.role_name}</option>)}
          </select>
          <label className="fl" style={{ marginTop: 12 }}>Prazo (opcional)</label>
          <input type="datetime-local" value={due} onChange={e => setDue(e.target.value)} />
          <label className="fl" style={{ marginTop: 12 }}>Repetição</label>
          <div className="seg">
            {[['', 'Única'], ['daily', 'Diária'], ['weekly', 'Semanal'], ['monthly', 'Mensal']].map(([v, l]) => (
              <button key={v} className={recurrence === v ? 'on' : ''} onClick={() => setRecurrence(v)}>{l}</button>
            ))}
          </div>
          {isOwner && (
            <>
              <label className="fl" style={{ marginTop: 12 }}>Peso (avaliação)</label>
              <div className="seg">
                {[['normal', 'Normal'], ['important', 'Importante'], ['critical', 'Crítica']].map(([v, l]) => (
                  <button key={v} className={weight === v ? 'on' : ''} onClick={() => setWeight(v as any)}>{l}</button>
                ))}
              </div>
            </>
          )}
          {assignTo !== myId && (
            <label className="chk-inline" style={{ marginTop: 14 }}>
              <input type="checkbox" checked={reqConfirm} onChange={e => setReqConfirm(e.target.checked)} />
              Exige a minha confirmação quando concluída
            </label>
          )}
          <label className="chk-inline">
            <input type="checkbox" checked={reqAttach} onChange={e => setReqAttach(e.target.checked)} />
            Exige anexo (foto ou PDF) para concluir
          </label>
          <div className="rec-nav">
            <button className="btn-ghost" onClick={closeForm}>Cancelar</button>
            <button className="btn-primary" disabled={busy || title.trim().length < 2 || !assignTo} onClick={create}>
              {busy ? 'A guardar…' : editId ? 'Guardar alterações' : 'Criar tarefa'}
            </button>
          </div>
        </div>
      )}

      <div className="list" style={{ marginTop: 14 }}>
        {list.map(t => {
          const u = tab === 'mine' ? urgency(t) : 'none'
          return (
            <div key={t.id} className={`task-row ${t.status === 'done' ? 'done' : ''} u-${u}`}>
              <div className="task-main">
                <div className="task-title">
                  {t.priority === 'high' && t.status !== 'done' && <i className="ti ti-flag-filled task-flag" aria-hidden="true"></i>}
                  {t.title}
                  {t.weight === 'critical' && <span className="wbadge crit">Crítica</span>}
                  {t.weight === 'important' && <span className="wbadge imp">Importante</span>}
                  {t.is_personal && <span className="wbadge pers">Pessoal</span>}
                </div>
                {t.description && <div className="task-desc">{t.description}</div>}
                <div className="task-meta">
                  {tab === 'mine'
                    ? <>de {t.assigned_by_name}</>
                    : <>para {t.assigned_to_name}</>}
                  {t.jo_number && <> · <span className="task-jo"><i className="ti ti-car" aria-hidden="true"></i> {t.jo_plate || t.jo_number}</span></>}
                  {t.recurrence && <> · <span className="task-rec"><i className="ti ti-repeat" aria-hidden="true"></i> {t.recurrence === 'daily' ? 'diária' : t.recurrence === 'weekly' ? 'semanal' : 'mensal'}</span></>}
                  {t.due_date && <> · <span className={`task-due u-${u}`}>{u === 'overdue' ? 'Atrasada · ' : u === 'soon' ? 'A expirar · ' : ''}{fmtDate(t.due_date)}</span></>}
                  {t.status === 'awaiting_confirmation' && <> · <span className="task-await">aguarda confirmação</span></>}
                  {t.status === 'done' && t.was_on_time === false && <> · <span className="task-late">concluída fora do prazo</span></>}
                  {t.requires_attachment && t.status !== 'done' && <> · <span className="task-att"><i className="ti ti-paperclip" aria-hidden="true"></i> exige anexo</span></>}
                </div>
              </div>
              <div className="task-actions">
                {tab === 'mine' && t.status !== 'done' && t.status !== 'awaiting_confirmation' && STATUS_NEXT[t.status] && (
                  <button className="btn-primary btn-sm" onClick={() => setStatus(t, STATUS_NEXT[t.status].to)}>
                    <i className={`ti ${STATUS_NEXT[t.status].icon}`} aria-hidden="true"></i> {STATUS_NEXT[t.status].label}
                  </button>
                )}
                {tab === 'assigned' && t.status === 'awaiting_confirmation' && (
                  <button className="btn-primary btn-sm" onClick={async () => { try { await api(`/api/v1/tasks/${t.id}/confirm`, { method: 'POST' }); load() } catch { alert('Erro.') } }}>
                    <i className="ti ti-check" aria-hidden="true"></i> Confirmar
                  </button>
                )}
                {t.status === 'done' && <span className="task-check"><i className="ti ti-circle-check-filled" aria-hidden="true"></i></span>}
                {t.status !== 'done' && (isOwner || t.assigned_by === myId) && (
                  <button className="btn-ghost btn-sm" onClick={() => startEdit(t)} title="Editar tarefa">
                    <i className="ti ti-pencil" aria-hidden="true"></i>
                  </button>
                )}
                {tab === 'assigned' && t.status !== 'awaiting_confirmation' && (
                  <button className="btn-ghost btn-sm danger" onClick={() => removeTask(t)} title="Apagar"><i className="ti ti-trash" aria-hidden="true"></i></button>
                )}
              </div>
            </div>
          )
        })}
        {list.length === 0 && <p className="empty">{tab === 'mine' ? 'Não tens tarefas atribuídas.' : 'Ainda não atribuíste tarefas.'}</p>}
      </div>
    </main>
  )
}

// ── RELATÓRIO PÚBLICO DO PPI (v113) ───────────────────────────
// A página que o cliente abre pelo link, quase sempre no telemóvel.
// Primeiro o que tem problema, com fotos e notas; depois o mapa de
// tudo o que foi verificado. Nunca mostra dados pessoais do cliente.
const RL_EST: Record<string, { nome: string; ic: string }> = {
  mau: { nome: 'Mau', ic: 'ti-x' }, aceitavel: { nome: 'Aceitável', ic: 'ti-exclamation-mark' },
  bom: { nome: 'Bom', ic: 'ti-check' }, na: { nome: 'Não se aplica', ic: 'ti-minus' },
}
const rlData = (d: any) => d ? new Date(d).toLocaleDateString('pt-PT', { day: 'numeric', month: 'long', year: 'numeric' }) : ''
// Texto legível por cima da cor da oficina, seja ela clara ou escura.
const rlClara = (hex: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return false
  const n = parseInt(m[1], 16)
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) > 150
}
const rlFotosDe = (pt: any): string[] => pt.respostas.filter((r: any) => r.type !== 'file').flatMap((r: any) => [r.url, ...(r.extras || [])].filter(Boolean))

function RlEstado({ e }: { e: string }) {
  const x = RL_EST[e]; if (!x) return null
  return <span className={`rl-est e-${e}`}><i className={`ti ${x.ic}`} aria-hidden="true"></i>{x.nome}</span>
}

// O detalhe de um ponto: notas, medições, fotografias e ficheiros.
function RlDetalhe({ pt, onFoto }: { pt: any; onFoto: (url: string) => void }) {
  const notas = pt.respostas.filter((r: any) => r.text)
  const medidas = pt.respostas.filter((r: any) => r.number != null)
  const estados = pt.respostas.filter((r: any) => r.state)
  const fotos = rlFotosDe(pt)
  const fich: string[] = pt.respostas.filter((r: any) => r.type === 'file').flatMap((r: any) => [r.url, ...(r.extras || [])].filter(Boolean))
  if (!notas.length && !medidas.length && !fotos.length && !fich.length && estados.length <= 1) return null
  return (
    <div className="rl-det">
      {estados.length > 1 && <dl className="rl-med">{estados.map((r: any, k: number) => <div key={k}><dt>{r.label}</dt><dd><RlEstado e={r.state} /></dd></div>)}</dl>}
      {notas.map((r: any, k: number) => (
        <p key={k} className="rl-nota">{!/^(notas?|observa)/i.test(r.label || '') && <span className="rl-nota-rot">{r.label}: </span>}{r.text}</p>
      ))}
      {medidas.length > 0 && (
        <dl className="rl-med">{medidas.map((r: any, k: number) => <div key={k}><dt>{r.label}</dt><dd>{Number(r.number).toLocaleString('pt-PT')}{r.unit ? ` ${r.unit}` : ''}</dd></div>)}</dl>
      )}
      {fotos.length > 0 && (
        <div className="rl-fotos">
          {fotos.map((u, k) => (
            <button key={k} className="rl-foto" onClick={() => onFoto(u)} aria-label={`Ver fotografia ${k + 1} de ${pt.name}`}><img src={u} alt="" loading="lazy" /></button>
          ))}
        </div>
      )}
      {fich.map((u, k) => (
        <a key={k} className="rl-fich" href={u} target="_blank" rel="noreferrer"><i className="ti ti-file-text" aria-hidden="true"></i>Abrir ficheiro{fich.length > 1 ? ` ${k + 1}` : ''}</a>
      ))}
    </div>
  )
}

function PublicReport({ token }: { token: string }) {
  const base = (import.meta as any).env?.VITE_API_URL || ''
  const [data, setData] = useState<any>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'expired' | 'error'>('loading')
  const [abertas, setAbertas] = useState<Record<string, boolean>>({})
  const [soProb, setSoProb] = useState(false)
  const [lb, setLb] = useState<number | null>(null)
  const [destaque, setDestaque] = useState<string | null>(null)
  const [fixo, setFixo] = useState(false)
  const [pedido, setPedido] = useState<'fechado' | 'aberto' | 'a-enviar' | 'enviado'>('fechado')
  const [form, setForm] = useState({ name: '', phone: '', note: '' })
  const [pedErro, setPedErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const toque = useRef<number | null>(null)

  useEffect(() => {
    fetch(`${base}/api/v1/public/ppi/${token}`)
      .then(async r => {
        if (r.status === 410) { setState('expired'); return null }
        if (!r.ok) { setState('error'); return null }
        return r.json()
      })
      .then(d => {
        if (!d) return
        // Abre já as secções que têm alguma coisa a assinalar.
        const ab: Record<string, boolean> = {}
        for (const s of (d.sections || [])) if (s.points.some((p: any) => p.state === 'mau' || p.state === 'aceitavel')) ab[s.id] = true
        setAbertas(ab); setData(d); setState('ok')
        if (d.repairRequestedAt) setPedido('enviado')
        document.title = `Inspeção ${d.vehicle?.plate || ''} — ${d.tenant?.name || 'Oficina'}`
      })
      .catch(() => setState('error'))
  }, [token])

  useEffect(() => {
    const f = () => setFixo(window.scrollY > 460)
    window.addEventListener('scroll', f, { passive: true })
    return () => window.removeEventListener('scroll', f)
  }, [])

  const secs: any[] = data?.sections || []
  // Uma secção só de fotografias (as fotos de referência) mostra-se como galeria.
  const eGaleria = (s: any) => s.points.every((p: any) => !p.state && p.respostas.length > 0
    && p.respostas.every((r: any) => r.type !== 'file' && !r.text && r.number == null && (r.url || (r.extras || []).length)))
  const galerias = secs.filter(eGaleria), normais = secs.filter(s => !eGaleria(s))
  const pontos: any[] = normais.flatMap(s => s.points.filter((p: any) => p.state).map((p: any) => ({ ...p, sec: s })))
  const conta = (e: string) => pontos.filter(p => p.state === e).length
  const nMau = conta('mau'), nAcc = conta('aceitavel'), nBom = conta('bom'), nNa = conta('na')
  const fotos: { url: string; titulo: string; sec: string }[] = secs.flatMap(s => s.points.flatMap((p: any) => rlFotosDe(p).map(u => ({ url: u, titulo: p.name, sec: s.name }))))
  const capa = galerias[0] ? fotos.find(f => f.sec === galerias[0].name) : undefined
  const abrirFoto = (url: string) => { const i = fotos.findIndex(f => f.url === url); if (i >= 0) setLb(i) }
  const mover = (d: number) => setLb(i => i == null || !fotos.length ? i : (i + d + fotos.length) % fotos.length)

  useEffect(() => {
    if (lb == null) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setLb(null); else if (e.key === 'ArrowRight') mover(1); else if (e.key === 'ArrowLeft') mover(-1) }
    document.addEventListener('keydown', k)
    const antes = document.body.style.overflow; document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', k); document.body.style.overflow = antes }
  }, [lb == null, fotos.length])

  if (state === 'loading') return <div className="rl"><div className="rl-estado-pag">A abrir o relatório…</div></div>
  if (state === 'expired') return (
    <div className="rl"><div className="rl-estado-pag">
      <h1>Este link já não está disponível</h1>
      <p>O relatório tinha um prazo e esse prazo terminou. Peça um novo link à oficina que fez a inspeção.</p>
    </div></div>
  )
  if (state === 'error' || !data) return (
    <div className="rl"><div className="rl-estado-pag">
      <h1>Não encontrámos este relatório</h1>
      <p>Confirme se o link está completo. Se continuar sem abrir, peça à oficina para o enviar outra vez.</p>
    </div></div>
  )

  const v = data.vehicle, of = data.tenant || {}
  const brand = /^#[0-9a-f]{6}$/i.test(of.brand || '') ? of.brand : '#1E8E4E'
  const clara = rlClara(brand)
  const nivel = data.level === 'basic' ? 'PPI Básico' : data.level === 'standard' ? 'PPI Standard' : 'PPI Premium'
  const combust: Record<string, string> = { gasolina: 'Gasolina', diesel: 'Diesel', hibrido: 'Híbrido', eletrico: 'Elétrico' }
  const tracc: Record<string, string> = { '2wd': '2 rodas motrizes', '4x4_desligavel': '4x4 desligável', '4x4_permanente': '4x4 permanente' }
  const verificados = nMau + nAcc + nBom
  const frase = (() => {
    if (!pontos.length) return 'Este relatório reúne os registos feitos durante a inspeção.'
    if (nMau + nAcc === 0) return `Verificámos ${verificados} ${verificados === 1 ? 'ponto' : 'pontos'} e ${verificados === 1 ? 'está' : 'estão todos'} em bom estado.`
    const partes: string[] = []
    if (nMau) partes.push(`${nMau} ${nMau === 1 ? 'tem um problema' : 'têm problemas'}`)
    if (nAcc) partes.push(`${nAcc} ${nAcc === 1 ? 'merece' : 'merecem'} atenção`)
    if (nBom) partes.push(`${nBom} ${nBom === 1 ? 'está' : 'estão'} em bom estado`)
    const lista = partes.length > 1 ? partes.slice(0, -1).join(', ') + ' e ' + partes[partes.length - 1] : partes[0]
    return `Verificámos ${verificados} pontos: ${lista}.`
  })()
  const problemas = pontos.filter(p => p.state === 'mau'), vigiar = pontos.filter(p => p.state === 'aceitavel')
  const dias = data.expiresAt ? Math.ceil((new Date(data.expiresAt).getTime() - Date.now()) / 86400000) : null

  const irSeccao = (sid: string) => {
    setSoProb(false); setAbertas(a => ({ ...a, [sid]: true }))
    setTimeout(() => document.getElementById(`rl-sec-${sid}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80)
  }
  const irPonto = (sid: string, pid: string) => {
    setSoProb(false); setAbertas(a => ({ ...a, [sid]: true })); setDestaque(pid)
    setTimeout(() => document.getElementById(`rl-pt-${pid}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80)
    setTimeout(() => setDestaque(d => d === pid ? null : d), 2600)
  }
  const visiveis = (s: any) => soProb ? s.points.filter((p: any) => p.state === 'mau' || p.state === 'aceitavel') : s.points
  const resumoSec = (s: any): { txt: string; prob: boolean } => {
    const m = s.points.filter((p: any) => p.state === 'mau').length, a = s.points.filter((p: any) => p.state === 'aceitavel').length
    if (m || a) return { txt: [m ? `${m} Mau` : '', a ? `${a} Aceitável` : ''].filter(Boolean).join(', '), prob: m > 0 }
    if (s.points.some((p: any) => p.state === 'bom')) return { txt: 'Tudo em bom estado', prob: false }
    return { txt: `${s.points.length} ${s.points.length === 1 ? 'registo' : 'registos'}`, prob: false }
  }
  const todasAbertas = normais.length > 0 && normais.every(s => abertas[s.id])

  const partilhar = async () => {
    const url = window.location.href
    if ((navigator as any).share) { try { await (navigator as any).share({ title: document.title, url }) } catch { /* a pessoa fechou a partilha */ } return }
    try { await navigator.clipboard.writeText(url); setAviso('Link copiado.') } catch { setAviso(url) }
    setTimeout(() => setAviso(null), 3000)
  }
  const pedir = async () => {
    if (form.name.trim().length < 2 || form.phone.replace(/\D/g, '').length < 6) { setPedErro('Escreva o seu nome e um telefone para a oficina lhe ligar.'); return }
    setPedido('a-enviar'); setPedErro(null)
    try {
      const r = await fetch(`${base}/api/v1/public/ppi/${token}/repair-request`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: form.name, phone: form.phone, note: form.note.trim() || null }) })
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || '') }
      setPedido('enviado')
    } catch (e: any) {
      setPedido('aberto')
      setPedErro(e?.message || `Não foi possível enviar o pedido. Tente outra vez${of.phone ? ` ou ligue para o ${of.phone}` : ''}.`)
    }
  }

  const itemProblema = (p: any) => (
    <article key={p.id} className={`rl-item e-${p.state}`}>
      <RlEstado e={p.state} />
      <h3>{p.name}</h3>
      <p className="rl-item-sec">{p.sec.name}</p>
      <RlDetalhe pt={p} onFoto={abrirFoto} />
    </article>
  )
  let nCel = 0
  const fAct = lb != null ? fotos[lb] : null

  return (
    <div className="rl" style={{ ['--rl-brand' as any]: brand, ['--rl-sobre' as any]: clara ? '#14181B' : '#fff', ['--rl-sobre-inv' as any]: clara ? '#fff' : '#14181B' }}>
      <div className={`rl-fixo ${fixo && lb == null ? 'on' : ''}`} aria-hidden={!fixo}>
        <span className="rl-chapa sm">{v.plate}</span>
        <span className="rl-fixo-txt">{nMau ? `${nMau} ${nMau === 1 ? 'problema' : 'problemas'}` : nAcc ? `${nAcc} a vigiar` : 'Sem problemas'}</span>
        <button tabIndex={fixo ? 0 : -1} onClick={() => document.getElementById('rl-mapa')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>Mapa</button>
      </div>

      <div className="rl-folha">
        <div className="rl-lado">
          <header className="rl-cab">
            <div className="rl-oficina">{of.logo && <img src={of.logo} alt="" />}<span>{of.name || 'Oficina'}</span></div>
            <div className="rl-doc">Inspeção pré-compra</div>
          </header>

          <section className="rl-ident">
            <span className="rl-chapa">{v.plate}</span>
            <h1>{[v.brand, v.model].filter(Boolean).join(' ') || 'Veículo'}</h1>
            <dl className="rl-ficha">
              {v.year && <div><dt>Ano</dt><dd>{v.year}</dd></div>}
              {v.km != null && <div><dt>Quilómetros</dt><dd>{Number(v.km).toLocaleString('pt-PT')} km</dd></div>}
              {v.fuel && <div><dt>Combustível</dt><dd>{combust[v.fuel] || v.fuel}</dd></div>}
              {v.gearbox && <div><dt>Caixa</dt><dd>{v.gearbox === 'manual' ? 'Manual' : 'Automática'}</dd></div>}
              {v.drivetrain && <div><dt>Tracção</dt><dd>{tracc[v.drivetrain] || v.drivetrain}</dd></div>}
              <div className="larga"><dt>Inspeção</dt><dd>{nivel}{data.date ? `, feita a ${rlData(data.date)}` : ''}</dd></div>
            </dl>
          </section>

          {pontos.length > 0 && (
            <section className="rl-bloco rl-mapa" id="rl-mapa">
              <h2>Mapa da inspeção</h2>
              <p className="rl-mapa-nota">Cada quadrado é um ponto verificado. Toque num para ver o detalhe.</p>
              {normais.filter(s => s.points.some((p: any) => p.state)).map(s => (
                <div key={s.id} className="rl-mapa-linha">
                  <button className="rl-mapa-sec" onClick={() => irSeccao(s.id)}>{s.name}</button>
                  <div className="rl-cels">
                    {s.points.filter((p: any) => p.state).map((p: any) => (
                      <button key={p.id} className={`rl-cel e-${p.state}`} style={{ ['--i' as any]: nCel++ }} onClick={() => irPonto(s.id, p.id)}
                        aria-label={`${p.name}: ${RL_EST[p.state]?.nome}`} title={`${p.name}: ${RL_EST[p.state]?.nome}`}>
                        <i className={`ti ${RL_EST[p.state]?.ic}`} aria-hidden="true"></i>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </section>
          )}

          <div className="rl-accoes">
            <button className="rl-btn linha" onClick={partilhar}><i className="ti ti-share" aria-hidden="true"></i>Partilhar relatório</button>
            <button className="rl-btn linha" onClick={() => window.print()}><i className="ti ti-printer" aria-hidden="true"></i>Guardar em PDF</button>
            {aviso && <span className="rl-aviso" role="status">{aviso}</span>}
          </div>
        </div>

        <div className="rl-corpo">
          {capa && (
            <button className="rl-capa" onClick={() => abrirFoto(capa.url)} aria-label={`Ver fotografia: ${capa.titulo}`}>
              <img src={capa.url} alt={`${capa.titulo} do veículo`} />
            </button>
          )}

          <section className="rl-bloco rl-achados">
            <h2>O que encontrámos</h2>
            <p className="rl-frase">{frase}{nNa > 0 ? ` ${nNa === 1 ? 'Outro ponto não se aplica' : `Outros ${nNa} não se aplicam`} a este carro.` : ''}</p>
            {pontos.length > 0 && (
              <>
                <div className="rl-barra" role="img" aria-label={`${nMau} Mau, ${nAcc} Aceitável, ${nBom} Bom, ${nNa} não se aplica`}>
                  {(['mau', 'aceitavel', 'bom', 'na'] as const).map(e => conta(e) > 0 && <span key={e} className={`e-${e}`} style={{ flexGrow: conta(e) }} />)}
                </div>
                <ul className="rl-leg">
                  {(['mau', 'aceitavel', 'bom', 'na'] as const).map(e => conta(e) > 0 && <li key={e}><i className={`rl-q e-${e}`} aria-hidden="true"></i>{conta(e)} {RL_EST[e].nome}</li>)}
                </ul>
              </>
            )}
            {data.summary && (
              <blockquote className="rl-resumo">
                <p>{data.summary}</p>
                <footer>Resumo de quem fez a inspeção</footer>
              </blockquote>
            )}
          </section>

          {problemas.length > 0 && (
            <section className="rl-bloco rl-sec-prob">
              <h2>{problemas.length === 1 ? 'Um problema a resolver' : `${problemas.length} problemas a resolver`}</h2>
              {problemas.map(itemProblema)}
            </section>
          )}
          {vigiar.length > 0 && (
            <section className="rl-bloco rl-sec-vig">
              <h2>{vigiar.length === 1 ? 'Um ponto a vigiar' : `${vigiar.length} pontos a vigiar`}</h2>
              {vigiar.map(itemProblema)}
            </section>
          )}

          {(problemas.length > 0 || vigiar.length > 0) && (
            <section className="rl-pedir" aria-live="polite">
              {pedido === 'enviado' ? (
                <>
                  <h2>Pedido enviado</h2>
                  <p>A {of.name || 'oficina'} vai ligar-lhe para falar da reparação. Não fica com nenhum compromisso.</p>
                  <button className="rl-lig" onClick={() => setPedido('aberto')}>Corrigir o contacto que deixei</button>
                </>
              ) : (
                <>
                  <h2>Quer resolver {problemas.length + vigiar.length === 1 ? 'este ponto' : 'estes pontos'}?</h2>
                  <p>A {of.name || 'oficina'} pode tratar do que foi encontrado. Deixe o seu contacto e ligam-lhe com um orçamento, sem compromisso.</p>
                  {pedido === 'fechado' ? (
                    <button className="rl-btn" onClick={() => setPedido('aberto')}>Pedir contacto da oficina</button>
                  ) : (
                    <div className="rl-form">
                      <label className="rl-campo"><span>O seu nome</span>
                        <input value={form.name} onChange={e => { setForm({ ...form, name: e.target.value }); setPedErro(null) }} autoComplete="name" /></label>
                      <label className="rl-campo"><span>Telefone</span>
                        <input value={form.phone} onChange={e => { setForm({ ...form, phone: e.target.value }); setPedErro(null) }} inputMode="tel" autoComplete="tel" /></label>
                      <label className="rl-campo"><span>Quer acrescentar alguma coisa? (opcional)</span>
                        <textarea rows={2} value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} /></label>
                      {pedErro && <p className="rl-erro" role="alert">{pedErro}</p>}
                      <button className="rl-btn" disabled={pedido === 'a-enviar'} onClick={pedir}>{pedido === 'a-enviar' ? 'A enviar…' : 'Pedir contacto'}</button>
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {normais.length > 0 && (
            <section className="rl-bloco rl-tudo">
              <h2>Tudo o que foi verificado</h2>
              <div className="rl-ferr">
                {(nMau + nAcc > 0) && (
                  <div className="rl-seg" role="group" aria-label="O que mostrar">
                    <button aria-pressed={!soProb} className={!soProb ? 'on' : ''} onClick={() => setSoProb(false)}>Tudo</button>
                    <button aria-pressed={soProb} className={soProb ? 'on' : ''} onClick={() => setSoProb(true)}>Só o que tem problema</button>
                  </div>
                )}
                {!soProb && (
                  <button className="rl-lig" onClick={() => setAbertas(todasAbertas ? {} : Object.fromEntries(normais.map(s => [s.id, true])))}>
                    {todasAbertas ? 'Fechar todas as secções' : 'Abrir todas as secções'}
                  </button>
                )}
              </div>
              {normais.filter(s => visiveis(s).length > 0).map(s => {
                const aberta = soProb || !!abertas[s.id], r = resumoSec(s)
                return (
                  <div key={s.id} className={`rl-sec ${aberta ? 'aberta' : ''}`} id={`rl-sec-${s.id}`}>
                    <button className="rl-sec-cab" aria-expanded={aberta} disabled={soProb} onClick={() => setAbertas(a => ({ ...a, [s.id]: !a[s.id] }))}>
                      <span className="rl-sec-nome">{s.name}</span>
                      <span className={`rl-sec-res ${r.prob ? 'prob' : ''}`}>{r.txt}</span>
                      {!soProb && <i className={`ti ${aberta ? 'ti-chevron-up' : 'ti-chevron-down'}`} aria-hidden="true"></i>}
                    </button>
                    <div className="rl-sec-corpo">
                      {visiveis(s).map((p: any) => (
                        <div key={p.id} id={`rl-pt-${p.id}`} className={`rl-pt ${destaque === p.id ? 'destaque' : ''}`}>
                          <div className="rl-pt-cab"><span className="rl-pt-nome">{p.name}</span>{p.state && <RlEstado e={p.state} />}</div>
                          <RlDetalhe pt={p} onFoto={abrirFoto} />
                        </div>
                      ))}
                    </div>
                  </div>
                )
              })}
            </section>
          )}

          {galerias.map(s => (
            <section key={s.id} className="rl-bloco rl-gal">
              <h2>{s.name}</h2>
              <div className="rl-grelha">
                {s.points.flatMap((p: any) => rlFotosDe(p).map((u, k) => (
                  <button key={p.id + k} className="rl-gfoto" onClick={() => abrirFoto(u)} aria-label={`Ver fotografia: ${p.name}`}>
                    <img src={u} alt="" loading="lazy" /><span>{p.name}</span>
                  </button>
                )))}
              </div>
            </section>
          ))}

          <footer className="rl-rodape">
            {data.expiresAt && (
              <p className="rl-validade">Este relatório fica disponível até {rlData(data.expiresAt)}.{dias != null && dias <= 5 ? ` ${dias <= 1 ? 'É o último dia' : `Faltam ${dias} dias`}.` : ''}</p>
            )}
            <p>Este relatório mostra o estado do veículo no momento da inspeção, com base no que foi possível observar e no equipamento disponível. Não garante a deteção de defeitos ocultos nem é uma recomendação de compra.</p>
            <p className="rl-quem">Inspeção feita por <strong>{of.name}</strong>{of.address ? `, ${of.address}` : ''}.{of.phone && <> Telefone: <a href={`tel:${String(of.phone).replace(/[^\d+]/g, '')}`}>{of.phone}</a></>}</p>
            <p className="rl-promo">Relatório feito com o OficinaHub, a plataforma de gestão de oficinas. Tem uma oficina? Fale connosco.</p>
          </footer>
        </div>
      </div>

      {fAct && (
        <div className="rl-lb" role="dialog" aria-modal="true" aria-label={`Fotografia: ${fAct.titulo}`}
          onTouchStart={e => { toque.current = e.touches[0].clientX }}
          onTouchEnd={e => { if (toque.current == null) return; const dx = e.changedTouches[0].clientX - toque.current; toque.current = null; if (Math.abs(dx) > 50) mover(dx < 0 ? 1 : -1) }}>
          <div className="rl-lb-topo">
            <span>{(lb as number) + 1} de {fotos.length}</span>
            <button className="rl-lb-x" onClick={() => setLb(null)} aria-label="Fechar fotografia" autoFocus><i className="ti ti-x" aria-hidden="true"></i></button>
          </div>
          <div className="rl-lb-img" onClick={e => { if (e.target === e.currentTarget) setLb(null) }}><img src={fAct.url} alt={fAct.titulo} /></div>
          <div className="rl-lb-leg"><strong>{fAct.titulo}</strong><span>{fAct.sec}</span></div>
          {fotos.length > 1 && (
            <>
              <button className="rl-lb-nav ant" onClick={() => mover(-1)} aria-label="Fotografia anterior"><i className="ti ti-chevron-left" aria-hidden="true"></i></button>
              <button className="rl-lb-nav seg" onClick={() => mover(1)} aria-label="Fotografia seguinte"><i className="ti ti-chevron-right" aria-hidden="true"></i></button>
            </>
          )}
        </div>
      )}
    </div>
  )
}


// ── Bootstrap ────────────────────────────────────────────────
// ── O CARRO NUM FORNECEDOR (v129) ────────────────────────────
// Quando o carro sai para outra oficina: regista-se como vai (a «entrada» ao contrário) e, ao
// levantá-lo, confere-se o que foi pedido e o estado em que volta. O cliente não vê nada disto; o que
// o fornecedor cobra lança-se no Lançar. A aplicação não muda a fase do carro sozinha.
// A entrega guarda-se no servidor enquanto se preenche (e cada fotografia no momento em que é tirada):
// se o telemóvel fechar a página ao abrir a câmara, continua-se de onde se ia.
const FORA_ZONAS: { key: string; label: string }[] = [
  { key: 'dash', label: 'Painel' }, { key: 'front', label: 'Frente' }, { key: 'rear', label: 'Traseira' },
  { key: 'left', label: 'Lado esq.' }, { key: 'right', label: 'Lado dir.' },
]
const FORA_NOME_ZONA: Record<string, string> = { dash: 'Painel', front: 'Frente', rear: 'Traseira', left: 'Lado esq.', right: 'Lado dir.', damage: 'Dano', extra: 'Outra' }
const FORA_RES: [string, string][] = [['done', 'Resolvido'], ['partial', 'Em parte'], ['not_done', 'Não resolvido']]
const combPct = (n: any): string => (n == null ? '—' : `${Math.round(Number(n) / 8 * 100)}%`)
const foraHa = (n: number): string => (n <= 0 ? 'hoje' : n === 1 ? 'ontem' : `há ${n} dias`)
// Há quantos dias, pelo calendário de quem está a ver: deixado ontem às 18h é «ontem», mesmo que ainda não tenham passado 24 horas.
const foraDias = (d: any): number => { if (!d) return 0; const a = new Date(d), h = new Date(); return Math.max(0, Math.round((new Date(h.getFullYear(), h.getMonth(), h.getDate()).getTime() - new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime()) / 86400000)) }
const diaPt = (d: any): string => (d ? dataPt(dataLocal(new Date(d))) : '')

// O que não bateu num levantamento, por extenso — as mesmas contas que o servidor faz ao concluir.
function foraPorque(h: any): string[] {
  const p: string[] = []
  const nao = (h.tasks || []).filter((t: any) => t.result === 'not_done').length, parte = (h.tasks || []).filter((t: any) => t.result === 'partial').length
  if (nao) p.push(nao === 1 ? '1 trabalho não resolvido' : `${nao} trabalhos não resolvidos`)
  if (parte) p.push(parte === 1 ? '1 trabalho resolvido só em parte' : `${parte} trabalhos resolvidos só em parte`)
  const falta = (h.back?.items || []).filter((i: any) => i.ok === false).map((i: any) => i.label)
  if (falta.length) p.push(`falta: ${falta.join(', ')}`)
  if (h.back?.newDamage) p.push('danos novos')
  if (h.back?.warnings && !h.out?.warnings) p.push('luzes de avaria que não estavam acesas à entrega')
  if (h.back?.problem) p.push('quem levantou o carro assinalou um problema')
  return p
}

// Um erro do servidor traz a sua frase; quando não chega resposta nenhuma (sem rede), diz-se isso em vez do texto do browser.
const foraErro = (e: any, senao: string): string => (e?.status || e?.local ? (e?.message || senao) : `${senao} Parece não haver ligação à internet: tenta outra vez.`)

// Uma fotografia pronta a enviar: JPEG com 1600 px no lado maior (lê-se a matrícula e o painel, e segue depressa em dados móveis).
const fotoParaEnvio = (file: Blob): Promise<string> => new Promise((resolve, reject) => {
  const naoDeu = () => reject(Object.assign(new Error('Não consegui ler esta fotografia. Tira outra.'), { local: true }))
  try {
    const img = new Image(), url = URL.createObjectURL(file)
    img.onload = () => { URL.revokeObjectURL(url); const g = jpegDe(img, 1600, 0.82); g ? resolve(g.b64) : naoDeu() }
    img.onerror = () => { URL.revokeObjectURL(url); naoDeu() }
    img.src = url
  } catch { naoDeu() }
})

// O que ainda vai a caminho do servidor (o que se preencheu, fotografias). Quem volta a abrir um formulário espera
// por isto antes de ler: sem essa espera, mudar de separador e voltar depressa mostrava o que havia ANTES da última
// mexida — e a mexida seguinte gravava por cima.
const foraEmCurso = new Set<Promise<any>>()
const foraACaminho = <T,>(p: Promise<T>): Promise<T> => { foraEmCurso.add(p); p.then(() => foraEmCurso.delete(p), () => foraEmCurso.delete(p)); return p }

// Guarda sozinho o que se vai preenchendo: pouco depois da última mexida, e ao sair do formulário.
function useGuardarSozinho(url: string, corpo: any) {
  const texto = JSON.stringify(corpo)
  const guardado = useRef(texto), agora = useRef(texto), relogio = useRef<any>(null), emCurso = useRef<Promise<any> | null>(null), parado = useRef(false)
  agora.current = texto
  const assentar = async () => {
    if (relogio.current) { clearTimeout(relogio.current); relogio.current = null }
    if (emCurso.current) { try { await emCurso.current } catch { /* segue */ } }
  }
  const gravar = async (): Promise<boolean> => {
    await assentar()
    const t = agora.current
    if (parado.current || t === guardado.current) return true
    const p = foraACaminho(api(url, { method: 'PATCH', body: t }).then(() => { guardado.current = t; return true }).catch(() => false))
    emCurso.current = p
    const ok = await p
    if (emCurso.current === p) emCurso.current = null
    return ok
  }
  useEffect(() => {
    if (parado.current || texto === guardado.current) return
    relogio.current = setTimeout(() => { relogio.current = null; gravar() }, 900)
    return () => { if (relogio.current) { clearTimeout(relogio.current); relogio.current = null } }
  }, [texto])
  useEffect(() => () => { foraACaminho(gravar()) }, [])      // ao sair: fica logo marcado como «a caminho», para quem reabrir esperar por ele
  return { gravar, assentar, parar: () => { parado.current = true; if (relogio.current) { clearTimeout(relogio.current); relogio.current = null } } }
}

function SimNao({ valor, onChange, nome }: { valor: boolean | null; onChange: (v: boolean) => void; nome: string }) {
  return (
    <div className="seg-row fora-sn" role="group" aria-label={nome}>
      <button type="button" className={`seg ${valor === false ? 'on' : ''}`} aria-pressed={valor === false} onClick={() => onChange(false)}>Não</button>
      <button type="button" className={`seg ${valor === true ? 'on' : ''}`} aria-pressed={valor === true} onClick={() => onChange(true)}>Sim</button>
    </div>
  )
}

function ForaCombustivel({ valor, onChange, nome }: { valor: number | null; onChange: (v: number) => void; nome: string }) {
  return (
    <div className="fuel-segs" role="group" aria-label={nome}>
      {Array.from({ length: 8 }).map((_, i) => <button type="button" key={i} className={`fs ${valor != null && i < valor ? 'on' : ''}`} aria-label={`${Math.round((i + 1) / 8 * 100)}%`} aria-pressed={valor === i + 1} onClick={() => onChange(i + 1)} />)}
    </div>
  )
}

// O fornecedor: um da lista da oficina, ou um nome escrito à mão.
type ForaForn = { id: string; outro: boolean; nome: string }
function ForaFornecedor({ forns, valor, onChange, base }: { forns: any[]; valor: ForaForn; onChange: (v: ForaForn) => void; base: string }) {
  const aMao = forns.length === 0 || valor.outro
  return (
    <>
      {forns.length > 0 && (
        <select id={`${base}-forn`} aria-label="Fornecedor" value={valor.outro ? '__outro' : valor.id} onChange={e => onChange(e.target.value === '__outro' ? { id: '', outro: true, nome: valor.nome } : { id: e.target.value, outro: false, nome: '' })}>
          <option value="">— escolher —</option>
          {forns.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
          <option value="__outro">Outro (escrever o nome)</option>
        </select>
      )}
      {aMao && <input id={`${base}-forn-nome`} aria-label="Nome do fornecedor" style={forns.length ? { marginTop: 8 } : undefined} value={valor.nome} maxLength={160} onChange={e => onChange({ id: '', outro: true, nome: e.target.value })} placeholder="ex.: Rectificadora Central" />}
    </>
  )
}

// As fotografias de um momento (a entrega ou o levantamento). As que têm lugar marcado repetem-se tocando-lhes;
// as soltas (danos, outras) juntam-se e tiram-se uma a uma. Cada uma segue para o servidor logo que é tirada.
function ForaFotos({ hid, momento, fotos, setFotos, zonas, obrig, solta, soltaTxt, say, verFoto, antes }: {
  hid: string; momento: 'out' | 'back'; fotos: any[]; setFotos: (f: (a: any[]) => any[]) => void
  zonas: string[]; obrig: string[]; solta?: 'damage' | 'extra'; soltaTxt?: string
  say: (k: 'err' | 'ok', t: string) => void; verFoto: (u: string) => void; antes?: () => void
}) {
  const inp = useRef<HTMLInputElement>(null), alvo = useRef('')
  const [aEnviar, setAEnviar] = useState<string | null>(null)
  const tirar = (z: string) => { if (aEnviar) return; antes?.(); alvo.current = z; inp.current?.click() }
  const enviar = async (file?: File | null) => {
    const z = alvo.current
    if (!file || !z) return
    setAEnviar(z)
    try {
      const b64 = await fotoParaEnvio(file)
      const r = await api(`/api/v1/handovers/${hid}/photos`, { method: 'POST', body: JSON.stringify({ moment: momento, zone: z, imageBase64: b64 }) })
      const fixa = zonas.includes(z)
      setFotos(a => [...a.filter(f => !(fixa && f.zone === z)), r.photo])
    } catch (e: any) { say('err', foraErro(e, 'A fotografia não seguiu.')) }
    finally { setAEnviar(null) }
  }
  const tira = async (p: any) => {
    try { await api(`/api/v1/handovers/photos/${p.id}`, { method: 'DELETE' }); setFotos(a => a.filter(f => f.id !== p.id)) }
    catch (e: any) { say('err', foraErro(e, 'Não foi possível tirar a fotografia.')) }
  }
  const soltas = solta ? fotos.filter(f => f.zone === solta) : []
  return (
    <div className="fora-fotos">
      <input ref={inp} type="file" accept="image/*" capture="environment" hidden onChange={e => { foraACaminho(enviar(e.target.files?.[0])); e.target.value = '' }} />
      {zonas.length > 0 && (
        <div className="photo-grid">
          {zonas.map(z => {
            const f = fotos.find(x => x.zone === z), nome = FORA_NOME_ZONA[z] || z
            return (
              <button type="button" key={z} data-zona={z} className={`photo-slot ${f ? 'done' : ''}`} disabled={!!aEnviar} onClick={() => tirar(z)} aria-label={`${f ? 'Repetir a fotografia' : 'Tirar a fotografia'}: ${nome}`}>
                {aEnviar === z ? <span className="photo-icon"><i className="ti ti-loader-2 spin" aria-hidden="true"></i></span>
                  : f?.url ? <img src={f.url} alt={nome} />
                  : <span className="photo-icon"><i className={`ti ${f ? 'ti-photo-check' : 'ti-camera'}`} aria-hidden="true"></i></span>}
                <span>{nome}{obrig.includes(z) && !f ? <em className="req"> *</em> : null}</span>
              </button>
            )
          })}
        </div>
      )}
      {solta && (
        <div className="fora-soltas">
          {soltas.map(f => (
            <div key={f.id} className="fora-solta">
              <button type="button" className="fora-solta-img" onClick={() => f.url && verFoto(f.url)} aria-label="Ver a fotografia">{f.url ? <img src={f.url} alt="" /> : <i className="ti ti-photo-check" aria-hidden="true"></i>}</button>
              <button type="button" className="fora-solta-x" aria-label="Tirar esta fotografia" onClick={() => tira(f)}><i className="ti ti-x" aria-hidden="true"></i></button>
            </div>
          ))}
          <button type="button" className="fora-solta-mais" data-zona={solta} disabled={!!aEnviar} onClick={() => tirar(solta)}>
            <i className={`ti ${aEnviar === solta ? 'ti-loader-2 spin' : 'ti-camera-plus'}`} aria-hidden="true"></i><span>{soltaTxt || 'Juntar fotografia'}</span>
          </button>
        </div>
      )}
    </div>
  )
}

function ForaFalta({ falta, tentou }: { falta: string[]; tentou: boolean }) {
  if (!falta.length) return <div className="count-bar ok fora-falta"><i className="ti ti-circle-check" aria-hidden="true"></i><span>Está tudo preenchido.</span></div>
  if (!tentou) return null
  return <div className="count-bar bad fora-falta" role="alert"><i className="ti ti-alert-triangle" aria-hidden="true"></i><span>Falta: {falta.join('; ')}.</span></div>
}

// ── A ENTREGA: como o carro fica no fornecedor ───────────────
function ForaEntrega({ h, dados, say, verFoto, onFim, onFechar, onDesistir }: { h: any; dados: any; say: (k: 'err' | 'ok', t: string) => void; verFoto: (u: string) => void; onFim: (nome: string) => void; onFechar: () => void; onDesistir: (parar: () => void) => void }) {
  const forns: any[] = dados.suppliers || []
  const svcs: any[] = (dados.services || []).filter((s: any) => s.status !== 'not_done')
  const t0: any[] = h.tasks || []
  const [forn, setForn] = useState<ForaForn>({ id: h.supplierId || '', outro: !h.supplierId, nome: h.supplierId ? '' : (h.providerName || '') })
  const [svcSel, setSvcSel] = useState<string[]>(t0.filter(t => t.serviceId).map(t => t.serviceId))
  const [outros, setOutros] = useState<string[]>(() => { const l = t0.filter(t => !t.serviceId).map(t => t.label); return l.length || svcs.length ? l : [''] })
  const [instr, setInstr] = useState(h.workNote || '')
  const [km, setKm] = useState(h.out.km != null ? String(h.out.km) : '')
  const [fuel, setFuel] = useState<number | null>(h.out.fuel ?? null)
  const [luzes, setLuzes] = useState<boolean | null>(h.out.warnings ?? null)
  const [luzesNota, setLuzesNota] = useState(h.out.warningsNote || '')
  const [itens, setItens] = useState<{ label: string; with: boolean }[]>(h.out.items || [])
  const [itensNota, setItensNota] = useState(h.out.itemsNote || '')
  const [novoItem, setNovoItem] = useState('')
  const [danos, setDanos] = useState(h.out.damageNote || '')
  const [quem, setQuem] = useState(h.out.receiver || '')
  const [obs, setObs] = useState(h.out.note || '')
  const [fotos, setFotos] = useState<any[]>(h.out.photos || [])
  const [assinar, setAssinar] = useState(false)
  const [sig, setSig] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [tentou, setTentou] = useState(false)

  const nomeForn = forn.id ? (forns.find(s => s.id === forn.id)?.name || h.providerName) : forn.nome.trim()
  const tarefas = [...svcs.filter(s => svcSel.includes(s.id)).map(s => ({ serviceId: s.id })), ...outros.map(l => l.trim()).filter(Boolean).map(label => ({ label }))]
  const corpo = {
    ...(forn.id ? { supplierId: forn.id } : forn.nome.trim() ? { supplierId: null, providerName: forn.nome.trim() } : {}),
    workNote: instr, tasks: tarefas, km: km ? parseInt(km, 10) : null, fuel, warnings: luzes, warningsNote: luzes ? luzesNota : null,
    items: itens, itemsNote: itensNota, damageNote: danos, receiver: quem, note: obs,
  }
  const auto = useGuardarSozinho(`/api/v1/handovers/${h.id}`, corpo)

  const falta: string[] = []
  if (!nomeForn) falta.push('o fornecedor')
  if (!tarefas.length) falta.push('o que é para fazer')
  if (!km) falta.push('os quilómetros')
  if (fuel == null) falta.push('o combustível')
  if (luzes == null) falta.push('dizer se há luzes de avaria no painel')
  else if (luzes && !luzesNota.trim()) falta.push('dizer que luzes estão acesas')
  const semFoto = FORA_ZONAS.filter(z => !fotos.some(f => f.zone === z.key))
  if (semFoto.length) falta.push(semFoto.length === 1 ? `a fotografia: ${semFoto[0].label.toLowerCase()}` : `${semFoto.length} fotografias (${semFoto.map(z => z.label.toLowerCase()).join(', ')})`)
  if (quem.trim().length < 2) falta.push('o nome de quem recebeu o carro')

  const concluir = async () => {
    setTentou(true)
    if (falta.length || busy) return
    setBusy(true)
    try {
      await auto.assentar()
      await api(`/api/v1/handovers/${h.id}/out`, { method: 'POST', body: JSON.stringify({ ...corpo, ...(sig ? { signatureBase64: sig.split(',')[1] } : {}) }) })
      auto.parar(); onFim(nomeForn)
    } catch (e: any) { say('err', foraErro(e, 'Não foi possível concluir a entrega.')); setBusy(false) }
  }
  const fechar = async () => {
    setBusy(true)
    if (await auto.gravar()) onFechar()
    else { setBusy(false); say('err', 'Não consegui guardar o que preencheste: parece não haver ligação à internet. Tenta outra vez antes de fechar.') }
  }
  const juntarItem = () => {
    const l = novoItem.trim().replace(/\s+/g, ' ')
    if (!l) return
    if (!itens.some(i => i.label.toLowerCase() === l.toLowerCase())) setItens([...itens, { label: l, with: true }])
    setNovoItem('')
  }
  const kmEntrada = dados.entry?.km
  const vao = itens.filter(i => i.with).length

  return (
    <div className="fora-form" id="fora-entrega">
      <div className="fora-form-top">
        <strong>Deixar o carro num fornecedor</strong>
        <span>Guarda-se sozinho enquanto preenches. Podes fechar e continuar depois.</span>
      </div>

      <section>
        <h3>Fornecedor <span className="req">*</span></h3>
        <ForaFornecedor forns={forns} valor={forn} onChange={setForn} base="fora-e" />
      </section>

      <section>
        <h3>O que é para fazer <span className="req">*</span></h3>
        {svcs.length > 0 && <p className="fora-sub">Dos serviços deste carro, os que o fornecedor vai fazer:</p>}
        <div className="fora-lista">
          {svcs.map(s => {
            const on = svcSel.includes(s.id)
            return (
              <button type="button" key={s.id} className={`chk ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setSvcSel(on ? svcSel.filter(x => x !== s.id) : [...svcSel, s.id])}>
                <span className="chk-box">{on && <i className="ti ti-check" aria-hidden="true"></i>}</span>{s.name}
              </button>
            )
          })}
        </div>
        {outros.map((l, i) => (
          <div key={i} className="fora-linha">
            <input aria-label="Outro trabalho pedido" value={l} maxLength={200} onChange={e => setOutros(outros.map((x, j) => (j === i ? e.target.value : x)))} placeholder="ex.: rectificar a cabeça do motor" />
            <button type="button" className="btn-icon" aria-label="Tirar esta linha" onClick={() => setOutros(outros.filter((_, j) => j !== i))}><i className="ti ti-x" aria-hidden="true"></i></button>
          </div>
        ))}
        {svcSel.length + outros.length < 20 && <button type="button" className="lanc-link fora-mais" onClick={() => setOutros([...outros, ''])}><i className="ti ti-plus" aria-hidden="true"></i> {svcs.length ? 'Outro trabalho, escrito à mão' : 'Outro trabalho'}</button>}
        <label className="fl" htmlFor="fora-instr" style={{ marginTop: 12 }}>Instruções para o fornecedor <span className="opt-tag">opcional</span></label>
        <textarea id="fora-instr" rows={2} maxLength={2000} value={instr} onChange={e => setInstr(e.target.value)} placeholder="ex.: não mexer na centralina; ligar antes de trocar peças" />
      </section>

      <section>
        <h3>Como vai o carro</h3>
        <div className="grid2">
          <div>
            <label className="fl" htmlFor="fora-km">Quilómetros <span className="req">*</span></label>
            <input id="fora-km" inputMode="numeric" pattern="[0-9]*" value={km} onChange={e => setKm(soDigitos(e.target.value, 7))} placeholder="ex.: 87340" />
            {kmEntrada != null && <p className={`fora-ref ${km && parseInt(km, 10) < kmEntrada ? 'aviso' : ''}`}>À entrada na oficina: {kmPt(kmEntrada)}{km && parseInt(km, 10) < kmEntrada ? '. Está a menos: confirma o número.' : ''}</p>}
          </div>
          <div>
            <label className="fl">Combustível <span className="req">*</span>{fuel != null ? ` — ${combPct(fuel)}` : ''}</label>
            <ForaCombustivel valor={fuel} onChange={setFuel} nome="Combustível à entrega" />
          </div>
        </div>
        <label className="fl" style={{ marginTop: 14 }}>Há luzes de avaria acesas no painel? <span className="req">*</span></label>
        <SimNao valor={luzes} onChange={setLuzes} nome="Luzes de avaria no painel" />
        {luzes && <input id="fora-luzes" aria-label="Que luzes estão acesas" style={{ marginTop: 8 }} value={luzesNota} maxLength={1000} onChange={e => setLuzesNota(e.target.value)} placeholder="Quais? ex.: motor, ABS" />}
        <label className="fl" htmlFor="fora-danos" style={{ marginTop: 14 }}>Danos que o carro já tem <span className="opt-tag">opcional</span></label>
        <textarea id="fora-danos" rows={2} maxLength={2000} value={danos} onChange={e => setDanos(e.target.value)} placeholder="ex.: risco na porta esquerda, pára-choques de trás rachado" />
        <ForaFotos hid={h.id} momento="out" fotos={fotos} setFotos={setFotos} zonas={[]} obrig={[]} solta="damage" soltaTxt="Fotografar um dano" say={say} verFoto={verFoto} antes={auto.gravar} />
      </section>

      <section>
        <h3>O que vai com o carro</h3>
        <p className="fora-sub">Marca o que fica no fornecedor com o carro. No levantamento confere-se uma a uma.</p>
        <div className="fora-lista fora-itens">
          {itens.map((it, i) => (
            <button type="button" key={it.label} className={`chk ${it.with ? 'on' : ''}`} aria-pressed={it.with} onClick={() => setItens(itens.map((x, j) => (j === i ? { ...x, with: !x.with } : x)))}>
              <span className="chk-box">{it.with && <i className="ti ti-check" aria-hidden="true"></i>}</span>{it.label}
            </button>
          ))}
        </div>
        <div className="fora-linha">
          <input aria-label="Outra coisa que vai com o carro" value={novoItem} maxLength={60} onChange={e => setNovoItem(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); juntarItem() } }} placeholder="Outra coisa: ex.: peça nova na mala" />
          <button type="button" className="btn-ghost btn-sm fora-juntar" disabled={!novoItem.trim() || itens.length >= 40} onClick={juntarItem}>Juntar</button>
        </div>
        <p className="fora-ref">{vao === 0 ? 'Nada marcado: o carro vai sem acessórios.' : vao === 1 ? 'Vai 1 coisa com o carro.' : `Vão ${vao} coisas com o carro.`}</p>
      </section>

      <section>
        <h3>Fotografias <span className="req">*</span></h3>
        <p className="fora-sub">O painel com a ignição ligada (quilómetros e luzes à vista) e as quatro faces do carro.</p>
        <ForaFotos hid={h.id} momento="out" fotos={fotos} setFotos={setFotos} zonas={FORA_ZONAS.map(z => z.key)} obrig={FORA_ZONAS.map(z => z.key)} solta="extra" soltaTxt="Outra fotografia" say={say} verFoto={verFoto} antes={auto.gravar} />
      </section>

      <section>
        <h3>Quem recebeu o carro <span className="req">*</span></h3>
        <input id="fora-quem" aria-label="Nome de quem recebeu o carro" value={quem} maxLength={160} onChange={e => setQuem(e.target.value)} placeholder="Nome da pessoa no fornecedor" />
        {assinar
          ? <div className="fora-sig"><label className="fl">Assinatura de quem recebeu <span className="opt-tag">opcional</span></label><SignaturePad onChange={setSig} /></div>
          : <button type="button" className="lanc-link fora-mais" onClick={() => setAssinar(true)}><i className="ti ti-signature" aria-hidden="true"></i> Recolher a assinatura (opcional)</button>}
        <label className="fl" htmlFor="fora-obs" style={{ marginTop: 12 }}>Observações <span className="opt-tag">opcional</span></label>
        <textarea id="fora-obs" rows={2} maxLength={2000} value={obs} onChange={e => setObs(e.target.value)} placeholder="ex.: ficaram de ligar na sexta" />
      </section>

      <ForaFalta falta={falta} tentou={tentou} />
      <button type="button" className="btn-primary fora-concluir" disabled={busy} onClick={concluir}>{busy ? 'A guardar…' : 'Concluir: o carro fica no fornecedor'}</button>
      <div className="fora-form-fim">
        <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={fechar}>Fechar e continuar depois</button>
        <button type="button" className="btn-ghost btn-sm danger" disabled={busy} onClick={() => onDesistir(auto.parar)}>Desistir desta entrega</button>
      </div>
    </div>
  )
}

// ── O LEVANTAMENTO: conferir o trabalho e o carro ────────────
function ForaLevantar({ h, say, verFoto, onFim, onFechar }: { h: any; say: (k: 'err' | 'ok', t: string) => void; verFoto: (u: string) => void; onFim: (r: any) => void; onFechar: () => void }) {
  const tarefas: any[] = h.tasks || []
  const foram: string[] = (h.out.items || []).filter((i: any) => i.with).map((i: any) => i.label)
  const [res, setRes] = useState<Record<string, { result: string | null; note: string }>>(() => Object.fromEntries(tarefas.map(t => [t.id, { result: t.result || null, note: t.resultNote || '' }])))
  const [km, setKm] = useState(h.back.km != null ? String(h.back.km) : '')
  const [fuel, setFuel] = useState<number | null>(h.back.fuel ?? null)
  const [luzes, setLuzes] = useState<boolean | null>(h.back.warnings ?? null)
  const [luzesNota, setLuzesNota] = useState(h.back.warningsNote || '')
  const [itens, setItens] = useState<Record<string, boolean | null>>(() => {
    const m: Record<string, boolean | null> = {}
    for (const l of foram) m[l] = null
    for (const i of h.back.items || []) if (i.label in m) m[i.label] = i.ok === true
    return m
  })
  const [danoNovo, setDanoNovo] = useState<boolean | null>(h.back.newDamage ?? null)
  const [danoNota, setDanoNota] = useState(h.back.damageNote || '')
  const [quem, setQuem] = useState(h.back.giver || '')
  const [problema, setProblema] = useState(!!h.back.problem)
  const [obs, setObs] = useState(h.back.note || '')
  const [fotos, setFotos] = useState<any[]>(h.back.photos || [])
  const [assinar, setAssinar] = useState(false)
  const [sig, setSig] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [tentou, setTentou] = useState(false)

  const corpo = {
    taskResults: tarefas.map(t => ({ id: t.id, result: res[t.id]?.result || null, resultNote: res[t.id]?.result && res[t.id].result !== 'done' ? res[t.id].note : null })),
    backKm: km ? parseInt(km, 10) : null, backFuel: fuel, backWarnings: luzes, backWarningsNote: luzes ? luzesNota : null,
    backItems: foram.filter(l => itens[l] != null).map(l => ({ label: l, ok: itens[l] === true })),
    backNewDamage: danoNovo, backDamageNote: danoNovo ? danoNota : null, backGiver: quem, backProblem: problema, backNote: obs,
  }
  const auto = useGuardarSozinho(`/api/v1/handovers/${h.id}`, corpo)
  const kmN = km ? parseInt(km, 10) : null

  const falta: string[] = []
  if (tarefas.some(t => !res[t.id]?.result)) falta.push('dizer como ficou cada trabalho pedido')
  if (kmN == null) falta.push('os quilómetros')
  else if (h.out.km != null && kmN < h.out.km) falta.push(`os quilómetros certos (à entrega tinha ${kmPt(h.out.km)})`)
  if (fuel == null) falta.push('o combustível')
  if (luzes == null) falta.push('dizer se há luzes de avaria no painel')
  else if (luzes && !luzesNota.trim()) falta.push('dizer que luzes estão acesas')
  if (foram.some(l => itens[l] == null)) falta.push('conferir tudo o que foi com o carro')
  if (danoNovo == null) falta.push('dizer se há danos novos')
  else if (danoNovo) {
    if (!danoNota.trim()) falta.push('descrever os danos novos')
    if (!fotos.some(f => f.zone === 'damage')) falta.push('a fotografia dos danos novos')
  }
  if (!fotos.some(f => f.zone === 'dash')) falta.push('a fotografia do painel')
  if (problema && !obs.trim()) falta.push('dizer nas observações qual é o problema')

  // o que já se vê que não bate — para quem levanta saber, antes de concluir, o que fica assinalado
  const porque = foraPorque({ tasks: tarefas.map(t => ({ result: res[t.id]?.result })), out: h.out, back: { items: corpo.backItems, newDamage: danoNovo, warnings: luzes, problem: problema } })

  const concluir = async () => {
    setTentou(true)
    if (falta.length || busy) return
    setBusy(true)
    try {
      await auto.assentar()
      const r = await api(`/api/v1/handovers/${h.id}/back`, { method: 'POST', body: JSON.stringify({ ...corpo, ...(sig ? { signatureBase64: sig.split(',')[1] } : {}) }) })
      auto.parar(); onFim(r)
    } catch (e: any) { say('err', foraErro(e, 'Não foi possível concluir o levantamento.')); setBusy(false) }
  }
  const fechar = async () => {
    setBusy(true)
    if (await auto.gravar()) onFechar()
    else { setBusy(false); say('err', 'Não consegui guardar o que preencheste: parece não haver ligação à internet. Tenta outra vez antes de fechar.') }
  }

  return (
    <div className="fora-form" id="fora-levantar">
      <div className="fora-form-top">
        <strong>Levantar de {h.providerName}</strong>
        <span>Lá desde {diaPt(h.out.at)} ({foraHa(foraDias(h.out.at))}). Confere o trabalho e o carro antes de o trazer.</span>
      </div>

      <section>
        <h3>O trabalho pedido <span className="req">*</span></h3>
        {h.workNote && <p className="fora-sub">Instruções dadas: {h.workNote}</p>}
        {tarefas.map(t => {
          const r = res[t.id] || { result: null, note: '' }
          return (
            <div key={t.id} className="fora-tarefa" data-tarefa={t.label}>
              <div className="fora-tarefa-nome">{t.label}</div>
              <div className="seg-row fora-res" role="group" aria-label={`Como ficou: ${t.label}`}>
                {FORA_RES.map(([k, l]) => <button type="button" key={k} className={`seg ${r.result === k ? 'on' : ''} r-${k}`} aria-pressed={r.result === k} onClick={() => setRes({ ...res, [t.id]: { ...r, result: k } })}>{l}</button>)}
              </div>
              {r.result && r.result !== 'done' && <input aria-label={`O que ficou por resolver: ${t.label}`} style={{ marginTop: 8 }} value={r.note} maxLength={1000} onChange={e => setRes({ ...res, [t.id]: { ...r, note: e.target.value } })} placeholder="O que ficou por resolver?" />}
            </div>
          )
        })}
      </section>

      <section>
        <h3>Como volta o carro</h3>
        <div className="grid2">
          <div>
            <label className="fl" htmlFor="fora-bkm">Quilómetros <span className="req">*</span></label>
            <input id="fora-bkm" inputMode="numeric" pattern="[0-9]*" value={km} onChange={e => setKm(soDigitos(e.target.value, 7))} placeholder={h.out.km != null ? `à entrega: ${h.out.km}` : ''} />
            {h.out.km != null && <p className={`fora-ref ${kmN != null && kmN < h.out.km ? 'aviso' : ''}`}>
              {kmN == null ? `À entrega: ${kmPt(h.out.km)}.` : kmN < h.out.km ? `À entrega tinha ${kmPt(h.out.km)}: não pode ter menos.` : `À entrega: ${kmPt(h.out.km)}. Fez ${kmPt(kmN - h.out.km)} lá fora.`}</p>}
          </div>
          <div>
            <label className="fl">Combustível <span className="req">*</span>{fuel != null ? ` — ${combPct(fuel)}` : ''}</label>
            <ForaCombustivel valor={fuel} onChange={setFuel} nome="Combustível ao levantar" />
            {h.out.fuel != null && <p className="fora-ref">À entrega: {combPct(h.out.fuel)}.</p>}
          </div>
        </div>
        <label className="fl" style={{ marginTop: 14 }}>Há luzes de avaria acesas no painel? <span className="req">*</span></label>
        <SimNao valor={luzes} onChange={setLuzes} nome="Luzes de avaria no painel" />
        {luzes && <input id="fora-bluzes" aria-label="Que luzes estão acesas" style={{ marginTop: 8 }} value={luzesNota} maxLength={1000} onChange={e => setLuzesNota(e.target.value)} placeholder="Quais? ex.: motor, ABS" />}
        <p className="fora-ref">À entrega: {h.out.warnings ? `acesas (${h.out.warningsNote || 'sem descrição'})` : 'nenhuma luz de avaria'}.</p>
      </section>

      <section>
        <h3>O que foi com o carro{foram.length > 0 && <span className="req"> *</span>}</h3>
        {foram.length === 0 ? <p className="fora-sub">Não ficou nada registado como tendo ido com o carro.</p> : foram.map(l => (
          <div key={l} className="fora-item" data-item={l}>
            <span>{l}</span>
            <div className="seg-row" role="group" aria-label={`Conferir: ${l}`}>
              <button type="button" className={`seg ${itens[l] === true ? 'on' : ''}`} aria-pressed={itens[l] === true} onClick={() => setItens({ ...itens, [l]: true })}>Está</button>
              <button type="button" className={`seg ${itens[l] === false ? 'on' : ''} r-not_done`} aria-pressed={itens[l] === false} onClick={() => setItens({ ...itens, [l]: false })}>Falta</button>
            </div>
          </div>
        ))}
        {h.out.itemsNote && <p className="fora-ref">Nota da entrega: {h.out.itemsNote}</p>}
      </section>

      <section>
        <h3>Danos novos <span className="req">*</span></h3>
        <p className="fora-sub">{h.out.damageNote ? `À entrega já tinha: ${h.out.damageNote}` : 'À entrega não ficou nenhum dano registado.'}</p>
        <SimNao valor={danoNovo} onChange={setDanoNovo} nome="Há danos novos" />
        {danoNovo && (
          <>
            <textarea id="fora-bdanos" aria-label="Descrição dos danos novos" style={{ marginTop: 8 }} rows={2} maxLength={2000} value={danoNota} onChange={e => setDanoNota(e.target.value)} placeholder="O que apareceu de novo? ex.: amolgadela no pára-choques da frente" />
            <ForaFotos hid={h.id} momento="back" fotos={fotos} setFotos={setFotos} zonas={[]} obrig={[]} solta="damage" soltaTxt="Fotografar o dano" say={say} verFoto={verFoto} antes={auto.gravar} />
          </>
        )}
      </section>

      <section>
        <h3>Fotografias <span className="req">*</span></h3>
        <p className="fora-sub">O painel com a ignição ligada não pode faltar. As quatro faces servem para comparar com a entrega.</p>
        <ForaFotos hid={h.id} momento="back" fotos={fotos} setFotos={setFotos} zonas={FORA_ZONAS.map(z => z.key)} obrig={['dash']} solta="extra" soltaTxt="Outra fotografia" say={say} verFoto={verFoto} antes={auto.gravar} />
      </section>

      <section>
        <h3>Para fechar</h3>
        <label className="fl" htmlFor="fora-bquem">Quem entregou o carro <span className="opt-tag">opcional</span></label>
        <input id="fora-bquem" value={quem} maxLength={160} onChange={e => setQuem(e.target.value)} placeholder="Nome da pessoa no fornecedor" />
        {assinar
          ? <div className="fora-sig"><label className="fl">Assinatura de quem entregou <span className="opt-tag">opcional</span></label><SignaturePad onChange={setSig} /></div>
          : <button type="button" className="lanc-link fora-mais" onClick={() => setAssinar(true)}><i className="ti ti-signature" aria-hidden="true"></i> Recolher a assinatura (opcional)</button>}
        <button type="button" className={`chk fora-problema ${problema ? 'on' : ''}`} aria-pressed={problema} onClick={() => setProblema(!problema)}>
          <span className="chk-box">{problema && <i className="ti ti-check" aria-hidden="true"></i>}</span>Há outro problema a assinalar ao dono
        </button>
        <label className="fl" htmlFor="fora-bobs" style={{ marginTop: 12 }}>Observações {problema ? <span className="req">*</span> : <span className="opt-tag">opcional</span>}</label>
        <textarea id="fora-bobs" rows={2} maxLength={2000} value={obs} onChange={e => setObs(e.target.value)} placeholder={problema ? 'Qual é o problema?' : 'ex.: o fornecedor recomenda trocar as pastilhas'} />
      </section>

      {porque.length > 0 && <div className="fora-veredicto" role="status"><i className="ti ti-alert-triangle" aria-hidden="true"></i><span>Fica assinalado para o dono: {porque.join('; ')}.</span></div>}
      <ForaFalta falta={falta} tentou={tentou} />
      <button type="button" className="btn-primary fora-concluir" disabled={busy} onClick={concluir}>{busy ? 'A guardar…' : 'Concluir o levantamento'}</button>
      <div className="fora-form-fim">
        <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={fechar}>Fechar e continuar depois</button>
      </div>
    </div>
  )
}

// ── O registo de uma ida, para ler ───────────────────────────
function ForaResumo({ h, verFoto }: { h: any; verFoto: (u: string) => void }) {
  const voltou = h.status === 'back'
  const Tira = ({ fotos }: { fotos: any[] }) => fotos.length === 0 ? null : (
    <div className="fora-tira">
      {fotos.map((f: any) => (
        <button type="button" key={f.id} onClick={() => f.url && verFoto(f.url)} aria-label={`Ver a fotografia: ${FORA_NOME_ZONA[f.zone] || f.zone}`}>
          {f.url ? <img src={f.url} alt={FORA_NOME_ZONA[f.zone] || f.zone} loading="lazy" /> : <i className="ti ti-photo-off" aria-hidden="true"></i>}
          <span>{FORA_NOME_ZONA[f.zone] || f.zone}</span>
        </button>
      ))}
    </div>
  )
  const vao = (h.out.items || []).filter((i: any) => i.with).map((i: any) => i.label)
  const kmFora = voltou && h.out.km != null && h.back.km != null ? h.back.km - h.out.km : null
  return (
    <div className="fora-resumo">
      <h4>O que foi pedido</h4>
      <ul className="fora-pedido">
        {(h.tasks || []).map((t: any) => (
          <li key={t.id}>
            <span>{t.label}{t.resultNote ? <small> — {t.resultNote}</small> : null}</span>
            {t.result && <em className={`fora-r r-${t.result}`}>{FORA_RES.find(r => r[0] === t.result)?.[1]}</em>}
          </li>
        ))}
      </ul>
      {h.workNote && <p className="fora-ref">Instruções: {h.workNote}</p>}

      <h4>Como foi deixado</h4>
      <dl className="fora-dl">
        <div><dt>Quando</dt><dd>{h.out.at ? dataHoraPt(h.out.at) : '—'}{h.out.by ? `, por ${h.out.by}` : ''}</dd></div>
        <div><dt>Quilómetros</dt><dd>{h.out.km != null ? kmPt(h.out.km) : '—'}</dd></div>
        <div><dt>Combustível</dt><dd>{combPct(h.out.fuel)}</dd></div>
        <div><dt>Luzes de avaria</dt><dd>{h.out.warnings == null ? '—' : h.out.warnings ? `Sim: ${h.out.warningsNote || 'sem descrição'}` : 'Não'}</dd></div>
        <div><dt>Foi com o carro</dt><dd>{vao.length ? vao.join(', ') : 'Nada'}{h.out.itemsNote ? ` (${h.out.itemsNote})` : ''}</dd></div>
        <div><dt>Danos que já tinha</dt><dd>{h.out.damageNote || 'Nenhum registado'}</dd></div>
        <div><dt>Recebido por</dt><dd>{h.out.receiver || '—'}{h.out.signed ? ' (assinou)' : ''}</dd></div>
        {h.out.note && <div><dt>Observações</dt><dd>{h.out.note}</dd></div>}
      </dl>
      {h.out.signatureUrl && <img className="fora-assinatura" src={h.out.signatureUrl} alt={`Assinatura de ${h.out.receiver || 'quem recebeu'}`} />}
      <Tira fotos={h.out.photos || []} />

      {voltou && (
        <>
          <h4>Como voltou</h4>
          <dl className="fora-dl">
            <div><dt>Quando</dt><dd>{h.back.at ? dataHoraPt(h.back.at) : '—'}{h.back.by ? `, por ${h.back.by}` : ''}</dd></div>
            <div><dt>Quilómetros</dt><dd>{h.back.km != null ? kmPt(h.back.km) : '—'}{kmFora != null ? ` (fez ${kmPt(kmFora)} lá fora)` : ''}</dd></div>
            <div><dt>Combustível</dt><dd>{combPct(h.back.fuel)}{h.out.fuel != null ? ` (à entrega: ${combPct(h.out.fuel)})` : ''}</dd></div>
            <div><dt>Luzes de avaria</dt><dd>{h.back.warnings == null ? '—' : h.back.warnings ? `Sim: ${h.back.warningsNote || 'sem descrição'}` : 'Não'}</dd></div>
            {(h.back.items || []).length > 0 && <div><dt>Conferido</dt><dd>{(h.back.items || []).map((i: any) => `${i.label}: ${i.ok ? 'está' : 'FALTA'}`).join(' · ')}</dd></div>}
            <div><dt>Danos novos</dt><dd>{h.back.newDamage == null ? '—' : h.back.newDamage ? `Sim: ${h.back.damageNote || 'sem descrição'}` : 'Não'}</dd></div>
            {h.back.giver && <div><dt>Entregue por</dt><dd>{h.back.giver}{h.back.signed ? ' (assinou)' : ''}</dd></div>}
            {h.back.note && <div><dt>Observações</dt><dd>{h.back.note}</dd></div>}
          </dl>
          {h.back.signatureUrl && <img className="fora-assinatura" src={h.back.signatureUrl} alt={`Assinatura de ${h.back.giver || 'quem entregou'}`} />}
          <Tira fotos={h.back.photos || []} />
        </>
      )}
    </div>
  )
}

// ── O bloco «Fora da oficina», no separador Trabalho do carro ─
function ForaDaOficina({ joId, dados, recarregar, aoMudar, say, verFoto, modo, setModo }: {
  joId: string; dados: any; recarregar: () => Promise<any>; aoMudar: () => void; say: (k: 'err' | 'ok', t: string) => void
  verFoto: (u: string) => void; modo: string | null; setModo: (m: string | null) => void
}) {
  const [ask, setAsk] = useState<any>(null)
  const [novo, setNovo] = useState<ForaForn>({ id: '', outro: false, nome: '' })
  const [busy, setBusy] = useState(false)
  const [aberta, setAberta] = useState<string | null>(null)
  // Um formulário só abre com o que está no servidor NESTE momento: espera-se pelo que ainda ia a caminho e lê-se de novo.
  const [pronto, setPronto] = useState(false)
  const querForm = modo === 'entrega' || modo === 'levantar'
  useEffect(() => {
    setPronto(false)
    if (!querForm) return
    let vivo = true
    ;(async () => { while (foraEmCurso.size) await Promise.allSettled([...foraEmCurso]); await recarregar(); if (vivo) setPronto(true) })()
    return () => { vivo = false }
  }, [modo])
  if (!dados) return null
  const hs: any[] = dados.handovers || []
  const rasc = hs.find(h => h.status === 'draft'), fora = hs.find(h => h.status === 'out'), passadas = hs.filter(h => h.status === 'back')
  const pode = !!dados.canManage, forns: any[] = dados.suppliers || []
  const livre = !rasc && !fora
  if (!hs.length && !(pode && dados.carOpen)) return null       // nada para mostrar a quem não gere o carro

  const comecar = async () => {
    setBusy(true)
    try {
      await api('/api/v1/handovers', { method: 'POST', body: JSON.stringify(novo.id ? { jobOrderId: joId, supplierId: novo.id } : { jobOrderId: joId, providerName: novo.nome.trim() }) })
      await recarregar(); setNovo({ id: '', outro: false, nome: '' }); setModo('entrega')
    } catch (e: any) { say('err', foraErro(e, 'Não foi possível começar a entrega.')); await recarregar(); setModo(null) }
    finally { setBusy(false) }
  }
  const desistir = (h: any, parar?: () => void) => setAsk({
    text: `Desistir da entrega a ${h.providerName}?`, detail: 'Apaga o que foi preenchido e as fotografias desta entrega. O carro continua na oficina.', yes: 'Desistir', danger: true,
    run: async () => {
      parar?.()
      try { await api(`/api/v1/handovers/${h.id}`, { method: 'DELETE' }); setModo(null); await recarregar() }
      catch (e: any) { say('err', foraErro(e, 'Não foi possível apagar a entrega.')) }
    },
  })
  const apagar = (h: any) => setAsk({
    text: `Apagar o registo da ida a ${h.providerName}?`, detail: 'Apaga o registo e as fotografias, da entrega e do levantamento. Não dá para desfazer.', yes: 'Apagar', danger: true,
    run: async () => {
      try { await api(`/api/v1/handovers/${h.id}`, { method: 'DELETE' }); setAberta(null); await recarregar(); aoMudar(); say('ok', 'Registo apagado.') }
      catch (e: any) { say('err', foraErro(e, 'Não foi possível apagar.')) }
    },
  })
  const visto = async (h: any) => {
    try { await api(`/api/v1/handovers/${h.id}/seen`, { method: 'POST', body: '{}' }); await recarregar(); say('ok', 'Dado por visto.') }
    catch (e: any) { say('err', foraErro(e, 'Não foi possível marcar como visto.')) }
  }

  return (
    <div className="fora" id="fora-bloco">
      <ConfirmBox ask={ask} onNo={() => setAsk(null)} onYes={() => { const r = ask?.run; setAsk(null); r?.() }} />
      <h2 className="sec-title" style={{ marginTop: 22 }}>Fora da oficina</h2>

      {fora && modo !== 'levantar' && (
        <div className="fora-cartao la">
          <div className="fora-cartao-top">
            <i className="ti ti-building-store" aria-hidden="true"></i>
            <div><strong>Está em {fora.providerName}</strong><span>Deixado a {diaPt(fora.out.at)} · {foraHa(foraDias(fora.out.at))}{fora.out.by ? ` · por ${fora.out.by}` : ''}</span></div>
          </div>
          <div className="fora-acts">
            {pode && <button type="button" className="btn-primary" onClick={() => setModo('levantar')}>Registar o levantamento</button>}
            <button type="button" className="btn-ghost btn-sm" aria-expanded={aberta === fora.id} onClick={() => setAberta(aberta === fora.id ? null : fora.id)}>{aberta === fora.id ? 'Esconder' : 'Ver como foi deixado'}</button>
          </div>
          {aberta === fora.id && <ForaResumo h={fora} verFoto={verFoto} />}
          {aberta === fora.id && dados.canDelete && <button type="button" className="btn-ghost btn-sm danger fora-apagar" onClick={() => apagar(fora)}><i className="ti ti-trash" aria-hidden="true"></i> Apagar este registo</button>}
        </div>
      )}
      {querForm && !pronto && pode && <p className="hint fora-a-abrir" role="status">A abrir…</p>}
      {fora && modo === 'levantar' && pode && pronto && (
        <ForaLevantar key={fora.id} h={fora} say={say} verFoto={verFoto} onFechar={async () => { await recarregar(); setModo(null) }}
          onFim={async (r: any) => {
            await recarregar(); aoMudar(); setModo(null); setAberta(fora.id)
            if (r?.result === 'problems') say('err', `Carro levantado, mas com problemas: ${(r.reasons || []).join('; ')}. Fica assinalado para o dono.`)
            else say('ok', 'Carro levantado. Bate tudo com o que foi deixado.')
          }} />
      )}

      {rasc && modo !== 'entrega' && (
        <div className="fora-cartao rasc">
          <div className="fora-cartao-top">
            <i className="ti ti-pencil" aria-hidden="true"></i>
            <div><strong>Entrega a {rasc.providerName} por concluir</strong><span>Começada a {diaPt(rasc.createdAt)}. O carro só conta como estando no fornecedor depois de concluída.</span></div>
          </div>
          {pode && (
            <div className="fora-acts">
              <button type="button" className="btn-primary" onClick={() => setModo('entrega')}>Continuar</button>
              <button type="button" className="btn-ghost btn-sm danger" onClick={() => desistir(rasc)}>Desistir</button>
            </div>
          )}
        </div>
      )}
      {rasc && modo === 'entrega' && pode && pronto && (
        <ForaEntrega key={rasc.id} h={rasc} dados={dados} say={say} verFoto={verFoto} onFechar={async () => { await recarregar(); setModo(null) }}
          onDesistir={(parar) => desistir(rasc, parar)}
          onFim={async (nome: string) => { await recarregar(); aoMudar(); setModo(null); say('ok', `Entrega registada. O carro fica em ${nome}.`) }} />
      )}

      {livre && modo !== 'novo' && pode && dados.carOpen && (
        <>
          {passadas.length === 0 && <p className="hint" style={{ marginTop: 0 }}>Quando o carro for para outra oficina (rectificação, alinhamento, pintura…), regista aqui como vai. Ao levantá-lo, confere-se o trabalho e o estado em que volta.</p>}
          <button type="button" className="btn-ghost fora-novo" onClick={() => setModo('novo')}><i className="ti ti-building-store" aria-hidden="true"></i> Deixar o carro num fornecedor</button>
        </>
      )}
      {livre && modo === 'novo' && pode && (
        <div className="fora-form fora-escolha">
          <label className="fl" htmlFor="fora-n-forn">Em que fornecedor fica o carro?</label>
          <ForaFornecedor forns={forns} valor={novo} onChange={setNovo} base="fora-n" />
          <p className="fora-ref">{forns.length ? 'A lista é a de Definições → Fornecedores.' : 'Ainda não há fornecedores na lista da oficina (Definições → Fornecedores): escreve o nome.'}</p>
          <div className="wf-nav">
            <button type="button" className="btn-ghost" onClick={() => setModo(null)}>Cancelar</button>
            <button type="button" className="btn-primary" disabled={busy || !(novo.id || novo.nome.trim())} onClick={comecar}>{busy ? 'A começar…' : 'Começar a entrega'}</button>
          </div>
        </div>
      )}

      {passadas.length > 0 && (
        <div className="fora-passadas">
          {passadas.map(h => {
            const mal = h.back.result === 'problems', porque = mal ? foraPorque(h) : []
            return (
              <div key={h.id} className={`fora-hist ${mal ? 'mal' : ''}`}>
                <button type="button" className="fora-hist-top" aria-expanded={aberta === h.id} onClick={() => setAberta(aberta === h.id ? null : h.id)}>
                  <span className="fora-hist-id"><strong>{h.providerName}</strong><span>{diaPt(h.out.at) === diaPt(h.back.at) ? diaPt(h.out.at) : `${diaPt(h.out.at)} a ${diaPt(h.back.at)}`}</span></span>
                  <span className={`pill ${mal ? 'fora-mal' : 'fora-bem'}`}>{mal ? 'Com problemas' : 'Tudo em ordem'}</span>
                </button>
                {mal && <p className="fora-porque">{porque.length ? porque.join('; ') : 'Assinalado por quem levantou'}.{h.seenAt ? ' Visto pelo dono.' : ''}</p>}
                {aberta === h.id && (
                  <>
                    <ForaResumo h={h} verFoto={verFoto} />
                    <div className="fora-acts">
                      {mal && !h.seenAt && dados.canSee && <button type="button" className="btn-primary btn-sm" onClick={() => visto(h)}>Dar por visto</button>}
                      {dados.canDelete && <button type="button" className="btn-ghost btn-sm danger fora-apagar" onClick={() => apagar(h)}><i className="ti ti-trash" aria-hidden="true"></i> Apagar este registo</button>}
                    </div>
                  </>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// A lista do que se confere ao deixar um carro num fornecedor — em Definições → Fornecedores (quem gere a oficina).
function ForaListaConferir({ say }: { say: (k: 'err' | 'ok', t: string) => void }) {
  const [d, setD] = useState<any>(null)
  const [texto, setTexto] = useState('')
  const [busy, setBusy] = useState(false)
  const ler = (r: any) => { setD(r); setTexto((r.items || []).join('\n')) }
  useEffect(() => { api('/api/v1/handover-config').then(ler).catch(() => setD(null)) }, [])
  if (!d) return null                                                    // servidor de antes do v129: não há o que mostrar
  const linhas = texto.split('\n').map(l => l.trim().replace(/\s+/g, ' ')).filter(Boolean)
  const igual = JSON.stringify(linhas) === JSON.stringify(d.items || [])
  const longa = linhas.find(l => l.length > 60)
  const guardar = async (items: string[]) => {
    setBusy(true)
    try { ler(await api('/api/v1/handover-config', { method: 'PUT', body: JSON.stringify({ items }) })); say('ok', items.length ? 'Lista guardada.' : 'Lista de origem reposta.') }
    catch (e: any) { say('err', foraErro(e, 'Não foi possível guardar a lista.')) }
    finally { setBusy(false) }
  }
  return (
    <div className="fora-conf">
      <h2 className="sec-title" style={{ marginTop: 26 }}>Quando um carro fica num fornecedor</h2>
      <label className="fl" htmlFor="fora-conf-l">O que se confere que vai com o carro: uma coisa por linha</label>
      <textarea id="fora-conf-l" rows={Math.min(14, Math.max(6, linhas.length + 1))} value={texto} onChange={e => setTexto(e.target.value)} />
      <p className="hint" style={{ marginTop: 6 }}>{longa ? `Esta linha é comprida demais (60 letras no máximo): «${longa.slice(0, 40)}…»` : linhas.length > 30 ? 'A lista leva até 30 linhas.' : d.custom ? 'É a lista desta oficina. Aparece a quem deixa um carro num fornecedor, para marcar o que vai com ele.' : 'É a lista de origem. Muda-a para o que a tua oficina costuma conferir.'}</p>
      <div className="wf-nav">
        <button type="button" className="btn-ghost" disabled={busy || !d.custom} onClick={() => guardar([])}>Repor a lista de origem</button>
        <button type="button" className="btn-primary" disabled={busy || igual || !!longa || linhas.length > 30 || linhas.length === 0} onClick={() => guardar(linhas)}>Guardar</button>
      </div>
    </div>
  )
}

// ── STOCK (v127; loja online e fotografias: v128) ────────────
// Artigos, quantidades e peças no carro. Pedido do dono (7 Dez 2026): o mesmo stock para a oficina e para a loja online;
// o gerente regista cada peça que tira e para que carro. A quantidade nunca se escreve: sai dos movimentos.
// Quem vê o quê: a equipa que gere os carros vê os artigos, as quantidades e o preço de venda; o custo, as entradas, as
// contagens e a lista do que saiu são do dono (o servidor é que decide — aqui só se mostra o que ele manda).
const fmtQtd = (v: any) => String(Math.round((Number(v) || 0) * 1000) / 1000).replace('.', ',')
const lerQtd = (t: string): number | null => { const x = String(t || '').trim().replace(/\s/g, '').replace(',', '.'); if (!x || !/^\d*\.?\d*$/.test(x)) return null; const n = Number(x); return Number.isFinite(n) ? n : null }
const soQtd = (t: string) => t.replace(/[^0-9.,]/g, '').slice(0, 10)
const novoOpId = () => { try { return crypto.randomUUID() } catch { return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16) }) } }
const dataHoraPt = (s: any) => new Date(s).toLocaleString('pt-PT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const comIva = (v: any, taxa: number) => Math.round((Number(v) || 0) * (1 + taxa / 100) * 100) / 100

// Um número colado de uma folha de cálculo: aceita «1.234,50», «1,234.50», «1234.5», com ou sem «MT». Negativo não.
function lerNumColado(t: string | undefined): number | null | 'neg' {
  const x = (t || '').replace(/ /g, ' ').trim().replace(/\s*(mt|mzn|meticais)\.?$/i, '').trim()
  if (x === '' || x === '-' || x === '—') return null
  if (/^[-−(]/.test(x)) return 'neg'
  if (!/^[\d.,\s]+$/.test(x)) return NaN
  const c = moneyCanonical(parseMoneyText(x)); return c === '' ? null : Number(c)
}
// Lê artigos colados de uma folha de cálculo. Com uma linha de títulos, as colunas vão pelo nome (em qualquer ordem);
// sem ela, a ordem é: referência, nome, marca, preço de venda, custo, quantidade, onde está.
const COLUNAS_ARTIGO: [string, string[]][] = [
  ['description', ['descricao da loja', 'descricao loja', 'descricao para a loja', 'descricao longa', 'texto da loja', 'texto', 'detalhes']],
  ['shopBackorder', ['por encomenda', 'sob encomenda', 'aceita encomenda', 'encomenda', 'backorder']],
  ['shopLeadDays', ['prazo', 'dias', 'lead time', 'leadtime']],
  ['shop', ['na loja', 'loja online', 'loja', 'online', 'shop']],
  ['category', ['categoria', 'category', 'familia', 'grupo']],
  ['cost', ['custo', 'preco de custo', 'preco custo', 'preco de compra', 'preco compra', 'compra', 'cost']],
  ['salePrice', ['preco de venda', 'preco venda', 'preco', 'pvp', 'venda', 'price', 'valor']],
  ['sku', ['referencia', 'ref', 'sku', 'codigo', 'cod', 'part number', 'partnumber', 'pn', 'part no']],
  ['name', ['nome', 'descricao', 'designacao', 'artigo', 'produto', 'description', 'name']],
  ['brand', ['marca', 'brand', 'fabricante']],
  ['qty', ['quantidade', 'qtd', 'qty', 'stock', 'existencia', 'existencias']],
  ['location', ['onde esta', 'local', 'localizacao', 'prateleira', 'location']],
  ['unit', ['unidade', 'unid', 'un', 'unit']],
  ['notes', ['notas', 'observacoes', 'obs', 'serve em', 'aplicacao', 'notes']],
]
const ORDEM_ARTIGO = ['sku', 'name', 'brand', 'salePrice', 'cost', 'qty', 'location']
// «sim» ou «não» numa célula colada. Vazio = não mexe.
function lerSimNao(t: string | undefined): boolean | null | 'mau' {
  const x = (t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim()
  if (x === '') return null
  if (['sim', 's', 'x', '1', 'true', 'yes', 'y', 'verdadeiro'].includes(x)) return true
  if (['nao', 'n', '0', 'false', 'no', 'falso', '-'].includes(x)) return false
  return 'mau'
}
function lerArtigosColados(texto: string): { rows: any[]; erros: string[]; titulos: boolean; colunas: string[] } {
  const limpo = (t: string) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ /g, ' ').replace(/[.:]+$/, '').replace(/\s+/g, ' ').trim()
  const linhas = texto.split(/\r?\n/).map((l, i) => ({ l, n: i + 1 })).filter(x => x.l.trim())
  const rows: any[] = [], erros: string[] = []
  if (!linhas.length) return { rows, erros, titulos: false, colunas: [] }
  const sep = linhas.some(x => x.l.includes('\t')) ? '\t' : linhas.some(x => x.l.includes(';')) ? ';' : null
  if (!sep) return { rows, erros: ['Não encontrei colunas. Copia as células da folha de cálculo (ficam separadas por tabulação) ou separa-as com ponto e vírgula.'], titulos: false, colunas: [] }
  const partir = (l: string) => l.split(sep).map(c => c.trim())
  const campoDe = (h: string): string | null => {
    const x = limpo(h).replace(/\s*\(.*\)$/, '')
    for (const [campo, nomes] of COLUNAS_ARTIGO) if (nomes.some(n => x === n || x.startsWith(n + ' '))) return campo
    return null
  }
  const primeira = partir(linhas[0].l)
  const pelosTitulos = primeira.map(campoDe)
  const titulos = pelosTitulos.filter(Boolean).length >= 2 && pelosTitulos.includes('sku')
  const mapa: (string | null)[] = titulos ? pelosTitulos.map((c, i) => (c && pelosTitulos.indexOf(c) === i ? c : null)) : ORDEM_ARTIGO
  if (linhas.length - (titulos ? 1 : 0) > 2000) return { rows, erros: ['São mais de 2000 artigos. Cola até 2000 de cada vez.'], titulos, colunas: [] }
  for (const { l, n } of linhas.slice(titulos ? 1 : 0)) {
    const c = partir(l), r: any = {}
    let mau: string | null = null
    mapa.forEach((campo, i) => {
      if (!campo || mau) return
      const v = c[i] ?? ''
      if (['salePrice', 'cost', 'qty'].includes(campo)) {
        const num = lerNumColado(v)
        if (num === 'neg') mau = 'tem um valor negativo'
        else if (num !== null && Number.isNaN(num)) mau = `«${v.slice(0, 20)}» não é um número`
        else if (num !== null) r[campo] = num
      } else if (campo === 'shop' || campo === 'shopBackorder') {
        const sn = lerSimNao(v)
        if (sn === 'mau') mau = `«${v.slice(0, 20)}» devia ser sim ou não`
        else if (sn !== null) r[campo] = sn
      } else if (campo === 'shopLeadDays') {
        if (v) {
          const dias = Number(v.replace(/\s*dias?$/i, '').trim())
          if (!Number.isInteger(dias) || dias < 1 || dias > 365) mau = `o prazo «${v.slice(0, 20)}» tem de ser um número de dias, de 1 a 365`
          else r[campo] = dias
        }
      } else if (v) r[campo] = v
    })
    if (mau) { erros.push(`Linha ${n}: ${mau}.`); continue }
    if (!r.sku || !String(r.sku).replace(/[^A-Za-z0-9]/g, '')) { erros.push(`Linha ${n}: falta a referência.`); continue }
    if (String(r.sku).length > 60 || String(r.name || '').length > 160) { erros.push(`Linha ${n}: a referência ou o nome são compridos demais.`); continue }
    if (String(r.category || '').length > 80 || String(r.description || '').length > 4000) { erros.push(`Linha ${n}: a categoria ou a descrição são compridas demais.`); continue }
    rows.push({ ...r, _linha: n })
  }
  return { rows, erros, titulos, colunas: mapa.filter(Boolean) as string[] }
}

function StockPage({ onOpenCar, vista0, onVista }: { onOpenCar: (id: string) => void; vista0?: any; onVista?: (v: any) => void }) {
  const [q, setQ] = useState<string>(vista0?.q || '')
  const [so, setSo] = useState<'' | 'instock' | 'zero' | 'shop' | 'shop_noprice' | 'shop_nophoto'>(vista0?.so || '')
  const [d, setD] = useState<any>(null)
  const [extra, setExtra] = useState<any[]>([])
  const [erro, setErro] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string } | null>(null)
  const [sel, setSel] = useState<string | null>(vista0?.sel || null)
  const [modo, setModo] = useState<null | 'novo' | 'colar' | 'saidas' | 'loja' | 'fotos' | 'encomendas'>(vista0?.modo || null)
  const [aMais, setAMais] = useState(false)
  const pedido = useRef(0)
  useEffect(() => { onVista?.({ q, so, sel, modo }) }, [q, so, sel, modo])
  const carregar = (limpar = false) => {
    const n = ++pedido.current
    if (limpar) setD(null)
    api(`/api/v1/stock/items?limit=60${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}${so ? `&only=${so}` : ''}`)
      .then(r => { if (n === pedido.current) { setD(r); setExtra([]); setErro(null) } })
      .catch((e: any) => { if (n === pedido.current) setErro(e?.message || 'Não foi possível carregar o stock.') })
  }
  useEffect(() => { const t = setTimeout(() => carregar(), q ? 250 : 0); return () => clearTimeout(t) }, [q, so])
  const mais = async () => {
    setAMais(true)
    try {
      const todos = [...(d?.items || []), ...extra]
      const r = await api(`/api/v1/stock/items?limit=60&nosum=1&offset=${todos.length}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}${so ? `&only=${so}` : ''}`)
      setExtra(x => [...x, ...(r.items || [])]); setD((cur: any) => ({ ...cur, more: r.more }))
    } catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não foi possível carregar mais artigos.' }) }
    finally { setAMais(false) }
  }
  const say = (kind: 'err' | 'ok', text: string) => setMsg({ kind, text })

  if (sel) return <StockItem id={sel} onBack={(mudou?: boolean) => { setSel(null); if (mudou) carregar() }} onOpenCar={onOpenCar} />
  if (modo === 'saidas') return <StockSaidas onBack={() => setModo(null)} onOpenCar={onOpenCar} onOpenItem={(id: string) => { setModo(null); setSel(id) }} />
  if (modo === 'colar') return <StockColar onBack={(feito?: string) => { setModo(null); if (feito) { say('ok', feito); carregar() } }} />
  if (modo === 'loja') return <StockLoja onBack={() => setModo(null)} onFotos={() => setModo('fotos')} onEncomendas={() => setModo('encomendas')} onFiltrar={(f) => { setQ(''); setSo(f); setModo(null) }} />
  // (v133) ao abrir um artigo a partir de uma encomenda, «voltar» regressa às encomendas (o artigo aberto tem prioridade, acima)
  if (modo === 'encomendas') return <StockEncomendas onBack={() => { setModo(null); carregar() }} onOpenItem={(id: string) => setSel(id)} />
  if (modo === 'fotos') return <StockFotosLote onBack={(feito?: string) => { setModo('loja'); if (feito) carregar() }} />

  const itens: any[] = [...(d?.items || []), ...extra], s = d?.summary
  const comFotos = itens.some((it: any) => it.thumb)          // a coluna das fotografias só aparece quando há alguma
  const FILTROS: ['' | 'instock' | 'zero' | 'shop' | 'shop_noprice' | 'shop_nophoto', string][] = [['', 'Todos'], ['instock', 'Com stock'], ['zero', 'A zero']]
  if ((s?.shop || 0) > 0 || so === 'shop') FILTROS.push(['shop', 'Na loja'])
  if (so === 'shop_noprice') FILTROS.push(['shop_noprice', 'Na loja sem preço'])
  if (so === 'shop_nophoto') FILTROS.push(['shop_nophoto', 'Na loja sem fotografia'])
  const VAZIO: Record<string, string> = { instock: 'Nenhum artigo tem stock neste momento.', zero: 'Nenhum artigo está a zero.', shop: 'Nenhum artigo está na loja online.',
    shop_noprice: 'Todos os artigos da loja têm preço de venda.', shop_nophoto: 'Todos os artigos da loja têm fotografia.' }
  const COM: Record<string, string> = { instock: ' que tenha stock', zero: ' a zero', shop: ' na loja', shop_noprice: ' na loja sem preço', shop_nophoto: ' na loja sem fotografia' }
  return (
    <main className="reception stock">
      <div className="page-head">
        <h1>Stock</h1>
        {s && <span className="page-head-sub">{s.items === 1 ? '1 artigo' : `${s.items} artigos`}</span>}
      </div>
      {s?.orders && (s.orders.any || s.orders.toShip + s.orders.ready + s.orders.shipped + s.orders.returning > 0) && (() => {
        // (v133) as encomendas da loja online: quem trata do stock chega a elas por aqui (e pelo «Hoje»)
        const o = s.orders, tratar = o.toShip + o.returning
        const partes = [o.toShip ? `${o.toShip} por preparar` : '', o.returning ? `${o.returning} a voltar` : '', o.ready ? (o.ready === 1 ? '1 pronta' : `${o.ready} prontas`) : '', o.shipped ? `${o.shipped} a caminho` : ''].filter(Boolean)
        return (
          <div className="stk-alertas">
            <button type="button" className={`stk-alerta stk-enc-abrir ${tratar ? '' : 'calmo'}`} onClick={() => setModo('encomendas')}>
              <i className="ti ti-shopping-bag" aria-hidden="true"></i>
              <span>{tratar ? (tratar === 1 ? '1 encomenda da loja para tratar' : `${tratar} encomendas da loja para tratar`) : 'Encomendas da loja'}<small>{partes.join(' · ') || 'nenhuma em aberto'}</small></span>
              <i className="ti ti-chevron-right" aria-hidden="true"></i>
            </button>
          </div>
        )
      })()}
      {d?.canCost && s && s.items > 0 && (
        <div className="stk-resumo">
          <div><span>Valor do stock, ao custo</span><strong>{fmtMT(s.value)}</strong></div>
          {s.noCost > 0 && <p>{s.noCost === 1 ? 'Há 1 artigo com stock e sem custo: não entra nesta conta.' : `Há ${s.noCost} artigos com stock e sem custo: não entram nesta conta.`}</p>}
        </div>
      )}
      {d?.canCost && s && (s.parts > 0 || s.negatives > 0) && (
        <div className="stk-alertas">
          {s.parts > 0 && <button type="button" className="stk-alerta" onClick={() => setModo('saidas')}><i className="ti ti-alert-triangle" aria-hidden="true"></i><span>{s.parts === 1 ? '1 peça para ver' : `${s.parts} peças para ver`}<small>saíram do stock e ainda não estão cobradas como deve ser</small></span><i className="ti ti-chevron-right" aria-hidden="true"></i></button>}
          {s.negatives > 0 && <button type="button" className="stk-alerta" onClick={() => { setQ(''); setSo('zero') }}><i className="ti ti-alert-triangle" aria-hidden="true"></i><span>{s.negatives === 1 ? '1 artigo com quantidade negativa' : `${s.negatives} artigos com quantidade negativa`}<small>saiu mais do que o sistema tinha: é preciso contar</small></span><i className="ti ti-chevron-right" aria-hidden="true"></i></button>}
        </div>
      )}
      {d?.canManage && (
        <div className="stk-acoes">
          <button type="button" className="btn-primary" onClick={() => setModo('novo')}><i className="ti ti-plus" aria-hidden="true"></i> Artigo</button>
          <button type="button" className="btn-ghost" onClick={() => setModo('colar')}><i className="ti ti-clipboard-text" aria-hidden="true"></i> Colar artigos</button>
          {d?.canCost && <button type="button" className="btn-ghost" onClick={() => setModo('saidas')}><i className="ti ti-package-export" aria-hidden="true"></i> O que saiu</button>}
          {d?.canShop && <button type="button" className="btn-ghost stk-abrir-loja" onClick={() => setModo('loja')}><i className="ti ti-building-store" aria-hidden="true"></i> Loja online</button>}
        </div>
      )}
      {modo === 'novo' && <StockForm onClose={() => setModo(null)} podeCusto={!!d?.canCost} categorias={d?.categories}
        onSaved={(it: any) => { setModo(null); say('ok', `Artigo criado: ${it.name}.`); carregar() }} />}

      <div className="search-box">
        <i className="ti ti-search" aria-hidden="true"></i>
        <input value={q} onChange={e => setQ(e.target.value)} aria-label="Procurar artigo" placeholder="Referência ou nome" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        {q && <button className="search-clear" onClick={() => setQ('')} aria-label="Limpar pesquisa"><i className="ti ti-x" aria-hidden="true"></i></button>}
      </div>
      <div className="list-filters">
        {FILTROS.map(([v, l]) => (
          <button key={v || 'todos'} type="button" className={`filter-chip ${so === v ? 'on' : ''}`} aria-pressed={so === v} onClick={() => setSo(v)}>{l}</button>
        ))}
      </div>
      <Banner msg={msg} onClose={() => setMsg(null)} />
      {erro && <div className="banner err" role="alert"><i className="ti ti-alert-circle" aria-hidden="true"></i><span>{erro}</span></div>}
      {!d && !erro && <p className="empty">A carregar…</p>}
      {d && itens.length === 0 && (
        <div className="lanc-card stk-vazio">
          {q.trim() || so
            ? <p className="hint">{q.trim() ? `Não há nenhum artigo com «${q.trim()}»${COM[so] || ''}.` : VAZIO[so]}</p>
            : <><p><strong>Ainda não há artigos.</strong></p><p className="hint">{d.canManage ? 'Cria o primeiro em «Artigo», ou cola a lista inteira de uma folha de cálculo em «Colar artigos».' : 'Os artigos são criados pelo dono. Quando existirem, procuras aqui o que há e o preço de venda.'}</p></>}
        </div>
      )}
      {itens.length > 0 && (
        <div className="stk-lista">
          {itens.map((it: any) => (
            <button key={it.id} type="button" className={`stk-row ${!it.active ? 'off' : ''}`} onClick={() => setSel(it.id)}>
              {comFotos && (it.thumb ? <img className="stk-row-img" src={it.thumb} alt="" loading="lazy" /> : <span className="stk-row-img vazia" aria-hidden="true"><i className="ti ti-photo"></i></span>)}
              <span className="stk-row-n"><strong>{it.name}</strong><small className="stk-row-s"><span>{[it.sku, it.brand, it.location].filter(Boolean).join(' · ')}{!it.active ? ' · desactivado' : ''}</span>{it.shop && <span className="stk-na-loja">na loja</span>}</small></span>
              <span className="stk-row-q"><strong className={it.qty < 0 ? 'neg' : it.qty === 0 ? 'zero' : ''}>{fmtQtd(it.qty)} {it.unit}</strong><small>{it.salePrice != null ? fmtMT(it.salePrice) : 'sem preço'}</small></span>
            </button>
          ))}
        </div>
      )}
      {d?.more && <button type="button" className="btn-ghost stk-mais" onClick={mais} disabled={aMais}>{aMais ? 'A carregar…' : 'Mostrar mais'}</button>}
      {itens.length > 0 && <p className="hint stk-nota">Os preços são sem IVA.{d?.vatRate > 0 ? ` Abre um artigo para ver o preço com IVA (${fmtQtd(d.vatRate)}%).` : ''}</p>}
    </main>
  )
}

// Criar ou mudar um artigo. O custo só aparece a quem o pode ver.
function StockForm({ item, podeCusto, categorias, onClose, onSaved }: { item?: any; podeCusto: boolean; categorias?: string[]; onClose: () => void; onSaved: (it: any) => void }) {
  const [f, setF] = useState<any>({ sku: item?.sku || '', name: item?.name || '', brand: item?.brand || '', unit: item?.unit || 'un',
    salePrice: item?.salePrice != null ? String(item.salePrice) : '', cost: item?.cost != null ? String(item.cost) : '', location: item?.location || '', notes: item?.notes || '', qty: '',
    shop: !!item?.shop, shopBackorder: !!item?.shopBackorder, shopLeadDays: item?.shopLeadDays != null ? String(item.shopLeadDays) : '', category: item?.category || '', description: item?.description || '' })
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const p = (k: string, v: string) => setF((x: any) => ({ ...x, [k]: v }))
  const pronto = f.sku.trim() && f.name.trim()
  const guardar = async () => {
    setBusy(true); setErro(null)
    try {
      const corpo: any = { sku: f.sku.trim(), name: f.name.trim(), brand: f.brand.trim() || null, unit: f.unit.trim() || 'un',
        salePrice: f.salePrice === '' ? null : Number(f.salePrice), location: f.location.trim() || null, notes: f.notes.trim() || null,
        shop: !!f.shop, shopBackorder: !!f.shopBackorder, shopLeadDays: f.shopLeadDays === '' ? null : Number(f.shopLeadDays),
        category: f.category.trim() || null, description: f.description.trim() || null }
      if (podeCusto) corpo.cost = f.cost === '' ? null : Number(f.cost)
      if (!item && lerQtd(f.qty)) corpo.qty = lerQtd(f.qty)
      const r = await api(item ? `/api/v1/stock/items/${item.id}` : '/api/v1/stock/items', { method: item ? 'PATCH' : 'POST', body: JSON.stringify(corpo) })
      onSaved(r.item)
    } catch (e: any) { setErro(e?.message || 'Não foi possível guardar o artigo.') }
    finally { setBusy(false) }
  }
  return (
    <div className="mdl-form stk-form">
      <div className="mdl-form-head">{item ? 'Mudar o artigo' : 'Artigo novo'}</div>
      <div className="stk-form-2">
        <div><label className="fl" htmlFor="stk-sku">Referência</label><input id="stk-sku" value={f.sku} maxLength={60} onChange={e => p('sku', e.target.value)} placeholder="ex.: FB928/20" autoCapitalize="characters" autoCorrect="off" spellCheck={false} autoFocus={!item} /></div>
        <div><label className="fl" htmlFor="stk-marca">Marca <span className="opt-tag">opcional</span></label><input id="stk-marca" value={f.brand} maxLength={80} onChange={e => p('brand', e.target.value)} placeholder="ex.: BMC" /></div>
      </div>
      <label className="fl" htmlFor="stk-nome">Nome</label>
      <input id="stk-nome" value={f.name} maxLength={160} onChange={e => p('name', e.target.value)} placeholder="ex.: Filtro de ar BMW 320d F30" />
      <div className="stk-form-2">
        <div><label className="fl" htmlFor="stk-preco">Preço de venda, sem IVA</label><MoneyInput id="stk-preco" value={f.salePrice} onChange={v => p('salePrice', v)} /></div>
        {podeCusto && <div><label className="fl" htmlFor="stk-custo">Custo <span className="opt-tag">só tu vês</span></label><MoneyInput id="stk-custo" value={f.cost} onChange={v => p('cost', v)} /></div>}
      </div>
      <div className="stk-form-2">
        <div><label className="fl" htmlFor="stk-un">Unidade</label><input id="stk-un" value={f.unit} maxLength={12} onChange={e => p('unit', e.target.value)} placeholder="un, L, m, par" autoCapitalize="off" /></div>
        {!item && <div><label className="fl" htmlFor="stk-qtd">Quantos há agora</label><input id="stk-qtd" type="text" inputMode="decimal" value={f.qty} onChange={e => p('qty', soQtd(e.target.value))} placeholder="0" /></div>}
      </div>
      <label className="fl" htmlFor="stk-onde">Onde está <span className="opt-tag">opcional</span></label>
      <input id="stk-onde" value={f.location} maxLength={80} onChange={e => p('location', e.target.value)} placeholder="ex.: prateleira A2" />
      <label className="fl" htmlFor="stk-notas">Notas <span className="opt-tag">opcional</span></label>
      <textarea id="stk-notas" rows={2} value={f.notes} maxLength={500} onChange={e => p('notes', e.target.value)} placeholder="ex.: serve em BMW 320d e 330d (F30)" />
      <div className="stk-loja-bloco">
        <div className="stk-sw-l"><div><strong>Na loja online</strong><span>O site da loja passa a mostrar este artigo.</span></div><Interruptor on={!!f.shop} label="Na loja online" onChange={v => setF((x: any) => ({ ...x, shop: v }))} /></div>
        {f.shop && (
          <>
            {f.salePrice === '' && <p className="stk-loja-falta">Sem preço de venda, a loja não o mostra.</p>}
            <div className="stk-sw-l"><div><strong>Aceita encomenda sem stock</strong><span>Sem stock, a loja vende-o por encomenda em vez de o dar como esgotado.</span></div><Interruptor on={!!f.shopBackorder} label="Aceita encomenda sem stock" onChange={v => setF((x: any) => ({ ...x, shopBackorder: v }))} /></div>
            {f.shopBackorder && (
              <div className="stk-prazo">
                <label className="fl" htmlFor="stk-prazo">Chega em quantos dias <span className="opt-tag">opcional</span></label>
                <input id="stk-prazo" type="text" inputMode="numeric" value={f.shopLeadDays} onChange={e => p('shopLeadDays', e.target.value.replace(/\D/g, '').slice(0, 3))} placeholder="ex.: 15" />
              </div>
            )}
            <label className="fl" htmlFor="stk-cat">Categoria <span className="opt-tag">opcional</span></label>
            <input id="stk-cat" list="stk-cats" value={f.category} maxLength={80} onChange={e => p('category', e.target.value)} placeholder="ex.: Filtros de ar" />
            <datalist id="stk-cats">{(categorias || []).map((c: string) => <option key={c} value={c} />)}</datalist>
            <label className="fl" htmlFor="stk-desc">Descrição para a loja <span className="opt-tag">opcional</span></label>
            <textarea id="stk-desc" rows={4} value={f.description} maxLength={4000} onChange={e => p('description', e.target.value)} placeholder="O que o cliente lê na página do artigo." />
            {item?.shop && f.sku.trim() !== item.sku && <p className="stk-loja-falta">A referência é a ligação com a loja: se a mudares, a loja passa a ver um artigo novo.</p>}
          </>
        )}
      </div>
      {item && <p className="hint">A quantidade não se escreve aqui: muda com as entradas, as peças que vão para os carros e as contagens.</p>}
      {erro && <div className="banner err" role="alert"><i className="ti ti-alert-circle" aria-hidden="true"></i><span>{erro}</span></div>}
      <div className="wf-nav">
        <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>Cancelar</button>
        <button type="button" className="btn-primary stk-guardar" disabled={busy || !pronto} onClick={guardar}>{busy ? 'A guardar…' : 'Guardar'}</button>
      </div>
    </div>
  )
}

// Um artigo: o que há, o preço, onde está, e a história dos movimentos. O dono dá entrada, conta e muda o artigo.
function StockItem({ id, onBack, onOpenCar }: { id: string; onBack: (mudou?: boolean) => void; onOpenCar: (id: string) => void }) {
  const [d, setD] = useState<any>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string } | null>(null)
  const [modo, setModo] = useState<null | 'entrada' | 'contagem' | 'editar'>(null)
  const [f, setF] = useState<any>({ qty: '', cost: '', note: '' })
  const [busy, setBusy] = useState(false)
  const [ask, setAsk] = useState<any>(null)
  const mudou = useRef(false)
  const op = useRef(novoOpId())
  const carregar = () => api(`/api/v1/stock/items/${id}`).then(r => { setD(r); setErro(null) }).catch((e: any) => setErro(e?.message || 'Não foi possível abrir o artigo.'))
  useEffect(() => { carregar() }, [id])
  const abrir = (m: 'entrada' | 'contagem' | 'editar') => { setModo(m); setMsg(null); op.current = novoOpId(); setF({ qty: m === 'contagem' && d ? fmtQtd(Math.max(d.item.qty, 0)) : '', cost: '', note: '' }) }
  const it = d?.item
  const qtd = lerQtd(f.qty)
  const mover = async () => {
    if (!it || qtd == null) return
    setBusy(true)
    try {
      const corpo: any = modo === 'entrada' ? { kind: 'in', qty: qtd, note: f.note.trim() || null, opId: op.current } : { kind: 'count', counted: qtd, note: f.note.trim() || null, opId: op.current }
      if (modo === 'entrada' && d.canCost && f.cost !== '') corpo.unitCost = Number(f.cost)
      const r = await api(`/api/v1/stock/items/${id}/moves`, { method: 'POST', body: JSON.stringify(corpo) })
      mudou.current = true; setModo(null)
      setMsg({ kind: 'ok', text: modo === 'entrada' ? `Entrada registada. Há ${fmtQtd(r.qty)} ${it.unit}.` : r.unchanged ? 'A contagem bate com o sistema: não mudou nada.' : `Contagem registada: ${r.difference > 0 ? '+' : '−'}${fmtQtd(Math.abs(r.difference))} ${it.unit}. Há ${fmtQtd(r.qty)} ${it.unit}.` })
      await carregar()
    } catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não foi possível registar.' }) }
    finally { setBusy(false) }
  }
  const activar = async (active: boolean) => {
    try { await api(`/api/v1/stock/items/${id}`, { method: 'PATCH', body: JSON.stringify({ active }) }); mudou.current = true; setMsg({ kind: 'ok', text: active ? 'Artigo activo outra vez.' : 'Artigo desactivado: deixa de aparecer nas procuras.' }); await carregar() }
    catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não foi possível mudar o artigo.' }) }
  }
  const apagar = async () => {
    try { await api(`/api/v1/stock/items/${id}`, { method: 'DELETE' }); onBack(true) }
    catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não foi possível apagar o artigo.' }) }
  }
  if (erro && !d) return <main className="reception stock"><button type="button" className="btn-ghost btn-sm stk-voltar" onClick={() => onBack(mudou.current)}><i className="ti ti-arrow-left" aria-hidden="true"></i> Stock</button><div className="banner err" role="alert">{erro}</div></main>
  if (!d) return <main className="reception stock"><p className="empty">A carregar…</p></main>
  const dif = modo === 'contagem' && qtd != null ? Math.round((qtd - it.qty) * 1000) / 1000 : null
  const loja = estadoNaLoja(it, (d.photos || []).length)
  const porSair: number = (d.shopOrders || []).reduce((a: number, o: any) => a + (Number(o.qty) || 0), 0)      // (v133) vendido na loja e ainda na prateleira
  return (
    <main className="reception stock stk-artigo">
      <button type="button" className="btn-ghost btn-sm stk-voltar" onClick={() => onBack(mudou.current)}><i className="ti ti-arrow-left" aria-hidden="true"></i> Stock</button>
      <div className="stk-art-topo">
        <h1>{it.name}</h1>
        <p>{[it.sku, it.brand, it.category].filter(Boolean).join(' · ')}{!it.active && <span className="stk-off"> · desactivado</span>}</p>
      </div>
      <Banner msg={msg} onClose={() => setMsg(null)} />
      <ConfirmBox ask={ask} onNo={() => setAsk(null)} onYes={() => { const r = ask?.run; setAsk(null); r?.() }} />
      <dl className="stk-ficha">
        <div className="g"><dt>Há agora</dt><dd className={it.qty < 0 ? 'neg' : ''}>{fmtQtd(it.qty)} {it.unit}</dd>{it.qty < 0 && <small>Saiu mais do que o sistema tinha. Conta o que há e regista a contagem.</small>}</div>
        <div><dt>Preço de venda</dt><dd>{it.salePrice != null ? fmtMT(it.salePrice) : 'Sem preço'}</dd>{it.salePrice != null && <small>sem IVA{d.vatRate > 0 ? ` · ${fmtMT(comIva(it.salePrice, d.vatRate))} com IVA` : ''}</small>}</div>
        {d.canCost && <div><dt>Custo <span className="opt-tag">só tu vês</span></dt><dd>{it.cost != null ? fmtMT(it.cost) : 'Sem custo'}</dd>{it.cost != null && it.qty > 0 && <small>{fmtMT(it.qty * it.cost)} em stock</small>}</div>}
        {it.location && <div><dt>Onde está</dt><dd className="t">{it.location}</dd></div>}
        {(it.shop || d.canManage) && <div className={`stk-na-loja-f ${loja.aviso ? 'av' : ''}`}><dt>Loja online</dt><dd className="t">{loja.titulo}</dd>{loja.frase && <small>{loja.frase}</small>}</div>}
      </dl>
      {it.notes && <p className="stk-notas">{it.notes}</p>}
      {it.description && <div className="stk-desc"><span>Descrição na loja</span><p>{it.description}</p></div>}
      {d.onCars.length > 0 && (
        <div className="stk-emcarros">
          <span>Em carros que ainda cá estão:</span>
          {d.onCars.map((c: any) => <button key={c.id} type="button" className="stk-carro" onClick={() => onOpenCar(c.id)}>{c.plate || c.number} · {fmtQtd(c.qty)} {it.unit}</button>)}
        </div>
      )}
      {(d.shopOrders || []).length > 0 && (
        <div className="stk-emcarros stk-por-sair">
          <span>Vendido na loja online e ainda por sair da oficina (já não conta no «Há agora»):</span>
          {d.shopOrders.map((o: any) => <span key={o.id} className="chip-ro">{o.reference} · {fmtQtd(o.qty)} {it.unit}</span>)}
        </div>
      )}
      {d.canManage && !modo && (
        <div className="stk-acoes">
          <button type="button" className="btn-primary" onClick={() => abrir('entrada')}><i className="ti ti-package-import" aria-hidden="true"></i> Chegou mercadoria</button>
          <button type="button" className="btn-ghost" onClick={() => abrir('contagem')}><i className="ti ti-list-check" aria-hidden="true"></i> Contagem</button>
          <button type="button" className="btn-ghost" onClick={() => abrir('editar')}><i className="ti ti-pencil" aria-hidden="true"></i> Mudar</button>
        </div>
      )}
      {modo === 'editar' && (
        <>
          <StockForm item={it} podeCusto={!!d.canCost} categorias={d.categories} onClose={() => setModo(null)} onSaved={() => { mudou.current = true; setModo(null); setMsg({ kind: 'ok', text: 'Artigo guardado.' }); carregar() }} />
          <div className="stk-perigo">
            <button type="button" className="btn-ghost" onClick={() => activar(!it.active)}>{it.active ? 'Desactivar o artigo' : 'Voltar a activar'}</button>
            {d.moves.length === 0 && <button type="button" className="btn-ghost danger" onClick={() => setAsk({ text: `Apagar ${it.name}?`, detail: 'O artigo ainda não tem movimentos, por isso pode ser apagado de vez.', yes: 'Apagar', danger: true, run: apagar })}>Apagar</button>}
          </div>
        </>
      )}
      {(modo === 'entrada' || modo === 'contagem') && (
        <div className="mdl-form stk-form">
          <div className="mdl-form-head">{modo === 'entrada' ? 'Chegou mercadoria' : 'Contagem'}</div>
          <p className="hint">{modo === 'entrada' ? `A quantidade soma-se à que há.${d.canCost ? ' Se escreveres o custo, fica como o custo do artigo.' : ''}` : `Conta o que há na prateleira e escreve o número. O sistema diz ${fmtQtd(it.qty)} ${it.unit}; a diferença fica registada.${porSair > 0 ? ` Não contes ${fmtQtd(porSair)} ${it.unit} que já ${porSair === 1 ? 'está vendida' : 'estão vendidas'} na loja online e ainda não ${porSair === 1 ? 'saiu' : 'saíram'}: põe-${porSair === 1 ? 'na' : 'nas'} de parte.` : ''}`}</p>
          <div className="stk-form-2">
            <div><label className="fl" htmlFor="stk-mov-q">{modo === 'entrada' ? 'Quantas chegaram' : 'Quantas contaste'}</label><input id="stk-mov-q" type="text" inputMode="decimal" value={f.qty} onChange={e => setF({ ...f, qty: soQtd(e.target.value) })} placeholder="0" autoFocus /></div>
            {modo === 'entrada' && d.canCost && <div><label className="fl" htmlFor="stk-mov-c">Custo por unidade</label><MoneyInput id="stk-mov-c" value={f.cost} onChange={v => setF((x: any) => ({ ...x, cost: v }))} placeholder={it.cost != null ? moneyFromValue(it.cost) : '0,00'} /></div>}
          </div>
          {dif != null && <p className={`stk-dif ${dif === 0 ? 'ok' : ''}`}>{dif === 0 ? 'Bate com o sistema.' : `Diferença: ${dif > 0 ? '+' : '−'}${fmtQtd(Math.abs(dif))} ${it.unit} em relação ao sistema.`}</p>}
          <label className="fl" htmlFor="stk-mov-n">Nota <span className="opt-tag">opcional</span></label>
          <input id="stk-mov-n" value={f.note} maxLength={200} onChange={e => setF({ ...f, note: e.target.value })} placeholder={modo === 'entrada' ? 'ex.: factura 123 da BMC' : 'ex.: contagem do fim do mês'} />
          <div className="wf-nav">
            <button type="button" className="btn-ghost" onClick={() => setModo(null)} disabled={busy}>Cancelar</button>
            <button type="button" className="btn-primary stk-guardar" disabled={busy || qtd == null || (modo === 'entrada' && !(qtd > 0))} onClick={mover}>{busy ? 'A guardar…' : modo === 'entrada' ? 'Registar entrada' : 'Registar contagem'}</button>
          </div>
        </div>
      )}
      {modo !== 'editar' && <FotosDoArtigo itemId={id} nome={it.name} fotos={d.photos || []} max={d.maxPhotos || 8} podeMexer={!!d.canManage}
        onMudou={() => { mudou.current = true; return carregar() }} say={(k, t) => setMsg({ kind: k, text: t })} />}
      <h2 className="sec-title stk-h2">Movimentos</h2>
      {d.moves.length === 0 && <p className="hint">Ainda não houve movimentos neste artigo.</p>}
      {d.moves.length > 0 && (
        <div className="stk-movs">
          {d.moves.map((m: any) => (
            <div key={m.id} className="stk-mov">
              <span className={`stk-mov-q ${m.qty < 0 ? 'sai' : 'entra'}`}>{m.qty > 0 ? '+' : '−'}{fmtQtd(Math.abs(m.qty))}</span>
              <span className="stk-mov-t">
                <strong>{m.label}{m.car && <> · <button type="button" className="stk-mov-carro" onClick={() => onOpenCar(m.car.id)}>{m.car.plate || m.car.number}</button></>}</strong>
                <small>{dataHoraPt(m.at)}{m.by ? ` · ${m.by}` : ''}{m.note ? ` · ${m.note}` : ''}{m.unitCost != null && m.kind === 'in' ? ` · custo ${fmtMT(m.unitCost)}` : ''}</small>
              </span>
            </div>
          ))}
          {d.moves.length >= 60 && <p className="hint">Estão aqui os 60 movimentos mais recentes.</p>}
        </div>
      )}
    </main>
  )
}

// Colar a lista de artigos de uma folha de cálculo (só quem gere o stock).
function StockColar({ onBack }: { onBack: (feito?: string) => void }) {
  const [texto, setTexto] = useState('')
  const [lido, setLido] = useState<any>(null)          // { rows, erros, titulos, colunas, ensaio }
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const limpar = (r: any) => { const { _linha, ...resto } = r; return resto }
  const ler = async () => {
    setErro(null)
    const r = lerArtigosColados(texto)
    if (!r.rows.length) { setLido({ ...r, ensaio: null }); return }
    setBusy(true)
    try {
      const e = await api('/api/v1/stock/import', { method: 'POST', body: JSON.stringify({ rows: r.rows.map(limpar), dryRun: true }) })
      setLido({ ...r, ensaio: e, erros: [...r.erros, ...(e.errors || []).map((x: any) => `Linha ${r.rows[x.row - 1]?._linha ?? x.row}: ${x.error}.`)] })
    } catch (e: any) { setErro(e?.message || 'Não foi possível ler os artigos.') }
    finally { setBusy(false) }
  }
  const guardar = async () => {
    setBusy(true); setErro(null)
    try {
      const r = await api('/api/v1/stock/import', { method: 'POST', body: JSON.stringify({ rows: lido.rows.map(limpar) }) })
      const partes = [r.created ? (r.created === 1 ? '1 artigo novo' : `${r.created} artigos novos`) : '', r.updated ? (r.updated === 1 ? '1 actualizado' : `${r.updated} actualizados`) : ''].filter(Boolean)
      onBack(`Guardado: ${partes.join(' e ')}.`)
    } catch (e: any) { setErro(e?.message || 'Não foi possível guardar os artigos.') }
    finally { setBusy(false) }
  }
  const e = lido?.ensaio, NOMES: Record<string, string> = { sku: 'referência', name: 'nome', brand: 'marca', salePrice: 'preço de venda', cost: 'custo', qty: 'quantidade', location: 'onde está', unit: 'unidade', notes: 'notas',
    shop: 'na loja', shopBackorder: 'por encomenda', shopLeadDays: 'prazo', category: 'categoria', description: 'descrição da loja' }
  const bom = e && e.ok && lido.erros.length === 0
  return (
    <main className="reception stock stk-colar">
      <button type="button" className="btn-ghost btn-sm stk-voltar" onClick={() => onBack()}><i className="ti ti-arrow-left" aria-hidden="true"></i> Stock</button>
      <div className="page-head"><h1>Colar artigos</h1></div>
      <p className="hint">Copia as células da tua folha de cálculo e cola aqui, uma linha por artigo. Se a primeira linha tiver os títulos das colunas (Referência, Nome, Marca, Preço, Custo, Quantidade…), a ordem não importa. Sem títulos, a ordem é: referência, nome, marca, preço de venda, custo, quantidade, onde está.</p>
      <p className="hint stk-colar-loja">Para a loja online, a folha pode levar também as colunas Categoria, Descrição da loja, Na loja (sim ou não), Por encomenda (sim ou não) e Prazo (em dias).</p>
      <textarea id="stk-colar-txt" rows={9} value={texto} onChange={ev => { setTexto(ev.target.value); setLido(null) }} aria-label="Artigos copiados da folha de cálculo" spellCheck={false} autoCapitalize="off" autoCorrect="off"
        placeholder={'Referência;Nome;Marca;Preço;Custo;Quantidade\nFB928/20;Filtro de ar BMW 320d;BMC;4500;2800;3'} />
      {!lido && <button type="button" className="btn-primary stk-ler" onClick={ler} disabled={busy || !texto.trim()}>{busy ? 'A ler…' : 'Ler o que colei'}</button>}
      {erro && <div className="banner err" role="alert"><i className="ti ti-alert-circle" aria-hidden="true"></i><span>{erro}</span></div>}
      {lido && (
        <div className="stk-lido">
          {lido.rows.length > 0 && e && (
            <div className="stk-lido-res" role="status">
              <strong>{lido.rows.length === 1 ? '1 artigo lido' : `${lido.rows.length} artigos lidos`}</strong>
              <ul>
                {e.created > 0 && <li>{e.created === 1 ? '1 é novo' : `${e.created} são novos`}{e.withQty > 0 ? ` (${e.withQty === 1 ? '1 entra já com quantidade' : `${e.withQty} entram já com quantidade`})` : ''}.</li>}
                {e.updated > 0 && <li>{e.updated === 1 ? '1 já existe: actualiza-se o que vier preenchido' : `${e.updated} já existem: actualiza-se o que vier preenchido`}.{e.qtyIgnored > 0 ? ' A quantidade destes não mexe: para isso há «Chegou mercadoria» e «Contagem», em cada artigo.' : ''}</li>}
                {e.toShop > 0 && <li>{e.toShop === 1 ? '1 vai para a loja online' : `${e.toShop} vão para a loja online`}.</li>}
                <li>Colunas lidas: {lido.colunas.map((c: string) => NOMES[c] || c).join(', ')}{lido.titulos ? ' (pelos títulos)' : ' (pela ordem habitual)'}.</li>
              </ul>
            </div>
          )}
          {lido.rows.length > 0 && (
            <div className="sa-rolo stk-previa">
              <table>
                <thead><tr><th scope="col">Referência</th><th scope="col">Nome</th><th scope="col">Preço</th>{lido.colunas.includes('cost') && <th scope="col">Custo</th>}<th scope="col">Qtd.</th></tr></thead>
                <tbody>
                  {lido.rows.slice(0, 6).map((r: any) => <tr key={r._linha}><td>{r.sku}</td><td>{r.name || '—'}</td><td>{r.salePrice != null ? moneyFromValue(r.salePrice) : '—'}</td>{lido.colunas.includes('cost') && <td>{r.cost != null ? moneyFromValue(r.cost) : '—'}</td>}<td>{r.qty != null ? fmtQtd(r.qty) : '—'}</td></tr>)}
                </tbody>
              </table>
              {lido.rows.length > 6 && <p className="hint">E mais {lido.rows.length - 6}.</p>}
            </div>
          )}
          {lido.erros.length > 0 && <ul className="sa-colar-avisos" role="alert">{lido.erros.slice(0, 8).map((a: string, i: number) => <li key={i}>{a}</li>)}{lido.erros.length > 8 && <li>E mais {lido.erros.length - 8} {lido.erros.length - 8 === 1 ? 'linha' : 'linhas'} com erro.</li>}</ul>}
          {lido.rows.length === 0 && lido.erros.length === 0 && <ul className="sa-colar-avisos" role="alert"><li>Não encontrei artigos no que colaste.</li></ul>}
          {lido.erros.length > 0 && lido.rows.length > 0 && <p className="hint">Corrige as linhas com erro na caixa de cima e lê outra vez: só se grava quando estiver tudo certo.</p>}
          <div className="wf-nav">
            <button type="button" className="btn-ghost" onClick={() => setLido(null)} disabled={busy}>Voltar a colar</button>
            {bom && <button type="button" className="btn-primary stk-guardar" onClick={guardar} disabled={busy}>{busy ? 'A guardar…' : lido.rows.length === 1 ? 'Guardar 1 artigo' : `Guardar ${lido.rows.length} artigos`}</button>}
          </div>
        </div>
      )}
    </main>
  )
}

// ── FOTOGRAFIAS DOS ARTIGOS E LOJA ONLINE (v128) ─────────────
// Pedido do dono (11 Dez 2026): as fotografias que aparecem na loja online carregam-se aqui, no artigo; a loja vende por
// encomenda só os artigos que ele marcar. Um artigo fica com tudo num só sítio e o site da loja lê-o pela API.
// A fotografia sai daqui já pronta: no máximo 1600 px no lado maior, em JPEG e sobre fundo branco (um PNG recortado
// ficava com o fundo preto), com uma miniatura para as listas.
const jpegDe = (img: HTMLImageElement, lado: number, q: number): { b64: string; w: number; h: number } | null => {
  let w = img.naturalWidth, h = img.naturalHeight
  if (!w || !h) return null
  if (w > lado || h > lado) { if (w >= h) { h = Math.round(h * lado / w); w = lado } else { w = Math.round(w * lado / h); h = lado } }
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const ctx = c.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h)
  const u = c.toDataURL('image/jpeg', q)
  return u.startsWith('data:image/jpeg;base64,') ? { b64: u.slice(23), w, h } : null
}
const prepararFotoDeArtigo = (file: Blob): Promise<{ imageBase64: string; thumbBase64: string | null; width: number; height: number }> =>
  new Promise((resolve, reject) => {
    const naoDeu = () => reject(new Error('Não consegui ler esta imagem. Usa uma fotografia em JPEG ou PNG.'))
    try {
      const img = new Image(), url = URL.createObjectURL(file)
      img.onload = () => {
        URL.revokeObjectURL(url)
        const g = jpegDe(img, 1600, 0.86), p = jpegDe(img, 320, 0.8)
        if (!g) return naoDeu()
        resolve({ imageBase64: g.b64, thumbBase64: p ? p.b64 : null, width: g.w, height: g.h })
      }
      img.onerror = () => { URL.revokeObjectURL(url); naoDeu() }
      img.src = url
    } catch { naoDeu() }
  })

// O que a loja faz com um artigo, numa frase. Usa-se na ficha do artigo.
function estadoNaLoja(it: any, nFotos: number): { titulo: string; frase: string; aviso: boolean } {
  if (!it.shop) return { titulo: 'Fora da loja', frase: '', aviso: false }
  if (!it.active) return { titulo: 'Na loja, mas não aparece', frase: 'O artigo está desactivado.', aviso: true }
  if (!(it.salePrice > 0)) return { titulo: 'Na loja, mas não aparece', frase: 'Falta o preço de venda.', aviso: true }
  const semStock = it.shopBackorder ? `Sem stock, vende-se por encomenda${it.shopLeadDays ? ` (cerca de ${it.shopLeadDays} ${it.shopLeadDays === 1 ? 'dia' : 'dias'})` : ''}.` : 'Sem stock, aparece como esgotado.'
  return { titulo: 'Na loja', frase: semStock + (nFotos === 0 ? ' Ainda não tem fotografia.' : ''), aviso: nFotos === 0 }
}

// As fotografias de um artigo. Toda a gente que vê o stock as vê (ajudam a reconhecer a peça); só quem gere o stock mexe.
function FotosDoArtigo({ itemId, nome, fotos, max, podeMexer, onMudou, say }: { itemId: string; nome: string; fotos: any[]; max: number; podeMexer: boolean; onMudou: () => void | Promise<any>; say: (k: 'err' | 'ok', t: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [ver, setVer] = useState<any>(null)
  const [ask, setAsk] = useState<any>(null)
  const inp = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!ver) return
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') setVer(null) }
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [ver])
  const juntar = async (files: FileList | null) => {
    const lista = Array.from(files || [])
    if (inp.current) inp.current.value = ''
    if (!lista.length) return
    const vao = lista.slice(0, Math.max(0, max - fotos.length))
    if (!vao.length) { say('err', `Este artigo já tem ${max} fotografias, que é o máximo. Tira uma para juntar outra.`); return }
    let feitas = 0, falhou: string | null = null
    for (let i = 0; i < vao.length; i++) {
      setBusy(vao.length > 1 ? `A enviar a fotografia ${i + 1} de ${vao.length}…` : 'A enviar a fotografia…')
      try { await api(`/api/v1/stock/items/${itemId}/photos`, { method: 'POST', body: JSON.stringify(await prepararFotoDeArtigo(vao[i])) }); feitas++ }
      catch (e: any) { falhou = e?.message || 'Não foi possível enviar a fotografia.'; break }
    }
    setBusy(null)
    if (feitas) await onMudou()
    const quantas = feitas === 1 ? '1 fotografia guardada' : `${feitas} fotografias guardadas`
    const fora = lista.length - vao.length
    if (falhou) say('err', feitas ? `${quantas}. A seguinte não entrou: ${falhou}` : falhou)
    else say('ok', fora > 0 ? `${quantas}. ${fora === 1 ? 'A outra não cabe' : `As outras ${fora} não cabem`}: o máximo é ${max} por artigo.` : `${quantas}.`)
  }
  const mexer = async (f: any, que: 'main' | 'tirar') => {
    setBusy(que === 'main' ? 'A mudar a fotografia principal…' : 'A tirar a fotografia…')
    try {
      if (que === 'main') await api(`/api/v1/stock/photos/${f.id}/main`, { method: 'POST', body: '{}' })
      else await api(`/api/v1/stock/photos/${f.id}`, { method: 'DELETE' })
      await onMudou()
      say('ok', que === 'main' ? 'Ficou como a fotografia principal.' : 'Fotografia tirada.')
    } catch (e: any) { say('err', e?.message || 'Não foi possível mudar as fotografias.') }
    finally { setBusy(null) }
  }
  if (!fotos.length && !podeMexer) return null
  return (
    <section className="stk-fotos">
      <h2 className="sec-title stk-h2">Fotografias</h2>
      <ConfirmBox ask={ask} onNo={() => setAsk(null)} onYes={() => { const r = ask?.run; setAsk(null); r?.() }} />
      {fotos.length === 0 && <p className="hint">Ainda não tem fotografias. A primeira que juntares fica como a principal.</p>}
      <div className="stk-fotos-g">
        {fotos.map((f: any, i: number) => (
          <figure key={f.id} className="stk-foto">
            <button type="button" className="stk-foto-b" onClick={() => setVer(f)} aria-label={`Ver em grande a fotografia ${i + 1}`}>
              <img src={f.thumbUrl} alt={`${nome}: fotografia ${i + 1}`} loading="lazy" />
              {i === 0 && fotos.length > 1 && <span className="stk-foto-p">Principal</span>}
            </button>
            {podeMexer && (
              <figcaption className="stk-foto-a">
                {i > 0 && <button type="button" className="btn-ghost btn-sm stk-foto-main" disabled={!!busy} onClick={() => mexer(f, 'main')}>Principal</button>}
                <button type="button" className="btn-ghost btn-sm stk-foto-tirar" disabled={!!busy}
                  onClick={() => setAsk({ text: 'Tirar esta fotografia?', detail: 'Deixa de aparecer no artigo e na loja online.', yes: 'Tirar', danger: true, run: () => mexer(f, 'tirar') })}>Tirar</button>
              </figcaption>
            )}
          </figure>
        ))}
        {podeMexer && fotos.length < max && (
          <label className={`stk-foto-mais ${busy ? 'off' : ''}`}>
            <input ref={inp} className="stk-foto-inp" type="file" accept="image/*" multiple disabled={!!busy} onChange={e => juntar(e.target.files)} />
            <i className="ti ti-camera-plus" aria-hidden="true"></i><span>{fotos.length ? 'Juntar outra' : 'Juntar fotografia'}</span>
          </label>
        )}
      </div>
      {busy && <p className="hint stk-fotos-busy" role="status">{busy}</p>}
      {podeMexer && <p className="hint">Até {max} por artigo. São as fotografias que a loja online mostra; a primeira é a principal.</p>}
      {ver && (
        <div className="photo-viewer stk-foto-grande" role="dialog" aria-modal="true" aria-label="Fotografia em grande" onClick={() => setVer(null)}>
          <img src={ver.url} alt={`${nome}: fotografia em grande`} />
          <button type="button" className="photo-viewer-close" aria-label="Fechar"><i className="ti ti-x" aria-hidden="true"></i></button>
        </div>
      )}
    </section>
  )
}

// Loja online (só o dono): o que está à venda, o que falta a cada artigo, e a chave com que o site da loja lê o stock.
// A chave mostra-se uma única vez, ao criá-la: o servidor guarda só o resumo dela.
function StockLoja({ onBack, onFiltrar, onFotos, onEncomendas }: { onBack: () => void; onFiltrar: (so: 'shop' | 'shop_noprice' | 'shop_nophoto') => void; onFotos: () => void; onEncomendas: () => void }) {
  const [d, setD] = useState<any>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string } | null>(null)
  const [nova, setNova] = useState<string | null>(null)
  const [ask, setAsk] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const [copiado, setCopiado] = useState<string | null>(null)
  const carregar = () => api('/api/v1/shop-admin').then(r => { setD(r); setErro(null) }).catch((e: any) => setErro(e?.message || 'Não foi possível abrir a loja online.'))
  useEffect(() => { carregar() }, [])
  const endereco = `${API}${d?.path || '/api/v1/shop'}`
  const copiar = async (texto: string, qual: string) => {
    try { await navigator.clipboard.writeText(texto); setCopiado(qual); setTimeout(() => setCopiado(c => (c === qual ? null : c)), 2500) }
    catch { setMsg({ kind: 'err', text: 'Não consegui copiar. Selecciona o texto e copia à mão.' }) }
  }
  const criar = async () => {
    setBusy(true); setMsg(null)
    try { const r = await api('/api/v1/shop-admin/key', { method: 'POST', body: '{}' }); setNova(r.key); setCopiado(null); await carregar() }
    catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não foi possível criar a chave.' }) }
    finally { setBusy(false) }
  }
  const anular = async () => {
    setBusy(true); setMsg(null)
    try { await api('/api/v1/shop-admin/key', { method: 'DELETE' }); setNova(null); setMsg({ kind: 'ok', text: 'Chave anulada. O site da loja deixou de conseguir ler os artigos.' }); await carregar() }
    catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não foi possível anular a chave.' }) }
    finally { setBusy(false) }
  }
  const c = d?.counts, k = d?.key
  return (
    <main className="reception stock stk-loja">
      <button type="button" className="btn-ghost btn-sm stk-voltar" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Stock</button>
      <div className="page-head"><h1>Loja online</h1></div>
      <p className="hint stk-loja-intro">O site da loja lê daqui os artigos, os preços, as quantidades e as fotografias, e regista aqui as encomendas: o stock é um só.</p>
      <Banner msg={msg} onClose={() => setMsg(null)} />
      <ConfirmBox ask={ask} onNo={() => setAsk(null)} onYes={() => { const r = ask?.run; setAsk(null); r?.() }} />
      {erro && <div className="banner err" role="alert"><i className="ti ti-alert-circle" aria-hidden="true"></i><span>{erro}</span></div>}
      {!d && !erro && <p className="empty">A carregar…</p>}
      {d && (
        <>
          <h2 className="sec-title">Artigos</h2>
          <div className="stk-loja-cartao stk-loja-artigos">
            <div className="stk-loja-topo"><strong>{c.forSale}</strong><span>{c.forSale === 1 ? 'artigo à venda na loja' : 'artigos à venda na loja'}</span></div>
            {c.shop === 0
              ? <p className="hint">Ainda não há artigos na loja. Abre um artigo, toca em «Mudar» e liga «Na loja online». Ao colar artigos, a coluna «Na loja» faz o mesmo para muitos de uma vez.</p>
              : (
                <ul className="stk-loja-l">
                  {c.noPrice > 0 && <li className="av"><span>{c.noPrice === 1 ? '1 está na loja sem preço de venda: a loja não o mostra.' : `${c.noPrice} estão na loja sem preço de venda: a loja não os mostra.`}</span><button type="button" className="btn-ghost btn-sm stk-loja-ver" onClick={() => onFiltrar('shop_noprice')}>Ver</button></li>}
                  {c.noPhoto > 0 && <li className="av"><span>{c.noPhoto === 1 ? '1 ainda não tem fotografia.' : `${c.noPhoto} ainda não têm fotografia.`}</span><button type="button" className="btn-ghost btn-sm stk-loja-ver" onClick={() => onFiltrar('shop_nophoto')}>Ver</button></li>}
                  <li><span>{c.backorder === 1 ? '1 aceita encomenda quando não há stock.' : `${c.backorder} aceitam encomenda quando não há stock.`}</span></li>
                  {c.soldOut > 0 && <li><span>{c.soldOut === 1 ? '1 está esgotado: sem stock e sem encomenda.' : `${c.soldOut} estão esgotados: sem stock e sem encomenda.`}</span></li>}
                  {c.inactive > 0 && <li><span>{c.inactive === 1 ? '1 está desactivado: a loja não o mostra.' : `${c.inactive} estão desactivados: a loja não os mostra.`}</span></li>}
                </ul>
              )}
            <div className="stk-acoes">
              {c.shop > 0 && <button type="button" className="btn-ghost stk-loja-todos" onClick={() => onFiltrar('shop')}><i className="ti ti-list" aria-hidden="true"></i> Ver os artigos da loja</button>}
              <button type="button" className="btn-ghost stk-lote-abrir" onClick={onFotos}><i className="ti ti-photo-up" aria-hidden="true"></i> Fotografias em lote</button>
            </div>
          </div>

          {d.orders !== undefined && <h2 className="sec-title stk-h2">Encomendas</h2>}
          {d.orders !== undefined && <div className="stk-loja-cartao stk-loja-enc">
            {d.orders == null
              ? <p className="hint">As encomendas ainda não estão disponíveis: falta aplicar a migration 0105 na base de dados.</p>
              : (
                <>
                  <div className="stk-loja-topo"><strong>{d.orders.open}</strong><span>{d.orders.open === 1 ? 'encomenda em aberto' : 'encomendas em aberto'}</span></div>
                  <p className="hint">O site regista a encomenda, a peça sai do stock nesse momento e o cliente paga na entrega. Quem trata do stock prepara-as e entrega-as em Stock → Encomendas.{d.orders.tests > 0 ? ` Há ${d.orders.tests === 1 ? '1 encomenda de teste' : `${d.orders.tests} encomendas de teste`}.` : ''}</p>
                  <div className="stk-acoes"><button type="button" className="btn-ghost stk-loja-enc-ver" onClick={onEncomendas}><i className="ti ti-shopping-bag" aria-hidden="true"></i> Ver as encomendas</button></div>
                </>
              )}
          </div>}

          <h2 className="sec-title stk-h2">Ligação do site</h2>
          <div className="stk-loja-cartao stk-loja-ligacao">
            <span className="stk-loja-rot">Endereço da API</span>
            <div className="stk-copia"><code className="stk-endereco">{endereco}</code><button type="button" className="btn-ghost btn-sm" onClick={() => copiar(endereco, 'end')}>{copiado === 'end' ? 'Copiado' : 'Copiar'}</button></div>
            <span className="stk-loja-rot">Chave</span>
            {nova && (
              <div className="stk-chave-nova" role="status">
                <strong>Copia a chave agora. Não volta a ser mostrada.</strong>
                <div className="stk-copia"><code className="stk-chave">{nova}</code><button type="button" className="btn-primary btn-sm stk-chave-copiar" onClick={() => copiar(nova, 'chave')}>{copiado === 'chave' ? 'Copiada' : 'Copiar'}</button></div>
                <p>Vai para o servidor do site da loja. Nunca para o código que corre no telemóvel ou no computador do cliente.</p>
              </div>
            )}
            {!k && !nova && <p className="hint stk-chave-info">Ainda não há chave. O site da loja precisa dela para ler os artigos e registar encomendas.</p>}
            {k && <p className="stk-chave-info">Acaba em <code>…{k.hint}</code> · criada a {dataHoraPt(k.createdAt)} · {k.lastUsedAt ? `usada pela última vez a ${dataHoraPt(k.lastUsedAt)}` : 'ainda não foi usada'}</p>}
            <div className="stk-acoes">
              {!k && <button type="button" className="btn-primary stk-chave-criar" disabled={busy} onClick={criar}><i className="ti ti-key" aria-hidden="true"></i> {busy ? 'A criar…' : 'Criar chave'}</button>}
              {k && <button type="button" className="btn-ghost stk-chave-criar" disabled={busy}
                onClick={() => setAsk({ text: 'Criar uma chave nova?', detail: 'A chave de agora deixa de funcionar já. O site da loja fica sem ler os artigos até lá pores a nova.', yes: 'Criar chave nova', danger: true, run: criar })}>Criar chave nova</button>}
              {k && <button type="button" className="btn-ghost danger stk-chave-anular" disabled={busy}
                onClick={() => setAsk({ text: 'Anular a chave?', detail: 'O site da loja deixa de conseguir ler os artigos até criares outra chave.', yes: 'Anular', danger: true, run: anular })}>Anular a chave</button>}
            </div>
            <p className="hint">O site pode fazer até {d.limitPerMinute} pedidos por minuto.</p>
          </div>
        </>
      )}
    </main>
  )
}

// Fotografias em lote (só quem gere o stock): escolhem-se muitas de uma vez e cada uma vai para o artigo cuja referência
// é o nome do ficheiro. Primeiro mostra-se para onde vai cada uma; só depois se envia.
type LinhaLote = { file: File; name: string; order: number; item: any | null; estado: 'pronta' | 'sem' | 'cheio' | 'enviada' | 'falhou'; erro?: string }
function StockFotosLote({ onBack }: { onBack: (feito?: string) => void }) {
  const [linhas, setLinhas] = useState<LinhaLote[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [fim, setFim] = useState(false)
  const inp = useRef<HTMLInputElement>(null)
  const escolher = async (files: FileList | null) => {
    const lista = Array.from(files || [])
    if (inp.current) inp.current.value = ''
    if (!lista.length) return
    setErro(null); setFim(false)
    if (lista.length > 300) { setErro('São mais de 300 fotografias. Escolhe até 300 de cada vez.'); return }
    setBusy('A ver de que artigo é cada fotografia…')
    try {
      const r = await api('/api/v1/stock/photos/match', { method: 'POST', body: JSON.stringify({ names: lista.map(f => f.name) }) })
      // dentro de cada artigo: primeiro a fotografia sem número, depois _2, _3…; e só as que ainda cabem
      const ordem = lista.map((file, i) => ({ file, name: file.name, order: r.matches[i]?.order || 0, item: r.matches[i]?.item || null }))
        .sort((a, b) => (a.item ? 0 : 1) - (b.item ? 0 : 1) || (a.item?.sku || '').localeCompare(b.item?.sku || '') || a.order - b.order || a.name.localeCompare(b.name))
      const vagas = new Map<string, number>()
      setLinhas(ordem.map(l => {
        if (!l.item) return { ...l, estado: 'sem' as const }
        const livres = vagas.has(l.item.id) ? vagas.get(l.item.id)! : Math.max(0, r.maxPhotos - l.item.photos)
        vagas.set(l.item.id, Math.max(0, livres - 1))
        return { ...l, estado: livres > 0 ? 'pronta' as const : 'cheio' as const }
      }))
    } catch (e: any) { setErro(e?.message || 'Não foi possível ler as fotografias.') }
    finally { setBusy(null) }
  }
  const enviar = async () => {
    if (!linhas) return
    const prontas = linhas.filter(l => l.estado === 'pronta')
    let n = 0
    for (const l of prontas) {
      n++
      setBusy(`A enviar ${n} de ${prontas.length}…`)
      let estado: LinhaLote['estado'] = 'enviada', porque: string | undefined
      try { await api(`/api/v1/stock/items/${l.item.id}/photos`, { method: 'POST', body: JSON.stringify(await prepararFotoDeArtigo(l.file)) }) }
      catch (e: any) { estado = 'falhou'; porque = e?.message || 'não foi possível enviar' }
      setLinhas(cur => (cur || []).map(x => (x === l || (x.file === l.file && x.name === l.name) ? { ...x, estado, erro: porque } : x)))
    }
    setBusy(null); setFim(true)
  }
  const conta = (e: LinhaLote['estado']) => (linhas || []).filter(l => l.estado === e).length
  const prontas = conta('pronta'), enviadas = conta('enviada'), deFora = conta('sem') + conta('cheio'), falhadas = conta('falhou')
  const PORQUE: Record<string, string> = { sem: 'não há nenhum artigo com esta referência', cheio: 'o artigo já tem o máximo de fotografias', falhou: 'não entrou' }
  return (
    <main className="reception stock stk-lote">
      <button type="button" className="btn-ghost btn-sm stk-voltar" onClick={() => onBack(enviadas ? (enviadas === 1 ? '1 fotografia guardada.' : `${enviadas} fotografias guardadas.`) : undefined)} disabled={!!busy}><i className="ti ti-arrow-left" aria-hidden="true"></i> Stock</button>
      <div className="page-head"><h1>Fotografias em lote</h1></div>
      <p className="hint">Escolhe todas as fotografias de uma vez. O nome de cada ficheiro tem de ser a referência do artigo: <strong>FB928-20.jpg</strong> vai para o artigo FB928/20. Para mais fotografias do mesmo artigo, acaba o nome em _2, _3… Antes de enviar, vês para onde vai cada uma.</p>
      {!busy && !fim && (
        <label className="btn-primary stk-lote-escolher">
          <input ref={inp} id="stk-lote-inp" className="stk-foto-inp" type="file" accept="image/*" multiple onChange={e => escolher(e.target.files)} />
          <i className="ti ti-photo-up" aria-hidden="true"></i> {linhas ? 'Escolher outras fotografias' : 'Escolher fotografias'}
        </label>
      )}
      {erro && <div className="banner err" role="alert"><i className="ti ti-alert-circle" aria-hidden="true"></i><span>{erro}</span></div>}
      {busy && <p className="hint stk-fotos-busy" role="status">{busy}</p>}
      {linhas && (
        <div className="stk-lido">
          <div className="stk-lido-res" role="status">
            {!fim
              ? <strong>{linhas.length === 1 ? '1 fotografia escolhida' : `${linhas.length} fotografias escolhidas`}: {prontas + enviadas === 1 ? '1 tem artigo' : `${prontas + enviadas} têm artigo`}{deFora > 0 ? `, ${deFora === 1 ? '1 fica de fora' : `${deFora} ficam de fora`}` : ''}.</strong>
              : <strong>{enviadas === 1 ? '1 fotografia guardada' : `${enviadas} fotografias guardadas`}{falhadas > 0 ? `; ${falhadas === 1 ? '1 não entrou' : `${falhadas} não entraram`}` : ''}{deFora > 0 ? `; ${deFora === 1 ? '1 ficou de fora' : `${deFora} ficaram de fora`}` : ''}.</strong>}
          </div>
          <ul className="stk-lote-l">
            {linhas.map((l, i) => (
              <li key={`${l.name}-${i}`} className={l.estado}>
                <span className="stk-lote-f">{l.name}</span>
                <span className="stk-lote-d">{l.item && l.estado !== 'cheio' ? <>{l.item.name} <small>{l.item.sku}</small></> : null}
                  {PORQUE[l.estado] && <em>{PORQUE[l.estado]}{l.estado === 'falhou' && l.erro ? `: ${l.erro}` : ''}</em>}
                  {l.estado === 'enviada' && <em className="ok">guardada</em>}</span>
              </li>
            ))}
          </ul>
          <div className="wf-nav">
            {!fim && <button type="button" className="btn-ghost" onClick={() => setLinhas(null)} disabled={!!busy}>Limpar</button>}
            {!fim && prontas > 0 && <button type="button" className="btn-primary stk-lote-enviar" onClick={enviar} disabled={!!busy}>{busy ? 'A enviar…' : prontas === 1 ? 'Enviar 1 fotografia' : `Enviar ${prontas} fotografias`}</button>}
            {fim && <button type="button" className="btn-ghost stk-lote-mais" onClick={() => { setLinhas(null); setFim(false) }}>Escolher mais</button>}
          </div>
        </div>
      )}
    </main>
  )
}

// O que saiu do stock para os carros (só o dono): para onde foi cada peça, quem a tirou e se foi cobrada.
const SAIDA_VER: Record<string, string> = {
  sem_preco: 'Sem preço no orçamento',
  nao_feito: 'O serviço foi dado como não feito: a peça não entra na conta',
  depois_de_pago: 'Juntou-se depois de o pagamento estar confirmado: não foi cobrada',
  arquivado: 'O carro foi arquivado',
}
const SAIDA_ESTADO: Record<string, [string, string]> = { pago: ['Paga', 'ok'], por_cobrar: ['Por cobrar', 'esp'], oferta: ['Oferta', 'cz'], nao_cobrada: ['Não cobrada', 'mal'] }
function StockSaidas({ onBack, onOpenCar, onOpenItem }: { onBack: () => void; onOpenCar: (id: string) => void; onOpenItem: (id: string) => void }) {
  const [dias, setDias] = useState(90)
  const [d, setD] = useState<any>(null)
  const [erro, setErro] = useState<string | null>(null)
  useEffect(() => { setD(null); setErro(null); api(`/api/v1/stock/outputs?days=${dias}`).then(setD).catch((e: any) => setErro(e?.message || 'Não foi possível carregar o que saiu.')) }, [dias])
  const ver: any[] = (d?.rows || []).filter((r: any) => r.attention), resto: any[] = (d?.rows || []).filter((r: any) => !r.attention), t = d?.totals
  const linha = (r: any) => (
    <div key={r.id} className={`stk-saida ${r.attention ? 'ver' : ''}`}>
      <div className="stk-saida-1">
        <button type="button" className="stk-saida-n" onClick={() => onOpenItem(r.itemId)}>{r.label}</button>
        <strong>{r.price != null ? fmtMT(r.price) : '—'}</strong>
      </div>
      <div className="stk-saida-2">
        <span>{fmtQtd(r.qty)} {r.unit}{r.unitPrice != null && r.qty !== 1 ? ` × ${fmtMT(r.unitPrice)}` : ''} · {r.sku}</span>
        {!r.attention && <span className={`stk-est ${SAIDA_ESTADO[r.state]?.[1] || ''}`}>{SAIDA_ESTADO[r.state]?.[0] || r.state}</span>}
      </div>
      <div className="stk-saida-3">
        <button type="button" className="stk-mov-carro" onClick={() => onOpenCar(r.car.id)}>{r.car.plate || r.car.number}</button>
        <span>{[r.car.name, r.service].filter(Boolean).join(' · ')}</span>
      </div>
      <div className="stk-saida-4">{dataHoraPt(r.at)}{r.by ? ` · ${r.by}` : ''}{r.extra ? ' · junta depois de o orçamento ser aprovado' : ''}</div>
      {(r.attention || r.reason) && <div className="stk-saida-pq"><i className="ti ti-alert-triangle" aria-hidden="true"></i> {SAIDA_VER[r.attention || r.reason]}{r.attention ? '. Abre o carro para resolver.' : '.'}</div>}
    </div>
  )
  return (
    <main className="reception stock stk-saidas">
      <button type="button" className="btn-ghost btn-sm stk-voltar" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Stock</button>
      <div className="page-head"><h1>O que saiu</h1><span className="page-head-sub">para carros</span></div>
      <div className="list-filters">
        {[[30, '30 dias'], [90, '90 dias'], [365, '1 ano']].map(([n, l]) => <button key={n} type="button" className={`filter-chip ${dias === n ? 'on' : ''}`} aria-pressed={dias === n} onClick={() => setDias(n as number)}>{l}</button>)}
      </div>
      {erro && <div className="banner err" role="alert"><i className="ti ti-alert-circle" aria-hidden="true"></i><span>{erro}</span></div>}
      {!d && !erro && <p className="empty">A carregar…</p>}
      {d && d.rows.length === 0 && <div className="lanc-card stk-vazio"><p><strong>Não saiu nenhuma peça do stock para um carro nos últimos {dias} dias.</strong></p><p className="hint">As peças tiram-se no carro, em cada serviço, com «+ Peça».</p></div>}
      {d && d.rows.length > 0 && (
        <>
          <section className="ct-res stk-totais">
            <dl className="ct-conta pf-conta dc-conta">
              <div><dt>Saiu para carros<small>ao preço de venda, sem IVA</small></dt><dd>{fmtMT(t.taken)}</dd></div>
              <div><dt>Já pago</dt><dd>{fmtMT(t.paid)}</dd></div>
              <div><dt>Por cobrar<small>em carros que ainda não pagaram</small></dt><dd>{fmtMT(t.toCharge)}</dd></div>
              {t.offered > 0 && <div><dt>Oferecido<small>peças a zero no orçamento</small></dt><dd>{fmtMT(t.offered)}</dd></div>}
              {t.notCharged > 0 && <div><dt>Saiu e não se cobrou</dt><dd className="stk-neg">{fmtMT(t.notCharged)}</dd></div>}
              <div className="tot"><dt>Custo destas peças<small>ao custo de cada artigo</small></dt><dd>{fmtMT(t.cost)}</dd></div>
            </dl>
          </section>
          {ver.length > 0 && (<><h2 className="sec-title stk-h2">Para ver · {ver.length}</h2><div className="stk-saidas-l">{ver.map(linha)}</div></>)}
          <h2 className="sec-title stk-h2">{ver.length > 0 ? 'As outras' : 'Peças que saíram'} · {resto.length}</h2>
          {resto.length === 0 ? <p className="hint">Não há mais.</p> : <div className="stk-saidas-l">{resto.map(linha)}</div>}
          {d.truncated && <p className="hint">Estão aqui as 600 mais recentes.</p>}
        </>
      )}
    </main>
  )
}

// ── Encomendas da loja online (v133) ────────────────────────
// O site da loja regista as encomendas; aqui a oficina trata delas: prepara-as, entrega-as ao balcão a quem as vem
// levantar (e recebe), recebe de volta as que o motorista não conseguiu entregar, e cancela-as enquanto a peça cá está.
// Vê isto quem trata do stock (stock:use). O valor é o das peças, com IVA; o custo nunca aparece aqui.
const ENC_METODOS: [string, string][] = [['mpesa', 'M-Pesa'], ['emola', 'e-Mola'], ['cash', 'Dinheiro'], ['transfer', 'Transferência'], ['card', 'Cartão']]
const ENC_MOTIVO: Record<string, string> = { refused: 'o cliente recusou a encomenda', not_found: 'o cliente não estava', wrong_part: 'a peça não servia', damaged: 'a peça chegou estragada', other: 'outro motivo' }
const encMetodo = (m: any) => ENC_METODOS.find(x => x[0] === m)?.[1] || m || ''
// «hoje», «ontem», «há 3 dias»: pelos dias do calendário de quem vê (uma encomenda das 23h, vista de manhã, é de ontem)
const encHa = (quando: any) => {
  const dia = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const dias = Math.round((dia(new Date()) - dia(new Date(quando))) / 86400000)
  return dias <= 0 ? 'hoje' : dias === 1 ? 'ontem' : `há ${dias} dias`
}
const ENC_GRUPOS: [string, string, string][] = [
  ['to_ship', 'Por preparar', 'Separa as peças, embala e marca «Está pronta».'],
  ['returning', 'A voltar', 'A entrega falhou e o motorista traz a peça de volta.'],
  ['ready', 'Prontas', 'À espera de quem as vem buscar.'],
  ['shipped', 'A caminho', 'Saíram com o motorista. A loja avisa quando forem entregues.'],
]

function StockEncomendas({ onBack, onOpenItem }: { onBack: () => void; onOpenItem: (id: string) => void }) {
  const [d, setD] = useState<any>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string } | null>(null)
  const [ask, setAsk] = useState<any>(null)
  const [busy, setBusy] = useState<string | null>(null)                 // a encomenda em que se está a mexer
  const [acao, setAcao] = useState<{ id: string; tipo: 'entregar' | 'receber'; metodo?: string; volta?: boolean } | null>(null)
  const [verFechadas, setVerFechadas] = useState(false)
  const carregar = () => api('/api/v1/shop-orders').then(r => { setD(r); setErro(null) }).catch((e: any) => setErro(e?.message || 'Não foi possível carregar as encomendas.'))
  useEffect(() => {
    carregar()
    // uma encomenda nova aparece sem ser preciso sair e voltar a entrar
    const t = setInterval(() => { if (document.visibilityState === 'visible') carregar() }, 60000)
    return () => clearInterval(t)
  }, [])
  const dar = async (o: any, passo: string, corpo: any, feito: string) => {
    setBusy(o.id); setMsg(null)
    try {
      await api(`/api/v1/shop-orders/${o.id}/${passo}`, { method: 'POST', body: JSON.stringify(corpo || {}) })
      setAcao(null); setMsg({ kind: 'ok', text: feito })
    } catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não foi possível guardar. Tenta outra vez.' }) }
    finally { await carregar(); setBusy(null) }
  }
  const apagarTestes = async () => {
    setMsg(null)
    try { const r = await api('/api/v1/shop-orders/tests', { method: 'DELETE' }); setMsg({ kind: 'ok', text: r.deleted === 1 ? 'Apagada 1 encomenda de teste.' : `Apagadas ${r.deleted} encomendas de teste.` }) }
    catch (e: any) { setMsg({ kind: 'err', text: e?.message || 'Não foi possível apagar as encomendas de teste.' }) }
    finally { await carregar() }
  }

  const cartao = (o: any) => {
    const levantar = o.delivery.type === 'pickup', paga = o.payment.status === 'paid', ocupado = busy === o.id
    const aqui = acao?.id === o.id ? acao : null
    const naOficina = o.status === 'to_ship' || o.status === 'ready'
    const podeEntregar = levantar && naOficina
    const fechaODono = !!d.canManage && !levantar && (o.status === 'ready' || o.status === 'shipped')
    const aberta = naOficina || o.status === 'shipped' || o.status === 'returning'
    const entregar = () => paga
      ? setAsk({ text: `Dar a encomenda ${o.reference} como entregue?`, detail: 'Já está paga. Fica só registado que o cliente a levou.', yes: 'Entregue',
                 run: () => dar(o, 'deliver', {}, `Encomenda ${o.reference} entregue.`) })
      : setAcao({ id: o.id, tipo: 'entregar' })
    const passou = o.status === 'ready' && o.ready ? `Pronta desde ${dataHoraPt(o.ready.at)}${o.ready.by ? ` · ${o.ready.by}` : ''}`
      : o.status === 'shipped' && o.shipped ? `Saiu a ${dataHoraPt(o.shipped.at)}${o.shipped.by ? ` com ${o.shipped.by}` : ''}`
      : o.status === 'returning' && o.returning ? `A entrega falhou: ${ENC_MOTIVO[o.returning.reason] || 'outro motivo'}${o.returning.note ? ` (${o.returning.note})` : ''}`
      : o.status === 'delivered' && o.delivered ? `Entregue a ${dataHoraPt(o.delivered.at)}${o.delivered.by ? ` · ${o.delivered.by}` : levantar ? '' : ' · pelo motorista'}`
      : o.status === 'returned' && o.returned ? `Voltou a ${dataHoraPt(o.returned.at)}${o.returned.by ? ` · ${o.returned.by}` : ''} · ${o.returned.restocked ? 'a peça voltou ao stock' : 'a peça não voltou ao stock'}`
      : o.status === 'cancelled' && o.cancelled ? `Cancelada a ${dataHoraPt(o.cancelled.at)} · ${o.cancelled.where === 'shop' ? 'pela loja' : (o.cancelled.by || 'na oficina')}${o.cancelled.reason ? ` · ${o.cancelled.reason}` : ''}`
      : ''
    return (
      <article key={o.id} className={`enc ${o.stale ? 'parada' : ''} ${aberta ? '' : 'fechada'}`} data-ref={o.reference}>
        <header className="enc-1">
          <strong className="enc-ref">{o.reference}{o.test && <span className="enc-tag">teste</span>}</strong>
          <span className="enc-valor">{fmtMT(o.payment.amount)}</span>
        </header>
        <p className="enc-cli"><span>{o.customer.name}</span>
          {o.customer.phone && <a className="enc-tel" href={`tel:${String(o.customer.phone).replace(/[^\d+]/g, '')}`}><i className="ti ti-phone" aria-hidden="true"></i> {o.customer.phone}</a>}</p>
        <p className="enc-ent"><i className={`ti ${levantar ? 'ti-building-store' : 'ti-truck-delivery'}`} aria-hidden="true"></i>
          <span>{levantar ? 'Levanta na oficina' : `Entrega${o.delivery.zone ? ` · ${o.delivery.zone}` : ''}`}
            {!levantar && o.delivery.address && <small>{o.delivery.address}</small>}
            {o.delivery.notes && <small>{o.delivery.notes}</small>}</span></p>
        <ul className="enc-linhas">
          {o.lines.map((l: any, k: number) => (
            <li key={k}><span className="enc-q">{fmtQtd(l.qty)} {l.unit}</span>
              <button type="button" className="enc-art" onClick={() => onOpenItem(l.itemId)}><span>{l.name}</span><small>{l.sku}</small></button></li>
          ))}
        </ul>
        <p className={`enc-pag ${paga ? 'ok' : ''}`}>
          {paga ? `Paga · ${encMetodo(o.payment.method)}${o.payment.where === 'shop' ? ' · na loja' : o.payment.by ? ` · recebeu ${o.payment.by}` : ''}`
            : !aberta ? 'Não chegou a ser paga.'
            : o.status === 'returning' ? 'Não foi paga: a entrega falhou.'
            : levantar ? `Paga ao levantar: ${fmtMT(o.payment.amount)}`
            : `Paga ao motorista: ${fmtMT(o.payment.amount)}${o.delivery.fee > 0 ? `, mais ${fmtMT(o.delivery.fee)} de entrega` : ''}`}
        </p>
        <p className="enc-meta">Encomendada {encHa(o.createdAt)}{passou ? ` · ${passou}` : ''}</p>
        {o.stale && <p className="enc-aviso"><i className="ti ti-alert-triangle" aria-hidden="true"></i><span>Parada há {o.days} dias. Liga ao cliente, ou cancela a encomenda para a peça voltar ao stock.</span></p>}
        {o.refundDue && <p className="enc-aviso"><i className="ti ti-alert-triangle" aria-hidden="true"></i><span>Já estava paga: o dinheiro tem de ser devolvido ao cliente.{o.ledgerKept ? ' O recebimento já estava confirmado nas contas: lança a devolução em Lançar.' : ''}</span></p>}

        {aqui?.tipo === 'entregar' && (
          <div className="mdl-form enc-form">
            <div className="mdl-form-head">Como pagou o cliente?</div>
            <div className="chips enc-metodos" role="group" aria-label="Forma de pagamento">
              {ENC_METODOS.map(([v, l]) => <button key={v} type="button" className={`chip ${aqui.metodo === v ? 'on' : ''}`} aria-pressed={aqui.metodo === v} onClick={() => setAcao({ ...aqui, metodo: v })}>{l}</button>)}
            </div>
            <p className="hint">Fica registado que recebeste {fmtMT(o.payment.amount)} e o recebimento entra nas contas.</p>
            <div className="wf-nav">
              <button type="button" className="btn-ghost" disabled={ocupado} onClick={() => setAcao(null)}>Voltar</button>
              <button type="button" className="btn-primary enc-confirmar" disabled={ocupado || !aqui.metodo}
                onClick={() => dar(o, 'deliver', { method: aqui.metodo }, `Encomenda ${o.reference} entregue e paga (${encMetodo(aqui.metodo)}).`)}>{ocupado ? 'A guardar…' : 'Recebi e entreguei'}</button>
            </div>
          </div>
        )}
        {aqui?.tipo === 'receber' && (
          <div className="mdl-form enc-form">
            <div className="mdl-form-head">A peça volta ao stock?</div>
            <div className="chips enc-volta" role="group" aria-label="A peça volta ao stock">
              <button type="button" className={`chip ${aqui.volta === true ? 'on' : ''}`} aria-pressed={aqui.volta === true} onClick={() => setAcao({ ...aqui, volta: true })}>Sim, está boa</button>
              <button type="button" className={`chip ${aqui.volta === false ? 'on' : ''}`} aria-pressed={aqui.volta === false} onClick={() => setAcao({ ...aqui, volta: false })}>Não volta</button>
            </div>
            <p className="hint">{aqui.volta === false ? 'A peça não volta a contar no stock (veio estragada, ou não veio).' : 'Se estiver boa, volta a contar no stock e a loja pode vendê-la outra vez.'}</p>
            <div className="wf-nav">
              <button type="button" className="btn-ghost" disabled={ocupado} onClick={() => setAcao(null)}>Voltar</button>
              <button type="button" className="btn-primary enc-confirmar" disabled={ocupado || aqui.volta == null}
                onClick={() => dar(o, 'returned', { restock: aqui.volta }, aqui.volta ? `Peça da encomenda ${o.reference} recebida: voltou ao stock.` : `Peça da encomenda ${o.reference} recebida. Não voltou ao stock.`)}>{ocupado ? 'A guardar…' : 'Guardar'}</button>
            </div>
          </div>
        )}
        {aberta && !aqui && (
          <div className="enc-acoes">
            {o.status === 'to_ship' && <button type="button" className="btn-primary enc-pronta" disabled={ocupado}
              onClick={() => dar(o, 'ready', {}, `Encomenda ${o.reference} pronta. ${levantar ? 'A loja avisa o cliente para a vir buscar.' : 'Fica à espera do motorista.'}`)}><i className="ti ti-package" aria-hidden="true"></i> Está pronta</button>}
            {podeEntregar && <button type="button" className={`${o.status === 'ready' ? 'btn-primary' : 'btn-ghost'} enc-entregar`} disabled={ocupado} onClick={entregar}><i className="ti ti-hand-stop" aria-hidden="true"></i> {paga ? 'Entregue' : 'Entregue e paga'}</button>}
            {o.status === 'returning' && <button type="button" className="btn-primary enc-receber" disabled={ocupado} onClick={() => setAcao({ id: o.id, tipo: 'receber' })}><i className="ti ti-package-import" aria-hidden="true"></i> Recebi a peça</button>}
            {fechaODono && <button type="button" className="btn-ghost enc-fechar" disabled={ocupado}
              onClick={() => setAsk({ text: `Fechar a encomenda ${o.reference} à mão?`, detail: 'Normalmente é a loja que a dá como entregue, quando o motorista entrega e recebe. Usa isto só se isso já aconteceu e a loja não o registou.', yes: 'Continuar', run: entregar })}>Fechar à mão</button>}
            {naOficina && <button type="button" className="btn-ghost danger enc-cancelar" disabled={ocupado}
              onClick={() => setAsk({ text: `Cancelar a encomenda ${o.reference}?`, detail: o.test ? 'É uma encomenda de teste: não mexe no stock.' : 'A peça volta ao stock e a loja fica a saber que foi cancelada.', yes: 'Cancelar a encomenda', danger: true,
                                      needsReason: true, reasonPlaceholder: 'Porquê? (o cliente desistiu, a peça não está boa…)',
                                      run: (motivo?: string) => dar(o, 'cancel', { reason: motivo }, `Encomenda ${o.reference} cancelada.${o.test ? '' : ' A peça voltou ao stock.'}`) })}>Cancelar</button>}
          </div>
        )}
      </article>
    )
  }

  // as de teste ficam à parte, no fim: não se misturam com as de clientes nem entram nas contagens
  const todas: any[] = (d?.orders || []).filter((o: any) => !o.test), deTeste: any[] = (d?.orders || []).filter((o: any) => o.test)
  const doEstado = (s: string) => todas.filter(o => o.status === s).sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt))     // as mais antigas primeiro
  const fechadas = todas.filter(o => o.status === 'delivered' || o.status === 'returned' || o.status === 'cancelled')
  const emAberto = todas.length - fechadas.length
  return (
    <main className="reception stock stk-encomendas">
      <button type="button" className="btn-ghost btn-sm stk-voltar" onClick={onBack}><i className="ti ti-arrow-left" aria-hidden="true"></i> Stock</button>
      <div className="page-head"><h1>Encomendas da loja</h1>{d && <span className="page-head-sub">{emAberto === 0 ? 'nenhuma em aberto' : emAberto === 1 ? '1 em aberto' : `${emAberto} em aberto`}</span>}</div>
      <Banner msg={msg} onClose={() => setMsg(null)} />
      <ConfirmBox ask={ask} onNo={() => setAsk(null)} onYes={(motivo?: string) => { const r = ask?.run; setAsk(null); r?.(motivo) }} />
      {erro && <div className="banner err" role="alert"><i className="ti ti-alert-circle" aria-hidden="true"></i><span>{erro}</span></div>}
      {!d && !erro && <p className="empty">A carregar…</p>}
      {d && todas.length === 0 && (
        <div className="lanc-card stk-vazio enc-vazio"><p><strong>Ainda não chegou nenhuma encomenda da loja online.</strong></p>
          <p className="hint">Quando o site registar uma, aparece aqui e no «Hoje». A peça sai do stock nesse momento.</p></div>
      )}
      {d && ENC_GRUPOS.map(([s, titulo, nota]) => {
        const l = doEstado(s)
        return l.length === 0 ? null : (
          <section key={s} className={`enc-grupo enc-${s}`}>
            <h2 className="sec-title stk-h2">{titulo} · {l.length}</h2>
            <p className="hint enc-nota">{nota}</p>
            <div className="enc-lista">{l.map(cartao)}</div>
          </section>
        )
      })}
      {d && todas.length > 0 && emAberto === 0 && <p className="hint enc-tudo">Não há encomendas por tratar.</p>}
      {d && fechadas.length > 0 && (
        <section className="enc-grupo enc-fechadas">
          <button type="button" className="btn-ghost enc-ver-fechadas" aria-expanded={verFechadas} onClick={() => setVerFechadas(v => !v)}>
            <i className={`ti ${verFechadas ? 'ti-chevron-up' : 'ti-chevron-down'}`} aria-hidden="true"></i> {verFechadas ? 'Esconder as fechadas' : `Ver as fechadas dos últimos 45 dias · ${fechadas.length}`}</button>
          {verFechadas && <div className="enc-lista">{fechadas.map(cartao)}</div>}
        </section>
      )}
      {d && deTeste.length > 0 && (
        <section className="enc-grupo enc-testes">
          <h2 className="sec-title stk-h2">De teste · {deTeste.length}</h2>
          <p className="hint enc-nota">Servem para o site da loja ensaiar (a referência começa por TEST-). Tratam-se como as outras, mas não mexem no stock nem nas contas.</p>
          <div className="enc-lista">{deTeste.map(cartao)}</div>
          {d.canManage && <button type="button" className="btn-ghost danger enc-apagar-testes"
            onClick={() => setAsk({ text: deTeste.length === 1 ? 'Apagar a encomenda de teste?' : `Apagar as ${deTeste.length} encomendas de teste?`, detail: 'Saem da lista de vez. Não mexeram no stock nem nas contas.', yes: 'Apagar', danger: true, run: apagarTestes })}>Apagar as de teste</button>}
        </section>
      )}
    </main>
  )
}

// As peças de um serviço do carro: o que já lá está e «+ Peça» (do stock, ou escrita à mão para comprar).
function PecasDoServico({ svc, podeMexer, fechado, onChanged, say }: { svc: any; podeMexer: boolean; fechado: string | null; onChanged: () => void; say: (k: 'err' | 'ok', t: string) => void }) {
  const podeStock = useSession(s => s.can)('stock:use')
  const [aberto, setAberto] = useState(false)
  const [q, setQ] = useState('')
  const [res, setRes] = useState<any[] | null>(null)
  const [sel, setSel] = useState<any>(null)
  const [qtd, setQtd] = useState('1')
  const [manual, setManual] = useState<{ label: string; qty: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [tirar, setTirar] = useState<string | null>(null)
  const [edQ, setEdQ] = useState<{ id: string; v: string } | null>(null)
  const op = useRef(novoOpId())
  const pedido = useRef(0)
  const itens: any[] = svc.items || []
  useEffect(() => {
    if (!aberto || !podeStock) return
    const n = ++pedido.current
    const t = setTimeout(() => {
      api(`/api/v1/stock/items?limit=8&nosum=1${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`).then(r => { if (n === pedido.current) setRes(r.items || []) }).catch(() => { if (n === pedido.current) setRes([]) })
    }, q ? 250 : 0)
    return () => clearTimeout(t)
  }, [q, aberto])
  const fechar = () => { setAberto(false); setQ(''); setRes(null); setSel(null); setQtd('1'); setManual(null) }
  const n = lerQtd(qtd)
  const doStock = async () => {
    if (!sel || !(n && n > 0)) return
    setBusy(true)
    try {
      const r = await api(`/api/v1/os/services/${svc.id}/parts`, { method: 'POST', body: JSON.stringify({ stockItemId: sel.id, qty: n, opId: op.current }) })
      say('ok', `Saiu do stock: ${fmtQtd(n)} ${sel.unit} de ${sel.name}. ${r.negative ? `O sistema ficou com ${fmtQtd(r.onHand)}: o dono fica avisado para contar.` : `Ficam ${fmtQtd(r.onHand)}.`}`)
      op.current = novoOpId(); fechar(); onChanged()
    } catch (e: any) { say('err', e?.message || 'Não foi possível tirar a peça do stock. Tenta outra vez.') }
    finally { setBusy(false) }
  }
  const aMao = async () => {
    if (!manual || !manual.label.trim()) return
    setBusy(true)
    try {
      await api(`/api/v1/os/services/${svc.id}/parts`, { method: 'POST', body: JSON.stringify({ label: manual.label.trim(), qty: lerQtd(manual.qty) || null }) })
      say('ok', `Peça junta: ${manual.label.trim()}. Fica em «Peças a comprar».`); fechar(); onChanged()
    } catch (e: any) { say('err', e?.message || 'Não foi possível juntar a peça.') }
    finally { setBusy(false) }
  }
  const tirarPeca = async (it: any) => {
    setBusy(true)
    try {
      const r = await api(`/api/v1/os/items/${it.id}`, { method: 'DELETE' })
      say('ok', r.returned ? `${it.label} voltou ao stock. Há ${fmtQtd(r.onHand)}.` : `${it.label} saiu da lista.`); setTirar(null); onChanged()
    } catch (e: any) { say('err', e?.message || 'Não foi possível tirar a peça.') }
    finally { setBusy(false) }
  }
  const mudarQtd = async (it: any) => {
    const v = lerQtd(edQ?.v || '')
    if (!(v && v > 0)) return
    setBusy(true)
    try { await api(`/api/v1/os/items/${it.id}`, { method: 'PATCH', body: JSON.stringify({ qty: v }) }); setEdQ(null); onChanged() }
    catch (e: any) { say('err', e?.message || 'Não foi possível mudar a quantidade.') }
    finally { setBusy(false) }
  }
  if (itens.length === 0 && !podeMexer) return null
  return (
    <div className="svc-pecas">
      {itens.length > 0 && (
        <ul className="svc-pecas-l" aria-label={`Peças de ${svc.type_name}`}>
          {itens.map((it: any) => (
            <li key={it.id}>
              <span className="svc-peca-n">{it.label}<small>{it.stock_item_id ? `do stock · ${it.sku || ''}` : 'a comprar'}</small></span>
              {edQ && edQ.id === it.id ? (
                <span className="svc-peca-ed">
                  <input type="text" inputMode="decimal" aria-label={`Quantidade de ${it.label}`} value={edQ.v} onChange={e => setEdQ({ id: it.id, v: soQtd(e.target.value) })} autoFocus />
                  <button type="button" className="btn-primary btn-sm" disabled={busy || !(lerQtd(edQ.v) && lerQtd(edQ.v)! > 0)} onClick={() => mudarQtd(it)}>OK</button>
                  <button type="button" className="btn-icon" aria-label="Cancelar" onClick={() => setEdQ(null)}><i className="ti ti-x" aria-hidden="true"></i></button>
                </span>
              ) : tirar === it.id ? (
                <span className="svc-peca-ed">
                  <span className="svc-peca-pq">{it.stock_item_id ? 'Volta ao stock?' : 'Tirar?'}</span>
                  <button type="button" className="btn-ghost btn-sm danger" disabled={busy} onClick={() => tirarPeca(it)}>Sim</button>
                  <button type="button" className="btn-ghost btn-sm" onClick={() => setTirar(null)}>Não</button>
                </span>
              ) : (
                <span className="svc-peca-q">
                  {podeMexer && !fechado
                    ? <button type="button" className="svc-peca-qb" aria-label={`Mudar a quantidade de ${it.label}`} onClick={() => { setTirar(null); setEdQ({ id: it.id, v: fmtQtd(it.qty ?? 1) }) }}>{it.qty != null ? `${fmtQtd(it.qty)}${it.unit ? ' ' + it.unit : ''}` : '1'}</button>
                    : <span>{it.qty != null ? `${fmtQtd(it.qty)}${it.unit ? ' ' + it.unit : ''}` : ''}</span>}
                  {podeMexer && !fechado && <button type="button" className="btn-icon svc-peca-x" aria-label={`Tirar ${it.label}`} onClick={() => { setEdQ(null); setTirar(it.id) }}><i className="ti ti-x" aria-hidden="true"></i></button>}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {podeMexer && !aberto && (fechado
        ? (itens.length > 0 ? <p className="svc-pecas-fechado">{fechado}</p> : null)
        : <button type="button" className="svc-peca-mais" onClick={() => { setAberto(true); op.current = novoOpId() }}><i className="ti ti-plus" aria-hidden="true"></i> Peça</button>)}
      {aberto && (
        <div className="peca-picker">
          {podeStock && !manual && !sel && (
            <>
              <div className="search-box">
                <i className="ti ti-search" aria-hidden="true"></i>
                <input value={q} onChange={e => setQ(e.target.value)} aria-label="Procurar no stock" placeholder="Procurar no stock: referência ou nome" autoFocus autoCapitalize="off" autoCorrect="off" spellCheck={false} />
              </div>
              {res && res.length > 0 && (
                <div className="peca-res-l">
                  {res.map((it: any) => (
                    <button key={it.id} type="button" className="peca-res" onClick={() => { setSel(it); setQtd('1'); op.current = novoOpId() }}>
                      {it.thumb && <img className="peca-res-img" src={it.thumb} alt="" loading="lazy" />}
                      <span><strong>{it.name}</strong><small>{[it.sku, it.brand, it.location].filter(Boolean).join(' · ')}</small></span>
                      <span><strong className={it.qty <= 0 ? 'zero' : ''}>há {fmtQtd(it.qty)}</strong><small>{it.salePrice != null ? fmtMT(it.salePrice) : 'sem preço'}</small></span>
                    </button>
                  ))}
                </div>
              )}
              {res && res.length === 0 && <p className="hint">{q.trim() ? `Não há nenhum artigo com «${q.trim()}» no stock.` : 'Ainda não há artigos no stock.'}</p>}
            </>
          )}
          {sel && (
            <div className="peca-sel">
              <div className="peca-sel-n"><strong>{sel.name}</strong><small>{sel.sku} · há {fmtQtd(sel.qty)} {sel.unit}{sel.location ? ` · ${sel.location}` : ''}</small></div>
              <label className="fl" htmlFor={`peca-q-${svc.id}`}>Quantas tiras</label>
              <div className="peca-qtd">
                <button type="button" className="btn-ghost" aria-label="Menos uma" onClick={() => setQtd(fmtQtd(Math.max((n || 1) - 1, 1)))}><i className="ti ti-minus" aria-hidden="true"></i></button>
                <input id={`peca-q-${svc.id}`} type="text" inputMode="decimal" value={qtd} onChange={e => setQtd(soQtd(e.target.value))} />
                <button type="button" className="btn-ghost" aria-label="Mais uma" onClick={() => setQtd(fmtQtd((n || 0) + 1))}><i className="ti ti-plus" aria-hidden="true"></i></button>
                <span>{sel.unit}</span>
              </div>
              {n != null && n > sel.qty && <p className="peca-aviso"><i className="ti ti-alert-triangle" aria-hidden="true"></i> O sistema diz que {sel.qty > 0 ? `só há ${fmtQtd(sel.qty)}` : 'não há nenhuma'}. Se tens a peça na mão, tira na mesma: fica registado e o dono é avisado para contar.</p>}
              <div className="wf-nav">
                <button type="button" className="btn-ghost" onClick={() => setSel(null)} disabled={busy}>Outro artigo</button>
                <button type="button" className="btn-primary peca-tirar" disabled={busy || !(n && n > 0)} onClick={doStock}>{busy ? 'A registar…' : 'Tirar do stock'}</button>
              </div>
            </div>
          )}
          {manual && (
            <div className="peca-sel">
              <label className="fl" htmlFor={`peca-n-${svc.id}`}>Que peça é</label>
              <input id={`peca-n-${svc.id}`} value={manual.label} maxLength={160} onChange={e => setManual({ ...manual, label: e.target.value })} placeholder="ex.: disco de travão da frente" autoFocus />
              <label className="fl" htmlFor={`peca-mq-${svc.id}`}>Quantidade</label>
              <input id={`peca-mq-${svc.id}`} className="peca-mq" type="text" inputMode="decimal" value={manual.qty} onChange={e => setManual({ ...manual, qty: soQtd(e.target.value) })} placeholder="1" />
              <p className="hint">Não sai do stock: fica em «Peças a comprar».</p>
              <div className="wf-nav">
                <button type="button" className="btn-ghost" onClick={() => setManual(null)} disabled={busy}>Voltar</button>
                <button type="button" className="btn-primary" disabled={busy || !manual.label.trim()} onClick={aMao}>{busy ? 'A juntar…' : 'Juntar'}</button>
              </div>
            </div>
          )}
          {!sel && !manual && (
            <div className="peca-fim">
              <button type="button" className="lanc-link" onClick={() => setManual({ label: q.trim(), qty: '1' })}>{podeStock ? 'Não está no stock: escrever à mão' : 'Escrever a peça'}</button>
              <button type="button" className="btn-ghost btn-sm" onClick={fechar}>Fechar</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function App() {
  const token = useSession(s => s.accessToken)
  const checkTimeout = useSession(s => s.checkTimeout)
  const touch = useSession(s => s.touch)

  const publicMatch = window.location.pathname.match(/^\/r\/([A-Za-z0-9_-]+)/)

  useEffect(() => {
    if (publicMatch) return   // página pública não precisa de timeout de sessão
    checkTimeout()
    const iv = setInterval(() => checkTimeout(), 60 * 1000)
    const onActivity = () => touch()
    const events = ['click', 'keydown', 'touchstart', 'visibilitychange']
    events.forEach(e => window.addEventListener(e, onActivity))
    return () => { clearInterval(iv); events.forEach(e => window.removeEventListener(e, onActivity)) }
  }, [])

  // Página pública do relatório PPI — sem autenticação. URL: /r/<token>.
  if (publicMatch) return <PublicReport token={publicMatch[1]} />
  return token ? <Shell /> : <Login />
}
createRoot(document.getElementById('root')!).render(<App />)
