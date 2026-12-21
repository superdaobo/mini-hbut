/**
 * Mini-HBUT HarmonyOS NEXT 桌面服务卡片扩展入口（`FormExtensionAbility`，#1502）。
 *
 * 统一承接 3 类原生桌面服务卡片（今日课程 / 宿舍电费 / 近期考试）的创建、定时更新、
 * 手动刷新与移除生命周期，并与 `WidgetSnapshotStore`（Preferences）保持单一事实源。
 */
import { Want } from '@kit.AbilityKit';
import { formBindingData, FormExtensionAbility, formInfo } from '@kit.FormKit';
import {
  FORM_NAME_SCHEDULE,
  WidgetSnapshotStore
} from '../widget/WidgetSnapshotStore';

export default class EntryFormAbility extends FormExtensionAbility {
  onAddForm(want: Want): formBindingData.FormBindingData {
    const params = want.parameters;
    const formId = params ? String(params[formInfo.FormParam.IDENTITY_KEY] ?? '') : '';
    const formName = params
      ? String(params[formInfo.FormParam.NAME_KEY] ?? FORM_NAME_SCHEDULE)
      : FORM_NAME_SCHEDULE;

    if (formId.length > 0) {
      WidgetSnapshotStore.registerForm(this.context, formId, formName);
    }
    return WidgetSnapshotStore.buildBindingDataForForm(this.context, formName);
  }

  onUpdateForm(formId: string): void {
    // 按注册表中的 formId -> formName 精确刷新对应卡片，杜绝电费/考试卡片被课表数据覆写
    WidgetSnapshotStore.refreshSingleForm(this.context, formId);
  }

  onFormEvent(_formId: string, _message: string): void {
    WidgetSnapshotStore.refreshRegisteredForms(this.context);
  }

  onRemoveForm(formId: string): void {
    if (formId.length > 0) {
      WidgetSnapshotStore.unregisterForm(this.context, formId);
    }
  }

  onAcquireFormState(_want: Want): formInfo.FormState {
    return formInfo.FormState.READY;
  }
}
