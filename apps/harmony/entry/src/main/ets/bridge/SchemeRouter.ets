/**
 * ArkWeb 自定义安全 Scheme（`minihbut-app://localhost`）与进程内桥接路由器（#1500）。
 *
 * 职责：
 * 1. 注册自定义安全 Scheme，彻底避免 `file://` CORS / localStorage 限制；
 * 2. 静态资源离线直读应用内置 `$rawfile('web/...')`，实现冷启动秒开与离线可用（杜绝远程 H5 套壳）；
 * 3. 本地桥接路径经 `NativeCoreBridge.dispatchSchemeRequest` 内存直通 Rust `InMemorySchemeBridge`，
 *    全程零明文 TCP 回环端口暴露；
 * 4. 严格拦截路径穿越（`..` / `%2e` / `\`）并附加最小安全响应头。
 */
import { common } from '@kit.AbilityKit';
import { util } from '@kit.ArkTS';
import { webview } from '@kit.ArkWeb';
import { NativeCoreBridge } from './NativeCoreBridge';

export const HARMONY_SCHEME: string = 'minihbut-app';
export const HARMONY_HOST: string = 'localhost';
export const HARMONY_ORIGIN: string = `${HARMONY_SCHEME}://${HARMONY_HOST}`;
export const HARMONY_ENTRY_URL: string = `${HARMONY_ORIGIN}/index.html`;
export const RAWFILE_WEB_ROOT: string = 'web';

const BRIDGE_PATH_PREFIXES: string[] = [
  '/bridge/',
  '/api-bridge/',
  '/health',
  '/exports/',
  '/school-website',
  '/reserve-embed',
  '/campus-guide/',
  '/campus-map/',
  '/towergo/',
  '/proxy/video',
  '/resource_share/',
  '/semesters',
  '/qxzkb/',
  '/library/',
  '/electricity_query_account',
  '/fetch_transaction_history',
  '/one_code_token',
  '/campus_code/'
];

let schemesRegistered: boolean = false;

export function registerCustomSchemes(): void {
  if (schemesRegistered) {
    return;
  }
  const scheme: webview.WebCustomScheme = {
    schemeName: HARMONY_SCHEME,
    isSupportCORS: true,
    isSupportFetch: true,
    isStandard: true,
    isLocal: false,
    isDisplayIsolated: false,
    isSecure: true,
    isCspBypassing: false
  };
  webview.WebviewController.customizeSchemes([scheme]);
  schemesRegistered = true;
}

