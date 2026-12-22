/**
 * HarmonyOS NEXT 免宽权文件导出与系统分享服务（`DocumentViewPicker` / `photoAccessHelper`，#1503）。
 *
 * 合规红线：
 * - 严禁申请 `ohos.permission.READ_MEDIA` / `WRITE_MEDIA` / `READ_IMAGEVIDEO` / `WRITE_IMAGEVIDEO` 等宽存储权限；
 * - 课表 ICS / JSON 备份通过系统 `DocumentViewPicker` 由用户显式授权保存位置；
 * - 成绩单/课表图片优先通过 `photoAccessHelper` 系统安全创建路径或 `DocumentViewPicker` 保存并支持系统分享。
 */
import { common } from '@kit.AbilityKit';
import { fileIo, picker } from '@kit.CoreFileKit';
import { photoAccessHelper } from '@kit.MediaLibraryKit';
import { util } from '@kit.ArkTS';

export interface FileExportRequest {
  fileName: string;
  mimeType: string;
  contentBase64: string;
  preferMedia?: boolean;
}

export interface FileExportResult {
  ok: boolean;
  canceled: boolean;
  uri?: string;
  savedTo: 'document_picker' | 'photo_album' | 'sandbox_cache' | 'none';
  error?: string;
}

function sanitizeFileName(raw: string, mimeType: string): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^A-Za-z0-9._\u4e00-\u9fa5-]/g, '_')
    .replace(/^[._]+|[._]+$/g, '');
  const lowerMime = String(mimeType ?? '').toLowerCase();
  const ext = lowerMime.includes('calendar') || lowerMime.includes('ics')
    ? '.ics'
    : lowerMime.includes('json')
      ? '.json'
      : lowerMime.includes('png')
        ? '.png'
        : lowerMime.includes('jpeg') || lowerMime.includes('jpg')
          ? '.jpg'
          : '.bin';
  const base = cleaned.length > 0 ? cleaned : `Mini-HBUT_Export${ext}`;
  return base.toLowerCase().endsWith(ext) ? base : `${base}${ext}`;
}

function decodeBase64Bytes(base64: string): Uint8Array {
  const helper = new util.Base64Helper();
  return helper.decodeSync(base64.trim());
}

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer as ArrayBuffer;
  }
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function writeBytesToUri(targetUri: string, bytes: Uint8Array): void {
  const file = fileIo.openSync(targetUri, fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.TRUNC);
  try {
    fileIo.writeSync(file.fd, toExactArrayBuffer(bytes));
  } finally {
    fileIo.closeSync(file);
  }
}

export class FileExportService {
  private static abilityContext: common.UIAbilityContext | null = null;

  public static attachAbilityContext(context: common.UIAbilityContext): void {
    FileExportService.abilityContext = context;
  }

  public static async exportFile(req: FileExportRequest): Promise<FileExportResult> {
    const ctx = FileExportService.abilityContext;
    if (!ctx) {
      return { ok: false, canceled: false, savedTo: 'none', error: 'HarmonyOS 导出上下文尚未就绪' };
    }

    let bytes: Uint8Array;
    try {
      bytes = decodeBase64Bytes(req.contentBase64);
    } catch (err) {
      return { ok: false, canceled: false, savedTo: 'none', error: `Base64 解码失败: ${String(err)}` };
    }

    const safeName = sanitizeFileName(req.fileName, req.mimeType);
    const isImage = req.preferMedia === true || req.mimeType.toLowerCase().startsWith('image/');

    // 图片导出：优先尝试系统 photoAccessHelper 免宽权创建相册保存弹窗，不可用时无缝回退 DocumentViewPicker
    if (isImage) {
      try {
        const phHelper = photoAccessHelper.getPhotoAccessHelper(ctx);
        const ext = safeName.toLowerCase().endsWith('.jpg') ? 'jpg' : 'png';
        const sandboxTmp = `${ctx.cacheDir}/${safeName}`;
        const tmpFile = fileIo.openSync(
          sandboxTmp,
          fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC
        );
        try {
          fileIo.writeSync(tmpFile.fd, toExactArrayBuffer(bytes));
        } finally {
          fileIo.closeSync(tmpFile);
        }

        const photoUris = await phHelper.showAssetsCreationDialog(
          [`file://${sandboxTmp}`],
          [
            {
              title: safeName.replace(/\.[^.]+$/, ''),
              fileNameExtension: ext,
              photoType: photoAccessHelper.PhotoType.IMAGE,
              subtype: photoAccessHelper.PhotoSubtype.DEFAULT
            }
          ]
        );
        if (Array.isArray(photoUris) && photoUris.length > 0) {
          writeBytesToUri(photoUris[0], bytes);
          return { ok: true, canceled: false, uri: photoUris[0], savedTo: 'photo_album' };
        }
        return { ok: true, canceled: true, savedTo: 'none' };
      } catch {
        // 部分设备/无相册对话授权时平滑回退到 DocumentViewPicker
      }
    }

    // 文档/课表 ICS/JSON/图片兜底：系统 DocumentViewPicker 免宽权保存
    try {
      const saveOptions = new picker.DocumentSaveOptions();
      saveOptions.newFileNames = [safeName];
      const documentPicker = new picker.DocumentViewPicker(ctx);
      const uris = await documentPicker.save(saveOptions);
      if (!Array.isArray(uris) || uris.length === 0) {
        return { ok: true, canceled: true, savedTo: 'none' };
      }
      writeBytesToUri(uris[0], bytes);
      return { ok: true, canceled: false, uri: uris[0], savedTo: 'document_picker' };
    } catch (err) {
      return { ok: false, canceled: false, savedTo: 'none', error: `系统文件保存失败: ${String(err)}` };
    }
  }
}
