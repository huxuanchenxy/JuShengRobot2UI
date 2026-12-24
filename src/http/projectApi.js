import axios from './index'
import { baseUrl } from './baseUrl'

/**
 * 项目列表及从表接口（对应后端 /project 蓝图）：
 *   t_xiangmuliebiao    项目主表
 *   t_xiangmuchengyuan  项目成员从表
 *   t_xiangmucaijixuqiu 项目采集需求从表
 * 响应统一 { code, data, message }，code=0 成功；axios 拦截器已直接返回 response.data。
 */
export default {
  list: (params = {}) => axios.get(`${baseUrl}/project/list`, { params }).then(res => res),
  get: (id) => axios.get(`${baseUrl}/project/get`, { params: { id } }).then(res => res),
  add: (data) => axios.post(`${baseUrl}/project/add`, data).then(res => res),
  update: (data) => axios.post(`${baseUrl}/project/update`, data).then(res => res),
  remove: (id) => axios.post(`${baseUrl}/project/delete`, { id }).then(res => res),
  users: (params = {}) => axios.get(`${baseUrl}/project/users`, { params }).then(res => res),
  demands: (params = {}) => axios.get(`${baseUrl}/project/demands`, { params }).then(res => res)
}
