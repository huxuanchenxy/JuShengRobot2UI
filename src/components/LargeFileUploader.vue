<script setup>
/**
 * 大文件上传组件（分片直传 MinIO）
 *
 * 控件：Uppy 6（@uppy/core + @uppy/dashboard + @uppy/aws-s3）
 *   - Dashboard 自带：拖拽/选择、总进度+单文件进度、暂停/继续/取消、失败重试
 *   - AwsS3 的 signRequest 模式：浏览器把每个分片直接 PUT 到 MinIO 兼容接口，
 *     签名由后端提供，MinIO 密钥始终留在服务端，不下发到前端
 *
 * 链路：浏览器 -> <baseUrl><uploadApi>/presign（拿预签名 URL，默认 /other）
 *            -> <baseUrl><uploadApi>/s3/<bucket>/<key>?签名（Flask 后端流式透传到 MinIO）
 * baseUrl（如 http://localhost:5000）为直连 Flask 后端基址（需后端开 CORS）；
 * MinIO 侧无需配 CORS，2G+ 文件不整文件入内存。
 *
 * 说明：本组件由 biaozhu 项目 LargeFileUploader.vue 迁移而来，已去除 TS 类型标注以适配当前 JS 工程；
 * 配置项由原 .env 改为统一读取 public/appconfig.js 的 staticConfig。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import Uppy from '@uppy/core'
import Dashboard from '@uppy/dashboard'
import AwsS3 from '@uppy/aws-s3'

import '@uppy/core/css/style.min.css'
import '@uppy/dashboard/css/style.min.css'

// 由父组件（Upload.vue）通过 useSysInfo 获取的当前用户/部门信息
const props = defineProps({
  ownerDepartment: { type: [String, Number], default: '' }, // 查重/入库的部门ID（depId）
  ownerUser: { type: [String, Number], default: '' }, // 上传人 userId
  userName: { type: String, default: '' },
  loginName: { type: String, default: '' },
})

// 配置统一来自 public/appconfig.js（index.html 同步加载的全局 staticConfig）
const appConfig = typeof staticConfig !== 'undefined' ? staticConfig : {}
// 后端基址统一复用 appconfig.js 的 baseUrl，拼到所有上传请求前
const UPLOAD_ORIGIN = (appConfig.baseUrl || '').replace(/\/$/, '')
const UPLOAD_API = `${UPLOAD_ORIGIN}${(appConfig.uploadApi || '/other').replace(/\/$/, '')}`
// 上传落地桶名：从后端预签名 URL 解析，前端零配置（桶名以 [UPLOAD_MINIO] 为唯一来源）
let uploadBucket = ''
// S3/MinIO 要求单分片 >= 5MiB、最多 10000 片；2G 文件按 64MiB 约 32 片
const CHUNK_MB = Math.max(5, Number(appConfig.uploadChunkSizeMb) || 64)
// 超过 100MiB 才走分片；小文件单次 PUT 更省请求开销
const MULTIPART_THRESHOLD = 100 * 1024 * 1024

/**
 * Uppy 6 完整中文文案。
 * 覆盖 Dashboard 与 Core 的用户可见字符串；复数键用 { 0: 单数, 1: 复数 }。
 * 注意占位符必须用 Uppy 6 的 %{browseFiles}（旧版 %{browse} 会被忽略导致仍显示英文）。
 */
const UPLOCALE = {
  strings: {
    // ---- Dashboard：拖拽/按钮/文件操作 ----
    dropPasteFiles: '拖拽文件到这里，或 %{browseFiles}',
    dropPasteFolders: '拖拽文件夹到这里，或 %{browseFolders}',
    dropPasteBoth: '拖拽文件到这里，%{browseFiles} 或 %{browseFolders}',
    dropPasteImportFiles: '拖拽文件到这里，%{browseFiles} 或导入自：',
    dropHint: '把文件放到这里',
    browse: '选择文件',
    browseFiles: '选择文件',
    browseFolders: '选择文件夹',
    addMoreFiles: '添加更多文件',
    addingMoreFiles: '正在添加更多文件',
    addMore: '继续添加',
    myDevice: '本地设备',
    importFiles: '从以下位置导入文件：',
    importFrom: '从 %{name} 导入',
    back: '返回',
    removeFile: '移除文件',
    removeFileWithFilename: '移除文件 %{file}',
    editFile: '编辑文件',
    editFileWithFilename: '编辑文件 %{file}',
    editImage: '编辑图片',
    editing: '正在编辑 %{file}',
    finishEditingFile: '完成编辑',
    saveChanges: '保存修改',
    save: '保存',
    cancel: '取消',
    error: '错误',
    closeModal: '关闭窗口',
    dashboardWindowTitle: 'Uppy 上传窗口（按 Esc 关闭）',
    dashboardTitle: 'Uppy 上传',
    copyLinkToClipboardSuccess: '链接已复制到剪贴板',
    copyLinkToClipboardFallback: '复制下方链接',
    copyLink: '复制链接',
    poweredBy: '由 %{uppy} 提供技术支持',
    takePictureBtn: '拍照',
    recordVideoBtn: '录制视频',
    sessionRestored: '会话已恢复',
    reSelect: '重新选择',
    recoveredAllFiles: '已恢复全部文件，现在可以继续上传。',
    recoveredXFiles: {
      0: '有 1 个文件未能完整恢复，请重新选择并继续上传。',
      1: '有 %{smart_count} 个文件未能完整恢复，请重新选择并继续上传。',
    },
    missingRequiredMetaFields: {
      0: '缺少必填字段：%{fields}。',
      1: '缺少必填字段：%{fields}。',
    },

    // ---- 进度 / 状态栏 ----
    uploading: '上传中',
    complete: '上传完成',
    uploadComplete: '上传完成',
    uploadFailed: '上传失败',
    uploadPaused: '上传已暂停',
    paused: '已暂停',
    retry: '重试',
    retryUpload: '重试上传',
    pause: '暂停',
    pauseUpload: '暂停上传',
    pauseUploadWithFilename: '暂停上传 %{file}',
    pauseAllUploads: '暂停全部上传',
    resume: '继续',
    resumeUpload: '继续上传',
    resumeUploadWithFilename: '继续上传 %{file}',
    resumeAllUploads: '继续全部上传',
    cancelUpload: '取消上传',
    cancelUploadWithFilename: '取消上传 %{file}',
    cancelAllUploads: '取消全部上传',
    done: '完成',
    upload: '上传',
    uploadingXFiles: {
      0: '正在上传 %{smart_count} 个文件',
      1: '正在上传 %{smart_count} 个文件',
    },
    processingXFiles: {
      0: '正在处理 %{smart_count} 个文件',
      1: '正在处理 %{smart_count} 个文件',
    },
    xFilesSelected: {
      0: '已选择 %{smart_count} 个文件',
      1: '已选择 %{smart_count} 个文件',
    },
    uploadXFiles: {
      0: '上传 %{smart_count} 个文件',
      1: '上传 %{smart_count} 个文件',
    },
    uploadXNewFiles: {
      0: '上传新增的 %{smart_count} 个文件',
      1: '上传新增的 %{smart_count} 个文件',
    },
    xMoreFilesAdded: {
      0: '新增了 %{smart_count} 个文件',
      1: '新增了 %{smart_count} 个文件',
    },
    filesUploadedOfTotal: {
      0: '已上传 %{complete} / %{smart_count} 个文件',
      1: '已上传 %{complete} / %{smart_count} 个文件',
    },
    dataUploadedOfTotal: '%{complete} / %{total}',
    dataUploadedOfUnknown: '%{complete} / 未知',
    xTimeLeft: '剩余 %{time}',
    showErrorDetails: '查看错误详情',

    // ---- Core：限制与错误提示 ----
    youCanOnlyUploadX: {
      0: '最多只能上传 %{smart_count} 个文件',
      1: '最多只能上传 %{smart_count} 个文件',
    },
    youHaveToAtLeastSelectX: {
      0: '至少选择 %{smart_count} 个文件',
      1: '至少选择 %{smart_count} 个文件',
    },
    exceedsSize: '%{file} 超过最大允许大小 %{size}',
    aggregateExceedsSize: '所选文件共 %{size}，超过最大允许的 %{sizeAllowed}',
    inferiorSize: '该文件小于允许的大小 %{size}',
    youCanOnlyUploadFileTypes: '只能上传以下类型：%{types}',
    noMoreFilesAllowed: '无法继续添加文件',
    noDuplicates: '无法添加重复文件“%{fileName}”，该文件已存在',
    addBulkFilesFailed: {
      0: '因内部错误未能添加 %{smart_count} 个文件',
      1: '因内部错误未能添加 %{smart_count} 个文件',
    },
    failedToAddFiles: '添加文件失败',
    failedToUpload: '上传 %{file} 失败',
    actionFailed: '操作失败',
    networkError: '似乎出现网络错误，端点可能被网络运营商或防火墙拦截。',
    noInternetConnection: '无网络连接',
    connectedToInternet: '已连接网络',
    missingRequiredMetaField: '缺少必填字段',
    missingRequiredMetaFieldOnFile: '%{fileName} 缺少必填字段',
    loading: '加载中…',
    addedNumFiles: '已添加 %{numFiles} 个文件',
    unnamed: '未命名',
    pleaseWait: '请稍候',
  },
}

