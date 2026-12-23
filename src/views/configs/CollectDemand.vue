<script setup>
/**
 * 采集需求管理页（t_caijixuqiu）。
 * 表单按需求脑图分组：任务 / 场景 / 环境 / 数据 / 采集过程 / 采集员数量。
 * 任务类型下拉来自数据字典 t_shujuzidian（类型=任务类型），
 * 表单存字典 c_paixuhao（sort_order），列表显示字典名称。
 */
import { ref, reactive, computed, onMounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useRoute } from 'vue-router'
import collectDemandApi from '@/http/collectDemandApi'
import dictApi from '@/http/dictApi'
import { useSysInfo } from '@/utils/useSysInfo'

const route = useRoute()
const { userId, departmentId, loadSysInfo } = useSysInfo()

function toArray(data) {
  if (Array.isArray(data)) return data
  if (typeof data === 'string') {
    try {
      const p = JSON.parse(data)
      return Array.isArray(p) ? p : []
    } catch { return [] }
  }
  return []
}

// ---------- 字典 ----------
const taskTypeDict = ref([])
async function loadDicts() {
  try {
    const res = await dictApi.getList('任务类型')
    if (res?.code === 0) taskTypeDict.value = toArray(res.data)
  } catch (e) {
    console.error('加载任务类型字典失败:', e)
  }
}

// ---------- 列表 / 搜索 / 分页 ----------
const loading = ref(false)
const tableData = ref([])
async function loadList() {
  loading.value = true
  try {
    const res = await collectDemandApi.list()
    if (res?.code === 0) tableData.value = toArray(res.data)
    else ElMessage.error(res?.message || '加载采集需求列表失败')
  } catch (e) {
    ElMessage.error('加载采集需求列表失败：' + (e?.message || e))
  } finally {
    loading.value = false
  }
}

const searchKeyword = ref('')
const currentPage = ref(1)
const pageSize = ref(10)
const filteredData = computed(() => {
  const kw = (searchKeyword.value || '').trim().toLowerCase()
  if (!kw) return tableData.value
  return tableData.value.filter(row =>
    [row.name, row.taskTypeLabel, row.taskDesc, row.targetObject, row.targetLocation]
      .some(v => String(v ?? '').toLowerCase().includes(kw))
  )
})
const pagedData = computed(() => {
  const start = (currentPage.value - 1) * pageSize.value
  return filteredData.value.slice(start, start + pageSize.value)
})

// ---------- 表单 ----------
const dialogVisible = ref(false)
const saving = ref(false)
const editingId = ref(null)
const formRef = ref(null)

function emptyForm() {
  return {
    name: '',
    taskType: null,
    taskDesc: '',
    expectedDate: '',
    targetObject: '',
    targetLocation: '',
    initialState: '',
    successCriteria: '',
    lighting: '',
    background: null,
    dataDuration: null,
    avgEpisodeDuration: null,
    collectProcess: '',
    collectorCount: null
  }
}
const form = reactive(emptyForm())

const rules = {
  name: [{ required: true, message: '请输入采集需求名称', trigger: 'blur' }],
  taskType: [{ required: true, message: '请选择任务类型', trigger: 'change' }]
}

function resetForm() {
  Object.assign(form, emptyForm())
  editingId.value = null
}

function openAdd() {
  resetForm()
  dialogVisible.value = true
}

function openEdit(row) {
  resetForm()
  editingId.value = row.caijixuqiuId || row.id
  const fields = Object.keys(emptyForm())
  for (const key of fields) {
    form[key] = row[key] ?? (typeof form[key] === 'string' ? '' : null)
  }
  dialogVisible.value = true
}

async function submit() {
  const valid = await formRef.value.validate().catch(() => false)
  if (!valid) return
  const payload = {
    ...form,
    userId: userId.value || '',
    departmentId: departmentId.value || ''
  }
  if (editingId.value) payload.id = editingId.value
  saving.value = true
  try {
    const res = editingId.value
      ? await collectDemandApi.update(payload)
      : await collectDemandApi.add(payload)
    if (res?.code === 0) {
      ElMessage.success(editingId.value ? '修改成功' : '新增成功')
      dialogVisible.value = false
      await loadList()
    } else {
      ElMessage.error(res?.message || '保存失败')
    }
  } catch (e) {
    ElMessage.error('保存失败：' + (e?.message || e))
  } finally {
    saving.value = false
  }
}

