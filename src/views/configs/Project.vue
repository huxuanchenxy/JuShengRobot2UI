<script setup>
/**
 * 项目列表管理页（t_xiangmuliebiao 主表 + 两张从表）。
 * 表单含项目成员（t_xiangmuchengyuan）与项目采集需求（t_xiangmucaijixuqiu）：
 *   - 项目成员：弹框从 t_user 多选用户，管理员查全部，非管理员按 depId=ownerDepartment 筛选；
 *   - 项目采集需求（一对一引用）：下拉从 t_caijixuqiu 选择（label=采集需求名称，value=主键 GUID），
 *     选择后把其余字段复制到需求表单，随主表一起在「保存」时提交；
 *     表单样式参考 CollectDemand.vue，同样按管理员/部门过滤可选项。
 */
import { ref, reactive, computed, watch, onMounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useRoute } from 'vue-router'
import projectApi from '@/http/projectApi'
import dictApi from '@/http/dictApi'
import { useSysInfo } from '@/utils/useSysInfo'

const route = useRoute()
const { sysInfo, depId, roleNames, roles, userId, departmentId, loadSysInfo } = useSysInfo()

const ADMIN_ROLE_NAMES = ['管理员角色', '系统管理员', '管理员']
const ADMIN_ROLE_ID = '0000023-00000000000000000000000000000001'

function isAdmin() {
  const names = roleNames.value || []
  if (names.some(n => ADMIN_ROLE_NAMES.includes(String(n).trim()))) return true
  return (roles.value || []).some(r =>
    ADMIN_ROLE_ID === String(r?.roleId || r?.id || '').trim()
  )
}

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

// ---------- 选项数据（角色/部门过滤） ----------
const userOptions = ref([])
const demandOptions = ref([])
const taskTypeDict = ref([])

let optionsReqId = 0
let listReqId = 0

async function loadOptions() {
  const admin = isAdmin()
  const dept = depId.value || ''
  // 非管理员且部门尚未就绪时不发空部门请求，等登录信息返回后再加载
  if (!admin && !dept) {
    userOptions.value = []
    demandOptions.value = []
    return
  }
  const params = { isAdmin: admin, ownerDepartment: dept }
  const reqId = ++optionsReqId
  try {
    const [u, d, dict] = await Promise.all([
      projectApi.users(params),
      projectApi.demands(params),
      dictApi.getList('任务类型')
    ])
    if (reqId !== optionsReqId) return
    if (u?.code === 0) userOptions.value = toArray(u.data)
    if (d?.code === 0) demandOptions.value = toArray(d.data)
    if (dict?.code === 0) taskTypeDict.value = toArray(dict.data)
  } catch (e) {
    if (reqId === optionsReqId) console.error('加载项目选项失败:', e)
  }
}

// ---------- 列表 / 搜索 / 分页 ----------
const loading = ref(false)
const tableData = ref([])
async function loadList() {
  const admin = isAdmin()
  const dept = depId.value || ''
  if (!admin && !dept) {
    tableData.value = []
    return
  }
  const reqId = ++listReqId
  loading.value = true
  try {
    const res = await projectApi.list({
      isAdmin: admin,
      ownerDepartment: dept
    })
    // 忽略过期响应，防止空部门的全量请求覆盖带部门过滤的结果
    if (reqId !== listReqId) return
    if (res?.code === 0) tableData.value = toArray(res.data)
    else ElMessage.error(res?.message || '加载项目列表失败')
  } catch (e) {
    if (reqId === listReqId) ElMessage.error('加载项目列表失败：' + (e?.message || e))
  } finally {
    if (reqId === listReqId) loading.value = false
  }
}

const searchKeyword = ref('')
const currentPage = ref(1)
const pageSize = ref(10)
const filteredData = computed(() => {
  const kw = (searchKeyword.value || '').trim().toLowerCase()
  if (!kw) return tableData.value
  return tableData.value.filter(row =>
    [row.name, row.description, row.departmentName]
      .some(v => String(v ?? '').toLowerCase().includes(kw))
  )
})
const pagedData = computed(() => {
  const start = (currentPage.value - 1) * pageSize.value
  return filteredData.value.slice(start, start + pageSize.value)
})

