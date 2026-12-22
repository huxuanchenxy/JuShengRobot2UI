<script setup>
/**
 * 数据导出页
 *
 * 入参：路由 query.datalistIds，逗号分隔的数据 id（由数据列表页勾选后跳转过来）。
 * 进来就按这些 id 查「相关的导出记录」，包括这批数据各自的单条导出和它们合并后的导出：
 *   GET /other/exports  ->  exports（记录列表） + current（第一个数据的当前导出）
 * 点导出按钮调 POST /task/convert：
 *   - 1 个数据  -> 建一条 convert；若这种格式已导出成功，后端直接回现成链接（exported=true）
 *   - 多个数据  -> 每个建一条 convert 并组一批，全部成功后自动合并成一条 merged 记录
 * 导出是异步任务，页面自动轮询刷新进度，直到没有待处理/处理中的记录为止。
 */
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import exportApi from '@/http/exportApi'
import { baseUrl } from '@/http/baseUrl'

const route = useRoute()

// 路由里带来的数据 id，去重保序
const datalistIds = computed(() => {
  const raw = route.query.datalistIds || route.query.datalistId || ''
  const list = String(raw).split(',').map(s => s.trim()).filter(Boolean)
  return [...new Set(list)]
})

// ---------- 状态 ----------
const loading = ref(false)
const exporting = ref(false)
const exports = ref([])
const current = ref({ lerobot: null, hdf5: null })
const names = ref([])
const taskType = ref(2)
const timer = ref(null)

const STATUS = {
  1: { text: '待处理', type: 'info' },
  2: { text: '处理中', type: 'warning' },
  3: { text: '成功', type: 'success' },
  4: { text: '失败', type: 'danger' },
  5: { text: '取消', type: 'info' }
}
const statusOf = (s) => STATUS[Number(s)] || { text: '未知', type: 'info' }

const KIND_TEXT = { lerobot: 'LeRobot', hdf5: 'HDF5', merged: '合并' }

// 该行第 idx 个源是否已被更新的导出取代（后端按 datalistId 给 sourceVersions）
const isStale = (row, idx) => {
  const id = (row.sourceIds || [])[idx]
  const v = id && (row.sourceVersions || {})[id]
  return !!(v && v.stale)
}
const isMerge = (row) => row.jobType === 'merge'

// 合并记录里有任一源过期，这条合并结果就和新数据对不上了
const isMergedStale = (row) =>
  (row.sourceIds || []).some((_, i) => isStale(row, i))

// 当前格式已有的导出（第一个数据的）
const cur = computed(() => current.value[taskType.value === 2 ? 'lerobot' : 'hdf5'])
const curStatus = computed(() => Number(cur.value?.status || 0))
const busy = computed(() => exports.value.some(e => [1, 2].includes(Number(e.status))))

// 按钮文案跟着「这个数据有没有导出过」走
const buttonText = computed(() => {
  if (exporting.value) return '导出中…'
  if (!cur.value) return '导出'
  if (curStatus.value === 2 || curStatus.value === 1) return '正在导出…'
  return '重新导出'
})
const buttonDisabled = computed(() =>
  exporting.value || !datalistIds.value.length || [1, 2].includes(curStatus.value))

// ---------- 数据加载 ----------
async function load() {
  if (!datalistIds.value.length) return
  loading.value = true
  try {
    const res = await exportApi.getExports(datalistIds.value)
    if (res.code !== 0) throw new Error(res.message || '查询导出记录失败')
    exports.value = res.data.exports || []
    current.value = res.data.current || { lerobot: null, hdf5: null }
    names.value = res.data.names || []
    // 有任务在跑就继续轮询，跑完自动停
    if (busy.value) startTimer()
    else stopTimer()
  } catch (e) {
    ElMessage.error(e.message || String(e))
  } finally {
    loading.value = false
  }
}

function startTimer() {
  if (timer.value) return
  timer.value = setInterval(load, 4000)
}
function stopTimer() {
  if (timer.value) {
    clearInterval(timer.value)
    timer.value = null
  }
}

// ---------- 导出 ----------
async function doExport() {
  if (!datalistIds.value.length) {
    ElMessage.warning('没有勾选数据')
    return
  }
  // 导出的会变成一份新产物，提醒一下这是覆盖式重导
  if (cur.value && curStatus.value === 3) {
    try {
      await ElMessageBox.confirm(
        `「${names.value[0]}」已经导出过，重新导出会再跑一次转换。继续？`,
        '重新导出', { confirmButtonText: '重新导出', cancelButtonText: '取消', type: 'warning' }
      )
    } catch { return }
  }

  exporting.value = true
  try {
    const res = await exportApi.export({
      datalistIds: datalistIds.value,
      taskType: taskType.value,
      reexport: !!cur.value && curStatus.value === 3
    })
    if (res.code !== 0) throw new Error(res.message || '导出失败')
    const d = res.data || {}
    if (d.exported) {
      // 复用已有产物：直接给链接
      ElMessage.success('已有导出结果，可直接下载')
      const url = d.artifact?.url
      if (url) window.open(url, '_blank')
    } else if (d.reexported) {
      ElMessage.success('已重新提交导出')
    } else {
      ElMessage.success(d.batchId
        ? `已提交 ${datalistIds.value.length} 个数据的导出，完成后会自动合并`
        : '已提交导出')
    }
    await load()
  } catch (e) {
    ElMessage.error(e.message || String(e))
  } finally {
    exporting.value = false
  }
}

