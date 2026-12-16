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
import { onBeforeUnmount, onMounted, ref } from 'vue'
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

// 查重：同部门 + 同名 + 未删除 => code=-1001；否则 code=0
async function checkFileName(name) {
  const res = await fetch(`${UPLOAD_API}/checkfilename`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      ownerDepartment: props.ownerDepartment,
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

// 复用 presign 生成 GET 下载链接（后端 presign_url 支持 method=GET）
async function makeDownloadUrl(key) {
  const res = await fetch(`${UPLOAD_API}/presign`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method: 'GET', key }),
  })
  if (!(res.headers.get('content-type') || '').includes('application/json')) {
    throw new Error('签名服务未返回 JSON，请确认后端已重启')
  }
  const data = await res.json()
  if (data?.code !== 0 || !data?.data?.url) throw new Error(data?.message || '生成下载链接失败')
  return data.data.url
}

// 上传成功并拿到下载链接后，写入 t_datalist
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
  return data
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

// 查重状态：有重复文件时禁用“开始上传”按钮；插入结果列表用于回显下载链接
const duplicateIds = ref([]) // 命中查重的 file.id 列表
const uploadBlocked = ref(false)
const datalistRecords = ref([])
const saving = ref(false)

// 是否已选所属项目（上传前置条件）
const projectReady = () => Boolean(selectedProjectId.value)

function refreshBlocked() {
  uploadBlocked.value = duplicateIds.value.length > 0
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
      if (data.succeeded && data.succeeded > 0) ElMessage.info(`已自动清理 ${data.succeeded} 个未完成的临时上传`)
    }
  } catch {
    /* 静默：服务端生命周期规则是最后兜底 */
  } finally {
    saveSessions([])
  }
}

