import { checksum } from './checksum'

// 旧校样台（旧工作流）数据层。
// 旧台与新版印制校样各自独立持久化，迁移前互不污染；迁移只读取旧数据并冻结，不改写旧登记。
export type LegacyAudience = '考生' | '内部'
export type LegacyStatus = '待校' | '准印' | '退回'

export interface LegacyProofInput {
  paper: string
  number: string
  body: string
  audience: LegacyAudience
  note: string
}

export interface LegacyProof extends LegacyProofInput {
  id: string
  status: LegacyStatus
  enteredAt: string
  bodyChecksum: string
  // 同卷同题组的经手接办（迁移前必须由经手人实际接办一次）。
  takeOverBy: string
  takeOverAt: string
  // 迁移后冻结标记：迁移完成后旧登记只供复核，不能再流转。
  migrated: boolean
}

export interface LegacyPickup {
  id: string
  paper: string
  issue: string
  proofId: string
  number: string
  bodyChecksum: string
  operator: string
  pickedAt: string
  // 出件当时的完整考生 HTML，复核前次领取结果时逐字比对。
  documentHTML: string
}

export interface LegacyProofReuse {
  proof: LegacyProof
  pickup: LegacyPickup | undefined
  reusable: boolean
  reason: string
}

const PROOF_KEY = 'exam-proof-desk:legacy-proof-v1'
const PICKUP_KEY = 'exam-proof-desk:legacy-pickup-v1'

function readJSON<T>(key: string, fallback: T): T {
  const value = localStorage.getItem(key)
  if (!value) return fallback
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}

function writeJSON(key: string, value: unknown): void {
  localStorage.setItem(key, JSON.stringify(value))
}

export function listLegacyProofs(): LegacyProof[] {
  return readJSON<LegacyProof[]>(PROOF_KEY, [])
}

export function listLegacyPickups(): LegacyPickup[] {
  return readJSON<LegacyPickup[]>(PICKUP_KEY, [])
}

function saveLegacyProofs(proofs: LegacyProof[]): void {
  writeJSON(PROOF_KEY, proofs)
}

export function findLegacyProof(id: string): LegacyProof | undefined {
  return listLegacyProofs().find((proof) => proof.id === id)
}

export function registerLegacyProof(input: LegacyProofInput): LegacyProof {
  const proof: LegacyProof = {
    ...input,
    paper: input.paper.trim(),
    number: input.number.trim(),
    id: crypto.randomUUID(),
    status: '待校',
    enteredAt: new Date().toISOString(),
    bodyChecksum: checksum(input.body),
    takeOverBy: '',
    takeOverAt: '',
    migrated: false,
  }
  if (!proof.paper || !proof.number || !proof.body.trim()) {
    throw new Error('请输入试卷号、题号和校样正文')
  }
  saveLegacyProofs([...listLegacyProofs(), proof])
  return proof
}

export function markLegacyProof(id: string, status: Exclude<LegacyStatus, '待校'>): void {
  const proofs = listLegacyProofs()
  const proof = proofs.find((entry) => entry.id === id)
  if (!proof) throw new Error('找不到该份旧校样')
  if (proof.migrated) throw new Error('旧登记已迁移冻结，仅供复核，不能再办理')
  proof.status = status
  saveLegacyProofs(proofs)
}

// 经手人对同一题（同卷同号的全部旧登记）实际办一次接办。
export function takeOverLegacyGroup(paper: string, number: string, operator: string): number {
  const trimmed = operator.trim()
  if (!trimmed) throw new Error('请填写接办经手人')
  const proofs = listLegacyProofs()
  const at = new Date().toISOString()
  let count = 0
  for (const proof of proofs) {
    if (proof.paper === paper.trim() && proof.number === number.trim() && !proof.takeOverAt) {
      proof.takeOverBy = trimmed
      proof.takeOverAt = at
      count += 1
    }
  }
  if (!count) throw new Error('该题没有待接办的旧登记')
  saveLegacyProofs(proofs)
  return count
}

export function assertGroupTakenOver(paper: string, number: string): void {
  const group = listLegacyProofs().filter((proof) => proof.paper === paper && proof.number === number)
  const pending = group.filter((proof) => !proof.takeOverAt)
  if (pending.length) {
    throw new Error(`第 ${number} 题还有 ${pending.length} 份旧登记未经手接办，不能迁移`)
  }
}

export function markLegacyMigrated(ids: string[]): void {
  const idSet = new Set(ids)
  const proofs = listLegacyProofs()
  for (const proof of proofs) {
    if (idSet.has(proof.id)) proof.migrated = true
  }
  saveLegacyProofs(proofs)
}

export function recordLegacyPickup(pickup: Omit<LegacyPickup, 'id' | 'pickedAt'>): LegacyPickup {
  const saved: LegacyPickup = {
    ...pickup,
    id: crypto.randomUUID(),
    pickedAt: new Date().toISOString(),
  }
  writeJSON(PICKUP_KEY, [...listLegacyPickups(), saved])
  return saved
}

export function latestPickupFor(proofId: string): LegacyPickup | undefined {
  const pickups = listLegacyPickups().filter((pickup) => pickup.proofId === proofId)
  return pickups[pickups.length - 1]
}

// 旧台「同号题」视图：同卷同号的全部旧稿放在一组，能同时看见准印与退回结果。
export function groupLegacyByNumber(proofs: LegacyProof[] = listLegacyProofs()): Map<string, LegacyProof[]> {
  const groups = new Map<string, LegacyProof[]>()
  for (const proof of proofs) {
    const key = `${proof.paper}::${proof.number}`
    const group = groups.get(key)
    if (group) group.push(proof)
    else groups.set(key, [proof])
  }
  return groups
}

// 迁移前的旧领件资格核对：只有「考生用途 + 已准印 + 有与当前正文一致的领取纸单」才可续用原领件资格。
export function evaluateLegacyReuse(proof: LegacyProof): LegacyProofReuse {
  if (proof.audience === '内部') {
    return { proof, pickup: undefined, reusable: false, reason: '内部样张不进入考生出件' }
  }
  if (proof.status !== '准印') {
    return { proof, pickup: undefined, reusable: false, reason: `旧结论为${proof.status}，需走新版首次确认` }
  }
  const pickup = latestPickupFor(proof.id)
  if (!pickup) {
    return { proof, pickup: undefined, reusable: false, reason: '没有旧领取纸单，需走新版首次确认' }
  }
  if (pickup.bodyChecksum !== proof.bodyChecksum) {
    return { proof, pickup, reusable: false, reason: '纸单正文与现稿不一致，留待校对' }
  }
  return { proof, pickup, reusable: true, reason: '旧确认已核实，可续用原领件资格' }
}
