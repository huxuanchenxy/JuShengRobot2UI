import { ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import sysApi from '../http/sysApi'
import { mainStore } from '../store'

/**
 * 公共登录用户信息 Hook
 * 返回值均为 ref，脚本中使用 .value，模板中可直接解构使用。
 * @param {string | Ref<string> | (() => string)} sessionIdSource sessionId，支持响应式变化；不传则只手动调用 loadSysInfo(sessionId)
 */
export function useSysInfo(sessionIdSource) {
    const store = mainStore()
    const {
        sysInfo, sessionId: currentSessionId, depId, departmentId, departmentName,
        userId, userName, loginName, mobilePhone, email, jobTitle, ownerTeam,
        roles, roleNames, loading, loadError
    } = storeToRefs(store)
    const requestId = ref(0)

    const resolveSessionId = () => {
        if (typeof sessionIdSource === 'function') {
            return sessionIdSource() || ''
        }
        if (sessionIdSource && typeof sessionIdSource === 'object' && 'value' in sessionIdSource) {
            return sessionIdSource.value || ''
        }
        return sessionIdSource || ''
    }

    const loadSysInfo = async (sessionIdOverride) => {
        const nextSessionId = String(sessionIdOverride ?? resolveSessionId()).trim()
        if (!nextSessionId) {
            return null
        }

        const currentRequestId = ++requestId.value
        loading.value = true
        loadError.value = ''

        try {
            const res = await sysApi.getSysInfo(nextSessionId)
            // 避免旧请求覆盖新 sessionId 的数据
            if (currentRequestId !== requestId.value) {
                return null
            }

            // 接口响应结构：{ code, data, error, message }
            if (res?.code !== 200 || res?.error || !res?.data) {
                throw new Error(res?.message || res?.error || '获取用户信息失败')
            }

            store.sessionId = nextSessionId
            sysInfo.value = res.data
            return res.data
        } catch (error) {
            if (currentRequestId === requestId.value) {
                loadError.value = error?.message || '获取用户信息失败'
                store.sessionId = nextSessionId
                sysInfo.value = {}
            }
            return null
        } finally {
            if (currentRequestId === requestId.value) {
                loading.value = false
            }
        }
    }

    if (sessionIdSource !== undefined) {
        watch(() => resolveSessionId(), loadSysInfo, { immediate: true })
    }

    return {
        sysInfo,
        sessionId: currentSessionId,
        depId,
        departmentId,
        departmentName,
        userId,
        userName,
        loginName,
        mobilePhone,
        email,
        jobTitle,
        ownerTeam,
        roles,
        roleNames,
        loading,
        loadError,
        loadSysInfo
    }
}
