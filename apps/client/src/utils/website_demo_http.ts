import { errorMessage, mockError, mockResponse, type JsonObject } from './axios_adapter/bridge'
import { resolveTestAccountHttpResponse } from './test_account_fixtures.js'

// 仅供官网构建替换请求分发器。保留客户端相同的演示数据、响应结构及未知路由拦截。
function request(method: 'get' | 'post') {
  return async (url: string, data: JsonObject = {}) => {
    try {
      return mockResponse(resolveTestAccountHttpResponse(method, url, data) ?? {
        success: false, demo_disabled: true, error: '未知测试账号 HTTP 请求已拦截'
      })
    } catch (error) {
      throw mockError(errorMessage(error))
    }
  }
}

export const get = request('get')
export const post = request('post')