const dashboardHost = ref(null)
const lastResult = ref('')
const errorMsg = ref('')
let uppy = null

/* ---- 业务接口：查重 / 生成下载链接 / 入库（均走 <baseUrl>/other）---- */
// 按当前部门加载所属项目下拉框：GET /other/getprojectsbydept?ownerDepartment=xxx
// 返回 [{xiangmuliebiaoId, c_xiangmumingcheng}, ...]
async function fetchProjectsByDept() {
  const query = `?ownerDepartment=${encodeURIComponent(props.ownerDepartment ?? '')}`
  const res = await fetch(`${UPLOAD_API}/getprojectsbydept${query}`, {
    method: 'GET',
    headers: { 'content-type': 'application/json' },
  })
  if (!(res.headers.get('content-type') || '').includes('application/json')) {
    throw new Error('项目接口未返回 JSON，请确认后端已重启')
  }
  const data = await res.json()
  if (data?.code !== 0) throw new Error(data?.message || '加载所属项目失败')
  return data.data || []
}

// 查重：同部门 + 同项目 + 同名 + 未删除 => code=-1001；否则 code=0
// 项目取当前选中的 selectedProjectId，须与预插入写入的 c_suoshuxiangmu 完全一致
async function checkFileName(name) {
  const res = await fetch(`${UPLOAD_API}/checkfilename`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      ownerDepartment: props.ownerDepartment,
      c_suoshuxiangmu: selectedProjectId.value,
      c_wenjianmingcheng: name,
    }),
  })
  if (!(res.headers.get('content-type') || '').includes('application/json')) {
    throw new Error('查重服务未返回 JSON，请确认后端已重启')
  }
  const data = await res.json()
  // 后端正常业务码：0=不重复、-1001=重复；仅 code=1 才是接口异常
  // 注意 -1001 时后端也会带 message，不能用 message 判异常
  if (data?.code === 1) throw new Error(data.message || '查重接口异常')
  return data
}

/* ---- 三段式记录生命周期：预插入 -> 成功更新 / 失败(取消)逻辑删除 ----
 * 1) 点上传时 POST /insertdatalist 先建记录（部门+文件名+项目），拿到 datalistId；
 * 2) 上传成功后 POST /updatedatalist 补齐下载链接、路径、大小等剩余字段；
 * 3) 用户取消/上传失败 POST /deletedatalist 逻辑删除(isDeleted=1)；
 * 4) 关浏览器/刷新不处理：预插入记录即为有效记录。
 * update/delete 优先用 insert 返回的 datalistId 精确定位；
 * datalistId 缺失时才 fallback 到 部门+项目+文件名 三元组。
 */
// 预插入：返回 data.data（含 datalistId）
async function insertDataList(payload) {
  const res = await fetch(`${UPLOAD_API}/insertdatalist`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!(res.headers.get('content-type') || '').includes('application/json')) {
    throw new Error('入库服务未返回 JSON，请确认后端已重启')
  }
  const data = await res.json()
  if (data?.code !== 0) throw new Error(data?.message || '插入数据失败')
  return data?.data || {}
}

// 上传成功后补齐剩余字段（只更新后端白名单列）
async function updateDataList(payload) {
  const res = await fetch(`${UPLOAD_API}/updatedatalist`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!(res.headers.get('content-type') || '').includes('application/json')) {
    throw new Error('更新服务未返回 JSON，请确认后端已重启')
  }
  const data = await res.json()
  if (data?.code !== 0) throw new Error(data?.message || '更新数据失败')
  return data?.data || {}
}

// 上传失败/用户取消：逻辑删除预插入的记录
async function deleteDataList(payload) {
  const res = await fetch(`${UPLOAD_API}/deletedatalist`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!(res.headers.get('content-type') || '').includes('application/json')) {
    throw new Error('删除服务未返回 JSON，请确认后端已重启')
  }
  const data = await res.json()
  if (data?.code !== 0) throw new Error(data?.message || '删除数据失败')
  return data?.data || {}
}

// 所属项目：必须先选项目才能选择文件上传，入库时写入 c_suoshuxiangmu(项目ID)
const projects = ref([])
const selectedProjectId = ref('')
const loadingProjects = ref(false)

async function loadProjects() {
  loadingProjects.value = true
  try {
    projects.value = await fetchProjectsByDept()
    console.log('[getprojectsbydept] 所属项目:', projects.value)
  } catch (e) {
    errorMsg.value = `加载所属项目失败：${e?.message || e}`
    console.error('[getprojectsbydept] 失败:', e?.message || e)
  } finally {
    loadingProjects.value = false
  }
}

/**
 * 上传入口：界面给 5 个入口，底层仍只有 2 种模式。
 *   mode  'file'   单文件：一次选 1 个文件，按文件名查重/建一条记录
 *         'folder' 整个文件夹：选一个文件夹（保留目录结构），按文件夹名查重/建一条记录
 *   accept 可选，对应选择器 accept 与 Uppy allowedFileTypes；为空表示不限类型（如 LeRobot 文件夹）
 * 入口与模式的映射：LeRobot -> folder，其余 4 个 -> file。
 */
