<script setup>
/**
 * 机器人管理页
 * 主表 t_jiqirenguanli（机器人）列表 + Drawer 抽屉表单增删改。
 * Drawer 内以一对多方式维护从表 t_jiqirenstream（导出规则）。
 * 机器人型号、解码类型均来自数据字典 t_shujuzidian（对应类型下拉）。
 * 解码类型为 JointState / JointTrajectory 时动态显示复选框，选中值拼串存入 c_jiemaleixingzhi。
 */
import { ref, reactive, computed, watch, onMounted, onUnmounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useRoute } from 'vue-router'
import robotApi from '@/http/robotApi'
import dictApi from '@/http/dictApi'
import { baseUrl } from '@/http/baseUrl'
import { useSysInfo } from '@/utils/useSysInfo'

const route = useRoute()
const { userId, departmentId, loadSysInfo } = useSysInfo()

// 归一化：后端偶发返回字符串时兼容成数组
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
const modelDict = ref([])   // 机器人型号
const decodeDict = ref([])  // 解码类型
async function loadDicts() {
  try {
    const [m, d] = await Promise.all([
      dictApi.getList('机器人型号'),
      dictApi.getList('解码类型')
    ])
    if (m?.code === 0) modelDict.value = toArray(m.data)
    if (d?.code === 0) decodeDict.value = toArray(d.data)
  } catch (e) {
    console.error('加载字典失败:', e)
  }
}

// ---------- 主表列表 ----------
const loading = ref(false)
const tableData = ref([])
async function loadList() {
  loading.value = true
  try {
    const res = await robotApi.getList()
    if (res?.code === 0) tableData.value = toArray(res.data)
    else ElMessage.error(res?.message || '加载机器人列表失败')
  } catch (e) {
    ElMessage.error('加载机器人列表失败：' + (e?.message || e))
  } finally {
    loading.value = false
  }
}

// ---------- 搜索与分页 ----------
const searchKeyword = ref('')
const filterModelId = ref(null)
const currentPage = ref(1)
const pageSize = ref(10)

// 先按搜索条件过滤，再前端分页
const filteredData = computed(() => {
  const kw = (searchKeyword.value || '').trim().toLowerCase()
  return tableData.value.filter(row => {
    if (filterModelId.value && String(row.modelId) !== String(filterModelId.value)) return false
    if (!kw) return true
    const modelName = labelOf(modelDict.value, row.modelId)
    return [row.name, modelName].some(v => String(v ?? '').toLowerCase().includes(kw))
  })
})
const pagedData = computed(() => {
  const start = (currentPage.value - 1) * pageSize.value
  return filteredData.value.slice(start, start + pageSize.value)
})
// 搜索条件变化回到第一页，避免停留在超出范围的页码
watch([searchKeyword, filterModelId], () => { currentPage.value = 1 })

// ---------- 主表 Drawer ----------
const drawerVisible = ref(false)
const saving = ref(false)
const drawerTitle = computed(() => editingId.value ? '编辑机器人' : '新增机器人')
const editingId = ref(null)
const editingGuanliId = ref('')
const formRef = ref(null)
const form = reactive({
  name: '',
  modelId: null,
  sampleFreq: null,
  imageWidth: null,
  imageHeight: null,
  image: ''
})
// 机器人名称：blur 时查重（主表全局唯一，编辑时排除自身）
const validateRobotName = (rule, value, callback) => {
  const v = (value || '').trim()
  if (!v) return callback() // 非空交给 required 规则处理
  robotApi.checkName({ scope: 'robot', name: v, id: editingId.value || '' })
    .then(res => {
      if (res?.code === 0 && res.data?.exists) callback(new Error('机器人名称已存在，请勿重名'))
      else callback()
    })
    .catch(() => callback()) // 网络异常不阻断，后端 add/update 仍会兜底查重
}
const rules = {
  name: [
    { required: true, message: '请输入机器人名称', trigger: 'blur' },
    { validator: validateRobotName, trigger: 'blur' }
  ]
}

