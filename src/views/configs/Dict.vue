<script setup>
/**
 * 数据字典管理页
 * 按「类型」分组维护字典项，每项含中文名称 + 英文名称。
 * 查重按「类型 + 中文名称」判断，无编码字段。
 * 通过 src/http/dictApi.js 调用后端 /dict 蓝图（CRUD + 逻辑删除）。
 * 列表数据一次性加载，「类型筛选」走后端，「中英文搜索」与「分页」在前端完成。
 */
import { ref, reactive, computed, watch, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import dictApi from '@/http/dictApi'
import { useSysInfo } from '@/utils/useSysInfo'

// 当前登录用户信息（与 About.vue 一致：用 URL 上的 sessionId 获取），
// 新增/编辑时传给后端，用于按明道云规范填 createdBy/ownerUser/ownerDepartment/modifiedBy。
const route = useRoute()
const { userId, departmentId, loadSysInfo } = useSysInfo()

const loading = ref(false)
const tableData = ref([])
const types = ref([])
const filterType = ref('')

// 中英文搜索
const searchKeyword = ref('')
// 前端分页
const currentPage = ref(1)
const pageSize = ref(10)

// 按关键字过滤：中文名 / 英文名 / 类型 任一命中即可（忽略大小写）
// 同时兜底隐藏 is_visible=0 的项（后端已按 c_shifouxianshi=1 过滤，这里防遗漏）
const filteredData = computed(() => {
  const kw = (searchKeyword.value || '').trim().toLowerCase()
  const visible = tableData.value.filter(row => row.is_visible !== 0)
  if (!kw) return visible
  return visible.filter(row =>
    [row.label_zh, row.label_en, row.dict_type]
      .some(v => String(v ?? '').toLowerCase().includes(kw))
  )
})

// 当前页切片
const pagedData = computed(() => {
  const start = (currentPage.value - 1) * pageSize.value
  return filteredData.value.slice(start, start + pageSize.value)
})

// 搜索词变化回到第一页
watch(searchKeyword, () => { currentPage.value = 1 })
// 数据减少（如删除）导致当前页越界时自动回退
watch(filteredData, (list) => {
  const maxPage = Math.max(1, Math.ceil(list.length / pageSize.value))
  if (currentPage.value > maxPage) currentPage.value = maxPage
})

function handleSizeChange(val) {
  pageSize.value = val
  currentPage.value = 1
}

// 新增/编辑弹窗
const dialogVisible = ref(false)
const editingId = ref(null)
const dialogTitle = computed(() => editingId.value ? '编辑字典项' : '新增字典项')
const formRef = ref(null)
const form = reactive({
  dictType: '',
  labelZh: '',
  labelEn: '',
  sortOrder: 0
})
const rules = {
  dictType: [{ required: true, message: '请输入字典类型', trigger: 'blur' }],
  labelZh: [{ required: true, message: '请输入中文名称', trigger: 'blur' }]
}

function resetForm() {
  form.dictType = ''
  form.labelZh = ''
  form.labelEn = ''
  form.sortOrder = 0
  editingId.value = null
}

// 归一化：确保交给表格/下拉的始终是数组，避免后端偶发返回字符串 '[]' 等导致组件报错
function toArray(data) {
  if (Array.isArray(data)) return data
  if (typeof data === 'string') {
    try {
      const parsed = JSON.parse(data)
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }
  return []
}

async function loadTypes() {
  try {
    const res = await dictApi.getTypes()
    if (res?.code === 0) types.value = toArray(res.data)
  } catch (e) {
    console.error('加载字典类型失败:', e)
  }
}

async function loadList() {
  loading.value = true
  try {
    const res = await dictApi.getList(filterType.value || '')
    if (res?.code === 0) {
      tableData.value = toArray(res.data)
      currentPage.value = 1
    } else {
      ElMessage.error(res?.message || '加载字典失败')
    }
  } catch (e) {
    ElMessage.error('加载字典失败：' + (e?.message || e))
  } finally {
    loading.value = false
  }
}

function onFilterChange() {
  loadList()
}

function openAdd() {
  resetForm()
  // 若当前有类型筛选，新增时默认带入该类型
  if (filterType.value) form.dictType = filterType.value
  dialogVisible.value = true
}

function openEdit(row) {
  resetForm()
  editingId.value = row.id
  form.dictType = row.dict_type
  form.labelZh = row.label_zh
  form.labelEn = row.label_en || ''
  form.sortOrder = row.sort_order ?? 0
  dialogVisible.value = true
}

async function submit() {
  const valid = await formRef.value.validate().catch(() => false)
  if (!valid) return
  const payload = {
    dictType: form.dictType,
    labelZh: form.labelZh,
    labelEn: form.labelEn,
    sortOrder: form.sortOrder,
    // 当前登录用户：后端据此写 createdBy/ownerUser/ownerDepartment/modifiedBy
    userId: userId.value || '',
    departmentId: departmentId.value || ''
  }
  try {
    const res = editingId.value
      ? await dictApi.update({ id: editingId.value, ...payload })
      : await dictApi.add(payload)
    if (res?.code === 0) {
      ElMessage.success(editingId.value ? '修改成功' : '新增成功')
      dialogVisible.value = false
      await loadTypes()
      await loadList()
    } else {
      ElMessage.error(res?.message || '保存失败')
    }
  } catch (e) {
    ElMessage.error('保存失败：' + (e?.message || e))
  }
}

async function remove(row) {
  try {
    await ElMessageBox.confirm(
      `确认删除字典项「${row.label_zh}」？`,
      '提示',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
    )
  } catch {
    return
  }
  try {
    const res = await dictApi.remove(row.id)
    if (res?.code === 0) {
      ElMessage.success('删除成功')
      await loadTypes()
      await loadList()
    } else {
      ElMessage.error(res?.message || '删除失败')
    }
  } catch (e) {
    ElMessage.error('删除失败：' + (e?.message || e))
  }
}

onMounted(() => {
  // 与 About.vue 一样：从 URL query 取 sessionId 加载当前用户信息。
  // 不 await：用户信息接口失败/超时也不阻塞列表；后端有默认用户兜底，
  // 且提交时读取的是响应式 userId，届时通常已加载完成。
  loadSysInfo(route.query.sessionId)
  loadTypes()
  loadList()
})
</script>

<template>
  <div class="dict-page">
    <el-card shadow="never">
      <template #header>
        <div class="card-header">
          <div class="header-actions">
            <el-select
              v-model="filterType"
              placeholder="全部类型"
              clearable
              filterable
              allow-create
              style="width: 180px"
              @change="onFilterChange"
            >
              <el-option label="全部" value="" />
              <el-option v-for="t in types" :key="t" :label="t" :value="t" />
            </el-select>
            <el-input
              v-model="searchKeyword"
              placeholder="搜索选项 / 类型"
              clearable
              style="width: 240px"
            />
            <el-button type="primary" @click="openAdd">新增</el-button>
          </div>
        </div>
      </template>

      <el-table
        :data="pagedData"
        v-loading="loading"
        border
        stripe
        size="small"
        row-key="id"
      >
        <el-table-column prop="dict_type" label="类型" min-width="150" show-overflow-tooltip />
        <el-table-column prop="label_zh" label="选项" min-width="150" show-overflow-tooltip />
        <el-table-column label="操作" width="140" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click="openEdit(row)">编辑</el-button>
            <el-button link type="danger" size="small" @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!loading && filteredData.length === 0" description="暂无字典数据" />

      <div class="pagination-bar">
        <el-pagination
          background
          layout="total, sizes, prev, pager, next, jumper"
          :total="filteredData.length"
          :current-page="currentPage"
          :page-size="pageSize"
          :page-sizes="[10, 20, 50, 100]"
          @current-change="currentPage = $event"
          @size-change="handleSizeChange"
        />
      </div>
    </el-card>

    <el-dialog
      v-model="dialogVisible"
      :title="dialogTitle"
      width="460px"
      destroy-on-close
    >
      <el-form ref="formRef" :model="form" :rules="rules" label-width="100px">
        <el-form-item label="字典类型" prop="dictType">
          <el-select
            v-model="form.dictType"
            placeholder="选择或输入类型"
            filterable
            allow-create
            default-first-option
            style="width: 100%"
          >
            <el-option v-for="t in types" :key="t" :label="t" :value="t" />
          </el-select>
        </el-form-item>
        <el-form-item label="选项" prop="labelZh">
          <el-input v-model="form.labelZh" placeholder="请输入选项" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" @click="submit">确定</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.dict-page {
  width: 100%;
}
/* 去掉标题后让操作区占满整行 */
.card-header {
  display: flex;
  align-items: center;
  justify-content: flex-end;
}
.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
/* 压缩卡片头部与内容区的上下留白 */
:deep(.el-card__header) {
  padding: 8px 12px;
}
:deep(.el-card__body) {
  padding: 8px 12px;
}
/* 压缩表格行高，保留左右内边距避免文字贴边 */
:deep(.el-table th.el-table__cell > .cell) {
  line-height: 24px;
  padding: 2px 12px;
}
:deep(.el-table td.el-table__cell > .cell) {
  line-height: 24px;
  padding: 2px 12px;
}
.pagination-bar {
  display: flex;
  justify-content: flex-end;
  margin-top: 8px;
}
</style>
