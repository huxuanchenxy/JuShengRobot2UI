import axios from './index'
import { baseUrl } from './baseUrl'

/**
 * 任务动作接口（对应后端 /taskaction 蓝图）
 * 响应统一 { code, data, message }，code=0 成功；axios 拦截器已直接返回 response.data。
 */
export default {
    list: () => axios.get(`${baseUrl}/taskaction/list`).then(res => res),
    get: (id) => axios.get(`${baseUrl}/taskaction/get`, { params: { id } }).then(res => res),
    add: (params) => axios.post(`${baseUrl}/taskaction/add`, params).then(res => res),
    update: (params) => axios.post(`${baseUrl}/taskaction/update`, params).then(res => res),
    remove: (id) => axios.post(`${baseUrl}/taskaction/delete`, { id }).then(res => res)
}
