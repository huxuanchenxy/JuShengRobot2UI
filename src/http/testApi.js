import axios from './index'
import {
    baseUrl
} from './baseUrl'

export default {
    createConvertJob: (param) => {
        return axios.post(`${baseUrl}/task/convert`, param).then(res => res)
    },

}