// typeCode 对应 t_datalist.c_wenjianleixing：1-MCAP 2-HDF5 3-BAG 4-LeRobot 5-图片
// （后端 datalist_repo._build_params 与 alter_datalist_add_wenjianleixing.sql 同约定）
const UPLOAD_ENTRANCES = [
  {
    key: 'mcap',
    label: 'MCAP 文件',
    desc: '机器人多模态数据的推荐格式',
    mode: 'file',
    accept: '.mcap',
    tag: 'MC',
    typeCode: 1,
  },
  {
    key: 'hdf5',
    label: 'HDF5 文件',
    desc: '存储大容量科学数据的格式',
    mode: 'file',
    accept: '.hdf5,.hdf,.h5',
    tag: 'H5',
    typeCode: 2,
  },
  {
    key: 'bag',
    label: 'BAG 文件',
    desc: 'ROS 机器人数据的标准格式',
    mode: 'file',
    accept: '.bag',
    tag: 'ROS',
    typeCode: 3,
  },
  {
    key: 'lerobot',
    label: 'LeRobot 文件夹',
    desc: '最主流的机器人学习数据集格式',
    mode: 'folder',
    accept: '',
    tag: 'LER',
    typeCode: 4,
  },
  {
    key: 'image',
    label: '图片文件',
    desc: '支持标注静态图片中的物体',
    mode: 'file',
    accept: '.jpg,.jpeg,.png,.bmp,.webp,.tif,.tiff',
    tag: 'IMG',
    typeCode: 5,
  },
]
const DEFAULT_ENTRANCE = 'mcap'

// 当前入口 key + 入口对象：入口决定底层模式（file/folder）、选择器类型与扩展名过滤
const entranceKey = ref(DEFAULT_ENTRANCE)
const entrance = computed(() => UPLOAD_ENTRANCES.find((e) => e.key === entranceKey.value) || UPLOAD_ENTRANCES[0])
// 上传模式：由当前入口派生（LeRobot 文件夹 -> folder，其余 -> file）
const uploadMode = computed(() => entrance.value.mode)
// Dashboard 提示文案：随入口切换（文件入口带上允许的扩展名，文件夹入口说明按文件夹名查重）
const noteText = computed(() => {
  const e = entrance.value
  if (e.mode === 'folder') {
    return `${e.label}：选择整个文件夹上传（保留子目录结构），按文件夹名查重；支持 2G+ 大文件`
  }
  const types = e.accept ? `（支持 ${e.accept.replace(/\./g, '').split(',').join('/')}）` : ''
  return `${e.label}${types}：单次仅上传 1 个文件，支持 2G+ 大文件，自动分片、进度显示、暂停/续传`
})
// 文件夹模式：本次批次已按文件夹名查过重（整批只查一次）；模式切换/清空时重置
let checkedFolderName = ''
// 文件夹模式：命中重复时整批都禁止上传（不逐个文件标记）
const folderDuplicate = ref(false)
// 文件夹模式：命中重复后的持久提示（清空重复文件后仍显示，避免用户误以为能上传）
const folderDuplicateMsg = ref('')
// 文件夹模式：整批文件加入完成后闭锁，之后不再接受新增（一个文件夹=一条记录=一次上传）；
// 清空文件/切换模式时解锁，允许重新选择。响应式以驱动模板隐藏“添加更多”按钮。
const folderBatchClosed = ref(false)
const duplicateIds = ref([]) // 命中查重的 file.id 列表（单文件模式）
const checking = ref(false) // 正在查重中（结果未返回）
const uploadBlocked = ref(false) // 上传按钮最终禁用状态 = 查重中 || 有重复文件/文件夹
let checkingFileId = null // 当前查重对应的 token（单文件替换时避免旧结果误解禁新文件）
const datalistRecords = ref([])
const saving = ref(false)

// 是否已选所属项目（上传前置条件）
const projectReady = () => Boolean(selectedProjectId.value)

function refreshBlocked() {
  uploadBlocked.value = checking.value || duplicateIds.value.length > 0 || folderDuplicate.value || !!folderDuplicateMsg.value
}

// 点击入口卡片：同入口不重复处理（避免误清空已选文件），换入口才重置 Uppy 选项与批次状态
function selectEntrance(key) {
  if (projectLocked.value || key === entranceKey.value) return
  entranceKey.value = key
  onEntranceChange()
}

/**
 * 切换上传入口：
 * - 入口变了就清空已选文件与查重/记录状态，避免不同入口的状态串味
 * - 动态切换 Uppy 的 fileManagerSelectionType（files/folders）、allowedFileTypes（扩展名过滤）
 *   与 maxNumberOfFiles（文件入口 1，文件夹入口放开），并同步 Dashboard 提示文案
 * - 同为单文件入口之间切换（如 MCAP -> BAG）也走这里：清空后按新类型重新选，语义最清晰
 */
function onEntranceChange() {
  checkedFolderName = ''
  folderDuplicate.value = false
  folderDuplicateMsg.value = ''
  folderBatchClosed.value = false
  duplicateIds.value = []
  checking.value = false
  checkingFileId = null
  refreshBlocked()
  uppy?.cancelAll?.()
  // cancelAll 会触发 cancel-all/finalizeRecord(false)：若本次还没有预插入记录则无害；
  // 清空后统一释放项目锁，用户可重新选项目
  projectLocked.value = false

  if (!uppy) return
  const isFolder = uploadMode.value === 'folder'
  const dashboard = uppy.getPlugin('Dashboard')
  if (dashboard) {
    dashboard.setOptions({
      // 关键：必须同步切换原生选择器类型，否则「选择文件夹」按钮不会出现，
      // 用户点到的仍是普通文件选择器，选不了文件夹。
      fileManagerSelectionType: isFolder ? 'folders' : 'files',
      note: noteText.value,
    })
  }
  // 放在 dashboard.setOptions 之后：uppy.setOptions 内部会 setState(undefined)
  // 触发所有插件重绘（Uppy 源码如此），此刻 Dashboard 已持有新的
  // fileManagerSelectionType，「选择文件夹」按钮才会立即刷新出来。
  // allowedFileTypes 为空时置 null，否则 Restricter 会对每个文件做扩展名校验。
  uppy.setOptions({
    restrictions: {
      maxNumberOfFiles: isFolder ? null : 1,
      allowedFileTypes: entrance.value.accept ? entrance.value.accept.split(',') : null,
    },
  })
  // 文件夹模式才挂后处理：让后端打包时间并入 Uppy 同一条状态栏进度条；
  // 单文件模式卸载，避免无意义的 postprocessing 态闪现。
  if (isFolder) uppy.addPostProcessor(runFolderPostProcess)
  else uppy.removePostProcessor(runFolderPostProcess)
}

/**
 * 取本次上传用于「查重 + 记录名」的名字。
 * - 单文件模式：文件名（file.name）
 * - 文件夹模式：文件夹名（相对路径第一段，如 zw0825），整批文件共用
 */
function recordNameOf(file) {
  if (uploadMode.value === 'folder') {
    const rel = file?.meta?.relativePath || file?.relativePath || file?.webkitRelativePath || ''
    const first = String(rel).replace(/\\/g, '/').split('/').filter(Boolean)[0]
    if (first) return first
  }
  return file?.name || ''
}

/**
 * 对指定文件执行查重并统一维护禁用状态。
 * 查重口径为 部门+文件名（不区分项目）。
 * - 单文件模式：按 file.name 查，命中则标记该文件
 * - 文件夹模式：整批按文件夹名查一次，命中则把本批所有文件都标记为重复
 */
