import axios from './index'
import { baseUrl } from './baseUrl'

/**
 * 采集需求接口（对应后端 /collectdemand 蓝图，t_caijixuqiu）
 * 响应统一 { code, data, message }，code=0 成功；axios 拦截器已直接返回 response.data。
 */
export default {
  list: () => axios.get(`${baseUrl}/collectdemand/list`).then(res => res),
  get: (id) => axios.get(`${baseUrl}/collectdemand/get`, { params: { id } }).then(res => res),
  add: (data) => axios.post(`${baseUrl}/collectdemand/add`, data).then(res => res),
  update: (data) => axios.post(`${baseUrl}/collectdemand/update`, data).then(res => res),
  remove: (id) => axios.post(`${baseUrl}/collectdemand/delete`, { id }).then(res => res),
  exportData: (ids = []) => axios.post(`${baseUrl}/collectdemand/export`, { ids }).then(res => res),
  importData: (data) => axios.post(`${baseUrl}/collectdemand/import`, data).then(res => res)
}
