//! 学校实际节次及空教室查询标签，宿主负责提供时钟。

/// 学校真实节次（`GET /admin/pkgl/pkglqxzkb/getJcinfo`，2026-2027-1 实测）。
///
/// ⚠️ 与旧代码里硬编码的「第1节 08:00-08:45 / 第9节 19:00-19:45」**完全不同**，
/// 学校实际是「第1节 8:20-9:05 / 第9节 18:30-19:15」，旧值属展示错误。
struct RealPeriod {
    /// 小节号 1..=11（= 服务端 `jcStr` 取值）。
    pub period: i32,
    /// 开始时间（时, 分）。
    pub start: (i32, i32),
    /// 结束时间（时, 分）。
    pub end: (i32, i32),
    /// 大节号 1..=6（服务端按 `ceil(小节/2)` 合并过滤，实测）。
    pub block: i32,
    /// 时段名（上午 / 下午 / 晚上）。
    pub daypart: &'static str,
}

/// 学校真实节次时间表（11 小节）。
const REAL_PERIOD_TABLE: &[RealPeriod] = &[
    RealPeriod {
        period: 1,
        start: (8, 20),
        end: (9, 5),
        block: 1,
        daypart: "上午",
    },
    RealPeriod {
        period: 2,
        start: (9, 10),
        end: (9, 55),
        block: 1,
        daypart: "上午",
    },
    RealPeriod {
        period: 3,
        start: (10, 15),
        end: (11, 0),
        block: 2,
        daypart: "上午",
    },
    RealPeriod {
        period: 4,
        start: (11, 5),
        end: (11, 50),
        block: 2,
        daypart: "上午",
    },
    RealPeriod {
        period: 5,
        start: (14, 0),
        end: (14, 45),
        block: 3,
        daypart: "下午",
    },
    RealPeriod {
        period: 6,
        start: (14, 50),
        end: (15, 35),
        block: 3,
        daypart: "下午",
    },
    RealPeriod {
        period: 7,
        start: (15, 55),
        end: (16, 40),
        block: 4,
        daypart: "下午",
    },
    RealPeriod {
        period: 8,
        start: (16, 45),
        end: (17, 30),
        block: 4,
        daypart: "下午",
    },
    RealPeriod {
        period: 9,
        start: (18, 30),
        end: (19, 15),
        block: 5,
        daypart: "晚上",
    },
    RealPeriod {
        period: 10,
        start: (19, 20),
        end: (20, 5),
        block: 5,
        daypart: "晚上",
    },
    RealPeriod {
        period: 11,
        start: (20, 10),
        end: (20, 55),
        block: 6,
        daypart: "晚上",
    },
];

/// 根据宿主传入的本地日内分钟数，只推荐同一时段内的剩余小节。
/// 最后一节结束后沿用晚间查询范围，便于查看当晚的教室。
pub fn periods_at(minutes: u32) -> Vec<i32> {
    let remaining = REAL_PERIOD_TABLE.iter().skip_while(|period| {
        let (hour, minute) = period.end;
        minutes > (hour * 60 + minute) as u32
    });
    let mut remaining = remaining.peekable();
    let Some(first) = remaining.peek() else {
        return vec![9, 10, 11];
    };
    let daypart = first.daypart;
    remaining
        .take_while(|period| period.daypart == daypart)
        .map(|period| period.period)
        .collect()
}

