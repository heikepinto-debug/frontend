// ============================================================
// O SITE (v135): a página de apresentação do OficinaHub (site.html, em /site).
// As letras são as mesmas da aplicação (ficheiros à parte, guardados pelo navegador). O pedido de demonstração
// grava-se no servidor e abre o WhatsApp com a mesma mensagem; se o servidor não responder, fica só o WhatsApp.
// ============================================================
import '@fontsource/barlow/latin-400.css'
import '@fontsource/barlow/latin-500.css'
import '@fontsource/barlow/latin-600.css'
import '@fontsource/barlow-condensed/latin-600.css'
import '@fontsource/barlow-condensed/latin-700.css'

const BASE: string = (import.meta as any).env?.VITE_API_URL || ''
// Os contactos do OficinaHub (por enquanto, os da Fuel Injection). whatsapp: só algarismos, com o indicativo.
const CONTACTO = { whatsapp: '258843030504' }
const saudacao = 'Olá! Vi o site do OficinaHub e queria saber mais.'
const ligaWa = (texto: string) => 'https://wa.me/' + CONTACTO.whatsapp + '?text=' + encodeURIComponent(texto)

document.querySelectorAll<HTMLAnchorElement>('[data-wa]').forEach(a => { a.href = ligaWa(saudacao); a.target = '_blank'; a.rel = 'noopener' })

// A barra de baixo (telemóvel) só aparece quando os botões do topo já não se vêem, e sai de cena junto ao formulário.
const barra = document.querySelector('.barra') as HTMLElement | null
const form = document.getElementById('pedido') as HTMLFormElement | null
if (barra && form) {
  if ('IntersectionObserver' in window) {
    let topoVisivel = true, formVisivel = false
    const acerta = () => barra.classList.toggle('visivel', !topoVisivel && !formVisivel)
    const accoes = document.querySelector('.accoes')
    if (accoes) new IntersectionObserver(es => { topoVisivel = es[0].isIntersecting; acerta() }).observe(accoes)
    new IntersectionObserver(es => { formVisivel = es[0].isIntersecting; acerta() }, { threshold: 0.15 }).observe(form)
  } else barra.classList.add('visivel')
}

// Os exemplos ao vivo (a página de um carro e um relatório de inspeção) só se mostram quando a oficina de exemplo existe.
fetch(`${BASE}/api/v1/public/demo`).then(r => (r.ok ? r.json() : null)).then(d => {
  if (!d) return
  if (d.car) document.querySelectorAll<HTMLElement>('[data-exemplo="carro"]').forEach(e => { e.hidden = false })
  if (d.report) document.querySelectorAll<HTMLElement>('[data-exemplo="relatorio"]').forEach(e => { e.hidden = false })
}).catch(() => { /* sem exemplos, a página fica como está */ })

if (form) {
  const plano = document.getElementById('f-plano') as HTMLInputElement
  document.querySelectorAll('[data-plano]').forEach(a => a.addEventListener('click', () => { plano.value = a.getAttribute('data-plano') || '' }))
  const campo = (n: string) => form.elements.namedItem(n) as HTMLInputElement
  const val = (n: string) => (campo(n).value || '').trim()
  const marca = (n: string, mal: boolean) => { campo(n).closest('.campo')?.classList.toggle('mal', mal); return mal }
  const botao = form.querySelector('button[type=submit]') as HTMLButtonElement
  const rotulo = botao.textContent || 'Pedir demonstração'

  form.addEventListener('submit', async e => {
    e.preventDefault()
    const tel = val('telemovel').replace(/\D/g, '').replace(/^258/, '')
    const mal = [marca('nome', val('nome').length < 2), marca('oficina', val('oficina').length < 2), marca('telemovel', tel.length !== 9)]
    if (mal.includes(true)) { (form.querySelector('.campo.mal input') as HTMLElement | null)?.focus(); return }
    const dados = { name: val('nome'), workshop: val('oficina'), phone: tel, place: val('local') || null, people: val('pessoas') || null, plan: plano.value || null, pain: val('dor') || null, website: val('website') || null }
    const linhas = ['Pedido de demonstração do OficinaHub', 'Nome: ' + dados.name, 'Oficina: ' + dados.workshop, 'Telemóvel: ' + tel]
    if (dados.place) linhas.push('Onde: ' + dados.place)
    if (dados.people) linhas.push('Pessoas: ' + dados.people)
    if (dados.plan) linhas.push('Plano que viu: ' + dados.plan)
    if (dados.pain) linhas.push('O que mais custa: ' + dados.pain)
    const msg = linhas.join('\n')

    // grava-se primeiro: se a pessoa não chegar a enviar pelo WhatsApp, o pedido não se perde
    botao.disabled = true; botao.textContent = 'A enviar…'
    let gravado = false
    try {
      const r = await fetch(`${BASE}/api/v1/public/demo-request`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(dados) })
      gravado = r.ok
    } catch { gravado = false }
    botao.disabled = false; botao.textContent = rotulo

    const titulo = form.querySelector('.feito-caixa h3') as HTMLElement
    titulo.textContent = gravado ? 'Pedido recebido.' : 'Pedido pronto.'
    ;(document.getElementById('feito-msg') as HTMLElement).textContent = msg
    ;(document.getElementById('feito-texto') as HTMLElement).textContent = gravado
      ? 'Vamos falar contigo pelo WhatsApp. Se quiseres adiantar a conversa, envia-nos já esta mensagem.'
      : 'O teu pedido está escrito. Carrega no botão para o enviar pelo WhatsApp.'
    const wa = document.getElementById('feito-wa') as HTMLAnchorElement
    wa.href = ligaWa(msg); wa.hidden = false; wa.textContent = gravado ? 'Enviar também pelo WhatsApp' : 'Enviar pelo WhatsApp'
    form.reset(); plano.value = ''
    form.classList.add('enviado'); form.dataset.gravado = gravado ? 'sim' : 'nao'
    titulo.setAttribute('tabindex', '-1'); titulo.focus()
  })
}
export {}
