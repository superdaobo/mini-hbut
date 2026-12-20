import { detectRuntime } from './runtime'
import type { NativeBaseDirectory } from './types'

const UNSUPPORTED_FS_MESSAGE = '当前运行时不支持本地受控文件系统操作'

type TauriFsModule = typeof import('@tauri-apps/plugin-fs')

const loadTauriFs = async (): Promise<TauriFsModule> => {
  if (detectRuntime() !== 'tauri') {
    throw new Error(UNSUPPORTED_FS_MESSAGE)
  }
  return import('@tauri-apps/plugin-fs')
}

const mapBaseDir = (fsMod: TauriFsModule, baseDir?: NativeBaseDirectory) => {
  if (!baseDir) return undefined
  if (baseDir === 'AppData') return fsMod.BaseDirectory.AppData
  if (baseDir === 'AppCache') return fsMod.BaseDirectory.AppCache
  return undefined
}

export const isNativeFsSupported = (): boolean => detectRuntime() === 'tauri'

export const nativeFsMkdir = async (
  path: string,
  options?: { baseDir?: NativeBaseDirectory; recursive?: boolean }
): Promise<void> => {
  const fsMod = await loadTauriFs()
  const baseDir = mapBaseDir(fsMod, options?.baseDir)
  await fsMod.mkdir(path, {
    ...(baseDir !== undefined ? { baseDir } : {}),
    ...(options?.recursive !== undefined ? { recursive: options.recursive } : {})
  })
}

export const nativeFsExists = async (
  path: string,
  options?: { baseDir?: NativeBaseDirectory }
): Promise<boolean> => {
  const fsMod = await loadTauriFs()
  const baseDir = mapBaseDir(fsMod, options?.baseDir)
  return fsMod.exists(path, baseDir !== undefined ? { baseDir } : undefined)
}

export const nativeFsReadTextFile = async (
  path: string,
  options?: { baseDir?: NativeBaseDirectory }
): Promise<string> => {
  const fsMod = await loadTauriFs()
  const baseDir = mapBaseDir(fsMod, options?.baseDir)
  return fsMod.readTextFile(path, baseDir !== undefined ? { baseDir } : undefined)
}

export const nativeFsWriteTextFile = async (
  path: string,
  content: string,
  options?: { baseDir?: NativeBaseDirectory }
): Promise<void> => {
  const fsMod = await loadTauriFs()
  const baseDir = mapBaseDir(fsMod, options?.baseDir)
  await fsMod.writeTextFile(path, content, baseDir !== undefined ? { baseDir } : undefined)
}

export const nativeFsReadBinaryFile = async (
  path: string,
  options?: { baseDir?: NativeBaseDirectory }
): Promise<Uint8Array> => {
  const fsMod = await loadTauriFs()
  const baseDir = mapBaseDir(fsMod, options?.baseDir)
  return fsMod.readFile(path, baseDir !== undefined ? { baseDir } : undefined)
}

export const nativeFsWriteBinaryFile = async (
  path: string,
  bytes: Uint8Array,
  options?: { baseDir?: NativeBaseDirectory }
): Promise<void> => {
  const fsMod = await loadTauriFs()
  const baseDir = mapBaseDir(fsMod, options?.baseDir)
  await fsMod.writeFile(path, bytes, baseDir !== undefined ? { baseDir } : undefined)
}

export const nativeFsCopyFile = async (
  fromPath: string,
  toPath: string,
  options?: { fromPathBaseDir?: NativeBaseDirectory; toPathBaseDir?: NativeBaseDirectory }
): Promise<void> => {
  const fsMod = await loadTauriFs()
  const fromPathBaseDir = mapBaseDir(fsMod, options?.fromPathBaseDir)
  const toPathBaseDir = mapBaseDir(fsMod, options?.toPathBaseDir)
  await fsMod.copyFile(fromPath, toPath, {
    ...(fromPathBaseDir !== undefined ? { fromPathBaseDir } : {}),
    ...(toPathBaseDir !== undefined ? { toPathBaseDir } : {})
  })
}

export const nativeFsRemove = async (
  path: string,
  options?: { baseDir?: NativeBaseDirectory; recursive?: boolean }
): Promise<void> => {
  const fsMod = await loadTauriFs()
  const baseDir = mapBaseDir(fsMod, options?.baseDir)
  await fsMod.remove(path, {
    ...(baseDir !== undefined ? { baseDir } : {}),
    ...(options?.recursive !== undefined ? { recursive: options.recursive } : {})
  })
}