async function runDuplicateCheck(file) {
  if (!file?.id) return
  const name = recordNameOf(file) // 文件夹模式 = 文件夹名
  if (!name) return
  const token = uploadMode.value === 'folder' ? `folder:${name}` : file.id
  checkingFileId = token
  checking.value = true
  refreshBlocked()
  try {
    const res = await checkFileName(name)
    if (res?.code === -1001 && checkingFileId === token) {
      if (uploadMode.value === 'folder') {
        // 浏览器原生的“将 N 个文件上传到此网站”确认框无法拦截，只能在文件真正加入后撤销：
        // 整批清空这批重复文件 + 释放项目锁 + 留下持久提示，避免列表里留着文件让人误以为能上传。
        folderDuplicate.value = true
        folderDuplicateMsg.value = `同一部门已存在同名文件夹「${name}」，已取消本次选择，不能重复上传`
        refreshBlocked()
        uppy?.cancelAll?.()
      } else {
        ElMessage.error(`同一部门已存在同名文件「${name}」，请勿重复上传`)
        if (!duplicateIds.value.includes(file.id)) {
          duplicateIds.value = [...duplicateIds.value, file.id]
        }
        refreshBlocked()
      }
    } else if (checkingFileId === token) {
      // 本批次查重通过：清掉上一批遗留的重复标记/持久提示，避免换文件夹后仍被锁住
      folderDuplicate.value = false
      folderDuplicateMsg.value = ''
      refreshBlocked()
    }
  } catch (e) {
    // 查重接口异常时保守处理：解禁上传，仅 console 输出，避免后端抖动导致无法上传
    console.error('[checkfilename] 查重失败:', e?.message || e)
    if (checkingFileId === token) {
      folderDuplicate.value = false
      folderDuplicateMsg.value = ''
      refreshBlocked()
    }
  } finally {
    // 仅当前批次才解禁；单文件替换时旧文件的延迟结果不得解禁新文件
    if (checkingFileId === token) {
      checking.value = false
      checkingFileId = null
      refreshBlocked()
    }
  }
}

// 项目锁定：文件加入(开始查重)起锁定下拉框，直到本次上传事务结束才释放。
// 查重与预插入都读 selectedProjectId，锁定可保证二者用的是同一个项目。
const projectLocked = ref(false)
function unlockProjectIfIdle() {
  // 仅当 Uppy 已无文件时释放：文件替换时 file-removed 先于 file-added，
  // 避免旧文件移除误释放、导致新文件查重期间可切项目。
  if (!uppy?.getFiles?.().length) projectLocked.value = false
}

/* ---- 预插入记录的生命周期状态（单文件，用一条即可）---- */
let pendingInsert = null // 预插入 Promise，upload 事件发起，upload-success 时 await
let pendingId = '' // 预插入返回的 datalistId，update/delete 优先用它精确定位
let pendingKey = '' // 三元组标识（部门/项目/文件名），仅作 datalistId 缺失时的 fallback
let recordFinalized = false // 本次记录是否已定稿（update 或 delete 过），防止重复删除
let isClosing = false // 组件销毁/关浏览器标志：此时 cancel-all 不删记录（算有效记录）

/**
 * 上传开始时预插入一条记录（只填部门/项目名/文件名）。
 * onBeforeUpload 同步无法 await，故放到 upload 事件里发起，并把 Promise 存起来，
 * 让后续 upload-success 能 await 到插入完成（取到 datalistId）后再更新。
 * @param name 记录名：单文件模式=文件名；文件夹模式=文件夹名（整批共用一个名字）
 */
function beginRecord(name) {
  name = name || ''
  if (!name) return Promise.resolve(null)
  pendingKey = {
    ownerDepartment: props.ownerDepartment,
    c_suoshuxiangmu: selectedProjectId.value,
    c_wenjianmingcheng: name,
  }
  recordFinalized = false
  pendingInsert = insertDataList({
    ...pendingKey,
    createdBy: props.ownerUser || props.loginName || undefined,
    c_dangqianzhuangtai: 1,
    // 文件类型码随当前上传入口落地到 t_datalist.c_wenjianleixing
    // （1-MCAP 2-HDF5 3-BAG 4-LeRobot 5-图片；LeRobot 入口=4）
    c_wenjianleixing: entrance.value.typeCode,
    // 预插入阶段不写假数据：路径留空、下载链接留空；
    // 上传成功后由 updatedatalist 补路径并生成签名。文件大小/时长由其它程序提供，这里一律不写。
    c_wenjianquanlujing: '',
    c_fileLocationMinio: '',
  })
    .then((data) => {
      pendingId = data?.datalistId || ''
      console.log('[insertdatalist] 预插入成功 datalistId:', pendingId, pendingKey)
      return data
    })
    .catch((e) => {
      // 预插入失败不阻断上传，但记录日志；后续 update/delete 会因无记录而 affected=0
      console.error('[insertdatalist] 预插入失败:', e?.message || e)
      errorMsg.value = `预插入记录失败：${e?.message || e}`
      return null
    })
  return pendingInsert
}

/**
 * 上传结束后定稿记录：成功 -> updatedatalist 补齐字段；失败/取消 -> deletedatalist 逻辑删除。
 * 关浏览器/组件销毁（isClosing）时不处理，让预插入记录保留为有效记录。
 */
async function finalizeRecord(success, extraFields = {}) {
  if (!pendingKey || recordFinalized) return
  if (isClosing) {
    console.log('[record] 页面关闭/组件销毁，保留预插入记录为有效记录')
    return
  }
  recordFinalized = true // 先占位，防 cancel-all 与 upload-error 重复触发
  const key = { ...pendingKey }
  let result = null
  try {
    // 等预插入落地，确保 update/delete 时记录已存在，且 pendingId 已赋值
    await pendingInsert
    // 优先用 datalistId 精确定位；缺失时 fallback 到三元组（兼容旧后端/插入失败场景）
    const locator = pendingId ? { datalistId: pendingId } : key
    if (success) {
      result = await updateDataList({ ...locator, ...extraFields })
      console.log('[updatedatalist] 补齐成功 affected:', result?.affected, locator)
    } else {
      const res = await deleteDataList(locator)
      console.log('[deletedatalist] 失败/取消已逻辑删除 affected:', res?.affected, locator)
    }
  } catch (e) {
    console.error(`[record] ${success ? '更新' : '删除'}记录失败:`, e?.message || e)
    if (success) errorMsg.value = `上传成功，但更新记录失败：${e?.message || e}`
  } finally {
    pendingId = ''
    pendingKey = ''
    pendingInsert = null
  }
  return result
}

/**
 * 文件夹模式的 Uppy postProcessor：整批文件全部上传完成之后、complete 事件之前执行。
 * 把「后端流式打包 zip + 回填 c_fileLocationMinio」并入 Uppy 原有的状态栏进度条：
 * Dashboard 会自动切到 is-postprocessing（同一条进度条继续显示橙色流动条纹 + 下方本函数的文案），
 * 因此用户看到的是一条贯穿「上传 -> 打包」的连续进度条，无需额外提示块。
 * 同时保证打包扫描 MinIO 目录时整批对象已全部就位，不会漏文件。
 */
