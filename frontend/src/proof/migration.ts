import {
  assertGroupTakenOver,
  evaluateLegacyReuse,
  groupLegacyByNumber,
  listLegacyProofs,
  markLegacyMigrated,
} from './legacy-records'
import { listProofs, saveProofs } from './records'
import type { Proof } from './records'

export interface MigrationItem {
  legacyId: string
  paper: string
  number: string
  audience: '考生' | '内部'
  legacyStatus: '待校' | '准印' | '退回'
  bodyChecksum: string
  firstEdition: '已核实' | '待办'
  reusablePickup: boolean
  carriedToNewDesk: boolean
  reason: string
}

// 内部核对结论只写这份迁移台账：旧校样台可见，新版页面与考生文件不可见。
export interface MigrationLedger {
  migratedAt: string
  operator: string
  items: MigrationItem[]
}

const LEDGER_KEY = 'exam-proof-desk:migration-ledger-v1'

export function readMigrationLedger(): MigrationLedger | undefined {
  const value = localStorage.getItem(LEDGER_KEY)
  return value ? (JSON.parse(value) as MigrationLedger) : undefined
}

function writeMigrationLedger(ledger: MigrationLedger): void {
  localStorage.setItem(LEDGER_KEY, JSON.stringify(ledger))
}

export function hasMigrated(): boolean {
  return readMigrationLedger() !== undefined
}

export interface MigrationGroupSummary {
  paper: string
  number: string
  takenOver: boolean
  total: number
  approved: number
  returned: number
  reusable: number
  conflict: boolean
}

// 迁移前预检：按同卷同题分组，显示哪些已核实、哪些待办，以及是否还有未接办登记。
export function previewMigration(): MigrationGroupSummary[] {
  const summaries: MigrationGroupSummary[] = []
  for (const [, group] of groupLegacyByNumber()) {
    const candidate = group.filter((proof) => proof.audience === '考生')
    const reuses = candidate.map(evaluateLegacyReuse)
    const checksums = new Set(candidate.filter((proof) => proof.status === '准印').map((proof) => proof.bodyChecksum))
    summaries.push({
      paper: group[0].paper,
      number: group[0].number,
      takenOver: group.every((proof) => proof.takeOverAt),
      total: candidate.length,
      approved: candidate.filter((proof) => proof.status === '准印').length,
      returned: candidate.filter((proof) => proof.status === '退回').length,
      reusable: reuses.filter((reuse) => reuse.reusable).length,
      conflict: checksums.size > 1,
    })
  }
  return summaries.sort((a, b) => a.paper.localeCompare(b.paper) || a.number.localeCompare(b.number))
}

export interface MigrationResult {
  migrated: number
  carried: number
  pending: number
  internalOnly: number
  ledger: MigrationLedger
}

// 执行迁移。内部样张/内部备注一律不进入新版数据；考生稿只带正文与可公开的状态信息。
export function runMigration(operator: string): MigrationResult {
  const trimmedOperator = operator.trim()
  if (!trimmedOperator) throw new Error('请填写迁移经手人')
  if (hasMigrated()) throw new Error('迁移已完成，不能重复迁移')
  const legacyProofs = listLegacyProofs()
  if (!legacyProofs.length) throw new Error('没有可供迁移的旧登记')
  if (listProofs().some((proof) => proof.source === 'legacy')) {
    throw new Error('新版工作台已存在迁移稿')
  }

  const groups = groupLegacyByNumber(legacyProofs)
  for (const [, group] of groups) {
    assertGroupTakenOver(group[0].paper, group[0].number)
  }

  const now = new Date().toISOString()
  const next: Proof[] = [...listProofs()]
  const items: MigrationItem[] = []
  let carried = 0
  let pending = 0
  let internalOnly = 0

  for (const [, group] of groups) {
    const candidate = group.filter((proof) => proof.audience === '考生')
    const reuses = new Map(candidate.map((proof) => [proof.id, evaluateLegacyReuse(proof)]))
    const approvedChecksums = new Set(
      candidate.filter((proof) => proof.status === '准印').map((proof) => proof.bodyChecksum),
    )
    const conflicting = approvedChecksums.size > 1

    for (const proof of group) {
      if (proof.audience === '内部') {
        // 内部样张只留在旧台和迁移台账，绝不进入考生 DOM 或新版登记。
        internalOnly += 1
        items.push({
          legacyId: proof.id,
          paper: proof.paper,
          number: proof.number,
          audience: '内部',
          legacyStatus: proof.status,
          bodyChecksum: proof.bodyChecksum,
          firstEdition: '待办',
          reusablePickup: false,
          carriedToNewDesk: false,
          reason: '内部样张与内部备注不迁移到新版工作台',
        })
        continue
      }

      const reuse = reuses.get(proof.id)
      const reusable = reuse?.reusable ?? false
      const firstEdition = reusable ? '已核实' : '待办'
      // 可续用的旧准印沿用「准印」；退回稿/无有效纸单的稿子落到待校，等新版首次确认。
      const status = reusable ? '准印' : '待校'
      const reason = reuse?.reason ?? '留待新版首次确认'
      const conflictReason = conflicting && proof.status === '准印'
        ? '同号多份准印正文不一致，与旧页冲突的稿留待校对'
        : ''

      next.push({
        paper: proof.paper,
        number: proof.number,
        body: proof.body,
        audience: '考生',
        // 内部备注不随迁移带入新版记录。
        note: '',
        id: crypto.randomUUID(),
        status,
        enteredAt: now,
        source: 'legacy',
        legacyId: proof.id,
        migratedAt: now,
        bodyChecksum: proof.bodyChecksum,
        firstEdition,
        firstEditionReason: reason,
        firstEditionConfirmedAt: '',
        conflict: Boolean(conflictReason),
        conflictReason,
      })

      if (reusable) carried += 1
      else pending += 1
      items.push({
        legacyId: proof.id,
        paper: proof.paper,
        number: proof.number,
        audience: '考生',
        legacyStatus: proof.status,
        bodyChecksum: proof.bodyChecksum,
        firstEdition,
        reusablePickup: reusable,
        carriedToNewDesk: true,
        reason,
      })
    }
  }

  saveProofs(next)
  // 迁移后旧登记全部冻结（含留在旧台的内部样张），仅供复核，不能再流转。
  markLegacyMigrated(legacyProofs.map((proof) => proof.id))
  const ledger: MigrationLedger = { migratedAt: now, operator: trimmedOperator, items }
  writeMigrationLedger(ledger)
  return {
    migrated: items.filter((item) => item.carriedToNewDesk).length,
    carried,
    pending,
    internalOnly,
    ledger,
  }
}
