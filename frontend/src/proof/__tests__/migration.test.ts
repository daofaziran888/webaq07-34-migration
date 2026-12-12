// @vitest-environment jsdom
import { JSDOM } from 'jsdom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checksum } from '@/proof/checksum'
import {
  assertGroupTakenOver,
  evaluateLegacyReuse,
  groupLegacyByNumber,
  latestPickupFor,
  listLegacyPickups,
  listLegacyProofs,
  markLegacyProof,
  registerLegacyProof,
  takeOverLegacyGroup,
} from '@/proof/legacy-records'
import { buildLegacyDocument, downloadLegacyDocument, legacyPrintable } from '@/proof/legacy-printing'
import { hasMigrated, previewMigration, readMigrationLedger, runMigration } from '@/proof/migration'
import { buildPrintDocument, buildPrintWindow, printableProofs } from '@/proof/printing'
import {
  confirmFirstEdition,
  listPickups,
  listProofs,
  markProof,
  recordPickup,
  registerProof,
} from '@/proof/records'

const PAPER = 'SYNTH-2026'
const NUMBER = 'T7'

const BODY_A = '<p>合成学校甲稿：下列说法正确的是</p><ul><li><strong>选项甲一</strong></li><li><em>选项甲二</em></li></ul>'
const BODY_B = '<p>合成学校乙稿：请简述实验步骤</p><ol><li><strong>第一步取样</strong></li><li>第二步记录</li></ol>'
const INTERNAL_BODY = '<p>内部样张：仅供印制核对的排版示意</p>'
const INTERNAL_NOTE = '内部备注：甲稿骑缝章位置需复核'

function resetStorage(): void {
  localStorage.clear()
}