async function runFolderPostProcess(fileIDs) {
  const ids = Array.isArray(fileIDs) ? fileIDs : []
  const first = uppy?.getFile?.(ids[0])
  const name = recordNameOf(first)
  const dep = String(props.ownerDepartment ?? '').trim()
  const fullPath = `${uploadBucket ? `${uploadBucket}/` : ''}${dep ? `${dep}/` : ''}${name}/`
  const files = ids.map((id) => uppy?.getFile?.(id)).filter(Boolean)
  const failed = files.some((f) => f?.error || f?.progress?.uploadComplete === false)

  // 写入 postprocess 状态，Dashboard 状态栏立即进入后处理态并显示打包文案
  for (const id of ids) {
    const f = uppy?.getFile?.(id)
    if (!f) continue
    uppy.setFileState(id, {
      progress: {
        ...f.progress,
        postprocess: {
          mode: 'indeterminate',
          message: `后台正在打包 ${name}.zip 并生成下载链接，请稍候…`,
        },
      },
    })
  }

  saving.value = true
  try {
    if (failed) {
      // upload-error 已逻辑删除预插入记录，这里只兜底（finalizeRecord 有守卫，不重复删）
      await finalizeRecord(false)
      return
    }
    errorMsg.value = ''
    const res = await finalizeRecord(true, {
      c_wenjianquanlujing: fullPath,
      modifiedBy: props.ownerUser || props.loginName || undefined,
    })
    lastResult.value = fullPath
    const url = res?.downloadUrl || ''
    const already = datalistRecords.value.some((r) => r.name === name)
    if (!already) datalistRecords.value = [...datalistRecords.value, { name, url }]
    console.log('[upload-success] 完成:', name, '(文件夹)', url)
  } catch (e) {
    errorMsg.value = `上传成功，但打包/更新记录失败：${e?.message || e}`
    console.error('[folder-zip] 失败:', e?.message || e)
    await finalizeRecord(false)
  } finally {
    // 清除 postprocess 标记，让 Uppy 状态栏从 is-postprocessing 恢复为
    // is-complete（绿色完成态）；否则 processingFiles 非空会一直停在打包中
    for (const id of ids) {
      const f = uppy?.getFile?.(id)
      if (!f?.progress?.postprocess) continue
      const { postprocess, ...rest } = f.progress
      uppy.setFileState(id, { progress: rest })
    }
    saving.value = false
    // 事务结束（成功或后处理失败）→ 释放项目下拉框。
    // 成功后文件仍留在 Uppy 列表，不能用 unlockProjectIfIdle。
    projectLocked.value = false
  }
}

const orphans = ref([])
const loadingOrphans = ref(false)
const aborting = ref(false)

/* ---- 未完成会话的跨刷新跟踪：刷新/关闭时不给 MinIO 留孤儿分片 ---- */
const SESSION_STORE_KEY = 'large-upload-active-sessions'
const ABORT_ENDPOINT = `${UPLOAD_API}/incomplete/abort`
function loadSessions() {
  try {
    const raw = sessionStorage.getItem(SESSION_STORE_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}
function saveSessions(list) {
  try {
    sessionStorage.setItem(SESSION_STORE_KEY, JSON.stringify(list))
  } catch {
    /* 隐私模式下 sessionStorage 可能不可用，静默忽略 */
  }
}
function rememberSession(key, uploadId) {
  const list = loadSessions()
  if (list.some((s) => s.uploadId === uploadId)) return
  list.push({ key, uploadId })
  saveSessions(list)
}
/** 按 key 清除（Complete 成功时用；key 带时间戳，每次上传唯一） */
function forgetSessionByKey(key) {
  saveSessions(loadSessions().filter((s) => s.key !== key))
}

/**
 * 用 sendBeacon 静默清理（fire-and-forget，不占用常规 fetch 连接池）。
 * 点 × 时上传中的大量分片 XHR 会占满 Chrome 同域连接（HTTP/1.1 每域约 6 条），
 * 此时再发 fetch 会排队 pending，因此改用 beacon 兜底，避免误报"超时"。
 *
 * 关键：sendBeacon 不保证送达，所以这里【不清除】sessionStorage 登记。
 * 登记只由 upload-success（上传成功）与 cleanupLeftoverSessions（下次进页面兜底）清除，
 * 确保 beacon 在刷新瞬间丢失时，仍有 pagehide / onMounted 两道兜底可以补清。
 */
function beaconCleanup(onlyKey) {
  const all = loadSessions()
  const list = onlyKey ? all.filter((s) => s.key === onlyKey) : all
  if (!list.length) return
  const payload = JSON.stringify({ uploads: list.map((s) => ({ key: s.key, uploadId: s.uploadId })) })
  navigator.sendBeacon?.(ABORT_ENDPOINT, new Blob([payload], { type: 'application/json' }))
}

/** pagehide 监听器：无参包装，避免把 Event 当成 onlyKey 传进去 */
function onPageHide() {
  // 关浏览器/刷新：预插入记录保留为有效记录，不触发逻辑删除
  isClosing = true
  beaconCleanup()
}

/** 新页面加载时清掉上次遗留的会话（覆盖 sendBeacon 失败 / 崩溃 / 强关标签页） */
async function cleanupLeftoverSessions() {
  const list = loadSessions()
  if (!list.length) return
  try {
    const res = await fetch(ABORT_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uploads: list.map((s) => ({ key: s.key, uploadId: s.uploadId })) }),
    })
    if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
      const data = await res.json()
      if (data.succeeded && data.succeeded > 0) console.log('[cleanupLeftoverSessions] 已自动清理未完成临时上传:', data.succeeded)
    }
  } catch {
    /* 静默：服务端生命周期规则是最后兜底 */
  } finally {
    saveSessions([])
  }
}

/**
 * 生成对象 key；桶名由后端 presign 决定。
 * - 单文件模式：<部门id>/<文件名>
 * - 文件夹模式：<部门id>/<相对路径>（相对路径含文件夹名与子目录，完整保留目录结构）
 *   例：部门id/zw0825/data/chunk-000/episode_000000.parquet
 */
function makeObjectKey(file) {
  const dep = String(props.ownerDepartment ?? '').trim()
  let key
  if (uploadMode.value === 'folder') {
    const rel = file?.meta?.relativePath || file?.relativePath || file?.webkitRelativePath || ''
    key = String(rel).replace(/\\/g, '/').replace(/^\/+/, '') || file.name
  } else {
    key = file.name.replace(/\\/g, '/').split('/').pop() || file.name
  }
  return dep ? `${dep}/${key}` : key
}

/** 列出未完成的分片上传（ListObjectsV2 看不到，必须走 ListMultipartUploads） */
async function loadOrphans() {
  loadingOrphans.value = true
  try {
    const res = await fetch(`${UPLOAD_API}/incomplete`)
    if (!res.ok) {
      const detail = await res.text()
      throw new Error(`查询失败（HTTP ${res.status}）：${detail.slice(0, 200)}`)
    }
    if (!(res.headers.get('content-type') || '').includes('application/json')) {
      throw new Error('签名服务尚未重启，请重启 npm run dev 后刷新页面')
    }
    const data = await res.json()
    orphans.value = data.uploads || []
  } catch (e) {
    ElMessage.error(e?.message || String(e))
  } finally {
    loadingOrphans.value = false
  }
}

function formatTime(iso) {
  if (!iso) return '-'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('zh-CN', { hour12: false })
}

