/**
 * HarmonyOS NEXT `minihbut://` 深链白名单安全校验与冷/热启动投递路由器（#1502）。
 *
 * 与前端 `apps/client/src/platform/deep_link.ts` 保持严格对称的安全边界：
 * 1. 仅允许 `minihbut://` 协议与明确白名单 host（`schedule`/`electricity`/`exam`/`notification`/`identity`/`student-auth`/`school-login`）；
 * 2. 拒绝超长 URL（>2048）、userinfo（`@`）、控制字符与空白注入，非法输入静默丢弃且绝不回显原始 URL；
 * 3. 冷启动（`EntryAbility.onCreate`）时将校验后的深链存入待消费队列，待 ArkWeb 挂载完毕由前端一次性消费；
 * 4. 热启动（`EntryAbility.onNewWant`）时通过 `dispatchEventToWeb` 实时推送 `harmony://deep-link` 事件。
 */
import { Want } from '@kit.AbilityKit';
import { webview } from '@kit.ArkWeb';
import { dispatchEventToWeb } from './JsBridgeProxy';

export const HARMONY_DEEP_LINK_EVENT: string = 'harmony://deep-link';
const MAX_DEEPLINK_LENGTH: number = 2048;

const ALLOWED_HOSTS: string[] = [
  'schedule',
  'electricity',
  'exam',
  'notification',
  'identity',
  'student-auth',
  'school-login'
];

export function sanitizeMiniHbutDeepLink(rawUrl: string): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_DEEPLINK_LENGTH) {
    return null;
  }
  if (/[\x00-\x1F\x7F\s]/.test(trimmed)) {
    return null;
  }
  if (!trimmed.toLowerCase().startsWith('minihbut://')) {
    return null;
  }
  const afterScheme = trimmed.substring('minihbut://'.length);
  const slashIdx = afterScheme.indexOf('/');
  const queryIdx = afterScheme.indexOf('?');
  const hashIdx = afterScheme.indexOf('#');
  let authorityEnd = afterScheme.length;
  if (slashIdx >= 0 && slashIdx < authorityEnd) authorityEnd = slashIdx;
  if (queryIdx >= 0 && queryIdx < authorityEnd) authorityEnd = queryIdx;
  if (hashIdx >= 0 && hashIdx < authorityEnd) authorityEnd = hashIdx;

  const authority = afterScheme.substring(0, authorityEnd);
  // 严禁 userinfo（@）与端口混淆
  if (authority.includes('@') || authority.includes(':')) {
    return null;
  }
  const host = authority.toLowerCase();
  let hostAllowed = false;
  for (let i = 0; i < ALLOWED_HOSTS.length; i++) {
    if (ALLOWED_HOSTS[i] === host) {
      hostAllowed = true;
      break;
    }
  }
  if (!hostAllowed) {
    return null;
  }
  return trimmed;
}

export function extractDeepLinkFromWant(want: Want | undefined | null): string | null {
  if (!want) {
    return null;
  }
  if (typeof want.uri === 'string' && want.uri.length > 0) {
    const validUri = sanitizeMiniHbutDeepLink(want.uri);
    if (validUri) {
      return validUri;
    }
  }
  const params = want.parameters;
  if (params) {
    const paramDeepLink = params['deepLink'];
    if (typeof paramDeepLink === 'string' && paramDeepLink.length > 0) {
      return sanitizeMiniHbutDeepLink(paramDeepLink);
    }
    const rawParams = params['params'];
    if (typeof rawParams === 'string' && rawParams.length > 0) {
      try {
        const parsed = JSON.parse(rawParams) as Record<string, Object>;
        const nested = parsed['deepLink'];
        if (typeof nested === 'string') {
          return sanitizeMiniHbutDeepLink(nested);
        }
      } catch {
        // 忽略非 JSON 参数
      }
    }
  }
  return null;
}

export class DeepLinkRouter {
  private static pendingQueue: Array<string> = [];

  public static enqueueColdStartWant(want: Want | undefined | null): boolean {
    const sanitized = extractDeepLinkFromWant(want);
    if (!sanitized) {
      return false;
    }
    if (DeepLinkRouter.pendingQueue.length >= 16) {
      DeepLinkRouter.pendingQueue.shift();
    }
    DeepLinkRouter.pendingQueue.push(sanitized);
    return true;
  }

  public static handleWarmWant(
    want: Want | undefined | null,
    controller: webview.WebviewController | null
  ): boolean {
    const sanitized = extractDeepLinkFromWant(want);
    if (!sanitized) {
      return false;
    }
    if (!controller) {
      DeepLinkRouter.pendingQueue.push(sanitized);
      return true;
    }
    dispatchEventToWeb(
      controller,
      HARMONY_DEEP_LINK_EVENT,
      JSON.stringify({ url: sanitized, delivery: 'warm' })
    );
    return true;
  }

  public static consumePendingDeepLinks(): Array<string> {
    if (DeepLinkRouter.pendingQueue.length === 0) {
      return [];
    }
    const snapshot = DeepLinkRouter.pendingQueue.slice();
    DeepLinkRouter.pendingQueue = [];
    return snapshot;
  }
}