// ---------- 表单（主表 + 从表） ----------
const drawerVisible = ref(false)
const membersExpanded = ref(true)
const demandExpanded = ref(true)
const saving = ref(false)
const editingId = ref(null)
const formRef = ref(null)

function emptyForm() {
  return {
    name: '',
    description: '',
    members: []    // [{ memberId, memberName }]
  }
}
const form = reactive(emptyForm())

const rules = {
  name: [{ required: true, message: '请输入项目名称', trigger: 'blur' }]
}

function resetForm() {
  Object.assign(form, emptyForm())
  editingId.value = null
  resetDemandForm()
  formRef.value?.clearValidate?.()
}

function openAdd() {
  resetForm()
  drawerVisible.value = true
}

function matchDemandOption(row) {
  return demandOptions.value.find(d =>
    String(d.taskType ?? '') === String(row.taskType ?? '') &&
    (d.taskDesc || '') === (row.taskDesc || '') &&
    (d.expectedDate || '') === (row.expectedDate || '') &&
    (d.targetObject || '') === (row.targetObject || '') &&
    (d.successCriteria || '') === (row.successCriteria || '')
  )
}

async function openEdit(row) {
  resetForm()
  try {
    const res = await projectApi.get(row.projectId || row.id)
    if (res?.code !== 0) { ElMessage.error(res?.message || '加载项目详情失败'); return }
    const data = res.data || {}
    editingId.value = data.projectId || row.projectId || row.id
    form.name = data.name || ''
    form.description = data.description || ''
    form.members = toArray(data.members).map(m => ({
      memberId: m.memberId, memberName: m.memberName
    }))
    // 项目采集需求一对一：取第一条回填表单
    const firstDemand = toArray(data.demands)[0]
    if (firstDemand) {
      const src = matchDemandOption(firstDemand)
      Object.assign(demandForm, emptyDemandForm(), firstDemand, {
        _sourceId: src?.id || '',
        _sourceName: src?.name || ''
      })
    }
    drawerVisible.value = true
  } catch (e) {
    ElMessage.error('加载项目详情失败：' + (e?.message || e))
  }
}

