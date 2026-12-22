import axios from './index'
import { baseUrl } from './baseUrl'

/**
 * 数据导出接口
 *   GET  /other/exports   与一组数据相关的导出记录（convert / merge）+ 当前导出状态
 *   POST /task/convert    建导出任务；单个数据已有成功产物时直接返回现成链接
 * 响应统一 { code, data, message }，code=0 成功；axios 拦截器已直接返回 response。
 */
export default {
    // datalistIds: string[] 勾选的数据 id
    getExports: (datalistIds) => axios.get(`${baseUrl}/other/exports`, {
        params: { datalistIds: (datalistIds || []).join(',') }
    }).then(res => res),

    // 导出：data = { datalistIds, taskType, reexport }
    export: (data) => axios.post(`${baseUrl}/task/convert`, data).then(res => res),

    // 重新合并：用各源当前最新的产物合成一份新的（旧的那条记录保留）
    merge: (datalistIds) => axios.post(`${baseUrl}/task/merge`, { datalistIds }).then(res => res)
}
