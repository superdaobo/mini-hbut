use super::*;
use crate::domain::auth::{IdentityRole, UserInfo};

fn student() -> HbutClient {
    let mut client = HbutClient::for_test();
    client.is_logged_in = true;
    client.user_info = Some(UserInfo {
        student_id: "student".into(),
        ..Default::default()
    });
    client
}

#[tokio::test]
async fn list_and_form_reject_missing_or_wrong_identity_before_any_request() {
    let mut client = student();
    for (logged_in, owner, expected) in [
        (false, None, EvalError::NeedLogin),
        (true, None, EvalError::NeedLogin),
        (true, Some(UserInfo::default()), EvalError::NeedLogin),
        (
            true,
            Some(UserInfo {
                student_id: "staff".into(),
                role: IdentityRole::Teacher,
                ..Default::default()
            }),
            EvalError::Denied,
        ),
    ] {
        client.is_logged_in = logged_in;
        client.user_info = owner;
        for id in [None, Some("1")] {
            assert_eq!(query(&client, None, id).await.err(), Some(expected));
        }
    }
    for requested in [Some("other"), Some(" ")] {
        assert_eq!(
            query(&student(), requested, None).await.err(),
            Some(EvalError::SessionChanged)
        );
    }
}

#[tokio::test]
async fn accepts_only_canonical_nonzero_questionnaire_keys() {
    let client = student();
    assert_eq!(check_student(&client, Some(" student ")), Ok(()));
    for id in [
        "",
        "0",
        "-1",
        "+1",
        "01",
        "21 ",
        "a?x=2",
        "18446744073709551616",
    ] {
        assert_eq!(
            query(&client, None, Some(id)).await.err(),
            Some(EvalError::NotFound)
        );
    }
    assert_eq!(survey_id("9007199254740993"), Ok(9007199254740993));
}
