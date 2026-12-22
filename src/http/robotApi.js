import axios from './index'
import { baseUrl } from './baseUrl'

/**
 * 机器人管理接口（对应后端 /robot 蓝图）
 * 主表 t_jiqirenguanli + 从表 t_jiqirenstream（一对多）。
 * 响应统一 { code, data, message }，code=0 成功；axios 拦截器已直接返回 response.data。
 */
export default {
    // 主表列表
    getList: () => axios.get(`${baseUrl}/robot/list`).then(res => res),
    add: (params) => axios.post(`${baseUrl}/robot/add`, params).then(res => res),
    update: (params) => axios.post(`${baseUrl}/robot/update`, params).then(res => res),
    remove: (id) => axios.post(`${baseUrl}/robot/delete`, { id }).then(res => res),
    removeBatch: (ids) => axios.post(`${baseUrl}/robot/delete-batch`, { ids }).then(res => res),
    // 名称查重：scope=robot(全局) / stream(同一机器人下)，id 用于编辑排除自身
    checkName: (params) => axios.post(`${baseUrl}/robot/check-name`, params).then(res => res),

    // 复制 / 导出 / 导入（含主从表）
    copy: (params) => axios.post(`${baseUrl}/robot/copy`, params).then(res => res),
    exportData: (ids) => axios.post(`${baseUrl}/robot/export`, { ids }).then(res => res),
    importData: (params) => axios.post(`${baseUrl}/robot/import`, params).then(res => res),

    // 从表：按主表业务 id 查询 / 增删改
    getStreams: (guanliId) => axios.get(`${baseUrl}/robot/streams`, {
        params: { guanliId }
    }).then(res => res),
    addStream: (params) => axios.post(`${baseUrl}/robot/stream-add`, params).then(res => res),
    updateStream: (params) => axios.post(`${baseUrl}/robot/stream-update`, params).then(res => res),
    removeStream: (id) => axios.post(`${baseUrl}/robot/stream-delete`, { id }).then(res => res),

    // 机器人图片上传：FormData(multipart/form-data)，返回相对路径 + 预览 url
    uploadImage: (file) => {
        const fd = new FormData()
        fd.append('file', file)
        return axios.post(`${baseUrl}/robot/upload-image`, fd, {
            headers: { 'Content-Type': 'multipart/form-data' }
        }).then(res => res)
    }
}
