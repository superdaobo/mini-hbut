import type { RequestHandler } from 'express'
import { createNodeAuth, type NodeOptions, type NodeRequest } from '@mini-hbut/campus-sdk/server'

// 此处理器必须挂在 requireSession 之后。
const readProfile: RequestHandler = (req, res) => {
  const { open_id, profile } = (req as NodeRequest).campus
  res.json({ open_id, profile })
}

export async function profileHandlers(options: NodeOptions): Promise<RequestHandler[]> {
  const auth = await createNodeAuth(options)
  return [auth.requireSession, readProfile]
}
