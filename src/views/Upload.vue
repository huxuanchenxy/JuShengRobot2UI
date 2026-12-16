<script setup>
/**
 * 文件上传页
 * - 用 useSysInfo 拿当前用户/部门信息（sessionId 来自路由 query）
 * - 把 ownerDepartment(depId) 等下传给 LargeFileUploader，供查重与入库使用
 */
import { onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import LargeFileUploader from '@/components/LargeFileUploader.vue'
import { useSysInfo } from '@/utils/useSysInfo'

const route = useRoute()
// 返回值是 ref，脚本中通过 .value 获取实际数据；不传参数，避免重复自动请求
const { sysInfo, depId, userName, roleNames, loginName, userId, loadSysInfo } = useSysInfo()

// 用户信息就绪后再挂载上传组件，避免查重/入库时 ownerDepartment 为空
const userInfoReady = ref(false)

onMounted(async () => {
  // 等待接口返回
  await loadSysInfo(route.query.sessionId)
  console.log('route.query.sessionId:', route.query.sessionId)
  console.log('sysInfo.value:', sysInfo.value)
  console.log('depId.value:', depId.value)
  console.log('loginName.value:', loginName.value)
  console.log('userName.value:', userName.value)
  console.log('userId.value:', userId.value)
  console.log('roleNames.value:', roleNames.value)
  if (!depId.value) console.warn('[Upload] depId 为空，查重与入库的 ownerDepartment 可能不正确')
  userInfoReady.value = true
})
</script>

<template>
  <div class="upload-page">
    <el-card shadow="never">
      <LargeFileUploader
        v-if="userInfoReady"
        :owner-department="depId"
        :owner-user="userId"
        :user-name="userName"
        :login-name="loginName"
      />
      <el-skeleton v-else :rows="6" animated />
    </el-card>
  </div>
</template>

<style scoped>
.upload-page {
  width: 100%;
}
</style>
