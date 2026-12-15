import axios from './index'
import {
    baseUrl
} from './baseUrl'

export default {
    // saveSysUser: params => {
    //     return axios.post(`${baseUrl}/SysUserAdd/SaveSysUser`,
    //         params,
    //     ).then(res => res)
    // }, 
    getSysInfo: (sessionId) => {
        return axios.get(`${baseUrl}/pointcloud/login-user`, {
            params: { sessionId }
        }).then(res => res)
    },
    // getFuncList: () => {
    //     return axios.get(`${baseUrl}/Sys/GetSysFuncList`).then(res => res.data)
    // },
    // addSysFuncList: (params) => {
    //     return axios.post(`${baseUrl}/Sys/AddSysFuncList`, params).then(res => res.data)
    // },

    // renameModule: params => {
    //     return axios.get(`${baseUrl}/Sys/Rename`, {
    //         params
    //     }).then(res => res.data)
    // },



}