describe('旧校样台迁移与首个新版印次全流程', () => {
  beforeEach(() => {
    resetStorage()
    // jsdom 不实现下载用的对象 URL。
    vi.stubGlobal('URL', { ...URL, createObjectURL: () => 'blob:mock', revokeObjectURL: () => undefined })
  })

  it('准备数据：同号两份考生稿（甲、乙正文不同）与一份内部样张', () => {
    const a = registerLegacyProof({ paper: PAPER, number: NUMBER, body: BODY_A, audience: '考生', note: '' })
    const b = registerLegacyProof({ paper: PAPER, number: NUMBER, body: BODY_B, audience: '考生', note: '' })
    const internal = registerLegacyProof({ paper: PAPER, number: NUMBER, body: INTERNAL_BODY, audience: '内部', note: INTERNAL_NOTE })

    const proofs = listLegacyProofs()
    expect(proofs).toHaveLength(3)
    expect(checksum(BODY_A)).toBe(a.bodyChecksum)
    expect(new Set(proofs.map((proof) => proof.number))).toEqual(new Set([NUMBER]))
    expect(internal.audience).toBe('内部')
    // 同号分组：一张表里同时可见。
    expect(groupLegacyByNumber().get(`${PAPER}::${NUMBER}`)).toHaveLength(3)
  })

  it('准印甲并用旧台实际领取，留存与甲正文对应的原 HTML 和领取纸单', () => {
    const a = registerLegacyProof({ paper: PAPER, number: NUMBER, body: BODY_A, audience: '考生', note: '' })
    markLegacyProof(a.id, '准印')

    const issue = downloadLegacyDocument(listLegacyProofs(), PAPER, '印务赵一')
    const html = buildLegacyDocument(listLegacyProofs(), PAPER)

    expect(issue.startsWith(`${PAPER}-L`)).toBe(true)
    // 原 HTML 与甲正文对应。
    expect(html).toContain('合成学校甲稿')
    expect(html).toContain('<strong>选项甲一</strong>')
    expect(html).toContain('<em>选项甲二</em>')
    const pickup = latestPickupFor(a.id)
    expect(pickup).toBeDefined()
    expect(pickup?.bodyChecksum).toBe(a.bodyChecksum)
    expect(pickup?.documentHTML).toContain('合成学校甲稿')
    expect(pickup?.operator).toBe('印务赵一')
    expect(listLegacyPickups()).toHaveLength(1)
  })

  it('登记乙并退回；此时甲未办新版首次确认（迁移前旧台状态）', () => {
    const a = registerLegacyProof({ paper: PAPER, number: NUMBER, body: BODY_A, audience: '考生', note: '' })
    const b = registerLegacyProof({ paper: PAPER, number: NUMBER, body: BODY_B, audience: '考生', note: '' })
    markLegacyProof(a.id, '准印')
    markLegacyProof(b.id, '退回')

    const group = groupLegacyByNumber().get(`${PAPER}::${NUMBER}`)!
    // 同一张表同时看见准印与退回结果。
    expect(group.map((proof) => proof.status).sort()).toEqual(['准印', '退回'])
    expect(evaluateLegacyReuse(listLegacyProofs().find((p) => p.id === b.id)!).reusable).toBe(false)
  })

  it('未接办不能迁移；经手人对同一题实际接办一次后预检通过', () => {
    const a = registerLegacyProof({ paper: PAPER, number: NUMBER, body: BODY_A, audience: '考生', note: '' })
    registerLegacyProof({ paper: PAPER, number: NUMBER, body: BODY_B, audience: '考生', note: '' })
    markLegacyProof(a.id, '准印')

    expect(() => runMigration('经手钱二')).toThrow(/接办/)
    const count = takeOverLegacyGroup(PAPER, NUMBER, '经手钱二')
    expect(count).toBe(2)
    expect(() => assertGroupTakenOver(PAPER, NUMBER)).not.toThrow()
    const preview = previewMigration()[0]
    expect(preview.takenOver).toBe(true)
    expect(preview.number).toBe(NUMBER)
  })

  it('迁移：甲已核实可续用、乙待办；内部样张和内部备注不进入新版数据', () => {
    const a = registerLegacyProof({ paper: PAPER, number: NUMBER, body: BODY_A, audience: '考生', note: '' })
    const b = registerLegacyProof({ paper: PAPER, number: NUMBER, body: BODY_B, audience: '考生', note: '' })
    const internal = registerLegacyProof({ paper: PAPER, number: NUMBER, body: INTERNAL_BODY, audience: '内部', note: INTERNAL_NOTE })
    markLegacyProof(a.id, '准印')
    downloadLegacyDocument(listLegacyProofs(), PAPER, '印务赵一')
    markLegacyProof(b.id, '退回')
    takeOverLegacyGroup(PAPER, NUMBER, '经手钱二')

    const result = runMigration('经手钱二')
    expect(result.carried).toBe(1)
    expect(result.pending).toBe(1)
    expect(result.internalOnly).toBe(1)

    const migrated = listProofs()
    expect(migrated).toHaveLength(2)
    const migratedA = migrated.find((proof) => proof.legacyId === a.id)!
    const migratedB = migrated.find((proof) => proof.legacyId === b.id)!
    expect(migratedA.firstEdition).toBe('已核实')
    expect(migratedA.status).toBe('准印')
    expect(migratedB.firstEdition).toBe('待办')
    expect(migratedB.status).toBe('待校')
    // 内部样张未迁入。
    expect(migrated.some((proof) => proof.legacyId === internal.id)).toBe(false)
    // 内部备注不随准印结果带出。
    expect(migrated.every((proof) => !proof.note)).toBe(true)

    // 旧登记冻结，旧确认不会被当成新审批：乙仍是待办。
    expect(listLegacyProofs().every((proof) => proof.migrated)).toBe(true)
    expect(() => markLegacyProof(a.id, '退回')).toThrow(/冻结/)

    // 内部核对结论仅在迁移台账（旧台可读）。
    const ledger = readMigrationLedger()
    expect(ledger?.operator).toBe('经手钱二')
    expect(ledger?.items).toHaveLength(3)
    expect(ledger?.items.find((item) => item.legacyId === internal.id)?.carriedToNewDesk).toBe(false)
    expect(hasMigrated()).toBe(true)
    expect(() => runMigration('经手钱二')).toThrow(/重复迁移/)
  })

  it('迁移后首个新版印次：明确哪些已核实、哪些待办，旧确认不等于新审批', () => {
    const a = registerLegacyProof({ paper: PAPER, number: NUMBER, body: BODY_A, audience: '考生', note: '' })
    const b = registerLegacyProof({ paper: PAPER, number: NUMBER, body: BODY_B, audience: '考生', note: '' })
    markLegacyProof(a.id, '准印')
    downloadLegacyDocument(listLegacyProofs(), PAPER, '印务赵一')
    markLegacyProof(b.id, '退回')
    takeOverLegacyGroup(PAPER, NUMBER, '经手钱二')
    runMigration('经手钱二')

    const windowResult = buildPrintWindow(listProofs(), PAPER)
    const lineA = windowResult.lines.find((line) => line.proof.legacyId === a.id)!
    const lineB = windowResult.lines.find((line) => line.proof.legacyId === b.id)!
    expect(lineA.eligible).toBe(true)
    expect(lineA.bucket).toBe('可续用原领件资格')
    expect(lineB.eligible).toBe(false)
    expect(lineB.bucket).toBe('待决定新版出件')

    // 乙走新版首次确认：先准印再确认，未准印前不能确认。
    const migratedB = listProofs().find((proof) => proof.legacyId === b.id)!
    expect(() => confirmFirstEdition(migratedB.id)).toThrow(/准印/)
    markProof(migratedB.id, '准印')
    const confirmed = confirmFirstEdition(migratedB.id)
    expect(confirmed.firstEdition).toBe('已核实')
    expect(confirmed.firstEditionConfirmedAt).toBeTruthy()
    // 不能重复确认。
    expect(() => confirmFirstEdition(migratedB.id)).toThrow(/待办/)
  })

  it('迁移后出件保留普通列表和强调，考生 DOM 不含内部样张、内部备注或内部核对结论', () => {
    const a = registerLegacyProof({ paper: PAPER, number: NUMBER, body: BODY_A, audience: '考生', note: '' })
    registerLegacyProof({ paper: PAPER, number: NUMBER, body: INTERNAL_BODY, audience: '内部', note: INTERNAL_NOTE })
    markLegacyProof(a.id, '准印')
    downloadLegacyDocument(listLegacyProofs(), PAPER, '印务赵一')
    takeOverLegacyGroup(PAPER, NUMBER, '经手钱二')
    runMigration('经手钱二')

    const html = buildPrintDocument(listProofs(), PAPER)
    // 普通列表与强调保留。
    expect(html).toContain('<ul>')
    expect(html).toContain('<li>')
    expect(html).toContain('<strong>选项甲一</strong>')
    expect(html).toContain('<em>选项甲二</em>')
    // 内部内容一律不进考生 DOM。
    expect(html).not.toContain('内部样张')
    expect(html).not.toContain('内部备注')
    expect(html).not.toContain('骑缝章')
    expect(html).not.toContain('已核实')
    expect(html).not.toContain('待办')
    expect(html).not.toContain('迁移')

    // 用 jsdom 实际解析考生文件，逐节点核对结构与文本。
    const dom = new JSDOM(html)
    const doc = dom.window.document
    expect(doc.querySelectorAll('section')).toHaveLength(1)
    expect(doc.querySelector('h2')?.textContent).toBe(`第 ${NUMBER} 题`)
    expect(doc.querySelector('ul')?.querySelectorAll('li')).toHaveLength(2)
    expect(doc.querySelector('strong')?.textContent).toBe('选项甲一')
    expect(doc.querySelector('em')?.textContent).toBe('选项甲二')
    const text = doc.body.textContent ?? ''
    for (const secret of ['内部', '备注', '核对结论', '迁移', '骑缝章', '待办', '已核实']) {
      expect(text).not.toContain(secret)
    }
  })

  it('同号多份且一份退回：首个新版印次能区分已核实与待办；新页旧页先后打开不互窜', () => {
    const a = registerLegacyProof({ paper: PAPER, number: NUMBER, body: BODY_A, audience: '考生', note: '' })
    const b = registerLegacyProof({ paper: PAPER, number: NUMBER, body: BODY_B, audience: '考生', note: '' })
    markLegacyProof(a.id, '准印')
    downloadLegacyDocument(listLegacyProofs(), PAPER, '印务赵一')
    markLegacyProof(b.id, '退回')
    takeOverLegacyGroup(PAPER, NUMBER, '经手钱二')
    runMigration('经手钱二')

    // 模拟旧页先打开复核前次领取，再打开新页：两套存储独立。
    const legacyPickup = latestPickupFor(a.id)
    expect(legacyPickup?.documentHTML).toContain('合成学校甲稿')
    const newWindow = buildPrintWindow(listProofs(), PAPER)
    expect(newWindow.eligible).toHaveLength(1)
    expect(newWindow.blocked).toHaveLength(1)

    // 新页办理不影响旧台纸单；旧台仍可复核原领取。
    const migratedB = listProofs().find((proof) => proof.legacyId === b.id)!
    markProof(migratedB.id, '准印')
    confirmFirstEdition(migratedB.id)
    expect(latestPickupFor(a.id)?.id).toBe(legacyPickup?.id)
    expect(listLegacyProofs().find((proof) => proof.id === b.id)?.status).toBe('退回')
  })

  it('同号准印正文冲突时，与旧页冲突的稿留待校对，印务窗口全部拦下', () => {
    const a = registerLegacyProof({ paper: PAPER, number: NUMBER, body: BODY_A, audience: '考生', note: '' })
    const b = registerLegacyProof({ paper: PAPER, number: NUMBER, body: BODY_B, audience: '考生', note: '' })
    markLegacyProof(a.id, '准印')
    markLegacyProof(b.id, '准印')
    // 两份各自都有与正文一致的领取纸单（各自「可续用」），但同号正文互相冲突。
    downloadLegacyDocument(listLegacyProofs(), PAPER, '印务赵一')
    appendPickupFor(b.id, BODY_B)
    takeOverLegacyGroup(PAPER, NUMBER, '经手钱二')
    runMigration('经手钱二')

    const windowResult = buildPrintWindow(listProofs(), PAPER)
    expect(windowResult.eligible).toHaveLength(0)
    expect(windowResult.blocked).toHaveLength(2)
    expect(windowResult.blocked.every((line) => line.reason.includes('冲突'))).toBe(true)
    expect(printableProofs(listProofs(), PAPER)).toHaveLength(0)
  })

  it('考务凭新版结果实际领取后可核查印次，回执与文件中均无内部核对结论', () => {
    const a = registerLegacyProof({ paper: PAPER, number: NUMBER, body: BODY_A, audience: '考生', note: '' })
    registerLegacyProof({ paper: PAPER, number: NUMBER, body: INTERNAL_BODY, audience: '内部', note: INTERNAL_NOTE })
    markLegacyProof(a.id, '准印')
    downloadLegacyDocument(listLegacyProofs(), PAPER, '印务赵一')
    takeOverLegacyGroup(PAPER, NUMBER, '经手钱二')
    runMigration('经手钱二')

    const html = buildPrintDocument(listProofs(), PAPER)
    const pickup = recordPickup(PAPER, [NUMBER], html)
    const all = listPickups()
    expect(all).toHaveLength(1)
    expect(pickup.issue).toBe(`${PAPER}-R1`)
    expect(pickup.documentChecksum).toBe(checksum(html))
    const serialized = JSON.stringify(all)
    expect(serialized).not.toContain('内部')
    expect(serialized).not.toContain('核对结论')
  })

  it('独立路径：先保存旧确认供旧件领取，再请经手人办新版首次确认', () => {
    const a = registerLegacyProof({ paper: PAPER, number: NUMBER, body: BODY_A, audience: '考生', note: '' })
    markLegacyProof(a.id, '准印')
    downloadLegacyDocument(listLegacyProofs(), PAPER, '印务赵一')
    takeOverLegacyGroup(PAPER, NUMBER, '经手钱二')
    // 迁移时不带纸单续用：删掉纸单模拟「独立保存旧确认」，迁移稿落到待办。
    localStorage.removeItem('exam-proof-desk:legacy-pickup-v1')
    runMigration('经手钱二')

    const migratedA = listProofs().find((proof) => proof.legacyId === a.id)!
    expect(migratedA.firstEdition).toBe('待办')
    expect(printableProofs(listProofs(), PAPER)).toHaveLength(0)
    markProof(migratedA.id, '准印')
    confirmFirstEdition(migratedA.id)
    expect(printableProofs(listProofs(), PAPER)).toHaveLength(1)
    // 旧件领取资格仍在旧台可查（旧记录保留，只是纸单被本用例移除）。
    expect(legacyPrintable(listLegacyProofs(), PAPER)).toHaveLength(1)
  })

  it('新版登记稿不受迁移逻辑影响，按新版准印结果出件', () => {
    const fresh = registerProof({ paper: PAPER, number: 'T9', body: '<p>新版稿<ol><li>步骤一</li></ol></p>', audience: '考生', note: '内部备注不外泄' })
    expect(() => confirmFirstEdition(fresh.id)).toThrow(/迁移稿/)
    expect(printableProofs(listProofs(), PAPER)).toHaveLength(0)
    markProof(fresh.id, '准印')
    const html = buildPrintDocument(listProofs(), PAPER)
    expect(html).toContain('<ol>')
    expect(html).toContain('步骤一')
    expect(html).not.toContain('内部备注')
  })

  it('旧台出件同样不把内部样张/内部备注写进考生 HTML', () => {
    const a = registerLegacyProof({ paper: PAPER, number: NUMBER, body: BODY_A, audience: '考生', note: '考生稿无备注' })
    registerLegacyProof({ paper: PAPER, number: NUMBER, body: INTERNAL_BODY, audience: '内部', note: INTERNAL_NOTE })
    markLegacyProof(a.id, '准印')
    const html = buildLegacyDocument(listLegacyProofs(), PAPER)
    expect(html).toContain('合成学校甲稿')
    expect(html).not.toContain('内部样张')
    expect(html).not.toContain('骑缝章')
    const dom = new JSDOM(html)
    expect(dom.window.document.querySelectorAll('section')).toHaveLength(1)
    expect(dom.window.document.body.textContent).not.toContain('内部')
  })
})

// 测试辅助：直接补一份与指定正文一致的旧领取纸单（模拟该稿曾独立实际领取）。
function appendPickupFor(proofId: string, body: string): void {
  const proof = listLegacyProofs().find((entry) => entry.id === proofId)!
  const KEY = 'exam-proof-desk:legacy-pickup-v1'
  const pickups = listLegacyPickups()
  pickups.push({
    id: crypto.randomUUID(),
    paper: PAPER,
    issue: `${PAPER}-L${pickups.length + 1}`,
    proofId,
    number: proof.number,
    bodyChecksum: checksum(body),
    operator: '印务赵一',
    pickedAt: new Date().toISOString(),
    documentHTML: buildLegacyDocument(listLegacyProofs(), PAPER),
  })
  localStorage.setItem(KEY, JSON.stringify(pickups))
}
