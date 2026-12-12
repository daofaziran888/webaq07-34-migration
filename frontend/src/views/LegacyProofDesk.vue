<template>
  <section class="page">
    <header class="page-head">
      <div>
        <h2>旧校样台（旧工作流）</h2>
        <p class="page-desc">同号题的准印与退回结果同表可见；迁移后旧登记冻结，仅用于复核前次领取与内部核对结论。</p>
      </div>
      <RouterLink class="btn" to="/print-proofs">前往新版印制校样</RouterLink>
    </header>

    <form class="filter-bar" @submit.prevent="register">
      <label class="filter-item">试卷号<input v-model.trim="draft.paper" required></label>
      <label class="filter-item">题号<input v-model.trim="draft.number" required></label>
      <label class="filter-item">用途
        <select v-model="draft.audience"><option>考生</option><option>内部</option></select>
      </label>
      <label class="filter-item">校样正文<textarea v-model="draft.body" required /></label>
      <label class="filter-item">内部备注<input v-model="draft.note"></label>
      <button class="btn primary" type="submit">登记旧校样</button>
    </form>
    <p v-if="message" role="status">{{ message }}</p>

    <div class="table-scroll"><table class="data-table">
      <thead><tr>
        <th>试卷号</th><th>题号</th><th>用途</th><th>校样预览</th><th>内部备注</th><th>旧结论</th>
        <th>接办</th><th>迁移</th><th>办理</th>
      </tr></thead>
      <tbody>
        <tr v-for="proof in proofs" :key="proof.id">
          <td>{{ proof.paper }}</td>
          <td>{{ proof.number }}</td>
          <td>{{ proof.audience }}</td>
          <td><div aria-label="校样预览" v-html="proofHTML(proof.body)" /></td>
          <td>{{ proof.note }}</td>
          <td>{{ proof.status }}</td>
          <td>{{ proof.takeOverAt ? `${proof.takeOverBy}（已接办）` : '待接办' }}</td>
          <td>{{ proof.migrated ? '已迁移冻结' : '未迁移' }}</td>
          <td>
            <div class="row-actions">
              <button type="button" class="btn" :disabled="proof.migrated" @click="decide(proof.id, '准印')">准印</button>
              <button type="button" class="btn" :disabled="proof.migrated" @click="decide(proof.id, '退回')">退回</button>
            </div>
          </td>
        </tr>
        <tr v-if="!proofs.length"><td colspan="9" class="empty-state">暂无旧校样</td></tr>
      </tbody>
    </table></div>

    <form class="filter-bar" @submit.prevent="takeOver">
      <label class="filter-item">接办试卷号<input v-model.trim="takePaper" required></label>
      <label class="filter-item">接办题号<input v-model.trim="takeNumber" required></label>
      <label class="filter-item">经手人<input v-model.trim="takeOperator" required></label>
      <button class="btn primary" type="submit">经手人接办该题</button>
    </form>

    <form class="filter-bar" @submit.prevent="issue">
      <label class="filter-item">旧台签发试卷号
        <select v-model="issuePaper" required>
          <option disabled value="">选择试卷</option>
          <option v-for="paper in papers" :key="paper">{{ paper }}</option>
        </select>
      </label>
      <label class="filter-item">领取经手人<input v-model.trim="issueOperator" required></label>
      <button class="btn" type="submit" :disabled="!legacyPrintable(proofs, issuePaper).length">实际领取（下载并留纸单）</button>
      <p aria-live="polite">{{ legacyPrintable(proofs, issuePaper).length }} 份旧准印可领取</p>
    </form>

    <div class="cross-module-panel">
      <div class="panel-header"><h3>前次领取纸单（复核前次领取结果）</h3></div>
      <div class="panel-body">
        <div class="table-scroll"><table class="data-table">
          <thead><tr><th>印次</th><th>试卷号</th><th>题号</th><th>正文指纹</th><th>领取经手人</th><th>领取时间</th><th>留存 HTML</th></tr></thead>
          <tbody>
            <tr v-for="pickup in pickups" :key="pickup.id">
              <td>{{ pickup.issue }}</td><td>{{ pickup.paper }}</td><td>{{ pickup.number }}</td>
              <td><code>{{ pickup.bodyChecksum }}</code></td><td>{{ pickup.operator }}</td><td>{{ pickup.pickedAt }}</td>
              <td>{{ pickup.documentHTML.length }} 字符（与该次准印正文对应）</td>
            </tr>
            <tr v-if="!pickups.length"><td colspan="7" class="empty-state">暂无领取纸单</td></tr>
          </tbody>
        </table></div>
      </div>
    </div>

    <div v-if="ledger" class="cross-module-panel">
      <div class="panel-header"><h3>迁移台账与内部核对结论（仅旧校样台可见）</h3></div>
      <div class="panel-body">
        <p class="page-desc">迁移经手人：{{ ledger.operator }} ｜ 迁移时间：{{ ledger.migratedAt }}</p>
        <div class="table-scroll"><table class="data-table">
          <thead><tr><th>试卷号</th><th>题号</th><th>用途</th><th>旧结论</th><th>正文指纹</th><th>首个新版印次</th><th>可续用领件</th><th>内部核对结论</th></tr></thead>
          <tbody>
            <tr v-for="item in ledger.items" :key="item.legacyId">
              <td>{{ item.paper }}</td><td>{{ item.number }}</td><td>{{ item.audience }}</td>
              <td>{{ item.legacyStatus }}</td><td><code>{{ item.bodyChecksum }}</code></td>
              <td>{{ item.firstEdition }}</td><td>{{ item.reusablePickup ? '是' : '否' }}</td>
              <td>{{ item.reason }}</td>
            </tr>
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
  listLegacyProofs,
  listLegacyPickups,
  markLegacyProof,
  registerLegacyProof,
  takeOverLegacyGroup,
} from '@/proof/legacy-records'
import type { LegacyProofInput, LegacyStatus } from '@/proof/legacy-records'
import { downloadLegacyDocument, legacyPrintable } from '@/proof/legacy-printing'
import { readMigrationLedger } from '@/proof/migration'

