<template>
  <section class="page">
    <header class="page-head">
      <div><h2>印制校样</h2><p class="page-desc">登记校样、核对印制范围并签发考生版。旧登记迁移后在此办理首个新版印次。</p></div>
      <RouterLink class="btn" to="/legacy-proof-desk">打开旧校样台</RouterLink>
    </header>

    <form class="filter-bar" @submit.prevent="register">
      <label class="filter-item">试卷号<input v-model.trim="draft.paper" required></label>
      <label class="filter-item">题号<input v-model.trim="draft.number" required></label>
      <label class="filter-item">用途
        <select v-model="draft.audience"><option>考生</option><option>内部</option></select>
      </label>
      <label class="filter-item">校样正文<textarea v-model="draft.body" required /></label>
      <label class="filter-item">内部备注<input v-model="draft.note"></label>
      <button class="btn primary" type="submit">登记校样</button>
    </form>
    <p v-if="message" role="status">{{ message }}</p>

    <div v-if="legacyProofs.length && !migrated" class="cross-module-panel">
      <div class="panel-header"><h3>旧登记迁移入口</h3></div>
      <div class="panel-body">
        <p class="page-desc">检测到 {{ legacyProofs.length }} 份旧台登记。迁移前请先在旧校样台由经手人接办；内部样张与内部备注不会迁入。</p>
        <div class="table-scroll"><table class="data-table">
          <thead><tr><th>试卷号</th><th>题号</th><th>份数</th><th>准印</th><th>退回</th><th>可续用旧领件</th><th>接办</th><th>冲突</th></tr></thead>
          <tbody>
            <tr v-for="summary in migrationPreview" :key="`${summary.paper}-${summary.number}`">
              <td>{{ summary.paper }}</td><td>{{ summary.number }}</td><td>{{ summary.total }}</td>
              <td>{{ summary.approved }}</td><td>{{ summary.returned }}</td><td>{{ summary.reusable }}</td>
              <td>{{ summary.takenOver ? '已接办' : '待接办' }}</td>
              <td>{{ summary.conflict ? '同号正文冲突，留待校对' : '—' }}</td>
            </tr>
          </tbody>
        </table></div>
        <form class="filter-bar" @submit.prevent="migrate">
          <label class="filter-item">迁移经手人<input v-model.trim="migrationOperator" required></label>
          <button class="btn primary" type="submit">迁移到新版工作流</button>
        </form>
      </div>
    </div>
    <div v-else-if="migrated" class="cross-module-panel">
      <div class="panel-header"><h3>迁移已完成</h3></div>
      <div class="panel-body"><p class="page-desc">旧登记已冻结，内部核对结论仅可在旧校样台查阅。</p></div>
    </div>

    <div class="table-scroll"><table class="data-table">
      <thead><tr>
        <th>试卷号</th><th>题号</th><th>用途</th><th>校样预览</th><th>内部备注</th><th>状态</th>
        <th>来源</th><th>首个新版印次</th><th>办理</th>
      </tr></thead>
      <tbody>
        <tr v-for="proof in proofs" :key="proof.id">
          <td>{{ proof.paper }}</td><td>{{ proof.number }}</td><td>{{ proof.audience }}</td>
          <td><div aria-label="校样预览" v-html="proofHTML(proof.body)" /></td>
          <td>{{ proof.note }}</td><td>{{ proof.status }}</td>
          <td>{{ proof.source === 'legacy' ? '旧台迁移' : '新版登记' }}</td>
          <td>
            <span v-if="proof.source === 'legacy'">{{ proof.firstEdition }}</span>
            <span v-else>不适用</span>
            <p v-if="proof.conflict" class="error-text">{{ proof.conflictReason }}</p>
          </td>
          <td>
            <div class="row-actions">
              <button type="button" class="btn" @click="decide(proof.id, '准印')">准印</button>
              <button type="button" class="btn" @click="decide(proof.id, '退回')">退回</button>
              <button
                v-if="proof.source === 'legacy' && proof.firstEdition === '待办'"
                type="button" class="btn primary" @click="confirm(proof.id)">新版首次确认
              </button>
            </div>
          </td>
        </tr>
        <tr v-if="!proofs.length"><td colspan="9" class="empty-state">暂无校样</td></tr>
      </tbody>
    </table></div>

    <form class="filter-bar" @submit.prevent="issue">
      <label class="filter-item">签发试卷号
        <select v-model="issuePaper" required><option disabled value="">选择试卷</option><option v-for="paper in papers" :key="paper">{{ paper }}</option></select>
      </label>
      <button class="btn" type="submit" :disabled="!windowView?.eligible.length">下载考生校样并留领取回执</button>
      <p aria-live="polite">{{ windowView?.eligible.length ?? 0 }} 题可签发</p>
    </form>

    <div v-if="windowView" class="cross-module-panel">
      <div class="panel-header"><h3>印务窗口：交件权限核对</h3></div>
      <div class="panel-body">
        <div class="table-scroll"><table class="data-table">
          <thead><tr><th>题号</th><th>来源</th><th>用途</th><th>交件结论</th><th>说明</th></tr></thead>
          <tbody>
            <tr v-for="line in windowView.lines" :key="line.proof.id">
              <td>{{ line.proof.number }}</td>
              <td>{{ line.proof.source === 'legacy' ? '旧台迁移' : '新版登记' }}</td>
              <td>{{ line.proof.audience }}</td>
              <td>{{ line.eligible ? line.bucket : '待决定新版出件' }}</td>
              <td>{{ line.reason }}</td>
            </tr>
          </tbody>
        </table></div>
      </div>
    </div>

    <div class="cross-module-panel">
      <div class="panel-header"><h3>新版领取回执（考务核查印次）</h3></div>
      <div class="panel-body">
        <div class="table-scroll"><table class="data-table">
          <thead><tr><th>印次</th><th>试卷号</th><th>题号</th><th>领取时间</th><th>文件指纹</th></tr></thead>
          <tbody>
            <tr v-for="pickup in pickups" :key="pickup.id">
              <td>{{ pickup.issue }}</td><td>{{ pickup.paper }}</td><td>{{ pickup.numbers.join('、') }}</td>
              <td>{{ pickup.pickedAt }}</td><td><code>{{ pickup.documentChecksum }}</code></td>
            </tr>
            <tr v-if="!pickups.length"><td colspan="5" class="empty-state">暂无领取回执</td></tr>
          </tbody>
        </table></div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { proofHTML } from '@/proof/content'