export function isBridgePath(pathname: string): boolean {
  for (let i = 0; i < BRIDGE_PATH_PREFIXES.length; i++) {
    const prefix = BRIDGE_PATH_PREFIXES[i];
    if (pathname === prefix || pathname.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

export function sanitizeRawfilePath(rawPathname: string): string | null {
  const lower = rawPathname.toLowerCase();
  if (
    lower.includes('..') ||
    lower.includes('\\') ||
    lower.includes('%2e') ||
    lower.includes('%5c') ||
    lower.includes('\0')
  ) {
    return null;
  }
  let cleaned = rawPathname.trim();
  while (cleaned.startsWith('/')) {
    cleaned = cleaned.substring(1);
  }
  if (cleaned.length === 0 || cleaned.endsWith('/')) {
    return `${cleaned}index.html`;
  }
  return cleaned;
}

export function inferMimeType(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'text/html; charset=utf-8';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'application/javascript; charset=utf-8';
  if (lower.endsWith('.css')) return 'text/css; charset=utf-8';
  if (lower.endsWith('.json')) return 'application/json; charset=utf-8';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.ico')) return 'image/x-icon';
  if (lower.endsWith('.woff2')) return 'font/woff2';
  if (lower.endsWith('.woff')) return 'font/woff';
  if (lower.endsWith('.ttf')) return 'font/ttf';
  if (lower.endsWith('.wasm')) return 'application/wasm';
  if (lower.endsWith('.ics')) return 'text/calendar; charset=utf-8';
  if (lower.endsWith('.txt')) return 'text/plain; charset=utf-8';
  return 'application/octet-stream';
}

function splitUrlPathAndQuery(rawUrl: string): string {
  const prefix = `${HARMONY_ORIGIN}`;
  if (!rawUrl.startsWith(prefix)) {
    return '/';
  }
  const rest = rawUrl.substring(prefix.length);
  const hashIdx = rest.indexOf('#');
  const withoutHash = hashIdx >= 0 ? rest.substring(0, hashIdx) : rest;
  return withoutHash.length > 0 ? withoutHash : '/';
}

function extractPathname(pathAndQuery: string): string {
  const qIdx = pathAndQuery.indexOf('?');
  return qIdx >= 0 ? pathAndQuery.substring(0, qIdx) : pathAndQuery;
}

function isTextLikeMime(mime: string): boolean {
  const lower = mime.toLowerCase();
  return (
    lower.startsWith('text/') ||
    lower.includes('javascript') ||
    lower.includes('json') ||
    lower.includes('xml') ||
    lower.includes('svg')
  );
}

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer as ArrayBuffer;
  }
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function setHeaderSafely(
  response: webview.WebSchemeHandlerResponse,
  name: string,
  value: string
): void {
  const cleanName = String(name ?? '').trim();
  const cleanValue = String(value ?? '');
  if (cleanName.length === 0) {
    return;
  }
  try {
    response.setHeaderByName(cleanName, cleanValue, true);
  } catch {
    // 忽略个别不允许覆盖的底层响应头，避免中断正常响应
  }
}

function finishTextResponse(
  handler: webview.WebResourceHandler,
  status: number,
  statusText: string,
  contentType: string,
  body: string
): void {
  const response = new webview.WebSchemeHandlerResponse();
  response.setStatus(status);
  response.setStatusText(statusText);
  response.setMimeType(contentType.split(';')[0].trim());
  response.setEncoding('utf-8');
  setHeaderSafely(response, 'Content-Type', contentType);
  setHeaderSafely(response, 'X-Content-Type-Options', 'nosniff');
  setHeaderSafely(response, 'Access-Control-Allow-Origin', HARMONY_ORIGIN);
  const encoder = new util.TextEncoder();
  const bytes = encoder.encodeInto(body);
  handler.didReceiveResponse(response);
  if (bytes.byteLength > 0) {
    handler.didReceiveResponseBody(toExactArrayBuffer(bytes));
  }
  handler.didFinish();
}

const MAX_BRIDGE_BODY_BYTES: number = 4 * 1024 * 1024;

function normalizeBridgeForwardPath(pathAndQuery: string): string {
  if (pathAndQuery.startsWith('/api-bridge/')) {
    return pathAndQuery.substring('/api-bridge'.length);
  }
  if (pathAndQuery.startsWith('/bridge/')) {
    return pathAndQuery.substring('/bridge'.length);
  }
  return pathAndQuery;
}

async function readHttpBodyStreamBase64(
  stream: webview.WebHttpBodyStream | null | undefined,
  base64Helper: util.Base64Helper
): Promise<string | undefined> {
  if (!stream) {
    return undefined;
  }
  try {
    await stream.initialize();
    const totalSize = stream.getSize();
    const sizeToRead = totalSize > 0 ? Math.min(totalSize, MAX_BRIDGE_BODY_BYTES) : 64 * 1024;
    if (sizeToRead <= 0) {
      return undefined;
    }
    const buf = await stream.read(sizeToRead);
    if (!buf || buf.byteLength === 0) {
      return undefined;
    }
    return base64Helper.encodeToStringSync(new Uint8Array(buf));
  } catch {
    return undefined;
  }
}

export function createHarmonySchemeHandler(
  context: common.UIAbilityContext
): webview.WebSchemeHandler {
  const schemeHandler = new webview.WebSchemeHandler();
  const base64Helper = new util.Base64Helper();

  schemeHandler.onRequestStart(
    (request: webview.WebSchemeHandlerRequest, resourceHandler: webview.WebResourceHandler): boolean => {
      const url = request.getRequestUrl();
      if (!url.startsWith(`${HARMONY_ORIGIN}/`) && url !== HARMONY_ORIGIN) {
        return false;
      }

      const pathAndQuery = splitUrlPathAndQuery(url);
      const pathname = extractPathname(pathAndQuery);

      // 1. 桥接路由：内存态直通 Rust InMemorySchemeBridge（零明文 TCP 端口）
      if (isBridgePath(pathname)) {
        const headers: Record<string, string> = {};
        const reqHeaders = request.getHeader();
        for (let i = 0; i < reqHeaders.length; i++) {
          headers[reqHeaders[i].headerKey] = reqHeaders[i].headerValue;
        }
        const method = request.getRequestMethod() || 'GET';
        const forwardPath = normalizeBridgeForwardPath(pathAndQuery);

        readHttpBodyStreamBase64(request.getHttpBodyStream(), base64Helper)
          .then((bodyBase64) => {
            return NativeCoreBridge.dispatchSchemeRequest({
              method,
              path: forwardPath,
              headers,
              bodyBase64
            });
          })
          .then((envelope) => {
            if (!envelope.ok || !envelope.data) {
              finishTextResponse(
                resourceHandler,
                500,
                'Internal Server Error',
                'application/json; charset=utf-8',
                JSON.stringify({
                  success: false,
                  error: envelope.error ?? '内存态桥接路由调用失败'
                })
              );
              return;
            }
            const data = envelope.data;
            const resp = new webview.WebSchemeHandlerResponse();
            const mime = (data.contentType || 'application/octet-stream').split(';')[0].trim();
            resp.setStatus(data.status);
            resp.setStatusText(data.status >= 200 && data.status < 300 ? 'OK' : 'Error');
            resp.setMimeType(mime);
            if (isTextLikeMime(mime)) {
              resp.setEncoding('utf-8');
            }
            const respKeys = Object.keys(data.headers);
            for (let i = 0; i < respKeys.length; i++) {
              const k = respKeys[i];
              setHeaderSafely(resp, k, data.headers[k]);
            }
            setHeaderSafely(resp, 'X-Content-Type-Options', 'nosniff');
            setHeaderSafely(resp, 'Access-Control-Allow-Origin', HARMONY_ORIGIN);
            const hasBody = typeof data.bodyBase64 === 'string' && data.bodyBase64.length > 0;
            const bodyBytes = hasBody ? base64Helper.decodeSync(data.bodyBase64) : new Uint8Array(0);
            resourceHandler.didReceiveResponse(resp);
            if (bodyBytes.byteLength > 0) {
              resourceHandler.didReceiveResponseBody(toExactArrayBuffer(bodyBytes));
            }
            resourceHandler.didFinish();
          })
          .catch((err: Object) => {
            finishTextResponse(
              resourceHandler,
              502,
              'Bad Gateway',
              'application/json; charset=utf-8',
              JSON.stringify({ success: false, error: String(err) })
            );
          });
        return true;
      }

      // 2. Vue 3 静态离线产物：严格拦截路径穿越并读取 $rawfile('web/...')
      const relativePath = sanitizeRawfilePath(pathname);
      if (relativePath === null) {
        finishTextResponse(
          resourceHandler,
          400,
          'Bad Request',
          'text/plain; charset=utf-8',
          'Invalid offline resource path'
        );
        return true;
      }

      const tryReadRawfile = (rel: string): Promise<Uint8Array> => {
        return context.resourceManager.getRawFileContent(`${RAWFILE_WEB_ROOT}/${rel}`);
      };

      const serveRawBytes = (servedPath: string, bytes: Uint8Array): void => {
        const mime = inferMimeType(servedPath);
        const mimeBase = mime.split(';')[0].trim();
        const resp = new webview.WebSchemeHandlerResponse();
        resp.setStatus(200);
        resp.setStatusText('OK');
        resp.setMimeType(mimeBase);
        if (isTextLikeMime(mimeBase)) {
          resp.setEncoding('utf-8');
        }
        setHeaderSafely(resp, 'Content-Type', mime);
        setHeaderSafely(resp, 'X-Content-Type-Options', 'nosniff');
        setHeaderSafely(resp, 'Access-Control-Allow-Origin', HARMONY_ORIGIN);
        setHeaderSafely(
          resp,
          'Cache-Control',
          servedPath === 'index.html' ? 'no-cache' : 'public, max-age=31536000, immutable'
        );
        resourceHandler.didReceiveResponse(resp);
        if (bytes.byteLength > 0) {
          resourceHandler.didReceiveResponseBody(toExactArrayBuffer(bytes));
        }
        resourceHandler.didFinish();
      };

      tryReadRawfile(relativePath)
        .then((bytes) => {
          serveRawBytes(relativePath, bytes);
        })
        .catch(() => {
          // SPA History Fallback：无扩展名路由回退到离线 index.html，带扩展名缺失则返回 404
          const hasExtension = relativePath.lastIndexOf('.') > relativePath.lastIndexOf('/');
          if (hasExtension) {
            finishTextResponse(
              resourceHandler,
              404,
              'Not Found',
              'text/plain; charset=utf-8',
              `Offline asset not found: ${relativePath}`
            );
            return;
          }
          tryReadRawfile('index.html')
            .then((indexBytes) => {
              serveRawBytes('index.html', indexBytes);
            })
            .catch(() => {
              finishTextResponse(
                resourceHandler,
                503,
                'Service Unavailable',
                'text/plain; charset=utf-8',
                'Offline web bundle missing. Run node scripts/sync_harmony_assets.mjs first.'
              );
            });
        });

      return true;
    }
  );

  return schemeHandler;
}
