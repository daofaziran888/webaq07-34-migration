import { proofHTML } from './content'
import { checksum } from './checksum'
import { recordLegacyPickup } from './legacy-records'
import type { LegacyProof } from './legacy-records'

// 旧校样台出件：旧流程只看「考生 + 准印」，与新版印务窗口相互独立。
export function legacyPrintable(proofs: LegacyProof[], paper: string): LegacyProof[] {
  return proofs.filter((proof) => proof.paper === paper && proof.audience === '考生' && proof.status === '准印')
}

export function buildLegacyDocument(proofs: LegacyProof[], paper: string): string {
  const document = window.document.implementation.createHTMLDocument(`旧台考生校样 ${paper}`)
  const heading = document.createElement('h1')
  heading.textContent = `考生校样 ${paper}`
  document.body.append(heading)
  for (const proof of legacyPrintable(proofs, paper)) {
    const section = document.createElement('section')
    const number = document.createElement('h2')
    number.textContent = `第 ${proof.number} 题`
    const body = document.createElement('div')
    body.innerHTML = proofHTML(proof.body)
    section.append(number, body)
    document.body.append(section)
  }
  document.documentElement.lang = 'zh-CN'
  return '<!doctype html>\n' + document.documentElement.outerHTML
}

// 实际领取：下载 HTML 并留存与正文对应的领取纸单（含正文指纹和完整 HTML）。
export function downloadLegacyDocument(proofs: LegacyProof[], paper: string, operator: string): string {
  const html = buildLegacyDocument(proofs, paper)
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `legacy-proof-${paper}.html`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
  const issue = `${paper}-L${Date.now()}`
  for (const proof of legacyPrintable(proofs, paper)) {
    recordLegacyPickup({
      paper,
      issue,
      proofId: proof.id,
      number: proof.number,
      bodyChecksum: checksum(proof.body),
      operator: operator.trim(),
      documentHTML: html,
    })
  }
  return issue
}