async function submit() {
  const valid = await formRef.value?.validate?.().catch(() => false)
  if (!valid) return
  const hasDemand = Boolean(demandForm._sourceId) ||
    DEMAND_COPY_FIELDS.some(k => demandForm[k] !== null && demandForm[k] !== undefined && demandForm[k] !== '')
  const payload = {
    ...form,
    demands: hasDemand
      ? [Object.fromEntries(DEMAND_COPY_FIELDS.map(k => [k, demandForm[k]]))]
      : [],
    userId: userId.value || '',
    departmentId: departmentId.value || ''
  }
  if (editingId.value) payload.id = editingId.value
  saving.value = true
  try {
    const res = editingId.value
      ? await projectApi.update(payload)
      : await projectApi.add(payload)
    if (res?.code === 0) {
      ElMessage.success(editingId.value ? '修改成功' : '新增成功')
      drawerVisible.value = false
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
    await ElMessageBox.confirm(`确认删除项目「${row.name || ''}」？`, '提示',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' })
  } catch { return }
  try {
    const res = await projectApi.remove(row.projectId || row.id)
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

// ---------- 项目成员：弹框多选用户 ----------
const userPickerVisible = ref(false)
const userKeyword = ref('')
const userTableRef = ref(null)
const pickedUserIds = ref([])
const restoringSelection = ref(false)

const filteredUsers = computed(() => {
  const kw = (userKeyword.value || '').trim().toLowerCase()
  if (!kw) return userOptions.value
  return userOptions.value.filter(u =>
    [u.userName, u.loginName, u.departmentName, u.jobTitleLabel, u.ownerDepartment]
      .some(v => String(v ?? '').toLowerCase().includes(kw))
  )
})

function openUserPicker() {
  userKeyword.value = ''
  pickedUserIds.value = form.members.map(m => m.memberId)
  userPickerVisible.value = true
}

function onUserDialogOpened() {
  // 回填勾选期间屏蔽 selection-change，避免 toggleRowSelection 反向覆盖 pickedUserIds
  restoringSelection.value = true
  setTimeout(() => {
    const table = userTableRef.value
    if (table) {
      table.clearSelection()
      const wanted = new Set(pickedUserIds.value)
      userOptions.value.forEach(u => {
        if (wanted.has(u.userId)) table.toggleRowSelection(u, true)
      })
      pickedUserIds.value = table.getSelectionRows().map(r => r.userId)
    }
    restoringSelection.value = false
  }, 0)
}

function onUserSelectionChange(rows) {
  if (restoringSelection.value) return
  pickedUserIds.value = rows.map(r => r.userId)
}

function confirmUserPicker() {
  const ids = new Set(pickedUserIds.value)
  form.members = userOptions.value
    .filter(u => ids.has(u.userId))
    .map(u => ({ memberId: u.userId, memberName: u.userName }))
  userPickerVisible.value = false
}

function removeMember(member) {
  form.members = form.members.filter(m => m.memberId !== member.memberId)
}

// ---------- 项目采集需求：从 t_caijixuqiu 选择并复制字段 ----------
function emptyDemandForm() {
  return {
    _sourceId: '',
    _sourceName: '',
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
const demandForm = reactive(emptyDemandForm())

function resetDemandForm() {
  Object.assign(demandForm, emptyDemandForm())
}

const DEMAND_COPY_FIELDS = [
  'taskType', 'taskDesc', 'expectedDate', 'targetObject', 'targetLocation',
  'initialState', 'successCriteria', 'lighting', 'background',
  'dataDuration', 'avgEpisodeDuration', 'collectProcess', 'collectorCount'
]

function onDemandSelect(id) {
  const src = demandOptions.value.find(d => d.id === id)
  if (!src) { resetDemandForm(); return }
  demandForm._sourceId = src.id
  demandForm._sourceName = src.name
  for (const key of DEMAND_COPY_FIELDS) {
    demandForm[key] = src[key] ?? (key === 'background' ? null : (typeof demandForm[key] === 'string' ? '' : null))
  }
}

// 登录信息（部门/角色）异步就绪后，同步刷新选项与项目列表
watch([depId, roleNames, roles], () => {
  loadOptions()
  loadList()
}, { immediate: true })

onMounted(() => {
  loadSysInfo(route.query.sessionId)
})
</script>

<template>
  <div class="project-page">
    <el-card shadow="never">
      <div class="toolbar">
        <div class="toolbar-left">
          <el-input
            v-model="searchKeyword"
            placeholder="搜索项目名称 / 项目描述 / 所属部门"
            clearable
            style="width: 320px"
          />
        </div>
        <div class="toolbar-right">
          <el-button type="primary" @click="openAdd">新增项目</el-button>
        </div>
      </div>

      <el-table :data="pagedData" v-loading="loading" border stripe size="small" row-key="id">
        <el-table-column prop="name" label="项目名称" min-width="170" show-overflow-tooltip />
        <el-table-column prop="description" label="项目描述" min-width="200" show-overflow-tooltip />
        <el-table-column label="所属部门" min-width="160" show-overflow-tooltip>
          <template #default="{ row }">{{ row.departmentName || '—' }}</template>
        </el-table-column>
        <el-table-column prop="memberCount" label="项目成员数" width="110" align="center" />
        <el-table-column prop="createdOn" label="创建时间" min-width="165" align="center" />
        <el-table-column label="操作" width="140" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click="openEdit(row)">编辑</el-button>
            <el-button link type="danger" size="small" @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!loading && filteredData.length === 0" description="暂无项目数据" />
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

    <!-- 新增 / 编辑项目抽屉 -->
    <el-drawer
      v-model="drawerVisible"
      :title="editingId ? '编辑项目' : '新增项目'"
      direction="rtl"
      size="820px"
      append-to-body
      destroy-on-close
      class="project-drawer"
    >
      <el-form ref="formRef" :model="form" :rules="rules" label-width="130px">
        <div class="form-section">基本信息</div>
        <el-form-item label="项目名称" prop="name">
          <el-input v-model="form.name" placeholder="请输入项目名称" />
        </el-form-item>
        <el-form-item label="项目描述" prop="description">
          <el-input v-model="form.description" placeholder="请输入项目描述" />
        </el-form-item>

        <div class="form-section form-section-toggle" @click="membersExpanded = !membersExpanded">
          <span>项目成员</span>
          <i class="section-arrow" :class="{ collapsed: !membersExpanded }" />
        </div>
        <div v-show="membersExpanded">
          <div class="child-toolbar">
            <el-button size="small" type="primary" plain @click="openUserPicker">选择成员</el-button>
            <span class="child-tip">已选 {{ form.members.length }} 人</span>
          </div>
          <div class="member-tags">
            <el-tag
              v-for="m in form.members"
              :key="m.memberId"
              closable
              disable-transitions
              @close="removeMember(m)"
            >{{ m.memberName || m.memberId }}</el-tag>
            <div v-if="!form.members.length" class="child-empty">暂未选择项目成员</div>
          </div>
        </div>

        <div class="form-section form-section-toggle" @click="demandExpanded = !demandExpanded">
          <span>项目采集需求</span>
          <i class="section-arrow" :class="{ collapsed: !demandExpanded }" />
        </div>
        <div v-show="demandExpanded" class="demand-editor">
          <el-form-item label="选择采集需求">
            <el-select
              v-model="demandForm._sourceId"
              filterable
              clearable
              placeholder="从采集需求中选择（选择后自动填充以下字段）"
              style="width: 100%"
              @change="onDemandSelect"
            >
              <el-option v-for="d in demandOptions" :key="d.id" :label="d.name" :value="d.id" />
            </el-select>
          </el-form-item>

          <div class="demand-subsection">任务</div>
          <el-row :gutter="16">
            <el-col :span="12">
              <el-form-item label="任务类型" prop="taskType">
                <el-select v-model="demandForm.taskType" placeholder="请选择任务类型" clearable filterable style="width: 100%">
                  <el-option v-for="d in taskTypeDict" :key="d.sort_order" :label="d.label_zh" :value="d.sort_order" />
                </el-select>
              </el-form-item>
            </el-col>
            <el-col :span="12">
              <el-form-item label="期望完成时间">
                <el-date-picker v-model="demandForm.expectedDate" type="date" value-format="YYYY-MM-DD"
                  placeholder="选择日期" style="width: 100%" />
              </el-form-item>
            </el-col>
          </el-row>
          <el-form-item label="任务描述">
            <el-input v-model="demandForm.taskDesc" placeholder="请输入任务描述" />
          </el-form-item>
          <el-form-item label="任务目标">
            <el-input v-model="demandForm.successCriteria" placeholder="（成功）结束状态 / 成功标准" />
          </el-form-item>

          <div class="demand-subsection">场景</div>
          <el-row :gutter="16">
            <el-col :span="12">
              <el-form-item label="操作目标">
                <el-input v-model="demandForm.targetObject" placeholder="请输入操作目标" />
              </el-form-item>
            </el-col>
            <el-col :span="12">
              <el-form-item label="目标位置">
                <el-input v-model="demandForm.targetLocation" placeholder="请输入目标位置" />
              </el-form-item>
            </el-col>
          </el-row>
          <el-row :gutter="16">
            <el-col :span="12">
              <el-form-item label="初始状态">
                <el-input v-model="demandForm.initialState" placeholder="请输入初始状态" />
              </el-form-item>
            </el-col>
          </el-row>

          <div class="demand-subsection">环境</div>
          <el-row :gutter="16">
            <el-col :span="12">
              <el-form-item label="光照范围">
                <el-input v-model="demandForm.lighting" placeholder="光照条件" />
              </el-form-item>
            </el-col>
            <el-col :span="12">
              <el-form-item label="遮挡比例">
                <el-input-number v-model="demandForm.background" :min="0" :precision="2" :step="0.1"
                  controls-position="right" placeholder="请输入遮挡比例" style="width: 100%" />
              </el-form-item>
            </el-col>
          </el-row>

          <div class="demand-subsection">数据</div>
          <el-row :gutter="16">
            <el-col :span="12">
              <el-form-item label="数据时长">
                <el-input-number v-model="demandForm.dataDuration" :min="0" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
            <el-col :span="12">
              <el-form-item label="平均单挑时长">
                <el-input-number v-model="demandForm.avgEpisodeDuration" :min="0" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
          </el-row>

          <div class="demand-subsection">采集过程</div>
          <el-form-item label="采集流程">
            <el-input v-model="demandForm.collectProcess" type="textarea" :rows="3"
              placeholder="可填写：操作流程、动作要求、多样性要求" />
          </el-form-item>

          <div class="demand-subsection">采集员数量</div>
          <el-form-item label="采集员数量">
            <el-input-number v-model="demandForm.collectorCount" :min="0" controls-position="right" style="width: 200px" />
          </el-form-item>

        </div>
      </el-form>

      <template #footer>
        <el-button @click="drawerVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="submit">保存</el-button>
      </template>
    </el-drawer>

    <!-- 项目成员：多选 t_user 弹框 -->
    <el-dialog
      v-model="userPickerVisible"
      title="选择项目成员"
      width="760px"
      append-to-body
      destroy-on-close
      @opened="onUserDialogOpened"
    >
      <el-input
        v-model="userKeyword"
        placeholder="搜索姓名 / 登录名 / 部门"
        clearable
        style="width: 300px; margin-bottom: 10px"
      />
      <el-table
        ref="userTableRef"
        :data="filteredUsers"
        border
        size="small"
        height="380"
        row-key="userId"
        @selection-change="onUserSelectionChange"
      >
        <el-table-column type="selection" width="46" align="center" />
        <el-table-column prop="userName" label="姓名" min-width="140" show-overflow-tooltip />
        <el-table-column prop="loginName" label="登录名" min-width="130" show-overflow-tooltip />
        <el-table-column label="职务" width="90" align="center">
          <template #default="{ row }">{{ row.jobTitleLabel || row.jobTitle || '—' }}</template>
        </el-table-column>
        <el-table-column prop="departmentName" label="所属部门" min-width="180" show-overflow-tooltip />
      </el-table>
      <template #footer>
        <el-button @click="userPickerVisible = false">取消</el-button>
        <el-button type="primary" @click="confirmUserPicker">确定（已选 {{ pickedUserIds.length }} 人）</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.toolbar { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.toolbar-left { display: flex; gap: 8px; }
.pagination-wrap { display: flex; justify-content: flex-end; margin-top: 12px; }
</style>

<!-- append-to-body 抽屉/弹窗在 scoped 样式外，用专属 class 限定 -->
<style>
.project-drawer .el-drawer__header {
  margin-bottom: 0;
  padding: 14px 20px 8px;
}
.project-drawer .el-drawer__body {
  padding-top: 8px;
}
.project-drawer .el-form-item {
  margin-bottom: 14px;
}
.project-drawer .form-section {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
  margin: 2px 0 10px;
  padding-left: 8px;
  border-left: 3px solid #409eff;
}
.project-drawer .form-section-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  cursor: pointer;
  user-select: none;
}
.project-drawer .form-section-toggle:hover {
  color: #409eff;
}
.project-drawer .section-arrow {
  width: 7px;
  height: 7px;
  border-right: 1.5px solid #909399;
  border-bottom: 1.5px solid #909399;
  transform: rotate(45deg);
  transition: transform 0.2s;
  margin-right: 6px;
}
.project-drawer .section-arrow.collapsed {
  transform: rotate(-45deg);
}
.project-drawer .child-toolbar { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
.project-drawer .child-tip { font-size: 12px; color: #909399; }
.project-drawer .member-tags { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
.project-drawer .child-empty { font-size: 12px; color: #c0c4cc; }
.project-drawer .demand-editor {
  border: 1px solid #ebeef5;
  border-radius: 4px;
  padding: 12px 14px 4px;
  background: #fafcff;
  margin-bottom: 12px;
}
.project-drawer .demand-subsection {
  font-size: 13px;
  font-weight: 600;
  color: #606266;
  margin: 6px 0 10px;
  padding-left: 6px;
  border-left: 2px solid #79bbff;
}
</style>
