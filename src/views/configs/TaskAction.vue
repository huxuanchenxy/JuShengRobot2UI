<script setup>
/**
 * 采集动作管理页（t_renwudongzuonew）。
 * 采集动作模版 / 操作物体 / 操作目标 三个下拉均来自数据字典 t_shujuzidian 对应类型。
 * 采集动作模版中文名是含 {A} / {B} 占位符的模板：
 *   {A} -> 操作物体选中值，{B} -> 操作目标选中值。
 * 含 {A} 才显示操作物体下拉，含 {B} 才显示操作目标下拉。
 * 操作描述由模板占位符补全后自动生成，用户可在其后追加补充信息。
 */
import { ref, reactive, computed, onMounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useRoute } from 'vue-router'
import taskActionApi from '@/http/taskActionApi'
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
// 字典 code（c_paixuhao / sort_order）-> 显示名；业务字段存的是 c_paixuhao 而非字典 autoId
function labelOf(list, id) {
  if (id === null || id === undefined || id === '') return ''
  const hit = list.find(x => String(x.sort_order) === String(id))
  return hit ? hit.label_zh : ''
}

// ---------- 字典 ----------
const skillDict = ref([])   // 采集动作模版
const objectADict = ref([]) // 操作物体
const objectBDict = ref([]) // 操作目标
async function loadDicts() {
  try {
    const [a, b, c] = await Promise.all([
      dictApi.getList('采集动作'),
      dictApi.getList('操作物体'),
      dictApi.getList('操作目标')
    ])
    if (a?.code === 0) skillDict.value = toArray(a.data)
    if (b?.code === 0) objectADict.value = toArray(b.data)
    if (c?.code === 0) objectBDict.value = toArray(c.data)
  } catch (e) {
    console.error('加载字典失败:', e)
  }
}

