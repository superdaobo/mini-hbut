/**
 * 今日课程桌面服务卡片（ArkUI Form，支持浅/深色自适应、无课空态与 minihbut://schedule 深链唤醒，#1502）。
 */
interface CardCourseRow {
  name: string;
  timeText: string;
  location: string;
  periodStart: number;
}

const storageSchedule = new LocalStorage();

@Entry(storageSchedule)
@Component
struct TodayScheduleCard {
  @LocalStorageProp('hasData') hasData: boolean = false;
  @LocalStorageProp('dateLabel') dateLabel: string = '今日课程';
  @LocalStorageProp('weekLabel') weekLabel: string = '';
  @LocalStorageProp('courses') courses: Array<CardCourseRow> = [];
  @LocalStorageProp('emptyText') emptyText: string = '今日无课，放松一下';
  @LocalStorageProp('deepLink') deepLink: string = 'minihbut://schedule?source=widget';

  private openScheduleApp(): void {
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
        Text(this.dateLabel)
          .fontSize(13)
          .fontWeight(FontWeight.Bold)
          .fontColor($r('app.color.widget_text_primary'))
        Blank()
        if (this.weekLabel.length > 0) {
          Text(this.weekLabel)
            .fontSize(11)
            .fontColor($r('app.color.widget_accent'))
        }
      }
      .width('100%')

      if (this.hasData && this.courses.length > 0) {
        Column({ space: 4 }) {
          ForEach(this.courses, (item: CardCourseRow) => {
            Row({ space: 6 }) {
              Column()
                .width(3)
                .height(26)
                .borderRadius(2)
                .backgroundColor($r('app.color.widget_accent'))
              Column({ space: 2 }) {
                Text(item.name)
                  .fontSize(12)
                  .fontWeight(FontWeight.Medium)
                  .fontColor($r('app.color.widget_text_primary'))
                  .maxLines(1)
                  .textOverflow({ overflow: TextOverflow.Ellipsis })
                Text(`${item.timeText} · ${item.location}`)
                  .fontSize(10)
                  .fontColor($r('app.color.widget_text_secondary'))
                  .maxLines(1)
                  .textOverflow({ overflow: TextOverflow.Ellipsis })
              }
              .layoutWeight(1)
              .alignItems(HorizontalAlign.Start)
            }
            .width('100%')
            .padding({ left: 6, right: 6, top: 4, bottom: 4 })
            .borderRadius(8)
            .backgroundColor($r('app.color.widget_card_surface'))
          })
        }
        .width('100%')
      } else {
        Column({ space: 4 }) {
          Text(this.emptyText)
            .fontSize(13)
            .fontWeight(FontWeight.Medium)
            .fontColor($r('app.color.widget_text_primary'))
          Text('点击打开完整课表')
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
      this.openScheduleApp();
    })
  }
}