const draft = reactive<LegacyProofInput>({ paper: '', number: '', body: '', audience: '考生', note: '' })
const proofs = ref(listLegacyProofs())
const pickups = ref(listLegacyPickups())
const message = ref('')
const takePaper = ref('')
const takeNumber = ref('')
const takeOperator = ref('')
const issuePaper = ref('')
const issueOperator = ref('')
const ledger = ref(readMigrationLedger())
const papers = computed(() => Array.from(new Set(proofs.value.map((proof) => proof.paper))))

function refresh(): void {
  proofs.value = listLegacyProofs()
  pickups.value = listLegacyPickups()
  ledger.value = readMigrationLedger()
}

function register(): void {
  try {
    const proof = registerLegacyProof(draft)
    refresh()
    issuePaper.value = proof.paper
    takePaper.value = proof.paper
    takeNumber.value = proof.number
    draft.number = ''
    draft.body = ''
    draft.note = ''
    message.value = '旧校样已登记'
  } catch (error) {
    message.value = error instanceof Error ? error.message : String(error)
  }
}

function decide(id: string, status: Exclude<LegacyStatus, '待校'>): void {
  try {
    markLegacyProof(id, status)
    refresh()
    message.value = `旧校样已${status}`
  } catch (error) {
    message.value = error instanceof Error ? error.message : String(error)
  }
}

function takeOver(): void {
  try {
    const count = takeOverLegacyGroup(takePaper.value, takeNumber.value, takeOperator.value)
    refresh()
    message.value = `经手人已接办 ${count} 份旧登记`
  } catch (error) {
    message.value = error instanceof Error ? error.message : String(error)
  }
}

function issue(): void {
  try {
    const issue = downloadLegacyDocument(listLegacyProofs(), issuePaper.value, issueOperator.value)
    refresh()
    message.value = `已按旧流程实际领取，印次 ${issue}`
  } catch (error) {
    message.value = error instanceof Error ? error.message : String(error)
  }
}
</script>
