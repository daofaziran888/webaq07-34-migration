import { checksum } from './checksum'

export type Audience = '考生' | '内部'
export type ProofStatus = '待校' | '准印' | '退回'

export interface ProofInput {
  paper: string
  number: string
  body: string
  audience: Audience
  note: string
}

export type FirstEditionState = '未迁移' | '已核实' | '待办'

export interface Proof extends ProofInput {
  id: string
  status: ProofStatus
  enteredAt: string
  // 迁移溯源
  source: 'legacy' | 'new'
  legacyId: string
  migratedAt: string
  bodyChecksum: string
  // 首个新版印次状态：迁移稿在第一次新版确认前，旧准印不等于新审批。
  firstEdition: FirstEditionState
  firstEditionReason: string
  firstEditionConfirmedAt: string
  conflict: boolean
  conflictReason: string
}

const KEY = 'exam-proof-desk:print-proof-v1'
const PICKUP_KEY = 'exam-proof-desk:print-pickup-v1'

const DEFAULT_MIGRATION_FIELDS = {
  firstEdition: '未迁移' as FirstEditionState,
  firstEditionReason: '',
  firstEditionConfirmedAt: '',
  source: 'new' as const,
  legacyId: '',
  migratedAt: '',
  bodyChecksum: '',
  conflict: false,
  conflictReason: '',
}

export function listProofs(): Proof[] {
  const value = localStorage.getItem(KEY)
  if (!value) return []
  return (JSON.parse(value) as Proof[]).map((proof) => ({
    ...DEFAULT_MIGRATION_FIELDS,
    ...proof,
    bodyChecksum: proof.bodyChecksum || checksum(proof.body),
  }))
}

export function saveProofs(proofs: Proof[]): void {
  localStorage.setItem(KEY, JSON.stringify(proofs))
}

export function registerProof(input: ProofInput): Proof {
  const paper = input.paper.trim()
  const number = input.number.trim()
  if (!paper || !number || !input.body.trim()) {
    throw new Error('请输入试卷号、题号和校样正文')
  }
  const proof: Proof = {
    ...input,
    paper,
    number,
    id: crypto.randomUUID(),
    status: '待校',
    enteredAt: new Date().toISOString(),
    source: 'new',
    legacyId: '',
    migratedAt: '',
    bodyChecksum: checksum(input.body),
    firstEdition: '未迁移',
    firstEditionReason: '',
    firstEditionConfirmedAt: '',
    conflict: false,
    conflictReason: '',
  }
  saveProofs([...listProofs(), proof])
  return proof
}

export function markProof(id: string, status: Exclude<ProofStatus, '待校'>): void {
  const proofs = listProofs()
  const proof = proofs.find((entry) => entry.id === id)
  if (!proof) throw new Error('找不到该份校样')
  proof.status = status
  saveProofs(proofs)
}

// 经手人在新版工作台办理的「首次确认」：必须是迁移稿、已准印且仍待办，确认后才算新版审批。
export function confirmFirstEdition(id: string): Proof {
  const proofs = listProofs()
  const proof = proofs.find((entry) => entry.id === id)
  if (!proof) throw new Error('找不到该份校样')
  if (proof.source !== 'legacy') throw new Error('只有迁移稿需要办理新版首次确认')
  if (proof.firstEdition !== '待办') throw new Error('该稿不在待办状态，不能重复确认')
  if (proof.status !== '准印') throw new Error('请先在新版工作台准印，再办理首次确认')
  proof.firstEdition = '已核实'
  proof.firstEditionReason = '经手人已办理新版首次确认'
  proof.firstEditionConfirmedAt = new Date().toISOString()
  saveProofs(proofs)
  return proof
}

// 新版实际领取回执：考务凭此核查印次，不含任何内部核对结论。
export interface PrintPickup {
  id: string
  paper: string
  issue: string
  numbers: string[]
  pickedAt: string
  documentChecksum: string
}

export function listPickups(): PrintPickup[] {
  const value = localStorage.getItem(PICKUP_KEY)
  return value ? (JSON.parse(value) as PrintPickup[]) : []
}

export function nextIssue(paper: string): string {
  const count = listPickups().filter((pickup) => pickup.paper === paper).length
  return `${paper}-R${count + 1}`
}

export function recordPickup(paper: string, numbers: string[], documentHTML: string): PrintPickup {
  const pickup: PrintPickup = {
    id: crypto.randomUUID(),
    paper,
    issue: nextIssue(paper),
    numbers: [...numbers],
    pickedAt: new Date().toISOString(),
    documentChecksum: checksum(documentHTML),
  }
  localStorage.setItem(PICKUP_KEY, JSON.stringify([...listPickups(), pickup]))
  return pickup
}
