// ============================================================
// A ENTRADA (v135). Decide o que se descarrega:
//   /c/<código>  a página do cliente de um carro: um módulo pequeno, à parte (o cliente abre-a no telemóvel, com
//                dados móveis, e não precisa da aplicação da oficina);
//   /site        a página de apresentação (um ficheiro à parte, site.html);
//   tudo o resto a aplicação.
// ============================================================
const carro = window.location.pathname.match(/^\/c(?:\/([A-Za-z0-9_-]*))?\/?$/)
if (carro) import('./carro-publico').then(m => m.montar(carro[1] || ''))
// /site é a página de apresentação (site.html). Em produção quem a serve é o encaminhamento; se alguém chegar aqui
// com esse endereço (um servidor sem essa regra), vai para o ficheiro.
else if (/^\/site\/?$/.test(window.location.pathname)) window.location.replace('/site.html' + window.location.hash)
else import('./main')
export {}
