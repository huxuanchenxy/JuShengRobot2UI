import axios from './index'
import {
    baseUrl
} from './baseUrl'

/**
 * 数据字典接口（对应后端 /dict 蓝图）
 * 后端响应统一为 { code, data, message }，code=0 成功；
 * axios 响应拦截器已直接返回 response.data，故这里不再取 .data。
 */
export default {
    // 字典项列表，可按 dictType 过滤
    getList: (dictType) => {
        return axios.get(`${baseUrl}/dict/list`, {
            params: dictType ? { dictType } : {}
        }).then(res => res)
    },
    // 所有已有字典类型（去重，供筛选下拉）
    getTypes: () => {
        return axios.get(`${baseUrl}/dict/types`).then(res => res)
    },
    // 按 id 查询单条
    getById: (id) => {
        return axios.get(`${baseUrl}/dict/get`, {
            params: { id }
        }).then(res => res)
    },
    // 新增
    add: (params) => {
        return axios.post(`${baseUrl}/dict/add`, params).then(res => res)
    },
    // 修改
    update: (params) => {
        return axios.post(`${baseUrl}/dict/update`, params).then(res => res)
    },
    // 删除（逻辑删除）
    remove: (id) => {
        return axios.post(`${baseUrl}/dict/delete`, { id }).then(res => res)
    }
}
