<template>
    <div>
        About
    </div>
</template>

<script setup>
import { watch } from 'vue'
import { useRoute } from 'vue-router'
import { useSysInfo } from '../utils/useSysInfo'

const route = useRoute()
// 返回值是 ref，脚本中通过 .value 获取实际数据


onMounted(async () => {
    const route = useRoute()
    // 不传参数，避免重复自动请求
    const { sysInfo, depId, userName, roleNames,loginName, userId, loadSysInfo } = useSysInfo()

    // 等待接口返回
    await loadSysInfo(route.query.sessionId)
    console.log('route.query.sessionId:', route.query.sessionId)
    console.log('sysInfo.value:', sysInfo.value)
    console.log('depId.value:', depId.value)
    console.log('loginName.value:', loginName.value)
    console.log('userName.value:', userName.value)
    console.log('userId.value:', userId.value)
    console.log('roleNames.value:', roleNames.value)

})

// 数据请求完成后输出实际业务数据，而不是 ref 对象
// watch([sysInfo, depId], ([info, id]) => {
//     if (!info || Object.keys(info).length === 0) return
//     console.log('用户信息:', info)
//     console.log('部门ID:', id, '部门名称:', departmentName.value)
//     console.log('用户:', userName.value, '账号:', loginName.value)
//     console.log('手机号:', mobilePhone.value, '邮箱:', email.value)
//     console.log('职位:', jobTitle.value, '所属团队:', ownerTeam.value)
//     console.log('角色:', roles.value, '角色名称:', roleNames.value)
// }, { immediate: true })
</script>

<style lang="scss" scoped></style>