/** 生成对象 key：<部门id>/<原始文件名>；桶名由后端 presign 决定，最终落在 桶/部门id/文件名 */
function makeObjectKey(file) {
  const name = file.name.replace(/\\/g, '/').split('/').pop() || file.name
  const dep = String(props.ownerDepartment ?? '').trim()
  return dep ? `${dep}/${name}` : name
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
    restrictions: { maxNumberOfFiles: 1 },
    locale: UPLOCALE,
    // 硬兜底：上传启动前拦截
    onBeforeUpload: () => {
      if (!projectReady()) {
        ElMessage.error('请先选择所属项目后再上传')
        return false
      }
      if (uploadBlocked.value) {
        ElMessage.error('请先移除同名重复文件后再上传')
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
    note: '单次仅上传 1 个文件，支持 2G+ 大文件：自动分片、进度显示、暂停/续传',
  })

  // 文件加入时：确定 object key 并写入 meta，然后调用查重接口。
  // 同部门同名（未删除）=> code=-1001：提示 + 标记该文件 + 禁用上传按钮。
  uppy.on('file-added', async (file) => {
    uppy?.setFileMeta(file.id, { objectKey: makeObjectKey(file) })

    try {
      const res = await checkFileName(file.name)
      if (res?.code === -1001) {
        ElMessage.error(`同一部门已存在同名文件「${file.name}」，请勿重复上传`)
        if (!duplicateIds.value.includes(file.id)) {
          duplicateIds.value = [...duplicateIds.value, file.id]
          refreshBlocked()
        }
      }
    } catch (e) {
      // 查重接口异常时保守处理：不阻断上传，仅 console 输出，避免后端抖动导致无法上传
      console.error('[checkfilename] 查重失败:', e?.message || e)
    }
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

  // 点 × 时 Uppy 内置的 abort() 已会发 AbortMultipartUpload 清理 MinIO 临时分片，
  // 这里只做 sendBeacon 兜底（不排队、不误报超时），并延迟刷新列表让它落地。
  uppy.on('file-removed', (file) => {
    // 被移除的若是重复文件，检查是否还剩余重复项，没有则恢复上传按钮
    if (file?.id && duplicateIds.value.includes(file.id)) {
      duplicateIds.value = duplicateIds.value.filter((id) => id !== file.id)
      refreshBlocked()
    }
    const key = file?.meta?.objectKey || ''
    if (!key) return
    beaconCleanup(key)
    // 给内置 DELETE 一点时间完成，再刷新列表，避免刚清完就查到旧数据
    setTimeout(() => void loadOrphans(), 800)
  })

  uppy.on('upload-success', async (file) => {
    // 用 file-added 时记录的 key（<部门id>/<文件名>），而非 Uppy 回调里的原始文件名
    const key = file?.meta?.objectKey || file?.name || ''
    const name = file?.name || key.split('/').pop() || ''
    // 完整落地路径：桶/部门id/原始文件名
    const fullPath = `${uploadBucket ? `${uploadBucket}/` : ''}${key}`
    lastResult.value = fullPath
    errorMsg.value = ''
    // CompleteMultipart 已成功，Remove 会话登记，避免下次进页面误清理
    forgetSessionByKey(key)

    // 上传成功 -> 生成下载链接 -> 写入 t_datalist
    saving.value = true
    try {
      const url = await makeDownloadUrl(key)
      await insertDataList({
        c_wenjianmingcheng: name,
        c_wenjianquanlujing: fullPath,
        c_fileLocationMinio: [{ name, url }],
        ownerDepartment: props.ownerDepartment,
        c_suoshuxiangmu: selectedProjectId.value,
        createdBy: props.ownerUser || props.loginName || undefined,
        c_wenjiandaxiao: file?.size ? Number((file.size / 1024 / 1024).toFixed(2)) : undefined,
      })
      datalistRecords.value = [...datalistRecords.value, { name, url }]
      console.log('[insertdatalist] 写入成功:', name, url)
    } catch (e) {
      errorMsg.value = `上传成功，但生成链接/入库失败：${e?.message || e}`
      console.error('[insertdatalist] 失败:', e?.message || e)
    } finally {
      saving.value = false
    }
  })
  uppy.on('upload-error', (file) => {
    // 上传失败：Uppy 会保留 uploadId 供重试，这里不清除；若用户放弃并刷新，由 onMounted 清理
    void file
  })
  uppy.on('error', (err) => {
    errorMsg.value = err?.message || String(err)
  })

  // 页面离开时尽力即时清理；下次进页面再兜底一次（覆盖 sendBeacon 失败的情况）
  window.addEventListener('pagehide', onPageHide)
  cleanupLeftoverSessions().then(() => loadOrphans())
})

onBeforeUnmount(() => {
  window.removeEventListener('pagehide', onPageHide)
  uppy?.destroy()
  uppy = null
})
</script>

<template>
  <div class="large-uploader">
    <div class="project-bar">
      <span class="project-label">所属项目 <span class="required">*</span></span>
      <el-select
        v-model="selectedProjectId"
        placeholder="请先选择所属项目"
        :loading="loadingProjects"
        clearable
        filterable
        style="width: 320px"
      >
        <el-option
          v-for="p in projects"
          :key="p.xiangmuliebiaoId"
          :label="p.c_xiangmumingcheng"
          :value="p.xiangmuliebiaoId"
        />
      </el-select>
      <span v-if="!projectReady()" class="project-hint">选择项目后即可选择文件上传</span>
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
      v-if="uploadBlocked"
      title="列表中存在同一部门已存在的同名文件，请移除后再上传"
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

    <div v-if="datalistRecords.length" class="record-section">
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
    </div>

    <div v-if="orphans.length" class="orphan-section">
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
    </div>

    <div class="uppy-wrap" :class="{ 'project-not-ready': !projectReady() }">
      <div ref="dashboardHost" class="uppy-host" :class="{ 'upload-blocked': uploadBlocked }"></div>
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

.uppy-wrap {
  position: relative;
}

.uppy-host {
  min-height: 320px;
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
</style>