/** 确认后精确中止；单条与全部复用同一逻辑，服务端只认 key + uploadId */
async function abortOrphans(items) {
  if (!items.length) return
  const label = items.length === 1 ? `对象 ${items[0].key}` : `${items.length} 个上传会话`
  try {
    await ElMessageBox.confirm(
      `确认清理 ${label}？已上传的分片会被丢弃且不可恢复。`,
      '清理临时分片',
      { type: 'warning', confirmButtonText: '清理', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  aborting.value = true
  try {
    const res = await fetch(`${UPLOAD_API}/incomplete/abort`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uploads: items.map((i) => ({ key: i.key, uploadId: i.uploadId })) }),
    })
    if (!(res.headers.get('content-type') || '').includes('application/json')) {
      throw new Error('签名服务尚未重启，请重启 npm run dev 后重试')
    }
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
    const ok = data.succeeded ?? 0
    const fail = (data.total ?? items.length) - ok
    if (fail > 0) ElMessage.warning(`已清理 ${ok} 个，失败 ${fail} 个`)
    else ElMessage.success(`已清理 ${ok} 个临时上传`)
    await loadOrphans()
  } catch (e) {
    ElMessage.error(e?.message || String(e))
  } finally {
    aborting.value = false
  }
}

onMounted(() => {
  // 加载当前部门所属项目下拉框（与 Uppy 初始化互不依赖）
  void loadProjects()

  if (!dashboardHost.value) return

  uppy = new Uppy({
    // 由用户点击 Dashboard 的「开始上传」触发；不设 maxFileSize，支持 2G+ 文件
    autoProceed: false,
    // 限定同时只能有 1 个文件：再选会替换掉旧文件；上传后也不可再追加第二批
    allowMultipleUploadBatches: false,
    // 初始入口（MCAP）是单文件模式；allowedFileTypes 按入口给出，切入口时由 onEntranceChange 同步
    restrictions: {
      maxNumberOfFiles: 1,
      allowedFileTypes: entrance.value.accept ? entrance.value.accept.split(',') : null,
    },
    locale: UPLOCALE,
    // 文件夹模式闭锁后拒绝新增文件（含“添加更多”、拖拽、再次选文件夹等所有入口）。
    // 返回 false 是 RestrictionError 且 isUserFacing=false，不会弹 Uppy 自带提示。
    // 注意：同一批选文件夹会一次性加入多个文件，闭锁发生在 files-added（整批完成后），
    // 所以只会拦住后续批次，不会误伤本批内的文件。
    onBeforeFileAdded: (file) => {
      if (uploadMode.value === 'folder' && folderBatchClosed.value) {
        ElMessage.warning('一个文件夹为一批，已选的文件不可追加；如需更换请先清空列表')
        return false
      }
      return true
    },
    // 硬兜底：上传启动前拦截
    onBeforeUpload: () => {
      if (!projectReady()) {
        ElMessage.error('请先选择所属项目后再上传')
        return false
      }
      if (checking.value) {
        ElMessage.warning('文件校验中，请稍候')
        return false
      }
      if (duplicateIds.value.length || folderDuplicate.value || folderDuplicateMsg.value) {
        ElMessage.error(uploadMode.value === 'folder'
          ? '同一部门已存在同名文件夹，请勿重复上传'
          : '请先移除同名重复文件后再上传')
        return false
      }
      return true
    },
  })

  uppy.use(Dashboard, {
    target: dashboardHost.value,
    inline: true,
    hideProgressDetails: false,
    proudlyDisplayPoweredByUppy: false,
    // Uppy 6：'files' 走普通文件选择器；'folders' 给隐藏 input 加 webkitdirectory，
    // 并显示「选择文件夹」按钮。选到 LeRobot 文件夹入口时由 onEntranceChange 动态切换。
    fileManagerSelectionType: 'files',
    note: noteText.value,
  })

  // 文件加入时：确定 object key 并写入 meta，然后调用查重接口。
  // 文件一加入就禁用上传按钮（checking），查重通过（不重复）才解禁；
  // 同部门同项目同名（未删除）=> code=-1001：提示 + 标记该文件 + 保持禁用。
  // 同时锁定所属项目下拉框：查重、预插入、更新/删除全程用同一个项目。
  uppy.on('file-added', (file) => {
    projectLocked.value = true
    uppy?.setFileMeta(file.id, { objectKey: makeObjectKey(file) })

    if (uploadMode.value === 'folder') {
      // 文件夹模式：多个文件属于同一个文件夹，只按文件夹名查重一次
      const folder = recordNameOf(file)
      if (!folder || checkedFolderName === folder) return
      checkedFolderName = folder
      folderDuplicate.value = false
      folderDuplicateMsg.value = '' // 新一批重新查重，先撤掉上一批的持久提示
      void runDuplicateCheck(file)
      return
    }

    // 单文件模式：清掉旧文件遗留的重复标记，按当前文件+当前项目重查
    duplicateIds.value = duplicateIds.value.filter((id) => id !== file.id)
    void runDuplicateCheck(file)
  })

  // 整批文件全部加入后闭锁（files-added 每批只触发一次，晚于所有 file-added）。
  // 之后“添加更多/拖拽/再选文件夹”新增的文件会在 onBeforeFileAdded 被拒。
  uppy.on('files-added', () => {
    if (uploadMode.value === 'folder') folderBatchClosed.value = true
  })

  uppy.use(AwsS3, {
    shouldUseMultipart: (file) => (file.size ?? 0) > MULTIPART_THRESHOLD,
    getChunkSize: () => CHUNK_MB * 1024 * 1024,
    generateObjectKey: (file) => file.meta.objectKey || makeObjectKey(file),
    // 浏览器对同域的并发连接限制通常约 6，留一格给签名请求
    limit: 4,
    /**
     * 服务端预签名：6 种 S3 操作（PutObject / CreateMultipart / UploadPart /
     * ListParts / CompleteMultipart / AbortMultipart）都走同一个端点。
     */
    signRequest: async (request) => {
      const { method, key, uploadId, partNumber } = request
      // 跟踪会话生命周期：CreateMultipart 后第一次带 uploadId 的请求即登记。
      // 取消时 Uppy 自己会发 DELETE（AbortMultipart），但这里不急着清登记——
      // 若 DELETE 网络失败，登记留着，下次进页面由 cleanupLeftoverSessions 幂等补清。
      if (uploadId && key && method !== 'DELETE') rememberSession(String(key), uploadId)
      const res = await fetch(`${UPLOAD_API}/presign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method, key, uploadId, partNumber }),
      })
      if (!res.ok) {
        const detail = await res.text()
        throw new Error(`获取上传签名失败（HTTP ${res.status}）：${detail}`)
      }
      const data = await res.json()
      if (!data?.url) throw new Error('签名服务未返回 url')
      // Uppy 内部会用 new URL() 解析并去掉 query，这里必须给绝对地址。
      // 直连时基址用 UPLOAD_ORIGIN（后端返回的是相对 /other/s3/...），否则用当前站点同源。
      const base = UPLOAD_ORIGIN || window.location.origin
      const signed = new URL(data.url, base)
      // MinIO path-style 签名 URL：/<bucket>/<key>?...，pathname 第一段即桶名。
      // 桶名以后端签名为准，前端不另配，避免与 [UPLOAD_MINIO] 的 bucket 不一致。
      const firstSeg = signed.pathname.split('/').filter(Boolean)[0]
      if (firstSeg) uploadBucket = decodeURIComponent(firstSeg)
      return { url: signed.href }
    },
  })

  if (uploadMode.value === 'folder') uppy.addPostProcessor(runFolderPostProcess)

  // 点击“上传”开始：先预插入记录（部门/项目/记录名），存 Promise 供成功/失败时定稿。
  // 用 upload 事件而非 onBeforeUpload，因为后者是同步的、无法 await 插入接口。
  uppy.on('upload', (_uploadId, files) => {
    const file = files?.[0]
    if (file) void beginRecord(recordNameOf(file))
  })

  // 点 × 时 Uppy 内置的 abort() 已会发 AbortMultipartUpload 清理 MinIO 临时分片，
  // 这里只做 sendBeacon 兜底（不排队、不误报超时），并延迟刷新列表让它落地。
  uppy.on('file-removed', (file) => {
    // 被移除的若是重复文件，检查是否还剩余重复项，没有则恢复上传按钮
    if (file?.id && duplicateIds.value.includes(file.id)) {
      duplicateIds.value = duplicateIds.value.filter((id) => id !== file.id)
      refreshBlocked()
    }
    // 文件夹模式：整批清空时重置查重状态并解锁，允许重新选择
    if (uploadMode.value === 'folder' && !uppy?.getFiles?.().length) {
      checkedFolderName = ''
      folderDuplicate.value = false
      folderBatchClosed.value = false
      refreshBlocked()
    }
    // 文件被移除（含点 × 取消、上传失败后移除）：无文件则释放项目下拉框
    unlockProjectIfIdle()
    // 上传中点 × 取消：走 file-removed，兜底删除预插入记录
    // （finalizeRecord 有 recordFinalized 守卫，已成功的记录不会被重复删除；
    //   关浏览器 isClosing 时自动跳过）
    void finalizeRecord(false)

    const key = file?.meta?.objectKey || ''
    if (!key) return
    beaconCleanup(key)
    // 给内置 DELETE 一点时间完成，再刷新列表，避免刚清完就查到旧数据
    setTimeout(() => void loadOrphans(), 800)
  })

  uppy.on('upload-success', async (file) => {
    // 用 file-added 时记录的 key（<部门id>/<文件名> 或 <部门id>/<文件夹>/<相对路径>），
    // 而非 Uppy 回调里的原始文件名。
    const key = file?.meta?.objectKey || file?.name || ''
    const isFolder = uploadMode.value === 'folder'
    const name = isFolder ? recordNameOf(file) : (file?.name || key.split('/').pop() || '')
    // CompleteMultipart 已成功，Remove 会话登记，避免下次进页面误清理
    forgetSessionByKey(key)

    // 文件夹模式：本事件会按文件触发多次。这里只清会话登记，不立刻定稿——
    // 后端打包 zip 会扫描 MinIO 目录，必须等整批文件全部上传完（complete 事件）再触发，
    // 否则会把尚未传完的文件漏掉；打包提示与定稿统一放到 complete。
    if (isFolder) return

    // 完整落地路径：桶/部门id/文件名（指向具体对象，后端可生成下载签名）
    const fullPath = `${uploadBucket ? `${uploadBucket}/` : ''}${key}`
    lastResult.value = fullPath
    errorMsg.value = ''

    // 上传成功 -> updatedatalist 补齐剩余字段（预插入记录已在 upload 事件落地）。
    // 下载链接由后端生成，前端不再调 presign，也不写文件大小。
    saving.value = true
    try {
      const res = await finalizeRecord(true, {
        c_wenjianquanlujing: fullPath,
        modifiedBy: props.ownerUser || props.loginName || undefined,
      })
      const url = res?.downloadUrl || ''
      // 文件夹模式只登记一条（文件夹名），避免每个文件都加一行
      const already = datalistRecords.value.some((r) => r.name === name)
      if (!already) datalistRecords.value = [...datalistRecords.value, { name, url }]
      console.log('[upload-success] 完成:', name, isFolder ? '(文件夹)' : url)
    } catch (e) {
      errorMsg.value = `上传成功，但更新记录失败：${e?.message || e}`
      console.error('[upload-success] 失败:', e?.message || e)
      // 生成下载链接失败也算上传后处理失败，逻辑删除预插入记录
      await finalizeRecord(false)
    } finally {
      saving.value = false
      // 事务结束（成功或后处理失败）→ 释放项目下拉框。
      // 注意：成功后文件仍留在 Uppy 列表（complete），不能用 unlockProjectIfIdle，
      // 否则列表非空会一直锁住；这里事务已结束，直接释放。
      projectLocked.value = false
    }
  })
  uppy.on('upload-error', (file) => {
    // 上传失败（含上传中点 × 取消触发的 abort）：逻辑删除预插入记录
    // Uppy 会保留 uploadId 供重试，这里不清除；若用户放弃并刷新，由 onMounted 清理分片
    void file
    void finalizeRecord(false)
    // 失败：文件仍在列表中供重试，但事务已结束，释放项目下拉框
    projectLocked.value = false
  })
  // 用户点“取消全部上传”：逻辑删除预插入记录（关浏览器/组件销毁时 isClosing 会跳过）
  uppy.on('cancel-all', () => {
    void finalizeRecord(false)
    projectLocked.value = false
    folderBatchClosed.value = false // 清空后可重新选一批
  })
  uppy.on('error', (err) => {
    errorMsg.value = err?.message || String(err)
  })

  // 页面离开时尽力即时清理；下次进页面再兜底一次（覆盖 sendBeacon 失败的情况）
  window.addEventListener('pagehide', onPageHide)
  cleanupLeftoverSessions().then(() => loadOrphans())
})

onBeforeUnmount(() => {
  // 组件销毁（含路由离开）：destroy() 内部会 emit cancel-all，先置标志避免误删记录，
  // 按需求保留预插入记录为有效记录
  isClosing = true
  window.removeEventListener('pagehide', onPageHide)
  uppy?.destroy()
  uppy = null
})
</script>

<template>
  <div class="large-uploader">
    <div class="entrance-grid">
      <button
        v-for="e in UPLOAD_ENTRANCES"
        :key="e.key"
        type="button"
        class="entrance-card"
        :class="[`tone-${e.key}`, { active: entranceKey === e.key, locked: projectLocked }]"
        :disabled="projectLocked"
        @click="selectEntrance(e.key)"
      >
        <span class="entrance-tag">{{ e.tag }}</span>
        <span class="entrance-title">{{ e.label }}</span>
        <span class="entrance-desc">{{ e.desc }}</span>
        <span class="entrance-mode">{{ e.mode === 'folder' ? '整个文件夹' : '单个文件' }}</span>
      </button>
    </div>

    <div class="project-bar">
      <span class="project-label">所属项目 <span class="required">*</span></span>
      <el-select
        v-model="selectedProjectId"
        class="project-select"
        placeholder="请先选择所属项目"
        :loading="loadingProjects"
        :disabled="projectLocked"
        clearable
        filterable
      >
        <el-option
          v-for="p in projects"
          :key="p.xiangmuliebiaoId"
          :label="p.c_xiangmumingcheng"
          :value="p.xiangmuliebiaoId"
        />
      </el-select>
      <span class="project-hint">{{ noteText }}</span>
    </div>

    <el-alert
      v-if="errorMsg"
      :title="errorMsg"
      type="error"
      show-icon
      :closable="false"
      class="result-alert"
    />
    <el-alert
      v-if="duplicateIds.length"
      title="列表中存在同一部门下已存在的同名文件，请移除后再上传"
      type="error"
      show-icon
      :closable="false"
      class="result-alert"
    />
    <el-alert
      v-if="folderDuplicateMsg"
      :title="folderDuplicateMsg"
      type="error"
      show-icon
      :closable="false"
      class="result-alert"
    />
    <el-alert
      v-if="lastResult"
      :title="`上传成功：${lastResult}`"
      type="success"
      show-icon
      :closable="false"
      class="result-alert"
    />

    <!-- <div v-if="datalistRecords.length" class="record-section">
      <div class="orphan-head">
        <span class="orphan-title">已入库文件（{{ datalistRecords.length }}）</span>
        <span v-if="saving" class="saving-tip">正在写入…</span>
      </div>
      <el-table :data="datalistRecords" size="small" border stripe>
        <el-table-column prop="name" label="文件名" min-width="220" show-overflow-tooltip />
        <el-table-column label="下载链接" min-width="320">
          <template #default="{ row }">
            <el-link :href="row.url" target="_blank" type="primary">{{ row.url }}</el-link>
          </template>
        </el-table-column>
      </el-table>
    </div> -->

    <!-- <div v-if="orphans.length" class="orphan-section">
      <div class="orphan-head">
        <span class="orphan-title">临时分片（{{ orphans.length }}）</span>
        <el-button size="small" type="danger" plain :loading="aborting" @click="abortOrphans(orphans)">
          全部清理
        </el-button>
      </div>
      <el-table :data="orphans" size="small" border stripe>
        <el-table-column prop="key" label="对象 key" min-width="220" show-overflow-tooltip />
        <el-table-column prop="uploadId" label="UploadId" min-width="170" show-overflow-tooltip />
        <el-table-column label="已传" width="120">
          <template #default="{ row }">{{ row.parts ?? '-' }} 片 / {{ row.mb ?? '-' }} MiB</template>
        </el-table-column>
        <el-table-column label="发起时间" width="180">
          <template #default="{ row }">{{ formatTime(row.initiated) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="80" fixed="right">
          <template #default="{ row }">
            <el-button link type="danger" size="small" @click="abortOrphans([row])">清理</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div> -->

    <div class="uppy-wrap" :class="{ 'project-not-ready': !projectReady() }">
      <div
        ref="dashboardHost"
        class="uppy-host"
        :class="{ 'upload-blocked': uploadBlocked, 'folder-locked': uploadMode === 'folder' && folderBatchClosed }"
      ></div>
      <div v-if="!projectReady()" class="uppy-mask">
        <span>请先选择所属项目，再选择文件上传</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.large-uploader {
  width: 100%;
}

.result-alert {
  margin-bottom: 12px;
}

.orphan-section {
  margin: 12px 0 16px;
  padding-top: 12px;
  border-top: 1px solid var(--el-border-color-lighter);
}

.orphan-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.orphan-title {
  font-size: 13px;
  font-weight: 500;
}

.record-section {
  margin: 12px 0 16px;
  padding-top: 12px;
  border-top: 1px solid var(--el-border-color-lighter);
}

.saving-tip {
  font-size: 12px;
  color: var(--el-color-primary);
}

/* 入口卡片：一行 5 个，窄屏自动换行；选中态用主色描边 + 浅色底，右上角格式角标区分类型 */
.entrance-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 12px;
  margin-bottom: 16px;
}

.entrance-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 14px 14px 12px;
  text-align: left;
  font-family: inherit;
  background: var(--el-bg-color, #fff);
  border: 1px solid var(--el-border-color-light);
  border-radius: 8px;
  cursor: pointer;
  transition: border-color 0.2s, box-shadow 0.2s, background-color 0.2s;
}

.entrance-card:hover:not(.locked) {
  border-color: var(--el-color-primary-light-5);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
}

.entrance-card.active {
  border-color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
  box-shadow: 0 0 0 1px var(--el-color-primary) inset;
}

.entrance-card.locked {
  cursor: not-allowed;
  opacity: 0.6;
}

.entrance-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}

.entrance-desc {
  font-size: 12px;
  line-height: 1.5;
  color: var(--el-text-color-secondary);
}

.entrance-mode {
  margin-top: 2px;
  font-size: 11px;
  color: var(--el-text-color-placeholder);
}

/* 右上角格式角标 */
.entrance-tag {
  position: absolute;
  top: 10px;
  right: 10px;
  padding: 0 6px;
  font-size: 10px;
  line-height: 16px;
  font-weight: 600;
  letter-spacing: 0.5px;
  border-radius: 4px;
  color: #fff;
  background: var(--el-color-info);
}

.tone-mcap .entrance-tag { background: #2f7cf6; }
.tone-hdf5 .entrance-tag { background: #2fa96f; }
.tone-bag .entrance-tag { background: #d99b28; }
.tone-lerobot .entrance-tag { background: #7d5cf6; }
.tone-image .entrance-tag { background: #2aa8b8; }

.project-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 16px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--el-border-color-lighter);
}

.project-label {
  font-size: 13px;
  font-weight: 500;
}

.required {
  color: var(--el-color-danger);
}

.project-hint {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.project-select {
  width: 260px;
  max-width: 100%;
}

.uppy-wrap {
  position: relative;
}

.uppy-host {
  min-height: 240px;
}

/* Uppy Dashboard 内联模式自带固定 750×550 的内联宽高，小屏笔记本上会横向/纵向溢出，
   这里改成铺满容器宽度 + 按视口高度缩放（下限 240、上限 520，避免大屏上过度空旷）；
   宽度变化后 Uppy 自身的 ResizeObserver 会重新测量并自动切换 uppy-size--md / mobile 布局。 */
.uppy-host :deep(.uppy-Dashboard-inner) {
  width: 100% !important;
  max-width: 100%;
  height: clamp(240px, 48vh, 520px) !important;
}

/* 未选所属项目：彻底隐藏底层 Uppy 上传区（DOM 保留供挂载、高度占位不变，
   仅视觉不可见，且天然不接收鼠标事件），避免隐约透出“拖拽文件到这里”等内容 */
.uppy-wrap.project-not-ready .uppy-host {
  visibility: hidden;
}

/* 提示层：不透明背景盖住上传区，仅显示引导文字 */
.uppy-mask {
  position: absolute;
  inset: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--el-bg-color, #fff);
  color: var(--el-text-color-secondary);
  font-size: 14px;
  cursor: not-allowed;
}

/* 查重命中重复文件：置灰并禁用 Uppy 的“上传”按钮，禁止提交 */
.uppy-host.upload-blocked :deep(.uppy-StatusBar-actionBtn--upload),
.uppy-host.upload-blocked :deep(.uppy-Dashboard-upload) {
  opacity: 0.5;
  pointer-events: none;
  cursor: not-allowed;
}

/* 文件夹模式选完一批后：隐藏顶栏“添加更多”按钮及拖拽提示，杜绝继续添加 */
.uppy-host.folder-locked :deep(.uppy-DashboardContent-addMore),
.uppy-host.folder-locked :deep(.uppy-Dashboard-AddFiles) {
  display: none !important;
}
</style>