// 用各源「现在最新」的产物再合并一次：后端按产物去重，得到的是新 jobId 的新记录，
// 旧的那条（用的是旧产物）原样保留，导出页能看出两版都还在。
async function remerge(row) {
  try {
    await ElMessageBox.confirm(
      `「${(row.sourceNames || []).join('、')}」已经重新导出过，按最新产物再合并一次？`,
      '重新合并', { confirmButtonText: '重新合并', cancelButtonText: '取消', type: 'warning' }
    )
  } catch { return }
  try {
    const res = await exportApi.merge(row.sourceIds)
    if (res.code !== 0) throw new Error(res.message || '提交合并失败')
    ElMessage.success('已提交合并')
    await load()
  } catch (e) {
    ElMessage.error(e.message || String(e))
  }
}

function download(row) {
  const url = row.artifact?.url
  if (!url) {
    ElMessage.warning('产物链接不存在或签名失败，可稍后刷新重试')
    return
  }
  window.open(url, '_blank')
}

function fmtTime(v) {
  if (!v) return '-'
  // 后端已统一成 "YYYY-MM-DD HH:MM:SS"；兼容旧的 ISO / RFC822 字符串
  const s = String(v)
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})/)
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]} ${iso[4]}:${iso[5]}:${iso[6]}`
  const d = new Date(s)
  return isNaN(d.getTime()) ? s.slice(0, 19) : d.toLocaleString('zh-CN', { hour12: false })
}

onMounted(load)
onUnmounted(stopTimer)
</script>

<template>
  <div class="export-page">
    <el-card shadow="never">
      <div class="head">
        <div class="head-left">
          <span class="title">导出</span>
          <template v-if="names.length">
            <el-tag v-for="n in names" :key="n" size="small" type="info" class="name-tag">{{ n }}</el-tag>
          </template>
          <span v-else-if="!datalistIds.length" class="hint">没有收到要导出的数据，请从数据列表勾选后进入</span>
        </div>
        <div class="head-right">
          <el-radio-group v-model="taskType" :disabled="exporting">
            <el-radio-button :value="2">LeRobot</el-radio-button>
            <el-radio-button :value="3">HDF5</el-radio-button>
          </el-radio-group>
          <el-button type="primary" :loading="exporting" :disabled="buttonDisabled" @click="doExport">
            {{ buttonText }}
          </el-button>
        </div>
      </div>

      <el-alert
        v-if="cur && curStatus === 4"
        type="error"
        :closable="false"
        class="mb12"
        title="上次导出失败"
        :description="cur.errorMessage || '任务失败，可重新导出'"
      />
      <el-alert
        v-else-if="cur && [1, 2].includes(curStatus)"
        type="info"
        :closable="false"
        class="mb12"
        title="导出进行中"
        description="任务已在后台排队执行，下面列表会自动刷新进度。"
      />

      <el-table
        v-loading="loading"
        :data="exports"
        border
        stripe
        empty-text="还没有导出记录"
        style="width: 100%"
      >
        <el-table-column label="类型" width="110">
          <template #default="{ row }">
            <el-tag :type="row.jobType === 'merge' ? 'warning' : ''" size="small">
              {{ KIND_TEXT[row.jobKind] || row.jobKind || row.jobType }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="数据" min-width="220">
          <template #default="{ row }">
            <template v-for="(name, idx) in row.sourceNames || []" :key="idx">
              <span>{{ name }}</span>
              <el-tooltip
                v-if="isStale(row, idx)"
                content="该数据在此次导出之后又重新导出过，这条结果可能已过期"
                placement="top"
              >
                <el-tag type="danger" size="small" class="ml4">旧的</el-tag>
              </el-tooltip>
              <span v-if="idx < (row.sourceNames || []).length - 1">、</span>
            </template>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="statusOf(row.status).type" size="small">{{ statusOf(row.status).text }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="创建时间" width="180">
          <template #default="{ row }">{{ fmtTime(row.createdOn) }}</template>
        </el-table-column>
        <el-table-column label="失败原因" min-width="200">
          <template #default="{ row }">
            <el-tooltip v-if="row.errorMessage" :content="row.errorMessage" placement="top">
              <span class="err">{{ row.errorMessage }}</span>
            </el-tooltip>
            <span v-else>-</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="140" fixed="right">
          <template #default="{ row }">
            <el-button
              v-if="row.artifact && row.artifact.url"
              link type="primary" size="small" @click="download(row)"
            >下载</el-button>
            <el-button
              v-if="isMerge(row) && isMergedStale(row)"
              link type="warning" size="small" @click="remerge(row)"
            >重新合并</el-button>
            <el-link
              :href="`${baseUrl}/other/joblogs?datalistId=${row.mdDatalistId}`"
              target="_blank" type="info" class="ml8"
            >日志</el-link>
          </template>
        </el-table-column>
      </el-table>
    </el-card>
  </div>
</template>

<style scoped>
.export-page {
  padding: 12px;
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.head-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.title {
  font-size: 16px;
  font-weight: 600;
}
.name-tag {
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.hint {
  color: #909399;
  font-size: 13px;
}
.head-right {
  display: flex;
  align-items: center;
  gap: 12px;
}
.mb12 {
  margin-bottom: 12px;
}
.err {
  color: #f56c6c;
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: bottom;
}
.ml8 {
  margin-left: 8px;
}
</style>
