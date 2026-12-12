/** 只发送能力标识与公开参数。请求携带的会话信息由宿主管理。 */
export function createModuleClient(win: Window): {
  request(capability: string, query?: Record<string, string>): Promise<string>
  dispose(): void
}