import {
  confirmFirstEdition,
  listPickups,
  listProofs,
  markProof,
  registerProof,
} from '@/proof/records'
import type { ProofInput, ProofStatus } from '@/proof/records'
import { downloadPrintDocument } from '@/proof/printing'
import { buildPrintWindow } from '@/proof/printing'
import { hasMigrated, previewMigration, runMigration } from '@/proof/migration'
import { listLegacyProofs } from '@/proof/legacy-records'

const draft = reactive<ProofInput>({ paper: '', number: '', body: '', audience: '考生', note: '' })
const proofs = ref(listProofs())
const legacyProofs = ref(listLegacyProofs())
const pickups = ref(listPickups())
const message = ref('')
const issuePaper = ref('')
const migrationOperator = ref('')
const migrated = ref(hasMigrated())
const migrationPreview = computed(() => previewMigration())
const papers = computed(() => Array.from(new Set(proofs.value.map((proof) => proof.paper))))
const windowView = computed(() => (issuePaper.value ? buildPrintWindow(proofs.value, issuePaper.value) : null))

function refresh(): void {
  proofs.value = listProofs()
  legacyProofs.value = listLegacyProofs()
  pickups.value = listPickups()
  migrated.value = hasMigrated()
}

function register(): void {
  try {
    const proof = registerProof(draft)
    refresh()
    issuePaper.value = proof.paper
    draft.number = ''
    draft.body = ''
    draft.note = ''
    message.value = '校样已登记'
  } catch (error) {
    message.value = error instanceof Error ? error.message : String(error)
  }
}

function decide(id: string, status: Exclude<ProofStatus, '待校'>): void {
  markProof(id, status)
  refresh()
  message.value = `校样已${status}`
}

function confirm(id: string): void {
  try {
    confirmFirstEdition(id)
    refresh()
    message.value = '已办理新版首次确认'
  } catch (error) {
    message.value = error instanceof Error ? error.message : String(error)
  }
}

function migrate(): void {
  try {
    const result = runMigration(migrationOperator.value)
    refresh()
    message.value = `迁移完成：${result.migrated} 份迁入，${result.carried} 份可续用旧领件，${result.pending} 份待办，${result.internalOnly} 份内部样张留旧台`
  } catch (error) {
    message.value = error instanceof Error ? error.message : String(error)
  }
}

function issue(): void {
  const latest = listProofs()
  const windowResult = buildPrintWindow(latest, issuePaper.value)
  if (!windowResult.eligible.length) {
    refresh()
    message.value = '当前试卷没有可签发考生校样'
    return
  }
  downloadPrintDocument(latest, issuePaper.value)
  refresh()
  message.value = '已下载考生校样并留存领取回执'
}
</script>
