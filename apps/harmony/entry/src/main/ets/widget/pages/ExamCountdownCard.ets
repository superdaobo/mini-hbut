/**
 * 近期考试倒计时桌面服务卡片（ArkUI Form，支持浅/深色自适应、空态兜底与 minihbut://exam 深链唤醒，#1502）。
 */
const storageExam = new LocalStorage();

@Entry(storageExam)
@Component
struct ExamCountdownCard {
  @LocalStorageProp('hasData') hasData: boolean = false;
  @LocalStorageProp('daysLeftText') daysLeftText: string = '--';
  @LocalStorageProp('nextCourseName') nextCourseName: string = '近期暂无考试安排';
  @LocalStorageProp('nextDetailText') nextDetailText: string = '打开应用同步最新考务';
  @LocalStorageProp('emptyText') emptyText: string = '近期暂无考试安排';
  @LocalStorageProp('deepLink') deepLink: string = 'minihbut://exam?source=widget';

  private openExamApp(): void {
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
        Text('考试倒计时')
          .fontSize(13)
          .fontWeight(FontWeight.Bold)
          .fontColor($r('app.color.widget_text_primary'))
        Blank()
        if (this.hasData) {
          Text(this.daysLeftText)
            .fontSize(12)
            .fontWeight(FontWeight.Bold)
            .fontColor($r('app.color.widget_accent'))
        }
      }
      .width('100%')

      if (this.hasData) {
        Column({ space: 4 }) {
          Text(this.nextCourseName)
            .fontSize(14)
            .fontWeight(FontWeight.Bold)
            .fontColor($r('app.color.widget_text_primary'))
            .maxLines(2)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
          Text(this.nextDetailText)
            .fontSize(11)
            .fontColor($r('app.color.widget_text_secondary'))
            .maxLines(2)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
        }
        .width('100%')
        .layoutWeight(1)
        .justifyContent(FlexAlign.Center)
        .alignItems(HorizontalAlign.Start)
      } else {
        Column({ space: 4 }) {
          Text(this.emptyText)
            .fontSize(13)
            .fontWeight(FontWeight.Medium)
            .fontColor($r('app.color.widget_text_primary'))
          Text(this.nextDetailText)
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
      this.openExamApp();
    })
  }
}