async function remove(row) {
  try {
    await ElMessageBox.confirm(`确认删除采集需求「${row.name || ''}」？`, '提示',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' })
  } catch { return }
  try {
    const res = await collectDemandApi.remove(row.caijixuqiuId || row.id)
    if (res?.code === 0) {
      ElMessage.success('删除成功')
      loadList()
    } else {
      ElMessage.error(res?.message || '删除失败')
    }
  } catch (e) {
    ElMessage.error('删除失败：' + (e?.message || e))
  }
}

// ---------- 导出 JSON / 导入 JSON ----------
const selectedRows = ref([])
function onSelectionChange(rows) { selectedRows.value = rows || [] }
function selectedIds() { return selectedRows.value.map(r => r.id).filter(Boolean) }

async function exportJson() {
  const ids = selectedIds()
  if (!ids.length) { ElMessage.warning('请先选择要导出的采集需求'); return }
  try {
    const res = await collectDemandApi.exportData(ids)
    if (res?.code !== 0) { ElMessage.error(res?.message || '导出失败'); return }
    const text = JSON.stringify(res.data, null, 2)
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    a.download = `collect_demands_${ts}.json`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    const count = (res.data?.demands || []).length
    ElMessage.success(`已导出 ${count} 条`)
  } catch (e) {
    ElMessage.error('导出失败：' + (e?.message || e))
  }
}

const importVisible = ref(false)
const importFileList = ref([])
const importJsonText = ref('')
const importLoading = ref(false)

function openImport() {
  importFileList.value = []
  importJsonText.value = ''
  importVisible.value = true
}

function onImportFileChange(file, fileList) {
  importFileList.value = fileList.slice(-1)
  const raw = file.raw || file
  const fileName = (file.name || (raw && raw.name) || '').toLowerCase()
  if (!fileName.endsWith('.json')) {
    ElMessage.error('请选择 .json 文件')
    importFileList.value = []
    importJsonText.value = ''
    return
  }
  if (raw && raw.size > 10 * 1024 * 1024) {
    ElMessage.error('JSON 文件不能超过 10MB')
    importFileList.value = []
    importJsonText.value = ''
    return
  }
  const reader = new FileReader()
  reader.onload = () => {
    const text = String(reader.result || '')
    try {
      const obj = JSON.parse(text)
      const demands = Array.isArray(obj) ? obj : (obj?.demands ?? obj?.['采集需求'])
      if (!Array.isArray(demands) || demands.length === 0) {
        throw new Error('缺少 demands 数组或数组为空')
      }
      importJsonText.value = text
    } catch (e) {
      ElMessage.error('JSON 文件校验失败：' + (e?.message || e))
      importFileList.value = []
      importJsonText.value = ''
    }
  }
  reader.onerror = () => {
    ElMessage.error('读取 JSON 文件失败')
    importFileList.value = []
    importJsonText.value = ''
  }
  reader.readAsText(raw, 'utf-8')
}

function onImportFileRemove() { importJsonText.value = '' }
function onImportExceed() { ElMessage.warning('只能选择一个 JSON 文件，请先移除已选文件') }

async function submitImport() {
  if (!importJsonText.value) { ElMessage.warning('请先选择要导入的 JSON 文件'); return }
  importLoading.value = true
  try {
    const res = await collectDemandApi.importData({
      json: importJsonText.value,
      userId: userId.value || '',
      departmentId: departmentId.value || ''
    })
    if (res?.code === 0) {
      ElMessage.success(res.message || '导入成功')
      importVisible.value = false
      await loadList()
    } else {
      ElMessage.error(res?.message || '导入失败')
    }
  } catch (e) {
    ElMessage.error('导入失败：' + (e?.message || e))
  } finally {
    importLoading.value = false
  }
}

onMounted(() => {
  loadSysInfo(route.query.sessionId)
  loadDicts()
  loadList()
})
</script>

<template>
  <div class="collect-demand-page">
    <el-card shadow="never">
      <div class="toolbar">
        <div class="toolbar-left">
          <el-input
            v-model="searchKeyword"
            placeholder="搜索需求名称 / 任务类型 / 任务描述 / 操作目标"
            clearable
            style="width: 320px"
          />
        </div>
        <div class="toolbar-right">
          <el-button @click="exportJson">导出</el-button>
          <el-button @click="openImport">导入</el-button>
          <el-button type="primary" @click="openAdd">新增采集需求</el-button>
        </div>
      </div>

      <el-table :data="pagedData" v-loading="loading" border stripe size="small" row-key="id" @selection-change="onSelectionChange">
        <el-table-column type="selection" width="46" align="center" />
        <el-table-column prop="name" label="采集需求名称" min-width="150" show-overflow-tooltip />
        <el-table-column prop="taskTypeLabel" label="任务类型" min-width="130" show-overflow-tooltip>
          <template #default="{ row }">{{ row.taskTypeLabel || '—' }}</template>
        </el-table-column>
        <el-table-column prop="taskDesc" label="任务描述" min-width="180" show-overflow-tooltip />
        <el-table-column prop="expectedDate" label="期望完成时间" min-width="130" align="center" />
        <el-table-column prop="targetObject" label="操作目标" min-width="110" show-overflow-tooltip />
        <el-table-column prop="targetLocation" label="目标位置" min-width="110" show-overflow-tooltip />
        <el-table-column prop="collectorCount" label="采集员数量" width="110" align="center" />
        <el-table-column prop="createdOn" label="创建时间" min-width="165" align="center" />
        <el-table-column label="操作" width="140" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click="openEdit(row)">编辑</el-button>
            <el-button link type="danger" size="small" @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!loading && filteredData.length === 0" description="暂无采集需求数据" />
      <div class="pagination-wrap">
        <el-pagination
          background
          layout="total, sizes, prev, pager, next, jumper"
          :total="filteredData.length"
          :current-page="currentPage"
          :page-size="pageSize"
          :page-sizes="[10, 20, 50, 100]"
          @current-change="currentPage = $event"
          @size-change="size => { pageSize = size; currentPage = 1 }"
        />
      </div>
    </el-card>

    <!-- 新增 / 编辑弹窗 -->
    <el-dialog
      v-model="dialogVisible"
      :title="editingId ? '编辑采集需求' : '新增采集需求'"
      class="collect-demand-dialog"
      width="820px"
      append-to-body
      destroy-on-close
    >
      <el-form ref="formRef" :model="form" :rules="rules" label-width="130px">
        <div class="form-section">基本信息</div>
        <el-form-item label="采集需求名称" prop="name">
          <el-input v-model="form.name" placeholder="请输入采集需求名称" />
        </el-form-item>

        <div class="form-section">任务</div>
        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item label="任务类型" prop="taskType">
              <el-select v-model="form.taskType" placeholder="请选择任务类型" clearable filterable style="width: 100%">
                <el-option v-for="d in taskTypeDict" :key="d.sort_order" :label="d.label_zh" :value="d.sort_order" />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="期望完成时间" prop="expectedDate">
              <el-date-picker v-model="form.expectedDate" type="date" value-format="YYYY-MM-DD"
                placeholder="选择日期" style="width: 100%" />
            </el-form-item>
          </el-col>
        </el-row>
        <el-form-item label="任务描述" prop="taskDesc">
          <el-input v-model="form.taskDesc" placeholder="请输入任务描述" />
        </el-form-item>
        <el-form-item label="任务目标" prop="successCriteria">
          <el-input v-model="form.successCriteria" placeholder="（成功）结束状态 / 成功标准" />
        </el-form-item>

        <div class="form-section">场景</div>
        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item label="操作目标" prop="targetObject">
              <el-input v-model="form.targetObject" placeholder="请输入操作目标" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="目标位置" prop="targetLocation">
              <el-input v-model="form.targetLocation" placeholder="请输入目标位置" />
            </el-form-item>
          </el-col>
        </el-row>
        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item label="初始状态" prop="initialState">
              <el-input v-model="form.initialState" placeholder="请输入初始状态" />
            </el-form-item>
          </el-col>
        </el-row>

        <div class="form-section">环境</div>
        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item label="光照范围" prop="lighting">
              <el-input v-model="form.lighting" placeholder="光照条件" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="遮挡比例" prop="background">
              <el-input-number v-model="form.background" :min="0" :precision="2" :step="0.1"
                controls-position="right" placeholder="请输入遮挡比例" style="width: 100%" />
            </el-form-item>
          </el-col>
        </el-row>

        <div class="form-section">数据</div>
        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item label="数据时长" prop="dataDuration">
              <el-input-number v-model="form.dataDuration" :min="0" controls-position="right" style="width: 100%" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="平均单挑时长" prop="avgEpisodeDuration">
              <el-input-number v-model="form.avgEpisodeDuration" :min="0" controls-position="right" style="width: 100%" />
            </el-form-item>
          </el-col>
        </el-row>

        <div class="form-section">采集过程</div>
        <el-form-item label="采集流程" prop="collectProcess">
          <el-input v-model="form.collectProcess" type="textarea" :rows="4"
            placeholder="可填写：操作流程、动作要求、多样性要求" />
        </el-form-item>

        <div class="form-section">采集员数量</div>
        <el-form-item label="采集员数量" prop="collectorCount">
          <el-input-number v-model="form.collectorCount" :min="0" controls-position="right" style="width: 200px" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="submit">保存</el-button>
      </template>
    </el-dialog>

    <!-- 导入：上传由「导出」生成的 JSON 文件 -->
    <el-dialog
      v-model="importVisible"
      title="导入采集需求（JSON 文件）"
      width="560px"
      append-to-body
      destroy-on-close
    >
      <el-alert
        title="上传由「导出」生成的 .json 文件（属性名为页面中文标签，任务类型用字典中文名，可直接再次导入）；将按导出格式校验字段，名称重复时自动加 _copy 后缀。"
        type="info"
        :closable="false"
        show-icon
        style="margin-bottom: 12px"
      />
      <el-upload
        class="import-uploader"
        drag
        :auto-upload="false"
        :limit="1"
        accept=".json,application/json"
        :file-list="importFileList"
        :on-change="onImportFileChange"
        :on-remove="onImportFileRemove"
        :on-exceed="onImportExceed"
      >
        <svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="12" y1="18" x2="12" y2="12" />
          <polyline points="9 15 12 12 15 15" />
        </svg>
        <div class="el-upload__text">将 JSON 文件拖到此处，或<em>点击选择文件</em></div>
        <template #tip>
          <div class="el-upload__tip">仅支持 .json 文件，字段需与「导出」生成的文件一致</div>
        </template>
      </el-upload>
      <template #footer>
        <el-button @click="importVisible = false">取消</el-button>
        <el-button type="primary" :loading="importLoading" :disabled="!importJsonText" @click="submitImport">导入</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.toolbar { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.toolbar-left { display: flex; gap: 8px; }
.pagination-wrap { display: flex; justify-content: flex-end; margin-top: 12px; }
</style>

<!-- append-to-body 弹窗在 scoped 样式外，用专属 class 限定分组标题样式 -->
<style>
.collect-demand-dialog .form-section {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
  margin: 4px 0 14px;
  padding-left: 8px;
  border-left: 3px solid #409eff;
}
.import-uploader .el-upload { width: 100%; }
.import-uploader .el-upload-dragger { width: 100%; padding: 20px 12px; color: #a8b2c1; }
.import-uploader .el-upload-dragger .el-upload__text em { color: #409eff; font-style: normal; }
.import-uploader .el-upload__tip { margin-top: 8px; }
</style>