// ---------- 列表 / 搜索 / 分页 ----------
const loading = ref(false)
const tableData = ref([])
async function loadList() {
  loading.value = true
  try {
    const res = await taskActionApi.list()
    if (res?.code === 0) tableData.value = toArray(res.data)
    else ElMessage.error(res?.message || '加载采集动作列表失败')
  } catch (e) {
    ElMessage.error('加载采集动作列表失败：' + (e?.message || e))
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
    [row.skillLabel, row.objectaLabel, row.objectbLabel, row.descriptions]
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
const form = reactive({ skill: null, objecta: null, objectb: null, descriptions: '' })

// 采集动作模版与占位符
const template = computed(() => labelOf(skillDict.value, form.skill))
const hasA = computed(() => template.value.includes('{A}'))
const hasB = computed(() => template.value.includes('{B}'))
const objectALabel = computed(() => hasA.value ? labelOf(objectADict.value, form.objecta) : '')
const objectBLabel = computed(() => hasB.value ? labelOf(objectBDict.value, form.objectb) : '')
const autoDesc = computed(() =>
  template.value.replaceAll('{A}', objectALabel.value).replaceAll('{B}', objectBLabel.value)
)

const rules = {
  skill: [{ required: true, message: '请选择采集动作模版', trigger: 'change' }],
  objecta: [{ validator: (rule, value, cb) => hasA.value && !value ? cb(new Error('请选择操作物体')) : cb(), trigger: 'change' }],
  objectb: [{ validator: (rule, value, cb) => hasB.value && !value ? cb(new Error('请选择操作目标')) : cb(), trigger: 'change' }],
  descriptions: [{ required: true, message: '请填写操作描述', trigger: 'blur' }]
}

// 重新生成描述：直接按模板占位符补全后覆盖，清空此前手动补充的内容
function syncDescription() {
  form.descriptions = autoDesc.value
}

function onSkillChange() {
  if (!hasA.value) form.objecta = null
  if (!hasB.value) form.objectb = null
  syncDescription()
}
function onObjectChange() { syncDescription() }

function resetForm() {
  form.skill = null
  form.objecta = null
  form.objectb = null
  form.descriptions = ''
  editingId.value = null
}

function openAdd() {
  resetForm()
  dialogVisible.value = true
}

function openEdit(row) {
  resetForm()
  editingId.value = row.id
  form.skill = row.skill ?? null
  form.objecta = row.objecta ?? null
  form.objectb = row.objectb ?? null
  form.descriptions = row.descriptions || ''
  dialogVisible.value = true
}

async function submit() {
  const valid = await formRef.value.validate().catch(() => false)
  if (!valid) return
  const payload = {
    skill: form.skill,
    objecta: hasA.value ? form.objecta : null,
    objectb: hasB.value ? form.objectb : null,
    descriptions: form.descriptions,
    userId: userId.value || '',
    departmentId: departmentId.value || ''
  }
  if (editingId.value) payload.id = editingId.value
  saving.value = true
  try {
    const res = editingId.value
      ? await taskActionApi.update(payload)
      : await taskActionApi.add(payload)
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
    await ElMessageBox.confirm(`确认删除该采集动作？`, '提示',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' })
  } catch { return }
  try {
    const res = await taskActionApi.remove(row.id)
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

onMounted(() => {
  loadSysInfo(route.query.sessionId)
  loadDicts()
  loadList()
})
</script>

<template>
  <div class="task-action-page">
    <el-card shadow="never">
      <div class="toolbar">
        <div class="toolbar-left">
          <el-input
            v-model="searchKeyword"
            placeholder="搜索采集动作模版 / 物体 / 目标 / 描述"
            clearable
            style="width: 300px"
          />
        </div>
        <div class="toolbar-right">
          <el-button type="primary" @click="openAdd">新增采集动作</el-button>
        </div>
      </div>

      <el-table :data="pagedData" v-loading="loading" border stripe size="small" row-key="id">
        <el-table-column prop="skillLabel" label="采集动作模版" min-width="180" show-overflow-tooltip />
        <el-table-column label="操作物体" min-width="120" show-overflow-tooltip>
          <template #default="{ row }">{{ row.objectaLabel || '—' }}</template>
        </el-table-column>
        <el-table-column label="操作目标" min-width="120" show-overflow-tooltip>
          <template #default="{ row }">{{ row.objectbLabel || '—' }}</template>
        </el-table-column>
        <el-table-column prop="descriptions" label="操作描述" min-width="280" show-overflow-tooltip />
        <el-table-column prop="createdOn" label="创建时间" min-width="165" align="center" />
        <el-table-column label="操作" width="140" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click="openEdit(row)">编辑</el-button>
            <el-button link type="danger" size="small" @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!loading && filteredData.length === 0" description="暂无采集动作数据" />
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
      :title="editingId ? '编辑采集动作' : '新增采集动作'"
      width="640px"
      append-to-body
      destroy-on-close
    >
      <el-form ref="formRef" :model="form" :rules="rules" label-width="110px">
        <el-form-item label="采集动作模版" prop="skill">
          <el-select v-model="form.skill" placeholder="请选择采集动作模版" clearable filterable style="width: 100%" @change="onSkillChange">
            <el-option v-for="d in skillDict" :key="d.sort_order" :label="d.label_zh" :value="d.sort_order" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="hasA" label="操作物体" prop="objecta">
          <el-select v-model="form.objecta" placeholder="请选择操作物体" clearable filterable style="width: 100%" @change="onObjectChange">
            <el-option v-for="d in objectADict" :key="d.sort_order" :label="d.label_zh" :value="d.sort_order" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="hasB" label="操作目标" prop="objectb">
          <el-select v-model="form.objectb" placeholder="请选择操作目标" clearable filterable style="width: 100%" @change="onObjectChange">
            <el-option v-for="d in objectBDict" :key="d.sort_order" :label="d.label_zh" :value="d.sort_order" />
          </el-select>
        </el-form-item>
        <el-form-item label="操作描述" prop="descriptions">
          <el-input
            v-model="form.descriptions"
            type="textarea"
            :rows="4"
            placeholder="根据采集动作模版占位符自动生成，可在末尾追加补充信息"
          />
          <div class="desc-hint">模板占位符 {A}、{B} 将自动替换为所选的操作物体 / 操作目标；生成后可在末尾补充信息，重新选择下拉项会清空已补充的内容。</div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="submit">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.toolbar { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.toolbar-left { display: flex; gap: 8px; }
.pagination-wrap { display: flex; justify-content: flex-end; margin-top: 12px; }
</style>
