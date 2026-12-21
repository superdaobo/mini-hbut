/**
 * HarmonyOS NEXT HUKS（`@kit.UniversalKeystoreKit`）硬件级根密钥守护模块（#1501）。
 *
 * 职责：
 * - 在系统 TEE（可信执行环境）中初始化不可导出的 AES-256-GCM 应用根密钥锚点，
 *   为应用关键资产域提供设备绑定的硬件密钥状态校验与注销轮换能力；
 * - 全程密钥材料留在 HUKS TEE 内部，绝不导出原始字节，绝不写入 WebStorage 或沙箱普通文件。
 */
import { huks } from '@kit.UniversalKeystoreKit';

export const MINI_HBUT_HUKS_ROOT_ALIAS: string = 'com.hbut.mini.huks.vault_root.v1';

function buildGenerateRootKeyProperties(): Array<huks.HuksParam> {
  return [
    {
      tag: huks.HuksTag.HUKS_TAG_ALGORITHM,
      value: huks.HuksKeyAlg.HUKS_ALG_AES
    },
    {
      tag: huks.HuksTag.HUKS_TAG_KEY_SIZE,
      value: huks.HuksKeySize.HUKS_AES_KEY_SIZE_256
    },
    {
      tag: huks.HuksTag.HUKS_TAG_PURPOSE,
      value:
        huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_ENCRYPT |
        huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_DECRYPT
    },
    {
      tag: huks.HuksTag.HUKS_TAG_BLOCK_MODE,
      value: huks.HuksCipherMode.HUKS_MODE_GCM
    },
    {
      tag: huks.HuksTag.HUKS_TAG_PADDING,
      value: huks.HuksKeyPadding.HUKS_PADDING_NONE
    },
    {
      tag: huks.HuksTag.HUKS_TAG_AUTH_STORAGE_LEVEL,
      value: huks.HuksAuthStorageLevel.HUKS_AUTH_STORAGE_LEVEL_CE
    }
  ];
}

function buildQueryProperties(): Array<huks.HuksParam> {
  return [
    {
      tag: huks.HuksTag.HUKS_TAG_AUTH_STORAGE_LEVEL,
      value: huks.HuksAuthStorageLevel.HUKS_AUTH_STORAGE_LEVEL_CE
    }
  ];
}

export class HuksKeyGuard {
  private static rootKeyReady: boolean = false;

  public static isRootKeyReady(): boolean {
    return HuksKeyGuard.rootKeyReady;
  }

  /**
   * 校验或按需在 HUKS TEE 中生成不可导出的应用根密钥。
   */
  public static async ensureRootKeyReady(): Promise<boolean> {
    const queryOptions: huks.HuksOptions = {
      properties: buildQueryProperties()
    };
    try {
      const exists = await huks.isKeyItemExist(MINI_HBUT_HUKS_ROOT_ALIAS, queryOptions);
      if (exists) {
        HuksKeyGuard.rootKeyReady = true;
        return true;
      }
    } catch {
      // 不存在时继续执行生成
    }

    const genOptions: huks.HuksOptions = {
      properties: buildGenerateRootKeyProperties()
    };
    try {
      await huks.generateKeyItem(MINI_HBUT_HUKS_ROOT_ALIAS, genOptions);
      HuksKeyGuard.rootKeyReady = true;
      return true;
    } catch {
      HuksKeyGuard.rootKeyReady = false;
      return false;
    }
  }

  /**
   * 注销或用户触发「清除全部本地数据」时彻底销毁 HUKS 根密钥。
   */
  public static async resetRootKey(): Promise<boolean> {
    const options: huks.HuksOptions = {
      properties: buildQueryProperties()
    };
    try {
      const exists = await huks.isKeyItemExist(MINI_HBUT_HUKS_ROOT_ALIAS, options);
      if (exists) {
        await huks.deleteKeyItem(MINI_HBUT_HUKS_ROOT_ALIAS, options);
      }
      HuksKeyGuard.rootKeyReady = false;
      return true;
    } catch {
      return false;
    }
  }
}
