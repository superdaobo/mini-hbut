/**
 * 宿舍电费余额桌面服务卡片（ArkUI Form，支持浅/深色自适应、低电告警、空态与 minihbut://electricity 深链唤醒，#1502）。
 */
const storageElectricity = new LocalStorage();

@Entry(storageElectricity)
@Component
struct ElectricityCard {
  @LocalStorageProp('hasData') hasData: boolean = false;
  @LocalStorageProp('roomLabel') roomLabel: string = '未绑定宿舍';
  @LocalStorageProp('quantityText') quantityText: string = '--';
  @LocalStorageProp('acQuantityText') acQuantityText: string = '';
  @LocalStorageProp('isLow') isLow: boolean = false;
  @LocalStorageProp('statusLabel') statusLabel: string = '打开应用同步宿舍电费';
  @LocalStorageProp('deepLink') deepLink: string = 'minihbut://electricity?source=widget';

  private openElectricityApp(): void {
    postCardAction(this, {
      action: 'router',
      abilityName: 'EntryAbility',
      params: {
        deepLink: this.deepLink
      }
    });
  }

  build() {
    Column({ space: 6 }) {
      Row() {
        Text('宿舍电费')
          .fontSize(13)
          .fontWeight(FontWeight.Bold)
          .fontColor($r('app.color.widget_text_primary'))
        Blank()
        Text(this.roomLabel)
          .fontSize(11)
          .fontColor($r('app.color.widget_text_secondary'))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
      }
      .width('100%')

      if (this.hasData) {
        Column({ space: 4 }) {
          Text(this.quantityText)
            .fontSize(24)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.isLow ? $r('app.color.widget_warn') : $r('app.color.widget_accent'))
          if (this.acQuantityText.length > 0) {
            Text(this.acQuantityText)
              .fontSize(11)
              .fontColor($r('app.color.widget_text_secondary'))
          }
          Text(this.statusLabel)
            .fontSize(11)
            .fontColor(this.isLow ? $r('app.color.widget_warn') : $r('app.color.widget_text_secondary'))
            .maxLines(1)
        }
        .width('100%')
        .layoutWeight(1)
        .justifyContent(FlexAlign.Center)
        .alignItems(HorizontalAlign.Start)
      } else {
        Column({ space: 4 }) {
          Text('未绑定宿舍电费')
            .fontSize(13)
            .fontWeight(FontWeight.Medium)
            .fontColor($r('app.color.widget_text_primary'))
          Text(this.statusLabel)
            .fontSize(11)
            .fontColor($r('app.color.widget_text_secondary'))
        }
        .width('100%')
        .layoutWeight(1)
        .justifyContent(FlexAlign.Center)
        .alignItems(HorizontalAlign.Center)
      }
    }
    .width('100%')
    .height('100%')
    .padding(12)
    .backgroundColor($r('app.color.widget_card_bg'))
    .onClick(() => {
      this.openElectricityApp();
    })
  }
}
