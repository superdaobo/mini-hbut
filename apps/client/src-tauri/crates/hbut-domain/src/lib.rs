//! 供不同宿主共用的教务模型、数据清洗和计算逻辑，不直接读取网络、系统时钟或存储。

pub mod academic;
pub mod auth;
pub mod calendar;
pub mod electricity;
pub mod grade;
pub mod periods;
pub mod semester;
pub mod weather;

#[cfg(test)]
mod tests {
    use super::academic::ScheduleCourse;
    use super::auth::{IdentityRole, UserInfo};
    use serde_json::json;

    #[test]
    fn old_user_profile_defaults_to_student_and_keeps_lowercase_role() {
        let profile: UserInfo = serde_json::from_value(json!({
            "student_id": "demo", "student_name": "学生"
        }))
        .unwrap();
        assert_eq!(profile.role, IdentityRole::Student);
        assert_eq!(serde_json::to_value(profile).unwrap()["role"], "student");
        assert_eq!(
            serde_json::to_value(IdentityRole::Teacher).unwrap(),
            "teacher"
        );
    }

    #[test]
    fn old_schedule_without_teacher_fields_keeps_its_wire_format() {
        let mut payload = json!({
            "id": "1", "name": "数学", "teacher": "", "room": "", "room_code": "",
            "building": "", "weekday": 1, "period": 2, "djs": 1, "weeks": [1, 2],
            "weeks_text": "1-2", "credit": "2", "class_name": ""
        });
        let course: ScheduleCourse = serde_json::from_value(payload.clone()).unwrap();
        assert!(course.class_size.is_none() && course.teach_type.is_none());

        payload["class_size"] = serde_json::Value::Null;
        payload["teach_type"] = serde_json::Value::Null;
        assert_eq!(serde_json::to_value(course).unwrap(), payload);
    }
}
