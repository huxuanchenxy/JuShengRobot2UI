import { defineStore } from 'pinia'

export const mainStore = defineStore('mainStore', {
    state: () => ({
        // 保存接口 data 中的用户信息，不保存最外层响应包
        sysInfo: {},
        sessionId: '',
        loading: false,
        loadError: ''
    }),
    getters: {
        // 兼容原有 depId 命名
        depId: state => state.sysInfo.departmentId || '',
        departmentId: state => state.sysInfo.departmentId || '',
        departmentName: state => state.sysInfo.departmentName || '',
        userId: state => state.sysInfo.userId || '',
        userName: state => state.sysInfo.userName || '',
        loginName: state => state.sysInfo.loginName || '',
        mobilePhone: state => state.sysInfo.mobilePhone || '',
        email: state => state.sysInfo.email || '',
        jobTitle: state => state.sysInfo.jobTitle || '',
        ownerTeam: state => state.sysInfo.ownerTeam || '',
        roles: state => Array.isArray(state.sysInfo.roles) ? state.sysInfo.roles : [],
        roleNames: state => (Array.isArray(state.sysInfo.roles) ? state.sysInfo.roles : [])
            .map(role => role?.roleName)
            .filter(Boolean)
    }
})
