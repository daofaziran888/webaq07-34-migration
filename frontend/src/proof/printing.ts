import { proofHTML } from './content'
import type { Proof } from './records'
import { recordPickup } from './records'

export type EligibilityBucket = '可续用原领件资格' | '可新版出件' | '待决定新版出件'

export interface PrintWindowLine {
  proof: Proof
  bucket: EligibilityBucket
  eligible: boolean
  reason: string
}

export interface PrintWindow {
  paper: string
  lines: PrintWindowLine[]
  eligible: Proof[]
  blocked: PrintWindowLine[]
}

function baseEligibility(proof: Proof): { eligible: boolean; bucket: EligibilityBucket; reason: string } {
  if (proof.audience !== '考生') {
    return { eligible: false, bucket: '待决定新版出件', reason: '内部样张不进入考生出件' }
  }
  if (proof.source === 'legacy') {
    if (proof.firstEdition === '已核实') {
      return {
        eligible: true,
        bucket: '可续用原领件资格',
        reason: '旧确认已核实，可续用原领件资格用于首个新版印次',
      }
    }
    return { eligible: false, bucket: '待决定新版出件', reason: proof.firstEditionReason || '待新版首次确认' }
  }
  if (proof.status === '准印') {
    return { eligible: true, bucket: '可新版出件', reason: '新版已准印' }
  }
  return { eligible: false, bucket: '待决定新版出件', reason: `当前状态「${proof.status}」` }
}

// 印务窗口：同时拿到旧确认和新结果时，分清哪些可续用、哪些仍待决定；
// 同号多份可出件稿件相互冲突时一律拦下留待校对，不让任何一份流入考生文件。
export function buildPrintWindow(proofs: Proof[], paper: string): PrintWindow {
  const scoped = proofs.filter((proof) => proof.paper === paper)
  const lines = scoped.map((proof) => {
    const base = baseEligibility(proof)
    return { proof, bucket: base.bucket, eligible: base.eligible, reason: base.reason }
  })

  const byNumber = new Map<string, PrintWindowLine[]>()
  for (const line of lines) {
    if (!line.eligible) continue
    const group = byNumber.get(line.proof.number)
    if (group) group.push(line)
    else byNumber.set(line.proof.number, [line])
  }
  for (const group of byNumber.values()) {
    if (group.length < 2) continue
    const checksums = new Set(group.map((line) => line.proof.bodyChecksum))
    if (checksums.size > 1) {
      for (const line of group) {
        line.eligible = false
        line.bucket = '待决定新版出件'
        line.reason = '同号多份可出件稿件正文冲突，留待校对后再出件'
      }
    }
  }

  return {
    paper,
    lines,
    eligible: lines.filter((line) => line.eligible).map((line) => line.proof),
    blocked: lines.filter((line) => !line.eligible),
  }
}

// 保留旧签名：只返回当前试卷可进入考生文件的稿件。
export function printableProofs(proofs: Proof[], paper: string): Proof[] {
  return buildPrintWindow(proofs, paper).eligible
}

// 考生文件的唯一构造路径：仅写题号与经过白名单清洗的正文，
// 不读取 note / 内部样张 / 迁移台账 / 内部核对结论。
export function buildPrintDocument(proofs: Proof[], paper: string): string {
  const document = window.document.implementation.createHTMLDocument(`考生校样 ${paper}`)
  const heading = document.createElement('h1')
  heading.textContent = `考生校样 ${paper}`
  document.body.append(heading)
  for (const proof of printableProofs(proofs, paper)) {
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

export function downloadPrintDocument(proofs: Proof[], paper: string): void {
  const html = buildPrintDocument(proofs, paper)
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `proof-${paper}.html`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
  const issued = printableProofs(proofs, paper)
  recordPickup(
    paper,
    issued.map((proof) => proof.number),
    html,
  )
}
