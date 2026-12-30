// ============================================================
// OFICINAHUB — cliente API + fila offline (IndexedDB)
// ============================================================
import { openDB } from 'idb'
import { useSession } from './session'

// Sem VITE_API_URL o pedido ia para o próprio domínio e a Vercel devolvia a
// sua página 404 em HTML — dando "Unexpected token 'T'... is not valid JSON",
// que não diz nada a ninguém. Falhar alto e claro vale mais que adivinhar.
export const API = import.meta.env.VITE_API_URL || ''
export const API_EM_FALTA = !API

// ── Fetch autenticado com refresh automático ─────────────────
export async function api(path: string, opts: RequestInit = {}): Promise<any> {
  const s = useSession.getState()
  const doFetch = (token: string | null) =>
    fetch(`${API}${path}`, {
      ...opts,
      headers: {
        // Só anuncia JSON quando há mesmo um corpo — senão alguns servidores
        // recusam com "Body cannot be empty when content-type is application/json".
        ...(opts.body != null ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        'X-App-Version': `${__APP_PACKAGE__} (${__APP_VERSION__})`,
        ...(opts.headers || {}),
      },
    })

  let res = await doFetch(s.accessToken)

  if (res.status === 401 && s.refreshToken) {
    const r = await fetch(`${API}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: s.refreshToken }),
    })
    if (r.ok) {
      const { accessToken, permissions, roles } = await r.json()
      // o papel pode ter mudado entretanto — a renovação traz as permissões actuais
      useSession.getState().setSession({ accessToken, ...(permissions ? { permissions } : {}), ...(roles ? { roles } : {}) })
      res = await doFetch(accessToken)
    } else {
      useSession.getState().logout()
      location.href = '/login'
      throw new Error('Sessão expirada')
    }
  }

  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || 'Erro'), { status: res.status, data })
  return data
}

// ── A versão do servidor (v125) ──────────────────────────────
// O frontend e o backend actualizam-se em sítios diferentes e a tempos diferentes. Quando o servidor fica para
// trás, o que a aplicação tem de novo é recusado por ele (foi assim que uma entrada sem relato ficou presa na
// fila). A aplicação pergunta ao servidor que pacote corre e avisa, em vez de deixar as pessoas a adivinhar.
export const servidor: { pacote: string | null; visto: boolean } = { pacote: null, visto: false }
export async function lerServidor(): Promise<{ pacote: string | null; visto: boolean }> {
  try {
    const r = await fetch(`${API}/health`, { cache: 'no-store' })
    if (r.ok) { const d = await r.json(); servidor.pacote = typeof d?.pacote === 'string' ? d.pacote : null; servidor.visto = true }
  } catch { /* sem rede: fica o que já se sabia */ }
  return { ...servidor }
}
const numPacote = (p: string | null | undefined) => { const m = /(\d+)/.exec(p || ''); return m ? parseInt(m[1], 10) : 0 }
// O servidor respondeu e corre um pacote anterior ao desta aplicação (um servidor anterior ao v125 nem diz qual).
export const servidorParaTras = (s: { pacote: string | null; visto: boolean } = servidor) => s.visto && numPacote(s.pacote) < numPacote(__APP_PACKAGE__)
// (v134) O servidor respondeu e corre um pacote anterior ao número dado: serve para a aplicação não lhe mandar o que
// ele ainda não aceita (um servidor anterior ao v134 exige uma versão de termos em todas as entradas).
export const servidorAntesDe = (n: number, s: { pacote: string | null; visto: boolean } = servidor) => s.visto && numPacote(s.pacote) < n

// Recusa = o servidor recebeu os dados e disse que não servem (4xx). Não é falta de rede: insistir sozinho não adianta.
export const eRecusa = (status?: number | null) => !!status && status >= 400 && status < 500 && ![401, 408, 429].includes(status)
// Um servidor anterior ao v123 exige o relato do cliente; esta aplicação deixa-o em branco quando o carro vem só
// para um serviço. Nesse caso repete-se o pedido com o nome dos serviços no lugar do relato, como se fazia antes.
export const recusaPorRelato = (campos: unknown, erro?: string | null) =>
  Array.isArray(campos) ? campos.includes('intentions') : /^Dados incompletos\s*$/.test(erro || '')
export const comRelatoDosServicos = (payload: any) =>
  ({ ...payload, intentions: (payload?.services || []).map((x: any) => x?.typeName).filter(Boolean) })
export const semRelato = (payload: any) =>
  Array.isArray(payload?.intentions) && payload.intentions.length === 0 && (payload?.services || []).length > 0
// Com que versões (aplicação | servidor) uma entrada foi recusada: se alguma mudar, vale a pena tentar outra vez.
const assinatura = () => `${__APP_PACKAGE__}|${servidor.pacote ?? '?'}`

// ── Fila offline em IndexedDB ────────────────────────────────
const dbp = openDB('oficinahub-offline', 1, {
  upgrade(db) {
    if (!db.objectStoreNames.contains('queue'))
      db.createObjectStore('queue', { keyPath: 'offlineId' })
    if (!db.objectStoreNames.contains('photos'))
      db.createObjectStore('photos', { keyPath: 'key' })
  },
})

export const offline = {
  // recusa: quando foi o servidor a não aceitar os dados (não faltou rede). Fica guardada com o motivo, e não
  // volta a ser tentada sozinha enquanto a aplicação e o servidor forem os mesmos (v125).
  async enqueueReception(payload: Record<string, unknown>, recusa?: { erro: string; campos?: string[] | null }): Promise<string> {
    // O assistente já mandou esta entrada ao servidor com um identificador (payload.offlineId): a fila usa o mesmo,
    // para o servidor reconhecer a entrada se afinal a tinha criado e só a resposta se perdeu (v125).
    const offlineId = String((payload as any)?.offlineId || '') || crypto.randomUUID()
    const db = await dbp
    await db.put('queue', {
      offlineId, entityType: 'reception', payload,
      createdAt: new Date().toISOString(),
      attempts: 0, lastError: recusa?.erro || null,       // para não tentar em ciclo eterno em silêncio
      refused: !!recusa, refusedWith: recusa ? assinatura() : null, fields: recusa?.campos || null,
    })
    return offlineId
  },

  async savePhotoBlob(offlineId: string, zone: string, blob: Blob, meta: any) {
    const db = await dbp
    await db.put('photos', { key: `${offlineId}:${zone}:${Date.now()}`, offlineId, zone, blob, meta })
  },

  async pendingCount(): Promise<number> {
    const db = await dbp
    return db.count('queue')
  },

  // O que está preso na fila, para se poder ver e agir — em vez de um
  // contador cego que só diz "há qualquer coisa por sincronizar".
  async listQueue(): Promise<any[]> {
    const db = await dbp
    const items = await db.getAll('queue')
    const fotos = await db.getAll('photos')
    return items.map((i: any) => ({
      offlineId: i.offlineId,
      cliente: (i.payload?.customer?.fullName) || (i.payload?.customer?.id ? 'Cliente existente' : '—'),
      matricula: i.payload?.vehicle?.plate || '—',
      createdAt: i.createdAt,
      attempts: i.attempts || 0,
      lastError: i.lastError || null,
      fotos: fotos.filter((p: any) => p.offlineId === i.offlineId).length,
      refused: !!i.refused,                       // o servidor recusou os dados (não foi a rede)
      fields: Array.isArray(i.fields) ? i.fields : null,
      kmEntry: i.payload?.kmEntry ?? null,
    }))
  },

  // Corrigir, na própria fila, os quilómetros de uma entrada que o servidor recusou por causa deles.
  async fixKm(offlineId: string, km: number) {
    const db = await dbp
    const item = await db.get('queue', offlineId)
    if (!item) return
    item.payload = { ...item.payload, kmEntry: km }
    item.refused = false; item.refusedWith = null; item.fields = null; item.lastError = null
    await db.put('queue', item)
  },

  // Descartar uma entrada presa que não há forma de enviar (payload velho
  // e irreparável). Decisão consciente do utilizador, com aviso.
  async discardQueued(offlineId: string) {
    const db = await dbp
    const fotos = await db.getAll('photos')
    for (const p of fotos.filter((x: any) => x.offlineId === offlineId))
      await db.delete('photos', p.key)
    await db.delete('queue', offlineId)
  },

  // manual: «Tentar enviar tudo agora». Sem isso (de minuto a minuto), o que o servidor recusou não volta a ser
  // tentado enquanto a aplicação e o servidor forem os mesmos — era assim que se chegava às 320 tentativas.
  async syncAll(opts: { manual?: boolean } = {}): Promise<{ ok: number; failed: number }> {
    const db = await dbp
    const todos = await db.getAll('queue')
    if (!todos.length) return { ok: 0, failed: 0 }
    const items = todos.filter((i: any) => opts.manual || !i.refused || i.refusedWith !== assinatura())
    if (!items.length) return { ok: 0, failed: 0 }

    let ok = 0, failed = 0
    // Envia um lote; devolve os que vale a pena repetir já (recusados só por faltar o relato num servidor antigo).
    const enviar = async (lote: any[], podeRemediar: boolean): Promise<any[]> => {
      const res = await api('/api/v1/sync/push', {
        method: 'POST',
        body: JSON.stringify({
          items: lote.map(i => ({
            offlineId: i.offlineId, entityType: i.entityType, payload: i.payload,
          })),
        }),
      })
      const repetir: any[] = []
      for (const r of res.results) {
        if (r.status === 'ok') {
          // Enviar fotos guardadas offline desta JO
          const allPhotos = await db.getAll('photos')
          const mine = allPhotos.filter((p: any) => p.offlineId === r.offlineId)
          let faltam = 0
          for (const p of mine) {
            try {
              await uploadPhoto(r.joId, p.zone, p.blob, p.meta)
              await db.delete('photos', p.key)
            } catch { faltam++ }
          }
          if (faltam) {
            // (v125) O carro já está no servidor, mas há fotos que não subiram. A entrada FICA na fila: saía dela
            // e as fotos em falta nunca mais eram enviadas, sem ninguém saber. Na próxima tentativa o servidor
            // reconhece a entrada (não cria outro carro) e sobem só as fotos que faltam.
            const item = await db.get('queue', r.offlineId)
            if (item) {
              item.attempts = (item.attempts || 0) + 1
              item.lastError = `O carro já está no servidor${r.number ? ` (${r.number})` : ''}, mas ${faltam === 1 ? 'falta subir 1 foto' : `faltam subir ${faltam} fotos`}. A aplicação volta a tentar sozinha.`
              item.refused = false; item.refusedWith = null; item.fields = null
              await db.put('queue', item)
            }
            failed++
            continue
          }
          await db.delete('queue', r.offlineId)
          ok++
          continue
        }
        // Não apaga (a JO não foi criada), mas regista o erro e conta a
        // tentativa — para deixar de tentar em silêncio e poder mostrar-se
        // ao utilizador o que está preso e porquê.
        const item = await db.get('queue', r.offlineId)
        if (!item) continue
        if (podeRemediar && semRelato(item.payload) && recusaPorRelato(r.fields, r.error)) {
          // vai uma cópia com o nome dos serviços no lugar do relato; na fila fica a entrada como a pessoa a fez
          repetir.push({ ...item, payload: comRelatoDosServicos(item.payload) })
          continue
        }
        item.attempts = (item.attempts || 0) + 1
        item.lastError = r.error || 'Erro desconhecido'
        // um servidor anterior ao v125 não diz o estado: reconhece-se a recusa pelo texto
        const recusa = r.httpStatus != null ? eRecusa(r.httpStatus)
          : /^(Dados incompletos|Nome e telem|Cliente inv|Viatura inv|Escolhe pelo menos)/.test(r.error || '')
        item.refused = recusa
        item.refusedWith = recusa ? assinatura() : null
        item.fields = Array.isArray(r.fields) ? r.fields : null
        await db.put('queue', item)
        failed++
      }
      return repetir
    }
    const repetir = await enviar(items, true)
    if (repetir.length) await enviar(repetir, false)
    return { ok, failed }
  },
}

// ── Upload de foto: pede URL assinada e envia directo ao Storage ──
export async function uploadPhoto(
  joId: string, zone: string, blob: Blob,
  meta: { isRequired?: boolean; latitude?: number; longitude?: number } = {}
) {
  const presign = await api(`/api/v1/receptions/${joId}/photos/presign`, {
    method: 'POST',
    body: JSON.stringify({ zone, ...meta, contentType: blob.type || 'image/jpeg' }),
  })
  const put = await fetch(presign.uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': blob.type || 'image/jpeg' },
    body: blob,
  })
  if (!put.ok) throw new Error('Upload falhou')
  return presign.photoId
}

// ── Auto-sync ao recuperar ligação ───────────────────────────
export function startAutoSync(onSynced?: (r: { ok: number; failed: number }) => void) {
  const trySync = async () => {
    if (!navigator.onLine) return
    const count = await offline.pendingCount()
    if (count === 0) return
    try {
      await lerServidor()          // se o servidor entretanto foi actualizado, o que ele tinha recusado volta a tentar-se
      const result = await offline.syncAll()
      onSynced?.(result)
    } catch { /* tenta na próxima */ }
  }
  window.addEventListener('online', trySync)
  setInterval(trySync, 60_000)   // tenta a cada minuto
  trySync()
}
