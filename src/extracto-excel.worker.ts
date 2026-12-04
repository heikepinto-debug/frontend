// Lê um ficheiro de Excel fora da aplicação (v118).
// A biblioteca que abre o Excel corre aqui, sozinha: recebe os bytes, devolve as tabelas em texto e números,
// e é desligada logo a seguir. Um ficheiro estragado ou feito de propósito não chega ao resto da aplicação.
import * as XLSX from 'xlsx'
import { lerExcel } from './extracto'

self.onmessage = (e: MessageEvent) => {
  try { (self as any).postMessage({ ok: true, tabelas: lerExcel(XLSX, new Uint8Array(e.data as ArrayBuffer)) }) }
  catch { (self as any).postMessage({ ok: false }) }
}