function resetForm() {
  form.name = ''
  form.modelId = null
  form.sampleFreq = null
  form.imageWidth = null
  form.imageHeight = null
  form.image = ''
  editingId.value = null
  editingGuanliId.value = ''
  // 关键：清空上一条机器人残留的导出规则。
  // openAdd 走这里清空后数据流隐藏；openEdit 走这里清空后再 loadStreams 重新加载当前机器人的规则。
  streamList.value = []
}

// ---------- 机器人图片：上传 / 预览 ----------
const imageUploading = ref(false)
// 相对路径 -> 可访问 URL（后端静态路由 /files/ + 相对路径）
function imageUrl(rel) {
  if (!rel) return ''
  if (/^https?:\/\//i.test(rel)) return rel  // 兼容旧数据存了完整 URL 的情况
  return `${baseUrl}/files/${rel}`
}

async function uploadImage(file) {
  if (!file) return
  const isImg = ['image/jpeg', 'image/png', 'image/gif', 'image/bmp', 'image/webp'].includes(file.type)
  if (!isImg) { ElMessage.error('请选择图片文件'); return }
  if (file.size > 10 * 1024 * 1024) { ElMessage.error('图片不能超过 10MB'); return }
  imageUploading.value = true
  try {
    const res = await robotApi.uploadImage(file)
    if (res?.code === 0 && res.data?.relativePath) {
      form.image = res.data.relativePath
      ElMessage.success('图片上传成功')
    } else {
      ElMessage.error(res?.message || '图片上传失败')
    }
  } catch (e) {
    ElMessage.error('图片上传失败：' + (e?.message || e))
  } finally {
    imageUploading.value = false
  }
}

// el-upload 的自定义上传入口：把 file 传给我们的 uploadImage
function httpRequest(options) {
  return uploadImage(options.file)
}

// 大图预览层：任意键 / 点击关闭
const previewVisible = ref(false)
const previewSrc = ref('')
function openPreview(rel) {
  const url = imageUrl(rel)
  if (!url) return
  previewSrc.value = url
  previewVisible.value = true
}
function onPreviewKeydown() {
  if (previewVisible.value) previewVisible.value = false
}
onMounted(() => window.addEventListener('keydown', onPreviewKeydown))
onUnmounted(() => window.removeEventListener('keydown', onPreviewKeydown))

function openAdd() {
  resetForm()
  drawerVisible.value = true
}

function openEdit(row) {
  resetForm()
  editingId.value = row.id
  editingGuanliId.value = row.jiqirenguanliId
  form.name = row.name
  form.modelId = row.modelId ?? null
  form.sampleFreq = row.sampleFreq ?? null
  form.imageWidth = row.imageWidth ?? null
  form.imageHeight = row.imageHeight ?? null
  form.image = row.image || ''
  drawerVisible.value = true
  loadStreams(row.jiqirenguanliId)
}

async function submit() {
  const valid = await formRef.value.validate().catch(() => false)
  if (!valid) return
  const payload = {
    name: form.name,
    modelId: form.modelId,
    sampleFreq: form.sampleFreq,
    imageWidth: form.imageWidth,
    imageHeight: form.imageHeight,
    image: form.image,
    userId: userId.value || '',
    departmentId: departmentId.value || ''
  }
  saving.value = true
  try {
    const res = editingId.value
      ? await robotApi.update({ id: editingId.value, ...payload })
      : await robotApi.add(payload)
    if (res?.code === 0) {
      ElMessage.success(editingId.value ? '修改成功' : '新增成功')
      // 新增后拿到业务 id，保持在抽屉里继续维护从表
      if (!editingId.value && res.data?.jiqirenguanliId) {
        editingId.value = res.data.id
        editingGuanliId.value = res.data.jiqirenguanliId
      }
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
    await ElMessageBox.confirm(
      `确认删除机器人「${row.name}」及其所有导出规则？`, '提示',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
    )
  } catch { return }
  try {
    const res = await robotApi.remove(row.id)
    if (res?.code === 0) {
      ElMessage.success('删除成功')
      if (drawerVisible.value && editingId.value === row.id) drawerVisible.value = false
      loadList()
    } else {
      ElMessage.error(res?.message || '删除失败')
    }
  } catch (e) {
    ElMessage.error('删除失败：' + (e?.message || e))
  }
}

// ---------- 批量：复制 / 导出 / 导入 / 删除 ----------
const selectedRows = ref([])
function onSelectionChange(rows) { selectedRows.value = rows || [] }

function selectedIds() {
  return selectedRows.value.map(r => r.id)
}

async function removeSelected() {
  const ids = selectedIds()
  if (!ids.length) { ElMessage.warning('请先选择要删除的机器人'); return }
  try {
    await ElMessageBox.confirm(
      `确认删除选中的 ${ids.length} 个机器人及其所有导出规则？`, '提示',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
    )
  } catch { return }
  try {
    const res = await robotApi.removeBatch(ids)
    if (res?.code === 0) {
      ElMessage.success(res.message || '删除成功')
      // 若当前编辑的机器人被删除，关闭抽屉
      if (drawerVisible.value && ids.includes(editingId.value)) drawerVisible.value = false
      selectedRows.value = []
      await loadList()
    } else {
      ElMessage.error(res?.message || '删除失败')
    }
  } catch (e) {
    ElMessage.error('删除失败：' + (e?.message || e))
  }
}

async function copySelected() {
  const ids = selectedIds()
  if (!ids.length) { ElMessage.warning('请先选择要复制的机器人'); return }
  try {
    const res = await robotApi.copy({
      ids,
      userId: userId.value || '',
      departmentId: departmentId.value || ''
    })
    if (res?.code === 0) {
      ElMessage.success(res.message || '复制成功')
      await loadList()
    } else {
      ElMessage.error(res?.message || '复制失败')
    }
  } catch (e) {
    ElMessage.error('复制失败：' + (e?.message || e))
  }
}

async function exportSelected() {
  const ids = selectedIds()
  if (!ids.length) { ElMessage.warning('请先选择要导出的机器人'); return }
  try {
    const res = await robotApi.exportData(ids)
    if (res?.code !== 0) { ElMessage.error(res?.message || '导出失败'); return }
    const text = JSON.stringify(res.data, null, 2)
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    a.download = `robots_${ts}.json`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    ElMessage.success(`已导出 ${(res.data?.robots || []).length} 条`)
  } catch (e) {
    ElMessage.error('导出失败：' + (e?.message || e))
  }
}

// ---------- 导入：上传 JSON 文件 ----------
const importVisible = ref(false)
const importFileList = ref([])   // el-upload 展示用（仅保留一个文件）
const importJsonText = ref('')   // 读取到的文件内容，提交时发给后端
const importLoading = ref(false)

function openImport() {
  importFileList.value = []
  importJsonText.value = ''
  importVisible.value = true
}

// 选中文件后：本地读文本并做基础格式校验；字段级严格校验由后端 /robot/import 完成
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
      const robots = Array.isArray(obj) ? obj : obj?.robots
      if (!Array.isArray(robots) || robots.length === 0) {
        throw new Error('缺少 robots 数组或数组为空')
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
    const res = await robotApi.importData({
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

// ---------- 从表（一对多） ----------
const streamLoading = ref(false)
const streamList = ref([])
async function loadStreams(guanliId) {
  if (!guanliId) { streamList.value = []; return }
  streamLoading.value = true
  try {
    const res = await robotApi.getStreams(guanliId)
    if (res?.code === 0) streamList.value = toArray(res.data)
    else ElMessage.error(res?.message || '加载导出规则失败')
  } catch (e) {
    ElMessage.error('加载导出规则失败：' + (e?.message || e))
  } finally {
    streamLoading.value = false
  }
}

// 解码类型对应的复选框选项
const JOINT_STATE_OPTS = ['position', 'velocity', 'effort']
const JOINT_TRAJ_OPTS = ['positions', 'velocities', 'accelerations', 'effort']
const decodeName = computed(() => labelOf(decodeDict.value, streamForm.decodeType))
const checkboxOptions = computed(() => {
  if (decodeName.value === 'JointState') return JOINT_STATE_OPTS
  if (decodeName.value === 'JointTrajectory') return JOINT_TRAJ_OPTS
  return []
})

const streamDialogVisible = ref(false)
const streamDialogTitle = computed(() => editingStreamId.value ? '编辑导出规则' : '新增导出规则')
const editingStreamId = ref(null)
const streamFormRef = ref(null)
const streamForm = reactive({
  name: '',
  feature: '',
  decodeType: null,
  checks: []
})
// topic 名称：blur 时查重（同一机器人下唯一，编辑时排除自身）
const validateTopicName = (rule, value, callback) => {
  const v = (value || '').trim()
  if (!v) return callback()
  robotApi.checkName({
    scope: 'stream',
    name: v,
    id: editingStreamId.value || '',
    guanliId: editingGuanliId.value || ''
  }).then(res => {
    if (res?.code === 0 && res.data?.exists) callback(new Error('该机器人下 topic名称已存在，请勿重名'))
    else callback()
  }).catch(() => callback())
}
const streamRules = {
  name: [
    { required: true, message: '请输入topic名称', trigger: 'blur' },
    { validator: validateTopicName, trigger: 'blur' }
  ]
}
// 切换解码类型时清空复选框：改用下拉的 @change 事件（见模板）。
// 不能用 watch：编辑回填时先设 decodeType 再设 checks，watch 异步回调会在最后把回填的 checks 清空。
function onDecodeTypeChange() {
  streamForm.checks = []
}

function resetStreamForm() {
  streamForm.name = ''
  streamForm.feature = ''
  streamForm.decodeType = null
  streamForm.checks = []
  editingStreamId.value = null
}

function openStreamAdd() {
  if (!editingGuanliId.value) {
    ElMessage.warning('请先保存机器人后再新增导出规则')
    return
  }
  resetStreamForm()
  streamDialogVisible.value = true
}

function openStreamEdit(row) {
  resetStreamForm()
  editingStreamId.value = row.id
  streamForm.name = row.name
  streamForm.feature = row.feature || ''
  streamForm.decodeType = row.decodeType ?? null
  streamForm.checks = (row.decodeValue || '').split(',').filter(Boolean)
  streamDialogVisible.value = true
}

async function submitStream() {
  const valid = await streamFormRef.value.validate().catch(() => false)
  if (!valid) return
  // 仅 JointState / JointTrajectory 保存选中值，其他类型置空
  const decodeValue = checkboxOptions.value.length ? streamForm.checks.join(',') : ''
  const payload = {
    guanliId: editingGuanliId.value,
    name: streamForm.name,
    feature: streamForm.feature,
    decodeType: streamForm.decodeType,
    decodeValue,
    userId: userId.value || ''
  }
  try {
    const res = editingStreamId.value
      ? await robotApi.updateStream({ id: editingStreamId.value, ...payload })
      : await robotApi.addStream(payload)
    if (res?.code === 0) {
      ElMessage.success(editingStreamId.value ? '修改成功' : '新增成功')
      streamDialogVisible.value = false
      loadStreams(editingGuanliId.value)
    } else {
      ElMessage.error(res?.message || '保存失败')
    }
  } catch (e) {
    ElMessage.error('保存失败：' + (e?.message || e))
  }
}

async function removeStream(row) {
  try {
    await ElMessageBox.confirm(`确认删除导出规则「${row.name}」？`, '提示',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' })
  } catch { return }
  try {
    const res = await robotApi.removeStream(row.id)
    if (res?.code === 0) {
      ElMessage.success('删除成功')
      loadStreams(editingGuanliId.value)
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
  <div class="robot-page">
    <el-card shadow="never">
      <!-- 工具栏：搜索条件 + 新增。不再用 card header，消除与表格顶边框重叠的那条线 -->
      <div class="toolbar">
        <div class="toolbar-left">
          <el-input
            v-model="searchKeyword"
            placeholder="搜索机器人名称 / 型号"
            clearable
            style="width: 220px"
          />
          <el-select v-model="filterModelId" placeholder="全部型号" clearable filterable style="width: 160px">
            <el-option v-for="d in modelDict" :key="d.sort_order" :label="d.label_zh" :value="d.sort_order" />
          </el-select>
        </div>
        <div class="toolbar-right">
          <el-button type="danger" plain @click="removeSelected">批量删除</el-button>
          <el-button @click="copySelected">复制</el-button>
          <el-button @click="exportSelected">导出</el-button>
          <el-button @click="openImport">导入</el-button>
          <el-button type="primary" @click="openAdd">新增机器人</el-button>
        </div>
      </div>

      <el-table :data="pagedData" v-loading="loading" border stripe size="small" row-key="id" @selection-change="onSelectionChange">
        <el-table-column type="selection" width="46" align="center" />
        <el-table-column prop="name" label="机器人名称" min-width="160" show-overflow-tooltip />
        <el-table-column label="机器人图片" width="100" align="center">
          <template #default="{ row }">
            <img v-if="row.image" :src="imageUrl(row.image)" class="image-thumb" title="点击预览" @click="openPreview(row.image)" />
            <span v-else class="image-empty">—</span>
          </template>
        </el-table-column>
        <el-table-column label="机器人型号" min-width="140" show-overflow-tooltip>
          <template #default="{ row }">{{ labelOf(modelDict, row.modelId) }}</template>
        </el-table-column>
        <el-table-column prop="sampleFreq" label="采样频率(赫兹)" width="130" align="center" />
        <el-table-column label="图像尺寸(像素)" min-width="150" align="center">
          <template #default="{ row }">{{ row.imageWidth }} × {{ row.imageHeight }}</template>
        </el-table-column>
        <el-table-column prop="createdOn" label="创建时间" min-width="165" align="center" />
        <el-table-column label="操作" width="140" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click="openEdit(row)">编辑</el-button>
            <el-button link type="danger" size="small" @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!loading && filteredData.length === 0" description="暂无机器人数据" />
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

    <!-- 主表 Drawer -->
    <el-drawer class="robot-drawer" v-model="drawerVisible" :title="drawerTitle" size="720px" append-to-body destroy-on-close>
      <el-form ref="formRef" :model="form" :rules="rules" label-width="120px">
        <el-form-item label="机器人图片">
          <el-upload
            :http-request="httpRequest"
            :show-file-list="false"
            accept="image/png,image/jpeg,image/gif,image/bmp,image/webp"
            :disabled="imageUploading"
          >
            <div v-if="form.image" class="image-uploader-box">
              <img :src="imageUrl(form.image)" class="image-uploader-preview" @click.stop="openPreview(form.image)" />
              <span class="image-uploader-mask" @click.stop="openPreview(form.image)">点击预览</span>
            </div>
            <el-button v-else :loading="imageUploading" class="image-uploader-box image-uploader-empty">
              <span class="image-uploader-plus">+</span>
              <span>{{ imageUploading ? '上传中…' : '点击上传' }}</span>
            </el-button>
          </el-upload>
          <el-button v-if="form.image" link type="danger" class="image-remove" @click="form.image = ''">移除图片</el-button>
        </el-form-item>
        <el-form-item label="机器人名称" prop="name">
          <el-input v-model="form.name" placeholder="请输入机器人名称" />
        </el-form-item>
        <el-form-item label="机器人型号">
          <el-select v-model="form.modelId" placeholder="请选择型号" clearable filterable style="width: 100%">
            <el-option v-for="d in modelDict" :key="d.sort_order" :label="d.label_zh" :value="d.sort_order" />
          </el-select>
        </el-form-item>
        <el-form-item label="采样频率(赫兹)">
          <el-input-number v-model="form.sampleFreq" :min="0" controls-position="right" style="width: 100%" />
        </el-form-item>
        <el-form-item label="图像宽(像素)">
          <el-input-number v-model="form.imageWidth" :min="0" controls-position="right" style="width: 100%" />
        </el-form-item>
        <el-form-item label="图像高(像素)">
          <el-input-number v-model="form.imageHeight" :min="0" controls-position="right" style="width: 100%" />
        </el-form-item>
      </el-form>

      <!-- 保存按钮上移：表单下方、导出规则上方 -->
      <div class="drawer-actions">
        <el-button type="primary" :loading="saving" @click="submit">保存</el-button>
      </div>

      <!-- 从表：一对多导出规则。首次新增未保存前隐藏，保存后显示 -->
      <template v-if="editingGuanliId">
        <el-divider content-position="left">导出规则</el-divider>
        <div class="stream-toolbar">
          <el-button type="primary" size="small" @click="openStreamAdd">新增导出规则</el-button>
        </div>
        <el-table :data="streamList" v-loading="streamLoading" border stripe size="small" row-key="id">
          <el-table-column prop="name" label="topic名称" min-width="130" show-overflow-tooltip />
          <el-table-column prop="feature" label="映射为Feature" min-width="120" show-overflow-tooltip />
          <el-table-column label="解码类型" min-width="130" show-overflow-tooltip>
            <template #default="{ row }">{{ labelOf(decodeDict, row.decodeType) }}</template>
          </el-table-column>
          <el-table-column prop="decodeValue" label="导出字段" min-width="160" show-overflow-tooltip />
          <el-table-column label="操作" width="120" fixed="right">
            <template #default="{ row }">
              <el-button link type="primary" size="small" @click="openStreamEdit(row)">编辑</el-button>
              <el-button link type="danger" size="small" @click="removeStream(row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
        <el-empty v-if="!streamLoading && streamList.length === 0" description="暂无导出规则" :image-size="60" />
      </template>

      <template #footer>
        <el-button @click="drawerVisible = false">关闭</el-button>
      </template>
    </el-drawer>

    <!-- 从表编辑弹窗 -->
    <el-dialog v-model="streamDialogVisible" :title="streamDialogTitle" width="560px" append-to-body destroy-on-close>
      <el-form ref="streamFormRef" :model="streamForm" :rules="streamRules" label-width="120px">
        <el-form-item label="topic名称" prop="name">
          <el-input v-model="streamForm.name" placeholder="请输入topic名称" />
        </el-form-item>
        <el-form-item label="映射为Feature">
          <el-input v-model="streamForm.feature" placeholder="请输入Feature" />
        </el-form-item>
        <el-form-item label="解码类型">
          <el-select v-model="streamForm.decodeType" placeholder="请选择解码类型" clearable filterable style="width: 100%" @change="onDecodeTypeChange">
            <el-option v-for="d in decodeDict" :key="d.sort_order" :label="d.label_zh" :value="d.sort_order" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="checkboxOptions.length" label="导出字段">
          <el-checkbox-group v-model="streamForm.checks">
            <el-checkbox v-for="opt in checkboxOptions" :key="opt" :label="opt" :value="opt">{{ opt }}</el-checkbox>
          </el-checkbox-group>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="streamDialogVisible = false">取消</el-button>
        <el-button type="primary" @click="submitStream">确定</el-button>
      </template>
    </el-dialog>

    <!-- 图片大图预览：任意键或点击关闭 -->
    <Teleport to="body">
      <transition name="img-fade">
        <div v-if="previewVisible" class="image-preview-overlay" @click="previewVisible = false">
          <img :src="previewSrc" class="image-preview-img" @click.stop />
          <div class="image-preview-tip">按任意键或点击空白处关闭</div>
        </div>
      </transition>
    </Teleport>

    <!-- 导入：上传由「导出」生成的 JSON 文件 -->
    <el-dialog
      v-model="importVisible"
      title="导入机器人（JSON 文件）"
      width="560px"
      append-to-body
      destroy-on-close
    >
      <el-alert
        title="上传由「导出」生成的 .json 文件（属性名为页面中文标签，可直接再次导入）；将按导出格式校验字段，名称重复时自动加 _copy 后缀。"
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
.robot-page { width: 100%; }
/* 工具栏：无边框，替代原 card header，避免顶部边框与表格边框重叠 */
.toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 10px; }
.toolbar-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.toolbar-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
:deep(.el-card__body) { padding: 10px 12px; }
.pagination-wrap { display: flex; justify-content: flex-end; margin-top: 12px; }
.drawer-actions { display: flex; justify-content: flex-end; padding: 4px 0 12px; }
.stream-toolbar { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
:deep(.el-table th.el-table__cell > .cell) { padding: 2px 12px; }
:deep(.el-table td.el-table__cell > .cell) { padding: 2px 12px; }
.image-thumb { width: 46px; height: 46px; object-fit: cover; border: 1px solid #dcdfe6; border-radius: 4px; cursor: zoom-in; }
.image-empty { color: #c0c4cc; }
</style>

<!-- 抽屉 append-to-body 挂在 body 下，scoped 选择器命中不了；
     用本页专属 .robot-drawer class 精确限定，不影响其他页面。
     图片预览层用 Teleport 挂到 body，同样放这里。 -->
<style>
.robot-drawer .el-drawer__header { margin-bottom: 8px; padding: 10px 20px; }
.robot-drawer .el-drawer__body { padding-top: 4px; }
/* 表单内图片上传框（方形卡片） */
.robot-drawer .image-uploader-box {
  width: 90px; height: 90px; border-radius: 6px; overflow: hidden;
  position: relative; display: inline-flex; align-items: center; justify-content: center;
  border: 1px dashed #c0c4cc; background: #fafcff; cursor: pointer; padding: 0;
  transition: border-color .2s;
}
.robot-drawer .image-uploader-box:hover { border-color: #409eff; }
.robot-drawer .image-uploader-empty {
  flex-direction: column; gap: 4px; color: #8a94a6; font-size: 12px;
}
.robot-drawer .image-uploader-plus { font-size: 26px; line-height: 1; color: #a8b2c1; }
.robot-drawer .image-uploader-preview { width: 100%; height: 100%; object-fit: cover; display: block; }
.robot-drawer .image-uploader-mask {
  position: absolute; inset: 0; background: rgba(0, 0, 0, .45); color: #fff;
  font-size: 12px; display: flex; align-items: center; justify-content: center;
  opacity: 0; transition: opacity .2s;
}
.robot-drawer .image-uploader-box:hover .image-uploader-mask { opacity: 1; }
.robot-drawer .image-remove { margin-left: 12px; vertical-align: top; }
.image-preview-overlay {
  position: fixed; inset: 0; z-index: 3000;
  background: rgba(0, 0, 0, .82);
  display: flex; align-items: center; justify-content: center; flex-direction: column;
  cursor: zoom-out;
}
.image-preview-img {
  max-width: 92vw; max-height: 86vh; object-fit: contain;
  box-shadow: 0 4px 32px rgba(0, 0, 0, .5); cursor: default;
}
.image-preview-tip { color: #fff; font-size: 13px; margin-top: 14px; opacity: .85; }
.img-fade-enter-active, .img-fade-leave-active { transition: opacity .18s; }
.img-fade-enter-from, .img-fade-leave-to { opacity: 0; }
/* 导入弹窗：append-to-body 挂在 body 下，用专属 class 精确限定 */
.import-uploader .el-upload { width: 100%; }
.import-uploader .el-upload-dragger { width: 100%; padding: 20px 12px; color: #a8b2c1; }
.import-uploader .el-upload-dragger .el-upload__text em { color: #409eff; font-style: normal; }
.import-uploader .el-upload__tip { margin-top: 8px; }
</style>