/// 节次标签：按学校**大节**分组并带上真实时间，形如
/// `第9-10节 18:30-20:05、第11节 20:10-20:55`。
///
/// 之所以按大节分组：实测服务端把 `jcStr` 归并为 `ceil(小节/2)` 的**大节**过滤，
/// 而 `(9,10)` 与 `11` 分属不同大节 —— 直接把 9/10/11 写成「第9-11节」会掩盖这一点。
pub fn format_periods_label(periods: &[i32]) -> String {
    // 课时表按真实节次有序，按表筛选即可去重，避免为每次查询复制排序输入。
    REAL_PERIOD_TABLE
        .chunk_by(|left, right| left.block == right.block)
        .filter_map(|group| {
            let mut selected = group.iter().filter(|entry| periods.contains(&entry.period));
            let first = selected.next()?;
            let last = selected.next_back().unwrap_or(first);
            let range = if first.period == last.period {
                format!("第{}节", first.period)
            } else {
                format!("第{}-{}节", first.period, last.period)
            };
            let (sh, sm) = first.start;
            let (eh, em) = last.end;
            Some(format!("{range} {sh:02}:{sm:02}-{eh:02}:{em:02}"))
        })
        .collect::<Vec<_>>()
        .join("、")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn real_period_table_matches_school_measured_values() {
        // 09 号报告 §4.4 实测：第1节 8:20-9:05、第9节 18:30-19:15（旧硬编码 08:00/19:00 是错的）
        assert_eq!(REAL_PERIOD_TABLE.len(), 11);
        let first = &REAL_PERIOD_TABLE[0];
        assert_eq!(
            (
                first.period,
                first.start,
                first.end,
                first.block,
                first.daypart
            ),
            (1, (8, 20), (9, 5), 1, "上午")
        );
        let evening = &REAL_PERIOD_TABLE[8];
        assert_eq!(
            (
                evening.period,
                evening.start,
                evening.end,
                evening.block,
                evening.daypart
            ),
            (9, (18, 30), (19, 15), 5, "晚上")
        );
        let last = &REAL_PERIOD_TABLE[10];
        assert_eq!(
            (last.period, last.start, last.end, last.block, last.daypart),
            (11, (20, 10), (20, 55), 6, "晚上")
        );
        // 大节号必须是 ceil(jc/2) 的学校口径（1,1,2,2,3,3,4,4,5,5,6）
        let blocks: Vec<i32> = REAL_PERIOD_TABLE.iter().map(|item| item.block).collect();
        assert_eq!(blocks, vec![1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6]);
    }

    #[test]
    fn auto_periods_respect_end_minute_breaks_and_dayparts() {
        assert_eq!(periods_at(0), [1, 2, 3, 4]);
        assert_eq!(periods_at(9 * 60 + 5), [1, 2, 3, 4]);
        assert_eq!(periods_at(9 * 60 + 6), [2, 3, 4]);
        assert_eq!(periods_at(11 * 60 + 50), [4]);
        assert_eq!(periods_at(11 * 60 + 51), [5, 6, 7, 8]);
        assert_eq!(periods_at(18 * 60), [9, 10, 11]);
        assert_eq!(periods_at(20 * 60 + 55), [11]);
        assert_eq!(periods_at(20 * 60 + 56), [9, 10, 11]);
    }

    #[test]
    fn auto_periods_return_contiguous_periods_within_one_daypart() {
        for minute in 0..24 * 60 {
            let periods = periods_at(minute);
            assert!(!periods.is_empty());
            assert!(periods.iter().all(|p| (1..=11).contains(p)));
            for pair in periods.windows(2) {
                assert_eq!(pair[0] + 1, pair[1]);
                assert_eq!(
                    REAL_PERIOD_TABLE[(pair[0] - 1) as usize].daypart,
                    REAL_PERIOD_TABLE[(pair[1] - 1) as usize].daypart
                );
            }
        }
    }

    #[test]
    fn periods_label_groups_by_school_block_and_uses_real_times() {
        // 9/10 属大节 5，11 属大节 6 → 必须分成两段，且时间取学校实测值
        // （第9-10节跨越 18:30~20:05；第11节 20:10~20:55）
        assert_eq!(
            format_periods_label(&[9, 10, 11]),
            "第9-10节 18:30-20:05、第11节 20:10-20:55"
        );
        // 同大节内的小节合并为一段
        assert_eq!(format_periods_label(&[1, 2]), "第1-2节 08:20-09:55");
        assert_eq!(format_periods_label(&[5]), "第5节 14:00-14:45");
        assert_eq!(format_periods_label(&[3, 4]), "第3-4节 10:15-11:50");
        // 乱序与重复输入不影响结果
        assert_eq!(format_periods_label(&[2, 1, 1]), "第1-2节 08:20-09:55");
        // 空输入 / 未知节次不得 panic
        assert_eq!(format_periods_label(&[]), "");
        assert_eq!(format_periods_label(&[99]), "");
    }
}
